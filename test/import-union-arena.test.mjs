import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUaSeries, parseUaCards, parseUaBoosters, boosterDate, buildUaRows, collectUa, UA_RARITIES, buildUaRegionRows, uaNameUpdates } from '../scripts/import-union-arena.mjs';

const INDEX = `<select name="series" id="series"><option value="">商品</option>
<option value="570101">コードギアス 反逆のルルーシュ 【UA01BT】</option>
<option value="570702">NEW CARD SELECTION 呪術廻戦</option></select><select name="other"><option value="9">x</option></select>`;
const li = (key, alt) => `<li class="cardImgCol"><a class="modalCardDataOpen" href="./detail_iframe.php?card_no=${key}"><img class="lazy" src="/d.gif" data-src="/jp/images/cardlist/card/${key.replace('/', '_')}.png?v9" alt="${alt}"></a></li>`;
const LIST = li('UA01BT/CGH-1-004', 'UA01BT/CGH-1-004 紅月 カレン') + li('UA01BT/CGH-1-004_p1', 'UA01BT/CGH-1-004 紅月 カレン') + li('UA01BT/CGH-1-005', 'UA01BT/CGH-1-005 C.C.');

test('parses the product menu, card list and parallel suffixes', () => {
  assert.deepEqual(parseUaSeries(INDEX), [{ value: '570101', label: 'コードギアス 反逆のルルーシュ 【UA01BT】', code: 'UA01BT' }, { value: '570702', label: 'NEW CARD SELECTION 呪術廻戦', code: null }]);
  const cards = parseUaCards(LIST);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards[1], { key: 'UA01BT/CGH-1-004_p1', number: 'UA01BT/CGH-1-004', parallel: 1, name: '紅月 カレン', image: 'https://www.unionarena-tcg.com/jp/images/cardlist/card/UA01BT_CGH-1-004_p1.png?v9' });
});

test('builds rows: parallels are their own card with a -p1 id and the same canonical id; a reprint stays with its first product', () => {
  const cards = parseUaCards(LIST);
  const rows = buildUaRows({ series: parseUaSeries(INDEX), cardsBySeries: { 570101: cards, 570702: [cards[2]] }, rarityByKey: { 'UA01BT/CGH-1-004': 'SR', 'UA01BT/CGH-1-004_p1': 'SR★' } });
  assert.deepEqual(rows.series.map(s => [s.id, s.official_code, s.name_ja]), [['union-arena-ua01bt', 'UA01BT', 'コードギアス 反逆のルルーシュ'], ['union-arena-570702', '570702', 'NEW CARD SELECTION 呪術廻戦']]);
  assert.deepEqual(rows.cards.map(c => [c.id, c.canonical_id, c.rarity, c.series_id]), [
    ['union-arena-ua01bt-cgh-1-004', 'union-arena-ua01bt-cgh-1-004', 'SR', 'union-arena-ua01bt'],
    ['union-arena-ua01bt-cgh-1-004-p1', 'union-arena-ua01bt-cgh-1-004', 'SR★', 'union-arena-ua01bt'],
    ['union-arena-ua01bt-cgh-1-005', 'union-arena-ua01bt-cgh-1-005', null, 'union-arena-ua01bt']]);
  assert.deepEqual(rows.missingRarity, ['UA01BT/CGH-1-005']);
  assert.equal(rows.printings.length, 3);
  assert.equal(rows.printings[1].provider_id, 'UA01BT/CGH-1-004_p1');
  assert.equal(rows.printings[1].local_set_code, 'UA01BT');
});

test('collect asks for every product and every rarity, one request at a time', async () => {
  const asked = [];
  const many = INDEX.replace('</select>', Array.from({ length: 100 }, (_, i) => `<option value="58${String(i).padStart(4, '0')}">X 【UA${i}BT】</option>`).join('') + '</select>');
  const fetchText = async (url, body) => { asked.push(body ?? url); if (url.includes('detail_iframe.php?card_no=UA01BT%2FCGH-1-004_p1')) return '<span class="rareData">SR★★★</span>'; return body === 'rare%5B%5D=SR' || body === 'series=570101' || body === 'series=570101&rare%5B%5D=R' ? LIST : url.endsWith('/cardlist/') ? many : ''; };
  const raw = await collectUa({ fetchText, delay: 0 });
  assert.equal(raw.series.length, 102);
  // SR answers site-wide; every other rarity comes back empty and is retried for the one product that has cards.
  // …then one detail page per parallel card (the star count) and the products page (release dates).
  assert.equal(asked.length, 1 + 102 + UA_RARITIES.length + (UA_RARITIES.length - 1) + 2);
  assert.equal(raw.rarityByKey['UA01BT/CGH-1-005'], 'SR|R', 'a card listed under two rarities keeps both, for the plan check');
  assert.equal(raw.cardsBySeries['570101'].length, 3);
  assert.equal(raw.rarityLabelByKey['UA01BT/CGH-1-004_p1'], 'SR★★★', 'the parallel takes its starred rarity from the detail page');
});

