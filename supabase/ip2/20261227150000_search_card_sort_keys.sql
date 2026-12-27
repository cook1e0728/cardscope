-- 搜卡名時「照稀有度／編號／發售日排全部結果」用的輕量名單（第二庫（--db ip2））。只回排序需要的欄位，不回整張卡；不建索引、不改資料。可重複執行。
-- 尚未套用時程式照常運作：100 組以內在記憶體排全部，超過就維持相關度順序並在畫面說明。
-- 主庫 supabase/migrations 與第二庫 supabase/ip2 內容相同，改一份要改兩份。
-- 回復 SQL（程式不用退；拿不到鎖時 3 秒就放棄，不會卡住搜尋）：
--   begin;
--   set local lock_timeout = '3s';
--   drop function if exists public.search_card_sort_keys(text[], text, text[]);
--   notify pgrst, 'reload schema';
--   commit;

begin;
set local lock_timeout = '3s';

-- 前置檢查：少了任何一個就停下，不留下一支執行才會壞的函式。
do $check$
begin
  if to_regclass('public.tcg_cards') is null or to_regclass('public.tcg_printings') is null then
    raise exception 'search_card_sort_keys: public.tcg_cards or public.tcg_printings is missing';
  end if;
  if to_regprocedure('public.tcg_search_bigrams(text)') is null then
    raise exception 'search_card_sort_keys: public.tcg_search_bigrams(text) is missing';
  end if;
end;
$check$;

create or replace function public.search_card_sort_keys(p_patterns text[], p_region text default null, p_rarities text[] default null)
 returns jsonb
 language plpgsql
 stable
 security invoker
 set search_path to ''
as $function$
begin
  return (
  -- 名稱條件與 search_cards_ranked 的 name_matched 逐字相同：兩字走 bigram GIN，三字以上走 trigram，單字才掃表。
  with name_matched as (
    select distinct on (c.id) c.id, c.canonical_id, c.game_id, c.rarity, c.official_card_number
    from unnest(p_patterns) as pattern
    cross join lateral (
      select k.id, k.canonical_id, k.game_id, k.rarity, k.official_card_number from public.tcg_cards k
      where lower(pattern) !~ '^%[^%_\\]{1,2}%$' and k.search_names like lower(pattern)
      union all
      select k.id, k.canonical_id, k.game_id, k.rarity, k.official_card_number from public.tcg_cards k
      where lower(pattern) ~ '^%[^%_\\]%$' and (k.search_names || '') like lower(pattern)
      union all
      select k.id, k.canonical_id, k.game_id, k.rarity, k.official_card_number from public.tcg_cards k
      where lower(pattern) ~ '^%[^%_\\]{2}%$'
        and public.tcg_search_bigrams(k.search_names) @> array[substr(lower(pattern), 2, 2)]
        and (k.search_names || '') like lower(pattern)
    ) c
  ),
  groups as (
    select distinct on (coalesce(canonical_id, id)) coalesce(canonical_id, id) as group_id, id, canonical_id, game_id, rarity, official_card_number
    from name_matched order by coalesce(canonical_id, id), id
  )
  -- 先篩版本與稀有度再截斷；最多回 3,001 筆，超過 3,000 筆時程式當作不完整，不拿來排序。
  select coalesce(jsonb_agg(x.item order by x.group_id), '[]'::jsonb) from (
  select g.group_id, jsonb_build_object('cardId', case when g.canonical_id is null then g.id else coalesce(p.card_id, g.id) end, 'canonicalId', g.canonical_id, 'printingId', p.id, 'game', g.game_id,
      'rarity', coalesce(p.rarity, p.rarity_code, g.rarity), 'number', coalesce(p.local_card_number, g.official_card_number), 'releaseDate', p.release_date) as item
  from groups g
  -- 版本與稀有度要同一筆印刷都符合，同一張卡的其他地區版本也算（與 search_cards_ranked 的 in_filter 相同）。
  -- 選哪一筆印刷：和 providers/catalog-core.mjs 的 comparePrintings 相同（版本順序、有圖、日期新），再依 id；畫面顯示的就是這一筆。
  left join lateral (
    select q.id, q.card_id, q.rarity, q.rarity_code, q.local_card_number, q.release_date
    from (select k.id from public.tcg_cards k where k.canonical_id = g.group_id union select g.id) k
    join public.tcg_printings q on q.card_id = k.id
    where (p_region is null or q.region = p_region)
      and (cardinality(coalesce(p_rarities, '{}')) = 0 or lower(q.rarity_code) = any (p_rarities) or lower(q.rarity) = any (p_rarities))
    order by array_position(array['JP','TW','US','KR','ASIA'], q.region) nulls last,
      (coalesce(q.image_url, '') <> '' and q.image_rehost_required is not true) desc, q.release_date desc nulls last, q.id
    limit 1
  ) p on true
  where (p_region is null and cardinality(coalesce(p_rarities, '{}')) = 0) or p is distinct from null
  order by g.group_id limit 3001) x
  );
end;
$function$;

revoke all on function public.search_card_sort_keys(text[], text, text[]) from public, anon, authenticated;
grant execute on function public.search_card_sort_keys(text[], text, text[]) to service_role;
notify pgrst, 'reload schema';
commit;
