import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ui = readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const storeSource = readFileSync(new URL('../collection-store.js', import.meta.url), 'utf8');
const localeFiles = ['en', 'ja', 'ko', 'zh-CN', 'zh-TW'];
const locales = Object.fromEntries(localeFiles.map(code => [code, JSON.parse(readFileSync(new URL(`../locales/${code}.json`, import.meta.url), 'utf8'))]));
const storeWindow = {};
new Function('window', storeSource)(storeWindow);
const CS = storeWindow.CollectionStore;
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const t = (key, vars) => vars ? String(key).replace(/\{(\w+)\}/g, (m, name) => Object.hasOwn(vars, name) ? String(vars[name]) : m) : key;
const between = (source, from, to) => {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return source.slice(start, end);
};

const sharedId = 'onepiece-official-op13-113-p2';
const sharedDetail = {
  id: 'onepiece-op13-113',
  canonicalId: 'onepiece-op13-113',
  game: { id: 'onepiece' },
  physicalCardIds: [sharedId],
  printings: [
    { id: 'tw-printing', cardId: sharedId, region: 'TW', localSetCode: 'OP13', localCardNumber: 'OP13-113', rarity: 'SP' },
    { id: 'us-printing', cardId: sharedId, region: 'US', localSetCode: 'OP13', localCardNumber: 'OP13-113', rarity: 'SP' },
    { id: 'asia-printing', cardId: sharedId, region: 'ASIA', localSetCode: 'OP13', localCardNumber: 'OP13-113', rarity: 'SP' }
  ]
};

test('shared links with a multi-region physical ID are marked unknown, including old ID-only links', () => {
  const row = CS.sharedListCardRow(sharedDetail, sharedId);
  assert.equal(row.region, '', 'the old ?view=list URL has no region, so do not select TW');
  assert.equal(row.__regionAmbiguous, true);
  assert.equal(row.__ambiguous, true, 'the card wall shows the existing ambiguity badge');

  const singleRegion = CS.sharedListCardRow({ ...sharedDetail, printings: [sharedDetail.printings[0]] }, sharedId);
  assert.equal(singleRegion.region, 'TW');
  assert.notEqual(singleRegion.__regionAmbiguous, true);
});

test('shared-list ambiguity blocks SNKRDUNK on the card and in the total', async () => {
  const sandbox = vm.createContext({
    window: {}, t, e: esc, cardGameId: card => card?.game || '', cardFilters: { sort: 'number-asc', region: 'ALL' }, jpyRate: 0,
    watchlistMeta: {}, collectionUi: { priceMeta: null }, usableReference: () => null,
    yenText: value => `¥${value}`, jpyTwd: value => `NT$${value / 5}`, loadJpyRate: async () => {},
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { [sharedId]: 16200 }, late: 0 } }) })
  });
  const start = ui.indexOf('let shopMain=null');
  vm.runInContext(ui.slice(start, ui.indexOf('// 詳細頁卡名下方的價格列', start)), sandbox);
  await sandbox.window.ShopMain.load();

  const row = CS.sharedListCardRow(sharedDetail, sharedId);
  assert.equal(sandbox.isJpShopEntry(row), false);
  assert.equal(sandbox.shopPrices([row]).size, 0, 'shared list total does not receive the shoe-shop price');
  assert.doesNotMatch(sandbox.cardReferenceMarkup(row, sharedId), /日本行情|日本鞋店/);
});

test('a saved US region survives note/reference edits', () => {
  const snapshotSource = between(ui, 'function cardSnapshot', 'function persistCollection');
  const touchSource = between(ui, 'function touchMeta', 'const cardscopeBaseFilteredCards');
  const sandbox = vm.createContext({
    CS, watchlist: { [sharedId]: 1 },
    watchlistMeta: { [sharedId]: { id: sharedId, game: 'onepiece', region: 'US', v: 1 } },
    renderedCards: new Map([[sharedId, sharedDetail]]), allKnownCards: () => [], watchQuantity: () => 1,
    isWish: () => false, cardGameId: card => card?.game?.id || card?.game || '', image: () => '',
    activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => true
  });
  vm.runInContext(`${snapshotSource}\n${touchSource}`, sandbox);
  sandbox.touchMeta(sharedId);
  assert.equal(sandbox.watchlistMeta[sharedId].region, 'US', 'editing metadata keeps the version that was already stored');
});

