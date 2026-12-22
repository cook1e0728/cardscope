import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createTcgdexPricing, dropStaleTcgdexPricing, parseTcgdexPricing, sameTcgdexName, tcgdexCardUrl, tcgdexEnCardId } from '../providers/tcgdex-pricing.mjs';
import { catalogCollectionAllowed, sourcePolicyForProvider } from '../providers/source-policy.mjs';

const NOW = Date.parse('2026-10-11T00:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const iso = ms => new Date(ms).toISOString();

// Shape taken from a live call to https://api.tcgdex.net/v2/ja/cards/SV6a-039 (2026-10-11).
const cardmarket = (over = {}) => ({ updated: iso(NOW - DAY), unit: 'EUR', idProduct: 773788, avg: 0.28, low: 0.03, trend: 0.2, avg1: 0.15, avg7: 0.18, avg30: 0.25, 'avg-holo': null, 'low-holo': null, 'trend-holo': 0, ...over });
const sv6a039 = (over = {}) => ({ id: 'SV6a-039', localId: '039', name: 'モモワロウex', variants_detailed: [{ type: 'holo', size: 'standard', thirdParty: { cardmarket: 773788, tcgplayer: 566290 }, variantId: 'jr7oetx1mqug9', pricing: { cardmarket: cardmarket(over), tcgplayer: null } }] });
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('trend becomes the market price and low the listing price, per variant, with the update time and Cardmarket product', () => {
  const card = sv6a039();
  card.variants_detailed.push({ type: 'reverse', pricing: { cardmarket: cardmarket({ idProduct: 773789, trend: 0.35, low: 0.1, updated: iso(NOW - 2 * DAY) }), tcgplayer: null } });
  const records = parseTcgdexPricing(card, 'SV6a-039');
  assert.deepEqual(records.map(r => [r.variant, r.priceType, r.amount, r.idProduct]), [['holo', 'market', 0.2, 773788], ['holo', 'listing', 0.03, 773788], ['reverse', 'market', 0.35, 773789], ['reverse', 'listing', 0.1, 773789]]);
  assert.equal(records[0].provider, 'tcgdex');
  assert.equal(records[0].market, 'Cardmarket');
  assert.equal(records[0].currency, 'EUR');
  assert.equal(records[0].providerCardId, 'SV6a-039');
  assert.equal(records[0].observedAt, iso(NOW - DAY));
  assert.equal(records[0].sourceUrl, 'https://api.tcgdex.net/v2/ja/cards/SV6a-039');
  assert.equal(records.some(r => 'avg' in r || r.amount === 0.28), false, 'avg fields are never exposed');
});

test('a trend under a tenth of the lowest ask is dropped (JP SV1S-083 2026-12-09: trend 0.02, low 9); bulk cards at the floor keep it', () => {
  const card = { id: 'SV1S-083', pricing: { cardmarket: cardmarket({ trend: 0.02, low: 9, updated: iso(NOW - DAY) }) } };
  assert.deepEqual(parseTcgdexPricing(card, 'SV1S-083').map(r => [r.priceType, r.amount]), [['listing', 9]]);
  const bulk = { id: 'b-1', pricing: { cardmarket: cardmarket({ trend: 0.02, low: 0.02, updated: iso(NOW - DAY) }) } };
  assert.deepEqual(parseTcgdexPricing(bulk, 'b-1').map(r => [r.priceType, r.amount]), [['market', 0.02], ['listing', 0.02]]);
});

// Shape taken from a live call to https://api.tcgdex.net/v2/en/cards/sv03.5-006 (2026-10-13).
const tcgplayer = (over = {}) => ({ unit: 'USD', updated: iso(NOW - DAY), holofoil: { productId: 502558, lowPrice: 5.75, midPrice: 9, highPrice: 213, marketPrice: 7.92, directLowPrice: 19.95 }, ...over });
const mew006 = (tp = tcgplayer()) => ({ id: 'sv03.5-006', localId: '006', name: 'Charizard ex', variants_detailed: [{ type: 'holo', thirdParty: { cardmarket: 733601, tcgplayer: 502558 }, pricing: { cardmarket: cardmarket({ idProduct: 733601, trend: 7.69, low: 4.4 }), tcgplayer: tp } }, { type: 'holo', size: 'jumbo', pricing: { cardmarket: null, tcgplayer: tp } }] });

test('ADR 0038: TCGplayer marketPrice and lowPrice become market and listing in USD per finish, from the English endpoint, without repeats', () => {
  const records = parseTcgdexPricing(mew006(), 'sv03.5-006', { language: 'en' });
  assert.deepEqual(records.map(r => [r.market, r.variant, r.priceType, r.amount, r.currency, r.idProduct]), [['Cardmarket', 'holo', 'market', 7.69, 'EUR', 733601], ['Cardmarket', 'holo', 'listing', 4.4, 'EUR', 733601], ['TCGplayer', 'holofoil', 'market', 7.92, 'USD', 502558], ['TCGplayer', 'holofoil', 'listing', 5.75, 'USD', 502558]]);
  assert.equal(records[2].sourceUrl, 'https://api.tcgdex.net/v2/en/cards/sv03.5-006');
  assert.equal(records.some(r => [9, 213, 19.95].includes(r.amount)), false, 'mid, high and direct-low prices are never exposed');
  assert.deepEqual(parseTcgdexPricing(mew006(tcgplayer({ unit: 'EUR' })), 'x', { language: 'en' }).map(r => r.market), ['Cardmarket', 'Cardmarket']);
  assert.deepEqual(parseTcgdexPricing(mew006(tcgplayer({ updated: null })), 'x', { language: 'en' }).map(r => r.market), ['Cardmarket', 'Cardmarket']);
  assert.equal(tcgdexCardUrl('sv03.5-006', 'en'), 'https://api.tcgdex.net/v2/en/cards/sv03.5-006');
});
test('ADR 0038: English card IDs follow the set map number format, and English names fold case, hyphens, accents and LV.X', () => {
  assert.equal(tcgdexEnCardId({ tcgdex: 'sv03.5', numberFormat: 'pad3' }, '6'), 'sv03.5-006');
  assert.equal(tcgdexEnCardId({ tcgdex: 'swsh9tg', numberFormat: 'pad3' }, 'TG1'), 'swsh9tg-TG001');
  assert.equal(tcgdexEnCardId({ tcgdex: 'xy3', numberFormat: 'none' }, '55a'), 'xy3-55a');
  assert.equal(tcgdexEnCardId({ tcgdex: 'x', numberFormat: 'unknown' }, '1'), null);
  assert.equal(tcgdexEnCardId(undefined, '1'), null);
  assert.equal(tcgdexEnCardId({ tcgdex: 'sv10.5b', numberFormat: 'pad3', numberSource: 'providerId' }, '60', 'zsv10pt5-80'), 'sv10.5b-080', 'the provider ID wins where the printed number is wrong');
  assert.equal(tcgdexEnCardId({ tcgdex: 'sv10.5b', numberFormat: 'pad3', numberSource: 'providerId' }, '60', null), null);
  assert.equal(sameTcgdexName('Shuckle-GX', 'Shuckle GX', 'en'), true);
  assert.equal(sameTcgdexName('Flabébé', 'flabebe', 'en'), true);
  assert.equal(sameTcgdexName('Garchomp LV.X', 'Garchomp', 'en'), true);
  assert.equal(sameTcgdexName('Charizard ex', 'Charmander', 'en'), false);
  assert.equal(sameTcgdexName('Shuckle-GX', 'Shuckle GX', 'ja'), false, 'Japanese names stay strict');
});
test('prices given only on the card (no per-variant pricing) are still read, Cardmarket without a finish', () => {
  const card = { id: 'xy3-91', name: 'Focus Sash', variants_detailed: [{ type: 'normal', size: 'standard' }], thirdParty: { cardmarket: 281755, tcgplayer: 92272 }, pricing: { cardmarket: cardmarket({ idProduct: 281755, trend: 0.92, low: 0.02 }), tcgplayer: tcgplayer({ holofoil: undefined, normal: { productId: 92272, lowPrice: 0.1, marketPrice: 0.57 }, 'reverse-holofoil': { productId: 92272, lowPrice: 0.39, marketPrice: 2.15 } }) } };
  assert.deepEqual(parseTcgdexPricing(card, 'xy3-91', { language: 'en' }).map(r => [r.market, r.variant, r.priceType, r.amount]), [['Cardmarket', null, 'market', 0.92], ['Cardmarket', null, 'listing', 0.02], ['TCGplayer', 'normal', 'market', 0.57], ['TCGplayer', 'normal', 'listing', 0.1], ['TCGplayer', 'reverse-holofoil', 'market', 2.15], ['TCGplayer', 'reverse-holofoil', 'listing', 0.39]]);
});
test('missing, zero, non-EUR and undated prices produce no record', () => {
  assert.deepEqual(parseTcgdexPricing({ id: 'X-1' }), []);
  assert.deepEqual(parseTcgdexPricing({ id: 'X-1', variants_detailed: [{ type: 'normal', pricing: { cardmarket: null, tcgplayer: null } }] }), []);
  assert.deepEqual(parseTcgdexPricing(sv6a039({ trend: 0, low: null })), []);
  assert.deepEqual(parseTcgdexPricing(sv6a039({ unit: 'USD' })), []);
  assert.deepEqual(parseTcgdexPricing(sv6a039({ updated: 'not-a-date' })), []);
  assert.deepEqual(parseTcgdexPricing(sv6a039({ trend: 0.5, low: null })).map(r => r.priceType), ['market']);
});

test('records older than 14 days are dropped, 10 days and exactly 14 days still count (ADR 0064)', () => {
  const records = parseTcgdexPricing(sv6a039({ updated: iso(NOW - 14 * DAY - 1000) }), 'SV6a-039');
  assert.equal(records.length, 2);
  assert.deepEqual(dropStaleTcgdexPricing(records, { now: NOW }), []);
  assert.equal(dropStaleTcgdexPricing(parseTcgdexPricing(sv6a039({ updated: iso(NOW - 10 * DAY) }), 'SV6a-039'), { now: NOW }).length, 2);
  assert.equal(dropStaleTcgdexPricing(parseTcgdexPricing(sv6a039({ updated: iso(NOW - 14 * DAY) }), 'SV6a-039'), { now: NOW }).length, 2);
});

test('the fetch is cached for the TTL, and a record that goes stale inside the cache window is dropped on read', async () => {
  let clock = NOW, calls = 0, lastUrl = null, lastOptions = null;
  const fetchPricing = createTcgdexPricing({ ttlMs: DAY, now: () => clock, fetch: async (url, options) => { calls++; lastUrl = String(url); lastOptions = options; return jsonResponse(sv6a039({ updated: iso(NOW - 13.5 * DAY) })); } });
  assert.equal((await fetchPricing('SV6a-039')).length, 2);
  assert.equal(lastUrl, 'https://api.tcgdex.net/v2/ja/cards/SV6a-039');
  assert.ok(lastOptions.signal instanceof AbortSignal, 'the request has a timeout');
  clock = NOW + 12 * DAY / 24;
  assert.equal((await fetchPricing('SV6a-039')).length, 2);
  assert.equal(calls, 1, 'second call is served from memory');
  clock = NOW + 18 * 60 * 60 * 1000;
  assert.deepEqual(await fetchPricing('SV6a-039'), [], 'the data is now 14.25 days old: still cached, but not shown');
  assert.equal(calls, 1);
  clock = NOW + DAY + 1000;
  await fetchPricing('SV6a-039');
  assert.equal(calls, 2, 'the cache expires after 24 hours');
});

test('by default a current price is refetched after an hour', async () => {
  let clock = NOW, calls = 0;
  const fetchPricing = createTcgdexPricing({ now: () => clock, fetch: async () => { calls++; return jsonResponse(sv6a039({ updated: iso(NOW) })); } });
  await fetchPricing('SV6a-039');
  clock = NOW + 59 * 60 * 1000;
  await fetchPricing('SV6a-039');
  assert.equal(calls, 1);
  clock = NOW + 61 * 60 * 1000;
  await fetchPricing('SV6a-039');
  assert.equal(calls, 2);
});

test('an unknown card (404) is cached as empty', async () => {
  let calls = 0;
  const fetchPricing = createTcgdexPricing({ now: () => NOW, fetch: async () => { calls++; return jsonResponse({ error: 'not found' }, 404); } });
  assert.deepEqual(await fetchPricing('ZZ-999'), []);
  assert.deepEqual(await fetchPricing('ZZ-999'), []);
  assert.equal(calls, 1);
});

test('a failed lookup throws and is not cached, so the next call retries', async () => {
  let calls = 0;
  const outcomes = [() => jsonResponse({}, 500), () => { throw new Error('socket hang up'); }, () => jsonResponse(sv6a039())];
  const fetchPricing = createTcgdexPricing({ now: () => NOW, fetch: async () => outcomes[calls++]() });
  await assert.rejects(fetchPricing('SV6a-039'), /TCGDEX_PRICING_500/);
  await assert.rejects(fetchPricing('SV6a-039'), /socket hang up/);
  assert.equal((await fetchPricing('SV6a-039')).length, 2);
  assert.equal(calls, 3);
  assert.equal((await fetchPricing('SV6a-039')).length, 2);
  assert.equal(calls, 3);
});

test('concurrent requests for one card share a single upstream call', async () => {
  let calls = 0;
  const fetchPricing = createTcgdexPricing({ now: () => NOW, fetch: async () => { calls++; await new Promise(resolve => setTimeout(resolve, 20)); return jsonResponse(sv6a039()); } });
  const results = await Promise.all([fetchPricing('SV6a-039'), fetchPricing('SV6a-039'), fetchPricing('SV6a-039')]);
  assert.deepEqual(results.map(r => r.length), [2, 2, 2]);
  assert.equal(calls, 1);
});

test('expectedName keeps a derived ID only when TCGdex has the same Japanese name (ADR 0037)', async () => {
  let calls = 0;
  const fetchPricing = createTcgdexPricing({ now: () => NOW, fetch: async () => { calls++; return jsonResponse(sv6a039()); } });
  assert.equal((await fetchPricing('SV6a-039', { expectedName: 'モモワロウ ex' })).length, 2, 'NFKC and spaces are ignored');
  assert.deepEqual(await fetchPricing('SV6a-039', { expectedName: 'モモワロウ' }), []);
  assert.equal((await fetchPricing('SV6a-039')).length, 2, 'no expected name: tcgdex-ja provider IDs are trusted as before');
  assert.equal(calls, 1, 'the name is cached with the prices');
});

test('ids that could escape the endpoint path are refused without a request', async () => {
  let calls = 0;
  const fetchPricing = createTcgdexPricing({ now: () => NOW, fetch: async () => { calls++; return jsonResponse(sv6a039()); } });
  for (const id of ['', null, undefined, '../cards/x', 'SV6a-039/../..', 'a b', 'SV6a-039?x=1']) assert.deepEqual(await fetchPricing(id), []);
  assert.equal(calls, 0);
  assert.equal(tcgdexCardUrl('SV6a-039'), 'https://api.tcgdex.net/v2/ja/cards/SV6a-039');
});

test('the source registry lists tcgdex-pricing as an enabled, risk-accepted market API', () => {
  const policy = sourcePolicyForProvider('tcgdexPricing');
  assert.equal(policy.id, 'tcgdex-pricing');
  assert.equal(policy.kind, 'market-api');
  assert.equal(policy.region, 'EU');
  assert.equal(policy.metadataCollection, 'risk-accepted');
  assert.equal(policy.imagePolicy, 'not-collected');
  assert.equal(policy.attributionRequired, true);
  assert.equal(policy.refreshHours, 24);
  assert.equal(catalogCollectionAllowed('tcgdexPricing'), true);
});

// --- /api/cards/:id/market over HTTP, with Supabase and every outside host replaced by fixtures ---

import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

function ygoprodeckBody(names) {
  return { data: names.map((name, index) => ({ id: 1000 + index, name, type: 'Normal Monster', card_images: [{ image_url_small: 'https://example.invalid/x.jpg' }], card_prices: [{ cardmarket_price: '1.50', tcgplayer_price: '2.00', ebay_price: '3', amazon_price: '4', coolstuffinc_price: '5' }],
    // card_prices above is the cross-printing lowest and must never be shown; only these per-printing set prices may be.
    card_sets: [{ set_name: 'LOB', set_code: 'LOB-EN001', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)', set_price: '12.34' }, { set_name: 'LOB', set_code: 'LOB-EN001', set_rarity: 'Secret Rare', set_rarity_code: '(ScR)', set_price: '45.00' }, { set_name: 'LOB', set_code: 'LOB-EN002', set_rarity: 'Common', set_rarity_code: '(C)', set_price: '0' }, { set_name: 'LOB JP', set_code: 'LOB-JP001', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)', set_price: '9.99' }] })) };
}

