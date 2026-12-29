import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 自動補資料（開收藏頁時補卡號、版本、實體卡 ID）和雲端同步一起跑：補出來的內容不能贏過另一台剛改的，也不能替使用者猜版本。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const ui = read('ui-enhancements.js');
const win = { crypto: globalThis.crypto };
new Function('window', read('collection-store.js'))(win);
const CS = win.CollectionStore;
const between = (from, to) => { const start = ui.indexOf(from), end = ui.indexOf(to, start); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return ui.slice(start, end); };
const SOURCE = [
  between('const inAppBrowser', 'const SYNC_HINT_ADDS'),
  between('function cardNumberLabel', 'function cardPriceLabel'),
  between('function cardSnapshot', '// 舊 ☆ 清單只在'),
  between('function touchMeta', 'const cardscopeBaseFilteredCards'),
  between('function seriesProgressState', 'const progressBar'),
  between('// 把 items 寫回三個既有 localStorage 鍵', 'async function loadCollectionPrices'),
  between('// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
].join('\n');
const DAY = 86400000, T0 = Date.now() - DAY, T1 = Date.now() - 3600000;
const iso = ms => new Date(ms).toISOString();
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const plain = value => JSON.parse(JSON.stringify(value));

const ygo = (id, printings, more = {}) => ({ id, canonicalId: id, game: 'yugioh', nameEn: id, officialCardNumber: '39111158', rarity: 'Card Level', seriesId: 'card-level-series', physicalCardIds: [id], printings: printings.map(([pid, region, seriesId, localCardNumber, rarity = 'Ultra Rare']) => ({ id: pid, cardId: id, region, seriesId, localCardNumber, rarity })), ...more });
const lob = id => ygo(id, [[1, 'US', 'lob', 'LOB-000', 'Secret Rare'], [2, 'US', 'db1', 'DB1-EN147', 'Rare'], [3, 'JP', 'lob', 'LB-00', 'Secret Rare']]), LOB = lob('ygo-a');

// 一台裝置：真的收藏、補資料、同步程式；只有網路是假的。records 是上次同步留下的時間。
function device({ meta, quantity = {}, times = {}, cards = {}, cloud = null, pullMs = 0, cardMs = 0, stored }) {
  const storage = stored || new Map(), watchlist = {}, watchlistMeta = {}, log = [], net = { cloud, revision: 5 };
  const reply = (status, data) => ({ status, ok: status < 300, json: async () => ({ data }) });
  const sandbox = {
    CS, watchlist, watchlistMeta, e: String, t: s => s, $: () => null, window: {}, crypto: globalThis.crypto, TextEncoder, Uint8Array, btoa, URLSearchParams, console,
    location: { origin: 'https://cardseektcg.com', pathname: '/', search: '', hash: '' }, history: { replaceState() {} }, navigator: { onLine: true }, AbortController,
    localStorage: { removeItem: key => storage.delete(key) }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} }, document: { addEventListener() {}, visibilityState: 'visible' },
    uiLocal: { get: (key, fallback) => storage.get(key) || fallback, set: (key, value) => { storage.set(key, value); return true; } },
    setTimeout: () => 0, clearTimeout() {}, SYNC_CHEVRON: '',
    refreshGrid() {}, inCollectionView: () => sandbox.view === 'collection', view: 'collection', collectionStatus() {}, loadCollectionPrices: async () => {}, rerenderCollection() {}, renderAccountAvatar() {}, renderCollAccount() {},
    collectionUi: { failed: new Set(), progress: '', pricesState: 'ready', filter: { game: '', series: '' } },
    collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(item => item.quantity > 0),
    collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(item => item.quantity > 0 || item.wish),
    watchQuantity: id => watchlist[id] || 0, isWish: id => watchlistMeta[id]?.wish === true, renderedCards: new Map(), allKnownCards: () => [],
    cardGameId: card => card?.game || '', image: () => 'card.jpg', wallPrinting: card => card.printings?.[0] || null, entryKey: card => card.id,
    activeDetailViewingRegion: '', activeDetailCardId: '', browseRegion: 'JP', activeBrowseRegion: () => sandbox.browseRegion,
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']), loadShopMain: async () => {}, shopReady: () => true, shopEst: () => 0, shopBlocked: () => false,
    seriesWall: () => true, seriesTotals: new Map(), browse: { seriesId: 'lob', rows: [], total: 9, hasMore: false }, cardFilters: { rarity: 'all' }, game: 'yugioh',
    fetch: async (url, options = {}) => {
      const [, kind, name] = String(url).match(/^\/api\/(cards|sync)\/([^?]+)(?:\?.*)?$/);
      log.push(kind === 'cards' ? name : `${name}`);
      if (kind === 'cards') { await wait(cardMs); const card = cards[decodeURIComponent(name)]; return reply(card ? 200 : 404, card && structuredClone(card)); }
      const body = JSON.parse(options.body);
      if (name === 'pull') { await wait(pullMs); return reply(200, structuredClone({ items: net.cloud, revision: net.revision })); }
      if (body.revision !== net.revision) return reply(409, null);
      net.cloud = CS.mergeSync([], body.items.map(CS.normalizeSyncEntry)); net.revision++;
      return reply(200, { revision: net.revision });
    }
  };
  vm.createContext(sandbox);
  const run = code => vm.runInContext(code, sandbox);
  run(`let syncState=null;\n${SOURCE}`);
  if (!stored) {
    for (const [id, value] of Object.entries(meta)) { watchlist[id] = quantity[id] ?? 1; watchlistMeta[id] = { id, ...value }; }
    if (cloud) {
      sandbox.seed = times;
      run(`syncState={code:CS.generateSyncCode(),revision:4,dirty:false,records:Object.fromEntries(syncAllItems().map(item=>[item.id,[syncSig(item),seed[item.id],0]]))};uiLocal.set(SYNC_KEY,JSON.stringify(syncState));persistCollection()`);
    }
  } else { Object.assign(watchlist, JSON.parse(storage.get('cardscope-watchlist'))); Object.assign(watchlistMeta, JSON.parse(storage.get('cardscope-watchlist-meta'))); }
  return {
    sandbox, run, net, log, storage, watchlist, watchlistMeta,
    records: () => plain(run('syncState.records')),
    cloudOf: id => net.cloud.find(entry => entry.id === id),
    // 開收藏頁：補資料和同步同時開始，和正式站一樣（enterCollectionPage）
    async open() { await Promise.all([run('resolveCollection()'), run('syncNow()')]); while (run('syncUi.busy')) await wait(5); }
  };
}
const entry = (id, time, more) => ({ id, canonicalId: id, favorite: false, quantity: 1, condition: '', finish: '', note: '', updatedAt: iso(time), ...more });
const legacy = (more = {}) => ({ canonicalId: 'ygo-a', game: 'yugioh', region: 'US', seriesId: 'lob', rarity: 'Secret Rare', officialCardNumber: '39111158', note: '舊備註', v: 1, versionChecked: true, ...more });

