-- 復原 supabase/ip2/20261226120000_yugioh_jp_releases.sql，只用在第二庫（--db ip2）。
-- 兩張表只有匯入程式寫、網站不讀，tcg_* 表從頭到尾沒動過，所以刪掉就回到原狀；資料可用 scripts/import-yugioh-jp-releases.mjs 重新匯入。
begin;
set local lock_timeout = '3s';
drop function if exists public.yugioh_jp_link_printings();
drop table if exists public.yugioh_jp_releases;
drop table if exists public.yugioh_jp_packs;
notify pgrst, 'reload schema';
commit;
