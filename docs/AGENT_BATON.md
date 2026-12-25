# Agent 接力棒（Claude Code ↔ Antigravity）

> 這是「目前正在做的事」的短版狀態，隨時覆寫，不累積歷史。長期決策看 `PRODUCT_PLAN.md`，歷史紀錄看 `BATON_HISTORY.md`（更早的看 `HANDOFF.md`）。每節上線並驗證後，整節搬到 `docs/BATON_HISTORY.md`。
> 上次更新：2026-12-25（台灣）｜更新者：Claude Code

## 從這裡接手（2026-12-22）

**剛上線（2026-12-25 21:00，PR #293，main 82fbdae）：robots.txt 請 `meta-webindexer` 不要讀單張卡片頁。** Worker `dfb337e8-2e05-4822-8e1d-79a2d128dff6`，退回用 `npx wrangler rollback 57bf614c-be2d-48e1-8d91-7bfd2125e57b`。只是請求，沒有擋；12-26 20:10 量完整一天看它有沒有照做，不照做再問站長。上線前次數與比對方法在 `docs/TRAFFIC_PLAN.md`「請 Meta 爬蟲不要讀卡片頁」。

**現況：** 正式站 Worker 是 dfb337e8（見上）。前一版 57bf614c（見下方 PR #285）。更早的紀錄：2e30fa65（main b4d39e9，PR #279 航海王與七龍珠台版日本行情＋PR #276 程式已隨同上線，migration 與資料清理尚未執行，2026-12-25 部署，完整版本 `2e30fa65-e702-4cb0-b125-1a35a2256cb4`）。**退回用 a80ff861**（main de7fb38，PR #278 首頁點卡置中大視窗，2026-12-24 部署）：`npx wrangler rollback a80ff861-3a60-4196-aa50-d65ad06ffa2e`，沒有 migration，KV 不用清。再前一版 ffe050e5（main dccab54，PR #280 搜尋標點與黑白雙翼英文卡號，2026-12-24 19:07 部署）：`npx wrangler rollback ffe050e5-2905-4c23-84b2-e0bd5843a6b6`，沒有 migration，KV 不用清。再前一版 ac171ca6（main e01cd9c／4b049f5，PR #275 價格隔離修正＋PR #274＋PR #277，同日 17:52 部署，migration `20261224150000_price_reference_exclude_tcgapi.sql` 已套用）：`npx wrangler rollback ac171ca6-798d-4233-a8c0-c8b827421d02`，沒有新 migration，KV 不用清。再前一版 77ed441b（main 7f418a0，PR #271 英文版寶可夢其他版本 ADR 0075，同日 16:36 部署，完整版本 `77ed441b-9876-4393-adc7-c9418a0c316c`）。再前一版 85675984（main 987a11b，PR #267，2026-12-24 09:40 部署）。再前一版 33660b92（main d283870，價格 PR #262、#265，同日 08:26）：`npx wrangler rollback 33660b92-0ab4-4c4a-933f-6b5e559a34e9`，沒有 migration，KV 不用清。再前一版 caf99610（main 1f49b44，PR #250、#261、#230，同日 06:07），舊版會忽略 `others` 與 `us`。再前一版 c86e6d52（PR #259，2026-12-23）：migration 不用退；新版存的邊緣快取最久留 12 小時（ADR 0072）。更早的 4deb1d78（PR #255），看不懂 `cut`，被擋的卡會改把最近成交價當頭條，總值回到歐美價分開算。再前一版 6ffacd79（PR #253），讀得懂現在的 KV，只是不以鞋店價為主。再前一版 6961970f：**退到 PR #253 之前的版本，遊戲王卡圖會被 CSP 擋掉**，要先把 `card_images` 網址換回去，見「遊戲王卡圖搬到 R2」。更早的 4924b8bb KV 格式相同（再前一版 6c64687b 讀得懂現在的 KV 資料，只是不顯示估值。再往前的 5b009d50 也可以；314cfa02 不顯示成交價，cc5d1411 讀舊的 KV 格式，舊格式 2026-12-30 前會到期，退到那版開價會消失）。沒有做到一半的實作。開工前先讀 `docs/COMMON_PITFALLS.md`。

**剛上線（2026-12-25 18:51，PR #285，main b79fbb1）：手機、平板、電腦實測修正。** Worker `57bf614c-be2d-48e1-8d91-7bfd2125e57b`，內含 #288 的程式。**退回用** `npx wrangler rollback c528a1bd-e6b3-4cae-8beb-f9521ee9e750`（18:07 部署，只退掉這次的前端），沒有 migration，KV 不用清。樣式集中在 `look-archive.css` 最後一段與 `look-v2.css` 的兩欄媒體查詢，測試是 `test/device-sweep.test.mjs`。正式站用未登入的 Chromium、WebKit、Firefox 模擬手機、平板、電腦寬度，13 項都通過。**沒測：** 真手機、真平板、真 Safari、登入後的畫面，請用真手機看卡片頁和橫向。已知小問題：320×568 這種很矮的手機，價格略低於第一屏；WebKit 卡圖外框比 Chromium 高 18px（改版前就有）。

