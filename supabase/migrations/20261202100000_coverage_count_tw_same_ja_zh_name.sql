-- 覆蓋率：name_zh 與 name_ja 相同時，若卡名來自台版官方卡表（metadata.displayNameLanguage = 'zh-TW'，例如七龍珠「孫悟空」）仍算有中文名（2026-12-02）。
-- 排球少年、黑白雙翼沒有中文版，同名仍不算。其餘內容與 20261201100000_coverage_exclude_same_ja_zh_name 相同。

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
          and (nullif(btrim(c.name_zh),'') is distinct from nullif(btrim(c.name_ja),'') or c.metadata->>'displayNameLanguage' = 'zh-TW')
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
             and (nullif(btrim(c.name_zh), '') is distinct from nullif(btrim(c.name_ja), '') or c.metadata->>'displayNameLanguage' = 'zh-TW')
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

-- 回滾：重新執行 20261201100000_coverage_exclude_same_ja_zh_name.sql。
