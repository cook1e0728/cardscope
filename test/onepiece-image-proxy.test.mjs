import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';

const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const makeCtx = () => {
  const pending = [];
  return {
    waitUntil(p) { pending.push(Promise.resolve(p)); },
    async flush() { await Promise.all(pending); pending.length = 0; }
  };
};

test('images-onepiece: 成功回應帶 max-age=2592000，且同 URL 並行合併成一次 fetchFn', async () => {
  let fetchCalls = 0;
  let releaseFetch;
  const gate = new Promise(resolve => { releaseFetch = resolve; });
  const api = createReadApi({
    edgeCache: null,
    fetchFn: async () => {
      fetchCalls++;
      await gate;
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) }
      });
    }
  });
  const target = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP05-001.png?261124');
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
  const ctx = makeCtx();

  const p1 = api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), ctx, {});
  const p2 = api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), ctx, {});
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(fetchCalls, 1, '同 URL 並行請求只呼叫 1 次 fetchFn');
  releaseFetch();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r1.headers.get('cache-control'), 'public, max-age=2592000, stale-while-revalidate=604800');
  assert.deepEqual(new Uint8Array(await r1.arrayBuffer()), pngBytes);
  assert.deepEqual(new Uint8Array(await r2.arrayBuffer()), pngBytes);
});

test('images-onepiece: 10 個不同 URL 並行時 fetchFn 同時進行數不超過 4', async () => {
  let active = 0;
  let maxActive = 0;
  let totalCalls = 0;
  const api = createReadApi({
    edgeCache: null,
    fetchFn: async () => {
      totalCalls++;
      active++;
      if (active > maxActive) maxActive = active;
      await new Promise(resolve => setTimeout(resolve, 20));
      active--;
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) }
      });
    }
  });
  const ctx = makeCtx();

  const responses = await Promise.all(
    Array.from({ length: 10 }, (_, idx) => {
      const target = encodeURIComponent(`https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP05-00${idx}.png`);
      const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
      return api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), ctx, {});
    })
  );

  assert.equal(totalCalls, 10);
  assert.ok(maxActive <= 4, `同時進行數應 <= 4，實際為 ${maxActive}`);
  for (const res of responses) assert.equal(res.status, 200);
});

test('images-onepiece: 4 個名額被卡死的請求佔住，租約逾時後新請求仍能取圖', async () => {
  let clock = 1_000_000;
  let calls = 0;
  const api = createReadApi({
    edgeCache: null,
    now: () => clock,
    fetchFn: async () => {
      calls++;
      // 前 4 次模擬 Workers 取消請求後永遠不回來的 fetch
      if (calls <= 4) return new Promise(() => {});
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) }
      });
    }
  });
  const ctx = makeCtx();
  const call = idx => {
    const target = encodeURIComponent(`https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP06-00${idx}.png`);
    const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
    return api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), ctx, {});
  };
  for (let i = 0; i < 4; i++) call(i);
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(calls, 4);
  clock += 31000;
  const res = await call(9);
  assert.equal(res.status, 200);
});

test('images-onepiece: 帶版本號的網址卡住時，改抓不帶版本號的同一張圖', async () => {
  const seen = [];
  const api = createReadApi({
    edgeCache: null,
    fetchFn: async href => {
      seen.push(href);
      if (new URL(href).search) throw new Error('TimeoutError');
      return new Response(pngBytes, {
        status: 200,
        headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) }
      });
    }
  });
  const target = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-016_p2.png?261016');
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
  const res = await api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), makeCtx(), {});
  assert.equal(res.status, 200);
  assert.deepEqual(seen, [
    'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-016_p2.png?261016',
    'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-016_p2.png'
  ]);
});

test('images-onepiece: 官方回 404 不重試', async () => {
  let calls = 0;
  const api = createReadApi({ edgeCache: null, fetchFn: async () => { calls++; return new Response('x', { status: 404, headers: { 'Content-Type': 'text/html' } }); } });
  const target = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-999.png?261016');
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
  const res = await api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), makeCtx(), {});
  assert.equal(res.status, 502);
  assert.equal(calls, 1);
});

function fakeBucket(seed = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    async get(key) {
      const v = store.get(key);
      return v ? { httpMetadata: { contentType: v.contentType }, async arrayBuffer() { return v.body.buffer.slice(0); } } : null;
    },
    async put(key, body, opts) { store.set(key, { body: typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body), contentType: opts.httpMetadata.contentType }); }
  };
}

test('images-onepiece: 官方抓成功就寫進 R2（鍵不含版本號）', async () => {
  const bucket = fakeBucket();
  const api = createReadApi({
    edgeCache: null,
    fetchFn: async () => new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } })
  });
  const target = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP18-001_p1.png?261016');
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
  const res = await api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), makeCtx(), { CARD_IMAGES: bucket });
  assert.equal(res.status, 200);
  const saved = bucket.store.get('img/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP18-001_p1.png');
  assert.ok(saved, '寫入 R2');
  assert.deepEqual(saved.body, pngBytes);
  assert.equal(saved.contentType, 'image/png');
});

test('images-onepiece: R2 有圖就不打官方，官方卡住也照樣回 200', async () => {
  const bucket = fakeBucket({ 'img/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP09-118_p3.png': { body: pngBytes, contentType: 'image/png' } });
  let calls = 0;
  const api = createReadApi({ edgeCache: null, fetchFn: async () => { calls++; throw new Error('origin stalled'); } });
  const target = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP09-118_p3.png?261124');
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
  const res = await api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), makeCtx(), { CARD_IMAGES: bucket });
  assert.equal(res.status, 200);
  assert.equal(calls, 0);
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), pngBytes);
});

test('images-onepiece: R2 超過 30 天的檔不用，改回官方重抓', async () => {
  const bucket = fakeBucket();
  const key = 'img/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP01-001.png';
  bucket.store.set(key, { body: new Uint8Array([1, 2, 3]), contentType: 'image/png' });
  const realGet = bucket.get;
  bucket.get = async k => { const o = await realGet(k); return o && { ...o, uploaded: new Date('2026-01-01T00:00:00Z') }; };
  let calls = 0;
  const api = createReadApi({ edgeCache: null, now: () => Date.parse('2026-12-20T00:00:00Z'), fetchFn: async () => { calls++; return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } }); } });
  const target = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP01-001.png');
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${target}`;
  const res = await api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), makeCtx(), { CARD_IMAGES: bucket });
  assert.equal(res.status, 200);
  assert.equal(calls, 1, '過期的 R2 檔不用');
  assert.deepEqual(new Uint8Array(await res.arrayBuffer()), pngBytes);
});

test('images-onepiece: 官方逾時就在 R2 留 miss/ 記號（內容是原網址），同一張只記一次', async () => {
  const bucket = fakeBucket();
  const api = createReadApi({ edgeCache: null, fetchFn: async () => { throw new Error('timeout'); } });
  const raw = 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP09-118_p3.png?261124';
  const reqUrl = `https://cardseektcg.com/api/images/onepiece?url=${encodeURIComponent(raw)}`;
  for (let i = 0; i < 2; i++) {
    const res = await api.handle('images-onepiece', new Request(reqUrl), new URL(reqUrl), makeCtx(), { CARD_IMAGES: bucket });
    assert.equal(res.status, 502);
  }
  const marker = bucket.store.get('miss/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP09-118_p3.png');
  assert.ok(marker);
  assert.equal(new TextDecoder().decode(marker.body), raw);
  assert.equal([...bucket.store.keys()].length, 1);
});
