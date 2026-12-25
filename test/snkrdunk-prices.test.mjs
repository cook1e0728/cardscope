import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createReadApi } from '../providers/read-api.mjs';
import { SNKRDUNK_MAIN_KEY, SNKRDUNK_RANK_KEY, isSingleSaleAskDrop, snkrdunkKvKey, snkrdunkMain, snkrdunkPrice, snkrdunkRank } from '../providers/snkrdunk-prices.mjs';

const NOW = Date.parse('2026-12-23T00:00:00Z');
const saved = { collectedAt: '2026-12-22', cards: { a: { item: 886017, a: 15222, psa10: 36000 }, b: { item: 1, a: null, psa10: null }, c: { item: 2, a: '<b>', psa10: 5 }, d: { item: 'x', a: 1 } } };

test('只回資料正確的卡；原型鍵、壞格式、兩個價格都沒有時回 null', () => {
  assert.deepEqual(snkrdunkPrice(saved, 'a', NOW), { item: 886017, a: 15222, psa10: 36000, collectedAt: '2026-12-22' });
  assert.deepEqual(snkrdunkPrice(saved, 'c', NOW), { item: 2, a: null, psa10: 5, collectedAt: '2026-12-22' });
  for (const id of ['b', 'd', 'zzz', '__proto__', 'constructor']) assert.equal(snkrdunkPrice(saved, id, NOW), null, id);
  for (const bad of [null, {}, { cards: [] }, { ...saved, collectedAt: '昨天' }]) assert.equal(snkrdunkPrice(bad, 'a', NOW), null);
  assert.ok(snkrdunkPrice(saved, 'a', Date.parse('2026-12-29T00:00:00Z')), '第 7 天還在');
  assert.equal(snkrdunkPrice(saved, 'a', Date.parse('2026-12-29T00:00:01Z')), null, '超過 7 天');
});

test('分包的算法和站長電腦的 publish_site.py 一樣；排行過期就不給', () => {
  assert.deepEqual(['pokemon-official-ja-s12a-211', 'yugioh-ygoprodeck-10000'].map(snkrdunkKvKey), ['snkrdunk-prices:v2:0', 'snkrdunk-prices:v2:7']);
  const rank = { collectedAt: '2026-12-22', games: {} };
  assert.deepEqual(snkrdunkRank(rank, NOW), rank);
  for (const bad of [null, {}, { ...rank, collectedAt: '2026-12-10' }, { ...rank, games: null }]) assert.equal(snkrdunkRank(bad, NOW), null);
});

test('行情頁排行：全部遊戲合併後重新排名，只取前幾名', async () => {
  const sandbox = { window: {} };
  vm.runInNewContext(await readFile(new URL('../price-movers.js', import.meta.url), 'utf8'), sandbox);
  const games = { pokemon: { ratio: [{ id: 'a', times: 5 }, { id: 'b', times: 2 }] }, yugioh: { ratio: [{ id: 'c', times: 3 }] } };
  const ids = (...args) => Array.from(sandbox.window.ShopRank.shopRows(games, ...args), row => row.id);
  assert.deepEqual(ids('all', 'ratio', 2), ['a', 'c']);
  assert.deepEqual(ids('yugioh', 'ratio'), ['c']);
  assert.deepEqual(ids('all', 'up'), []);
  const up = { pokemon: { up: [{ id: 'a', grade: 'a', to: 9999, pct: 9 }, { id: 'b', grade: 'psa10', to: 10000, pct: 8 }, { id: 'c', grade: 'psa10', to: 50000, pct: 7 }], ratio: [{ id: 'r', times: 2 }] } };
  const pick = (kind, options) => Array.from(sandbox.window.ShopRank.shopRows(up, 'all', kind, 10, options), row => row.id);
  assert.deepEqual([pick('up', { grade: 'psa10' }), pick('up', { band: 'low' }), pick('up', { grade: 'psa10', band: 'mid' }), pick('up', { band: 'top' })], [['b', 'c'], ['a'], ['b'], ['c']]);
  assert.deepEqual(pick('ratio', { grade: 'a', band: 'top' }), ['r'], '倍數一列有兩種等級，不套用這兩項篩選');
});

test('輪流重查：有 at 的卡用自己的收集日期，過期只影響那張', () => {
  const row = { item: 1, a: 100, psa10: null }, cards = { today: row, older: { ...row, at: '2026-12-18' }, gone: { ...row, at: '2026-12-10' }, odd: { ...row, at: '<b>' } };
  const dates = Object.keys(cards).map(id => snkrdunkPrice({ ...saved, cards }, id, NOW)?.collectedAt);
  assert.deepEqual(dates, ['2026-12-22', '2026-12-18', undefined, undefined]);
});

test('遊戲王一頁多版本：逐項驗證，壞的那項拿掉，全壞就回 null', () => {
  const good = { no: 'YAC1-JP073', rarity: '25th SE', note: 'manga-mono', item: 9, a: 9000, psa10: null };
  const versions = [good, { ...good, note: '<img>' }, { ...good, no: '"><b>' }, { ...good, rarity: '<b>' }, { ...good, item: 0 }, { ...good, a: null }, null, 5];
  const cards = { y: { versions }, bad: { versions: versions.slice(1) }, odd: { versions: 'x' } };
  assert.deepEqual(snkrdunkPrice({ ...saved, cards }, 'y', NOW), { versions: [good], collectedAt: '2026-12-22' });
  for (const id of ['bad', 'odd']) assert.equal(snkrdunkPrice({ ...saved, cards }, id, NOW), null, id);
});