test('a newly saved, explicitly known shared version is confirmed without a prompt', () => {
  const oneRegion = { ...sharedDetail, region: 'TW', printings: [sharedDetail.printings[0]] };
  const sandbox = vm.createContext({
    CS, watchlist: { [sharedId]: 1 }, watchlistMeta: {}, renderedCards: new Map([[sharedId, oneRegion]]), allKnownCards: () => [],
    watchQuantity: () => 1, isWish: () => false, cardGameId: card => card?.game?.id || card?.game || '', image: () => '',
    activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => false
  });
  vm.runInContext(`${between(ui, 'function cardSnapshot', 'function persistCollection')}\n${between(ui, 'function touchMeta', 'const cardscopeBaseFilteredCards')}`, sandbox);
  sandbox.touchMeta(sharedId, true);
  assert.equal(sandbox.watchlistMeta[sharedId].region, 'TW');
  assert.equal(sandbox.watchlistMeta[sharedId].versionConfirmed, true);
  const prompt = vm.createContext({ t, e: esc, entryKey: () => sharedId, watchlistMeta: sandbox.watchlistMeta, rn: region => region });
  vm.runInContext(between(ui, 'function collectionVersionPromptMarkup', 'function cardMarkup'), prompt);
  assert.equal(prompt.collectionVersionPromptMarkup({ id: sharedId, game: 'onepiece', __collection: true }), '');
});

test('an unselected shared ID does not default to TW', () => {
  const snapshotSource = between(ui, 'function cardSnapshot', 'function persistCollection');
  const sandbox = vm.createContext({
    cardGameId: card => card?.game?.id || card?.game || '', image: () => '',
    activeDetailViewingRegion: '', activeDetailCardId: '', activeBrowseRegion: () => '', inCollectionView: () => true
  });
  vm.runInContext(snapshotSource, sandbox);
  const unknown = sandbox.cardSnapshot(sharedDetail, sharedId);
  assert.equal(unknown.region, '', 'a shared physical ID with no selected region remains unknown');
  assert.equal(sandbox.cardSnapshot(sharedDetail, sharedId, 'ASIA').region, 'ASIA', 'an explicit version is kept');
});

test('old v1 TW and regionless shared favorites are rechecked and held for one inline confirmation', async () => {
  const snapshotSource = between(ui, 'function cardSnapshot', 'function persistCollection');
  const resolveSource = between(ui, 'async function resolveCollectionEntry', 'async function loadCollectionPrices');
  const run = async region => {
    const watchlistMeta = { [sharedId]: { id: sharedId, game: 'onepiece', region, v: 1 } };
    let fetches = 0;
    const sandbox = vm.createContext({
      CS, watchlistMeta, watchlist: { [sharedId]: 1 }, collectionUi: { failed: new Set(), progress: '' },
      collectionEntries: () => [{ id: sharedId, quantity: 1 }], collectionItems: () => [{ id: sharedId, quantity: 1 }],
      collectionStatus: () => {}, persistCollection: () => true, loadShopMain: async () => {}, shopEst: id => id === sharedId ? 16200 : 0,
      TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']), fetch: async () => { fetches++; return { ok: true, json: async () => ({ data: sharedDetail }) }; },
      cardGameId: card => card?.game?.id || card?.game || '', image: () => '', activeDetailViewingRegion: '', activeDetailCardId: '',
      activeBrowseRegion: () => '', inCollectionView: () => true
    });
    vm.runInContext(`${snapshotSource}\n${resolveSource}`, sandbox);
    await sandbox.resolveCollection();
    return { meta: watchlistMeta[sharedId], fetches };
  };
  for (const region of ['TW', '']) {
    const { meta, fetches } = await run(region);
    assert.equal(fetches, 1, `legacy ${region || 'blank'} region is looked up once`);
    assert.equal(meta.region, '', 'old shared region is cleared rather than saved as TW');
    assert.equal(meta.versionUnconfirmed, true);
    assert.deepEqual([...meta.versionChoices], ['TW', 'US', 'ASIA']);
    assert.equal(meta.versionChecked, true);
  }
  const other = await (async () => {
    const sandbox = vm.createContext({
      CS, watchlistMeta: { 'pokemon-official-tw-m2a-240': { v: 1, game: 'pokemon', region: 'TW' } },
      collectionUi: { failed: new Set(), progress: '' }, collectionEntries: () => [{ id: 'pokemon-official-tw-m2a-240', quantity: 1 }],
      collectionStatus: () => {}, persistCollection: () => true, loadShopMain: async () => {}, shopEst: () => 16200,
      TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']), fetch: async () => { throw new Error('non-target favorite must not fetch'); }
    });
    vm.runInContext(resolveSource, sandbox);
    await sandbox.resolveCollection();
    return sandbox.watchlistMeta['pokemon-official-tw-m2a-240'];
  })();
  assert.equal(other.versionUnconfirmed, undefined, 'other games never get this confirmation prompt');
});

