-- 資料庫效率：把主庫第一批值得搬的三支搬到第二庫 cardscope-ip2（kcqtmmurmggitbivonll；遊戲王、UNION ARENA）。回傳內容不變，可重複執行。
-- 復原：supabase/rollback/20261225200000_ip2_db_efficiency.down.sql
-- 量測與內容比對：docs/evidence/db-efficiency-2-20261225/README.md
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/ip2/20261225200000_db_efficiency.sql --db ip2，避開每小時 :25 的同步。與主庫的兩批互不相依。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is not null then raise exception '這份只給第二庫 cardscope-ip2 用（要加 --db ip2）'; end if;
end $$;

-- 1. 每小時的檢查：每個遊戲只問一次要不要重建，不再每張卡各問一次。tcg_cards.game_id 有外鍵，所以遊戲清單相同。
create or replace function public.browse_keys_stale() returns text[] language plpgsql stable set search_path to '' as $function$
begin
  return (select coalesce(array_agg(g.id order by g.id), '{}')
    from public.tcg_games g
    where exists (select 1 from public.tcg_cards c where c.game_id = g.id)
      and not public.browse_keys_fresh(g.id));
end $function$;

-- 2. 卡片頁：帶 SET 的 SQL 函式每次呼叫都重新規劃。改成 plpgsql 沿用計畫，查詢內容一字未改。
--    第二庫沒有 card_other_versions，所以不能直接用主庫的版本。
CREATE OR REPLACE FUNCTION public.get_card_detail(p_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
  with direct as (
    select id from (
      select c.id from public.tcg_cards c where c.id = p_id
      union
      select c.id from public.tcg_cards c where c.canonical_id = p_id
    ) d
    limit 100
  ),
  sibling as (
    select c.id
    from public.tcg_cards c
    where c.canonical_id in (
        select k.canonical_id from public.tcg_cards k
        where k.id in (select id from direct) and k.canonical_id is not null and k.canonical_id <> p_id)
      and c.id not in (select id from direct)
    limit 100
  ),
  cards as (
    select c.* from public.tcg_cards c where c.id in (select id from direct union all select id from sibling)
  ),
  printings as (
    select p.* from public.tcg_printings p where p.card_id in (select id from cards)
  )
  select jsonb_build_object(
    'cards', coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'canonicalId', c.canonical_id, 'game', c.game_id, 'seriesId', c.series_id,
      'officialCardNumber', c.official_card_number, 'rarity', c.rarity, 'nameZh', c.name_zh, 'nameJa', c.name_ja,
      'nameEn', c.name_en, 'nameKo', c.name_ko, 'aliases', c.aliases, 'metadata', c.metadata,
      'printings', coalesce((select jsonb_agg(jsonb_build_object(
          'id', p.id, 'cardId', p.card_id, 'seriesId', p.series_id, 'region', p.region, 'language', p.language,
          'localSetCode', p.local_set_code, 'localCardNumber', p.local_card_number, 'rarity', p.rarity,
          'rarityCode', p.rarity_code, 'rarityLabel', p.rarity_label, 'imageUrl', p.image_url,
          'sourceUrl', p.source_url, 'source', p.source, 'providerId', p.provider_id,
          'releaseDate', p.release_date, 'imageRehostRequired', p.image_rehost_required,
          'imageRightsStatus', p.image_rights_status, 'imageLicenseExpiresAt', p.image_license_expires_at,
          'metadata', p.metadata, 'createdAt', p.created_at, 'updatedAt', p.updated_at) order by p.id)
        from printings p where p.card_id = c.id), '[]'::jsonb), 'images', coalesce((select jsonb_agg(jsonb_build_object('source', i.source, 'imageUrl', i.image_url, 'sourceUrl', i.source_url, 'language', i.language, 'isPrimary', i.is_primary, 'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)) from (select * from public.card_images i where i.card_id = c.id order by i.is_primary desc, i.fetched_at desc limit 3) i), '[]'::jsonb)) order by c.id)
      from cards c), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'game', s.game_id, 'officialCode', s.official_code, 'nameZh', s.name_zh, 'nameJa', s.name_ja,
      'nameEn', s.name_en, 'nameKo', s.name_ko, 'region', s.region, 'releaseDate', s.release_date) order by s.id)
      from public.tcg_series s
      where s.id in (select series_id from printings union select series_id from cards)), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
      'id', g.id, 'nameZh', g.name_zh, 'nameJa', g.name_ja, 'nameEn', g.name_en, 'nameKo', g.name_ko) order by g.id)
      from public.tcg_games g where g.id in (select game_id from cards)), '[]'::jsonb))
  );
