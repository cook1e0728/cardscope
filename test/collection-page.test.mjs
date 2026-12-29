import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 重新設計 v2 階段 5：收藏頁（?view=collection）與行情頁（?view=market）。路由與上一頁、管理選單、匯入失敗不毀資料、側板改品況／備註會存下來。
// 畫面細節（卡牆標籤、側欄、escape）在 collection-unified／escape-markup／collection-store；SEO 在 seo.test。真瀏覽器的流程在 scripts/beta-browser-smoke.mjs。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ui = read('ui-enhancements.js'), nav = read('navigation-state.js'), html = read('index.html'), rails = read('home-rails.js'), events = read('market-events.js'), switcher = read('game-switcher.js');
const win = {};
new Function('window', read('collection-store.js'))(win);
const CS = win.CollectionStore;
const between = (from, to) => { const start = ui.indexOf(from), end = ui.indexOf(to, start); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return ui.slice(start, end); };
const backup = items => JSON.stringify({ app: 'cardscope-collection', version: 2, exportedAt: '2026-11-13T00:00:00.000Z', items });

test('route: 我的收藏 and 行情 are SPA views — pushState then restore, popstate restores, so the back button returns to the page before', () => {
  assert.match(nav, /const SITE_VIEWS=\['about','privacy','collection','market','list'\]/);
  assert.match(nav, /history\.pushState\(\{\},'',view\?`\$\{location\.pathname\}\?view=\$\{view\}`:location\.pathname\);\s*return turnTo\(readLocation\(\)\)/, 'openView pushes a new history step (never replaceState)');
  assert.match(nav, /window\.addEventListener\('popstate',event=>\{\s*if\(skipRestore\)\{skipRestore=false;return\}\s*return turnTo\(readLocation\(\),event\);/);
  assert.match(nav, /game:allowedGames\.has\(requestedGame\)&&!\['collection','market','list'\]\.includes\(view\)\?requestedGame:'all'/, 'these pages belong to no game');
  assert.match(ui, /function openCollection\(\)\{return window\.openView\?\.\('collection'\)\}/);
  assert.match(switcher, /scope\.openCollection\(\)/, '頂欄與底部導覽的收藏鈕走 openCollection');
  assert.match(switcher, /\['collection','market','list','about','privacy'\]\.includes\(document\.body\?\.dataset\?\.view\)&&typeof scope\.openView==='function'\)return Promise\.resolve\(scope\.openView\(''\)\)/, '圖鑑鈕從這些獨立頁先回首頁');
  assert.doesNotMatch(ui + html, /collectionDialog|collection-dialog|showModal\(\).*collection/, 'the old collection dialog is gone');
});

test('market page entries: header/bottom nav, homepage movers & prizes links (a[data-spa]), the collection page text link, and the footer link', () => {
  assert.match(rails, /href="\/\?view=market#trendsSection" data-spa>\$\{t\('看參考價漲跌'\)\} →<\/a>/);
  assert.match(rails, /href="\/\?view=market#trendsSection" data-spa>\$\{t\('看完整行情'\)\} →<\/a>/);
  assert.match(ui, /<a class="coll-market-link" href="\/\?view=market" data-spa>看卡牌行情<\/a>/);
  assert.match(html, /<a href="\/\?view=market" data-spa>行情<\/a>/);
  assert.equal((html.match(/<nav class="bottom"[\s\S]*?<\/nav>/)[0].match(/<button /g) || []).length, 4);
  assert.match(html, /<h2 id="marketTitle" role="heading" aria-level="1" tabindex="-1" data-i18n>行情<\/h2>/);
  assert.match(events, /if\(view\.view!=='market'\)\{section\.hidden=true;return\}/, 'events are fetched only on the market page');
});

test('manage menu: Esc closes it wherever focus is, and leaves other windows alone', () => {
  const run = ({ hidden = false, dialog = null, defaultPrevented = false, detail = '' } = {}) => {
    const log = [], button = { focus: () => log.push('focus') }, menu = { hidden };
    const ctx = vm.createContext({ $: id => ({ collManageBtn: button, collMenu: menu, modal: { classList: { contains: () => Boolean(detail) } } })[id], window: { detailMode: () => detail }, document: { querySelector: () => dialog }, setManageMenu: open => log.push(open) });
    vm.runInContext(between('function onManageEsc', 'function onCollectionKey'), ctx);
    ctx.onManageEsc({ key: 'Escape', defaultPrevented, target: { closest: () => null }, preventDefault: () => log.push('prevent'), stopPropagation: () => log.push('stop') });
    return log;
  };
  assert.deepEqual(run(), ['prevent', 'stop', false, 'focus']);
  assert.deepEqual(run({ detail: 'panel' }), ['prevent', 'stop', false, 'focus'], 'the card side panel stays open under the menu');
  assert.deepEqual(run({ detail: 'dialog' }), [], 'a card window covering the menu closes first');
  assert.match(ui, /addEventListener\('keydown',onManageEsc,true\)/, 'capture: runs before navigation-state closes the panel');
  assert.deepEqual(run({ hidden: true }), []);
  assert.deepEqual(run({ dialog: {} }), [], 'an open dialog keeps its own Esc');
  assert.deepEqual(run({ defaultPrevented: true }), [], 'an Esc already used by another window');
});

test('manage menu: 管理鈕被側板擠到左邊時，下拉改從按鈕左緣展開，不超出畫面左邊', () => {
  const open = (menuLeft, before = []) => {
    const classes = new Set(before);
    const menu = { hidden: true, scrollIntoView() {}, getBoundingClientRect: () => ({ left: classes.has('from-left') ? 32 : menuLeft }), classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), remove: name => classes.delete(name) } };
    const ctx = vm.createContext({ $: id => ({ collManageBtn: { setAttribute() {} }, collMenu: menu })[id], document: { querySelector: () => null, querySelectorAll: () => [] }, matchMedia: () => ({ matches: false }) });
    vm.runInContext(between('function setManageMenu', 'function exportCollection'), ctx);
    ctx.setManageMenu(true);
    return classes.has('from-left');
  };
  assert.equal(open(-76), true, '1280／1440 開著側板');
  assert.equal(open(698), false, '沒開側板：照舊靠按鈕右緣');
  assert.equal(open(698, ['from-left']), false, '關掉側板後再開，回到原位');
  assert.match(read('look-v2.css'), /@media \(min-width:761px\)\{\.coll-menu\.from-left\{right:auto;left:0\}\}/, '手機的底部抽屜不套用');
});

