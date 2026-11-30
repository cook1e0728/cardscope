#!/usr/bin/env node
// C1：依遊戲和系列匯出人工策展缺口 CSV（UTF-8 BOM + 防 Excel 轉日期前綴 + row_hash），只讀不寫。
// 用法：node scripts/export-curated-gaps.mjs --game pokemon --series SM5p [--missing images,names,prices] [--out gaps.csv]
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dbForGame } from '../providers/supabase-client.mjs';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const IP2_PROJECT_REF = 'kcqtmmurmggitbivonll';

export const UTF8_BOM = '\uFEFF';
export const READONLY_COLUMNS = Object.freeze([
  'card_id',
  'game',
  'region',
  'series_id',
  'set_code',
  'card_number',
  'name_ja',
  'name_en',
  'current_name_zh',
  'has_image',
  'row_hash'
]);
export const HASH_COLUMNS = Object.freeze(READONLY_COLUMNS.slice(0, -1));
export const EDITABLE_COLUMNS = Object.freeze([
  'name_zh',
  'name_zh_evidence_url',
  'alias_zh',
  'image_url',
  'image_source',
  'image_evidence_url',
  'standin_from_card_id',
  'image_note',
  'price_provider',
  'provider_card_id',
  'price_variant',
  'price_evidence_url',
  'reviewer_note'
]);
export const CSV_COLUMNS = Object.freeze([...READONLY_COLUMNS, ...EDITABLE_COLUMNS]);
export const ALLOWED_MISSING = new Set(['images', 'names', 'prices']);

const GAME_RE = /^[a-z0-9-]+$/;
const SERIES_RE = /^[a-zA-Z0-9_.:/-]+$/;

export function targetDbForGame(game) {
  return dbForGame(game);
}

export function prefixCardNumber(value) {
  const clean = String(value ?? '').trim();
  if (!clean) return '';
  return clean.startsWith("'") ? clean : `'${clean}`;
}

export function stripCardNumberPrefix(value) {
  const clean = String(value ?? '').trim();
  return clean.startsWith("'") ? clean.slice(1) : clean;
}

export function normalizeHasImage(value) {
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  const clean = String(value ?? '').trim().toLowerCase();
  if (clean === 'true' || clean === 't' || clean === '1') return 'true';
  if (clean === 'false' || clean === 'f' || clean === '0') return 'false';
  return clean;
}

export function normalizeHashField(value, column = '') {
  if (value === null || value === undefined) return '';
  let text = typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  if (column === 'card_number') text = stripCardNumberPrefix(text);
  else if (column === 'has_image') text = normalizeHasImage(text);
  return text.normalize('NFKC').trim();
}

/** 唯讀欄前 10 欄依序 NFKC＋去頭尾空白，空值為 ""，以 \u001f 連接後取 sha256 前 12 碼。 */
export function computeRowHash(row) {
  const joined = HASH_COLUMNS.map(col => normalizeHashField(row?.[col], col)).join('\u001f');
  return createHash('sha256').update(joined, 'utf8').digest('hex').slice(0, 12);
}

export function escapeCsvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

export function serializeCuratedCsv(rows = []) {
  const header = CSV_COLUMNS.map(escapeCsvCell).join(',');
  const lines = [header];
  for (const raw of rows) {
    const normalized = { ...raw };
    normalized.card_number = stripCardNumberPrefix(normalized.card_number);
    normalized.has_image = normalizeHasImage(normalized.has_image);
    const hash = computeRowHash(normalized);
    const cells = CSV_COLUMNS.map(col => {
      if (col === 'row_hash') return hash;
      if (col === 'card_number') return prefixCardNumber(normalized.card_number);
      return normalized[col] ?? '';
    });
    lines.push(cells.map(escapeCsvCell).join(','));
  }
  return `${UTF8_BOM}${lines.join('\r\n')}\r\n`;
}

/** 解析策展 CSV（去除 UTF-8 BOM、處理 RFC 4180 引號與換行、移除 card_number 防呆前導 '）。 */
export function parseCuratedCsv(text) {
  const input = String(text ?? '').replace(/^\uFEFF/, '');
  const records = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(cell); cell = ''; continue; }
    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(cell);
      records.push(row);
      row = [];
      cell = '';
      continue;
    }
    cell += ch;
  }
  if (inQuotes) throw new Error('CSV_UNTERMINATED_QUOTE');
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    records.push(row);
  }
  const nonEmpty = records.filter(r => r.some(v => v !== ''));
  if (!nonEmpty.length) return [];
  const headers = nonEmpty[0].map(h => h.trim());
  return nonEmpty.slice(1).map((cols, index) => {
    const obj = { __line: index + 2 };
    headers.forEach((h, idx) => {
      const val = cols[idx] ?? '';
      obj[h] = h === 'card_number' ? stripCardNumberPrefix(val) : val;
    });
    return obj;
  });
}

function sqlLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

