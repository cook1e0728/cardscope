import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { isCollapsedPrice, snapshotDecision } from '../providers/price-snapshot.mjs';
import {
  MAX_MGMT_REQUEST_BYTES,
  RESTORE_BATCH_SIZE,
  buildDeleteTransactionSql,
  buildRestorePlan,
  classifyDirtyRows,
  mgmtRequestBodyBytes,
  planCleanup,
  verifyBackupBundle
} from '../providers/price-cleanup.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import {
  ARCHIVE_FORMAT_VERSION,
  createArchiveReader,
  decodeShard,
  encodeShard,
  rowKey,
  shardOf,
  shortDigest,
  storeRowsInArchive
} from '../providers/price-archive.mjs';
import { runCleanup } from '../scripts/cleanup-price-dirty-data.mjs';
import { runRestore } from '../scripts/restore-price-dirty-data.mjs';

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const pad = s => String(s).padStart(2, '0');

function createFakeStorage(initialFiles = new Map(), hooks = {}) {
  const files = new Map(initialFiles);
  return {
    files,
    prefix: 'v1',
    manifestPath: 'v1/manifest.json',
    shardPath: (month, shard) => `v1/${month}/${pad(shard)}.json.gz`,
    async ensureBucket() { return { created: false }; },
    async get(path) {
      if (hooks.onGet) await hooks.onGet(path, files);
      const val = files.get(path);
      return val ? Buffer.from(val) : null;
    },
    async put(path, bytes, contentType) {
      if (hooks.onPut) await hooks.onPut(path, bytes, files, contentType);
      files.set(path, Buffer.from(bytes));
    }
  };
}

async function createTestPg({ applyMigration = true } = {}) {
  const pg = new PGlite();
  await pg.exec(`
    CREATE ROLE service_role;
    CREATE ROLE anon;
    CREATE ROLE authenticated;

    CREATE TABLE public.price_snapshots (
      card_id text NOT NULL,
      provider text NOT NULL CHECK (provider IN ('tcgplayer', 'cardmarket')),
      variant text NOT NULL DEFAULT '',
      currency text NOT NULL CHECK (currency IN ('EUR', 'USD')),
      snapshot_date date NOT NULL,
      amount numeric(12, 2) NOT NULL CHECK (amount > 0),
      observed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (card_id, provider, variant, snapshot_date)
    );

    CREATE TABLE public.catalog_sync_runs (
      id bigserial PRIMARY KEY,
      provider text NOT NULL,
      scope text NOT NULL DEFAULT '',
      status text NOT NULL,
      rows_seen integer DEFAULT 0,
      rows_written integer DEFAULT 0,
      cursor text,
      error text,
      metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
      started_at timestamptz NOT NULL DEFAULT now(),
      finished_at timestamptz
    );

    CREATE FUNCTION public.price_products_shared(p_ids text[] DEFAULT NULL)
    RETURNS SETOF text LANGUAGE sql STABLE AS $$ SELECT NULL::text WHERE false $$;
  `);

  if (applyMigration) {
    const migSql = await readFile(new URL('../supabase/migrations/20261224160000_price_isolation_constraints.sql', import.meta.url), 'utf8');
    await pg.exec(migSql);
  }

  await pg.exec(`
    CREATE MATERIALIZED VIEW public.price_reference_mat AS
      SELECT b.card_id, b.currency, b.amount FROM public.price_reference_best(NULL) b;
    CREATE UNIQUE INDEX price_reference_mat_card_id_idx ON public.price_reference_mat (card_id);
  `);

  return pg;
}

async function seedSnapshots(pg, rows) {
  for (const r of rows) {
    await pg.query(
      `INSERT INTO public.price_snapshots (card_id, provider, variant, currency, snapshot_date, amount, observed_at, created_at)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7::timestamptz, $8::timestamptz)`,
      [
        r.card_id,
        r.provider,
        r.variant ?? '',
        r.currency,
        r.snapshot_date,
        r.amount,
        r.observed_at ?? null,
        r.created_at ?? '2026-12-10T01:23:45.678Z'
      ]
    );
  }
  await pg.exec('REFRESH MATERIALIZED VIEW CONCURRENTLY public.price_reference_mat;');
}

