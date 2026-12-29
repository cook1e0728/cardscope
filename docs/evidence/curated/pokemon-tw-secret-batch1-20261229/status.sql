with batch as (
  -- 寫入前後的唯讀查核（一列）。執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-secret-batch1-20261229/status.sql --read-only（開頭要是 with，註解放裡面，工具才收）
  -- 寫入前全部 0，只有 other_cards 是 916。寫入後 cards、tw_only、printings、borrowed、with_label 都是 179，other_cards 不變，linked、other_images、priced 是 0。
  select c.id, c.canonical_id from public.tcg_cards c where c.metadata->>'curatedBatch' = 'pokemon-tw-secret-batch1-20261229'
)
select
  (select count(*) from batch) cards,
  (select count(*) from public.tcg_printings p join batch b on b.id = p.card_id) printings,
  (select count(*) from batch b where exists (select 1 from public.tcg_printings p where p.card_id = b.id)
    and not exists (select 1 from public.tcg_printings p where p.card_id = b.id and p.region is distinct from 'TW')) tw_only,
  (select count(*) from public.tcg_printings p join batch b on b.id = p.card_id where p.metadata->>'officialListing' = 'tw-not-listed') with_label,
  (select count(*) from public.card_images i join batch b on b.id = i.card_id where starts_with(i.rights_note, 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch1-20261229） stand-in:')) borrowed,
  (select count(*) from public.card_images i join batch b on b.id = i.card_id where not starts_with(coalesce(i.rights_note, ''), 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch1-20261229） stand-in:')) other_images,
  (select count(*) from public.tcg_cards c join batch b on b.id = c.canonical_id where c.id <> b.id) + (select count(*) from batch where canonical_id <> id) linked,
  (select count(*) from batch b where exists (select 1 from public.price_snapshots s where s.card_id = b.id)) priced,
  (select count(*) from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-s12', 'pokemon-tcgdex-tw-s12a', 'pokemon-tcgdex-tw-s11', 'pokemon-tcgdex-tw-s11a', 'pokemon-tcgdex-tw-s10a', 'pokemon-tcgdex-tw-s10b', 'pokemon-tcgdex-tw-s10p', 'pokemon-tcgdex-tw-s10d', 'pokemon-tcgdex-tw-s4') and not exists (select 1 from batch b where b.id = c.id)) other_cards;