**待審（2026-12-25，分支 `cook1e0728/uiux-fix-1`，還沒合併、沒部署）：整站美術第一批，10 項明確問題。** 沒有 migration、沒有改資料。樣式在 `look-archive.css` 最後一段，測試 `test/uiux-batch-1.test.mjs`。
- 預設排序：寶可夢、遊戲王「全部卡片」改最新發布；單一系列依編號；沒鎖系列的搜尋照伺服器相關度（新選項「最相關」）。使用者選過或網址有 `sort` 才算選過（`cardFilters.sortChosen`），預設不寫進網址。其他遊戲的卡沒有發售日，維持依編號。`release-desc` 第一頁加進 KV 與 `scripts/warm-cache.mjs` 預熱。
- 遊戲王卡牆：`wallPrinting()` 挑目前系列、版本或搜尋命中的印製卡號與稀有度。已知限制：伺服器的稀有度篩選與排序仍用卡片層的稀有度；收藏冊仍顯示收藏當時存的 8 位密碼。
- 審查必修已修：遊戲王卡牆、點開、收藏、懸停、上一張／下一張、分享與重新整理都是同一個印刷（網址多一個 `printing=` 印刷 ID，canonical 不含它）。同系列、同稀有度有多個印刷時（例如 LOB-014、LOB-E010），舊收藏分不出是哪一個，打開會請使用者選版本。
- 沒做（等站長看對照圖）：A 品／PSA10 單欄、深色 Logo 底磚、首頁大標、字型、關於頁、本彈大獎按鈕、手機控制列、行情切換。

**剛上線（2026-12-25 18:07，PR #288，main f6483c4）：資料庫效率第二批，回傳內容不變。** Worker `c528a1bd-e6b3-4cae-8beb-f9521ee9e750`（18:51 被含 #285 的 57bf614c 蓋過，程式都還在）；主庫與第二庫的 migration 都已套用。實測、比對與沒量到的部分在 `docs/evidence/db-efficiency-2-20261225/README.md`「上線後實測」。**沒到 1/4**；剩下最大的是 Meta 爬蟲開卡片頁，要不要擋由站長決定，沒有動。
- 退資料庫（避開每小時 :25、:38～:43，不必退 Worker）：主庫 `node scripts/run-sql.mjs supabase/rollback/20261225190000_db_efficiency_2.down.sql`；第二庫 `node scripts/run-sql.mjs supabase/rollback/20261225200000_ip2_db_efficiency.down.sql --db ip2`。退程式：`npx wrangler rollback be2754b7-db98-45f7-b810-cb2e2a6c276b`，會連 #285 一起拿掉。
- `price_reference_mat` 現在是一般表，手動重整一律用 `select public.price_reference_refresh()`。每天台灣 08:40 整份重算；漏算紀錄看 `price_reference_state` 的 `drift_rows`、`drift_at`，空的就是沒發生。**第一次每日重算是 12-26 08:40，還沒發生，要看一次有沒有成功。**

**待上線（2026-12-25，PR #284，分支 `fix/shop-single-sale-no-estimate`，還沒合併、沒部署）：鞋店近 90 天只有 1 筆成交、最低開價又低 20% 以上，主價格改標「暫不估價」。** 上線順序：(1) 站長電腦跑一次 `py -3.12 -X utf8 publish_site.py`（在 `C:\Users\99wye\orca\projects\Home\crawler`；總表 `snkrdunk-main:v1` 那幾列多第 4 個元素 `1`，舊站會忽略），(2) 合併後 `npx wrangler deploy`。沒有 migration。沒先發布總表就部署，卡牆與總值仍顯示舊成交價。退回用部署前的版本（12-25 查是 `2e30fa65-e702-4cb0-b125-1a35a2256cb4`）；改前腳本在 `crawler-backup\20261225-single-sale\`。

**剛上線：航海王、七龍珠台版以日本行情為主價格（PR #279，main b4d39e9，2026-12-25；Worker `2e30fa65-e702-4cb0-b125-1a35a2256cb4`，退回用 `a80ff861-3a60-4196-aa50-d65ad06ffa2e`；PR #276 程式已隨同上線，migration 與資料清理尚未執行）：** 台版就是同一張日文卡，卡片頁、卡牆、收藏總值、首頁大獎都改用鞋店價，標「日本行情」；美版、亞洲英文版和其他遊戲的台版不變。判斷只有 `ui-enhancements.js` 的 `shopIsMain`，規則與核對在 ADR 0070「修訂」。沒有 migration，也不用跑 KV 快照。部署後有收藏這兩款的人，參考總值會一次變高，不是漲價。

**已上線（2026-12-25，PR #283，main `8534844`，Worker `8abdf589`，退回點 `6462f26f`）：遊戲王、UNION ARENA 印製卡號搜尋。** 卡號只在第二庫用 `search_printings_by_number` 精確查，主庫不動；cardscope-ip2 已套用 `supabase/ip2/20261225030000_printing_number_search.sql`（索引 2,088,960 bytes，函式單次 3–6 ms，回復 SQL 在檔頭）。正式站驗收：`IGAS-JP000`、`IGAS-EN000`、`LB-01`、`B1-38`、`PAC1-JP010` 查得到，1440／375 畫面正常，log 沒有查詢失敗；`PAC1-JP001` 是第二庫本來沒有這張。限制：`5DS3 EN024` 用空格打查不到版本表（打 `5DS3-EN024` 可以）；函式逾時一次，該 Worker 五分鐘內不查版本表（複審建議可改短）。

