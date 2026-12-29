import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const storeSource = read('collection-store.js');
const ui = read('ui-enhancements.js');
const html = read('index.html');
const win = { crypto: globalThis.crypto };
new Function('window', storeSource)(win);
const CS = win.CollectionStore;

const between = (from, to) => {
  const start = ui.indexOf(from), end = ui.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return ui.slice(start, end);
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const T = n => new Date(Date.UTC(2026, 11, 1, 0, 0, n)).toISOString();
const item = (over = {}) => ({ id: 'c1', canonicalId: '', favorite: false, quantity: 2, condition: '', finish: '', note: '', ...over });

test('problem & normalizeItem: wish and trade validation rules, old items unchanged', () => {
  assert.equal(CS.problem({ id: 'w1', quantity: 0, wish: true }), '');
  assert.equal(CS.problem({ id: 'w2', wish: true }), '');
  assert.equal(CS.problem({ id: 'wt', quantity: 3, wish: true, trade: 2 }), '');
  assert.equal(CS.problem({ id: 't0', quantity: 1, trade: 0 }), '');
  assert.equal(CS.problem({ id: 't1', quantity: 1, trade: 1 }), '');

  assert.match(CS.problem({ id: 'z', quantity: 0, wish: false }), /數量必須是 1–999/);
  assert.match(CS.problem({ id: 'wb', quantity: 1, wish: 'yes' }), /wish/);
  for (const bad of [
    { id: 't-over', quantity: 1, trade: 2 },
    { id: 't-zero', quantity: 0, wish: true, trade: 1 },
    { id: 't-neg', quantity: 2, trade: -1 },
    { id: 't-float', quantity: 2, trade: 1.5 },
    { id: 't-str', quantity: 2, trade: '1' }
  ]) {
    assert.match(CS.problem(bad), /可換張數/, `rejects ${JSON.stringify(bad)}`);
    assert.equal(CS.normalizeItem(bad), null);
  }

  assert.deepEqual(CS.normalizeItem({ id: 'w1', quantity: 0, wish: true }), {
    id: 'w1', canonicalId: '', favorite: false, quantity: 0, condition: '', finish: '', note: '', wish: true
  });
  assert.deepEqual(CS.normalizeItem({ id: 't1', quantity: 3, wish: false, trade: 0 }), {
    id: 't1', canonicalId: '', favorite: false, quantity: 3, condition: '', finish: '', note: ''
  }, 'false wish and 0 trade are omitted just like legacy items');
  assert.deepEqual(CS.normalizeItem({ id: 't2', quantity: 3, wish: true, trade: 2 }), {
    id: 't2', canonicalId: '', favorite: false, quantity: 3, condition: '', finish: '', note: '', wish: true, trade: 2
  });
});

test('normalizeSyncEntry: accepts quantity 0 wish item without turning into 1, rejects invalid trade, preserves legacy favorite', () => {
  const wishOnly = CS.normalizeSyncEntry({ id: 'w1', quantity: 0, wish: true, updatedAt: T(1) });
  assert.deepEqual(wishOnly, {
    id: 'w1', canonicalId: '', favorite: false, quantity: 0, condition: '', finish: '', note: '', wish: true, updatedAt: T(1)
  });
  const ownedTrade = CS.normalizeSyncEntry({ id: 'c1', quantity: 3, wish: true, trade: 2, updatedAt: T(2) });
  assert.equal(ownedTrade.quantity, 3);
  assert.equal(ownedTrade.wish, true);
  assert.equal(ownedTrade.trade, 2);

  assert.equal(CS.normalizeSyncEntry({ id: 'bad1', quantity: 1, trade: 2, updatedAt: T(1) }), null);
  assert.equal(CS.normalizeSyncEntry({ id: 'bad2', quantity: 0, wish: true, trade: 1, updatedAt: T(1) }), null);
  assert.equal(CS.normalizeSyncEntry({ id: 'bad3', quantity: 0, wish: false, favorite: false, updatedAt: T(1) }), null);

  const legacy = CS.normalizeSyncEntry({ id: 'old', quantity: 0, favorite: true, updatedAt: T(1) });
  assert.equal(legacy.quantity, 1);
  assert.equal(legacy.favorite, false);
  assert.deepEqual(CS.normalizeSyncEntry({ id: 'gone', deleted: true, updatedAt: T(3) }), { id: 'gone', deleted: true, updatedAt: T(3) });
});

test('mergeItems: wish uses OR and trade takes max capped at merged quantity', () => {
  const a = [item({ id: 'x', quantity: 2, trade: 1 }), item({ id: 'w', quantity: 0, wish: true })];
  const b = [item({ id: 'x', quantity: 3, wish: true, trade: 2 }), item({ id: 'w', quantity: 1, trade: 1 })];
  const merged = CS.mergeItems(a, b);
  const byId = Object.fromEntries(merged.items.map(r => [r.id, r]));
  assert.equal(byId.x.quantity, 3);
  assert.equal(byId.x.wish, true);
  assert.equal(byId.x.trade, 2);
  assert.equal(byId.w.quantity, 1);
  assert.equal(byId.w.wish, true);
  assert.equal(byId.w.trade, 1);

  // trade is never above merged quantity even if malformed input had a higher value
  const capped = CS.mergeItems([item({ id: 'k', quantity: 2, trade: 5 })], [item({ id: 'k', quantity: 2, trade: 1 })]);
  assert.equal(capped.items[0].trade, 2);
});

test('exportBackup & parseImport (JSON + CSV): omits false/0, round-trips wish and trade, old CSV still works', () => {
  const items = [
    item({ id: 'plain', quantity: 1 }),
    item({ id: 'wish0', quantity: 0, wish: true, game: 'onepiece', seriesId: 'op18' }),
    item({ id: 'both', quantity: 4, wish: true, trade: 2, condition: 'NM' })
  ];
  const exported = CS.exportBackup(items, new Date('2026-12-03T00:00:00Z'));
  assert.equal(exported.version, 2);
  assert.deepEqual(Object.keys(exported.items[0]), ['id', 'quantity'], 'false wish and 0 trade omitted');
  assert.deepEqual(exported.items[1], { id: 'wish0', quantity: 0, wish: true, seriesId: 'op18', game: 'onepiece' });
  assert.deepEqual(exported.items[2], { id: 'both', quantity: 4, condition: 'NM', wish: true, trade: 2 });

  const jsonBack = CS.parseImport(JSON.stringify(exported));
  assert.equal(jsonBack.problems.length, 0);
  assert.deepEqual(jsonBack.items, items);

  const csvWithNewCols = [
    '卡片 ID,名稱,數量,品況,願望單,可換張數',
    'w1,魯夫,0,,是,',
    't1,皮卡丘,3,NM,是,2',
    'p1,小火龍,1,LP,,0',
    'bad-trade,超夢,1,,否,3',
    'bad-zero,妙蛙,0,,,0'
  ].join('\r\n');
  const csvOut = CS.parseImport(csvWithNewCols);
  assert.equal(csvOut.format, 'csv');
  assert.equal(csvOut.items.length, 3);
  assert.equal(csvOut.problems.length, 2);
  assert.deepEqual(csvOut.items.map(r => [r.id, r.quantity, !!r.wish, r.trade || 0]), [
    ['w1', 0, true, 0],
    ['t1', 3, true, 2],
    ['p1', 1, false, 0]
  ]);
  assert.match(csvOut.problems[0].reason, /可換張數/);

  const oldCsv = '卡片 ID,數量\r\nold-1,2\r\n';
  assert.deepEqual(CS.parseImport(oldCsv).items, [item({ id: 'old-1', quantity: 2 })]);
});

test('owned calculations exclude quantity-0 wish items (collectedQuantity, ownedInSeries, seriesBreakdown, valuate)', () => {
  const wish0 = item({ id: 'w1', quantity: 0, wish: true, favorite: false, seriesId: 's1', game: 'pokemon' });
  const owned = item({ id: 'o1', quantity: 2, wish: true, trade: 1, seriesId: 's1', game: 'pokemon' });
  const legacyStar = item({ id: 'star', quantity: 0, favorite: true, seriesId: 's1', game: 'pokemon' });

  assert.equal(CS.collectedQuantity(wish0), 0);
  assert.equal(CS.collectedQuantity(owned), 2);
  assert.equal(CS.collectedQuantity(legacyStar), 1);

  assert.equal(CS.ownedInSeries([wish0, owned], 's1', ['w1', 'o1']), 1);
  assert.equal(CS.ownedInSeries([wish0], 's1', ['w1']), 0);

  const bd = CS.seriesBreakdown([wish0, owned], 10);
  assert.equal(bd.seriesCount, 1);
  assert.equal(bd.rows[0].owned, 1);
  assert.equal(bd.unknown, 0);

  const prices = {
    w1: [{ provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 10, amountTwd: 350, snapshotDate: '2026-12-01' }],
    o1: [{ provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 5, amountTwd: 180, snapshotDate: '2026-12-01' }]
  };
  const v = CS.valuate([wish0, owned], prices);
  assert.equal(v.total, 1);
  assert.equal(v.counted, 1);
  assert.equal(v.byProvider.cardmarket.twd, 180);
  assert.equal('w1' in v.perEntry, false);
});

test('itemsFromLegacy reads wish-only entries from meta and clamps trade to quantity', () => {
  const items = CS.itemsFromLegacy([], { o1: 2, o2: 1 }, {
    o1: { trade: 1, wish: true },
    o2: { trade: 5 },
    w1: { wish: true, game: 'onepiece', seriesId: 'op18' },
    orphan: { note: 'stale' }
  });
  assert.deepEqual(items.map(r => [r.id, r.quantity, !!r.wish, r.trade || 0]), [
    ['o1', 2, true, 1],
    ['o2', 1, false, 1],
    ['w1', 0, true, 0]
  ]);
});

test('tradeListText: formats wants + trades, single section, and empty state', () => {
  const full = CS.tradeListText({
    wants: [
      { gameName: '航海王', seriesName: '補充包 神的支配【OP-18】', number: 'OP18-001', name: '飛毛腿', rarity: 'L', quantity: 1, condition: 'NM' },
      { gameName: '航海王', seriesName: '補充包 神的支配【OP-18】', number: 'OP18-002', name: '魯夫', rarity: 'SR 異圖 1' },
      { gameName: '寶可夢', seriesName: '', number: '025', name: '皮卡丘', rarity: '' }
    ],
    trades: [
      { gameName: '寶可夢', seriesName: 'SV9 對戰搭檔', number: 'SV9-012', name: '皮卡丘 ex', rarity: 'RR', quantity: 2, condition: 'NM' },
      { gameName: '寶可夢', seriesName: 'SV9 對戰搭檔', number: 'SV9-015', name: '伊布', rarity: 'AR', quantity: 1, condition: '' }
    ],
    url: 'https://cardseektcg.com'
  });
  assert.equal(full, [
    '【CardSeek 收換清單】',
    '【徵】3 張',
    '■ 航海王｜補充包 神的支配【OP-18】',
    'OP18-001 飛毛腿 L',
    'OP18-002 魯夫 SR 異圖 1',
    '■ 寶可夢',
    '025 皮卡丘',
    '【可換】3 張',
    '■ 寶可夢｜SV9 對戰搭檔',
    'SV9-012 皮卡丘 ex RR ×2（NM）',
    'SV9-015 伊布 AR ×1',
    '清單來源：https://cardseektcg.com'
  ].join('\n'));

  const wantsOnly = CS.tradeListText({
    wants: [{ gameName: '航海王', seriesName: 'OP-18', number: 'OP18-001', name: '飛毛腿', rarity: 'L' }],
    trades: []
  });
  assert.match(wantsOnly, /【徵】1 張/);
  assert.doesNotMatch(wantsOnly, /【可換】|清單來源|×/);

  const tradesOnly = CS.tradeListText({
    wants: [],
    trades: [{ gameName: '寶可夢', seriesName: 'SV9', number: '001', name: '噴火龍', rarity: 'SAR', quantity: 2, condition: 'LP' }],
    url: 'https://cardseektcg.com'
  });
  assert.doesNotMatch(tradesOnly, /【徵】/);
  assert.match(tradesOnly, /【可換】2 張\n■ 寶可夢｜SV9\n001 噴火龍 SAR ×2（LP）\n清單來源：https:\/\/cardseektcg\.com$/);

  assert.equal(CS.tradeListText({ wants: [], trades: [], url: 'https://cardseektcg.com' }), '【CardSeek 收換清單】\n（目前沒有徵或可換的卡）');
  assert.equal(CS.tradeListText(), '【CardSeek 收換清單】\n（目前沒有徵或可換的卡）');
});

test('UI local behavior: toggleWish snapshot, setTrade clamping, reducing quantity clamps trade, wish->owned keeps wish', () => {
  const storage = new Map();
  const watchlist = {}, watchlistMeta = {};
  let refreshed = 0;
  const sandbox = vm.createContext({
    CS,
    t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k, watchlist, watchlistMeta, legacyFavoriteIds: [], renderedCards: new Map(), currentCardRows: [],
    uiLocal: { get: (k, fb) => storage.get(k) || fb, set: (k, v) => { storage.set(k, v); return true; } },
    name: c => c.nameZh, allKnownCards: () => [],
    cardGameId: c => c.game, wallPrinting: () => null, cardSnapshot: (card, key) => ({ id: key, game: card.game, nameZh: card.nameZh, officialCardNumber: card.officialCardNumber }),
    repaintCollected() {}, showCollectionToast() {}, confirm: () => true,
    refreshGrid() { refreshed++; }, renderDetailCollect() {}, refreshCollectionValue() {}, inCollectionView: () => false
  });
  vm.runInContext([
    between('// 數量就是收藏', 'function allKnownCards'),
    between('function persistCollection', 'const cardscopeBaseFilteredCards'),
    between('// ☆ 與詳細頁的按鈕共用', 'function showCollectionToast'),
    between('function setWatchQuantity', 'function watchlistEntries')
  ].join('\n'), sandbox);

  sandbox.renderedCards.set('op-1', { id: 'op-1', game: 'onepiece', nameZh: '飛毛腿', officialCardNumber: 'OP18-001' });
  assert.equal(vm.runInContext('toggleWish("op-1")', sandbox), true);
  assert.equal('op-1' in watchlist, false, 'wish-only does not write watchlist');
  assert.equal(watchlistMeta['op-1'].wish, true);
  assert.equal(watchlistMeta['op-1'].nameZh, '飛毛腿', 'snapshot saved for offline collection page');
  assert.equal(watchlistMeta['op-1'].v, 1);
  assert.equal(refreshed, 1);

  // Clicking collect (+ / star) on a quantity-0 wish card makes quantity 1 AND preserves wish
  vm.runInContext('toggleFavorite("op-1")', sandbox);
  assert.equal(watchlist['op-1'], 1);
  assert.equal(watchlistMeta['op-1'].wish, true, 'wish stays true after owning 1 copy');

  // setTrade clamps 0..quantity
  vm.runInContext('setWatchQuantity("op-1", 3)', sandbox);
  assert.equal(vm.runInContext('setTrade("op-1", 5)', sandbox), 3);
  assert.equal(watchlistMeta['op-1'].trade, 3);
  // Reducing quantity auto-clamps trade
  vm.runInContext('setWatchQuantity("op-1", 1)', sandbox);
  assert.equal(watchlistMeta['op-1'].trade, 1);
  // Removing owned copy deletes trade, keeps wish meta
  vm.runInContext('setWatchQuantity("op-1", 0)', sandbox);
  assert.equal('op-1' in watchlist, false);
  assert.equal(watchlistMeta['op-1'].wish, true);
  assert.equal('trade' in watchlistMeta['op-1'], false);
  // Removing wish when quantity is 0 deletes meta completely
  assert.equal(vm.runInContext('toggleWish("op-1")', sandbox), false);
  assert.equal('op-1' in watchlistMeta, false);
});

test('cloud sync: wish-only (quantity 0) and trade sync cleanly between two devices without 400', async () => {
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
    const sb = {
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
    vm.createContext(sb);
    vm.runInContext(`let syncState=null;\n${ENGINE}`, sb);
    return {
      sb, watchlist, watchlistMeta,
      run: code => vm.runInContext(code, sb),
      fire: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach(fn => fn()); },
      idle: async () => { while (vm.runInContext('syncUi.busy', sb)) await new Promise(r => setImmediate(r)); }
    };
  };

  const a = makeDev(), b = makeDev();
  a.watchlist.o1 = 3;
  a.watchlistMeta.o1 = { id: 'o1', trade: 2 };
  a.watchlistMeta.w1 = { id: 'w1', wish: true };
  await a.run('startSync("")');
  await a.idle();
  assert.equal(a.run('syncUi.status'), 'ok');
  assert.equal(cloud.row.items.find(r => r.id === 'w1').quantity, 0);
  assert.equal(cloud.row.items.find(r => r.id === 'w1').wish, true);
  assert.equal(cloud.row.items.find(r => r.id === 'o1').trade, 2);

  await b.run(`startSync(${JSON.stringify(a.run('syncState.code'))})`);
  await b.idle();
  assert.equal('w1' in b.watchlist, false, 'wish-only not added to watchlist on device B');
  assert.equal(b.watchlistMeta.w1.wish, true, 'wish-only synced to device B');
  assert.equal(b.watchlist.o1, 3);
  assert.equal(b.watchlistMeta.o1.trade, 2);

  // Changing trade on B stamps and syncs back to A
  clock.t += 2000;
  b.watchlistMeta.o1.trade = 1;
  b.run('persistCollection()');
  assert.equal(b.run('syncState.dirty'), true, 'trade change updates syncSig and marks dirty');
  b.fire();
  await b.idle();
  await a.run('syncIfStale(true)');
  await a.idle();
  assert.equal(a.watchlistMeta.o1.trade, 1);
});

