import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkerHandler, KV_KEYS } from '../worker/index.mjs';

function createMockEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const hit = store.get(key);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, res.clone());
    }
  };
}

function createMockCtx() {
  const pending = [];
  return {
    waitUntil(promise) {
      pending.push(Promise.resolve(promise));
    },
    async flush() {
      await Promise.all(pending);
    }
  };
}

function createFakeAssets(html = '<!doctype html><html><head><title>CardSeek</title></head><body><main></main></body></html>') {
  return {
    async fetch(req) {
      const url = new URL(typeof req === 'string' ? req : req.url);
      if (url.pathname === '/index.html') {
        return new Response(html, {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        });
      }
      return new Response('Not found', { status: 404 });
    }
  };
}

test('S1: GET/HEAD /api/health 不查資料庫，回 200 與版本資訊', async () => {
  let dbCalls = 0;
  const handler = createWorkerHandler({
    fetchFn: async () => {
      dbCalls++;
      throw new Error('不應呼叫資料庫或外部網路');
    }
  });
  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret-key',
    APP_VERSION: '1.2.3-test'
  };

  const res = await handler.fetch(new Request('https://cardseektcg.com/api/health'), env);
  assert.equal(res.status, 200);
  assert.equal(dbCalls, 0);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.status, 'ok');
  assert.equal(body.version, '1.2.3-test');

  const headRes = await handler.fetch(new Request('https://cardseektcg.com/api/health', { method: 'HEAD' }), env);
  assert.equal(headRes.status, 200);
  assert.equal(await headRes.text(), '');
  assert.equal(dbCalls, 0);

  const badMethod = await handler.fetch(new Request('https://cardseektcg.com/api/health', { method: 'POST' }), env);
  assert.equal(badMethod.status, 405);
  assert.equal(badMethod.headers.get('allow'), 'GET, HEAD');
});