test('初版（1ED）、鏡面版另外放：逐項驗證，不混進主價格；只有其他印刷也要給，主價格過期不影響它們', () => {
  const ed = { note: '1ed', item: 7, a: 40000, psa10: null, at: '2026-12-21' }, clean = { note: '1ed', item: 7, a: 40000, psa10: null, collectedAt: '2026-12-21' };
  const others = [ed, { ...ed, note: '<img>' }, { ...ed, note: 'constructor' }, { ...ed, item: 0 }, { ...ed, a: null }, { ...ed, at: '2026-12-10' }, { ...ed, at: undefined }, null, 5];
  const cards = { both: { item: 1, a: 100, psa10: null, others }, only: { others }, stale: { item: 1, a: 100, at: '2026-12-10', others }, bad: { others: others.slice(1) }, odd: { others: 'x' } };
  const read = id => snkrdunkPrice({ ...saved, cards }, id, NOW);
  assert.deepEqual(read('both'), { item: 1, a: 100, psa10: null, others: [clean], collectedAt: '2026-12-22' });
  for (const id of ['only', 'stale']) assert.deepEqual(read(id), { others: [clean], collectedAt: '2026-12-21' }, id);
  for (const id of ['bad', 'odd']) assert.equal(read(id), null, id);
});

test('美版市價：格式正確、沒過期才給；可以只有它，也不影響日本價格', () => {
  const us = { usd: 21.44, at: '2026-12-22' }, cards = { only: { us }, both: { item: 1, a: 100, psa10: null, us }, old: { us: { ...us, at: '2026-12-10' } }, text: { us: { ...us, usd: '<b>' } }, zero: { us: { ...us, usd: 0 } }, day: { us: { usd: 5 } } };
  const read = id => snkrdunkPrice({ ...saved, cards }, id, NOW);
  assert.deepEqual(read('only'), { us, collectedAt: '2026-12-22' });
  assert.deepEqual(read('both'), { item: 1, a: 100, psa10: null, us, collectedAt: '2026-12-22' });
  for (const id of ['old', 'text', 'zero', 'day']) assert.equal(read(id), null, id);
});

test('/api/snkrdunk-prices 只讀 KV：有資料、沒資料、KV 沒綁定、參數錯誤', async () => {
  let fetches = 0;
  const kv = { async get(key) { return { [snkrdunkKvKey('a')]: JSON.stringify(saved), [SNKRDUNK_RANK_KEY]: JSON.stringify({ collectedAt: '2026-12-22', games: { pokemon: { high: [] } } }), [SNKRDUNK_MAIN_KEY]: JSON.stringify({ cards: { a: [16200, 'high', '2026-12-22'] } }) }[key] ?? null; } };
  const api = createReadApi({ env: {}, fetchFn: async () => { fetches++; throw new Error('不該連外'); }, edgeCache: null, now: () => NOW });
  const call = async (query, env) => {
    const url = new URL(`https://cardseektcg.com/api/snkrdunk-prices${query}`);
    const res = await api.handle('snkrdunk-prices', new Request(url), url, { waitUntil() {} }, env);
    return [res.status, (await res.json()).data];
  };
  assert.deepEqual(await call('?card=a', { SNAPSHOT_KV: kv }), [200, { item: 886017, a: 15222, psa10: 36000, collectedAt: '2026-12-22' }]);
  assert.deepEqual(await call('?card=zzz', { SNAPSHOT_KV: kv }), [200, null]);
  assert.deepEqual(await call('?rank=1', { SNAPSHOT_KV: kv }), [200, { collectedAt: '2026-12-22', games: { pokemon: { high: [] } } }]);
  assert.deepEqual(await call('?main=1', { SNAPSHOT_KV: kv }), [200, { cards: { a: 16200 }, late: 0 }]);
  assert.deepEqual(await call('?main=1', {}), [200, { cards: {}, late: 0 }]);
  assert.deepEqual(await call('?rank=1', {}), [200, null]);
  assert.deepEqual(await call('?card=a', {}), [200, null]);
  assert.equal((await call('', { SNAPSHOT_KV: kv }))[0], 400);
  assert.equal((await call(`?card=${'x'.repeat(129)}`, { SNAPSHOT_KV: kv }))[0], 400);
  assert.equal(fetches, 0);
});

const source = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const timeline = { window: {} };
vm.runInNewContext(await readFile(new URL('../price-timeline.js', import.meta.url), 'utf8'), timeline);

async function paint({ id = 'jp1', card = { game: { id: 'pokemon' }, printings: [{ region: 'JP', cardId: 'jp1' }] }, region = 'JP', data = snkrdunkPrice(saved, 'a', NOW), stale = () => false } = {}) {
  const slot = { hidden: true, isConnected: true, innerHTML: '' }, main = { href: 'search' }, asked = [];
  const context = vm.createContext({
    window: timeline.window, t: (key, vars) => key.replace(/\{(\w+)\}/g, (m, n) => vars?.[n] ?? m), e: text => String(text).replace(/</g, '&lt;'),
    rn: region => ({ JP: '日版', TW: '台版' })[region], placedMarket: (market, region) => `歐洲 ${market}${region && ` ${region}`}`, jpyText: value => `¥${value}`, yenText: value => `¥${value.toLocaleString('en-US')}`, jpyTwd: value => `NT$${value * 0.2}`, Date: class extends Date { static now() { return NOW; } }, loadJpyRate: async () => {}, fetch: async url => { asked.push(url); return { ok: true, json: async () => ({ data }) }; }
  });
  vm.runInContext(source.match(/^function cardGameId.*$/m)[0], context);
  const start = source.indexOf('const SNK_ART=');
  vm.runInContext(source.slice(start, source.indexOf('// 詳細頁取得較新即時參考價時', start)), context);
  const shop = await context.fillSnkrdunkPrice({ querySelector: q => (q === '.dqs-main' ? main : slot) }, id, card, region, stale);
  return { slot, main, asked, shop, headline: options => context.detailHeadlineMarkup({ shop, ...options }) };
}

