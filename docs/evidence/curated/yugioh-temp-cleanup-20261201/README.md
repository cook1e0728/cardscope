# 遊戲王 BETB 臨時編號卡清理（2026-12-02）

YGOPRODeck 在正式密碼公布前用 101402082–101402094 當臨時編號；正式卡上架後，臨時卡與正式卡共用 canonical_id，合併顯示時卡號欄沿用臨時密碼，收錄版本也重複。

使用者確認後，於 ip2（kcqtmmurmggitbivonll）單一交易刪除 tcg_printings、tcg_cards、tcg_canonical_cards 各 10 筆。刪除前確認：無收藏、價格、圖片或其他卡引用；外鍵 cascade 的 card_images、price_snapshots、tcg_card_names 皆無資料。

`backup.json` 是刪除前三張表的完整列，可原樣寫回。

| 臨時 | 正式 | 卡名 |
|---|---|---|
| 101402082 | 99630221 | Tigress in Silent Repose |
| 101402083 | 25024929 | Just Flip a Coin |
| 101402085 | 98518633 | Kerolia the Frolicsome |
| 101402086 | 24902348 | Archidux, the Squid Sorcerer |
| 101402089 | 24780790 | Chaospawn Bishop |
| 101402090 | 50284408 | Angelechy Castellan |
| 101402091 | 86673403 | Angelechy Seneschal |
| 101402092 | 13068112 | Angelechy Strategy Score |
| 101402093 | 59062857 | Angelechy Brilliant Move |
| 101402094 | 86457955 | Angelechy Opposition |
