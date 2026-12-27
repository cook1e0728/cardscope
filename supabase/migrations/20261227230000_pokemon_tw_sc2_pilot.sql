-- 台版「無極力量」SC2a 146–170、SC2b 145–172：台灣官方搜尋沒有列的 53 張 SR／HR／UR（ADR 0078）。
-- 只新增、可重跑；來源標 bulbapedia、data_status 為 pending（還沒看過實卡），沒有卡圖也沒有官方詳細頁網址。
-- 復原：supabase/rollback/20261227230000_pokemon_tw_sc2_pilot.down.sql。逐張依據：docs/evidence/curated/pokemon-tw-sc2-20261227/。
-- 避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

-- 台版卡號、稀有度、中文／日文／英文名、中文名取自哪張台灣官方卡、對應的日版卡（只記錄，不連結）
create temp table sc2_pilot (code text, num text, rarity text, name_zh text, name_ja text, name_en text, zh_card text, jp_card text) on commit drop;
insert into sc2_pilot values
  ('SC2a', '146', 'SR', '巴大蝶V', 'バタフリーV', 'Butterfree V', 'SC2a-002', 'S2a-071/070'),
  ('SC2a', '147', 'SR', '薩戮德V', 'ザルードV', 'Zarude V', 'SC2a-033', 'S3a-077/076'),
  ('SC2a', '148', 'SR', '暴噬龜V', 'カジリガメV', 'Drednaw V', 'SC2a-054', 'S3-102/100'),
  ('SC2a', '149', 'SR', '沙奈朵V', 'サーナイトV', 'Gardevoir V', 'SC2a-064', 'S2a-074/070'),
  ('SC2a', '150', 'SR', '伽勒爾 魔靈珊瑚V', 'ガラル サニゴーンV', 'Galarian Cursola V', 'SC2a-086', 'S3-103/100'),
  ('SC2a', '151', 'SR', '霜奶仙V', 'マホイップV', 'Alcremie V', 'SC2a-087', 'S3a-079/076'),
  ('SC2a', '152', 'SR', '叉字蝠V', 'クロバットV', 'Crobat V', 'SC2a-098', 'S3-105/100'),
  ('SC2a', '153', 'SR', '無極汰那V', 'ムゲンダイナV', 'Eternatus V', 'SC2a-119', 'S3-106/100'),
  ('SC2a', '154', 'SR', '大姐姐', 'おとなのおねえさん', 'Beauty', 'SC2a-138', 'S3a-083/076'),
  ('SC2a', '155', 'SR', '卡蕪', 'カブ', 'Kabu', 'SC2a-139', 'S2a-077/070'),
  ('SC2a', '156', 'SR', '聶梓', 'ネズ', 'Piers', 'SC2a-140', 'S3-109/100'),
  ('SC2a', '157', 'SR', '波普菈', 'ポプラ', 'Opal', 'SC2a-141', 'S3a-085/076'),
  ('SC2a', '158', 'HR', '巴大蝶VMAX', 'バタフリーVMAX', 'Butterfree VMAX', 'SC2a-003', 'S2a-079/070'),
  ('SC2a', '159', 'HR', '暴噬龜VMAX', 'カジリガメVMAX', 'Drednaw VMAX', 'SC2a-055', 'S3-111/100'),
  ('SC2a', '160', 'HR', '沙奈朵VMAX', 'サーナイトVMAX', 'Gardevoir VMAX', 'SC2a-065', 'S2a-081/070'),
  ('SC2a', '161', 'HR', '霜奶仙VMAX', 'マホイップVMAX', 'Alcremie VMAX', 'SC2a-088', 'S3a-086/076'),
  ('SC2a', '162', 'HR', '無極汰那VMAX', 'ムゲンダイナVMAX', 'Eternatus VMAX', 'SC2a-120', 'S3-112/100'),
  ('SC2a', '163', 'HR', '大姐姐', 'おとなのおねえさん', 'Beauty', 'SC2a-138', 'S3a-089/076'),
  ('SC2a', '164', 'HR', '卡蕪', 'カブ', 'Kabu', 'SC2a-139', 'S2a-082/070'),
  ('SC2a', '165', 'HR', '聶梓', 'ネズ', 'Piers', 'SC2a-140', 'S3-115/100'),
  ('SC2a', '166', 'HR', '波普菈', 'ポプラ', 'Opal', 'SC2a-141', 'S3a-091/076'),
  ('SC2a', '167', 'UR', '轟擂金剛猩', 'ゴリランダー', 'Rillaboom', 'S4a-008', 'S2a-084/070'),
  ('SC2a', '168', 'UR', '智揮猩', 'ヤレユータン', 'Oranguru', 'S4a-147', 'S3a-092/076'),
  ('SC2a', '169', 'UR', '奇異罐頭', '妖しいカンヅメ', 'Suspicious Food Tin', 'SC2a-132', 'S2a-085/070'),
  ('SC2a', '170', 'UR', '大陽傘', 'ビッグパラソル', 'Big Parasol', 'SC2a-136', 'S2a-086/070'),
  ('SC2b', '145', 'SR', '黑魯加V', 'ヘルガーV', 'Houndoom V', 'SC2b-006', 'S3-101/100'),
  ('SC2b', '146', 'SR', '焚焰蚣V', 'マルヤクデV', 'Centiskorch V', 'SC2b-020', 'S2a-072/070'),
  ('SC2b', '147', 'SR', '電龍V', 'デンリュウV', 'Ampharos V', 'SC2b-029', 'S3a-078/076'),
  ('SC2b', '148', 'SR', '鍬農炮蟲V', 'クワガノンV', 'Vikavolt V', 'SC2b-038', 'S2a-073/070'),
  ('SC2b', '149', 'SR', '超甲狂犀V', 'ドサイドンV', 'Rhyperior V', 'SC2b-064', 'S3-104/100'),
  ('SC2b', '150', 'SR', '巨炭山V', 'セキタンザンV', 'Coalossal V', 'SC2b-073', 'S3a-080/076'),
  ('SC2b', '151', 'SR', '八爪武師V', 'オトスパスV', 'Grapploct V', 'SC2b-075', 'S2a-075/070'),
  ('SC2b', '152', 'SR', '大鋼蛇V', 'ハガネールV', 'Steelix V', 'SC2b-078', 'S3a-081/076'),
  ('SC2b', '153', 'SR', '巨鉗螳螂V', 'ハッサムV', 'Scizor V', 'SC2b-079', 'S3-107/100'),
  ('SC2b', '154', 'SR', '伽勒爾 泥巴魚V', 'ガラル マッギョV', 'Galarian Stunfisk V', 'SC2b-096', 'S2a-076/070'),
  ('SC2b', '155', 'SR', '暴飛龍V', 'ボーマンダV', 'Salamence V', 'SC2b-113', 'S3-108/100'),
  ('SC2b', '156', 'SR', '波克基斯V', 'トゲキッスV', 'Togekiss V', 'SC2b-119', 'S3a-082/076'),
  ('SC2b', '157', 'SR', '歐尼奧', 'オニオン', 'Allister', 'SC2b-137', 'S3a-084/076'),
  ('SC2b', '158', 'SR', '寶可夢培育家的育成', 'ポケモンブリーダーの育成', 'Pokémon Breeder''s Nurturing', 'SC2b-139', 'S2a-078/070'),
  ('SC2b', '159', 'SR', '洛茲', 'ローズ', 'Rose', 'SC2b-140', 'S3-110/100'),
  ('SC2b', '160', 'HR', '焚焰蚣VMAX', 'マルヤクデVMAX', 'Centiskorch VMAX', 'SC2b-021', 'S2a-080/070'),
  ('SC2b', '161', 'HR', '巨炭山VMAX', 'セキタンザンVMAX', 'Coalossal VMAX', 'SC2b-074', 'S3a-087/076'),
  ('SC2b', '162', 'HR', '巨鉗螳螂VMAX', 'ハッサムVMAX', 'Scizor VMAX', 'SC2b-080', 'S3-113/100'),
  ('SC2b', '163', 'HR', '暴飛龍VMAX', 'ボーマンダVMAX', 'Salamence VMAX', 'SC2b-114', 'S3-114/100'),
  ('SC2b', '164', 'HR', '波克基斯VMAX', 'トゲキッスVMAX', 'Togekiss VMAX', 'SC2b-120', 'S3a-088/076'),
  ('SC2b', '165', 'HR', '歐尼奧', 'オニオン', 'Allister', 'SC2b-137', 'S3a-090/076'),
  ('SC2b', '166', 'HR', '寶可夢培育家的育成', 'ポケモンブリーダーの育成', 'Pokémon Breeder''s Nurturing', 'SC2b-139', 'S2a-083/070'),
  ('SC2b', '167', 'HR', '洛茲', 'ローズ', 'Rose', 'SC2b-140', 'S3-116/100'),
  ('SC2b', '168', 'UR', '巨炭山', 'セキタンザン', 'Coalossal', 'S4a-096', 'S3-117/100'),
  ('SC2b', '169', 'UR', '渦輪修正檔', 'ターボパッチ', 'Turbo Patch', 'SC2b-132', 'S3-118/100'),
  ('SC2b', '170', 'UR', '英雄獎牌', '英雄のメダル', 'Hero''s Medal', 'SC2b-135', 'S3a-093/076'),
  ('SC2b', '171', 'UR', '堅韌斗篷', 'タフネスマント', 'Cape of Toughness', 'SC2b-136', 'S3a-094/076'),
  ('SC2b', '172', 'UR', '捕獲能量', 'キャプチャーエネルギー', 'Capture Energy', 'S4a-188', 'S3-119/100');

