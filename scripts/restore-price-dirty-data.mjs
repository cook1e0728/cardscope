#!/usr/bin/env node
// 價格髒資料清理還原腳本（PR B，審查修正版）：
// - 預設試跑（dry-run）：驗證 --backup-dir 內所有檔案的 SHA-256 與筆數，並檢查所有批次還原與總核對請求大小 ≤ 2 MB，不寫入任何資料。
// - 執行前檢查 catalog_sync_runs，偵測到 price-snapshot、price-archive 或 tcgcsv-pricing 正在跑就拒絕執行。
// - 備份含封存列但拿不到封存憑證時直接報錯，絕不默默略過。
// - 資料庫還原分批送出（每批預設 2,000 筆、每批請求 ≤ 2 MB，ON CONFLICT DO NOTHING 確保重送冪等），每批核對筆數、幣別、金額與 created_at，全部批次完成後再核對一次總筆數與總金額，接著重整 price_reference_mat。
// - 封存檔還原改為「把刪掉的列併回目前分片」（storeRowsInArchive），絕不整檔覆寫，保留清理後隔夜夜間封存新增的列與新月份，並回讀驗證。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_MGMT_REQUEST_BYTES,
  RESTORE_BATCH_SIZE,
  assertMgmtRequestSize,
  buildRestorePlan,
  verifyBackupBundle
} from '../providers/price-cleanup.mjs';
import { createArchiveReader, createArchiveStorage, rowKey, storeRowsInArchive } from '../providers/price-archive.mjs';
import { assertNoConflictingJobsRunning, createLocalArchiveStorage } from './cleanup-price-dirty-data.mjs';

const DEFAULT_PROJECT_REF = 'ubiaftrvmywwmifqzmik';

