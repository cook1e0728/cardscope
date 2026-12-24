import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { applyVersionReferencePrices, buildPriceMovers, buildVersionPrices, referencePriceFromRow, searchReferenceCardId } from '../providers/catalog-core.mjs';
import { buildReferencePrices } from '../providers/collection-valuation.mjs';
import { mergePrizeRows, prizeGameEntry } from '../providers/pack-prizes.mjs';
import { buildPriceHistory as workerBuildPriceHistory } from '../providers/read-api.mjs';
import { tStub, localPriceStub } from './helpers/t-stub.mjs';

const read = p => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const [uiSource, timelineSource, homeRailsSource, collectionStoreSource, indexHtml, serverSource] = await Promise.all([
  read('ui-enhancements.js'),
  read('price-timeline.js'),
  read('home-rails.js'),
  read('collection-store.js'),
  read('index.html'),
  read('server.mjs')
]);

const esc = v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function loadTimeline() {
  const ctx = vm.createContext({
    window: {},
    I18N: { t: tStub, money: localPriceStub }
  });
  ctx.globalThis = ctx;
  vm.runInContext(timelineSource, ctx);
  return ctx.window.PriceTimeline;
}

function loadCollectionStore() {
  const ctx = vm.createContext({ window: {}, console });
  ctx.globalThis = ctx;
  vm.runInContext(collectionStoreSource, ctx);
  return ctx.window.CollectionStore;
}

function loadUiHelpers(extra = {}) {
  const ctx = vm.createContext({
    window: {},
    t: tStub,
    e: esc,
    rn: (r, g) => ({ JP: '日版', TW: g === 'onepiece' ? '亞洲日文版' : '台版', US: '美版', ASIA: '亞洲版', KR: '韓版' }[r] || r || ''),
    ln: l => l || '',
    localPrice: localPriceStub,
    yenText: v => `¥${Math.round(Number(v)).toLocaleString('en-US')}`,
    jpyTwd: v => `NT$ ${Math.round(Number(v) * 0.2).toLocaleString('en-US')}`,
    loadJpyRate: async () => {},
    jpyRate: 0.2,
    usdRate: 32,
    cardGameId: c => (c?.game && typeof c.game === 'object' ? c.game.id : c?.game) || '',
    cardOpenId: c => c?.id || '',
    marketDate: d => String(d || '').slice(0, 10),
    MARKET_VARIANTS: { normal: '普通版', holo: '閃卡 Holo', reverse: '逆閃 Reverse', holofoil: '閃卡 Holo', unlimited: '無限版', '1st-edition': '初版' },
    tipMarkup: () => '',
    setCodeText: v => v || '',
    printingLanguage: p => p?.language || '',
    cardFilters: { sort: 'number-asc', region: 'ALL' },
    watchlistMeta: {},
    collectionUi: { priceMeta: { exchangeRates: { rates: { JPY: 0.2 } } } },
    console,
    fetch: async () => ({ ok: true, json: async () => ({ data: null }) }),
    ...extra
  });
  ctx.globalThis = ctx;
  const grab = (a, b) => {
    const s = uiSource.indexOf(a);
    const end = uiSource.indexOf(b, s + a.length);
    assert.ok(s >= 0 && end > s, `cannot slice ${a} .. ${b}`);
    return uiSource.slice(s, end);
  };
  vm.runInContext([
    grab('const REFERENCE_SOURCE_NAMES=', '// 詳細頁取得較新即時參考價時'),
    grab('function fillVersionPrices(', '// 收錄版本列：')
  ].join('\n'), ctx);
  return ctx;
}

