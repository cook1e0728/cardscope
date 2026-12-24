import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const priceTimelineSource = await readFile(new URL('../price-timeline.js', import.meta.url), 'utf8');
const uiSource = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const cssSource = await readFile(new URL('../look-v2.css', import.meta.url), 'utf8');

const sandbox = { window: {} };
vm.runInNewContext(priceTimelineSource, sandbox);
const T = sandbox.window.PriceTimeline;

const rakutenItem = (n, extra = {}) => ({
  shop: 'rakuten',
  title: `ピカチュウ 025/165 樂天商品 ${n}`,
  price: { value: 500 * n, currency: 'JPY' },
  postage: n % 2 === 1 ? 'free' : 'extra',
  store: `樂天店家${n}`,
  url: `https://item.rakuten.co.jp/cardshop/item-${n}/`,
  image: `https://thumbnail.image.rakuten.co.jp/@0_mall/cardshop/cabinet/${n}.jpg`,
  ...extra
});

const yahooItem = (n, extra = {}) => ({
  shop: 'yahoo',
  title: `ピカチュウ 025/165 Yahoo商品 ${n}`,
  price: { value: 450 * n, currency: 'JPY' },
  postage: 'extra',
  store: `Yahoo店家${n}`,
  url: `https://store.shopping.yahoo.co.jp/cardshop/item-${n}.html`,
  image: `https://item-shopping.c.yimg.jp/i/n/cardshop_${n}.jpg`,
  ...extra
});

test('shopsMarkup renders heading, subtitle, lowest line, both shop columns (max 5 each), and shipping labels', () => {
  const html = T.shopsMarkup({
    status: 'ok',
    shops: {
      rakuten: [1, 2, 3, 4, 5, 6].map(n => rakutenItem(n)),
      yahoo: [1, 2, 3, 4, 5, 6].map(n => yahooItem(n))
    },
    lowest: yahooItem(1),
    affiliate: false
  });
  assert.match(html, /<h4>日本網購現售價（樂天・Yahoo!ショッピング）<\/h4>/);
  assert.match(html, /網購現售價（含稅日圓，不含運費）；依商品標題比對卡號，不保證就是這張卡/);
  assert.match(html, /目前最低：¥450（Yahoo!ショッピング）/);
  assert.match(html, /樂天市場/);
  assert.match(html, /Yahoo!ショッピング/);
  assert.match(html, /¥500/);
  assert.match(html, /免運/);
  assert.match(html, /運費另計/);
  assert.match(html, /店家：樂天店家1/);
  assert.deepEqual([...html.matchAll(/item\.rakuten\.co\.jp\/cardshop\/item-(\d+)\//g)].map(m => m[1]), ['1', '2', '3', '4', '5']);
  assert.deepEqual([...html.matchAll(/store\.shopping\.yahoo\.co\.jp\/cardshop\/item-(\d+)\.html/g)].map(m => m[1]), ['1', '2', '3', '4', '5']);
});

test('shopsMarkup formats rakuten as lowest shop label when rakuten is cheapest', () => {
  const html = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1, { price: { value: 1200, currency: 'JPY' } })], yahoo: [] },
    lowest: { shop: 'rakuten', price: { value: 1200, currency: 'JPY' } },
    affiliate: false
  });
  assert.match(html, /目前最低：¥1,200（樂天市場）/);
});

