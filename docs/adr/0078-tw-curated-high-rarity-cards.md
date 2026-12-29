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
- **網站上要看得出來。** 版本帶 `metadata.officialListing = 'tw-not-listed'`，卡片牆和卡片頁會顯示「非官方卡號，待確認」（照日版推定的卡改標「依日版推定」，見下方），沿用日版「官方未列」的標示。確認實卡後，拿掉這個欄位並把 `data_status` 改成 `verified`，標示就會消失。
- **卡圖預設留空；確認配對後可暫用日版圖。** 2026-12-28 站長決定無極力量 SC2a、SC2b 先試；2026-12-29 決定其他舊彈「先分批補有把握的」，見下方「分批補其他舊彈」。必須全部符合：
  - 台灣官方卡片搜尋沒有這張卡的圖。舊卡表 PDF 裡帶 sample 浮水印的樣圖不算可用圖。官方只是暫時連不上的，適用 ADR 0031 的補充，不適用這條。
  - 已看過台版卡面，確認和日版是同一張插圖、同一稀有度。只有卡名相同不算。逐張記下日版系列、卡號、商品編號與依據。
  - 這一批的例外：27 張 SR（SC2a 146–157、SC2b 145–159）已和台灣官方卡表 PDF 的卡面並排對過。26 張 HR／UR（SC2a 158–170、SC2b 160–172）沒看過台版卡面，是依「卡名加稀有度在日版三彈中只有一張」推定，站長 2026-12-28 同意一起放；看到實卡不符就撤下。
  - 顯示這張圖的地方都要標「暫用日版卡圖」。放不下標示的位置不顯示這張圖。
  - 只外連來源登記表已接受的來源，不轉存，不新增網域。
  - 只借圖。不連結日版作品、不新增日版版本，也不帶入日版價格。日版對應仍記在 `metadata.jpCounterpart`。
  - 有台版圖後改用台版圖。這批的 `rights_note` 帶 `stand-in:`，補圖工具仍把這些卡當成缺台版圖。**目前不會自動補**：每週排程只處理站內沒有的系列，`sync-pokemon-tw-new-series.mjs --images` 也找不到這批，要手動準備缺圖清單與官網存檔，用 `scripts/build-pokemon-tw-card-images-plan.mjs` 補。補上後畫面改用台版圖；日版圖那一列留著當備援，不刪除，只在台版圖載不到時出現，照樣標示。權利人或來源要求時立即下架。
  - 這是站長接受的風險，不代表已取得授權。逐張清單在 `docs/evidence/curated/pokemon-tw-sc2-jp-art-20261229/art-map.csv`。
- 只新增，帶批次標記 `metadata.curatedBatch`，並附退回 SQL。
- **已有資料就停下，不重複建卡。** 同系列已有同號的卡或版本（先去掉空白、本系列代碼前綴、分母、前導零並忽略大小寫，所以 `SC2a-146`、`0146`、`146/145` 都算 146；號碼欄沒有數字就看 `provider_id`）、同 id 的別張卡，或同 id 的作品列而沒有這一批的卡，整批都不寫入。
- **退回只刪這一批建立的。** 作品列的 `created_at` 和卡片不同（表示原本就有）、已有別的卡連到這一批，或後來多了別的版本、卡圖，就停下不刪。

**套用前先跑唯讀檢查** `docs/evidence/curated/pokemon-tw-sc2-20261227/preflight.sql`，預期 0 筆；有任何一筆就不套用。

逐張核對表在 `docs/evidence/curated/pokemon-tw-sc2-20261227/cards.csv`。SQL 是 `supabase/migrations/20261227230000_pokemon_tw_sc2_pilot.sql`，測試是 `test/pokemon-tw-sc2-pilot-migration.test.mjs`。

## 分批補其他舊彈（2026-12-29）

站長 2026-12-29 決定，劍盾世代的其他舊彈分批補，沿用上面的規則、標示、價格規則與退回方式。盤點 739 張，能做 693 張，排除 46 張。

