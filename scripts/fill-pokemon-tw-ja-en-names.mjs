// 台版寶可夢卡補日文名／英文名（站長 12-20 要求：切到日文／英文介面時不要再顯示中文）。原本的 name_zh 不動。
// 日文名：同系列代號＋同卡號的日版卡（台版彈與日版彈同代號同編號），該位置所有日版卡只有一個日文名時才借。
//   但特典卡（SV-P、S-P、M-P）與牌組（svk、svhm、mbd…）台日編號不同：每次執行先用中文字典交叉核對，
//   一個系列至少 3 張可比對且不一致 <= 5% 才採用編號對應（12-20 實測：特典卡幾乎全錯，一般彈只有「きずぐすり／キズぐすり」這種寫法差）。
// 英文名：日文名經 data/pokemon-ja-en.json 對照（resolvePokemonJaToEn）；沒有日文名的（亞洲限定彈 AC／AS／SC 等）
//   改用中文名對 PokeAPI 繁中名（寶可夢、道具）與 data/pokemon-trainer-names-zh.json（訓練家、型態），只收整名完全相同、或「寶可夢名＋ex/V/GX…」。
//   同一個中文名對到兩個以上答案就不填；訓練家的寶可夢（「莉佳的霸王花」）、名探偵等前綴一律不猜。
// 預設乾跑；--apply 只寫入仍是空的欄位，每批 <= 500 列（一個 transaction），並把新名字加進 aliases／search_text 讓日英文也搜得到。
// 用法：node scripts/fill-pokemon-tw-ja-en-names.mjs [--out plan.json] [--apply]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolvePokemonJaToEn } from '../providers/pokemon-ja-en.mjs';
import { parseCsvRows } from './build-pokemon-ja-en.mjs';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const JA_EN = JSON.parse(readFileSync(new URL('../data/pokemon-ja-en.json', import.meta.url), 'utf8'));
const TRAINER_ZH = JSON.parse(readFileSync(new URL('../data/pokemon-trainer-names-zh.json', import.meta.url), 'utf8'));
const SPECIES_CSV_URL = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv';
const ITEMS_CSV_URL = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/item_names.csv';
export const TW_SOURCES = ['tcgdex-zh-tw', 'asia-pokemon-card-official-tw'];
const SUFFIX_RE = /^(.+?)\s*(VSTAR|VMAX|V-UNION|LV\.X|BREAK|ex|EX|GX|V)$/;
export const zhKey = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');

// 對照表：同一個鍵對到不同值就整個作廢（寧可不填也不要填錯）
function addUnique(map, dead, key, value) {
  if (!key || !value || dead.has(key)) return;
  if (map.has(key) && map.get(key) !== value) { map.delete(key); dead.add(key); return; }
  map.set(key, value);
}

// PokeAPI names CSV（local_language_id：4=繁中、11=日文、9=英文）→ 中文鍵 { ja, en }
export function zhDictFromPokeApi(csvTexts) {
  const ja = new Map(), en = new Map(), deadJa = new Set(), deadEn = new Set();
  for (const text of csvTexts) {
    const byId = new Map();
    for (const cols of parseCsvRows(text).slice(1)) {
      const [id, lang, name] = [cols[0], cols[1], String(cols[2] || '').trim().normalize('NFKC')];
      if (!id || !name || !['4', '9', '11'].includes(lang)) continue;
      (byId.get(id) || byId.set(id, {}).get(id))[lang] = name;
    }
    for (const row of byId.values()) {
      const key = zhKey(row['4']);
      addUnique(ja, deadJa, key, row['11']);
      addUnique(en, deadEn, key, row['9']);
    }
  }
  return { ja, en, deadJa, deadEn };
}