test('shopsMarkup escapes all external strings (title, store, query params)', () => {
  const html = T.shopsMarkup({
    status: 'ok',
    shops: {
      rakuten: [rakutenItem(1, {
        title: '<script>alert(1)</script>"\'&',
        store: '<img src=x onerror=alert(2)>',
        url: 'https://item.rakuten.co.jp/cardshop/item-1/?q="onmouseover="alert(3)'
      })],
      yahoo: []
    },
    lowest: null,
    affiliate: false
  });
  assert.doesNotMatch(html, /<script>|<img\s+src=x|"onmouseover=/i);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;&#39;&amp;/);
  assert.match(html, /&lt;img src=x onerror=alert\(2\)&gt;/);
  assert.match(html, /&quot;onmouseover=&quot;alert\(3\)/);
});

test('shopsMarkup sets rel="noopener noreferrer" and adds sponsored + 含聯盟連結 ONLY when affiliate is true', () => {
  const nonAff = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1)], yahoo: [yahooItem(1)] },
    lowest: yahooItem(1),
    affiliate: false
  });
  const itemLinksNonAff = nonAff.match(/<a class="shop-title" [^>]*>/g) || [];
  assert.equal(itemLinksNonAff.length, 2);
  for (const link of itemLinksNonAff) {
    assert.match(link, /target="_blank" rel="noopener noreferrer"/);
    assert.doesNotMatch(link, /sponsored/);
  }
  assert.doesNotMatch(nonAff, /含聯盟連結/);

  const strFalse = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1)], yahoo: [] },
    lowest: null,
    affiliate: 'false'
  });
  assert.doesNotMatch(strFalse, /含聯盟連結/);
  assert.doesNotMatch(strFalse, /sponsored/);

  const aff = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1, { url: 'https://hb.afl.rakuten.co.jp/ichiba/123' })], yahoo: [yahooItem(1, { url: 'https://ck.jp.ap.valuecommerce.com/servlet/referral?sid=1' })] },
    lowest: yahooItem(1),
    affiliate: true
  });
  const itemLinksAff = aff.match(/<a class="shop-title" [^>]*>/g) || [];
  assert.equal(itemLinksAff.length, 2);
  for (const link of itemLinksAff) {
    assert.match(link, /target="_blank" rel="noopener noreferrer sponsored"/);
  }
  assert.match(aff, /含聯盟連結/);
});

test('shopsMarkup includes exact verbatim Yahoo credit and Rakuten credit in footer', () => {
  for (const payload of [
    { status: 'ok', shops: { rakuten: [rakutenItem(1)], yahoo: [] }, lowest: null },
    { status: 'empty', shops: { rakuten: [], yahoo: [] } },
    { status: 'not-configured', shops: { rakuten: [], yahoo: [] } }
  ]) {
    const html = T.shopsMarkup(payload);
    assert.ok(
      html.includes('<a href="https://developer.yahoo.co.jp/sitemap/" target="_blank" rel="noopener noreferrer">Webサービス by Yahoo! JAPAN</a>'),
      'Yahoo credit must appear verbatim'
    );
    assert.ok(
      html.includes('<a href="https://developers.rakuten.com/" target="_blank" rel="noopener noreferrer">Supported by Rakuten Developers</a>'),
      'Rakuten credit must appear verbatim'
    );
  }
});

test('shopsMarkup sanitizes item URLs and image hosts strictly', () => {
  const html = T.shopsMarkup({
    status: 'ok',
    shops: {
      rakuten: [
        rakutenItem(1, { url: 'http://item.rakuten.co.jp/shop/1/' }),
        rakutenItem(2, { url: 'https://evil.test/1' }),
        rakutenItem(3, { url: 'https://item.rakuten.co.jp.evil.test/1' }),
        rakutenItem(4, { url: 'https://item.rakuten.co.jp@evil.test/1' }),
        rakutenItem(5, { url: 'https://item.rakuten.co.jp:8443/1' }),
        rakutenItem(6, { image: 'http://thumbnail.image.rakuten.co.jp/1.jpg' }),
        rakutenItem(7, { image: 'https://evil.thumbnail.image.rakuten.co.jp/1.jpg' }),
        rakutenItem(8, { image: 'https://thumbnail.image.rakuten.co.jp.evil.test/1.jpg' })
      ],
      yahoo: [
        yahooItem(1, { url: 'https://shopping.yahoo.co.jp/products/1', image: 'https://shopping.c.yimg.jp/lib/1.jpg' }),
        yahooItem(2, { url: 'https://sub.ck.jp.ap.valuecommerce.com/1', image: 'https://evil.c.yimg.jp/1.jpg' })
      ]
    },
    lowest: null,
    affiliate: false
  });
  assert.deepEqual([...html.matchAll(/item\.rakuten\.co\.jp\/cardshop\/item-(\d+)\//g)].map(m => m[1]), ['6', '7', '8']);
  assert.match(html, /https:\/\/shopping\.yahoo\.co\.jp\/products\/1/);
  assert.match(html, /https:\/\/sub\.ck\.jp\.ap\.valuecommerce\.com\/1/);
  assert.match(html, /https:\/\/shopping\.c\.yimg\.jp\/lib\/1\.jpg/);
  assert.equal((html.match(/<img /g) || []).length, 1, 'only exact whitelisted https image hosts render <img>');
  assert.doesNotMatch(html, /evil\.test|evil\.c\.yimg\.jp|evil\.thumbnail\.image\.rakuten\.co\.jp/);
});

test('shopsMarkup renders all empty, limited, not-configured, loading, and error status messages', () => {
  assert.match(T.shopsMarkup({ status: 'loading' }), /正在讀取日本網購現售價…/);
  assert.match(T.shopsMarkup({ status: 'empty', shops: { rakuten: [], yahoo: [] } }), /沒有對得上的商品/);
  assert.match(T.shopsMarkup({ status: 'ok', shops: { rakuten: [rakutenItem(1, { url: 'https://evil.test/' })], yahoo: [] } }), /沒有對得上的商品/);
  assert.match(T.shopsMarkup({ status: 'limited', shops: { rakuten: [], yahoo: [] } }), /今天次數已用完/);
  assert.match(T.shopsMarkup({ status: 'not-configured', shops: { rakuten: [], yahoo: [] } }), /目前沒有開放/);
  assert.match(T.shopsMarkup({ status: 'error', shops: { rakuten: [], yahoo: [] } }), /暫時讀不到/);
  assert.match(T.shopsMarkup(undefined), /暫時讀不到/);

  const partial = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1)], yahoo: [] },
    errors: { yahoo: 'HTTP_502' },
    lowest: rakutenItem(1)
  });
  assert.match(partial, /樂天店家1/);
  assert.match(partial, /暫時讀不到/);
});

