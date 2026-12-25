import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { DAILY_MAX, createPriceReports, summarizeReports, taipeiDay, taipeiDayStartIso, validateReport } from '../providers/price-reports.mjs';
import { createAuthSyncController } from '../providers/auth-sync.mjs';
import { runModerationCli } from '../scripts/moderate-price-reports.mjs';
import { createWorkerHandler } from '../worker/index.mjs';
import { spawnTestServer } from './helpers/test-server.mjs';
import { memoryReports } from './helpers/price-reports-db.mjs';

const NOW = Date.UTC(2026, 11, 24, 17, 0, 0); // 台灣 12-25 01:00
const YESTERDAY_ISO = new Date(Date.UTC(2026, 11, 23, 12, 0, 0)).toISOString(); // 台灣 12-23 20:00
const CARD = 'pokemon-official-tw-m2a-240';
const ENV = { SUPABASE2_URL: 'x', SUPABASE2_SERVICE_KEY: 'x', SUPABASE2_ANON_KEY: 'x' };
const hashOf = n => `${String(n).padStart(12, '0')}${'a'.repeat(52)}`;
const rowsOf = (amounts, condition = 'NM', updatedAt = YESTERDAY_ISO) => amounts.map((amount_twd, i) => ({
  account_hash: hashOf(i + 1), condition, amount_twd, traded_on: '2026-12-01', updated_at: updatedAt
}));
const first = amounts => summarizeReports(rowsOf(amounts), '', { nowMs: NOW }).conditions[0];
const makeApi = (db, { env = ENV, now = () => NOW } = {}) => createPriceReports({
  getEnv: () => env,
  supabaseFetch: db.supabaseFetch,
  accountKey: async (_env, token) => {
    const m = /^user-(\d+)-token$/.exec(token);
    return m ? hashOf(m[1]) : '';
  },
  now
});
const as = user => `Bearer user-${user}-token`;
const save = (service, user, over = {}, action = 'save') => service.write({
  action,
  authorizationHeader: user ? as(user) : undefined,
  readBody: async () => ({ cardId: CARD, condition: 'NM', amount: 9000, tradedOn: '2026-12-20', ...over })
});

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
  const mixed = summarizeReports([...rowsOf([1000, 1000]), ...rowsOf([1000, 1000], 'LP')], hashOf(1), { nowMs: NOW });
  assert.deepEqual(mixed.conditions.map(row => row.level), ['few', 'few']);
  assert.equal(mixed.mine.length, 2);
  assert.equal(summarizeReports(rowsOf([1000, 1100, 9999999]), hashOf(3), { nowMs: NOW }).mine[0].excluded, true);
  assert.doesNotMatch(JSON.stringify(mixed), new RegExp(`account_hash|${hashOf(1)}`));
});

test('驗證：金額要整數、日期在台灣的 90 天內、只收寶可夢與已知品相', () => {
  const ok = { cardId: CARD, condition: 'NM', amount: 1, tradedOn: '2026-12-25' };
  assert.ok(validateReport(ok, NOW), '台灣的今天');
  assert.ok(validateReport({ ...ok, tradedOn: taipeiDay(NOW, 90) }, NOW));
  for (const over of [{ amount: 0 }, { amount: 1.5 }, { amount: '9' }, { amount: 10000001 }, { tradedOn: '2026-12-26' }, { tradedOn: taipeiDay(NOW, 91) }, { tradedOn: '2026-11-31' }, { condition: 'SLAB' }, { condition: '' }, { cardId: 'onepiece-op01-001' }, { cardId: 5 }]) {
    assert.equal(validateReport({ ...ok, ...over }, NOW), false, JSON.stringify(over));
  }
});