for (const [name, pullMs, cardMs] of [['雲端比補卡慢', 60, 5], ['雲端比補卡快', 0, 40]]) test(`另一台剛改過，${name}：補卡號不能讓舊的張數和備註蓋掉新的`, async () => {
  const d = device({ meta: { 'ygo-a': legacy() }, times: { 'ygo-a': T0 }, cards: { 'ygo-a': LOB }, pullMs, cardMs,
    cloud: [entry('ygo-a', T1, { quantity: 3, note: '另一台今天改的', game: 'yugioh', region: 'US', seriesId: 'lob' })] });
  await d.open(); await d.run('syncNow()');
  assert.equal(d.watchlistMeta['ygo-a'].officialCardNumber, 'LOB-000', '卡號有補上');
  assert.deepEqual([d.watchlist['ygo-a'], d.watchlistMeta['ygo-a'].note], [3, '另一台今天改的']);
  assert.deepEqual([d.cloudOf('ygo-a').quantity, d.cloudOf('ygo-a').note, d.cloudOf('ygo-a').updatedAt], [3, '另一台今天改的', iso(T1)]);
});

test('補卡名、作品 ID、自動確認版本都不改同步時間；重新整理後的下一次寫入也不會', async () => {
  const cards = { 'ygo-a': LOB, 'op-1': { id: 'op-1', canonicalId: 'op-work', game: 'onepiece', officialCardNumber: 'OP01-001', physicalCardIds: ['op-1'], printings: [{ id: 9, cardId: 'op-1', region: 'JP' }, { id: 8, cardId: 'op-1', region: 'TW' }] } };
  const d = device({ meta: { 'ygo-a': { region: 'US', game: 'yugioh' }, 'op-1': { region: 'JP', game: 'onepiece' } }, times: { 'ygo-a': T0, 'op-1': T0 }, cards, cloud: [] });
  await d.run('resolveCollection()');
  assert.equal(d.watchlistMeta['op-1'].canonicalId, 'op-work'); assert.equal(d.watchlistMeta['op-1'].versionConfirmed, true);
  assert.deepEqual(Object.values(d.records()).map(rec => rec[1]), [T0, T0]);
  // 存檔裡的收藏與簽名要成對，否則下次開頁的第一次寫入會把整批記成「剛改過」
  const again = device({ stored: d.storage, cards });
  again.run('persistCollection()');
  assert.deepEqual(Object.values(again.records()).map(rec => rec[1]), [T0, T0]);
});