// =========================================================================
// P0-1: 頭條與走勢圖同源同版對齊 + 鞋店頭條下歐美走勢標題明確標示
// =========================================================================
test('P0-1: buildPriceHistory 依 price_reference_best 優先序排第一線（不依點數最多或字典序），且空 variant 排在具名版後', () => {
  const fx = { rates: { EUR: 35, USD: 32 } };
  const now = Date.parse('2026-12-24T00:00:00Z');
  const rows = [
    // TCGplayer 點數比較多（5 點），但 Cardmarket normal 才是 price_reference_best 頭條
    ...['12-15', '12-17', '12-19', '12-21', '12-23'].map((d, i) => ({ card_id: 'c-us', provider: 'tcgplayer', variant: 'holofoil', currency: 'USD', snapshot_date: `2026-${d}`, amount: 10 + i })),
    { card_id: 'c-us', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-22', amount: 8 },
    { card_id: 'c-us', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-23', amount: 8.5 },
    // 1st-edition 字典序在 unlimited 前，但 price_reference_best 優先 unlimited
    { card_id: 'c-jp', provider: 'tcgplayer', variant: 'tcgcsv-1st-edition', currency: 'USD', snapshot_date: '2026-12-22', amount: 50 },
    { card_id: 'c-jp', provider: 'tcgplayer', variant: 'tcgcsv-1st-edition', currency: 'USD', snapshot_date: '2026-12-23', amount: 55 },
    { card_id: 'c-jp', provider: 'tcgplayer', variant: 'tcgcsv-unlimited', currency: 'USD', snapshot_date: '2026-12-22', amount: 5 },
    { card_id: 'c-jp', provider: 'tcgplayer', variant: 'tcgcsv-unlimited', currency: 'USD', snapshot_date: '2026-12-23', amount: 5.5 }
  ];
  const us = workerBuildPriceHistory(rows.filter(r => r.card_id === 'c-us'), { card: { id: 'c-us', region: 'US', printings: [] }, requestedId: 'c-us', fx, now });
  assert.equal(us.series[0].provider, 'cardmarket');
  assert.equal(us.series[0].variant, 'normal');

  const jp = workerBuildPriceHistory(rows.filter(r => r.card_id === 'c-jp'), { card: { id: 'c-jp', region: 'JP', printings: [] }, requestedId: 'c-jp', fx, now });
  assert.equal(jp.series[0].variant, 'unlimited');

  // P1-4: 同卡同來源有 holo 和 '' 時，holo 排在 '' 前面
  const blankSplit = workerBuildPriceHistory([
    { card_id: 'c-b', provider: 'cardmarket', variant: '', currency: 'EUR', snapshot_date: '2026-12-22', amount: 4 },
    { card_id: 'c-b', provider: 'cardmarket', variant: '', currency: 'EUR', snapshot_date: '2026-12-23', amount: 4.5 },
    { card_id: 'c-b', provider: 'cardmarket', variant: 'holo', currency: 'EUR', snapshot_date: '2026-12-23', amount: 6 }
  ], { card: { id: 'c-b', region: 'US', printings: [] }, requestedId: 'c-b', fx, now });
  assert.equal(blankSplit.series[0].variant, 'holo');
});

test('P0-1: PriceTimeline.model 保護 preferredLine 不被單點或 7 天 stale 規則刪掉，並永遠排在 lines[0]', () => {
  const pt = loadTimeline();
  const history = {
    meta: { exchangeRates: { rates: { EUR: 35, USD: 32 } } },
    series: [
      { cardId: 'c1', region: 'US', provider: 'tcgplayer', variant: 'holofoil', currency: 'USD', points: [
        { date: '2026-12-20', amount: 10, amountTwd: 320 },
        { date: '2026-12-24', amount: 12, amountTwd: 384 }
      ] },
      // 頭條那條線在 10 天前且只有 1 點（仍在 14 天視窗內）
      { cardId: 'c1', region: 'US', provider: 'cardmarket', variant: 'normal', currency: 'EUR', points: [
        { date: '2026-12-14', amount: 9, amountTwd: 315 }
      ] }
    ]
  };
  const lines = pt.model(history, { records: [] }, {
    cardRegion: 'US',
    preferredLine: { cardId: 'c1', provider: 'cardmarket', variant: 'normal' }
  });
  assert.equal(lines[0].provider, 'cardmarket');
  assert.equal(lines[0].variants[0], 'normal');
  assert.equal(lines[0].cardId, 'c1');
});

// =========================================================================
// P0-2: 多地區共用 card_id 的日本鞋店價閘門（航海王 / 七龍珠 / UNION ARENA）
// =========================================================================
test('P0-2: 卡牆 cardReferenceMarkup 只對 JP 套用日本鞋店價，美版/台版/亞洲版絕不套用', async () => {
  const ctx = loadUiHelpers({
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { 'op-shared': 3900 }, late: 0 } }) })
  });
  await ctx.window.ShopMain.load();
  const shared = region => ({ id: 'op-shared', game: 'onepiece', region, printings: [{ cardId: 'op-shared', region }] });
  ctx.cardFilters.region = 'JP';
  assert.match(ctx.cardReferenceMarkup(shared('JP'), 'op-shared'), /日本鞋店/, 'JP 顯示日本鞋店');
  for (const r of ['US', 'ASIA', 'TW']) {
    ctx.cardFilters.region = r;
    assert.equal(ctx.cardReferenceMarkup(shared(r), 'op-shared'), '', `${r} 不可顯示日本鞋店`);
  }
});

