# 產品方案的歷史執行紀錄

從 `docs/PRODUCT_PLAN.md` 搬出（2026-12-23），只供查歷史，數字是當時的狀態。

#### Phase 2A 執行狀態（2026-09-15）

- 已建立版本控管的系列級 baseline registry；五個 IP 的全域完整分母仍維持 `unknown/null`，不把目前收錄量冒充完整度。
- 來源回報的 `total`／`printedTotal` 只按 `IP + 地區 + 語言 + 系列 + provider` 範圍保存；不跨地區加總為單一 IP 總數。
- Pokémon `svp`、`sve`、`CS1.5`、`SV5K` 已列入隔離規則，其回報值可供稽核但不進入可宣稱完整的分母。
- 公開 coverage 介面已分 IP 顯示目前觀測量、中文名、稀有度、可顯示圖片與缺口；只有來源驗證且範圍完整時才允許百分比。
- Pokémon 補缺規劃器改為每批最多 100 筆、只處理指定缺口、checksum 綁定 cursor 且重跑冪等；目前仍是 dry-run，不直接寫入正式卡片表。
- 下一個資料寫入階段先把精確配對結果送入私有候選區，通過衝突／孤兒／重複鍵檢查後，才以只補空值的交易晉升正式資料。

#### Phase 2B 執行狀態（2026-09-23）

