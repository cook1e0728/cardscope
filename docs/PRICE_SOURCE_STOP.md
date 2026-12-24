# 停用 TCGCSV 或 TCGdex 價格的步驟

收到來源或權利人反對時照這份做。鞋店（SNKRDUNK）的下架在 ADR 0068「撤回」。依 2026-12-24 的程式核對（main 574ee19），還沒有實際演練過。

**站長決定（2026-12-24）：** 從 TCGCSV 取得的 TCGplayer 價格先維持使用；對方反對就停用。上游授權仍不明（risk-accepted），這個決定不是取得授權。

只停收集不夠：卡片、卡牆上的舊價格最久還會留 14 天，走勢圖和收藏頁的舊紀錄留得更久。所以分成「停止收集」和「隱藏已存價格」兩段，兩段都要做。

## 先看誰反對

| 反對的是 | 要做 |
|---|---|
| TCGCSV | A |
| TCGplayer | A 加 B，另外刪掉舊的 TCG API 列（`provider = 'tcgplayer' and variant like 'tcgapi-%'`，同一份 TCGplayer 資料，已不排程）。TCGdex 也轉送 TCGplayer 價，而且沒有單獨的開關；只想留 Cardmarket 就要先改程式，讓 `providers/tcgdex-pricing.mjs` 不讀 `tcgplayer` |
| Cardmarket 或 TCGdex | B |

卡圖不在這份步驟裡：有些日版老卡和缺圖的卡外連 TCGplayer 的圖，TCGplayer 反對時要另外處理。

## 價格存在哪裡

| 位置 | TCGCSV | TCGdex |
|---|---|---|
| 資料庫 `price_snapshots` | `provider = 'tcgplayer'`，`variant` 以 `tcgcsv-` 開頭（寶可夢日版） | `provider = 'cardmarket'`，以及 `variant` 沒有 `tcgcsv-`、`tcgapi-` 前綴的 `tcgplayer` |
| KV 價格包 `snkrdunk-prices:v2:0`～`15` | 每張卡的 `us`（ADR 0074：航海王、七龍珠、黑白雙翼、寶可夢美版，和寶可夢日版） | 沒有 |
| Storage 封存 `price-archive`（16 天前的列，走勢圖會讀） | 2026-12-22 前後開始寫入，約 2027 年 1 月上旬起才會有 | 已經有 |
| 開卡片頁時即時查 | 沒有 | 有（`/api/cards/:id/market`） |

ADR 0073 的 `others`（初版、鏡面版）是鞋店價格，不受影響。

## A. 停用 TCGCSV

**停止收集（兩個地方都要停）**

1. GitHub Actions：刪掉 `.github/workflows/background-jobs.yml` 裡 `50 18 * * *` 的排程和對應的 `case`，合併到 main。正在跑的 `tcgcsv-pricing` 用 `gh run cancel <編號>` 取消。
   - `source-registry.json` 的 `tcgcsv` 改成 `collectionEnabled: false` **不會停**，這個工作沒有檢查它；仍要一起改，讓紀錄正確。
   - 不要停用整個 workflow，其他每日工作也在裡面。
2. 站長電腦的爬蟲資料夾：刪掉 `publish_site.py` 裡把 `us_prices.refresh()` 的結果寫進 `["us"]` 的那個迴圈（兩行）。只清空 `us_prices.py` 的 `GAMES` 沒用，它會沿用上次存的價格。

**隱藏已存價格**

3. KV：在同一個資料夾執行 `py -3.12 -X utf8 publish_site.py`，用沒有 `us` 的內容蓋掉 16 包，鞋店價照常。每日排程（05:30）正在跑時先等它結束，否則它會把舊內容寫回去。約 6 分鐘內消失（KV 同步約 1 分鐘，加 5 分鐘快取）。成功後刪掉 `cache/us_prices.json`。
   - 站長電腦不能用時：把 `providers/snkrdunk-prices.mjs` 的 `const us = …` 改成 `const us = null`，部署 Worker。
   - 不要用 `publish_site.py --remove`，那會連鞋店價一起刪掉。
