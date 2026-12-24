#!/usr/bin/env node
// 從各遊戲官方網站的公開商品頁收集「目前沒有封面的系列」的商品圖，
// 產生 docs/evidence/series-covers-20261215/official-covers-plan.{json,sql}（不寫資料庫）。
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { dbForGame } from '../providers/supabase-client.mjs';

export const USER_AGENT = 'CardScope/1.0 (catalog sync; low rate)';
export const HOST_DELAY_MS = 1050;
export const CATALOG_API_URL = 'https://cardseektcg.com/api/catalog';
export const PRODUCTS_API_URL = 'https://cardseektcg.com/api/products';

const REGISTRY_PATH = new URL('../data/source-registry.json', import.meta.url);
const OUTPUT_DIR = path.resolve(process.cwd(), 'docs/evidence/series-covers-20261215');

export const TARGET_GAMES = new Set([
  'union-arena',
  'yugioh',
  'onepiece',
  'weiss-schwarz',
  'haikyuu'
]);

const SKIP_PROMO_SERIES = {
  onepiece: code => /^P$/i.test(String(code || '').trim()),
  haikyuu: code => /^HV-PR$/i.test(String(code || '').trim())
};

export const OFFICIAL_PRODUCT_SOURCES = {
  'union-arena:JP': 'union-arena-official',
  'union-arena:TW': 'union-arena-official-tc',
  'union-arena:ASIA': 'union-arena-official-en',
  'weiss-schwarz:JP': 'weiss-schwarz-official',
  'weiss-schwarz:US': 'weiss-schwarz-official',
  'haikyuu:JP': 'haikyu-official',
  'onepiece:ASIA': 'onepiece-official',
  'onepiece:TW': 'onepiece-official-tw',
  'yugioh:US': 'yugioh-official-us'
};

const REGION_LANGUAGE = {
  JP: 'ja-JP',
  TW: 'zh-Hant-TW',
  ASIA: 'en',
  US: 'en-US'
};

const UA_REGION_PATHS = {
  JP: 'https://www.unionarena-tcg.com/jp/products/',
  TW: 'https://www.unionarena-tcg.com/tc/products/',
  ASIA: 'https://www.unionarena-tcg.com/en/products/'
};

const ONEPIECE_REGION_BASES = {
  TW: 'https://asia-tc.onepiece-cardgame.com/',
  ASIA: 'https://asia-en.onepiece-cardgame.com/'
};

const YGO_US_CATEGORIES = [
  { path: 'booster-pack/', type: 'Booster Pack' },
  { path: 'structure-deck/', type: 'Structure Deck' },
  { path: 'starter-deck/', type: 'Starter Deck' },
  { path: 'tins/', type: 'Tin' },
  { path: 'speed-duel/', type: 'Speed Duel' },
  { path: 'tournament-packs/', type: 'OTS Tournament Pack' },
  { path: 'others/', type: 'Box Set' }
];

const BOOSTER_TYPE_RE = /パック|擴充包|補充包|booster/i;
const ACCESSORY_TYPE_RE = /sleeve|playmat|binder|card\s*case|supply\s*set|accessories|周辺商品|スリーブ|プレイマット|バインダー|カードケース|卡套|桌墊|遊戲墊|卡冊|周邊|サプライ/i;

