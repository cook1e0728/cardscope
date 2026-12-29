-- 台版舊彈大獎卡第一批 179 張（S12 11、S12a 4、S11 27、S11a 26、S10a 28、S10b 20、S10P 21、S10D 21、S4 21）：台灣官方搜尋沒有列的卡，並暫用同一張卡的日版圖（ADR 0078）。
-- 只新增、可重跑（第二次卡片、版本、圖片都是 0 筆），不動既有的卡。台日同號是推定：source 標 tcgplayer（日版資料），data_status 為 pending，畫面標「非官方卡號，待確認」與「暫用日版卡圖」。
-- 會標示日版圖的程式在 PR #333 已上線，這份可以直接套用。先跑 docs/evidence/curated/pokemon-tw-secret-batch1-20261229/preflight.sql。
-- 復原：supabase/rollback/20261229150000_pokemon_tw_secret_batch1.down.sql；只撤圖用 20261229150000_pokemon_tw_secret_batch1.images.down.sql。逐張依據：docs/evidence/curated/pokemon-tw-secret-batch1-20261229/cards.csv。
-- 避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

-- 台版卡號、稀有度、中文／日文／英文名、中文名取自哪張台灣官方卡、對應的日版卡（只記錄，不連結）、TCGplayer 日版商品編號
create temp table tw_secret (code text, num text, rarity text, name_zh text, name_ja text, name_en text, zh_card text, jp_card text, product text) on commit drop;
insert into tw_secret values
  ('S12', '115', 'HR', '雷吉艾勒奇VMAX', 'レジエレキVMAX', 'Regieleki VMAX', 'S12-034', 'S12-115/098', '570173'),
  ('S12', '116', 'HR', '未知圖騰VSTAR', 'アンノーンVSTAR', 'Unown VSTAR', 'S12-036', 'S12-116/098', '570174'),
  ('S12', '117', 'HR', '雷吉鐸拉戈VSTAR', 'レジドラゴVSTAR', 'Regidrago VSTAR', 'S12-077', 'S12-117/098', '570175'),
  ('S12', '118', 'HR', '洛奇亞VSTAR', 'ルギアVSTAR', 'Lugia VSTAR', 'S12-080', 'S12-118/098', '570176'),
  ('S12', '119', 'HR', '工人', 'さぎょういん', 'Worker', 'S12-111', 'S12-119/098', '570177'),
  ('S12', '120', 'HR', '神代', 'ジンダイ', 'Brandon', 'S12-112', 'S12-120/098', '570178'),
  ('S12', '121', 'HR', '小菘', 'スズナ', 'Candice', 'S12-113', 'S12-121/098', '570179'),
  ('S12', '122', 'HR', '阿渡', 'ワタル', 'Lance', 'S12-114', 'S12-122/098', '570180'),
  ('S12', '123', 'UR', '洛奇亞VSTAR', 'ルギアVSTAR', 'Lugia VSTAR', 'S12-080', 'S12-123/098', '570181'),
  ('S12', '124', 'UR', '葉隱披風', '葉隠れポンチョ', 'Leafy Camo Poncho', 'S12a-147', 'S12-124/098', '570182'),
  ('S12', '125', 'UR', '大嘴沼澤', '大口の沼', 'Gapejaw Bog', 'S10D-067', 'S12-125/098', '570183'),
  ('S12a', '259', 'UR', '起源帕路奇亞VSTAR', 'オリジンパルキアVSTAR', 'Origin Forme Palkia VSTAR', 'S12a-028', 'S12a-259/172', '571789'),
  ('S12a', '260', 'UR', '起源帝牙盧卡VSTAR', 'オリジンディアルガVSTAR', 'Origin Forme Dialga VSTAR', 'S12a-101', 'S12a-260/172', '571790'),
  ('S12a', '261', 'UR', '騎拉帝納VSTAR', 'ギラティナVSTAR', 'Giratina VSTAR', 'S12a-111', 'S12a-261/172', '571791'),
  ('S12a', '262', 'UR', '阿爾宙斯VSTAR', 'アルセウスVSTAR', 'Arceus VSTAR', 'S12a-127', 'S12a-262/172', '571792'),
  ('S11', '101', 'SR', '妖火紅狐V', 'マフォクシーV', 'Delphox V', 'S11-017', 'S11-101/100', '570032'),
  ('S11', '102', 'SR', '酋雷姆V', 'キュレムV', 'Kyurem V', 'S11-029', 'S11-102/100', '570033'),
  ('S11', '103', 'SR', '洛托姆V', 'ロトムV', 'Rotom V', 'S11-037', 'S11-103/100', '570034'),
  ('S11', '104', 'SR', '洛托姆V', 'ロトムV', 'Rotom V', 'S11-037', 'S11-104/100', '570035'),
  ('S11', '105', 'SR', '化石翼龍V', 'プテラV', 'Aerodactyl V', 'S11-056', 'S11-105/100', '570036'),
  ('S11', '106', 'SR', '化石翼龍V', 'プテラV', 'Aerodactyl V', 'S11-056', 'S11-106/100', '570037'),
  ('S11', '107', 'SR', '龍王蠍V', 'ドラピオンV', 'Drapion V', 'S11-066', 'S11-107/100', '570038'),
  ('S11', '108', 'SR', '伽勒爾 喵頭目V', 'ガラル ニャイキングV', 'Galarian Perrserker V', 'S11-079', 'S11-108/100', '570039'),
  ('S11', '109', 'SR', '伽勒爾 喵頭目V', 'ガラル ニャイキングV', 'Galarian Perrserker V', 'S11-079', 'S11-109/100', '570040'),
  ('S11', '110', 'SR', '騎拉帝納V', 'ギラティナV', 'Giratina V', 'S11-080', 'S11-110/100', '570041'),
  ('S11', '111', 'SR', '騎拉帝納V', 'ギラティナV', 'Giratina V', 'S11-080', 'S11-111/100', '570042'),
  ('S11', '112', 'SR', '大比鳥V', 'ピジョットV', 'Pidgeot V', 'S11-082', 'S11-112/100', '570043'),
  ('S11', '113', 'SR', '阿克羅瑪的實驗', 'アクロマの実験', 'Colress''s Experiment', 'S11-095', 'S11-113/100', '570044'),
  ('S11', '114', 'SR', '千金小姐', 'おじょうさま', 'Lady', 'S11-096', 'S11-114/100', '570045'),
  ('S11', '115', 'SR', '捩木', 'ネジキ', 'Thorton', 'S11-097', 'S11-115/100', '570046'),
  ('S11', '116', 'SR', '梅麗莎', 'メリッサ', 'Fantina', 'S11-098', 'S11-116/100', '570047'),
  ('S11', '117', 'HR', '酋雷姆VMAX', 'キュレムVMAX', 'Kyurem VMAX', 'S11-030', 'S11-117/100', '570049'),
  ('S11', '118', 'HR', '化石翼龍VSTAR', 'プテラVSTAR', 'Aerodactyl VSTAR', 'S11-057', 'S11-118/100', '570048'),
  ('S11', '119', 'HR', '龍王蠍VSTAR', 'ドラピオンVSTAR', 'Drapion VSTAR', 'S11-067', 'S11-119/100', '570050'),
  ('S11', '120', 'HR', '騎拉帝納VSTAR', 'ギラティナVSTAR', 'Giratina VSTAR', 'S11-081', 'S11-120/100', '570051'),
  ('S11', '121', 'HR', '阿克羅瑪的實驗', 'アクロマの実験', 'Colress''s Experiment', 'S11-095', 'S11-121/100', '570052'),
  ('S11', '122', 'HR', '千金小姐', 'おじょうさま', 'Lady', 'S11-096', 'S11-122/100', '570053'),
  ('S11', '123', 'HR', '捩木', 'ネジキ', 'Thorton', 'S11-097', 'S11-123/100', '570054'),
  ('S11', '124', 'HR', '梅麗莎', 'メリッサ', 'Fantina', 'S11-098', 'S11-124/100', '570055'),
  ('S11', '125', 'UR', '騎拉帝納VSTAR', 'ギラティナVSTAR', 'Giratina VSTAR', 'S11-081', 'S11-125/100', '570056'),
  ('S11', '126', 'UR', '放逐吸塵器', 'ロストスイーパー', 'Lost Vacuum', 'S11-093', 'S11-126/100', '570057'),
  ('S11', '127', 'UR', '崩塌的競技場', '崩れたスタジアム', 'Collapsed Stadium', 'S9-098', 'S11-127/100', '570058'),
  ('S11a', '069', 'CHR', '長尾火狐', 'テールナー', 'Braixen', 'S11a-017', 'S11a-069/068', '570832'),
  ('S11a', '070', 'CHR', '美納斯', 'ミロカロス', 'Milotic', 'S11a-028', 'S11a-070/068', '570833'),
  ('S11a', '071', 'CHR', '迷唇姐', 'ルージュラ', 'Jynx', 'S11a-034', 'S11a-071/068', '570834'),
  ('S11a', '072', 'CHR', '沙奈朵', 'サーナイト', 'Gardevoir', 'S11a-038', 'S11a-072/068', '570835'),
  ('S11a', '073', 'CHR', '圖圖犬', 'ドーブル', 'Smeargle', 'S11a-054', 'S11a-073/068', '570836'),
  ('S11a', '074', 'CHR', '七夕青鳥', 'チルタリス', 'Altaria', 'S11a-057', 'S11a-074/068', '570837'),
  ('S11a', '075', 'SR', '君主蛇V', 'ジャローダV', 'Serperior V', 'S11a-005', 'S11a-075/068', '570838'),
  ('S11a', '076', 'SR', '萊希拉姆V', 'レシラムV', 'Reshiram V', 'S11a-015', 'S11a-076/068', '570839'),
  ('S11a', '077', 'SR', '阿羅拉 六尾V', 'アローラ ロコンV', 'Alolan Vulpix V', 'S11a-022', 'S11a-077/068', '570840'),
  ('S11a', '078', 'SR', '大嘴娃V', 'クチートV', 'Mawile V', 'S11a-039', 'S11a-078/068', '570841'),
  ('S11a', '079', 'SR', '瑪機雅娜V', 'マギアナV', 'Magearna V', 'S11a-051', 'S11a-079/068', '570842'),
  ('S11a', '080', 'SR', '鳳王V', 'ホウオウV', 'Ho-Oh V', 'S11a-055', 'S11a-080/068', '570843'),
  ('S11a', '081', 'SR', '莎莉娜', 'セレナ', 'Serena', 'S11a-064', 'S11a-081/068', '570844'),
  ('S11a', '082', 'SR', '長袖和服少女', 'ふりそで', 'Furisode Girl', 'S11a-065', 'S11a-082/068', '570845'),
  ('S11a', '083', 'SR', '米可利', 'ミクリ', 'Wallace', 'S11a-066', 'S11a-083/068', '570846'),
  ('S11a', '084', 'CSR', '君主蛇V', 'ジャローダV', 'Serperior V', 'S11a-005', 'S11a-084/068', '570847'),
  ('S11a', '085', 'CSR', '大嘴娃V', 'クチートV', 'Mawile V', 'S11a-039', 'S11a-085/068', '570848'),
  ('S11a', '086', 'HR', '君主蛇VSTAR', 'ジャローダVSTAR', 'Serperior VSTAR', 'S11a-006', 'S11a-086/068', '570849'),
  ('S11a', '087', 'HR', '阿羅拉 六尾VSTAR', 'アローラ ロコンVSTAR', 'Alolan Vulpix VSTAR', 'S11a-023', 'S11a-087/068', '570850'),
  ('S11a', '088', 'HR', '大嘴娃VSTAR', 'クチートVSTAR', 'Mawile VSTAR', 'S11a-040', 'S11a-088/068', '570851'),
  ('S11a', '089', 'HR', '莎莉娜', 'セレナ', 'Serena', 'S11a-064', 'S11a-089/068', '570852'),
  ('S11a', '090', 'HR', '長袖和服少女', 'ふりそで', 'Furisode Girl', 'S11a-065', 'S11a-090/068', '570853'),
  ('S11a', '091', 'HR', '米可利', 'ミクリ', 'Wallace', 'S11a-066', 'S11a-091/068', '570854'),
  ('S11a', '092', 'UR', '君主蛇VSTAR', 'ジャローダVSTAR', 'Serperior VSTAR', 'S11a-006', 'S11a-092/068', '570855'),
  ('S11a', '093', 'UR', '能量轉移', 'エネルギーつけかえ', 'Energy Switch', 'S11a-059', 'S11a-093/068', '570856'),
  ('S11a', '094', 'UR', 'V防守能量', 'Vガードエネルギー', 'V Guard Energy', 'S11a-068', 'S11a-094/068', '570857'),
  ('S10a', '072', 'CHR', '派拉斯特', 'パラセクト', 'Parasect', 'S10a-002', 'S10a-072/071', '570735'),
  ('S10a', '073', 'CHR', '皮卡丘', 'ピカチュウ', 'Pikachu', 'S10a-014', 'S10a-073/071', '570736'),
  ('S10a', '074', 'CHR', '耿鬼', 'ゲンガー', 'Gengar', 'S10a-023', 'S10a-074/071', '570737'),
  ('S10a', '075', 'CHR', '洗翠 風速狗', 'ヒスイ ウインディ', 'Hisuian Arcanine', 'S10a-033', 'S10a-075/071', '570738'),
  ('S10a', '076', 'CHR', '花岩怪', 'ミカルゲ', 'Spiritomb', 'S10a-047', 'S10a-076/071', '570739'),
  ('S10a', '077', 'CHR', '卡比獸', 'カビゴン', 'Snorlax', 'S10a-058', 'S10a-077/071', '570740'),
  ('S10a', '078', 'SR', '洗翠 頑皮雷彈V', 'ヒスイ マルマインV', 'Hisuian Electrode V', 'S10a-003', 'S10a-078/071', '570741'),
  ('S10a', '079', 'SR', '自爆磁怪V', 'ジバコイルV', 'Magnezone V', 'S10a-016', 'S10a-079/071', '570742'),
  ('S10a', '080', 'SR', '眷戀雲V', 'ラブトロスV', 'Enamorus V', 'S10a-031', 'S10a-080/071', '570743'),
  ('S10a', '081', 'SR', '艾路雷朵V', 'エルレイドV', 'Gallade V', 'S10a-040', 'S10a-081/071', '570744'),
  ('S10a', '082', 'SR', '洗翠 黏美龍V', 'ヒスイ ヌメルゴンV', 'Hisuian Goodra V', 'S10a-056', 'S10a-082/071', '570745'),
  ('S10a', '083', 'SR', '洗翠 索羅亞克V', 'ヒスイ ゾロアークV', 'Hisuian Zoroark V', 'S10a-061', 'S10a-083/071', '570746'),
  ('S10a', '084', 'SR', '望羅', 'ウォロ', 'Volo', 'S10a-067', 'S10a-084/071', '570747'),
  ('S10a', '085', 'SR', '阿芒', 'ススキ', 'Iscan', 'S10a-068', 'S10a-085/071', '570748'),
  ('S10a', '086', 'SR', '火夏', 'ヒナツ', 'Arezu', 'S10a-069', 'S10a-086/071', '570749'),
  ('S10a', '087', 'SR', '野賊三姐妹', '野盗三姉妹', 'Miss Fortune Sisters', 'S10a-070', 'S10a-087/071', '570750'),
  ('S10a', '088', 'CSR', '眷戀雲V', 'ラブトロスV', 'Enamorus V', 'S10a-031', 'S10a-088/071', '570751'),
  ('S10a', '089', 'CSR', '艾路雷朵V', 'エルレイドV', 'Gallade V', 'S10a-040', 'S10a-089/071', '570752'),
  ('S10a', '090', 'HR', '自爆磁怪VSTAR', 'ジバコイルVSTAR', 'Magnezone VSTAR', 'S10a-017', 'S10a-090/071', '570753'),
  ('S10a', '091', 'HR', '洗翠 黏美龍VSTAR', 'ヒスイ ヌメルゴンVSTAR', 'Hisuian Goodra VSTAR', 'S10a-057', 'S10a-091/071', '570754'),
  ('S10a', '092', 'HR', '洗翠 索羅亞克VSTAR', 'ヒスイ ゾロアークVSTAR', 'Hisuian Zoroark VSTAR', 'S10a-062', 'S10a-092/071', '570755'),
  ('S10a', '093', 'HR', '望羅', 'ウォロ', 'Volo', 'S10a-067', 'S10a-093/071', '570756'),
  ('S10a', '094', 'HR', '阿芒', 'ススキ', 'Iscan', 'S10a-068', 'S10a-094/071', '570757'),
  ('S10a', '095', 'HR', '火夏', 'ヒナツ', 'Arezu', 'S10a-069', 'S10a-095/071', '570758'),
  ('S10a', '096', 'HR', '野賊三姐妹', '野盗三姉妹', 'Miss Fortune Sisters', 'S10a-070', 'S10a-096/071', '570759'),
  ('S10a', '097', 'UR', '洗翠 索羅亞克VSTAR', 'ヒスイ ゾロアークVSTAR', 'Hisuian Zoroark VSTAR', 'S10a-062', 'S10a-097/071', '570760'),
  ('S10a', '098', 'UR', '暗黑修正檔', 'ダークパッチ', 'Dark Patch', 'S12a-135', 'S10a-098/071', '570761'),
  ('S10a', '099', 'UR', '災禍箱', '災いの箱', 'Box of Disaster', 'S10a-066', 'S10a-099/071', '570762'),
  ('S10b', '072', 'SR', '阿羅拉 椰蛋樹V', 'アローラ ナッシーV', 'Alolan Exeggutor V', 'S10b-005', 'S10b-072/071', '576659'),
  ('S10b', '073', 'SR', '超夢V', 'ミュウツーV', 'Mewtwo V', 'S10b-030', 'S10b-073/071', '576709'),
  ('S10b', '074', 'SR', '超夢V', 'ミュウツーV', 'Mewtwo V', 'S10b-030', 'S10b-074/071', '576708'),
  ('S10b', '075', 'SR', '修建老匠V', 'ローブシンV', 'Conkeldurr V', 'S10b-040', 'S10b-075/071', '576682'),
  ('S10b', '076', 'SR', '修建老匠V', 'ローブシンV', 'Conkeldurr V', 'S10b-040', 'S10b-076/071', '576683'),
  ('S10b', '077', 'SR', '美錄梅塔V', 'メルメタルV', 'Melmetal V', 'S10b-047', 'S10b-077/071', '576703'),
  ('S10b', '078', 'SR', '快龍V', 'カイリューV', 'Dragonite V', 'S10b-049', 'S10b-078/071', '576686'),
  ('S10b', '079', 'SR', '請假王V', 'ケッキングV', 'Slaking V', 'S10b-059', 'S10b-079/071', '576730'),
  ('S10b', '080', 'SR', '坎迪拉', 'キャンデラ', 'Candela', 'S10b-068', 'S10b-080/071', '576676'),
  ('S10b', '081', 'SR', '史帕克', 'スパーク', 'Spark', 'S10b-069', 'S10b-081/071', '576737'),
  ('S10b', '083', 'SR', '布蘭雪', 'ブランシェ', 'Blanche', 'S10b-070', 'S10b-083/071', '576669'),
  ('S10b', '084', 'HR', '超夢VSTAR', 'ミュウツーVSTAR', 'Mewtwo VSTAR', 'S10b-031', 'S10b-084/071', '576711'),
  ('S10b', '085', 'HR', '美錄梅塔VMAX', 'メルメタルVMAX', 'Melmetal VMAX', 'S10b-048', 'S10b-085/071', '576705'),
  ('S10b', '086', 'HR', '快龍VSTAR', 'カイリューVSTAR', 'Dragonite VSTAR', 'S10b-050', 'S10b-086/071', '576688'),
  ('S10b', '087', 'HR', '坎迪拉', 'キャンデラ', 'Candela', 'S10b-068', 'S10b-087/071', '576675'),
  ('S10b', '088', 'HR', '史帕克', 'スパーク', 'Spark', 'S10b-069', 'S10b-088/071', '576736'),
  ('S10b', '090', 'HR', '布蘭雪', 'ブランシェ', 'Blanche', 'S10b-070', 'S10b-090/071', '576668'),
  ('S10b', '091', 'UR', '超夢VSTAR', 'ミュウツーVSTAR', 'Mewtwo VSTAR', 'S10b-031', 'S10b-091/071', '576712'),
  ('S10b', '092', 'UR', '孵化器', 'ふかそうち', 'Egg Incubator', 'S10b-065', 'S10b-092/071', '576691'),
  ('S10b', '093', 'UR', '誘餌模組', 'ルアーモジュール', 'Lure Module', 'S10b-067', 'S10b-093/071', '576699'),
  ('S10P', '068', 'SR', '大針蜂V', 'スピアーV', 'Beedrill V', 'S10P-001', 'S10P-068/067', '569911'),
  ('S10P', '069', 'SR', '大針蜂V', 'スピアーV', 'Beedrill V', 'S10P-001', 'S10P-069/067', '569912'),
  ('S10P', '070', 'SR', '起源帕路奇亞V', 'オリジンパルキアV', 'Origin Forme Palkia V', 'S10P-022', 'S10P-070/067', '569913'),
  ('S10P', '071', 'SR', '起源帕路奇亞V', 'オリジンパルキアV', 'Origin Forme Palkia V', 'S10P-022', 'S10P-071/067', '569914'),
  ('S10P', '072', 'SR', '席多藍恩V', 'ヒードランV', 'Heatran V', 'S10P-014', 'S10P-072/067', '569915'),
  ('S10P', '073', 'SR', '劈斧螳螂V', 'バサギリV', 'Kleavor V', 'S10P-040', 'S10P-073/067', '569916'),
  ('S10P', '074', 'SR', '洗翠 大狃拉V', 'ヒスイ オオニューラV', 'Hisuian Sneasler V', 'S10P-044', 'S10P-074/067', '569917'),
  ('S10P', '075', 'SR', '洗翠 大狃拉V', 'ヒスイ オオニューラV', 'Hisuian Sneasler V', 'S10P-044', 'S10P-075/067', '569918'),
  ('S10P', '076', 'SR', '智揮猩V', 'ヤレユータンV', 'Oranguru V', 'S10P-058', 'S10P-076/067', '569919'),
  ('S10P', '077', 'SR', '珠貝', 'カイ', 'Irida', 'S10P-064', 'S10P-077/067', '569920'),
  ('S10P', '078', 'SR', '查克洛', 'ザクロ', 'Grant', 'S10P-065', 'S10P-078/067', '569921'),
  ('S10P', '079', 'SR', '曉白', 'タイサイ', 'Choy', 'S10P-066', 'S10P-079/067', '569922'),
  ('S10P', '080', 'HR', '席多藍恩VMAX', 'ヒードランVMAX', 'Heatran VMAX', 'S10P-015', 'S10P-080/067', '569923'),
  ('S10P', '081', 'HR', '起源帕路奇亞VSTAR', 'オリジンパルキアVSTAR', 'Origin Forme Palkia VSTAR', 'S10P-023', 'S10P-081/067', '569924'),
  ('S10P', '082', 'HR', '劈斧螳螂VSTAR', 'バサギリVSTAR', 'Kleavor VSTAR', 'S10P-041', 'S10P-082/067', '569925'),
  ('S10P', '083', 'HR', '珠貝', 'カイ', 'Irida', 'S10P-064', 'S10P-083/067', '569926'),
  ('S10P', '084', 'HR', '查克洛', 'ザクロ', 'Grant', 'S10P-065', 'S10P-084/067', '569927'),
  ('S10P', '085', 'HR', '曉白', 'タイサイ', 'Choy', 'S10P-066', 'S10P-085/067', '569928'),
  ('S10P', '086', 'UR', '起源帕路奇亞VSTAR', 'オリジンパルキアVSTAR', 'Origin Forme Palkia VSTAR', 'S10P-023', 'S10P-086/067', '569929'),
  ('S10P', '087', 'UR', '神奧神殿', 'シンオウ神殿', 'Temple of Sinnoh', 'S10P-067', 'S10P-087/067', '569930'),
  ('S10P', '088', 'UR', '雙重渦輪能量', 'ダブルターボエネルギー', 'Double Turbo Energy', 'S9-100', 'S10P-088/067', '569931'),
  ('S10D', '068', 'SR', '洗翠 裙兒小姐V', 'ヒスイ ドレディアV', 'Hisuian Lilligant V', 'S10D-007', 'S10D-068/067', '569823'),
  ('S10D', '069', 'SR', '洗翠 裙兒小姐V', 'ヒスイ ドレディアV', 'Hisuian Lilligant V', 'S10D-007', 'S10D-069/067', '569824'),
  ('S10D', '070', 'SR', '倫琴貓V', 'レントラーV', 'Luxray V', 'S10D-021', 'S10D-070/067', '569825'),
  ('S10D', '071', 'SR', '基拉祈V', 'ジラーチV', 'Jirachi V', 'S10D-025', 'S10D-071/067', '569826'),
  ('S10D', '072', 'SR', '怪力V', 'カイリキーV', 'Machamp V', 'S10D-032', 'S10D-072/067', '569827'),
  ('S10D', '073', 'SR', '怪力V', 'カイリキーV', 'Machamp V', 'S10D-032', 'S10D-073/067', '569828'),
  ('S10D', '074', 'SR', '起源帝牙盧卡V', 'オリジンディアルガV', 'Origin Forme Dialga V', 'S10D-048', 'S10D-074/067', '569829'),
  ('S10D', '075', 'SR', '起源帝牙盧卡V', 'オリジンディアルガV', 'Origin Forme Dialga V', 'S10D-048', 'S10D-075/067', '569830'),
  ('S10D', '076', 'SR', '詭角鹿V', 'アヤシシV', 'Wyrdeer V', 'S10D-059', 'S10D-076/067', '569831'),
  ('S10D', '077', 'SR', '剛石', 'セキ', 'Adaman', 'S10D-064', 'S10D-077/067', '569832'),
  ('S10D', '078', 'SR', '菜種的活力', 'ナタネの活気', 'Gardenia''s Vigor', 'S10D-065', 'S10D-078/067', '569833'),
  ('S10D', '079', 'SR', '貝里菈', 'ペリーラ', 'Zisu', 'S10D-066', 'S10D-079/067', '569834'),
  ('S10D', '080', 'HR', '洗翠 裙兒小姐VSTAR', 'ヒスイ ドレディアVSTAR', 'Hisuian Lilligant VSTAR', 'S10D-008', 'S10D-080/067', '569835'),
  ('S10D', '081', 'HR', '怪力VMAX', 'カイリキーVMAX', 'Machamp VMAX', 'S10D-033', 'S10D-081/067', '569836'),
  ('S10D', '082', 'HR', '起源帝牙盧卡VSTAR', 'オリジンディアルガVSTAR', 'Origin Forme Dialga VSTAR', 'S10D-049', 'S10D-082/067', '569837'),
  ('S10D', '083', 'HR', '剛石', 'セキ', 'Adaman', 'S10D-064', 'S10D-083/067', '569838'),
  ('S10D', '084', 'HR', '菜種的活力', 'ナタネの活気', 'Gardenia''s Vigor', 'S10D-065', 'S10D-084/067', '569839'),
  ('S10D', '085', 'HR', '貝里菈', 'ペリーラ', 'Zisu', 'S10D-066', 'S10D-085/067', '569840'),
  ('S10D', '086', 'UR', '起源帝牙盧卡VSTAR', 'オリジンディアルガVSTAR', 'Origin Forme Dialga VSTAR', 'S10D-049', 'S10D-086/067', '569841'),
  ('S10D', '087', 'UR', '健行鞋', 'トレッキングシューズ', 'Trekking Shoes', 'S10D-061', 'S10D-087/067', '569842'),
  ('S10D', '088', 'UR', '通頂雪道', '頂への雪道', 'Path to the Peak', 'S6H-069', 'S10D-088/067', '569843'),
  ('S4', '101', 'SR', '以歐路普V', 'イオルブV', 'Orbeetle V', 'S4-008', 'S4-101/100', '568927'),
  ('S4', '102', 'SR', '烈箭鷹V', 'ファイアローV', 'Talonflame V', 'S4-016', 'S4-102/100', '568928'),
  ('S4', '103', 'SR', '伽勒爾 達摩狒狒V', 'ガラル ヒヒダルマV', 'Galarian Darmanitan V', 'S4-023', 'S4-103/100', '568929'),
  ('S4', '104', 'SR', '皮卡丘V', 'ピカチュウV', 'Pikachu V', 'S4-030', 'S4-104/100', '568930'),
  ('S4', '105', 'SR', '胡地V', 'フーディンV', 'Alakazam V', 'S4-041', 'S4-105/100', '568931'),
  ('S4', '106', 'SR', '伽勒爾 蔥遊兵V', 'ガラル ネギガナイトV', 'Galarian Sirfetch''d V', 'S4-065', 'S4-106/100', '568932'),
  ('S4', '107', 'SR', '龍王蠍V', 'ドラピオンV', 'Drapion V', 'S4-069', 'S4-107/100', '568933'),
  ('S4', '108', 'SR', '堅盾劍怪V', 'ギルガルドV', 'Aegislash V', 'S4-080', 'S4-108/100', '568934'),
  ('S4', '109', 'SR', '彩豆', 'サイトウ', 'Bea', 'S4-093', 'S4-109/100', '568935'),
  ('S4', '110', 'SR', '丹帝', 'ダンデ', 'Leon', 'S4-094', 'S4-110/100', '568936'),
  ('S4', '111', 'SR', '露璃娜', 'ルリナ', 'Nessa', 'S4-096', 'S4-111/100', '568937'),
  ('S4', '112', 'HR', '以歐路普VMAX', 'イオルブVMAX', 'Orbeetle VMAX', 'S4-009', 'S4-112/100', '568938'),
  ('S4', '113', 'HR', '伽勒爾 達摩狒狒VMAX', 'ガラル ヒヒダルマVMAX', 'Galarian Darmanitan VMAX', 'S4-024', 'S4-113/100', '568939'),
  ('S4', '114', 'HR', '皮卡丘VMAX', 'ピカチュウVMAX', 'Pikachu VMAX', 'S4-031', 'S4-114/100', '568940'),
  ('S4', '115', 'HR', '堅盾劍怪VMAX', 'ギルガルドVMAX', 'Aegislash VMAX', 'S4-081', 'S4-115/100', '568942'),
  ('S4', '116', 'HR', '彩豆', 'サイトウ', 'Bea', 'S4-093', 'S4-116/100', '568943'),
  ('S4', '117', 'HR', '丹帝', 'ダンデ', 'Leon', 'S4-094', 'S4-117/100', '568944'),
  ('S4', '118', 'HR', '露璃娜', 'ルリナ', 'Nessa', 'S4-096', 'S4-118/100', '568945'),
  ('S4', '119', 'UR', '伽勒爾 堵攔熊', 'ガラル タチフサグマ', 'Galarian Obstagoon', 'S4a-112', 'S4-119/100', '568946'),
  ('S4', '120', 'UR', '望遠鏡', '望遠スコープ', 'Telescopic Sight', 'S4-091', 'S4-120/100', '568947'),
  ('S4', '121', 'UR', '回憶膠囊', 'メモリーカプセル', 'Memory Capsule', 'S4-092', 'S4-121/100', '568948');

