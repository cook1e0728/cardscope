import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { createAuthSyncController } from '../providers/auth-sync.mjs';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const storeSource = read('collection-store.js');
const uiSource = read('ui-enhancements.js');
const between = (source, from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return source.slice(start, end);
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const t = (key, vars) => vars ? String(key).replace(/\{(\w+)\}/g, (m, n) => Object.hasOwn(vars, n) ? String(vars[n]) : m) : key;

function loadStore(code = storeSource) {
  const win = { crypto: globalThis.crypto };
  new Function('window', code)(win);
  return win.CollectionStore;
}

const CS = loadStore();
const T = n => new Date(Date.now() - 86400000 + n * 1000).toISOString();
const pokemonArtSource = [
  between(uiSource, 'function cardImageRegionFromRecord(', 'function cardFallbackItems('),
  between(uiSource, 'const collectionGameName=', 'const collectionRowMatches=')
].join('\n');

test('TW collection art uses only an eligible JP image and keeps the saved printing', () => {
  const id = 'pokemon-tw-art';
  const tw = { id: 10, cardId: id, region: 'TW', seriesId: 'tw-set', imageUrl: null, metadata: { variantKey: 'same' } };
  const jp = { id: 20, cardId: 'pokemon-jp-art', region: 'JP', imageUrl: 'https://www.pokemon-card.com/approved.jpg' };
  const card = { id, game: 'pokemon', printings: [jp, tw] };
  const meta = { game: 'pokemon', v: 1, region: 'TW', seriesId: 'tw-set', rarity: 'SAR', refJpy: 400 };
  const sb = vm.createContext({
    cardGameId: item => item.game, borrowedArtSources: () => [], detailImageFallbackCandidates: () => [],
    watchlistMeta: { [id]: meta }, collectionUi: { failed: new Set() }, printedNumber: (_game, value) => value, t
  });
  vm.runInContext(pokemonArtSource + between(uiSource, 'function needsPokemonEdition(', 'const keptBothText='), sb);
  const art = sb.collectionArtFromCard(card, id, meta);
  assert.equal(art.imageUrl, '');
  assert.deepEqual(Array.from(art.fallbacks), [jp.imageUrl]);
  assert.equal(sb.collectionArtFromCard(card, id, { ...meta, seriesId: 'wrong-series' }), null);
  assert.equal(sb.collectionArtFromCard(card, id, { ...meta, versionUnconfirmed: true }), null);
  for (const unsafe of [
    { ...jp, imageLicenseExpiresAt: '2020-01-01' },
    { ...jp, imageRehostRequired: true },
    { ...jp, imageRightsStatus: 'not-displayable' },
    { ...jp, metadata: { variantKey: 'different' } }
  ]) {
    assert.equal(sb.collectionArtFromCard({ ...card, printings: [unsafe, tw] }, id, meta).fallbacks.length, 0);
  }
  sb.id = id;
  sb.art = art;
  vm.runInContext('collectionArtLookups.set(collectionArtKey(id,watchlistMeta[id]),{data:art})', sb);
  const row = sb.collectionWallRow({ id });
  assert.equal(row.printings[0].cardId, id);
  assert.equal(row.region, 'TW');
  assert.equal(row.imageUrl, '');
  assert.equal(row.fallbackImageRegions[0], 'JP');
  assert.equal(row.referencePrice, undefined);
  assert.equal(meta.refJpy, 400);
});

test('an incomplete Pokémon snapshot repairs the exact printing and preserves unmatched keys', async () => {
  const id = 'pokemon-tw-201';
  const missingId = 'pokemon-legacy-201';
  const ambiguousId = 'pokemon-shared-201';
  const unknown = { v: 1, game: 'pokemon', officialCardNumber: '201', note: 'keep', refJpy: 777, cost: 123, finish: 'holo' };
  const watchlistMeta = { [id]: { ...unknown }, [missingId]: { ...unknown }, [ambiguousId]: { ...unknown } };
  const physical = { cardId: id, id: 5, region: 'TW', seriesId: 'sv2a-tw', localCardNumber: '201', rarity: 'SAR', imageUrl: 'https://asia.pokemon-card.com/tw/art.png' };
  const siblings = { id: 'pokemon-canonical', game: 'pokemon', officialCardNumber: '199', printings: [physical, { cardId: 'pokemon-jp-201', id: 10, region: 'JP' }] };
  const shared = { ...siblings, printings: ['TW', 'JP'].map(region => ({ ...physical, cardId: ambiguousId, region })) };
  const sb = vm.createContext({
    watchlistMeta, cardGameId: item => item.game, borrowedArtSources: () => [], detailImageFallbackCandidates: () => [],
    fetch: async url => ({ ok: true, status: 200, json: async () => ({ data: url.endsWith(ambiguousId) ? shared : siblings }) })
  });
  vm.runInContext([
    pokemonArtSource,
    between(uiSource, 'async function resolveCollectionEntry', 'async function loadCollectionPrices'),
    between(uiSource, 'function syncSig', 'const syncIso')
  ].join('\n'), sb);
  const before = sb.syncSig(CS.itemsFromLegacy([], { [id]: 1 }, watchlistMeta)[0]);
  await sb.resolveCollectionEntry(id);
  await sb.resolveCollectionEntry(missingId);
  await sb.resolveCollectionEntry(ambiguousId);
  assert.deepEqual({ ...watchlistMeta[id] }, { ...unknown, region: 'TW', seriesId: 'sv2a-tw', rarity: 'SAR', image: physical.imageUrl });
  assert.deepEqual(watchlistMeta[missingId], unknown);
  assert.deepEqual(watchlistMeta[ambiguousId], unknown);
  assert.equal(sb.syncSig(CS.itemsFromLegacy([], { [id]: 1 }, watchlistMeta)[0]), before);
});

test('rarity repair keeps eligible saved TW art and excludes conflicting or blocked art', async () => {
  const id = 'pokemon-tw-legacy-083';
  const saved = 'https://asia.pokemon-card.com/tw/card-img/legacy.png';
  const jp = 'https://www.pokemon-card.com/assets/images/card_images/large/legacy.jpg';
  const printing = { id: 17, cardId: id, seriesId: 'tw-set', region: 'TW', rarity: 'AR', localCardNumber: '083', imageUrl: null };
  const initial = { v: 1, game: 'pokemon', region: 'TW', seriesId: 'tw-set', printingId: '17',
    officialCardNumber: '083', image: saved, cost: 99, refJpy: 400, note: 'keep' };
  const watchlistMeta = { [id]: { ...initial } };
  const card = { game: 'pokemon', printings: [printing, { id: 18, cardId: 'pokemon-jp-083', region: 'JP', imageUrl: jp }] };
  const sb = vm.createContext({
    URL, watchlistMeta, cardGameId: item => item.game, collectionUi: { failed: new Set() },
    borrowedArtSources: () => [], detailImageFallbackCandidates: () => [],
    printedNumber: (_game, value) => value, t,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ data: card }) })
  });
  vm.runInContext([
    pokemonArtSource, between(uiSource, 'async function resolveCollectionEntry', 'async function loadCollectionPrices'),
    between(uiSource, 'function syncSig', 'const syncIso')
  ].join('\n'), sb);
  const sig = sb.syncSig(CS.itemsFromLegacy([], { [id]: 1 }, watchlistMeta)[0]);
  const initialRow = sb.collectionWallRow({ id });
  assert.equal(initialRow.imageUrl, '', 'wait for exact-printing verification before showing an old image');
  await sb.resolveCollectionEntry(id);
  assert.deepEqual({ ...watchlistMeta[id] }, { ...initial, rarity: 'AR' });
  const row = sb.collectionWallRow({ id });
  assert.equal(row.imageUrl, saved);
  assert.deepEqual(Array.from(row.fallbackImageUrls), [jp]);
  assert.equal(row.printings[0].id, '17');
  assert.equal(sb.syncSig(CS.itemsFromLegacy([], { [id]: 1 }, watchlistMeta)[0]), sig);

  for (const image of [jp, 'https://example.com/tw/card-img/legacy.png', 'https://asia.pokemon-card.com/tw/card-img/../../jp/legacy.png']) {
    assert.equal(sb.collectionArtFromCard(card, id, { ...initial, image }).imageUrl, '', image);
  }
  assert.equal(sb.collectionArtFromCard(card, id, { ...initial, region: '' }).imageUrl, '');
  for (const restriction of [{ imageRehostRequired: true }, { imageLicenseExpiresAt: '2020-01-01' }, { imageRightsStatus: 'not-displayable' }]) {
    const restricted = { ...card, printings: [{ ...printing, ...restriction }] };
    assert.equal(sb.collectionArtFromCard(restricted, id, initial).imageUrl, '');
    const blockedImage = { ...card, images: [{ imageUrl: saved, ...restriction }] };
    assert.equal(sb.collectionArtFromCard(blockedImage, id, initial).imageUrl, '');
  }
  const conflicting = { ...card, printings: [...card.printings, { id: 19, cardId: 'pokemon-other-083', region: 'TW', imageUrl: saved + '?v=1' }] };
  assert.equal(sb.collectionArtFromCard(conflicting, id, initial).imageUrl, '');
  assert.equal(sb.collectionArtFromCard({ ...card, images: [{ imageUrl: saved, printingId: 19 }] }, id, initial).imageUrl, '');
  assert.equal(sb.collectionArtFromCard({ ...card, printings: [{ ...printing, imageUrl: jp }] }, id, initial).imageUrl, '');
});

