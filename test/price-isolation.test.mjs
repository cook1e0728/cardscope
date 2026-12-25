import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { applyVersionReferencePrices, buildPriceMovers, buildVersionPrices, referencePriceFromRow, searchReferenceCardId } from '../providers/catalog-core.mjs';
import { buildReferencePrices } from '../providers/collection-valuation.mjs';
import { mergePrizeRows, prizeGameEntry } from '../providers/pack-prizes.mjs';
import { buildPriceHistory as workerBuildPriceHistory, createReadApi } from '../providers/read-api.mjs';
import { tStub, localPriceStub } from './helpers/t-stub.mjs';

const read = p => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
const [uiSource, timelineSource, homeRailsSource, collectionStoreSource, indexHtml, serverSource, readApiSource] = await Promise.all([
  read('ui-enhancements.js'),
  read('price-timeline.js'),
  read('home-rails.js'),
  read('collection-store.js'),
  read('index.html'),
  read('server.mjs'),
  read('providers/read-api.mjs')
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
    URLSearchParams,
    document: { getElementById: () => null },
    location: { search: '' },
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
    image: c => c?.imageUrl || '',
    cardGameId: c => (c?.game && typeof c.game === 'object' ? c.game.id : c?.game) || '',
    cardOpenId: c => c?.id || '',
    marketDate: d => String(d || '').slice(0, 10),
    MARKET_VARIANTS: { normal: '普通版', holo: '閃卡 Holo', reverse: '逆閃 Reverse', holofoil: '閃卡 Holo', unlimited: '無限版', '1st-edition': '初版' },
    tipMarkup: () => '',
    setCodeText: v => v || '',
    printingLanguage: p => p?.language || '',
    cardFilters: { sort: 'number-asc' }, // 正式站 cardFilters 不存 region，地區在 #browseRegion 或網址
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
    grab('function cardSnapshot(', 'function persistCollection('),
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
test('P0-2: 卡牆 cardReferenceMarkup 與收藏 cardSnapshot 讀 #browseRegion／網址，UNION ARENA 亞洲版與台版絕不套用日本鞋店價', async () => {
  // 真實正式站資料形狀：UNION ARENA 共用同一個 cardId，printings 依序為 JP/TW/ASIA，card.region 為 JP，cardFilters 無 region
  const uaCard = {
    id: 'union-arena-ex03bt-ims-2-001',
    game: 'union-arena',
    region: 'JP',
    printings: [
      { id: 927, cardId: 'union-arena-ex03bt-ims-2-001', region: 'JP', seriesId: 'union-arena-ex03bt', localCardNumber: 'EX03BT/IMS-2-001', rarity: 'C' },
      { id: 65072, cardId: 'union-arena-ex03bt-ims-2-001', region: 'TW', seriesId: 'union-arena-tw-ex03bt', localCardNumber: 'EX03BT/IMS-2-001', rarity: 'C' },
      { id: 69984, cardId: 'union-arena-ex03bt-ims-2-001', region: 'ASIA', seriesId: 'union-arena-asia-ex03bt', localCardNumber: 'EX03BT/IMS-2-001', rarity: 'C' }
    ]
  };
  const makeCtx = (browseValue, urlSearch = '') => loadUiHelpers({
    document: { getElementById: id => (id === 'browseRegion' && browseValue != null ? { value: browseValue } : null) },
    location: { search: urlSearch },
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { 'union-arena-ex03bt-ims-2-001': 3900 }, late: 0 } }) })
  });

  const ctxJp = makeCtx('JP', '?game=union-arena&region=JP');
  await ctxJp.window.ShopMain.load();
  assert.match(ctxJp.cardReferenceMarkup(uaCard, uaCard.id), /日本鞋店/, 'JP 顯示日本鞋店');

  for (const r of ['ASIA', 'TW']) {
    const ctxDom = makeCtx(r, `?game=union-arena&region=${r}`);
    await ctxDom.window.ShopMain.load();
    assert.equal(ctxDom.cardDisplayRegion(uaCard, uaCard.id), r);
    assert.equal(ctxDom.cardReferenceMarkup(uaCard, uaCard.id), '', `#browseRegion=${r} 不可顯示日本鞋店`);

    // 即使 DOM 下拉尚未掛載，也能從網址 ?region=... 取得正確地區
    const ctxUrl = makeCtx(null, `?game=union-arena&region=${r}`);
    await ctxUrl.window.ShopMain.load();
    assert.equal(ctxUrl.cardReferenceMarkup(uaCard, uaCard.id), '', `URL ?region=${r} 不可顯示日本鞋店`);

    // 從亞洲版／台版加入收藏時，cardSnapshot 寫入真實地區，進收藏總值 shopPrices 絕不套日版鞋店價
    const snap = ctxDom.cardSnapshot(uaCard, uaCard.id);
    assert.equal(snap.region, r, `從 ${r} 加入收藏應記錄 region=${r}`);
    assert.equal(snap.seriesId, `union-arena-${r.toLowerCase()}-ex03bt`);
    ctxDom.watchlistMeta[uaCard.id] = snap;
    assert.equal(ctxDom.shopPrices([{ id: uaCard.id, region: snap.region }]).has(uaCard.id), false, `${r} 收藏不可套用日本鞋店價`);
  }
});

