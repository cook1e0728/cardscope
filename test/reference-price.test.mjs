import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import vm from 'node:vm';
import { closeHttpServer, importTestServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';
import { T_STUB_SOURCE, tStub, localPriceStub } from './helpers/t-stub.mjs';

// 卡牆參考價（寶可夢）、價格排序、價格分頁的跨版本對照表（migration 20261024090000）。
const imported = await importTestServer('reference-price');
const { referenceChange, fxJump, buildBrowsePage, buildPrintingIndex, buildVersionPrices, normalizeBrowseSort, referencePriceFromRow } = imported.mod;
after(() => imported.stop());

const [migration, html, ui, server] = await Promise.all(['../supabase/migrations/20261024090000_price_reference_browse.sql', '../index.html', '../ui-enhancements.js', '../server.mjs'].map(path => readFile(new URL(path, import.meta.url), 'utf8')));
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const slice = (source, from, to) => { const start = source.indexOf(from), end = source.indexOf(to, start + from.length); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return source.slice(start, end); };

test('migration: only new functions, Cardmarket EUR within 7 days, service role only, nothing existing is touched', () => {
  const created = [...migration.matchAll(/create or replace function public\.(\w+)/g)].map(match => match[1]);
  assert.deepEqual(created, ['price_reference_best', 'browse_cards_json', 'browse_cards_priced']);
  assert.doesNotMatch(migration, /create (unique )?index|create table|alter table|drop |insert |update |delete /i, '不新增資料表或索引，也不改資料');
  assert.match(migration, /s\.provider = 'cardmarket'/);
  assert.match(migration, /s\.snapshot_date >= current_date - 7/);
  assert.match(migration, /order by s\.card_id, s\.variant, s\.snapshot_date desc/, '每個 variant 取最新一列');
  for (const name of created) assert.match(migration, new RegExp(`revoke all on function public\\.${name}\\([^)]*\\) from public, anon, authenticated;\\s*grant execute on function public\\.${name}\\([^)]*\\) to service_role;`), name);
  assert.match(migration, /browse_keys_fresh\(p_game\)/, '世代鍵新鮮才走 mat，否則退回即時版本（與 browse_cards_filtered 相同的護欄）');
  assert.match(migration, /'unmapped'/, '稀有度對照表缺值時回報，伺服器重建後重試');
});

test('migration 20261030150000: reference window widened to 14 days, still latest-per-variant, same signature and grants, nothing else touched', async () => {
  const windowMigration = await readFile(new URL('../supabase/migrations/20261030150000_price_reference_window.sql', import.meta.url), 'utf8');
  assert.deepEqual([...windowMigration.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)/g)].map(match => [match[1], match[2]]), [['price_reference_best', 'p_ids text[] default null']]);
  assert.doesNotMatch(windowMigration, /create (unique )?index|create table|alter table|drop |insert |update |delete /i);
  assert.equal([...windowMigration.matchAll(/snapshot_date >= current_date - 14/g)].length, 2, '兩個分支（指定 id、整張表）都用 14 天');
  assert.doesNotMatch(windowMigration, /current_date - 7/);
  assert.equal([...windowMigration.matchAll(/m\.provider = 'cardmarket'/g)].length, 2);
  assert.match(windowMigration, /max\(m\.snapshot_date\)/, '每個 variant 取最新一列（先找最新日期再用主鍵回表）');
  assert.match(windowMigration, /case l\.variant when 'normal' then 0 when '' then 1 when 'holo' then 2 when 'reverse' then 3 else 4 end/, 'variant 優先序不變');
  assert.match(windowMigration, /revoke all on function public\.price_reference_best\(text\[\]\) from public, anon, authenticated;\s*grant execute on function public\.price_reference_best\(text\[\]\) to service_role;/);
});

test('migration 20261223120000: price sort reads the precomputed prices, server-only, refreshed hourly without blocking reads', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261223120000_price_reference_mat.sql', import.meta.url), 'utf8');
  assert.match(sql, /create materialized view public\.price_reference_mat as\s+select b\.card_id, b\.currency, b\.amount from public\.price_reference_best\(null\) b;/, '價格規則仍只有 price_reference_best 一份');
  assert.match(sql, /create unique index \w+ on public\.price_reference_mat \(card_id\)/, 'concurrently 需要唯一索引');
  assert.match(sql, /'40 \* \* \* \*', 'refresh materialized view concurrently public\.price_reference_mat'/);
  assert.match(sql, /revoke all on public\.price_reference_mat from public, anon, authenticated;/, 'materialized view 沒有 RLS');
  const priced = sql.slice(sql.indexOf('FUNCTION public.browse_cards_priced'));
  assert.match(priced, /join public\.price_reference_mat b on b\.card_id = s\.id/);
  assert.doesNotMatch(priced, /price_reference_best/, '排序時不再重算全站參考價');
});

test('only Pokemon may sort by price; every other game keeps number order', () => {
  assert.equal(normalizeBrowseSort('price-desc', 'pokemon'), 'price-desc');
  assert.equal(normalizeBrowseSort('PRICE-ASC', 'pokemon'), 'price-asc');
  for (const game of ['onepiece', 'yugioh', 'haikyuu', 'dragonball-fw', null]) assert.equal(normalizeBrowseSort('price-desc', game), 'number-asc', String(game));
  assert.equal(normalizeBrowseSort('name-asc', 'onepiece'), 'name-asc');
  assert.equal(normalizeBrowseSort('bogus', 'pokemon'), 'number-asc');
});

test('price order inside a series: priced cards first in either direction, no price last, ties by number', () => {
  const cards = [['c3', '003', 5], ['c1', '001', null], ['c2', '002', 20], ['c4', '004', 5], ['c5', '005', undefined], ['c6', '006', 0.5]].map(([id, number, price]) => ({ id, game: 'pokemon', officialCardNumber: number, rarity: 'C', price }));
  const rows = cards.map(({ price, ...card }) => card), priceByCard = new Map(cards.filter(card => card.price != null).map(card => [card.id, card.price]));
  const order = sort => buildBrowsePage(rows, { sort, priceByCard, printingByCard: buildPrintingIndex([]) }).data.map(card => card.id);
  assert.deepEqual(order('price-desc'), ['c2', 'c3', 'c4', 'c6', 'c1', 'c5']);
  assert.deepEqual(order('price-asc'), ['c6', 'c3', 'c4', 'c2', 'c1', 'c5']);
  assert.deepEqual(buildBrowsePage(rows, { sort: 'price-desc' }).data.map(card => card.id), ['c1', 'c2', 'c3', 'c4', 'c5', 'c6'], '沒有任何價格資料時就是編號順序');
});

