-- 移除每週壓索引（主庫）。不動瀏覽索引表和它的主鍵。可重複執行。
-- 順序：1. 先把 providers/price-health.mjs 讀 browse_index_upkeep_status 的那段退回並合併進 main，不然每日健檢會亮紅燈。
--       2. 跑 supabase/rollback/20261231050000_browse_index_weekly_reindex.pause.sql。
--       3. 確認沒有進行中的工作（active_jobs = 0、running_queries = 0、unfinished_runs = 0），再跑這份。
--       4. 唯讀檢查 browse_card_keys_mat 是否有殘留無效索引（見 docs/evidence/browse-index-weekly-reindex-20261231/README.md）。
-- 移除排程不會中斷已經開跑的指令，所以還沒暫停、還在跑或 cron 執行紀錄尚未結束就直接拒絕。
begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
  if current_user <> 'postgres' then raise exception '移除排程要用 postgres 執行，現在是 %', current_user; end if;
  if exists (select 1 from cron.job j where j.active and j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard'))
    or exists (select 1 from pg_catalog.pg_stat_activity a where a.pid <> pg_backend_pid() and a.state is distinct from 'idle' and a.query ~* 'reindex index concurrently public\.browse_card_keys_mat_pkey|browse_index_upkeep_')
    or exists (select 1 from cron.job_run_details d join cron.job j on j.jobid = d.jobid where j.jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard') and d.end_time is null and d.start_time > now() - interval '1 hour')
  then raise exception '還沒暫停或還在跑：先跑 pause.sql，確認沒有進行中的工作再移除'; end if;
end $$;
select cron.unschedule(jobname) from cron.job where jobname in ('browse-keys-index-prepare', 'browse-keys-index-reindex', 'browse-keys-index-guard');
drop function if exists public.browse_index_upkeep_prepare(numeric, numeric);
drop function if exists public.browse_index_upkeep_guard(numeric, numeric);
drop function if exists public.browse_index_upkeep_status();
drop function if exists public.browse_index_upkeep_status_at(timestamptz);
drop function if exists public.browse_index_upkeep_clean();
drop table if exists public.browse_index_upkeep_log;
commit;

notify pgrst, 'reload schema';
