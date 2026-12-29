# 正式站檢查步驟

檢查 https://cardseektcg.com 有沒有壞掉。只看不動：不登入、不送表單，寫入請求（GET、HEAD 以外）會在瀏覽器裡攔下。每段都用全新、未登入的設定檔，**不要改用 ego**（那是站長登入中的真實帳號）。

## 執行

第一次在這個資料夾用，先安裝（Playwright 不放進 `package.json`，和 CI 的做法相同）：

```sh
npm ci --ignore-scripts
npm install --no-save --ignore-scripts playwright@1.66.1   # 換版本會換瀏覽器，標準圖要一起重建
npx playwright install chromium webkit firefox
```

已經有別份 Playwright 時，可以改設 `PLAYWRIGHT_MODULE` 指到它的 `index.mjs`。

```sh
node scripts/site-check.mjs                                   # 完整檢查，約 7～8 分鐘，最多 10 分鐘
node scripts/site-check.mjs --only=webkit-390                 # 只跑一段，約 1 分鐘
node scripts/site-check.mjs --only='chromium-1440-light/home' # 只看一頁
```

- 完整檢查超過多數工具的前景時間上限，請放背景跑，或用 `--only` 分段。段名是 `瀏覽器-寬度-light／dark／ops`，後面可以接 `/頁面`；打錯時會列出全部段名。
- 同一台電腦一次只跑一份：API 次數和瀏覽器數只在同一份裡計算。
- 中途要停請按 Ctrl+C。被強制結束時來不及收尾，下次執行會先清掉上次留下的程序和暫存（只有 Windows 會逐一核對程序；Mac、Linux 靠 Playwright 自己關）。

## 每週自動執行

在專用的工作區執行（Git Bash，裡面不能有自己的改動）。前一步失敗就停，不要拿舊程式繼續檢查。外層時限至少 15 分鐘。

```sh
git fetch origin && git checkout --detach origin/main \
  && npm ci --ignore-scripts \
  && npm install --no-save --ignore-scripts playwright@1.66.1 \
  && npx playwright install chromium webkit firefox \
  || exit 2
node scripts/site-check.mjs
```

排程不要加 `--update-baseline`，否則壞掉的畫面會變成標準。只出現「版面和標準圖不同」時，先看是不是剛改版；是的話確認畫面正確，再由人更新標準圖。

## 看結果

| 結束代碼 | 意思 |
| --- | --- |
| 0 | 沒有發現問題 |
| 1 | 有問題，看摘要；同時有沒跑完的部分時也是 1 |
| 2 | 工具自己壞掉或沒跑完，不能當成網站正常。看錯誤訊息或摘要的「工具沒跑完的部分」，用 `--only` 補跑那幾段；補跑還是 2 才回報工具問題 |
| 其他，或被外層時限結束 | 沒有結論，重跑一次；下次開工會先清掉殘留程序 |

摘要會印在畫面上，也存成 `summary.md`；`result.json` 是完整資料。位置在 `%LOCALAPPDATA%\cardseek-site-check\runs\<時間>\`（Mac、Linux 在家目錄的 `cardseek-site-check`），截圖在同一個資料夾，只留最近 10 次。

- **問題**：同一項檢查重跑後還是失敗。回報前先打開截圖看一次。
- **偶發**：只失敗一次，列出但不影響結束代碼。
- **無法判定**：沒有標準圖可比，不能寫成通過。
- **第三方網址失敗**：只列出。真的讓畫面缺圖時，會另外出現在「破圖」。

跑出來的問題只列出，不要順手修網站。

## 檢查範圍

| 項目 | 範圍 |
| --- | --- |
| 10 個頁面（首頁、寶可夢全部卡片、單一系列、搜尋皮卡丘、三張卡片頁、行情、空收藏冊、關於） | Chromium、WebKit、Firefox × 390、768、1440 淺色；深色抽查 Chromium 390、1440 |
| 每頁 | 程式錯誤、CSP 阻擋、4xx／5xx、左右溢出、破圖、關鍵內容、固定列蓋住按鈕、版面比對 |
| 操作（開卡、重新整理、返回、上一張／下一張、載入更多不重複、遊戲王同一版本、借用卡圖的標示、圖站斷線時換圖、異圖卡不換成另一張插圖） | 三種瀏覽器 × 三種寬度，淺色 |
| 無障礙（axe-core，只列嚴重與重大） | Chromium 390、1440，淺色與深色。卡片頁卡圖的 `label-content-name-mismatch` 不列：axe 把已隱藏的 SAMPLE 浮水印當成按鈕文字，是誤報 |

頁面、固定用的卡片和必須出現的內容，寫在 `scripts/site-check.mjs` 開頭的 `PAGES`。那張卡下架或改編號時改那裡。

**測不到的：** 登入後的畫面、真手機與真 Safari、第一次來訪的導覽、離線快取（Service Worker 關掉才看得到每個請求）、被容器裁掉的內容（會裁切的容器和固定列裡面不算溢出）。為了不超過每分鐘 80 次 API，同一次檢查裡成功的 API 回應會給其他瀏覽器重複使用；失敗的不會存，內容類的失敗重跑時會重新讀。

## 標準圖

放在 `%LOCALAPPDATA%\cardseek-site-check\baseline\`，不進 git，每台電腦各有一份。只比每頁的第一個畫面，圖片、卡片內容、主價格、行情卡、鞋店排行與時事會先遮掉；差異超過畫面 1.5% 才算不同。

改版上線並確認畫面正確後更新：

```sh
node scripts/site-check.mjs --update-baseline                 # 全部
node scripts/site-check.mjs --only=light/home --update-baseline # 只更新首頁
```

這會用當次的畫面覆蓋標準圖，更新時不做版面比對；當次有其他問題的頁面（無障礙除外）不會存。更新後打開幾張看一下，不要把壞掉的畫面存成標準。
