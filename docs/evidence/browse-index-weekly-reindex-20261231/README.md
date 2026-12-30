# 瀏覽索引每週自動壓緊（2026-12-31，主庫）

保留 `public.browse_card_keys_mat_pkey`（維持防重複主鍵），每週自動以 `REINDEX INDEX CONCURRENTLY` 壓緊索引，結果由每日 08:41 的 `price-health` 檢查。

**本 PR 尚未套用正式庫、尚未合併、尚未部署。** 12/31 02:47 手動那次已成功：`REINDEX INDEX CONCURRENTLY` 跑 **2.6 秒**，索引 **24.2 → 5.2 MiB**，主庫 **418.8 → 424.0（峰值）→ 399.7 MiB**。

## 一、排程與兩個時段

使用主庫內建 `pg_cron`（`cron.timezone = GMT`）：

| 排程名稱 | UTC（cron） | 台灣時間 | 用途 | 平常狀態 |
|---|---|---|---|---|
| `browse-keys-index-prepare` | `31 22 * * 3,4` | 週四、週五 06:31 | 檢查環境與容量、清理舊殘留、放行或略過 | 啟用 |
| `browse-keys-index-reindex` | `32 22 * * 3,4` | 週四、週五 06:32 | 執行 `reindex index concurrently public.browse_card_keys_mat_pkey` | 關閉（放行才開） |
| `browse-keys-index-guard` | `2 seconds` | 放行後每 2 秒 | 監看重建與容量停止線、收尾、清殘留、關閉自己與 reindex | 關閉（放行才開） |

- **每週排程兩個時段（週四主時段、週五失敗重試時段；最多壓一次）：**
  - 週四 06:31（UTC 週三 22:31）為主要執行時段。
  - 週五 06:31（UTC 週四 22:31）為重試時段：若週四已壓完（索引 `< 10 MiB`），週五 `prepare` 檢查通過後會自動略過、寫入 `ok = true` 紀錄並結束，**不會**啟動 `REINDEX` 或 `guard`。
  - 若週四失敗或被擋，週四 08:41 的 `price-health` 會亮紅燈（`BROWSE_INDEX_UPKEEP`）；若週五重試成功，週五 08:41 恢復正常。
- 避開時段：每小時 `:24～:28`（`browse-keys-publish`）、`:38～:43`（`price_reference_refresh`）、鞋店收集 `05:25～06:00`、封存 `23:37～00:30`、GitHub `catalog-sync` 排程 `10:23`、每日 `price-health` `08:41`。

## 二、健康檢查如何防範誤判正常

`public.browse_index_upkeep_status()`（內部呼叫 `browse_index_upkeep_status_at(now())`，只授權 `status()` 給 `service_role`）不再只看上一筆 `ok` 與 8 天上限，而是核對「本週最近一個應執行時段」（UTC 週三／週四 22:31）：

1. `prepare` 在寫入紀錄前就拋例外、或同一交易內啟用排程時出錯回滾 → 本時段沒有新 log，且 `cron.job_run_details` 記為 `failed` → **`ok = false`**。
2. `pg_cron` 漏跑或排程被暫停 → 本時段在 `cron.job_run_details` 沒有 `prepare` 成功紀錄，也沒有新 log → **`ok = false`**。
3. 本時段內 `prepare`、`reindex`、`guard` 任一紀錄不是 `succeeded` 或 `end_time is null` → **`ok = false`**。
4. 放行後尚未收尾（`done = false`）或 `reindex`／`guard` 沒有關閉 → **`ok = false`**。
5. 主鍵非有效／未就緒／非 live、表上存在任何無效索引、三個排程缺一、或最新成功紀錄超過 8 天 → **`ok = false`**。
6. `providers/price-health.mjs` 讀取 RPC 失敗、回傳 `null` 或 `ok !== true` → 全部回報 `status = 'failed'`、`error = 'BROWSE_INDEX_UPKEEP'`。

## 三、與瀏覽索引重建相撞的互鎖現況與風險（供審查判斷）

### 既有重建鎖與為何無法完全互斥
- Repo 內瀏覽索引重建（`browse_refresh_keys_build`、`browse_refresh_keys_publish`、`browse_publish_pending_keys`）皆使用每個遊戲一支的交易級諮詢鎖 `pg_advisory_xact_lock(hashtextextended('browse_keys:' || game_id, 0))`，且本次**不改動**重建函式行為。
- `browse_index_upkeep_prepare()` 會先檢查 `pg_locks` 並以非阻塞 `pg_try_advisory_xact_lock` 取得三張表（`tcg_games ∪ browse_key_state ∪ browse_key_pending`）所有遊戲的同一組鎖；`browse_index_upkeep_guard()` 也每 2 秒檢查同一組鎖與 `pg_stat_activity`。
- **但無法做到完全互斥：** PostgreSQL 禁止在交易區塊或 PL/pgSQL 函式內執行 `REINDEX INDEX CONCURRENTLY`，因此 `prepare()` 提交時鎖即釋放，`REINDEX` 必須由獨立連線頂層執行。此外先前在 Postgres 17.6 實測過外部長連線持鎖：若重建在等鎖時已開交易，`REINDEX CONCURRENTLY` 會一路等該交易直到 120 秒逾時，反而更糟。

