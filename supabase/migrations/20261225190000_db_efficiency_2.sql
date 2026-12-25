-- 資料庫效率第二批（2026-12-25）：回傳內容與順序不變，只減少重複計算。可重複執行。要先套用 20261225150000_db_efficiency.sql。
-- 復原：supabase/rollback/20261225190000_db_efficiency_2.down.sql（放在 migrations 外，不會被自動套用）。
-- 量測與內容比對：docs/evidence/db-efficiency-2-20261225/README.md
-- 建議避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

do $$ begin
  if to_regclass('public.price_reference_state') is null then raise exception '請先套用 20261225150000_db_efficiency.sql'; end if;
end $$;

-- 1. 搜尋：帶 SET 的 SQL 函式每次呼叫都重新規劃。包成 plpgsql 沿用計畫，查詢內容一字未改。
CREATE OR REPLACE FUNCTION public.search_cards_ranked(p_patterns text[], p_needles text[], p_limit integer, p_region text, p_offset integer, p_rarities text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  return (
  -- 名稱比對與 20261016090000 的版本相同：恰為 %兩字% 的樣式走 bigram GIN，其餘走 trigram。
  -- 多帶幾個欄位（評分用）是同一次 heap 掃描就有的資料。
  with name_matched as (
    select distinct on (c.id) c.id, c.game_id, c.canonical_id, c.name_zh, c.name_ja, c.name_en, c.name_ko, c.official_card_number
    from unnest(p_patterns) as pattern
    cross join lateral (
      select k.id, k.game_id, k.canonical_id, k.name_zh, k.name_ja, k.name_en, k.name_ko, k.official_card_number from public.tcg_cards k
      where lower(pattern) !~ '^%[^%_\\]{1,2}%$' and k.search_names like lower(pattern)
      union all
      -- 單字樣式（%V%）沒有 trigram 可用，走索引反而得讀整個 GIN 再逐筆複核；`|| ''` 讓它直接掃表（約 40 ms）。
      select k.id, k.game_id, k.canonical_id, k.name_zh, k.name_ja, k.name_en, k.name_ko, k.official_card_number from public.tcg_cards k
      where lower(pattern) ~ '^%[^%_\\]%$' and (k.search_names || '') like lower(pattern)
      union all
      select k.id, k.game_id, k.canonical_id, k.name_zh, k.name_ja, k.name_en, k.name_ko, k.official_card_number from public.tcg_cards k
      where lower(pattern) ~ '^%[^%_\\]{2}%$'
        and public.tcg_search_bigrams(k.search_names) @> array[substr(lower(pattern), 2, 2)]
        and (k.search_names || '') like lower(pattern)
    ) c
  ),
  text_matched as (
    select distinct c.id
    from unnest(p_patterns) as pattern
    cross join lateral (
      select k.id from public.tcg_cards k where k.search_text ilike pattern
        and (p_region is null or exists (select 1 from public.tcg_printings p where p.card_id = k.id and p.region = p_region))
      limit 100
    ) c
    where not exists (select 1 from name_matched)
  ),
  series_hit as (
    select s.id, row_number() over (order by s.release_date desc nulls last, s.id) as srank
    from public.tcg_series s
    where not exists (select 1 from name_matched) and not exists (select 1 from text_matched)
      and (p_region is null or s.region = p_region)
      and exists (select 1 from unnest(p_patterns) pattern
                  where s.name_zh ilike pattern or s.name_ja ilike pattern or s.name_en ilike pattern
                     or s.name_ko ilike pattern or s.official_code ilike pattern)
    order by s.release_date desc nulls last, s.id
    limit 5
  ),
  series_matched as (
    select card_id as id, min(ord) as ord
    from (select p.card_id, row_number() over (order by h.srank, p.local_card_number, p.card_id) as ord
          from public.tcg_printings p join series_hit h on h.id = p.series_id
          where p_region is null or p.region = p_region
          order by h.srank, p.local_card_number, p.card_id limit 100) x
    group by card_id
  ),
  -- 三種命中方式互斥（後兩種只在前一種沒有任何命中時才有列）；cand = 命中的卡片＋評分用欄位。
  cand as (
    select id, game_id, canonical_id, name_zh, name_ja, name_en, name_ko, official_card_number, null::bigint as ord from name_matched
    union all
    select c.id, c.game_id, c.canonical_id, c.name_zh, c.name_ja, c.name_en, c.name_ko, c.official_card_number, m.ord
    from (select id, null::bigint as ord from text_matched union all select id, ord from series_matched) m
    join public.tcg_cards c on c.id = m.id
  ),
  matched as (select id, ord from cand),
  -- is_primary：p_needles 的第一個（使用者原本打的詞；其餘是別名對應或寫法變體）。
  needles as materialized (
    select needle, bool_or(is_primary) as is_primary
    from (select public.tcg_search_fold(n) as needle, o = 1 as is_primary from unnest(p_needles) with ordinality t(n, o)) f
    where needle <> ''
    group by needle
  ),
  -- 每個不同的欄位值各算一次：fold 後與每個 needle 比（0 完全相符、1 開頭、2 包含），fold 後為空字串的值不參與。
  vscore as (
    select f.v,
           min(case when f.name = nd.needle then 0 when right(f.name, length(nd.needle)) = nd.needle or (left(f.name, length(nd.needle)) = nd.needle and length(f.name) <= length(nd.needle) + 4) then 1
                    when strpos(f.name, nd.needle) > 0 then 2 end) as name_score,
           bool_or(nd.is_primary and strpos(f.name, nd.needle) > 0) as primary_hit
    from (select d.v, public.tcg_search_fold(d.v) as name
          from (select name_zh as v from cand union select name_ja from cand union select name_en from cand
                union select name_ko from cand union select official_card_number from cand) d
          where d.v is not null offset 0) f
    cross join needles nd
    where f.name <> ''
    group by f.v
  ),
  -- 卡片的階層＝它所有欄位值中最好的一個（只比對名稱與卡號，別名不算）。
  card_score as (
    select u.id, min(s.name_score) as name_score, bool_or(s.primary_hit) as primary_hit
    from (select c.id, x.v from cand c
          cross join lateral unnest(array[c.name_zh, c.name_ja, c.name_en, c.name_ko, c.official_card_number]) x(v)) u
    join vscore s on s.v = u.v
    group by u.id
  ),
  scored as (
    select c.id, c.game_id, coalesce(c.canonical_id, c.id) as group_id,
      case when c.ord is null then coalesce(c.name_en, c.name_zh, '') else '' end as sort_name,
      c.ord is not null as is_series,
      -- 沒有任何名稱命中（只靠別名／文字／系列）＝ 3。
      case when c.ord is not null then 3 else coalesce(r.name_score, 3) end as rank,
      case when c.ord is not null then c.ord
           else coalesce(r.name_score, 3) * 2 + (case when r.primary_hit then 0 else 1 end) end as sort_key
    from cand c
    left join card_score r on r.id = c.id
  ),
  -- 版本與稀有度同一個 printing 都要符合（伺服器之後只留這些 printing）；以 canonical 群組做索引查詢。
  in_filter as (
    select distinct g.group_id
    from (select distinct group_id from scored) g
    cross join lateral (
      select k.id from public.tcg_cards k where k.canonical_id = g.group_id
      union all select g.group_id) k
    join public.tcg_printings p on p.card_id = k.id
      and (p_region is null or p.region = p_region)
      and (cardinality(coalesce(p_rarities, '{}')) = 0
           or lower(p.rarity_code) = any (p_rarities) or lower(p.rarity) = any (p_rarities))
    where p_region is not null or cardinality(coalesce(p_rarities, '{}')) > 0
  ),
  groups as (
    select s.group_id, min(s.rank) as rank, min(s.sort_key) as sort_key, min(s.sort_name) as sort_name,
           min(s.game_id) as game_id, bool_or(s.is_series) as is_series
    from scored s
    where (p_region is null and cardinality(coalesce(p_rarities, '{}')) = 0) or s.group_id in (select group_id from in_filter)
    group by s.group_id
  ),
  ordered as (
    select g.*, case when g.is_series then 0 else min(g.sort_key) over (partition by g.game_id) end as game_best
    from groups g
  ),
  numbered as (
    select o.group_id, o.rank, row_number() over (
      order by o.game_best, case when o.is_series then '' else o.game_id end, o.sort_key, o.sort_name, o.group_id) as pos
    from ordered o
  ),
  top_groups as (
    select group_id, rank, pos from numbered
    where pos > greatest(coalesce(p_offset, 0), 0)
      and pos <= greatest(coalesce(p_offset, 0), 0) + least(greatest(coalesce(p_limit, 40), 1), 100)
  ),
  cards as (
    select c.*, exists (select 1 from matched m where m.id = c.id) as hit
    from public.tcg_cards c
    where c.id in (
      select k.id from public.tcg_cards k join top_groups g on k.canonical_id = g.group_id
      union
      select k.id from public.tcg_cards k join top_groups g on k.id = g.group_id)
    limit 300
  )
  select jsonb_build_object(
    'matchedBy', case when exists (select 1 from name_matched) then 'name' when exists (select 1 from text_matched) then 'text'
                      when exists (select 1 from series_matched) then 'series' end,
    'matchedSeries', (select count(*) from series_hit),
    'matchCount', (select count(*) from matched),
    'groupCount', (select count(*) from groups),
    'cards', coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'id', x.id, 'canonicalId', x.canonical_id, 'game', x.game_id, 'seriesId', x.series_id,
      'officialCardNumber', x.official_card_number, 'rarity', x.rarity, 'nameZh', x.name_zh,
      'nameJa', x.name_ja, 'nameEn', x.name_en, 'nameKo', x.name_ko, 'aliases', x.aliases, 'hit', x.hit,
      'matchRank', g.rank,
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
        from public.tcg_printings p where p.card_id = x.id), '[]'::jsonb), 'images', coalesce((select jsonb_agg(jsonb_build_object('source', i.source, 'imageUrl', i.image_url, 'sourceUrl', i.source_url, 'language', i.language, 'isPrimary', i.is_primary, 'imageRightsStatus', i.image_rights_status, 'imageLicenseExpiresAt', i.image_license_expires_at)) from (select * from public.card_images i where i.card_id = x.id order by i.is_primary desc, i.fetched_at desc limit 3) i), '[]'::jsonb))) order by g.pos, x.id)
      from cards x join top_groups g on g.group_id = coalesce(x.canonical_id, x.id)), '[]'::jsonb))
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.search_fold_names(p_fold text, p_limit integer DEFAULT 5)
 RETURNS TABLE(name text, hits bigint)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
