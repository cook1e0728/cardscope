# 遊戲王日版：站上沒有的 454 張卡（2026-12-26）

> 只有準備。沒有合併、沒有部署、沒有寫正式庫。疊在 PR #305 上面。

## 結果

| | 張數 |
|---|---:|
| 清單（`not-on-site.csv`） | 454 |
| 可以建 | **454**（日版印刷 477 筆） |
| 不能建 | 0 |

- 每張的欄位在 `new-cards.csv`。不能建的會列在 `not-created.csv`，現在是空的。
- 印有卡號 333 張；121 張是 1999～2000 年的老卡，官方沒有卡號，卡號留空，頁面寫「未印卡號」。
- 有官方英文名 74 張，取自官方英文頁。其他 380 張官方沒有英文頁，英文名留空。中文名全部留空。
- YGOPRODeck 有 418 張的英文名，但沒有美版的卡那是玩家譯名，沒有用。

### 確認真的不在站上

逐張比對站上 14,179 張卡，下面每一項都是 0 張重複：

| 比對 | 重複 |
|---|---:|
| 官方編號 | 0 |
| 卡片代碼、所有卡圖編號、發售前的暫時代碼 | 0 |
| 日版卡號 | 0 |
| 官方英文名、來源英文名 | 0 |
| 日文名 | 1，不是同一張（見下） |
| 站上 58 張沒有官方編號的卡 | 0。53 張是技能卡，其他 5 張逐張看過 |

**同名的一張：** カオス・ソルジャー（官方編號 19092，YAC1-JP026）。站上已有的是儀式怪獸，官方編號不同；這張是通常怪獸，2023 年大會獎品。官方分成兩張卡，所以照建。

**29 張的卡號是 EN 開頭**，例如 2019-EN001。它們是世界大賽獎品卡，官方日文頁就是這樣列，不是拿美版資料補的。

## 卡片 ID 與美版合併

- 新卡的 ID 是 `yugioh-neuron-官方編號`，以後不變。官方編號不會因為來源改代碼而變。
- 美版出現時，每日同步用官方編號把美版加到同一張卡：補英文名、美版印刷、英文卡圖。ID、日文名、日版印刷不動，收藏不受影響。
- 74 張已有官方英文頁，其中不少是近期的卡，可能很快就會有美版。

| 情況 | 每日同步怎麼做 |
|---|---|
| 來源的代碼改了，或兩張卡對調代碼 | 照官方編號認，還是同一張 |
| 來源還沒給官方編號，可能是同一張 | 先不建，記在同步紀錄 `jpFirst.held`，給了編號再合 |
| 站上已經有自己那張 | 照舊更新，不合併，記在 `jpFirst.conflicts`，由人處理 |

用當天的真資料試算：今天有美版的 14,178 張卡，沒有一張會被合併或擋下（Beasts of Phantom 來源沒給官方編號，但站上已有，照常更新）；如果 418 張都出美版，會合到 418 張不同的卡。

本機把「先放掉舊代碼」那行拿掉，對調代碼的測試就會因為代碼重複而失敗，證明測試有效。

`test/yugioh-jp-new-cards.test.mjs` 在真的第二庫結構上跑真的每日同步（目錄、日版、卡圖）：連跑兩次，新卡一個字不變；美版出現後總張數不變、收藏的 ID 還在；上表每種情況都有測。

## 建卡後玩家會看到什麼

本機用站上全部 14,179 張卡加上新卡實測，讀取程式和正式站相同。

| 地方 | 變化 |
|---|---|
| 遊戲王清單、系列頁 | **不變**，仍是 14,179 張。清單只有美版，新卡沒有美版（`wall-unchanged.jpg`） |
| 搜尋 | 用日文名、日版卡號、官方英文名找得到。「インプ」從 7 筆變 8 筆（`search-before.jpg`、`search-after.jpg`） |
| 卡片頁 | 有日文名、卡號、稀有度、日文卡圖（`card-numbered.jpg`、`card-mobile.jpg`） |
| 沒有卡號 | 寫「未印卡號」（`card-no-number.jpg`） |
| 價格 | 寫「目前沒有價格紀錄」。有兩種卡圖的 23 張寫「請先在下方選擇印刷版本以查看價格」，選了也沒有價格。不會顯示美版或別張卡的價格 |
| 語言 | 中文、日文介面顯示日文名；英文介面有官方英文名的顯示英文名，其他顯示日文名（`card-english-ui.jpg`） |
| 收錄狀態頁 | 遊戲王 14,179 → 14,633 張，總數也加 454。中文名缺口多 454 |
| sitemap | 多 454 個卡片網址 |

能力值、系列名稱已存進資料，但頁面還沒有地方顯示。

**順便修正卡圖語言：** 官方圖片網址沒指定語言時，會看玩家的瀏覽器語言給圖。中文瀏覽器會拿到英文卡圖；沒有英文版的卡則是一張寫著「Coming Soon」的卡背。新網址都加上 `request_locale=ja`，固定給日文圖。

> **另外處理：** 站上原有的 14,058 筆日版印刷用的是舊網址，中文玩家看到的是英文卡圖。這個 PR 沒有動它們，改在 PR #308 處理。這裡實測了 2 張（官方編號 4031、21475），其他是照同一種網址推論。

## 容量