- **台日同號是推定，不是已確認。** 依據：22 彈可比的 1,687 張有 1,684 張台日同號，S12、S12a 官方有列的 72 張大獎也都同號。日版的卡號、稀有度、卡名用日本官方卡表和 TCGplayer 核對，日本官方沒列的只有 TCGplayer，再看日版圖上印的字。清單的 `match` 欄逐張寫「推定」或「已對過繁中卡面」。這一點放寬了上面「已看過台版卡面」的條件，看到實卡不符就撤下。
- **來源標 `tcgplayer`。** 這些卡的號碼與稀有度取自日版資料，沒有台版卡表可引用。`metadata.referenceUrl` 是日版商品頁，`provider_id` 是「系列-卡號」，不是商品編號，補價程式不會拿它去查價。
- **卡片、版本、日版圖寫在同一份 SQL。** 會標示日版圖的程式已在 PR #333 上線，不必再分兩次。退回分兩種：整批退，或只撤圖。
- **以下不放：** 找不到台灣官方中文名的（S4a 191、192、197，S8b 263）；「博士的研究」分不出官方寫法的（S8b 266，S10b 082、089）；沒有稀有度的基本能量（S12a 251–258）；SC1a、SC1b 31 張（分不出屬於哪一彈，也不知道台版卡號）。
- **日版也有同樣的系列代號與卡號**（例如 S11-101），和無極力量不同。查價、補圖、搜尋都要看地區，測試放了同號的日版卡與價格來確認。ADR 0024 的同號連結工具會略過 `pokemon-curated-tw-` 開頭的卡，因為它們的號碼就是從日版推定的；整系列的名稱檢查也不算它們。資料庫函式從 `20261229161000_link_same_number_refuse_curated.sql` 起用同一條規則拒絕，後續各批直接適用。卡片頁的「日本網購現售價」用日文名加卡號查，這批可能查到日版商品；那一區本來就標明是日本網購、不保證是這張卡，不算台版價格。

| 批 | 系列 | 張數 | 狀態 |
|---|---|---:|---|
| 1 | S12 11、S12a 4、S11 27、S11a 26、S10a 28、S10b 20、S10P 21、S10D 21、S4 21 | 179 | 已上線（2026-12-29，PR #345） |
| 2 | S9 27、S9a 26、S8 29、S8b 99 | 181 | 已上線（2026-12-30，PR #350＋#352） |
| 3 | S7D 23、S7R 23、S6a 32、S6H 25、S6K 25、S5a 26、S5R 21、S5I 21 | 196 | 已上線（2026-12-30，PR #350＋#352） |
| 4 | S4a 137 | 137 | 已上線（2026-12-30，PR #350＋#352） |

第一批：`supabase/migrations/20261229150000_pokemon_tw_secret_batch1.sql`，逐張依據與查核 SQL 在 `docs/evidence/curated/pokemon-tw-secret-batch1-20261229/`，測試是 `test/pokemon-tw-secret-batch1-migration.test.mjs`。S4 的 11 張 SR 對過香港站官方卡表 PDF 的繁中卡面，其餘 168 張是推定。

第 2–4 批：`supabase/migrations/20261229170000_pokemon_tw_secret_batch2.sql`、`20261229170500_…batch3.sql`、`20261229171000_…batch4.sql`，各有整批退回與只撤圖兩份退回檔，逐張依據在 `docs/evidence/curated/pokemon-tw-secret-batch2-20261229/`、`batch3`、`batch4`，測試是 `test/pokemon-tw-secret-batch234-migration.test.mjs`。

- 514 張日版圖逐張看過，印的卡號、稀有度、日文名都和名單相同。沒有一張對過中文卡面，全部寫 `'tw-jp-inferred'`。
- 中文名多數取自有卡號的官方卡。沒有卡號的 12 張：基本能量 8 張對站上的 S8a（用屬性代碼當號碼），莫魯貝可V-UNION 4 張對站上的 S8b 056–059。
- 日本官方卡表沒列、只有 TCGplayer 的有 122 張，`cards.csv` 的 `basis` 欄有寫。
- 中文名照站上台灣官方卡的寫法，包含全形字：S8b-233、S8b-234、S5I-073 是「謎擬ＱV」「謎擬ＱVMAX」（官方存檔是半形 Q）。卡名有全形字時，`search_text` 多存一份半形小寫，用半形才搜得到。
- 三批各自獨立，順序不拘，單獨退一批不影響另外兩批。重跑只補缺的卡，不會蓋掉單張更正；整批退回再套用則會回到推定。
- **網站要退到 PR #345 之前的版本，先把已寫入的這幾批都退掉**，舊程式不認得 `'tw-jp-inferred'`。

## 依日版推定的標示（2026-12-29）

站長 2026-12-29 決定：沒看過中文卡面、照日版推定的大獎卡可以放上網站，並標明「依日版推定」。

