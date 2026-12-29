import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { T_STUB_SOURCE, tStub } from './helpers/t-stub.mjs';

// 2026-10-29 盤點前端收尾：台灣日期、網路錯誤白話、價格文案依 IP、收藏分批補快照、搜尋提示、放大檢視與方向鍵。
const [html, ui, band, nav, showcase] = await Promise.all(['index.html', 'ui-enhancements.js', 'series-band.js', 'navigation-state.js', 'look-showcase.js'].map(file => readFile(new URL(`../${file}`, import.meta.url), 'utf8')));
const slice = (source, from, to) => { const start = source.indexOf(from), end = source.indexOf(to, start); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return source.slice(start, end); };
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

test('taipeiDate follows Asia/Taipei: 00:30 Taipei on the 29th is still the 28th in UTC', () => {
  const window = {}, context = vm.createContext({ window, Intl, Date });
  vm.runInContext(slice(band, 'const taipeiDate=', 'const today='), context);
  const RealDate = Date, at = iso => { const fixed = new RealDate(iso).getTime(); return class extends RealDate { static now() { return fixed; } }; };
  context.Date = at('2026-10-28T16:30:00Z');
  assert.equal(window.taipeiDate(), '2026-10-29');
  assert.equal(window.taipeiDate(30), '2026-09-29');
  context.Date = at('2026-10-29T15:59:00Z');
  assert.equal(window.taipeiDate(), '2026-10-29');
  assert.match(band, /const today=\(\)=>taipeiDate\(\)/);
  assert.doesNotMatch(ui, /new Date\(\)\.toISOString\(\)\.slice\(0,10\)/, 'no UTC date left in the UI file');
});

test('failText: browser network errors become plain Chinese; backend messages stay', () => {
  const context = vm.createContext({ window: {}, t: tStub });
  vm.runInContext(slice(html, 'function failText', 'window.failText'), context);
  const text = (prefix, error) => vm.runInContext(`failText(${JSON.stringify(prefix)},err)`, Object.assign(context, { err: error }));
  assert.equal(text('載入失敗：', new TypeError('Failed to fetch')), '連線失敗，請稍後再試');
  assert.equal(text('搜尋失敗：', Object.assign(new Error('x'), { name: 'SyntaxError' })), '連線失敗，請稍後再試');
  assert.equal(text('載入失敗：', new Error('不支援的版本地區')), '載入失敗：不支援的版本地區');
});

test('price copy: games without a price source say so; Pokemon summary says Cardmarket EUR reference', () => {
  const context = vm.createContext({ t: tStub, e: esc, rn: r => r, ln: l => l, game: 'pokemon', cardFilters: { sort: 'number-asc' }, currentCardRows: [], browse: {}, noReferenceSeries: new Set(), $: () => null });
  vm.runInContext(slice(html, 'function priceScopeNote', 'window.priceScopeNote'), context);
  vm.runInContext(slice(html, 'function noPriceSource', 'function marketBlock'), context);
  vm.runInContext(slice(html, 'function marketBlock', 'async function openCard').replace(/^[^]*?(?=function marketBlock)/, ''), context);
  assert.match(vm.runInContext('priceScopeNote()', context), /Cardmarket 歐元參考價（沒有歐洲行情的卡改用 TCGplayer 美元市價），不是台灣店家收購價/);
  context.game = 'onepiece';
  assert.match(vm.runInContext('priceScopeNote()', context), /價格只採可查證的店家收購價/);
  assert.equal(vm.runInContext("noPriceSource('onepiece')&&noPriceSource({id:'haikyuu'})&&noPriceSource('dragonball-fw')&&!noPriceSource('pokemon')&&!noPriceSource('yugioh')&&!noPriceSource(undefined)", context), true);
  assert.match(vm.runInContext("marketBlock({records:[],meta:{}},'onepiece')", context), /沒有走勢和各平台價格/);
  assert.match(vm.runInContext("marketBlock({records:[],meta:{}},'pokemon')", context), /沒有各平台的價格紀錄/);
});