// 1. 根因 #1：JSON、CSV、legacy 與雲端同步必須保留 printingId；無編號舊備份照舊規則，多候選標示「版本未確認」且不套別版價。
test('root cause #1: printingId survives legacy storage, JSON export/import, CSV export/import, and sync normalization', () => {
  const meta = {
    'ygo-1': {
      id: 'ygo-1', canonicalId: 'ygo-1', game: 'yugioh', region: 'JP', seriesId: 'igas',
      printingId: '59991', rarity: 'SE', officialCardNumber: 'IGAS-JP000',
      refJpy: 7777, refDate: '2026-12-27', cost: 444, note: '日版特藏', v: 1
    }
  };
  const legacyItems = CS.itemsFromLegacy([], { 'ygo-1': 1 }, meta);
  assert.equal(legacyItems[0].printingId, '59991', 'itemsFromLegacy keeps printingId');

  // JSON round-trip
  const backupJson = JSON.stringify(CS.exportBackup(legacyItems, new Date('2026-12-28T00:00:00Z')));
  const parsedJson = CS.parseImport(backupJson);
  assert.equal(parsedJson.error, undefined);
  assert.equal(parsedJson.items[0].printingId, '59991', 'JSON export -> parseImport keeps printingId');

  // CSV round-trip (using real downloadWatchlistCsv header/row logic)
  let downloadedCsv = '';
  const csvSandbox = vm.createContext({
    CS,
    collectionEntries: () => legacyItems,
    collectionItems: () => legacyItems,
    cardForWatch: id => ({ ...meta[id], __watchlistSnapshot: true }),
    priceFor: () => null,
    name: c => c.id,
    original: () => '',
    cardNumberLabel: () => '',
    cardRarityLabel: () => '',
    downloadFile: (_name, _type, text) => { downloadedCsv = text; }
  });
  vm.runInContext(between(uiSource, 'function csvCell', 'function installCardUtilities'), csvSandbox);
  csvSandbox.downloadWatchlistCsv();
  assert.match(downloadedCsv, /印刷編號/, 'CSV header includes 印刷編號');
  const parsedCsv = CS.parseImport(downloadedCsv);
  assert.equal(parsedCsv.error, undefined);
  assert.equal(parsedCsv.items[0].printingId, '59991', 'CSV export -> parseImport keeps printingId');

  // Legacy CSV without 印刷編號 column still imports cleanly
  const oldCsv = '\uFEFF"卡片 ID","數量","系列 ID","遊戲","地區"\r\n"ygo-1","1","igas","yugioh","JP"';
  const parsedOldCsv = CS.parseImport(oldCsv);
  assert.equal(parsedOldCsv.error, undefined);
  assert.equal(parsedOldCsv.items[0].id, 'ygo-1');
  assert.equal(parsedOldCsv.items[0].printingId, undefined);

  // Sync entry validation keeps valid printingId and rejects malformed ones
  const syncEntry = CS.normalizeSyncEntry({ ...legacyItems[0], updatedAt: T(1) });
  assert.equal(syncEntry?.printingId, '59991', 'normalizeSyncEntry keeps printingId');
  assert.equal(CS.normalizeSyncEntry({ ...legacyItems[0], printingId: 'bad id with space', updatedAt: T(1) }), null);
  assert.equal(CS.normalizeSyncEntry({ ...legacyItems[0], printingId: '__proto__', updatedAt: T(1) }), null);
  assert.equal(CS.normalizeSyncEntry({ ...legacyItems[0], printingId: 'x'.repeat(129), updatedAt: T(1) }), null);
});

test('root cause #1b: Yu-Gi-Oh! legacy backup without printingId marks multi-candidate same-series as 版本未確認 without guessing or pricing', async () => {
  const card = {
    id: 'ygo-multi',
    canonicalId: 'ygo-multi',
    game: 'yugioh',
    nameEn: 'Dark Magician',
    officialCardNumber: '46986414',
    physicalCardIds: ['ygo-multi'],
    printings: [
      { id: 903, cardId: 'ygo-multi', region: 'US', seriesId: 'lob', localSetCode: 'LOB', localCardNumber: 'LOB-001', rarity: 'Ultra Rare', imageUrl: 'https://img.example/903.jpg' },
      { id: 904, cardId: 'ygo-multi', region: 'US', seriesId: 'lob', localSetCode: 'LOB', localCardNumber: 'LOB-009', rarity: 'Ultra Rare', imageUrl: 'https://img.example/904.jpg' }
    ]
  };
  const watchlist = { 'ygo-multi': 1 };
  const watchlistMeta = {
    'ygo-multi': {
      id: 'ygo-multi', canonicalId: 'ygo-multi', game: 'yugioh', region: 'US', seriesId: 'lob',
      rarity: 'Ultra Rare', note: '舊備份無編號'
    }
  };
  const sandbox = vm.createContext({
    CS, watchlist, watchlistMeta, t, e: esc, window: {},
    collectionUi: { failed: new Set(), progress: '', prices: { 'ygo-multi': [{ provider: 'tcgplayer', variant: 'normal', currency: 'USD', amount: 15, amountTwd: 480, snapshotDate: '2026-12-27' }] }, priceMeta: null, filter: { game: '', series: '', list: '' } },
    collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    collectionStatus: () => {}, persistCollection: () => true, loadShopMain: async () => {},
    shopMain: { 'ygo-multi': 9000 }, shopEst: id => id === 'ygo-multi' ? 9000 : 0, shopBlocked: () => false, jpyRate: 0.2,
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
    cardGameId: c => c?.game?.id || c?.game || '', image: () => '', wallPrinting: c => c?.printings?.[0] || null,
    activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => true,
    watchQuantity: id => watchlist[id] || 0, isWish: () => false,
    G: () => ({ nameZh: '遊戲王' }), rn: r => r,
    fetch: async () => ({ ok: true, status: 200, json: async () => ({ data: structuredClone(card) }) })
  });
  vm.runInContext([
    uiSource.slice(uiSource.indexOf('let shopMain=null'), uiSource.indexOf('// 詳細頁卡名下方的價格列')),
    between(uiSource, 'function cardSnapshot', 'function persistCollection'),
    between(uiSource, 'function collectionValuation', 'function reasonText'),
    between(uiSource, 'const collectionGameName=', 'const collectionRowMatches='),
    between(uiSource, 'async function resolveCollectionEntry', 'async function loadCollectionPrices')
  ].join('\n'), sandbox);

  await sandbox.resolveCollection();
  const saved = watchlistMeta['ygo-multi'];
  assert.equal(saved.printingId, undefined, 'must not auto-guess printing 903 or 904');
  assert.equal(saved.region, 'US', 'preserves original region');
  assert.equal(saved.seriesId, 'lob', 'preserves original seriesId');
  assert.equal(saved.rarity, 'Ultra Rare', 'preserves original rarity');
  assert.equal(saved.note, '舊備份無編號', 'preserves original note');
  assert.equal(saved.printingUnconfirmed, true, 'marks printingUnconfirmed so user sees 版本未確認');
  assert.equal(saved.printingChoices?.length, 2, 'keeps matching candidates for user selection');

  const val = sandbox.collectionValuation('');
  assert.equal(val.counted, 0, 'unconfirmed Yu-Gi-Oh! printing must not be priced with another printing price');

  const row = sandbox.collectionWallRow(CS.itemsFromLegacy([], watchlist, watchlistMeta)[0]);
  assert.equal(row.__printingUnconfirmed, true, 'wall row marks printing unconfirmed');
  assert.equal(row.printings[0].id, undefined, 'wall row does not invent a printingId');

  // With explicit printingId, wall row carries printingId so href and openCard preserve it
  watchlistMeta['ygo-multi'].printingId = '904';
  delete watchlistMeta['ygo-multi'].printingUnconfirmed;
  const confirmedRow = sandbox.collectionWallRow(CS.itemsFromLegacy([], watchlist, watchlistMeta)[0]);
  assert.equal(confirmedRow.printings[0].id, '904', 'wall row preserves stored printingId for cardHref and wallOpen');
});

// 2. 根因 #2：合併備份時，同卡不同印刷或無法確認相同者不混補參考價、成本、日期，不丟資料，回報未合併筆數。
test('root cause #2: merging backup never copies refJpy/cost/refDate across different or unconfirmed printings and reports conflicts', () => {
  const existingA = {
    id: 'ygo-1', canonicalId: 'ygo-1', favorite: false, quantity: 1,
    condition: 'NM', finish: '', note: '我的 N 版', game: 'yugioh', region: 'JP', seriesId: 'alin', printingId: '901'
  };
  const incomingSamePackDifferentPrint = {
    id: 'ygo-1', canonicalId: 'ygo-1', favorite: false, quantity: 2,
    condition: 'NM', finish: '', note: '特藏 SE', game: 'yugioh', region: 'JP', seriesId: 'alin', printingId: '901-se',
    refJpy: 7777, refDate: '2026-12-27', cost: 444
  };
  const incomingOtherPack = {
    id: 'ygo-1', canonicalId: 'ygo-1', favorite: false, quantity: 1,
    condition: '', finish: '', note: '', game: 'yugioh', region: 'JP', seriesId: 'other', printingId: '902',
    refJpy: 9999, refDate: '2026-12-26', cost: 888
  };
  const incomingLegacyNoPrintingId = {
    id: 'ygo-1', canonicalId: 'ygo-1', favorite: false, quantity: 1,
    condition: '', finish: '', note: '', game: 'yugioh', region: 'JP', seriesId: 'alin',
    refJpy: 5555, refDate: '2026-12-25', cost: 333
  };

  for (const [label, incoming] of [
    ['same pack different printingId', incomingSamePackDifferentPrint],
    ['different pack', incomingOtherPack],
    ['legacy missing printingId', incomingLegacyNoPrintingId]
  ]) {
    const plan = CS.planImport([existingA], [incoming], false);
    const kept = plan.items.find(i => i.id === 'ygo-1');
    assert.equal(kept.printingId, '901', `${label}: keeps existing printingId`);
    assert.equal(kept.refJpy, undefined, `${label}: must not copy refJpy from conflicting printing`);
    assert.equal(kept.refDate, undefined, `${label}: must not copy refDate from conflicting printing`);
    assert.equal(kept.cost, undefined, `${label}: must not copy cost from conflicting printing`);
    assert.equal(kept.quantity, 1, `${label}: keeps existing entry intact`);
    assert.equal(plan.skippedConflicts, 1, `${label}: reports 1 unmerged conflict`);
    assert.equal(plan.conflicts.length, 1, `${label}: preserves incoming conflict entry for user handling`);
    assert.equal(plan.conflicts[0].incoming.refJpy, incoming.refJpy, `${label}: conflict details retain incoming data without loss`);
  }

  // Same printingId merges normally
  const incomingSamePrint = { ...existingA, quantity: 3, refJpy: 1200, refDate: '2026-12-28', cost: 200 };
  const okPlan = CS.planImport([existingA], [incomingSamePrint], false);
  assert.equal(okPlan.skippedConflicts, 0);
  assert.equal(okPlan.items[0].quantity, 3);
  assert.equal(okPlan.items[0].refJpy, 1200);
  assert.equal(okPlan.items[0].cost, 200);
});