-- 放錯庫、系列狀態和盤點時不同、中文名和站上官方卡不同、卡號或 id 已被別的資料占用：一律停，不寫入。
do $$
declare bad text;
begin
  if to_regclass('public.tcg_cards') is null or to_regclass('public.tcg_canonical_cards') is null then
    raise exception '這不是 CardScope 主庫';
  end if;
  if (select count(*) from tw_secret) <> 179 or (select count(distinct product) from tw_secret) <> 179 then raise exception '對照表不是正好 179 張'; end if;
  select string_agg(w.code || '=' || w.n, ', ') into bad
  from (select x.code, x.want, (select count(*) from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
      where s.id = 'pokemon-tcgdex-tw-' || lower(x.code) and s.game_id = 'pokemon' and s.region = 'TW'
        and c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch1-20261229') n
    from (values ('S12', 114), ('S12a', 250), ('S11', 100), ('S11a', 68), ('S10a', 71), ('S10b', 79), ('S10P', 67), ('S10D', 67), ('S4', 100)) x(code, want)) w
  where w.n <> w.want;
  if bad is not null then raise exception '放錯庫，或系列張數和盤點時不同：%', bad; end if;
  select string_agg(distinct p.rarity, ', ') into bad from tw_secret p
  where not exists (select 1 from public.tcg_rarities r where r.game_id = 'pokemon' and r.rarity_code = p.rarity and r.rarity_tier is not null);
  if bad is not null then raise exception '稀有度表缺：%', bad; end if;
  select string_agg(p.code || '-' || p.num, ', ') into bad from tw_secret p
  where not exists (select 1 from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
    where s.game_id = 'pokemon' and s.region = 'TW' and s.official_code = split_part(p.zh_card, '-', 1)
      and c.official_card_number = split_part(p.zh_card, '-', 2) and replace(c.name_zh, ' ', '') = replace(p.name_zh, ' ', ''));
  if bad is not null then raise exception '中文名和站上的台灣官方卡不同：%', bad; end if;
  -- 總張數對不代表卡號沒被占用。寫法和 20261227230000 相同，多一步：這批卡號有前導零，兩邊都去掉再比。上線前檢查 preflight.sql 用同一段條件，要一起改。
  select string_agg(distinct p.code || '-' || p.num, ', ') into bad from tw_secret p
  join (
    select r.*, v.code, ltrim(substring(regexp_replace(
        lower(regexp_replace(normalize(case when normalize(r.num, NFKC) ~ '[0-9]' then r.num else r.provider_id end, NFKC), '[[:space:]]+', '', 'g')),
        '^.*' || v.code || '(?=[^0-9a-z]*[0-9])', '') from '[0-9]+'), '0') bare
    from (
      select 'tcg_cards' source_table, c.id card_id, c.series_id, null::text card_series_id, null::text set_code, c.official_card_number num, c.provider_id, c.source, c.metadata
        from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-s12', 'pokemon-tcgdex-tw-s12a', 'pokemon-tcgdex-tw-s11', 'pokemon-tcgdex-tw-s11a', 'pokemon-tcgdex-tw-s10a', 'pokemon-tcgdex-tw-s10b', 'pokemon-tcgdex-tw-s10p', 'pokemon-tcgdex-tw-s10d', 'pokemon-tcgdex-tw-s4')
      union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
        t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
    ) r cross join (values ('s12'), ('s12a'), ('s11'), ('s11a'), ('s10a'), ('s10b'), ('s10p'), ('s10d'), ('s4')) v(code)
    where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
  ) x on x.code = lower(p.code) and x.bare = ltrim(p.num, '0')
  where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch1-20261229';
  if bad is not null then raise exception '已有同號的卡或版本：%', bad; end if;
  select string_agg(c.id, ', ') into bad from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch1-20261229' or c.source is distinct from 'tcgplayer';
  if bad is not null then raise exception '已有同 id 的別張卡：%', bad; end if;
  select string_agg(k.id, ', ') into bad from tw_secret p join public.tcg_canonical_cards k on k.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.tcg_cards c where c.id = k.id);
  if bad is not null then raise exception '已有同 id 的作品列，但沒有這一批的卡：%', bad; end if;