test('每日更新：台灣時間換日前後一分鐘（23:59 → 00:00 → 00:01）邊界與當天待計入狀態', async () => {
  const beforeMidnight = Date.UTC(2026, 11, 24, 15, 59, 0); // 台灣 2026-12-24 23:59:00
  const exactMidnight = Date.UTC(2026, 11, 24, 16, 0, 0);  // 台灣 2026-12-25 00:00:00
  const afterMidnight = Date.UTC(2026, 11, 24, 16, 1, 0);  // 台灣 2026-12-25 00:01:00
  assert.equal(taipeiDayStartIso(beforeMidnight), '2026-12-23T16:00:00.000Z');
  assert.equal(taipeiDayStartIso(exactMidnight), '2026-12-24T16:00:00.000Z');
  assert.equal(taipeiDayStartIso(afterMidnight), '2026-12-24T16:00:00.000Z');

  let clock = beforeMidnight;
  const db = memoryReports([
    { account_hash: hashOf(1), card_id: CARD, condition: 'NM', amount_twd: 8800, traded_on: '2026-12-10', updated_at: '2026-12-20T00:00:00.000Z' },
    { account_hash: hashOf(2), card_id: CARD, condition: 'NM', amount_twd: 9200, traded_on: '2026-12-12', updated_at: '2026-12-20T00:00:00.000Z' }
  ]);
  const service = makeApi(db, { now: () => clock });

  // 23:59 送出第 3 筆：當天不計入公開統計，但本人看得到自己的回報且標記 pending
  const submitted = await save(service, 3, { amount: 9500, tradedOn: '2026-12-24' });
  assert.equal(submitted.status, 200);
  assert.deepEqual(submitted.body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }]);
  assert.deepEqual(submitted.body.data.mine, [{ condition: 'NM', amount: 9500, tradedOn: '2026-12-24', pending: true }]);
  assert.deepEqual((await service.read({ cardId: CARD })).body.data, { conditions: [{ condition: 'NM', level: 'few', count: 2 }], mine: [] });

  // 台灣 00:00 整：前一分鐘送出的第 3 筆立刻計入，變成 3 筆區間
  clock = exactMidnight;
  const atMidnight = await service.read({ cardId: CARD, authorizationHeader: as(3) });
  assert.deepEqual(atMidnight.body.data.conditions, [{ condition: 'NM', level: 'range', count: 3, low: 8800, high: 9500 }]);
  assert.deepEqual(atMidnight.body.data.mine, [{ condition: 'NM', amount: 9500, tradedOn: '2026-12-24' }]);

  // 台灣 00:00 整送出的第 4 筆：屬於新的一天，00:01 仍不計入，要等明天
  await save(service, 4, { amount: 9100, tradedOn: '2026-12-25' });
  clock = afterMidnight;
  const at0001 = await service.read({ cardId: CARD, authorizationHeader: as(4) });
  assert.deepEqual(at0001.body.data.conditions, [{ condition: 'NM', level: 'range', count: 3, low: 8800, high: 9500 }]);
  assert.deepEqual(at0001.body.data.mine, [{ condition: 'NM', amount: 9100, tradedOn: '2026-12-25', pending: true }]);
});

test('修改回報防試探：同一天反覆修改不影響當日公開統計，隔天 00:00 才生效；刪除立即移除', async () => {
  let clock = Date.UTC(2026, 11, 24, 18, 0, 0); // 台灣 12-25 02:00
  const db = memoryReports([
    { account_hash: hashOf(1), card_id: CARD, condition: 'NM', amount_twd: 8000, traded_on: '2026-12-10', updated_at: YESTERDAY_ISO },
    { account_hash: hashOf(2), card_id: CARD, condition: 'NM', amount_twd: 9000, traded_on: '2026-12-11', updated_at: YESTERDAY_ISO },
    { account_hash: hashOf(3), card_id: CARD, condition: 'NM', amount_twd: 9500, traded_on: '2026-12-12', updated_at: YESTERDAY_ISO }
  ]);
  const service = makeApi(db, { now: () => clock });
  assert.deepEqual((await service.read({ cardId: CARD })).body.data.conditions, [{ condition: 'NM', level: 'range', count: 3, low: 8000, high: 9500 }]);

  // 同一天反覆改 4 次金額試探價格：第 1 次修改後舊值退出，後續改動完全不會改變當日公開結果
  for (const probe of [1000, 5000, 12000, 9100]) {
    const reply = await save(service, 1, { amount: probe });
    assert.equal(reply.status, 200);
    assert.deepEqual(reply.body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }]);
    assert.deepEqual(reply.body.data.mine, [{ condition: 'NM', amount: probe, tradedOn: '2026-12-20', pending: true }]);
  }

  // 隔天台灣 00:00：最後一次修改的 9100 生效
  clock = Date.UTC(2026, 11, 25, 16, 0, 0); // 台灣 12-26 00:00
  assert.deepEqual((await service.read({ cardId: CARD })).body.data.conditions, [{ condition: 'NM', level: 'range', count: 3, low: 9000, high: 9500 }]);

  // 使用者刪除回報：立即從公開統計與 mine 移除
  const gone = await save(service, 1, {}, 'delete');
  assert.deepEqual(gone.body.data, { conditions: [{ condition: 'NM', level: 'few', count: 2 }], mine: [] });
});