#variable_conflict use_column
begin
  return query
  with q as (
    select '%' || replace(replace(replace(public.tcg_search_fold(p_fold), '\', '\'), '%', '\%'), '_', '\_') || '%' as pattern,
           length(public.tcg_search_fold(p_fold)) as len
  ),
  m as (
    select k.name_zh, k.name_ja, k.name_en, k.name_ko, k.official_card_number
    from public.tcg_cards k, q
    where q.len >= 3 and public.tcg_search_fold(k.search_names) like q.pattern
    limit 300
  )
  select f.v, count(*)
  from m
  cross join lateral unnest(array[m.name_zh, m.name_ja, m.name_en, m.name_ko, m.official_card_number]) as f(v)
  cross join q
  where f.v is not null and public.tcg_search_fold(f.v) like q.pattern
  group by f.v
  order by count(*) desc, length(f.v), f.v
  limit least(greatest(coalesce(p_limit, 5), 1), 20);
end;
$function$;

-- 2. 排序用參考價（price_reference_mat）：materialized view 只能整份重算，改成同名的一般表，每小時只重算有變動的卡。
do $$ begin
  if (select c.relkind from pg_catalog.pg_class c where c.oid = to_regclass('public.price_reference_mat')) = 'm' then
    create table public.price_reference_new (card_id text primary key, currency text, amount numeric);
    insert into public.price_reference_new select m.card_id, m.currency, m.amount from public.price_reference_mat m;
    drop materialized view public.price_reference_mat;
    alter table public.price_reference_new rename to price_reference_mat;
    alter index public.price_reference_new_pkey rename to price_reference_mat_card_id_idx;
  end if;
end $$;
alter table public.price_reference_mat enable row level security;
revoke all on public.price_reference_mat from public, anon, authenticated;
grant select on public.price_reference_mat to service_role;

-- 待重算的卡號。只往後加、可以重複：寫價格的工作不必等重整做完。
create table if not exists public.price_reference_dirty (card_id text not null);
alter table public.price_reference_dirty enable row level security;
revoke all on public.price_reference_dirty from public, anon, authenticated;

create or replace function public.price_reference_note() returns trigger language plpgsql security definer set search_path to '' as $function$
declare
  -- 上次重整時還在 14 天窗口內的價格，被改或被刪才需要重算（每晚封存刪的都更舊）。
  v_since date := least(current_date, (select s.refreshed_at::date from public.price_reference_state s)) - 14;
begin
  if tg_op = 'TRUNCATE' then
    update public.price_reference_state set marker = '' where marker <> '';  -- 下一輪整份重算
  elsif tg_table_name = 'price_snapshots' then
    if tg_op <> 'DELETE' then
      insert into public.price_reference_dirty select distinct n.card_id from new_rows n where n.snapshot_date >= current_date - 14;
    end if;
    if tg_op <> 'INSERT' then
      insert into public.price_reference_dirty select distinct o.card_id from old_rows o where o.snapshot_date >= v_since;
    end if;
  elsif tg_table_name = 'price_product_links' then
    -- 原本共用同一個商品的其他卡也會跟著變；新商品那邊的卡由重整時展開。
    if tg_op = 'INSERT' then
      insert into public.price_reference_dirty select n.card_id from new_rows n;
    elsif tg_op = 'DELETE' then
      insert into public.price_reference_dirty
      select o.card_id from old_rows o union select l.card_id from old_rows o join public.price_product_links l on l.product_id = o.product_id;
    else
      with gone as (select o.card_id, o.product_id from old_rows o except select n.card_id, n.product_id from new_rows n)
      insert into public.price_reference_dirty
      select g.card_id from gone g
      union select l.card_id from gone g join public.price_product_links l on l.product_id = g.product_id
      union select x.card_id from (select n.card_id, n.product_id from new_rows n except select o.card_id, o.product_id from old_rows o) x;
    end if;
  elsif tg_op = 'INSERT' then
    insert into public.price_reference_dirty select n.id from new_rows n;
  elsif tg_op = 'DELETE' then
    insert into public.price_reference_dirty select o.id from old_rows o;
  else
    insert into public.price_reference_dirty
    select n.id from (select n.id, n.canonical_id from new_rows n except select o.id, o.canonical_id from old_rows o) n;
  end if;
  return null;
end;
$function$;
revoke all on function public.price_reference_note() from public, anon, authenticated, service_role;

do $$
declare t text;
begin
  foreach t in array array['price_snapshots', 'price_product_links', 'tcg_cards'] loop
    execute format('drop trigger if exists price_reference_note_insert on public.%I', t);
    execute format('drop trigger if exists price_reference_note_update on public.%I', t);
    execute format('drop trigger if exists price_reference_note_delete on public.%I', t);
    execute format('drop trigger if exists price_reference_note_truncate on public.%I', t);
    execute format('create trigger price_reference_note_insert after insert on public.%I referencing new table as new_rows for each statement execute function public.price_reference_note()', t);
    execute format('create trigger price_reference_note_update after update on public.%I referencing old table as old_rows new table as new_rows for each statement execute function public.price_reference_note()', t);
    execute format('create trigger price_reference_note_delete after delete on public.%I referencing old table as old_rows for each statement execute function public.price_reference_note()', t);
    execute format('create trigger price_reference_note_truncate after truncate on public.%I for each statement execute function public.price_reference_note()', t);
  end loop;
end $$;

-- 整份重算時才發現的漏算：最近一次差幾列、什麼時候。空的就是沒發生過。
-- 查：select drift_rows, drift_at from public.price_reference_state
alter table public.price_reference_state add column if not exists drift_rows integer, add column if not exists drift_at timestamptz;

-- 每天（UTC）第一次、或挑價規則改了，就整份重算；其他時候只算記下來的卡，加上和它們共用 Cardmarket 商品的卡。
create or replace function public.price_reference_refresh() returns boolean language plpgsql set search_path to '' as $function$
#variable_conflict use_column
declare
  v_marker text := (select md5(string_agg(p.prosrc, '' order by p.proname, p.oid)) from pg_catalog.pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.proname in ('price_reference_best', 'price_products_shared'));
  v_last date;
  v_ids text[];
  v_full boolean;
  v_drift integer;
begin
  -- 一次只跑一個：排程和手動重整同時跑時，先開始的會用較舊的價格蓋掉後面的結果。TRUNCATE 的觸發器改的也是這一列，會等這次做完。
  perform 1 from public.price_reference_state for update;
  v_last := (select s.refreshed_at::date from public.price_reference_state s where s.marker = v_marker);
  -- 先取走記錄再讀價格（後面的快照比較新）：中間才寫入的價格最多多算一次，不會漏。
  with taken as (delete from public.price_reference_dirty returning card_id)
  select array_agg(distinct t.card_id) into v_ids from taken t;
  v_full := v_last is distinct from current_date;
  -- 本來就該變的卡：記下來的、換日後有價格掉出 14 天窗口的，加上共用商品的。整份重算時用來分辨哪些是漏算。
  v_ids := array(
    with changed as (
      select unnest(v_ids) as id
      union
      select s.card_id from public.price_snapshots s
      where v_last < current_date and s.snapshot_date >= v_last - 14 and s.snapshot_date < current_date - 14
    )
    select c.id from changed c
    union
    select b.card_id from changed c join public.price_product_links a on a.card_id = c.id join public.price_product_links b on b.product_id = a.product_id);
  if not v_full and cardinality(v_ids) = 0 then return false; end if;
  with best as materialized (select b.card_id, b.currency, b.amount from public.price_reference_best(case when not v_full then v_ids end) b),
  gone as (
    delete from public.price_reference_mat m
    where (v_full or m.card_id = any(v_ids)) and not exists (select 1 from best b where b.card_id = m.card_id)
    returning m.card_id
  ),
  saved as (
    insert into public.price_reference_mat as m (card_id, currency, amount)
    select b.card_id, b.currency, b.amount from best b
    on conflict (card_id) do update set currency = excluded.currency, amount = excluded.amount
    where (m.currency, m.amount) is distinct from (excluded.currency, excluded.amount)
    returning m.card_id
  )
  select count(*) into v_drift from (select g.card_id from gone g union all select s.card_id from saved s) x
  where v_last is not null and x.card_id <> all (v_ids)
    -- 剛好在這一刻寫入、下一輪才會取走的不算漏算。
    -- shortcut: 同一刻新增的對照，和它共用商品的卡會多算進來；數字常常不是 0 時再改成一起展開。
    and not exists (select 1 from public.price_reference_dirty d where d.card_id = x.card_id);
  if v_drift > 0 then
    update public.price_reference_state set drift_rows = v_drift, drift_at = now();
  end if;
  insert into public.price_reference_state (marker) values (v_marker)
  on conflict (id) do update set marker = excluded.marker, refreshed_at = now();
  return true;
end;
$function$;
revoke all on function public.price_reference_refresh() from public, anon, authenticated, service_role;

-- 觸發器裝好之前的變動沒有記到，所以下一輪先整份重算一次。
insert into public.price_reference_state (marker) values ('') on conflict (id) do update set marker = '';
analyze public.price_reference_mat;

notify pgrst, 'reload schema';
commit;
