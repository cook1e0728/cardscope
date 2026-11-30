-- P0-D（使用者 2026-11-30 同意）：刪除網站不讀的 tcg_card_names（69,390 列、26 MB），主庫要壓在 440 MiB 煞車線下。
--   卡名一律存在 tcg_cards（name_zh／name_ja／name_en＋metadata）；catalog-sync 已停寫這張表。
--   private.promote_pokemon_tcgdex_candidates 是 20260920 的舊升級函式，沒有任何程式或排程呼叫，表刪掉後也不能用，一併刪除。
--   只改主庫；副庫 cardscope-ip2 的同名表很小，不動。
--
-- ===== 回滾 =====
--   1. 依 20260905_catalog_identity_hardening.sql、20260907_catalog_enrichment_provenance.sql 重建表與索引。
--   2. 從 docs/evidence/cleanup-20261130/tcg_card_names.jsonl.gz 匯回（欄位：id, card_id, locale, name, name_type,
--      source_url, data_status, created_at, updated_at, source, metadata）。
--   3. 需要舊升級函式時重新套用 20260920062403_pokemon_tcgdex_trifield_promotion.sql。

drop function if exists private.promote_pokemon_tcgdex_candidates(bigint[], text, text, text);
drop table if exists public.tcg_card_names;
