-- Fix Yu-Gi-Oh! all-cards ("全部卡片") rarity sorting to use the on-screen printing rarity
-- instead of card-level rarity (tcg_cards.rarity).

alter table public.browse_card_keys_mat
  add column if not exists first_raws jsonb;

create or replace function public.browse_card_keys(p_game text, p_region text, p_token text, p_rmap jsonb)
 returns table(id text, number_key text, name_key text, rel_key text, not_printed boolean, first_code text, first_rank integer, matched boolean, has_unmapped boolean)
 language sql
 stable
 set search_path to ''
as $function$
  with rmap as (
    select m.raw, m.code, m.token, m.rank
    from jsonb_to_recordset(coalesce(p_rmap, '[]'::jsonb)) as m(raw text, code text, token text, rank integer)
  ),
  rank_by_code as (
    select distinct on (m.code) m.code, m.rank from rmap m where m.code is not null order by m.code
  ),
  cards as (
    select k.id, k.official_card_number, k.name_zh, k.name_en, k.name_ja, k.rarity as raw_rarity,
      coalesce((k.metadata->>'numberStatus') = 'not-printed', false) as np,
      case when k.rarity is null then null when mc.raw is not null then mc.code else nullif(btrim(k.rarity), '') end as cc,
      mc.token as ct,
      (k.rarity is not null and mc.raw is null) as cum
    from public.tcg_cards k
    left join rmap mc on mc.raw = k.rarity
    where k.game_id = p_game
      and (p_region is null or exists (select 1 from public.tcg_printings r where r.card_id = k.id and r.region = p_region))
  ),
  pq as (
    select p.card_id, p.id as pid, p.region, p.local_card_number, p.release_date, p.rarity as p_rarity,
      case p.region when 'JP' then 0 when 'TW' then 1 when 'US' then 2 when 'KR' then 3 when 'ASIA' then 4 else 9 end as rp,
      (coalesce(p.image_url, '') <> '' and not coalesce(p.image_rehost_required, false)) as has_img,
      coalesce(to_char(p.release_date, 'YYYY-MM-DD'), '') as rel,
      (coalesce(c.official_card_number, '') = '') as need_num,
      (c.cc is null) as need_code,
      case when p.rarity is null then null when m1.raw is not null then m1.code else nullif(btrim(p.rarity), '') end as c1,
      case when p.rarity_code is null then null when m2.raw is not null then m2.code else nullif(btrim(p.rarity_code), '') end as c2,
      case when p.rarity_label is null then null when m3.raw is not null then m3.code else nullif(btrim(p.rarity_label), '') end as c3,
      (p_token is not null and (m1.token = p_token or m2.token = p_token or m3.token = p_token)) as hit,
      ((p.rarity is not null and m1.raw is null) or (p.rarity_code is not null and m2.raw is null) or (p.rarity_label is not null and m3.raw is null)) as um
    from public.tcg_printings p
    join cards c on c.id = p.card_id
    left join rmap m1 on m1.raw = p.rarity
    left join rmap m2 on m2.raw = p.rarity_code
    left join rmap m3 on m3.raw = p.rarity_label
  ),
  ordered as (
    select q.*,
      row_number() over (partition by q.card_id order by q.rp, q.has_img desc, q.rel collate "C" desc, q.pid) as rn,
      first_value(q.region) over (partition by q.card_id order by q.rp, q.has_img desc, q.rel collate "C" desc, q.pid) as top_region
    from pq q
  ),
  agg as (
    select o.card_id,
      (array_agg(o.local_card_number order by o.rn)
         filter (where o.need_num and coalesce(o.local_card_number, '') <> ''))[1] as pnum,
      max(o.release_date) as prel,
      (array_agg(coalesce(o.c1, o.c2, o.c3) order by o.rn)
         filter (where o.need_code and coalesce(o.c1, o.c2, o.c3) is not null))[1] as pcode,
      bool_or(o.hit) as hit,
      bool_or(o.um) as um,
      count(distinct o.region) filter (where o.region is not null) > 1 as multi_region,
      (array_agg(nullif(btrim(o.p_rarity), '') order by (coalesce(o.local_card_number, '') <> '') desc, o.rn)
         filter (where o.region is not distinct from coalesce(p_region, o.top_region)))[1] as ygo_shown_raw
    from ordered o
    group by o.card_id
  ),
  ygo_mapped as (
    select c.id,
      case when rw.raw is null then null when fy.raw is not null then fy.code else rw.raw end as ygo_code
    from cards c
    left join agg a on a.card_id = c.id
    left join lateral (
      select case
        when p_game <> 'yugioh' then null
        when coalesce(a.multi_region, false) then a.ygo_shown_raw
        else coalesce(a.ygo_shown_raw, nullif(btrim(c.raw_rarity), ''))
      end as raw
    ) rw on true
    left join rmap fy on fy.raw = rw.raw
    where p_game = 'yugioh'
  ),
  eff as (
    select c.id,
      coalesce(nullif(c.official_card_number, ''), a.pnum, '') as number_key,
      coalesce(nullif(c.name_zh, ''), nullif(c.name_en, ''), nullif(c.name_ja, ''), c.id) as name_key,
      coalesce(to_char(a.prel, 'YYYY-MM-DD'), '') as rel_key,
      c.np,
      case
        when p_game = 'yugioh' then
          case when coalesce(a.multi_region, false) then ym.ygo_code
               else coalesce(ym.ygo_code, a.pcode) end
        else coalesce(c.cc, a.pcode)
      end as first_code,
      (p_token is null or c.ct = p_token or coalesce(a.hit, false)) as matched,
      (c.cum or coalesce(a.um, false)) as has_unmapped
    from cards c
    left join agg a on a.card_id = c.id
    left join ygo_mapped ym on ym.id = c.id
  )
  select e.id, e.number_key, e.name_key, e.rel_key, e.np, e.first_code, rb.rank, e.matched, e.has_unmapped
  from eff e
  left join rank_by_code rb on rb.code = e.first_code;
