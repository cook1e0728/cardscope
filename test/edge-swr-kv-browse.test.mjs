import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';

const HOUR = 3600 * 1000;
const card = id => ({ id, game: 'pokemon', officialCardNumber: '001', nameJa: id, printings: [], images: [] });

function setup() {
  let clock = Date.UTC(2026, 11, 24);
  let version = 'a';
  let price = 10;
  let down = false, downName = null;
  const calls = {};
  const kv = new Map();
  const kvWrites = [], rejected = [], lastPut = new Map(); // 正式的 KV：同一個 key 每秒只收一次寫入，超過回 429
  const env = {
    SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'k',
    SNAPSHOT_KV: { async get(key) { return kv.get(key) ?? null; }, async put(key, value) { if (clock - lastPut.get(key) < 1000) { rejected.push(key); throw new Error('KV PUT failed: 429 Too Many Requests'); } lastPut.set(key, clock); kvWrites.push(key); kv.set(key, value); } }
  };
  const json = value => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetchFn = async url => {
    const name = /\/rpc\/([a-z_]+)/.exec(String(url))?.[1] || (/exchange_rates/.test(String(url)) ? 'fx' : 'other');
    calls[name] = (calls[name] || 0) + 1;
    if (down || name === downName) return new Response('{"message":"down"}', { status: 500 });
    if (['browse_cards_page', 'browse_cards_filtered', 'browse_cards_priced'].includes(name)) return json({ total: 1, unmapped: false, cards: [card(`pokemon-${version}`)] });
    if (name === 'browse_rarity_values') return json(['SAR']);
    if (name === 'browse_cards_facets') return json({ rarity: { SAR: 1 }, region: { JP: 1 }, language: {}, unmapped: false });
    if (name === 'price_reference_best') return json([{ card_id: `pokemon-${version}`, provider: 'cardmarket', variant: 'normal', currency: 'EUR', amount: price, snapshot_date: '2026-12-24', observed_at: '2026-12-24T00:00:00Z' }]);
    if (name === 'card_hot_top_ids') return json([{ card_id: `pokemon-${version}` }]);
    if (/\/tcg_cards\?/.test(String(url))) return json([{ id: `pokemon-${version}`, name_ja: version, game_id: 'pokemon' }]);
    return json([]);
  };
  const newEdge = () => { const store = new Map(); return { store, async match(req) { return store.get(req.url)?.clone(); }, async put(req, res) { store.set(req.url, res.clone()); } }; };
  // 每次都是新的 isolate（沒有記憶體快取），等背景工作做完才回來。
  const ask = async (path, edgeCache = null) => {
    const pending = [];
    const api = createReadApi({ env, fetchFn, now: () => clock, edgeCache });
    const url = new URL(`https://cardseektcg.com${path}`);
    const res = await api.handle(url.pathname === '/api/cards' ? 'cards' : 'hot-cards', new Request(url), url, { waitUntil: p => pending.push(p) }, env);
    const body = await res.json();
    for (let i = 0; i < pending.length; i++) await pending[i];
    return { res, body, id: body.data?.[0]?.id ?? body.data?.[0]?.cardId, amount: body.data?.[0]?.referencePrice?.amount };
  };
  return { ask, newEdge, kv, kvWrites, rejected, calls, set(v, p = price) { version = v; price = p; }, down(v = true) { down = v; }, downOnly(name) { downName = name; }, advance(ms) { clock += ms; } };
}

const WALL = '/api/cards?game=pokemon&region=JP&rarity=all&sort=number-asc&limit=48&offset=0';
const PRICE_WALL = WALL.replace('number-asc', 'price-desc');
const LATER = '/api/cards?game=pokemon&region=JP&rarity=all&sort=number-asc&limit=48&offset=48';

