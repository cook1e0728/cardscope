#!/usr/bin/env node
// 價格髒資料清理腳本（PR B，審查修正版）：
// - 預設試跑（dry-run），不會寫入資料庫或封存檔；加 --apply 才會真正執行寫入。
// - --apply 強制要求：
//   1. 備份目錄（--backup-dir <新空目錄> 或 --backup-root <上層目錄，自動建時間戳目錄>），已存在且非空一律拒絕，先寫暫存目錄驗證 SHA-256 後原子改名。
//   2. 必填的 6 項預期筆數（--expect-json <檔> 或 --expect-db-* / --expect-archive-*），不符就在第一筆刪除前停止。
// - 執行前與讀完 DB 後均檢查 catalog_sync_runs，若偵測到 price-snapshot、price-archive 或 tcgcsv-pricing 正在跑，一律拒絕執行。
// - 讀取封存檔嚴格核對每個分片存在且 digest／筆數與 manifest 一致；缺分片立刻報錯；digest 不符預設立刻報錯，前次中途失敗重跑時加 --repair-manifest 可比對所有分片並重建 manifest 條目且回讀核對。
// - 資料庫刪除在單一 Postgres 交易（DO $$ ... END $$）內完成並核對刪除筆數與金額總和，不符自動 ROLLBACK，不碰封存檔。
// - 封存每片寫入前重讀並比對 SHA-256，若期間有夜間封存改動立刻停止；寫入 manifest 前同樣重讀並合併，寫完後回讀核對。
//
// 用法：
//   node scripts/cleanup-price-dirty-data.mjs [--backup-root <dir>]
//   node scripts/cleanup-price-dirty-data.mjs --backup-root <dir> --expect-json <counts.json> --apply
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ACTIVE_JOB_WINDOW_HOURS,
  CLEANUP_REASONS,
  CONFLICTING_JOB_PROVIDERS,
  MAX_MGMT_REQUEST_BYTES,
  assertBackupDirEmpty,
  assertExpectedCounts,
  assertMgmtRequestSize,
  buildDeleteTransactionSql,
  createTimestampedBackupDir,
  planCleanup,
  verifyBackupBundle,
  writeBackupBundle
} from '../providers/price-cleanup.mjs';
import {
  ARCHIVE_FORMAT_VERSION,
  createArchiveStorage,
  decodeShard,
  encodeShard,
  loadManifest,
  rowKey,
  shortDigest
} from '../providers/price-archive.mjs';

const DEFAULT_PROJECT_REF = 'ubiaftrvmywwmifqzmik';

// 第二批資料庫效率 migration 之後 price_reference_mat 是一般表（只重算有變的卡）；套用前仍是 materialized view。
export const REFRESH_REFERENCE_SQL = `do $$ begin
  if (select c.relkind from pg_catalog.pg_class c where c.oid = to_regclass('public.price_reference_mat')) = 'm' then
    refresh materialized view concurrently public.price_reference_mat;
  else
    perform public.price_reference_refresh();
  end if;
end $$;`;
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const pad = shard => String(shard).padStart(2, '0');

function parseIntArg(val) {
  if (val == null || val === '') return undefined;
  const n = Number(val);
  return Number.isInteger(n) && n >= 0 ? n : NaN;
}

