import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';

const KV_KEY = 'snapshot:catalog-health:v1';
const CLAIM_KEY = `${KV_KEY}:claim`;
const HOUR = 3600 * 1000;
const MINUTE = 60 * 1000;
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

function createMockKv(initial = {}, { failPut = () => false } = {}) {
  const store = new Map(Object.entries(initial));
  const puts = [];
  return {
    store,
    puts,
    async get(key) {
      return store.has(key) ? store.get(key) : null;
    },
    async put(key, value) {
      if (failPut(key)) throw new Error('KV PUT failed: 429 Too Many Requests');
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
    if (url.pathname.endsWith('/rpc/cardscope_db_size_bytes')) {
      return new Response(JSON.stringify(120 * 1024 * 1024), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return { fetchFn, getV2Calls: () => v2Calls, getDbCalls: () => dbCalls };
}

test('KV 裡有 72 小時內的資料：不呼叫 catalog_health_snapshot_v2，回 KV 的 body 並寫邊緣快取', async () => {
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
  assert.equal(kv.puts.length, 0, '72 小時內不應重寫 KV');
  assert.equal(edgeCache.store.size, 1, '應寫入邊緣快取');
  const storedEdge = [...edgeCache.store.values()][0];
  assert.equal(storedEdge.headers.get('cache-control'), 'public, max-age=600');
});

test('KV 裡的資料超過 72 小時：回舊 body，背景重算寫回 KV，連續兩次請求只重算一次', async () => {
  const nowMs = Date.UTC(2026, 11, 4, 12, 0, 0);
  const oldBody = JSON.stringify({ data: { counts: { pokemon: { cards: 1 } }, storage: { status: 'ok' } } });
  const kv = createMockKv({
    [KV_KEY]: JSON.stringify({
      savedAt: new Date(nowMs - 73 * 3600 * 1000).toISOString(),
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
  assert.equal(kv.puts[0].key, CLAIM_KEY, '認領寫在另一個 key，不用舊 body 寫回快照');
  assert.ok(!kv.puts[0].value.includes('counts'), '認領不帶舊 body');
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

// ---- 第四批 A：跨實例、超齡、失敗退避、晚回 ----
const T0 = Date.UTC(2026, 11, 4, 12, 0, 0);
const healthBody = (cards, extra = {}) => JSON.stringify({ data: { counts: { pokemon: { cards } }, ...extra } });
const kvRecord = (ageMs, cards = 1) => {
  const at = new Date(T0 - ageMs).toISOString();
  return JSON.stringify({ generatedAt: at, savedAt: at, body: healthBody(cards) });
};
const cardsOf = body => JSON.parse(body).data.counts.pokemon.cards;
const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
};

function setup({ kv, db = createDbFetch({ counts: { pokemon: { cards: 999 } } }), env = {}, clock = { ms: T0 }, edgeCache = null }) {
  const fullEnv = { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'secret-key', SNAPSHOT_KV: kv, ...env };
  const ctx = createMockCtx();
  const instance = (fetchFn = db.fetchFn) => {
    const api = createReadApi({ env: fullEnv, fetchFn, edgeCache, now: () => clock.ms });
    return () => api.handle('catalog-health', new Request(TARGET_URL), new URL(TARGET_URL), ctx, fullEnv);
  };
  return { ctx, db, clock, instance, saved: () => JSON.parse(kv.store.get(KV_KEY)) };
}

test('刷新門檻：71 小時不重算，72、73 小時先回舊值再重算；環境變數可退回 24 小時', async () => {
  for (const [hours, env, recomputes] of [
    [71, {}, 0], [72, {}, 1], [73, {}, 1],
    [25, {}, 0], [23, { CATALOG_HEALTH_REFRESH_MS: String(24 * HOUR) }, 0], [25, { CATALOG_HEALTH_REFRESH_MS: String(24 * HOUR) }, 1],
    [71, { CATALOG_HEALTH_REFRESH_MS: 'abc' }, 0]
  ]) {
    const label = `${hours}h ${JSON.stringify(env)}`;
    const kv = createMockKv({ [KV_KEY]: kvRecord(hours * HOUR) });
    const { ctx, db, instance, saved } = setup({ kv, env });
    const res = await instance()();
    assert.equal(await res.text(), healthBody(1), `${label}：立即回舊 body，內容不動`);
    await ctx.flush();
    assert.equal(db.getV2Calls(), recomputes, label);
    assert.equal(cardsOf(saved().body), recomputes ? 999 : 1, label);
  }
});

test('兩個獨立實例同時遇到過期值：只有一個重算，另一個照樣回舊值', async () => {
  const kv = createMockKv({ [KV_KEY]: kvRecord(73 * HOUR) });
  const { ctx, db, instance, saved } = setup({ kv });
  const responses = await Promise.all([instance()(), instance()()]);
  for (const res of responses) assert.equal(cardsOf(await res.text()), 1);
  await ctx.flush();
  assert.equal(db.getV2Calls(), 1, '跨實例只重算一次');
  assert.equal(kv.puts.filter(put => put.key === KV_KEY).length, 1, '快照只寫一次');
  assert.equal(cardsOf(saved().body), 999);
});

test('認領在 KV 每秒只收一次寫入時，被擋的實例不重算', async () => {
  let claims = 0;
  const kv = createMockKv({ [KV_KEY]: kvRecord(73 * HOUR) }, { failPut: key => key === CLAIM_KEY && ++claims > 1 });
  const { ctx, db, instance } = setup({ kv });
  await Promise.all([instance()(), instance()()]);
  await ctx.flush();
  assert.equal(db.getV2Calls(), 1);
});

test('KV 無值：同一實例同時兩個請求只算一次；兩個獨立實例各算一次（沒有原子租約，冷啟動不保證全域單次）', async () => {
  for (const [separate, expected] of [[false, 1], [true, 2]]) {
    const kv = createMockKv();
    const { ctx, db, instance, saved } = setup({ kv });
    const first = instance();
    const responses = await Promise.all([first(), (separate ? instance() : first)()]);
    for (const res of responses) assert.equal(cardsOf(await res.text()), 999);
    await ctx.flush();
    assert.equal(db.getV2Calls(), expected);
    assert.equal(cardsOf(saved().body), 999);
  }
});

test('KV 寫失敗：認領寫不進去不重算；快照寫不進去保留舊值，15 分鐘後同一實例能恢復', async () => {
  {
    const kv = createMockKv({ [KV_KEY]: kvRecord(73 * HOUR) }, { failPut: () => true });
    const { ctx, db, instance } = setup({ kv });
    const res = await instance()();
    await ctx.flush();
    assert.equal(cardsOf(await res.text()), 1);
    assert.equal(db.getV2Calls(), 0, '結果反正存不進去，不跑 19 秒的查詢');
  }
  {
    let down = true;
    const original = kvRecord(73 * HOUR);
    const kv = createMockKv({ [KV_KEY]: original }, { failPut: key => down && key === KV_KEY });
    const { ctx, db, clock, instance, saved } = setup({ kv });
    const get = instance();
    await get();
    await ctx.flush();
    assert.equal(db.getV2Calls(), 1);
    assert.equal(kv.store.get(KV_KEY), original, '寫失敗時舊快照與真實時間都不變');
    down = false;
    clock.ms += 15 * MINUTE;
    await get();
    await ctx.flush();
    assert.equal(cardsOf(saved().body), 999, '記憶體裡的舊值不能擋住重試');
    assert.equal(saved().generatedAt, new Date(clock.ms).toISOString());
  }
});

test('舊任務晚回：不覆蓋較新的 body，時間也不倒退（過期重算與冷啟動都一樣）', async () => {
  for (const initial of [{ [KV_KEY]: kvRecord(73 * HOUR) }, {}]) {
    const kv = createMockKv(initial);
    const { ctx, clock, instance, saved } = setup({ kv });
    const gate = deferred();
    const started = deferred();
    const slow = createDbFetch({ counts: { pokemon: { cards: 100 } }, delayV2: () => { started.resolve(); return gate.promise; } });
    const fast = createDbFetch({ counts: { pokemon: { cards: 200 } } });

    const slowResponse = instance(slow.fetchFn)();
    await started.promise;
    clock.ms += 16 * MINUTE; // 認領已過期，換另一個實例算
    await instance(fast.fetchFn)();
    while (!kv.store.has(KV_KEY) || cardsOf(saved().body) !== 200) await new Promise(resolve => setImmediate(resolve));
    const newer = kv.store.get(KV_KEY);

    clock.ms += MINUTE;
    gate.resolve();
    await slowResponse;
    await ctx.flush();
    assert.equal(slow.getV2Calls(), 1);
    assert.equal(kv.store.get(KV_KEY), newer, '晚回的舊結果必須丟掉');
    clock.ms = T0;
  }
});

test('partial 與連續失敗：不改真實時間、每 15 分鐘最多試一次、超齡標示 stale，恢復後寫回新值', async () => {
  for (const mode of ['fail', 'partial']) {
    const original = kvRecord(73 * HOUR);
    const kv = createMockKv({ [KV_KEY]: original });
    const edgeCache = createMockEdgeCache();
    const env = mode === 'partial' ? { SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'secret-key-2' } : {};
    const bad = createDbFetch(mode === 'partial' ? { failIp2: true } : { failV2: true, failLegacy: true });
    const good = createDbFetch({ counts: { pokemon: { cards: 999 } } });
    let current = bad;
    const { ctx, clock, instance, saved } = setup({ kv, env, edgeCache });
    const get = instance(input => current.fetchFn(input));
    const other = instance(input => current.fetchFn(input));

    // 73h 起連續失敗三輪，每輪兩個實例各打兩次
    for (let round = 0; round < 3; round++) {
      for (const request of [get, other, get, other]) {
        assert.equal(await (await request()).text(), healthBody(1), '門檻後、超齡前照舊回原 body');
        await ctx.flush();
      }
      assert.equal(bad.getV2Calls(), round + 1, `${mode} 第 ${round + 1} 輪只試一次`);
      assert.equal(kv.store.get(KV_KEY), original, '失敗不改快照與時間');
      clock.ms += 15 * MINUTE;
    }

    // 超過門檻＋24 小時仍沒更新：數字照給，但明確標示過期，也不進邊緣快取
    clock.ms = T0 + 23 * HOUR;
    const expired = await get();
    await ctx.flush();
    assert.equal(expired.status, 200);
    const { data } = await expired.json();
    assert.equal(data.counts.pokemon.cards, 1);
    assert.deepEqual(data.cache, { status: 'stale', stale: true, lastSuccessAt: new Date(T0 - 73 * HOUR).toISOString(), ageMs: 96 * HOUR });
    assert.equal(edgeCache.store.size, 0);

    current = good;
    clock.ms += 15 * MINUTE;
    await get();
    await ctx.flush();
    assert.equal(cardsOf(saved().body), 999, `${mode} 恢復後寫回新值`);
    assert.equal(saved().generatedAt, new Date(clock.ms).toISOString());
    const recovered = await (await get()).json();
    assert.notEqual(recovered.data.cache?.stale, true);
  }
});

test('舊版留下的假 savedAt 不採信，改看 body 裡的真實時間；body 壞掉當作無值', async () => {
  const realAt = new Date(T0 - 80 * HOUR).toISOString();
  const kv = createMockKv({ [KV_KEY]: JSON.stringify({ savedAt: new Date(T0 - 24 * HOUR).toISOString(), body: healthBody(1, { cache: { lastSuccessAt: realAt } }) }) });
  const { ctx, db, instance } = setup({ kv });
  await instance()();
  await ctx.flush();
  assert.equal(db.getV2Calls(), 1, '真實已 80 小時，應重算');

  const broken = createMockKv({ [KV_KEY]: JSON.stringify({ savedAt: new Date(T0).toISOString(), body: '{' }) });
  const second = setup({ kv: broken });
  assert.equal(cardsOf(await (await second.instance()()).text()), 999);
});

test('legacy 備援成功照舊可存 KV，並保留相容警告', async () => {
  const kv = createMockKv({ [KV_KEY]: kvRecord(73 * HOUR) });
  const { ctx, instance, saved } = setup({ kv, db: createDbFetch({ failV2: true, counts: { pokemon: { cards: 999 } } }) });
  await instance()();
  await ctx.flush();
  const { data } = JSON.parse(saved().body);
  assert.equal(data.healthCompatibilityWarning, 'v2 snapshot unavailable');
  assert.equal(data.metricStatus.images, 'legacy-strict');
  for (const key of Object.keys(data)) assert.ok(!key.startsWith('_'), `內部欄位 ${key} 不可外流`);
});
