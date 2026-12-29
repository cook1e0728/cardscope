with tw_secret (code, num, rarity, name_zh, name_ja, name_en, zh_card, jp_card, product) as (values
  -- 上線前唯讀檢查：把正式 SQL 寫入前的檢查全部先跑一次。預期 0 筆；有任何一筆就不要套用（problem 是哪一項，target 是哪張卡或哪個系列）。套用後再跑仍是 0 筆（這一批自己不算）。
  -- 執行：node scripts/run-sql.mjs docs/evidence/curated/pokemon-tw-secret-batch4-20261229/preflight.sql --read-only
  -- 對照表和每一項條件都和 supabase/migrations/20261229171000_pokemon_tw_secret_batch4.sql 相同，要一起改（測試會比對）。
  ('S4a', '193', 'SR', '養鳥人', 'とりつかい', 'Bird Keeper', 'S4a-172', 'S4a-193/190', '571108'),
  ('S4a', '194', 'SR', '聶梓', 'ネズ', 'Piers', 'S4a-173', 'S4a-194/190', '571109'),
  ('S4a', '195', 'SR', '風露', 'フウロ', 'Skyla', 'SC1a-149', 'S4a-195/190', '571110'),
  ('S4a', '196', 'SR', '阿球', 'ボールガイ', 'Ball Guy', 'S4a-175', 'S4a-196/190', '571111'),
  ('S4a', '198', 'SR', '瑪俐', 'マリィ', 'Marnie', 'S4a-177', 'S4a-198/190', '571113'),
  ('S4a', '199', 'SR', '洛茲', 'ローズ', 'Rose', 'S4a-178', 'S4a-199/190', '571114'),
  ('S4a', '200', 'S', '木木梟', 'モクロー', 'Rowlet', 'S4a-001', 'S4a-200/190', '571115'),
  ('S4a', '201', 'S', '投羽梟', 'フクスロー', 'Dartrix', 'S4a-002', 'S4a-201/190', '571116'),
  ('S4a', '202', 'S', '狙射樹梟', 'ジュナイパー', 'Decidueye', 'S4a-003', 'S4a-202/190', '571117'),
  ('S4a', '203', 'S', '敲音猴', 'サルノリ', 'Grookey', 'S4a-006', 'S4a-203/190', '571118'),
  ('S4a', '204', 'S', '啪咚猴', 'バチンキー', 'Thwackey', 'S4a-007', 'S4a-204/190', '571119'),
  ('S4a', '205', 'S', '轟擂金剛猩', 'ゴリランダー', 'Rillaboom', 'S4a-008', 'S4a-205/190', '571120'),
  ('S4a', '206', 'S', '索偵蟲', 'サッチムシ', 'Blipbug', 'S4a-011', 'S4a-206/190', '571121'),
  ('S4a', '207', 'S', '天罩蟲', 'レドームシ', 'Dottler', 'S4a-012', 'S4a-207/190', '571122'),
  ('S4a', '208', 'S', '以歐路普', 'イオルブ', 'Orbeetle', 'S4a-013', 'S4a-208/190', '571123'),
  ('S4a', '209', 'S', '幼棉棉', 'ヒメンカ', 'Gossifleur', 'S4a-014', 'S4a-209/190', '571124'),
  ('S4a', '210', 'S', '白蓬蓬', 'ワタシラガ', 'Eldegoss', 'S4a-015', 'S4a-210/190', '571125'),
  ('S4a', '211', 'S', '啃果蟲', 'カジッチュ', 'Applin', 'S4a-017', 'S4a-211/190', '571126'),
  ('S4a', '212', 'S', '蘋裹龍', 'アップリュー', 'Flapple', 'S4a-018', 'S4a-212/190', '571127'),
  ('S4a', '213', 'S', '豐蜜龍', 'タルップル', 'Appletun', 'S4a-019', 'S4a-213/190', '571128'),
  ('S4a', '214', 'S', '炎兔兒', 'ヒバニー', 'Scorbunny', 'S4a-022', 'S4a-214/190', '571129'),
  ('S4a', '215', 'S', '騰蹴小將', 'ラビフット', 'Raboot', 'S4a-023', 'S4a-215/190', '571130'),
  ('S4a', '216', 'S', '閃焰王牌', 'エースバーン', 'Cinderace', 'S4a-024', 'S4a-216/190', '571131'),
  ('S4a', '217', 'S', '燒火蚣', 'ヤクデ', 'Sizzlipede', 'S4a-025', 'S4a-217/190', '571132'),
  ('S4a', '218', 'S', '焚焰蚣', 'マルヤクデ', 'Centiskorch', 'S4a-026', 'S4a-218/190', '571133'),
  ('S4a', '219', 'S', '伽勒爾 魔牆人偶', 'ガラル バリヤード', 'Galarian Mr. Mime', 'S4a-029', 'S4a-219/190', '571134'),
  ('S4a', '220', 'S', '伽勒爾 踏冰人偶', 'ガラル バリコオル', 'Galarian Mr. Rime', 'S4a-030', 'S4a-220/190', '571135'),
  ('S4a', '221', 'S', '水君', 'スイクン', 'Suicune', 'S4a-033', 'S4a-221/190', '571136'),
  ('S4a', '222', 'S', '伽勒爾 火紅不倒翁', 'ガラル ダルマッカ', 'Galarian Darumaka', 'S4a-037', 'S4a-222/190', '571137'),
  ('S4a', '223', 'S', '伽勒爾 達摩狒狒', 'ガラル ヒヒダルマ', 'Galarian Darmanitan', 'S4a-038', 'S4a-223/190', '571138'),
  ('S4a', '224', 'S', '淚眼蜥', 'メッソン', 'Sobble', 'S4a-039', 'S4a-224/190', '571139'),
  ('S4a', '225', 'S', '變澀蜥', 'ジメレオン', 'Drizzile', 'S4a-040', 'S4a-225/190', '571140'),
  ('S4a', '226', 'S', '千面避役', 'インテレオン', 'Inteleon', 'S4a-041', 'S4a-226/190', '571141'),
  ('S4a', '227', 'S', '咬咬龜', 'カムカメ', 'Chewtle', 'S4a-042', 'S4a-227/190', '571142'),
  ('S4a', '228', 'S', '暴噬龜', 'カジリガメ', 'Drednaw', 'S4a-043', 'S4a-228/190', '571143'),
  ('S4a', '229', 'S', '古月鳥', 'ウッウ', 'Cramorant', 'S4a-044', 'S4a-229/190', '571144'),
  ('S4a', '230', 'S', '刺梭魚', 'サシカマス', 'Arrokuda', 'S4a-045', 'S4a-230/190', '571145'),
  ('S4a', '231', 'S', '戽斗尖梭', 'カマスジョー', 'Barraskewda', 'S4a-046', 'S4a-231/190', '571146'),
  ('S4a', '232', 'S', '雪吞蟲', 'ユキハミ', 'Snom', 'S4a-047', 'S4a-232/190', '571147'),
  ('S4a', '233', 'S', '雪絨蛾', 'モスノウ', 'Frosmoth', 'S4a-048', 'S4a-233/190', '571148'),
  ('S4a', '234', 'S', '冰砌鵝', 'コオリッポ', 'Eiscue', 'S4a-049', 'S4a-234/190', '571149'),
  ('S4a', '235', 'S', '鰓魚龍', 'ウオノラゴン', 'Dracovish', 'S4a-050', 'S4a-235/190', '571150'),
  ('S4a', '236', 'S', '鰓魚海獸', 'ウオチルドン', 'Arctovish', 'S4a-051', 'S4a-236/190', '571151'),
  ('S4a', '237', 'S', '洛托姆', 'ロトム', 'Rotom', 'S4a-052', 'S4a-237/190', '571152'),
  ('S4a', '238', 'S', '來電汪', 'ワンパチ', 'Yamper', 'S4a-054', 'S4a-238/190', '571153'),
  ('S4a', '239', 'S', '逐電犬', 'パルスワン', 'Boltund', 'S4a-055', 'S4a-239/190', '571154'),
  ('S4a', '240', 'S', '毒電嬰', 'エレズン', 'Toxel', 'S4a-057', 'S4a-240/190', '571155'),
  ('S4a', '241', 'S', '顫弦蠑螈', 'ストリンダー', 'Toxtricity', 'S4a-058', 'S4a-241/190', '571156'),
  ('S4a', '242', 'S', '啪嚓海膽', 'バチンウニ', 'Pincurchin', 'S4a-061', 'S4a-242/190', '571157'),
  ('S4a', '243', 'S', '莫魯貝可', 'モルペコ', 'Morpeko', 'S4a-062', 'S4a-243/190', '571158'),
  ('S4a', '244', 'S', '雷鳥龍', 'パッチラゴン', 'Dracozolt', 'S4a-063', 'S4a-244/190', '571159'),
  ('S4a', '245', 'S', '雷鳥海獸', 'パッチルドン', 'Arctozolt', 'S4a-064', 'S4a-245/190', '571160'),
  ('S4a', '246', 'S', '伽勒爾 小火馬', 'ガラル ポニータ', 'Galarian Ponyta', 'S4a-067', 'S4a-246/190', '571161'),
  ('S4a', '247', 'S', '伽勒爾 烈焰馬', 'ガラル ギャロップ', 'Galarian Rapidash', 'S4a-068', 'S4a-247/190', '571162'),
  ('S4a', '248', 'S', '伽勒爾 太陽珊瑚', 'ガラル サニーゴ', 'Galarian Corsola', 'S4a-072', 'S4a-248/190', '571163'),
  ('S4a', '249', 'S', '伽勒爾 魔靈珊瑚', 'ガラル サニゴーン', 'Galarian Cursola', 'S4a-073', 'S4a-249/190', '571164'),
  ('S4a', '250', 'S', '咚咚鼠', 'デデンネ', 'Dedenne', 'S4a-075', 'S4a-250/190', '571165'),
  ('S4a', '251', 'S', '來悲茶', 'ヤバチャ', 'Sinistea', 'S4a-076', 'S4a-251/190', '571166'),
  ('S4a', '252', 'S', '怖思壺', 'ポットデス', 'Polteageist', 'S4a-077', 'S4a-252/190', '571167'),
  ('S4a', '253', 'S', '迷布莉姆', 'ミブリム', 'Hatenna', 'S4a-078', 'S4a-253/190', '571168'),
  ('S4a', '254', 'S', '提布莉姆', 'テブリム', 'Hattrem', 'S4a-079', 'S4a-254/190', '571169'),
  ('S4a', '255', 'S', '布莉姆溫', 'ブリムオン', 'Hatterene', 'S4a-080', 'S4a-255/190', '571170'),
  ('S4a', '256', 'S', '小仙奶', 'マホミル', 'Milcery', 'S4a-081', 'S4a-256/190', '571171'),
  ('S4a', '257', 'S', '霜奶仙', 'マホイップ', 'Alcremie', 'S4a-082', 'S4a-257/190', '571172'),
  ('S4a', '258', 'S', '愛管侍', 'イエッサン', 'Indeedee', 'S4a-083', 'S4a-258/190', '571173'),
  ('S4a', '259', 'S', '多龍梅西亞', 'ドラメシヤ', 'Dreepy', 'S4a-085', 'S4a-259/190', '571174'),
  ('S4a', '260', 'S', '多龍奇', 'ドロンチ', 'Drakloak', 'S4a-086', 'S4a-260/190', '571175'),
  ('S4a', '261', 'S', '多龍巴魯托', 'ドラパルト', 'Dragapult', 'S4a-087', 'S4a-261/190', '571176'),
  ('S4a', '262', 'S', '伽勒爾 大蔥鴨', 'ガラル カモネギ', 'Galarian Farfetch''d', 'S4a-090', 'S4a-262/190', '571177'),
  ('S4a', '263', 'S', '伽勒爾 蔥遊兵', 'ガラル ネギガナイト', 'Galarian Sirfetch''d', 'S4a-091', 'S4a-263/190', '571178'),
  ('S4a', '264', 'S', '伽勒爾 哭哭面具', 'ガラル デスマス', 'Galarian Yamask', 'S4a-092', 'S4a-264/190', '571179'),
  ('S4a', '265', 'S', '伽勒爾 死神板', 'ガラル デスバーン', 'Galarian Runerigus', 'S4a-093', 'S4a-265/190', '571180'),
  ('S4a', '266', 'S', '小炭仔', 'タンドン', 'Rolycoly', 'S4a-094', 'S4a-266/190', '571181'),
  ('S4a', '267', 'S', '大炭車', 'トロッゴン', 'Carkol', 'S4a-095', 'S4a-267/190', '571182'),
  ('S4a', '268', 'S', '巨炭山', 'セキタンザン', 'Coalossal', 'S4a-096', 'S4a-268/190', '571183'),
  ('S4a', '269', 'S', '沙包蛇', 'スナヘビ', 'Silicobra', 'S4a-097', 'S4a-269/190', '571184'),
  ('S4a', '270', 'S', '沙螺蟒', 'サダイジャ', 'Sandaconda', 'S4a-098', 'S4a-270/190', '571185'),
  ('S4a', '271', 'S', '拳拳蛸', 'タタッコ', 'Clobbopus', 'S4a-099', 'S4a-271/190', '571186'),
  ('S4a', '272', 'S', '八爪武師', 'オトスパス', 'Grapploct', 'S4a-100', 'S4a-272/190', '571187'),
  ('S4a', '273', 'S', '列陣兵', 'タイレーツ', 'Falinks', 'S4a-101', 'S4a-273/190', '571188'),
  ('S4a', '274', 'S', '巨石丁', 'イシヘンジン', 'Stonjourner', 'S4a-103', 'S4a-274/190', '571189'),
  ('S4a', '275', 'S', '瓦斯彈', 'ドガース', 'Koffing', 'S4a-104', 'S4a-275/190', '571190'),
  ('S4a', '276', 'S', '伽勒爾 雙彈瓦斯', 'ガラル マタドガス', 'Galarian Weezing', 'S4a-105', 'S4a-276/190', '571191'),
  ('S4a', '277', 'S', '伽勒爾 蛇紋熊', 'ガラル ジグザグマ', 'Galarian Zigzagoon', 'S4a-110', 'S4a-277/190', '571192'),
  ('S4a', '278', 'S', '伽勒爾 直衝熊', 'ガラル マッスグマ', 'Galarian Linoone', 'S4a-111', 'S4a-278/190', '571193'),
  ('S4a', '279', 'S', '伽勒爾 堵攔熊', 'ガラル タチフサグマ', 'Galarian Obstagoon', 'S4a-112', 'S4a-279/190', '571194'),
  ('S4a', '280', 'S', '偷兒狐', 'クスネ', 'Nickit', 'S4a-119', 'S4a-280/190', '571195'),
  ('S4a', '281', 'S', '狐大盜', 'フォクスライ', 'Thievul', 'S4a-120', 'S4a-281/190', '571196'),
  ('S4a', '282', 'S', '搗蛋小妖', 'ベロバー', 'Impidimp', 'S4a-121', 'S4a-282/190', '571198'),
  ('S4a', '283', 'S', '詐唬魔', 'ギモー', 'Morgrem', 'S4a-122', 'S4a-283/190', '571202'),
  ('S4a', '284', 'S', '長毛巨魔', 'オーロンゲ', 'Grimmsnarl', 'S4a-123', 'S4a-284/190', '571207'),
  ('S4a', '285', 'S', '伽勒爾 喵喵', 'ガラル ニャース', 'Galarian Meowth', 'S4a-126', 'S4a-285/190', '571208'),
  ('S4a', '286', 'S', '伽勒爾 喵頭目', 'ガラル ニャイキング', 'Galarian Perrserker', 'S4a-127', 'S4a-286/190', '571209'),
  ('S4a', '287', 'S', '伽勒爾 泥巴魚', 'ガラル マッギョ', 'Galarian Stunfisk', 'S4a-128', 'S4a-287/190', '571210'),
  ('S4a', '288', 'S', '鋼鎧鴉', 'アーマーガア', 'Corviknight', 'S4a-132', 'S4a-288/190', '571211'),
  ('S4a', '289', 'S', '銅象', 'ゾウドウ', 'Cufant', 'S4a-133', 'S4a-289/190', '571212'),
  ('S4a', '290', 'S', '大王銅象', 'ダイオウドウ', 'Copperajah', 'S4a-134', 'S4a-290/190', '571213'),
  ('S4a', '291', 'S', '鋁鋼龍', 'ジュラルドン', 'Duraludon', 'S4a-135', 'S4a-291/190', '571214'),
  ('S4a', '292', 'S', '泡沫栗鼠', 'チラーミィ', 'Minccino', 'S4a-142', 'S4a-292/190', '571215'),
  ('S4a', '293', 'S', '奇諾栗鼠', 'チラチーノ', 'Cinccino', 'S4a-143', 'S4a-293/190', '571216'),
  ('S4a', '294', 'S', '鴨寶寶', 'コアルヒー', 'Ducklett', 'S4a-144', 'S4a-294/190', '571217'),
  ('S4a', '295', 'S', '舞天鵝', 'スワンナ', 'Swanna', 'S4a-145', 'S4a-295/190', '571218'),
  ('S4a', '296', 'S', '掘掘兔', 'ホルビー', 'Bunnelby', 'S4a-146', 'S4a-296/190', '571219'),
  ('S4a', '297', 'S', '智揮猩', 'ヤレユータン', 'Oranguru', 'S4a-147', 'S4a-297/190', '571220'),
  ('S4a', '298', 'S', '貪心栗鼠', 'ホシガリス', 'Skwovet', 'S4a-148', 'S4a-298/190', '571221'),
  ('S4a', '299', 'S', '藏飽栗鼠', 'ヨクバリス', 'Greedent', 'S4a-149', 'S4a-299/190', '571222'),
  ('S4a', '300', 'S', '稚山雀', 'ココガラ', 'Rookidee', 'S4a-150', 'S4a-300/190', '571223'),
  ('S4a', '301', 'S', '藍鴉', 'アオガラス', 'Corvisquire', 'S4a-151', 'S4a-301/190', '571224'),
  ('S4a', '302', 'S', '毛辮羊', 'ウールー', 'Wooloo', 'S4a-152', 'S4a-302/190', '571225'),
  ('S4a', '303', 'S', '毛毛角羊', 'バイウールー', 'Dubwool', 'S4a-153', 'S4a-303/190', '571226'),
  ('S4a', '304', 'SSR', '轟擂金剛猩V', 'ゴリランダーV', 'Rillaboom V', 'S4a-009', 'S4a-304/190', '571227'),
  ('S4a', '305', 'SSR', '轟擂金剛猩VMAX', 'ゴリランダーVMAX', 'Rillaboom VMAX', 'S4a-010', 'S4a-305/190', '571228'),
  ('S4a', '306', 'SSR', '白蓬蓬V', 'ワタシラガV', 'Eldegoss V', 'S4a-016', 'S4a-306/190', '571229'),
  ('S4a', '307', 'SSR', '噴火龍V', 'リザードンV', 'Charizard V', 'S9-014', 'S4a-307/190', '571230'),
  ('S4a', '308', 'SSR', '噴火龍VMAX', 'リザードンVMAX', 'Charizard VMAX', 'SC2b-004', 'S4a-308/190', '571231'),
  ('S4a', '309', 'SSR', '焚焰蚣V', 'マルヤクデV', 'Centiskorch V', 'S4a-027', 'S4a-309/190', '571232'),
  ('S4a', '310', 'SSR', '焚焰蚣VMAX', 'マルヤクデVMAX', 'Centiskorch VMAX', 'S4a-028', 'S4a-310/190', '571233'),
  ('S4a', '311', 'SSR', '拉普拉斯V', 'ラプラスV', 'Lapras V', 'S4a-031', 'S4a-311/190', '571234'),
  ('S4a', '312', 'SSR', '拉普拉斯VMAX', 'ラプラスVMAX', 'Lapras VMAX', 'S4a-032', 'S4a-312/190', '571235'),
  ('S4a', '313', 'SSR', '逐電犬V', 'パルスワンV', 'Boltund V', 'S4a-056', 'S4a-313/190', '571236'),
  ('S4a', '314', 'SSR', '顫弦蠑螈V', 'ストリンダーV', 'Toxtricity V', 'S4a-059', 'S4a-314/190', '571237'),
  ('S4a', '315', 'SSR', '顫弦蠑螈VMAX', 'ストリンダーVMAX', 'Toxtricity VMAX', 'S4a-060', 'S4a-315/190', '571238'),
  ('S4a', '316', 'SSR', '愛管侍V', 'イエッサンV', 'Indeedee V', 'S4a-084', 'S4a-316/190', '571239'),
  ('S4a', '317', 'SSR', '多龍巴魯托V', 'ドラパルトV', 'Dragapult V', 'S4a-088', 'S4a-317/190', '571240'),
  ('S4a', '318', 'SSR', '多龍巴魯托VMAX', 'ドラパルトVMAX', 'Dragapult VMAX', 'S4a-089', 'S4a-318/190', '571241'),
  ('S4a', '319', 'SSR', '列陣兵V', 'タイレーツV', 'Falinks V', 'S4a-102', 'S4a-319/190', '571242'),
  ('S4a', '320', 'SSR', '叉字蝠VMAX', 'クロバットVMAX', 'Crobat VMAX', 'S4a-109', 'S4a-320/190', '571243'),
  ('S4a', '321', 'SSR', '長毛巨魔V', 'オーロンゲV', 'Grimmsnarl V', 'SC2a-117', 'S4a-321/190', '571244'),
  ('S4a', '322', 'SSR', '長毛巨魔VMAX', 'オーロンゲVMAX', 'Grimmsnarl VMAX', 'SC2a-118', 'S4a-322/190', '571245'),
  ('S4a', '323', 'SSR', '百變怪V', 'メタモンV', 'Ditto V', 'S4a-140', 'S4a-323/190', '571246'),
  ('S4a', '324', 'SSR', '百變怪VMAX', 'メタモンVMAX', 'Ditto VMAX', 'S4a-141', 'S4a-324/190', '571247'),
  ('S4a', '325', 'SSR', '毛毛角羊V', 'バイウールーV', 'Dubwool V', 'S4a-154', 'S4a-325/190', '571248'),
  ('S4a', '326', 'SSR', '古月鳥V', 'ウッウV', 'Cramorant V', 'S4a-155', 'S4a-326/190', '571249'),
  ('S4a', '327', 'UR', '無極汰那V', 'ムゲンダイナV', 'Eternatus V', 'S4a-124', 'S4a-327/190', '571250'),
  ('S4a', '328', 'UR', '無極汰那VMAX', 'ムゲンダイナVMAX', 'Eternatus VMAX', 'S4a-125', 'S4a-328/190', '571251'),
  ('S4a', '329', 'UR', '蒼響V', 'ザシアンV', 'Zacian V', 'S4a-137', 'S4a-329/190', '571252'),
  ('S4a', '330', 'UR', '藏瑪然特V', 'ザマゼンタV', 'Zamazenta V', 'S4a-139', 'S4a-330/190', '571253')
)
select '系列張數和盤點時不同' problem, w.code || '=' || w.n target, '應為 ' || w.want detail
  from (select x.code, x.want, (select count(*) from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
      where s.id = 'pokemon-tcgdex-tw-' || lower(x.code) and s.game_id = 'pokemon' and s.region = 'TW'
        and c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch4-20261229') n
    from (values ('S4a', 190)) x(code, want)) w
  where w.n <> w.want
union all
select distinct '稀有度表缺', p.rarity, null from tw_secret p
  where not exists (select 1 from public.tcg_rarities r where r.game_id = 'pokemon' and r.rarity_code = p.rarity and r.rarity_tier is not null)
union all
select '中文名和站上的台灣官方卡不同', p.code || '-' || p.num, p.name_zh || '／站上 ' || p.zh_card || '：' || coalesce((select string_agg(c.name_zh, '、') from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
    where s.game_id = 'pokemon' and s.region = 'TW' and s.official_code = split_part(p.zh_card, '-', 1) and c.official_card_number = split_part(p.zh_card, '-', 2)), '沒有這張') from tw_secret p
  where not exists (select 1 from public.tcg_cards c join public.tcg_series s on s.id = c.series_id
    where s.game_id = 'pokemon' and s.region = 'TW' and s.official_code = split_part(p.zh_card, '-', 1)
      and c.official_card_number = split_part(p.zh_card, '-', 2) and replace(c.name_zh, ' ', '') = replace(p.name_zh, ' ', ''))
union all
select distinct '已有同號的卡或版本', p.code || '-' || p.num, concat_ws(' ', x.source_table, x.card_id, x.num, x.source) from tw_secret p
  join (
    select r.*, v.code, ltrim(substring(regexp_replace(
        lower(regexp_replace(normalize(case when normalize(r.num, NFKC) ~ '[0-9]' then r.num else r.provider_id end, NFKC), '[[:space:]]+', '', 'g')),
        '^.*' || v.code || '(?=[^0-9a-z]*[0-9])', '') from '[0-9]+'), '0') bare
    from (
      select 'tcg_cards' source_table, c.id card_id, c.series_id, null::text card_series_id, null::text set_code, c.official_card_number num, c.provider_id, c.source, c.metadata
        from public.tcg_cards c where c.series_id in ('pokemon-tcgdex-tw-s4a')
      union all select 'tcg_printings', t.card_id, t.series_id, c.series_id, case when t.region = 'TW' then lower(regexp_replace(normalize(t.local_set_code, NFKC), '[[:space:]]+', '', 'g')) end,
        t.local_card_number, t.provider_id, t.source, t.metadata from public.tcg_printings t left join public.tcg_cards c on c.id = t.card_id
    ) r cross join (values ('s4a')) v(code)
    where v.code = r.set_code or 'pokemon-tcgdex-tw-' || v.code in (r.series_id, r.card_series_id)
  ) x on x.code = lower(p.code) and x.bare = ltrim(p.num, '0')
  where x.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch4-20261229'
union all
select '已有同 id 的別張卡', c.id, c.name_zh from tw_secret p join public.tcg_cards c on c.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where c.metadata->>'curatedBatch' is distinct from 'pokemon-tw-secret-batch4-20261229' or c.source is distinct from 'tcgplayer'
union all
select '已有同 id 的作品列，但沒有這一批的卡', k.id, k.name_zh from tw_secret p join public.tcg_canonical_cards k on k.id = 'pokemon-curated-tw-' || lower(p.code || '-' || p.num)
  where not exists (select 1 from public.tcg_cards c where c.id = k.id)
order by 1, 2, 3;
