-- 資料庫效率第三批（主庫，2026-12-27）：回傳內容與順序不變。可重複執行。
-- 復原：supabase/rollback/20261227210000_db_efficiency_3.down.sql
-- 量測、內容比對與上線順序：docs/evidence/db-efficiency-3-20261226/README.md
-- 套用：node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261227210000_db_efficiency_3.sql，避開每小時 :25 與 :38～:43。

begin;
set local lock_timeout = '3s';
do $$ begin
  if to_regclass('public.card_other_versions') is null then raise exception '這份只給主庫用（不要加 --db ip2）'; end if;
end $$;

-- 1. 卡片列表（有選版本）：同一個比對只做一次。
create or replace FUNCTION public.browse_cards_page(p_game text, p_limit integer DEFAULT 60, p_offset integer DEFAULT 0, p_desc boolean DEFAULT false, p_region text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- Without a region: two branches so each can walk tcg_cards_game_number_idx; the other is skipped by a one-time filter.
  -- With a region: the card ids come from tcg_printings_region_card_idx first, then sort and page (walking the number
  -- index and testing each card for the region slowed down with every page, 3.5 s at offset 200).
  with region_cards as (
    select distinct r.card_id id from public.tcg_printings r where p_region is not null and r.region = p_region
  ),
  -- 這個地區的卡只比對一次，排這一頁和算總數共用（原本各比對一次）
  region_ids as materialized (
    select k.id, k.official_card_number from public.tcg_cards k join region_cards rc on rc.id = k.id where p_region is not null and k.game_id = p_game
  ),
  page_ids as (
    select * from (
      select k.id
      from public.tcg_cards k
      where p_region is null and not coalesce(p_desc, false) and k.game_id = p_game
      order by k.official_card_number, k.id
      limit least(greatest(coalesce(p_limit, 60), 1), 100) + 1 offset greatest(coalesce(p_offset, 0), 0)
    ) a
    union all
    select * from (
      select k.id
      from public.tcg_cards k
      where p_region is null and coalesce(p_desc, false) and k.game_id = p_game
      order by k.official_card_number desc, k.id desc
      limit least(greatest(coalesce(p_limit, 60), 1), 100) + 1 offset greatest(coalesce(p_offset, 0), 0)
    ) d
    union all
    select * from (
      select k.id
      from region_ids k
      where not coalesce(p_desc, false)
      order by k.official_card_number, k.id
      limit least(greatest(coalesce(p_limit, 60), 1), 100) + 1 offset greatest(coalesce(p_offset, 0), 0)
    ) ra
    union all
    select * from (
      select k.id
      from region_ids k
      where coalesce(p_desc, false)
      order by k.official_card_number desc, k.id desc
      limit least(greatest(coalesce(p_limit, 60), 1), 100) + 1 offset greatest(coalesce(p_offset, 0), 0)
    ) rd
  ),
  -- 先只用索引排出這一頁的 id，最後才讀這幾張卡的整列（原本把整個地區的整列都讀進來再排序）
  page as (select c.* from page_ids p join public.tcg_cards c on c.id = p.id)
  select jsonb_build_object(
    'total', case when p_region is null then (select count(*) from public.tcg_cards k where k.game_id = p_game)
               else (select count(*) from region_ids) end,
    'cards', coalesce((select jsonb_agg(jsonb_build_object(
      'id', c.id, 'canonicalId', c.canonical_id, 'game', c.game_id, 'seriesId', c.series_id,
      'officialCardNumber', c.official_card_number, 'rarity', c.rarity, 'nameZh', c.name_zh, 'nameJa', c.name_ja,
      'nameEn', c.name_en, 'nameKo', c.name_ko, 'aliases', c.aliases, 'metadata', jsonb_strip_nulls(jsonb_build_object('nameZhBasis', c.metadata->'nameZhBasis', 'numberStatus', c.metadata->'numberStatus')), 'source', c.source,
      'providerId', c.provider_id, 'createdAt', c.created_at, 'updatedAt', c.updated_at,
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
        'createdAt', p.created_at, 'updatedAt', p.updated_at) order by p.id)
        from public.tcg_printings p where p.card_id = c.id), '[]'::jsonb),
      'images', coalesce((select jsonb_agg(jsonb_build_object(
          'id', i.id, 'cardId', i.card_id, 'language', i.language, 'source', i.source, 'imageUrl', i.image_url,
          'sourceUrl', i.source_url, 'isPrimary', i.is_primary, 'fetchedAt', i.fetched_at,
          'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)
          order by i.is_primary desc, i.fetched_at desc)
        from public.card_images i where i.card_id = c.id), '[]'::jsonb))
      order by case when coalesce(p_desc, false) then null else c.official_card_number end,
               case when coalesce(p_desc, false) then null else c.id end,
               c.official_card_number desc, c.id desc)
      from page c), '[]'::jsonb));