-- 放錯庫、系列狀態和盤點時不同、中文名和站上官方卡不同、卡號或 id 已被別的資料占用：一律停，不寫入。
do $$
declare bad text;
begin
  if to_regclass('public.tcg_cards') is null or to_regclass('public.tcg_canonical_cards') is null then
    raise exception '這不是 CardScope 主庫';
  end if;
  select string_agg(w.code || '=' || w.n, ', ') into bad
  from (select x.code, x.want, (select count(*) from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
      where s.id = 'pokemon-tcgdex-tw-' || lower(x.code) and s.game_id = 'pokemon' and s.region = 'TW'
        and c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-sc2-pilot-20261227') n
    from (values ('SC2a', 145), ('SC2b', 144), ('SC2D', 157)) x(code, want)) w
  where w.n <> w.want;
  if bad is not null then raise exception '放錯庫，或 SC2 系列張數和盤點時不同（應為 145／144／157）：%', bad; end if;
  if (select count(*) from public.tcg_rarities where game_id = 'pokemon' and rarity_code in ('SR', 'HR', 'UR') and rarity_tier is not null) <> 3 then
    raise exception '稀有度表缺 SR／HR／UR';
  end if;
  select string_agg(p.code || '-' || p.num, ', ') into bad from sc2_pilot p
  where not exists (select 1 from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
    where s.game_id = 'pokemon' and s.region = 'TW' and s.official_code = split_part(p.zh_card, '-', 1)
      and c.official_card_number = split_part(p.zh_card, '-', 2) and replace(c.name_zh, ' ', '') = replace(p.name_zh, ' ', ''));
  if bad is not null then raise exception '中文名和站上的台灣官方卡不同：%', bad; end if;
  -- 總張數對不代表卡號沒被占用。卡號先比照 normalizeExactPart（NFKC、小寫、去空白），再去掉本系列代碼前綴、分母與前導零；
  -- 號碼欄沒有數字就看 provider_id。卡片和版本各查一次。上線前檢查 docs/evidence/curated/pokemon-tw-sc2-20261227/preflight.sql 用同一段條件，要一起改。
  select string_agg(distinct p.code || '-' || p.num, ', ') into bad from sc2_pilot p
  join (
    select r.*, v.code, ltrim(substring(regexp_replace(
        lower(regexp_replace(normalize(case when normalize(r.num, NFKC) ~ '[0-9]' then r.num else r.provider_id end, NFKC), '[[:space:]]+', '', 'g')),
        '^.*' || v.code || '(?=[^0-9a-z]*[0-9])', '') from '[0-9]+'), '0') bare
    from (
      select 'tcg_cards' source_table, c.id card_id, c.series_id, null::text card_series_id, null::text set_code, c.official_card_number num, c.provider_id, c.source, c.metadata
        from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-sc2a', 'pokemon-tcgdex-tw-sc2b')
      union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
        t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
    ) r cross join (values ('sc2a'), ('sc2b')) v(code)
    where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
  ) x on x.code = lower(p.code) and x.bare = p.num
  where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-sc2-pilot-20261227';
  if bad is not null then raise exception '已有同號的卡或版本：%', bad; end if;
  select string_agg(c.id, ', ') into bad from sc2_pilot p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-sc2-pilot-20261227' or c.source is distinct from 'bulbapedia';
  if bad is not null then raise exception '已有同 id 的別張卡：%', bad; end if;
  select string_agg(k.id, ', ') into bad from sc2_pilot p join public.tcg_canonical_cards k on k.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.tcg_cards c where c.id = k.id);
  if bad is not null then raise exception '已有同 id 的作品列，但沒有這一批的卡：%', bad; end if;