test('incremental collect keeps only unknown cards and asks rarities per product that has new cards', async () => {
  const asked = [];
  const many = INDEX.replace('</select>', Array.from({ length: 100 }, (_, i) => `<option value="58${String(i).padStart(4, '0')}">X 【UA${i}BT】</option>`).join('') + '</select>');
  const fetchText = async (url, body) => { asked.push(body ?? url); if (url.includes('detail_iframe')) return '<span class="rareData">SR★</span>'; return body?.startsWith('series=570101') ? LIST : url.endsWith('/cardlist/') ? many : ''; };
  const known = new Set(['UA01BT/CGH-1-004', 'UA01BT/CGH-1-005']);
  const raw = await collectUa({ fetchText, delay: 0, known });
  assert.deepEqual(raw.cardsBySeries['570101'].map(c => c.key), ['UA01BT/CGH-1-004_p1']);
  assert.ok(!asked.some(b => /^rare/.test(b)), 'no site-wide rarity query');
  // index + 102 product lists + one rarity query per rarity for the one product with a new card + the new parallel's detail page + products page
  assert.equal(asked.length, 1 + 102 + UA_RARITIES.length + 1 + 1);
  const rows = buildUaRows(raw);
  assert.deepEqual(rows.cards.map(c => [c.id, c.rarity]), [['union-arena-ua01bt-cgh-1-004-p1', 'SR★']]);
  assert.deepEqual(rows.series.map(s => s.id), ['union-arena-ua01bt']);
});

test('booster release dates match the products page by name; precious boosters only match PC products', () => {
  const html = ['ブースターパック <br>コードギアス 反逆のルルーシュ Vol.2', 'プレシャスブースターパック <br>勝利の女神：NIKKE', 'ブースターパック <br>勝利の女神：NIKKE'].map((title, i) =>
    `<li class="productsDetail"><a href="./boosters/x${i}.php"><dt class="productsTit"><span class="js_productsTit">${title}</span></dt><dd class="productsDate"><span class="productsHeadTit">発売日</span><br>202${i}.03.2${i}</dd></a></li>`).join('');
  const boosters = parseUaBoosters(html);
  assert.deepEqual(boosters.map(b => [b.name, b.date, b.precious]), [['コードギアス 反逆のルルーシュ Vol.2', '2020-03-20', false], ['勝利の女神：NIKKE', '2021-03-21', true], ['勝利の女神：NIKKE', '2022-03-22', false]]);
  assert.equal(boosterDate({ code: 'EX02BT', label: 'コードギアス 反逆のルルーシュ Vol.2 【EX02BT】' }, boosters), '2020-03-20');
  assert.equal(boosterDate({ code: 'PC02BT', label: '勝利の女神：NIKKE【PC02BT】' }, boosters), '2021-03-21');
  assert.equal(boosterDate({ code: 'UA18BT', label: '勝利の女神：NIKKE 【UA18BT】' }, boosters), '2022-03-22');
  assert.equal(boosterDate({ code: 'UA18ST', label: '勝利の女神：NIKKE 【UA18ST】' }, boosters), null, 'start decks get no date');
});

test('a rerun resumes from saved progress', async () => {
  const cards = parseUaCards(LIST), series = parseUaSeries(INDEX);
  const progress = { series: Array.from({ length: 100 }, (_, i) => ({ value: String(i), label: 'x', code: null })).concat(series), cardsBySeries: { 570101: cards, 570702: [] }, rarityByKey: {}, raritiesDone: [...UA_RARITIES], rarityLabelByKey: {} };
  for (let i = 0; i < 100; i++) progress.cardsBySeries[String(i)] = [];
  const asked = [], saved = [];
  const fetchText = async url => { asked.push(url); return url.includes('detail_iframe') ? '<span class="rareData">SR★</span>' : ''; };
  const raw = await collectUa({ fetchText, delay: 0, progress, save: value => saved.push(Object.keys(value.rarityLabelByKey).length) });
  assert.deepEqual(asked.map(url => url.replace(/\?.*/, '').split('/').at(-1)), ['detail_iframe.php', ''], 'only the missing parallel and the products page');
  assert.equal(raw.rarityLabelByKey['UA01BT/CGH-1-004_p1'], 'SR★');
  assert.ok(saved.length >= 2);
});

