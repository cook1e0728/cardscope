-- pcg3-080「ロケット団のミッション」的來源圖其實是牌組版 pcg-dks-019（卡面印 019/020、白底 R 標記，和 pcg-dks-016／018／020 相同；看圖核對過）。
-- pcg-dks-019 原本沒有圖，所以把這列圖移過去；pcg3-080 沒有正確的圖，先留空。可重跑；撤回就把 card_id、canonical_id 改回 pcg3-080。
with u as (
  update public.card_images i set card_id = c.id, canonical_id = c.canonical_id
  from public.tcg_cards c where c.id = 'pokemon-tcgplayer-ja-pcg-dks-019' and i.card_id = 'pokemon-tcgplayer-ja-pcg3-080' and i.source = 'tcgplayer' and i.image_url like '%/613203.jpg'
    and not exists (select 1 from public.card_images e where e.card_id = c.id) returning i.card_id
) select count(*) n from u;