- 已新增 TCGdex `zh-tw` 詳細資料候選產生器；預設只讀取稀有度，不連線或直接覆寫 Supabase，圖片必須另外明確啟用且只保留未授權候選狀態。
- 稀有度先經 CardScope 詞彙表正規化；例如 `Common → C`、`Uncommon → U`、`Rare → R`、`Double rare → RR`，原始文字保留於稽核證據，不新增重複篩選分類。
- 私有候選表已補上明確目標表／欄位／鍵、審核者、批次與升級紀錄；升級函式只接受 `pokemon + tcgdex-zh-tw + provider-id`、1–100 個明確候選 ID，且只補空白稀有度。
- S10a `001–071` 已完成：71 張 card 與 71 個台版 printing 稀有度皆已補齊，官方繁中名稱完成逐張核對；所有批次的關聯、衝突、權限、checksum 與冪等重播皆通過。
- S10P `001–067` 已完成：67 張 card 與 67 個台版 printing 稀有度皆已補齊；最終 facets 為 `C:29`、`U:21`、`R:8`、`RR:6`、`RRR:3`，card／printing 不一致與未知排名皆為 0。
- 候選 CLI 已支援精確系列與數字卡號範圍：`--series`、`--card-number-from`、`--card-number-to` 使用正規化後的精確系列比對、含頭尾數字範圍與數值排序，並拒絕 provider ID 與明確系列／卡號互相衝突的資料。dry-run、每批最多 100 個 provider group、checksum／cursor 冪等均維持不變。
- S11 `001–100` 已完成：100 張 card 與 100 個台版 printing 稀有度皆已補齊；最終 facets 為 `C:44`、`U:34`、`R:10`、`RR:8`、`RRR:4`，card／printing 不一致與未知排名皆為 0。兩批升級均通過立即冪等重播。
- S11a `001–068` 已完成：68 張 card 與 68 個台版 printing 稀有度皆已補齊；最終 facets 為 `C:25`、`U:21`、`R:10`、`RR:6`、`RRR:3`、`K:3`，card／printing 不一致與未知排名皆為 0。兩批升級均通過立即冪等重播。
- S12 為部分完成：`001–050` 與 `051–100` 共補上 94 張 card 和 94 個台版 printing 稀有度；兩批均逐張驗證來源 provider ID、官方繁中名稱及正式目標空值，立即冪等重播皆為零異動。`S12-034`、`036`、`077`、`080`、`099–114` 共 20 筆來源沒有稀有度，未猜值、未建立候選。正式庫目前 card／printing 稀有度各有 94/114 筆、互相不一致為 0。
- S12 圖片缺口仍有 94 個 printing；本階段沒有更動圖片，也不以其他語言或版本圖片代填。來源仍缺欄位時保持空值。
- SV9／SV10 已補齊台版稀有度：SV9 為 100/100、SV10 為 98/98，卡片與 printing 一致、稀有度排名及既有圖片均無缺口。來源逐張名稱與 provider ID 核對後，分成四個最多 100 筆候選的交易式批次升級；各批立即重播均無重複寫入。正式 `/api/cards` 已確認兩系列總數與稀有度 facets。
- SV9a 已完成可驗證的 63/92 張台版稀有度：`001–063` 的來源欄位可映射為 C／U／R／RR，兩批交易式升級與立即重播均通過。`064–092` 的來源 `rarity` 原值為 `None`，29 張保持空值、不建立候選、不按卡號或圖片推測。正式庫無卡片／printing 稀有度不一致，全部 92 張 printing 均有圖片網址；正式 API 的 `unknown:29` 如實反映缺口。
- SV8 已完成可驗證的 103/106 張台版稀有度：逐張核對來源與正式庫的 provider ID、官方繁中名稱及台版 printing，分三批交易式提升，立即重播均無重複異動。`SV8-095` 來源無稀有度；`SV8-097`、`SV8-098` 的來源文字 `ACE SPEC Rare` 尚無核准的 canonical 對映，故三張均未猜值或建立候選。正式庫 card／printing 一致、106 張皆有圖片網址；正式 API 的 `unknown:3` 如實反映缺口。
- SV8a 目前僅將 `001–073` 中來源明確標示 `Double rare` 的 19 張補為 `RR`，其餘 54 張原值 `None` 保持空值。`074–237` 來源詳細資料回傳 503，停止批量讀取，等待服務恢復後再逐張驗證，不以既有圖片或同系列推測。19 張的交易式升級與立即重播通過；正式 API 顯示 237 張中 `RR:19`、`unknown:218`，全部有圖片網址且 card／printing 稀有度一致。
- 商品導覽跨 IP 開啟時等待遊戲切換完成後才建立選中商品狀態；避免背景資料載入的清理流程把商品卡片區重設。對缺少可靠系列對應的商品仍不展示不相關卡片。
- 商品 API 來源與覆蓋資訊按實際回傳計算，不再固定聲稱日版寶可夢及美版遊戲王實體商品已接通；各 IP 的實體商品與系列索引分開計數，圖片覆蓋也分開報告。系列 Logo 不冒充卡盒封面；補入更多官方圖片前需核對來源使用條件。
- 寶可夢／遊戲王目前沒有可靠實體商品列時，首頁原盒分類可暫以已收錄系列圖作獨立導覽；畫面與詳情皆標明「系列圖・非卡盒」，點擊只查精確系列卡表，不增加實體商品數。這是卡盒圖片缺口的替代路徑，不表示已完成卡盒封面收錄。
- S12 的 20 張保留項目及 S10D 的 67 張已重查 TCGdex `zh-tw` 詳細資料，來源稀有度仍全部空白，沒有據其他版本推測或寫入。S12 20 張來源圖片亦仍空白；S10D 正式庫另有 47 張缺圖。
- S10b 已確認為來源欄位缺口：TCGdex `zh-tw` 可取得 001–071 名稱，但逐張詳細資料皆沒有稀有度；072–079 為 404。因此不建立候選、不從其他語言或其他 printing 推測。
- S10P、S11 與 S11a 的精確來源都只提供前 20 張圖片；分別另有 47、80、48 張維持缺圖，S10a 後段同樣沒有來源圖片。本階段沒有以其他 printing 圖片代填，也沒有把未授權圖片標成已授權。
- 下一步在來源恢復後唯讀預檢 SV8a `074–237`，避免密集重試 503。只接受來源欄位完整、正式目標空白且 exact provider ID 唯一的資料，每批最多 100 個候選。SV8a 已確認的 54 個 `None`、SV8 的 3 張例外及 SV9a 的 29 個 `None` 保持空值，直到同語言同 printing 的可靠來源或核准映射到位。

#### Phase 2B 回歸稽核（2026-09-27）

- 上述稀有度「已完成」是當時升級後的驗收紀錄，不代表目前正式庫狀態。唯讀稽核發現寶可夢台版 7,436 個 printing 的 `rarity`、`rarity_code`、`rarity_label` 現皆為空；S10a、S10P、S11、SV8a 的卡片層稀有度仍在，但 printing 層已回歸為空。公開完整度應分別呈現卡片與 printing 的已知缺口，不能用卡片層值冒充印刷版本資料。
- 9 月 23／24 日的私有升級批次記錄顯示卡片與 printing 均曾寫入；9 月 24 日 09:40–09:41 UTC 的 TCGdex 繁中同步晚於升級，受影響 printing 的更新時間落在同一分鐘。同步程式會把來源清單缺少的稀有度作為 `null` 送入合併更新，與回歸吻合。先部署「空值不覆寫」保護並驗證，才可依原始已審核候選進行可稽核的精確修復。
- 私有候選有 796 筆已升級的 printing 稀有度紀錄，對應 786 個唯一 printing；其中 10 筆舊候選是同一目標的重複證據，且有較新的完整批次紀錄。正式修復須逐一驗證身分、來源、稀有度、原批次與目前空值，保留全部候選的稽核鏈；不可從卡片層反推版本稀有度。
- 9 月 27 日已先上線同步防護，再以遠端 migration `20260926200419_repair_pokemon_tw_printing_rarity` 精確修復 786 個台版 printing 的三個稀有度欄位；線上複核 786/786 與原候選代碼吻合，私有 append-only 稽核包含全部 796 候選、10 筆排除的舊重複證據，以及 786 筆修復前後快照。這不是 7,436 個台版 printing 的全面補齊；沒有已審核同版本證據的卡仍維持空值。

