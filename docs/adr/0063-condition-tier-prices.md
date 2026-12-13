---
status: accepted
---

# ADR 0063：品相分格價格（裸卡 A≈／B≈、PSA10、BGS10）的設計與 eBay 條款限制

**狀態：已採用並實作上線（2026-12-09；狀態標頭於 2026-12-14 補齊）。依據：站長 2026-12-09 選定的三個方向，與 agy（gemini-4-hydrogen-high）的兩輪討論；eBay API License Agreement 原文已於同日讀到並逐條核對。**

## 背景

站長要在卡片頁看到「每個品相一個價格」：裸卡 A、裸卡 B、PSA10、BGS10。條件是合法、不付費、不違反任何規約、不繞過防護。目前的狀況：

- 市價只有 Cardmarket／TCGplayer（經 TCGdex），不分品相（ADR 0036／0038／0054）。
- eBay 掛單（ADR 0058）刻意排除鑑定卡，只列裸卡。
- 鑑定卡成交價只有 PokemonPriceTracker，免費方案限非商業，營利就得關（ADR 0058）；正式站目前也沒設定金鑰。
- 日本店家的「状態A／B」沒有任何免費、合法的來源。SNKRDUNK 規約禁止爬蟲，遊々亭已拒絕授權，カードラッシュ、晴れる屋2、magi 都沒有公開 API。
- 有 PSA10 成交價又能商用的服務（PriceCharting、JustTCG 等）都要付費。

站長 2026-12-09 的選擇：

1. 每個品相一格參考價，註明來源與日期，點了跳到該市場。
2. 拿不到成交價時，可以用現售掛單價，但要標明。
3. 日本 A/B 卡在拿到店家授權前，用 eBay 品相近似並標明。

## eBay API License Agreement 原文核對（2026-12-09）

條款原文：https://developer.ebay.com/join/api-license-agreement （2026-12-09 讀取）。

| 條文 | 內容 | 對本設計的影響 |
|---|---|---|
| Public Display | 公開的 eBay 內容可以在本站顯示，「to promote eBay and enable Your Users to search and browse listings」 | 原樣列出掛單：可以 |
| Age of Displayed eBay Content | 顯示的掛單資訊不可比 eBay 網站舊超過 6 小時 | 1 小時快取：符合 |
| Prohibited Use and Derivation（第 69～73 項） | 未經書面同意，不得讓人推導出任何 eBay 分類的平均成交價等統計 | 不可以算平均或中位數 |
| Restricted Activities（第 119 項） | 不得用 eBay 內容（單獨或結合第三方資訊）「suggest or model prices for items listed on eBay Site」 | **不可以從 eBay 掛單算出「PSA10 參考價」** |
| Restricted APIs（第 105 項） | 拿 eBay 資料做定價工具，需事先書面同意 | 同上 |
| Restricted Activities（第 121 項） | 除條款允許的用途外，不得儲存或修改 eBay 內容 | 不入庫、不做歷史（ADR 0058 已如此） |
| Restricted Activities（第 117、118 項） | 不得用來和 eBay 競爭，也不得比較 eBay 與第三方服務的成效（銷量、速度等） | 只列價格不比成效；CardSeek 不是交易平台 |

結論：從 eBay 掛單**計算**出一個數字（中位數、平均、修剪後的參考價）會違反第 119 項與第 69～73 項。agy 提議的「含運中位數」因此不採用。

## 決定

### 一、品相格（卡片頁價格區）

| 格子 | 來源 | 格內顯示 |
|---|---|---|
| 市價（不分品相） | 現有 Cardmarket／TCGplayer（TCGdex），每日快照 | 照舊 |
| 裸卡 A≈ | eBay 未鑑定（conditionId 4000），品相 Near Mint or Better | eBay 最低價掛單 |
| 裸卡 B≈ | eBay 未鑑定，品相 Lightly Played (Excellent) | 同上 |
| PSA10 | eBay 鑑定（conditionId 2750），Grader=PSA、Grade=10 | 同上 |
| BGS10 | eBay 鑑定，Grader=BGS、Grade=10；金標與黑標（Black Label）分開，黑標另標 | 同上 |
| 日本店 A／B | 空格，寫「授權後提供」 | 拿到授權才顯示 |

