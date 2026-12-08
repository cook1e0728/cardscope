import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const [html, ui, v2] = await Promise.all(['index.html', 'ui-enhancements.js', 'look-v2.css'].map(read));
const appSource = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n').split('async function init()')[0];

function makeDom() {
  const byId = new Map();
  const node = (id = '') => {
    const kids = new Map(), attrs = new Map(), classes = new Set();
    const n = {
      id, value: 'all', innerHTML: '', textContent: '', style: { setProperty() {} }, dataset: {}, children: [], hidden: false, disabled: false, isConnected: true, open: false,
      parentElement: { style: { setProperty() {} }, classList: { contains: () => true, toggle() {}, add() {}, remove() {} }, querySelector: () => ({}), querySelectorAll: () => [] },
      classList: { toggle() {}, add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
      setAttribute: (name, value) => attrs.set(name, String(value)), removeAttribute: name => attrs.delete(name), getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
      append() {}, prepend() {}, before() {}, after() {}, remove() {}, insertAdjacentElement() {}, appendChild: child => child,
      insertAdjacentHTML(_pos, markup) { this.innerHTML += markup; },
      focus() {}, click() {}, scrollIntoView() {}, closest: () => null, contains: () => false, replaceChildren() {},
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 }), addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [],
      querySelector(selector) { if (!kids.has(selector)) kids.set(selector, node()); return kids.get(selector); }
    };
    if (id) byId.set(id, n);
    return n;
  };
  for (const id of ['browseRegion', 'channels', 'productCategories', 'series', 'selectedProduct', 'cardsTitle', 'cardsMeta', 'cardTools', 'cards', 'loadMore', 'filterSummary', 'rarityFilter', 'priceFilter', 'cardSort', 'notice', 'modal', 'detail', 'status', 'detailPos']) node(id);
  const body = node('body'), head = node('head');
  const document = { body, head, title: '', activeElement: null, getElementById: id => byId.get(id) || null, createElement: () => node(), createElementNS: () => node(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  return { document, node, byId };
}

function harness({ relatedPayload }) {
  const dom = makeDom();
  const context = vm.createContext({
    document: dom.document,
    console,
    fetch: async () => ({ ok: true, json: async () => relatedPayload }),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: () => 1,
    clearTimeout() {},
    Blob,
    URL,
    URLSearchParams,
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    innerWidth: 1200,
    innerHeight: 900,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    confirm: () => true,
    location: { origin: 'http://localhost', search: '' }
  });
  context.window = context;
  context.cardHref = (game, id) => `/?game=${encodeURIComponent(game)}&card=${encodeURIComponent(id)}`;
  vm.runInContext(appSource, context);
  vm.runInContext(ui, context);
  vm.runInContext("C={games:[{id:'pokemon',nameZh:'寶可夢'}],series:[],cards:[]};game='pokemon'", context);
  return { ...dom, context, run: code => vm.runInContext(code, context) };
}

test('mountRelatedCards：依序繪製 7 個區塊標題、目前卡標記這張且不是連結、圖片 lazy＋尺寸、連結用 cardHref', async () => {
  const rec = (id, num, rarity, nameZh, reason, extra = {}) => ({
    id, canonicalId: id, game: 'pokemon', seriesId: 'pokemon-ja-sv2a', officialCardNumber: num,
    nameZh, rarity, imageUrl: `https://img.test/${id}.jpg`, reason, ...extra
  });
  const payload = {
    data: [
      rec('c-168', '168', 'AR', '小火龍', 'strip', { illustrator: 'miki kudo' }),
      rec('c-169', '169', 'AR', '火恐龍', 'strip', { illustrator: 'miki kudo' }),
      rec('c-201', '201', 'SAR', '噴火龍ex', 'strip', { illustrator: 'miki kudo', current: true }),
      rec('c-166', '166', 'AR', '妙蛙種子', 'set-strip', { strip: 0, illustrator: 'Yoriyuki Ikegami' }),
      rec('c-167', '167', 'AR', '妙蛙草', 'set-strip', { strip: 0, illustrator: 'Yoriyuki Ikegami' }),
      rec('c-200', '200', 'SAR', '妙蛙花ex', 'set-strip', { strip: 0, illustrator: 'Yoriyuki Ikegami' }),
      rec('c-170', '170', 'AR', '傑尼龜', 'set-strip', { strip: 1, illustrator: 'Mitsuhiro Arita' }),
      rec('c-171', '171', 'AR', '卡咪龜', 'set-strip', { strip: 1, illustrator: 'Mitsuhiro Arita' }),
      rec('c-202', '202', 'SAR', '水箭龜ex', 'set-strip', { strip: 1, illustrator: 'Mitsuhiro Arita' }),
      rec('g-1', '199', 'SAR', '比雕ex', 'group', { groupLabel: '151 關都圖鑑' }),
      rec('c-203', '203', 'SAR', '胡地ex', 'same-rarity'),
      rec('c-006', '006', 'RR', '噴火龍ex', 'same-name')
    ],
    meta: {
      prev: rec('c-200', '200', 'SAR', '妙蛙花ex', undefined),
      next: rec('c-202', '202', 'SAR', '水箭龜ex', undefined)
    }
  };
  const h = harness({ relatedPayload: payload });
  const box = h.node();
  const host = h.node();
  box.querySelector = sel => (sel === '.detail-flow-main' ? host : null);
  host.querySelector = () => null;
  h.context.__box = box;
  h.context.__cur = { id: 'c-201', game: 'pokemon', nameZh: '噴火龍ex', rarity: 'SAR' };
  await h.run("mountRelatedCards(__box, 'c-201', () => false, { card: __cur, seriesName: '寶可夢卡牌151', rarity: 'SAR' })");

  const htmlOut = host.innerHTML;
  const expectedOrder = [
    '你可能有興趣',
    '依這張卡的系列、稀有度、畫家與進化關係挑出來的，不是廣告。',
    '← 上一張 200',
    '下一張 202 →',
    '同一組插畫',
    '同一位畫家 miki kudo 畫的 3 張，並排看最有感',
    '這套還有2組插畫',
    '畫家 Yoriyuki Ikegami',
    '畫家 Mitsuhiro Arita',
    '社群公認對卡',
    '151 關都圖鑑',
    '同稀有度',
    '寶可夢卡牌151 的其他 SAR',
    '噴火龍ex 的其他版本',
    '同一套裡的不同稀有度'
  ];
  let pos = -1;
  for (const snippet of expectedOrder) {
    const nextPos = htmlOut.indexOf(snippet);
    assert.ok(nextPos > pos, `missing or out-of-order snippet: ${snippet}`);
    pos = nextPos;
  }

  // 當前卡是 div.here，不是 <a> 連結
  assert.match(htmlOut, /<div class="rec-strip-item here" aria-current="page">[^]*?噴火龍ex/);
  assert.doesNotMatch(htmlOut, /<a[^>]*data-arg="c-201"/);
  assert.match(htmlOut, /href="\/\?game=pokemon&amp;card=c-168" data-do="openCard" data-arg="c-168"/);
  assert.match(htmlOut, /loading="lazy" width="220" height="307"/);
  assert.match(htmlOut, /loading="lazy" width="40" height="56"/);
  assert.match(htmlOut, /loading="lazy" width="140" height="195"/);
});

test('mountRelatedCards：全空時不畫；只有一側上下張時只畫有資料的那側；外部字串全跳脫', async () => {
  const emptyH = harness({ relatedPayload: { data: [], meta: { prev: null, next: null } } });
  const box1 = emptyH.node(), host1 = emptyH.node();
  box1.querySelector = sel => (sel === '.detail-flow-main' ? host1 : null);
  host1.querySelector = () => null;
  emptyH.context.__box = box1;
  await emptyH.run("mountRelatedCards(__box, 'x', () => false, {})");
  assert.equal(host1.innerHTML, '');

  const HOSTILE = '<img src=x onerror=1>"\'&';
  const hostileH = harness({
    relatedPayload: {
      data: [{
        id: 'h1', canonicalId: 'h1', game: 'pokemon', officialCardNumber: HOSTILE,
        nameZh: HOSTILE, rarity: HOSTILE, imageUrl: 'javascript:alert(1)',
        reason: 'strip', illustrator: HOSTILE
      }, {
        id: 'h2', canonicalId: 'h2', game: 'pokemon', officialCardNumber: '2',
        nameZh: '卡2', rarity: 'AR', imageUrl: 'https://img.test/2.jpg',
        reason: 'strip', illustrator: HOSTILE, current: true
      }],
      meta: {
        prev: { id: 'p1', game: 'pokemon', officialCardNumber: '001', nameZh: HOSTILE, rarity: 'AR', imageUrl: 'https://img.test/p.jpg' },
        next: null
      }
    }
  });
  const box2 = hostileH.node(), host2 = hostileH.node();
  box2.querySelector = sel => (sel === '.detail-flow-main' ? host2 : null);
  host2.querySelector = () => null;
  hostileH.context.__box = box2;
  hostileH.context.__cur = { id: 'h2', game: 'pokemon', nameZh: HOSTILE, rarity: 'AR' };
  await hostileH.run("mountRelatedCards(__box, 'h2', () => false, { card: __cur, seriesName: " + JSON.stringify(HOSTILE) + " })");

  const out = host2.innerHTML;
  assert.ok(!out.includes('<img src=x'), 'hostile markup escaped');
  assert.ok(!/javascript:/i.test(out), 'javascript URL rejected');
  assert.ok(out.includes('← 上一張 001'));
  assert.ok(!out.includes('下一張'));
});

test('look-v2.css .detail-related 遵守設計規則（無圓角、無陰影、2px 上線、reduced-motion）', () => {
  const start = v2.indexOf('/* ===== 11.');
  assert.ok(start > 0, 'look-v2.css contains section 11 for .detail-related');
  const sec = v2.slice(start);
  assert.match(sec, /border-top:2px solid var\(--v2-ink\)/);
  assert.match(sec, /border-radius:0/);
  assert.match(sec, /box-shadow:none/);
  assert.match(sec, /@media \(prefers-reduced-motion:reduce\)/);
  assert.match(sec, /@media \(hover:hover\) and \(pointer:fine\)/);
});
