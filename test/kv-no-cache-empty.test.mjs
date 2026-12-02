import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';
import { KV_KEYS } from '../providers/kv-snapshots.mjs';

function makeFakeKv() {
  const store = new Map();
  const puts = [];
  return {
    store,
    puts,
    kv: {
      async get(key) { return store.has(key) ? store.get(key) : null; },
      async put(key, value, opts) { puts.push({ key, value, opts }); store.set(key, value); }
    }
  };
}

function makeCtx() {
  const tasks = [];
  return {
    waitUntil(promise) { tasks.push(promise); },
    async flush() { await Promise.all(tasks); tasks.length = 0; }
  };
}

test('lookupGradedPrices：no-match 只放記憶體不寫 KV 結果，有資料才寫 KV', async () => {
  const { puts, kv } = makeFakeKv();
  const ctx = makeCtx();
  let upstreamHits = 0;
  const fetchFn = async input => {
    const url = String(input?.url || input);
    if (url.includes('pokemonpricetracker')) {
      upstreamHits++;
      if (url.includes('tcgPlayerId=111111')) {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response(JSON.stringify({
        data: {
          tcgPlayerId: '222222',
          name: 'Pikachu',
          setName: 'Base Set',
          ebay: {
            updatedAt: '2026-12-01T00:00:00Z',
            salesByGrade: { psa10: { medianPrice: 100, count: 5, minPrice: 90, maxPrice: 120, lastSaleDate: '2026-12-01' } }
          }
        }
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ rates: { TWD: 32 } }), { status: 200 });
  };
  const env = { SNAPSHOT_KV: kv, POKEMONPRICETRACKER_API_KEY: 'test-key' };
  const api = createReadApi({ env, fetchFn, edgeCache: null });
  const call = async path => {
    const res = await api.handle('graded-prices', new Request(`https://cardseektcg.com${path}`), new URL(`https://cardseektcg.com${path}`), ctx, env);
    await ctx.flush();
    return (await res.json()).data;
  };

  // 1) 查無結果（no-match）：只寫額度紀錄（1 次），不寫 gradedCache 鍵
  const miss = await call('/api/graded-prices?tcgPlayerId=111111');
  assert.equal(miss.status, 'no-match');
  assert.equal(puts.length, 1);
  assert.equal(puts[0].key, KV_KEYS.gradedQuota, '查無結果只應寫入額度紀錄');
  assert.ok(!puts.some(p => p.key.startsWith(KV_KEYS.gradedCachePrefix)), 'no-match 不應寫入 graded 快取鍵');

  // 2) 同查詢再查一次走記憶體快取，不再打上游、不新增 KV put
  const missAgain = await call('/api/graded-prices?tcgPlayerId=111111');
  assert.equal(missAgain.status, 'no-match');
  assert.equal(upstreamHits, 1);
  assert.equal(puts.length, 1);

  // 3) 有資料（ok）：配額寫入已節流（第 2 次不重寫配額），只多寫一次 graded 快取鍵
  const hit = await call('/api/graded-prices?tcgPlayerId=222222');
  assert.equal(hit.status, 'ok');
  assert.equal(puts.length, 2);
  assert.equal(puts.filter(p => p.key.startsWith(KV_KEYS.gradedCachePrefix)).length, 1);
});

test('lookupShopListings：不逐卡寫入 KV（改由記憶體與 6h Edge Cache 分擔），empty 與 ok 皆走記憶體快取', async () => {
  const { puts, kv } = makeFakeKv();
  const ctx = makeCtx();
  let upstreamHits = 0;
  const fetchFn = async input => {
    const url = String(input?.url || input);
    upstreamHits++;
    if (url.includes('OP99-999')) {
      return new Response(JSON.stringify({ hits: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({
      hits: [{
        name: 'ワンピースカード OP05-060 モンキー・D・ルフィ',
        price: 1200,
        url: 'https://store.shopping.yahoo.co.jp/shop/op05-060.html',
        image: { medium: 'https://item-shopping.c.yimg.jp/i/g/shop_op05-060' },
        seller: { name: 'Card Shop' },
        shipping: { code: 2 }
      }]
    }), { status: 200 });
  };
  let clock = Date.UTC(2026, 11, 2, 8, 0, 0);
  const env = { SNAPSHOT_KV: kv, YAHOO_SHOPPING_APPID: 'test-yahoo-id' };
  const api = createReadApi({ env, fetchFn, edgeCache: null, now: () => clock });
  const call = async path => {
    const res = await api.handle('shop-listings', new Request(`https://cardseektcg.com${path}`), new URL(`https://cardseektcg.com${path}`), ctx, env);
    await ctx.flush();
    return (await res.json()).data;
  };

  // 1) 查無結果（empty）：不寫 KV（0 次 put）
  const empty = await call('/api/shop-listings?game=onepiece&number=OP99-999');
  assert.equal(empty.status, 'empty');
  assert.equal(puts.length, 0);

  // 2) 同查詢再查一次走記憶體快取，不再打上游
  const emptyAgain = await call('/api/shop-listings?game=onepiece&number=OP99-999');
  assert.equal(emptyAgain.status, 'empty');
  assert.equal(upstreamHits, 1);
  assert.equal(puts.length, 0);

  // 3) 有資料（ok）：超過間隔後查另一張卡，也不逐卡寫 KV（0 次 put），同查詢再查走記憶體快取
  clock += 1100;
  const hit = await call('/api/shop-listings?game=onepiece&number=OP05-060');
  assert.equal(hit.status, 'ok');
  assert.equal(puts.length, 0);
  const hitAgain = await call('/api/shop-listings?game=onepiece&number=OP05-060');
  assert.equal(hitAgain.status, 'ok');
  assert.equal(upstreamHits, 2);
});