test('P0-2: 本彈大獎 prizeCard 只在日版分頁套用日本鞋店價，美版/亞洲版/台版絕不套用', () => {
  const ctx = vm.createContext({
    window: {
      ShopMain: { text: id => (id === 'op-shared' ? 'NT$ 780' : '') },
      priceMoversShared: { image: () => '<img alt="">', rgbLetter: () => '' }
    },
    I18N: { t: tStub, money: localPriceStub },
    document: { body: {} },
    location: { search: '' }
  });
  ctx.globalThis = ctx;
  ctx.priceMoversShared = ctx.window.priceMoversShared;
  vm.runInContext(homeRailsSource, ctx);
  const prizes = {
    pinned: [],
    games: [{
      game: 'onepiece', seriesId: 'op-s', region: 'JP', seriesName: 'OP13',
      data: [{ cardId: 'op-shared', name: '魯夫', cardNumber: 'OP13-113', rarity: 'SEC', game: 'onepiece' }],
      versions: [
        { region: 'JP', seriesId: 'op-jp', seriesName: 'OP13', data: [{ cardId: 'op-shared', name: '魯夫', cardNumber: 'OP13-113', rarity: 'SEC', game: 'onepiece' }] },
        { region: 'US', seriesId: 'op-us', seriesName: 'OP13', data: [{ cardId: 'op-shared', name: 'Luffy', cardNumber: 'OP13-113', rarity: 'SEC', game: 'onepiece' }] },
        { region: 'ASIA', seriesId: 'op-asia', seriesName: 'OP13', data: [{ cardId: 'op-shared', name: 'Luffy', cardNumber: 'OP13-113', rarity: 'SEC', game: 'onepiece' }] },
        { region: 'TW', seriesId: 'op-tw', seriesName: 'OP13', data: [{ cardId: 'op-shared', name: '魯夫', cardNumber: 'OP13-113', rarity: 'SEC', game: 'onepiece' }] }
      ]
    }]
  };
  const render = region => ctx.window.homeRails.trendingPanel(prizes, { onepiece: region }, 'onepiece');
  assert.match(render('JP'), /日本成交價/, '日版分頁顯示日本鞋店成交價');
  for (const r of ['US', 'ASIA', 'TW']) {
    assert.doesNotMatch(render(r), /日本成交價|NT\$ 780/, `${r} 分頁絕不可套用日本鞋店價`);
  }
});

test('P0-2: 收藏總值 shopPrices 不把非日版收藏卡套用日本鞋店價', async () => {
  const ctx = loadUiHelpers({
    watchlistMeta: {
      'op-us': { game: 'onepiece', region: 'US' },
      'op-tw': { game: 'onepiece', region: 'TW' },
      'op-asia': { game: 'onepiece', region: 'ASIA' },
      'op-jp': { game: 'onepiece', region: 'JP' }
    },
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { 'op-us': 5000, 'op-tw': 5000, 'op-asia': 5000, 'op-jp': 5000 }, late: 0 } }) })
  });
  await ctx.window.ShopMain.load();
  const map = ctx.shopPrices([
    { id: 'op-us', region: 'US' },
    { id: 'op-tw', region: 'TW' },
    { id: 'op-asia', region: 'ASIA' },
    { id: 'op-jp', region: 'JP' }
  ]);
  assert.equal(map.has('op-jp'), true);
  assert.equal(map.has('op-us'), false);
  assert.equal(map.has('op-tw'), false);
  assert.equal(map.has('op-asia'), false);
});

test('P0-2: fillSnkrdunkPrice 在美版或亞洲版絕不抓取或套用日本鞋店價', async () => {
  const asked = [];
  const ctx = loadUiHelpers({
    fetch: async url => { asked.push(url); return { ok: true, json: async () => ({ data: { item: 1, a: 5000, collectedAt: '2026-12-24', sold: { a: { last: 5000, date: '2026-12-22', n: 5, tier: 'high', est: 5000, low: 4500, high: 5500, m: 3, w: 30 } } } }) }; }
  });
  ctx.window.PriceTimeline = { snkrdunkItemUrl: id => id && `https://snkrdunk.com/apparels/${id}` };
  const slot = { hidden: true, isConnected: true, innerHTML: '' }, box = { querySelector: q => (q === '[data-snk-price]' ? slot : { href: '' }) };
  const card = { game: 'onepiece', printings: [{ cardId: 'op-1', region: 'JP' }, { cardId: 'op-1', region: 'US' }, { cardId: 'op-1', region: 'ASIA' }] };
  for (const r of ['US', 'ASIA']) {
    const res = await ctx.fillSnkrdunkPrice(box, 'op-1', card, r, () => false);
    assert.equal(res, undefined, `${r} 不可回傳日本鞋店價`);
  }
  assert.equal(asked.length, 0, 'US/ASIA 不應把日本鞋店寫入鞋店區');
});

// =========================================================================
// 決定 2 + 延伸規則: 台版寫「目前沒有台版價格」＋日版另列一行；美版/本彈大獎不跨版借價
// =========================================================================
test('決定 2: applyVersionReferencePrices 不將日版或他版價格借進無價台版或無價美版的 data.referencePrice', () => {
  const jpPrice = { amount: 10, currency: 'EUR', source: 'cardmarket', amountTwd: 350 };
  const card = () => ({ id: 'tw-1', region: 'TW', printings: [{ cardId: 'tw-1', region: 'TW' }, { cardId: 'jp-1', region: 'JP' }, { cardId: 'us-1', region: 'US' }] });
  const priced = [{ id: 'jp-1', referencePrice: jpPrice }, { id: 'tw-1' }, { id: 'us-1' }];
  const tw = applyVersionReferencePrices(card(), 'tw-1', priced);
  assert.equal(tw.referencePrice, undefined, '台版自己沒有價格，不可借日版塞進 data.referencePrice');
  assert.equal(tw.printings.find(p => p.cardId === 'jp-1').referencePrice.amount, 10, '日版價格仍留在日版 printing');
  const us = applyVersionReferencePrices({ ...card(), id: 'us-1', region: 'US' }, 'us-1', priced);
  assert.equal(us.referencePrice, undefined, '美版自己沒有價格，不可借日版');
});

