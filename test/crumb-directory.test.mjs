import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ui = read('ui-enhancements.js');
const sideNav = read('side-nav.js');
const nav = read('navigation-state.js');
const esc = value => String(value ?? '').replace(/[&<>'"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[ch]));
const slice = (source, from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `找不到 ${from}`);
  return source.slice(start, end);
};

test('麵包屑第一格帶 data-crumb-directory 與 title、保留 href；系列格不帶標記', () => {
  const crumbSource = slice(ui, 'function crumbTrail(', '\n// ── 分頁標題 end');
  const context = vm.createContext({
    e: esc,
    t: (k, v) => (v ? String(k).replace(/\{(\w+)\}/g, (m, n) => (Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m)) : k),
    G: id => ({ pokemon: { nameZh: '寶可夢' }, onepiece: { nameZh: '航海王' } }[id] || {}),
    rn: (region, game) => (region === 'TW' && game === 'onepiece' ? '亞洲日文版' : { JP: '日版', TW: '台版', US: '美版' }[region] || region),
    titleName: row => row.nameZh || row.officialCode || '',
    URLSearchParams
  });
  vm.runInContext(crumbSource, context);

  const detailCrumbs = vm.runInContext(`crumbsMarkup(crumbTrail('pokemon','TW',{id:'pokemon-tw-m6a',nameZh:'M6a'}).concat([{label:'皮卡丘'}]))`, context);
  assert.match(detailCrumbs, /<a href="\/\?game=pokemon&amp;region=TW" data-spa data-crumb-directory title="打開寶可夢（台版）的系列目錄">寶可夢（台版）<\/a>/);
  assert.match(detailCrumbs, /<a href="\/\?game=pokemon&amp;series=pokemon-tw-m6a" data-spa>M6a<\/a>/);
  assert.equal((detailCrumbs.match(/data-crumb-directory/g) || []).length, 1, '只有第一格帶 data-crumb-directory');

  const noRegion = vm.runInContext(`crumbsMarkup(crumbTrail('pokemon','',null).concat([{label:'卡'}]))`, context);
  assert.match(noRegion, /<a href="\/\?game=pokemon" data-spa data-crumb-directory title="打開寶可夢的系列目錄">寶可夢<\/a>/);
});

function bootSideNav({ mode = 'sheet', collapsed = false, hasActiveTile = true, activeTileSelector = '.band-tile[aria-current="true"]', hasFilter = true } = {}) {
  const classes = () => {
    const set = new Set();
    return { add: n => set.add(n), remove: n => set.delete(n), contains: n => set.has(n), toggle: (n, on) => (on ? set.add(n) : set.delete(n)) };
  };
  const makeEl = (id = '') => {
    const listeners = new Map();
    const el = {
      id,
      dataset: {},
      style: { setProperty() {} },
      classList: classes(),
      attrs: {},
      focused: 0,
      scrolled: null,
      addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
      click() { for (const fn of listeners.get('click') || []) fn({ target: el }); },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; },
      querySelector: () => null,
      querySelectorAll: () => [],
      closest: () => null,
      contains: () => false,
      prepend() {},
      append() {},
      before() {},
      after() {},
      focus() { this.focused += 1; },
      scrollIntoView(opts) { this.scrolled = opts; },
      getClientRects: () => [{ width: 10, height: 10 }],
      getBoundingClientRect: () => ({ height: 56 })
    };
    return el;
  };
  const nodes = new Map();
  for (const id of ['sideNav', 'sideScrim', 'sideToggle', 'sideClose', 'sideMenuBtn', 'sideSheetBtn', 'sideGames', 'sideRegion', 'sideSeries', 'sideBody', 'main', 'cardsSection', 'cardsTitle']) {
    nodes.set(id, makeEl(id));
  }
  const activeTile = hasActiveTile ? makeEl('activeTile') : null;
  const filterInput = hasFilter ? makeEl('filterInput') : null;
  const channelOn = makeEl('channelOn');
  const side = nodes.get('sideNav');
  side.querySelector = sel => {
    if (hasActiveTile && sel.includes('.band-tile') && sel.includes(activeTileSelector)) return activeTile;
    if (hasFilter && sel === '.series-band-filter') return filterInput;
    if (sel === '.channel.on' || sel === '.channel') return channelOn;
    return null;
  };
  const root = makeEl('root');
  if (collapsed) root.dataset.sideCollapsed = '1';
  const body = makeEl('body');
  body.dataset.view = 'game';
  body.dataset.game = 'pokemon';
  const doc = {
    documentElement: root,
    body,
    activeElement: body,
    getElementById: id => nodes.get(id) || null,
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => makeEl(),
    createComment: () => ({ before() {} }),
    addEventListener() {}
  };
  let dialogFocusOpts = null;
  const scope = {
    document: doc,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    matchMedia: q => ({
      matches: (mode === 'sheet' && q.includes('max-width:760px')) || (mode === 'inline' && q.includes('min-width:1000px')),
      addEventListener() {}
    }),
    installDialogFocus: (_el, opts) => { dialogFocusOpts = opts; }
  };
  scope.window = scope;
  vm.runInNewContext(sideNav, scope);
  return { scope, side, root, activeTile, filterInput, channelOn, getDialogFocusOpts: () => dialogFocusOpts };
}