$function$;

create or replace function public.browse_refresh_keys_build(p_game text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to ''
 set statement_timeout to '90s'
 set work_mem to '48MB'
as $function$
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

  insert into public.browse_card_keys_mat (game_id, gen, id, gid, not_printed, o_num_a, o_num_d, o_name_a, o_name_d, o_rel_a, o_rel_d, regions, langs, first_raw, first_raws, raws)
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
      select q.*,
        row_number() over (partition by q.card_id order by q.rp, q.has_img desc, q.rel collate "C" desc, q.pid) as rn,
        first_value(q.region) over (partition by q.card_id order by q.rp, q.has_img desc, q.rel collate "C" desc, q.pid) as top_region
      from pq q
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
    ygo_reg as (
      select distinct on (o.card_id, o.region)
        o.card_id, o.region,
        (o.region is not distinct from o.top_region) as is_top,
        nullif(btrim(o.rarity), '') as shown_rarity
      from ordered o
      where p_game = 'yugioh'
      order by o.card_id, o.region, (coalesce(o.local_card_number, '') <> '') desc, o.rn
    ),
    ygo_all as (
      select y.card_id, y.shown_rarity,
        coalesce(cardinality(a1.regions), 0) > 1 as multi_region
      from ygo_reg y
      left join a1 on a1.card_id = y.card_id
      where y.is_top
    ),
    ygo_eff as (
      select y.card_id, y.region,
        case when ya.multi_region then ya.shown_rarity else coalesce(ya.shown_rarity, nullif(btrim(c.rarity), ''), a3.pfirst) end as eff_all,
        case when ya.multi_region then y.shown_rarity else coalesce(y.shown_rarity, nullif(btrim(c.rarity), ''), a3.pfirst) end as eff_reg
      from ygo_reg y
      join ygo_all ya on ya.card_id = y.card_id
      join cards c on c.id = y.card_id
      left join a3 on a3.card_id = y.card_id
    ),
    ygo_map as (
      select e.card_id,
        min(e.eff_all) as first_raw,
        nullif(jsonb_object_agg(e.region, coalesce(e.eff_reg, '')) filter (where e.region is not null and e.eff_reg is distinct from e.eff_all), '{}'::jsonb) as first_raws
      from ygo_eff e
      group by e.card_id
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
        case
          when p_game = 'yugioh' then
            case when ym.card_id is not null then ym.first_raw
                 else coalesce(nullif(btrim(c.rarity), ''), a3.pfirst) end
          when nullif(btrim(c.rarity), '') is not null then c.rarity
          else a3.pfirst
        end as first_raw,
        case when p_game = 'yugioh' then ym.first_raws else null::jsonb end as first_raws,
        array(select distinct u.r from unnest(coalesce(a4.praws, '{}') || array[c.rarity]) as u(r) where u.r is not null order by u.r) as raws
      from cards c
      left join a1 on a1.card_id = c.id
      left join a2 on a2.card_id = c.id
      left join a3 on a3.card_id = c.id
      left join ygo_map ym on ym.card_id = c.id
      left join a4 on a4.card_id = c.id
    ),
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
        r.regions, r.langs, r.first_raw, r.first_raws, r.raws
      from r1 r
    )
  select p_game, v_gen, c.id, c.gid, c.not_printed, c.o_num_a, c.o_num_d, c.o_name_a, c.o_name_d, c.o_rel_a, c.o_rel_d, c.regions, c.langs, c.first_raw, c.first_raws, c.raws
  from computed c;
  get diagnostics v_rows = row_count;
  v_ms := (extract(epoch from clock_timestamp() - v_t0) * 1000)::integer;
  insert into public.browse_key_pending as p (game_id, gen, seen, card_count, build_ms, built_at)
  values (p_game, v_gen, v_seen, v_rows, v_ms, now())
  on conflict (game_id) do update set gen = excluded.gen, seen = excluded.seen, card_count = excluded.card_count, build_ms = excluded.build_ms, built_at = excluded.built_at;
  return jsonb_build_object('game', p_game, 'gen', v_gen, 'cards', v_rows, 'buildMs', v_ms);