// 3. 根因 #3：只換印刷觸發同步，背景自動補資料不造成假更新或覆蓋別台。
test('root cause #3: explicitly changing printingId triggers sync; background autofill does not bump updatedAt or set dirty', async () => {
  const T0 = Date.now() - 86400000;
  const watchlist = { 'ygo-1': 1 };
  const watchlistMeta = {
    'ygo-1': { id: 'ygo-1', canonicalId: 'ygo-1', game: 'yugioh', region: 'JP', seriesId: 'alin', printingId: '901', v: 1 }
  };
  const storage = new Map();
  let syncCalls = 0;
  const sandbox = vm.createContext({
    CS, watchlist, watchlistMeta, e: esc, t, $: () => null, window: {}, crypto: globalThis.crypto,
    TextEncoder, Uint8Array, btoa, URLSearchParams, console,
    location: { origin: 'https://cardseektcg.com', pathname: '/', search: '', hash: '' },
    history: { replaceState() {} }, navigator: { onLine: true }, AbortController,
    localStorage: { removeItem: k => storage.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, visibilityState: 'visible' },
    uiLocal: { get: (k, fb) => storage.get(k) || fb, set: (k, v) => { storage.set(k, v); return true; } },
    setTimeout: () => { syncCalls++; return 1; }, clearTimeout() {}, SYNC_CHEVRON: '',
    refreshGrid() {}, inCollectionView: () => false, collectionStatus() {},
    collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0 || i.wish),
    renderAccountAvatar() {}, renderCollAccount() {}, rerenderCollection() {}, loadCollectionPrices: async () => {},
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
    collectionUi: { failed: new Set(), progress: '', pricesState: 'ready', filter: { game: '', series: '' } }
  });
  vm.runInContext([
    'let syncState=null;',
    between(uiSource, 'const inAppBrowser', 'const SYNC_HINT_ADDS'),
    between(uiSource, 'function persistCollection', '// 舊 ☆ 清單只在'),
    between(uiSource, '// 把 items 寫回三個既有 localStorage 鍵', '// 舊資料搬移'),
    between(uiSource, '// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
  ].join('\n'), sandbox);

  // Seed syncState with T0
  sandbox.T0 = T0;
  vm.runInContext(`syncState={code:CS.generateSyncCode(),revision:4,dirty:false,records:{'ygo-1':[syncSig(syncAllItems()[0]),T0,0]}};saveSync()`, sandbox);
  syncCalls = 0;

  // Explicit replace of printingId (same card, same pack, same quantity, everything else identical)
  const currentItems = vm.runInContext('syncAllItems()', sandbox);
  const replaced = CS.planImport(currentItems, [{ ...currentItems[0], printingId: '901-se' }], true);
  sandbox.commitItems(replaced.items);
  assert.equal(sandbox.watchlistMeta['ygo-1'].printingId, '901-se');
  assert.equal(vm.runInContext('syncState.dirty', sandbox), true, 'changing only printingId must mark dirty');
  assert.ok(vm.runInContext("syncState.records['ygo-1'][1]", sandbox) > T0, 'changing only printingId must bump updatedAt');
  assert.ok(syncCalls > 0, 'changing only printingId schedules sync');

  // Legacy upgrade without user edit: old signature without printingId must NOT trigger fake dirty on reload
  const oldSigNoPrinting = vm.runInContext(`syncSig({...syncAllItems()[0],printingId:''})`, sandbox);
  storage.set('cardscope-sync', JSON.stringify({ code: vm.runInContext('syncState.code', sandbox), revision: 5, dirty: false, records: { 'ygo-1': [oldSigNoPrinting, T0, 0] } }));
  syncCalls = 0;
  delete sandbox.watchlistMeta['ygo-1'].printingAt; // 舊前端留下的編號沒有選擇時間
  vm.runInContext('syncState=readSyncState();persistCollection()', sandbox);
  assert.equal(vm.runInContext('syncState.dirty', sandbox), false, 'upgrading from pre-printingId signature must not cause fake updates');
  assert.equal(vm.runInContext("syncState.records['ygo-1'][1]", sandbox), T0, 'upgrade keeps original timestamp');
});

// 4. 伺服器相容守門 + 項目 34：舊分頁衝突暫緩（HTTP 422）不破壞雲端，重新載入新版保留未同步修改並完成合併同步。
test('item 34 & server compatibility guard: legacy push missing printingId gets 422, reload onto new build preserves local edits and merges cleanly', async () => {
  const rows = new Map();
  const ctrl = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'svc-key' }),
    now: () => Date.now(),
    supabaseFetch: async (path, opts = {}) => {
      const url = new URL(path, 'https://ip2.example.test');
      const hash = (url.searchParams.get('sync_key_hash') || '').replace(/^eq\./, '');
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (method === 'GET') return rows.has(hash) ? [structuredClone(rows.get(hash))] : [];
      if (method === 'POST') {
        if (rows.has(body.sync_key_hash)) throw new Error('SUPABASE_409');
        rows.set(body.sync_key_hash, { items: structuredClone(body.items), revision: body.revision, updated_at: body.updated_at });
        return [];
      }
      if (method === 'PATCH') {
        const expected = Number((url.searchParams.get('revision') || '').replace(/^eq\./, ''));
        const row = rows.get(hash);
        if (!row || row.revision !== expected) return [];
        row.items = structuredClone(body.items);
        row.revision = body.revision;
        row.updated_at = body.updated_at;
        return [{ revision: row.revision }];
      }
      if (method === 'DELETE') { rows.delete(hash); return []; }
      return [];
    }
  });

  const code = CS.generateSyncCode();
  const push = (revision, items) => ctrl.handleSync({ action: 'push', readBody: async () => ({ code, revision, items }) });
  const pull = () => ctrl.handleSync({ action: 'pull', readBody: async () => ({ code }) });

  // Seed cloud revision 1 with Yu-Gi-Oh printingId 59991
  const seed = await push(0, [{
    id: 'yugioh-ygoprodeck-10000', canonicalId: 'yugioh-ygoprodeck-10000', favorite: false, quantity: 1,
    condition: '', finish: '', note: '', game: 'yugioh', region: 'JP', seriesId: 'igas',
    printingId: '59991', refJpy: 7777, refDate: '2026-12-27', cost: 444, updatedAt: T(1)
  }]);
  assert.equal(seed.status, 200);
  assert.equal(seed.body.data.revision, 1);

  // Legacy tab edits refJpy to 8888 and adds another card, but omits printingId -> server MUST block with 422
  const legacyPush = await push(1, [
    {
      id: 'yugioh-ygoprodeck-10000', canonicalId: 'yugioh-ygoprodeck-10000', favorite: false, quantity: 1,
      condition: '', finish: '', note: '', game: 'yugioh', region: 'JP', seriesId: 'igas',
      refJpy: 8888, refDate: '2026-12-28', cost: 444, updatedAt: T(2)
    },
    {
      id: 'pokemon-1', canonicalId: 'pokemon-1', favorite: false, quantity: 2,
      condition: '', finish: '', note: '手機新加', updatedAt: T(2)
    }
  ]);
  assert.equal(legacyPush.status, 422, 'server refuses legacy push that would strip printingId');
  const afterBlocked = await pull();
  assert.equal(afterBlocked.body.data.revision, 1, 'cloud revision unchanged after 422');
  assert.equal(afterBlocked.body.data.items[0].printingId, '59991', 'cloud printingId intact');
  assert.equal(afterBlocked.body.data.items[0].refJpy, 7777, 'cloud refJpy intact');

  // After user reloads onto new frontend: mergeSync merges local unsynced edits (refJpy 8888 + pokemon-1) with cloud (printingId 59991)
  const localUnsynced = [
    {
      id: 'yugioh-ygoprodeck-10000', canonicalId: 'yugioh-ygoprodeck-10000', favorite: false, quantity: 1,
      condition: '', finish: '', note: '', game: 'yugioh', region: 'JP', seriesId: 'igas',
      refJpy: 8888, refDate: '2026-12-28', cost: 444, updatedAt: T(2)
    },
    {
      id: 'pokemon-1', canonicalId: 'pokemon-1', favorite: false, quantity: 2,
      condition: '', finish: '', note: '手機新加', updatedAt: T(2)
    }
  ];
  const merged = CS.mergeSync(localUnsynced, afterBlocked.body.data.items);
  const mergedBA = CS.mergeSync(afterBlocked.body.data.items, localUnsynced);
  assert.deepEqual(merged, mergedBA, 'mergeSync remains commutative');
  const mergedYgo = merged.find(e => e.id === 'yugioh-ygoprodeck-10000');
  assert.equal(mergedYgo.printingId, '59991', 'inherits cloud printingId');
  assert.equal(mergedYgo.refJpy, 8888, 'nobody picked this printing, so the newer unsynced amount wins');
  assert.deepEqual(CS.droppedPrices(localUnsynced, afterBlocked.body.data.items, merged), [], 'nothing typed was dropped');
  assert.equal(merged.find(e => e.id === 'pokemon-1')?.quantity, 2, 'preserves local unsynced new card');

  const recoveredPush = await push(1, merged);
  assert.equal(recoveredPush.status, 200, 'reloaded new client pushes merged data cleanly');
  const finalCloud = await pull();
  assert.equal(finalCloud.body.data.revision, 2);
  assert.equal(finalCloud.body.data.items.find(e => e.id === 'yugioh-ygoprodeck-10000')?.printingId, '59991');
  assert.equal(finalCloud.body.data.items.find(e => e.id === 'yugioh-ygoprodeck-10000')?.refJpy, 8888);
  assert.equal(finalCloud.body.data.items.find(e => e.id === 'pokemon-1')?.quantity, 2);

  // Explicit deletion (tombstone) of a card with printingId is still allowed
  const deletedPush = await push(2, [
    { id: 'yugioh-ygoprodeck-10000', deleted: true, updatedAt: T(3) },
    finalCloud.body.data.items.find(e => e.id === 'pokemon-1')
  ]);
  assert.equal(deletedPush.status, 200, 'deleting a card with printingId via tombstone is allowed');
});