export function decodeHtml(text) {
  return String(text || '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#8217;|&#x27;/gi, "'")
    .replace(/&#8211;|&#8212;/g, '-')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeText(text) {
  return decodeHtml(text)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[「」『』【】\[\]()（）〈〉《》・·.!！?？:：'’"“”\-ー—～~／\/,、\s]/g, '');
}

export function slugify(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'unknown';
}

export function normalizeSetCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function seriesDisplayName(series) {
  return decodeHtml(series.nameZh || series.nameJa || series.nameEn || series.officialCode || '')
    .replace(/^.*?系列｜/, '');
}

/** 與 series-band.js cover() 相同規則：系列沒有 imageUrl 且沒有任何 seriesId 對應的 sealed-product 有 imageUrl。 */
export function findMissingCoverSeries(seriesList, productList) {
  const covered = new Set();
  for (const row of productList || []) {
    if (row?.seriesId && row.imageUrl && row.imageKind === 'sealed-product') {
      covered.add(row.seriesId);
    }
  }
  return (seriesList || []).filter(series => {
    if (!series?.id || !TARGET_GAMES.has(series.game)) return false;
    if (series.imageUrl || covered.has(series.id)) return false;
    if (series.game === 'yugioh' && series.region !== 'US') return false;
    if (series.game === 'onepiece' && !['TW', 'ASIA'].includes(series.region)) return false;
    const skipPromo = SKIP_PROMO_SERIES[series.game];
    if (skipPromo && skipPromo(series.officialCode)) return false;
    return true;
  });
}

export function loadRiskAcceptedSources(registryPath = REGISTRY_PATH) {
  const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  const policies = registry?.imageDisplayPolicies || {};
  return new Set(Object.entries(policies).filter(([, v]) => v === 'risk-accepted').map(([k]) => k));
}

export function sourceForSeries(game, region, riskAcceptedSources = null) {
  const source = OFFICIAL_PRODUCT_SOURCES[`${game}:${region}`] || null;
  if (!source) return null;
  if (riskAcceptedSources && !riskAcceptedSources.has(source)) {
    throw new Error(`SOURCE_NOT_RISK_ACCEPTED:${source}`);
  }
  return source;
}

// ---- 各官網 HTML 解析器（皆 export 供單元測試使用）----

/** UNION ARENA 商品頁（jp / tc / en 共用結構）。排除周邊（卡套、桌墊、卡冊等）。 */
export function parseUaProducts(html, baseUrl) {
  const items = [];
  for (const li of String(html || '').match(/<li class="productsDetail"[\s\S]*?<\/li>/g) || []) {
    const href = li.match(/<a href="([^"]+)"/)?.[1];
    const img = li.match(/<img[^>]+src="([^"]+)"/)?.[1];
    const titleRaw = li.match(/class="js_productsTit">([\s\S]*?)<\/span>/)?.[1] || '';
    const title = decodeHtml(titleRaw.replace(/<br\s*\/?>/gi, ' '));
    if (!href || !img || !title) continue;

    let kind = null;
    let productType = null;
    if (href.startsWith('./boosters/')) {
      const precious = /プレシャス|珍藏|precious/i.test(title);
      kind = precious ? 'precious-booster' : 'booster';
      productType = precious ? '珍藏補充包' : '補充包';
    } else if (href.startsWith('./decks/')) {
      const advanced = /アドバンスド|進階|advanced/i.test(title);
      kind = advanced ? 'advanced-deck' : 'starter-deck';
      productType = advanced ? '進階牌組' : '起始牌組';
    } else if (href.startsWith('./other/new_card_selection/')) {
      kind = 'new-card-selection';
      productType = 'NEW CARD SELECTION';
    } else if (href.startsWith('./other/cardset/')) {
      kind = 'card-set';
      productType = '卡片組';
    } else {
      continue;
    }

    const strippedName = title
      .replace(/^(?:PRECIOUS\s*|プレシャス|珍藏)?(?:ブースターパック|補充包|BOOSTER\s+PACK)\s*/i, '')
      .replace(/^(?:スタートデッキ|アドバンスドデッキ|起始牌組|進階牌組|STARTER\s+DECK|ADVANCED\s+DECK)\s*/i, '')
      .trim();

    items.push({
      kind,
      productType,
      productName: title,
      strippedName,
      code: title.match(/【([A-Z0-9]+)】|\[([A-Z0-9]+)\]/)?.slice(1).find(Boolean) || null,
      imageUrl: new URL(img, baseUrl).href,
      sourceUrl: new URL(href, baseUrl).href
    });
  }
  return items;
}

/** 航海王亞洲官網商品頁（asia-tc / asia-en）。修正 st01-04.php／st15-20.php 多卡盒共用同網址的問題。 */
export function parseOnePieceOfficialProducts(html, baseUrl) {
  const items = [];
  for (const box of String(html || '').split('<li class="linkListColBox"').slice(1)) {
    const href = box.match(/<a href="([^"]+)" class="linkListColItem"/)?.[1];
    if (!href) continue;
    const category = decodeHtml(box.match(/^\s*data-cat="([^"]+)"/)?.[1] || '');
    const img = box.match(/<img[^>]+data-src="([^"]+)"/)?.[1] || box.match(/<img[^>]+src="([^"]+)"/)?.[1];
    const title = decodeHtml(box.match(/<h4 class="linkListColTitle">([\s\S]*?)<\/h4>/)?.[1] || '');
    if (!img || !title) continue;
    if (ACCESSORY_TYPE_RE.test(`${category} ${title}`)) continue;

    const codeMatch = title.match(/[[【]((?:OP|ST|EB|PRB)-?\d+)[\]】]/i);
    const code = codeMatch ? codeMatch[1].toUpperCase().replace(/^([A-Z]+)-?(\d+)$/, '$1-$2') : null;
    const isDeck = category === 'decks' || /^ST-/i.test(code || '') || /起始牌組|starter\s*deck/i.test(title);
    items.push({
      productName: title,
      productType: isDeck ? '起始牌組' : '補充包',
      code,
      imageUrl: new URL(img, baseUrl).href,
      sourceUrl: new URL(href, baseUrl).href
    });
  }
  return items;
}

