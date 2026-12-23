# 遊戲王搬到第二庫 計畫書（草案，2026-11-30 Claude）

## 為什麼
- 二庫 `cardscope-ip2` 已在 11-30 轉到自己的免費組織，兩庫各有 500 MB。
- 主庫 403 MB，離價格快照的 440 MiB 煞車線只剩約 37 MB；寶可夢每次重建瀏覽鍵會暫時多佔 17 MB。
- 遊戲王 **沒有任何價格資料**（`price_snapshots`、`price_product_links` 都是 0 筆），所以「價格只在主庫」這條規則不受影響。

## 要搬的資料（主庫實測）
| 表 | 遊戲王筆數 | 列資料大小 |
|---|---|---|
| `tcg_cards` | 14,189 | 11 MB |
| `tcg_printings` | 52,968 | 30 MB |
| `tcg_canonical_cards` | 14,721 | — |
| `card_images` | 14,091（卡圖檔仍在主庫 Storage） | — |
| `tcg_series` | 650 | — |
| `tcg_products` | 650 | — |
| `browse_card_keys_mat` | 14,189（二庫自己重建，不搬） | — |
| `tcg_rarities`、`tcg_games` 的遊戲王列 | 少量 | — |

- 預估主庫降到約 **320–340 MB**（列資料約 45 MB，加上索引和瀏覽鍵），二庫升到約 130–150 MB。
- 卡圖檔（Storage `card-images/yugioh/`，383 MB）**不搬**（2026-12-23 起改放 R2，見 `AGENT_BATON.md`）：網址不變，`card_images` 列搬到二庫後照樣指向主庫的公開網址。Storage 額度也是各組織各一份，主庫這邊目前用 383 MB／1 GB，夠用。
- 所有遊戲王 id 都以 `yugioh-` 開頭（已驗證），`dbForId()` 可以直接分流。

## 程式要改的地方
分流已集中在 `providers/supabase-client.mjs` 的 `SECOND_DB_GAMES`；把 `yugioh` 加進去，大部分讀取路徑就會改走二庫。另外要處理：
1. **寫入端**：
   - `providers/catalog-sync.mjs` 的 `syncCatalog(db, …)` 只收一個主庫 `db`。遊戲王兩個來源（`syncYugioh`、`syncYugiohJp`）要改用二庫的 db。
   - `cacheYugiohImages`（`providers/image-cache.mjs`，由 `scripts/background-job.mjs` 與 `server.mjs` 呼叫）：會讀 `tcg_cards`、`card_images`、`tcg_printings`，並 PATCH `tcg_printings`、寫 `card_images`。這些都改走二庫；Storage 上傳和公開網址仍用主庫（`process.env.SUPABASE_URL`）。
   - `refreshBrowseKeys(db)`（`providers/catalog-sync.mjs:386`）只重建傳入那個庫的瀏覽鍵。同步完遊戲王後，要對二庫也呼叫一次。
   - `scripts/apply-yugioh-zh-aliases.mjs` 的寫入目標。（`providers/yugioh-zh-enrichment.mjs` 是純規劃器、不寫資料庫，不用改。）
2. **讀取端會漏掉遊戲王的地方**（主庫 RPC 會 join 主庫 `tcg_cards`）：
   - `card_hot_top`：最熱卡會少掉遊戲王。改成 RPC 只回 id 與次數，卡片資料依 `dbForId` 到各庫補。
   - `catalog_health_snapshot`／`_v2`（`read-api.mjs:908`、`server.mjs:656`）只查主庫，**目前 UNION ARENA 也沒有算進健康頁**。搬遷後要在二庫也呼叫同一支 RPC 再合併（二庫要先有這兩支函式）。
   - `loadStoredProducts()`（`read-api.mjs:1030`、`server.mjs:761`）寫死查主庫 `/tcg_products`：`/api/products` 會少掉遊戲王。
   - `/api/catalog/image-status`（`read-api.mjs:3547`、`server.mjs:1239`）寫死查主庫：遊戲王卡圖快取狀態會變 0。
   - 只搜稀有度（`read-api.mjs:1959`、`server.mjs:887`）遇到 `rarityOnly` 直接只回主庫：要改成也查二庫（二庫要先補 `search_cards_by_rarity`）。
   - 覆蓋率快照（`kv-snapshots.mjs:852`、`server.mjs:605`）的 `/tcg_series` 寫死查主庫：遊戲王的系列基準會不見。
3. **全站搜尋（不指定遊戲）**：
   - 目前是先查主庫、主庫不夠才查二庫，所以遊戲王結果會排在所有主庫結果之後。
   - 中文和日文卡名大多不重疊，影響小；英文卡名可能混在一起。上線前要實測「Dragon」「Magician」等查詢。
