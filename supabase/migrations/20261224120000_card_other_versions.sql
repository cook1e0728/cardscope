-- ADR 0075：英文版寶可夢「同一張卡的其他版本」（蓋章版、異工藝、大尺寸卡、牌組重印）。
-- 不是獨立的卡，所以不進 tcg_cards／tcg_printings：搜尋、卡牆、系列張數、收藏與主價格都讀不到這張表，只有 get_card_detail 附給卡片頁。
-- 第二庫（ip2）也有 get_card_detail；要同步過去時整支一起套，不能只套函式。
set lock_timeout = '5s';
create table if not exists public.card_other_versions (
  product_id integer primary key,
  card_id text not null references public.tcg_cards (id) on delete cascade,
  kind text not null,
  note text,
  has_image boolean not null default true,
  usd jsonb,
  priced_on date,
  batch text not null
) with (fillfactor = 80);
create index if not exists card_other_versions_card_idx on public.card_other_versions (card_id);
alter table public.card_other_versions enable row level security;
revoke all on table public.card_other_versions from public, anon, authenticated;
grant select, insert, update, delete on table public.card_other_versions to service_role;
comment on table public.card_other_versions is 'ADR 0075: TCGplayer products that are another version of an English Pokemon card already in tcg_cards. usd = {finish: market price}.';

-- 每日對價用：p_prices = {"商品編號": {"Normal": 1.23}}。表裡沒有的商品略過；今天沒有價格的商品保留上一次的價格與日期。
create or replace function public.refresh_other_version_prices(p_prices jsonb, p_day date)
 returns integer
 language sql
 set search_path to ''
as $function$
  with done as (
    update public.card_other_versions o set usd = v.value, priced_on = p_day
    from jsonb_each(p_prices) v
    where o.product_id = v.key::integer and (o.usd is distinct from v.value or o.priced_on is distinct from p_day)
    returning 1)
  select count(*)::integer from done;
$function$;
revoke all on function public.refresh_other_version_prices(jsonb, date) from public, anon, authenticated;
grant execute on function public.refresh_other_version_prices(jsonb, date) to service_role;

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

reset lock_timeout;
notify pgrst, 'reload schema';
