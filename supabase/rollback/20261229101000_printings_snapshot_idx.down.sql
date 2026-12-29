-- 復原 supabase/migrations/20261229101000_printings_snapshot_idx.sql。刪索引會短暫擋住讀取，最多等 1 秒；等不到會報錯，稍後再跑。索引留著不影響內容。

begin;
set local lock_timeout = '1s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

drop index if exists public.tcg_printings_tcgdex_ja_id_idx;
drop index if exists public.tcg_printings_pokemontcg_id_idx;

commit;
