import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { DAILY_MAX, createPriceReports, summarizeReports, taipeiDay, validateReport } from '../providers/price-reports.mjs';
import { createWorkerHandler } from '../worker/index.mjs';
import { spawnTestServer } from './helpers/test-server.mjs';
import { memoryReports } from './helpers/price-reports-db.mjs';

const NOW = Date.UTC(2026, 11, 24, 17, 0, 0); // 台灣 12-25 01:00
const CARD = 'pokemon-official-tw-m2a-240';
const ENV = { SUPABASE2_URL: 'x', SUPABASE2_SERVICE_KEY: 'x', SUPABASE2_ANON_KEY: 'x' };
const rowsOf = (amounts, condition = 'NM') => amounts.map((amount_twd, i) => ({ account_hash: `a${i}`, condition, amount_twd, traded_on: '2026-12-01' }));
const first = amounts => summarizeReports(rowsOf(amounts)).conditions[0];
const api = (db, env = ENV) => createPriceReports({ getEnv: () => env, supabaseFetch: db.supabaseFetch, accountKey: async (_env, token) => (token.startsWith('user-') ? token : ''), now: () => NOW });
const as = user => `Bearer user-${user}-token`;
const save = (service, user, over = {}, action = 'save') => service.write({ action, authorizationHeader: user ? as(user) : undefined, readBody: async () => ({ cardId: CARD, condition: 'NM', amount: 9000, tradedOn: '2026-12-20', ...over }) });

test('門檻：不到 3 筆不給金額，3 筆給區間，5 筆才有中位數', () => {
  assert.deepEqual(first([9000, 100]), { condition: 'NM', level: 'few', count: 2 }, '不到 3 筆不回任何金額');
  assert.deepEqual(first([9000, 8000, 9500]), { condition: 'NM', level: 'range', count: 3, low: 8000, high: 9500 });
  assert.equal(first([1000, 1100, 1200, 1300]).median, undefined);
  assert.deepEqual(first([1000, 1100, 1200, 1300, 1500]), { condition: 'NM', level: 'main', count: 5, low: 1000, high: 1500, median: 1200 });
  assert.equal(first([1000, 1100, 1200, 1301, 1400, 1500]).median, 1251);
});

test('離譜的值不列入也不算人數；意見分歧就不顯示價格；品相分開算', () => {
  assert.deepEqual(first([1000, 1100, 9999999]), { condition: 'NM', level: 'few', count: 2 });
  assert.equal(first([1000, 1000, 1100, 1200, 1200, 1]).low, 1000);
  assert.deepEqual(first([100, 100, 100, 10000, 10000, 10000]), { condition: 'NM', level: 'split', count: 6 });
  assert.equal(first([100, 1000, 10000]).level, 'split');
  const mixed = summarizeReports([...rowsOf([1000, 1000]), ...rowsOf([1000, 1000], 'LP')], 'a0');
  assert.deepEqual(mixed.conditions.map(row => row.level), ['few', 'few']);
  assert.equal(mixed.mine.length, 2);
  assert.equal(summarizeReports(rowsOf([1000, 1100, 9999999]), 'a2').mine[0].excluded, true);
  assert.doesNotMatch(JSON.stringify(mixed), /account_hash|"a0"/);
});

test('驗證：金額要整數、日期在台灣的 90 天內、只收寶可夢與已知品相', () => {
  const ok = { cardId: CARD, condition: 'NM', amount: 1, tradedOn: '2026-12-25' };
  assert.ok(validateReport(ok, NOW), '台灣的今天');
  assert.ok(validateReport({ ...ok, tradedOn: taipeiDay(NOW, 90) }, NOW));
  for (const over of [{ amount: 0 }, { amount: 1.5 }, { amount: '9' }, { amount: 10000001 }, { tradedOn: '2026-12-26' }, { tradedOn: taipeiDay(NOW, 91) }, { tradedOn: '2026-11-31' }, { condition: 'SLAB' }, { condition: '' }, { cardId: 'onepiece-op01-001' }, { cardId: 5 }]) {
    assert.equal(validateReport({ ...ok, ...over }, NOW), false, JSON.stringify(over));
  }
});