test('side-nav.js showSeries：sheet／drawer 開啟側欄並把初始焦點放到目前系列方塊或篩選框', () => {
  const sheet = bootSideNav({ mode: 'sheet', hasActiveTile: true });
  const opener = { id: 'crumb' };
  assert.equal(sheet.scope.cardscopeSideNav.mode(), 'sheet');
  assert.equal(sheet.scope.cardscopeSideNav.showSeries(opener), true);
  assert.equal(sheet.scope.cardscopeSideNav.isOpen(), true);
  assert.equal(sheet.activeTile.focused, 1);
  assert.equal(sheet.getDialogFocusOpts().initialFocus(), sheet.activeTile, 'dialog-focus 初始焦點指向目前系列方塊');
  assert.equal(sheet.getDialogFocusOpts().returnTarget(), opener);
  // 一般 open() 不會沿用 showSeries 的焦點函式
  sheet.scope.cardscopeSideNav.close();
  sheet.scope.cardscopeSideNav.open(opener);
  assert.equal(sheet.getDialogFocusOpts().initialFocus(), sheet.channelOn);

  const fallback = bootSideNav({ mode: 'drawer', hasActiveTile: false, hasFilter: true });
  assert.equal(fallback.scope.cardscopeSideNav.mode(), 'drawer');
  assert.equal(fallback.scope.cardscopeSideNav.showSeries(opener), true);
  assert.equal(fallback.scope.cardscopeSideNav.isOpen(), true);
  assert.equal(fallback.filterInput.focused, 1);
  assert.equal(fallback.getDialogFocusOpts().initialFocus(), fallback.filterInput, '找不到系列方塊時退回系列篩選框');
});

test('side-nav.js showSeries：inline 模式收合時先展開，再捲動並 focus 目前系列方塊或篩選框', () => {
  const inline = bootSideNav({ mode: 'inline', collapsed: true, hasActiveTile: true, activeTileSelector: '.band-tile.on' });
  assert.equal(inline.scope.cardscopeSideNav.mode(), 'inline');
  assert.equal(inline.root.dataset.sideCollapsed, '1');
  assert.equal(inline.scope.cardscopeSideNav.showSeries(), true);
  assert.equal(inline.root.dataset.sideCollapsed, undefined, '收合中的側欄已展開');
  assert.equal(inline.activeTile.scrolled?.block, 'nearest');
  assert.equal(inline.activeTile.focused, 1);

  const fallback = bootSideNav({ mode: 'inline', collapsed: false, hasActiveTile: false, hasFilter: true });
  assert.equal(fallback.scope.cardscopeSideNav.showSeries(), true);
  assert.equal(fallback.filterInput.focused, 1);
});

