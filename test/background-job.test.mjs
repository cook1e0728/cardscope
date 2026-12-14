import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogSyncStatus, createDb, runCatalogSync, runSnapshotJob, snapshotShouldContinue } from '../scripts/background-job.mjs';

// scripts/background-job.mjs：Render 停用後，原本的計時器工作改由 GitHub Actions 一次跑一輪。
const env = { SUPABASE_URL: 'https://main.example', SUPABASE_SERVICE_KEY: 'k1', SUPABASE2_URL: 'https://ip2.example', SUPABASE2_SERVICE_KEY: 'k2' };

test('createDb: main by default, ip2 only when asked, main-only tables always main', async () => {
  const seen = [];
  const db = createDb(env, async (url, init) => { seen.push([url, init.headers.apikey]); return new Response('[{"ok":1}]'); });
  assert.deepEqual(await db('/tcg_cards?limit=1'), [{ ok: 1 }]);
  await db('/tcg_cards?limit=1', { db: 'ip2' });
  await db('/catalog_sync_runs?limit=1', { db: 'ip2' });
  assert.deepEqual(seen, [
    ['https://main.example/rest/v1/tcg_cards?limit=1', 'k1'],
    ['https://ip2.example/rest/v1/tcg_cards?limit=1', 'k2'],
    ['https://main.example/rest/v1/catalog_sync_runs?limit=1', 'k1']
  ]);
  const failing = createDb(env, async () => new Response('nope', { status: 500 }));
  await assert.rejects(failing('/x'), /SUPABASE_500:nope/);
});

test('runSnapshotJob: a finished day waits; otherwise it resumes the cursor with a deadline', async () => {
  const now = () => Date.parse('2026-11-25T12:00:00Z');
  const completed = async () => [{ id: 1, status: 'completed', started_at: '2026-11-25T06:00:00Z', metadata: {} }];
  assert.equal((await runSnapshotJob({ db: completed, now, run: () => assert.fail('must not run') })).status, 'wait');
  const cut = async () => [{ id: 7, status: 'failed', error: 'TIME_BUDGET', cursor: 'ja:123', started_at: '2026-11-25T06:00:00Z', metadata: {} }];
  let options;
  await runSnapshotJob({ db: cut, now, budgetMinutes: 10, run: async opts => { options = opts; return { status: 'completed' }; } });
  assert.equal(options.cursor, 'ja:123');
  assert.equal(options.resumedFrom, 7);
  assert.equal(options.deadline, now() + 10 * 60000);
});

test('runPriceSnapshot: the deadline is checked between chunks and ends the run as TIME_BUDGET (resumable, not ABORTED)', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../providers/price-snapshot.mjs', import.meta.url), 'utf8');
  assert.match(source, /cursor: resumeCursor = null, resumedFrom = null, deadline = null,/);
  assert.ok(source.includes("if (deadline && now() >= deadline) { stopReason = 'TIME_BUDGET'; break; }"));
  assert.ok(source.indexOf("stopReason = 'TIME_BUDGET'") < source.indexOf('const chunk = page.items.slice(i, i + chunkSize);'), 'checked before a chunk starts, so the cursor stays on a finished chunk');
  assert.equal((await import('../providers/price-snapshot.mjs')).planNextSnapshotRun.length, 1);
});

test('tcgapi images only on Mondays (UTC); other days the whole budget goes to prices', async () => {
  const { tcgapiImagesDue } = await import('../scripts/background-job.mjs');
  assert.equal(tcgapiImagesDue(new Date('2026-11-23T03:00:00Z')), true);
  assert.equal(tcgapiImagesDue(new Date('2026-11-25T03:00:00Z')), false);
});

