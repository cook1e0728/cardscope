# Agent 接力棒（Claude Code ↔ Antigravity）

> 這是「目前正在做的事」的短版狀態，隨時覆寫，不累積歷史。長期決策看 `PRODUCT_PLAN.md`，歷史紀錄看 `BATON_HISTORY.md`（更早的看 `HANDOFF.md`）。每節上線並驗證後，整節搬到 `docs/BATON_HISTORY.md`。
> 上次更新：2026-12-29（台灣）｜更新者：Claude Code

## 從這裡接手（2026-12-22）

**待審（2026-12-29，草稿 PR，還沒合併、沒寫正式庫）：台版舊彈大獎卡第一批 179 張**（S12、S12a、S11、S11a、S10a、S10b、S10P、S10D、S4），標「非官方卡號，待確認」與「暫用日版卡圖」。只有 SQL、測試和文件，沒有改網站程式。規則、批次與排除名單在 ADR 0078。
- **上線步驟（審過才做）：** 合併後，避開每小時 :24–:27、:38–:43，以及 05:25–06:00、23:37–00:30。
  1. `node --env-file=.env.local scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-secret-batch1-20261229/preflight.sql --read-only`，要 0 筆。
  2. 同樣方式跑 `docs/evidence/curated/pokemon-tw-secret-batch1-20261229/status.sql`，要全部 0，只有 `other_cards` 是 916。
  3. 查主庫容量（12-29 是 400.92 MiB，安全線 430；這批估約 +0.4 MiB）。
  4. `node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261229150000_pokemon_tw_secret_batch1.sql`，要 179／179／179。再跑一次要 0／0／0。
  5. 再跑 `status.sql`：`cards`、`printings`、`tw_only`、`with_label`、`borrowed` 都是 179，`other_cards` 仍 916，其他 0。
  6. `node scripts/clear-browse-cache.mjs --delete`，再看九個系列的卡牆、搜尋、卡片頁。
- **退回：** `node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261229150000_pokemon_tw_secret_batch1.down.sql`，再清卡牆快取。只想撤圖就改跑同名的 `.images.down.sql`。**若之後要把 Worker 退到 `ff014367` 或更舊，要先撤這批的圖**，舊程式不會標示日版圖。

**剛上線（2026-12-29 09:34，PR #335，main f012fb03）：遊戲王收藏記住印刷編號，合併與同步不串價。** Worker `036a54fa-e0ef-42a4-ade4-dd4435c5f6f5`。沒有 migration，KV 不用清。
- **要退就整包** `npx wrangler rollback 9e57eda8-2353-47da-8423-c875cbf93df9`，雲端編號再升級後由裝置補回。**不要只退前端**：選過印刷的收藏會停止上傳。程式也要退時 `git revert -m 1 f012fb03`。重上的版本一定要含 `a252f0f7` 與 `202df185`。之後要退到 `9e57eda8` 或更舊的 Worker（含下面各批寫的退回點），等於連這批一起退。
- 每張卡多記 `printingAt`（選印刷的時間）與 `picked`（舊前端動過時核對用）。規則在 `collection-store.js` 的 `mergePrinting`、`moveItem`，伺服器守門在 `providers/auth-sync.mjs`。
- 使用者選過的印刷只用自己的金額，沒沿用的列在收藏頁（`droppedPrices`）。系統自動補的編號不算選擇，金額照較新的輸入。
- 正式站用測試同步碼驗過：先開手機、先開電腦、舊分頁、離線修改、CSV 合併、第三台加入，都沒掉資料；五語總值提示 320／390 寬，Chromium 與 WebKit。測試資料已刪。
- 正常現象：上線前就開著的舊分頁一改收藏，會顯示「同步服務暫時連不上」，重新載入就好；紀錄會有 422、409。12-30 09:34 再看一次 422 有沒有下降。
- 待修（外觀）：沒有「沒沿用金額」時，收藏頁空的 `#collLostHost` 仍佔 10px 間距，整站檢查的「收藏冊（空）」因此和標準圖不同。