test('寫入：要登入、只收台版、同帳號取代不重複、每日上限、只刪自己的', async () => {
  let clock = Date.UTC(2026, 11, 23, 12, 0, 0);
  const db = memoryReports(), service = makeApi(db, { now: () => clock });
  assert.equal((await save(service, '')).status, 401);
  assert.equal((await service.write({ action: 'save', authorizationHeader: 'Bearer expired-token', readBody: async () => ({ cardId: CARD, condition: 'NM', amount: 1, tradedOn: '2026-12-20' }) })).status, 401);
  assert.equal((await save(service, 1, { cardId: 'pokemon-tcgdex-ja-m2a-240' })).status, 400);
  assert.equal((await save(service, 1, { amount: -1 })).status, 400);
  assert.equal(db.rows.length, 0);
  for (const amount of [1, 2, 9100]) assert.equal((await save(service, 1, { amount })).status, 200);
  assert.deepEqual(db.rows.map(row => row.amount_twd), [9100], '同帳號同品相只留最新一筆');
  await save(service, 2);
  await save(service, 3, { amount: 9500 });
  // 跨到隔天後 3 筆生效
  clock = NOW;
  const pub = await service.read({ cardId: CARD, authorizationHeader: as(3) });
  assert.deepEqual(pub.body.data, { conditions: [{ condition: 'NM', level: 'range', count: 3, low: 9000, high: 9500 }], mine: [{ condition: 'NM', amount: 9500, tradedOn: '2026-12-20' }] });
  assert.deepEqual((await service.read({ cardId: CARD })).body.data.mine, []);
  assert.equal((await service.read({ cardId: CARD, authorizationHeader: as(1) })).body.data.mine[0].amount, 9100);
  const gone = await save(service, 1, {}, 'delete');
  assert.deepEqual(gone.body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }]);
  assert.equal(db.rows.length, 2);
  for (let i = 1; i <= DAILY_MAX; i++) assert.equal((await save(service, 3, { cardId: `${CARD}-${i}` })).status, 200);
  assert.equal((await save(service, 3, { cardId: `${CARD}-x` })).status, 429);
});