test('catalogSyncStatus: reports failed when any provider has error, ignoring browseKeys', () => {
  assert.deepEqual(catalogSyncStatus({ pokemon: { written: 10 }, onepiece: { written: 5 } }), { status: 'completed' });
  assert.deepEqual(catalogSyncStatus(null), { status: 'completed' });
  assert.deepEqual(catalogSyncStatus('not-an-object'), { status: 'completed' });
  assert.deepEqual(
    catalogSyncStatus({ pokemon: { written: 10 }, browseKeys: { error: 'timeout' }, browseKeysIp2: { error: 'timeout' } }),
    { status: 'completed' }
  );

  const single = catalogSyncStatus({ pokemon: { written: 10 }, onepiece: { error: 'HTTP_502' } });
  assert.equal(single.status, 'failed');
  assert.match(single.error, /onepiece/);
  assert.match(single.error, /HTTP_502/);

  const long = catalogSyncStatus({
    pokemon: { error: 'a'.repeat(180) },
    onepiece: { error: 'b'.repeat(180) },
    yugioh: { error: 'c'.repeat(180) }
  });
  assert.equal(long.status, 'failed');
  assert.ok(long.error.length <= 300);
});

test('runCatalogSync: attaches status from sync results including null sync and provider errors', async () => {
  const quietLog = { log() {}, warn() {} };
  const makeFakeDb = (coveredProviders = []) => async path => {
    if (path.startsWith('/catalog_sync_runs?select=')) {
      const now = new Date().toISOString();
      return coveredProviders.map(provider => ({ provider, status: 'completed', metadata: { twCards: 1, complete: true }, started_at: now }));
    }
    if (path === '/rpc/browse_keys_stale') return [];
    return null;
  };

  // 無來源需同步時不執行 sync，但仍回傳 completed。
  let syncCalled = false;
  const idle = await runCatalogSync({
    db: makeFakeDb(['pokemontcg', 'onepiece-official-tw', 'ygoprodeck', 'haikyu-official', 'weiss-schwarz-official', 'dbs-fw-official', 'yugioh-neuron']),
    env: {},
    log: quietLog,
    sync: async () => { syncCalled = true; return {}; }
  });
  assert.equal(syncCalled, false);
  assert.equal(idle.sync, null);
  assert.equal(idle.status, 'completed');

  const ok = await runCatalogSync({
    db: makeFakeDb([]),
    env: {},
    log: quietLog,
    sync: async (_db, { providers }) => Object.fromEntries(providers.map(p => [p, { written: 1 }]))
  });
  assert.equal(ok.status, 'completed');
  assert.equal(ok.error, undefined);

  const failed = await runCatalogSync({
    db: makeFakeDb([]),
    env: {},
    log: quietLog,
    sync: async (_db, { providers }) => ({ [providers[0]]: { error: 'SYNC_FAILED' } })
  });
  assert.equal(failed.status, 'failed');
  assert.ok(failed.error.includes(failed.providers[0]));
  assert.match(failed.error, /SYNC_FAILED/);
});

test('price-snapshot chains itself only when the 5-hour budget cut it', async () => {
  assert.equal(snapshotShouldContinue({ status: 'failed', error: 'TIME_BUDGET' }), true);
  for (const result of [{ status: 'completed' }, { status: 'wait' }, { status: 'busy' }, { status: 'paused', error: 'DB_SIZE_BRAKE' }, { status: 'failed', error: 'CONSECUTIVE_FAILURES' }, null]) assert.equal(snapshotShouldContinue(result), false, JSON.stringify(result));
  const { readFile } = await import('node:fs/promises');
  const wf = await readFile(new URL('../.github/workflows/background-jobs.yml', import.meta.url), 'utf8');
  assert.match(wf, /if: steps\.job\.outputs\.continue == 'true'/);
  assert.match(wf, /gh workflow run background-jobs\.yml --ref "\$GITHUB_REF_NAME" -f job=price-snapshot/);
  assert.match(wf, /actions: write/);
});

test('Egress 排程收斂：catalog-sync／price-archive 每日一次，kv-snapshots 全量覆蓋率與 Sitemap 每週兩次', async () => {
  const { readFile } = await import('node:fs/promises');
  const bg = await readFile(new URL('../.github/workflows/background-jobs.yml', import.meta.url), 'utf8');
  const kv = await readFile(new URL('../.github/workflows/kv-snapshots.yml', import.meta.url), 'utf8');
  assert.match(bg, /cron: '23 2 \* \* \*'/);
  assert.match(bg, /cron: '37 15 \* \* \*'/);
  assert.match(kv, /cron: '45 19 \* \* 0,2,3,5,6'/);
  assert.match(kv, /cron: '45 19 \* \* 1,4'/);
});
