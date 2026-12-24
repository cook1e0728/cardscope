-- 來源把兩張卡的圖放反（看圖核對過卡名與卡號），改用對方商品的圖。可重跑；撤回就把兩個商品編號對調。
with fix(id, product, wrong) as (values
  ('pokemon-tcgplayer-ja-pcg10-004', '609244', '609243'),
  ('pokemon-tcgplayer-ja-pcg10-005', '609243', '609244')
), u as (
  update public.card_images i set image_url = 'https://product-images.tcgplayer.com/fit-in/400x400/' || f.product || '.jpg'
  from fix f where i.card_id = f.id and i.source = 'tcgplayer' and i.image_url like '%/' || f.wrong || '.jpg' returning i.card_id
) select count(*) n from u;