**速度第二輪（PR #261，2026-12-24 已上線）：** 邊緣快取過期先回舊的再背景更新、卡牆第一頁與最熱卡先讀 KV（價格仍即時查）、走勢圖同時查。最久會舊多久與還原在 ADR 0072，數字在 `docs/evidence/speed-20261224/`。migration `20261224030000_browse_page_late_rows.sql` 已套用在主庫（前後 10 組參數輸出相同），第二庫的同名函式還沒改。正式站實測：快取滿 32 分鐘仍約 30 ms 先回舊的，5 秒後已是新的；但高雄（KHH）與台北（TPE）機房的快取各自獨立，同一條網路會換機房，換過去就要重查（有 KV 的頁面約 0.4 秒，沒有的 0.3～3.7 秒）。首頁首次載入（手機、一般 4G、CPU 降 4 倍，各 3 次中位）：最大內容 9.2 → 3.1 秒、版面跳動 0.286 → 0.003、開始有畫面 1.08 → 1.10 秒（沒變）。走勢圖沒有快取時仍要 1.2～2.4 秒，沒有變快。大量匯入卡片後跑 `node scripts/clear-browse-cache.mjs --delete`，第一頁才會馬上有新卡。

**剛上線：假的大漲大跌修正（PR #267，2026-12-24）：** 走勢中間有單筆 3 倍以上的跳動時，頭條與走勢面板改寫「價格紀錄有異常，暫不顯示漲跌」；走勢不再畫 12-22 前抄自別的版本的反閃價，漲跌榜也不收跨過 12-22 的反閃版。正式站實測噴火龍 base1-4（1440 與 375）不再寫 541%，正常的卡照常顯示百分比。舊快取：走勢最久留 12 小時；漲跌榜約 9 小時，部署當下線上清單仍有 bw6-90、bw11-48、bw11-36，用新程式對正式資料試算已沒有。**還沒修：** 手機要捲到走勢附近才載入走勢，在那之前頭條用伺服器的近 7 天漲跌（`changePct`），base1-4 會先寫 ↑110.1%（€177.36 → €372.57，紀錄上是對的），捲下去才換成異常說明；部署前就是這樣。

**剛上線：價格第二批（PR #262、#265，2026-12-24，ADR 0073、0074）：** 卡片頁分開標示初版、鏡面版的鞋店價；沒有價格的美版卡和寶可夢日版卡用 TCGplayer 市價，台版、日版頁只另列一行。正式站實測 18 張卡，主價格沒有被換掉；收藏總值、排序、面交計算機沒有混入美版市價。部署後 5 分鐘內，瀏覽器可能還留著舊的價格回應，驗收要關瀏覽器快取。

**剛上線：PR #230 深色模式與主視覺（2026-12-24）。** 正式站已用 ego 檢查 1440 與 375、深淺色的首頁、卡牆、卡片頁、行情、收藏冊，和七個遊戲的點入與返回。規則都在 `docs/BRAND_VISUAL.md`（第 1 節色票、第 4 節標誌、第 5 節按鈕與圖示）。內容：
- 深色模式：跟隨系統，頂欄可切換；程式在 `look-archive.css` 最後一段與 `index.html` 頁首，測試 `test/theme.test.mjs`。兩種模式的漲跌標籤改實底；修好淺色頁尾連結、首頁「熱門卡片」標題看不見。
- 首頁：遊戲格放大不切標誌、黑白雙翼補官方標誌；導覽鈕上色，往下滑時頂欄換成底部置中小條；兩排收緊；煤炭坐在搜尋框上緣。
- 其他：彩色像素導覽圖示、行情漲跌榜「底部色帶」版、上一張／下一張大箭頭、系列頁第一排卡上移、慢網首次搜尋不再被首頁清空。
- 換頁轉場（站長 12-24 否決星空圓圈，改格子展開）：點首頁遊戲格，那一格 0.28 秒長大成整頁，返回 0.22 秒縮回原格；首頁、行情、收藏冊之間是 0.14 秒短淡換。程式只有 `look-effects.js` 第 7 段的 `pageTurn` 一處，由 `navigation-state.js` 的 `choose` 和 `turnTo` 呼叫。只動 transform 與 opacity，載入再忙也順；最多等 0.12 秒就開演；動畫播放中按下只跳過動畫，不代替使用者點擊（補送點擊會誤開卡片、改到收藏，不要再加回來）；點遊戲格後 0.6 秒內同一處的第二下當連點，整下忽略。減少動態、暫停動態、不支援 View Transitions 時直接換頁。
- 返回鍵：`navigation-state.js` 的 `choose` 改成先寫歷史再載入，`moves` 序號讓較晚回來的資料不能改網址。瀏覽器驗收多一項 `runBackCheck`。
- 首頁載入：和 main 用同樣的慢速網路比，畫面位移 0.05～0.07 → 0.003 以下，手機圖片量相近；「依作品找」封面捲到才載。
- 星空鏡片標誌已併入（站長同意）。進遊戲頁一律從最上面開始，返回首頁回到原捲動位置。
- 手機版面：作品列可以滑、卡片頁「版本＋金額」不拆行。封面讀不到時只顯示底色，不顯示破圖。黑白雙翼官網只對無頭瀏覽器和 curl 回 404，一般瀏覽器正常（12-24 用 ego 查，正式站六張封面都讀得到），測試時看到空格不是網站壞了。
- 還沒在真實畫面看過：登入後的同步視窗、匯入預覽。真手機、iPhone Safari 的轉場順不順也還沒試。

