-- 目錄載入（read-api loadCatalogRaw、kv-snapshots）每次都 order=created_at.asc&limit=250；沒索引時整表掃描排序約 3.3 秒，
-- 11-30～12-20 共 8811 次，是主庫最耗時的查詢。7 萬列的索引約 2 MB。
create index if not exists tcg_cards_created_at_idx on public.tcg_cards (created_at, id);
