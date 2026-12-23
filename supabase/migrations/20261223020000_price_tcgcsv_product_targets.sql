-- 從 TCGplayer 補進來的日版老卡（source 'tcgplayer'）帶商品編號與 groupId，價格直接用編號對，沒印卡號的也算。
-- 回傳欄位變多，要先 drop；舊版 Worker 只讀 official_code 與 cards，不受影響。
drop function if exists public.price_tcgcsv_targets();
create function public.price_tcgcsv_targets()
 returns table (series_id text, official_code text, group_id integer, cards jsonb)
 language sql
 stable
 set search_path to ''
as $function$
  select s.id, s.official_code, (s.metadata ->> 'tcgplayerGroupId')::integer,
    jsonb_agg(jsonb_build_object('id', c.id, 'number', c.official_card_number, 'name', c.name_ja,
      'product', case when c.source = 'tcgplayer' then c.provider_id end) order by c.id)
  from public.tcg_series s
  join public.tcg_cards c on c.series_id = s.id
  where s.game_id = 'pokemon' and s.region = 'JP' and coalesce(s.official_code, '') <> ''
    and (coalesce(c.official_card_number, '') <> '' or c.source = 'tcgplayer')
    and not exists (select 1 from public.price_snapshots p
      where p.card_id = c.id and p.provider = 'cardmarket' and p.snapshot_date >= current_date - 14)
  group by s.id, s.official_code, s.metadata
  order by s.id;
$function$;
revoke all on function public.price_tcgcsv_targets() from public, anon, authenticated;
grant execute on function public.price_tcgcsv_targets() to service_role;

notify pgrst, 'reload schema';