**剛上線（2026-12-29 09:02，PR #333，main eed49520）：台版無極力量 SC2a／SC2b 的 53 張高稀有度卡暫用日版圖，都標「暫用日版卡圖」。** Worker `9e57eda8-2353-47da-8423-c875cbf93df9`，資料 09:03 寫入 53 筆，重跑 0 筆。規則在 ADR 0078。
- **退回：先退資料再退網站，順序不能反**，否則熱門卡、搜尋建議會出現沒標示的日版圖。`node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261229120000_pokemon_tw_sc2_borrowed_art.down.sql` → `node scripts/clear-browse-cache.mjs --delete` → 需要時才 `npx wrangler rollback ff014367-f7f0-465b-9da5-b0eb24d79aff`。程式也要退時 `git revert -m 1 eed49520`，過 CI 再部署。
- 主庫容量 400.88 → 400.92 MiB。寫入前後的 preflight 都符合預期（`borrowed` 0 → 53，價格 0）。
- **目前不會自動補台版圖。** 每週排程和 `--images` 都找不到這批，官方有圖後要手動用 `scripts/build-pokemon-tw-card-images-plan.mjs` 補；補上後畫面改用台版圖，日版圖留著當備援，不刪除。
- 正式站驗收（未登入，Chromium、WebKit，390／1440）：兩個系列的卡牆、搜尋、53 張卡片頁與放大都有圖、有標示，圖和對照表逐張相符；沒有出現日版價格，「非官方卡號，待確認」還在；五語抽查都對。整站檢查各段都查到（分段補跑），沒有程式錯誤、溢出、破圖，和標準圖不同的仍是行情頁 768 寬、航海王卡片頁、寶可夢全部卡片 390 寬，標準圖沒重建。**沒測：** 真 Safari、真手機、登入後的畫面。

**剛上線（2026-12-29 08:31，PR #330，main 78773959）：搜尋框裡沒送出的字不再混進網址，按上一頁不會回錯頁或離站。** Worker `ff014367-f7f0-465b-9da5-b0eb24d79aff`，只換了 `navigation-state.js`。**退回用** `npx wrangler rollback f6b3b192-6e18-4abd-857d-ba540a6a7bd5`，沒有 migration，KV 不用清。程式也要退時 `git revert -m 1 78773959`，過 CI 再部署。
- 正式站驗收：（未登入，Chromium、WebKit、Firefox，390／1440）打字沒送出就載完、填字和按 Enter 之間剛好載完、連續搜尋再返回、分享網址與重新整理、開卡、換排序、換遊戲、插畫家搜尋都過；上次 Safari 崩潰的情境 5 次沒有再崩。整站檢查各段都查到（分段補跑），沒有程式錯誤、溢出、破圖，和標準圖不同的仍是行情頁 768 寬、航海王卡片頁、寶可夢全部卡片 390 寬，標準圖沒重建。**沒測：** 真 Safari、真手機、登入後的畫面。
- **待修（舊問題）：** 剛點換遊戲、轉場還沒完時，舊遊戲的卡片剛好載完，網址會短暫寫回舊遊戲，載完會自己改回來；只有在那一瞬間按上一頁、再按下一頁才會到錯的遊戲。Chromium、Firefox 有，WebKit 沒有。位置在 `navigation-state.js` 的 `cardscope:browse`，可能的最小修法是多加條件 `arriving!==moves`，還沒實測。

**剛上線（2026-12-29，PR #327）：價格快照讀版本變快、漲跌榜補回提早篩選，內容不變。** 估每天省 14～18 秒。只改主庫和 GitHub Actions 的背景工作，**沒有部署 Worker**。實測、上線與退回步驟在 `docs/evidence/db-efficiency-4b-20261229/README.md`。
- 退回：漲跌榜、兩個小索引各有一支 `supabase/rollback/20261229*.down.sql`，程式用 `git revert`，三個可以分開退。
- 第四批 A（`cook1e0728/db-perf-4a-health-kv`）仍停放。

**剛上線（2026-12-29 04:44，PR #329，main dc941e4d）：連不上的卡圖和「尚未收錄」分開寫、台版暫用日版卡圖都有標示、缺圖不顯示 SAMPLE。** Worker `f6b3b192-6e18-4abd-857d-ba540a6a7bd5`。**退回用** `npx wrangler rollback 06133a57-07a2-4838-a1c0-b5803a8dc2ea`，沒有 migration，KV 不用清。程式也要退時 `git revert -m 1 dc941e4d`，過 CI 再部署。
- 台版官網圖載不到時改用同卡日版圖，卡牆、慢網預覽、卡片頁、放大都標「暫用日版卡圖」。官網現在整站回 503，所以正式站此刻看得到很多張，是預期的。沒有日版可借的卡寫「圖片來源連不上，恢復後會再顯示」。
- 正式站驗收（未登入，Chromium、WebKit，390／1440）：沒有未標示的日版圖，五語都對，日版價格都寫明「日版參考價」，重試後可放大，上次 Safari 崩潰的情境沒有再崩。整站檢查各段都查到（分段補跑），沒有程式錯誤、溢出、破圖；搜尋頁深色的 SAMPLE 對比問題已消失。和標準圖不同的仍是上次那幾項（行情頁 768 寬、航海王卡片頁、寶可夢全部卡片 390 寬），標準圖沒重建。**沒測：** 真 Safari、真手機、登入後的畫面。