test('決定 2: 台版詳細頁主價格寫「目前沒有台版價格」，日版價另列一行並標明是日版', () => {
  const ctx = loadUiHelpers();
  const htmlShop = ctx.detailHeadlineMarkup({
    primary: null,
    viewingRegion: 'TW',
    viewingRegionName: '台版',
    jpReference: { kind: 'shop', shop: { price: 10000, tier: 'high', low: 9000, high: 11000, collectedAt: '2026-12-24', date: '2026-12-22', n: 5, regionName: '日版' } }
  });
  assert.match(htmlShop, /目前沒有台版價格/);
  assert.doesNotMatch(htmlShop, /class="dhp-amount"/, '日版鞋店價不可當台版主價格');
  assert.match(htmlShop, /日版/, '另列一行必須標明是日版');
  assert.match(htmlShop, /NT\$\s2,000|¥10,000/);

  const htmlWest = ctx.detailHeadlineMarkup({
    primary: null,
    viewingRegion: 'TW',
    viewingRegionName: '台版',
    jpReference: { kind: 'market', primary: { twd: 'NT$ 350', twdNum: 350, market: 'Cardmarket', provider: 'cardmarket', region: 'JP', regionName: '日版', date: '12-24' } }
  });
  assert.match(htmlWest, /目前沒有台版價格/);
  assert.doesNotMatch(htmlWest, /class="dhp-amount"/);
  assert.match(htmlWest, /日版.*Cardmarket.*NT\$\s350|日版參考價.*NT\$\s350/);
});

test('決定 2 延伸: 本彈大獎 mergePrizeRows 與 prizeGameEntry 絕不跨版本借價', () => {
  const R = (cardId, cardNumber, rarity, extra = {}) => ({ cardId, cardNumber, rarity, altArt: false, ...extra });
  const tw = [R('tw-124', '124', 'SAR'), R('tw-125', '125', 'SAR'), R('tw-126', '126', 'SAR')];
  const jp = [R('jp-124', '124', 'SAR', { referencePrice: { amount: 10, currency: 'EUR', amountTwd: 350 } }), R('jp-125', '125', 'SAR'), R('jp-126', '126', 'SAR')];
  const merged = mergePrizeRows('pokemon', [{ region: 'TW', rows: tw }, { region: 'JP', rows: jp }]);
  const tw124 = merged.find(r => r.cardId === 'tw-124');
  assert.equal(tw124.referencePrice, undefined, 'mergePrizeRows 不可把日版價借給台版');
  assert.equal(tw124.priceRegion, undefined);

  const release = [
    { id: 'jp-s', game: 'pokemon', region: 'JP', officialCode: 'M6a', releaseDate: '2026-09-16', nameJa: 'M6a' },
    { id: 'tw-s', game: 'pokemon', region: 'TW', officialCode: 'M6a', releaseDate: '2026-09-16', nameZh: 'M6a' }
  ];
  const entry = prizeGameEntry('pokemon', release, [
    { region: 'JP', rows: jp, priced: jp },
    { region: 'TW', rows: tw, priced: tw }
  ]);
  const twVer = entry.versions.find(v => v.region === 'TW');
  assert.equal(twVer.data.find(r => r.cardId === 'tw-124').referencePrice, undefined, 'prizeGameEntry 台版列不可借日版價');
});

