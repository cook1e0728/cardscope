// 搜系列名要列得完整、稀有度排序要排全部結果、打錯字要有建議（2026-12-27 站長手機實測回報）。Worker 與 server.mjs 都跑同一組。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createReadApi } from '../providers/read-api.mjs';
import { createSearchDb, makeSeriesCards } from './helpers/search-db.mjs';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

const repeat = counts => Object.entries(counts).flatMap(([rarity, count]) => Array(count).fill(rarity));
const row = (id, game, officialCode, nameZh, over = {}) => ({ id, game, officialCode, nameZh, nameJa: null, nameEn: null, nameKo: null, region: 'TW', language: 'zh-TW', releaseDate: null, aliases: [], metadata: {}, ...over });
// 正式站 2026-12-27 的 M2 台版：116 張，大獎都在 093 之後。
const M2_COUNTS = { RR: 8, C: 38, U: 26, R: 8, AR: 12, SR: 17, SAR: 6, MUR: 1 };
const M2 = row('pokemon-official-tw-m2', 'pokemon', 'M2', '烈獄狂火X', { releaseDate: '2025-10-09' });
const POWER = ['a', 'b', 'd'].map(part => row(`pokemon-tcgdex-tw-sc2${part}`, 'pokemon', `SC2${part}`, part === 'd' ? '無極力量' : `無極力量 SET ${part.toUpperCase()}`));
const OP = row('onepiece-op05', 'onepiece', 'OP05', '新時代的主角', { releaseDate: '2023-08-25' });
const YGO = row('yugioh-tdgs', 'yugioh', 'TDGS', null, { nameEn: 'The Duelist Genesis', region: 'US' });
const UA = row('union-arena-ua01', 'union-arena', 'UA01BT', '叛逆的魯路修反叛篇', { region: 'JP' });
const pikachu = makeSeriesCards(row('pokemon-promo', 'pokemon', 'PROMO', '特典收錄'), [...repeat({ C: 130 }), 'SAR', 'SR', 'AR'], { name: '皮卡丘' });
const MAIN = {
  series: [M2, ...POWER, OP, row('pokemon-promo', 'pokemon', 'PROMO', '特典收錄')],
  cards: [...makeSeriesCards(M2, repeat(M2_COUNTS), { name: '噴火獸' }), ...POWER.flatMap(series => makeSeriesCards(series, repeat({ C: 100, U: 30, RR: 10, HR: 5 }), { name: '電擊獸' })), ...makeSeriesCards(OP, repeat({ C: 90, R: 20, SR: 8, SEC: 2 }), { name: '海賊' }), ...pikachu, ...makeSeriesCards(row('onepiece-mix', 'onepiece', 'OPMIX', '混合測試'), ['SEC', 'C', 'C', 'C'], { name: '同名獸' })]
};
const MIX = row('union-arena-mix', 'union-arena', 'UAMIX', '混合測試', { region: 'JP' });
const SECOND = { series: [YGO, UA, MIX], cards: [...makeSeriesCards(MIX, ['SR', 'C'], { name: '同名獸' }), ...makeSeriesCards(YGO, repeat({ Common: 101, 'Super Rare': 10, 'Ultra Rare': 8 }), { name: '決鬥' }), ...makeSeriesCards(UA, repeat({ C: 105, SR: 6 }), { name: '機體' })] };