end $$;

create temp table tw_secret_done on commit drop as select 0 cards, 0 printings, 0 images;

with c as (
  insert into public.tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, rarity, rarity_tier, name_zh, name_ja, name_en, aliases, search_text, source, data_status, metadata)
  select 'pokemon-curated-tw-' || lower(p.code || '-' || p.num), 'pokemon-curated-tw-' || lower(p.code || '-' || p.num), 'pokemon', 'pokemon-tcgdex-tw-' || lower(code), code || '-' || num, num,
    p.rarity, r.rarity_tier, name_zh, name_ja, name_en, array[code || '-' || num], concat_ws(' ', name_zh, num, code || '-' || num, lower(code) || num, name_ja, name_en), 'tcgplayer', 'pending',
    jsonb_build_object('curatedBatch', 'pokemon-tw-secret-batch1-20261229', 'referenceUrl', 'https://www.tcgplayer.com/product/' || product, 'nameZhOfficialCard', zh_card, 'jpCounterpart', jp_card)
  from tw_secret p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  -- 先排除已有的卡：寫入前的觸發器在 on conflict 略過時仍會改作品列。
  where not exists (select 1 from public.tcg_cards x where x.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num))
  on conflict (id) do nothing returning id
), i as (
  -- source_url 留空：卡片頁會把這個網址寫成「官方卡表」，這批不是官方來源。
  insert into public.tcg_printings (card_id, series_id, provider_id, region, language, source_locale, local_set_code, local_card_number, rarity, rarity_code, rarity_label, source, data_status, image_rights_status, image_rehost_required, metadata)
  select 'pokemon-curated-tw-' || lower(p.code || '-' || p.num), 'pokemon-tcgdex-tw-' || lower(code), code || '-' || num, 'TW', 'zh-Hant-TW', 'zh-Hant-TW', code, num,
    p.rarity, p.rarity, r.rarity_label, 'tcgplayer', 'pending', 'not-provided', false,
    -- 看到實卡後拿掉 officialListing，並把 data_status 改成 verified，「非官方卡號，待確認」就會消失。
    jsonb_build_object('curatedBatch', 'pokemon-tw-secret-batch1-20261229', 'officialListing', 'tw-not-listed')
  from tw_secret p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  on conflict do nothing returning card_id
)
update tw_secret_done set cards = (select count(*) from c), printings = (select count(*) from i);

