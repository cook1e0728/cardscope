with tw as (
  -- 上線 B 之前的唯讀統計（一列）：53 張以外，有多少台版寶可夢卡會因 separateBorrowedArt 改變畫面。判斷規則與 providers/catalog-core.mjs 的 imageRegion 相同。
  -- 執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-sc2-jp-art-20261229/other-jp-only.sql --read-only（開頭要是 with，註解放裡面，工具才收）
  select c.id, c.canonical_id, c.series_id from public.tcg_cards c
  where c.game_id = 'pokemon' and coalesce(c.metadata->>'curatedBatch', '') <> 'pokemon-tw-sc2-pilot-20261227'
    and exists (select 1 from public.tcg_printings p where p.card_id = c.id)
    and not exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.region is distinct from 'TW')
), art as (
  select i.card_id, i.source, i.image_url url, lower(trim(coalesce(i.language, ''))) lang, lower(trim(coalesce(i.source, ''))) src, false on_printing
  from public.card_images i join tw on tw.id = i.card_id
  where i.image_url <> '' and i.image_rights_status is distinct from 'not-displayable' and (i.image_license_expires_at is null or i.image_license_expires_at > now())
  union all
  select p.card_id, p.source, p.image_url, '', '', true
  from public.tcg_printings p join tw on tw.id = p.card_id
  where p.image_url <> '' and p.image_rehost_required is not true and p.image_rights_status is distinct from 'not-displayable'
), marked as (
  select a.*, a.url ~* '^https://(www\.pokemon-card\.com|assets\.tcgdex\.net/ja)/' or (not a.on_printing and (a.lang like 'ja%'
      or (a.lang !~ '^(zh-tw|zh-hant|zh-cn|zh-hans)$|^zh-hant-tw|-(tw|hk|cn)$|^(ko|en)' and (a.src like '%official-jp%' or a.src ~ '-(ja|jp)$')))) jp
  from art a
), per as (
  select tw.id, tw.series_id, bool_or(m.jp) has_jp, bool_or(not m.jp) has_own,
    bool_or(m.jp and m.url ~* '^https://(asia\.pokemon-card\.com/tw|assets\.tcgdex\.net/zh-tw)/') tw_url_tagged_ja,
    exists (select 1 from public.tcg_cards o where o.canonical_id = tw.canonical_id and o.id <> tw.id) linked,
    exists (select 1 from public.price_snapshots s where s.card_id = tw.id and s.provider = 'cardmarket' and s.snapshot_date >= current_date - 5) in_movers_pool,
    exists (select 1 from public.card_hot_top_ids(7, 50, 1) h where h.card_id = tw.id) in_hot_top50
  from tw join marked m on m.card_id = tw.id group by tw.id, tw.series_id, tw.canonical_id
), hit as (select * from per where has_jp)
select
  count(*) affected,                                              -- 會變的總張數
  count(*) filter (where not has_own) only_jp_art,                -- 只有日版圖：熱門卡、收藏縮圖等處會變成沒圖
  count(*) filter (where has_own) switches_to_own_art,            -- 另有自己的圖：改顯示自己的圖
  count(*) filter (where not has_own and linked) only_jp_art_linked,
  count(*) filter (where not has_own and in_hot_top50) losing_art_in_hot,
  count(*) filter (where in_movers_pool) could_show_unlabelled_in_movers, -- 漲跌榜不經過這段程式，可能出現沒標示的日版圖
  count(*) filter (where tw_url_tagged_ja) tw_url_tagged_ja,       -- 應為 0：台版網址卻標成日文，會被誤當日版圖
  (select count(distinct m.card_id) from marked m where not m.jp and m.url like 'https://product-images.tcgplayer.com/%') tcgplayer_not_marked_ja, -- 沒標日文的 TCGplayer 圖，程式認不出是不是日版
  (select jsonb_object_agg(series_id, n) from (select series_id, count(*) n from hit where not has_own group by 1 order by 2 desc limit 30) t) only_jp_art_by_series
from hit;
