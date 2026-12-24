import test from 'node:test';
import assert from 'node:assert/strict';
import {
  YAHOO_SEARCH_URL,
  RAKUTEN_SEARCH_URL,
  SHOP_TTL_MS,
  SHOP_DAILY_LIMIT,
  SHOP_RATE_INTERVAL_MS,
  SHOP_MAX_PER_SHOP,
  SHOP_CACHE_MAX,
  shopQuery,
  createShopListings
} from '../providers/shop-listings.mjs';

const clock = (iso = '2026-11-17T00:00:00Z') => {
  let t = Date.parse(iso);
  const now = () => t;
  now.add = ms => { t += ms; };
  return now;
};

const yahooHit = (over = {}) => ({
  name: 'ピカチュウ 025/165 ポケモンカード151',
  price: 480,
  shipping: { code: 2 },
  seller: { name: 'トレカショップ' },
  url: 'https://store.shopping.yahoo.co.jp/shop/pika-025.html',
  image: { medium: 'https://item-shopping.c.yimg.jp/i/n/shop_pika025' },
  ...over
});

const rakutenItem = (over = {}) => ({
  itemName: 'ピカチュウ 025/165 C',
  itemPrice: 420,
  postageFlag: 1,
  shopName: '楽天市場カード店',
  itemUrl: 'https://item.rakuten.co.jp/cardshop/pika025/',
  affiliateUrl: 'https://hb.afl.rakuten.co.jp/ichiba/abc/pika025/',
  mediumImageUrls: ['https://thumbnail.image.rakuten.co.jp/@0_mall/cardshop/pika025.jpg'],
  ...over
});

const okJson = body => ({ ok: true, status: 200, json: async () => body });

function makeClient(overrides = {}, { yahooHits = [yahooHit()], rakutenItems = [rakutenItem()] } = {}) {
  const calls = [];
  const sleeps = [];
  const now = overrides.now || clock();
  const sleep = overrides.sleep || (async ms => { sleeps.push(ms); now.add(ms); });
  const fetchFn = overrides.fetchFn || (async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, opts, at: now() });
    if (u.startsWith(YAHOO_SEARCH_URL)) return okJson({ hits: yahooHits });
    if (u.startsWith(RAKUTEN_SEARCH_URL)) return okJson({ Items: rakutenItems });
    throw new Error(`Unexpected URL: ${u}`);
  });
  const lookup = createShopListings({
    yahooAppId: 'y-app',
    rakutenAppId: 'r-app',
    fetchFn,
    now,
    sleep,
    ...overrides
  });
  return { lookup, calls, sleeps, now };
}

test('exports expected constants', () => {
  assert.equal(YAHOO_SEARCH_URL, 'https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch');
  assert.equal(RAKUTEN_SEARCH_URL, 'https://app.rakuten.co.jp/services/api/IchibaItem/Search/20220601');
  assert.equal(SHOP_TTL_MS, 6 * 60 * 60 * 1000);
  assert.equal(SHOP_DAILY_LIMIT, 2000);
  assert.equal(SHOP_RATE_INTERVAL_MS, 1100);
  assert.equal(SHOP_MAX_PER_SHOP, 5);
  assert.equal(SHOP_CACHE_MAX, 500);
});