test('referencePrice rows: Cardmarket EUR, positive amounts only, never a zero or a guess', () => {
  const row = { card_id: 'c1', variant: 'holo', currency: 'EUR', amount: '12.30', snapshot_date: '2026-10-22', observed_at: '2026-10-22T22:54:32.744+00:00' };
  assert.deepEqual(referencePriceFromRow(row), { amount: 12.3, currency: 'EUR', source: 'cardmarket', variant: 'holo', observedAt: '2026-10-22T22:54:32.744+00:00', snapshotDate: '2026-10-22' });
  assert.equal(referencePriceFromRow({ ...row, observed_at: null }).observedAt, '2026-10-22T00:00:00.000Z', '沒有來源時間就用快照日期');
  for (const bad of [{ amount: 0 }, { amount: null }, { amount: 'x' }, { amount: -1 }, { currency: 'JPY' }, { snapshot_date: null }, { card_id: '' }]) assert.equal(referencePriceFromRow({ ...row, ...bad }), null, JSON.stringify(bad));
  assert.equal(referencePriceFromRow({ ...row, variant: 'tcgapi-holofoil', currency: 'USD', amount: '4.5' }), null, '已停用的 tcgapi-* 不再當參考價');
  for (const [variant, shown] of [['tcgcsv-normal', 'normal'], ['reverse-holofoil', 'reverse-holofoil'], ['', '']]) assert.deepEqual([referencePriceFromRow({ ...row, variant, currency: 'USD' })].map(p => [p.source, p.variant]), [['tcgplayer', shown]], 'TCGCSV 與 TCGdex 轉來的美元列');
});

const printing = (cardId, region, extra = {}) => ({ cardId, region, language: { JP: 'ja-JP', TW: 'zh-TW', US: 'en-US' }[region], localSetCode: 'S1', localCardNumber: '001', ...extra });
const live = (region, extra = {}) => ({ provider: 'tcgdex', market: 'Cardmarket', priceType: 'market', variant: 'holo', currency: 'EUR', amount: 10, priceTwd: 360, observedAt: '2026-10-22T00:00:00.000Z', region, ...extra });
const snapshotCard = (cardId, prices) => ({ cardId, prices });
const snap = (provider, variant, amount, extra = {}) => ({ provider, variant, currency: provider === 'cardmarket' ? 'EUR' : 'USD', amount, amountTwd: Math.round(amount * 36), snapshotDate: '2026-10-21', ...extra });

test('version price table: every row belongs to its own printing, nothing is ranked or added up', () => {
  const card = { id: 'k-jp', printings: [printing('k-us', 'US'), printing('k-tw', 'TW'), printing('k-jp', 'JP')] };
  const versions = buildVersionPrices(card, [live('JP', { amount: 99 }), live('US', { amount: 5 }), { ...live('JP'), provider: 'yuyutei', market: 'JP', priceType: 'buyback', currency: 'JPY', amount: 800, variant: undefined }], [], { fx: null });
  assert.deepEqual(versions.map(version => version.region), ['JP', 'TW', 'US'], '版本固定依 日、台、美 排序，不依價格');
  assert.deepEqual(versions.map(version => version.prices.length), [2, 0, 1], '台版沒有價格就是空陣列，介面寫「目前沒有可靠價格」');
  assert.deepEqual(versions[0].prices.map(price => price.source), ['Cardmarket', '遊々亭'], '同一版本的不同來源各佔一列，不合併');
  assert.deepEqual(versions[0].prices.map(price => price.priceType), ['market', 'buyback']);
  assert.equal(versions[2].prices[0].amount, 5);
  assert.ok(!('cheapest' in versions[0]) && !JSON.stringify(versions).includes('total'), '沒有最便宜或加總欄位');
});

test('version price table: two printings in one region never share live prices; snapshots stay with their own printing', () => {
  const card = { id: 'k1', printings: [printing('k1', 'JP', { localCardNumber: '001' }), printing('k2', 'JP', { localCardNumber: '002', metadata: { variantName: '版本 2' } }), printing('k3', 'US')] };
  const versions = buildVersionPrices(card, [live('JP', { amount: 77 }), live('US', { amount: 5 })], [snapshotCard('k1', [snap('cardmarket', 'holo', 11)]), snapshotCard('k2', [snap('cardmarket', 'normal', 3)]), snapshotCard('k3', [])], { fx: null });
  const byId = Object.fromEntries(versions.map(version => [version.cardId, version]));
  assert.deepEqual(byId.k1.prices.map(price => [price.amount, price.origin]), [[11, 'snapshot']], '同地區兩個 printing：即時行情不掛，只用各自的快照');
  assert.deepEqual(byId.k2.prices.map(price => [price.amount, price.variant]), [[3, 'normal']]);
  assert.equal(byId.k2.variantName, '版本 2');
  assert.deepEqual(byId.k3.prices.map(price => [price.amount, price.origin]), [[5, 'market']], '美版只有一個 printing，即時行情屬於它');
});

test('version price table: a snapshot only fills what the live record does not cover, and a stale one is dropped', () => {
  const card = { id: 'k1', printings: [printing('k1', 'JP'), printing('k2', 'US')] };
  const versions = buildVersionPrices(card, [live('JP', { amount: 10, variant: 'holo' })], [
    snapshotCard('k1', [snap('cardmarket', 'holo', 9.5), snap('cardmarket', 'reverse', 4), snap('tcgplayer', 'holofoil', 8, { stale: true })]),
    snapshotCard('k2', [snap('cardmarket', '', 2, { stale: true })])
  ], { fx: null });
  assert.deepEqual(versions[0].prices.map(price => [price.source, price.variant, price.amount, price.origin]), [['Cardmarket', 'holo', 10, 'market'], ['Cardmarket', 'reverse', 4, 'snapshot']], '同平台同 variant 只留即時的一筆；過期的 TCGplayer 不顯示');
  assert.deepEqual(versions[1].prices, [], '過期快照等於沒有價格');
});

test('version price table: a card with no printing list still gets one row from the card itself', () => {
  const versions = buildVersionPrices({ id: 'solo', region: 'JP', language: 'ja-JP', officialCardNumber: '007' }, [live('JP')], [], { fx: null });
  assert.equal(versions.length, 1);
  assert.equal(versions[0].localCardNumber, '007');
  assert.equal(versions[0].prices.length, 1);
});

// ---------------------------------------------------------------- the server, with a mock database

const cardRow = (id, number, game = 'pokemon') => ({ id, canonicalId: id, game, seriesId: `${game}-s1`, officialCardNumber: number, rarity: 'C', nameZh: `卡${number}`, nameJa: null, nameEn: `Card ${number}`, nameKo: null, aliases: [], metadata: {}, printings: [{ id: `p-${id}`, cardId: id, seriesId: `${game}-s1`, region: 'JP', language: 'ja-JP', localSetCode: 'S1', localCardNumber: number, rarity: 'C', imageUrl: null, imageRehostRequired: false }], images: [] });

async function withServer(handlers, run) {
  const calls = [];
  const mock = createServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://mock'), name = url.pathname.replace('/rest/v1/rpc/', ''), args = body ? JSON.parse(body) : {};
      calls.push({ name, args });
      const handler = handlers[name];
      const answer = handler ? handler(args) : { status: 404, body: { message: 'PGRST202 no such function' } };
      res.writeHead(answer.status ?? 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body ?? answer));
    });
  });
  const mockPort = await listenOnUsablePort(mock);
  let started;
  try {
    started = await spawnTestServer({ env: { SUPABASE_URL: `http://127.0.0.1:${mockPort}`, SUPABASE_SERVICE_KEY: 'fixture-key' } });
    return await run({ get: async path => { const response = await fetch(`${started.baseUrl}${path}`); return { status: response.status, json: await response.json() }; }, calls });
  } finally {
    await started?.stop();
    await closeHttpServer(mock);
  }
}