/** 黑白雙翼日版官網商品列表頁（ws-tcg.com/products/?title=...）。 */
export function parseWeissJpProducts(html, baseUrl = 'https://ws-tcg.com/products/') {
  const items = [];
  for (const li of String(html || '').match(/<li class="products__item">[\s\S]*?<\/a>\s*<\/li>/g) || []) {
    const href = li.match(/<a href="([^"]+)" class="products__link"/)?.[1];
    const img = li.match(/<div class="products__thumbImg"><img[^>]+src="([^"]+)"/)?.[1];
    const cats = [...li.matchAll(/<li class="products__catItem">([\s\S]*?)<\/li>/g)].map(m => decodeHtml(m[1]));
    const name = decodeHtml(li.match(/<p class="products__name">([\s\S]*?)<\/p>/)?.[1] || '');
    if (!href || !img || !name) continue;
    const catText = cats.join(' / ');
    if (ACCESSORY_TYPE_RE.test(`${catText} ${name}`)) continue;
    const isTd = /トライアルデッキ|trial\s*deck/i.test(catText);
    const isBp = /ブースター|booster|エクストラブースター|プレミアムブースター/i.test(catText);
    if (!isTd && !isBp) continue;

    items.push({
      productName: `${catText} ${name}`.trim(),
      strippedName: name,
      productType: isTd ? 'トライアルデッキ' : (cats[0] || 'ブースターパック'),
      isTrialDeck: isTd,
      isBooster: isBp,
      imageUrl: new URL(img, baseUrl).href,
      sourceUrl: new URL(href, baseUrl).href
    });
  }
  return items;
}

/** 黑白雙翼英文官網商品歸檔頁（en.ws-tcg.com/products/products-archive/?titles=...）。 */
export function parseWeissEnProducts(html, baseUrl = 'https://en.ws-tcg.com/products/products-archive/') {
  const items = [];
  for (const li of String(html || '').match(/<li class="c-product__item">[\s\S]*?<\/li>/g) || []) {
    const href = li.match(/<a href="([^"]+)"/)?.[1];
    const img = li.match(/<img[^>]+src="([^"]+)"/)?.[1];
    const cat = decodeHtml(li.match(/<p class="c-product__category">([\s\S]*?)<\/p>/)?.[1] || '');
    const title = decodeHtml(li.match(/<p class="c-product__ttl">([\s\S]*?)<\/p>/)?.[1] || '');
    if (!href || !img || !title) continue;
    if (ACCESSORY_TYPE_RE.test(`${cat} ${title}`)) continue;
    const isTd = /trial\s*deck/i.test(cat) || /^trial\s*deck/i.test(title);
    const isBp = /booster/i.test(cat) || /^(?:premium\s+|extra\s+)?booster\s+pack/i.test(title);
    if (!isTd && !isBp) continue;

    const strippedName = title
      .replace(/^(?:Premium\s+|Extra\s+)?Booster\s+Pack\s+/i, '')
      .replace(/^Trial\s+Deck\+?\s+/i, '')
      .trim();

    items.push({
      productName: title,
      strippedName,
      productType: cat || (isTd ? 'Trial Deck' : 'Booster Pack'),
      isTrialDeck: isTd,
      isBooster: isBp,
      imageUrl: new URL(img, baseUrl).href,
      sourceUrl: new URL(href, baseUrl).href
    });
  }
  return items;
}

/** 排球少年官方商品頁（takaratomy.co.jp/products/haikyuvobacabreak/product/）。排除周辺商品。 */
export function parseHaikyuuProducts(html, baseUrl = 'https://www.takaratomy.co.jp/products/haikyuvobacabreak/product/') {
  const items = [];
  const seen = new Set();
  for (const match of String(html || '').matchAll(/<a[^>]+href="([^"]+\.html)"[^>]*>([\s\S]*?)<\/a>/g)) {
    const href = match[1];
    const body = match[2];
    const img = body.match(/<img[^>]+src="([^"]+)"/)?.[1];
    if (!img || /\/common\/|logo/i.test(img)) continue;
    const text = decodeHtml(body);
    if (!text || ACCESSORY_TYPE_RE.test(`${href} ${img} ${text}`)) continue;
    const code = text.match(/\b(HV-[A-Z0-9]+|HVBP\d*)\b/i)?.[1]?.toUpperCase() || null;
    const isBooster = /ブースターパック/.test(text);
    const isDeck = /スターターデッキ|デッキ/.test(text);
    if (!isBooster && !isDeck && !code) continue;
    const sourceUrl = new URL(href, baseUrl).href;
    if (seen.has(sourceUrl)) continue;
    seen.add(sourceUrl);
    items.push({
      productName: text.replace(/\s*発売日[\s\S]*$/, '').trim(),
      productType: isBooster ? 'ブースターパック' : 'スターターデッキ',
      code,
      imageUrl: new URL(img, baseUrl).href,
      sourceUrl
    });
  }
  return items;
}

