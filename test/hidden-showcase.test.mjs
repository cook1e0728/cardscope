// 首頁星圖手牌被樣式表藏起來時，不挑卡（3 支 /api/cards）也不下載兔子圖；看得到了才載入，而且只載一次。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../look-showcase.js', import.meta.url), 'utf8');
const cut = (start, end) => {
  const from = src.indexOf(start), to = src.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `找得到 ${start}`);
  return src.slice(from, to);
};

function setup({ width = 1600, fan = false, strip = false } = {}) {
  const state = { width, landing: true, fan, strip, requests: [], observers: [], timers: new Map(), added: 0 };
  const node = (tag = 'div') => ({
    tag, attrs: {}, children: [], style: { setProperty() {} }, classList: { contains: () => false },
    setAttribute(k, v) { this.attrs[k] = v }, getAttribute(k) { return this.attrs[k] ?? null },
    append(...n) { this.children.push(...n.filter(x => x && typeof x === 'object')) }, querySelector: () => null
  });
  const image = node('img');
  Object.defineProperty(image, 'src', { set(v) { this.attrs.src = v; state.requests.push(v) }, get() { return this.attrs.src } });
  const box = key => Object.assign(node(), { getClientRects: () => (state[key] ? [1] : []) });
  const hero = node(), intro = node(), fanNode = box('fan'), stripNode = box('strip');
  let built = false, id = 0;
  const context = vm.createContext({
    ZONE: { w: 580, h: 380 }, SPARKLE: '', smooth: () => '', decorateRabbit() {}, runComet() {}, root: node(),
    vis: e => !!e && e.getClientRects().length > 0,
    landing: () => state.landing,
    el: (tag, cls) => cls === 'cs1-fan' ? (built = true, fanNode) : cls === 'cs1-strip' ? stripNode : tag === 'img' ? image : node(tag),
    $: s => ({ '#hero': hero, '.hero-intro': intro, '.cs1-fan': built ? fanNode : null, '.cs1-strip': stripNode, '.cs1-strip-rabbit img': image })[s] ?? null,
    doc: { createElementNS: () => node('svg'), querySelectorAll: () => [fanNode, stripNode] },
    matchMedia: () => ({ get matches() { return state.width >= 1600 }, addEventListener() {} }),
    setTimeout: fn => { state.timers.set(++id, fn); return id }, clearTimeout: n => state.timers.delete(n),
    ResizeObserver: class { constructor(fn) { this.fn = fn; this.nodes = [] } observe(n) { this.nodes.push(n); state.observers.push(this) } },
    fetch: url => { state.requests.push(url); return Promise.resolve({ ok: true, json: async () => ({ data: [] }) }) },
    addCards: () => { state.added++ }, loads: async () => true, imgOf: () => '', sampled: () => false, nameOf: () => ''
  });
  vm.runInContext(cut('const CAP={', '// 580×380') + cut('function buildFan(){', 'function addCards(') + cut('buildFan();', '// catalog-layout.css'), context);
  const flush = () => { const run = [...state.timers.values()]; state.timers.clear(); run.forEach(fn => fn()) };
  // 元素從隱藏變成看得到，瀏覽器會通知 ResizeObserver
  const resized = () => { new Set(state.observers).forEach(o => o.fn()); flush() };
  flush();
  return { state, resized, flush, cards: () => state.requests.filter(u => u.startsWith('/api/cards?')), bunny: () => state.requests.filter(u => u.includes('rabbit-explore')) };
}

for (const width of [1600, 1920]) test(`${width}px 首頁：星圖手牌隱藏時沒有任何請求`, () => {
  const h = setup({ width });
  h.resized();
  assert.deepEqual(h.state.requests, []);
});

test('手牌之後變成看得到：補挑一次卡，再觸發也不重複', () => {
  const h = setup();
  h.state.fan = true;
  h.resized();
  h.resized();
  assert.deepEqual(h.cards().map(u => new URL(u, 'https://x').searchParams.get('game')), ['pokemon', 'yugioh', 'haikyuu']);
  assert.equal(h.bunny().length, 0, '手機卡帶還藏著，兔子圖不用下載');
});

test('手機卡帶看得到時才下載兔子圖，只下載一次；1600px 以下不挑卡', () => {
  const h = setup({ width: 390 });
  assert.equal(h.bunny().length, 0);
  h.state.strip = true;
  h.resized();
  h.resized();
  assert.equal(h.bunny().length, 1);
  assert.equal(h.cards().length, 0);
});

test('手牌看得到但已離開首頁時不挑卡，回到首頁再挑', () => {
  const h = setup();
  Object.assign(h.state, { fan: true, landing: false });
  h.resized();
  assert.equal(h.cards().length, 0);
  h.state.landing = true;
  h.resized();
  assert.equal(h.cards().length, 3);
});
