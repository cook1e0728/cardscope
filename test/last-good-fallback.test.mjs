import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';

const row = { direction: 'up', card_id: 'pokemon-a', currency: 'EUR', from_date: '2026-11-10', from_amount: '10', to_date: '2026-11-24', to_amount: '15', change_percent: '50', name_ja: 'ピカチュウ', card_number: '001' };

function setup() {
  let clock = Date.UTC(2026, 10, 27);
  let dbUp = true;
  let dbCalls = 0;
  const store = new Map();
  let writes = 0;
  const lastPut = new Map(); // 正式的 KV：同一個 key 每秒只收一次寫入
  const env = {
    SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'k',
    SNAPSHOT_KV: {
      async get(key) { return store.get(key) ?? null; },
      async put(key, value) { if (clock - lastPut.get(key) < 1000) throw new Error('KV PUT failed: 429 Too Many Requests'); lastPut.set(key, clock); writes++; store.set(key, value); }
    }
  };
  const fetchFn = async url => {
    if (String(url).includes('/rpc/price_movers')) {
      dbCalls++;
      if (!dbUp) return new Response('{"message":"canceling statement due to statement timeout"}', { status: 500 });
      return new Response(JSON.stringify([row]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('nope', { status: 503 });
  };
  const api = createReadApi({ env, fetchFn, now: () => clock, edgeCache: null });
  const get = () => api.handle('price-movers', new Request('https://cardseektcg.com/api/price-movers'), new URL('https://cardseektcg.com/api/price-movers'), null, env);
  return {
    get, store,
    get writes() { return writes; }, get dbCalls() { return dbCalls; },
    down() { dbUp = false; }, advance(ms) { clock += ms; },
    fresh(edgeCache = null) { return createReadApi({ env, fetchFn, now: () => clock, edgeCache }); },
    env
  };
}

test('成功的漲跌榜存進 KV；資料庫失敗時回傳上一份，不回 502', async () => {
  const s = setup();
  const ok = await s.get();
  assert.equal(ok.status, 200);
  assert.equal(s.writes, 1);
  const saved = JSON.parse(s.store.get('lastgood:v1:price-movers'));
  assert.equal(JSON.parse(saved.body).data.up[0].cardId, 'pokemon-a');

  // 新的 isolate（沒有記憶體快取）：6 小時內直接用 KV 那份，不碰資料庫
  s.down();
  const api = s.fresh();
  const call = () => api.handle('price-movers', new Request('https://cardseektcg.com/api/price-movers'), new URL('https://cardseektcg.com/api/price-movers'), null, s.env);
  const before = s.dbCalls;
  const res = await call();
  assert.equal(res.status, 200);
  assert.equal((await res.json()).data.up[0].cardId, 'pokemon-a');
  assert.equal(s.dbCalls, before);

  // 過期後資料庫失敗：照樣馬上回舊的，15 分鐘內不再重試
  s.advance(7 * 3600 * 1000);
  const ask = async () => { const r = await s.fresh().handle('price-movers', new Request('https://cardseektcg.com/api/price-movers'), new URL('https://cardseektcg.com/api/price-movers'), null, s.env); await new Promise(done => setTimeout(done, 5)); return r; };
  assert.equal((await ask()).status, 200);
  assert.equal(s.dbCalls, before + 1);
  assert.equal((await ask()).status, 200);
  assert.equal(s.dbCalls, before + 1);
  s.advance(16 * 60 * 1000);
  assert.equal((await ask()).status, 200);
  assert.equal(s.dbCalls, before + 2);
});

test('漲跌榜過期時，很多 isolate 同時來只有一份在算，而且都不用等', async () => {
  const s = setup();
  await s.get();
  const before = s.dbCalls;
  s.advance(7 * 3600 * 1000);
  const url = new URL('https://cardseektcg.com/api/price-movers');
  await s.fresh().handle('price-movers', new Request(url), url, null, s.env);
  const rest = await Promise.all(Array.from({ length: 12 }, () => s.fresh().handle('price-movers', new Request(url), url, null, s.env)));
  await new Promise(done => setTimeout(done, 5));
  assert.ok(rest.every(res => res.status === 200));
  assert.equal(s.dbCalls, before + 1);
});

test('Edge Cache 回的舊漲跌榜不會在 KV 被蓋上新時間（否則永遠不更新）', async () => {
  const s = setup(), edge = new Map(), url = new URL('https://cardseektcg.com/api/price-movers');
  const cache = { async match(req) { return edge.get(req.url)?.clone(); }, async put(req, res) { const copy = new Response(await res.clone().text(), res); copy.headers.delete('X-Edge-Fresh-Until'); edge.set(req.url, copy); } }; // 不記新鮮期限＝一直算新的，不觸發背景更新
  const ask = () => s.fresh(cache).handle('price-movers', new Request(url), url, null, s.env);
  await ask();
  await new Promise(done => setTimeout(done, 5));
  assert.equal(edge.size, 1);
  const saved = s.store.get('lastgood:v1:price-movers');
  s.advance(7 * 3600 * 1000);
  assert.equal((await ask()).status, 200);
  await new Promise(done => setTimeout(done, 5));
  assert.equal(s.dbCalls, 1, '這次要由 Edge Cache 回應，才測得到');
  assert.equal(s.store.get('lastgood:v1:price-movers'), saved);
});

test('KV 寫入有節流：6 小時內不重寫', async () => {
  const s = setup();
  await s.get();
  s.advance(2 * 3600 * 1000);
  await s.fresh().handle('price-movers', new Request('https://cardseektcg.com/api/price-movers'), new URL('https://cardseektcg.com/api/price-movers'), null, s.env);
  assert.equal(s.writes, 1);
  assert.equal(s.dbCalls, 1);
  s.advance(5 * 3600 * 1000);
  await s.fresh().handle('price-movers', new Request('https://cardseektcg.com/api/price-movers'), new URL('https://cardseektcg.com/api/price-movers'), null, s.env);
  await new Promise(done => setTimeout(done, 5));
  assert.equal(s.writes, 3); // 先占位，再寫新的一份
});

test('沒有上一份時照樣回 502；帶篩選的請求不走 KV', async () => {
  const s = setup();
  s.down();
  assert.equal((await s.get()).status, 502);
  assert.equal(s.writes, 0);
  const api = s.fresh();
  const url = new URL('https://cardseektcg.com/api/price-movers?x=1');
  await api.handle('price-movers', new Request(url), url, null, s.env);
  assert.equal([...s.store.keys()].length, 0);
});
