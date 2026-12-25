-- 版本表印製卡號精確查詢，只套用在第二庫 cardscope-ip2（kcqtmmurmggitbivonll；遊戲王、UNION ARENA）。主庫不需要。
--
-- 套用：Supabase Dashboard → cardscope-ip2 → SQL Editor，整份貼上執行一次（可重跑）。
--   先套用、再部署 Worker。建索引會短暫擋住 tcg_printings 寫入（不擋讀取），避開每小時 :25 的同步。
--   沒套用前程式照舊搜尋（函式不存在時當作沒有結果，五分鐘內不再試）。
-- 大小（本機 PGlite，第二庫 2026-12-25 的 74,443 筆真實卡號）：索引 2,088,960 bytes（約 2.0 MB）；第二庫 2026-12-25 約 197 MB。
--
-- 回復 SQL（程式不用退，函式不在就照舊）：
--   drop function if exists public.search_printings_by_number(text[], text, integer);
--   drop index if exists public.tcg_printings_local_card_number_norm_idx;
--   notify pgrst, 'reload schema';

-- 鍵：卡號的第一個詞（稀有度、圖片編號尾綴不算），只留英數與 "/"，小寫。providers/search-query.mjs 的 cardNumberKey 要一致。
create index if not exists tcg_printings_local_card_number_norm_idx
  on public.tcg_printings (lower(regexp_replace(split_part(local_card_number, ' ', 1), '[^A-Za-z0-9/]+', '', 'g')))
  where local_card_number is not null;
analyze public.tcg_printings;

-- 只回候選列，是不是同一個號由程式核對。索引不在（或建到一半失敗）時回空集合，不掃全表。
create or replace function public.search_printings_by_number(p_keys text[], p_region text default null, p_limit integer default 100)
returns table (card_id text, region text, local_card_number text)
language sql stable security invoker set search_path = ''
as $$
  select p.card_id, p.region, p.local_card_number
  from public.tcg_printings p
  where exists (select 1 from pg_catalog.pg_index i
                where i.indexrelid = pg_catalog.to_regclass('public.tcg_printings_local_card_number_norm_idx') and i.indisvalid)
    and p.local_card_number is not null
    and lower(regexp_replace(split_part(p.local_card_number, ' ', 1), '[^A-Za-z0-9/]+', '', 'g')) = any (p_keys)
    and (p_region is null or p.region = p_region)
  order by p.local_card_number, p.card_id
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;

revoke all on function public.search_printings_by_number(text[], text, integer) from public, anon, authenticated;
grant execute on function public.search_printings_by_number(text[], text, integer) to service_role;
notify pgrst, 'reload schema';
