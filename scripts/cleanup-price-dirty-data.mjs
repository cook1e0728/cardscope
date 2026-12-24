#!/usr/bin/env node
// 價格髒資料清理腳本（PR B）：
// - 預設試跑（dry-run），不會寫入資料庫或封存檔；加 --apply 才會真正執行寫入。
// - --apply 時強制要求 --backup-dir <dir>，先將所有受影響 DB 列與受影響封存分片原檔完整備份並驗證 SHA-256 才執行刪除與改寫。
// - 支援遠端 Supabase 模式（透過 SUPABASE_URL + SUPABASE_SERVICE_KEY，或試跑時亦支援 SUPABASE_ACCESS_TOKEN 唯讀查 DB），
//   以及本機實測模式（--sqlite <db.sqlite> --archive-dir <dir>）。
//
// 用法：
//   node scripts/cleanup-price-dirty-data.mjs --backup-dir <dir>                # 預設試跑＋寫出完整備份包（不改正式資料）
//   node scripts/cleanup-price-dirty-data.mjs --backup-dir <dir> --apply        # 驗證備份後實際清理 DB 與封存檔
//   node scripts/cleanup-price-dirty-data.mjs --sqlite ./tmp.db --archive-dir ./arc --backup-dir ./bak [--apply]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { planCleanup, verifyBackupBundle, writeBackupBundle } from '../providers/price-cleanup.mjs';
import {
  ARCHIVE_FORMAT_VERSION,
  createArchiveStorage,
  decodeShard,
  encodeShard,
  loadManifest,
  shortDigest
} from '../providers/price-archive.mjs';

const DEFAULT_PROJECT_REF = 'ubiaftrvmywwmifqzmik';
const DELETE_BATCH = 200;

function parseArgs(argv) {
  const opts = { apply: false, backupDir: '', sqlite: '', archiveDir: '', projectRef: process.env.SUPABASE_PROJECT_REF || DEFAULT_PROJECT_REF, skipArchive: false, today: new Date().toISOString().slice(0, 10) };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') opts.apply = true;
    else if (a === '--skip-archive') opts.skipArchive = true;
    else if (a === '--backup-dir') opts.backupDir = argv[++i] || '';
    else if (a === '--sqlite') opts.sqlite = argv[++i] || '';
    else if (a === '--archive-dir') opts.archiveDir = argv[++i] || '';
    else if (a === '--project-ref') opts.projectRef = argv[++i] || opts.projectRef;
    else if (a === '--today') opts.today = argv[++i] || opts.today;
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  return opts;
}

function createLocalArchiveStorage(dir) {
  const prefix = 'v1';
  const pad = s => String(s).padStart(2, '0');
  return {
    prefix,
    manifestPath: `${prefix}/manifest.json`,
    shardPath: (month, shard) => `${prefix}/${month}/${pad(shard)}.json.gz`,
    async get(relPath) {
      try { return await readFile(join(dir, relPath)); } catch { return null; }
    },
    async put(relPath, bytes) {
      const full = join(dir, relPath);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, bytes);
    }
  };
}

async function mgmtQuery(projectRef, token, sql) {
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`MGMT_SQL_${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

async function resolveServiceKey(projectRef, token) {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_KEY) {
    return { baseUrl: process.env.SUPABASE_URL, key: process.env.SUPABASE_SERVICE_KEY };
  }
  if (!token) return null;
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/api-keys`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!res.ok) return null;
  const keys = await res.json();
  const service = Array.isArray(keys) ? keys.find(k => k.name === 'service_role' && k.api_key) : null;
  return service ? { baseUrl: `https://${projectRef}.supabase.co`, key: service.api_key } : null;
}

