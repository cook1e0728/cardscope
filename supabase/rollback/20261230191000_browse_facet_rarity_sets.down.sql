-- 復原 supabase/migrations/20261230191000_browse_facet_rarity_sets.sql（主庫）。可重複執行。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

-- 正在重建或發布的遊戲會握著同一把鎖。拿不到就整筆失敗，等它結束再跑：否則已經開跑的發布會找不到被移除的函式而失敗。
-- 不等待：每小時那個工作一次握好幾個遊戲的鎖，等它可能互等，反而讓發布被取消。
-- 瀏覽索引的狀態表和待發布表沒有外鍵，可能留著已從目錄刪掉的遊戲，發布照樣會處理，所以一起鎖。卡片有外鍵，一定在 tcg_games 裡。
do $$ declare g text; begin
  for g in select t.id from public.tcg_games t union select s.game_id from public.browse_key_state s union select p.game_id from public.browse_key_pending p order by 1 loop
    if not pg_try_advisory_xact_lock(hashtextextended('browse_keys:' || g, 0)) then raise exception '% 正在重建或發布瀏覽索引，這次完全沒有改動；等它結束再跑一次', g; end if;
  end loop;
end $$;

do $mig$
declare
  d text := pg_get_functiondef('public.browse_refresh_keys_publish(text)'::regprocedure);
  old_sql constant text := 'perform public.browse_store_rarity_sets(p_game, v_pend.gen); v_ms := v_pend.build_ms + ';
  new_sql constant text := 'v_ms := v_pend.build_ms + ';
begin
  if position('browse_store_rarity_sets' in d) = 0 then return; end if;
  if (length(d) - length(replace(d, old_sql, ''))) / length(old_sql) <> 1 then
    raise exception 'browse_refresh_keys_publish: 找不到要復原的位置，未修改';
  end if;
  execute replace(d, old_sql, new_sql);
end
$mig$;

CREATE OR REPLACE FUNCTION public.browse_cards_facets_mat(p_game text, p_region text, p_rmap jsonb, p_gen bigint DEFAULT NULL::bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
 SET statement_timeout TO '20s'
 SET work_mem TO '32MB'
AS $function$
  with rmap as (
    select m.raw, m.code
    from jsonb_to_recordset(coalesce(p_rmap, '[]'::jsonb)) as m(raw text, code text)
  ),
  cards as materialized (
    select coalesce(k.gid, k.id) as gid, k.raws
    from public.browse_card_keys_mat k
    where k.game_id = p_game and k.gen = coalesce(p_gen, (select s.gen from public.browse_key_state s where s.game_id = p_game))
      and (p_region is null or p_region = any(k.regions))
  ),
  gids as (select distinct c.gid from cards c),
  rv as (
    select distinct c.gid,
      case when mm.raw is not null then mm.code else nullif(btrim(u.raw), '') end as v
    from cards c
    cross join lateral unnest(c.raws) as u(raw)
    left join rmap mm on mm.raw = u.raw
  ),
  r as (select x.v, count(*) as n from rv x where x.v is not null group by x.v)
  select jsonb_build_object(
    'rarity', coalesce((select jsonb_object_agg(r.v, r.n) from r), '{}'::jsonb)
      || coalesce((select jsonb_build_object('unknown', count(*)) from gids g where not exists (select 1 from rv x where x.gid = g.gid and x.v is not null) having count(*) > 0), '{}'::jsonb),
    'region', coalesce((select jsonb_object_agg(f.v, f.n) from public.browse_key_facets f where f.game_id = p_game and f.region = coalesce(p_region, '') and f.kind = 'region'), '{}'::jsonb),
    'language', coalesce((select jsonb_object_agg(f.v, f.n) from public.browse_key_facets f where f.game_id = p_game and f.region = coalesce(p_region, '') and f.kind = 'language'), '{}'::jsonb),
    'unmapped', exists (
      select 1 from public.browse_key_raws w
      where w.game_id = p_game and w.region = coalesce(p_region, '')
        and not exists (select 1 from rmap mm where mm.raw = w.raw)));
$function$;

drop function if exists public.browse_store_rarity_sets(text, bigint);
delete from public.browse_key_facets where kind = 'raws';

commit;

notify pgrst, 'reload schema';