test('manage menu: a real menu (aria, arrow keys, Esc closes only the menu and returns focus), every action says what happened', () => {
  const keys = between('function onManageEsc', 'function onCollectionChange');
  assert.match(keys, /Escape/);
  assert.match(keys, /preventDefault/, 'Esc is consumed so the side panel stays open (navigation-state skips defaultPrevented)');
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Tab']) assert.ok(keys.includes(key), key);
  const item = between('function onManageItem', 'function onCollectionClick');
  assert.match(item, /\$\('collManageBtn'\)\?\.focus\(\)/, 'focus returns to the 管理 button');
  assert.match(item, /downloadWatchlistCsv\(\);collectionStatus\(`已下載清單 CSV（\$\{collectionItems\(\)\.length\} 款）。`\)/);
  assert.match(item, /\$\('collFile'\)\?\.click\(\)/, 'import opens the file picker; nothing is read until a file is chosen');
});

// 切出匯入的兩個函式放進 vm：壞檔、超大檔、寫入失敗都不能動到既有收藏。
function importHarness(existing) {
  const statuses = [], commits = [];
  const sandbox = vm.createContext({
    CS, collectionUi: { pending: null, pricesState: 'idle', showSeries: false }, statuses, commits,
    collectionStatus: message => statuses.push(message), renderCollectionExtras() {}, $: () => null, collectionItems: () => existing,
    commitItems: items => { commits.push(items); return sandbox.storageOk; }, storageOk: true, confirm: () => true,
    refreshGrid() {}, resolveCollection: async () => {}, rerenderCollection() {}, loadCollectionPrices: async () => {}, loadSeriesTotals() {}
  });
  vm.runInContext(between('async function importCollectionFile', '// 側板的欄位'), sandbox);
  return sandbox;
}
const fileOf = (text, name = 'backup.json') => ({ name, size: text.length, text: async () => text });
const mine = [{ id: 'a', canonicalId: '', favorite: false, quantity: 3, condition: 'NM', finish: '', note: 'keep me' }];

