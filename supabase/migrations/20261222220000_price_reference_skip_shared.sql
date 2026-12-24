-- 站長 2026-12-22：和別張卡共用同一個 Cardmarket 商品的價格不當參考價（964 張；其中 839 張改用 TCGplayer，其餘不顯示）。
-- 例：xyp-XY101、107、125、192 都是商品 554275 的 €5,550。其餘條件同 20261222200000。
create or replace function public.price_reference_best(p_ids text[] default null::text[])
 returns table(card_id text, variant text, currency text, amount numeric, snapshot_date date, observed_at timestamp with time zone)
 language sql
 stable
 set search_path to ''
as $function$
  select s.card_id, s.variant, s.currency, s.amount, s.snapshot_date, s.observed_at
  from (
    select distinct on (k.card_id) k.card_id, k.provider, k.variant, k.d
    from (
      (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
       from public.price_snapshots m
       where p_ids is not null and m.card_id = any(p_ids) and m.snapshot_date >= current_date - 14
         and m.provider in ('cardmarket', 'tcgplayer')
       group by m.card_id, m.provider, m.variant)
      union all
      (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
       from public.price_snapshots m
       where p_ids is null and m.snapshot_date >= current_date - 14
         and m.provider in ('cardmarket', 'tcgplayer')
       group by m.card_id, m.provider, m.variant)
    ) k
    where not (k.provider = 'cardmarket' and k.card_id in (select public.price_products_shared(p_ids)))
    order by k.card_id, (k.provider <> 'cardmarket'),
      case k.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3
        when 'holofoil' then 4 when 'unlimited' then 5 when 'unlimited-holofoil' then 6
        when 'tcgcsv-normal' then 7 when 'tcgcsv-holofoil' then 8 when 'tcgcsv-unlimited' then 9 when 'tcgcsv-unlimited-holofoil' then 10
        when 'tcgapi-normal' then 11 when 'tcgapi-holofoil' then 12 when 'reverse-holofoil' then 13 else 14 end, k.variant
  ) w
  join public.price_snapshots s on s.card_id = w.card_id and s.provider = w.provider and s.variant = w.variant and s.snapshot_date = w.d;
$function$;

notify pgrst, 'reload schema';