**CI 用的 action 升級（PR #24，取代 #115，2026-12-24）：** 6 個 workflow 的 checkout 改 v7.0.1、setup-node 改 v7.2.0，仍固定 commit SHA。PR 檢查只跑得到 `beta-reliability.yml`；其他 5 個都會寫正式資料，沒有手動試。合併後看它們各自的第一次排程有沒有紅燈，有就退回這個 PR。

**體驗檢查第二批（尚未動工）：** ①行情頁桌機 CLS 1.58，主要是 `#eventsSection` 與頁尾（漲跌百分比疊圖已修）。②搜尋預設依編號排序，未印卡號、沒有圖的卡排最前。③錯字顯示 0 筆，只有一個建議時應自動套用。④直接開卡片網址時，部分卡會先閃約 0.4 秒「目前沒有價格紀錄」和較低的價格，才換成正確價格（正式站 m6a-001 實測）。

**剛上線：** PR #226 全站像素風按鈕（Worker `3bdd1670`）：正式站已用 ego 檢查六頁、1440 與 390 寬，無重疊、無超出。規格在 `docs/BRAND_VISUAL.md` 第 5 節。

**剛上線：** PR #221 頂欄修正（`look-archive.css`）：導覽不再疊在搜尋框上；寬度 761～1200 收起「我的收藏冊」鈕、761～999 收成標誌與圖示，帳號鈕不再被切到。正式站已用 ego 檢查首頁、行情、收藏冊、搜尋結果，寬度 390～1920 無重疊、無超出。

**鞋店缺卡、錯圖與舊卡名（2026-12-24，PR #270 已合併，資料已在正式庫）：** 只有資料與文件，不用部署。新增 254 張（日版 M7 114、MG 38、黑白雙翼推廣卡 95、七龍珠日版推廣卡 7），修 3 張錯圖、15 張舊卡名；容量 391.9 → 398.5 MB。鞋店 2,457 筆的分類在 `docs/evidence/curated/pokemon-shoe-gap-20261224/`：`match-for-pricing.csv` 給價格線補對應，`not-added.csv` 是沒補的與原因。說明與還沒動的錯誤在 `docs/research/pokemon-old-era-coverage.md` 第 7 章。遊戲王 499 張沒有日文名，還沒處理。

**卡名改正與黑白雙翼推廣卡同步（2026-12-24，PR #274 已合併，不用部署）：** 卡名 74 張已寫進正式庫並在正式站逐張確認（M 進化 EX 65、初代錯譯 7、大卡 2）；原名與還原腳本在 `docs/evidence/curated/pokemon-names-20261224b/`。程式只改 `providers/official-ip-sync.mjs`：每日同步多查官方共用的「PRカード」收錄彈，新的黑白雙翼推廣卡會自動補上（ADR 0065 修訂）。同步跑在 GitHub Actions，合併進 main 就生效，不用部署 Worker。

**剛上線：搜尋名稱帶標點與英文卡號（2026-12-24，PR #280，main dccab54，Worker ffe050e5）：** 用全名（含逗號、句點、括號、雙引號）和黑白雙翼英文卡號（`AOT/S35-E101`、`S35-E101`）都找得到卡，搜尋邊緣快取鍵換用 `search-v2`，沒有 migration。正式站實測 18 組查詢全部正常（Warring Front Lines, Eren 0→1、全形逗號 0→1、AOT/S35-E101 0→1、Mr. Mime 0→56、C.C. 197→21、Tony Tony.Chopper 1→31、Farfetch’d 6→33、皮卡丘 667 等既有查詢無變差），首頁／卡牆／卡片頁／收藏冊皆正常。還沒做：遊戲王日文卡號（例如 `IGAS-JP000`，約 1.4 萬個）只在版本表，仍搜不到；約 30 個名稱裡的 Us、SP 等字會被當成版本或稀有度拆掉；七龍珠有 32 個英文名帶 `&#039;`。

**黑白雙翼英文推廣卡（2026-12-24，分支 `feat/weiss-en-promo`，PR #277 已合併，不用部署）：** 英文官網共用「PR Card」收錄彈裡我們 6 部作品有 15 張，站內原本都沒有，已全部補進正式庫並在正式站核對：新卡 3 張（AOT/S35-PE01、PE02、BTR/BCS2425-03），另 12 張（AOT/S35-E101～E112）只替既有日文卡補英文版本。清單與還原在 `docs/evidence/curated/weiss-en-promos-20261224/`。程式讓之後新的英文推廣卡自動補上（ADR 0065 第二次修訂）。英文卡表讀不全、或站內已有的英文版本少看到一張，排程會停止變紅（`WEISS_EN_LOST` 等），先看官方是不是下架了那張卡。發現但沒動的舊問題：英文名含逗號的卡，用全名搜尋會是 0 筆（例如 Mysterious, Ryo Yamada）。

**特典與拼圖卡補卡（2026-12-24，PR #263 已合併）：** 日版 1,008、英文版 813、台版 15 張，共 1,836 張；容量 407.0 → 411.1 MB。缺卡清單 `docs/evidence/curated/pokemon-old-20261224/coverage.csv`，新卡 ID `new-card-ids.csv`（給價格線：日版每天 02:50 自動對價，英文版與台版沒有）。沒跑 KV 快照，新系列要等每日排程才會出現在系列清單；搜尋與卡片頁已可用。待站長決定：同號蓋章版約 5,800 張要不要收。撤回：依 `metadata.curatedBatch`（`pokemon-jp-promos-20261224`、`pokemon-us-promos-20261224`、`pokemon-tw-vunion-20261224`）找出這批。