test('站長隱藏命令列：列出 12 碼帳號代碼與異常標記、隱藏涵蓋同卡全品況、回報已刪時明確報錯、取消隱藏可還原', async () => {
  let clock = NOW;
  const db = memoryReports([
    { account_hash: hashOf(1), card_id: CARD, condition: 'NM', amount_twd: 8800, traded_on: '2026-12-10', updated_at: YESTERDAY_ISO },
    { account_hash: hashOf(2), card_id: CARD, condition: 'NM', amount_twd: 9200, traded_on: '2026-12-11', updated_at: YESTERDAY_ISO },
    { account_hash: hashOf(3), card_id: CARD, condition: 'NM', amount_twd: 9500, traded_on: '2026-12-12', updated_at: YESTERDAY_ISO },
    { account_hash: hashOf(4), card_id: CARD, condition: 'NM', amount_twd: 99000, traded_on: '2026-12-13', updated_at: YESTERDAY_ISO },
    { account_hash: hashOf(4), card_id: `${CARD}-other`, condition: 'NM', amount_twd: 500, traded_on: '2026-12-13', updated_at: YESTERDAY_ISO }
  ]);
  const service = makeApi(db, { now: () => clock });
  const cli = args => runModerationCli(args, { supabaseFetch: db.supabaseFetch, now: () => clock });

  // 1. 列出近期回報：顯示 12 碼帳號代碼、標出離群值與帳號回報數，且不出現完整 64 碼雜湊或 email
  const listed = await cli(['list', '--days', '30']);
  assert.match(listed.output, /000000000004 \| 2 \| \[異常/);
  assert.doesNotMatch(listed.output, new RegExp(hashOf(4)));
  assert.doesNotMatch(listed.output, /@/);

  // 2. 隱藏帳號 3 對該卡的所有品況（不需 --condition）：立即從公開統計移除（3 筆變 2 筆），且本人 API 看不到任何隱藏欄位
  const hidden = await cli(['hide', '--card', CARD, '--account', '000000000003', '--reason', '疑似灌價']);
  assert.match(hidden.output, /已隱藏.*000000000003/);
  assert.doesNotMatch(hidden.output, new RegExp(hashOf(3)));
  const afterHide = await service.read({ cardId: CARD, authorizationHeader: as(3) });
  assert.deepEqual(afterHide.body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }]);
  assert.deepEqual(afterHide.body.data.mine, [{ condition: 'NM', amount: 9500, tradedOn: '2026-12-12' }]);
  assert.doesNotMatch(JSON.stringify(afterHide.body), /hidden|疑似灌價/);

  // 3. 被隱藏的帳號修改、或刪除後重報同一張卡（含改報其他品況 LP），即使跨到隔天也不會恢復計入
  await save(service, 3, { amount: 9100 });
  clock += 86400000;
  assert.deepEqual((await service.read({ cardId: CARD })).body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }]);
  await save(service, 3, {}, 'delete');
  await save(service, 3, { amount: 9050 });
  await save(service, 3, { condition: 'LP', amount: 7000 });
  clock += 86400000;
  const afterOtherCond = await service.read({ cardId: CARD });
  assert.deepEqual(afterOtherCond.body.data.conditions, [{ condition: 'NM', level: 'few', count: 2 }], '同卡改報其他品況（LP）同樣不計入');

  // 4. 對方先刪掉回報時，無法僅憑 12 碼代碼隱藏，工具需明確說明原因而不是默默失敗
  await assert.rejects(
    () => cli(['hide', '--card', CARD, '--account', '999999999999']),
    /找不到帳號代碼 999999999999.*可能已先刪除/
  );

  // 5. 站長取消隱藏後（不需 --condition），該帳號對該卡的 NM 與 LP 回報皆恢復計入
  const unhidden = await cli(['unhide', '--card', CARD, '--account', '000000000003']);
  assert.match(unhidden.output, /已取消隱藏.*000000000003/);
  const restored = await service.read({ cardId: CARD });
  assert.deepEqual(restored.body.data.conditions.find(c => c.condition === 'NM'), {
    condition: 'NM', level: 'range', count: 3, low: 8800, high: 9200
  });
  assert.ok(restored.body.data.conditions.some(c => c.condition === 'LP' && c.count === 1));
});

test('刪除雲端資料（Google 登入）時一併刪除該帳號的玩家回報，不刪別人也不刪隱藏紀錄', async () => {
  const deletedPaths = [];
  const controller = createAuthSyncController({
    getEnv: () => ENV,
    fetchFn: async () => new Response(JSON.stringify({ id: '11111111-2222-3333-4444-555555555555' }), { status: 200, headers: { 'content-type': 'application/json' } }),
    supabaseFetch: async (path, opts) => {
      deletedPaths.push({ path, method: opts.method, db: opts.db });
      return null;
    }
  });
  const reply = await controller.handleSync({
    action: 'delete',
    authorizationHeader: 'Bearer valid-google-access-token',
    readBody: async () => ({})
  });
  assert.equal(reply.status, 200);
  assert.equal(deletedPaths.length, 2);
  assert.match(deletedPaths[0].path, /^\/collection_sync\?sync_key_hash=eq\.[0-9a-f]{64}$/);
  assert.match(deletedPaths[1].path, /^\/user_price_reports\?account_hash=eq\.[0-9a-f]{64}$/);
  assert.equal(deletedPaths[0].path.slice(-64), deletedPaths[1].path.slice(-64), '兩張表使用同一把帳號雜湊鍵');
  assert.ok(deletedPaths.every(call => call.method === 'DELETE' && call.db === 'ip2'));
});