export function buildZhDict(pokeApiCsvTexts, trainer = TRAINER_ZH) {
  const dict = zhDictFromPokeApi(pokeApiCsvTexts);
  for (const row of trainer.ja || []) addUnique(dict.ja, dict.deadJa, zhKey(row.zh), String(row.ja || '').normalize('NFKC'));
  for (const row of [...(trainer.en || []), ...(trainer.forms || [])]) addUnique(dict.en, dict.deadEn, zhKey(row.zh), String(row.en || '').normalize('NFKC'));
  return dict;
}

// 中文卡名 → 目標語言名：整名相同，或「寶可夢名＋後綴」。其他（訓練家的寶可夢、未知前綴）回 null。
export function resolveZh(nameZh, map) {
  const key = zhKey(nameZh);
  if (!key) return null;
  if (map.has(key)) return map.get(key);
  const m = SUFFIX_RE.exec(key);
  if (!m || !map.has(m[1])) return null;
  const base = map.get(m[1]);
  return `${base}${/[぀-ヿ]$/.test(base) ? '' : ' '}${m[2]}`; // 日文「カメックスex」不空格，英文「Blastoise ex」空一格
}

// 每個系列的編號對應可信度：至少 3 張中文字典也解得出日文名、且不一致 <= 5%
export function trustedSetsFrom(rows, zh, { minCompared = 3, maxBadRate = 0.05 } = {}) {
  const stats = new Map();
  for (const row of rows) {
    if (!row.jp_ja) continue;
    const fromZh = resolveZh(row.name_zh, zh.ja), s = stats.get(row.s) || stats.set(row.s, { compared: 0, bad: 0 }).get(row.s);
    if (fromZh) { s.compared++; if (zhKey(fromZh) !== zhKey(row.jp_ja)) s.bad++; }
  }
  return { trusted: new Set([...stats].filter(([, s]) => s.compared >= minCompared && s.bad / s.compared <= maxBadRate).map(([k]) => k)), stats };
}

// row：{ id, s, name_zh, name_ja, name_en, jp_ja } → { id, name_ja?, name_en?, jaBasis?, enBasis? } 或 null
export function planRow(row, zh, trustedSets) {
  const out = { id: row.id }, jp = trustedSets.has(row.s) ? row.jp_ja : null;
  let ja = row.name_ja;
  if (!ja) {
    ja = jp || resolveZh(row.name_zh, zh.ja);
    if (ja) { out.name_ja = ja; out.jaBasis = jp ? 'same-set-number-jp' : 'zh-dictionary'; }
  }
  if (!row.name_en) {
    const fromJa = ja ? resolvePokemonJaToEn(ja, JA_EN) : null, en = fromJa || resolveZh(row.name_zh, zh.en);
    if (en) { out.name_en = en; out.enBasis = fromJa ? 'ja-dictionary' : 'zh-dictionary'; }
  }
  return out.name_ja || out.name_en ? out : null;
}

export const planSql = () => `with tw as (
  select c.id, c.name_zh, c.name_ja, c.name_en, upper(p.local_set_code) s, p.local_card_number n
  from tcg_cards c join tcg_printings p on p.card_id = c.id and p.region = 'TW'
  where c.game_id = 'pokemon' and c.source in (${TW_SOURCES.map(s => `'${s}'`).join(',')}) and (c.name_ja is null or c.name_en is null)
), jp as (
  select upper(p.local_set_code) s, p.local_card_number n, min(c.name_ja) name_ja
  from tcg_printings p join tcg_cards c on c.id = p.card_id
  where c.game_id = 'pokemon' and p.region = 'JP' and c.name_ja is not null
  group by 1, 2 having count(distinct c.name_ja) = 1
)
select tw.id, min(tw.s) s, min(tw.name_zh) name_zh, min(tw.name_ja) name_ja, min(tw.name_en) name_en,
       case when count(distinct jp.name_ja) = 1 then min(jp.name_ja) end jp_ja
from tw left join jp using (s, n) group by tw.id`;

