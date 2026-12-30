import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { runPriceHealth } from '../providers/price-health.mjs';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const NAME = '20261231050000_browse_index_weekly_reindex';
const UP = read(`migrations/${NAME}.sql`);
const PAUSE = read(`rollback/${NAME}.pause.sql`);
const DOWN = read(`rollback/${NAME}.down.sql`);

// 草稿舊版 status 邏輯：只看最後一筆 log 是否在 8 天內 ok 且無無效索引，不核對本週應跑的排程與 job_run_details。
const OLD_STATUS_SQL = `
  with last as (select l.at, l.ok, l.note from public.browse_index_upkeep_log l where l.at <= $1 order by l.id desc limit 1),
  bad as (select count(*) as n from pg_catalog.pg_index d where d.indrelid = 'public.browse_card_keys_mat'::regclass and not (d.indisvalid and d.indisready))
  select jsonb_build_object(
    'ok', coalesce((select l.ok and l.at > $1 - interval '8 days' from last l), false) and (select n from bad) = 0,
    'at', (select l.at from last l),
    'note', (select l.note from last l),
    'invalidIndexes', (select n from bad)
  ) as v
`;

async function createDb({ withMainMarker = true, rows = 2000 } = {}) {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create role not_pg;
    create schema extensions;
    create schema cron;
    set search_path = public, extensions;
    create table cron.job (
      jobid bigint generated always as identity primary key,
      jobname text unique,
      schedule text,
      command text,
      active boolean default true
    );
    create table cron.job_run_details (
      runid bigint generated always as identity primary key,
      jobid bigint,
      command text,
      status text,
      return_message text,
      start_time timestamptz default clock_timestamp(),
      end_time timestamptz
    );
    set statement_timeout = '120s';
    set cron.timezone = 'GMT';
    -- 仿 pg_cron 1.6.4：同名 cron.schedule 只更新 schedule 與 command，不會重設 active（所以恢復排程必須顯式 alter_job active := true）。
    create function cron.schedule(n text, s text, c text) returns bigint language sql as '
      insert into cron.job (jobname, schedule, command) values (n, s, c)
      on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command
      returning jobid
    ';
    create function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null) returns void language sql as '
      update cron.job j set active = coalesce(alter_job.active, j.active) where j.jobid = job_id
    ';
    create function cron.unschedule(n text) returns boolean language sql as '
      delete from cron.job where jobname = n returning true
    ';
  `);
  const schema = read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, '');
  await pg.exec(schema);
  await pg.exec(`
    delete from cron.job;
    create table public.catalog_sync_runs (id bigint generated always as identity, provider text, scope text, status text, started_at timestamptz);
    insert into public.tcg_games (id, name_en, name_zh, name_ja) values ('pokemon', 'Pokemon', '寶可夢', 'ポケモン'), ('onepiece', 'One Piece', '航海王', 'ワンピース') on conflict do nothing;
  `);
  if (withMainMarker) {
    await pg.exec('create table public.card_other_versions (id int)');
  }
  if (rows > 0) {
    await pg.exec(`
      insert into public.browse_card_keys_mat (game_id, gen, id, gid, not_printed, o_num_a, o_num_d, o_name_a, o_name_d, o_rel_a, o_rel_d, regions, langs, first_raw, raws)
        select 'pokemon', g, 'pokemon-some-long-card-id-' || md5(n::text), null, false, n, n, n, n, n, n, '{JP}', '{ja}', 'C', '{C}'
        from generate_series(1, 3) g, generate_series(1, ${rows}) n
        order by g, md5(n::text);
      delete from public.browse_card_keys_mat where gen < 3;
      insert into public.browse_key_state (game_id, gen, refreshed_at, card_count, refresh_ms) values ('pokemon', 3, now(), ${rows}, 1);
    `);
  }
  return pg;
}

const one = async (pg, sql, args = []) => Object.values((await pg.query(sql, args)).rows[0])[0];
const addRun = (pg, jobname, { status = 'succeeded', startTime, endTime = startTime, message = '' }) =>
  pg.query(
    `insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
     select jobid, $2, $3, $4::timestamptz, $5::timestamptz from cron.job where jobname = $1`,
    [jobname, status, message, startTime, endTime]
  );

test('prepare 寫入失敗紀錄前就出錯、同交易回滾或排程漏跑：先重現舊版誤判正常，再證明新版變紅', async () => {
  const pg = await createDb({ rows: 100 });
  try {
    await pg.exec(UP);
    // 模擬 2026-12-23 安裝，且上週五（UTC 2026-12-24 22:31，台北 12-25 06:31）成功壓完。
    await pg.exec(`
      delete from public.browse_index_upkeep_log;
      insert into public.browse_index_upkeep_log (at, ok, done, note) values
        ('2026-12-23T05:00:00Z', true, true, '已安裝，還沒跑過'),
        ('2026-12-24T22:31:05Z', true, true, '壓完；索引 5.2 MiB');
    `);
    await addRun(pg, 'browse-keys-index-prepare', { startTime: '2026-12-24T22:31:00Z', endTime: '2026-12-24T22:31:01Z' });
    await addRun(pg, 'browse-keys-index-reindex', { startTime: '2026-12-24T22:32:00Z', endTime: '2026-12-24T22:32:03Z' });
    await addRun(pg, 'browse-keys-index-guard', { startTime: '2026-12-24T22:32:04Z', endTime: '2026-12-24T22:32:05Z' });

    // 本週週四排程前（UTC 2026-12-30 22:30:00Z）：上週的成功還在有效週期內，新舊皆為正常。
    const beforeDue = '2026-12-30T22:30:00Z';
    assert.equal((await one(pg, OLD_STATUS_SQL, [beforeDue])).ok, true);
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [beforeDue])).ok, true);

    // 本週週四 price-health 時間（UTC 2026-12-31 00:41:00Z，台北週四 08:41；距離上週成功 6.1 天，仍在 8 天內）。
    const thuHealth = '2026-12-31T00:41:00Z';

    // 情境 A：prepare 在寫入 log 前就拋例外（例如一開始 cron.alter_job 失敗）。
    await pg.exec(`
      create or replace function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null) returns void language plpgsql as $$
      begin raise exception 'simulated cron.alter_job failure before logging'; end $$;
    `);
    await assert.rejects(() => pg.query('select public.browse_index_upkeep_prepare(100000, 0)'), /simulated cron\.alter_job failure before logging/);
    await addRun(pg, 'browse-keys-index-prepare', {
      status: 'failed',
      startTime: '2026-12-30T22:31:00Z',
      endTime: '2026-12-30T22:31:01Z',
      message: 'ERROR: simulated cron.alter_job failure before logging'
    });
    assert.equal(await one(pg, 'select count(*)::int from public.browse_index_upkeep_log'), 2, 'prepare 出錯前未寫入新 log');
    const oldA = await one(pg, OLD_STATUS_SQL, [thuHealth]);
    const newA = await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth]);
    assert.equal(oldA.ok, true, '舊版誤判：沿用 6 天前舊成功而顯示正常');
    assert.equal(newA.ok, false, '新版必須變紅');
    assert.match(newA.note, /browse-keys-index-prepare：failed/);

    // 情境 B：prepare 寫入 ok=false, done=false 後，在同一交易內啟用排程時拋例外導致整筆回滾。
    await pg.exec(`
      delete from cron.job_run_details where start_time >= '2026-12-30T00:00:00Z';
      create or replace function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null) returns void language plpgsql as $$
      begin
        if alter_job.active is true then raise exception 'simulated arm failure causing rollback'; end if;
        update cron.job j set active = coalesce(alter_job.active, j.active) where j.jobid = job_id;
      end $$;
    `);
    await assert.rejects(() => pg.query('select public.browse_index_upkeep_prepare(100000, 0)'), /simulated arm failure causing rollback/);
    assert.equal(await one(pg, 'select count(*)::int from public.browse_index_upkeep_log'), 2, '同交易回滾，log 沒有新列');
    await addRun(pg, 'browse-keys-index-prepare', {
      status: 'failed',
      startTime: '2026-12-30T22:31:00Z',
      endTime: '2026-12-30T22:31:01Z',
      message: 'ERROR: simulated arm failure causing rollback'
    });
    assert.equal((await one(pg, OLD_STATUS_SQL, [thuHealth])).ok, true, '舊版誤判：回滾後仍沿用舊成功');
    const newB = await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth]);
    assert.equal(newB.ok, false, '新版必須變紅');
    assert.match(newB.note, /browse-keys-index-prepare：failed/);

    // 還原 cron.alter_job
    await pg.exec(`
      create or replace function cron.alter_job(job_id bigint, schedule text default null, command text default null, database text default null, username text default null, active boolean default null) returns void language sql as '
        update cron.job j set active = coalesce(alter_job.active, j.active) where j.jobid = job_id
      ';
    `);

    // 情境 C：pg_cron 整段漏跑（本週 2026-12-30 22:31 UTC 沒有任何 job_run_details 與新 log）。
    await pg.exec(`delete from cron.job_run_details where start_time >= '2026-12-30T00:00:00Z'`);
    assert.equal((await one(pg, OLD_STATUS_SQL, [thuHealth])).ok, true, '舊版誤判：漏跑仍沿用 6 天前成功');
    const newC = await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth]);
    assert.equal(newC.ok, false, '新版必須變紅');
    assert.match(newC.note, /沒有執行紀錄/);

    // 情境 D：prepare 剛跑但還沒結束（end_time is null），或 prepare 成功卻沒寫入 log，或 reindex/guard 失敗。
    await addRun(pg, 'browse-keys-index-prepare', { status: 'running', startTime: '2026-12-30T22:31:00Z', endTime: null });
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth])).ok, false);
    await pg.exec(`update cron.job_run_details set status = 'succeeded', end_time = '2026-12-30T22:31:01Z' where start_time = '2026-12-30T22:31:00Z'`);
    const noLog = await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth]);
    assert.equal(noLog.ok, false, 'prepare 紀錄成功但沒寫入本時段 log，仍要變紅');
    assert.match(noLog.note, /沒有寫入紀錄/);

    await pg.exec(`insert into public.browse_index_upkeep_log (at, ok, done, note) values ('2026-12-30T22:31:02Z', true, true, '壓完；索引 5.2 MiB')`);
    await addRun(pg, 'browse-keys-index-reindex', { status: 'failed', startTime: '2026-12-30T22:32:00Z', endTime: '2026-12-30T22:32:05Z', message: 'deadlock detected' });
    const badReindex = await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth]);
    assert.equal(badReindex.ok, false, 'reindex 失敗要變紅');
    assert.match(badReindex.note, /browse-keys-index-reindex：failed/);

    // 接上 price-health：確認新版紅燈會真的讓每日健檢失敗（BROWSE_INDEX_UPKEEP）。
    const erApi = { ok: true, json: async () => ({ result: 'success', time_last_update_utc: 'Thu, 31 Dec 2026 00:02:31 +0000', rates: { JPY: 4.9, USD: 1 / 33.1, EUR: 1 / 35.3, KRW: 40 } }) };
    const healthFail = await runPriceHealth({
      now: () => Date.parse(thuHealth),
      log: { log() {} },
      fetchFn: async url => url.includes('snkrdunk') ? { ok: true, json: async () => ({ data: { collectedAt: '2026-12-30' } }) } : erApi,
      db: async path => {
        if (path.startsWith('/exchange_rates?select')) return [{ currency: 'EUR', rate_to_twd: 35.4, fetched_at: '2026-12-30T00:00:00Z' }, { currency: 'USD', rate_to_twd: 33, fetched_at: '2026-12-30T00:00:00Z' }, { currency: 'JPY', rate_to_twd: 0.205, fetched_at: '2026-12-30T00:00:00Z' }];
        if (path === '/rpc/price_health_jumps' || path === '/rpc/price_health_staleness') return [];
        if (path === '/rpc/browse_index_upkeep_status') return newC;
        return null;
      }
    });
    assert.deepEqual([healthFail.status, healthFail.error], ['failed', 'BROWSE_INDEX_UPKEEP']);
    assert.match(healthFail.markdown, /要看一下.*沒有執行紀錄/);

    // 情境 E：週四失敗後，週五重試時段（UTC 2026-12-31 22:31，台北週五 06:31）成功恢復；週五與下週二健檢都恢復正常。
    const friHealth = '2027-01-01T00:41:00Z';
    const nextTueHealth = '2027-01-05T00:41:00Z';
    await addRun(pg, 'browse-keys-index-prepare', { startTime: '2026-12-31T22:31:00Z', endTime: '2026-12-31T22:31:01Z' });
    await addRun(pg, 'browse-keys-index-reindex', { startTime: '2026-12-31T22:32:00Z', endTime: '2026-12-31T22:32:03Z' });
    await addRun(pg, 'browse-keys-index-guard', { startTime: '2026-12-31T22:32:04Z', endTime: '2026-12-31T22:32:05Z' });
    await pg.exec(`insert into public.browse_index_upkeep_log (at, ok, done, note) values ('2026-12-31T22:31:01Z', true, true, '壓完；索引 5.2 MiB')`);
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [friHealth])).ok, true, '週五重試成功應恢復正常');
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [nextTueHealth])).ok, true, '跨週後、下一次週四前應維持正常');

    // 情境 F：週四已成功，但週五重試時段（UTC 2026-12-31 22:31）prepare 出錯或漏跑 → 舊版誤綠、新版變紅。
    await pg.exec(`delete from cron.job_run_details where start_time >= '2026-12-30T00:00:00Z'; delete from public.browse_index_upkeep_log where at >= '2026-12-30T00:00:00Z'`);
    await addRun(pg, 'browse-keys-index-prepare', { startTime: '2026-12-30T22:31:00Z', endTime: '2026-12-30T22:31:01Z' });
    await addRun(pg, 'browse-keys-index-reindex', { startTime: '2026-12-30T22:32:00Z', endTime: '2026-12-30T22:32:03Z' });
    await addRun(pg, 'browse-keys-index-guard', { startTime: '2026-12-30T22:32:04Z', endTime: '2026-12-30T22:32:05Z' });
    await pg.exec(`insert into public.browse_index_upkeep_log (at, ok, done, note) values ('2026-12-30T22:31:01Z', true, true, '壓完；索引 5.2 MiB')`);
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [thuHealth])).ok, true);
    assert.equal((await one(pg, OLD_STATUS_SQL, [friHealth])).ok, true, '舊版誤判：週五漏跑仍沿用週四成功');
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [friHealth])).ok, false, '新版：週五時段漏跑要變紅');

    // 情境 G：週四已成功、週五 prepare 檢查索引 < 10 MiB 自動略過（不跑 reindex/guard）→ 正常。
    await addRun(pg, 'browse-keys-index-prepare', { startTime: '2026-12-31T22:31:00Z', endTime: '2026-12-31T22:31:01Z' });
    await pg.exec(`insert into public.browse_index_upkeep_log (at, ok, done, note) values ('2026-12-31T22:31:01Z', true, true, '索引只有 5.2 MiB，這次不用壓')`);
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status_at($1::timestamptz)', [friHealth])).ok, true, '週五自動略過應為正常');
  } finally {
    await pg.close();
  }
});

test('每週壓索引：主庫／角色／時區守門、重複套用、壓縮與防重複、互鎖共用、門檻與殘留清理、暫停／恢復／退回', async () => {
  const pg = await createDb({ withMainMarker: false, rows: 12000 });
  try {
    // 1. 沒有主庫標記時，up / pause / down 全部拒絕
    await assert.rejects(() => pg.exec(UP), /只給主庫用/); await pg.exec('rollback');
    await assert.rejects(() => pg.exec(PAUSE), /只給主庫用/); await pg.exec('rollback');
    await assert.rejects(() => pg.exec(DOWN), /只給主庫用/); await pg.exec('rollback');

    await pg.exec('create table public.card_other_versions (id int)');

    // 2. 非 postgres 角色時，up / pause / down 全部拒絕
    await pg.exec('set role not_pg');
    await assert.rejects(() => pg.exec(UP), /要用 postgres/); await pg.exec('rollback');
    await assert.rejects(() => pg.exec(PAUSE), /要用 postgres/); await pg.exec('rollback');
    await assert.rejects(() => pg.exec(DOWN), /要用 postgres/); await pg.exec('rollback');
    await pg.exec('reset role');

    // 3. cron.timezone 不是 GMT 時，up 拒絕
    await pg.exec(`set cron.timezone = 'Asia/Taipei'`);
    await assert.rejects(() => pg.exec(UP), /cron\.timezone 不是 GMT/); await pg.exec('rollback');
    await pg.exec(`set cron.timezone = 'GMT'`);

    // 4. 重複套用：不產生重複排程、初始只有一筆紀錄、保護門檻預設值沒有放寬
    await pg.exec(UP);
    await pg.exec(UP);
    assert.equal(await one(pg, 'select count(*)::int from cron.job'), 3, '重跑不會多出排程');
    assert.equal(await one(pg, 'select count(*)::int from public.browse_index_upkeep_log'), 1, '重跑不會重複寫入初始紀錄');
    assert.equal(await one(pg, `select active from cron.job where jobname = 'browse-keys-index-prepare'`), true);
    assert.equal(await one(pg, `select active from cron.job where jobname = 'browse-keys-index-reindex'`), false);
    assert.equal(await one(pg, `select active from cron.job where jobname = 'browse-keys-index-guard'`), false);
    assert.equal(await one(pg, `select pg_get_function_arguments('public.browse_index_upkeep_prepare(numeric, numeric)'::regprocedure)`), 'p_max_db_mib numeric DEFAULT 421, p_min_index_mib numeric DEFAULT 10');
    assert.equal(await one(pg, `select pg_get_function_arguments('public.browse_index_upkeep_guard(numeric, numeric)'::regprocedure)`), 'p_stop_db_mib numeric DEFAULT 428, p_max_index_mib numeric DEFAULT 10');
    assert.equal((await one(pg, 'select public.browse_index_upkeep_status()')).ok, true);

    const active = name => one(pg, `select active from cron.job where jobname = $1`, [name]);
    const last = async () => (await pg.query('select ok, done, note from public.browse_index_upkeep_log order by id desc limit 1')).rows[0];
    const status = () => one(pg, 'select public.browse_index_upkeep_status()');
    const data = () => one(pg, 'select md5(string_agg(m::text, chr(10) order by m.id)) from public.browse_card_keys_mat m');
    const size = () => one(pg, `select pg_relation_size('public.browse_card_keys_mat_pkey')::int`);
    const prepare = (max = 100000, min = 0.1) => one(pg, 'select public.browse_index_upkeep_prepare($1, $2)', [max, min]);
    const guard = (stop = 100000) => one(pg, 'select public.browse_index_upkeep_guard($1)', [stop]);
    const ran = (state, message = '', ended = true) => pg.query(
      `insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
       select jobid, $1, $2, clock_timestamp(), case when $3 then clock_timestamp() else null end
       from cron.job where jobname = 'browse-keys-index-reindex'`,
      [state, message, ended]
    );

    const before = await data(), big = await size();

    // 5. 確認 prepare 共用 browse_keys:<game> 非阻塞交易鎖（涵蓋 tcg_games、browse_key_state、browse_key_pending）
    await pg.exec(`
      insert into public.browse_key_state (game_id, gen, refreshed_at, card_count, refresh_ms) values ('gone-state', 0, now(), 0, 0);
      insert into public.browse_key_pending (game_id, gen, seen, card_count, build_ms, built_at) values ('gone-pending', 0, '{}', 0, 0, now());
    `);
    await pg.exec('begin');
    assert.equal(await prepare(), 'blocked', '有 pending 時會擋下，但仍已先取得所有已知遊戲的重建鎖');
    const held = (await pg.query(`
      select g.id, exists (
        select 1 from pg_locks l
        where l.locktype = 'advisory' and l.granted and l.objsubid = 1
          and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('browse_keys:' || g.id, 0)
      ) ok
      from (values ('pokemon'), ('onepiece'), ('gone-state'), ('gone-pending')) g(id)
    `)).rows;
    assert.ok(held.every(r => r.ok), `prepare 應取得三張表所有遊戲的重建鎖：${JSON.stringify(held)}`);
    await pg.exec('rollback');

    // 6. 已有重建鎖時（含目錄新遊戲與待發布表遊戲），prepare 擋下、guard 停手
    await pg.exec(`delete from public.browse_key_state where game_id = 'gone-state'; delete from public.browse_key_pending where game_id = 'gone-pending'`);
    for (const lockedGame of ['pokemon', 'onepiece']) {
      await pg.exec('begin');
      await pg.query(`select pg_advisory_xact_lock(hashtextextended('browse_keys:' || $1, 0))`, [lockedGame]);
      assert.equal(await prepare(), 'blocked');
      assert.match((await last()).note, new RegExp(`握著重建鎖：.*${lockedGame}`));
      await pg.exec('rollback');
    }

    // 7. 正常壓縮流程：放行 → 實際執行排程裡的 REINDEX CONCURRENTLY → 看守收尾
    assert.equal(await prepare(), 'armed');
    assert.equal(await active('browse-keys-index-reindex'), true);
    assert.equal(await active('browse-keys-index-guard'), true);
    assert.equal((await status()).ok, false, '放行後還沒收尾必須亮紅燈');
    await pg.exec(await one(pg, `select command from cron.job where jobname = 'browse-keys-index-reindex'`));
    await ran('running', '', false);
    assert.equal(await guard(), 'watching', '尚未結束時繼續看守');
    await pg.exec(`update cron.job_run_details set status = 'succeeded', end_time = clock_timestamp() where end_time is null`);
    assert.equal(await guard(), 'done');
    assert.equal(await active('browse-keys-index-reindex'), false);
    assert.equal(await active('browse-keys-index-guard'), false);
    assert.equal((await last()).ok, true);
    assert.equal((await status()).ok, true);
    assert.ok(await size() < big / 2, `索引應縮小：${big} → ${await size()}`);
    assert.equal(await data(), before, '資料內容完全不變');
    assert.equal(await one(pg, `select indisvalid and indisprimary from pg_index where indexrelid = 'public.browse_card_keys_mat_pkey'::regclass`), true);
    await assert.rejects(() => pg.exec('insert into public.browse_card_keys_mat select * from public.browse_card_keys_mat limit 1'), /duplicate key/, '主鍵仍擋重複的卡');
    assert.equal(await guard(), 'idle');

    // 8. 看守偵測重建開始、失敗、五分鐘逾時、容量到停止線、沒人收尾、timeout/timezone 異常
    assert.equal(await prepare(), 'armed');
    await pg.exec('begin');
    await pg.query(`select pg_advisory_xact_lock(hashtextextended('browse_keys:onepiece', 0))`);
    assert.equal(await guard(), 'stopping', '看守偵測到重建鎖即停手');
    await pg.exec('commit');
    assert.equal(await active('browse-keys-index-reindex'), false);
    assert.equal(await guard(), 'done');
    assert.match((await last()).note, /停手：有重建開始了/);
    assert.equal((await last()).ok, false);

    assert.equal(await prepare(), 'armed');
    await ran('failed', 'ERROR: x');
    assert.equal(await guard(), 'done');
    assert.match((await last()).note, /失敗：ERROR: x/);
    assert.equal((await status()).ok, false);
    await pg.exec('delete from cron.job_run_details');

    assert.equal(await prepare(), 'armed');
    await pg.exec(`update public.browse_index_upkeep_log set at = now() - interval '6 minutes' where not done`);
    assert.equal(await guard(), 'stopping');
    assert.equal(await active('browse-keys-index-reindex'), false);
    assert.equal(await guard(), 'done');
    assert.match((await last()).note, /五分鐘還沒有結果/);
    assert.equal((await last()).ok, false);

    assert.equal(await prepare(), 'armed');
    assert.equal(await guard(1), 'stopping');
    assert.equal(await guard(1), 'done');
    assert.match((await last()).note, /主庫到 1 MiB/);

    assert.equal(await prepare(), 'armed');
    assert.equal(await prepare(100000, 10), 'skip');
    assert.equal(await one(pg, `select count(*)::int from public.browse_index_upkeep_log where note like '%沒有收尾%'`), 1);

    await pg.exec(`set statement_timeout = '60s'`);
    assert.equal(await prepare(), 'blocked');
    assert.match((await last()).note, /120 秒/);
    await pg.exec(`set statement_timeout = '120s'`);

    await pg.exec(`set cron.timezone = 'Asia/Taipei'`);
    assert.equal(await prepare(), 'blocked');
    assert.match((await last()).note, /cron\.timezone 不是 GMT/);
    await pg.exec(`set cron.timezone = 'GMT'`);

    assert.equal(await prepare(100000, 10), 'skip');
    assert.equal(await active('browse-keys-index-reindex'), false);
    assert.equal((await status()).ok, true);

    assert.equal(await prepare(1), 'blocked');
    assert.match((await last()).note, /要低於 1 才做/);
    assert.equal((await status()).ok, false);

    await pg.exec(`insert into public.browse_key_changes (game_id) values ('pokemon')`);
    assert.equal(await prepare(), 'blocked');
    assert.match((await last()).note, /changes/);
    await pg.exec('delete from public.browse_key_changes');

    await pg.exec(`insert into public.catalog_sync_runs (provider, scope, status, started_at) values ('price-snapshot', 'x', 'running', now())`);
    assert.equal(await prepare(), 'armed', '價格快照不碰瀏覽索引表，不算阻擋');
    await pg.exec(`update public.catalog_sync_runs set provider = 'pokemontcg'`);
    assert.equal(await prepare(), 'blocked');
    assert.match((await last()).note, /pokemontcg/);
    await pg.exec('delete from public.catalog_sync_runs');

    // 9. 只清理自己的無效殘留索引（_ccnew/_ccold），不動別的索引或有效主鍵
    const leftover = async name => {
      await pg.exec(`create index ${name} on public.browse_card_keys_mat (game_id); update pg_index set indisvalid = false where indexrelid = 'public.${name}'::regclass`);
    };
    await leftover('browse_card_keys_mat_pkey_ccnew');
    await leftover('browse_card_keys_mat_pkey_ccold1');
    await leftover('someone_elses_idx');
    assert.equal((await status()).ok, false);
    assert.equal((await status()).invalidIndexes, 3);
    assert.equal(await prepare(), 'blocked', '清完自己殘留後若還有別人的無效索引，不放行');
    assert.match((await last()).note, /要人看/);
    assert.equal(await one(pg, `select count(*)::int from pg_class where relname ~ '_cc(new|old)'`), 0);
    assert.equal(await one(pg, `select to_regclass('public.someone_elses_idx') is not null`), true);
    await pg.exec('drop index public.someone_elses_idx');

    assert.equal(await prepare(), 'armed');
    await leftover('browse_card_keys_mat_pkey_ccnew');
    await ran('succeeded');
    assert.equal(await guard(), 'done');
    assert.equal((await last()).ok, false, '有殘留代表那次不乾淨，要亮紅燈');
    assert.match((await last()).note, /殘留/);

    await pg.exec(`update pg_index set indisvalid = false where indexrelid = 'public.browse_card_keys_mat_pkey'::regclass`);
    assert.equal((await status()).ok, false);
    assert.equal(await prepare(), 'blocked');
    assert.match((await last()).note, /主鍵不是有效狀態/);
    await pg.exec(`update pg_index set indisvalid = true where indexrelid = 'public.browse_card_keys_mat_pkey'::regclass`);

    // 10. 權限檢查：只有 service_role 能呼叫 browse_index_upkeep_status()
    assert.equal(await one(pg, `
      select has_function_privilege('service_role', 'public.browse_index_upkeep_status()', 'execute')
        and not has_function_privilege('service_role', 'public.browse_index_upkeep_status_at(timestamptz)', 'execute')
        and not has_function_privilege('service_role', 'public.browse_index_upkeep_prepare(numeric, numeric)', 'execute')
        and not has_function_privilege('service_role', 'public.browse_index_upkeep_guard(numeric, numeric)', 'execute')
        and not has_function_privilege('service_role', 'public.browse_index_upkeep_clean()', 'execute')
        and not has_function_privilege('anon', 'public.browse_index_upkeep_status()', 'execute')
        and not has_function_privilege('authenticated', 'public.browse_index_upkeep_status()', 'execute')
    `), true);

    // 11. 暫停、執行中拒絕套用／移除、重跑 up.sql 恢復排程、可重複退回
    await assert.rejects(() => pg.exec(DOWN), /還沒暫停或還在跑/, '沒暫停就不能移除'); await pg.exec('rollback');
    assert.equal(await one(pg, 'select count(*)::int from cron.job'), 3);

    const pauseRes = await pg.exec(PAUSE);
    const pauseSummary = pauseRes.at(-1).rows[0];
    assert.deepEqual(pauseSummary, { active_jobs: 0, running_queries: 0, unfinished_runs: 0 });
    await pg.exec(PAUSE); // 可重複執行

    // 有尚未結束的 cron 執行紀錄時，up 與 down 都要拒絕
    await addRun(pg, 'browse-keys-index-reindex', { status: 'running', startTime: new Date().toISOString(), endTime: null });
    await assert.rejects(() => pg.exec(UP), /正在跑/); await pg.exec('rollback');
    await assert.rejects(() => pg.exec(DOWN), /還沒暫停或還在跑/); await pg.exec('rollback');
    await pg.exec(`update cron.job_run_details set status = 'succeeded', end_time = clock_timestamp() where end_time is null`);

    // 暫停後重跑 UP 必須真的把 browse-keys-index-prepare 恢復為 active = true
    await pg.exec(UP);
    assert.equal(await active('browse-keys-index-prepare'), true, '重跑 migration 應重新啟用 prepare 排程');
    assert.equal(await active('browse-keys-index-reindex'), false);
    assert.equal(await active('browse-keys-index-guard'), false);

    // 正式退回：先暫停，再執行兩次 down（可重複）
    await pg.exec(PAUSE);
    await pg.exec(DOWN);
    await pg.exec(DOWN);
    assert.equal(await one(pg, 'select count(*)::int from cron.job'), 0);
    assert.equal(await one(pg, `select to_regclass('public.browse_index_upkeep_log') is null`), true);
    assert.equal(await one(pg, `select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace and proname like 'browse_index_upkeep_%'`), 0);
    assert.equal(await data(), before, '退回不動瀏覽索引表與主鍵資料');
  } finally {
    await pg.close();
  }
});