const databases = options => ({ main: createSearchDb({ ...MAIN, ...options }), second: createSearchDb({ ...SECOND, ...options }) });
async function viaWorker(run, options) {
  const { main, second } = databases(options), env = { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'x', SUPABASE2_URL: 'https://second.test', SUPABASE2_SERVICE_KEY: 'x' };
  const fetchFn = async (url, init = {}) => {
    const target = new URL(url), [payload, status = 200] = (target.host === 'second.test' ? second : main).answer(target.pathname.replace('/rest/v1', ''), target.searchParams, init.body ? JSON.parse(init.body) : null);
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
  const api = createReadApi({ env, fetchFn, edgeCache: null });
  await run(async params => { const url = new URL(`https://x.test/api/search?${new URLSearchParams(params)}`); return (await api.handle('search', new Request(url), url, { waitUntil() {} }, env)).json(); }, main, second);
}
async function viaServer(run, options) {
  const { main, second } = databases(options), mocks = [main, second].map(db => createServer((req, res) => {
    const url = new URL(req.url, 'http://mock'), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'), [payload, status = 200] = db.answer(url.pathname.replace('/rest/v1', ''), url.searchParams, text ? JSON.parse(text) : null); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); });
  }));
  let started;
  try {
    const ports = await Promise.all(mocks.map(mock => listenOnUsablePort(mock)));
    started = await spawnTestServer({ label: 'search-chase server', env: { SUPABASE_URL: `http://127.0.0.1:${ports[0]}`, SUPABASE_SERVICE_KEY: 'x', SUPABASE2_URL: `http://127.0.0.1:${ports[1]}`, SUPABASE2_SERVICE_KEY: 'x' } });
    await run(async params => (await fetch(`${started.baseUrl}/api/search?${new URLSearchParams(params)}`)).json(), main, second);
  } finally { await started?.stop(); await Promise.all(mocks.map(closeHttpServer)); }
}
const tally = cards => { const out = {}; for (const card of cards) out[card.printings[0].rarity] = (out[card.printings[0].rarity] || 0) + 1; return out; };
async function everyPage(search, params) {
  const cards = []; let meta;
  for (let offset = 0; ; offset += 48) {
    const body = await search({ ...params, limit: '48', offset: String(offset), ...(offset && meta.match === 'database-series' ? { match: 'series' } : {}) });
    meta = body.meta; cards.push(...body.data);
    if (!meta.hasMore) return { cards, meta };
  }
}

for (const [label, via] of [['Worker', viaWorker], ['server.mjs', viaServer]]) {
  test(`${label}：搜系列名列得出整個系列，每個遊戲都不停在 100 張`, () => via(async search => {
    for (const [q, total, prize] of [['烈獄狂火', 116, { SR: 17, SAR: 6, MUR: 1 }], ['無極力量', 435, { HR: 15 }], ['新時代的主角', 120, { SR: 8, SEC: 2 }], ['The Duelist Genesis', 119, { 'Ultra Rare': 8 }], ['叛逆的魯路修反叛篇', 111, { SR: 6 }]]) {
      const { cards, meta } = await everyPage(search, { q });
      assert.equal(meta.total, total, q);
      assert.equal(new Set(cards.map(card => card.id)).size, total, `${q}：不重複也不漏`);
      const counts = tally(cards);
      for (const [rarity, count] of Object.entries(prize)) assert.equal(counts[rarity], count, `${q} ${rarity}`);
    }
  }));

  test(`${label}：系列名加稀有度（烈獄狂火 SAR）找得到排在 100 號之後的大獎`, () => via(async search => {
    const body = await search({ q: '烈獄狂火 SAR' });
    assert.equal(body.meta.total, 6);
    assert.ok(body.data.every(card => card.printings[0].rarity === 'SAR'));
  }));

  test(`${label}：稀有度高到低排的是全部結果，第一頁就是 MUR、SAR、SR，不是已載入的 RR`, () => via(async search => {
    const first = await search({ q: '烈獄狂火', sort: 'rarity-desc', limit: '48' });
    assert.equal(first.meta.sort, 'rarity-desc');
    assert.deepEqual([...new Set(first.data.map(card => card.printings[0].rarity))], ['MUR', 'SAR', 'SR', 'AR', 'RR', 'R']);
    const { cards } = await everyPage(search, { q: '烈獄狂火', sort: 'rarity-asc' });
    assert.equal(cards.length, 116);
    assert.equal(cards.at(-1).printings[0].rarity, 'MUR');
  }));

  test(`${label}：搜卡名（超過 100 張）也照稀有度排全部，不多跑排名查詢`, () => via(async (search, main) => {
    const body = await search({ q: '皮卡丘', sort: 'rarity-desc', limit: '48' });
    assert.deepEqual(body.data.slice(0, 4).map(card => card.printings[0].rarity), ['SAR', 'SR', 'AR', 'C']);
    assert.equal(body.meta.total, 133);
    assert.equal(body.meta.sort, 'rarity-desc');
    assert.equal(main.count('/rpc/search_cards_ranked'), 0, '排序查詢取代排名查詢');
  }));

  test(`${label}：兩個資料庫都有命中時合在一起排，第二庫的大獎不會排在主庫普卡後面`, () => via(async (search, main, second) => {
    const first = await search({ q: '同名獸', sort: 'rarity-desc', limit: '3' }), next = await search({ q: '同名獸', sort: 'rarity-desc', limit: '3', offset: '3' });
    assert.deepEqual(first.data.slice(0, 2).map(card => card.printings[0].rarity).sort(), ['SEC', 'SR']);
    assert.equal(first.meta.sort, 'rarity-desc');
    assert.deepEqual([first.meta.total, first.meta.hasMore, next.meta.hasMore], [6, true, false]);
    assert.equal(new Set([...first.data, ...next.data].map(card => card.id)).size, 6);
    assert.deepEqual([main.count('/rpc/search_card_sort_keys'), second.count('/rpc/search_card_sort_keys')], [1, 1], '翻頁沿用快取的名單');
  }));

  test(`${label}：完整系列讀不到時退回前 100 筆，但不說自己排過全部`, () => via(async search => {
    const body = await search({ q: '烈獄狂火', sort: 'rarity-desc', limit: '48' });
    assert.equal(body.data.length, 48);
    assert.equal(body.meta.sort, undefined);
  }, { seriesKeys: false }));

  test(`${label}：排序函式還沒套用時退回原本順序，不假裝排過；100 張以內照樣排全部`, () => via(async search => {
    const big = await search({ q: '皮卡丘', sort: 'rarity-desc', limit: '48' });
    assert.equal(big.meta.sort, undefined);
    assert.equal(big.meta.total, 133);
    const small = await search({ q: '海賊00', sort: 'rarity-desc', limit: '4' });
    assert.equal(small.meta.sort, 'rarity-desc');
    assert.equal(small.data.length, 4);
  }, { sortKeys: false }));

  test(`${label}：系列搜尋的額外查詢只走系列與卡片 id，後面幾頁不再跑排名查詢`, () => via(async (search, main) => {
    await everyPage(search, { q: '烈獄狂火' });
    assert.equal(main.count('/rpc/search_cards_ranked'), 1, '只有第一頁跑排名查詢');
    assert.equal(main.calls.filter(call => call.path === '/tcg_printings').length, 1, '系列名單只讀一次');
    for (const call of main.calls) assert.doesNotMatch(JSON.stringify(call.query), /ilike/, '不得有掃表的模糊查詢');
  }));

  test(`${label}：打錯字給「你可能要找」，不多查資料庫`, () => via(async (search, main, second) => {
    for (const [q, name, seriesId] of [['煉獄狂火', '烈獄狂火X', M2.id], ['烈狱狂火', '烈獄狂火X', M2.id], ['無極力亮', '無極力量', POWER[2].id], ['新時代的主腳', '新時代的主角', OP.id], ['The Duelst Genesis', 'The Duelist Genesis', YGO.id]]) {
      const body = await search({ q }), found = body.meta.suggestions?.[0];
      assert.equal(body.meta.total, 0, q);
      assert.equal(found?.q, name, q);
      assert.equal(found.series?.id, seriesId, q);
      assert.equal(body.meta.suggestion?.q, name, '打字提示沿用的欄位也有');
    }
    for (const [q, name] of [['Charzard', 'Charizard'], ['Pikchu', 'Pikachu'], ['Charzard ex', 'Charizard ex']]) assert.equal((await search({ q })).meta.suggestions?.[0]?.q, name, q);
    assert.equal(main.count('/rpc/search_name_suggestion') + second.count('/rpc/search_name_suggestion'), 0, '有建議就不問資料庫');
    assert.equal((await search({ q: '完全不相干的字' })).meta.suggestions, undefined);
    assert.equal((await search({ q: '烈獄狂火' })).meta.suggestions, undefined, '找得到就不出建議');
    assert.equal((await search({ q: 'Duelist 台版' })).meta.suggestions, undefined, '詞表裡有的字不是打錯，只是沒有符合條件的卡');
  }));

  test(`${label}：搜系列名附上完整系列的直達連結`, () => via(async search => {
    const body = await search({ q: '烈獄狂火' });
    assert.deepEqual(body.meta.seriesLinks.map(link => [link.id, link.game, link.region, link.officialCode]), [[M2.id, 'pokemon', 'TW', 'M2']]);
    assert.equal((await search({ q: '無極力量' })).meta.seriesLinks.length, 3);
    assert.equal((await search({ q: '皮卡丘' })).meta.seriesLinks, undefined, '搜卡名不塞系列');
  }));
}
