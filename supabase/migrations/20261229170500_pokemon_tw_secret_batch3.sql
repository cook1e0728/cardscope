-- 台版舊彈大獎卡第三批 196 張（S7D 23、S7R 23、S6a 32、S6H 25、S6K 25、S5a 26、S5R 21、S5I 21）：台灣官方搜尋沒有列的卡，並暫用同一張卡的日版圖（ADR 0078）。
-- 只新增、可重跑（第二次卡片、版本、圖片都是 0 筆），不動既有的卡。台日同號是推定：source 標 tcgplayer（日版資料），data_status 為 pending，這批都沒對過中文卡面，直接標「依日版推定」與「暫用日版卡圖」。
-- 會顯示這兩個標示的程式已上線（PR #333、#345），這份可以直接套用，不用部署。寫入前不要先開這些卡牆，免得快取留住舊畫面。先跑 docs/evidence/curated/pokemon-tw-secret-batch3-20261229/preflight.sql。
-- 復原：supabase/rollback/20261229170500_pokemon_tw_secret_batch3.down.sql；只撤圖用 20261229170500_pokemon_tw_secret_batch3.images.down.sql。逐張依據：docs/evidence/curated/pokemon-tw-secret-batch3-20261229/cards.csv。
-- 避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

-- 台版卡號、稀有度、中文／日文／英文名、中文名取自哪張台灣官方卡、對應的日版卡（只記錄，不連結）、TCGplayer 日版商品編號
create temp table tw_secret (code text, num text, rarity text, name_zh text, name_ja text, name_en text, zh_card text, jp_card text, product text) on commit drop;
insert into tw_secret values
  ('S7D', '068', 'SR', '水君V', 'スイクンV', 'Suicune V', 'S7D-001', 'S7D-068/067', '569391'),
  ('S7D', '069', 'SR', '泥偶巨人V', 'ゴルーグV', 'Golurk V', 'S7D-015', 'S7D-069/067', '569392'),
  ('S7D', '070', 'SR', '泥偶巨人V', 'ゴルーグV', 'Golurk V', 'S7D-015', 'S7D-070/067', '569393'),
  ('S7D', '071', 'SR', '鬃岩狼人V', 'ルガルガンV', 'Lycanroc V', 'S7D-024', 'S7D-071/067', '569394'),
  ('S7D', '072', 'SR', '灰塵山V', 'ダストダスV', 'Garbodor V', 'S7D-030', 'S7D-072/067', '569395'),
  ('S7D', '073', 'SR', '音波龍V', 'オンバーンV', 'Noivern V', 'S7D-046', 'S7D-073/067', '569396'),
  ('S7D', '074', 'SR', '音波龍V', 'オンバーンV', 'Noivern V', 'S7D-046', 'S7D-074/067', '569397'),
  ('S7D', '075', 'SR', '鋁鋼龍V', 'ジュラルドンV', 'Duraludon V', 'S7D-048', 'S7D-075/067', '569398'),
  ('S7D', '076', 'SR', '鋁鋼龍V', 'ジュラルドンV', 'Duraludon V', 'S7D-048', 'S7D-076/067', '569399'),
  ('S7D', '077', 'SR', '奇巴納', 'キバナ', 'Raihan', 'S7D-063', 'S7D-077/067', '569400'),
  ('S7D', '078', 'SR', '女學生', 'スクールガール', 'Schoolgirl', 'S7D-064', 'S7D-078/067', '569401'),
  ('S7D', '079', 'SR', '模仿少女', 'モノマネむすめ', 'Copycat', 'S7D-065', 'S7D-079/067', '569402'),
  ('S7D', '080', 'HR', '鬃岩狼人VMAX', 'ルガルガンVMAX', 'Lycanroc VMAX', 'S7D-025', 'S7D-080/067', '569403'),
  ('S7D', '081', 'HR', '灰塵山VMAX', 'ダストダスVMAX', 'Garbodor VMAX', 'S7D-031', 'S7D-081/067', '569404'),
  ('S7D', '082', 'HR', '鋁鋼龍VMAX', 'ジュラルドンVMAX', 'Duraludon VMAX', 'S7D-049', 'S7D-082/067', '569405'),
  ('S7D', '083', 'HR', '鋁鋼龍VMAX', 'ジュラルドンVMAX', 'Duraludon VMAX', 'S7D-049', 'S7D-083/067', '569406'),
  ('S7D', '084', 'HR', '奇巴納', 'キバナ', 'Raihan', 'S7D-063', 'S7D-084/067', '569407'),
  ('S7D', '085', 'HR', '女學生', 'スクールガール', 'Schoolgirl', 'S7D-064', 'S7D-085/067', '569408'),
  ('S7D', '086', 'HR', '模仿少女', 'モノマネむすめ', 'Copycat', 'S7D-065', 'S7D-086/067', '569409'),
  ('S7D', '087', 'UR', '克雷色利亞', 'クレセリア', 'Cresselia', 'S6K-029', 'S7D-087/067', '569410'),
  ('S7D', '088', 'UR', '全罩防守', 'フルフェイスガード', 'Full Face Guard', 'S7D-062', 'S7D-088/067', '569411'),
  ('S7D', '089', 'UR', '結晶洞窟', '結晶の洞窟', 'Crystal Cave', 'S7D-066', 'S7D-089/067', '569412'),
  ('S7D', '090', 'UR', '基本鋼能量', '基本鋼エネルギー', 'Metal Energy', 'S8a-MET', 'S7D-090/067', '577426'),
  ('S7R', '068', 'SR', '朽木妖V', 'オーロットV', 'Trevenant V', 'S7R-007', 'S7R-068/067', '569480'),
  ('S7R', '069', 'SR', '火神蛾V', 'ウルガモスV', 'Volcarona V', 'S7R-015', 'S7R-069/067', '569481'),
  ('S7R', '070', 'SR', '暴鯉龍V', 'ギャラドスV', 'Gyarados V', 'S7R-020', 'S7R-070/067', '569482'),
  ('S7R', '071', 'SR', '恰雷姆V', 'チャーレムV', 'Medicham V', 'S7R-036', 'S7R-071/067', '569483'),
  ('S7R', '072', 'SR', '恰雷姆V', 'チャーレムV', 'Medicham V', 'S7R-036', 'S7R-072/067', '569484'),
  ('S7R', '073', 'SR', '快龍V', 'カイリューV', 'Dragonite V', 'S7R-042', 'S7R-073/067', '569485'),
  ('S7R', '074', 'SR', '快龍V', 'カイリューV', 'Dragonite V', 'S7R-042', 'S7R-074/067', '569486'),
  ('S7R', '075', 'SR', '烈空坐V', 'レックウザV', 'Rayquaza V', 'S7R-046', 'S7R-075/067', '569487'),
  ('S7R', '076', 'SR', '烈空坐V', 'レックウザV', 'Rayquaza V', 'S7R-046', 'S7R-076/067', '569488'),
  ('S7R', '077', 'SR', '莎娜', 'サナ', 'Shauna', 'S7R-063', 'S7R-077/067', '569489'),
  ('S7R', '078', 'SR', '男學生', 'スクールボーイ', 'Schoolboy', 'S7R-064', 'S7R-078/067', '569490'),
  ('S7R', '079', 'SR', '希嘉娜的決心', 'ヒガナの決意', 'Zinnia''s Resolve', 'S7R-065', 'S7R-079/067', '569491'),
  ('S7R', '080', 'HR', '朽木妖VMAX', 'オーロットVMAX', 'Trevenant VMAX', 'S7R-008', 'S7R-080/067', '569492'),
  ('S7R', '081', 'HR', '暴鯉龍VMAX', 'ギャラドスVMAX', 'Gyarados VMAX', 'S7R-021', 'S7R-081/067', '569493'),
  ('S7R', '082', 'HR', '烈空坐VMAX', 'レックウザVMAX', 'Rayquaza VMAX', 'S7R-047', 'S7R-082/067', '569494'),
  ('S7R', '083', 'HR', '烈空坐VMAX', 'レックウザVMAX', 'Rayquaza VMAX', 'S7R-047', 'S7R-083/067', '569495'),
  ('S7R', '084', 'HR', '莎娜', 'サナ', 'Shauna', 'S7R-063', 'S7R-084/067', '569496'),
  ('S7R', '085', 'HR', '男學生', 'スクールボーイ', 'Schoolboy', 'S7R-064', 'S7R-085/067', '569497'),
  ('S7R', '086', 'HR', '希嘉娜的決心', 'ヒガナの決意', 'Zinnia''s Resolve', 'S7R-065', 'S7R-086/067', '569498'),
  ('S7R', '087', 'UR', '雪妖女', 'ユキメノコ', 'Froslass', 'S6H-021', 'S7R-087/067', '569499'),
  ('S7R', '088', 'UR', '玩具捕捉器', 'トイキャッチャー', 'Toy Catcher', 'S7R-058', 'S7R-088/067', '569500'),
  ('S7R', '089', 'UR', '暴風雨山脈', '嵐の山脈', 'Stormy Mountains', 'S7R-066', 'S7R-089/067', '569501'),
  ('S7R', '090', 'UR', '基本雷能量', '基本雷エネルギー', 'Lightning Energy', 'S8a-LIG', 'S7R-090/067', '577427'),
  ('S6a', '070', 'SR', '葉伊布V', 'リーフィアV', 'Leafeon V', 'S6a-002', 'S6a-070/069', '570532'),
  ('S6a', '071', 'SR', '葉伊布V', 'リーフィアV', 'Leafeon V', 'S6a-002', 'S6a-071/069', '570533'),
  ('S6a', '072', 'SR', '火伊布V', 'ブースターV', 'Flareon V', 'S6a-011', 'S6a-072/069', '570534'),
  ('S6a', '073', 'SR', '火伊布V', 'ブースターV', 'Flareon V', 'S6a-011', 'S6a-073/069', '570535'),
  ('S6a', '074', 'SR', '水伊布V', 'シャワーズV', 'Vaporeon V', 'S6a-015', 'S6a-074/069', '570536'),
  ('S6a', '075', 'SR', '水伊布V', 'シャワーズV', 'Vaporeon V', 'S6a-015', 'S6a-075/069', '570537'),
  ('S6a', '076', 'SR', '冰伊布V', 'グレイシアV', 'Glaceon V', 'S6a-024', 'S6a-076/069', '570538'),
  ('S6a', '077', 'SR', '冰伊布V', 'グレイシアV', 'Glaceon V', 'S6a-024', 'S6a-077/069', '570539'),
  ('S6a', '078', 'SR', '雷伊布V', 'サンダースV', 'Jolteon V', 'S6a-030', 'S6a-078/069', '570540'),
  ('S6a', '079', 'SR', '雷伊布V', 'サンダースV', 'Jolteon V', 'S6a-030', 'S6a-079/069', '570541'),
  ('S6a', '080', 'SR', '太陽伊布V', 'エーフィV', 'Espeon V', 'S6a-035', 'S6a-080/069', '570542'),
  ('S6a', '081', 'SR', '太陽伊布V', 'エーフィV', 'Espeon V', 'S6a-035', 'S6a-081/069', '570543'),
  ('S6a', '082', 'SR', '仙子伊布V', 'ニンフィアV', 'Sylveon V', 'S6a-040', 'S6a-082/069', '570544'),
  ('S6a', '083', 'SR', '仙子伊布V', 'ニンフィアV', 'Sylveon V', 'S6a-040', 'S6a-083/069', '570545'),
  ('S6a', '084', 'SR', '月亮伊布V', 'ブラッキーV', 'Umbreon V', 'S6a-047', 'S6a-084/069', '570546'),
  ('S6a', '085', 'SR', '月亮伊布V', 'ブラッキーV', 'Umbreon V', 'S6a-047', 'S6a-085/069', '570547'),
  ('S6a', '086', 'SR', '香氛姐姐', 'アロマなおねえさん', 'Aroma Lady', 'S6a-066', 'S6a-086/069', '570548'),
  ('S6a', '087', 'SR', '瑪瓜', 'マクワ', 'Gordie', 'S6a-067', 'S6a-087/069', '570549'),
  ('S6a', '088', 'HR', '葉伊布VMAX', 'リーフィアVMAX', 'Leafeon VMAX', 'S6a-003', 'S6a-088/069', '570550'),
  ('S6a', '089', 'HR', '葉伊布VMAX', 'リーフィアVMAX', 'Leafeon VMAX', 'S6a-003', 'S6a-089/069', '570551'),
  ('S6a', '090', 'HR', '冰伊布VMAX', 'グレイシアVMAX', 'Glaceon VMAX', 'S6a-025', 'S6a-090/069', '570552'),
  ('S6a', '091', 'HR', '冰伊布VMAX', 'グレイシアVMAX', 'Glaceon VMAX', 'S6a-025', 'S6a-091/069', '570553'),
  ('S6a', '092', 'HR', '仙子伊布VMAX', 'ニンフィアVMAX', 'Sylveon VMAX', 'S6a-041', 'S6a-092/069', '570554'),
  ('S6a', '093', 'HR', '仙子伊布VMAX', 'ニンフィアVMAX', 'Sylveon VMAX', 'S6a-041', 'S6a-093/069', '570555'),
  ('S6a', '094', 'HR', '月亮伊布VMAX', 'ブラッキーVMAX', 'Umbreon VMAX', 'S6a-048', 'S6a-094/069', '570556'),
  ('S6a', '095', 'HR', '月亮伊布VMAX', 'ブラッキーVMAX', 'Umbreon VMAX', 'S6a-048', 'S6a-095/069', '570557'),
  ('S6a', '096', 'HR', '香氛姐姐', 'アロマなおねえさん', 'Aroma Lady', 'S6a-066', 'S6a-096/069', '570558'),
  ('S6a', '097', 'HR', '瑪瓜', 'マクワ', 'Gordie', 'S6a-067', 'S6a-097/069', '570559'),
  ('S6a', '098', 'UR', '千面避役', 'インテレオン', 'Inteleon', 'S4a-041', 'S6a-098/069', '570560'),
  ('S6a', '099', 'UR', '搖搖奶昔', 'ぐんぐんシェイク', 'Boost Shake', 'S6a-060', 'S6a-099/069', '570561'),
  ('S6a', '100', 'UR', '草路競技場', 'ターフスタジアム', 'Turffield Stadium', 'S4a-179', 'S6a-100/069', '570562'),
  ('S6a', '101', 'UR', '基本惡能量', '基本悪エネルギー', 'Darkness Energy', 'S8a-DAR', 'S6a-101/069', '577288'),
  ('S6H', '071', 'SR', '波爾凱尼恩V', 'ボルケニオンV', 'Volcanion V', 'S6H-014', 'S6H-071/070', '569203'),
  ('S6H', '072', 'SR', '白馬蕾冠王V', 'はくばバドレックスV', 'Ice Rider Calyrex V', 'S6H-027', 'S6H-072/070', '569204'),
  ('S6H', '073', 'SR', '白馬蕾冠王V', 'はくばバドレックスV', 'Ice Rider Calyrex V', 'S6H-027', 'S6H-073/070', '569205'),
  ('S6H', '074', 'SR', '伽勒爾 烈焰馬V', 'ガラル ギャロップV', 'Galarian Rapidash V', 'S6H-029', 'S6H-074/070', '569206'),
  ('S6H', '075', 'SR', '伽勒爾 烈焰馬V', 'ガラル ギャロップV', 'Galarian Rapidash V', 'S6H-029', 'S6H-075/070', '569207'),
  ('S6H', '076', 'SR', '沙螺蟒V', 'サダイジャV', 'Sandaconda V', 'S6H-043', 'S6H-076/070', '569208'),
  ('S6H', '077', 'SR', '酷豹V', 'レパルダスV', 'Liepard V', 'S6H-047', 'S6H-077/070', '569209'),
  ('S6H', '078', 'SR', '龍捲雲V', 'トルネロスV', 'Tornadus V', 'S6H-057', 'S6H-078/070', '569210'),
  ('S6H', '079', 'SR', '龍捲雲V', 'トルネロスV', 'Tornadus V', 'S6H-057', 'S6H-079/070', '569211'),
  ('S6H', '080', 'SR', '亞莎', 'アスナ', 'Flannery', 'S6H-065', 'S6H-080/070', '569212'),
  ('S6H', '081', 'SR', '醫生', 'ドクター', 'Doctor', 'S6H-066', 'S6H-081/070', '569213'),
  ('S6H', '082', 'SR', '皮歐尼', 'ピオニー', 'Peony', 'S6H-067', 'S6H-082/070', '569214'),
  ('S6H', '083', 'SR', '美蓉', 'メロン', 'Melony', 'S6H-068', 'S6H-083/070', '569215'),
  ('S6H', '084', 'HR', '白馬蕾冠王VMAX', 'はくばバドレックスVMAX', 'Ice Rider Calyrex VMAX', 'S6H-028', 'S6H-084/070', '569216'),
  ('S6H', '085', 'HR', '白馬蕾冠王VMAX', 'はくばバドレックスVMAX', 'Ice Rider Calyrex VMAX', 'S6H-028', 'S6H-085/070', '569217'),
  ('S6H', '086', 'HR', '沙螺蟒VMAX', 'サダイジャVMAX', 'Sandaconda VMAX', 'S6H-044', 'S6H-086/070', '569218'),
  ('S6H', '087', 'HR', '龍捲雲VMAX', 'トルネロスVMAX', 'Tornadus VMAX', 'S6H-058', 'S6H-087/070', '569219'),
  ('S6H', '088', 'HR', '亞莎', 'アスナ', 'Flannery', 'S6H-065', 'S6H-088/070', '569220'),
  ('S6H', '089', 'HR', '醫生', 'ドクター', 'Doctor', 'S6H-066', 'S6H-089/070', '569221'),
  ('S6H', '090', 'HR', '皮歐尼', 'ピオニー', 'Peony', 'S6H-067', 'S6H-090/070', '569222'),
  ('S6H', '091', 'HR', '美蓉', 'メロン', 'Melony', 'S6H-068', 'S6H-091/070', '569223'),
  ('S6H', '092', 'UR', '青銅鐘', 'ドータクン', 'Bronzong', 'S5I-050', 'S6H-092/070', '569224'),
  ('S6H', '093', 'UR', '渡魂燈籠', 'おむかえちょうちん', 'Welcoming Lantern', 'S5a-063', 'S6H-093/070', '569225'),
  ('S6H', '094', 'UR', '粗硬頭盔', 'いかついメット', 'Rugged Helmet', 'S6H-061', 'S6H-094/070', '569226'),
  ('S6H', '095', 'UR', '基本水能量', '基本水エネルギー', 'Water Energy', 'S8a-WAT', 'S6H-095/070', '577289'),
  ('S6K', '071', 'SR', '時拉比V', 'セレビィV', 'Celebi V', 'S6K-003', 'S6K-071/070', '569299'),
  ('S6K', '072', 'SR', '鰓魚海獸V', 'ウオチルドンV', 'Arctovish V', 'S6K-017', 'S6K-072/070', '569300'),
  ('S6K', '073', 'SR', '捷拉奧拉V', 'ゼラオラV', 'Zeraora V', 'S6K-024', 'S6K-073/070', '569301'),
  ('S6K', '074', 'SR', '捷拉奧拉V', 'ゼラオラV', 'Zeraora V', 'S6K-024', 'S6K-074/070', '569302'),
  ('S6K', '075', 'SR', '黑馬蕾冠王V', 'こくばバドレックスV', 'Shadow Rider Calyrex V', 'S6K-036', 'S6K-075/070', '569303'),
  ('S6K', '076', 'SR', '黑馬蕾冠王V', 'こくばバドレックスV', 'Shadow Rider Calyrex V', 'S6K-036', 'S6K-076/070', '569304'),
  ('S6K', '077', 'SR', '巨金怪V', 'メタグロスV', 'Metagross V', 'S6K-049', 'S6K-077/070', '569305'),
  ('S6K', '078', 'SR', '幸福蛋V', 'ハピナスV', 'Blissey V', 'S6K-052', 'S6K-078/070', '569306'),
  ('S6K', '079', 'SR', '幸福蛋V', 'ハピナスV', 'Blissey V', 'S6K-052', 'S6K-079/070', '569307'),
  ('S6K', '080', 'SR', '嘉德麗雅', 'カトレア', 'Caitlin', 'S6K-064', 'S6K-080/070', '569308'),
  ('S6K', '081', 'SR', '菊子', 'キクコ', 'Agatha', 'S6K-065', 'S6K-081/070', '569309'),
  ('S6K', '082', 'SR', '夏科婭', 'シャクヤ', 'Peonia', 'S6K-066', 'S6K-082/070', '569310'),
  ('S6K', '083', 'SR', '志米', 'ズミ', 'Siebold', 'S6K-067', 'S6K-083/070', '569311'),
  ('S6K', '084', 'HR', '時拉比VMAX', 'セレビィVMAX', 'Celebi VMAX', 'S6K-004', 'S6K-084/070', '569312'),
  ('S6K', '085', 'HR', '黑馬蕾冠王VMAX', 'こくばバドレックスVMAX', 'Shadow Rider Calyrex VMAX', 'S6K-037', 'S6K-085/070', '569313'),
  ('S6K', '086', 'HR', '黑馬蕾冠王VMAX', 'こくばバドレックスVMAX', 'Shadow Rider Calyrex VMAX', 'S6K-037', 'S6K-086/070', '569314'),
  ('S6K', '087', 'HR', '巨金怪VMAX', 'メタグロスVMAX', 'Metagross VMAX', 'S6K-050', 'S6K-087/070', '569315'),
  ('S6K', '088', 'HR', '嘉德麗雅', 'カトレア', 'Caitlin', 'S6K-064', 'S6K-088/070', '569316'),
  ('S6K', '089', 'HR', '菊子', 'キクコ', 'Agatha', 'S6K-065', 'S6K-089/070', '569317'),
  ('S6K', '090', 'HR', '夏科婭', 'シャクヤ', 'Peonia', 'S6K-066', 'S6K-090/070', '569318'),
  ('S6K', '091', 'HR', '志米', 'ズミ', 'Siebold', 'S6K-067', 'S6K-091/070', '569319'),
  ('S6K', '092', 'UR', '頑皮雷彈', 'マルマイン', 'Electrode', 'S4-033', 'S6K-092/070', '569320'),
  ('S6K', '093', 'UR', '霧之水晶', '霧の水晶', 'Fog Crystal', 'S6K-060', 'S6K-093/070', '569321'),
  ('S6K', '094', 'UR', '山谷回音喇叭', 'やまびこホーン', 'Echoing Horn', 'S5a-064', 'S6K-094/070', '569322'),
  ('S6K', '095', 'UR', '基本超能量', '基本超エネルギー', 'Psychic Energy', 'S8a-PSY', 'S6K-095/070', '577290'),
  ('S5a', '071', 'SR', '火焰雞V', 'バシャーモV', 'Blaziken V', 'S5a-007', 'S5a-071/070', '570436'),
  ('S5a', '072', 'SR', '雷鳥龍V', 'パッチラゴンV', 'Dracozolt V', 'S5a-023', 'S5a-072/070', '570437'),
  ('S5a', '073', 'SR', '伽勒爾 急凍鳥V', 'ガラル フリーザーV', 'Galarian Articuno V', 'S5a-025', 'S5a-073/070', '570438'),
  ('S5a', '074', 'SR', '伽勒爾 急凍鳥V', 'ガラル フリーザーV', 'Galarian Articuno V', 'S5a-025', 'S5a-074/070', '570439'),
  ('S5a', '075', 'SR', '伽勒爾 閃電鳥V', 'ガラル サンダーV', 'Galarian Zapdos V', 'S5a-037', 'S5a-075/070', '570440'),
  ('S5a', '076', 'SR', '伽勒爾 閃電鳥V', 'ガラル サンダーV', 'Galarian Zapdos V', 'S5a-037', 'S5a-076/070', '570441'),
  ('S5a', '077', 'SR', '伽勒爾 火焰鳥V', 'ガラル ファイヤーV', 'Galarian Moltres V', 'S5a-045', 'S5a-077/070', '570442'),
  ('S5a', '078', 'SR', '伽勒爾 火焰鳥V', 'ガラル ファイヤーV', 'Galarian Moltres V', 'S5a-045', 'S5a-078/070', '570443'),
  ('S5a', '079', 'SR', '伽勒爾 呆呆王V', 'ガラル ヤドキングV', 'Galarian Slowking V', 'S5a-046', 'S5a-079/070', '570444'),
  ('S5a', '080', 'SR', '伽勒爾 呆呆王V', 'ガラル ヤドキングV', 'Galarian Slowking V', 'S5a-046', 'S5a-080/070', '570445'),
  ('S5a', '081', 'SR', '梨花的信念', 'カリンの信念', 'Karen''s Conviction', 'S5a-066', 'S5a-081/070', '570446'),
  ('S5a', '082', 'SR', '克拉拉', 'クララ', 'Klara', 'S5a-067', 'S5a-082/070', '570447'),
  ('S5a', '083', 'SR', '賽寶利', 'セイボリー', 'Avery', 'S5a-068', 'S5a-083/070', '570448'),
  ('S5a', '084', 'SR', '藤樹', 'トウキ', 'Brawly', 'S5a-069', 'S5a-084/070', '570449'),
  ('S5a', '085', 'HR', '火焰雞VMAX', 'バシャーモVMAX', 'Blaziken VMAX', 'S5a-008', 'S5a-085/070', '570450'),
  ('S5a', '086', 'HR', '火焰雞VMAX', 'バシャーモVMAX', 'Blaziken VMAX', 'S5a-008', 'S5a-086/070', '570451'),
  ('S5a', '087', 'HR', '雷鳥龍VMAX', 'パッチラゴンVMAX', 'Dracozolt VMAX', 'S5a-024', 'S5a-087/070', '570452'),
  ('S5a', '088', 'HR', '伽勒爾 呆呆王VMAX', 'ガラル ヤドキングVMAX', 'Galarian Slowking VMAX', 'S5a-047', 'S5a-088/070', '570453'),
  ('S5a', '089', 'HR', '梨花的信念', 'カリンの信念', 'Karen''s Conviction', 'S5a-066', 'S5a-089/070', '570454'),
  ('S5a', '090', 'HR', '克拉拉', 'クララ', 'Klara', 'S5a-067', 'S5a-090/070', '570455'),
  ('S5a', '091', 'HR', '賽寶利', 'セイボリー', 'Avery', 'S5a-068', 'S5a-091/070', '570456'),
  ('S5a', '092', 'HR', '藤樹', 'トウキ', 'Brawly', 'S5a-069', 'S5a-092/070', '570457'),
  ('S5a', '093', 'UR', '卡比獸', 'カビゴン', 'Snorlax', 'S4-084', 'S5a-093/070', '570458'),
  ('S5a', '094', 'UR', '潮漩之扇', 'うねりの扇', 'Fan of Waves', 'S5R-061', 'S5a-094/070', '570459'),
  ('S5a', '095', 'UR', '活力之壺', '活力の壺', 'Urn of Vitality', 'S5I-062', 'S5a-095/070', '570460'),
  ('S5a', '096', 'UR', '基本鬥能量', '基本闘エネルギー', 'Basic Fighting Energy', 'S8a-FIG', 'S5a-096/070', '570461'),
  ('S5R', '071', 'SR', '音箱蟀V', 'コロトックV', 'Kricketune V', 'S5R-004', 'S5R-071/070', '569112'),
  ('S5R', '072', 'SR', '比克提尼V', 'ビクティニV', 'Victini V', 'S5R-012', 'S5R-072/070', '569113'),
  ('S5R', '073', 'SR', '帝王拿波V', 'エンペルトV', 'Empoleon V', 'S5R-026', 'S5R-073/070', '569114'),
  ('S5R', '074', 'SR', '帝王拿波V', 'エンペルトV', 'Empoleon V', 'S5R-026', 'S5R-074/070', '569115'),
  ('S5R', '075', 'SR', '奈克洛茲瑪V', 'ネクロズマV', 'Necrozma V', 'S5R-036', 'S5R-075/070', '569116'),
  ('S5R', '076', 'SR', '連擊武道熊師V', 'れんげきウーラオスV', 'Rapid Strike Urshifu V', 'S5R-050', 'S5R-076/070', '569117'),
  ('S5R', '077', 'SR', '連擊武道熊師V', 'れんげきウーラオスV', 'Rapid Strike Urshifu V', 'S5R-050', 'S5R-077/070', '569118'),
  ('S5R', '078', 'SR', '鋼鎧鴉V', 'アーマーガアV', 'Corviknight V', 'S5R-055', 'S5R-078/070', '569119'),
  ('S5R', '079', 'SR', '可爾妮的氣勢', 'コルニの気合い', 'Korrina''s Focus', 'S5R-066', 'S5R-079/070', '569120'),
  ('S5R', '080', 'SR', '馬士德 連擊流', 'マスタード れんげきのかた', 'Rapid Strike Style Mustard', 'S5R-067', 'S5R-080/070', '569121'),
  ('S5R', '081', 'SR', '芽米', 'モミ', 'Cheryl', 'S5R-068', 'S5R-081/070', '569122'),
  ('S5R', '082', 'HR', '比克提尼VMAX', 'ビクティニVMAX', 'Victini VMAX', 'S5R-013', 'S5R-082/070', '569123'),
  ('S5R', '083', 'HR', '連擊武道熊師VMAX', 'れんげきウーラオスVMAX', 'Rapid Strike Urshifu VMAX', 'S5R-051', 'S5R-083/070', '569124'),
  ('S5R', '084', 'HR', '連擊武道熊師VMAX', 'れんげきウーラオスVMAX', 'Rapid Strike Urshifu VMAX', 'S5R-051', 'S5R-084/070', '569125'),
  ('S5R', '085', 'HR', '鋼鎧鴉VMAX', 'アーマーガアVMAX', 'Corviknight VMAX', 'S5R-056', 'S5R-085/070', '569126'),
  ('S5R', '086', 'HR', '可爾妮的氣勢', 'コルニの気合い', 'Korrina''s Focus', 'S5R-066', 'S5R-086/070', '569127'),
  ('S5R', '087', 'HR', '馬士德 連擊流', 'マスタード れんげきのかた', 'Rapid Strike Style Mustard', 'S5R-067', 'S5R-087/070', '577286'),
  ('S5R', '088', 'HR', '芽米', 'モミ', 'Cheryl', 'S5R-068', 'S5R-088/070', '569128'),
  ('S5R', '089', 'UR', '章魚桶', 'オクタン', 'Octillery', 'S5R-023', 'S5R-089/070', '569129'),
  ('S5R', '090', 'UR', '等級球', 'レベルボール', 'Level Ball', 'S5R-063', 'S5R-090/070', '569130'),
  ('S5R', '091', 'UR', '連擊能量', 'れんげきエネルギー', 'Rapid Strike Energy', 'S5R-070', 'S5R-091/070', '569131'),
  ('S5I', '071', 'SR', '蘋裹龍V', 'アップリューV', 'Flapple V', 'S5I-007', 'S5I-071/070', '569020'),
  ('S5I', '072', 'SR', '卡璞・鳴鳴V', 'カプ・コケコV', 'Tapu Koko V', 'S5I-017', 'S5I-072/070', '569021'),
  ('S5I', '073', 'SR', '謎擬ＱV', 'ミミッキュV', 'Mimikyu V', 'S5I-027', 'S5I-073/070', '569022'),
  ('S5I', '074', 'SR', '一擊武道熊師V', 'いちげきウーラオスV', 'Single Strike Urshifu V', 'S5I-036', 'S5I-074/070', '569023'),
  ('S5I', '075', 'SR', '一擊武道熊師V', 'いちげきウーラオスV', 'Single Strike Urshifu V', 'S5I-036', 'S5I-075/070', '569024'),
  ('S5I', '076', 'SR', '班基拉斯V', 'バンギラスV', 'Tyranitar V', 'S5I-046', 'S5I-076/070', '569025'),
  ('S5I', '077', 'SR', '班基拉斯V', 'バンギラスV', 'Tyranitar V', 'S5I-046', 'S5I-077/070', '569026'),
  ('S5I', '078', 'SR', '長毛狗V', 'ムーランドV', 'Stoutland V', 'S5I-059', 'S5I-078/070', '569027'),
  ('S5I', '079', 'SR', '希巴', 'シバ', 'Bruno', 'S5I-066', 'S5I-079/070', '569028'),
  ('S5I', '080', 'SR', '芙蓉', 'フヨウ', 'Phoebe', 'S5I-067', 'S5I-080/070', '569029'),
  ('S5I', '081', 'SR', '馬士德 一擊流', 'マスタード いちげきのかた', 'Single Strike Style Mustard', 'S5I-068', 'S5I-081/070', '569030'),
  ('S5I', '082', 'HR', '蘋裹龍VMAX', 'アップリューVMAX', 'Flapple VMAX', 'S5I-008', 'S5I-082/070', '569031'),
  ('S5I', '083', 'HR', '卡璞・鳴鳴VMAX', 'カプ・コケコVMAX', 'Tapu Koko VMAX', 'S5I-018', 'S5I-083/070', '569032'),
  ('S5I', '084', 'HR', '一擊武道熊師VMAX', 'いちげきウーラオスVMAX', 'Single Strike Urshifu VMAX', 'S5I-037', 'S5I-084/070', '569033'),
  ('S5I', '085', 'HR', '一擊武道熊師VMAX', 'いちげきウーラオスVMAX', 'Single Strike Urshifu VMAX', 'S5I-037', 'S5I-085/070', '569034'),
  ('S5I', '086', 'HR', '希巴', 'シバ', 'Bruno', 'S5I-066', 'S5I-086/070', '569035'),
  ('S5I', '087', 'HR', '芙蓉', 'フヨウ', 'Phoebe', 'S5I-067', 'S5I-087/070', '569036'),
  ('S5I', '088', 'HR', '馬士德 一擊流', 'マスタード いちげきのかた', 'Single Strike Style Mustard', 'S5I-068', 'S5I-088/070', '569037'),
  ('S5I', '089', 'UR', '黑魯加', 'ヘルガー', 'Houndoom', 'S5I-045', 'S5I-089/070', '569038'),
  ('S5I', '090', 'UR', '學習裝置', '学習装置', 'Exp. Share', 'S5I-065', 'S5I-090/070', '569039'),
  ('S5I', '091', 'UR', '一擊能量', 'いちげきエネルギー', 'Single Strike Energy', 'S5I-070', 'S5I-091/070', '569040');