// 5. 匯入預覽衝突 UI 與使用者確認/切換印刷流程
test('import preview UI reports unmerged conflicts with resolution options and respects keep vs incoming choice', async () => {
  const watchlist = { 'ygo-1': 1 };
  const watchlistMeta = {
    'ygo-1': {
      id: 'ygo-1', canonicalId: 'ygo-1', game: 'yugioh', region: 'JP', seriesId: 'alin',
      printingId: '901', rarity: 'N', officialCardNumber: 'ALIN-JP001', note: '原 N 版', v: 1
    }
  };
  const statuses = [];
  const sandbox = vm.createContext({
    CS, watchlist, watchlistMeta, t, e: esc, $: () => null, confirm: () => true,
    collectionUi: { failed: new Set(), progress: '', prices: {}, priceMeta: null, pricesState: 'ready', pending: null, showSeries: false, filter: { game: '', series: '', list: '' } },
    collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0 || i.wish),
    collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    cardForWatch: id => watchlistMeta[id] ? { ...watchlistMeta[id], __watchlistSnapshot: true } : null,
    name: c => c.nameZh || c.id,
    collectionStatus: msg => statuses.push(msg),
    persistCollection: () => true, refreshGrid: () => {}, renderCollectionExtras: () => {},
    rerenderCollection: () => {}, resolveCollection: async () => false, loadCollectionPrices: async () => {}, loadSeriesTotals: async () => {},
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw'])
  });
  vm.runInContext([
    between(uiSource, '// 匯入預覽：確認前不動既有收藏。', 'function refreshGrid'),
    between(uiSource, '// 把 items 寫回三個既有 localStorage 鍵', '// 舊資料搬移'),
    between(uiSource, 'async function confirmCollectionImport', '// 側板的欄位')
  ].join('\n'), sandbox);

  const backupFile = JSON.stringify(CS.exportBackup([
    {
      id: 'ygo-1', canonicalId: 'ygo-1', favorite: false, quantity: 2, condition: 'NM', finish: '',
      note: '備份 SE 版', game: 'yugioh', region: 'JP', seriesId: 'alin', printingId: '901-se',
      refJpy: 7777, refDate: '2026-12-27', cost: 444
    },
    {
      id: 'pk-2', canonicalId: 'pk-2', favorite: false, quantity: 1, condition: '', finish: '',
      note: '新卡', game: 'pokemon', region: 'JP', seriesId: 'sv2a'
    }
  ]));
  const parsed = CS.parseImport(backupFile);
  sandbox.collectionUi.pending = { parsed, fileName: 'backup.json', replace: false };

  // Default preview: shows unmerged count and per-entry selector
  const html = sandbox.importPreviewHtml();
  assert.match(html, /未合併 1 筆/);
  assert.match(html, /data-coll-conflict="ygo-1"/);
  assert.match(html, /保留目前這筆（不合併）/);
  assert.match(html, /改用匯入檔這筆（取代原印刷與價格）/);

  // Confirm with default (keep existing): pk-2 added, ygo-1 untouched (no cross-filled refJpy/cost)
  await sandbox.confirmCollectionImport();
  assert.equal(watchlist['pk-2'], 1);
  assert.equal(watchlistMeta['ygo-1'].printingId, '901');
  assert.equal(watchlistMeta['ygo-1'].refJpy, undefined);
  assert.equal(watchlistMeta['ygo-1'].cost, undefined);
  assert.match(statuses.at(-1), /未合併 1 筆/);

  // Now re-import and explicitly choose 'incoming' for ygo-1 -> cleanly replaces whole entry
  sandbox.collectionUi.pending = { parsed, fileName: 'backup.json', replace: false, conflictChoices: { 'ygo-1': 'incoming' } };
  const htmlPicked = sandbox.importPreviewHtml();
  assert.match(htmlPicked, /其中 1 筆改用匯入檔/);
  await sandbox.confirmCollectionImport();
  assert.equal(watchlistMeta['ygo-1'].printingId, '901-se');
  assert.equal(watchlistMeta['ygo-1'].refJpy, 7777);
  assert.equal(watchlistMeta['ygo-1'].cost, 444);
  assert.equal(watchlist['ygo-1'], 2);
});

// 6. 往返測試：改前資料 → 改後讀寫 → 退回舊畫面（相容伺服器）再同步 → 重載新版恢復（手機＋電腦零遺失）
test('round-trip: pre-change data -> new read/write/sync -> rollback UI with compatible server -> reload new UI preserves all edits across phone and desktop', async () => {
  const rows = new Map();
  let clock = Date.now() - 3600000;
  const ctrl = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'svc-key' }),
    now: () => clock,
    supabaseFetch: async (path, opts = {}) => {
      const url = new URL(path, 'https://ip2.example.test');
      const hash = (url.searchParams.get('sync_key_hash') || '').replace(/^eq\./, '');
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (method === 'GET') return rows.has(hash) ? [structuredClone(rows.get(hash))] : [];
      if (method === 'POST') {
        if (rows.has(body.sync_key_hash)) throw new Error('SUPABASE_409');
        rows.set(body.sync_key_hash, { items: structuredClone(body.items), revision: body.revision, updated_at: body.updated_at });
        return [];
      }
      if (method === 'PATCH') {
        const expected = Number((url.searchParams.get('revision') || '').replace(/^eq\./, ''));
        const row = rows.get(hash);
        if (!row || row.revision !== expected) return [];
        row.items = structuredClone(body.items);
        row.revision = body.revision;
        row.updated_at = body.updated_at;
        return [{ revision: row.revision }];
      }
      if (method === 'DELETE') { rows.delete(hash); return []; }
      return [];
    }
  });

  const serverFetch = async (url, { body } = {}) => {
    const action = String(url).split('/').pop();
    const res = await ctrl.handleSync({ action, readBody: async () => JSON.parse(body) });
    return { status: res.status, ok: res.status < 300, json: async () => res.body };
  };

  function makeNewDevice(storage = new Map()) {
    const watchlist = JSON.parse(storage.get('cardscope-watchlist') || '{}');
    const watchlistMeta = JSON.parse(storage.get('cardscope-watchlist-meta') || '{}');
    const timers = new Map();
    let nextTimer = 1;
    const sandbox = vm.createContext({
      CS, watchlist, watchlistMeta, e: esc, t, $: () => null, window: { crypto: globalThis.crypto },
      crypto: globalThis.crypto, TextEncoder, Uint8Array, btoa, URLSearchParams, console,
      location: { origin: 'https://cardseektcg.com', pathname: '/', search: '', hash: '' },
      history: { replaceState() {} }, navigator: { onLine: true }, AbortController,
      localStorage: { removeItem: k => storage.delete(k) },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { addEventListener() {}, visibilityState: 'visible' },
      uiLocal: { get: (k, fb) => storage.get(k) || fb, set: (k, v) => { storage.set(k, v); return true; } },
      setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
      clearTimeout: id => timers.delete(id),
      Date: class extends Date { static now() { return clock; } },
      fetch: serverFetch,
      SYNC_CHEVRON: '', refreshGrid() {}, inCollectionView: () => false, collectionStatus() {},
      collectionUi: { failed: new Set(), progress: '', prices: {}, pricesState: 'ready', filter: { game: '', series: '' } },
      resolveCollection: async () => false, loadCollectionPrices: async () => {}, rerenderCollection() {},
      renderAccountAvatar() {}, renderCollAccount() {}, TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
      collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
      collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0 || i.wish)
    });
    vm.runInContext([
      'let syncState=null;',
      between(uiSource, 'const inAppBrowser', 'const SYNC_HINT_ADDS'),
      between(uiSource, 'function persistCollection', '// 舊 ☆ 清單只在'),
      between(uiSource, '// 把 items 寫回三個既有 localStorage 鍵', '// 舊資料搬移'),
      between(uiSource, 'function importConflictSummary', '\n}\n') + '\n}',
      between(uiSource, '// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
    ].join('\n'), sandbox);
    return {
      storage, watchlist, watchlistMeta, sandbox, timers,
      run: code => vm.runInContext(code, sandbox),
      async sync() { clock += 1000; await vm.runInContext('syncNow()', sandbox); while (vm.runInContext('syncUi.busy', sandbox)) await new Promise(r => setImmediate(r)); }
    };
  }

  // Phase 1: Pre-change data (old localStorage with Yu-Gi-Oh printingId + Pokemon card + old sync signature)
  const phoneStorage = new Map([
    ['cardscope-watchlist', JSON.stringify({ 'ygo-10000': 1, 'pk-1': 2 })],
    ['cardscope-watchlist-meta', JSON.stringify({
      'ygo-10000': { id: 'ygo-10000', canonicalId: 'ygo-10000', game: 'yugioh', region: 'JP', seriesId: 'igas', printingId: '59991', refJpy: 7777, refDate: '2026-12-27', cost: 444, v: 1 },
      'pk-1': { id: 'pk-1', canonicalId: 'pk-1', game: 'pokemon', region: 'TW', seriesId: 'm6', note: '台版', v: 1 }
    })]
  ]);

  // Phase 2: New frontend reads pre-change data, starts sync, writes printingId to cloud
  const phoneNew = makeNewDevice(phoneStorage);
  await phoneNew.run('startSync("")');
  const syncCode = phoneNew.run('syncState.code');
  const pullRes1 = await ctrl.handleSync({ action: 'pull', readBody: async () => ({ code: syncCode }) });
  assert.equal(pullRes1.body.data.revision, 1);
  assert.equal(pullRes1.body.data.items.find(i => i.id === 'ygo-10000')?.printingId, '59991');

  // Desktop joins on new build, switches printingId from 59991 -> 59992, pushes revision 2
  const desktopStorage = new Map();
  const desktopNew = makeNewDevice(desktopStorage);
  await desktopNew.run(`startSync(${JSON.stringify(syncCode)})`);
  await desktopNew.sync();
  assert.equal(desktopNew.watchlistMeta['ygo-10000'].printingId, '59991');

  clock += 2000;
  Object.assign(desktopNew.watchlistMeta['ygo-10000'], { printingId: '59992', printingAt: new Date(clock).toISOString() });
  desktopNew.run('persistCollection()');
  await desktopNew.sync();
  const pullRes2 = await ctrl.handleSync({ action: 'pull', readBody: async () => ({ code: syncCode }) });
  assert.equal(pullRes2.body.data.revision, 2);
  assert.equal(pullRes2.body.data.items.find(i => i.id === 'ygo-10000')?.printingId, '59992');

  // Phone syncs and receives 59992
  await phoneNew.sync();
  assert.equal(phoneNew.watchlistMeta['ygo-10000'].printingId, '59992');

  // Phase 3: Rollback UI (simulated old frontend that strips printingId on pull/push) talking to compatible server
  // First verify non-printingId account works 100% normally on rolled-back UI
  const plainCode = CS.generateSyncCode();
  const plainPush1 = await ctrl.handleSync({
    action: 'push',
    readBody: async () => ({ code: plainCode, revision: 0, items: [{ id: 'pk-plain', canonicalId: '', favorite: false, quantity: 1, condition: '', finish: '', note: '', updatedAt: T(1) }] })
  });
  assert.equal(plainPush1.status, 200);
  const plainPush2 = await ctrl.handleSync({
    action: 'push',
    readBody: async () => ({ code: plainCode, revision: 1, items: [{ id: 'pk-plain', canonicalId: '', favorite: false, quantity: 3, condition: '', finish: '', note: '回退後修改', updatedAt: T(2) }] })
  });
  assert.equal(plainPush2.status, 200, 'rolled-back UI still syncs collections without printingId');

  // Now simulate phone AND desktop running rolled-back UI on the Yu-Gi-Oh account:
  // Legacy UI pulls cloud revision 2 (sees all cards without losing any card, strips printingId from local meta)
  const legacyPull = await ctrl.handleSync({ action: 'pull', readBody: async () => ({ code: syncCode }) });
  assert.equal(legacyPull.status, 200);
  assert.deepEqual(legacyPull.body.data.items.map(i => i.id).sort(), ['pk-1', 'ygo-10000'], 'rolled-back UI loses zero cards on pull');

  // Phone legacy tab modifies ygo-10000 refJpy -> 8888 and adds phone-card (stripped printingId in localStorage, dirty=true)
  clock += 3000;
  const phoneEditTime = clock;
  const phoneMetaLegacy = JSON.parse(phoneStorage.get('cardscope-watchlist-meta'));
  delete phoneMetaLegacy['ygo-10000'].printingId; // legacy applyItems dropped printingId
  phoneMetaLegacy['ygo-10000'].refJpy = 8888;
  phoneMetaLegacy['ygo-10000'].refDate = '2026-12-28';
  phoneMetaLegacy['phone-card'] = { id: 'phone-card', canonicalId: 'phone-card', note: '手機未同步修改', v: 1 };
  const phoneWatchLegacy = JSON.parse(phoneStorage.get('cardscope-watchlist'));
  phoneWatchLegacy['phone-card'] = 2;
  phoneStorage.set('cardscope-watchlist', JSON.stringify(phoneWatchLegacy));
  phoneStorage.set('cardscope-watchlist-meta', JSON.stringify(phoneMetaLegacy));
  const phoneSyncLegacy = JSON.parse(phoneStorage.get('cardscope-sync'));
  phoneSyncLegacy.dirty = true;
  phoneSyncLegacy.records['ygo-10000'] = ['legacy-sig-edited', phoneEditTime, 0];
  phoneSyncLegacy.records['phone-card'] = ['legacy-sig-phone', phoneEditTime, 0];
  phoneStorage.set('cardscope-sync', JSON.stringify(phoneSyncLegacy));

  // Phone legacy push hits server guard -> 422, cloud printingId 59992 untouched!
  const legacyPhonePush = await ctrl.handleSync({
    action: 'push',
    readBody: async () => ({
      code: syncCode,
      revision: 2,
      items: [
        { id: 'ygo-10000', canonicalId: 'ygo-10000', favorite: false, quantity: 1, condition: '', finish: '', note: '', game: 'yugioh', region: 'JP', seriesId: 'igas', refJpy: 8888, refDate: '2026-12-28', cost: 444, updatedAt: new Date(phoneEditTime).toISOString() },
        { id: 'pk-1', canonicalId: 'pk-1', favorite: false, quantity: 2, condition: '', finish: '', note: '台版', game: 'pokemon', region: 'TW', seriesId: 'm6', updatedAt: new Date(phoneSyncLegacy.records['pk-1'][1]).toISOString() },
        { id: 'phone-card', canonicalId: 'phone-card', favorite: false, quantity: 2, condition: '', finish: '', note: '手機未同步修改', updatedAt: new Date(phoneEditTime).toISOString() }
      ]
    })
  });
  assert.equal(legacyPhonePush.status, 422, 'compatible server guards cloud printingId against rolled-back UI push');

  // Desktop legacy tab separately adds desktop-card (also stripped printingId, dirty=true)
  clock += 3000;
  const desktopEditTime = clock;
  const deskMetaLegacy = JSON.parse(desktopStorage.get('cardscope-watchlist-meta'));
  delete deskMetaLegacy['ygo-10000'].printingId;
  deskMetaLegacy['desktop-card'] = { id: 'desktop-card', canonicalId: 'desktop-card', note: '電腦未同步修改', v: 1 };
  const deskWatchLegacy = JSON.parse(desktopStorage.get('cardscope-watchlist'));
  deskWatchLegacy['desktop-card'] = 3;
  desktopStorage.set('cardscope-watchlist', JSON.stringify(deskWatchLegacy));
  desktopStorage.set('cardscope-watchlist-meta', JSON.stringify(deskMetaLegacy));
  const deskSyncLegacy = JSON.parse(desktopStorage.get('cardscope-sync'));
  deskSyncLegacy.dirty = true;
  deskSyncLegacy.records['desktop-card'] = ['legacy-sig-desk', desktopEditTime, 0];
  desktopStorage.set('cardscope-sync', JSON.stringify(deskSyncLegacy));

  // Phase 4: Both phone and desktop reload onto new frontend!
  const phoneReloaded = makeNewDevice(phoneStorage);
  assert.equal(phoneReloaded.watchlistMeta['ygo-10000'].refJpy, 8888, 'phone reload keeps unsynced refJpy');
  assert.equal(phoneReloaded.watchlist['phone-card'], 2, 'phone reload keeps unsynced new card');
  assert.equal(phoneReloaded.run('syncState.dirty'), true, 'phone reload keeps dirty flag');
  await phoneReloaded.sync();
  assert.equal(phoneReloaded.run('syncUi.status'), 'ok');
  assert.equal(phoneReloaded.watchlistMeta['ygo-10000'].printingId, '59992', 'phone recovered cloud printingId');
  assert.equal(phoneReloaded.watchlistMeta['ygo-10000'].refJpy, 8888, 'phone kept refJpy after recovery sync');

  const desktopReloaded = makeNewDevice(desktopStorage);
  assert.equal(desktopReloaded.watchlist['desktop-card'], 3, 'desktop reload keeps unsynced new card');
  assert.equal(desktopReloaded.run('syncState.dirty'), true, 'desktop reload keeps dirty flag');
  await desktopReloaded.sync();
  assert.equal(desktopReloaded.run('syncUi.status'), 'ok');
  assert.equal(desktopReloaded.watchlistMeta['ygo-10000'].printingId, '59992', 'desktop kept cloud printingId');
  assert.equal(desktopReloaded.watchlistMeta['ygo-10000'].refJpy, 8888, 'desktop received phone refJpy edit');
  assert.equal(desktopReloaded.watchlist['phone-card'], 2, 'desktop received phone new card');
  assert.equal(desktopReloaded.watchlist['desktop-card'], 3, 'desktop kept its own new card');

  // Phone pulls once more -> both devices fully converged with zero data loss
  await phoneReloaded.sync();
  assert.equal(phoneReloaded.watchlist['desktop-card'], 3);
  assert.equal(phoneReloaded.watchlist['phone-card'], 2);
  assert.equal(phoneReloaded.watchlist['pk-1'], 2);
  assert.equal(phoneReloaded.watchlistMeta['ygo-10000'].printingId, '59992');
  assert.equal(phoneReloaded.watchlistMeta['ygo-10000'].refJpy, 8888);
});

