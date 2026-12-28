-- 上線前唯讀檢查（一列）。執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-sc2-jp-art-20261229/preflight.sql --read-only
-- 預期 cards 53、tw_only 53、linked 0、with_image 0、priced 0。數字不同就先不要套用。
-- other_tw_with_jp_only：其他台版寶可夢卡裡，只有日版圖的張數。程式上線後它們也會改標「暫用日版卡圖」，且熱門卡、收藏縮圖等處不再顯示那張圖。
with batch as (
  select c.id, c.canonical_id from public.tcg_cards c where c.metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227'
), jp as (
  select i.card_id from public.card_images i join public.tcg_cards c on c.id = i.card_id and c.game_id = 'pokemon'
  where i.image_url is not null group by i.card_id having bool_and(coalesce(i.language, '') ilike 'ja%')
)
select
  (select count(*) from batch) cards,
  (select count(*) from batch b where exists (select 1 from public.tcg_printings p where p.card_id = b.id)
    and not exists (select 1 from public.tcg_printings p where p.card_id = b.id and p.region is distinct from 'TW')) tw_only,
  (select count(*) from public.tcg_cards c join batch b on b.id = c.canonical_id where c.id <> b.id) + (select count(*) from batch where canonical_id <> id) linked,
  (select count(*) from batch b where exists (select 1 from public.card_images i where i.card_id = b.id)
    or exists (select 1 from public.tcg_printings p where p.card_id = b.id and p.image_url is not null)) with_image,
  (select count(*) from batch b where exists (select 1 from public.price_snapshots s where s.card_id = b.id)) priced,
  (select count(*) from jp where card_id not in (select id from batch)
    and exists (select 1 from public.tcg_printings p where p.card_id = jp.card_id)
    and not exists (select 1 from public.tcg_printings p where p.card_id = jp.card_id and (p.region is distinct from 'TW' or p.image_url is not null))) other_tw_with_jp_only;