- **格內的數字是「一筆真實掛單」，不是算出來的值**：請 eBay 依價格排序（Browse API 的 `sort=price`，這是 eBay 自己的排序，不是本站重排），取該品相的第一筆，顯示它的價格（含運費另列）、掛單筆數、查詢時間，點擊連到那筆掛單本身。展開可以看前 3～5 筆，順序維持 eBay 的排序。
- **標示**：每格固定寫「eBay 掛單價，不是成交價」；A≈／B≈ 另寫「eBay 品相，不是日本店家的状態A／B」。
- **筆數不足**：沒有掛單就寫「目前沒有掛單」，不顯示數字。
- **離譜低價**：因為不能算統計值，前端也不另外過濾數字；靠查詢條件擋掉（見第二點），以及標明「單筆掛單、可能有誤」。agy 指出最低價容易被低價配高運費、卡套混賣、假卡拉低，這是事實，所以運費一定和價格並列，不只顯示單價。

### 二、查詢與對卡

- **一張卡查 3 次**（鑑定一次、A≈一次、B≈一次），詳見下方「實測結果」。原本想一次查完，實測發現 Card Condition 不在搜尋結果裡，做不到。
- **版本隔離**：現在用英文名加卡號搜 EBAY_US，日版、英版、首刷、復刻可能混在一起。要加：標題排除 proxy、lot、custom、damaged 等字樣；日版卡標題要有 Japanese 或日版卡號，英版卡要排除 Japanese。
- 沿用 ADR 0058：標題要含卡號、網址白名單、外部字串跳脫、不入庫、記憶體快取 1 小時。

### 三、日本店家 A／B

- 唯一合法的路是店家授權。授權信寄給カードラッシュ、晴れる屋2、magi（日文，從 cardseektcg@gmail.com 寄，寄出前給站長確認）。遊々亭已拒絕，不再寄。
- 拿到授權後另成一個來源、另一格，和 eBay 近似值分開標示，不合併。
- 楽天市場有些卡店會在標題寫「状態A」，如果站長能申請到楽天帳號（ADR 0060），可以另外評估。

### 四、不做的事

- 不從 eBay 掛單算任何統計值（第 119 項）。如果將來要中位數，必須先取得 eBay 書面同意。
- 不付費購買鑑定卡成交資料。
- PSA 官方 API 只有族群數（population）沒有價格，又很難對到我們的卡號，先不接。
- eBay Marketplace Insights（成交價）屬受限 API，不開放申請（ADR 0058），不做。

## 後果

- 站長要的「每品相一格」做得到，但每格的數字是「最便宜的一筆真實掛單」，不是行情中位數。這個數字比中位數容易偏低，所以標示要清楚，運費一定並列。
- 想要真正的行情數字，只有兩條合法的路：eBay 書面同意，或日本店家授權。

## 實測結果（2026-12-09，正式金鑰、`wrangler dev --remote` 暫時預覽，未部署）

測了 Charizard ex 199/165（英版）與 Ralts 083/078（日版 AR），EBAY_US、分類 183454、固定價、`sort=price`。