test('legacy shared TW rows are excluded from shoe totals until their inline choice is confirmed', async () => {
  const sandbox = vm.createContext({
    window: {}, t, e: esc, cardGameId: card => card?.game || '', cardFilters: { sort: 'number-asc', region: 'ALL' }, jpyRate: 0,
    watchlistMeta: { [sharedId]: { id: sharedId, game: 'onepiece', region: 'TW', versionUnconfirmed: true } },
    collectionUi: { priceMeta: null }, usableReference: () => null,
    yenText: value => `¥${value}`, jpyTwd: value => `NT$${value / 5}`, loadJpyRate: async () => {},
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { [sharedId]: 16200 }, late: 0 } }) })
  });
  const start = ui.indexOf('let shopMain=null');
  vm.runInContext(ui.slice(start, ui.indexOf('// 詳細頁卡名下方的價格列', start)), sandbox);
  await sandbox.window.ShopMain.load();
  const item = { id: sharedId, game: 'onepiece', region: 'TW', versionUnconfirmed: true };
  assert.equal(sandbox.isJpShopEntry(item), false);
  assert.equal(sandbox.shopPrices([item]).size, 0);
});

test('unconfirmed shared rows stay out of every collection valuation until a region is picked', () => {
  const fallback = [{ provider: 'tcgplayer', amount: 45, amountTwd: 1450, currency: 'USD', variant: 'holofoil', snapshotDate: '2026-12-24' }];
  const sandbox = vm.createContext({
    CS, collectionUi: { prices: { [sharedId]: fallback }, filter: { list: '' } },
    collectionItems: () => [{ id: sharedId, quantity: 1, condition: '', finish: '' }], collectionEntries: () => [],
    watchlistMeta: { [sharedId]: { game: 'onepiece', region: '', versionUnconfirmed: true } }, shopPrices: () => new Map()
  });
  vm.runInContext(between(ui, 'function collectionValuation', 'function reasonText'), sandbox);
  assert.equal(sandbox.collectionValuation().total, 0, 'an unknown shared version is left unpriced, including fallback platforms');
  sandbox.watchlistMeta[sharedId] = { game: 'onepiece', region: 'TW', versionConfirmed: true };
  assert.equal(sandbox.collectionValuation().byProvider.tcgplayer.twd, 1450, 'confirmation makes the saved card eligible for normal valuation');
});

test('the version choice is inline on the collection card, and one tap stores it', () => {
  assert.ok(ui.includes('function collectionVersionPromptMarkup'), 'the choice is shown on the card, not in a dialog');
  const promptSource = between(ui, 'function collectionVersionPromptMarkup', 'function cardMarkup');
  const prompt = vm.createContext({
    t, e: esc, entryKey: () => sharedId, rn: region => ({ TW: '台版', US: '美版', ASIA: '亞洲英文版' }[region]),
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']), cardGameId: card => card?.game || '', shopEst: () => 16200,
    watchlistMeta: { [sharedId]: { versionUnconfirmed: true, versionChoices: ['TW', 'US', 'ASIA'] } }
  });
  vm.runInContext(promptSource, prompt);
  const html = prompt.collectionVersionPromptMarkup({ id: sharedId, game: 'onepiece', __collection: true });
  assert.match(html, /版本不明/);
  assert.equal((html.match(/data-coll-region=/g) || []).length, 3);
  assert.equal(prompt.collectionVersionPromptMarkup({ id: sharedId, game: 'pokemon', __collection: true }), '', 'other games do not show a confirmation prompt');

  assert.ok(ui.includes('function confirmCollectionRegion'), 'one tap writes the selected region');
  const confirmSource = between(ui, 'function confirmCollectionRegion', 'function openCollection');
  const calls = [];
  const confirm = vm.createContext({
    watchlistMeta: { [sharedId]: { id: sharedId, game: 'onepiece', versionUnconfirmed: true, versionChoices: ['TW', 'US'] } },
    persistCollection: () => calls.push('save'), refreshGrid: () => calls.push('refresh')
  });
  vm.runInContext(confirmSource, confirm);
  assert.equal(confirm.confirmCollectionRegion(sharedId, 'US'), true);
  assert.equal(confirm.watchlistMeta[sharedId].region, 'US');
  assert.equal(confirm.watchlistMeta[sharedId].versionConfirmed, true);
  assert.equal(confirm.watchlistMeta[sharedId].versionUnconfirmed, undefined);
  assert.deepEqual(calls, ['save', 'refresh']);
});