// 7. 阻擋點 #1：整份推送省略雲端既有活卡（無墓碑）不可刪除雲端卡片；明確帶墓碑才刪除。
test('blocker #1: omitting cloud live entries without tombstones (e.g. items: []) cannot delete cloud cards; explicit tombstones still delete', async () => {
  const rows = new Map();
  const ctrl = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'svc-key' }),
    now: () => Date.now(),
    supabaseFetch: async (path, opts = {}) => {
      const url = new URL(path, 'https://ip2.example.test');
      const hash = (url.searchParams.get('sync_key_hash') || '').replace(/^eq\./, '');
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (method === 'GET') return rows.has(hash) ? [structuredClone(rows.get(hash))] : [];
      if (method === 'POST') {
        if (rows.has(body.sync_key_hash)) throw new Error('SUPABASE_409');
        rows.set(body.sync_key_hash, { items: structuredClone(body.items), revision: body.revision, updated_at: body.updated_at });
        return [];
      }
      if (method === 'PATCH') {
        const expected = Number((url.searchParams.get('revision') || '').replace(/^eq\./, ''));
        const row = rows.get(hash);
        if (!row || row.revision !== expected) return [];
        row.items = structuredClone(body.items);
        row.revision = body.revision;
        row.updated_at = body.updated_at;
        return [{ revision: row.revision }];
      }
      if (method === 'DELETE') { rows.delete(hash); return []; }
      return [];
    }
  });

  // Case A: Cloud has a Yu-Gi-Oh card with printingId + a plain card -> pushing items: [] at valid revision 1 MUST be blocked with 422
  const codeA = CS.generateSyncCode();
  const pushA = (revision, items) => ctrl.handleSync({ action: 'push', readBody: async () => ({ code: codeA, revision, items }) });
  const pullA = () => ctrl.handleSync({ action: 'pull', readBody: async () => ({ code: codeA }) });

  const seedA = await pushA(0, [
    {
      id: 'yugioh-ygoprodeck-10000', canonicalId: 'yugioh-ygoprodeck-10000', favorite: false, quantity: 1,
      condition: '', finish: '', note: '原卡', game: 'yugioh', region: 'JP', seriesId: 'igas',
      printingId: '59991', refJpy: 7777, refDate: '2026-12-27', cost: 444, updatedAt: T(1)
    },
    {
      id: 'pokemon-1', canonicalId: 'pokemon-1', favorite: false, quantity: 2,
      condition: '', finish: '', note: '寶可夢', updatedAt: T(1)
    }
  ]);
  assert.equal(seedA.status, 200);
  assert.equal(seedA.body.data.revision, 1);

  const emptyPushA = await pushA(1, []);
  assert.equal(emptyPushA.status, 422, 'omitting printingId card with items: [] must return 422');
  assert.equal(emptyPushA.body.code, 'SYNC_PRINTING_CONFLICT');
  const afterEmptyA = await pullA();
  assert.equal(afterEmptyA.body.data.revision, 1, 'revision unchanged after blocked empty push');
  assert.equal(afterEmptyA.body.data.items.length, 2, 'neither cloud card was deleted');
  assert.equal(afterEmptyA.body.data.items.find(i => i.id === 'yugioh-ygoprodeck-10000')?.printingId, '59991');

  // Explicit tombstone deletion of the printingId card still works cleanly
  const delA = await pushA(1, [
    { id: 'yugioh-ygoprodeck-10000', deleted: true, updatedAt: T(5) },
    afterEmptyA.body.data.items.find(i => i.id === 'pokemon-1')
  ]);
  assert.equal(delA.status, 200);
  assert.equal(delA.body.data.revision, 2);
  const afterDelA = await pullA();
  assert.equal(afterDelA.body.data.items.find(i => i.id === 'yugioh-ygoprodeck-10000')?.deleted, true);
  assert.equal(afterDelA.body.data.items.find(i => i.id === 'pokemon-1')?.quantity, 2);

  // Case B: Cloud has only plain live cards (no printingId) -> pushing items: [] without tombstones must preserve existing live cards
  const codeB = CS.generateSyncCode();
  const pushB = (revision, items) => ctrl.handleSync({ action: 'push', readBody: async () => ({ code: codeB, revision, items }) });
  const pullB = () => ctrl.handleSync({ action: 'pull', readBody: async () => ({ code: codeB }) });
  assert.equal((await pushB(0, [{
    id: 'pokemon-keep', canonicalId: 'pokemon-keep', favorite: false, quantity: 3,
    condition: 'NM', finish: '', note: '不可靜默刪除', updatedAt: T(1)
  }])).status, 200);
  const emptyPushB = await pushB(1, []);
  assert.equal(emptyPushB.status, 200);
  const afterEmptyB = await pullB();
  assert.equal(afterEmptyB.body.data.items.find(i => i.id === 'pokemon-keep')?.quantity, 3, 'omitted plain live card is preserved instead of silently deleted');
  // Explicit tombstone deletes plain card as expected
  assert.equal((await pushB(2, [{ id: 'pokemon-keep', deleted: true, updatedAt: T(6) }])).status, 200);
  assert.equal((await pullB()).body.data.items.find(i => i.id === 'pokemon-keep')?.deleted, true);
});