test('寫入：要登入、只收台版、同帳號取代不重複、每日上限、只刪自己的', async () => {
  const db = memoryReports(), service = api(db);
  assert.equal((await save(service, '')).status, 401);
  assert.equal((await service.write({ action: 'save', authorizationHeader: 'Bearer expired-token', readBody: async () => ({ cardId: CARD, condition: 'NM', amount: 1, tradedOn: '2026-12-20' }) })).status, 401);
  assert.equal((await save(service, 1, { cardId: 'pokemon-tcgdex-ja-m2a-240' })).status, 400);
  assert.equal((await save(service, 1, { amount: -1 })).status, 400);
  assert.equal(db.rows.length, 0);
  for (const amount of [1, 2, 9100]) assert.equal((await save(service, 1, { amount })).status, 200);
  assert.deepEqual(db.rows.map(row => row.amount_twd), [9100], '同帳號同品相只留最新一筆');
  await save(service, 2);
  const last = await save(service, 3, { amount: 9500 });
  assert.deepEqual(last.body.data, { conditions: [{ condition: 'NM', level: 'range', count: 3, low: 9000, high: 9500 }], mine: [{ condition: 'NM', amount: 9500, tradedOn: '2026-12-20' }] });
  assert.deepEqual((await service.read({ cardId: CARD })).body.data.mine, []);
  assert.equal((await service.read({ cardId: CARD, authorizationHeader: as(1) })).body.data.mine[0].amount, 9100);
  const gone = await save(service, 1, {}, 'delete');
  assert.deepEqual(gone.body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }]);
  assert.equal(db.rows.length, 2);
  for (let i = 1; i < DAILY_MAX; i++) assert.equal((await save(service, 3, { cardId: `${CARD}-${i}` })).status, 200);
  assert.equal((await save(service, 3, { cardId: `${CARD}-x` })).status, 429);
});

test('功能未開放（沒設定或資料表還沒建立）回 data:null，畫面維持原樣', async () => {
  assert.equal((await api(memoryReports(), {}).read({ cardId: CARD })).body.data, null);
  const missing = api({ supabaseFetch: async () => { throw new Error('SUPABASE_404:PGRST205'); } });
  assert.deepEqual((await missing.read({ cardId: CARD })).body.data, null);
  const broken = api({ supabaseFetch: async () => { throw new Error('SUPABASE_500:secret'); } });
  const reply = await broken.read({ cardId: CARD });
  assert.equal(reply.status, 502);
  assert.doesNotMatch(JSON.stringify(reply), /secret/);
});

test('Node 與 Worker 路由一致，寫入有頻率限制', async () => {
  const app = await spawnTestServer({ label: 'price reports', env: { SUPABASE_URL: '', SUPABASE_SERVICE_KEY: '', SUPABASE2_URL: '', SUPABASE2_SERVICE_KEY: '', PRICE_SNAPSHOT_ENABLED: 'false', REPORT_RATE_LIMIT_PER_MINUTE: '3' } });
  const worker = createWorkerHandler({ fetchFn: async () => { throw new Error('offline'); } }), env = { REPORT_RATE_LIMIT_PER_MINUTE: '3' };
  try {
    for (const [path, init, status] of [
      [`/api/price-reports?card=${CARD}`, {}, 200],
      ['/api/price-reports?card=bad', {}, 400],
      ['/api/price-reports', { method: 'POST', body: '{}' }, 415],
      ['/api/price-reports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, 401],
      ['/api/price-reports/delete', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer sometoken123' }, body: '{}' }, 400],
      ['/api/price-reports', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }, 429]
    ]) {
      const [node, edge] = [await fetch(app.baseUrl + path, init), await worker.fetch(new Request(`https://cardseektcg.com${path}`, init), env)];
      assert.deepEqual([node.status, edge.status], [status, status], path);
      assert.deepEqual(await node.json(), await edge.json(), path);
    }
  } finally { await app.stop(); }
});

test('畫面：各門檻的文字、都標明玩家回報，且只掛在寶可夢台版', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const ctx = { CS: globalThis.CollectionStore, reportCondition: key => key, e: String, localPrice: n => `NT$ ${n}`, priceItems: String, t: (key, vars = {}) => key.replace(/\{(\w+)\}/g, (m, name) => vars[name] ?? m) };
  vm.runInNewContext(ui.slice(ui.indexOf('function playerPriceMarkup'), ui.indexOf('// 讀到回報後請頭條重畫')), ctx);
  const html = amounts => ctx.playerPriceMarkup(summarizeReports(rowsOf(amounts)));
  assert.match(html([]), /目前沒有台版價格[^]*回報我的成交價/);
  assert.match(html([9000]), /目前沒有台版價格[^]*NM：已有 1 筆回報，還不夠顯示價格/);
  assert.doesNotMatch(html([9000]), /9000/);
  assert.match(html([8000, 9000, 9500]), /台版玩家回報[^]*NT\$ 8000～[^]*NT\$ 9500[^]*近 90 天 3 筆[^]*未經查證/);
  assert.doesNotMatch(html([8000, 9000, 9500]), /中位數/);
  assert.match(html([8000, 9000, 9500, 9100, 9200]), /台版玩家回報<\/span><b class="dhp-amount">NT\$ 9100<[^]*近 90 天 5 筆的中位數/);
  assert.match(ui, /viewingRegion==='TW'&&gid==='pokemon'\?mountPlayerPrice\(/);
});
