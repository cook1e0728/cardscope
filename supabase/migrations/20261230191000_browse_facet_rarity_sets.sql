-- 篩選選項的稀有度數量，在瀏覽索引發布時就先算好（主庫）。回傳內容不變。可重複執行。
-- 不加新表：存在 browse_key_facets，kind = 'raws'，和既有的版本、語言數量同一個交易換新，所以不會比現在舊。
-- 不碰 browse_card_keys_mat 的索引。第二庫不套用：遊戲王的組合有五千多列，省不了多少。
-- 復原：supabase/rollback/20261230191000_browse_facet_rarity_sets.down.sql
-- 量測、內容比對與上線順序：docs/evidence/db-efficiency-5-20261230/README.md
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261230191000_browse_facet_rarity_sets.sql，避開每小時 :24～:27、:38～:43 與 23:37～00:30。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

-- 正在重建或發布的遊戲會握著同一把鎖。拿不到就整筆失敗，等它結束再跑：否則已經開跑的舊版發布會在這裡算完舊世代之後才換上新世代，留下過期的數量。
-- 不等待：每小時那個工作一次握好幾個遊戲的鎖，等它可能互等，反而讓發布被取消。
-- 瀏覽索引的狀態表和待發布表沒有外鍵，可能留著已從目錄刪掉的遊戲，發布照樣會處理，所以一起鎖。卡片有外鍵，一定在 tcg_games 裡。
do $$ declare g text; begin
  for g in select t.id from public.tcg_games t union select s.game_id from public.browse_key_state s union select p.game_id from public.browse_key_pending p order by 1 loop
    if not pg_try_advisory_xact_lock(hashtextextended('browse_keys:' || g, 0)) then raise exception '% 正在重建或發布瀏覽索引，這次完全沒有改動；等它結束再跑一次', g; end if;
  end loop;
end $$;

-- 同一張卡（同一個 gid）的所有版本合起來算一組寫法，組合相同的卡只存一列數量。
create or replace function public.browse_store_rarity_sets(p_game text, p_gen bigint)
 returns void
 language sql
 set search_path to ''
 set work_mem to '48MB'
as $function$
  delete from public.browse_key_facets where game_id = p_game and kind = 'raws';
  insert into public.browse_key_facets (game_id, region, kind, v, n)
  with scoped as (
    select f.region, coalesce(m.gid, m.id) as gid, m.raws::text as raws
    from public.browse_card_keys_mat m
    cross join lateral (select ''::text as region union select r.region from unnest(m.regions) as r(region) where r.region <> '') f
    where m.game_id = p_game and m.gen = p_gen
  ),
  -- 先把組合相同的卡併起來再展開，十萬組只要展開幾百次。
  lists as (select s.region, s.gid, array_agg(distinct s.raws) as l from scoped s group by s.region, s.gid),
  kinds as (select t.region, t.l, count(*) as n from lists t group by t.region, t.l)
  select p_game, k.region, 'raws', x.v, sum(k.n)::integer
  from kinds k
  cross join lateral (select coalesce(jsonb_agg(distinct u.raw), '[]')::text as v from unnest(k.l) as t(a) cross join lateral unnest(t.a::text[]) as u(raw)) x
  group by k.region, x.v;
$function$;
revoke all on function public.browse_store_rarity_sets(text, bigint) from public, anon, authenticated;
grant execute on function public.browse_store_rarity_sets(text, bigint) to service_role;

do $mig$
declare
  d text := pg_get_functiondef('public.browse_refresh_keys_publish(text)'::regprocedure);
  old_sql constant text := 'v_ms := v_pend.build_ms + ';
  new_sql constant text := 'perform public.browse_store_rarity_sets(p_game, v_pend.gen); v_ms := v_pend.build_ms + ';
begin
  if position('browse_store_rarity_sets' in d) > 0 then return; end if;
  if (length(d) - length(replace(d, old_sql, ''))) / length(old_sql) <> 1 then
    raise exception 'browse_refresh_keys_publish: 找不到唯一的插入位置，未修改';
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
  -- 發布時先算好的「稀有度寫法組合 → 卡數」，每個遊戲只有幾十到兩百列；沒有（還沒重建過）或指定世代時才逐張算。
  sets as materialized (
    select f.v, f.n from public.browse_key_facets f
    where p_gen is null and f.game_id = p_game and f.region = coalesce(p_region, '') and f.kind = 'raws'
  ),
  cards as materialized (
    select coalesce(k.gid, k.id) as gid, to_jsonb(k.raws) as raws
    from public.browse_card_keys_mat k
    where k.game_id = p_game and k.gen = coalesce(p_gen, (select s.gen from public.browse_key_state s where s.game_id = p_game))
      and (p_region is null or p_region = any(k.regions))
      and not exists (select 1 from sets)
    union all
    select s.v, s.v::jsonb from sets s
  ),
  gids as (select c.gid, coalesce(s.n, 1) as n from (select distinct c.gid from cards c) c left join sets s on s.v = c.gid),
  rv as (
    select distinct c.gid,
      case when mm.raw is not null then mm.code else nullif(btrim(u.raw), '') end as v
    from cards c
    cross join lateral jsonb_array_elements_text(c.raws) as u(raw)
    left join rmap mm on mm.raw = u.raw
  ),
  r as (select x.v, sum(g.n) as n from rv x join gids g on g.gid = x.gid where x.v is not null group by x.v)
  select jsonb_build_object(
    'rarity', coalesce((select jsonb_object_agg(r.v, r.n) from r), '{}'::jsonb)
      || coalesce((select jsonb_build_object('unknown', sum(g.n)) from gids g where not exists (select 1 from rv x where x.gid = g.gid and x.v is not null) having count(*) > 0), '{}'::jsonb),
    'region', coalesce((select jsonb_object_agg(f.v, f.n) from public.browse_key_facets f where f.game_id = p_game and f.region = coalesce(p_region, '') and f.kind = 'region'), '{}'::jsonb),
    'language', coalesce((select jsonb_object_agg(f.v, f.n) from public.browse_key_facets f where f.game_id = p_game and f.region = coalesce(p_region, '') and f.kind = 'language'), '{}'::jsonb),
    'unmapped', exists (
      select 1 from public.browse_key_raws w
      where w.game_id = p_game and w.region = coalesce(p_region, '')
        and not exists (select 1 from rmap mm where mm.raw = w.raw)));
$function$;

-- 先替目前的世代補一次，不必等下一次重建。
select public.browse_store_rarity_sets(s.game_id, s.gen) from public.browse_key_state s;

commit;

notify pgrst, 'reload schema';