官方參考：

- Pokémon 卡片搜尋與[網站使用政策](https://www.pokemon-card.com/policy.html)。官方網站限制圖片轉載，因此只作驗證或外連，除非另有合法展示依據。
- [TCGdex](https://github.com/tcgdex) 可供結構化資料；資料庫授權不代表卡圖授權。
- [遊戲王 Neuron](https://www.db.yugioh-card.com/yugiohdb/)。
- [排球少年官方卡表](https://www.takaratomy.co.jp/products/haikyuvobacabreak/cardlist/)。

#### 2026-09-28 最新驗證（優先於上方歷史狀態）

- SV8a 原先中斷的 `074–237` 已全部重新查核：164/164 普通公開請求成功、同版本身分與繁中名精確匹配；16 張有明確 `Double rare` 證據，經兩個私有交易批次補上 card／TW printing 的 RR，其餘 148 張來源為 `None` 未猜補。全系列目前 35/237 已知、202 未知、card／printing 不一致 0；兩批立即重播皆零異動。見 `docs/SV8A_SOURCE_RESUME_20260928.md`。
- 台版同步防護已經歷後續 completed 同步（7,436 列來源）；既有修復 audit 的 786/786 printing 三欄位仍與 after snapshot 一致。沒有因此宣稱全部 7,436 個版本的稀有度完成。
- coverage 已改成完整關聯 keyset 分頁，並讓系列、五 IP 卡片、printing、圖片查詢同時啟動；一般瀏覽仍保留 100-ID／8 KiB URL／每表最多 4 並行限制。失敗、格式錯誤、重複頁面不把部分資料標完整。
- 公開介面分開標示 bootstrap 樣本與完整資料庫觀測量；正式完整報告已成功回應，暖快取測得 815 ms。冷路徑仍有超過 60 秒的測量，尚未通過冷啟動效能驗收；免費 Render 休眠與同步作業也會影響請求，不能宣稱全情境效能已完成。
- 日版寶可夢新增 metadata-only 零寫入 manifest／CLI，最多 100 張、固定 JP source/locale、精確身分、seed 衝突隔離、source/seed checksum 與 cursor；真實 PMCG1 單卡預檢通過，未匯入正式庫、未啟用自動同步、未新增圖片／價格／猜譯中文。見 `docs/JP_METADATA_PREFLIGHT.md`。
- 瀏覽器正式頁面已確認五個 IP 與上方切換同步、100 張首屏卡片正常載入，390px 手機版無橫向溢出；切換器 Enter 開啟、Escape 關閉並返回焦點已確認，完整鍵盤、200% 縮放與所有 IP 詳情仍需各自驗收。

#### Phase 2C 日版 metadata pilot 設計（2026-10-01 定案；25 系列 2,869 張已匯入（超過 100 張者依 ADR 0005 分批），其中 2,697 張已有中文名（台版連結或同名推導，見 ADR 0003、0004））

- 2026-10-03 狀態（優先於本節以下的 pilot 紀錄）：日版寶可夢 126 個系列、12,063 張已匯入（朱紫、劍盾、MEGA、SM 全部擴充包、XY 的 CP1／CP2，以及朱紫／MEGA 的牌組類商品），全部或絕大多數以日本官方卡片頁驗證身分；Source archive 沒有日文名或被隔離的系列改以日本官方卡片搜尋匯入（ADR 0012）。10,568 張有中文名（台版官方連結、台灣官方同卡號、或資料庫內官方名稱同名推導，ADR 0003／0011／0013）。2026-10-04 SV4a 以認領手寫 Seed 後的官方卡片搜尋匯入 360 張（ADR 0016）。SM0／SMP2 與特典 SV-P／M-P（ADR 0017）亦已匯入。SM 牌組類（SMA–SMN）、CP3–CP6、特典 S-P 以官方商品名為系列名匯入（2026-10-04；日版 149 系列 13,973 張）。XY 世代 30 個系列以官方系列標記匯入（ADR 0018；日版 180 系列 15,537 張）。DPt、LEGEND、BW 世代 82 個系列亦已匯入（ADR 0019；日版 262 系列 18,025 張）。尚未匯入：DP 世代（官方無卡號）與跨商品再錄標記。最新細節見 `docs/HANDOFF.md`。台版另以台灣官方卡片搜尋補入 MEGA 世代、各類牌組與 SM 時期台版等 47 個系列 5,145 張並連結日版（ADR 0015），台版 Printing 12,581。台版另以台灣官方卡片搜尋補入 MEGA 世代等 14 個系列 2,366 張並連結日版（ADR 0015），台版 Printing 9,802。

- 2026-10-01 SVLN 正式結果：dry-run、真實匯入、立即重播皆符合預期（planDigest `48f1dbfe…1b46`；新增 1 series／22 card／22 canonical／22 printing，重播 `replay=true` 零異動，稽核 import／replay 各一筆）。台版 7,436／美版 20,635 printing 與 SV4a Seed 未變；新列全 `pending`、無圖、無繁中名、無稀有度。正式 `/api/cards`、`/api/search`（`ニンフィア`）與詳情永久網址抽查通過。第二個 pilot SV6a（ナイトワンダラー，94 張）因 TCGdex API 拒絕連線，依 ADR 0002 改讀 GitHub 固定 commit，已正式匯入、重播零異動並通過複核與 API 抽查；88 張有稀有度（含 AR／UR／SAR），6 張無核准對映留空。

- 2026-10-01 實際挑選結果：符合「取回數＝`total`＝`official`」的朱紫世代系列只有 SVLN、SVLS、SVK（皆為牌組商品、台版未收錄）；一般擴充包因 `total` 含秘密稀有卡而必然大於 `official`。決定先以 SVLN（22 張、零隔離）驗證機制，成功後再選一個含稀有度的擴充包作第二個 pilot，屆時挑選條件改為「取回數＝`total`」。

- 2026-10-01 唯讀核對正式庫：日版寶可夢只有手寫 SV4a Seed（1 系列、1 卡、1 printing，`source`／`provider_id` 皆空）；台版 7,436、美版 20,635 個 printing。`tcg_series` 的 `unique(game_id, official_code, region)`、各表 `(source, provider_id)` 唯一鍵與 printing 自然鍵均為 valid；`tcg_cards` 的 canonical trigger 在 canonical ID 相同時會合併名稱與別名。
- 範圍：單一乾淨系列、來源卡數 ≤100、一份 manifest 即一個交易（全有或全無）。挑選條件：取回數＝`cardCount.total`＝`cardCount.official`、manifest 零隔離、不在 `svp`／`sve`／`CS1.5`／`SV5K`／`SV4a`／`PMCG1` 隔離清單、有上市日期，優先台版已收錄的朱紫世代系列，多個符合時取卡數最少者。系列待來源可連線後附證據確認。
- 身分：Provider ID（`tcgdex-ja`）為主身分，printing 自然鍵為一致性檢查，兩者任一衝突即中止。Card／printing 使用可讀 ID `pokemon-tcgdex-ja-<系列>-<編號>`，canonical 與 card 1:1、不連結台／美版（見 `docs/adr/0001-jp-canonical-isolation.md`）；任何 ID、自然鍵或 canonical 碰撞即中止。
- 寫入：只 INSERT series／card／printing 與稽核紀錄，不 UPDATE、不補空值；只寫 `name_ja`，`name_zh` 不猜譯；`image_url` 空、`image_rights_status='not-provided'`；`data_status='pending'`（localId 尚未驗證為官方卡號）。
- 執行：新增式 migration 建立 private 追加式稽核表（禁止修改與 truncate）及僅 `service_role` 可呼叫的匯入函式；函式在單一交易內取得系列 advisory lock、重驗 manifest／source／seed hash、檢查碰撞並寫入。相同 hash 重播回傳 `replay=true` 且零異動；同系列已匯入後送來不同 hash 一律中止，不做差額增量。
- 驗證與發布：Node 測試＋本機 PostgreSQL 16 SQL 情境測試（成功、重播、不同 hash、各類碰撞、中途回滾、權限拒絕；不加入 CI）→ 正式唯讀複核 → migration → 正式 dry-run（執行後主動回滾）→ 真實匯入 → 立即重播 → 前後差異複核（台／美版零異動）→ 正式 API 抽查 → 文件。migration 與真實寫入前各需使用者確認；資料庫不做破壞性回滾。
- 公開：通過 API 抽查後立即出現在卡表、搜尋與 coverage，標示繁中名稱尚未取得；日版系列分母維持 unknown，只標示來源觀測數。
- 不在 pilot：SV4a Seed 維持原狀，之後另行核對是否認領；PMCG1 變體數超出總數只作來源品質問題，不納入完整度，原因另行調查；圖片、商品、價格、跨版本連結與多批大系列。