test('shopQuery validates all 7 supported games and builds queryText (ADR 0060 / ADR 0064)', () => {
  const p = shopQuery({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.deepEqual(p, {
    key: 'pokemon:ピカチュウ:025/165',
    game: 'pokemon',
    name: 'ピカチュウ',
    number: '025/165',
    queryText: 'ピカチュウ 025/165 ポケモンカード'
  });

  assert.equal(
    shopQuery({ game: 'pokemon', name: 'ピカチュウ', number: 'SV-P 123' }).queryText,
    'ピカチュウ SV-P 123 ポケモンカード'
  );
  assert.equal(
    shopQuery({ game: 'pokemon', name: 'ミュウ', number: 'R/RGB' }).queryText,
    'ミュウ R/RGB ポケモンカード'
  );
  assert.equal(
    shopQuery({ game: 'pokemon', name: 'ピカチュウ', number: '123' }).queryText,
    'ピカチュウ 123 ポケモンカード'
  );

  const opWithName = shopQuery({ game: 'onepiece', name: 'モンキー・D・ルフィ', number: 'OP05-060' });
  assert.equal(opWithName.queryText, 'モンキー・D・ルフィ OP05-060 ワンピースカード');

  const opNoName = shopQuery({ game: 'onepiece', name: '', number: 'ST01-001' });
  assert.equal(opNoName.queryText, 'ST01-001 ワンピースカード');
  assert.equal(shopQuery({ game: 'onepiece', number: 'P-001' }).queryText, 'P-001 ワンピースカード');

  // ADR 0064: remaining 5 Japanese IPs
  assert.equal(shopQuery({ game: 'yugioh', name: '青眼の白龍', number: 'LOB-JP001' }).queryText, '青眼の白龍 LOB-JP001 遊戯王');
  assert.equal(shopQuery({ game: 'weiss-schwarz', name: 'フリーレン', number: 'SFN/S108-001' }).queryText, 'フリーレン SFN/S108-001 ヴァイスシュヴァルツ');
  assert.equal(shopQuery({ game: 'haikyuu', name: '', number: 'HV-P02-005' }).queryText, 'HV-P02-005 ハイキュー バボカ');
  assert.equal(shopQuery({ game: 'dragonball-fw', name: '', number: 'FB01-001' }).queryText, 'FB01-001 ドラゴンボール フュージョンワールド');
  assert.equal(shopQuery({ game: 'union-arena', name: '紅月 カレン', number: 'UA01BT/CGH-1-004' }).queryText, '紅月 カレン UA01BT/CGH-1-004 ユニオンアリーナ');

  for (const bad of [
    null,
    {},
    { game: 'digimon', name: 'Agumon', number: 'BT1-010' },
    { game: 'yugioh', name: '青眼', number: '123' },
    { game: 'pokemon', name: '', number: '025/165' },
    { game: 'pokemon', name: '   ', number: '025/165' },
    { game: 'pokemon', name: 'Pikachu<script>', number: '25' },
    { game: 'pokemon', name: 'あ'.repeat(41), number: '25' },
    { game: 'pokemon', name: 'ピカチュウ', number: 'OP05-060' },
    { game: 'pokemon', name: 'ピカチュウ', number: '1;2' },
    { game: 'pokemon', name: 'ピカチュウ', number: 'R' },
    { game: 'onepiece', name: 'ルフィ', number: '123' },
    { game: 'onepiece', name: 'ルフィ', number: '025/165' },
    { game: 'onepiece', name: 'bad<tag>', number: 'OP05-060' },
    { game: 'union-arena', name: 'bad<tag>', number: 'UA01BT/CGH-1-004' }
  ]) {
    assert.equal(shopQuery(bad), null);
  }
});

test('matches pokemon fraction/promo numbers and onepiece fullwidth ー while blocking partial matches', async () => {
  const { lookup: pLookup } = makeClient({}, {
    yahooHits: [
      yahooHit({ name: 'ピカチュウ 25/165 ミラー', price: 300 }),
      yahooHit({ name: 'ピカチュウ 025/193 違う弾', price: 200 }),
      yahooHit({ name: 'ピカチュウ 25th アニバーサリー', price: 100 })
    ],
    rakutenItems: []
  });
  const pRes = await pLookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.deepEqual(pRes.shops.yahoo.map(i => i.title), ['ピカチュウ 25/165 ミラー']);

  const { lookup: promoLookup } = makeClient({}, {
    yahooHits: [
      yahooHit({ name: 'ピカチュウ SV-P 123 プロモ', price: 500 }),
      yahooHit({ name: 'ピカチュウ 123/SV-P プロモ', price: 550 }),
      yahooHit({ name: 'ピカチュウ SV-P 1234', price: 100 }),
      yahooHit({ name: 'ピカチュウ SV-P 23', price: 120 }),
      yahooHit({ name: 'ピカチュウ 123/165', price: 130 })
    ],
    rakutenItems: []
  });
  const promoRes = await promoLookup({ game: 'pokemon', name: 'ピカチュウ', number: 'SV-P 123' });
  assert.deepEqual(promoRes.shops.yahoo.map(i => i.title), ['ピカチュウ SV-P 123 プロモ', 'ピカチュウ 123/SV-P プロモ']);

  const { lookup: opLookup } = makeClient({}, {
    yahooHits: [
      yahooHit({ name: 'ルフィ OP05-060 L', price: 500 }),
      yahooHit({ name: 'ルフィ op05 060 パラレル', price: 600 }),
      yahooHit({ name: 'ルフィ OP05ー060 リーダー', price: 700 }),
      yahooHit({ name: 'ルフィ OP05－060', price: 750 }),
      yahooHit({ name: 'ルフィ OP05-0601 誤爆', price: 100 }),
      yahooHit({ name: 'ルフィ XOP05-060 誤爆', price: 110 })
    ],
    rakutenItems: []
  });
  const opRes = await opLookup({ game: 'onepiece', name: '', number: 'OP05-060' });
  assert.deepEqual(opRes.shops.yahoo.map(i => i.title), [
    'ルフィ OP05-060 L',
    'ルフィ op05 060 パラレル',
    'ルフィ OP05ー060 リーダー',
    'ルフィ OP05－060'
  ]);

  const { lookup: uaLookup } = makeClient({}, {
    yahooHits: [
      yahooHit({ name: 'ユニオンアリーナ UA01BT/CGH-1-004 紅月カレン SR', price: 800 }),
      yahooHit({ name: 'ユニオンアリーナ UA01BT/CGH-1-0041 誤爆', price: 100 })
    ],
    rakutenItems: []
  });
  const uaRes = await uaLookup({ game: 'union-arena', name: '紅月 カレン', number: 'UA01BT/CGH-1-004' });
  assert.deepEqual(uaRes.shops.yahoo.map(i => i.title), ['ユニオンアリーナ UA01BT/CGH-1-004 紅月カレン SR']);
});

test('excludes graded cards and exclusion keywords without blocking embedded ASCII words like SANDBOX', async () => {
  const titles = [
    'ピカチュウ 025/165 シングル',
    'PSA 10 ピカチュウ 025/165',
    'ピカチュウ 025/165 BGS 9.5',
    'ARS10 ピカチュウ 025/165',
    'ピカチュウ 025/165 オリパ',
    'ピカチュウ 025/165 まとめ売り',
    'ピカチュウ 025/165 セット',
    'ピカチュウ 025/165 1BOX',
    'ピカチュウ 025/165 box',
    'ピカチュウ 025/165 ボックス',
    'ピカチュウ 025/165 パック',
    'ピカチュウ 025/165 スリーブ',
    'ピカチュウ 025/165 デッキ',
    'ピカチュウ 025/165 未開封',
    'ピカチュウ 025/165 SANDBOX限定'
  ];
  const { lookup } = makeClient({}, {
    yahooHits: titles.map((name, i) => yahooHit({ name, price: 100 + i })),
    rakutenItems: []
  });
  const res = await lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.deepEqual(res.shops.yahoo.map(i => i.title), [
    'ピカチュウ 025/165 シングル',
    'ピカチュウ 025/165 SANDBOX限定'
  ]);
});

test('sorts each shop ascending, caps at 5 per shop, computes lowest, and formats items', async () => {
  const yahooHits = [900, 300, 700, 200, 600, 400, 500].map((price, idx) =>
    yahooHit({ name: `ピカチュウ 025/165 Y${idx}`, price, shipping: { code: idx % 2 === 0 ? 2 : 1 } })
  );
  const rakutenItems = [850, 150, 650, 250, 550, 350].map((itemPrice, idx) => ({
    Item: rakutenItem({
      itemName: `ピカチュウ 025/165 R${idx}`,
      itemPrice,
      postageFlag: idx % 2,
      mediumImageUrls: [{ imageUrl: `https://thumbnail.image.rakuten.co.jp/r${idx}.jpg` }]
    })
  }));
  const { lookup } = makeClient({}, { yahooHits, rakutenItems });
  const res = await lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });

  assert.equal(res.status, 'ok');
  assert.equal(res.affiliate, false);
  assert.deepEqual(res.shops.yahoo.map(i => i.price.value), [200, 300, 400, 500, 600]);
  assert.deepEqual(res.shops.rakuten.map(i => i.price.value), [150, 250, 350, 550, 650]);
  assert.equal(res.lowest.shop, 'rakuten');
  assert.equal(res.lowest.price.value, 150);
  assert.deepEqual(res.shops.yahoo[0], {
    shop: 'yahoo',
    title: 'ピカチュウ 025/165 Y3',
    price: { value: 200, currency: 'JPY' },
    postage: 'extra',
    store: 'トレカショップ',
    url: 'https://store.shopping.yahoo.co.jp/shop/pika-025.html',
    image: 'https://item-shopping.c.yimg.jp/i/n/shop_pika025'
  });
  assert.deepEqual(res.shops.rakuten[0], {
    shop: 'rakuten',
    title: 'ピカチュウ 025/165 R1',
    price: { value: 150, currency: 'JPY' },
    postage: 'extra',
    store: '楽天市場カード店',
    url: 'https://item.rakuten.co.jp/cardshop/pika025/',
    image: 'https://thumbnail.image.rakuten.co.jp/r1.jpg'
  });
});

