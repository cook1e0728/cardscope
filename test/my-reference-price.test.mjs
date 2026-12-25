import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 我的參考價：使用者自己填的日圓價，只跟著自己的收藏；鞋店（SNKRDUNK）按鈕只是外連。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ui = read('ui-enhancements.js');
const win = {};
new Function('window', read('collection-store.js'))(win);
const CS = win.CollectionStore;
const between = (from, to) => { const start = ui.indexOf(from), end = ui.indexOf(to, start); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return ui.slice(start, end); };
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const tStub = (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => n in v ? String(v[n]) : m) : k;
const own = { id: 'a', quantity: 1, refJpy: 5000, refDate: '2026-12-22' };

test('收藏資料：驗證、只留在收藏中的卡、合併、同步', () => {
  const clean = CS.normalizeItem(own);
  assert.equal(clean.refJpy, 5000);
  assert.equal(clean.refDate, '2026-12-22');
  for (const refJpy of [-1, 1.5, '500', CS.LIMITS.refJpyMax + 1]) assert.equal(CS.normalizeItem({ ...own, refJpy }), null, String(refJpy));
  assert.equal('refDate' in CS.normalizeItem({ ...own, refDate: '<b>' }), false, '日期格式不對只留價格');
  assert.equal('refJpy' in CS.normalizeItem({ id: 'w', quantity: 0, wish: true, refJpy: 5000 }), false);
  assert.equal('refJpy' in CS.normalizeItem({ id: 'a', quantity: 1, refDate: '2026-12-22' }), false);

  const merged = CS.mergeItems([clean, CS.normalizeItem({ id: 'b', quantity: 1 })], [CS.normalizeItem({ ...own, refJpy: 9000, refDate: '2026-12-01' }), CS.normalizeItem({ ...own, id: 'b' })]).items;
  assert.deepEqual(merged.map(x => [x.id, x.refJpy, x.refDate]), [['a', 5000, '2026-12-22'], ['b', 5000, '2026-12-22']], '價格和日期成對保留，不會混搭');

  const synced = CS.normalizeSyncEntry({ ...own, updatedAt: '2026-12-22T00:00:00.000Z' });
  assert.deepEqual([synced.refJpy, synced.refDate], [5000, '2026-12-22'], '雲端同步會保留');
});

test('JSON 與 CSV 備份都能來回；舊格式讀取會夾住上限', () => {
  const item = CS.normalizeItem(own);
  assert.deepEqual(CS.parseImport(JSON.stringify(CS.exportBackup([item]))).items, [item]);
  const csv = '卡片 ID,數量,我的參考價（日圓）,我的參考價日期\na,1,5000,2026-12-22\nb,1,,\nc,1,-5,\n';
  const out = CS.parseImport(csv);
  assert.deepEqual(out.items.map(x => [x.id, x.refJpy ?? null, x.refDate ?? null]), [['a', 5000, '2026-12-22'], ['b', null, null]]);
  assert.equal(out.problems.length, 1);
  assert.match(ui, /'購入成本','我的參考價（日圓）','我的參考價日期'\];/);
  assert.match(ui, /item\.refJpy\|\|'',item\.refDate\|\|''\]\.map\(csvCell\)/);
  const legacy = CS.itemsFromLegacy([], { a: 1, b: 1 }, { a: { refJpy: 5000, refDate: '2026-12-22' }, b: { refJpy: 1e12 }, w: { wish: true, refJpy: 1 } });
  assert.deepEqual(legacy.map(x => x.refJpy ?? null), [5000, CS.LIMITS.refJpyMax, null]);
});

test('合計與平台參考價分開；同步簽章：沒填的舊資料不變，改價或改日期才變', () => {
  assert.deepEqual(CS.refTotal([own, { id: 'b' }, { id: 'c', refJpy: 300 }]), { jpy: 5300, entries: 2 });
  const box = vm.createContext({});
  vm.runInContext(between('function syncSig', 'const syncIso'), box);
  const base = { canonicalId: 'canon-1', favorite: false, quantity: 2, condition: 'NM', finish: 'holo', note: 'good' };
  assert.equal(box.syncSig(base), '19upuvz1yi05th');
  assert.notEqual(box.syncSig({ ...base, refJpy: 5000 }), box.syncSig(base));
  assert.notEqual(box.syncSig({ ...base, refJpy: 5000 }), box.syncSig({ ...base, cost: 5000 }));
  assert.notEqual(box.syncSig({ ...base, refJpy: 5000, refDate: '2026-12-22' }), box.syncSig({ ...base, refJpy: 5000 }));
});