### 相撞機率、取消與重跑、容量峰值
- **相撞窗口與機率：**
  - `prepare`（`:31:00`）到 `reindex`（`:32:00`）的 60 秒內由每 2 秒一次的 `guard` 監看，僅 `:31:58～:32:00` 約 2 秒的最後空窗與 `REINDEX` 本身（12/31 實測 **2.6 秒**，負載下推估 **5～30 秒**，上限 120 秒）可能與新重建重疊。
  - 既有定時排程都不在 06:31～06:32 台灣時間：`browse-keys-publish` 在 06:25（過去最久 248 秒，約 06:29 結束；若未結束或留有 `pending`/`changes` 會被 06:31 `prepare` 擋下），下次在 07:25；GitHub `catalog-sync` 排程在 10:23 台灣時間（除非延遲約 20 小時或手動觸發）；`official-jp-images` 在週三 04:30；`server.mjs` 開機同步已隨 Render 停用。
  - 因此一般情況機率低，但**無法排除**手動觸發 `catalog-sync`／本機腳本或極端延遲的 GitHub 工作恰好落入週四／週五 06:31:58～06:32:30。
- **相撞時哪一方會被取消：**
  - `REINDEX CONCURRENTLY` 與 `browse_refresh_keys_publish` 內的兩次 `ANALYZE public.browse_card_keys_mat` 都需要自相衝突的 `ShareUpdateExclusiveLock`；`build` 寫入（`RowExclusiveLock`）可與 `REINDEX` 重疊。
  - `deadlock_timeout = 1000ms`（快於 2 秒 `guard`），已在 Postgres 17.6 重現兩種先後，**兩邊都可能被取消**：
    - 重建先寫資料、`REINDEX` 等它、重建接著 `ANALYZE` → **重建被取消**，`REINDEX` 完成。
    - 重建先等 `ANALYZE` 鎖逾 1 秒、`REINDEX` 才等到它 → **`REINDEX` 被取消**（留無效 `_ccnew`/`_ccold`），重建完成。
    - 無死鎖則後來者排隊，最多至 `guard` 2 秒內取消 `REINDEX` 或撞到上限（`REINDEX` 120 秒、`publish` 90 秒）。
- **被取消的重建會不會自己重跑：**
  - **會。** `build` 被取消時，`catalog-sync.mjs` 內建最多重試 3 次；若仍失敗，`browse_key_changes` 留著，下一個每小時 `:25` 的 `browse-keys-publish`（07:25 台灣時間，約 53 分鐘後）會自動重建並發布。
  - `publish` 被取消時整筆交易回滾，網站繼續讀舊世代，`browse_key_pending` 留著，07:25 `browse-keys-publish` 自動補發布。空窗期間僅有新異動的遊戲篩選選項暫時走即時慢路徑（寶可夢約 3～15 秒），不會損壞資料。
  - 若是 `REINDEX` 被取消，原主鍵維持有效；`guard` 清理殘留並記 `ok = false`，08:41 `price-health` 亮紅燈，週五 06:31 自動重試。
- **重疊時容量最高到多少：**
  - 正常無重疊（起點門檻 `< 421 MiB`）：新索引 `+5.2～5.5 MiB`（12/31 實測 `+5.2 MiB`）＋同時段價格寫入 `+0.9 MiB` ≈ **427.4 MiB**（停止線 428 MiB）。
  - 若剛好與寶可夢整批重建重疊（從 421 起算）：另加新世代表列 `+2.6～14.3 MiB`（視表內空位複用）與寫入新舊兩份索引 `+4.1～8.2 MiB`，**最壞峰值約 434～450 MiB**（超過 428 停止線與 430 警戒線；即使 `guard` 取消 `REINDEX`，無效 `_ccnew` 在清掉前仍占約 5.2～5.5 MiB）。Supabase 方案上限 500 MB（約 477 MiB）。

## 四、保護門檻與殘留清理（未放寬）

