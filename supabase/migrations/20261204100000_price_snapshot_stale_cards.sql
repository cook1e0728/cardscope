-- Price snapshot runs price the cards that went longest without a new reference price first (scripts/background-job.mjs price-snapshot).
-- Returns cards whose latest TCGdex-relayed snapshot (not the tcgapi-* rows) is older than p_before, oldest first.
-- price_snapshots keeps 16 days (migration 20261126120000; older days move to Storage), about 100k rows: one aggregate per run.
-- Cards with no row left in that window are not listed here; the normal round still reaches them.
-- The code skips the stale-first pass while this function does not exist (PostgREST 404), so it can be applied before or after the deploy.
-- Idempotent; no table or data change.

create or replace function public.price_snapshot_stale_cards(p_before date, p_limit integer default 20000)
 returns table (card_id text, last_date date)
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select s.card_id, max(s.snapshot_date) as last_date
    from public.price_snapshots s
   where s.variant not like 'tcgapi-%'
   group by s.card_id
  having max(s.snapshot_date) < p_before
   order by last_date, s.card_id
   limit least(greatest(p_limit, 1), 50000);
$function$
;

revoke all on function public.price_snapshot_stale_cards(date, integer) from public, anon, authenticated;
grant execute on function public.price_snapshot_stale_cards(date, integer) to service_role;

notify pgrst, 'reload schema';

-- Rollback: drop function public.price_snapshot_stale_cards(date, integer);