**剛上線（2026-12-28 04:44，PR #316，main d134e86）：台版無極力量 SC2a／SC2b 補 53 張高稀有度卡（試點），標示「非官方卡號，待確認」。** Worker `915626e3-8e53-4555-9f26-d4d2a51cf2e6`，資料 04:45 套用。規則在 ADR 0078。
- **退回：先退資料再退網站。** `node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261227230000_pokemon_tw_sc2_pilot.down.sql` → `node scripts/clear-browse-cache.mjs --delete` → 需要時才退網站（`git revert` #316 後重新部署；直接退到 `e84ec9d6` 會連 #318、#322 一起退掉）。後來加上的價格會一起刪掉，先盤點。
- 主庫 SC2a 145 → 170 張、SC2b 144 → 172 張，重跑新增 0。容量 412.19 → 412.26 MiB。
- 正式站（未登入）：53 張都有標示，其他卡沒有。整站檢查只剩首頁封面按鈕和行情頁 768 寬，都是上一批就有的。沒測真手機和登入後的畫面。
- 看到台版實卡後，拿掉版本的 `metadata.officialListing`、把 `data_status` 改成 `verified`，標示就會消失。其他系列要不要照補，等站長看過試點再決定。

**剛上線（2026-12-27 22:02，PR #304＋#305＋#306＋#308，main 251ed5f）：遊戲王日版每次收錄、掛錯的卡、站上沒有的 454 張、日版卡圖固定日文。** Worker `6abe19fc-34b6-4b32-b946-a98e75696ce5`。**退回用** `npx wrangler rollback c912f1cf-b1b0-49a4-94bb-1a3f796ede4f`（只退畫面，資料不用動）。
- 第二庫 189 → 205 MB：遊戲王 14,633 張、日版印刷 14,594 筆；`yugioh_jp_packs` 1,546、`yugioh_jp_releases` 42,061，連到既有印刷 13,824（其餘 770 筆印刷分不出是哪次收錄，留空）。網站還沒讀這兩張新表。
- **要退資料：先退資料再退程式。** 有卡合到美版後不能退同步程式。唯讀檢查與順序在 `docs/evidence/yugioh-jp-new-cards-20261226/README.md`「退回」。
- 接著要看：遊戲王美版第一次用新程式自動同步約 12-29～12-30，紀錄的 `jpFirst` 要是 454 張、沒有 `conflicts`。備份表 `yugioh_swap_fix_backup` 確定不退才刪。
- 還缺：官方 12-27 新公布的 2 張（cid 24190 反撃の手札、24191 召雷弾）還沒建卡；要不要開放日版卡牆待站長決定。抓取快取先不要刪（位置在 `docs/evidence/yugioh-jp-releases-20261226/README.md`）。

**剛上線（2026-12-27 22:54，PR #309，main a27714f）：收藏、捲動、遊戲王稀有度排序、七龍珠卡名的小問題。** Worker `e84ec9d6-75ae-48f4-9ac2-c74408cbc9eb`。**退回用** `npx wrangler rollback 9925898e-12f5-4486-a56e-01993d7422ee`；資料庫要一起退時，順序在 `docs/evidence/small-fixes-20261227/README.md`「退回」。
- 七龍珠 63 張卡名已改回 `'`、`"`。備份表 `dragonball_html_entities_backup` 確定不退才刪。
- 自動補資料不改同步時間、不猜版本：`resignSync`、`moveSync`、`savedYgoPrinting`（`ui-enhancements.js`）。之後新增自動補資料的路徑也要照這樣。

