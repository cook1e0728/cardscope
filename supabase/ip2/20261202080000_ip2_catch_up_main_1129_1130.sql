-- 二庫補齊主庫 11-29～12-01 的四支 migration（遊戲王搬二庫前要先套，docs/YUGIOH_TO_IP2_PLAN.md「二庫結構要先補齊」）。
--   內容原封不動照抄下面四個檔案（最後加 notify pgrst 讓 API 立刻看得到新函式），都可重複套用；回滾方式見各段註解。
--   二庫 OpenAPI 比對（2026-11-30）：10 張目錄表欄位與主庫完全相同；缺的 RPC 只有 search_cards_by_rarity（card_hot_* 只在主庫，不用補）。

-- ===== 20261129090000_search_cards_by_rarity =====
-- 只搜稀有度（「BWR」「SAR 日版」）：回傳該稀有度的卡，不再要求加卡名。
--   * 兩個運算式索引（lower(rarity_code)、lower(rarity)）讓這類查詢走索引；目前沒有索引，每次都是 tcg_printings 全表掃描（約 71 MB）。
--     search_cards_ranked 的稀有度條件（lower(p.rarity_code) = any(...) or lower(p.rarity) = any(...)）也會用到同兩個索引。
--   * 新 RPC public.search_cards_by_rarity(p_rarities, p_region, p_limit, p_offset)：回傳形狀與 search_cards_ranked 相同
--     （matchedBy、matchedSeries、matchCount、groupCount、cards[]），讓伺服器沿用同一段後處理。
--     排序：系列發售日新到舊，再依系列代碼、卡號；同一 canonical_id 的 JP／TW／US 版本併成一張。
--   * 不新增表；索引預估各約 3～4 MB（約 10.5 萬筆 rarity_code、13.4 萬筆 rarity，鍵短）。
--
-- ===== 回滾 =====
--   drop function if exists public.search_cards_by_rarity(text[], text, integer, integer);
--   drop index if exists public.tcg_printings_rarity_code_lower_idx;
--   drop index if exists public.tcg_printings_rarity_lower_idx;

create index if not exists tcg_printings_rarity_code_lower_idx on public.tcg_printings (lower(rarity_code));
create index if not exists tcg_printings_rarity_lower_idx on public.tcg_printings (lower(rarity));