- 開始門檻：主庫 `< 421 MiB`（`p_max_db_mib = 421`）、索引 `>= 10 MiB`（`p_min_index_mib = 10`）、`statement_timeout = 2min`（120 秒）、`cron.timezone = GMT`。
- 停止線：主庫 `>= 428 MiB`（`p_stop_db_mib = 428`）、5 分鐘無結果、或偵測到重建即取消。
- 殘留清理（`browse_index_upkeep_clean()`）：只刪 `public.browse_card_keys_mat` 上 `not indisvalid`、名稱符合 `^browse_card_keys_mat_pkey_cc(new|old)[0-9]*$`、無 constraint 依賴的索引，且要求主鍵 `indisvalid and indisready and indislive`、沒有任何執行中的索引指令。清完若表上仍有非預期無效索引則拒絕放行。
- **鎖定說明：** `clean()` 使用一般 `DROP INDEX` 並設 `lock_timeout = '500ms'`；500ms 只限制等鎖時間（拿不到即失敗留待下次），實際拿到 `AccessExclusiveLock` 刪除瞬間仍會短暫阻擋 `SELECT`，但只在曾失敗留有殘留無效索引時觸發。

## 五、兩份審查「乙」意見逐條處理

| 來源與項目 | 狀態 | 說明 |
|---|---|---|
| 審查 1 乙 阻擋 1：`price-health` RPC 讀不到沒亮紅燈 | 原本就有（草稿 v2 已修，本次進 repo） | `providers/price-health.mjs` 改為 `upkeep?.ok !== true` 失敗、`catch` 回 `ok: false`，補 `test/price-health.test.mjs`。 |
| 審查 1 乙 阻擋 2：armed 沒先記不健康 | 原本就有＋強化 | 放行先寫 `ok = false, done = false`；本次再補 `job_run_details` 與本週時段核對。 |
| 審查 1 乙 阻擋 3：檢查與開跑之間空窗 | 原本就有＋強化 | `:31`→`:32` 並由每 2 秒 `guard` 監看；本次 `prepare`/`guard` 擴大至三張表的重建鎖，並誠實揭露剩餘空窗。 |
| 審查 1 乙 阻擋 4：停用／down 未處理在跑工作與 `price-health` 相依 | 已修 | `pause.sql` 停三排程並取消 `REINDEX` 與 `browse_index_upkeep_*`，回傳執行中筆數；`down.sql` 檢查三排程已停、`pg_stat_activity` 與 `job_run_details` 皆無進行中工作才刪；退回順序先退 `price-health`。 |
| 審查 1 乙 小建議：套用前驗證 timezone／role／timeout | 原本就有＋補手冊 | migration 內建檢查主庫、`postgres`、`GMT`；`prepare` 檢查 `2min` 與 `GMT`；下方附套用前唯讀指令。 |
| 審查 1 乙 小建議：缺主庫標記測試 | 已修 | `test/browse-index-weekly-reindex.test.mjs` 覆蓋 `up`、`pause`、`down` 的主庫與角色守門。 |
| 審查 1 乙 小建議：清完再查無效索引、標明 `DROP INDEX` 短鎖 | 原本就有＋強化 | `clean()` 補無執行中索引指令與 `indislive` 檢查；註解與本文件明確標示 `AccessExclusiveLock`。 |
| 審查 1 乙 小建議：註解函式數不符 | 已修 | 註解對齊實際建立的五支函式。 |
| 審查 2 乙 阻擋 1：`prepare` 寫 log 前出錯／回滾沿用舊成功 | 已修 | `browse_index_upkeep_status_at` 核對本週應跑時段、`job_run_details` 與本時段 log；測試先重現舊版誤綠再證新版變紅。 |
| 審查 2 乙 阻擋 2：2 秒 guard 擋不住 1 秒 deadlock | 不採用完全互斥，照實揭露交審查判定 | `REINDEX CONCURRENTLY` 不能進交易且外部持鎖會卡死 120 秒；已共用非阻塞鎖並量化機率、取消行為與 434～450 MiB 峰值。 |
| 審查 2 乙 意見：說明週四與週五兩個時段 | 已修 | SQL 註解與本文件皆明寫「週四主時段、週五重試時段；週四成功後週五自動略過」。 |
| 審查 2 乙 小建議：`pause.sql` 沒驗證主庫與角色 | 已修 | `pause.sql` 補主庫標記與 `current_user = 'postgres'` 檢查，並補測試。另修復重跑 `up.sql` 恢復時 `cron.schedule` 不會重設 `active = true` 的問題。 |

## 六、套用步驟（審查通過後才執行）