// 8. 阻擋點 #2：明確跨印刷切換（switchCollectionPrinting）必須確認並清除舊版 refJpy/refDate/cost，即時重算估值；未確認初選保留原紀錄。
test('blocker #2: switchCollectionPrinting confirms and clears old refJpy/refDate/cost on cross-printing switch and recalculates valuation, while initial confirmation keeps them', () => {
  const card = {
    id: 'ygo-10000', canonicalId: 'ygo-10000', game: 'yugioh', nameZh: '萬物創世龍',
    printings: [
      { id: 59991, cardId: 'ygo-10000', region: 'JP', seriesId: 'igas', localCardNumber: 'IGAS-JP000', rarity: '10000SE' },
      { id: 59992, cardId: 'ygo-10000', region: 'US', seriesId: 'blar', localCardNumber: 'BLAR-EN10K', rarity: 'Starlight Rare' }
    ]
  };
  const watchlist = { 'ygo-10000': 1 };
  const watchlistMeta = {
    'ygo-10000': {
      id: 'ygo-10000', canonicalId: 'ygo-10000', game: 'yugioh', region: 'JP', seriesId: 'igas',
      printingId: '59991', refJpy: 8888, refDate: '2026-12-27', cost: 555, note: '保留備註', v: 1
    }
  };
  let confirmCalls = 0, confirmReply = false, valueRefreshes = 0, priceLoads = 0;
  const sandbox = vm.createContext({
    CS, watchlist, watchlistMeta, t, e: esc, $: () => null, window: {},
    confirm: msg => { confirmCalls++; assert.match(msg, /我的參考價.*購入成本/); return confirmReply; },
    collectionUi: { failed: new Set(), progress: '', prices: { 'ygo-10000': [{ provider: 'tcgplayer', variant: 'normal', currency: 'USD', amount: 100, amountTwd: 3200, snapshotDate: '2026-12-27' }] }, priceMeta: null, pricesState: 'ready', filter: { game: '', series: '', list: '' } },
    collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    collectionStatus: () => {}, persistCollection: () => true, refreshGrid: () => {},
    refreshCollectionValue: () => { valueRefreshes++; },
    loadCollectionPrices: () => { priceLoads++; },
    inCollectionView: () => true,
    shopMain: {}, shopEst: () => 0, shopBlocked: () => false, jpyRate: 0.2,
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
    cardGameId: c => c?.game?.id || c?.game || '', image: () => '', wallPrinting: c => c?.printings?.[0] || null,
    activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '',
    watchQuantity: id => watchlist[id] || 0, isWish: () => false
  });
  vm.runInContext([
    uiSource.slice(uiSource.indexOf('let shopMain=null'), uiSource.indexOf('// 詳細頁卡名下方的價格列')),
    between(uiSource, 'function cardSnapshot', 'function persistCollection'),
    between(uiSource, 'function collectionValuation', 'function reasonText'),
    between(uiSource, 'function confirmCollectionPrinting', 'function openCollection')
  ].join('\n'), sandbox);

  // Before switch: cost=555 and mine=8888 are counted
  const beforeVal = sandbox.collectionValuation('');
  assert.equal(beforeVal.cost.total, 555);
  assert.equal(beforeVal.mine.jpy, 8888);

  // Cancel switch -> nothing changes
  const switchedCard = { ...card, __printing: card.printings[1] };
  assert.equal(sandbox.switchCollectionPrinting('ygo-10000', switchedCard), false);
  assert.equal(confirmCalls, 1);
  assert.equal(watchlistMeta['ygo-10000'].printingId, '59991');
  assert.equal(watchlistMeta['ygo-10000'].refJpy, 8888);
  assert.equal(watchlistMeta['ygo-10000'].cost, 555);

  // Confirm switch JP/59991 -> US/59992 -> clears old refJpy, refDate, cost; keeps note; triggers price & valuation refresh
  confirmReply = true;
  assert.equal(sandbox.switchCollectionPrinting('ygo-10000', switchedCard), true);
  assert.equal(confirmCalls, 2);
  assert.equal(watchlistMeta['ygo-10000'].printingId, '59992');
  assert.equal(watchlistMeta['ygo-10000'].region, 'US');
  assert.equal(watchlistMeta['ygo-10000'].refJpy, undefined, 'old refJpy cleared on cross-printing switch');
  assert.equal(watchlistMeta['ygo-10000'].refDate, undefined, 'old refDate cleared on cross-printing switch');
  assert.equal(watchlistMeta['ygo-10000'].cost, undefined, 'old cost cleared on cross-printing switch');
  assert.equal(watchlistMeta['ygo-10000'].note, '保留備註');
  assert.equal('ygo-10000' in sandbox.collectionUi.prices, false, 'stale price cache dropped');
  assert.ok(valueRefreshes >= 1, 'valuation UI refreshed immediately');
  assert.ok(priceLoads >= 1, 'platform prices reloaded in collection view');
  const afterVal = sandbox.collectionValuation('');
  assert.equal(afterVal.cost.total, 0, 'cost total recalculated to 0 after switch');
  assert.equal(afterVal.mine.jpy, 0, 'my reference price total recalculated to 0 after switch');

  // Initial confirmation for an unconfirmed legacy entry (no prior printingId) MUST NOT ask/clear refJpy or cost
  watchlistMeta['ygo-10000'] = {
    id: 'ygo-10000', canonicalId: 'ygo-10000', game: 'yugioh', region: 'US', seriesId: 'blar',
    printingUnconfirmed: true, refJpy: 3333, refDate: '2026-12-27', cost: 222, v: 1
  };
  confirmCalls = 0;
  assert.equal(sandbox.switchCollectionPrinting('ygo-10000', switchedCard), true);
  assert.equal(confirmCalls, 0, 'initial printing confirmation does not trigger cross-printing clear dialog');
  assert.equal(watchlistMeta['ygo-10000'].printingId, '59992');
  assert.equal(watchlistMeta['ygo-10000'].printingUnconfirmed, undefined);
  assert.equal(watchlistMeta['ygo-10000'].refJpy, 3333, 'initial confirmation preserves user refJpy');
  assert.equal(watchlistMeta['ygo-10000'].cost, 222, 'initial confirmation preserves user cost');
});

// 9. 阻擋點 #3：新版端遇到持續 422（跨區無編號與雲端衝突）時停止自動重試，保留本機草稿與 dirty=true。
test('blocker #3: persistent 422 stops 60s automatic retry timer while preserving unsynced local draft and dirty=true', async () => {
  const rows = new Map();
  let clock = Date.now() - 3600000;
  const ctrl = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'svc-key' }),
    now: () => clock,
    supabaseFetch: async (path, opts = {}) => {
      const url = new URL(path, 'https://ip2.example.test');
      const hash = (url.searchParams.get('sync_key_hash') || '').replace(/^eq\./, '');
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (method === 'GET') return rows.has(hash) ? [structuredClone(rows.get(hash))] : [];
      if (method === 'POST') {
        if (rows.has(body.sync_key_hash)) throw new Error('SUPABASE_409');
        rows.set(body.sync_key_hash, { items: structuredClone(body.items), revision: body.revision, updated_at: body.updated_at });
        return [];
      }
      if (method === 'PATCH') {
        const expected = Number((url.searchParams.get('revision') || '').replace(/^eq\./, ''));
        const row = rows.get(hash);
        if (!row || row.revision !== expected) return [];
        row.items = structuredClone(body.items);
        row.revision = body.revision;
        row.updated_at = body.updated_at;
        return [{ revision: row.revision }];
      }
      return [];
    }
  });

  const code = CS.generateSyncCode();
  const T1 = new Date(clock).toISOString();
  await ctrl.handleSync({
    action: 'push',
    readBody: async () => ({
      code, revision: 0,
      items: [{
        id: 'ygo-10000', canonicalId: 'ygo-10000', favorite: false, quantity: 1,
        condition: '', finish: '', note: '雲端 JP', game: 'yugioh', region: 'JP', seriesId: 'igas',
        printingId: '59991', updatedAt: T1
      }]
    })
  });

  const storage = new Map();
  const timers = new Map();
  let nextTimer = 1, fetchCalls = 0;
  const watchlist = { 'ygo-10000': 2 };
  const watchlistMeta = {
    'ygo-10000': { id: 'ygo-10000', canonicalId: 'ygo-10000', game: 'yugioh', region: 'US', seriesId: 'blar', note: '本機無編號 US 草稿', v: 1 }
  };
  const T2 = clock + 5000;
  storage.set('cardscope-sync', JSON.stringify({ code, revision: 1, dirty: true, records: { 'ygo-10000': ['draft-sig', T2, 0] } }));

  const sandbox = vm.createContext({
    CS, watchlist, watchlistMeta, e: esc, t, $: () => null, window: { crypto: globalThis.crypto },
    crypto: globalThis.crypto, TextEncoder, Uint8Array, btoa, URLSearchParams, console,
    location: { origin: 'https://cardseektcg.com', pathname: '/', search: '', hash: '' },
    history: { replaceState() {} }, navigator: { onLine: true }, AbortController,
    localStorage: { removeItem: k => storage.delete(k) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { addEventListener() {}, visibilityState: 'visible' },
    uiLocal: { get: (k, fb) => storage.get(k) || fb, set: (k, v) => { storage.set(k, v); return true; } },
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { fn, ms }); return id; },
    clearTimeout: id => timers.delete(id),
    Date: class extends Date { static now() { return clock + 6000; } },
    fetch: async (url, { body } = {}) => {
      fetchCalls++;
      const action = String(url).split('/').pop();
      // 新前端會自己合併掉印刷衝突，所以直接讓伺服器一直回 422，只測暫停
      const res = action === 'push' ? { status: 422, body: { error: 'x', code: 'SYNC_PRINTING_CONFLICT' } } : await ctrl.handleSync({ action, readBody: async () => JSON.parse(body) });
      return { status: res.status, ok: res.status < 300, json: async () => res.body };
    },
    SYNC_CHEVRON: '', refreshGrid() {}, inCollectionView: () => false, collectionStatus() {},
    collectionUi: { failed: new Set(), progress: '', prices: {}, pricesState: 'ready', filter: { game: '', series: '' } },
    resolveCollection: async () => false, loadCollectionPrices: async () => {}, rerenderCollection() {},
    renderAccountAvatar() {}, renderCollAccount() {}, TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
    collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
    collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0 || i.wish)
  });
  vm.runInContext([
    'let syncState=null;',
    between(uiSource, 'const inAppBrowser', 'const SYNC_HINT_ADDS'),
    between(uiSource, 'function persistCollection', '// 舊 ☆ 清單只在'),
    between(uiSource, '// 把 items 寫回三個既有 localStorage 鍵', '// 舊資料搬移'),
    between(uiSource, '// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
  ].join('\n'), sandbox);

  // Clear startup debounce timer and run syncNow explicitly
  timers.clear();
  fetchCalls = 0;
  await vm.runInContext('syncNow()', sandbox);
  assert.equal(vm.runInContext('syncUi.status', sandbox), 'error');
  assert.equal(vm.runInContext('syncUi.paused422', sandbox), true, 'marks sync paused on persistent 422');
  assert.equal(vm.runInContext('syncState.dirty', sandbox), true, 'keeps dirty=true');
  assert.equal(watchlist['ygo-10000'], 2, 'keeps unsynced local quantity');
  assert.equal(watchlistMeta['ygo-10000'].note, '本機無編號 US 草稿', 'keeps unsynced local draft');
  assert.equal(timers.size, 0, 'must NOT schedule 60s automatic retry timer on persistent 422');
  assert.match(vm.runInContext('syncStatusText()', sandbox), /已暫停自動重試/);

  // Background triggers (syncIfStale / syncSoon) must stay paused and make zero extra requests
  const callsAfterPause = fetchCalls;
  vm.runInContext('syncIfStale(); syncIfStale(true); syncSoon();', sandbox);
  assert.equal(fetchCalls, callsAfterPause, 'background triggers do not retry while paused422');
  assert.equal(timers.size, 0, 'no timers scheduled while paused422');

  // 使用者重新選好印刷＝有新的內容，恢復同步
  watchlistMeta['ygo-10000'].printingAt = new Date(clock + 7000).toISOString();
  vm.runInContext('persistCollection()', sandbox);
  assert.equal(vm.runInContext('syncUi.paused422', sandbox), false, 'picking a printing resumes sync');
  assert.equal(timers.size, 1, 'and schedules one sync');
});

