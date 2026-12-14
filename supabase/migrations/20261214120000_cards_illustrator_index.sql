-- 畫家搜尋（/api/search?illustrator=）用 metadata->art->>illustrator 等值查詢，原本沒有索引，冷查實測 12 秒。
-- 只有少數卡有畫家資料，用部分索引，體積小。
create index if not exists tcg_cards_art_illustrator_idx
  on public.tcg_cards ((metadata->'art'->>'illustrator'), id)
  where metadata->'art'->>'illustrator' is not null;