// =========================================================================
// P0-4: 共用 Cardmarket 商品排除（走勢圖、平台價格表、版本對照表）
// =========================================================================
test('P0-4: buildPriceHistory 與 buildVersionPrices 與 versionPriceTable 全部排除共用 Cardmarket 商品', () => {
  const fx = { rates: { EUR: 35, USD: 32 } };
  const now = Date.parse('2026-12-24T00:00:00Z');
  const rows = [
    { card_id: 'shared-1', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-23', amount: 5550 },
    { card_id: 'shared-1', provider: 'tcgplayer', variant: 'normal', currency: 'USD', snapshot_date: '2026-12-23', amount: 48 }
  ];
  const hist = workerBuildPriceHistory(rows, { card: { id: 'shared-1', region: 'US', printings: [] }, requestedId: 'shared-1', fx, now, sharedIds: ['shared-1'] });
  assert.deepEqual(hist.series.map(s => s.provider), ['tcgplayer'], '共用商品的 Cardmarket 不可進走勢圖');

  const card = { id: 'shared-1', printings: [{ cardId: 'shared-1', region: 'US' }, { cardId: 'jp-1', region: 'JP' }] };
  const live = [{ provider: 'tcgdex', market: 'Cardmarket', cardId: 'shared-1', region: 'US', priceType: 'market', variant: 'normal', currency: 'EUR', amount: 5550, priceTwd: 194250 }];
  const versions = buildVersionPrices(card, live, [], { fx, sharedIds: ['shared-1'] });
  assert.deepEqual(versions.find(v => v.cardId === 'shared-1').prices, [], 'buildVersionPrices 不可列共用 Cardmarket');

  const ctx = loadUiHelpers();
  const tableHtml = ctx.versionPriceTable({
    meta: { sharedPriceCardIds: ['shared-1'], priceTypes: { market: '平台參考價' } },
    versions: [
      { cardId: 'shared-1', region: 'US', prices: [{ source: 'Cardmarket', priceType: 'market', amount: 5550, currency: 'EUR', amountTwd: 194250 }] },
      { cardId: 'jp-1', region: 'JP', prices: [{ source: 'Cardmarket', priceType: 'market', amount: 10, currency: 'EUR', amountTwd: 350 }] }
    ]
  }, 'pokemon', 'shared-1');
  assert.doesNotMatch(tableHtml, /5,550|194,250/, 'versionPriceTable 前端亦須排除共用 Cardmarket');
});

// =========================================================================
// P0-5 + 決定 4: 移除停用來源 tcgapi-*，且 tcgcsv-* 不與 tcgdex 剝前綴縫合
// =========================================================================
test('P0-5 & 決定 4: 排除 tcgapi-*，且 tcgcsv-* 與 tcgdex 各自獨立成線不縫合', () => {
  const fx = { rates: { EUR: 35, USD: 32 } };
  const now = Date.parse('2026-12-24T00:00:00Z');
  assert.equal(referencePriceFromRow({ card_id: 'jp1', variant: 'tcgapi-holofoil', currency: 'USD', amount: 5, snapshot_date: '2026-12-20' }), null, 'referencePriceFromRow 排除 tcgapi-*');
  assert.ok(referencePriceFromRow({ card_id: 'jp1', variant: 'tcgcsv-holofoil', currency: 'USD', amount: 5, snapshot_date: '2026-12-23' }), 'tcgcsv-* 正常保留');

  const refOut = buildReferencePrices([
    { card_id: 'jp1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-20', amount: 0.1 },
    { card_id: 'jp1', provider: 'tcgplayer', variant: 'tcgcsv-normal', currency: 'USD', snapshot_date: '2026-12-23', amount: 2 }
  ], ['jp1'], { fx, amountToTwd: (a, c) => Math.round(a * fx.rates[c]), now });
  assert.equal(refOut.cards[0].prices.length, 1);
  assert.equal(refOut.cards[0].prices[0].amount, 2);

  const hist = workerBuildPriceHistory([
    { card_id: 'jp1', provider: 'tcgplayer', variant: 'tcgapi-normal', currency: 'USD', snapshot_date: '2026-12-19', amount: 1.25 },
    { card_id: 'jp1', provider: 'tcgplayer', variant: 'tcgcsv-normal', currency: 'USD', snapshot_date: '2026-12-22', amount: 5.00 },
    { card_id: 'jp1', provider: 'tcgplayer', variant: 'normal', currency: 'USD', snapshot_date: '2026-12-10', amount: 4.00 }
  ], { card: { id: 'jp1', region: 'JP', printings: [] }, requestedId: 'jp1', fx, now });
  assert.equal(hist.series.some(s => s.points.some(p => p.amount === 1.25)), false, 'tcgapi-* 不進走勢圖');
  assert.equal(hist.series.length, 2, 'tcgcsv-normal 與 tcgdex normal 必須分線，不可縫合成同一條線');
});

// =========================================================================
// P0-6 + 決定 3: 遊戲王未選印刷版本主價格留空，硬性排除 cross-version-lowest
// =========================================================================
test('P0-6 & 決定 3: 遊戲王未選版本時頭條為 null 並提示先選版本；永遠排除 cross-version-lowest', () => {
  const ctx = loadUiHelpers();
  const ygoCard = {
    id: 'ygo-blue-eyes', game: 'yugioh', region: 'JP',
    printings: [
      { id: 1, cardId: 'ygo-blue-eyes', region: 'JP', localSetCode: 'LB-01', rarity: 'UR' },
      { id: 2, cardId: 'ygo-blue-eyes', region: 'US', localSetCode: 'LOB-001', rarity: 'UR' },
      { id: 3, cardId: 'ygo-blue-eyes', region: 'US', localSetCode: 'SDK-001', rarity: 'UR' }
    ]
  };
  const ygoMarket = {
    records: [
      { priceType: 'market', market: 'YGOPRODeck', cardId: 'ygo-blue-eyes', region: 'US', setCode: 'LOB-001', rarity: 'UR', scope: 'printing-set-price', amount: 2999.98, currency: 'USD', priceTwd: 96000 },
      { priceType: 'market', market: 'YGOPRODeck', cardId: 'ygo-blue-eyes', region: 'US', setCode: 'SDK-001', rarity: 'UR', scope: 'printing-set-price', amount: 21.66, currency: 'USD', priceTwd: 693 }
    ]
  };
  assert.equal(ctx.headlineFromCardMarket(ygoCard, ygoMarket, 'JP'), null, '遊戲王開日版未選版本不可抓隨機美版印刷價');
  assert.equal(ctx.headlineFromCardMarket(ygoCard, ygoMarket, 'US'), null, '遊戲王多美版印刷未選定單一版本時主價格留空');
  const picked = ctx.headlineFromCardMarket(ygoCard, ygoMarket, 'US', { selectedPrinting: ygoCard.printings[2], explicitPrinting: true });
  assert.equal(picked?.twdNum, 693, '明確選定 SDK-001 印刷後顯示該印刷自己的價格');

  // 永遠排除 cross-version-lowest
  const crossOnly = { records: [{ priceType: 'market', market: 'TCGplayer', cardId: 'ygo-blue-eyes', scope: 'cross-version-lowest', amount: 0.5, currency: 'USD', priceTwd: 16 }] };
  assert.equal(ctx.headlineFromCardMarket(ygoCard, crossOnly, 'US', { selectedPrinting: ygoCard.printings[1], explicitPrinting: true }), null);

  const emptyYgoHtml = ctx.detailHeadlineMarkup({ primary: null, needsVersionPick: true });
  assert.match(emptyYgoHtml, /先選擇.*版本|選擇印刷版本/);
});

// =========================================================================
// P1-1: 移除跨平台／跨版本混算的 plausibleTwdFilter
// =========================================================================
test('P1-1: 程式碼中移除 plausibleTwdFilter，高價版本不隱藏正常低價版本', () => {
  assert.doesNotMatch(uiSource, /plausibleTwdFilter/, 'ui-enhancements.js 不得保留 plausibleTwdFilter');
  assert.doesNotMatch(indexHtml, /plausibleTwdFilter/, 'index.html 不得保留 plausibleTwdFilter');
  const ctx = loadUiHelpers();
  const tableHtml = ctx.versionPriceTable({
    meta: { priceTypes: { market: '平台參考價' } },
    versions: [
      { cardId: 'us-1ed', region: 'US', prices: [{ source: 'TCGplayer', priceType: 'market', amount: 1000, currency: 'USD', amountTwd: 32000 }] },
      { cardId: 'jp-reg', region: 'JP', prices: [{ source: 'Cardmarket', priceType: 'market', amount: 10, currency: 'EUR', amountTwd: 350 }] }
    ]
  }, 'pokemon', 'jp-reg');
  assert.match(tableHtml, /NT\$ 350/, '低價普通版（低於高價版 3%）不可被跨版本中位數刪掉');
});

// =========================================================================
// P1-2: 收緊 headlineConfidence、findRecord、liveReference 的 cardId 與管道隔離
// =========================================================================
test('P1-2: headlineConfidence、findRecord、liveReference 強制比對 cardId 且不跨管道拼接', () => {
  const ctx = loadUiHelpers();
  const records = [
    { priceType: 'market', market: 'Cardmarket', region: 'JP', cardId: 'card-other', variant: 'normal', confidence: 'unreliable' },
    { priceType: 'market', market: 'Cardmarket', region: 'JP', cardId: 'card-this', variant: 'normal', confidence: 'high' }
  ];
  assert.equal(ctx.headlineConfidence({ market: 'Cardmarket', region: 'JP', cardId: 'card-this', variant: 'normal' }, records), 'high', '不可套用同區另一張卡的 unreliable');
  assert.equal(ctx.headlineConfidence({ market: 'Cardmarket', region: 'JP', cardId: 'card-missing', variant: 'normal' }, records), '', '找不到同 cardId 時回空字串');

  // liveReference: 不跨 cardId、不把 tcgdex 即時價套到 tcgcsv 快照上
  const baseRef = { source: 'tcgplayer', currency: 'USD', variant: 'normal', rawVariant: 'tcgcsv-normal', cardId: 'jp-1', amount: 5, amountTwd: 160, observedAt: '2026-12-22T00:00:00Z', snapshotDate: '2026-12-22' };
  const liveRecs = [
    { provider: 'tcgdex', market: 'TCGplayer', priceType: 'market', cardId: 'jp-1', variant: 'normal', currency: 'USD', amount: 99, priceTwd: 3168, observedAt: '2026-12-24T00:00:00Z' },
    { provider: 'tcgdex', market: 'TCGplayer', priceType: 'market', variant: 'normal', currency: 'USD', amount: 88, priceTwd: 2816, observedAt: '2026-12-24T00:00:00Z' }
  ];
  assert.equal(ctx.liveReference(baseRef, liveRecs).amount, 5, 'tcgcsv 快照不可套 tcgdex 即時價');
  assert.equal(ctx.liveReference({ ...baseRef, rawVariant: 'normal' }, [liveRecs[1]]).amount, 5, '缺 cardId 的即時價不可覆蓋具名 cardId 的快照');

  // price-timeline.js findRecord: 不跨 cardId、不跨 tcgcsv/tcgdex
  const pt = loadTimeline();
  const modelOut = pt.model({
    meta: { exchangeRates: { rates: { USD: 32 } } },
    series: [{ cardId: 'jp-1', region: 'JP', provider: 'tcgplayer', variant: 'normal', rawVariant: 'tcgcsv-normal', currency: 'USD', points: [
      { date: '2026-12-21', amount: 5, amountTwd: 160 },
      { date: '2026-12-22', amount: 5.5, amountTwd: 176 }
    ] }]
  }, { records: liveRecs }, { cardRegion: 'JP' });
  assert.equal(modelOut[0].points.at(-1).amount, 5.5, 'tcgcsv 歷史線不可拼接 tcgdex 即時價');
});

// =========================================================================
// P1-5: collection-store holo 不誤套鞋店一般版 + index.html sortPrice 不混幣
// =========================================================================
test('P1-5: collection-store valuate 的 holo 不誤套鞋店一般版；index.html sortPrice 缺 amountTwd 不混原幣', () => {
  const CS = loadCollectionStore();
  const shopById = new Map([['jp1', { variant: '', currency: 'JPY', amount: 5000, amountTwd: 1000 }]]);
  const prices = { jp1: [{ provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 10, amountTwd: 350, snapshotDate: '2026-12-23' }] };
  const valHolo = CS.valuate([{ id: 'jp1', quantity: 1, condition: 'NM', finish: 'holo' }], prices, shopById);
  assert.equal(valHolo.byProvider.snkrdunk, undefined, '選了 holo 不得誤套鞋店一般版價');
  assert.equal(valHolo.byProvider.cardmarket.twd, 350);

  const valNormal = CS.valuate([{ id: 'jp1', quantity: 1, condition: 'NM', finish: 'normal' }], prices, shopById);
  assert.equal(valNormal.byProvider.snkrdunk.twd, 1000, '一般版照常用鞋店價');

  // index.html sortPrice
  const match = indexHtml.match(/const sortPrice=([^\n;]+);/);
  assert.ok(match, 'find sortPrice in index.html');
  const ctx = vm.createContext({ priceFor: () => null });
  const sortPrice = vm.runInContext(`(${match[1]})`, ctx);
  assert.equal(sortPrice({ game: 'pokemon', referencePrice: { amount: 50, currency: 'EUR', amountTwd: 1750 } }), 1750);
  assert.equal(sortPrice({ game: 'pokemon', referencePrice: { amount: 50, currency: 'EUR' } }), undefined, '缺 amountTwd 不得拿 EUR/USD 原幣混比 TWD');
});

// =========================================================================
// P2-2 & P2-3: others 13 週走勢用 row.collectedAt + server.mjs 不啟動 tcgapiPricing
// =========================================================================
test('P2-2: others 的 13 週走勢使用該印刷自己的 row.collectedAt', async () => {
  const ctx = loadUiHelpers({
    fetch: async () => ({
      ok: true,
      json: async () => ({
        data: {
          collectedAt: '2026-12-24',
          others: [{
            note: '1ed', item: 7, a: 40000, psa10: null, collectedAt: '2026-12-10',
            sold: { a: { last: 40000, date: '2026-12-09', n: 5, tier: 'high', est: 40000, low: 35000, high: 45000, m: 3, w: 30, week: [null, null, null, null, null, null, null, null, null, 30000, 35000, 38000, 40000] } }
          }]
        }
      })
    })
  });
  ctx.window.PriceTimeline = { snkrdunkItemUrl: id => id && `https://snkrdunk.com/apparels/${id}` };
  const slot = { hidden: true, isConnected: true, innerHTML: '' }, box = { querySelector: q => (q === '[data-snk-price]' ? slot : { href: '' }) };
  await ctx.fillSnkrdunkPrice(box, 'jp1', { game: 'pokemon', printings: [{ cardId: 'jp1', region: 'JP' }] }, 'JP', () => false);
  assert.match(slot.innerHTML, /<span>12\/10<\/span>/, 'others 走勢終點日期應是自己的 12/10 而非主卡的 12/24');
  assert.doesNotMatch(slot.innerHTML, /<span>12\/24<\/span>/);
});

test('P2-3: server.mjs 啟動不再呼叫 tcgapiPricing.start()', () => {
  assert.doesNotMatch(serverSource, /tcgapiPricing\.start\(/, '已停用的 tcgapi 不應在啟動時排程');
});

// =========================================================================
// P1-3: 搜尋結果附價依查詢地區取實體卡 ID（不盲拿作品層 canonicalId）
// =========================================================================
test('P1-3: searchReferenceCardId 依查詢地區回傳對應實體 printing.cardId，不跨地區錯掛', () => {
  const card = {
    id: 'pokemon-official-tw-sv4a-347',
    region: 'TW',
    printings: [
      { cardId: 'pokemon-official-tw-sv4a-347', region: 'TW' },
      { cardId: 'pokemon-official-ja-sv4a-347', region: 'JP' },
      { cardId: 'pokemon-pokemontcg-sv4pt5-232', region: 'US' }
    ]
  };
  assert.equal(searchReferenceCardId(card, 'JP'), 'pokemon-official-ja-sv4a-347');
  assert.equal(searchReferenceCardId(card, 'US'), 'pokemon-pokemontcg-sv4pt5-232');
  assert.equal(searchReferenceCardId(card, 'TW'), 'pokemon-official-tw-sv4a-347');
  assert.equal(searchReferenceCardId(card, 'KR'), null, '查無該地區印刷時不回傳別地區 ID');
  assert.equal(searchReferenceCardId(card, 'ALL'), 'pokemon-official-tw-sv4a-347');
});

// =========================================================================
// PR #271「其他版本」（ADR 0075）隔離驗證：絕不進主價格、走勢圖、卡牆、收藏總值或漲跌榜
// =========================================================================
test('ADR 0075 其他版本隔離：otherVersions 價格絕不進主價格、走勢圖、卡牆、收藏總值或漲跌榜', () => {
  const usCardWithOtherVersions = {
    id: 'pokemon-pokemontcg-sv1-189',
    game: 'pokemon',
    region: 'US',
    referencePrice: null,
    printings: [{
      id: 1,
      cardId: 'pokemon-pokemontcg-sv1-189',
      region: 'US',
      language: 'en',
      localCardNumber: '189',
      otherVersions: [
        { productId: 999001, kind: 'championship', note: 'Staff', image: true, usd: { Holofoil: 250.0 }, pricedOn: '2026-12-24' },
        { productId: 999002, kind: 'prize-pack', note: 'Cosmos Holo', image: true, usd: { Normal: 45.0 }, pricedOn: '2026-12-24' }
      ]
    }]
  };

  // 1) 主價格頭條：不可把 otherVersions 的 $250 / $45 塞進頭條
  const ctx = loadUiHelpers();
  assert.equal(ctx.headlineFromCardMarket(usCardWithOtherVersions, { records: [] }, 'US'), null, 'otherVersions 不可進頭條主價格');

  // 2) 卡牆價格標記：不可顯示 otherVersions 的價格
  assert.equal(ctx.cardReferenceMarkup(usCardWithOtherVersions, 'pokemon-pokemontcg-sv1-189'), '', 'otherVersions 不可進卡牆主價格');

  // 3) 走勢圖：buildPriceHistory 只讀 price_snapshots，不受 printing.otherVersions 影響
  const hist = workerBuildPriceHistory([], {
    card: usCardWithOtherVersions,
    requestedId: 'pokemon-pokemontcg-sv1-189',
    fx: { rates: { USD: 32, EUR: 35 } },
    now: Date.parse('2026-12-24T00:00:00Z')
  });
  assert.deepEqual(hist.series, [], 'otherVersions 不可進走勢圖');

  // 4) 收藏總值：valuate 不受 otherVersions 影響
  const CS = loadCollectionStore();
  const val = CS.valuate([{ id: 'pokemon-pokemontcg-sv1-189', quantity: 1, condition: 'NM', finish: '' }], { 'pokemon-pokemontcg-sv1-189': [] }, new Map());
  assert.equal(val.counted, 0, 'otherVersions 不可進收藏總值');

  // 5) 漲跌榜：buildPriceMovers 只處理 cardmarket 歐元快照，不受 otherVersions 影響
  const movers = buildPriceMovers([], { rates: { EUR: 35, USD: 32 } });
  assert.deepEqual(movers.data, { up: [], down: [] }, 'otherVersions 不可進漲跌榜');
  assert.equal(movers.meta.provider, 'cardmarket');

  // 6) 且 ui-enhancements.js 確實保留 PR #271 的 otherVersionsMarkup 顯示（只在美版下方獨立顯示）
  assert.match(uiSource, /function otherVersionsMarkup\(/, '保留 PR #271 其他版本獨立區塊');
  assert.match(uiSource, /\$\{otherVersionsMarkup\(selectedPrinting,name\(c\)\)\}/);
});

// =========================================================================
// P0-1 延伸：日版鞋店頭條下方的歐美走勢圖標題明確標示為不同市場
// =========================================================================
test('P0-1 延伸：日版鞋店頭條下方的歐美走勢圖標題與說明標明為歐美參考價、不同市場', () => {
  assert.match(uiSource, /trendTitle\.textContent=shopForHeadline\?t\('歐美參考價走勢'\):t\('價格走勢'\)/);
  assert.match(uiSource, /此走勢為歐美平台參考價，與上方日本鞋店成交價屬不同市場。/);
});

