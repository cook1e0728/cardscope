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
      activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => true, watchQuantity: id => watchlist[id] || 0, isWish: id => meta[id]?.wish === true,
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
  assert.match(b.box.status.at(-1), /7,777/, '補完卡片資料後訊息還在');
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

// 固定種子：兩台裝置、新舊前端、所有會改收藏的操作任意交錯。每個價格都記得是替哪個印刷填的，最後逐一核對。
test('隨機交錯（固定種子）：兩台裝置新舊前端任意操作，不掉資料、不改回印刷、不串價，最後一致', async () => {
  const rounds = Number(process.env.FUZZ_ROUNDS) || 150, from = Number(process.env.FUZZ_SEED) || 1;
  const stats = {};
  for (let seed = from; seed < from + rounds; seed++) {
    let state = seed * 2654435761 >>> 0;
    const rnd = n => { state = Math.imul(state ^ state >>> 15, 2246822519) + 0x9e3779b9 >>> 0; return ((state ^ state >>> 13) >>> 0) % n; };
    const trace = [], fail = why => assert.fail(`seed ${seed}：${why}\n${trace.join('\n')}`);
    const op = { id: 'canon', canonicalId: 'canon', game: 'onepiece', physicalCardIds: ['phys'], printings: [{ id: '1', cardId: 'phys', region: 'JP', seriesId: 'op01', localCardNumber: 'OP01-001' }] };
    const start = rnd(2) ? saved(US2, { refJpy: 1 }) : legacy({ refJpy: 1 });
    const { W, a, b } = await pair(storageOf([start, 1], [{ id: 'canon', game: 'onepiece', note: 'signed', cost: 500 }, 3], [{ id: 'phys', game: 'onepiece', region: 'JP', seriesId: 'op01', versionConfirmed: true, versionChecked: true, officialCardNumber: 'OP01-001', numberChecked: true, v: 1 }, 1]), { [YGO]: ygoCard, canon: op, phys: op });
    // owner：價格 → 使用者認定屬於哪些印刷（填的時候那張卡的印刷，或之後帶著這個價格明確選定的印刷）；空的＝沒有編號的備份，不可以自動掛到任何印刷。
    // 沒有紀錄＝這張卡還沒確認印刷時手填的：跟著同一張卡走，之後確認成哪個印刷就是哪個。
    const devices = [a, b], owner = new Map(start.printingId ? [[1, new Set([start.printingId])]] : []);
    let serial = 1, choice = null, last = null; const extra = new Map();
    const cards = d => `${d.meta[YGO]?.printingId || '-'}@${d.meta[YGO]?.printingAt?.slice(14, 19) || '-'} ¥${d.meta[YGO]?.refJpy || 0} ${d.meta[YGO]?.note || ''}`;
    const check = d => { const m = d.meta[YGO], value = m?.refJpy; if (m?.printingId && value && owner.get(value) && !owner.get(value).has(m.printingId)) fail(`價格 ${value} 是替 ${[...owner.get(value)]} 填的，掛到 ${m.printingId}`); };
    const row = d => JSON.stringify([d.watchlist[YGO], ...['printingId', 'refJpy', 'cost', 'note', 'wish'].map(key => d.meta[YGO][key] || '')]);
    const claim = d => { const m = d.meta[YGO]; choice = m.printingId; last = row(d); owner.get(m.refJpy)?.add(m.printingId); };
    for (let step = 0; step < 14; step++) {
      const i = rnd(2); let d = devices[i]; const before = row(d), pid = d.meta[YGO].printingId || '';
      const ops = ['sync', 'sync', 'sync', 'note', 'price', 'price', 'wish', 'quantity', 'addCard', 'dropCard', 'reload', 'version'];
      if (d.ver === 'new') ops.push('switch', 'switch', 'confirm', 'backup', 'backup', 'resolve', 'version', 'version');
      const name = ops[rnd(ops.length)]; stats[`${d.ver}:${name}`] = (stats[`${d.ver}:${name}`] || 0) + 1;
      if (name === 'sync') {
        if (d.ver === 'old' && !pid) owner.delete(d.meta[YGO].refJpy); // 舊前端不會送出「待確認」的記號，別台暫時分不出來；這台重新載入後會補回
        const status = await d.sync(); if (d.ver === 'new' && status !== 'ok') fail(`新前端同步失敗 ${W.log.slice(-4)}`); }
      else if (name === 'note') { d.edit(YGO, { note: `n${++serial}` }); }
      else if (name === 'price') { d.edit(YGO, { refJpy: ++serial, refDate: '2026-12-28' }); if (pid) owner.set(serial, new Set([pid])); }
      else if (name === 'wish') { d.box.wall = [{ ...ygoCard, printings: [JP1] }]; d.edit(YGO, { wish: !d.meta[YGO].wish }); d.box.wall = []; }
      else if (name === 'quantity') { d.watchlist[YGO] = 1 + rnd(5); d.edit(YGO, {}); }
      else if (name === 'addCard') { const id = `pk-${++serial}`; d.watchlist[id] = 1; d.meta[id] = { id, game: 'pokemon', v: 1 }; d.edit(id, { note: 'x' }); extra.set(id, true); }
      else if (name === 'dropCard') { const id = Object.keys(d.watchlist).find(key => key.startsWith('pk-')); if (id) { W.clock += 1000; delete d.watchlist[id]; delete d.meta[id]; d.run('persistCollection()'); extra.set(id, false); } }
      else if (name === 'reload') devices[i] = d = d.reload();
      else if (name === 'version') devices[i] = d = d.reload(d.ver === 'new' ? 'old' : 'new');
      else if (name === 'switch') { const p = [JP1, US1, US2][rnd(3)]; if (d.switchTo(p) !== false) claim(d); }
      else if (name === 'confirm') { await d.run('resolveCollection()'); if (d.confirm(rnd(2) ? '59992' : '59993')) claim(d); }
      else if (name === 'backup') {
        const p = [null, US1, US2][rnd(3)]; owner.set(++serial, new Set(p ? [p.id] : []));
        await d.restore(csv(1 + rnd(5), serial, serial, `n${serial}`, p), false);
        if (d.meta[YGO].refJpy === serial && (!p || p.id !== pid)) choice = p?.id || '';
      } else await d.run('resolveCollection()');
      if (!['sync', 'resolve', 'reload', 'version'].includes(name) && row(d) !== before) last = row(d);
      trace.push(`${i ? 'b' : 'a'}(${d.ver}) ${name} → ${cards(d)}`);
      if (d.ver === 'new' && name === 'sync') check(d);
    }
    for (const i of [0, 1]) if (devices[i].ver === 'old') devices[i] = devices[i].reload('new');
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
