import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8');
const [html, movers, ui] = await Promise.all(['index.html', 'price-movers.js', 'ui-enhancements.js'].map(read));
const tick = () => new Promise(resolve => setTimeout(resolve));

function classes() { const set = new Set(); return { add: x => set.add(x), remove: x => set.delete(x), contains: x => set.has(x), toggle: (x, on) => (on ? set.add(x) : set.delete(x)) } }
function market(responses) {
  const retry = { addEventListener(_, fn) { this.click = fn } };
  const section = { hidden: true, innerHTML: '', classList: classes(), focus() { this.focused = true }, querySelectorAll: () => [], querySelector(sel) { return sel === '.rails-retry' && this.innerHTML.includes('rails-retry') ? retry : null } };
  const west = { id: 'trendsSection', focus() { this.focused = true } }, jumped = [];
  const buttons = ['shopRankSection', 'trendsSection'].map(id => ({ dataset: { marketJump: id }, attrs: {}, setAttribute(k, v) { this.attrs[k] = v }, addEventListener(_, fn) { this.click = fn } }));
  const root = { innerHeight: 800, scrollBelowHeader: target => jumped.push(target), document: { body: { dataset: { view: 'market' } }, getElementById: id => ({ shopRankSection: section, trendsSection: west })[id], querySelectorAll: () => buttons } };
  let observe;
  vm.runInNewContext(movers, { window: root, document: root.document, setTimeout, clearTimeout, IntersectionObserver: class { constructor(fn) { observe = fn } observe() {} }, fetch: async () => { const next = responses.shift(); if (next instanceof Error) throw next; return { ok: true, json: async () => next } } });
  return { root, section, west, buttons, retry, jumped, seen: top => observe([{ boundingClientRect: { top, height: 900 } }]) };
}

test('行情頁：日本鞋店行情先留高度，失敗與沒有資料分開說，重試後畫出排行', async () => {
  const page = market([new Error('down'), { data: null }, { data: { collectedAt: '2026-12-25', games: { pokemon: { high: [{ id: 'x', no: '1', a: 100 }] } } } }]);
  assert.equal(page.section.hidden, false);
  assert.ok(page.section.classList.contains('is-loading'));
  await tick(); await tick();
  assert.match(page.section.innerHTML, /暫時讀不到日本鞋店行情/);
  assert.ok(!page.section.classList.contains('is-loading'));
  page.retry.click(); await tick(); await tick();
  assert.match(page.section.innerHTML, /目前沒有日本鞋店行情/);
  page.retry.click(); await tick(); await tick();
  assert.match(page.section.innerHTML, /class="shop-rank"/);
  assert.match(page.section.innerHTML, /SNKRDUNK/, '日本行情標出自己的來源');
  assert.ok(page.section.focused);
});

test('行情頁：第一次讀取失敗，離開再回來會重新讀取', async () => {
  const page = market([new Error('down'), { data: { collectedAt: '2026-12-25', games: { pokemon: { high: [{ id: 'x', no: '1', a: 100 }] } } } }]);
  await tick(); await tick();
  page.root.document.body.dataset.view = 'landing'; page.root.renderShopRank();
  page.root.document.body.dataset.view = 'market'; await page.root.renderShopRank();
  assert.match(page.section.innerHTML, /class="shop-rank"/);
});

test('行情頁：切換鈕跳到對應區塊並移動焦點，亮起目前看到的那一區', () => {
  const { buttons, west, jumped, seen } = market([{ data: null }]);
  buttons[1].click();
  assert.deepEqual(buttons.map(b => b.attrs['aria-pressed']), ['false', 'true'], '區塊太短捲不到上半部時，按下的那顆也要亮');
  assert.deepEqual([jumped[0], west.focused], [west, true]);
  seen(100); assert.deepEqual(buttons.map(b => b.attrs['aria-pressed']), ['false', 'true']);
  seen(700); assert.deepEqual(buttons.map(b => b.attrs['aria-pressed']), ['true', 'false']);
  assert.ok(html.indexOf('id="shopRankSection"') < html.indexOf('id="trendsSection"') && html.indexOf('id="trendsSection"') < html.indexOf('id="eventsSection"'));
});

test('可左右滑的一排：只在還有內容的那一側淡出', () => {
  const source = ui.slice(ui.indexOf('function slideHints'), ui.indexOf('window.slideHints'));
  const row = { clientWidth: 300, scrollWidth: 500, scrollLeft: 0, classList: classes() };
  const run = left => { row.scrollLeft = left; vm.runInNewContext(`${source};slideHints()`, { document: { querySelectorAll: () => [row] } }); return ['more-left', 'more-right'].map(x => row.classList.contains(x)) };
  assert.deepEqual(run(0), [false, true]);
  assert.deepEqual(run(100), [true, true]);
  assert.deepEqual(run(200), [true, false]);
});

test('「稀有度待補」那句只在排序是稀有度時出現', () => {
  assert.match(html, /rarityGap=unknownRarity&&String\(cardFilters\.sort\)\.startsWith\('rarity-'\)\?/);
});

test('本彈大獎的寶箱：新收藏記下目前分頁的版本與系列；已有的收藏不變', () => {
  const cut = (from, to) => ui.slice(ui.indexOf(from), ui.indexOf(to, ui.indexOf(from)));
  const collect = (meta, shown = { region: 'ASIA', seriesId: 'op18-asia' }, menu = '') => {
    const ctx = vm.createContext({ window: {}, watchlistMeta: meta, watchlist: {}, renderedCards: new Map(), watchQuantity: () => 1, allKnownCards: () => [], wallPrinting: () => null, cardGameId: c => c.game, activeBrowseRegion: () => menu, shown, image: c => c.imageUrl });
    vm.runInContext(cut('function cardSnapshot', 'function persistCollection') + cut('function touchMeta', 'const cardscopeBaseFilteredCards') + 'function toggleFavorite(key){touchMeta(key,true)}' + cut('window.collectRailCard', '// 供頂欄徽章'), ctx);
    vm.runInContext("window.collectRailCard({cardId:'op18-064',game:'onepiece',cardNumber:'OP18-064'},shown);touchMeta('op18-064')", ctx);
    const { region, seriesId } = ctx.watchlistMeta['op18-064']; return [region, seriesId];
  };
  assert.deepEqual(collect({}), ['ASIA', 'op18-asia']);
  assert.deepEqual(collect({}, undefined, 'TW'), ['ASIA', 'op18-asia'], '首頁版本選單不能蓋過分頁的版本');
  assert.equal(collect({}, { region: '', seriesId: '' }, 'TW')[0], '', '熱門卡片不知道版本時留空，不拿選單的版本來猜');
  assert.equal(collect({ 'op18-064': { v: 1, region: 'US', wish: true } }, undefined, 'TW')[0], 'US', '已記下的版本不變');
});