// =========================================================================
// 基礎與靜態檢核（migration、background-jobs.yml、崩塌攔截與弱證據保留）
// =========================================================================
test('migration 20261224160000（必修 1 + 額外）：lock_timeout、NOT VALID 再 VALIDATE 幣別約束、移除 tcgapi 約束以允許還原', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261224160000_price_isolation_constraints.sql', import.meta.url), 'utf8');
  assert.match(sql, /set lock_timeout = '3s'/);
  assert.match(sql, /reset lock_timeout/);
  assert.match(sql, /price_snapshots_provider_currency_check/);
  assert.match(sql, /check \(\(provider = 'cardmarket' and currency = 'EUR'\) or \(provider = 'tcgplayer' and currency = 'USD'\)\)\s+not valid/i);
  assert.match(sql, /alter table public\.price_snapshots\s+validate constraint price_snapshots_provider_currency_check/i);
  assert.doesNotMatch(sql, /add constraint price_snapshots_no_retired_tcgapi_check/i, 'tcgapi 約束不可放進本 PR，以免擋住還原');
  assert.match(sql, /create or replace function public\.price_reference_best/);
  assert.match(sql, /create or replace function public\.price_reference_prior/);
  assert.match(sql, /when '' then 13\s+else 12/);

  // 同時確認 background-jobs.yml 已拿掉手動選 tcgapi-pricing
  const wf = await readFile(new URL('../.github/workflows/background-jobs.yml', import.meta.url), 'utf8');
  const optLine = wf.match(/options:\s*\[[^\]]+\]/)?.[0] || '';
  assert.ok(optLine, 'find workflow_dispatch options');
  assert.doesNotMatch(optLine, /tcgapi-pricing/, 'background-jobs.yml 不可再提供手動選 tcgapi-pricing');

  // 真 Postgres（PGlite）驗證幣別約束生效，且 tcgapi-* 可正常寫入／還原
  const pg = await createTestPg({ applyMigration: true });
  try {
    await assert.rejects(
      () => pg.query(`INSERT INTO public.price_snapshots (card_id, provider, variant, currency, snapshot_date, amount) VALUES ('bad', 'cardmarket', 'normal', 'USD', '2026-12-24', 5.00)`),
      /price_snapshots_provider_currency_check/
    );
    await pg.query(`INSERT INTO public.price_snapshots (card_id, provider, variant, currency, snapshot_date, amount) VALUES ('jp-1', 'tcgplayer', 'tcgapi-normal', 'USD', '2026-12-20', 1.50)`);
    const best = await pg.query(`SELECT * FROM public.price_reference_best(ARRAY['jp-1'])`);
    assert.equal(best.rows.length, 0, 'price_reference_best 仍於讀取端排除 tcgapi-*');
  } finally {
    await pg.close();
  }
});