1. **唯讀前置確認**（避開每小時 `:24～:28`、`:38～:43`、05:25～06:00、23:37～00:30）：
   ```sh
   node --env-file=.env.local scripts/run-sql.mjs --read-only -e "select current_user, current_setting('cron.timezone') as cron_tz, current_setting('statement_timeout') as stmt_timeout, (select count(*) from pg_index where indrelid = 'public.browse_card_keys_mat'::regclass and not indisvalid) as invalid_indexes, round(pg_database_size(current_database())/1048576.0, 1) as db_mib, round(pg_relation_size('public.browse_card_keys_mat_pkey'::regclass)/1048576.0, 1) as idx_mib"
   ```
   需看到：`current_user = postgres`、`cron_tz = GMT`、`stmt_timeout = 2min`、`invalid_indexes = 0`。
2. **先套用 migration（主庫，不加 `--db ip2`）：**
   ```sh
   node --env-file=.env.local scripts/run-sql.mjs supabase/migrations/20261231050000_browse_index_weekly_reindex.sql
   ```
3. **唯讀驗證排程與狀態 RPC：**
   ```sh
   node --env-file=.env.local scripts/run-sql.mjs --read-only -e "select jobid, jobname, schedule, active from cron.job where jobname like 'browse-keys-index-%' order by jobname"
   node --env-file=.env.local scripts/run-sql.mjs --read-only -e "select public.browse_index_upkeep_status()"
   ```
   確認三個排程存在（僅 `prepare` 為 `active = true`），且 `status().ok = true`。
4. **合併 PR**（`providers/price-health.mjs` 隨 GitHub Actions 生效，不需部署 Cloudflare Worker，不需清 KV）。
5. 隔週四 08:41 觀察 `price-health` 摘要與 `browse_index_upkeep_log`。

## 七、暫停與退回步驟

- **僅暫停（保留函式與紀錄表）：**
  ```sh
  node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261231050000_browse_index_weekly_reindex.pause.sql
  ```
  確認輸出 `active_jobs = 0`、`running_queries = 0`、`unfinished_runs = 0`。之後要恢復直接重跑 `supabase/migrations/20261231050000_browse_index_weekly_reindex.sql`。
- **完整退回（順序不可反）：**
  1. 先退回 `providers/price-health.mjs` 讀取 `browse_index_upkeep_status` 的改動並合併進 `main`（否則隔天 `price-health` 會因找不到 RPC 亮紅燈）。
  2. 執行暫停腳本：
     ```sh
     node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261231050000_browse_index_weekly_reindex.pause.sql
     ```
  3. 確認輸出三個計數皆為 `0`（沒有正在跑的工作），再執行移除腳本：
     ```sh
     node --env-file=.env.local scripts/run-sql.mjs supabase/rollback/20261231050000_browse_index_weekly_reindex.down.sql
     ```
  4. 唯讀確認主鍵有效且沒有殘留無效索引：
     ```sh
     node --env-file=.env.local scripts/run-sql.mjs --read-only -e "select exists (select 1 from pg_index d join pg_constraint c on c.conindid = d.indexrelid and c.contype = 'p' where d.indexrelid = to_regclass('public.browse_card_keys_mat_pkey') and d.indisvalid and d.indisready and d.indislive) as primary_key_ok, (select count(*) from pg_index where indrelid = 'public.browse_card_keys_mat'::regclass and not (indisvalid and indisready)) as invalid_indexes"
     ```

## 八、已測與沒測

- **已測（本機 PGlite ＋ `node --test`）：**
  - `test/browse-index-weekly-reindex.test.mjs`：重現舊版在 `prepare` 寫 log 前出錯／同交易回滾／漏跑時誤判 `ok: true`，並證明新版全部變紅；驗證週四失敗→週五重試恢復、週四成功→週五自動略過、跨週邊界、主庫／角色／時區守門、重複套用、實際執行 `REINDEX INDEX CONCURRENTLY` 與主鍵防重複、共用三張表重建鎖、容量門檻／停止線、只清自己無效殘留、權限、暫停／恢復／執行中拒絕／重複退回。
  - `test/price-health.test.mjs`：`browse_index_upkeep_status` 回傳正常、失敗、缺紀錄、`null`、丟錯。
  - 既有測試與語法／diff 檢查（`npm run check`、`node --test --test-concurrency=3`、`git diff --check`）。
- **沒測：**
  - 沒有在真實 `pg_cron` 1.6.4 上實測每週 `31 22 * * 3,4`、`32 22 * * 3,4` 與 `2 seconds` 排程觸發（本機測試為 PGlite 單連線搭配 `cron.*` 替身函式）。
  - 沒有在本 PR 重跑多連線 Postgres 17.6 併發／死鎖實測（相關鎖行為依據先前 Postgres 17.6 實測與 12/31 02:47 主庫手動執行紀錄）。
  - 沒有連正式資料庫，沒有套用 migration。