test('上次的價格：格式正確才帶，漲跌寫出方向和日期', async () => {
  const cards = { up: { item: 1, a: 1200, psa10: 3000, was: { a: 1000, psa10: 3000, date: '2026-12-21' } }, bad: { item: 1, a: 5, was: { a: 4, date: '<b>' } } };
  assert.deepEqual(snkrdunkPrice({ ...saved, cards }, 'up', NOW).was, { a: 1000, psa10: 3000, date: '2026-12-21' });
  assert.equal(snkrdunkPrice({ ...saved, cards }, 'bad', NOW).was, undefined);
  const { innerHTML } = (await paint({ data: snkrdunkPrice({ ...saved, cards }, 'up', NOW) })).slot;
  assert.match(innerHTML, /cr-up">▲ \+20\.0%（和 12\/21 比）/);
  assert.equal(innerHTML.match(/snk-change/g).length, 1, 'PSA10 沒變就不寫');
});

const priced = (value, now = NOW) => snkrdunkPrice({ ...saved, cards: { x: { item: 1, a: 8500, psa10: 99999, sold: value } } }, 'x', now);

test('估值：格式正確才帶，區間照可信度；收集日超過 5 天降一級', () => {
  const a = { last: 9000, date: '2026-12-21', mid: 10000, n: 11, tier: 'high', est: 9500, m: 6, w: 30 }, psa10 = { last: 40000, date: '2026-12-01', n: 3, tier: 'mid', est: 41000, m: 20, w: 4 };
  assert.deepEqual(priced({ a, psa10 }).sold, {
    a: { last: 9000, date: '2026-12-21', n: 11, tier: 'high', est: 9500, low: 8080, high: 10900, w: 30, m: 6 },
    psa10: { last: 40000, date: '2026-12-01', n: 3, tier: 'mid', est: 41000, low: 30800, high: 51300, w: 4, m: 20 }
  });
  const day = Date.parse('2026-12-27T00:00:00Z');
  assert.equal(priced({ a, psa10 }, day).sold.a.tier, 'high', '第 5 天還不降');
  const late = priced({ a, psa10 }, day + 1).sold;
  assert.deepEqual([late.a.tier, late.a.low, late.psa10.tier, late.psa10.est, late.psa10.late], ['mid', 7130, undefined, undefined, true]);
  assert.equal(priced({ a: { last: '<b>', date: '2026-12-21' }, psa10: { last: 5, date: 'x' } }).sold, undefined);
  for (const bad of [{ tier: 'constructor' }, { tier: '<b>' }, { est: '<b>' }, { w: 31 }, { week: ['<b>'] }, { week: Array(13).fill('<b>') }]) {
    const deal = priced({ a: { ...a, ...bad } }).sold.a;
    assert.doesNotMatch(JSON.stringify(deal), /<b>|constructor|NaN|"w":31/, JSON.stringify(bad));
  }
  assert.equal(snkrdunkPrice({ ...saved, cards: { x: { item: 1, a: null, psa10: null, sold: { a } } } }, 'x', NOW).sold.a.last, 9000, '沒人在賣也有成交價');
});

test('卡片頁：估值、區間、可信度、賣出筆數、倍數；估不出來寫原因', async () => {
  const html = async (value, options) => (await paint({ data: priced(value), ...options })).slot.innerHTML;
  const full = await html({ a: { last: 9000, date: '2026-12-21', n: 11, tier: 'high', est: 9500, m: 6, w: 30 }, psa10: { last: 40000, date: '2026-12-22', n: 20, tier: 'mid', est: 41000, m: 20, w: 4 } });
  assert.match(full, /A 品<\/h4><p>行情估值<\/p><p class="snk-est"><b>¥9,500<\/b> <span>約 NT\$1900<\/span><\/p><p>參考區間 ¥8,080～¥10,900<\/p><p class="snk-tier" data-tier="high">成交穩定<[\s\S]*¥9,000 <span>2026\/12\/21（1 天前）<[\s\S]*近 30 天 6 筆[\s\S]*最低開價<\/dt><dd>¥8,500/);
  assert.match(full, /PSA10<\/h4>[\s\S]*區間較寬<[\s\S]*2026\/12\/22<\/span>[\s\S]*近 4 天至少 20 筆[\s\S]*PSA10 約是 A 品的 4\.3 倍[\s\S]*成交紀錄和賣家最低開價；2026-12-22 收集/);
  const old = await html({ a: { last: 700, date: '2025-01-02', m: 0, w: 30 }, psa10: { last: 700, date: '2026-12-01', n: 2, m: 1, w: 30 } });
  assert.match(old, /暫不估價<\/b><\/p><p>近 90 天沒有成交[\s\S]*¥700 [\s\S]*近 30 天 0 筆[\s\S]*近 90 天只有 2 筆成交/);
  const split = await html({ a: { last: 700, date: '2026-12-01', n: 5, m: 1, w: 30 } });
  assert.match(split, /成交價格差太多[\s\S]*PSA10<\/h4><p class="snk-est snk-none"><b>暫不估價<\/b><\/p><p>沒有成交紀錄/);
  assert.match(await html(null, { data: priced({ a: { last: 700, date: '2026-12-21', n: 5, tier: 'mid', est: 700 } }, Date.parse('2026-12-28T00:00:00Z')) }), /資料好幾天沒更新/);
  assert.doesNotMatch(old + split, /倍/, '有一邊估不出來就不算倍數');
  assert.doesNotMatch(full + old + split, /undefined|null|NaN|snk-weeks/);
});

test('走勢：4 個點以上才畫，空的那週跳過；文字說明寫出頭尾與高低', async () => {
  const week = [null, 1000, 1100, null, 1200, null, null, null, null, null, null, null, 1500], deal = { last: 1500, date: '2026-12-21', n: 9, tier: 'high', est: 1500, m: 9, w: 30 };
  const { innerHTML } = (await paint({ data: priced({ a: { ...deal, week }, psa10: { ...deal, week: week.map((v, i) => (i < 4 ? null : v)) } }) })).slot;
  assert.equal(innerHTML.match(/<svg viewBox="0 0 300 90"/g).length, 1, 'PSA10 只有 2 個點不畫');
  assert.match(innerHTML, /aria-label="A 品 每週成交中位數：10\/06 是 ¥1,000，12\/22 是 ¥1,500；最高 ¥1,500，最低 ¥1,000"><polyline points="30\.0,80\.0 54\.0,66\.0 102\.0,52\.0 294\.0,10\.0"\/>/);
  assert.equal(innerHTML.match(/<circle /g).length, 4);
});

test('卡片頁：美版市價帶原始美元；沒有匯率或不到 NT$1 只寫美元；寶可夢只給美版和日版自己', async () => {
  const load = async (args, data, rate) => {
    const asked = [], context = vm.createContext({ usdRate: rate, loadJpyRate: async () => {}, rn: region => region, localPrice: v => `NT$ ${Math.round(v)}`, fetch: async url => { asked.push(url); return { ok: true, json: async () => ({ data }) }; } });
    const start = source.indexOf('async function loadUsPrice'), shared = source.indexOf('let snkrdunkPending');
    vm.runInContext(source.slice(shared, source.indexOf('async function fillSnkrdunkPrice', shared)), context);
    vm.runInContext(source.slice(start, source.indexOf('const usPriceLine', start)), context);
    return { found: await context.loadUsPrice(...args), asked };
  };
  const data = { us: { usd: 21.44, at: '2026-12-22' } };
  for (const region of ['US', 'TW']) {
    const hit = (await load(['a/b', 'onepiece', region], data, 32)).found;
    assert.deepEqual([hit.twd, hit.usd, hit.market, hit.region, hit.date, hit.cardId], ['NT$ 686', 'US$21.44', 'TCGplayer', 'US', '12-22', 'a/b'], region);
  }
  assert.equal((await load(['a', 'onepiece', 'US'], data, 0)).found.twd, 'US$21.44');
  assert.equal((await load(['a', 'onepiece', 'US'], { us: { usd: .02, at: '2026-12-22' } }, 32)).found.twd, 'US$0.02');
  assert.equal((await load(['a', 'pokemon', 'JP'], data, 32)).found.region, 'JP');
  assert.deepEqual(await load(['a', 'pokemon', 'TW'], data, 32), { found: null, asked: [] });
  assert.equal((await load(['a', 'onepiece', 'US'], null, 32)).found, null);
});

test('卡片頁：日版顯示 A 品與 PSA10、標明不是成交價，按鈕連到商品頁', async () => {
  const { slot, main, asked } = await paint();
  assert.deepEqual(asked, ['/api/snkrdunk-prices?card=jp1']);
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /A 品<\/h4>[\s\S]*沒有成交紀錄[\s\S]*最低開價<\/dt><dd>¥15,222[\s\S]*PSA10<\/h4>[\s\S]*最低開價<\/dt><dd>¥36,000[\s\S]*不是成交價；2026-12-22 收集/);
  assert.equal(main.href, 'https://snkrdunk.com/apparels/886017');
});