test('P0-2: 本彈大獎 prizeCard 日版分頁與航海王台版分頁套用日本鞋店價，美版/亞洲版與其他遊戲台版絕不套用', () => {
  const ctx = vm.createContext({
    window: {
      ShopMain: { isMain: loadUiHelpers().window.ShopMain.isMain, text: id => (id === 'op-shared' ? 'NT$ 780' : '') },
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
  assert.match(render('TW'), /NT\$ 780<\/span><small class="prize-price-note" title="台灣成交價可能不同">日本行情</, '航海王台版是同一張日文卡');
  for (const r of ['US', 'ASIA']) {
    assert.doesNotMatch(render(r), /日本成交價|日本行情|NT\$ 780/, `${r} 分頁絕不可套用日本鞋店價`);
  }
});

test('P0-2: 收藏總值 shopPrices 只收日版與航海王、七龍珠台版，美版、亞洲版與寶可夢台版不套用', async () => {
  const ctx = loadUiHelpers({
    watchlistMeta: {
      'op-us': { game: 'onepiece', region: 'US' },
      'op-tw': { game: 'onepiece', region: 'TW' },
      'op-asia': { game: 'onepiece', region: 'ASIA' },
      'op-jp': { game: 'onepiece', region: 'JP' },
      'db-tw': { game: 'dragonball-fw', region: 'TW' },
      'pk-tw': { game: 'pokemon', region: 'TW' }
    },
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { 'op-us': 5000, 'op-tw': 5000, 'op-asia': 5000, 'op-jp': 5000, 'db-tw': 5000, 'pk-tw': 5000 }, late: 0 } }) })
  });
  await ctx.window.ShopMain.load();
  const map = ctx.shopPrices([
    { id: 'op-us', region: 'US' },
    { id: 'op-tw', region: 'TW' },
    { id: 'op-asia', region: 'ASIA' },
    { id: 'op-jp', region: 'JP' },
    { id: 'db-tw', region: 'TW' },
    { id: 'pk-tw', region: 'TW' }
  ]);
  assert.equal(map.has('op-jp'), true);
  assert.equal(map.has('op-us'), false);
  assert.equal(map.has('op-tw'), true, '航海王台版就是日文卡');
  assert.equal(map.has('db-tw'), true, '七龍珠台版就是日文卡');
  assert.equal(map.has('pk-tw'), false, '寶可夢台版是繁中卡');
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
test('P0-6 & 決定 3: 遊戲王真實資料形狀（46986414 選 CT13-EN003 比 localCardNumber 顯示 US$6.97）；未選留空且排除 cross-version-lowest', () => {
  const ctx = loadUiHelpers();
  // 真實正式站 /api/cards/yugioh-ygoprodeck-46986414 與 /market 資料形狀
  const ygoCard = {
    id: 'yugioh-ygoprodeck-46986414',
    game: 'yugioh',
    region: 'US',
    printings: [
      { id: 18963, cardId: 'yugioh-ygoprodeck-46986414', region: 'US', localSetCode: '2016 Mega-Tins', localCardNumber: 'CT13-EN003', rarity: 'Ultra Rare' },
      { id: 18964, cardId: 'yugioh-ygoprodeck-46986414', region: 'US', localSetCode: 'Legend of Blue Eyes White Dragon', localCardNumber: 'LOB-005', rarity: 'Ultra Rare' },
      { id: 18965, cardId: 'yugioh-ygoprodeck-46986414', region: 'JP', localSetCode: 'Vol.1', localCardNumber: 'VOL1-JP001', rarity: 'Ultra Rare' }
    ]
  };
  const ygoMarket = {
    records: [
      { provider: 'ygoprodeck', market: 'YGOPRODeck', cardId: 'yugioh-ygoprodeck-46986414', cardNumber: 'CT13-EN003', setCode: 'CT13-EN003', rarity: 'Ultra Rare', priceType: 'market', amount: 6.97, currency: 'USD', priceTwd: 231, region: 'US', scope: 'printing-set-price', observedAt: '2026-12-24T09:22:57.916Z' },
      { provider: 'ygoprodeck', market: 'YGOPRODeck', cardId: 'yugioh-ygoprodeck-46986414', cardNumber: 'LOB-005', setCode: 'LOB-005', rarity: 'Ultra Rare', priceType: 'market', amount: 150.0, currency: 'USD', priceTwd: 4970, region: 'US', scope: 'printing-set-price', observedAt: '2026-12-24T09:22:57.916Z' }
    ]
  };
  assert.equal(ctx.headlineFromCardMarket(ygoCard, ygoMarket, 'JP'), null, '遊戲王開日版未選版本不可抓美版印刷價');
  assert.equal(ctx.headlineFromCardMarket(ygoCard, ygoMarket, 'US'), null, '遊戲王多美版印刷未選定單一版本時主價格留空');
  const picked = ctx.headlineFromCardMarket(ygoCard, ygoMarket, 'US', { selectedPrinting: ygoCard.printings[0], explicitPrinting: true });
  assert.equal(picked?.twdNum, 231, '選定 CT13-EN003 顯示對應台幣價');
  assert.equal(picked?.orig, 'US$6.97', '選定 CT13-EN003 顯示原幣 US$6.97');
  const html = ctx.detailHeadlineMarkup({ primary: picked, viewingRegion: 'US', viewingRegionName: '美版' });
  assert.match(html, /US\$6\.97/, '頭條畫面須顯示 US$6.97');
  assert.match(html, /NT\$ 231/);

  // 永遠排除 cross-version-lowest
  const crossOnly = { records: [{ priceType: 'market', market: 'TCGplayer', cardId: 'yugioh-ygoprodeck-46986414', scope: 'cross-version-lowest', amount: 0.5, currency: 'USD', priceTwd: 16 }] };
  assert.equal(ctx.headlineFromCardMarket(ygoCard, crossOnly, 'US', { selectedPrinting: ygoCard.printings[0], explicitPrinting: true }), null);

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
// P1-5: 保留 ADR 0071 holo 套用鞋店價（只排除 reverse 等其他版本），保留 index.html sortPrice 缺匯率修正
// =========================================================================
test('P1-5: collection-store valuate 依 ADR 0071 保留 holo 用鞋店價、排除 reverse；index.html sortPrice 缺 amountTwd 不混原幣', () => {
  const CS = loadCollectionStore();
  const shopById = new Map([['pokemon-tcgdex-ja-m2a-240', { variant: '', currency: 'JPY', amount: 31170, amountTwd: 6234 }]]);
  const prices = { 'pokemon-tcgdex-ja-m2a-240': [
    { provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 258, amountTwd: 9041, snapshotDate: '2026-12-23' },
    { provider: 'cardmarket', variant: 'reverse', currency: 'EUR', amount: 120, amountTwd: 4200, snapshotDate: '2026-12-23' }
  ] };
  const valHolo = CS.valuate([{ id: 'pokemon-tcgdex-ja-m2a-240', quantity: 1, condition: 'NM', finish: 'holo' }], prices, shopById);
  assert.equal(valHolo.byProvider.snkrdunk.twd, 6234, 'ADR 0071：選閃卡仍套用鞋店價');
  assert.equal(valHolo.byProvider.cardmarket, undefined);

  const valReverse = CS.valuate([{ id: 'pokemon-tcgdex-ja-m2a-240', quantity: 1, condition: 'NM', finish: 'reverse' }], prices, shopById);
  assert.equal(valReverse.byProvider.snkrdunk, undefined, '選反閃不套用鞋店一般版價');
  assert.equal(valReverse.byProvider.cardmarket.twd, 4200);

  const valNormal = CS.valuate([{ id: 'pokemon-tcgdex-ja-m2a-240', quantity: 1, condition: 'NM', finish: 'normal' }], prices, shopById);
  assert.equal(valNormal.byProvider.snkrdunk.twd, 6234, '一般版照常用鞋店價');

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

// =========================================================================
// PR #275 審查回歸防護：必修 2（前置 migration）、必修 4（搜尋點日版開日版）、
// 走勢邊緣快取換鍵、共用商品查詢失敗 fail-closed、home-rails 涵蓋 pokemon-tcgdex-ja-*
// =========================================================================
test('審查必修 2：PR #275 前置 migration 排除 tcgapi-* 並重整 price_reference_mat，且不加任何擋寫入／還原的約束', async () => {
  const mig = await read('supabase/migrations/20261224150000_price_reference_exclude_tcgapi.sql');
  assert.match(mig, /set lock_timeout = '3s'/);
  assert.match(mig, /create or replace function public\.price_reference_best/);
  assert.match(mig, /create or replace function public\.price_reference_prior/);
  assert.equal([...mig.matchAll(/variant not like 'tcgapi-%'/g)].length >= 3, true);
  assert.match(mig, /when '' then 13\s+else 12/);
  assert.match(mig, /refresh materialized view public\.price_reference_mat/);
  assert.doesNotMatch(mig, /add constraint/i, 'PR #275 前置 migration 不可加任何 CHECK 約束，避免擋寫入或還原');
});

test('審查必修 4：台版頁面搜尋點日版超級耿鬼ex 必開日版；UNION ARENA 亞洲版共用 ID 必開亞洲版', async () => {
  const m = uiSource.match(/const selectedPrinting=([^;\n]+);/);
  assert.ok(m, 'extract selectedPrinting expression');
  const pick = new Function('options', 'ps', 'reqRegion', 'id', 'c', 'ref', `const wantedPrinting = null; return ${m[1]};`);

  // 真實搜尋結果形狀：超級耿鬼ex（JP / TW / US 各有獨立 cardId）
  const gengarPs = [
    { id: 836935, cardId: 'pokemon-tcgdex-ja-m2a-240', region: 'JP', language: 'ja-JP', localSetCode: 'M2a', localCardNumber: '240' },
    { id: 872759, cardId: 'pokemon-official-tw-m2a-240', region: 'TW', language: 'zh-TW', localSetCode: 'M2a', localCardNumber: '240' },
    { id: 53303, cardId: 'pokemon-pokemontcg-me2pt5-284', region: 'US', language: 'en-US', localSetCode: 'me2pt5', localCardNumber: '284' }
  ];
  const openedGengar = pick({ region: 'TW' }, gengarPs, 'TW', 'pokemon-tcgdex-ja-m2a-240', { id: 'pokemon-official-tw-m2a-240', region: 'JP', language: 'ja-JP' }, gengarPs[0]);
  assert.equal(openedGengar.region, 'JP', '點日版 cardId 即使來自台版頁面也必須打開日版');
  assert.equal(openedGengar.cardId, 'pokemon-tcgdex-ja-m2a-240');

  // 同時驗證台版頁搜尋出這張獨立 ID 的日版卡時，卡牆 cardDisplayRegion 也正確判定為 JP（和點開後一致）
  const ctxTw = loadUiHelpers({
    document: { getElementById: id => (id === 'browseRegion' ? { value: 'TW' } : null) },
    location: { search: '?game=pokemon&region=TW' }
  });
  assert.equal(ctxTw.cardDisplayRegion({ id: 'pokemon-official-tw-m2a-240', game: 'pokemon', region: 'JP', printings: gengarPs }, 'pokemon-tcgdex-ja-m2a-240'), 'JP');

  // 真實 UNION ARENA 共用 ID：從亞洲版點開必開亞洲版
  const uaPs = [
    { id: 927, cardId: 'union-arena-ex03bt-ims-2-001', region: 'JP', language: 'ja-JP' },
    { id: 65072, cardId: 'union-arena-ex03bt-ims-2-001', region: 'TW', language: 'zh-Hant-TW' },
    { id: 69984, cardId: 'union-arena-ex03bt-ims-2-001', region: 'ASIA', language: 'en' }
  ];
  const openedUa = pick({ region: 'ASIA' }, uaPs, 'ASIA', 'union-arena-ex03bt-ims-2-001', { id: 'union-arena-ex03bt-ims-2-001', region: 'JP', language: 'ja-JP' }, uaPs[0]);
  assert.equal(openedUa.region, 'ASIA', '共用 ID 依來源地區打開亞洲版');
});

test('審查建議：走勢邊緣快取換用 price-history-v2；查共用商品失敗時 fail-closed 排除 Cardmarket 且不寫邊緣快取', async () => {
  assert.match(readApiSource, /canonicalEdgeKeyRequest\('price-history-v2'/);

  // 純函式 fail-closed
  const fx = { rates: { EUR: 35, USD: 32 } };
  const now = Date.parse('2026-12-24T00:00:00Z');
  const rows = [
    { card_id: 'xyp-xy101', provider: 'cardmarket', variant: 'normal', currency: 'EUR', snapshot_date: '2026-12-23', amount: 5550 },
    { card_id: 'xyp-xy101', provider: 'tcgplayer', variant: 'normal', currency: 'USD', snapshot_date: '2026-12-23', amount: 48 }
  ];
  const histFail = workerBuildPriceHistory(rows, { card: { id: 'xyp-xy101', region: 'US', printings: [] }, requestedId: 'xyp-xy101', fx, now, sharedIds: [], sharedLookupFailed: true });
  assert.deepEqual(histFail.series.map(s => s.provider), ['tcgplayer'], '查共用商品失敗時不得顯示 Cardmarket 走勢');

  const refFail = buildReferencePrices(rows, ['xyp-xy101'], { fx, amountToTwd: (a, c) => Math.round(a * fx.rates[c]), now, sharedIds: [], sharedLookupFailed: true });
  assert.deepEqual(refFail.cards[0].prices.map(p => p.provider), ['tcgplayer'], '查共用商品失敗時參考價也不得顯示 Cardmarket');

  // 端對端 read-api：/rpc/price_products_shared 回 500 時不回 Cardmarket 走勢且不寫入 Edge Cache
  const edgeStore = new Map();
  const edgeCache = {
    async match(req) { return edgeStore.get(req.url)?.clone() || undefined; },
    async put(req, res) { edgeStore.set(req.url, res.clone()); }
  };
  const fetchFn = async input => {
    const url = String(input?.url || input);
    if (url.includes('/rpc/get_card_detail')) {
      return new Response(JSON.stringify({ cards: [{ id: 'xyp-xy101', game: 'pokemon', region: 'US', printings: [{ id: 1, cardId: 'xyp-xy101', region: 'US' }] }], series: [], games: [{ id: 'pokemon', nameZh: '寶可夢' }] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/price_snapshots')) {
      return new Response(JSON.stringify(rows), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/rpc/price_products_shared')) {
      return new Response('upstream timeout', { status: 500 });
    }
    if (url.includes('/exchange_rates')) {
      return new Response(JSON.stringify([{ currency: 'EUR', rate_to_twd: 35 }, { currency: 'USD', rate_to_twd: 32 }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.includes('/storage/v1/object/')) return new Response('{}', { status: 404 });
    return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const api = createReadApi({ env: { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_KEY: 'svc' }, fetchFn, edgeCache, now: () => now });
  const ctx = { waitUntil: p => p };
  const res = await api.handle('card-price-history', new Request('https://cardseektcg.com/api/cards/xyp-xy101/price-history'), new URL('https://cardseektcg.com/api/cards/xyp-xy101/price-history'), ctx, { SUPABASE_URL: 'https://fake.supabase.co', SUPABASE_SERVICE_KEY: 'svc' });
  const body = await res.json();
  assert.deepEqual(body.series.map(s => s.provider), ['tcgplayer'], 'Worker API 查共用商品失敗時排除 Cardmarket 走勢');
  assert.equal(body.meta.sharedLookupFailed, true);
  assert.equal(edgeStore.size, 0, '共用商品查詢失敗的降級走勢不可寫入邊緣快取');
});

test('審查建議：home-rails 精選頁日版判斷涵蓋 pokemon-tcgdex-ja-*，排除台版卡', () => {
  const ctx = vm.createContext({
    window: {
      ShopMain: { isMain: loadUiHelpers().window.ShopMain.isMain, text: id => (id.includes('m2a-240') ? 'NT$ 6,234' : '') },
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
    pinned: [
      { cardId: 'pokemon-tcgdex-ja-m2a-240', name: 'メガゲンガーex', cardNumber: '240', rarity: 'SAR', game: 'pokemon' },
      { cardId: 'pokemon-official-tw-m2a-240', name: '超級耿鬼ex', cardNumber: '240', rarity: 'SAR', game: 'pokemon' }
    ],
    games: []
  };
  const html = ctx.window.homeRails.trendingPanel(prizes, {}, 'all');
  const parts = html.split('</article>');
  assert.match(parts[0], /NT\$ 6,234/, '精選頁 pokemon-tcgdex-ja-* 應顯示日本鞋店價');
  assert.doesNotMatch(parts[1], /NT\$ 6,234/, '精選頁 pokemon-official-tw-* 不可顯示日本鞋店價');
});


// =========================================================================
// 航海王、七龍珠台版以日本行情為主價格（站長 2026-12-24）
// =========================================================================
test('卡牆：航海王、七龍珠台版標「日本行情」，美版、亞洲版與寶可夢台版不套用', async () => {
  const shared = game => ({ id: 'x-1', game, region: 'TW', printings: ['TW', 'US', 'ASIA'].map((region, id) => ({ id, cardId: 'x-1', region })) });
  const wall = async (game, region) => {
    const ctx = loadUiHelpers({
      document: { getElementById: id => (id === 'browseRegion' ? { value: region } : null) },
      fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { 'x-1': 5000 }, late: 0 } }) })
    });
    await ctx.window.ShopMain.load();
    return ctx.cardReferenceMarkup(shared(game), 'x-1');
  };
  for (const game of ['onepiece', 'dragonball-fw']) {
    const tw = await wall(game, 'TW');
    assert.match(tw, /cr-amount">NT\$ 1,000<\/span><small class="cr-src" title="[^"]*台灣成交價可能不同"[^>]*>日本行情</, game);
    assert.doesNotMatch(tw, /日本鞋店|不是台灣行情/, game);
    for (const region of ['US', 'ASIA']) assert.equal(await wall(game, region), '', `${game} ${region}`);
  }
  assert.equal(await wall('pokemon', 'TW'), '', '寶可夢台版維持不套用');
});

test('日本行情的標籤與說明五種語言都有', async () => {
  const keys = ['日本行情', '台灣成交價可能不同', 'SNKRDUNK 日本成交價，A 品單卡；台灣成交價可能不同', '鞋店是日本行情，台灣成交價可能不同。'];
  for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko']) {
    const dict = JSON.parse(await read(`locales/${lang}.json`));
    for (const key of keys) assert.ok(dict[key], `${lang}: ${key}`);
    if (['en', 'ko'].includes(lang)) for (const key of keys) assert.doesNotMatch(dict[key], /[\u4e00-\u9fff]/, `${lang} 沒翻譯：${key}`);
  }
});

test('寶可夢台版頁：對應日版卡暫不估價時，日版對照行寫暫不估價，不換成歐美價', () => {
  const card = { id: 'tw-1', game: 'pokemon', region: 'TW', printings: [{ cardId: 'jp-1', region: 'JP', referencePrice: { amount: 10, currency: 'EUR', source: 'cardmarket', amountTwd: 351 } }, { cardId: 'tw-1', region: 'TW' }] };
  const lineFor = blocked => {
    const ctx = loadUiHelpers();
    vm.runInContext(`shopNoEstimate=new Set(${JSON.stringify(blocked)})`, ctx);
    return ctx.detailHeadlineMarkup({ viewingRegion: 'TW', viewingRegionName: '台版', jpReference: ctx.jpReferenceForTw(card, { records: [] }, null) });
  };
  assert.match(lineFor(['jp-1']), /dhp-jp-ref">日版：暫不估價</);
  assert.doesNotMatch(lineFor(['jp-1']), /351|Cardmarket/);
  assert.match(lineFor([]), /351/);
  assert.match(uiSource, /jpCheck\?loadShopMain\(\):null/, '畫日版對照行之前要先讀到總表');
});