end $$;

with c as (
  insert into public.tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, rarity, rarity_tier, name_zh, name_ja, name_en, aliases, search_text, source, data_status, metadata)
  select 'pokemon-curated-tw-' || lower(code || '-' || num), 'pokemon-curated-tw-' || lower(code || '-' || num), 'pokemon', 'pokemon-tcgdex-tw-' || lower(code), code || '-' || num, num,
    p.rarity, r.rarity_tier, name_zh, name_ja, name_en, array[code || '-' || num], concat_ws(' ', name_zh, num, code || '-' || num, lower(code) || num, name_ja, name_en), 'bulbapedia', 'pending',
    jsonb_build_object('curatedBatch', 'pokemon-tw-sc2-pilot-20261227', 'referenceUrl', 'https://bulbapedia.bulbagarden.net/wiki/Infinite_Power_(ATCG)', 'nameZhOfficialCard', zh_card, 'jpCounterpart', jp_card)
  from sc2_pilot p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  -- 先排除已有的卡：寫入前的觸發器在 on conflict 略過時仍會改作品列。
  where not exists (select 1 from public.tcg_cards x where x.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num))
  on conflict (id) do nothing returning id
), i as (
  -- source_url 留空：卡片頁會把這個網址寫成「官方卡表」，這批不是官方來源。
  insert into public.tcg_printings (card_id, series_id, provider_id, region, language, source_locale, local_set_code, local_card_number, rarity, rarity_code, rarity_label, source, data_status, image_rights_status, image_rehost_required, metadata)
  select 'pokemon-curated-tw-' || lower(code || '-' || num), 'pokemon-tcgdex-tw-' || lower(code), code || '-' || num, 'TW', 'zh-Hant-TW', 'zh-Hant-TW', code, num,
    p.rarity, p.rarity, r.rarity_label, 'bulbapedia', 'pending', 'not-provided', false,
    -- 卡片頁與卡牆看 officialListing 顯示「非官方卡號，待確認」；看到實卡後拿掉這個鍵，並把 data_status 改成 verified。
    jsonb_build_object('curatedBatch', 'pokemon-tw-sc2-pilot-20261227', 'officialListing', 'tw-not-listed')
  from sc2_pilot p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  on conflict do nothing returning card_id
)
select (select count(*) from c) inserted_cards, (select count(*) from i) inserted_printings;

do $$ begin
  if (select count(*) from sc2_pilot p
      join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num) and c.metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227'
      join public.tcg_printings t on t.card_id = c.id and t.source = 'bulbapedia' and t.local_card_number = p.num and t.rarity_code = p.rarity) <> 53
    or (select count(*) from public.tcg_cards where metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227') <> 53 then
    raise exception '寫入後不是正好 53 張卡、53 筆版本，全部退回';
  end if;
end $$;

commit;
