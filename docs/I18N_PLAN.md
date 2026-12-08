# 多語計畫（2026-12-08 定案）

使用者要像大型網站那樣的「地區／語言」選單，整站文字翻譯。Claude 與 agy（Gemini 4 Hydrogen）各自看過程式碼後的共同結論，agy 的依據已對照原始碼核對。

## 語言

| 代碼 | 選單文字 | 網址 | 卡片預設版本 | 卡名 |
|---|---|---|---|---|
| zh-TW | 台灣（繁體中文） | `/` | 台版 → 日版補 | nameZh |
| ja | Japan（日本語） | `/ja/` | 日版 | nameJa |
| en | Global（English） | `/en/` | 美版 → 亞洲英文版 → 日版補 | nameEn |
| ko | 한국（한국어） | `/ko/` | 韓版 → 日版補 | 韓版卡名（缺時 nameJa） |
| zh-CN | 中国大陆（简体中文） | `/zh-cn/` | 中國版 → 日版補 | 簡中卡名（缺時繁轉簡） |

西班牙文先不做（資料庫沒有西文卡）；架構是一語一字典檔，之後要加只多一個檔與一個網址前綴。

## 卡片原則

- 卡表、搜尋、詳細頁：預設看自己語言的版本；那一版缺卡時用日版補，並標「日版」。
- 日版在版本清單永遠排第一、標「原版」。
- 本彈大獎、行情：不論語言都預設日版（全球基準），可切換其他版本（PR #119 已做切換）。

## 技術做法

- 字典：`/locales/{zh-TW,ja,en,ko,zh-CN}.json`，由外部 `i18n.js` 依 `<html lang>` 載入。不放 inline script（`providers/http-security.mjs` 依檔案內容算 CSP 雜湊）；字典用 `.json`，不新增 `.js` 檔，避免 `_headers` 100 條上限（`scripts/prepare-worker-assets.mjs`）。
- HTML 靜態文字加 `data-i18n`；JS 內字串改 `t(key)`。約 2100 處中文字串，大宗在 `ui-enhancements.js`、`index.html`、`price-timeline.js`。
- API 回的中文說明改回錯誤碼／鍵，由前端翻譯。
- 網址用子路徑（`seo.mjs` 的 `canonicalUrl` 只保留已知參數，`?lang=` 會被丟掉）。`wrangler.toml` 的 `run_worker_first` 要加各語系前綴；`navigation-state.js` 的 `urlFor` 要保留前綴。

## 階段

1. 基礎與介面：`i18n.js`、字典、語言選單；頁首、首頁、卡表、詳細頁的文字。翻譯初稿交給 agy（Gemini），Claude 抽查，卡牌用語對官方譯名。
2. 卡片在地化：卡名、系列名、預設版本跟語言走；日版「原版」標示。
3. SEO 與快取：hreflang（含 x-default）、og:locale、多語 sitemap；SEO 與 KV 快取鍵帶語系（漏帶會跨語污染，最大風險）；`sw.js` 導覽快取依語系分鍵。
4. 長尾：隱私／來源長文、404、離線頁；幣值與漲跌色依語系（目前一律 NT$、紅漲綠跌）。

## 已知坑

- 首頁大標字型 Chiron Hei HK 只嵌 33 個繁中字（`index.html` 第 5 行），其他語言標題要另配字型。
- UNION ARENA 等幾乎沒有英文卡名，英文頁會大量出現日文卡名。
- 簡中官方譯名與台灣不同（例如寶可夢「宝可梦」），遊戲名與常用詞要逐一對官方用語，不能只做繁轉簡。
- 韓文、簡中的卡片資料（KR、CN 版本）覆蓋率要先盤點，太少的遊戲先只翻介面。
- 每個階段完成先截圖（1440／375）給使用者看，同意才上線。