-- 日版圖：寫法和 20261229120000 相同。rights_note 的 stand-in: 讓補圖工具仍把這些卡當成缺台版圖。已有任何卡圖就略過。
with i as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select c.id, c.id, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/fit-in/400x400/' || p.product || '.jpg', 'https://www.tcgplayer.com/product/' || p.product, false, 'not-provided', 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch1-20261229） stand-in:' || p.jp_card
  from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.card_images x where x.card_id = c.id)
    and not exists (select 1 from public.tcg_printings t where t.card_id = c.id and t.image_url is not null)
  on conflict do nothing returning 1
)
update tw_secret_done set images = (select count(*) from i);

do $$ begin
  if (select count(*) from tw_secret p
      join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num) and c.canonical_id = c.id and c.metadata->>'curatedBatch' = 'pokemon-tw-secret-batch1-20261229'
      join public.tcg_printings t on t.card_id = c.id and t.source = 'tcgplayer' and t.region = 'TW' and t.local_card_number = p.num and t.rarity_code = p.rarity) <> 179
    or (select count(*) from public.tcg_cards where metadata->>'curatedBatch' = 'pokemon-tw-secret-batch1-20261229') <> 179 then
    raise exception '寫入後不是正好 179 張卡、179 筆版本，全部退回';
  end if;
end $$;

select cards inserted_cards, printings inserted_printings, images inserted_images from tw_secret_done;

commit;
