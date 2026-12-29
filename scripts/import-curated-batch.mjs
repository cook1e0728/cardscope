#!/usr/bin/env node
// C2：人工策展批次匯入（預設 dry-run，--apply 才執行交易式寫入；每批 ≤ 200、寫前檢查 DB 容量門檻）。
// 用法：node scripts/import-curated-batch.mjs <input.csv> [--batch-id <id>] [--batch 200] [--apply] [--evidence-dir docs/evidence/curated/<batch>]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { onePieceImageTarget } from '../providers/catalog-core.mjs';
import {
  curatedImageSourceAllowed,
  imageDisplayPolicies,
  imageUrlMatchesSourceHost,
  sourceById,
  sourceDisplayDenied
} from '../providers/source-policy.mjs';
import {
  computeRowHash,
  normalizeHasImage,
  parseCuratedCsv,
  stripCardNumberPrefix,
  targetDbForGame
} from './export-curated-gaps.mjs';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const IP2_PROJECT_REF = 'kcqtmmurmggitbivonll';

export const MAX_BATCH_SIZE = 200;
export const CARDS_DB_LIMIT_BYTES = 430 * 1024 * 1024;
export const IMAGES_ONLY_DB_LIMIT_BYTES = 460 * 1024 * 1024;
export const IMAGE_CHECK_MIN_GAP_MS = 1000;

export const OFFICIAL_NAME_EVIDENCE_HOSTS = Object.freeze({
  pokemon: new Set(['asia.pokemon-card.com', 'www.pokemon-card.com', 'www.pokemon.com']),
  yugioh: new Set(['www.db.yugioh-card.com', 'www.yugioh-card.com']),
  onepiece: new Set([
    'asia-tc.onepiece-cardgame.com',
    'asia-en.onepiece-cardgame.com',
    'asia-tw.onepiece-cardgame.com',
    'www.onepiece-cardgame.com',
    'en.onepiece-cardgame.com'
  ]),
  'weiss-schwarz': new Set(['ws-tcg.com', 'en.ws-tcg.com']),
  haikyuu: new Set(['www.takaratomy.co.jp']),
  'dragonball-fw': new Set(['www.dbs-cardgame.com']),
  'union-arena': new Set(['www.unionarena-tcg.com'])
});

export const CORP_SAME_SITE_HOSTS = new Set([
  'asia-tc.onepiece-cardgame.com',
  'asia-en.onepiece-cardgame.com',
  'en.onepiece-cardgame.com',
  'www.onepiece-cardgame.com',
  'www.unionarena-tcg.com'
]);

const SOURCE_LANGUAGE = Object.freeze({
  'pokemon-card-official-jp': 'ja-JP',
  'pokemon-tw-official': 'zh-TW',
  pokemontcg: 'en-US',
  'tcgdex-zh-tw': 'zh-TW',
  tcgdex: 'ja-JP',
  ygoprodeck: 'en-US',
  'cardscope-yugioh-cache': 'en-US',
  'yugioh-neuron': 'ja-JP',
  'yugioh-official-us': 'en-US',
  'onepiece-official-tw': 'zh-TW',
  'onepiece-official': 'en-US',
  'onepiece-official-runtime': 'en-US',
  'weiss-schwarz-official': 'ja-JP',
  'union-arena-official': 'ja-JP',
  'haikyu-official': 'ja-JP',
  'dbs-fw-official': 'ja-JP'
});

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const clean = value => String(value ?? '').trim();
const nfkc = value => clean(value).normalize('NFKC');

function parseHttpsUrl(raw) {
  const value = clean(raw);
  if (!value) return { ok: false, reason: 'EMPTY' };
  let url;
  try { url = new URL(value); } catch { return { ok: false, reason: 'INVALID_URL' }; }
  if (url.protocol !== 'https:') return { ok: false, reason: 'NOT_HTTPS' };
  return { ok: true, url };
}

