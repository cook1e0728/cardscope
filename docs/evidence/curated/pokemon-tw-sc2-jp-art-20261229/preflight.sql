with batch as (
  -- 上線前唯讀檢查（一列）。執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-sc2-jp-art-20261229/preflight.sql --read-only（開頭要是 with，註解放裡面，工具才收）
  -- 預期 cards 53、tw_only 53、linked 0、with_image 0、priced 0、borrowed 0。數字不同就先不要套用；套用後 with_image 和 borrowed 都是 53。
  -- 53 張以外會受影響的舊卡，看同資料夾的 other-jp-only.sql。
  select c.id, c.canonical_id from public.tcg_cards c where c.metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227'
)
select
  (select count(*) from batch) cards,
  (select count(*) from batch b where exists (select 1 from public.tcg_printings p where p.card_id = b.id)
    and not exists (select 1 from public.tcg_printings p where p.card_id = b.id and p.region is distinct from 'TW')) tw_only,
  (select count(*) from public.tcg_cards c join batch b on b.id = c.canonical_id where c.id <> b.id) + (select count(*) from batch where canonical_id <> id) linked,
  (select count(*) from batch b where exists (select 1 from public.card_images i where i.card_id = b.id)
    or exists (select 1 from public.tcg_printings p where p.card_id = b.id and p.image_url is not null)) with_image,
  (select count(*) from batch b where exists (select 1 from public.price_snapshots s where s.card_id = b.id)) priced,
  (select count(*) from public.card_images i where starts_with(i.rights_note, 'ADR 0078 暫用日版卡圖（pokemon-tw-sc2-jp-art-20261229） stand-in:')) borrowed;