async function fetchAllDbRowsSupabase({ baseUrl, key }) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const params = new URLSearchParams({
      select: 'card_id,provider,variant,currency,snapshot_date,amount,observed_at',
      order: 'card_id.asc,provider.asc,variant.asc,snapshot_date.asc',
      limit: String(pageSize),
      offset: String(offset)
    });
    const res = await fetch(`${baseUrl}/rest/v1/price_snapshots?${params}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` }
    });
    if (!res.ok) throw new Error(`POSTGREST_${res.status}: ${(await res.text()).slice(0, 200)}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  const sharedRes = await fetch(`${baseUrl}/rest/v1/rpc/price_products_shared`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_ids: null })
  });
  const sharedCardIds = sharedRes.ok ? await sharedRes.json() : [];
  return { dbRows: rows, sharedCardIds: Array.isArray(sharedCardIds) ? sharedCardIds : [] };
}

async function loadArchiveShards(storage) {
  if (!storage) return { manifest: null, manifestRaw: null, shards: [] };
  const manifestRaw = await storage.get(storage.manifestPath);
  if (!manifestRaw) return { manifest: null, manifestRaw: null, shards: [] };
  const manifest = await loadManifest(storage);
  const shards = [];
  for (const [month, entries] of Object.entries(manifest.months || {})) {
    for (const [shardKey, meta] of Object.entries(entries || {})) {
      const shardNum = Number(shardKey);
      const path = storage.shardPath(month, shardNum);
      const rawGz = await storage.get(path, { version: meta?.d });
      if (!rawGz) continue;
      const decoded = await decodeShard(rawGz, { month, shard: shardNum });
      shards.push({ month, shard: shardNum, path, rows: decoded.rows, rawGz });
    }
  }
  return { manifest, manifestRaw, shards };
}

function sqlLiteral(v) {
  return `'${String(v).replaceAll("'", "''")}'`;
}

