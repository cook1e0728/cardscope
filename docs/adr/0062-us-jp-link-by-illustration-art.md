---
status: accepted
---

# 美版寶可夢插畫稀有卡（AR／SAR）以「同稀有度＋同畫家＋同寶可夢」連結日版作品層

ADR 0001 讓日版寶可夢各自成立 canonical、不與美版連結；ADR 0003、0015 與 0024 已以官方編號與 Provider ID 陸續連結日版與台版，但美版卡（`pokemon-pokemontcg-*`、來源 `pokemontcg`、印刷地區 `US`）因美版系列會合併並重編卡號，官方卡號無法證明身分，過去一律未連結。本 ADR 僅就插畫稀有卡（AR／SAR）取代 ADR 0001 中「不與美版連結」的限制；一般稀有度因卡圖會在多張卡與不同系列重複使用，維持不連結。

決定（2026-12-09，使用者核准）：

- **適用範圍**：僅限插畫稀有卡——美版 `metadata.normalizedRarityCode` 為 `AR`（原文 Illustration Rare）對應日版 printing `rarity_code` `AR`；美版 `SAR`（Special Illustration Rare）對應日版 `SAR`。每張插畫稀有卡的卡圖都是獨立新作，可作跨區同一張卡的可靠證據。
- **身分證據**：**同稀有度等級＋同畫家＋同寶可夢**。
  - 畫家正規化：NFKC、轉小寫，只保留 `a-z0-9`、假名與 CJK 字元。美版資料庫原本沒有畫家欄位，計畫產生器依序自 `pokemon-tcg-data`（EN）與 TCGdex EN 補齊；缺畫家的日版卡自 TCGdex JA 補齊，回應皆可快取重跑。
  - 同寶可夢：排序後的全國圖鑑編號相等（美版 `metadata.nationalPokedexNumbers` 對日版 `metadata.art.dexId`）；任一邊缺少圖鑑編號時，改比中文名 `name_zh`（NFKC、去空白）。
- **唯一性與跳過規則**：美版卡必須在兩組條件合併後只對應到**唯一一個**日版 `canonical_id`（同一日版 canonical 下若有多筆日版列，合併計為 1 個候選，優先選本身已有畫家資料的日版卡），且同一份計畫中不得有另一張美版卡對應到同一個日版 canonical。其餘一律跳過並記錄原因：`US_ALREADY_LINKED`（美版卡已連結他處）、`NO_ARTIST`（無畫家資料）、`NO_MATCH`（無符合候選）、`AMBIGUOUS`（對應到多個日版 canonical）、`JP_SHARED`（多張美版卡對應到同一個日版 canonical）。
- **寫入路徑**：`private.link_pokemon_us_jp_art`（規則 `adr-0062`，每次 ≤100 列，以專屬 advisory lock 序列化，資料庫端逐列重查來源、印刷地區、稀有度等級、`canonical_id`、日版既有畫家一致性與美版 canonical 未共用；支援 dry-run 回滾、重播零異動、沿用追加式稽核表 `private.catalog_jp_tw_link_audit`）。只更新美版卡的 `canonical_id` 與 `metadata`（`linkedCardId`、`linkBasis: 'same-art-illustrator'`、`linkRule: 'adr-0062'`，以及合併寫入 `metadata.art` 的 `illustrator`／`illustratorSource`），絕不改動名稱。
- **還原路徑**：美版卡原本專屬的 `tcg_canonical_cards` 列全程保留不刪除；如需還原，將美版卡的 `canonical_id` 設回自身 `id` 即可。

## Consequences

- 2026-12-09 乾跑結果：全庫 763 張美版 AR／SAR 卡中，可唯一連結 713 張；跳過 50 張，包含 `JP_SHARED` 2 張（兩張美版鯉魚王同時對應日版 SV1a 080）、`AMBIGUOUS` 12 張（厄鬼椪各面具、地區形態喵喵、兩張皮卡丘 ex、噴火龍 ex、葉伊布等）、`NO_MATCH` 36 張。
- 連結後，這批美版插畫稀有卡與對應的日版（及已連結的台版）共用同一個作品層，詳細頁可跨區並列版本與價格參考。
- 普通稀有度美版卡與跳過的 50 張插畫稀有卡維持不連結，避免把不同卡圖或複數候選誤併到同一個作品層。