test('action point cards get an AP group; a starred AP card is its own id; duplicate ids stop the build', () => {
  const ap = (key, name = 'アクションポイントカード') => ({ key, number: key, parallel: 0, name, image: 'https://x/i.png' });
  const series = [{ value: '570115', label: 'ソードアート・オンライン 【UA15BT】', code: 'UA15BT' }];
  const rows = buildUaRows({ series, cardsBySeries: { 570115: [ap('UA15BT/SAO-1-AP01'), ap('UA15BT/SAO-1-AP01★'), ap('UAPR/IMS_AP04')] }, rarityByKey: {} });
  assert.deepEqual(rows.cards.map(c => [c.id, c.rarity]), [['union-arena-ua15bt-sao-1-ap01', 'AP'], ['union-arena-ua15bt-sao-1-ap01-star', 'AP★'], ['union-arena-uapr-ims-ap04', 'AP']]);
  assert.deepEqual(rows.missingRarity, []);
  assert.throws(() => buildUaRows({ series, cardsBySeries: { 570115: [ap('UA15BT/SAO-1-AP01'), ap('UA15BT/SAO 1 AP01')] }, rarityByKey: {} }), /UA_DUPLICATE_ID/);
});

test('a card name with unescaped quotes is read whole', () => {
  assert.equal(parseUaCards(li('UA12BT/BLK-1-029', 'UA12BT/BLK-1-029 "潰す"一択だ'))[0].name, '"潰す"一択だ');
});

test('繁中／亞洲英文版：卡號同日版，掛到既有日版卡（含平行卡），對不上的列出；名稱只更新有變的卡', () => {
  const tcIndex = '<select name="series"><option value="590101">Code Geass 反叛的魯路修 【UA01BT】</option></select>';
  const enIndex = '<select name="series"><option value="589101">Code Geass: Lelouch of the Rebellion [UA01BT]</option></select>';
  assert.equal(parseUaSeries(enIndex)[0].code, 'UA01BT');
  const tcCards = parseUaCards(li('UA01BT/CGH-1-004', 'UA01BT/CGH-1-004 紅月卡蓮') + li('UA01BT/CGH-1-004_p1', 'UA01BT/CGH-1-004 紅月卡蓮') + li('UA01BT/CGH-1-999', 'UA01BT/CGH-1-999 只有繁中'));
  const jp = [
    { id: 'union-arena-ua01bt-cgh-1-004', canonical_id: 'union-arena-ua01bt-cgh-1-004', game_id: 'union-arena', rarity: 'SR', name_zh: null, name_en: null, aliases: ['紅月 カレン'] },
    { id: 'union-arena-ua01bt-cgh-1-004-p1', canonical_id: 'union-arena-ua01bt-cgh-1-004', game_id: 'union-arena', rarity: 'SR★', name_zh: '紅月卡蓮', name_en: null, aliases: [] }
  ];
  const tc = buildUaRegionRows('tc', { series: parseUaSeries(tcIndex), cardsBySeries: { 590101: tcCards } }, jp);
  assert.deepEqual(tc.series.map(s => [s.id, s.region, s.name_zh, s.name_en]), [['union-arena-tw-ua01bt', 'TW', 'Code Geass 反叛的魯路修', null]]);
  assert.deepEqual(tc.printings.map(p => [p.card_id, p.region, p.source, p.provider_id, p.rarity]), [
    ['union-arena-ua01bt-cgh-1-004', 'TW', 'union-arena-official-tc', 'UA01BT/CGH-1-004', 'SR'],
    ['union-arena-ua01bt-cgh-1-004-p1', 'TW', 'union-arena-official-tc', 'UA01BT/CGH-1-004_p1', 'SR★']]);
  assert.deepEqual(tc.unmatched, ['UA01BT/CGH-1-999']);
  const en = buildUaRegionRows('en', { series: parseUaSeries(enIndex), cardsBySeries: { 589101: parseUaCards(li('UA01BT/CGH-1-004', 'UA01BT/CGH-1-004 Kallen Kozuki')) } }, jp);
  assert.equal(en.series[0].id, 'union-arena-asia-ua01bt');
  assert.equal(en.series[0].name_en, 'Code Geass: Lelouch of the Rebellion');
  const updates = uaNameUpdates(jp, { tc: tc.names, en: en.names });
  assert.deepEqual(updates.map(u => [u.id, u.name_zh, u.name_en, u.aliases]), [['union-arena-ua01bt-cgh-1-004', '紅月卡蓮', 'Kallen Kozuki', ['紅月 カレン', '紅月卡蓮', 'Kallen Kozuki']]]);
  assert.ok(updates.every(u => u.canonical_id && u.game_id && 'official_card_number' in u));
});