test('detail panel, collection page UI wiring, tags, manage menu and 44px / CSP rules', () => {
  // Detail panel button and trade field
  assert.match(ui, /<button type="button" class="detail-wish" data-collect-act="wish" aria-pressed="\$\{wished\?'true':'false'\}"/);
  assert.match(ui, /wished\?t\('在願望單'\):t\('加入願望單'\)/);
  // 可換張數用 − ＋ 加減鈕，按了走 setTrade（會夾在 0..持有數）
  assert.match(ui, /data-collect-act="trade-dec" aria-label="\$\{e\(t\('可換少一張'\)\)\}"/);
  assert.match(ui, /data-collect-act="trade-inc" aria-label="\$\{e\(t\('可換多一張'\)\)\}"/);
  assert.match(ui, /act==='trade-inc'\|\|act==='trade-dec'\)\{setTrade\(key,tradeQuantity\(key\)\+\(act==='trade-inc'\?1:-1\)\)/);
  assert.doesNotMatch(ui, /data-coll-field="trade"/);

  // Collection page 3-button switch, tags, empty copy, manage menu item
  assert.match(ui, /sw\.id='collListSwitch';sw\.className='coll-list-switch';sw\.setAttribute\('role','group'\)/);
  assert.match(ui, /\$\('cardTools'\)\?\.before\(sw\)/, 'tabs sit above the toolbar, apart from the view toggles');
  assert.match(ui, /'':\['全部收藏',ownedCount\],wish:\['願望單',wishCount\],trade:\['可換',tradeCount\]/);
  assert.match(ui, /<div class="art">\$\{picture\}\$\{collTags\}<\/div>/, 'grid tags overlay the card art');
  assert.match(ui, /list==='wish'\?t\('徵 \{n\} 張',/);
  assert.match(ui, /在卡片詳細資料按「加入願望單」，想收的卡會列在這裡。/);
  assert.match(ui, /class="coll-wish-tag">\$\{t\('徵'\)\}</);
  assert.match(ui, /class="coll-trade-tag">\$\{t\('可換 ×\{n\}',\{n:tr\}\)\}</);
  assert.match(ui, /data-coll-copy-trade[^>]*>複製收換清單</);
  assert.match(ui, /body\[data-view="collection"\] \.coll-list-switch button[^{]*\{[^}]*min-height:4[4-8]px/);

  // No inline event handlers introduced in ui-enhancements.js or collection-store.js
  assert.doesNotMatch(ui, /[\s"'`]on[a-z]+\s*=\s*\\?["']/);
  assert.doesNotMatch(storeSource, /[\s"'`]on[a-z]+\s*=\s*\\?["']/);

  // Full collection page render test: switch between 全部收藏, 願望單, 可換
  const appSource = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n').split('async function init()')[0];
  const nodes = new Map(), created = [];
  const mkNode = (id = '') => {
    const cls = new Set();
    const el = {
      id, value: 'all', innerHTML: '', textContent: '', style: {}, children: [], dataset: {}, disabled: false, hidden: false,
      classList: {
        toggle(k, f) { const on = f === undefined ? !cls.has(k) : Boolean(f); if (on) cls.add(k); else cls.delete(k); return on; },
        add(k) { cls.add(k); }, remove(k) { cls.delete(k); }, contains(k) { return cls.has(k); }
      },
      append(...items) { this.children.push(...items); }, prepend(...items) { this.children.unshift(...items); },
      before() {}, after() {}, insertAdjacentElement() {}, addEventListener() {}, contains: () => false,
      setAttribute(k, v) { this[k] = v; }, removeAttribute(k) { delete this[k]; }, getAttribute(k) { return this[k] ?? null; },
      querySelectorAll() { return []; }, querySelector() { return null; }, scrollIntoView() {}, closest: () => null, click() {}, remove() {}
    };
    created.push(el);
    if (id) nodes.set(id, el);
    return el;
  };
  for (const id of ['browseRegion', 'channels', 'productCategories', 'series', 'selectedProduct', 'cardsTitle', 'cardsMeta', 'cardTools', 'cards', 'loadMore', 'filterSummary', 'rarityFilter', 'priceFilter', 'cardSort', 'notice', 'modal', 'detail', 'status', 'cardsSection', 'sideColl', 'collExtras', 'collManage', 'collManageBtn', 'collMenu', 'collSummary', 'collImportHost', 'collStatus', 'collSeries']) mkNode(id);
  const body = mkNode('body'), head = mkNode('head');
  body.dataset.view = 'collection';
  const store = new Map([
    ['cardscope-watchlist', JSON.stringify({ o1: 2 })],
    ['cardscope-watchlist-meta', JSON.stringify({
      o1: { v: 1, id: 'o1', game: 'pokemon', seriesId: 's1', nameZh: '皮卡丘', officialCardNumber: '025', rarity: 'RR', trade: 1 },
      w1: { v: 1, id: 'w1', game: 'onepiece', seriesId: 'op18', nameZh: '飛毛腿', officialCardNumber: 'OP18-001', rarity: 'L', wish: true }
    })]
  ]);
  const doc = { body, head, getElementById: id => nodes.get(id) || created.find(x => x.id === id) || null, createElement: () => mkNode(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, activeElement: null };
  const ctx = vm.createContext({
    document: doc, window: {}, console, fetch: async () => ({ ok: true, json: async () => ({ data: [], meta: { hasMore: false } }) }),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    matchMedia: () => ({ matches: false }), setTimeout: () => 0, clearTimeout() {}, confirm: () => true, Blob, URL, URLSearchParams
  });
  ctx.window = ctx;
  vm.runInContext(storeSource, ctx);
  vm.runInContext(appSource, ctx);
  vm.runInContext(ui, ctx);
  vm.runInContext('C={games:[{id:"pokemon",nameZh:"寶可夢"},{id:"onepiece",nameZh:"航海王"}],series:[],cards:[]};game="all";', ctx);

  // 全部收藏: only owned (o1), shows 可換 ×1, does NOT include w1, collectionTotal is 1
  vm.runInContext('collectionUi.filter.list="";renderCollectionPage()', ctx);
  assert.equal(vm.runInContext('collectionTotal()', ctx), 1);
  assert.match(nodes.get('cards').innerHTML, /皮卡丘/);
  assert.match(nodes.get('cards').innerHTML, /coll-trade-tag">可換 ×1</);
  assert.doesNotMatch(nodes.get('cards').innerHTML, /飛毛腿/);

  // 願望單: shows w1 with 徵 tag
  vm.runInContext('collectionUi.filter.list="wish";renderCollectionPage()', ctx);
  assert.match(nodes.get('cards').innerHTML, /飛毛腿/);
  assert.match(nodes.get('cards').innerHTML, /coll-wish-tag">徵</);
  assert.doesNotMatch(nodes.get('cards').innerHTML, /皮卡丘/);

  // 可換: shows o1 with 可換 ×1 tag
  vm.runInContext('collectionUi.filter.list="trade";renderCollectionPage()', ctx);
  assert.match(nodes.get('cards').innerHTML, /皮卡丘/);
  assert.match(nodes.get('cards').innerHTML, /coll-trade-tag">可換 ×1</);
  assert.doesNotMatch(nodes.get('cards').innerHTML, /飛毛腿/);

  // Empty 願望單 shows the exact instruction copy
  vm.runInContext('toggleWish("w1");collectionUi.filter.list="wish";renderCollectionPage()', ctx);
  assert.match(nodes.get('cards').innerHTML, /在卡片詳細資料按「加入願望單」，想收的卡會列在這裡。/);
});

test('server auth-sync controller accepts quantity-0 wish push (200) and rejects trade>quantity (400)', async () => {
  const { createAuthSyncController } = await import('../providers/auth-sync.mjs');
  const saved = [];
  const controller = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.supabase.co', SUPABASE2_SERVICE_KEY: 'svc-key' }),
    supabaseFetch: async (_path, opts) => {
      if (opts?.body) saved.push(JSON.parse(opts.body));
      return [];
    },
    now: () => Date.UTC(2026, 11, 2)
  });
  const code = 'K3M9T7Q2XB4V8ZD6N1HW5RPJ0C';
  const okRes = await controller.handleSync({
    action: 'push',
    readBody: async () => ({
      code,
      revision: 0,
      items: [
        { id: 'w1', quantity: 0, wish: true, updatedAt: T(1) },
        { id: 'o1', quantity: 2, trade: 1, updatedAt: T(2) }
      ]
    })
  });
  assert.equal(okRes.status, 200);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].items.map(r => [r.id, r.quantity, !!r.wish, r.trade || 0]), [
    ['o1', 2, false, 1],
    ['w1', 0, true, 0]
  ]);

  const badRes = await controller.handleSync({
    action: 'push',
    readBody: async () => ({
      code,
      revision: 1,
      items: [{ id: 'bad', quantity: 1, trade: 2, updatedAt: T(3) }]
    })
  });
  assert.equal(badRes.status, 400);
});

test('import preserves wish-only items on merge and counts them in replace', () => {
  const existing = [
    item({ id: 'o1', quantity: 1 }),
    item({ id: 'w1', quantity: 0, wish: true })
  ];
  const incoming = [item({ id: 'o2', quantity: 2 })];
  const merged = CS.planImport(existing, incoming, false);
  assert.equal(merged.items.some(r => r.id === 'w1' && r.wish === true && r.quantity === 0), true, 'merge keeps wish-only item');
  const replaced = CS.planImport(existing, incoming, true);
  assert.equal(replaced.removed, 2, 'replace counts both owned and wish-only items as removed');

});

test('copyTradeList uses cardParallelLabel, tradeListText and reports via collectionStatus', async () => {
  let copied = '';
  const statuses = [];
  const sandbox = vm.createContext({
    CS,
    t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k,
    C: { series: [{ id: 'op18', nameZh: '補充包 神的支配【OP-18】' }, { id: 'sv9', nameZh: 'SV9 對戰搭檔' }] },
    $: () => null,
    location: { origin: 'https://cardseektcg.com' },
    RARITY_PENDING: '稀有度待補',
    collectionEntries: () => [
      item({ id: 'onepiece-official-op18-001-p1', quantity: 0, wish: true, game: 'onepiece', seriesId: 'op18' }),
      item({ id: 'sv9-012', quantity: 3, trade: 2, condition: 'NM', game: 'pokemon', seriesId: 'sv9' })
    ],
    cardForWatch: id => id === 'onepiece-official-op18-001-p1'
      ? { id, game: 'onepiece', nameZh: '飛毛腿', officialCardNumber: 'OP18-001', rarity: 'L', printings: [{ cardId: id, imageUrl: 'https://x/OP18-001_p1.png' }], v: 1 }
      : { id, game: 'pokemon', nameZh: '皮卡丘 ex', officialCardNumber: 'SV9-012', rarity: 'RR', printings: [{ cardId: id }], v: 1 },
    cardGameId: c => c.game,
    cardNumberLabel: c => c.officialCardNumber,
    cardRarityLabel: c => c.rarity,
    cardParallelLabel: c => (c.id.endsWith('-p1') ? '異圖 1' : ''),
    collectionGameName: g => ({ onepiece: '航海王', pokemon: '寶可夢' }[g] || g),
    titleName: s => s.nameZh,
    name: c => c.nameZh,
    copyListText: async text => { copied = text; return { ok: true, method: 'clipboard' }; },
    collectionStatus: msg => statuses.push(msg)
  });
  vm.runInContext(between('const cleanListNumber', 'async function copyMissingCards'), sandbox);
  vm.runInContext(between('function collectionListRow', 'function onManageItem'), sandbox);
  await vm.runInContext('copyTradeList()', sandbox);
  assert.equal(copied, [
    '【CardSeek 收換清單】',
    '【徵】1 張',
    '■ 航海王｜補充包 神的支配【OP-18】',
    'OP18-001 飛毛腿 L 異圖 1',
    '【可換】2 張',
    '■ 寶可夢｜SV9 對戰搭檔',
    'SV9-012 皮卡丘 ex RR ×2（NM）',
    '清單來源：https://cardseektcg.com'
  ].join('\n'));
  assert.match(statuses[0], /已複製收換清單（徵 1 款、可換 2 張）/);
});

test('collectionValuation 依目前分頁（全部／願望單／可換）重算參考總值，包含數量為 0 的願望單卡', () => {
  const storage = new Map();
  const owned = [item({ id: 'o1', quantity: 2, trade: 1, cost: 300 }), item({ id: 'o2', quantity: 1, trade: 0 })];
  const entries = [...owned, item({ id: 'w1', quantity: 0, wish: true })];
  const sandbox = vm.createContext({
    t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k,
    CS,
    e: esc,
    watchlistMeta: {}, shopPrices: () => new Map(), shopReady: () => true,
    collectionItems: () => owned,
    collectionEntries: () => entries,
    collectionUi: {
      pricesState: 'ready',
      filter: { list: '' },
      priceMeta: { note: '參考價不是成交價。' },
      prices: {
        o1: [{ provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 10, amountTwd: 400, snapshotDate: '2026-12-10' }],
        o2: [{ provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 25, amountTwd: 900, snapshotDate: '2026-12-10' }],
        w1: [{ provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 15, amountTwd: 550, snapshotDate: '2026-12-10' }]
      }
    },
    uiLocal: { get: (k, fb) => storage.get(k) ?? fb, set: (k, v) => { storage.set(k, v); return true; } }
  });
  vm.runInContext(between('function collectionValuation', 'function panelPriceHtml'), sandbox);

  // 全部收藏：400 + 900 = 1,300
  assert.equal(sandbox.collectionValuation().byProvider.cardmarket.twd, 1300);
  assert.match(sandbox.collectionValueLine(sandbox.collectionValuation()), /NT\$ 1,300/);

  // 願望單：w1（數量 0 仍計 1 張）= 550
  sandbox.collectionUi.filter.list = 'wish';
  const wishVal = sandbox.collectionValuation();
  assert.equal(wishVal.total, 1);
  assert.equal(wishVal.byProvider.cardmarket.twd, 550);
  assert.match(sandbox.collectionValueLine(wishVal), /NT\$ 550/);
  assert.match(sandbox.valueHtml(wishVal), /約 NT\$ 550/);

  // 可換：只含 o1 = 400
  sandbox.collectionUi.filter.list = 'trade';
  const tradeVal = sandbox.collectionValuation();
  assert.equal(tradeVal.total, 1);
  assert.equal(tradeVal.byProvider.cardmarket.twd, 400);
  assert.match(sandbox.collectionValueLine(tradeVal), /NT\$ 400/);

  // 未確認的版本按款數計，跟著分頁變動；不改變其餘卡片的總值。
  sandbox.watchlistMeta.o1 = { printingUnconfirmed: true };
  sandbox.watchlistMeta.w1 = { versionUnconfirmed: true };
  const line = list => sandbox.collectionValueLine(sandbox.collectionValuation(list));
  assert.match(line(''), /NT\$ 900.*另有 1 款版本未確認，未計入/);
  assert.match(line('trade'), /目前沒有可計入的參考價.*另有 1 款版本未確認，未計入/);
  assert.match(line('wish'), /另有 1 款版本未確認，未計入/);
  sandbox.watchlistMeta.o2 = { versionUnconfirmed: true };
  assert.match(line(''), /另有 2 款版本未確認，未計入/);
  delete sandbox.watchlistMeta.o2;
  delete sandbox.watchlistMeta.o1;
  assert.doesNotMatch(line(''), /版本未確認/);
});
