import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';
import { createWorkerHandler, KV_KEYS } from '../worker/index.mjs';
import { createYgoProDeckClient, yugiohPasscode } from '../providers/ygoprodeck.mjs';
import { createSnapshotGenerator, sitemapCardsKvKey } from '../providers/kv-snapshots.mjs';
import { runSnapshotBuild } from '../scripts/build-kv-snapshots.mjs';

function makeMockEdgeCache() {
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

function makeMockKv(initial = {}) {
  const store = new Map(Object.entries(initial));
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

function makeMockCtx() {
  const pending = [];
  return {
    waitUntil(p) { pending.push(Promise.resolve(p)); },
    async flush() { await Promise.all(pending); pending.length = 0; }
  };
}

test('S3: graded-prices 補 Edge Cache、no-sales 不寫 KV、配額節流且不破壞 MONETIZATION/not-configured', async () => {
  let clock = Date.UTC(2026, 11, 2, 8, 0, 0);
  const { kv, puts } = makeMockKv();
  const edgeCache = makeMockEdgeCache();
  const ctx = makeMockCtx();
  let upstreamHits = 0;

  const fetchFn = async input => {
    const url = String(input?.url || input);
    if (url.includes('open.er-api.com')) {
      return new Response(JSON.stringify({ result: 'success', rates: { JPY: 4.5, USD: 0.03125, EUR: 0.028 } }), { status: 200 });
    }
    if (url.includes('pokemonpricetracker')) {
      upstreamHits++;
      if (url.includes('tcgPlayerId=100001')) {
        return new Response(JSON.stringify({ data: { tcgPlayerId: '100001', name: 'NoSales', setName: 'S1', ebay: { salesByGrade: {} } } }), { status: 200 });
      }
      return new Response(JSON.stringify({
        data: {
          tcgPlayerId: new URL(url).searchParams.get('tcgPlayerId'),
          name: 'Pikachu',
          setName: 'Base',
          ebay: { updatedAt: '2026-12-02T00:00:00Z', salesByGrade: { psa10: { medianPrice: 80, count: 3, minPrice: 70, maxPrice: 90 } } }
        }
      }), { status: 200 });
    }
    throw new Error(`unexpected fetch: ${url}`);
  };

  const env = { SNAPSHOT_KV: kv, POKEMONPRICETRACKER_API_KEY: 'key', GRADED_DAILY_LOOKUPS: '60' };
  const api = createReadApi({ env, fetchFn, edgeCache, now: () => clock });
  const call = async (path, runtimeEnv = env) => {
    const res = await api.handle('graded-prices', new Request(`https://cardseektcg.com${path}`), new URL(`https://cardseektcg.com${path}`), ctx, runtimeEnv);
    await ctx.flush();
    return (await res.json()).data;
  };

  // 1) no-sales 不寫 gradedCache KV，只寫首筆配額
  const noSales = await call('/api/graded-prices?tcgPlayerId=100001');
  assert.equal(noSales.status, 'no-sales');
  assert.equal(puts.filter(p => p.key.startsWith(KV_KEYS.gradedCachePrefix)).length, 0);
  assert.equal(puts.filter(p => p.key === KV_KEYS.gradedQuota).length, 1);

  // 2) 新 isolate 共用 Edge Cache：第二次查 100001 直接命中 Edge Cache，不打上游、不寫 KV
  const api2 = createReadApi({ env, fetchFn, edgeCache, now: () => clock });
  const resEdge = await api2.handle('graded-prices', new Request('https://cardseektcg.com/api/graded-prices?tcgPlayerId=100001'), new URL('https://cardseektcg.com/api/graded-prices?tcgPlayerId=100001'), ctx, env);
  await ctx.flush();
  assert.equal((await resEdge.json()).data.status, 'no-sales');
  assert.equal(upstreamHits, 1, '應命中 Edge Cache');

  // 3) 連續查 49 張不同卡（第 2..50 次）：配額不應每次寫 KV
  for (let i = 2; i <= 50; i++) {
    const d = await call(`/api/graded-prices?tcgPlayerId=${200000 + i}`);
    assert.equal(d.status, 'ok');
  }
  assert.equal(puts.filter(p => p.key === KV_KEYS.gradedQuota).length, 1, '累計未滿 50 次且未滿 30 分鐘不重寫配額');

  // 第 51 次（距離上次寫入滿 50 次）觸發寫入
  const d11 = await call('/api/graded-prices?tcgPlayerId=200051');
  assert.equal(d11.status, 'ok');
  assert.equal(puts.filter(p => p.key === KV_KEYS.gradedQuota).length, 2, '每累計 50 次寫入一次配額');

  // 4) MONETIZATION=on 與未設定 key 仍直接回 not-configured，不讀 Edge Cache
  const mon = await call('/api/graded-prices?tcgPlayerId=100001', { ...env, MONETIZATION: 'on' });
  assert.equal(mon.status, 'not-configured');
  const noKey = await call('/api/graded-prices?tcgPlayerId=100001', { SNAPSHOT_KV: kv });
  assert.equal(noKey.status, 'not-configured');
});

test('S3: ebay-listings 冷 isolate 從 KV 既有配額起算不放大寫入，達上限仍擋下', async () => {
  let clock = Date.UTC(2026, 11, 2, 8, 0, 0);
  const today = new Date(clock + 8 * 3600e3).toISOString().slice(0, 10);
  const { kv, puts } = makeMockKv({
    [KV_KEYS.ebayQuota]: JSON.stringify({ day: today, used: 15 }),
    [KV_KEYS.ebayToken]: JSON.stringify({ value: 'tok', expiresAt: clock + 3600_000 })
  });
  const ctx = makeMockCtx();
  const fetchFn = async () => new Response(JSON.stringify({ itemSummaries: [] }), { status: 200 });
  const env = { SNAPSHOT_KV: kv, EBAY_CLIENT_ID: 'cid', EBAY_CLIENT_SECRET: 'csec', EBAY_DAILY_LOOKUPS: '18' };
  const api = createReadApi({ env, fetchFn, edgeCache: null, now: () => clock });
  const call = async num => {
    const u = `https://cardseektcg.com/api/ebay-listings?name=Pikachu&number=${num}/165`;
    const res = await api.handle('ebay-listings', new Request(u), new URL(u), ctx, env);
    await ctx.flush();
    return (await res.json()).data;
  };

  // used 16, 17 不寫 KV（距離同步值 15 不足 50 次且未滿 30 分鐘）
  assert.equal((await call('001')).status, 'no-match');
  assert.equal((await call('002')).status, 'no-match');
  assert.equal(puts.filter(p => p.key === KV_KEYS.ebayQuota).length, 0);

  // used 18 達上限，立刻寫 KV 並讓下一筆回 limited
  assert.equal((await call('003')).status, 'no-match');
  assert.equal(puts.filter(p => p.key === KV_KEYS.ebayQuota).length, 1);
  const limited = await call('004');
  assert.equal(limited.status, 'limited');
  assert.equal(limited.limited, true);
});

test('KV 配額：cost=3 第一筆寫 KV；雙 isolate 交錯不倒退；token 已存在不重寫', async () => {
  const clock = Date.UTC(2026, 11, 2, 8, 0, 0);
  const today = new Date(clock + 8 * 3600e3).toISOString().slice(0, 10);
  const { kv, store, puts } = makeMockKv();
  const ctx = makeMockCtx();
  let tokenCalls = 0;
  let releaseToken;
  const tokenGate = new Promise(resolve => { releaseToken = resolve; });
  const fetchFn = async input => {
    const url = String(input?.url || input);
    if (url.includes('oauth2/token')) {
      tokenCalls++;
      if (tokenCalls === 2) await tokenGate;
      return new Response(JSON.stringify({ access_token: `tok-${tokenCalls}`, expires_in: 7200 }), { status: 200 });
    }
    return new Response(JSON.stringify({ itemSummaries: [] }), { status: 200 });
  };
  const env = { SNAPSHOT_KV: kv, EBAY_CLIENT_ID: 'cid', EBAY_CLIENT_SECRET: 'csec', EBAY_DAILY_LOOKUPS: '200' };

  // 1) cost=3 (tiers=1) 第一筆就會寫 KV，且雙冷 isolate 並行拿 token 時第二個看到 KV 已有 token 不覆寫
  const iso1 = createReadApi({ env, fetchFn, edgeCache: null, now: () => clock });
  const iso2 = createReadApi({ env, fetchFn, edgeCache: null, now: () => clock });
  const callIso = async (api, num, tiers = false) => {
    const u = `https://cardseektcg.com/api/ebay-listings?name=Pikachu&number=${num}/165${tiers ? '&tiers=1' : ''}`;
    const res = await api.handle('ebay-listings', new Request(u), new URL(u), ctx, env);
    await ctx.flush();
    return (await res.json()).data;
  };

  const p1 = callIso(iso1, '001', true);
  // 讓 iso2 先讀完空白 KV 再卡在 tokenGate，等 iso1 寫完 KV 後再醒來檢查寫前先讀
  const p2 = iso2.handle('ebay-listings', new Request('https://cardseektcg.com/api/ebay-listings?name=Pikachu&number=002/165&tiers=1'), new URL('https://cardseektcg.com/api/ebay-listings?name=Pikachu&number=002/165&tiers=1'), ctx, env);
  await p1;
  assert.equal(JSON.parse(store.get(KV_KEYS.ebayQuota)).used, 3, 'cost=3 第一筆就應寫入 KV');
  assert.equal(puts.filter(p => p.key === KV_KEYS.ebayToken).length, 1);

  releaseToken();
  await p2;
  await ctx.flush();
  assert.equal(puts.filter(p => p.key === KV_KEYS.ebayToken).length, 1, 'KV 已有未過期 token 時不重複寫入');

  // 2) 兩個 isolate 交錯：iso3 讀到 KV 後累積未寫的增量，期間外部/另一 isolate 已把 KV 推高，iso3 寫入時不把 KV 倒退回較小值
  const iso3 = createReadApi({ env, fetchFn, edgeCache: null, now: () => clock });
  store.set(KV_KEYS.ebayQuota, JSON.stringify({ day: today, used: 6 }));
  await callIso(iso3, '003', false); // used 6 -> 7 (lastWriteUsed=6)
  store.set(KV_KEYS.ebayQuota, JSON.stringify({ day: today, used: 60 }));
  for (let i = 4; i <= 52; i++) await callIso(iso3, String(i).padStart(3, '0'), false); // 累積 +50 次觸發寫入
  assert.equal(JSON.parse(store.get(KV_KEYS.ebayQuota)).used, 110, 'KV 值由 60 加上本地增量 50 成 110，不倒退');
});

test('S4: getTwdRates 與 ebayPending 單飛去重，sync-status 與 /?card= SEO 命中 Edge Cache', async () => {
  let fxCalls = 0;
  let ebaySearchCalls = 0;
  let syncStatusCalls = 0;
  let seoCardCalls = 0;
  let resolveFx;
  let resolveEbay;
  const fxGate = new Promise(r => { resolveFx = r; });
  const ebayGate = new Promise(r => { resolveEbay = r; });
  const edgeCache = makeMockEdgeCache();
  const ctx = makeMockCtx();
  const clock = Date.UTC(2026, 11, 2, 8, 0, 0);

  const fetchFn = async input => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'open.er-api.com') {
      fxCalls++;
      await fxGate;
      return new Response(JSON.stringify({ result: 'success', rates: { JPY: 4.6, USD: 0.03125, EUR: 0.028 } }), { status: 200 });
    }
    if (url.hostname === 'api.ebay.com' && url.pathname.includes('oauth2/token')) {
      return new Response(JSON.stringify({ access_token: 'tok', expires_in: 7200 }), { status: 200 });
    }
    if (url.hostname === 'api.ebay.com' && url.pathname.includes('item_summary/search')) {
      ebaySearchCalls++;
      await ebayGate;
      return new Response(JSON.stringify({ itemSummaries: [] }), { status: 200 });
    }
    if (url.pathname.endsWith('/catalog_sync_runs')) {
      syncStatusCalls++;
      return new Response(JSON.stringify([{ provider: 'pokemontcg', status: 'completed' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/tcg_cards')) {
      seoCardCalls++;
      return new Response(JSON.stringify([{ id: 'pokemon-sv8a-217', canonicalId: 'pokemon-sv8a-217', game: 'pokemon', seriesId: 'sv8a-jp', officialCardNumber: '217/187', rarity: 'SAR', nameZh: '月亮伊布ex', nameJa: 'ブラッキーex', nameEn: 'Umbreon ex' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/tcg_games')) return new Response(JSON.stringify([{ id: 'pokemon', name_zh: '寶可夢', name_en: 'Pokemon' }]), { status: 200 });
    if (url.pathname.endsWith('/tcg_series')) return new Response(JSON.stringify([{ id: 'sv8a-jp', game_id: 'pokemon', official_code: 'SV8a', name_zh: '太晶慶典ex', region: 'JP' }]), { status: 200 });
    return new Response(JSON.stringify([]), { status: 200 });
  };

  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret',
    EBAY_CLIENT_ID: 'cid',
    EBAY_CLIENT_SECRET: 'csec'
  };

  // 1) getTwdRates 併發單飛（透過 /api/exchange-rates 同時打 5 次）
  const api = createReadApi({ env, fetchFn, edgeCache: null, now: () => clock });
  const fxPromises = Array.from({ length: 5 }, () =>
    api.handle('exchange-rates', new Request('https://cardseektcg.com/api/exchange-rates'), new URL('https://cardseektcg.com/api/exchange-rates'), ctx, env)
  );
  await new Promise(r => setTimeout(r, 15));
  resolveFx();
  const fxResults = await Promise.all(fxPromises);
  assert.equal(fxResults.every(r => r.status === 200), true);
  assert.equal(fxCalls, 1, '併發呼叫 getTwdRates 只應打一次匯率來源');

  // 2) ebayPending 併發單飛（含 joinInFlight）
  const ebayPromises = Array.from({ length: 4 }, () =>
    api.handle('ebay-listings', new Request('https://cardseektcg.com/api/ebay-listings?name=Pikachu&number=025/165'), new URL('https://cardseektcg.com/api/ebay-listings?name=Pikachu&number=025/165'), ctx, env)
  );
  await new Promise(r => setTimeout(r, 15));
  resolveEbay();
  const ebayResults = await Promise.all(ebayPromises);
  assert.equal(ebayResults.every(r => r.status === 200), true);
  assert.equal(ebaySearchCalls, 1, '併發查同一張卡的 eBay 只應打一次上游');

  // 3) GET /api/catalog/sync-status 寫入 Edge Cache，新 isolate 命中
  const apiA = createReadApi({ env, fetchFn, edgeCache, now: () => clock });
  const s1 = await apiA.handle('catalog-sync-status', new Request('https://cardseektcg.com/api/catalog/sync-status'), new URL('https://cardseektcg.com/api/catalog/sync-status'), ctx, env);
  await ctx.flush();
  assert.equal(s1.status, 200);
  const apiB = createReadApi({ env, fetchFn, edgeCache, now: () => clock });
  const s2 = await apiB.handle('catalog-sync-status', new Request('https://cardseektcg.com/api/catalog/sync-status'), new URL('https://cardseektcg.com/api/catalog/sync-status'), ctx, env);
  assert.equal(s2.status, 200);
  assert.equal(syncStatusCalls, 1, '第二次應命中 Edge Cache');

  // 4) /?card= SEO 寫入 Edge Cache，新 isolate 命中不查 DB
  const html = '<!doctype html><html><head><title>CardSeek</title></head><body></body></html>';
  const assets = { async fetch() { return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }); } };
  const envSeo = { ...env, ASSETS: assets };
  // sec-fetch-dest 不是 document：不算開頁，ctx 不會多等 10 秒的統計寫入
  const seoRequest = () => new Request('https://cardseektcg.com/?card=pokemon-sv8a-217', { headers: { 'sec-fetch-dest': 'empty' } });
  const w1 = createWorkerHandler({ fetchFn, edgeCache, now: () => clock });
  const rSeo1 = await w1.fetch(seoRequest(), envSeo, ctx);
  await ctx.flush();
  assert.equal(rSeo1.status, 200);
  assert.match(await rSeo1.text(), /月亮伊布ex/);
  const callsAfterFirstSeo = seoCardCalls;
  assert.ok(callsAfterFirstSeo >= 1);

  const w2 = createWorkerHandler({ fetchFn, edgeCache, now: () => clock });
  const rSeo2 = await w2.fetch(seoRequest(), envSeo, ctx);
  assert.equal(rSeo2.status, 200);
  assert.match(await rSeo2.text(), /月亮伊布ex/);
  assert.equal(seoCardCalls, callsAfterFirstSeo, '新 isolate 應命中 SEO Edge Cache，不再查 DB');
});

test('D1: 遊戲王即時市價優先 id=<passcode> 精確查詢，無密碼退回 name=<英文名>，並保留 24 小時快取', async () => {
  let clock = Date.UTC(2026, 11, 2, 8, 0, 0);
  const seenUrls = [];
  const fakeFetch = async input => {
    const u = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
    seenUrls.push(u.toString());
    if (u.searchParams.get('id') === '46986414') {
      return new Response(JSON.stringify({
        data: [{
          id: 46986414,
          name: 'Dark Magician',
          card_sets: [{ set_name: 'Legend of Blue Eyes', set_code: 'LOB-005', set_rarity: 'Ultra Rare', set_price: '42.50' }],
          card_prices: [{ tcgplayer_price: '1.25', cardmarket_price: '0.90' }]
        }]
      }), { status: 200 });
    }
    if (u.searchParams.get('name') === 'Trap Hole') {
      return new Response(JSON.stringify({
        data: [{
          id: 4206964,
          name: 'Trap Hole',
          card_sets: [{ set_name: 'Legend of Blue Eyes', set_code: 'LOB-058', set_rarity: 'Super Rare', set_price: '3.20' }],
          card_prices: [{ tcgplayer_price: '0.50', cardmarket_price: '0.40' }]
        }]
      }), { status: 200 });
    }
    return new Response(JSON.stringify({ error: 'No card matching your query was found in the database.' }), { status: 400 });
  };

  // 1) createYgoProDeckClient id 與 name 模式與 24h 快取
  const client = createYgoProDeckClient({ fetchFn: fakeFetch, now: () => clock });
  const byId1 = await client('46986414', { mode: 'id' });
  assert.equal(byId1.length, 1);
  assert.equal(byId1[0].name, 'Dark Magician');
  assert.equal(seenUrls.length, 1);
  assert.ok(seenUrls[0].includes('id=46986414'));
  assert.ok(!seenUrls[0].includes('fname='));
  assert.ok(!seenUrls[0].includes('num='));

  // 23 小時後仍命中快取
  clock += 23 * 3600 * 1000;
  const byId2 = await client('46986414', { mode: 'id' });
  assert.equal(byId2[0].providerCardId, '46986414');
  assert.equal(seenUrls.length, 1, '24 小時內應命中快取');

  // 超過 24 小時後重查
  clock += 2 * 3600 * 1000;
  await client('46986414', { mode: 'id' });
  assert.equal(seenUrls.length, 2, '超過 24 小時應重新查詢');

  // name 模式精確查
  const byName = await client('Trap Hole', { mode: 'name' });
  assert.equal(byName[0].name, 'Trap Hole');
  assert.ok(seenUrls[2].includes('name=Trap+Hole'));
  assert.ok(!seenUrls[2].includes('fname='));

  // yugiohPasscode 擷取順序
  assert.equal(yugiohPasscode({ id: 'yugioh-ygoprodeck-46986414', providerId: '46986414' }), '46986414');
  assert.equal(yugiohPasscode({ id: 'yugioh-custom-1', officialCardNumber: '89631139' }), '89631139');
  assert.equal(yugiohPasscode({ id: 'yugioh-custom-1', officialCardNumber: 'LOB-058' }), null);

  // 2) read-api 整合：有密碼走 id=、無密碼退回 name=
  const apiUrls = [];
  const apiFetch = async input => {
    const u = input instanceof URL ? input : new URL(typeof input === 'string' ? input : input.url);
    if (u.hostname === 'db.ygoprodeck.com') {
      apiUrls.push(u.toString());
      return fakeFetch(u);
    }
    if (u.hostname === 'open.er-api.com') {
      return new Response(JSON.stringify({ result: 'success', rates: { JPY: 4.5, USD: 0.03125, EUR: 0.028 } }), { status: 200 });
    }
    if (u.pathname.endsWith('/tcg_cards')) {
      const or = u.searchParams.get('or') || '';
      if (or.includes('yugioh-ygoprodeck-46986414')) {
        return new Response(JSON.stringify([{ id: 'yugioh-ygoprodeck-46986414', canonicalId: 'yugioh-ygoprodeck-46986414', game: 'yugioh', officialCardNumber: '46986414', nameEn: 'Dark Magician', rarity: 'Ultra Rare' }]), { status: 200 });
      }
      if (or.includes('yugioh-nonpass-traphole')) {
        return new Response(JSON.stringify([{ id: 'yugioh-nonpass-traphole', canonicalId: 'yugioh-nonpass-traphole', game: 'yugioh', officialCardNumber: 'LOB-058', nameEn: 'Trap Hole', rarity: 'Super Rare' }]), { status: 200 });
      }
    }
    if (u.pathname.endsWith('/tcg_printings')) {
      const cid = u.searchParams.get('card_id') || '';
      if (cid.includes('yugioh-ygoprodeck-46986414')) {
        return new Response(JSON.stringify([{ id: 'p1', cardId: 'yugioh-ygoprodeck-46986414', region: 'US', localSetCode: 'LOB', localCardNumber: 'LOB-005', rarity: 'Ultra Rare' }]), { status: 200 });
      }
      if (cid.includes('yugioh-nonpass-traphole')) {
        return new Response(JSON.stringify([{ id: 'p2', cardId: 'yugioh-nonpass-traphole', region: 'US', localSetCode: 'LOB', localCardNumber: 'LOB-058', rarity: 'Super Rare' }]), { status: 200 });
      }
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
  const env = {
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret',
    SUPABASE2_URL: 'https://ip2.example.test',
    SUPABASE2_SERVICE_KEY: 'secret2'
  };
  const api = createReadApi({ env, fetchFn: apiFetch, edgeCache: null, now: () => clock });
  const ctx = makeMockCtx();

  const resId = await api.handle('card-market', new Request('https://cardseektcg.com/api/cards/yugioh-ygoprodeck-46986414/market'), new URL('https://cardseektcg.com/api/cards/yugioh-ygoprodeck-46986414/market'), ctx, env, 'yugioh-ygoprodeck-46986414');
  assert.equal(resId.status, 200);
  const bodyId = await resId.json();
  assert.equal(bodyId.data.records.some(r => r.provider === 'ygoprodeck' && r.amount === 42.5), true);
  assert.equal(bodyId.data.records.find(r => r.provider === 'ygoprodeck').observedAt, new Date(clock).toISOString());
  assert.ok(apiUrls[0].includes('id=46986414'));

  clock += 60 * 60 * 1000;
  const resName = await api.handle('card-market', new Request('https://cardseektcg.com/api/cards/yugioh-nonpass-traphole/market'), new URL('https://cardseektcg.com/api/cards/yugioh-nonpass-traphole/market'), ctx, env, 'yugioh-nonpass-traphole');
  assert.equal(resName.status, 200);
  const bodyName = await resName.json();
  assert.equal(bodyName.data.records.some(r => r.provider === 'ygoprodeck' && r.amount === 3.2), true);
  assert.equal(bodyName.data.records.find(r => r.provider === 'ygoprodeck').observedAt, new Date(clock).toISOString());
  assert.ok(apiUrls[1].includes('name=Trap+Hole'));
});

test('O4: sitemap 先寫 series 與 cards-1..N 最後才寫 sitemapIndex，且第二庫啟用時濾掉主庫殘留 SECOND_DB_GAMES', async () => {
  const pushedKeys = [];
  const fakeFetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.hostname === 'api.cloudflare.com' && init.method === 'PUT') {
      const key = decodeURIComponent(url.pathname.split('/values/')[1]);
      pushedKeys.push(key);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    }
    const isIp2 = url.hostname === 'ip2.example.test';
    if (url.pathname.endsWith('/rpc/sitemap_card_groups')) {
      if (isIp2) {
        return new Response(JSON.stringify([
          ['yugioh-ygoprodeck-46986414', 'yugioh', '2026-12-01'],
          ['union-arena-ua58-001', 'union-arena', '2026-12-01']
        ]), { status: 200 });
      }
      // 主庫故意混入已刪除的舊遊戲王與 UA 殘留列
      return new Response(JSON.stringify([
        ['pokemon-sv8a-217', 'pokemon', '2026-12-01'],
        ['yugioh-ygoprodeck-101402001', 'yugioh', '2026-11-01'],
        ['union-arena-stale-999', 'union-arena', '2026-11-01']
      ]), { status: 200 });
    }
    if (url.pathname.endsWith('/tcg_series')) {
      if (isIp2) {
        return new Response(JSON.stringify([
          { id: 'yugioh-ygoprodeck-lob', game_id: 'yugioh', region: 'US', official_code: 'LOB', name_en: 'LOB', updated_at: '2026-12-01T00:00:00Z' }
        ]), { status: 200 });
      }
      return new Response(JSON.stringify([
        { id: 'sv8a-jp', game_id: 'pokemon', region: 'JP', official_code: 'SV8a', name_zh: '太晶慶典ex', updated_at: '2026-12-01T00:00:00Z' },
        { id: 'yugioh-stale-series', game_id: 'yugioh', region: 'US', official_code: 'OLD', name_en: 'OLD', updated_at: '2026-11-01T00:00:00Z' },
        { id: 'ua-stale-series', game_id: 'union-arena', region: 'JP', official_code: 'UA00', name_ja: 'OLD', updated_at: '2026-11-01T00:00:00Z' }
      ]), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };

  const env = {
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'secret',
    SUPABASE2_URL: 'https://ip2.example.test',
    SUPABASE2_SERVICE_KEY: 'secret2',
    CF_ACCOUNT_ID: 'acc',
    CF_KV_NAMESPACE_ID: 'ns',
    CF_API_TOKEN: 'tok',
    SITEMAP_URLS_PER_FILE: '2'
  };

  // 1) 驗證過濾主庫殘留 SECOND_DB_GAMES（cards 與 series）
  const gen = createSnapshotGenerator({ env, fetchFn: fakeFetch, now: () => Date.UTC(2026, 11, 2, 8, 0, 0) });
  const snap = await gen.computeSitemapsSnapshot();
  assert.equal(snap.cardCount, 3, '只應保留主庫 pokemon + 二庫 yugioh/union-arena 共 3 張');
  const allCardsXml = snap.cards.join('\n');
  assert.ok(allCardsXml.includes('pokemon-sv8a-217'));
  assert.ok(allCardsXml.includes('yugioh-ygoprodeck-46986414'));
  assert.ok(allCardsXml.includes('union-arena-ua58-001'));
  assert.ok(!allCardsXml.includes('yugioh-ygoprodeck-101402001'), '主庫殘留 yugioh 卡不應進入 sitemap');
  assert.ok(!allCardsXml.includes('union-arena-stale-999'), '主庫殘留 union-arena 卡不應進入 sitemap');
  assert.ok(snap.series.includes('sv8a-jp'));
  assert.ok(snap.series.includes('yugioh-ygoprodeck-lob'));
  assert.ok(!snap.series.includes('yugioh-stale-series'), '主庫殘留 yugioh 系列不應進入 sitemap');
  assert.ok(!snap.series.includes('ua-stale-series'), '主庫殘留 union-arena 系列不應進入 sitemap');

  // 2) 驗證推送順序：series -> cards-1 -> cards-2 -> sitemapIndex（index 最後寫）
  await runSnapshotBuild({ env, fetchFn: fakeFetch, targets: ['sitemaps'], push: true, log: {} });
  assert.deepEqual(pushedKeys, [
    KV_KEYS.sitemapSeries,
    sitemapCardsKvKey(1),
    sitemapCardsKvKey(2),
    KV_KEYS.sitemapIndex
  ]);
});

test('kv-snapshots 匯率：exchange_rates 超過 36 小時改用即時匯率（不寫回資料庫），新的就照表', async () => {
  const env = { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'secret' };
  const NOW = Date.UTC(2026, 11, 9, 8, 0, 0);
  const run = async fetchedAt => {
    const calls = [];
    const fakeFetch = async (input, init) => {
      const url = String(input?.url || input);
      calls.push([init?.method || 'GET', url]);
      if (url.includes('/exchange_rates')) return new Response(JSON.stringify([{ currency: 'USD', rate_to_twd: 30, fetched_at: fetchedAt }]), { status: 200 });
      if (url.startsWith('https://open.er-api.com/')) return new Response(JSON.stringify({ result: 'success', rates: { TWD: 1, USD: 0.03125, CNY: 0.2 } }), { status: 200 });
      return new Response('[]', { status: 200 });
    };
    const rates = await createSnapshotGenerator({ env, fetchFn: fakeFetch, now: () => NOW }).loadRates();
    return { rates, calls };
  };
  const stale = await run('2026-12-03T04:27:58Z');
  assert.equal(stale.rates.USD, 32);
  assert.equal(stale.rates.CNY, 5);
  assert.equal(stale.calls.some(([method]) => method !== 'GET'), false, '不寫資料庫');
  const fresh = await run(new Date(NOW - 3600e3).toISOString());
  assert.equal(fresh.rates.USD, 30);
  assert.equal(fresh.calls.some(([, url]) => url.includes('er-api')), false);
});
