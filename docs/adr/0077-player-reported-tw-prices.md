---
status: proposed
---

# 寶可夢台版的玩家回報成交價

**狀態：草稿（2026-12-25 補齊每日更新、站長隱藏、隱私／條款五語系、刪除雲端資料連動與審查必修修正）。migration 沒有套用，沒有部署。** 取代擱置的 ADR 0067；門檻依站長 2026-12-24 決定，保護機制與審查修正依 2026-12-25 指示補齊。

## 規則

- 只在寶可夢台版卡片頁、沒有台版價格時出現。只收買到的單張裸卡，問成交價（新台幣）、品況、成交日期。鑑定卡先不收，因為不同分數不能混算。
- 要用現有的 Google 登入。只存帳號的 SHA-256（和收藏同步同一個鍵），不收賣家、對話或截圖。
- 同一品況、近 90 天：不到 3 個帳號只寫筆數，API 也不回金額；3 個起顯示區間；5 個起用中位數當台版主價格。多種品況都滿 5 個時，用品況較好的那種。
- 主鍵是帳號＋卡片＋品況，再回報一次是取代，不會多一票。
- **一天只更新一次（查詢日期過濾，不另加排程）：** 公開統計查詢只納入 `updated_at < 台灣當天 00:00（UTC+8）` 的回報。當天新增或修改的回報，於台灣時間隔天 00:00 才計入公開筆數、區間與中位數；本人送出後立即在卡片頁與回報視窗看到「已收到，明天更新時計入」與自己的回報。
- **修改防試探與立即刪除：** 使用者刪除自己的回報時立即從公開統計移除。修改既有回報時 `updated_at` 更新為今天，舊值退出當日統計、新值於隔天 00:00 才生效；同一天內反覆修改不會改變當日公開結果，無法藉此試探他人價格（且單次退出的資訊量不超過已允許的刪除）。
- **站長隱藏可疑回報（同卡全品況）：** 使用獨立資料表 `user_price_report_hidden`（主鍵 `account_hash, card_id`，不限單一品況）與命令列工具 `scripts/moderate-price-reports.mjs`（僅持第二庫 `SUPABASE2_SERVICE_KEY` 可執行，不開一般使用者 API、也不回傳隱藏狀態）。隱藏後立即不計入；被隱藏的帳號對同張卡的所有品況，即使修改、改報其他品況、刪除重報或刪除雲端資料後重報，都不會恢復計入，直到站長取消隱藏或自隱藏日起滿 180 天自動清除。命令列輸出只顯示 12 碼帳號代碼，不顯示 email 或完整雜湊，操作時不需 `--condition`。
- 滿 3 筆後，和中位數差 3 倍以上的不列入，也不算人數。列入的沒有過半，就寫「價格差太多，先不顯示」。
- 不拿日版、美版或鞋店價判斷離譜值，因為不同來源的價格不可互相影響。
- 每個帳號 24 小時內最多 10 筆；每個 IP 每分鐘最多 10 次寫入。
- 一律標「玩家回報」「未經查證」。不寫進 `price_snapshots`，不進走勢圖、卡牆、收藏總值與漲跌榜。
- **保存期限與刪除：** 玩家回報自成交日期起滿 180 天、隱藏紀錄自隱藏日起滿 180 天，每天 03:50（UTC）皆由 `pg_cron` 呼叫同一個 `security definer` 函式 `user_price_reports_purge_stale()` 自動刪除。使用者按「刪除雲端資料」（`POST /api/sync/delete`，Google 登入）時一併刪除所有回報；刪除 `auth.users` 帳號時由資料庫觸發器 `trg_user_price_reports_auth_delete` 一併刪除回報，且觸發器內具 `EXCEPTION` 保護（清理失敗僅記警告並放行，絕不阻斷刪帳號）。180 天內的隱藏紀錄即使刪除回報、雲端資料或帳號仍會保留至期滿，以防刪除後重報。

## 為什麼不沿用舊的 `reports`

`reports` 沒有帳號欄位，擋不住重複灌票；公開的 `GET /api/reports` 會逐筆列出金額與備註。所以在第二庫另建 `user_price_reports` 與 `user_price_report_hidden`，和登入、收藏同步放在同一個專案。

## 已知限制與剩餘風險

- 3 個帳號就顯示區間，最低與最高就是其中兩個人的實際金額。
- 沒有「新帳號 7 天後才計入」與前端檢舉鈕；一個人開 3～5 個 Google 帳號仍可灌價，目前靠每日一次更新＋站長命令列巡檢與同卡全品況隱藏處理。
- **每日 10 筆上限為先查再寫**：並發送出多個請求時可能略超過每天 10 筆（主鍵仍保證同卡同品況不重複，且要隔天 00:00 才計入）。
- **刪除回報會釋出當日額度**：24 小時 10 筆上限以現存列數計算，刪除後可再寫入；但隔日更新機制已擋下同日試探。
- **每分鐘 IP 限流僅在單一執行個體有效**：Cloudflare Worker 的記憶體限流不跨 Isolate／機房共享，屬於盡力防護。
- **已先刪除的回報無法僅憑 12 碼代碼事後隱藏**：因資料庫存 64 碼雜湊、命令列不暴露完整雜湊，若對方在站長執行 `hide` 前已先刪掉回報，工具會明確報錯說明原因而不會默默失敗。

## 上線步驟

1. 在第二庫（ip2）套用 `supabase/ip2/20261224200000_user_price_reports.sql`。沒有套用時 API 回 `data: null`，畫面不會出現按鈕。
2. 合併 PR 至 `main` 後，執行 `npm run -s worker:prepare && npx wrangler deploy` 部署 Worker（純前端與 API 路由，不需跑 KV 快照）。
3. 用真的 Google 帳號走一次：登入 → 回報成交價（確認當天顯示待明天計入）→ 刪除單筆回報 → 再回報並測試「刪除雲端資料」確認一併清除 → 用 `node scripts/moderate-price-reports.mjs list` 驗證命令列工具。

本機預覽：`node scripts/demos/player-price-preview.mjs`，再開 `http://127.0.0.1:4310/demo`（假資料只在記憶體）。

## 撤回

- **快速停用（不動資料）：** 執行 `npx wrangler rollback <上一版 Worker ID>` 退回部署，畫面即不再顯示回報按鈕，不影響其他價格與收藏同步。
- **完整移除資料表（若決定永久下架，務必先刪觸發器再刪表）：**
  ```sql
  select cron.unschedule(jobid) from cron.job where jobname = 'user-price-reports-purge';
  drop trigger if exists trg_user_price_reports_auth_delete on auth.users;
  drop function if exists public.user_price_reports_on_auth_user_delete();
  drop function if exists public.user_price_reports_purge_stale();
  drop table if exists public.user_price_report_hidden;
  drop table if exists public.user_price_reports;
  ```
