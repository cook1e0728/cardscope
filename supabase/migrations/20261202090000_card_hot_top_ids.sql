-- Yu-Gi-Oh! moves to the second project (docs/YUGIOH_TO_IP2_PLAN.md): card_hot_top joins the main project's tcg_cards, so cards stored in the second project drop out of the ranking.
-- card_hot_top_ids returns only the ranked card ids (same window and threshold rules as card_hot_top); /api/hot-cards then reads names, series and image per project by card id.
-- Counts are deliberately not returned, same as card_hot_top. Main project only (card_hot_daily lives there). Idempotent; no table or data change, no size effect.
-- The code falls back to card_hot_top while this function does not exist yet (PostgREST 404), so it can be applied before or after the deploy.

create or replace function public.card_hot_top_ids(p_days integer default 7, p_limit integer default 12, p_min integer default 3)
 returns table (card_id text)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select e.key
    from public.card_hot_daily d
   cross join lateral jsonb_each(d.counts) e
   where d.day > (now() at time zone 'Asia/Taipei')::date - greatest(p_days, 1)
   group by e.key
  having sum((e.value #>> '{}')::bigint) >= greatest(p_min, 1)
   order by sum((e.value #>> '{}')::bigint) desc, e.key
   limit least(greatest(p_limit, 1), 50);
$function$
;

revoke all on function public.card_hot_top_ids(integer, integer, integer) from public, anon, authenticated;
grant execute on function public.card_hot_top_ids(integer, integer, integer) to service_role;

notify pgrst, 'reload schema';

-- Rollback: drop function public.card_hot_top_ids(integer, integer, integer);