test('卡片頁：其他遊戲日版、台版都用自己的 ID；遊戲王逐項標版本並各自連到商品頁', async () => {
  const onepiece = { id: 'op-p2', card: { game: { id: 'onepiece' }, printings: [] } };
  for (const region of ['JP', 'TW']) assert.deepEqual((await paint({ ...onepiece, region })).asked, ['/api/snkrdunk-prices?card=op-p2'], region);
  const version = { no: 'YAC1-JP073', rarity: 'SE', note: 'manga-mono', item: 904789, a: 9000, psa10: 42500 };
  const { slot, main } = await paint({ card: { game: 'yugioh' }, data: { collectedAt: '2026-12-22', versions: [version, { ...version, item: 'javascript:1', no: 'BAD' }, { ...version, note: '', rarity: 'UR', psa10: null }] } });
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /href="https:\/\/snkrdunk\.com\/apparels\/904789"[^>]*>YAC1-JP073 SE · 漫畫風黑白版<[\s\S]*A 品<\/h4>[\s\S]*最低開價<\/dt><dd>¥9,000[\s\S]*PSA10<\/h4>[\s\S]*最低開價<\/dt><dd>¥42,500[\s\S]*>YAC1-JP073 UR</);
  assert.doesNotMatch(slot.innerHTML, /BAD|undefined|null/);
  assert.match(slot.innerHTML, /<details class="snk-guide">[\s\S]*A 是最好的一級/);
  assert.equal(main.href, 'search', '多版本時按鈕維持搜尋');
  assert.doesNotMatch(slot.innerHTML, /snk-more/, '5 個以內不收合');
  const many = Array.from({ length: 7 }, (_, i) => ({ ...version, no: `AAA-JP00${i}`, a: 100 * (i + 1), psa10: null }));
  const html = (await paint({ card: { game: 'yugioh' }, data: { collectedAt: '2026-12-22', versions: many } })).slot.innerHTML;
  assert.match(html, /^<ul class="snk-versions"><li>[^<]*<a[^>]*>AAA-JP006[\s\S]*AAA-JP002[\s\S]*<details class="snk-more"><summary>其餘 2 個版本<[\s\S]*AAA-JP001[\s\S]*AAA-JP000/);
});