const priceBox = (extra = {}) => {
  const box = vm.createContext({ CS, t: tStub, e: esc, collectionUi: { priceMeta: { exchangeRates: { rates: { JPY: 0.2 } } } }, watchlistMeta: {}, watchQuantity: () => 1, localPrice: v => `NT$ ${Math.round(v).toLocaleString('en-US')}`, localDateKey: () => '2026-12-22', touchMeta() {}, persistCollection: () => true, collectionStatus() {}, refreshCollectionValue() {}, renderTradeCalcSummary() {}, ...extra });
  vm.runInContext(between('// 日圓參考價的換算匯率', 'function reasonText') + between('function onCollectionField', '// 舊資料的作品層 ID'), box);
  return box;
};

test('輸入欄：接受全形與逗號、記日期、清空就刪掉；沒收藏時只有說明', () => {
  const box = priceBox(), input = { dataset: { collField: 'refJpy' }, value: '¥５,000' };
  box.onCollectionField(input, 'a');
  assert.equal(input.value, '5000');
  assert.deepEqual({ ...box.watchlistMeta.a }, { id: 'a', refJpy: 5000, refDate: '2026-12-22' });
  assert.match(box.myPriceHtml('a'), /value="5000"[\s\S]*¥5,000（約 NT\$ 1,000） · 2026-12-22 填寫/);
  input.value = '';
  box.onCollectionField(input, 'a');
  assert.deepEqual({ ...box.watchlistMeta.a }, { id: 'a' });
  box.watchQuantity = () => 0;
  assert.doesNotMatch(box.myPriceHtml('a'), /<input/);
});

test('匯率：頁面沒有時只查一次，查不到就只顯示日圓', async () => {
  let calls = 0;
  const box = priceBox({ collectionUi: {}, fetch: async () => { calls++; return { ok: true, json: async () => ({ data: { rates: { JPY: 0.2 } } }) }; } });
  assert.equal(box.jpyText(5000), '¥5,000');
  box.jpyText(5000);
  await new Promise(r => setImmediate(r));
  assert.equal(calls, 1);
  assert.equal(box.jpyText(5000), '¥5,000（約 NT$ 1,000）');
  let failed = 0;
  const down = priceBox({ collectionUi: {}, fetch: async () => { failed++; return { ok: false, status: 503 }; } });
  down.jpyText(1); await new Promise(r => setImmediate(r));
  assert.equal(down.jpyText(1), '¥1');
  assert.equal(failed, 1, '剛失敗過不會每次重畫都再查');
});

test('鞋店按鈕：日版、台版放第一顆且不重複列；台版註明是日版行情（航海王、七龍珠和主價格同一說法）；其他版本維持小連結', () => {
  const timeline = {};
  new Function('window', read('price-timeline.js'))(timeline);
  const box = vm.createContext({ window: timeline, t: tStub, e: esc });
  box.cardGameId = c => c.game;
  vm.runInContext(between('const TW_IS_JP_CARD', '// 總值用的鞋店價') + between('function detailQuickShopsMarkup', '// ADR 0066'), box);
  const card = { game: 'pokemon', nameJa: 'リザードンex', nameZh: '噴火龍ex', officialCardNumber: '201/165' };
  for (const region of ['JP', 'TW']) {
    const html = box.detailQuickShopsMarkup(card, region, 'k"1');
    assert.equal(html.match(/https:\/\/snkrdunk\.com\//g).length, 1, region);
    assert.match(html, /<a class="dqs-main" href="https:\/\/snkrdunk\.com\/search\?keywords=[^"]+" target="_blank" rel="noopener noreferrer">看鞋店行情（SNKRDUNK）/);
    assert.ok(html.indexOf('dqs-main') < html.indexOf('data-my-price="k&quot;1"') && html.indexOf('data-my-price') < html.indexOf('dqs-row'));
    assert.equal(html.includes('不是台版價格'), region === 'TW');
  }
  for (const game of ['onepiece', 'dragonball-fw']) {
    const html = box.detailQuickShopsMarkup({ ...card, game }, 'TW', 'k');
    assert.match(html, /鞋店是日本行情，台灣成交價可能不同。/, game);
    assert.doesNotMatch(html, /不是台版價格/, game);
  }
  const us = box.detailQuickShopsMarkup(card, 'US', 'k');
  assert.doesNotMatch(us, /dqs-main/);
  assert.match(us, /class="dqs-link" href="https:\/\/snkrdunk\.com/);
});
