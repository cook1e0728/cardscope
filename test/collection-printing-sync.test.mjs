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
// 日版收錄開放時還開著的分頁：2026-12-29 的 main 7acc4202 原文
versions.main = { CS: loadStore(read('test/fixtures/collection-before-jp-wall/collection-store.js.txt')), code: read('test/fixtures/collection-before-jp-wall/ui-enhancements.js.txt') };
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
  // 同一份 storage＝同一個瀏覽器：一個分頁寫入，其他分頁各收到一個 storage 事件，deliver() 才送達（沒送就是凍結的分頁）
  const queues = new Map(), notify = (storage, box, key) => { for (const [other, queue] of queues) if (other !== box && queue.storage === storage) queue.push(key); };
  W.device = (ver, storage = new Map()) => {
    const { CS } = versions[ver], get = key => JSON.parse(storage.get(key) || '{}'), watchlist = get('cardscope-watchlist'), meta = get('cardscope-watchlist-meta');
    const entries = () => CS.itemsFromLegacy([], watchlist, meta).filter(item => item.quantity > 0 || item.wish);
    const box = vm.createContext({
      CS, watchlist, watchlistMeta: meta, wall: [], status: [], e: String, t: (key, vars) => String(key).replace(/\{(\w+)\}/g, (all, name) => vars?.[name] ?? all), $: () => null, console, structuredClone,
      window: { crypto: globalThis.crypto }, crypto: globalThis.crypto, TextEncoder, Uint8Array, btoa, URLSearchParams, AbortController,
      location: { origin: 'https://x.test', pathname: '/', search: '', hash: '' }, history: { replaceState() {} }, navigator: { onLine: true },
      localStorage: { removeItem: key => { storage.delete(key); notify(storage, box, key); } }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { addEventListener() {}, visibilityState: 'visible', querySelector: () => null },
      uiLocal: { get: (key, fallback) => storage.get(key) || fallback, set: (key, value) => { if (W.full?.(key)) return false; storage.set(key, value); notify(storage, box, key); return true; } },
      setTimeout: fn => { if (String(fn).includes('restoreHeld')) box.later = fn; return 1; }, clearTimeout() {}, Date: class extends Date { constructor(...args) { args.length ? super(...args) : super(W.clock); } static now() { return W.clock; } },
      fetch: async (url, { body } = {}) => {
        const [path, query] = String(url).split('?'), [, api, action, id] = path.split('/').map(decodeURIComponent);
        if (api === 'api' && action === 'sync') { const res = await controller.handleSync({ action: id, jpReleases: !box.beforeReleases && query === 'jpwall=1', readBody: async () => JSON.parse(body) }); W.log.push(`${id}:${res.status}`); return { status: res.status, ok: res.status < 300, json: async () => structuredClone(res.body) }; }
        if (action === 'cards') { const card = query?.startsWith('jpwall=1') && W.released?.[id] || W.cards[id]; return { ok: !!card, status: card ? 200 : 404, json: async () => ({ data: structuredClone(card) }) }; }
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
    queues.set(box, Object.assign([], { storage }));
    scripts[ver].runInContext(box);
    const run = code => vm.runInContext(code, box), settle = async () => { for (let i = 0; i < 12; i++) await new Promise(setImmediate); };
    return {
      ver, box, watchlist, meta, run, settle, storage,
      deliver(count = Infinity) { const queue = queues.get(box); for (const key of queue.splice(0, count)) run(`reloadCollectionFromStorage({key:${JSON.stringify(key)}})`); box.later?.(); box.later = null; },
      waiting: () => queues.get(box)?.length || 0, close() { queues.delete(box); },
      async start(code = '') { await run(`startSync(${JSON.stringify(code)})`); await settle(); return run('syncState.code'); },
      async sync() { W.clock += 1000; await run('syncNow()'); while (run('syncUi.busy')) await settle(); await settle(); return run('syncUi.status'); },
      edit(id, fields) { W.clock += 1000; Object.assign(meta[id], fields); run(`touchMeta(${JSON.stringify(id)});persistCollection()`); },
      switchTo(p) { W.clock += 1000; box.picked = { ...ygoCard, __printing: p }; return run(`switchCollectionPrinting('${YGO}',picked)`); },
      confirm(pid) { W.clock += 1000; return run(`confirmCollectionPrinting('${YGO}','${pid}')`); },
      async restore(text, replace) { W.clock += 1000; const parsed = CS.parseImport(text); assert.ok(!parsed.error, parsed.error); box.collectionUi.pending = { parsed, fileName: 'backup', replace, conflictChoices: Object.fromEntries(parsed.items.map(item => [item.id, 'incoming'])) }; await run("typeof confirmCollectionImport==='function'?confirmCollectionImport():commitItems(CS.planImport(collectionEntries(),collectionUi.pending.parsed.items,collectionUi.pending.replace).items)"); await settle(); },
      reload(next) { W.clock += 1000; return W.device(next || ver, storage); },
      kept: () => Object.entries(get('cardscope-lost-prices')).filter(([, row]) => row.kept), lost: () => Object.values(get('cardscope-lost-prices')).map(row => [row.printingId, row.refJpy, row.cost]),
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
// 規則寫在 owner()：使用者選過的印刷，金額跟著它走，沒編號的金額不會掛上去，沒沿用的會列出；兩邊都沒選過時，編號只是系統補的身分，金額照較新的輸入。
test('組合表：有無編號 × 有無選擇時間 × 哪邊較新 × 金額相同或不同，合併結果、金額歸屬與提示都符合規則', () => {
  const { CS } = versions.new, t0 = Date.now() - 3600000, iso = n => new Date(t0 + n * 1000).toISOString();
  const states = ['', '59992', '59993'].flatMap(pid => [0, 1, 2].map(at => ({ pid, at })));
  // 哪一邊的印刷與金額留下；'待確認'＝兩個編號互相矛盾又都沒有選擇時間
  const owner = (win, lose) => {
    if (win.pid === lose.pid) return win;                         // 編號相同或都沒有：較新的
    if (win.at !== lose.at) return win.at > lose.at ? win : lose; // 比較晚選的（明確清掉也是一種選擇）
    if (!win.pid || !lose.pid) return win.at ? (win.pid ? win : lose) : { ...win, pid: win.pid || lose.pid }; // 都沒選過：補上編號，金額是較新的；同一次選擇只是編號被洗掉：有編號那筆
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
    if (out.printingAt && out.printingId) assert.ok([a, b].some(side => side.pid === out.printingId && side.price === out.refJpy), `${label}：選過的印刷，金額要是它自己的`);
    if (!x.at && !y.at && out.printingId) assert.equal(out.refJpy, win.price, `${label}：沒人選過，較新的輸入不可被蓋掉`);
    // 沒編號的金額遇到選過的印刷而沒沿用時，不論它在本機還是雲端、比較新還是比較舊，都要列出
    for (const [mine, far] of [[a, b], [b, a]]) {
      const listed = CS.droppedPrices([mine.entry], [far.entry], merged).map(row => row.refJpy);
      for (const side of [a, b]) if (out.printingId && out.printingAt && !side.pid && side.price !== out.refJpy) assert.ok(listed.includes(side.price), `${label}：${side.price} 要列出`);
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

test('有編號的一台遇到另一台沒編號的金額：使用者選過就留自己的、沒編號的列出；只是系統補的編號就留較新的輸入，不提示', async () => {
  for (const chosen of [true, false]) for (const bNewer of [true, false]) for (const same of [true, false]) {
    const { W, a, b } = await pair(storageOf([legacy({ refJpy: 1000 }), 1])), label = `選過=${chosen} 沒編號較新=${bNewer} 金額相同=${same}`;
    await a.run('resolveCollection()');
    const number = () => { if (chosen) assert.equal(a.confirm('59992'), true); else Object.assign(a.meta[YGO], saved(US1)); a.edit(YGO, { refJpy: 3000, cost: 30, note: 'a' }); };
    if (bNewer) number();
    b.edit(YGO, { refJpy: same ? 3000 : 50000, cost: same ? 30 : 900, note: 'b' });
    if (!bNewer) number();
    await b.sync(); assert.equal(await a.sync(), 'ok', label); assert.equal(await b.sync(), 'ok', label);
    const [refJpy, cost] = !chosen && bNewer && !same ? [50000, 900] : [3000, 30];
    for (const row of [a.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost', 'note'), { printingId: '59992', refJpy, cost, note: bNewer ? 'b' : 'a' }, label);
    assert.deepEqual(a.lost(), same || !chosen ? [] : [[undefined, 50000, 900]], label);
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
    // 還沒確認印刷時手填的也一樣是空的：在同一台帶著它確認成哪個印刷，才算是那個印刷的；沒人選過、只是系統補的編號（沒有 printingAt）是同一張卡的身分，也算。
    const devices = [a, b], owner = new Map([[1, new Set(start.printingId ? [start.printingId] : [])]]);
    let serial = 1, choice = null, last = null; const extra = new Map();
    const cards = d => `${d.meta[YGO]?.printingId || '-'}@${d.meta[YGO]?.printingAt?.slice(14, 19) || '-'} ¥${d.meta[YGO]?.refJpy || 0} ${d.meta[YGO]?.note || ''}`;
    // 只退畫面、不退 store 時，舊畫面送不出 printingAt，雲端分不出編號是使用者選的還是系統補的，金額就跟著較新的那筆：已知限制，所以要退就整包退（old）。這種組只放寬金額歸屬，其他照查。
    let choiceTimeLost = false;
    const check = d => { const m = d.meta[YGO], value = m?.refJpy; if (!choiceTimeLost && m?.printingId && value && owner.get(value) && !owner.get(value).has(m.printingId)) fail(`價格 ${value} 是替 ${[...owner.get(value)]} 填的，掛到 ${m.printingId}`); };
    const row = d => JSON.stringify([d.watchlist[YGO], ...['printingId', 'refJpy', 'cost', 'note', 'wish'].map(key => d.meta[YGO][key] || '')]);
    const fill = d => { const m = d.meta[YGO]; if (m.printingId && !m.printingAt && owner.get(m.refJpy)?.size === 0) owner.get(m.refJpy).add(m.printingId); };
    const claim = d => { const m = d.meta[YGO]; choice = m.printingId; last = row(d); owner.get(m.refJpy)?.add(m.printingId); };
    for (let step = 0; step < 14; step++) {
      const i = rnd(2); let d = devices[i], auto = false; const before = row(d), pid = d.meta[YGO].printingId || '';
      const ops = ['sync', 'sync', 'sync', 'note', 'price', 'price', 'wish', 'quantity', 'addCard', 'dropCard', 'reload', 'version'];
      if (d.ver === 'new') ops.push('switch', 'switch', 'confirm', 'backup', 'backup', 'resolve', 'version', 'version');
      const name = ops[rnd(ops.length)]; const kind = `${d.ver === 'new' ? 'new' : 'old'}:${name}`; stats[kind] = (stats[kind] || 0) + 1;
      if (name === 'sync') {
        const was = [{ ...d.meta[YGO], own: d.run('syncState.dirty') }, { ...W.cloud(YGO), own: true }], logged = W.log.length;
        const status = await d.sync(), m = d.meta[YGO]; if (d.ver === 'new' && status !== 'ok') fail(`新前端同步失敗 ${W.log.slice(-4)}`);
        // 兩邊合併時都沒編號、留較新的一筆，之後才補上日版唯一的編號（選擇時間沒變）：是一般的較新取代，不算被選過的印刷換掉
        // 沒編號的金額被有編號的印刷換掉時要列出（只送出、沒有拉回來合併的那種是使用者自己改的，不算）
        if (d.ver === 'new' && m.printingId && m.printingAt && W.log.slice(logged).some(line => line.startsWith('pull'))) for (const old of was) if (old.own && !old.printingId && !(m.printingId === JP1.id && old.printingAt === m.printingAt) && old.refJpy && old.refJpy !== m.refJpy && !d.lost().some(([, ref]) => ref === old.refJpy)) fail(`沒編號的 ${old.refJpy} 不見了，沒有列出`); }
      else if (name === 'note') { d.edit(YGO, { note: `n${++serial}` }); }
      else if (name === 'price') { d.edit(YGO, { refJpy: ++serial, refDate: '2026-12-28' }); owner.set(serial, new Set(pid ? [pid] : d.meta[YGO].region === 'JP' ? [JP1.id] : [])); } // 日版只有一個印刷，填在日版卡上就是它的
      else if (name === 'wish') { d.box.wall = [{ ...ygoCard, printings: [JP1] }]; d.edit(YGO, { wish: !d.meta[YGO].wish }); d.box.wall = []; }
      else if (name === 'quantity') { d.watchlist[YGO] = 1 + rnd(5); d.edit(YGO, {}); }
      else if (name === 'addCard') { const id = `pk-${++serial}`; d.watchlist[id] = 1; d.meta[id] = { id, game: 'pokemon', v: 1 }; d.edit(id, { note: 'x' }); extra.set(id, true); }
      else if (name === 'dropCard') { const id = Object.keys(d.watchlist).find(key => key.startsWith('pk-')); if (id) { W.clock += 1000; delete d.watchlist[id]; delete d.meta[id]; d.run('persistCollection()'); extra.set(id, false); } }
      else if (name === 'reload') devices[i] = d = d.reload();
      else if (name === 'version') { devices[i] = d = d.reload(d.ver === 'new' ? back : 'new'); choiceTimeLost ||= d.ver === 'rollback'; }
      else if (name === 'switch') { const p = [JP1, US1, US2][rnd(3)]; if (d.switchTo(p) !== false) claim(d); }
      else if (name === 'confirm') { await d.run('resolveCollection()'); if (d.confirm(rnd(2) ? '59992' : '59993')) claim(d); else auto = true; } // 不需要確認：只有系統補編號，不算使用者輸入
      else if (name === 'backup') {
        const p = [null, US1, US2][rnd(3)]; owner.set(++serial, new Set(p ? [p.id] : []));
        await d.restore(csv(1 + rnd(5), serial, serial, `n${serial}`, p), false);
        if (d.meta[YGO].refJpy === serial && (!p || p.id !== pid)) choice = p?.id || '';
      } else await d.run('resolveCollection()');
      if (!auto && !['sync', 'resolve', 'reload', 'version'].includes(name) && row(d) !== before) last = row(d);
      // 已知限制：舊分頁先拉到別台的金額，又在舊分頁改別的欄位，這筆就變成較新的修改，從資料分不出金額是拉來的還是這台填的
      if (d.ver !== 'new' && ['note', 'wish', 'quantity'].includes(name) && d.meta[YGO].printingId) owner.get(d.meta[YGO].refJpy)?.add(d.meta[YGO].printingId);
      fill(d);
      trace.push(`${i ? 'b' : 'a'}(${d.ver}) ${name} → ${cards(d)}`);
      if (d.ver === 'new' && name === 'sync') check(d);
    }
    for (const i of [0, 1]) if (devices[i].ver !== 'new') devices[i] = devices[i].reload('new');
    for (let n = 0; n < 3; n++) for (const d of devices) { if (await d.sync() !== 'ok') fail(`收尾同步失敗 ${W.log.slice(-4)}`); fill(d); }
    const [x, y] = devices, cloud = W.cloud(YGO), view = row => JSON.stringify(['printingId', 'printingAt', 'region', 'refJpy', 'cost', 'note', 'wish'].map(key => row[key] || ''));
    trace.push(`最後 a ${cards(x)}｜b ${cards(y)}`);
    if (view(x.meta[YGO]) !== view(y.meta[YGO]) || view(x.meta[YGO]) !== view(cloud)) fail(`兩台與雲端不一致\n${view(x.meta[YGO])}\n${view(y.meta[YGO])}\n${view(cloud)}`);
    check(x);
    // 改用沒編號的備份後是待確認；但較新的一筆是日版、日版只有一個印刷時，自動補上唯一的編號不算猜（金額歸屬上面照查）
    const only = choice === '' && x.meta[YGO].printingId === JP1.id && x.meta[YGO].region === 'JP';
    if (choice !== null && !only && (x.meta[YGO].printingId || '') !== choice) fail(`最後選的印刷是 ${choice || '待確認'}`);
    if (last) { const [quantity, , , , note] = JSON.parse(last); if ((x.meta[YGO].note || '') !== (note || '') || x.watchlist[YGO] !== quantity) fail(`最後一次修改沒有留下 ${last}`); }
    for (const [id, alive] of extra) if (Boolean(x.watchlist[id]) !== alive || Boolean(y.watchlist[id]) !== alive) fail(`${id} 應該${alive ? '在' : '已刪除'}`);
    const op3 = x.meta.phys?.note === 'signed' ? x.meta.phys : x.meta.canon;
    if (op3?.note !== 'signed' || op3.cost !== 500 || (x.watchlist.canon || x.watchlist.phys) !== 3) fail(`舊 ID 的資料不見了 ${JSON.stringify(x.watchlist)}`);
  }
  assert.equal(Object.keys(stats).length, 22, `操作種類都要跑到：${JSON.stringify(stats)}`);
});

test('舊分頁把沒編號的金額拉到這台有編號的卡上：重新載入後，選過的印刷換回自己的金額並列出，只是系統補的編號就留較新的輸入', async () => {
  for (const chosen of [true, false]) {
    const { W, a, b } = await pair(storageOf([legacy({ refJpy: 1000 }), 1])); await a.run('resolveCollection()');
    if (chosen) assert.equal(a.confirm('59992'), true); else { Object.assign(a.meta[YGO], saved(US1)); a.run('resignSync')(YGO); a.run('persistCollection()'); }
    const oldA = a.reload('old'); W.clock += 1000; b.edit(YGO, { refJpy: 50000, cost: 900 }); await b.sync(); await oldA.sync();
    assert.equal(oldA.meta[YGO].refJpy, 50000, '舊前端會直接換掉金額');
    const again = oldA.reload('new'); assert.equal(await again.sync(), 'ok'); await b.sync();
    for (const row of [again.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost'), chosen ? { printingId: '59992', refJpy: 1000, cost: undefined } : { printingId: '59992', refJpy: 50000, cost: 900 }, `選過=${chosen}`);
    assert.deepEqual(again.lost().map(([, ...money]) => money), chosen ? [[50000, 900]] : [], `選過=${chosen}`);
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

test('上線當天：電腦昨天填的 5000／900 已在雲端，手機留著自動編號和舊金額或空白；先開哪一台，兩台和雲端都是 5000／900', async () => {
  for (const phoneFirst of [true, false]) for (const stale of [{}, { refJpy: 500, cost: 50 }]) for (const pcNumber of [true, false]) {
    const W = world(), label = `先開${phoneFirst ? '手機' : '電腦'} 手機舊金額=${stale.refJpy || '空白'} 電腦有編號=${pcNumber}`;
    let phone = W.device('old', storageOf([saved(US1, stale), 1])), pc = W.device('old'); await pc.start(await phone.start()); await pc.sync();
    if (pcNumber) Object.assign(pc.meta[YGO], { printingId: US1.id });
    pc.edit(YGO, { refJpy: 5000, cost: 900 }); await pc.sync(); assert.deepEqual(pick(W.cloud(YGO), 'printingId', 'refJpy', 'cost'), { printingId: undefined, refJpy: 5000, cost: 900 }, `${label}：線上版的雲端沒有編號`);
    phone = phone.reload('new'); pc = pc.reload('new');
    for (const d of phoneFirst ? [phone, pc, phone] : [pc, phone, pc]) assert.equal(await d.sync(), 'ok', label);
    for (const row of [phone.meta[YGO], pc.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'printingAt', 'refJpy', 'cost'), { printingId: US1.id, printingAt: undefined, refJpy: 5000, cost: 900 }, label);
    for (const d of [phone, pc]) assert.deepEqual(d.lost(), [], `${label}：正常的較新取代不用提示`);
  }
});

test('剛加入雲端的裝置有自動編號和金額：雲端沒填就補上，雲端填過就照雲端，這台沒用到的金額列出', async () => {
  for (const cloudPrice of [{}, { refJpy: 5000, cost: 900 }]) {
    const { W, a } = await pair(storageOf([legacy(cloudPrice), 1])), c = W.device('new', storageOf([saved(US1, { refJpy: 1000, cost: 100 }), 1]));
    await c.start(a.run('syncState.code')); assert.equal(await c.sync(), 'ok'); await a.sync();
    const [refJpy, cost] = cloudPrice.refJpy ? [5000, 900] : [1000, 100];
    for (const row of [a.meta[YGO], c.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost'), { printingId: US1.id, refJpy, cost });
    assert.deepEqual(c.lost().map(([, ...money]) => money), cloudPrice.refJpy ? [[1000, 100]] : []);
  }
});

test('兩台的自動編號不同、雲端已是待確認：另一台還沒同步就填的金額要留著，不會變回舊金額', async () => {
  for (const pulled of [true, false]) {
    const W = world(), label = `先拉到待確認=${pulled}`;
    let phone = W.device('old', storageOf([saved(US1, { refJpy: 500, cost: 50 }), 1])), pc = W.device('old', storageOf([saved(US2), 1])); await pc.start(await phone.start()); await pc.sync();
    phone = phone.reload('new'); assert.equal(await phone.sync(), 'ok'); pc = pc.reload('new'); assert.equal(await pc.sync(), 'ok');
    assert.deepEqual(pick(W.cloud(YGO), 'printingId', 'printingAt', 'refJpy'), { printingId: undefined, printingAt: new Date(1).toISOString(), refJpy: 500 }, `${label}：雲端是待確認`);
    if (pulled) await phone.sync();
    phone.edit(YGO, { refJpy: 5000, cost: 900 });
    for (const d of [phone, pc, phone, pc]) assert.equal(await d.sync(), 'ok', label);
    for (const row of [phone.meta[YGO], pc.meta[YGO], W.cloud(YGO)]) assert.deepEqual(pick(row, 'printingId', 'refJpy', 'cost'), { printingId: undefined, refJpy: 5000, cost: 900 }, label);
    for (const d of [phone, pc]) { assert.deepEqual(d.lost(), [], label); assert.deepEqual(d.value(), [0, 0, 0], `${label}：待確認不計入總值`); }
  }
});

// 從線上版升級：兩到三台都先跑線上版（271ae2f2，收藏程式和 #322 相同），用它自己的 touchMeta／同步產生資料：本機有編號、雲端沒有。
// 上線後各台在不同時間重新載入，中間任意離線修改、自動補編號、確認或換印刷。最後一次使用者輸入要留著；只有遇到使用者選過的印刷才可以改成列出，而且一定要列出。
test('從線上版升級（固定種子）：先後順序任意，最後填的資料不消失、不串價，最後一致', async () => {
  const rounds = Number(process.env.FUZZ_ROUNDS) || 150, from = Number(process.env.FUZZ_SEED) || 1, stats = {};
  const make = (id, ...rows) => ({ id, canonicalId: id, game: 'yugioh', nameEn: id, physicalCardIds: [id], printings: rows.map(([pid, region, seriesId, rarity, localCardNumber]) => ({ id: pid, cardId: id, region, seriesId, rarity, localCardNumber })) });
  const kinds = [
    make('yugioh-one', ['71', 'US', 'us-series', 'Ultra Rare', 'US-001'], ['72', 'JP', 'jp-series', 'Ultra Rare', 'JP-001']), // 地區、系列就能唯一對上
    make('yugioh-rarity', ['81', 'US', 'us-series', 'Ultra Rare', 'US-001'], ['82', 'US', 'us-series', 'Secret Rare', 'US-001']), // 只有記得稀有度的那台對得上
    make('yugioh-many', ['91', 'US', 'us-series', 'Ultra Rare', 'US-001'], ['92', 'US', 'us-series', 'Ultra Rare', 'US-002']) // 沒有編號就對不上
  ];
  for (let seed = from; seed < from + rounds; seed++) {
    let state = seed * 2654435761 >>> 0;
    const rnd = n => { state = Math.imul(state ^ state >>> 15, 2246822519) + 0x9e3779b9 >>> 0; return ((state ^ state >>> 13) >>> 0) % n; };
    const card = kinds[rnd(3)], id = card.id, trace = [id], fail = why => assert.fail(`升級 seed ${seed}：${why}\n${trace.join('\n')}`), W = world({ [id]: card });
    const show = d => { const m = d.meta[id] || {}; return `${m.printingId || '-'}${m.printingAt ? '@' + m.printingAt.slice(14, 19) : ''} ¥${m.refJpy || 0}/${m.cost || 0} ${m.note || ''} ×${d.watchlist[id] || 0}`; };
    const collect = d => { // 線上版第一次收藏；一半是 #309 之前收藏的，還沒有編號
      const p = card.printings[rnd(4) ? 0 : 1]; d.box.renderedCards.set(id, { ...card, printings: [p, ...card.printings.filter(q => q !== p)] });
      W.clock += 1000; d.watchlist[id] = 1; d.run(`touchMeta(${JSON.stringify(id)},true)`); d.box.renderedCards.clear(); if (rnd(2)) delete d.meta[id].printingId; d.run('persistCollection()');
    };
    const devices = [W.device('old')]; collect(devices[0]); const code = await devices[0].start();
    const owner = new Map([[0, new Set()]]), typed = d => owner.set(d.meta[id].refJpy, new Set(d.meta[id].printingId ? [d.meta[id].printingId] : []));
    // 系統補的編號只是同一張卡的身分，沒編號的金額就算這個印刷的。線上版同步會洗掉編號，把金額接到這台自己記得的稀有度上（兩台本來就記得不同稀有度時，線上版已經是這樣，之後從資料分不出來）
    const bare = new Map(), claim = d => {
      const m = d.meta[id], key = `${devices.indexOf(d)}:${m.refJpy}`;
      if (!m.printingId) { if (d.ver === 'old') bare.set(key, true); } else if (!m.printingAt && (owner.get(m.refJpy)?.size === 0 || bare.has(key))) owner.get(m.refJpy)?.add(m.printingId);
    };
    let serial = 0, last = null, choice = null;
    for (let i = 1 + rnd(2); i > 0; i--) { const d = W.device('old'); if (!rnd(3)) collect(d); await d.start(code); await d.sync(); devices.push(d); }
    trace.push(`開始 ${devices.map(show).join('｜')}`);
    const release = 2 + rnd(6), values = d => ({ quantity: d.watchlist[id], refJpy: d.meta[id].refJpy || 0, cost: d.meta[id].cost || 0, note: d.meta[id].note || '' });
    for (let step = 0; step < 16; step++) {
      const i = rnd(devices.length); let d = devices[i];
      const ops = ['price', 'price', 'note', 'quantity', 'sync', 'sync', 'sync', 'resolve'];
      if (step >= release) ops.push(...(d.ver === 'old' ? ['upgrade', 'upgrade', 'upgrade'] : ['reload', 'confirm', 'switch']));
      const name = ops[rnd(ops.length)]; stats[`${d.ver}:${name}`] = (stats[`${d.ver}:${name}`] || 0) + 1;
      if (name === 'price') { d.edit(id, { refJpy: ++serial, refDate: '2026-12-29', cost: serial }); typed(d); }
      else if (name === 'note') d.edit(id, { note: `n${++serial}` });
      else if (name === 'quantity') { d.watchlist[id] = 1 + (d.watchlist[id] + rnd(4)) % 5; d.edit(id, {}); }
      else if (name === 'sync') {
        const was = d.meta[id].refJpy, status = await d.sync(), m = d.meta[id]; if (d.ver === 'new' && status !== 'ok') fail(`新前端同步失敗 ${W.log.slice(-4)}`);
        // 線上版的雲端沒有編號，會把別台的金額接到這台本來的編號上：畫面早就這樣顯示，升級後也分不出來
        if (d.ver === 'old' && m.printingId && m.refJpy && m.refJpy !== was) owner.get(m.refJpy).add(m.printingId);
      }
      else if (name === 'resolve') await d.run('resolveCollection()');
      else if (name === 'upgrade' || name === 'reload') { devices[i] = d = d.reload('new'); if (rnd(2)) await d.run('resolveCollection()'); }
      else {
        const p = card.printings[rnd(card.printings.length)]; W.clock += 1000; d.box.picked = { ...card, __printing: p };
        if (name === 'confirm') { await d.run('resolveCollection()'); if (!d.meta[id].printingUnconfirmed || !d.run(`confirmCollectionPrinting('${id}','${p.id}')`)) { claim(d); trace.push(`${i} confirm 不需要`); continue; } }
        else if (d.run(`switchCollectionPrinting('${id}',picked)`) === false) continue;
        choice = p.id; if (d.meta[id].refJpy) typed(d); // 使用者帶著這個金額選了印刷
      }
      if (!['sync', 'resolve', 'upgrade', 'reload'].includes(name)) last = values(d);
      claim(d);
      trace.push(`${i}(${d.ver}) ${name} → ${show(d)}`);
    }
    for (const i of devices.keys()) if (devices[i].ver === 'old') devices[i] = devices[i].reload('new');
    for (let n = 0; n < 3; n++) for (const d of devices) { await d.run('resolveCollection()'); claim(d); if (await d.sync() !== 'ok') fail(`收尾同步失敗 ${W.log.slice(-4)}`); claim(d); trace.push(`收尾 ${devices.indexOf(d)} → ${show(d)}`); }
    trace.push(`最後 ${devices.map(show).join('｜')}｜雲端 ${JSON.stringify(W.cloud(id))}｜列出 ${JSON.stringify(devices.map(d => d.lost()))}`);
    const end = devices[0].meta[id], got = values(devices[0]), cloud = W.cloud(id);
    for (const row of [...devices.map(d => ({ ...d.meta[id], quantity: d.watchlist[id] })), cloud]) for (const key of ['printingId', 'printingAt', 'refJpy', 'cost', 'note', 'quantity']) if ((row[key] || 0) !== ((key === 'quantity' ? got.quantity : end[key]) || 0) && !(key === 'printingId' && row === cloud)) fail(`${key} 不一致`);
    if (choice && end.printingId !== choice) fail(`使用者最後選的印刷是 ${choice}`);
    if (end.printingId && got.refJpy && !owner.get(got.refJpy).has(end.printingId)) fail(`金額 ${got.refJpy} 是替 ${[...owner.get(got.refJpy)].join('、') || '沒確認的印刷'} 填的，掛到 ${end.printingId}`);
    if (!last) continue;
    if (got.note !== last.note || got.quantity !== last.quantity) fail(`最後的張數或備註不見了 ${JSON.stringify(last)}`);
    if (got.refJpy === last.refJpy && got.cost === last.cost) continue;
    if (!(Date.parse(end.printingAt) > 1)) fail(`最後填的 ${last.refJpy}/${last.cost} 被蓋掉，沒有人選過印刷`); // 1 毫秒＝兩台自動編號矛盾的待確認記號，不是使用者選的
    if (last.refJpy && !devices.some(d => d.lost().some(([, ref, cost]) => ref === last.refJpy && cost === last.cost))) fail(`最後填的 ${last.refJpy}/${last.cost} 沒有沿用，也沒有列出`);
  }
  if (rounds >= 150) assert.equal(Object.keys(stats).length, 14, `操作種類都要跑到：${JSON.stringify(stats)}`);
});

test('雲端有日版收錄（jp-）的收藏：還沒重新載入的舊分頁先暫停，不拿來開成別張；本機修改留著，重新載入後才合併', async () => {
  const JP2 = printing('jp-4001.100.3.ALIN-JP001.SE.SPECIAL_RED_Ver.', 'JP', 'yugioh-jp-100', 'ALIN-JP001');
  const { W, a, b } = await pair(storageOf([saved(US1, { refJpy: 5000, cost: 900 }), 1]), { [YGO]: { ...ygoCard, jpWall: 'ready', printings: [...ygoCard.printings, JP2] } });
  b.box.beforeReleases = true; // 開關打開前就開著的分頁：送出的請求沒有標記
  assert.equal(await b.sync(), 'ok', '還沒有人存日版收錄時，舊分頁照常同步');
  assert.equal(a.switchTo(JP2), true); a.edit(YGO, { refJpy: 7777, cost: 444 }); assert.equal(await a.sync(), 'ok');
  b.edit(YGO, { note: '舊分頁的備註' });
  assert.equal(await b.sync(), 'error'); assert.match(b.run('syncStatusText()'), /請重新載入頁面/);
  assert.deepEqual(pick(b.meta[YGO], 'printingId', 'refJpy', 'cost', 'note'), { printingId: US1.id, refJpy: 5000, cost: 900, note: '舊分頁的備註' });
  assert.equal(b.run('syncState.dirty'), true); assert.equal(W.cloud(YGO).printingId, JP2.id, '雲端沒被蓋掉');
  const again = b.reload('new'); assert.equal(await again.sync(), 'ok');
  assert.deepEqual(pick(again.meta[YGO], 'printingId', 'refJpy', 'cost'), { printingId: JP2.id, refJpy: 7777, cost: 444 });
  assert.equal(await a.sync(), 'ok'); assert.equal(W.cloud(YGO).printingId, JP2.id);
});

// ── 日版收錄：新舊分頁混用（同一個瀏覽器、別台裝置、備份、退回）。組合表見 docs/JP_WALL_ROLLOUT.md，每格寫的測試名稱就是這裡的名稱 ──
const SPECIAL = { ...printing('jp-4001.100.3.ALIN-JP001.SE.SPECIAL_RED_Ver.', 'JP', 'yugioh-jp-100', 'ALIN-JP001'), rarity: 'SE', metadata: { release: { pack: 'P', version: 'SPECIAL RED Ver.' } } };
const releasedCard = { ...ygoCard, jpWall: 'ready', printings: [SPECIAL, { ...JP1, metadata: { release: { pack: 'P', was: { seriesId: 'jp-series', rarity: 'Ultra Rare' } } } }, US1, US2] };
const MONEY = { refJpy: 7777, cost: 444 }, money = row => pick(row, 'printingId', 'refJpy', 'cost'), B_ROW = { printingId: SPECIAL.id, ...MONEY };
const OLD_TABS = ['main', 'old'];
// 舊分頁先開著，新分頁再打開；W.released 有東西代表伺服器已開啟
function browserWith(oldVer, storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1]), W = world()) {
  const old = W.device(oldVer, storage); W.released = { [YGO]: releasedCard };
  const tab = W.device('new', storage);
  const own = () => { assert.equal(tab.switchTo(SPECIAL), true); tab.edit(YGO, MONEY); };
  return { W, old, tab, storage, own };
}

test('同瀏覽器舊分頁：看得到有這張卡，但看不到特別版的金額；在舊分頁填的價不會寫進特別版，新分頁列出沒沿用的金額', () => {
  for (const ver of OLD_TABS) {
    const { old, tab, own } = browserWith(ver); own(); old.deliver();
    assert.deepEqual(money(old.meta[YGO]), { printingId: SPECIAL.id, refJpy: undefined, cost: undefined }, `${ver}：舊分頁不顯示金額`);
    assert.equal(old.watchlist[YGO], 1);
    old.edit(YGO, { refJpy: 3333, cost: 55, note: '舊分頁的備註' }); tab.deliver();
    for (const [step, now] of [['新分頁', tab], ['重新載入', tab.reload('new')], ['舊分頁自己重新載入', old.reload('new')]]) {
      assert.deepEqual(money(now.meta[YGO]), B_ROW, `${ver} ${step}`);
      assert.equal(now.meta[YGO].note, '舊分頁的備註', `${ver} ${step}：不是版本與金額的修改照收`);
      assert.deepEqual(now.lost(), [[SPECIAL.id, 3333, 55]], `${ver} ${step}：舊分頁填的金額列給玩家看`);
    }
  }
});

test('同瀏覽器舊分頁：在舊分頁改選別的印刷、移除、整包取代、或凍結後才存檔，特別版和金額都還在', async () => {
  for (const ver of OLD_TABS) for (const how of ['pick', 'remove', 'replace', 'frozen']) {
    const { old, tab, own, W } = browserWith(ver), label = `${ver} ${how}`; own();
    if (how !== 'frozen') old.deliver();
    if (how === 'pick') { Object.assign(old.meta[YGO], { printingId: US2.id, region: 'US', seriesId: 'us-series', printingAt: new Date(W.clock + 5000).toISOString(), refJpy: 3333 }); old.run('persistCollection()'); }
    if (how === 'remove') old.run(`delete watchlist['${YGO}'];touchMeta('${YGO}');persistCollection()`);
    if (how === 'replace') await old.restore(csv(1, 3333, 9, '備份', US2), true);
    if (how === 'frozen') old.edit(YGO, { note: '沒收到通知' });
    tab.deliver();
    for (const now of [tab, tab.reload('new')]) { assert.deepEqual(money(now.meta[YGO]), B_ROW, label); assert.ok(now.watchlist[YGO] >= 1, label); }
    if (how === 'pick' || how === 'replace') assert.ok(tab.lost().some(row => row[1] === 3333), `${label}：舊分頁選的版本與金額列出來`);
  }
});

test('同瀏覽器舊分頁：第一次開啟同步、已在同步，碰到特別版都先暫停（422）；雲端沒有寫進錯價，舊分頁的修改留著', async () => {
  for (const ver of OLD_TABS) for (const synced of [false, true]) {
    const { old, tab, own, W } = browserWith(ver), label = `${ver} 已同步=${synced}`;
    if (synced) { await old.start(); assert.equal(await old.sync(), 'ok', `${label}：還沒有特別版時照常同步`); }
    own(); old.deliver(); old.edit(YGO, { refJpy: 3333, note: '舊分頁的備註' });
    if (synced) { const status = await old.sync(); if (ver === 'main') assert.notEqual(status, 'ok', label); } else await old.run("startSync('')");
    // 更舊的前端（#335 之前）送出時不帶編號，寫上去的只是「版本未確認」的一筆；現行舊前端帶得出編號，一定要擋
    if (ver === 'main') { assert.ok(W.log.includes('push:422'), `${label} ${W.log}`); if (!synced) assert.equal(old.run('syncState'), null, `${label}：沒有開啟`); }
    assert.ok([undefined, US1.id].includes(W.cloud(YGO)?.printingId), `${label}：雲端沒有舊分頁寫的特別版`);
    assert.equal(old.meta[YGO].note, '舊分頁的備註'); if (synced && ver === 'main') assert.equal(old.run('syncState.dirty'), true);
    // 重新載入成新版：接著同步，特別版和正確金額上雲端
    old.close(); tab.close(); const now = old.reload('new'); if (now.run('syncState')) { assert.equal(await now.sync(), 'ok'); assert.deepEqual(money(W.cloud(YGO)), B_ROW, label); }
    assert.deepEqual(money(now.meta[YGO]), B_ROW, label); assert.equal(now.meta[YGO].note, '舊分頁的備註', label);
  }
});

test('別台裝置的舊分頁：雲端有特別版時，拉、寫、刪都先暫停；重新載入後備註併進來，特別版的金額不變', async () => {
  for (const ver of OLD_TABS) for (const how of ['note', 'price', 'remove']) {
    const W = world(), a = W.device('new', storageOf([legacy({ refJpy: 100, cost: 1 }), 1])), b = W.device(ver);
    await b.start(await a.start()); assert.equal(await b.sync(), 'ok');
    W.released = { [YGO]: releasedCard }; a.switchTo(SPECIAL); a.edit(YGO, MONEY); assert.equal(await a.sync(), 'ok');
    const before = JSON.stringify(W.cloud(YGO)), label = `${ver} ${how}`;
    if (how === 'remove') b.run(`delete watchlist['${YGO}'];touchMeta('${YGO}');persistCollection()`); else b.edit(YGO, how === 'note' ? { note: '別台的備註' } : { refJpy: 3333 });
    assert.notEqual(await b.sync(), 'ok', label); assert.equal(JSON.stringify(W.cloud(YGO)), before, `${label}：雲端一個字都沒變`);
    if (how === 'note') assert.equal(b.meta[YGO].note, '別台的備註'); if (how === 'price') assert.equal(b.meta[YGO].refJpy, 3333);
    const again = b.reload('new'); assert.equal(await again.sync(), 'ok', label); await a.sync();
    if (how === 'remove') { assert.equal(W.cloud(YGO).deleted, true, `${label}：玩家在別台按的移除，重新載入後照常生效`); continue; }
    for (const row of [again.meta[YGO], a.meta[YGO], W.cloud(YGO)]) assert.deepEqual(money(row), B_ROW, label);
    if (how === 'note') assert.equal(W.cloud(YGO).note, '別台的備註');
  }
});

test('伺服器守門：沒帶標記的寫入，內容或雲端有特別版就 422；一般卡、一般刪除、別的遊戲剛好叫 jp-5 的編號照常；帶標記的不擋', async () => {
  const at = n => new Date(Date.UTC(2026, 11, 29, 0, 0, n)).toISOString(), code = 'A'.repeat(28);
  const row = (id, extra = {}) => ({ id, quantity: 1, game: 'yugioh', updatedAt: at(1), ...extra }), special = row(YGO, { ...B_ROW, region: 'JP', printingAt: at(1) });
  const poke = row('pokemon-1', { game: 'pokemon', printingId: 'jp-5' }), other = row('yugioh-other', { printingId: US1.id }), gone = { id: YGO, deleted: true, updatedAt: at(2) };
  const cases = [ // 雲端原有, 舊分頁送出, 預期
    [null, [other], 200], [null, [poke], 200], [null, [{ ...poke, printingId: SPECIAL.id }], 200], [null, [{ ...other, printingId: 'jp-5' }], 200], [null, [special], 422], [null, [other, special], 422], [null, [gone], 200],
    [[other], [{ ...other, note: 'x', updatedAt: at(3) }], 200], [[other], [{ id: other.id, deleted: true, updatedAt: at(3) }], 200], [[poke], [{ ...poke, note: 'x', updatedAt: at(3) }], 200],
    [[other], [other, special], 422], [[special], [gone], 422], [[special], [{ ...special, refJpy: 3333, updatedAt: at(3) }], 422], [[special], [row(YGO, { printingId: US1.id, printingAt: at(3), updatedAt: at(3) })], 422],
    [[special, other], [{ ...other, note: 'x', updatedAt: at(3) }], 422], [[gone], [other], 200]
  ];
  for (const [cloud, items, expected] of cases) for (const jpReleases of [false, true]) {
    let stored = cloud && { items: cloud, revision: 1 }, writes = 0;
    const { handleSync } = createAuthSyncController({
      getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'test' }), now: () => Date.parse(at(9)),
      supabaseFetch: async (path, { method = 'GET', body } = {}) => { if (method === 'GET') return stored ? [structuredClone(stored)] : []; writes++; stored = { ...stored, ...JSON.parse(body) }; return method === 'PATCH' ? [{ revision: stored.revision }] : []; }
    });
    const label = JSON.stringify([cloud?.map(x => x.printingId || x.deleted), items.map(x => x.printingId || x.deleted), jpReleases]);
    const pushed = await handleSync({ action: 'push', jpReleases, readBody: async () => ({ code, items, revision: cloud ? 1 : 0 }) });
    if (!jpReleases) { assert.equal(pushed.status, expected, label); if (expected === 422) { assert.equal(writes, 0, label); assert.equal(pushed.body.code, 'SYNC_PRINTING_CONFLICT'); } }
    else if (!(cloud && items.length < cloud.length)) assert.equal(pushed.status, 200, label);
    if (cloud) { const pulled = await handleSync({ action: 'pull', jpReleases, readBody: async () => ({ code }) }), live = (stored.items || []).some(x => x.printingId === SPECIAL.id); assert.equal(pulled.status, !jpReleases && live ? 422 : 200, label); }
  }
});

test('含特別版的新備份：舊前端整份拒收、收藏不動；新版讀得回；沒有特別版的備份維持舊格式', () => {
  const now = versions.new.CS, item = { id: YGO, quantity: 1, game: 'yugioh', region: 'JP', seriesId: 'yugioh-jp-100', ...B_ROW }, plainItem = { id: 'pokemon-1', quantity: 2, game: 'pokemon' };
  const header = /const header=\[(items\.some\(CS\.isJpRelease\)\?'([^']+)':'([^']+)')/.exec(ui); assert.ok(header, 'CSV 匯出依有沒有特別版換欄名');
  const csvOf = name => `"${name}","數量","遊戲","印刷編號","購入成本","我的參考價（日圓）"\r\n"${YGO}","1","yugioh","${SPECIAL.id}","444","7777"\r\n"pokemon-1","2","pokemon","","",""`;
  const files = { JSON: JSON.stringify(now.exportBackup([item, plainItem])), CSV: csvOf(header[2]) };
  for (const [kind, text] of Object.entries(files)) {
    for (const ver of OLD_TABS) assert.ok(versions[ver].CS.parseImport(text).error, `${ver} ${kind} 要整份拒收`);
    const back = now.parseImport(text); assert.equal(back.items.length, 2, kind); assert.deepEqual(money(back.items[0]), B_ROW, kind); assert.equal(back.lost, undefined);
  }
  assert.equal(now.exportBackup([plainItem]).version, 2); assert.equal(header[3], '卡片 ID');
  assert.equal(versions.main.CS.parseImport(JSON.stringify(now.exportBackup([plainItem]))).items.length, 1, '一般備份舊前端照常讀');
});

test('舊分頁匯出的備份（舊格式卻有特別版）：版本照收，在舊分頁填的金額不掛上去，另外列出', async () => {
  const { old, tab, own } = browserWith('main'); own(); old.deliver(); old.edit(YGO, { refJpy: 3333 });
  const file = JSON.stringify(versions.main.CS.exportBackup(old.run('collectionEntries()')));
  for (const text of [file, csv(1, 3333, 55, '', SPECIAL)]) {
    const other = world(), fresh = other.device('new'); await fresh.restore(text, false);
    assert.deepEqual(money(fresh.meta[YGO]), { printingId: SPECIAL.id, refJpy: undefined, cost: undefined }); assert.equal(fresh.lost()[0][1], 3333);
    const stale = other.device('main'); await stale.restore(text, false); const reopened = stale.reload('new');
    assert.equal(reopened.meta[YGO].refJpy, undefined, '舊分頁匯入的也一樣，重新載入後不沿用'); assert.equal(reopened.lost()[0][1], 3333);
  }
  tab.deliver(); await tab.restore(file, false); assert.deepEqual(money(tab.meta[YGO]), B_ROW, '匯回原本的瀏覽器也不蓋掉正確金額');
});

test('存到一半空間滿了：三個鍵不管停在哪一個，重新載入後特別版的金額都在', () => {
  for (const stop of ['cardscope-jp-releases', 'cardscope-watchlist', 'cardscope-watchlist-meta']) {
    const W = world(), storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1]), tab = W.device('new', storage); W.released = { [YGO]: releasedCard };
    tab.switchTo(SPECIAL); tab.edit(YGO, MONEY); W.full = key => key === stop; tab.edit(YGO, { note: '存不進去' }); W.full = null;
    assert.deepEqual(money(tab.reload('new').meta[YGO]), B_ROW, stop);
    W.full = key => key === stop; tab.switchTo(US1); W.full = null; const now = tab.reload('new').meta[YGO];
    assert.ok(now.printingId === SPECIAL.id ? now.refJpy === 7777 : now.printingId === US1.id && !now.refJpy, `${stop}：不是原本那一版加原金額，就是新版本加空白`);
  }
});

test('兩個新分頁：改版本、改價、移除都跟得上，不會誤列成衝突；換回一般印刷後獨立那一份跟著換', () => {
  const { tab, own, W, storage } = browserWith('main'), second = W.device('new', storage); own(); second.deliver();
  assert.deepEqual(money(second.meta[YGO]), B_ROW); assert.deepEqual(second.lost(), []);
  second.edit(YGO, { refJpy: 8888 }); tab.deliver(); assert.equal(tab.meta[YGO].refJpy, 8888);
  tab.switchTo(US1); tab.edit(YGO, { refJpy: 500 }); second.deliver(); assert.deepEqual(money(second.meta[YGO]), { printingId: US1.id, refJpy: 500, cost: undefined });
  assert.equal(JSON.parse(storage.get('cardscope-jp-releases'))[YGO].meta.printingId, US1.id, '獨立那一份改記現在這一版，舊分頁再寫回特別版時認得出是舊的'); assert.deepEqual(second.lost(), []);
  second.switchTo(SPECIAL); second.edit(YGO, MONEY); tab.deliver();
  tab.run(`delete watchlist['${YGO}'];touchMeta('${YGO}');persistCollection()`); second.deliver();
  assert.equal(second.watchlist[YGO], undefined, '新分頁移除就是移除'); assert.equal(tab.reload('new').watchlist[YGO], undefined);
});

test('舊分頁改別張卡時會把特別版一起記成剛改過：重新載入後時間還原，不會蓋掉另一台後來改的金額', async () => {
  const other = 'yugioh-other', W = world(), storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1], [{ id: other, game: 'yugioh', region: 'US', numberChecked: true, printingChecked: true, v: 1 }, 1]);
  const old = W.device('main', storage), code = await old.start(); W.released = { [YGO]: releasedCard };
  const tab = W.device('new', storage), phone = W.device('new'); tab.switchTo(SPECIAL); tab.edit(YGO, MONEY); assert.equal(await tab.sync(), 'ok'); await phone.start(code); await phone.sync();
  phone.edit(YGO, { refJpy: 9999 }); assert.equal(await phone.sync(), 'ok');
  old.deliver(); old.edit(other, { note: '只改了這張' }); old.close(); tab.close();
  const now = old.reload('new'); assert.equal(await now.sync(), 'ok'); await phone.sync();
  for (const row of [now.meta[YGO], phone.meta[YGO], W.cloud(YGO)]) assert.equal(row.refJpy, 9999);
  assert.equal(W.cloud(other).note, '只改了這張');
});

test('離線殼又給了舊程式：打開看不到金額也改不到特別版；回到新版後金額都在，先前的備註也在', () => {
  for (const ver of OLD_TABS) {
    const { tab, own, storage, W } = browserWith(ver); own(); tab.close();
    const shell = W.device(ver, storage); assert.equal(shell.meta[YGO].refJpy, undefined); shell.edit(YGO, { refJpy: 3333, note: '離線時寫的' });
    const now = W.device('new', storage); assert.deepEqual(money(now.meta[YGO]), B_ROW, ver); assert.equal(now.meta[YGO].note, '離線時寫的');
  }
});

test('退回相容版（開關關）再打開：特別版、金額、同步都不變，舊分頁照樣先暫停', async () => {
  const W = world(), storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1]), old = W.device('main', storage), code = await old.start(); W.released = { [YGO]: releasedCard };
  const tab = W.device('new', storage); tab.switchTo(SPECIAL); tab.edit(YGO, MONEY); assert.equal(await tab.sync(), 'ok');
  W.released = null; tab.close(); const off = tab.reload('new'); assert.deepEqual(money(off.meta[YGO]), B_ROW); await off.run('resolveCollection()');
  assert.deepEqual(money(off.meta[YGO]), B_ROW, '查不到這次收錄也照原樣留著'); off.edit(YGO, { note: '退回期間寫的' }); assert.equal(await off.sync(), 'ok');
  assert.notEqual(await old.sync(), 'ok', '開關關著，舊分頁還是不能動到它'); assert.deepEqual(money(W.cloud(YGO)), B_ROW);
  const phone = W.device('new'); await phone.start(code); await phone.sync(); assert.deepEqual(money(phone.meta[YGO]), B_ROW);
  W.released = { [YGO]: releasedCard }; const on = off.reload('new'); assert.equal(await on.sync(), 'ok'); assert.deepEqual(money(on.meta[YGO]), B_ROW); assert.equal(on.meta[YGO].note, '退回期間寫的');
});

test('隨機交錯（固定種子）：同瀏覽器新舊分頁、別台新舊裝置、備份任意操作，特別版只會帶新分頁替它填的金額，卡不會不見', async () => {
  for (let seed = 1; seed <= Number(process.env.JP_WALL_SEEDS || 250); seed++) {
    let state = seed * 7919; const rnd = n => (state = (state * 48271) % 2147483647) % n, trace = [];
    const { W, old, tab, storage } = browserWith(OLD_TABS[seed % 2]), stale = W.device(OLD_TABS[(seed >> 1) % 2]), phone = W.device('new');
    const good = new Set(['undefined|undefined']), all = [old, tab, stale, phone]; let n = 0, removed = false, tabNow = tab;
    const code = seed % 3 ? await tab.start() : ''; if (code) { await stale.start(code); await phone.start(code); }
    const check = () => { for (const [who, row] of [['tab', tabNow.meta[YGO]], ['phone', phone.meta[YGO]], ['cloud', W.cloud(YGO)], ['重新載入', JSON.parse(storage.get('cardscope-jp-releases') || '{}')[YGO]?.meta]]) if (row?.printingId === SPECIAL.id) assert.ok(good.has(`${row.refJpy}|${row.cost}`), `seed ${seed} ${who} ${row.refJpy}|${row.cost}\n${trace.join('\n')}`); };
    for (let step = 0; step < 14; step++) {
      const op = rnd(9), modern = rnd(2) ? tabNow : phone, legacyTab = rnd(2) ? old : stale; trace.push(`${step} op${op} ${modern === phone ? 'phone' : 'tab'}/${legacyTab === old ? 'old' : 'stale'}`);
      if (op === 0 && modern.meta[YGO]) { modern.switchTo(SPECIAL); const row = { refJpy: 7000 + ++n, cost: 400 + n }; good.add(`${row.refJpy}|${row.cost}`); modern.edit(YGO, row); }
      if (op === 1 && legacyTab.meta[YGO]) legacyTab.edit(YGO, { refJpy: 3000 + ++n, cost: 50 });
      if (op === 2 && legacyTab.meta[YGO]) legacyTab.edit(YGO, { note: `舊 ${++n}` });
      if (op === 3) await legacyTab.sync().catch(() => {});
      if (op === 4 && code) await modern.sync();
      if (op === 5) { old.deliver(); tabNow.deliver(); }
      if (op === 6) { tabNow.close(); tabNow = W.device('new', storage); }
      if (op === 7 && legacyTab.meta[YGO]) await legacyTab.restore(csv(1, 3000 + ++n, 60, '備份', rnd(2) ? US2 : null), rnd(2) === 1);
      if (op === 8 && modern.meta[YGO]?.printingId === SPECIAL.id) modern.edit(YGO, { note: `新 ${++n}` });
      check();
    }
    tabNow.close(); old.close(); const last = W.device('new', storage); if (code) { await last.sync(); await phone.sync(); await last.sync(); tabNow = last; check(); assert.deepEqual(money(last.meta[YGO]), money(phone.meta[YGO]), `seed ${seed} 最後一致\n${trace.join('\n')}`); }
    assert.equal(last.watchlist[YGO] >= 1, true, `seed ${seed} 卡不見了\n${trace.join('\n')}`);
  }
});

const POKE_ROW = [{ id: 'pokemon-1', game: 'pokemon', v: 1, numberChecked: true }, 1], specialKept = (d, note) => assert.deepEqual([money(d.meta[YGO]), d.watchlist[YGO] >= 1], [B_ROW, true], note);
const dropCard = d => d.run(`delete watchlist['${YGO}'];touchMeta('${YGO}');persistCollection()`);
const removeSeen = (W, d) => { W.clock += 1000; dropCard(d); };

test('第五輪必修 1：另一分頁還沒收到通知就改別張卡、匯入、移除別張、同步或開啟同步，剛存的特別版與金額都還在；本分頁明確移除與換版照常有效', async () => {
  for (const how of ['note', 'price', 'import', 'replace', 'drop', 'sync', 'start', 'quantity']) for (const first of ['開關關閉時就開著', '開放後才開']) {
    const W = world(), storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1], POKE_ROW, [{ id: 'pokemon-2', game: 'pokemon', v: 1, numberChecked: true }, 1]), label = `${how} ${first}`;
    let quiet = first[0] === '開' && first[1] === '關' ? W.device('new', storage) : null; W.released = { [YGO]: releasedCard }; quiet ||= W.device('new', storage); const tab = W.device('new', storage);
    if (how === 'sync') { await tab.start(); quiet.close(); quiet = quiet.reload(); }
    assert.equal(tab.switchTo(SPECIAL), true); tab.edit(YGO, MONEY); assert.equal(quiet.meta[YGO].printingId, US1.id, `${label}：前提是還沒收到通知`);
    if (how === 'note' || how === 'price') quiet.edit('pokemon-1', how === 'note' ? { note: '只改寶可夢' } : { refJpy: 5 });
    if (how === 'import') await quiet.restore('"卡片 ID","數量"\r\n"pokemon-3","2"', false);
    if (how === 'replace') await quiet.restore('"卡片 ID","數量"\r\n"pokemon-3","2"', true);
    if (how === 'drop') { delete quiet.watchlist['pokemon-1']; quiet.run("touchMeta('pokemon-1');persistCollection()"); }
    if (how === 'quantity') { quiet.watchlist[YGO] = 3; quiet.edit(YGO, {}); }
    if (how === 'sync') { quiet.edit('pokemon-1', { note: 'x' }); assert.equal(await quiet.sync(), 'ok'); assert.deepEqual(money(W.cloud(YGO)), B_ROW, label); }
    if (how === 'start') { await quiet.start(); assert.deepEqual(money(W.cloud(YGO)), B_ROW, label); }
    specialKept(quiet, label); tab.deliver(); specialKept(tab, label); const again = tab.reload(); specialKept(again, label);
    if (how === 'quantity') assert.equal(again.watchlist[YGO], 3, '這個分頁自己改的張數也留著');
    if (how === 'drop') assert.equal(again.watchlist['pokemon-1'], undefined, '明確移除的別張照常移除');
    if (how === 'replace') assert.deepEqual([again.watchlist['pokemon-1'], again.watchlist['pokemon-3']], [undefined, 2]);
    quiet.deliver(); removeSeen(W, quiet); assert.equal(tab.reload().watchlist[YGO], undefined, `${label}：看過之後移除就是移除`);
  }
});

test('兩個新分頁都沒收到通知：這頁移除、那頁剛改價就留著改過的；兩頁各填不同金額或各選不同版本，沒留下的那筆列出來，按「改用這一筆」換回，再按可以換回來', async () => {
  const start = () => { const x = browserWith('main'); x.own(); const quiet = x.W.device('new', x.storage); return { ...x, quiet }; };
  { const { W, tab, quiet } = start(); tab.edit(YGO, { refJpy: 8888 }); removeSeen(W, quiet); assert.deepEqual(money(tab.reload().meta[YGO]), { ...B_ROW, refJpy: 8888 }, '移除時看到的是 7777，之後有人改過'); }
  { const { W, tab, quiet } = start(); tab.edit(YGO, { note: '備註' }); quiet.edit(YGO, { refJpy: 9999 }); const now = tab.reload(); assert.deepEqual([now.meta[YGO].refJpy, now.meta[YGO].note, now.lost()], [9999, '備註', []], '改不同欄位就都留'); void W; }
  for (const how of ['金額', '版本']) {
    const { tab, quiet } = start(); let want;
    if (how === '金額') { tab.edit(YGO, { refJpy: 8888 }); quiet.edit(YGO, { refJpy: 9999, note: '後改' }); want = { ...B_ROW, refJpy: 8888 }; }
    else { tab.edit(YGO, { refJpy: 8888 }); quiet.switchTo(US2); want = { ...B_ROW, refJpy: 8888 }; }
    let now = tab.reload(); const before = money(now.meta[YGO]); assert.equal(before.refJpy, how === '金額' ? 9999 : undefined);
    assert.equal(now.kept().length, 1, how); assert.deepEqual(now.lost(), [[SPECIAL.id, 8888, 444]]);
    now.run(`useLostPrice(${JSON.stringify(now.kept()[0][0])})`); now = now.reload(); assert.deepEqual(money(now.meta[YGO]), want, how); if (how === '金額') assert.equal(now.meta[YGO].note, '後改', '備註不跟著換');
    assert.deepEqual(now.lost().map(row => row.slice(0, 2)), [[before.printingId, before.refJpy]].map(row => JSON.parse(JSON.stringify(row)).map(x => x ?? undefined)), `${how}：換下來的那筆也列著`);
    now.run(`useLostPrice(${JSON.stringify(now.kept()[0][0])})`); assert.deepEqual(money(now.reload().meta[YGO]), before);
  }
});

test('第五輪必修 2：舊分頁刪的是普通版，還沒上傳的特別版與金額重載同步後還在；已經上傳、之後別台看著它移除的照常刪掉', async () => {
  for (const ver of OLD_TABS) for (const uploaded of [false, true]) for (const reopen of [true, false]) {
    const { old, tab, W } = browserWith(ver), label = `${ver} 已上傳=${uploaded} 重載=${reopen}`; const code = await old.start(), now = tab.reload('new'); now.switchTo(SPECIAL); now.edit(YGO, MONEY); if (uploaded) await now.sync();
    assert.equal(old.meta[YGO].printingId, US1.id, '舊分頁只看過普通版'); removeSeen(W, old); await old.sync(); if (!uploaded) assert.equal(W.cloud(YGO).deleted, true, '普通版的移除已經上雲端');
    let last = now; if (reopen) { now.close(); last = old.reload('new'); } else now.deliver();
    for (let i = 0; i < 2; i++) { assert.equal(await last.sync(), 'ok', label); specialKept(last, label); assert.deepEqual(money(W.cloud(YGO)), B_ROW, `${label}：雲端也有`); }
    const phone = W.device('new'); await phone.start(code); await phone.sync(); specialKept(phone, label); removeSeen(W, phone); assert.equal(await phone.sync(), 'ok'); assert.deepEqual(phone.lost(), [], '看著它移除的不用提示');
    assert.equal(await last.sync(), 'ok'); assert.equal(last.watchlist[YGO], undefined, `${label}：新版明確移除照常生效`); assert.equal(last.reload().watchlist[YGO], undefined);
  }
});

test('別台沒看過特別版就換版、改備註或移除：同步後照較新的選擇，但特別版與金額要列出來，可以改回', async () => {
  for (const how of ['switch', 'note', 'remove']) for (const uploadedFirst of [true, false]) {
    const W = world(), a = W.device('new', storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1])), b = W.device('new'); await b.start(await a.start()); await b.sync(); W.released = { [YGO]: releasedCard };
    a.switchTo(SPECIAL); if (how === 'note') { a.edit(YGO, { refJpy: 1 }); await a.sync(); await b.sync(); } a.edit(YGO, MONEY); if (uploadedFirst) await a.sync();
    if (how === 'switch') b.switchTo(US2); if (how === 'note') b.edit(YGO, { note: '沒看過新金額' }); if (how === 'remove') removeSeen(W, b);
    const order = uploadedFirst ? [b, a, b] : [b, a, b, a], label = `${how} 先上傳=${uploadedFirst}`; for (const d of order) assert.equal(await d.sync(), 'ok', label);
    const at = [a, b].find(d => money(d.meta[YGO]).refJpy === 7777) || [a, b].find(d => d.kept().some(([, row]) => row.refJpy === 7777)); assert.ok(at, `${label}：不是還在，就是列出來`);
    if (how === 'remove' && !uploadedFirst) for (const d of [a, b]) specialKept(d, `${label}：還沒上傳就被別台移除，直接留著`);
    if (at.meta[YGO]?.refJpy !== 7777) { W.clock += 1000; at.run(`useLostPrice(${JSON.stringify(at.kept().find(([, row]) => row.refJpy === 7777)[0])})`); for (const d of [at, a, b]) await d.sync(); }
    for (const row of [a.meta[YGO], b.meta[YGO], W.cloud(YGO)]) assert.deepEqual(money(row), B_ROW, label);
  }
});

test('換回一般印刷後，還開著的舊分頁把特別版（沒有金額）整包寫回來：新版本與它的金額還在', () => {
  for (const ver of OLD_TABS) {
    const { old, tab, own, storage } = browserWith(ver, storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1], POKE_ROW)); own(); old.deliver(); tab.switchTo(US1); tab.edit(YGO, { refJpy: 500, cost: 5 });
    old.edit('pokemon-1', { note: '舊分頁' }); assert.equal(JSON.parse(storage.get('cardscope-watchlist-meta'))[YGO].printingId, SPECIAL.id, '前提：共用的鍵已經被寫回特別版');
    for (const now of [tab.reload('new'), (tab.deliver(), tab)]) assert.deepEqual(money(now.meta[YGO]), { printingId: US1.id, refJpy: 500, cost: 5 }, ver);
  }
});

test('匯入寫到一半失敗：別的分頁剛存的特別版接進來，這次匯入整個取消，不留一半', async () => {
  for (const stop of ['cardscope-watchlist', 'cardscope-watchlist-meta', 'cardscope-jp-releases']) {
    const { W, tab, storage } = browserWith('main'), quiet = W.device('new', storage); tab.switchTo(SPECIAL); tab.edit(YGO, MONEY);
    W.full = key => key === stop; W.clock += 1000; await quiet.restore('"卡片 ID","數量"\r\n"pokemon-3","2"', true).catch(() => {}); W.full = null;
    for (const now of [quiet, tab.reload()]) { specialKept(now, stop); if (stop !== 'cardscope-jp-releases') assert.equal(now.watchlist['pokemon-3'], undefined, stop); }
  }
});

test('兩個分頁共用同步：沒收到通知的那頁先同步或存檔，不會把另一頁剛改的時間蓋掉，也不會當成自己剛改的', async () => {
  const W = world(), storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1], POKE_ROW), tab = W.device('new', storage), code = await tab.start(), quiet = W.device('new', storage), phone = W.device('new'); W.released = { [YGO]: releasedCard }; await phone.start(code); await phone.sync();
  tab.switchTo(SPECIAL); tab.edit(YGO, MONEY); await tab.sync(); await phone.sync(); phone.edit(YGO, { refJpy: 9999 }); await phone.sync();
  quiet.edit('pokemon-1', { note: '只改這張' }); assert.equal(await quiet.sync(), 'ok'); for (const d of [tab, phone]) await d.sync();
  for (const row of [quiet.meta[YGO], tab.meta[YGO], phone.meta[YGO], W.cloud(YGO)]) assert.equal(row.refJpy, 9999, '手機後來改的金額沒有被舊時間重新蓋過');
  assert.equal(W.cloud('pokemon-1').note, '只改這張');
});

test('舊分頁匯入備份弄丟印刷編號、選擇時間還是原本的：同步不會一直被退回，雲端的特別版與金額留著，匯入的金額列出來', async () => {
  const W = world(), a = W.device('new', storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1])); W.released = { [YGO]: releasedCard }; const code = await a.start(); a.switchTo(SPECIAL); a.edit(YGO, MONEY); await a.sync();
  const b = W.device('new'); await b.start(code); W.clock += 1000; const row = b.meta[YGO]; delete row.printingId; b.edit(YGO, { region: 'US', seriesId: 'us-series', refJpy: 3008, cost: 50 }); assert.equal(b.meta[YGO].printingAt, W.cloud(YGO).printingAt, '前提：選擇時間一樣');
  assert.equal(await b.sync(), 'ok'); specialKept(b); assert.deepEqual(money(W.cloud(YGO)), B_ROW); assert.ok(b.lost().some(row => row[1] === 3008), '匯入的金額列出來');
});

