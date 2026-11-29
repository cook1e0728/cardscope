-- 每小時 :25 的排程 browse-keys-publish 改成「過期的遊戲先 build、再發布所有待發布世代」。
--   原因：伺服器經 PostgREST 呼叫 browse_refresh_keys_build，單一請求 20 秒上限；寶可夢 build 約 35 秒，必定失敗，
--   所以排程只有「發布」也沒東西可發布，鍵一直過期（2026-11-29 發現 5 個遊戲全過期，寶可夢稀有度瀏覽 29 秒）。
--   pg_cron 在資料庫內執行，沒有 20 秒上限（postgres 角色沒設 statement_timeout；build／publish 函式各自有上限）。
--   沒有過期的遊戲時只多一次 browse_keys_stale() 查詢，不多耗 IO。
--
-- ===== 回滾 =====
--   重新套用 20261028120000_browse_keys_publish_cron.sql 裡的 browse_publish_pending_keys()。

create or replace function public.browse_publish_pending_keys()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  g text;
  v_result jsonb := '[]'::jsonb;
begin
  for g in select s.g from unnest(public.browse_keys_stale()) as s(g)
           where not exists (select 1 from public.browse_key_pending p where p.game_id = s.g) order by 1 loop
    begin
      v_result := v_result || jsonb_build_array(public.browse_refresh_keys_build(g));
    exception when others then
      v_result := v_result || jsonb_build_array(jsonb_build_object('game', g, 'buildError', sqlerrm));
    end;
  end loop;
  for g in select p.game_id from public.browse_key_pending p order by 1 loop
    begin
      v_result := v_result || jsonb_build_array(public.browse_refresh_keys_publish(g));
    exception when others then
      v_result := v_result || jsonb_build_array(jsonb_build_object('game', g, 'error', sqlerrm));
    end;
  end loop;
  return v_result;
end;
$function$;

revoke all on function public.browse_publish_pending_keys() from public, anon, authenticated;