test('卡片頁：其他印刷標明是哪一種、連到自己的商品頁，不當頭條；沒有一般版價格時說清楚', async () => {
  const sold = { a: { last: 40000, date: '2026-12-20', n: 5, tier: 'high', est: 41000, low: 34900, high: 47200, m: 3, w: 30 } }, ed = { note: '1ed', item: 7, a: 39000, psa10: null, sold, collectedAt: '2026-12-21' };
  const both = await paint({ data: { ...snkrdunkPrice(saved, 'a', NOW), others: [ed, { ...ed, note: 'mirror', item: 8 }, { ...ed, item: 'javascript:1' }] } });
  assert.match(both.slot.innerHTML, /¥15,222[\s\S]*同一張卡的其他印刷，價格和一般版不同<[\s\S]*href="https:\/\/snkrdunk\.com\/apparels\/7"[^>]*>初版（卡面有 1ED 標記）<[\s\S]*¥41,000[\s\S]*2026\/12\/20（1 天前）[\s\S]*apparels\/8"[^>]*>鏡面版</);
  assert.equal(both.main.href, 'https://snkrdunk.com/apparels/886017');
  assert.equal(both.shop, undefined);
  assert.equal(both.slot.innerHTML.match(/<small>2026-12-21 收集<\/small>/g).length, 2, '收集日和一般版不同，各自寫出來');
  const only = await paint({ data: { others: [{ ...ed, note: 'first' }], collectedAt: '2026-12-21' } });
  assert.match(only.slot.innerHTML, /^<p><b>鞋店目前沒有一般版的價格，只有以下印刷<[\s\S]*最早的初版（沒有稀有度符號）/);
  assert.doesNotMatch(only.slot.innerHTML, /<small>2026-12-21 收集/, '和頁尾同一天就不重複寫');
  assert.deepEqual([only.slot.hidden, only.main.href, only.shop], [false, 'search', undefined], '初版的價格不能當這張卡的主價格');
  assert.doesNotMatch(both.slot.innerHTML + only.slot.innerHTML, /undefined|null|NaN|javascript/);
});

test('卡片頁：寶可夢台版只借唯一對應的日版；沒資料、已換卡都不顯示', async () => {
  const jp = cardId => ({ region: 'JP', cardId });
  assert.deepEqual((await paint({ id: 'tw1', region: 'TW' })).asked, ['/api/snkrdunk-prices?card=jp1']);
  assert.deepEqual((await paint({ id: 'tw1', region: 'TW', card: { game: { id: 'pokemon' }, printings: [jp('x'), jp('y')] } })).asked, []);
  for (const options of [{ data: null }, { stale: () => true }, { data: { item: 'javascript:1', a: 1 } }]) {
    const { slot, main } = await paint(options);
    assert.equal(slot.hidden, true);
    assert.equal(main.href, 'search');
  }
});

test('估值說明的連結：頁面名稱有效，錨點在 index.html 裡', async () => {
  const [ui, nav, html] = await Promise.all(['../ui-enhancements.js', '../navigation-state.js', '../index.html'].map(file => readFile(new URL(file, import.meta.url), 'utf8')));
  const [, view, anchor] = ui.match(/\?view=(\w+)#(snk\w+)/);
  assert.ok(nav.match(/const SITE_VIEWS=\[(.*?)\]/)[1].includes(`'${view}'`), view);
  assert.ok(html.includes(`id="${anchor}"`), anchor);
});

test('卡牆名單：壞格式、過期不給；超過 5 天只留成交穩定的，和卡片頁降級的規則一樣', () => {
  const cards = { ok: [16200, 'high', '2026-12-22'], mid: [5000, 'mid', '2026-12-18'], lateHigh: [5000, 'high', '2026-12-17'], lateMid: [5000, 'mid', '2026-12-17'], last: [82000, 'last', '2026-12-22'], old: [5000, 'high', '2026-12-15'], bad: ['<b>', 'high', '2026-12-22'], tier: [5, 'constructor', '2026-12-22'], day: [5, 'high', '<b>'], odd: 5 };
  assert.deepEqual(snkrdunkMain({ cards }, NOW), { cards: { ok: 16200, mid: 5000, lateHigh: 5000, last: 82000 }, late: 2 }, '過期沒列出的 lateMid、old 要算進 late');
  for (const empty of [null, {}, { cards: 'x' }]) assert.deepEqual(snkrdunkMain(empty, NOW), { cards: {}, late: 0 });
});

test('頭條：日版用鞋店 A 品估值，歐美價列在下面；台版借用要註明', async () => {
  const west = { twd: 'NT$ 965', twdNum: 965, market: 'Cardmarket', region: 'JP', regionName: '日版' };
  const a = { last: 16000, date: '2026-12-21', n: 20, tier: 'high', est: 16200, m: 20, w: 9 };
  const { headline } = await paint({ data: priced({ a }) }), html = headline({ primary: west, others: ['美國 TCGplayer NT$ 900'], viewingRegionName: '日版' });
  assert.match(html, /日本成交行情<\/span><b class="dhp-amount">NT\$3240<\/b><\/div><div class="dhp-source">參考區間 ¥13,800～¥18,600 · 成交穩定<\/div><div class="dhp-source">SNKRDUNK · A 品 · ¥16,200 · <span class="nowrap">12-22<\/span> 收集<\/div><div class="dhp-others"><span class="nowrap">歐洲 Cardmarket NT\$ 965<\/span> · <span class="nowrap">美國 TCGplayer NT\$ 900<\/span><\/div>$/);
  assert.match(headline({ primary: west, viewingRegionName: '台版' }), /這是日版的價格，不是台版價格/);
  assert.doesNotMatch(headline({ primary: west, confidence: 'unreliable' }), /965/, '不可信的歐美價不列');
  assert.match(headline({}), /NT\$3240/, '沒有歐美價（其他遊戲）也有頭條');
});

test('頭條：沒有估值時用日本最近成交，寫明日期和原因；¥1,000 上下、太久以前、收集太久的照舊用歐美價', async () => {
  const west = { twd: 'NT$ 965', market: 'Cardmarket', region: 'JP', regionName: '日版' };
  const thin = await paint({ data: priced({ a: { last: 82000, date: '2026-12-01', n: 2, m: 1, w: 30 } }) });
  assert.match(thin.headline({ primary: west }), /日本最近成交<\/span><b class="dhp-amount">NT\$16400<\/b><\/div><div class="dhp-source">2026\/12\/01 成交 · 近 90 天只有 2 筆成交<\/div><div class="dhp-source">SNKRDUNK · A 品 · ¥82,000 · <span class="nowrap">12-22<\/span> 收集<\/div><div class="dhp-others"><span class="nowrap">歐洲 Cardmarket NT\$ 965<\/span><\/div>$/);
  const wide = await paint({ data: priced({ a: { last: 82000, date: '2026-12-01', n: 9, m: 1, w: 30 } }) });
  assert.match(wide.headline({}), /成交價格差太多/);
  const late = await paint({ data: priced({ a: { last: 9000, date: '2026-12-01', n: 5, tier: 'mid', est: 9000 } }, Date.parse('2026-12-28T00:00:00Z')) });
  assert.match(late.headline({ primary: west }), /NT\$ 965<\/b>/, '好幾天沒更新的估值不當主價格，和卡牆一致');
  const cheap = await paint({ data: priced({ a: { last: 1000, date: '2026-12-21', n: 5, floor: true, m: 5, w: 30 } }) });
  assert.match(cheap.slot.innerHTML, /暫不估價<\/b><\/p><p>鞋店成交都在 ¥1,000 以上，便宜的卡看不出真正價格/);
  assert.equal(cheap.shop, undefined);
  const cut = await paint({ data: priced({ a: { last: 11000, date: '2026-12-21', n: 5, cut: true, m: 5, w: 30 } }) });
  assert.match(cut.slot.innerHTML, /暫不估價<\/b><\/p><p>現在的最低開價不到成交價的一半/);
  assert.equal(cut.shop, undefined, '現在一半的錢就買得到，成交價不能當主價格');
  for (const deal of [{ last: 1200, date: '2026-12-21', n: 2 }, { last: 9000, date: '2026-01-01' }]) assert.match((await paint({ data: priced({ a: deal }) })).headline({ primary: west }), /NT\$ 965<\/b>/);
  assert.equal((await paint({ card: { game: 'yugioh' }, data: { collectedAt: '2026-12-22', versions: [{ no: 'Y-1', rarity: 'SE', note: '', item: 1, a: 5 }] } })).shop, undefined, '多版本沒有單一價格');
});

test('卡牆：日版有鞋店估值就用它並標明，美版／台版／亞洲版不套用，依價格排序時維持歐美價', async () => {
  const start = source.indexOf('let shopMain=null'), context = vm.createContext({ window: {}, t: key => key, e: String, cardGameId: card => card?.game || '', yenText: value => `¥${value}`, jpyTwd: value => `NT$${value / 5}`, loadJpyRate: async () => {}, cardFilters: { sort: 'number-asc', region: 'ALL' }, usableReference: () => null, fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { jp1: 16200 } } }) }) });
  vm.runInContext(source.slice(start, source.indexOf('// 詳細頁卡名下方的價格列', start)), context);
  assert.equal(context.cardReferenceMarkup({ region: 'JP' }, 'jp1'), '', '名單還沒讀到');
  await context.window.ShopMain.load();
  assert.match(context.cardReferenceMarkup({ region: 'JP' }, 'jp1'), /cr-amount">NT\$3240<\/span><small class="cr-src"[^>]*>日本鞋店<\/small><small class="cr-original" aria-hidden="true">¥16200</);
  for (const r of ['US', 'TW', 'ASIA']) assert.equal(context.cardReferenceMarkup({ region: r }, 'jp1'), '', `${r} 不套用日本鞋店`);
  for (const id of ['us1', 'constructor']) assert.equal(context.cardReferenceMarkup({ region: 'JP' }, id), '', id);
  context.cardFilters.sort = 'price-desc';
  assert.equal(context.cardReferenceMarkup({ region: 'JP' }, 'jp1'), '');
});

