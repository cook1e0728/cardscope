-- 無極力量 SC2a 146–170、SC2b 145–172 共 53 張：暫用同一張卡的日版圖（ADR 0078）。只寫 card_images，不動卡片、版本、作品連結與價格。
-- 一定要先部署會標示「暫用日版卡圖」的程式，再套用這份；順序反了，畫面會出現沒標日版的圖。
-- 可重跑（第二次 0 筆）。有台版圖的卡會略過。先跑 docs/evidence/curated/pokemon-tw-sc2-jp-art-20261229/preflight.sql。
-- rights_note 的 stand-in: 是既有慣例：補圖工具仍把這些卡當成缺台版圖。目前不會自動補，要手動用補圖計畫工具；補上後畫面改用台版圖，這一列留著當備援。
-- 復原：supabase/rollback/20261229120000_pokemon_tw_sc2_borrowed_art.down.sql。逐張依據：同資料夾 art-map.csv。
-- 避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

-- 台版系列、卡號、稀有度、日版卡、TCGplayer 商品編號
create temp table sc2_art (code text, num text, rarity text, jp_card text, product text) on commit drop;
insert into sc2_art values
  ('SC2a', '146', 'SR', 'S2a-071/070', '570345'),
  ('SC2a', '147', 'SR', 'S3a-077/076', '571993'),
  ('SC2a', '148', 'SR', 'S3-102/100', '568808'),
  ('SC2a', '149', 'SR', 'S2a-074/070', '570348'),
  ('SC2a', '150', 'SR', 'S3-103/100', '568809'),
  ('SC2a', '151', 'SR', 'S3a-079/076', '571904'),
  ('SC2a', '152', 'SR', 'S3-105/100', '568811'),
  ('SC2a', '153', 'SR', 'S3-106/100', '568812'),
  ('SC2a', '154', 'SR', 'S3a-083/076', '571915'),
  ('SC2a', '155', 'SR', 'S2a-077/070', '570351'),
  ('SC2a', '156', 'SR', 'S3-109/100', '568815'),
  ('SC2a', '157', 'SR', 'S3a-085/076', '571956'),
  ('SC2a', '158', 'HR', 'S2a-079/070', '570353'),
  ('SC2a', '159', 'HR', 'S3-111/100', '568817'),
  ('SC2a', '160', 'HR', 'S2a-081/070', '570355'),
  ('SC2a', '161', 'HR', 'S3a-086/076', '571906'),
  ('SC2a', '162', 'HR', 'S3-112/100', '568818'),
  ('SC2a', '163', 'HR', 'S3a-089/076', '571916'),
  ('SC2a', '164', 'HR', 'S2a-082/070', '570356'),
  ('SC2a', '165', 'HR', 'S3-115/100', '568821'),
  ('SC2a', '166', 'HR', 'S3a-091/076', '571957'),
  ('SC2a', '167', 'UR', 'S2a-084/070', '570358'),
  ('SC2a', '168', 'UR', 'S3a-092/076', '571958'),
  ('SC2a', '169', 'UR', 'S2a-085/070', '570359'),
  ('SC2a', '170', 'UR', 'S2a-086/070', '570360'),
  ('SC2b', '145', 'SR', 'S3-101/100', '568807'),
  ('SC2b', '146', 'SR', 'S2a-072/070', '570346'),
  ('SC2b', '147', 'SR', 'S3a-078/076', '571911'),
  ('SC2b', '148', 'SR', 'S2a-073/070', '570347'),
  ('SC2b', '149', 'SR', 'S3-104/100', '568810'),
  ('SC2b', '150', 'SR', 'S3a-080/076', '571925'),
  ('SC2b', '151', 'SR', 'S2a-075/070', '570349'),
  ('SC2b', '152', 'SR', 'S3a-081/076', '571974'),
  ('SC2b', '153', 'SR', 'S3-107/100', '568813'),
  ('SC2b', '154', 'SR', 'S2a-076/070', '570350'),
  ('SC2b', '155', 'SR', 'S3-108/100', '568814'),
  ('SC2b', '156', 'SR', 'S3a-082/076', '571978'),
  ('SC2b', '157', 'SR', 'S3a-084/076', '571908'),
  ('SC2b', '158', 'SR', 'S2a-078/070', '570352'),
  ('SC2b', '159', 'SR', 'S3-110/100', '568816'),
  ('SC2b', '160', 'HR', 'S2a-080/070', '570354'),
  ('SC2b', '161', 'HR', 'S3a-087/076', '571927'),
  ('SC2b', '162', 'HR', 'S3-113/100', '568819'),
  ('SC2b', '163', 'HR', 'S3-114/100', '568820'),
  ('SC2b', '164', 'HR', 'S3a-088/076', '571980'),
  ('SC2b', '165', 'HR', 'S3a-090/076', '571909'),
  ('SC2b', '166', 'HR', 'S2a-083/070', '570357'),
  ('SC2b', '167', 'HR', 'S3-116/100', '568822'),
  ('SC2b', '168', 'UR', 'S3-117/100', '568823'),
  ('SC2b', '169', 'UR', 'S3-118/100', '568824'),
  ('SC2b', '170', 'UR', 'S3a-093/076', '571942'),
  ('SC2b', '171', 'UR', 'S3a-094/076', '571919'),
  ('SC2b', '172', 'UR', 'S3-119/100', '568825');

do $$ declare bad text; begin
  if (select count(*) from sc2_art) <> 53 or (select count(distinct product) from sc2_art) <> 53 then raise exception '對照表不是正好 53 張'; end if;
  -- 卡片要是 ADR 0078 那一批，只有台版版本、沒有連到別的作品，稀有度和日版對應也要一致。
  select string_agg(a.code || '-' || a.num, ', ') into bad from sc2_art a
  where not exists (select 1 from public.tcg_cards c where c.id = 'pokemon-curated-tw-' || lower(a.code || '-' || a.num)
      and c.canonical_id = c.id and c.game_id = 'pokemon' and c.rarity = a.rarity
      and c.metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227' and c.metadata->>'jpCounterpart' = a.jp_card
      and not exists (select 1 from public.tcg_cards o where o.canonical_id = c.id and o.id <> c.id)
      and exists (select 1 from public.tcg_printings p where p.card_id = c.id)
      and not exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.region is distinct from 'TW'));
  if bad is not null then raise exception '這些卡和核對時不同，整批不寫：%', bad; end if;
end $$;

with i as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select c.id, c.id, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/fit-in/400x400/' || a.product || '.jpg', 'https://www.tcgplayer.com/product/' || a.product, false, 'not-provided', 'ADR 0078 暫用日版卡圖（pokemon-tw-sc2-jp-art-20261229） stand-in:' || a.jp_card
  from sc2_art a join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(a.code || '-' || a.num)
  -- 已有任何卡圖（之後補上的台版圖，或這一批自己）就略過
  where not exists (select 1 from public.card_images x where x.card_id = c.id)
    and not exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.image_url is not null)
  on conflict do nothing returning 1
)
select count(*) inserted_images from i;

commit;
