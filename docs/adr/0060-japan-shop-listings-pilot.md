---
status: accepted
---

# ADR 0060：日本網購現售價試點（樂天市場、Yahoo!ショッピング）的來源決定、安全限制與顯示規則

**狀態：已採用（2026-11-30）。依據：`TASK.md` 與 `docs/research/monetization-sources-20261130.md`。**

## 背景

站上目前在卡片詳細頁已有歐美參考價與 eBay 英文版現售掛牌價，但缺少日本國內零售通路的即時在售價格，讓繁體中文玩家查詢日版寶可夢與航海王單卡時，無法快速比較日本通路行情。

在評估日本大型電商開放 API 時，兩家平台的條款查證狀況不同：

- **Yahoo!ショッピング 商品検索 Web API（V3）**：已核對 credit 格式規定與每秒 1 次的呼叫頻率限制，但商用說明頁與「能否保存價格」條款尚未完成核對。
- **楽天市場 商品検索 API**：2026-11-30 實測開發者規約頁面整站回傳 HTTP 503，完整條款尚未核對。

為在不違反未知條款與既有非商業原則的前提下完成技術試點，先以「開卡即時查詢、短暫快取、不入庫、不啟用聯盟連結」的方式導入。

## 決定

### 一、查詢時機、快取與不入庫原則（`providers/shop-listings.mjs`）

- **開卡才查（Live per-card lookup）**：只在玩家開啟單卡詳細頁時呼叫 `GET /api/shop-listings?game=&name=&number=`；不進行全站背景排程爬取或批次掃描。
- **查詢範圍與白名單驗證**：
  - `game` 只收 `pokemon` 與 `onepiece`，其餘或格式不合回 `400`。
  - `pokemon` 必填日文卡名（`name`）與卡號（`number`）；`onepiece` 必填卡號（`number`），日文卡名可省略。
  - 查詢字串：`pokemon` 為 `<name> <number> ポケモンカード`；`onepiece` 為 `[name, number, 'ワンピースカード']` 組合。
- **快取與不入庫**：
  - 記憶體快取 **6 小時**（`SHOP_TTL_MS = 6 * 60 * 60 * 1000`），最多保留 **500 組**（`SHOP_CACHE_MAX = 500`）；Cloudflare Worker 端另比照 `/api/ebay-listings` 寫法，加上鍵前綴寫入 KV 快取。
  - **一律不寫入資料庫**：不保存價格、商品標題、店名或商品縮圖至 Supabase，也不累積價格歷史走勢。

### 二、速率限制、每日額度與金鑰配置

- **速率限制**：同一執行個體內對各商店各自排隊，兩次實際上游請求間隔**至少 `1100 ms`**（`SHOP_RATE_INTERVAL_MS = 1100`），確保嚴格低於 Yahoo 每秒 1 次（`1 クエリー/秒`）上限，避免觸發 HTTP 429。
- **每日額度**：每家商店每日最多 **`2,000` 次**實際查詢（`SHOP_DAILY_LIMIT = 2000`），以**台北時間（UTC+8）**換日；計數與快取僅存於記憶體，伺服器重啟會歸零。
- **金鑰與降級行為**：
  - 環境變數為 `YAHOO_SHOPPING_APPID`、`YAHOO_VC_AFFILIATE_ID`（可無）、`RAKUTEN_APPLICATION_ID`、`RAKUTEN_AFFILIATE_ID`（可無）。
  - 某一家未設定 App ID 時即跳過該家；兩家都未設定時端點回 HTTP `200` 並帶 `{ status: 'not-configured' }`。
  - 單一家上游失敗、另一家成功時，整體維持 `status: 'ok'`，並在 `errors` 註明失敗商店。
  - 由於樂天開發者網站查證時回傳 503，端點 URL 寫成匯出常數（`YAHOO_SEARCH_URL`、`RAKUTEN_SEARCH_URL`），方便後續核對後調整。

### 三、對卡規則、排除關鍵字與顯示排序

- **卡號比對**：
  - 寶可夢沿用並共用 `providers/ebay-listings.mjs` 的 `titleHasNumber`（不複製邏輯），並支援如 `SV-P 123` 等空格分隔 promo 卡號。
  - 航海王要求完整卡號出現於標題中（不分大小寫），將 `-`、空白、`ー`、`－` 視為等效分隔符，並以英數邊界限定避免如 `OP05-060` 誤中 `OP05-0601`。
- **鑑定卡與非單卡商品排除**：
  - 鑑定卡排除共用 `providers/ebay-listings.mjs` 匯出的 `isGraded`。
  - 排除標題含以下字詞之商品：`オリパ`、`まとめ`、`セット`、`BOX`（不分大小寫且不嵌入其他 ASCII 單字內）、`ボックス`、`パック`、`スリーブ`、`デッキ`、`未開封`。