test('resolveCollection fills the whole collection in batches of 200 and does not loop on temporary failures', async () => {
  const total = 450, ids = Array.from({ length: total }, (_, i) => `c${i}`), calls = [];
  const watchlistMeta = {}, collectionUi = { failed: new Set(), progress: '' };
  const context = vm.createContext({ watchlistMeta, collectionUi, printedNumber: (game, raw) => raw || '', TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']), collectionItems: () => ids.map(id => ({ id })), collectionStatus() {}, persistCollection() {}, calls,
    resolveCollectionEntry: async key => { calls.push(key); if (key === 'c7') throw new Error('HTTP 503'); watchlistMeta[key] = { v: 1 }; } });
  vm.runInContext(slice(ui, 'async function resolveCollection()', 'async function loadCollectionPrices'), context);
  assert.equal(await vm.runInContext('resolveCollection()', context), true);
  assert.equal(calls.length, total, 'every pending card was tried exactly once (the failing one is not retried forever)');
  assert.equal(Object.keys(watchlistMeta).length, total - 1);
  assert.equal(await vm.runInContext('resolveCollection()', Object.assign(context, { calls: [] })), true, 'a later call retries the card that failed with a temporary error');
});

test('empty search: symbols-only hint is shown; suggestion reason codes are Chinese, unknown English codes are hidden', () => {
  const context = vm.createContext({ t: tStub, e: esc, G: () => ({}), rn: r => ({ JP: '日版', TW: '台版' }[r] || r), $: () => ({ value: 'JP' }) });
  vm.runInContext(slice(html, 'const SUGGEST_REASONS', 'async function search('), context);
  const markup = meta => vm.runInContext(`emptySearchMarkup('x',${JSON.stringify(meta)})`, context);
  assert.match(markup({ hint: { kind: 'symbols-only', message: '請輸入卡名、卡號或系列名稱。' } }), /請輸入卡名、卡號或系列名稱。/);
  assert.match(markup({ suggestion: { q: 'OP05-001', reason: 'name-only' } }), /只搜卡名，不加稀有度或版本/);
  for (const [reason, text] of [['trim-letter', '去掉結尾的單一字母'], ['similar-name', '相近的卡名'], ['similar-series', '相近的系列名稱']]) assert.ok(markup({ suggestion: { q: 'a', reason } }).includes(text), reason);
  assert.doesNotMatch(markup({ suggestion: { q: 'a', reason: 'some-new-code' } }), /some-new-code/);
  assert.match(markup({ otherRegion: { region: 'TW' } }), /日版沒有符合的卡；<button type="button" class="suggest-chip" data-search-region="TW">改看台版的結果 ›<\/button>/, '其他版本有結果時給切換鈕');
});

test('arrow keys do not change the card behind an open zoom view; landing nav and series URLs scroll to the wall', () => {
  assert.match(ui, /if\(!\$\('modal'\)\?\.classList\.contains\('open'\)\|\|\$\('cardZoom'\)\?\.classList\.contains\('open'\)\)return;const step=\{ArrowLeft:-1,ArrowRight:1\}\[event\.key\];if\(step&&canStepWithKey\(event\)\)openAdjacentCard\(step\)/);
  assert.match(nav, /const landOnSeries=[^;]*state\.series\|\|state\.rarity!=='all'[^;]*history\.state\?\.scrollY==null/);
  assert.match(nav, /if\(landOnSeries\)requestAnimationFrame\(\(\)=>window\.scrollBelowHeader\?\.\(node\('cardsTitle'\)\)\)/);
  assert.match(showcase, /view==='collection'\?'collection'/, 'dock and top bar both mark 我的收藏 on the collection page');
});

test('filter summary: 稀有度待補 is only claimed when no rarity filter narrows the result', () => {
  assert.match(html, /selectedRarity==='all'\?Number\(state\.facets\?\.rarity\?\.unknown\)\|\|0:0/);
});

test('清除搜尋留在目前遊戲的卡表，首頁搜尋才回首頁', () => {
  const calls = [], el = id => (el[id] ||= { id, value: 'x', hidden: false });
  const bandCalls = [];
  const context = vm.createContext({ $: el, calls, game: 'pokemon', activeSearch: { q: 'x' }, window: { setBandSearch: q => bandCalls.push(q) }, renderGameLanding: () => calls.push('landing'), loadGameCards: (...args) => calls.push(args) });
  vm.runInContext(`${slice(html, 'function leaveSearch()', '$(\'qClear\').onclick')};leaveSearch()`, context);
  assert.deepEqual(calls, [['pokemon', null]]);
  assert.deepEqual(bandCalls, [''], '清除搜尋時應呼叫 setBandSearch("") 讓側欄離開搜尋分頁');
  assert.equal(el('q').value, '');
  assert.equal(el('qClear').hidden, true);
  assert.equal(vm.runInContext('activeSearch', context), null);
  vm.runInContext("game='all';leaveSearch()", context);
  assert.equal(calls.at(-1), 'landing');
  assert.deepEqual(bandCalls, ['', '']);
});