**剛上線（2026-12-27 22:45，PR #307，main 0d1b065）：資料庫效率第三批，回傳內容不變。** Worker `9925898e-12f5-4486-a56e-01993d7422ee`。**只退這批的畫面用** `npx wrangler rollback 6abe19fc-34b6-4b32-b946-a98e75696ce5`。要退資料庫，**先退 #309 的第二庫那支，再退這批的**。實測、步驟與沒確認到的在 `docs/evidence/db-efficiency-3-20261226/README.md`。
- 滿一天的結果（12-28 23:19）：主庫 594 秒，扣掉一次性約 275～278 秒，是原本 900 的約 31%，沒到四分之一。漲跌榜閒置後第一次查詢比推估慢（實測 3.7～4.6 秒，推估 0.6～0.8；硬碟讀取是 0）。
- 每小時 :24～:27、:38～:43 和 23:37 之後不寫庫、不部署。手動重整參考價一律用 `select public.price_reference_refresh()`。

**正式站檢查（2026-12-25，PR #298，只有工具，不用部署）：** 照 `docs/SITE_CHECK.md` 跑 `node scripts/site-check.mjs`；標準圖在桌機，不進 git。站上 2 項無障礙問題已由 PR #301 修好並上線。標準圖 12-26 已重建，00:23 完整跑 137 項沒有問題。12-27 22:04 上線後再跑：第一輪查 106 項，行情頁 768 寬和標準圖差約 8.6%（當天排行的卡名較長、列變高，不是程式改壞，標準圖沒重建）；沒查到的段落 22:16 補跑 31 項，沒有問題。22:56 在 #309 上線後又跑（含補跑，各段都有查到）：行情頁 768 寬的差異照舊；首頁 1440 寬多 1 項 `.ms-cover-btn` 名稱不符，是寶可夢亞洲官網卡圖回 503，按鈕裡換成「圖片待補」文字造成，12-28 已由 PR #317 修好。

**現況：** 正式站 Worker 是 036a54fa（PR #335）。前一版 9e57eda8（PR #333），再前一版 ff014367（PR #330），再前一版 f6b3b192（PR #329）。前一版 06133a57（PR #326＋#320），再前一版 63acc7f2（PR #322），再前一版 3e97aeff（PR #318），再前一版 915626e3（PR #316），再前一版 e84ec9d6（PR #309），再前一版 9925898e（PR #307），再前一版 6abe19fc（遊戲王日版），再前一版 c912f1cf（PR #300＋#301），再前一版 af61e076（PR #295＋#297），再前一版 bd1dd45c（PR #292），再前一版 dfb337e8（PR #293），再前一版 57bf614c（見下方 PR #285）。更早的紀錄：2e30fa65（main b4d39e9，PR #279 航海王與七龍珠台版日本行情＋PR #276 程式已隨同上線，migration 與資料清理尚未執行，2026-12-25 部署，完整版本 `2e30fa65-e702-4cb0-b125-1a35a2256cb4`）。**退回用 a80ff861**（main de7fb38，PR #278 首頁點卡置中大視窗，2026-12-24 部署）：`npx wrangler rollback a80ff861-3a60-4196-aa50-d65ad06ffa2e`，沒有 migration，KV 不用清。再前一版 ffe050e5（main dccab54，PR #280 搜尋標點與黑白雙翼英文卡號，2026-12-24 19:07 部署）：`npx wrangler rollback ffe050e5-2905-4c23-84b2-e0bd5843a6b6`，沒有 migration，KV 不用清。再前一版 ac171ca6（main e01cd9c／4b049f5，PR #275 價格隔離修正＋PR #274＋PR #277，同日 17:52 部署，migration `20261224150000_price_reference_exclude_tcgapi.sql` 已套用）：`npx wrangler rollback ac171ca6-798d-4233-a8c0-c8b827421d02`，沒有新 migration，KV 不用清。再前一版 77ed441b（main 7f418a0，PR #271 英文版寶可夢其他版本 ADR 0075，同日 16:36 部署，完整版本 `77ed441b-9876-4393-adc7-c9418a0c316c`）。再前一版 85675984（main 987a11b，PR #267，2026-12-24 09:40 部署）。再前一版 33660b92（main d283870，價格 PR #262、#265，同日 08:26）：`npx wrangler rollback 33660b92-0ab4-4c4a-933f-6b5e559a34e9`，沒有 migration，KV 不用清。再前一版 caf99610（main 1f49b44，PR #250、#261、#230，同日 06:07），舊版會忽略 `others` 與 `us`。再前一版 c86e6d52（PR #259，2026-12-23）：migration 不用退；新版存的邊緣快取最久留 12 小時（ADR 0072）。更早的 4deb1d78（PR #255），看不懂 `cut`，被擋的卡會改把最近成交價當頭條，總值回到歐美價分開算。再前一版 6ffacd79（PR #253），讀得懂現在的 KV，只是不以鞋店價為主。再前一版 6961970f：**退到 PR #253 之前的版本，遊戲王卡圖會被 CSP 擋掉**，要先把 `card_images` 網址換回去，見「遊戲王卡圖搬到 R2」。更早的 4924b8bb KV 格式相同（再前一版 6c64687b 讀得懂現在的 KV 資料，只是不顯示估值。再往前的 5b009d50 也可以；314cfa02 不顯示成交價，cc5d1411 讀舊的 KV 格式，舊格式 2026-12-30 前會到期，退到那版開價會消失）。沒有做到一半的實作。開工前先讀 `docs/COMMON_PITFALLS.md`。

