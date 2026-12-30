-- 台版舊彈大獎卡第二批 181 張（S9 27、S9a 26、S8 29、S8b 99）：台灣官方搜尋沒有列的卡，並暫用同一張卡的日版圖（ADR 0078）。
-- 只新增、可重跑（第二次卡片、版本、圖片都是 0 筆），不動既有的卡。台日同號是推定：source 標 tcgplayer（日版資料），data_status 為 pending，這批都沒對過中文卡面，直接標「依日版推定」與「暫用日版卡圖」。
-- 會顯示這兩個標示的程式已上線（PR #333、#345），這份可以直接套用，不用部署。寫入前不要先開這些卡牆，免得快取留住舊畫面。先跑 docs/evidence/curated/pokemon-tw-secret-batch2-20261229/preflight.sql。
-- 復原：supabase/rollback/20261229170000_pokemon_tw_secret_batch2.down.sql；只撤圖用 20261229170000_pokemon_tw_secret_batch2.images.down.sql。逐張依據：docs/evidence/curated/pokemon-tw-secret-batch2-20261229/cards.csv。
-- 避開每小時 :25（browse-keys-publish）與 :38～:43（price-reference-refresh）套用。

begin;
set local lock_timeout = '3s';

-- 台版卡號、稀有度、中文／日文／英文名、中文名取自哪張台灣官方卡、對應的日版卡（只記錄，不連結）、TCGplayer 日版商品編號
create temp table tw_secret (code text, num text, rarity text, name_zh text, name_ja text, name_en text, zh_card text, jp_card text, product text) on commit drop;
insert into tw_secret values
  ('S9', '101', 'SR', '謝米V', 'シェイミV', 'Shaymin V', 'S9-012', 'S9-101/100', '569729'),
  ('S9', '102', 'SR', '噴火龍V', 'リザードンV', 'Charizard V', 'S9-014', 'S9-102/100', '569730'),
  ('S9', '103', 'SR', '噴火龍V', 'リザードンV', 'Charizard V', 'S9-014', 'S9-103/100', '569731'),
  ('S9', '104', 'SR', '霓虹魚V', 'ネオラントV', 'Lumineon V', 'S9-030', 'S9-104/100', '569732'),
  ('S9', '105', 'SR', '霓虹魚V', 'ネオラントV', 'Lumineon V', 'S9-030', 'S9-105/100', '569733'),
  ('S9', '106', 'SR', '雷丘V', 'ライチュウV', 'Raichu V', 'S9-034', 'S9-106/100', '569734'),
  ('S9', '107', 'SR', '風妖精V', 'エルフーンV', 'Whimsicott V', 'S9-049', 'S9-107/100', '569735'),
  ('S9', '108', 'SR', '烏鴉頭頭V', 'ドンカラスV', 'Honchkrow V', 'S9-064', 'S9-108/100', '569736'),
  ('S9', '109', 'SR', '烏鴉頭頭V', 'ドンカラスV', 'Honchkrow V', 'S9-064', 'S9-109/100', '569737'),
  ('S9', '110', 'SR', '沙漠蜻蜓V', 'フライゴンV', 'Flygon V', 'S9-072', 'S9-110/100', '569738'),
  ('S9', '111', 'SR', '阿爾宙斯V', 'アルセウスV', 'Arceus V', 'S9-083', 'S9-111/100', '569739'),
  ('S9', '112', 'SR', '阿爾宙斯V', 'アルセウスV', 'Arceus V', 'S9-083', 'S9-112/100', '569740'),
  ('S9', '113', 'SR', '營火專家', 'キャンプファイヤー', 'Kindler', 'S9-092', 'S9-113/100', '569741'),
  ('S9', '114', 'SR', '竹蘭的霸氣', 'シロナの覇気', 'Cynthia''s Ambition', 'S9-093', 'S9-114/100', '569742'),
  ('S9', '115', 'SR', '黑連的關心', 'チェレンの気くばり', 'Cheren''s Care', 'S9-094', 'S9-115/100', '569743'),
  ('S9', '116', 'SR', '濱名的後援', 'ハマナのバックアップ', 'Roseanne''s Backup', 'S9-096', 'S9-116/100', '569744'),
  ('S9', '117', 'HR', '謝米VSTAR', 'シェイミVSTAR', 'Shaymin VSTAR', 'S9-013', 'S9-117/100', '569745'),
  ('S9', '118', 'HR', '噴火龍VSTAR', 'リザードンVSTAR', 'Charizard VSTAR', 'S9-015', 'S9-118/100', '569746'),
  ('S9', '119', 'HR', '風妖精VSTAR', 'エルフーンVSTAR', 'Whimsicott VSTAR', 'S9-050', 'S9-119/100', '569747'),
  ('S9', '120', 'HR', '阿爾宙斯VSTAR', 'アルセウスVSTAR', 'Arceus VSTAR', 'S9-084', 'S9-120/100', '569748'),
  ('S9', '121', 'HR', '營火專家', 'キャンプファイヤー', 'Kindler', 'S9-092', 'S9-121/100', '569749'),
  ('S9', '122', 'HR', '竹蘭的霸氣', 'シロナの覇気', 'Cynthia''s Ambition', 'S9-093', 'S9-122/100', '569750'),
  ('S9', '123', 'HR', '黑連的關心', 'チェレンの気くばり', 'Cheren''s Care', 'S9-094', 'S9-123/100', '569751'),
  ('S9', '124', 'HR', '濱名的後援', 'ハマナのバックアップ', 'Roseanne''s Backup', 'S9-096', 'S9-124/100', '569752'),
  ('S9', '125', 'UR', '阿爾宙斯VSTAR', 'アルセウスVSTAR', 'Arceus VSTAR', 'S9-084', 'S9-125/100', '569753'),
  ('S9', '126', 'UR', '高級球', 'ハイパーボール', 'Ultra Ball', 'S9-089', 'S9-126/100', '569754'),
  ('S9', '127', 'UR', '熔岩的瀑布深潭', 'マグマの滝壺', 'Magma Basin', 'S9-099', 'S9-127/100', '569755'),
  ('S9a', '068', 'CHR', '羅絲雷朵', 'ロズレイド', 'Roserade', 'S9a-007', 'S9a-068/067', '570638'),
  ('S9a', '069', 'CHR', '水晶燈火靈', 'シャンデラ', 'Chandelure', 'S9a-014', 'S9a-069/067', '570639'),
  ('S9a', '070', 'CHR', '詭角鹿', 'アヤシシ', 'Wyrdeer', 'S9a-036', 'S9a-070/067', '570640'),
  ('S9a', '071', 'CHR', '劈斧螳螂', 'バサギリ', 'Kleavor', 'S9a-046', 'S9a-071/067', '570641'),
  ('S9a', '072', 'CHR', '大狼犬', 'グラエナ', 'Mightyena', 'S9a-050', 'S9a-072/067', '570642'),
  ('S9a', '073', 'CHR', '咕咕', 'ホーホー', 'Hoothoot', 'S9a-055', 'S9a-073/067', '570643'),
  ('S9a', '074', 'SR', '畢力吉翁V', 'ビリジオンV', 'Virizion V', 'S9a-010', 'S9a-074/067', '570644'),
  ('S9a', '075', 'SR', '寶石海星V', 'スターミーV', 'Starmie V', 'S9a-017', 'S9a-075/067', '570645'),
  ('S9a', '076', 'SR', '洗翠 火爆獸V', 'ヒスイ バクフーンV', 'Hisuian Typhlosion V', 'S9a-028', 'S9a-076/067', '570646'),
  ('S9a', '077', 'SR', '洗翠 狙射樹梟V', 'ヒスイ ジュナイパーV', 'Hisuian Decidueye V', 'S9a-044', 'S9a-077/067', '570647'),
  ('S9a', '078', 'SR', '洗翠 大劍鬼V', 'ヒスイ ダイケンキV', 'Hisuian Samurott V', 'S9a-052', 'S9a-078/067', '570648'),
  ('S9a', '079', 'SR', '烈咬陸鯊V', 'ガブリアスV', 'Garchomp V', 'S9a-054', 'S9a-079/067', '570649'),
  ('S9a', '080', 'SR', '星月', 'シマボシ', 'Cyllene', 'S9a-064', 'S9a-080/067', '570650'),
  ('S9a', '081', 'SR', '杜娟', 'ツツジ', 'Roxanne', 'S9a-065', 'S9a-081/067', '570651'),
  ('S9a', '082', 'SR', '馬加木', 'デンボク', 'Kamado', 'S9a-066', 'S9a-082/067', '570652'),
  ('S9a', '083', 'CSR', '寶石海星V', 'スターミーV', 'Starmie V', 'S9a-017', 'S9a-083/067', '570653'),
  ('S9a', '084', 'CSR', '烈咬陸鯊V', 'ガブリアスV', 'Garchomp V', 'S9a-054', 'S9a-084/067', '570654'),
  ('S9a', '085', 'HR', '洗翠 火爆獸VSTAR', 'ヒスイ バクフーンVSTAR', 'Hisuian Typhlosion VSTAR', 'S9a-029', 'S9a-085/067', '570655'),
  ('S9a', '086', 'HR', '洗翠 狙射樹梟VSTAR', 'ヒスイ ジュナイパーVSTAR', 'Hisuian Decidueye VSTAR', 'S9a-045', 'S9a-086/067', '570656'),
  ('S9a', '087', 'HR', '洗翠 大劍鬼VSTAR', 'ヒスイ ダイケンキVSTAR', 'Hisuian Samurott VSTAR', 'S9a-053', 'S9a-087/067', '570657'),
  ('S9a', '088', 'HR', '星月', 'シマボシ', 'Cyllene', 'S9a-064', 'S9a-088/067', '570658'),
  ('S9a', '089', 'HR', '杜娟', 'ツツジ', 'Roxanne', 'S9a-065', 'S9a-089/067', '570659'),
  ('S9a', '090', 'HR', '馬加木', 'デンボク', 'Kamado', 'S9a-066', 'S9a-090/067', '570660'),
  ('S9a', '091', 'UR', '洗翠 大劍鬼VSTAR', 'ヒスイ ダイケンキVSTAR', 'Hisuian Samurott VSTAR', 'S9a-053', 'S9a-091/067', '570661'),
  ('S9a', '092', 'UR', '講究腰帶', 'こだわりベルト', 'Choice Belt', 'S9-090', 'S9a-092/067', '570662'),
  ('S9a', '093', 'UR', '祝慶村', 'コトブキムラ', 'Jubilife Village', 'S9a-067', 'S9a-093/067', '570663'),
  ('S8', '101', 'SR', '甜冷美后V', 'アマージョV', 'Tsareena V', 'S8-011', 'S8-101/100', '569602'),
  ('S8', '102', 'SR', '水晶燈火靈V', 'シャンデラV', 'Chandelure V', 'S8-014', 'S8-102/100', '569603'),
  ('S8', '103', 'SR', '好勝毛蟹V', 'ケケンカニV', 'Crabominable V', 'S8-026', 'S8-103/100', '569604'),
  ('S8', '104', 'SR', '逐電犬V', 'パルスワンV', 'Boltund V', 'S8-034', 'S8-104/100', '569605'),
  ('S8', '105', 'SR', '夢幻V', 'ミュウV', 'Mew V', 'S8-039', 'S8-105/100', '569606'),
  ('S8', '106', 'SR', '夢幻V', 'ミュウV', 'Mew V', 'S8-039', 'S8-106/100', '569607'),
  ('S8', '107', 'SR', '胡帕V', 'フーパV', 'Hoopa V', 'S8-066', 'S8-107/100', '569608'),
  ('S8', '108', 'SR', '蓋諾賽克特V', 'ゲノセクトV', 'Genesect V', 'S8-069', 'S8-108/100', '569609'),
  ('S8', '109', 'SR', '蓋諾賽克特V', 'ゲノセクトV', 'Genesect V', 'S8-069', 'S8-109/100', '569610'),
  ('S8', '110', 'SR', '藏飽栗鼠V', 'ヨクバリスV', 'Greedent V', 'S8-085', 'S8-110/100', '569611'),
  ('S8', '111', 'SR', '藏飽栗鼠V', 'ヨクバリスV', 'Greedent V', 'S8-085', 'S8-111/100', '569612'),
  ('S8', '112', 'SR', '花月', 'カゲツ', 'Sidney', 'S8-095', 'S8-112/100', '569613'),
  ('S8', '113', 'SR', '小菊兒的璀璨', 'カミツレのきらめき', 'Elesa''s Sparkle', 'S8-096', 'S8-113/100', '569614'),
  ('S8', '114', 'SR', '舞者', 'ダンサー', 'Dancer', 'S8-097', 'S8-114/100', '569615'),
  ('S8', '115', 'SR', '伯特與天桐與寇恩', 'ポッドとデントとコーン', 'Chili & Cilan & Cress', 'S8-098', 'S8-115/100', '569616'),
  ('S8', '116', 'HR', '水晶燈火靈VMAX', 'シャンデラVMAX', 'Chandelure VMAX', 'S8-015', 'S8-116/100', '569617'),
  ('S8', '117', 'HR', '逐電犬VMAX', 'パルスワンVMAX', 'Boltund VMAX', 'S8-035', 'S8-117/100', '569618'),
  ('S8', '118', 'HR', '夢幻VMAX', 'ミュウVMAX', 'Mew VMAX', 'S8-040', 'S8-118/100', '569619'),
  ('S8', '119', 'HR', '夢幻VMAX', 'ミュウVMAX', 'Mew VMAX', 'S8-040', 'S8-119/100', '569620'),
  ('S8', '120', 'HR', '藏飽栗鼠VMAX', 'ヨクバリスVMAX', 'Greedent VMAX', 'S8-086', 'S8-120/100', '569621'),
  ('S8', '121', 'HR', '花月', 'カゲツ', 'Sidney', 'S8-095', 'S8-121/100', '569622'),
  ('S8', '122', 'HR', '小菊兒的璀璨', 'カミツレのきらめき', 'Elesa''s Sparkle', 'S8-096', 'S8-122/100', '569623'),
  ('S8', '123', 'HR', '舞者', 'ダンサー', 'Dancer', 'S8-097', 'S8-123/100', '569624'),
  ('S8', '124', 'HR', '伯特與天桐與寇恩', 'ポッドとデントとコーン', 'Chili & Cilan & Cress', 'S8-098', 'S8-124/100', '569625'),
  ('S8', '125', 'UR', '茸茸羊', 'モココ', 'Flaaffy', 'S6K-019', 'S8-125/100', '569626'),
  ('S8', '126', 'UR', '強力糖錠', 'パワータブレット', 'Power Tablet', 'S8-092', 'S8-126/100', '569627'),
  ('S8', '127', 'UR', '訓練場地', 'トレーニングコート', 'Training Court', 'S4a-180', 'S8-127/100', '569628'),
  ('S8', '128', 'UR', '基本草能量', '基本草エネルギー', 'Grass Energy', 'S8a-GRA', 'S8-128/100', '577430'),
  ('S8', '129', 'UR', '基本火能量', '基本炎エネルギー', 'Fire Energy', 'S8a-FIR', 'S8-129/100', '577431'),
  ('S8b', '185', 'CHR', '暴雪王', 'ユキノオー', 'Abomasnow', 'S8b-008', 'S8b-185/184', '571437'),
  ('S8b', '186', 'CHR', '蘋裹龍', 'アップリュー', 'Flapple', 'S8b-013', 'S8b-186/184', '571438'),
  ('S8b', '187', 'CHR', '噴火龍', 'リザードン', 'Charizard', 'S8b-017', 'S8b-187/184', '571439'),
  ('S8b', '188', 'CHR', '火伊布', 'ブースター', 'Flareon', 'S8b-018', 'S8b-188/184', '571440'),
  ('S8b', '189', 'CHR', '水伊布', 'シャワーズ', 'Vaporeon', 'S8b-029', 'S8b-189/184', '571441'),
  ('S8b', '190', 'CHR', '刺龍王', 'キングドラ', 'Kingdra', 'S8b-026', 'S8b-190/184', '571442'),
  ('S8b', '191', 'CHR', '章魚桶', 'オクタン', 'Octillery', 'S8b-031', 'S8b-191/184', '571443'),
  ('S8b', '192', 'CHR', '雪絨蛾', 'モスノウ', 'Frosmoth', 'S8b-040', 'S8b-192/184', '571444'),
  ('S8b', '193', 'CHR', '雷伊布', 'サンダース', 'Jolteon', 'S8b-049', 'S8b-193/184', '571445'),
  ('S8b', '194', 'CHR', '茸茸羊', 'モココ', 'Flaaffy', 'S8b-052', 'S8b-194/184', '571446'),
  ('S8b', '195', 'CHR', '捷克羅姆', 'ゼクロム', 'Zekrom', 'S8b-053', 'S8b-195/184', '571447'),
  ('S8b', '196', 'CHR', '沙奈朵', 'サーナイト', 'Gardevoir', 'S8b-063', 'S8b-196/184', '571448'),
  ('S8b', '197', 'CHR', '詛咒娃娃', 'ジュペッタ', 'Banette', 'S8b-065', 'S8b-197/184', '571449'),
  ('S8b', '198', 'CHR', '黑夜魔靈', 'ヨノワール', 'Dusknoir', 'S8b-068', 'S8b-198/184', '571450'),
  ('S8b', '199', 'CHR', '烏賊王', 'カラマネロ', 'Malamar', 'S8b-072', 'S8b-199/184', '571451'),
  ('S8b', '200', 'CHR', '咚咚鼠', 'デデンネ', 'Dedenne', 'S8b-073', 'S8b-200/184', '571452'),
  ('S8b', '201', 'CHR', '霜奶仙', 'マホイップ', 'Alcremie', 'S8b-081', 'S8b-201/184', '571453'),
  ('S8b', '202', 'CHR', '岩狗狗', 'イワンコ', 'Rockruff', 'S8b-086', 'S8b-202/184', '571454'),
  ('S8b', '203', 'CHR', '投擲猴', 'ナゲツケサル', 'Passimian', 'S8b-088', 'S8b-203/184', '571455'),
  ('S8b', '204', 'CHR', '列陣兵', 'タイレーツ', 'Falinks', 'S8b-089', 'S8b-204/184', '571456'),
  ('S8b', '205', 'CHR', '阿利多斯', 'アリアドス', 'Ariados', 'S8b-098', 'S8b-205/184', '571457'),
  ('S8b', '206', 'CHR', '黑魯加', 'ヘルガー', 'Houndoom', 'S8b-103', 'S8b-206/184', '571458'),
  ('S8b', '207', 'CHR', '伽勒爾 堵攔熊', 'ガラル タチフサグマ', 'Galarian Obstagoon', 'S8b-106', 'S8b-207/184', '571459'),
  ('S8b', '208', 'CHR', '青銅鐘', 'ドータクン', 'Bronzong', 'S8b-113', 'S8b-208/184', '571460'),
  ('S8b', '209', 'CHR', '赤面龍', 'クリムガン', 'Druddigon', 'S8b-121', 'S8b-209/184', '571461'),
  ('S8b', '210', 'CHR', '伊布', 'イーブイ', 'Eevee', 'S8b-125', 'S8b-210/184', '571462'),
  ('S8b', '211', 'CHR', '飄浮泡泡', 'ポワルン', 'Castform', 'S8b-128', 'S8b-211/184', '571463'),
  ('S8b', '212', 'CHR', '智揮猩', 'ヤレユータン', 'Oranguru', 'S8b-129', 'S8b-212/184', '571464'),
  ('S8b', '213', 'CSR', '音箱蟀V', 'コロトックV', 'Kricketune V', 'S8b-004', 'S8b-213/184', '571465'),
  ('S8b', '214', 'CSR', '以歐路普V', 'イオルブV', 'Orbeetle V', 'S8b-010', 'S8b-214/184', '571466'),
  ('S8b', '215', 'CSR', '以歐路普VMAX', 'イオルブVMAX', 'Orbeetle VMAX', 'S8b-011', 'S8b-215/184', '571467'),
  ('S8b', '216', 'CSR', '火焰雞V', 'バシャーモV', 'Blaziken V', 'S8b-019', 'S8b-216/184', '571468'),
  ('S8b', '217', 'CSR', '火焰雞VMAX', 'バシャーモVMAX', 'Blaziken VMAX', 'S8b-020', 'S8b-217/184', '571469'),
  ('S8b', '218', 'CSR', '焚焰蚣V', 'マルヤクデV', 'Centiskorch V', 'S8b-022', 'S8b-218/184', '571470'),
  ('S8b', '219', 'CSR', '焚焰蚣VMAX', 'マルヤクデVMAX', 'Centiskorch VMAX', 'S8b-023', 'S8b-219/184', '571471'),
  ('S8b', '220', 'CSR', '白馬蕾冠王V', 'はくばバドレックスV', 'Ice Rider Calyrex V', 'S8b-043', 'S8b-220/184', '571472'),
  ('S8b', '221', 'CSR', '白馬蕾冠王VMAX', 'はくばバドレックスVMAX', 'Ice Rider Calyrex VMAX', 'S8b-044', 'S8b-221/184', '571473'),
  ('S8b', '222', 'CSR', '皮卡丘V', 'ピカチュウV', 'Pikachu V', 'S8b-045', 'S8b-222/184', '571474'),
  ('S8b', '223', 'CSR', '皮卡丘VMAX', 'ピカチュウVMAX', 'Pikachu VMAX', 'S8b-046', 'S8b-223/184', '571475'),
  ('S8b', '224', 'CSR', '捷拉奧拉V', 'ゼラオラV', 'Zeraora V', 'S8b-054', 'S8b-224/184', '571476'),
  ('S8b', '225', 'CSR', '逐電犬V', 'パルスワンV', 'Boltund V', 'S8b-055', 'S8b-225/184', '571477'),
  ('S8b', '226', 'CSR', '莫魯貝可V-UNION', 'モルペコV-UNION', 'Morpeko V-UNION', 'S8b-056', 'S8b-226/184', '571478'),
  ('S8b', '227', 'CSR', '莫魯貝可V-UNION', 'モルペコV-UNION', 'Morpeko V-UNION', 'S8b-057', 'S8b-227/184', '571479'),
  ('S8b', '228', 'CSR', '莫魯貝可V-UNION', 'モルペコV-UNION', 'Morpeko V-UNION', 'S8b-058', 'S8b-228/184', '571480'),
  ('S8b', '229', 'CSR', '莫魯貝可V-UNION', 'モルペコV-UNION', 'Morpeko V-UNION', 'S8b-059', 'S8b-229/184', '571481'),
  ('S8b', '230', 'CSR', '伽勒爾 急凍鳥V', 'ガラル フリーザーV', 'Galarian Articuno V', 'S8b-060', 'S8b-230/184', '571482'),
  ('S8b', '231', 'CSR', '仙子伊布V', 'ニンフィアV', 'Sylveon V', 'S8b-074', 'S8b-231/184', '571483'),
  ('S8b', '232', 'CSR', '仙子伊布VMAX', 'ニンフィアVMAX', 'Sylveon VMAX', 'S8b-075', 'S8b-232/184', '571484'),
  ('S8b', '233', 'CSR', '謎擬ＱV', 'ミミッキュV', 'Mimikyu V', 'S8b-076', 'S8b-233/184', '571485'),
  ('S8b', '234', 'CSR', '謎擬ＱVMAX', 'ミミッキュVMAX', 'Mimikyu VMAX', 'S8b-077', 'S8b-234/184', '571486'),
  ('S8b', '235', 'CSR', '黑馬蕾冠王V', 'こくばバドレックスV', 'Shadow Rider Calyrex V', 'S8b-082', 'S8b-235/184', '571487'),
  ('S8b', '236', 'CSR', '黑馬蕾冠王VMAX', 'こくばバドレックスVMAX', 'Shadow Rider Calyrex VMAX', 'S8b-083', 'S8b-236/184', '571488'),
  ('S8b', '237', 'CSR', '伽勒爾 閃電鳥V', 'ガラル サンダーV', 'Galarian Zapdos V', 'S8b-084', 'S8b-237/184', '571489'),
  ('S8b', '238', 'CSR', '一擊武道熊師V', 'いちげきウーラオスV', 'Single Strike Urshifu V', 'S8b-092', 'S8b-238/184', '571490'),
  ('S8b', '239', 'CSR', '一擊武道熊師VMAX', 'いちげきウーラオスVMAX', 'Single Strike Urshifu VMAX', 'S8b-093', 'S8b-239/184', '571491'),
  ('S8b', '240', 'CSR', '連擊武道熊師V', 'れんげきウーラオスV', 'Rapid Strike Urshifu V', 'S8b-094', 'S8b-240/184', '571492'),
  ('S8b', '241', 'CSR', '連擊武道熊師VMAX', 'れんげきウーラオスVMAX', 'Rapid Strike Urshifu VMAX', 'S8b-095', 'S8b-241/184', '571493'),
  ('S8b', '242', 'CSR', '伽勒爾 火焰鳥V', 'ガラル ファイヤーV', 'Galarian Moltres V', 'S8b-096', 'S8b-242/184', '571494'),
  ('S8b', '243', 'CSR', '叉字蝠V', 'クロバットV', 'Crobat V', 'S8b-099', 'S8b-243/184', '571495'),
  ('S8b', '244', 'CSR', '月亮伊布V', 'ブラッキーV', 'Umbreon V', 'S8b-100', 'S8b-244/184', '571496'),
  ('S8b', '245', 'CSR', '月亮伊布VMAX', 'ブラッキーVMAX', 'Umbreon VMAX', 'S8b-101', 'S8b-245/184', '571497'),
  ('S8b', '246', 'CSR', '無極汰那V', 'ムゲンダイナV', 'Eternatus V', 'S8b-109', 'S8b-246/184', '571498'),
  ('S8b', '247', 'CSR', '無極汰那VMAX', 'ムゲンダイナVMAX', 'Eternatus VMAX', 'S8b-110', 'S8b-247/184', '571499'),
  ('S8b', '248', 'CSR', '鋼鎧鴉V', 'アーマーガアV', 'Corviknight V', 'S8b-115', 'S8b-248/184', '571500'),
  ('S8b', '249', 'CSR', '鋼鎧鴉VMAX', 'アーマーガアVMAX', 'Corviknight VMAX', 'S8b-116', 'S8b-249/184', '571501'),
  ('S8b', '250', 'CSR', '蒼響V', 'ザシアンV', 'Zacian V', 'S8b-117', 'S8b-250/184', '571502'),
  ('S8b', '251', 'CSR', '藏瑪然特V', 'ザマゼンタV', 'Zamazenta V', 'S8b-118', 'S8b-251/184', '571503'),
  ('S8b', '252', 'CSR', '烈空坐VMAX', 'レックウザVMAX', 'Rayquaza VMAX', 'S8b-120', 'S8b-252/184', '571504'),
  ('S8b', '253', 'CSR', '鋁鋼龍VMAX', 'ジュラルドンVMAX', 'Duraludon VMAX', 'S8b-123', 'S8b-253/184', '571505'),
  ('S8b', '254', 'CSR', '幸福蛋V', 'ハピナスV', 'Blissey V', 'S8b-127', 'S8b-254/184', '571506'),
  ('S8b', '255', 'SR', '阿塞蘿拉的預感', 'アセロラの予感', 'Acerola''s Premonition', 'S8b-148', 'S8b-255/184', '571507'),
  ('S8b', '256', 'SR', '歐尼奧', 'オニオン', 'Allister', 'SC2b-137', 'S8b-256/184', '571508'),
  ('S8b', '257', 'SR', '卡蕪', 'カブ', 'Kabu', 'SC2a-139', 'S8b-257/184', '571509'),
  ('S8b', '258', 'SR', '伽勒爾的夥伴', 'ガラルの仲間たち', 'Friends in Galar', 'S8b-149', 'S8b-258/184', '571510'),
  ('S8b', '259', 'SR', '奇巴納', 'キバナ', 'Raihan', 'S8b-150', 'S8b-259/184', '571511'),
  ('S8b', '260', 'SR', '西餐廚師', 'コック', 'Cook', 'SH-046', 'S8b-260/184', '571512'),
  ('S8b', '261', 'SR', '彩豆', 'サイトウ', 'Bea', 'S4-093', 'S8b-261/184', '571513'),
  ('S8b', '262', 'SR', '裁判', 'ジャッジマン', 'Judge', 'S11a-063', 'S8b-262/184', '571514'),
  ('S8b', '264', 'SR', '聶梓', 'ネズ', 'Piers', 'S4a-173', 'S8b-264/184', '571516'),
  ('S8b', '265', 'SR', '芭內特博士', 'バーネット博士', 'Professor Burnet', 'SP5-013', 'S8b-265/184', '571517'),
  ('S8b', '267', 'SR', '冒險家的發現', '冒険家の発見', 'Adventurer''s Discovery', 'S8b-157', 'S8b-267/184', '571518'),
  ('S8b', '268', 'SR', '老大的指令（弗拉達利）', 'ボスの指令', 'Boss''s Orders', 'S8b-158', 'S8b-268/184', '571519'),
  ('S8b', '269', 'SR', '波普菈', 'ポプラ', 'Opal', 'SC2a-141', 'S8b-269/184', '571520'),
  ('S8b', '270', 'SR', '瑪瓜', 'マクワ', 'Gordie', 'S6a-067', 'S8b-270/184', '571521'),
  ('S8b', '271', 'SR', '老闆', 'マスター', 'Café Master', 'S8b-159', 'S8b-271/184', '571522'),
  ('S8b', '272', 'SR', '馬士德 一擊流', 'マスタード いちげきのかた', 'Single Strike Style Mustard', 'S5I-068', 'S8b-272/184', '571523'),
  ('S8b', '273', 'SR', '馬士德 連擊流', 'マスタード れんげきのかた', 'Rapid Strike Style Mustard', 'S5R-067', 'S8b-273/184', '571524'),
  ('S8b', '274', 'SR', '美蓉', 'メロン', 'Melony', 'S8b-161', 'S8b-274/184', '571525'),
  ('S8b', '275', 'SR', '亞洛', 'ヤロー', 'Milo', 'SCB-144', 'S8b-275/184', '571526'),
  ('S8b', '276', 'SR', '小優', 'ユウリ', 'Gloria', 'S8b-163', 'S8b-276/184', '571527'),
  ('S8b', '277', 'SR', '露璃娜', 'ルリナ', 'Nessa', 'S8b-164', 'S8b-277/184', '571528'),
  ('S8b', '278', 'UR', '白馬蕾冠王VMAX', 'はくばバドレックスVMAX', 'Ice Rider Calyrex VMAX', 'S8b-044', 'S8b-278/184', '571529'),
  ('S8b', '279', 'UR', '皮卡丘VMAX', 'ピカチュウVMAX', 'Pikachu VMAX', 'S8b-046', 'S8b-279/184', '571530'),
  ('S8b', '280', 'UR', '夢幻VMAX', 'ミュウVMAX', 'Mew VMAX', 'S8-040', 'S8b-280/184', '571531'),
  ('S8b', '281', 'UR', '黑馬蕾冠王VMAX', 'こくばバドレックスVMAX', 'Shadow Rider Calyrex VMAX', 'S8b-083', 'S8b-281/184', '571532'),
  ('S8b', '282', 'UR', '一擊武道熊師VMAX', 'いちげきウーラオスVMAX', 'Single Strike Urshifu VMAX', 'S8b-093', 'S8b-282/184', '571533'),
  ('S8b', '283', 'UR', '連擊武道熊師VMAX', 'れんげきウーラオスVMAX', 'Rapid Strike Urshifu VMAX', 'S8b-095', 'S8b-283/184', '571534'),
  ('S8b', '284', 'UR', '烈空坐VMAX', 'レックウザVMAX', 'Rayquaza VMAX', 'S8b-120', 'S8b-284/184', '571535'),
  ('S8b', '285', 'UR', '鋁鋼龍VMAX', 'ジュラルドンVMAX', 'Duraludon VMAX', 'S8b-123', 'S8b-285/184', '571536');

