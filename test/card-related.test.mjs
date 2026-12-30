// 「你可能有興趣」：連圖（strip / set-strip）、策展地區過濾（group）、同系列同稀有度（same-rarity）、同系列同名（same-name）、上下張（prev/next）與去重優先序；/api/cards/:id/related 端點（假 Supabase）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';
import {
  artStrips,
  isHighRarity,
  pickAutoRelatedIds,
  relatedForCard,
  relatedSeriesIds,
  resolveCardForRelated,
  stripFor,
  topRarityCode
} from '../providers/card-related.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import { resolveGroups } from '../scripts/resolve-card-related-groups.mjs';

const RELATED_PREVIEW = JSON.parse(await readFile(new URL('./fixtures/related-151-preview.json', import.meta.url), 'utf8'));

const printing = (cardId, over = {}) => ({
  id: `p-${cardId}`,
  cardId,
  seriesId: 's-b',
  region: 'TW',
  language: 'zh-TW',
  localCardNumber: '174',
  rarity: 'BWR',
  rarityCode: 'BWR',
  imageUrl: `https://img.test/${cardId}.png`,
  imageRehostRequired: false,
  source: 'tcgdex',
  ...over
});

const card = (id, over = {}) => ({
  id,
  canonicalId: id,
  game: 'pokemon',
  seriesId: 's-b',
  officialCardNumber: '174',
  rarity: 'BWR',
  nameZh: `卡${id}`,
  printings: [printing(id, { seriesId: over.seriesId || 's-b', localCardNumber: over.officialCardNumber || '174', rarity: over.rarity || 'BWR', rarityCode: over.rarity || 'BWR', ...(over.region ? { region: over.region } : {}) })],
  ...over
});

// 從 test/fixtures/related-151-preview.json 與 TASK.md 151 進化線資料建立測試夾具。
function build151Fixture() {
  const artByNum = {
    '166': { nameLocal: 'フシギダネ', stage: 'Basic', evolveFrom: null },
    '167': { nameLocal: 'フシギソウ', stage: 'Stage1', evolveFrom: 'フシギダネ' },
    '200': { nameLocal: 'フシギバナex', stage: 'Stage2', evolveFrom: 'フシギソウ' },
    '168': { nameLocal: 'ヒトカゲ', stage: 'Basic', evolveFrom: null },
    '169': { nameLocal: 'リザード', stage: 'Stage1', evolveFrom: 'ヒトカゲ' },
    '201': { nameLocal: 'リザードンex', stage: 'Stage2', evolveFrom: 'リザード' },
    '170': { nameLocal: 'ゼニガメ', stage: 'Basic', evolveFrom: null },
    '171': { nameLocal: 'カメール', stage: 'Stage1', evolveFrom: 'ゼニガメ' },
    '202': { nameLocal: 'カメックスex', stage: 'Stage2', evolveFrom: 'カメール' }
  };
  const allRaw = [
    ...RELATED_PREVIEW.artStrip,
    ...RELATED_PREVIEW.otherStrips.flat(),
    ...RELATED_PREVIEW.sameRarity,
    ...RELATED_PREVIEW.samePokemon
  ];
  const byId = new Map();
  for (const r of allRaw) {
    if (byId.has(r.id)) continue;
    const artExtra = artByNum[r.num];
    byId.set(r.id, {
      id: r.id,
      canonicalId: r.id,
      game: 'pokemon',
      seriesId: 'pokemon-ja-sv2a',
      officialCardNumber: r.num,
      rarity: r.rarity,
      nameZh: r.name,
      nameJa: artExtra?.nameLocal || r.name,
      region: 'JP',
      metadata: artExtra ? { art: { illustrator: r.illustrator, dexId: [Number(r.num)], ...artExtra } } : {},
      printings: [printing(r.id, { seriesId: 'pokemon-ja-sv2a', region: 'JP', language: 'ja', localCardNumber: r.num, rarity: r.rarity, rarityCode: r.rarity, imageUrl: r.img })]
    });
  }
  return [...byId.values()];
}

test('高階稀有度看 rarity-rankings 前四分之一；topRarityCode 取排名最前的拼法（含 Black White Rare）', () => {
  for (const code of ['MUR', 'BWR', 'UR', 'HR', 'SAR', 'Black White Rare', 'Special Illustration Rare']) assert.equal(isHighRarity('pokemon', code), true, code);
  for (const code of ['SR', 'AR', 'RR', 'R', 'C', '', null, '不存在']) assert.equal(isHighRarity('pokemon', code), false, String(code));
  assert.equal(isHighRarity('不存在的遊戲', 'SAR'), false);
  assert.equal(topRarityCode(card('a', { rarity: 'C', printings: [printing('a', { rarity: 'Black White Rare', rarityCode: null }), printing('a', { rarity: 'R', rarityCode: 'R' })] })), 'BWR');
  assert.equal(topRarityCode({ game: 'pokemon', printings: [] }), null);
});

test('孿生系列：同遊戲、同地區、同發售日的其他系列一起查；沒有發售日或地區不同的不算', () => {
  const series = [
    { id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' }, { id: 's-w', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' },
    { id: 'ja-w', game: 'pokemon', region: 'JP', releaseDate: '2025-06-20' }, { id: 's-old', game: 'pokemon', region: 'TW', releaseDate: '2025-01-01' },
    { id: 's-null', game: 'pokemon', region: 'TW', releaseDate: null }, { id: 'op', game: 'onepiece', region: 'TW', releaseDate: '2025-06-20' }
  ];
  assert.deepEqual(relatedSeriesIds(card('a'), series), ['s-b', 's-w']);
  assert.deepEqual(relatedSeriesIds(card('a', { printings: [printing('a'), printing('a', { seriesId: 'ja-w', region: 'JP' })] }), series), ['s-b', 'ja-w', 's-w']);
  assert.deepEqual(relatedSeriesIds(card('a', { seriesId: 'zzz', printings: [] }), series), ['zzz']);
});