function inferImageLanguage(imageSource, imageUrl, dbCard) {
  if (imageSource === 'weiss-schwarz-official' && /^https:\/\/en\.ws-tcg\.com\//i.test(imageUrl)) return 'en-US';
  if (imageSource === 'dbs-fw-official' && /\/cards\/card\/en\//i.test(imageUrl)) return 'en-US';
  if (imageSource === 'onepiece-official' && /^https:\/\/www\.onepiece-cardgame\.com\//i.test(imageUrl)) return 'ja-JP';
  // TCGplayer 同時賣日文與英文卡，語言要看卡片版本
  if (imageSource === 'tcgplayer') return dbCard?.region === 'JP' || dbCard?.region === 'TW' ? 'ja-JP' : 'en-US';
  if (SOURCE_LANGUAGE[imageSource]) return SOURCE_LANGUAGE[imageSource];
  if (dbCard?.region === 'TW') return 'zh-TW';
  if (dbCard?.region === 'US') return 'en-US';
  return 'ja-JP';
}

function dbCardForHash(dbCard) {
  return {
    card_id: dbCard.card_id ?? dbCard.id ?? '',
    game: dbCard.game ?? dbCard.game_id ?? '',
    region: dbCard.region ?? '',
    series_id: dbCard.series_id ?? '',
    set_code: dbCard.set_code ?? '',
    card_number: stripCardNumberPrefix(dbCard.card_number ?? dbCard.official_card_number ?? ''),
    name_ja: dbCard.name_ja ?? '',
    name_en: dbCard.name_en ?? '',
    current_name_zh: dbCard.current_name_zh ?? dbCard.name_zh ?? '',
    has_image: normalizeHasImage(dbCard.has_image)
  };
}

/**
 * 純驗證函式：逐列檢核身分、卡名、卡圖、借用圖、alias 與禁止欄位。
 * context = { cardsById: Map<cardId, dbCardRow>, batchId: string }
 */
export function validateCuratedRow(rawRow, { cardsById = new Map(), batchId = 'curated' } = {}) {
  const row = { ...rawRow, card_number: stripCardNumberPrefix(rawRow?.card_number) };
  const cardId = clean(row.card_id);
  const errors = [], conflicts = [];
  let nameUpdate = null, imageInsert = null, aliasPatch = null;

  const dbCard = cardsById.get(cardId);
  if (!cardId || !dbCard) {
    errors.push({ code: 'CARD_NOT_FOUND', message: `找不到卡片 ${cardId || '(空白)'}` });
    return { cardId, errors, conflicts, nameUpdate, imageInsert, aliasPatch };
  }

  const csvHash = clean(row.row_hash);
  const expectedCsvHash = computeRowHash(row);
  const expectedDbHash = computeRowHash(dbCardForHash(dbCard));
  if (!csvHash || csvHash !== expectedCsvHash || csvHash !== expectedDbHash) {
    errors.push({
      code: 'ROW_HASH_MISMATCH',
      message: `row_hash 不符（CSV=${csvHash || '(空白)'}，預期=${expectedDbHash}）`
    });
    return { cardId, errors, conflicts, nameUpdate, imageInsert, aliasPatch };
  }

  const game = clean(dbCard.game ?? dbCard.game_id ?? row.game);

  // ---- 價格欄位（尚未開放 C5 migration 前一律拒絕）----
  if ([row.price_provider, row.provider_card_id, row.price_variant, row.price_evidence_url].some(v => clean(v))) {
    errors.push({ code: 'PRICE_CURATED_LINKS_NOT_ENABLED', message: '策展價格對應需待 P0 與 price_curated_links migration 後才可使用' });
  }

  // ---- 卡名 ----
  const nameZh = clean(row.name_zh);
  const nameJa = clean(dbCard.name_ja);
  const currentZh = clean(dbCard.current_name_zh ?? dbCard.name_zh);
  if (nameZh) {
    if (currentZh) {
      if (currentZh !== nameZh) {
        conflicts.push({
          cardId,
          code: 'NAME_ZH_CONFLICT',
          currentNameZh: currentZh,
          proposedNameZh: nameZh,
          message: `已有中文名「${currentZh}」，不覆寫為「${nameZh}」`
        });
      }
    } else {
      if (nameJa && nfkc(nameZh) === nfkc(nameJa)) {
        errors.push({ code: 'NAME_ZH_EQUALS_NAME_JA', message: 'name_zh 不可等於 name_ja' });
      }
      const ev = parseHttpsUrl(row.name_zh_evidence_url);
      if (!clean(row.name_zh_evidence_url)) {
        errors.push({ code: 'NAME_ZH_EVIDENCE_REQUIRED', message: '填入 name_zh 時必須附上 name_zh_evidence_url' });
      } else if (!ev.ok) {
        errors.push({ code: 'NAME_ZH_EVIDENCE_INVALID', message: 'name_zh_evidence_url 必須為合法的 https 網址' });
      } else {
        const allowedHosts = OFFICIAL_NAME_EVIDENCE_HOSTS[game];
        if (!allowedHosts || !allowedHosts.has(ev.url.hostname.toLowerCase())) {
          errors.push({
            code: 'NAME_ZH_EVIDENCE_HOST_NOT_OFFICIAL',
            message: `證據網址主機 ${ev.url.hostname} 不屬於 ${game} 官方網站`
          });
        }
      }
      if (!errors.some(e => e.code.startsWith('NAME_ZH_'))) {
        nameUpdate = {
          cardId,
          game,
          nameZh,
          evidenceUrl: ev.url.href,
          sourceHost: ev.url.hostname.toLowerCase(),
          batchId
        };
      }
    }
  }

  // ---- 卡圖 ----
  const imageUrl = clean(row.image_url);
  const imageSource = clean(row.image_source);
  const standinId = clean(row.standin_from_card_id);
  const imageNote = clean(row.image_note);
  const hasStandinHint = Boolean(standinId) || /stand-in:/i.test(imageNote);
  if (imageUrl || imageSource || standinId) {
    const imgParsed = parseHttpsUrl(imageUrl);
    if (!imageUrl || !imgParsed.ok) {
      errors.push({ code: 'IMAGE_URL_NOT_HTTPS', message: 'image_url 必須是合法的 https 網址' });
    }
    if (!imageSource) {
      errors.push({ code: 'IMAGE_SOURCE_REQUIRED', message: '填入 image_url 時必須填 image_source' });
    } else {
      const policy = imageDisplayPolicies()[imageSource];
      const src = sourceById(imageSource);
      if (sourceDisplayDenied(imageSource)) {
        errors.push({ code: 'IMAGE_SOURCE_DENIED', message: `來源 ${imageSource} 已被禁止使用` });
      } else if (policy !== 'risk-accepted' || src?.access === 'link-only' || !curatedImageSourceAllowed(imageSource)) {
        errors.push({
          code: 'IMAGE_SOURCE_NOT_RISK_ACCEPTED',
          message: `來源 ${imageSource} 的 imageDisplayPolicies 必須為 risk-accepted（不可為 external-only／link-only）`
        });
      } else if (imgParsed.ok && !imageUrlMatchesSourceHost(imageSource, imgParsed.url.href)) {
        errors.push({
          code: 'IMAGE_HOST_NOT_ALLOWED',
          message: `圖片網址 ${imgParsed.url.href} 不符合來源 ${imageSource} 的 imageHosts 白名單`
        });
      }
    }

    if (hasStandinHint) {
      if (!standinId) errors.push({ code: 'STANDIN_CARD_REQUIRED', message: '借用他版圖時必須填寫 standin_from_card_id' });
      if (!imageNote) errors.push({ code: 'STANDIN_NOTE_REQUIRED', message: '借用他版圖時必須填寫 image_note' });
      if (standinId && standinId === cardId) {
        errors.push({ code: 'STANDIN_SELF_REFERENCE', message: 'standin_from_card_id 不可指向卡片自己' });
      } else if (standinId) {
        const donor = cardsById.get(standinId);
        if (!donor) {
          errors.push({ code: 'STANDIN_CARD_NOT_FOUND', message: `找不到被借用卡片 ${standinId}` });
        } else {
          const sameCanonical = Boolean(dbCard.canonical_id && donor.canonical_id && dbCard.canonical_id === donor.canonical_id);
          const cardNoA = nfkc(stripCardNumberPrefix(dbCard.card_number ?? dbCard.official_card_number));
          const cardNoB = nfkc(stripCardNumberPrefix(donor.card_number ?? donor.official_card_number));
          const sameNumAndJa = Boolean(cardNoA && cardNoA === cardNoB && nfkc(dbCard.name_ja) && nfkc(dbCard.name_ja) === nfkc(donor.name_ja));
          if (!sameCanonical && !sameNumAndJa) {
            errors.push({
              code: 'STANDIN_CARD_MISMATCH',
              message: `被借用卡 ${standinId} 必須與本卡同 canonical_id，或 official_card_number 與 name_ja 皆相同`
            });
          }
        }
      }
    }

    if (!errors.some(e => e.code.startsWith('IMAGE_') || e.code.startsWith('STANDIN_'))) {
      const hasPrimary = Boolean(dbCard.has_primary_image) || normalizeHasImage(dbCard.has_image) === 'true';
      imageInsert = {
        cardId,
        canonicalId: dbCard.canonical_id || cardId,
        game,
        language: inferImageLanguage(imageSource, imgParsed.url.href, dbCard),
        source: imageSource,
        imageUrl: imgParsed.url.href,
        sourceUrl: clean(row.image_evidence_url) || null,
        isPrimary: !hasPrimary,
        imageRightsStatus: 'not-provided',
        rightsNote: `ADR 0031 curated ${batchId}${standinId ? ` stand-in:${standinId}` : ''}`,
        standinFromCardId: standinId || null,
        imageNote: imageNote || null
      };
    }
  }

  // ---- 搜尋別名（只輸出 JSON PR 補丁，不寫資料庫）----
  const aliases = clean(row.alias_zh).split('|').map(s => s.trim()).filter(Boolean);
  if (aliases.length) {
    const expandsTo = nameZh || currentZh || nameJa;
    if (expandsTo) {
      aliasPatch = aliases
        .filter(alias => nfkc(alias) !== nfkc(expandsTo))
        .map(alias => ({ game, cardId, alias, expandsTo, kind: 'curated', evidence: clean(row.name_zh_evidence_url) || `curated:${batchId}` }));
      if (!aliasPatch.length) aliasPatch = null;
    }
  }

  return { cardId, errors, conflicts, nameUpdate, imageInsert, aliasPatch };
}

export function validateCuratedBatch(rows = [], context = {}) {
  const results = rows.map((row, index) => ({ line: row.__line ?? index + 2, ...validateCuratedRow(row, context) }));
  const errors = [], conflicts = [], nameUpdates = [], imageInserts = [], aliasPatches = [];
  for (const r of results) {
    for (const err of r.errors) errors.push({ line: r.line, cardId: r.cardId, ...err });
    for (const c of r.conflicts) conflicts.push({ line: r.line, ...c });
    if (r.nameUpdate) nameUpdates.push(r.nameUpdate);
    if (r.imageInsert) imageInserts.push(r.imageInsert);
    if (r.aliasPatch) aliasPatches.push(...r.aliasPatch);
  }
  return { ok: errors.length === 0, errors, conflicts, nameUpdates, imageInserts, aliasPatches };
}

/** 可注入之圖片 HTTP GET 檢查：每主機間隔 ≥ 1s，CORP same-site 走 /api/images/onepiece 代理驗證。 */
export async function verifyCuratedImages(
  imageInserts = [],
  { fetchFn = fetch, proxyBaseUrl = 'https://cardseektcg.com', minGapMs = IMAGE_CHECK_MIN_GAP_MS, now = Date.now, sleep = defaultSleep } = {}
) {
  const lastByHost = new Map();
  const checked = [], failures = [];
  for (const item of imageInserts) {
    const url = new URL(item.imageUrl);
    const host = url.hostname.toLowerCase();
    const isCorpHost = CORP_SAME_SITE_HOSTS.has(host);
    const proxiedTarget = onePieceImageTarget(item.imageUrl);
    if (isCorpHost && !proxiedTarget) {
      failures.push({
        cardId: item.cardId,
        imageUrl: item.imageUrl,
        code: 'CORP_HOST_NOT_IN_PROXY_WHITELIST',
        message: `CORP same-site 主機 ${host} 不在 /api/images/onepiece 代理白名單內`
      });
      continue;
    }
    const requestUrl = isCorpHost
      ? `${proxyBaseUrl.replace(/\/+$/, '')}/api/images/onepiece?url=${encodeURIComponent(proxiedTarget.href)}`
      : item.imageUrl;
    const requestHost = new URL(requestUrl).hostname.toLowerCase();
    const last = lastByHost.get(requestHost);
    if (last != null) {
      const wait = minGapMs - (now() - last);
      if (wait > 0) await sleep(wait);
    }
    lastByHost.set(requestHost, now());
    try {
      const response = await fetchFn(requestUrl, { method: 'GET' });
      const corpHeader = String(response.headers?.get?.('cross-origin-resource-policy') || '').toLowerCase();
      if (!isCorpHost && corpHeader === 'same-site' && !proxiedTarget) {
        failures.push({
          cardId: item.cardId,
          imageUrl: item.imageUrl,
          code: 'CORP_HOST_NOT_IN_PROXY_WHITELIST',
          message: `遠端回傳 Cross-Origin-Resource-Policy: same-site，且 ${host} 不在代理白名單內`
        });
        continue;
      }
      if (response.status !== 200) {
        failures.push({ cardId: item.cardId, imageUrl: item.imageUrl, code: 'IMAGE_HTTP_STATUS', status: response.status, message: `HTTP ${response.status}` });
        continue;
      }
      const contentType = String(response.headers?.get?.('content-type') || '');
      if (!/^image\//i.test(contentType)) {
        failures.push({ cardId: item.cardId, imageUrl: item.imageUrl, code: 'IMAGE_CONTENT_TYPE_INVALID', contentType, message: `content-type 非 image/*：${contentType || '(空)'}` });
        continue;
      }
      checked.push({ cardId: item.cardId, imageUrl: item.imageUrl, requestUrl, viaProxy: isCorpHost, status: response.status, contentType });
    } catch (error) {
      failures.push({ cardId: item.cardId, imageUrl: item.imageUrl, code: 'IMAGE_FETCH_ERROR', message: error?.message || String(error) });
    }
  }
  return { ok: failures.length === 0, checked, failures };
}

function sqlLit(value) {
  if (value === null || value === undefined) return 'null';
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** 產生單一交易 SQL（絕不覆寫既有 name_zh、絕不覆寫 metadata 既有鍵、不觸發手動瀏覽鍵重建）。 */
export function buildBatchTransactionSql({ nameUpdates = [], imageInserts = [] } = {}) {
  const statements = ['begin;'];
  if (imageInserts.length) {
    const values = imageInserts.map(item => `(${[
      sqlLit(item.cardId),
      sqlLit(item.canonicalId),
      sqlLit(item.language),
      sqlLit(item.source),
      sqlLit(item.imageUrl),
      sqlLit(item.sourceUrl),
      item.isPrimary ? 'true' : 'false',
      sqlLit(item.imageRightsStatus),
      sqlLit(item.rightsNote)
    ].join(', ')})`).join(',\n  ');
    statements.push(`insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)\nvalues\n  ${values}\non conflict (card_id, source, image_url) do nothing;`);
  }
  if (nameUpdates.length) {
    const rowsJson = JSON.stringify(nameUpdates.map(u => ({
      id: u.cardId,
      name_zh: u.nameZh,
      source: u.sourceHost,
      evidence: u.evidenceUrl,
      batch: u.batchId
    })));
    statements.push(`with p as (
  select * from jsonb_to_recordset(${sqlLit(rowsJson)}::jsonb) as x(id text, name_zh text, source text, evidence text, batch text)
)
update public.tcg_cards c set
  name_zh = p.name_zh,
  metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object(
    'nameZhBasis', 'curated-official',
    'nameZhSource', p.source,
    'nameZhEvidence', p.evidence,
    'curatedBatch', p.batch
  ),
  updated_at = now()
from p
where c.id = p.id
  and nullif(btrim(c.name_zh), '') is null;`);
  }
  statements.push('commit;');
  return statements.join('\n\n');
}

export function formatDryRunDiff(plan) {
  const lines = [
    `=== Curated Batch Dry-Run (${plan.batchId}) ===`,
    `目標資料庫: ${plan.db} | 卡名更新: ${plan.nameUpdates.length} | 卡圖新增: ${plan.imageInserts.length} | 搜尋別名補丁: ${plan.aliasPatches.length} | 衝突: ${plan.conflicts.length} | 拒絕: ${plan.errors.length + (plan.imageChecks?.failures?.length || 0)}`
  ];
  for (const u of plan.nameUpdates) lines.push(`  [+NAME] ${u.cardId}: "" -> "${u.nameZh}" (${u.evidenceUrl})`);
  for (const img of plan.imageInserts) lines.push(`  [+IMG ] ${img.cardId}: ${img.source} ${img.isPrimary ? '(primary)' : '(secondary)'} ${img.imageUrl}${img.standinFromCardId ? ` [stand-in:${img.standinFromCardId}]` : ''}`);
  for (const al of plan.aliasPatches) lines.push(`  [+ALIAS PR] ${al.game}: "${al.alias}" -> "${al.expandsTo}"`);
  for (const c of plan.conflicts) lines.push(`  [CONFLICT] line ${c.line} ${c.cardId}: ${c.message}`);
  for (const e of plan.errors) lines.push(`  [REJECT] line ${e.line} ${e.cardId || '-'}: ${e.code} ${e.message}`);
  for (const f of plan.imageChecks?.failures || []) lines.push(`  [IMG-ERR] ${f.cardId}: ${f.code} ${f.message}`);
  return lines.join('\n');
}

function buildCardsLookupSql(ids) {
  const literals = ids.map(sqlLit).join(', ');
  return `select
  c.id as card_id,
  c.canonical_id,
  c.game_id as game,
  coalesce(s.region, (select p.region from public.tcg_printings p where p.card_id = c.id order by p.id limit 1), '') as region,
  coalesce(c.series_id, '') as series_id,
  coalesce(s.official_code, '') as set_code,
  coalesce(c.official_card_number, '') as card_number,
  coalesce(c.name_ja, '') as name_ja,
  coalesce(c.name_en, '') as name_en,
  coalesce(c.name_zh, '') as current_name_zh,
  (
    exists (
      select 1 from public.card_images i
      where i.card_id = c.id and i.image_url is not null and coalesce(i.rights_note, '') not like '%stand-in:%'
    )
    or exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.image_url is not null)
  ) as has_image,
  (
    exists (select 1 from public.card_images i where i.card_id = c.id and i.is_primary = true)
    or exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.image_url is not null)
  ) as has_primary_image
from public.tcg_cards c
left join public.tcg_series s on s.id = c.series_id
where c.id in (${literals});`;
}

async function runSqlAgainstDb(sql, { db = 'main', readOnly = false } = {}) {
  if (readOnly && !/^\s*(select|with)\b/i.test(sql)) throw new Error('READ_ONLY_REFUSED');
  if (db === 'main') {
    const out = execFileSync('node', [RUN_SQL, ...(readOnly ? ['--read-only'] : []), '-e', sql], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(out);
  }
  const token = process.env.SUPABASE_ACCESS_TOKEN;
  if (!token) throw new Error('SUPABASE_ACCESS_TOKEN_MISSING');
  const response = await fetch(`https://api.supabase.com/v1/projects/${IP2_PROJECT_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql })
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`SUPABASE_SQL_${response.status}:${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export async function defaultGetDbSize(db = 'main') {
  const rows = await runSqlAgainstDb('select public.cardscope_db_size_bytes() as bytes;', { db, readOnly: true });
  const size = Number(rows?.[0]?.bytes);
  return Number.isFinite(size) && size > 0 ? size : null;
}

function chunkItems(nameUpdates, imageInserts, batchSize) {
  const ops = [
    ...imageInserts.map(item => ({ kind: 'image', item })),
    ...nameUpdates.map(item => ({ kind: 'name', item }))
  ];
  const batches = [];
  for (let i = 0; i < ops.length; i += batchSize) {
    const slice = ops.slice(i, i + batchSize);
    batches.push({
      imageInserts: slice.filter(x => x.kind === 'image').map(x => x.item),
      nameUpdates: slice.filter(x => x.kind === 'name').map(x => x.item)
    });
  }
  return batches;
}

export async function runCuratedImport({
  csvText,
  batchId = `batch-${new Date().toISOString().slice(0, 10)}`,
  apply = false,
  batchSize = MAX_BATCH_SIZE,
  query = (sql, opts) => runSqlAgainstDb(sql, { ...opts, readOnly: true }),
  execSql = (sql, opts) => runSqlAgainstDb(sql, { ...opts, readOnly: false }),
  getDbSize = defaultGetDbSize,
  fetchFn = fetch,
  proxyBaseUrl = 'https://cardseektcg.com',
  minGapMs = IMAGE_CHECK_MIN_GAP_MS,
  now = Date.now,
  sleep = defaultSleep,
  evidenceDir = null
} = {}) {
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE) {
    throw new Error(`INVALID_BATCH_SIZE:${batchSize}`);
  }
  const rows = parseCuratedCsv(csvText);
  const dbs = new Set(rows.map(r => targetDbForGame(r.game)).filter(Boolean));
  if (dbs.size > 1) throw new Error(`MIXED_TARGET_DATABASES:${[...dbs].join(',')}`);
  const db = [...dbs][0] || 'main';

  const ids = [...new Set(rows.flatMap(r => [clean(r.card_id), clean(r.standin_from_card_id)]).filter(Boolean))];
  const dbRows = ids.length ? await query(buildCardsLookupSql(ids), { db, readOnly: true }) : [];
  const cardsById = new Map((Array.isArray(dbRows) ? dbRows : []).map(r => [clean(r.card_id ?? r.id), r]));

  const validation = validateCuratedBatch(rows, { cardsById, batchId });
  const imageChecks = validation.imageInserts.length
    ? await verifyCuratedImages(validation.imageInserts, { fetchFn, proxyBaseUrl, minGapMs, now, sleep })
    : { ok: true, checked: [], failures: [] };

  const ready = validation.ok && imageChecks.ok;
  const batches = chunkItems(validation.nameUpdates, validation.imageInserts, batchSize);
  const plan = {
    batchId,
    db,
    apply,
    batchSize,
    totalRows: rows.length,
    ready,
    ...validation,
    imageChecks,
    batchesCount: batches.length
  };
  plan.diffText = formatDryRunDiff(plan);

  if (evidenceDir) {
    mkdirSync(evidenceDir, { recursive: true });
    writeFileSync(join(evidenceDir, 'input.csv'), String(csvText ?? ''), 'utf8');
    writeFileSync(join(evidenceDir, 'plan.json'), JSON.stringify(plan, null, 2), 'utf8');
  }

  if (!apply) return { status: ready ? 'dry-run' : 'rejected', plan, appliedBatches: 0 };
  if (!ready) return { status: 'rejected', error: 'VALIDATION_OR_IMAGE_CHECK_FAILED', plan, appliedBatches: 0 };

  const writesCards = validation.nameUpdates.length > 0;
  const writesAny = writesCards || validation.imageInserts.length > 0;
  let dbSizeBytes = null;
  if (writesAny) {
    const limit = writesCards ? CARDS_DB_LIMIT_BYTES : IMAGES_ONLY_DB_LIMIT_BYTES;
    dbSizeBytes = await getDbSize(db);
    if (!Number.isFinite(dbSizeBytes) || dbSizeBytes <= 0) {
      return { status: 'blocked', error: 'DB_SIZE_UNAVAILABLE', dbSizeBytes: null, limitBytes: limit, plan, appliedBatches: 0 };
    }
    if (dbSizeBytes >= limit) {
      return { status: 'blocked', error: 'DB_SIZE_OVER_LIMIT', dbSizeBytes, limitBytes: limit, plan, appliedBatches: 0 };
    }
  }

  const batchResults = [];
  for (let i = 0; i < batches.length; i++) {
    const sql = buildBatchTransactionSql(batches[i]);
    await execSql(sql, { db });
    batchResults.push({ index: i + 1, nameUpdates: batches[i].nameUpdates.length, imageInserts: batches[i].imageInserts.length });
  }

  const result = { status: 'applied', db, batchId, dbSizeBytes, appliedBatches: batchResults.length, batchResults, plan };
  if (evidenceDir) writeFileSync(join(evidenceDir, 'result.json'), JSON.stringify(result, null, 2), 'utf8');
  return result;
}

export function parseArgs(argv = []) {
  const out = { apply: false, batchSize: MAX_BATCH_SIZE };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--apply') out.apply = true;
    else if (arg === '--batch') out.batchSize = Number(argv[++i]);
    else if (arg === '--batch-id') out.batchId = argv[++i];
    else if (arg === '--evidence-dir') out.evidenceDir = argv[++i];
    else if (arg === '--proxy-base') out.proxyBaseUrl = argv[++i];
    else if (!arg.startsWith('--') && !out.csvPath) out.csvPath = arg;
  }
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!args.csvPath) {
    throw new Error('用法：node scripts/import-curated-batch.mjs <input.csv> [--batch-id id] [--batch 200] [--apply] [--evidence-dir dir]');
  }
  const csvText = readFileSync(args.csvPath, 'utf8');
  const outcome = await runCuratedImport({
    csvText,
    batchId: args.batchId,
    apply: args.apply,
    batchSize: args.batchSize,
    evidenceDir: args.evidenceDir,
    proxyBaseUrl: args.proxyBaseUrl
  });
  console.log(outcome.plan.diffText);
  if (outcome.status === 'rejected' || outcome.status === 'blocked') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error?.message || error); process.exitCode = 1; });
}
