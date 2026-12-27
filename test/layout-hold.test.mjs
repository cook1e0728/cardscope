import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// 行情頁與卡牆的版面位移（CLS）：由上往下出現、首繪預留、各種結果都要收乾淨。
const [html, movers, events, layout, v2, archive, ui] = await Promise.all(['index.html', 'price-movers.js', 'market-events.js', 'catalog-layout.css', 'look-v2.css', 'look-archive.css', 'ui-enhancements.js'].map(path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')));
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate) };
const ok = data => ({ ok: true, json: async () => data });

function element(...names) {
  const set = new Set(names), retry = { addEventListener(_, fn) { this.click = fn } };
  return {
    hidden: false, innerHTML: '', retry, focused: 0, focus() { this.focused++ }, querySelectorAll: () => [],
    classList: { add: x => set.add(x), remove: x => set.delete(x), contains: x => set.has(x), toggle: (x, on) => (on ? set.add(x) : set.delete(x)) },
    querySelector(sel) { return sel === '.rails-retry' && this.innerHTML.includes('rails-retry') ? retry : null },
  };
}
function page(source, reply) {
  const nodes = { shopRankSection: element('is-loading'), trendsSection: element('is-loading'), eventsSection: element('is-loading') }, timers = [], calls = [];
  const body = { dataset: { view: 'market', game: 'all' } }, document = { body, activeElement: body, getElementById: id => nodes[id], querySelectorAll: () => [] };
  const fetch = async url => { calls.push(url); return reply(url, calls.length) }, window = { document, fetch, innerHeight: 800 };
  vm.runInNewContext(source, { window, document, fetch, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return timers.length }, clearTimeout: id => { if (timers[id - 1]) timers[id - 1].fn = () => {} } });
  return { ...nodes, window, document, body, timers, calls };
}
const isLoading = node => node.classList.contains('is-loading');
const row = { cardId: 'a', name: '甲', changePercent: 20, from: { date: '2026-12-01', amountTwd: 100 }, to: { date: '2026-12-20', amountTwd: 120 } };

test('時事：先知道沒有就收起整欄；榜單畫好後才知道就留一句話，之後重畫不會變', async () => {
  const early = page(events, async () => ok({ data: [] }));
  assert.match(early.eventsSection.innerHTML, /讀取中/);
  await flush();
  assert.equal(early.eventsSection.hidden, true); assert.equal(early.eventsSection.innerHTML, '');
  early.shopRankSection.classList.remove('is-loading');
  early.window.renderMarketEvents(); await flush();
  assert.equal(early.eventsSection.hidden, true, '目錄回來再畫一次，不能又把欄位打開');

  const late = page(events, async () => ok({ data: [] }));
  late.shopRankSection.classList.remove('is-loading'); await flush();
  assert.equal(late.eventsSection.hidden, false); assert.match(late.eventsSection.innerHTML, /近期沒有卡牌時事/);
  assert.ok(late.eventsSection.classList.contains('is-empty') && !isLoading(late.eventsSection));
});

test('時事：讀取失敗留著重試，不自己變回讀取中；重試或離開再回來才重抓', async () => {
  const p = page(events, async (_, n) => (n < 3 ? { ok: false, status: 429 } : ok({ data: [{ date: '2026-12-01', game: 'pokemon', title: '新彈', source: 's' }] })));
  await flush(); assert.match(p.eventsSection.innerHTML, /查詢太頻繁[\s\S]*重試/); assert.ok(!isLoading(p.eventsSection));
  p.window.renderMarketEvents(); await flush(); assert.equal(p.calls.length, 1);
  p.eventsSection.retry.click(); assert.ok(isLoading(p.eventsSection)); await flush(); assert.equal(p.calls.length, 2);
  p.body.dataset.view = 'landing'; p.window.renderMarketEvents(); assert.equal(p.eventsSection.hidden, true);
  p.body.dataset.view = 'market'; p.window.renderMarketEvents(); await flush();
  assert.equal(p.calls.length, 3); assert.match(p.eventsSection.innerHTML, /新彈/); assert.equal(p.eventsSection.hidden, false);
});

test('漲跌榜：舊榜殘留照樣換成讀取中；有榜、沒榜、失敗都會收掉讀取狀態，離開行情頁時回來的結果也留著', async () => {
  const run = async (reply, view = 'market') => {
    const p = page(movers, url => (url.includes('price-movers') ? reply() : new Promise(() => {})));
    p.body.dataset.view = view; p.trendsSection.hidden = true; p.trendsSection.innerHTML = '<h2>近期漲勢</h2>';
    const done = p.window.renderPriceMovers(p.trendsSection);
    assert.match(p.trendsSection.innerHTML, /正在讀取參考價漲跌資料/); assert.ok(isLoading(p.trendsSection)); assert.equal(p.trendsSection.hidden, false);
    await flush(); p.timers.filter(x => x.ms === 3000).forEach(x => x.fn()); await done;
    assert.ok(!isLoading(p.trendsSection)); assert.equal(p.trendsSection.hidden, false);
    return p;
  };
  assert.match((await run(async () => ok({ data: { up: [], down: [] } }))).trendsSection.innerHTML, /目前沒有近期的參考價漲跌資料/);
  assert.match((await run(async () => ({ ok: false, status: 429 }), 'landing')).trendsSection.innerHTML, /rails-retry/);
});

