import test from 'node:test';
import assert from 'node:assert/strict';
import { parseFx, refreshFx, runPriceHealth } from '../providers/price-health.mjs';

const NOW = Date.parse('2026-12-22T01:00:00Z'); // 週二
const erApi = (eur = 1 / 35.3) => ({ ok: true, json: async () => ({ result: 'success', time_last_update_utc: 'Mon, 22 Dec 2026 00:02:31 +0000', rates: { JPY: 4.9, USD: 1 / 33.1, EUR: eur, KRW: 40 } }) });
const fakeDb = (stored, calls = []) => async (path, options = {}) => {
  calls.push([path, options.method || 'GET', options.body]);
  if (path.startsWith('/exchange_rates?select')) return stored;
  if (path === '/rpc/price_health_jumps') return [{ card_id: 'pokemon-x-1', provider: 'cardmarket', variant: 'holo', currency: 'EUR', from_date: '2026-12-19', from_amount: '10', to_date: '2026-12-21', to_amount: '30', change_percent: '200.0', name_en: 'Snorlax' }];
  if (path === '/rpc/price_health_staleness') return [{ provider: 'cardmarket', cards: 100, stale_7d: 6, latest: '2026-12-21' }];
  if (path === '/rpc/browse_index_upkeep_status') return { ok: true, note: '壓完', indexMib: 5.2 };
  if (path === '/rpc/price_health_sample') return [{ bucket: 'high', card_id: 'pokemon-x-2' }];
  return null;
};
const storedRows = [{ currency: 'EUR', rate_to_twd: 35.4, fetched_at: '2026-12-21T00:00:00Z' }, { currency: 'USD', rate_to_twd: 33, fetched_at: '2026-12-21T00:00:00Z' }, { currency: 'JPY', rate_to_twd: 0.205, fetched_at: '2026-12-21T00:00:00Z' }];

test('匯率換成 1 外幣多少台幣，缺主要幣別就丟錯', () => {
  assert.equal(parseFx({ result: 'success', rates: { JPY: 5, USD: 0.03, EUR: 0.025 } }).rates.EUR, 40);
  assert.throws(() => parseFx({ result: 'success', rates: { JPY: 5 } }), /FX_INCOMPLETE/);
});

test('正常就寫入當天匯率；7 天內跳超過 5% 就不寫', async () => {
  const calls = [];
  const saved = await refreshFx({ db: fakeDb(storedRows, calls), fetchFn: async () => erApi(), now: () => NOW });
  assert.equal(saved.status, 'saved');
  assert.equal(saved.rateDate, '2026-12-22');
  const post = calls.find(c => c[1] === 'POST');
  assert.ok(post[0].includes('on_conflict=currency,rate_date'));
  assert.deepEqual(JSON.parse(post[2]).map(r => r.currency).sort(), ['EUR', 'JPY', 'KRW', 'USD']);
  const jumpCalls = [];
  const jumped = await refreshFx({ db: fakeDb(storedRows, jumpCalls), fetchFn: async () => erApi(1 / 40), now: () => NOW });
  assert.equal(jumped.status, 'jump');
  assert.equal(jumped.currency, 'EUR');
  assert.equal(jumpCalls.some(c => c[1] === 'POST'), false);
});

test('鞋店價格落後 2 天或整批消失就算失敗；網站連不上只提醒', async () => {
  const run = snk => runPriceHealth({ db: fakeDb(storedRows), fetchFn: async url => url.includes('snkrdunk') ? snk : erApi(), now: () => NOW, log: { log() {} } });
  const reply = data => ({ ok: true, json: async () => ({ data }) });
  const fresh = await run(reply({ collectedAt: '2026-12-20' })), stale = await run(reply({ collectedAt: '2026-12-19' })), gone = await run(reply(null)), down = await run({ ok: false, status: 503 });
  assert.deepEqual([fresh.status, stale.status, stale.error, gone.status, down.status], ['completed', 'failed', 'SNKRDUNK_STALE', 'failed', 'completed']);
  assert.match(fresh.markdown, /最新收集日 2026-12-20/);
  assert.match(stale.markdown, /停在 2026-12-19/);
  assert.match(down.markdown, /查不到：HTTP 503/);
});