test('collection cards pass the saved region into card detail', () => {
  assert.ok(ui.includes('data-card-region="${e(card.region||\'\')}"'));
  assert.ok(ui.includes("const region=()=>card.dataset.cardRegion||(inCollectionView()||inSharedListView()?'':$('browseRegion')?.value)"));
  assert.ok(ui.includes('openCard(card.dataset.cardOpen,{region:region()})'));
});

test('confirmation metadata survives backup and cloud sync', () => {
  const item = { id: sharedId, canonicalId: 'onepiece-op13-113', favorite: false, quantity: 1, condition: '', finish: '', note: '', game: 'onepiece', region: 'US', versionConfirmed: true };
  const parsed = CS.parseBackup(JSON.stringify(CS.exportBackup([item])));
  assert.equal(parsed.items[0].versionConfirmed, true);
  const synced = CS.normalizeSyncEntry({ ...item, updatedAt: '2026-12-24T00:00:00.000Z' });
  assert.equal(synced.versionConfirmed, true);
  const merged = CS.mergeItems([{ ...item, region: 'TW', versionConfirmed: false, versionUnconfirmed: true }], [{ ...item, region: 'US' }]);
  assert.equal(merged.items[0].region, 'US', 'cloud/import merge keeps the confirmed edition over the old TW guess');
  assert.equal(merged.items[0].versionConfirmed, true);
  const sandbox = vm.createContext({ CS, watchlist: {}, watchlistMeta: {}, persistCollection: () => true, collectionStatus: () => {} });
  vm.runInContext(between(ui, 'function applyItems', 'function commitItems'), sandbox);
  sandbox.applyItems(parsed.items);
  const roundTrip = CS.itemsFromLegacy([], sandbox.watchlist, sandbox.watchlistMeta);
  assert.equal(roundTrip[0].versionConfirmed, true, 'backup import keeps the confirmation on saved metadata');
  sandbox.applyItems([{ ...item, region: 'TW', versionConfirmed: false, versionUnconfirmed: true }]);
  assert.equal(sandbox.watchlistMeta[sharedId].region, '', 'an unconfirmed sync/import record clears the old TW guess');
  assert.equal(sandbox.watchlistMeta[sharedId].versionUnconfirmed, true);
  assert.equal(sandbox.watchlistMeta[sharedId].versionConfirmed, undefined);
});

test('new guidance strings exist in all five locales', () => {
  for (const code of localeFiles) {
    assert.ok(locales[code]['版本不明'], `${code}: version warning`);
    assert.ok(locales[code]['加入日本行情後總值會變高，不是漲價。'], `${code}: trend explanation`);
  }
});

test('inline version prompt sits above the card open hit target', () => {
  const css = readFileSync(new URL('../look-v2.css', import.meta.url), 'utf8');
  assert.match(css, /\.coll-region-prompt\{[^}]*position:relative;[^}]*z-index:2/);
  assert.match(ui, /if\(regionChoice\)\{event\.stopPropagation\(\);confirmCollectionRegion/);
});

test('inline version prompt still renders after reload before shopMain arrives', () => {
  const promptSource = between(ui, 'function collectionVersionPromptMarkup', 'function cardMarkup');
  const prompt = vm.createContext({
    t, e: esc, entryKey: () => sharedId, rn: region => ({ TW: '台版', US: '美版', ASIA: '亞洲英文版' }[region]),
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']), cardGameId: card => card?.game || '',
    shopMain: null, shopEst: () => 0,
    watchlistMeta: { [sharedId]: { versionUnconfirmed: true, versionChecked: true, versionChoices: ['TW', 'US', 'ASIA'] } }
  });
  vm.runInContext(promptSource, prompt);
  const html = prompt.collectionVersionPromptMarkup({ id: sharedId, game: 'onepiece', __collection: true });
  assert.match(html, /data-coll-region=/, 'reloading collection before shopMain loads must not hide the prompt');
});