/** 遊戲王美版官網商品分類頁（www.yugioh-card.com/en/products/<category>/）。 */
export function parseYugiohUsProducts(html, productType, baseUrl = 'https://www.yugioh-card.com/en/products/') {
  const items = [];
  for (const li of String(html || '').match(/<li[^>]*>\s*<div class="bg"><\/div>[\s\S]*?<\/li>/g) || []) {
    const img = li.match(/<img[^>]+src="([^"]+)"/)?.[1];
    const title = decodeHtml(li.match(/<h3[^>]*>([\s\S]*?)<\/h3>/)?.[1] || '');
    const href = li.match(/<a class="btn"[^>]+href="([^"]+)"/)?.[1]
      || li.match(/<a[^>]+href="([^"]*\/en\/products\/[^"]+)"/)?.[1];
    if (!img || !title || !href) continue;
    if (ACCESSORY_TYPE_RE.test(`${productType} ${title} ${href}`)) continue;
    const sourceUrl = new URL(href, baseUrl).href;
    const slug = new URL(sourceUrl).pathname.replace(/\/+$/, '').split('/').pop()?.toLowerCase() || '';
    const strippedName = title.replace(/^Yu-Gi-Oh!\s*(?:TRADING CARD GAME\s*|TCG\s*)?/i, '').trim();
    items.push({
      productName: title,
      strippedName,
      productType,
      slug,
      imageUrl: new URL(img, baseUrl).href,
      sourceUrl
    });
  }
  return items;
}

// ---- 對應規則（皆 export 供單元測試使用）----

function pickPreferredCandidate(candidates, reason) {
  if (!candidates.length) return { matched: null, reason: 'no-matching-official-product' };
  if (candidates.length === 1) return { matched: candidates[0], reason };
  const boosters = candidates.filter(c => BOOSTER_TYPE_RE.test(String(c.productType || '')) || c.isBooster);
  if (boosters.length === 1) return { matched: boosters[0], reason: `${reason}+prefer-booster` };
  return { matched: null, reason: `ambiguous-candidates:${candidates.length}` };
}

export function matchUaSeries(series, products) {
  const code = String(series.officialCode || '').toUpperCase();
  const rawName = decodeHtml(series.nameZh || series.nameJa || series.nameEn || '');
  const sNorm = normalizeText(rawName);
  if (!sNorm) return { matched: null, reason: 'missing-series-name' };

  let allowedKinds;
  if (/^PC\d+BT$/i.test(code)) allowedKinds = ['precious-booster'];
  else if (/BT$/i.test(code)) allowedKinds = ['booster'];
  else if (/ST$/i.test(code)) allowedKinds = ['starter-deck'];
  else if (/DC$|AD$/i.test(code)) allowedKinds = ['advanced-deck'];
  else if (/new\s*card\s*selection/i.test(rawName)) allowedKinds = ['new-card-selection'];
  else if (/premium\s*card\s*set/i.test(rawName)) allowedKinds = ['card-set'];
  else allowedKinds = ['booster', 'precious-booster', 'starter-deck', 'advanced-deck', 'new-card-selection', 'card-set'];

  const pool = products.filter(p => allowedKinds.includes(p.kind));
  const codeMatches = code ? pool.filter(p => p.code && normalizeSetCode(p.code) === normalizeSetCode(code)) : [];
  if (codeMatches.length) return pickPreferredCandidate(codeMatches, 'code');

  const nameMatches = pool.filter(p => normalizeText(p.strippedName) === sNorm || normalizeText(p.productName) === sNorm);
  return pickPreferredCandidate(nameMatches, 'exact-name+kind');
}

export function matchOnePieceSeries(series, products) {
  const targetCode = normalizeSetCode(series.officialCode);
  if (targetCode) {
    const byCode = products.filter(p => p.code && normalizeSetCode(p.code) === targetCode);
    if (byCode.length) return pickPreferredCandidate(byCode, 'official-code');
  }
  const sNorm = normalizeText(seriesDisplayName(series));
  const byName = products.filter(p => normalizeText(p.productName) === sNorm);
  return pickPreferredCandidate(byName, 'exact-name');
}

export function matchWeissSeries(series, products) {
  const code = String(series.officialCode || '').toUpperCase();
  if (/^BRO\d+$/i.test(code)) {
    return { matched: null, reason: 'event-promo-series' };
  }
  const isTd = /-TD$/i.test(code) || /^\[TD\]/i.test(String(series.nameJa || ''));
  const rawName = decodeHtml(series.nameJa || series.nameEn || series.nameZh || '')
    .replace(/^\[TD\]\s*/i, '')
    .replace(/^(?:プレミアム|エクストラ)?ブースターパック\s*/i, '')
    .replace(/^トライアルデッキ\+?\s*/i, '')
    .trim();
  const sNorm = normalizeText(rawName);
  if (!sNorm) return { matched: null, reason: 'missing-series-name' };

  const kindPool = isTd
    ? products.filter(p => p.isTrialDeck)
    : products.filter(p => !p.isTrialDeck);

  const exact = kindPool.filter(p => normalizeText(p.strippedName) === sNorm || normalizeText(p.productName) === sNorm);
  return pickPreferredCandidate(exact, isTd ? 'exact-name+trial-deck' : 'exact-name+booster');
}