**待上線（2026-12-25，PR #284，分支 `fix/shop-single-sale-no-estimate`，還沒合併、沒部署）：鞋店近 90 天只有 1 筆成交、最低開價又低 20% 以上，主價格改標「暫不估價」。** 上線順序：(1) 站長電腦跑一次 `py -3.12 -X utf8 publish_site.py`（在 `C:\Users\99wye\orca\projects\Home\crawler`；總表 `snkrdunk-main:v1` 那幾列多第 4 個元素 `1`，舊站會忽略），(2) 合併後 `npx wrangler deploy`。沒有 migration。沒先發布總表就部署，卡牆與總值仍顯示舊成交價。退回用部署前的版本（12-25 查是 `2e30fa65-e702-4cb0-b125-1a35a2256cb4`）；改前腳本在 `crawler-backup\20261225-single-sale\`。

**剛上線：航海王、七龍珠台版以日本行情為主價格（PR #279，main b4d39e9，2026-12-25；Worker `2e30fa65-e702-4cb0-b125-1a35a2256cb4`，退回用 `a80ff861-3a60-4196-aa50-d65ad06ffa2e`；PR #276 程式已隨同上線，migration 與資料清理尚未執行）：** 台版就是同一張日文卡，卡片頁、卡牆、收藏總值、首頁大獎都改用鞋店價，標「日本行情」；美版、亞洲英文版和其他遊戲的台版不變。判斷只有 `ui-enhancements.js` 的 `shopIsMain`，規則與核對在 ADR 0070「修訂」。沒有 migration，也不用跑 KV 快照。部署後有收藏這兩款的人，參考總值會一次變高，不是漲價。

**已上線（2026-12-25，PR #283，main `8534844`，Worker `8abdf589`，退回點 `6462f26f`）：遊戲王、UNION ARENA 印製卡號搜尋。** 卡號只在第二庫用 `search_printings_by_number` 精確查，主庫不動；cardscope-ip2 已套用 `supabase/ip2/20261225030000_printing_number_search.sql`（索引 2,088,960 bytes，函式單次 3–6 ms，回復 SQL 在檔頭）。正式站驗收：`IGAS-JP000`、`IGAS-EN000`、`LB-01`、`B1-38`、`PAC1-JP010` 查得到，1440／375 畫面正常，log 沒有查詢失敗；`PAC1-JP001` 是第二庫本來沒有這張。限制：`5DS3 EN024` 用空格打查不到版本表（打 `5DS3-EN024` 可以）；函式逾時一次，該 Worker 五分鐘內不查版本表（複審建議可改短）。

**CI 用的 action 升級（PR #24，取代 #115，2026-12-24）：** 6 個 workflow 的 checkout 改 v7.0.1、setup-node 改 v7.2.0，仍固定 commit SHA。PR 檢查只跑得到 `beta-reliability.yml`；其他 5 個都會寫正式資料，沒有手動試。合併後看它們各自的第一次排程有沒有紅燈，有就退回這個 PR。

**體驗檢查第二批（尚未動工）：** ①行情頁桌機 CLS 1.58，主要是 `#eventsSection` 與頁尾（漲跌百分比疊圖已修）。②搜尋預設依編號排序，未印卡號、沒有圖的卡排最前。③錯字顯示 0 筆，只有一個建議時應自動套用。④直接開卡片網址時，部分卡會先閃約 0.4 秒「目前沒有價格紀錄」和較低的價格，才換成正確價格（正式站 m6a-001 實測）。