test('補資料途中使用者自己改了別張：只有那一張換時間', async () => {
  const d = device({ meta: { 'ygo-a': legacy(), 'ygo-b': legacy({ canonicalId: 'ygo-b' }) }, times: { 'ygo-a': T0, 'ygo-b': T0 }, cards: { 'ygo-a': LOB, 'ygo-b': lob('ygo-b') }, cloud: [] });
  await d.run('resolveCollectionEntry("ygo-a")');
  d.run('watchlistMeta["ygo-b"].note="剛寫的";persistCollection()');
  const records = d.records();
  assert.equal(records['ygo-a'][1], T0); assert.ok(records['ygo-b'][1] > T1);
});

test('舊的作品 ID 換成實體卡 ID：時間跟著原本那筆，另一台較新的內容留著', async () => {
  const card = { id: 'work', canonicalId: 'work', game: 'pokemon', officialCardNumber: '001', physicalCardIds: ['phys'], printings: [{ id: 1, cardId: 'phys', region: 'JP' }] };
  const make = (cloud, more = {}) => device({ meta: { work: { note: '舊備註' }, ...more.meta }, times: { work: T0, ...more.times }, quantity: more.quantity, cards: { work: card, phys: card }, cloud, pullMs: 40 });
  const moved = make([entry('work', T0, { note: '舊備註', canonicalId: '' })]);
  await moved.open(); await moved.run('syncNow()');
  assert.deepEqual(Object.keys(moved.watchlist), ['phys']);
  assert.deepEqual(moved.net.cloud.filter(row => !row.deleted).map(row => [row.id, row.note, row.updatedAt]), [['phys', '舊備註', iso(T0)]]);

  for (const quantity of [3, 1]) {
    const edited = make([entry('work', T1, { note: '另一台今天改的', quantity })], { quantity: { work: 2 } });
    await edited.open(); await edited.run('resolveCollection()'); await edited.run('syncNow()');
    assert.deepEqual([edited.watchlist, edited.watchlistMeta.phys.note], [{ phys: quantity }, '另一台今天改的']);
    assert.deepEqual(edited.net.cloud.filter(row => !row.deleted).map(row => [row.id, row.quantity, row.note]), [['phys', quantity, '另一台今天改的']]);
  }

  const both = make([entry('work', T0, { note: '舊備註', canonicalId: '' }), entry('phys', T1, { note: '實體卡的備註', quantity: 2 })], { meta: { phys: { note: '實體卡的備註' } }, times: { phys: T0 } });
  await both.open(); await both.run('resolveCollection()'); await both.run('syncNow()');
  assert.deepEqual([both.watchlist, both.watchlistMeta.phys.note], [{ phys: 2 }, '實體卡的備註']);
});

test('自動確認的版本不會改掉另一台後來選的版本', async () => {
  const card = { id: 'pk', canonicalId: 'pk', game: 'pokemon', officialCardNumber: '001', physicalCardIds: ['pk'], printings: [{ id: 1, cardId: 'pk', region: 'JP' }, { id: 2, cardId: 'pk', region: 'US' }] };
  const d = device({ meta: { pk: { game: 'pokemon', region: 'JP' } }, times: { pk: T0 }, cards: { pk: card }, pullMs: 40, cloud: [entry('pk', T1, { game: 'pokemon', region: 'US' })] });
  await d.open(); await d.run('syncNow()');
  assert.deepEqual([d.watchlistMeta.pk.region, d.cloudOf('pk').region, d.cloudOf('pk').updatedAt], ['US', 'US', iso(T1)]);
});