test('shopQueryString validates pokemon and onepiece eligibility accurately', () => {
  assert.equal(
    T.shopQueryString({ game: 'pokemon', nameJa: 'ピカチュウ', officialCardNumber: '025/165' }),
    'game=pokemon&name=%E3%83%94%E3%82%AB%E3%83%81%E3%83%A5%E3%82%A6&number=025%2F165'
  );
  assert.equal(
    T.shopQueryString({ nameJa: 'ピカチュウ', officialCardNumber: 'SV-P 123' }, { id: 'pokemon' }),
    'game=pokemon&name=%E3%83%94%E3%82%AB%E3%83%81%E3%83%A5%E3%82%A6&number=SV-P%20123'
  );
  assert.equal(
    T.shopQueryString({ game: 'pokemon', nameJa: 'ミュウ', printings: [{ localCardNumber: 'R' }], rarity: 'RGB' }),
    'game=pokemon&name=%E3%83%9F%E3%83%A5%E3%82%A6&number=R%2FRGB'
  );
  assert.equal(
    T.shopQueryString({ game: 'onepiece', officialCardNumber: 'OP05-060' }),
    'game=onepiece&number=OP05-060'
  );
  assert.equal(
    T.shopQueryString({ nameJa: 'モンキー・D・ルフィ', printings: [{ localCardNumber: 'ST01-001' }] }, 'onepiece'),
    'game=onepiece&name=%E3%83%A2%E3%83%B3%E3%82%AD%E3%83%BC%E3%83%BBD%E3%83%BB%E3%83%AB%E3%83%95%E3%82%A3&number=ST01-001'
  );
  assert.equal(T.shopQueryString({ game: 'onepiece', officialCardNumber: 'P-001', nameJa: '<bad>' }), 'game=onepiece&number=P-001');
  assert.equal(
    T.shopQueryString({ game: 'yugioh', nameJa: 'ブラック・マジシャン', officialCardNumber: 'LOB-005' }),
    'game=yugioh&name=%E3%83%96%E3%83%A9%E3%83%83%E3%82%AF%E3%83%BB%E3%83%9E%E3%82%B8%E3%82%B7%E3%83%A3%E3%83%B3&number=LOB-005'
  );
  assert.equal(
    T.shopQueryString({ game: 'weiss-schwarz', officialCardNumber: 'SFN/S108-001' }),
    'game=weiss-schwarz&number=SFN%2FS108-001'
  );
  assert.equal(
    T.shopQueryString({ game: 'haikyuu', officialCardNumber: 'HV-P02-005' }),
    'game=haikyuu&number=HV-P02-005'
  );
  assert.equal(
    T.shopQueryString({ game: 'dragonball-fw', officialCardNumber: 'FB01-001' }),
    'game=dragonball-fw&number=FB01-001'
  );
  assert.equal(
    T.shopQueryString({ game: 'union-arena', officialCardNumber: 'UA01BT/CGH-1-004' }),
    'game=union-arena&number=UA01BT%2FCGH-1-004'
  );

  // Ineligible cases
  assert.equal(T.shopQueryString({ game: 'digimon', nameJa: 'アグモン', officialCardNumber: 'BT1-010' }), null);
  assert.equal(T.shopQueryString({ game: 'pokemon', nameEn: 'Pikachu', officialCardNumber: '025/165' }), null);
  assert.equal(T.shopQueryString({ game: 'pokemon', nameJa: 'ピカチュウ<b>', officialCardNumber: '025/165' }), null);
  assert.equal(T.shopQueryString({ game: 'pokemon', nameJa: 'ピカチュウ', officialCardNumber: 'bad/number/9' }), null);
  assert.equal(T.shopQueryString({ game: 'onepiece', officialCardNumber: '123' }), null);
  assert.equal(T.shopQueryString({ game: 'yugioh', officialCardNumber: '123' }), null);
});