**鞋店缺卡、錯圖與舊卡名（2026-12-24，PR #270 已合併，資料已在正式庫）：** 只有資料與文件，不用部署。新增 254 張（日版 M7 114、MG 38、黑白雙翼推廣卡 95、七龍珠日版推廣卡 7），修 3 張錯圖、15 張舊卡名；容量 391.9 → 398.5 MB。鞋店 2,457 筆的分類在 `docs/evidence/curated/pokemon-shoe-gap-20261224/`：`match-for-pricing.csv` 給價格線補對應，`not-added.csv` 是沒補的與原因。說明與還沒動的錯誤在 `docs/research/pokemon-old-era-coverage.md` 第 7 章。遊戲王 499 張沒有日文名，還沒處理。

**卡名改正與黑白雙翼推廣卡同步（2026-12-24，PR #274 已合併，不用部署）：** 卡名 74 張已寫進正式庫並在正式站逐張確認（M 進化 EX 65、初代錯譯 7、大卡 2）；原名與還原腳本在 `docs/evidence/curated/pokemon-names-20261224b/`。程式只改 `providers/official-ip-sync.mjs`：每日同步多查官方共用的「PRカード」收錄彈，新的黑白雙翼推廣卡會自動補上（ADR 0065 修訂）。同步跑在 GitHub Actions，合併進 main 就生效，不用部署 Worker。

**黑白雙翼英文推廣卡（2026-12-24，分支 `feat/weiss-en-promo`，PR #277 已合併，不用部署）：** 英文官網共用「PR Card」收錄彈裡我們 6 部作品有 15 張，站內原本都沒有，已全部補進正式庫並在正式站核對：新卡 3 張（AOT/S35-PE01、PE02、BTR/BCS2425-03），另 12 張（AOT/S35-E101～E112）只替既有日文卡補英文版本。清單與還原在 `docs/evidence/curated/weiss-en-promos-20261224/`。程式讓之後新的英文推廣卡自動補上（ADR 0065 第二次修訂）。英文卡表讀不全、或站內已有的英文版本少看到一張，排程會停止變紅（`WEISS_EN_LOST` 等），先看官方是不是下架了那張卡。發現但沒動的舊問題：英文名含逗號的卡，用全名搜尋會是 0 筆（例如 Mysterious, Ryo Yamada）。

**特典與拼圖卡補卡（2026-12-24，PR #263 已合併）：** 日版 1,008、英文版 813、台版 15 張，共 1,836 張；容量 407.0 → 411.1 MB。缺卡清單 `docs/evidence/curated/pokemon-old-20261224/coverage.csv`，新卡 ID `new-card-ids.csv`（給價格線：日版每天 02:50 自動對價，英文版與台版沒有）。沒跑 KV 快照，新系列要等每日排程才會出現在系列清單；搜尋與卡片頁已可用。待站長決定：同號蓋章版約 5,800 張要不要收。撤回：依 `metadata.curatedBatch`（`pokemon-jp-promos-20261224`、`pokemon-us-promos-20261224`、`pokemon-tw-vunion-20261224`）找出這批。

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
- 手機行情頁漲跌 % 疊圖、卡片頁價格第二行拆行：已隨 PR #230 修好（12-27 本機 320～390 寬確認）。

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
- 大圖寫 `data-src`，插入頁面後呼叫 `window.loadWhenNear(容器)`（`ui-actions.js`），漏呼叫圖就不會出現。
- 新增流量來源要同時改 `SOURCES`（`providers/page-stats.mjs`）和 `page_stats_add` 的鍵清單。
- 卡片 id 結尾 `-tp商品編號` 是沒印卡號的日版老卡，`-p數字` 是異圖專用，別混用。

## 卡住的地方
- 社群首發的 Meta 授權，見上方「社群首發準備」。

## 本機檔案（不在 git，換電腦不會帶過去）
- `.env.local`：`SUPABASE_ACCESS_TOKEN`（`scripts/run-sql.mjs` 用），每台電腦各自建立。
- `docs/design-previews/`：10-22 首頁 5 版預覽截圖（已加入 `.git/info/exclude`），可不用。
- 這台的 Claude Code 工作階段在 `cardscope` 上一層開啟時，讀不到 `cardscope/.claude/agents/sonnet-worker.md`；改用通用 agent＋`model: sonnet`、`effort: high`，並把 sonnet-worker 規則貼進封包。

