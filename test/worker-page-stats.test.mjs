import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

// Render 停用後，頁面開啟數與最熱卡改由 Worker 記：每次開啟一筆 page_stats_add／card_hot_add，只送種類或卡號。
test('Worker counts page opens (bots apart, fetch() and HEAD not counted) without sending IP or user agent', async t => {
  mock.timers.enable({ apis: ['setTimeout'] }); t.after(() => mock.timers.reset());
  const { createWorkerHandler } = await import('../worker/index.mjs');
  const rpcs = [];
  const fetchFn = async (input, init = {}) => {
    const url = new URL(input.url || input);
    if (url.pathname.startsWith('/rest/v1/rpc/')) { rpcs.push({ rpc: url.pathname.slice(13), body: JSON.parse(init.body), raw: init.body }); return new Response('null'); }
    throw new Error('origin down');
  };
  let clock = Date.parse('2026-11-25T04:00:00Z');
  const handler = createWorkerHandler({ fetchFn, edgeCache: null, now: () => clock });
  const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_KEY: 'k' };
  const waits = [];
  const ctx = { waitUntil: p => waits.push(p) };
  const open = (path, headers = {}, method = 'GET') => handler.fetch(new Request(`https://cardseektcg.com${path}`, { method, headers: { 'cf-connecting-ip': '203.0.113.9', ...headers } }), env, ctx);
  await open('/?game=pokemon', { 'sec-fetch-dest': 'document', 'user-agent': 'Mozilla/5.0' });
  await open('/?card=pokemon-x-1', { 'user-agent': 'Googlebot/2.1' });
  await open('/?q=pikachu&utm_source=threads&utm_medium=social', { 'user-agent': 'Mozilla/5.0' });
  await open('/', { 'sec-fetch-dest': 'empty' });
  await open('/', {}, 'HEAD');
  clock += 10_000;
  await open('/', { 'user-agent': 'Mozilla/5.0' });
  mock.timers.tick(10_000);
  await Promise.all(waits);
  // 冷 isolate 第一次不立刻寫，避免搶鎖；滿 10 秒後的開啟把前面累積的次數一起寫出，fetch() 與 HEAD 不算
  assert.deepEqual(rpcs.map(r => [r.rpc, r.body.p_counts]), [['page_stats_add', { game: 1, bot: 1, search: 1, 'from-threads': 1, home: 1 }]]);
  assert.equal(rpcs[0].body.p_day, '2026-11-25');
  for (const r of rpcs) assert.doesNotMatch(r.raw, /203\.0\.113\.9|Mozilla|Googlebot/);

  // 之後沒有別的請求，這一筆也要自己寫出去；只有爬蟲時照舊等 10 分鐘
  rpcs.length = 0; waits.length = 0;
  await open('/?utm_source=instagram', { 'user-agent': 'Mozilla/5.0' });
  await open('/', { 'user-agent': 'Googlebot/2.1' });
  assert.equal(rpcs.length, 0);
  clock += 10_000; mock.timers.tick(10_000);
  await Promise.all(waits);
  assert.deepEqual(rpcs.map(r => r.body.p_counts), [{ home: 1, 'from-instagram': 1, bot: 1 }]);
  const pending = waits.length;
  await open('/', { 'user-agent': 'Googlebot/2.1' });
  assert.equal(waits.length, pending, '只有爬蟲時不排寫入');
});

test('read-api counts a card open only for ?open=1 from a person, on a cache hit too', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../providers/read-api.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(cached\) \{ recordCardOpen\(request, url, tail, ctx\); return cached; \}/);
  assert.match(src, /recordCardOpen\(request, url, card\.id, ctx\);/);
  assert.match(src, /url\.searchParams\.get\('open'\) !== '1' \|\| isBot\(/);
});

// SEO 查詢失敗時的外殼沒有 canonical：爬蟲收到會把系列／卡片頁判成重複（Search Console「使用者未選取標準網頁」），改給 503 請它稍後重抓
test('Worker answers crawlers with 503 Retry-After when series SEO cannot load, people still get the page', async () => {
  const { createWorkerHandler } = await import('../worker/index.mjs');
  const shell = '<!doctype html><title>好卡在 CardSeek</title>';
  const handler = createWorkerHandler({ fetchFn: async () => { throw new Error('db down'); }, edgeCache: null });
  const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_KEY: 'k', ASSETS: { fetch: async () => new Response(shell) } };
  const ctx = { waitUntil() {} };
  const open = ua => handler.fetch(new Request('https://cardseektcg.com/?game=onepiece&series=onepiece-official-eb-05', { headers: { 'user-agent': ua, 'cf-connecting-ip': '203.0.113.7' } }), env, ctx);
  const bot = await open('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)');
  assert.equal(bot.status, 503);
  assert.equal(bot.headers.get('retry-after'), '120');
  const person = await open('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  assert.equal(person.status, 200);
  assert.equal(await person.text(), shell);
});

// 2026-12-20：開頁 99% 是爬蟲；只有 bot 計數時每 10 分鐘才寫一次，有人開頁就照 10 秒寫。
test('Worker writes bot-only page counts at most every 10 minutes', async () => {
  const { createWorkerHandler } = await import('../worker/index.mjs');
  const rpcs = [];
  const fetchFn = async (input, init = {}) => {
    const url = new URL(input.url || input);
    if (url.pathname.startsWith('/rest/v1/rpc/')) { rpcs.push(JSON.parse(init.body).p_counts); return new Response('null'); }
    throw new Error('origin down');
  };
  let clock = Date.parse('2026-12-20T04:00:00Z');
  const handler = createWorkerHandler({ fetchFn, edgeCache: null, now: () => clock });
  const env = { SUPABASE_URL: 'https://db.example', SUPABASE_SERVICE_KEY: 'k' };
  const waits = [];
  const ctx = { waitUntil: p => waits.push(p) };
  const bot = () => handler.fetch(new Request('https://cardseektcg.com/?card=pokemon-x-1', { headers: { 'user-agent': 'Googlebot/2.1' } }), env, ctx);
  for (let i = 0; i < 5; i++) { clock += 60_000; await bot(); }
  await Promise.all(waits);
  assert.deepEqual(rpcs, [], '5 分鐘內只有爬蟲：不寫');
  clock += 6 * 60_000;
  await bot();
  await Promise.all(waits);
  assert.deepEqual(rpcs, [{ bot: 6 }], '滿 10 分鐘把累積的 bot 次數一次寫出');
  clock += 11_000;
  await handler.fetch(new Request('https://cardseektcg.com/?game=pokemon', { headers: { 'sec-fetch-dest': 'document', 'user-agent': 'Mozilla/5.0' } }), env, ctx);
  await Promise.all(waits);
  assert.deepEqual(rpcs.at(-1), { game: 1 }, '有人開頁照 10 秒規則寫');
});