test('import: a file that is not a CardSeek backup, too big or unreadable leaves the existing collection untouched and says so', async () => {
  for (const text of ['{ nope', JSON.stringify({ app: 'other', version: 2, items: [] }), backup([]).replace('"version":2', '"version":9')]) {
    const sb = importHarness(mine);
    await sb.importCollectionFile(fileOf(text));
    assert.equal(sb.collectionUi.pending, null, text.slice(0, 20));
    assert.deepEqual(sb.commits, []);
    assert.match(sb.statuses.at(-1), /沒有匯入：.*既有收藏沒有變動/);
  }
  const big = importHarness(mine);
  await big.importCollectionFile({ name: 'big.json', size: CS.LIMITS.fileMaxChars + 1, text: async () => assert.fail('a too-big file is never read') });
  assert.match(big.statuses.at(-1), /檔案過大/);
  const unreadable = importHarness(mine);
  await unreadable.importCollectionFile({ name: 'x.json', size: 10, text: async () => { throw new Error('boom'); } });
  assert.match(unreadable.statuses.at(-1), /讀不到這個檔案。既有收藏沒有變動/);
  assert.deepEqual(unreadable.commits, []);
});

test('import: a good file only becomes a preview; nothing is written until 確認匯入, and a failed write says the old collection stays', async () => {
  const sb = importHarness(mine);
  await sb.importCollectionFile(fileOf(backup([{ id: 'b', quantity: 2 }, { id: 'a', quantity: 1 }])));
  assert.equal(sb.collectionUi.pending.parsed.items.length, 2);
  assert.deepEqual(sb.commits, [], 'the preview does not write');
  sb.storageOk = false;
  await sb.confirmCollectionImport();
  assert.equal(sb.commits.length, 1);
  assert.match(sb.statuses.at(-1), /無法寫入瀏覽器儲存空間.*匯入已取消，既有收藏沒有變動/);
  assert.ok(sb.collectionUi.pending, 'the preview stays so the user can retry after exporting');
  const merged = sb.commits[0];
  assert.equal(merged.find(row => row.id === 'a').quantity, 3, 'merge keeps the larger quantity, never adds up');
  assert.equal(merged.find(row => row.id === 'a').note, 'keep me');
  sb.storageOk = true;
  await sb.confirmCollectionImport();
  assert.equal(sb.collectionUi.pending, null);
  assert.match(sb.statuses.at(-1), /已匯入：新增 1 筆、更新 0 筆/);
});

test('side panel: condition, 閃卡版本 and note save on every change; the note is cut at the limit; a failed write warns', () => {
  const meta = { a: { id: 'a', game: 'pokemon' } }, statuses = [];
  const sandbox = vm.createContext({ CS, watchlistMeta: meta, persistCollection: () => sandbox.ok, ok: true, collectionStatus: m => statuses.push(m), refreshCollectionValue() {} });
  vm.runInContext(between('function onCollectionField', '// 舊資料的作品層 ID'), sandbox);
  sandbox.onCollectionField({ dataset: { collField: 'condition' }, value: 'LP' }, 'a');
  assert.deepEqual([meta.a.condition, meta.a.game], ['LP', 'pokemon'], 'other snapshot fields are kept');
  sandbox.onCollectionField({ dataset: { collField: 'note' }, value: 'n'.repeat(CS.LIMITS.noteMax + 50) }, 'a');
  assert.equal(meta.a.note.length, CS.LIMITS.noteMax);
  sandbox.onCollectionField({ dataset: { collField: 'finish' }, value: 'holo' }, 'a');
  assert.equal(meta.a.finish, 'holo');
  assert.deepEqual(statuses, []);
  sandbox.ok = false;
  sandbox.onCollectionField({ dataset: { collField: 'note' }, value: 'x' }, 'a');
  assert.match(statuses.at(-1), /無法寫入瀏覽器儲存空間/);
  sandbox.onCollectionField({ dataset: {}, value: 'x' }, 'a');
  sandbox.onCollectionField({ dataset: { collField: 'note' }, value: 'x' }, '');
  assert.equal(statuses.length, 1, 'no field or no id: nothing happens');
});