export function buildGapQuery({ game, series, missing = ['images', 'names'] } = {}) {
  const cleanGame = String(game ?? '').trim();
  const cleanSeries = String(series ?? '').trim();
  if (!GAME_RE.test(cleanGame)) throw new Error(`INVALID_GAME:${cleanGame}`);
  if (!cleanSeries || !SERIES_RE.test(cleanSeries)) throw new Error(`INVALID_SERIES:${cleanSeries}`);
  const missingList = [...new Set((Array.isArray(missing) ? missing : String(missing).split(',')).map(s => s.trim()).filter(Boolean))];
  if (!missingList.length || missingList.some(m => !ALLOWED_MISSING.has(m))) {
    throw new Error(`INVALID_MISSING:${missingList.join(',')}`);
  }
  const db = targetDbForGame(cleanGame);
  const gLit = sqlLiteral(cleanGame);
  const sLit = sqlLiteral(cleanSeries);

  const hasImageExpr = `(
    exists (
      select 1 from public.card_images i
      where i.card_id = c.id
        and i.image_url is not null
        and coalesce(i.rights_note, '') not like '%stand-in:%'
    )
    or exists (
      select 1 from public.tcg_printings p
      where p.card_id = c.id
        and p.image_url is not null
    )
  )`;
  const missingNamesExpr = `(
    nullif(btrim(c.name_zh), '') is null
    or nullif(btrim(c.name_zh), '') = nullif(btrim(c.name_ja), '')
  )`;
  const missingPricesExpr = db === 'ip2'
    ? 'true /* ip2 has no snapshot table */'
    : 'not exists (select 1 from public.price_snapshots ps where ps.card_id = c.id)';

  const filters = [];
  if (missingList.includes('images')) filters.push(`not ${hasImageExpr}`);
  if (missingList.includes('names')) filters.push(missingNamesExpr);
  if (missingList.includes('prices')) filters.push(missingPricesExpr);

  return `with base as (
  select
    c.id as card_id,
    c.game_id as game,
    coalesce(s.region, (select p.region from public.tcg_printings p where p.card_id = c.id order by p.id limit 1), '') as region,
    coalesce(c.series_id, '') as series_id,
    coalesce(s.official_code, '') as set_code,
    coalesce(c.official_card_number, '') as card_number,
    coalesce(c.name_ja, '') as name_ja,
    coalesce(c.name_en, '') as name_en,
    coalesce(c.name_zh, '') as current_name_zh,
    ${hasImageExpr} as has_image
  from public.tcg_cards c
  left join public.tcg_series s on s.id = c.series_id
  where c.game_id = ${gLit}
    and (c.series_id = ${sLit} or lower(coalesce(s.official_code, '')) = lower(${sLit}))
    and (${filters.join(' or ')})
)
select * from base
order by series_id, card_number, card_id;`;
}

export async function defaultReadOnlyQuery(sql, { db = 'main' } = {}) {
  if (!/^\s*(select|with)\b/i.test(sql)) throw new Error('READ_ONLY_REFUSED');
  if (db === 'main') {
    const out = execFileSync('node', [RUN_SQL, '--read-only', '-e', sql], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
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
  return JSON.parse(text);
}

export async function exportCuratedGaps({ game, series, missing = ['images', 'names'], query = defaultReadOnlyQuery } = {}) {
  const db = targetDbForGame(game);
  const sql = buildGapQuery({ game, series, missing });
  const rawRows = await query(sql, { db, readOnly: true });
  const rows = (Array.isArray(rawRows) ? rawRows : []).map(r => {
    const item = {
      card_id: r.card_id ?? '',
      game: r.game ?? game,
      region: r.region ?? '',
      series_id: r.series_id ?? '',
      set_code: r.set_code ?? '',
      card_number: stripCardNumberPrefix(r.card_number ?? ''),
      name_ja: r.name_ja ?? '',
      name_en: r.name_en ?? '',
      current_name_zh: r.current_name_zh ?? '',
      has_image: normalizeHasImage(r.has_image)
    };
    item.row_hash = computeRowHash(item);
    return item;
  });
  const csv = serializeCuratedCsv(rows);
  return { db, sql, rows, csv };
}

export function parseArgs(argv = []) {
  const out = { missing: ['images', 'names'] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--game') out.game = argv[++i];
    else if (arg === '--series') out.series = argv[++i];
    else if (arg === '--missing') out.missing = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (arg === '--out') out.out = argv[++i];
  }
  return out;
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!args.game || !args.series) {
    throw new Error('用法：node scripts/export-curated-gaps.mjs --game <id> --series <id|code> [--missing images,names,prices] [--out file.csv]');
  }
  const { db, rows, csv } = await exportCuratedGaps(args);
  if (args.out) {
    writeFileSync(args.out, csv, 'utf8');
    console.error(`exported ${rows.length} rows (${db}) -> ${args.out}`);
  } else {
    process.stdout.write(csv);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error?.message || error); process.exitCode = 1; });
}
