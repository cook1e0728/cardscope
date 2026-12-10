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
