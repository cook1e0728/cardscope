-- 稀有度清單在索引過期時也用已發布的索引（_mat），不改走即時算法（_live）。
-- 原因：_live 寶可夢一次約 12 秒，資料變動後到下一次 browse-keys-publish（每小時 :25）之前每個冷 isolate 都會跑，
-- 11-30～12-02 匯入期間佔主庫磁碟讀取約 13%，Disk IO Budget 快見底。
-- 代價：新出現的稀有度最多晚到下一次發布才出現在篩選選單；從沒建過索引的遊戲照舊用 _live。
create or replace function public.browse_rarity_values(p_game text)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
as $function$
begin
  if exists (select 1 from public.browse_key_state s where s.game_id = p_game) then return public.browse_rarity_values_mat(p_game); end if;
  return public.browse_rarity_values_live(p_game);
end;
$function$;