**日版老卡大量補卡（2026-12-23）：** 121 個系列、5,105 張寫進主庫（neo、VS、web、e、ADV、PCG 全世代，DP～SM 特典，牌組、販賣機卡、活動特典），含站長要的 `004/PLAY`、`005/PLAY`。計畫檔 `docs/evidence/curated/pokemon-jp-old-20261223/plan.json`，匯入 `scripts/import-pokemon-jp-tcgplayer.mjs`（可重跑，只新增）；沒印卡號的卡 id 用 `-tp商品編號` 結尾（`-p數字` 是異圖專用，別混用）；範圍、來源、沒收的項目在 `docs/research/pokemon-old-era-coverage.md` 第 5 章。照 ADR 0062 不和英文版合併。migration 20261223020000 已套用；TCGCSV 價格每天 02:50 用商品編號對價（跑在 GitHub Actions，合併即生效，不用部署 Worker）。沒圖 438 張、1,213 張沒有中文名，不自行翻譯。資料庫 392 → 401 MB，警戒線 430 MB。

**依價格排序加速（2026-12-23）：** migration 20261223120000。`browse_cards_priced` 改讀 materialized view `price_reference_mat`（約 3.5 MB），pg_cron `price-reference-refresh` 每小時 :40 重整。只影響排序順序，最多晚一小時；卡片上的價格仍是即時查。改 `price_reference_best` 的規則後，下一次 :40 會自己整份重算。

**說明檔整理（2026-12-23）：** 已上線的舊段落原文搬到 `docs/BATON_HISTORY.md`，產品方案的舊執行紀錄搬到 `docs/PRODUCT_PLAN_HISTORY.md`。接力棒超過 2 萬字時 `test/agent-baton.test.mjs` 會失敗，先把已完成的段落搬走再提交。

**這一輪上線的（價格）**
- **收藏總值每張卡只算一個價格（ADR 0071）：** 鞋店 → Cardmarket → TCGplayer，分享清單相同；鞋店名單或匯率不齊的那天不記走勢。三條異常規則（近 5 筆中位數低於 ¥1,500、歐美價低於 ¥800 且成交不到 4 筆、最低開價不到成交一半）在爬蟲端擋，KV 的 `floor`、`cut` 就是結果；每天和前一天比，異常列在爬蟲的 `output/價格異常.csv`。
- **日版卡以鞋店成交為主價格（ADR 0070）：** 卡片頁頭條、卡牆、版本列、首頁大獎用鞋店 A 品估值；沒有估值但 90 天內有 ¥1,500 以上成交的用最近一筆（標「日本最近成交」）；歐美參考價列在下面。面交計算機、依價格排序仍用歐美價。估值低於 ¥1,500 不估、低於 ¥3,000 最多「區間較寬」、成交差 1.5 倍以上不估。名單 `/api/snkrdunk-prices?main=1`，KV `snkrdunk-main:v1`（KV 共 18 筆）。日本其他來源（遊々亭等）查過都沒加，原因列在 ADR。
- 鞋店行情估值（ADR 0069，PR #248）：卡片頁改成行情估值、參考區間、「成交穩定／區間較寬」、賣出筆數、近 13 週走勢，估不出來寫原因；行情頁多「賣最快」和等級、價位篩選，漲跌改比近 14 天與 28～59 天前並做檢定；算法說明在 `/?view=privacy#snkPriceMethod`。改規則前先重跑 ADR 裡的回測，並和 agy 討論。站長電腦的 `publish_site.py` 上架前會自動檢查，異常就不更新並跳通知，確定沒問題用 `--force`。漲跌是和前一段時間比，不是和上次收集比。
- 鞋店成交價與賣家最低開價（ADR 0068；成交價 PR #243，站長 2026-12-23 取消「不收成交紀錄」：最近一筆、近 90 天中位數，漲跌與 PSA10 倍數改用成交價，2026-12-23 站長決定放寬並上線，同日擴大到六個遊戲，再改成逐步收集整份列表）：2026-12-23 用站長電腦一次補齊整份列表，之後張數仍會慢慢增加；舊卡 5 天內輪流重查一圈，每張顯示自己的收集日期；日版、台版卡片頁鞋店按鈕下面顯示 A 品與 PSA10，附圖解、和上次收集比的漲跌、PSA10 倍數。行情頁有「鞋店行情排行」（漲最多、跌最多、PSA10 價差、開價最高，可依遊戲篩選；PR #240）。遊戲王逐項標版本，超過 5 個收合（PR #241）。航海王每出新系列，要在站長電腦的配對程式 `other_games.py` 的 `PACKS` 加一行，否則新系列不會有開價。資料由站長桌機排程 `SnkrdunkDailyCards` 每天 05:30 收集後寫進 KV `snkrdunk-prices:v2:0`～`15`（依卡片 ID 分 16 包）和 `snkrdunk-rank:v2`（排行），都是 7 天到期；每次更新寫 17 個 key。下架步驟在 ADR 0068「撤回」。
- TCGCSV 日版價格：每天台灣 02:50 自動跑，6,485 張卡有參考價。306 個系列都對上；hsm、hst、hspm、hspp、hspt、ran 目前沒有價格。
- 新增系列對不上時，改 `providers/tcgcsv-pricing.mjs` 的 `GROUP_OVERRIDES`，並核對卡名，不能只看系列代號（SVAW 曾因此配到別副牌組）。
- TCGplayer 參考價標「近全新品相」（PR #214）。這是抽查官網價格得出的判斷，不是官方定義；初代噴火龍差約兩成。走勢圖那段說明只在本機預覽看過。
- PR #217（migration 20261222200000 已套用）：
  - 收藏頁、面交計算機的 TCGplayer 價標「近全新品相」。
  - 卡牆沒有 Cardmarket 價格時，也用 TCGdex 轉來的 TCGplayer 價，多約 3,300 張有價格。
  - 日版 TCGplayer 價開始有 7 天漲跌；`/market` 即時價帶自己版本的 cardId；全部卡片依價格排序時先換算再比。
  - 沒有手動跑 KV 快照，等每日排程更新。