test('enforces strict URL and image whitelists including evil.test, http, port, userinfo, and subdomain spoofing', async () => {
  const { lookup } = makeClient({}, {
    yahooHits: [
      yahooHit({ url: 'https://sub.store.shopping.yahoo.co.jp/ok', image: { medium: 'https://shopping.c.yimg.jp/ok.jpg' }, price: 500 }),
      yahooHit({ url: 'https://store.shopping.yahoo.co.jp/bad-img-sub', image: { medium: 'https://sub.item-shopping.c.yimg.jp/spoof.jpg' }, price: 600 }),
      yahooHit({ url: 'https://store.shopping.yahoo.co.jp/bad-img-http', image: { medium: 'http://item-shopping.c.yimg.jp/http.jpg' }, price: 700 }),
      yahooHit({ url: 'https://evil.test/pika', price: 100 }),
      yahooHit({ url: 'http://store.shopping.yahoo.co.jp/http', price: 100 }),
      yahooHit({ url: 'https://store.shopping.yahoo.co.jp.evil.test/spoof', price: 100 }),
      yahooHit({ url: 'https://user:pw@store.shopping.yahoo.co.jp/auth', price: 100 }),
      yahooHit({ url: 'https://store.shopping.yahoo.co.jp:8443/port', price: 100 })
    ],
    rakutenItems: [
      rakutenItem({ itemUrl: 'https://item.rakuten.co.jp/ok/', mediumImageUrls: ['https://evil.test/img.jpg'], price: 400 }),
      rakutenItem({ itemUrl: 'https://evil.test/rakuten', itemPrice: 50 }),
      rakutenItem({ itemUrl: 'https://item.rakuten.co.jp.evil.test/spoof', itemPrice: 50 }),
      rakutenItem({ itemUrl: 'http://item.rakuten.co.jp/http', itemPrice: 50 })
    ]
  });

  const res = await lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(res.shops.yahoo.length, 3);
  assert.equal(res.shops.yahoo[0].image, 'https://shopping.c.yimg.jp/ok.jpg');
  assert.equal(res.shops.yahoo[1].image, null);
  assert.equal(res.shops.yahoo[2].image, null);
  assert.equal(res.shops.rakuten.length, 1);
  assert.equal(res.shops.rakuten[0].image, null);
});