function parseArgs(argv) {
  const opts = {
    apply: false,
    backupDir: '',
    backupRoot: '',
    referenceBackupDir: '',
    archiveDir: '',
    projectRef: process.env.SUPABASE_PROJECT_REF || DEFAULT_PROJECT_REF,
    skipArchive: false,
    repairManifest: false,
    expectJson: '',
    expectedCounts: null,
    today: new Date().toISOString().slice(0, 10)
  };
  const exp = { db: {}, archive: {} };
  let hasExpFlag = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') opts.apply = true;
    else if (a === '--skip-archive') opts.skipArchive = true;
    else if (a === '--repair-manifest') opts.repairManifest = true;
    else if (a === '--backup-dir') opts.backupDir = argv[++i] || '';
    else if (a === '--backup-root') opts.backupRoot = argv[++i] || '';
    else if (a === '--reference-backup') opts.referenceBackupDir = argv[++i] || '';
    else if (a === '--archive-dir') opts.archiveDir = argv[++i] || '';
    else if (a === '--project-ref') opts.projectRef = argv[++i] || opts.projectRef;
    else if (a === '--expect-json') opts.expectJson = argv[++i] || '';
    else if (a === '--expect-db-copied-reverse') { exp.db.copied_reverse = parseIntArg(argv[++i]); hasExpFlag = true; }
    else if (a === '--expect-db-collapsed-floor') { exp.db.collapsed_floor = parseIntArg(argv[++i]); hasExpFlag = true; }
    else if (a === '--expect-db-retired-tcgapi') { exp.db.retired_tcgapi = parseIntArg(argv[++i]); hasExpFlag = true; }
    else if (a === '--expect-archive-copied-reverse') { exp.archive.copied_reverse = parseIntArg(argv[++i]); hasExpFlag = true; }
    else if (a === '--expect-archive-collapsed-floor') { exp.archive.collapsed_floor = parseIntArg(argv[++i]); hasExpFlag = true; }
    else if (a === '--expect-archive-retired-tcgapi') { exp.archive.retired_tcgapi = parseIntArg(argv[++i]); hasExpFlag = true; }
    else if (a === '--today') opts.today = argv[++i] || opts.today;
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  if (hasExpFlag) opts.expectedCounts = exp;
  return opts;
}

export function createLocalArchiveStorage(dir) {
  const prefix = 'v1';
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

async function mgmtQuery(projectRef, token, sql, { label = 'mgmt-sql', maxBytes = MAX_MGMT_REQUEST_BYTES } = {}) {
  assertMgmtRequestSize(sql, label, maxBytes);
  const res = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: sql })
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`MGMT_SQL_${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : [];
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

export async function assertNoConflictingJobsRunning({ pg, remoteCreds, now = () => new Date() }) {
  const cutoffIso = new Date(now().getTime() - ACTIVE_JOB_WINDOW_HOURS * 3600000).toISOString();
  let rows = [];
  if (pg) {
    const res = await pg.query(
      `SELECT id, provider, scope, status, started_at, metadata
         FROM public.catalog_sync_runs
        WHERE status = 'running'
          AND provider = ANY($1::text[])
          AND coalesce((metadata->>'heartbeatAt')::timestamptz, started_at) >= $2::timestamptz
        ORDER BY started_at DESC`,
      [CONFLICTING_JOB_PROVIDERS, cutoffIso]
    );
    rows = res?.rows || [];
  } else if (remoteCreds) {
    const params = new URLSearchParams({
      select: 'id,provider,scope,status,started_at,metadata',
      status: 'eq.running',
      provider: `in.(${CONFLICTING_JOB_PROVIDERS.join(',')})`,
      order: 'started_at.desc',
      limit: '50'
    });
    const res = await fetch(`${remoteCreds.baseUrl}/rest/v1/catalog_sync_runs?${params}`, {
      headers: { apikey: remoteCreds.key, Authorization: `Bearer ${remoteCreds.key}` }
    });
    if (!res.ok) throw new Error(`CHECK_RUNNING_JOBS_${res.status}: ${(await res.text()).slice(0, 200)}`);
    const all = await res.json();
    const cutoffMs = Date.parse(cutoffIso);
    rows = (Array.isArray(all) ? all : []).filter(r => {
      const ts = Date.parse(r?.metadata?.heartbeatAt || r?.started_at || '');
      return Number.isFinite(ts) && ts >= cutoffMs;
    });
  }
  if (rows.length) {
    const desc = rows.map(r => `${r.provider}#${r.id}(${r.started_at})`).join(', ');
    throw new Error(`CONFLICTING_JOB_RUNNING: 偵測到背景價格工作正在執行，拒絕進行清理或還原（${desc}）。請先停用排程並等其結束。`);
  }
}

async function fetchAllDbRowsPg(pg) {
  const res = await pg.query(
    `SELECT card_id, provider, variant, currency, snapshot_date::text AS snapshot_date, amount::float8 AS amount, observed_at, created_at
       FROM public.price_snapshots
      ORDER BY card_id, provider, variant, snapshot_date`
  );
  let sharedCardIds = [];
  try {
    const shared = await pg.query('SELECT public.price_products_shared(NULL) AS card_id');
    sharedCardIds = (shared?.rows || []).map(r => r.card_id).filter(Boolean);
  } catch {
    sharedCardIds = [];
  }
  return { dbRows: res?.rows || [], sharedCardIds };
}