test('market endpoint: tcgdex-ja Pokemon cards get NT$-converted Cardmarket prices; other cards and non-exact Yu-Gi-Oh! names get none', async () => {
  const printing = (cardId, source, providerId, over = {}) => ({ id: cardId, cardId, seriesId: 's', region: 'JP', language: 'ja-JP', localSetCode: 'SV6a', localCardNumber: '039', rarity: 'RR', imageUrl: null, imageRehostRequired: false, source, providerId, metadata: {}, ...over });
  const base = { canonicalId: null, seriesId: 's', officialCardNumber: '039', rarity: 'RR', nameEn: null, nameKo: null, aliases: [], metadata: {} };
  const cards = {
    'pokemon-tcgdex-ja-sv6a-039': { ...base, id: 'pokemon-tcgdex-ja-sv6a-039', game: 'pokemon', nameZh: '桃歹郎ex', nameJa: 'モモワロウex', printings: [printing('pokemon-tcgdex-ja-sv6a-039', 'tcgdex-ja', 'SV6a-039')] },
    'pokemon-official-ja-x': { ...base, id: 'pokemon-official-ja-x', game: 'pokemon', nameZh: null, nameJa: '官方匯入', printings: [printing('pokemon-official-ja-x', 'pokemon-card-official-jp', 'abc123')] },
    // ADR 0037: official-import JP cards in a checked series, looked up as <set>-<number> and kept only when TCGdex's Japanese name matches.
    'pokemon-official-ja-sv5k-080': { ...base, id: 'pokemon-official-ja-sv5k-080', game: 'pokemon', nameZh: '鬼斯', nameJa: 'ゴース', printings: [printing('pokemon-official-ja-sv5k-080', 'pokemon-card-official-jp', '45523', { localSetCode: 'SV5K', localCardNumber: '080', nameJa: 'ゴース' })] },
    'pokemon-official-ja-sv5m-050': { ...base, id: 'pokemon-official-ja-sv5m-050', game: 'pokemon', nameZh: null, nameJa: 'ゴース', printings: [printing('pokemon-official-ja-sv5m-050', 'pokemon-card-official-jp', '1', { localSetCode: 'SV5M', localCardNumber: '050', nameJa: 'ゴース' })] },
    'pokemon-official-ja-sv5k-080-v2': { ...base, id: 'pokemon-official-ja-sv5k-080-v2', game: 'pokemon', nameZh: null, nameJa: 'ゴース', printings: [printing('pokemon-official-ja-sv5k-080-v2', 'pokemon-card-official-jp', '2', { localSetCode: 'SV5K', localCardNumber: '080', nameJa: 'ゴース' })] },
    'pokemon-pokemontcg-sv3pt5-6': { ...base, id: 'pokemon-pokemontcg-sv3pt5-6', game: 'pokemon', nameZh: null, nameJa: null, nameEn: 'Charizard ex', officialCardNumber: '6', printings: [printing('pokemon-pokemontcg-sv3pt5-6', 'pokemontcg', 'sv3pt5-6', { region: 'US', language: 'en-US', localSetCode: 'sv3pt5', localCardNumber: '6' })] },
    'yugioh-dm': { ...base, id: 'yugioh-dm', game: 'yugioh', nameZh: '黑魔導', nameJa: null, nameEn: 'Dark Magician', printings: [] },
    // Per-printing price: a US printing matches by set code + rarity; JP, a rarity YGOPRODeck lacks and a zero set_price get nothing.
    'yugioh-bewd-jp': { ...base, id: 'yugioh-bewd-jp', game: 'yugioh', nameZh: '青眼白龍', nameJa: null, nameEn: 'blue-eyes white dragon', printings: [printing('yugioh-bewd-jp', 'x', 'p', { region: 'JP', localCardNumber: 'LOB-JP001', rarity: 'Ultra Rare' })] },
    'yugioh-bewd-rarity': { ...base, id: 'yugioh-bewd-rarity', game: 'yugioh', nameZh: '青眼白龍', nameJa: null, nameEn: 'blue-eyes white dragon', printings: [printing('yugioh-bewd-rarity', 'x', 'p', { region: 'US', language: 'en-US', localCardNumber: 'LOB-EN001', rarity: 'Common' })] },
    'yugioh-bewd-zero': { ...base, id: 'yugioh-bewd-zero', game: 'yugioh', nameZh: '青眼白龍', nameJa: null, nameEn: 'blue-eyes white dragon', printings: [printing('yugioh-bewd-zero', 'x', 'p', { region: 'US', language: 'en-US', localCardNumber: 'LOB-EN002', rarity: 'Common' })] },
    'yugioh-bewd': { ...base, id: 'yugioh-bewd', game: 'yugioh', nameZh: '青眼白龍', nameJa: null, nameEn: 'blue-eyes white dragon', printings: [printing('yugioh-bewd', 'x', 'p', { region: 'US', language: 'en-US', localSetCode: 'LOB', localCardNumber: 'LOB-EN001', rarity: 'UR' })] }
  };
  let supabaseRequests = 0;
  const mockSupabase = createServer((req, res) => {
    supabaseRequests++;
    const url = new URL(req.url, 'http://mock-supabase'), table = url.pathname.split('/').at(-1);
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      let body = [];
      if (table === 'get_card_detail') {
        const card = cards[JSON.parse(raw || '{}').p_id];
        body = { cards: card ? [card] : [], series: [], games: [{ id: card?.game || 'pokemon', nameZh: card?.game === 'yugioh' ? '遊戲王' : '寶可夢' }] };
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  const supabasePort = await listenOnUsablePort(mockSupabase);
  const dir = await mkdtemp(join(tmpdir(), 'cardscope-tcgdex-'));
  const preload = join(dir, 'stub-fetch.mjs');
  const fixtures = [
    ['api.tcgdex.net/v2/ja/cards/SV6a-039', 200, sv6a039({ updated: new Date(Date.now() - DAY).toISOString() })],
    ['db.ygoprodeck.com/api/v7/cardinfo.php?fname=Dark+Magician&', 200, ygoprodeckBody(['Dark Magician Girl', 'Dark Magician of Chaos'])],
    ['db.ygoprodeck.com/api/v7/cardinfo.php?fname=blue-eyes+white+dragon&', 200, ygoprodeckBody(['Blue-Eyes Ultimate Dragon', 'Blue-Eyes White Dragon'])],
    ['api.tcgdex.net/v2/ja/cards/SV5K-080', 200, { ...sv6a039({ updated: new Date(Date.now() - DAY).toISOString() }), id: 'SV5K-080', localId: '080', name: 'ゴース' }],
    ['api.tcgdex.net/v2/ja/cards/SV5M-050', 200, { ...sv6a039({ updated: new Date(Date.now() - DAY).toISOString() }), id: 'SV5M-050', localId: '050', name: 'メルメタル' }],
    ['api.tcgdex.net/v2/en/cards/sv03.5-006', 200, { ...mew006(tcgplayer({ updated: new Date(Date.now() - DAY).toISOString() })), variants_detailed: [{ type: 'holo', pricing: { cardmarket: null, tcgplayer: tcgplayer({ updated: new Date(Date.now() - DAY).toISOString() }) } }] }],
    ['open.er-api.com', 200, { result: 'success', time_last_update_utc: 'Fri, 09 Oct 2026 00:02:31 +0000', rates: { TWD: 1, JPY: 4.8, USD: 0.031, EUR: 0.0275 } }]
  ];
  await writeFile(preload, `const real=globalThis.fetch,fixtures=${JSON.stringify(fixtures)};globalThis.fetch=async(input,options)=>{const url=String(input?.url||input);for(const [key,status,body] of fixtures)if(url.includes(key))return new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json'}});if(/^https?:\\/\\/(?!127\\.0\\.0\\.1)/.test(url))return new Response('{}',{status:599});return real(input,options)};`);
  let started;
  try {
    started = await spawnTestServer({ label: 'market fixture', preload, env: { SUPABASE_URL: `http://127.0.0.1:${supabasePort}`, SUPABASE_SERVICE_KEY: 'local-fixture-key', SUPABASE2_URL: `http://127.0.0.1:${supabasePort}`, SUPABASE2_SERVICE_KEY: 'local-fixture-key' } });
    const market = async id => { const response = await fetch(`${started.baseUrl}/api/cards/${id}/market`); assert.equal(response.status, 200); return (await response.json()).data; };

    const pokemon = await market('pokemon-tcgdex-ja-sv6a-039');
    const requestsAfterFirst = supabaseRequests;
    await market('pokemon-tcgdex-ja-sv6a-039');
    assert.equal(supabaseRequests, requestsAfterFirst, 'a repeat within the cache window does not query the database again');
    assert.deepEqual(pokemon.sources.map(s => [s.source, s.status]).sort(), [['tcgdex', 'ok']], 'Yuyu-tei declined reuse (registry: denied), so its stored rows are not queried');
    const tcgdex = pokemon.records.filter(r => r.provider === 'tcgdex');
    assert.deepEqual(tcgdex.map(r => [r.priceType, r.amount, r.currency, r.variant, r.market]), [['market', 0.2, 'EUR', 'holo', 'Cardmarket'], ['listing', 0.03, 'EUR', 'holo', 'Cardmarket']]);
    assert.equal(tcgdex[0].priceTwd, Math.round(0.2 / 0.0275), 'EUR converted with the ExchangeRate-API rate');
    assert.equal(tcgdex[0].sourceUrl, 'https://api.tcgdex.net/v2/ja/cards/SV6a-039');
    assert.equal(tcgdex[0].idProduct, 773788);
    assert.deepEqual(tcgdex.map(r => r.region), ['JP', 'JP'], 'every price names the printing it belongs to');
    assert.equal(pokemon.meta.exchangeRates.source, 'ExchangeRate-API');
    assert.equal(pokemon.meta.exchangeRates.updatedAt, '2026-10-09');
    assert.equal(pokemon.meta.priceTypes.market, '平台參考價');

    const official = await market('pokemon-official-ja-x');
    assert.deepEqual(official.sources.map(s => s.source), [], 'no TCGdex lookup without a tcgdex-ja printing');
    assert.deepEqual(official.records, []);

    const checked = await market('pokemon-official-ja-sv5k-080');
    assert.deepEqual(checked.records.filter(r => r.provider === 'tcgdex').map(r => [r.priceType, r.providerCardId]), [['market', 'SV5K-080'], ['listing', 'SV5K-080']]);
    const otherName = await market('pokemon-official-ja-sv5m-050');
    assert.deepEqual(otherName.sources.map(s => [s.source, s.status]), [['tcgdex', 'ok']]);
    assert.deepEqual(otherName.records, [], 'TCGdex SV5M-050 is a different card: no price');
    const variant = await market('pokemon-official-ja-sv5k-080-v2');
    assert.deepEqual(variant.sources, [], 'split variants are never looked up');

    const us = await market('pokemon-pokemontcg-sv3pt5-6');
    assert.deepEqual(us.records.map(r => [r.market, r.variant, r.priceType, r.amount, r.currency, r.providerCardId, r.language]), [['TCGplayer', 'holofoil', 'market', 7.92, 'USD', 'sv03.5-006', 'en-US'], ['TCGplayer', 'holofoil', 'listing', 5.75, 'USD', 'sv03.5-006', 'en-US']]);
    assert.equal(us.records[0].cardName, 'Charizard ex');
    assert.deepEqual(us.records.map(r => r.region), ['US', 'US']);
    assert.deepEqual(us.records.map(r => r.cardId), ['pokemon-pokemontcg-sv3pt5-6', 'pokemon-pokemontcg-sv3pt5-6']);

    const noExact = await market('yugioh-dm');
    assert.deepEqual(noExact.records, [], 'no exact-name match: no price, and never the first search result');

    const exact = await market('yugioh-bewd');
    assert.deepEqual(exact.records.map(r => [r.market, r.amount, r.currency, r.scope, r.region, r.setCode, r.rarity]), [['YGOPRODeck', 12.34, 'USD', 'printing-set-price', 'US', 'LOB-EN001', 'Ultra Rare']], 'rarity UR matches the (UR) code; the 1.5 EUR / 2 USD cross-printing lowest is not added beside it');
    assert.equal(exact.records[0].cardName, 'Blue-Eyes White Dragon');
    assert.equal(exact.records[0].priceTwd, Math.round(12.34 / 0.031));
    assert.deepEqual((await market('yugioh-bewd-jp')).records, [], 'JP only: the global lowest is not an OCG price, so none shown');
    for (const id of ['yugioh-bewd-rarity', 'yugioh-bewd-zero']) assert.deepEqual((await market(id)).records.map(r => [r.market, r.amount, r.currency, r.scope, r.region ?? null]), [['TCGplayer', 2, 'USD', 'cross-version-lowest', null], ['Cardmarket', 1.5, 'EUR', 'cross-version-lowest', null]], `${id}: no per-printing price, so the labelled cross-version lowest`);
  } finally {
    await started?.stop();
    await closeHttpServer(mockSupabase);
    await rm(dir, { recursive: true, force: true });
  }
});

test('tcgdexLookups: every lookup carries the card id of its own printing, so a US price is never filed under the Japanese card', async () => {
  const { tcgdexLookups } = await import('../providers/catalog-core.mjs');
  const jp = { source: 'tcgdex-ja', providerId: 'SV2a-006', region: 'JP', cardId: 'jp-1', localSetCode: 'SV2a', localCardNumber: '006' };
  const us = { source: 'pokemontcg', providerId: 'sv3pt5-6', region: 'US', cardId: 'us-1', localSetCode: 'sv3pt5', localCardNumber: '6', nameEn: 'Charizard ex' };
  assert.deepEqual(tcgdexLookups({ id: 'jp-1', nameEn: 'Charizard ex', printings: [jp, us] }).map(x => [x.id, x.cardId]), [['SV2a-006', 'jp-1'], ['sv03.5-006', 'us-1']]);
});