- **判斷依據在資料裡。** 版本的 `metadata.officialListing = 'tw-jp-inferred'` 顯示「依日版推定」，`'tw-not-listed'` 顯示「非官方卡號，待確認」，兩個只會出現一個。前端不寫卡號清單。這個欄位本來就在瀏覽、搜尋、詳細頁的回傳白名單，不必改 API。
- **範圍：** 無極力量 26 張 HR／UR（SC2a 158–170、SC2b 160–172），加上第一批的 168 張。對過中文卡面的不標：無極力量 27 張 SR、S4 的 11 張 SR。
- **顯示位置：** 卡牆與搜尋結果（圖鑑、清單）、搜尋建議、載入中的預覽、卡片頁、放大檢視。可以和「暫用日版卡圖」並存。價格規則不變。
- **第 2–4 批**的推定卡，新增時直接寫 `'tw-jp-inferred'`；對過卡面的寫 `'tw-not-listed'`。
- **先部署網站再改資料，退回時先退資料再退網站。** 每次改完資料都要跑 `node scripts/clear-browse-cache.mjs --delete`，清完才能退網站。舊程式不認得這個值，順序反了或沒清快取，卡片會沒有任何卡號標示。這支腳本只清卡牆那一份，清不到各地節點的快取：不急的話，清完等 3 小時再退網站；馬上退，部分推定卡最多約 3 小時只剩「暫用日版卡圖」。

確認一張卡之後，只改資料就能拿掉標示。先查 `select card_id, data_status, metadata->>'officialListing' from public.tcg_printings where card_id = '<卡片 id>'`，確定只有一筆，再依情況執行：

| 情況 | 做法 |
|---|---|
| 看到台版實卡，全部相符 | `update public.tcg_printings set metadata = metadata - 'officialListing', data_status = 'verified', updated_at = now() where card_id = '<id>' and metadata->>'officialListing' = 'tw-jp-inferred'`，並把 `tcg_cards` 同一張的 `data_status` 改成 `verified` |
| 只對過中文卡面，還沒看過台版實卡 | 同一句，改成 `metadata = metadata || '{"officialListing": "tw-not-listed"}'`，`data_status` 不動 |
| 和實卡不符 | 先撤這張的日版圖，再改正卡號或稀有度；不要只拿掉標示 |

改完跑 `node scripts/clear-browse-cache.mjs --delete`。改錯了，把 `officialListing` 設回 `'tw-jp-inferred'`，兩張表的 `data_status` 都設回 `'pending'`。補上台版官方圖時，等於看得到台版卡面，要一起照上表更正，否則提示仍會寫卡圖是推定的。標示 SQL 重跑不會蓋掉更正過的卡；例外是整批都沒有推定標示時（剛退回，或全部更正完）再套用：看過實卡的會跳過，「只對過卡面」的會被標回推定，要再改一次。

**重新套用前：** 退回標示後再套用，會把「只對過中文卡面」的更正蓋回「依日版推定」；已確認實卡的不受影響。退回前先記下更正過的卡：`select card_id from public.tcg_printings where metadata->>'curatedBatch' in ('pokemon-tw-sc2-pilot-20261227', 'pokemon-tw-secret-batch1-20261229') and metadata->>'officialListing' = 'tw-not-listed'`，和兩份名單 `match` 欄原本就對過的 38 張相比，多出來的就是。重新套用後再逐張改回。

SQL：`supabase/migrations/20261229160000_pokemon_tw_sc2_inferred_label.sql`（只動 26 筆）、`20261229160500_pokemon_tw_secret_batch1_inferred_label.sql`（只動 168 筆），退回檔同名。查核用 `docs/evidence/curated/pokemon-tw-inferred-label-20261229/status.sql`。

## 稽核

`npm run catalog:gaps` 的 `summary.expansionsWithoutSecretCards` 列出「擴充包，但沒有任何卡超過印刷總數」的台版寶可夢系列。站內系列名會去掉「擴充包」，所以改用系列代碼查官方存檔的原標籤與印刷總數，不看站內名稱，也不用 `metadata.total`。資料不夠、判斷不了的列在 `summary.secretCheckSkipped`，不會當成沒問題。這是提醒，不代表一定缺卡。用 2026-10-02 的官方存檔試算會標出 31 個系列，包含 SC2a、SC2b。只缺一部分的系列（例如 SC1a 有 SR、缺 HR 和 UR）抓不到，仍要對卡表。

## 影響

- 之後若官方補列這些卡，ADR 0023 的補號流程會因為既有卡號不在官方清單或已被占用而停下，要先決定是否改用官方資料。
- 卡片頁的資料來源，無極力量顯示 Bulbapedia，其他舊彈顯示 TCGplayer。
- 卡片表的寫入前觸發器在 `on conflict do nothing` 略過時仍會更新作品列。要做到重跑零異動，得先排除已有的卡。