test('navigation-state.js：點麵包屑第一格同版本直接開系列目錄，不同版本先導覽再開目錄，詳細頁先關閉', async () => {
  const location = { origin: 'http://localhost', pathname: '/', search: '?game=pokemon&region=TW&series=pokemon-tw-m6a', hash: '', get href() { return this.origin + this.pathname + this.search + this.hash; } };
  const pushes = [], docListeners = new Map(), nodes = new Map(), showSeriesCalls = [];
  const classes = () => { const set = new Set(); return { add: n => set.add(n), remove: n => set.delete(n), contains: n => set.has(n) }; };
  const node = id => {
    const n = { id, value: '', style: {}, dataset: {}, classList: classes(), addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], closest: () => null, after() {}, append() {}, prepend() {}, setAttribute() {}, removeAttribute() {}, focus() {} };
    nodes.set(id, n);
    return n;
  };
  for (const id of ['browseRegion', 'priceFilter', 'cardSort', 'q', 'modal', 'close', 'detail', 'cardZoom', 'main']) node(id);
  const body = { dataset: { view: 'game' } };
  const document = {
    body,
    getElementById: id => nodes.get(id),
    querySelector: () => null,
    createElement: () => node('x'),
    addEventListener(type, handler) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(handler); }
  };
  const apply = url => { const p = new URL(url, location.origin); location.pathname = p.pathname; location.search = p.search; location.hash = p.hash; };
  const history = {
    state: { scrollY: 0 },
    replaceState(s, u, url) { this.state = s; apply(url); },
    pushState(s, u, url) { this.state = s; pushes.push(url); apply(url); },
    back() {}
  };
  const context = vm.createContext({
    document, history, location, URL, URLSearchParams, console, setTimeout, clearTimeout,
    requestAnimationFrame: cb => { cb(); return 1; },
    window: null,
    C: { games: [{ id: 'pokemon' }, { id: 'onepiece' }], series: [{ id: 'pokemon-tw-m6a', region: 'TW' }] },
    game: 'pokemon',
    browse: { seriesId: 'pokemon-tw-m6a', offset: 0, loading: false, hasMore: false },
    cardFilters: { rarity: 'all', price: 'all', sort: 'number-asc' },
    chosen: [],
    cardscopeSideNav: { showSeries(from) { showSeriesCalls.push({ from, game: context.game, region: nodes.get('browseRegion').value }); return true; } }
  });
  context.window = context;
  context.scrollTo = () => {};
  context.addEventListener = () => {};
  vm.runInContext("let activeDetailCardId=null; choose=async id=>{chosen.push(id);game=id}; openCard=async()=>{};", context);
  vm.runInContext(nav, context);
  const flush = () => new Promise(resolve => setTimeout(resolve, 0));
  await flush(); await flush();
  pushes.length = 0; context.chosen.length = 0; showSeriesCalls.length = 0;

  const clickDir = (href, init = {}) => {
    const link = { getAttribute: () => href, hasAttribute: name => name === 'data-crumb-directory', dataset: { crumbDirectory: '' } };
    const event = {
      type: 'click', button: 0, defaultPrevented: false,
      target: { closest: sel => (sel === 'a[data-spa]' ? link : null) },
      preventDefault() { this.defaultPrevented = true; },
      ...init
    };
    for (const handler of docListeners.get('click') || []) handler(event);
    return { event, link };
  };

  // 1. 同遊戲同版本（且詳細頁開著）：關詳細頁、不換網址、直接開系列目錄
  nodes.get('modal').classList.add('open');
  const same = clickDir('/?game=pokemon&region=TW');
  assert.equal(same.event.defaultPrevented, true);
  assert.equal(nodes.get('modal').classList.contains('open'), false, '詳細頁已關閉');
  assert.deepEqual(pushes, [], '同遊戲同版本不換網址');
  assert.equal(showSeriesCalls.length, 1);
  assert.equal(showSeriesCalls[0].from, same.link);

  // 2. 不同版本（例如詳細頁看日版，目前背景是台版）：關詳細頁、先導覽到日版，再打開系列目錄
  nodes.get('modal').classList.add('open');
  showSeriesCalls.length = 0;
  const diff = clickDir('/?game=pokemon&region=JP');
  await flush(); await flush();
  assert.equal(diff.event.defaultPrevented, true);
  assert.equal(nodes.get('modal').classList.contains('open'), false);
  assert.deepEqual(pushes, ['/?game=pokemon&region=JP']);
  assert.equal(showSeriesCalls.length, 1);
  assert.equal(showSeriesCalls[0].region, 'JP', '導覽完成後已切換成 JP 再開系列目錄');

  // 3. 修飾鍵與中鍵：不攔截，照瀏覽器預設開新分頁
  pushes.length = 0; showSeriesCalls.length = 0;
  for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) {
    assert.equal(clickDir('/?game=pokemon&region=TW', init).event.defaultPrevented, false);
  }
  assert.deepEqual(pushes, []);
  assert.deepEqual(showSeriesCalls, []);
});