-- 放錯庫、系列狀態和盤點時不同、中文名和站上官方卡不同、卡號或 id 已被別的資料占用：一律停，不寫入。
do $$
declare bad text;
begin
  if to_regclass('public.tcg_cards') is null or to_regclass('public.tcg_canonical_cards') is null then
    raise exception '這不是 CardScope 主庫';
  end if;
  if (select count(*) from tw_secret) <> 181 or (select count(distinct product) from tw_secret) <> 181 then raise exception '對照表不是正好 181 張'; end if;
  select string_agg(w.code || '=' || w.n, ', ') into bad
  from (select x.code, x.want, (select count(*) from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
      where s.id = 'pokemon-tcgdex-tw-' || lower(x.code) and s.game_id = 'pokemon' and s.region = 'TW'
        and c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch2-20261229') n
    from (values ('S9', 100), ('S9a', 67), ('S8', 100), ('S8b', 184)) x(code, want)) w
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
        from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-s9', 'pokemon-tcgdex-tw-s9a', 'pokemon-tcgdex-tw-s8', 'pokemon-tcgdex-tw-s8b')
      union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
        t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
    ) r cross join (values ('s9'), ('s9a'), ('s8'), ('s8b')) v(code)
    where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
  ) x on x.code = lower(p.code) and x.bare = ltrim(p.num, '0')
  where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch2-20261229';
  if bad is not null then raise exception '已有同號的卡或版本：%', bad; end if;
  select string_agg(c.id, ', ') into bad from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch2-20261229' or c.source is distinct from 'tcgplayer';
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
    jsonb_build_object('curatedBatch', 'pokemon-tw-secret-batch2-20261229', 'referenceUrl', 'https://www.tcgplayer.com/product/' || product, 'nameZhOfficialCard', zh_card, 'jpCounterpart', jp_card)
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
    jsonb_build_object('curatedBatch', 'pokemon-tw-secret-batch2-20261229', 'officialListing', 'tw-jp-inferred')
  from tw_secret p join public.tcg_rarities r on r.game_id = 'pokemon' and r.rarity_code = p.rarity
  on conflict do nothing returning card_id
)
update tw_secret_done set cards = (select count(*) from c), printings = (select count(*) from i);