const pageRpc = cards => () => ({ cards, total: cards.length });
const priceRow = (id, amount, extra = {}) => ({ card_id: id, variant: '', currency: 'EUR', amount, snapshot_date: '2026-10-22', observed_at: '2026-10-22T22:00:00+00:00', ...extra });

test('browse: Pokemon cards carry referencePrice from one price lookup per page; cards without a snapshot carry none', async () => {
  const cards = [cardRow('p1', '001'), cardRow('p2', '002'), cardRow('p3', '003')];
  await withServer({ browse_cards_page: pageRpc(cards), price_reference_best: () => [priceRow('p1', 12.3, { variant: 'holo' }), priceRow('p3', 0)] }, async ({ get, calls }) => {
    const { status, json } = await get('/api/cards?game=pokemon&limit=60');
    assert.equal(status, 200);
    const byId = Object.fromEntries(json.data.map(card => [card.id, card]));
    const { amountTwd, ...p1Price } = byId.p1.referencePrice;
    assert.ok(Number.isInteger(amountTwd) && amountTwd > 0, '附上新台幣換算');
    assert.deepEqual(p1Price, { amount: 12.3, currency: 'EUR', source: 'cardmarket', variant: 'holo', observedAt: '2026-10-22T22:00:00+00:00', snapshotDate: '2026-10-22' });
    assert.ok(!('referencePrice' in byId.p2), '沒有快照就沒有欄位');
    assert.ok(!('referencePrice' in byId.p3), '金額 0 不顯示');
    const lookups = calls.filter(call => call.name === 'price_reference_best');
    assert.equal(lookups.length, 1, '一頁只查一次');
    assert.deepEqual(lookups[0].args.p_ids, ['p1', 'p2', 'p3']);
    await get('/api/cards?game=pokemon&limit=60');
    assert.equal(calls.filter(call => call.name === 'price_reference_best').length, 1, '同一頁再要一次走快取');
  });
});

test('browse: a failing price lookup never fails the page', async () => {
  await withServer({ browse_cards_page: pageRpc([cardRow('p1', '001')]), price_reference_best: () => ({ status: 500, body: { message: 'boom' } }) }, async ({ get }) => {
    const { status, json } = await get('/api/cards?game=pokemon');
    assert.equal(status, 200);
    assert.equal(json.data.length, 1);
    assert.ok(!('referencePrice' in json.data[0]));
  });
});

test('browse: other games never ask for a price and a price sort falls back to number order', async () => {
  await withServer({ browse_cards_page: pageRpc([cardRow('o1', 'OP01-001', 'onepiece')]), price_reference_best: () => [priceRow('o1', 5)] }, async ({ get, calls }) => {
    const { json } = await get('/api/cards?game=onepiece&sort=price-desc');
    assert.equal(json.meta.sort, 'number-asc');
    assert.ok(!('referencePrice' in json.data[0]));
    assert.equal(calls.filter(call => call.name === 'price_reference_best' || call.name === 'browse_cards_priced').length, 0);
  });
});

test('browse: Pokemon price sort runs in the database, keeps the region and rarity filters, and falls back to number order when it fails', async () => {
  const sorted = [cardRow('p9', '009'), cardRow('p2', '002')], numbered = [cardRow('p1', '001'), cardRow('p2', '002')];
  let failPriced = false;
  const handlers = {
    browse_rarity_values: () => ['SAR', 'C'],
    browse_cards_priced: () => failPriced ? { status: 500, body: { message: 'timeout' } } : { cards: sorted, total: 56273, priced: 14917, unmapped: false },
    browse_cards_filtered: () => ({ cards: numbered, total: 2, unmapped: false }),
    browse_cards_facets: () => ({ rarity: { C: 2 }, region: { JP: 2 }, language: { 'ja-JP': 2 }, unmapped: false }),
    price_reference_best: () => [priceRow('p9', 5550), priceRow('p2', 3)]
  };
  await withServer(handlers, async ({ get, calls }) => {
    const desc = await get('/api/cards?game=pokemon&sort=price-desc&region=JP&limit=2&offset=0');
    assert.equal(desc.status, 200);
    assert.deepEqual(desc.json.data.map(card => card.id), ['p9', 'p2'], '資料庫給的順序原樣送出');
    assert.equal(desc.json.meta.sort, 'price-desc');
    assert.equal(desc.json.meta.total, 56273);
    assert.deepEqual(desc.json.data.map(card => card.referencePrice?.amount), [5550, 3]);
    const priced = calls.find(call => call.name === 'browse_cards_priced').args;
    assert.deepEqual([priced.p_game, priced.p_region, priced.p_token, priced.p_desc, priced.p_limit, priced.p_offset], ['pokemon', 'JP', null, true, 2, 0]);
    assert.ok(Array.isArray(priced.p_rmap), '稀有度對照表照 browse_cards_filtered 的方式傳入');
    await get('/api/cards?game=pokemon&sort=price-asc&rarity=SAR&limit=2');
    const asc = calls.filter(call => call.name === 'browse_cards_priced').at(-1).args;
    assert.equal(asc.p_desc, false);
    assert.equal(asc.p_token, 'SAR');
    failPriced = true;
    const fallback = await get('/api/cards?game=pokemon&sort=price-desc&region=JP&limit=2&offset=60');
    assert.equal(fallback.status, 200, '價格排序失敗時退回編號順序，不是 502');
    assert.deepEqual(fallback.json.data.map(card => card.id), ['p1', 'p2']);
    assert.equal(calls.filter(call => call.name === 'browse_cards_filtered').at(-1).args.p_sort, 'number-asc');
  });
});

test('browse: a price sort inside a series sorts the series here, from one price lookup', async () => {
  const cards = [cardRow('a', '001'), cardRow('b', '002'), cardRow('c', '003')];
  const rpc = { printings: cards.flatMap(card => card.printings), cards: cards.map(({ printings, images, ...card }) => card), images: [] };
  await withServer({ browse_series_cards: () => rpc, price_reference_best: () => [priceRow('a', 1), priceRow('c', 40)] }, async ({ get, calls }) => {
    const desc = await get('/api/cards?game=pokemon&series=pokemon-s1&sort=price-desc');
    assert.deepEqual(desc.json.data.map(card => card.id), ['c', 'a', 'b'], '有價格的在前，沒有價格的在最後');
    const asc = await get('/api/cards?game=pokemon&series=pokemon-s1&sort=price-asc');
    assert.deepEqual(asc.json.data.map(card => card.id), ['a', 'c', 'b']);
    assert.equal(calls.filter(call => call.name === 'price_reference_best').length, 1, '整個系列只查一次價格（之後走快取）');
  });
});

test('browse: a Pokemon series page says how many of its cards have a reference price, before any price sort', async () => {
  const cards = [cardRow('a', '001'), cardRow('b', '002')];
  const rpc = { printings: cards.flatMap(card => card.printings), cards: cards.map(({ printings, images, ...card }) => card), images: [] };
  await withServer({ browse_series_cards: () => rpc, price_reference_best: () => [] }, async ({ get }) => {
    assert.equal((await get('/api/cards?game=pokemon&series=pokemon-s1')).json.meta.referencePriced, 0);
  });
  await withServer({ browse_series_cards: () => rpc, price_reference_best: () => [priceRow('b', 3)] }, async ({ get }) => {
    assert.equal((await get('/api/cards?game=pokemon&series=pokemon-s1')).json.meta.referencePriced, 1);
  });
  await withServer({ browse_series_cards: () => rpc, price_reference_best: () => ({ status: 500, body: { message: 'down' } }) }, async ({ get }) => {
    assert.equal((await get('/api/cards?game=pokemon&series=pokemon-s1')).json.meta.referencePriced, null, '查不到價格時是「不知道」，不是 0');
  });
});

