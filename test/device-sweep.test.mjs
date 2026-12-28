import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const cut = (source, start, end) => {
  const from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, `找得到 ${start}`);
  return source.slice(from, to);
};
const ui = read('ui-enhancements.js');
const lookV2 = read('look-v2.css');

test('滑過卡片的小視窗：不超出範圍，左右都放不下就不顯示', () => {
  const context = vm.createContext({ GAP: 12 });
  vm.runInContext(cut(ui, 'function peekSpot(', '\n  function show('), context);
  const spot = (left, right, bounds) => { const found = context.peekSpot({ left, right }, 280, bounds); return found && { ...found }; };
  const wall = { left: 0, right: 700 };
  assert.deepEqual(spot(0, 200, wall), { side: 'right', left: 212 });
  assert.deepEqual(spot(500, 700, wall), { side: 'left', left: 208 });
  assert.equal(spot(250, 450, wall), null, '中間那欄兩邊都不夠');
  assert.match(ui, /const spot=peekSpot\(r,w,\$\('modal'\)\?\.classList\.contains\('open'\)\?el\.closest\('\.cards'\)\.getBoundingClientRect\(\)/, '面板開著時以卡牆為界');
});

test('行情頁：讀取失敗顯示重試，真的沒資料才顯示原本那句', async () => {
  const button = { addEventListener(type, handler) { this.click = handler }, focus() {} };
  const section = { hidden: true, innerHTML: '', classList: { remove() {} }, querySelector: () => (section.innerHTML.includes('rails-retry') ? button : null) };
  const heading = { focused: false, focus() { this.focused = true } };
  let reply;
  const context = vm.createContext({
    window: {}, section, document: { getElementById: id => (id === 'marketTitle' ? heading : section) }, fetch: () => reply(), t: s => s, e: String,
    trendRows: [], trendMeta: {}, trendBySet: new Map(), placeTrendsSection() {}, series() {},
    betaValue: (row, keys, fallback) => fallback, betaTrendSource: () => '', betaTrendType: () => '', betaTrendScope: () => '', betaTrendState: () => '', betaDate: () => '',
  });
  const navigator = read('series-navigator.js');
  vm.runInContext(cut(ui, 'function renderPublicTrends(){', '\nfunction ') + '\nvar renderTrends=renderPublicTrends;let trendsStarted=false;\n' + cut(navigator, 'function loadTrends(){', '\n(()=>'), context);
  for (const failure of [async () => ({ ok: false, status: 429, json: async () => ({}) }), async () => ({ ok: false, status: 503, json: async () => ({}) }), async () => { throw new TypeError('offline') }]) {
    reply = failure;
    await context.reloadTrends();
    assert.match(section.innerHTML, /暫時讀不到參考價漲跌資料[\s\S]*重試/);
    assert.doesNotMatch(section.innerHTML, /目前沒有可驗證的漲勢資料/);
  }
  reply = async () => ({ ok: true, json: async () => ({ data: [], meta: {} }) });
  button.click({ currentTarget: button });
  await new Promise(resolve => setTimeout(resolve));
  assert.match(section.innerHTML, /目前沒有可驗證的漲勢資料/);
  assert.doesNotMatch(section.innerHTML, /重試/);
  assert.ok(heading.focused, '重試成功後按鈕消失，焦點移到頁面標題');
});

test('窄手機首頁的版本下拉：380px 以下每種語言都留得住字的寬度，日韓到 760px', () => {
  const css = read('look-archive.css'), row = 'body[data-view="landing"] .home-secondary-tools .browse-regions';
  const narrow = cut(css, '\n@media (max-width:380px){', '\n}');
  assert.ok(narrow.includes(`html.look-clean ${row}:not(#_#_){flex-wrap:wrap}`));
  assert.ok(narrow.includes(`html.look-clean ${row} select:not(#_#_){min-width:92px}`));
  assert.ok(narrow.includes(`html.look-clean:lang(en) ${row} select:not(#_#_){min-width:200px}`));
  assert.ok(css.includes(`html.look-clean:is(:lang(ja),:lang(ko)) ${row}:not(#_#_){flex-wrap:wrap}`));
});

test('卡片網址：視窗裡只有骨架時仍會去讀卡片', () => {
  assert.match(read('navigation-state.js'), /const earlyCard=[^\n]*\(!node\('modal'\)\?\.classList\.contains\('open'\)\|\|node\('detail'\)\?\.querySelector\('\.dsk'\)\)\?originalOpenCard/);
});

test('導覽：搜尋結果頁都不亮，其他頁照舊', () => {
  const button = nav => ({ dataset: { nav }, on: false, setAttribute() { this.on = true }, removeAttribute() { this.on = false } });
  const buttons = ['home', 'browse', 'collection', 'market'].map(button), body = { dataset: {} };
  const context = vm.createContext({ doc: { body, querySelectorAll: () => buttons }, picked: null });
  vm.runInContext(cut(read('look-showcase.js'), 'function syncNav(){', '\n\n'), context);
  const lit = dataset => { body.dataset = dataset; context.syncNav(); return buttons.filter(b => b.on).map(b => b.dataset.nav) };
  assert.deepEqual(lit({ view: 'landing', side: 'results' }), []);
  assert.deepEqual(lit({ view: 'landing' }), ['home']);
  assert.deepEqual(lit({ view: 'game', side: 'game' }), ['browse']);
  assert.deepEqual(lit({ view: 'collection', side: 'collection' }), ['collection']);
});

test('短手機收藏與願望單空狀態：縮小插畫與垂直留白，保留 44px CTA', () => {
  const shortPhone = lookV2.match(/@media\s*\(max-width:400px\)\s*and\s*\(max-height:700px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(shortPhone, /\.coll-empty\{[^}]*gap:8px[^}]*margin:8px auto/);
  assert.match(shortPhone, /\.coll-empty img\{[^}]*width:72px[^}]*height:72px/);
  assert.match(lookV2, /\.coll-empty-cta\{[^}]*min-height:var\(--btn-h\)/);
  assert.match(lookV2, /--btn-h:\s*44px/);
});

test('極矮手機收藏與願望單空狀態：隱藏插畫並將 CTA 移到說明前', () => {
  const veryShortPhone = lookV2.match(/@media\s*\(max-width:400px\)\s*and\s*\(max-height:600px\)\s*\{([\s\S]*?)\n\}/)?.[1] || '';
  assert.match(veryShortPhone, /\.coll-empty img\{display:none\}/);
  assert.match(veryShortPhone, /\.coll-empty-cta\{order:-1\}/);
});