// 10. 複審阻擋點 #1：已確認印刷（59992 / US-001）被無印刷編號舊 CSV 取代時，不可沿用舊 printingId 並把新價計入總值，應退回待確認。
test('r2 blocker #1: replacing confirmed printing with legacy CSV missing printingId reverts to unconfirmed without counting price until picked', async () => {
  const cardId = 'yugioh-ygoprodeck-10000';
  const card = {
    id: cardId, canonicalId: cardId, game: 'yugioh', nameEn: 'Ten Thousand Dragon',
    officialCardNumber: '10000', physicalCardIds: [cardId],
    printings: [
      { id: '59991', cardId, region: 'JP', language: 'ja', seriesId: 'jp-series', rarity: 'Ultra Rare', localCardNumber: 'JP-001' },
      { id: '59992', cardId, region: 'US', language: 'en', seriesId: 'us-series', rarity: 'Ultra Rare', localCardNumber: 'US-001' },
      { id: '59993', cardId, region: 'US', language: 'en', seriesId: 'us-series', rarity: 'Ultra Rare', localCardNumber: 'US-002' }
    ]
  };
  const legacyCsv = '\uFEFF"卡片 ID","數量","品況","版本","備註","系列 ID","遊戲","地區","購入成本","我的參考價（日圓）","我的參考價日期"\r\n'
    + `"${cardId}","3","","","imported different copy","us-series","yugioh","US","987","6543","2026-12-27"`;

  for (const mode of ['conflict-incoming', 'replace-all']) {
    const watchlist = { [cardId]: 1 };
    const watchlistMeta = {
      [cardId]: {
        id: cardId, canonicalId: cardId, game: 'yugioh', region: 'US', seriesId: 'us-series',
        officialCardNumber: 'US-001', rarity: 'Ultra Rare', printingId: '59992',
        numberChecked: true, printingChecked: true, v: 1
      }
    };
    const sandbox = vm.createContext({
      CS, watchlist, watchlistMeta, t, e: esc, $: () => null, window: {}, confirm: () => true,
      collectionUi: { failed: new Set(), progress: '', prices: { [cardId]: [{ provider: 'tcgplayer', variant: 'normal', currency: 'USD', amount: 100, amountTwd: 3200, snapshotDate: '2026-12-27' }] }, priceMeta: null, pricesState: 'ready', pending: null, showSeries: false, filter: { game: '', series: '', list: '' } },
      collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0 || i.wish),
      collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
      cardForWatch: id => watchlistMeta[id] ? { ...watchlistMeta[id], __watchlistSnapshot: true } : null,
      name: c => c.nameZh || c.id,
      collectionStatus: () => {}, persistCollection: () => true, refreshGrid: () => {},
      renderCollectionExtras: () => {}, rerenderCollection: () => {}, loadCollectionPrices: async () => {},
      loadSeriesTotals: async () => {}, refreshCollectionValue: () => {},
      loadShopMain: async () => {}, shopMain: {}, shopEst: () => 0, shopBlocked: () => false, jpyRate: 0.2,
      TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
      cardGameId: c => c?.game?.id || c?.game || '', image: () => '', wallPrinting: c => c?.printings?.[0] || null,
      activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => true,
      watchQuantity: id => watchlist[id] || 0, isWish: () => false, G: () => ({ nameZh: '遊戲王' }), rn: r => r,
      fetch: async () => ({ ok: true, status: 200, json: async () => ({ data: structuredClone(card) }) })
    });
    vm.runInContext([
      uiSource.slice(uiSource.indexOf('let shopMain=null'), uiSource.indexOf('// 詳細頁卡名下方的價格列')),
      between(uiSource, 'function cardSnapshot', 'function persistCollection'),
      between(uiSource, 'function collectionValuation', 'function reasonText'),
      between(uiSource, '// 匯入預覽：確認前不動既有收藏。', 'function refreshGrid'),
      between(uiSource, '// 把 items 寫回三個既有 localStorage 鍵', 'async function loadCollectionPrices'),
      between(uiSource, 'async function confirmCollectionImport', '// 側板的欄位'),
      between(uiSource, 'function confirmCollectionPrinting', 'function switchCollectionPrinting')
    ].join('\n'), sandbox);

    const parsed = CS.parseImport(legacyCsv);
    assert.equal(parsed.error, undefined);
    sandbox.collectionUi.pending = mode === 'conflict-incoming'
      ? { parsed, fileName: 'legacy.csv', replace: false, conflictChoices: { [cardId]: 'incoming' } }
      : { parsed, fileName: 'legacy.csv', replace: true };

    await sandbox.confirmCollectionImport();
    const after = watchlistMeta[cardId];
    assert.equal(watchlist[cardId], 3, `${mode}: applies imported quantity`);
    assert.equal(after.refJpy, 6543, `${mode}: preserves imported refJpy`);
    assert.equal(after.cost, 987, `${mode}: preserves imported cost`);
    assert.equal(after.note, 'imported different copy', `${mode}: preserves imported note`);
    assert.equal(after.printingId, undefined, `${mode}: must NOT inherit prior confirmed printingId 59992`);
    assert.equal(after.officialCardNumber, '', `${mode}: must NOT inherit prior US-001 card number`);
    assert.equal(after.printingUnconfirmed, true, `${mode}: reverts to printingUnconfirmed`);
    assert.deepEqual((after.printingChoices || []).map(c => c.printingId).sort(), ['59992', '59993'], `${mode}: keeps both US/us-series candidates`);

    const valBeforePick = sandbox.collectionValuation('');
    assert.equal(valBeforePick.counted, 0, `${mode}: platform price excluded while unconfirmed`);
    assert.equal(valBeforePick.mine.jpy, 0, `${mode}: imported refJpy 6543 must NOT be counted before printing confirmation`);
    assert.equal(valBeforePick.cost.total, 0, `${mode}: imported cost 987 must NOT be counted before printing confirmation`);

    // Once user explicitly confirms candidate 59993, printing resolves and imported prices count cleanly
    assert.equal(sandbox.confirmCollectionPrinting(cardId, '59993'), true, `${mode}: confirming candidate 59993 succeeds`);
    assert.equal(watchlistMeta[cardId].printingId, '59993');
    assert.equal(watchlistMeta[cardId].officialCardNumber, 'US-002');
    assert.equal(watchlistMeta[cardId].printingUnconfirmed, undefined);
    const valAfterPick = sandbox.collectionValuation('');
    assert.equal(valAfterPick.mine.jpy, 6543, `${mode}: refJpy counted after user confirms printing`);
    assert.equal(valAfterPick.cost.total, 987, `${mode}: cost counted after user confirms printing`);
  }
});