test('S1: /api/catalog/health 寫入 Edge Cache（10 分鐘 TTL）與 KV 快照，第二次命中 Edge Cache 不重查 DB', async () => {
  let dbCalls = 0;
  let kvPuts = 0;
  const edgeCache = createMockEdgeCache();
  const ctx = createMockCtx();

  const handler = createWorkerHandler({
    edgeCache,
    now: () => Date.UTC(2026, 11, 2, 7, 0, 0),
    fetchFn: async (input) => {
      dbCalls++;
      const url = new URL(typeof input === 'string' ? input : input.url);
      if (url.pathname.endsWith('/rpc/catalog_health_snapshot_v2')) {
        return new Response(JSON.stringify({
          counts: { pokemon: { cards: 10, printings: 10, withImage: 10, withChineseName: 10 } },
          orphans: { printingsWithoutCard: 0, imagesWithoutCard: 0, cardsWithoutSeries: 0, cardsWithoutPrinting: 0 }
        }), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.pathname.endsWith('/rpc/db_size_report')) {
        return new Response(JSON.stringify({ databaseBytes: 120 * 1024 * 1024 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify([]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
  });

  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret-key',
    SNAPSHOT_KV: {
      async get() { return null; },
      async put() { kvPuts++; }
    }
  };

  const first = await handler.fetch(new Request('https://cardseektcg.com/api/catalog/health'), env, ctx);
  assert.equal(first.status, 200);
  await ctx.flush();
  const callsAfterFirst = dbCalls;
  assert.ok(callsAfterFirst > 0, '第一次請求應查詢資料庫');
  assert.equal(kvPuts, 1, '第一次應寫入 KV 快照');
  assert.equal(edgeCache.store.size, 1, '應寫入 Edge Cache');
  const storedEntry = [...edgeCache.store.values()][0];
  assert.equal(storedEntry.headers.get('cache-control'), 'public, max-age=600');

  const second = await handler.fetch(new Request('https://cardseektcg.com/api/catalog/health'), env, ctx);
  assert.equal(second.status, 200);
  assert.equal(dbCalls, callsAfterFirst, '第二次請求應命中 Edge Cache，不再查 DB');
  assert.equal(kvPuts, 1, '第二次命中 Edge Cache 不應再寫 KV');
});

test('S2: /api/catalog/coverage 資料過期時仍寫 Edge Cache 且不寫 KV', async () => {
  let kvPuts = 0;
  let kvReads = 0;
  const edgeCache = createMockEdgeCache();
  const ctx = createMockCtx();
  const generatedAt = Date.UTC(2026, 11, 2, 0, 0, 0);
  const nowMs = generatedAt + 6 * 3600 * 1000; // 6 小時前（超過 1h TTL，但在 24h maxStaleMs 內）

  const kvPayload = JSON.stringify({
    data: {
      source: 'supabase-current-rows',
      complete: true,
      sample: false,
      games: {},
      totals: { cards: 100, withChineseName: 90, withImage: 100 },
      updatedAt: new Date(generatedAt).toISOString()
    }
  });

  const handler = createWorkerHandler({
    edgeCache,
    now: () => nowMs,
    fetchFn: async () => { throw new Error('不應呼叫外部網路'); }
  });

  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    SNAPSHOT_KV: {
      async get(key) {
        if (key === KV_KEYS.catalogCoverage) {
          kvReads++;
          return kvPayload;
        }
        return null;
      },
      async put() { kvPuts++; }
    }
  };

  const first = await handler.fetch(new Request('https://cardseektcg.com/api/catalog/coverage'), env, ctx);
  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.data.cache.stale, true);
  await ctx.flush();
  assert.equal(edgeCache.store.size, 1, '過期資料仍應寫入 Edge Cache');
  assert.equal(kvPuts, 0, '不可寫入 KV');

  const second = await handler.fetch(new Request('https://cardseektcg.com/api/catalog/coverage'), env, ctx);
  assert.equal(second.status, 200);
  assert.equal(kvReads, 1, '第二次應命中 Edge Cache，不再重讀 KV');
});

test('S5: 缺少 cf-connecting-ip 用 unknown 限流、最外層 try/catch 回 500 JSON、POST 非 application/json 回 415', async () => {
  const handler = createWorkerHandler({
    fetchFn: async () => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } })
  });
  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    API_RATE_LIMIT_PER_MINUTE: '2'
  };

  // POST JSON API 帶 text/plain → 415
  const r415Ref = await handler.fetch(
    new Request('https://cardseektcg.com/api/prices/reference', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'cf-connecting-ip': '203.0.113.10' },
      body: '{"ids":["c1"]}'
    }),
    env
  );
  assert.equal(r415Ref.status, 415);

  const r415Sync = await handler.fetch(
    new Request('https://cardseektcg.com/api/sync/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain', 'cf-connecting-ip': '203.0.113.11' },
      body: '{}'
    }),
    env
  );
  assert.equal(r415Sync.status, 415);

  // 缺少 cf-connecting-ip 仍以 'unknown' 限流（上限 2 次，第 3 次 429）
  const r1 = await handler.fetch(new Request('https://cardseektcg.com/api/providers'), env);
  const r2 = await handler.fetch(new Request('https://cardseektcg.com/api/providers'), env);
  const r3 = await handler.fetch(new Request('https://cardseektcg.com/api/providers'), env);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 429);

  // Worker 最外層 try/catch 回 500 JSON
  const crashHandler = createWorkerHandler({
    fetchFn: async () => new Response('', { status: 200 })
  });
  const badEnv = {
    get PUBLIC_BASE_URL() {
      throw new Error('simulated unexpected crash');
    }
  };
  const crashRes = await crashHandler.fetch(new Request('https://cardseektcg.com/api/providers'), badEnv);
  assert.equal(crashRes.status, 500);
  assert.match(String(crashRes.headers.get('content-type') || ''), /application\/json/i);
  const crashBody = await crashRes.json();
  assert.equal(typeof crashBody.error, 'string');
});