test('export + CSV: the backup file name carries the date, the status line says what was saved, and the export round-trips through the importer', () => {
  assert.match(ui, /filename=`cardscope-collection-\$\{window\.taipeiDate\(\)\}\.json`;downloadFile\(filename/);
  const items = [{ id: 'a', canonicalId: '', favorite: false, quantity: 2, condition: 'LP', finish: '', note: 'hello', seriesId: 's', game: 'pokemon', region: 'JP' }];
  const parsed = CS.parseImport(JSON.stringify(CS.exportBackup(items)));
  assert.deepEqual(parsed.items, items);
  assert.equal(parsed.problems.length, 0);
});

test('another tab changed the collection: this tab reloads it in memory, so its next save does not overwrite the other tab', () => {
  const store = { 'cardscope-watchlist': '{"a":1,"b":2}', 'cardscope-watchlist-meta': '{"b":{"id":"b"}}' };
  const sandbox = vm.createContext({ watchlist: { a: 1 }, watchlistMeta: {}, refreshed: 0, localStorage: { getItem: key => store[key] ?? null } });
  Object.assign(sandbox, { CS, uiLocal: { get: (key, fallback) => store[key] ?? fallback }, refreshGrid: () => { sandbox.refreshed++; } });
  const at = ui.indexOf('function readUiObject');
  vm.runInContext(ui.slice(at, ui.indexOf('\n', at)) + '\n' + between('const HELD_KEY=', '// 舊 ☆ 清單只在') + between('let heldTimer', 'function reloadCollectionFromStorage') + between('function reloadCollectionFromStorage', "window.addEventListener?.('storage'"), sandbox);
  sandbox.reloadCollectionFromStorage({ key: 'cardscope-favorites-only' });
  assert.deepEqual({ ...sandbox.watchlist }, { a: 1 }, 'unrelated keys are ignored');
  assert.equal(sandbox.refreshed, 0);
  sandbox.reloadCollectionFromStorage({ key: 'cardscope-watchlist' });
  assert.deepEqual({ ...sandbox.watchlist }, { a: 1, b: 2 });
  assert.equal(JSON.stringify(sandbox.watchlistMeta), '{"b":{"id":"b"}}');
  assert.equal(sandbox.refreshed, 1);
  assert.match(ui, /window\.addEventListener\?\.\('storage',reloadCollectionFromStorage\)/);
});

test('ADR 0064: collection valuation & account button use localPrice() multi-currency and t() i18n', () => {
  const usdPrice = v => `$${(Number(v) / 32).toFixed(2)}`;
  const tEn = (k, vars) => (vars ? String(k).replace(/\{(\w+)\}/g, (m, n) => (Object.prototype.hasOwnProperty.call(vars, n) ? String(vars[n]) : m)) : k);
  const sandbox = vm.createContext({
    CS,
    t: tEn,
    e: s => String(s ?? ''),
    localPrice: usdPrice,
    collectionUi: { pricesState: 'ready', priceMeta: null, filter: { list: '' } }, shopReady: () => true,
    uiLocal: { get: () => '[{"d":"2026-12-01","p":{"cardmarket":320},"n":1,"t":1,"c":0},{"d":"2026-12-02","p":{"cardmarket":640},"n":1,"t":1,"c":0}]', set() {} }
  });
  vm.runInContext(between('function valueHtml', 'function panelPriceHtml'), sandbox);
  const val = { total: 1, counted: 1, uncounted: [], byProvider: { cardmarket: { twd: 640, entries: 1, missingFx: 0 } }, dateFrom: '2026-12-02', dateTo: '2026-12-02', cost: { total: 0, entries: 0, byProvider: {} } };
  assert.match(sandbox.collectionValueLine(val), /\$20\.00/);
  assert.match(sandbox.valueHtml(val), /\$20\.00/);
  assert.match(sandbox.valueHtml(val), /\$10\.00/);
  assert.match(ui, /btn\.innerHTML=kind==='login'\?`\$\{GOOGLE_G_ICON\}<span>\$\{t\('用 Google 登入同步'\)\}<\/span>`:kind==='logout'\?t\('登出'\):t\('同步設定'\)/);

  const krwSandbox = vm.createContext({
    CS,
    t: tEn,
    e: s => String(s ?? ''),
    localPrice: v => `₩${Math.round(Number(v) * 43).toLocaleString('en-US')}`,
    collectionUi: { pricesState: 'ready', priceMeta: null, filter: { list: '' } }, shopReady: () => true,
    uiLocal: { get: () => '[{"d":"2026-12-01","p":{"cardmarket":100000},"n":1,"t":1,"c":0},{"d":"2026-12-02","p":{"cardmarket":300000},"n":1,"t":1,"c":0}]', set() {} }
  });
  vm.runInContext(between('function valueHtml', 'function panelPriceHtml'), krwSandbox);
  const svg = krwSandbox.valueHistoryHtml([
    { d: '2026-12-01', p: { cardmarket: 100000 }, n: 1, t: 1, c: 0 },
    { d: '2026-12-02', p: { cardmarket: 300000 }, n: 1, t: 1, c: 0 }
  ]);
  assert.match(svg, /₩12,900,000/, 'Y 軸最高值應套用 fmtMoney');
  assert.match(svg, /₩4,300,000/, 'Y 軸最低值應套用 fmtMoney');
  const lineX1 = Number(svg.match(/<line x1="(\d+)"/)?.[1] || 0);
  assert.ok(lineX1 > 48, `長金額 Y 軸 padL 應加寬（目前 ${lineX1}）`);
});