create or replace function public.search_cards_by_rarity(
  p_rarities text[],
  p_region text default null,
  p_limit integer default 40,
  p_offset integer default 0
)
returns jsonb
language sql
stable
set search_path to ''
set statement_timeout to '15s'
as $function$
  with params as (
    select coalesce(p_rarities, '{}'::text[]) as rarities
  ),
  -- 兩個條件各走一個索引再合併（OR 寫在同一個 where 也能 BitmapOr，這裡寫成 union 讓計畫更穩定）。
  hits as (
    select p.card_id, p.series_id, p.local_card_number
    from public.tcg_printings p, params pm
    where cardinality(pm.rarities) > 0 and lower(p.rarity_code) = any(pm.rarities) and (p_region is null or p.region = p_region)
    union
    select p.card_id, p.series_id, p.local_card_number
    from public.tcg_printings p, params pm
    where cardinality(pm.rarities) > 0 and lower(p.rarity) = any(pm.rarities) and (p_region is null or p.region = p_region)
  ),
  grouped as (
    select coalesce(c.canonical_id, c.id) as group_id,
           max(s.release_date) as rel,
           min(h.series_id) as series_id,
           min(h.local_card_number) as card_no
    from hits h
    join public.tcg_cards c on c.id = h.card_id
    left join public.tcg_series s on s.id = h.series_id
    group by coalesce(c.canonical_id, c.id)
  ),
  numbered as (
    select g.group_id, row_number() over (order by g.rel desc nulls last, g.series_id, g.card_no, g.group_id) as pos
    from grouped g
  ),
  top_groups as (
    select group_id, pos from numbered
    where pos > greatest(coalesce(p_offset, 0), 0)
      and pos <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 40), 1), 100)
  ),
  cards as (
    select c.*
    from public.tcg_cards c
    where c.id in (
      select k.id from public.tcg_cards k join top_groups g on k.canonical_id = g.group_id
      union
      select k.id from public.tcg_cards k join top_groups g on k.id = g.group_id)
  )
  select jsonb_build_object(
    'matchedBy', 'rarity',
    'matchedSeries', 0,
    'matchCount', (select count(*) from hits),
    'groupCount', (select count(*) from grouped),
    'cards', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', x.id, 'canonicalId', x.canonical_id, 'game', x.game_id, 'seriesId', x.series_id,
      'officialCardNumber', x.official_card_number, 'rarity', x.rarity, 'nameZh', x.name_zh,
      'nameJa', x.name_ja, 'nameEn', x.name_en, 'nameKo', x.name_ko, 'aliases', x.aliases, 'hit', true,
      'matchRank', 0,
      'metadata', jsonb_strip_nulls(jsonb_build_object('nameZhBasis', x.metadata->'nameZhBasis', 'numberStatus', x.metadata->'numberStatus')),
      'printings', coalesce((
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
          'id', p.id, 'cardId', p.card_id, 'seriesId', p.series_id, 'region', p.region, 'language', p.language,
          'localSetCode', p.local_set_code, 'localCardNumber', p.local_card_number, 'rarity', p.rarity,
          'rarityCode', p.rarity_code, 'rarityLabel', p.rarity_label, 'imageUrl', p.image_url,
          'sourceUrl', p.source_url, 'source', p.source, 'providerId', p.provider_id,
          'releaseDate', p.release_date, 'imageRehostRequired', p.image_rehost_required,
          'imageRightsStatus', p.image_rights_status, 'imageLicenseExpiresAt', p.image_license_expires_at,
          'metadata', jsonb_strip_nulls(jsonb_build_object(
            'variantKey', p.metadata->'variantKey', 'variantName', p.metadata->'variantName',
            'imageId', p.metadata->'imageId', 'rarityBeforeOfficial', p.metadata->'rarityBeforeOfficial', 'officialListing', p.metadata->'officialListing')))) order by p.id)
        from public.tcg_printings p where p.card_id = x.id), '[]'::jsonb),
      'images', coalesce((select jsonb_agg(jsonb_build_object('source', i.source, 'imageUrl', i.image_url, 'sourceUrl', i.source_url, 'language', i.language, 'isPrimary', i.is_primary, 'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)) from (select * from public.card_images i where i.card_id = x.id order by i.is_primary desc, i.fetched_at desc limit 3) i), '[]'::jsonb)))
      order by g.pos, x.id)
      from cards x join top_groups g on g.group_id = coalesce(x.canonical_id, x.id)), '[]'::jsonb));
$function$;

revoke all on function public.search_cards_by_rarity(text[], text, integer, integer) from public, anon, authenticated;
grant execute on function public.search_cards_by_rarity(text[], text, integer, integer) to service_role;

comment on function public.search_cards_by_rarity(text[], text, integer, integer) is
  'Cards (grouped by canonical id, newest series first) that have a printing with one of the given lower-cased rarity spellings; same JSON shape as search_cards_ranked. service_role only.';

-- ===== 20261129150000_browse_keys_cron_builds_stale =====
-- 每小時 :25 的排程 browse-keys-publish 改成「過期的遊戲先 build、再發布所有待發布世代」。
--   原因：伺服器經 PostgREST 呼叫 browse_refresh_keys_build，單一請求 20 秒上限；寶可夢 build 約 35 秒，必定失敗，
--   所以排程只有「發布」也沒東西可發布，鍵一直過期（2026-11-29 發現 5 個遊戲全過期，寶可夢稀有度瀏覽 29 秒）。
--   pg_cron 在資料庫內執行，沒有 20 秒上限（postgres 角色沒設 statement_timeout；build／publish 函式各自有上限）。
--   沒有過期的遊戲時只多一次 browse_keys_stale() 查詢，不多耗 IO。
--
-- ===== 回滾 =====
--   重新套用 20261028120000_browse_keys_publish_cron.sql 裡的 browse_publish_pending_keys()。

create or replace function public.browse_publish_pending_keys()
returns jsonb
language plpgsql
security definer
set search_path to ''
as $function$
declare
  g text;
  v_result jsonb := '[]'::jsonb;
