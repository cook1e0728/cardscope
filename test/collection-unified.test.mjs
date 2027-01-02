import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 收藏統一（數量就是收藏）、詳細頁收錄版本與收藏按鈕、手機快速入口的導覽格。純函式從原始碼切出來放進 vm。
const ui = readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../collection-store.js', import.meta.url), 'utf8');
const win = {};
new Function('window', storeSource)(win);
const CS = win.CollectionStore;
const between = (from, to) => { const start = ui.indexOf(from), end = ui.indexOf(to, start); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return ui.slice(start, end); };
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const tStub = (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k;

function collection({ stored = {}, legacy = [], watchlist = {}, confirmAnswer = true, failWrites = false } = {}) {
  const storage = new Map(Object.entries(stored)), asked = [];
  const sandbox = vm.createContext({
    CS, t: tStub, e: esc, watchlist, watchlistMeta: {}, legacyFavoriteIds: legacy, renderedCards: new Map(), currentCardRows: [], asked, repaints: [], repaintCollected: (...args) => { sandbox.repaints.push(args); sandbox.renderDetailCollect(); },
    uiLocal: { get: (key, fallback) => storage.get(key) || fallback, set: (key, value) => { if (failWrites) return false; storage.set(key, value); return true; } },
    wallPrinting: () => null, name: card => card.nameZh, cards() {}, renderDetailCollect() {}, showCollectionToast() {}, allKnownCards: () => [], cardSnapshot: (card, key) => ({ id: key, nameZh: card.nameZh }),
    confirm: message => { asked.push(message); return confirmAnswer; }
  });
  const load = () => vm.runInContext([between('// 數量就是收藏', 'function allKnownCards'), between('function persistCollection', 'const cardscopeBaseFilteredCards'), between('// ☆ 與詳細頁的按鈕共用', 'function showCollectionToast'), between('function setWatchQuantity', 'function watchlistEntries'), between('// 「我的收藏」= 數量 > 0', 'function renderWatchlistSummary')].join('\n'), sandbox);
  load();
  return { sandbox, storage, run: code => vm.runInContext(code, sandbox) };
}

test('migration: old stars become quantity 1 once, counts stay, the old keys are kept, a failed write is retried next load', () => {
  const stored = { 'cardscope-favorites': '["a","b"]' };
  const first = collection({ stored, legacy: ['a', 'b'], watchlist: { b: 3 } });
  assert.deepEqual(JSON.parse(first.storage.get('cardscope-watchlist')), { b: 3, a: 1 });
  assert.equal(first.storage.get('cardscope-collection-unified'), '1');
  assert.equal(first.storage.get('cardscope-favorites'), '["a","b"]', 'the old star list is left untouched as a backup');
  assert.equal(first.run('watchQuantity("a")'), 1);
  assert.equal(first.run('watchQuantity("b")'), 3);

  const again = collection({ stored: { ...Object.fromEntries(first.storage) }, legacy: ['a', 'b', 'z'], watchlist: { b: 3 } });
  assert.equal(again.run('watchQuantity("z")'), 0, 'already migrated: the old list is not read again, so a removed card does not come back');

  const failing = collection({ legacy: ['a'], failWrites: true });
  assert.equal(failing.run('watchQuantity("a")'), 1, 'still shown for this visit');
  assert.equal(failing.storage.has('cardscope-collection-unified'), false, 'not marked done, so the next load tries again');
});

test('收藏是開關：☆ 收藏（數量 1），再按一下直接取消；只有填過品況、版本或備註才先問', () => {
  const c = collection({ legacy: [], watchlist: {} });
  c.sandbox.renderedCards.set('a', { nameZh: '皮卡丘' });
  assert.equal(c.run('isFavorite("a")'), false);
  c.run('toggleFavorite("a")');
  assert.equal(c.run('watchQuantity("a")'), 1, 'an empty star sets the quantity to 1');
  assert.equal(c.run('isFavorite("a")'), true);
  c.run('toggleFavorite("a")');
  assert.equal(c.run('watchQuantity("a")'), 0);
  assert.equal(c.sandbox.asked.length, 0, 'a bare card is cancelled without asking');
  assert.deepEqual(c.sandbox.repaints.at(-1), ['a', 1, 0], 'one single-card repaint per change');
  // older collections may hold several copies; with the count hidden, cancelling is still one press
  c.run('setWatchQuantity("multi",3)');
  c.run('toggleFavorite("multi")');
  assert.equal(c.run('watchQuantity("multi")'), 0);
  assert.equal(c.sandbox.asked.length, 0);
  // a saved condition, version or note is lost on cancel, so that asks
  for (const field of ['condition', 'finish', 'note']) {
    const key = 'n-' + field;
    c.run('setWatchQuantity("' + key + '",1)');
    c.run('watchlistMeta["' + key + '"]={...watchlistMeta["' + key + '"],' + field + ':"x"}');
    c.sandbox.confirm = () => { c.sandbox.asked.push(field); return false; };
    c.run('toggleFavorite("' + key + '")');
    assert.equal(c.run('watchQuantity("' + key + '")'), 1, field + ': declining keeps the card');
  }
  assert.equal(c.sandbox.asked.length, 3);
  c.sandbox.confirm = message => { c.sandbox.asked.push(message); return true; };
  c.run('toggleFavorite("n-note")');
  assert.equal(c.run('watchQuantity("n-note")'), 0, 'confirmed: cancelled');
  assert.equal(c.run('"n-note" in watchlistMeta'), false, 'removing also drops the saved note');
});

test('one count everywhere: 款數 and 張數 come from quantity only, so the filter button and the collection window agree', () => {
  const c = collection({ legacy: [], watchlist: { a: 2, b: 1, c: 'x', d: 0 } });
  assert.deepEqual(JSON.parse(c.run('JSON.stringify(collectionIds())')), ['a', 'b']);
  assert.equal(c.run('collectionTotal()'), 2, 'one card counts once, even an older entry with 2 copies');
  assert.doesNotMatch(ui, /favoriteIds/, 'no second star list is kept');
  // the 全部／已收藏／還缺 group reuses the stored cardscope-favorites-only switch; the count lives in the summary line, not on the button
  assert.match(ui, /const current=missingOnlyActive\(\)\?'missing':favoritesOnly\?'owned':'all'/);
  assert.match(ui, /uiLocal\.set\('cardscope-favorites-only',favoritesOnly\?'1':'0'\)/);
  assert.match(ui, /filteredCards=function\(rows\)\{const result=cardscopeBaseFilteredCards\(rows\);const owned=favoritesOnly\?result\.filter\(card=>isFavorite\(entryKey\(card\)\)\)/);
  assert.match(ui, /function collectionItems\(\)\{return CS\.itemsFromLegacy\(\[\],watchlist,watchlistMeta\)\.filter\(item=>item\.quantity>0\)\}/);
  assert.match(ui, /const quantity=CS\.collectedQuantity\(item\);if\(quantity>0\)watchlist\[item\.id\]=quantity/, 'importing an old star-only backup gives quantity 1');
});

test('collection page: wall rows keep the saved snapshot, the side list counts only games that are known, and version labels follow the game', () => {
  assert.match(ui, /choiceLabels\(meta\.choices\|\|\[\],meta\.game\)/);
  assert.match(ui, /bindPriceTrend\(c\.game,m,c/);
  assert.doesNotMatch(ui, /最近瀏覽系列|collStatRecent|recentSeriesCount|collectionGameCount/);
  const meta = { a: { v: 1, game: 'pokemon', region: 'JP', seriesId: 's1', nameZh: '皮卡丘', officialCardNumber: '025', rarity: 'RR', image: 'https://x.test/a.png', version: '版本 2' }, b: { v: 1, game: 'onepiece' }, c: {} };
  const sandbox = vm.createContext({ t: tStub, printedNumber: (game, raw) => raw || '', collectionUi: { filter: { game: '', series: '' }, failed: new Set() }, watchlistMeta: meta, G: () => ({}), window: { CARD_GAMES: [{ id: 'pokemon', name: '寶可夢' }, { id: 'onepiece', name: '航海王' }] }, e: esc, seriesLabel: id => id });
  vm.runInContext(between('const collectionGameName', 'window.collectionFilterLabel') + between('function needsPokemonEdition(', 'const keptBothText='), sandbox);
  const run = code => vm.runInContext(code, sandbox);
  const rows = ['a', 'b', 'c'].map(id => run(`collectionWallRow({id:'${id}'})`));
  assert.deepEqual([rows[0].region, rows[0].seriesId, rows[0].printings[0].cardId, rows[0].printings[0].imageUrl, rows[0].printings[0].metadata.variantName, rows[0].__collection], ['JP', 's1', 'a', 'https://x.test/a.png', '版本 2', true]);
  assert.match(rows[2].nameZh, /卡片資料載入中（c）/, 'an entry without a snapshot says so');
  sandbox.collectionUi.failed.add('c');
  assert.match(run("collectionWallRow({id:'c'})").nameZh, /查無這張卡的資料（c）/);
  sandbox.rows = rows;
  const side = run('collectionSideHtml(rows)');
  assert.match(side, /全部收藏<\/span><span class="coll-side-count">3</);
  assert.equal(side.match(/data-coll-game=/g).length, 2, 'cards without a known game get no game button');
  assert.doesNotMatch(side, /data-coll-series=/, 'series only open under the chosen game');
  run("collectionUi.filter.game='pokemon'");
  assert.match(run('collectionSideHtml(rows)'), /data-coll-game="pokemon" data-coll-series="s1"/);
  assert.equal(run("collectionRowMatches({game:'pokemon',seriesId:'s1'})"), true);
  assert.equal(run("collectionRowMatches({game:'onepiece',seriesId:''})"), false);
  assert.match(ui, /function shownFinish\(item\)\{return item\.finish\|\|CS\.soleFinish\(/, 'a card with one price version shows it as the default 閃卡版本 (display only)');
});

// --- detail page: 收錄版本
const lnSource = html.match(/ln=l=>.*?(?=,original=)/)[0];
const detail = vm.createContext({
  e: esc, t: tStub, C: { series: [
    { id: 'pokemon-official-tw-m4', nameZh: '忍者飛旋', officialCode: 'M4', region: 'TW' },
    { id: 'pokemon-tcgdex-ja-m4', nameJa: 'ニンジャスピナー', officialCode: 'M4', region: 'JP' }
  ] },
  rn: (r, g) => r === 'TW' && (g?.id || g) === 'onepiece' ? '亞洲日文版' : ({ TW: '台版', JP: '日版', US: '美版' }[r] || r),
  cardGameId: card => typeof card?.game === 'object' ? card.game.id : card?.game,
  wallPrinting: () => null,
  DETAIL_SOURCE_NAMES: {}
});
vm.runInContext(`${lnSource};\n${between('function cardNumberLabel', 'function cardPriceLabel')}\n${between('// 系列名要跟隨', '// ADR 0042')}\n${between('// 收錄版本列', '// 詳細頁的收藏按鈕')}`, detail);
const run = code => vm.runInContext(code, detail);

test('收錄版本: One Piece Taiwan printings read 日文, not 繁體中文; other games keep the stored language', () => {
  assert.equal(run(`printingLanguage({region:'TW',language:'zh-Hant-TW'},'onepiece')`), '日文');
  assert.equal(run(`printingLanguage({region:'ASIA',language:'en'},'onepiece')`), '英文');
  assert.equal(run(`printingLanguage({region:'TW',language:'zh-TW'},'pokemon')`), '繁體中文');
  assert.equal(run(`printingLanguage({region:'JP',language:'ja-JP'},'pokemon')`), '日文');
});

test('收錄版本: _p1／_r2 parallel cards are labelled 異圖 N, ordinary printings are not', () => {
  assert.equal(run(`parallelLabel({imageUrl:'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB01-001_p1.png?261007',cardId:'x'},'onepiece')`), '異圖 1');
  assert.equal(run(`parallelLabel({imageUrl:'https://a/b/OP01-001_r2.png',cardId:'x'},'onepiece')`), '異圖 2');
  assert.equal(run(`parallelLabel({imageUrl:null,cardId:'onepiece-official-eb01-001-p2'},'onepiece')`), '異圖 2', 'no image: the card id suffix is used for One Piece');
  assert.equal(run(`parallelLabel({imageUrl:'https://a/b/EB01-001.png?261007',cardId:'onepiece-official-eb01-001'},'onepiece')`), '');
  assert.equal(run(`parallelLabel({imageUrl:null,cardId:'pokemon-promo-p1'},'pokemon')`), '', 'a card id suffix means nothing outside One Piece');
  assert.match(ui, /parallelLabel\(p,(?:cardGameId\(c\)|gid)\)\?` · <span class="badge">/);
});

test('收錄版本: the series name follows the displayed printing, never the Taiwan one for a Japanese card', () => {
  const tw = { id: 'pokemon-official-tw-m4', nameZh: '忍者飛旋', officialCode: 'M4', region: 'TW' };
  const jp = { seriesId: 'pokemon-tcgdex-ja-m4', region: 'JP', localSetCode: 'M4' };
  const out = run(`detailInfoMeta(${JSON.stringify({ game: 'pokemon', series: tw })},[],${JSON.stringify(jp)})`);
  assert.match(out, /ニンジャスピナー<span class="nowrap">（日版・M4）/);
  assert.doesNotMatch(out, /忍者飛旋|台版/);
  assert.match(run(`detailInfoMeta(${JSON.stringify({ game: 'pokemon', series: tw })},[],${JSON.stringify({ seriesId: tw.id, region: 'TW' })})`), /忍者飛旋<span class="nowrap">（台版・M4）/);
  const unknown = run(`detailInfoMeta(${JSON.stringify({ game: 'pokemon', series: tw })},[],${JSON.stringify({ seriesId: 'not-in-catalog', region: 'JP', localSetCode: 'M4' })})`);
  assert.match(unknown, /系列待補（日版・M4）/, 'a series the catalog cannot name is said to be missing, not replaced by the Taiwan name');
  assert.doesNotMatch(unknown, /忍者飛旋/);
  assert.match(run(`detailInfoMeta(${JSON.stringify({ game: 'onepiece', series: { id: 's', nameZh: '補充包', region: 'ASIA' } })},[],${JSON.stringify({ seriesId: 's', region: 'ASIA' })})`), /補充包（亞洲英文版|ASIA/);
});

test('收錄版本: Yu-Gi-Oh! shows the printed number first with the passcode as secondary; "unspecified" sets say 系列未標示', () => {
  const card = { game: 'yugioh', officialCardNumber: '1280391' };
  const out = run(`detailNumber(${JSON.stringify(card)},{localCardNumber:'BETB-EN060'})`);
  assert.match(out, /^BETB-EN060 <small class="meta" title="[^"]*">密碼 1280391<\/small>$/);
  assert.equal(run(`detailNumber(${JSON.stringify(card)},{localCardNumber:'1280391'})`), '1280391', 'when the printing only knows the passcode there is nothing else to show');
  assert.equal(run(`detailNumber(${JSON.stringify({ game: 'pokemon', officialCardNumber: '083' })},{localCardNumber:'211'})`), '211', 'non-Yu-Gi-Oh! cards prefer the selected printing number');
  assert.equal(run(`detailNumber(${JSON.stringify({ game: 'pokemon', officialCardNumber: '039/165' })},{})`), '039/165', 'falls back to cardNumberLabel when the selected printing has no localCardNumber');
  assert.equal(run(`detailNumber(${JSON.stringify({ game: 'pokemon', officialCardNumber: '039/165' })},{localCardNumber:'039'})`), '039/165', 'same number keeps the fuller official form');
  assert.equal(run(`detailNumber(${JSON.stringify({ game: 'yugioh', officialCardNumber: 'QCCU-JP002' })},{localCardNumber:'QCCU-JP002'})`), 'QCCU-JP002');
  assert.equal(run(`setCodeText('unspecified')`), '');
  assert.equal(run(`setCodeText('SV6a')`), 'SV6a');
  assert.match(ui, /setCodeText\(p\.localSetCode\)\|\|t\('系列未標示'\)/);
  assert.match(ui, /<dt>\$\{t\('卡號'\)\}<\/dt><dd>\$\{detailNumber\(c,selectedPrinting\)\}/);
});

// --- detail page: 收藏按鈕
test('詳細頁收藏按鈕: 卡名右側寶箱一鍵切換（aria-pressed＋名稱），下方只留願望單，不顯示張數，44px targets', () => {
  const c = collection({ watchlist: {} });
  const slot = { dataset: { detailCollect: 'k1' }, innerHTML: '', contains: () => false, querySelector: () => null };
  const attrs = {}, head = { setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; }, title: '', innerHTML: '' };
  Object.assign(c.sandbox, { document: { querySelector: sel => sel.includes('head-collect') ? head : slot, activeElement: null }, collectionEditorHtml: () => '', onCollectionField() {}, chooseCollectionVersion() {}, pinCard() {}, detailCard: null });
  vm.runInContext(between('function renderDetailCollect', '// ── 詳細資料（ADR 0076'), c.sandbox);
  c.run('renderDetailCollect()');
  assert.equal(attrs['aria-pressed'], 'false');
  assert.match(head.innerHTML, />點我加入收藏</, 'visible hint is the button name');
  assert.equal(attrs['aria-label'], undefined, 'no aria-label that would differ from the visible text');
  assert.equal(head.title, '加入收藏');
  assert.doesNotMatch(slot.innerHTML, /data-collect-act="toggle"/, 'the toggle moved next to the name');
  assert.match(slot.innerHTML, /data-collect-act="wish"/);
  head.onclick();
  assert.equal(c.run('watchQuantity("k1")'), 1);
  assert.equal(attrs['aria-pressed'], 'true');
  assert.match(head.innerHTML, />已收藏</);
  assert.equal(head.title, '已收藏，按一下取消');
  assert.doesNotMatch(slot.innerHTML, /×|data-collect-act="(?:inc|dec)"/, 'no count, no ±');
  head.onclick();
  assert.equal(c.run('watchQuantity("k1")'), 0);
  assert.equal(attrs['aria-pressed'], 'false');
  assert.match(ui, /<div class="detail-head"><div class="detail-title-row"><h2>\$\{e\(wallName\(c\)\)\}<\/h2>\$\{release\?'':'<button type="button" class="detail-head-collect" data-head-collect data-collect-act="toggle"/, 'chest sits right of the card name');
  assert.match(ui, /<div class="detail-actions">\$\{release\?[^\n]*?`:`<div class="detail-collect" data-detail-collect="\$\{e\(collectKey\)\}"/, 'wish and editor stay in detail-actions');
  assert.match(readFileSync(new URL('../look-v2.css', import.meta.url), 'utf8'), /#detail \.detail-head-collect\{flex:none;width:auto;height:44px;min-width:44px/);
});

// --- phone quick grid
test('手機快速入口: the 2x5 grid is gone (the sidebar sheet owns game navigation); the tour is still reached from 重看導覽', () => {
  assert.doesNotMatch(ui, /installMobileQuickGrid|mobile-quick-grid|mqg-tile/);
  assert.doesNotMatch(ui, /label:'遊戲王日文'|label:'新手導覽'/);
  assert.match(readFileSync(new URL('../look-showcase.js', import.meta.url), 'utf8'), /重看導覽/);
});
