-- PR #275 前置 migration（須先於 Worker 部署套用；不加任何擋寫入或還原的 CHECK 約束）：
-- 1. 更新 price_reference_best 與 price_reference_prior：在 SQL 查詢條件排除已停用的 tcgapi-*，讓有 tcgcsv-* 或 Cardmarket 可用價的 548 張日版寶可夢自然取下一筆，不再被應用端丟棄變空白。
-- 2. 將未標示版本（variant = ''）優先序降到所有具名版本之後，與走勢圖排序完全對齊。
-- 3. 同步重整 price_reference_mat，確保依價格排序與卡片頭條參考價立即一致。
-- 4. 套用 lock_timeout = '3s' 保護（建議避開每小時 40 分的定時重整）。

set lock_timeout = '3s';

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
         and m.variant not like 'tcgapi-%'
       group by m.card_id, m.provider, m.variant)
      union all
      (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
       from public.price_snapshots m
       where p_ids is null and m.snapshot_date >= current_date - 14
         and m.provider in ('cardmarket', 'tcgplayer')
         and m.variant not like 'tcgapi-%'
       group by m.card_id, m.provider, m.variant)
    ) k
    where not (k.provider = 'cardmarket' and k.card_id in (select public.price_products_shared(p_ids)))
    order by k.card_id, (k.provider <> 'cardmarket'),
      case k.variant
        when 'normal' then 0
        when 'holo' then 1
        when 'reverse' then 2
        when 'holofoil' then 3
        when 'unlimited' then 4
        when 'unlimited-holofoil' then 5
        when 'tcgcsv-normal' then 6
        when 'tcgcsv-holofoil' then 7
        when 'tcgcsv-unlimited' then 8
        when 'tcgcsv-unlimited-holofoil' then 9
        when 'reverse-holofoil' then 10
        when 'tcgcsv-reverse-holofoil' then 11
        when '' then 13
        else 12
      end,
      k.variant
  ) w
  join public.price_snapshots s on s.card_id = w.card_id and s.provider = w.provider and s.variant = w.variant and s.snapshot_date = w.d;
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
    and s.variant not like 'tcgapi-%'
  order by s.card_id, s.provider, s.variant, s.snapshot_date desc;
$function$;

revoke all on function public.price_reference_best(text[]) from public, anon, authenticated;
grant execute on function public.price_reference_best(text[]) to service_role;
revoke all on function public.price_reference_prior(text[], integer) from public, anon, authenticated;
grant execute on function public.price_reference_prior(text[], integer) to service_role;

do $$
begin
  if exists (
    select 1 from pg_matviews
    where schemaname = 'public' and matviewname = 'price_reference_mat'
  ) then
    refresh materialized view public.price_reference_mat;
  end if;
end $$;

reset lock_timeout;

notify pgrst, 'reload schema';