test('健檢摘要列出異常與停更；週一才抽查；匯率失敗算失敗', async () => {
  const quiet = { log() {} };
  const withSnk = fetchFn => async url => url.includes('snkrdunk') ? { ok: true, json: async () => ({ data: { collectedAt: '2026-12-21' } }) } : fetchFn(url);
  const ok = await runPriceHealth({ db: fakeDb(storedRows), fetchFn: withSnk(async () => erApi()), now: () => NOW, log: quiet });
  assert.equal(ok.status, 'completed');
  assert.match(ok.markdown, /Snorlax/);
  assert.match(ok.markdown, /\+200\.0%/);
  assert.match(ok.markdown, /\| cardmarket \| 100 \| 6（6%）/);
  assert.doesNotMatch(ok.markdown, /本週抽查/);
  const mondayFetch = async url => url.includes('er-api') ? erApi() : url.includes('cardmarket') ? { ok: true, json: async () => ({ createdAt: '2026-12-21', priceGuides: [{ idProduct: 9, trend: 10 }] }) } : { ok: true, json: async () => ({ data: { records: [{ market: 'Cardmarket', priceType: 'market', variant: 'holo', amount: 10.5, idProduct: 9 }] } }) };
  const monday = await runPriceHealth({ db: fakeDb(storedRows), fetchFn: mondayFetch, now: () => NOW - 86400000, log: quiet });
  assert.match(monday.markdown, /本週抽查 20 張[\s\S]*pokemon-x-2/);
  assert.match(monday.markdown, /1\/1 一致/);
  const down = await runPriceHealth({ db: fakeDb(storedRows), fetchFn: async () => ({ ok: false, status: 503 }), now: () => NOW, log: quiet });
  assert.equal(down.status, 'failed');
  assert.match(down.markdown, /抓匯率失敗：FX_503/);
});

test('Cardmarket 對照：一般版對 trend、reverse 對 trend-holo，差 10% 以內算一致', async () => {
  const { compareCardmarket } = await import('../providers/price-health.mjs');
  const guide = { priceGuides: [{ idProduct: 1, trend: 80.66, 'trend-holo': 19.29 }] };
  const rows = compareCardmarket([{ cardId: 'c', records: [
    { market: 'Cardmarket', priceType: 'market', variant: 'normal', amount: 80.66, idProduct: 1 },
    { market: 'Cardmarket', priceType: 'market', variant: 'reverse', amount: 80.66, idProduct: 1 },
    { market: 'Cardmarket', priceType: 'listing', variant: 'normal', amount: 40, idProduct: 1 },
    { market: 'TCGplayer', priceType: 'market', variant: 'holofoil', amount: 5, idProduct: 1 },
    { market: 'Cardmarket', priceType: 'market', variant: 'holo', amount: 3, idProduct: 2 }] }], guide);
  assert.deepEqual(rows.map(r => [r.variant, r.ok]), [['normal', true], ['reverse', false], ['holo', false]]);
  // reverse 自己有商品（不共用）時讀一般 trend
  const own = compareCardmarket([{ cardId: 'd', records: [{ market: 'Cardmarket', priceType: 'market', variant: 'reverse', amount: 0.35, idProduct: 5 }] }], { priceGuides: [{ idProduct: 5, trend: 0.35, 'trend-holo': 9 }] });
  assert.equal(own[0].ok, true);
  assert.equal(rows[2].source, null);
});

test('瀏覽索引每週整理：只有明確正常才算過，沒跑、失敗、沒有結果、讀不到都亮紅燈', async () => {
  const run = async upkeep => runPriceHealth({
    now: () => NOW,
    log: { log() {} },
    fetchFn: async url => url.includes('snkrdunk') ? { ok: true, json: async () => ({ data: { collectedAt: '2026-12-21' } }) } : erApi(),
    db: async (path, options) => path === '/rpc/browse_index_upkeep_status' ? upkeep() : fakeDb(storedRows)(path, options)
  });
  const good = await run(() => ({ ok: true, note: '壓完', indexMib: 5.2 }));
  assert.deepEqual([good.status, good.error], ['completed', undefined]);
  assert.match(good.markdown, /瀏覽索引每週整理：正常，索引 5\.2 MiB/);
  for (const bad of [
    () => ({ ok: false, note: '已放行，還沒有結果' }),
    () => ({ ok: false, note: '本週排程（2026-12-31 06:31 台北）沒有執行紀錄' }),
    () => ({ ok: null }),
    () => null,
    () => { throw new Error('404'); }
  ]) {
    const result = await run(bad);
    assert.deepEqual([result.status, result.error], ['failed', 'BROWSE_INDEX_UPKEEP']);
    assert.match(result.markdown, /要看一下/);
  }
});