end;
$function$;

create or replace function public.browse_cards_filtered_mat(p_game text, p_region text, p_token text, p_sort text, p_limit integer, p_offset integer, p_rmap jsonb, p_gen bigint default null::bigint)
 returns jsonb
 language plpgsql
 stable
 set search_path to ''
 set statement_timeout to '20s'
 set work_mem to '32MB'
as $function$
declare
  v_sort text := coalesce(nullif(p_sort, ''), 'number-asc');
  v_take integer := least(greatest(coalesce(p_limit, 60), 1), 100);
  v_skip integer := greatest(coalesce(p_offset, 0), 0);
  v_order text;
  v_cols text := '';
  v_join text := '';
  v_result jsonb;
begin
  v_order := case v_sort
    when 'number-asc' then '@.o_num_a'
    when 'number-desc' then '@.o_num_d'
    when 'name-asc' then '@.o_name_a'
    when 'name-desc' then '@.o_name_d'
    when 'release-asc' then '@.o_rel_a'
    when 'release-desc' then '@.o_rel_d'
    when 'rarity-desc' then '@.first_rank asc nulls last, coalesce(@.first_code, '''') collate public.browse_numeric asc, @.o_num_a'
    when 'rarity-asc' then '@.first_rank desc nulls last, coalesce(@.first_code, '''') collate public.browse_numeric asc, @.o_num_a'
  end;
  if v_order is null then raise exception 'UNSUPPORTED_BROWSE_SORT %', v_sort; end if;
  if v_sort in ('rarity-desc', 'rarity-asc') then
    v_cols := ', fc.code as first_code, rb.rank as first_rank';
    if p_game = 'yugioh' and p_region is not null then
      v_join := $j$
        left join lateral (select case when m.first_raws is null then m.first_raw else coalesce(m.first_raws->>$2, m.first_raw) end as raw) rw on true
        left join rmap fr on fr.raw = rw.raw
        left join lateral (select case when nullif(btrim(rw.raw), '') is null then null when fr.raw is not null then fr.code else btrim(rw.raw) end as code) fc on true
        left join rank_by_code rb on rb.code = fc.code$j$;
    else
      v_join := $j$
        left join rmap fr on fr.raw = m.first_raw
        left join lateral (select case when m.first_raw is null then null when fr.raw is not null then fr.code else nullif(btrim(m.first_raw), '') end as code) fc on true
        left join rank_by_code rb on rb.code = fc.code$j$;
    end if;
  end if;
  execute format($q$
    with rmap as (
      select m.raw, m.code, m.token, m.rank
      from jsonb_to_recordset(coalesce($3, '[]'::jsonb)) as m(raw text, code text, token text, rank integer)
    ),
    rank_by_code as (
      select distinct on (m.code) m.code, m.rank from rmap m where m.code is not null order by m.code
    ),
    sel as materialized (
      select m.id, m.o_num_a, m.o_num_d, m.o_name_a, m.o_name_d, m.o_rel_a, m.o_rel_d %s
      from public.browse_card_keys_mat m %s
      where m.game_id = $1
        and m.gen = coalesce($7, (select s.gen from public.browse_key_state s where s.game_id = $1))
        and ($2 is null or $2 = any(m.regions))
        and ($4 is null or m.raws && array(select r.raw from rmap r where r.token = $4))
    ),
    page as (
      select s.id, row_number() over (order by %s) as rn
      from (select s2.* from sel s2 order by %s limit $6 offset $5) s
    )
    select jsonb_build_object(
      'total', (select count(*) from sel),
      'unmapped', case when $7 is null then exists (
        select 1 from public.browse_key_raws w
        where w.game_id = $1 and w.region = coalesce($2, '')
          and not exists (select 1 from rmap mm where mm.raw = w.raw))
        else exists (
        select 1 from public.browse_card_keys_mat m2 cross join lateral unnest(m2.raws) as r2(raw)
        where m2.game_id = $1 and m2.gen = $7 and ($2 is null or $2 = any(m2.regions))
          and not exists (select 1 from rmap mm where mm.raw = r2.raw)) end,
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
            from public.card_images i where i.card_id = c.id), '[]'::jsonb)) order by pg.rn)
        from page pg join public.tcg_cards c on c.id = pg.id), '[]'::jsonb))
  $q$, v_cols, v_join, replace(v_order, '@.', 's.'), replace(v_order, '@.', 's2.')) into v_result using p_game, p_region, p_rmap, p_token, v_skip, v_take, p_gen;
  return v_result;
end;
$function$;

insert into public.browse_key_changes (game_id) values ('yugioh');