// ---------------------------------------------------------------- the pages

const harness = () => {
  const context = vm.createContext({ localPrice: localPriceStub, e: esc, t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k, tipMarkup: () => '', rn: region => ({ JP: '日版', TW: '台版', US: '美版' }[region] || region), ln: language => ({ 'ja-JP': '日文', 'zh-TW': '繁中', 'en-US': '英文' }[language] || language), cardGameId: card => typeof card?.game === 'object' ? card.game.id : card?.game, MARKET_VARIANTS: { holo: '閃卡 Holo', reverse: '逆閃 Reverse' }, marketDate: value => value ? String(value).slice(0, 10).replaceAll('-', '/') : '' });
  vm.runInContext(`${slice(ui, 'const REFERENCE_SOURCE_NAMES=', 'function cardGameLabel')}\nconst setCodeText=value=>String(value||'');const printingLanguage=(p)=>ln(p?.language);\n${slice(ui, 'function fillVersionPrices', '// 收錄版本列')}`, context);
  return context;
};

test('version price slots refresh after the shop main-price list arrives, for either arrival order', async () => {
  const source = ui.slice(ui.indexOf('function fillVersionPrices'), ui.indexOf('// 收錄版本列'));
  const makeCase = (game, regions, shopBefore = false) => {
    let resolveShop;
    const shopPromise = new Promise(resolve => { resolveShop = resolve; });
    const context = vm.createContext({
      t: (key, vars) => vars ? String(key).replace(/\{(\w+)\}/g, (m, name) => vars[name] ?? m) : key,
      e: esc, localPrice: value => `NT$ ${value}`, REFERENCE_SOURCE_NAMES: { cardmarket: 'Cardmarket', tcgplayer: 'TCGplayer' },
      cardGameId: card => card.game, shopMain: shopBefore ? { jp: 6234, tw: 7100 } : {},
      shopEst: id => context.shopMain?.[id] || 0,
      shopText: value => `NT$ ${value}`,
      shopIsMain: (region, gid) => region === 'JP' || region === 'TW' && ['onepiece', 'dragonball-fw'].includes(gid),
      loadShopMain: () => shopBefore ? Promise.resolve() : shopPromise
    });
    vm.runInContext(source, context);
    const slots = regions.map(region => ({ dataset: { vsPrice: region.toLowerCase(), vsRegion: region }, textContent: '', classList: { remove(){}, toggle(){} } }));
    const box = { querySelectorAll: () => slots };
    const card = { game, printings: regions.map(region => ({ cardId: region.toLowerCase(), region, referencePrice: { amountTwd: 9041, source: 'TCGplayer', priceType: 'market' } })) };
    const market = { versions: regions.map(region => ({ cardId: region.toLowerCase(), prices: [] })), meta: { priceTypes: {} } };
    context.fillVersionPrices(box, market, card);
    return { context, slots, box, card, market, finish: () => { context.shopMain = { jp: 6234, tw: 7100 }; resolveShop?.(); } };
  };
  for (const [game, regions, expected] of [
    ['pokemon', ['JP', 'TW', 'US'], { JP: 'NT$ 6234', TW: 'NT$ 9041', US: 'NT$ 9041' }],
    ['onepiece', ['JP', 'TW', 'US', 'ASIA'], { JP: 'NT$ 6234', TW: 'NT$ 7100', US: 'NT$ 9041', ASIA: 'NT$ 9041' }],
    ['dragonball-fw', ['JP', 'TW', 'US', 'ASIA'], { JP: 'NT$ 6234', TW: 'NT$ 7100', US: 'NT$ 9041', ASIA: 'NT$ 9041' }]
  ]) {
    const testCase = makeCase(game, regions);
    assert.equal(testCase.slots[0].textContent, 'NT$ 9041', `${game} starts with reference prices before SNKRDUNK is ready`);
    const update = testCase.context.refreshVersionPricesOnShopReady(testCase.box, testCase.market, testCase.card, () => false);
    testCase.finish();
    await update;
    assert.equal(testCase.context.shopEst('jp'), 6234);
    assert.equal(testCase.context.shopIsMain('JP', game), true);
    for (const slot of testCase.slots) assert.equal(slot.textContent, expected[slot.dataset.vsRegion], `${game} ${slot.dataset.vsRegion}`);
  }
  const shopFirst = makeCase('pokemon', ['JP', 'TW', 'US'], true);
  shopFirst.context.fillVersionPrices(shopFirst.box, shopFirst.market, shopFirst.card);
  await shopFirst.context.refreshVersionPricesOnShopReady(shopFirst.box, shopFirst.market, shopFirst.card, () => false);
  assert.deepEqual(shopFirst.slots.map(slot => slot.textContent), ['NT$ 6234', 'NT$ 9041', 'NT$ 9041']);
});