-- 日版圖：寫法和 20261229120000 相同。rights_note 的 stand-in: 讓補圖工具仍把這些卡當成缺台版圖。已有任何卡圖就略過。
with i as (
  insert into public.card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status, rights_note)
  select c.id, c.id, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/fit-in/400x400/' || p.product || '.jpg', 'https://www.tcgplayer.com/product/' || p.product, false, 'not-provided', 'ADR 0078 暫用日版卡圖（pokemon-tw-secret-batch2-20261229） stand-in:' || p.jp_card
  from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.card_images x where x.card_id = c.id)
    and not exists (select 1 from public.tcg_printings t where t.card_id = c.id and t.image_url is not null)
  on conflict do nothing returning 1
)
update tw_secret_done set images = (select count(*) from i);

do $$ begin
  if (select count(*) from tw_secret p
      join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num) and c.canonical_id = c.id and c.metadata->>'curatedBatch' = 'pokemon-tw-secret-batch2-20261229'
      join public.tcg_printings t on t.card_id = c.id and t.source = 'tcgplayer' and t.region = 'TW' and t.local_card_number = p.num and t.rarity_code = p.rarity) <> 181
    or (select count(*) from public.tcg_cards where metadata->>'curatedBatch' = 'pokemon-tw-secret-batch2-20261229') <> 181 then
    raise exception '寫入後不是正好 181 張卡、181 筆版本，全部退回';
  end if;
end $$;

select cards inserted_cards, printings inserted_printings, images inserted_images from tw_secret_done;

commit;
