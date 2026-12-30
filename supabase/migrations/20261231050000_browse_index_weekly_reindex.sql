-- 每週壓緊瀏覽索引表的主鍵索引（主庫）。只新增：一張小紀錄表、五支函式、三個排程。可重複執行。
-- 為什麼：每次重建寶可夢都會整批重寫，主鍵索引三次後就從約 5.2～5.5 長回約 24 MiB。做法是不擋讀寫的 REINDEX INDEX CONCURRENTLY。
-- 每週排程兩個時段（週四為主時段、週五為失敗重試時段；最多壓一次）：
--   台灣時間週四 06:31 檢查、06:32 壓（UTC 週三 22:31／22:32）；
--   台灣時間週五 06:31 檢查、06:32 重試（UTC 週四 22:31／22:32）。週四成功後索引 < 10 MiB，週五會自動略過並記為正常。
-- REINDEX CONCURRENTLY 不能寫在函式或交易裡，所以自成一個排程。它和每 2 秒看一次的看守平常都關著，檢查通過才一起打開。
-- 與重建的互鎖限制：prepare 會以非阻塞方式取得既有重建鎖（browse_keys:<game>），但 REINDEX CONCURRENTLY 無法在交易內持鎖，
--   無法與重建做到完全互斥；相撞機率、取消與重跑行為、容量峰值詳見 docs/evidence/browse-index-weekly-reindex-20261231/README.md。
-- 停用與復原：supabase/rollback/20261231050000_browse_index_weekly_reindex.pause.sql、.down.sql。
begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
  if current_user <> 'postgres' then raise exception '排程要用 postgres 建立，現在是 %', current_user; end if;
  if current_setting('cron.timezone', true) is distinct from 'GMT' then raise exception 'cron.timezone 不是 GMT，排程時間要重算'; end if;
  if exists (select 1 from pg_catalog.pg_stat_activity a where a.pid <> pg_backend_pid() and a.state is distinct from 'idle' and a.query ~* 'reindex index concurrently public\.browse_card_keys_mat_pkey|browse_index_upkeep_')
    or exists (select 1 from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard') and d.end_time is null and d.start_time > now() - interval '1 hour')
  then raise exception '每週壓索引正在跑：等它結束或先跑 pause.sql 再套用'; end if;
end $$;

create table if not exists public.browse_index_upkeep_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  ok boolean not null,
  done boolean not null default true,  -- false：已放行，還沒有結果。這段期間 ok 也是 false，沒人收尾就一直是紅燈
  note text not null
);
alter table public.browse_index_upkeep_log enable row level security;
revoke all on public.browse_index_upkeep_log from public, anon, authenticated;

-- 殘留的無效索引（_ccnew、_ccold）：主鍵有效且沒有索引指令正在跑，才刪。
-- 使用一般 DROP INDEX，lock_timeout = 500ms 只限制等鎖時間（拿不到就失敗留給下一次）；實際取得 AccessExclusiveLock 刪除瞬間仍會短暫阻擋 SELECT，但只在異常殘留清理時發生。
create or replace function public.browse_index_upkeep_clean()
returns integer
language plpgsql
security definer
set search_path to ''
set lock_timeout to '500ms'
as $function$
declare
  r record;
  n integer := 0;
begin
  if not exists (
    select 1 from pg_catalog.pg_index d
    join pg_catalog.pg_constraint c on c.conindid = d.indexrelid and c.contype = 'p'
    where d.indexrelid = to_regclass('public.browse_card_keys_mat_pkey') and d.indisvalid and d.indisready and d.indislive
  ) then raise exception '主鍵不是有效狀態，不刪任何索引'; end if;
  if exists (
    select 1 from pg_catalog.pg_stat_activity a
    where a.pid <> pg_backend_pid() and a.state is distinct from 'idle' and a.query ~* 'reindex|create +(unique +)?index|drop +index'
  ) then raise exception '還有索引指令正在跑，不刪任何索引'; end if;
  for r in
    select i.relname
    from pg_catalog.pg_index d
    join pg_catalog.pg_class i on i.oid = d.indexrelid
    where d.indrelid = 'public.browse_card_keys_mat'::regclass
      and not d.indisvalid
      and i.relname ~ '^browse_card_keys_mat_pkey_cc(new|old)[0-9]*$'
      and not exists (select 1 from pg_catalog.pg_constraint c where c.conindid = i.oid)
  loop
    execute format('drop index public.%I', r.relname);
    n := n + 1;
  end loop;
  return n;