test('單筆成交且目前最低開價低 20% 以上：共用規則、單卡與 main=1 名單一致', async () => {
  assert.equal(isSingleSaleAskDrop({ last: 19000, n: 1 }, 9800), true, '低 48.4% → 暫不估價');
  assert.equal(isSingleSaleAskDrop({ last: 10000, n: 1 }, 8000), true, '剛好低 20% → 暫不估價');
  assert.equal(isSingleSaleAskDrop({ last: 10000, n: 1 }, 8001), false, '低 19.99% → 行為不變');
  assert.equal(isSingleSaleAskDrop({ last: 19000, n: 1 }, null), false, '沒有最低開價 → 行為不變');
  assert.equal(isSingleSaleAskDrop({ last: 19000, n: 2 }, 9800), false, '成交 2 筆以上 → 行為不變');
  assert.equal(isSingleSaleAskDrop({ last: 19000, n: 1, tier: 'mid', est: 19000 }, 9800), false, '已有估值 → 行為不變');

  const fb03 = { item: 333353, a: 9800, psa10: 19500, sold: { a: { last: 19000, date: '2026-10-16', n: 1, w: 30, m: 0 } } };
  const twoSales = { item: 333354, a: 9800, sold: { a: { last: 19000, date: '2026-10-16', n: 2, w: 30, m: 0 } } };
  const noAsk = { item: 333355, a: null, sold: { a: { last: 19000, date: '2026-10-16', n: 1, w: 30, m: 0 } } };
  const smallDrop = { item: 333356, a: 16000, sold: { a: { last: 19000, date: '2026-10-16', n: 1, w: 30, m: 0 } } };
  const bucketCards = { 'dragonball-fw-fb03-139-p1': fb03, 'jp-two': twoSales, 'jp-no-ask': noAsk, 'jp-small-drop': smallDrop };

  assert.equal(snkrdunkPrice({ collectedAt: '2026-12-22', cards: bucketCards }, 'dragonball-fw-fb03-139-p1', NOW).sold.a.askDrop, true);
  assert.equal(snkrdunkPrice({ collectedAt: '2026-12-22', cards: bucketCards }, 'jp-two', NOW).sold.a.askDrop, undefined);
  assert.equal(snkrdunkPrice({ collectedAt: '2026-12-22', cards: bucketCards }, 'jp-no-ask', NOW).sold.a.askDrop, undefined);
  assert.equal(snkrdunkPrice({ collectedAt: '2026-12-22', cards: bucketCards }, 'jp-small-drop', NOW).sold.a.askDrop, undefined);

  const mainSaved = {
    cards: {
      'dragonball-fw-fb03-139-p1': [19000, 'last', '2026-12-22'],
      'jp-two': [19000, 'last', '2026-12-22'],
      'jp-no-ask': [19000, 'last', '2026-12-22'],
      'jp-small-drop': [19000, 'last', '2026-12-22'],
      'jp-high': [16200, 'high', '2026-12-22']
    }
  };
  assert.deepEqual(snkrdunkMain(mainSaved, NOW, bucketCards), {
    cards: { 'jp-two': 19000, 'jp-no-ask': 19000, 'jp-small-drop': 19000, 'jp-high': 16200 },
    late: 0,
    noEstimate: ['dragonball-fw-fb03-139-p1']
  });

  const kvMap = { [SNKRDUNK_MAIN_KEY]: JSON.stringify(mainSaved) };
  for (const [id, row] of Object.entries(bucketCards)) {
    const key = snkrdunkKvKey(id);
    const prev = kvMap[key] ? JSON.parse(kvMap[key]) : { collectedAt: '2026-12-22', cards: {} };
    prev.cards[id] = row;
    kvMap[key] = JSON.stringify(prev);
  }
  const api = createReadApi({ env: {}, fetchFn: async () => { throw new Error('不該連外'); }, edgeCache: null, now: () => NOW });
  const url = new URL('https://cardseektcg.com/api/snkrdunk-prices?main=1');
  const res = await api.handle('snkrdunk-prices', new Request(url), url, { waitUntil() {} }, { SNAPSHOT_KV: { async get(k) { return kvMap[k] ?? null; } } });
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).data, {
    cards: { 'jp-two': 19000, 'jp-no-ask': 19000, 'jp-small-drop': 19000, 'jp-high': 16200 },
    late: 0,
    noEstimate: ['dragonball-fw-fb03-139-p1']
  });
});

