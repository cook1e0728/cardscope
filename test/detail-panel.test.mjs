import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// 重新設計階段 4（docs/REDESIGN_PLAN.md 第 6 節「側板要解的五件事」）：兩段顯示（卡牆資料先畫、價格後到）、過期答案丟棄、
// 開關時卡牆上正在看的那張不跳位置、卡牆標記與「n / 共」、桌機／手機的模式切換。焦點、歷史、方向鍵各在 dialog-focus／navigation-state／detail-tabs 測試。
const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const [html, ui, css] = await Promise.all(['index.html', 'ui-enhancements.js', 'look-v2.css'].map(read));
const appSource = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n').split('async function init()')[0];
const between = (from, to) => { const start = ui.indexOf(from), end = ui.indexOf(to, start); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return ui.slice(start, end); };

// 最小假 DOM：節點記下 innerHTML、屬性與 class；querySelector 對同一個選擇器回傳同一個子節點（deep），讓價格區塊（[data-price-body]）可以被檢查。
function makeDom() {
  const byId = new Map();
  const node = (id = '') => {
    const kids = new Map(), attrs = new Map(), classes = new Set();
    const n = {
      id, value: 'all', innerHTML: '', textContent: '', style: { setProperty() {} }, dataset: {}, children: [], hidden: false, disabled: false, isConnected: true, open: false,
      parentElement: { style: { setProperty() {} }, classList: { contains: () => true, toggle() {}, add() {}, remove() {} }, querySelector: () => ({}), querySelectorAll: () => [] },
      classList: { toggle() {}, add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
      setAttribute: (name, value) => attrs.set(name, String(value)), removeAttribute: name => attrs.delete(name), getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
      append() {}, prepend() {}, before() {}, after() {}, remove() {}, insertAdjacentElement() {}, appendChild: child => child, focus() {}, click() {}, scrollIntoView() {}, closest: () => null, contains: () => false, replaceChildren() {},
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 }), addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [],
      querySelector(selector) { if (!kids.has(selector)) kids.set(selector, node()); return kids.get(selector) }
    };
    if (id) byId.set(id, n);
    return n;
  };
  for (const id of ['browseRegion', 'channels', 'productCategories', 'series', 'selectedProduct', 'cardsTitle', 'cardsMeta', 'cardTools', 'cards', 'loadMore', 'filterSummary', 'rarityFilter', 'priceFilter', 'cardSort', 'notice', 'modal', 'detail', 'status', 'detailPos']) node(id);
  const body = node('body'), head = node('head');
  const document = { body, head, title: '', activeElement: null, getElementById: id => byId.get(id) || null, createElement: () => node(), createElementNS: () => node(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  return { document, node, byId };
}

function harness({ fetch, shop = null, mode = 'panel', tiles = () => [], scrollBy = () => {} }) {
  const dom = makeDom();
  dom.document.querySelectorAll = selector => (selector === '#cards .card-open-hit' ? tiles() : []);
  const context = vm.createContext({
    document: dom.document, console, fetch: url => (/\/related$/.test(url) ? Promise.resolve(json([])) : /snkrdunk-prices/.test(url) ? Promise.resolve(json(shop)) : /exchange-rates/.test(url) ? Promise.resolve(json({ rates: { USD: 32, JPY: .2 } })) : fetch(url)),
    matchMedia: query => ({ matches: query === '(min-width:1200px) and (min-height:600px)' ? mode === 'wide' : query === '(min-width:1000px) and (min-height:501px)' ? mode === 'panel' || mode === 'wide' : false, addEventListener() {} }),
    setTimeout: () => 1, clearTimeout() {}, Blob, URL, URLSearchParams,
    localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, innerWidth: mode === 'wide' ? 1440 : mode === 'panel' ? 1080 : 375, innerHeight: 900, scrollBy, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, confirm: () => true, location: { origin: 'http://localhost', search: '' }
  });
  context.window = context;
  vm.runInContext(appSource, context);
  vm.runInContext(ui, context);
  vm.runInContext("C={games:[{id:'pokemon',nameZh:'寶可夢'}],series:[],cards:[]};game='pokemon'", context);
  return { ...dom, context, run: code => vm.runInContext(code, context) };
}

const deferred = () => { let resolve, reject; const promise = new Promise((ok, no) => { resolve = ok; reject = no }); return { promise, resolve, reject } };
const tick = () => new Promise(resolve => setImmediate(resolve));
const cardOf = (id, nameZh) => ({ id, game: 'pokemon', region: 'JP', language: 'ja', nameZh, nameJa: `${nameZh}ja`, officialCardNumber: '001', rarity: 'R', imageUrl: '', printings: [{ id: 1, cardId: id, region: 'JP', language: 'ja', localSetCode: 'S1', localCardNumber: '001', rarity: 'R' }] });
const json = data => ({ ok: true, json: async () => ({ data }) });
const emptyMarket = json({ records: [], meta: {} });

test('兩段顯示：先畫卡牆已有的資料（不標整頁忙碌）、卡片 API 回來補版本與價格區塊（只有它標忙碌）、市場資料回來只填價格區塊', async () => {
  const card = deferred(), market = deferred();
  const h = harness({ fetch: url => (/\/market$/.test(url) ? market.promise : card.promise) });
  h.run("currentCardRows=[{id:'a',game:'pokemon',region:'JP',nameZh:'卡甲',nameJa:'甲j',officialCardNumber:'001',rarity:'R',printings:[]}]");
  const detail = h.byId.get('detail'), pending = h.run('openCard("a")');
  // ① 同步畫出：卡名、卡號來自卡牆；還沒有版本與價格
  assert.match(detail.innerHTML, /detail-preview/);
  assert.match(detail.innerHTML, /卡甲/);
  assert.doesNotMatch(detail.innerHTML, /dpanel-more|data-price-body/);
  assert.equal(detail.getAttribute('aria-busy'), null, '整個詳細頁沒有在忙，只有載入中的區塊才標 aria-busy');
  assert.equal(h.byId.get('modal').classList.contains('open'), true);
  // ② 卡片 API 回來
  card.resolve(json(cardOf('a', '卡甲')));
  await tick();
  assert.doesNotMatch(detail.innerHTML, /detail-preview/);
  assert.match(detail.innerHTML, /dpanel-more/);
  assert.match(detail.innerHTML, /<div data-price-body aria-busy="true"><p class="state" role="status">正在讀取價格…<\/p><\/div>/, '價格區塊顯示載入中，並只在這塊標 aria-busy');
  assert.equal(detail.getAttribute('aria-busy'), null);
  // ③ 市場資料回來
  market.resolve(emptyMarket);
  await pending;
  const body = detail.querySelector('[data-price-body]');
  assert.match(body.innerHTML, /dpanel-trend/);
  assert.equal(body.getAttribute('aria-busy'), null, '價格畫好了才拿掉價格區塊的忙碌標記');
});

test('行情服務失敗只影響價格區塊：卡片資料與版本照常顯示，價格區塊說明暫時讀不到', async () => {
  const h = harness({ fetch: url => (/\/market$/.test(url) ? Promise.reject(new Error('down')) : Promise.resolve(json(cardOf('a', '卡甲')))) });
  await h.run('openCard("a")');
  const detail = h.byId.get('detail'), body = detail.querySelector('[data-price-body]');
  assert.match(detail.innerHTML, /dpanel-more/);
  assert.match(body.innerHTML, /行情服務暫時無法回應/);
  assert.equal(body.getAttribute('aria-busy'), null);
});

test('過期的答案丟棄：先點 a 再點 b，a 比較晚回來也不能蓋掉 b', async () => {
  const gates = { a: { card: deferred(), market: deferred() }, b: { card: deferred(), market: deferred() } };
  const h = harness({ fetch: url => gates[decodeURIComponent(url.match(/cards\/([^/?]+)/)[1])][/\/market$/.test(url) ? 'market' : 'card'].promise });
  const detail = h.byId.get('detail'), first = h.run('openCard("a")'), second = h.run('openCard("b")');
  gates.b.card.resolve(json(cardOf('b', '卡乙')));
  gates.b.market.resolve(emptyMarket);
  await second;
  const shown = detail.innerHTML;
  assert.match(shown, /卡乙/);
  // a 的卡片資料與市場資料晚到
  gates.a.card.resolve(json(cardOf('a', '卡甲')));
  gates.a.market.resolve(emptyMarket);
  await first;
  assert.equal(detail.innerHTML, shown, 'a 的晚到答案整個丟掉');
  assert.equal(h.run('activeDetailCardId'), 'b');
});

test('過期的答案丟棄：卡片資料先回來、市場資料等到使用者換卡才回來，價格不會寫進新的卡', async () => {
  const gates = { a: { card: deferred(), market: deferred() }, b: { card: deferred(), market: deferred() } };
  const h = harness({ fetch: url => gates[decodeURIComponent(url.match(/cards\/([^/?]+)/)[1])][/\/market$/.test(url) ? 'market' : 'card'].promise });
  const detail = h.byId.get('detail'), first = h.run('openCard("a")');
  gates.a.card.resolve(json(cardOf('a', '卡甲')));
  await tick();
  const second = h.run('openCard("b")');
  gates.b.card.resolve(json(cardOf('b', '卡乙')));
  await tick();
  const body = detail.querySelector('[data-price-body]');
  body.innerHTML = '(b 的價格區塊，等待中)';
  gates.a.market.resolve(json({ records: [{ provider: 'Cardmarket', priceType: 'market', currency: 'EUR', amount: 99 }], meta: {} }));
  await first;
  assert.equal(body.innerHTML, '(b 的價格區塊，等待中)', 'a 的價格不寫進 b 的區塊');
  gates.b.market.resolve(emptyMarket);
  await second;
  assert.match(body.innerHTML, /dpanel-trend/);
});

test('關閉也作廢還在路上的請求：關掉之後晚到的答案不會把詳細頁重新畫出來', async () => {
  const card = deferred();
  const h = harness({ fetch: () => card.promise });
  const detail = h.byId.get('detail'), pending = h.run('openCard("a")');
  assert.equal(h.byId.get('modal').classList.contains('open'), true);
  h.run('window.closeCardDetail()');
  assert.equal(h.byId.get('modal').classList.contains('open'), false);
  assert.equal(h.run('activeDetailCardId'), null);
  const before = detail.innerHTML;
  card.resolve(json(cardOf('a', '卡甲')));
  await pending;
  assert.equal(detail.innerHTML, before);
  assert.equal(h.byId.get('modal').classList.contains('open'), false, '不會自己再打開');
});

test('版本切換：舊內容保留並只變淡（aria-busy），新內容換上或失敗時標記拿掉', async () => {
  const first = deferred(), second = deferred();
  const queue = [first, second];
  const h = harness({ fetch: url => (/\/market$/.test(url) ? Promise.resolve(emptyMarket) : queue.shift().promise) });
  const detail = h.byId.get('detail'), opening = h.run('openCard("a")');
  first.resolve(json(cardOf('a', '卡甲')));
  await opening;
  const shown = detail.innerHTML;
  detail.scrollTop = 240;
  const switching = h.run('openCard("t",{keepPosition:true})');
  assert.equal(detail.innerHTML, shown, '換版本時不閃回骨架');
  assert.equal(detail.getAttribute('aria-busy'), 'true');
  second.resolve(json(cardOf('t', '卡甲台版')));
  await switching;
  assert.equal(detail.getAttribute('aria-busy'), null);
  assert.equal(h.byId.get('modal').classList.contains('open'), true, '換版本時對話框保持開啟');
  assert.equal(detail.scrollTop, 240, '換版本時保留捲動位置');
  assert.match(detail.innerHTML, /卡甲台版/);
});

test('開關側板時卡牆上正在看的那張不跳位置：量前後差距，把差距捲回去', () => {
  const scrolls = [];
  let top = 300;
  const tile = { isConnected: true, getBoundingClientRect: () => ({ top, bottom: top + 200 }), closest: () => tile };
  const hit = { dataset: { cardOpen: 'a' }, closest: () => tile };
  const h = harness({ fetch: () => deferred().promise, tiles: () => [hit], scrollBy: arg => scrolls.push(arg) });
  // 開側板：欄數 6→4，這張卡被擠到下面 180px
  h.run("holdPlace('a',()=>{})");
  assert.equal(scrolls.length, 0, '沒有位移就不捲');
  h.context.__move = () => { top += 180 };
  h.run("holdPlace('a',()=>__move())");
  assert.equal(JSON.stringify(scrolls), JSON.stringify([{ top: 180, behavior: 'instant' }]),'卡掉到下面多少，就捲下去多少，這張卡留在原處');
  // 不在畫面內的卡不補償（沒有東西需要留在原處）
  top = 2000;
  h.run("holdPlace('a',()=>__move())");
  assert.equal(scrolls.length, 1);
  // 沒有對應卡牆資料（網址直開）
  h.run("holdPlace('zzz',()=>{})");
  h.run('holdPlace(null,()=>{})');
  assert.equal(scrolls.length, 1);
  assert.match(ui, /openCard=async function[^]*?if\(!\$\('modal'\)\.classList\.contains\('open'\)\)holdPlace\(id,\(\)=>\$\('modal'\)\.classList\.add\('open'\)\)/, '開啟時量');
  assert.match(ui, /window\.closeCardDetail=function\(\)\{\s*\/\/[^\n]*\n\s*if\(\$\('cardZoom'\)\?\.classList\.contains\('open'\)\)closeCardZoom\(\);\s*if\(\$\('stripShowcase'\)\?\.classList\.contains\('open'\)\)closeStripShowcase\(\{restoreFocus:false\}\);/, '詳細頁關閉時一併關掉放大卡圖與異圖展示，返回鍵不留下蓋住畫面的覆蓋層');
  assert.match(ui, /window\.closeCardDetail=function\(\)\{[^]*?holdPlace\(activeDetailCardId,\(\)=>\{\$\('modal'\)\.classList\.remove\('open'\)\}\)/, '關閉時量');
});

test('卡牆標記：目前開著的那張有 aria-current，上一張／下一張的位置與可用狀態跟著換', () => {
  const attrs = new Map(), hits = ['a', 'b', 'c'].map(id => ({ dataset: { cardOpen: id }, setAttribute: (name, value) => attrs.set(id, `${name}=${value}`), removeAttribute: () => attrs.delete(id) }));
  const buttons = [{ disabled: true }, { disabled: true }];
  const h = harness({ fetch: () => deferred().promise, tiles: () => hits });
  h.context.document.querySelectorAll = selector => (selector === '#cards .card-open-hit' ? hits : selector === '#modal [data-card-step]' ? buttons : []);
  h.run("currentCardRows=[{id:'a'},{id:'b'},{id:'c'}];activeDetailCardId='b';syncWall()");
  assert.equal(h.byId.get('detailPos').textContent, '2 / 3');
  assert.deepEqual([...attrs], [['b', 'aria-current=true']], '只有 b 標示目前');
  assert.deepEqual(buttons.map(button => button.disabled), [false, false]);
  h.run("currentCardRows=[{id:'a'}];activeDetailCardId='a';syncWall()");
  assert.deepEqual(buttons.map(button => button.disabled), [true, true], '只有一張卡就沒有上一張／下一張');
  assert.deepEqual(buttons.map(button => button.hidden), [true, true], '沒得翻就整顆藏起來');
  h.run("activeDetailCardId=null;syncWall()");
  assert.equal(h.byId.get('detailPos').textContent, '');
  assert.equal(attrs.size, 0, '關閉後標記全部拿掉');
});

test('詳細頁模式（桌機 panel／手機 page）：由視窗尺寸決定，切換時 role 與 aria-modal 跟著換；寬螢幕也是側板，不再置中蓋住卡牆', () => {
  for (const [mode, expected] of [['wide', 'panel'], ['panel', 'panel'], ['page', 'page']]) {
    const h = harness({ fetch: () => deferred().promise, mode });
    assert.equal(h.run('window.detailMode()'), expected);
    assert.equal(h.byId.get('modal').dataset.mode, expected);
    const dialog = h.byId.get('modal').querySelector('.dialog');
    assert.equal(dialog.getAttribute('role'), expected === 'panel' ? 'complementary' : 'dialog', '側板是補充區塊；只有手機全螢幕是 dialog');
    assert.equal(dialog.getAttribute('aria-modal'), expected === 'panel' ? null : 'true');
    assert.equal(h.byId.get('modal').getAttribute('role'), null, '外層 #modal 不再重複一層 dialog');
  }
  // 視窗跨過斷點時即時切換 panel / page，並同步呼叫 syncDialogFocus
  const dom = makeDom();
  const mqState = { panel: false };
  const mqListeners = [];
  let focusSynced = 0;
  dom.byId.get('modal').syncDialogFocus = () => { focusSynced++; };
  const ctx = vm.createContext({
    document: dom.document, console, fetch: () => deferred().promise,
    matchMedia: query => ({
      get matches() { return query === '(min-width:1000px) and (min-height:501px)' ? mqState.panel : false; },
      addEventListener: (_ev, fn) => mqListeners.push(fn)
    }),
    setTimeout: () => 1, clearTimeout() {}, Blob, URL, URLSearchParams,
    localStorage: { getItem: () => null, setItem() {} }, addEventListener() {}, innerWidth: 375, innerHeight: 800,
    scrollBy() {}, requestAnimationFrame: () => 0, cancelAnimationFrame() {}, confirm: () => true, location: { origin: 'http://localhost', search: '' }
  });
  ctx.window = ctx;
  vm.runInContext(appSource, ctx);
  vm.runInContext(ui, ctx);
  const modal = dom.byId.get('modal'), dialog = modal.querySelector('.dialog');
  assert.equal(ctx.detailMode(), 'page');
  mqState.panel = true; mqListeners.forEach(fn => fn());
  assert.equal(ctx.detailMode(), 'panel');
  assert.equal(modal.dataset.mode, 'panel');
  assert.equal(dialog.getAttribute('role'), 'complementary');
  assert.equal(dialog.getAttribute('aria-modal'), null);
  mqState.panel = false; mqListeners.forEach(fn => fn());
  assert.equal(ctx.detailMode(), 'page');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.ok(focusSynced >= 2, '跨過斷點時同步呼叫 syncDialogFocus');

  assert.match(css, /@media \(min-width:1000px\) and \(min-height:501px\)\{\s*html\.look-clean #modal\.open\{display:block;position:fixed;/, '側板用 position:fixed 釘在頂欄下方右側（所有 ≥1000px 桌機）');
  assert.match(css, /@media \(max-width:999px\),\(max-height:500px\)\{\s*html\.look-clean #modal\.open\{padding:0;place-items:stretch/, '矮視窗（≤500px 高，含 200% 縮放）和窄螢幕一樣用全螢幕，不讓側板蓋住卡牆（體檢 HCI-07）');
  assert.match(css, /--panel-w:clamp\(360px,34vw,440px\)/);
  assert.doesNotMatch(ui, /wideQuery/, '不再有置中大視窗模式');
  assert.match(ui, /panelQuery\?\.addEventListener\?\.\('change',syncDetailMode\)/, '視窗跨過 1000px 時即時切換模式');
});

test('寬螢幕（≥1200×600px）：加寬側板、板內兩欄，卡牆留在左邊讓位、系列欄暫時收起', () => {
  const panelBlock = css.match(/@media \(min-width:1000px\) and \(min-height:501px\)\{\s*html\.look-clean #modal\.open([\s\S]*?)\r?\n\}/);
  assert.ok(panelBlock, '有側板媒體查詢區段');
  assert.match(panelBlock[1], /body\[data-side\]:has\(#modal\.open\) #main\{max-width:calc\(var\(--shell-max\) - var\(--side-w\) - var\(--panel-w\)\);margin-right:var\(--panel-w\)\}/, '卡牆只在側板範圍讓出寬度');
  assert.match(panelBlock[1], /grid-template-columns:repeat\(auto-fill,minmax\(140px,1fr\)\)/, '側板範圍欄數自動變少');

  const wideBlock = css.match(/@media \(min-width:1200px\) and \(min-height:600px\)\{([\s\S]*?)\r?\n\}/);
  assert.ok(wideBlock, '有 ≥1200×600 加寬側板區段');
  assert.match(wideBlock[1], /--panel-w:clamp\(700px,56vw,980px\)/, '側板加寬到約 56%');
  assert.match(wideBlock[1], /html:has\(#modal\.open\)\{--side-w:0px\}/, '開板時系列欄讓出位置給卡牆');
  assert.match(wideBlock[1], /#modal \.detail\{grid-template-columns:240px minmax\(0,1fr\);/, '板內兩欄');
  assert.match(wideBlock[1], /#modal \.detail-flow-main \.detail-related\{order:60;/, '你可能有興趣排在主價格後面、走勢前面');
  assert.doesNotMatch(wideBlock[1], /rgba\(20,16,10,\.45\)/, '沒有暗幕');
  assert.doesNotMatch(css, /width:min\(1360px,calc\(100vw - 48px\)\)/, '置中大視窗已移除');

  const visual = ui.indexOf('class="detail-visual"', ui.indexOf('detail-flow" data-ip'));
  assert.ok(visual > 0 && visual < ui.indexOf('class="detail-flow-main"', visual), '卡圖欄先於資料欄：DOM 順序就是 Tab 順序，不用 order 重排');
});

test('動作偏好：reduced-motion／暫停動態時詳細頁不做動畫', () => {
  assert.match(ui, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\|\|document\.documentElement\.hasAttribute\('data-cs-paused'\)\?'auto':'smooth'/, '跳到價格區塊不平滑捲動');
});

test('詳細頁 v3：單一頭條大參考價、無重複 .ptl-mini、三顆資訊膠囊與隱藏麵包屑', async () => {
  assert.match(css, /html\.look-clean #modal #detail>nav\.crumbs\{display:none\}/, '全詳細頁隱藏麵包屑（由系列膠囊取代）');
  assert.match(css, /\.dpanel\.dpanel-more>summary::after\{content:"▾"[^}]*transition:transform/);
  assert.match(css, /\.dpanel\.dpanel-more\[open\]>summary::after\{transform:rotate\(180deg\)\}/);
  assert.match(css, /#detail \.ptl-rec-details>summary::after\{content:"▾"[^}]*transition:transform/);
  assert.match(css, /#detail \.ptl-rec-details\[open\]>summary::after\{transform:rotate\(180deg\)\}/);
  assert.match(css, /\.detail-related \.art-strip \.cap\{[^}]*white-space:nowrap;overflow:hidden;text-overflow:ellipsis\}/, '連圖卡標維持單行省略號');

  const timeline = await read('price-timeline.js');
  assert.doesNotMatch(timeline, /ptl-mini/, '趨勢圖卡不再渲染重複縮圖 .ptl-mini');
  assert.doesNotMatch(timeline, /class="ptl-big"/, '趨勢圖卡不再渲染第二個巨型價格');

  const h = harness({ fetch: () => deferred().promise, mode: 'wide' });
  const loadingHtml = h.run('detailHeadlineMarkup({loading:true})');
  assert.match(loadingHtml, /正在讀取價格…/);
  const emptyHtml = h.run('detailHeadlineMarkup({primary:null})');
  assert.match(emptyHtml, /目前沒有價格紀錄/);
  const fullHtml = h.run(`detailHeadlineMarkup({
    primary: { twd: 'NT$ 929', tone: 'down', pct: '39', market: 'Cardmarket', region: 'US', regionName: '美版', date: '12-03' },
    others: ['TCGplayer NT$ 1,152', '日版 Cardmarket NT$ 66']
  })`);
  assert.equal((fullHtml.match(/class="dhp-amount"/g) || []).length, 1, '只有一個大參考價數字');
  assert.match(fullHtml, /<span class="dhp-kicker">歐洲參考價<\/span><b class="dhp-amount">NT\$ 929<\/b><span class="dhp-chg cr-down">↓39%<\/span>/);
  assert.match(fullHtml, /<div class="dhp-source">美版 · Cardmarket · <span class="nowrap">12-03<\/span> 更新<\/div>/);
  assert.match(fullHtml, /<div class="dhp-others"><span class="nowrap">TCGplayer NT\$ 1,152<\/span> · <span class="nowrap">日版 Cardmarket NT\$ 66<\/span><\/div>/);

  // otherPlatformPrices 從 platforms.recent 抽出其他平台價格並排除主價格
  const others = h.run(`otherPlatformPrices(
    { provider: 'cardmarket', market: 'Cardmarket', region: 'US', regionName: '美版' },
    { recent: [
      { provider: 'cardmarket', market: 'Cardmarket', region: 'US', regionName: '美版', twd: 'NT$ 929' },
      { provider: 'tcgplayer', market: 'TCGplayer', region: 'US', regionName: '美版', twd: 'NT$ 1,152' },
      { provider: 'cardmarket', market: 'Cardmarket', region: 'JP', regionName: '日版', twd: 'NT$ 66' }
    ] },
    {}, 'pokemon', 'US'
  )`);
  assert.deepEqual([...others], ['美國 TCGplayer NT$ 1,152', '歐洲 Cardmarket 日版 NT$ 66']);
});

test('各版本參考價：已移除跨版本中位數篩選，各版本價格互不影響', () => {
  assert.doesNotMatch(ui, /plausibleTwdFilter/, '不得以跨平台／跨版本中位數互相過濾價格');
  assert.match(ui, /fillVersionPrices\(box,m,c\)/, '市場資料回來後填入版本切換的價格');
});

test('頭條參考價：絕不跨地區借價，無本版價格時回傳 null', () => {
  const h = harness({ fetch: () => deferred().promise, mode: 'wide' });
  const r = JSON.parse(h.run(`JSON.stringify(headlineFromCardMarket({game:'pokemon',referencePrice:null,printings:[]},{records:[{priceType:'market',priceTwd:918,region:'US',market:'Cardmarket'},{priceType:'market',priceTwd:1355,region:'US',market:'TCGplayer'}]},'JP'))`));
  assert.equal(r, null, '看日版時不可借美版價格當主價格');
});

// ADR 0074：台版、日版和美版共用一個卡片 ID。走完整個 openCard，才測得到「實際選到哪個版本」
const sharedCard = (game, regions) => ({ ...cardOf('s', '共用卡'), game, region: regions[0], printings: regions.map((region, i) => ({ id: i + 1, cardId: 's', region, language: region === 'US' ? 'en' : 'ja', localSetCode: 'S1', localCardNumber: '001', rarity: 'R' })) });
const headlineOf = async (game, regions, region, shop) => {
  const h = harness({ shop, fetch: url => Promise.resolve(/\/market$/.test(url) ? emptyMarket : json(sharedCard(game, regions))) });
  h.context.PriceTimeline = { snkrdunkItemUrl: item => item && `https://snkrdunk.com/apparels/${item}` };
  await h.run(`openCard("s",{region:${JSON.stringify(region)}})`);
  await tick();
  return h.byId.get('detail').querySelector('[data-price-headline]').innerHTML;
};
const usOnly = { us: { usd: 742.81, at: '2026-12-24' } }, withShop = { ...usOnly, item: 1, a: 9000, psa10: null, collectedAt: '2026-12-24', sold: { a: { last: 10000, date: '2026-12-20', n: 5, tier: 'high', est: 10000, low: 9000, high: 11000, m: 3, w: 30 } } };
const usLine = /<div class="dhp-others">美版市價（TCGplayer） · US\$742\.81 · 約\u00a0NT\$\u00a023,770 · <span class="nowrap">12-24<\/span> 更新<\/div>$/;

test('台美共用 ID：航海王、七龍珠台版以日本行情為主價格，沒有鞋店價才寫「目前沒有台版價格」；美版、亞洲版與其他遊戲台版不套用', async () => {
  for (const region of [undefined, 'all', 'TW']) {
    const out = await headlineOf('dragonball-fw', ['TW', 'US', 'ASIA'], region, usOnly);
    assert.match(out, /^<p class="dhp-empty">目前沒有台版價格<\/p>/, String(region));
    assert.match(out, usLine);
    assert.doesNotMatch(out, /dhp-amount/);
  }
  const asiaUsOnly = await headlineOf('dragonball-fw', ['TW', 'US', 'ASIA'], 'ASIA', usOnly);
  assert.match(asiaUsOnly, /^<p class="dhp-empty">目前沒有價格紀錄<\/p>/);
  assert.match(asiaUsOnly, usLine);
  // 台版就是同一張日文卡：主價格寫日本行情，不再另列一行日版價，也不寫「這是日版的價格」；美版市價仍另列
  for (const game of ['onepiece', 'dragonball-fw']) {
    const tw = await headlineOf(game, ['TW', 'US', 'ASIA'], 'TW', withShop);
    assert.match(tw, /^<div class="dhp-main"><span class="dhp-kicker">日本行情<\/span><b class="dhp-amount">NT\$ 2,000<\/b><\/div><div class="dhp-flag">台灣成交價可能不同<\/div>/, game);
    assert.doesNotMatch(tw, /dhp-jp-ref|日版成交行情|這是|目前沒有台版價格/, game);
    assert.match(tw, usLine);
    const us = await headlineOf(game, ['TW', 'US', 'ASIA'], 'US', withShop);
    assert.match(us, /美國市價/, game);
    assert.doesNotMatch(us, /日本行情|SNKRDUNK|NT\$ 2,000/, game);
  }
  const uaTw = await headlineOf('union-arena', ['TW', 'ASIA'], 'TW', withShop);
  assert.match(uaTw, /^<p class="dhp-empty">目前沒有台版價格<\/p>/);
  assert.match(uaTw, /日版成交行情（SNKRDUNK A 品）/);
  assert.doesNotMatch(uaTw, /dhp-amount/);
  const asia = await headlineOf('onepiece', ['TW', 'US', 'ASIA'], 'ASIA', withShop);
  assert.match(asia, /^<p class="dhp-empty">目前沒有價格紀錄<\/p>/);
  assert.doesNotMatch(asia, /NT\$ 2,000|SNKRDUNK/, '亞洲版絕不可套用日本鞋店價');
  assert.match(asia, usLine);
});

test('日美共用 ID：看日版另列一行；從美版卡牆點進去才以美版市價為主', async () => {
  const jp = await headlineOf('weiss-schwarz', ['JP', 'US'], 'JP', withShop);
  assert.match(jp, /日本成交行情<\/span><b class="dhp-amount">NT\$ 2,000<\/b>/);
  assert.match(jp, usLine);
  const us = await headlineOf('weiss-schwarz', ['JP', 'US'], 'US', usOnly);
  assert.match(us, /美國市價<\/span><b class="dhp-amount">NT\$ 23,770<\/b>[^]*美版 · TCGplayer · US\$742\.81 · 近全新品相 · <span class="nowrap">12-24<\/span> 更新</);
  assert.doesNotMatch(us, /美版市價（TCGplayer）/);
});

test('鞋店價和美版市價共用同一次卡片資料請求', async () => {
  const asked = [], h = harness({ fetch: url => Promise.resolve(/\/market$/.test(url) ? emptyMarket : json(sharedCard('onepiece', ['TW', 'US']))) }), real = h.context.fetch;
  h.context.fetch = url => { asked.push(url); return real(url); };
  await h.run('openCard("s")');
  await tick();
  assert.equal(asked.filter(url => /snkrdunk-prices\?card=/.test(url)).length, 1, '鞋店主價格和美版市價共用一份卡片資料');
});

test('寶可夢日版：TCGplayer 的日文卡市價當主價格，不寫成美版市價', async () => {
  const out = await headlineOf('pokemon', ['JP'], undefined, { us: { usd: .12, at: '2026-12-24' } });
  assert.match(out, /美國市價<\/span><b class="dhp-amount">NT\$ 4<\/b>[^]*日版 · TCGplayer · US\$0\.12 · 近全新品相 · <span class="nowrap">12-24<\/span> 更新</);
  assert.doesNotMatch(out, /美版/);
});

test('價格讀取失敗寫「暫時讀不到」並可重試，不寫成沒有價格紀錄', async () => {
  let down = true;
  const h = harness({ shop: usOnly, fetch: url => Promise.resolve(/\/market$/.test(url) ? emptyMarket : json(sharedCard('onepiece', ['TW', 'US']))) }), real = h.context.fetch;
  h.context.fetch = url => (down && /snkrdunk-prices/.test(url) ? Promise.resolve({ ok: false, status: 500 }) : real(url));
  await h.run('openCard("s")');
  await tick();
  const slot = () => h.byId.get('detail').querySelector('[data-price-headline]');
  assert.match(slot().innerHTML, /data-detail-price-retry[^]*參考價暫時讀不到/);
  assert.doesNotMatch(slot().innerHTML, /目前沒有價格紀錄/);
  down = false;
  await slot().querySelector('[data-detail-price-retry]').onclick();
  await tick();
  assert.match(slot().innerHTML, /目前沒有台版價格[^]*美版市價（TCGplayer）/);
});

// ADR 0075：同一張英文卡的蓋章、特殊閃、大尺寸版本只列在這張卡的美版裡，價格不進主價格。
const usCard = versions => ({ ...cardOf('pk-us', '老大的指令'), region: 'US', printings: [{ id: 1, cardId: 'pk-us', region: 'US', language: 'en', localCardNumber: '132', ...(versions ? { otherVersions: versions } : {}) }] });
const version = (productId, extra) => ({ productId, kind: 'prize-pack', note: null, image: true, usd: { Normal: productId }, pricedOn: '2026-12-24', ...extra });
const versionsHtml = (h, versions, cardName = '') => h.run(`otherVersionsMarkup(${JSON.stringify(usCard(versions).printings[0])}, ${JSON.stringify(cardName)})`);

test('其他版本：價格高的在前、只先列 4 個、名稱與日期都有；沒有圖、過期或沒有價格照實寫；名次翻譯與放大圖卡名', async () => {
  const h = harness({ fetch: () => Promise.resolve(emptyMarket) });
  assert.equal(versionsHtml(h, null), '');
  assert.equal(versionsHtml(h, []), '');
  const out = versionsHtml(h, [
    version(1, { usd: null, pricedOn: '2026-12-01' }),
    version(2, { kind: 'championship', note: 'Regional Championships · Staff' }),
    version(3, { usd: { Normal: 1, Holofoil: 9 } }),
    version(4, { image: false, usd: null, pricedOn: null }),
    version(5, { note: '1st Place · Champion · Finalist · Semi-Finalist · Quarter-Finalist · Top Thirty-Two · 2015 Top Sixteen' }),
    version(6, { kind: 'new-kind', note: '<b>x</b>' })
  ], '老大的指令');
  assert.deepEqual([...out.matchAll(/data-version-zoom="[^"]*\/(\d+)\.jpg"/g)].map(m => m[1]), ['3', '6', '5', '2', '1']);
  assert.match(out, /其餘 2 個版本/);
  assert.match(out, /錦標賽版<\/b><span class="ov-note">Regional Championships · 工作人員版/);
  assert.match(out, /第 1 名 · 冠軍 · 亞軍 · 四強 · 八強 · 前 32 強 · 2015 前 16 強/);
  assert.match(out, /data-version-label="老大的指令 · 比賽獎勵包蓋章版"/);
  assert.match(out, /活動特典版<\/b><span class="ov-note">&lt;b&gt;x/);
  assert.match(out, /普通版 <span class="nowrap">US\$1\.00[\s\S]*閃卡 Holo <span class="nowrap">US\$9\.00/);
  assert.match(out, /圖片待補[\s\S]*目前沒有價格紀錄/);
  assert.match(out, /參考價已過期（超過 14 天）/);
  assert.match(out, /data-img-error="swap-hidden"/);
});

test('其他版本：接在價格區塊後面，頭條價格不受影響；日版印刷沒有這一區', async () => {
  const show = async card => {
    const h = harness({ fetch: url => Promise.resolve(/\/market$/.test(url) ? emptyMarket : json(card)) });
    const box = h.document.getElementById('detail');
    await h.run(`openCard('${card.id}')`); await tick();
    return { html: box.innerHTML, headline: box.querySelector('[data-price-headline]').innerHTML };
  };
  const us = await show(usCard([version(99)]));
  assert.ok(us.html.indexOf('id="detailPrice"') < us.html.indexOf('class="detail-versions"'));
  assert.doesNotMatch(us.headline, /99/);
  assert.doesNotMatch((await show(cardOf('pk-jp', '老大的指令'))).html, /detail-versions/);
});