-- 放錯庫、系列狀態和盤點時不同、中文名和站上官方卡不同、卡號或 id 已被別的資料占用：一律停，不寫入。
do $$
declare bad text;
begin
  if to_regclass('public.tcg_cards') is null or to_regclass('public.tcg_canonical_cards') is null then
    raise exception '這不是 CardScope 主庫';
  end if;
  if (select count(*) from tw_secret) <> 196 or (select count(distinct product) from tw_secret) <> 196 then raise exception '對照表不是正好 196 張'; end if;
  select string_agg(w.code || '=' || w.n, ', ') into bad
  from (select x.code, x.want, (select count(*) from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
      where s.id = 'pokemon-tcgdex-tw-' || lower(x.code) and s.game_id = 'pokemon' and s.region = 'TW'
        and c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch3-20261229') n
    from (values ('S7D', 67), ('S7R', 67), ('S6a', 69), ('S6H', 70), ('S6K', 70), ('S5a', 70), ('S5R', 70), ('S5I', 70)) x(code, want)) w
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
  -- 總張數對不代表卡號沒被占用。寫法和 20261227230000 相同，多一步：這批卡號有前導零，兩邊都去掉再比。上線前檢查 preflight.sql 的對照表和每一項條件都和這裡相同，要一起改。
  select string_agg(distinct p.code || '-' || p.num, ', ') into bad from tw_secret p
  join (
    select r.*, v.code, ltrim(substring(regexp_replace(
        lower(regexp_replace(normalize(case when normalize(r.num, NFKC) ~ '[0-9]' then r.num else r.provider_id end, NFKC), '[[:space:]]+', '', 'g')),
        '^.*' || v.code || '(?=[^0-9a-z]*[0-9])', '') from '[0-9]+'), '0') bare
    from (
      select 'tcg_cards' source_table, c.id card_id, c.series_id, null::text card_series_id, null::text set_code, c.official_card_number num, c.provider_id, c.source, c.metadata
        from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-s7d', 'pokemon-tcgdex-tw-s7r', 'pokemon-tcgdex-tw-s6a', 'pokemon-tcgdex-tw-s6h', 'pokemon-tcgdex-tw-s6k', 'pokemon-tcgdex-tw-s5a', 'pokemon-tcgdex-tw-s5r', 'pokemon-tcgdex-tw-s5i')
      union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
        t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
    ) r cross join (values ('s7d'), ('s7r'), ('s6a'), ('s6h'), ('s6k'), ('s5a'), ('s5r'), ('s5i')) v(code)
    where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
  ) x on x.code = lower(p.code) and x.bare = ltrim(p.num, '0')
  where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch3-20261229';
  if bad is not null then raise exception '已有同號的卡或版本：%', bad; end if;
  select string_agg(c.id, ', ') into bad from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch3-20261229' or c.source is distinct from 'tcgplayer';
  if bad is not null then raise exception '已有同 id 的別張卡：%', bad; end if;
  select string_agg(k.id, ', ') into bad from tw_secret p join public.tcg_canonical_cards k on k.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.tcg_cards c where c.id = k.id);
  if bad is not null then raise exception '已有同 id 的作品列，但沒有這一批的卡：%', bad; end if;
