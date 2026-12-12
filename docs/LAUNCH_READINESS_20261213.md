# CardSeek 社群公開上線準備度評估與打磨驗收報告（2026-12-13）

> 分支：`agy/community-launch-polish`（基於 `main@d32092a`）
> 適用對象：專案維護者、Claude Code（Opus）審查與部署交接
> 核心原則：**零功能刪減**、嚴格遵守既有 ADR（0028 / 0031 / 0044 / 0045 / 0058 / 0059 / 0063）、不改動 `pages.xml` 與資料庫（合併後無須執行 `kv-snapshots`）。

---

## 一、對標知名 TCG 網站之產品定位與缺口評估

本輪針對 TCGplayer、Cardmarket、Pokellector、Limitless TCG、Scryfall、YGOPRODeck、Collectr、晴れる屋（Hareruya）與遊々亭（Yuyu-tei）進行跨站基準對標，盤點 CardSeek（`cardseektcg.com`）已具備的核心護城河與社群公開推廣前應補強之處：

### 1. CardSeek 現有差異化優勢（維持不動）
- **跨語跨版查卡體驗**：涵蓋 7 大 TCG（寶可夢、航海王、遊戲王、黑白雙翼《葬送的芙莉蓮》、排球少年、七龍珠超 Fusion World、UNION ARENA），支援中／英／日／韓搜尋與別名擴充，並提供寶可夢 AR/SAR 美↔日跨版連結與 20 組美↔日系列一對一對照。
- **高辨識度卡片詳細頁**：桌機加寬雙欄側板、左欄並列各版本參考價（含 `plausibleTwdFilter` 過濾異常價）、4 倍無損縮放、裸卡 A≈/B≈/PSA10/BGS10 四格 eBay 實時掛單（點了才查，不推算均價）、台日 6 大賣場搜尋外連，以及「你可能有興趣」（同組插畫 CSS 模糊背景展示、社群公認對卡、繪師點擊搜尋）。
- **免登入收藏與社群收換工具**：本機免登入即可建檔，另提供可選 Google OAuth／28 碼同步碼雲端同步、Collectr／PriceCharting CSV 匯入、全部／願望單／可換三態管理、面交計算機、總值走勢折線圖、系列集卡進度條與文字收換清單。
- **誠實透明與隱私定位**：零 cookie、零廣告、僅採無 cookie 之 Cloudflare Web Analytics、價格性質嚴格分流（參考價／掛牌／買取／成交）、公開收錄覆蓋率，以及五語系（`zh-TW` / `ja` / `en` / `ko` / `zh-CN`）介面與依語系自動換算幣別。

### 2. 對標後鎖定之社群上線 P0／P1 缺口
- **分享與社群擴散（對標 TCGplayer / Pokellector / Limitless TCG / 晴れる屋）**：卡片頁原僅於左欄底部提供分享鈕且無自動還原／Toast；系列頁缺少一鍵分享；收藏頁「複製收換／徵卡清單」藏在選單深處；繪師搜尋網址未保留 `?illustrator=` 導致重整失效；搜尋零結果缺少熱門詞與遊戲入口挽回。
- **視覺無障礙與 HCI 痛點（對標高完成度內容工具）**：手機寶可夢遊戲頁底部導覽列吃進深紅 `--ip-ink` 導致深底紅字對比僅 ~1.7:1；面交計算機鍵盤焦點框在暖白底僅 ~1.18:1；英文首頁 Hero 副標跨 `<span>` 黏字（`number,or`、`cardside`）；詳細頁頂列「價格 ↓」易誤導為排序鈕；375px 手機 3 張連圖尺寸過小、手機 `#sources` 表格文字腰斬、進度條被擠成細線、走勢圖上方 7 組控制項過密且 SVG 標籤逼近 Y 軸、eBay 待機按鈕內嵌 `<p>` 產生孤字換行、Windows 頁首 🌐 螢光藍 Emoji 與紙感墨色衝突。
- **法律合規、著作權歸屬與防濫用（社群公開必備門檻）**：缺乏獨立 `#terms` 使用條款；`#rights` 缺少 7 大 IP 權利人逐一具名與標準 48 小時 Notice & Takedown 流程；頁尾無「使用條款」「權利通知與下架」直達入口且 `footer.brand-footer` 完全未進五語系翻譯；`#privacy` 漏列 UNION ARENA 圖片代理、eBay 縮圖主機 `i.ebayimg.com` 與實際 `localStorage` 鍵；`/api/images/onepiece` 代理缺少防索引與防跨站盜連標頭；`server.mjs` 高記憶體日誌未遮罩 `q=`。

