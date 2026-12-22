-- TCGCSV 補齊 101 個系列（providers/tcgcsv-pricing.mjs）：目標加回傳日文卡名，用來核對商品名，也給沒有卡號的初代系列配對。
create or replace function public.price_tcgcsv_targets()
 returns table (series_id text, official_code text, cards jsonb)
 language sql
 stable
 set search_path to ''
as $function$
  select s.id, s.official_code,
    jsonb_agg(jsonb_build_object('id', c.id, 'number', c.official_card_number, 'name', c.name_ja) order by c.id)
  from public.tcg_series s
  join public.tcg_cards c on c.series_id = s.id
  where s.game_id = 'pokemon' and s.region = 'JP' and coalesce(s.official_code, '') <> ''
    and coalesce(c.official_card_number, '') <> ''
    and not exists (select 1 from public.price_snapshots p
      where p.card_id = c.id and p.provider = 'cardmarket' and p.snapshot_date >= current_date - 14)
  group by s.id, s.official_code
  order by s.id;
$function$;


-- 同一張卡同時有初版和一般版價格時，參考價取一般版（unlimited），不拿較貴的初版當行情。
create or replace function public.price_reference_best(p_ids text[] default null::text[])
 returns table(card_id text, variant text, currency text, amount numeric, snapshot_date date, observed_at timestamp with time zone)
 language sql
 stable
 set search_path to ''
as $function$
  select distinct on (l.card_id) l.card_id, l.variant, l.currency, l.amount, l.snapshot_date, l.observed_at
  from (
    (select s.card_id, s.provider, s.variant, s.currency, s.amount, s.snapshot_date, s.observed_at
     from (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
           from public.price_snapshots m
           where p_ids is not null and m.card_id = any(p_ids) and m.snapshot_date >= current_date - 14
             and (m.provider = 'cardmarket' or (m.provider = 'tcgplayer' and (m.variant like 'tcgapi-%' or m.variant like 'tcgcsv-%')))
           group by m.card_id, m.provider, m.variant) k
     join public.price_snapshots s on s.card_id = k.card_id and s.provider = k.provider and s.variant = k.variant and s.snapshot_date = k.d)
    union all
    (select s.card_id, s.provider, s.variant, s.currency, s.amount, s.snapshot_date, s.observed_at
     from (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
           from public.price_snapshots m
           where p_ids is null and m.snapshot_date >= current_date - 14
             and (m.provider = 'cardmarket' or (m.provider = 'tcgplayer' and (m.variant like 'tcgapi-%' or m.variant like 'tcgcsv-%')))
           group by m.card_id, m.provider, m.variant) k
     join public.price_snapshots s on s.card_id = k.card_id and s.provider = k.provider and s.variant = k.variant and s.snapshot_date = k.d)
  ) l
  order by l.card_id, (l.provider <> 'cardmarket'),
    case l.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3
      when 'tcgcsv-normal' then 4 when 'tcgcsv-holofoil' then 5 when 'tcgcsv-unlimited' then 6 when 'tcgcsv-unlimited-holofoil' then 7
      when 'tcgapi-normal' then 8 when 'tcgapi-holofoil' then 9 else 10 end, l.variant;
$function$;

notify pgrst, 'reload schema';
