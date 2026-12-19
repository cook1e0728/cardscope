import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';

const KV_KEY = 'snapshot:catalog-health:v1';
const TARGET_URL = 'https://cardseektcg.com/api/catalog/health';

function createMockEdgeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const hit = store.get(typeof req === 'string' ? req : req.url);
      return hit ? hit.clone() : undefined;
    },
    async put(req, res) {
      store.set(typeof req === 'string' ? req : req.url, res.clone());
    }
  };
}

function createMockCtx() {
  const pending = [];
  return {
    pending,
    waitUntil(p) {
      pending.push(Promise.resolve(p));
    },
    async flush() {
      while (pending.length) {
        const batch = pending.splice(0);
        await Promise.all(batch);
      }
    }
  };
}

function createMockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  const puts = [];
  return {
    store,
    puts,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      puts.push({ key, value });
      store.set(key, value);
    }
  };
}

function createDbFetch({ failV2 = false, failLegacy = false, failIp2 = false, delayV2 = null, counts = { pokemon: { cards: 100, printings: 120, withImage: 100, withChineseName: 90 } } } = {}) {
  let v2Calls = 0;
  let dbCalls = 0;
  const fetchFn = async (input) => {
    dbCalls++;
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.pathname.endsWith('/rpc/catalog_health_snapshot_v2')) {
      if (url.host === 'main.example.test') v2Calls++;
      if (delayV2) await delayV2();
      if (url.host === 'ip2.example.test' && failIp2) {
        return new Response('ip2 down', { status: 500 });
      }
      if (failV2) {
        return new Response('v2 failed', { status: 500 });
      }
      return new Response(JSON.stringify({
        counts,
        orphans: { printingsWithoutCard: 0, imagesWithoutCard: 0, cardsWithoutSeries: 0, cardsWithoutPrinting: 0 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/rpc/catalog_health_snapshot')) {
      if (url.host === 'ip2.example.test' && failIp2) {
        return new Response('ip2 down', { status: 500 });
      }
      if (failLegacy) return new Response('legacy failed', { status: 500 });
      return new Response(JSON.stringify({
        counts,
        orphans: { printingsWithoutCard: 0, imagesWithoutCard: 0, cardsWithoutSeries: 0, cardsWithoutPrinting: 0 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/rpc/db_size_report')) {
      return new Response(JSON.stringify({ databaseBytes: 120 * 1024 * 1024 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchFn, getV2Calls: () => v2Calls, getDbCalls: () => dbCalls };
}

test('KV 裡有 24 小時內的資料：不呼叫 catalog_health_snapshot_v2，回 KV 的 body 並寫邊緣快取', async () => {
  const nowMs = Date.UTC(2026, 11, 4, 12, 0, 0);
  const savedBody = JSON.stringify({ data: { counts: { pokemon: { cards: 42 } }, storage: { status: 'ok' } } });
  const kv = createMockKv({
    [KV_KEY]: JSON.stringify({
      savedAt: new Date(nowMs - 2 * 3600 * 1000).toISOString(),
      body: savedBody
    })
  });
  const edgeCache = createMockEdgeCache();
  const ctx = createMockCtx();
  const db = createDbFetch();
  const env = {
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret-key',
    SNAPSHOT_KV: kv
  };

  const api = createReadApi({ env, fetchFn: db.fetchFn, edgeCache, now: () => nowMs });
  const res = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
  await ctx.flush();

  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(await res.text(), savedBody);
  assert.equal(db.getV2Calls(), 0, '不應呼叫 catalog_health_snapshot_v2');
  assert.equal(db.getDbCalls(), 0, '不應查詢任何資料庫端點');
  assert.equal(kv.puts.length, 0, '24 小時內不應重寫 KV');
  assert.equal(edgeCache.store.size, 1, '應寫入邊緣快取');
  const storedEdge = [...edgeCache.store.values()][0];
  assert.equal(storedEdge.headers.get('cache-control'), 'public, max-age=600');
});

test('KV 裡的資料超過 24 小時：回舊 body，背景重算寫回 KV，連續兩次請求只重算一次', async () => {
  const nowMs = Date.UTC(2026, 11, 4, 12, 0, 0);
  const oldBody = JSON.stringify({ data: { counts: { pokemon: { cards: 1 } }, storage: { status: 'ok' } } });
  const kv = createMockKv({
    [KV_KEY]: JSON.stringify({
      savedAt: new Date(nowMs - 25 * 3600 * 1000).toISOString(),
      body: oldBody
    })
  });

  let releaseRefresh;
  const refreshGate = new Promise(resolve => { releaseRefresh = resolve; });
  const db = createDbFetch({
    delayV2: () => refreshGate,
    counts: { pokemon: { cards: 999, printings: 999, withImage: 999, withChineseName: 999 } }
  });
  const ctx = createMockCtx();
  const env = {
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret-key',
    SNAPSHOT_KV: kv
  };

  const api = createReadApi({ env, fetchFn: db.fetchFn, edgeCache: null, now: () => nowMs });

  const first = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
  const second = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);

  assert.equal(first.status, 200);
  assert.equal(await first.text(), oldBody, '第一次應先回舊 body');
  assert.equal(second.status, 200);
  assert.equal(await second.text(), oldBody, '第二次應先回舊 body');
  assert.equal(ctx.pending.length, 1, '同一個 isolate 內只應排入一次背景重算');

  releaseRefresh();
  await ctx.flush();

  assert.equal(db.getV2Calls(), 1, '連續兩次請求只重算一次');
  assert.equal(kv.puts.length, 2, '先寫一次「有人在算」的認領，重算完成再寫回一次');
  const claim = JSON.parse(kv.puts[0].value);
  assert.equal(claim.body, oldBody, '認領時保留舊 body');
  assert.equal(claim.savedAt, new Date(nowMs - 24 * 3600 * 1000 + 15 * 60 * 1000).toISOString(), '認領讓別的 isolate 15 分鐘內當它還新鮮');
  assert.equal(kv.puts[1].key, KV_KEY);
  const updated = JSON.parse(kv.puts[1].value);
  assert.equal(updated.savedAt, new Date(nowMs).toISOString());
  const updatedBody = JSON.parse(updated.body);
  assert.equal(updatedBody.data.counts.pokemon.cards, 999);
  assert.deepEqual(updatedBody.data.storage, { status: 'ok' });
});

test('KV 沒資料：現場計算並寫 KV；partial 或 fallback 時不寫 KV', async () => {
  const nowMs = Date.UTC(2026, 11, 4, 12, 0, 0);

  // 正常情境：計算並寫 KV
  {
    const kv = createMockKv();
    const edgeCache = createMockEdgeCache();
    const ctx = createMockCtx();
    const db = createDbFetch();
    const env = {
      SUPABASE_URL: 'https://main.example.test',
      SUPABASE_SERVICE_KEY: 'secret-key',
      SNAPSHOT_KV: kv
    };
    const api = createReadApi({ env, fetchFn: db.fetchFn, edgeCache, now: () => nowMs });
    const res = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
    await ctx.flush();

    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(db.getV2Calls(), 1);
    assert.equal(kv.puts.length, 1, '正常結果應寫入 KV');
    assert.equal(kv.puts[0].key, KV_KEY);
    const saved = JSON.parse(kv.puts[0].value);
    assert.equal(saved.savedAt, new Date(nowMs).toISOString());
    assert.equal(saved.body, text);
    assert.equal(edgeCache.store.size, 1);
  }

  // fallback 情境（v2 與 legacy RPC 皆失敗）：不寫 KV
  {
    const kv = createMockKv();
    const ctx = createMockCtx();
    const db = createDbFetch({ failV2: true, failLegacy: true });
    const env = {
      SUPABASE_URL: 'https://main.example.test',
      SUPABASE_SERVICE_KEY: 'secret-key',
      SNAPSHOT_KV: kv
    };
    const api = createReadApi({ env, fetchFn: db.fetchFn, edgeCache: null, now: () => nowMs });
    const res = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
    await ctx.flush();

    assert.equal(res.status, 200);
    assert.equal(kv.puts.length, 0, 'fallback 結果不可寫入 KV');
  }

  // partial 情境（第二庫失敗）：不寫 KV
  {
    const kv = createMockKv();
    const ctx = createMockCtx();
    const db = createDbFetch({ failIp2: true });
    const env = {
      SUPABASE_URL: 'https://main.example.test',
      SUPABASE_SERVICE_KEY: 'secret-key',
      SUPABASE2_URL: 'https://ip2.example.test',
      SUPABASE2_SERVICE_KEY: 'secret-key-2',
      SNAPSHOT_KV: kv
    };
    const api = createReadApi({ env, fetchFn: db.fetchFn, edgeCache: null, now: () => nowMs });
    const res = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
    await ctx.flush();

    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.data.cache?.status, 'partial');
    assert.equal(kv.puts.length, 0, 'partial 結果不可寫入 KV');
  }
});

test('沒有 KV 綁定：行為與現在相同，現場計算並寫入邊緣快取', async () => {
  const nowMs = Date.UTC(2026, 11, 4, 12, 0, 0);
  const edgeCache = createMockEdgeCache();
  const ctx = createMockCtx();
  const db = createDbFetch();
  const env = {
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret-key'
  };

  const api = createReadApi({ env, fetchFn: db.fetchFn, edgeCache, now: () => nowMs });
  const first = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
  await ctx.flush();

  assert.equal(first.status, 200);
  const body = await first.json();
  assert.equal(body.data.counts.pokemon.cards, 100);
  assert.deepEqual(body.data.storage, { status: 'ok' });
  assert.equal(db.getV2Calls(), 1);
  assert.equal(edgeCache.store.size, 1);

  const second = await api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, env);
  assert.equal(second.status, 200);
  assert.equal(db.getV2Calls(), 1, '第二次應命中邊緣快取');
});
