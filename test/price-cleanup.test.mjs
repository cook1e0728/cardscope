import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isCollapsedPrice, snapshotDecision } from '../providers/price-snapshot.mjs';
import { classifyDirtyRows, planCleanup, verifyBackupBundle } from '../providers/price-cleanup.mjs';
import { ARCHIVE_FORMAT_VERSION, decodeShard, encodeShard, shardOf, shortDigest } from '../providers/price-archive.mjs';
import { runCleanup } from '../scripts/cleanup-price-dirty-data.mjs';
import { runRestore } from '../scripts/restore-price-dirty-data.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

test('migration 20261224160000: provider/currency 約束、禁寫 tcgapi-*、price_reference_best/prior 排除 tcgapi-* 且空 variant 降序', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261224160000_price_isolation_constraints.sql', import.meta.url), 'utf8');
  assert.match(sql, /price_snapshots_provider_currency_check/);
  assert.match(sql, /\(provider = 'cardmarket' and currency = 'EUR'\) or \(provider = 'tcgplayer' and currency = 'USD'\)/);
  assert.match(sql, /price_snapshots_no_retired_tcgapi_check/);
  assert.match(sql, /check \(variant not like 'tcgapi-%'\) not valid/);
  assert.match(sql, /create or replace function public\.price_reference_best/);
  assert.match(sql, /create or replace function public\.price_reference_prior/);
  assert.equal([...sql.matchAll(/variant not like 'tcgapi-%'/g)].length >= 3, true);
  assert.match(sql, /when '' then 13\s+else 12/);
  assert.match(sql, /revoke all on function public\.price_reference_best\(text\[\]\) from public, anon, authenticated;\s*grant execute on function public\.price_reference_best\(text\[\]\) to service_role;/);
  assert.match(sql, /revoke all on function public\.price_reference_prior\(text\[\], integer\) from public, anon, authenticated;\s*grant execute on function public\.price_reference_prior\(text\[\], integer\) to service_role;/);
});

test('寫入端崩塌底價攔截：正常卡暴跌 ≥10 倍至 ≤0.05 被攔截，正常跌價與平價卡放行', () => {
  assert.equal(isCollapsedPrice({ amount: 175 }, 0.02), true);
  assert.equal(isCollapsedPrice({ amount: 0.50 }, 0.05), true);
  assert.equal(isCollapsedPrice({ amount: 0.40 }, 0.05), false, '原本就是低於 0.50 的平價卡不當崩塌');
  assert.equal(isCollapsedPrice({ amount: 10 }, 2.00), false, '正常跌價至 2.00 不攔截');
  assert.equal(isCollapsedPrice(null, 0.02), false);
  assert.deepEqual(snapshotDecision({ amount: 120, snapshot_date: '2026-12-23' }, 0.02, '2026-12-24'), { store: false, reason: 'collapsed' });
  assert.deepEqual(snapshotDecision({ amount: 10, snapshot_date: '2026-12-23' }, 8, '2026-12-24'), { store: true, reason: 'changed' });
});

