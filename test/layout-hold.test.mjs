import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// 行情頁與卡牆的版面位移（CLS）：由上往下出現、首繪預留、各種結果都要收乾淨。
const [html, movers, events, layout, v2, archive, ui, showcase] = await Promise.all(['index.html', 'price-movers.js', 'market-events.js', 'catalog-layout.css', 'look-v2.css', 'look-archive.css', 'ui-enhancements.js', 'look-showcase.js'].map(path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')));
const flush = async () => { for (let i = 0; i < 6; i++) await new Promise(setImmediate) };
const ok = data => ({ ok: true, json: async () => data });

function element(...names) {
  const set = new Set(names), retry = { addEventListener(_, fn) { this.click = fn } };
  return {
    hidden: false, innerHTML: '', retry, box: { top: 100, bottom: 300 }, getBoundingClientRect() { return this.box }, focused: 0, focus() { this.focused++ }, querySelectorAll: () => [],
    classList: { add: x => set.add(x), remove: x => set.delete(x), contains: x => set.has(x), toggle: (x, on) => (on ? set.add(x) : set.delete(x)) },
    querySelector(sel) { return sel === '.rails-retry' && this.innerHTML.includes('rails-retry') ? retry : null },
  };
}
function page(source, reply) {
  const nodes = { shopRankSection: element('is-loading'), trendsSection: element('is-loading'), eventsSection: element('is-loading') }, timers = [], calls = [];
  const body = { dataset: { view: 'market', game: 'all' } }, document = { body, activeElement: body, getElementById: id => nodes[id], querySelector: () => null, querySelectorAll: () => [] };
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

const fire = (p, ms = 8000) => p.timers.filter(x => x.ms === ms).forEach(x => x.fn());
const RANK = { data: { collectedAt: '2026-12-25', games: { pokemon: { high: [{ id: 'x', no: '1', a: 100 }] } } } };

test('上一塊超過 8 秒沒回來：同一刻換成精簡的重試訊息再放行；重試時重新計時，使用者移到別處就不搶焦點', async () => {
  let answer; const p = page(movers, () => new Promise((_, no) => { answer = no }));
  assert.equal(p.timers.filter(x => x.ms === 8000).length, 2, '排行與漲跌榜各自計時');
  assert.ok(isLoading(p.shopRankSection)); fire(p);
  assert.match(p.shopRankSection.innerHTML, /讀得比較久[\s\S]*rails-retry/); assert.ok(!isLoading(p.shopRankSection), '放行時就定下高度，不再佔一整屏');
  p.window.renderShopRank(); assert.equal(p.calls.length, 1, '重畫頁面不會自己重抓');
  p.shopRankSection.retry.click(); assert.ok(isLoading(p.shopRankSection)); assert.equal(p.calls.length, 2);
  p.document.activeElement = {}; answer(new Error('down')); await flush(); assert.equal(p.shopRankSection.focused, 0);
  assert.match(p.shopRankSection.innerHTML, /暫時讀不到/);
  p.document.activeElement = p.body; p.shopRankSection.retry.click(); answer(new Error('down')); await flush(); assert.equal(p.shopRankSection.focused, 1);
});

test('放行後才到的排行：看得到就不換，按重試立刻用；還在畫面下方就直接換上', async () => {
  for (const [box, shown] of [[{ top: 100, bottom: 300 }, false], [{ top: -400, bottom: -200 }, false], [{ top: 900, bottom: 1100 }, true]]) {
    let answer; const p = page(movers, () => new Promise(yes => { answer = yes })); fire(p); p.shopRankSection.box = box;
    answer(ok(RANK)); await flush();
    assert.equal(p.shopRankSection.innerHTML.includes('class="shop-rank"'), shown);
    if (!shown) { p.shopRankSection.retry.click(); await flush(); assert.equal(p.calls.length, 1, '資料已經到了，不用重抓'); assert.match(p.shopRankSection.innerHTML, /class="shop-rank"/) }
  }
});

test('重試後，舊請求晚到的失敗或資料都不算', async () => {
  const answers = [], p = page(movers, () => new Promise((yes, no) => answers.push({ yes, no }))); fire(p);
  p.shopRankSection.retry.click(); answers[0].no(new Error('old')); await flush();
  assert.ok(isLoading(p.shopRankSection)); answers[1].yes(ok(RANK)); await flush();
  assert.match(p.shopRankSection.innerHTML, /class="shop-rank"/); fire(p); assert.match(p.shopRankSection.innerHTML, /class="shop-rank"/, '計時器已清掉');
});

test('漲跌榜放行後才輪到它請求或晚到，都不會自己變回讀取中', async () => {
  let answer; const p = page(movers, url => (url.includes('price-movers') ? new Promise(yes => { answer = yes }) : new Promise(() => {}))); fire(p);
  const done = p.window.renderPriceMovers(p.trendsSection); assert.ok(!isLoading(p.trendsSection));
  answer(ok({ data: { up: [], down: [] } })); await done; assert.match(p.trendsSection.innerHTML, /讀得比較久/);
  p.trendsSection.retry.click(); await flush(); assert.match(p.trendsSection.innerHTML, /目前沒有近期的參考價漲跌資料/);
});

test('滿 8 秒但頁面捲得動：等使用者往下捲才放行；離開行情頁時捲動不算，放行後不留監聽', () => {
  const p = page(movers, () => new Promise(() => {})), waiting = new Set();
  p.document.documentElement = { scrollHeight: 1600 }; p.window.scrollY = 0;
  p.window.addEventListener = (type, fn) => { assert.equal(type, 'scroll'); waiting.add(fn) }; p.window.removeEventListener = (_, fn) => waiting.delete(fn);
  const scroll = () => [...waiting].forEach(fn => fn());
  fire(p); assert.ok(isLoading(p.shopRankSection)); assert.equal(waiting.size, 2);
  p.body.dataset.view = 'landing'; scroll(); assert.ok(isLoading(p.shopRankSection));
  p.body.dataset.view = 'market'; scroll(); assert.ok(!isLoading(p.shopRankSection)); assert.equal(waiting.size, 0);
});

test('時事也會放行：很久沒回來就給重試，頁尾不會一直藏著；重試後照常畫出', async () => {
  let n = 0; const p = page(`${movers}\n${events}`, url => (url.includes('events') && ++n > 1 ? ok({ data: [{ date: '2026-12-01', game: 'pokemon', title: '新彈', source: 's' }] }) : new Promise(() => {})));
  fire(p); assert.match(p.eventsSection.innerHTML, /讀得比較久/); assert.ok(!isLoading(p.eventsSection));
  p.eventsSection.retry.click(); await flush(); assert.match(p.eventsSection.innerHTML, /新彈/);
});

test('首繪就有行情三塊與載入狀態，上一塊沒定案前下面的不排進版面', () => {
  for (const id of ['shopRankSection', 'trendsSection', 'eventsSection']) {
    const tag = html.match(new RegExp(`<section[^>]*id="${id}"[^>]*>`))[0];
    assert.match(tag, /is-loading/); assert.doesNotMatch(tag, / hidden/);
  }
  assert.match(v2, /:is\(#shopRankSection,#trendsSection\)\.is-loading\{min-height:100dvh\}/);
  assert.match(v2, /#shopRankSection\.is-loading~#trendsSection,/);
  assert.match(v2, /:is\(#shopRankSection,#trendsSection,#eventsSection\)\.is-loading~\.brand-footer\{display:none\}/);
  assert.match(v2, /320px;grid-template-rows:auto auto 1fr;/, '時事欄較高時左欄兩塊之間不留空白');
  assert.doesNotMatch(v2, /\.shop-rank\{min-height:380px\}/, '只有一兩張卡時不留空白');
  assert.match(ui, /function renderPublicTrends\(\)\{\n[^\n]*\n  section\.classList\.remove\('is-loading'\)/);
});

test('卡牆：首繪照實際尺寸預留，沒有系列框的頁面一開始就不留，沒有卡時不留大片空白', () => {
  const boot = html.match(/<script id="wallHold">([^]*?)<\/script>/)[1];
  const held = search => { let on = true; vm.runInNewContext(boot, { location: { search }, document: { documentElement: { classList: { add: x => { if (x === 'cs-no-hold-panel') on = false } } } } }); return on };
  assert.deepEqual(['?game=pokemon', '?game=pokemon&series=x', '?game=pokemon&view=all', '?game=pokemon&q=x'].map(held), [true, true, false, false]);
  assert.match(showcase, /dataset\.view==='game'&&window\.catalogLoad!=='ready'\)\{if\(!\$\('#cards'\)\?\.firstChild\)window\.setCardDisplayState\?\.\('loading'[^\n]*return\}/, '目錄還沒回來時不撤預留，改放骨架');
  assert.match(html, /get\('\/api\/catalog\?jpwall=1',fetchTimeoutOpts\(\)\)/, '目錄不會無限等');
  assert.match(html, /function clearProduct\(\)\{[^\n]*classList\?\.add\('cs-no-hold-panel'\)\}/);
  assert.match(layout, /#cardTools:not\(:has\(#cardToolRow\)\)\{box-sizing:border-box;height:44px/);
  assert.doesNotMatch(layout, /#cardTools\{min-height:(?:249|329)px|#cards\{min-height:/);
  assert.match(layout, /#cards:empty\{min-height:100dvh\}/, '等目錄時「載入更多」不會跑到最上面');
  assert.doesNotMatch(archive, /#cardsSection>\.title\{min-height:0/, '別再蓋掉預留高度');
  assert.doesNotMatch(layout, /:has\([^{]*:has\(/, ':has 不能包 :has，整條規則會失效');
  assert.doesNotMatch(layout, /:has\(#cards(?=[:>])/);
  assert.match(layout, /#cardsSection\.wall-wait~:is\(\.feature-tour,\.brand-footer\)\{visibility:hidden\}/, '等待時隱藏頁尾，保留原本的位置');
  assert.match(layout, /#cardsSection\.wall-empty~\.brand-footer\{visibility:hidden\}/);
});

test('卡牆清空或換成骨架時隱藏頁尾，完成或出現重試時恢復', () => {
  const section = element();
  const skeleton = {};
  const cards = {
    parentElement: section,
    firstElementChild: null,
    querySelector: selector => selector === '.sk-card' && cards.firstElementChild === skeleton ? skeleton : null,
  };
  let changed;
  class MutationObserver {
    constructor(callback) { changed = callback }
    observe(target, options) {
      assert.equal(target, cards);
      assert.equal(options.childList, true);
    }
  }
  const script = html.match(/<script id="wallState">([\s\S]*?)<\/script>/);
  assert.ok(script);
  vm.runInNewContext(script[1], { document: { getElementById: id => id === 'cards' ? cards : null }, MutationObserver });
  const state = () => ['wall-empty', 'wall-wait'].map(name => section.classList.contains(name));
  assert.deepEqual(state(), [true, true]);
  for (const [child, expected] of [[skeleton, [false, true]], [{}, [false, false]], [null, [true, true]], [{}, [false, false]]]) {
    cards.firstElementChild = child;
    changed();
    assert.deepEqual(state(), expected);
  }
});

function wall(catalogLoad) {
  const root = new Set(['cs-no-hold-panel']), log = [], nodes = { loadMore: { style: {} }, selectedProduct: { innerHTML: '舊系列' }, cardsTitle: { textContent: '寶可夢 全部卡片' }, cardsMeta: { textContent: '144 張' } };
  const cut = (from, to) => { const at = html.indexOf(from); return html.slice(at, html.indexOf(to, at)) };
  const context = vm.createContext({ window: { catalogLoad, openLatestSeries: async () => { log.push('latest'); return true } }, document: { documentElement: { classList: { add: x => root.add(x), remove: x => root.delete(x) } } }, $: id => nodes[id], t: x => x,
    C: { series: [] }, game: 'pokemon', browse: {}, clearProduct() { context.browse = {}; root.add('cs-no-hold-panel') }, setCardDisplayState: kind => log.push(kind), loadCardsPage: async () => log.push(context.browse.all ? 'all' : `series ${context.browse.seriesId}`), announceBrowse() {},
    render: () => log.push('render'), channels: () => log.push('channels'), productCategories() {}, series() {}, activeSearch: { q: 'mew' }, rows: ['舊卡'], notice: 'error', cards(rows) { context.rows = rows }, setNoticeState(kind) { context.notice = kind }, showApplied() {}, syncCardsMode() {}, cardsHeading: () => `${context.game} 卡片` });
  vm.runInContext(cut('const hasCatalogSeries=', '// Heading and mode button') + cut('function catalogArrived(', '\n'), context);
  return { context, root, log, nodes, run: code => vm.runInContext(code, context) };
}

test('目錄還在路上就點遊戲：先放骨架並重新預留，不載全部卡片；失敗過就重新載入，不退回全部卡片', async () => {
  const w = wall('loading'); await w.run("loadGameCards('pokemon')");
  assert.deepEqual(w.log, ['loading']); assert.ok(!w.root.has('cs-no-hold-panel')); assert.equal(w.nodes.selectedProduct.innerHTML, '');
  assert.deepEqual([[...w.context.rows], w.nodes.cardsTitle.textContent, w.context.notice, w.context.activeSearch], [[], 'pokemon 卡片', 'ready', null], '上一頁的卡、標題、提示和搜尋都清掉');
  w.context.window.catalogLoad = 'ready'; w.context.C.series.push({ id: 'a', game: 'pokemon' }); await w.run("loadGameCards('pokemon')");
  assert.deepEqual(w.log, ['loading', 'latest']);
  const down = wall('error'); down.context.window.reloadCatalog = () => { down.log.push('reload'); down.context.window.catalogLoad = 'loading' }; await down.run("loadGameCards('pokemon')"); assert.deepEqual(down.log, ['reload', 'loading']);
  const all = wall('loading'); await all.run("loadGameCards('pokemon',{all:true})"); assert.deepEqual(all.log, ['all'], '使用者要的全部卡片不用等目錄');
});

test('目錄晚到：使用者已經選了系列、商品或全部卡片就只補選單，不重載卡牆', () => {
  for (const [browse, expected] of [[{}, 'render'], [{ all: true }, 'channels'], [{ seriesId: 'b' }, 'channels'], [{ product: {} }, 'channels']]) {
    const w = wall('loading'); w.context.activeSearch = null; w.context.browse = browse; w.run('catalogArrived()'); assert.deepEqual(w.log, [expected]);
  }
  const held = wall('loading'); held.context.window.catalogHeld = () => true; held.run('catalogArrived()'); assert.deepEqual(held.log, [], '還原中的頁面由 navigation-state.js 開系列，不先開預設的再換掉');
});

test('手機的選系列抽屜在遊戲頁固定高度：開著時目錄晚到不會長高', () => {
  assert.match(v2, /@media \(max-width:760px\)\{\n  #sideNav\{[^}]*max-height:min\(86dvh,680px\)[^}]*\}\n[^\n]*\n  body\[data-view="game"\] #sideNav\{height:min\(86dvh,680px\)\}/);
});

test('目錄失敗比頁面腳本先到：等腳本就緒才顯示錯誤，頁尾不會露出來又被推走', () => {
  assert.match(html, /\.catch\(async error=>\{[^\n]*?readyState==='loading'\)await new Promise\([^\n]*?'DOMContentLoaded'[^\n]*?catalogLoad='error'/);
});

test('目錄失敗的提示浮在頁面下方，不插進版面把整頁往下推；下一個提示恢復原本位置', () => {
  assert.match(html, /setNoticeState\(kind,text,retry\);[^\n]*?\$\('notice'\)\.dataset\.float=''/);
  assert.match(html, /if\(!all\)document\.documentElement\?\.classList\.add\('cs-tools-ready'\);[^\n]*?const wall=!all&&/, '全部卡片失敗時不提早露出工具列，也不佔卡牆');
  assert.match(html, /notice\.dataset\.state=kind;delete notice\.dataset\.float;/);
  assert.match(layout, /\.notice:is\(\[data-state="loading"\],\[data-float\]\)\{position:fixed/);
});

test('目錄失敗後頁面才畫好：失敗提示和重試鈕留著；重試中換成載入中，又失敗再放回來，成功後消失', async () => {
  const cut = (from, to) => { const at = html.indexOf(from); assert.ok(at >= 0, from); return html.slice(at, html.indexOf(to, at)) };
  const nodes = Object.fromEntries(['notice', 'moreNotice', 'loadMore', 'cards'].map(id => [id, { dataset: {}, style: {}, classList: {}, setAttribute() {} }])), answers = [];
  const context = vm.createContext({ $: id => nodes[id], e: x => x, t: x => x, failText: (prefix, error) => prefix + error.message, fetchTimeoutOpts() {}, URLSearchParams, location: { search: '' }, C: {}, activeSearch: null, browse: {}, currentCardRows: [], updateStatus() {}, catalogArrived() {},
    document: { readyState: 'complete', body: { dataset: { view: 'landing' } } }, setCardDisplayState: kind => { nodes.cards.kind = kind }, get: () => answers.shift() ? Promise.resolve({ data: {} }) : Promise.reject(Error('503')) });
  context.window = context;
  vm.runInContext(cut('function setNoticeState(', '\n// 斷線') + '\nlet catalogState,catalogError;' + cut('let catalogNotice=false;', 'window.reloadCatalog=loadCatalog;'), context);
  const settle = () => new Promise(resolve => setTimeout(resolve)), painted = () => vm.runInContext("setNoticeState('ready','')", context), notice = nodes.notice;
  const alerting = when => { assert.equal(notice.style.display, 'block', when); assert.match(notice.innerHTML, /503.*data-action="retry"/, when); assert.equal(notice.dataset.float, '', '浮在下方，不推版面') };
  answers.push(false, false, true);
  vm.runInContext('loadCatalog()', context); await settle(); painted(); alerting('頁面畫好後');
  notice.retry(); assert.equal(notice.dataset.state, 'loading'); painted(); assert.equal(notice.style.display, 'none', '重試中不放回舊的失敗');
  await settle(); painted(); alerting('又失敗');
  notice.retry(); await settle(); painted(); assert.equal(notice.style.display, 'none', '成功後消失');
  // 搜尋「沒查完整」的提示共用同一個位置：目錄失敗、恢復都不能蓋掉它；換下一次搜尋時，目錄的失敗提示才放回來。
  const partial = () => vm.runInContext("activeSearch={restart(){}};currentCardRows=[{id:'a'}];setNoticeState('info','沒查完整',activeSearch.restart)", context), kept = when => { assert.match(notice.innerHTML, /沒查完整.*data-action="retry"/, when); assert.equal(notice.style.display, 'block', when) };
  partial(); answers.push(false, false, true); vm.runInContext('loadCatalog()', context); await settle(); kept('目錄較晚失敗');
  vm.runInContext('activeSearch={}', context); painted(); alerting('下一次搜尋');
  notice.retry(); partial(); await settle(); kept('重試目錄又失敗');
  vm.runInContext('loadCatalog()', context); await settle(); kept('目錄恢復');
  vm.runInContext('activeSearch=null;currentCardRows=[]', context); painted(); assert.equal(notice.style.display, 'none');
  context.document.body.dataset.view = 'game'; vm.runInContext('loadCatalog()', context); await settle(); painted();
  assert.deepEqual([nodes.cards.kind, notice.style.display], ['error', 'none'], '遊戲頁寫在卡牆裡，不重複提示');
});
