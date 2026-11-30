// Pokemon Trainer/Energy cards without a Chinese name: fill name_zh from data/pokemon-trainer-names-zh.json.
// The dictionary maps US English names and JP Japanese names to a Chinese name that already appears on a TW official card.
// English pairs come from TCGdex: same era, type and illustrator on the EN and zh-TW versions (mutual best match or
// elimination), directly or through the JA version; JP pairs come from PokeAPI item names. Each entry keeps its evidence in basis.
// Dry-run by default; --apply writes only where name_zh is still empty.
// Usage: node scripts/fill-pokemon-trainer-zh-names.mjs [--apply]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const DICT = fileURLToPath(new URL('../data/pokemon-trainer-names-zh.json', import.meta.url));
const SIDES = ['en', 'ja', 'forms'];
export const BASIS = 'trainer-dictionary';
const TAG = '$' + 'trainer' + '$';
const WHERE = {
  en: "c.source = 'pokemontcg' and c.metadata->>'supertype' in ('Trainer', 'Energy') and c.name_en = p.k",
  // Pokemon cards whose English name carries a form (Teal Mask Ogerpon ex -> 厄鬼椪 碧草面具ex).
  forms: "c.source = 'pokemontcg' and c.metadata->>'supertype' = 'Pokémon' and c.name_en = p.k",
  ja: "c.name_ja = p.k and exists (select 1 from public.tcg_series s where s.id = c.series_id and s.region = 'JP')",
};

// side: 'en' | 'ja' | 'forms'; rows: [{ k, zh, basis }]. Writes only empty name_zh, same columns as the cross-version fill.
export const applySql = (side, rows) => `with p as (select * from jsonb_to_recordset(${TAG}${JSON.stringify(rows)}${TAG}::jsonb) as x(k text, zh text, basis text)),
u as (
  update public.tcg_cards c set
    name_zh = p.zh,
    aliases = case when p.zh = any(coalesce(c.aliases, '{}')) then c.aliases else coalesce(c.aliases, '{}') || p.zh end,
    search_text = p.zh || ' ' || coalesce(c.search_text, ''),
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('nameZhBasis', '${BASIS}', 'nameZhRule', p.basis),
    updated_at = now()
  from p
  where c.game_id = 'pokemon' and nullif(btrim(c.name_zh), '') is null and ${WHERE[side]}
  returning c.id
)
select count(*) updated from u;`;

// Dictionary file -> { en: rows, ja: rows } in applySql's shape; a key listed twice is an error.
export function loadDictionary(text) {
  const dict = JSON.parse(text), out = {};
  for (const side of SIDES) {
    const seen = new Set();
    const field = side === 'forms' ? 'en' : side;
    out[side] = (dict[side] || []).map(e => {
      if (seen.has(e[field])) throw new Error(`duplicate ${side} key: ${e[field]}`);
      seen.add(e[field]);
      return { k: e[field], zh: e.zh, basis: e.basis.join(',') };
    });
  }
  return out;
}

function sql(query, file = false) {
  let path;
  try {
    if (file) { path = join(mkdtempSync(join(tmpdir(), 'zhtr-')), 'q.sql'); writeFileSync(path, query); }
    return JSON.parse(execFileSync('node', [RUN_SQL, ...(file ? [path] : ['--read-only', '-e', query])], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  } finally { if (path) unlinkSync(path); }
}

const TOTAL = `select count(*) total, count(*) filter (where nullif(btrim(name_zh), '') is not null) with_zh from tcg_cards where game_id = 'pokemon'`;

async function main() {
  const dict = loadDictionary(readFileSync(DICT, 'utf8'));
  console.log(JSON.stringify({ en: dict.en.length, ja: dict.ja.length, coverageBefore: sql(TOTAL) }));
  if (!process.argv.includes('--apply')) return console.log('dry-run only (pass --apply to write)');
  for (const side of SIDES) console.log(side, JSON.stringify(sql(applySql(side, dict[side]), true)));
  console.log(JSON.stringify({ coverageAfter: sql(TOTAL) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
