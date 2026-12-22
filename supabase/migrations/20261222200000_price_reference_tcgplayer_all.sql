-- 參考價讀取端也收 TCGdex 轉來的 TCGplayer 列（variant 沒有前綴，多為美版）：盤點 2026-12-22，14 天內有 3,347 張卡只有這種價格，卡牆原本不顯示。
-- 有 Cardmarket 仍優先 Cardmarket；一般版、無限版先於逆閃與初版，不拿較貴的初版當行情。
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
             and m.provider in ('cardmarket', 'tcgplayer')
           group by m.card_id, m.provider, m.variant) k
     join public.price_snapshots s on s.card_id = k.card_id and s.provider = k.provider and s.variant = k.variant and s.snapshot_date = k.d)
    union all
    (select s.card_id, s.provider, s.variant, s.currency, s.amount, s.snapshot_date, s.observed_at
     from (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
           from public.price_snapshots m
           where p_ids is null and m.snapshot_date >= current_date - 14
             and m.provider in ('cardmarket', 'tcgplayer')
           group by m.card_id, m.provider, m.variant) k
     join public.price_snapshots s on s.card_id = k.card_id and s.provider = k.provider and s.variant = k.variant and s.snapshot_date = k.d)
  ) l
  order by l.card_id, (l.provider <> 'cardmarket'),
    case l.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3
      when 'holofoil' then 4 when 'unlimited' then 5 when 'unlimited-holofoil' then 6
      when 'tcgcsv-normal' then 7 when 'tcgcsv-holofoil' then 8 when 'tcgcsv-unlimited' then 9 when 'tcgcsv-unlimited-holofoil' then 10
      when 'tcgapi-normal' then 11 when 'tcgapi-holofoil' then 12 when 'reverse-holofoil' then 13 else 14 end, l.variant;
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
    and s.provider in ('cardmarket', 'tcgplayer')
  order by s.card_id, s.provider, s.variant, s.snapshot_date desc;
$function$;

notify pgrst, 'reload schema';