test('卡片頁頭條：單筆成交且開價低 20% 以上改顯示暫不估價並列出最近成交與最低開價，不退回其他平台價格', async () => {
  const west = { twd: 'NT$ 965', twdNum: 965, market: 'Cardmarket', region: 'JP', regionName: '日版' };
  const fb03Data = snkrdunkPrice({ collectedAt: '2026-12-22', cards: { x: { item: 333353, a: 9800, psa10: 19500, sold: { a: { last: 19000, date: '2026-10-16', n: 1, w: 30, m: 0 } } } } }, 'x', NOW);
  const res = await paint({ id: 'dragonball-fw-fb03-139-p1', card: { game: { id: 'dragonball-fw' }, printings: [] }, region: 'TW', data: fb03Data });
  assert.equal(res.shop?.noEstimate, true);
  const twHtml = res.headline({ primary: west, viewingRegion: 'TW', viewingRegionName: '台版' });
  assert.match(twHtml, /dhp-kicker">日本行情<\/span><b class="dhp-amount dhp-none">暫不估價<\/b>/);
  assert.match(twHtml, /最近成交 ¥19,000（2026\/10\/16） · 約 NT\$3800/);
  assert.match(twHtml, /目前最低開價 ¥9,800 · 約 NT\$1960/);
  assert.doesNotMatch(twHtml, /dhp-amount">NT\$ 965/, '不能退回去用歐美價當主價格');

  const jpHtml = res.headline({ primary: west, viewingRegion: 'JP', viewingRegionName: '日版' });
  assert.match(jpHtml, /dhp-kicker">日本成交行情<\/span><b class="dhp-amount dhp-none">暫不估價<\/b>/);

  const noAskData = snkrdunkPrice({ collectedAt: '2026-12-22', cards: { x: { item: 333353, a: null, sold: { a: { last: 19000, date: '2026-10-16', n: 1, w: 30, m: 0 } } } } }, 'x', NOW);
  const noAskRes = await paint({ id: 'dragonball-fw-fb03-139-p1', card: { game: { id: 'dragonball-fw' }, printings: [] }, region: 'TW', data: noAskData });
  assert.equal(noAskRes.shop?.noEstimate, undefined);
  assert.match(noAskRes.headline({ viewingRegion: 'TW' }), /dhp-amount">NT\$3800<\/b>/, '沒有最低開價時行為不變');

  const twoSalesData = snkrdunkPrice({ collectedAt: '2026-12-22', cards: { x: { item: 333353, a: 9800, sold: { a: { last: 19000, date: '2026-10-16', n: 2, w: 30, m: 0 } } } } }, 'x', NOW);
  const twoSalesRes = await paint({ id: 'dragonball-fw-fb03-139-p1', card: { game: { id: 'dragonball-fw' }, printings: [] }, region: 'TW', data: twoSalesData });
  assert.equal(twoSalesRes.shop?.noEstimate, undefined);
  assert.match(twoSalesRes.headline({ viewingRegion: 'TW' }), /dhp-amount">NT\$3800<\/b>/, '成交 2 筆以上時行為不變');
});

test('卡牆、版本列、首頁榜單、收藏總值：暫不估價不顯示價格、不計入總值、不退回其他平台價格，計數文字正確', async () => {
  const storeSource = await readFile(new URL('../collection-store.js', import.meta.url), 'utf8');
  const storeWindow = {};
  new Function('window', storeSource)(storeWindow);
  const CS = storeWindow.CollectionStore;

  const start = source.indexOf('let shopMain=null');
  const context = vm.createContext({
    window: {}, t: (key, vars) => vars ? key.replace(/\{(\w+)\}/g, (m, n) => vars[n] ?? m) : key, e: String,
    cardGameId: card => card?.game?.id || card?.game || '', yenText: value => `¥${value}`, jpyTwd: value => `NT$${value / 5}`,
    localPrice: value => `NT$ ${Math.round(value)}`, loadJpyRate: async () => {}, jpyRate: 0.2,
    watchlistMeta: {
      'jp-drop': { id: 'jp-drop', game: 'pokemon', region: 'JP' },
      'jp-ok': { id: 'jp-ok', game: 'pokemon', region: 'JP' }
    },
    collectionUi: { priceMeta: { exchangeRates: { rates: { JPY: 0.2 } } } },
    cardFilters: { sort: 'number-asc', region: 'ALL' },
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: { 'jp-ok': 10000 }, noEstimate: ['jp-drop'], late: 0 } }) })
  });
  vm.runInContext(source.slice(source.indexOf('function usableReference'), source.indexOf('// 詳細頁卡名下方的價格列')), context);
  await context.window.ShopMain.load();

  // 卡牆：即使有歐美參考價，暫不估價的日版卡不退回歐美價
  const dropCard = { id: 'jp-drop', game: 'pokemon', region: 'JP', referencePrice: { source: 'cardmarket', currency: 'EUR', amount: 12, amountTwd: 420 } };
  assert.equal(context.cardReferenceMarkup(dropCard, 'jp-drop'), '', '卡牆不顯示價格也不退回歐美價');
  assert.match(context.cardReferenceMarkup({ id: 'jp-ok', game: 'pokemon', region: 'JP' }, 'jp-ok'), /NT\$2000/);

  // 版本列：暫不估價不退回歐美價
  const fillVerStart = source.indexOf('function fillVersionPrices');
  vm.runInContext(source.slice(fillVerStart, source.indexOf('function versionPriceTable', fillVerStart)), context);
  const classes = new Set();
  const slot = { dataset: { vsPrice: 'jp-drop', vsRegion: 'JP' }, textContent: '', title: '', classList: { add: c => classes.add(c), remove: c => classes.delete(c), toggle: (c, on) => on ? classes.add(c) : classes.delete(c) } };
  context.fillVersionPrices({ querySelectorAll: () => [slot] }, { versions: [{ cardId: 'jp-drop', prices: [{ source: 'Cardmarket', priceType: 'market', amountTwd: 420 }] }], meta: {} }, dropCard);
  assert.equal(slot.textContent, '暫不估價');
  assert.equal(classes.has('vs-none'), true);

  // 首頁本彈大獎：暫不估價不顯示價格、不退回歐美價
  const railsWindow = {
    ShopMain: context.window.ShopMain,
    priceMoversShared: { image: () => '<img/>', rgbLetter: () => '' },
    CARD_GAMES: [{ id: 'pokemon', name: '寶可夢' }, { id: 'dragonball-fw', name: '七龍珠' }]
  };
  vm.runInNewContext(await readFile(new URL('../home-rails.js', import.meta.url), 'utf8'), { window: railsWindow });
  const prizeHtml = railsWindow.homeRails.trendingPanel({
    pinned: [],
    games: [{ game: 'pokemon', region: 'JP', seriesName: 'S1', data: [{ cardId: 'jp-drop', game: 'pokemon', region: 'JP', name: '測試卡', referencePrice: { amountTwd: 420 } }] }],
    meta: {}
  });
  assert.match(prizeHtml, /暫不估價/);
  assert.doesNotMatch(prizeHtml, /420/, '首頁榜單不退回歐美價');

  // 收藏總值：暫不估價不計入總值、不退回歐美價，計數正確
  const entries = [{ id: 'jp-drop', quantity: 1, condition: '', finish: '' }, { id: 'jp-ok', quantity: 1, condition: '', finish: '' }];
  const pricesById = { 'jp-drop': [{ provider: 'cardmarket', variant: 'normal', currency: 'EUR', amount: 12, amountTwd: 420, snapshotDate: '2026-12-22' }] };
  const val = CS.valuate(entries, pricesById, context.shopPrices(entries));
  assert.equal(val.counted, 1);
  assert.equal(val.total, 2);
  assert.equal(val.uncounted.length, 1);
  assert.equal(val.perEntry['jp-drop'].reason, 'no-estimate');
  assert.equal(val.byProvider.cardmarket, undefined, '不退回 Cardmarket 計入總值');
  assert.equal(val.byProvider.snkrdunk.twd, 2000);
});

test('行情說明頁與五種語言都包含單筆成交低 20% 暫不估價規則', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /近 90 天只有 1 筆成交，且目前最低開價比那筆成交低 20% 以上時，主價格改標「暫不估價」/);
  for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko']) {
    const loc = JSON.parse(await readFile(new URL(`../locales/${lang}.json`, import.meta.url), 'utf8'));
    assert.ok(loc['最近成交 {price}（{date}）'], `${lang} 缺少 最近成交`);
    assert.ok(loc['目前最低開價 {price}'], `${lang} 缺少 目前最低開價`);
    assert.ok(Object.keys(loc).some(k => k.includes('低 20% 以上時，主價格改標「暫不估價」')), `${lang} 缺少說明頁新規則`);
  }
});
