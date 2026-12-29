-- 每日價格快照分頁用的兩個小索引（主庫）：只加索引，不改資料與查詢結果。可重複執行。
-- 快照照版本 id 一頁頁讀單一來源；沒有這兩個索引時，跨過別的來源的那幾頁要走過 3 萬～6.8 萬列。
-- 建索引會短暫擋住寫入 tcg_printings（不擋讀取）；等鎖超過 3 秒會放棄，稍後重跑即可。
-- 復原：supabase/rollback/20261229101000_printings_snapshot_idx.down.sql
-- 量測、內容比對與上線順序：docs/evidence/db-efficiency-4b-20261229/README.md
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261229101000_printings_snapshot_idx.sql，避開每小時 :24～:27、:38～:43 與 23:37～00:30。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

create index if not exists tcg_printings_tcgdex_ja_id_idx on public.tcg_printings (id) where source = 'tcgdex-ja';
create index if not exists tcg_printings_pokemontcg_id_idx on public.tcg_printings (id) where source = 'pokemontcg';

commit;
