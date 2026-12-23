#!/usr/bin/env node
// 日版寶可夢老卡（官方卡片搜尋與 TCGdex 都沒有的系列）：以 TCGCSV 的 TCGplayer 日版分類補卡。只新增，不改既有列。
// 計畫檔的系列可帶 seriesId（補進站內既有系列，不建新系列）與 region: 'US'（英文版，TCGplayer 分類 3）。
// 用法：node scripts/import-pokemon-jp-tcgplayer.mjs <plan.json>（預設只印摘要）[--apply]
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CARDS_DB_LIMIT_BYTES, MAX_BATCH_SIZE } from './import-curated-batch.mjs';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const RARITY = { Common: ['C', 32], Uncommon: ['U', 31], Rare: ['R', 30], 'Holo Rare': ['R', 30] };
const field = (p, name) => (p.extendedData || []).find(e => e.name === name)?.value;
const baseName = name => name.replace(/\s*[([].*$/, '').replace(/ - [^ ]*\d[^ ]*$| \d+\/[^ ]+$/, '').trim();
const isBasicEnergy = p => /^(?:Basic )?(?:Grass|Fire|Water|Lightning|Psychic|Fighting|Darkness|Metal|Fairy) Energy$/.test(baseName(p.name))
  && !/Special/.test(field(p, 'CardType') || '');

// 一個 TCGplayer 系列 → 我方的卡。鏡閃與同號同名的重複印刷只留一般版；基本能量不收。
export function buildCards({ code, products, nameJa, nameZh, hasImage }) {
  const kept = new Map();
  const cards = (products || []).filter(p => (field(p, 'Number') || field(p, 'Rarity') || field(p, 'CardType')) && !isBasicEnergy(p) && !/\((?:mirror|reverse) holo/i.test(p.name));
  for (const p of cards.sort((a, b) => a.name.includes('(') - b.name.includes('(') || a.productId - b.productId)) {
    const number = String(field(p, 'Number') || '').match(/^\s*(\d+[a-z]?)(?:\s*\/|\s*$)/i)?.[1] || null;
    const key = number ? `${number}|${baseName(p.name)}` : String(p.productId);
    if (!kept.has(key)) kept.set(key, { p, number });
  }
  const perNumber = new Map();
  for (const { number } of kept.values()) perNumber.set(number, (perNumber.get(number) || 0) + 1);
  return [...kept.values()].map(({ p, number }) => {
    const delta = /\(Delta Species\)/i.test(p.name) ? ' δ' : '', ja = nameJa(p.name), zh = ja && nameZh(ja);
    const [rarity, tier] = RARITY[field(p, 'Rarity')] || [null, null];
    // 用 tp 開頭：全站把 id 結尾的 -p數字 當成異圖。
    const suffix = !number ? `tp${p.productId}` : perNumber.get(number) > 1 ? `${number}-tp${p.productId}` : number;
    return {
      id: `pokemon-tcgplayer-ja-${code}-${suffix}`.toLowerCase(), product: String(p.productId), number, rarity, tier,
      ja: ja ? ja + delta : null, zh: zh ? zh + delta : null, en: baseName(p.name) + delta, raw: field(p, 'Rarity') || null, image: hasImage(p.productId)
    };
  });
}

const REGION = { JP: { category: 85, language: 'ja-JP', prefix: 'ja' }, US: { category: 3, language: 'en-US', prefix: 'en' } };
const regionOf = s => REGION[s.region || 'JP'];
const seriesIdOf = s => s.seriesId || `pokemon-tcgplayer-${regionOf(s).prefix}-${s.code}`.toLowerCase();

const lit = value => value == null ? 'null' : `'${String(value).replaceAll("'", "''")}'`;

export function seriesSql(s, batch) {
  if (s.seriesId) return '';
  const { category, language } = regionOf(s);
  return `insert into public.tcg_series (id, game_id, official_code, provider_id, name_ja, name_en, region, language, source_locale, source, source_url, release_date, metadata)
values (${[seriesIdOf(s), 'pokemon', s.code, s.code, s.ja, s.en, s.region || 'JP', language, language, 'tcgplayer', `https://tcgcsv.com/tcgplayer/${category}/${s.groupId}/products`, s.date].map(lit).join(', ')},
  jsonb_build_object('tcgplayerGroupId', ${Number(s.groupId)}, 'curatedBatch', ${lit(batch)})) on conflict do nothing;`;
}

export function cardsSql(s, cards, batch) {
  const series = lit(seriesIdOf(s)), region = lit(s.region || 'JP'), language = lit(regionOf(s).language);
  return `with src as (select * from jsonb_to_recordset(${lit(JSON.stringify(cards))}::jsonb) as x(id text, product text, number text, rarity text, tier int, ja text, zh text, en text, raw text, image boolean)
), c as (
  insert into public.tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, rarity, rarity_tier, name_ja, name_zh, name_en, aliases, search_text, source, data_status, metadata)
  select id, id, 'pokemon', ${series}, product, number, rarity, tier, ja, zh, en,
    case when number is null then '{}'::text[] else array[${lit(s.code)} || '-' || number] end,
    concat_ws(' ', ja, zh, en, number, ${lit(s.code)} || '-' || number, lower(${lit(s.code)}) || number, number || '/' || ${lit(s.code)}), 'tcgplayer', 'pending',
    jsonb_strip_nulls(jsonb_build_object('tcgplayerProductId', product, 'rawRarity', raw, 'numberStatus', case when number is null then 'not-printed' end, 'curatedBatch', ${lit(batch)}))
  from src on conflict (id) do nothing returning id
), p as (
  insert into public.tcg_printings (card_id, series_id, provider_id, region, language, source_locale, local_set_code, local_card_number, rarity, rarity_code, rarity_label, source, source_url, release_date, data_status, image_rights_status, image_rehost_required, metadata)
  select s.id, ${series}, product, ${region}, ${language}, ${language}, ${lit(s.code)}, number, rarity, rarity, rarity, 'tcgplayer', 'https://www.tcgplayer.com/product/' || product, ${lit(s.date)}::date, 'pending', 'not-provided', false, jsonb_build_object('tcgplayerProductId', product)
  from src s join c on c.id = s.id returning card_id
), i as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select s.id, s.id, ${language}, 'tcgplayer', 'https://product-images.tcgplayer.com/fit-in/400x400/' || product || '.jpg', 'https://www.tcgplayer.com/product/' || product, true, 'not-provided', 'ADR 0031 curated ' || ${lit(batch)}
  from src s join c on c.id = s.id where s.image returning card_id
)
select (select count(*) from c) cards, (select count(*) from p) printings, (select count(*) from i) images;`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = JSON.parse(readFileSync(process.argv[2], 'utf8')), apply = process.argv.includes('--apply');
  const dir = mkdtempSync(join(tmpdir(), 'jp-tcgplayer-')), file = join(dir, 'q.sql');
  const sql = query => { writeFileSync(file, query); return JSON.parse(execFileSync(process.execPath, [RUN_SQL, file], { encoding: 'utf8' })); };
  const total = plan.series.reduce((n, s) => n + s.cards.length, 0);
  console.log(`${plan.batch}：${plan.series.length} 系列、${total} 張`);
  if (new Set(plan.series.flatMap(s => s.cards.map(c => c.id))).size !== total) throw new Error('計畫裡有重複的卡片 id');
  if (apply) for (const s of plan.series) {
    const size = Number(sql('select pg_database_size(current_database()) v')[0].v);
    if (size >= CARDS_DB_LIMIT_BYTES) { console.error(`資料庫 ${Math.round(size / 1048576)} MB，達到上限，停在 ${s.code}`); process.exit(1); }
    const done = { cards: 0, printings: 0, images: 0 };
    for (let i = 0; i < s.cards.length; i += MAX_BATCH_SIZE) {
      const [r] = sql((i ? '' : seriesSql(s, plan.batch) + '\n') + cardsSql(s, s.cards.slice(i, i + MAX_BATCH_SIZE), plan.batch));
      for (const k in done) done[k] += Number(r[k]);
    }
    console.log(s.code, s.cards.length, JSON.stringify(done), `${Math.round(size / 1048576)}MB`);
  }
  rmSync(dir, { recursive: true, force: true });
}
