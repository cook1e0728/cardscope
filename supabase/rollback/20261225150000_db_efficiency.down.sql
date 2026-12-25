-- 復原 20261225150000_db_efficiency.sql：函式定義取自套用前的正式庫（2026-12-25 唯讀匯出）。可重複執行。
begin;
set local lock_timeout = '3s';
select cron.schedule('price-reference-refresh', '40 * * * *', 'refresh materialized view concurrently public.price_reference_mat');
drop function if exists public.price_reference_refresh();
drop table if exists public.price_reference_state;
drop statistics if exists public.tcg_printings_source_region_set_stat;
analyze public.tcg_printings;

drop function if exists public.browse_series_cards(text, text);
CREATE OR REPLACE FUNCTION public.browse_series_cards(p_game text, p_series text)
 RETURNS jsonb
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
  select jsonb_build_object(
    'printings', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'cardId', p.card_id, 'seriesId', p.series_id, 'region', p.region, 'language', p.language,
        'localSetCode', p.local_set_code, 'localCardNumber', p.local_card_number, 'rarity', p.rarity,
        'rarityCode', p.rarity_code, 'rarityLabel', p.rarity_label, 'imageUrl', p.image_url,
        'sourceUrl', p.source_url, 'source', p.source, 'providerId', p.provider_id,
        'releaseDate', p.release_date, 'imageRehostRequired', p.image_rehost_required,
        'imageRightsStatus', p.image_rights_status, 'imageLicenseExpiresAt', p.image_license_expires_at,
        'metadata', jsonb_strip_nulls(jsonb_build_object(
          'variantKey', p.metadata->'variantKey', 'variantName', p.metadata->'variantName',
          'imageId', p.metadata->'imageId', 'rarityBeforeOfficial', p.metadata->'rarityBeforeOfficial', 'officialListing', p.metadata->'officialListing')),
        'createdAt', p.created_at, 'updatedAt', p.updated_at)
      order by p.local_card_number, p.id) from printings p), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'canonicalId', c.canonical_id, 'game', c.game_id, 'seriesId', c.series_id,
        'officialCardNumber', c.official_card_number, 'rarity', c.rarity, 'nameZh', c.name_zh, 'nameJa', c.name_ja,
        'nameEn', c.name_en, 'nameKo', c.name_ko, 'aliases', c.aliases, 'metadata', jsonb_strip_nulls(jsonb_build_object('nameZhBasis', c.metadata->'nameZhBasis', 'numberStatus', c.metadata->'numberStatus')), 'source', c.source,
        'providerId', c.provider_id, 'createdAt', c.created_at, 'updatedAt', c.updated_at)
      order by c.official_card_number, (c.metadata->>'officialListPosition')::integer, c.id) from cards c), '[]'::jsonb),
    'images', coalesce((select jsonb_agg(jsonb_build_object(
        'id', i.id, 'cardId', i.card_id, 'language', i.language, 'source', i.source, 'imageUrl', i.image_url,
        'sourceUrl', i.source_url, 'isPrimary', i.is_primary, 'fetchedAt', i.fetched_at,
        'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)
      order by i.card_id, i.is_primary desc, i.fetched_at desc)
      from public.card_images i where i.card_id in (select id from cards)), '[]'::jsonb),
    'siblingImages', coalesce((select jsonb_agg(jsonb_build_object(
        'groupId', s.group_id, 'cardId', i.card_id, 'language', i.language, 'source', i.source, 'imageUrl', i.image_url,
        'sourceUrl', i.source_url, 'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)
      order by s.group_id, i.is_primary desc, i.fetched_at desc, i.card_id)
      from siblings s join public.card_images i on i.card_id = s.id
      where s.id not in (select id from cards) and i.image_url is not null), '[]'::jsonb));
$function$;
revoke all on function public.browse_series_cards(text, text) from public, anon, authenticated;
grant execute on function public.browse_series_cards(text, text) to service_role;

CREATE OR REPLACE FUNCTION public.browse_keys_stale()
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (select coalesce(array_agg(g.game_id order by g.game_id), '{}')
    from (select distinct c.game_id from public.tcg_cards c where c.game_id is not null) g
    where not public.browse_keys_fresh(g.game_id));
end;
$function$;

CREATE OR REPLACE FUNCTION public.price_movers(p_days integer DEFAULT 14, p_min numeric DEFAULT 5, p_limit integer DEFAULT 20)
 RETURNS TABLE(direction text, card_id text, variant text, currency text, from_date date, from_amount numeric, to_date date, to_amount numeric, change_percent numeric, name_zh text, name_ja text, card_number text, series_code text, series_name text, image_url text, name_en text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  with pairs as (
    select distinct on (l.card_id) l.card_id, l.variant, l.currency, f.snapshot_date as from_date, f.amount as from_amount, l.snapshot_date as to_date, l.amount as to_amount
    from (select distinct on (s.card_id, s.variant) s.* from public.price_snapshots s
          -- 2026-12-20：最新一筆要在 5 天內（正常每 0～4 天更新一次）；停更的卡不能拿一週前的價當「現在」上榜。
          where s.provider = 'cardmarket' and s.snapshot_date >= current_date - 5
          order by s.card_id, s.variant, s.snapshot_date desc) l
    cross join lateral (
      select b.snapshot_date, b.amount from public.price_snapshots b
      where b.card_id = l.card_id and b.provider = 'cardmarket' and b.variant = l.variant and b.currency = l.currency
      order by (b.snapshot_date <= current_date - greatest(p_days, 1)) desc, case when b.snapshot_date <= current_date - greatest(p_days, 1) then b.snapshot_date end desc nulls last, b.snapshot_date asc
      limit 1) f
    cross join lateral (
      select c.amount from public.price_snapshots c
      where c.card_id = l.card_id and c.provider = 'cardmarket' and c.variant = l.variant and c.currency = l.currency
        and c.snapshot_date > f.snapshot_date and c.snapshot_date < l.snapshot_date
      order by c.snapshot_date desc limit 1) prev
    where sign(prev.amount - f.amount) = sign(l.amount - f.amount)
      and l.card_id not in (select public.price_products_shared(null))
      and l.snapshot_date - f.snapshot_date >= 7 and least(f.amount, l.amount) >= p_min and f.amount > 0
      -- 2026-12-20：Cardmarket 冷門老卡的趨勢價常單次跳 5～10 倍後停住，首頁漲跌榜被這些洗版。
      -- 兩週內總漲跌超過 3 倍、或任兩筆相鄰快照差 2 倍以上，視為平台資料跳動，不上榜。
      and l.amount < f.amount * 3 and f.amount < l.amount * 3
      and not exists (
        select 1 from (select z.amount, lag(z.amount) over (order by z.snapshot_date) as pa from public.price_snapshots z
          where z.card_id = l.card_id and z.provider = 'cardmarket' and z.variant = l.variant and z.currency = l.currency
            and z.snapshot_date between f.snapshot_date and l.snapshot_date) w
        where w.pa > 0 and w.amount > 0 and (w.amount >= w.pa * 2 or w.pa >= w.amount * 2))
    order by l.card_id, case l.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3 else 4 end, l.variant
  ), ranked as (
    select p.*, round((p.to_amount / p.from_amount - 1) * 100, 1) as pct from pairs p where p.to_amount <> p.from_amount
  ), picked as (
    (select 'up'::text as direction, r.* from ranked r where r.pct > 0 order by r.pct desc, r.to_amount desc, r.card_id limit least(greatest(p_limit, 1), 50))
    union all
    (select 'down'::text, r.* from ranked r where r.pct < 0 order by r.pct asc, r.from_amount desc, r.card_id limit least(greatest(p_limit, 1), 50))
  )
  select k.direction, k.card_id, k.variant, k.currency, k.from_date, k.from_amount, k.to_date, k.to_amount, k.pct,
         c.name_zh, c.name_ja, coalesce(p.local_card_number, c.official_card_number), s.official_code, coalesce(s.name_zh, s.name_ja, s.name_en),
         coalesce((select pr.image_url from public.tcg_printings pr where pr.card_id = k.card_id and pr.image_url is not null order by pr.id limit 1),
                  (select i.image_url from public.card_images i where i.card_id = k.card_id and i.image_url is not null and i.image_rights_status <> 'not-displayable' order by i.is_primary desc, i.id limit 1)),
         c.name_en
  from picked k
  join public.tcg_cards c on c.id = k.card_id
  left join public.tcg_series s on s.id = c.series_id
  left join lateral (select pr.local_card_number from public.tcg_printings pr where pr.card_id = k.card_id order by pr.id limit 1) p on true
  order by k.direction desc, abs(k.pct) desc, k.card_id;
$function$;

CREATE OR REPLACE FUNCTION public.price_products_shared(p_ids text[] DEFAULT NULL::text[])
 RETURNS SETOF text
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select distinct a.card_id
  from public.price_product_links a
  join public.tcg_cards ca on ca.id = a.card_id
  join public.price_product_links b on b.product_id = a.product_id and b.card_id <> a.card_id
  join public.tcg_cards cb on cb.id = b.card_id
  where (p_ids is null or a.card_id = any(p_ids))
    and coalesce(cb.canonical_id, cb.id) <> coalesce(ca.canonical_id, ca.id);
$function$;

CREATE OR REPLACE FUNCTION public.price_reference_best(p_ids text[] DEFAULT NULL::text[])
 RETURNS TABLE(card_id text, variant text, currency text, amount numeric, snapshot_date date, observed_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select s.card_id, s.variant, s.currency, s.amount, s.snapshot_date, s.observed_at
  from (
    select distinct on (k.card_id) k.card_id, k.provider, k.variant, k.d
    from (
      (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
       from public.price_snapshots m
       where p_ids is not null and m.card_id = any(p_ids) and m.snapshot_date >= current_date - 14
         and m.provider in ('cardmarket', 'tcgplayer')
         and m.variant not like 'tcgapi-%'
       group by m.card_id, m.provider, m.variant)
      union all
      (select m.card_id, m.provider, m.variant, max(m.snapshot_date) as d
       from public.price_snapshots m
       where p_ids is null and m.snapshot_date >= current_date - 14
         and m.provider in ('cardmarket', 'tcgplayer')
         and m.variant not like 'tcgapi-%'
       group by m.card_id, m.provider, m.variant)
    ) k
    where not (k.provider = 'cardmarket' and k.card_id in (select public.price_products_shared(p_ids)))
    order by k.card_id, (k.provider <> 'cardmarket'),
      case k.variant
        when 'normal' then 0
        when 'holo' then 1
        when 'reverse' then 2
        when 'holofoil' then 3
        when 'unlimited' then 4
        when 'unlimited-holofoil' then 5
        when 'tcgcsv-normal' then 6
        when 'tcgcsv-holofoil' then 7
        when 'tcgcsv-unlimited' then 8
        when 'tcgcsv-unlimited-holofoil' then 9
        when 'reverse-holofoil' then 10
        when 'tcgcsv-reverse-holofoil' then 11
        when '' then 13
        else 12
      end,
      k.variant
  ) w
  join public.price_snapshots s on s.card_id = w.card_id and s.provider = w.provider and s.variant = w.variant and s.snapshot_date = w.d;
$function$;

CREATE OR REPLACE FUNCTION public.get_card_detail(p_id text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
          'metadata', p.metadata, 'createdAt', p.created_at, 'updatedAt', p.updated_at)
          -- ADR 0075：只有美版、而且真的有其他版本才多這個欄位；超過 14 天沒更新的價格不給。
          || case when p.region = 'US' then coalesce((select jsonb_build_object('otherVersions', jsonb_agg(jsonb_build_object(
              'productId', v.product_id, 'kind', v.kind, 'note', v.note, 'image', v.has_image,
              'usd', case when v.priced_on >= current_date - 14 then v.usd end, 'pricedOn', v.priced_on) order by v.product_id))
            from public.card_other_versions v where v.card_id = p.card_id having count(*) > 0), '{}'::jsonb) else '{}'::jsonb end
          order by p.id)
        from printings p where p.card_id = c.id), '[]'::jsonb), 'images', coalesce((select jsonb_agg(jsonb_build_object('source', i.source, 'imageUrl', i.image_url, 'sourceUrl', i.source_url, 'language', i.language, 'isPrimary', i.is_primary, 'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)) from (select * from public.card_images i where i.card_id = c.id order by i.is_primary desc, i.fetched_at desc limit 3) i), '[]'::jsonb)) order by c.id)
      from cards c), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object(
      'id', s.id, 'game', s.game_id, 'officialCode', s.official_code, 'nameZh', s.name_zh, 'nameJa', s.name_ja,
      'nameEn', s.name_en, 'nameKo', s.name_ko, 'region', s.region, 'releaseDate', s.release_date) order by s.id)
      from public.tcg_series s
      where s.id in (select series_id from printings union select series_id from cards)), '[]'::jsonb),
    'games', coalesce((select jsonb_agg(jsonb_build_object(
      'id', g.id, 'nameZh', g.name_zh, 'nameJa', g.name_ja, 'nameEn', g.name_en, 'nameKo', g.name_ko) order by g.id)
      from public.tcg_games g where g.id in (select game_id from cards)), '[]'::jsonb));
$function$;

CREATE OR REPLACE FUNCTION public.price_reference_prior(p_ids text[], p_days integer DEFAULT 7)
 RETURNS TABLE(card_id text, provider text, variant text, currency text, amount numeric, snapshot_date date)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select distinct on (s.card_id, s.provider, s.variant) s.card_id, s.provider, s.variant, s.currency, s.amount, s.snapshot_date
  from public.price_snapshots s
  where p_ids is not null and s.card_id = any(p_ids)
    and s.snapshot_date <= current_date - least(greatest(coalesce(p_days, 7), 1), 30)
    and s.snapshot_date >= current_date - 60
    and s.amount > 0
    and s.provider in ('cardmarket', 'tcgplayer')
    and s.variant not like 'tcgapi-%'
  order by s.card_id, s.provider, s.variant, s.snapshot_date desc;
$function$;

notify pgrst, 'reload schema';
commit;
