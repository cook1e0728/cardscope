import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

// 重新設計階段 4（docs/REDESIGN_PLAN.md 第 6 節「側板要解的五件事」）：兩段顯示（卡牆資料先畫、價格後到）、過期答案丟棄、
// 開關時卡牆上正在看的那張不跳位置、卡牆標記與「n / 共」、桌機／手機的模式切換。焦點、歷史、方向鍵各在 dialog-focus／navigation-state／detail-tabs 測試。
const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const [html, ui, css, archiveCss] = await Promise.all(['index.html', 'ui-enhancements.js', 'look-v2.css', 'look-archive.css'].map(read));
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
    document: dom.document, console, fetch: (url, options) => (/\/related$/.test(url) ? Promise.resolve(json([])) : /snkrdunk-prices/.test(url) ? Promise.resolve(json(shop)) : /exchange-rates/.test(url) ? Promise.resolve(json({ rates: { USD: 32, JPY: .2 } })) : fetch(url, options)),
    matchMedia: query => ({ matches: query === '(min-width:1200px) and (min-height:501px)' ? mode === 'wide' : query === '(min-width:1000px) and (min-height:501px)' ? mode === 'panel' || mode === 'wide' : false, addEventListener() {} }),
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

test('詳細頁模式（ADR 0076）：有卡牆且 ≥1200px 是側板；首頁或 1000–1199px 是置中視窗；其餘全螢幕。role 與 aria-modal 跟著換', () => {
  for (const [mode, side, expected] of [['wide', 'game', 'panel'], ['wide', 'results', 'panel'], ['wide', 'collection', 'panel'], ['wide', undefined, 'dialog'], ['panel', 'game', 'dialog'], ['panel', undefined, 'dialog'], ['page', 'game', 'page'], ['page', undefined, 'page']]) {
    const h = harness({ fetch: () => deferred().promise, mode });
    if (side) h.document.body.dataset.side = side; else delete h.document.body.dataset.side;
    h.run('syncDetailMode()');
    assert.equal(h.run('window.detailMode()'), expected, `${mode}/${side}`);
    assert.equal(h.byId.get('modal').dataset.mode, expected);
    const dialog = h.byId.get('modal').querySelector('.dialog');
    assert.equal(dialog.getAttribute('role'), expected === 'panel' ? 'complementary' : 'dialog', '側板是補充區塊，另外兩種是 dialog');
    assert.equal(dialog.getAttribute('aria-modal'), expected === 'panel' ? null : 'true');
    assert.equal(h.byId.get('modal').getAttribute('role'), null, '外層 #modal 不再重複一層 dialog');
  }
  assert.match(ui, /for\(const query of \[desktopQuery,panelQuery\]\)query\?\.addEventListener\?\.\('change',syncDetailMode\)/, '視窗跨過 1000 或 1200px 時即時切換');
  assert.match(ui, /new MutationObserver\(syncDetailMode\)\.observe\(document\.body,\{attributes:true,attributeFilter:\['data-side'\]\}\)/, '分享連結先開卡、卡牆後到時切成側板');
  assert.match(ui, /modal\.syncDialogFocus\?\.\(\)/, '切換時同步背景的 inert');
});

