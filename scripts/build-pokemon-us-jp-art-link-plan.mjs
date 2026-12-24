import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { planUsJpArtLinks } from '../providers/pokemon-us-jp-art-link.mjs';
import { tcgdexEnCardId } from '../providers/tcgdex-pricing.mjs';

const EN_SET_MAP_PATH = fileURLToPath(new URL('../data/tcgdex-en-set-map.json', import.meta.url));
const PTCG_DATA_BASE = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en';
const TCGDEX_EN_BASE = 'https://api.tcgdex.net/v2/en/cards';
const TCGDEX_JA_BASE = 'https://api.tcgdex.net/v2/ja/cards';

const US_QUERY = "select c.id, c.provider_id, c.canonical_id, c.name_en, c.name_zh, c.official_card_number num, c.metadata->>'normalizedRarityCode' code, c.metadata->'nationalPokedexNumbers' dex from tcg_cards c where c.id like 'pokemon-pokemontcg-%' and c.metadata->>'normalizedRarityCode' in ('AR','SAR')";
const JP_QUERY = "select j.id, j.canonical_id, j.name_ja, j.name_zh, j.official_card_number num, p.rarity_code code, p.local_set_code setc, j.metadata->'art'->>'illustrator' artist, j.metadata->'art'->'dexId' dex from tcg_cards j join tcg_printings p on p.card_id=j.id and p.region='JP' where j.game_id='pokemon' and p.rarity_code in ('AR','SAR')";

export const usage = [
  'Usage: node scripts/build-pokemon-us-jp-art-link-plan.mjs <us.json> <jp.json> <out-dir> [--actor NAME] [--fetch-cache <file>]',
  '',
  'ADR 0062: plans for private.link_pokemon_us_jp_art. Fills missing illustrators from',
  'pokemon-tcg-data (EN), TCGdex EN, and TCGdex JA (cached in --fetch-cache), then writes',
  'link.sql (gated dry-run + real call per batch, one transaction), link-replay.sql, and',
  'link-report.json.',
  '',
  'Produce input files with node scripts/run-sql.mjs --read-only -e "...":',
  `  us.json: ${US_QUERY}`,
  `  jp.json: ${JP_QUERY}`
].join('\n');

const sqlText = value => `'${String(value).replace(/'/g, "''")}'`;
const clean = value => (typeof value === 'string' ? value.trim() || null : null);
const setIdOf = providerId => {
  const s = String(providerId ?? '');
  return s.includes('-') ? s.slice(0, s.lastIndexOf('-')) : '';
};

const callSql = (plan, actor, dry) =>
  `private.link_pokemon_us_jp_art($plan$${JSON.stringify(plan)}$plan$::jsonb, ${sqlText(actor)}, ${dry})`;

export function buildLinkSql(plans, actor) {
  const total = plans.reduce((n, p) => n + p.rows.length, 0);
  const gated = [`-- ADR 0062: ${plans.length} batches, ${total} links, one transaction.`];
  plans.forEach((plan, i) => gated.push(
    'do $do$',
    'declare d jsonb; r jsonb;',
    'begin',
    `  d := ${callSql(plan, actor, true)};`,
    `  if (d->>'replay')::boolean or (d->>'links')::int <> ${plan.rows.length} then raise exception 'batch ${i + 1} unexpected dry run %', d; end if;`,
    `  r := ${callSql(plan, actor, false)};`,
    `  if (r->>'replay')::boolean or (r->>'links')::int <> ${plan.rows.length} or r->>'planDigest' <> d->>'planDigest' then raise exception 'batch ${i + 1} unexpected link %', r; end if;`,
    'end',
    '$do$;'
  ));
  gated.push('');
  return gated.join('\n');
}

export function buildReplaySql(plans, actor) {
  const replay = plans.flatMap((plan, i) => [
    'do $do$',
    'declare r jsonb;',
    'begin',
    `  r := ${callSql(plan, actor, false)}; if not (r->>'replay')::boolean then raise exception 'batch ${i + 1} replay changed rows %', r; end if;`,
    'end',
    '$do$;'
  ]);
  replay.push('');
  return replay.join('\n');
}

async function fetchJson(url, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'CardScope/1.0' },
    signal: AbortSignal.timeout(15000)
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`FETCH_${res.status}:${url}`);
  return res.json();
}

