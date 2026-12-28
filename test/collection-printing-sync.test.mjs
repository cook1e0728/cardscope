import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createAuthSyncController } from '../providers/auth-sync.mjs';

// 兩台裝置跑真的前端程式（新版＝目前檔案，舊版＝2026-12-28 前正式站的原文片段），接真的同步伺服器程式與記憶體資料庫。
// 守的事：掉資料、改錯印刷、串錯價都不可以發生（第三輪審查的四個阻擋＋固定種子的隨機交錯）。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const between = (source, from, to) => { const i = source.indexOf(from), j = source.indexOf(to, i); assert.ok(i >= 0 && j > i, `${from} … ${to}`); return source.slice(i, j); };
const loadStore = code => { const win = { crypto: globalThis.crypto }; new Function('window', code)(win); return win.CollectionStore; };
const ui = read('ui-enhancements.js');
const versions = {
  new: {
    CS: loadStore(read('collection-store.js')),
    code: [
      ui.slice(ui.indexOf('let shopMain=null'), ui.indexOf('// 詳細頁卡名下方的價格列')),
      between(ui, 'function cardSnapshot', '// 舊 ☆ 清單只在'),
      between(ui, 'function touchMeta', 'const cardscopeBaseFilteredCards'),
      between(ui, 'function collectionValuation', 'function reasonText'),
      between(ui, '// 匯入預覽：確認前不動既有收藏。', 'function refreshGrid'),
      between(ui, '// 把 items 寫回三個既有 localStorage 鍵', 'function downloadFile'),
      between(ui, 'async function confirmCollectionImport', '// 側板的欄位'),
      between(ui, 'function chooseCollectionVersion', 'function confirmCollectionRegion'),
      between(ui, 'function confirmCollectionPrinting', 'function openCollection'),
      between(ui, 'const inAppBrowser', 'const SYNC_HINT_ADDS'),
      between(ui, '// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
    ].join('\n')
  },
  old: { CS: loadStore(read('test/fixtures/collection-legacy/collection-store.js.txt')), code: read('test/fixtures/collection-legacy/ui-enhancements.js.txt') }
};
versions.rollback = { code: versions.old.code, CS: versions.new.CS };
const scripts = Object.fromEntries(Object.entries(versions).map(([ver, { code }]) => [ver, new vm.Script(`let syncState=null;\n${code}\nif(typeof loadShopMain==='function')loadShopMain=async()=>{};`)]));

const YGO = 'yugioh-ygoprodeck-10000';
const printing = (id, region, seriesId, localCardNumber) => ({ id, cardId: YGO, region, seriesId, rarity: 'Ultra Rare', localCardNumber });
const JP1 = printing('59991', 'JP', 'jp-series', 'JP-001'), US1 = printing('59992', 'US', 'us-series', 'US-001'), US2 = printing('59993', 'US', 'us-series', 'US-002');
const ygoCard = { id: YGO, canonicalId: YGO, game: 'yugioh', nameEn: 'Ten Thousand Dragon', physicalCardIds: [YGO], printings: [JP1, US1, US2] };
const saved = (p, extra = {}) => ({ id: YGO, canonicalId: YGO, game: 'yugioh', region: p.region, seriesId: p.seriesId, printingId: p.id, rarity: p.rarity, officialCardNumber: p.localCardNumber, numberChecked: true, printingChecked: true, v: 1, ...extra });
const legacy = (extra = {}) => ({ id: YGO, canonicalId: YGO, game: 'yugioh', region: 'US', seriesId: 'us-series', numberChecked: true, v: 1, ...extra });
const storageOf = (...rows) => new Map([
  ['cardscope-watchlist', JSON.stringify(Object.fromEntries(rows.map(([meta, quantity]) => [meta.id, quantity])))],
  ['cardscope-watchlist-meta', JSON.stringify(Object.fromEntries(rows.map(([meta]) => [meta.id, meta])))]
]);

function world(cards = { [YGO]: ygoCard }) {
  const W = { clock: Date.now() - 3600000, rows: new Map(), log: [], cards };
  const controller = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'test' }), now: () => W.clock,
    supabaseFetch: async (path, { method = 'GET', body } = {}) => {
      const url = new URL(path, 'https://ip2.example.test'), hash = (url.searchParams.get('sync_key_hash') || '').replace(/^eq\./, ''), row = W.rows.get(hash), data = body && JSON.parse(body);
      if (method === 'GET') return row ? [structuredClone(row)] : [];
      if (method === 'POST') { W.rows.set(data.sync_key_hash, data); return []; }
      if (method === 'PATCH') { if (row?.revision !== Number(url.searchParams.get('revision').slice(3))) return []; Object.assign(row, data); return [{ revision: row.revision }]; }
      throw Error(`unexpected ${method}`);
    }
  });
  W.cloud = id => structuredClone([...W.rows.values()][0]?.items.find(item => item.id === id));
  W.device = (ver, storage = new Map()) => {
    const { CS } = versions[ver], get = key => JSON.parse(storage.get(key) || '{}'), watchlist = get('cardscope-watchlist'), meta = get('cardscope-watchlist-meta');
    const entries = () => CS.itemsFromLegacy([], watchlist, meta).filter(item => item.quantity > 0 || item.wish);
    const box = vm.createContext({
      CS, watchlist, watchlistMeta: meta, wall: [], status: [], e: String, t: (key, vars) => String(key).replace(/\{(\w+)\}/g, (all, name) => vars?.[name] ?? all), $: () => null, console, structuredClone,
      window: { crypto: globalThis.crypto }, crypto: globalThis.crypto, TextEncoder, Uint8Array, btoa, URLSearchParams, AbortController,
      location: { origin: 'https://x.test', pathname: '/', search: '', hash: '' }, history: { replaceState() {} }, navigator: { onLine: true },
      localStorage: { removeItem: key => storage.delete(key) }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { addEventListener() {}, visibilityState: 'visible', querySelector: () => null },
      uiLocal: { get: (key, fallback) => storage.get(key) || fallback, set: (key, value) => { storage.set(key, value); return true; } },
      setTimeout: () => 1, clearTimeout() {}, Date: class extends Date { constructor(...args) { args.length ? super(...args) : super(W.clock); } static now() { return W.clock; } },
      fetch: async (url, { body } = {}) => {
        const [, api, action, id] = String(url).split('/').map(decodeURIComponent);
        if (api === 'api' && action === 'sync') { const res = await controller.handleSync({ action: id, readBody: async () => JSON.parse(body) }); W.log.push(`${id}:${res.status}`); return { status: res.status, ok: res.status < 300, json: async () => structuredClone(res.body) }; }
        if (action === 'cards') { const card = W.cards[id]; return { ok: !!card, status: card ? 200 : 404, json: async () => ({ data: structuredClone(card) }) }; }
        return { ok: true, status: 200, json: async () => ({ data: { cards: [], meta: { exchangeRates: { rates: { JPY: 0.2 } } } } }) };
      },
      SYNC_CHEVRON: '', refreshGrid() {}, collectionStatus: text => box.status.push(text), confirm: () => true, renderCollectionExtras() {}, loadSeriesTotals: async () => {}, refreshCollectionValue() {}, recordValueHistory() {}, rerenderCollection() {},
      renderAccountAvatar() {}, renderCollAccount() {}, renderSyncDialog() {}, refreshSyncTitleMeta() {}, authToken: async () => '',
      collectionUi: { failed: new Set(), progress: '', prices: {}, priceMeta: null, pricesState: 'ready', pending: null, showSeries: false, filter: { game: '', series: '', list: '' } },
      loadShopMain: async () => {}, shopMain: {}, shopEst: () => 0, shopBlocked: () => false, jpyRate: 0.2, TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
      cardGameId: card => card?.game?.id || card?.game || '', image: () => '', wallPrinting: card => card?.printings?.[0] || null, allKnownCards: () => box.wall, renderedCards: new Map(),
      cardForWatch: id => meta[id] ? { ...meta[id], __watchlistSnapshot: true } : null, name: card => card.id, G: () => ({ nameZh: '' }), rn: region => region,
      readUiObject: get, activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => true, watchQuantity: id => watchlist[id] || 0, isWish: id => meta[id]?.wish === true,
      collectionItems: () => entries().filter(item => item.quantity > 0), collectionEntries: entries
    });
    scripts[ver].runInContext(box);
    const run = code => vm.runInContext(code, box), settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };
    return {
      ver, box, watchlist, meta, run, settle,
      async start(code = '') { await run(`startSync(${JSON.stringify(code)})`); await settle(); return run('syncState.code'); },
      async sync() { W.clock += 1000; await run('syncNow()'); while (run('syncUi.busy')) await settle(); await settle(); return run('syncUi.status'); },
      edit(id, fields) { W.clock += 1000; Object.assign(meta[id], fields); run(`touchMeta(${JSON.stringify(id)});persistCollection()`); },
      switchTo(p) { W.clock += 1000; box.picked = { ...ygoCard, __printing: p }; return run(`switchCollectionPrinting('${YGO}',picked)`); },
      confirm(pid) { W.clock += 1000; return run(`confirmCollectionPrinting('${YGO}','${pid}')`); },
      async restore(text, replace) { W.clock += 1000; const parsed = CS.parseImport(text); assert.ok(!parsed.error, parsed.error); box.collectionUi.pending = { parsed, fileName: 'backup', replace, conflictChoices: Object.fromEntries(parsed.items.map(item => [item.id, 'incoming'])) }; await run('confirmCollectionImport()'); await settle(); },
      reload(next) { W.clock += 1000; return W.device(next || ver, storage); },
      lost: () => Object.values(get('cardscope-lost-prices')).map(row => [row.printingId, row.refJpy, row.cost]),
      value: () => { const v = run("collectionValuation('')"); return [v.counted, v.mine.jpy, v.cost.total]; }
    };
  };
  return W;
}
async function pair(storage, cards, version = 'new') {
  const W = world(cards), a = W.device(version, storage), b = W.device('new');
  await b.start(await a.start()); await b.sync();
  return { W, a, b };
}
const csv = (quantity, refJpy, cost, note, p) => `"卡片 ID","數量","備註","系列 ID","遊戲","地區","購入成本","我的參考價（日圓）"${p ? ',"印刷編號"' : ''}\r\n"${YGO}","${quantity}","${note}","${p?.seriesId || 'us-series'}","yugioh","${p?.region || 'US'}","${cost}","${refJpy}"${p ? `,"${p.id}"` : ''}`;
const pick = (row, ...keys) => Object.fromEntries(keys.map(key => [key, row?.[key]]));