begin
  for g in select s.g from unnest(public.browse_keys_stale()) as s(g)
           where not exists (select 1 from public.browse_key_pending p where p.game_id = s.g) order by 1 loop
    begin
      v_result := v_result || jsonb_build_array(public.browse_refresh_keys_build(g));
    exception when others then
      v_result := v_result || jsonb_build_array(jsonb_build_object('game', g, 'buildError', sqlerrm));
    end;
  end loop;
  for g in select p.game_id from public.browse_key_pending p order by 1 loop
    begin
      v_result := v_result || jsonb_build_array(public.browse_refresh_keys_publish(g));
    exception when others then
      v_result := v_result || jsonb_build_array(jsonb_build_object('game', g, 'error', sqlerrm));
    end;
  end loop;
  return v_result;
end;
$function$;

revoke all on function public.browse_publish_pending_keys() from public, anon, authenticated;

-- ===== 20261130160000_browse_publish_analyze_first =====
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

-- ===== 20261201100000_coverage_exclude_same_ja_zh_name（健康快照的中文名口徑和主庫一致）=====
-- 覆蓋率統計中，name_zh 與 name_ja 相同（例如排球少年、黑白雙翼未翻譯）不計為已補中文名（2026-12-01）。
-- 更新 public.catalog_health_snapshot 與 public.catalog_health_snapshot_v2 的 chinese_names 計算條件。

create or replace function public.catalog_health_snapshot()
 returns jsonb
 language sql
 stable
 set search_path to 'public'
as $function$
  with rarity_printing as (
    select distinct card_id from public.tcg_printings
    where nullif(btrim(coalesce(rarity,rarity_code,rarity_label)),'') is not null
  ), series_printing as (
    select distinct card_id from public.tcg_printings where series_id is not null
  ), image_url_cards as (
    select card_id from public.card_images where card_id is not null and image_url is not null
    union
    select card_id from public.tcg_printings where image_url is not null
  ), displayable_image_cards as (
    select card_id from public.card_images
    where card_id is not null and image_url is not null
      and image_rights_status in ('licensed','partner-provided','user-provided')
      and (image_license_expires_at is null or image_license_expires_at > now())
    union
    select card_id from public.tcg_printings
    where image_url is not null and image_rehost_required is not true
      and image_rights_status in ('licensed','partner-provided','user-provided')
      and (image_license_expires_at is null or image_license_expires_at > now())
  ), games as (
    select
      g.id,
      count(c.id) as cards,
      count(c.id) filter (
        where nullif(btrim(c.name_zh),'') is not null
          and nullif(btrim(c.name_zh),'') is distinct from nullif(btrim(c.name_ja),'')
      ) as chinese_names,
      count(c.id) filter (where nullif(btrim(c.rarity),'') is not null or rp.card_id is not null) as rarities,
      count(c.id) filter (where c.series_id is not null or sp.card_id is not null) as cards_with_series,
      count(c.id) filter (where iu.card_id is not null) as cards_with_image_urls,
      count(c.id) filter (where di.card_id is not null) as displayable_images
    from public.tcg_games g
    left join public.tcg_cards c on c.game_id=g.id
    left join rarity_printing rp on rp.card_id=c.id
    left join series_printing sp on sp.card_id=c.id
    left join image_url_cards iu on iu.card_id=c.id
    left join displayable_image_cards di on di.card_id=c.id
    group by g.id
  ), orphans as (
    select jsonb_build_object(
      'cardsWithoutCanonical',(select count(*) from public.tcg_cards where canonical_id is null),
      'printingsWithoutCard',(select count(*) from public.tcg_printings p where not exists (select 1 from public.tcg_cards c where c.id=p.card_id)),
      'imagesWithoutCard',(select count(*) from public.card_images i where i.card_id is null or not exists (select 1 from public.tcg_cards c where c.id=i.card_id)),
      'imagesWithoutCanonical',(select count(*) from public.card_images where canonical_id is null)
    ) value
  )
  select jsonb_build_object(
    'totalCards',coalesce((select sum(cards) from games),0),
    'games',coalesce((select jsonb_object_agg(id,jsonb_build_object(
      'cards',cards,'chineseNames',chinese_names,'rarities',rarities,
      'cardsWithSeries',cards_with_series,'cardsWithImageUrls',cards_with_image_urls,
      'displayableImages',displayable_images,'expectedCards',null,'completeness','未核定'
    )) from games),'{}'::jsonb),
    'orphans',(select value from orphans),
    'source','supabase-health-snapshot',
    'updatedAt',now()
  );