test('上一塊超過 8 秒沒回來就放行下面的；重試時重新計時，使用者移到別處就不搶焦點', async () => {
  let answer; const p = page(movers, () => new Promise((_, no) => { answer = no }));
  const timers = p.timers.filter(x => x.ms === 8000); assert.equal(timers.length, 2, '排行與漲跌榜各自計時');
  assert.ok(!p.shopRankSection.classList.contains('no-hold')); timers.forEach(x => x.fn());
  assert.ok(isLoading(p.shopRankSection) && p.shopRankSection.classList.contains('no-hold'));
  answer(new Error('down')); await flush();
  assert.match(p.shopRankSection.innerHTML, /rails-retry/); assert.ok(!isLoading(p.shopRankSection));
  p.window.renderShopRank(); assert.equal(p.calls.length, 1, '重畫頁面不會自己重抓');
  p.shopRankSection.retry.click(); assert.ok(isLoading(p.shopRankSection) && !p.shopRankSection.classList.contains('no-hold'));
  p.document.activeElement = {}; answer(new Error('down')); await flush(); assert.equal(p.shopRankSection.focused, 0);
  p.document.activeElement = p.body; p.shopRankSection.retry.click(); answer(new Error('down')); await flush(); assert.equal(p.shopRankSection.focused, 1);
});

test('滿 8 秒但頁面捲得動：等使用者往下捲才放行', () => {
  const p = page(movers, () => new Promise(() => {})), waiting = [];
  p.document.documentElement = { scrollHeight: 1600 }; p.window.scrollY = 0; p.window.addEventListener = (type, fn) => { assert.equal(type, 'scroll'); waiting.push(fn) };
  p.timers.filter(x => x.ms === 8000).forEach(x => x.fn());
  assert.ok(!p.shopRankSection.classList.contains('no-hold')); waiting.forEach(fn => fn()); assert.ok(p.shopRankSection.classList.contains('no-hold'));
});

test('首繪就有行情三塊與載入狀態，上一塊沒定案前下面的不排進版面', () => {
  for (const id of ['shopRankSection', 'trendsSection', 'eventsSection']) {
    const tag = html.match(new RegExp(`<section[^>]*id="${id}"[^>]*>`))[0];
    assert.match(tag, /is-loading/); assert.doesNotMatch(tag, / hidden/);
  }
  assert.match(v2, /:is\(#shopRankSection,#trendsSection\)\.is-loading\{min-height:100dvh\}/);
  assert.match(v2, /#shopRankSection\.is-loading:not\(\.no-hold\)~#trendsSection,/);
  assert.match(v2, /#main:has\(>:is\(#shopRankSection,#trendsSection,#eventsSection\)\.is-loading\) \.brand-footer\{display:none\}/);
  assert.match(v2, /320px;grid-template-rows:auto auto 1fr;/, '時事欄較高時左欄兩塊之間不留空白');
  assert.doesNotMatch(v2, /\.shop-rank\{min-height:380px\}/, '只有一兩張卡時不留空白');
  assert.match(ui, /function renderPublicTrends\(\)\{\n[^\n]*\n  section\.classList\.remove\('is-loading'\)/);
});

test('卡牆：首繪照實際尺寸預留，沒有系列框的頁面一開始就不留，沒有卡時不留大片空白', () => {
  const boot = html.match(/<script id="wallHold">([^]*?)<\/script>/)[1];
  const held = search => { let on = true; vm.runInNewContext(boot, { location: { search }, document: { documentElement: { classList: { add: x => { if (x === 'cs-no-hold-panel') on = false } } } } }); return on };
  assert.deepEqual(['?game=pokemon', '?game=pokemon&series=x', '?game=pokemon&view=all', '?game=pokemon&q=x'].map(held), [true, true, false, false]);
  assert.match(html, /function clearProduct\(\)\{[^\n]*classList\?\.add\('cs-no-hold-panel'\)\}/);
  assert.match(layout, /#cardTools:not\(:has\(#cardToolRow\)\)\{box-sizing:border-box;height:44px/);
  assert.doesNotMatch(layout, /#cardTools\{min-height:(?:249|329)px|#cards\{min-height:/);
  assert.match(layout, /#cards:empty\{min-height:100dvh\}/, '等目錄時「載入更多」不會跑到最上面');
  assert.doesNotMatch(archive, /#cardsSection>\.title\{min-height:0/, '別再蓋掉預留高度');
  assert.doesNotMatch(layout, /:has\([^{]*:has\(/, ':has 不能包 :has，整條規則會失效');
  assert.match(layout, /#main:has\(#cards:empty,#cards>\.sk-card\) :is\(\.feature-tour,\.brand-footer\)\{display:none\}/);
});