test('自動挑選：同一高階稀有度、排除自己與同卡的其他版本、本系列在前、卡號由小到大；低階卡不挑', () => {
  const rows = [
    { cardId: 'w-174', seriesId: 's-w', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
    { cardId: 'b-174', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
    { cardId: 'b-100', seriesId: 's-b', rarity: 'Black White Rare', rarityCode: null, localCardNumber: '100' },
    { cardId: 'b-001', seriesId: 's-b', rarity: 'C', rarityCode: 'C', localCardNumber: '001' },
    { cardId: 'b-050', seriesId: 's-b', rarity: 'SAR', rarityCode: 'SAR', localCardNumber: '050' }
  ];
  assert.deepEqual(pickAutoRelatedIds(card('b-174'), rows, ['s-b', 's-w']), ['b-100', 'w-174']);
  assert.deepEqual(pickAutoRelatedIds(card('x', { rarity: 'R', printings: [printing('x', { rarity: 'R', rarityCode: 'R' })] }), rows, ['s-b']), []);
});

test('artStrips / stripFor：151 御三家進化連圖（166-167-200、168-169-201、170-171-202）與無進化鏡像對卡（Ram/Rem 風格）', () => {
  const fixture = build151Fixture();
  const strips = artStrips(fixture);
  assert.deepEqual(
    strips.map(s => s.map(c => c.officialCardNumber)),
    [['166', '167', '200'], ['168', '169', '201'], ['170', '171', '202']]
  );
  const charizard = fixture.find(c => c.officialCardNumber === '201');
  assert.deepEqual(stripFor(charizard, fixture).map(c => c.officialCardNumber), ['168', '169', '201']);

  // Ram/Rem 風格鏡像對卡：同系列、同稀有度 SAR、卡號 008/009、同畫家、無進化 → 一組連圖
  const pairSame = [
    card('ua-009', { game: 'union-arena', seriesId: 'ua-s1', officialCardNumber: '009', rarity: 'SAR', metadata: { art: { illustrator: 'IllustA', dexId: [], evolveFrom: null, stage: null, nameLocal: 'Rem' } } }),
    card('ua-008', { game: 'union-arena', seriesId: 'ua-s1', officialCardNumber: '008', rarity: 'SAR', metadata: { art: { illustrator: 'IllustA', dexId: [], evolveFrom: null, stage: null, nameLocal: 'Ram' } } })
  ];
  assert.deepEqual(artStrips(pairSame).map(s => s.map(c => c.officialCardNumber)), [['008', '009']]);

  // 不同畫家 → 不連圖
  const pairDiffIllust = [
    pairSame[0],
    { ...pairSame[1], metadata: { art: { ...pairSame[1].metadata.art, illustrator: 'IllustB' } } }
  ];
  assert.deepEqual(artStrips(pairDiffIllust), []);

  // 拉姆／雷姆實際上是不同稀有度的對卡：相鄰卡號＋同畫家仍算一組連圖
  const pairDiffRarity = [
    pairSame[0],
    card('ua-008-ar', { game: 'union-arena', seriesId: 'ua-s1', officialCardNumber: '008', rarity: 'AR', metadata: pairSame[1].metadata })
  ];
  assert.deepEqual(artStrips(pairDiffRarity).map(s => s.map(c => c.officialCardNumber)), [['008', '009']]);

  // 卡號不相鄰、也沒有進化關係，但同系列同畫家 → 仍是同一組插畫（例：三神鳥 105／107／108、索財靈＋賽富豪ex）
  const pairFar = [pairSame[0], { ...pairSame[1], officialCardNumber: '005' }];
  assert.deepEqual(artStrips(pairFar).map(s => s.map(c => c.officialCardNumber)), [['005', '009']]);

  // 不同系列、同畫家 → 不同組
  const pairOtherSet = [pairSame[0], { ...pairSame[1], seriesId: 'ua-s2' }];
  assert.deepEqual(artStrips(pairOtherSet), []);

  // HR（金卡、彩卡）不算插畫類稀有度
  const hr = pairSame.map(c => ({ ...c, rarity: 'HR', printings: (c.printings || []).map(p => ({ ...p, rarity: 'HR', rarityCode: 'HR' })) }));
  assert.deepEqual(artStrips(hr), []);

  // 沒有 art metadata 的卡不會有連圖
  assert.deepEqual(stripFor(card('no-art', { metadata: {} }), fixture), []);
});

// 假資料庫：依請求路徑回傳對應的 mock 資料。
const fakeDb = ({ printings = [], cards = {}, siblingCards = [], artCards = [], prevNextCards = [], sameNameCards = [], failCards = false, failArt = false, failPrevNext = false, failSameName = false } = {}) => {
  const calls = [];
  const fetchJson = async pathAndQuery => {
    calls.push(pathAndQuery);
    const params = new URLSearchParams(pathAndQuery.split('?')[1]);
    if (pathAndQuery.startsWith('/tcg_printings')) return printings;
    if (pathAndQuery.startsWith('/tcg_cards')) {
      if (params.has('metadata->art')) {
        if (failArt) throw new Error('art boom');
        return artCards;
      }
      if (params.has('official_card_number')) {
        if (failPrevNext) throw new Error('prevnext boom');
        return prevNextCards;
      }
      if (params.has('name_zh') || params.has('name_ja')) {
        if (failSameName) throw new Error('samename boom');
        return sameNameCards;
      }
      if (params.has('canonical_id')) {
        const want = new Set([...params.get('canonical_id').matchAll(/"([^"]+)"/g)].map(m => m[1]));
        return siblingCards.filter(c => want.has(c.canonicalId));
      }
      if (failCards) throw new Error('boom');
      return [...(params.get('id') || '').matchAll(/"([^"]+)"/g)].map(m => cards[m[1]]).filter(Boolean);
    }
    return [];
  };
  return { fetchJson, calls };
};

const series = [{ id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' }, { id: 's-w', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' }];

test('relatedForCard：策展只留同地區（有該地區時）、自動補 same-rarity、同卡 TW／JP 版本只留一張，group 上限 8', async () => {
  const self = card('tw-b-174', { region: 'TW' });
  const resolved = { cards: { 'tw-b-174': [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-w-174', 'us-w-174', 'tw-b-174'] }] } };
  const { fetchJson, calls } = fakeDb({
    printings: [
      { cardId: 'tw-w-174', seriesId: 's-w', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
      { cardId: 'ja-w-174', seriesId: 's-w', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
      { cardId: 'tw-b-175', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }
    ],
    cards: {
      'tw-w-174': card('tw-w-174', { seriesId: 's-w', region: 'TW' }),
      'us-w-174': card('us-w-174', { seriesId: 's-us-w', region: 'US', printings: [printing('us-w-174', { seriesId: 's-us-w', region: 'US' })] }),
      'ja-w-174': card('ja-w-174', { canonicalId: 'tw-w-174', seriesId: 's-w', printings: [printing('ja-w-174', { region: 'JP' })] }),
      'tw-b-175': card('tw-b-175', { region: 'TW' })
    }
  });
  const result = await relatedForCard({ card: self, seriesList: series, fetchJson, resolved });
  assert.deepEqual(
    result.data.map(c => [c.id, c.reason, c.groupLabel]),
    [['tw-w-174', 'group', '黑白雙龍 BWR'], ['tw-b-175', 'same-rarity', undefined]]
  );
  assert.equal(result.data.some(c => c.id === 'us-w-174'), false, 'TW 卡片的策展對卡過濾掉 US 重複版');
  assert.deepEqual(result.meta, { groups: [{ id: 'bwr', label: '黑白雙龍 BWR' }], prev: null, next: null });
  assert.equal(result.data[0].rarity, 'BWR');
  assert.equal(result.data[0].imageUrl, 'https://img.test/tw-w-174.png');
  assert.ok(calls.some(c => c.includes('series_id=in.')), '自動來源只走 series_id 條件');
  assert.ok(!calls.some(c => /rarity=|lower\(/.test(c)), '不拿稀有度當資料庫條件（沒有索引）');

  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`c${i}`, card(`c${i}`)]));
  const big = await relatedForCard({
    card: self,
    seriesList: series,
    ...fakeDb({ cards: many }),
    resolved: { cards: { 'tw-b-174': [{ groupId: 'g', label: 'G', cardIds: Object.keys(many) }] } }
  });
  assert.equal(big.data.filter(c => c.reason === 'group').length, 8);
});

// 策展成員是 canonical id（日台連卡時是台版那張）：日版卡要配到同一張對卡的日版，不是台版
test('relatedForCard：日版卡的策展對卡挑同為日版的那一張（canonical 的其他版本一起查）', async () => {
  const self = card('ja-b-174', { canonicalId: 'tw-b-174', region: 'JP', seriesId: 's-ja-b', printings: [printing('ja-b-174', { region: 'JP', seriesId: 's-ja-b' })] });
  const resolved = { cards: { 'ja-b-174': [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-w-174', 'us-w-174'] }] } };
  const { fetchJson } = fakeDb({
    cards: {
      'tw-w-174': card('tw-w-174', { seriesId: 's-w', region: 'TW' }),
      'us-w-174': card('us-w-174', { seriesId: 's-us-w', region: 'US', printings: [printing('us-w-174', { seriesId: 's-us-w', region: 'US' })] })
    },
    siblingCards: [card('ja-w-174', { canonicalId: 'tw-w-174', seriesId: 's-ja-w', region: 'JP', printings: [printing('ja-w-174', { region: 'JP', seriesId: 's-ja-w' })] })]
  });
  const result = await relatedForCard({ card: self, seriesList: [], fetchJson, resolved });
  assert.deepEqual(result.data.filter(c => c.reason === 'group').map(c => c.id), ['ja-w-174']);
});

test('relatedForCard：151 完整分區（strip 含 current:true 一次、set-strip、group、same-rarity、same-name）與去重優先序、prev/next 補零', async () => {
  const fixture = build151Fixture();
  const charizard = fixture.find(c => c.id === 'pokemon-tcgdex-ja-sv2a-201');
  const prev200 = fixture.find(c => c.id === 'pokemon-tcgdex-ja-sv2a-200');
  const next202 = fixture.find(c => c.id === 'pokemon-tcgdex-ja-sv2a-202');
  const sameRarityCards = fixture.filter(c => c.rarity === 'SAR' && !['200', '201', '202'].includes(c.officialCardNumber));
  const sameNameCards = fixture.filter(c => c.nameZh === '噴火龍ex'); // 含 006、185 與 201 自己

  const resolved = {
    cards: {
      [charizard.id]: [{
        groupId: '151-starters',
        label: '151 御三家最終進化 SAR',
        cardIds: [prev200.id, next202.id, 'pokemon-pokemontcg-sv3pt5-198']
      }]
    }
  };
  const usCard = card('pokemon-pokemontcg-sv3pt5-198', { seriesId: 'sv3pt5', region: 'US', officialCardNumber: '198', rarity: 'SAR', printings: [printing('pokemon-pokemontcg-sv3pt5-198', { seriesId: 'sv3pt5', region: 'US', rarity: 'SAR' })] });
  const db = fakeDb({
    artCards: fixture.filter(c => c.metadata?.art),
    prevNextCards: [prev200, next202],
    printings: [...fixture, ...sameRarityCards].filter(c => c.rarity === 'SAR').map(c => ({ cardId: c.id, seriesId: c.seriesId, rarity: 'SAR', rarityCode: 'SAR', localCardNumber: c.officialCardNumber })),
    cards: Object.fromEntries([...fixture, usCard].map(c => [c.id, c])),
    sameNameCards
  });

  const sv2aSeries = [{ id: 'pokemon-ja-sv2a', game: 'pokemon', region: 'JP', releaseDate: '2023-06-16' }];
  const result = await relatedForCard({ card: charizard, seriesList: sv2aSeries, fetchJson: db.fetchJson, resolved });

  // prev / next 不帶 reason
  assert.equal(result.meta.prev.id, prev200.id);
  assert.equal('reason' in result.meta.prev, false);
  assert.equal(result.meta.next.id, next202.id);
  assert.equal('reason' in result.meta.next, false);

  // strip 含 current:true 剛好一次
  const strips = result.data.filter(x => x.reason === 'strip');
  assert.deepEqual(strips.map(x => [x.officialCardNumber, Boolean(x.current)]), [['168', false], ['169', false], ['201', true]]);
  assert.equal(result.data.filter(x => x.current === true).length, 1);

  // set-strip 含另外 2 組御三家連圖（200、202 已在這裡使用）
  const setStrips = result.data.filter(x => x.reason === 'set-strip');
  assert.deepEqual(setStrips.map(x => [x.officialCardNumber, x.strip]), [
    ['166', 0], ['167', 0], ['200', 0],
    ['170', 1], ['171', 1], ['202', 1]
  ]);

  // group 裡的 200/202 已被 set-strip 用掉，去重後不會再出現在 group
  assert.equal(result.data.some(x => x.reason === 'group' && (x.id === prev200.id || x.id === next202.id)), false);

  // same-rarity 列出 203..207（不重複 200/201/202）
  const sameRarity = result.data.filter(x => x.reason === 'same-rarity');
  assert.deepEqual(sameRarity.map(x => x.officialCardNumber), ['203', '204', '205', '206', '207']);

  // same-name 列出 006、185（不含當前卡 201）
  const sameName = result.data.filter(x => x.reason === 'same-name');
  assert.deepEqual(sameName.map(x => x.officialCardNumber), ['006', '185']);

  // 全域每張卡 id 最多出現一次
  const allIds = result.data.map(x => x.id);
  assert.equal(new Set(allIds).size, allIds.length);
});

test('relatedForCard：prev/next 補零拼法與非數字卡號；name_zh 空白時退回 name_ja', async () => {
  const self = card('jp-007', {
    seriesId: 's-1',
    officialCardNumber: '007',
    rarity: 'R',
    nameZh: '',
    nameJa: 'ゼニガメ',
    metadata: {},
    printings: [printing('jp-007', { seriesId: 's-1', localCardNumber: '007', rarity: 'R', rarityCode: 'R' })]
  });
  const db = fakeDb({
    prevNextCards: [
      card('jp-006', { seriesId: 's-1', officialCardNumber: '006', rarity: 'C' }),
      card('jp-008', { seriesId: 's-1', officialCardNumber: '008', rarity: 'C' })
    ],
    sameNameCards: [self, card('jp-170', { seriesId: 's-1', officialCardNumber: '170', rarity: 'AR', nameZh: '', nameJa: 'ゼニガメ' })]
  });
  const res = await relatedForCard({ card: self, seriesList: [], fetchJson: db.fetchJson, resolved: { cards: {} } });
  const pnCall = db.calls.find(c => c.includes('official_card_number'));
  assert.ok(pnCall);
  const inParam = decodeURIComponent(pnCall);
  assert.match(inParam, /"6"/);
  assert.match(inParam, /"006"/);
  assert.match(inParam, /"8"/);
  assert.match(inParam, /"008"/);
  assert.equal(res.meta.prev.officialCardNumber, '006');
  assert.equal(res.meta.next.officialCardNumber, '008');
  assert.ok(db.calls.some(c => c.includes('name_ja=eq.')), 'name_zh 空白時改查 name_ja');
  assert.deepEqual(res.data.map(c => [c.id, c.reason]), [['jp-170', 'same-name']]);

  // 非數字卡號 → prev/next 皆為 null 且不發 official_card_number 查詢
  const promo = card('promo-1', { seriesId: 's-1', officialCardNumber: 'SV-P', rarity: 'R', nameZh: '', nameJa: '', metadata: {}, printings: [printing('promo-1', { rarity: 'R', rarityCode: 'R', localCardNumber: 'SV-P' })] });
  const quiet = fakeDb();
  const promoRes = await relatedForCard({ card: promo, seriesList: [], fetchJson: quiet.fetchJson, resolved: { cards: {} } });
  assert.deepEqual(promoRes, { data: [], meta: { groups: [], prev: null, next: null } });
  assert.equal(quiet.calls.length, 0);
});

test('relatedForCard：帶前綴卡號（Union Arena）上下張只認同前綴', async () => {
  const ua = card('ua-009', { seriesId: 's-ua', officialCardNumber: 'EX17BT/REZ-2-009', rarity: 'R', nameZh: '', nameJa: '', metadata: {}, printings: [printing('ua-009', { seriesId: 's-ua', localCardNumber: 'EX17BT/REZ-2-009', rarity: 'R', rarityCode: 'R' })] });
  const db = fakeDb({
    prevNextCards: [
      card('decoy-008', { seriesId: 's-ua', officialCardNumber: 'EX17BT/REZ-1-008', rarity: 'C' }),
      card('ua-008', { seriesId: 's-ua', officialCardNumber: 'EX17BT/REZ-2-008', rarity: 'C' }),
      card('ua-010', { seriesId: 's-ua', officialCardNumber: 'EX17BT/REZ-2-010', rarity: 'C' })
    ]
  });
  const res = await relatedForCard({ card: ua, seriesList: [], fetchJson: db.fetchJson, resolved: { cards: {} } });
  assert.match(decodeURIComponent(db.calls.find(c => c.includes('official_card_number'))), /"EX17BT\/REZ-2-008"/);
  assert.equal(res.meta.prev.id, 'ua-008');
  assert.equal(res.meta.next.id, 'ua-010');
});

test('relatedForCard：低階卡不查稀有度／art；單一查詢失敗只丟該分區並標 partial', async () => {
  const low = card('low', { rarity: 'R', nameZh: '', nameJa: '', officialCardNumber: 'SV-P', metadata: {}, printings: [printing('low', { rarity: 'R', rarityCode: 'R', localCardNumber: 'SV-P' })] });
  const quiet = fakeDb();
  assert.deepEqual(await relatedForCard({ card: low, seriesList: series, fetchJson: quiet.fetchJson, resolved: { cards: {} } }), { data: [], meta: { groups: [], prev: null, next: null } });
  assert.equal(quiet.calls.length, 0, '低階無名非數字卡完全不查資料庫');

  // 高階卡查系列 printing 時，只要同稀有度的拼法（資料庫在 series_id 索引內就篩掉其他稀有度）。
  const hi = fakeDb();
  await relatedForCard({ card: card('tw-b-174', { metadata: {} }), seriesList: series, fetchJson: hi.fetchJson, resolved: { cards: {} } });
  const printingCall = hi.calls.find(c => c.startsWith('/tcg_printings'));
  assert.match(decodeURIComponent(printingCall), /or=\(rarity_code\.ilike\."bwr",rarity\.ilike\."bwr"/);

  // 單一查詢失敗（如 prev/next 失敗）不影響 same-rarity 與 same-name，且標記 meta.partial
  const partialRes = await relatedForCard({
    card: card('tw-b-174', { metadata: {} }),
    seriesList: series,
    ...fakeDb({
      printings: [{ cardId: 'tw-b-175', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }],
      cards: { 'tw-b-175': card('tw-b-175') },
      sameNameCards: [card('tw-b-010', { officialCardNumber: '010', rarity: 'RR', nameZh: '卡tw-b-174' })],
      failPrevNext: true
    }),
    resolved: { cards: {} },
    log: () => {}
  });
  assert.equal(partialRes.meta.partial, true);
  assert.equal(partialRes.meta.prev, null);
  assert.equal(partialRes.meta.next, null);
  assert.deepEqual(partialRes.data.map(c => [c.id, c.reason]), [['tw-b-175', 'same-rarity'], ['tw-b-010', 'same-name']]);

  const broken = await relatedForCard({
    card: card('tw-b-174', { metadata: {} }),
    seriesList: series,
    ...fakeDb({ printings: [{ cardId: 'tw-b-175', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }], failCards: true }),
    resolved: { cards: {} },
    log: () => {}
  });
  assert.deepEqual([broken.data, broken.meta.partial], [[], true]);
});

test('resolveCardForRelated：以 canonicalId 開卡時補齊該實體卡的 id／seriesId／卡號／metadata.art', async () => {
  const canonical = card('tw-sv2a-201', {
    seriesId: 'tw-sv2a',
    officialCardNumber: '201',
    metadata: {},
    printings: [
      printing('tw-sv2a-201', { seriesId: 'tw-sv2a', region: 'TW', localCardNumber: '201' }),
      printing('ja-sv2a-201', { seriesId: 'ja-sv2a', region: 'JP', localCardNumber: '201' })
    ]
  });
  const fetched = await resolveCardForRelated(canonical, 'ja-sv2a-201', async path => {
    assert.match(path, /id=eq\.ja-sv2a-201/);
    return [{ id: 'ja-sv2a-201', seriesId: 'ja-sv2a', officialCardNumber: '201', metadata: { art: { illustrator: 'miki kudo' } } }];
  });
  assert.equal(fetched.id, 'ja-sv2a-201');
  assert.equal(fetched.seriesId, 'ja-sv2a');
  assert.equal(fetched.region, 'JP');
  assert.equal(fetched.metadata.art.illustrator, 'miki kudo');
});

test('resolveGroups：成員依 地區＋系列代碼＋卡號＋稀有度 對到 card id，同一張卡的各版本都能查到對方；對不到的成員列出原因', async () => {
  const requests = [];
  const fetchJson = async pathAndQuery => {
    requests.push(pathAndQuery);
    const params = new URLSearchParams(pathAndQuery.split('?')[1]);
    if (pathAndQuery.startsWith('/tcg_series')) {
      const key = `${params.get('region')}|${params.get('official_code')}`;
      return { 'eq.JP|ilike.SV11B': [{ id: 'ja-sv11b' }], 'eq.JP|ilike.SV11W': [{ id: 'ja-sv11w' }], 'eq.JP|ilike.SV11': [] }[key] || [];
    }
    if (pathAndQuery.startsWith('/tcg_printings')) {
      const seriesParam = params.get('series_id');
      if (seriesParam.includes('ja-sv11b')) return [{ cardId: 'ja-sv11b-174', rarity: 'BWR', rarityCode: 'BWR' }];
      if (seriesParam.includes('ja-sv11w')) return [{ cardId: 'ja-sv11w-174', rarity: 'BWR', rarityCode: 'BWR' }, { cardId: 'ja-sv11w-174x', rarity: 'SAR', rarityCode: 'SAR' }];
    }
    if (pathAndQuery.startsWith('/tcg_cards') && params.get('id')) return params.get('id').includes('sv11b') ? [{ id: 'ja-sv11b-174', canonicalId: 'tw-sv11b-174' }] : [{ id: 'ja-sv11w-174', canonicalId: 'tw-sv11w-174' }];
    if (pathAndQuery.startsWith('/tcg_cards')) return params.get('canonical_id').includes('sv11b') ? [{ id: 'tw-sv11b-174' }, { id: 'ja-sv11b-174' }] : [{ id: 'tw-sv11w-174' }, { id: 'ja-sv11w-174' }];
    return [];
  };
  const member = (setCode, over = {}) => ({ nameZh: setCode, region: 'JP', setCode, setCodeSystem: 'official-jp', number: '174', rarity: 'BWR', ...over });
  const { cards, resolved, unresolved } = await resolveGroups({
    groups: [
      { id: 'bwr', label: '黑白雙龍 BWR', members: [member('SV11B'), member('SV11W'), member('SV11', { nameZh: '找不到系列' }), member('SV11W', { number: '9', rarity: 'UR', nameZh: '稀有度不符' })] },
      { id: 'lonely', label: '只有一張', members: [member('SV11B')] }
    ],
    fetchJson
  });
  assert.deepEqual(resolved[0].members, ['tw-sv11b-174', 'tw-sv11w-174']);
  for (const id of ['tw-sv11b-174', 'ja-sv11b-174']) assert.deepEqual(cards[id], [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-sv11w-174'] }], id);
  for (const id of ['tw-sv11w-174', 'ja-sv11w-174']) assert.deepEqual(cards[id], [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-sv11b-174'] }], id);
  assert.deepEqual(unresolved.map(u => [u.groupId, u.reason.replace(/（.*/, '')]), [['bwr', '找不到這個系列代碼'], ['bwr', '稀有度不符'], ['lonely', '只對到 1 個成員，不產生關聯']]);
  assert.ok(requests.every(r => !/^\/tcg_printings\?(?!.*series_id=)/.test(r)), '每次 printing 查詢都帶 series_id（走索引）');
});

test('GET /api/cards/:id/related（server.mjs＋假 Supabase）：回 same-rarity 與 prev/next、帶快取標頭；找不到的卡 404', async () => {
  const self = card('pokemon-b-174', { metadata: {} }), other = card('pokemon-b-175', { officialCardNumber: '175', metadata: {} });
  const mock = createServer((req, res) => {
    const url = new URL(req.url, 'http://mock-supabase'), name = url.pathname.split('/').at(-1), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      let payload = [];
      if (name === 'get_card_detail') {
        const id = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}').p_id;
        payload = id === self.id ? { cards: [self], series: [{ id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20', nameZh: 'B' }], games: [{ id: 'pokemon', nameZh: '寶可夢' }] } : { cards: [], series: [], games: [] };
      } else if (name === 'tcg_printings') {
        payload = url.searchParams.get('series_id') ? [{ cardId: self.id, seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' }, { cardId: other.id, seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }] : [];
      } else if (name === 'tcg_cards') {
        if (url.searchParams.has('official_card_number')) payload = [other];
        else if (url.searchParams.get('id')?.includes(other.id)) payload = [other];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  const supabasePort = await listenOnUsablePort(mock);
  let started;
  try {
    started = await spawnTestServer({ env: { SUPABASE_URL: `http://127.0.0.1:${supabasePort}`, SUPABASE_SERVICE_KEY: 'local-fixture-key' } });
    const ask = async id => { const response = await fetch(`${started.baseUrl}/api/cards/${id}/related`); return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() }; };
    const ok = await ask(self.id);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.data.map(c => [c.id, c.reason, c.rarity]), [[other.id, 'same-rarity', 'BWR']]);
    assert.equal(ok.body.meta.next.id, other.id);
    assert.equal('reason' in ok.body.meta.next, false);
    assert.match(ok.cache, /max-age=60/);
    assert.equal((await ask('pokemon-missing')).status, 404);
    assert.equal((await ask('a'.repeat(200))).status, 400);
  } finally {
    await started?.stop();
    await closeHttpServer(mock);
  }
});

test('resolveCardForRelated：換成非 canonical 的實體卡時只留同地區的 printing（同稀有度不混入別區系列）', async () => {
  const canonical = { id: 'jp-1', game: 'pokemon', seriesId: 'jp-s', officialCardNumber: '201', region: 'JP', metadata: {}, printings: [
    { cardId: 'jp-1', seriesId: 'jp-s', region: 'JP', localCardNumber: '201' },
    { cardId: 'tw-1', seriesId: 'tw-s', region: 'TW', localCardNumber: '201' }
  ] };
  const target = await resolveCardForRelated(canonical, 'tw-1', null);
  assert.equal(target.seriesId, 'tw-s');
  assert.deepEqual(target.printings.map(p => p.seriesId), ['tw-s']);
  assert.deepEqual(relatedSeriesIds(target, []), ['tw-s']);
});

test('resolveGroups：成員直接寫 cardId 時不查資料庫（Union Arena 在第二個資料庫、異圖版和原版同卡號）', async () => {
  const groups = [{ id: 'ua-pair', label: '拉姆／雷姆', members: [
    { game: 'union-arena', cardId: 'ua-ram-p2', nameZh: '拉姆', region: 'JP', setCode: 'EX17BT', number: 'REZ-2-006', rarity: 'SR★★' },
    { game: 'union-arena', cardId: 'ua-rem-p1', nameZh: '雷姆', region: 'JP', setCode: 'EX17BT', number: 'REZ-2-009', rarity: 'R★★' }
  ] }];
  const { cards, unresolved } = await resolveGroups({ groups, fetchJson: async () => { throw new Error('不該查資料庫'); } });
  assert.deepEqual(unresolved, []);
  assert.deepEqual(cards['ua-ram-p2'][0].cardIds, ['ua-rem-p1']);
  assert.deepEqual(cards['ua-rem-p1'][0].cardIds, ['ua-ram-p2']);
});

test('relatedForCard：台版卡沒有畫家資料時，借日版同卡找出同一組插畫，並換成台版的卡', async () => {
  const ar = (id, over) => card(id, { rarity: 'AR', printings: [printing(id, { rarity: 'AR', rarityCode: 'AR', ...(over.p || {}) })], ...over });
  const art = { illustrator: 'Jiro Sasumo' };
  const jp = (n, rarity = 'AR') => ar(`ja-${n}`, { canonicalId: `tw-${n}`, seriesId: 's-ja', region: 'JP', officialCardNumber: n, rarity, metadata: { art }, p: { region: 'JP', seriesId: 's-ja', localCardNumber: n, rarity, rarityCode: rarity } });
  const tw = n => ar(`tw-${n}`, { seriesId: 's-tw', region: 'TW', officialCardNumber: n, p: { region: 'TW', seriesId: 's-tw', localCardNumber: n } });
  const self = tw('083');
  const { fetchJson } = fakeDb({ artCards: [jp('083'), jp('084'), jp('101', 'SAR')], siblingCards: [tw('083'), jp('083'), tw('084'), jp('084'), tw('101'), jp('101', 'SAR')] });
  const result = await relatedForCard({ card: self, seriesList: [], fetchJson, resolved: { cards: {} } });
  const strip = result.data.filter(c => c.reason === 'strip');
  assert.deepEqual(strip.map(c => c.id), ['tw-083', 'tw-084', 'tw-101']);
  assert.ok(strip.find(c => c.id === 'tw-083').current);
  assert.ok(strip.every(c => c.illustrator === 'Jiro Sasumo'));
});

test('relatedForCard：loadArtDonor 與 prevNext／sameName 平行啟動，不阻塞其他查詢', async () => {
  const ar = (id, over) => card(id, { rarity: 'AR', printings: [printing(id, { rarity: 'AR', rarityCode: 'AR', ...(over.p || {}) })], ...over });
  const art = { illustrator: 'Jiro Sasumo' };
  const jp = n => ar(`ja-${n}`, { canonicalId: `tw-${n}`, seriesId: 's-ja', region: 'JP', officialCardNumber: n, metadata: { art }, p: { region: 'JP', seriesId: 's-ja', localCardNumber: n } });
  const tw = n => ar(`tw-${n}`, { seriesId: 's-tw', region: 'TW', officialCardNumber: n, nameZh: '拉魯拉絲', p: { region: 'TW', seriesId: 's-tw', localCardNumber: n } });
  const self = tw('083');
  let releaseDonor;
  const donorGate = new Promise(resolve => { releaseDonor = resolve; });
  const startedBeforeDonor = [];
  let donorResolved = false;
  const { fetchJson: baseFetch } = fakeDb({ artCards: [jp('083'), jp('084')], siblingCards: [tw('083'), jp('083'), tw('084'), jp('084')] });
  const fetchJson = async path => {
    const isDonor = path.includes('canonical_id=eq.');
    if (isDonor) {
      await donorGate;
      donorResolved = true;
      return baseFetch(path);
    }
    if (!donorResolved) startedBeforeDonor.push(path);
    return baseFetch(path);
  };
  const promise = relatedForCard({ card: self, seriesList: [], fetchJson, resolved: { cards: {} } });
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(startedBeforeDonor.some(p => p.includes('official_card_number=in.')), 'prevNext 應在 loadArtDonor 完成前就發出');
  assert.ok(startedBeforeDonor.some(p => p.includes('name_zh=eq.')), 'sameName 應在 loadArtDonor 完成前就發出');
  releaseDonor();
  const result = await promise;
  assert.deepEqual(result.data.filter(c => c.reason === 'strip').map(c => c.id), ['tw-083', 'tw-084']);
});

test('relatedForCard：台版上下張與推薦卡保留借用日版圖與同作品備用圖，真的無圖維持空白', async () => {
  const tw503 = 'https://asia.pokemon-card.com/tw/card-img/tw000100.png';
  const jp100 = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/100.jpg';
  const jp102 = 'https://product-images.tcgplayer.com/fit-in/400x400/570345.jpg';
  const self = card('tw-s11-101', { seriesId: 's-tw-s11', region: 'TW', officialCardNumber: '101', rarity: 'SAR', nameZh: '騎拉帝納V', metadata: {} });
  const prevTw = card('tw-s11-100', {
    canonicalId: 'canon-s11-100',
    seriesId: 's-tw-s11',
    region: 'TW',
    officialCardNumber: '100',
    rarity: 'R',
    printings: [printing('tw-s11-100', { seriesId: 's-tw-s11', region: 'TW', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: tw503 })]
  });
  const prevJpSibling = card('jp-s11-100', {
    canonicalId: 'canon-s11-100',
    seriesId: 's-jp-s11',
    region: 'JP',
    officialCardNumber: '100',
    rarity: 'R',
    printings: [printing('jp-s11-100', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: jp100 })]
  });
  const nextBorrowed = {
    ...card('tw-s11-102', {
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '102',
      rarity: 'SR',
      printings: [printing('tw-s11-102', { seriesId: 's-tw-s11', region: 'TW', localCardNumber: '102', rarity: 'SR', rarityCode: 'SR', imageUrl: null })]
    }),
    images: [{ cardId: 'tw-s11-102', language: 'ja-JP', source: 'tcgplayer', imageUrl: jp102, isPrimary: false, imageRightsStatus: 'not-provided' }]
  };
  const sameRarityNoArt = card('tw-s11-105', {
    seriesId: 's-tw-s11',
    region: 'TW',
    officialCardNumber: '105',
    rarity: 'SAR',
    printings: [printing('tw-s11-105', { seriesId: 's-tw-s11', region: 'TW', localCardNumber: '105', rarity: 'SAR', rarityCode: 'SAR', imageUrl: null })]
  });
  const db = fakeDb({
    prevNextCards: [prevTw, nextBorrowed],
    printings: [{ cardId: 'tw-s11-105', seriesId: 's-tw-s11', rarity: 'SAR', rarityCode: 'SAR', localCardNumber: '105' }],
    cards: { 'tw-s11-105': sameRarityNoArt },
    siblingCards: [prevTw, prevJpSibling]
  });
  const res = await relatedForCard({ card: self, seriesList: [{ id: 's-tw-s11', game: 'pokemon', region: 'TW', releaseDate: '2022-07-15' }], fetchJson: db.fetchJson, resolved: { cards: {} } });
  assert.equal(res.meta.prev.imageUrl, tw503);
  assert.deepEqual(res.meta.prev.fallbackImageUrls, [jp100]);
  assert.deepEqual(res.meta.prev.fallbackImageRegions, ['JP']);
  assert.equal(res.meta.next.imageUrl, null, '借用日版圖不冒充主圖');
  assert.deepEqual(res.meta.next.fallbackImageUrls, [jp102]);
  assert.deepEqual(res.meta.next.fallbackImageRegions, ['JP']);
  const missing = res.data.find(x => x.id === 'tw-s11-105');
  assert.equal(missing.imageUrl, null);
  assert.equal(missing.fallbackImageUrls, undefined, '真的無圖的卡不應有備用圖');
});

test('同卡備援查詢失敗：標 meta.partial 並記錄錯誤，server.mjs 與 Worker 皆不快取不完整結果', async () => {
  const self = card('pokemon-b-174', { metadata: {} });
  const other = card('pokemon-b-175', { officialCardNumber: '175', metadata: {} });

  // 1) relatedForCard 單元檢查：記錄錯誤且回 meta.partial=true
  const logs = [];
  const res = await relatedForCard({
    card: self,
    seriesList: [],
    resolved: { cards: {} },
    log: (...args) => logs.push(args),
    fetchJson: async path => {
      if (path.includes('canonical_id=in.')) throw new Error('sibling query failed');
      if (path.includes('official_card_number=in.')) return [other];
      return [];
    }
  });
  assert.equal(res.meta.partial, true);
  assert.equal(res.meta.next.id, other.id);
  assert.ok(logs.some(args => String(args[0]).includes('fallback siblings') && String(args[1]).includes('sibling query failed')));

  // 2) Worker（createReadApi）：回 Cache-Control: no-store 且不寫入 Edge Cache
  const edgePuts = [];
  const prevCaches = globalThis.caches;
  globalThis.caches = {
    default: {
      match: async () => undefined,
      put: async (req, resp) => { edgePuts.push([req.url, resp.headers.get('cache-control')]); }
    }
  };
  try {
    const api = createReadApi({
      env: { SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_KEY: 'local-fixture-key' },
      fetchFn: async (url, init) => {
        const parsed = new URL(url);
        const name = parsed.pathname.split('/').at(-1);
        if (name === 'get_card_detail') {
          const id = JSON.parse(init?.body || '{}').p_id;
          return Response.json(id === self.id
            ? { cards: [self], series: [{ id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20', nameZh: 'B' }], games: [{ id: 'pokemon', nameZh: '寶可夢' }] }
            : { cards: [], series: [], games: [] });
        }
        if (name === 'tcg_cards' && parsed.searchParams.has('canonical_id')) {
          return new Response('db error', { status: 500 });
        }
        if (name === 'tcg_cards' && parsed.searchParams.has('official_card_number')) {
          return Response.json([other]);
        }
        return Response.json([]);
      }
    });
    const waited = [];
    const reqUrl = new URL(`https://cardseek.fixture.invalid/api/cards/${self.id}/related`);
    const workerRes = await api.handle('card-related', new Request(reqUrl), reqUrl, { waitUntil: p => waited.push(p) }, {});
    await Promise.all(waited);
    assert.equal(workerRes.status, 200);
    assert.equal(workerRes.headers.get('cache-control'), 'no-store');
    const workerBody = await workerRes.json();
    assert.equal(workerBody.meta.partial, true);
    assert.equal(edgePuts.length, 0, 'Worker 不可把 partial 結果寫進 Edge Cache');
  } finally {
    if (prevCaches === undefined) delete globalThis.caches;
    else globalThis.caches = prevCaches;
  }

  // 3) server.mjs：回 Cache-Control: no-store（不帶 SHORT_CACHE）
  const mock = createServer((req, res) => {
    const url = new URL(req.url, 'http://mock-supabase'), name = url.pathname.split('/').at(-1), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      if (name === 'tcg_cards' && url.searchParams.has('canonical_id')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: 'sibling timeout' }));
        return;
      }
      let payload = [];
      if (name === 'get_card_detail') {
        const id = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}').p_id;
        payload = id === self.id
          ? { cards: [self], series: [{ id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20', nameZh: 'B' }], games: [{ id: 'pokemon', nameZh: '寶可夢' }] }
          : { cards: [], series: [], games: [] };
      } else if (name === 'tcg_cards' && url.searchParams.has('official_card_number')) {
        payload = [other];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  const supabasePort = await listenOnUsablePort(mock);
  let started;
  try {
    started = await spawnTestServer({ env: { SUPABASE_URL: `http://127.0.0.1:${supabasePort}`, SUPABASE_SERVICE_KEY: 'local-fixture-key' } });
    const response = await fetch(`${started.baseUrl}/api/cards/${self.id}/related`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const body = await response.json();
    assert.equal(body.meta.partial, true);
  } finally {
    await started?.stop();
    await closeHttpServer(mock);
  }
});

test('相關卡借圖方向合規：只准寶可夢台版借日版，日版不反向借台版、台版不借美版，無需備援台版卡時不打兄弟查詢', async () => {
  const twUrl = 'https://asia.pokemon-card.com/tw/card-img/tw000100.png';
  const jpUrl = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/100.jpg';
  const usUrl = 'https://images.pokemontcg.io/swsh11/100_hires.png';

  // 1) 日版詳情頁的相關卡：不反向借台版圖，且完全不打 canonical_id 查詢
  {
    const jpSelf = card('jp-s11-101', {
      canonicalId: 'canon-s11-101',
      seriesId: 's-jp-s11',
      region: 'JP',
      officialCardNumber: '101',
      rarity: 'R',
      nameZh: '',
      nameJa: 'ギラティナV',
      printings: [printing('jp-s11-101', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '101', rarity: 'R', rarityCode: 'R' })]
    });
    const jpPrev = card('jp-s11-100', {
      canonicalId: 'canon-s11-100',
      seriesId: 's-jp-s11',
      region: 'JP',
      officialCardNumber: '100',
      rarity: 'R',
      printings: [printing('jp-s11-100', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: null })]
    });
    const twSibling = {
      ...card('tw-s11-100', {
        canonicalId: 'canon-s11-100',
        seriesId: 's-tw-s11',
        region: 'TW',
        officialCardNumber: '100',
        rarity: 'R',
        printings: [printing('tw-s11-100', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: twUrl })]
      }),
      images: [{ cardId: 'tw-s11-100', source: 'pokemon-tw-official', language: 'zh-Hant-TW', imageUrl: twUrl, isPrimary: true, imageRightsStatus: 'not-provided' }]
    };
    const db = fakeDb({ prevNextCards: [jpPrev], siblingCards: [jpPrev, twSibling] });
    const res = await relatedForCard({ card: jpSelf, seriesList: [], fetchJson: db.fetchJson, resolved: { cards: {} } });
    assert.equal(res.meta.prev.id, 'jp-s11-100');
    assert.equal(res.meta.prev.fallbackImageUrls, undefined, '日版卡不可反向借台版圖');
    assert.equal(res.meta.prev.fallbackImageRegions, undefined);
    assert.equal(db.calls.filter(c => c.includes('canonical_id=in.')).length, 0, '沒有需要備援的台版卡時不應打同作品兄弟查詢');
  }

  // 2) 台版相關卡同時有 JP 與 US 兄弟卡：只借 JP，不借 US
  {
    const twSelf = card('tw-s11-101', {
      canonicalId: 'canon-s11-101',
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '101',
      rarity: 'R',
      nameZh: '騎拉帝納V',
      printings: [printing('tw-s11-101', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '101', rarity: 'R', rarityCode: 'R' })]
    });
    const twPrev = card('tw-s11-100', {
      canonicalId: 'canon-s11-100',
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '100',
      rarity: 'R',
      printings: [printing('tw-s11-100', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: twUrl })]
    });
    const jpSibling = card('jp-s11-100', {
      canonicalId: 'canon-s11-100',
      seriesId: 's-jp-s11',
      region: 'JP',
      officialCardNumber: '100',
      rarity: 'R',
      printings: [printing('jp-s11-100', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: jpUrl })]
    });
    const usSibling = {
      ...card('us-swsh11-100', {
        canonicalId: 'canon-s11-100',
        seriesId: 's-us-swsh11',
        region: 'US',
        officialCardNumber: '100',
        rarity: 'R',
        printings: [printing('us-swsh11-100', { seriesId: 's-us-swsh11', region: 'US', language: 'en-US', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: usUrl })]
      }),
      images: [{ cardId: 'us-swsh11-100', source: 'pokemontcg', language: 'en-US', imageUrl: usUrl, isPrimary: true, imageRightsStatus: 'not-provided' }]
    };
    const db = fakeDb({ prevNextCards: [twPrev], siblingCards: [twPrev, jpSibling, usSibling] });
    const res = await relatedForCard({ card: twSelf, seriesList: [], fetchJson: db.fetchJson, resolved: { cards: {} } });
    assert.deepEqual(res.meta.prev.fallbackImageUrls, [jpUrl], '台版相關卡只借日版圖，不借美版圖');
    assert.deepEqual(res.meta.prev.fallbackImageRegions, ['JP']);
  }

  // 3) 台版相關卡已透過自有 card_images 具備日版借圖（ADR 0078）：不額外打兄弟查詢
  {
    const twSelf = card('tw-s11-101', {
      canonicalId: 'canon-s11-101',
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '101',
      rarity: 'R',
      nameZh: '騎拉帝納V',
      printings: [printing('tw-s11-101', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '101', rarity: 'R', rarityCode: 'R' })]
    });
    const twCuratedNext = {
      ...card('tw-s11-102', {
        seriesId: 's-tw-s11',
        region: 'TW',
        officialCardNumber: '102',
        rarity: 'SR',
        printings: [printing('tw-s11-102', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '102', rarity: 'SR', rarityCode: 'SR', imageUrl: null })]
      }),
      images: [{ cardId: 'tw-s11-102', language: 'ja-JP', source: 'tcgplayer', imageUrl: jpUrl, isPrimary: false, imageRightsStatus: 'not-provided' }]
    };
    const db = fakeDb({ prevNextCards: [twCuratedNext] });
    const res = await relatedForCard({ card: twSelf, seriesList: [], fetchJson: db.fetchJson, resolved: { cards: {} } });
    assert.deepEqual(res.meta.next.fallbackImageUrls, [jpUrl]);
    assert.deepEqual(res.meta.next.fallbackImageRegions, ['JP']);
    assert.equal(db.calls.filter(c => c.includes('canonical_id=in.')).length, 0, '已有日版備援圖的台版卡不應再打兄弟查詢');
  }
});

test('相關卡核准範圍（審查第 3 點）：無合規原圖且無核准配對的台版卡不得借兄弟圖也不查兄弟卡（provider、server.mjs、Worker 一致）', async () => {
  const tw100Url = 'https://asia.pokemon-card.com/tw/card-img/tw000100.png';
  const jp100Url = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/100.jpg';
  const jp102Url = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/102.jpg';
  const jp103Url = 'https://product-images.tcgplayer.com/fit-in/400x400/570345.jpg';

  const twSelf = card('tw-s11-101', {
    canonicalId: 'canon-s11-101',
    seriesId: 's-tw-s11',
    region: 'TW',
    officialCardNumber: '101',
    rarity: 'SAR',
    nameZh: '騎拉帝納V',
    metadata: {},
    printings: [printing('tw-s11-101', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '101', rarity: 'SAR', rarityCode: 'SAR' })]
  });
  const twUnapprovedNoArt = card('tw-s11-102', {
    canonicalId: 'canon-s11-102',
    seriesId: 's-tw-s11',
    region: 'TW',
    officialCardNumber: '102',
    rarity: 'R',
    metadata: {},
    printings: [printing('tw-s11-102', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '102', rarity: 'R', rarityCode: 'R', imageUrl: null })]
  });
  const twBlockedSource = {
    ...card('tw-s11-104', {
      canonicalId: 'canon-s11-104',
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '104',
      rarity: 'SAR',
      metadata: {},
      printings: [printing('tw-s11-104', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '104', rarity: 'SAR', rarityCode: 'SAR', imageUrl: null })]
    }),
    images: [{ cardId: 'tw-s11-104', source: 'unlisted-source', language: 'zh-Hant-TW', imageUrl: 'https://example.invalid/blocked.png', isPrimary: true, imageRightsStatus: 'not-provided' }]
  };
  const twHasOwnArt = {
    ...card('tw-s11-100', {
      canonicalId: 'canon-s11-100',
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '100',
      rarity: 'R',
      metadata: {},
      printings: [printing('tw-s11-100', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: tw100Url })]
    }),
    images: [{ cardId: 'tw-s11-100', source: 'pokemon-tw-official', language: 'zh-Hant-TW', imageUrl: tw100Url, isPrimary: true, imageRightsStatus: 'not-provided' }]
  };
  const twCuratedApproved = {
    ...card('tw-s11-103', {
      canonicalId: 'canon-s11-103',
      seriesId: 's-tw-s11',
      region: 'TW',
      officialCardNumber: '103',
      rarity: 'SAR',
      metadata: {},
      printings: [printing('tw-s11-103', { seriesId: 's-tw-s11', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '103', rarity: 'SAR', rarityCode: 'SAR', imageUrl: null })]
    }),
    images: [{ cardId: 'tw-s11-103', language: 'ja-JP', source: 'tcgplayer', imageUrl: jp103Url, isPrimary: false, imageRightsStatus: 'not-provided' }]
  };
  const jpSib100 = {
    ...card('jp-s11-100', {
      canonicalId: 'canon-s11-100',
      seriesId: 's-jp-s11',
      region: 'JP',
      officialCardNumber: '100',
      rarity: 'R',
      printings: [printing('jp-s11-100', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '100', rarity: 'R', rarityCode: 'R', imageUrl: jp100Url })]
    }),
    images: [{ cardId: 'jp-s11-100', source: 'pokemon-card-official-jp', language: 'ja-JP', imageUrl: jp100Url, isPrimary: true, imageRightsStatus: 'not-provided' }]
  };
  const jpSib102 = {
    ...card('jp-s11-102', {
      canonicalId: 'canon-s11-102',
      seriesId: 's-jp-s11',
      region: 'JP',
      officialCardNumber: '102',
      rarity: 'R',
      printings: [printing('jp-s11-102', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '102', rarity: 'R', rarityCode: 'R', imageUrl: jp102Url })]
    }),
    images: [{ cardId: 'jp-s11-102', source: 'pokemon-card-official-jp', language: 'ja-JP', imageUrl: jp102Url, isPrimary: true, imageRightsStatus: 'not-provided' }]
  };
  const jpSib104 = {
    ...card('jp-s11-104', {
      canonicalId: 'canon-s11-104',
      seriesId: 's-jp-s11',
      region: 'JP',
      officialCardNumber: '104',
      rarity: 'SAR',
      printings: [printing('jp-s11-104', { seriesId: 's-jp-s11', region: 'JP', language: 'ja-JP', localCardNumber: '104', rarity: 'SAR', rarityCode: 'SAR', imageUrl: jp102Url })]
    }),
    images: [{ cardId: 'jp-s11-104', source: 'pokemon-card-official-jp', language: 'ja-JP', imageUrl: jp102Url, isPrimary: true, imageRightsStatus: 'not-provided' }]
  };

  // 1) 純無圖無核准配對台版上下張：完全不查 canonical_id，不給備援圖
  {
    const db = fakeDb({ prevNextCards: [twUnapprovedNoArt], siblingCards: [twUnapprovedNoArt, jpSib102] });
    const res = await relatedForCard({ card: twSelf, seriesList: [], fetchJson: db.fetchJson, resolved: { cards: {} } });
    assert.equal(res.meta.next.id, 'tw-s11-102');
    assert.equal(res.meta.next.imageUrl, null);
    assert.equal(res.meta.next.fallbackImageUrls, undefined, '無合規原圖且無核准配對時不可借兄弟卡圖');
    assert.equal(res.meta.next.fallbackImageRegions, undefined);
    assert.equal(db.calls.filter(c => c.includes('canonical_id=in.')).length, 0, '不應為無原圖無核准配對的台版卡打兄弟查詢');
  }

  // 2) 混合：有合規原圖（100）＋無原圖無核准（102）＋未授權原圖（104）＋ADR 0078 核准借圖（103）
  const checkMixed = (body, siblingQueries, label) => {
    assert.equal(siblingQueries.length, 1, `${label}: 只發一次兄弟查詢`);
    assert.match(siblingQueries[0], /canon-s11-100/, `${label}: 查詢應包含有合規原圖的 canon-s11-100`);
    assert.doesNotMatch(siblingQueries[0], /canon-s11-102|canon-s11-103|canon-s11-104/, `${label}: 不應查詢無原圖／未授權／已有核准借圖的 canonicalId`);

    assert.equal(body.meta.prev.imageUrl, tw100Url, `${label}: 有合規原圖保留台版主圖`);
    assert.deepEqual(body.meta.prev.fallbackImageUrls, [jp100Url], `${label}: 有合規原圖可帶日版備援`);
    assert.deepEqual(body.meta.prev.fallbackImageRegions, ['JP']);

    assert.equal(body.meta.next.imageUrl, null, `${label}: 無原圖無核准維持無圖`);
    assert.equal(body.meta.next.fallbackImageUrls, undefined, `${label}: 無原圖無核准不可帶兄弟圖`);
    assert.equal(body.meta.next.fallbackImageRegions, undefined);

    const curated = body.data.find(x => x.id === 'tw-s11-103');
    assert.equal(curated.imageUrl, null, `${label}: ADR 0078 核准借圖不冒充主圖`);
    assert.deepEqual(curated.fallbackImageUrls, [jp103Url], `${label}: ADR 0078 核准借圖保留`);
    assert.deepEqual(curated.fallbackImageRegions, ['JP']);

    const blocked = body.data.find(x => x.id === 'tw-s11-104');
    assert.equal(blocked.imageUrl, null, `${label}: 未授權原圖不可當合規原圖`);
    assert.equal(blocked.fallbackImageUrls, undefined, `${label}: 未授權原圖不可因此借兄弟圖`);
    assert.equal(blocked.fallbackImageRegions, undefined);
  };

  const mixedPrintings = [
    { cardId: 'tw-s11-103', seriesId: 's-tw-s11', rarity: 'SAR', rarityCode: 'SAR', localCardNumber: '103' },
    { cardId: 'tw-s11-104', seriesId: 's-tw-s11', rarity: 'SAR', rarityCode: 'SAR', localCardNumber: '104' }
  ];
  const seriesList = [{ id: 's-tw-s11', game: 'pokemon', region: 'TW', releaseDate: '2022-07-15', nameZh: '迷途深淵' }];
  const allSiblings = [twHasOwnArt, twUnapprovedNoArt, twBlockedSource, jpSib100, jpSib102, jpSib104];

  // 2a) provider
  {
    const db = fakeDb({
      prevNextCards: [twHasOwnArt, twUnapprovedNoArt],
      printings: mixedPrintings,
      cards: { 'tw-s11-103': twCuratedApproved, 'tw-s11-104': twBlockedSource },
      siblingCards: allSiblings
    });
    const res = await relatedForCard({ card: twSelf, seriesList, fetchJson: db.fetchJson, resolved: { cards: {} } });
    checkMixed(res, db.calls.filter(c => c.includes('canonical_id=in.')), 'provider');
  }

  // 共用假 Supabase 路由（供 Worker 與 server.mjs 使用）
  const routeMockDb = (pathname, searchParams, bodyText, siblingQueries) => {
    const name = pathname.split('/').at(-1);
    if (name === 'get_card_detail') {
      const id = JSON.parse(bodyText || '{}').p_id;
      return id === twSelf.id ? { cards: [twSelf], series: seriesList, games: [{ id: 'pokemon', nameZh: '寶可夢' }] } : { cards: [], series: [], games: [] };
    }
    if (name === 'tcg_printings') return searchParams.get('series_id') ? mixedPrintings : [];
    if (name === 'tcg_cards') {
      if (searchParams.get('canonical_id')?.startsWith('in.')) {
        siblingQueries.push(`${pathname}?${searchParams}`);
        const raw = searchParams.get('canonical_id') || '';
        return allSiblings.filter(c => raw.includes(c.canonicalId));
      }
      if (searchParams.has('canonical_id')) return [];
      if (searchParams.has('official_card_number')) return [twHasOwnArt, twUnapprovedNoArt];
      const idParam = searchParams.get('id') || '';
      if (idParam.startsWith('eq.')) return [twSelf];
      if (idParam.startsWith('in.')) return [twCuratedApproved, twBlockedSource].filter(c => idParam.includes(c.id));
    }
    return [];
  };

  // 2b) Worker（createReadApi）
  {
    const siblingQueries = [];
    const api = createReadApi({
      env: { SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_KEY: 'local-fixture-key' },
      fetchFn: async (url, init) => {
        const parsed = new URL(url);
        return Response.json(routeMockDb(parsed.pathname, parsed.searchParams, init?.body || '', siblingQueries));
      }
    });
    const reqUrl = new URL(`https://cardseek.fixture.invalid/api/cards/${twSelf.id}/related`);
    const workerRes = await api.handle('card-related', new Request(reqUrl), reqUrl, { waitUntil() {} }, {});
    assert.equal(workerRes.status, 200);
    checkMixed(await workerRes.json(), siblingQueries, 'Worker');
  }

  // 2c) server.mjs
  {
    const siblingQueries = [];
    const mock = createServer((req, res) => {
      const url = new URL(req.url, 'http://mock-supabase'), chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => {
        const payload = routeMockDb(url.pathname, url.searchParams, Buffer.concat(chunks).toString('utf8'), siblingQueries);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      });
    });
    const supabasePort = await listenOnUsablePort(mock);
    let started;
    try {
      started = await spawnTestServer({ env: { SUPABASE_URL: `http://127.0.0.1:${supabasePort}`, SUPABASE_SERVICE_KEY: 'local-fixture-key' } });
      const response = await fetch(`${started.baseUrl}/api/cards/${twSelf.id}/related`);
      assert.equal(response.status, 200);
      checkMixed(await response.json(), siblingQueries, 'server.mjs');
    } finally {
      await started?.stop();
      await closeHttpServer(mock);
    }
  }
});
