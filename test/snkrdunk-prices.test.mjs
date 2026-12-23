import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createReadApi } from '../providers/read-api.mjs';
import { SNKRDUNK_RANK_KEY, snkrdunkKvKey, snkrdunkPrice, snkrdunkRank } from '../providers/snkrdunk-prices.mjs';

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

test('/api/snkrdunk-prices 只讀 KV：有資料、沒資料、KV 沒綁定、參數錯誤', async () => {
  let fetches = 0;
  const kv = { async get(key) { return { [snkrdunkKvKey('a')]: JSON.stringify(saved), [SNKRDUNK_RANK_KEY]: JSON.stringify({ collectedAt: '2026-12-22', games: { pokemon: { high: [] } } }) }[key] ?? null; } };
  const api = createReadApi({ env: {}, fetchFn: async () => { fetches++; throw new Error('不該連外'); }, edgeCache: null, now: () => NOW });
  const call = async (query, env) => {
    const url = new URL(`https://cardseektcg.com/api/snkrdunk-prices${query}`);
    const res = await api.handle('snkrdunk-prices', new Request(url), url, { waitUntil() {} }, env);
    return [res.status, (await res.json()).data];
  };
  assert.deepEqual(await call('?card=a', { SNAPSHOT_KV: kv }), [200, { item: 886017, a: 15222, psa10: 36000, collectedAt: '2026-12-22' }]);
  assert.deepEqual(await call('?card=zzz', { SNAPSHOT_KV: kv }), [200, null]);
  assert.deepEqual(await call('?rank=1', { SNAPSHOT_KV: kv }), [200, { collectedAt: '2026-12-22', games: { pokemon: { high: [] } } }]);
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
    jpyText: value => `¥${value}`, loadJpyRate: async () => {}, fetch: async url => { asked.push(url); return { ok: true, json: async () => ({ data }) }; }
  });
  vm.runInContext(source.match(/^function cardGameId.*$/m)[0], context);
  const start = source.indexOf('const SNK_ART=');
  vm.runInContext(source.slice(start, source.indexOf('// 走勢圖讀完會回報', start)), context);
  await context.fillSnkrdunkPrice({ querySelector: q => (q === '.dqs-main' ? main : slot) }, id, card, region, stale);
  return { slot, main, asked };
}

