---
status: accepted
---

# Weiß Schwarz 精選人氣作品 5 部白名單擴充（延伸 ADR 0034）

**狀態：已採用（2026-12-14，使用者明確同意擴充為 5 部精選人氣作品白名單）。**

## Context

ADR 0034 僅收錄 Weiß Schwarz（黑白雙翼）單一作品《葬送的芙莉蓮》（日版編號 `147`、英文版編號 `183`）。考量台灣卡牌社群高頻搜尋需求，同時避免一次匯入 Weiß Schwarz 官網全部 180+ 部作品造成資料庫容量、同步時間與 Supabase Egress 暴增，使用者決定將 WS 收錄範圍從單作品擴充為 **5 部精選人氣作品白名單**，並同步補齊前台作品快選捷徑、跨語作品搜尋交集與高頻台灣中文角色別名。

## Decision

1. **5 部白名單與即時核對官方編號（2026-12-14 核對）**：
   - 來源網域沿用 ADR 0034（日版 `https://ws-tcg.com/manage/CardListUser/filter-options` 與 `searchJson`；英文版 `https://en.ws-tcg.com/cardlist/`），不新增任何網域。
   - 核對結果固定維護於 `providers/official-ip-sync.mjs` 的 `WEISS_TITLES`：

   | `key` | 中文名稱 | 日版官網名稱 | `jpTitleId` | 官方作品代號 | 英文版官網名稱 | `enTitleId` |
   | --- | --- | --- | --- | --- | --- | --- |
   | `frieren` | 葬送的芙莉蓮 | 葬送のフリーレン | `147` | `SFN` | Frieren: Beyond Journey’s End | `183` |
   | `spy-family` | 間諜家家酒 | SPY×FAMILY | `130` | `SPY` | SPY x FAMILY | `168` |
   | `oshi-no-ko` | 我推的孩子 | 【推しの子】 | `146` | `OSK` | 【OSHI NO KO】 | `175` |
   | `bocchi-the-rock` | 孤獨搖滾 | ぼっち・ざ・ろっく！ | `141` | `BTR` | BOCCHI THE ROCK! | `171` |
   | `attack-on-titan` | 進擊的巨人 | 進撃の巨人 | `65` | `AOT` | Attack on Titan | `115` |

2. **資料模型與向下相容**：
   - 保留 `FRIEREN_TITLE = '147'` 與 `FRIEREN_TITLE_EN = '183'` 既有匯出，且 `weissSeriesRow`、`weissCardRows`、`weissEnglishRows` 預設 `titleCfg` 皆為 `frieren`，確保既有測試與呼叫端 100% 零破壞。
   - 動態產出 `series_id = weiss-${titleCfg.key}-${lower(code)}`、`metadata.ip = titleCfg.key` 與各作品多語別名；不同作品即使共用系列代碼（如 `S107`／`W107`）也不會互相覆蓋。
   - 英文版卡表首頁（`/cardlist/`）每次同步只抓一次並共用解析 5 部作品的擴充包清單，避免重複請求。
3. **風險控管與禮貌抓取（延續 ADR 0034）**：
   - 條款狀態仍記為 `risk-accepted`；只收文字事實與官方圖片網址（外連，保留官方 SAMPLE 浮水印，不轉存）。
   - 維持單一連線、每次請求間隔至少 1.1 秒、非 200 重試兩次後停止、總數校驗失敗即中止不寫入。
   - 維持「只新增、不覆蓋」（`resolution=ignore-duplicates`），英文名僅補 `name_en=is.null` 欄位，不動既有手動整理的資料。
   - 嚴格受限於 5 部白名單，不開放無上限抓取全站作品；如需增減作品須修改白名單並記錄於 ADR。
4. **前台與搜尋配套**：
   - `data/game-taxonomy.json` 與 `series-band.js` 補齊 4 部新作品（`status: "active"`），納入首頁與遊戲頁「熱門作品快選」。
   - `providers/search-query.mjs` 的 `FRANCHISE_SERIES_GROUPS` 補齊 `間諜家家酒`（`SPY×FAMILY` / `SPY`）、`孤獨搖滾`（`ぼっち・ざ・ろっく` / `BTR`）與 `OSK`／`Attack on Titan`，支援「作品＋角色」交集查詢。
   - `data/weiss-schwarz-search-aliases.json` 補齊 4 部作品台灣玩家高頻零歧義中文角色→官方日文名別名（僅作搜尋展開，不寫入資料庫 `name_zh`）。

## Consequences

- `syncWeissFrieren`（由 `catalog-sync.mjs` 的 `weissFrieren` provider 呼叫）於下次排程或管理員手動觸發時，將自動增量寫入 4 部新作品的日版與美版卡表，無須改動資料庫 Schema。
- 5 部作品估計合計約 3,500–4,500 張卡，遠低於全站 WS 數萬張規模，維持單次同步時間與資料庫空間在可控範圍內。
- 若權利人提出異議或需停收特定作品，可將該作品自 `WEISS_TITLES` 移除或將 `collectionEnabled` 改回 `false` 立即停止同步。

## 修訂（2026-12-19）
使用者指定加入第 6 部：`cho-kaguya-hime` 超時空輝夜姬（日版官網名稱「超かぐや姫！」，`jpTitleId` `175`，官方作品代號 `CPK`，擴充包 WE53，2026-12-18 發售）。英文版尚未發行，`enTitleId` 為 `null`，同步只抓日版。來源網域不變。

## 修訂（2026-12-24）
日版推廣卡併入同一次每日同步。官方把推廣卡放在所有作品共用的「PRカード」收錄彈（編號 11、12、13），`title_name` 沒有列全部作品，所以改用作品代號查（例如 `keyword=SFN/`）。

- 每部作品多 3 次以上的請求，六部作品合計多 20 次（2026-12-24 實測，日版共 120 次），間隔仍是 1.1 秒，來源網域與排程不變。
- 推廣卡掛進卡號所屬的既有系列。該系列的收錄彈還沒公開時先不寫，卡號記在執行紀錄的 `promoWaiting`，公開後下一次同步會補上。
- 官方總數與取得張數不同，或選項裡找不到「PRカード」收錄彈，就停止並記為失敗，不寫入。
- 站內的日版推廣稀有度卡（`PR`、`PR+`），只要有一張這次在官方任何收錄彈都沒看到，也停止並記為失敗，錯誤訊息列出卡號。這能抓到「只改名一個收錄彈」和「關鍵字查詢回 0 張」。
  - 不直接比張數：站內 `PR` 稀有度有 152 張，其中 66 張在各彈自己的收錄彈，另有 9 張推廣卡標 `PR+`；比張數會每次誤停，新卡也會補掉少掉的張數。
  - 2026-12-24 核對站內 2,435 張日版卡，官方都還在，目前沒有下架或人工補的卡會造成誤停。日後官方若真的下架其中一張，同步會停下並列出卡號，要先人工確認再決定怎麼排除。
- 不能依卡號的 W／S 側只查同側收錄彈：`SFN/S108-P02` 是 S 側卡號，官方放在 W 側。
- 英文版推廣卡這次沒有改：列在各作品英文收錄彈裡的照舊會收；英文官網另有共用的「PR Card」收錄彈（編號 3、4），目前沒有讀，所以站內會缺，例如 AOT/S35-PE01、PE02。
