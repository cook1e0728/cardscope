-- 依價格排序改讀預先算好的參考價（2026-12-23）。
-- 原本每次排序都用 price_reference_best(null) 重算全站約 2.9 萬張卡的參考價，平均 3.7 秒、最久 16 秒。
-- 只影響排序順序，最多晚一小時；卡片上顯示的價格仍由 price_reference_best(ids) 即時查。

create materialized view public.price_reference_mat as
  select b.card_id, b.currency, b.amount from public.price_reference_best(null) b;
-- refresh ... concurrently 需要唯一索引；重整時不擋讀取。
create unique index price_reference_mat_card_id_idx on public.price_reference_mat (card_id);
analyze public.price_reference_mat;

-- materialized view 沒有 RLS，只給伺服器讀。
revoke all on public.price_reference_mat from public, anon, authenticated;
grant select on public.price_reference_mat to service_role;

CREATE OR REPLACE FUNCTION public.browse_cards_priced(p_game text, p_region text, p_token text, p_desc boolean, p_limit integer, p_offset integer, p_rmap jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
 SET statement_timeout TO '20s'
 SET work_mem TO '32MB'
AS $function$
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
    from sel s join public.price_reference_mat b on b.card_id = s.id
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
$function$;

revoke all on function public.browse_cards_priced(text, text, text, boolean, integer, integer, jsonb) from public, anon, authenticated;
grant execute on function public.browse_cards_priced(text, text, text, boolean, integer, integer, jsonb) to service_role;

select cron.schedule('price-reference-refresh', '40 * * * *', 'refresh materialized view concurrently public.price_reference_mat');