$function$;

-- 2. 瀏覽索引：寫入時照主鍵排好。下一次重建後才會變快。
create or replace FUNCTION public.browse_refresh_keys_build(p_game text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
 SET statement_timeout TO '90s'
 SET work_mem TO '48MB'
AS $function$
declare
  v_seen bigint[];
  v_gen bigint;
  v_t0 timestamptz := clock_timestamp();
  v_rows integer;
  v_ms integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('browse_keys:' || p_game, 0));
  if not exists (select 1 from public.tcg_cards c where c.game_id = p_game) then raise exception 'BROWSE_KEYS_UNKNOWN_GAME %', p_game; end if;
  -- 先記下已看見的異動，再讀資料：之後才提交的異動不在此集合內，會讓遊戲繼續標記為過期。
  v_seen := array(select ch.id from public.browse_key_changes ch where ch.game_id = p_game);
  v_gen := nextval('public.browse_key_gen_seq');
  -- 清掉先前中斷的 build（不是目前世代的列）。
  delete from public.browse_card_keys_mat m
  where m.game_id = p_game and m.gen is distinct from (select s.gen from public.browse_key_state s where s.game_id = p_game);

  insert into public.browse_card_keys_mat (game_id, gen, id, gid, not_printed, o_num_a, o_num_d, o_name_a, o_name_d, o_rel_a, o_rel_d, regions, langs, first_raw, raws)
    with cards as materialized (
      select k.id, coalesce(nullif(k.canonical_id, ''), k.id) as gid, k.official_card_number as onum, k.rarity,
        coalesce(nullif(k.name_zh, ''), nullif(k.name_en, ''), nullif(k.name_ja, ''), k.id) as name_key,
        coalesce((k.metadata->>'numberStatus') = 'not-printed', false) as np
      from public.tcg_cards k
      where k.game_id = p_game
    ),
    pq as materialized (
      select p.card_id, p.id as pid, p.local_card_number, p.release_date, p.region, p.language, p.rarity, p.rarity_code, p.rarity_label,
        case p.region when 'JP' then 0 when 'TW' then 1 when 'US' then 2 when 'KR' then 3 when 'ASIA' then 4 else 9 end as rp,
        (coalesce(p.image_url, '') <> '' and not coalesce(p.image_rehost_required, false)) as has_img,
        coalesce(to_char(p.release_date, 'YYYY-MM-DD'), '') as rel
      from public.tcg_printings p
      join cards c on c.id = p.card_id
    ),
    -- Printing order of 102 (comparePrintings): region JP, TW, US, KR, ASIA, then with image, then newest release, then id.
    ordered as materialized (
      select q.*, row_number() over (partition by q.card_id order by q.rp, q.has_img desc, q.rel collate "C" desc, q.pid) as rn from pq q
    ),
    a1 as (
      select q.card_id, max(q.release_date) as prel,
        array_agg(distinct q.region) filter (where q.region is not null) as regions,
        array_agg(distinct q.language) filter (where coalesce(q.language, '') <> '') as langs
      from pq q group by q.card_id
    ),
    a2 as (
      select distinct on (o.card_id) o.card_id, o.local_card_number as pnum
      from ordered o where coalesce(o.local_card_number, '') <> '' order by o.card_id, o.rn
    ),
    a3 as (
      select distinct on (o.card_id) o.card_id, v.x as pfirst
      from ordered o cross join lateral (values (1, o.rarity), (2, o.rarity_code), (3, o.rarity_label)) as v(i, x)
      where v.x is not null and btrim(v.x) <> '' order by o.card_id, o.rn, v.i
    ),
    a4 as (
      select t.card_id, array_agg(distinct t.x) as praws
      from (select q.card_id, q.rarity as x from pq q union all select q.card_id, q.rarity_code from pq q union all select q.card_id, q.rarity_label from pq q) t
      where t.x is not null group by t.card_id
    ),
    keys as (
      select c.id, c.gid, c.np, c.name_key,
        coalesce(nullif(c.onum, ''), a2.pnum, '') as number_key,
        coalesce(to_char(a1.prel, 'YYYY-MM-DD'), '') as rel_key,
        coalesce(a1.regions, '{}') as regions,
        coalesce(a1.langs, '{}') as langs,
        case when nullif(btrim(c.rarity), '') is not null then c.rarity else a3.pfirst end as first_raw,
        array(select distinct u.r from unnest(coalesce(a4.praws, '{}') || array[c.rarity]) as u(r) where u.r is not null order by u.r) as raws
      from cards c
      left join a1 on a1.card_id = c.id
      left join a2 on a2.card_id = c.id
      left join a3 on a3.card_id = c.id
      left join a4 on a4.card_id = c.id
    ),
    -- Each ICU key is ranked once (dense_rank keeps level-1 ties equal, as the comparison did); the six orders then sort on integers.
    -- The not-printed tie-break compares ids in the database default collation, not the ICU root one.
    npr as (select n.id, dense_rank() over (order by n.id) as r from keys n where n.np),
    r1 as (
      select k.*, np2.r as npr,
        dense_rank() over (order by k.number_key collate public.browse_numeric) as nkr,
        dense_rank() over (order by k.name_key collate public.browse_base) as nmr,
        dense_rank() over (order by k.id collate public.browse_root) as idr
      from keys k left join npr np2 on np2.id = k.id
    ),
    computed as materialized (
      select r.id, nullif(r.gid, r.id) as gid, r.np as not_printed,
        row_number() over (order by r.nkr asc, r.npr asc nulls last, r.idr asc, r.id collate "C" asc)::integer as o_num_a,
        row_number() over (order by r.nkr desc, r.npr desc nulls last, r.idr desc, r.id collate "C" desc)::integer as o_num_d,
        row_number() over (order by r.nmr asc, r.nkr asc, r.npr asc nulls last, r.idr asc, r.id collate "C" asc)::integer as o_name_a,
        row_number() over (order by r.nmr desc, r.nkr desc, r.npr desc nulls last, r.idr desc, r.id collate "C" desc)::integer as o_name_d,
        row_number() over (order by r.rel_key collate "C" asc, r.nkr asc, r.npr asc nulls last, r.idr asc, r.id collate "C" asc)::integer as o_rel_a,
        row_number() over (order by r.rel_key collate "C" desc, r.nkr desc, r.npr desc nulls last, r.idr desc, r.id collate "C" desc)::integer as o_rel_d,
        r.regions, r.langs, r.first_raw, r.raws
      from r1 r
    )
  select p_game, v_gen, c.id, c.gid, c.not_printed, c.o_num_a, c.o_num_d, c.o_name_a, c.o_name_d, c.o_rel_a, c.o_rel_d, c.regions, c.langs, c.first_raw, c.raws
  from computed c
  order by c.id;  -- 照主鍵順序寫入：之後查一整個遊戲時，相鄰的卡在同一頁，不必每張卡各讀一頁
  get diagnostics v_rows = row_count;
  v_ms := (extract(epoch from clock_timestamp() - v_t0) * 1000)::integer;
  insert into public.browse_key_pending as p (game_id, gen, seen, card_count, build_ms, built_at)
  values (p_game, v_gen, v_seen, v_rows, v_ms, now())
  on conflict (game_id) do update set gen = excluded.gen, seen = excluded.seen, card_count = excluded.card_count, build_ms = excluded.build_ms, built_at = excluded.built_at;
  return jsonb_build_object('game', p_game, 'gen', v_gen, 'cards', v_rows, 'buildMs', v_ms);
