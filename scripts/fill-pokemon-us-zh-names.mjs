// US Pokemon cards without a Chinese name: compose [region prefix] + species + [ex/V/VMAX/VSTAR/GX/EX] from names already in the database.
// Species pairs (English -> official Traditional Chinese) come only from US cards that already carry a name_zh, joined by national Pokedex number.
// With --csv (PokeAPI pokemon_species_names.csv), species the database lacks come from PokeAPI (language 9 en -> 4 zh-Hant); the database wins on conflict.
// Prefixes: regional forms, Mega -> 超級 (TW official 超級路卡利歐ex), and trainer owners ("Misty's " -> "<小霞的>", the TW official card format).
// Owner pairs are derived, not typed: an English owner maps to the TW owner whose "<X的>species" cards share at least two species with it, only when that best match is unique.
// Dry-run by default; --apply writes only where name_zh is still empty, in batches of <= 500 rows (one transaction each).
// Usage: node scripts/fill-pokemon-us-zh-names.mjs [--csv pokemon_species_names.csv] [--out plan.json] [--apply]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
// shortcut: only affixes whose zh form is attested in official TW/JP names (阿羅拉 九尾GX, 洗翠 火爆獸VSTAR, 超級, 光輝, FORMS); Dark/Light, Team X's and gym-leader names are left empty.
export const REGIONAL = { 'Alolan ': '阿羅拉', 'Galarian ': '伽勒爾', 'Hisuian ': '洗翠', 'Paldean ': '帕底亞' };
// Same separator the existing US mechanism uses ("噴火龍 ex"); "-GX"/"-EX" become " GX"/" EX".
export const SUFFIX = { '': '', ' ex': ' ex', ' V': ' V', ' VSTAR': ' VSTAR', ' VMAX': ' VMAX', '-GX': ' GX', '-EX': ' EX' };
const STRIP = [' VSTAR', ' VMAX', ' ex', ' V'];
const ZH_AFFIX = /\s*(ex|EX|GX|V|VMAX|VSTAR)$/;

// PokeAPI csv text -> Map(dex -> { en, zh }) for species with both an English and a zh-Hant name.
export function parsePokeapiEn(text) {
  const byId = new Map();
  for (const line of text.split(/\r?\n/).slice(1)) {
    const [id, lang, name] = line.split(',');
    if (!name || (lang !== '9' && lang !== '4')) continue;
    const e = byId.get(Number(id)) || {};
    e[lang === '9' ? 'en' : 'zh'] = name.trim().normalize('NFKC');
    byId.set(Number(id), e);
  }
  return new Map([...byId].filter(([, e]) => e.en && e.zh).map(([id, e]) => [id, { en: e.en, zh: e.zh }]));
}