4. `BASE_CATALOG_GAME_IDS` 移除 `yugioh`（否則二庫沒設定時仍會把遊戲王當成有效遊戲）；`worker/index.mjs` 的遊戲清單、`SECOND_DB_ENABLED=false` 的降級路徑、`server.mjs` 的對應段落、測試。
5. 二庫的連線逾時 `SUPABASE2_TIMEOUT_MS` 預設 4 秒。遊戲王的查詢量比 UNION ARENA 大，要實測卡牆、搜尋、詳細頁的延遲，必要時調高。

## 二庫結構要先補齊
二庫的結構是 11-14 從主庫複製的，之後主庫又加了：
- `20261129090000_search_cards_by_rarity`（只搜稀有度）；
- `20261129150000_browse_keys_cron_builds_stale`（每小時重建過期遊戲的瀏覽鍵）；
- `20261130160000_browse_publish_analyze_first`（重建先 analyze，避免逾時）。

實際差異要在拿到二庫權限後比對函式、欄位、觸發器、索引（Claude 已有比對腳本）。

## 步驟（每步都可單獨驗證）
| 步 | 做什麼 | 誰 | 網站影響 |
|---|---|---|---|
| 0 | 使用者授權：Claude 的 Supabase 連接器加入新組織，或在 `.env.local` 放一把能存取新組織的 access token（使用者自己放） | 使用者 | 無 |
| 1 | 比對兩庫結構，把缺的 migration 套到二庫；二庫寫入 `tcg_games`、`tcg_rarities` 的遊戲王列 | Claude | 無 |
| 2 | 程式改動（上面 1–5）＋測試，**先不合併** | agy（Claude/GPT 群組的 Sonnet）寫，Claude 看 diff、跑測試 | 無 |
| 3 | 暫停遊戲王的每日同步和卡圖工作：repo 變數 `CATALOG_SYNC_PAUSE=yugioh,yugiohJp`（Settings → Secrets and variables → Actions → Variables；第 2 步的 PR 已支援，不會覆蓋它），避免搬到一半有新寫入 | Claude | 遊戲王暫時不更新新卡 |
| 4 | 複製資料主庫 → 二庫：series → products → canonical → cards → printings → card_images，用 service key 分批 upsert（每批 500）。完成後比對兩邊筆數，抽樣比對內容 | Claude | 無（網站還在讀主庫） |
| 5 | 二庫重建遊戲王瀏覽鍵，確認 `browse_key_state` 有遊戲王的世代 | Claude | 無 |
| 6 | **切換**：合併第 2 步的 PR、`worker:prepare`、`wrangler deploy`，跑一次 kv-snapshots | Claude | 遊戲王改讀二庫 |
| 7 | 正式站驗證：遊戲王卡牆、系列、搜尋「青眼白龍」「Blue-Eyes」、詳細頁、卡圖、sitemap、最熱卡、健康頁；1440／375 截圖給使用者看 | Claude | — |
| 8 | **第 9 步刪資料之後**才恢復每日同步（寫二庫），隔天確認同步成功。這樣觀察期內主庫和二庫的遊戲王資料一致，回滾不會漏卡 | Claude | 觀察期內遊戲王不更新新卡（約 2 天） |
| 9 | **觀察 48 小時後**才刪主庫的遊戲王資料：先另外 pg_dump 一份上傳 Google 雲端硬碟，再依 card_images → printings → cards → canonical → products → series → `tcg_rarities`（game_id=yugioh）→ 瀏覽鍵各表（`browse_card_keys_mat`、`browse_key_state`、`browse_key_facets`、`browse_key_raws`、`browse_key_pending`、`browse_key_changes`）的順序刪除；凌晨 VACUUM FULL 相關表 | Claude（**需使用者同意**） | 無 |

## 第二意見（agy `gemini-4-hydrogen-medium`，Claude 逐條對原始碼核對）
- 13 點中 12 點成立，已併入上方；1 點部分成立（第 3 步的開關要獨立於 PR，已補）。
- 修正了草案的兩個錯誤：
  - 健康頁原本就沒算 UNION ARENA，不是「比照既有做法」；
  - `yugioh-zh-enrichment.mjs` 不寫資料庫。

## 回滾
- 第 6 步之後、第 9 步之前：把 `yugioh` 從 `SECOND_DB_GAMES` 拿掉，重新部署，就會讀回主庫原本的資料。因為同步要到第 9 步之後才恢復，兩邊資料一致，不會漏卡。
- 第 9 步之後：從刪除前的 pg_dump 還原。

## 風險
- 全站搜尋的排序改變（遊戲王結果排在後面）。
- 二庫逾時造成遊戲王頁面偶發空白；要實測延遲。
- 最熱卡、健康頁若沒改到，遊戲王會從這兩處消失。
- 暫停同步期間（預計 1 天內）遊戲王不會出現新卡。

## 預估工作量
- 程式改動：和第 1 波差不多，約 10–15 個檔案，含測試。
- 資料搬遷與驗證：Claude 半天。
- 使用者要做：第 0 步授權、看第 7 步的截圖、同意第 9 步刪除。