export async function runCleanup(opts) {
  if (opts.apply && !opts.backupDir) {
    throw new Error('執行 --apply 前必須提供 --backup-dir <本機備份目錄>，確保完整可還原。');
  }

  let dbRows = [];
  let sharedCardIds = [];
  let storage = null;
  let sqliteDb = null;
  let remoteCreds = null;

  if (opts.sqlite) {
    sqliteDb = new DatabaseSync(opts.sqlite);
    dbRows = sqliteDb.prepare('SELECT card_id, provider, variant, currency, snapshot_date, amount, observed_at FROM price_snapshots ORDER BY card_id, provider, variant, snapshot_date').all();
    try {
      sharedCardIds = sqliteDb.prepare('SELECT card_id FROM price_products_shared_mock').all().map(r => r.card_id);
    } catch {
      sharedCardIds = [];
    }
    if (opts.archiveDir && !opts.skipArchive) storage = createLocalArchiveStorage(opts.archiveDir);
  } else {
    const token = process.env.SUPABASE_ACCESS_TOKEN || '';
    remoteCreds = await resolveServiceKey(opts.projectRef, token);
    if (!remoteCreds) throw new Error('找不到 Supabase 連線憑證（需 SUPABASE_URL + SUPABASE_SERVICE_KEY 或 SUPABASE_ACCESS_TOKEN）。');
    ({ dbRows, sharedCardIds } = await fetchAllDbRowsSupabase(remoteCreds));
    if (!opts.skipArchive) storage = createArchiveStorage({ baseUrl: remoteCreds.baseUrl, key: remoteCreds.key });
  }

  const { manifest, manifestRaw, shards } = await loadArchiveShards(storage);
  const plan = planCleanup({ dbRows, archiveShards: shards, sharedCardIds, today: opts.today });

  let backupManifest = null;
  if (opts.backupDir) {
    const cleanDbRows = plan.dbToDelete.map(({ _reason, _detail, ...raw }) => raw);
    const archiveRawFiles = plan.archiveChanges.filter(c => c.rawGz).map(c => ({
      storagePath: c.path,
      month: c.month,
      shard: c.shard,
      bytes: c.rawGz
    }));
    backupManifest = await writeBackupBundle(opts.backupDir, {
      dbRows: cleanDbRows,
      archiveRawFiles,
      manifestRaw: archiveRawFiles.length ? manifestRaw : null,
      summary: plan.summary
    });
    await verifyBackupBundle(opts.backupDir);
  }

  const applied = { dbDeleted: 0, archiveUpdated: 0, matRefreshed: false };
  if (opts.apply) {
    if (sqliteDb) {
      const del = sqliteDb.prepare('DELETE FROM price_snapshots WHERE card_id = ? AND provider = ? AND variant = ? AND snapshot_date = ?');
      sqliteDb.exec('BEGIN');
      try {
        for (const row of plan.dbToDelete) {
          const info = del.run(row.card_id, row.provider, row.variant, row.snapshot_date);
          applied.dbDeleted += Number(info.changes || 0);
        }
        sqliteDb.exec('COMMIT');
      } catch (err) {
        sqliteDb.exec('ROLLBACK');
        throw err;
      }
    } else {
      const token = process.env.SUPABASE_ACCESS_TOKEN || '';
      if (!token) throw new Error('遠端 --apply 刪除 DB 列需要 SUPABASE_ACCESS_TOKEN（單一交易執行）。');
      for (let i = 0; i < plan.dbToDelete.length; i += DELETE_BATCH) {
        const chunk = plan.dbToDelete.slice(i, i + DELETE_BATCH);
        const tuples = chunk.map(r => `(${sqlLiteral(r.card_id)}, ${sqlLiteral(r.provider)}, ${sqlLiteral(r.variant)}, ${sqlLiteral(r.snapshot_date)}::date)`).join(', ');
        const sql = `DELETE FROM public.price_snapshots WHERE (card_id, provider, variant, snapshot_date) IN (${tuples}) RETURNING card_id;`;
        const out = await mgmtQuery(opts.projectRef, token, sql);
        applied.dbDeleted += Array.isArray(out) ? out.length : 0;
      }
      await mgmtQuery(opts.projectRef, token, 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.price_reference_mat;');
      applied.matRefreshed = true;
    }

    if (storage && plan.archiveChanges.length) {
      const nextManifest = structuredClone(manifest || { v: ARCHIVE_FORMAT_VERSION, months: {} });
      for (const ch of plan.archiveChanges) {
        const encoded = await encodeShard(ch.month, ch.shard, ch.cleanedRows);
        await storage.put(ch.path, encoded.gz, 'application/gzip');
        const back = await storage.get(ch.path);
        const verified = await decodeShard(back, { month: ch.month, shard: ch.shard });
        if (verified.digest !== encoded.digest || verified.rows.length !== ch.cleanedRows.length) {
          throw new Error(`ARCHIVE_CLEANUP_VERIFY_FAILED: ${ch.path}`);
        }
        const key = String(ch.shard).padStart(2, '0');
        nextManifest.months[ch.month] = { ...(nextManifest.months[ch.month] || {}), [key]: { n: verified.rows.length, d: shortDigest(verified.digest) } };
        applied.archiveUpdated++;
      }
      const bytes = Buffer.from(JSON.stringify({ v: ARCHIVE_FORMAT_VERSION, updatedAt: new Date().toISOString(), months: nextManifest.months }));
      await storage.put(storage.manifestPath, bytes, 'application/json');
    }
  }

  sqliteDb?.close();
  return {
    mode: opts.apply ? 'apply' : 'dry-run',
    backupDir: opts.backupDir || null,
    backupFiles: backupManifest?.files?.length || 0,
    summary: plan.summary,
    applied
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/cleanup-price-dirty-data.mjs [--backup-dir <dir>] [--apply] [--sqlite <db>] [--archive-dir <dir>] [--skip-archive]');
    process.exit(0);
  }
  const result = await runCleanup(opts);
  console.log(JSON.stringify(result, null, 2));
}