end $$;

create temp table tw_secret_done on commit drop as select 0 cards, 0 printings, 0 images;

with c as (
  insert into public.tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, rarity, rarity_tier, name_zh, name_ja, name_en, aliases, search_text, source, data_status, metadata)
  select 'pokemon-curated-tw-' || lower(p.code || '-' || p.num), 'pokemon-curated-tw-' || lower(p.code || '-' || p.num), 'pokemon', 'pokemon-tcgdex-tw-' || lower(code), code || '-' || num, num,
    p.rarity, r.rarity_tier, name_zh, name_ja, name_en, array[code || '-' || num], concat_ws(' ', name_zh, num, code || '-' || num, lower(code) || num, name_ja, name_en,
      -- 站上卡名有全形字時，搜尋文字多存一份半形小寫（和 catalog-sync 的 searchText 相同），不然用半形搜不到。
      nullif(lower(normalize(name_zh, NFKC)), lower(name_zh))), 'tcgplayer', 'pending',
    jsonb_build_object('curatedBatch', 'pokemon-tw-secret-batch3-20261229', 'referenceUrl', 'https://www.tcgplayer.com/product/' || product, 'nameZhOfficialCard', zh_card, 'jpCounterpart', jp_card)
  from tw_secret p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  -- 先排除已有的卡：寫入前的觸發器在 on conflict 略過時仍會改作品列。
  where not exists (select 1 from public.tcg_cards x where x.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num))
  on conflict (id) do nothing returning id
), i as (
  -- source_url 留空：卡片頁會把這個網址寫成「官方卡表」，這批不是官方來源。
  insert into public.tcg_printings (card_id, series_id, provider_id, region, language, source_locale, local_set_code, local_card_number, rarity, rarity_code, rarity_label, source, data_status, image_rights_status, image_rehost_required, metadata)
  select 'pokemon-curated-tw-' || lower(p.code || '-' || p.num), 'pokemon-tcgdex-tw-' || lower(code), code || '-' || num, 'TW', 'zh-Hant-TW', 'zh-Hant-TW', code, num,
    p.rarity, p.rarity, r.rarity_label, 'tcgplayer', 'pending', 'not-provided', false,
    -- 看到實卡後拿掉 officialListing，並把 data_status 改成 verified，「依日版推定」就會消失；只對過中文卡面的改成 tw-not-listed（ADR 0078）。
    jsonb_build_object('curatedBatch', 'pokemon-tw-secret-batch3-20261229', 'officialListing', 'tw-jp-inferred')
  from tw_secret p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  on conflict do nothing returning card_id
)
update tw_secret_done set cards = (select count(*) from c), printings = (select count(*) from i);

