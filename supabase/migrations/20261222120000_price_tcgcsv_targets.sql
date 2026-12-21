-- TCGCSV 日版價格的目標（providers/tcgcsv-pricing.mjs）：每個有系列代號的日版寶可夢系列，列出 14 天內沒有 Cardmarket 價格的卡。
-- 和 price_tcgapi_targets 的差別：那個只挑「整個系列都沒有 Cardmarket」的系列；這個以卡為單位，補同系列裡 Cardmarket 缺的卡。
create or replace function public.price_tcgcsv_targets()
 returns table (series_id text, official_code text, cards jsonb)
 language sql
 stable
 set search_path to ''
as $function$
  select s.id, s.official_code,
    jsonb_agg(jsonb_build_object('id', c.id, 'number', c.official_card_number) order by c.id)
  from public.tcg_series s
  join public.tcg_cards c on c.series_id = s.id
  where s.game_id = 'pokemon' and s.region = 'JP' and coalesce(s.official_code, '') <> ''
    and coalesce(c.official_card_number, '') <> ''
    and not exists (select 1 from public.price_snapshots p
      where p.card_id = c.id and p.provider = 'cardmarket' and p.snapshot_date >= current_date - 14)
  group by s.id, s.official_code
  order by s.id;
$function$;

revoke all on function public.price_tcgcsv_targets() from public, anon, authenticated;
grant execute on function public.price_tcgcsv_targets() to service_role;


-- 參考價讀取端也收 TCGCSV 的列（variant 'tcgcsv-*'，2026-12-22 取代 tcgapi-*）；同一天兩者都有時優先 TCGCSV。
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
      when 'tcgcsv-normal' then 4 when 'tcgcsv-holofoil' then 5 when 'tcgapi-normal' then 6 when 'tcgapi-holofoil' then 7 else 8 end, l.variant;
$function$;

create or replace function public.price_reference_prior(p_ids text[], p_days integer default 7)
 returns table(card_id text, provider text, variant text, currency text, amount numeric, snapshot_date date)
 language sql
 stable
 set search_path to ''
as $function$
  select distinct on (s.card_id, s.provider, s.variant) s.card_id, s.provider, s.variant, s.currency, s.amount, s.snapshot_date
  from public.price_snapshots s
  where p_ids is not null and s.card_id = any(p_ids)
    and s.snapshot_date <= current_date - least(greatest(coalesce(p_days, 7), 1), 30)
    and s.snapshot_date >= current_date - 60
    and s.amount > 0
    and (s.provider = 'cardmarket' or (s.provider = 'tcgplayer' and (s.variant like 'tcgapi-%' or s.variant like 'tcgcsv-%')))
  order by s.card_id, s.provider, s.variant, s.snapshot_date desc;
$function$;

-- 每日快照補抓「過期」的卡時，只看 TCGdex 轉來的列，不算 TCG API、TCGCSV 補的列。
create or replace function public.price_snapshot_stale_cards(p_before date, p_limit integer default 20000)
 returns table(card_id text, last_date date)
 language sql
 stable security definer
 set search_path to ''
as $function$
  select s.card_id, max(s.snapshot_date) as last_date
    from public.price_snapshots s
   where s.variant not like 'tcgapi-%' and s.variant not like 'tcgcsv-%'
   group by s.card_id
  having max(s.snapshot_date) < p_before
   order by last_date, s.card_id
   limit least(greatest(p_limit, 1), 50000);
$function$;

notify pgrst, 'reload schema';
