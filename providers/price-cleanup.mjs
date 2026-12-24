// 價格髒資料清理與還原核心邏輯（PR B，2026-12-24）：
// 只清理「能明確說明原因」的三類髒資料，絕不把一般市場波動（≥3 倍跳動）一律當錯價刪除：
//   1. copied_reverse：2026-12-22 前 cardmarket/reverse 且同日同卡存在別的 cardmarket variant 同金額（保留獨立反閃商品如 si1-1、sv2a-094）。
//   2. collapsed_floor：cardmarket ≤ €0.05 且同一 (card, provider, variant) 序列其餘有效紀錄中位數 ≥ €0.75 且跳幅 ≥ 10x（證據較弱的低價卡如前價 0.50～0.65 予以保留並列清單）。
//   3. retired_tcgapi：已停用且限非商業的 tcgapi-* 來源（站長決定 4）。
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { REVERSE_PRICE_FROM } from './catalog-core.mjs';
import { COLLAPSED_DROP_RATIO, COLLAPSED_FLOOR_MAX, MIN_SNAPSHOT_AMOUNT } from './price-snapshot.mjs';
import { rowKey } from './price-archive.mjs';

export const CLEANUP_REASONS = Object.freeze(['copied_reverse', 'collapsed_floor', 'retired_tcgapi']);
export const CONFLICTING_JOB_PROVIDERS = Object.freeze(['price-snapshot', 'price-archive', 'tcgcsv-pricing']);
export const ACTIVE_JOB_WINDOW_HOURS = 6;
// 歷史清理比即時寫入更保守：要求同線其餘正常點位中位數 ≥ €0.75，避免誤刪原本前價就在 €0.50～€0.65 的便宜卡。
export const CLEANUP_COLLAPSED_MEDIAN_MIN = 0.75;
// Supabase Management API 實測 3.0 MB 以下正常、4.27 MB 回 413；所有 SQL 請求硬性限制 ≤ 2 MB。
export const MAX_MGMT_REQUEST_BYTES = 2 * 1024 * 1024;
export const RESTORE_BATCH_SIZE = 2000;

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const dateOf = row => String(row?.snapshot_date || '').slice(0, 10);
const amountOf = row => Math.round(Number(row?.amount) * 100) / 100;

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * 結合所有可用歷史列（例如 DB + archive），依三條可解釋規則標記要刪除的髒列。
 * 回傳 Map<rowKey, { reason, detail }>、保留的獨立反閃筆數，以及因證據較弱而保留的低價列清單。
 */