test('O2/O3: /index.html 301 到 /（保留 query）；/?q=x 與未知 ?view= 含 noindex,follow', async () => {
  const handler = createWorkerHandler({
    fetchFn: async () => { throw new Error('不應呼叫外部網路'); }
  });
  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    ASSETS: createFakeAssets()
  };

  const redir1 = await handler.fetch(new Request('https://cardseektcg.com/index.html'), env);
  assert.equal(redir1.status, 301);
  assert.equal(redir1.headers.get('location'), '/');

  const redir2 = await handler.fetch(new Request('https://cardseektcg.com/index.html?game=pokemon&q=pikachu'), env);
  assert.equal(redir2.status, 301);
  assert.equal(redir2.headers.get('location'), '/?game=pokemon&q=pikachu');

  const searchPage = await handler.fetch(new Request('https://cardseektcg.com/?q=x'), env);
  assert.equal(searchPage.status, 200);
  assert.match(await searchPage.text(), /<meta name="robots" content="noindex,follow">/);

  const unknownView = await handler.fetch(new Request('https://cardseektcg.com/?view=nonexistent'), env);
  assert.equal(unknownView.status, 200);
  assert.match(await unknownView.text(), /<meta name="robots" content="noindex,follow">/);
});

test('C1 後端: /api/search 回應在有參考價時附帶 referencePrice', async () => {
  const cardId = 'pokemon-sv8a-217';
  const handler = createWorkerHandler({
    now: () => Date.UTC(2026, 11, 2, 7, 0, 0),
    fetchFn: async (input) => {
      const url = new URL(typeof input === 'string' ? input : input.url);
      const path = url.pathname;
      if (path.endsWith('/tcg_games')) {
        return new Response(JSON.stringify([{ id: 'pokemon', name_zh: '寶可夢', name_en: 'Pokemon' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/tcg_series')) {
        return new Response(JSON.stringify([{
          id: 'sv8a-jp',
          game_id: 'pokemon',
          region: 'JP',
          official_code: 'SV8a',
          name_zh: '太晶慶典ex',
          name_ja: 'テラスタルフェスex',
          name_en: 'Terastal Festival ex',
          release_date: '2024-12-06'
        }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/tcg_products')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/rpc/search_cards_ranked')) {
        return new Response(JSON.stringify({
          cards: [{
            id: cardId,
            canonicalId: cardId,
            game: 'pokemon',
            seriesId: 'sv8a-jp',
            region: 'JP',
            officialCardNumber: '217/187',
            nameZh: '月亮伊布ex',
            nameJa: 'ブラッキーex',
            nameEn: 'Umbreon ex',
            rarity: 'SAR',
            hit: 0
          }],
          matchCount: 1,
          groupCount: 1,
          matchedBy: 'name'
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/tcg_printings')) {
        return new Response(JSON.stringify([{
          id: 'p-1',
          cardId,
          seriesId: 'sv8a-jp',
          region: 'JP',
          language: 'ja',
          localSetCode: 'SV8a',
          localCardNumber: '217/187',
          rarity: 'SAR',
          imageUrl: 'https://www.pokemon-card.com/assets/images/card_images/large/SV8a/046919_P_BURAKKIIEX.jpg'
        }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/card_images')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/rpc/price_reference_best')) {
        return new Response(JSON.stringify([{
          card_id: cardId,
          provider: 'tcgplayer',
          variant: 'tcgcsv-holofoil',
          amount: 250,
          currency: 'USD',
          snapshot_date: '2026-12-01',
          observed_at: '2026-12-01T12:00:00Z'
        }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      if (path.endsWith('/rpc/price_reference_prior')) {
        return new Response(JSON.stringify([{ card_id: cardId, provider: 'tcgplayer', variant: 'tcgcsv-holofoil', currency: 'USD', amount: 200, snapshot_date: '2026-11-24' }]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
  });

  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret-key',
    USD_TO_TWD: '32'
  };

  const res = await handler.fetch(new Request('https://cardseektcg.com/api/search?q=%E6%9C%88%E4%BA%AE%E4%BC%8A%E5%B8%83ex'), env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(Array.isArray(body.data) && body.data.length >= 1);
  const hit = body.data.find(c => c.id === cardId);
  assert.ok(hit, '應找到月亮伊布ex');
  assert.ok(hit.referencePrice, '應附帶 referencePrice');
  assert.equal(hit.referencePrice.source, 'tcgplayer');
  assert.equal(hit.referencePrice.amount, 250);
  assert.equal(hit.referencePrice.currency, 'USD');
  assert.equal(hit.referencePrice.amountTwd, 8000);
  assert.equal(hit.referencePrice.changePct, 25, '漲跌用原始 variant（含 tcgapi-／tcgcsv- 前綴）配對');
});
