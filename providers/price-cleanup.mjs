// 價格髒資料清理與還原核心邏輯（PR B，2026-12-24）：
// 只清理「能明確說明原因」的三類髒資料，絕不把一般市場波動（≥3 倍跳動）一律當錯價刪除：
//   1. copied_reverse：2026-12-22 前 cardmarket/reverse 且同日同卡存在別的 cardmarket variant 同金額（保留獨立反閃商品如 si1-1、sv2a-094）。
//   2. collapsed_floor：cardmarket ≤ €0.05 且同一 (card, provider, variant) 序列其餘有效紀錄中位數 ≥ €0.50（或鄰近紀錄 ≥ €0.50 且跳幅 ≥ 10x）。
//   3. retired_tcgapi：已停用且限非商業的 tcgapi-* 來源（站長決定 4）。
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { REVERSE_PRICE_FROM } from './catalog-core.mjs';
import { COLLAPSED_DROP_RATIO, COLLAPSED_FLOOR_MAX, MIN_SNAPSHOT_AMOUNT } from './price-snapshot.mjs';
import { rowKey } from './price-archive.mjs';

export const CLEANUP_REASONS = Object.freeze(['copied_reverse', 'collapsed_floor', 'retired_tcgapi']);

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
 * 回傳 Map<rowKey, { reason, detail }> 與統計資訊（含保留的獨立反閃筆數）。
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
    // 規則 C：已確認的 Cardmarket €0.02~€0.05 崩塌底價
    if (row.provider === 'cardmarket' && row.amount > 0 && row.amount <= COLLAPSED_FLOOR_MAX) {
      const line = byLine.get(`${row.card_id}\u0000${row.provider}\u0000${row.variant}`) || [];
      const others = line.filter(x => x.snapshot_date !== row.snapshot_date && x.amount > COLLAPSED_FLOOR_MAX).map(x => x.amount);
      const med = median(others);
      const idx = line.findIndex(x => x.snapshot_date === row.snapshot_date);
      const prev = idx > 0 ? line[idx - 1] : null;
      const next = idx >= 0 && idx + 1 < line.length ? line[idx + 1] : null;
      const adjHigh = [prev?.amount, next?.amount].filter(v => Number.isFinite(v) && v >= MIN_SNAPSHOT_AMOUNT && v / row.amount >= COLLAPSED_DROP_RATIO);
      if ((med >= MIN_SNAPSHOT_AMOUNT && med / row.amount >= COLLAPSED_DROP_RATIO) || adjHigh.length > 0) {
        reasons.set(key, {
          reason: 'collapsed_floor',
          detail: `Cardmarket 崩塌底價 €${row.amount.toFixed(2)}（同線正常中位 €${(med || adjHigh[0]).toFixed(2)}）`
        });
      }
    }
  }

  return { reasons, keptIndependentReverse };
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
 * archiveShards: Array<{ month, shard, path, rows, rawGz }>
 */
export function planCleanup({ dbRows = [], archiveShards = [], sharedCardIds = [], today = new Date().toISOString().slice(0, 10) }) {
  const allRows = [...dbRows, ...archiveShards.flatMap(s => s.rows || [])];
  const { reasons, keptIndependentReverse } = classifyDirtyRows(allRows);
  const removedKeys = new Set(reasons.keys());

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
        rawGz: shard.rawGz || null
      });
    }
  }

  // 計算清理後在 14 天視窗內會變成沒有歐美參考價的卡數（扣除共用 Cardmarket 商品）
  const cutoff14 = new Date(Date.parse(`${today}T00:00:00Z`) - 14 * 86400000).toISOString().slice(0, 10);
  const shared = new Set((sharedCardIds || []).map(String));
  const valid14 = row => row.snapshot_date >= cutoff14 && ['cardmarket', 'tcgplayer'].includes(row.provider) && !(row.provider === 'cardmarket' && shared.has(String(row.card_id)));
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
      pricedBefore14d: pricedBefore.size,
      pricedAfter14d: pricedAfter.size,
      becomeUnpricedCount: becomeUnpricedCards.length,
      becomeUnpricedSample: becomeUnpricedCards.slice(0, 20),
      remainingDbJumps3x: remainingJumps
    }
  };
}

/**
 * 寫出完整可還原的本機備份包（含受影響 DB 原始列、原始 manifest.json、受影響封存分片原檔 .json.gz 及 SHA-256 校驗清單）。
 */
export async function writeBackupBundle(backupDir, { dbRows = [], archiveRawFiles = [], manifestRaw = null, summary = {} }) {
  await mkdir(backupDir, { recursive: true });
  const files = [];

  const dbPayload = Buffer.from(`${JSON.stringify(dbRows, null, 2)}\n`, 'utf8');
  const dbFile = 'db-deleted-rows.json';
  await writeFile(join(backupDir, dbFile), dbPayload);
  files.push({ relPath: dbFile, bytes: dbPayload.length, sha256: sha256(dbPayload), kind: 'db_rows', count: dbRows.length });

  if (manifestRaw) {
    const manifestRel = 'archive/manifest.json';
    await mkdir(dirname(join(backupDir, manifestRel)), { recursive: true });
    await writeFile(join(backupDir, manifestRel), manifestRaw);
    files.push({ relPath: manifestRel, bytes: manifestRaw.length, sha256: sha256(manifestRaw), kind: 'archive_manifest' });
  }

  for (const item of archiveRawFiles) {
    const relPath = `archive/${item.storagePath}`;
    await mkdir(dirname(join(backupDir, relPath)), { recursive: true });
    await writeFile(join(backupDir, relPath), item.bytes);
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
    version: 1,
    createdAt: new Date().toISOString(),
    summary,
    files
  };
  await writeFile(join(backupDir, 'backup-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifest;
}

/**
 * 驗證本機備份包內每個檔案存在且 SHA-256 完全吻合。
 */
export async function verifyBackupBundle(backupDir) {
  const raw = await readFile(join(backupDir, 'backup-manifest.json'), 'utf8');
  const manifest = JSON.parse(raw);
  if (manifest?.version !== 1 || !Array.isArray(manifest.files)) throw new Error('BACKUP_MANIFEST_INVALID');
  for (const entry of manifest.files) {
    const bytes = await readFile(join(backupDir, entry.relPath));
    const digest = sha256(bytes);
    if (bytes.length !== entry.bytes || digest !== entry.sha256) {
      throw new Error(`BACKUP_CHECKSUM_MISMATCH: ${entry.relPath}`);
    }
  }
  return manifest;
}