test('loadShops fetches once, hides on 400, shows error on failure, and skips ineligible cards', async () => {
  const urls = [];
  const slot = { dataset: {}, innerHTML: '', isConnected: true };
  const fetchFn = async url => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({ data: { status: 'ok', shops: { rakuten: [rakutenItem(1)], yahoo: [] }, lowest: rakutenItem(1), affiliate: false } }) };
  };
  const card = { game: 'pokemon', nameJa: 'ピカチュウ', officialCardNumber: '025/165' };
  await T.loadShops(slot, { card, fetchFn });
  await T.loadShops(slot, { card, fetchFn });
  assert.deepEqual(urls, ['/api/shop-listings?game=pokemon&name=%E3%83%94%E3%82%AB%E3%83%81%E3%83%A5%E3%82%A6&number=025%2F165']);
  assert.match(slot.innerHTML, /shop-item/);

  const bad400 = { dataset: {}, innerHTML: '', isConnected: true };
  await T.loadShops(bad400, { card, fetchFn: async () => ({ ok: false, status: 400 }) });
  assert.equal(bad400.innerHTML, '');

  const fail502 = { dataset: {}, innerHTML: '', isConnected: true };
  await T.loadShops(fail502, { card, fetchFn: async () => ({ ok: false, status: 502 }) });
  assert.match(fail502.innerHTML, /暫時讀不到/);

  const skipped = { dataset: {}, innerHTML: '', isConnected: true };
  await T.loadShops(skipped, { card: { game: 'yugioh', nameJa: '青眼の白龍', officialCardNumber: '123' }, fetchFn });
  assert.equal(skipped.innerHTML, '');
  assert.equal(urls.length, 1);
});