- **排序與上限**：兩家各自依含稅日圓價由低到高排序，各取前 5 筆（`SHOP_MAX_PER_SHOP = 5`），並算出兩家合計最低價 `lowest`。

### 四、網址白名單、圖片政策與 XSS 防護

- **商品連結白名單（HTTPS only，禁止帳密與非預設 port，主機必須精確相符或為其子網域；不符者整筆丟棄）**：
  - Yahoo!ショッピング：`store.shopping.yahoo.co.jp`、`shopping.yahoo.co.jp`、`ck.jp.ap.valuecommerce.com`
  - 楽天市場：`item.rakuten.co.jp`、`hb.afl.rakuten.co.jp`
- **圖片白名單（HTTPS only，禁止帳密與非預設 port，主機必須精確相符，禁止子網域偽裝；不符者將 `image` 設為 `null`）**：
  - Yahoo!ショッピング：`item-shopping.c.yimg.jp`、`shopping.c.yimg.jp`
  - 楽天市場：`thumbnail.image.rakuten.co.jp`
- **CSP 與來源登記**：
  - `providers/http-security.mjs` 的 `PAGE_IMG_SOURCES`（`img-src`）加入上述三個圖片主機。
  - `data/source-registry.json` 新增 `yahoo-shopping` 與 `rakuten-ichiba`：`imagePolicy` 設為 `"remote-listing-only"`（隨刊登即時顯示縮圖，不轉存、不進卡圖表），`imageDisplayPolicies` 對應設為 `"risk-accepted"`，`imageHosts` 登記上述三個主機（`pathPrefix: "/"`）。
- **前端安全與版面**：
  - `#shop-listings` 插入於 `#ebay-listings` 前方，僅在寶可夢（具 `nameJa` 與卡號）或航海王（具卡號）卡片顯示；所有外部字串（標題、店名等）一律跳脫；標明「網購現售價（含稅日圓，不含運費）；依商品標題比對卡號，不保證就是這張卡」。
  - 外連一律帶 `target="_blank" rel="noopener noreferrer"`；僅在回應 `affiliate === true` 時加上 `sponsored` 與「含聯盟連結」字樣。

### 五、Credit 歸屬標示與聯盟連結政策

- **Credit 標示**：
  - Yahoo!ショッピング 頁尾依官方規範原樣顯示：`<a href="https://developer.yahoo.co.jp/sitemap/">Webサービス by Yahoo! JAPAN</a>`（HTML 與文字均不改動）。
  - 楽天市場 頁尾顯示：`<a href="https://developers.rakuten.com/">Supported by Rakuten Developers</a>`。
- **聯盟連結政策**：
  - **聯盟 ID 先不設定；拿掉非商業來源（`docs/PRODUCT_PLAN.md:19`）之前不啟用聯盟連結。**
  - 程式碼雖已預留 `YAHOO_VC_AFFILIATE_ID` 與 `RAKUTEN_AFFILIATE_ID` 參數支援（且僅在傳入時才會送出聯盟參數並標記 `affiliate: true`、`rel="... sponsored"` 與「含聯盟連結」），但正式環境在移除 PokemonPriceTracker 免費層等限非商業／無營收來源前，必須維持未設定。

### 六、未核對事項（待補證據）

- **Yahoo!ショッピング**：
  - 已核對：`https://developer.yahoo.co.jp/attribution/` 的 credit 原樣格式與 `https://developer.yahoo.co.jp/webapi/shopping/v3/itemsearch.html` 的每秒 1 次（`1 クエリー/秒`）上限。
  - **未核對**：商用說明頁 `https://support.yahoo-net.jp/PccDeveloper/s/article/H000011080`（需瀏覽器執行 JS 才能閱讀）與「能否保存價格」（LINEヤフー共通利用規約禁止超出預定用途的複製與保存）。
- **楽天市場**：
  - **未核對**：2026-11-30 查證時規約頁回傳 HTTP 503，商用條款、聯盟規定、指定 credit 文字、速率限制與能否保存價格皆未核對。

## Consequences

- `providers/http-security.mjs`、`data/source-registry.json` 與對應測試（`test/source-policy-image-hosts.test.mjs`、`test/server-hardening.test.mjs`）已同步更新以涵蓋兩家商店與三個圖片主機。
- 在尚未確認兩家平台之商用與價格保存條款前，禁止將兩家回傳的價格寫入資料庫或納入歷史價格表。
- 若需暫停本試點，從環境變數移除 `YAHOO_SHOPPING_APPID` 與 `RAKUTEN_APPLICATION_ID` 即可讓端點安全退回 `not-configured`。
- 後續需待樂天規約頁恢復 200 及完成 Yahoo 商用說明頁審閱後，再更新本 ADR 與 `data/source-registry.json`；要啟用聯盟 ID 前，必須先完成移除非商業來源的檢查（`docs/PRODUCT_PLAN.md:19`）。