async function fetchAllDbRowsSupabase({ baseUrl, key }) {
  const rows = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const params = new URLSearchParams({
      select: 'card_id,provider,variant,currency,snapshot_date,amount,observed_at,created_at',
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

async function loadArchiveShardsStrict(storage, { repairManifest = false } = {}) {
  if (!storage) return { manifest: null, manifestRaw: null, shards: [], manifestDrifts: [] };
  const manifestRaw = await storage.get(storage.manifestPath);
  if (!manifestRaw) return { manifest: null, manifestRaw: null, shards: [], manifestDrifts: [] };
  const manifest = await loadManifest(storage);
  const shards = [];
  const manifestDrifts = [];
  for (const [month, entries] of Object.entries(manifest.months || {})) {
    for (const [shardKey, meta] of Object.entries(entries || {})) {
      const shardNum = Number(shardKey);
      const path = storage.shardPath(month, shardNum);
      // 不帶快取版本參數直接向 origin 讀最新位元組，避免 CDN 舊快取干擾比對
      const rawGz = await storage.get(path);
      if (!rawGz) {
        throw new Error(`ARCHIVE_SHARD_MISSING: manifest 列有 ${month}/${shardKey}（${path}），但 Storage 找不到檔案。`);
      }
      const decoded = await decodeShard(rawGz, { month, shard: shardNum });
      const actualDigest = shortDigest(decoded.digest);
      const actualCount = decoded.rows.length;
      if (actualDigest !== meta?.d || actualCount !== meta?.n) {
        const drift = {
          month,
          shard: shardNum,
          shardKey: pad(shardNum),
          path,
          manifestEntry: { n: meta?.n, d: meta?.d },
          actualEntry: { n: actualCount, d: actualDigest }
        };
        if (!repairManifest) {
          throw new Error(
            `ARCHIVE_MANIFEST_MISMATCH: ${path} 與 manifest 不符（manifest n=${meta?.n}, d=${meta?.d}；實際 n=${actualCount}, d=${actualDigest}）。若是前次封存清理中途失敗後的接續修復，請加上 --repair-manifest 重跑。`
          );
        }
        manifestDrifts.push(drift);
      }
      shards.push({
        month,
        shard: shardNum,
        path,
        rows: decoded.rows,
        rawGz,
        initialGzSha: sha256(rawGz)
      });
    }
  }
  return { manifest, manifestRaw, shards, manifestDrifts };
}

async function loadExpectedCounts(opts) {
  if (opts.expectedCounts) return opts.expectedCounts;
  if (!opts.expectJson) return null;
  const raw = JSON.parse(await readFile(opts.expectJson, 'utf8'));
  // 支援直接傳試跑輸出的 JSON（取 summary.dbByReason / summary.archiveByReason）或精簡 { db, archive }
  if (raw?.summary?.dbByReason && raw?.summary?.archiveByReason) {
    return { db: raw.summary.dbByReason, archive: raw.summary.archiveByReason };
  }
  return raw;
}

function sameManifestEntry(a, b) {
  return (a?.n ?? null) === (b?.n ?? null) && (a?.d ?? null) === (b?.d ?? null);
}

/**
 * --repair-manifest 搭配第一份備份核對：確認每個漂移分片都保留了第一份備份中「不該被刪掉」的所有列，
 * 避免把異常少資料的合法分片寫進 manifest。
 */
async function verifyDriftsAgainstReferenceBackup(referenceBackupDir, manifestDrifts, shards) {
  if (!referenceBackupDir || !manifestDrifts.length) return;
  const refManifest = await verifyBackupBundle(referenceBackupDir);
  const delEntry = refManifest.files.find(f => f.kind === 'archive_deleted_rows');
  if (!delEntry) {
    throw new Error('REPAIR_REFERENCE_BACKUP_INVALID: 第一份備份缺少 archive-deleted-rows.json，無法核對不應遺失的列。');
  }
  const allowedDeleted = new Set(
    JSON.parse(await readFile(join(referenceBackupDir, delEntry.relPath), 'utf8')).map(rowKey)
  );
  const backupShardByPath = new Map(
    refManifest.files.filter(f => f.kind === 'archive_shard').map(f => [f.storagePath, f])
  );
  const liveShardByPath = new Map(shards.map(s => [s.path, s]));

  for (const drift of manifestDrifts) {
    const bakEntry = backupShardByPath.get(drift.path);
    if (!bakEntry) continue;
    const bakDecoded = await decodeShard(await readFile(join(referenceBackupDir, bakEntry.relPath)), {
      month: drift.month,
      shard: drift.shard
    });
    const live = liveShardByPath.get(drift.path);
    const liveByKey = new Map((live?.rows || []).map(r => [rowKey(r), r]));
    const missing = [];
    for (const origRow of bakDecoded.rows) {
      const k = rowKey(origRow);
      if (allowedDeleted.has(k)) continue;
      const got = liveByKey.get(k);
      if (!got || Number(got.amount) !== Number(origRow.amount) || got.currency !== origRow.currency) {
        missing.push(`${origRow.card_id}/${origRow.provider}/${origRow.variant}/${origRow.snapshot_date}`);
      }
    }
    if (missing.length) {
      throw new Error(
        `REPAIR_MANIFEST_DATA_LOSS: 分片 ${drift.path} 少了 ${missing.length} 筆第一份備份中不該刪掉的資料（例：${missing.slice(0, 5).join(', ')}），已停止避免把缺資料的分片寫入 manifest。`
      );
    }
  }
}

export async function runCleanup(opts) {
  const now = opts.now || (() => new Date());
  const maxRequestBytes = opts.maxRequestBytes ?? MAX_MGMT_REQUEST_BYTES;
  if (opts.backupDir && opts.backupRoot) {
    throw new Error('不可同時指定 --backup-dir 與 --backup-root，請擇一使用。');
  }
  const expectedCounts = await loadExpectedCounts(opts);
  if (opts.apply && !opts.backupDir && !opts.backupRoot) {
    throw new Error('執行 --apply 前必須提供 --backup-dir <新空目錄> 或 --backup-root <上層目錄>，確保完整可還原。');
  }
  if (opts.apply && !expectedCounts) {
    throw new Error('EXPECTED_COUNTS_REQUIRED: 執行 --apply 必須提供預期筆數（--expect-json 或 6 項 --expect-* 旗標）。');
  }
  if (opts.backupDir) {
    // 提早在抓資料前檢查，避免非空目錄浪費時間或誤覆蓋
    await assertBackupDirEmpty(opts.backupDir);
  }

  const pg = opts.pg || null;
  let dbRows = [];
  let sharedCardIds = [];
  let storage = opts.storage || null;
  let remoteCreds = null;

  if (pg) {
    await assertNoConflictingJobsRunning({ pg, now });
    ({ dbRows, sharedCardIds } = await fetchAllDbRowsPg(pg));
    await assertNoConflictingJobsRunning({ pg, now });
    if (!storage && opts.archiveDir && !opts.skipArchive) storage = createLocalArchiveStorage(opts.archiveDir);
  } else {
    const token = process.env.SUPABASE_ACCESS_TOKEN || '';
    remoteCreds = await resolveServiceKey(opts.projectRef, token);
    if (!remoteCreds) throw new Error('找不到 Supabase 連線憑證（需 SUPABASE_URL + SUPABASE_SERVICE_KEY 或 SUPABASE_ACCESS_TOKEN）。');
    await assertNoConflictingJobsRunning({ remoteCreds, now });
    ({ dbRows, sharedCardIds } = await fetchAllDbRowsSupabase(remoteCreds));
    await assertNoConflictingJobsRunning({ remoteCreds, now });
    if (!storage && !opts.skipArchive) storage = createArchiveStorage({ baseUrl: remoteCreds.baseUrl, key: remoteCreds.key });
  }

  const { manifest, manifestRaw, shards, manifestDrifts } = await loadArchiveShardsStrict(storage, {
    repairManifest: Boolean(opts.repairManifest)
  });
  if (opts.repairManifest && opts.referenceBackupDir) {
    await verifyDriftsAgainstReferenceBackup(opts.referenceBackupDir, manifestDrifts, shards);
  }
  const plan = planCleanup({ dbRows, archiveShards: shards, sharedCardIds, today: opts.today });

  if (opts.apply || expectedCounts) {
    assertExpectedCounts(plan.summary, expectedCounts);
  }

  // 在建立備份之前先組出刪除 SQL 並檢查請求大小 ≤ 2 MB，超過上限直接停止，不浪費備份與不進入寫入階段
  const deleteSql = plan.dbToDelete.length > 0 ? buildDeleteTransactionSql(plan.dbToDelete) : '';
  const dbDeleteBytes = deleteSql ? assertMgmtRequestSize(deleteSql, 'db-delete', maxRequestBytes) : 0;

  let resolvedBackupDir = null;
  let backupManifest = null;
  if (opts.backupDir || opts.backupRoot) {
    resolvedBackupDir = opts.backupDir || createTimestampedBackupDir(opts.backupRoot, { now: now() });
    const cleanDbRows = plan.dbToDelete.map(({ _reason, _detail, ...raw }) => raw);
    const archiveDeletedRows = plan.archiveChanges.flatMap(ch =>
      ch.removedRows.map(({ _reason, _detail, ...raw }) => ({
        month: ch.month,
        shard: ch.shard,
        path: ch.path,
        ...raw
      }))
    );
    const archiveRawFiles = plan.archiveChanges.filter(c => c.rawGz).map(c => ({
      storagePath: c.path,
      month: c.month,
      shard: c.shard,
      bytes: c.rawGz
    }));
    backupManifest = await writeBackupBundle(resolvedBackupDir, {
      dbRows: cleanDbRows,
      archiveDeletedRows,
      archiveRawFiles,
      manifestRaw: archiveRawFiles.length ? manifestRaw : null,
      summary: plan.summary
    });
    await verifyBackupBundle(resolvedBackupDir);
  }

  const applied = { dbDeleted: 0, archiveUpdated: 0, manifestRepaired: 0, matRefreshed: false };
  if (opts.apply) {
    // 開始寫入前最後一次確認沒有背景工作啟動
    await assertNoConflictingJobsRunning({ pg, remoteCreds, now });

    // 1) 資料庫刪除：單一 Postgres 交易（DO $$ ... END $$，同卡同版本日期分組壓縮）內核對筆數與總金額，不符自動 ROLLBACK
    if (plan.dbToDelete.length > 0) {
      if (pg) {
        await pg.exec(deleteSql);
      } else {
        const token = process.env.SUPABASE_ACCESS_TOKEN || '';
        if (!token) throw new Error('遠端 --apply 刪除 DB 列需要 SUPABASE_ACCESS_TOKEN（單一 Postgres 交易執行）。');
        await mgmtQuery(opts.projectRef, token, deleteSql, { label: 'db-delete', maxBytes: maxRequestBytes });
      }
      applied.dbDeleted = plan.dbToDelete.length;
    }

    // 2) 重整 price_reference_mat（排序參考價）
    if (pg) {
      const matExists = await pg.query(`SELECT 1 WHERE to_regclass('public.price_reference_mat') IS NOT NULL`);
      if (matExists?.rows?.length) {
        await pg.exec(REFRESH_REFERENCE_SQL);
        applied.matRefreshed = true;
      }
    } else if (applied.dbDeleted > 0) {
      const token = process.env.SUPABASE_ACCESS_TOKEN || '';
      if (!token) throw new Error('遠端重整 price_reference_mat 需要 SUPABASE_ACCESS_TOKEN。');
      await mgmtQuery(opts.projectRef, token, REFRESH_REFERENCE_SQL, { label: 'refresh-mat', maxBytes: maxRequestBytes });
      applied.matRefreshed = true;
    }

    // 3) 封存檔清理與 manifest 修復（每片寫前重讀防並發、寫後回讀驗證；manifest 重讀合併、寫後回讀核對）
    if (storage && (plan.archiveChanges.length > 0 || manifestDrifts.length > 0)) {
      const updatedEntries = new Map();
      for (const drift of manifestDrifts) {
        updatedEntries.set(`${drift.month}|${drift.shardKey}`, {
          month: drift.month,
          shardKey: drift.shardKey,
          entry: drift.actualEntry,
          initialEntry: drift.manifestEntry,
          repaired: true
        });
      }

      for (const ch of plan.archiveChanges) {
        const shardKey = pad(ch.shard);
        // 寫前重讀比對 SHA-256：若期間夜間封存寫入新列，立刻停手不覆寫
        const currentRaw = await storage.get(ch.path);
        if (!currentRaw || sha256(currentRaw) !== ch.initialGzSha) {
          throw new Error(`ARCHIVE_CONCURRENT_WRITE: ${ch.path} 在清理期間被其他程序改動，已停止避免覆寫新封存資料。`);
        }
        const encoded = await encodeShard(ch.month, ch.shard, ch.cleanedRows);
        await storage.put(ch.path, encoded.gz, 'application/gzip');
        const back = await storage.get(ch.path);
        if (!back) throw new Error(`ARCHIVE_CLEANUP_VERIFY_FAILED: ${ch.path} missing after write`);
        const verified = await decodeShard(back, { month: ch.month, shard: ch.shard });
        if (verified.digest !== encoded.digest || verified.rows.length !== ch.cleanedRows.length) {
          throw new Error(`ARCHIVE_CLEANUP_VERIFY_FAILED: ${ch.path}`);
        }
        const k = `${ch.month}|${shardKey}`;
        const prev = updatedEntries.get(k);
        updatedEntries.set(k, {
          month: ch.month,
          shardKey,
          entry: { n: verified.rows.length, d: shortDigest(verified.digest) },
          initialEntry: prev?.initialEntry ?? manifest?.months?.[ch.month]?.[shardKey] ?? null,
          repaired: Boolean(prev?.repaired)
        });
        applied.archiveUpdated++;
      }

      // 寫 manifest 前重讀最新 manifest，只合併本次變動／修復的分片條目，保留其他未動分片與新月份
      const latestManifest = await loadManifest(storage);
      for (const item of updatedEntries.values()) {
        const liveEntry = latestManifest.months?.[item.month]?.[item.shardKey] ?? null;
        if (!sameManifestEntry(liveEntry, item.initialEntry)) {
          throw new Error(
            `ARCHIVE_MANIFEST_CONCURRENT_WRITE: manifest 的 ${item.month}/${item.shardKey} 在清理期間已被其他程序更新，已停止避免覆蓋。`
          );
        }
        latestManifest.months[item.month] = {
          ...(latestManifest.months[item.month] || {}),
          [item.shardKey]: item.entry
        };
        if (item.repaired) applied.manifestRepaired++;
      }

      const manifestBytes = Buffer.from(
        JSON.stringify({ v: ARCHIVE_FORMAT_VERSION, updatedAt: now().toISOString(), months: latestManifest.months })
      );
      await storage.put(storage.manifestPath, manifestBytes, 'application/json');

      // 回讀核對 manifest：每個寫入／修復的條目皆須與已驗證結果完全一致
      const verifiedManifest = await loadManifest(storage);
      for (const item of updatedEntries.values()) {
        const got = verifiedManifest.months?.[item.month]?.[item.shardKey];
        if (!sameManifestEntry(got, item.entry)) {
          throw new Error(
            `ARCHIVE_MANIFEST_VERIFY_FAILED: ${item.month}/${item.shardKey} 回讀不符（got=${JSON.stringify(got)}, expected=${JSON.stringify(item.entry)}）`
          );
        }
      }
    }
  }

  return {
    mode: opts.apply ? 'apply' : 'dry-run',
    backupDir: resolvedBackupDir,
    backupFiles: backupManifest?.files?.length || 0,
    manifestDriftsFound: manifestDrifts.length,
    manifestDriftPaths: manifestDrifts.map(d => d.path),
    manifestDrifts,
    requestSizes: {
      dbDeleteBytes,
      maxAllowedBytes: maxRequestBytes
    },
    summary: plan.summary,
    applied
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        'Usage: node scripts/cleanup-price-dirty-data.mjs [options]',
        '  --backup-dir <dir>              指定空備份目錄（已存在且非空會拒絕）',
        '  --backup-root <parentDir>       自動建立時間戳備份目錄',
        '  --expect-json <file.json>       核准的 6 項預期筆數（可為試跑輸出 JSON）',
        '  --expect-db-{copied-reverse|collapsed-floor|retired-tcgapi} <n>',
        '  --expect-archive-{copied-reverse|collapsed-floor|retired-tcgapi} <n>',
        '  --repair-manifest               前次中途失敗重跑時，比對並修復不一致的 manifest 條目',
        '  --reference-backup <dir>        搭配 --repair-manifest 比對第一份備份，少了不該少的資料就停',
        '  --apply                         實際執行刪除與改寫（預設為 dry-run）'
      ].join('\n')
    );
    process.exit(0);
  }
  const result = await runCleanup(opts);
  console.log(JSON.stringify(result, null, 2));
}
