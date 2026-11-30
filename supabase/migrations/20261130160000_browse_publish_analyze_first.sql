-- browse_refresh_keys_publish 先 analyze 再算 raws／facets。
--   原因：pg_cron（20261129150000）在同一個交易裡 build 完立刻 publish，新世代的列還沒進統計，
--   facets 查詢估錯列數而逾時（statement_timeout 90s）；整個交易回滾，留下 5.7 萬列死列，browse_card_keys_mat 一路膨脹到 60 MB，
--   寶可夢瀏覽鍵也從 2026-11-30 10:25 起停在舊世代。實測：統計更新後 publish 約 4 秒。
--
-- ===== 回滾 =====
--   重新套用前一版 browse_refresh_keys_publish（拿掉 analyze 那一行即可）。

CREATE OR REPLACE FUNCTION public.browse_refresh_keys_publish(p_game text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '90s'
 SET work_mem TO '48MB'
AS $function$
declare
  v_pend public.browse_key_pending%rowtype;
  v_t0 timestamptz := clock_timestamp();
  v_ms integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('browse_keys:' || p_game, 0));
  select * into v_pend from public.browse_key_pending p where p.game_id = p_game;
  if not found then raise exception 'BROWSE_KEYS_NOTHING_BUILT %', p_game; end if;
  -- 剛 build 的整份新世代（寶可夢 5.7 萬列）還沒進統計時，下面的 facets 查詢會估錯列數而超過 90 秒（2026-11-30 11:25 起每小時失敗）。先更新統計。
  analyze public.browse_card_keys_mat;

  delete from public.browse_key_raws where game_id = p_game;
  insert into public.browse_key_raws (game_id, region, raw)
  select p_game, '', r.raw from public.browse_card_keys_mat m cross join lateral unnest(m.raws) as r(raw) where m.game_id = p_game and m.gen = v_pend.gen group by r.raw;
  insert into public.browse_key_raws (game_id, region, raw)
  select p_game, x.region, r.raw
  from public.browse_card_keys_mat m
  cross join lateral unnest(m.regions) as x(region)
  cross join lateral unnest(m.raws) as r(raw)
  where m.game_id = p_game and m.gen = v_pend.gen
  group by x.region, r.raw;

  delete from public.browse_key_facets where game_id = p_game;
  insert into public.browse_key_facets (game_id, region, kind, v, n)
  with cards as (
    select coalesce(m.gid, m.id) as gid, m.regions, m.langs from public.browse_card_keys_mat m where m.game_id = p_game and m.gen = v_pend.gen
  ),
  filters as (
    select ''::text as region
    union
    select r.region from cards c cross join lateral unnest(c.regions) as r(region) where r.region <> ''
  ),
  scoped as (
    select f.region as flt, c.gid, c.regions, c.langs from filters f join cards c on f.region = '' or f.region = any(c.regions)
  ),
  vals as (
    select s.flt, 'region'::text as kind, s.gid, u.v from scoped s cross join lateral unnest(s.regions) as u(v) where u.v <> ''
    union
    select s.flt, 'language'::text, s.gid, u.v from scoped s cross join lateral unnest(s.langs) as u(v) where u.v <> ''
  ),
  cnt as (select x.flt, x.kind, x.v, count(*)::integer as n from vals x group by x.flt, x.kind, x.v),
  tot as (select d.flt, count(*)::integer as n from (select distinct s.flt, s.gid from scoped s) d group by d.flt),
  have as (select d.flt, d.kind, count(*)::integer as n from (select distinct x.flt, x.kind, x.gid from vals x) d group by d.flt, d.kind),
  unk as (
    select t.flt, k.kind, 'unknown'::text as v, (t.n - coalesce(h.n, 0)) as n
    from tot t cross join (values ('region'), ('language')) as k(kind)
    left join have h on h.flt = t.flt and h.kind = k.kind
    where t.n - coalesce(h.n, 0) > 0
  )
  select p_game, a.flt, a.kind, a.v, a.n from (select * from cnt union all select * from unk) a;

  v_ms := v_pend.build_ms + (extract(epoch from clock_timestamp() - v_t0) * 1000)::integer;
  insert into public.browse_key_state as s (game_id, gen, refreshed_at, card_count, refresh_ms)
  values (p_game, v_pend.gen, now(), v_pend.card_count, v_ms)
  on conflict (game_id) do update set gen = excluded.gen, refreshed_at = excluded.refreshed_at, card_count = excluded.card_count, refresh_ms = excluded.refresh_ms;
  delete from public.browse_key_changes where id = any(v_pend.seen);
  delete from public.browse_card_keys_mat m where m.game_id = p_game and m.gen <> v_pend.gen;
  delete from public.browse_key_pending where game_id = p_game;
  analyze public.browse_card_keys_mat;
  return jsonb_build_object('game', p_game, 'gen', v_pend.gen, 'cards', v_pend.card_count, 'ms', v_ms);
end;
$function$;