test('card wall badge: source and price kind are spelled out, the observation date is in the tooltip, and no price shows nothing', () => {
  const context = harness();
  const card = { id: 'p1', game: 'pokemon', referencePrice: { amount: 12.3, currency: 'EUR', source: 'cardmarket', variant: 'holo', observedAt: '2026-10-22T22:00:00Z' } };
  const out = vm.runInContext(`cardReferenceMarkup(${JSON.stringify(card)},'p1')`, context);
  assert.match(out, /<span class="cr-amount">€12\.30<\/span><small class="cr-src" title="歐洲 Cardmarket；€12\.30；更新於 2026\/10\/22；參考價，不是成交價" aria-hidden="true">歐洲 Cardmarket<\/small><small class="cr-var" aria-hidden="true">閃卡<\/small>/, '卡牆：金額＋來源平台名（縮寫 CM 使用者看不懂）＋極短版本，完整來源與觀測日在 title');
  assert.doesNotMatch(out, /cr-label/, '不再有獨立的來源文字行');
  assert.match(out, /aria-label="歐洲 Cardmarket 參考 €12\.30，/);
  assert.match(out, /class="card-reference-tip" aria-hidden="true">歐洲 Cardmarket 平台參考價（閃卡 Holo），更新於 2026\/10\/22；不是成交價或台灣行情<\/small>/, '滑過、聚焦或按住時顯示的提示');
  assert.match(out, /data-card-open="p1"/, '點價格也開啟詳細頁');
  const twd = vm.runInContext(`cardReferenceMarkup(${JSON.stringify({ ...card, referencePrice: { ...card.referencePrice, amountTwd: 452 } })},'p1')`, context);
  assert.match(twd, /<span class="cr-amount">NT\$452<\/span><small class="cr-src"[^>]*>歐洲 Cardmarket<\/small><small class="cr-var"[^>]*>閃卡<\/small><small class="cr-original" aria-hidden="true">€12\.30<\/small>/, '新台幣為主，原幣小字保留給清單模式（格狀用 CSS 隱藏）');
  assert.match(twd, /aria-label="歐洲 Cardmarket 參考 約 NT\$452（€12\.30），/);
  for (const bad of [{ ...card, referencePrice: undefined }, { ...card, game: 'onepiece' }, { ...card, referencePrice: { ...card.referencePrice, amount: 0 } }, { ...card, referencePrice: { ...card.referencePrice, currency: 'USD' } }])
    assert.equal(vm.runInContext(`cardReferenceMarkup(${JSON.stringify(bad)},'p1')`, context), '', JSON.stringify(bad.referencePrice));
  const usd = vm.runInContext(`cardReferenceMarkup(${JSON.stringify({ ...card, referencePrice: { amount: 4.5, amountTwd: 145, currency: 'USD', source: 'tcgplayer', variant: 'holofoil', observedAt: '2026-11-03T00:00:00Z' } })},'p1')`, context);
  assert.match(usd, /<span class="cr-amount">NT\$145<\/span><small class="cr-src" title="美國 TCGplayer；US\$4\.50[^"]*" aria-hidden="true">美國 TCGplayer<\/small><small class="cr-var"[^>]*>[^<]+<\/small><small class="cr-original" aria-hidden="true">US\$4\.50<\/small>/,'Cardmarket 沒有價時改顯示 TCGplayer 美元價');
  assert.match(usd, /TCGplayer 平台參考價（美國市場，近全新品相）/);
  assert.match(ui, /referenceMarkup/, 'cardMarkup 的格狀與清單兩種版面都用它');
  assert.equal([...ui.matchAll(/\$\{referenceMarkup/g)].length, 2);
});

test('sort menu: Pokemon gets a reference-price sort, other games keep the buyback wording and need the buyback list', () => {
  const run = (game, hasPrices) => {
    const options = ['number-asc', 'price-asc', 'price-desc'].map(value => ({ value, hidden: true, disabled: true, textContent: '' })), sort = { options, value: 'price-desc' };
    const filter = { closest: () => ({ hidden: true }) }, note = { hidden: false }, cardFilters = { price: 'all', sort: 'price-desc' };
    const context = vm.createContext({ t: tStub, game, browse: { seriesId: '' }, verifiedPrices: { size: hasPrices ? 3 : 0 }, cardFilters, $: id => ({ priceFilter: filter, cardSort: sort, priceNote: note })[id] });
    vm.runInContext(slice(html, 'const DATED_GAMES', 'function invalidateBrowseRequest'), context);
    vm.runInContext(slice(html, 'function syncPriceControls()', 'function clearProduct'), context);
    vm.runInContext('syncPriceControls()', context);
    return { options, cardFilters, note };
  };
  const pokemon = run('pokemon', false);
  assert.deepEqual(pokemon.options.slice(1).map(option => [option.hidden, option.disabled]), [[false, false], [false, false]]);
  assert.equal(pokemon.options[2].textContent, '參考價從高到低');
  assert.equal(pokemon.cardFilters.sort, 'price-desc', '寶可夢沒有買取價清單也不重設排序');
  assert.equal(pokemon.note.hidden, true);
  const onepiece = run('onepiece', false);
  assert.deepEqual(onepiece.options.slice(1).map(option => option.disabled), [true, true]);
  assert.equal(onepiece.cardFilters.sort, 'number-asc');
  const yugioh = run('yugioh', true);
  assert.equal(yugioh.options[1].disabled, false);
  assert.match(yugioh.options[1].textContent, /^店家收購價從低到高$/);
});

test('client sort: Pokemon cards sort by the server TWD reference price, unpriced/no-fx last, other games by the buyback list', () => {
  const context = vm.createContext({ game: 'pokemon', priceFor: c => c.buyback ? { price: c.buyback } : null });
  vm.runInContext(slice(html, 'const sortPrice=', 'function filteredCards'), context);
  const cards = [{ game: 'pokemon', id: 'a', referencePrice: { amount: 5, amountTwd: 175 } }, { game: 'pokemon', id: 'b' }, { game: 'pokemon', id: 'c', referencePrice: { amount: 50, amountTwd: 1750 } }, { game: 'pokemon', id: 'd', referencePrice: { amount: 99 } }];
  const price = card => vm.runInContext(`sortPrice(${JSON.stringify(card)})`, context), sorted = direction => [...cards].sort((a, b) => direction === 'asc' ? (price(a) ?? Infinity) - (price(b) ?? Infinity) : (price(b) ?? -Infinity) - (price(a) ?? -Infinity)).map(card => card.id);
  assert.deepEqual(sorted('desc'), ['c', 'a', 'b', 'd']);
  assert.deepEqual(sorted('asc'), ['a', 'c', 'b', 'd']);
  assert.equal(price({ game: 'pokemon', referencePrice: { amount: 99 } }), undefined, '缺 amountTwd 不混原幣');
  assert.equal(price({ game: 'onepiece', buyback: 700 }), 700);
  assert.ok(html.includes("sort==='price-asc'?(sortPrice(a)??Infinity)-(sortPrice(b)??Infinity):sort==='price-desc'?(sortPrice(b)??-Infinity)-(sortPrice(a)??-Infinity)"), 'filteredCards uses sortPrice');
});

test('version table markup: columns, a plain "no reliable price" row, scrolls inside its own box', () => {
  const context = harness();
  const market = { meta: { priceTypes: { market: '平台參考價', buyback: '店家買取／回收' } }, versions: [
    { cardId: 'k-jp', region: 'JP', language: 'ja-JP', localSetCode: 'S1', localCardNumber: '001', prices: [{ source: 'Cardmarket', priceType: 'market', variant: 'holo', currency: 'EUR', amount: 10, amountTwd: 360, observedAt: '2026-10-22T00:00:00.000Z', origin: 'snapshot' }, { source: '遊々亭', priceType: 'buyback', variant: '', currency: 'JPY', amount: 800, amountTwd: null, observedAt: '2026-10-21T00:00:00.000Z', origin: 'market' }] },
    { cardId: 'k-tw', region: 'TW', language: 'zh-TW', localSetCode: 'S1', localCardNumber: '001', prices: [] }
  ] };
  context.market = market;
  const out = vm.runInContext(`versionPriceTable(market,'pokemon','k-jp')`, context);
  // 體檢 DES-02：6 欄併成 3 欄，窄側板不必左右捲動；原幣與日期縮成新台幣下方小字
  assert.equal((out.match(/<th scope="col"/g) || []).length, 3);
  assert.match(out, /<th scope="col">來源・價格種類<\/th>/);
  assert.match(out, /<td>Cardmarket<small>平台參考價 · 閃卡 Holo · 每日快照<\/small><\/td><td class="vp-price"><b>NT\$ 360<\/b><small>EUR 10\.00・/);
  assert.match(out, /<b>—<\/b><small>JPY 800・/, '沒有台幣換算就寫破折號，不補數字');
  assert.match(out, /目前顯示/);
  assert.match(out, /<td colspan="2" class="vp-none">沒有各平台價格<\/td>/);
  assert.doesNotMatch(ui, /min-width:560px/, '表格不再強制 560px 寬');
  assert.match(out, /class="version-prices" role="region"[^>]*tabindex="0"/);
  assert.doesNotMatch(out, /最便宜|最低|合計|總計/, '只並列，不比較也不加總');
  assert.equal(vm.runInContext(`versionPriceTable({versions:[${JSON.stringify(market.versions[0])}]},'pokemon','k-jp')`, context), '', '只有一個版本不畫表');
  assert.equal(vm.runInContext(`versionPriceTable({},'pokemon','x')`, context), '');
  assert.match(ui, /\.version-prices\{max-width:100%;overflow-x:auto/);
  assert.match(ui, /\$\{versionPriceTable\(m,/);
  assert.match(server, /versions:buildVersionPrices\(card,records,await snapshotsPending,\{fx,sharedIds:sharedPriceCardIds\}\)/);
});

test('sort menu: a Pokemon list with no reference prices says the price sort changes nothing', () => {
  const run = (sort, rows, game = 'pokemon') => {
    const note = { hidden: true, textContent: '' };
    const context = vm.createContext({ t: tStub, game, browse: {}, cardFilters: { sort }, currentCardRows: rows, $: id => (id === 'priceNote' ? note : null) });
    vm.runInContext(slice(html, 'const noReferenceSeries', 'window.priceScopeNote'), context);
    return { suffix: vm.runInContext('referenceSortHint()', context), note };
  };
  const empty = run('price-desc', [{ id: 'a' }, { id: 'b' }]);
  assert.match(empty.suffix, /都沒有參考價/);
  assert.equal(empty.note.hidden, false);
  assert.equal(run('price-desc', [{ id: 'a', referencePrice: { amount: 1 } }]).note.hidden, true);
  assert.equal(run('number-asc', [{ id: 'a' }]).suffix, '');
  assert.equal(run('price-desc', []).suffix, '', '還沒載入時不提示');
  const other = run('price-desc', [{ id: 'a' }], 'onepiece');
  assert.equal(other.suffix, '');
  assert.equal(other.note.hidden, true, '其他遊戲的說明字由 syncPriceControls 決定');
});

test('sort menu: a Pokemon series with no reference prices falls back to number order and disables the price options', () => {
  const note = { hidden: true, textContent: '' }, options = ['number-asc', 'price-asc', 'price-desc'].map(value => ({ value, disabled: false, textContent: '' }));
  const sort = { value: 'price-desc', options }, cardFilters = { sort: 'price-desc' };
  const context = vm.createContext({ t: tStub, game: 'pokemon', browse: { seriesId: 's1' }, cardFilters, currentCardRows: [{ id: 'a' }], $: id => ({ priceNote: note, cardSort: sort })[id] || null });
  vm.runInContext(slice(html, 'const DATED_GAMES', 'function invalidateBrowseRequest'), context);
  vm.runInContext(slice(html, 'const noReferenceSeries', 'window.priceScopeNote'), context);
  assert.equal(vm.runInContext('referenceSortHint()', context), '');
  assert.equal(cardFilters.sort, 'number-asc');
  assert.equal(sort.value, 'number-asc');
  assert.equal(options[2].disabled, true);
  assert.match(options[2].textContent, /此系列沒有參考價/);
  assert.match(note.textContent, /沒有參考價，不能依價格排序/);
  vm.runInContext("referenceSortHint()", context);
  assert.equal(note.hidden, false, "再畫一次說明仍在");
  vm.runInContext("browse.seriesId='s2';referenceSortHint()", context);
  assert.equal(options[2].disabled, false, '換到別的系列就恢復');
});

test('exchange rates: a jump over 5% from the last stored rate is treated as a bad feed', () => {
  const before = { JPY: 0.2065, USD: 32.589, EUR: 36.499 };
  assert.equal(fxJump(before, { ...before, USD: 33.5 }), null, '2.8% 是正常波動');
  assert.equal(fxJump(before, { ...before, EUR: 3.6499 }), 'EUR', '少一位數就擋下');
  assert.equal(fxJump(before, { ...before, JPY: 0.2 / 1.1 }), 'JPY');
  assert.equal(fxJump(null, before), null, '沒有上一筆就不比');
});

test('card zoom: double tap/click toggles 1x and 2.5x through the shared setZoom', () => {
  assert.match(ui, /const tapToggle=event=>/);
  assert.match(ui, /event\.timeStamp-last\.t<300/);
  assert.match(ui, /setZoom\(state\.scale>1\.01\?'fit':2\.5,event\)/, '走既有 setZoom，回 1x 用 fit');
  assert.match(ui, /addEventListener\('pointerup',event=>\{tapToggle\(event\);endPointer\(event\)\}\)/);
});

// ---------------------------------------------------------------- 近 7 天漲跌（migration 20261105120000）

test('migration 20261105120000: one new function, latest row at least p_days old, 60 day floor, service role only', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261105120000_price_reference_prior.sql', import.meta.url), 'utf8');
  assert.deepEqual([...sql.matchAll(/create or replace function public\.(\w+)\(([^)]*)\)/g)].map(match => [match[1], match[2]]), [['price_reference_prior', 'p_ids text[], p_days integer default 7']]);
  assert.doesNotMatch(sql, /create (unique )?index|create table|alter table|drop |insert |update |delete /i);
  assert.match(sql, /language sql\s+stable\s+set search_path to ''/);
  assert.match(sql, /distinct on \(s\.card_id, s\.provider, s\.variant\)/);
  assert.match(sql, /order by s\.card_id, s\.provider, s\.variant, s\.snapshot_date desc/, '每個 variant 取最新一列');
  assert.match(sql, /s\.snapshot_date <= current_date - least\(greatest\(coalesce\(p_days, 7\), 1\), 30\)/);
  assert.match(sql, /s\.snapshot_date >= current_date - 60/);
  assert.match(sql, /s\.provider = 'cardmarket' or \(s\.provider = 'tcgplayer' and s\.variant like 'tcgapi-%'\)/, 'provider 篩選與 price_reference_best 相同');
  assert.match(sql, /revoke all on function public\.price_reference_prior\(text\[\], integer\) from public, anon, authenticated;\s*grant execute on function public\.price_reference_prior\(text\[\], integer\) to service_role;/);
});

test('referenceChange: percent rounded to 0.1, under 0.5% is flat, no usable prior means no fields', () => {
  const price = { amount: 10, currency: 'EUR' }, prior = (amount, extra = {}) => ({ amount, currency: 'EUR', snapshot_date: '2026-10-29', ...extra });
  assert.deepEqual(referenceChange(price, prior(8)), { changePct: 25, changeFrom: '2026-10-29', changeBase: 8 });
  assert.deepEqual(referenceChange(price, prior(10.5)), { changePct: -4.8, changeFrom: '2026-10-29', changeBase: 10.5 });
  assert.deepEqual(referenceChange(price, prior(9.97)), { changePct: 0, changeFrom: '2026-10-29', changeBase: 9.97 }, '+0.3% 當持平');
  assert.deepEqual(referenceChange(price, prior(10.04)), { changePct: 0, changeFrom: '2026-10-29', changeBase: 10.04 }, '-0.4% 當持平');
  assert.equal(referenceChange(price, prior(9.9)).changePct, 1, '+1.01% 不是持平');
  for (const bad of [undefined, prior(0), prior(null), prior(8, { currency: 'USD' }), prior(8, { snapshot_date: null })]) assert.deepEqual(referenceChange(price, bad), {}, JSON.stringify(bad));
});

test('browse: prior prices are matched by provider and the original variant, tcgcsv- prefix included; no match means no change fields', async () => {
  const cards = [cardRow('p1', '001'), cardRow('p2', '002'), cardRow('p3', '003'), cardRow('p4', '004'), cardRow('p5', '005')];
  const best = [priceRow('p1', 10, { variant: 'holo' }), priceRow('p2', 4.5, { variant: 'tcgcsv-holofoil', currency: 'USD' }), priceRow('p3', 10, { variant: 'normal' }), priceRow('p4', 10, { variant: 'holo' }), priceRow('p5', 7, { variant: 'normal' })];
  const prior = (id, provider, variant, amount, extra = {}) => ({ card_id: id, provider, variant, currency: provider === 'tcgplayer' ? 'USD' : 'EUR', amount, snapshot_date: '2026-10-27', ...extra });
  const rows = [prior('p1', 'cardmarket', 'holo', 8), prior('p2', 'tcgplayer', 'tcgcsv-holofoil', 5), prior('p3', 'cardmarket', 'normal', 9.98), prior('p4', 'cardmarket', 'reverse', 1), prior('p5', 'tcgplayer', 'tcgcsv-normal', 1)];
  await withServer({ browse_cards_page: pageRpc(cards), price_reference_best: () => best, price_reference_prior: () => rows }, async ({ get, calls }) => {
    const { json } = await get('/api/cards?game=pokemon&limit=60'), byId = Object.fromEntries(json.data.map(card => [card.id, card.referencePrice]));
    assert.deepEqual([byId.p1.changePct, byId.p1.changeFrom], [25, '2026-10-27']);
    assert.deepEqual([byId.p2.changePct, byId.p2.changeFrom, byId.p2.source, byId.p2.variant], [-10, '2026-10-27', 'tcgplayer', 'holofoil'], 'tcgcsv- 前綴只在輸出去掉，配對用原始 variant');
    assert.equal(byId.p3.changePct, 0, '持平');
    assert.ok(!('changePct' in byId.p4), 'variant 對不上就不算');
    assert.ok(!('changePct' in byId.p5), 'provider 對不上就不算');
    const lookups = calls.filter(call => call.name === 'price_reference_prior');
    assert.equal(lookups.length, 1);
    assert.equal(lookups[0].args.p_days, 7);
    assert.deepEqual(lookups[0].args.p_ids, ['p1', 'p2', 'p3', 'p4', 'p5']);
  });
});

test('browse: a failing prior lookup still returns the prices, just without a change', async () => {
  await withServer({ browse_cards_page: pageRpc([cardRow('p1', '001')]), price_reference_best: () => [priceRow('p1', 12.3, { variant: 'holo' })], price_reference_prior: () => ({ status: 500, body: { message: 'boom' } }) }, async ({ get }) => {
    const { status, json } = await get('/api/cards?game=pokemon');
    assert.equal(status, 200);
    assert.equal(json.data[0].referencePrice.amount, 12.3);
    assert.ok(!('changePct' in json.data[0].referencePrice));
  });
});

test('detail: /api/cards/:id carries the same referencePrice (with change) for a Pokemon card, and survives a failing lookup', async () => {
  const detail = () => ({ cards: [cardRow('p1', '001')], series: [], games: [{ id: 'pokemon', nameZh: '寶可夢' }] });
  const handlers = prior => ({ get_card_detail: detail, price_reference_best: () => [priceRow('p1', 10, { variant: 'holo' })], price_reference_prior: prior });
  await withServer(handlers(() => [{ card_id: 'p1', provider: 'cardmarket', variant: 'holo', currency: 'EUR', amount: 8, snapshot_date: '2026-10-29' }]), async ({ get }) => {
    const { status, json } = await get('/api/cards/p1');
    assert.equal(status, 200);
    assert.equal(json.data.referencePrice.amount, 10);
    assert.deepEqual([json.data.referencePrice.changePct, json.data.referencePrice.changeFrom], [25, '2026-10-29']);
  });
  await withServer({ ...handlers(() => ({ status: 500, body: { message: 'boom' } })), price_reference_best: () => ({ status: 500, body: { message: 'boom' } }) }, async ({ get }) => {
    const { status, json } = await get('/api/cards/p1');
    assert.equal(status, 200, '價格查詢失敗不影響詳細頁');
    assert.ok(!('referencePrice' in json.data));
  });
});

test('detail: other games never ask for a reference price', async () => {
  await withServer({ get_card_detail: () => ({ cards: [cardRow('o1', 'OP01-001', 'onepiece')], series: [], games: [{ id: 'onepiece', nameZh: '航海王' }] }), price_reference_best: () => [priceRow('o1', 5)] }, async ({ get, calls }) => {
    const { status, json } = await get('/api/cards/o1');
    assert.equal(status, 200);
    assert.ok(!('referencePrice' in json.data));
    assert.equal(calls.filter(call => call.name.startsWith('price_reference')).length, 0);
  });
});

test('card wall badge: 7-day change is red up / green down, flat shows nothing but is still announced', () => {
  const context = harness(), base = { id: 'p1', game: 'pokemon', referencePrice: { amount: 12.3, amountTwd: 452, currency: 'EUR', source: 'cardmarket', variant: 'holo', observedAt: '2026-10-22T22:00:00Z' } };
  const run = change => vm.runInContext(`cardReferenceMarkup(${JSON.stringify({ ...base, referencePrice: { ...base.referencePrice, ...change } })},'p1')`, context);
  const up = run({ changePct: 2.5, changeFrom: '2026-10-29' });
  assert.match(up, /<span class="cr-amount">NT\$452<\/span><small class="cr-chg cr-up" aria-hidden="true">▲2\.5%<\/small><small class="cr-src"/, '漲跌緊接在價格後');
  assert.match(up, /aria-label="歐洲 Cardmarket 參考 約 NT\$452（€12\.30），近 7 天上漲 2\.5%（比 10-29），/);
  const down = run({ changePct: -12, changeFrom: '2026-10-29' });
  assert.match(down, /class="cr-chg cr-down" aria-hidden="true">▼12%<\/small>/);
  assert.match(down, /近 7 天下跌 12%（比 10-29）/);
  const flat = run({ changePct: 0, changeFrom: '2026-10-29' });
  assert.doesNotMatch(flat, /cr-chg/);
  assert.match(flat, /近 7 天持平（比 10-29）/);
  const none = run({});
  assert.doesNotMatch(none, /cr-chg|近 7 天/, '沒有比較價就維持原樣');
  assert.match(ui, /\.cr-up\{color:#C4000F\}\.cr-down\{color:#1F6F43\}/, '台灣慣例紅漲綠跌');
});

test('detail price row: big NT$ amount, change, source and date, disclaimer, opens the price tab; nothing without a usable price', () => {
  const context = harness(), base = { id: 'p1', game: { id: 'pokemon' }, referencePrice: { amount: 94, amountTwd: 11730, currency: 'EUR', source: 'cardmarket', variant: 'holo', observedAt: '2026-11-05T00:00:00Z', snapshotDate: '2026-11-05', changePct: 3.2, changeFrom: '2026-10-29' } };
  const run = card => vm.runInContext(`detailPriceMarkup(${JSON.stringify(card)})`, context);
  const out = run(base);
  assert.match(out, /^<button type="button" class="detail-price" data-detail-price title="平台參考價，不是成交價或台灣行情；點一下看價格走勢"/);
  assert.match(out, /<b class="dp-amount">NT\$ 11,730<\/b><span class="dp-chg cr-up">▲3\.2% 近 7 天（比 10-29）<\/span><small class="dp-note">Cardmarket 參考 · 11-05 · 非成交價<\/small>/, '漲跌只有一個基準與一種寫法：「近 7 天」加上比較日，和卡牆、aria-label 同一個來源');
  assert.match(out, /aria-label="NT\$ 11,730，近 7 天上漲 3\.2%（比 10-29），Cardmarket 參考 11-05；平台參考價，不是成交價或台灣行情；跳到價格區塊"/);
  assert.match(run({ ...base, referencePrice: { ...base.referencePrice, changePct: -1.5 } }), /class="dp-chg cr-down">▼1\.5% 近 7 天（比 10-29）</);
  assert.match(run({ ...base, referencePrice: { ...base.referencePrice, changePct: 0 } }), /class="dp-chg cr-flat">近 7 天持平（比 10-29）</);
  assert.doesNotMatch(run({ ...base, referencePrice: { ...base.referencePrice, changePct: undefined } }), /dp-chg/);
  assert.match(run({ ...base, referencePrice: { ...base.referencePrice, amountTwd: undefined } }), /<b class="dp-amount">€94\.00<\/b>/, '沒有匯率時顯示原幣');
  for (const bad of [{ ...base, referencePrice: undefined }, { ...base, game: { id: 'onepiece' } }, { ...base, referencePrice: { ...base.referencePrice, amount: 0 } }]) assert.equal(run(bad), '', JSON.stringify(bad.referencePrice));
  // 比快照新的同來源、同版本即時價：改用它，漲跌以 changeBase 重算；較舊或版本不同就不採用
  const live = (records, ref = { ...base.referencePrice, changeBase: 90 }) => vm.runInContext(`detailPriceMarkup(${JSON.stringify({ ...base, referencePrice: ref })},${JSON.stringify(records)})`, context);
  const rec = over => ({ priceType: 'market', market: 'Cardmarket', variant: 'holo', currency: 'EUR', amount: 99, priceTwd: 12000, observedAt: '2026-11-06T02:00:00Z', ...over });
  assert.match(live([rec()]), /NT\$ 12,000<\/b><span class="dp-chg cr-up">▲10% 近 7 天（比 10-29）<\/span><small class="dp-note">Cardmarket 參考 · 11-06/);
  assert.match(live([rec({ observedAt: '2026-11-04T00:00:00Z' })]), /NT\$ 11,730/);
  assert.match(live([rec({ variant: 'normal' })]), /NT\$ 11,730/);
  assert.doesNotMatch(live([rec()], { ...base.referencePrice, changeBase: undefined }), /dp-chg/, '沒有比較基準就不顯示漲跌');
  assert.match(ui, /<div class="detail-headline-price" data-price-headline aria-busy="true">\$\{detailHeadlineMarkup\(\{loading:true\}\)\}<\/div>/, '頭條價格先畫佔位，行情回來後填上單一大參考價');
  assert.match(ui, /function detailHeadlineMarkup\(/);
  assert.match(ui, /if\(!primary&&retry\)return `<button type="button" class="detail-price detail-price-retry" data-detail-price-retry>/, '參考價逾時留重試鈕');
  assert.match(ui, /if\(!ref\)return card\?\.referencePriceFailed&&cardGameId\(card\)==='pokemon'\?`<button type="button" class="detail-price detail-price-retry" data-detail-price-retry>/, 'detailPriceMarkup 保留重試鈕');
});

test('version table excludes shared Cardmarket products without cross-version median filtering', () => {
  const context = harness();
  const market = { meta: { sharedPriceCardIds: ['shared-jp'] }, versions: [
    { cardId: 'shared-jp', region: 'JP', prices: [{ source: 'Cardmarket', priceType: 'market', amount: 5550, currency: 'EUR', amountTwd: 194250 }] },
    { cardId: 'us', region: 'US', prices: [{ source: 'Cardmarket', priceType: 'market', amount: 25.64, currency: 'EUR', amountTwd: 918 }] }
  ] };
  const html = vm.runInContext(`versionPriceTable(${JSON.stringify(market)},'pokemon','shared-jp')`, context);
  assert.doesNotMatch(html, /194,250/);
  assert.match(html, /NT\$ 918/);
});

test('syncWallCardPrice updates currentCardRows and matching #cards tile when live reference price arrives', () => {
  const refSection = slice(ui, 'const REFERENCE_SOURCE_NAMES=', 'function cardGameLabel(');
  const priceNode = { innerHTML: '', textContent: 'NT$ 1,000', replacedWith: null, replaceWith(next) { this.replacedWith = next; }, querySelector(sel) { return sel === '.cr-amount' ? this : null; } };
  const openHit = { dataset: { cardOpen: 'sv2-025' }, closest: () => tileNode };
  const tileNode = {
    querySelector(sel) { return sel === '.card-reference' ? priceNode : null; }
  };
  const renderedCards = new Map();
  const row = {
    id: 'sv2-025', game: 'pokemon',
    referencePrice: { source: 'cardmarket', currency: 'EUR', variant: 'normal', amount: 25, amountTwd: 900, observedAt: '2026-10-19T12:00:00Z', snapshotDate: '2026-10-19' }
  };
  const currentCardRows = [row];
  const sandbox = vm.createContext({
    t: tStub,
    localPrice: localPriceStub,
    e: esc,
    cardGameId: c => c?.game || '',
    cardOpenId: c => c?.id || '',
    rn: r => r,
    marketDate: d => String(d || '').slice(0, 10),
    MARKET_VARIANTS: { normal: '一般' },
    plausibleTwdFilter: () => () => true,
    detailTile: id => String(id) === 'sv2-025' ? tileNode : null,
    currentCardRows,
    renderedCards,
    document: {
      querySelectorAll: sel => sel === '#cards .card-open-hit' ? [openHit] : [],
      createElement: () => {
        const box = { _html: '', firstElementChild: null };
        Object.defineProperty(box, 'innerHTML', {
          set(v) { box._html = v; box.firstElementChild = { outerHTML: v }; },
          get() { return box._html; }
        });
        return box;
      }
    },
    window: {}
  });
  vm.runInContext(refSection, sandbox);

  // 1) 同來源有較新即時價與台幣換算：同時更新 currentCardRows 與卡牆 DOM 節點
  const changed = sandbox.syncWallCardPrice(
    'sv2-025',
    row,
    { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', currency: 'EUR', cardId: 'sv2-025', amount: 28, priceTwd: 1020, observedAt: '2026-10-20T14:00:00Z' }] },
    { provider: 'cardmarket', variant: 'normal', twdNum: 1025, cardId: 'sv2-025' }
  );
  assert.equal(changed, 1);
  assert.equal(row.referencePrice.amount, 28);
  assert.equal(row.referencePrice.amountTwd, 1025);
  assert.equal(row.referencePrice.observedAt, '2026-10-20T14:00:00Z');
  assert.equal(row.referencePrice.snapshotDate, '2026-10-20');
  assert.match(priceNode.replacedWith.outerHTML, /NT\$1,025/);

  // 2) 不在卡牆上的卡片不應拋錯也不回傳更新數
  assert.equal(sandbox.syncWallCardPrice('other-id', { id: 'other-id', game: 'pokemon' }, { records: [] }, null), 0);
  assert.match(ui, /syncWallCardPrice\(id,c,m,p\);/);
});