// 同一個瀏覽器最多四個分頁（開放前的舊分頁、關閉時就開著的相容版、兩個新分頁）＋別台的新版與舊版。通知可以不送、只送一部分或晚送；每一筆玩家在新版填的收錄與金額都記帳，
// 只有「看得到它的那個分頁明確改掉、換版、移除、匯入取代」才銷帳（別台移除時雲端已經有的那份照移除算）。最後每一筆沒銷帳的都要還在，或列在可以改回的清單。
test('隨機交錯（固定種子）：通知沒送到或晚到、舊版／相容版／新版混用、刪除、換版、匯入、同步，沒有明確移除的收錄與金額最後都在或可以改回', async () => {
  const stats = {}, POKE = 'pokemon-1';
  for (let seed = Number(process.env.TAB_FROM || 1), end = seed + Number(process.env.TAB_SEEDS || 300); seed < end; seed++) {
    let state = seed * 2654435761 >>> 0; const rnd = n => { state = Math.imul(state ^ state >>> 15, 2246822519) + 0x9e3779b9 >>> 0; return ((state ^ state >>> 13) >>> 0) % n; }, trace = [], fail = why => assert.fail(`分頁 seed ${seed}：${why}\n${trace.join('\n')}`);
    const storage = storageOf([saved(US1, { refJpy: 100, cost: 1 }), 1], [{ id: POKE, game: 'pokemon', v: 1, numberChecked: true }, 1]), W = world({ [YGO]: ygoCard, [POKE]: { id: POKE, canonicalId: POKE, game: 'pokemon', physicalCardIds: [POKE], printings: [] } });
    const ver = OLD_TABS[seed % 2], tabs = [W.device(ver, storage), W.device('new', storage)]; W.released = { [YGO]: releasedCard }; tabs.push(W.device('new', storage), W.device('new', storage));
    let staleNow = W.device(OLD_TABS[(seed >> 1) % 2]), phone = W.device('new');
    if (seed % 4) { const code = await tabs[rnd(2) + 1].start(); for (const d of rnd(2) ? [staleNow, phone] : [phone]) { await d.start(code); if (rnd(2)) await d.sync(); } if (rnd(2)) { tabs[0].close(); tabs[0] = tabs[0].reload(ver); } }
    let n = 0; const ledger = []; // {id, pid, ref, cost, at, up}
    const has = (e, row) => row && (row.printingId || '') === e.pid && (!e.ref || row.refJpy === e.ref && row.cost === e.cost);
    const view = (d, id) => d.watchlist[id] > 0 || d.meta[id]?.wish ? d.meta[id] : null, inCloud = () => { for (const e of ledger) if (has(e, W.cloud(e.id))) e.up = true; };
    // 明確改掉：那個分頁當時看得到的才銷帳；pid 是空的代表沒有新的一筆
    const change = (d, id, run, next) => { const seen = ledger.filter(e => !e.done && has(e, view(d, id))); if (run() === false) return; for (const e of seen) e.done = true; if (next && (id === POKE || /^jp-/.test(next.pid))) ledger.push({ id, at: W.clock, ...next }); };
    const typed = () => ({ refJpy: 7000 + ++n, cost: 400 + n }), short = d => `${d.meta[YGO]?.printingId?.slice(0, 5) || '-'} ¥${d.meta[YGO]?.refJpy || 0} ×${d.watchlist[YGO] || 0}｜P¥${d.meta[POKE]?.refJpy || 0}`;
    // 三分之一的種子固定用「必修 2」開場（存特別版還沒上傳，舊分頁或別台移除普通版並同步），三分之一用「必修 1」開場（另一頁沒收到通知就改別張），之後照樣隨機
    const remover = [0, 4, 5][rnd(3)], maker = 1 + rnd(3), opening = [[], [[maker, 'special'], [1 + maker % 3, 'poke']], [[maker, 'special'], [remover, 'remove'], [remover, 'sync'], [maker, 'sync']]][seed % 3];
    for (let step = 0; step < opening.length + Number(process.env.TAB_STEPS ?? 16); step++) {
      const at = opening[step]?.[0] ?? rnd(6), d = at < 4 ? tabs[at] : at === 4 ? phone : staleNow, modern = d.ver === 'new', local = at < 4, ops = ['deliver', 'some', 'sync', 'sync', 'poke', 'note', 'remove', 'reload', ...(modern ? ['special', 'special', 'price', 'price', 'switch', 'add', 'backup', 'jpBackup', 'use'] : ['price', 'pick', 'backup'])], op = opening[step]?.[1] || ops[rnd(ops.length)], row = view(d, YGO), pid = row?.printingId || '';
      stats[`${modern ? 'new' : 'old'}:${op}`] = (stats[`${modern ? 'new' : 'old'}:${op}`] || 0) + 1; W.clock += 1000;
      if (op === 'deliver') d.deliver(); else if (op === 'some') d.deliver(1 + rnd(3));
      else if (op === 'sync') { if (d.run('Boolean(syncState)')) await d.sync(); }
      else if (op === 'poke' && local && d.meta[POKE]) { if (modern) { const m = typed(); change(d, POKE, () => d.edit(POKE, m), { pid: '', ref: m.refJpy, cost: m.cost }); } else d.edit(POKE, { note: `p${++n}` }); }
      else if (op === 'note' && row) d.edit(YGO, { note: `n${++n}` });
      else if (op === 'remove' && row) {
        const run = () => d.run(`delete watchlist['${YGO}'];delete watchlistMeta['${YGO}'].wish;touchMeta('${YGO}');persistCollection()`);
        if (modern) change(d, YGO, run); else { run(); if (!local) for (const e of ledger) if (e.up && e.id === YGO) e.gone = W.clock; }
      }
      else if (op === 'reload') { d.close(); const now = d.reload('new'); if (local) tabs[at] = now; else if (at === 5) staleNow = now; else phone = now; }
      else if (op === 'special' && row) { const m = typed(); if (pid !== SPECIAL.id) change(d, YGO, () => d.switchTo(SPECIAL), { pid: SPECIAL.id }); if (rnd(4) && view(d, YGO)) change(d, YGO, () => d.edit(YGO, m), { pid: d.meta[YGO].printingId || '', ref: m.refJpy, cost: m.cost }); }
      else if (op === 'price' && row) { const m = modern ? typed() : { refJpy: 3000 + ++n, cost: 50 }; if (modern) change(d, YGO, () => d.edit(YGO, m), { pid, ref: m.refJpy, cost: m.cost }); else d.edit(YGO, m); }
      else if (op === 'switch' && row) { const p = [JP1, US1, US2][rnd(3)]; if (p.id !== pid) change(d, YGO, () => d.switchTo(p)); }
      else if (op === 'pick' && row) { Object.assign(d.meta[YGO], { printingId: US2.id, region: 'US', seriesId: 'us-series', printingAt: new Date(W.clock).toISOString(), refJpy: 3000 + ++n }); d.run('persistCollection()'); }
      else if (op === 'add' && !row) { d.watchlist[YGO] = 1; d.meta[YGO] = saved(US1); d.edit(YGO, {}); }
      else if (op === 'backup') {
        const replace = rnd(2) === 1, ref = 5000 + ++n; if (replace && !local) for (const e of ledger) if (e.id === POKE) e.done = true; // 別台按了取代全部：一般卡照移除算
        if (!modern) { await d.restore(csv(1, ref, 60, '備份', US2), replace); }
        else { const seen = ledger.filter(e => !e.done && (has(e, view(d, e.id)) && (e.id === YGO ? replace || pid !== US2.id : replace))); await d.restore(csv(1, ref, 60, '備份', US2), replace); for (const e of seen) e.done = true; }
      }
      else if (op === 'jpBackup') {
        const m = typed(), text = JSON.stringify(versions.new.CS.exportBackup([{ id: YGO, quantity: 1, game: 'yugioh', region: 'JP', seriesId: SPECIAL.seriesId, printingId: SPECIAL.id, ...m }]));
        if (pid !== SPECIAL.id || !(row.refJpy > 0)) { const seen = ledger.filter(e => !e.done && e.id === YGO && has(e, row)); await d.restore(text, false); for (const e of seen) e.done = true; ledger.push({ id: YGO, pid: SPECIAL.id, ref: m.refJpy, cost: m.cost, at: W.clock }); }
      }
      else if (op === 'use') { const pickRow = d.kept().find(([, item]) => item.id === YGO); if (pickRow) { const item = pickRow[1]; assert.equal(d.run(`useLostPrice(${JSON.stringify(pickRow[0])})`), true); if (!has({ pid: item.printingId || '', ref: item.refJpy, cost: item.cost }, view(d, YGO))) fail('按了改用這一筆卻沒有換回'); } }
      else { trace.push(`${step} ${op} 跳過`); continue; }
      // 一般卡被舊分頁整包蓋掉是開放前就有的行為，新程式從資料分不出來，不在這裡查
      if (local && !modern && op !== 'reload') for (const e of ledger) if (e.id === POKE && !has(e, view(d, POKE))) e.done = true;
      inCloud(); trace.push(`${step} ${['old', 'compat', 'tabA', 'tabB', 'phone', 'stale'][at]}(${d.ver}) ${op} → ${short([...tabs, phone, staleNow][at])}`);
    }
    for (const d of tabs) d.close(); if (rnd(2)) phone.deliver();
    const end = [W.device('new', storage), phone, staleNow.reload('new')]; for (let i = 0; i < 3; i++) for (const d of end) if (d.run('Boolean(syncState)')) { if (await d.sync() !== 'ok') fail(`收尾同步失敗 ${W.log.slice(-4)}`); }
    trace.push(`最後 ${end.map(short).join('  ||  ')}`);
    for (const e of ledger) {
      if (e.done || e.gone > e.at) continue;
      if (end.some(d => has(e, view(d, e.id)) || d.kept().some(([, item]) => item.id === e.id && has(e, item)))) continue;
      fail(`${e.id} ${e.pid} ¥${e.ref || 0}/${e.cost || 0} 沒有人移除，卻不見了，也沒有列出可以改回\n列出 ${JSON.stringify(end.map(d => d.lost()))}`);
    }
  }
  if (!process.env.TAB_SEEDS) assert.equal(Object.keys(stats).length, 24, `操作種類都要跑到：${JSON.stringify(stats)}`);
});