// 11. 複審阻擋點 #2：新版回退至舊前端（271ae2f2 簽章不含 printingId）後，桌面只新增別張卡不可刷新原卡時間戳，重載新版不覆蓋手機未同步草稿。
test('r2 blocker #2: rollback to pre-printingId frontend adding another card on desktop never re-stamps existing card or overwrites phone rollback draft', async () => {
  const cardId = 'yugioh-ygoprodeck-10000';
  const rows = new Map();
  let clock = 1798455082000;
  const ctrl = createAuthSyncController({
    getEnv: () => ({ SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'svc-key' }),
    now: () => clock,
    supabaseFetch: async (path, opts = {}) => {
      const url = new URL(path, 'https://ip2.example.test');
      const hash = (url.searchParams.get('sync_key_hash') || '').replace(/^eq\./, '');
      const method = opts.method || 'GET';
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (method === 'GET') return rows.has(hash) ? [structuredClone(rows.get(hash))] : [];
      if (method === 'POST') {
        if (rows.has(body.sync_key_hash)) throw new Error('SUPABASE_409');
        rows.set(body.sync_key_hash, { items: structuredClone(body.items), revision: body.revision, updated_at: body.updated_at });
        return [];
      }
      if (method === 'PATCH') {
        const expected = Number((url.searchParams.get('revision') || '').replace(/^eq\./, ''));
        const row = rows.get(hash);
        if (!row || row.revision !== expected) return [];
        row.items = structuredClone(body.items);
        row.revision = body.revision;
        row.updated_at = body.updated_at;
        return [{ revision: row.revision }];
      }
      return [];
    }
  });
  const serverFetch = async (url, { body } = {}) => {
    const action = String(url).split('/').pop();
    const res = await ctrl.handleSync({ action, readBody: async () => JSON.parse(body) });
    return { status: res.status, ok: res.status < 300, json: async () => res.body };
  };

  function makeNewDevice(storage) {
    const watchlist = JSON.parse(storage.get('cardscope-watchlist') || '{}');
    const watchlistMeta = JSON.parse(storage.get('cardscope-watchlist-meta') || '{}');
    const sandbox = vm.createContext({
      CS, watchlist, watchlistMeta, e: esc, t, $: () => null, window: { crypto: globalThis.crypto },
      crypto: globalThis.crypto, TextEncoder, Uint8Array, btoa, URLSearchParams, console,
      location: { origin: 'https://cardseektcg.com', pathname: '/', search: '', hash: '' },
      history: { replaceState() {} }, navigator: { onLine: true }, AbortController,
      localStorage: { removeItem: k => storage.delete(k) },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      document: { addEventListener() {}, visibilityState: 'visible' },
      uiLocal: { get: (k, fb) => storage.get(k) || fb, set: (k, v) => { storage.set(k, v); return true; } },
      setTimeout: () => 1, clearTimeout() {},
      Date: class extends Date { static now() { return clock; } },
      fetch: serverFetch,
      SYNC_CHEVRON: '', refreshGrid() {}, inCollectionView: () => false, collectionStatus() {},
      collectionUi: { failed: new Set(), progress: '', prices: {}, pricesState: 'ready', filter: { game: '', series: '' } },
      resolveCollection: async () => false, loadCollectionPrices: async () => {}, rerenderCollection() {},
      renderAccountAvatar() {}, renderCollAccount() {}, TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
      collectionItems: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0),
      collectionEntries: () => CS.itemsFromLegacy([], watchlist, watchlistMeta).filter(i => i.quantity > 0 || i.wish)
    });
    vm.runInContext([
      'let syncState=null;',
      between(uiSource, 'const inAppBrowser', 'const SYNC_HINT_ADDS'),
      between(uiSource, 'function persistCollection', '// 舊 ☆ 清單只在'),
      between(uiSource, '// 把 items 寫回三個既有 localStorage 鍵', '// 舊資料搬移'),
      between(uiSource, '// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──', '// ── 雲端同步結束 ──')
    ].join('\n'), sandbox);
    return {
      storage, watchlist, watchlistMeta,
      run: code => vm.runInContext(code, sandbox),
      async sync() { await vm.runInContext('syncNow()', sandbox); while (vm.runInContext('syncUi.busy', sandbox)) await new Promise(r => setImmediate(r)); }
    };
  }

  // Exact 271ae2f2 pre-printingId syncSig + stampSync + legacy push (strips printingId)
  function legacySyncSig(item) {
    const text = JSON.stringify([item.canonicalId, item.favorite, item.quantity, item.condition, item.finish, item.note, ...(item.wish || item.trade > 0 ? [Boolean(item.wish), Number(item.trade) || 0] : []), ...(item.cost > 0 ? [Number(item.cost)] : []), ...(item.refJpy > 0 ? [['ref', item.refJpy, item.refDate || '']] : []), ...(item.versionConfirmed ? [['edition', item.region || '']] : [])]);
    let a = 0x811c9dc5, b = 5381;
    for (let at = 0; at < text.length; at++) { const code = text.charCodeAt(at); a = Math.imul(a ^ code, 16777619); b = Math.imul(b, 33) ^ code; }
    return (a >>> 0).toString(36) + (b >>> 0).toString(36);
  }
  async function runOld271ae2f2EditAndPush(storage, mutate) {
    const wl = JSON.parse(storage.get('cardscope-watchlist') || '{}');
    const wm = JSON.parse(storage.get('cardscope-watchlist-meta') || '{}');
    const syncRaw = JSON.parse(storage.get('cardscope-sync'));
    // Exact 271ae2f2 readSyncState drops unknown fields and keeps 3-tuple records
    const records = Object.fromEntries(Object.entries(syncRaw.records).map(([k, r]) => [k, [r[0], r[1], r[2] ? 1 : 0]]));
    mutate(wl, wm);
    storage.set('cardscope-watchlist', JSON.stringify(wl));
    storage.set('cardscope-watchlist-meta', JSON.stringify(wm));
    const liveItems = CS.itemsFromLegacy([], wl, wm).filter(i => i.quantity > 0 || i.wish).map(({ printingId, ...rest }) => rest);
    let changed = false;
    for (const item of liveItems) {
      const sig = legacySyncSig(item);
      const rec = records[item.id];
      if (!rec || rec[2] || rec[0] !== sig) { records[item.id] = [sig, clock, 0]; changed = true; }
    }
    if (changed) {
      syncRaw.dirty = true;
      syncRaw.records = records;
      storage.set('cardscope-sync', JSON.stringify(syncRaw));
    }
    const entries = liveItems.map(item => ({ ...item, updatedAt: new Date(records[item.id][1]).toISOString() }));
    return ctrl.handleSync({ action: 'push', readBody: async () => ({ code: syncRaw.code, revision: syncRaw.revision, items: entries }) });
  }

  // Step 1: Converge phone & desktop on NEW frontend with printingId 59991
  const phoneStorage = new Map([
    ['cardscope-watchlist', JSON.stringify({ [cardId]: 4, 'pokemon-phone-1': 2, 'pokemon-desktop-1': 3 })],
    ['cardscope-watchlist-meta', JSON.stringify({
      [cardId]: { id: cardId, canonicalId: cardId, game: 'yugioh', region: 'JP', seriesId: 'jp-series', printingId: '59991', refJpy: 8888, refDate: '2026-12-28', cost: 555, note: 'phone pending', v: 1 },
      'pokemon-phone-1': { id: 'pokemon-phone-1', canonicalId: '', note: 'pokemon-phone-1 pending', v: 1 },
      'pokemon-desktop-1': { id: 'pokemon-desktop-1', canonicalId: '', note: 'pokemon-desktop-1 pending', v: 1 }
    })]
  ]);
  clock = 1798455082066;
  const phone1 = makeNewDevice(phoneStorage);
  await phone1.run('startSync("")');
  const syncCode = phone1.run('syncState.code');
  const desktopStorage = new Map();
  const desktop1 = makeNewDevice(desktopStorage);
  await desktop1.run(`startSync(${JSON.stringify(syncCode)})`);
  await desktop1.sync();

  const rev1Ts = JSON.parse(desktopStorage.get('cardscope-sync')).records[cardId][1];
  assert.equal(rev1Ts, 1798455082066);

  // Step 2: Rollback BOTH to actual 271ae2f2 behavior (compatible server preserved)
  clock = 1798455083741;
  const phoneRollbackPush = await runOld271ae2f2EditAndPush(phoneStorage, (wl, wm) => {
    wl[cardId] = 5;
    Object.assign(wm[cardId], { refJpy: 9999, cost: 666, note: 'rollback pending' });
    wl['pokemon-rollback-phone'] = 6;
    wm['pokemon-rollback-phone'] = { id: 'pokemon-rollback-phone', canonicalId: '', note: 'pokemon-rollback-phone pending', v: 1 };
  });
  assert.equal(phoneRollbackPush.status, 422, 'compatible server blocks old phone push');

  // Step 3: 71ms later, desktop ONLY adds another card (does NOT touch yugioh card!)
  clock = 1798455083812;
  const desktopRollbackPush = await runOld271ae2f2EditAndPush(desktopStorage, (wl, wm) => {
    wl['pokemon-rollback-desktop'] = 7;
    wm['pokemon-rollback-desktop'] = { id: 'pokemon-rollback-desktop', canonicalId: '', note: 'pokemon-rollback-desktop pending', v: 1 };
  });
  assert.equal(desktopRollbackPush.status, 422, 'compatible server blocks old desktop push');
  assert.equal(
    JSON.parse(desktopStorage.get('cardscope-sync')).records[cardId][1],
    rev1Ts,
    'old desktop stampSync MUST NOT re-stamp unmodified Yu-Gi-Oh card when editing another card'
  );

  // Step 4: Re-upgrade BOTH to NEW frontend -> phone syncs, desktop syncs, phone pulls
  clock = 1798455084500;
  const phone2 = makeNewDevice(phoneStorage);
  await phone2.sync();
  const desktop2 = makeNewDevice(desktopStorage);
  await desktop2.sync();
  await phone2.sync();

  const cloud = (await ctrl.handleSync({ action: 'pull', readBody: async () => ({ code: syncCode }) })).body.data;
  const cloudYgo = cloud.items.find(i => i.id === cardId);
  assert.equal(cloudYgo.printingId, '59991', 'printingId preserved');
  assert.equal(cloudYgo.quantity, 5, 'phone rollback quantity 5 preserved (not overwritten by desktop 4)');
  assert.equal(cloudYgo.refJpy, 9999, 'phone rollback refJpy 9999 preserved');
  assert.equal(cloudYgo.cost, 666, 'phone rollback cost 666 preserved');
  assert.equal(cloudYgo.note, 'rollback pending', 'phone rollback note preserved');
  assert.equal(cloud.items.find(i => i.id === 'pokemon-rollback-phone')?.quantity, 6);
  assert.equal(cloud.items.find(i => i.id === 'pokemon-rollback-desktop')?.quantity, 7);
  assert.equal(desktop2.watchlist[cardId], 5);
  assert.equal(desktop2.watchlistMeta[cardId].refJpy, 9999);
  assert.equal(phone2.watchlist['pokemon-rollback-desktop'], 7);

  // Step 5: Verify silent reconciliation if old frontend stripped watchlistMeta.printingId while cardscope-sync-printings still had it
  const strippedStorage = new Map(desktopStorage);
  const strippedMeta = JSON.parse(strippedStorage.get('cardscope-watchlist-meta'));
  delete strippedMeta[cardId].printingId;
  strippedStorage.set('cardscope-watchlist-meta', JSON.stringify(strippedMeta));
  const beforeStripTs = JSON.parse(strippedStorage.get('cardscope-sync')).records[cardId][1];
  clock = 1798455090000;
  const desktop3 = makeNewDevice(strippedStorage);
  desktop3.run('persistCollection()');
  assert.equal(
    JSON.parse(strippedStorage.get('cardscope-sync')).records[cardId][1],
    beforeStripTs,
    'stripped printingId from old UI must not falsely bump timestamp on reload'
  );
  assert.equal(desktop3.run('syncState.dirty'), false, 'no fake dirty after silent printing reconciliation');
});