export const applySql = batch => `with p as (select * from jsonb_to_recordset($twplan$${JSON.stringify(batch)}$twplan$::jsonb) as x(id text, name_ja text, name_en text, "jaBasis" text, "enBasis" text)),
u as (
  update public.tcg_cards c set
    name_ja = coalesce(c.name_ja, p.name_ja),
    name_en = coalesce(c.name_en, p.name_en),
    aliases = (select array_agg(distinct a) from unnest(coalesce(c.aliases, '{}') || array_remove(array[p.name_ja, p.name_en], null)) a),
    search_text = concat_ws(' ', c.search_text, case when c.name_ja is null then p.name_ja end, case when c.name_en is null then p.name_en end),
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_strip_nulls(jsonb_build_object('nameJaBasis', case when c.name_ja is null then p."jaBasis" end, 'nameEnBasis', case when c.name_en is null then p."enBasis" end)),
    updated_at = now()
  from p
  where c.id = p.id and ((c.name_ja is null and p.name_ja is not null) or (c.name_en is null and p.name_en is not null))
  returning c.id
)
select count(*) updated from u;`;

export function sql(query, file = false) {
  let path;
  try {
    if (file) { path = join(mkdtempSync(join(tmpdir(), 'twnames-')), 'q.sql'); writeFileSync(path, query); }
    const out = execFileSync('node', [RUN_SQL, ...(file ? [path] : ['--read-only', '-e', query])], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(out);
  } finally { if (path) unlinkSync(path); }
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'CardSeek/1.0 (+https://cardseektcg.com)' } });
  if (!res.ok) throw new Error(`HTTP_${res.status}:${url}`);
  return res.text();
}

async function main() {
  const args = process.argv.slice(2), out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  const zh = buildZhDict(await Promise.all([fetchText(SPECIES_CSV_URL), fetchText(ITEMS_CSV_URL)]));
  const rows = sql(planSql()), { trusted, stats } = trustedSetsFrom(rows, zh), plan = rows.map(row => planRow(row, zh, trusted)).filter(Boolean);
  if (out) writeFileSync(out, JSON.stringify(plan, null, 1));
  const count = (key, value) => plan.filter(p => p[key] === value).length;
  const untrusted = [...stats].filter(([k]) => !trusted.has(k)).map(([k, s]) => `${k}(${s.bad}/${s.compared})`);
  console.log(JSON.stringify({
    missing: rows.length, withJa: plan.filter(p => p.name_ja).length, withEn: plan.filter(p => p.name_en).length,
    jaBasis: { sameSetNumberJp: count('jaBasis', 'same-set-number-jp'), zhDictionary: count('jaBasis', 'zh-dictionary') },
    enBasis: { jaDictionary: count('enBasis', 'ja-dictionary'), zhDictionary: count('enBasis', 'zh-dictionary') },
    trustedSets: trusted.size, untrustedSets: untrusted
  }, null, 1));
  const byId = new Map(rows.map(r => [r.id, r]));
  console.log('SAMPLE', JSON.stringify(plan.filter((_, i) => i % Math.max(1, Math.floor(plan.length / 40)) === 0).slice(0, 40)
    .map(p => `${p.id} | ${byId.get(p.id).name_zh} -> ja:${p.name_ja || '-'} (${p.jaBasis || ''}) en:${p.name_en || '-'} (${p.enBasis || ''})`), null, 1));
  if (!args.includes('--apply')) return console.log('dry-run only (pass --apply to write)');
  let updated = 0;
  for (let i = 0; i < plan.length; i += 500) {
    const t = Date.now(), [r] = sql(applySql(plan.slice(i, i + 500)), true), sec = (Date.now() - t) / 1000;
    updated += Number(r.updated);
    console.log(`batch ${i / 500 + 1}: updated ${r.updated}, ${sec}s`);
    if (sec > 40) { console.log('batch too slow, stopping'); break; }
  }
  console.log(JSON.stringify({ updated }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