end;
$function$;

-- 3. 系列頁：組 json 而不是 jsonb。只有鍵的排列順序不同，解析後內容相同。
drop function if exists public.browse_series_cards(text, text);
CREATE FUNCTION public.browse_series_cards(p_game text, p_series text)
 RETURNS json
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with printings as (
    select p.* from public.tcg_printings p where p.series_id = p_series
  ),
  cards as (
    select c.* from public.tcg_cards c
    where c.game_id = p_game and c.id in (select card_id from printings)
  ),
  groups as (
    select distinct coalesce(c.canonical_id, c.id) as group_id from cards c
  ),
  siblings as (
    select k.id, g.group_id from groups g join public.tcg_cards k on k.canonical_id = g.group_id
    union
    select k.id, g.group_id from groups g join public.tcg_cards k on k.id = g.group_id
  )
  select json_build_object(
    'printings', coalesce((select json_agg(json_build_object(
        'id', p.id, 'cardId', p.card_id, 'seriesId', p.series_id, 'region', p.region, 'language', p.language,
        'localSetCode', p.local_set_code, 'localCardNumber', p.local_card_number, 'rarity', p.rarity,
        'rarityCode', p.rarity_code, 'rarityLabel', p.rarity_label, 'imageUrl', p.image_url,
        'sourceUrl', p.source_url, 'source', p.source, 'providerId', p.provider_id,
        'releaseDate', p.release_date, 'imageRehostRequired', p.image_rehost_required,
        'imageRightsStatus', p.image_rights_status, 'imageLicenseExpiresAt', p.image_license_expires_at,
        'metadata', json_strip_nulls(json_build_object(
          'variantKey', p.metadata->'variantKey', 'variantName', p.metadata->'variantName',
          'imageId', p.metadata->'imageId', 'rarityBeforeOfficial', p.metadata->'rarityBeforeOfficial', 'officialListing', p.metadata->'officialListing')),
        'createdAt', p.created_at, 'updatedAt', p.updated_at)
      order by p.local_card_number, p.id) from printings p), '[]'::json),
    'cards', coalesce((select json_agg(json_build_object(
        'id', c.id, 'canonicalId', c.canonical_id, 'game', c.game_id, 'seriesId', c.series_id,
        'officialCardNumber', c.official_card_number, 'rarity', c.rarity, 'nameZh', c.name_zh, 'nameJa', c.name_ja,
        'nameEn', c.name_en, 'nameKo', c.name_ko, 'aliases', c.aliases, 'metadata', json_strip_nulls(json_build_object('nameZhBasis', c.metadata->'nameZhBasis', 'numberStatus', c.metadata->'numberStatus')), 'source', c.source,
        'providerId', c.provider_id, 'createdAt', c.created_at, 'updatedAt', c.updated_at)
      order by c.official_card_number, (c.metadata->>'officialListPosition')::integer, c.id) from cards c), '[]'::json),
    'images', coalesce((select json_agg(json_build_object(
        'id', i.id, 'cardId', i.card_id, 'language', i.language, 'source', i.source, 'imageUrl', i.image_url,
        'sourceUrl', i.source_url, 'isPrimary', i.is_primary, 'fetchedAt', i.fetched_at,
        'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)
      order by i.card_id, i.is_primary desc, i.fetched_at desc)
      from public.card_images i where i.card_id in (select id from cards)), '[]'::json),
    'siblingImages', coalesce((select json_agg(json_build_object(
        'groupId', s.group_id, 'cardId', i.card_id, 'language', i.language, 'source', i.source, 'imageUrl', i.image_url,
        'sourceUrl', i.source_url, 'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)
      order by s.group_id, i.is_primary desc, i.fetched_at desc, i.card_id)
      from siblings s join public.card_images i on i.card_id = s.id
      where s.id not in (select id from cards) and i.image_url is not null), '[]'::json));
$function$;
revoke all on function public.browse_series_cards(text, text) from public, anon, authenticated;
grant execute on function public.browse_series_cards(text, text) to service_role;

notify pgrst, 'reload schema';
commit;
