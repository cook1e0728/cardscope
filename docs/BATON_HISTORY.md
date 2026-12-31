# 接力棒歷史（從 AGENT_BATON.md 搬出）

只供查歷史，不用在開工時讀。內容是當時的狀態。

## 卡名改正與黑白雙翼日／英推廣卡（PR #274、#277）（2026-12-31，從 AGENT_BATON 搬出，已合併）
**卡名改正與黑白雙翼推廣卡同步（2026-12-24，PR #274 已合併，不用部署）：** 卡名 74 張已寫進正式庫並在正式站逐張確認（M 進化 EX 65、初代錯譯 7、大卡 2）；原名與還原腳本在 `docs/evidence/curated/pokemon-names-20261224b/`。程式只改 `providers/official-ip-sync.mjs`：每日同步多查官方共用的「PRカード」收錄彈，新的黑白雙翼推廣卡會自動補上（ADR 0065 修訂）。同步跑在 GitHub Actions，合併進 main 就生效，不用部署 Worker。

**黑白雙翼英文推廣卡（2026-12-24，分支 `feat/weiss-en-promo`，PR #277 已合併，不用部署）：** 英文官網共用「PR Card」收錄彈裡我們 6 部作品有 15 張，站內原本都沒有，已全部補進正式庫並在正式站核對：新卡 3 張（AOT/S35-PE01、PE02、BTR/BCS2425-03），另 12 張（AOT/S35-E101～E112）只替既有日文卡補英文版本。清單與還原在 `docs/evidence/curated/weiss-en-promos-20261224/`。程式讓之後新的英文推廣卡自動補上（ADR 0065 第二次修訂）。英文卡表讀不全、或站內已有的英文版本少看到一張，排程會停止變紅（`WEISS_EN_LOST` 等），先看官方是不是下架了那張卡。發現但沒動的舊問題：英文名含逗號的卡，用全名搜尋會是 0 筆（例如 Mysterious, Ryo Yamada）。

## 七龍珠每日同步斷線重試（PR #348）（2026-12-30，從 AGENT_BATON 搬出，已合併）
12-30 首次正式同步成功（GitHub Actions run 52722496667，讀到 3,440 張、寫入 366 筆）。以下是合併前的紀錄。
**待審（2026-12-29，分支 `cook1e0728/fix-fw-sync-retry`）：七龍珠每日同步斷線重試。** 12-27 到 12-29 連三天 `dragonballFw: fetch failed`，上次成功是 12-23。
- 改了什麼：`providers/official-ip-sync.mjs` 的 `officialGet`（排球、黑白雙翼、七龍珠共用）遇到斷線、讀到一半斷線、逾時會等 10 秒、20 秒再試，共 3 次；404 和格式錯誤立刻停。最後的錯誤訊息有原因代碼、次數、網址。
- **還不知道真正原因。** 如果是官網限制 GitHub 的連線，重試也救不了；上線後看下一次 `catalog-sync` 紀錄，錯誤訊息會寫是哪一頁。合併到 main 就生效（排程跑 main），不用部署 Worker。
- 沒改：遊戲王日版 `providers/yugioh-official-jp.mjs` 有一份同樣的 `officialGet`，斷線一樣不重試。

## 部署切換期間的 /v/ 備援（PR #341）（2026-12-30，從 AGENT_BATON 搬出）
**剛上線（2026-12-29 14:48，PR #341，main b3b81bc7）：部署和退回途中，新舊頁面都讀得到自己的 `/v/` 檔。** Worker `56a5cea1-6dc0-4b98-b178-871f6ce069e4`。沒有 migration，KV 不用清，畫面沒變。
- **之後部署和退回一律用 `scripts/deploy-worker.mjs`，不要直接 `wrangler deploy`。** 做法與出錯處理在 `docs/DEPLOY.md`。
- **這版的退回：** `node scripts/deploy-worker.mjs --rollback 5e447659-4146-441f-ae3a-a83ad7420b18`；腳本拒絕又不能等時，PowerShell 執行 `npx.cmd wrangler rollback 5e447659-4146-441f-ae3a-a83ad7420b18`。下方各節更舊的版本沒有紀錄，只能用後者。
- 切換前後 200 秒讀 2,144 次，沒有 404。這次新舊檔名相同，**第一次真的跨版切換是下一批前端改動，要看完整輸出。**
- PR #342（緊急指令改 `npx.cmd`、收尾失敗不蓋掉錯誤訊息）已合併，不用部署。

## 搜尋框沒送出的字與上一頁（PR #330）（2026-12-30，從 AGENT_BATON 搬出）
**剛上線（2026-12-29 08:31，PR #330，main 78773959）：搜尋框裡沒送出的字不再混進網址，按上一頁不會回錯頁或離站。** Worker `ff014367-f7f0-465b-9da5-b0eb24d79aff`，只換了 `navigation-state.js`。**退回用** `npx wrangler rollback f6b3b192-6e18-4abd-857d-ba540a6a7bd5`，沒有 migration，KV 不用清。程式也要退時 `git revert -m 1 78773959`，過 CI 再部署。
- 正式站驗收：（未登入，Chromium、WebKit、Firefox，390／1440）打字沒送出就載完、填字和按 Enter 之間剛好載完、連續搜尋再返回、分享網址與重新整理、開卡、換排序、換遊戲、插畫家搜尋都過；上次 Safari 崩潰的情境 5 次沒有再崩。整站檢查各段都查到（分段補跑），沒有程式錯誤、溢出、破圖，和標準圖不同的仍是行情頁 768 寬、航海王卡片頁、寶可夢全部卡片 390 寬，標準圖沒重建。**沒測：** 真 Safari、真手機、登入後的畫面。
- **待修（舊問題）：** 剛點換遊戲、轉場還沒完時，舊遊戲的卡片剛好載完，網址會短暫寫回舊遊戲，載完會自己改回來；只有在那一瞬間按上一頁、再按下一頁才會到錯的遊戲。Chromium、Firefox 有，WebKit 沒有。位置在 `navigation-state.js` 的 `cardscope:browse`，可能的最小修法是多加條件 `arriving!==moves`，還沒實測。

## 搜尋排序、錯字建議、卡圖標示與備援（PR #324＋#346）（2026-12-29，從 AGENT_BATON 搬出）
**剛上線（2026-12-29 18:49，PR #324＋#346，main 7acc4202）：搜尋排序看得到全部卡、錯字建議，加上卡圖標示與備援修正。** Worker `b292180d-4e47-4b1d-b0b8-b98f0a913952`。main 和線上已一致，**可以從 main 部署**。
- **退回：** `node scripts/deploy-worker.mjs --rollback 56a5cea1-6dc0-4b98-b178-871f6ce069e4`，不用動資料庫或 KV。兩庫的 `search_card_sort_keys` 留著，舊版不會呼叫。退回後 main 又會和線上不同，修好或 revert 之前不可從 main 部署。
- **退回條件：** 日文卡被標成美版、異圖卡換成別張插圖、台灣圖站斷線時搜尋沒有圖、漏卡、價格串版、5xx 持續；或排序搜尋連續 3 次超過 8 秒，而且 `search_card_sort_keys` 同時段平均超過 2 秒。
- 卡圖規則：TCGplayer 的圖標「TCGplayer 卡圖」。只有寶可夢會借同一張卡其他版本的圖並標示（`applySiblingFallbacks`）；其他遊戲只用這個版本自己的圖，載不到就寫「圖片來源連不上」。
- 台灣官方圖站現在連不上，所以搜「烈獄狂火」看到的都是日版圖加「暫用日版卡圖」，是預期的。
- 正式站驗收（未登入，全新設定檔，Chromium、WebKit，390／768／1440）：11 個日版系列的 TCGplayer 圖與借英文圖的 161 張標示全對；航海王、七龍珠擋圖後搜尋和詳細頁都不換圖；「烈獄狂火」48 張台版卡約 4 秒內換成日版圖並標示；大獎排序、錯字建議、無極力量 53 張、版本與價格、五語、上一頁、目錄 503 都通過。整站檢查分兩次跑完，`op-art` 各瀏覽器都通過。切換時讀 2,925 次檔案沒有 404。**沒測：** 真 Safari、真手機、登入後的畫面。
- 慢查詢（上線後 10 分鐘，前後相減）：`search_card_sort_keys` 主庫平均 135 ms。沒快取過的詞，慢的是既有的 `search_cards_ranked`（「青眼」第一次 9.8 秒，之後約 0.7 秒）。**12-29 20:00 與 12-30 各再跑一次 `slow.sql`。**
- 待站長決定：`card_images` 有 524 筆日文卡圖的語言記成 `en-US`，畫面不受影響，還沒更正。

## 台版大獎卡第一批與「依日版推定」的上線前計畫（PR #339、#345）（2026-12-29，從 AGENT_BATON 搬出，已上線）
**待審（2026-12-29，草稿 PR，疊在 #339 上，分支 `cook1e0728/tw-inferred-label`）：推定的 194 張台版大獎卡標「依日版推定」**（無極力量 26、第一批 168）。規則、更正單張卡的步驟在 ADR 0078「依日版推定的標示」。
- **順序：** #339 合併 → 這個 PR 合併 → 用 `scripts/deploy-worker.mjs` 部署 → #339 的上線步驟 1–5 → 依序套用 `20261229160000_pokemon_tw_sc2_inferred_label.sql`（要 26）、`20261229160500_pokemon_tw_secret_batch1_inferred_label.sql`（要 168），重跑都要 0 → `20261229161000_link_same_number_refuse_curated.sql` → 清卡牆快取。套用前後跑 `docs/evidence/curated/pokemon-tw-inferred-label-20261229/status.sql`。標記後 #339 的 `status.sql` 的 `with_label` 會是 11，不是 179。
- **退回：** 先跑兩份標示的 `.down.sql`（要 168、26）並清快取，再退網站，順序不能反。連結函式不必跟著退。

**待審（2026-12-29，草稿 PR，還沒合併、沒寫正式庫）：台版舊彈大獎卡第一批 179 張**（S12、S12a、S11、S11a、S10a、S10b、S10P、S10D、S4），標「非官方卡號，待確認」與「暫用日版卡圖」。只有 SQL、測試和文件，沒有改網站程式。規則、批次與排除名單在 ADR 0078。
- **上線步驟（審過才做）：** 合併後，避開每小時 :24–:27、:38–:43，以及 05:25–06:00、23:37–00:30。
  1. `node --env-file=.env.local scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-secret-batch1-20261229/preflight.sql --read-only`，要 0 筆。
  2. 同樣方式跑 `docs/evidence/curated/pokemon-tw-secret-batch1-20261229/status.sql`，要全部 0，只有 `other_cards` 是 916。
  3. 查主庫容量（12-29 是 400.92 MiB，安全線 430；這批估約 +0.4 MiB）。
  4. `node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261229150000_pokemon_tw_secret_batch1.sql`，要 179／179／179。再跑一次要 0／0／0。
  5. 再跑 `status.sql`：`cards`、`printings`、`tw_only`、`with_label`、`borrowed` 都是 179，`other_cards` 仍 916，其他 0。
  6. `node scripts/clear-browse-cache.mjs --delete`，再看九個系列的卡牆、搜尋、卡片頁。
- **退回：** `node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261229150000_pokemon_tw_secret_batch1.down.sql`，再清卡牆快取。只想撤圖就改跑同名的 `.images.down.sql`。**若之後要把 Worker 退到 `ff014367` 或更舊，要先撤這批的圖**，舊程式不會標示日版圖。

## #324 上線後退回（2026-12-29，已由 PR #346 修好並重上）
**已上線又退回（2026-12-29，PR #324，main f8de4bc6）：main 有 #324，線上沒有。修正在分支 `cook1e0728/search-art-refix`（PR #346），等複審；它合併前任何批次都不可從 main 部署。** 線上是 `56a5cea1-6dc0-4b98-b178-871f6ce069e4`（PR #341）。
- 15:14 上線 `79da3e9c-82a9-4c2b-9abd-48e937a7d5a3`，15:31 用 `deploy-worker.mjs --rollback` 退回。兩次切換檔名都不同，都沒有 404。
- **退回原因：** 11 個日版系列、524 張卡的圖來自 TCGplayer，是日文卡，但 `card_images.language` 記成 `en-US`。新的 `borrowedImageRegion` 照這個欄位標成「暫用美版卡圖」，一般卡牆也受影響；舊版標「TCGplayer 卡圖」。例：`pokemon-tcgdex-ja-adv1`、`pmcg1`、`pmcg6`。
- **重上前也要處理：** 搜「烈獄狂火」改顯示台版卡，台灣官方圖站回 503 時整頁沒有卡圖，沒有改用同一張卡的日版圖；舊版搜尋顯示日版圖，系列卡牆也會改用日版圖。
- **修正內容（未部署）：** TCGplayer 的圖不再因語言記成英文就標「暫用美版卡圖」；搜尋改顯示台版卡時帶同一張卡的日版圖當備援，和系列卡牆共用 `applySiblingFallbacks`；`import-curated-batch.mjs` 不再把 TCGplayer 圖一律記成英文。資料庫那 524 筆還沒更正（畫面不受影響），要站長決定。
- **異圖卡（複審必修，已改，未部署）：** 除了寶可夢，搜尋、卡牆、詳細頁、放大都只用這個版本自己的圖；載不到就寫「圖片來源連不上」。**線上現行版的詳細頁本來就有這個問題**：航海王、七龍珠、UNION ARENA、排球開 `_p1` 等異圖卡，圖載不到時會換成一般版。`op-art` 對目前正式站會失敗，重上後才會通過。
- **重上時另外量：** 用 `slow.sql` 測前測後相減，不能從 `Server-Timing` 推算。那次 9.3 秒大多花在既有的 `search_cards_ranked`（主庫唯讀實測 2.7～8.9 秒），不是新的排序函式。
- 兩庫的 `search_card_sort_keys` 已套用並保留（主庫 15:07、第二庫 15:08），重上不用再套。舊版不會呼叫它。其他驗收項目都通過。

## 連不上的卡圖分開寫、台版暫用日版卡圖都有標示（PR #329）（2026-12-29，從 AGENT_BATON 搬出）
**剛上線（2026-12-29 04:44，PR #329，main dc941e4d）：連不上的卡圖和「尚未收錄」分開寫、台版暫用日版卡圖都有標示、缺圖不顯示 SAMPLE。** Worker `f6b3b192-6e18-4abd-857d-ba540a6a7bd5`。**退回用** `npx wrangler rollback 06133a57-07a2-4838-a1c0-b5803a8dc2ea`，沒有 migration，KV 不用清。程式也要退時 `git revert -m 1 dc941e4d`，過 CI 再部署。
- 台版官網圖載不到時改用同卡日版圖，卡牆、慢網預覽、卡片頁、放大都標「暫用日版卡圖」。官網現在整站回 503，所以正式站此刻看得到很多張，是預期的。沒有日版可借的卡寫「圖片來源連不上，恢復後會再顯示」。
- 正式站驗收（未登入，Chromium、WebKit，390／1440）：沒有未標示的日版圖，五語都對，日版價格都寫明「日版參考價」，重試後可放大，上次 Safari 崩潰的情境沒有再崩。整站檢查各段都查到（分段補跑），沒有程式錯誤、溢出、破圖；搜尋頁深色的 SAMPLE 對比問題已消失。和標準圖不同的仍是上次那幾項（行情頁 768 寬、航海王卡片頁、寶可夢全部卡片 390 寬），標準圖沒重建。**沒測：** 真 Safari、真手機、登入後的畫面。


## 無極力量 53 張試點（PR #316）（2026-12-29，從 AGENT_BATON 搬出）
**剛上線（2026-12-28 04:44，PR #316，main d134e86）：台版無極力量 SC2a／SC2b 補 53 張高稀有度卡（試點），標示「非官方卡號，待確認」。** Worker `915626e3-8e53-4555-9f26-d4d2a51cf2e6`，資料 04:45 套用。規則在 ADR 0078。
- **退回：先退資料再退網站。** `node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261227230000_pokemon_tw_sc2_pilot.down.sql` → `node scripts/clear-browse-cache.mjs --delete` → 需要時才退網站（`git revert` #316 後重新部署；直接退到 `e84ec9d6` 會連 #318、#322 一起退掉）。後來加上的價格會一起刪掉，先盤點。
- 主庫 SC2a 145 → 170 張、SC2b 144 → 172 張，重跑新增 0。容量 412.19 → 412.26 MiB。
- 正式站（未登入）：53 張都有標示，其他卡沒有。整站檢查只剩首頁封面按鈕和行情頁 768 寬，都是上一批就有的。沒測真手機和登入後的畫面。
- 看到台版實卡後，拿掉版本的 `metadata.officialListing`、把 `data_status` 改成 `verified`，標示就會消失。其他系列要不要照補，等站長看過試點再決定。


## 收藏、捲動、稀有度排序、七龍珠卡名的小問題（PR #309）（2026-12-29，從 AGENT_BATON 搬出）
**剛上線（2026-12-27 22:54，PR #309，main a27714f）：收藏、捲動、遊戲王稀有度排序、七龍珠卡名的小問題。** Worker `e84ec9d6-75ae-48f4-9ac2-c74408cbc9eb`。**退回用** `npx wrangler rollback 9925898e-12f5-4486-a56e-01993d7422ee`；資料庫要一起退時，順序在 `docs/evidence/small-fixes-20261227/README.md`「退回」。
- 七龍珠 63 張卡名已改回 `'`、`"`。備份表 `dragonball_html_entities_backup` 確定不退才刪。
- 自動補資料不改同步時間、不猜版本：`resignSync`、`moveSync`、`savedYgoPrinting`（`ui-enhancements.js`）。之後新增自動補資料的路徑也要照這樣。


## 遊戲王、UNION ARENA 印製卡號搜尋（PR #283）（2026-12-29，從 AGENT_BATON 搬出）
**已上線（2026-12-25，PR #283，main `8534844`，Worker `8abdf589`，退回點 `6462f26f`）：遊戲王、UNION ARENA 印製卡號搜尋。** 卡號只在第二庫用 `search_printings_by_number` 精確查，主庫不動；cardscope-ip2 已套用 `supabase/ip2/20261225030000_printing_number_search.sql`（索引 2,088,960 bytes，函式單次 3–6 ms，回復 SQL 在檔頭）。正式站驗收：`IGAS-JP000`、`IGAS-EN000`、`LB-01`、`B1-38`、`PAC1-JP010` 查得到，1440／375 畫面正常，log 沒有查詢失敗；`PAC1-JP001` 是第二庫本來沒有這張。限制：`5DS3 EN024` 用空格打查不到版本表（打 `5DS3-EN024` 可以）；函式逾時一次，該 Worker 五分鐘內不查版本表（複審建議可改短）。

## 部署版本與退回點（到 PR #335 為止）（2026-12-29，從 AGENT_BATON 搬出）
**現況：** 正式站 Worker 是 036a54fa（PR #335）。前一版 9e57eda8（PR #333），再前一版 ff014367（PR #330），再前一版 f6b3b192（PR #329）。前一版 06133a57（PR #326＋#320），再前一版 63acc7f2（PR #322），再前一版 3e97aeff（PR #318），再前一版 915626e3（PR #316），再前一版 e84ec9d6（PR #309），再前一版 9925898e（PR #307），再前一版 6abe19fc（遊戲王日版），再前一版 c912f1cf（PR #300＋#301），再前一版 af61e076（PR #295＋#297），再前一版 bd1dd45c（PR #292），再前一版 dfb337e8（PR #293），再前一版 57bf614c（見下方 PR #285）。更早的紀錄：2e30fa65（main b4d39e9，PR #279 航海王與七龍珠台版日本行情＋PR #276 程式已隨同上線，migration 與資料清理尚未執行，2026-12-25 部署，完整版本 `2e30fa65-e702-4cb0-b125-1a35a2256cb4`）。**退回用 a80ff861**（main de7fb38，PR #278 首頁點卡置中大視窗，2026-12-24 部署）：`npx wrangler rollback a80ff861-3a60-4196-aa50-d65ad06ffa2e`，沒有 migration，KV 不用清。再前一版 ffe050e5（main dccab54，PR #280 搜尋標點與黑白雙翼英文卡號，2026-12-24 19:07 部署）：`npx wrangler rollback ffe050e5-2905-4c23-84b2-e0bd5843a6b6`，沒有 migration，KV 不用清。再前一版 ac171ca6（main e01cd9c／4b049f5，PR #275 價格隔離修正＋PR #274＋PR #277，同日 17:52 部署，migration `20261224150000_price_reference_exclude_tcgapi.sql` 已套用）：`npx wrangler rollback ac171ca6-798d-4233-a8c0-c8b827421d02`，沒有新 migration，KV 不用清。再前一版 77ed441b（main 7f418a0，PR #271 英文版寶可夢其他版本 ADR 0075，同日 16:36 部署，完整版本 `77ed441b-9876-4393-adc7-c9418a0c316c`）。再前一版 85675984（main 987a11b，PR #267，2026-12-24 09:40 部署）。再前一版 33660b92（main d283870，價格 PR #262、#265，同日 08:26）：`npx wrangler rollback 33660b92-0ab4-4c4a-933f-6b5e559a34e9`，沒有 migration，KV 不用清。再前一版 caf99610（main 1f49b44，PR #250、#261、#230，同日 06:07），舊版會忽略 `others` 與 `us`。再前一版 c86e6d52（PR #259，2026-12-23）：migration 不用退；新版存的邊緣快取最久留 12 小時（ADR 0072）。更早的 4deb1d78（PR #255），看不懂 `cut`，被擋的卡會改把最近成交價當頭條，總值回到歐美價分開算。再前一版 6ffacd79（PR #253），讀得懂現在的 KV，只是不以鞋店價為主。再前一版 6961970f：**退到 PR #253 之前的版本，遊戲王卡圖會被 CSP 擋掉**，要先把 `card_images` 網址換回去，見「遊戲王卡圖搬到 R2」。更早的 4924b8bb KV 格式相同（再前一版 6c64687b 讀得懂現在的 KV 資料，只是不顯示估值。再往前的 5b009d50 也可以；314cfa02 不顯示成交價，cc5d1411 讀舊的 KV 格式，舊格式 2026-12-30 前會到期，退到那版開價會消失）。沒有做到一半的實作。開工前先讀 `docs/COMMON_PITFALLS.md`。

## 目錄慢或失敗（PR #326＋#320）、robots.txt（PR #293）（2026-12-29，從 AGENT_BATON 搬出）
**剛上線（2026-12-29 04:01，PR #326＋#320，main 5d518c98）：目錄慢或失敗時畫面不跳、選擇不被蓋掉；修好 #320 的 WebKit 分頁崩潰。** Worker `06133a57-07a2-4838-a1c0-b5803a8dc2ea`。**退回用** `npx wrangler rollback 63acc7f2-e1ea-4346-a38d-1997e3865465`，沒有 migration，KV 不用清。程式也要退時，兩批一起、照順序：`git revert -m 1 5d518c98`、`git revert -m 1 271ae2f2`，過 CI 再部署。**不能只退 #326**，崩潰會回來。
- Safari（含 iOS 上所有瀏覽器）的換頁和開卡沒有動畫，直接切換；Chrome、Edge、Firefox 不變。
- 正式站驗收（未登入，Playwright）：上次會崩的情境（WebKit 1440／390 寬、目錄延遲 6 秒、搜尋後按上一頁）20 次 0 崩潰；其中 1 次停在 `?q=mew` 沒回到原頁，那次整體慢了三倍，後來查出能重現同樣結果的原因，已由 #330 修好。目錄 503、開卡後立刻換遊戲再返回、三種瀏覽器一般瀏覽都過。整站檢查各段都查到（分段補跑），沒有程式錯誤、溢出、破圖。和標準圖不同的有：行情頁 768 寬（之前就有）、航海王卡片頁（當天多了一行美版市價）、寶可夢全部卡片 390 寬（#320 讓標題低約 3px，內容正常），標準圖沒重建。搜尋頁 SAMPLE 對比不足照舊。**沒測：** 真 Safari、真手機、登入後的畫面。
- 之後加新的導覽入口要用 `navigation-state.js` 的 `busy()` 判斷，不要直接看 `restoring`。

**剛上線（2026-12-25 21:00，PR #293，main 82fbdae）：robots.txt 請 `meta-webindexer` 不要讀單張卡片頁。** Worker `dfb337e8-2e05-4822-8e1d-79a2d128dff6`，退回用 `npx wrangler rollback 57bf614c-be2d-48e1-8d91-7bfd2125e57b`。只是請求，沒有擋；12-26 20:10 量完整一天看它有沒有照做，不照做再問站長。上線前次數與比對方法在 `docs/TRAFFIC_PLAN.md`「請 Meta 爬蟲不要讀卡片頁」。

## 缺圖讀屏名稱與卡片頁寬度（PR #322）、手機版與字型（PR #318）（2026-12-28，從 AGENT_BATON 搬出）
**剛上線（2026-12-28 07:54，PR #322＝#317＋#321，main 87354f55）：缺圖按鈕的讀屏名稱、卡片頁「版本與資料來源」不再撐寬。** Worker `63acc7f2-e1ea-4346-a38d-1997e3865465`。**退回用** `npx wrangler rollback 3e97aeff-5abd-419b-92f2-0e2b546c7276`，沒有 migration，KV 不用清。只退一批：#321 `git revert -m 1 b3f966f1`、#317 `git revert -m 1 612d3a3d`，過 CI 再部署。
- 正式站：版本多的遊戲王卡在 320、390、1440 寬，面板內容原本多出 79～289px，現在是 0。寶可夢亞洲官網卡圖還在回 503，首頁封面按鈕的讀屏名稱已包含「圖片待補」。

**剛上線（2026-12-28 07:06，PR #318＝#310＋#311＋F4＋F1，main 1ca568ba）：矮手機的空收藏按鈕、窄手機版本下拉、藏起來的星圖不下載、搜尋網址不先閃首頁、中文字型等第一屏的圖到了再換。** Worker `3e97aeff-5abd-419b-92f2-0e2b546c7276`。連這批也要退，用 `npx wrangler rollback 915626e3-8e53-4555-9f26-d4d2a51cf2e6`。
- 只退字型：`git revert 8a94617 3da4a78`。**搜尋網址那部分不能單獨先退**，會在 `index.html` 衝突，要先退字型。其他：F1 `965fad99`、F4 `eb49f036`、#311 `1420e50b`、#310 `6358c07d`，都用 `git revert -m 1`。
- 電腦忙碌時，本機冒煙的「最近瀏覽」可能逾時，更早的 main 也會：分頁不到 1 秒就建好，之後整頁停住 11～15 秒，原因還沒查到。重跑那一段；連續失敗才往下查。
- 兩批各跑完整站檢查 137 項（分段補跑）。剩下兩項都是之前就有的：行情頁 768 寬和標準圖差約 8.6%（當天排行卡名較長）；寶可夢官網卡圖 503 時，搜尋頁空白卡圖上的 SAMPLE 對比不足。**沒測：** 真手機、真 Safari、真的讀屏軟體、登入後的畫面。

## 收藏頁選單與日版卡名（PR #300＋#301）、三種裝置實測修正（PR #285）（2026-12-25，從 AGENT_BATON 搬出）
**剛上線（2026-12-25 23:53，PR #300＋#301，main b21e9ab）：收藏頁「管理」選單不再被切掉、日版遊戲王稀有度高低、讀屏名稱。** Worker `c912f1cf-b1b0-49a4-94bb-1a3f796ede4f`。**退回用** `npx wrangler rollback af61e076-6b57-4a73-a8b6-5fc588229565`，沒有 migration、沒有改資料，KV 不用清。
- 開著卡片側板時，「管理」選單改從按鈕左緣展開（`setManageMenu`、`.coll-menu.from-left`）。日版稀有度代碼照 `rarity-rankings.json` 的 `rankAs` 排，只影響排序。
- 首頁大獎的卡圖連結不進讀屏與 Tab，只留卡名（異圖標記補進卡名）；品牌、語言選單、跳至價格、封面兩顆鈕的讀屏名稱都包含畫面文字，五種語言一致。
- 正式站驗收（未登入，Chromium、WebKit、Firefox，寬 390／1440，側板另加 1280）：上面各項、Esc 順序、滑鼠與觸控開卡、鍵盤開卡都通過；遊戲王美版 LOB、GLVI、RA01 四種排序和上一版一樣（LOB 比前 96 張）；日版 RA01、BLAR 用 API 驗，順序正確。整站檢查 `site-check` 137 個畫面與操作：程式錯誤、CSP、溢出、破圖、無障礙都沒有問題。 **沒測：** 真手機、真 Safari、真的讀屏軟體、登入後的畫面。
- 還沒處理：遊戲王系列都標成美版，頁面看不到日版卡牆，要不要開放由站長決定（日版只存每種卡圖最早一次收錄，再版要先補抓）。
- `docs/BRAND_VISUAL.md` 新增第 10、11 節：間距圓角、各寬度怎麼排，只記現況與不一致的地方。
- 上一批（PR #295＋#297，22:44）的紀錄已搬到 `docs/BATON_HISTORY.md`。

**剛上線（2026-12-25 18:51，PR #285，main b79fbb1）：手機、平板、電腦實測修正。** Worker `57bf614c-be2d-48e1-8d91-7bfd2125e57b`，內含 #288 的程式。**退回用** `npx wrangler rollback c528a1bd-e6b3-4cae-8beb-f9521ee9e750`（18:07 部署，只退掉這次的前端），沒有 migration，KV 不用清。樣式集中在 `look-archive.css` 最後一段與 `look-v2.css` 的兩欄媒體查詢，測試是 `test/device-sweep.test.mjs`。正式站用未登入的 Chromium、WebKit、Firefox 模擬手機、平板、電腦寬度，13 項都通過。**沒測：** 真手機、真平板、真 Safari、登入後的畫面，請用真手機看卡片頁和橫向。已知小問題：320×568 這種很矮的手機，價格略低於第一屏；WebKit 卡圖外框比 Chromium 高 18px（改版前就有）。

## #320 上線後退回（2026-12-28，已由 PR #326 修好並上線）
**已退回（2026-12-28 08:51，PR #320，main 271ae2f2）：目錄慢或失敗時畫面不跳、選擇不被蓋掉。** 08:28 上線 `75cb1c0a-d207-4b31-a20a-2ba7cf3cda14`，08:51 退回 `63acc7f2-e1ea-4346-a38d-1997e3865465`。程式還在 main，**直接部署會把問題帶回正式站**：先修好，或先 `git revert -m 1 271ae2f2`。
- 原因：1440 寬、目錄延遲 6 秒時，在全部卡片搜尋再按一次上一頁，測試用的 WebKit 分頁會崩潰（同條件新版 5／5、舊版 0／5；舊版這時搜尋會被蓋掉，走的路不同）。真 Safari 沒測。
- 觸發的是 `catalog-layout.css` 的 `#main:has(#cards:empty,#cards>.sk-card) :is(.feature-tour,.brand-footer){display:none}`：只拿掉它就 4／4 正常。修的時候改用別的方式藏頁尾，再重驗位移和這個情境。
- 其他檢查（503 提示與重試、換遊戲、分享、收藏、捲動）都過。目錄慢時，前 8～10 秒卡牆是空白、不是骨架，舊版也一樣。
- 之後加新的導覽入口要用 `navigation-state.js` 的 `busy()` 判斷，不要直接看 `restoring`。

## 速度第二輪、假的大漲大跌、名稱帶標點的搜尋（2026-12-24，從 AGENT_BATON 搬出）
**速度第二輪（PR #261，2026-12-24 已上線）：** 邊緣快取過期先回舊的再背景更新、卡牆第一頁與最熱卡先讀 KV（價格仍即時查）、走勢圖同時查。最久會舊多久與還原在 ADR 0072，數字在 `docs/evidence/speed-20261224/`。migration `20261224030000_browse_page_late_rows.sql` 已套用在主庫（前後 10 組參數輸出相同），第二庫的同名函式還沒改。正式站實測：快取滿 32 分鐘仍約 30 ms 先回舊的，5 秒後已是新的；但高雄（KHH）與台北（TPE）機房的快取各自獨立，同一條網路會換機房，換過去就要重查（有 KV 的頁面約 0.4 秒，沒有的 0.3～3.7 秒）。首頁首次載入（手機、一般 4G、CPU 降 4 倍，各 3 次中位）：最大內容 9.2 → 3.1 秒、版面跳動 0.286 → 0.003、開始有畫面 1.08 → 1.10 秒（沒變）。走勢圖沒有快取時仍要 1.2～2.4 秒，沒有變快。大量匯入卡片後跑 `node scripts/clear-browse-cache.mjs --delete`，第一頁才會馬上有新卡。

**剛上線：假的大漲大跌修正（PR #267，2026-12-24）：** 走勢中間有單筆 3 倍以上的跳動時，頭條與走勢面板改寫「價格紀錄有異常，暫不顯示漲跌」；走勢不再畫 12-22 前抄自別的版本的反閃價，漲跌榜也不收跨過 12-22 的反閃版。正式站實測噴火龍 base1-4（1440 與 375）不再寫 541%，正常的卡照常顯示百分比。舊快取：走勢最久留 12 小時；漲跌榜約 9 小時，部署當下線上清單仍有 bw6-90、bw11-48、bw11-36，用新程式對正式資料試算已沒有。**還沒修：** 手機要捲到走勢附近才載入走勢，在那之前頭條用伺服器的近 7 天漲跌（`changePct`），base1-4 會先寫 ↑110.1%（€177.36 → €372.57，紀錄上是對的），捲下去才換成異常說明；部署前就是這樣。

**剛上線：搜尋名稱帶標點與英文卡號（2026-12-24，PR #280，main dccab54，Worker ffe050e5）：** 用全名（含逗號、句點、括號、雙引號）和黑白雙翼英文卡號（`AOT/S35-E101`、`S35-E101`）都找得到卡，搜尋邊緣快取鍵換用 `search-v2`，沒有 migration。正式站實測 18 組查詢全部正常（Warring Front Lines, Eren 0→1、全形逗號 0→1、AOT/S35-E101 0→1、Mr. Mime 0→56、C.C. 197→21、Tony Tony.Chopper 1→31、Farfetch’d 6→33、皮卡丘 667 等既有查詢無變差），首頁／卡牆／卡片頁／收藏冊皆正常。還沒做：遊戲王日文卡號（例如 `IGAS-JP000`，約 1.4 萬個）只在版本表，仍搜不到；約 30 個名稱裡的 Us、SP 等字會被當成版本或稀有度拆掉；七龍珠有 32 個英文名帶 `&#039;`。

## 資料庫效率第二批（2026-12-25，PR #288，從 AGENT_BATON 搬出）
**剛上線（2026-12-25 18:07，PR #288，main f6483c4）：資料庫效率第二批，回傳內容不變。** Worker `c528a1bd-e6b3-4cae-8beb-f9521ee9e750`（18:51 被含 #285 的 57bf614c 蓋過，程式都還在）；主庫與第二庫的 migration 都已套用。實測、比對與沒量到的部分在 `docs/evidence/db-efficiency-2-20261225/README.md`「上線後實測」。**沒到 1/4**；剩下最大的是 Meta 爬蟲開卡片頁，要不要擋由站長決定，沒有動。
- 退資料庫（避開每小時 :25、:38～:43，不必退 Worker）：主庫 `node scripts/run-sql.mjs supabase/rollback/20261225190000_db_efficiency_2.down.sql`；第二庫 `node scripts/run-sql.mjs supabase/rollback/20261225200000_ip2_db_efficiency.down.sql --db ip2`。退程式：`npx wrangler rollback be2754b7-db98-45f7-b810-cb2e2a6c276b`，會連 #285 一起拿掉。
- `price_reference_mat` 現在是一般表，手動重整一律用 `select public.price_reference_refresh()`。每天台灣 08:40 整份重算；漏算紀錄看 `price_reference_state` 的 `drift_rows`、`drift_at`，空的就是沒發生。**第一次每日重算是 12-26 08:40，還沒發生，要看一次有沒有成功。**

## 整站美術第二批與遊戲王編號排序（2026-12-25，PR #295＋#297，從 AGENT_BATON 搬出）
**剛上線（2026-12-25 22:44，PR #295＋#297，main d765b57）：整站美術第二批（站長選的三題）＋遊戲王單一系列照印製卡號排。** Worker `af61e076-6b57-4a73-a8b6-5fc588229565`。**退回用** `npx wrangler rollback bd1dd45c-6387-413a-a128-f4f07da82883`，沒有 migration、沒有改資料，KV 不用清。測試 `test/uiux-batch-2.test.mjs`、`test/yugioh-series-order.test.mjs`。
- 手機系列頁、收藏頁：篩選一排可左右滑（`#cardToolRow.slide-row`、`slideHints()`）；首頁本彈大獎改寶箱鈕，記下目前分頁的版本與系列；行情頁日本行情排最前，讀不到時歐美參考價照常。首頁參考價連結到 `#trendsSection`，內容晚到由 `keepAligned()` 重新對齊。
- 遊戲王單一系列的編號、稀有度排序用卡牆顯示的印刷（`seriesWallPrinting()`，快取鍵多 `order=`）；首頁目次無圖格深灰；代理卡圖失敗改說「圖片暫時讀不到，請重新整理」。
- 正式站驗收（未登入，Chromium、WebKit、Firefox，寬 390／1440，淺色全看、深色抽查）：篩選列、寶箱、行情、Esc 順序、遊戲王 LOB／GLVI 升降冪與載入更多、寶可夢 M7、無圖格、圖片失敗說法、主要頁面都通過；RA01 日版頁面上看不到，改用 API 驗，順序正確。**沒測：** 真手機、真 Safari、登入後的畫面。
- 驗收時看到、上一版就有、沒有修：遊戲王系列都標成美版，網址帶 `region=JP` 會被換成美版，頁面看不到日版卡牆；要不要開放由站長決定。

## 整站美術第一批（2026-12-25，PR #292，從 AGENT_BATON 搬出）
**剛上線（2026-12-25 21:15，PR #292，main 583e46d）：整站美術第一批，10 項明確問題。** Worker `bd1dd45c-6387-413a-a128-f4f07da82883`。**退回用** `npx wrangler rollback dfb337e8-2e05-4822-8e1d-79a2d128dff6`，沒有 migration、沒有改資料，KV 不用清。樣式在 `look-archive.css` 最後一段，測試 `test/uiux-batch-1.test.mjs`。
- 預設排序：寶可夢、遊戲王「全部卡片」改最新發布；單一系列依編號；沒鎖系列的搜尋照伺服器相關度（新選項「最相關」）。使用者選過或網址有 `sort` 才算選過（`cardFilters.sortChosen`），預設不寫進網址。其他遊戲的卡沒有發售日，維持依編號。`release-desc` 第一頁加進 KV 與 `scripts/warm-cache.mjs` 預熱。
- 遊戲王卡牆：`wallPrinting()` 挑目前系列、版本或搜尋命中的印製卡號與稀有度。已知限制：伺服器的稀有度篩選與排序仍用卡片層的稀有度；收藏冊仍顯示收藏當時存的 8 位密碼。
- 審查必修已修：遊戲王卡牆、點開、收藏、懸停、上一張／下一張、分享與重新整理都是同一個印刷（網址多一個 `printing=` 印刷 ID，canonical 不含它）。同系列、同稀有度有多個印刷時（例如 LOB-014、LOB-E010），舊收藏分不出是哪一個，打開會請使用者選版本。
- 沒做（等站長看對照圖）：A 品／PSA10 單欄、深色 Logo 底磚、首頁大標、字型、關於頁、本彈大獎按鈕、手機控制列、行情切換。
- 正式站驗收（未登入，Chromium、WebKit、Firefox，寬 390／768／1440，深淺色抽查）：10 項、遊戲王三張卡的版本一致、載入更多、主要頁面都通過。**沒測：** 真手機、真 Safari、登入後的畫面。
- 耗時：直接查資料庫的中位數，部署前編號 374、最新發布 219 ms；部署後兩輪 662／411、240／229 ms，最新發布沒有比較慢。最慢一次仍要 4.1 秒，所以第一頁靠 KV 與預熱。遊戲王「最新發布」第一頁回應 507 KB（編號 214 KB，壓縮前）。
- 上線時發現的兩個小問題，已在分支 `cook1e0728/yugioh-series-order` 修好並開 PR，**還沒合併、沒部署**：①遊戲王單一系列的編號、稀有度排序改照卡牆顯示的印刷（只改 JS，沒有 migration）。②首頁目次無圖格改回深灰。只回報沒改：「全部卡片」的稀有度排序在 SQL，仍用整張卡的稀有度；日版代碼 N／R／SR 不在稀有度排名表，高低順序不對。
- 第二批 PR #295 以 `cook1e0728/uiux-fix-1` 為基底，那個分支先別刪；合併前要改以 main 為基底並解掉 squash 造成的衝突。

## 社群進站三個漏洞與資料庫成長（2026-12-23，PR #246，從 AGENT_BATON 搬出）

- **圖片**：官方卡圖是原檔，瀏覽器內建 lazy 會提早 1,250～2,500px 下載。大圖一律寫 `data-src`，插入頁面後呼叫 `window.loadWhenNear(容器)`（`ui-actions.js`）；漏呼叫圖就不會出現。正式站手機首次載入：卡片頁 11.7 → 4.0 MB，首頁 8.8 → 3.5 MB。剩下最大的是 Google 字型（1.3～1.7 MB）。
- **App 內建瀏覽器**：`inAppBrowser()`（`ui-enhancements.js`）認 Instagram、Threads、Facebook、LINE 和 Android 內嵌網頁。同步對話框不放 Google 登入鈕，改放說明並展開同步碼；第 1 次收藏就提醒。只用模擬的瀏覽器識別字測過，還沒用真手機從 App 點進來試。
- **來源統計**：`page_stats_daily.counts` 多了 `from-instagram`、`from-threads`、`from-facebook`（migration 20261223200000 已套用），和頁面種類重疊，不要加進總數。新增來源要同時改 `SOURCES` 和 `page_stats_add` 的鍵清單。12-23 的三個來源各有 1 次是上線測試。
- 查成效：`select day, counts from page_stats_daily order by day desc limit 14`。
- **資料庫 356 → 407 MB 的原因**（12-20 到 12-23；沒有當時的分表紀錄，以下是用現在的大小回推）：
  - 約 21～24 MB 是真的新資料：日版老卡 5,105 張連索引約 13～16 MB、價格快照約 5 MB、`price_reference_mat` 3.5 MB。
  - 其餘約 27～30 MB 是重建留下的空位：寶可夢排序鍵三天內整份重建 4 次。`browse_card_keys_mat` 佔 45.8 MB，實際只需要約 21 MB；`price_snapshots` 也有約 10 MB 空位。
  - 不會照這個速度一直長：空位會被下次重建重複使用。會再往上推的是大量匯入。
  - 站長已同意收回：pg_cron 排在台灣 12-24 04:00 對這兩張表做 `VACUUM FULL`（不刪資料，預估 407 → 375 MB；執行時卡牆會停幾十秒），04:10 一般 vacuum，04:35 自動取消這三個排程。之後要核對：`cron.job` 只剩 id 1 和 5、`cron.job_run_details` 成功、主庫大小。11-30 做過一次。

## 日版老卡補卡、依價格排序加速（2026-12-23，從 AGENT_BATON 搬出）
**日版老卡大量補卡（2026-12-23）：** 121 個系列、5,105 張寫進主庫（neo、VS、web、e、ADV、PCG 全世代，DP～SM 特典，牌組、販賣機卡、活動特典），含站長要的 `004/PLAY`、`005/PLAY`。計畫檔 `docs/evidence/curated/pokemon-jp-old-20261223/plan.json`，匯入 `scripts/import-pokemon-jp-tcgplayer.mjs`（可重跑，只新增）；沒印卡號的卡 id 用 `-tp商品編號` 結尾（`-p數字` 是異圖專用，別混用）；範圍、來源、沒收的項目在 `docs/research/pokemon-old-era-coverage.md` 第 5 章。照 ADR 0062 不和英文版合併。migration 20261223020000 已套用；TCGCSV 價格每天 02:50 用商品編號對價（跑在 GitHub Actions，合併即生效，不用部署 Worker）。沒圖 438 張、1,213 張沒有中文名，不自行翻譯。資料庫 392 → 401 MB，警戒線 430 MB。

**依價格排序加速（2026-12-23）：** migration 20261223120000。`browse_cards_priced` 改讀 materialized view `price_reference_mat`（約 3.5 MB），pg_cron `price-reference-refresh` 每小時 :40 重整。只影響排序順序，最多晚一小時；卡片上的價格仍是即時查。改 `price_reference_best` 的規則後，下一次 :40 會自己整份重算。

## 整站完整度盤點（2026-12-19，見 `docs/AUDIT_20261219.md`）
- 7 款遊戲卡表、詳細頁、搜尋、收藏、語言、法務頁實測正常；手機 375 無溢出。
- 2026-12-20 已修並上線（PR #185、#186，wrangler 57f9a9ce）：航海王卡圖 R2 快取＋補抓、漲跌榜排除跳動、搜尋「魯夫」排序、字典 immutable、煙霧測試加 UA。結果與刻意不修清單見文件「修正結果」。
- 2026-12-20 台版寶可夢新彈改為每週自動偵測（`.github/workflows/tw-new-series.yml`＋`scripts/sync-pokemon-tw-new-series.mjs`），M7 波導探求者已匯入 78 張；排程沒有 SUPABASE_ACCESS_TOKEN 時只開 issue，要本機 `--import`。
- 2026-12-21 價格可信度第一步（ADR 0066）：Cardmarket trend／avg7／avg30 差 >1.5 倍標「成交少，僅供參考」、>2.5 倍不顯示也不進快照；跨版本價格明寫「不是台版價格」；最低掛牌價加註卡況；美版紀錄卡號修正。已上線（PR #197–#199，wrangler 587df3cc）：主平台不可信時頭條改用其他可信平台，其他平台那行也不列不可信價。下一步：每日異常清單、匯率表恢復寫入、每週抽查帳本。
- 價格可信度第二、三步已上線（PR #201，9b0c1e6）：每日 price-health 工作寫匯率、列異常到 Actions 摘要；週一抽查 20 張，帳本 docs/price-audit/。Cardmarket reverse 改讀 -holo。2026-12-22 的 Cardmarket 半邊抽查待使用者過 Cloudflare 後補。
- 價格規則與 agy 重審（PR #206，d46dfe4，Worker 4bbcf60d）：修版本表不可信價、頭條比對版本、跌破門檻看 16 天、抽查 reverse 規則。新增 docs/COMMON_PITFALLS.md（開工前讀）、亞洲價格方案 docs/research/price-sources/asia-20261222.md（建議接 TCGCSV 日版，待站長決定）。Cardmarket 抽查改用官方公開價格檔（PR #205）。
- 日版價格改接 TCGCSV（PR #208，4e79c9e，Worker 244b1616）：每天 02:50 跑 tcgcsv-pricing，第一次寫入 3,642 張（1,462 張新增）；前綴 tcgcsv- 跟 tcgapi- 分開，tcgapi 不再排程。遊々亭、SNKRDUNK 沒有合法免授權管道；樂天 API 已寫好，待站長註冊 RAKUTEN_APPLICATION_ID（見 asia-20261222.md）。
- 2026-12-22 TCGCSV 補齊 101 個系列：對照表 `GROUP_OVERRIDES`（providers/tcgcsv-pricing.mjs），加鏡閃版排除、卡名檢查、初代用卡名配；修正 SVAW 配到別副牌組的錯價。參考價先取無限版再取初版（migration 20261222180000）。
- 樂天 API 暫停：官方後台 2026-11-09 起停用，不能建應用程式，下次公告在 2027-01-06 前；站長已有樂天會員。程式的樂天端點也過期，細節與重開後順序見 `docs/research/price-sources/asia-20261222.md`「樂天暫時接不了」一節。
- 2026-12-22 卡片頁「去哪查行情」加悠悠亭搜尋連結（寶可夢、航海王、遊戲王、WS、UA）；只在瀏覽器組網址，不抓資料。
- 2026-12-20 美版寶可夢卡補日文名 16,975 張（`scripts/fill-pokemon-en-ja-names.mjs`），新美版彈同步後也要手動跑。
- 2026-12-20 台版寶可夢卡補日英名 13,972 張（`scripts/fill-pokemon-tw-ja-en-names.mjs`）；**新台版彈同步後要手動再跑一次**。
- 2026-12-20 第三輪（PR #189，wrangler bce0eafe）：站長手機回報 7 項全修（卡名跟語系、放大圖進詳細頁、文字被切、卡列卡住捲動）；Cloudflare Workers 免費方案 18%、KV／R2 用量極低、計費 $0。見 `docs/AUDIT_20261219.md`「第三輪」。
- 2026-12-20 第二輪（PR #187、#188，wrangler 21dcea7e）：七龍珠同步修復並重跑成功、漲跌榜只用 5 天內價格、`tcg_cards(created_at)` 索引（3295→7ms）、爬蟲統計少寫、健康頁重算認領、手機詳細頁 × 不被擠出、返回鍵關放大圖。結果與 agy 18 條核對見 `docs/AUDIT_20261219.md`「第二輪」。主庫 356MB／500MB（免費方案上限）。
- 2026-12-20 已替 `CF_API_TOKEN`（Cloudflare 上名為 cardseek-kv-snapshots）加 Workers R2 Storage: Edit；手動跑 `card-image-fill.yml` 補抓成功 1／失敗 0，OP18-001_p1 正式站 200。首頁漲跌榜已是 +183%／+172%／+132%。

## 視覺定版與共用規格（2026-12-18，分支 `theme-archive-demo`）
- 首頁定版 W26（青海波背景、次要字 `#524C42`）；手機修正版 W27。兩者都是本機預覽（`docs/design-previews/20261216/v10-w26`、`v10-w27`，未進版控），還沒套進網站程式。
- 網站與社群共用規格：`docs/BRAND_VISUAL.md`。mina 復古純喫茶風格退場，PR #181 不合併（是否關閉待站長決定）。
- 社群機器人（`C:\Users\99wye\Documents\cardseek-social-bot`）的 mina 樣式集中在 `src/html_renderer.py`；吉祥物用的 `assets/mascot_avatar.jpg` 不在 BRAND_RABBIT.md 清單，改版時要換。bot 正在跑，改模板前先停守護腳本。
- 2026-12-19：站長確認 W27 手機版與 W28 手機互動（實機用 Tailscale HTTPS 試過，手感可以）。W28 在 `docs/design-previews/20261216/v10-w28/`（本機、未進版控）：熱門卡片跟手左右滑、放大層左右滑換卡＋下拉關閉＋陀螺儀傾斜（iOS 點按鈕取權限，不能用時自動擺動）、橫列 overscroll contain、觸控按壓回饋、Android 輕震。改動集中在 `shop-motion.js`、`w28.css`、`index.html` 的 `w27-mobile` 樣式區塊。
- 2026-12-19 已搬進網站（後來隨 PR #183 上線）：
  - A（2e01eaa）`look-archive.css` 改 BRAND_VISUAL v1：墨／米白／芥末黃、青海波底、膠囊按鈕、去背煤炭（guide/point.png）、手機遊戲格兩欄＋寶可夢滿欄。W27 中雜誌封面跨頁、SELL/BUY/SOLD 價格說明、漲跌榜分段切換在正式站沒有對應區塊，沒搬。
  - B：放大層左右滑換卡（N / M 計數、←→、上下張鈕）、下拉關閉、陀螺儀／無感測器自動擺動（共用 look-effects.js）、橫列 overscroll contain＋snap、觸控按壓回饋、收藏輕震、`#moreTools` 與手機 `#sideNav` 下拉關閉。新測試 `test/mobile-w28-interactions.test.mjs`；測試 1542 全過。手勢只認觸控，滑鼠用按鈕。
  - 未驗：真手機實測（陀螺儀、iOS 權限、篩選抽屜下拉）；本機資料少，放大層換卡是用程式塞假清單測的。
- 注意：上面 A、B 只「換皮」（配色、底紋、按鈕、手勢），首頁版面還是舊的，跟 W28 不一樣。原因是 12-18 的交接沒寫清楚範圍。完整範圍見下一節。
- 2026-12-19 首頁已照 W28 重做（C 包，agy neon-high）：頂欄四格＋我的收藏冊數字、首屏大標＋搜尋＋7 大 TCG、熱門卡片封面跨頁（/api/hot-cards，全遊戲混合）、漲跌榜（/api/price-movers）、收藏冊小卡、本彈大獎（膠囊切換）、SELL／BUY／SOLD 說明、深墨頁尾、手機四格底部導覽。用 `design-preview`（4300，代理正式站 API）在 1440／375 看過；測試 1545 全過。Claude 驗收補了一條：手機首頁大標被 look-clean.css 藏掉，已在 look-archive.css 尾端顯示回來。
- 已定（照建議）：熱門卡片不分遊戲、加遊戲標籤；漲跌榜不分遊戲、不做 PSA10（API 沒有）；搜尋提示不寫繪師（搜尋不支援）。
- 2026-12-19 已上線：PR #183 squash 94cf5d0，Worker 47d0201f。正式站 1440／375 實看正常、無橫捲。CI 冒煙檢查（scripts/beta-browser-smoke.mjs）跟著改：焦點框統一墨色外框（深底區塊芥末黃）、工具列第一列版本／稀有度／排序、手機搜尋框常駐頂欄、主導覽四顆。純前端，沒跑 KV 快照。
- 社群機器人（2026-12-19，資料夾沒有 git，改前原檔在 `backup_20261219/` 與 `src/html_renderer.mina-20261219.py.bak`）：
  - 4 種模板改 BRAND_VISUAL（米白青海波、墨膠囊標籤、芥末黃螢光筆、紅 ▲綠 ▼、右下煤炭落款 `assets/coal_idle.png`）；字型改本機（系統 Noto Sans TC＋`assets/fonts/Oswald-VF.ttf`，OFL）。樣張在 `output/brand_v1_samples/`。
  - agy（gemini-4-hydrogen-medium）唯讀審流程，7 條全核對成立，已修：Threads 沒公開圖網址就擋下不發純文字；漲幅榜統一前 3 名；出圖失敗直接報錯、不退回舊星空 Pillow 圖；寫手（含 Claude CLI）改看預覽海報；錯過時段超過 2 小時改排下一個黃金時段；`!compare` 自動挑沒用過的題材。
  - 尚未發過任何貼文。R2 圖床已設好（另一個 session 做的：bucket `cardseek-social`、r2.dev 公開網址、30 天自動刪除、帳單 1 美元通知）。上傳檔名改成 `social/<日期>/<16 碼亂碼>-檔名`；上限每篇 10 張、每天 50 張（計數在 `storage/r2_daily_uploads.json`），超過就擋下，由發文流程貼到 Discord 紀錄頻道。實測上傳→公開 GET 200→刪除 OK，bot 已重啟。
  - 12-15 的 3 篇舊稿（mina 風格）還在待審，建議在 Discord 捨棄；週日 21:00 會自動備新稿（卡圖物語＋漲幅榜）。
  - 注意：漲幅榜前幾名常是低價老卡暴漲（例 +907%），像資料異常，核准前要看。
- （已由下一節取代）社群首發暫停（站長 12-19）：先討論圖文形式（背景、輪播圖文、穿插短片）與文案規範，定案後才做首發。原定驗收：選一篇卡圖物語「立即發」做首發驗收（FB 留言、IG 輪播＋限動、Threads 多圖＋回覆）。新欄目候選：版本二選一投票、14 天跌幅撿漏榜。

## 首頁第二輪修正（2026-12-19 站長看正式站後定案；已上線：PR #184 squash 為 cdb9855，2026-12-19 wrangler deploy 版本 1ca6ad85，正式站 1440／375 已核對）

- 已做（commit dc0440c）：頂欄雙圖示（look-showcase 舊 ::before 關掉）、≥1280 導覽置中、浮動列捲過半個螢幕就出現；首頁收藏鈕全改「＋ 加入收藏／✓ 已收藏」文字鈕；本彈大獎卡圖偏右（.trend-card 的 flex:0 0 190px）修好；遊戲格等大、角標「最熱門」；依作品找改 14 張作品圖卡橫列（封面清單在 series-band.js FRANCHISE_COVERS，UA 圖走 displayImageUrl 代理）；價格說明改一行 details。npm test 1545 全過、check 過、i18n 1368 鍵。版本選單仍放在作品列下方一行小工具。
- 交付：先本機 `design-preview`（4300，代理正式站 API）預覽，附 1440／375 截圖給站長確認後才上線。開新分支，不要接在 main 直接改。
- 直接修的 bug：
  1. 桌機頂欄每個功能出現兩個圖示（例「🔍⌂ 首頁」「⊞🕮 圖鑑」「🔍⤴ 行情」「📦🕮 收藏冊」），新舊兩套圖示疊在一起，只留一套。
  2. 本彈大獎卡列：寶箱收藏鈕跑出膠囊外、卡圖相對白底框往右偏（非設計），修正對齊。
- 站長選定的方向：
  1. 收藏鈕：所有卡（熱門封面跨頁、本彈大獎、各卡列）改成卡圖下方整條「＋ 加入收藏」膠囊文字鈕，收過顯示「✓ 已收藏」；封面跨頁放在「看卡片詳情」旁並排。不要再用右下角像素寶箱小圖示。
  2. 桌機頂欄：導覽（首頁／圖鑑／行情／收藏冊）置中。保留桌機浮動快捷列，但捲過約半個螢幕就升起（現在要捲到收藏冊區才出現，太慢）。
  3. 7 大 TCG 遊戲格：每個遊戲等大格（桌機一列 4 格、兩列），「人氣最高」改成角落小標「本週最熱」，不再讓寶可夢佔兩格；新 IP 加入就是多一格，不留白。
  4. 依作品找：拿掉摺疊框，改成可左右滑的作品圖卡橫列，每張用該作品一張代表卡圖當封面＋作品名（點了等同現在的作品膠囊）。原本同一列的「版本」選單和「重看導覽」移到別處（版本選單可放進作品列標題旁或圖鑑頁）。
  5. 價格說明 SELL／BUY／SOLD：縮成一行三個標籤「SELL 店家售價・BUY 收購價・SOLD 成交價」，點 ⓘ 才展開完整說明；放在漲跌榜下方。拿掉大標題「03 價格說明」整塊。
- 注意：CI 冒煙檢查（scripts/beta-browser-smoke.mjs）會檢查首頁結構、焦點框對比與 44px 按鈕，改版後要一起更新；本機沒有 playwright，要靠 CI。

## 首頁搬站範圍（2026-12-19 補，照 W28 重做首頁版面）
- 參考：只看 `docs/design-previews/20261216/v10-w28/`（已含 W26、W27）。這個資料夾被 `.git/info/exclude` 排除、沒進版控，只在桌機上，不要刪；交給 agy 雲端環境時要另外附截圖。
- 範圍：只有首頁（`?view=landing`）和全站頂欄、底部導覽。遊戲頁、卡片詳細頁、行情頁維持 A 的換皮，不重排。
- 照 W28 由上到下，每區接的真資料：
  1. 頂欄：品牌＋首頁／圖鑑／行情／收藏冊＋「我的收藏冊（數字）」。數字來自 `collection-store.js`。正式站的語言選單、帳號鈕要保留。手機頂欄不放第二個搜尋框，只放搜尋圖示。
  2. 首屏：大標「找卡、比價、收藏一次搞定」、搜尋框＋提示一行、熱搜 3～4 個（沿用正式站熱門搜尋）、煤炭（去背）、右邊 7 大 TCG 官方 logo 格，寶可夢標「人氣最高」。W28 的搜尋提示寫「可搜繪師」，要先確認 `/api/search` 支援繪師，不支援就不寫。
  3. 熱門卡片封面跨頁（No.01 大卡＋12 張目次，左右滑換卡）：資料用 `/api/hot-cards`（近 7 天最多人開的卡），價格用該卡參考價。不滿 12 張就有幾張放幾張；0 張時整區改成「本彈大獎」的卡，不放假卡。
  4. 漲跌榜：`/api/price-movers`（up／down），手機只列前 3 名，紅綠＋▲▼。「裸卡／PSA10」切換要先確認 price-movers 有鑑定價，沒有就不做這個切換。
  5. 我的收藏冊小卡：`collection-store.js` 的張數與最近收藏的卡圖。
  6. 本彈大獎：`/api/pack-prizes`，遊戲膠囊切換＋橫向卡列（沿用 home-rails.js 的資料與說明文字）。
  7. 價格說明三張橫卡 SELL／BUY／SOLD：固定文案，對應 `/api/shop-listings`（店家售價）、`/api/buyback-prices`（收購價）、`/api/ebay-listings`（成交價），寫法照 BRAND_VISUAL 第 6 節。
  8. 頁尾＋手機四格底部導覽（首頁／圖鑑／行情／收藏冊，收藏冊帶數字）＋桌機快捷列。
- W28 有、正式站不做的：「VOL.12／2026 DECEMBER／特集」跑馬燈和期號（是假資料）、金框浮水印裝飾。
- 正式站有、W28 沒有的，收進第二層（摺疊或首屏下方）不要刪：依作品找、版本選單、最新系列（`#homeLatest`）、快速使用說明、時事（`/api/market-events`）。
- 驗收：
  - 本機 API 沒設定（`/api/hot-cards` 回 `not-configured`），要用 launch.json 的 `worker-remote`（wrangler dev --remote）接真資料看。
  - 1440 與 375 寬各截一張，跟 W28 同寬截圖並排給站長看。
  - 每屏最多 3 個焦點、三色＋紅綠漲跌；`npm test`、`npm run check` 全過。
- 不確定、要站長決定的：熱門卡片要不要分遊戲（W28 只有寶可夢）；首頁漲跌榜只放寶可夢，還是可以切換遊戲。

## 遊戲王盒裝封面（2026-12-15，第二庫寫入）
- 來源：TCGCSV（tcgcsv.com，每天匯出一次 TCGplayer 目錄）。條款寫明不需申請許可，只要求自訂 User-Agent（`CardSeekCatalog/1.0`）、請求間隔 100ms 以上、只從後端抓。圖片來自 `product-images.tcgplayer.com`，來源政策 `tcgplayer` 是 risk-accepted，CSP 已允許。YGOPRODeck 這些系列沒有圖。
- 第二庫新增 11 筆商品：id `yugioh-tcgplayer-<商品編號>`，source `tcgplayer`，`metadata.imageBasis='TCGCSV'`。清單在 `docs/evidence/series-covers-20261215/yugioh-tcgplayer-covers.tsv`。寫入後遊戲王美版沒封面的系列從 85 降到 74，其餘幾乎都是特典卡、獎品卡。
- 找不到的：
  - TCGplayer 有系列但沒有盒裝商品：DT01、LDPP、TWED、UBP1、UE02。
  - TCGplayer 沒有這個系列：CT1、DPC5、DPK、GSE。
- 名稱裡的 HTML 實體已修：
  - PR #180（c18613f）讓 `providers/catalog-sync.mjs` 同步遊戲王時，系列名、系列比對 key、`local_set_code` 都用 `decodeHtml` 轉回一般符號。同步跑在 GitHub Actions，所以不用部署。
  - 現有資料已修：第二庫系列 1、商品 1、卡版本 111 筆；主庫 2 筆日版寶可夢商品名（`&amp;`、`&lt;`），商品 id 不變。

## 剩餘盒裝系列封面來源調查（2026-12-16）
- 主庫新增 1 筆 `pokemon-tcgplayer-647455`：25th ANNIVERSARY GOLDEN BOX，連到 `pokemon-official-ja-s8a-g`，來源 TCGCSV（Pokemon Japan 分類 85）。清單在 `docs/evidence/series-covers-20261215/pokemon-jp-tcgplayer-covers.tsv`。
- 黑白雙翼美版 BRO2022 只有 1 張卡（AOT/BRO2022-01），是特典卡系列，不是盒裝。
- 找不到來源：
  - 日版寶可夢 SC2、SN、HSPm/p/t：TCGplayer 有系列但沒有盒裝商品，日本官網清單也沒有。
  - 台版寶可夢 SN 特別版、MJ、SVI：台灣官網商品頁沒有，可能是活動或贈送牌組。
  - 排球少年 HVBP、HVBP2：官網商品清單沒有。
- 遊戲王 9 個：決定不用 Yugipedia（12-16 使用者同意，agy gemini-4-neon-medium 意見相同），維持「圖片待補」佔位圖。原因：效益低、會佔用粉絲百科頻寬、著作權風險沒有降低。調查紀錄：
  - 規則要求 User-Agent 附聯絡方式、每秒最多 1 次、結果快取 30 天。
  - 多數頁面主圖是特典卡，不是盒子；只有 DPK 確定有盒圖。
  - 圖片會直接從 `img.yugipedia.com` 載入，沒找到明文允許。

## 寶可夢剩餘系列封面連結（2026-12-15，主庫寫入）
- 已把資料庫裡現有的官網商品連到系列：50 筆商品、33 個系列（日 28、台 5），只更新 `series_id` 為 null 的列。清單在 `docs/evidence/series-covers-20261215/pokemon-remaining-links.tsv`。
- 寫入後寶可夢沒封面的系列：日 29/315、台 7/134、美 0。正式站 `/api/products` 有 6 小時 KV 快取，最慢 6 小時後才看得到。
- 未處理：
  - 共用一盒的牌組變體系列：PR #179（471d7a6，Worker c24ecab5）在 `series-band.js` 加 `SHARED_BOX` 對照表，21 個系列借用同一盒的封面，資料庫不動。以後有新的共用盒系列要手動加進表裡。
    - 還沒處理：はじめてセット ピカチュウver.（HSPm/p/t）。官網只有 DX 版的盒，不是同一個商品。
  - 官網找不到商品的系列：SC2、S8a-G、SN、MJ、SVI。
  - 宣傳卡系列（S-P、M-P、SM-P、SV-P）沒有盒裝商品。

## 其他遊戲官網商品封面（2026-12-15，PR #178 7e7c4c7，資料庫寫入）
- `scripts/collect-official-product-covers.mjs`（agy gemini-4-neon-medium 撰寫，Claude 審查後執行）：算出沒封面的系列 → 官網商品頁 → `docs/evidence/series-covers-20261215/official-covers-plan.{json,sql}`。不寫資料庫。
- 已寫入：主庫 27 筆（航海王起始牌組台／亞 16、黑白雙翼 11，id `*-cover-*`），第二庫 217 筆（UNION ARENA 日 121、台 48、亞 48），用 `buildCoverRows()` 產生，`node --env-file=.env.local` 寫第二庫，只新增。
- 未處理：遊戲王美版 85（yugioh-card.com 擋自動存取，未嘗試繞過）、排球少年 HVBP／HVBP2、UA 3 個無盒裝商品系列、黑白雙翼美版活動推廣。
- agy 權限 2026-12-15 永久加入 `command(node)`、`command(npm test)`（`~/.gemini/antigravity-cli/settings.json`，備份 `.bak-20261215`）。本次 agy 最後仍有一個指令被拒，原因未查明。

## 系列封面補連結（2026-12-15，只改資料庫）
- 全站 1,675 系列中 585 個沒封面（前端 `cover()` 只認 `tcg_products.series_id` 連到的 sealed-product 圖）。寶可夢 177 筆官方商品原本 `series_id` 為空，已依代號／名稱比對連上（只收補充包、牌組、BOX，排除周邊，多候選跳過）；清單與人工核對紀錄在 `docs/evidence/series-covers-20261215/`。
- 寶可夢剩：日版 57、台版 12（多候選或無對應商品）。其他遊戲沒有商品圖資料：UNION ARENA 220、遊戲王美版 85、航海王起始牌組 18、黑白雙翼 12、排球少年 3、七龍珠推廣卡 1。要另收各官網商品圖，未開始。
- `pokemon-jp-product-*`、`pokemon-tw-product-*` 不被每日 catalog-sync 覆寫；`/api/products` 邊緣快取約 1 小時後更新。

## 日版官網商品圖走 Cloudflare 縮圖（2026-12-15，PR #177 ebcbdfc，Worker ebd13ec8）
- 使用者已在 Cloudflare 後台開啟 Images → Transformations，Sources 只允許 `www.pokemon-card.com`。
- `series-band.js` 的 `thumb()`：www.pokemon-card.com 的商品圖改用 `/cdn-cgi/image/width=320,fit=scale-down,format=auto/<原網址>`；只用一種寬度，每月免費 5,000 種縮圖內。超過額度回 9422，`ui-actions.js` 的 retry-type 會先改載原圖。
- 正式站實測：日版 7 個大封面（SO 6.3MB 等）都變成 26–52KB。不帶瀏覽器 UA 的 curl 會被擋 403，屬正常。
- 其他來源先不加：卡圖數萬張會超額；要加時改 `thumb()` 的網域判斷並在後台 Sources 加來源。

## 台版封面大圖換官方小圖（2026-12-15，只改資料庫，無程式變更）
- 碟旋暴擊等台版封面是官網 4.5MB 的 PNG（480×480），手機載不完，看起來像沒封面。`tcg_products` 5 筆（pokemon-tw-product-5110/5065/5112/5371/5901）改成官網 WordPress 的 `-300x300.png`（65–96KB）。
- `/api/products` 是邊緣快取（max-age 1h＋SWR 24h），不經 KV 快照；過期後自動更新。
- 全站商品圖 2,398 張已量：263 張 >500KB，幾乎都是日版 pokemon-card.com（周邊為主，最大 39MB）。系列封面 321 個中，日版 7 個偏大（SO、SGG、SGI、S1a、SP2、S3、SM12a），官網沒有小圖。待使用者決定：是否開 Cloudflare 圖片縮圖（需後台開啟，免費額度條款未查證）。卡圖抽樣 125 張都在 100–300KB。

## 全站轉向檢查：卡圖放大、整組展示放大、ⓘ（2026-12-15，PR #176 38c5c56，Worker 791ebcd3）
- 卡圖放大檢視：`.card-zoom-viewport` 原本寬度跟著卡圖走（父層 place-items:center），改 justify/align-self:stretch，並以 ResizeObserver 重跑 img.onload 重新貼合。正式站直向開→橫向：卡圖 186×260，完整顯示。
- 整組展示放大：ResizeObserver(frame) 呼叫 apply 夾回平移範圍。ⓘ：resize 時重新往內推。
- 已有重算：系列軌道、側欄、價格圖、搜尋建議、導覽提示、版本切換（#175）。新增「量尺寸寫進樣式」的程式要記得加 ResizeObserver。

## 卡片詳細頁版本切換：轉向後底塊跑掉（2026-12-15，PR #175 93764f7，Worker d22e274d）
- 原因：`mountVersionThumb` 只在開卡時用 offsetLeft/offsetWidth 定位一次；橫向開卡（按鈕寬 64）轉回直向（116）後底塊不動。
- 修正：切換列加 ResizeObserver，尺寸變動就重新定位。正式站 844×390 開卡→390×844：按鈕與底塊皆 137/116。未在真機測。

## 繪師搜尋大量「圖片待補」（2026-12-15，PR #174 12ec769，Worker 69dc1df0）
- 全站抽查「清單沒圖、詳細頁有圖」：一般搜尋、系列卡表、相關卡片、熱門、漲跌榜、系列高稀有、開包獎共 1,748 張皆 0；只有繪師搜尋壞（12 位繪師 127 張中 121 張）。
- 原因一：繪師只記在 tcgdex 日版卡列，`searchIllustratorIn` 沒依 `canonical_id` 帶入同卡台版／美版卡列。原因二：約 3.4 萬張寶可夢卡的官方圖只在 `card_images`，繪師搜尋沒 embed 這張表。兩者都補；`rawCount` 仍只算比對卡；未授權 card_images 網址清空。
- 正式站 6 位繪師 49 張皆有圖。抽查腳本在 scratchpad（未進 repo）；新增清單 API 時記得同時帶 siblings 與 card_images。

## 整組插畫手機全覽＋縮放、參考價下方比價連結（2026-12-15，PR #170 d1140b3、#171 31a4af0、#172 bb51f43，Worker d9aff2cd）
- #170：`.strip-frame` 是 flex 子項又有 overflow:hidden，`width:max-content` 被壓回螢幕寬，3 張以上左右被裁、滑不動；遮罩改不透明。
- #172（使用者要求、agy Gemini 4 Hydrogen Medium 唯讀討論後定案）：手機不再橫向捲動，整組等比塞滿寬度；`attachStripZoom` 雙指／＋－／滾輪／鍵盤 1～4 倍並可拖曳，只縮放 `.strip-cards`（不縮模糊背景）；拖曳後的 click 用 capture 攔下；單點卡片照舊開卡，所以不做雙擊放大。卡圖改走 `providerHighResolutionSource`，失敗退回原圖。手勢與 `openCardZoom` 各一份（shortcut 註解）。
- #171：參考價方塊下方「去哪查行情」：日本 SNKRDUNK、メルカリ、駿河屋（寶可夢加晴れる屋2），台灣 露天、蝦皮、Yahoo拍賣；依目前版本排序；補完原本只有樣式的 `.detail-quick-shops`，下方同組連結自動略過；手機版 flex order 41。
- 正式站 384 寬：整組三張各 110px、高解析 868px 圖、＋ 到 200%；未在真機試雙指手感。純前端，未跑 kv-snapshots。
- 內建瀏覽器窗格在部署切換當下可能載不到 /v/ CSS（status 0），重新載入即正常，不是程式問題。
- #173（f1d3f19，Worker 3855aa80）：手機橫向 `@media (max-height:560px)` 讓整組展示整個塞進一個畫面；10 種尺寸（iPhone SE／Pro Max、S24 Ultra、Fold 外螢幕、平板，直橫向）預覽量測通過。搜尋加「最近搜尋」：`cardscope:search` 記錄到 localStorage `cardscope:searchHistory`，最多 8 筆，空白搜尋框聚焦時顯示，可刪單筆／清除。預測搜尋與卡圖預覽原本就有。未在真機測。

## UNION ARENA 繁中、亞洲英文版（2026-12-15，PR #167 344fde7、#168 78d982f、#169 6cbd13e，Worker 9f59edbd）
- 官網 /tc/、/en/ 各 48 系列、4,912 張，卡號同日版：版本掛在日版卡上（來源 `union-arena-official-tc`／`-en`，系列 `union-arena-tw-*`／`union-arena-asia-*`），卡片補官方中文名、英文名。/na/ 用 UE 卡號對不上，未收。
- 已寫入 ip2：96 系列、9,824 筆版本、4,912 張卡名；每週日 union-arena-sync 會自動做（日版 → plan-regions → apply-regions → 重建瀏覽鍵），重跑只新增、名稱沒變不更新。
- 上線後修兩件：#168 `browse_refresh_keys` 單一請求逾時 → 改成 build、publish 分兩段各重試 3 次；#169 新來源沒登記在 `data/source-registry.json`，卡圖被清成 null → 補顯示政策、圖片網域、來源說明。
- 正式站：地區篩選 TW 4,912、ASIA 4,912、JP 11,652；詳細頁收錄版本列有日、台、亞洲英文，台／英卡圖走 /api/images/onepiece 代理 200。`/api/catalog` 的 KV 快取（6 小時）過期後才會列出台版、亞洲版系列。
- 官網繁中資料本身有簡體字：偶像大師 閃耀色彩 3 個系列共 39 張（如「风野灯织」），照官方原樣存。

## 前端壓縮＋長期快取（2026-12-14，PR #166 7457cde，Worker ddfc1140）
- `scripts/prepare-worker-assets.mjs` 部署時用 esbuild 壓縮 index.html 引用的 25 支 JS／CSS，存成 `/v/<名>.<10 碼雜湊>.<副檔名>`，`_headers` 的 `/v/*` 設 immutable 一年；原檔保留。原始 1055→797 KB，gzip 324→223 KB。
- sw.js v3 認得 /v/ 並刪同一支檔舊版。CI（beta-reliability）測試前加 `npm ci --ignore-scripts`；esbuild 為 devDependency，本機部署前需 `npm ci`。
- 正式站：25 支 /v/ 全 200、br、immutable；Brave 實測 SW v3 啟用、快取 25 支。內建瀏覽器窗格註冊 SW 會失敗（窗格限制，sw.js 本身 200）。
- 未做：Google Fonts 阻塞、非繁中同步 XHR、/api/catalog 瘦身。

## 全站巡檢小修包＋畫家索引（2026-12-14，PR #165 8c04047，Worker 6c2256ad）
- agy Orchestrator Neon 唯讀巡檢、Claude 核對，agy Gemini 4 Neon Medium 實作 11 項小修；報告 docs/research/audit-20261214.md。
- 已套用 migration `cards_illustrator_index`（部分索引）：畫家搜尋冷查 12 秒 → 0.4–1.1 秒。純前端＋索引，未跑 kv-snapshots。
- 待決大項：前端打包壓縮、非繁中同步 XHR、/api/catalog 瘦身、收藏／關於頁翻譯；資料擴增候選見報告。

## 同一組插畫：台版、美版借日版畫家資料（2026-12-14，PR #164 ea4bcce，Worker 071c971a）
- 原因：`metadata.art`（畫家）只有 tcgdex-ja 有，台版、美版插畫稀有卡不顯示「同一組插畫」。
- 修正：`providers/card-related.mjs` 插畫類稀有度且沒畫家時，向同 canonical 有畫家的版本借，用它的系列算整組，再換成目前地區版本（`loadCanonicalSiblings`）。一般稀有度不多查。
- 正式站：台版 sv1s-101 → 台版 083/084/101；美版 sv1-245 → 美版 211/212/245。推薦結果節點快取 1 小時，已快取的卡（如台版 083）晚一點才更新。

## 美版↔日台版連結被同步蓋掉，已修並還原（2026-12-14，PR #163 4721543；詳細頁箭頭 PR #162 d0cdc4b；Worker a53c4b75）
- 原因：ADR 0062（12-09）連好的 711 張美版插畫稀有卡，12-11 03:50 pokemontcg 目錄同步以 `canonical_id=自己` 整批 upsert，全部蓋回（使用者回報拉魯拉絲 sv1 211 與 SV1S 083 AR 分成兩張）。
- 修正：`syncPokemon` 寫卡前分頁讀出已連結對照並保留，讀不到就停；測試 `test/pokemontcg-keep-links.test.mjs`（舊程式會失敗）。
- 資料：依 `private.catalog_jp_tw_link_audit`（rule adr-0062、非 replay）的 after_snapshot 直接 UPDATE 還原 710 張；1 張的日台版目標卡已不在庫中，略過。正式站 `?card=pokemon-pokemontcg-sv1-211` 版本列有日、台、美。未跑 kv-snapshots。
- 其他同步若也整批 upsert `canonical_id`（tcgdex-tw、onepiece 等）要留意同類風險；這次只修 pokemontcg。
- #162：詳細頁上一張／下一張合成「← 2 / 48 →」膠囊，沒卡牆可翻時隱藏。

## 首頁遊戲列桌機切掉後面遊戲（2026-12-14，PR #161 af919cd，Worker 6065b29e）
- 原因：`#channels` 是隱藏捲軸的橫向捲動，滑鼠看不到也拖不動，1860 寬只見前 5 個多。
- 修正：`look-v2.css` 在 `(hover:hover) and (pointer:fine)` 改成 auto-fill 格子（寬螢幕一列 8 個、1024 寬兩列各 4 個）；觸控維持左右滑。

## 熱門作品快選「獵人」改搜 HUNTER×HUNTER（2026-12-14，PR #159 b99a703，Worker f60b1eed）
- 原本搜 `HUNTER` 會混入遊戲王 25 張、寶可夢 1 張；改成 `HUNTER×HUNTER` 只回 UA 18 張。其他快選實測都只回 UA。
- 後續 PR #160 ced008c（Worker 3cf70a1c）：整句只打作品名時改搜 taxonomy 作品範圍詞（`franchiseQueryFor`，Worker／Node 兩邊），回 aliasExpanded 顯示「已改搜」。正式站：獵人 18、鬼滅之刃 16、咒術迴戰 24（皆 UA）。
- 不改寫：單一英文字（HUNTER、SPY）與「死神」（常見卡名用字）；`noAlias=1` 照原字搜。

## 已上線：agy 四波升級合併（2026-12-14，PR #157 c5d938a，Worker a547ad0d）
- 下面四節（Egress、搜尋展開、ADR 0064、社群上線打磨）已由 Claude Code 審核後合併部署。
- 審核補修：分享清單 `?view=list` 原本把 `/api/cards/:id` 整張卡直接丟進卡牆，顯示「[object Object]」且異圖變一般版；新增 `CollectionStore.sharedListCardRow`。
- 正式站驗證：首頁、catalog、系列、搜尋、sitemap 200；卡圖同站 200、跨站 403。
- 注意：catalog／products 存 KV 6 小時，改名或新系列最慢約 6 小時才上前台；catalog 格式改動要換 KV 鍵版本。
- WS 4 部新作品已同步（2026-12-14，run 49208344680）：第一次失敗於英文版獨有宣傳卡 AOT/BRO2022 缺系列（外鍵），PR #158 f8430f2 補建英文版系列後重跑成功。DB：進擊 513、孤獨搖滾 255、芙莉蓮 756、我推 704、間諜 212 張。手動觸發法：暫設 repo 變數 CATALOG_SYNC_MAX_AGE_HOURS=60 → dispatch catalog-sync → 工作開始後刪除變數。
- 第一次跑時 yugiohJp 查詢逾時（57014），重跑時正常（0 筆）。

## Supabase Egress 止血優化 ＋ Weiß Schwarz 5 部白名單擴充（ADR 0065，2026-12-14）
- **Supabase Egress 與 Log Ingestion 止血優化（零刪功能）**：
  - **3 大元凶診斷**：(1) kv-snapshots.yml 每日全量掃主庫＋ip2（含 metadata JSONB，為 ip2 吃滿 5.40 GB 最大元凶）與 ackground-jobs.yml catalog-sync 每 6 小時重跑；(2) Worker providers/read-api.mjs Edge Cache TTL 僅 60 秒，且 loadCatalogShared／loadProductSets 冷啟動無 KV 快取全拉兩庫；(3) 爬蟲 SEO 頁快取僅 10 分鐘且負向 404 未進 Edge Cache（推高 Log Ingestion 1.39 GB）。
  - **快取與排程降流**：providers/read-api.mjs 分離 Cloudflare Edge Cache TTL（30m–6h）與用戶端 SHORT_CACHE（維持 100% API Parity）、loadCatalogShared／loadProductSets 接入 SNAPSHOT_KV（6h TTL＋背景 SWR＋寫入節流，partial／fallback 不寫 KV）、SEO 正向 Edge Cache 拉長至 12 小時＋404 負向 10 分鐘進 Edge Cache；.github/workflows/kv-snapshots.yml 收斂為 pack-prizes,series-hits 每日一次、catalog-coverage,sitemaps 每週兩次（,4）；.github/workflows/background-jobs.yml 收斂為 catalog-sync 每日一次（ 2 * * *）、price-archive 每日一次（ 15 * * *）。整體預估 GitHub Actions 掃描省 70%–75%、Worker 唯讀與冷啟動省 80%–95%、SEO 穿透與 Log Ingestion 省 85%–95%，將主庫與 ip2 壓回免費方案 5 GB Egress / 1 GB Log Ingestion 水位內。
- **Weiß Schwarz 5 部人氣作品白名單擴充（ADR 0065）**：
  - **官方編號核對（2026-12-14）**：rieren（葬送的芙莉蓮：JP g SFN / EN 83）、spy-family（間諜家家酒：JP X SPY / EN 8）、oshi-no-ko（我推的孩子：JP f OSK / EN }）、occhi-the-rock（孤獨搖滾：JP a BTR / EN y）、ttack-on-titan（進擊的巨人：JP 5 AOT / EN M）。
  - **同步參數化與前台／搜尋串接**：providers/official-ip-sync.mjs 新增 WEISS_TITLES 5 部白名單並參數化 weissSeriesRow／weissCardRows／weissEnglishRows（預設仍為 rieren 零破壞、英文首頁抓一次共用、維持 1.1s 間隔、只新增不覆蓋、保留 SAMPLE 浮水印規則與 -P 推廣卡號）；同步更新 data/game-taxonomy.json、series-band.js（作品快選）、providers/search-query.mjs（作品交集）、data/weiss-schwarz-search-aliases.json（補 19 筆角色別名至 42 筆）與 docs/adr/0065-weiss-schwarz-curated-titles-expansion.md。
  - **五語系字典同步**：locales/{zh-TW,ja,en,ko,zh-CN}.json 同步至 **1,304 鍵**（+4 / -0：間諜家家酒、我推的孩子、孤獨搖滾、進擊的巨人；indent=1、UTF-16 sort()、純 LF、無 BOM）。
- **全量驗收結果**：
  - pm.cmd run check：Exit 0。
  - pm.cmd test：**1,513 / 1,513 通過**（0 fail，13.48s；含同步更新 	est/scheduled-sync.test.mjs 新排程斷言）。
  - ode scripts/i18n-keys.mjs --check：五語系皆 **1,304 鍵，缺 0，多 0**。
  - ode scripts/beta-browser-smoke.mjs（Edge Chromium 對本機獨立 server.mjs 實跑）：Exit 0（mobile-390／mobile-430／desktop／phase-two／sidebar／collection-page／zoom-200 全通過）。
  - 換行與 Diff 衛生：docs/AGENT_BATON.md 整檔純 CRLF，其餘全部修改／新增檔純 LF、0 BOM，git diff --check -- ':!docs/AGENT_BATON.md' Exit 0。
- **Claude Code 驗收與部署提醒**：
  1. 本輪與前兩輪同在分支 gy/community-launch-polish 上，合併至 main 後請務必執行 px wrangler deploy（讓 Edge Cache／SNAPSHOT_KV 降流與前台 5 部 WS 作品捷徑立即生效）。
  2. 若要立即同步 4 部 WS 新卡至正式庫，可手動至 GitHub Actions 觸發 ackground-jobs.yml 的 catalog-sync（否則將由每日  2 * * * 自動執行）。

## 搜尋法全展開（1+2+3+4）＋ 熱門作品前台捷徑與 UA 增量同步（A+C，2026-12-14，分支 `agy/community-launch-polish`）
- **搜尋法 4 大升級（零 DB 變更、零寫入 `name_zh`）**：
  1. **遊戲王與七龍珠超 FW 查詢期俗稱展開**：新增 `data/yugioh-search-aliases.json`（28 筆台港高頻零歧義俗稱，如 `增G`/`灰流`/`泡影`/`鮮花`/`尼比魯`/`三戰`/`一滴`/`閃刀`/`天盃龍` → 官方英文卡名）與 `data/dragonball-fw-search-aliases.json`（24 筆，如 `超賽`/`自在極意`/`布羅利`/`貝吉塔`/`達爾`/`弗力札`/`魔人普烏`/`貝吉特`/`悟吉塔` → 一對多繁中／日文／英文官方卡名），於 `providers/search-aliases.mjs` 註冊 `yugioh`／`dragonball-fw` 與縮寫正規化（`ygo`/`dbfw`/`dragonball`/`unionarena`）。
  2. **UA／WS 參戰作品名接入 `buildSeriesIndex` 複合搜尋**：`providers/search-query.mjs` 新增 `FRANCHISE_SERIES_GROUPS`（14 部跨語作品群組：咒術迴戰、獵人、鬼滅之刃、刀劍神域/SAO、死神/BLEACH、魯路修/Code Geass、我的英雄學院/我英、賽馬娘、芙莉蓮/葬送的芙莉蓮、我推的孩子/我推、防風少年、轉生史萊姆、進擊的巨人、藍色監獄），支援「作品系列 × 卡片特徵」交集命中（如 `咒術迴戰 五條悟`、`獵人 奇犽`、`鬼滅 煉獄`、`葬送的芙莉蓮 費倫`），單詞如 `芙莉蓮 SP` 不誤拆。
  3. **稀有度／異圖／簽卡／金卡／漫畫卡 語意展開**：`providers/search-query.mjs` 支援獨立 token `金卡`、`異圖`/`平行`/`特圖`/`PAR`、`簽卡`/`簽名`/`金簽`、`漫畫`/`漫畫卡`/`漫畫背景`、`色違`/`閃卡`、`金亮`、`半鑽`（補 `secret rare`）、`25鑽`/`QCSER`（補 `qcsr` / `quarter century secret rare`），依 `options.game` 或系列推斷遊戲上下文，並避開「金色」「黃金」「平行世界」「漫畫家」「閃電」等一般卡名誤拆。
  4. **一對多別名展開＋四段複合組合串聯**：`providers/search-aliases.mjs` 向下相容 `expandsTo: string | string[]`（上限 4 筆）並新增 `expandSearchAliasVariants`；`providers/read-api.mjs` 與 `server.mjs` 於原查詢 0 筆時以單次查詢將多候選併入 `p_patterns`（遵守 `SEARCH_PATTERNS_MAX=12` 與共用 Worker subrequest budget），完整保留 `seriesIds`、`rarities`、`region`（如 `OP05 五檔 異圖`、`咒術迴戰 五條悟 簽卡`、`增G 25th 日版`、`達爾`）。
- **熱門動漫作品前台捷徑（1-C）**：
  - `data/game-taxonomy.json` 為 `weiss-schwarz` 的 `frieren` 補 `query: "芙莉蓮"`，並為 `union-arena` 補齊 8 部台灣高關注精選作品（咒術迴戰、HUNTER×HUNTER 獵人、鬼滅之刃、刀劍神域、BLEACH 死神、Code Geass 反叛的魯路修、我的英雄學院、賽馬娘）。
  - `index.html`、`series-band.js`、`look-v2.css`（第 15 節）於首頁 `#channels` 下方新增 `#homeFranchises`（`.franchise-shortcuts`），並於 `union-arena`／`weiss-schwarz` 圖鑑頁 `#seriesBand` 頂部同步顯示該遊戲的作品快選膠囊列；點擊走事件委派 `window.openFranchiseShortcut(gameId, query)`（零 inline `on*=`、44px 觸控高度、單一左緣對齊、再點一次清除篩選）。
- **UNION ARENA 增量同步工作流就緒（1-A）**：
  - `.github/workflows/background-jobs.yml` 新增 `union-arena-sync`（支援 `workflow_dispatch` 手動觸發與每週日 `15 21 * * 6` 排程），呼叫 `scripts/import-union-arena.mjs` 執行 `plan-new` → `apply` 並清理暫存檔；未設定 `SUPABASE2_URL`／`SUPABASE2_SERVICE_KEY` 時優雅跳過（Exit 0），不影響既有排程。
- **Weiß Schwarz 多作品擴充（唯讀評估完成，待使用者點名清單）**：
  - 現行硬編碼位於 `providers/official-ip-sync.mjs`（日版 `FRIEREN_TITLE = '147'`、英文版 `FRIEREN_TITLE_EN = '183'`，以及 `weissSeriesRow`／`weissCardRows`／`weissEnglishRows` 的 `weiss-frieren-*`／`frieren`／`'芙莉蓮'`）。
  - 本輪未更動正式庫，待使用者確認想新增的作品清單（例如 Re:Zero 等）後，改為 `WEISS_TITLES = [{ id, jpTitleId, enTitleId, aliasZh }]` 陣列參數化即可開啟多作品同步。
- **五語系同步**：`locales/{zh-TW,ja,en,ko,zh-CN}.json` 同步至 **1,300 鍵**（+10 / -0：熱門作品快選、熱門動漫作品捷徑與 8 部 UA 正式動漫譯名；`indent=1`、UTF-16 `sort()`、純 LF、無 BOM）。
- **驗證結果**：
  - `npm.cmd run check`：Exit 0。
  - `npm.cmd test`：**1,509 / 1,509 通過**（0 fail，13.44s）。
  - `node scripts/i18n-keys.mjs --check`：五語系皆 **1,300 鍵，缺 0，多 0**。
  - `node scripts/beta-browser-smoke.mjs`（Edge Chromium 對本機 `server.mjs` 實跑）：Exit 0（`mobile-390`／`mobile-430`／`desktop`／`phase-two`／`sidebar`／`collection-page`／`zoom-200` 全通過）。
  - 換行與 Diff 衛生：`docs/AGENT_BATON.md` 整檔純 CRLF，其餘全部修改／新增檔純 LF、0 BOM，`git diff --check -- ':!docs/AGENT_BATON.md'` Exit 0。
- **Claude Code 驗收與部署重點**：
  1. 本輪同在分支 `agy/community-launch-polish` 上，合併後執行 `npx wrangler deploy` 即可，**無須重跑 `kv-snapshots`**（未動 `pages.xml` 與 DB migration）。
  2. 建議抽測：首頁與 UA／WS 頁熱門作品快選膠囊、搜尋 `咒術迴戰 五條悟 簽卡`／`OP05 五檔 異圖`／`增G`／`達爾`／`芙莉蓮 費倫`。

## ADR 盤點鬆綁與實作（ADR 0064，2026-12-14，分支 `agy/community-launch-polish`，基於 `addd91f`）
- **盤點結論（全庫 61 份既有 ADR）**：
  - **保留不動（45 份硬紅線）**：法務與 API 授權（`0058`、`0063` 核心條款、`0060` 安全紅線）、著作權外連與 48h 下架合規（`0027`–`0031`/`0034`/`0055`/`0057`）、無 cookie 與同步密碼學安全（`0059`）、9 萬張卡身分完整性（`0001`–`0024`/`0026`/`0032`/`0035`/`0037`–`0041`/`0043`/`0053`/`0062`）、DB 容量防爆（`0042` 寫入門檻 `0.5`、`0046`）、UI 核心骨架（`0051`/`0054`/`0056`/`0061`）。
  - **修訂標頭（9 份，保留歷史不刪檔）**：`0025`（補註 `0039`/`0043`）、`0036`（`amended`）、`0044`（`amended`）、`0045`（`superseded`）、`0047`（`amended`）、`0048`（`superseded`）、`0050`（`amended`）、`0052`（`amended`）、`0063`（由 `proposed` 修正為 `accepted`）。
  - **新增總決策**：`docs/adr/0064-adr-review-and-community-launch-relaxations.md`（純 LF）。
- **全站 5 項安全鬆綁實作（零法律風險、零刪功能、不動 DB Schema 與 `pages.xml`）**：
  - **A. 免登入唯讀圖文分享清單網址（`?view=list`，鬆綁 `0045`/`0059`）**：`collection-store.js` 新增 `SHARED_LIST_MAX=30`、`encodeSharedList`/`decodeSharedList`（僅帶 `t` 與驗證過實體卡 ID，過濾非法與 `__proto__`/XSS 字元，絕不帶備註／成本／同步碼）；`navigation-state.js`、`index.html`、`game-switcher.js`、`side-nav.js`、`providers/seo.mjs`（`noindex` 不進 sitemap）支援 `?view=list`；`ui-enhancements.js` 收藏頁摘要新增 `#collShareLink` 分享連結鈕與唯讀分享清單頁（並發 6 載入卡牆＋參考價小計＋複製文字清單＋建立我的清單）；`look-v2.css` 第 14 節補樣式。
  - **B. 參考價有效視窗對齊 DB `14 天`＋平價卡誠實提示（鬆綁 `0036`/`0045`/`0052 Q11`，保留 `0042` 門檻）**：`providers/tcgdex-pricing.mjs` `TCGDEX_PRICING_MAX_AGE_MS` 調整為 `14 天`；`providers/collection-valuation.mjs`、`ui-enhancements.js` 與 `index.html` `#sources` 同步對齊 14 天過期門檻（懸停小卡保留 `>7 天` 輕量「較舊」提示）；無快照原因改為「尚無參考價（平價卡或無來源）」。
  - **C. 收藏頁與面交計算機全線接入 `localPrice()` 多幣別＋修復英文收藏頁 P2（鬆綁 `0036`/`0045`）**：單卡參考價、總值摘要／詳情、走勢 SVG 與面交計算機全面改用 `localPrice()`（繁中維持 `NT$` 不變、購入成本區維持明確 `NT$`）；`renderCollAccount()` 補齊 `t()`；`look-v2.css` 修正 `#collListSwitch button` 英文膠囊間距。
  - **D. 多語版本詞＋航海王社群俗稱展開＋IP 縮寫導向（擴充 `0044 Q6`/`0052 Q8`）**：`providers/search-query.mjs` 擴充 26 個多語版本詞（含 `繁中版`/`英版`/`EN`/`English`/`日本語`/`韓文版` 等，且不誤拆 `BETB EN060` 卡號）與 `PTCG`/`OPCG`/`海賊`/`YGO`/`WS`/`UA`/`DBFW` `gameHintFor`；新增 `data/onepiece-search-aliases.json`（28 筆台港高頻零歧義俗稱，只作查詢期展開不寫入 `name_zh`）並掛載於 `providers/search-aliases.mjs`。
  - **E. 日本網購現售價安全擴充至全 7 大 IP（鬆綁 `0060` 試點範圍）**：`providers/shop-listings.mjs`、`providers/ebay-listings.mjs`（`HYPHEN_NUMBER` 補支援 UA `UA01BT/CGH-1-004`）與 `price-timeline.js` 開放 `pokemon`/`onepiece`/`yugioh`/`weiss-schwarz`/`haikyuu`/`dragonball-fw`/`union-arena` 全 7 大 IP，100% 保留 `0060` 限流、配額、快取、白名單與不入庫紅線。
  - **五語系同步**：`locales/*.json`（`zh-TW`/`ja`/`en`/`ko`/`zh-CN`）同步至 **1,290 鍵**（+33 / -13，`indent=1`、UTF-16 `sort()`、純 LF）。
- **驗證結果**：
  - `npm.cmd run check`：Exit 0。
  - `npm.cmd test`：**1,505 / 1,505 通過**（0 fail，含新增 `test/shared-list.test.mjs` 與擴充測試）。
  - `node scripts/i18n-keys.mjs --check`：五語系皆 **1,290 鍵，缺 0，多 0**。
  - `node scripts/beta-browser-smoke.mjs`（Edge Chromium 本機實跑）：Exit 0（390/430/1440、phase-two、sidebar、collection-page、zoom-200 全通過）。
  - 換行與 Diff 衛生：`docs/AGENT_BATON.md` 整檔純 CRLF，其餘全部修改／新增檔純 LF、0 BOM，`git diff --check -- ':!docs/AGENT_BATON.md'` Exit 0。
- **Claude Code 驗收與部署重點**：
  1. 本輪與上輪同在分支 `agy/community-launch-polish` 上，合併後執行 `npx wrangler deploy` 即可，**不需要跑 `kv-snapshots`**（未動 `pages.xml` 與 DB migration）。
  2. 建議額外抽測：`/?view=list&t=wish&ids=pokemon-tcgdex-ja-sv8a-217`（唯讀圖文清單）、英文語系收藏頁與面交計算機多幣別＋Google 登入鈕翻譯、搜尋「五檔」／「Charizard EN」／「PTCG」、以及遊戲王／UA 卡片詳細頁之日本網購查詢資格。

## 社群公開上線前打磨：UX／視覺／法律合規／五語系同步（2026-12-13，分支 `agy/community-launch-polish`，基於 `main@d32092a`）
- **定位與原則**：對標知名 TCG 網站補齊社群公開上線前 P0／P1 缺口，**零功能刪減**、嚴守既有 ADR（0028／0031／0044／0045／0058／0059／0063），未改動 `pages.xml` 與資料庫（詳細評估與核對表見 `docs/LAUNCH_READINESS_20261213.md`）。
- **本輪改動摘要**（共 36 個既有檔修改 + 新增 `docs/LAUNCH_READINESS_20261213.md`，程式碼／JSON 全純 LF，僅本檔維持 CRLF）：
  - **法律合規與後端／Worker 防護**：`#rights` 補齊 7 大 IP 正式權利人歸屬（含芙莉蓮與 UA 聯名）及 4 項標準 Notice & Takedown 要件（5 工作天核實、48 小時移除）；新增 `#terms` 使用條款並於 `.info-toc` 與頁尾加入直達連結；`#privacy`／`#sources` 事實對齊（補揭露 UA 圖片代理 30 天、eBay 縮圖 `i.ebayimg.com`、全部實際 `localStorage` 鍵、Google 授權撤銷連結、未成年提醒、ADR 0063 eBay 分格與 PokeAPI BSD-3 歸屬）；`providers/read-api.mjs` 與 `server.mjs` 為 `/api/images/onepiece` 補 `X-Robots-Tag: noindex, noimageindex`、`Cross-Origin-Resource-Policy: same-origin`、`Sec-Fetch-Site: cross-site` 回 403 與新版 `CardSeek/1.0` UA；`server.mjs` 日誌遮罩同步遮蔽 `q=`；同步 `data/game-taxonomy.json`、`data/source-registry.json`、`providers/registry.mjs`、`providers/seo.mjs`。
  - **功能與 UX／HCI 升級**：詳情頂列「價格 ↓」改「跳至價格」並補「分享」鈕（保留左欄「分享此卡」）；新增全站統一 Toast（`window.cardseekToast`）與自動 2.5 秒還原；系列頁 `#selectedProduct` 新增「分享此系列」；詳情「版本與資料來源」顯示卡片 ID＋一鍵複製與勘誤直達；收藏頁外顯情境複製鈕 `#collQuickCopy`（依全部／願望單／可換切換，向下相容 `regionLabel`）；支援繪師搜尋 URL `?illustrator=` 持久化；搜尋零結果補 `.empty-recovery` 熱門詞與全部遊戲入口；價格走勢粒度／均線／基準日收進 `<details class="ptl-adv">進階分析</details>`（零刪功能）、SVG 極值標籤白描邊避讓、`data-ebay-ask` 獨立成 `.ebay-ask-row`。
  - **視覺質感與無障礙（`look-v2.css` 第 13 節）**：修復 375px 寶可夢頁底部導覽列深底紅字對比（鎖定高對比米白／純白＋亮金圓點）；面交計算機焦點框改 `2px solid var(--v2-ink)`；補英文／非中日文 `.hero-seg + .hero-seg` 詞間距（修 `number,or`、`cardside` 黏字）；375px 3 張連圖改橫滑放大（保留 CSS 模糊背景）；375px `#sources` 表格改 `table-layout:auto` 配捲動陰影零裁切；頁首語言改單色 SVG 地球；補齊 2 處 `<44px` 連結、`.detail-actions` 單數末鈕跨滿欄、手機 `#seriesProgress` 進度條獨立成行、頁尾桌機 4 欄齊左。
  - **五語系同步**：`i18n.js` 與 `scripts/i18n-keys.mjs` 納入 `footer.brand-footer` 掃描與首頁 `<title>` 翻譯，五語系（`zh-TW`/`ja`/`en`/`ko`/`zh-CN`）同步至 **1,270 鍵**（+201 / -17，`indent=1`、UTF-16 `sort()`、純 LF），日文收藏鈕精簡為 `コレクション追加`、英文修正插畫單複數與站名。
- **驗證結果**：
  - `npm.cmd run check`：Exit 0。
  - `npm.cmd test`：**1,499 / 1,499 通過**（0 fail，14.13s；含同步更新 3 支靜態契約測試 regex：`test/audit-batch3.test.mjs`、`test/search-compound.test.mjs`、`test/swarm-audit-fixes.test.mjs`）。
  - `node scripts/i18n-keys.mjs --check`：五語系皆 **1,270 鍵，缺 0，多 0**。
  - `node scripts/beta-browser-smoke.mjs`（Edge Chromium 本機實跑）：Exit 0（`mobile-390`／`mobile-430`／`desktop`／`phase-two`／`sidebar`／`collection-page`／`zoom-200` 全通過）。
  - `git diff --check`：Exit 0（0 尾端空白、0 衝突標記）。
  - 多視口多語系 Playwright 視覺驗證（`1440×900` + `375×812`，16 張 2× 截圖，0 `pageerror`、0 水平溢位、0 個 `<44px` 可見非行內文按鈕、15/15 斷言 PASS；未經 iPhone 實機）。
- **Claude Code 驗收與部署清單**：
  1. 審查 `agy/community-launch-polish` diff 與測試（確認 PR 觸發 `beta-reliability.yml` 全綠）。
  2. 合併 PR 至 `main` 後執行 `npx wrangler deploy`（`wrangler.toml` `[build]` 會自動重產 Worker assets 與 `_headers`）。
  3. **不需要跑 `kv-snapshots`**（本輪未更動 `pages.xml` 與資料庫資料）。
  4. **建議正式站抽測 URL**：
     - `https://cardseektcg.com/`（繁中＋切英文驗證頁首 SVG 地球、Hero 副標間距、`<title>` 與頁尾 8 連結全英文）
     - `https://cardseektcg.com/?game=pokemon&series=pokemon-official-tw-m6a&region=TW`（375px 手機驗證底部導覽米白高對比與進度條獨立列）
     - `https://cardseektcg.com/?card=pokemon-tcgdex-ja-sv8a-217`（驗證「跳至價格」＋「分享」、展開「版本與資料來源」卡片 ID、走勢「進階分析」折疊、eBay 獨立按鈕列）
     - `https://cardseektcg.com/?view=privacy#terms`、`#sources`、`#rights`（驗證 7 大 IP 歸屬、48h 下架流程、手機表格不裁切）
     - `https://cardseektcg.com/?view=collection`（繁中／英文驗證情境複製鈕 `#collQuickCopy`）
     - `curl -I -H "Sec-Fetch-Site: cross-site" "https://cardseektcg.com/api/images/onepiece?url=..."`（確認回 `403`；正常同源請求確認帶 `X-Robots-Tag: noindex, noimageindex` 與 `Cross-Origin-Resource-Policy: same-origin`）。
- **P2 留待決策與後續追蹤**：
  - 英文收藏頁 2 處微調（實眼抽查發現）：「用 Google 登入同步」按鈕納入五語系 `t()`；375px 英文 `All collected 1` 分頁膠囊略寬微調。
  - 收藏頁／面交計算機多幣別購入成本模型（ADR 0045 延伸）、多語第二／三階段（`docs/I18N_PLAN.md`）、只讀收換／牌組分享 URL、進階遊戲屬性篩選，以及既有資料面項目（繪師索引、台版 1.6MB PNG 頻寬、遊戲王佔位圖、航海王 ~40 張異圖校對、七龍珠 FB11-121 重複排查）。

## 航海王缺圖：轉送卡住改抓無版本號網址（2026-12-12，PR #156 b123954，Worker 57fbcc51）
- 原因：官方圖床對少數 `?版本號` 網址在部分 Cloudflare 節點卡住（30 秒仍無回應），佔滿每 isolate 4 個名額，其餘排隊 4 秒回 502，前端顯示「尚未收錄可公開顯示的圖片」。
- 修正：`providers/read-api.mjs` 第一次 6 秒逾時/連線失敗改抓去掉 query 的同網址一次（官方回錯誤碼不重試，與 Node 版一致）；名額改租約，30 秒自動收回。
- 正式站驗證：EB05-016_p2、OP17-109_p1 等經 /api/images/onepiece 回 200。
- 授權信：agy 已擬七封；MAXSOFT（support@maxsoft.sg）已於 2026-12-13 用 cardseektcg 寄出，等回覆。其他為表單或信箱未核實；寶可夢、Konami 不受理個人申請。信稿不可寫「只顯示小圖」（網站有放大檢視）。
- 日幣即時價卡住：Yahoo! JAPAN 要日本手機門號，使用者沒有；楽天開發者站從台灣 503。

## 起始牌組張數對照（2026-12-11，PR #147 8d2a857）
- 36 副起始牌組逐張對照官方亞洲英文卡表：16 副完全一致；ST-01～11、13、16～19、21、30、32 多出只在促銷／Family Deck Set／限定商品頁（無代號）出現的異圖與再錄，照卡號開頭歸系列，刻意保留。
- #147：同一張圖同時在無代號頁與商品頁時歸商品頁（onepiece-page-cards）；同步時暫設 repo 變數 CATALOG_SYNC_MAX_AGE_HOURS=1、CATALOG_SYNC_PAUSE（暫停其他來源）只重跑航海王，跑完已刪除。
- 仍不符：亞洲英文 ST-16 少 P-029_r1——官方同一張圖同時列在 ST-16 與 PRB-01 兩個商品頁，版本表一張圖只能掛一個系列，先讀到 PRB-01；屬資料模型限制，未處理。
- GTM 已決定不裝，改用 Cloudflare Web Analytics（見下節）。

## 系列封面優先補充包（2026-12-11，PR #155 74e33ce，Worker edf11dd3）
- series-band.js cover()：productType 符合 /パック|擴充包|補充包|booster/i 的排最前；日版 151 原本顯示卡冊組（その他の商品也被歸成原盒）。只驗了 151，其他有卡冊組／禮盒的系列會一起改成補充包圖。

## 對卡同版本＋美版↔日版系列對照（2026-12-11，PR #153 e8e11b8、#154 c1d2f11，Worker ffa317bb）
- #153：relatedForCard 多查 canonical_id in (策展成員)，社群公認對卡挑同版本（日版白龍→日版黑龍）。正式站 JP／TW／US 三版都驗過。
- #154：data/pokemon-us-jp-series-map.json 20 對一對一（agy 整理＋Claude 補 SM3p、SM6a）；series-band.js 有同一份常數，測試檢查一致。sv3／sv7／sv9／swsh9 列 uncertain 未收。
- 美版 White Flare／Black Bolt 中文名改「純白閃焰」「漆黑伏特」（catalog-sync＋資料庫 2 筆直接 update）。正式站 /api/catalog 已是新名，沒跑 kv-snapshots。

## 麵包屑打開系列目錄（2026-12-11，PR #152 222a1e2，Worker 84bdc8f8）
- 第一格「寶可夢（台版）」帶 data-crumb-directory：同遊戲同版本不換網址、呼叫 cardscopeSideNav.showSeries（桌機展開左欄聚焦目前系列；手機開系列面板）；不同版本先 SPA 導覽再開目錄。href 保留給新分頁。
- agy（gemini-4-neon-medium）實作，Claude 審 diff、改字面 t() 鍵、補五語系。桌機與手機預覽驗證；「詳細頁切別版本」只有測試涵蓋。

## 麵包屑保留版本（2026-12-11，PR #151 5c23d9f，Worker 5c6beda4）
- 麵包屑遊戲格原本只連 ?game=，台版／美版點了會落回預設日版；改成「寶可夢（台版）」一格並帶 region，系列頁與詳細頁共用 crumbTrail。
- 本機預覽實測台版 M6a、美版 Unified Minds 點了都留在原版本。

## 收藏鈕提示文字（2026-12-11，PR #150 386f68a，Worker 560a19a0）
- 詳細頁卡名右側寶箱左邊加小字：未收藏「點我加入收藏」、已收藏「已收藏」；可見文字即按鈕名稱（移除 aria-label），狀態靠 aria-pressed；五語系已翻。
- 375px 實測不爆版（按鈕 116px、卡名 225px）。正式站 ui-enhancements.js 與 locales 已含新字串。

## SEO 爬蟲連結（2026-12-11，PR #149 ca509bc，Worker 91a320ab）
- 背景：Search Console 已索引 75 頁，「已找到－尚未建立索引」77,808 頁；伺服器 HTML 系列頁無卡片連結、卡片頁只有幾行規格。
- 系列頁 noscript 列每張卡（canonical id）連結，上限 1000，與張數同一次查詢（SERIES_SEO_SELECT，逾時 1 秒）；卡片頁加「其他名稱」「收錄版本」（連到各版本系列頁）。
- sitemap lastmod 不早於 PAGE_TEMPLATE_REVISED=2026-12-11；kv-snapshots sitemaps 已跑（run 48727789446），KV 內容已是新日期，正式站 sitemap 邊緣快取 max-age 4 小時，約 10:15 UTC 後才換新。
- 正式站驗證：OP-11 127、OP-10 126、M6a 176 條卡片連結。下次看 Search Console 一到兩週後。

## Cloudflare Web Analytics（2026-12-11，PR #148 99c6ea1，Worker 81ba200a）
- 使用者原想裝 GTM（GTM-5TW52H97），因違反隱私說明「不放 cookie、不追蹤」改用 Cloudflare Web Analytics（使用者同意）。
- 後台用自動安裝建立 cardseektcg.com，Cloudflare 在邊緣自動插入 beacon，網站程式碼不放追蹤碼。
- CSP：script-src 加 static.cloudflareinsights.com，connect-src 加 cloudflareinsights.com；beacon 送到同網域 /cdn-cgi/rum。
- 隱私說明五語系寫明用途與收集內容，最後更新 2026-12-11。
- 正式站驗證：beacon.min.js 200、/cdn-cgi/rum 204，無 CSP 錯誤。Brave Shields 會擋 beacon（ERR_BLOCKED_BY_CLIENT），屬正常，統計會少算擋廣告的使用者。

## agy 審核修正＋詳細頁收藏鈕（2026-12-11，PR #144 de6b398、#145 1414376，Worker 0609f26d）
- #144（agy gemini-4-hydrogen-high 唯讀審核 #141–#143 後核對成立）：SEO 張數改數 tcg_printings 不重複 card_id（#142 數 tcg_cards 讓航海王 tw- 系列變 0）；網址版本與系列不符一律用系列版本；卡牆重畫時重算下拉寬度。
- #145：詳細頁收藏開關改成卡名右側 44px 寶箱鈕（data-head-collect，開箱動畫共用 look-effects CHEST），下方只留願望單與收藏編輯。
- agy 提案未做：SEO noscript 加厚（系列頁列卡片連結、卡片頁連回系列）、sitemap 分層、內部連結對齊 canonical、SEO 逾時／限流調整（先看 503／429 次數）。
- ST-28 只有 5 張已修（PR #146 3ca8b08）：航海王版本原本照卡號開頭歸系列，再錄（_rN）／異圖（_pN）改跟著出現的商品卡表（`onePieceSeriesCode`）。12-11 手動 catalog-sync（寫入 3559）＋ kv-snapshots（pack-prizes,series-hits,catalog-coverage,sitemaps）後，ST-28 三版本皆 15 張，卡號與官方卡表一致；舊彈張數因再錄移出而減少屬預期。

## SEO 重複網頁修正（2026-12-11，PR #143 已合併 fcf8085，Worker d21b716e）
- Search Console「重複網頁；使用者未選取標準網頁」82 頁（cardseektcg.com 網域資源）全是系列頁：SEO 查詢逾時／失敗時送無 canonical 的 index.html。
- 爬蟲（isBot）改回 503＋Retry-After 120；一般訪客照常。Worker 直查與舊 origin 兩條路徑都套用。
- 使用者收到的「robots.txt 封鎖」信是舊網址 cardscope.onrender.com（Render 已停用，只擋 /api/），不用處理；建議移除該 Search Console 資源。
- 待觀察：數天到數週後 Search Console 重複網頁數是否下降（可按「驗證修正結果」）。

## 系列頁版本不符與標題張數（2026-12-11，PR #142 已合併 911050d，Worker e13f83e7）
- 網址 region 與系列不符（英文版 onepiece-official-eb-05 配 TW）且該遊戲有那個版本自己的系列時，改用系列的版本；遊戲王共用系列照網址。
- SEO 標題／描述張數改數 tcg_cards（原數 tcg_printings，亞洲＋美版官網重複，EB-05 172→87）。SEO 邊緣快取 10 分鐘。

## 手機卡片工具列改折行（2026-12-10，PR #141 已合併 500e796，Worker a2d72368，純前端未跑 kv-snapshots）
- 手機（≤760px）#cardControls 不再橫向捲動，改折行；排序、圖鑑／清單不用滑就看得到。
- 排序與稀有度寬度依目前選項實際字寬：ui-enhancements.js `fitCardFilters` 寫 `--fit`，CSS 當 flex-basis；放不下第二個換行、不截斷。原生下拉箭頭不吃 padding，右內距 6px。桌機不變。
- 日文「すべてのレアリティ」改「全レアリティ」。五語系 × 320／375 實測、正式站 375 實測通過；未經 iPhone 實機。

## 待決事項討論後一次實作（2026-12-10，PR #140 已合併 e3f6c26，Worker d7bb1dcb，未跑 kv-snapshots）
- agy gemini-4-hydrogen-high 給建議，Claude 核對後定案並實作。
- 做：
  - 卡牆預載：手機 eager 6／高優先 3，桌機 8／6。
  - iPhone 卡名防選字、touch-action:pan-y、touchmove。
  - 本彈大獎異圖編號。
  - `/api/search?illustrator=`（目前只有 tcgdex 日版 1,157 張、pokemontcg 711 張有繪師資料）。
  - 日本網購／YGOPRODeck 更新時間；收藏總值跟分頁。
  - data/pokemon-ja-en.json（PokeAPI BSD-3）→ card-detail 回傳 ebayQueryName。
- 不做：
  - CF Image Transformations（額度 5,000 < 12,297，且違反 ADR 0031）。
  - 航海王英文圖備援（en 一樣 502）。
  - 收藏鈕放大（已 44px）。
  - 搜尋俗稱表（資料正確性風險）。
- 稀有度排序：同級時異圖（id 結尾 -p\d+）排在原卡前面，前後端一致。領袖異圖要不要升到 R／SR 之上沒有定案（各角色市價差很多）。
- **待查資料錯誤（航海王）**：OP13-118／119／120 的亞洲官網（asia-tc、asia-en）`OP13-118.png` 是 SP 版，英文官網 `OP13-118.png` 是 SEC 原版。同步時兩者掛在同一個 card id，所以原卡顯示「SP卡」，SEC 異圖反而排在 SP 後面。
  - 其他有 SP 或多張異圖的系列可能有同樣問題。
  - 範圍：約 40 張（亞洲與美版稀有度不同）。分布在 EB01–05、OP01–18、ST、P，例如亞洲 SP／美版 R、亞洲 SEC／美版 SP、亞洲 SR／美版 TR。
  - 原因：`onePieceUsRows` 假設美版與亞洲版的圖檔名一一對應，但異圖 _pN 編號兩邊不一定相同。
  - 修正（#140）：稀有度不同時，美版另建 `onepiece-official-us-<編號>` 卡，不再掛到亞洲卡上。下次排程的 catalog-sync 真的同步航海王時（超過 72 小時才同步），會靠 upsert(source,provider_id) 自動把錯掛的美版版本搬走，不必手動刪資料。
  - 已知副作用：被搬出的美版卡在「全部版本」裡可能和亞洲某張同圖異圖並列。亞洲 SEC 異圖有好幾張，無法確定是哪一張，所以不猜。
  - 另外 ST05-004／ST05-012 是亞洲英文與繁中官網自己就標不同（C／SR），不在這次範圍內。
- 已知小限制：
  - 繪師搜尋網址只寫 ?q=名稱，重新整理會變成一般名稱搜尋。
  - 繪師搜尋冷查詢約 3 秒（metadata 沒有索引）。

## 全站巡檢修正（2026-12-10，PR #139 已合併 f4bc6c0，Worker bdad4548，未跑 kv-snapshots）
- 巡檢來源：agy gemini-4-hydrogen-high 唯讀審核、cardseek-testers 執行 48490887378（tom／amelie）、本機 Pixel 7／iPhone SE 模擬、效能、資料庫、卡圖抽測，另有 gemini-4-neon-high 做 17 站競品比較。
- 已修並上線：
  - 航海王／UA 代理：成功圖快取 30 天、同網址合併、並行上限 4、排隊 4 秒放棄；前端代理失敗不重試，改顯示卡名佔位。
  - 遊戲王主圖優先用轉存圖。正式站驗 89631139 → supabase card-images。
  - KV 配額寫前先讀；cost=3 第一筆也寫；eBay token 已存在不重寫。
  - 遊戲頁跨遊戲搜尋隱藏版本選單；eBay 403 提示；BOT_PATTERN 不誤中 Cubot。
  - 寶可夢美版稀有度 68 種全進排序。
  - 107 個寫死中文鍵 × 5 語：語系檔要維持 indent=1＋sort_keys 格式，agy 會改成 2 格，要還原。
  - 詳細頁即時參考價同步到走勢最後一點與卡牆；卡表／搜尋 20 秒逾時；韓文 keep-all。
- 部署後觀察：
  - eBay 搜尋回 EBAY_SEARCH_429，是 eBay 端限流，不是這次改動造成；明天再確認是否恢復。
  - 航海王官方圖經 CF 仍多為 502（官方限制，不繞過）。
- 待使用者決定：
  - 卡圖縮圖（CF Image Transformations）。台版寶可夢 PNG 每張約 1.6 MB，系列頁一次載入 48–114 MB。
  - 航海王英文官網圖備援。
  - 收藏鈕放大到 44px。
  - 競品建議的先後順序。
  - iPhone 真機確認卡名左滑。
- 仍待辦：日版寶可夢 eBay 英文名對照（agy 規格在 2026-12-10 對話：data/pokemon-ja-en.json＋resolvePokemonJaToEn，只進 ebayQueryName）；七龍珠 FB11-121 SCR 重複待查。

## 上一張／下一張稀有度、分享連結開卡（2026-12-10，PR #138 已合併 4f32ef5，Worker 8426dd9c，未跑 kv-snapshots）
- recs-nav 稀有度自成一行，長的只在空格處換行；320 寬測中日韓英最長組合不溢出。
- 分享連結 `/?game=&card=` 沒帶系列：navigation-state restore 先讀 /api/cards/:id 的 seriesId／region 再開卡表，不再載預設最新日版系列。正式站驗 sm7-107 → region=US&series=sm7。

## 手機巡檢修正與 agy 討論小修（2026-12-10，PR #137 已合併 2bc37bd，Worker f797fd24，未跑 kv-snapshots）
- 手機測試員回報：底部導覽不蓋首頁、同系列上下張標題、傾斜卡片／無標記翻譯、詞中不斷行、插畫單數、航海王多餘「•」。
- 在遊戲頁搜尋＝跨遊戲：網址不帶舊 game/series/region；side-nav `sideState(view,hasResults,searching)` 有搜尋結果時是 results。
- 版本選單 TW 在航海王顯示「亞洲日文版」（index.html render()）。
- `/api/ebay-listings` 擋 isBot UA 與跨站（Sec-Fetch-Site）→403；Edge Cache 3 小時。正式站驗：bot/cross 403。
- 航海王卡圖代理逾時 8 秒；重測未快取圖都 200，502 是偶發，不是官方封鎖 Cloudflare。
- 滑動換卡加 touchcancel、邊緣 32px。iPhone 只做過 Playwright WebKit 假觸控測試，未真機。
- 待辦（agy 討論的較大項）：日版寶可夢 eBay 用英文名對照（不寫 name_en）；遊戲王 Coming Soon 佔位圖（固定 40,067 bytes）排除與詳細頁切換印刷；KV 配額寫前先讀。

## 手機滑動與 eBay 點了才查（2026-12-10，#134 #135 #136 已合併上線，最後 Worker f69ac1f6）
- 手機詳細頁：「你可能有興趣」整區、卡片列、插畫列、任何可橫向捲動區塊左右滑不換卡；上一張／下一張靠上對齊。
- 手機測試員：cardseek-testers 新 brief `briefs/cardseek-full.md`（全站＋滑動），run 48454592659，tom（iPhone SE）／amelie（Pixel 7），30 條回報，報告在 `~/Documents/cardseek-testers/runs/48454592659/`。iPhone（WebKit）工具只送 pointer 不送 touch，滑動換卡要真機確認。
- eBay 全站 429（額度用光，疑似爬蟲開卡片頁自動查）：改成點「查 eBay 掛單」才查。
- 修了 flaky 測試：hot-cards 的 generatedAt 毫秒含 99 會誤判。
- 未處理：航海王圖片代理 502、切遊戲後搜尋殘留 OP-18 篩選、底部導覽蓋住首頁內容、1/1 時仍顯示上一張、「傾斜卡片」未翻譯、詞中斷行。

## KV 免費方案寫入上限（2026-12-10，PR #133 已合併 0347de0，已上線 Worker 08fa96ee）
- Cloudflare 通知 12-09 UTC KV put 超過每日 1,000 次。主因推測是 eBay／鑑定價每日配額計數每 10 次或每 1 分鐘寫 KV；改成每 50 次或 30 分鐘。
- 未改：鑑定價結果 KV 快取、eBay token、last-good。若再收到通知，下一步處理鑑定價 KV 快取（已有 Edge Cache）。
- #133 的 read-api.mjs 換行被整檔改成 CRLF，已在後續 commit 還原原本的換行，程式行為不變。

## 正式站巡檢與中等問題（2026-12-10，PR #132 已合併 aab5404，已上線 Worker 57138680，未跑 kv-snapshots）
- agy 唯讀巡檢約 22 頁、五語系、1280／375。修了：語言選單被卡片側板蓋住、同稀有度標題缺系列名、關於／隱私／資料來源／權利頁五語系翻譯（i18n.js 文字節點翻譯，不改 index.html）。
- 未修（資料問題）：日版寶可夢卡約 96% 缺 nameEn，eBay 四格不查；遊戲王 89631139 聚合 89 印刷、Konami ciid=18 回 Coming Soon 佔位圖、遊戲王沒有價格快照；深連結背景系列待 PR #114。
- 小問題未修：英文「1 more illustration sets」單複數、英文 `<title>` 未翻、稀有度「無標記」未翻、參考價與走勢最新值差幾元、航海王搜尋卡片多一個「•」、375 寬折疊區塊寬度不一。
- 本週 Claude 省額度：工作先交 agy，Claude 週額度 12-14 22:00 重置。

## 品相分格價格設計（2026-12-09，ADR 0063，PR #129 已合併 ca1ee5b；#127、#128、#129 一起 `wrangler deploy` 版本 3d791338，未跑 kv-snapshots；正式站 API 四格與 CNY 匯率已確認）
- 12-09 PR #131 已合併 ebe5ce3，`wrangler deploy` 版本 13e2cf26：走勢圖左邊留白依 Y 軸標籤字數加寬（8 位數韓圓不再被切，本機用假匯率實測）；「這套還有 N 組插畫」小卡間距 10px（主整組展示仍無縫）。
- 12-09 agy（gemini-4-hydrogen-high）審 #127～#129 上線後程式，6 點：修 3 點（PR #130 已合併 3296da6，`wrangler deploy` 版本 829d698f）：小價錢不顯示 ¥0、備用匯率不存一天、eBay 查詢時間跟語系。不修：中位數過濾在多數壞價時失效、走勢圖未另過濾（主庫已清）、收藏／面交維持 NT$（使用者自填台幣）。未驗證：韓文高價卡走勢圖 Y 軸可能被切。

- 站長要「每品相一格」：裸卡 A≈、B≈、PSA10、BGS10，加上現有不分品相的市價。掛單價可以用，但要標明；日本 A/B 卡在店家授權前，用 eBay 品相近似。
- eBay API License 原文已讀到（https://developer.ebay.com/join/api-license-agreement）。第 119 項禁止用 eBay 內容「suggest or model prices」，第 69～73 項禁止推導平均成交價。**所以不能從 eBay 掛單算中位數**。每格改為顯示「eBay 依價格排序的第一筆真實掛單」，運費並列，點擊連到該筆。
- SNKRDUNK 不爬（站長 12-09 討論後未授權實作）；日本 A/B 只能等店家授權；付費成交 API 不用。
- 12-09 已實測（正式金鑰、暫時預覽、未部署）：篩選欄位都有，但一張卡要查 3 次；裸卡最便宜幾筆多是貼紙／金屬卡等垃圾，需標題黑名單；BGS10 很少。細節在 ADR 0063「實測結果」。下一步：照 ADR 實作。PR #127（多幣值）、#128（怪價格）仍待合併部署。
- 12-09 已實作：卡片頁 eBay 區塊改成四格（裸卡 A≈、B≈、PSA 10、BGS 10），每格是過濾後最便宜的一筆掛單＋展開 5 筆；只有日版卡號的卡改查日文版。每日 eBay 額度一張卡扣 3；12-09 站長同意把 `EBAY_DAILY_LOOKUPS` 預設調到 3000（≈1000 張卡，eBay 預設上限 5000）。細節見 ADR「實作」節。

## 怪價格與匯率正確性（2026-12-09，PR #128 已合併）
- 起因：拉魯拉絲日版 SV1S-083 對照表出現 NT$1。TCGdex 轉來的 Cardmarket `trend` 是 €0.02（最低賣價 €9、平均 €10.76），兩週內從 €14.54 掉到 €0.02，€0.02 是 Cardmarket 最低價格單位。TCGplayer 沒有這個問題。
- 修：`providers/tcgdex-pricing.mjs` 解析時 `trend` 低於同筆 `low` 的 10% 就不存成市場價（普卡兩者都在 €0.02 不受影響）；前端 `versionPriceTable` 和 index.html `marketBlock` 補上 `plausibleTwdFilter`。
- **主庫已清**：`price_snapshots` 刪 56 列（47 張卡，全部 €0.02、低於該卡 60 天中位數 10%），備份在 `private.price_snapshots_bad_trend_20261209`。還原：從備份表 insert 回去。卡牆的參考價要等下次 kv-snapshots 排程才更新。
- 匯率：即時匯率（open.er-api）跟歐洲央行交叉核對，日圓、美元、韓圓、人民幣都在 0.2% 以內。`exchange_rates` 表停在 12-03（寫入者已停用），kv-snapshots 卡牆換算用它；改成表超過 36 小時就抓即時匯率（不寫回資料庫）。
- 抽查 12 張日版卡：主庫快照與 TCGdex 原始趨勢價完全一致。`npm test` 1428/1428。

## 價格依語系換幣值（2026-12-09，PR #127 已合併）
- 日文顯示日圓、英文美元、韓文韓圓、簡中人民幣；繁中完全不變。漲跌顏色全站維持紅漲綠跌。
- `i18n.js` 新增 `makeMoney`／`loadRates`：非繁中時同步讀 `/api/exchange-rates`，存 localStorage `cardseek-fx` 一天（缺該幣別就重抓）；抓不到匯率就照舊顯示 NT$。各檔案用 `localPrice(v,tight)`（退回版在 `t()` 旁，測試替身在 `test/helpers/t-stub.mjs` 的 `localPriceStub`）。
- 換掉的地方：詳細頁頭條／其他平台／各版本價格與對照表、卡牆參考價、首頁漲跌榜與大獎、價格走勢（數字、座標軸、鑑定卡表）、index.html 行情列。收藏頁、面交計算機整段還沒翻譯，維持 NT$。
- 字典裡寫「新台幣」的 8 句改成各語系幣值（円／USD／원화／人民币）。Worker 匯率補抓 CNY（`providers/read-api.mjs`）；**部署前簡中仍顯示 NT$**。
- 本機 4321 代理實測日／英／韓詳細頁與日文首頁正常；`npm test` 1426/1426。拉魯拉絲對照表有一筆 NT$1（日文 ￥5）沒被 `plausibleTwdFilter` 濾掉，是舊問題，未處理。
- 合併後 `npx wrangler deploy`（純前端＋Worker 匯率，不跑 kv-snapshots），再看簡中是否出現 ¥。

## 詳細頁重排＋整組展示＋加寬側板（2026-12-09，PR #126 已合併 7b24a27，已上線 Worker 90b33e44）
- 使用者看卡主要看：彈數、稀有度、價格、你可能有興趣；嫌右欄冗長。另要求拿掉「並排看最有感」，加整組展示，參考實體壓克力擴圖展示框。
- 擴圖不做 AI 外擴（等於散布寶可夢插畫衍生作品）；改用每張卡圖放大＋模糊的 CSS 背景層互相銜接（`.strip-bg-layer`，背景放大到 210% 避開銀框），不產生新圖。
- 右欄：`.detail-key-facts`（系列・卡號・稀有度，跟選中版本）→ 價格 → 你可能有興趣 → 卡面文字 → `<details class="dpanel-more">`「版本與資料來源」。價格內 eBay／鑑定／網購／賣場連結收進「更多行情與賣場連結」折疊。
- 修：`detailNumber` 美版顯示日版卡號（卡號字首不同才改用選中版本，`039/165` 仍保留完整寫法）、稀有度依代碼去重、「這套還有 N 組插畫」副標。
- 實作 agy（gemini-4-neon-high），Claude 驗收並調整背景彩度、加價格折疊、修卡號規則。截圖 `.claude/shots/detail-showcase/`（腳本在 scratchpad `shoot-detail.mjs`，用 design-preview 4300）。
- 之後改過兩版：置中三欄大視窗（1268305）、v3 版面（9305a93：卡名＋系列／卡號／稀有度膠囊＋單一主價格置頂，次要價格全折疊）。使用者嫌置中大視窗蓋住卡牆。
- **最新：加寬側板**（Claude 與 agy gemini-4-hydrogen-medium 討論後的推薦）。拿掉 `wide` 模式，`detailMode()` 只剩 panel／page。≥1200×600 時側板寬 `clamp(700px,56vw,980px)`，板內兩欄：左邊放卡圖、版本、動作；右邊依序放卡名、膠囊、主價格、你可能有興趣、走勢、其他。開板時左側系列欄暫時收起（`--side-w:0`），卡牆在 1280／1440／1920 寬都留 3 欄，換卡時卡牆跟著捲動並標出選中的卡。連圖卡標加右側留白，避免文字黏在一起。截圖：`panel-*.png`、`panel-ralts-*.png`（腳本在 scratchpad 的 `shoot-panel.mjs`、`shoot-ralts.mjs`）。
- **左欄空白改成「各版本參考價」**（agy 同意）：寬側板裡版本切換改成直列，每列是「版本＋參考價」，下一行是系列代號與發售日（`fillVersionPrices`，資料用 market.versions：先取市場價，沒有才用掛牌價）。選中的版本如果和頭條主價格同地區，就改成頭條那個數字，兩邊不會對不上。手機和 1000–1199px 不變（`.vs-price`／`.vs-sub` 隱藏）。繪師資料不在卡片 API 裡，沒放。
- 怪價格過濾 `plausibleTwdFilter`：低於同卡所有價格中位數的 3% 就不顯示，套用在頭條主價格、其他平台那一行、各版本價格。只有一筆價格時無從比較，照常顯示。拉魯拉絲日版 Cardmarket NT$1 已經不會出現；切到日版時頭條改顯示「美版 Cardmarket NT$918」。
- 還沒處理（HCI 檢查列的）：「價格 ↓」字樣容易被看成排序、手機整組展示太小、走勢控制項太多。已部署 `npx wrangler deploy`（純前端，未跑 kv-snapshots），正式站拉魯拉絲 1440 截圖確認：加寬側板、各版本參考價、NT$1 已濾掉。
- 已接手（見上方「價格依語系換幣值」）：價格依語系顯示對應幣值。匯率查過：Worker 每天抓 open.er-api（JPY USD EUR KRW HKD，缺 CNY），前端只拿到 amountTwd 沒有匯率。漲跌顏色：使用者 12-09 決定全站（含英文版）維持紅漲綠跌，只換幣值。另外 `exchange_rates` 表停在 12-03：寫入者是已停用的 Render `server.mjs`，kv-snapshots 用的是這張表。

## 美版插畫稀有卡連結日版（2026-12-09，ADR 0062，PR #125 已合併 3a6994a，已上線）
- 起因：使用者問美版拉魯拉絲 sv1 211 為何沒有日、台版。原因是美版寶可夢卡（20,775 張）從不連結（ADR 0001），美版重新編號，卡號不能證明同卡。
- 規則：AR↔Illustration Rare、SAR↔Special Illustration Rare，且繪師相同、寶可夢相同（圖鑑編號；任一邊缺時用中文名），日版候選唯一才連。一般稀有度不連（卡圖會重複使用）。
- **主庫已寫入**：`private.link_pokemon_us_jp_art`（migration 20261209120000，已套用）；763 張連 711 張，重播零異動，抽樣 25 張全對。跳過的 52 張（Ogerpon 四面具、地區型喵喵、兩張皮卡丘 ex、噴火龍 ex、葉伊布、2 張美版鯉魚王共用一張日版等）列在 `link-report.json`（在 scratchpad，不進 git）。還原：美版卡 `canonical_id` 改回自己的 id。
- 實作：agy（gemini-4-neon-medium）寫 provider、腳本、migration、ADR、測試；Claude 驗收並修了詳細頁的問題：直接開美版網址時，前端系列清單還沒載入，會顯示「系列待補」，麵包屑也顯示「pokemon」。改成卡片 API 附上 `printingSeries`，麵包屑改用 API 的 game 物件。
- 已部署：`npx wrangler deploy` 版本 c32fe3f8（未跑 kv-snapshots）。正式站直接開 `?card=pokemon-pokemontcg-sv1-211` 確認過：系列顯示「朱／紫（美版・sv1）」，麵包屑為「寶可夢 › 美版 › 朱／紫」，版本切換有日版、台版、美版。

## 多語第一階段（2026-12-08，PR #120 已合併 a1aad53，已上線）
- 計畫 `docs/I18N_PLAN.md`。做了：`i18n.js`（同步載入，語系存 localStorage `cardseek-lang`，換語言重新整理）、`/locales/{zh-TW,ja,en,ko,zh-CN}.json`（809 鍵）、頁首 🌐 選單；頁首、底部導覽、目錄、首頁各區、卡表、詳細頁介面文字。
- 設計：字典的鍵＝繁中原文，`t('共 {n} 張',{n})`；繁中不載字典、畫面不變（與 main 逐頁比對可見文字與 aria 屬性一致）。靜態標記用 `data-i18n`／`data-i18n-attr`。各檔案內有退回版 `function t`（vm 測試沒有 i18n.js）；測試替身在 `test/helpers/t-stub.mjs`。
- 首頁 h1 不能加 data-i18n：`providers/seo.mjs` 的 HERO_H1 靠原標記換卡名；改由 i18n.js 直接翻 `.hero-intro h1`（鍵寫在 `scripts/i18n-keys.mjs` 的 EXTRA_KEYS）。
- 加字串後跑 `node scripts/i18n-keys.mjs` 重寫 zh-TW.json；`test/i18n.test.mjs` 會擋五語系鍵不一致、佔位符遺失。
- 分工：字串抽取 agy（A 包 claude-opus-5-5-medium，途中 Claude/GPT 群組額度用完 429、Claude 補完；B、C 包 gemini-4-neon-high），翻譯 gemini-4-neon-high，Claude 抽查官方譯名與簡中用語、修英韓 `{sep}` 雙空格與外語大標斷字；gemini-4-hydrogen-high 唯讀審查無發現。
- 截圖 `.claude/shots/i18n/{lang}-{home,card}-{1440,375}.png`（不進 git），20 張自動檢查無橫向捲動、無 <12px 字、無按鈕溢出、無 JS 錯誤。`npm test` 1411/1411。
- 已知未做（照計畫屬後續階段或刻意不動）：卡名、系列名（第二階段）；API 回的中文錯誤訊息（例「找不到這張卡」）、熱門搜尋範例（皮卡丘等搜尋詞）、頁尾、關於／隱私／收錄狀態、收藏頁內部、幣值 NT$ 與紅漲綠跌（第四階段）；網址子路徑、hreflang（第三階段）。非繁中時字典用同步 XHR 載入（第三階段改由伺服器依網址內嵌）。
- 合併前要使用者看截圖同意；合併後 `npx wrangler deploy`（純前端，不跑 kv-snapshots）。

## 按鈕分級統一（2026-12-08，PR #121 已合併 a388651，已上線）
- 只改 `look-v2.css` 檔尾「按鈕分級統一」一段：漏網次要鈕（複製缺卡清單、其他版本、選系列、詳細頁頂列、側欄更多世代）補成白底膠囊＋淡框＋紙片陰影；系列分頁與版本膠囊統一凹陷底、選中白底＋1.5px 墨框。
- 另修 #120 的 CI：語言選單焦點框改 2px 墨色，桌機首頁深色頂欄用 #F6F1E6（`scripts/beta-browser-smoke.mjs` 本機通過）。
- 第二批（PR #122 已合併 bdd960d，`wrangler deploy` 版本 34a95d49，線上量過六類按鈕樣式正確）：帳號鈕、Google 同步鈕補紙影；首頁輪播箭頭由深色實心改白底次要鈕；收藏頁「全部收藏／願望單／可換」底線分頁改選擇膠囊（14px）；價格走勢分段鈕選中加 1.5px 墨框、未選字重 500（同 `.view-switch`）；放大工具列仍是深色底，只改膠囊形＋14px/600。截圖 `.claude/shots/buttons2/`。`.view-switch`（卡表分組／清單切換、詳細頁版本切換）是 14px 圓角分段控制，刻意保留不同形狀。
- 按鈕四種角色（ADR 0061，PR #123 已合併 1372c54，`wrangler deploy` 版本 b7c107d1，線上量過價格分段鈕方角、均線開關凹陷、無 JS 錯誤）：使用者要功能一眼分得出來，放棄分段切換改膠囊；反過來把價格走勢 `.ptl-seg` 改成跟 `.view-switch` 一樣的方角凹槽。截圖 `.claude/shots/segment/`。agy 複查後補：價格走勢版本／均線／「從這天開始比較」改選擇膠囊（未選平貼凹槽底）；`.ptl-retry`、`.sync-google-btn` 改次要動作；卡片文字「原文／翻譯」`.text-switch` 改方角分段；ADR 補選中態、開關鈕歸類、狀態色、分段切換選項數四條規則。
- 按鈕分級第三批（PR #124 已合併 45c4457，`wrangler deploy` 版本 9c52d660，線上 1440／375 量過、無 JS 錯誤）：agy 全站複查成立 10 條全修。同期時事日期 `.ptl-event-day` 改選擇膠囊；面交計算機 `.tc-*`、`.copy-list-close`、`.sync-btn` 一般鈕、`.ptl-ext-link`、側欄「顯示更多」改次要動作；同步提示按鈕改膠囊；語言選單 600 字重＋桌機滑過；補按下／滑過／焦點框。注意：`test/target-size.test.mjs` 要求 `:hover` 只能放在 `@media (hover:hover) and (pointer:fine){` 區塊內（要加寬度條件就巢狀）。截圖 `.claude/shots/buttons3/`。
- 12-08 使用者同意後 #120、#121 依序 squash 合併，`npx wrangler deploy` 版本 9e33ee0b（純前端，未跑 kv-snapshots）；線上查過繁中／日 375／英的詳細頁：語言選單、翻譯、2×2 按鈕正常，無 JS 錯誤。

## 詳細頁「你可能有興趣」分區推薦（2026-12-08，agy swarm 實作、Claude 驗收，分支 `related-sections`）
- 使用者要 YouTube 式相關推薦：對稱卡圖、同稀有度、同系列、上下張。預覽 `docs/design-previews/redesign/card.html`（本機，不在 git）使用者已說「照這版做」。
- **主庫已寫入**：`scripts/fill-pokemon-art-meta.mjs --apply` 給 1,157 張寶可夢插畫類稀有度卡（AR/SAR/CHR/CSR/SA，tcgdex 有 id 的日版／台版）加 `metadata.art`（畫家、圖鑑號、evolveFrom、stage、nameLocal）。官方台版（pokemon-official-tw-*）沒有 tcgdex id，沒有畫家資料。API 直接讀主庫，不需要跑 kv-snapshots。
- 分區：上下張（meta.prev/next）、同一組插畫（strip，含目前這張 current:true）、這套其他組插畫（set-strip）、社群公認對卡（group，同地區優先，日台同層，美版最後）、同稀有度（same-rarity，取代 auto）、同卡其他版本（same-name）。
- 「同一組插畫」規則＝同系列＋插畫類稀有度＋同畫家（不要求進化或連號）。理由：全寶可夢 91 系列實測，舊的「進化線或相鄰卡號」規則漏掉三神鳥 105/107/108、喵喵三張、索財靈＋賽富豪ex 等；agy 與 Claude 交叉逐張看圖後，真的接成一幅圖的約一半，所以文案只說「同一位畫家畫的，並排看最有感」，不宣稱一定連成一幅圖。HR（CG 工作室金卡彩卡）排除。
- 驗收中順手修：推薦卡全部沒圖（舊版就有，沒查 card_images）、台版卡被當日版（正式站卡片物件 id 是台版但系列是日版）、日版頁出現美版對卡、`.rec-art-missing[hidden]` 被蓋掉。
- 拉姆／雷姆（Union Arena EX17BT，已收錄在第二個資料庫）：看圖配了兩對加進 `data/card-related-groups.json`——簽名特寫 REZ-2-006-p2（SR★★）＋REZ-2-009-p1（R★★）、天使翅膀 REZ-2-005-p1（R★）＋REZ-2-008-p1（U★）。解析腳本連不到第二個資料庫，所以成員可直接寫 `cardId`；只把這兩組合併進 `card-related-resolved.json`，沒有整份重跑（整份重跑會因資料庫變動改掉 4 千多行，要另外看）。
- 上下張支援帶前綴卡號（Union Arena `EX17BT/REZ-2-009` → 008／010，只認同前綴）；4 個被轉成 CRLF 的檔案已改回 LF。
- 12-08 PR #118 已合併（155382d）並 `wrangler deploy`（版本 c7db7d6b）；線上查過 sv2a-201、m6a-107、UA REZ-2-005／009 的推薦區、上下張與圖片都正常。151 測試夾具搬到 `test/fixtures/related-151-preview.json`（原 docs/design-previews 被 exclude，CI 讀不到）。
- 12-08 PR #119 已合併上線（08a4326，版本 ad11782e）：本彈大獎可切換日版／台版／美版（寶可夢）、台版／亞洲版／美版（航海王），預設日版；航海王美版卡圖加進轉送白名單。已手動跑一次 kv-snapshots（只跑 pack-prizes）。
- 下一件大事：整站多語，見下一節。
- 測試 1398/1398。截圖 `.claude/shots/recs/live-*.png`（不進 git）。

## 價格快照 11-21 後沒跑完過一輪（2026-12-03 晚，Claude 查明，使用者去停 Render）
- 症狀：寶可夢美版舊系列參考價停在 11 月中。美版 printing id ≥ 56400 的 16,779 張有 9,098 張最新快照超過 7 天；id < 56400 只有 61 張。
- 原因：一輪約 31k 張、每秒 1 張，要將近 9 小時；GitHub Actions 每次 5 小時，從頭開始的那輪都停在 `2:56xxx`，必須靠下一次續跑。
  - 11-22 到 11-25：Render 免費額度用完被暫停，背景工作還沒搬到 GitHub Actions。
  - 11-26 到 11-30：DB_SIZE_BRAKE 讓好幾輪暫停。
  - 12-01 起：Render `cardscope`（srv-da8eanrtqb8s739vcosg）因月額度重置自動恢復，每次 commit 到 main 都會自動部署。每次重啟，`server.mjs:1468` 都會再開一輪快照，跑幾百張就被下次部署中斷（`catalog_sync_runs` 裡一堆 `INTERRUPTED 0:8xxxxx`），蓋掉 GitHub Actions 的續跑位置。
- 處理：使用者 12-03 20:43 已在 Render 後台暫停服務（suspenders: user，已確認）。正式站全走 Cloudflare。當時 GitHub Actions 那輪已從 `2:56353` 續跑進入舊系列段。
- 停用後要做：觀察 1–2 天，看 `catalog_sync_runs` 是否出現 `completed`，舊系列（例：ex1）的 `max(snapshot_date)` 是否往前推。仍跑不完時，再改成最久沒更新的卡先查。
- 2026-12-04 10:00 複查：**沒恢復**。暫停後沒有任何新的 price-snapshot 紀錄；最後一筆是 12-03 20:02 Render 開的那輪（cursor `2:57869`，Render 停掉時卡在 running，最後快照寫入 20:42，心跳已過期不擋下輪）。GitHub Actions 的 `5 */6`（UTC）排程在台北 12-04 01:05、07:05 都沒觸發（之後只跑過 catalog-sync、tcgapi-pricing），沒有 completed。舊系列 last 仍 11-21（xy3 11-25、sm4／swsh5 11-28）；id≥56400 過期 9,033 張（原 9,098），id<56400 71 張。20:43 後無 `0:8` INTERRUPTED，Render 仍 suspended。下一步：手動跑一次 workflow_dispatch price-snapshot 確認能續跑，或改最久沒更新的先查。
- 真正主因：GitHub 大量略過排程（background-jobs 每天只觸發 4–11 次），price-snapshot 一天約只跑一次 5 小時；續跑窗口又只有 12h，所以每天從頭開始。**PR #107 已合併（9d36861）**：TIME_BUDGET 時 workflow 自己 `gh workflow run ... -f job=price-snapshot` 接力；續跑窗口改 48h。12-04 10:20 手動觸發 run 47250793810（catalog_sync_runs id 446），前一筆 445 已被標 INTERRUPTED 接手。
- **PR #108 已合併（8878cec），migration `20261204100000_price_snapshot_stale_cards` 已套用正式庫**：每次 run 先查最新快照超過 7 天的卡（最舊優先，RPC 每頁 1000 列），不推進 cursor；排程每天約 33 → 11 次、避開整點（catalog-sync `23 2,8,14,20`、price-snapshot `11 */6`、price-archive `37 3,15`）；快照與封存各自 concurrency 群組。套用當下符合 9,060 張。run 446 仍是舊程式，下一次（接力或排程）才用新程式。
- **PR #109 已合併（ee7d5b2，agy 實作）**：伺服器測試改用 `test/helpers/test-server.mjs`（PORT=0），`npm test` 不再偶發失敗。
- **PR #110 已合併（05c8e0e，agy 實作、Claude 驗收），Worker baa55fe0**：`/api/catalog/health` 存 KV `snapshot:catalog-health:v1`，24h 內直接回、過期先回舊的再背景重算。原本重查詢 `catalog_health_snapshot_v2`（19 秒）佔主庫硬碟讀取 51.6%。部署後 12:06 打一次寫入 KV，pg_stat_statements calls 647 → 648；之後應約每天 +1。
- **2026-12-06 14:40 複查：已恢復。** 接力生效：446（TIME_BUDGET 12-04 15:21）→ 自動接力 447 completed 15:38，跑完一輪；下一輪 456（12-05 23:30）→ 458 → 460 completed 12-06 11:11，兩次自動接力。美版 20,775 張中過期 7 天 271 張（12-04 早上 9,104），5,897 張從沒有快照：12-06 查明是 ADR 0042 的設計，參考價低於 0.5 USD／EUR 的卡不存（例：sv1-1 榛果球 €0.04）；詳細頁照常即時顯示價格，但收藏估值、參考價排序讀快照，這些卡顯示無價；12-07 使用者決定維持現狀，不加「低於約 NT$16」標示。health RPC calls 仍 648：沒人打完整的 `/api/catalog/health`，KV 過期也不會重算，比預期的每天 +1 更省。
- **PR #112 已合併，Worker 76c5a8dc**：`wrangler.toml` 開 `[observability]`（Workers Logs）。起因是首頁本彈大獎／熱門排行偶發同時讀取失敗，當時 Supabase 無 5xx、Worker 無記錄可查。之後再發生就到 Cloudflare 儀表板 Workers → cardseek → Logs 查。
- **PR #111（12-04 下午，主庫已寫入）卡片中文名再補 2,602 張**：①卡圖 dHash 比對（新 `scripts/match-pokemon-names-by-art.py`，門檻 d1≤40、差距≥30；同卡 p95 32、不同卡最小 86）→ 字典 en +560、ja +262，寫入 2,017 張 ②美版台版有譯名的形態／光輝／XY 超級 180 張 ③七龍珠跨版本（TW 名單與日文漢字相同者可當供名）205 張。寶可夢 54,243／56,924（剩 JP 1,048、US 1,633，多為 Dark／Light、Team X's、道館主人卡等台版沒出的），七龍珠 4,570／4,627。Weiss 5、航海王 2 張是英文限定宣傳卡，不處理。證據 `docs/evidence/*-20261204/`。
- **12-07 查「三個遊戲資料沒更新」（只讀，正式庫未改）**：
  - Weiss（只收芙莉蓮，ADR 0034）：同步每 72h 正常，751 張＝官方總數，沒新卡，沒問題。
  - 排球少年：同步正常但**官方 11 月底重編卡片 ID**，同步用官方 ID 當主鍵，11-28 把 362 張當新卡寫入 → 1,075 列中 337 列是舊 ID 重複（卡號＋稀有度與官方新 ID 完全相同，每張卡在網站出現兩次）；另 6 個 ID（haikyuu-1225～1230）官方改指 HV-P04-001～004，庫裡仍是 HV-D04-008～013。計畫 `docs/evidence/haikyuu-id-renumber-20261207/plan.json`：刪 337、改 6（含 printings），完成後 738＝官方。收藏有存卡名快照，刪舊 ID 後清單仍顯示，點開會讀不到（第二庫 collection_sync 沒權限查，不知道有沒有人收）。**12-07 使用者同意，已完成**：備份 `backup-before-delete.json`（343 卡＋343 printings）→ 刪 343（cascade printings）→ 用同步轉換函式產生官方 6 列（1225～1230 = HV-P04-001～004）SQL 寫回（系列中文名手動加進 aliases／search_text）。現在 738 張＝官方、0 重複、0 不符、738 printings 都有圖；正式站 HV-P04 290 → 148 張。程式修正 **PR #113 已合併（fa8643f，只影響 GitHub Actions 的同步，Worker 不用部署）**（`splitRenumbered`：新 ID 的卡號＋稀有度已在庫就只回報 `metadata.renumbered`；只套排球少年、芙莉蓮，七龍珠同號同稀有度有 2,345 組不能套）。
  - Union Arena：**沒有自動同步**，只能手動 `scripts/import-union-arena.mjs plan-new／apply`（上次 12-02）。12-07 plan-new 試算：官方多 3 個系列 217 張（ウマ娘 UA59BT 178、UA59ST 27、NEW CARD SELECTION ヒロアカ 12），計畫 `docs/evidence/union-arena-plan-new-20261207/plan.json`。**12-07 已 apply** 217 張；`browse_refresh_keys('union-arena')` 經 PostgREST 一次跑會逾時，改分開呼叫 `browse_refresh_keys_build` → `_publish`（gen 8，11,652 張）。正式站三個新系列可瀏覽、官方圖 200。之後新彈仍要手動 plan-new／apply（沒有自動同步）。kv-snapshots 已手動觸發 catalog-coverage、sitemaps（run 47760671372，成功；關於頁總數 94,534 → 94,414）。
- **12-07「解決現有問題」**：
  - catalog health KV：**不是 bug**。過期後第一個請求先回舊資料、背景重算（12-07 05:17 UTC 已重算）；前面寫的「KV 過期也不會重算」是錯的。
  - 深連結 `/?game=…&card=…` 背景開預設最新系列（日版 M6a）、網址被改寫成 m6a：**PR #114（未合併，等使用者看截圖）**。`restore()` 先讀 `/api/cards/<id>`（不帶 open=1）拿 seriesId 當進入系列。本機 1440／375 確認過背景變美版 151、網址 `region=US&series=…sv3pt5`；`npm test` 1387。合併後要 `npx wrangler deploy`（純前端，不跑 kv-snapshots）。註：先試過讓詳細頁發事件，但正式頁面載入時詳細頁比 restore 更早開、卡片 API 在本機代理要 5 秒，時序不穩，放棄。
  - 漲幅榜與詳細頁數字對不上：**不是 bug**。漲幅榜比兩筆快照（卡片上有標日期，例 11/21→12/06），詳細頁是即時價比「近 7 天」，區間不同。另：水伊布 Jungle 12 Cardmarket holo 11-21 €5.69 → 12-06 €33.88（+495%），可能是來源前後口徑不同（推測，未證實）。
- 待確認：約 15:20 這輪 TIME_BUDGET 後，是否自動出現下一個 workflow_dispatch run（第一次實測接力）；之後 `completed` 出現、ex1 等舊系列 last 推到 12-04。

## 對標第 4 批（2026-12-03 開工，Claude 排序、agy 實作）
- 核對：#4 寶可夢參考價排序**已存在**（寶可夢系列頁排序選單會出現「參考價從高到低／低到高」），跳過。#2 原有「還缺 N」只篩已載入的 48 張。
- 建議順序：E1 缺卡清單＋複製 PTT／LINE 文字（#2＋#3）→ E2 願望單／可換（收藏加狀態欄位，同步格式要改）→ E3 購入成本＋總值曲線 → E4 匯入 Collectr／PriceCharting CSV（要先拿樣本）→ E5 面交計算機。#2 的「批次勾選」先不做（卡牆已有一鍵加減）。
- **E1 已上線**（12-03 站長看截圖同意；PR #99，Worker 6607bd6f，純前端沒跑 kv-snapshots）。截圖 `.claude/shots/pack-e1/`（不進 git）。agy gemini-4-neon-medium 實作，Claude 補異圖標示。正式站 OP-18 複製缺卡清單 152 張完整、來源網址正確；`npm test` 1339。未測：真手機剪貼簿權限、超過 30 頁（約 1,440 張）的系列會被截斷。主控台仍有卡圖 NotSameSite 錯誤（既有問題，見 P1-A）。
- **E2 願望單＋可換：已上線**（12-03；PR #100，Worker 86981e66，純前端沒跑 kv-snapshots）。站長從 5 版預覽（`.claude/shots/ux5/`）選 V2：分類改標題下方底線頁籤、「徵／可換 ×N」為卡圖左下角標（左上留給異圖）、摘要跟著分頁、可換張數改 − ＋ 加減鈕（走 `setTrade`）。正式站實測頁籤、摘要、角標、加減鈕、同步項目驗證都對，測試卡已清。未做：願望單／可換分頁的參考總值仍是整個收藏。截圖 `.claude/shots/pack-e2/`。收藏加選用 `wish`（可數量 0）／`trade`；伺服器存 jsonb 不用改資料庫，但 `normalizeSyncEntry` 原本會把數量 0 整包 400，已改。Claude 修 `syncSig`：只在用到新欄位時才變（否則上線後所有舊收藏會重新蓋時間）。agy gemini-4-neon-high 實作；`npm test` 1352；本機實測同步驗證、寫回、收換文字都對。已知：快取舊版 JS 的裝置會在本機略過數量 0 的願望單直到重新整理。
- **CI 已轉綠**（PR #101，Worker bfd9b1f4）：skip-link 焦點框改深色＋金外圈；煙霧測試跟上 #96 的「導覽不自動跳出」與 E1／E2 管理選單。`npm test` 偶發一項 hot-cards 失敗，重跑即過。
- **E3 購入成本＋總值走勢：12-03 已上線**（PR #102，分支 `pack-e3-cost-history`，截圖 `.claude/shots/pack-e3/`）。選用欄位 `cost`（一款總成本，整數 ≤1,000 萬），syncSig 只在有成本時才變；ⓘ 顯示成本、各來源帳面損益、總值走勢（localStorage `cardscope-value-history`，只存這台裝置，最多 400 天，不進備份不同步）。預覽代理放行唯讀 POST `/api/prices/reference`。agy gemini-4-neon-high 實作；`npm test` 1362。同意後合併＋`npx wrangler deploy`（純前端，不跑 kv-snapshots）。
- **E4 匯入外部 CSV＋E5 面交計算機：12-03 已上線**（PR #105，Worker 81226bfb，純前端沒跑 kv-snapshots）。E4：`parseImport` 認得 Collectr／PriceCharting／一般 CSV，逐列 `/api/search` 比對（並行 2、同名去重），鑑定卡記 SLAB，不匯入成本；欄位格式**未用真實匯出檔驗證**，大檔可能碰每 IP 240 次／分限流。E5：管理選單「面交計算機」，同一價格來源內比較，有一邊沒該來源價格時顯示「無法比較」。冒煙測試管理選單清單已加「面交計算機」。`npm test` 1375。截圖 `.claude/shots/pack-e4e5/`。
- **手機 AI 測試**：公開 repo `cook1e0728/cardseek-testers`（mobile-agent-testers 範本），brief `briefs/cardseek.md`，web 使用者 tom（iPhone SE 320）／amelie（Pixel 7）、haiku、測正式站，一次約 US$0.08。重跑：`gh workflow run agent-testers.yml -R cook1e0728/cardseek-testers -f web_personas=tom,amelie -f web_url=https://cardseektcg.com -f android_personas=none -f ios_personas=none -f brief=briefs/cardseek.md -f model=haiku`，再在該 repo 跑 `bash scripts/collect.sh <run id>`。web job 固定 ubuntu-24.04（Playwright 1.58 不支援 26.04）。報告私鑰在 `~/.mobile-agent-testers/`，不可放同步資料夾。
- **#106 手機試測修正：12-03 已上線**（Worker 9f143f82）。18 條回報逐條核對後修：管理選單 ≤760px 改底部抽屜（遮罩／Esc 關、焦點還給管理鈕）；面交搜尋列加稀有度與參考價、超過 7 天標「已過期・」（台北日期）；加入後清空搜尋、焦點留在剛加入的卡（不跳鍵盤、重畫不捲動、上限時不清空）；只有過期價時寫「參考價已過期（超過 7 天），未計入」；結果列 grid-auto-rows:max-content；篩選列漸層 56px；移除鈕不折行。agy gemini-4-hydrogen-medium 唯讀審查 12 條，成立 7 條已修。**未處理**：寶可夢舊系列（DP／ex／col1）參考價停在 11-16～11-21，要查同步是否漏跑；真機 Home 條留白未看；`npm test` 偶發不同伺服器測試失敗，單跑都過。
- **已上線（12-03，#104）**：站長回報首頁右邊沒有漲幅榜，原因是右欄只在 CSS 寬度 ≥1200px 出現（Windows 縮放下常不到）。門檻改為 1024；1024–1199px 有右欄時搜尋區改單欄、兔子卡隱藏。
- **已修（12-03，#103 上線）**：站長點漲幅榜「基拉祈 V」看到「連線失敗，請稍後再試」。API 正常，判斷是手機網路瞬斷或程式錯誤被誤標。`openCard` 讀卡失敗會自動重試一次；只有真的讀不到才寫「連線失敗」，程式錯誤會顯示錯誤內容並 console.error。還沒處理的兩點：①漲幅榜 443→1,654 跟詳細資料頂部 1,406 ▼17.8% 對不上；②深連結 `/?game=pokemon&card=…` 會把背景換成日版 m6a。

## 主庫 Disk IO Budget 快見底：監測改輕量（2026-12-02 晚，Claude，PR #94，Worker e6f1b238）
- 元兇：UptimeRobot「cardseek 第二庫 (UA)」每 5 分鐘打 `/api/catalog/health`，每次跑約 19 秒的 `catalog_health_snapshot_v2`。11-30 起共 622 次、讀約 3.7 GB，佔主庫讀取約 55%。前端沒用到這個網址。
- 修法：新增 `/api/catalog/health?storage=1`，只回 storage／secondStorage 狀態；監測網址已改成它，關鍵字不變。正式站回應 0.9 秒。
- 驗證：改完後 15:15Z 查 health v2 呼叫數停在 627，不再增加。
- 第二名（約 13%）是 `browse_rarity_values`（63 次）。索引新鮮時走 `_mat`，只要 14 ms、不讀磁碟；資料一變動（觸發器寫 `browse_key_changes`），到每小時 :25 的 `browse-keys-publish` cron 之前都改走 `_live`，寶可夢一次 12 秒。facets／filtered／priced 也一樣。這 63 次主要發生在 11-30～12-02 大量匯入期間；平常索引是新鮮的，幾乎不花。已做保險（PR #95，migration `20261202150000_browse_rarity_values_stale_mat.sql`，主庫已套用）：建過索引的遊戲過期時也回 `_mat`，新稀有度最多晚 1 小時出現。第二庫沒有 MCP 權限，未套用；它是另一份額度，不急，要套時在第二庫 SQL Editor 貼上同一檔。查詢量用 `extensions.pg_stat_statements`（自 11-30 02:28Z 重置）。
- kv-snapshots 排程一天 4 次（`.github/workflows/kv-snapshots.yml`），若仍常見警告再考慮減少。

## 健檢包 C＋D 已上線（2026-12-03，PR #96，Worker a69b4050）
- 站長看過截圖同意上線。正式站驗證：詳細頁有複製鈕與賣場入口、異圖角標 9 個、canonical 與 #a11yLive 在、console 無錯誤。純前端，沒跑 kv-snapshots。

### 包 D 內容（agy gemini-4-neon-medium 實作、Claude 驗收）
- 截圖在 `.claude/shots/pack-d/`（不進 git）。
- 做了 C3 複製卡名、C4 異圖角標、C5／U9 賣場入口提前與 429 重試、C6／D4 卡名重複只顯一行與官方卡表連結、U5、U7、U8、U10、A1–A8。
- 測試 1330 全過。Claude 補修官方卡表連結的雙箭頭。
- 包 D 範圍外四項（導覽文案、手機單張兔子卡置中、標題字集、榜單縮圖 alt）已在 2026-12-03 由 agy 補做上線（PR #97，Worker cdadcfc5）；字集有測試 `test/pack-d-rest.test.mjs` 自動比對。
- 未實測：375 卡牆參考價溢位（預覽的系列沒有參考價可看，只有 CSS 測試）、手機帳號選單 sticky（手機版帳號鈕不在畫面上，只量到 header y=0）。

### 包 C 內容（2026-12-02）
- 分支 `ui-pack-cd-preview`（已 push，未開 PR）：U1 搜尋後切篩選不洗掉結果、U2 遊戲頁搜尋不帶該遊戲地區且結果不再用它過濾、U3 榜單只在首頁／漲幅只在行情頁請求、手牌卡 ≥1600px 才挑、兔子主圖 fetchpriority=high、U4 目錄失敗顯示重試、U6 導覽不自動跳出且點暗幕可關、D3 篩選範例字、O1 分享此卡只給 /?game=&card=、A1 鎖背景含頂欄底欄側欄、O3 index.html 預設 canonical／og／twitter、A4 #a11yLive＋載入更多 aria-disabled。`npm test` 1319/1319。
- 本機驗證（design-preview，前端本機、API 正式站）：遊戲頁 0 次榜單 API；寶可夢頁搜「皮卡丘」換排序仍 424 筆且不重打 /api/cards；七龍珠頁（TW）搜「芙莉蓮」100 筆（原 0）、「青眼白龍」有結果；截圖 `.claude/shots/pack-c/`（不進 git）。
- 未做：首屏大標初始 opacity:0（逐字動畫取捨，待站長決定）。A4 載入更多最後一頁焦點已修（12-03，PR #98，Worker ea85931d）：焦點移到第一張新卡；本機搜 Luffy 實測落在第 97 張，瀏覽系列路徑同一段程式未另測。
- agy（claude-sonnet-5-5-high）做到一半 Claude 群組 5 小時額度用完（429，/usage 開跑前顯示 100%，一次就用完、週額度掉一半，不可信），其餘 Claude 接手。
- **包 D 還沒做**（詳細頁、375 排版、無障礙；檔案 ui-enhancements.js、price-timeline.js 等，見 swarm-audit 第 179 行），建議 Gemini 19:57 重置後交 swarm，在同一分支接著做。

## 健檢 A 包剩餘上線（2026-12-02 17:20，agy 實作、Claude 驗收）
- PR #92 合併，Worker 31495990（`npx wrangler deploy`）。實作 agy `gemini-4-neon-medium`（Gemini 5 小時額度 24% 跑不起 swarm，使用者選單跑）。`npm test` 1316/1316。
- S3 shop-listings 不逐卡寫 KV、graded-prices 補 Edge Cache 且 no-sales 不寫 KV、graded／eBay 配額寫入節流；S4 eBay 與匯率單飛、bumpStats 冷 isolate 首筆延後、sync-status 與 SEO Edge Cache；D1 遊戲王市價用 `id=<密碼>`→`name=`；O4 sitemap 最後寫 index、二庫遊戲過濾主庫殘留列。
- 正式站實測：sync-status 第二次 HIT；Dark Magician 市價 45 筆、Trap Hole 24 筆（審核說會漏的短名卡）；health、SEO 頁、eBay 200。
- 那兩項已在 PR #93 修掉（Worker c0e4218c，agy neon-medium 實作）：搜尋別名展開共用同一份 subrequest 預算、冷啟動目錄載入計入；shop-listings 去掉跨請求佇列，間隔 1.1 秒內回 limited（RATE_LIMIT）。正式站搜 Luffy／博士／皮卡丘／OP05-119／UA58BT 正常，寶可夢有參考價。取捨：冷啟動預算被目錄載入吃掉時，該次搜尋可能不附參考價。
- 下一步：包 C（首頁效能、分享網址、核心互動）與包 D（詳細頁、375 排版、無障礙）改畫面，要先給使用者 1440／375 截圖；第 4 批對標功能等使用者排順序；WAF 要使用者設定。Gemini 5 小時額度 19:57 重置後可用 swarm。

## E3 UNION ARENA 增量同步（2026-12-02 16:30，Claude）
- PR #91 合併：`node --env-file=.env.local scripts/import-union-arena.mjs plan-new <plan.json>` 只收第二庫沒有的卡（含新平行卡），12-02 實跑 134 個請求（全量約 2,900）。第二庫讀不到既有版本就停（`UA_KNOWN_EMPTY`）。
- 已寫入第二庫（只新增）：EX18BT〈物語〉Vol.2、UA58BT D.Gray-man（都是 11-27 發售）＋推廣卡 6 張，共 265 張、缺稀有度 0；UA 版本 11,170 → 11,435。瀏覽鍵 gen 5 已重建發布，kv-snapshots 已觸發（Actions 46837707488）。正式站搜 `EX18BT/MGS-2-001`、`UA58BT` 有結果，官方圖 200。計畫檔 `docs/evidence/ua-incremental-20261202/plan.json`。
- **沒有排程**；要不要每週跑由使用者決定（做法：Actions 加 workflow 跑 plan-new＋apply＋重建瀏覽鍵，約 3 分鐘）。

## 法律與網站健檢（2026-12-02，Claude＋agy）
- 報告：`docs/research/legal-check-20261202.md`（agy 原文 `legal-review-agy-20261202.md`）。不設 cookie、不需同意視窗；明文 http 原本回 200 → PR #86 改 301，Worker 9520f4d0，已實測。
- 待站長決定：TCGplayer 圖 524 張要不要換掉、官方 Logo 改文字、og:image 改品牌圖、YGOPRODeck 轉存（營利前）。
- 隱私頁已更新上線：PR #87，Worker 8e1171cf。使用者選蒐集者寫「個人經營」；加個資法告知事項、價格免責；鑑定卡成交價改「目前暫停」、補 Konami 美國官方圖、勘誤表單註明 Google 表單。
- 隱私頁補正上線：PR #88，Worker fbef7703。Claude 與 agy（Hydrogen）各審一次後修正：Google 登入存姓名與大頭照、刪帳號要寄信、來信保存 1 年、鑑定價快取 24 小時、瀏覽器另存一次性驗證碼與收藏快照。contact@cardseektcg.com 收信已由使用者實測成功（12-02）。
- 健檢（agy swarm 唯讀，報告 docs/research/swarm-audit-20261202.md）：包 B（#89 搜尋分母卡號、黏連稀有度、WebSite JSON-LD、標題空白、ID 白名單）與包 A 精簡版（#90 /api/health、catalog/health Edge Cache 10 分、415、搜尋附參考價、/index.html 301、搜尋頁 noindex）已上線，Worker b881840f，正式站逐條實測通過。**下一步：包 C（首頁效能、分享網址、核心互動）與包 D（詳細頁、375 排版、無障礙）都改畫面，要先給 1440/375 截圖給使用者看**；A 包未做 S3/S4/D1/O4；遊戲王中文別名未擴充。冷查搜尋仍偶有 1–8 秒。

## agy Neon swarm 規劃與第 1 包（2026-12-02 凌晨，Claude＋agy）
- 使用者指示：agy Neon swarm 主導規劃，Claude 協作，直接實作；使用者在睡覺。
- 規劃與核對：`docs/NEXT_PLAN_20261202.md`（原文 `docs/research/swarm-plan-20261202.md`）。
- 第 1 包已上線：PR #84（039d7fb），Worker 68d3927e。B2 特殊稀有度搜尋、eBay 引號、七龍珠覆蓋率、KV 不寫查無結果、登入回呼標頭、外連 rel、離線收藏頁。實作 `gemini-4-neon-medium`，Claude 審 diff。`npm test` 1291／1292（`second-db` hot cards 整套跑偶發失敗，單獨 3 次都過）。
  - 正式站實測：`sr★` 381 筆、`R★` 736、`AP★` 54、`極P` 4、`pcsr` 20。部署前被查過的詞（`SR★`、`PcSR`…）邊緣快取約 10 分鐘內仍回舊的 0 筆。`SEC+`、`DON!!` 回 0 是資料庫本來就沒有這兩種稀有度（航海王只有 `SEC`）。
- 第 2 包已上線：使用者 12-02 看過截圖說「合併 #85」，PR #85（43cf6fe），Worker 12ae1686。D4 手機收藏提示與同步提示不再重疊、D3 背景 inert／summary／底部導覽名稱／aria-pressed／導覽關閉焦點／index.html 尾端 style。截圖 `docs/evidence/ui-a11y-20261202/`。
- 下一步（接手照做）：
  1. E3 UNION ARENA 增量同步：只查官網新系列與新平行卡（全量約 2,900 請求、60 分鐘，不可掛排程），寫二庫；先 dry-run，做成 PR，**排程要不要開由使用者決定**。來源 `union-arena-official`（ADR 0057）、現有手動工具 `scripts/import-union-arena.mjs`。
  2. 第 4 批對標功能要使用者排順序（計畫書「對標功能」7 項）。
  3. SEC-02 Cloudflare WAF 限流要使用者在後台設定。
- agy 額度（12-02 03:10 左右）：Gemini 週 69%、5 小時 26%；swarm 一次約耗 5 小時額度 67%，實作用 `gemini-4-neon-medium` 一包約 4%。
- 要截圖或使用者決定的：D4、D3、E3、WAF、第 4 批對標功能（見計畫書）。

## 下一波：swarm 未核對項目（2026-12-02，Claude）
- D1 跨分頁收藏互蓋：**成立**。每個分頁載入時把收藏讀進記憶體、存檔整包覆寫，沒聽 `storage` 事件；較早開的分頁一存檔就蓋掉別的分頁剛加的卡。修：`ui-enhancements.js` 收到別的分頁改收藏時重讀並重畫（PR #83，12-02 合併上線，Worker 20f39a03，正式站 JS 已含修正）。`npm test` 1283 過；本機兩分頁實測各加一張，兩張都留著，主控台無錯誤。
- E2 營利快取鍵：**不成立**。eBay 記憶體與邊緣快取鍵都帶 `|epn`；鑑定卡在開關打開時先回 not-configured，不讀快取。
- B4 搜尋 CTE 截斷：**目前不成立**。`cards` 的 `limit 300` 只有在前 100 組合計超過 300 張卡時才會截；正式站最寬的「Luffy」前 100 組約 250 張；「Nami」只回 40 組是因為資料庫本來就只有 38＋2 組。卡數變多時要再量。
- 還沒核對：B2 特殊稀有度搜尋、D3 無障礙、D4 手機重疊、E3 UA 無排程同步。
- 本機主資料夾 `main` 落後 origin 27 個 commit（停在 eacb46f），預覽工具會讀主資料夾的 `.claude/launch.json`；這次加了 `wave1` 設定指向本工作樹。
- 待確認：遊戲王同步約 12-02 05:46（台灣）要寫進二庫、`browseKeysIp2` 成功。

## 遊戲王缺圖 28 → 2（2026-12-02，Claude＋agy）
- 官方：BETB 16 張用 Konami 官方英文資料庫卡圖（`card_images` source `yugioh-official-us`，第二庫）。對應：YGOPRODeck `misc_info.konami_id` → 官方頁卡名完全相符；agy（gemini-4-hydrogen-medium）獨立開官方頁核對卡名、BETB 卡號、圖片 16/16 通過。證據 `docs/evidence/curated/yugioh-official-us-20261201/`。
- 匯入工具會擋：Konami 圖回 `application/octet-stream`（實為 PNG），所以用 SQL 照工具欄位格式直接寫。日版 14,058 張早就用同一個網址。
- 10 張 YGOPRODeck 臨時編號（1014020xx）重複卡：使用者確認後 2026-12-02 從二庫刪除（printings、cards、canonical 各 10 筆，無引用），備份與對照表 `docs/evidence/curated/yugioh-temp-cleanup-20261201/`。正式站 Angelechy Castellan 已顯示密碼 50284408、收錄版本 1 筆。已觸發 kv-snapshots。
- Konami 官方圖本身印有 SAMPLE，網站原本又疊一層 → PR #82（9f73d14）只依顯示中的圖判斷，官方圖不再疊；使用者看過 1440／375 截圖後合併，Worker edffdfbd，正式站實測詳細頁浮水印 0 層。
- 剩 2：
  - 2 張 IMPH（Power of the Duelist、Nahar-Dex 臨時編號 101403081）：IMPH 2027-01-29 才發售，官方與 TCGplayer 都還沒有圖，等發售。
- 已手動觸發 kv-snapshots。

## 寶可夢缺圖補到剩 4 張（2026-12-01，Claude＋agy）
- 使用者：「一律先補官方再比照辦理」「優先確保正確度」。調查其他網站做法見 `docs/research/missing-card-images-20261201.md`。
- 官方：台版 SV-P no0 樂園度假地 → 台灣官方 8736（G 標記 SV-P 唯一一張），批次 `batch-2026-12-01`。no1–no3「勝利之證」官方有 4 組不同聯賽版（卡面字不同），TCGdex 只收一張籠統版，**對不出是哪場，刻意不補**。
- 比照辦理：日版初代 PMCG1–6、ADV1 512 張＋SM 金卡 12 張用 TCGplayer 日版商品圖（`card_images` source `tcgplayer`，畫面標「TCGplayer 卡圖」），批次 `tcgplayer-jp-old-20261201`，證據在 `docs/evidence/curated/tcgplayer-jp-old-20261201/`。
  - 比對：Claude 用「英文物種名＋HP＋訓練家前綴」或卡號找唯一候選；agy（gemini-4-hydrogen-high）獨立比對。411 張兩邊一致、110 張 agy 與 TCGdex 自記編號一致、4 張只有 agy（Claude 人工確認官方英文名）；無商品重複、HP 全符。TCGdex 自記的 TCGplayer 編號有 6 張是錯的（エリカのナゾノクサ兩張對調等），不可直接信。
  - 商品資料來自 tcgcsv（要帶 User-Agent，用通用名 `card-image-audit/1.0`）。抽看 4 張圖都是正確日版卡；有的圖有賣家浮水印（例 マサキ）。
  - 匯入工具一批 200 張會 `ENAMETOOLONG`（SQL 走命令列參數），要加 `--batch 40`。
- 剩：SM1p 068 基本草能量（TCGplayer 也沒圖）、勝利之證 3 張。遊戲王 28 張未動。已手動觸發 kv-snapshots（資料有變）。

## 補圖缺口與「默默對不上」（2026-12-01，Claude＋agy）
- 缺圖現況：寶可夢 533（初代 PMCG1–6／ADV1 512、較新日版 17、台版 SV-P 4）、遊戲王 28（BETB／IMPH，英文版獨有彈，約一半是 YGOPRODeck 臨時編號 1014020xx 的重複卡）；其他 5 個遊戲 100%。
- 17 張：4 張是多片組成的卡（左右競技場、V-UNION），官方頁一次列多個卡號，解析成 null → PR #80 取第一片卡號；其餘 13 張是編號超過收錄總數的金卡，官方卡片搜尋沒有收錄。C3 的 CSV 不用使用者填了。
- 每週補圖原本不寫任何紀錄 → PR #81（agy 實作）：寫 `catalog_sync_runs`（provider `pokemon-official-jp-images`）、記對不上原因，看不懂卡號就亮紅燈。用真實待補目標實測（攔下寫入）：寫 4 張、no-name 5、no-number-match 8、completed。
- 狀態：12-01 使用者說「合併並補圖」，合併 #80、#81（#80 squash 後 #81 衝突，把 agy commit 摘到新 main 重推，測試 1282/1282；main c2e211d），Worker b882ec44。手動跑 `official-jp-images`（Actions 46606869651，success）：`catalog_sync_runs` 記 completed、目標 17、寫 4、no-name 5、no-number-match 8；m6-071／073／075、s8b-056 已有官方圖（網址回 200 image/jpeg）。剩 13 張是官方沒收錄的金卡。
- 還沒做、要使用者決定：①畫面標「官方未提供卡圖」（改畫面要截圖）②遊戲王臨時編號重複卡隱藏或刪除 ③遊戲王英文版獨有彈改用 Konami 美國官方卡圖（`yugioh-official-us` 政策已允許但沒程式，官方是否收錄未查）④初代老卡 512 張、金卡 13 張借美版卡圖並標「英文版卡圖」。
- 教訓：不要在暫用 worktree 建 node_modules junction；`gh pr merge --delete-branch` 刪 worktree 時會穿過 junction 清空主 repo 的 node_modules（12-01 發生過，已 `npm ci` 補回）。

## agy swarm 完整度盤點與第一波（2026-12-01，Claude＋agy Orchestrator Argon）
- 盤點：swarm 唯讀讀 166 檔，列約 25 項缺口（全文在 Claude 工作階段，未存檔）。Claude 核對：
  - 成立：A1 遊戲王購買連結用卡片密碼（→ PR #77）、E1 背景同步失敗仍 exit 0（→ PR #78）、C1 `?game=X&view=all` 沒有 canonical／og（→ PR #78）。
  - 不成立：B1「全形搜尋查不到」（正式站搜 ＯＰ０５－１１９ 有結果）；A2「非寶可夢鑑定卡死區塊」是既有設計（明寫沒有成交來源＋SNKRDUNK 外連）。
  - 未核對：B2 特殊稀有度搜尋、B4 搜尋 CTE limit 截斷、D1 跨分頁收藏覆寫、D3 無障礙、D4 手機重疊、E2 營利快取鍵、E3 UA 無排程同步。下一波從這些挑。
- 順帶發現：航海王目錄同步 11-25 起失敗 13 次（`ONEPIECE_US_SERIES_EMPTY:0`，美版頁新增費用下拉被當系列）→ PR #79。**先合 #79 再合 #78**，否則 #78 上線後每小時紅燈。
- 名稱：UNION ARENA 官方只有日／英／簡中，台灣用日版；遊戲王亞洲繁中官網只賣日／英版。這幾款以官方日文名算完整，不補中文名。
- 狀態：12-01 使用者說「三個都合併上線」，依序合併 #79（0fb648c）、#78（8c8a4ea）、#77（f60ffa1），Worker 0e9628c0。正式站驗證：`price-timeline.js` 含 `printedNumber`；`/?game=onepiece&view=all` 有 canonical 與「航海王卡牌圖鑑」標題；`/api/ebay-listings` 查 CT13-EN008 回 10 筆。未觸發 kv-snapshots（沒有資料變動）。航海王同步要等下一輪 catalog-sync 才會確認恢復；#78 上線後若 Actions 亮紅燈，先看 `catalog_sync_runs` 的 error。

## 七龍珠 FW 英文獨有平行卡補稀有度（2026-12-01，Claude，PR #76）
- 原因：英文官方卡表 C、UC 稀有度頁回「Too many search results」不列卡，1,056 張英文獨有平行卡（活動包 PR 1,026、SB02 28、SB01 2）稀有度一直是 null。
- 修：`providers/official-ip-sync.mjs` 稀有度頁空時改「稀有度＋收錄彈」分查；`fillFwBlanks` 補 `rarity is null`（不覆蓋）。測試 1275/1275。
- 資料：對官方站乾跑取值（1,460 張英文獨有卡全有稀有度，1,056 張與基本卡一致、無不符），用 Management API 以 `rarity is null` 為條件更新主庫 1,056 列；七龍珠現在 0 張沒稀有度。`tcg_printings` 對應的 1,056 列也以 `rarity is null` 為條件從所屬卡補上，現在 0 列空白。
- 寶可夢日版約 4,900 張沒稀有度：多為起始牌組、促銷卡、家庭牌組，官方本來就不標，不是漏抓。


- 計畫書：`docs/NEXT_PLAN_20261201.md`。
- 進度（12-01）：PR #74（營利開關＋eBay 異圖分開＋露天純函式）、#75（隱私頁購買連結、主機只寫 Cloudflare、SEO 補 UNION ARENA）已合併上線，Worker ba39b545。正式站實測：OP01-025 普通版只列普通掛牌、`alt=1` 只列異圖；隱私頁有購買連結段；UNION ARENA 標題正確。開關未開（Worker 沒有 MONETIZATION、EPN_CAMPAIGN_ID）。另發現：Worker 本來就沒有 POKEMONPRICETRACKER_API_KEY，正式站鑑定卡價自 Render 停用後就是 not-configured；TCG API 仍每天由 GitHub Actions 跑（repo 有 TCGAPI_KEY）。切換日步驟 `docs/MONETIZATION_SWITCH.md`。合作信 `docs/research/price-sources/tw-partner-letters-20261201.md`：卡拍拍已寄、決鬥城市已由使用者從表單送出（12-01），等回覆。eBay Partner Network：使用者 12-01 已提交申請，等核准後拿 campaign ID 照 `docs/MONETIZATION_SWITCH.md` 切換。

## 營利計畫：外部賣場（2026-12-01 03:30，Claude）
- eBay 現售掛牌支援有連字號的卡號（PR #70，Worker eeeb96e6，已上線）：航海王 OP05-119、OP01-025、七龍珠 FB01-139 實測有掛牌；FB01-074 沒對到。OP01-025 會把異圖（約 160 美元）和普通版（約 5 美元）混在一起，還沒處理。
- 條款查證：`docs/research/shop-scraping-terms-20261201.md`。樂天、蝦皮、Yahoo奇摩拍賣、晴れる屋2 明文禁止抓取；露天、Yahoo!ショッピング、メルカリ沒有明文禁止（メルカリ未親自核對）。遊々亭已拒絕。
- 「到賣場搜這張卡」連結（PR #71，2026-12-01 已合併上線，Worker 版本 6c9702a5，正式站寶可夢與航海王實測連結正確）：日本 メルカリ／駿河屋／晴れる屋2（只寶可夢），台灣 露天／蝦皮／Yahoo拍賣。不讀也不顯示賣場價格。
- PR #72（2026-12-01 已合併上線，Worker 版本 36bbfb51）：賣場搜尋詞拿掉官方卡名角括號（`<竹蘭的>花岩怪`，官網原文如此，資料不改）；露天試驗加七龍珠（凍結驗證 20 張 0 判錯，但每張多只有 1–2 筆）；遊戲王資料只有美版印刷、露天比對不到，要先補 OCG 印刷資料；露天授權信草稿 `docs/research/price-sources/ruten-inquiry-20261201.md`（12-01 誤用個人信箱寄出；12-02 改由 cardseektcg@gmail.com 重寄到 service@ruten.com.tw，等回覆。對外信一律用這個信箱）。
- 收藏同步測試寫死 2026-11-01 的刪除紀錄滿 30 天被清掉而失敗，PR #73（2026-12-01 合併）改成相對日期；`npm test` 1262 過、0 失敗。
- 露天過濾試驗：`docs/research/ruten-filter-trial-20261201.md`，腳本 `scripts/ruten-filter-trial.mjs`。規則凍結後驗證約 97%（寶可夢、航海王各 97%）。用的是露天沒文件的前端 API，**沒有授權，不上線**；要上線先寫信請露天授權。
- kv-snapshots：16:32 UTC 那次成功；17:32 UTC 之後的第二次由背景任務觸發。

## 營利計畫：第 4 步日本網購現售價試點已上線（2026-12-01 00:10，Claude，PR #67，Worker 87d2e5b8）
- `/api/shop-listings`：樂天市場、Yahoo!ショッピング，開卡時查、標題要含卡號、各取最便宜 5 筆，不入庫、快取 6 小時、每家每秒 1 次、每日 2,000 次（ADR 0060）。實作由 agy swarm（gemini-pro-orchestrator）完成。
- **目前正式站回 not-configured，前端整塊不顯示**。要使用者自己註冊並設定 `YAHOO_SHOPPING_APPID`、`RAKUTEN_APPLICATION_ID`（只要設 Worker：`npx.cmd wrangler secret put ...`；Render 已停用）。聯盟 ID 先不設定。樂天條款未核對。
- 訓練家／能量卡中文名（PR #66）：字典 `data/pokemon-trainer-names-zh.json`（英 185、日 31），主庫已套用美版 683、日版 96 張，寶可夢中文名 51,830／56,924。原狀在 `docs/evidence/pokemon-trainer-zh-20261130/`。瀏覽鍵等 16:25 UTC 重建後跑 kv-snapshots。
- 再補中文名（00:40）：訓練家再加 44 個英文名、90 張（PR #68，效果文字數字＋繪師，直接與經日版兩條路一致才採用）；形態名 43 個、126 張（PR #69，Ogerpon、Calyrex、Urshifu、起源、光輝、洛托姆；TCGdex 英台卡圖鑑編號＋HP＋招式＋繪師雙向唯一）。寶可夢中文名 52,046／56,924。
- 剩下約 4,900 張多是沒有台版的舊卡（Dark、Team Magma's、Sabrina's、M X-EX、2019 年以前訓練家、日版 SM 以前），依原則不自行翻譯。kv-snapshots：16:32 UTC 已觸發一次；形態名要等 17:25 UTC 瀏覽鍵重建後再觸發一次。

## 營利計畫：第 2 步卡名跨版本補齊（2026-11-30 23:00，Claude，PR #63）
- 441 張補上官方中文名（腳本 `scripts/fill-zh-names-cross-version.mjs`，已套用主庫）：航海王 5,533／5,535、七龍珠 4,365／4,384、寶可夢 +29。原狀在 `docs/evidence/zh-cross-version-20261130/before.json`。
- 覆蓋率修正：七龍珠中文名＝日文名（例：孫悟空）但來自台版卡表的，算有中文名（migration 20261202100000，主庫、二庫已套用）。
- 寶可夢組合名拆解（PR #64）：再補 982 張（擁有者 <小霞的>、超級、雙人組、基本能量、PokeAPI 物種），寶可夢中文名 51,110／56,924（89.8%）。原狀在 `docs/evidence/pokemon-composite-zh-20261130/`。
- 寶可夢剩約 5,800 張：美版訓練家卡 2,836 張沒有英中官方對照；日版剩約 2,000 張多是舊訓練家卡。半翻譯名已修（PR #65，Worker 2fa12f84）：同步只在物種後面是 ex/V/GX 等標籤時才翻譯；主庫清掉 118 個半翻譯名，59 張雙人組補成全中文，其餘 59 張（形態、on the Ball、LEGEND 雙人組）沒有官方來源，留空、舊名仍在 aliases。
- 瀏覽鍵等 15:25 UTC 排程重建，之後跑 kv-snapshots。

## 營利計畫：第 1 步條款查證完成（2026-11-30 23:00，Claude）
- 方向：比價聚合＋聯盟分潤（使用者 11-30 同意）。查證結果在 `docs/research/monetization-sources-20261130.md`。
- 已核對：Yahoo 購物要標 credit、每秒 1 次；YGOPRODeck 要求卡圖轉存，所以**遊戲王保留 Storage 轉存，取消「改外連」**。
- 未核對：樂天整站 503、eBay 條款 403（可能不能存價格歷史）、Konami 只限非商業、台灣通路沒有價格 API。
- 下一步：卡名跨版本補齊（航海王 348、七龍珠 65、寶可夢 245＋組合名拆解）；樂天／Yahoo 的開發者帳號要使用者自己註冊。

## 遊戲王已搬到第二庫，主庫資料已刪（2026-11-30 22:15，Claude）
- **已上線**：PR #62 合併，Worker 5fb23dc9。正式站卡片詳細頁回傳的版本 id 是二庫的編號（`yugioh-ygoprodeck-10000` 的 59991），確認讀二庫。二庫 156 MB，遊戲王瀏覽鍵 gen 3。
- 搬遷：8 張表筆數一致；cards／printings／card_images／series 的內容 md5 兩庫相同。已套用二庫補齊檔、主庫 `card_hot_top_ids`。
- **主庫遊戲王已刪（使用者同意提前，不等 48 小時）**：cards、printings、card_images、canonical、series、products、rarities、瀏覽鍵各表都是 0；`tcg_games` 的 yugioh 列保留（`catalog_source_policies` 參照它）。
  - 備份：`C:/Users/99wye/backup/cardscope-yugioh-main-20261130`（9 個 JSONL.gz）＋ Drive `desktop-backup/cardscope-yugioh-main-20261130`（rclone check 0 差異）；另有舊主機 11-30 02:30 的主庫 pg_dump。
  - 回滾：把 jsonl 依 series → products → canonical → cards → printings → card_images 匯回主庫，再把 `yugioh` 從 `SECOND_DB_GAMES` 拿掉部署。
- **待確認**：
  - 主庫 pg_cron `ygo-cleanup-vacuum-full` 會在 12-01 04:00（台灣）跑 VACUUM FULL，04:30 由 `ygo-cleanup-unschedule` 移除兩個排程。之後查主庫大小（預估 320–340 MB），確認 `cron.job` 只剩 `browse-keys-publish`。
  - 同步已恢復（刪了 repo 變數 `CATALOG_SYNC_PAUSE`）。下次遊戲王同步約 12-02 05:46（台灣），要確認寫進二庫、`browseKeysIp2` 成功。遊戲王卡圖工作被來源政策關著（原本就是），寫二庫的路徑還沒在正式環境跑過。
- 全站搜尋「Dragon」第一頁沒有遊戲王（主庫結果先排，已知取捨）。
- 二庫管理 token：`.env.local` 的 `SUPABASE_ACCESS_TOKEN_IP2`（別名腳本也讀它）。

## 待執行：卡圖／卡名／價格補強（2026-11-30 Claude 裁決，交 Antigravity）

依 `PRODUCT_PLAN.md`、`providers/source-policy.mjs`（`data/source-registry.json`）、`AUDIT_20261028.md` 審核。

**進度（2026-11-30 16:50，Claude）**：
- **第 1 波已上線**（PR #61，Worker 版本 1470c2a6）：P0-B、P1-B、P3-A、P2-B、C1、C2 都已完成，三個 migration 已套用主庫。
- **P0-A 已做**：`VACUUM FULL` 後主庫從 474.8 降到 428.8 MiB。
- **P0-D 已做**：`tcg_card_names` 已刪，連同沒人呼叫的 `private.promote_pokemon_tcgdex_candidates`。
  - 備份在 `docs/evidence/cleanup-20261130/tcg_card_names.jsonl.gz`（69,390 列）。
  - `catalog-sync` 已停寫這張表。
  - 主庫現在 403 MB。
- **瀏覽鍵每小時失敗已修**（migration `20261130160000`）。
  - 原因：pg_cron 在同一個交易裡 build 完立刻 publish，新世代的列還沒有統計資料，facets 查詢估錯列數，超過 90 秒逾時。
  - 每次失敗回滾都留下 5.7 萬列死列。
  - 修法：publish 開頭先 `analyze`。
- **P0-C 改為只剩長期方案**：寶可夢每次重建後，mat 表仍有約 17 MiB 可重用空間。依 slot 分割的設計還沒做。
- **eBay**：Worker 已有 `EBAY_CLIENT_ID`／`EBAY_CLIENT_SECRET`，實測 `/api/ebay-listings` 回 ok。
- **P3-D 要同時改兩處**：`providers/ebay-listings.mjs` 的 `NUMBER_PATTERN`，以及 `price-timeline.js` 的 `ebayQueryString`。兩處都擋了有連字號的卡號。上線後要用航海王和七龍珠各 3–5 張實測給使用者看。
- **C3 可以開始**：`image_official_jp_targets` 只剩 6 個系列，就是那 17 張卡的來源。等使用者整理 CSV。
- **還沒查**：`/api/catalog/health` 要 20 秒以上。
- **二庫已轉到自己的免費組織 `cardscope-ip2`（2026-11-30，使用者操作）**。
  - 原因：Supabase 免費額度以組織計算，兩庫原本共用 500 MB，加總約 459 MB。
  - 轉移後兩庫各有 500 MB 資料庫、1 GB 檔案儲存、5 GB 流量。
  - 網址、金鑰、連線字串都沒變；正式站 UNION ARENA、搜尋、auth、sync 實測正常。
  - Claude 的 Supabase 連接器目前只看得到主庫，要讀寫二庫需要使用者授權新組織。
- **遊戲王搬到二庫現在有意義**（主庫預估可省 40–70 MB），需另外排計畫。

**原提案前提已過時，以此為準：**
- AUDIT #1 #2 已在 10-28 做完（460→383 MB）；#1–#17 都已處理，沒有要穿插的舊項目。
- 現況：主庫 `pg_database_size` 474 MiB（全部資料庫合計 489 MB）。價格快照從 **11-29** 起被 440 MiB 煞車擋下（`catalog_sync_runs` 的 `DB_SIZE_BRAKE`）。
- `price_snapshots` 早已只留 16 天＋封存（ADR 0046），再清只省約 5 MB。真正的膨脹在 `browse_card_keys_mat`：60 MB，實際資料只有 17 MB。
- `private.*_audit` 是追加式稽核表（禁止修改與 truncate），**不可清**。

### 來源裁決
- **TCGCSV：不採用。** 理由有三：
  - 授權鏈不明，`docs/research/price-sources/global.md` §12 已判高風險；
  - 它是 TCGplayer 英文版商品，不是本站的日版／亞洲版 printing，違反「只比較相同 printing」；
  - 也不在 `source-registry`。
  - 要用需使用者另外接受新的法律風險（`PRODUCT_PLAN` 自主決策邊界）。
- **開源遊戲王中文庫（ygocdb／mycard 等）：未核准，不可匯入。**
  - 授權未查證，內容是官方簡中加社群譯名，不在 `source-registry`。
  - 只允許 P2-C 的唯讀授權調查。
  - OpenCC（Apache-2.0）本身可用，但轉出的名稱一律算非官方譯名，必須標示。
- **他版卡圖代用：可以。** 照 ADR 0031 與 11-03 的 158 張先例：寫 `card_images`，畫面一定要標「英文版卡圖／其他版本卡圖」。不可不標示就當作本版圖。
- **轉存圖片到 Storage：目前沒有來源可以。**
  - `imageCollectionAllowed()` 要求 `imagePolicy: rehost-permitted`，現在沒有任何來源符合。
  - 遊戲王（YGOPRODeck 條款要求自行快取）要改政策，見 P1-D，需使用者決定。
- **eBay：可以**（approved-api）。但 Worker 還沒設 `EBAY_CLIENT_ID／SECRET`，詳細頁現售掛牌目前不會出現，要使用者加 secret。

### 共通規則
- 每包一個分支、一個 PR，跑 `npm test` 和 `npm run check`。
- 寫正式庫前先 dry-run，把計畫檔放 `docs/evidence/`。
- 標「需同意」的要等使用者在對話裡同意才可以做。
- **DB 寫入大於 1 MB 的包，要等主庫低於 430 MiB 才可以做。**
- 同一欄「檔案」有重疊的包要依序做，不可並行。

### 第 1 波（可並行，不寫正式庫資料）
| 包 | 內容 | 檔案 | 完成標準 |
|---|---|---|---|
| P0-B | tcgapi-pricing 加上和 price-snapshot 相同的 440 MiB 煞車（`cardscope_db_size_bytes`） | `providers/tcgapi-pricing.mjs`、測試 | 超過線時不寫，記 `DB_SIZE_BRAKE`；有測試 |
| P0-C | 查 `browse_card_keys_mat` 每次重建後膨脹成約 2 倍的原因（build／publish 新舊世代並存），提出不膨脹的 migration 草案。**只提案、不套用** | `supabase/migrations/`（草案）、`docs/evidence/` | 有實測數字和回滾步驟 |
| P1-B | `image_official_jp_targets` 排除日本官方卡片搜尋沒有收錄的舊世代（PMCG、ADV、DP 以前），改成從新系列往舊系列排；rights_note 有 stand-in: 的借用圖要算「仍然缺圖」 | 新 migration、測試 | 每週三不再查 PMCG／ADV |
| P3-A | **必修誤導**：台版卡詳細頁顯示的價格屬於其他版本時，就算只有一條線，也要印出「日版」，頂部價格也要一致 | `price-timeline.js`、`providers/read-api.mjs`（價格頭）、測試 | 台版卡看到的價格一定有地區字樣 |
| P2-B | 卡名誠實與搜尋：①排球少年／黑白雙翼 1,826 張 `name_zh = name_ja`，覆蓋率統計不可算成有中文名 ②修搜尋別名「載入更多」第二頁變 0 筆（前端沒帶 `meta.aliasExpanded`）③UA、黑白雙翼、排球少年、航海王的角色中→日搜尋別名 JSON（只做搜尋，不寫進卡名） | `index.html`、`providers/search-aliases.mjs`、`data/`、覆蓋率查詢、測試 | 「日向翔陽」搜得到卡；第二頁有結果 |

### 第 2 波（第 1 波合併後）
| 包 | 內容 | 檔案 | 完成標準 |
|---|---|---|---|
| P1-A | 卡圖顯示：①`PROXIED_IMAGE_PATHS` 加 `en.onepiece-cardgame.com`（先數有多少卡用這個主機）②`series-band.js` 改用 `displayImageUrl` ③首頁三排、漲跌榜、搜尋建議、「你可能也在找」載入備援圖時補「其他版本卡圖」角標 ④七龍珠 FW 會不會疊兩層 SAMPLE：**先截圖確認**，有才修 | `providers/catalog-core.mjs`、`series-band.js`、`home-rails.js`、`price-movers.js`、`ui-enhancements.js`（卡圖部分） | 正式站 console 沒有 NotSameSite；1440／375 截圖給使用者看 |
| P2-A | P1-A 合併後才做（同一個檔）：所有非官方中文名都要在詳細頁標「非官方譯名」，包括 `derived-*`、`jp-name-affix-unique`、`jp-species-name`、`derived-community`，以及美版用 PokeAPI 拼出來的名稱；手機也要看得到（不能只靠滑鼠懸停） | `ui-enhancements.js`（卡名部分） | 截圖給使用者看 |
| P3-C | 價格對應漏接：OP18 異圖 `_p1／_p2`、寶可夢 RGB／FUR／SAR 等「來源有價、但卡號或稀有度沒對上」的正規化。**先盤點再修** | price provider 對應規則、測試 | 列出補上的筆數 |
| P3-D | eBay 卡號規則接受 `OP05-060`、`FB01-001`、`SFN/S108-001`、`LOB-001` 這類有連字號的卡號（`providers/ebay-listings.mjs` 的 `NUMBER_PATTERN`），並精確比對卡號 | `providers/ebay-listings.mjs`、測試 | 測試涵蓋 5 個遊戲；secret 設好前上線也看不到效果 |
| P2-E | 唯讀盤點：航海王缺 350、七龍珠 FW 缺 83 是不是繁中官網本來就沒收錄。只有能用卡號精確對上 `asia-tc` 的才補 | `docs/evidence/` | 清單；沒有能補的就照實留白 |

### 第 3 波（主庫低於 430 MiB 之後）
| 包 | 內容 | 備註 |
|---|---|---|
| P2-D | 寶可夢缺中文名（日版 2,268、美版 4,557）：用現有的 `fill-pokemon-jp-zh-name-species.mjs`、`fill-pokemon-us-zh-names.mjs`，先 dry-run 出計畫檔，寫入時要帶 `nameZhBasis` | **需同意**；統一空格寫法（台版官方不空格） |
| P3-B | 台版寶可夢卡牆和收藏頁顯示「同卡號日版參考價」，一定要標日版。收藏頁另列一行，不算進總值 | **需使用者先看預覽**；依賴 P3-A |
| P1-C | 509 張日版老卡借用美版卡圖（寫 `card_images`、標英文版卡圖），另修 PMCG4-010「邪惡霸王花」 | **Claude 負責**（配對資料在 Claude 本機）；需同意 |

### 2026-11-30 晚：使用者改走「人工策展匯入」（取代上面依賴第三方來源的部分）

**使用者決定**：
- 不採用 TCGCSV。
- 不直接匯入未查證的遊戲王開源庫。
- 不把圖片轉存到 Storage。
- 價格堅持同版本比較。
- 官方卡圖、官方卡名、價格對應都由使用者親自整理，經管線審核後匯入。
- 這一節取代上方的 P2-C（遊戲王中文庫調查），P1-D 也不做。

**P0-A 使用者已同意（2026-11-30）**：
- 只做 `VACUUM FULL browse_card_keys_mat` 和 `VACUUM FULL price_snapshots`，不刪任何資料。舊快照早已依 ADR 0046 封存，再清也只省約 5 MB。
- 在台灣時間 02:00–05:00 執行，不可以在 :25 重建、快照、目錄同步執行中做。
- 前後都記錄 `pg_database_size` 和兩張表的大小。
- 做完要確認下一輪 price-snapshot 沒有被 `DB_SIZE_BRAKE` 擋下。
- 預估只會降到約 439 MiB，剛好在煞車線上，所以要同時推進 P0-C。

**eBay**：
- 使用者會自己在 Worker 加 `EBAY_CLIENT_ID`、`EBAY_CLIENT_SECRET`（`wrangler secret put`）。
- Antigravity 不可以碰金鑰，只做 P3-D（接受有連字號的卡號）。

#### 規格查證（Claude 查正式庫和程式碼；第二意見來自 agy `gemini-4-hydrogen-medium`，15 點中 13 點成立）
- **沒有 `card_identities` 表**：`providers/README.md` 是舊描述，`/api/card-identities` 已在 10-28 刪除。卡片身分一律用 `tcg_cards.id`。日版、台版、美版是各自獨立的卡，彼此用 `canonical_id` 連起來。
- **`tcg_cards.aliases` 搜不到**：搜尋只比對 `search_names`，它不含 aliases；aliases 只用來排序，`search_text` 也只在卡名完全沒命中時才查。所以 `alias_zh` **不寫資料庫**，改寫進 repo 的搜尋別名檔 `data/<game>-search-aliases.json`（`{alias, expandsTo}`，`providers/search-aliases.mjs`）。`expandsTo` 要填官方卡名或日文名。
- **改 `tcg_cards` 有副作用**：
  - 會觸發 `browse_note_cards_update`，整個遊戲的瀏覽鍵過期，每小時 :25 重建，表會膨脹；
  - 會觸發 `sync_tcg_canonical_from_card`。
  - 所以寫卡名的批次一次最多 200 張，而且主庫要**低於 430 MiB**。
- **`card_images` 沒有這些觸發器**：只寫卡圖的批次，主庫低於 460 MiB 就可以做。
- **`metadata` 只能合併、不能覆寫**：一律用 `coalesce(metadata,'{}') || jsonb_build_object(...)`，否則會洗掉 `numberStatus` 等既有欄位。
- **UNION ARENA 在副庫 `cardscope-ip2`**：匯出和匯入都要依 game 分流到對的資料庫。
- **`tcg_card_names` 不寫**：這張表預計停用（P0-D）。
- **`price_snapshots` 有 CHECK 限制**：provider 只能是 `tcgplayer`、`cardmarket`，幣別只能是 `EUR`、`USD`，而且沒有 `price_type` 欄。`price_reference_best`、`buildPriceHistory`、`collection-valuation.mjs` 也寫死了這兩個來源。任何新價格來源都要先改 schema 和這幾處白名單，等 P0 完成後才能提案。
- **借用他版圖**：依 ADR 0031 和 11-03 補 158 張的先例可以，但一定要標示。
  - `PRODUCT_PLAN` §3 的「不拿他版冒充」指的是不能沒標示。
  - 借用圖會讓缺圖排程以為這張卡已經有圖，所以要在 `rights_note` 寫上 `stand-in:<被借的 card_id>`，P1-B 也要把借用圖當成「仍然缺圖」。
- **不成立的 2 點**：
  - agy 說「430 MiB 門檻會讓腳本無法執行」：這個門檻本來就是要等 P0 做完。
  - agy 說「借用圖違反 PRODUCT_PLAN」：上一點已說明，只要有標示就可以。

#### 策展封包
| 包 | 內容 | 依賴 | 完成標準 |
|---|---|---|---|
| C1 匯出 | `scripts/export-curated-gaps.mjs --game --series [--missing images,names,prices]` 依遊戲和系列匯出缺口 CSV，寫法見下方「CSV 規格」；依 game 分流兩個資料庫；只讀不寫 | 無 | 一個系列匯出後用 Excel 和 Google Sheets 開都不亂碼，卡號不會變成日期 |
| C2 匯入 | `scripts/import-curated-batch.mjs <csv>`：預設 dry-run，加 `--apply` 才寫，加 `--batch` 調整每批張數（最多 200）。驗證和寫入照下方「C2 規則」；證據放 `docs/evidence/curated/<批次>/`（`input.csv`、`plan.json`、`result.json`）。`data/source-registry.json` 為每個來源加 `imageHosts`（允許的主機與路徑開頭），寫測試確認正式庫現有的 `card_images` 主機都對得到某個來源 | C1 | 測試用固定的 fixture 涵蓋每一條拒絕規則；dry-run 輸出人看得懂的差異表 |
| C3 試跑 1（卡圖） | 日版寶可夢 **17 張**缺圖：SM5p 5、SM1p 4、M6 3、SM2p 3、S8b 1、SM12 1。使用者從日本官方卡片搜尋找到圖片網址填進 CSV，先 dry-run 給使用者看，再 apply | C2、P1-B | 17 張正式站有圖；之後的週三補圖不會再碰這幾張 |
| C4 試跑 2（卡名） | 選一個日版系列，挑台版有官方譯名、但自動配對失敗的訓練家卡；使用者附台版官方頁網址 | C2、主庫低於 430 MiB | `nameZhBasis: curated-official`，詳細頁不標非官方 |
| S1 綜合參考價（只做詳細頁） | 規則見下方「價格綜合規則」。只用現有資料（tcgplayer＋cardmarket），不改 schema；卡牆維持現在的單一來源 | P3-A；給使用者看預覽 | 1440 和 375 截圖；明細列出每個來源、價格類型和日期 |
| C5 價格對應（之後） | migration 新增 `price_curated_links(card_id, provider, provider_card_id, variant, evidence_url, batch)`；快照優先用它，但保留卡名和卡號比對防止配錯；跟 `price_product_links`（每天自動覆寫）分開 | P0 完成；**需使用者同意 migration** | 配對錯誤的卡會被擋下並寫進報告 |

**CSV 規格**
- 唯讀欄：`card_id, game, region, series_id, set_code, card_number, name_ja, name_en, current_name_zh, has_image, row_hash`。
- 可填欄：`name_zh, name_zh_evidence_url, alias_zh(| 分隔), image_url, image_source, image_evidence_url, standin_from_card_id, image_note, price_provider, provider_card_id, price_variant, price_evidence_url, reviewer_note`。
- `row_hash` 怎麼算：唯讀欄依序，每欄先做 NFKC 並去頭尾空白，空值一律當成 `""`，用 `\u001f` 接起來，取 sha256 的前 12 碼。
- 檔案用 UTF-8 加 BOM。`card_number` 前面加 `'`，避免 Excel 改成日期；匯入時去掉。

**C2 規則**
- 身分檢查：`card_id` 要存在，`row_hash` 要相符。
- 卡名：
  - `name_zh` 只寫目前空白的卡；有值但不同就列進衝突報告，不覆寫；
  - `name_zh` 不可等於 `name_ja`；
  - 一定要附 `name_zh_evidence_url`，網域要是該 IP 的官方網站。
- 卡圖：
  - `image_url` 必須是 https，網域和路徑屬於 `image_source` 的 `imageHosts`；
  - `image_source` 的 `imageDisplayPolicies` 必須是 `risk-accepted`；
  - 擋掉 `sourceDisplayDenied()`、`external-only`、`link-only` 的來源；
  - 用 GET 檢查回 200、content-type 是 `image/*`，同一主機每次請求間隔至少 1 秒。CORP same-site 的主機改用 `/api/images/onepiece` 代理檢查，主機不在代理白名單就拒絕；
  - 借用他版圖時，`standin_from_card_id` 和 `image_note` 都必填，而且被借的卡要跟這張卡同 `canonical_id`，或兩張的 official number 和日文名相同。
- 寫入：
  - `card_images`：`language` 填來源語言；`on_conflict (card_id, source, image_url)`；卡片原本沒有主圖時才設 `is_primary`；`rights_note 'ADR 0031 curated <批次>'`（借用圖再加 `stand-in:<card_id>`）。
  - 卡名寫進 `metadata` 的 `nameZhBasis: curated-official`、`nameZhSource`、`nameZhEvidence`、`curatedBatch`。
  - `alias_zh` 輸出成搜尋別名 JSON 的修改，走 PR 審核。
- 每次 apply 前檢查 `cardscope_db_size_bytes`（門檻見上方）。寫完不要手動重建瀏覽鍵，交給 :25 的排程。

**價格綜合規則**
- 只合成 `market`（平台均價）。條件：同一個 `card_id`（同一版本、同地區），同 variant，未鑑定，7 天內，各來源先換成新台幣再比。
- 兩個來源顯示「平台參考價 NT$a–b（2 個來源）」；三個以上顯示中位數加區間。
- 最高除以最低超過 3 倍時不合成，只列明細，並標「來源差異大」。
- `listing`（eBay 現售）、`buyback`、`retail`、`user_report`、鑑定卡，永遠各自一行，不合成。
- `sale` 目前沒有可以存庫的合法成交來源，暫時不顯示。
- 台版卡借用日版價（P3-B）時一律另列一行，不合成，也不算進台版。

### 要使用者決定（Antigravity 不可以做）
- **P0-A（使用者已於 11-30 晚同意，見上方「人工策展」一節）**：半夜對 `browse_card_keys_mat`（和 `price_snapshots`）做 `VACUUM FULL`。預估省 35–40 MB，表會鎖住幾十秒。做完約 439 MiB，剛好卡在煞車線，所以要搭配 P0-C。
- **P0-D**：停寫並刪除網站沒在讀的 `tcg_card_names`（25 MB）。要先匯出備份，並改 `catalog-sync` 等同步程式。`PRODUCT_PLAN` 寫了「不刪表」，所以算破壞性操作。
- **長期容量**：把遊戲王搬到第二庫 `cardscope-ip2`（可省 60–70 MB，免費），或升級 Pro（每月 25 美元，違反「不花錢」前提，需使用者明說）。
- **P1-D（使用者 11-30 晚決定不轉存，不做）**：遊戲王卡圖依 YGOPRODeck 條款改成自行快取（`source-registry` 的 imagePolicy）。
- **P2-C（使用者 11-30 晚決定不直接匯入未查證的庫，改走人工策展）**：遊戲王 14,181 張中文名的來源授權（先做唯讀調查報告）；做的話放 Cloudflare KV，不寫主庫。
- **TCGCSV**：維持不採用，除非使用者明確接受風險。

## 目前狀態
- 2026-11-30 下午：**價格快照自 11-29 被 440 MiB 煞車擋下**（主庫 474 MiB）。卡圖／卡名／價格補強已裁決並拆成工作封包，見上方「待執行」一節；容量相關的寫庫操作等使用者同意。
- 2026-11-30 中午：老卡中文名 240→319／512（ADR 0013 標記名 11、種名 1、新 `owner` 規則 80，另補現代日版 13 張主人卡）。PokeAPI `pokemon_species_names.csv` 只放在本機暫存，沒進 repo。剩 193 張缺名見 `docs/evidence/pokemon-jp/adv-era/README.md`。
- 2026-11-30 上午：**初代 PMCG1–6 457 張已上線**（無卡圖；中文名 190）；e／neo／VS／web 在 TCGdex 也是機器翻譯日文名，不可用。資料庫 474 MB。pg_cron 02:25 已實測自動重建寶可夢瀏覽鍵（gen 286，PR #59 生效）。
- 2026-11-30：日版老卡第一批。**ADV1 55 張已上線**（無卡圖；中文名 50，ADR 0013＋0053）。**PCG1–9 722 張匯入後已整批刪除**：TCGdex 這些系列的日文名是英文機器翻譯（おしっこ、金星…），不可再用這個來源，詳見 `docs/evidence/pokemon-jp/adv-era/README.md`。容量：資料庫 471 MB／500 MB，主要是 `browse_card_keys_mat` 重建後 22→60 MB（新舊世代並存，空間會重用，不會再長）；再匯大批資料前要先省空間。種名推導（`scripts/fill-pokemon-jp-zh-name-species.mjs`）需要 PokeAPI 的 `pokemon_species_names.csv`，未下載、未執行。
- 2026-11-29 晚：PR #59 合併，migration `20261129150000` 已套用：pg_cron `browse-keys-publish`（每小時 :25）改成過期遊戲先 build 再發布，不再依賴伺服器經 PostgREST（20 s 上限，寶可夢 build 約 35 s 必失敗）。目前無過期遊戲，build 路徑要等下次資料變動後的 :25 才會實際跑到（查 `cron.job_run_details`）。老卡匯入**卡住**：①`SUPABASE_ACCESS_TOKEN` 失效（401），`scripts/import-pokemon-jp-series.sh` 走 run-sql 不能寫，需使用者換新權杖；②TCGdex 最新版 data-asia 有日文名的舊系列：ADV1 55、PCG1–9 722、e1–5 492、neo1–4 323、PMCG1–6 457（ADV2–5 只有系列檔、沒有卡）；PLAY 推廣卡不在 TCGdex；③這些舊系列 TCGdex 都沒有卡圖，只能先做無圖（依 PRODUCT_PLAN 先補中繼資料）。
- 2026-11-29：**已上線**（PR #58 合併 03e79b2、worker 版本 24ddd772；migration `20261129090000` 已套用正式庫；正式站實測 BWR 單搜 4 筆、「皮捷」展開 10 筆、related 200）。另已對 5 個遊戲重建瀏覽鍵：寶可夢 BWR 瀏覽 29 s → 4.4 s。**注意**：寶可夢 `browse_refresh_keys_publish` 要 38 s，伺服器每小時經 PostgREST（20 s 上限）的自動重建必定逾時，所以鍵會再變舊；要修發布速度或改走 Management API。`.env.local` 的 `SUPABASE_ACCESS_TOKEN` 已失效（401），這次改用 Supabase MCP。原紀錄：使用者回報：搜「BWR」找不到、社群縮寫（皮捷）搜不到、詳情要有「你可能也在找」、老卡（ADV 世代 `004/PLAY` プラスル）網站沒收。做了：①只搜稀有度改走新 RPC `search_cards_by_rarity`（migration `20261129090000` **未套用**：兩個 lower(rarity) 索引＋RPC，只給 service_role；沒套用前稀有度單搜回空）；②`data/pokemon-search-aliases.json`（agy swarm 整理 128 條，96 個展開目標都對到資料庫卡名）只當後備：原查詢第一頁 0 筆才展開，meta.aliasExpanded；③`/api/cards/:id/related`＋詳情最下方「你可能也在找」（最多 8 張）：策展 `data/card-related-groups.json` 26 組 → `data/card-related-resolved.json`（217 個 card id；腳本 EN→US、美版不比稀有度、同名卡不互列）＋自動（同系列含孿生系列、同一高階稀有度；一般卡不查資料庫）。④`docs/research/pokemon-old-era-coverage.md`：日版只收到 2006 DP1 起，PLAY（32 張）等舊推廣與 ADV／PCG 全缺；TCGdex data-asia 有舊系列資料，授權待使用者決定。另發現 `/api/cards?rarity=` 很慢（BWR 17 秒）是所有遊戲 `browse_keys_fresh=false`、走全表 `_live`，解法 `browse_refresh_keys`，未執行。卡圖：現有 8 萬多張只有 48 張沒圖。
- 2026-11-27 傍晚：**PR #56 上線**（1d8cdc3，Worker 6466adbd，純前端未觸發快照）：沒登入 Google、沒開同步碼的人第 3 次新增收藏時出現一次柔性提示「收藏只存在這台裝置的瀏覽器…」＋「登入同步」（開雲端同步對話框）／「不用了」，15 秒自動收、localStorage `cardscope-sync-hint-seen` 記住、計數 `cardscope-collect-adds`（是新增次數不是現有張數）。首頁最熱／本彈大獎的收藏鈕與最新系列常駐 main 早已有。正式站實測 3 次收藏後提示出現。**PR #55**（冒煙測試跟上收藏一鍵開關，Beta reliability 從 PR #49 起的紅燈恢復綠）、**PR #57**（23ace7e，Worker 70966ad0：`retryCatalog` 呼叫 init() 內區域 `get` → ReferenceError，資料庫降級時目錄重試永遠失效；改 fetch，正式站主控台已無此錯）。
- 2026-11-27 下午：**PR #54 上線**（f3ab4e2，Worker a0c822fc，沒觸發 kv-snapshots）。漲跌榜、最熱卡、首頁展示用的 `/api/cards?game=X&limit=40&sort=rarity-desc`：成功時最多每 6 小時把回應存 `SNAPSHOT_KV`（`lastgood:v1:*`），資料庫 5xx 時回這份（標頭 `X-CardSeek-Stale`），之後 5 分鐘直接回 KV。**資料庫恢復、成功存過一次後才有保護**（上線時主庫連 SQL 都逾時，三支 API 仍 502）。kv-snapshots 排程改成 pack-prizes＋series-hits 在 01:15／07:15／13:15 UTC，全部目標 19:45 UTC（台灣 03:45）一天一次。資料庫備份早就有：舊主機 `cardscope-db-backup` 每天 02:30 pg_dump 兩庫（主庫約 33 MB），留 7 天並上傳 Google Drive（11-25～27 實測每天成功）。**等資料庫恢復再做**：查主庫哪些表最大（500 MB 上限）、price_movers／rarity-desc 慢查詢索引、單卡頁 SEO（伺服器有 cardSeo，但讀卡要在 1.5 秒內完成，常逾時退回通用標題；Google 爬 8 萬張卡也會打資料庫，考慮把單卡 SEO 資料預先分片放 KV）。
- 2026-11-27：**SEO 真連結上線**（PR #50 合併 5ebc7fc，Worker 12050323）。卡片、首頁三排（熱門／本彈大獎／漲跌）、漲跌榜頁、系列方塊改成 `<a href>`（`window.cardHref`／`seriesHref` 產 `/?game=..&card=..`，與 sitemap canonical 一致）；一般左鍵照舊走 SPA 不整頁重載，Ctrl／中鍵開新分頁（`window.plainClick`）。正式站實測：系列頁 80 個單卡、316 個系列連結；首頁 32 個單卡連結。eBay 金鑰使用者已設好，`/api/ebay-listings` 正常。Google Search Console：DNS TXT 已生效，使用者正在提交 `https://cardseektcg.com/sitemap.xml`（目前只收錄 6 頁）。Search Console 已提交 sitemap，狀態「成功」（11-27），約一週後看「網頁」收錄報告。同日 PR #51（6bbfaf6，Worker 6a4da886）：卡牆 `a.card-open-hit` 內加 `.sr-only` 卡名＋卡號當錨點文字，畫面不變，正式站 48/48 有文字。同日 PR #52（ebe85d8，Worker 1904db20）：系列頁「載入更多卡片」改成 `<a href="?…&pages=N+1">`（`window.nextPageHref()` 照目前狀態組，最多 20 頁；一般點擊照舊在原頁載入），伺服器在 pages=2..20 時 canonical 含 pages、標題加「第 N 頁」（`withSeriesPages`），正式站已驗證。agy 審核未改：連結沒有停用外觀、手動輸入超過實際頁數的 pages 仍會自成一頁。同日 PR #53（a3cf6f3，Worker e2f8f079）：遊戲選單 `#channels .channel` 改成 `<a href="/?game=X">`（全部遊戲連 `/`），畫面逐像素不變。**上線後發現（與此改動無關，未處理）**：`/api/price-movers` 與 `/api/cards?game=…&sort=rarity-desc` 持續 502（約 20 秒逾時），其他 API 正常，主庫有跑 30 秒以上的 RPC；原因已確認：Supabase 主庫 Disk IO Budget 快用完（使用者截圖），起因是 11-26～27 每次上線都手動觸發 kv-snapshots（一天 4 次以上，最後一次 06:09 自己也逾時被取消）。處理：等額度自己回補（11-26 約 9 小時）；**之後「合併上線」只在資料／API／快照程式有改時才觸發 kv-snapshots，純前端改動跳過**。SEO 未做：連結全靠前端產生（首屏 HTML 沒有）、單卡頁標題仍是通用／系列標題。
- 2026-11-27：**收藏改成一鍵開關、不計張數，全站上線**（PR #49 合併 dd927f2，Worker 283c6b3a）。☆／寶箱按一下收藏、再按取消；只有填過品況／版本／備註才先確認（會一併刪掉）。卡牆、詳細頁、收藏頁都不顯示張數也沒有「− 數量 ＋」；`collectionTotal()` 改成卡數，參考總值不乘舊資料的張數（`collection-store.js` valuate qty=1）。儲存的 quantity 與備份／CSV 的數量欄保留（還原相容）。收藏圖示全站統一像素寶箱（頁首「我的收藏」、詳細頁按鈕）。刪掉舊 stepper 的 `.card.is-owned` 排版（收藏後寶箱會換行）。首頁本彈大獎：卡片按鈕改 flex column 靠上（按鈕被拉高時瀏覽器會把內容垂直置中），寶可夢沒參考價寫「— 目前沒有參考價」，「參考價（約）」字樣主文字色加粗。收藏頁標題區試過光學對齊與文字連結，使用者都不要，維持原外框按鈕。agy（gemini-4-hydrogen-medium）審核另提：收藏提示框會擋到卡片與返回鍵（未改）。
- 2026-11-26：**RGB 夢幻英文版代用圖**（PR #48，migration 20261126150000 套用）：card_images 加 pokemontcg me55-R/G/B（images.scrydex.com，標「英文版卡圖」）；name_en 補 Mew（migration 20261126140000）讓 eBay 區可查；eBay 支援字母卡號 R/RGB。RGB 佔位圖深底三色。**Worker 沒有 EBAY_CLIENT_ID／EBAY_CLIENT_SECRET**（只在已停用的 Render），eBay 區回 not-configured，要使用者自己 `wrangler secret put`。11-26 下午主庫磁碟 IO 額度疑似用完，查詢全面逾時數小時，晚上自行恢復；20:09 UTC 排程快照成功，首頁大獎已有英文版圖。
- 2026-11-26：**寶可夢稀有度 RGB 上線**（PR #47，Worker 42cba87b，migration 20261126130000 已套用）。M6a R／G／B 夢幻（TCGdex「RGB Rare」）排在 MUR 之後、FUR 之前，首頁 30th 大獎前三張就是它們。卡圖：日本官方卡片搜尋（172 張只有 056 一般版夢幻）、30 週年商品頁、TCGdex 都沒有，暫顯示「圖片待補」，沒有參考價；官方收錄後每週日版補圖會自動補（卡號比對 B/G/R 不分大小寫）。Bulbapedia、卡店有圖但不是核准來源，沒用。
- 2026-11-26：**資料庫瘦身第 0 步**（PR #46）。主庫 440 MB 已碰價格快照煞車線（`SNAPSHOT_DB_BRAKE_BYTES` 440 MB，免費方案 500 MB）。price_snapshots 在資料庫改留 16 天（migration 20261126120000 已套用；漲跌榜看 14 天＋2 天緩衝，價格歷史本來就合併讀封存），手動跑 price-archive 封存 13 天 118,312 筆後 `VACUUM FULL price_snapshots` → 主庫 410 MB。`REINDEX tcg_cards` 只省 1 MB；沒用到的索引只有約 1 MB；`search_text` 索引搜尋卡號時還在用，不能刪。長期計畫（使用者不付 Pro）：目錄搜尋與瀏覽搬 Cloudflare D1、價格封存搬 R2，見對話紀錄；尚未開始。另：M6a 的 B/G/R 夢幻 TCGdex 稀有度是「RGB Rare」，我們沒對應（rarity_code 空）而且官方與 TCGdex 都沒圖，所以首頁大獎看不到。
- 2026-11-26：**寶可夢日版缺圖卡每週自動補日本官方卡圖**（PR #44、#45）。新 RPC `image_official_jp_targets`（migration 20261126090000 已套用正式庫；本卡沒有自己的圖就算缺，台版有圖也算）、`providers/pokemon-jp-official-images.mjs`（清單依日文名找候選→詳細頁核對卡號，唯一相符才寫 `card_images`，ADR 0031 只存外連網址；冷資料庫 57014 會重試）、background-jobs `official-jp-images` 每週二 UTC 20:30（台灣週三 04:30），可手動觸發。首次手動跑補 M6a 28 張（101 次請求），正式站超夢 M6a 134 日版已顯示日文卡圖。剩 20 張對不到：M6a 無卡號 B/G/R ミュウ、M6 071/073/075 伝説の○○、SM1p/SM2p/SM5p/SM12 隱藏 SR／HR、S8b モルペコV-UNION（官方站沒收或名稱不同），每週會再查一次（約 70 次請求）。
- 2026-11-26：**首頁大標題被換成卡名已修好**（PR #43 合併 c391958，Worker 1f996d16）。原因：用 `?card=`／`?series=` 連結進站時，`providers/seo.mjs` 為了 SEO 把首頁 h1 換成卡名（使用者回報的「エミリア」「超夢ex」都是這樣）。現在伺服器把原標題存進 h1 的 `data-home`，`look-showcase.js` 拆字時換回原標題；伺服器 HTML、title、OG 不變。另查卡圖缺漏：寶可夢日版沒圖 48 張（M6a 31 張，日本官網卡圖是手動匯入、沒排程）、遊戲王美版 97 張、台版 4 張。
- 2026-11-26：**詳細頁卡圖下方版本切換上線**（PR #42 合併 af14317，Worker e462d3fb）。沿用 `.view-switch`＋滑動底塊（`mountVersionThumb`）；只在 2–4 版、各屬一個地區、名稱不重複時顯示（航海王異圖多、台美亞洲共用卡片 ID 時不放）。沒有自己卡圖的版本按鈕標「無圖」、卡圖下說明暫用哪一版（`noOwnImage`、`standInFrom`、`sameLang` 視 zh-TW＝zh-Hant-TW）。切換版本改為 replaceState 換網址裡的 card。agy 第二意見見 PR。仍缺：M6a 日版官方卡表未匯入；航海王「收錄版本」多地區共用卡片 ID 時點了分不出地區；首頁 h1 變成「エミリア」使用者回報但重現不出。
- 2026-11-26：**價格快照資料庫超時自動重試**（PR #41）。11-25 的 failed 是 5 小時預算到了（TIME_BUDGET，正常分段，cursor 有留）；12:05 排程沒觸發；手動續跑時一次 57014 statement timeout 讓整輪 27 秒就失敗。現在 `runPriceSnapshot` 的資料庫呼叫碰到 57014 會等 30／60／90 秒重試，第 4 次才失敗。
- 2026-11-26：**首頁大獎卡排版與稀有度金屬箔上線**（PR #39 合併 41ab5f3，Worker 8dd12c0f）。卡名預留兩行、價格放大；卡號＋稀有度同一行（去掉 UA／黑白雙翼前綴，完整卡號在 title），異圖改卡圖角標；稀有度依同一排高低分金／銀／銅（`home-rails.js` prizeRail，依 rarity-rankings 排序，精選排一律金）。卡牆 `rarityTier` 的 `` 曾被存成退格字元（所有稀有度都落到 base），PR #40 修正並補 FUR、BWR、TR 依遊戲（合併 5f2b037，Worker 79958a04）。11-25 價格快照 run 45565156104 寫 5046 筆，狀態 failed（39 次 503），沒查原因。
- 2026-11-25：**首頁本彈大獎補圖補價已上線**（PR #35 Worker 52e96c33、PR #36 f7d0a4d＋kv-snapshots 重算）。UNION ARENA 官網回 CORP same-site，瀏覽器擋下全部 UA 卡圖（首頁與卡牆都是）；`/api/images/onepiece` 白名單加 `www.unionarena-tcg.com/jp/images/cardlist/card/`，前端 displayImageUrl、look-showcase、seo 同步。寶可夢台版大獎沒價時改借同彈日版同卡號價格（整彈讀完最多 4 頁，日版沒標稀有度的 FUR 排在 100 張後），正式站寶可夢 10/10 有價。航海王、黑白雙翼、UA 沒有價格來源，大獎照舊不顯示價格。
  - 等使用者看預覽：`claude/google-avatar`（e41a162，頁首 Google 頭像，隱私說明還沒補那句）、`claude/card-hover-preview`（8d0858c，卡牆懸停摘要：編號＝系列代號＋卡號、發售日、價格日期與來源＋超過 7 天標「較舊」、非官方譯名；只做卡牆，首頁三排沒做）。
- 2026-11-25：**收藏鈕像素寶箱＋金色光芒已上線**（PR #34 合併 452c051，Worker 7cf37872），正式站首頁 40 個寶箱鈕、44px、圖 200。使用者加了 `TCGAPI_KEY`，手動跑 tcgapi-pricing 寫入 1641 筆（51 系列，用完當日額度停）。GitHub 資安檢查：secret scanning 0 警示、push protection 開、全歷史 regex 與本機 .env.local 值比對 0 命中、無 pull_request_target、fork PR 拿不到 secrets、Dependabot 0 未處理。清掉 3 筆 Render 時代卡在 running 的 price-snapshot 紀錄（263、297、332 → failed INTERRUPTED）。
- 2026-11-25：**背景工作已全部搬離 Render**（PR #33 合併 c72bc35，Worker 版本 8c232f49）。Render 從 11-22 因帳務停用，網站本來就全走 Worker；剩下的背景工作改由 GitHub Actions `.github/workflows/background-jobs.yml` 排程跑 `scripts/background-job.mjs`：目錄同步每小時、價格快照每 6 小時（每次最多 5 小時，沒跑完下一輪從 cursor 接著）、封存每 6 小時、TCGAPI 每天（週一才補圖）。頁面統計與「最熱」計數改由 Worker 寫（每 isolate 最多 10 秒寫一次）。keep-warm 工作流已刪。
  - 上線後手動觸發四個工作：目錄同步正在逐一同步來源（11-22 後過期）、快照在跑、封存回 busy（碰上同步，下一輪再試）、TCGAPI 回 not-configured。page_stats_daily、card_hot_daily 今天都有寫入（card_hot 那 1 筆是部署驗證時開的皮卡丘）。
  - **要使用者做的**：想要 TCGAPI 日版價就在 GitHub repo Secrets 加 `TCGAPI_KEY`；Render 已不需要，要刪服務或放著由使用者決定。`/api/admin/*` 沒搬（改用 workflow_dispatch 手動觸發）。
- 2026-11-25：**正式站搜尋／目錄／漲跌榜 500 已修好上線**（PR #32 合併 6ea2692，Worker 版本 b9e21e27）。原因是 Workers 的 cross-request promise：單飛快取共用的 in-flight promise，建立它的請求先結束就永遠不會完成，之後的請求全卡住。`joinInFlight`（backend-reliability.mjs）讓等待者碰到這個錯時自己重查，套在 read-api 全部 13 處共用快取。部署後刻意中斷請求再重查，2 分鐘 320 次全 200，wrangler tail 0 筆錯誤。
  - **Render `cardscope` 從 11-22 起因帳務（billing）被停用**：留在 Render 的 API 會壞，要使用者到 Render 後台處理。
- 2026-11-25：**體檢第 3 批（DES 設計精修）第一部分已上線**（PR #28 合併 d4163dd，Worker 版本 7c0069c3）：DES-04 價格區一層白卡、卡內細線；DES-02 跨版本表 6 欄併 3 欄（不再 min-width 560）、每筆價格「新台幣＋來源性質」加兩行小字；DES-03 版本列去掉重複提示（改 sr-only）；DES-15 走勢大數字 32px（手機 28）、讀數淡底只在 ≥1000px、圖表讀法收進「ⓘ 圖表怎麼看」。正式站 1440／390 實測通過、無橫向溢出。DES-05／06／07 正式站已符合不必改。DES-01、08、09、10、11、12、14 也已上線。
- 2026-11-25：**體檢第 3 批其餘項目已上線**（PR #29 合併 b3b8c66，Worker 版本 e9091999）。
  - DES-08：側欄世代分頁超過 4 個時收進「更多世代」。
  - DES-09：清單模式欄寬對齊（≥1000px）。
  - DES-10：卡牌時事白卡。
  - DES-11：隱私頁本頁目錄、長文行寬、來源表。
  - DES-12：收藏頁提示加色條。
  - DES-14：首頁副標與熱門搜尋間距。
  - DES-01：卡面文字白卡（目前沒有卡有技能文字，所以看不出來）。
  - 照建議沒做：混合牆單行、關於頁漸層、同步碼狀態卡。
  - 正式站 1440／390 測 5 頁：無橫向溢出、0 頁面錯誤。
- 2026-11-25：**首頁三排直接顯示＋大獎／最熱 ☆ 收藏鈕已上線**（PR #30 合併 b38a672，Worker a3382fbe；合併 home-rails-stack，保留 HCI-05 讀取失敗重試，重試後焦點移到該排）。SEC-10 180 天清理排程使用者已套用，`cron.job` 查到 collection-sync-purge 每天 03:40 啟用。收藏鈕像素版：使用者說 A 最直覺、B 寶箱跳星星動畫不錯；預覽 `.claude/shots/coal-pixel-anim.html`（甲＝A 星星＋收藏時冒寶箱跳星星，建議；乙＝B 寶箱蹦一下），**等使用者選甲或乙再實作**。注意：首頁外站卡圖（航海王等）在無頭瀏覽器大量載不出來，改版前就有，未查。
- 2026-11-24：**體檢第 2 批已上線**（PR #27 合併 7501516，Worker 版本 d547c07e）：HCI-02 詳細資料外層不重複 dialog、側板改 complementary；HCI-07 側板條件統一為寬 ≥1000 且高 ≥501（矮視窗全螢幕）；HCI-03 系列分頁 roving tabindex＋方向鍵、重畫後焦點還原；HCI-08 內頁主標 role=heading aria-level=1；HCI-06 手機收藏加減條不切邊、<360px 一排 2 張；UI-02 輸入框外框 #857D6E；UI-04 次要字不靠 opacity；UI-06 字級收斂 12／13／14／16／標題；UI-07 所有停用按鈕統一外觀。`npm test` 1111 全過。正式站實測（無覆寫）：1440／375／320 都恰好一個第一層標題、沒有 15px 字、320 一排 2 張、375 一排 3 張、1440 側板 role=complementary。下一步：第 3 批（DES 系列排版精修）動工前先出預覽。
- 2026-11-24：**體檢第 1 批已上線**（PR #26 合併 a595829，Worker 版本 cb8c92b7），規格見 `docs/SITE_AUDIT_SPEC_20261124.md`（在 `claude/site-audit-spec`）。HCI-04 導覽不搶打字焦點、HCI-05 榜單與行情讀取失敗改「暫時讀不到＋重試」、UI-03 首頁深紫頁首帳號鈕米白焦點框、SEC-01 Worker 未知 /api 回 404、方法不對回 405（含 HEAD）不再轉 Render、SEC-05 登入失敗打開同步對話框。`npm test` 1103 全過。正式站實測：/api/does-not-exist 404、HEAD /api/hot-cards 405、首頁 HEAD 200；Playwright 1440／375 行為與截圖一致。**SEC-10 完成**：使用者已在副庫執行清理 SQL，唯讀查詢確認 `collection-sync-purge`（40 3 * * *，active）存在。下一步：第 2 批（對比、字級、停用狀態、h1、手機＋裁切、矮視窗側板、tablist 方向鍵、雙層 dialog）。
- 2026-11-24 熱修 a530a77（Worker f053a265）：Workers fetch 不支援 redirect: 'error'（直接丟例外），航海王圖片代理全數 502、Google 登入交換也會失敗；兩處改 manual，3xx 視同讀取失敗。正式站航海王圖片已回 200。Google 登入仍待真帳號實測。
- 2026-11-21：**全站截圖回饋 8 項精修與設計一致化已上線**（`npm run check` 過、`npm test` 1022/1022 全過，Playwright 1440px／375px 全站 28 張截圖逐張目視驗收 0 pageerror、0 橫向溢出、0 破圖）。修正項目：(1) 首頁 Hero 副標改自然短句並移除突兀分號／冒號，熱門搜尋改大眾跨三大遊戲範例（皮卡丘、魯夫、青眼白龍、OP-05、噴火龍 SAR）並改為膠囊按鈕；(2) 全站改採單一左緣主軸線（首頁、遊戲卡牆、收藏、行情、關於、隱私、詳細頁所有標題、次分頁、麵包屑、工具列與卡片外框 100% 左齊）；(3) 手機頂欄預設選項改為「全遊戲／全版本」並加寬至 3.2em 不裁切，消除雙「全部」；(4) 全站分段按鈕移除 `✓` 偽元素、文字完全置中並放寬內距（≥64px/44px），補齊 `UNION ARENA 全部卡片` 空白；(5) 詳細頁文字、操作鈕與 `.dpanel` 外框左緣齊平，`.rarity-full` 套用 `palt` 光學補償消除全形括號留白；(6) 雲端同步對話框 Google 按鈕（48px）上下等高 20px 留白；(7) 桌面頁尾採 4 欄 grid 2 排直欄左對齊，「隱私說明」與「行情」齊平、全站一致；(8) 全站統一紙片外框、圓角（14px）、細框線、字重三階與 44px 按鈕規格。
- 2026-11-20：**全站 UI/UX 與 Antislop 體檢收尾已上線**（`npm run check` 過、`npm test` 1022/1022 全過，Playwright 1440px／375px 全頁面實機截圖驗收 0 pageerror、0 橫向溢出、非行內按鈕全 ≥44px）。修正項目：卡片放大檢視（`#cardZoom`）深底高對比關閉鈕與手機可換行 ≥44px 工具列；「暫停動態」移至頁尾置中不遮擋內容；我的收藏空狀態隱藏多餘工具列與篩選抽屜並補兔子圖圓角陰影；市場時事全數去除 em-dash（`—`→`：`）、首頁空側欄預設隱藏、行情頁補空狀態卡並統一 v2 膠囊與手機卡寬；遊戲頁隱藏重複標題、補 6 碼代碼方塊防切字與 `UNION ARENA` 緊湊 `UA` 徽章（含側欄與手機首頁橫向遊戲列、`side-nav.js` 手機抽屜開關動態歸位）；詳細頁置中「點擊卡圖可放大」、隱藏冗餘遊戲膠囊、版本列不切斷「日版」且不留懸空點、清單缺圖縮圖精簡單行、收藏進度 `owned>0` 顯示 `<1%` 與可見條；關於頁與隱私／資料來源頁消除標題與段落孤字。
- 2026-11-20：**收藏雲端同步（Google 登入自動同步＋同步碼備案）已合併 main 上線**。使用者看過 1440／375 截圖後同意合併上線並一併套用 180 天清理排程。已完成：伺服器 `GET /api/auth/config`、`POST /api/auth/exchange|refresh|logout`（PKCE 經自家伺服器交換，CSP `connect-src` 維持 `'self'`、不用 cookie）、`/api/sync/pull|push|delete` 支援 `Authorization: Bearer`（`/auth/v1/user` 記憶體快取，鍵 = `sha256('google:' + user.id)` 與同步碼鍵空間隔離）；前端對話框極簡化、Google 圖示主按鈕、完整子句不折行與重點粗體標示、同步碼收進「不想登入？改用同步碼」摺疊、已用同步碼裝置登入 Google 自動把同步碼雲端資料併入並停用同步碼、收藏頁標題列同步狀態；隱私說明與 ADR 0059 更新；`npm test` 1022 全過、`npm run check` 過。**註：`.env.local` 的 `SUPABASE_ACCESS_TOKEN` 已失效（管理 API 回 401），`supabase/ip2/20261119180000_collection_sync_cleanup.sql` 需由使用者在 Supabase 副庫 SQL Editor 貼上執行（或更新 `.env.local` 的 `SUPABASE_ACCESS_TOKEN`）。**
- 2026-11-19：**網域 S3 上線**（6d0c85b，CI 綠）：使用者在 Cloudflare 買了 **cardseektcg.com**，DNS 兩筆 CNAME（@、www）指 cardscope.onrender.com（灰雲），Render 自訂網域已設、www 轉 apex。程式預設網址改 https://cardseektcg.com（canonical、sitemap、OG、security.txt），聯絡信箱改 contact@cardseektcg.com（Cloudflare Email Routing 轉寄到使用者 Gmail）。Render 已設 `CANONICAL_REDIRECT=true`：舊網址 cardscope.onrender.com 全路徑 301 到新網域（實測首頁與 /api/catalog/health 都 301，新網域 200）。UptimeRobot 兩個監控（804235519、804670677）已改查新網域。L5 第 2–6 輪對齊（外線／內線兩條對齊線、卡牆固定結構、手機頁尾聲明收成一行）也已上線。SNKRDUNK 信網址仍寫 cardscope.onrender.com，未寄（需使用者明確同意）。待辦：首頁依熱度排序（只是提案）、手機首屏高度、系列頁重複標題。
- 2026-11-19：**L5 易讀性整理已上線**（fb6aab7，使用者看過 1920／1440／375 截圖同意）：首頁版本工具列、三層左緣對齊、系列卡標題可換行（最多 4 行）、隱藏原生橫捲軸；側板兩欄門檻改 ≥1800px（760px，左 288）、1600–1799 單欄；價格四格兩欄、其他來源狀態字降階、切換鈕 44px；body 行高 1.65。未驗：Cardmarket/TCGplayer 版本膠囊實拍、1920 開側板卡牆欄數、真機。網域：使用者選定 **cardseektcg.com**（取代計畫書的 cardscopetw.com），**尚未購買**。
- 2026-11-18：**站名改為「好卡在 CardSeek」已上線**（1961d78）。使用者看得到的標題、OG、PWA（short_name「好卡在」）、頁首頁尾、SEO、提示文字都改；內部 key、事件名、備份格式 id（cardscope-collection）、User-Agent、啟動訊息（測試靠它）、網址與 cardscopetw 信箱不變。商標查過（智慧局文字近似）：「好卡在」「CARDSEEK」無同名；「卡好找」已被民傑資科註冊 009 類，不用。網域 cardseek.cc／.net／.io RDAP 查無註冊，.com／.app 已被註冊，等使用者買。SNKRDUNK 信改 CardSeek，仍未寄（寄送：cardscopetw 帳號寄 info@soda-inc.com，需使用者明確同意）。
- 2026-11-18：**P6 已上線**（9dec62f，CI 綠）。ADR 0058；registry 補 PokemonPriceTracker（approved-api，免費層限非商業，營利前要換）；eBay imageDisplayPolicies 改 risk-accepted（API 條款文本讀不到，未逐條確認）；providers/registry.mjs ebay refreshHours 24→1；資料來源頁 eBay 掛牌列改「已上線（詳細頁）」。未處理：server.mjs SNKRDUNK 狀態文字寫「授權申請中」但授權信未寄；providerStatus() 沒列 eBay 與鑑定價。**第 2 波剩 L5、S3（網域，等使用者買）**。
- 2026-11-18：**P5 已上線**（使用者看過截圖同意；b16cdd7）。詳細側板價格區最上面「各平台價格」總覽：Cardmarket／TCGplayer 兩欄表（原幣與更新日併入小字，取代舊「各平台比價」表），eBay 掛牌／鑑定卡成交只標有沒有並跳轉（scroll-margin-top 64px），SNKRDUNK 外連。拿掉舊表的「到 eBay 看 PSA 10 已售」外連。CI 第一次在 market endpoint 測試（#921）失敗，重跑通過，判定不穩定測試；/api/hot-cards 測試本機也偶發失敗。**下一步：L5、P6（ADR 0058、registry）、S3（網域）**。
- 2026-11-18：**L4、P2、P3 已上線**（使用者看過截圖同意；18b1b76，CI 綠，966 測試）。L4：≥1600px 側板 640px 兩欄。P2：詳細側板 eBay 現售掛牌（英文名＋卡號查，照 eBay 順序前 5 筆，排除鑑定卡標題，網址只收 https ebay.com／ebayimg.com，附使用者協議連結；CSP img-src 加 i.ebayimg.com）。P3：鑑定卡成交區標題「第三方彙整，未驗證」，無資料寫「目前沒有成交資料來源。」。正式站 API 實測 Charizard ex 125/197、Pikachu 025/165 皆 ok 10 筆、標題對得上。沒有英文名或卡號像 OP05-060 的卡不查 eBay（航海王多數）。**下一步：P5 各平台價格總覽**。待使用者決定：官方 eBay 標誌、掛牌標題連結改黑字、查詢是否帶系列代號。
- 2026-11-17：**第 2 波 L1、L3 已上線**（使用者看過截圖後同意合併；75eb6e4，CI 綠）。L1：≥1200px 首頁搜尋左、漲幅右，榜單配跌幅與時事右欄，.wrap 1640px；榜單 1–5 張的分頁隱藏（0 張保留，因冒煙測試要點最夯）。L3：≥1600px 卡牆頁 --shell-max 1640px，7 欄／開側板 5 欄。正式站 1920 確認右欄與遊戲入口磚都在、無水平捲動。**下一步：L4 詳細側板兩欄 → P2 eBay 掛牌顯示（含日版核對）→ P3 → P5**，版面類合併前給截圖。本機預覽注意：Windows CRLF 讓 inline script CSP 雜湊對不上，預覽 proxy 要放寬 script-src（正式站無此問題）。
- 2026-11-17：**第 1 波施作完成（Opus＋3 個 sonnet-worker）**，分支 `claude/next-phase-wave1-85f9c7`，**已上線**（PR #25 → 5d0342b，正式站確認 SNKRDUNK 外連、行情網格 CSS、5 個工作天、SEO 頁 no-cache＋ETag 都在）。內容：S1 SEO 頁 no-cache＋ETag；S2 上游錯誤不外洩與快取上限測試；S0 盤點 A1、A2、A4、A5、A6 早已完成，A3 只缺 series-navigator（已補），git 歷史掃金鑰 0 命中；L2 行情頁網格（≥1200px 時事右欄，卡片 2 欄，手機不變）；SNKRDUNK 只放外連（全遊戲，伺服器不請求 snkrdunk.com，有測試擋），registry link-only；資料來源第二張表；權利人聯絡流程（#rights，**5 個工作天內回信**，使用者 11-17 決定）；頁尾補七龍珠與 UA 官網；修 CI 冒煙測試遊戲數改讀 taxonomy（UA 加入後寫死 6 一直紅）。測試 939。SNKRDUNK 授權信寄出後頁面才改成「已申請」。npm test 偶有 1 項不穩定失敗，未查出是哪項。正式站 `/api/price-movers` 曾回「資料暫時無法讀取」，稍後恢復（行情頁 76 張卡、網格正常），判定為冷啟動暫時性。
- 2026-11-17：使用者決定**收藏改成雲端同步，用同步碼（不做帳號）**，排在第 2 波之後。規格見 `docs/NEXT_PHASE_PLAN.md` 的 Y 節（Y1–Y5：存副庫、同步碼只存雜湊、沿用 `collection-store.js` 驗證、每筆最後修改者勝、ADR 0059 修改 ADR 0045）。第 2 波做完前不要開工。
- 2026-11-16：**下一階段計畫已由使用者批准：`docs/NEXT_PHASE_PLAN.md`**（Fable 起草；Opus 帶 sonnet-worker 施作）。方向：電腦版版面有效利用空間（不換風格）、eBay 掛牌價（官方 Browse API，不加入分潤計畫）＋eBay 鑑定卡成交價（沿用第三方彙整）、SNKRDUNK 先寄授權信且回覆前只放外連（規約禁止爬蟲，不抓）、資安與合規一起做。已採用的建議：只買網域、暫不營利、新價格來源不寫主庫。**接手先做第 1 波**（計畫第 4 節：worker A＝S0→S1→S2、worker B＝P4(b)(c)＋C1–C4、worker C＝L2），不用等使用者。**等使用者的事**：eBay 開發者正式金鑰（P0，沒有金鑰前 P1／P2 不開工）、寄 SNKRDUNK 授權信（草稿 `docs/research/price-sources/inquiries-20261116.md`，未寄）、買網域、選首頁預覽版本（L0，預覽稿在本機 `docs/design-previews/`，不在 git；選定前 L1／L3／L4 不開工）。這次只寫文件，沒改程式。
- 2026-11-16 補：使用者**首頁預覽選 A（資訊儀表板）**：搜尋在左、漲幅榜在右；下方大獎卡牆配右欄（跌幅榜、時事），shell 約 1640px。L1／L3／L4 可以開工，照 `docs/design-previews/home-desktop.html` 的 A 版（本機檔，不在 git）。eBay 開發者帳號已建好正式環境金鑰組（名稱 CookieTCG）；**尚未確認**：帳號刪除通知豁免是否已提交、金鑰是否已設到 Render（`EBAY_CLIENT_ID`／`EBAY_CLIENT_SECRET`）、正式金鑰打 Browse 搜尋是否回 200。SNKRDUNK／SODA 官網沒有公開信箱，只有網頁詢問表單（soda-inc.jp 的 CONTACT），授權信要走表單，回信信箱用卡牌專用信箱；仍未送出。
- 2026-11-15：外部提供的「架構優化與部署規劃」文件已對照原始碼：Phase 1 四項中三項前提不成立（`data/catalog.json` 只有 5.9 KB 且已延遲載入；`onrender.com` 設不了 Cloudflare 快取規則，`s-maxage` 要等自有網域；主庫最大的是 `tcg_cards` 117 MB、`tcg_printings` 106 MB，清價格壓不到 250 MB；頁尾已有權利聲明）。成立的兩個小洞已併入 NEXT_PHASE_PLAN（S1：`serveSeoIndex` 沒有快取標頭；C2：頁尾官方連結缺七龍珠與 UA）。該文件 Phase 2 的網域／301／Cloudflare 步驟可在買網域後直接用。主庫 428 MB、副庫 55 MB。
- 2026-11-14：**UA（Union Arena）收錄前的盤點，未開工**：官方日版卡表 `unionarena-tcg.com/jp/cardlist/`（表單 POST `series=<id>`，`parallelFlag=on` 只列平行卡；robots.txt 404；條款未確認，屬 ADR 0034 同類「未確認條款」風險，需使用者決定）共 119 個商品、11,170 張（含平行卡 2,419；BT 76 個 9,540 張、ST 35 個 826 張、其他 8 個 804 張，其中特典卡 682）。資料庫 426 MB（紅線 450、上限 500）；全站平均每張卡含索引約 3.9 KB，估 UA 全量約 40–45 MB，超過紅線與 ADR 0052 每個新 IP ≤30 MB 的預算。實查：`tcg_card_names` 是 6.9 萬列×約 200 bytes，不是膨脹（舊紀錄的 2,011 列已過時）；價格快照 30 天前只剩 59 列，瘦身空間很小。可行方案：第二個免費 Supabase 專案（建議）、UA 放 Storage 靜態 JSON、只收近期彈；使用者選第二個資料庫，計畫書 `docs/UA_SECOND_DB_PLAN.md`。2026-11-14 使用者兩項都同意：ADR 0057 已寫、`data/source-registry.json` 登記 `union-arena-official`（collectionEnabled 先 false）；第二個 Supabase 專案 `cardscope-ip2`（id `kcqtmmurmggitbivonll`，ap-northeast-1，US$0）已建立、尚空。第 1 段已完成：新庫套用 `supabase/ip2/20261114120000_ip2_catalog_schema.sql`（從主庫系統目錄匯出：卡表 17 表、tcg_canonical_card_catalog 檢視、瀏覽／搜尋／詳細頁／sitemap／健康檢查用的 38 個函式、索引、觸發器、browse-keys-publish 排程；權限同主庫只給 service_role），與主庫逐項比對一致（函式內換行 CRLF→LF 除外），空表 RPC 與寫入回滾測試正常。注意：`.env.local` 的 `SUPABASE_ACCESS_TOKEN` 已失效（管理 API 401），這次改用 Supabase MCP 匯出、新庫暫時的密碼閘門函式套用，套完已刪。第 2 段已完成（伺服器分流，做法記在計畫書「第 2 段做法」；918 測試、check 全過；agy gemini-4-hydrogen-medium 唯讀審查 6 點，採納 3 點：覆蓋率 UA 用自己的關聯狀態、搜尋 paged 跟著出卡的那個庫、零結果拼寫建議與摺疊重試也問第二庫；不採：主庫整頁時總數只算主庫、舊版非分頁搜尋的總數，程式內註明取捨；近期發售活動只看主庫留第 4 段）。沒設 `SUPABASE2_*` 時正式站行為不變。第 3 段完成：`scripts/import-union-arena.mjs` 匯入 119 系列、11,170 張（平行卡星數讀詳細頁、AP 卡分組、補充包發售日），抽查 20 張全對，新庫 55 MB；第 4 段程式完成（導覽、稀有度 ★、本彈大獎、近期發售；順手修本彈大獎把黑白雙翼整彈併成一張的合併鍵 bug）。做法見計畫書「第 3、4 段做法」。**UA 計畫 5 段全部完成（2026-11-14）**：本機手機寬度（375px）看過；發現 CSP `img-src` 擋 UA 官網卡圖，已加 `www.unionarena-tcg.com`；合併 main（fc53ff0）、Render 部署；正式站實測 UA 瀏覽 11,170 張、稀有度排序 SR★★★ 在前、搜尋ルルーシュ 40 筆、詳細頁、本彈大獎（新增黑白雙翼與 UA）、近期發售含 UA，寶可夢／航海王／黑白雙翼照常，`/api/catalog/health` 的 `secondStorage` 為 ok。UptimeRobot 新增 KEYWORD 監控「cardscope 第二庫 (UA)」（id 804670677，每 5 分鐘查 health 是否含 `"secondStorage":{"status":"ok"}`）。2026-11-15 第二庫已加進舊主機 pg_dump 備份（`cardscope-ip2-<星期>.dump`，實測 1.3 MB、卡數一致、Drive 比對 0 差異；細節見 homelab `STATUS.md`）；同日兩庫備份都做過還原測試，筆數與線上相同（只缺 `extensions` schema 的 3 個 trgm 索引，還原到 Supabase 不受影響）；`.env.local` 已有第二庫 service key，之後更新 UA 用 `node scripts/import-union-arena.mjs plan|apply <檔>`。
- 2026-11-14：**本彈大獎第二輪（朋友回饋）**：同一彈的台版／日版／亞洲版合成一排（`mergePrizeRows`，以卡號＋異圖 -p 編號去重，台版優先），台版缺的卡用日版補、台版沒參考價時借同卡號日版價格並寫「日版參考價約 NT$」。30th CELEBRATION 由 9 張變 12 張候選（補回 SAR 128／129／131；日版缺 FUR 134／135 由台版補），取前 10 張。手機上卡號改成可換行、各遊戲那排卡上不再重複寫遊戲與系列（714991b）。朋友截圖裡的「葬送的芙莉蓮」導覽名稱與系列清單沒縮圖，是 fdd7707 之前的畫面，正式站已確認改好。仍未做：UA 尚未收錄；航海王與黑白雙翼沒有參考價。
- 2026-11-13：**首頁「最夯」改成「本彈大獎」已做**（分支 `claude/pack-prizes`，2026-11-14 經使用者同意合併到 main 上線）。`providers/pack-prizes.mjs`（純規則，有測試）＋ `GET /api/pack-prizes`（一小時快取、開機預熱）：寶可夢、航海王、黑白雙翼各取近 90 天最新主流彈（同一彈任一版本名稱符合 DECK／ACCESSORY／PROMO_RE 就整彈排除，因台版 MF「太陽伊布・月亮伊布」名稱沒寫牌組；航海王只看 OP／EB／PRB；版本優先 台灣→日本→亞洲，美版不收），一彈不到 3 張大獎時先退回同彈日版／亞洲版、再往前找（最多 3 彈）；彈的排序看最早發售日；名稱檢查看同代號所有版本（不限地區與日期）；loadCatalog 退回內建舊目錄時丟錯不快取；稀有度與卡號以這一彈的 printing 為準。稀有度用 data/rarity-rankings.json 排名：寶可夢 SAR 以上（含 MUR／FUR／UR／HR）、航海王 SEC 以上、WS SP 以上；異圖（providerId 帶 _p\d）同稀有度排原版前並標「異圖」；寶可夢同稀有度參考價高的先、卡片上顯示「參考價約 NT$」，其他遊戲不放價格；每遊戲最多 10 張。手動置頂 `data/pack-prizes.json` 的 pinned（卡片 id，排「精選」一排）。正式資料實測：30th CELEBRATION 台版 9 張（FUR 2＋SAR 7；台版 SAR 比日版少 3 張是資料缺）、EB-05 台版 5 張、芙莉蓮 Vol.2 10 張。「最新」拿掉「本彈高稀有度卡預覽」單卡區與其樣式；首頁不再打 /api/price-movers，最夯底下留「看參考價漲跌」連到行情頁。順手修：price-movers.js 共用的 image() 找 window.displayImageUrl，但那是 index.html 頂層 const 不在 window 上，航海王卡圖沒走 /api/images/onepiece 而顯示「圖片待補」（最熱榜原本也受影響），改成直接用名字取；首頁分頁在最熱回來前被點，面板原本要等 1.2 秒才顯示，改成點了就顯示。agy（gemini-4-argon-medium）唯讀審查 9 點，採納 7 點（上述），不採：價格前 100 張截斷（門檻以上的卡實際不到 20 張）。另：置頂卡的異圖標記改成 isAltArt 也看卡片 id 的 `-p\d` 結尾（getCard 沒有 providerId），2026-11-14 補上。912 測試、check 全過；瀏覽器用暫時代理（正式 API＋本機挑選邏輯）看過桌機與手機 375px。未做：beta-browser-smoke 沒在本機跑；UA 尚未收錄；漫畫背景異圖與一般異圖目前沒分。
- 2026-11-13：**朋友回饋第二輪**（fdd7707）：Weiß Schwarz 導覽名稱改「黑白雙翼」（taxonomy displayNameZh，game-switcher 優先用它；各處寫死的芙莉蓮標籤、SEO 名稱「黑白雙翼 Weiß Schwarz」、隱私頁資料來源表一併改；內容仍只收芙莉蓮系列）；側欄系列清單附商品縮圖（官方圖放大 80px 裁外圈 16px，顯示 48px）。正式站 402px 已確認。**朋友另提、尚未做**：最夯應改成「主流新彈的話題卡」（例：OP 新彈大隱藏、寶可夢 MUR／SAR、30 週年），以新卡為主；先以寶可夢、航海王、WS、UA 為主（UA 尚未收錄）；航海王稀有度要把異圖卡分出來。
- 2026-11-13：**朋友 iPhone 回饋**（79d9400、2aa16f1）：首頁「本彈高稀有度卡預覽」的「查看完整卡表（遊戲）」在手機擠成三行，改成「完整卡表 ›」不換行（全名在 aria-label）；手機卡牆原本把價格來源藏起來，改成在漲跌下一行顯示，來源文字由 CM／TCG 改成「Cardmarket 參考價／TCGplayer 市價」。正式站 402px 已確認。朋友問「是買取還是 eBay 成交價」：目前兩者都沒有，非寶可夢的卡沒有價格。
- 2026-11-13：**行情榜部署後空白已修**：c132ca6 前端讀取失敗 3 秒後重試一次、仍失敗清掉 pending；902edbe 根本原因是 price_movers 冷的要掃約 50 萬資料頁（熱 1 秒、冷超過 12 秒，超過 supabaseFetch 預設 12 秒上限），改開機預熱並用 BROWSE_HEAVY_TIMEOUT_MS（25 秒）。部署切換期間 /api/price-movers 全程 200，行情頁 40 張卡正常。898 測試全過。若之後仍慢，可考慮為 price_movers 加物化快照。
- 2026-11-13：**重新設計已上線**：使用者同意後 redesign-v2 合併進 main（1b43455），CI 綠、Render 已部署。正式站驗證時發現側欄沒有版本與系列（系列橫幅比 side-nav.js 早建好，留在 #hero 被藏），56e7337 讓 dock() 把 #seriesBand 跟著 #gameContext 搬進側欄，已上線確認（寶可夢、航海王）。側板開卡、行情頁漲跌榜與時事正常。待辦：部署後第一個 /api/price-movers 會 502（冷快取逾時），當下那位訪客看不到漲跌榜、前端沒有重試；主控台有 View Transition「skipTransition」AbortError 未接住（無害但吵）；通用 toast；真機與螢幕閱讀器實測；redesign-v2 分支可刪。
- 2026-11-13：**redesign-v2 d4351e2 階段 6 收尾**（已先併 main）：刪舊樣式與死碼（快速入口格、稀有度 bento／HUD、.cs-more、filter-sheet、detail-tabs、舊導覽輪播內嵌 CSS、saveUiArray／saveUiObject／installCatalogHealthLegacy、scripts/browser-smoke.mjs）；卡牆 4 欄價格換行；look-effects 星星 fill:forwards 修閃爍；手機 body[data-side] 隱藏 #mobileHeaderScope；導覽四步改目標；首頁預留手牌高度；收藏頁與行情頁隱藏快速使用說明；手機行情頁 .trend-rise 紅底紅字修正；PRODUCT_PLAN §4/§5、ADR 0056（已採用）、REDESIGN_PLAN 改成現行規則。896 測試、check、LF 冒煙全過。**等使用者同意才把 redesign-v2 合併進 main（合併即上線）**。未做：通用 toast（收藏頁以外儲存失敗只進 aria live region）；server.mjs 11 個沒呼叫函式、index.html 舊 pt-* 樣式（非重新設計留下的）；手機首頁 340px 面板下空白、行情頁標題下空白；真機與螢幕閱讀器實測。
- 2026-11-13：**redesign-v2 1d903b8 階段 5 收藏頁與行情頁**（已先併 main）：`?view=collection` 收藏頁（側欄列有收藏的遊戲、混合卡牆用 localStorage 快照、側板編輯品況／閃卡版本／備註、工具列「管理」選單＝匯出／匯入預覽確認／CSV／系列進度、空白狀態兔子＋去圖鑑；seo.mjs LOCAL_VIEW_PAGES noindex、不進 sitemap；navigation-state.js window.openView，解 8c 返回鍵）；`?view=market` 行情頁（完整漲跌榜與時事，首頁最夯「看完整行情」、頁尾「行情」、收藏頁連結；進 sitemap）；收藏對話框整個移除。896 測試、LF 冒煙（新增 runCollectionChecks）全過。待決／後續：收藏牆無分頁、無篩選網址參數；收藏頁與行情頁底下仍有「快速使用說明」區塊；收藏頁以外寫入失敗只進 live region。下一步階段 6 收尾（刪舊樣式與死碼：look-clean／catalog-layout 的 rarity bento／HUD、.cs-more、.mobile-quick-grid、舊 cards()、scripts/browser-smoke.mjs；卡牆 4 欄價格截斷；更新 PRODUCT_PLAN／文件；全面驗證後經使用者同意合併 main）。
- 2026-11-13：**redesign-v2 b9eafd9 階段 4 詳細資料側板**：≥1000px 右側側板（不鎖 Tab，dialog-focus.js 新增 trap 選項）、<1000px 全螢幕（鎖焦點、手機左右滑）；`.detail-bar`（上一張／n/共／下一張／跳到價格／關閉）；資訊與價格連續排、分頁 detail-tabs 移除；openCard 三段畫（卡牆資料→卡片 API→市場資料，detailRequestVersion 過期丟棄）；navigation-state.js 用 history.state.cardEntry（Esc 只關側板、Back 關、Forward 重開、?card= 重新整理直開）；canStepWithKey 輸入元件內左右鍵不換卡；holdPlace 開關時錨定卡位；走勢圖捲進視窗才載入。888 測試、LF 冒煙全過。階段 3 截圖側欄只剩遊戲已查：非 bug。待辦：卡牆 4 欄時價格列的漲跌％與「CM 閃…」被截斷（階段 6 調）；市場 API 目前在卡片 API 之後序列發出；真機與螢幕閱讀器未測。下一步階段 5：收藏頁（決定 7a，卡牆版面＋側板＋「管理」選單）與行情頁（決定 4，漲跌榜與時事搬過去），含 8c 收藏返回鍵。
- 2026-11-13：**redesign-v2 6bf7a1c 階段 3 卡牆與工具列**：卡片三行（卡名＋☆、卡號＋稀有度、價格），`wallIsMixed()` 混合牆才顯示遊戲／系列／版本標籤；收藏 ☆ → 「− 數量 ＋」（卡片底部一列），`refreshCardCollect` 只重畫單張，減到 0 前在多張／有品況版本備註時確認；`#cardControls` 一排（顯示｜分組｜稀有度｜排序｜收藏狀態，沿用 cardscope-favorites-only）；手機一排 3 張、工具列橫向捲動；進度一行；詳細頁價格鈕漲跌改用卡牆同一個 referencePrice 基準（價格走勢分頁未改）。拿掉手機篩選面板、稀有度快選、兩顆「只看…」、卡圖星號、look-showcase.js foldTools。868 測試、LF 冒煙全過。待查：階段 3 桌機截圖的側欄只剩遊戲、沒有版本／系列（可能是 worker 的 fixture 系列沒有地區資料，未確認）；舊 CSS（look-clean、catalog-layout 的 rarity bento／HUD、.cs-more）留階段 6；scripts/browser-smoke.mjs 早已失效未用；look-effects 收藏迸發 opacity 收尾閃一下。下一步階段 4 側板（REDESIGN_PLAN「側板要解的五件事」）。
- 2026-11-13：**redesign-v2 f9699a4 階段 2 側欄**（sonnet-worker 實作、Opus 審）：`side-nav.js` 把 #channels、#gameContext（系列橫幅）、.browse-regions 搬進 `<aside id="sideNav">`，遊戲頁與搜尋結果才有；≥1000px 固定可收合（localStorage）、761–999px 頂欄「目錄」抽屜、≤760px 底部選單（底部導覽「圖鑑」或「選系列」開，焦點鎖沿用 dialog-focus.js）；拿掉 2×5 快速入口（ui-enhancements.js、game-switcher.js）；冒煙測試加 runSidebarChecks；860 測試、LF 冒煙全過。截圖已給使用者，等回饋再做階段 3（卡牆與工具列）。留待決定／後續：搜尋結果頁隱藏 hero 與首頁區塊；手機頂欄 #mobileHeaderScope 遊戲／版本選單與底部選單重複；收藏仍是對話框（階段 5）；look-showcase.js 手機導覽 #mobileQuickGrid 步驟會被略過；look-clean.css 的 .mobile-quick-grid 死碼留階段 6；桌機 CLS 約 0.04。
- 2026-11-12 深夜：使用者要首頁有「最新／最夯／最熱」並同意擴大統計。**main b3b1862 上線**：每天只記被開最多次的前 50 張卡（`createCardHotStats`，前端 openCard 帶 `?open=1` 才算、機器人不算），migration `20261112200000_card_hot_daily` 已套用並實測（card_hot_add 只留前 50、刪 35 天前；card_hot_top 不回傳次數；anon 無權限），`GET /api/hot-cards` 近 7 天至少 3 次才上榜、快取 1 小時，隱私頁與 PRODUCT_PLAN 已改。**redesign-v2 5effb2c**：`home-rails.js` 首頁夜空下方「最新｜最夯｜最熱」分段（最新＝原 #homeLatest、最夯＝price-movers up 前 6 共用請求與 ⓘ、最熱＝/api/hot-cards 前 12，沒資料顯示兔子空白狀態）、手機頂欄搜尋框加寬；已併 main，848 測試過。待查：正式站 10 分鐘後 card_hot_daily 是否開始有列；首次導覽在預設選「最熱」時第三步（最新系列）會略過；手機頂欄選單長名稱會截字。下一步：等使用者看預覽後做階段 2（側欄）。
- 2026-11-12 晚：**第 3 波開工**，分支 `redesign-v2`（不進 main）。de74bad：ADR 0056（B′、紙感、REDESIGN 決定 3–11 全照建議）、PRODUCT_PLAN 第 4／5 節加「合併後生效」註記、REDESIGN_PLAN 狀態改已拍板。784a5df **階段 1**（sonnet-worker 實作、Opus 審）：新檔 `look-v2.css`（三層底色、框線、字四級、按鈕三種紙感、手機 12px／44px 下限，首頁夜空區不動）、`window.infoTip()`（ui-actions.js，`<details>` 做的 ⓘ，Esc 先關說明）、漲跌榜標題下只留「歐洲平台參考價，不是成交價」其餘進 ⓘ、`setFilterSummary()` 把價格範圍說明移進 `#priceInfo`；823 測試過。截圖給使用者預覽中，**等使用者看過再做階段 2**（側欄）。已知：手機頂欄搜尋框被遊戲／版本選單擠窄（「噴火龍」只露兩字）；price-timeline 圖表說明、收藏對話框說明、series-navigator「系列圖不是卡盒封面」留到階段 4／5 處理；手機不顯示價格範圍 ⓘ（原本手機就不顯示篩選摘要）。每階段開始前先把 main 併進 redesign-v2。
- 2026-11-12 晚：**第 2 波上線**（main a9317f7，CI 綠）。使用者拍板第 3 節全照建議。做完：F4 每日頁面開啟總數（`providers/page-stats.mjs`；home/game/series/card/search/other/bot，只存總數，10 分鐘 flush、SIGTERM 先送；管理端點 `/api/admin/page-stats?days=30`）、C3 容量（`db_size_report()`；admin health 有 `storage` 詳細，公開 `/api/catalog/health` 只回 `storage.status`，≥430 MB 為 near-limit）、migration `20261112130000_page_stats_and_db_size` **已套用正式庫**並實測（加總、丟未知欄位、anon 無權限）；B6 手機首次不自動跳導覽改「✦ 看導覽」鈕（桌機照舊）；D2 頁尾（資料收錄狀態、隱私說明、資料來源、勘誤回報、聯絡我們，a[data-spa] 站內導覽）；D3 系列頁與詳細頁麵包屑；G2 聯絡：信箱 **cardscopetw@gmail.com**（使用者開設）、勘誤 Google 表單（網址在 index.html），security.txt 已換真信箱；PRODUCT_PLAN 寫明每日頁面總數是唯一統計例外。agy（gemini-4-argon-medium）唯讀審查無確定錯誤，採納三個小修（站內導覽後焦點、等待期間縮成手機寬不開導覽、SIGTERM 先停計時器）。
  - **資料庫 431 → 423 MB**（同日 17:30 清空間）：刪掉兩個被其他索引完全涵蓋的多餘索引（`tcg_printings_card_region_idx`、`card_images_card_id_idx`，migration `20261112180000_drop_redundant_indexes`，已套用，查詢改走 region_card／唯一鍵索引）。實測沒有其他可回收空間：各表本體與實際資料差不到 10%，`REINDEX CONCURRENTLY` tcg_cards／tcg_printings 只省 1 MB，price_snapshots 已有 30 天封存（ADR 0046）、穩定約 42 MB，metadata 的 providerImageUrl／imageLarge 不是 image_url 的重複。剩約 17 MB 到煞車線、77 MB 到 500 MB 上限；再要空間只能動資料（例如刪 metadata 的來源證據與雜湊，約 11 MB，要先確認稽核用途）或升級方案。公開 health 低於 430 MB 已回 ok（快取一小時）。請使用者同意後在 UptimeRobot 加 GET `/api/catalog/health` 關鍵字監測（UptimeRobot 目前用 HEAD 打首頁）。
  - 待做：第 3 波（重新設計分支，決定 7 照建議）、第 4 波 C2 搬家（決定 1 網域要使用者購買，建議 .tw 或 .cc）、C1 卡片頁基準重量、遊戲頁手機 CLS 0.804。
- 2026-11-12 深夜：全站改善計畫第 1 波第一批上線（Opus 帶 4 個 sonnet-worker，各自 worktree，Opus 審 diff 後在 `wave1` 整合，783/783、`npm run check` 綠）。做完：A1 限流（無 cf-connecting-ip 用 socket IP、health 納入）、A2（Permissions-Policy 留 gyroscope/accelerometer 給自己、COOP、API `default-src 'none'`、`/.well-known/security.txt` 聯絡方式是**佔位，等決定 5**）、A3（收藏卡號未跳脫、漲跌榜 cardUrl 與商品 sourceUrl 未檢查 https 已修；`series-navigator.js` renderTrends 的 cardUrl 仍未檢查 https，排給 W2b）、A4（check 改掃 git ls-files 全部 JS，加進 CI）、A5（預覽只聽 127.0.0.1；git 歷史掃描無疑似真金鑰）、A6（actions 釘 SHA＋Dependabot）、B1（cards() 載入中空列表不畫空白狀態）、B2／F2（前後端標題同格式，卡片「名（原文） 卡號 稀有度｜系列｜CardScope」）、B3（**設計如此**：桌機漲跌榜在首屏下方、串行載入 2–3.5 秒、fx-pre 捲到才顯示）、B5（manifest theme_color、sw 只把無參數首頁存進 '/'，版本 v2）、F1（卡片／系列頁 hero h1 由伺服器換成卡名系列名；about／privacy 有 SEO 並進 sitemap）、F3（`og-default-1200x630.png`、預設圖時 summary_large_image）、G4、C1（計畫書第 8 節，單次量測；遊戲頁手機 CLS 0.804 待查）。錯誤日誌改成只記路徑（不記搜尋字）。隱私／資料來源文案在 `docs/PAGE_COPY_PRIVACY_SOURCES.md`（含聯絡 TODO 兩行，不能直接上線）。
  - W2b（同日上線）：B4 版本切換焦點留在按鈕、#detail[aria-busy] 期間 document 捕獲階段擋 click／Enter／Space；B5a 開卡不再打 /api/reports、回報分頁刪除、coverage 只在 about 載入（index.html window.onAboutView）；B5b 不寫死「五個」、收錄格線 auto-fit；全頁只剩 .hero-intro 一個 h1；D1 先修點（theme-binder.css 用 :has(#cardsSection.has-results) 讓搜尋結果頂欄有搜尋框）；?view=privacy 隱私說明＋資料來源表（聯絡方式兩處留 HTML 註解等決定 5）；series-navigator renderTrends 連結限 https。beta-browser-smoke 的 optionalServiceFailures 改 >=1（reports 那項不再發生）。
  - CI（Beta reliability）修回綠燈（main 7898303）。W2b 的頂欄規則 `:not(:has(#id))` 權重太高蓋掉 look-clean 的手機規則，手機首頁頂欄搜尋框消失，已改 `:where()`。另修三個**第 1 波之前就存在**的冒煙測試失敗：首頁「重看導覽」焦點框在淺色祖先上量到 1.08:1（按鈕改半透明深底＋內側焦點框）；fixture 系列沒有發售日，桌機首次導覽只剩兩個目標不會開（只在導覽那一頁給日期，否則會先用掉「第一次瀏覽失敗」的計數）；200% 縮放關閉鈕在開卡 View Transition 期間 elementFromPoint 拿到 html（改 waitForFunction 等 3 秒）。本機跑冒煙測試要用 LF checkout（`git -c core.autocrlf=false worktree add`），否則 inline script 雜湊不符、CSP 擋掉腳本。
  - 第 1 波已全部完成（C1 例外：卡片頁基準用的 pokemon-mew-ex 不是有效 ID，量到的是首頁，要用真卡網址重量）。另待查：遊戲頁手機 CLS 0.804；部分系列 nameZh 含「｜」讓標題多一段；Windows 本機 CRLF 下 server.mjs 算的 inline script 雜湊與瀏覽器不符（正式站 LF 無影響，本機實測要用 LF 複本）。下一步是第 2 波，等使用者回答計畫書第 3 節。
- 2026-11-12 晚：全站改善計畫書 `docs/SITE_IMPROVEMENT_PLAN.md`（Fable 起草，草案）：安全、功能、效能、導覽、版面、SEO／行銷、信任七個工作流，版面部分沿用 REDESIGN_PLAN。第 3 節八個決定等使用者拍板；第 5 節「第 1 波」不用等決定，可由 Opus 帶 sonnet-worker 直接開工（四個 worker 的檔案分配已排好）。這次只寫文件，沒有改程式。
- 2026-11-12 晚：使用者決定**示範影片先不用聲音**。`cardscope.mjs` 拿掉 `voice`（註解留恢復寫法），錄影程式沒旁白時字幕至少停 max(2.2 秒, 每字 0.2 秒)；影片 45.3 秒、無音軌。試過但都沒被選：剪映 9 個 VIP 童聲（.demo-out/voice/vip）、使用者自己錄 8 句（voice-lab/rec）經 Seed-VC 轉童聲再調圓潤（.demo-out/voice/me，使用者評「太尖、不夠圓潤」）。之後要重啟配音，先請使用者給一個「就是這種」的參考聲音，別再盲調參數。
- 2026-11-12：本機語音工具裝在專案外 `C:\Users\99wye\voice-lab\`（Qwen3-TTS、BreezyVoice、Seed-VC，各自 uv 環境，README 有指令）。已產生三種試聽：Qwen 童聲、BreezyVoice 台灣腔底聲、BreezyVoice→Seed-VC 台灣腔童聲（.demo-out/voice/1-3*.mp3），等使用者選；影片仍是剪映萌娃版。
- 2026-11-11 晚：煤炭旁白改用剪映「萌娃」（免費音色，像 AI 小貓影片的奶音），8 句存 `assets/brand/voice/mengwa/n.wav`，腳本 `voice:{dir,tempo:1.15}`；錄影程式支援 `voice.dir` 現成音檔與 `d.hush()`（等旁白講完再換頁）。影片 54.4 秒。口音仍待使用者審核。作法見 BRAND_RABBIT.md（一次只唸一句，8 句一起會卡住）。jianying-mcp 的 export_draft 在 cp950 主控台會因中文訊息失敗，沒用它。
- 2026-11-11：兔子素材統一：規格 `docs/BRAND_RABBIT.md`（唯一來源，AGENTS.md 已指向）、對照表 `assets/brand/rabbit-model-sheet.jpg`、去背腳本 `scripts/rabbit-key.py`；嚮導姿勢圖搬到 `assets/brand/guide/`。示範影片加旁白（edge-tts，`pip install edge-tts`；腳本 `voice`＋每句 `say`，快取在 .demo-out/voice-cache）與兔子滑入／跳躍／晃動；影片變 51.7 秒。兔子叫**煤炭、男生**；使用者不要大陸口音，聲音暫用台灣雲哲升調（樣本 J–L 待審）；煤炭改成四腳跳（hop-1～4，agy 生圖額度用完所以落地格用蹲姿代替）、落點避開目標與字幕、放大到 320；煤炭會用 `d.guide()` 跳到操作旁邊；影片 43 秒。錄影的嚮導序列先把姿勢圖複製進工作資料夾再硬連結（NTFS 單檔 1023 連結上限）。zh-TW-YunJheNeural 不接受 pitch/rate 參數、句子常不回聲音，別用。
- 2026-11-11：示範影片加兔子嚮導：姿勢圖（現在在 `assets/brand/guide/`，原本放 `scripts/demos/guide/*.png`）（agy 的 image-generator 生成綠幕圖，Claude 去背、共用裁切框對齊；idle 用 talk-a 的複本，因原 idle 劍咬在嘴裡會跳位置）。腳本設 `guide:{dir}` 才疊，時間軸在 `scripts/guide-track.mjs`（有測試），字幕可帶 `{pose:'point'|'cheer'}`。已知小缺點：兔子蓋住網站左下角「暫停動畫」鈕。
- 2026-11-11：整體重新設計計畫書 docs/REDESIGN_PLAN.md：**方向已定 B′**（展示首頁＋卡冊內頁），第 5 節其餘細項仍待決定，使用者說拍板前不得動工。拍板後 Opus 主導、Sonnet 實作，在分支 redesign-v2 做、不進 main。本機有未提交的預覽稿 look-next.css 與 index.html 載入它的那一行，不要提交上線。
- 2026-11-11：詳細視窗配色第二輪（look-clean.css 檔尾區塊）：框線 #D5CCBB→#E7E1D4、分隔線更淡；遊戲色不再整塊塗（分頁選中改白底浮起＋遊戲色字、遊戲標籤與目前版本列改淡底）；面板標題退成 12px 灰褐小標；標籤字 13px 灰褐。分工改為 Fable 5.2 主導設計／美編／架構，Opus、Sonnet 當代理。
- 2026-11-10：示範影片 v3 重錄完成（33.7 秒）。先前「預熱時按 Enter 沒送出」查明不是網站錯誤（本機預覽真人打字後立刻 Enter 可正常搜尋），改成預熱直接開搜尋網址並預查搜尋建議（fields=suggest）；換版本後改等  才點價格分頁。
- 2026-11-10：示範影片看出的兩處網站閃動已修。(1) `scrollBelowHeader` 距離超過一個畫面高時直接跳（首頁搜尋原本平滑捲過最新系列與時事區）；導覽「圖鑑」、選系列的長距離捲動也一併變成直接跳。(2) 詳細視窗切換版本（keepPosition）不再清成「正在載入…」（index.html 的 MutationObserver 會換成骨架），改在 `#detail` 加 `aria-busy` 讓舊內容變淡、擋點擊；新內容寫入、失敗或改走一般開卡時移除。未處理（agy 審查提到、屬既有行為）：切換後鍵盤焦點掉回 body、載入中仍可用鍵盤觸發舊內容的按鈕。首頁載入時標題淡入是既有進場動畫，未改。
- 2026-11-10：詳細視窗分區（ui-enhancements.js 包 `.dpanel` 面板：卡片資料／系列與來源／收錄版本／價格走勢／各版本價格對照；遊戲色小膠囊 `.detail-ip`；`.detail` 帶 `data-ip` 跟該卡遊戲色；資訊／價格改分段按鈕框；目前版本 `is-current`）。未框：有技能文字時的「卡片文字」區塊（測試 regex 綁定）；價格面板內 `.ptl-*` 自帶框，會框中有框。互動特效 `look-effects.css/.js`（新檔，index.html 載入）：頂級稀有度全息光、加入收藏迸發、價格圖畫入＋數字跳動、系列／漲跌榜／時事進場、開卡 View Transition、手機「傾斜卡片」（陀螺儀，iOS 授權只在按鈕 click）。三道閘門：reduced-motion、data-cs-paused、hover 裝置。未驗：真機陀螺儀與 iOS 授權、reduced-motion 實測、轉場飛行畫面。卡牌開包特效延後。示範影片錄影工具 `scripts/record-demo.mjs`＋`scripts/demos/cardscope.mjs`（`node scripts/record-demo.mjs cardscope`，要 ffmpeg，用 DEMO_FFMPEG 指定；輸出 .demo-out/，已 gitignore）。
- 2026-11-09：手機原生感一輪（mobile-native skill，只在內建瀏覽器 375×812 模擬驗證，未上實機）。look-clean.css 末段：拿掉點擊灰藍閃框、text-size-adjust、按鈕 touch-action:manipulation 與長按不選字；觸控裝置（pointer:coarse）輸入框一律 16px（原本 #q 14px、手機遊戲／版本選單 13px，iOS 點下去會放大整頁）；hover:none 時卡片／入口不再停在浮起狀態，改給按下回饋。theme-color 改成手機頂欄米白 #F8F5EE。手機搜尋框 placeholder 縮成「卡名或卡號」（16px 才放得下）。未做：viewport-fit=cover（env(safe-area) 目前都是 0，但不開也不會被瀏海遮；開了要補左右安全區，需實機驗證）、manifest theme_color 仍是深色 #16132A、其餘約 70 條未分流的 :hover（多為顏色變化，影響小）。
- 2026-11-09：設計審查 (b)(c)(d) 上線，(e) 使用者決定不做（自加 SAMPLE 浮水印保留）。(b) 首頁單卡預覽隱藏 .card-actions（☆、−0＋），點卡照常開詳細頁；(c) ≥761px 隱藏 nav.bottom、body 底部留白歸零（頂欄已有同樣三鈕），手機保留；(d) 首頁「最新系列」拿掉兔子黑磚（series-band.js 188 行）；11-09 依使用者要求遊戲頁系列列的兔子磚也拿掉，mascotNewTile 與相關 CSS 一併刪除。
- 2026-11-08：設計審查 (a) 低風險項目上線。(1) 漲跌榜美版卡名：migration 20261108090000 `price_movers` 多回傳 name_en（drop 後重建，已套用到 Supabase），server 名稱後備加 row.name_en，前 20 名不再顯示卡號。(2) price-movers.js：警語只在榜單上方寫一次、日期改 MM/DD、副標與 meta.note 白話化。(3) 時事來源：providers/market-events.mjs `SOURCE_NAMES` 網域→網站名稱（沒對到照舊顯示網域）。(4) 白話文案：搜尋跨 IP→一次搜全部遊戲、可靠價格→參考價、買取價→店家收購價、拿掉「比對基準」標籤、同名推導→參考同名譯名、觀測→更新、資料庫目前觀測→目前已收錄（持續補齊中）、單卡推送→本彈高稀有度卡預覽、歐洲賣家最低賣→歐洲最低掛牌價。未改：收錄狀態面板（#coverageStatus）裡的「完整分母未核定」等字樣、已停用的遊々亭區塊。
- 2026-11-08：首頁桌面配色「方案一」（使用者從 agy 設計審查選定，部分推翻 ADR 0050 的整片深色）：深色只留在搜尋區，由 look-showcase.css `.hero::before` 以 grid-row:1/4 畫在標題／搜尋／範例＋兔子後方，往外補回 .hero 內距；遊戲入口、版本、最新系列、單卡預覽改回米白底（look-clean.css 刪掉深色覆寫，左右以負 margin 對齊下方區塊）。順帶修好預覽卡價格／系列字在深底看不見。手機不變。未做（等使用者選）：漲跌榜美版卡名顯示數字（price_movers 沒選 name_en）、漲跌警語每張重複、時事來源顯示網址、白話文案、預覽卡 ☆／−0＋、桌機底部導覽列、兔子黑磚、自加 SAMPLE 浮水印。
- 2026-11-07：全面檢查（3 個 sonnet 唯讀子代理＋agy gemini-4-argon-high，agy 9 分鐘逾時只回部分）後修正上線（main 6966498、f067cde）。資料庫 450→419 MB：REINDEX CONCURRENTLY tcg_cards／tcg_printings／card_images／tcg_card_names（索引膨脹），價格快照 11-06、11-07 被 DB_SIZE_BRAKE 擋下，下一輪會恢復；price-snapshot 卡 running 9 天的 id 178 標 failed。遊戲王新卡沒圖的原因：排程同步在 refreshBrowseKeys 的 browse_keys_stale 逾時丟錯，跳過後面的 cacheYugiohImages（09-02 後沒新增）；已改為回報不丟錯，下次 ygoprodeck 同步會補 60 張。搜尋建議帶 region、fields=suggest（printings 只留 1 筆，黑魔導 90→5 KB）、舊結果不可選、組字不查、aria-live。系列區：網格收合後才捲到卡表、篩選時按鈕顯示收合、焦點、44px、減少動態、首頁深底翻頁鈕。後端：catalog／coverage-trends 測試改動態 port（偶發失敗原因）、/api/reports 跳脫萬用字元、syncOnePiece 逐頁解析不留 HTML、刪死碼。未做：首頁背景載入 coverage（實測 382 KB，非 agy 說的 3 MB）、卡牆收藏鈕整片重繪、手機首屏控制項重複、搜尋建議資料庫延遲約 1 秒、桃歹郎exSAR／皮卡丘UR日版 漏拆、台版約 110 系列無日期。
- 2026-11-07：台版最新系列沒出現 30th CELEBRATION：台版 M6a 等系列 release_date 是空的（台版官方卡表計畫 `pokemon-tw-official-series-plan.mjs` 寫 null，之前有日期的是另外手補），沒日期的系列排在最後。已從台版官方頁補 6 筆（metadata.releaseDateBasis 記來源）：M6a、MF 2026-09-16，MC 2026-01-16，M2a 2025-12-05、M4 2026-03-27、SV9 2025-02-07（後三者官方頁沒寫年份，以日版日期推年份、星期吻合）。前端排序另加後備（main a3e36a0）：沒日期的非日版系列借日版同代號系列日期排序（寶可夢美版不借），只用於排序。台版仍約 100 個系列沒有日期（多為較舊的 SV／S 與牌組），未補。
- 2026-11-06：系列瀏覽改版（main 8d2fb17，使用者說版本切換不直覺、全部系列滑著找沒效率，和 agy gemini-4-argon-high 唯讀討論後做「方案一」兩步）。series-band.js：(1) 分頁順序改成全部系列／最近瀏覽／世代或年代分頁在前，密封商品等商品分類在後（分隔線 starts-eras 改標在第一個商品分頁）。(2) 切版本留在同代號系列：document capture 階段的 change 記下 `pendingSame`，包裝 `loadGameCards` 在沒有指定入口時改開它；`sameSeries` 同遊戲同代號，寶可夢不和美版互相對應（系列切法不同）。(3) 系列標題下「其他版本：台版 SV6a」鈕（.selected-other-regions）。(4) 系列多於 8 個時，版本列右側有篩選框（名稱／代號，不分分頁）與「展開全部」；展開或篩選時 .series-band.is-grid 變多排 grid（每次 120 個，「顯示更多」），從網格選系列後自動收回單排。未做：方案二的系列選擇面板／手機底部抽屜。全套測試偶發 1 個失敗、重跑 3 次都過，未查是哪一個。
- 2026-11-06：系列橫列（遊戲頁 #seriesBand、首頁 #homeLatest）左右加翻頁鈕（main cfbf5b5，series-band.js `railNav`、look-clean.css `.rail-nav`）：一次捲約八成寬；11-06 bf49ed4 依使用者回饋改成橫列兩側獨立欄（不疊在系列格上）、以 --rail-mid 對齊系列圖中心、深色圓鈕＋SVG 箭頭，捲到頭那側變淡；沒溢出不出現；只在滑鼠裝置（hover:hover、pointer:fine）顯示，手機照常手滑。
- 2026-11-05：搜尋修正（main 219663c）。(1) 卡名後直接黏稀有度代碼（「阿爾宙斯UR」「ピカチュウSAR」）在 `parseSearchQuery` 先拆開再解析；只拆非 ASCII 字後接 2–5 個英文字母且是已知代碼的情況，噴火龍ex、阿爾宙斯VSTAR 不受影響。(2) 搜尋框（#q、#heroQ）輸入即時建議：`installSearchSuggest`（ui-enhancements.js 末段），停 0.25 秒查 `/api/search?limit=6`，列卡圖＋名稱＋遊戲／卡號／稀有度，點或 Enter 開卡，帶稀有度時第一列說明拆解結果，超過 6 筆給「查看全部 N 筆結果」。清單 position:fixed 掛在 body（.search 有 overflow:hidden），手機寬度至少 340px。測試 725/725。
- 2026-11-05：遊戲王日版（yugioh-neuron）從沒完成過一輪：每輪約 21 分鐘時 JavaScript heap out of memory（Render exit 134，11-04 17:27、11-05 00:18、06:53），整站跟著重啟。原因是 `parseYgoJpDetail` 取出的字串是整頁 HTML 的切片，留在 printings 裡讓整頁無法回收；`collectYugiohJp` 改成 JSON 來回複製（main 9d2bd09，本機 600 頁 248→7 MB）。開機後第一次排程把開機前的 catalog running 列標 failed（`closeInterruptedCatalogRuns`）。部署後 09:05 UTC 那輪首次 completed（09:33，處理 1,200 張、日版 printing 1,269 筆、補日文名 1,200 張，期間無 server_failed）；尚待 12,410 張，每小時接續一輪，約 11 輪跑完。下次確認：`catalog_sync_runs` 的 yugioh-neuron 持續 completed、Render 沒有 exit 134。缺圖盤點：寶可夢實際缺 23 張（日版 SM 時代 SR、M6 分割圖競技場、M6a B/G/R 夢幻、台版 SV-P no0～3），官網與 TCGdex 都沒有，未補；M6a 104～135 經台版同卡已有圖。遊戲王 26 張新卡 YGOPRODeck 已有圖，會在下次 ygoprodeck 同步（約 11-06 04:17 UTC）時由 `cacheYugiohImages` 快取。價格：寶可夢快照 11-05 已寫入，遊戲王由 YGOPRODeck 即時價，其他遊戲依使用者決定維持無價格。
- 2026-11-05：單卡視窗改版（main 8f888d6，和 agy gemini-4-argon-high 唯讀討論後取高效益項）。左欄順序：卡圖 → 遊戲 → 卡名 → 原文名副標（`.detail-subname`）→ 價格列 → 收藏＋分享並排（`.detail-actions`，分享鈕由 navigation-state.js 插入）→ 卡號／稀有度。中文名列只在待補、帶標記或同名推導時出現；原文名列移除。左欄固定 300px（拿掉價格分頁 340px 規則），切分頁不跳。參考價逾時時 server 在卡片資料加 `referencePriceFailed`，價格列改成重試鈕。無卡面文字時只留一行 `.card-text-empty`。沒採用：預設開價格分頁（違反 ADR 0042/0044 延遲載入）、手機 sticky 頂列（既有捲動容器問題未解）、滑動切卡、篩選鈕改分段控制（使用者之後同意，已做：main 2d58d57，`.ptl-chip.on` 白底細框、`.ptl-seg` 3px 內距分段、選中白底微陰影，外框仍 44px）。
- 2026-11-05：使用者看過 Collectr／TCGplayer 對照圖後要「三項都做」，已全部上線（main a25b7aa）。(1) 詳細頁卡名下價格列（`detailPriceMarkup`）：同來源同版本的即時價比快照新時改用即時價，漲跌以 `changeBase` 重算，和價格分頁數字一致。(2) 卡牆近 7 天漲跌：新 RPC `price_reference_prior`（migration 20261105120000，已套正式庫，只給 service_role），手機 4 欄漲跌放價格下方一行。(3) 走勢圖線尾實心圓點、左上角「這段 ↑/↓ X%」。另修：卡片 API 參考價查詢逾時（冷啟動 1.5 秒）時回 no-store，避免瀏覽器快取沒價格的版本。測試 722/722。注意：卡牆／價格列的「近 7 天」比的是 7 天前（含）最後一筆快照，價格分頁的「比 MM-DD」比的是範圍起點，兩者可能方向不同（例如噴火龍 ex 199：近 7 天 ▲12.8%、比 10-16 ↓12%）。
- 2026-11-05：遊戲王日版第二輪（11-04 17:06 UTC 開始）卡在 running，多半被部署打斷；6 小時後（約 23:06 UTC）排程視為過期會重跑，接手請查 `catalog_sync_runs` 的 `yugioh-neuron`。
- 2026-11-05：價格分頁／趨勢圖／卡牆改版上線（main `077e801`，使用者要求與 agy〔Gemini 4 Argon High〕討論「市售等級」後「連第二批一起做」）。修正：價格歷史 API 去掉 `tcgapi-` 前綴、均價改用 API 匯率、即時價與快照差一天同價不重複加點、週月資料不足時防呆、手機 `.ptl-head` 取消 sticky、首頁桌機改紅漲綠跌（全站 #C4000F／#1F6F43）。介面：進場停在最新不自動播放、拿掉卡圖跟著轉、控制列收成上下兩排、最高最低點直接標在圖上、單一墨色主線＋漸層、讀數改固定四格、「行情與比價」合併、TCGplayer 有 idProduct 直連商品頁（Cardmarket 的 sourceUrl 其實是 TCGdex，仍走搜尋）、卡牆參考價一行（NT$＋CM／TCG）、放大檢視雙擊 1x↔2.5x。未做：圖上加本卡系列發售日（前端拿不到發售日）。已知：手機詳細頁的分頁列 sticky 實際不生效（捲動容器問題，改版前就是如此）。測試 713/713。
- 2026-11-05：使用者回「都收 開始做」（ADR 0055）。(1) 航海王美版（806d55a）：同一個 syncOnePiece 也讀 en.onepiece-cardgame.com（61 系列），乾跑 4,945 張、4,609 張對到既有卡掛 region US 版本（`provider_id` `us:`）、336 張美版獨有另建卡（englishOnly）；美版圖有 SAMPLE 浮水印，前端已標。正式庫等下次航海王同步（約 11-06 05:17 UTC）自動寫入，接手請查 `select count(*) from tcg_printings where source='onepiece-official' and region='US'`。美版讀取失敗會讓整輪航海王同步失敗。(2) 遊戲王日版（c01d3fd、ad7e01f，精簡版）：`providers/yugioh-official-jp.mjs`，以 YGOPRODeck `misc_info.konami_id`（= 官方 cid）對到既有卡，每張卡每種卡圖（ciid）只寫一筆 region JP 版本（取最早日版收錄的卡號／稀有度，`provider_id` `jp:<cid>:<ciid>`，metadata.packCodes 最多 30 個），只補空的 name_ja，不建日版系列。約 1.4 萬筆、約 13 MB；每輪上限約 1,200 個請求，沒補完下個小時續跑（約 12 輪），補完後每 72 小時一輪。OCG 獨有、庫裡沒有的約 377 張只回報（`missingCardSample`），沒建卡。另修 `image-cache.mjs`：遊戲王快取圖只 PATCH `source=ygoprodeck` 的版本，避免蓋掉日版圖。官方站有 Imperva，Render IP 會不會被擋未驗證，接手請先看 `catalog_sync_runs` 的 `yugioh-official-jp`（provider 名以程式為準）前幾輪。
- 2026-11-05：資料庫容量：查到 440 MB（煞車線），`VACUUM FULL browse_card_keys_mat`（56→22 MB）與 `tcg_card_names` 後 406 MB。完整版遊戲王日版（約 7 萬版本、約 66 MB）放不下，所以改精簡版；日版與航海王美版都寫入後預估約 425 MB，只剩約 15 MB 空間。`tcg_card_names` 只有 2,011 筆卻 25 MB，VACUUM FULL 後沒變小，未查原因。
- 2026-11-05：芙莉蓮加美版（b3d88d2、6858ef0）。英文官方站 en.ws-tcg.com（作品編號 183）只有 S108 補充包（expansion 240）與試玩牌組（239），沒有新裝版／Vol.2；沒有 JSON API，讀 HTML（`/cardlist/` 取擴充包選項、`searchresults` 第一頁帶 max_page、之後 `cardsearch_ex`，約 20 個請求）。卡號 E001↔001、TE01↔T01 一對一，264 張全部對到日版卡，掛 region US 版本（`provider_id` `en:` 開頭）並補 name_en；英文獨有 5 張 PE 推廣卡另建卡（id `weiss-en-…`、metadata.englishOnly）。已用 Supabase MCP 直接寫入正式庫（269 個版本、5 張新卡），正式站搜尋「Frieren Dozing Off」英文卡圖正常顯示；之後每 72 小時的 Weiss 同步會自動跳過已有的列（下次約 11-07 UTC 10:20）。CSP img-src 加 `https://en.ws-tcg.com`；官方卡表名稱解碼改成支援所有數字實體（`&#039;`）。本機 Node 連不到 ws-tcg.com（連到 10.21.3.1），乾跑時日文 API 改用 curl，正式站不受影響。
- 2026-11-05：TCG API 補圖已寫入 175 張 `card_images`（source tcgplayer），寶可夢日版沒有圖的剩 48 張。
- 2026-11-05：漲跌榜卡圖修正（0c45949，migration `20261105090000` 已套用正式庫）：`price_movers` 原本只取版本列 image_url，官方日站補圖的卡（SM7-067、SM5S-031 稜鏡之星）顯示待補；改成沒有時用 `card_images` 主圖（排除 not-displayable），40/40 都有圖。`/api/price-movers` 快取一小時。
- 2026-11-05：芙莉蓮與七龍珠的美版版本都掛在原地區的系列下（系列地區是 JP／TW），所以遊戲頁的地區按鈕不會出現「美版」，美版只在詳細頁與搜尋出現；兩者一致，未改。
- 2026-11-05 評估剩下的三版補圖：(1) 遊戲王繁中版：官方 DB 語系有 ja／en／ae／cn／ko 等，沒有繁中，查不到官方繁中來源。(2) 遊戲王日版：source-registry `yugioh-neuron` 為 link-only、permission-pending，不收資料，需使用者決定。(3) 航海王美版：en.onepiece-cardgame.com（`/cardlist/` 會轉到 `?series=569117`；robots.txt 回 404）。ADR 0027 的風險接受只涵蓋亞洲英文與繁中卡表，但使用者 11-04 說三版補齊不需再詢問，可做；約 5,000 張、數十個系列，建議下個對話照航海王既有同步（`providers/catalog-sync.mjs` 的 syncOnePiece）加美版，卡號與亞洲英文版應相同，掛 region US 版本。
- 本機分支 `harden/ratelimit-socket-fallback` 有未推送的改動（限流沒有 cf-connecting-ip 時改用 socket IP、README 文案、.gitignore 加 claude-red），不是這次的工作，沒動。
- 2026-11-04：使用者要求「全部卡圖先補齊（台／美／日三版），不需再詢問」。盤點（以 tcg_printings 的 region 計）：寶可夢三版齊（日版缺 223 由 TCG API 補、台版 SV-P no0–no3 版本不明待補）；航海王台版 5,026 張即日文卡面（亞洲版就是日文卡），日本官網系列代號與台版完全相同，所以不另收日版；七龍珠 FW 台版圖即日文卡面，349d3d5 加美版：讀 fw/en/cardlist（31 個收錄彈頁＋7 個稀有度頁），既有 3,149 張掛英文版本（region US、`provider_id` 以 `en:` 開頭）並補 name_en，英文獨有約 1,200 個活動包平行版／英文推廣卡另建卡（metadata.englishOnly）。乾跑對官網驗證過；第一次正式寫入要等下次七龍珠同步（約 11-04 UTC 20:17）。遊戲王缺圖 26 張是新卡（含 1014020xx 暫時 ID 與正式 ID 重複各一），等下次 YGO 同步與快取。**還沒做**：航海王美版（en.onepiece-cardgame.com，與亞洲英文版圖幾乎相同，優先度低）（Weiss 依 PRODUCT_PLAN 只收芙莉蓮，日版與英文版 11-05 都齊了）、遊戲王日版（官方 DB 目前只放連結）與繁中版（是否有正式發行未查）。
- 2026-11-03：TCG API 補圖上線（`providers/tcgapi-pricing.mjs` 的 `matchSetImages`、RPC `image_tcgapi_targets`、`card_images.source='tcgplayer'`、前端標「TCGplayer 卡圖」）。每天的 TCG API 工作先補圖再抓價，補圖每 7 天一次；額度用完中斷時不記錄，隔天接著補。上線後第一輪（UTC 16:11）因當天額度已被 10:28 抓價與試查用掉，沒寫入任何圖（目標仍 41 系列、194 張）；預計 11-04 UTC 16:11 左右第一次真正補圖。接手方請查 `select count(*) from card_images where source='tcgplayer'`。風險：TCGplayer 商品圖外連條款未確認；TCG API 免費方案限非商業。
- 2026-11-03：TCG API 卡圖試查（臨時端點已上線再移除，正式站回 404）。卡片資料有 `image_url`，格式固定 `https://product-images.tcgplayer.com/fit-in/400x400/<tcgplayer_id>.jpg`（1000x1000 也可用）。缺圖的 SM／S 金卡與 HR 有收：SM3N 063/051、S8 119/100、S8b 280/184 都查到。若要正式用：照抓價的對應規則（系列名「代號:」唯一、卡號斜線前數字唯一）寫 `card_images`，每個系列約 1–2 次請求、約 45 個系列，要跟抓價共用每天 100 次；圖是 TCGplayer 的商品掃描圖，外連使用的條款未確認。待使用者決定。
- 2026-11-03：補洞第二輪。基本能量 21 張（M6a 8、MC 8、MF 5）用官方日站補圖：能量沒有卡號，改以「同系列＋同卡名、官方只有一張」對應，rights_note 註明。M6a 的 B／G／R 是字母編號的夢幻卡，不是能量，沒補。查過 Limitless TCG：卡片頁（S6H/84、SM12a/211、M6a/129）回 404、圖檔回 403，它的日版資料只收一般卡，不收 HR／UR／金卡，不能用。剩下 SM／S 時代約 150 張多是金色道具／能量（UR，資料庫標 SR）、HR 訓練家、少數 HR 寶可夢；可試的新來源只剩 TCG API 卡片資料裡可能附的 TCGplayer 商品圖（未驗證，要用 Render 上的金鑰，每天 100 次要跟抓價共用、非商業）。
- 2026-11-03：「圖片待補」全面盤點。全庫 280 張卡自己沒有圖（寶可夢日版 250、遊戲王 BETB 26、台版 SV-P 4）。修正：(1) 前端 `resilientImage` 原本在本卡沒圖時直接顯示待補、不看伺服器已給的 `fallbackImageUrls`；改成直接用其他版本同一張卡的圖並標「其他版本卡圖」，詳細頁同樣帶入；搜尋選了版本時，被濾掉的同作品層卡的圖也帶進 `fallbackImageUrls`（server `searchCatalogDatabase`）。M6a 的 AR／SAR 等 29 張因此有圖，正式站已確認。(2) 補 6 張自己的圖：TCGdex 新出的 SV1a-069、SV1S-076、SV1V-075，官方日站 M6-098、M6-099、M6a-156（官方日站逐張比對系列、卡號、卡名都相同才寫）。(3) 遊戲王 BETB：10 張是 YGOPRODeck 暫時編號（1014020xx）的舊列，各有一張同名正式密碼的卡，已把 canonical_id 併到正式卡（metadata `supersededBy`，可還原，未刪除）；另 16 張正式卡 YGOPRODeck 現在有圖了，下次遊戲王目錄同步時圖片快取會自動補上（沒有手動觸發，需要管理密鑰）。剩下真的沒有任何圖的：寶可夢 219 張，多為 SM／S 時代 HR、UR、隱藏 SR（官方日站卡片搜尋不收這類卡，已確認 M6a 的 104–135 也不收）、各系列基本能量、M6a 119／128／129／131／151／152（台版官方站也沒上），以及台版 SV-P 的 4 張未編號卡（官方台站同名卡有 3–4 個版本，分不出是哪一張，不猜）。
- 2026-11-03：日版卡補中文名 256 張（53 個日文卡名，`scripts/fill-pokemon-jp-zh-name-species.mjs`，nameZhBasis `jp-species-name`）：寶可夢名稱用 PokeAPI `pokemon_species_names.csv`（ja-Hrkt→zh-Hant，NFKC），規則有純寶可夢名＋ex/GX/V…、阿羅拉等地區形態、漢字前綴只在台版恰好有一張同字的卡名時才用（名探偵ピカチュウ→名偵探皮卡丘）。跟既有官方中文名衝突的寶可夢不用（サーナイト：官方 サーナイトEX 標成 M沙奈朵EX，疑似資料問題未修）。這次因 `run-sql.mjs` 的管理權杖失效（HTTP 401），改用 Supabase MCP 撈名單、離線算計畫再寫入；腳本本身的 `--apply` 要等權杖更新才能用。剩約 900 個沒中文名的日文卡名多是訓練家／道具／能量，沒有可靠來源，沒做。另：照片裡的伊布推測是 235/BW-P（2013 7-11 寶可夢祭），資料庫沒有 BW-P／XY-P／SM-P 特典卡系列。
- 2026-11-03：匯率（ExchangeRate-API，台銀有機器人驗證、央行 API 連不上，都不能用）加防呆：新抓的日圓／美元／歐元跟一週內上一筆差超過 5% 就不採用（`fxJump`）；抓不到或被擋時沿用資料庫最後一筆，不再退回寫死的值。搜尋：選了版本搜不到但其他版本有時，`meta.otherRegion` 帶出版本，空結果頁給「改看台版的結果」按鈕（`data-search-region`），不再猜錯字。起因：使用者在日版搜「名偵探皮卡丘」0 筆，那張是台版 SV-P 050；日版卡沒有中文卡名，「名偵探皮卡丘」對不到「名探偵ピカチュウ」（未做）。
- 2026-11-03：寶可夢日版系列沒有 Cardmarket 價時（221 個系列，例如 M6a；TCGdex 已不收 M6a），改用 TCG API（tcgapi.dev）的 TCGplayer 美元市價當參考價。`providers/tcgapi-pricing.mjs` 啟動 10 分鐘後跑一輪、之後每 24 小時一輪，每輪最多 70 次請求（免費 100 次/天、非商業；回應的 `daily_remaining` 剩 30 以下就停），照 `price_tcgapi_targets` 最久沒補的系列先補；系列以名稱「代號:」對應、卡號取斜線前數字，兩邊都要唯一才寫。寫進 `price_snapshots`（tcgplayer／USD／variant `tcgapi-<printing>`），`price_reference_best` 只在卡沒有 Cardmarket 價時才用（migration 20261103120000）。卡牆標「TCGplayer 參考」與 US$；系列內價格排序先換成歐元再比。Render 環境變數 `TCGAPI_KEY`（使用者已設）。shortcut：整個遊戲的價格排序歐元美元直接比。試查路徑 `/api/tcgapi-probe` 已移除。
- 2026-11-03：缺圖再補 160 張。158 張 SM／S 時代日版 HR（彩虹）、UR（金）寶可夢卡借用英文版同一張卡的圖：`card_images` 語言 en-US、source `pokemontcg`，rights_note 記錄對應的英文卡號。比對條件是同一組圖鑑編號、同類型（GX／VMAX／無）、彩虹對 Rare Rainbow、金對 Rare Secret、英文版在日版發售後 400 天內，而且只有一個候選。卡圖左下角標「英文版卡圖」（`cardEnglishStandIn`，條件是日版或台版＋images.pokemontcg.io）。S9-095、S9-097 改用 TCGdex 新出的日版圖。刻意沒補的：同一隻有多個候選的（例如白馬／黑馬蕾冠王、雙劍鎧拳的兩種流派、日蝕／黃昏的奈克洛茲瑪，共 22 張）；兩張日版對到同一張英文卡的（S8-119、S8b-280 夢幻 VMAX）；英文版沒有的 25 張；訓練家和能量 125 張（TCGdex 日版沒有英文名，對不上）；M 系列新卡。日版寶可夢還有 250 張沒有圖（含 M6a 46 張，畫面上會借用台版圖）。另：寶可夢系列整個沒有參考價時，價格排序會自動改回依編號，價格選項標「此系列沒有參考價」並停用（`noReferenceSeries`）。
- 2026-11-03：搜尋框加「×」清除鈕（`#qClear`、`leaveSearch()`）：在遊戲頁清掉搜尋會回到同一個遊戲的卡表，在首頁搜尋才回首頁。Logo 照舊回首頁。輸入框清空後按搜尋鈕也一樣會離開搜尋。已上線。
- 2026-11-03：卡圖補漏。日版官方來源 171 張卡（DPs-B 92、EP08 43、SC2 21、S8a-G 15）匯入時沒存圖，已從官方詳細頁抓圖寫進 `card_images`（source `pokemon-card-official-jp`，rights_note ADR 0031），正式站 SC2 已確認顯示。剩 373 張 TCGdex 日版卡沒有任何圖：多為 SM／S 時代的 HR、UR、隱藏 SR（例 SM3p 078–082 超夢GX），日本官方卡片搜尋本來就沒收錄，TCGdex 也沒圖，不是資料過舊；要補只能找新來源或用英文版圖對應，尚未處理。M6a 的 AR／SAR 會借用台版官方圖。另：HV-D04 商品圖網址大小寫錯（`hv-d04`→`HV-D04`）已直接改 `tcg_products`；卡牆參考價改新台幣大字、歐元小字（server 在 browse 回應加 `referencePrice.amountTwd`）。
- 2026-11-03：鑑定卡成交價已上線：寶可夢卡價格分頁的「鑑定卡成交價」區（`providers/graded-prices.mjs`、`/api/graded-prices`、`PriceTimeline.loadGraded`）。英文版用市場紀錄裡唯一的 TCGplayer 編號；沒有時用唯一的日版「系列代號＋卡號」；有多個候選就不查。只顯示 PSA 10/9、BGS 10/9.5、CGC 10/9.5、TAG 10、SGC 10、ACE 10，筆數少於 3 標「筆數少」。快取只在記憶體 24 小時（Render 重啟會重扣點），每天最多 40 次查詢（約 80 credit）。試查路徑已刪除。正式站已確認 SV2a 201（日）與 sv3 125（英）都顯示正確。台版卡若沒有日版版本就不會顯示。之前的實測：
  - 英文版用 `tcgPlayerId` 精準對到（151 噴火龍 ex 199 → 517045，我們的 TCGdex `thirdParty.tcgplayer` 有這個 ID）。
  - 日版用 `language=japanese&set=SV2a&search=201` 精準對到（total=1）；日文卡名搜尋不支援，只會照卡號亂配。
  - 自由文字搜尋會配錯（`Espeon 48` 回冠軍賽版），正式版只接受 tcgPlayerId 或「系列代號＋卡號且 total=1」，否則不顯示。
  - 回傳 `ebay.salesByGrade.{psa10,psa9,cgc10,bgs9_5,...}`：count、averagePrice、medianPrice、min/max、lastSaleDate、smartMarketPrice{price,confidence}、salesBySource（ebay/fanatics）。count 的統計期間文件沒寫。
  - 計費照 `limit` 算：每張卡 2 credit（基本 1＋eBay 1），`limit=3` 就扣 6。正式版用 `limit=1`，每日 100 credit 約 50 張卡，需長快取與每日上限。免費方案歷史價只給 3 天，但鑑定成交彙總照給。
  免費方案只限無營收；來源不透明，要標「第三方彙整，未驗證」。遊々亭已拒絕授權，不再處理。

- 2026-11-03：價格分頁加每天／每週／每月（週 K、月 K 由每日參考價算，不足 3 個月顯示資料不夠）、近 5／20 天平均線、前一天差與原幣、單筆差 3 倍以上的成交稀少提醒、各平台比價（近期與過期分開，連到平台搜尋頁）、每筆價格紀錄表（`price-timeline.js`）。最低掛牌低於 €0.1 仍不顯示（沿用 MIN_LOW）。全套測試曾有一次 `csp-strict` 失敗，單跑與重跑都過，未查出原因。

- 2026-11-03：補價格：遊戲王配不到單版本 set price 時，顯示標明的「跨版本最低參考價」（只有日版的卡不顯示，也不掛版本對照表）；`ex10` 加入對照表（117 張，28 張 Unown 字母卡在 TCGdex `exu`，未對應）。bwp、sma、basep、30th、30th-c 抽樣來源無價；cel25c、sve 卡號或名稱對不上，需逐卡對應，未做。

- 2026-11-03：價格走勢圖加動畫與互動（`price-timeline.js`）：進場快速掃線、按播放連續前進、價格變動處圓點擴散、範圍／版本切換雙軸滑動、新增「從這天開始比較」區間。底圖與讀數頭分層，播放時不重畫底圖；減少動態時不做動畫。

- 2026-10-29：10-28 盤點除需使用者同意的項目外全部修完並上線（main `9181691`），處理狀態見 `docs/AUDIT_20261028.md`。`npm test` 621/621，煙霧測試通過，正式站驗收 36 項通過。
- 資料清理：空系列與 8-31 示範卡（migration `20261029090000`）、遊戲王 88 筆殘留 unspecified 與 596 張無 TCG 系列的卡（`20261029100000`），備份在 `docs/evidence/cleanup-20261029/`；遊戲王 14,117 張、系列 1,396 個。
- 資料庫約 384 MB；`browse-keys-publish` 每小時 :25；價格快照每日恢復（10-28 寫入 13,562 筆）。

- 2026-10-30：CSP 改為強制（仍允許 inline，擋外部腳本與未列出的圖片主機；轉強制前正式站各遊戲／地區頁與詳細頁實測 0 違規）。首頁副標改為「寶可夢同一張卡的日版與台版並列對照」（#15）。Render 區域照建議維持現狀（搬遷要重建服務，目前延遲可接受）。
- 2026-10-30：收錄七龍珠超 Fusion World（`dragonball-fw`，ADR 0052 Q7 使用者同意 risk-accepted）。官方繁中站 27 個系列由 `dbs-fw-official` 定時同步（insert-only）；正式庫 3,167 張卡／3,167 筆版本（平行版各自一張卡、canonical 指回基本卡，與航海王一致）。正式站驗收：遊戲頁、系列頁、詳細頁桌機與手機皆通過，CLS ≤ 0.03、CSP 0 違規。
- 2026-10-30 夜間（使用者睡覺時授權大更動）：CSP 收緊為 script-src 'self'＋inline script 的 SHA-256 雜湊（伺服器啟動時從 index.html 計算）、script-src-attr 'none'，所有 inline 事件改 `ui-actions.js` 事件委派；正式站 40 頁次（桌機＋手機，各遊戲／地區系列頁、詳細頁分頁、搜尋、收藏、404）0 違規 0 錯誤。卡牆參考價窗口 7→14 天（migration `20261030150000` 已套用，有參考價的卡 14,862→15,107）。七龍珠超同步改為「補空欄位」（系列發售日／圖、卡片日文名，只補 null）並從日文收錄彈補能量標記日文名（正式庫已回填，缺日文名 0）。手機快速入口拿掉「新手導覽」格，回到 10 格兩排。`yuyuteiMarket` 卡號跳脫已修。

- 2026-10-30 下午：首頁（及寶可夢遊戲頁）原本停用的遊々亭「趨勢」區塊改放「近 14 天參考價漲跌（寶可夢）」：資料庫函式 `price_movers`（migration `20261031090000`，已套用正式庫，約 0.4 秒）比同一張卡同一 variant 的 Cardmarket EUR 快照，兩端 ≥ €5、起訖相隔 ≥ 7 天、倒數第二筆同方向才列入，漲跌各 20；`/api/price-movers` 換算新台幣、快取一小時；前端 `price-movers.js`，點卡開本站詳細頁。使用者想看能否賺價差，已說明這份資料做不到（只有單一平台參考價，沒有買入價、台灣行情、運費手續費），榜單標明不是買賣建議，變動 ≥ 200% 另加「成交稀少」提醒。

- 2026-10-30 下午：遊戲頁頂部改「商標牆」（使用者從五版預覽選 B）：七格等寬放大官方商標、手機 4 欄兩列，去掉標題列下方 48px 空白；搜尋鈕改 SVG 圖示、56 寬貼齊右側。樣式在 `look-clean.css` 檔尾；首頁（landing）的遊戲格未改。

- 2026-10-30 下午：TCGdex 會把不同的卡對到同一個 Cardmarket idProduct（已確認 base3-19／4、xyp XY202／XY95、neo2-22／3、smp SM57／SM80，價格完全相同）。新增 `price_product_links`（migration `20261031100000`，已套用；每日快照順手記錄）與 `price_products_shared`；`price_movers` 排除共用的卡，`/market` 回 `meta.sharedPriceCardIds`，詳細頁價格分頁顯示一句提醒。目前表內只有手動寫入的那 8 張。

- 2026-10-30 晚間：詳細頁「價格」與「走勢」合併成一個分頁，改互動時間軸（`price-timeline.js`，取代已刪除的 `price-history-chart.js`）：可拖圖表或滑桿選日期、播放、範圍切換、跳到跌最多／最高／最低；打開分頁時自動播一次（減少動態或暫停動態時不播）。沒紀錄的日子沿用前一筆並標明；走勢相同的版本併成一個選項；停更的來源不列；低於 €0.1 的最低賣價不顯示。原比價內容收進「這個價格怎麼來的？各版本明細」，沒有走勢資料時自動展開。桌機卡片欄放大到 340px，手機時間軸上方有小卡和價格固定。

- 2026-10-30 晚間：時間軸圖表加價格軸、日期軸、跟著游標的日期價格標籤；讀數顯示完整日期與來源更新時間（台北）。事件來自手動維護的 `providers/market-events.mjs`（只收官方來源、整個遊戲層級），經 `/price-history` 的 `meta.events` 送出；目前只有寶可夢 2 筆，沒有單卡新聞來源。

- 2026-10-30 晚間：時價與時事補齊（ADR 0054）。詳細頁「現在行情」加近 7／30 天平均與比較句；首頁、遊戲頁加「卡牌時事」（`market-events.js`、`/api/market-events`），資料是手動官方消息＋`tcg_series` 發售日。自動新聞與單卡新聞未做。

- 2026-10-31 凌晨：查明參考價差異：TCGdex 依地區解析到不同主機，更新時間不同，Render 走北美主機，時價最多可能晚約一天（ADR 0054 末節）。沒有改程式。

- 2026-11-02：免費速度改善：`getCard` 查不在 250 張內的卡時不再複製整包目錄；價格 API 每張卡快取 5 分鐘（有來源失敗不快取）；覆蓋率每小時才重算；覆蓋率、健康檢查、漲跌榜過期 24 小時內先回舊值、背景更新。UptimeRobot 監測早已存在（每 5 分鐘），GitHub keep-warm 實際約 240 分鐘才跑一次，只算備援。

- 2026-11-07：搜尋建議提速（4844a3c）：前端記住同版本同一個詞的建議結果（最多 60 筆，刪字再打回 22 ms），等待輸入 250→150 ms。量測：`search_cards_ranked` 熱的時候 10–130 ms、新詞第一次 100–500 ms（全是 buffer hit，免費層 CPU 慢）；正式站 rpc 300–800 ms、整個請求 0.7–1.7 s，主要是 Render（Ohio）↔ Supabase（東京 ap-northeast-1）往返與台灣↔Ohio。改寫 in_filter 測過沒有穩定差異，未改資料庫。

## 下次要確認
- **資料庫容量**：11-02 `VACUUM FULL browse_card_keys_mat` 後 399 MB（原 436 MB，該表 59→22 MB）。重建排序鍵後該表可能再長回 30～40 MB，碰近 440 MB 煞車線時可再做一次（避開每小時 :25，事後補一般 VACUUM）。舊稽核表不能刪：有防竄改觸發器，`pokemon_jp_series_imported` 也會讀。快照保留不能縮成 14 天：`price_movers` 需要 14 天前的起點。
- 共用商品：下一輪完整快照（約 10-31 晚間跑完）後查 `select count(*) from price_products_shared(null)`、`price_movers` 執行時間（手動 8 張時約 1.4 秒）。
- 漲跌榜：漲幅前 20 目前全是 ≥ +266% 的老卡／推廣卡（成交稀少），且有幾組不同卡號共用同一個 Cardmarket 價格（如 xyp XY202 與 XY95），疑似 TCGdex 對應錯誤，未處理。資料累積到幾個月後再評估門檻。
- 七龍珠超：系列發售日與包裝圖取自官方商品頁（推廣卡 PR 沒有發售日）；能量標記另列「能量標記」稀有度分組；系列分組為補充包／特別補充包／起始牌組／推廣卡。仍待：官方卡圖帶 SAMPLE 浮水印（未放進首頁展示卡）。稀有度順序 SCR＞SR＞L＞R＞UC＞C＞PR＞能量標記為自訂，在 `data/rarity-rankings.json`。
- 七龍珠超同步的「補空欄位」PATCH（PostgREST `or=(…is.null)`、`name_ja=is.null`）只在 mock 測試驗過；下一次自動同步（約 11-02，72 小時一次）後看 `catalog_sync_runs` 的 dbs-fw-official 是否 completed、metadata.filledSeries／filledJa。
- CSP 已收緊：新增卡圖來源主機要加進 `server.mjs` CSP 的 img-src；index.html 新增或修改 inline <script> 不用手動算雜湊（啟動時自動），但不能再寫 onclick=／onerror= 等屬性，改用 `ui-actions.js` 的 data-do／data-img-error（`test/csp-strict.test.mjs` 會擋）。
- 收藏估值與詳細頁各版本價格表仍以 7 天判定過期（`providers/tcgdex-pricing.mjs` 的 TCGDEX_PRICING_MAX_AGE_MS，刻意與詳細頁一致，未改）；桌機卡格最小字級 11px（未改）。
- admin 端點仍回 e.message（需管理密鑰，保留診斷）。
- 首頁 <title>／description 在 `providers/seo.mjs` 的 homeSeo 有一份，改 index.html 文案要同步；Chiron Hei HK 用 text= 子集化，改首頁大標或導覽小卡標題要同步 text=。
- **使用者回報待辦（11-24）**：①點收藏的登入提示（建議：先存本機、收藏幾張或進收藏頁時柔性提示登入同步，不強制）；②Google 同意畫面顯示 kcqtmmurmggitbivonll.supabase.co 不可信（建議：Worker 當 OAuth callback 自換 id_token→Supabase grant_type=id_token，再做 Google 品牌驗證；需使用者在 Google Cloud 改 redirect URI、Worker 加 GOOGLE_CLIENT_SECRET）；③首頁「最多人開的卡」`home-rails.js` hotCard/prizeCard 是整顆 button、無收藏鈕，最新系列藏在分頁要自己切（建議改 article＋收藏鈕、首屏常駐最新系列列、取消 PICK_WAIT 分頁）。agy Hydrogen 第二意見同向。UI 改動需截圖給使用者同意。
- **②已上線（11-24，a6b8f3a、3e0d0dc，Worker 28c8f74d）**：Google 登入改走 `/api/auth/google/callback`（Worker 在轉 Render 前自己處理），伺服器用 GOOGLE_CLIENT_ID／SECRET 換 id_token 再向 Supabase `grant_type=id_token` 換 session；前端帶 state 驗證，沒設密鑰時退回舊 Supabase 流程。待：使用者實測登入、Google 品牌送審（標誌用 pwa-icon-512 縮 120）。①③未做。
- **待辦④（11-24 使用者回報）**：雲端同步對話框文字斷行不乾淨，手機寬度下「請自行妥善／記下。」「本機的收藏都／還在。」各剩兩三字掉到下一行。要讓換行落在詞句邊界（可試 `text-wrap: pretty`，或調整文字長度），截圖給使用者確認。同時確認：Google 同意畫面已顯示 cardseektcg.com（②生效）。
- **已上線（11-24，527ba8f～1bd8dfc，Worker c73a89ac）**：頁首右上角帳號頭像（未登入人形、Google 登入顯示信箱首字綠圈，點開看信箱／同步狀態／同步設定／登出；≤400px 收藏頁以外收起、≤300px 搜尋框換第二行）；收藏標題下「用 Google 登入同步」；同步視窗與空收藏中文只在標點換行（keep-all）；頁尾 6 連結 3 欄等寬置中。④已完成。照 mobile-agent-testers 人物設定寫了本機檢查腳本（6 裝置×5 頁，未進 repo）。仍待：①柔性登入提示、③首頁熱門卡收藏鈕與三排常駐。

## 卡住的地方／需要規劃方決策
- 搜尋再快一截要把 Render 服務搬到新加坡（離東京資料庫近）；Render 不能改區域，只能新建服務並換網址／環境變數，需使用者決定。
- （無）#3 Render 舊金鑰已由使用者於 10-30 刪除。暫停中的新加坡服務 `cardscope-1` 也已刪除，Render 只剩正式服務 `cardscope`（Ohio）。

## 開始前必須重新核對
- `git pull` 後 `git log -1` 應為本檔提交或更新；`npm test` 基準 650。
- 10-30 接手核對：排球少年 HV-P04（148）／HV-D04（15）版本全有官方卡圖且網址回 200，此項結案。皇巢／晴れる屋2 至 10-30 仍未回覆（晴れる屋2 只有自動受理信），使用者 10-30 決定放棄：航海王、排球少年、芙莉蓮、遊戲王日版維持無價格，不再追這兩家。
- 之後要等的事：約 11-14 第一次刪除封存快照（ADR 0046）。使用者決定目前不花額外金錢。

## 2026-11-23 流量與 Workers 搬遷（Claude）
- Render 免費 5 GB 流量用完被停權（suspend-by-user）。使用者暫不 Resume，等月初重置或自行綁卡。
- 已上 main：br/gzip 壓縮＋Logo WebP（04d04b5）、keep-warm 改連 robots.txt（56bae80）。UptimeRobot 首頁監控改 HEAD。
- Cloudflare：DNS 兩筆改 Proxied；SSL Full；快取規則「Static files edge cache」（js/css/圖片，非 /api/，邊緣 10 分鐘）。
- 長期方案：搬 Cloudflare Workers。分支 `claude/workers-step1`（722d6aa＋07fce0c）：計畫書 `docs/WORKERS_MIGRATION_PLAN.md`＋第 1 步程式（靜態上 Workers、/api 代理 Render），1079 測試全過，未部署。
- 上線前使用者要做：wrangler login、Render 與 Worker 設同一個 ORIGIN_VERIFY_SECRET、Render 的 CANONICAL_REDIRECT 改 false、先部署 workers.dev 驗證再綁網域。

## 2026-11-24 Workers 第 2 步第一批上線（Claude）
- Render 仍停權，網站已改由 Cloudflare Worker `cardseek` 直連 Supabase 恢復：首頁、卡表、單卡、搜尋等 20 支讀取 API 在 Worker（`providers/read-api.mjs`），commit 4f867db＋swarm 審核修補 898b8bf／ffaafb7／aab193c，1089 測試全過。
- 仍代理 Render（目前 503）：pack-prizes、series-hits、catalog/coverage、price-history、graded-prices、ebay-listings、image-status，以及所有寫入（auth、sync、admin、reports POST）與 sitemap、查庫 SEO 頁。下一批：2C 用 KV 預產快照、寫入類搬遷。
- Worker secrets 已設：ORIGIN_VERIFY_SECRET、SUPABASE_URL、SUPABASE_SERVICE_KEY、SUPABASE2_URL、SUPABASE2_SERVICE_KEY。部署用 `npx.cmd wrangler deploy`（PowerShell 擋 npx.ps1）。
- 風險：/api/catalog/health 冷查約 26 秒；/api/catalog、/api/search 冷啟動可能逼近免費 10 ms CPU，可用 `MIGRATED_API` 單支切回代理。swarm 最後用盡 Gemini 5h 額度，未產最終報告，結論記在計畫書。

## 2026-11-24 Workers 第 2 步第二批上線（Claude）
- Argon High 實作：auth（config/exchange/refresh/logout）與 sync（pull/push/delete）搬進 Worker（`providers/auth-sync.mjs`），pack-prizes／series-hits／catalog/coverage 改讀 KV `SNAPSHOT_KV`（id 56b61bcf…），commits ef3d25b、de5895f；Claude 修 KV 測試並啟用綁定。已部署，auth/config 與 sync 驗證回應正常。
- KV 快照由 `.github/workflows/kv-snapshots.yml` 每小時產生。GitHub secrets 已設 SUPABASE_URL、SUPABASE2_URL、SUPABASE2_SERVICE_KEY、CF_ACCOUNT_ID、CF_KV_NAMESPACE_ID；**待使用者設 SUPABASE_SERVICE_KEY 與 CF_API_TOKEN（KV Edit 權限）**，之前首頁統計區塊為空。
- 仍代理 Render：price-history、graded-prices、ebay-listings、image-status、admin、reports POST、sitemap、查庫 SEO 頁。
- 未做：本批無非同家族第二意見（Gemini、Claude/GPT 週額度用盡），11/26 後補 GPT 審核；Google 登入未以真帳號實測。

## 2026-11-24 Workers 搬遷收尾：網站完全不依賴 Render（Claude）
- agy（Argon High）實作價格走勢（DecompressionStream）、sitemap 與 coverage 走 KV 預產、查庫 SEO 頁、鑑定價／eBay（無 secret 時回 not-configured）、Render 502/503 改 JSON 降級；Argon 週額度中途用盡，Claude 接手驗收、修 CRLF、提交、部署。1093 測試全過。
- 正式站冒煙 26 項全過（腳本邏輯：每支使用者端點不得 5xx／HTML 錯誤頁、安全標頭、server.mjs／.env 404、回應不含金鑰）。瀏覽器實看單卡頁正常、無 console 錯誤。
- KV 排程 run 45253820910 成功：pack-prizes、series-hits、catalog-coverage、sitemap（index／series／cards-1、2）全寫入。
- 只剩 `/api/admin/*` 代理 Render。鑑定價、eBay 要在 Worker 設 POKEMONPRICETRACKER_API_KEY、EBAY_CLIENT_ID、EBAY_CLIENT_SECRET 才會有資料（值只在 Render）。
- UptimeRobot 健康檢查逾時改 60 秒（Worker 冷查 /api/catalog/health 約 28–35 秒）。
- 未做：本輪無外部第二意見（agy 三組週額度都用盡；Gemini 11/28、Claude/GPT 11/26、Argon 11/30 重置）；Google 登入未以真帳號實測。

## 2026-12-25 從 AGENT_BATON.md 搬來
**剛上線：首頁點卡改置中大視窗（ADR 0076，PR #278，2026-12-24；Worker `a80ff861-3a60-4196-aa50-d65ad06ffa2e`，退回用 `ffe050e5-2905-4c23-84b2-e0bd5843a6b6`）：** 只改前端：`detailMode()` 決定 `panel`（有卡牆且 ≥1200px）／`dialog`（無卡牆 ≥1000px 或有卡牆 1000–1199px）／`page`（<1000px 或 ≤500px 高），樣式看 `#modal[data-mode]`；首頁左右換卡用 `homeRails.listForCard(id, true)`。站長選定左欄背景 C（紙紋加小圖靜止模糊光暈，`.modal-bg-layer` 雙圖 `decode()` crossfade，失敗或無預覽圖立刻清舊光暈且同網址可重試；手機與側板不顯示，不用 `backdrop-filter`），並順手拿掉無圖框頂部黑邊（`look-v2.css` `.unified-image-fallback` `box-shadow:none`）。瀏覽器驗收多一項 `runDialogCheck`。已知未修：原本沒有捲軸的短頁面，開視窗時背景會左移一個捲軸寬。沒有 migration，不用跑 KV。

**剛上線：英文版寶可夢其他版本（ADR 0075，PR #271，main 7f418a0，Worker 77ed441b）：** 5,509 個蓋章、特殊閃、大尺寸、牌組重印版本，掛在 3,244 張既有的卡下面，只在卡片頁美版顯示，價格各自獨立不進主價格、走勢圖、卡牆、收藏總值與漲跌榜。資料、沒對到的清單與配對檢查在 `docs/evidence/curated/pokemon-us-other-versions-20261224/`（預覽截圖含官方卡圖，只留本機不進 repo）；撤回用 `scripts/import-other-versions.mjs rollback`。

**剛上線（2026-12-25 15:31，PR #286，main 0387b86）：資料庫效率第一批，回傳內容不變。** migration `20261225150000_db_efficiency.sql` 已套用主庫；Worker 部署為 `8c897010-3902-4b20-a5c4-756cb929cfb9`，16:04 再被含 #282 的 `be2754b7-db98-45f7-b810-cb2e2a6c276b` 蓋過。**退回只跑** `node scripts/run-sql.mjs supabase/rollback/20261225150000_db_efficiency.down.sql`（新 Worker 用的容量函式本來就在，不必退 Worker；退到 8abdf589 會連 #282 一起拿掉）。套用前後同一批 SQL 結果 0 差異；15:40、16:25 排程成功，:25 由約 3.4 秒降到 0.18 秒，:40 由 9～11 秒降到 4.9 秒。`perf/db-efficiency` 分支保留給 `perf/db-efficiency-2`。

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

**剛上線：** PR #226 全站像素風按鈕（Worker `3bdd1670`）：正式站已用 ego 檢查六頁、1440 與 390 寬，無重疊、無超出。規格在 `docs/BRAND_VISUAL.md` 第 5 節。

**剛上線：** PR #221 頂欄修正（`look-archive.css`）：導覽不再疊在搜尋框上；寬度 761～1200 收起「我的收藏冊」鈕、761～999 收成標誌與圖示，帳號鈕不再被切到。正式站已用 ego 檢查首頁、行情、收藏冊、搜尋結果，寬度 390～1920 無重疊、無超出。

## 資料庫效率第三批（PR #307，從 AGENT_BATON 搬出）

**剛上線（2026-12-27 22:45，PR #307，main 0d1b065）：資料庫效率第三批，回傳內容不變。** Worker `9925898e-12f5-4486-a56e-01993d7422ee`。**只退這批的畫面用** `npx wrangler rollback 6abe19fc-34b6-4b32-b946-a98e75696ce5`。要退資料庫，**先退 #309 的第二庫那支，再退這批的**。實測、步驟與沒確認到的在 `docs/evidence/db-efficiency-3-20261226/README.md`。
- 滿一天的結果（12-28 23:19）：主庫 594 秒，扣掉一次性約 275～278 秒，是原本 900 的約 31%，沒到四分之一。漲跌榜閒置後第一次查詢比推估慢（實測 3.7～4.6 秒，推估 0.6～0.8；硬碟讀取是 0）。
- 每小時 :24～:27、:38～:43 和 23:37 之後不寫庫、不部署。手動重整參考價一律用 `select public.price_reference_refresh()`。