test('邊緣快取過期：先回舊的並在背景更新，下一次就是新的；內部標頭不外流', async () => {
  const s = setup(), edge = s.newEdge();
  assert.equal((await s.ask(LATER, edge)).id, 'pokemon-a');
  const stored = [...edge.store.values()][0];
  assert.equal(stored.headers.get('cache-control'), 'public, max-age=5400', '實體保存＝新鮮 30 分＋最多再舊 60 分');
  s.set('b');
  s.advance(29 * 60 * 1000);
  assert.equal((await s.ask(LATER, edge)).id, 'pokemon-a');
  assert.equal(s.calls.browse_cards_page, 1, '新鮮期內不查資料庫');
  s.advance(2 * 60 * 1000);
  const stale = await s.ask(LATER, edge);
  assert.equal(stale.id, 'pokemon-a', '過期的第一個人不用等');
  assert.equal(stale.res.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
  for (const name of ['x-edge-stale', 'x-edge-fresh-until']) assert.equal(stale.res.headers.get(name), null);
  assert.equal((await s.ask(LATER, edge)).id, 'pokemon-b');
});

test('邊緣快取背景更新失敗時保留舊的，不會存進錯誤', async () => {
  const s = setup(), edge = s.newEdge();
  await s.ask(LATER, edge);
  s.advance(40 * 60 * 1000);
  s.down();
  assert.equal((await s.ask(LATER, edge)).id, 'pokemon-a');
  assert.equal((await s.ask(LATER, edge)).id, 'pokemon-a');
});

test('卡牆第一頁先讀 KV，價格仍然每次即時查', async () => {
  const s = setup();
  assert.equal((await s.ask(WALL)).amount, 10);
  s.set('a', 25);
  const second = await s.ask(WALL);
  assert.equal(second.amount, 25, '價格不能跟著 KV 變舊');
  assert.equal(s.calls.browse_cards_page, 1);
  assert.ok(![...s.kv.values()].some(value => /referencePrice|amount/.test(value)), 'KV 裡不存價格');
});

test('卡牆 KV：滿 12 小時回舊的並背景更新，超過 24 小時不用舊的', async () => {
  const s = setup();
  await s.ask(WALL);
  s.set('b');
  s.advance(13 * HOUR);
  assert.equal((await s.ask(WALL)).id, 'pokemon-a');
  assert.equal((await s.ask(WALL)).id, 'pokemon-b');
  s.set('c');
  s.advance(25 * HOUR);
  assert.equal((await s.ask(WALL)).id, 'pokemon-c');
});

test('卡牆 KV：背景更新一直失敗，也不會把舊資料用超過 24 小時', async () => {
  const s = setup();
  await s.ask(WALL);
  s.down();
  let last = null;
  for (let i = 0; i < 8; i++) { s.advance(3.2 * HOUR); last = await s.ask(WALL); }
  assert.notEqual(last.id, 'pokemon-a');
});

test('KV 只收固定的幾種頁：往下捲、篩稀有度、其他張數都不寫', async () => {
  const s = setup();
  for (const path of [LATER, WALL.replace('limit=48', 'limit=47'), WALL.replace('number-asc', 'name-asc')]) await s.ask(path);
  assert.deepEqual(s.kvWrites.filter(key => /browse_cards_(page|filtered)/.test(key)), []);
  await s.ask(WALL.replace('number-asc', 'rarity-desc'));
  assert.equal(s.kvWrites.filter(key => /browse_cards_filtered/.test(key)).length, 1);
});

test('最熱卡先回 KV；滿 6 小時回舊的並背景更新，更新後時間才變新', async () => {
  const s = setup();
  assert.equal((await s.ask('/api/hot-cards')).id, 'pokemon-a');
  s.set('b');
  s.advance(5 * HOUR);
  assert.equal((await s.ask('/api/hot-cards')).id, 'pokemon-a');
  assert.equal(s.calls.card_hot_top_ids, 1);
  s.advance(2 * HOUR);
  assert.equal((await s.ask('/api/hot-cards')).id, 'pokemon-a');
  assert.equal((await s.ask('/api/hot-cards')).id, 'pokemon-b');
});

test('KV 占位和存回不寫同一個 key，更新不會被每秒一次的限制擋掉；15 分鐘內不重複占位', async () => {
  const s = setup();
  for (const path of [WALL, PRICE_WALL, '/api/hot-cards']) {
    s.set('a');
    await s.ask(path);
    s.set('b');
    s.advance(path === PRICE_WALL ? 4 * HOUR : 13 * HOUR);
    assert.equal((await s.ask(path)).id, 'pokemon-a', path);
    assert.equal((await s.ask(path)).id, 'pokemon-b', path);
  }
  assert.deepEqual(s.rejected, []);

  s.advance(13 * HOUR);
  s.down();
  const before = s.kvWrites.length;
  await s.ask('/api/hot-cards');
  s.advance(10 * 60 * 1000);
  await s.ask('/api/hot-cards');
  assert.equal(s.kvWrites.length, before + 1, '失敗後 15 分鐘內只占位一次');
});

test('價格排序失敗時改用卡號順序，但不會蓋掉邊緣快取裡好的那份', async () => {
  const s = setup(), edge = s.newEdge();
  const path = PRICE_WALL.replace('offset=0', 'offset=48');
  await s.ask(path, edge);
  s.advance(40 * 60 * 1000);
  s.set('b');
  s.downOnly('browse_cards_priced');
  assert.equal((await s.ask(path, edge)).id, 'pokemon-a', '先回舊的，背景更新會失敗');
  assert.ok(s.calls.browse_cards_filtered > 0, '背景真的退回卡號順序');
  assert.equal((await s.ask(path, edge)).id, 'pokemon-a', '好的那份還在');
  assert.equal((await s.ask(path, s.newEdge())).id, 'pokemon-b', '沒有快取的人仍看得到卡');
});