-- 日版圖：寫法和 20261229120000 相同。rights_note 的 stand-in: 讓補圖工具仍把這些卡當成缺台版圖。已有任何卡圖就略過。
with i as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select c.id, c.id, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/fit-in/400x400/' || p.product || '.jpg', 'https://www.tcgplayer.com/product/' || p.product, false, 'not-provided', 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch3-20261229） stand-in:' || p.jp_card
  from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.card_images x where x.card_id = c.id)
    and not exists (select 1 from public.tcg_printings t where t.card_id = c.id and t.image_url is not null)
  on conflict do nothing returning 1
)
update tw_secret_done set images = (select count(*) from i);

do $$ begin
  if (select count(*) from tw_secret p
      join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num) and c.canonical_id = c.id and c.metadata->>'curatedBatch' = 'pokemon-tw-secret-batch3-20261229'
      join public.tcg_printings t on t.card_id = c.id and t.source = 'tcgplayer' and t.region = 'TW' and t.local_card_number = p.num and t.rarity_code = p.rarity) <> 196
    or (select count(*) from public.tcg_cards where metadata->>'curatedBatch' = 'pokemon-tw-secret-batch3-20261229') <> 196 then
    raise exception '寫入後不是正好 196 張卡、196 筆版本，全部退回';
  end if;
end $$;

select cards inserted_cards, printings inserted_printings, images inserted_images from tw_secret_done;

commit;