---

## 二、本輪 P0／P1 落地項目總表

### A. 法律合規、著作權歸屬與後端／Worker 防護
| 編號 | 落地內容 | 影響檔案 |
|---|---|---|
| L-1 | **`#rights` 7 大 IP 歸屬與標準下架流程**：具名列出 Pokémon、ONE PIECE、Yu-Gi-Oh!、Weiß Schwarz（含《葬送のフリーレン》）、排球少年!! バボカ!! BREAK、Dragon Ball Super FW、UNION ARENA 正式權利人與非商業非官方聲明；補齊 4 項標準 Notice & Takedown 要件（身分與聯絡方式、權利依據與善意確信聲明、卡片 ID／範圍、請求處理方式）、5 工作天核實回覆與核實後 48 小時移除承諾。 | `index.html`, `locales/*.json` |
| L-2 | **新增 `#terms` 使用條款與頁尾直達連結**：新增 AS-IS 非官方資料庫、價格／匯率免責、eBay 單筆實時掛單性質、面交計算機與外部賣場不介入交易、禁止大量爬取與跨站盜連條款；於 `.info-toc`（4 錨點）與頁尾 `.footer-links`（8 連結、桌機 4 欄齊左）補入「使用條款」與「權利通知與下架」。 | `index.html`, `look-v2.css`, `locales/*.json`, `test/audit-batch3.test.mjs`, `test/w2f-frontend.test.mjs`, `test/snkrdunk-no-fetch.test.mjs` |
| L-3 | **`#privacy` 與 `#sources` 事實對齊**：明確揭露航海王與 UNION ARENA 圖片代理暫存最長 30 天（不入庫）、eBay 縮圖直連 `i.ebayimg.com`、完整列出實際 `localStorage` 鍵並更正「不含價格」敘述；補 Google 授權自助撤銷連結（`myaccount.google.com/permissions`）、未成年提醒與條件式聯盟揭露，更新日期 `2026-12-13`；`#sources` 對齊 ADR 0063 eBay 分格規格、新增 PokeAPI（BSD-3-Clause）歸屬，外連補齊 `target="_blank" rel="noopener noreferrer"`。 | `index.html`, `price-movers.js`, `ui-enhancements.js`, `test/w2b-frontend.test.mjs` |
| L-4 | **圖片代理防索引與防跨站盜連**：Node 與 Worker 雙路徑 `/api/images/onepiece` 200 回應補 `X-Robots-Tag: noindex, noimageindex` 與 `Cross-Origin-Resource-Policy: same-origin`；入口阻擋 `Sec-Fetch-Site: cross-site` 回 `403`（放行 `same-origin`/`same-site`/`none`/無標頭）；上游 `User-Agent` 更新為 `CardSeek/1.0 (+https://cardseektcg.com; contact@cardseektcg.com)`。 | `providers/read-api.mjs`, `server.mjs`, `test/server-hardening.test.mjs`, `test/worker.test.mjs` |
| L-5 | **公開設定、SEO 與日誌一致性**：`server.mjs` `redactInflightSearch` 同步遮罩 `code=` 與 `q=`；`data/game-taxonomy.json` `assetPolicy.noteZh` 對齊 ADR 0028；`providers/registry.mjs` `snkrdunk.note` 對齊純外連不抓取；`providers/seo.mjs` 更新 `?view=privacy` title 與無 cookie Cloudflare Web Analytics 描述（未改 `pages.xml`）；`data/source-registry.json` 補齊 `pokemon-card-official-jp`、`pokemon-tw-official`、`yugioh-official-us`。 | `server.mjs`, `data/game-taxonomy.json`, `data/source-registry.json`, `providers/registry.mjs`, `providers/seo.mjs`, `test/seo.test.mjs`, `test/source-policy-image-hosts.test.mjs` |