- PR #219（migration 20261222220000 已套用，站長決定）：和別張卡共用同一個 Cardmarket 商品的 964 張，卡牆和收藏估值不採用那筆歐元價；839 張改用 TCGplayer，125 張不顯示。詳細頁仍列出該筆紀錄並附共用提示。
- 卡片頁有悠悠亭搜尋連結（PR #212），只放連結，不抓資料。
- PR #223 我的參考價與鞋店按鈕（2026-12-22，站長同意；正式站已用隔離瀏覽器實測填寫、重新整理、收藏總值）：
  - 日版、台版卡片頁把 SNKRDUNK（台灣玩家說的鞋店）外連放成主按鈕，只開搜尋頁，不抓資料。
  - 收藏中的卡可以填「我的參考價（日圓）」：欄位 `refJpy`、`refDate`，跟著收藏同步、備份、CSV；只有本人看得到，和平台參考價分開算。
  - 面交計算機可以用日圓價比較；在計算機裡改的不會存回收藏。
  - 界線：使用者填的鞋店價，不能彙整成全站公開價格；自己真的買賣的成交價才可以公開。（站長收集的賣家開價另依 ADR 0068）
- PR #225 價格標示加歐洲／美國（2026-12-22）：頭條改「歐洲參考價／美國參考價」，卡牆、收藏、計算機、各平台價格表的平台名帶地區。只改文字，沒跑 KV 快照。

- PR #228 詳細頁頭條和卡牆用同一筆價格（2026-12-22；正式站 API 比對 150 張全部一致；詳細頁快取 1 小時，部署後短時間內開過的卡可能仍是舊價）：原因是詳細頁 API 用合併後的代表卡 ID 查參考價（日版卡常查成台版，查不到），頭條才退回即時歐元價。現在照打開的版本查；自己沒有價格才借日版並註明。共用商品的歐元價也不當頭條。走勢圖切到別條線不再改頭條。
- 玩家回報成交價（ADR 0077，取代 0067；分支 `feat/tw-player-price`，草稿 PR #282）：只做寶可夢台版，已補齊台灣 00:00 每日更新＋防試探、站長同卡全品況隱藏命令列（12 碼帳號代碼、`scripts/moderate-price-reports.mjs`）、五語系隱私／條款、雙表 180 天排程清理與刪除雲端資料／帳號觸發器（具例外保護）。不要合併、不要部署，第二庫的 migration 還沒套用；上線與撤回步驟列在 ADR。

**等外部條件**
- 樂天 API：官方後台停用中，下次公告在 2027-01-06 前。重開後的步驟在 `docs/research/price-sources/asia-20261222.md`「樂天暫時接不了」一節。站長已有樂天會員。樂天資料只能介紹商品並連回商品頁，不能算進參考價。
- 台港卡店合作：2026-12-22 已寄 7 封，等回覆；另有 2 家未聯絡。名單、答應店家的事、同意後怎麼接都在 `docs/research/price-sources/tw-hk-shop-partners-20261222.md`，再寄信前先看，不要重複寄。

**已知但還沒做**
- 上面那 125 張沒有其他價格的卡，詳細頁頭條可能仍顯示共用的 Cardmarket 價（例：xyp-XY101 的 €5,550），共用提示收在明細裡；要不要一併拿掉待站長決定。
- SVM-043 的舊價 0.69（12-21）還在，滿 14 天會自動不計。
- agy 價格審核剩下的（編號對照 `docs/research/price-rules-review-20261222.md`）：
  - #5：tcgapi 舊寫入程式沒套門檻和去重；已不排程，要重新啟用才需要修。
  - #6、#10：日本網購的限流、配額、快取與遊戲王卡號，等樂天重開、接通前一起修。
- 社群還沒發過任何貼文；四篇首發稿已備好待審，但 Meta 授權被擋，見下方「社群首發準備（2026-12-23）」。

**站長定的規則**
- 對站長一律用繁體中文，進度、按鈕、指令說明也一樣；專有名詞不拆行、不留孤字。
- 請站長註冊平台前，先確認台灣門號能註冊，並把會員、後台、金鑰、API 端點、官方公告整條查完。
- 悠悠亭已拒絕授權，只放外連。SNKRDUNK 由站長放寬（ADR 0068）：顯示站外收集的賣家最低開價，站上的程式仍不連它的網站、不繞過封鎖。站長認為寄信或書面申請不可行。
- 登入、密碼、驗證碼由站長自己處理。
- `tcgapi-` 前綴的價格限非商業使用，網站開始營利那天要刪；`tcgcsv-` 是另一個來源，不要混用。