test('上次的價格：格式正確才帶，漲跌寫出方向和日期', async () => {
  const cards = { up: { item: 1, a: 1200, psa10: 3000, was: { a: 1000, psa10: 3000, date: '2026-12-21' } }, bad: { item: 1, a: 5, was: { a: 4, date: '<b>' } } };
  assert.deepEqual(snkrdunkPrice({ ...saved, cards }, 'up', NOW).was, { a: 1000, psa10: 3000, date: '2026-12-21' });
  assert.equal(snkrdunkPrice({ ...saved, cards }, 'bad', NOW).was, undefined);
  const { innerHTML } = (await paint({ data: snkrdunkPrice({ ...saved, cards }, 'up', NOW) })).slot;
  assert.match(innerHTML, /cr-up">▲ \+20\.0%（和 12\/21 比）/);
  assert.equal(innerHTML.match(/snk-change/g).length, 1, 'PSA10 沒變就不寫');
  assert.match(innerHTML, /A 品的 2\.5 倍/);
});

test('成交價：格式正確才帶；寫出日期、中位數，倍數改用成交價，太久以前的要標明', async () => {
  const a = { last: 9000, date: '2026-12-21', mid: 10000, n: 11 }, sold = { a, psa10: { last: 40000, date: '2026-12-01', mid: 42000, n: 3 } };
  const priced = value => snkrdunkPrice({ ...saved, cards: { x: { item: 1, a: 8500, psa10: 99999, sold: value } } }, 'x', NOW);
  assert.deepEqual(priced(sold).sold, sold);
  assert.equal(priced({ a: { last: '<b>', date: '2026-12-21' }, psa10: { last: 5, date: 'x' } }).sold, undefined);
  assert.equal(snkrdunkPrice({ ...saved, cards: { x: { item: 1, a: null, psa10: null, sold } } }, 'x', NOW).sold.a.last, 9000, '沒人在賣也有成交價');
  const html = async value => (await paint({ data: priced(value) })).slot.innerHTML;
  const full = await html(sold);
  assert.match(full, /A 品 最近成交 ¥9000<\/b> 2026\/12\/21<br>近 90 天 11 筆中位數 ¥10000<br>最低開價 ¥8500[\s\S]*PSA10 最近成交 ¥40000[\s\S]*PSA10 成交價是 A 品的 4\.2 倍[\s\S]*成交紀錄和賣家最低開價；2026-12-22 收集/);
  const old = await html({ a: { last: 700, date: '2025-01-02' } });
  assert.match(old, /¥700<\/b> 2025\/01\/02，已超過 90 天<br>最低開價 ¥8500/);
  assert.match(old, /PSA10 開價是 A 品的 11\.8 倍/, '成交筆數不夠時用開價');
  assert.doesNotMatch(full + old, /undefined|null|NaN/);
});

test('卡片頁：日版顯示 A 品與 PSA10、標明不是成交價，按鈕連到商品頁', async () => {
  const { slot, main, asked } = await paint();
  assert.deepEqual(asked, ['/api/snkrdunk-prices?card=jp1']);
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /A 品<\/b> 最低開價 ¥15222[\s\S]*PSA10<\/b> 最低開價 ¥36000[\s\S]*不是成交價；2026-12-22 收集/);
  assert.equal(main.href, 'https://snkrdunk.com/apparels/886017');
});

test('卡片頁：其他遊戲日版、台版都用自己的 ID；遊戲王逐項標版本並各自連到商品頁', async () => {
  const onepiece = { id: 'op-p2', card: { game: { id: 'onepiece' }, printings: [] } };
  for (const region of ['JP', 'TW']) assert.deepEqual((await paint({ ...onepiece, region })).asked, ['/api/snkrdunk-prices?card=op-p2'], region);
  const version = { no: 'YAC1-JP073', rarity: 'SE', note: 'manga-mono', item: 904789, a: 9000, psa10: 42500 };
  const { slot, main } = await paint({ card: { game: 'yugioh' }, data: { collectedAt: '2026-12-22', versions: [version, { ...version, item: 'javascript:1', no: 'BAD' }, { ...version, note: '', rarity: 'UR', psa10: null }] } });
  assert.equal(slot.hidden, false);
  assert.match(slot.innerHTML, /href="https:\/\/snkrdunk\.com\/apparels\/904789"[^>]*>YAC1-JP073 SE · 漫畫風黑白版<[\s\S]*A 品<\/b> 最低開價 ¥9000[\s\S]*PSA10<\/b> 最低開價 ¥42500[\s\S]*>YAC1-JP073 UR</);
  assert.doesNotMatch(slot.innerHTML, /BAD|undefined|null/);
  assert.match(slot.innerHTML, /<details class="snk-guide">[\s\S]*A 是最好的一級/);
  assert.equal(main.href, 'search', '多版本時按鈕維持搜尋');
  assert.doesNotMatch(slot.innerHTML, /snk-more/, '5 個以內不收合');
  const many = Array.from({ length: 7 }, (_, i) => ({ ...version, no: `AAA-JP00${i}`, a: 100 * (i + 1), psa10: null }));
  const html = (await paint({ card: { game: 'yugioh' }, data: { collectedAt: '2026-12-22', versions: many } })).slot.innerHTML;
  assert.match(html, /^<ul class="snk-versions"><li>[^<]*<a[^>]*>AAA-JP006[\s\S]*AAA-JP002[\s\S]*<details class="snk-more"><summary>其餘 2 個版本<[\s\S]*AAA-JP001[\s\S]*AAA-JP000/);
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