export function classifyDirtyRows(allRows) {
  const dedup = new Map();
  for (const row of allRows || []) {
    if (!row?.card_id || !row?.provider || !row?.snapshot_date) continue;
    dedup.set(rowKey(row), {
      ...row,
      variant: row.variant ?? '',
      snapshot_date: dateOf(row),
      amount: amountOf(row)
    });
  }
  const rows = [...dedup.values()];

  // 1) 建立同日同卡「非 reverse 的 cardmarket」金額集合，供精確辨識 12-22 前複製假反閃
  const nonReverseCm = new Set();
  for (const row of rows) {
    if (row.provider === 'cardmarket' && row.variant !== 'reverse' && row.snapshot_date < REVERSE_PRICE_FROM) {
      nonReverseCm.add(`${row.card_id}\u0000${row.snapshot_date}\u0000${row.amount}`);
    }
  }

  // 2) 建立每個 (card_id, provider, variant) 序列（依日期排序），供判定 €0.02~€0.05 崩塌底價
  const byLine = new Map();
  for (const row of rows) {
    const lk = `${row.card_id}\u0000${row.provider}\u0000${row.variant}`;
    if (!byLine.has(lk)) byLine.set(lk, []);
    byLine.get(lk).push(row);
  }
  for (const list of byLine.values()) list.sort((a, b) => (a.snapshot_date < b.snapshot_date ? -1 : a.snapshot_date > b.snapshot_date ? 1 : 0));

  const reasons = new Map();
  const skippedWeakCollapsed = [];
  let keptIndependentReverse = 0;

  for (const row of rows) {
    const key = rowKey(row);
    // 規則 A：停用來源 tcgapi-*
    if (/^tcgapi-/i.test(row.variant)) {
      reasons.set(key, { reason: 'retired_tcgapi', detail: '已停用且限非商業來源 tcgapi-*' });
      continue;
    }
    // 規則 B：12-22 前複製假反閃（同日同卡存在別的 cardmarket variant 同金額）
    if (row.provider === 'cardmarket' && row.variant === 'reverse' && row.snapshot_date < REVERSE_PRICE_FROM) {
      if (nonReverseCm.has(`${row.card_id}\u0000${row.snapshot_date}\u0000${row.amount}`)) {
        reasons.set(key, { reason: 'copied_reverse', detail: '2026-12-22 前抄自同日其他版本的反閃列' });
        continue;
      }
      keptIndependentReverse++;
    }
    // 規則 C：已確認的 Cardmarket €0.02~€0.05 崩塌底價（要求同線其餘有效點位中位數 ≥ €0.75 且跌 ≥ 10 倍）
    if (row.provider === 'cardmarket' && row.amount > 0 && row.amount <= COLLAPSED_FLOOR_MAX) {
      const line = byLine.get(`${row.card_id}\u0000${row.provider}\u0000${row.variant}`) || [];
      const others = line.filter(x => x.snapshot_date !== row.snapshot_date && x.amount > COLLAPSED_FLOOR_MAX).map(x => x.amount);
      const med = median(others);
      const idx = line.findIndex(x => x.snapshot_date === row.snapshot_date);
      const prev = idx > 0 ? line[idx - 1] : null;
      const next = idx >= 0 && idx + 1 < line.length ? line[idx + 1] : null;
      if (med >= CLEANUP_COLLAPSED_MEDIAN_MIN && med / row.amount >= COLLAPSED_DROP_RATIO) {
        reasons.set(key, {
          reason: 'collapsed_floor',
          detail: `Cardmarket 崩塌底價 €${row.amount.toFixed(2)}（同線正常中位 €${med.toFixed(2)}）`
        });
      } else {
        const adjWeak = [prev?.amount, next?.amount].filter(v => Number.isFinite(v) && v >= MIN_SNAPSHOT_AMOUNT && v / row.amount >= COLLAPSED_DROP_RATIO);
        if ((med >= MIN_SNAPSHOT_AMOUNT && med / row.amount >= COLLAPSED_DROP_RATIO) || adjWeak.length > 0) {
          skippedWeakCollapsed.push({
            card_id: row.card_id,
            provider: row.provider,
            variant: row.variant,
            snapshot_date: row.snapshot_date,
            amount: row.amount,
            prev: prev ? { date: prev.snapshot_date, amount: prev.amount } : null,
            next: next ? { date: next.snapshot_date, amount: next.amount } : null,
            medianOther: Math.round(med * 100) / 100,
            otherPoints: others.length
          });
        }
      }
    }
  }

  skippedWeakCollapsed.sort((a, b) => a.medianOther - b.medianOther || a.card_id.localeCompare(b.card_id));
  return { reasons, keptIndependentReverse, skippedWeakCollapsed };
}

/**
 * 統計扣除待刪髒列後，剩餘序列中相鄰 ≥ 3 倍跳動（僅報告，不誤刪）。
 */
export function summarizeRemainingJumps(rows, removedKeys, threshold = 3) {
  const byLine = new Map();
  for (const row of rows || []) {
    const key = rowKey(row);
    if (removedKeys.has(key)) continue;
    const lk = `${row.card_id}\u0000${row.provider}\u0000${row.variant ?? ''}`;
    if (!byLine.has(lk)) byLine.set(lk, []);
    byLine.get(lk).push({ date: dateOf(row), amount: amountOf(row), provider: row.provider, variant: row.variant ?? '', card_id: row.card_id });
  }
  let totalJumps = 0;
  const affectedCards = new Set();
  const byProviderVariant = {};
  for (const list of byLine.values()) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1].amount, b = list[i].amount;
      if (!(a > 0 && b > 0)) continue;
      const ratio = Math.max(a / b, b / a);
      if (ratio >= threshold) {
        totalJumps++;
        affectedCards.add(list[i].card_id);
        const grp = `${list[i].provider}/${list[i].variant || '(blank)'}`;
        byProviderVariant[grp] = (byProviderVariant[grp] || 0) + 1;
      }
    }
  }
  return { totalJumps, affectedCards: affectedCards.size, byProviderVariant };
}