test('sends affiliate params and uses Rakuten affiliateUrl only when affiliate IDs are present', async () => {
  const plain = makeClient();
  const plainRes = await plain.lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(plainRes.affiliate, false);
  const plainYUrl = new URL(plain.calls.find(c => c.url.startsWith(YAHOO_SEARCH_URL)).url);
  const plainRUrl = new URL(plain.calls.find(c => c.url.startsWith(RAKUTEN_SEARCH_URL)).url);
  assert.equal(plainYUrl.searchParams.has('affiliate_type'), false);
  assert.equal(plainYUrl.searchParams.has('affiliate_id'), false);
  assert.equal(plainRUrl.searchParams.has('affiliateId'), false);
  assert.equal(plainRes.shops.rakuten[0].url, 'https://item.rakuten.co.jp/cardshop/pika025/');

  const aff = makeClient({ yahooAffiliateId: 'vc-123', rakutenAffiliateId: 'rak-456' });
  const affRes = await aff.lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(affRes.affiliate, true);
  const affYUrl = new URL(aff.calls.find(c => c.url.startsWith(YAHOO_SEARCH_URL)).url);
  const affRUrl = new URL(aff.calls.find(c => c.url.startsWith(RAKUTEN_SEARCH_URL)).url);
  assert.equal(affYUrl.searchParams.get('affiliate_type'), 'vc');
  assert.equal(affYUrl.searchParams.get('affiliate_id'), 'vc-123');
  assert.equal(affRUrl.searchParams.get('affiliateId'), 'rak-456');
  assert.equal(affRes.shops.rakuten[0].url, 'https://hb.afl.rakuten.co.jp/ichiba/abc/pika025/');
});