export function matchHaikyuuSeries(series, products) {
  const targetCode = normalizeSetCode(series.officialCode);
  if (targetCode) {
    const byCode = products.filter(p => p.code && normalizeSetCode(p.code) === targetCode);
    if (byCode.length) return pickPreferredCandidate(byCode, 'official-code');
  }
  const sNorm = normalizeText(series.nameJa || series.nameZh || '');
  if (!sNorm) return { matched: null, reason: 'no-matching-official-product' };
  const byName = products.filter(p => normalizeText(p.productName) === sNorm);
  return pickPreferredCandidate(byName, 'exact-name');
}

export function matchYugiohUsSeries(series, products) {
  const code = String(series.officialCode || '').trim().toLowerCase();
  if (code) {
    const slugMatches = products.filter(p => {
      const sl = String(p.slug || '').toLowerCase();
      return sl === code
        || sl === `bp-${code}`
        || sl === `sd-${code}`
        || sl === `st-${code}`
        || sl === `tin-${code}`
        || sl.endsWith(`-${code}`)
        || sl.startsWith(`${code}-`);
    });
    if (slugMatches.length) return pickPreferredCandidate(slugMatches, 'slug-code');
  }
  const rawName = decodeHtml(series.nameEn || seriesDisplayName(series));
  const stripped = rawName.replace(/^Yu-Gi-Oh!\s*(?:TRADING CARD GAME\s*|TCG\s*)?/i, '').trim();
  const sNorm = normalizeText(rawName);
  const sNormStripped = normalizeText(stripped);
  if (!sNormStripped) return { matched: null, reason: 'no-matching-official-product' };

  const nameMatches = products.filter(p =>
    normalizeText(p.strippedName) === sNormStripped || normalizeText(p.productName) === sNorm
  );
  return pickPreferredCandidate(nameMatches, 'exact-name');
}

// ---- SQL 產生器 ----

export function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function buildCoverProductId(game, seriesId, existingIds = new Set()) {
  const base = `${game}-cover-${slugify(seriesId)}`;
  if (!existingIds.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!existingIds.has(candidate)) return candidate;
  }
}

export function buildCoverRows(matched, { existingIds = new Set(), generatedAt = new Date().toISOString() } = {}) {
  const usedIds = new Set(existingIds);
  const byDb = { main: [], ip2: [] };
  for (const item of matched) {
    const db = item.db === 'ip2' ? 'ip2' : 'main';
    const id = buildCoverProductId(item.game, item.seriesId, usedIds);
    usedIds.add(id);
    const language = REGION_LANGUAGE[item.region] || 'en';
    const nameZh = item.region === 'TW' ? item.productName : null;
    const nameJa = item.region === 'JP' ? item.productName : null;
    const nameEn = (item.region === 'US' || item.region === 'ASIA') ? item.productName : null;
    byDb[db].push({
      id,
      game_id: item.game,
      series_id: item.seriesId,
      official_code: item.officialCode || null,
      product_type: item.productType,
      name_zh: nameZh,
      name_ja: nameJa,
      name_en: nameEn,
      region: item.region,
      language,
      image_url: item.imageUrl,
      image_kind: 'sealed-product',
      source: item.source,
      source_url: item.sourceUrl,
      updated_at: generatedAt
    });
  }
  return byDb;
}

export function buildCoversSql(matched, { existingIds = new Set(), generatedAt = new Date().toISOString() } = {}) {
  const byDb = buildCoverRows(matched, { existingIds, generatedAt });
  const lines = [
    `-- Official product covers plan generated at ${generatedAt}`,
    '-- Review before applying manually. Do NOT run automatically.'
  ];
  for (const db of ['main', 'ip2']) {
    const rows = byDb[db];
    lines.push('', `-- === Database: ${db} (${rows.length} rows) ===`);
    if (!rows.length) {
      lines.push('-- (no rows)');
      continue;
    }
    const tuples = rows.map(r => `  (${[
      r.id, r.game_id, r.series_id, r.official_code, r.product_type,
      r.name_zh, r.name_ja, r.name_en, r.region, r.language,
      r.image_url, r.image_kind, r.source, r.source_url, r.updated_at
    ].map(sqlLiteral).join(', ')})`);
    lines.push(
      'insert into tcg_products (id, game_id, series_id, official_code, product_type, name_zh, name_ja, name_en, region, language, image_url, image_kind, source, source_url, updated_at) values',
      `${tuples.join(',\n')}`,
      'on conflict (id) do nothing;'
    );
  }
  return `${lines.join('\n')}\n`;
}