**常用指令**
- 測試：`npm test`、`npm run check`
- 部署（從 main）：`npm run -s worker:prepare && npx wrangler deploy`
- 查資料庫（唯讀）：`node scripts/run-sql.mjs --read-only -e "<sql>"`
- 手動更新日版價格：`gh workflow run background-jobs.yml -f job=tcgcsv-pricing`
- 本機預覽：launch.json 的 `preview-main`（port 4310），卡片網址用 `/?card=<cardId>`
- 純前端改動不要跑 KV 快照。主資料庫 411 MB（2026-12-24），警戒線 440 MB。

## 角色
- 實作主力：agy swarm（額度不夠時用同群組主力型號單跑一包）
- 驗收：Claude Code（Opus）：審 diff、跑測試、部署、正式站實測

## 社群進站三個漏洞與資料庫成長（2026-12-23，PR #246 已上線）

- **圖片**：官方卡圖是原檔，瀏覽器內建 lazy 會提早 1,250～2,500px 下載。大圖一律寫 `data-src`，插入頁面後呼叫 `window.loadWhenNear(容器)`（`ui-actions.js`）；漏呼叫圖就不會出現。正式站手機首次載入：卡片頁 11.7 → 4.0 MB，首頁 8.8 → 3.5 MB。剩下最大的是 Google 字型（1.3～1.7 MB）。
- **App 內建瀏覽器**：`inAppBrowser()`（`ui-enhancements.js`）認 Instagram、Threads、Facebook、LINE 和 Android 內嵌網頁。同步對話框不放 Google 登入鈕，改放說明並展開同步碼；第 1 次收藏就提醒。只用模擬的瀏覽器識別字測過，還沒用真手機從 App 點進來試。
- **來源統計**：`page_stats_daily.counts` 多了 `from-instagram`、`from-threads`、`from-facebook`（migration 20261223200000 已套用），和頁面種類重疊，不要加進總數。新增來源要同時改 `SOURCES` 和 `page_stats_add` 的鍵清單。12-23 的三個來源各有 1 次是上線測試。
- 查成效：`select day, counts from page_stats_daily order by day desc limit 14`。
- **資料庫 356 → 407 MB 的原因**（12-20 到 12-23；沒有當時的分表紀錄，以下是用現在的大小回推）：
  - 約 21～24 MB 是真的新資料：日版老卡 5,105 張連索引約 13～16 MB、價格快照約 5 MB、`price_reference_mat` 3.5 MB。
  - 其餘約 27～30 MB 是重建留下的空位：寶可夢排序鍵三天內整份重建 4 次。`browse_card_keys_mat` 佔 45.8 MB，實際只需要約 21 MB；`price_snapshots` 也有約 10 MB 空位。
  - 不會照這個速度一直長：空位會被下次重建重複使用。會再往上推的是大量匯入。
  - 站長已同意收回：pg_cron 排在台灣 12-24 04:00 對這兩張表做 `VACUUM FULL`（不刪資料，預估 407 → 375 MB；執行時卡牆會停幾十秒），04:10 一般 vacuum，04:35 自動取消這三個排程。之後要核對：`cron.job` 只剩 id 1 和 5、`cron.job_run_details` 成功、主庫大小。11-30 做過一次。

## 流量承受與先壞的地方（2026-12-23，PR #251 已上線）

- 完整數字、每天人數推算、分級做法、出事順序在 `docs/TRAFFIC_PLAN.md`。結論：先用完的是免費額度，不是程式或資料庫。
- 程式改動：
  - 爬蟲（`isCrawler`，`providers/page-stats.mjs`）呼叫 `/api/` 回 403，圖片與健康檢查除外。自家程式的識別字不要含 `bot`、`crawl`、`spider`，否則也會被擋。
  - 價格歸檔檔案放 Edge Cache 30 天；讀取上限 6 → 18 個檔，超過就少畫最舊的月份。
  - 漲跌榜先回 KV `lastgood:v1:price-movers`，滿 6 小時才由一個 isolate 在背景重算。這個 key 只由 `loadPriceMovers` 寫。
- **遊戲王卡圖搬到 R2（2026-12-23 完成，站長同意）**：
  - 14,555 張在 bucket `cardseek-yugioh-images`，網址 `https://img.cardseektcg.com/yugioh/<數字>.jpg`，逐張核對大小與 MD5 全對。不能放 `cardseek-card-images`，那個 bucket 30 天自動刪除。
  - 第二庫 `card_images`（source=`cardscope-yugioh-cache`）14,091 列已改成新網址，`tcg_printings` 沒有用到。
  - 退回：把 `https://img.cardseektcg.com/yugioh/` 換回 `https://ubiaftrvmywwmifqzmik.supabase.co/storage/v1/object/public/card-images/yugioh/`。Supabase 舊檔（383 MB）還留著，要刪先問站長。
  - 遊戲王新卡的圖目前不會自動存檔：來源政策 `ygoprodeck` 是 `rights-review-required`，`yugioh-images` 工作會直接略過。這是既有設定。開放後還要確認 Actions 的 `CF_API_TOKEN` 能寫入 R2（目前只確認能列出）。