test('migration 草稿：權限隔離、同卡全品況隱藏表、雙表 180 天清理與刪帳號觸發器例外保護', async () => {
  const sql = (await readFile(new URL('../supabase/ip2/20261224200000_user_price_reports.sql', import.meta.url), 'utf8')).replace(/--[^\n]*/g, '');
  for (const table of ['user_price_reports', 'user_price_report_hidden']) {
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
    assert.match(sql, new RegExp(`revoke all on public\\.${table} from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant select, insert, update, delete on public\\.${table} to service_role`));
  }
  assert.match(sql, /constraint user_price_report_hidden_pkey primary key \(account_hash, card_id\)/);
  assert.doesNotMatch(sql, /create policy/i, '不設任何 RLS policy，匿名與一般登入者無法直接讀寫');
  assert.match(sql, /create or replace function public\.user_price_reports_purge_stale\(\)/);
  assert.match(sql, /delete from public\.user_price_reports where traded_on < current_date - 180/);
  assert.match(sql, /delete from public\.user_price_report_hidden where hidden_at < now\(\) - interval '180 days'/);
  assert.match(sql, /revoke all on function public\.user_price_reports_purge_stale\(\) from public, anon, authenticated/);
  assert.match(sql, /cron\.schedule\('user-price-reports-purge', '\d+ \d+ \* \* \*', 'select public\.user_price_reports_purge_stale\(\)'\)/);
  assert.match(sql, /create or replace function public\.user_price_reports_on_auth_user_delete\(\)/);
  assert.match(sql, /exception when others then\s+raise warning/i, '刪帳號觸發器要有例外保護，避免阻斷刪帳號');
  assert.match(sql, /after delete on auth\.users/);
  assert.match(sql, /revoke all on function public\.user_price_reports_on_auth_user_delete\(\) from public, anon, authenticated/);
});

test('功能未開放（沒設定或資料表還沒建立）回 data:null，畫面維持原樣', async () => {
  assert.equal((await makeApi(memoryReports(), { env: {} }).read({ cardId: CARD })).body.data, null);
  const missing = makeApi({ supabaseFetch: async () => { throw new Error('SUPABASE_404:PGRST205'); } });
  assert.deepEqual((await missing.read({ cardId: CARD })).body.data, null);
  const broken = makeApi({ supabaseFetch: async () => { throw new Error('SUPABASE_500:secret'); } });
  const reply = await broken.read({ cardId: CARD });
  assert.equal(reply.status, 502);
  assert.doesNotMatch(JSON.stringify(reply), /secret/);
});

test('Node 與 Worker 路由一致，寫入有頻率限制，隱藏管理端點不對外開放', async () => {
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
    const hideInit = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
    assert.deepEqual([
      (await fetch(`${app.baseUrl}/api/price-reports/hide`, hideInit)).status,
      (await worker.fetch(new Request('https://cardseektcg.com/api/price-reports/hide', hideInit), env)).status
    ], [404, 404]);
  } finally { await app.stop(); }
});

test('畫面：各門檻的文字、隔日計入提示、都標明玩家回報，且只掛在寶可夢台版', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const ctx = { CS: globalThis.CollectionStore, reportCondition: key => key, e: String, localPrice: n => `NT$ ${n}`, priceItems: String, t: (key, vars = {}) => key.replace(/\{(\w+)\}/g, (m, name) => vars[name] ?? m) };
  vm.runInNewContext(ui.slice(ui.indexOf('function playerPriceMarkup'), ui.indexOf('// 讀到回報後請頭條重畫')), ctx);
  const html = amounts => ctx.playerPriceMarkup(summarizeReports(rowsOf(amounts), '', { nowMs: NOW }));
  assert.match(html([]), /目前沒有台版價格[^]*回報我的成交價/);
  assert.match(html([9000]), /目前沒有台版價格[^]*NM：已有 1 筆回報，還不夠顯示價格/);
  assert.doesNotMatch(html([9000]), /9000/);
  assert.match(html([8000, 9000, 9500]), /台版玩家回報[^]*NT\$ 8000～[^]*NT\$ 9500[^]*近 90 天 3 筆[^]*未經查證/);
  assert.doesNotMatch(html([8000, 9000, 9500]), /中位數/);
  assert.match(html([8000, 9000, 9500, 9100, 9200]), /台版玩家回報<\/span><b class="dhp-amount">NT\$ 9100<[^]*近 90 天 5 筆的中位數/);
  const todayPending = ctx.playerPriceMarkup(summarizeReports([
    ...rowsOf([8000, 9000]),
    { account_hash: hashOf(9), condition: 'NM', amount_twd: 9400, traded_on: '2026-12-25', updated_at: new Date(NOW).toISOString() }
  ], hashOf(9), { nowMs: NOW }));
  assert.match(todayPending, /已有 2 筆回報[^]*已收到你的回報，明天更新時計入/);
  assert.match(ui, /viewingRegion==='TW'&&gid==='pokemon'\?mountPlayerPrice\(/);
});

