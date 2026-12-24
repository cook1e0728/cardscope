// 從 PokeAPI CSV 與站內訓練家對照表產生日版寶可夢 eBay 查詢用英文對照表（data/pokemon-ja-en.json）。
// 僅供執行期組裝 eBay 搜尋字串（ebayQueryName），不寫入資料庫也不覆蓋 name_en。
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SPECIES_CSV_URL = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv';
const ITEMS_CSV_URL = 'https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/item_names.csv';
const TRAINER_ZH_PATH = fileURLToPath(new URL('../data/pokemon-trainer-names-zh.json', import.meta.url));
const OUT_PATH = fileURLToPath(new URL('../data/pokemon-ja-en.json', import.meta.url));

export const jaKey = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');

// 解析 RFC-4180 CSV 列，避免道具英文名含引號或逗號時切錯欄位。
export function parseCsvRows(text) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell === '') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some(col => col !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    if (row.some(col => col !== '')) rows.push(row);
  }
  return rows;
}

const sortObject = map => Object.fromEntries([...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)));

// 解析 PokeAPI names CSV（local_language_id: 1=日文, 9=英文），同日文鍵對到多個英文時捨棄。
export function parsePokeApiNamesCsv(text) {
  const byId = new Map();
  for (const cols of parseCsvRows(text).slice(1)) {
    const id = String(cols[0] || '').trim();
    const lang = String(cols[1] || '').trim();
    const name = String(cols[2] || '').trim().normalize('NFKC');
    if (!id || !name || (lang !== '1' && lang !== '9')) continue;
    const entry = byId.get(id) || {};
    entry[lang === '1' ? 'ja' : 'en'] = name;
    byId.set(id, entry);
  }
  const map = new Map(), dup = new Set();
  for (const { ja, en } of byId.values()) {
    if (!ja || !en) continue;
    const key = jaKey(ja);
    if (!key || dup.has(key)) continue;
    if (map.has(key)) {
      if (map.get(key) !== en) { map.delete(key); dup.add(key); }
    } else {
      map.set(key, en);
    }
  }
  return sortObject(map);
}

// 從 data/pokemon-trainer-names-zh.json 擷取 illustrator-via-ja:／effect-illustrator-via-ja: 的日→英對照，衝突則捨棄。
export function extractTrainersFromZhJson(data) {
  const map = new Map(), dup = new Set();
  for (const entry of Array.isArray(data?.en) ? data.en : []) {
    const en = String(entry?.en || '').trim().normalize('NFKC');
    if (!en) continue;
    for (const basis of Array.isArray(entry?.basis) ? entry.basis : []) {
      const m = /^(?:effect-)?illustrator-via-ja:(.+)$/.exec(String(basis || ''));
      if (!m) continue;
      const key = jaKey(m[1]);
      if (!key || dup.has(key)) continue;
      if (map.has(key)) {
        if (map.get(key) !== en) { map.delete(key); dup.add(key); }
      } else {
        map.set(key, en);
      }
    }
  }
  return sortObject(map);
}

export function buildPokemonJaEnDict({ speciesCsv, itemsCsv, trainerZhJson }) {
  return {
    license: 'Species and item names from PokeAPI (BSD-3-Clause) https://github.com/PokeAPI/pokeapi',
    species: parsePokeApiNamesCsv(speciesCsv),
    items: parsePokeApiNamesCsv(itemsCsv),
    trainers: extractTrainersFromZhJson(trainerZhJson)
  };
}

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'CardScope/1.0' } });
  if (!res.ok) throw new Error(`HTTP_${res.status}:${url}`);
  return res.text();
}

async function main() {
  const [speciesCsv, itemsCsv] = await Promise.all([fetchText(SPECIES_CSV_URL), fetchText(ITEMS_CSV_URL)]);
  const trainerZhJson = JSON.parse(readFileSync(TRAINER_ZH_PATH, 'utf8'));
  const output = buildPokemonJaEnDict({ speciesCsv, itemsCsv, trainerZhJson });
  writeFileSync(OUT_PATH, `${JSON.stringify(output, null, 1)}\n`, 'utf8');
  console.log(JSON.stringify({
    species: Object.keys(output.species).length,
    items: Object.keys(output.items).length,
    trainers: Object.keys(output.trainers).length
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error?.message || error);
    process.exit(1);
  });
}
