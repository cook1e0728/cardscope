-- 參考價讀取端也收 TCGdex 轉來的 TCGplayer 列（variant 沒有前綴，多為美版）：盤點 2026-12-22，14 天內有 3,347 張卡只有這種價格，卡牆原本不顯示。
-- 有 Cardmarket 仍優先 Cardmarket；一般版、無限版先於逆閃與初版，不拿較貴的初版當行情。先在主鍵索引上選出每張卡的一列，再回表一次。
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
    order by k.card_id, (k.provider <> 'cardmarket'),
      case k.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3
        when 'holofoil' then 4 when 'unlimited' then 5 when 'unlimited-holofoil' then 6
        when 'tcgcsv-normal' then 7 when 'tcgcsv-holofoil' then 8 when 'tcgcsv-unlimited' then 9 when 'tcgcsv-unlimited-holofoil' then 10
        when 'tcgapi-normal' then 11 when 'tcgapi-holofoil' then 12 when 'reverse-holofoil' then 13 else 14 end, k.variant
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
  order by s.card_id, s.provider, s.variant, s.snapshot_date desc;
$function$;

-- 全部卡片依參考價排序：歐元與美元混在一起，換算後才能比。
create or replace function public.browse_cards_priced(p_game text, p_region text, p_token text, p_desc boolean, p_limit integer, p_offset integer, p_rmap jsonb)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
 set statement_timeout to '20s'
 set work_mem to '32MB'
as $function$
declare
  v_take integer := least(greatest(coalesce(p_limit, 60), 1), 100);
  v_skip integer := greatest(coalesce(p_offset, 0), 0);
  v_fresh boolean := p_region is distinct from '' and public.browse_keys_fresh(p_game);
  v_gen bigint := (select s.gen from public.browse_key_state s where s.game_id = p_game);
  -- 只用來排序：美元換成歐元再比（匯率表每天更新；缺匯率時當成 1）。
  v_usd_eur numeric := coalesce(
    (select r.rate_to_twd from public.exchange_rates r where r.currency = 'USD' order by r.rate_date desc limit 1)
    / nullif((select r.rate_to_twd from public.exchange_rates r where r.currency = 'EUR' order by r.rate_date desc limit 1), 0), 1);
  v_result jsonb;
begin
  with rmap as (
    select m.raw, m.code, m.token, m.rank
    from jsonb_to_recordset(coalesce(p_rmap, '[]'::jsonb)) as m(raw text, code text, token text, rank integer)
  ),
  sel as materialized (
    select m.id
    from public.browse_card_keys_mat m
    where v_fresh and m.game_id = p_game and m.gen = v_gen
      and (p_region is null or p_region = any(m.regions))
      and (p_token is null or m.raws && array(select r.raw from rmap r where r.token = p_token))
    union all
    select k.id from public.browse_card_keys(p_game, p_region, p_token, p_rmap) k where not v_fresh and k.matched
  ),
  priced as materialized (
    select s.id, b.amount * case when b.currency = 'USD' then v_usd_eur else 1 end as amount
    from sel s join public.price_reference_best(null) b on b.card_id = s.id
  ),
  np as materialized (select count(*)::integer as n from priced),
  page as (
    select q.id, 0 as part, q.rn
    from (select pr.id, row_number() over (order by case when p_desc then pr.amount end desc nulls last, case when not p_desc then pr.amount end asc nulls last, pr.id collate "C") as rn from priced pr) q
    where q.rn > v_skip and q.rn <= v_skip + v_take
    union all
    select u.id, 1, u.rn
    from (select s.id, row_number() over (order by s.id collate "C") as rn from sel s where v_skip + v_take > (select n from np) and not exists (select 1 from priced pr where pr.id = s.id)) u
    where u.rn + (select n from np) > v_skip and u.rn + (select n from np) <= v_skip + v_take
  )
  select jsonb_build_object(
    'total', (select count(*) from sel),
    'priced', (select n from np),
    'unmapped', case when v_fresh then exists (
        select 1 from public.browse_key_raws w
        where w.game_id = p_game and w.region = coalesce(p_region, '')
          and not exists (select 1 from rmap mm where mm.raw = w.raw))
      else exists (select 1 from public.browse_card_keys(p_game, p_region, p_token, p_rmap) k2 where k2.has_unmapped) end,
    'cards', public.browse_cards_json(array(select pg.id from page pg order by pg.part, pg.rn)))
  into v_result;
  return v_result;
end;
$function$
;
notify pgrst, 'reload schema';