test('畫面順序：寶可夢台版滿 5 筆玩家回報先顯示後，晚到的鞋店價只更新日版版本鈕、不覆蓋台版玩家回報', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const makeSlot = (cardId, region) => ({
    dataset: { vsPrice: cardId, vsRegion: region },
    textContent: '',
    title: '',
    classes: new Set(),
    classList: {
      remove(c) { this._s.classes.delete(c); },
      toggle(c, on) { if (on) this._s.classes.add(c); else this._s.classes.delete(c); },
      _s: null
    }
  });
  const jpSlot = makeSlot('pokemon-jp-m2a-240', 'JP'); jpSlot.classList._s = jpSlot;
  const twSlot = makeSlot('pokemon-official-tw-m2a-240', 'TW'); twSlot.classList._s = twSlot;
  const box = { querySelectorAll: () => [jpSlot, twSlot] };

  let shopLoaded = false;
  const ctx = {
    cardGameId: c => c.game,
    REFERENCE_SOURCE_NAMES: {},
    shopIsMain: (region, gid) => region === 'JP' || (region === 'TW' && (gid === 'onepiece' || gid === 'dragonball-fw')),
    shopEst: id => (shopLoaded && id === 'pokemon-jp-m2a-240' ? 5621 : 0),
    shopText: n => `NT$ ${n.toLocaleString('en-US')}`,
    localPrice: n => `NT$ ${n.toLocaleString('en-US')}`,
    loadShopMain: () => { shopLoaded = true; return Promise.resolve(); },
    t: (key, vars = {}) => key.replace(/\{(\w+)\}/g, (m, name) => vars[name] ?? m)
  };
  vm.runInNewContext(ui.slice(ui.indexOf('function fillVersionPrices'), ui.indexOf('function versionPriceTable')), ctx);

  const card = { game: 'pokemon', printings: [{ cardId: 'pokemon-jp-m2a-240', region: 'JP' }, { cardId: 'pokemon-official-tw-m2a-240', region: 'TW' }] };
  const market = { versions: [] };

  // 1. 先跑初次 fillVersionPrices（鞋店價尚未載完）
  ctx.fillVersionPrices(box, market, card);
  assert.equal(jpSlot.textContent, '無價格');
  assert.equal(twSlot.textContent, '無價格');

  // 2. 玩家回報滿 5 筆先回來，台版版本鈕寫入玩家回報主價格並標記 dataset.player = '1'
  twSlot.textContent = '玩家回報 NT$ 9,100';
  twSlot.classList.remove('vs-none');
  twSlot.dataset.player = '1';

  // 3. 鞋店價晚到：refreshVersionPricesOnShopReady 更新日版版本鈕，且不可把台版玩家回報蓋回「無價格」
  await ctx.refreshVersionPricesOnShopReady(box, market, card, () => false);
  assert.equal(jpSlot.textContent, 'NT$ 5,621');
  assert.equal(jpSlot.classes.has('vs-none'), false);
  assert.equal(twSlot.textContent, '玩家回報 NT$ 9,100');
  assert.equal(twSlot.classes.has('vs-none'), false);
});

