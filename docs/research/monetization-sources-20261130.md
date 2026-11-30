# 營利來源查證（2026-11-30，Claude）

對應營利計畫第 1 步：在接比價聚合與聯盟連結前，先查各來源的條款。
草稿由 agy `gemini-4-hydrogen-medium` 整理，Claude 再自己開原文核對。下面每條都標明「已核對」或「未核對」：
- 已核對：Claude 自己開過原文頁面。
- 未核對：只有 agy 引用的搜尋摘要。這類不能當作依據，要等能開原文時再確認。

## 結論一覽
| 來源 | 用途 | 結論 | 狀態 |
|---|---|---|---|
| 樂天 Web Service | 日本網購價格＋聯盟 | 規約頁整站 503，無法判斷 | 未核對（11-30 用 Brave 實測也是 503，改天重試） |
| Yahoo!ショッピング API | 日本網購價格＋聯盟 | 可用；必須標 credit；每秒 1 次；商用另有說明頁未讀 | 部分已核對 |
| eBay Browse API | 海外現售價 | 可即時顯示，**不能存成自家價格歷史** | 未核對（條款頁 403） |
| 蝦皮、momo 分潤 | 台灣購買連結 | 有分潤計畫，沒有公開價格 API | 未核對 |
| PChome、Yahoo 台灣 | 台灣購買連結 | 經 Affiliates.One，可能有 Product API，要申請 | 未核對（403） |
| 卡拍拍 | 台灣卡價 | 沒有公開 API 或合作計畫；只能寄合作信 | 未核對（純前端頁，讀不到條款） |
| Konami 官方卡片資料庫 | 遊戲王卡圖、卡名 | 只限個人非商業；禁止有系統地下載建庫；目前沒有現役繁中 OCG | 未核對 |
| YGOPRODeck | 遊戲王卡圖、資料 | **必須自己下載轉存，不能持續外連**；每秒 20 次 | 已核對 |

## Yahoo!ショッピング（已核對的部分）
- Credit 必須標示。`https://developer.yahoo.co.jp/attribution/` 規定格式為 `<a href="https://developer.yahoo.co.jp/sitemap/">Webサービス by Yahoo! JAPAN</a>`，HTML 和 CSS 都不能改。
- 頻率限制：`https://developer.yahoo.co.jp/webapi/shopping/v3/itemsearch.html` 載明 1 クエリー/秒，超過會被暫時擋下（HTTP 429）。
- API 有 ValueCommerce 聯盟參數 `affiliate_type=vc`、`affiliate_id`。
- 未讀到的部分：
  - 商用說明頁 `https://support.yahoo-net.jp/PccDeveloper/s/article/H000011080` 需要 JS 才能顯示。
  - LINEヤフー共通利用規約禁止超出預定用途的複製與保存（agy 引用 8.3）。
- 影響：每天記錄最低價、做成價格走勢之前，要先問 Yahoo 客服能否保存。上線前讀完商用說明頁。

## YGOPRODeck（已核對）
- 來源：`https://ygoprodeck.com/api-guide/`。
- 卡圖不能持續外連，要自己下載後轉存，否則封 IP。
- API 資料要求存在本地，減少呼叫次數。
- 每秒 20 次，超過封鎖 1 小時。
- 卡圖與卡片文字的著作權屬於 4K Media／Konami，YGOPRODeck 並沒有授權商用。
- **對計畫的修正：** 原計畫第 3 步是「遊戲王改外連、刪 Storage 轉存」，這和 YGOPRODeck 的要求衝突。改為**保留現在的轉存**，並把卡圖的權利風險記在下架流程裡：收到權利人要求就下架。

## eBay（未核對，條款頁 403）
- agy 引用的 API License Agreement 有兩點：
  - 不得儲存或複製 eBay Content，授權用途除外。
  - 顯示的刊登資訊不得比 eBay 網站上的舊超過 6 小時；其他內容不得舊超過 24 小時。
- 如果屬實，影響如下：
  - eBay 只能即時顯示加聯盟連結；
  - 不能拿來累積自家價格走勢；
  - 現有的 eBay 刊登快取時間要檢查是否在 6 小時以內。

## Konami（未核對）
- agy 引用 `https://legal.konami.com/games/neuron/terms/tou/en/`：
  - 只授權個人、非商業使用；
  - 禁止「有系統地下載並儲存素材來建立資料庫」。
- 繁中：資料庫 `request_locale=zh_tw` 會退回英文版，OCG 語系只有日、韓、亞洲英文、簡中。
- 影響：
  - 遊戲王沒有官方繁中卡名可以對應。卡名完整度以官方日文、英文名計算，繁中只用現有的別名（`scripts/apply-yugioh-zh-aliases.mjs`）。
  - 不從 Konami 資料庫取圖。

## 台灣通路（未核對）
- 蝦皮聯盟（affiliate.shopee.tw）、momo 點點賺：有推廣連結，沒有給推廣者的商品或價格 API。
- PChome、Yahoo 購物：經 Affiliates.One，對方宣稱有 Product API，需要申請審核。
- 露天、Yahoo 拍賣：只有賣家 API，沒有聯盟計畫。
- 卡拍拍（Kapaipai Inc.）：沒有公開 API 或合作計畫。照原計畫寄合作信，不抓取。

## 卡名補齊的實測量（主庫，2026-11-30）
計算時把 null 當成「沒有中文名」處理：`coalesce(name_zh = name_ja, false)`。

| 遊戲 | 沒有中文名 | 可從同卡其他版本補 | 補完仍缺 |
|---|---|---|---|
| 航海王 | 350 | 348（canonical 343、英文同名 5） | 2 |
| 七龍珠 FW | 83 | 65 | 18 |
| 寶可夢 | 6,825 | 245（日文同名 216、英文同名 29） | 6,580 |

- 七龍珠另有 721 張的 `name_zh = name_ja`，其實是合法中文（例：孫悟空）。覆蓋率指標把它們算成缺，修正後實際約 98%。
- 寶可夢剩下的 6,580 張多是美版、舊版的組合名，例如「Mega Lucario ex」「Hisuian Sneasler V」「Misty's Goldeen」，以及訓練家卡。要拆成「前綴＋物種名＋後綴」再對應中文，屬於下一步的工作。

## 待辦
- 樂天規約頁恢復後重讀：商用、聯盟、credit 文字、頻率、能否保存價格。
- 讀 Yahoo 商用說明頁；問 Yahoo 能否保存每日最低價。
- 有人工瀏覽器時重開 eBay API License Agreement 原文，核對上面兩條。
- 使用者要自己註冊：樂天 Developers 應用 ID、Yahoo デベロッパー Client ID、ValueCommerce／樂天聯盟帳號。Claude 不代為建立帳號。
