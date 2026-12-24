# 營利開關：切換日步驟

開關關著時，網站和以前一樣。等 eBay Partner Network（EPN）核准後，照下面的順序切換。依據：`docs/PRODUCT_PLAN.md`「只要還在用限非商業的價格來源，就不放聯盟連結」。

## 開關做了什麼
- Worker 變數 `MONETIZATION=on`：
  - `/api/graded-prices`（PokemonPriceTracker，限非商業）直接回 `not-configured`，不打上游；卡片頁鑑定卡區只剩 SNKRDUNK 等外連。
  - 有設 `EPN_CAMPAIGN_ID`（5–12 位數字）時，eBay 搜尋帶 `X-EBAY-C-ENDUSERCTX: affiliateCampaignId=…`，連結改用 eBay 回的 `itemAffiliateWebUrl`，加 `rel="sponsored"`，區塊標「含聯盟連結」。
- GitHub repo variable `MONETIZATION=on`：每天的 `tcgapi-pricing`（TCG API，限非商業）不跑。
- 程式：`providers/read-api.mjs`、`price-timeline.js`、`scripts/background-job.mjs`、`.github/workflows/background-jobs.yml`；測試 `test/monetization-switch.test.mjs`。

## 切換日步驟
1. **先決定鞋店（SNKRDUNK）資料留或撤，沒決定就不要往下做。** 這個開關不會關掉鞋店價，切換後它仍是日版卡的主價格；資料沒有取得授權，ADR 0068、0069 規定營利前要重新檢討。
   - 留：站長確認承擔營利後的風險，把決定和日期寫進 ADR 0068。
   - 撤：照 ADR 0068「撤回」做完，確認網站上沒有鞋店價，再做第 2 步。那個指令也會刪掉同一包裡的 TCGplayer 市價（ADR 0074）。
2. 使用者把 EPN 的 campaign ID 給 Claude（不要貼 API 金鑰）。
3. 設 Worker secret（PowerShell）：
   - `npx.cmd wrangler secret put EPN_CAMPAIGN_ID`
   - `npx.cmd wrangler secret put MONETIZATION`（值填 `on`）
4. 設 GitHub repo variable：`gh variable set MONETIZATION --body on`
5. 刪掉已存的 TCG API 價格（`price_snapshots` 裡 `variant like 'tcgapi-%'` 的列，連同價格封存檔裡的同類資料）。**刪除不能復原，先跟使用者確認並記下筆數。**
6. 隱私頁「購買連結」那段拿掉「（目前尚未啟用）」（`index.html`、`docs/PAGE_COPY_PRIVACY_SOURCES.md`），部署 Worker。
7. 驗證正式站：寶可夢卡片頁鑑定卡區顯示「目前沒有成交資料來源」；eBay 掛牌連結帶聯盟參數、有「含聯盟連結」字樣；隔天確認 `tcgapi-pricing` 的 Actions 紀錄是 `disabled`。
8. 更新 `docs/PRODUCT_PLAN.md`、`docs/AGENT_BATON.md`，記錄切換日期。

## 要關回去時
- `npx.cmd wrangler secret delete MONETIZATION`、`gh variable delete MONETIZATION`。刪掉的 TCG API 資料不會回來。
