-- 加速 tcg_printings.local_card_number 的 ILIKE 版本卡號查詢（主庫與第二庫皆可套用；本 PR 僅附檔、不自動套用）。
--
-- 實測未加索引時（主庫 ubiaftrvmywwmifqzmik，92,791 列，tcg_printings 總計 74 MB）：
--   EXPLAIN ANALYZE Seq Scan（冷）= 6,780 ms、（熱）= 2,501–3,866 ms。
-- 預期加索引後：GIN trigram Bitmap Index Scan 約 2–20 ms。
--
-- 大小估算：
--   - 主庫（目前 406 MB，警戒線 430 MB）：90,963 筆非空 local_card_number，平均 4.6 bytes、12,384 個相異值，
--     對照同庫 tcg_cards_search_names_trgm_idx（11 MB，平均 45+ bytes），預估約 2.5–4.5 MB（套用後約 409–411 MB）。
--   - 第二庫 ip2（遊戲王 + UA，kcqtmmurmggitbivonll）：建議優先套用於第二庫，預估約 3–6 MB。
--
-- 回復 SQL（Rollback）：
--   drop index if exists public.tcg_printings_local_card_number_trgm_idx;

create index if not exists tcg_printings_local_card_number_trgm_idx
  on public.tcg_printings using gin (local_card_number extensions.gin_trgm_ops)
  where local_card_number is not null;