end;
$function$;

create or replace function public.browse_index_upkeep_prepare(p_max_db_mib numeric default 421, p_min_index_mib numeric default 10)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_why text;
  v_db numeric;
  v_idx numeric;
  v_g text;
  v_locked text[] := '{}';
  v_cleaned integer := 0;
begin
  perform cron.alter_job(j.jobid, active := false) from cron.job j where j.jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard');
  update public.browse_index_upkeep_log set done = true, note = note || '（沒有收尾）' where not done;

  -- 先看是否有其他連線已握著重建鎖（含狀態表與待發布表裡可能殘留的遊戲），再以非阻塞方式取得同一把鎖以防 prepare／clean 期間有新重建介入。
  select coalesce(array_agg(distinct g.game_id order by g.game_id), '{}') into v_locked
  from pg_catalog.pg_locks l
  join (
    select t.id as game_id from public.tcg_games t
    union select s.game_id from public.browse_key_state s
    union select p.game_id from public.browse_key_pending p
  ) g on ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('browse_keys:' || g.game_id, 0)
  where l.locktype = 'advisory' and l.objsubid = 1;

  if cardinality(v_locked) = 0 then
    for v_g in
      select t.id from public.tcg_games t
      union select s.game_id from public.browse_key_state s
      union select p.game_id from public.browse_key_pending p
      order by 1
    loop
      if not pg_try_advisory_xact_lock(hashtextextended('browse_keys:' || v_g, 0)) then
        v_locked := array_append(v_locked, v_g);
      end if;
    end loop;
  end if;

  select string_agg(b.why, '；') into v_why from (
      select '有重建正在跑（握著重建鎖：' || array_to_string(v_locked, '、') || '）' as why where cardinality(v_locked) > 0
      union all
      select '有重建或整理的指令正在跑：pid ' || a.pid from pg_catalog.pg_stat_activity a
      where a.pid <> pg_backend_pid() and a.backend_type <> 'autovacuum worker' and a.state is distinct from 'idle'
        and a.query ~* 'browse_refresh_keys|browse_publish_pending_keys|price_reference_refresh|reindex|vacuum|create +(unique +)?index|cluster|pg_dump'
      union all
      select '有交易開超過 5 秒：pid ' || a.pid || '，' || coalesce(a.usename, a.backend_type) || '，' || round(extract(epoch from clock_timestamp() - a.xact_start)) || ' 秒' from pg_catalog.pg_stat_activity a
      where a.pid <> pg_backend_pid() and a.backend_type <> 'autovacuum worker' and a.xact_start < clock_timestamp() - interval '5 seconds'
      union all
      select '有人握著這張表的寫入鎖：pid ' || l.pid from pg_catalog.pg_locks l
      where l.relation = 'public.browse_card_keys_mat'::regclass and l.pid <> pg_backend_pid() and l.mode not in ('AccessShareLock', 'RowShareLock')
      union all
      select '有兩階段交易沒收尾' where exists (select 1 from pg_catalog.pg_prepared_xacts)
      union all
      select '目錄同步正在跑：' || string_agg(r.provider, '、') from public.catalog_sync_runs r
      where r.status = 'running' and r.started_at > now() - interval '6 hours' and r.provider not in ('price-snapshot', 'price-archive', 'tcgcsv-pricing') having count(*) > 0
      union all
      select '有重建做到一半（pending）' where exists (select 1 from public.browse_key_pending)
      union all
      select '有新異動還沒重建（changes）' where exists (select 1 from public.browse_key_changes)
      union all
      select 'statement_timeout 不是 120 秒' where current_setting('statement_timeout') <> '2min'
      union all
      select 'cron.timezone 不是 GMT' where current_setting('cron.timezone', true) is distinct from 'GMT'
      union all
      select '缺少壓索引或看守排程' where (select count(*) from cron.job j where j.jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard')) < 2
  ) b;

  if v_why is null then
    begin
      v_cleaned := public.browse_index_upkeep_clean();
    exception when others then v_why := '殘留索引清不掉：' || sqlerrm;
    end;
  end if;
  if v_why is null and exists (select 1 from pg_catalog.pg_index d where d.indrelid = 'public.browse_card_keys_mat'::regclass and not (d.indisvalid and d.indisready)) then
    v_why := '還有不是自己留下的無效索引，要人看';
  end if;
  v_db := round(pg_database_size(current_database()) / 1048576.0, 1);
  v_idx := round(pg_relation_size('public.browse_card_keys_mat_pkey'::regclass) / 1048576.0, 1);
  if v_why is null and v_idx < p_min_index_mib then
    insert into public.browse_index_upkeep_log (ok, note)
    values (true, case when v_cleaned > 0 then '清掉 ' || v_cleaned || ' 個殘留的無效索引；' else '' end || '索引只有 ' || v_idx || ' MiB，這次不用壓');
    return 'skip';
  end if;
  if v_why is null and v_db >= p_max_db_mib then
    v_why := '主庫 ' || v_db || ' MiB，要低於 ' || p_max_db_mib || ' 才做';
  end if;
  if v_why is not null then
    insert into public.browse_index_upkeep_log (ok, note) values (false, '沒有執行：' || v_why);
    return 'blocked';
  end if;
  insert into public.browse_index_upkeep_log (ok, done, note) values (false, false, '已放行，還沒有結果');
  perform cron.alter_job(j.jobid, active := true) from cron.job j where j.jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard');
  return 'armed';
end;
$function$;

-- 看守：放行後每 2 秒看一次。有重建開始或主庫太大就停手，有結果就收尾並把自己關掉。
create or replace function public.browse_index_upkeep_guard(p_stop_db_mib numeric default 428, p_max_index_mib numeric default 10)
returns text
language plpgsql
security definer
set search_path to ''
as $function$
declare
  v_job constant bigint := (select j.jobid from cron.job j where j.jobname = 'browse-keys-index-reindex');
  v_log public.browse_index_upkeep_log%rowtype;
  v_run_status text;
  v_run_end_time timestamptz;
  v_run_message text;
  v_running boolean;
  v_why text;
  v_idx numeric;
  v_left integer;
  v_note text;
begin
  select * into v_log from public.browse_index_upkeep_log l where not l.done order by l.id desc limit 1;
  if not found then
    perform cron.alter_job(j.jobid, active := false) from cron.job j where j.jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard');
    return 'idle';
  end if;
  v_running := exists (
    select 1 from pg_catalog.pg_stat_activity a
    where a.pid <> pg_backend_pid() and a.state is distinct from 'idle'
      and a.query ~* '^\s*reindex index concurrently public\.browse_card_keys_mat_pkey'
  );
  select d.status, d.end_time, d.return_message into v_run_status, v_run_end_time, v_run_message
  from cron.job_run_details d
  where d.jobid = v_job and d.start_time >= v_log.at
  order by d.runid desc limit 1;

  if v_log.note not like '停手：%' and (v_running or v_run_end_time is null or v_run_status is distinct from 'succeeded' and v_run_status is distinct from 'failed') then
    v_why := case
      when exists (select 1 from pg_catalog.pg_stat_activity a where a.pid <> pg_backend_pid() and a.state is distinct from 'idle' and a.query ~* 'browse_refresh_keys|browse_publish_pending_keys')
        or exists (
          select 1 from pg_catalog.pg_locks l
          join (
            select t.id as game_id from public.tcg_games t
            union select s.game_id from public.browse_key_state s
            union select p.game_id from public.browse_key_pending p
          ) g on ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('browse_keys:' || g.game_id, 0)
          where l.locktype = 'advisory' and l.objsubid = 1
        ) then '有重建開始了'
      when pg_database_size(current_database()) >= p_stop_db_mib * 1048576.0 then '主庫到 ' || p_stop_db_mib || ' MiB'
      when v_log.at < clock_timestamp() - interval '5 minutes' then '五分鐘還沒有結果' end;
    if v_why is null then return 'watching'; end if;
    -- 先關排程再取消。它可能剛好在這一刻開跑，所以這次不收尾，留給 2 秒後那次確認。
    if v_job is not null then perform cron.alter_job(v_job, active := false); end if;
    update public.browse_index_upkeep_log set note = '停手：' || v_why where id = v_log.id;
    perform pg_cancel_backend(a.pid) from pg_catalog.pg_stat_activity a
      where a.pid <> pg_backend_pid() and a.state is distinct from 'idle'
        and a.query ~* '^\s*reindex index concurrently public\.browse_card_keys_mat_pkey';
    return 'stopping';
  end if;
  if v_running then
    perform pg_cancel_backend(a.pid) from pg_catalog.pg_stat_activity a
      where a.pid <> pg_backend_pid() and a.state is distinct from 'idle'
        and a.query ~* '^\s*reindex index concurrently public\.browse_card_keys_mat_pkey';
    return 'stopping';
  end if;

  v_note := case
    when v_log.note like '停手：%' then v_log.note
    when v_run_status = 'succeeded' and v_run_end_time is not null then '壓完'
    else '失敗：' || coalesce(left(v_run_message, 200), '沒有訊息')
  end;
  begin
    v_left := public.browse_index_upkeep_clean();
    if v_left > 0 then v_note := v_note || '；清掉 ' || v_left || ' 個殘留的無效索引'; end if;
  exception when others then v_left := 1; v_note := v_note || '；殘留索引清不掉：' || sqlerrm;
  end;
  v_idx := round(pg_relation_size('public.browse_card_keys_mat_pkey'::regclass) / 1048576.0, 1);
  update public.browse_index_upkeep_log
  set done = true,
      ok = (v_note = '壓完' and v_left = 0 and v_idx < p_max_index_mib
        and not exists (select 1 from pg_catalog.pg_index d where d.indrelid = 'public.browse_card_keys_mat'::regclass and not (d.indisvalid and d.indisready))),
      note = v_note || '；索引 ' || v_idx || ' MiB'
  where id = v_log.id;
  delete from public.browse_index_upkeep_log where at < now() - interval '1 year' and id <> (select min(id) from public.browse_index_upkeep_log);
  perform cron.alter_job(j.jobid, active := false) from cron.job j where j.jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard');
  return 'done';
end;
$function$;

-- 內部狀態核對函式（可指定基準時間供測試）：核對本週最近一個應執行時段（UTC 週三／週四 22:31，即台灣週四／週五 06:31）的排程紀錄與 upkeep_log。
-- 只要 prepare 在寫入紀錄前就出錯、同交易回滾、pg_cron 漏跑、任何一段排程失敗或尚未結束、看守未關、超過 8 天沒跑、或有殘留無效索引，一律回 ok = false。
create or replace function public.browse_index_upkeep_status_at(p_now timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_now timestamptz := coalesce(p_now, now());
  v_utc timestamp := v_now at time zone 'UTC';
  v_mon date := date_trunc('week', v_utc)::date;
  v_wed_this timestamptz := ((v_mon + 2) + time '22:31') at time zone 'UTC';
  v_thu_this timestamptz := ((v_mon + 3) + time '22:31') at time zone 'UTC';
  v_thu_prev timestamptz := ((v_mon - 4) + time '22:31') at time zone 'UTC';
  v_due timestamptz := case
    when v_now >= v_thu_this then v_thu_this
    when v_now >= v_wed_this then v_wed_this
    else v_thu_prev
  end;
  v_slot_from timestamptz := v_due - interval '5 seconds';
  v_installed_at timestamptz;
  v_slot_required boolean;
  v_check_since timestamptz;
  v_last_id bigint;
  v_last_at timestamptz;
  v_last_ok boolean;
  v_last_done boolean;
  v_last_note text;
  v_undone integer;
  v_pk_ok boolean;
  v_invalid integer;
  v_idx_mib numeric;
  v_prepare_jobid bigint;
  v_reindex_jobid bigint;
  v_guard_jobid bigint;
  v_prepare_active boolean;
  v_worker_active boolean;
  v_prepare_runid bigint;
  v_bad_jobname text;
  v_bad_status text;
  v_bad_end_time timestamptz;
  v_bad_message text;
  v_ok boolean := true;
  v_why text := null;
begin
  select min(l.at) into v_installed_at from public.browse_index_upkeep_log l where l.at <= v_now;
  select l.id, l.at, l.ok, l.done, l.note
    into v_last_id, v_last_at, v_last_ok, v_last_done, v_last_note
    from public.browse_index_upkeep_log l where l.at <= v_now order by l.id desc limit 1;
  select count(*)::integer into v_undone from public.browse_index_upkeep_log l where l.at <= v_now and not l.done;

  select exists (
    select 1 from pg_catalog.pg_index d
    join pg_catalog.pg_constraint c on c.conindid = d.indexrelid and c.contype = 'p'
    where d.indexrelid = to_regclass('public.browse_card_keys_mat_pkey')
      and d.indisvalid and d.indisready and d.indislive
  ) into v_pk_ok;

  select count(*)::integer into v_invalid
  from pg_catalog.pg_index d
  where d.indrelid = 'public.browse_card_keys_mat'::regclass
    and not (d.indisvalid and d.indisready);

  v_idx_mib := case when to_regclass('public.browse_card_keys_mat_pkey') is not null
    then round(pg_relation_size('public.browse_card_keys_mat_pkey'::regclass) / 1048576.0, 1)
    else null end;

  select j.jobid, j.active into v_prepare_jobid, v_prepare_active from cron.job j where j.jobname = 'browse-keys-index-prepare';
  select j.jobid into v_reindex_jobid from cron.job j where j.jobname = 'browse-keys-index-reindex';
  select j.jobid into v_guard_jobid from cron.job j where j.jobname = 'browse-keys-index-guard';
  select exists (
    select 1 from cron.job j
    where j.jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard') and j.active
  ) into v_worker_active;

  v_slot_required := v_installed_at is not null and v_due > v_installed_at;
  v_check_since := case when v_slot_required then v_slot_from else v_installed_at end;

  if v_prepare_jobid is not null and v_slot_required then
    select d.runid into v_prepare_runid
    from cron.job_run_details d
    where d.jobid = v_prepare_jobid and d.start_time >= v_slot_from and d.start_time <= v_now
    order by d.runid desc limit 1;
  end if;

  if v_check_since is not null then
    select j.jobname, d.status, d.end_time, d.return_message
    into v_bad_jobname, v_bad_status, v_bad_end_time, v_bad_message
    from cron.job_run_details d
    join cron.job j on j.jobid = d.jobid
    where j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard')
      and d.start_time >= v_check_since
      and d.start_time <= v_now
      and (d.status is distinct from 'succeeded' or d.end_time is null)
    order by d.runid desc limit 1;
  end if;

  if not v_pk_ok then
    v_ok := false; v_why := '主鍵不是有效狀態';
  elsif v_invalid > 0 then
    v_ok := false; v_why := coalesce(v_last_note, '沒有紀錄') || '（還有 ' || v_invalid || ' 個無效索引）';
  elsif v_prepare_jobid is null or v_reindex_jobid is null or v_guard_jobid is null then
    v_ok := false; v_why := '排程不完整';
  elsif v_last_id is null then
    v_ok := false; v_why := '沒有紀錄';
  elsif v_undone > 0 or not v_last_done then
    v_ok := false; v_why := v_last_note;
  elsif v_worker_active then
    v_ok := false; v_why := '看守或壓索引排程沒有關閉';
  elsif v_bad_jobname is not null then
    v_ok := false; v_why := '排程執行異常（' || v_bad_jobname || '：' || coalesce(v_bad_status, 'unknown')
      || case when v_bad_end_time is null then '，尚未結束' else '' end
      || case when nullif(btrim(v_bad_message), '') is not null then '：' || left(v_bad_message, 120) else '' end || '）';
  elsif v_slot_required and v_prepare_runid is null then
    v_ok := false; v_why := '本週排程（' || to_char(v_due at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ' 台北）沒有執行紀錄'
      || case when not coalesce(v_prepare_active, false) then '（排程已暫停）' else '' end;
  elsif v_slot_required and v_last_at < v_slot_from then
    v_ok := false; v_why := '本週排程（' || to_char(v_due at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') || ' 台北）沒有寫入紀錄（最後紀錄：' || v_last_note || '）';
  elsif not v_last_ok then
    v_ok := false; v_why := v_last_note;
  elsif v_last_at <= v_now - interval '8 days' then
    v_ok := false; v_why := '超過 8 天沒有成功紀錄（最後紀錄：' || v_last_note || '）';
  end if;

  return jsonb_build_object(
    'ok', v_ok,
    'at', v_last_at,
    'note', coalesce(v_why, v_last_note),
    'invalidIndexes', v_invalid,
    'indexMib', v_idx_mib,
    'expectedSlotAt', v_due,
    'prepareActive', coalesce(v_prepare_active, false)
  );
end;
$function$;

-- 給每天 08:41 的 price-health 讀：只暴露無參數入口給 service_role。
create or replace function public.browse_index_upkeep_status()
returns jsonb
language sql
stable
security definer
set search_path to ''
as $function$
  select public.browse_index_upkeep_status_at(now());
$function$;

revoke all on function
  public.browse_index_upkeep_clean(),
  public.browse_index_upkeep_prepare(numeric, numeric),
  public.browse_index_upkeep_guard(numeric, numeric),
  public.browse_index_upkeep_status_at(timestamptz),
  public.browse_index_upkeep_status()
  from public, anon, authenticated, service_role;
grant execute on function public.browse_index_upkeep_status() to service_role;

-- 排程用 UTC（cron.timezone = GMT）：
--   UTC 週三 22:31／22:32 ＝ 台灣週四 06:31／06:32（主時段）
--   UTC 週四 22:31／22:32 ＝ 台灣週五 06:31／06:32（失敗重試時段；週四成功後索引 < 10 MiB，週五自動略過）
-- 避開每小時 :24～:28（browse-keys-publish）、:38～:43（price_reference_refresh）、鞋店 05:25～06:00 與 23:37～00:30。
select cron.schedule('browse-keys-index-reindex', '32 22 * * 3,4', 'reindex index concurrently public.browse_card_keys_mat_pkey');
select cron.schedule('browse-keys-index-guard', '2 seconds', 'select public.browse_index_upkeep_guard()');
select cron.alter_job(jobid, active := false) from cron.job where jobname in ('browse-keys-index-reindex', 'browse-keys-index-guard');
select cron.schedule('browse-keys-index-prepare', '31 22 * * 3,4', 'select public.browse_index_upkeep_prepare()');
select cron.alter_job(jobid, active := true) from cron.job where jobname = 'browse-keys-index-prepare';
insert into public.browse_index_upkeep_log (ok, note) select true, '已安裝，還沒跑過' where not exists (select 1 from public.browse_index_upkeep_log);
commit;

notify pgrst, 'reload schema';