test('畫面共存：對應日版卡「暫不估價」時，寶可夢台版滿 5 筆玩家回報仍為主價格，日版行顯示「日版：暫不估價」且兩者互不蓋掉', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const makeSlot = (cardId, region) => ({
    dataset: { vsPrice: cardId, vsRegion: region },
    textContent: '',
    title: '',
    classes: new Set(),
    classList: {
      add(c) { this._s.classes.add(c); },
      remove(c) { this._s.classes.delete(c); },
      toggle(c, on) { if (on) this._s.classes.add(c); else this._s.classes.delete(c); },
      _s: null
    }
  });
  const jpSlot = makeSlot('pokemon-jp-m2a-240', 'JP'); jpSlot.classList._s = jpSlot;
  const twSlot = makeSlot('pokemon-official-tw-m2a-240', 'TW'); twSlot.classList._s = twSlot;
  const box = { querySelectorAll: () => [jpSlot, twSlot] };

  const ctx = {
    CS: globalThis.CollectionStore,
    cardGameId: c => c.game,
    REFERENCE_SOURCE_NAMES: {},
    unsharedRecords: () => [],
    rn: r => (r === 'JP' ? '日版' : r === 'TW' ? '台版' : r),
    e: String,
    reportCondition: key => key,
    priceItems: String,
    shopIsMain: (region, gid) => region === 'JP' || (region === 'TW' && (gid === 'onepiece' || gid === 'dragonball-fw')),
    shopBlocked: id => id === 'pokemon-jp-m2a-240',
    shopEst: () => 0,
    shopText: n => `NT$ ${n.toLocaleString('en-US')}`,
    localPrice: n => `NT$ ${n.toLocaleString('en-US')}`,
    loadShopMain: () => Promise.resolve(),
    t: (key, vars = {}) => key.replace(/\{(\w+)\}/g, (m, name) => vars[name] ?? m)
  };
  vm.runInNewContext(ui.slice(ui.indexOf('function jpReferenceForTw'), ui.indexOf('function detailHeadlineMarkup')), ctx);
  vm.runInNewContext(ui.slice(ui.indexOf('function detailHeadlineMarkup'), ui.indexOf('function syncWallCardPrice')), ctx);
  vm.runInNewContext(ui.slice(ui.indexOf('function fillVersionPrices'), ui.indexOf('function versionPriceTable')), ctx);
  vm.runInNewContext(ui.slice(ui.indexOf('function playerPriceMarkup'), ui.indexOf('// 讀到回報後請頭條重畫')), ctx);

  const card = { game: 'pokemon', printings: [{ cardId: 'pokemon-jp-m2a-240', region: 'JP' }, { cardId: 'pokemon-official-tw-m2a-240', region: 'TW' }] };
  const market = { versions: [] };

  // 1. 頭條：日版暫不估價 → detailHeadlineMarkup 產生 .dhp-empty + 「日版：暫不估價」，替換 .dhp-empty 後兩者同時存在
  const jpRef = ctx.jpReferenceForTw(card, market, { noEstimate: true });
  assert.equal(jpRef?.kind, 'blocked');
  const baseHeadline = ctx.detailHeadlineMarkup({ primary: null, viewingRegion: 'TW', jpReference: jpRef });
  assert.match(baseHeadline, /<p class="dhp-empty">目前沒有台版價格<\/p>/);
  assert.match(baseHeadline, /日版：暫不估價/);
  const fiveReports = summarizeReports(rowsOf([8000, 9000, 9500, 9100, 9200]), '', { nowMs: NOW });
  const paintedHeadline = baseHeadline.replace(/<p class="dhp-empty">[^<]*<\/p>/, ctx.playerPriceMarkup(fiveReports));
  assert.match(paintedHeadline, /台版玩家回報<\/span><b class="dhp-amount">NT\$ 9,100<[^]*近 90 天 5 筆的中位數/);
  assert.match(paintedHeadline, /日版：暫不估價/);

  // 2. 左欄版本鈕：台版已寫入玩家回報主價格後，晚到鞋店回報日版「暫不估價」時，日版標暫不估價、台版維持玩家回報
  twSlot.textContent = '玩家回報 NT$ 9,100';
  twSlot.classList.remove('vs-none');
  twSlot.dataset.player = '1';
  await ctx.refreshVersionPricesOnShopReady(box, market, card, () => false);
  assert.equal(jpSlot.textContent, '暫不估價');
  assert.equal(jpSlot.classes.has('vs-none'), true);
  assert.equal(twSlot.textContent, '玩家回報 NT$ 9,100');
  assert.equal(twSlot.classes.has('vs-none'), false);
});