- **篩選欄位都有**：分類 183454 的 aspect 有 `Graded`、`Grade`、`Professional Grader`（值如 `Professional Sports Authenticator (PSA)`、`Beckett Grading Services (BGS)`）、`Card Condition`（`Near Mint or Better`、`Lightly Played (Excellent)` 等）、`Language`。`aspect_filter=categoryId:183454,Professional Grader:{…},Grade:{10}` 可用。
- **`sort=price` 依「價格加運費」排序**，是 eBay 自己的排序。
- **搜尋結果結構**：`conditionId` 2750（Graded）／4000（Ungraded）有回；Card Condition 不在搜尋結果的單筆資料裡，只能靠 aspect_filter 分，所以**一次查詢分不完四格**。
- **賣家填的欄位不可全信**：PSA10 篩選的第一筆標題寫「PSA 8」。標題一定要再核對「PSA 10」／「BGS 10」。
- **搜尋是模糊比對**：查 Ralts 083/078 會混進 021/M-P 等其他卡號，必須沿用 ADR 0058 的「標題含卡號」過濾（只刪不重排）。
- **裸卡最便宜的幾筆多半是垃圾**：信用卡貼紙、金屬卡、卡夾展示盒、「Art Insert…No Card」、Custom，連 Near Mint 篩選後也一樣。要加標題黑名單（skin、sticker、metal、case、display、insert、no card、custom、proxy、sleeve 等），濾完才取第一筆。LP 篩選濾掉垃圾後，第一筆是 $265（合理）。
- **BGS10 很少**：熱門的 Charizard 也只有 1 筆（$8,459.75），多數卡這格會是「目前沒有掛單」。
- **日版**：日版卡的標題通常有 Japanese，用卡號（083/078）加 Japanese 判斷即可；PSA10 Ralts AR 第一筆 $42＋運費 $6。

### 依實測修正的查詢方式

每張卡開啟時查 3 次（原設計的「一次查完」做不到）：

1. 鑑定：conditionIds 2750，`limit=200`，回來後用標題分出 PSA 10、BGS 10（BGS 再分 Black Label）。
2. 裸卡 A≈：conditionIds 4000，aspect `Card Condition:{Near Mint or Better}`。
3. 裸卡 B≈：conditionIds 4000，aspect `Card Condition:{Lightly Played (Excellent)}`。

三次都 `sort=price`，依序過濾（卡號、版本／語言、垃圾黑名單、鑑定分數核對）後取第一筆，不重排。每日上限要從「1,000 次查詢」改成以卡為單位計算（約 330 張卡／天），或在官方 5,000 次／天的範圍內調高；快取仍 1 小時（條款上限 6 小時）。

本文件不是法律意見。

## 實作（2026-12-09，同分支）

- `/api/ebay-listings?...&tiers=1`：每張卡查 3 次（鑑定 PSA/BGS 10 分、裸卡 Near Mint or Better、裸卡 Lightly Played），每日額度一次扣 3。`providers/ebay-listings.mjs` 的 `ebayTierQueries`／`pickTier`：只刪不重排，每格取前 5 筆，第一筆就是顯示價。
- 標題過濾：垃圾字（貼紙、金屬卡、活頁、鑰匙圈、破殼…）、多家鑑定字樣、分數不全是 10、卡名第一個字（整字）、卡名沒有的 VMAX／VSTAR／GX 後綴、其他語言版本。
- 只有日版卡號的卡（沒有美版、歐版卡號）前端加 `&jp=1`，後端改成只收日文版掛單；其他卡排除日文版。
- 三次查詢各自成敗：一次失敗那幾格回 `null`，畫面寫「暫時讀不到。」，整筆不進記憶體快取也不進邊緣快取；三次都失敗才回錯誤。
- 回應帶 `fetchedAt`，附註顯示查詢時間。價格用中性文字色（全站紅漲綠跌，品牌紅會被看成上漲）。
- Node 本機伺服器（`server.mjs`）沒有接 tiers，只有 Worker 有；前端在 Node 下會收到舊格式，顯示為沒有品相格。
- 審核：agy（gemini-4-hydrogen-high）唯讀審核 7 點。採納：部分失敗、日版卡號被語言規則清空、EX 誤判、Mew 誤配 Mewtwo、sleeve／gold card 誤殺、Pristine＋Black Label 同時出現、查詢時間。未採納：PSA 與 BGS 共用一次查詢（同一次已先篩 10 分，200 筆內實測未擠掉 BGS；要分開得多扣 1 次額度）、Node 端（正式站只跑 Worker）、BGS 金標與黑標分開（已用「黑標」標籤標示）。
- 已知限制：最便宜一筆偶爾仍是可疑低價（例 Ralts NM US$1）；不用其他來源價格去篩，避免被視為用 eBay 內容推算價格。