本機真的第二庫結構實測：454 張卡加 477 筆印刷，約多 **1.9 MB**，每張約 4.2 KB。匯入程式用每張 8 KB 估，會超過 430 MB 就不寫。

## 上線步驟

先上線 #304、#305。避開每天 10:23 的同步和每小時 :25。

1. 合併這個 PR。**一定要先合併再寫資料**，沒有新的同步程式，美版出現時會變成兩張卡。同步跑在 GitHub Actions，Worker 不用部署。
2. 重跑一次抓取，補近期新卡的官方頁。最後一行要是「完成：」：
   `node scripts/crawl-yugioh-jp-new-cards.mjs --cids docs/evidence/yugioh-jp-releases-20261226/not-on-site.csv --cache <快取>`
3. 寫入：`node --env-file=.env.local scripts/import-yugioh-jp-new-cards.mjs --cache <快取> --apply --out <報告資料夾>`
   會重新讀站上現況與來源，已經有的不建。只新增，重跑不會重複。寫完會再讀一次，少一筆就報錯。
4. 看 `not-created.csv`。不是空的，代表這幾天站上多了同一張卡。
5. 打開 `/?game=yugioh&card=yugioh-neuron-4031`，搜尋「インプ」。
6. 重新匯出站上卡片，再跑 `import-yugioh-jp-releases.mjs`，這 454 張的每次收錄就會寫進去（862 筆）。
7. 看程式最後印出的 `linked`，**預期 13,824**，`printings` 是 14,594。步驟 2 或收錄的抓取補到新系列時會多幾筆，少於 13,824 就停下來查。

**`linked` 怎麼來的**（用 12-26 的全部真資料在本機跑真的匯入程式與 SQL，跑兩次結果相同）：

| 印刷 | 筆數 | 連到自己那次收錄 |
|---|---:|---:|
| 站上原有的日版印刷，含 #305 換回的 2 筆 | 14,058 | 13,290 |
| #305 上線後同步補的 14 張卡 | 59 | 57 |
| 這次新卡，有卡號 | 356 | 356 |
| 這次新卡，沒印卡號 | 121 | 121 |
| **合計** | **14,594** | **13,824** |

沒連上的 770 筆是同一天、同卡號、同稀有度有兩筆收錄，分不出是哪一筆，所以留空。連上的 13,824 筆逐筆核對過卡片、日期、卡號、稀有度，沒有連錯。
原本的 SQL 用等號比卡號，沒印卡號的 121 筆會全部連不上（只有 13,703）。這個 PR 改成兩邊都空也算相同，SQL 還沒套用過，所以直接改原檔。

快取在 `C:/Users/99wye/AppData/Roaming/orca/chat-scratch/41cb90a890cc8eb77282fc5500ae62f0/ygo-jp/newcards/cache`，上線前不要刪。

## 退回

**先跑這條唯讀檢查，看有幾張已經合到美版：**

```bash
node scripts/run-sql.mjs --db ip2 --read-only -e "select count(*) as merged from public.tcg_cards c where c.id like 'yugioh-neuron-%' and (c.source <> 'yugioh-neuron' or exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.source <> 'yugioh-neuron') or exists (select 1 from public.card_images i where i.card_id = c.id))"
```

- `merged` 是 0：先跑下面的退回檔刪掉新卡，**再**退同步程式。順序不能反。
- `merged` 大於 0：**不要退回同步程式**，也刪不掉新卡（退回檔會整份不做）。要改就在新程式上往前修。

**再查主庫有沒有人用到新卡。** 價格和玩家回報存在主庫，下面的退回檔在第二庫跑，查不到。每一列的 `rows` 都要是 0，不是 0 就先不要刪：

```bash
node scripts/run-sql.mjs --read-only -e "select c.table_name, c.column_name, substring(query_to_xml(format('select count(*) as n from public.%I where %I::text like %L', c.table_name, c.column_name, '%yugioh-neuron-%'), false, true, '')::text from '<n>([0-9]+)</n>')::int as rows from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE' where c.table_schema = 'public' and (c.column_name ~ 'card_ids?\$' or c.table_name = 'reports' and c.data_type in ('text', 'jsonb')) order by rows desc, 1, 2"
```

刪除新卡：

`node scripts/run-sql.mjs supabase/rollback/20261226130000_ip2_yugioh_jp_new_cards.down.sql --db ip2`

- 只刪這批新卡。只要有一張已經合到美版或被收藏，就整份不做。

**退錯了會怎樣**（本機用 #305 的舊同步程式實測）：

| 情況 | 結果 |
|---|---|
| 已經有卡合到美版，卻退回同步程式 | 遊戲王美版那一輪**整個失敗**（`duplicate key … tcg_cards_source_provider_uidx`），所有遊戲王卡都不更新，直到恢復新程式。不會多出第二張 |
| 還沒有卡合到美版，新卡沒刪就退回同步程式 | 同步正常，但之後美版出現時，那張卡會**多出第二張** |

## 沒確認到的

- 沒有連正式庫。站上卡片用的是 12-26 的公開 API 資料，寫入時會重新比對。
- 正式庫實際多多少容量。
- 沒有試過寫進正式庫，也沒有真手機、真 Safari。
- 454 張的卡圖沒有逐張看，只看了 4 張。
- 官方的 454 個日文頁與 74 個英文頁，單一連線、間隔 1.1 秒，沒有被限流或拒絕。只存文字；另外抓了 10 張小圖確認語言問題，沒有放進專案。
