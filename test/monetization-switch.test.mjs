import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createReadApi, withAffiliateUrls } from '../providers/read-api.mjs';

// 營利開關：MONETIZATION=on 時鑑定卡價格（限非商業）不打上游，eBay 帶 EPN campaign 並換成聯盟網址。
const ITEM = { itemId: 'v1|1|0', title: 'Pikachu 025/165 Pokemon Card', price: { value: '3.50', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/1', itemAffiliateWebUrl: 'https://www.ebay.com/itm/1?mkcid=1&campid=5338000000' };

function setup() {
  const calls = [];
  const fetchFn = async (input, init = {}) => {
    const url = String(input?.url || input);
    calls.push({ url, headers: init.headers || {} });
    if (url.includes('identity/v1/oauth2/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 7200 }), { status: 200 });
    if (url.includes('item_summary/search')) return new Response(JSON.stringify({ itemSummaries: [ITEM] }), { status: 200 });
    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  };
  const api = createReadApi({ env: {}, fetchFn, edgeCache: null });
  const get = async (apiKey, path, env) => (await (await api.handle(apiKey, new Request(`https://cardseektcg.com${path}`), new URL(`https://cardseektcg.com${path}`), null, env)).json()).data;
  return { calls, get };
}
const base = { EBAY_CLIENT_ID: 'id', EBAY_CLIENT_SECRET: 'secret', POKEMONPRICETRACKER_API_KEY: 'ppt' };

test('switch off: graded prices still query the upstream and eBay links stay plain', async () => {
  const { calls, get } = setup();
  await get('graded-prices', '/api/graded-prices?tcgPlayerId=123456', base);
  assert.ok(calls.some(c => c.url.includes('pokemonpricetracker')), 'graded upstream is called');
  const ebay = await get('ebay-listings', '/api/ebay-listings?name=Pikachu&number=025/165', { ...base, EPN_CAMPAIGN_ID: '5338000000' });
  assert.equal(ebay.items[0].itemWebUrl, 'https://www.ebay.com/itm/1');
  assert.equal(ebay.items[0].affiliate, undefined);
  assert.equal(calls.find(c => c.url.includes('item_summary')).headers['X-EBAY-C-ENDUSERCTX'], undefined);
});

test('switch on: graded prices are off and eBay uses the EPN affiliate url', async () => {
  const { calls, get } = setup();
  const env = { ...base, MONETIZATION: 'on', EPN_CAMPAIGN_ID: '5338000000' };
  assert.deepEqual(await get('graded-prices', '/api/graded-prices?tcgPlayerId=123456', env), { status: 'not-configured' });
  assert.equal(calls.some(c => c.url.includes('pokemonpricetracker')), false, 'no call to the non-commercial source');
  const ebay = await get('ebay-listings', '/api/ebay-listings?name=Pikachu&number=025/165', env);
  assert.equal(ebay.items[0].itemWebUrl, ITEM.itemAffiliateWebUrl);
  assert.equal(ebay.items[0].affiliate, true);
  assert.equal(calls.find(c => c.url.includes('item_summary')).headers['X-EBAY-C-ENDUSERCTX'], 'affiliateCampaignId=5338000000');
});

test('switch on without a valid campaign id keeps eBay links plain', async () => {
  const { calls, get } = setup();
  const ebay = await get('ebay-listings', '/api/ebay-listings?name=Pikachu&number=025/165', { ...base, MONETIZATION: 'on', EPN_CAMPAIGN_ID: 'abc' });
  assert.equal(ebay.items[0].affiliate, undefined);
  assert.equal(calls.find(c => c.url.includes('item_summary')).headers['X-EBAY-C-ENDUSERCTX'], undefined);
});

test('withAffiliateUrls only accepts eBay hosts', () => {
  const items = [{ itemId: 'a', itemWebUrl: 'https://www.ebay.com/itm/a' }, { itemId: 'b', itemWebUrl: 'https://www.ebay.com/itm/b' }];
  const out = withAffiliateUrls(items, { itemSummaries: [{ itemId: 'a', itemAffiliateWebUrl: 'https://evil.example/x' }, { itemId: 'b', itemAffiliateWebUrl: 'https://www.ebay.com/itm/b?campid=1' }] });
  assert.equal(out[0].itemWebUrl, 'https://www.ebay.com/itm/a');
  assert.equal(out[0].affiliate, undefined);
  assert.equal(out[1].affiliate, true);
});

test('the eBay block labels affiliate links and marks them sponsored', async () => {
  const sandbox = { window: {} };
  vm.runInNewContext(await readFile(new URL('../price-timeline.js', import.meta.url), 'utf8'), sandbox);
  const T = sandbox.window.PriceTimeline, item = { title: 'Pikachu', price: { value: '3.5', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/1' };
  const plain = T.ebayMarkup({ status: 'ok', items: [item] });
  assert.doesNotMatch(plain, /含聯盟連結|sponsored/);
  const aff = T.ebayMarkup({ status: 'ok', items: [{ ...item, affiliate: true }] });
  assert.match(aff, /含聯盟連結/);
  assert.match(aff, /rel="sponsored noopener noreferrer"/);
});

test('the TCG API job is skipped when monetization is on', async () => {
  const src = await readFile(new URL('../scripts/background-job.mjs', import.meta.url), 'utf8');
  assert.match(src, /job === 'tcgapi-pricing' && String\(env\.MONETIZATION/);
  assert.match(await readFile(new URL('../.github/workflows/background-jobs.yml', import.meta.url), 'utf8'), /MONETIZATION: \$\{\{ vars\.MONETIZATION \}\}/);
});

test('eBay: parallel cards (id ending -p1) ask for alt-art listings, normal cards exclude them', async () => {
  const sandbox = { window: {} };
  vm.runInNewContext(await readFile(new URL('../price-timeline.js', import.meta.url), 'utf8'), sandbox);
  const T = sandbox.window.PriceTimeline;
  assert.match(T.ebayQueryString({ id: 'onepiece-official-op01-025-p1', nameEn: 'Roronoa Zoro', officialCardNumber: 'OP01-025' }), /&alt=1$/);
  assert.doesNotMatch(T.ebayQueryString({ id: 'onepiece-official-op01-025', nameEn: 'Roronoa Zoro', officialCardNumber: 'OP01-025' }), /alt=/);
  const { get } = (() => {
    const fetchFn = async input => {
      const url = String(input?.url || input);
      if (url.includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 7200 }), { status: 200 });
      return new Response(JSON.stringify({ itemSummaries: [
        { itemId: '1', title: 'Roronoa Zoro OP01-025 Super Rare', price: { value: '5', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/1' },
        { itemId: '2', title: 'Roronoa Zoro OP01-025 Alt Art Parallel', price: { value: '160', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/2' }
      ] }), { status: 200 });
    };
    const api = createReadApi({ env: {}, fetchFn, edgeCache: null });
    return { get: async path => (await (await api.handle('ebay-listings', new Request(`https://cardseektcg.com${path}`), new URL(`https://cardseektcg.com${path}`), null, base)).json()).data };
  })();
  assert.deepEqual((await get('/api/ebay-listings?name=Roronoa%20Zoro&number=OP01-025')).items.map(i => i.itemId), ['1']);
  assert.deepEqual((await get('/api/ebay-listings?name=Roronoa%20Zoro&number=OP01-025&alt=1')).items.map(i => i.itemId), ['2']);
});

test('ADR 0063: tiers=1 runs three eBay searches, returns four tiers and is cached separately', async () => {
  const { calls, get } = setup();
  const ebay = await get('ebay-listings', '/api/ebay-listings?name=Pikachu&number=025/165&tiers=1', base);
  const searches = calls.filter(c => c.url.includes('item_summary'));
  assert.equal(searches.length, 3);
  assert.ok(searches.every(c => c.url.includes('sort=price')));
  assert.deepEqual(Object.keys(ebay.tiers).sort(), ['bgs10', 'lp', 'nm', 'psa10']);
  assert.equal(ebay.tiers.nm[0].itemId, ITEM.itemId);
  assert.deepEqual(ebay.tiers.psa10, []);
  await get('ebay-listings', '/api/ebay-listings?name=Pikachu&number=025/165&tiers=1', base);
  assert.equal(calls.filter(c => c.url.includes('item_summary')).length, 3, 'second call is served from cache');
});

test('ADR 0063: one failed tier search leaves that tier null, keeps the others and is not cached', async () => {
  let searches = 0;
  const fetchFn = async input => {
    const url = String(input?.url || input);
    if (url.includes('oauth2/token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 7200 }), { status: 200 });
    if (url.includes('item_summary/search')) { searches++; return url.includes('2750') ? new Response('{}', { status: 500 }) : new Response(JSON.stringify({ itemSummaries: [ITEM] }), { status: 200 }); }
    return new Response('{"data":[]}', { status: 200 });
  };
  const api = createReadApi({ env: {}, fetchFn, edgeCache: null });
  const path = '/api/ebay-listings?name=Pikachu&number=025/165&tiers=1';
  const get = async () => (await (await api.handle('ebay-listings', new Request(`https://cardseektcg.com${path}`), new URL(`https://cardseektcg.com${path}`), null, base)).json()).data;
  const data = await get();
  assert.equal(data.tiers.psa10, null);
  assert.equal(data.tiers.bgs10, null);
  assert.equal(data.tiers.nm[0].itemId, ITEM.itemId);
  await get();
  assert.equal(searches, 6, 'partial result is not cached');
});
