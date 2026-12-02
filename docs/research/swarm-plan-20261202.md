# agy Neon swarm 規劃原文（2026-12-02，唯讀，未經核對的原始輸出）

> 核對結果見 `docs/NEXT_PLAN_20261202.md`。本檔是 agy 原文，只當資料參考。

已閱讀 [TASK.md](TASK.md)、[docs/PRODUCT_PLAN.md](docs/PRODUCT_PLAN.md)、[docs/AGENT_BATON.md](docs/AGENT_BATON.md)、[docs/NEXT_PLAN_20261201.md](docs/NEXT_PLAN_20261201.md)、[data/source-registry.json](data/source-registry.json) 與 [providers/source-policy.mjs](providers/source-policy.mjs)。

目前以**嚴格唯讀**模式啟動 4 位 swarm worker 並行調查（禁止寫檔、禁止 git 操作、禁止讀 `.env`/`.git/`，正式站僅 GET 且合併節流 ≤ 1 req/s）：

1. **benchmark**：對標 7–8 個同類網站／App（TCGplayer、PriceCharting、Collectr、Cardmarket、SNKRDUNK、卡拍拍、Dragon Shield／Pokellector／カードラッシュ 等），整理玩家痛點與功能差距。
2. **data-gaps**：透過原始碼與正式站公開 API 量化 7 款遊戲的卡圖／中文名／稀有度／價格與購買連結覆蓋率，盤點合法可補來源，並核對 **E3（UNION ARENA 無排程同步）**。
3. **ux-e2e**：設計 8 個真人人機情境與 Playwright 自動化規格，唯讀走訪正式站，並核對 **B2（特殊稀有度搜尋）**、**D3（無障礙）**、**D4（手機重疊）**。
4. **security**：靜態審查 Worker、API、驗證／同步碼／Google OAuth、CSP、SSRF、XSS、限流與密鑰外洩風險，並執行唯讀 `npm test` 與 `npm audit`。

待各員回報後，將進行交叉核對並產出完整的五大部分規劃報告與分批計畫。
以下為 **CardSeek 下一階段規劃（全程唯讀）** 完整報告。所有結論皆以原始碼 `檔案:行號`、公開網址或正式站唯讀 GET 實測輸出為據；未驗證或受環境限制項目均如實標記「未核對」。全程未建立、修改、刪除任何檔案，未讀取 `.env*`/`.git/`，亦未對正式站執行寫入或攻擊性測試。

---

# 1. 競品對標（8 款已上架產品與功能差距）

