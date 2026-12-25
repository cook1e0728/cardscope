# 遊戲王日版對卡修正（2026-12-26）

> 程式與資料修正檔都還沒合併、沒套用、沒部署。正式庫沒有寫入。

## 1. 14 張卡沒有日版印刷與日文名

**原因：** 目錄同步讀 `cardinfo.php`，日版同步讀 `cardinfo.php?misc=yes`。有多種卡圖的卡，後者給的「卡片代碼」有時是另一張卡圖的編號。12-26 同時抓兩個網址，14,752 張裡有 15 張不同，例如黑魔導是 46986414 和 46986420。先前寫「YGOPRODeck 改了代碼」是錯的。

**修法**（`konamiIdMap`）：代碼在站上找不到時，改找同一張卡的其他卡圖編號。三個條件都要符合：編號只屬於這一張卡、站上只對到一張、英文卡名完全相同。不符合就留空，列在同步紀錄。

**用真資料乾跑**（當天的 YGOPRODeck 回應、站上 14,179 張卡、已抓的官方頁快取）：對法只有這 15 張改變。14 張會補上 59 筆日版印刷與日文名；第 15 張 Taunt 原本就有，不會重複。

| 卡片 | 站上代碼 | 日文名 | 會補的日版印刷 |
|---|---|---|---:|
| Dark Magician | 46986414 | ブラック・マジシャン | 19 |
| Red-Eyes Black Dragon | 74677422 | 真紅眼の黒竜 | 13 |
| Blue-Eyes Ultimate Dragon | 23995346 | 青眼の究極竜 | 5 |
| Odd-Eyes Pendulum Dragon | 16178681 | オッドアイズ・ペンデュラム・ドラゴン | 4 |
| Flame Swordsman | 45231177 | 炎の剣士 | 2 |
| Familiar-Possessed - Hiita | 4376658 | 憑依装着－ヒータ | 2 |
| Familiar-Possessed - Wynn | 31764353 | 憑依装着－ウィン | 2 |
| Dark Magician Girl the Dragon Knight | 43892408 | 竜騎士ブラック・マジシャン・ガール | 2 |
| El Shaddoll Construct | 20366274 | エルシャドール・ネフィリム | 2 |
| Cyber Dragon Infinity | 10443957 | サイバー・ドラゴン・インフィニティ | 2 |
| Ghost Reaper & Winter Cherries | 62015408 | 浮幽さくら | 2 |
| Aleister the Invoker | 86120751 | 召喚師アレイスター | 2 |
| Parasite Paracide | 27911549 | 寄生虫パラサイド | 1 |
| Dramatic Rescue | 80193355 | 救出劇 | 1 |

## 2. 兩張卡的日版印刷互相掛錯

**原因：** 11-05 收日版時，來源的 74733322 是 Artmage Academic Arcane Arts Acropolis，48739627 是 Theorealize。之後來源把兩個代碼對調，每日同步照代碼更新了英文卡名，先前掛上去的日版印刷與日文名沒有跟著換。留在站上的舊美版印刷也看得出來：74733322 底下那筆的來源網址寫的還是 Artmage。

**修法：** `supabase/ip2/20261227120000_yugioh_swapped_cards.sql`

| 印刷 ID | 卡號 | 現在掛在 | 改掛到 |
|---:|---|---|---|
| 63223 | DUAD-JP054（神芸学都アルトメギア） | 74733322 Theorealize | 48739627 Artmage Academic Arcane Arts Acropolis |
| 63224 | DUAD-JP055（無垢なる予幻視） | 48739627 Artmage Academic Arcane Arts Acropolis | 74733322 Theorealize |

兩張卡的日文名、別名與搜尋文字裡的日文名也對調。現況和預期不同就整份不做，重跑不會再寫。

**全站檢查（12-26 公開 API，14,179 張卡）：**

- 日版印刷 14,058 筆，每一筆的官方編號都和來源現在的對應比對：**只有上面 2 筆掛錯**。
- 日文名 13,680 張和官方頁的卡名逐字比對：**只有這 2 張不同**。
- 以後同步每次都會比對，結果記在 `misattachedCount`、`misattachedSample`。只列出來，不自動搬。

## 影響

- **收藏：** 只存卡片 ID，不存印刷 ID，所以都不變，也不會換成別張卡。收藏了這兩張卡的人，看到的英文卡名不變，日版卡號、日文名與日版卡圖會變成正確的。
- **`?printing=` 連結：** 印刷 ID 不變，63223 仍然是 DUAD-JP054。舊網址 `?card=74733322&printing=63223` 會留在 Theorealize，改顯示它自己的日版。測試有鎖住。
- **價格：** 這兩張卡目前沒有日版價格（鞋店價格包、主價格總表、排行都沒有），所以沒有錯卡價格要搬。之後的日版價格由站長電腦重新配對。
- 14 張卡是新增印刷，原有的美版印刷、ID 與價格都不動。

## 上線步驟

12-27 21:30 後，避開每小時 :25。

1. 合併。這個 PR 疊在 #304 上，先合 #304。同步在 GitHub Actions 跑，不用部署 Worker。
2. 確認還沒有日版價格：`https://cardseektcg.com/api/snkrdunk-prices?card=yugioh-ygoprodeck-74733322` 和 `…-48739627` 都應是 `{"data":null}`。不是的話，做完步驟 3 要立刻重新收集並發布這兩張的價格。
3. `node scripts/run-sql.mjs supabase/ip2/20261227120000_yugioh_swapped_cards.sql --db ip2`
4. 等下一次 `catalog-sync`（每天台灣 10:23，日版每 72 小時最多跑一次），或手動執行。約 103 次官方請求、2 分鐘。同步紀錄應是 `newPrintings` 59、`filledNames` 14、`misattachedCount` 0。
5. 資料庫的卡牆排序會在下一個 :25 自動重建。
6. 看卡片頁：黑魔導有日版印刷與日文名；兩張互換的卡，日文名、卡號、日版卡圖一致。邊緣快取約半小時後才會全部換新。

退回：`node scripts/run-sql.mjs supabase/rollback/20261227120000_ip2_yugioh_swapped_cards.down.sql --db ip2`；程式用 revert。同步新增的 59 筆是正確資料，退程式不用刪。

## 發現但沒有改

這次只處理日版。同一次代碼對調也影響了非日版的部分：

- **兩張卡的英文卡圖也互換了**（已開圖確認）：站上 `yugioh/74733322.jpg` 是 Artmage Academic Arcane Arts Acropolis，`48739627.jpg` 是 Theorealize。圖在對調前就存好，之後不會重抓。
- **各留著一筆對方的舊美版印刷：** 13000（MAMO-EN101）在 74733322，45395（BLGG-EN127）在 48739627。
- 美版另有 1 筆同類：The Sanctified Darklord（48152161）的 63965（MAMS-EN117），來源現在把這個卡號給 Curse of Diabell。
- Audhumla 有兩張重複的卡：101402101 是發售前的暫時代碼，52245126 是正式代碼。

## 沒確認到的

- 沒有連正式庫。資料修正檔在本機用真的第二庫結構、公開 API 看到的內容測過。
- 來源對調代碼的確切日期查不到，只知道在 10-03 到 12-11 之間；11-05 收日版時還沒對調。
