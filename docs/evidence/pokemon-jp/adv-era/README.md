# 日版 ADV／PCG 世代匯入（2026-11-30）

- 來源：TCGdex `tcgdex/cards-database` commit `f4c5c759a18d154fba6de71d96c49a56eac73602` 的 `data-asia`，走 `scripts/import-pokemon-jp-series.sh`。
- **ADV1（55 張）已匯入並保留**：日文名逐張看過正確；ADR 0013 同名推導 47、ADR 0053 字尾 4，共 50 張有中文名（缺 ジュカイン、ポケナビ、おじょうさまのお散歩、オダマキはかせ、オレンのみ）。無卡圖。
- **PCG1–9（722 張）匯入後已整批刪除（同日）**：TCGdex 這幾個系列的 `name.ja` 多半是英文名機器翻譯，例如 `おしっこ`（Wurmple）、`金星`（Venusaur）、`ブルバサウルス`（Bulbasaur）、`雑草`、英文原樣 `Zubat`、`beedrill`。不可再從這個來源匯入 PCG，除非上游修正。刪除範圍：`tcg_cards`（連帶 printings）、對應 `tcg_canonical_cards`、`tcg_series` 9 筆；稽核表為追加式，保留原紀錄。
- ADV2–5 在 TCGdex 只有系列檔、沒有卡；PLAY 推廣卡不在 TCGdex。
- **初代 PMCG1–6（457 張）已匯入並保留**（同日，同一 commit 的封存）：日文名逐系列抽查正確（含 R団の、ナツメのESP 等）；ADR 0013 中文名 190（PMCG1 72／102、PMCG2 48／48、PMCG3 43／48、PMCG4 24／65、PMCG5 3／96、PMCG6 0／98，後兩者多為「エリカの〜」這類道館主人卡，現有規則推不出）。無卡圖。
- **e1–5、neo1–4、VS1、web1 不可用**：日文名同 PCG，是英文機器翻譯（奇妙な、暗闇、Zubat、フォークナーはトイッチです）。