- **WAF 規則已生效（2026-12-23，站長在後台加的）**：meta-webindexer、meta-externalagent、semrushbot 讀 `/api/`（圖片除外）在 Worker 之前就被擋，已測頁面、圖片、連結預覽、Googlebot 首頁、UptimeRobot、一般使用者都正常。規則文字在 `docs/TRAFFIC_PLAN.md` 第 1 級；要改只能進後台，wrangler 沒有這個權限。其他爬蟲仍由程式的 `isCrawler` 擋。
- 待站長決定：Workers 付費（每月 5 美元）與 Supabase Pro（每月 25 美元）的升級時機。
- 上線後 14 分鐘：主庫請求每分鐘約 70 → 15 次，歸檔下載 185 → 3 次。滿一天後再看一次 Supabase 紀錄（原本一天約 1.5 萬次、310 MB）。

## 社群首發準備（2026-12-23，機器人資料夾沒有 git，改前原檔在 `backup_20261223/`）
- **卡住的地方：Meta 授權被擋，現在按核准一定失敗。** 唯讀測試結果：FB／IG 回 code 190（頁面權限未授予），Threads 回 code 200、subcode 5258005（API access blocked）。原因未確認，要站長登入 developers.facebook.com 看 App 狀態。修好後用 `setup_meta.py` 換 FB／IG token，Threads 另外換。
- 修好以前的備案：`output/launch/manual_posts.md` 有四篇的三平台文字和圖片路徑，可用 Meta Business Suite 和 Threads App 手動排程。
- 待審稿（都還沒核准，時間都是 19:00）：#4 開場介紹 12-26、#5 卡圖物語 001 12-31、#6 煤炭的卡片圖鑑 001 2027-01-02、#7 卡圖物語 002 2027-01-07。Discord 打 `!review 4` 可叫出圖和按鈕。12-29、2027-01-05 留給週日 21:00 自動備稿的漲幅榜。
- 舊的 #1～#3（12-15 mina 風格）已標為 rejected，內容還在資料庫，要還原就把 status 改回 `pending_review`。
- 門面素材：`output/brand_kit/`（頭像、FB 封面、三平台自介 `profile.md`）。社群帳號上還沒換。主視覺站長還在調整，定案前不要出預覽、不要上傳；#4 開場介紹也用到主視覺，定案後要重出圖再核准。
- 腳本：`scripts/brand_kit.py` 出門面圖；`scripts/launch_posts.py` 出四篇圖文，加 `--save` 才寫入待審。#6 的價格是 2026-12-22 的，發文前一天要重跑 `--save`。
- 機器人修正：卡號、稀有度、發售日改取卡圖那一版（原本 221 張有 46 張對錯版）；`!compare` 不再把三版都標成日版；排程照欄目分星期；Threads 只放卡圖；IG 內頁改 4:5；hashtag 上限 5 個。
- 沒做：FB 仍只發封面一張圖（程式沒有多圖相簿功能）；Discord 按鈕和真正發布都還沒實際操作過。
- 待站長決定：網站分享預覽圖 `assets/brand/web/og-default-1200x630.png` 還是舊名 CardScope 和紫色底，替換圖在 `output/brand_kit/share_1200x630.jpg`。
- 看到但沒修的網站小問題：手機行情頁漲跌 % 疊在卡圖上看不清；卡片頁價格第二行會把「美版／NT$」拆行。

## 仍有效的限制（從歷史段落留下來的，原文在 `docs/BATON_HISTORY.md`）
- `private.*_audit` 稽核表不可清、不可 truncate：日版匯入的檢查會讀它。
- `VACUUM FULL` 排在台灣 02:00～05:00，避開每小時 :25 的重建、快照與目錄同步。
- 開源遊戲王中文庫（ygocdb、mycard 等）未核准，不可匯入。
- TCGdex 的 PCG、e、neo、VS、web 日文名是機器翻譯，不可用。
- 不可以用 eBay 掛單算中位數、平均或參考價，掛單內容也不入庫（ADR 0063 的條款核對）。只能原樣列出掛單。
- 寶可夢官網限制圖片轉載：官方卡圖只作驗證或外連，不下載、不轉存（ADR 0031）。TCGdex 的資料授權不代表卡圖授權。
- 卡片 `metadata` 只能合併、不能覆寫：用 `coalesce(metadata,'{}') || jsonb_build_object(...)`，否則會洗掉既有欄位。
- 美版寶可夢新彈同步後，要手動跑 `node scripts/fill-pokemon-en-ja-names.mjs`（預設乾跑，加 `--apply` 才寫入）補日文名。
- 新增卡圖來源主機要加進 `providers/http-security.mjs` 的 `PAGE_IMG_SOURCES`，否則圖會被擋。

## 卡住的地方
- 社群首發的 Meta 授權，見上方「社群首發準備」。

## 本機檔案（不在 git，換電腦不會帶過去）
- `.env.local`：`SUPABASE_ACCESS_TOKEN`（`scripts/run-sql.mjs` 用），每台電腦各自建立。
- `docs/design-previews/`：10-22 首頁 5 版預覽截圖（已加入 `.git/info/exclude`），可不用。
- 這台的 Claude Code 工作階段在 `cardscope` 上一層開啟時，讀不到 `cardscope/.claude/agents/sonnet-worker.md`；改用通用 agent＋`model: sonnet`、`effort: high`，並把 sonnet-worker 規則貼進封包。

