import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { decodeHtmlEntities } from '../providers/normalize.mjs';
import { parseFwCards } from '../providers/official-ip-sync.mjs';

const read = p => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const uiSource = read('ui-enhancements.js');
const navSource = read('navigation-state.js');
const seriesBandSource = read('series-band.js');
const lookArchiveCss = read('look-archive.css');

function sliceBlock(source, signature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `signature not found: ${signature}`);
  const open = source.indexOf('{', start);
  let depth = 0, inStr = null, esc = false;
  for (let i = open; i < source.length; i++) {
    const ch = source[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed block for ${signature}`);
}

test('Item 1: Yu-Gi-Oh! collection card number uses real printing localCardNumber, never 8-digit passcode or another version', () => {
  const fnLabel = sliceBlock(uiSource, 'function cardNumberLabel(');
  const fnSnapshot = sliceBlock(uiSource, 'function cardSnapshot(');
  const ctx = {
    cardGameId: c => c?.game?.id || c?.game || '',
    selectedCardRegion: 'US',
    activeCard: null,
    activeDetailCardId: '',
    activeBrowseRegion: () => 'US',
    image: () => '',
    name: c => c?.nameZh || c?.nameEn || c?.id || '',
    cardRarityRaw: c => c?.rarity || c?.printings?.[0]?.rarity || '',
    seriesTitle: () => '',
    browse: { seriesId: '' },
    isSingleGameView: () => false,
    wallPrinting: c => (c.printings || []).find(p => p.region === 'US') || c.printings?.[0] || null,
    watchQuantity: () => 1,
    t: s => s
  };
  vm.runInNewContext(`${sliceBlock(uiSource, 'function printedNumber(')}\n${fnLabel}\n${fnSnapshot}`, ctx);

  // Wall card in LOB displays LOB-000, not 8-digit passcode 39111158.
  const triHorned = {
    id: 'yugioh-ygoprodeck-39111158',
    game: 'yugioh',
    officialCardNumber: '39111158',
    seriesId: 'yugioh-ygoprodeck-lob',
    printings: [
      { id: 101, region: 'US', seriesId: 'yugioh-ygoprodeck-lob', localCardNumber: 'LOB-000', rarity: 'Secret Rare' },
      { id: 102, region: 'JP', seriesId: 'yugioh-jp-v1', localCardNumber: 'JP-000', rarity: 'UR' }
    ]
  };
  const snap = ctx.cardSnapshot(triHorned, 'yugioh-ygoprodeck-39111158', 'US', false, triHorned.printings[0]);
  assert.equal(snap.officialCardNumber, 'LOB-000');
  assert.equal(snap.printingId, '101');
  assert.equal(ctx.cardNumberLabel({ ...snap, __collection: true }), 'LOB-000');

  // Legacy collection snapshot containing an 8-digit passcode must display nothing for Yu-Gi-Oh!.
  assert.equal(ctx.cardNumberLabel({ id: 'yugioh-ygoprodeck-39111158', game: 'yugioh', officialCardNumber: '39111158', __collection: true }), '');

  // Version without localCardNumber must NOT fall back to card.officialCardNumber or borrow another version's number.
  const unnumberedPrinting = {
    id: 'yugioh-ygoprodeck-99999999',
    game: 'yugioh',
    officialCardNumber: '99999999',
    printings: [
      { id: 201, region: 'US', seriesId: 's-us-no-num', localCardNumber: '', rarity: 'Ultra Rare' },
      { id: 202, region: 'JP', seriesId: 's-jp-has-num', localCardNumber: 'JP-009', rarity: 'UR' }
    ]
  };
  const unnumberedSnap = ctx.cardSnapshot(unnumberedPrinting, 'yugioh-ygoprodeck-99999999', 'US', false, unnumberedPrinting.printings[0]);
  assert.equal(unnumberedSnap.officialCardNumber, '');
  assert.equal(ctx.cardNumberLabel({ ...unnumberedSnap, __collection: true }), '');
});

test('Item 2: navigation-state saves scroll after scrolling stops and on pagehide, preserves state.scrollY through restore finally, and series-band saves before scrolling', async () => {
  const listeners = new Map();
  const docListeners = new Map();
  const rafQueue = [];
  const scrollCalls = [];
  let currentY = 0;
  let state = { index: 1, key: 'https://cardseektcg.com/?game=pokemon&series=s1', scrollY: 640 };

  const timers = [];
  const win = {
    location: { href: 'https://cardseektcg.com/?game=pokemon&series=s1', search: '?game=pokemon&series=s1', hash: '', origin: 'https://cardseektcg.com', pathname: '/' },
    history: {
      scrollRestoration: 'auto',
      get state() { return state; },
      replaceState(nextState) { state = nextState; },
      pushState(nextState) { state = nextState; }
    },
    get scrollY() { return currentY; },
    get pageYOffset() { return currentY; },
    scrollTo(x, y) { const next = typeof x === 'object' && x !== null ? x.top : y; currentY = next; scrollCalls.push(next); },
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn); },
    removeEventListener() {},
    requestAnimationFrame(fn) { rafQueue.push(fn); return rafQueue.length; },
    cancelAnimationFrame() {},
    setTimeout(fn, ms) { const id = setTimeout(fn, ms); timers.push(id); return id; },
    clearTimeout(id) { clearTimeout(id); },
    Date,
    Math,
    URL,
    URLSearchParams,
    document: {
      documentElement: { style: {}, dataset: {} },
      body: { dataset: { view: 'game' } },
      getElementById: () => null,
      querySelector: () => null,
      addEventListener(type, fn) { (docListeners.get(type) || docListeners.set(type, []).get(type)).push(fn); }
    },
    getComputedStyle: () => ({ scrollMarginTop: '0' })
  };
  win.window = win;
  win.document.defaultView = win;

  const ctx = vm.createContext({
    ...win,
    C: { games: [{ id: 'pokemon' }], series: [{ id: 's1', game: 'pokemon', region: 'JP' }] },
    game: 'pokemon',
    browse: { seriesId: 's1' },
    activeSearch: null,
    cardFilters: { region: 'all', rarity: 'all', price: 'all', sort: 'number-asc', sortChosen: false },
    siteView: '',
    choose: () => {},
    openView: () => {},
    closeCard: () => {},
    search: () => {},
    window: win,
    history: win.history,
    location: win.location,
    document: win.document,
    navigator: {},
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    setTimeout: win.setTimeout,
    clearTimeout: win.clearTimeout,
    URL,
    URLSearchParams,
    MutationObserver: class { observe() {} disconnect() {} }
  });
  try {
    vm.runInContext(navSource, ctx);

    // Trigger popstate with saved scrollY = 640 while currentY is 0.
    currentY = 0;
    for (const fn of listeners.get('popstate') || []) fn({ state: { index: 1, key: 'https://cardseektcg.com/?game=pokemon&series=s1', scrollY: 640 } });
    // Let async restore() settle through waitFor & finally before checking state & draining rAF.
    await new Promise(resolve => setTimeout(resolve, 25));
    // Even BEFORE rAF runs, finally must NOT overwrite state.scrollY to 0.
    assert.equal(state.scrollY, 640);
    // Drain rAF queue and confirm scrollTo(640) ran.
    while (rafQueue.length) rafQueue.shift()();
    assert.equal(scrollCalls.at(-1), 640);

    // Scrolling to 920 is written once the page has been still for 250 ms; leaving the page writes at once.
    currentY = 920;
    for (const fn of listeners.get('scroll') || []) fn({});
    assert.equal(state.scrollY, 640);
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(state.scrollY, 920);
    currentY = 930;
    for (const fn of listeners.get('pagehide') || []) fn({});
    assert.equal(state.scrollY, 930);
  } finally {
    for (const id of timers) clearTimeout(id);
  }

  // Also check series-band calls window.saveNavigationScroll?.() and announceBrowse(true) before scrollBelowHeader(box).
  assert.match(seriesBandSource, /if\(!auto\)window\.saveNavigationScroll\?\.\(\);[\s\S]*?if\(!auto\)\{window\.announceBrowse\?\.\(true\);scrollBelowHeader\(box\)\}/);
});

test('Item 4: decodeHtmlEntities & parseFwCards decode double-encoded entities and all importers wire it', () => {
  assert.equal(decodeHtmlEntities('Dr. Gero&#039;s Lab'), "Dr. Gero's Lab");
  assert.equal(decodeHtmlEntities('Dr. Gero&amp;#039;s Lab'), "Dr. Gero's Lab");
  assert.equal(decodeHtmlEntities('3-Minute &amp;quot;Do-Over&amp;quot;'), '3-Minute "Do-Over"');
  for (const code of ['&#xD800;', '&#55296;', '&#xDFFF;']) assert.equal(decodeHtmlEntities(`A${code}B`), `A${code}B`, '不成對的字元代碼保留原文，資料庫存不進去');
  assert.equal(decodeHtmlEntities('&#x1F430;'), '🐰');

  const html = `
    <li class="cardItem"><a href="/cardlist/?search=true&card_no=FB01-102"><img data-src="/images/cardlist/FB01/FB01-102.webp" alt="FB01-102 Dr. Gero&amp;#039;s Lab"></a></li>
    <li class="cardItem"><a href="/cardlist/?search=true&card_no=FB12-092"><img data-src="/images/cardlist/FB12/FB12-092.webp" alt="FB12-092 3-Minute &amp;quot;Do-Over&amp;quot;"></a></li>
  `;
  const parsed = parseFwCards(html);
  assert.equal(parsed.find(c => c.cardNo === 'FB01-102')?.name, "Dr. Gero's Lab");
  assert.equal(parsed.find(c => c.cardNo === 'FB12-092')?.name, '3-Minute "Do-Over"');

  for (const file of [
    'providers/official-ip-sync.mjs',
    'providers/catalog-sync.mjs',
    'providers/yugioh-official-jp.mjs',
    'providers/pokemon-jp-official.mjs',
    'providers/pokemon-jp-official-decks.mjs',
    'scripts/import-union-arena.mjs'
  ]) {
    assert.match(read(file), /decodeHtmlEntities/, `${file} uses decodeHtmlEntities`);
  }
});

test('Item 5: #brandCollectionToast has immediate opacity=1 transition and >=4.5:1 muted subtitle contrast in light & dark modes', () => {
  assert.match(lookArchiveCss, /\.brand-collection-toast\{[^}]*transition:transform \.22s ease-out;/);
  assert.match(lookArchiveCss, /html\.look-clean body\[data-view\] \.brand-collection-toast span\{\s*color:var\(--bv-muted\);\s*\}/);

  const lum = hex => {
    const [r, g, b] = hex.match(/[0-9a-f]{2}/gi).map(x => parseInt(x, 16) / 255)
      .map(c => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // BRAND_VISUAL.md: light --bv-paper #FFFDF8 / --bv-muted #524C42; dark --bv-paper #262422 / --bv-muted #C4BCAC
  assert.ok(ratio('#524C42', '#FFFDF8') >= 4.5);
  assert.ok(ratio('#C4BCAC', '#262422') >= 4.5);
});

test('Item 6: resolveCollectionEntry handles unloaded shopReady() without misjudging versionChecked', async () => {
  const fnResolve = sliceBlock(uiSource, 'async function fetchCard(') + '\n' + sliceBlock(uiSource, 'async function resolveCollectionEntry(');
  let ready = false;
  let sharedEst = 0;
  const watchlistMeta = {
    'op01-new': { v: 3, gid: 'onepiece-op01-new', game: 'onepiece', region: 'TW' },
    'op01-001': { v: 3, gid: 'onepiece-op01-001', game: 'onepiece', versionUnconfirmed: true },
    'op01-002': { v: 3, gid: 'onepiece-op01-002', game: 'onepiece', region: 'JP', versionUnconfirmed: false }
  };
  const ctx = {
    cardGameId: c => c?.game?.id || c?.game || '',
    CS: { locateCard: (k, c) => ({ id: k, gid: c.id, seriesId: c.seriesId || '' }) },
    COLLECTION_VER: 4,
    TW_IS_JP_CARD: new Set(['onepiece', 'dragonball-fw']),
    shopReady: () => ready,
    watchlistMeta,
    watchlist: { 'op01-new': 1, 'op01-001': 1, 'op01-002': 1 },
    currentCardRows: [],
    applyItems: () => {},
    saveWatchlist: () => {},
    saveWatchlistMeta: () => {},
    cardRegionChoices: () => ['JP', 'TW'],
    cardByRegion: (_c, r) => ({
      id: 'mock-' + r,
      game: 'onepiece',
      region: r,
      officialCardNumber: 'OP01-001',
      printings: [{ id: 1, region: 'JP' }, { id: 2, region: 'TW' }]
    }),
    inferCardRegion: (_gid, meta) => meta.region || 'TW',
    inferKeyRegion: () => 'TW',
    sameSeries: () => true,
    seriesMatchesRegion: () => true,
    cardRegion: c => c.region || 'TW',
    shopEst: () => sharedEst,
    shopBlocked: () => false,
    shopRow: () => null,
    seriesTitle: () => 'OP-01',
    preferSameSeriesPrice: () => '',
    selectedRegionMatches: () => true,
    cardSnapshot: card => ({ officialCardNumber: card.officialCardNumber, region: card.region, game: card.game }),
    t: s => s,
    fetch: async url => ({
      ok: true,
      json: async () => ({
        data: {
          id: decodeURIComponent(url.split('/').pop()),
          game: 'onepiece',
          region: 'TW',
          officialCardNumber: 'OP01-001',
          printings: [{ id: 1, region: 'JP' }, { id: 2, region: 'TW' }]
        }
      })
    })
  };
  vm.runInNewContext(fnResolve, ctx);

  // Before shopMain finishes loading:
  // 1) Unchecked TW multi-region entry must stay versionChecked=false so resolveCollection re-checks it after shopMain loads.
  await ctx.resolveCollectionEntry('op01-new');
  assert.equal(watchlistMeta['op01-new'].versionChecked, false);
  // 2) Previously unconfirmed entry preserves versionUnconfirmed=true even when shopEst() is still 0.
  await ctx.resolveCollectionEntry('op01-001');
  assert.equal(watchlistMeta['op01-001'].versionUnconfirmed, true);
  // 3) Already confirmed JP entry keeps versionChecked=true.
  await ctx.resolveCollectionEntry('op01-002');
  assert.equal(watchlistMeta['op01-002'].versionChecked, true);

  // Once shopMain loads with a JP shop estimate, op01-new gets flagged versionUnconfirmed=true and versionChecked=true.
  ready = true;
  sharedEst = 300;
  await ctx.resolveCollectionEntry('op01-new');
  assert.equal(watchlistMeta['op01-new'].versionChecked, true);
  assert.equal(watchlistMeta['op01-new'].versionUnconfirmed, true);
});

test('收藏查卡回 404 時，內容不是 JSON 也算查不到，不當成連線失敗', async () => {
  const ctx = {
    collectionUi: { failed: new Set() }, watchlistMeta: { gone: { v: 1 } },
    fetch: async () => ({ ok: false, status: 404, json: async () => { throw new SyntaxError('Unexpected token <'); } })
  };
  vm.runInNewContext(sliceBlock(uiSource, 'async function fetchCard(') + '\n' + sliceBlock(uiSource, 'async function resolveCollectionEntry('), ctx);
  await ctx.resolveCollectionEntry('gone');
  assert.deepEqual([ctx.collectionUi.failed.has('gone'), ctx.watchlistMeta.gone.printingChecked], [true, true]);
});