### B. 社群分享與產品功能 UX 升級
| 編號 | 落地內容 | 影響檔案 |
|---|---|---|
| U-1 | **詳情頂列「跳至價格」＋一鍵「分享」＋統一 Toast**：`.detail-bar` 將「價格 ↓」改為「跳至價格」消除排序誤解，並補上輕量「分享」鈕（保留左欄原「分享此卡」）；新增 `window.cardseekToast` 與 `window.shareCardSeekUrl`，複製後自動 2.5 秒還原按鈕字並觸發 `announceLive()` 與底部 Toast（手機自動避讓底部導覽列）。 | `index.html`, `navigation-state.js`, `look-v2.css`, `test/navigation-state.test.mjs` |
| U-2 | **系列頁一鍵分享**：於 `#selectedProduct` 補上「分享此系列」膠囊鈕（`.series-share-btn`，嚴守 CSP 無 inline `on*=`），一鍵複製標準系列網址。 | `series-band.js`, `look-v2.css` |
| U-3 | **詳細頁「版本與資料來源」顯示卡片 ID＋勘誤直達**：於 `detailInfoMeta()` 補上 `.detail-id-row`（卡片 ID＋44px 一鍵複製鈕）與「回報此卡資料錯誤」外連，讓權利通知與勘誤皆可一鍵取得卡片 ID；複製卡名同步接統一 Toast。 | `ui-enhancements.js`, `look-v2.css` |
| U-4 | **收藏頁外顯情境複製鈕＋版本標記**：`collection-store.js` 向下相容支援可選 `regionLabel`；`#collSummary` 外顯 `#collQuickCopy`（依全部／願望單／可換自動切換文案，直接貼上 Discord／FB／LINE／PTT）；收藏頁高頻 UI、雲端同步個資同意與面交計算機免責納入 `t()`／`translateDom()`。 | `collection-store.js`, `ui-enhancements.js`, `i18n.js`, `test/collection-store.test.mjs` |
| U-5 | **繪師搜尋 URL 持久化（`?illustrator=...`）**：完整支援網址寫入、重整還原與繪師頁標題，改善原本重整落回一般名稱搜尋的限制。 | `navigation-state.js`, `index.html`, `test/navigation-state.test.mjs`, `test/search-compound.test.mjs` |
| U-6 | **搜尋零結果挽回引導**：`emptySearchMarkup` 底部新增 `.empty-recovery`（5 顆熱門搜尋 chip＋「瀏覽全部遊戲」鈕），降低新訪客跳出。 | `index.html`, `look-v2.css` |
| U-7 | **走勢圖視覺減壓＋SVG 標籤避讓＋eBay 獨立按鈕列**：將粒度／5日20日均線／基準日比較收進預設折疊的 `<details class="ptl-adv">進階分析</details>`（零刪功能）；最高／最低價 SVG 標籤補白描邊與左緣避讓；將 `data-ebay-ask` 移出 `<p class="meta">` 至 `.ebay-ask-row` 獨立按鈕列並附輕量 eBay 協議註腳。 | `price-timeline.js`, `look-v2.css`, `test/price-timeline.test.mjs` |