> CardSeek 現況基準：7 款 TCG 圖鑑＋中/日/英/韓跨語搜尋（[ui-enhancements.js](ui-enhancements.js#L1890-L1974)）、跨版本並列與互動價格時間軸（[price-timeline.js](price-timeline.js#L1-L299)）、免登入本機收藏＋Google/28 碼同步碼雲端同步＋JSON/CardSeek CSV 匯出入（[collection-store.js](collection-store.js#L45-L250)）、零廣告零追蹤；硬限制為主庫 500 MB（現約 403 MB）、KV 每日 1,000 次寫入、零付費服務、嚴守來源條款。

## 1.1 八款競品對照矩陣

| 產品 | 定位／地區 | 涵蓋遊戲 | 價格粒度 | 收藏／匯出／同步 | 核心強項 | 公開來源網址 |
|---|---|---|---|---|---|---|
| **TCGplayer** | 美國最大市集＋掃卡 App（美） | 寶可夢、MTG、遊戲王、航海王、七龍珠、WS 等 | 成交加權 Market Price、Listed Median、分品況（NM–DMG）與閃卡別 | 雲端同步；賣家後台支援 Filtered CSV（個人收藏 CSV 較弱） | 卡套／卡冊內高速相機掃卡、直通買賣與庫存整合 | https://www.tcgplayer.com/ <br> https://help.tcgplayer.com/hc/en-us/articles/203862678-TCGplayer-Market-Price <br> https://help.tcgplayer.com/hc/en-us/articles/115005389607-TCGplayer-App-FAQ <br> https://play.google.com/store/apps/details?id=com.tcgplayer.tcgplayer （App Store ID 未核對） |
| **PriceCharting** | 歷史成交庫＋免費資產追蹤（美／全球） | 寶可夢（英/日）、遊戲王、MTG、運動卡等 | eBay／拍賣實際成交價；細分裸卡與 PSA/BGS/CGC 各級鑑定卡（附原始連結） | 免費無限收藏、購入／售出損益、每卡實拍圖、原生 CSV 匯出入 | 裸卡 vs 鑑定卡價差與送鑑建議、每筆均價可點開查原始成交 | https://www.pricecharting.com/ <br> https://www.pricecharting.com/my-collection （雙平台 App ID 未核對） |
| **Collectr** | 股票式 TCG 投資組合 App（全球） | 寶可夢（英/日）、MTG、遊戲王、航海王、七龍珠 FW 等 | 演算法整合參考市價；涵蓋裸卡、鑑定卡、未拆原盒／禮盒；多幣別 | 雲端同步、多投資組合、願望單、數位卡冊；**CSV 匯出鎖付費 Pro** | 總資產歷史曲線＋ROI、目標價提醒（Price Alert）、掃卡（免費限次） | https://www.getcollectr.com/ <br> https://apps.apple.com/us/app/collectr-tcg-collector-app/id1603892248 <br> https://play.google.com/store/apps/details?id=com.collectrinc.collectr |
| **Cardmarket** | 歐洲最大 C2C／卡店市集（歐） | 寶可夢、MTG、遊戲王、航海王、七龍珠等 | Price Trend、7/30 日均價、最低掛牌（EUR）；分語言、品況、首刷 | 網頁帳號＋Wants List（上限 150 種）；無官方 App、無原生全庫 CSV | Shopping Wizard 跨賣家試算最省運費組合、以願望單篩選賣場 | https://www.cardmarket.com/ <br> https://help.cardmarket.com/ |
| **SNKRDUNK** | 日本鑑定交易平台＋相場 App（日／全球） | 寶可夢、遊戲王、航海王等日版單卡、PSA、未拆盒 | 站內實際成交相場圖、即時最低掛牌、SOLD 數 | 站內成交自動入資產庫；無外部 CSV 匯出（未核對到匯出） | 真贋鑑定、一鍵轉售、關注卡片降價／新上架推播 | https://snkrdunk.com/ <br> https://snkrdunk.com/terms （App 商店單頁 ID 未核對） |
| **卡拍拍** | 台灣在地 TCG 交易社群 App（台） | 寶可夢（繁/日/美）、航海王、遊戲王、WS、UA 等 | 台灣在地現貨掛牌與近期市場流通價（TWD） | 帳號同步、多份願望單、追蹤賣家；無標準 CSV 匯出（未核對） | 繁中在地化、第三方金流＋超商取貨、合併加單、拍拍號快搜 | https://kapaipai.tw/ <br> https://play.google.com/store/apps/details?id=kapaipai.tw.trade （App Store ID 未核對） |
| **Dragon Shield** | 行動掃卡、組牌與面交工具（全球） | 依遊戲分拆（寶可夢、MTG、遊戲王等） | 串接 TCGplayer／Cardmarket 每日市價＋30 日走勢 | 帳號同步、自訂資料夾、願望單＋可換清單、支援 CSV／文字匯出 | 多語掃卡翻譯、**面交 Trade Tool（雙方總值差額）**、組牌器 | https://www.dragonshield.com/ <br> https://play.google.com/store/apps/details?id=pt.tscg.pokemanager （App Store ID 未核對） |
| **Pokellector** | 寶可夢美／日系列集卡清單（全球／日） | 寶可夢美版＋日版歷代系列 | 單卡外連／估算市價 | 免費雲端同步、系列勾選與缺卡（Want List）（CSV 匯出未核對） | 最直覺的系列視覺 Checklist＋缺卡濾鏡＋變體開關 | https://www.pokellector.com/ <br> https://play.google.com/store/apps/details?id=air.com.pokellector.mobile （App Store ID 未核對） |

*(註：台灣社群在巴哈姆特／PTT 亦常併用「呼卡 Huca」https://huca.tw/ 與日本「magi」https://magi.camp/。以下社群討論因搜尋介面轉址限制，附已核對之公開看板與官網網址，單篇貼文直連網址標為未核對。)*

## 1.2 使用者最在意、但 CardSeek 沒有或較弱的功能

| # | 痛點與功能 | 玩家為何在意（來源出處） | CardSeek 現況與證據 | 硬限制與可行性 |
|---|---|---|---|---|
| 1 | **獨立「願望單（Want）／可換清單（Trade）」與自訂分組** | 區分「已擁有／想收／多出可換」，避免重複買卡（Cardmarket https://help.cardmarket.com/ 、卡拍拍 https://kapaipai.tw/ 、Dragon Shield https://play.google.com/store/apps/details?id=pt.tscg.pokemanager 、Reddit https://www.reddit.com/r/PokemonTCG/ 單篇未核對） | 僅有單一 `☆/★` 布林收藏（[collection-store.js](collection-store.js#L124-L132)、[ui-enhancements.js](ui-enhancements.js#L234-L235)） | **高可行・合規**：純前端＋同步 JSON 擴充，零 DB/KV 成本 |
| 2 | **大系列完整「缺卡清單」與「批次勾選」** | 開盒後要快速勾掉 30–50 張普卡並一眼看全系列缺卡（Pokellector https://www.pokellector.com/ 、Reddit https://www.reddit.com/r/PokemonTCG/ 單篇未核對） | 無批次勾選；「還缺 N」受每頁 48 張分頁限制，未載入頁看不到（[ui-enhancements.js](ui-enhancements.js#L490-L499)） | **高可行・合規**：純前端批次模式＋一鍵載入全系列 |
| 3 | **社群友善文字清單／唯讀缺卡分享** | 台灣玩家高度依賴 PTT `Card-Trade`（https://www.ptt.cc/bbs/Card-Trade/index.html ）、巴哈、LINE/FB 社團收換卡，需要可直接貼文的 `[收]/[出]` 格式 | 收藏頁為本機 `noindex`，僅能下載原始 JSON 或 16 欄 CSV（[ui-enhancements.js](ui-enhancements.js#L509-L514)） | **高可行・合規**：純前端一鍵複製 PTT/LINE 清單＋自然帶流量 |
| 4 | **寶可夢既有參考價「價格排序／篩選」** | 玩家開系列第一件事是依價格高到低找「本彈大獎」（PriceCharting https://www.pricecharting.com/ 、Reddit https://www.reddit.com/r/PokeInvesting/ 單篇未核對） | `#priceFilter` 仍 `hidden`、`#cardSort` 價格排序標舊文字且 `hidden disabled`（[index.html](index.html#L10)） | **高可行・合規**：對已有 DB 參考價的寶可夢直接開放 |
| 5 | **鑑定卡（PSA/BGS/CGC/ARS）分級紀錄與已成交外連** | 高價卡核心在 PSA 10 等級與裸卡價差（PriceCharting https://www.pricecharting.com/ 、SNKRDUNK https://snkrdunk.com/ 、呼卡 https://huca.tw/ ） | 僅有籠統 `SLAB` 選項無等級／證書號（[collection-store.js](collection-store.js#L4)）；`graded-prices` 正式站 `not-configured` 且商業化必關；[price-timeline.js](price-timeline.js#L144) 已有 `gradedSearchUrl` 函式但未露出按鈕 | **欄位高可行／免費成交價低可行**：前端加鑑定等級欄位＋一鍵連 eBay `LH_Sold=1` PSA 10/9 已成交 |
| 6 | **購入成本（ROI）、本機總值歷史曲線、進站目標價比對** | 像看股票一樣追蹤總值與跌到目標價（Collectr https://www.getcollectr.com/ 、PriceCharting https://www.pricecharting.com/my-collection 、Reddit https://www.reddit.com/r/Collectr/ 單篇未核對） | 無購入價、無總值歷史曲線、無目標價提醒（[collection-store.js](collection-store.js#L2)、[ui-enhancements.js](ui-enhancements.js#L1111-L1118)） | **中高可行（純前端）**：不做推播／寄信以守隱私承諾；瀏覽器存每日總值點＋進站高亮達標價 |
| 7 | **跨平台 CSV 匯入遷移（Collectr／PriceCharting／Dragon Shield）** | 老玩家已有數百張舊紀錄，且反感 Collectr 把匯出鎖 Pro（Reddit https://www.reddit.com/r/Collectr/ 單篇未核對） | 寫死僅認 CardSeek 中文欄名，匯入外部 CSV 直接拒收（[collection-store.js](collection-store.js#L91-L94)） | **中高可行・合規**：純前端欄位對映＋精確／待確認預覽 |
| 8 | **面交交換對價計算機（Trade Calculator）** | 卡店／展場面交時即時核對多張卡總值差額（Dragon Shield https://play.google.com/store/apps/details?id=pt.tscg.pokemanager ） | 目前無此工具 | **高可行・合規**：純前端左右欄比價（嚴守同來源才相加） |
| 9 | **相機掃卡建檔** | 整理整本卡冊打字耗時（TCGplayer、Dragon Shield、Collectr、呼卡） | 僅有文字搜尋框（[index.html](index.html#L9)） | **全圖 CV 不可行／純前端卡號 OCR 中可行**：不傳圖上雲、零算力費 |
| 10 | **多張複本／同卡多品況分筆** | 對戰追滿編 4 張，收藏同時持裸卡＋PSA 10（PriceCharting、Collectr） | 2026-11-27 刻意改固定 `qty=1` 簡化操作（[collection-store.js](collection-store.js#L165)） | **需使用者產品拍板**：建議卡牆維持一鍵開關、詳情內提供選填 |
| 11 | **非寶可夢與日／台在地行情覆蓋** | 繁中玩家最常查日版／台版卡價（SNKRDUNK、卡拍拍、巴哈 https://forum.gamer.com.tw/B.php?bsn=1647 、PTT https://www.ptt.cc/bbs/PokeMon/index.html 單篇未核對） | 詳見第 2 節量化 | **受條款高度限制**：禁爬站不碰，走書面授權合作＋深化 eBay API |

---

# 2. 資料缺口量化與合法補強評估

> 實測時間：2026-12-02 09:19–09:28（台灣時間），唯讀 GET 正式站間隔 ≥ 2.8 秒。
> 基準：`GET /api/catalog/health`（200，17,298 ms，`updatedAt: 2026-12-02T01:19:38Z`）全站 **94,023 張卡**、**146,168 筆 printing**、**1,562 個系列**，`orphans` 全為 `0`，雙庫 `storage.status: "ok"`。

## 2.1 七款遊戲 4 大維度完整量化表

### (A) 卡圖、中文名、稀有度覆蓋率

| 遊戲 (`game_id`) | 資料庫 | 總卡數 / Printing / 系列 | 卡圖可顯示 / 缺圖 / 比例 | 中文名覆蓋（誠實規則） | 稀有度已知 / 未知 / 比例 |
|---|---|---|---|---|---|
| **寶可夢 (`pokemon`)** | 主庫 | **56,924** / 56,925 / 626（JP 21,703、US 20,775、TW 14,446） | **56,920** / 4 / **99.99%**（含 524 張 TCGplayer 代用圖） | **52,038 / 56,924（91.42%）**，缺 4,886（多為無台版舊卡／訓練家） | **50,955** / 5,969 / **89.51%**（JP 5,390 多為官方不標之預組／促銷） |
| **遊戲王 (`yugioh`)** | 二庫 | **14,179** / 52,958 / 651（US 651；含 13,591 張 JP printing） | **14,177** / 2 / **99.99%**（缺 2 張 2027-01 發售 IMPH） | **0 / 14,179（0%，無現役繁中 OCG）**；靠 133 條搜尋別名 | **14,179** / 0 / **100.00%** |
| **UNION ARENA (`union-arena`)** | 二庫 | **11,170** / 11,170 / 119（JP 119；停在 11-14） | **11,170** / 0 / **100.00%** | **0 / 11,170（0%，官方無繁中版）**；靠 25 條搜尋別名 | **11,170** / 0 / **100.00%** |
| **航海王 (`onepiece`)** | 主庫 | **5,535** / 15,487 / 124（TW 62、ASIA 62） | **5,535** / 0 / **100.00%** | **5,533 / 5,535（99.96%）**，僅缺 `p-096`／`p-096-p1` | **5,535** / 0 / **100.00%** |
| **七龍珠超 FW (`dragonball-fw`)** | 主庫 | **4,384** / 7,533 / 27（TW 27；含 US printing） | **4,384** / 0 / **100.00%** | **4,365 / 4,384（99.57%）**，缺 19 張 *(註1：coverage 快照 Bug 誤報 3,644)* | **4,384** / 0 / **100.00%** |
| **排球少年 (`haikyuu`)** | 主庫 | **1,075** / 1,075 / 11（JP 11） | **1,075** / 0 / **100.00%** | **0 / 1,075（0%，官方無繁中版）**；靠 22 條搜尋別名 | **1,075** / 0 / **100.00%** |
| **黑白雙翼 芙莉蓮 (`weiss-schwarz`)** | 主庫 | **756** / 1,020 / 4（JP 751、US 269） | **756** / 0 / **100.00%** | **0 / 756（0%，官方無繁中版）**；靠 23 條搜尋別名 | **756** / 0 / **100.00%** |
| **全站合計** | 雙庫 | **94,023** / 146,168 / 1,562 | **94,017** / 6 / **99.994%** | 有繁中官方版 3 款：**61,936 / 66,843（92.66%）** | **88,054** / 5,969 / **93.65%** |

- **額外發現的統計程式 Bug（註1）**：`supabase/migrations/20261202100000_coverage_count_tw_same_ja_zh_name.sql` 已修正七龍珠繁中同名（如「孫悟空」）計入中文名，故 `/api/catalog/health` 顯示 `4,365 / 4,384`；但 [providers/catalog-core.mjs](providers/catalog-core.mjs#L678-L681) 的 `cardHasChineseName` 仍只寫 `zh !== nameJa`、漏判 `metadata.displayNameLanguage === 'zh-TW'`，導致 `?view=about` 使用的 `/api/catalog/coverage` 少算 **721 張**（誤報 `3,644 / 4,384 = 83.12%`）。
- 缺圖 6 張：`pokemon-tcgdex-ja-sm1p-068`（官方與 TCGplayer 皆無圖）、`pokemon-tcgdex-tw-sv-p-no1`～`no3`（4 組聯賽版同名無法唯一對應刻意不補）、遊戲王 IMPH 2 張（2027-01-29 發售）。另 `imageLoadSample.status` 為 `"not-sampled"`（實際載入成功率未核對）。

### (B) 價格與購買連結覆蓋率量化

| 遊戲 | ① DB 參考價快照 (`price_reference_best`, 14 天) | ② 即時市場／掛牌 API（`/market`、`/ebay-listings` 等） | ③ 外連購買／搜尋連結（`price-timeline.js:108-143`） | 關鍵限制與「未核對」範圍 |
|---|---|---|---|---|
| **寶可夢** | **18,002 / 56,924（31.62%）**（二分實測精數：JP 7,481 / 34.47%、US 10,521 / 50.64%、TW 0 / 0%） | TCGdex 即時價（173/177 美版系列 20,434 張＋日版；TW 可借同卡號 JP 價）；eBay 支援有 `nameEn` 者；`shop-listings` / `graded-prices` 正式站皆 `not-configured` | Cardmarket／TCGplayer 直連（有價者）、SNKRDUNK（具 `nameJa`/`nameEn`）、6 家日／台賣場搜尋（含晴れる屋2） | JP 7,481 含非商業 `tcgapi-*`，開 `MONETIZATION=on` 刪後比例將下降（`tcgapi-*` 獨立佔比因 API 無篩選屬**未核對**） |
| **遊戲王** | **0 / 14,179（0%）** | YGOPRODeck 即時 `/market` 涵蓋具美版 printing 卡（~100% 理論涵蓋，全庫實測命中率**未核對**）；eBay 支援 `nameEn`＋美版卡號 | SNKRDUNK（100%）＋5 家日／台賣場搜尋；YGOPRODeck 明細無外連 | 卡牆不顯示參考價、不支援價格排序 |
| **航海王** | **0 / 5,535（0%）** | `/market` 0 來源；**eBay 正常運作**（支援連字號卡號＋異圖分流，實測 `OP08-052&alt=1` 回 10 筆；全 5,535 張命中率**未核對**） | SNKRDUNK＋5 家賣場搜尋（因 `nameJa=null`，日站以卡號搜） | 實質仰賴 eBay 即時掛牌與賣場外連 |
| **七龍珠 FW** | **0 / 4,384（0%）** | `/market` 0 來源；**eBay 正常運作**（僅限具 `nameEn` 者，US printing 涵蓋 2,069 組；實測 `FB01-139` 回 9 筆；確切可查卡數**未核對**） | SNKRDUNK＋5 家賣場搜尋 | 日／繁中獨有卡無 `nameEn` 查不到 eBay |
| **黑白雙翼 芙莉蓮** | **0 / 756（0%）** | `/market` 0 來源；僅 269 張美版有 `nameEn`，且**發現過濾 Bug**：抽查 20 張美版卡有 **12 張（60%）** 英文名含 `"`，被 [price-timeline.js](price-timeline.js#L336) 與 [providers/ebay-listings.mjs](providers/ebay-listings.mjs#L12) `NAME_PATTERN` 拒回 `400`（確切可查精數**未核對**） | SNKRDUNK（100%）＋5 家賣場搜尋 | 修掉雙引號過濾即可立即解鎖大多數美版卡 eBay 掛牌 |
| **排球少年** | **0 / 1,075（0%）** | `/market` 0 來源；eBay **0 / 1,075（0%）**（全卡 `name_en: null`） | SNKRDUNK（100%）＋5 家賣場搜尋 | 零價格來源、零即時掛牌，僅剩 6 個搜尋外連 |
| **UNION ARENA** | **0 / 11,170（0%）** | `/market` 0 來源；eBay **0 / 11,170（0%）**（全卡 `name_en: null`） | SNKRDUNK（100%）＋5 家賣場搜尋 | 零價格來源、零即時掛牌，僅剩 6 個搜尋外連 |

> 結論：**全部 7 款遊戲**在詳情頁皆有「到賣場搜這張卡」＋SNKRDUNK 外連（沒有完全無外連的遊戲）；但「有 DB 參考價」全站僅寶可夢 18,002／94,023（**19.15%**），而「有即時現售價 API」在排球少年與 UA 為 **0%**。

## 2.2 可以合法補且值得補的缺口（附條款與容量評估）

1. **補齊 UNION ARENA 增量排程同步（E3）**：來源 `union-arena-official`（[data/source-registry.json](data/source-registry.json#L130)，ADR 0057 已核准 `risk-accepted`、`collectionEnabled: true`）。寫入二庫（現僅 156/500 MB，每新彈 ~0.5 MB），KV 寫入 +0。
2. **修補 `ebayQueryString`／`NAME_PATTERN` 清理雙引號等符號**：來源 `ebay` Browse API（`approved-api`、`commercialUse: "affiliate"`，https://developer.ebay.com/api-docs/buy/browse/overview.html ）。解鎖黑白雙翼 ~60% 美版卡與含特殊符號的遊戲王卡，DB 0 MB、KV 寫入極低（每 10 查才記一次額度），直接助攻 EPN 分潤。
3. **修正七龍珠中文名覆蓋率計算 Bug**：修 [providers/catalog-core.mjs](providers/catalog-core.mjs#L678-L681)，DB 0 MB、KV 0 寫入。
4. **擴充無繁中官方版 IP 的中文搜尋別名 JSON**（`data/*-search-aliases.json`，不寫 DB）：補齊 UA、排球少年、芙莉蓮、遊戲王熱門角色中文譯名，DB 0 MB、KV 0 寫入，符合誠實原則。
5. **補齊寶可夢 `tcgdex-en-set-map.json` 缺漏 4 系列（173→177）**：來源 `tcgdex-pricing`（[data/source-registry.json](data/source-registry.json#L112) `risk-accepted`；因授權鏈不明，擴張前須使用者確認營利後是否續用）。
6. **承接已寄出書面授權之台／日賣場合作（露天、卡拍拍、決鬥城市、皇巢、SNKRDUNK）**：均已依規寄信（[docs/research/price-sources/ruten-inquiry-20261201.md](docs/research/price-sources/ruten-inquiry-20261201.md)、[tw-partner-letters-20261201.md](docs/research/price-sources/tw-partner-letters-20261201.md)）；**未獲書面核准前嚴禁抓取**。核准後宜走「即時查詢＋記憶體/Edge Cache（不寫 KV）」。
- **明文排除來源**：遊々亭（書面拒絕 ticket `12847475-2`）、樂天網頁、蝦皮、Yahoo 奇摩拍賣、晴れる屋2、カードラッシュ、SNKRDUNK 爬取、magi、卡拍拍爬取（皆條款禁爬，見 [docs/research/shop-scraping-terms-20261201.md](docs/research/shop-scraping-terms-20261201.md)）；TCGCSV 與未查證遊戲王開源中文庫（[docs/AGENT_BATON.md](docs/AGENT_BATON.md#L138-L145)）；`pokemonpricetracker` 與 `tcgapi`（`commercialUse: "no"`，營利切換即停用）。

---

# 3. 人機測試模擬（8 情境）與 4 項未核對項目裁決

## 3.1 四項未核對項目正式裁決

| 項目 | 裁決 | 核心證據（檔案:行號 ＋ 正式站實測） |
|---|---|---|
| **B2 特殊稀有度搜尋** | **成立（High）** | ① [providers/search-query.mjs](providers/search-query.mjs#L10-L11)、`L44,54` 寫死 `CODE_WORD = /^[A-Z]{2,5}$/`，將 `data/rarity-rankings.json` 中所有含符號／小寫／中日文稀有度排除；正式站 GET 實測 `SR★`、`SR★★★`、`R★`、`AP★`、`PcSR`、`SEC+`、`極P`、`DON!!` 全回 **0 筆**（`R★` 退回全文掃描耗時 9.17s），`C★`/`U★` 誤命中寶可夢而非 UA。<br>② **重大額外發現**：`AP` 雖正確解析為 `rarityOnly: true`，但 `/api/search?q=AP` 耗時 **4,818 ms 回 0 筆**，而同站 `/api/cards?game=union-arena&rarity=AP` 有 **918 筆**；吻合二庫 `secondDbTimeoutMs = 4000ms`（[providers/read-api.mjs](providers/read-api.mjs#L2016)）超時觸發靜默降級（SQL 執行計畫本身未核對）。 |
| **D3 無障礙（WCAG 2.2 AA）** | **部分成立（Medium）** | **已達標**：375/1440px 觸控目標全 ≥ 44×44px（`smallTargetCount: 0`）、缺 `alt` 0、未標記輸入 0、重複 ID 0、`prefers-reduced-motion` 與方向鍵／Escape 焦點還原正常。<br>**成立缺陷**：① `#modal`、手機 `#sideNav`、`.cs1-tour` 開啟時未對背景設 `inert`/`aria-hidden="true"`（實測 `mainInert: false`），且 `dialog-focus.js:6,31` 漏 `summary` 且焦點外洩不拉回；② 標題層級錯置（遊戲頁先 H2 後 `aria-level="1"` 且文字重複；收藏／搜尋頁從 `aria-level="1"` 跳 H3）；③ 頂／底部 `<nav>` 同名「主要導覽」、詳情開啟時雙「麵包屑」；④ 桌面 `.cs1-tour` 按 Escape 後 `look-showcase.js:181` 聚焦 `#main`，導致首下 `Tab` 略過 `.skip-link`；⑤ 詳情「原文/中文翻譯」`.text-switch` 缺 `aria-pressed`；⑥ `index.html:341` 在 `</html>` 後殘留 `<style>`。（卡圖上浮標實測渲染對比度未核對） |
| **D4 手機重疊（375/390px）** | **部分成立（Medium）** | **通過**：375×812 各主要頁面與 390×844 首頁皆無橫向捲軸（`scrollWidth === innerWidth`），卡牆 3 欄卡片內部 `cardOverlapCount: 0`。<br>**成立缺陷**：375px 連續收藏第 3 張卡時，`#brandCollectionToast`（`33,654–363,738`）與 `#syncHint`（`12,620–363,738`）發生 **`330×84 px` 100% 重疊**。根因：[catalog-layout.css](catalog-layout.css#L14-L16) 兩者共用 `right:12px; bottom:74px; z-index:30`，且 [ui-enhancements.js](ui-enhancements.js#L404-L422) `showSyncHint()` 未先關閉尚在顯示（2.6 秒）的 `#brandCollectionToast`。 |
| **E3 UA 無排程同步** | **完全成立（High）** | [data/source-registry.json](data/source-registry.json#L130) `union-arena-official` 的 `runtimeProvider: null`；`providers/official-ip-sync.mjs`、`providers/catalog-sync.mjs:383,387,411,415`、`.github/workflows/background-jobs.yml` 全無 UA；僅有手動 CLI `scripts/import-union-arena.mjs`。正式站實測 UA 仍停在 11-14 初次匯入之 **11,170 卡 / 119 系列**，`sync-status` 0 筆紀錄，**已停擺 18 天**。注意若直接全量掛排程會發 ~2,900+ 請求耗時 ~60 分鐘，須改增量同步（僅查新系列與新平行卡）。 |

## 3.2 八個真人情境、Playwright 自動化與正式站實測結果

| 情境 | 操作步驟 | 預期結果 | Playwright 自動化要點 | 正式站唯讀實測結果 |
|---|---|---|---|---|
| **S1 新手查卡價** | 首頁 `#heroQ` 搜「皮卡丘 SAR」→ 點首張 `.card-open-hit` → 檢視跨版本、價格時間軸與賣場外連 | URL 更新 `?q=` → `&card=`；顯示跨版本、NT$ 來源與警語；外連皆白名單 `https://`＋`noopener` | `page.route` 注入穩定價格 fixture；斷言 `#modal.open`、`#detail .ptl`、外連 `rel` | 通過：回 9 筆（1,001 ms），詳情載入無 console error |
| **S2 手機收藏 20 張並匯出** | 375×812 進 `/?game=pokemon` → 連點 20 張 `.favorite-toggle` → 進底欄「我的收藏」→ 匯出 JSON／CSV | 即時寫 `localStorage` 與 `aria-pressed="true"`；下載有效 JSON 與防公式注入 CSV *(註：現行為純開關無張數 UI，固定 `qty=1`)* | Mobile viewport + mock `POST /api/prices/reference`；`waitForEvent('download')` 驗 20 筆；斷言第 3 下 Toast 與 SyncHint 不重疊 | **部分失敗**：第 3 下觸發 **D4 疊合（UX-04）**；收藏頁 `scrollWidth === 375` 無溢位 |
| **S3 搜尋引擎進單卡／系列頁** | 直接開 `/`、`/?game=union-arena`、系列頁、單卡永久頁與不存在卡 ID；點 `#close` 返回列表 | SSR 輸出正確 `<title>`、`canonical`、`og:image`、JSON-LD；無效卡回 404＋`noindex`；點 `#close` 移去 `card=` | `request.get` 驗原始 HTML meta/status；`page.goto` 驗 `#modal.open` 與關閉後 URL | 通過（無效卡正確回 404）；小瑕疵：`union-arena` 標題缺空格（`UNION ARENA卡牌圖鑑`，`providers/seo.mjs:121`） |
| **S4 離線狀態** | 線上進首頁等 SW 啟動並收藏數張 → `setOffline(true)` → 重整 `/` 與直開 `/?view=collection` | `cardscope-shell-v2` 回快取外殼（不快取 `/api/*`）；「我的收藏」應立即呈現本地收藏 | 等 `navigator.serviceWorker.ready` 後離線；斷言 2 秒內渲染本地收藏卡 | **失敗（UX-03）**：[navigation-state.js](navigation-state.js#L33) 與 `L161` 等待 `C.games.length > 0` 最長 **10 秒**，斷網直開收藏頁卡死顯示 0 張與「搜尋結果」 |
| **S5 慢網路／5xx 降級** | CDP Slow 3G；mock `/api/catalog` `fallbackReason`、`/api/search` 503、`X-CardSeek-Stale` | 顯示骨架、`.notice-retry` 可重試；`retryCatalog` 退避最多 8 次；stale KV 正常降級 | `Network.emulateNetworkConditions`＋`page.route` 503＋`page.clock.install()` | 程式碼降級鏈核對完成；正式站未做 5xx/3G 實測（**未核對**） |
| **S6 鍵盤與螢幕閱讀器** | 首頁首下 `Tab` 測 `.skip-link` → 遊戲頁方向鍵切頁籤 → Enter 開詳情 → Tab 測 trap → `ArrowRight` 換卡 → `Escape` 還原焦點 | 首下 Tab 進 `.skip-link`；Modal 鎖焦且背景 `inert`；`ArrowRight` 更新 `#detailPos`；`Escape` 焦點回原卡 | 逐鍵斷言 `activeElement`、`#main` 的 `inert`、`#detailPos` 前後值 | 方向鍵換卡（`1/48 → 2/48`）與 `Escape` 還原通過；**D3 多項失敗（UX-05/06/07）** |
| **S7 雙分頁同步** | 同 Context 開 2 分頁於 `/?game=pokemon` → 分頁 1 收藏卡 1、分頁 2 收藏卡 2 | PR #83 `storage` 事件合併，兩頁皆保留 2 張且 `aria-pressed` 同步 | `context.newPage()` 雙頁交互點擊，斷言 `localStorage` 長度 2 與雙頁按鈕狀態 | **完全通過**：兩分頁即時同步為 2 張且按鈕狀態一致 |
| **S8 特殊稀有度與多語別名** | 搜 `SAR` 並點「載入更多」；搜別名與 `AP`、`SR★`、`SEC+`、`極P`、`DON!!`、`PcSR` | 稀有度正確解析、分頁接續且別名帶 `noAlias=1`、全部遊戲稀有度皆可查 | 攔截 `/api/search` 驗 `offset=48`、`noAlias=1` 與特殊稀有度清單 `total > 0` | `SAR` 分頁與 `Rare Holo`、`QCSR` 正常；**B2 多數失敗（UX-01/UX-02）** |

---

# 4. 資安檢查與測試／依賴稽核

## 4.1 `npm test`、`npm audit` 與標頭核對

- **`npm test`（`node --test` 實測）**：總計 `1283` 測試，`1098` 通過、`185` 失敗（耗時 6.08s）。經逐一歸因，185 筆失敗**全數為 Windows sandbox 封鎖本機 loopback TCP（`connect EACCES 127.0.0.1`）所致**，非程式迴歸；所有純邏輯與安全測試均通過（全量 loopback 測試在無 sandbox 限制環境依 [docs/AGENT_BATON.md](docs/AGENT_BATON.md#L11) 為 1283/1283 通過）。
- **`npm audit`**：因 sandbox 無對外網路（`ENOTFOUND registry.npmjs.org`），**線上 CVE advisory 屬未核對**。靜態盤點 `package.json`：**Production `dependencies` 為 0 個**（執行期零第三方套件），僅有 1 個 `devDependencies`（`wrangler@4.166.0`，含 133 個遞移開發套件），且 `.github/dependabot.yml` 已啟用。
- **正式站即時 HTTP 回應標頭**：sandbox 內 `curl` 無對外網路，**線上即時回應標頭未核對**；原始碼靜態核對結果見下方 SEC-05。
- **密鑰外洩與 CI/CD 盤點（Info / SEC-12）**：全倉（排除 `.env*`/`.git/`）掃描 **0 筆真實密鑰外洩**（61 筆命中皆為 `test/*.test.mjs` 假值）；`wrangler.toml` 僅含公開設定；3 支 GitHub Actions workflow 全鎖定 commit SHA、`permissions: contents: read`、無 shell `${{ }}` 注入。

## 4.2 資安發現清單（依嚴重度排序，Critical：0 項）

| 編號 | 嚴重度 | 標題與風險原理 | 檔案:行號 | 本機／靜態可重現方式 | 修補建議 |
|---|---|---|---|---|---|
| **SEC-01** | **High** | **`/api/shop-listings` 與 `/api/graded-prices` 可耗盡每日 1,000 次 KV 寫入額度（DoS）**<br>① `lookupShopListings` 未驗證卡片存在 DB，任何合法格式卡號 miss 後只要狀態為 `ok`/`empty` 即呼叫 `writeKvRaw`，且 `KV_KEYS.shopQuota` 定義未用、`SHOP_DAILY_LIMIT=2000` 存於單 Isolate 記憶體且超 KV 上限。<br>② `lookupGradedPrices` 每次 miss 觸發 2 次 KV 寫入（配額＋結果含 `no-match`），多 Isolate 並發成倍放大。<br>③ 單一 IP 依 15 req/min 限流約 67 分鐘即可打爆整帳號 1,000 次/日 KV 額度，連帶阻斷每日 `kv-snapshots` 與 `lastgood` 備援。 | [providers/read-api.mjs](providers/read-api.mjs#L2580-L2624)、[L2731-L2795](providers/read-api.mjs#L2731-L2795)、`providers/kv-snapshots.mjs:73`、`providers/shop-listings.mjs:9,14,67-94` | 單元測試以 mock KV 記錄 `put` 次數，重複送出不存在之合法格式卡號，觀察每次 miss 皆觸發 1 次（shop）或 2 次（graded）`KV.put` | 改用 Cloudflare **Edge Cache API (`caches.default`)** 取代 KV 存單卡快取；不將 `empty`/`no-match` 寫入 KV；配額同步比照 `lookupEbayListings`（L2701）節流 |
| **SEC-02** | **Medium** | **Worker 限流僅限單 Isolate 記憶體；缺 `cf-connecting-ip` 略過限流；`/api/admin/*` 無邊緣限流**<br>多 PoP／Isolate 各自歸零；`:679` / `:764` `if (cfIp && !isAdmin)` 缺標頭時略過限流；`:286` `/api/admin/*` 直接轉發無邊緣限流。 | [worker/index.mjs](worker/index.mjs#L676-L702)、`L286,401-429,763-769` | 本機建立 2 個 `createWorkerHandler()` 實例，或送出不含 `cf-connecting-ip` 之 Request 呼叫 `/api/cards` 觀察 429 不觸發 | Cloudflare Dashboard 設定邊緣 **WAF Rate Limiting Rules** 保護 `/api/auth/*`、`/api/sync/*`、外部報價與 `/api/admin/*`；統一缺失 IP fallback |
| **SEC-03** | **Medium** | **前端 OAuth `state` 驗證存在空值繞過；Token 與同步碼明文存 `localStorage`**<br>`:1483` `if(state && state !== savedState)` 當 `savedState` 存在但回呼刻意省去 `state` 時條件為 falsy，繞過比對並進無 `provider` 分支（有 PKCE `verifier` 減緩 Login CSRF，但違反嚴格綁定原則）；Token／同步碼存 `localStorage` 遇同源 XSS 或惡意擴充即全失。 | [ui-enhancements.js](ui-enhancements.js#L1480-L1490)、`L1333,1345,1359` | 設定 `sessionStorage[OAUTH_STATE_KEY]` 後以 `?view=collection&code=12345678`（無 `state`）呼叫回呼處理，程式未攔截即呼叫 `/api/auth/exchange` | 改為 `if ((savedState && state !== savedState) || (!savedState && state))` 嚴格比對並顯式存 flow 類型；長期評估將 refresh token 移至 `HttpOnly` Cookie |
| **SEC-04** | **Medium** | **`authCache` 單 Isolate 記憶體快取造成登出撤銷最長延遲 120–300 秒**<br>`/api/auth/logout` 僅清單一 Isolate 快取，其他已快取該 Bearer token 的 Isolate 在 TTL 內仍接受 `/api/sync/*` 讀寫刪。 | `providers/auth-sync.mjs:140-197, 233-242` | 本機建 2 個 `createAuthSyncController` 共用 mock Supabase，A 驗證後由 B 登出，A 於 TTL 內仍回 200 | 縮短預設 `AUTH_CACHE_MS`（如 30–60s），並令 `/api/sync/delete` 略過快取直連 Supabase 驗證 |
| **SEC-05** | **Medium** | **Worker OAuth callback 遺漏安全標頭；CSP `img-src` 過寬與 HSTS 偏短**<br>Worker `:662-664` 回 302 未呼叫 `applyHeaders()`（缺 HSTS/CSP/XFO/XCTO/COOP，與 `server.mjs` 不一致）；CSP `img-src` 含通配 `https://*.supabase.co`、`style-src` 含 `'unsafe-inline'`、HSTS 僅 180 天且缺 `includeSubDomains`。 | [worker/index.mjs](worker/index.mjs#L662-L664)、`providers/http-security.mjs:11,24,52`、`worker/public/_headers:5,8` | 本機呼叫 Worker `fetch('/api/auth/google/callback')` 檢視回應標頭 | Callback 套用 `applyHeaders`（保留 `no-store`＋`no-referrer`）；將 `*.supabase.co` 收斂為專案精確主機名；確認子網域後升級 HSTS |
| **SEC-06** | **Low** | **`/api/images/onepiece` 保留 `target.search`，可致快取穿透與上游放大**<br>已嚴格白名單 3 主機＋禁 3xx＋擋 SVG＋5 MB 上限（防 SSRF 良好），但 `:138` 僅清 `hash` 未清 `search`，任意 `?cb=1,2...` 穿透 Edge Cache 重打 Bandai。 | `providers/catalog-core.mjs:128-143`、`providers/read-api.mjs:3108-3150` | 本機呼叫 `onePieceImageTarget('https://asia-tw.onepiece-cardgame.com/images/cardlist/card/OP01-001.png?cb=123')` 回傳仍帶 `?cb=123` | 確認官方圖不依賴 query 後加 `target.search = ''` |
| **SEC-07** | **Low** | **部分 PostgREST `in.(...)` 僅清 `"` 未清 `\` 且 `validCardId` 未擋反斜線／逗號／括號**<br>`read-api.mjs:993,1511,1847,1887,1894,2451` 僅 `.replaceAll('"', '')`（對比 `:1764,2053` 有 `.replace(/["\\]/g, '')`）；目前多由 DB 結果傳入難直接利用，屬防禦深度缺口。 | `providers/catalog-core.mjs:88,530`、[providers/read-api.mjs](providers/read-api.mjs#L1887-L1894) | 靜態對照 `read-api.mjs:993,1887` 與 `:2053` | 抽出共用 `postgrestInList()` 統一移除 `["\\]`，並收斂 `validCardId` 字元白名單 |
| **SEC-08** | **Low** | **`/api/sync/delete` 缺 `revision` 樂觀鎖；同步碼後端接受低熵自訂字串且採無鹽 SHA-256** | `providers/auth-sync.mjs:392-402`、`collection-store.js:186-198` | 靜態檢視 `auth-sync.mjs:392-402` | 後端拒收低字元多樣性同步碼（如相異字元 < 8）；評估 `delete` 樂觀鎖或文件明註 |
| **SEC-09** | **Low** | **`server.mjs` 靜態檔檢查與重導向實作弱於 Worker（防禦深度）** | `server.mjs:1271,1416` | 靜態對比 `server.mjs:1416` 與 `worker/index.mjs:823` | 改用共用 `isPublicStaticPath()` 與 `file.startsWith(root + sep)`，重導向先經 `new URL()` |
| **SEC-10** | **Low** | **`server.mjs` 管理端點 502 回傳原始 `e.message`；`scrape/yuyutei` URL 採 `startsWith`** | `server.mjs:1280,1287,1288,1401` | 靜態檢視 `server.mjs:1280-1401` | 管理 502 改走 `failJson()`；URL 驗證改用 `new URL()` 核對 host |
| **SEC-11** | **Low** | **Yahoo／樂天歸屬連結缺 `target="_blank" rel="noopener noreferrer"`** | `price-timeline.js:385` | 靜態檢視 `price-timeline.js:385` | 補上 `target="_blank" rel="noopener noreferrer"` |

> **已核對達標防禦**：4 組 CSP inline script SHA-256 hash 與 `index.html`/`_headers` 100% 吻合；`providers/seo.mjs` 完整防 HTML/JSON-LD `</script>` 注入；全站前端動態文字與外連均經逃脫與 `https://` 白名單驗證；Supabase `anon`/`authenticated` 表權限全數撤銷且 `collection_sync` 開啟 RLS 僅給 `service_role`；Google 與同步碼雜湊命名空間隔離（無跨模式 IDOR）；管理密鑰常數時間比對。

---

# 5. 分批計畫（4 批，優先序：資安高嚴重度 ＞ 遺失／阻塞資料 Bug ＞ 資料完整度 ＞ 對標功能）

> 原則：每一批內各工作包**修改檔案完全不重疊**，可獨立開分支並行實作；共用檔（`index.html`、`ui-enhancements.js`、`worker/index.mjs`、`providers/read-api.mjs`、`price-timeline.js`、`data/source-registry.json`）在同批中僅歸屬單一工作包。

## 第 1 批（P0）：資安加固（KV DoS 防護、Auth/標頭補齊）＋ 離線收藏阻塞修復
- **目標**：消除可打爆每日 1,000 次 KV 寫入的高風險 DoS（SEC-01）、補齊 Worker 標頭與輸入防禦（SEC-02/05/06/07/09/10）、修復前端 OAuth `state` 繞過（SEC-03）與登出撤銷延遲（SEC-04），並修復離線直開「我的收藏」卡死 10 秒（UX-03）。
- **要改的檔案（同批 3 包，檔案零重疊）**：
  - **包 1A（後端 KV DoS、標頭與代理防禦）**：`providers/read-api.mjs`、`providers/shop-listings.mjs`、`providers/kv-snapshots.mjs`、`providers/http-security.mjs`、`providers/catalog-core.mjs`、`worker/index.mjs`、`worker/public/_headers`、`server.mjs`、`test/worker-api-parity.test.mjs`、`test/shop-listings.test.mjs`。
  - **包 1B（認證與同步防禦）**：`providers/auth-sync.mjs`、`collection-store.js`、`test/auth-sync.test.mjs`。
  - **包 1C（前端 OAuth `state`、離線收藏不卡 10 秒、外連屬性）**：`ui-enhancements.js`、`navigation-state.js`、`price-timeline.js`、`test/navigation-state.test.mjs`（或既有前端單元測試）。
- **測試方式**：`npm test` 全部通過（確認 1283+ 測試於可開 loopback 環境全綠）；新增單元測試驗證 mock KV `put` 次數為 0（`shop-listings`/`graded-prices` 改走 Edge Cache 或不寫 `empty`/`no-match`）、OAuth callback 含完整安全標頭、空 `state` 遭攔截、`onePieceImageTarget` 清除 query、以及離線狀態 `/?view=collection` < 1 秒渲染本地收藏。
- **要不要使用者決定**：程式碼改動**不需要**（不改畫面、不花錢、不改條款）；但 **SEC-02 Cloudflare Dashboard WAF Rate Limiting 規則** 與 **HSTS `includeSubDomains` 子網域檢核** 需使用者操作／確認。
- **預估大小**：**中**（3 個 PR，約 2–3 工作天）。

## 第 2 批（P1）：資料完整度補齊（E3 UA 排程、B2 特殊稀有度搜尋、eBay 符號解鎖、統計修正）
- **目標**：恢復停擺 18 天的 UNION ARENA 增量排程同步（E3）；修復 B2 全數特殊稀有度搜尋與 `AP` 逾時回 0 筆（UX-01/UX-02）；解鎖黑白雙翼 ~60% 美版卡與遊戲王特殊符號卡的 eBay 掛牌（助 EPN 分潤）；修正七龍珠覆蓋率統計少算 721 張與 UA SEO 標題空格。
- **要改的檔案（同批 4 包，檔案零重疊）**：
  - **包 2A（E3 UNION ARENA 增量同步）**：`providers/union-arena-sync.mjs`（新增）、`providers/catalog-sync.mjs`、`data/source-registry.json`、`test/union-arena-sync.test.mjs`（新增）。
  - **包 2B（B2 特殊稀有度與 `AP` 逾時根治）**：`providers/search-query.mjs`、`providers/read-api.mjs`、`supabase/ip2/`（若經 `EXPLAIN ANALYZE` 確認需新增式索引／RPC 最佳化）、`test/search-query.test.mjs`。
  - **包 2C（eBay 英文名雙引號等符號清理）**：`providers/ebay-listings.mjs`、`price-timeline.js`、`test/ebay-listings.test.mjs`。
  - **包 2D（七龍珠覆蓋率修正、SEO 標題空格、中文搜尋別名擴充）**：`providers/catalog-core.mjs`、`providers/seo.mjs`、`data/unionarena-search-aliases.json`、`data/haikyuu-search-aliases.json`、`data/yugioh-zh-aliases.json`、`test/catalog-coverage.test.mjs`。
- **測試方式**：`npm test` 單元測試（含增量跳過既有平行卡、特殊稀有度解析覆蓋 7 款遊戲、含雙引號美版芙莉蓮通過 `ebayQueryString`、七龍珠同名計入中文名）；包 2A 先 dry-run 驗證請求數與二庫目標；上線後對正式站實測 `/api/search?q=AP`、`SR★`、`SEC+`、`極P`、`DON!!`、`PcSR` 與美版芙莉蓮 eBay 掛牌，並觀察下次 `catalog-sync` 與 `kv-snapshots` 紀錄。
- **要不要使用者決定**：包 2A／2C／2D 與 2B 程式碼部分**不需要**；若包 2B 需對二庫套用新 SQL migration、或額外擴大 `tcgdex-en-set-map.json`（授權鏈不明之 `tcgdex-pricing`）、或啟用新合作方（露天／卡拍拍回信後），則**需要使用者決定**。
- **預估大小**：**中**（4 個 PR，約 3–4 工作天）。

## 第 3 批（P2）：D4 手機重疊修正、D3 無障礙達標與 S1–S8 Playwright 自動化護欄
- **目標**：修正 375px 連按收藏時 Toast 與 SyncHint 100% 疊合（UX-04）、補齊 WCAG 2.2 AA 全部確認缺口（背景 `inert`、focus trap 補 `summary` 與焦點拉回、標題層級 H1→H2→H3、重複 Landmark 名稱、`.text-switch` `aria-pressed`、`.skip-link` 首下 Tab、`index.html:341` 殘留 `<style>`，UX-05/06/07/08），並將 S1–S8 人機測試自動化防止回歸。
- **要改的檔案（同批 3 包，檔案零重疊）**：
  - **包 3A（焦點鎖定、導覽焦點與 HTML 結構修正）**：`dialog-focus.js`、`look-showcase.js`、`index.html`。
  - **包 3B（手機防重疊、標題層級與 ARIA 狀態修正）**：`ui-enhancements.js`、`catalog-layout.css`、`look-v2.css`。
  - **包 3C（S1–S8 Playwright E2E 自動化套件）**：`test/e2e/user-journeys.spec.mjs`（新增）、`package.json`。
- **測試方式**：`npm test`＋新增之 Playwright S1–S8 測試（涵蓋 1440×900 與 375×812、離線、5xx/Slow 3G mock、雙分頁 `storage`、鍵盤與 boundingBox 碰撞斷言）；上線前產出 **1440／375 截圖** 確認視覺零破壞。
- **要不要使用者決定**：**需要**（涉及畫面、DOM 結構與互動微調，依硬限制須先讓使用者檢視 1440／375 截圖才上線）。
- **預估大小**：**中小**（3 個 PR，約 2–3 工作天）。

## 第 4 批（P3）：高差異化對標功能（清單升級、社群導流、查價與遷移效率）
- **目標**：在不違反零付費、零廣告追蹤與免費 DB/KV 額度前提下，補齊玩家最有感且能自然帶來搜尋／社群流量的對標功能：獨立願望單／可換清單、系列批次勾選與完整缺卡檢視、PTT／LINE 一鍵文字清單匯出、寶可夢既有參考價排序篩選、eBay 鑑定卡已成交外連、鑑定等級／購入成本／本機總值曲線／進站目標價比對、外部 App CSV 映射匯入與面交對價計算機（以及可選的純前端卡號 OCR 試行）。
- **要改的檔案（拆 2 個子波、同批檔案零重疊）**：
  - **包 4A（收藏資料層與跨平台 CSV 匯入引擎）**：`collection-store.js`、`data/csv-import-mappings.json`（新增）、`test/collection-store.test.mjs`。
  - **包 4B（價格外連深化與健康頁「價格完整度」指標）**：`price-timeline.js`、`providers/read-api.mjs`（`/api/catalog/health` 補 7 款遊戲三層價格／購買連結比例，對齊 [docs/NEXT_PLAN_20261201.md](docs/NEXT_PLAN_20261201.md#L41)）、`test/price-timeline.test.mjs`。
  - **包 4C（前端介面與社群分享／批次勾選／價格排序／面交計算機）**：`ui-enhancements.js`、`index.html`、`look-v2.css`、`theme-binder.css`（待 4A/4B 介面合約定案後整合，可再拆成「清單＋分享＋排序」與「損益＋面交＋OCR」兩個小 PR）。
- **測試方式**：`npm test`（含舊版同步 JSON 向下相容遷移、外部 CSV 精確／模糊／拒絕 fixture、同來源才相加之估值／面交純函式測試）＋ Playwright 1440／375 手機批次操作與匯出驗證＋主庫／KV 零新增寫入確認。
- **要不要使用者決定**：**需要**（所有新畫面皆須先確認優先序與 1440／375 截圖；若開放「張數／同卡多品況分筆」需使用者拍板是否調整 2026-11-27 不計張數決策；純前端 OCR 若引入第三方前端模型檔需確認授權與資源大小）。
- **預估大小**：**大**（建議分 2 個小迭代、4–6 個 PR，約 1–2 週）。
