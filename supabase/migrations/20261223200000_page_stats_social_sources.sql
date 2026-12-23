-- Count page opens that came from our own social links (utm_source) next to the page kinds. Idempotent.
-- Only the key list of page_stats_add changes (from 20261112130000): from-instagram, from-threads, from-facebook.
-- These overlap the page kinds (one open adds 1 to its kind and 1 to its source), so do not add them into a day's total.
-- Growth: at most 3 more small integers in the one row per day, about 60 bytes. Still totals only, no personal data.
create or replace function public.page_stats_add(p_day date, p_counts jsonb)
 returns void
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_counts jsonb;
begin
  if p_day is null or jsonb_typeof(p_counts) is distinct from 'object' then
    raise exception 'page_stats_add needs a date and a json object';
  end if;
  select coalesce(jsonb_object_agg(e.key, greatest((e.value #>> '{}')::bigint, 0)), '{}'::jsonb) into v_counts
    from jsonb_each(p_counts) e
   where e.key in ('home', 'game', 'series', 'card', 'search', 'other', 'bot', 'from-instagram', 'from-threads', 'from-facebook');
  insert into public.page_stats_daily as t (day, counts, updated_at)
  values (p_day, v_counts, now())
  on conflict (day) do update
    set counts = (select coalesce(jsonb_object_agg(k, coalesce((t.counts ->> k)::bigint, 0) + coalesce((v_counts ->> k)::bigint, 0)), '{}'::jsonb)
                    from (select jsonb_object_keys(t.counts) as k union select jsonb_object_keys(v_counts)) ks),
        updated_at = now();
end;
$function$
;

revoke all on function public.page_stats_add(date, jsonb) from public, anon, authenticated;
grant execute on function public.page_stats_add(date, jsonb) to service_role;

comment on table public.page_stats_daily is 'F4: page opens per Asia/Taipei day by kind (home, game, series, card, search, other, bot), plus from-instagram, from-threads and from-facebook for opens through our social links (already included in the kinds). Totals only, no personal data. Written by page_stats_add() from the server with the service role.';