4. 資料庫：照下面「刪除已存的列」，條件是 `provider = 'tcgplayer' and variant like 'tcgcsv-%'`。
5. 照下面「清快取」和「封存檔」。

KV 要先停再刪資料庫：`us` 只補沒有參考價的卡，先刪資料庫的話，下一次收集會把這些卡補回 KV。

## B. 停用 TCGdex 價格

只停價格，不影響 TCGdex 的卡片資料。

**停止收集**

1. 先設 `gh variable set PRICE_SNAPSHOT_ENABLED --body false`，再取消正在跑的 `price-snapshot`。
2. 把 `source-registry.json` 的 `tcgdex-pricing` 改成 `collectionEnabled: false`，合併到 main 並**部署 Worker**。每日快照和卡片頁的即時查詢都看這個設定，沒部署的話即時查詢不會停。

**隱藏已存價格**

3. 照下面「刪除已存的列」：
   - Cardmarket：`provider = 'cardmarket'`
   - TCGdex 轉來的 TCGplayer：`provider = 'tcgplayer' and variant not like 'tcgcsv-%' and variant not like 'tcgapi-%'`
4. 照下面「清快取」和「封存檔」。

影響很大：Cardmarket 是寶可夢歐美參考價的主要來源，漲跌榜也只用它，刪完漲跌榜會是空的。TCGCSV 還在用的話，每日對價只補「14 天內沒有 Cardmarket 價格」的日版卡，之後會自動多補一些。

## 共用步驟

### 刪除已存的列

現在的程式沒有「保留但不顯示」的開關：卡牆、卡片頁、收藏、走勢圖各自直接讀這張表，所以要刪列才會全部消失。**刪除不能復原，先給站長看筆數並取得同意。**

1. 看筆數：`node scripts/run-sql.mjs --read-only -e "select provider, count(*) from public.price_snapshots where <條件> group by provider"`
2. 刪除：`node scripts/run-sql.mjs -e "delete from public.price_snapshots where <條件>"`。逾時就加上 `snapshot_date = '<日期>'`，一天一天刪。
3. 重整排序：`node scripts/run-sql.mjs -e "refresh materialized view concurrently public.price_reference_mat"`（不跑的話，每小時 40 分會自動重整）。

### 清快取

刪完等 10 分鐘，讓伺服器記憶體裡的參考價過期，再依序做：

1. 重做首頁大獎與系列大獎：`gh workflow run kv-snapshots.yml -f targets=pack-prizes,series-hits`
2. 刪掉備份用的舊回應，每個 key 跑一次 `npx wrangler kv key delete "<key>" --binding SNAPSHOT_KV --remote`：`lastgood:v1:hot-cards`、`lastgood:v1:price-movers`、`lastgood:v1:cards:pokemon:rarity-desc:40`
3. 清掉依價格排序的第一頁：`node scripts/clear-browse-cache.mjs --delete`
4. 在 Cloudflare 後台清除快取。不清的話，卡牆最久再留約 1.5 小時、卡片頁約 3 小時、走勢圖約 13 小時（ADR 0072）。

### 封存檔（走勢圖）

刪資料庫不會動到 Storage 的封存檔，走勢圖仍會畫出 16 天以前的價格。**目前沒有工具可以從封存檔刪掉單一來源**，要改程式：在 `providers/read-api.mjs` 的 `loadPriceHistory` 與 `server.mjs` 的同一段，合併封存前先濾掉該來源，再部署。對方要求連封存一起刪除時，另外寫清理程式。

## 做完要確認

- 找三張原本有該來源價格的卡，看卡片頁頭條、各平台價格、走勢圖，再看卡牆和收藏總值，都不再出現。
- `/api/snkrdunk-prices?card=<卡片 ID>` 沒有 `us`（停 A 時），鞋店價還在。
- 隔天再看一次，確認排程沒有寫回來。
- 更新網站的資料來源說明（`index.html`、`docs/PAGE_COPY_PRIVACY_SOURCES.md`、各語系檔）、ADR 0036 或 0074，以及 `docs/AGENT_BATON.md`。
- 回信給對方，寫明停止的日期與範圍。網站公布的時限是 5 個工作天內回覆，核實成立後 48 小時內下架。