test('寫入端崩塌底價攔截與 classifyDirtyRows：保留弱證據低價卡（mc-271、mc-181、sv-p-267、neo3-50、neo4-67）與獨立反閃', () => {
  assert.equal(isCollapsedPrice({ amount: 175 }, 0.02), true);
  assert.equal(isCollapsedPrice({ amount: 0.40 }, 0.05), false);
  assert.deepEqual(snapshotDecision({ amount: 120, snapshot_date: '2026-12-23' }, 0.02, '2026-12-24'), { store: false, reason: 'collapsed' });

  const rows = [
    // 1) 假 reverse vs 獨立 reverse
    { card_id: 'c-copy', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-18', amount: 5.0 },
    { card_id: 'c-copy', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 5.0 },
    { card_id: 'si1-1', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 22.0 },
    { card_id: 'sv2a-094', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-18', amount: 2.0 },
    { card_id: 'sv2a-094', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 800.0 },
    // 2) 明確高價崩塌底價（€175 → €0.02、€0.92 → €0.02）→ 刪除
    { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-18', amount: 175.0 },
    { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-19', amount: 0.02 },
    { card_id: 'ex6-78', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-22', amount: 1.16 },
    { card_id: 'ex6-78', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-28', amount: 0.02 },
    { card_id: 'ex6-78', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-11-21', amount: 0.93 },
    // 3) 審查指出的 3 筆 DB 弱證據低價列 + 封存檔 2 筆弱證據低價列 → 全部保留並進 skippedWeakCollapsed
    { card_id: 'pokemon-tcgdex-ja-mc-271', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-22', amount: 0.50 },
    { card_id: 'pokemon-tcgdex-ja-mc-271', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-23', amount: 0.05 },
    { card_id: 'pokemon-tcgdex-ja-mc-181', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-11-06', amount: 0.50 },
    { card_id: 'pokemon-tcgdex-ja-mc-181', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-11-13', amount: 0.02 },
    { card_id: 'pokemon-official-ja-sv-p-267', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-15', amount: 0.62 },
    { card_id: 'pokemon-official-ja-sv-p-267', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-17', amount: 0.02 },
    { card_id: 'pokemon-pokemontcg-neo3-50', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-22', amount: 0.51 },
    { card_id: 'pokemon-pokemontcg-neo3-50', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-28', amount: 0.02 },
    { card_id: 'pokemon-pokemontcg-neo3-50', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-11-02', amount: 0.51 },
    { card_id: 'pokemon-pokemontcg-neo4-67', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-22', amount: 0.65 },
    { card_id: 'pokemon-pokemontcg-neo4-67', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-28', amount: 0.02 },
    { card_id: 'pokemon-pokemontcg-neo4-67', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-11-01', amount: 0.66 },
    // 4) tcgapi-* 必刪，tcgcsv-* 保留
    { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 1.5 },
    { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgcsv-normal', currency: 'USD', snapshot_date: '2026-12-22', amount: 2.0 }
  ];

  const { reasons, keptIndependentReverse, skippedWeakCollapsed } = classifyDirtyRows(rows);
  assert.equal(keptIndependentReverse, 2);
  const deletedCards = [...reasons.keys()].map(k => k.split('\u0000')[0]).sort();
  assert.deepEqual(deletedCards, ['base1-4', 'c-copy', 'ex6-78', 'jp-1']);
  assert.deepEqual(
    skippedWeakCollapsed.map(x => x.card_id).sort(),
    [
      'pokemon-official-ja-sv-p-267',
      'pokemon-pokemontcg-neo3-50',
      'pokemon-pokemontcg-neo4-67',
      'pokemon-tcgdex-ja-mc-181',
      'pokemon-tcgdex-ja-mc-271'
    ],
    '5 筆弱證據低價列全部保留並列出清單'
  );
});

// =========================================================================
// 必修 1 + 4 + 備份 created_at + 還原重整 mat + 缺封存憑證報錯（PGlite + 假 Storage）
// =========================================================================
test('PGlite 端對端（必修 1、4）：套 migration 後清理 → 隔一晚夜間封存新增同月與跨月列 → 還原 100% 保留 created_at 與夜間新列並重整 mat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-pglite-e2e-'));
  const pg = await createTestPg({ applyMigration: true });
  const storage = createFakeStorage();

  try {
    const initialDb = [
      { card_id: 'c1', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-18', amount: 5.0, observed_at: '2026-12-18T00:00:00Z', created_at: '2026-12-18T02:11:22.000Z' },
      { card_id: 'c1', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 5.0, observed_at: '2026-12-18T00:00:00Z', created_at: '2026-12-18T02:11:23.000Z' },
      { card_id: 'si1-1', provider: 'cardmarket', variant: 'reverse', currency: 'EUR', snapshot_date: '2026-12-18', amount: 22.0, observed_at: '2026-12-18T00:00:00Z', created_at: '2026-12-18T03:00:00.000Z' },
      { card_id: 'jp-api-1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 1.2, observed_at: '2026-12-20T00:00:00Z', created_at: '2026-12-20T04:05:06.000Z' },
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-12-22', amount: 180.0, observed_at: '2026-12-22T00:00:00Z', created_at: '2026-12-22T05:00:00.000Z' }
    ];
    await seedSnapshots(pg, initialDb);

    // 封存檔（2026-10）：base1-4 正常 €175 + 崩塌 €0.02 + jp-api-1 tcgapi
    await storeRowsInArchive(storage, [
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-18', amount: 175.0 },
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-19', amount: 0.02 },
      { card_id: 'jp-api-1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-10-10', amount: 1.1 }
    ]);

    // 1) 試跑取得核准筆數
    const dry = await runCleanup({ pg, storage, apply: false, today: '2026-12-24' });
    const expectedCounts = { db: dry.summary.dbByReason, archive: dry.summary.archiveByReason };
    assert.deepEqual(expectedCounts, {
      db: { copied_reverse: 1, collapsed_floor: 0, retired_tcgapi: 1 },
      archive: { copied_reverse: 0, collapsed_floor: 1, retired_tcgapi: 1 }
    });

    // 2) 使用 --backup-root 自動建時間戳資料夾執行清理
    const applied = await runCleanup({ pg, storage, backupRoot: dir, expectedCounts, apply: true, today: '2026-12-24' });
    assert.equal(applied.applied.dbDeleted, 2);
    assert.equal(applied.applied.matRefreshed, true);
    assert.ok(applied.backupDir && applied.backupDir.startsWith(dir));
    await verifyBackupBundle(applied.backupDir);

    // 驗證清理後 DB 剩 3 筆，封存檔只剩 base1-4 €175
    const afterCleanDb = await pg.query('SELECT card_id, variant, amount::float8 AS amount FROM public.price_snapshots ORDER BY card_id, variant');
    assert.equal(afterCleanDb.rows.length, 3);
    const reader1 = createArchiveReader({ storage });
    assert.deepEqual((await reader1.rowsFor(['base1-4', 'jp-api-1'])).map(r => [r.card_id, r.amount]), [['base1-4', 175]]);

    // 3) 模擬隔一晚夜間封存新增：同一分片新日期（2026-10-20）＋ 跨新月份（2026-11-01）
    await storeRowsInArchive(storage, [
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-10-20', amount: 179.0 },
      { card_id: 'base1-4', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-11-01', amount: 185.0 }
    ]);

    // 4) 還原拿不到封存憑證時直接報錯，不可默默略過且不可先改 DB
    await assert.rejects(
      () => runRestore({ pg, storage: null, backupDir: applied.backupDir, apply: true }),
      /RESTORE_ARCHIVE_CREDENTIALS_MISSING/
    );
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 3, '缺憑證報錯時不可先改 DB');

    // 5) 正式還原：DB 還原含 tcgapi-*（不被約束擋住）且 created_at 毫秒一致、重整 mat、封存併回並保留隔夜新列與新月份！
    const restored = await runRestore({ pg, storage, backupDir: applied.backupDir, apply: true });
    assert.equal(restored.restored.dbRows, 2);
    assert.equal(restored.restored.matRefreshed, true);
    assert.equal(restored.restored.archiveRowsWritten, 2);
    assert.equal(restored.restored.verifiedArchiveRows, 2);

    const dbAfterRestore = await pg.query(
      `SELECT card_id, provider, variant, currency, snapshot_date::text AS snapshot_date, amount::float8 AS amount, created_at
         FROM public.price_snapshots ORDER BY card_id, provider, variant, snapshot_date`
    );
    assert.equal(dbAfterRestore.rows.length, initialDb.length, 'DB 全數還原');
    const restoredApiRow = dbAfterRestore.rows.find(r => r.card_id === 'jp-api-1');
    assert.equal(new Date(restoredApiRow.created_at).toISOString(), '2026-12-20T04:05:06.000Z', 'created_at 精確還原');
    const restoredRevRow = dbAfterRestore.rows.find(r => r.card_id === 'c1' && r.variant === 'reverse');
    assert.equal(new Date(restoredRevRow.created_at).toISOString(), '2026-12-18T02:11:23.000Z');

    // 確認封存檔同時保有還原的 2 筆舊列＋原本留下的 €175＋隔夜新增的同月與跨月 2 列！
    const reader2 = createArchiveReader({ storage });
    const liveArchive = await reader2.rowsFor(['base1-4', 'jp-api-1']);
    assert.deepEqual(
      liveArchive.map(r => [r.card_id, r.snapshot_date, r.amount]).sort(),
      [
        ['base1-4', '2026-10-18', 175],
        ['base1-4', '2026-10-19', 0.02],
        ['base1-4', '2026-10-20', 179],
        ['base1-4', '2026-11-01', 185],
        ['jp-api-1', '2026-10-10', 1.1]
      ],
      '還原把刪掉的列併回目前分片，且隔夜新增同月與跨月列 100% 保留'
    );
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// 必修 2：同一個備份資料夾重跑必拒絕，絕不覆蓋前次備份
// =========================================================================
test('必修 2：已存在且非空的備份資料夾重跑一律拒絕，--backup-root 每次產生新時間戳資料夾', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-bak-guard-'));
  const fixedBak = join(dir, 'fixed-bak');
  const pg = await createTestPg({ applyMigration: true });
  try {
    await seedSnapshots(pg, [
      { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 1.5 }
    ]);
    const exp = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 1 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 } };
    await runCleanup({ pg, backupDir: fixedBak, expectedCounts: exp, apply: false, skipArchive: true, today: '2026-12-24' });
    const origManifestHash = sha256(await readFile(join(fixedBak, 'backup-manifest.json')));

    // 同一個備份資料夾重跑必須拒絕且不改任何檔案
    await assert.rejects(
      () => runCleanup({ pg, backupDir: fixedBak, expectedCounts: exp, apply: true, skipArchive: true, today: '2026-12-24' }),
      /BACKUP_DIR_NOT_EMPTY/
    );
    assert.equal(sha256(await readFile(join(fixedBak, 'backup-manifest.json'))), origManifestHash, '既有備份不可被蓋掉');

    // --backup-root 連跑兩次建立兩個不重複時間戳目錄
    const r1 = await runCleanup({ pg, backupRoot: dir, apply: false, skipArchive: true, today: '2026-12-24' });
    const r2 = await runCleanup({ pg, backupRoot: dir, apply: false, skipArchive: true, today: '2026-12-24' });
    assert.notEqual(r1.backupDir, r2.backupDir);
    await verifyBackupBundle(r1.backupDir);
    await verifyBackupBundle(r2.backupDir);
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// 必修 3：封存檔換到一半失敗（分片寫完一半失敗／只有 manifest 失敗）後重跑修復並回讀核對
// =========================================================================
test('必修 3：封存檔寫到一半失敗後，重跑（--repair-manifest）比對所有分片並修好 manifest 且回讀核對', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-mid-fail-'));
  const pg = await createTestPg({ applyMigration: true });
  try {
    // 挑兩張確定落在不同 shard 的卡片
    const cA = 'shard-card-a';
    let cB = 'shard-card-b';
    for (let i = 1; shardOf(cB) === shardOf(cA); i++) cB = `shard-card-b-${i}`;

    let failOnPutCall = 0;
    let putCalls = 0;
    const storage = createFakeStorage(new Map(), {
      onPut(path) {
        if (failOnPutCall > 0) {
          putCalls++;
          if (putCalls === failOnPutCall) throw new Error(`SIMULATED_PUT_FAILURE: ${path}`);
        }
      }
    });

    await storeRowsInArchive(storage, [
      { card_id: cA, provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-10-10', amount: 1.5 },
      { card_id: cA, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 3.0 },
      { card_id: cB, provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-10-10', amount: 2.5 },
      { card_id: cB, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 4.0 }
    ]);

    // 情境 A：寫完第 1 片後，寫第 2 片時失敗
    failOnPutCall = 2;
    putCalls = 0;
    const expInitial = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 2 } };
    await assert.rejects(
      () => runCleanup({ pg, storage, backupRoot: dir, expectedCounts: expInitial, apply: true, today: '2026-12-24' }),
      /SIMULATED_PUT_FAILURE/
    );
    // 此時第 1 片已換成乾淨版但 manifest 仍是舊的 → 讀取端會報 ARCHIVE_STALE
    await assert.rejects(() => createArchiveReader({ storage }).rowsFor([cA, cB]), /ARCHIVE_STALE/);

    // 不帶 repairManifest 重跑必須報錯停（必修 5）
    failOnPutCall = 0;
    await assert.rejects(
      () => runCleanup({ pg, storage, backupRoot: dir, expectedCounts: expInitial, apply: true, today: '2026-12-24' }),
      /ARCHIVE_MANIFEST_MISMATCH/
    );

    // 帶 repairManifest 試跑確認剩餘 1 筆，再 --apply 接續修完（順便測試 manifest 寫入失敗情境 B）
    const dryRepair = await runCleanup({ pg, storage, repairManifest: true, apply: false, today: '2026-12-24' });
    assert.equal(dryRepair.manifestDriftsFound, 1);
    assert.equal(dryRepair.summary.archiveByReason.retired_tcgapi, 1);

    // 情境 B：讓第 2 片寫完但最後寫 manifest.json 時失敗！
    failOnPutCall = 2; // 1=第2片, 2=manifest.json
    putCalls = 0;
    const expRemain = { db: dryRepair.summary.dbByReason, archive: dryRepair.summary.archiveByReason };
    await assert.rejects(
      () => runCleanup({ pg, storage, backupRoot: dir, expectedCounts: expRemain, repairManifest: true, apply: true, today: '2026-12-24' }),
      /SIMULATED_PUT_FAILURE.*manifest\.json/
    );
    // 兩片都乾淨了但 manifest 仍壞 → 兩張卡都讀不到
    await assert.rejects(() => createArchiveReader({ storage }).rowsFor([cA]), /ARCHIVE_STALE/);
    await assert.rejects(() => createArchiveReader({ storage }).rowsFor([cB]), /ARCHIVE_STALE/);

    // 再次帶 repairManifest 重跑（此時待刪數為 0，但 manifest 有 2 片 drift）→ 修好 manifest 並回讀核對！
    failOnPutCall = 0;
    const expZero = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 } };
    const repaired = await runCleanup({ pg, storage, backupRoot: dir, expectedCounts: expZero, repairManifest: true, apply: true, today: '2026-12-24' });
    assert.equal(repaired.manifestDriftsFound, 2);
    assert.equal(repaired.manifestDriftPaths.length, 2, '明確列出不符的分片路徑');
    assert.ok(repaired.manifestDriftPaths.every(p => p.startsWith('v1/2026-10/')));
    assert.equal(repaired.applied.manifestRepaired, 2);

    // 修復後讀取端兩張卡都能 100% 正常讀回且只剩乾淨列！
    const live = await createArchiveReader({ storage }).rowsFor([cA, cB]);
    assert.deepEqual(
      live.map(r => [r.card_id, r.amount]).sort(),
      [[cA, 3], [cB, 4]]
    );
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// 必修 4：清理途中有新夜間封存寫入立刻停止；背景工作執行中拒絕清理與還原
// =========================================================================
test('必修 4：清理途中有夜間封存寫入同一分片立刻停止不覆蓋；背景工作 running 拒絕清理與還原', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-concurrent-'));
  const pg = await createTestPg({ applyMigration: true });
  try {
    const cardId = 'concurrent-card-1';
    const shardPath = `v1/2026-10/${pad(shardOf(cardId))}.json.gz`;
    let armed = false;
    let shardGets = 0;
    const storage = createFakeStorage(new Map(), {
      async onGet(path, files) {
        if (armed && path === shardPath) {
          shardGets++;
          // 第 1 次是開頭載入；第 2 次是寫前重讀檢查 → 模擬夜間封存剛插入新列！
          if (shardGets === 2) {
            const cur = await decodeShard(files.get(path), { month: '2026-10', shard: shardOf(cardId) });
            const withNightly = await encodeShard('2026-10', shardOf(cardId), [
              ...cur.rows,
              { card_id: cardId, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-15', amount: 9.9 }
            ]);
            files.set(path, withNightly.gz);
          }
        }
      }
    });

    await storeRowsInArchive(storage, [
      { card_id: cardId, provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-10-10', amount: 1.5 },
      { card_id: cardId, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 8.0 }
    ]);
    armed = true;
    shardGets = 0; // 重設，只算清理期間的讀取

    const exp = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 1 } };
    await assert.rejects(
      () => runCleanup({ pg, storage, backupRoot: dir, expectedCounts: exp, apply: true, today: '2026-12-24' }),
      /ARCHIVE_CONCURRENT_WRITE/
    );
    // 確認夜間新列 €9.90 毫髮無傷！
    const intact = await decodeShard(storage.files.get(shardPath), { month: '2026-10', shard: shardOf(cardId) });
    assert.ok(intact.rows.some(r => r.snapshot_date === '2026-10-15' && r.amount === 9.9), '夜間新封存列絕不可被覆蓋');

    // 測試背景工作偵測：先插一筆 20 天前的舊殭屍 running（不可誤擋）
    await pg.query(
      `INSERT INTO public.catalog_sync_runs (provider, scope, status, started_at)
       VALUES ('price-snapshot', 'old-zombie', 'running', now() - interval '20 days')`
    );
    const dryOk = await runCleanup({ pg, skipArchive: true, apply: false, today: '2026-12-24' });
    assert.equal(dryOk.mode, 'dry-run', '超過 6 小時的舊殭屍 running 不應誤擋');

    // 再逐一測試活躍中的 price-snapshot、price-archive、tcgcsv-pricing 都會被拒絕！
    const validBak = join(dir, 'bak-for-restore-check');
    await runCleanup({ pg, backupDir: validBak, skipArchive: true, apply: false, today: '2026-12-24' });
    for (const provider of ['price-snapshot', 'price-archive', 'tcgcsv-pricing']) {
      await pg.query(
        `INSERT INTO public.catalog_sync_runs (provider, scope, status, started_at) VALUES ($1, 'active', 'running', now())`,
        [provider]
      );
      await assert.rejects(() => runCleanup({ pg, skipArchive: true, apply: false, today: '2026-12-24' }), /CONFLICTING_JOB_RUNNING/);
      await assert.rejects(() => runRestore({ pg, backupDir: validBak, apply: true }), /CONFLICTING_JOB_RUNNING/);
      await pg.query(`UPDATE public.catalog_sync_runs SET status = 'completed' WHERE provider = $1 AND scope = 'active'`, [provider]);
    }
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// 必修 5：必填預期筆數關卡、單一交易刪除與金額核對回滾、缺分片或 digest 不符就停
// =========================================================================
test('必修 5：缺預期筆數或不符立刻停；DB 單一交易刪除核對筆數與金額失敗即 ROLLBACK；缺分片立刻報錯', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-gates-'));
  const pg = await createTestPg({ applyMigration: true });
  try {
    await seedSnapshots(pg, [
      { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 1.50 },
      { card_id: 'jp-2', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 2.50 }
    ]);

    // 1) --apply 沒提供預期筆數 → 立刻拒
    await assert.rejects(
      () => runCleanup({ pg, backupRoot: dir, skipArchive: true, apply: true, today: '2026-12-24' }),
      /EXPECTED_COUNTS_REQUIRED/
    );

    // 2) 預期筆數不符（預期 1 筆，實際 2 筆）→ 第一筆刪除前就停，DB 0 異動
    const wrongExp = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 1 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 } };
    await assert.rejects(
      () => runCleanup({ pg, backupRoot: dir, expectedCounts: wrongExp, skipArchive: true, apply: true, today: '2026-12-24' }),
      /EXPECTED_COUNTS_MISMATCH/
    );
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 2, '筆數不符時 0 筆被刪');

    // 3) 單一交易刪除核對：若 SQL 預期刪 2 筆（總額 4.00）但其中 1 筆金額不符或不存在 → 整批 ROLLBACK，連存在的那 1 筆也不得被刪！
    const badTxSql = buildDeleteTransactionSql([
      { card_id: 'jp-1', provider: 'tcgplayer', variant: 'tcgapi-normal', snapshot_date: '2026-12-20', amount: 1.50 },
      { card_id: 'jp-missing', provider: 'tcgplayer', variant: 'tcgapi-normal', snapshot_date: '2026-12-20', amount: 2.50 }
    ]);
    await assert.rejects(() => pg.exec(badTxSql), /DB_DELETE_VERIFY_MISMATCH/);
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 2, '單一交易核對不符必全數 ROLLBACK');

    // 4) manifest 有列但 bucket 缺分片 → 立刻拋 ARCHIVE_SHARD_MISSING，絕不默默跳過
    const missingStorage = createFakeStorage(new Map([
      ['v1/manifest.json', Buffer.from(JSON.stringify({ v: ARCHIVE_FORMAT_VERSION, months: { '2026-10': { '00': { n: 5, d: 'deadbeef1234' } } } }))]
    ]));
    await assert.rejects(
      () => runCleanup({ pg, storage: missingStorage, apply: false, today: '2026-12-24' }),
      /ARCHIVE_SHARD_MISSING/
    );
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// 複審 r2 必修：3 萬筆以上請求大小 ≤ 2 MB（單一交易刪除、2,000 筆分批冪等還原、總核對、超限在備份前停）
// =========================================================================
test('複審 r2 必修：32,000 筆（6,400 卡 × 5 日）單一交易刪除與 2,000 筆分批還原請求皆 ≤ 2 MB，且重送冪等、超限在備份前即停', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-32k-size-'));
  const pg = await createTestPg({ applyMigration: true });
  try {
    // 1) 產生 32,000 筆模擬正式結構（6,400 張日版寶可夢 × 5 個快照日）
    const rows32k = [];
    const dates = ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
    for (let i = 0; i < 6400; i++) {
      const cardId = `pokemon-official-ja-sv${String(i % 12).padStart(2, '0')}-${String(i).padStart(4, '0')}`;
      for (let d = 0; d < dates.length; d++) {
        rows32k.push({
          card_id: cardId,
          provider: 'tcgplayer',
          variant: 'tcgapi-normal',
          currency: 'USD',
          snapshot_date: dates[d],
          amount: 1.25 + (d * 0.1),
          observed_at: `${dates[d]}T00:00:00.000Z`,
          created_at: `${dates[d]}T04:05:06.123Z`
        });
      }
    }
    assert.equal(rows32k.length, 32000);

    // 檢查刪除 SQL（單一交易、同卡同版本分組壓縮）大小遠低於 2 MB
    const delSql = buildDeleteTransactionSql(rows32k);
    const delBytes = mgmtRequestBodyBytes(delSql);
    assert.ok(delBytes < MAX_MGMT_REQUEST_BYTES, `32,000 筆單一交易刪除請求應 ≤ 2 MB，實測 ${delBytes} bytes`);

    // 檢查還原計畫（每批 2,000 筆共 16 批 + 最後總核對請求）每支請求均 ≤ 2 MB
    const restorePlan = buildRestorePlan(rows32k, { batchSize: RESTORE_BATCH_SIZE });
    assert.equal(restorePlan.batches.length, 16);
    assert.ok(restorePlan.maxBatchBytes < MAX_MGMT_REQUEST_BYTES, `每批還原請求應 ≤ 2 MB，實測最大 ${restorePlan.maxBatchBytes} bytes`);
    assert.ok(restorePlan.verifyBytes < MAX_MGMT_REQUEST_BYTES, `總核對請求應 ≤ 2 MB，實測 ${restorePlan.verifyBytes} bytes`);
    for (const b of restorePlan.batches) {
      assert.ok(b.bytes <= MAX_MGMT_REQUEST_BYTES, `batch #${b.index} 超過 2 MB: ${b.bytes}`);
    }

    // 2) 真 Postgres（PGlite）驗證 4,500 筆分批還原（3 批：2000+2000+500）、重送第 1 批冪等不重複、總核對通過
    const rows4500 = rows32k.slice(0, 4500);
    const seedPlan = buildRestorePlan(rows4500, { batchSize: RESTORE_BATCH_SIZE });
    for (const b of seedPlan.batches) await pg.exec(b.sql);
    await pg.exec('REFRESH MATERIALIZED VIEW CONCURRENTLY public.price_reference_mat;');
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 4500);

    const expectedCounts = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 4500 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 } };
    // 若請求超過 maxRequestBytes，必須在建立備份資料夾之前就停止！
    const blockedBakDir = join(dir, 'must-not-be-created');
    await assert.rejects(
      () => runCleanup({ pg, backupDir: blockedBakDir, expectedCounts, maxRequestBytes: 1024, skipArchive: true, apply: true, today: '2026-12-24' }),
      /MGMT_REQUEST_TOO_LARGE/
    );
    await assert.rejects(() => stat(blockedBakDir), /ENOENT/, '請求超限時必須在建立備份前停止，不可建出備份資料夾');

    // 正常清理（單一交易刪完 4,500 筆）
    const bakDir = join(dir, 'bak-4500');
    const cleaned = await runCleanup({ pg, backupDir: bakDir, expectedCounts, skipArchive: true, apply: true, today: '2026-12-24' });
    assert.equal(cleaned.applied.dbDeleted, 4500);
    assert.ok(cleaned.requestSizes.dbDeleteBytes > 0 && cleaned.requestSizes.dbDeleteBytes <= MAX_MGMT_REQUEST_BYTES);
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 0);

    // 還原超限檢查（在送出第 1 批前就停，DB 仍為 0）
    await assert.rejects(
      () => runRestore({ pg, backupDir: bakDir, maxRequestBytes: 1024, apply: true }),
      /MGMT_REQUEST_TOO_LARGE/
    );
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 0);

    // 正常分批還原（3 批：2000 + 2000 + 500 + 總核對）
    const restored = await runRestore({ pg, backupDir: bakDir, apply: true });
    assert.equal(restored.restored.dbBatches, 3);
    assert.equal(restored.restored.dbRows, 4500);
    assert.equal(restored.restored.totalVerified, true);
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 4500);

    // 驗證重送第 1 批完全冪等（不報錯、不重複）
    await pg.exec(seedPlan.batches[0].sql);
    await pg.exec(seedPlan.verifySql);
    assert.equal((await pg.query('SELECT count(*)::int AS c FROM public.price_snapshots')).rows[0].c, 4500);
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

// =========================================================================
// 複審 r2 一起修：--repair-manifest 搭配第一份備份防遺失資料 + 4 處篩選排除 tcgcsv-pricing
// =========================================================================
test('複審 r2 一起修：--repair-manifest 比對第一份備份，少了不該少的資料就停，保留完整資料才允許修復', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-repair-ref-'));
  const pg = await createTestPg({ applyMigration: true });
  try {
    const c1 = 'repair-keep-1';
    const sNum = shardOf(c1);
    const shardPath = `v1/2026-10/${pad(sNum)}.json.gz`;
    // 找另一張落在同一分片的卡，模擬同分片多筆不該刪的資料
    let c2 = 'repair-keep-2';
    for (let i = 1; shardOf(c2) !== sNum; i++) c2 = `repair-keep-2-${i}`;

    const storage = createFakeStorage();
    await storeRowsInArchive(storage, [
      { card_id: c1, provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-10-10', amount: 1.5 },
      { card_id: c1, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 3.0 },
      { card_id: c2, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 9.0 }
    ]);

    // 先產生第一份備份（dry-run 含完整原分片與 archive-deleted-rows.json）
    const firstBak = join(dir, 'first-backup');
    await runCleanup({ pg, storage, backupDir: firstBak, apply: false, today: '2026-12-24' });

    // 惡意／異常情況：該分片被改壞成只剩 c1 的 €3.00（少了不該刪的 c2 €9.00），manifest 仍指舊版
    const truncated = await encodeShard('2026-10', sNum, [
      { card_id: c1, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 3.0 }
    ]);
    storage.files.set(shardPath, truncated.gz);

    // 搭配 --reference-backup 重跑：必拋 REPAIR_MANIFEST_DATA_LOSS 停止！
    await assert.rejects(
      () => runCleanup({ pg, storage, repairManifest: true, referenceBackupDir: firstBak, apply: false, today: '2026-12-24' }),
      /REPAIR_MANIFEST_DATA_LOSS/
    );

    // 正確中途失敗（c1 的 tcgapi 已清，但 c1 €3.00 與 c2 €9.00 都完整保留）：搭配 --reference-backup 允許修復且列出分片名稱
    const validCleaned = await encodeShard('2026-10', sNum, [
      { card_id: c1, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 3.0 },
      { card_id: c2, provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-10-10', amount: 9.0 }
    ]);
    storage.files.set(shardPath, validCleaned.gz);

    const expZero = { db: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 }, archive: { copied_reverse: 0, collapsed_floor: 0, retired_tcgapi: 0 } };
    const ok = await runCleanup({ pg, storage, backupRoot: dir, expectedCounts: expZero, repairManifest: true, referenceBackupDir: firstBak, apply: true, today: '2026-12-24' });
    assert.deepEqual(ok.manifestDriftPaths, [shardPath]);
    assert.equal(ok.applied.manifestRepaired, 1);
  } finally {
    await pg.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('複審 r2 一起修：price-archive、read-api、server 的 catalog_sync_runs 篩選全面排除 tcgcsv-pricing', async () => {
  const [pa, ra, srv] = await Promise.all([
    readFile(new URL('../providers/price-archive.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../providers/read-api.mjs', import.meta.url), 'utf8'),
    readFile(new URL('../server.mjs', import.meta.url), 'utf8')
  ]);
  assert.match(pa, /not\.in\.\(price-snapshot,price-archive,tcgcsv-pricing\)/);
  assert.match(ra, /not\.in\.\(price-snapshot,price-archive,tcgcsv-pricing\)/);
  assert.equal([...srv.matchAll(/not\.in\.\(price-snapshot,price-archive,tcgcsv-pricing\)/g)].length, 2, 'server.mjs 兩處皆須排除 tcgcsv-pricing');
  assert.doesNotMatch(pa, /not\.in\.\(price-snapshot,price-archive\)/);
  assert.doesNotMatch(ra, /not\.in\.\(price-snapshot,price-archive\)/);
  assert.doesNotMatch(srv, /not\.in\.\(price-snapshot,price-archive\)/);

  // 實測 read-api /api/catalog/sync-status 請求 URL 帶出完整排除清單
  const seenUrls = [];
  const fetchFn = async input => {
    seenUrls.push(String(input?.url || input));
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const api = createReadApi({ env: { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_KEY: 'svc' }, fetchFn, edgeCache: null });
  const res = await api.handle('catalog-sync-status', new Request('https://cardseektcg.com/api/catalog/sync-status'), new URL('https://cardseektcg.com/api/catalog/sync-status'), null, { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_KEY: 'svc' });
  assert.equal(res.status, 200);
  assert.ok(seenUrls.some(u => u.includes('provider=not.in.(price-snapshot,price-archive,tcgcsv-pricing)')), `expected tcgcsv-pricing excluded in ${seenUrls.join(', ')}`);
});