test('桌機樣式：側板讓位、置中視窗鎖住背景、兩者都是兩欄；矮視窗與窄螢幕全螢幕', () => {
  const block = css.match(/@media \(min-width:1000px\) and \(min-height:501px\)\{\s*\/\* 側板([\s\S]*?)\r?\n\}/)?.[1];
  assert.ok(block, '有桌機媒體查詢區段');
  assert.match(css, /--panel-w:clamp\(700px,56vw,980px\)/);
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) #main\{max-width:calc\(var\(--shell-max\) - var\(--side-w\) - var\(--panel-w\)\);margin-right:var\(--panel-w\)\}/, '只有側板會讓卡牆縮窄');
  assert.match(block, /html:has\(#modal\[data-mode="panel"\]\.open\)\{--side-w:0px\}/, '開側板時系列欄讓出位置給卡牆');
  assert.match(block, /:has\(#modal\[data-mode="dialog"\]\.open\)\{overflow:hidden;scrollbar-gutter:stable/, '置中視窗打開時背景不能捲');
  assert.match(block, /#modal\[data-mode="dialog"\]\.open \.dialog\{width:min\(880px,100%\)/);
  // 兩欄獨立成一段：平板直向、手機橫向也用同一套，手機直向才是單欄
  const columns = css.match(/@media \(min-width:761px\),\(min-width:560px\) and \(max-height:500px\)\{([\s\S]*?)\r?\n\}/)?.[1];
  assert.ok(columns, '有兩欄媒體查詢區段');
  assert.match(css, /@media \(max-width:760px\) and \(min-height:501px\),\(max-width:559px\)\{/, '單欄是兩欄的互補條件');
  assert.match(columns, /#modal \.detail\{grid-template-columns:var\(--art-w,240px\) minmax\(0,1fr\);/, '兩欄');
  assert.match(columns, /#modal \.detail-flow-main \.detail-related\{order:60;/, '你可能有興趣排在主價格後面、走勢前面');
  assert.match(css, /@media \(max-width:999px\),\(max-height:500px\)\{\s*html\.look-clean #modal\.open\{padding:0;place-items:stretch/, '矮視窗（≤500px 高，含 200% 縮放）和窄螢幕一樣用全螢幕（體檢 HCI-07）');
  assert.match(css, /prefers-reduced-motion:no-preference\)\{\s*html:not\(\[data-cs-paused\]\) #modal\[data-mode="dialog"\]/, '減少動態、暫停動態時沒有轉場');

  const visual = ui.indexOf('class="detail-visual"', ui.indexOf('detail-flow" data-ip'));
  assert.ok(visual > 0 && visual < ui.indexOf('class="detail-flow-main"', visual), '卡圖欄先於資料欄：DOM 順序就是 Tab 順序，不用 order 重排');
});

test('首頁的上一張／下一張走使用者點的那一排；有卡牆時照卡牆；沒點過任何一排就不顯示', () => {
  const h = harness({ fetch: () => deferred().promise, mode: 'wide' });
  delete h.document.body.dataset.side;
  h.context.rail = [{ cardId: 'r1' }, { cardId: 'r2' }, { cardId: 'r3' }];
  h.run(`opened=[];openCard=id=>{opened.push(id);activeDetailCardId=id};
    window.homeRails={listForCard:(id,clickedOnly)=>clickedOnly&&rail.some(row=>row.cardId===id)?rail:null};
    currentCardRows=[{id:'w1',game:'pokemon'},{id:'r1',game:'pokemon'}];activeDetailCardId='r1';syncWall()`);
  assert.equal(h.byId.get('detailPos').textContent, '1 / 3');
  h.run('openAdjacentCard(1);openAdjacentCard(1);openAdjacentCard(1);openAdjacentCard(-1)');
  assert.deepEqual([...h.run('opened')], ['r2', 'r3', 'r1', 'r3'], '到尾巴繞回開頭');
  h.document.body.dataset.side = 'game';
  h.run("activeDetailCardId='r1';syncWall()");
  assert.equal(h.byId.get('detailPos').textContent, '2 / 2', '有卡牆的頁面照卡牆');
  delete h.document.body.dataset.side;
  h.run("activeDetailCardId='shared';syncWall()");
  assert.equal(h.byId.get('detailPos').textContent, '');
});

test('動作偏好：reduced-motion／暫停動態時詳細頁不做動畫', () => {
  assert.match(ui, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches\|\|document\.documentElement\.hasAttribute\('data-cs-paused'\)\?'auto':'smooth'/, '跳到價格區塊不平滑捲動');
});

test('置中視窗左欄光暈與紙紋：換卡時光暈換成新卡、無圖或關閉後清掉；手機與側邊面板不出現', async () => {
  const cards = {
    a: { ...cardOf('a', '噴火龍'), imageUrl: 'https://img.example/a.png' },
    b: { ...cardOf('b', '水箭龜'), imageUrl: 'https://img.example/b.png' },
    c: { ...cardOf('c', '無圖卡'), imageUrl: '' }
  };
  const h = harness({ fetch: url => (/\/market$/.test(url) ? Promise.resolve(emptyMarket) : Promise.resolve(json(cards[url.split('/api/cards/')[1].split('?')[0]]))), mode: 'wide' });
  // 假 DOM 的 dialog 支援 insertBefore 與雙光暈 <img>
  const imgs = [0, 1].map(() => {
    const img = h.node();
    img.complete = false;
    img.naturalWidth = 0;
    img.decode = () => Promise.resolve();
    let srcVal = '';
    Object.defineProperty(img, 'src', {
      get: () => srcVal,
      set: v => { srcVal = v; img.complete = true; img.naturalWidth = 110; img.onload?.(); }
    });
    return img;
  });
  const layer = h.node();
  layer.querySelectorAll = sel => (sel === '.modal-bg-glow-img' ? imgs : []);
  const dlg = h.byId.get('modal').querySelector('.dialog');
  dlg.insertBefore = child => child;
  dlg.querySelector = sel => (sel === '.modal-bg-layer' ? layer : h.node());

  // 1. 開 A 卡：光暈換成 A 圖
  await h.run('openCard("a")');
  await tick();
  assert.deepEqual(imgs.map(i => [i.src, i.classList.contains('is-active')]), [['', false], ['https://img.example/a.png', true]]);

  // 2. 換 B 卡：切到另一張槽位並顯示 B 圖，舊槽淡出
  await h.run('openCard("b")');
  await tick();
  assert.deepEqual(imgs.map(i => [i.src, i.classList.contains('is-active')]), [['https://img.example/b.png', true], ['https://img.example/a.png', false]]);

  // 3. 換無圖卡：兩張都清掉
  await h.run('openCard("c")');
  await tick();
  assert.deepEqual(imgs.map(i => i.classList.contains('is-active')), [false, false]);

  // 4. 再開 A 卡後關閉：closeCardDetail 清掉光暈
  await h.run('openCard("a")');
  await tick();
  assert.equal(imgs.some(i => i.classList.contains('is-active')), true);
  h.run('closeCardDetail()');
  assert.deepEqual(imgs.map(i => i.classList.contains('is-active')), [false, false]);

  // 5. CSS 邊界：預設隱藏，僅桌機置中視窗（≥1000×501 且 data-mode="dialog"）顯示；手機與側板不出現、不用 backdrop-filter、reduced-motion 停動畫
  const bgBlock = archiveCss.slice(archiveCss.indexOf('.modal-bg-layer{display:none}')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(bgBlock, /^\.modal-bg-layer\{display:none\}/);
  assert.match(bgBlock, /@media \(min-width:1000px\) and \(min-height:501px\)\{/);
  assert.match(bgBlock, /#modal\[data-mode="dialog"\]\.open \.modal-bg-layer\{[^}]*display:block/);
  assert.doesNotMatch(bgBlock, /data-mode="panel"|backdrop-filter|data-modal-bg/);
  assert.match(bgBlock, /@media \(prefers-reduced-motion:reduce\)\{\s*\.modal-bg-glow-img\{transition:none!important\}/);
  assert.match(bgBlock, /html\[data-cs-paused\] \.modal-bg-glow-img\{transition:none!important\}/);
});

test('置中視窗光暈例外處理：載入失敗立刻清舊光暈且同網址可重試、無預覽圖不等 API 立刻清掉、快速換卡晚到事件不影響目前這張', async () => {
  const cards = {
    a: { ...cardOf('a', '噴火龍'), imageUrl: 'https://img.example/a.png' },
    b: { ...cardOf('b', '沙奈朵'), imageUrl: 'https://img.example/b.png' },
    c: { ...cardOf('c', '水箭龜'), imageUrl: 'https://img.example/c.png' }
  };
  const pendingCards = {};
  const h = harness({
    fetch: url => {
      if (/\/market$/.test(url)) return Promise.resolve(emptyMarket);
      const id = url.split('/api/cards/')[1].split('?')[0];
      if (pendingCards[id]) return pendingCards[id].promise;
      return Promise.resolve(json(cards[id]));
    },
    mode: 'wide'
  });
  // 可控圖片載入（每次設 src 不自動觸發 onload，由測試手動決定成功或失敗與順序）
  const loads = [];
  const imgs = [0, 1].map(() => {
    const img = h.node();
    img.complete = false;
    img.naturalWidth = 0;
    img.decode = () => Promise.resolve();
    let srcVal = '';
    Object.defineProperty(img, 'src', {
      get: () => srcVal,
      set: v => {
        srcVal = v;
        img.complete = false;
        img.naturalWidth = 0;
        if (v) {
          const onLoad = img.onload, onError = img.onerror;
          loads.push({
            img,
            url: v,
            ok: () => { img.complete = true; img.naturalWidth = 110; onLoad?.(); },
            fail: () => { onError?.(); }
          });
        }
      }
    });
    return img;
  });
  const layer = h.node();
  layer.querySelectorAll = sel => (sel === '.modal-bg-glow-img' ? imgs : []);
  const dlg = h.byId.get('modal').querySelector('.dialog');
  dlg.insertBefore = child => child;
  dlg.querySelector = sel => (sel === '.modal-bg-layer' ? layer : h.node());

  // 1. 先開 A 卡成功亮起光暈
  await h.run('openCard("a")');
  loads.at(-1).ok();
  await tick();
  assert.deepEqual(imgs.map(i => i.classList.contains('is-active')), [false, true], 'A 卡光暈亮起');

  // 2. 切到 B 卡但 B 圖載入失敗：舊 A 卡光暈要立刻清掉，且同一個 B 網址之後可重試成功
  await h.run('openCard("b")');
  const bFail = loads.at(-1);
  assert.equal(bFail.url, 'https://img.example/b.png');
  bFail.fail();
  await tick();
  assert.deepEqual(imgs.map(i => i.classList.contains('is-active')), [false, false], '新卡圖失敗時舊卡光暈必須立刻清掉');

  const countBeforeRetry = loads.length;
  await h.run('openCard("b")');
  assert.equal(loads.length, countBeforeRetry + 1, '同一個失敗網址之後可以重新載入重試');
  loads.at(-1).ok();
  await tick();
  assert.equal(imgs.some(i => i.classList.contains('is-active') && i.src === 'https://img.example/b.png'), true, '重試成功後光暈亮起');

  // 3. 換到沒有預覽圖的卡（API 還沒回來）：不等 API，立刻清掉舊光暈
  pendingCards.noprev = deferred();
  const pendingOpen = h.run('openCard("noprev")');
  assert.deepEqual(imgs.map(i => i.classList.contains('is-active')), [false, false], '換到沒有預覽圖的卡時要立刻清掉舊光暈');
  pendingCards.noprev.resolve(json({ ...cardOf('noprev', '無預覽卡'), imageUrl: '' }));
  await pendingOpen;
  delete pendingCards.noprev;

  // 4. 快速連按換卡：A 開始載入 -> B 開始載入 -> C 載入成功；晚到的 B 成功與 A 失敗都不能影響目前這張 C
  h.run('syncModalBgArt("https://img.example/a.png")');
  const lateA = loads.at(-1);
  h.run('syncModalBgArt("https://img.example/b.png")');
  const lateB = loads.at(-1);
  h.run('syncModalBgArt("https://img.example/c.png")');
  const curC = loads.at(-1);
  curC.ok();
  await tick();
  assert.equal(imgs.some(i => i.classList.contains('is-active') && i.src === 'https://img.example/c.png'), true, '目前顯示 C 光暈');

  lateB.ok();
  await tick();
  assert.equal(imgs.filter(i => i.classList.contains('is-active')).length, 1, '晚到的 B 成功不能讓兩張同時亮起');
  assert.equal(imgs.find(i => i.classList.contains('is-active'))?.src, 'https://img.example/c.png', '晚到的 B 成功不能覆蓋 C');

  lateA.fail();
  await tick();
  assert.equal(imgs.find(i => i.classList.contains('is-active'))?.src, 'https://img.example/c.png', '晚到的 A 失敗不能清掉目前這張 C');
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
  const zoom = /<button type="button" class="ov-art"([^>]*)>(.*?)<\/button>/.exec(out);
  assert.doesNotMatch(zoom[1], /aria-label/, '名稱由內容組成，圖載不到時和畫面的「圖片待補」一致');
  assert.match(zoom[2], /圖片待補<\/span><span class="sr-only"> 放大老大的指令 · 比賽獎勵包蓋章版<\/span>$/);
  assert.match(ui, /artAttrs=shownImageUrl\?`role="button" tabindex="0" \$\{zoomSourceAttribute\}`:''/);
  assert.match(ui, /<span class="sr-only"> \$\{e\(t\('點擊放大卡圖；移動游標可傾斜查看'\)\)\}<\/span>/);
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

// 日版卡牆（只能瀏覽）：伺服器在原本的卡片資料之外多給 jpPrintings
const jpOld = { id: 901, cardId: 'yugioh-1', region: 'JP', language: 'ja', localSetCode: 'OLD', localCardNumber: 'OLD-JP001', rarity: 'SE' }, jpUs = { id: 903, cardId: 'yugioh-1', region: 'US', language: 'en', localSetCode: 'LOB', localCardNumber: 'LOB-001', rarity: 'UR' };
const jpNew = [{ ...jpOld, localCardNumber: 'NEW-JP001', metadata: { release: { key: 'jp-1.1.1.NEW-JP001.SE', pack: 'P' } } }, { ...jpOld, id: 'jp-1.2.1.TWO-JP002.UR', localCardNumber: 'TWO-JP002', rarity: 'UR', metadata: { release: { pack: 'Q' } } }];
const jpAnswer = (ready, printings = [jpOld, jpUs]) => json({ id: 'yugioh-1', game: 'yugioh', region: 'JP', nameJa: 'カード1', officialCardNumber: 'OLD-JP001', rarity: 'SE', imageUrl: '', printings, ...(ready ? { jpWall: 'ready', jpPrintings: [...jpNew, ...printings.filter(p => p.region !== 'JP')], jpSeries: [] } : {}) });
const JP_LISTED = "C.series=[{id:'yugioh-jp-100',game:'yugioh',region:'JP'}];", settle = async () => { for (let i = 0; i < 10; i++) await tick(); };
const jpHarness = answer => { const asked = [], h = harness({ fetch: (url, options) => { if (/\/market$/.test(url)) return Promise.resolve(emptyMarket); if (/^\/api\/cards\/yugioh-1\?/.test(url)) asked.push(options?.cache === 'reload' ? `${url} reload` : url); return Promise.resolve(answer(asked, options)); } }); return { h, asked, box: h.document.getElementById('detail') }; };

test('日版收錄只能瀏覽：卡號、版本是日版自己的，收藏、願望單、我的參考價的位置換成一句話；點到美版就和以前一樣可以收藏', async () => {
  const { h, box } = jpHarness(() => jpAnswer(true)); h.run(JP_LISTED);
  for (const options of ["{printingId:'901',region:'JP'}", "{printingId:'jp-1.2.1.TWO-JP002.UR',region:'JP'}"]) {
    await h.run(`openCard('yugioh-1',${options})`); await settle();
    assert.match(box.innerHTML, /detail-no-collect">日版收錄暫時不能加入收藏/, options); assert.doesNotMatch(box.innerHTML, /data-detail-collect|data-head-collect|data-my-price|OLD-JP001/, options);
    assert.equal(h.run("renderedCards.has('yugioh-1')"), false, '不會留下給收藏用的快照');
  }
  await h.run("openCard('yugioh-1',{printingId:'903',region:'US'})"); await settle();
  assert.match(box.innerHTML, /data-detail-collect/); assert.match(box.innerHTML, /data-head-collect/); assert.doesNotMatch(box.innerHTML, /detail-no-collect/);
  assert.match(box.innerHTML, /TWO-JP002/, '版本清單仍列出日版收錄'); assert.doesNotMatch(box.innerHTML, /OLD-JP001/);
  assert.deepEqual(h.run("detailCard.printings.map(p=>p.id).join()"), '901,903', '收藏拿到的是原本的資料');
  assert.equal(h.run("detailCard.__printing.id"), 903);
  await h.run("openCard('yugioh-1',{printingId:'jp-9.9.9.X.N',region:'JP'})"); await settle();
  assert.match(box.innerHTML, /data-lost-release/); assert.doesNotMatch(box.innerHTML, /data-price-headline|data-detail-collect|data-head-collect/);
});

test('網址沒指定是哪一次收錄：開到和沒有日版收錄時同一個版本，一樣可以收藏；版本清單多列日版收錄', async () => {
  for (const printings of [[jpOld, jpUs], [jpUs], [jpOld]]) for (const options of ['{}', "{region:'JP'}", "{region:'US'}", "{region:'US',view:''}"]) {
    const [before, after] = await Promise.all([false, true].map(async ready => {
      const { h, box } = jpHarness(() => jpAnswer(ready, printings)); if (ready) h.run(JP_LISTED);
      await h.run(`openCard('yugioh-1',${options})`); await settle();
      return { shown: h.run('JSON.stringify([detailCard.__printing,detailCard.printings,activeDetailPrintingId,detailTitleInfo])'), collect: /data-detail-collect/.test(box.innerHTML), listed: /TWO-JP002/.test(box.innerHTML) };
    }));
    const label = `${printings.map(p => p.id)} ${options}`;
    assert.equal(after.shown, before.shown, label); assert.ok(after.collect && before.collect, label); assert.deepEqual([before.listed, after.listed], [false, true], label);
  }
});

test('按上一頁、下一頁會先開卡後換頁：用要去的頁面決定，不看畫面上還沒換掉的那一頁', async () => {
  const start = view => { const s = jpHarness(() => jpAnswer(true)); s.h.run(JP_LISTED); s.h.document.body.dataset.view = view; return s; }, jp = 'jp-1.2.1.TWO-JP002.UR';
  for (const from of ['collection', 'list']) for (const printing of [jp, '901']) { // 收藏頁、分享清單 → 日版收錄
    const { h, box } = start(from); await h.run(`openCard('yugioh-1',{printingId:'${printing}',region:'JP',view:''})`); await settle();
    assert.match(box.innerHTML, /detail-no-collect/, `${from} ${printing}`); assert.doesNotMatch(box.innerHTML, /data-head-collect|LOB-001 |US\$/, `${from} ${printing}`); assert.equal(h.run('String(detailCard.__printing.id)'), printing);
  }
  for (const to of ['collection', 'list']) { // 卡牆 → 收藏頁、分享清單：照舊看得到原本那筆、可以編輯；換版本也留在同一頁的規則
    const { h, asked, box } = start('game'); await h.run(`openCard('yugioh-1',{printingId:'901',region:'JP',view:'${to}'})`); await settle();
    assert.deepEqual(asked, ['/api/cards/yugioh-1?open=1'], to); assert.match(box.innerHTML, /data-head-collect/); assert.doesNotMatch(box.innerHTML, /detail-no-collect/);
    await h.run("openCard('yugioh-1',{printingId:'903',region:'US',keepPosition:true})"); await settle(); assert.deepEqual(asked.slice(1), ['/api/cards/yugioh-1?open=1'], to);
    await h.run("openCard('yugioh-1',{printingId:'901',region:'JP'})"); await settle(); assert.match(asked[2], /jpwall=1/, '重新點開的卡看現在的頁面');
  }
});

test('jp- 編號找不到時，每一頁都寫「找不到這次收錄」，不換成別版，載入中也不先畫別版', async () => {
  for (const view of ['', 'game', 'collection', 'list']) for (const ready of [true, false]) {
    const { h, box } = jpHarness(() => jpAnswer(ready)); h.document.body.dataset.view = view; h.run("currentCardRows=[{id:'yugioh-1',game:'yugioh',nameJa:'カード1',officialCardNumber:'LOB-001',printings:[{id:903,region:'US',localCardNumber:'LOB-001',rarity:'UR'}]}]");
    const opening = h.run("openCard('yugioh-1',{printingId:'jp-9.9.9.X.N',region:'JP'})"); assert.doesNotMatch(box.innerHTML, /LOB-001/, `${view} 載入中`); await opening; await settle();
    assert.match(box.innerHTML, /data-lost-release/, `${view} ${ready}`); assert.doesNotMatch(box.innerHTML, /data-price-headline|data-detail-collect|data-head-collect/, `${view} ${ready}`);
  }
});

test('日版收錄一點開就把編號記進網址，不等載完；美版和收藏頁不變', async () => {
  const jp = 'jp-1.2.1.TWO-JP002.UR', url = async (options, view = 'game') => {
    const { h } = jpHarness(() => new Promise(() => {})); h.document.body.dataset.view = view; let search = '?game=yugioh&series=yugioh-jp-100&card=yugioh-1';
    h.run(`location={search:'${search}',hash:''};history={state:{cardEntry:true},replaceState(state,_,url){globalThis.wrote=[state,url]}}`); h.run(`openCard('yugioh-1',${options})`); return h.run('globalThis.wrote&&JSON.stringify(wrote)');
  };
  assert.equal(await url(`{printingId:'${jp}',region:'JP'}`), JSON.stringify([{ cardEntry: true }, `?game=yugioh&series=yugioh-jp-100&card=yugioh-1&printing=${jp}`]));
  assert.match(await url("{printingId:'901',region:'JP',seriesId:'yugioh-jp-100'}"), /printing=901/);
  assert.equal(await url("{printingId:'903',region:'US',seriesId:'yugioh-us'}"), undefined); assert.equal(await url(`{printingId:'${jp}'}`, 'collection'), undefined);
});

test('從收藏頁、分享清單打開：請求和畫面都和以前一樣，看得到原本那筆、可以照舊編輯', async () => {
  for (const view of ['collection', 'list']) {
    const { h, asked, box } = jpHarness(() => jpAnswer(true)); h.run(JP_LISTED); h.document.body.dataset.view = view;
    await h.run("openCard('yugioh-1',{printingId:'901',region:'JP'})"); await settle();
    assert.deepEqual(asked, ['/api/cards/yugioh-1?open=1'], view);
    assert.match(box.innerHTML, /OLD-JP001/); assert.match(box.innerHTML, /data-detail-collect/); assert.match(box.innerHTML, /data-head-collect/); assert.doesNotMatch(box.innerHTML, /detail-no-collect|TWO-JP002/);
  }
});

test('目錄還在路上或讀失敗：直接問伺服器，不用瀏覽器快取；目錄到了才發現已開放就重開一次，換卡或關掉就不重開', async () => {
  for (const load of ['loading', 'error']) {
    const { h, asked, box } = jpHarness((_, options) => jpAnswer(options?.cache === 'reload')); h.run(`window.catalogLoad='${load}'`); // 快取裡是舊格式，伺服器已經開放
    await h.run("openCard('yugioh-1',{printingId:'901',region:'JP'})"); await settle();
    assert.deepEqual(asked, ['/api/cards/yugioh-1?jpwall=1&open=1 reload'], load); assert.match(box.innerHTML, /NEW-JP001/); assert.doesNotMatch(box.innerHTML, /OLD-JP001/);
  }
  const start = async () => { const s = jpHarness(asked => jpAnswer(asked.length > 1)); await s.h.run("openCard('yugioh-1',{printingId:'901',region:'JP'})"); await settle(); assert.equal(s.asked.length, 1); return { ...s, arrive: async code => { s.h.run(code + 'window.catalogChanged()'); await settle(); return s.asked.length; } }; };
  const late = await start(); assert.equal(await late.arrive(JP_LISTED), 2); assert.equal(late.h.run('detailCard.jpWall'), 'ready'); assert.equal(await late.arrive(JP_LISTED), 2, '已經是日版收錄就不再重開');
  assert.equal(await (await start()).arrive("C.series=[{id:'yugioh-us',game:'yugioh',region:'US'}];"), 1, '還沒開放：不重開');
  assert.equal(await (await start()).arrive(JP_LISTED + 'closeCardDetail();'), 1, '已經關掉：不重開');
  assert.equal((html.match(/window\.catalogChanged\?\.\(\)/g) || []).length, 2, '第一次載入與重試目錄都要通知');
});

test('重讀日版收錄期間與重讀失敗：舊格式的價格、版本與複製內容先整個拿掉，讀完回到原本的捲動位置', async () => {
  const old = markup => /OLD-JP001|data-detail-copy|data-price-headline/.test(markup);
  for (const how of ['目錄晚到', '點版本']) for (const fails of [false, true]) {
    let release, opened = false; const gate = new Promise(resolve => { release = resolve; }), label = `${how} 重讀失敗=${fails}`;
    const { h, box } = jpHarness(() => opened ? gate.then(() => fails ? { ok: false, status: 503, json: async () => ({ error: 'down' }) } : jpAnswer(true)) : jpAnswer(false));
    await h.run("openCard('yugioh-1',{printingId:'901',region:'JP'})"); await settle(); assert.ok(old(box.innerHTML), `${label}：開放前照舊顯示`); assert.equal(h.run('Boolean(detailCard)'), true);
    opened = true; box.scrollTop = 140; h.run(JP_LISTED);
    h.run(how === '目錄晚到' ? 'window.catalogChanged()' : "openCard('yugioh-1',{printingId:'901',region:'JP',keepPosition:true})");
    assert.equal(old(box.innerHTML), false, `${label}：發出請求的當下就不留舊價`); box.scrollTop = 0; await settle(); assert.equal(old(box.innerHTML), false, `${label}：懸著時也沒有`); assert.equal(h.run('detailCard'), null);
    release(); await settle(); assert.doesNotMatch(box.innerHTML, /OLD-JP001/, `${label}：最後也沒有舊格式`);
    if (fails) assert.match(box.innerHTML, /data-detail-retry/); else { assert.match(box.innerHTML, /NEW-JP001/); assert.equal(box.scrollTop, 140, `${label}：回到原本的位置`); }
  }
});
test('桌機清單開側板：只調整側板開啟時的清單列為雙列堆疊，保留卡名寬度且不影響未開側板或格狀檢視', () => {
  const h = harness({ fetch: () => deferred().promise, mode: 'wide' });
  h.run("cardViewMode='list'");
  const row = h.run(`cardMarkup(${JSON.stringify({
    ...cardOf('pk-list-1', '噴火龍 ex'),
    referencePrice: { source: 'cardmarket', currency: 'EUR', amount: 12.5, amountTwd: 430, observedAt: '2026-12-28T00:00:00Z' }
  })})`);
  assert.match(row, /<article class="card card-list[^"]*">/);
  assert.match(row, /<div class="art">[\s\S]*<div class="card-list-main">[\s\S]*<h3>噴火龍 ex<\/h3>[\s\S]*<div class="card-list-facts"><b>001<\/b><span>[\s\S]*<div class="card-price card-reference"[\s\S]*<div class="card-actions"/);

  const block = css.match(/@media \(min-width:1000px\) and \(min-height:501px\)\{\s*\/\* 側板([\s\S]*?)\r?\n\}/)?.[1];
  assert.ok(block, '有桌機側板媒體查詢區段');
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) \.cards\.list-view \.card\.card-list\{grid-template-columns:76px minmax\(0,1fr\) auto;/, '開側板時清單列改為三欄，不塞入 476px 固定欄位');
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) \.cards\.list-view \.card\.card-list \.art\{grid-column:1;grid-row:1\/3;/, '卡圖跨兩列對齊');
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) \.cards\.list-view \.card\.card-list \.card-list-main\{grid-column:2;grid-row:1\}/, '卡名獨佔中欄第一列');
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) \.cards\.list-view \.card\.card-list \.card-list-facts\{grid-column:2;grid-row:2;display:flex;flex-wrap:wrap;/, '卡號稀有度與價格在中欄第二列自動換行');
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) \.cards\.list-view \.card\.card-list \.card-list-facts \.card-price\{flex:1 0 100%;[^}]*white-space:normal\}/, '價格獨立一行且允許換行，不水平溢出');
  assert.match(block, /body\[data-side\]:has\(#modal\[data-mode="panel"\]\.open\) \.cards\.list-view \.card\.card-list \.card-actions\{grid-column:3;grid-row:1\/3;/, '收藏鈕跨兩列置中');
  assert.match(css, /@media \(min-width:1000px\)\{\s*html\.look-clean \.cards\.list-view \.card-list-facts\{display:grid;grid-template-columns:72px 72px 300px;/, '未開側板的桌機清單固定對齊規則保持不變');
});