/**
 * 針對 DB 列與封存檔所有分片產出完整清理計畫（純函式，無 I/O）。
 * archiveShards: Array<{ month, shard, path, rows, rawGz, initialGzSha }>
 */
export function planCleanup({ dbRows = [], archiveShards = [], sharedCardIds = [], today = new Date().toISOString().slice(0, 10) }) {
  const allRows = [...dbRows, ...archiveShards.flatMap(s => s.rows || [])];
  const { reasons, keptIndependentReverse, skippedWeakCollapsed } = classifyDirtyRows(allRows);
  const removedKeys = new Set(reasons.keys());

  const dbKeySet = new Set(dbRows.map(rowKey));
  const dbToDelete = [];
  const dbByReason = { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 };
  const dbAffectedCards = new Set();
  for (const row of dbRows) {
    const hit = reasons.get(rowKey(row));
    if (!hit) continue;
    dbToDelete.push({ ...row, _reason: hit.reason, _detail: hit.detail });
    dbByReason[hit.reason]++;
    dbAffectedCards.add(row.card_id);
  }

  const archiveChanges = [];
  const archiveByReason = { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 };
  const archiveAffectedCards = new Set();
  let archiveRemovedCount = 0;
  for (const shard of archiveShards) {
    const removed = [];
    const kept = [];
    for (const row of shard.rows || []) {
      const hit = reasons.get(rowKey(row));
      if (hit) {
        removed.push({ ...row, _reason: hit.reason, _detail: hit.detail });
        archiveByReason[hit.reason]++;
        archiveAffectedCards.add(row.card_id);
        archiveRemovedCount++;
      } else {
        kept.push(row);
      }
    }
    if (removed.length) {
      archiveChanges.push({
        month: shard.month,
        shard: shard.shard,
        path: shard.path,
        originalCount: (shard.rows || []).length,
        cleanedRows: kept,
        removedRows: removed,
        rawGz: shard.rawGz || null,
        initialGzSha: shard.initialGzSha || (shard.rawGz ? sha256(shard.rawGz) : null)
      });
    }
  }

  // 標註每筆因證據較弱而保留的低價列位在 DB 或封存檔
  const weakList = skippedWeakCollapsed.map(item => ({
    ...item,
    location: dbKeySet.has(rowKey(item)) ? 'db' : 'archive'
  }));

  // 計算清理後在 14 天視窗內會變成沒有歐美參考價的卡數（扣除共用 Cardmarket 商品）
  const cutoff14 = new Date(Date.parse(`${today}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
  const shared = new Set((sharedCardIds || []).map(String));
  const valid14 = row => dateOf(row) >= cutoff14 && ['cardmarket', 'tcgplayer'].includes(row.provider) && !(row.provider === 'cardmarket' && shared.has(String(row.card_id)));
  const pricedBefore = new Set(dbRows.filter(valid14).map(r => r.card_id));
  const pricedAfter = new Set(dbRows.filter(r => !removedKeys.has(rowKey(r)) && valid14(r)).map(r => r.card_id));
  const becomeUnpricedCards = [...pricedBefore].filter(id => !pricedAfter.has(id)).sort();

  const allAffectedCards = new Set([...dbAffectedCards, ...archiveAffectedCards]);
  const remainingJumps = summarizeRemainingJumps(dbRows, removedKeys, 3);

  return {
    dbToDelete,
    archiveChanges,
    summary: {
      today,
      dbTotalRows: dbRows.length,
      dbDeleteRows: dbToDelete.length,
      dbByReason,
      dbAffectedCards: dbAffectedCards.size,
      archiveTotalShards: archiveShards.length,
      archiveModifiedShards: archiveChanges.length,
      archiveDeleteRows: archiveRemovedCount,
      archiveByReason,
      archiveAffectedCards: archiveAffectedCards.size,
      totalAffectedCards: allAffectedCards.size,
      keptIndependentReverse,
      skippedWeakCollapsedCount: weakList.length,
      skippedWeakCollapsed: weakList,
      pricedBefore14d: pricedBefore.size,
      pricedAfter14d: pricedAfter.size,
      becomeUnpricedCount: becomeUnpricedCards.length,
      becomeUnpricedSample: becomeUnpricedCards.slice(0, 20),
      remainingDbJumps3x: remainingJumps
    }
  };
}

/**
 * 核對必填的 6 項預期筆數（分三類、分資料庫與封存檔）；缺填或不符即在第一筆刪除前拋錯停止。
 */
export function assertExpectedCounts(summary, expected) {
  if (!expected || typeof expected !== 'object' || !expected.db || !expected.archive) {
    throw new Error('EXPECTED_COUNTS_REQUIRED: --apply 必須提供完整的預期筆數（db 與 archive 各含 copied_reverse、collapsed_floor、retired_tcgapi）。');
  }
  const missing = [];
  const mismatches = [];
  for (const scope of ['db', 'archive']) {
    const actualMap = scope === 'db' ? summary.dbByReason : summary.archiveByReason;
    for (const reason of CLEANUP_REASONS) {
      const exp = expected[scope]?.[reason];
      if (!Number.isInteger(exp) || exp < 0) {
        missing.push(`${scope}.${reason}`);
        continue;
      }
      const act = actualMap?.[reason] ?? 0;
      if (act !== exp) mismatches.push(`${scope}.${reason}: actual=${act}, expected=${exp}`);
    }
  }
  if (missing.length) {
    throw new Error(`EXPECTED_COUNTS_REQUIRED: 缺少或無效的預期筆數欄位：${missing.join(', ')}`);
  }
  if (mismatches.length) {
    throw new Error(`EXPECTED_COUNTS_MISMATCH: 實際筆數與核准值不符，已在刪除前停止（${mismatches.join('; ')}）`);
  }
}

/**
 * 產生不重複的時間戳備份子資料夾路徑。
 */
export function createTimestampedBackupDir(rootDir, { now = new Date() } = {}) {
  const ts = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const suffix = randomBytes(2).toString('hex');
  return join(rootDir, `price-cleanup-${ts}-${suffix}`);
}

/**
 * 檢查備份資料夾不可已存在且非空，避免重跑蓋掉既有唯一備份。
 */
export async function assertBackupDirEmpty(backupDir) {
  let info;
  try {
    info = await stat(backupDir);
  } catch (err) {
    if (err?.code === 'ENOENT') return { exists: false };
    throw err;
  }
  if (!info.isDirectory()) {
    throw new Error(`BACKUP_DIR_INVALID: 備份路徑已存在且不是資料夾（${backupDir}）。`);
  }
  const entries = await readdir(backupDir);
  if (entries.length > 0) {
    throw new Error(`BACKUP_DIR_NOT_EMPTY: 備份資料夾已存在且非空，拒絕覆蓋既有備份（${backupDir}）；請改用新的空資料夾或 --backup-root <上層目錄>。`);
  }
  return { exists: true };
}

/**
 * 寫出完整可還原的本機備份包（先寫入暫存資料夾、驗證 SHA-256 後再原子改名；已存在且非空直接拒絕）：
 * - db-deleted-rows.json（完整包含 created_at）
 * - archive-deleted-rows.json（被刪封存列清單，供還原時安全併回目前分片而不覆蓋夜間新封存）
 * - archive/manifest.json 與受影響分片原檔 .json.gz（留存稽核證據）
 * - backup-manifest.json（version 2，含 SHA-256 校驗清單）
 */
export async function writeBackupBundle(backupDir, { dbRows = [], archiveDeletedRows = [], archiveRawFiles = [], manifestRaw = null, summary = {} }) {
  const { exists } = await assertBackupDirEmpty(backupDir);
  await mkdir(dirname(backupDir), { recursive: true });
  const tmpDir = `${backupDir}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  await mkdir(tmpDir, { recursive: true });

  try {
    const files = [];

    const dbPayload = Buffer.from(`${JSON.stringify(dbRows, null, 2)}\n`, 'utf8');
    const dbFile = 'db-deleted-rows.json';
    await writeFile(join(tmpDir, dbFile), dbPayload);
    files.push({ relPath: dbFile, bytes: dbPayload.length, sha256: sha256(dbPayload), kind: 'db_rows', count: dbRows.length });

    const archiveDelPayload = Buffer.from(`${JSON.stringify(archiveDeletedRows, null, 2)}\n`, 'utf8');
    const archiveDelFile = 'archive-deleted-rows.json';
    await writeFile(join(tmpDir, archiveDelFile), archiveDelPayload);
    files.push({ relPath: archiveDelFile, bytes: archiveDelPayload.length, sha256: sha256(archiveDelPayload), kind: 'archive_deleted_rows', count: archiveDeletedRows.length });

    if (manifestRaw) {
      const manifestRel = 'archive/manifest.json';
      await mkdir(dirname(join(tmpDir, manifestRel)), { recursive: true });
      await writeFile(join(tmpDir, manifestRel), manifestRaw);
      files.push({ relPath: manifestRel, bytes: manifestRaw.length, sha256: sha256(manifestRaw), kind: 'archive_manifest' });
    }

    for (const item of archiveRawFiles) {
      const relPath = `archive/${item.storagePath}`;
      await mkdir(dirname(join(tmpDir, relPath)), { recursive: true });
      await writeFile(join(tmpDir, relPath), item.bytes);
      files.push({
        relPath,
        storagePath: item.storagePath,
        month: item.month,
        shard: item.shard,
        bytes: item.bytes.length,
        sha256: sha256(item.bytes),
        kind: 'archive_shard'
      });
    }

    const manifest = {
      version: 2,
      createdAt: new Date().toISOString(),
      summary,
      files
    };
    await writeFile(join(tmpDir, 'backup-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
    await verifyBackupBundle(tmpDir);

    if (exists) {
      // 若這瞬間目錄已被寫入非空，rmdir 會直接拋 ENOTEMPTY 拒絕覆蓋
      await rmdir(backupDir);
    }
    await rename(tmpDir, backupDir);
    return manifest;
  } catch (err) {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

/**
 * 驗證本機備份包內每個檔案存在且 SHA-256 完全吻合。
 */
export async function verifyBackupBundle(backupDir) {
  const raw = await readFile(join(backupDir, 'backup-manifest.json'), 'utf8');
  const manifest = JSON.parse(raw);
  if ((manifest?.version !== 1 && manifest?.version !== 2) || !Array.isArray(manifest.files)) {
    throw new Error('BACKUP_MANIFEST_INVALID');
  }
  for (const entry of manifest.files) {
    const bytes = await readFile(join(backupDir, entry.relPath));
    const digest = sha256(bytes);
    if (bytes.length !== entry.bytes || digest !== entry.sha256) {
      throw new Error(`BACKUP_CHECKSUM_MISMATCH: ${entry.relPath}`);
    }
  }
  return manifest;
}

function pickDollarTag(content, base = 'cs_payload') {
  let tag = `$${base}$`;
  let n = 0;
  while (content.includes(tag)) tag = `$${base}_${++n}$`;
  return tag;
}

/**
 * 計算送到 Supabase Management API 的實際 HTTP JSON body 大小（位元組）。
 */
export function mgmtRequestBodyBytes(sql) {
  return Buffer.byteLength(JSON.stringify({ query: String(sql || '') }), 'utf8');
}

/**
 * 送出前檢查單一 Management API 請求是否超過 2 MB 上限；超過立刻停手避免收到 413。
 */
export function assertMgmtRequestSize(sql, label = 'mgmt-sql', maxBytes = MAX_MGMT_REQUEST_BYTES) {
  const bytes = mgmtRequestBodyBytes(sql);
  if (bytes > maxBytes) {
    throw new Error(`MGMT_REQUEST_TOO_LARGE: ${label} 請求大小 ${bytes} bytes（${(bytes / 1048576).toFixed(2)} MB）超過上限 ${maxBytes} bytes（${(maxBytes / 1048576).toFixed(2)} MB）。`);
  }
  return bytes;
}

/**
 * 把同一 (card_id, provider, variant) 的多個日期合成一組精簡陣列 [card_id, provider, variant, [dates...]]，
 * 讓 3 萬多筆刪除與總核對請求都能壓在 ~1 MB 內並維持單一交易。
 */
function groupKeysByLine(rows) {
  const groups = new Map();
  for (const r of rows || []) {
    const c = String(r.card_id);
    const p = String(r.provider);
    const v = String(r.variant ?? '');
    const d = dateOf(r);
    const k = `${c}\u0000${p}\u0000${v}`;
    let entry = groups.get(k);
    if (!entry) {
      entry = [c, p, v, []];
      groups.set(k, entry);
    }
    entry[3].push(d);
  }
  return [...groups.values()];
}

/**
 * 產生單一 Postgres 交易 SQL：將同卡同版本日期分組壓縮，一次刪除所有待刪列，
 * 並在交易內核對實際刪除筆數與金額總和（精確到分）；任一不符立刻 RAISE EXCEPTION 整批 ROLLBACK。
 */
export function buildDeleteTransactionSql(rows) {
  const list = rows || [];
  const expectedCount = list.length;
  const expectedCents = list.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
  const grouped = groupKeysByLine(list);
  const payloadJson = JSON.stringify(grouped);
  const tag = pickDollarTag(payloadJson, 'cs_del');
  return `DO $$
DECLARE
  v_expected_count integer := ${expectedCount};
  v_expected_cents bigint := ${expectedCents};
  v_deleted_count integer;
  v_deleted_cents bigint;
BEGIN
  WITH target AS (
    SELECT
      elem->>0 AS card_id,
      elem->>1 AS provider,
      elem->>2 AS variant,
      jsonb_array_elements_text(elem->3)::date AS snapshot_date
    FROM jsonb_array_elements(${tag}${payloadJson}${tag}::jsonb) AS elem
  ),
  deleted AS (
    DELETE FROM public.price_snapshots s
    USING target t
    WHERE s.card_id = t.card_id
      AND s.provider = t.provider
      AND s.variant = t.variant
      AND s.snapshot_date = t.snapshot_date
    RETURNING s.amount
  )
  SELECT count(*)::integer, coalesce(round(sum(amount) * 100)::bigint, 0)
    INTO v_deleted_count, v_deleted_cents
  FROM deleted;

  IF v_deleted_count <> v_expected_count OR v_deleted_cents <> v_expected_cents THEN
    RAISE EXCEPTION 'DB_DELETE_VERIFY_MISMATCH: deleted % (expected %), cents % (expected %)',
      v_deleted_count, v_expected_count, v_deleted_cents, v_expected_cents;
  END IF;
END $$;`;
}

/**
 * 產生單批 Postgres 還原交易 SQL（payload 僅傳一次於 v_payload 變數中）：
 * 一次寫回該批列（含原始 created_at 與 observed_at），ON CONFLICT DO NOTHING 確保重送冪等，
 * 並在交易內核對該批所有主鍵在 price_snapshots 中的筆數、幣別、金額總和與 created_at 完全吻合；
 * 任一不符立刻 RAISE EXCEPTION 整批 ROLLBACK。
 */
export function buildRestoreTransactionSql(rows) {
  const normalized = (rows || []).map(r => ({
    card_id: String(r.card_id),
    provider: String(r.provider),
    variant: String(r.variant ?? ''),
    currency: String(r.currency),
    snapshot_date: dateOf(r),
    amount: amountOf(r),
    observed_at: r.observed_at ?? null,
    created_at: r.created_at ?? null
  }));
  const expectedCount = normalized.length;
  const expectedCents = normalized.reduce((sum, r) => sum + Math.round(r.amount * 100), 0);
  const payloadJson = JSON.stringify(normalized);
  const tag = pickDollarTag(payloadJson, 'cs_res');
  return `DO $$
DECLARE
  v_payload jsonb := ${tag}${payloadJson}${tag}::jsonb;
  v_expected_count integer := ${expectedCount};
  v_expected_cents bigint := ${expectedCents};
  v_matched_count integer;
  v_matched_cents bigint;
BEGIN
  INSERT INTO public.price_snapshots (card_id, provider, variant, currency, snapshot_date, amount, observed_at, created_at)
  SELECT
    x.card_id,
    x.provider,
    x.variant,
    x.currency,
    x.snapshot_date::date,
    x.amount::numeric(12,2),
    x.observed_at::timestamptz,
    coalesce(x.created_at::timestamptz, now())
  FROM jsonb_to_recordset(v_payload)
    AS x(card_id text, provider text, variant text, currency text, snapshot_date text, amount numeric, observed_at text, created_at text)
  ON CONFLICT (card_id, provider, variant, snapshot_date) DO NOTHING;

  SELECT count(*)::integer, coalesce(round(sum(s.amount) * 100)::bigint, 0)
    INTO v_matched_count, v_matched_cents
  FROM public.price_snapshots s
  JOIN jsonb_to_recordset(v_payload)
    AS t(card_id text, provider text, variant text, currency text, snapshot_date text, amount numeric, observed_at text, created_at text)
    ON s.card_id = t.card_id
   AND s.provider = t.provider
   AND s.variant = t.variant
   AND s.snapshot_date = t.snapshot_date::date
   AND s.currency = t.currency
   AND s.amount = t.amount::numeric(12,2)
   AND (t.created_at IS NULL OR s.created_at = t.created_at::timestamptz);

  IF v_matched_count <> v_expected_count OR v_matched_cents <> v_expected_cents THEN
    RAISE EXCEPTION 'DB_RESTORE_VERIFY_MISMATCH: matched % (expected %), cents % (expected %)',
      v_matched_count, v_expected_count, v_matched_cents, v_expected_cents;
  END IF;
END $$;`;
}

/**
 * 產生全量還原後的單一最終核對 SQL（以同卡同版本分組壓縮，約 ~1 MB），
 * 核對全部備份列的主鍵總筆數與金額總和皆存在於 price_snapshots 中。
 */
export function buildRestoreTotalVerifySql(rows) {
  const list = rows || [];
  const expectedCount = list.length;
  const expectedCents = list.reduce((sum, r) => sum + Math.round(Number(r.amount) * 100), 0);
  const grouped = groupKeysByLine(list);
  const payloadJson = JSON.stringify(grouped);
  const tag = pickDollarTag(payloadJson, 'cs_ver');
  return `DO $$
DECLARE
  v_expected_count integer := ${expectedCount};
  v_expected_cents bigint := ${expectedCents};
  v_present_count integer;
  v_present_cents bigint;
BEGIN
  WITH target AS (
    SELECT
      elem->>0 AS card_id,
      elem->>1 AS provider,
      elem->>2 AS variant,
      jsonb_array_elements_text(elem->3)::date AS snapshot_date
    FROM jsonb_array_elements(${tag}${payloadJson}${tag}::jsonb) AS elem
  )
  SELECT count(*)::integer, coalesce(round(sum(s.amount) * 100)::bigint, 0)
    INTO v_present_count, v_present_cents
  FROM public.price_snapshots s
  JOIN target t
    ON s.card_id = t.card_id
   AND s.provider = t.provider
   AND s.variant = t.variant
   AND s.snapshot_date = t.snapshot_date;

  IF v_present_count <> v_expected_count OR v_present_cents <> v_expected_cents THEN
    RAISE EXCEPTION 'DB_RESTORE_TOTAL_VERIFY_MISMATCH: present % (expected %), cents % (expected %)',
      v_present_count, v_expected_count, v_present_cents, v_expected_cents;
  END IF;
END $$;`;
}

/**
 * 將還原列切成每批最多 batchSize 筆（預設 2,000 筆），產出全部批次 SQL 與最終總核對 SQL，
 * 並在送出前逐一檢查每個請求大小均 ≤ maxBytes（預設 2 MB）。
 */
export function buildRestorePlan(rows, { batchSize = RESTORE_BATCH_SIZE, maxBytes = MAX_MGMT_REQUEST_BYTES } = {}) {
  const list = rows || [];
  const batches = [];
  for (let i = 0; i < list.length; i += batchSize) {
    const slice = list.slice(i, i + batchSize);
    const sql = buildRestoreTransactionSql(slice);
    const bytes = assertMgmtRequestSize(sql, `db-restore-batch-${batches.length + 1}`, maxBytes);
    batches.push({ index: batches.length + 1, count: slice.length, bytes, sql });
  }
  const verifySql = list.length ? buildRestoreTotalVerifySql(list) : '';
  const verifyBytes = verifySql ? assertMgmtRequestSize(verifySql, 'db-restore-total-verify', maxBytes) : 0;
  const maxBatchBytes = batches.reduce((m, b) => Math.max(m, b.bytes), 0);
  return { batches, verifySql, verifyBytes, maxBatchBytes, maxRequestBytes: Math.max(maxBatchBytes, verifyBytes) };
}
