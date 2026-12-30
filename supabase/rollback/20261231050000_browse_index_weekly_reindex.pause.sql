-- 暫停每週壓索引（主庫）。三個排程都關掉，並取消正在跑的 REINDEX 與相關 upkeep 函式。可重複執行；要恢復就重跑 supabase/migrations/20261231050000_browse_index_weekly_reindex.sql。
-- 暫停後只要錯過下一個排程時段（或超過 8 天沒有成功紀錄），price-health 就會亮紅燈提醒。
begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
  if current_user <> 'postgres' then raise exception '暫停排程要用 postgres 執行，現在是 %', current_user; end if;
  perform cron.alter_job(j.jobid, active := false) from cron.job j
    where j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard');
  perform pg_cancel_backend(a.pid) from pg_catalog.pg_stat_activity a
    where a.pid <> pg_backend_pid() and a.state is distinct from 'idle'
      and a.query ~* '^\s*reindex index concurrently public\.browse_card_keys_mat_pkey|browse_index_upkeep_';
end $$;
commit;

-- 回傳目前三個排程的啟用狀態與是否仍有進行中的工作；要執行 .down.sql 前，三個數字都要是 0。
select
  (select count(*)::integer from cron.job j where j.active and j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard')) as active_jobs,
  (select count(*)::integer from pg_catalog.pg_stat_activity a where a.pid <> pg_backend_pid() and a.state is distinct from 'idle' and a.query ~* 'reindex index concurrently public\.browse_card_keys_mat_pkey|browse_index_upkeep_') as running_queries,
  (select count(*)::integer from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard') and d.end_time is null and d.start_time > now() - interval '1 hour') as unfinished_runs;