test('手機詳細頁：在可橫向捲動的區塊裡左右滑不換卡（含 Text 節點目標）', () => {
  assert.match(ui, /const inScrollX=el=>\{if\(el\?\.nodeType===3\)el=el\.parentElement;for\(;el&&el\.id!=='modal'&&!el\.classList\?\.contains\('dialog'\);el=el\.parentElement\)\{if\(el\.scrollWidth>el\.clientWidth\+1&&\/auto\|scroll\/\.test\(getComputedStyle\(el\)\.overflowX\)\)return true\}return false\}/);
  assert.match(ui, /target=event\.target\?\.nodeType===3\?event\.target\.parentElement:event\.target/);
  assert.match(ui, /target\.closest\?\.\('\.detail-related,\.shelf,\.art-strip,\.ptl-chart,/);
  assert.match(ui, /\[role="region"\]'\)\|\|inScrollX\(target\)\?null:\{x:t\.clientX,y:t\.clientY\}/);
  const inScrollX = new Function('getComputedStyle', `${slice(ui, 'const inScrollX=', 'document.addEventListener(\'touchstart\'')}; return inScrollX;`)(() => ({ overflowX: 'auto' }));
  const box = { id: 'strip', scrollWidth: 400, clientWidth: 200, classList: { contains: () => false }, parentElement: { id: 'modal', classList: { contains: () => false } } };
  assert.equal(inScrollX({ nodeType: 3, parentElement: box }), true);
});

test('卡圖失敗處理：/api/images/onepiece 代理網址不排程 retry，其他網址仍會重試一次；佔位顯示卡名', () => {
  assert.match(ui, /const isProxy=[^;]*\/api\\\/images\\\/onepiece[^;]*\.test\(String\(img\.src\|\|''\)\)/);
  assert.match(ui, /if\(!isProxy&&!img\.dataset\.retried\)\{img\.dataset\.retried='1';img\.style\.visibility='hidden';setTimeout\(\(\)=>\{[^}]*retry=1'\},1500\);return\}/);
  assert.match(ui, /<b>\$\{fallbackTitle\?e\(fallbackTitle\):t\('圖片待補'\)\}<\/b><small>\$\{t\('圖片來源連不上，恢復後會再顯示'\)\}<\/small>/);
});

test('手機詳細頁：卡名區塊禁用選取並保留垂直捲動，touchend 缺 changedTouches 時改用 touchmove 最後座標判斷換卡', async () => {
  const v2 = await readFile(new URL('../look-v2.css', import.meta.url), 'utf8');
  assert.match(v2, /html\.look-clean #modal \.detail-head,html\.look-clean #modal \.detail-head h2,html\.look-clean #modal \.detail-subname,html\.look-clean #modal \.detail-key-facts\{touch-action:pan-y\}/);
  assert.match(v2, /html\.look-clean #modal \.detail-head>h2\{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none\}/);

  const listeners = {};
  const steps = [];
  const block = slice(ui, '(()=>{let start=null,last=null;', 'installViewToggle();');
  const titleTarget = {
    nodeType: 1,
    scrollWidth: 200,
    clientWidth: 200,
    classList: { contains: () => false },
    closest: sel => (sel === '#modal' ? {} : null),
    parentElement: { id: 'modal', classList: { contains: () => false } }
  };
  const ctx = vm.createContext({
    document: { addEventListener: (type, fn) => { listeners[type] = fn; } },
    window: { detailMode: () => 'page' },
    $: () => null,
    innerWidth: 390,
    getComputedStyle: () => ({ overflowX: 'visible' }),
    openAdjacentCard: step => steps.push(step)
  });
  vm.runInContext(block, ctx);

  // touchend 無 changedTouches 時退回 touchmove 最後座標（dx = -60, |dx| >= 56 且 > |dy| * 1.4）
  listeners.touchstart({ touches: [{ clientX: 200, clientY: 120 }], target: titleTarget });
  listeners.touchmove({ touches: [{ clientX: 140, clientY: 135 }] });
  listeners.touchend({ changedTouches: [] });
  assert.deepEqual(steps, [1]);

  // touchcancel 清空狀態後不應誤觸發換卡
  listeners.touchstart({ touches: [{ clientX: 140, clientY: 120 }], target: titleTarget });
  listeners.touchmove({ touches: [{ clientX: 210, clientY: 120 }] });
  listeners.touchcancel({});
  listeners.touchend({ changedTouches: [] });
  assert.deepEqual(steps, [1]);
});

test('社群上線打磨：詳情頂列跳至價格＋分享、單色地球 SVG、零結果挽回、卡片 ID 與新來源名稱', () => {
  assert.match(html, /data-detail-jump[^>]*><span data-i18n>跳至價格<\/span><span class="detail-price-short" data-i18n>價格<\/span><\/button><button type="button" class="detail-share detail-share-btn" data-detail-share/);
  assert.doesNotMatch(html, /class="lang-globe"[^>]*>🌐/);
  assert.match(html, /id="langBtn"[^>]*><span class="sr-only" data-i18n>語言與外觀 Language<\/span> <span class="lang-globe" aria-hidden="true"><svg /);
  assert.match(html, /class="empty-recovery"/);
  assert.match(band, /data-share-series/);
  assert.match(ui, /'dbs-fw-official':t\('七龍珠超 FW 官方卡表'\)/);
  assert.match(ui, /'union-arena-official':t\('UNION ARENA 官方卡表'\)/);
  assert.match(ui, /tcgplayer:'TCGplayer'/);
  assert.match(ui, /tcgapi:'TCG API'/);
  assert.match(ui, /class="detail-id-row"/);
  assert.match(ui, /data-copy-id=/);
  assert.match(ui, /回報此卡資料錯誤/);
  assert.match(ui, /data-count="\$\{items\.length\}"/);
  assert.match(ui, /outline:2px solid var\(--v2-ink,#1F1B16\)/);
});

test('1-C 熱門動漫作品捷徑與 1-A UNION ARENA 自動增量同步就緒', async () => {
  const [taxonomyRaw, v2, wf] = await Promise.all([
    readFile(new URL('../data/game-taxonomy.json', import.meta.url), 'utf8'),
    readFile(new URL('../look-v2.css', import.meta.url), 'utf8'),
    readFile(new URL('../.github/workflows/background-jobs.yml', import.meta.url), 'utf8')
  ]);
  const taxonomy = JSON.parse(taxonomyRaw);
  const ws = taxonomy.systems.find(s => s.id === 'weiss-schwarz');
  const ua = taxonomy.systems.find(s => s.id === 'union-arena');
  const frieren = ws.franchises.find(f => f.id === 'frieren');
  assert.equal(frieren.query, '芙莉蓮');
  for (const [id, label] of [['spy-family', '間諜家家酒'], ['oshi-no-ko', '我推的孩子'], ['bocchi-the-rock', '孤獨搖滾'], ['attack-on-titan', '進擊的巨人'], ['cho-kaguya-hime', '超時空輝夜姬']]) {
    const item = ws.franchises.find(f => f.id === id);
    assert.ok(item && item.status === 'active' && item.query && Array.isArray(item.aliases) && item.aliases.length > 0, `WS franchise ${id} 欄位齊全`);
    assert.match(band, new RegExp(`'${id}':t\\('${label}'\\)`), `series-band.js 含 ${label}`);
  }
  assert.ok(ua.franchises.length >= 8, 'UNION ARENA 至少收錄 8 部熱門作品');
  for (const id of ['jujutsu-kaisen', 'hunter-x-hunter', 'demon-slayer', 'sword-art-online', 'bleach', 'code-geass', 'my-hero-academia', 'uma-musume']) {
    const item = ua.franchises.find(f => f.id === id);
    assert.ok(item && item.nameZh && item.nameOriginal && item.query, `UA franchise ${id} 欄位齊全`);
  }
  assert.match(html, /id="homeFranchises"[^>]*class="franchise-shortcuts"|class="franchise-shortcuts"[^>]*id="homeFranchises"/);
  assert.match(band, /t\('熱門作品快選'\)/);
  assert.match(band, /data-franchise-game=/);
  assert.match(band, /data-franchise-query=/);
  assert.match(band, /window\.openFranchiseShortcut=openFranchiseShortcut/);
  assert.match(v2, /\/\* ===== 15\. 熱門動漫作品快選膠囊（1-C） ===== \*\//);
  assert.match(v2, /\.franchise-chip\{[^}]*min-height:var\(--btn-h\)/);
  assert.match(wf, /options:\s*\[[^\]]*union-arena-sync[^\]]*\]/);
  assert.match(wf, /node scripts\/import-union-arena\.mjs plan-new/);
  assert.match(wf, /node scripts\/import-union-arena\.mjs apply/);
  assert.match(wf, /union-arena-sync skipped:/);
});