test('classifyDirtyRows：精準分離假 reverse、真獨立 reverse、崩塌底價、正常平價卡、一般 3 倍跳動與 tcgapi-*', () => {
  const rows = [
    // 1) 12-22 前假 reverse（與同日 normal 同價 €5.00）→ 必刪；12-22 後真 reverse → 保留
    { card_id: 'c-copy', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-18', amount: 5.0 },
    { card_id: 'c-copy', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 5.0 },
    { card_id: 'c-copy', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-22', amount: 14.5 },
    // 2) 12-22 前獨立反閃（si1-1 無同日別版；sv2a-094 大師球不同價）→ 絕對保留
    { card_id: 'si1-1', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 22.0 },
    { card_id: 'sv2a-094', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-18', amount: 2.0 },
    { card_id: 'sv2a-094', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 800.0 },
    // 3) Cardmarket 崩塌底價 €0.02（同線正常 €175）→ 必刪
    { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-18', amount: 175.0 },
    { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-19', amount: 0.02 },
    { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-20', amount: 180.0 },
    // 4) 本來就是 €0.03~€0.05 的平價卡 → 絕對保留
    { card_id: 'cheap-1', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-10', amount: 0.04 },
    { card_id: 'cheap-1', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-15', amount: 0.03 },
    // 5) 無法歸因的一般市場 ≥ 3 倍跳動（€10 → €45）→ 絕對保留，不盲刪
    { card_id: 'volatile-1', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-12-10', amount: 10.0 },
    { card_id: 'volatile-1', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-12-12', amount: 45.0 },
    // 6) tcgapi-* 必刪；tcgcsv-* 保留
    { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 1.5 },
    { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgcsv-normal', currency: 'USD', snapshot_date: '2026-12-22', amount: 2.0 }
  ];

  const { reasons, keptIndependentReverse } = classifyDirtyRows(rows);
  assert.equal(keptIndependentReverse, 2, 'si1-1 與 sv2a-094 兩筆獨立反閃皆保留');
  const deleted = [...reasons.entries()].map(([k, v]) => [k.split('\u0000')[0], k.split('\u0000')[2], k.split('\u0000')[3], v.reason]);
  assert.deepEqual(deleted.sort(), [
    ['base1-4', 'holo', '2026-10-19', 'collapsed_floor'],
    ['c-copy', 'reverse', '2026-12-18', 'copied_reverse'],
    ['jp-1', 'tcgapi-normal', '2026-12-20', 'retired_tcgapi']
  ]);

  const plan = planCleanup({ dbRows: rows, archiveShards: [], today: '2026-12-24' });
  assert.equal(plan.summary.remainingDbJumps3x.totalJumps, 1, 'volatile-1 的正常 4.5x 跳動保留且列於報告');
});

test('端對端本機 SQLite + 封存檔：預設試跑不寫入、強制備份、--apply 清理與還原 100% 一致', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-cleanup-'));
  const dbPath = join(dir, 'test.sqlite');
  const archiveDir = join(dir, 'archive');
  const backupDir = join(dir, 'backup');

  try {
    // 1) 建立含 CHECK 約束的本機 SQLite price_snapshots 表
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE price_snapshots (
        card_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        variant TEXT NOT NULL,
        currency TEXT NOT NULL,
        snapshot_date TEXT NOT NULL,
        amount REAL NOT NULL CHECK (amount > 0),
        observed_at TEXT,
        CHECK ((provider = 'cardmarket' AND currency = 'EUR') OR (provider = 'tcgplayer' AND currency = 'USD')),
        PRIMARY KEY (card_id, provider, variant, snapshot_date)
      );
    `);

    // 驗證 CHECK 約束確實攔截錯誤幣別
    assert.throws(() => {
      db.prepare('INSERT INTO price_snapshots VALUES (?, ?, ?, ?, ?, ?, ?)').run('bad', 'cardmarket', 'normal', 'USD', '2026-12-24', 5, null);
    }, /CHECK constraint failed/);

    const initialDbRows = [
      ['c1', 'cardmarket', 'normal', 'EUR', '2026-12-18', 5.0, '2026-12-18T00:00:00Z'],
      ['c1', 'cardmarket', 'reverse', 'EUR', '2026-12-18', 5.0, '2026-12-18T00:00:00Z'], // copied_reverse
      ['si1-1', 'cardmarket', 'reverse', 'EUR', '2026-12-18', 22.0, '2026-12-18T00:00:00Z'], // independent reverse (KEEP)
      ['jp-only-api', 'tcgplayer', 'tcgapi-normal', 'USD', '2026-12-20', 1.2, '2026-12-20T00:00:00Z'], // retired_tcgapi (becomes unpriced)
      ['base1-4', 'cardmarket', 'holo', 'EUR', '2026-12-22', 180.0, '2026-12-22T00:00:00Z']
    ];
    const ins = db.prepare('INSERT INTO price_snapshots VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const r of initialDbRows) ins.run(...r);
    db.close();

    // 2) 建立本機封存分片（含 base1-4 在 10 月的 €0.02 崩塌列，靠 DB 的 €180 跨月聯合判定）
    const sNum = shardOf('base1-4');
    const pad = String(sNum).padStart(2, '0');
    const shardRel = `v1/2026-10/${pad}.json.gz`;
    const archiveRows = [
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-18', amount: 175.0 },
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-19', amount: 0.02 }
    ];
    const enc = await encodeShard('2026-10', sNum, archiveRows);
    await mkdir(join(archiveDir, 'v1/2026-10'), { recursive: true });
    await writeFile(join(archiveDir, shardRel), enc.gz);
    const manifestBytes = Buffer.from(JSON.stringify({ v: ARCHIVE_FORMAT_VERSION, months: { '2026-10': { [pad]: { n: 2, d: shortDigest(enc.digest) } } } }));
    await writeFile(join(archiveDir, 'v1/manifest.json'), manifestBytes);
    const origShardHash = sha256(enc.gz);
    const origManifestHash = sha256(manifestBytes);

    // 3) --apply 無 --backup-dir 必須拒絕
    await assert.rejects(() => runCleanup({ sqlite: dbPath, archiveDir, apply: true, backupDir: '', today: '2026-12-24' }), /--backup-dir/);

    // 4) 預設試跑（dry-run）：算出正確統計，但不改 DB 與封存檔
    const dry = await runCleanup({ sqlite: dbPath, archiveDir, apply: false, backupDir: '', today: '2026-12-24' });
    assert.equal(dry.mode, 'dry-run');
    assert.equal(dry.summary.dbDeleteRows, 2);
    assert.equal(dry.summary.archiveDeleteRows, 1);
    assert.equal(dry.summary.becomeUnpricedCount, 1);
    assert.equal(dry.applied.dbDeleted, 0);
    assert.equal(sha256(await readFile(join(archiveDir, shardRel))), origShardHash, 'dry-run 不可改封存檔');

    // 5) 實際清理（--apply + --backup-dir）
    const applied = await runCleanup({ sqlite: dbPath, archiveDir, apply: true, backupDir, today: '2026-12-24' });
    assert.equal(applied.mode, 'apply');
    assert.equal(applied.applied.dbDeleted, 2);
    assert.equal(applied.applied.archiveUpdated, 1);
    await verifyBackupBundle(backupDir);

    const dbAfterClean = new DatabaseSync(dbPath);
    const remaining = dbAfterClean.prepare('SELECT card_id, variant, snapshot_date, amount FROM price_snapshots ORDER BY card_id, variant, snapshot_date').all();
    dbAfterClean.close();
    assert.equal(remaining.length, 3, '保留 c1/normal、si1-1/reverse、base1-4/holo');
    assert.ok(remaining.some(r => r.card_id === 'si1-1' && r.variant === 'reverse'));
    const cleanedShard = await decodeShard(await readFile(join(archiveDir, shardRel)), { month: '2026-10', shard: sNum });
    assert.deepEqual(cleanedShard.rows.map(r => r.amount), [175], '封存檔 €0.02 崩塌列已清除');

    // 6) 還原試跑 + 實際還原，驗證 DB 列與封存檔 SHA-256 100% 回到清理前
    const restoreDry = await runRestore({ sqlite: dbPath, archiveDir, backupDir, apply: false });
    assert.equal(restoreDry.dbRowsToRestore, 2);
    assert.equal(restoreDry.archiveShardsToRestore, 1);

    const restored = await runRestore({ sqlite: dbPath, archiveDir, backupDir, apply: true });
    assert.equal(restored.restored.dbRows, 2);
    assert.equal(restored.restored.archiveShards, 1);
    assert.equal(restored.restored.manifestRestored, true);

    const dbAfterRestore = new DatabaseSync(dbPath);
    const restoredRows = dbAfterRestore.prepare('SELECT card_id, provider, variant, currency, snapshot_date, amount, observed_at FROM price_snapshots ORDER BY card_id, provider, variant, snapshot_date').all();
    dbAfterRestore.close();
    assert.equal(restoredRows.length, initialDbRows.length, 'DB 筆數 100% 還原');
    assert.equal(sha256(await readFile(join(archiveDir, shardRel))), origShardHash, '封存分片原檔 SHA-256 100% 還原');
    assert.equal(sha256(await readFile(join(archiveDir, 'v1/manifest.json'))), origManifestHash, 'manifest.json SHA-256 100% 還原');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