// ---- 禮貌抓站與圖片驗證 ----

function createPoliteClient({ delayMs = HOST_DELAY_MS, fetchFn = globalThis.fetch } = {}) {
  const hostQueue = new Map();
  const hostLastAt = new Map();
  const blockedHosts = new Set();

  function scheduleHost(host, fn) {
    const prev = hostQueue.get(host) || Promise.resolve();
    const run = prev.then(async () => {
      const wait = Math.max(0, delayMs - (Date.now() - (hostLastAt.get(host) || 0)));
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      hostLastAt.set(host, Date.now());
      return fn();
    });
    hostQueue.set(host, run.catch(() => {}));
    return run;
  }

  function looksBlocked(status, contentType = '', bodySnippet = '') {
    if ([401, 403, 429].includes(status)) return true;
    if (/text\/html/i.test(contentType) && /captcha|cloudflare|access denied|attention required|verify you are human/i.test(bodySnippet)) {
      return true;
    }
    return false;
  }

  async function fetchText(url, { accept = 'text/html' } = {}) {
    const host = new URL(url).hostname;
    if (blockedHosts.has(host)) return { ok: false, blocked: true, status: 403, text: '' };
    return scheduleHost(host, async () => {
      if (blockedHosts.has(host)) return { ok: false, blocked: true, status: 403, text: '' };
      try {
        const res = await fetchFn(url, {
          method: 'GET',
          headers: { 'User-Agent': USER_AGENT, Accept: accept },
          signal: AbortSignal.timeout(30000)
        });
        const ct = res.headers.get('content-type') || '';
        const text = await res.text();
        if (looksBlocked(res.status, ct, text.slice(0, 2000))) {
          blockedHosts.add(host);
          return { ok: false, blocked: true, status: res.status, text: '' };
        }
        return { ok: res.ok, blocked: false, status: res.status, text };
      } catch (error) {
        return { ok: false, blocked: false, status: 0, error: error.message, text: '' };
      }
    });
  }

  async function verifyImage(url) {
    let parsed;
    try {
      parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { ok: false, reason: 'non-http-url' };
    } catch {
      return { ok: false, reason: 'invalid-url' };
    }
    const host = parsed.hostname;
    if (blockedHosts.has(host)) return { ok: false, blocked: true, reason: `blocked-host:${host}` };
    return scheduleHost(host, async () => {
      if (blockedHosts.has(host)) return { ok: false, blocked: true, reason: `blocked-host:${host}` };
      try {
        const res = await fetchFn(url, {
          method: 'GET',
          headers: { 'User-Agent': USER_AGENT, Accept: 'image/*,*/*;q=0.8' },
          signal: AbortSignal.timeout(30000)
        });
        const ct = String(res.headers.get('content-type') || '');
        try { await res.body?.cancel(); } catch {}
        if ([401, 403, 429].includes(res.status)) {
          blockedHosts.add(host);
          return { ok: false, blocked: true, reason: `blocked-host:${host}:${res.status}` };
        }
        if (res.status !== 200) return { ok: false, reason: `image-http-${res.status}` };
        if (!/^image\//i.test(ct)) return { ok: false, reason: `image-non-image-ct:${ct || 'empty'}` };
        return { ok: true, contentType: ct };
      } catch (error) {
        return { ok: false, reason: `image-fetch-error:${error.message}` };
      }
    });
  }

  return { fetchText, verifyImage, getBlockedHosts: () => [...blockedHosts].sort() };
}

// ---- 各遊戲收集流程 ----

async function collectUaCatalog(client, regions) {
  const byRegion = {};
  for (const region of regions) {
    const url = UA_REGION_PATHS[region];
    if (!url) continue;
    const res = await client.fetchText(url);
    byRegion[region] = res.ok ? parseUaProducts(res.text, url) : { blocked: res.blocked, error: res.status || res.error };
  }
  return byRegion;
}

async function collectOnePieceCatalog(client, regions) {
  const byRegion = {};
  for (const region of regions) {
    const base = ONEPIECE_REGION_BASES[region];
    if (!base) continue;
    const items = [];
    const seen = new Set();
    let blocked = false;
    for (const subcat of ['decks', 'boosters']) {
      for (let page = 1; page <= 10; page++) {
        const res = await client.fetchText(`${base}products/?subcategory=${subcat}&page=${page}`);
        if (res.blocked) { blocked = true; break; }
        if (!res.ok) break;
        const parsed = parseOnePieceOfficialProducts(res.text, base);
        if (!parsed.length) break;
        let added = 0;
        for (const item of parsed) {
          const key = `${item.code || ''}|${item.productName}|${item.imageUrl}`;
          if (!seen.has(key)) { seen.add(key); items.push(item); added++; }
        }
        if (!added) break;
      }
      if (blocked) break;
    }
    byRegion[region] = blocked ? { blocked: true } : items;
  }
  return byRegion;
}

function weissJpQueryTerms(seriesList) {
  const terms = new Set();
  for (const s of seriesList) {
    const raw = decodeHtml(s.nameJa || '')
      .replace(/^\[TD\]\s*/i, '')
      .replace(/^(?:プレミアム|エクストラ)?ブースターパック\s*/i, '')
      .replace(/\s*Vol\.\d+\s*$/i, '')
      .replace(/^[「『](.+)[」』]$/, '$1')
      .trim();
    if (raw) terms.add(raw);
  }
  return [...terms];
}

function weissEnQueryTerms(seriesList) {
  const terms = new Set();
  for (const s of seriesList) {
    const raw = decodeHtml(s.nameEn || '').split(':')[0].trim();
    if (raw) terms.add(raw);
  }
  return [...terms];
}

async function collectWeissCatalog(client, missingSeries) {
  const result = { JP: [], US: [] };
  const jpSeries = missingSeries.filter(s => s.region === 'JP');
  if (jpSeries.length) {
    const seen = new Set();
    let blocked = false;
    for (const term of weissJpQueryTerms(jpSeries)) {
      const url = `https://ws-tcg.com/products/?title=${encodeURIComponent(term)}`;
      const res = await client.fetchText(url);
      if (res.blocked) { blocked = true; break; }
      if (!res.ok) continue;
      for (const item of parseWeissJpProducts(res.text, url)) {
        if (!seen.has(item.sourceUrl)) { seen.add(item.sourceUrl); result.JP.push(item); }
      }
    }
    if (blocked) result.JP = { blocked: true };
  }
  const usSeries = missingSeries.filter(s => s.region === 'US');
  if (usSeries.length) {
    const seen = new Set();
    let blocked = false;
    for (const term of weissEnQueryTerms(usSeries)) {
      const url = `https://en.ws-tcg.com/products/products-archive/?titles=${encodeURIComponent(term)}`;
      const res = await client.fetchText(url);
      if (res.blocked) { blocked = true; break; }
      if (!res.ok) continue;
      for (const item of parseWeissEnProducts(res.text, url)) {
        if (!seen.has(item.sourceUrl)) { seen.add(item.sourceUrl); result.US.push(item); }
      }
    }
    if (blocked) result.US = { blocked: true };
  }
  return result;
}

async function collectHaikyuuCatalog(client) {
  const url = 'https://www.takaratomy.co.jp/products/haikyuvobacabreak/product/';
  const res = await client.fetchText(url);
  return res.ok ? parseHaikyuuProducts(res.text, url) : { blocked: res.blocked, error: res.status || res.error };
}

async function collectYugiohUsCatalog(client) {
  const base = 'https://www.yugioh-card.com/en/products/';
  const items = [];
  const seen = new Set();
  for (const { path: catPath, type } of YGO_US_CATEGORIES) {
    const url = `${base}${catPath}`;
    const res = await client.fetchText(url);
    if (res.blocked) return { blocked: true };
    if (!res.ok) continue;
    for (const item of parseYugiohUsProducts(res.text, type, url)) {
      const key = `${item.sourceUrl}|${item.imageUrl}`;
      if (!seen.has(key)) { seen.add(key); items.push(item); }
    }
  }
  return items;
}

// ---- 主執行流程 ----

export async function runCollection({ log = console.log } = {}) {
  const riskAccepted = loadRiskAcceptedSources();
  const client = createPoliteClient();

  log('Fetching public catalog and products API...');
  const [catRes, prodRes] = await Promise.all([
    client.fetchText(CATALOG_API_URL, { accept: 'application/json' }),
    client.fetchText(PRODUCTS_API_URL, { accept: 'application/json' })
  ]);
  if (!catRes.ok || !prodRes.ok) {
    throw new Error(`PUBLIC_API_FAILED:catalog=${catRes.status},products=${prodRes.status}`);
  }
  const catalogJson = JSON.parse(catRes.text);
  const productsJson = JSON.parse(prodRes.text);
  const allSeries = catalogJson?.data?.series || [];
  const existingProducts = productsJson?.data || [];
  const existingProductIds = new Set(existingProducts.map(p => p.id).filter(Boolean));
  const missing = findMissingCoverSeries(allSeries, existingProducts);
  log(`Target missing-cover series: ${missing.length}`);

  const uaRegions = [...new Set(missing.filter(s => s.game === 'union-arena').map(s => s.region))];
  const opRegions = [...new Set(missing.filter(s => s.game === 'onepiece').map(s => s.region))];
  const wsMissing = missing.filter(s => s.game === 'weiss-schwarz');

  log('Fetching official product pages (per-host >= 1s polite rate)...');
  const [uaByRegion, opByRegion, wsByRegion, hqProducts, ygoProducts] = await Promise.all([
    collectUaCatalog(client, uaRegions),
    collectOnePieceCatalog(client, opRegions),
    collectWeissCatalog(client, wsMissing),
    missing.some(s => s.game === 'haikyuu') ? collectHaikyuuCatalog(client) : Promise.resolve([]),
    missing.some(s => s.game === 'yugioh') ? collectYugiohUsCatalog(client) : Promise.resolve([])
  ]);

  const candidates = [];
  const unmatched = [];

  for (const series of missing) {
    const seriesName = seriesDisplayName(series);
    let pool = null;
    let res = null;
    if (series.game === 'union-arena') {
      pool = uaByRegion[series.region];
      if (Array.isArray(pool)) res = matchUaSeries(series, pool);
    } else if (series.game === 'onepiece') {
      pool = opByRegion[series.region];
      if (Array.isArray(pool)) res = matchOnePieceSeries(series, pool);
    } else if (series.game === 'weiss-schwarz') {
      pool = wsByRegion[series.region];
      if (Array.isArray(pool)) res = matchWeissSeries(series, pool);
    } else if (series.game === 'haikyuu') {
      pool = hqProducts;
      if (Array.isArray(pool)) res = matchHaikyuuSeries(series, pool);
    } else if (series.game === 'yugioh') {
      pool = ygoProducts;
      if (Array.isArray(pool)) res = matchYugiohUsSeries(series, pool);
    }

    if (!Array.isArray(pool)) {
      unmatched.push({
        seriesId: series.id,
        game: series.game,
        region: series.region,
        officialCode: series.officialCode || null,
        seriesName,
        reason: pool?.blocked ? 'host-blocked' : `fetch-failed:${pool?.error || 'unknown'}`
      });
      continue;
    }

    if (!res?.matched) {
      unmatched.push({
        seriesId: series.id,
        game: series.game,
        region: series.region,
        officialCode: series.officialCode || null,
        seriesName,
        reason: res?.reason || 'no-matching-official-product'
      });
      continue;
    }

    const source = sourceForSeries(series.game, series.region, riskAccepted);
    candidates.push({
      seriesId: series.id,
      game: series.game,
      region: series.region,
      officialCode: series.officialCode || null,
      seriesName,
      productName: res.matched.productName,
      productType: res.matched.productType,
      imageUrl: res.matched.imageUrl,
      sourceUrl: res.matched.sourceUrl,
      source,
      db: dbForGame(series.game),
      matchReason: res.reason
    });
  }

  log(`Verifying ${candidates.length} candidate image URLs (GET 200 + image/*, per-host >= 1s)...`);
  const verifyCache = new Map();
  const matched = [];
  let verifiedCount = 0;

  await Promise.all(candidates.map(async entry => {
    let checkPromise = verifyCache.get(entry.imageUrl);
    if (!checkPromise) {
      checkPromise = client.verifyImage(entry.imageUrl);
      verifyCache.set(entry.imageUrl, checkPromise);
    }
    const check = await checkPromise;
    verifiedCount++;
    if (verifiedCount % 25 === 0 || verifiedCount === candidates.length) {
      log(`  verified ${verifiedCount}/${candidates.length}`);
    }
    if (check.ok) {
      matched.push(entry);
    } else {
      unmatched.push({
        seriesId: entry.seriesId,
        game: entry.game,
        region: entry.region,
        officialCode: entry.officialCode,
        seriesName: entry.seriesName,
        reason: check.reason || 'image-verify-failed'
      });
    }
  }));

  const sortKey = item => `${item.game}:${item.region}:${item.officialCode || ''}:${item.seriesId}`;
  matched.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  unmatched.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));

  const generatedAt = new Date().toISOString();
  const plan = {
    generatedAt,
    matched,
    unmatched,
    blockedHosts: client.getBlockedHosts()
  };

  fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  const jsonPath = path.join(OUTPUT_DIR, 'official-covers-plan.json');
  const sqlPath = path.join(OUTPUT_DIR, 'official-covers-plan.sql');
  fs.writeFileSync(jsonPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
  fs.writeFileSync(sqlPath, buildCoversSql(matched, { existingIds: existingProductIds, generatedAt }), 'utf8');

  log(`Wrote ${jsonPath} (matched=${matched.length}, unmatched=${unmatched.length}, blockedHosts=${plan.blockedHosts.length})`);
  log(`Wrote ${sqlPath}`);
  return plan;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCollection().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