function parseArgs(argv) {
  const opts = {
    apply: false,
    backupDir: '',
    archiveDir: '',
    batchSize: RESTORE_BATCH_SIZE,
    projectRef: process.env.SUPABASE_PROJECT_REF || DEFAULT_PROJECT_REF
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') opts.apply = true;
    else if (a === '--backup-dir') opts.backupDir = argv[++i] || '';
    else if (a === '--archive-dir') opts.archiveDir = argv[++i] || '';
    else if (a === '--batch-size') opts.batchSize = Math.max(1, Number(argv[++i]) || RESTORE_BATCH_SIZE);
    else if (a === '--project-ref') opts.projectRef = argv[++i] || opts.projectRef;
    else if (a === '--help' || a === '-h') opts.help = true;
  }
  return opts;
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

export async function runRestore(opts) {
  const now = opts.now || (() => new Date());
  const batchSize = opts.batchSize ?? RESTORE_BATCH_SIZE;
  const maxRequestBytes = opts.maxRequestBytes ?? MAX_MGMT_REQUEST_BYTES;
  if (!opts.backupDir) throw new Error('必須提供 --backup-dir <本機備份目錄>。');
  const manifest = await verifyBackupBundle(opts.backupDir);
  const dbEntry = manifest.files.find(f => f.kind === 'db_rows');
  const dbRows = dbEntry ? JSON.parse(await readFile(join(opts.backupDir, dbEntry.relPath), 'utf8')) : [];
  const archiveDeletedEntry = manifest.files.find(f => f.kind === 'archive_deleted_rows');
  const shardEntries = manifest.files.filter(f => f.kind === 'archive_shard');

  if (!archiveDeletedEntry && shardEntries.length > 0) {
    throw new Error('RESTORE_UNSAFE_BACKUP_VERSION: 舊版備份缺少 archive-deleted-rows.json，禁止整檔覆寫以免蓋掉夜間新封存列。');
  }
  const archiveDeletedRows = archiveDeletedEntry
    ? JSON.parse(await readFile(join(opts.backupDir, archiveDeletedEntry.relPath), 'utf8'))
    : [];

  // 送出前先規劃分批並逐批核對每個請求大小 ≤ 2 MB（含最後總筆數與金額核對請求）
  const restorePlan = buildRestorePlan(dbRows, { batchSize, maxBytes: maxRequestBytes });

  const result = {
    mode: opts.apply ? 'apply' : 'dry-run',
    backupDir: opts.backupDir,
    verifiedFiles: manifest.files.length,
    dbRowsToRestore: dbRows.length,
    archiveRowsToRestore: archiveDeletedRows.length,
    requestSizes: {
      batchSize,
      batchCount: restorePlan.batches.length,
      maxBatchBytes: restorePlan.maxBatchBytes,
      verifyBytes: restorePlan.verifyBytes,
      maxRequestBytes: restorePlan.maxRequestBytes,
      maxAllowedBytes: maxRequestBytes
    },
    restored: {
      dbRows: 0,
      dbBatches: 0,
      totalVerified: false,
      matRefreshed: false,
      archiveRowsWritten: 0,
      archiveRowsAlready: 0,
      archiveFilesUpdated: 0,
      verifiedArchiveRows: 0
    }
  };

  if (!opts.apply) return result;

  const pg = opts.pg || null;
  let remoteCreds = null;
  let storage = opts.storage || null;

  if (pg) {
    await assertNoConflictingJobsRunning({ pg, now });
    if (!storage && opts.archiveDir) storage = createLocalArchiveStorage(opts.archiveDir);
  } else {
    const token = process.env.SUPABASE_ACCESS_TOKEN || '';
    remoteCreds = await resolveServiceKey(opts.projectRef, token);
    if (!remoteCreds) throw new Error('找不到 Supabase 連線憑證（需 SUPABASE_URL + SUPABASE_SERVICE_KEY 或 SUPABASE_ACCESS_TOKEN）。');
    await assertNoConflictingJobsRunning({ remoteCreds, now });
    if (!storage) storage = createArchiveStorage({ baseUrl: remoteCreds.baseUrl, key: remoteCreds.key });
  }

  // 動資料庫之前先確認封存憑證齊全，拿不到立刻報錯，絕不默默略過
  if (archiveDeletedRows.length > 0 && !storage) {
    throw new Error('RESTORE_ARCHIVE_CREDENTIALS_MISSING: 備份含需還原的封存列，但找不到封存 Storage 連線憑證或 --archive-dir。');
  }

  // 1) 資料庫分批還原（每批 2,000 筆、單一交易冪等寫回含原始 created_at），全批完成後再核對一次總筆數與金額
  if (restorePlan.batches.length > 0) {
    const token = process.env.SUPABASE_ACCESS_TOKEN || '';
    if (!pg && !token) {
      throw new Error('遠端 --apply 還原 DB 列（含 created_at 與交易核對）需要 SUPABASE_ACCESS_TOKEN。');
    }
    for (const batch of restorePlan.batches) {
      if (pg) {
        await pg.exec(batch.sql);
      } else {
        await mgmtQuery(opts.projectRef, token, batch.sql, { label: `db-restore-batch-${batch.index}`, maxBytes: maxRequestBytes });
      }
      result.restored.dbBatches++;
      result.restored.dbRows += batch.count;
    }
    if (restorePlan.verifySql) {
      if (pg) {
        await pg.exec(restorePlan.verifySql);
      } else {
        await mgmtQuery(opts.projectRef, token, restorePlan.verifySql, { label: 'db-restore-total-verify', maxBytes: maxRequestBytes });
      }
      result.restored.totalVerified = true;
    }
  }

  // 2) 重整 price_reference_mat
  if (pg) {
    const matExists = await pg.query(`SELECT 1 FROM pg_matviews WHERE schemaname = 'public' AND matviewname = 'price_reference_mat'`);
    if (matExists?.rows?.length) {
      await pg.exec('REFRESH MATERIALIZED VIEW CONCURRENTLY public.price_reference_mat;');
      result.restored.matRefreshed = true;
    }
  } else if (dbRows.length > 0) {
    const token = process.env.SUPABASE_ACCESS_TOKEN || '';
    if (!token) throw new Error('遠端重整 price_reference_mat 需要 SUPABASE_ACCESS_TOKEN。');
    await mgmtQuery(opts.projectRef, token, 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.price_reference_mat;', { label: 'refresh-mat', maxBytes: maxRequestBytes });
    result.restored.matRefreshed = true;
  }

  // 3) 封存檔合併還原：把被刪掉的列併回目前最新分片，不覆蓋夜間新封存與新月份
  if (archiveDeletedRows.length > 0) {
    const stored = await storeRowsInArchive(storage, archiveDeletedRows);
    result.restored.archiveRowsWritten = stored.rowsWritten;
    result.restored.archiveRowsAlready = stored.rowsAlready;
    result.restored.archiveFilesUpdated = stored.filesWritten;

    // 回讀驗證：透過真正的 ArchiveReader 確認每筆還原列皆可讀回且金額與幣別一致
    const reader = createArchiveReader({ storage });
    const cardIds = [...new Set(archiveDeletedRows.map(r => r.card_id))];
    const liveRows = await reader.rowsFor(cardIds);
    const liveByKey = new Map(liveRows.map(r => [rowKey(r), r]));
    for (const expectedRow of archiveDeletedRows) {
      const got = liveByKey.get(rowKey(expectedRow));
      if (!got || Number(got.amount) !== Math.round(Number(expectedRow.amount) * 100) / 100 || got.currency !== expectedRow.currency) {
        throw new Error(`RESTORE_ARCHIVE_VERIFY_FAILED: ${expectedRow.card_id} ${expectedRow.snapshot_date}`);
      }
      result.restored.verifiedArchiveRows++;
    }
  }

  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log('Usage: node scripts/restore-price-dirty-data.mjs --backup-dir <dir> [--apply] [--batch-size 2000] [--archive-dir <dir>]');
    process.exit(0);
  }
  const result = await runRestore(opts);
  console.log(JSON.stringify(result, null, 2));
}
