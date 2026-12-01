# 官方沒有卡圖的卡：其他網站怎麼做（2026-12-01，Claude＋agy）

缺圖樣本：寶可夢日版初代 PMCG1–6／ADV1 512 張、SM 金卡 13 張（例：パルキアGX SM5p 057/050）、台版 SV-P 4 張；遊戲王 BETB／IMPH 28 張。
Claude 查日台網站與補查英文站（Brave 實際開頁）；agy（gemini-4-hydrogen-medium）查英文站，5 站回 403，由 Claude 補查。

| 網站 | 金卡 057/050 | 日版初代 | 圖的種類／存放 | 查證 |
|---|---|---|---|---|
| カードラッシュ | 有 | 有（含 PSA 鑑定卡） | 店家實拍，自家網域 | Claude |
| SNKRDUNK | 有 | 有，編號寫 `PMCG1-1` | 一張自家去背代表圖＋賣家實拍，`cdn.snkrdunk.com` | Claude |
| PriceCharting | 有 | 有，日版初代用圖鑑編號（Charizard #6） | 自家存圖，`storage.googleapis.com/images.pricecharting.com` | Claude |
| TCGplayer | 有 | 有，日版初代無編號，以「Expansion Pack ＋名稱」識別 | 自家商品圖，`tcgplayer-cdn.tcgplayer.com` | Claude |
| Bulbapedia | 未查 | 日版初代併在英文卡頁，**只放英文版掃描圖**，日版列在發行資訊 | 社群掃描，`archives.bulbagarden.net` | Claude |
| pkmncards | 無 | 無 | 只收英文版自家掃描 | agy |
| Pokellector（jp） | 有 | 無 | 自家 CDN `den-cards.pokellector.com` | agy，未核對 |
| YGOPRODeck | — | — | API 列出 BETB 100 張、IMPH 8 張；單卡圖未逐一確認 | agy，未核對 |
| 台灣官方訓練家網站 | — | — | 台版 SV-P「樂園度假地」「勝利之證」**官方有圖**（`asia.pokemon-card.com/tw/card-img/`），同名多版且無一般卡號 | Claude |
| 卡拍拍 | — | — | 網頁版搜尋不顯示內容，未確認 | Claude |

## 結論
- 賣場與價格站（カードラッシュ、SNKRDUNK、PriceCharting、TCGplayer）沒有一家等官方圖：全部**自己拍或掃實卡，存在自家網域**。所以它們的老卡、金卡都有圖。
- 百科站 Bulbapedia 對日版初代直接用英文版圖，等於「借他版圖」，只是沒特別標示。
- 本次沒看到有站放「無圖占位」；賣場上就是有實物照片。
- 台版 SV-P 4 張不是官方沒圖，是我們對不上（同名多版、卡號 `no0`–`no3` 不是印刷卡號），可從官方補。

## 對 CardScope 的選項
1. 台版 SV-P 4 張：從台灣官方補（要人工確認哪一版對哪個 `no*`）。
2. 日版初代 512 張：比照 Bulbapedia 借英文版官方圖（Base Set 等英文版與日版圖案相同），標「英文版卡圖」。
3. 金卡 13 張：英文版對應卡（例：Ultra Prism 金卡）圖案多相同但編號不同，需逐張對應；或等合作卡店授權實拍圖。
4. 遊戲王 BETB／IMPH：等 YGOPRODeck 補正式圖，臨時編號重複卡另外處理。