test('bindPriceTrend inserts #shop-listings BEFORE #ebay-listings for eligible cards and omits it when ineligible', () => {
  const start = uiSource.indexOf('function bindPriceTrend(');
  const end = uiSource.indexOf('\n// 價格區塊的跨版本對照表', start);
  const fnSource = uiSource.slice(start, end);

  const runBind = (card, gameId) => {
    const children = [];
    const makeNode = (attrs = {}) => {
      const node = {
        ...attrs,
        dataset: attrs.dataset || {},
        attributes: {},
        isConnected: true,
        setAttribute(k, v) { this.attributes[k] = v; },
        addEventListener() {},
        closest() { return null; },
        before(other) {
          const idx = children.indexOf(this);
          if (idx >= 0) children.splice(idx, 0, other);
        }
      };
      return node;
    };
    const trendSlot = makeNode();
    const overview = makeNode();
    const graded = makeNode({ id: 'graded-prices' });
    children.push(graded);

    const calls = { shops: 0, ebay: 0 };
    const ctx = {
      window: {
        PriceTimeline: {
          shopQueryString: T.shopQueryString,
          overviewMarkup: () => '',
          loadShops: (el, opts) => { calls.shops += 1; el.opts = opts; },
          loadEbay: () => { calls.ebay += 1; },
          loadGraded: () => {},
          loadSnkrdunk: () => {},
          load: () => {}
        }
      },
      document: {
        documentElement: { hasAttribute: () => false },
        createElement: () => makeNode(),
        querySelector: sel => {
          if (sel === '#detail [data-price-trend]') return trendSlot;
          if (sel === '#detail [data-price-overview]') return overview;
          if (sel === '#detail [data-graded-prices]') return graded;
          return null;
        }
      },
      matchMedia: () => ({ matches: false })
    };
    vm.runInNewContext(`${fnSource}; bindPriceTrend(gameId, { records: [] }, card);`, { ...ctx, card, gameId });
    return { children, calls };
  };

  const pkm = runBind({ game: 'pokemon', nameJa: 'ピカチュウ', nameEn: 'Pikachu', officialCardNumber: '025/165' }, 'pokemon');
  assert.deepEqual(pkm.children.map(n => n.id), ['shop-listings', 'ebay-listings', 'graded-prices']);
  assert.equal(pkm.calls.shops, 1);
  assert.equal(pkm.calls.ebay, 1);
  assert.equal(pkm.children[0].tabIndex, -1);
  assert.equal(pkm.children[0].attributes['data-shop-listings'], '');

  const op = runBind({ game: 'onepiece', officialCardNumber: 'OP05-060' }, { id: 'onepiece' });
  assert.deepEqual(op.children.map(n => n.id), ['shop-listings', 'ebay-listings', 'graded-prices']);
  assert.equal(op.calls.shops, 1);

  const ygo = runBind({ game: 'yugioh', nameEn: 'Dark Magician', officialCardNumber: 'LOB-005' }, 'yugioh');
  assert.deepEqual(ygo.children.map(n => n.id), ['shop-listings', 'ebay-listings', 'graded-prices']);
  assert.equal(ygo.calls.shops, 1);

  const badGame = runBind({ game: 'unknown-game', nameEn: 'Test', officialCardNumber: 'LOB-005' }, 'unknown-game');
  assert.deepEqual(badGame.children.map(n => n.id), ['ebay-listings', 'graded-prices']);
  assert.equal(badGame.calls.shops, 0);

  const noJa = runBind({ game: 'pokemon', nameEn: 'Pikachu', officialCardNumber: '025/165' }, 'pokemon');
  assert.deepEqual(noJa.children.map(n => n.id), ['ebay-listings', 'graded-prices']);
  assert.equal(noJa.calls.shops, 0);
});

test('look-v2.css defines responsive .shop-* rules safe against 375px horizontal overflow', () => {
  assert.match(cssSource, /\.shop-columns\{[^}]*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(cssSource, /@media \(min-width:761px\) and \(max-width:999px\),\(min-width:1800px\)\{\.shop-columns\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)\}\}/);
  assert.match(cssSource, /overflow-wrap:anywhere/);
  assert.match(cssSource, /min-width:0/);
  assert.match(cssSource, /box-sizing:border-box/);
  assert.match(cssSource, /#shop-listings,#ebay-listings,#graded-prices\{scroll-margin-top:64px\}/);
});

test('shopsMarkup 的 Yahoo／樂天來源外連皆帶 target="_blank" 與 rel="noopener noreferrer"', () => {
  const html = T.shopsMarkup({ status: 'empty', shops: { rakuten: [], yahoo: [] }, lowest: null, affiliate: false });
  assert.match(html, /<a href="https:\/\/developer\.yahoo\.co\.jp\/sitemap\/" target="_blank" rel="noopener noreferrer">/);
  assert.match(html, /<a href="https:\/\/developers\.rakuten\.com\/" target="_blank" rel="noopener noreferrer">/);
});

test('shopsMarkup 底部在 fetchedAt 有效時顯示查詢時間，無效或缺少時不顯示', () => {
  const withTime = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1)], yahoo: [] },
    lowest: null,
    fetchedAt: '2026-12-10T08:15:00.000Z'
  });
  assert.match(withTime, /<p class="shop-foot">[^<]*.*查詢時間 \d{2}\/\d{2}/);
  const withoutTime = T.shopsMarkup({
    status: 'ok',
    shops: { rakuten: [rakutenItem(1)], yahoo: [] },
    lowest: null,
    fetchedAt: 'not-a-date'
  });
  assert.doesNotMatch(withoutTime, /查詢時間/);
});