end;
$function$;

-- 3. 漲跌榜：快照只讀一次。
create or replace FUNCTION public.price_movers(p_days integer DEFAULT 14, p_min numeric DEFAULT 5, p_limit integer DEFAULT 20)
 RETURNS TABLE(direction text, card_id text, variant text, currency text, from_date date, from_amount numeric, to_date date, to_amount numeric, change_percent numeric, name_zh text, name_ja text, card_number text, series_code text, series_name text, image_url text, name_en text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  -- 整張快照只讀一次再分組比較；原本每張卡各往回查三次，一次要碰 12 萬個資料頁。
  -- 每張卡、每個版本、每天只有一列（主鍵），cardmarket 一律是 EUR（price_snapshots 的檢查條件），所以不必再比對幣別。
  with snaps as materialized (
    select s.card_id, s.variant, s.currency, s.snapshot_date, s.amount from public.price_snapshots s where s.provider = 'cardmarket'
  ), spans as (
    -- 起點：p_days 天前（含）最近的一筆，沒有就用最早的一筆。
    -- 2026-12-20：最新一筆要在 5 天內（正常每 0～4 天更新一次）；停更的卡不能拿一週前的價當「現在」上榜。
    select s.card_id, s.variant, max(s.snapshot_date) as to_date,
      coalesce(max(s.snapshot_date) filter (where s.snapshot_date <= current_date - greatest(p_days, 1)), min(s.snapshot_date)) as from_date
    from snaps s group by s.card_id, s.variant
    having max(s.snapshot_date) >= current_date - 5
  ), steps as (
    select s.*, w.from_date, w.to_date,
      lag(s.amount) over (partition by s.card_id, s.variant order by s.snapshot_date) as pa,
      lead(s.snapshot_date) over (partition by s.card_id, s.variant order by s.snapshot_date) as next_date
    from spans w join snaps s on s.card_id = w.card_id and s.variant = w.variant and s.snapshot_date between w.from_date and w.to_date
    where w.to_date - w.from_date >= 7
  ), moves as (
    select t.card_id, t.variant, min(t.currency) as currency, t.from_date, t.to_date,
      max(t.amount) filter (where t.snapshot_date = t.from_date) as from_amount,
      max(t.amount) filter (where t.snapshot_date = t.to_date) as to_amount,
      max(t.amount) filter (where t.next_date = t.to_date and t.snapshot_date > t.from_date) as prev_amount,
      -- 2026-12-20：Cardmarket 冷門老卡的趨勢價常單次跳 5～10 倍後停住，首頁漲跌榜被這些洗版。
      -- 兩週內總漲跌超過 3 倍、或任兩筆相鄰快照差 2 倍以上，視為平台資料跳動，不上榜。
      coalesce(bool_or(t.pa > 0 and t.amount > 0 and (t.amount >= t.pa * 2 or t.pa >= t.amount * 2)), false) as jumped
    from steps t group by t.card_id, t.variant, t.from_date, t.to_date
  ), pairs as (
    select distinct on (m.card_id) m.card_id, m.variant, m.currency, m.from_date, m.from_amount, m.to_date, m.to_amount
    from moves m
    where not m.jumped and least(m.from_amount, m.to_amount) >= p_min and m.from_amount > 0
      and m.to_amount < m.from_amount * 3 and m.from_amount < m.to_amount * 3
      and sign(m.prev_amount - m.from_amount) = sign(m.to_amount - m.from_amount)
      and m.card_id not in (select public.price_products_shared(null))
    order by m.card_id, case m.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3 else 4 end, m.variant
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

commit;

-- 自己一段、放最後：建索引時會擋住寫卡（不擋讀取），不要讓前面三支函式跟著等。
begin;
set local lock_timeout = '3s';
-- 4. 每日同步要找「美版卡已連到日版卡」的那幾百張，原本照主鍵走過全站的卡。
create index if not exists tcg_cards_pokemontcg_linked_idx on public.tcg_cards (id) include (canonical_id)
  where source = 'pokemontcg' and canonical_id not like 'pokemon-pokemontcg-%';
commit;
