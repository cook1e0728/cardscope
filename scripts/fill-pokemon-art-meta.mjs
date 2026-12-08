// Populate metadata.art = { illustrator, dexId, evolveFrom, stage, nameLocal } for Pokemon art-rarity cards from TCGdex API.
// Dry-run by default; --apply writes only where metadata ? 'art' is false, in batches of <= 500 rows (one transaction each).
// Usage: node scripts/fill-pokemon-art-meta.mjs [--out plan.json] [--batch 500] [--limit N] [--apply]
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
export const ART_RARITIES = ['AR', 'SAR', 'CHR', 'CSR', 'SA'];
const MAX_BATCH = 500;
const CONCURRENCY = 4;

export const TARGETS_SQL = `select id, metadata->>'tcgdexId' as tcgdex_id
from tcg_cards
where game_id = 'pokemon'
  and rarity in ('AR','SAR','CHR','CSR','SA')
  and metadata ? 'tcgdexId'
  and not (metadata ? 'art')
order by id`;

export function tcgdexLangFromCardId(id) {
  const s = String(id || '');
  if (s.startsWith('pokemon-tcgdex-ja-')) return 'ja';
  if (s.startsWith('pokemon-tcgdex-tw-')) return 'zh-tw';
  return null;
}

const cleanStr = v => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s || null;
};

export function artMetaFromTcgdex(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const illustrator = cleanStr(json.illustrator);
  const dexId = Array.isArray(json.dexId)
    ? json.dexId.map(Number).filter(n => Number.isInteger(n) && n > 0)
    : [];
  const evolveFrom = cleanStr(json.evolveFrom);
  const stage = cleanStr(json.stage);
  const nameLocal = cleanStr(json.name);
  if (!illustrator && dexId.length === 0 && !evolveFrom) return null;
  return { illustrator, dexId, evolveFrom, stage, nameLocal };
}

export const sqlLiteral = value => `'${String(value ?? '').replace(/'/g, "''")}'`;

export function buildUpdateStatement(id, art) {
  return `update tcg_cards set metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('art', ${sqlLiteral(JSON.stringify(art))}::jsonb) where id = ${sqlLiteral(id)} and not (metadata ? 'art');`;
}

export function buildBatchSql(entries) {
  if (!entries?.length) return '';
  return `begin;\n${entries.map(({ id, art }) => buildUpdateStatement(id, art)).join('\n')}\ncommit;\n`;
}

function sql(query, file = false) {
  let dir, path;
  try {
    if (file) {
      dir = mkdtempSync(join(tmpdir(), 'artmeta-'));
      path = join(dir, 'q.sql');
      writeFileSync(path, query, 'utf8');
    }
    const out = execFileSync('node', [RUN_SQL, ...(file ? [path] : ['--read-only', '-e', query])], {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024
    });
    return JSON.parse(out);
  } finally {
    if (path) { try { unlinkSync(path); } catch {} }
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
  }
}

async function fetchTcgdexCard(lang, tcgdexId) {
  const url = `https://api.tcgdex.net/v2/${lang}/cards/${encodeURIComponent(tcgdexId)}`;
  const headers = { 'User-Agent': 'CardSeek-data-script', Accept: 'application/json' };
  let res;
  try {
    res = await fetch(url, { headers });
  } catch {
    res = await fetch(url, { headers });
  }
  if (res.status === 404) return { status: 404, json: null };
  if (!res.ok) return { status: res.status, json: null };
  return { status: res.status, json: await res.json() };
}

async function main() {
  const args = process.argv.slice(2);
  const arg = k => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  const out = arg('--out');
  const rawBatch = Number(arg('--batch'));
  const batchSize = Number.isFinite(rawBatch) && rawBatch > 0 ? Math.min(MAX_BATCH, Math.floor(rawBatch)) : MAX_BATCH;
  const rawLimit = Number(arg('--limit'));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : null;

  let targets = sql(TARGETS_SQL);
  if (limit) targets = targets.slice(0, limit);

  const stats = { targets: targets.length, matched: 0, skippedLang: 0, notFound: 0, failed: 0, empty: 0 };
  const plan = new Array(targets.length).fill(null);
  let cursor = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= targets.length) break;
      const row = targets[idx];
      const lang = tcgdexLangFromCardId(row.id);
      if (!lang || !row.tcgdex_id) { stats.skippedLang++; continue; }
      try {
        const { status, json } = await fetchTcgdexCard(lang, row.tcgdex_id);
        if (status === 404) { stats.notFound++; continue; }
        if (status < 200 || status >= 300 || !json) { stats.failed++; continue; }
        const art = artMetaFromTcgdex(json);
        if (!art) { stats.empty++; continue; }
        plan[idx] = { id: row.id, art };
        stats.matched++;
      } catch {
        stats.failed++;
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, targets.length)) }, worker));
  const entries = plan.filter(Boolean);
  if (out) writeFileSync(out, JSON.stringify(entries, null, 2));

  console.log(JSON.stringify({ stats }, null, 2));
  const sample = entries.filter((_, i) => i % Math.max(1, Math.floor(entries.length / 20)) === 0).slice(0, 20);
  console.log('SAMPLE', JSON.stringify(sample, null, 2));
  if (!args.includes('--apply')) return console.log('dry-run only (pass --apply to write)');

  let updated = 0;
  for (let i = 0; i < entries.length; i += batchSize) {
    const chunk = entries.slice(i, i + batchSize);
    const t = Date.now();
    sql(buildBatchSql(chunk), true);
    const sec = (Date.now() - t) / 1000;
    updated += chunk.length;
    console.log(`batch ${Math.floor(i / batchSize) + 1}: sent ${chunk.length}, ${sec}s`);
  }
  console.log(JSON.stringify({ updated }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(e => { console.error(e.message); process.exit(1); });
}