test('遊戲王不猜版本：沒記地區、或對得上兩個以上的印刷就不選，重複開頁也一樣', async () => {
  const twins = ygo('ygo-t', [[11, 'US', 'mvp1', 'MVP1-EN057'], [12, 'US', 'mvp1', 'MVP1-ENSV6']]), single = ygo('ygo-s', [[21, 'US', 'ra01', 'RA01-EN001']]);
  const d = device({ meta: { 'ygo-a': legacy({ region: '', rarity: '', seriesId: undefined }), 'ygo-b': legacy({ region: '', canonicalId: 'ygo-b' }), 'ygo-t': legacy({ seriesId: 'mvp1', rarity: 'Ultra Rare', canonicalId: 'ygo-t' }), 'ygo-s': { note: '只有數量' }, 'ygo-g': legacy({ seriesId: 'gone', rarity: 'Ghost Rare', canonicalId: 'ygo-g' }) },
    cards: { 'ygo-a': LOB, 'ygo-b': lob('ygo-b'), 'ygo-t': twins, 'ygo-s': single, 'ygo-g': lob('ygo-g') } });
  for (let visit = 0; visit < 3; visit++) {
    // 中間在別的頁面補完也一樣：不看當下選的版本
    d.sandbox.view = visit === 1 ? 'game' : 'collection'; d.sandbox.activeDetailCardId = 'ygo-a'; d.sandbox.activeDetailViewingRegion = 'US';
    await d.run('resolveCollection()');
    const got = id => { const { region = '', seriesId = '', rarity = '', officialCardNumber, printingId } = d.watchlistMeta[id]; return [region, seriesId, rarity, officialCardNumber, printingId]; };
    assert.deepEqual(got('ygo-a'), ['', '', '', '', undefined]);
    assert.deepEqual(got('ygo-b'), ['', 'lob', 'Secret Rare', '', undefined]);
    assert.deepEqual(got('ygo-t'), ['US', 'mvp1', 'Ultra Rare', '', undefined]);
    assert.deepEqual(got('ygo-g'), ['US', 'gone', 'Ghost Rare', '', undefined]);
    assert.deepEqual(got('ygo-s'), ['US', 'ra01', 'Ultra Rare', 'RA01-EN001', '21']);
  }
  assert.equal(d.log.length, 5, '每張只查一次，對不到的不會每次開頁都重查');
  // 開系列頁、在卡牆改張數，也不會把正在看的系列或印刷記成收藏的版本
  d.sandbox.view = 'game'; d.sandbox.browse.rows = [LOB]; d.sandbox.renderedCards.set('ygo-a', LOB);
  d.run('seriesProgressState();touchMeta("ygo-a")');
  assert.deepEqual([d.watchlistMeta['ygo-a'].seriesId || '', d.watchlistMeta['ygo-a'].region, d.watchlistMeta['ygo-a'].officialCardNumber], ['', '', '']);
});

test('找不到的遊戲王卡也只查一次；另一台換了版本後，舊版本的卡號不留下', async () => {
  const d = device({ meta: { 'ygo-x': legacy({ canonicalId: 'ygo-x' }), 'ygo-a': legacy() }, times: { 'ygo-x': T0, 'ygo-a': T0 }, cards: { 'ygo-a': LOB }, cloud: [] });
  await d.run('resolveCollection()'); d.sandbox.collectionUi.failed.clear(); await d.run('resolveCollection()');
  assert.deepEqual(d.log.sort(), ['ygo-a', 'ygo-x']);
  d.net.cloud = [entry('ygo-a', T1, { game: 'yugioh', region: 'US', seriesId: 'db1' }), entry('ygo-x', T0, {})];
  await d.run('syncNow()');
  assert.notEqual(d.watchlistMeta['ygo-a'].officialCardNumber, 'LOB-000');
  await d.run('resolveCollection()');
  assert.deepEqual([d.watchlistMeta['ygo-a'].officialCardNumber, d.watchlistMeta['ygo-a'].printingId], ['DB1-EN147', '2']);
  assert.equal(d.records()['ygo-a'][1], T1);
});
