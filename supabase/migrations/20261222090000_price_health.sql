-- ADR 0066 第二步：每日價格健檢（scripts/price-health.mjs 呼叫）。只讀，給排程列異常清單用，不影響網站顯示。

-- 最近 p_days 天內寫入的快照，比同卡同來源同版本的前一筆漲跌超過 p_pct%、且金額至少 p_min（原幣）的列。
create or replace function public.price_health_jumps(p_days integer default 2, p_pct numeric default 40, p_min numeric default 10, p_limit integer default 30)
 returns table (card_id text, provider text, variant text, currency text, from_date date, from_amount numeric, to_date date, to_amount numeric, change_percent numeric, name_zh text, name_ja text, name_en text)
 language sql
 stable
 set search_path to ''
as $function$
  with recent as (
    select s.card_id, s.provider, s.variant, s.currency, s.snapshot_date, s.amount,
           lag(s.snapshot_date) over w as prev_date, lag(s.amount) over w as prev_amount
    from public.price_snapshots s
    where s.snapshot_date >= current_date - (greatest(p_days, 1) + 16)
    window w as (partition by s.card_id, s.provider, s.variant, s.currency order by s.snapshot_date)
  )
  select r.card_id, r.provider, r.variant, r.currency, r.prev_date, r.prev_amount, r.snapshot_date, r.amount,
         round((r.amount / r.prev_amount - 1) * 100, 1), c.name_zh, c.name_ja, c.name_en
  from recent r
  join public.tcg_cards c on c.id = r.card_id
  where r.snapshot_date >= current_date - greatest(p_days, 1)
    and r.prev_amount > 0
    and greatest(r.amount, r.prev_amount) >= p_min
    and abs(r.amount / r.prev_amount - 1) * 100 >= p_pct
  order by abs(r.amount / r.prev_amount - 1) desc, r.card_id
  limit least(greatest(p_limit, 1), 100);
$function$;

-- 每個來源：有快照的卡數、最新一筆超過 7 天的卡數（價格停在舊值的比例）。
create or replace function public.price_health_staleness()
 returns table (provider text, cards bigint, stale_7d bigint, latest date)
 language sql
 stable
 set search_path to ''
as $function$
  select l.provider, count(*), count(*) filter (where l.last_date < current_date - 7), max(l.last_date)
  from (select s.card_id, s.provider, max(s.snapshot_date) as last_date from public.price_snapshots s group by s.card_id, s.provider) l
  group by l.provider
  order by l.provider;
$function$;

revoke all on function public.price_health_jumps(integer, numeric, numeric, integer) from public, anon, authenticated;
revoke all on function public.price_health_staleness() from public, anon, authenticated;
grant execute on function public.price_health_jumps(integer, numeric, numeric, integer) to service_role;
grant execute on function public.price_health_staleness() to service_role;

notify pgrst, 'reload schema';

-- ADR 0066 第三步：每週抽查 20 張（高價 5、近 60 天新彈 5、2012 年前舊卡 5、近 7 天跳動 5），只取近 7 天有快照的寶可夢卡。
create or replace function public.price_health_sample()
 returns table (bucket text, card_id text)
 language sql
 volatile
 set search_path to ''
as $function$
  with latest as (
    select distinct on (s.card_id) s.card_id, s.amount
    from public.price_snapshots s
    where s.snapshot_date >= current_date - 7 and s.card_id like 'pokemon-%'
    order by s.card_id, s.snapshot_date desc
  ), withseries as (
    select l.card_id, l.amount, se.release_date from latest l
    join public.tcg_cards c on c.id = l.card_id
    left join public.tcg_series se on se.id = c.series_id
  ), picks as (
    (select 'high'::text as bucket, w.card_id from withseries w where w.amount >= 50 order by random() limit 5)
    union all
    (select 'new', w.card_id from withseries w where w.release_date >= current_date - 60 order by random() limit 5)
    union all
    (select 'old', w.card_id from withseries w where w.release_date < date '2012-01-01' and w.amount between 1 and 50 order by random() limit 5)
    union all
    (select 'jump', j.card_id from public.price_health_jumps(7, 40, 10, 100) j where j.card_id like 'pokemon-%' order by random() limit 5)
  )
  select distinct on (p.card_id) p.bucket, p.card_id from picks p order by p.card_id, p.bucket;
$function$;

revoke all on function public.price_health_sample() from public, anon, authenticated;
grant execute on function public.price_health_sample() to service_role;

notify pgrst, 'reload schema';
