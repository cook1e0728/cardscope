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
    limit 300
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
