---
status: accepted
---

# 台灣官方搜尋沒列的高稀有度卡，用策展清單補

台灣官方卡片搜尋沒有列出太陽月亮、劍盾世代擴充包的多數高稀有度卡。無極力量 SC2a、SC2b 官方只列到 145、144 號，篩選 HR 是 0 筆，但實體卡印到 170、172 號。現有同步（ADR 0010、0015、0023）只認官方搜尋，2026-10-14 的完整性稽核也拿它當標準答案，所以一直判成「完全一致」。站長 2026-12-27 決定先補 SC2a 25 張、SC2b 28 張試點，沒問題再看其他系列。

## 規則

- **來源如實標示。** 卡片與版本的 `source` 是 `bulbapedia`，不用台灣官方的來源代碼，也不編造官方詳細頁網址。版本的 `source_url` 留空，因為卡片頁會把它寫成「官方卡表」；參考網址放在 `metadata.referenceUrl`。
- **卡號與稀有度**取自 [Bulbapedia 無極力量卡表](https://bulbapedia.bulbagarden.net/wiki/Infinite_Power_(ATCG))。
- **卡名與稀有度要有第二個來源。** 這批用 TCGplayer 日版 S2a、S3、S3a 超過印刷總數的 53 張核對，卡名加稀有度剛好一對一，沒有多也沒有少。
- **中文名只用台灣官方已有的同名卡，不自行翻譯。** 49 張取自同彈一般版；轟擂金剛猩、智揮猩、捕獲能量、巨炭山取自 S4a。前三張另以日版 S4a 同卡號的日文名確認。
- **`data_status` 是 `pending`。** 台版卡號只有一個來源，也沒看過台版實卡。看到實卡照片後才能改成 `verified`。
- **卡圖留空。** 台版與日版卡號不同，日版對應只記在 `metadata.jpCounterpart`，不連結、不借圖。
- 只新增，帶批次標記 `metadata.curatedBatch`，並附退回 SQL。

逐張核對表在 `docs/evidence/curated/pokemon-tw-sc2-20261227/cards.csv`。SQL 是 `supabase/migrations/20261227230000_pokemon_tw_sc2_pilot.sql`，測試是 `test/pokemon-tw-sc2-pilot-migration.test.mjs`。

## 稽核

`npm run catalog:gaps` 的 `summary.expansionsWithoutSecretCards` 列出「擴充包，但沒有任何卡超過印刷總數」的寶可夢系列。這是提醒，不代表一定缺卡。用 2026-10-02 的官方存檔試算會標出 31 個系列，包含 SC2a、SC2b。只缺一部分的系列（例如 SC1a 有 SR、缺 HR 和 UR）抓不到，仍要對卡表。

## 影響

- 之後若官方補列這些卡，ADR 0023 的補號流程會因為既有卡號不在官方清單或已被占用而停下，要先決定是否改用官方資料。
- 卡片頁的資料來源會顯示 `bulbapedia`。
- 卡片表的寫入前觸發器在 `on conflict do nothing` 略過時仍會更新作品列。要做到重跑零異動，得先排除已有的卡。
