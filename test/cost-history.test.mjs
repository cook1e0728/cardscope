import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { tStub } from './helpers/t-stub.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const storeSource = read('collection-store.js');
const ui = read('ui-enhancements.js');
const win = { crypto: globalThis.crypto };
new Function('window', storeSource)(win);
const CS = win.CollectionStore;

const between = (from, to) => {
  const start = ui.indexOf(from), end = ui.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return ui.slice(start, end);
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const T = n => new Date(Date.UTC(2026, 11, 3, 0, 0, n)).toISOString();
const item = (over = {}) => ({ id: 'c1', canonicalId: '', favorite: false, quantity: 1, condition: '', finish: '', note: '', ...over });
const price = (provider, variant, amount, amountTwd, snapshotDate = '2026-12-03', currency = provider === 'cardmarket' ? 'EUR' : 'USD') => ({ provider, variant, currency, amount, amountTwd, snapshotDate });

test('problem & normalizeItem: cost validation rules, omits 0/missing, drops cost on quantity-0 wish', () => {
  assert.equal(CS.LIMITS.costMax, 10000000);
  assert.equal(CS.problem({ id: 'a', quantity: 1, cost: 0 }), '');
  assert.equal(CS.problem({ id: 'a', quantity: 1, cost: 1500 }), '');
  assert.equal(CS.problem({ id: 'a', quantity: 1, cost: CS.LIMITS.costMax }), '');
  assert.equal(CS.problem({ id: 'w', quantity: 0, wish: true, cost: 500 }), '');

  for (const bad of [
    { id: 'c-neg', quantity: 1, cost: -1 },
    { id: 'c-float', quantity: 1, cost: 12.5 },
    { id: 'c-over', quantity: 1, cost: CS.LIMITS.costMax + 1 },
    { id: 'c-str', quantity: 1, cost: '500' },
    { id: 'c-empty', quantity: 1, cost: '' },
    { id: 'c-nan', quantity: 1, cost: Number.NaN }
  ]) {
    assert.match(CS.problem(bad), /購入成本/, `rejects ${JSON.stringify(bad)}`);
    assert.equal(CS.normalizeItem(bad), null);
  }

  assert.deepEqual(CS.normalizeItem({ id: 'a', quantity: 1, cost: 0 }), item({ id: 'a' }), '0 cost omitted');
  assert.deepEqual(CS.normalizeItem({ id: 'a', quantity: 1 }), item({ id: 'a' }), 'missing cost omitted');
  assert.deepEqual(CS.normalizeItem({ id: 'a', quantity: 1, cost: 2500 }), item({ id: 'a', cost: 2500 }));
  assert.deepEqual(CS.normalizeItem({ id: 'w', quantity: 0, wish: true, cost: 800 }), {
    id: 'w', canonicalId: '', favorite: false, quantity: 0, condition: '', finish: '', note: '', wish: true
  }, 'wish-only drops cost');

  // normalizeSyncEntry accepts quantity-0 wish carrying cost and strips cost cleanly
  const syncWish = CS.normalizeSyncEntry({ id: 'w', quantity: 0, wish: true, cost: 800, updatedAt: T(1) });
  assert.ok(syncWish);
  assert.equal('cost' in syncWish, false);
  const syncOwned = CS.normalizeSyncEntry({ id: 'o', quantity: 1, cost: 1200, updatedAt: T(2) });
  assert.equal(syncOwned.cost, 1200);
  assert.equal(CS.normalizeSyncEntry({ id: 'bad', quantity: 1, cost: -10, updatedAt: T(3) }), null);
});

test('mergeItems: cost takes a.cost || b.cost (prefers existing a when both set)', () => {
  const merged = CS.mergeItems(
    [item({ id: 'both', cost: 1000 }), item({ id: 'onlyA', cost: 500 }), item({ id: 'onlyB' }), item({ id: 'none' })],
    [item({ id: 'both', cost: 2000 }), item({ id: 'onlyA' }), item({ id: 'onlyB', cost: 700 }), item({ id: 'none' })]
  );
  const byId = Object.fromEntries(merged.items.map(r => [r.id, r]));
  assert.equal(byId.both.cost, 1000, 'both have cost -> keep a');
  assert.equal(byId.onlyA.cost, 500);
  assert.equal(byId.onlyB.cost, 700);
  assert.equal('cost' in byId.none, false);
});

test('exportBackup & parseImport (JSON + CSV): cost round-trip, empty cell ok, invalid rejected', () => {
  const items = [
    item({ id: 'plain', quantity: 1 }),
    item({ id: 'priced', quantity: 2, cost: 3200, condition: 'NM' })
  ];
  const exported = CS.exportBackup(items, new Date('2026-12-03T00:00:00Z'));
  assert.equal('cost' in exported.items[0], false, '0/missing cost omitted from export');
  assert.equal(exported.items[1].cost, 3200);
  const jsonBack = CS.parseImport(JSON.stringify(exported));
  assert.equal(jsonBack.problems.length, 0);
  assert.deepEqual(jsonBack.items, items);

  const csv = [
    '卡片 ID,名稱,數量,願望單,可換張數,購入成本',
    'ok-1,皮卡丘,1,,,1500',
    'ok-blank,伊布,1,,,   ',
    'ok-zero,小火龍,1,,,0',
    'ok-wish,魯夫,0,是,,500',
    'bad-neg,超夢,1,,,-100',
    'bad-float,夢幻,1,,,12.5',
    `bad-over,快龍,1,,,${CS.LIMITS.costMax + 1}`,
    'bad-text,卡比獸,1,,,abc'
  ].join('\r\n');
  const out = CS.parseImport(csv);
  assert.equal(out.format, 'csv');
  assert.equal(out.items.length, 4);
  assert.equal(out.problems.length, 4);
  assert.deepEqual(out.items.map(r => [r.id, r.cost ?? null]), [
    ['ok-1', 1500],
    ['ok-blank', null],
    ['ok-zero', null],
    ['ok-wish', null]
  ]);
  for (const p of out.problems) assert.match(p.reason, /購入成本/);
});

test('itemsFromLegacy: reads meta.cost for owned cards, clamps at costMax, drops cost on quantity-0 wish', () => {
  const items = CS.itemsFromLegacy([], { o1: 1, o2: 2, o3: 1 }, {
    o1: { cost: 1800 },
    o2: { cost: CS.LIMITS.costMax + 500 },
    o3: { cost: -50 },
    w1: { wish: true, cost: 900 }
  });
  const byId = Object.fromEntries(items.map(r => [r.id, r]));
  assert.equal(byId.o1.cost, 1800);
  assert.equal(byId.o2.cost, CS.LIMITS.costMax);
  assert.equal('cost' in byId.o3, false);
  assert.equal(byId.w1.quantity, 0);
  assert.equal(byId.w1.wish, true);
  assert.equal('cost' in byId.w1, false, 'wish-only drops cost');
});

test('valuate cost stats: owned only; byProvider only counts cards with BOTH cost and counted reference price', () => {
  const entries = [
    item({ id: 'both-ok', quantity: 2, cost: 1000 }),
    item({ id: 'cm-only', quantity: 1, cost: 500 }),
    item({ id: 'no-price', quantity: 1, cost: 800 }),
    item({ id: 'slab', quantity: 1, condition: 'SLAB', cost: 3000 }),
    item({ id: 'no-cost', quantity: 1 }),
    item({ id: 'missing-fx', quantity: 1, cost: 400 }),
    item({ id: 'wish-only', quantity: 0, wish: true, cost: 999 })
  ];
  const prices = {
    'both-ok': [price('cardmarket', 'holo', 30, 1200), price('tcgplayer', 'holofoil', 45, 1400)],
    'cm-only': [price('cardmarket', 'holo', 10, 400)],
    slab: [price('cardmarket', 'holo', 100, 4000)],
    'no-cost': [price('cardmarket', 'holo', 20, 800)],
    'missing-fx': [price('cardmarket', 'holo', 10, null)],
    'wish-only': [price('cardmarket', 'holo', 25, 1000)]
  };
  const v = CS.valuate(entries, prices);
  assert.equal(v.cost.total, 1000 + 500 + 800 + 3000 + 400, 'all owned cards with cost, excluding wish-only');
  assert.equal(v.cost.entries, 5);
  assert.deepEqual(v.cost.byProvider.cardmarket, { cost: 1500, twd: 1600, entries: 2 }, 'only both-ok + cm-only (excludes no-cost, slab, no-price, missing-fx, wish-only)');
  assert.deepEqual(v.cost.byProvider.tcgplayer, { cost: 1000, twd: 1400, entries: 1 }, 'providers never added together');
});

test('syncSig: old items keep their signatures, while cost and a confirmed edition update sync', () => {
  const sandbox = vm.createContext({});
  vm.runInContext(between('function syncSig', 'const syncIso'), sandbox);

  const legacy = { id: 'c1', canonicalId: 'canon-1', favorite: false, quantity: 2, condition: 'NM', finish: 'holo', note: 'good' };
  const e2 = { id: 'c2', canonicalId: '', favorite: false, quantity: 3, condition: '', finish: '', note: '', wish: true, trade: 1 };
  assert.equal(sandbox.syncSig(legacy), '19upuvz1yi05th', 'exact pre-E3 legacy signature unchanged');
  assert.equal(sandbox.syncSig({ ...legacy, cost: 0 }), '19upuvz1yi05th', 'cost: 0 keeps pre-E3 signature');
  assert.equal(sandbox.syncSig(e2), '1bpoxc2ejk8o6', 'exact pre-E3 wish/trade signature unchanged');
  assert.equal(sandbox.syncSig({ ...e2, cost: 0 }), '1bpoxc2ejk8o6');

  const withCost = sandbox.syncSig({ ...legacy, cost: 1200 });
  assert.notEqual(withCost, '19upuvz1yi05th', 'positive cost updates signature');
  assert.notEqual(withCost, sandbox.syncSig({ ...legacy, cost: 1500 }));
  assert.notEqual(sandbox.syncSig({ ...e2, cost: 1200 }), '1bpoxc2ejk8o6');
  assert.equal(sandbox.syncSig({ ...legacy, region: 'TW' }), '19upuvz1yi05th', 'unconfirmed legacy region hints do not rewrite old sync records');
  assert.notEqual(sandbox.syncSig({ ...legacy, region: 'US', versionConfirmed: true }), '19upuvz1yi05th', 'a confirmed edition change is sent to cloud sync');
  assert.notEqual(sandbox.syncSig({ ...legacy, region: 'TW', versionConfirmed: true }), sandbox.syncSig({ ...legacy, region: 'US', versionConfirmed: true }), 'the selected region is part of the confirmation');
});

test('recordValueHistory: same-day overwrite, 400-day cap, corrupt data safe, 0 owned skipped, write error silent', () => {
  const storage = new Map();
  let failWrite = false;
  const sandbox = vm.createContext({
    t: tStub,
    CS, e: esc, collectionUi: { priceMeta: null }, ready: true, shopReady: () => sandbox.ready,
    uiLocal: {
      get: (k, fb) => storage.get(k) ?? fb,
      set: (k, v) => { if (failWrite) throw new Error('quota'); storage.set(k, v); return true; }
    }
  });
  vm.runInContext(between('// 總值歷史（只存在這台裝置）', '// 收藏頁摘要裡的一行參考總值'), sandbox);

  // 0 owned cards -> not recorded
  sandbox.recordValueHistory({ total: 0, counted: 0, byProvider: {}, cost: { total: 0, entries: 0, byProvider: {} } }, new Date(2026, 11, 3));
  assert.equal(storage.has('cardscope-value-history'), false);

  // Day 1 then same-day overwrite
  sandbox.recordValueHistory({ total: 2, counted: 2, byProvider: { cardmarket: { twd: 1000.4, entries: 2, missingFx: 0 } }, cost: { total: 800, entries: 1, byProvider: {} } }, new Date(2026, 11, 1));
  sandbox.recordValueHistory({ total: 3, counted: 2, byProvider: { cardmarket: { twd: 1250.6, entries: 2, missingFx: 0 }, tcgplayer: { twd: 1400, entries: 1, missingFx: 0 } }, cost: { total: 900, entries: 2, byProvider: {} } }, new Date(2026, 11, 1));
  const afterOverwrite = JSON.parse(storage.get('cardscope-value-history'));
  assert.deepEqual(afterOverwrite, [{ d: '2026-12-01', p: { main: 2651 }, n: 2, t: 3, c: 900 }]);

  // 400-entry cap keeps newest 400 sorted ascending
  const seed = Array.from({ length: 400 }, (_, i) => {
    const dt = new Date(2025, 0, 1 + i);
    const d = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    return { d, p: { cardmarket: 100 + i }, n: 1, t: 1, c: 50 };
  });
  storage.set('cardscope-value-history', JSON.stringify(seed));
  sandbox.recordValueHistory({ total: 2, counted: 2, byProvider: { cardmarket: { twd: 9999, entries: 2, missingFx: 0 } }, cost: { total: 500, entries: 1, byProvider: {} } }, new Date(2026, 11, 3));
  const capped = JSON.parse(storage.get('cardscope-value-history'));
  assert.equal(capped.length, 400);
  assert.equal(capped[0].d, seed[1].d, 'oldest dropped');
  assert.equal(capped.at(-1).d, '2026-12-03');
  assert.equal(capped.at(-1).p.main, 9999);
  assert.equal(capped[0].p.cardmarket, 101, '改算法以前的紀錄留著');

  // 名單不完整、匯率是備用值或缺匯率的那天不記，也不動舊紀錄
  const before = storage.get('cardscope-value-history'), day = { total: 1, counted: 1, byProvider: { snkrdunk: { twd: 5, entries: 1, missingFx: 0 } }, cost: { total: 0, entries: 0, byProvider: {} } };
  sandbox.ready = false;
  sandbox.recordValueHistory(day, new Date(2026, 11, 5));
  sandbox.ready = true;
  sandbox.collectionUi.priceMeta = { exchangeRates: { source: 'fallback' } };
  sandbox.recordValueHistory(day, new Date(2026, 11, 5));
  sandbox.collectionUi.priceMeta = null;
  sandbox.recordValueHistory({ ...day, byProvider: { snkrdunk: { twd: 0, entries: 1, missingFx: 1 } } }, new Date(2026, 11, 5));
  assert.equal(storage.get('cardscope-value-history'), before);

  // Corrupt data in localStorage never throws and resets cleanly
  for (const corrupt of ['{not json', '"str"', '{}', 'null', JSON.stringify([{ d: 'bad-date', p: {}, n: 1, t: 1, c: 0 }]), JSON.stringify([{ d: '2026-99-99', p: {}, n: 1, t: 1, c: 0 }]), JSON.stringify([{ d: '2026-12-01', p: { cardmarket: 'bad' }, n: 1, t: 1, c: 0 }]), JSON.stringify([{ d: '2026-12-01', p: {}, n: -1, t: 1, c: 0 }])]) {
    storage.set('cardscope-value-history', corrupt);
    assert.deepEqual([...sandbox.readValueHistory()], [], `corrupt ${corrupt.slice(0, 24)} -> []`);
    assert.doesNotThrow(() => sandbox.recordValueHistory({ total: 1, counted: 1, byProvider: { cardmarket: { twd: 300, entries: 1, missingFx: 0 } }, cost: { total: 0, entries: 0, byProvider: {} } }, new Date(2026, 11, 3)));
  }

  // Write failure is silently ignored
  failWrite = true;
  assert.doesNotThrow(() => sandbox.recordValueHistory({ total: 1, counted: 1, byProvider: { cardmarket: { twd: 300, entries: 1, missingFx: 0 } }, cost: { total: 0, entries: 0, byProvider: {} } }, new Date(2026, 11, 4)));
});

test('onCollectionField("cost"): strips non-digits, clamps to costMax, 0 deletes key, refreshes value without redrawing panel', () => {
  const meta = { a: { id: 'a', game: 'pokemon' } };
  const statuses = [];
  let touched = 0, refreshed = 0, panelRedrawn = 0;
  const sandbox = vm.createContext({
    CS, watchlistMeta: meta, ok: true,
    touchMeta: () => { touched++; },
    persistCollection: () => sandbox.ok,
    collectionStatus: m => statuses.push(m),
    refreshCollectionValue: () => { refreshed++; },
    renderDetailCollect: () => { panelRedrawn++; }
  });
  vm.runInContext(between('function onCollectionField', '// 舊資料的作品層 ID'), sandbox);

  const inp1 = { dataset: { collField: 'cost' }, value: 'NT$ 1,250元' };
  sandbox.onCollectionField(inp1, 'a');
  assert.equal(meta.a.cost, 1250);
  assert.equal(inp1.value, '1250');
  assert.equal(touched, 1);
  assert.equal(refreshed, 1);
  assert.equal(panelRedrawn, 0, 'does not redraw detail panel');

  const inpOver = { dataset: { collField: 'cost' }, value: '99999999' };
  sandbox.onCollectionField(inpOver, 'a');
  assert.equal(meta.a.cost, CS.LIMITS.costMax);
  assert.equal(inpOver.value, String(CS.LIMITS.costMax));

  const inpZero = { dataset: { collField: 'cost' }, value: '0' };
  sandbox.onCollectionField(inpZero, 'a');
  assert.equal('cost' in meta.a, false, '0 deletes cost key');
  assert.equal(inpZero.value, '');

  const inpAlpha = { dataset: { collField: 'cost' }, value: 'abc' };
  sandbox.onCollectionField(inpAlpha, 'a');
  assert.equal('cost' in meta.a, false);
  assert.equal(inpAlpha.value, '');

  sandbox.ok = false;
  sandbox.onCollectionField({ dataset: { collField: 'cost' }, value: '300' }, 'a');
  assert.match(statuses.at(-1), /無法寫入瀏覽器儲存空間/);
});

test('valueHtml, collectionValueLine, valueHistoryHtml: cost summary, P&L signs, 1-day tip, 2-day SVG chart', () => {
  const storage = new Map();
  const sandbox = vm.createContext({
    t: tStub,
    CS, e: esc,
    collectionUi: { pricesState: 'ready', priceMeta: { note: '參考價不是成交價。' } }, shopReady: () => true,
    collectionItems: () => [item({ id: 'a', cost: 1000 }), item({ id: 'b', cost: 500 })],
    uiLocal: { get: (k, fb) => storage.get(k) ?? fb, set: (k, v) => { storage.set(k, v); return true; } }
  });
  vm.runInContext(between('function valueHtml', 'function panelPriceHtml'), sandbox);

  const valuation = {
    byProvider: { snkrdunk: { twd: 1500, entries: 2, missingFx: 0 }, tcgplayer: { twd: 800, entries: 1, missingFx: 0 } },
    perEntry: {}, uncounted: [], counted: 2, total: 2, dateFrom: '2026-12-03', dateTo: '2026-12-03',
    cost: {
      total: 1500, entries: 2,
      byProvider: {
        snkrdunk: { cost: 1000, twd: 1500, entries: 1 },
        tcgplayer: { cost: 1000, twd: 800, entries: 1 }
      }
    }
  };

  // collectionValueLine appends cost summary when entries > 0
  const lineWithCost = sandbox.collectionValueLine(valuation);
  assert.match(lineWithCost, /^參考總值：約 NT\$ 2,300 · 日本行情 2 款・歐美參考價 1 款；已填成本 2 款 NT\$ 1,500$/);
  const lineNoCost = sandbox.collectionValueLine({ ...valuation, cost: { total: 0, entries: 0, byProvider: {} } });
  assert.doesNotMatch(lineNoCost, /已填成本/);

  // 1-day history -> shows tomorrow hint, no <svg>
  storage.set('cardscope-value-history', JSON.stringify([{ d: '2026-12-03', p: { cardmarket: 1500 }, n: 2, t: 2, c: 1500 }]));
  const html1 = sandbox.valueHtml(valuation);
  assert.match(html1, /<h3>購入成本<\/h3>/);
  assert.match(html1, /參考總值 NT\$ 2,300，成本 NT\$ 2,000，帳面 \+NT\$ 300（\+15%）/);
  assert.match(sandbox.valueHtml({ ...valuation, cost: { total: 1000, entries: 1, byProvider: { tcgplayer: { cost: 1000, twd: 800, entries: 1 } } } }), /參考總值 NT\$ 800，成本 NT\$ 1,000，帳面 −NT\$ 200（−20%）/);
  assert.match(html1, /<b>約 NT\$ 2,300<\/b><\/p><ul class="coll-sums"><li><span>日本行情<\/span><b>約 NT\$ 1,500<\/b><small>2 款<\/small><\/li><li><span>美國 TCGplayer<\/span>/);
  assert.match(html1, /只比較同時有成本與參考價的卡；參考價不是成交價。/);
  assert.match(html1, /TCGplayer 參考價大約是近全新品相的行情/);
  assert.match(html1, /明天起會開始畫走勢（每天開收藏頁記一次）/);
  assert.doesNotMatch(html1, /<svg/);

  // 2-day history -> renders <svg role="img" ...> with exact aria-label, width 100%, height 120, dates and values
  storage.set('cardscope-value-history', JSON.stringify([
    { d: '2026-12-01', p: { cardmarket: 1200, tcgplayer: 900 }, n: 2, t: 2, c: 1500 },
    { d: '2026-12-03', p: { cardmarket: 1500, tcgplayer: 800 }, n: 2, t: 2, c: 1500 }
  ]));
  const html2 = sandbox.valueHtml(valuation);
  assert.match(html2, /<h3>總值走勢（這台裝置）<\/h3>/);
  assert.match(html2, /加入日本行情後總值會變高，不是漲價。/);
  assert.match(html2, /<svg role="img" aria-label="總值走勢：從 2026-12-01 的 NT\$ 1,200 到 2026-12-03 的 NT\$ 1,500"/);
  assert.match(html2, /width="100%" height="120"/);
  assert.match(html2, />2026-12-01</);
  assert.match(html2, />2026-12-03</);
  assert.match(html2, />NT\$ 1,500</);
  assert.match(html2, />NT\$ 800</);
  assert.equal((html2.match(/<polyline /g) || []).length, 2, 'one polyline per provider');
  assert.doesNotMatch(html2, /不能直接比/, '還沒有新算法的紀錄就不用說');

  // 換算法：新總值是自己的一條實線，舊線改虛線、停在換之前，不寫金額；橫軸照日期，不照筆數
  const switched = sandbox.valueHistoryHtml([
    { d: '2026-12-01', p: { cardmarket: 1000 }, n: 2, t: 2, c: 0 },
    { d: '2026-12-02', p: { cardmarket: 1100 }, n: 2, t: 2, c: 0 },
    { d: '2026-12-10', p: { main: 2000 }, n: 2, t: 2, c: 0 },
    { d: '2026-12-11', p: { main: 2100 }, n: 2, t: 2, c: 0 }
  ]);
  assert.match(switched, /2026-12-10 起總值改成優先用日本行情，和之前的虛線不能直接比。/);
  assert.match(switched, /aria-label="總值走勢：從 2026-12-10 的 NT\$ 2,000 到 2026-12-11 的 NT\$ 2,100"/);
  assert.equal((switched.match(/<polyline /g) || []).length, 2);
  assert.equal((switched.match(/stroke-dasharray/g) || []).length, 1);
  assert.doesNotMatch(switched, /NT\$ 1,100/, '舊線的金額不能蓋在新線上');
  const [main, old] = [...switched.matchAll(/points="([^"]+)"/g)].map(m => m[1].split(' ').map(point => Number(point.split(',')[0])));
  assert.ok(Math.abs((main[1] - main[0]) - (old[1] - old[0])) < 0.2 && main[0] - old[1] > 7 * (old[1] - old[0]), '中間空八天，距離就是一天的八倍');
  assert.doesNotMatch(html2, /\son[a-z]+\s*=/i, 'no inline event handlers in SVG/HTML');
});

test('loadCollectionPrices records history on ready and skips on error; detail editor has cost field; sync carries cost', async () => {
  // Static checks on editor markup and wiring
  assert.match(ui, /<label>\$\{t\('購入成本（NT\$，這張卡總共）'\)\}<input type="text" inputmode="numeric" pattern="\[0-9\]\*" maxlength="8" value="\$\{item\.cost>0\?e\(item\.cost\):''\}" data-coll-field="cost" autocomplete="off"><\/label>/);
  assert.ok(ui.indexOf('coll-trade') < ui.indexOf('data-coll-field="cost"'), 'cost field sits under trade row');
  assert.match(ui, /'願望單','可換張數','購入成本'/);
  assert.doesNotMatch(ui, /[\s"'`]on[a-z]+\s*=\s*\\?["']/);
  assert.doesNotMatch(storeSource, /[\s"'`]on[a-z]+\s*=\s*\\?["']/);

  // loadCollectionPrices wiring test
  const recorded = [];
  let fetchOk = true, shopLoads = 0;
  const sb = vm.createContext({
    CS,
    watchlistMeta: { a: { id: 'a', cost: 500 } },
    collectionUi: { prices: {}, priceMeta: null, pricesState: 'idle' },
    collectionItems: () => [item({ id: 'a', cost: 500 })],
    collectionValuation: () => CS.valuate([item({ id: 'a', cost: 500 })], sb.collectionUi.prices),
    recordValueHistory: v => recorded.push(v), loadShopMain: async () => { shopLoads++; },
    refreshCollectionValue() {},
    fetch: async () => fetchOk
      ? { ok: true, json: async () => ({ data: { cards: [{ cardId: 'a', prices: [price('cardmarket', 'holo', 20, 700)] }], meta: {} } }) }
      : { ok: false, status: 502 }
  });
  vm.runInContext(between('async function loadCollectionPrices', 'function downloadFile'), sb);

  fetchOk = false;
  await sb.loadCollectionPrices();
  assert.equal(sb.collectionUi.pricesState, 'error');
  assert.equal(recorded.length, 0, 'error does not record history');

  fetchOk = true;
  await sb.loadCollectionPrices();
  assert.equal(sb.collectionUi.pricesState, 'ready');
  assert.equal(recorded.length, 1);
  assert.equal(shopLoads, 2, '總值要等鞋店名單');
  assert.equal(recorded[0].byProvider.cardmarket.twd, 700);
  assert.equal(recorded[0].cost.total, 500);

  // Two-device cloud sync carries cost
  const ENGINE = [
    between('function persistCollection', '// 舊 ☆ 清單只在'),
    between('// 把 items 寫回三個既有 localStorage 鍵', '// 舊資料搬移'),
    between('// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
  ].join('\n');
  const cloud = { row: null };
  const clock = { t: Date.now() };
  const fetchCloud = async (url, { body } = {}) => {
    const action = String(url).split('/').pop().split('?')[0], req = JSON.parse(body || '{}');
    const reply = (status, data, error = '') => ({ status, ok: status >= 200 && status < 300, json: async () => (status >= 200 && status < 300 ? { data } : { error }) });
    if (action === 'pull') return reply(200, { items: cloud.row?.items || [], revision: cloud.row?.revision || 0, updatedAt: null });
    const rows = req.items.map(CS.normalizeSyncEntry);
    if (rows.some(r => !r)) return reply(400, null, 'bad entry');
    cloud.row = { items: CS.mergeSync([], rows), revision: req.revision + 1 };
    return reply(200, { revision: cloud.row.revision, updatedAt: null });
  };
  const makeDev = () => {
    const storage = new Map(), timers = new Map(), watchlist = {}, watchlistMeta = {};
    let tid = 1;
    const ctx = {
      CS, watchlist, watchlistMeta, e: esc, $: () => null, window: { crypto: globalThis.crypto }, crypto: globalThis.crypto,
      TextEncoder, Uint8Array, btoa: globalThis.btoa, URLSearchParams,
      location: { origin: 'https://cardseektcg.com', pathname: '/', search: '', hash: '' }, history: { replaceState() {} },
      navigator: { onLine: true }, AbortController, localStorage: { removeItem: k => storage.delete(k) },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { addEventListener() {}, visibilityState: 'visible' },
      uiLocal: { get: (k, fb) => storage.get(k) || fb, set: (k, v) => { storage.set(k, v); return true; } },
      setTimeout: (fn, ms) => { const id = tid++; timers.set(id, fn); return id; }, clearTimeout: id => timers.delete(id),
      Date: class extends Date { static now() { return clock.t; } }, fetch: fetchCloud,
      refreshGrid() {}, inCollectionView: () => false, collectionStatus() {},
      collectionUi: { pricesState: 'ready', filter: { game: '', series: '', list: '' } },
      resolveCollection: async () => false, loadCollectionPrices: async () => {}, rerenderCollection() {},
      collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(r => r.quantity > 0),
      collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(r => r.quantity > 0 || r.wish)
    };
    vm.createContext(ctx);
    vm.runInContext(`let syncState=null;\n${ENGINE}`, ctx);
    return {
      watchlist, watchlistMeta,
      run: code => vm.runInContext(code, ctx),
      fire: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach(fn => fn()); },
      idle: async () => { while (vm.runInContext('syncUi.busy', ctx)) await new Promise(r => setImmediate(r)); }
    };
  };
  const devA = makeDev(), devB = makeDev();
  devA.watchlist.o1 = 1;
  devA.watchlistMeta.o1 = { id: 'o1', cost: 2400 };
  await devA.run('startSync("")');
  await devA.idle();
  assert.equal(cloud.row.items.find(r => r.id === 'o1').cost, 2400);

  await devB.run(`startSync(${JSON.stringify(devA.run('syncState.code'))})`);
  await devB.idle();
  assert.equal(devB.watchlistMeta.o1.cost, 2400);

  clock.t += 2000;
  devB.watchlistMeta.o1.cost = 2600;
  devB.run('persistCollection()');
  assert.equal(devB.run('syncState.dirty'), true);
  devB.fire();
  await devB.idle();
  await devA.run('syncIfStale(true)');
  await devA.idle();
  assert.equal(devA.watchlistMeta.o1.cost, 2600);
});

test('總值（ADR 0071）：每張卡只算一個價格，鞋店 → 歐洲 → 美國；面交計算機照舊各來源分開', () => {
  const shop = amountTwd => ({ variant: '', currency: 'JPY', amount: 16200, amountTwd });
  const both = [price('cardmarket', 'holo', 30, 1000), price('tcgplayer', 'holofoil', 45, 1400)];
  const prices = { jp: both, us: both, usOnly: [price('tcgplayer', 'holofoil', 9, 300)], mirror: [price('cardmarket', 'reverse', 2, 80)], slab: both, multi: [price('cardmarket', 'holo', 1, 1), price('cardmarket', 'reverse', 2, 2), price('tcgplayer', 'holofoil', 9, 50)] };
  const shops = new Map([['jp', shop(3300)], ['mirror', shop(3300)], ['slab', shop(3300)], ['noWest', shop(500)], ['noRate', shop(null)]]);
  const v = CS.valuate([item({ id: 'jp', cost: 1000 }), item({ id: 'us' }), item({ id: 'usOnly' }), item({ id: 'mirror', finish: 'reverse' }), item({ id: 'slab', condition: 'SLAB' }), item({ id: 'noWest', finish: 'normal' }), item({ id: 'noRate' }), item({ id: 'multi' }), item({ id: 'constructor' })], prices, shops);
  assert.deepEqual(v.byProvider, {
    snkrdunk: { twd: 3800, entries: 3, missingFx: 1 },
    cardmarket: { twd: 1080, entries: 2, missingFx: 0 },
    tcgplayer: { twd: 350, entries: 2, missingFx: 0 }
  }, '反閃不用鞋店的一般版價格；同一張卡不會在兩個來源各算一次');
  assert.deepEqual(v.cost.byProvider, { snkrdunk: { cost: 1000, twd: 3300, entries: 1 } });
  assert.deepEqual(v.uncounted, [{ id: 'slab', reason: 'slab' }, { id: 'constructor', reason: 'none' }]);
  assert.equal(v.counted, 7);
  assert.deepEqual([v.dateFrom, v.dateTo], ['2026-12-03', '2026-12-03']);
  assert.deepEqual(Object.keys(CS.tradeBalance([{ id: 'jp' }], [{ id: 'us' }], prices).byProvider), ['cardmarket', 'tcgplayer'], '計算機不混來源');
});

test('鞋店名單：還沒選版本的卡不用；空的、讀不到、過期超過 5% 就算不完整', () => {
  const sandbox = vm.createContext({ window: {}, collectionUi: { priceMeta: { exchangeRates: { rates: { JPY: 0.2 } } } }, jpyRate: 0, watchlistMeta: { b: { ambiguous: true } } });
  vm.runInContext(between('let shopMain=null', 'function cardReferenceMarkup'), sandbox);
  const ready = (count, late) => { sandbox.count = count; sandbox.late = late; return vm.runInContext('shopMain=count<0?null:Object.fromEntries(Array.from({length:count},(_,i)=>["c"+i,100]));shopLate=late;shopReady()', sandbox); };
  assert.deepEqual([ready(-1, 0), ready(0, 0), ready(1, 0), ready(96, 5), ready(95, 5)], [false, false, true, true, false]);
  vm.runInContext('shopMain={a:16200,b:5000}', sandbox);
  const rows = sandbox.shopPrices([{ id: 'a' }, { id: 'b' }, { id: 'constructor' }]);
  assert.deepEqual(JSON.parse(JSON.stringify([...rows])), [['a', { variant: '', currency: 'JPY', amount: 16200, amountTwd: 3240 }]]);
});

test('側板價格列：寫計入總值的那一個；日版沒有鞋店價時說明改用歐美價', () => {
  const sandbox = vm.createContext({ t: tStub, e: esc, CS, watchlistMeta: { jp: { region: 'JP' }, us: { region: 'US' } }, shopReady: () => true, yenText: v => `¥${v.toLocaleString('en-US')}`, collectionUi: { pricesState: 'ready', prices: { jp: [price('cardmarket', 'holo', 30, 1000, '2026-10-01')].map(p => ({ ...p, stale: true })) } } });
  vm.runInContext(between('function reasonText', 'function valueHtml'), sandbox);
  const west = { provider: 'cardmarket', price: price('cardmarket', 'holo', 30, 1000) }, row = (id, counted) => sandbox.rowPriceHtml(item({ id }), { perEntry: { [id]: { counted: [counted], reason: '' } } });
  assert.equal(row('jp', { provider: 'snkrdunk', price: { variant: '', currency: 'JPY', amount: 16200, amountTwd: 3240 } }), '<span class="coll-price-line">日本鞋店 ¥16,200（約 NT$ 3,240） · A 品</span>');
  assert.match(row('jp', west), /歐洲 Cardmarket 參考價[^]*沒有可用的日本鞋店價，先用歐美參考價/);
  assert.doesNotMatch(row('us', west), /沒有可用的日本鞋店價/);
  sandbox.shopReady = () => false;
  assert.doesNotMatch(row('jp', west), /沒有可用的日本鞋店價/, '名單沒讀到時不能說這張卡沒有');
});