export async function fillIllustrators(usRows, jpRows, {
  cache = { ptcgEnSets: {}, tcgdexEn: {}, tcgdexJa: {} },
  enSetMap = JSON.parse(readFileSync(EN_SET_MAP_PATH, 'utf8')),
  fetch: fetchImpl = globalThis.fetch
} = {}) {
  cache.ptcgEnSets ??= {};
  cache.tcgdexEn ??= {};
  cache.tcgdexJa ??= {};
  let dirty = false;

  // 1. US artists from pokemon-tcg-data by set.
  const usSetsNeeded = new Set();
  for (const row of usRows) {
    if (clean(row.artist)) continue;
    const setId = setIdOf(row.provider_id);
    if (setId) usSetsNeeded.add(setId);
  }
  for (const setId of [...usSetsNeeded].sort()) {
    if (!(setId in cache.ptcgEnSets)) {
      const data = await fetchJson(`${PTCG_DATA_BASE}/${encodeURIComponent(setId)}.json`, fetchImpl);
      if (Array.isArray(data)) {
        const byId = {};
        for (const card of data) {
          const artist = clean(card?.artist);
          if (card?.id && artist) byId[card.id] = artist;
        }
        cache.ptcgEnSets[setId] = byId;
      } else {
        cache.ptcgEnSets[setId] = null;
      }
      dirty = true;
    }
  }
  for (const row of usRows) {
    if (clean(row.artist)) continue;
    const setId = setIdOf(row.provider_id);
    const artist = setId && cache.ptcgEnSets[setId] ? clean(cache.ptcgEnSets[setId][row.provider_id]) : null;
    if (artist) {
      row.artist = artist;
      row.artistSource = 'pokemon-tcg-data';
    }
  }

  // 2. Fallback US artists from TCGdex English.
  for (const row of usRows) {
    if (clean(row.artist)) continue;
    const setId = setIdOf(row.provider_id);
    const tcgdexId = tcgdexEnCardId(enSetMap?.sets?.[setId], row.num, row.provider_id);
    if (!tcgdexId) continue;
    if (!(tcgdexId in cache.tcgdexEn)) {
      const data = await fetchJson(`${TCGDEX_EN_BASE}/${encodeURIComponent(tcgdexId)}`, fetchImpl);
      cache.tcgdexEn[tcgdexId] = data ? { illustrator: clean(data.illustrator) } : null;
      dirty = true;
    }
    const artist = clean(cache.tcgdexEn[tcgdexId]?.illustrator);
    if (artist) {
      row.artist = artist;
      row.artistSource = 'tcgdex-en';
    }
  }

  // 3. Missing JP illustrators (and dexId) from TCGdex Japanese.
  for (const row of jpRows) {
    if (clean(row.artist)) continue;
    const setc = clean(row.setc);
    const num = clean(row.num);
    if (!setc || !num) continue;
    const tcgdexId = `${setc}-${num}`;
    if (!(tcgdexId in cache.tcgdexJa)) {
      const data = await fetchJson(`${TCGDEX_JA_BASE}/${encodeURIComponent(tcgdexId)}`, fetchImpl);
      const dexId = Array.isArray(data?.dexId)
        ? data.dexId.map(Number).filter(n => Number.isInteger(n) && n > 0)
        : [];
      cache.tcgdexJa[tcgdexId] = data ? { illustrator: clean(data.illustrator), dexId } : null;
      dirty = true;
    }
    const entry = cache.tcgdexJa[tcgdexId];
    if (entry?.illustrator) row.artist = entry.illustrator;
    if ((!Array.isArray(row.dex) || row.dex.length === 0) && entry?.dexId?.length) row.dex = entry.dexId;
  }

  return { cache, dirty };
}

async function main() {
  const args = process.argv.slice(2);
  const positional = [];
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--actor' || args[i] === '--fetch-cache') {
      flags[args[i]] = args[++i];
    } else {
      positional.push(args[i]);
    }
  }
  const [usPath, jpPath, outDir] = positional;
  if (!usPath || !jpPath || !outDir) throw new Error('ARGUMENTS_REQUIRED');

  const actor = flags['--actor'] ?? 'claude-code-local:owner';
  const cachePath = flags['--fetch-cache'] ?? null;
  const usRows = JSON.parse(readFileSync(usPath, 'utf8'));
  const jpRows = JSON.parse(readFileSync(jpPath, 'utf8'));
  const cache = cachePath && existsSync(cachePath)
    ? JSON.parse(readFileSync(cachePath, 'utf8'))
    : { ptcgEnSets: {}, tcgdexEn: {}, tcgdexJa: {} };

  const { dirty } = await fillIllustrators(usRows, jpRows, { cache });
  if (cachePath && dirty) {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, `${JSON.stringify(cache, null, 1)}\n`);
  }

  const { plans, skipped, byUsSet } = planUsJpArtLinks(usRows, jpRows);
  const total = plans.reduce((n, p) => n + p.rows.length, 0);
  const skippedByReason = {};
  for (const row of skipped) skippedByReason[row.reason] = (skippedByReason[row.reason] || 0) + 1;

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'link.sql'), buildLinkSql(plans, actor));
  writeFileSync(join(outDir, 'link-replay.sql'), buildReplaySql(plans, actor));
  writeFileSync(
    join(outDir, 'link-report.json'),
    `${JSON.stringify({ counts: { usTotal: usRows.length, links: total, batches: plans.length, skipped: skipped.length, skippedByReason }, byUsSet, skipped, plans }, null, 1)}\n`
  );
  console.log(JSON.stringify({ usTotal: usRows.length, links: total, batches: plans.length, skipped: skipped.length, skippedByReason, byUsSet }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error.message === 'ARGUMENTS_REQUIRED' ? usage : error.message);
    process.exitCode = 1;
  });
}
