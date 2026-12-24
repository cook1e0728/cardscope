// 美版寶可夢卡（pokemontcg）補日文名，讓日文介面先顯示日文（站長 12-20）。英文名、中文名不動。
// 把 data/pokemon-ja-en.json（PokeAPI 寶可夢／道具＋站內訓練家對照）反過來查：英文名只對到一個日文名才用。
// 只收整名相同、「寶可夢名＋ex/GX/V…」、地區型態／かがやく／メガ 前綴與基本能量；「Blaine's Ninetales」「Bagon δ」這類一律不猜。
// 預設乾跑；--apply 只寫入 name_ja 仍是空的卡。用法：node scripts/fill-pokemon-en-ja-names.mjs [--apply]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { sql, applySql } from './fill-pokemon-tw-ja-en-names.mjs';

const JA_EN = JSON.parse(readFileSync(new URL('../data/pokemon-ja-en.json', import.meta.url), 'utf8'));
const enKey = value => String(value ?? '').normalize('NFKC').replace(/[’‘]/g, "'").replace(/\s*([♀♂])/g, '$1').replace(/\s+/g, ' ').trim().toLowerCase();
const PREFIXES = [['radiant ', 'かがやく'], ['alolan ', 'アローラ'], ['galarian ', 'ガラル'], ['hisuian ', 'ヒスイ'], ['paldean ', 'パルデア'], ['mega ', 'メガ']];
const ENERGY = { grass: '草', fire: '炎', water: '水', lightning: '雷', psychic: '超', fighting: '闘', darkness: '悪', metal: '鋼', fairy: 'フェアリー' };
const SUFFIX_RE = /^(.+?)[\s-](VSTAR|VMAX|V-UNION|LV\.X|BREAK|ex|EX|GX|V)$/;

export function buildEnJa(dict = JA_EN) {
  const map = new Map(), dead = new Set();
  for (const part of ['species', 'items', 'trainers']) for (const [ja, en] of Object.entries(dict[part] || {})) {
    const key = enKey(en);
    if (!key || dead.has(key)) continue;
    if (map.has(key) && map.get(key) !== ja) { map.delete(key); dead.add(key); } else map.set(key, ja);
  }
  return map;
}

function species(name, map) {
  const key = enKey(name);
  if (map.has(key)) return map.get(key);
  for (const [en, ja] of PREFIXES) if (key.startsWith(en) && map.has(key.slice(en.length))) return ja + map.get(key.slice(en.length));
  return null;
}

// 英文卡名 → 日文卡名，不確定回 null
export function resolveEnToJa(nameEn, map) {
  const name = String(nameEn ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
  const energy = /^(?:basic )?(\w+) energy$/i.exec(name);
  if (energy && ENERGY[energy[1].toLowerCase()]) return `基本${ENERGY[energy[1].toLowerCase()]}エネルギー`;
  const whole = species(name, map);
  if (whole) return whole;
  const m = SUFFIX_RE.exec(name), base = m && species(m[1], map);
  return base ? base + m[2] : null;
}

async function main() {
  const map = buildEnJa();
  const rows = sql(`select id, name_en from tcg_cards where game_id='pokemon' and source='pokemontcg' and name_ja is null and name_en is not null`);
  const plan = rows.map(r => ({ id: r.id, name_ja: resolveEnToJa(r.name_en, map), jaBasis: 'en-dictionary' })).filter(p => p.name_ja);
  const byId = new Map(rows.map(r => [r.id, r.name_en]));
  console.log(JSON.stringify({ missing: rows.length, fill: plan.length }));
  console.log(plan.filter((_, i) => i % Math.floor(plan.length / 40) === 0).map(p => `${byId.get(p.id)} -> ${p.name_ja}`).join('\n'));
  const misses = {}; for (const r of rows) if (!resolveEnToJa(r.name_en, map)) misses[r.name_en] = (misses[r.name_en] || 0) + 1;
  console.log('TOP MISSES', Object.entries(misses).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => `${k}(${v})`).join(', '));
  if (!process.argv.includes('--apply')) return console.log('dry-run only (pass --apply to write)');
  let updated = 0;
  for (let i = 0; i < plan.length; i += 500) {
    const [r] = sql(applySql(plan.slice(i, i + 500)), true);
    updated += Number(r.updated);
  }
  console.log(JSON.stringify({ updated }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