test('handles not-configured, unsupported, single-shop failure, and all-shop failure', async () => {
  const calls = [];
  const unconfigured = createShopListings({ fetchFn: async url => { calls.push(url); } });
  const nc = await unconfigured({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(nc.status, 'not-configured');
  assert.deepEqual(nc.shops, { yahoo: [], rakuten: [] });
  assert.equal(nc.lowest, null);
  assert.equal(nc.affiliate, false);
  assert.equal(calls.length, 0);

  const unsup = await makeClient().lookup({ game: 'pokemon', name: '', number: '025/165' });
  assert.equal(unsup.status, 'unsupported');

  const partial = createShopListings({
    yahooAppId: 'y-app',
    rakutenAppId: 'r-app',
    fetchFn: async url => String(url).startsWith(YAHOO_SEARCH_URL)
      ? okJson({ hits: [yahooHit()] })
      : { ok: false, status: 503, json: async () => ({ secret: 'DO_NOT_LEAK' }) }
  });
  const partialRes = await partial({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(partialRes.status, 'ok');
  assert.equal(partialRes.shops.yahoo.length, 1);
  assert.deepEqual(partialRes.shops.rakuten, []);
  assert.ok(partialRes.errors.rakuten);
  assert.equal(/DO_NOT_LEAK/.test(JSON.stringify(partialRes)), false);

  const partialEmpty = createShopListings({
    yahooAppId: 'y-app',
    rakutenAppId: 'r-app',
    fetchFn: async url => String(url).startsWith(YAHOO_SEARCH_URL)
      ? okJson({ hits: [] })
      : { ok: false, status: 500, json: async () => ({}) }
  });
  const partialEmptyRes = await partialEmpty({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(partialEmptyRes.status, 'empty');
  assert.ok(partialEmptyRes.errors.rakuten);

  const allFail = createShopListings({
    yahooAppId: 'y-app',
    rakutenAppId: 'r-app',
    fetchFn: async () => ({ ok: false, status: 502, json: async () => ({}) })
  });
  const failRes = await allFail({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(failRes.status, 'error');
  assert.ok(failRes.errors.yahoo && failRes.errors.rakuten);
});

test('rate limits each shop by lastAt without cross-request Promise queue', async () => {
  const now = clock('2026-11-17T00:00:00Z');
  const calls = [];
  const lookup = createShopListings({
    yahooAppId: 'y-app',
    rakutenAppId: 'r-app',
    now,
    fetchFn: async url => {
      const shop = String(url).startsWith(YAHOO_SEARCH_URL) ? 'yahoo' : 'rakuten';
      calls.push({ shop, at: now() });
      return okJson(shop === 'yahoo' ? { hits: [yahooHit()] } : { Items: [rakutenItem()] });
    }
  });

  // 第一次呼叫正常打上游
  const first = await lookup({ game: 'pokemon', name: 'ピカチュウ1', number: '025/165' });
  assert.equal(first.status, 'ok');
  assert.equal(calls.length, 2);

  // 間隔內第二次呼叫不打 fetch、直接回 limited
  now.add(SHOP_RATE_INTERVAL_MS - 1);
  const throttled = await lookup({ game: 'pokemon', name: 'ピカチュウ2', number: '025/165' });
  assert.equal(throttled.status, 'limited');
  assert.equal(calls.length, 2);

  // 超過間隔後會再次打上游
  now.add(1);
  const third = await lookup({ game: 'pokemon', name: 'ピカチュウ2', number: '025/165' });
  assert.equal(third.status, 'ok');
  assert.equal(calls.length, 4);
  const yTimes = calls.filter(c => c.shop === 'yahoo').map(c => c.at);
  const rTimes = calls.filter(c => c.shop === 'rakuten').map(c => c.at);
  assert.ok(yTimes[1] - yTimes[0] >= SHOP_RATE_INTERVAL_MS);
  assert.ok(rTimes[1] - rTimes[0] >= SHOP_RATE_INTERVAL_MS);
});

test('concurrent requests for different cards do not share a Promise chain', async () => {
  const now = clock('2026-11-17T00:00:00Z');
  const calls = [];
  const pendingResolvers = [];
  const lookup = createShopListings({
    yahooAppId: 'y-app',
    rakutenAppId: 'r-app',
    now,
    fetchFn: url => {
      const shop = String(url).startsWith(YAHOO_SEARCH_URL) ? 'yahoo' : 'rakuten';
      calls.push(shop);
      return new Promise(resolve => {
        pendingResolvers.push(() => resolve(okJson(shop === 'yahoo' ? { hits: [yahooHit()] } : { Items: [rakutenItem()] })));
      });
    }
  });

  // 請求 A 還在等上游回應，尚未結束
  const reqA = lookup({ game: 'pokemon', name: 'ピカチュウA', number: '025/165' });
  assert.equal(calls.length, 2);

  // 請求 B 併發進入：不等請求 A 的 Promise、不打 fetch，立刻回 limited
  const resB = await lookup({ game: 'pokemon', name: 'ピカチュウB', number: '025/165' });
  assert.equal(resB.status, 'limited');
  assert.equal(calls.length, 2);

  // 釋放請求 A 的上游回應，請求 A 正常完成
  for (const resolve of pendingResolvers) resolve();
  const resA = await reqA;
  assert.equal(resA.status, 'ok');
});

test('enforces daily limit per shop resetting on Taipei date and skips fetch on cache hit', async () => {
  const now = clock('2026-11-17T15:00:00Z'); // 23:00 Taipei
  const { lookup, calls } = makeClient({ now, dailyLimit: 2, minIntervalMs: 0, maxEntries: 2 });

  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 2); // 1 yahoo + 1 rakuten; second call was cached

  assert.equal((await lookup({ game: 'pokemon', name: 'カード2', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 4);

  const limited = await lookup({ game: 'pokemon', name: 'カード3', number: '025/165' });
  assert.equal(limited.status, 'limited');
  assert.equal(calls.length, 4);

  // Cached card still succeeds without calling fetch
  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 4);

  // Advance to 00:01 next day in Taipei -> quota resets
  now.add(61 * 60 * 1000);
  assert.equal((await lookup({ game: 'pokemon', name: 'カード3', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 6);
});

test('caches successful results for 6 hours with FIFO eviction', async () => {
  const now = clock();
  const { lookup, calls } = makeClient({ now, minIntervalMs: 0, maxEntries: 2 });

  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 2);

  now.add(SHOP_TTL_MS + 1);
  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 4);

  assert.equal((await lookup({ game: 'pokemon', name: 'カード2', number: '025/165' })).status, 'ok');
  assert.equal((await lookup({ game: 'pokemon', name: 'カード3', number: '025/165' })).status, 'ok'); // evicts カード1
  assert.equal((await lookup({ game: 'pokemon', name: 'カード1', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 10);
});

test('returns empty status when both shops have 0 matching items and matches R/RGB', async () => {
  const { lookup: emptyLookup } = makeClient({}, { yahooHits: [], rakutenItems: [] });
  const emptyRes = await emptyLookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' });
  assert.equal(emptyRes.status, 'empty');
  assert.equal(emptyRes.lowest, null);

  const { lookup: rgbLookup } = makeClient({}, {
    yahooHits: [yahooHit({ name: 'ミュウ R/RGB 30th', price: 999 })],
    rakutenItems: []
  });
  const rgbRes = await rgbLookup({ game: 'pokemon', name: 'ミュウ', number: 'R/RGB' });
  assert.equal(rgbRes.status, 'ok');
  assert.equal(rgbRes.shops.yahoo.length, 1);
});

test('does not cache error or limited responses', async () => {
  let fail = true;
  const now = clock();
  const calls = [];
  const lookup = createShopListings({
    yahooAppId: 'y-app',
    now,
    minIntervalMs: 0,
    fetchFn: async url => {
      calls.push(url);
      return fail ? { ok: false, status: 500, json: async () => ({}) } : okJson({ hits: [yahooHit()] });
    }
  });

  assert.equal((await lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' })).status, 'error');
  fail = false;
  assert.equal((await lookup({ game: 'pokemon', name: 'ピカチュウ', number: '025/165' })).status, 'ok');
  assert.equal(calls.length, 2);
});