### C. 視覺質感、無障礙與多語系同步
| 編號 | 落地內容 | 影響檔案 |
|---|---|---|
| V-1 | **手機底部導覽高對比修復（P0）**：鎖定深紫夜空底 `rgba(24,20,46,.92)` 配高對比米白／純白文字圖示＋淡米白選中膠囊＋亮金圓點 `#F5C84C`，修復寶可夢頁深底深紅字（~1.7:1）問題。 | `look-v2.css` |
| V-2 | **面交計算機焦點框修復（WCAG 2.4.7）**：改為 `2px solid var(--v2-ink,#1F1B16)`，與全站墨色焦點規範一致。 | `ui-enhancements.js` |
| V-3 | **英文／非中日文 Hero 詞間距修復**：`html:not([lang^="zh"]):not([lang="ja"]) .hero-seg + .hero-seg{margin-inline-start:.28em}`（同步涵蓋 `.copy-seg`），徹底消除 `number,or`、`cardside` 黏字。 | `look-v2.css` |
| V-4 | **手機 3 張連圖展示放大與 `#sources` 表格零裁切**：375px `.strip-frame` 縮窄內距並對 `≥3` 張連圖啟用橫向捲動放大（`--card-h:min(54vh,290px)`、`scroll-snap-type:x mandatory`，保留 CSS 模糊背景）；手機 `#sources` 表格改 `table-layout:auto;min-width:520px` 配左右漸層捲動提示，全頁 0 水平溢位。 | `look-v2.css`, `ui-enhancements.js` |
| V-5 | **觸控目標與細節收斂**：頁首 `#langBtn` 換成 `currentColor` 單色 inline SVG 地球圖示；關於頁連結統一 v2 紙感樣式；`a.dkf-chip.dkf-series` 與 `.dpanel-more-body a` 補齊 44px 高度；`.detail-actions` 單數最末鈕跨滿兩欄；375px `#seriesProgress` 與進度條獨立成行；非中日文麵包屑改半形括號；精簡 `yugioh`/`union-arena` 側欄篩選 placeholder；日文詳情收藏鈕精簡為 `コレクション追加`。 | `index.html`, `look-v2.css`, `ui-enhancements.js`, `series-band.js`, `locales/ja.json`, `locales/en.json`, `test/swarm-audit-fixes.test.mjs` |
| I-1 | **五語系字典與頁尾掃描全量同步**：`i18n.js` 與 `scripts/i18n-keys.mjs` 納入 `footer.brand-footer` 文字節點掃描，並於 `EXTRA_KEYS` 補入 `'好卡在 CardSeek｜TCG 卡牌圖鑑'`；五語系（`zh-TW`/`ja`/`en`/`ko`/`zh-CN`）同步至 **1,270 鍵**（+201 新增、-17 舊鍵），全數嚴守 `indent=1`、UTF-16 `sort()`、純 LF、無 BOM、`{placeholder}` 100% 一致。 | `i18n.js`, `scripts/i18n-keys.mjs`, `locales/*.json`, `test/i18n.test.mjs` |

---

## 三、ADR 紅線與零功能刪減核對表

| 紅線／規範 | 本輪合規結果 |
|---|---|
| 零功能刪減（保留全部舊鈕、進階走勢功能、免登入收藏與外連） | **通過**（頂列新增「分享」同時保留左欄「分享此卡」；走勢均線／粒度／基準日比較改收折疊「進階分析」完整保留） |
| ADR 0028（官方 Logo 僅供導覽辨識、權利人要求立即移除） | **通過**（`game-taxonomy.json`、`#rights`、頁尾三處口徑一致） |
| ADR 0031（不做 CF Image Transformations／不無授權轉存卡圖） | **通過**（僅為既有代理補 `X-Robots-Tag` / `CORP` / `Sec-Fetch-Site` 防護） |
| ADR 0045（收藏本機優先、以實體卡 ID 為鍵、不混算幣別） | **通過** |
| ADR 0058／0063（eBay 掛單不推算均價、不入庫、不爬 SNKRDUNK） | **通過**（`#terms`、`#sources`、`providers/registry.mjs` 全數一致，`snkrdunk-no-fetch.test.mjs` 全綠） |
| ADR 0059（零 cookie、零廣告追蹤、僅 Cloudflare Web Analytics） | **通過**（`#privacy` 與 `providers/seo.mjs` 事實一致） |
| 不做 AI 擴圖（維持 CSS 模糊背景）、不改兔子標準模型 | **通過** |
| CSP 嚴格政策（零 inline `on*=`、零 `javascript:`、SHA-256 自動計算） | **通過**（`test/csp-strict.test.mjs` 全綠） |
| 換行與 Diff 衛生（程式碼與 JSON 純 LF、無 BOM、僅 `AGENT_BATON.md` 等既有檔保留 CRLF） | **通過**（`git diff --check` 0 警告） |
| 不動 `pages.xml` 與 DB schema（免跑 `kv-snapshots`） | **通過** |

---

## 四、自動化品質門檻與多視口視覺驗證數據