$function$;

create or replace function public.catalog_health_snapshot_v2(p_display_policies jsonb default '{}'::jsonb)
 returns jsonb
 language sql
 stable
 set search_path to 'public'
 set work_mem to '64MB'
 set statement_timeout to '45s'
as $function$
with printing_base as materialized (
  select p.card_id,
         p.rarity,
         p.rarity_code,
         p.rarity_label,
         p.series_id,
         p.image_url,
         p.image_rehost_required,
         p.image_license_expires_at,
         p.image_rights_status,
         case
           when p.source is not null then p.source
           else (select c.source from tcg_cards c where c.id = p.card_id)
         end as source
  from tcg_printings p
), printing_rollup as (
  select card_id,
         count(*) as total,
         bool_or(nullif(btrim(coalesce(rarity, rarity_code, rarity_label)), '') is not null) as rarity,
         bool_or(series_id is not null) as series,
         bool_or(nullif(btrim(image_url), '') is not null) as has_url,
         bool_or(
           nullif(btrim(image_url), '') is not null
           and not coalesce(image_rehost_required, false)
           and (image_license_expires_at is null or image_license_expires_at > now())
           and (p_display_policies ->> source) in ('risk-accepted', 'rights-approved')
           and (
             coalesce(image_rights_status, 'not-provided') in ('licensed', 'partner-provided', 'user-provided')
             or (
               coalesce(image_rights_status, 'not-provided') = 'not-provided'
               and p_display_policies ->> source = 'risk-accepted'
             )
           )
         ) as eligible,
         bool_or(
           nullif(btrim(image_url), '') is not null
           and not coalesce(image_rehost_required, false)
           and (image_license_expires_at is null or image_license_expires_at > now())
           and (p_display_policies ->> source) in ('risk-accepted', 'rights-approved')
           and coalesce(image_rights_status, 'not-provided') in ('licensed', 'partner-provided', 'user-provided')
         ) as explicit_rights,
         count(*) filter (
           where nullif(btrim(image_url), '') is not null
             and not coalesce((p_display_policies ? source), false)
         ) as unmapped,
         count(*) filter (where nullif(btrim(image_url), '') is not null) as image_urls,
         count(*) filter (
           where nullif(btrim(image_url), '') is not null
             and not coalesce(image_rehost_required, false)
             and (image_license_expires_at is null or image_license_expires_at > now())
             and (p_display_policies ->> source) in ('risk-accepted', 'rights-approved')
             and (
               coalesce(image_rights_status, 'not-provided') in ('licensed', 'partner-provided', 'user-provided')
               or (
                 coalesce(image_rights_status, 'not-provided') = 'not-provided'
                 and p_display_policies ->> source = 'risk-accepted'
               )
             )
         ) as image_eligible
  from printing_base
  group by card_id
), image_rollup as (
  select card_id,
         bool_or(nullif(btrim(image_url), '') is not null) as has_url,
         bool_or(
           nullif(btrim(image_url), '') is not null
           and (image_license_expires_at is null or image_license_expires_at > now())
           and (p_display_policies ->> source) in ('risk-accepted', 'rights-approved')
           and (
             coalesce(image_rights_status, 'not-provided') in ('licensed', 'partner-provided', 'user-provided')
             or (
               coalesce(image_rights_status, 'not-provided') = 'not-provided'
               and p_display_policies ->> source = 'risk-accepted'
             )
           )
         ) as eligible,
         bool_or(
           nullif(btrim(image_url), '') is not null
           and (image_license_expires_at is null or image_license_expires_at > now())
           and (p_display_policies ->> source) in ('risk-accepted', 'rights-approved')
           and coalesce(image_rights_status, 'not-provided') in ('licensed', 'partner-provided', 'user-provided')
         ) as explicit_rights,
         count(*) filter (
           where nullif(btrim(image_url), '') is not null
             and not coalesce((p_display_policies ? source), false)
         ) as unmapped
  from card_images
  group by card_id
), games as materialized (
  select g.id,
         count(c.id) as cards,
         count(c.id) filter (
           where nullif(btrim(c.name_zh), '') is not null
             and nullif(btrim(c.name_zh), '') is distinct from nullif(btrim(c.name_ja), '')
         ) as chinese_names,
         count(c.id) filter (where nullif(btrim(c.rarity), '') is not null or coalesce(p.rarity, false)) as rarities,
         count(c.id) filter (where c.series_id is not null or coalesce(p.series, false)) as series,
         count(c.id) filter (where coalesce(p.total, 0) > 0) as with_printings,
         count(c.id) filter (where coalesce(i.has_url, false) or coalesce(p.has_url, false)) as urls,
         count(c.id) filter (where coalesce(i.eligible, false) or coalesce(p.eligible, false)) as eligible,
         count(c.id) filter (where coalesce(i.explicit_rights, false) or coalesce(p.explicit_rights, false)) as explicit_rights,
         count(c.id) filter (
           where (coalesce(i.eligible, false) or coalesce(p.eligible, false))
             and not (coalesce(i.explicit_rights, false) or coalesce(p.explicit_rights, false))
         ) as risk_only,
         coalesce(sum(p.total), 0) as printings,
         coalesce(sum(p.image_urls), 0) as printing_urls,
         coalesce(sum(p.image_eligible), 0) as printing_eligible,
         coalesce(sum(coalesce(i.unmapped, 0) + coalesce(p.unmapped, 0)), 0) as unmapped
  from tcg_games g
  left join tcg_cards c on c.game_id = g.id
  left join image_rollup i on i.card_id = c.id
  left join printing_rollup p on p.card_id = c.id
  group by g.id
)
select jsonb_build_object(
  'source', 'supabase-health-snapshot-v2',
  'updatedAt', now(),
  'snapshotAt', now(),
  'totalCards', coalesce((select sum(cards) from games), 0),
  'totalPrintings', coalesce((select sum(printings) from games), 0),
  'metricStatus', jsonb_build_object('images', 'per-source-policy', 'cards', 'observed-physical-cards'),
  'imageLoadSample', jsonb_build_object('status', 'not-sampled', 'sampleSize', 0, 'successRate', null, 'sampledAt', null),
  'games', (
    select jsonb_object_agg(id, jsonb_build_object(
      'cards', cards,
      'chineseNames', chinese_names,
      'rarities', rarities,
      'cardsWithSeries', series,
      'cardsWithPrintings', with_printings,
      'cardsWithImageUrls', urls,
      'displayableImages', eligible,
      'cardsWithDisplayableImages', eligible,
      'cardsWithExplicitRightsImages', explicit_rights,
      'cardsDisplayableOnlyByRiskAcceptance', risk_only,
      'totalPrintings', printings,
      'printingsWithImageUrls', printing_urls,
      'printingsWithDisplayableImages', printing_eligible,
      'unmappedImageUrlRecords', unmapped,
      'expectedCards', null,
      'completeness', '未核定'
    ))
    from games
  ),
  'orphans', jsonb_build_object(
    'cardsWithoutCanonical', (select count(*) from tcg_cards where canonical_id is null),
    'printingsWithoutCard', (select count(*) from tcg_printings p where not exists (select 1 from tcg_cards c where c.id = p.card_id)),
    'imagesWithoutCard', (select count(*) from card_images i where not exists (select 1 from tcg_cards c where c.id = i.card_id)),
    'imagesWithoutCanonical', (select count(*) from card_images where canonical_id is null)
  )
);
$function$;

revoke all on function public.catalog_health_snapshot() from public, anon, authenticated;
grant execute on function public.catalog_health_snapshot() to service_role;

revoke all on function public.catalog_health_snapshot_v2(jsonb) from public, anon, authenticated;
grant execute on function public.catalog_health_snapshot_v2(jsonb) to service_role;

-- 回滾：移除兩函式中「and nullif(btrim(c.name_zh), '') is distinct from nullif(btrim(c.name_ja), '')」條件並執行 create or replace function 即可還原（參考 supabase/ip2/20261114120000_ip2_catalog_schema.sql）。

notify pgrst, 'reload schema';