// usRows: US cards ({ name_en, dex, st }); twNames: TW official names like "<小霞的>寶石海星ex" -> { "Misty's ": "<小霞的>" }.
export function deriveOwners(usRows, twNames, species) {
  const zhDex = new Map(), twByOwner = new Map(), usByOwner = new Map(), owners = {};
  for (const [dex, s] of species) zhDex.set(s.zh, zhDex.has(s.zh) ? null : dex);
  for (const name of twNames) {
    const m = /^<(.+?)的>(.+)$/.exec(name.normalize('NFKC'));
    const dex = m && zhDex.get(m[2].replace(ZH_AFFIX, '').trim());
    if (dex) (twByOwner.get(m[1]) || twByOwner.set(m[1], new Set()).get(m[1])).add(dex);
  }
  for (const r of usRows) {
    const m = r.st === 'Pokémon' && r.dex?.length === 1 && /^(.+?'s )/.exec(r.name_en || '');
    if (m) (usByOwner.get(m[1]) || usByOwner.set(m[1], new Set()).get(m[1])).add(r.dex[0]);
  }
  const overlap = (a, b) => [...a].filter(x => b.has(x)).length;
  const best = (dexes, pool) => {
    const s = [...pool].map(([k, d]) => [k, overlap(dexes, d)]).sort((a, b) => b[1] - a[1]);
    return s[0]?.[1] >= 2 && s[0][1] > (s[1]?.[1] || 0) ? s[0][0] : null;
  };
  // Mutual best match only: Team Rocket's many species would otherwise pull in Sabrina's, Brock's, Koga's.
  for (const [en, dexes] of usByOwner) {
    const zh = best(dexes, twByOwner);
    if (zh && best(twByOwner.get(zh), usByOwner) === en) owners[en] = `<${zh}的>`;
  }
  return owners;
}

export function buildSpecies(rows, pokeapi = new Map()) {
  const byDex = new Map();
  for (const r of rows) {
    if (!r.name_zh || r.st !== 'Pokémon' || r.dex?.length !== 1) continue;
    const list = byDex.get(r.dex[0]) || [];
    list.push([r.name_en, r.name_zh]);
    byDex.set(r.dex[0], list);
  }
  const species = new Map();
  for (const [dex, list] of byDex) {
    list.sort((a, b) => a[0].length - b[0].length);
    let [en, zh] = list[0];
    for (const s of STRIP) if (en.endsWith(s) && zh.endsWith(s)) { en = en.slice(0, -s.length); zh = zh.slice(0, -s.length); break; }
    if (list.every(([e, z]) => e === en ? z === zh : e.startsWith(`${en} `) && z.startsWith(`${zh} `))) species.set(dex, { en, zh });
  }
  for (const [dex, p] of pokeapi) if (!species.has(dex)) species.set(dex, { ...p, src: 'pokeapi' });
  return species;
}

// Basic energy types as TW official cards write them (基本火能量, 基本鬥能量); Fairy never had a TW basic energy, so it stays empty.
export const ENERGY = { Grass: '草', Fire: '火', Water: '水', Lightning: '雷', Psychic: '超', Fighting: '鬥', Darkness: '惡', Metal: '鋼' };

// Named forms as TW official cards print them (焰白酋雷姆GX, 究極奈克洛茲瑪, 奈克洛茲瑪 黃昏之鬃GX, 月月熊 赫月ex): "prefix|species" -> [zh before, zh after].
// Radiant -> 光輝 (光輝噴火龍) and XY "M X-EX" -> 超級 (超級路卡利歐ex) are prefixes in composeZh.
export const FORMS = {
  'White |Kyurem': ['焰白', ''], 'Black |Kyurem': ['闇黑', ''], 'Ultra |Necrozma': ['究極', ''],
  'Dusk Mane |Necrozma': ['', ' 黃昏之鬃'], 'Dawn Wings |Necrozma': ['', ' 拂曉之翼'], 'Bloodmoon |Ursaluna': ['', ' 赫月'],
};

export function composeZh(row, species, owners = {}) {
  const energy = row.st === 'Energy' && /^(?:Basic )?(\w+) Energy$/.exec(row.name_en);
  if (energy && ENERGY[energy[1]]) return { zh: `基本${ENERGY[energy[1]]}能量`, rule: 'basic-energy' };
  if (row.st !== 'Pokémon') return { reason: `supertype:${row.st}` };
  if (!row.dex?.length) return { reason: 'no-pokedex-number' };
  if (row.dex.length > 1) {
    // Tag teams: every "A & B & C-GX" part must be exactly one of the card's species (TW official 妙蛙花&藤藤蛇GX).
    const m = /^(.+?)(-GX)?$/.exec(row.name_en), parts = m[1].split(' & '), byEn = new Map(row.dex.map(d => [species.get(d)?.en, species.get(d)?.zh]));
    if (parts.length !== row.dex.length || !parts.every(p => byEn.get(p))) return { reason: 'tag-team-unresolved' };
    return { zh: `${parts.map(p => byEn.get(p)).join('&')}${m[2] ? ' GX' : ''}`, rule: 'tag-team' };
  }
  const sp = species.get(row.dex[0]);
  if (!sp) return { reason: 'species-not-in-db' };
  // Card and PokeAPI spellings differ in apostrophes and the gap before ♀/♂ (Farfetch'd / Farfetch’d, Nidoran ♀ / Nidoran♀).
  const norm = s => s.replace(/[’‘]/g, "'").replace(/\s+([♀♂])/g, '$1'), name = norm(row.name_en), spEn = norm(sp.en);
  const i = name.indexOf(spEn);
  if (i < 0) return { reason: 'species-name-differs' };
  const prefix = name.slice(0, i), suffix = name.slice(i + spEn.length), form = FORMS[`${prefix}|${sp.en}`];
  if (form) {
    if (!(suffix in SUFFIX)) return { reason: `suffix:${suffix.trim()}` };
    return { zh: `${form[0]}${sp.zh}${form[1]}${SUFFIX[suffix]}`, rule: 'tw-form' };
  }
  const [zhPrefix, rule] = !prefix ? ['', suffix ? 'species-suffix' : 'species'] : prefix in REGIONAL ? [`${REGIONAL[prefix]} `, 'regional-form']
    : prefix === 'Mega ' || prefix === 'M ' ? ['超級', 'mega'] : prefix === 'Radiant ' ? ['光輝', 'radiant']
    : prefix in owners ? [owners[prefix], 'owner'] : [null];
  if (zhPrefix === null) return { reason: `prefix:${prefix.trim()}` };
  if (!(suffix in SUFFIX)) return { reason: `suffix:${suffix.trim()}` };
  return { zh: `${zhPrefix}${sp.zh}${SUFFIX[suffix]}`, rule: sp.src ? `${sp.src}-${rule}` : rule };
}

export function planNames(rows, { pokeapi = new Map(), twNames = [] } = {}) {
  const species = buildSpecies(rows, pokeapi), owners = deriveOwners(rows, twNames, species), plan = [], skipped = new Map();
  for (const r of rows) {
    if (r.name_zh) continue;
    const out = composeZh(r, species, owners);
    if (out.zh) plan.push({ id: r.id, name_en: r.name_en, name_zh: out.zh, rule: out.rule });
    else skipped.set(out.reason, (skipped.get(out.reason) || 0) + 1);
  }
  return { plan, skipped, species, owners };
}

function sql(query, file = false) {
  let path;
  try {
    if (file) { path = join(mkdtempSync(join(tmpdir(), 'zhfill-')), 'q.sql'); writeFileSync(path, query); }
    const out = execFileSync('node', [RUN_SQL, ...(file ? [path] : ['--read-only', '-e', query])], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(out);
  } finally { if (path) unlinkSync(path); }
}

const FETCH_US = `select c.id, c.name_en, c.name_zh, c.metadata->'nationalPokedexNumbers' dex, c.metadata->>'supertype' st
  from tcg_cards c join tcg_series s on s.id=c.series_id where c.game_id='pokemon' and s.region='US' and c.source='pokemontcg'`;
const TW_OWNER_NAMES = `select distinct name_zh from tcg_cards where game_id='pokemon' and name_zh like '<%的>%'
  and (source in ('asia-pokemon-card-official-tw','tcgdex-zh-tw') or metadata->>'nameZhBasis' in ('tw-official','tw-official-same-number'))`;
const COVERAGE = `select s.region, count(*) total, count(*) filter (where nullif(btrim(c.name_zh),'') is not null) with_zh
  from tcg_cards c join tcg_series s on s.id=c.series_id where c.game_id='pokemon' group by 1 order by 1`;

const applySql = batch => `with p as (select * from jsonb_to_recordset($zhplan$${JSON.stringify(batch)}$zhplan$::jsonb) as x(id text, name_en text, name_zh text, rule text)),
u as (
  update public.tcg_cards c set
    name_zh = p.name_zh,
    aliases = case when p.name_zh = any(coalesce(c.aliases, '{}')) then c.aliases else coalesce(c.aliases, '{}') || p.name_zh end,
    search_text = case when starts_with(c.search_text, c.name_en || ' ') then c.name_en || ' ' || p.name_zh || substr(c.search_text, length(c.name_en) + 1) else coalesce(c.search_text || ' ', '') || p.name_zh end,
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('nameZhBasis', 'us-species-affix', 'nameZhRule', p.rule),
    updated_at = now()
  from p
  where c.id = p.id and c.name_en = p.name_en and c.game_id = 'pokemon' and c.source = 'pokemontcg' and nullif(btrim(c.name_zh), '') is null
  returning c.id, p.name_zh
)
select (select count(*) from u) updated, 0 names_inserted;`;

async function main() {
  const args = process.argv.slice(2), out = args.includes('--out') ? args[args.indexOf('--out') + 1] : null;
  const csv = args.includes('--csv') ? args[args.indexOf('--csv') + 1] : null;
  const rows = sql(FETCH_US), { plan, skipped, species, owners } = planNames(rows, {
    pokeapi: csv ? parsePokeapiEn(readFileSync(csv, 'utf8')) : new Map(), twNames: sql(TW_OWNER_NAMES).map(r => r.name_zh)
  });
  if (out) writeFileSync(out, JSON.stringify(plan, null, 1));
  const byRule = {};
  for (const p of plan) byRule[p.rule] = (byRule[p.rule] || 0) + 1;
  console.log(JSON.stringify({ owners, species: species.size, usMissingZh: rows.filter(r => !r.name_zh).length, plan: plan.length, byRule, skipped: Object.fromEntries([...skipped].sort((a, b) => b[1] - a[1])), coverageBefore: sql(COVERAGE) }, null, 1));
  console.log('SAMPLE', JSON.stringify(plan.filter((_, i) => i % Math.max(1, Math.floor(plan.length / 30)) === 0).slice(0, 30).map(p => `${p.id.replace('pokemon-pokemontcg-', '')} | ${p.name_en} -> ${p.name_zh}`), null, 1));
  if (!args.includes('--apply')) return console.log('dry-run only (pass --apply to write)');
  let updated = 0, names = 0;
  for (let i = 0; i < plan.length; i += 500) {
    const t = Date.now(), [r] = sql(applySql(plan.slice(i, i + 500)), true), sec = (Date.now() - t) / 1000;
    updated += Number(r.updated); names += Number(r.names_inserted);
    console.log(`batch ${i / 500 + 1}: updated ${r.updated}, names ${r.names_inserted}, ${sec}s`);
    if (sec > 40) { console.log('batch too slow, stopping'); break; }
  }
  console.log(JSON.stringify({ updated, names, coverageAfter: sql(COVERAGE) }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