### 1. 自動化測試與 CI 等效檢查（2026-12-13）
- **`npm.cmd run check`**：Exit 0（全庫 git-tracked `*.js` / `*.mjs` 語法檢查通過）
- **`npm.cmd test`**：Exit 0，**1,499 / 1,499 通過**（0 fail / 0 skipped / 0 cancelled，耗時 14.13s；含同步更新 3 支靜態契約測試 regex：`test/audit-batch3.test.mjs`、`test/search-compound.test.mjs`、`test/swarm-audit-fixes.test.mjs`）
- **`node scripts/i18n-keys.mjs --check`**：Exit 0，五語系（`zh-TW` / `ja` / `en` / `ko` / `zh-CN`）皆 **1,270 鍵，缺 0，多 0**
- **`node scripts/beta-browser-smoke.mjs`**（對本機獨立 `server.mjs`，Edge Chromium 無頭實跑）：Exit 0，全部通過（`mobile-390`、`mobile-430`、`desktop`、`phase-two`、`sidebar`、`collection-page`、`zoom-200`）
- **`git diff --check`**：Exit 0（0 尾端空白、0 衝突標記）

### 2. 多視口＋多語系 Playwright 2× 視覺與功能驗收
對本機獨立 `server.mjs` 結合唯讀正式公開 API 實測 10 組頁面／語系情境，擷取 **16 張 2× Retina 截圖**並產出單檔互動檢視頁（含鍵盤方向鍵切換與點擊 1.75× 放大，不提交進 git）：
- **`pageerror`**：**0 / 10**
- **水平溢位（`scrollWidth > innerWidth`）**：**0 / 10**（最大溢位 `0px`）
- **非行內文可見按鈕 `< 44px`**：**0 / 10**
- **DOM 與樣式斷言**：**15 / 15 PASS**（繁中頁首 SVG 地球、頁尾 8 連結 4 欄齊左、英文 `<title>` 與頁尾零繁中殘留、英文 Hero `.hero-seg + .hero-seg` 4.48px 間距、寶可夢 375px 底部導覽米白高對比與進度條獨立成行、詳情頂列「跳至價格」+「分享」、展開「版本與資料來源」卡片 ID、走勢「進階分析」預設折疊、eBay 獨立按鈕列、`#terms`/`#rights` 7 大 IP 與 48 小時下架流程、手機 `#sources` `table-layout:auto` 零截斷、繁中／英文收藏頁 `#collQuickCopy` 情境複製鈕）。
- **實眼抽查觀察（記錄至 P2 微調）**：
  1. 英文版我的收藏頁（375px）中，Google 登入鈕仍顯示繁中 `用 Google 登入同步`（其餘收藏總覽、分頁、情境複製鈕、管理抽屜皆已完成英文翻譯）。
  2. 英文版我的收藏頁（375px）的 `All collected 1` 膠囊數字 `1` 貼近右側邊框，建議後續略微收斂英文標籤（如 `All`）或補 `padding-inline`。
  3. 實測均於 Windows Chromium/Edge 模擬 375×812 與 1440×900，**尚未於 iPhone 實體機驗證**。

---

## 五、P2 後續規劃與留待決策清單

1. **英文收藏頁 2 處微調**：將「用 Google 登入同步」按鈕納入五語系 `t()`，並微調 375px 英文 `All collected` 分頁膠囊內距。
2. **收藏頁與面交計算機多幣別成本模型（ADR 0045 延伸）**：目前非繁中語系自填購入成本仍以 `NT$` 儲存與顯示，需先決策多幣別儲存欄位與歷史匯率策略。
3. **多語第二、三階段（`docs/I18N_PLAN.md`）**：卡名與系列名依語系切換主副標、URL 子路徑 `/ja/` `/en/` 與 `hreflang` SEO、移除非繁中同步 XHR 改由伺服器／Worker 內嵌字典。
4. **只讀清單／牌組分享網址**：免登入壓縮編碼 URL（如 ≤50 張徵卡／可換／牌組清單），供社群點開直接看卡圖對照。
5. **進階遊戲屬性篩選（顏色／屬性／費用／HP／種族）**：待盤點各 IP `metadata` 覆蓋率與資料庫索引成本後推進。
6. **既有資料面與基建追蹤項**：繪師欄位擴充至台版與其他 IP、繪師搜尋 DB 索引優化、台版寶可夢 1.6MB PNG 縮圖頻寬解法（不違 ADR 0031）、遊戲王 `Coming Soon` 佔位圖排除、航海王約 40 張異圖跨版稀有度校對追蹤、七龍珠 FB11-121 SCR 重複排查。