test('阻擋 1：同步開著時改用沒有編號的舊備份，同步後仍是待確認、不沿用舊印刷也不計價；選好印刷後照選的走', async () => {
  for (const replace of [false, true]) {
    const { W, a, b } = await pair(storageOf([saved(US1), 1]));
    await a.restore(csv(3, 6543, 987, 'imported'), replace);
    for (const step of ['匯入後', '同步後', '另一台同步後', '重新載入後']) {
      if (step === '同步後') { assert.equal(await a.sync(), 'ok'); assert.equal(W.cloud(YGO).printingId, undefined, '雲端也是待確認'); }
      if (step === '另一台同步後') { assert.equal(await b.sync(), 'ok'); await a.sync(); }
      const d = step === '另一台同步後' ? b : step === '重新載入後' ? a.reload() : a; if (step === '重新載入後') await d.sync();
      assert.equal(d.meta[YGO].printingId, undefined, `${step}：不可沿用舊編號`);
      assert.equal(d.meta[YGO].refJpy, 6543, step); assert.equal(d.meta[YGO].note, 'imported', step); assert.equal(d.watchlist[YGO], 3, step);
      if (step !== '另一台同步後') assert.deepEqual(d.value(), [0, 0, 0], `${step}：未確認不計入總值`);
    }
    const again = a.reload(); await again.run('resolveCollection()');
    assert.equal(again.confirm('59993'), true); await again.sync(); await b.sync();
    for (const row of [again.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost'), { printingId: '59993', refJpy: 6543, cost: 987 });
  }
});

test('阻擋 2：另一台換過的印刷，不會被舊分頁留下的編號改回，價格也不混；舊分頁沒同步的備註留著', async () => {
  for (const [from, to] of [[US2, US1], [US1, US2]]) for (const edited of [false, true]) for (const lone of [false, true]) {
    const { W, a, b } = await pair(storageOf([saved(from, { refJpy: 1000, cost: 100 }), 1])), label = `${from.id}→${to.id} 改備註=${edited} 只有舊分頁那台同步=${lone}`;
    let phone = b.reload('old');
    assert.equal(a.switchTo(to), true); a.edit(YGO, { refJpy: 50000, cost: 9000 }); await a.sync();
    await phone.sync();
    if (edited) { phone.edit(YGO, { note: '手機備註' }); assert.equal(await phone.sync(), 'error', `${label}：舊分頁先暫停`); }
    phone = phone.reload('new'); assert.equal(await phone.sync(), 'ok', label);
    if (!lone) { await a.sync(); await phone.sync(); }
    for (const row of [phone.meta[YGO], W.cloud(YGO), ...(lone ? [] : [a.meta[YGO]])]) assert.deepEqual({ ...pick(row, 'printingId', 'refJpy', 'cost'), note: row.note || '' }, { printingId: to.id, refJpy: 50000, cost: 9000, note: edited ? '手機備註' : '' }, label);
  }
});

test('換了印刷還沒同步就被舊前端接手：別台印刷的價格不掛過來，這台選的印刷和它自己的價格都在', async () => {
  for (const edited of [false, true]) {
    const { W, a, b } = await pair(storageOf([saved(US2, { refJpy: 1000, cost: 100 }), 1]));
    b.switchTo(US1); b.edit(YGO, { refJpy: 50000, cost: 9000 }); await b.sync();
    a.switchTo(US2); const old = a.reload('old');
    b.edit(YGO, { note: '較新' }); await b.sync(); await old.sync();
    if (edited) old.edit(YGO, { note: '舊前端' });
    const again = old.reload('new'); assert.equal(await again.sync(), 'ok'); await b.sync();
    for (const row of [again.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost', 'note'), { printingId: '59993', refJpy: 1000, cost: 100, note: edited ? '舊前端' : '較新' });
  }
});

test('這台還沒同步的價格是替舊印刷填的、另一台已換印刷：不沿用，但要列出原本填多少', async () => {
  const { a, b } = await pair(storageOf([saved(US2, { refJpy: 1000 }), 1]));
  a.switchTo(US1); await a.sync(); b.edit(YGO, { refJpy: 7777 }); await b.sync();
  assert.deepEqual(pick(b.meta[YGO], 'printingId', 'refJpy'), { printingId: '59992', refJpy: undefined });
  assert.match(b.run('syncUi.notice'), /7,777/);
  assert.deepEqual(b.lost(), [['59993', 7777, undefined]], '收藏頁一直列著，重新載入後還在');
  assert.deepEqual(b.reload().lost(), b.lost());
});

test('舊分頁改過價格，重載後第一次同步前刪卡，另一台換過印刷也能同步刪除', async () => {
  const { W, a, b } = await pair(storageOf([saved(US2), 1]));
  a.switchTo(US1); a.edit(YGO, { refJpy: 2000 }); await a.sync(); await b.sync();
  const old = a.reload('old'); old.edit(YGO, { refJpy: 3000 });
  const phone = old.reload('new');
  b.switchTo(US2); await b.sync();
  delete phone.watchlist[YGO]; phone.edit(YGO, {});
  assert.equal(await phone.sync(), 'ok');
  assert.equal(W.cloud(YGO).deleted, true);
  assert.equal(await b.sync(), 'ok');
  assert.equal(b.watchlist[YGO], undefined);
});

async function checkIdMove(version, games, actions) {
  const cases = {
    onepiece: { target: { id: 'phys', game: 'onepiece', region: 'JP', seriesId: 'op01', versionConfirmed: true, versionChecked: true, officialCardNumber: 'OP01-001', numberChecked: true, v: 1 }, kept: false },
    pokemon: { target: { id: 'phys', game: 'pokemon', region: 'TW', seriesId: 's2', officialCardNumber: '001', numberChecked: true, v: 1 }, kept: false },
    yugioh: { target: { id: 'phys', game: 'yugioh', region: 'US', seriesId: 'us-series', printingId: '1', officialCardNumber: 'US-001', numberChecked: true, printingChecked: true, v: 1 }, kept: true }
  };
  for (const game of games) for (const how of actions) {
    const { target, kept } = cases[game], manual = how === '選單選版本';
    const card = { id: 'canon', canonicalId: 'canon', game, physicalCardIds: ['phys'], printings: [{ id: '1', cardId: 'phys', region: target.region, seriesId: target.seriesId, localCardNumber: target.officialCardNumber }] };
    const source = { id: 'canon', game, seriesId: 's1', note: 'signed', cost: 500, refJpy: 12000, ...(manual ? { ambiguous: true, v: 1 } : {}) };
    const { W, a, b } = await pair(storageOf([source, 3], [target, 1]), { canon: card, phys: card }, version), label = `${game} ${how}`;
    W.clock += 1000; manual ? a.run("chooseCollectionVersion('canon','phys')") : await a.run('resolveCollection()'); await a.settle();
    assert.equal(await a.sync(), 'ok', label); assert.equal(await b.sync(), 'ok', label);
    for (const d of [a, b]) {
      assert.deepEqual({ ...d.watchlist }, kept ? { canon: 3, phys: 1 } : { phys: 3 }, label);
      assert.deepEqual(pick(d.meta[kept ? 'canon' : 'phys'], 'note', 'cost', 'refJpy'), { note: 'signed', cost: 500, refJpy: 12000 }, label);
      if (kept) assert.equal(d.meta.phys.refJpy, undefined, `${label}：價格不掛到有編號的印刷`);
    }
    if (kept) assert.ok(a.box.status.some(text => String(text).includes('兩筆都保留')), `${label}：要告訴使用者`);
  }
}

test('阻擋 3：舊 ID 搬到實體卡時張數、備註、成本、參考價不消失；遊戲王分不清印刷就兩筆都留並說明', () =>
  checkIdMove('new', ['onepiece', 'pokemon', 'yugioh'], ['自動搬移', '選單選版本']));

test('舊畫面＋新 collection-store.js 打開收藏頁，兩台裝置同步後都保留舊 ID 的張數、備註、成本與參考價', () =>
  checkIdMove('rollback', ['onepiece', 'pokemon'], ['自動搬移']));

test('阻擋 4：系列卡牆只帶該系列的印刷時，加願望單或填價不改掉已存的版本，也不把已確認的卡踢出總值', async () => {
  const wall = { ...ygoCard, printings: [JP1] };
  for (const switched of [false, true]) {
    const d = world().device('new', storageOf([saved(switched ? US2 : US1), 1]));
    if (switched) d.switchTo(US1);
    d.box.wall = [wall]; d.box.renderedCards.set(YGO, wall);
    d.edit(YGO, { wish: true }); d.edit(YGO, { refJpy: 3000 });
    const again = d.reload(); await again.run('resolveCollection()');
    for (const x of [d, again]) { assert.deepEqual(pick(x.meta[YGO], 'printingId', 'region', 'officialCardNumber', 'printingUnconfirmed'), { printingId: '59992', region: 'US', officialCardNumber: 'US-001', printingUnconfirmed: undefined }); assert.equal(x.value()[1], 3000); }
  }
  // 還沒確認的美版卡：不論是卡牆那一列，還是卡片資料真的只有日版印刷，都不可變成日版。
  for (const cards of [undefined, { [YGO]: wall }]) {
    const d = world(cards).device('new', storageOf([legacy(), 1]));
    d.box.wall = [wall]; d.box.renderedCards.set(YGO, wall);
    d.edit(YGO, { wish: true }); d.edit(YGO, { refJpy: 3000 }); await d.run('resolveCollection()');
    assert.deepEqual(pick(d.meta[YGO], 'printingId', 'region', 'seriesId', 'refJpy'), { printingId: undefined, region: 'US', seriesId: 'us-series', refJpy: 3000 });
  }
});

test('伺服器守門：舊的印刷選擇或沒有選擇時間的不同編號，不可直接蓋掉雲端較新的選擇', async () => {
  const W = world(), d = W.device('new', storageOf([saved(US2), 1])); const code = await d.start(); d.switchTo(US1); await d.sync();
  const revision = [...W.rows.values()][0].revision, cloud = W.cloud(YGO), push = item => d.run('syncPost')('push', { code, revision, items: [item] });
  const later = new Date(W.clock + 5000).toISOString();
  assert.equal((await push({ ...cloud, printingId: '59993', printingAt: undefined, updatedAt: later })).status, 422);
  assert.equal((await push({ ...cloud, printingId: '59993', printingAt: new Date(Date.parse(cloud.printingAt) - 1).toISOString(), updatedAt: later })).status, 422);
  assert.equal((await push({ ...cloud, printingId: '59993', printingAt: later, updatedAt: later })).status, 200);
});

// 完整組合表：兩邊各自「沒編號／有編號 59992／有編號 59993」×「沒選過／較早選／較晚選（沒編號＋選過＝明確清掉）」×「哪邊較新」×「金額相同或不同」。
// 規則只有四條，寫在 owner()：價格永遠跟著勝出的那個印刷，沒編號的金額不會掛到有編號的印刷上，沒沿用的會列出。
test('組合表：有無編號 × 有無選擇時間 × 哪邊較新 × 金額相同或不同，合併結果、金額歸屬與提示都符合規則', () => {
  const { CS } = versions.new, t0 = Date.now() - 3600000, iso = n => new Date(t0 + n * 1000).toISOString();
  const states = ['', '59992', '59993'].flatMap(pid => [0, 1, 2].map(at => ({ pid, at })));
  // 哪一邊的印刷與金額留下；'待確認'＝兩個編號互相矛盾又都沒有選擇時間
  const owner = (win, lose) => {
    if (win.pid === lose.pid) return win;                         // 編號相同或都沒有：較新的
    if (win.at !== lose.at) return win.at > lose.at ? win : lose; // 比較晚選的（明確清掉也是一種選擇）
    if (!win.pid || !lose.pid) return win.pid ? win : lose;       // 都沒選過：有編號的那筆和它自己的金額
    return win.at ? win : '待確認';
  };
  const rows = [];
  for (const x of states) for (const y of states) for (const xNewer of [true, false]) for (const same of [true, false]) {
    const make = (side, newer, price) => ({ ...side, price, cost: price / 10, entry: CS.normalizeSyncEntry({ id: YGO, canonicalId: YGO, game: 'yugioh', region: 'US', seriesId: 'us-series', favorite: false, quantity: newer ? 3 : 1, condition: '', finish: '', note: newer ? '新' : '舊', wish: newer, ...(side.pid ? { printingId: side.pid } : {}), ...(side.at ? { printingAt: iso(side.at) } : {}), refJpy: price, refDate: '2026-12-28', cost: price / 10, updatedAt: iso(newer ? 20 : 10) }) });
    const a = make(x, xNewer, 1000), b = make(y, !xNewer, same ? 1000 : 50000), win = xNewer ? a : b, keep = owner(win, win === a ? b : a), from = keep === '待確認' ? win : keep;
    const label = `${x.pid || '沒編號'}@${x.at}｜${y.pid || '沒編號'}@${y.at}｜${xNewer ? '左' : '右'}較新｜金額${same ? '相同' : '不同'}`;
    const merged = CS.mergeSync([a.entry], [b.entry]), out = merged[0];
    assert.deepEqual(CS.mergeSync([b.entry], [a.entry]), merged, `${label}：兩邊對調結果要一樣`);
    assert.deepEqual(CS.mergeSync(merged, [b.entry]), CS.mergeSync([b.entry], merged), label);
    assert.deepEqual(pick(out, 'printingId', 'refJpy', 'cost', 'quantity', 'note', 'wish'), { printingId: (keep === '待確認' ? '' : keep.pid) || undefined, refJpy: from.price, cost: from.cost, quantity: 3, note: '新', wish: true }, label);
    if (out.printingId) assert.ok([a, b].some(side => side.pid === out.printingId && side.price === out.refJpy), `${label}：金額要是同一個印刷自己的`);
    // 沒編號的金額沒沿用時，不論它在本機還是雲端、比較新還是比較舊，都要列出
    for (const [mine, far] of [[a, b], [b, a]]) {
      const listed = CS.droppedPrices([mine.entry], [far.entry], merged).map(row => row.refJpy);
      for (const side of [a, b]) if (out.printingId && !side.pid && side.price !== out.refJpy) assert.ok(listed.includes(side.price), `${label}：${side.price} 要列出`);
      if (same) assert.deepEqual(listed, [], `${label}：金額相同不用提示`);
    }
    rows.push(label);
  }
  assert.equal(new Set(rows).size, 9 * 9 * 2 * 2);
});

test('組合表：匯入與搬 ID 也不把沒編號的金額掛到有編號的印刷，兩筆或原金額都還在', () => {
  const { CS } = versions.new, entry = (id, pid, price) => ({ id, canonicalId: YGO, game: 'yugioh', region: 'US', seriesId: 'us-series', quantity: 1, refJpy: price, cost: price / 10, ...(pid ? { printingId: pid } : {}) });
  for (const pa of ['', '59992', '59993']) for (const pb of ['', '59992', '59993']) for (const same of [true, false]) {
    const price = same ? 1000 : 50000, label = `${pa || '沒編號'}｜${pb || '沒編號'}｜金額${same ? '相同' : '不同'}`;
    const plan = CS.planImport([entry(YGO, pa, 1000)], [entry(YGO, pb, price)]);
    const sure = pa === pb && (pa || same);
    assert.equal(plan.conflicts?.length || 0, sure ? 0 : 1, `${label}：匯入要讓使用者選`);
    if (!sure) assert.deepEqual(pick(plan.items[0], 'printingId', 'refJpy', 'cost'), { printingId: pa || undefined, refJpy: 1000, cost: 100 }, label);
    for (const newer of [true, false]) {
      const from = entry('from', pa, 1000), moved = CS.moveItem([from, entry('to', pb, price)], from, 'to', newer);
      assert.equal(moved === null, pa !== pb || !pa, `${label}：分不清就兩筆都留`);
      if (moved) assert.deepEqual(moved.map(row => [row.id, row.printingId]), [['to', pa]], label);
    }
  }
});

test('種子 621906 的最短流程：舊前端送出的 50000／900 沒有編號，不掛到另一台確認的 59992，兩台都看得到原本金額', async () => {
  const { W, a, b: joined } = await pair(storageOf([legacy({ refJpy: 1000 }), 1])); let b = joined;
  await b.restore(csv(1, 50000, 900, 'fromBackup', US2), false);
  await a.run('resolveCollection()'); assert.equal(a.confirm('59992'), true);
  b = b.reload('old'); b.edit(YGO, { note: 'old', wish: true }); assert.equal(await b.sync(), 'ok');
  assert.deepEqual(pick(W.cloud(YGO), 'printingId', 'refJpy', 'cost'), { printingId: undefined, refJpy: 50000, cost: 900 }, '雲端是沒有編號的 50000');
  const want = { printingId: '59992', refJpy: 1000, cost: undefined, note: 'old', wish: true };
  assert.equal(await a.sync(), 'ok');
  for (const row of [a.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, ...Object.keys(want)), want);
  assert.deepEqual(a.lost(), [[undefined, 50000, 900]]); assert.match(a.run('syncUi.notice'), /版本未確認 · ¥50,000 · NT\$900/);
  b = b.reload('new'); assert.equal(await b.sync(), 'ok'); await a.sync();
  for (const row of [a.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, ...Object.keys(want)), want);
  assert.ok(b.lost().some(([, ref, cost]) => ref === 50000 && cost === 900), '填的那台也列出');
  assert.deepEqual(a.value(), [0, 1000, 0]);
});

test('有編號的一台遇到另一台沒編號的金額：不論哪邊較新、有沒有選過，都留自己的，沒編號的列出；金額相同不提示', async () => {
  for (const chosen of [true, false]) for (const bNewer of [true, false]) for (const same of [true, false]) {
    const { W, a, b } = await pair(storageOf([legacy({ refJpy: 1000 }), 1])), label = `選過=${chosen} 沒編號較新=${bNewer} 金額相同=${same}`;
    await a.run('resolveCollection()');
    const number = () => { if (chosen) assert.equal(a.confirm('59992'), true); else Object.assign(a.meta[YGO], saved(US1)); a.edit(YGO, { refJpy: 3000, cost: 30, note: 'a' }); };
    if (bNewer) number();
    b.edit(YGO, { refJpy: same ? 3000 : 50000, cost: same ? 30 : 900, note: 'b' });
    if (!bNewer) number();
    await b.sync(); assert.equal(await a.sync(), 'ok', label); assert.equal(await b.sync(), 'ok', label);
    for (const row of [a.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost', 'note'), { printingId: '59992', refJpy: 3000, cost: 30, note: bNewer ? 'b' : 'a' }, label);
    assert.deepEqual(a.lost(), same ? [] : [[undefined, 50000, 900]], label);
  }
});

// 固定種子：兩台裝置、新舊前端、所有會改收藏的操作任意交錯。每個價格都記得是替哪個印刷填的，最後逐一核對。
test('隨機交錯（固定種子）：兩台裝置新舊前端任意操作，不掉資料、不改回印刷、不串價，最後一致', async () => {
  const rounds = Number(process.env.FUZZ_ROUNDS) || 150, from = Number(process.env.FUZZ_SEED) || 1;
  const stats = {};
  for (let seed = from; seed < from + rounds; seed++) {
    let state = seed * 2654435761 >>> 0;
    const rnd = n => { state = Math.imul(state ^ state >>> 15, 2246822519) + 0x9e3779b9 >>> 0; return ((state ^ state >>> 13) >>> 0) % n; };
    const back = seed % 3 === 1 ? 'rollback' : 'old', trace = [], fail = why => assert.fail(`seed ${seed}：${why}\n${trace.join('\n')}`);
    const op = { id: 'canon', canonicalId: 'canon', game: 'onepiece', physicalCardIds: ['phys'], printings: [{ id: '1', cardId: 'phys', region: 'JP', seriesId: 'op01', localCardNumber: 'OP01-001' }] };
    const start = rnd(2) ? saved(US2, { refJpy: 1 }) : legacy({ refJpy: 1 });
    const { W, a, b } = await pair(storageOf([start, 1], [{ id: 'canon', game: 'onepiece', note: 'signed', cost: 500 }, 3], [{ id: 'phys', game: 'onepiece', region: 'JP', seriesId: 'op01', versionConfirmed: true, versionChecked: true, officialCardNumber: 'OP01-001', numberChecked: true, v: 1 }, 1]), { [YGO]: ygoCard, canon: op, phys: op });
    // owner：價格 → 使用者認定屬於哪些印刷（填的時候那張卡的印刷，或之後帶著這個價格明確選定的印刷）；空的＝沒有編號，不可以自動掛到任何印刷。
    // 還沒確認印刷時手填的也一樣是空的：只有在同一台帶著它確認成哪個印刷，才算是那個印刷的。
    const devices = [a, b], owner = new Map([[1, new Set(start.printingId ? [start.printingId] : [])]]);
    let serial = 1, choice = null, last = null; const extra = new Map();
    const cards = d => `${d.meta[YGO]?.printingId || '-'}@${d.meta[YGO]?.printingAt?.slice(14, 19) || '-'} ¥${d.meta[YGO]?.refJpy || 0} ${d.meta[YGO]?.note || ''}`;
    const check = d => { const m = d.meta[YGO], value = m?.refJpy; if (m?.printingId && value && owner.get(value) && !owner.get(value).has(m.printingId)) fail(`價格 ${value} 是替 ${[...owner.get(value)]} 填的，掛到 ${m.printingId}`); };
    const row = d => JSON.stringify([d.watchlist[YGO], ...['printingId', 'refJpy', 'cost', 'note', 'wish'].map(key => d.meta[YGO][key] || '')]);
    const claim = d => { const m = d.meta[YGO]; choice = m.printingId; last = row(d); owner.get(m.refJpy)?.add(m.printingId); };
    for (let step = 0; step < 14; step++) {
      const i = rnd(2); let d = devices[i]; const before = row(d), pid = d.meta[YGO].printingId || '';
      const ops = ['sync', 'sync', 'sync', 'note', 'price', 'price', 'wish', 'quantity', 'addCard', 'dropCard', 'reload', 'version'];
      if (d.ver === 'new') ops.push('switch', 'switch', 'confirm', 'backup', 'backup', 'resolve', 'version', 'version');
      const name = ops[rnd(ops.length)]; const kind = `${d.ver === 'new' ? 'new' : 'old'}:${name}`; stats[kind] = (stats[kind] || 0) + 1;
      if (name === 'sync') {
        const was = [{ ...d.meta[YGO], own: d.run('syncState.dirty') }, { ...W.cloud(YGO), own: true }], logged = W.log.length;
        const status = await d.sync(), m = d.meta[YGO]; if (d.ver === 'new' && status !== 'ok') fail(`新前端同步失敗 ${W.log.slice(-4)}`);
        // 沒編號的金額被有編號的印刷換掉時要列出（只送出、沒有拉回來合併的那種是使用者自己改的，不算）
        if (d.ver === 'new' && m.printingId && W.log.slice(logged).some(line => line.startsWith('pull'))) for (const old of was) if (old.own && !old.printingId && old.refJpy && old.refJpy !== m.refJpy && !d.lost().some(([, ref]) => ref === old.refJpy)) fail(`沒編號的 ${old.refJpy} 不見了，沒有列出`); }
      else if (name === 'note') { d.edit(YGO, { note: `n${++serial}` }); }
      else if (name === 'price') { d.edit(YGO, { refJpy: ++serial, refDate: '2026-12-28' }); owner.set(serial, new Set(pid ? [pid] : [])); }
      else if (name === 'wish') { d.box.wall = [{ ...ygoCard, printings: [JP1] }]; d.edit(YGO, { wish: !d.meta[YGO].wish }); d.box.wall = []; }
      else if (name === 'quantity') { d.watchlist[YGO] = 1 + rnd(5); d.edit(YGO, {}); }
      else if (name === 'addCard') { const id = `pk-${++serial}`; d.watchlist[id] = 1; d.meta[id] = { id, game: 'pokemon', v: 1 }; d.edit(id, { note: 'x' }); extra.set(id, true); }
      else if (name === 'dropCard') { const id = Object.keys(d.watchlist).find(key => key.startsWith('pk-')); if (id) { W.clock += 1000; delete d.watchlist[id]; delete d.meta[id]; d.run('persistCollection()'); extra.set(id, false); } }
      else if (name === 'reload') devices[i] = d = d.reload();
      else if (name === 'version') devices[i] = d = d.reload(d.ver === 'new' ? back : 'new');
      else if (name === 'switch') { const p = [JP1, US1, US2][rnd(3)]; if (d.switchTo(p) !== false) claim(d); }
      else if (name === 'confirm') { await d.run('resolveCollection()'); if (d.confirm(rnd(2) ? '59992' : '59993')) claim(d); }
      else if (name === 'backup') {
        const p = [null, US1, US2][rnd(3)]; owner.set(++serial, new Set(p ? [p.id] : []));
        await d.restore(csv(1 + rnd(5), serial, serial, `n${serial}`, p), false);
        if (d.meta[YGO].refJpy === serial && (!p || p.id !== pid)) choice = p?.id || '';
      } else await d.run('resolveCollection()');
      if (!['sync', 'resolve', 'reload', 'version'].includes(name) && row(d) !== before) last = row(d);
      // 日版只有一個印刷：同一台上自動補的編號是唯一答案，不是猜的
      if (name !== 'sync' && !pid && d.meta[YGO].printingId === JP1.id) owner.get(d.meta[YGO].refJpy)?.add(JP1.id);
      trace.push(`${i ? 'b' : 'a'}(${d.ver}) ${name} → ${cards(d)}`);
      if (d.ver === 'new' && name === 'sync') check(d);
    }
    for (const i of [0, 1]) if (devices[i].ver !== 'new') devices[i] = devices[i].reload('new');
    for (let n = 0; n < 3; n++) for (const d of devices) if (await d.sync() !== 'ok') fail(`收尾同步失敗 ${W.log.slice(-4)}`);
    const [x, y] = devices, cloud = W.cloud(YGO), view = row => JSON.stringify(['printingId', 'printingAt', 'region', 'refJpy', 'cost', 'note', 'wish'].map(key => row[key] || ''));
    trace.push(`最後 a ${cards(x)}｜b ${cards(y)}`);
    if (view(x.meta[YGO]) !== view(y.meta[YGO]) || view(x.meta[YGO]) !== view(cloud)) fail(`兩台與雲端不一致\n${view(x.meta[YGO])}\n${view(y.meta[YGO])}\n${view(cloud)}`);
    check(x);
    if (choice !== null && (x.meta[YGO].printingId || '') !== choice) fail(`最後選的印刷是 ${choice || '待確認'}`);
    if (last) { const [quantity, , , , note] = JSON.parse(last); if ((x.meta[YGO].note || '') !== (note || '') || x.watchlist[YGO] !== quantity) fail(`最後一次修改沒有留下 ${last}`); }
    for (const [id, alive] of extra) if (Boolean(x.watchlist[id]) !== alive || Boolean(y.watchlist[id]) !== alive) fail(`${id} 應該${alive ? '在' : '已刪除'}`);
    const op3 = x.meta.phys?.note === 'signed' ? x.meta.phys : x.meta.canon;
    if (op3?.note !== 'signed' || op3.cost !== 500 || (x.watchlist.canon || x.watchlist.phys) !== 3) fail(`舊 ID 的資料不見了 ${JSON.stringify(x.watchlist)}`);
  }
  assert.equal(Object.keys(stats).length, 22, `操作種類都要跑到：${JSON.stringify(stats)}`);
});

test('舊分頁把沒編號的金額拉到這台有編號的卡上：重新載入後換回這台自己的金額，拉下來的列出', async () => {
  for (const chosen of [true, false]) {
    const { W, a, b } = await pair(storageOf([legacy({ refJpy: 1000 }), 1])); await a.run('resolveCollection()');
    if (chosen) assert.equal(a.confirm('59992'), true); else { Object.assign(a.meta[YGO], saved(US1)); a.run('resignSync')(YGO); a.run('persistCollection()'); }
    const oldA = a.reload('old'); W.clock += 1000; b.edit(YGO, { refJpy: 50000, cost: 900 }); await b.sync(); await oldA.sync();
    assert.equal(oldA.meta[YGO].refJpy, 50000, '舊前端會直接換掉金額');
    const again = oldA.reload('new'); assert.equal(await again.sync(), 'ok'); await b.sync();
    for (const row of [again.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost'), { printingId: '59992', refJpy: 1000, cost: undefined }, `選過=${chosen}`);
    assert.deepEqual(again.lost().map(row => row.slice(1)), [[50000, 900], [50000, 900]].slice(0, again.lost().length), `選過=${chosen}`); assert.ok(again.lost().length);
  }
});

test('兩台都確認同一個印刷、舊分頁都拉過沒編號的金額：先更新的那台換回自己的金額後，後更新的那台也不會把它掛回去', async () => {
  const { W, a, b } = await pair(storageOf([legacy({ refJpy: 1000 }), 1])), c = W.device('new'); await c.start(a.run('syncState.code')); await c.sync();
  for (const d of [a, b]) { await d.run('resolveCollection()'); assert.equal(d.confirm('59992'), true); }
  const [oldA, oldB] = [a.reload('old'), b.reload('old')];
  c.edit(YGO, { refJpy: 50000 }); await c.sync(); await oldA.sync(); await oldB.sync(); assert.equal(oldB.meta[YGO].refJpy, 50000);
  const newA = oldA.reload('new'), newB = oldB.reload('new'); for (const d of [newA, newB, newA, c]) assert.equal(await d.sync(), 'ok');
  for (const row of [newA.meta[YGO], newB.meta[YGO], c.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost'), { printingId: '59992', refJpy: 1000, cost: undefined });
  for (const d of [newA, newB]) assert.ok(d.lost().some(([, ref]) => ref === 50000));
});
