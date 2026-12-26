import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { browseRarityRank, buildBrowsePage, buildPrintingIndex, rarityCanonicalCode, seriesWallPrinting } from '../providers/catalog-core.mjs';
import { createReadApi } from '../providers/read-api.mjs';

// 遊戲王單一系列的排序：照卡牆顯示的印製卡號與稀有度，不是 8 位密碼（2026-12-25）。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const html = read('index.html'), css = read('look-archive.css');
const slice = (source, from, to) => { const start = source.indexOf(from), end = source.indexOf(to, start + from.length); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return source.slice(start, end); };

const p = (id, cardId, region, localCardNumber, rarity, seriesId = 'lob') => ({ id, cardId, region, seriesId, localCardNumber, rarity });
// 密碼的順序和印製卡號相反；ygo-1 同系列有三個印刷，ygo-5 沒有印製卡號，ygo-6 在美版只有別的系列
const cards = [['ygo-1', '00000001'], ['ygo-2', '00000002'], ['ygo-3', '00000003'], ['ygo-4', '00000004'], ['ygo-5', '00000000'], ['ygo-6', '00000006']]
  .map(([id, officialCardNumber]) => ({ id, game: 'yugioh', officialCardNumber, rarity: 'Common' }));
const printings = [
  p(9, 'ygo-1', 'JP', 'LB-13', 'Rare'), p(10, 'ygo-1', 'US', 'LOB-014', 'Ultra Rare'), p(11, 'ygo-1', 'US', 'LOB-E010', 'Common'), p(12, 'ygo-1', 'US', 'LOB-EN014', 'Common'),
  p(20, 'ygo-2', 'US', 'LOB-010', 'Common'), p(30, 'ygo-3', 'US', 'LOB-002', 'Common'), p(40, 'ygo-4', 'US', 'LOB-000', 'Secret Rare'),
  p(50, 'ygo-5', 'US', '', 'Common'), p(60, 'ygo-6', 'JP', 'LB-01', 'Common'), p(61, 'ygo-6', 'US', 'SDY-001', 'Common', 'sdy')
];
const printingByCard = buildPrintingIndex(printings);
const ids = (options, rows = cards) => buildBrowsePage(rows, { seriesId: 'lob', region: 'US', printingByCard, ...options }).data.map(card => card.id);

test('單一系列照印製卡號排；沒有印製卡號的，兩個方向都在最後', () => {
  assert.deepEqual(ids({ sort: 'number-asc' }), ['ygo-4', 'ygo-3', 'ygo-2', 'ygo-1', 'ygo-6', 'ygo-5']);
  assert.deepEqual(ids({ sort: 'number-desc' }), ['ygo-6', 'ygo-1', 'ygo-2', 'ygo-3', 'ygo-4', 'ygo-5']);
});

test('稀有度排序用卡牆那個印刷的稀有度，不是整張卡的', () => {
  assert.deepEqual(ids({ sort: 'rarity-desc' }).slice(0, 2), ['ygo-4', 'ygo-1']);
  assert.deepEqual(ids({ sort: 'rarity-asc' }).slice(-2), ['ygo-1', 'ygo-4']);
});

test('日版稀有度代碼照高低排，同一階的排一起；查不到依據的兩個方向都在最後', () => {
  const codes = ['N', 'UR', '20th SE', 'QCSE', 'SR', 'KC+UR', 'R', 'SE', 'P', 'UL', 'EXSE', 'PSE'];
  const rows = codes.map((_, i) => ({ id: `jp-${i}`, game: 'yugioh', officialCardNumber: String(i), rarity: 'Common' }));
  const index = buildPrintingIndex(codes.map((code, i) => p(i, `jp-${i}`, 'JP', `LB-${i}`, code)));
  const order = sort => buildBrowsePage(rows, { seriesId: 'lob', region: 'JP', sort, printingByCard: index }).data.map(card => codes[Number(card.id.slice(3))]);
  assert.deepEqual(order('rarity-desc'), ['QCSE', 'PSE', 'EXSE', 'UL', 'SE', 'KC+UR', 'UR', 'SR', 'R', 'N', 'P', '20th SE']);
  assert.deepEqual(order('rarity-asc'), ['N', 'P', 'R', 'SR', 'KC+UR', 'UR', 'SE', 'UL', 'EXSE', 'PSE', 'QCSE', '20th SE']);
});

test('日版代碼的排名前後端一致，只影響排序：名稱與篩選代碼不變', () => {
  const rankings = JSON.parse(read('data/rarity-rankings.json')), { rankAs, canonicalCodes } = rankings.systems.yugioh;
  const ctx = vm.createContext({ rarityRankings: rankings });
  vm.runInContext(slice(html, 'const rarityRankingToken=', '\nfunction compareRarityLabels'), ctx);
  for (const [code, same] of Object.entries(rankAs)) {
    assert.ok(canonicalCodes.includes(same), `${code} → ${same}`);
    assert.equal(browseRarityRank('yugioh', code), browseRarityRank('yugioh', same), code);
    assert.equal(vm.runInContext(`rarityRank('yugioh',${JSON.stringify(code)})`, ctx), browseRarityRank('yugioh', code), code);
    assert.equal(rarityCanonicalCode('yugioh', code), code);
  }
  for (const code of ['20th SE', '10000 SE']) assert.equal(browseRarityRank('yugioh', code), Number.MAX_SAFE_INTEGER, code);
  assert.equal(browseRarityRank('pokemon', 'N'), Number.MAX_SAFE_INTEGER, '其他遊戲不受影響');
});

test('分頁接起來不重複、不漏卡，輸入順序不影響結果', () => {
  for (const sort of ['number-asc', 'number-desc', 'rarity-desc', 'rarity-asc', 'release-desc']) {
    const paged = [0, 2, 4].flatMap(offset => ids({ sort, limit: 2, offset }));
    assert.equal(new Set(paged).size, cards.length, sort);
    assert.deepEqual(paged, ids({ sort }, [...cards].reverse()), sort);
  }
});

test('沒有指定系列、或其他遊戲：順序不變', () => {
  assert.deepEqual(ids({ seriesId: null, sort: 'number-asc' }), ['ygo-5', 'ygo-1', 'ygo-2', 'ygo-3', 'ygo-4', 'ygo-6'], '全部卡片仍照密碼');
  const other = cards.map(card => ({ ...card, game: 'pokemon' }));
  assert.deepEqual(ids({ sort: 'number-asc' }, other), ['ygo-5', 'ygo-1', 'ygo-2', 'ygo-3', 'ygo-4', 'ygo-6']);
  assert.deepEqual(ids({ sort: 'number-desc' }, other), ['ygo-6', 'ygo-4', 'ygo-3', 'ygo-2', 'ygo-1', 'ygo-5']);
});

test('伺服器挑的印刷和前端 wallPrinting 一樣', () => {
  for (const region of ['US', 'JP', 'KR', 'all']) for (const seriesId of ['lob', 'sdy']) {
    const ctx = vm.createContext({ game: 'yugioh', browse: { seriesId }, $: () => ({ value: region }) });
    vm.runInContext(`${slice(html, 'const wallPrinting=', '\n')};this.pick=wallPrinting`, ctx);
    for (const card of cards) {
      const list = printingByCard.get(card.id), shown = ctx.pick({ ...card, printings: list, region: list[0].region });
      assert.equal(seriesWallPrinting(card, list, { seriesId, region: region === 'all' ? null : region })?.id, shown?.id, `${region} ${seriesId} ${card.id}`);
    }
  }
});

test('前端：遊戲王單一系列不重排伺服器的順序；搜尋、全部卡片照原本的排法', () => {
  const order = (extra, sort = 'number-asc') => {
    const ctx = vm.createContext({ game: 'yugioh', browse: { seriesId: 'lob' }, activeSearch: null, regionMatches: () => true, cardFilters: { rarity: 'all', price: 'all', sort }, $: () => ({ value: 'US' }), rows: [{ officialCardNumber: '2' }, { officialCardNumber: '3' }, { officialCardNumber: '1' }], ...extra });
    return vm.runInContext(`${slice(html, 'const wallPrinting=', '\nconst cardNumbers')}\n${slice(html, 'const cardNumbers=', '\n')}\n${slice(html, 'function filteredCards', '\n')}\nfilteredCards(rows).map(c=>c.officialCardNumber).join('')`, ctx);
  };
  assert.equal(order({}), '231');
  assert.equal(order({}, 'rarity-desc'), '231');
  assert.equal(order({ browse: { seriesId: '' } }), '123');
  assert.equal(order({ activeSearch: { game: 'yugioh', q: 'x' } }), '123');
  assert.equal(order({ game: 'pokemon' }), '123');
});

test('快取：遊戲王單一系列換新的鍵，其他頁的鍵不變；前端兩個請求都帶同一個參數', async () => {
  const keys = [], edgeCache = { match: async request => { keys.push(request.url); return undefined; }, put: async () => {} };
  const fetchFn = async () => new Response('{"cards":[],"printings":[],"images":[],"total":0}', { headers: { 'content-type': 'application/json' } });
  const api = createReadApi({ env: { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'k', SUPABASE2_URL: 'https://two.test', SUPABASE2_SERVICE_KEY: 'k' }, fetchFn, edgeCache });
  for (const query of ['game=yugioh&series=lob', 'game=yugioh', 'game=pokemon&series=m7']) { const url = new URL(`https://cardseektcg.com/api/cards?${query}`); await api.handle('cards', new Request(url), url, { waitUntil() {} }, {}); }
  const orders = keys.filter(url => url.includes('/api/cards')).map(url => new URL(url).searchParams.get('order'));
  assert.deepEqual(orders, ['printed-2', null, null]);
  assert.match(html, /selectedGame==='yugioh'\)params\.set\('order','printed-2'\)/);
  assert.match(read('ui-enhancements.js'), /targetGame==='yugioh'\?\{order:'printed-2'\}/);
});

test('深色模式：目次無圖格的深灰壓過全站無圖底色', () => {
  const weight = selector => (selector.replace(/:is\(([^,)]+)[^)]*\)/g, '$1').replaceAll(':not(#_#_)', '').match(/[.[]/g) || []).length;
  const selectors = css.split('\n').map(line => line.split('{')[0]);
  const at = text => selectors.findIndex(line => line.includes(text));
  const dark = at('body[data-view] .unified-image-fallback:not(.rgb-fallback)'), thumb = at(':is(.ms-toc-thumb,.ms-cast-art) .image-fallback.unified-image-fallback');
  assert.ok(dark >= 0 && thumb > dark, '寫在後面');
  assert.ok(weight(selectors[thumb]) >= weight(selectors[dark]), '權重不低於深色規則');
});

test('快取：遊戲王「全部卡片」的稀有度排序換新的鍵（邊緣與 KV），舊順序的第一頁不會接上新順序的第二頁', async () => {
  const edge = [], kv = [], edgeCache = { match: async request => { edge.push(new URL(request.url)); return undefined; }, put: async () => {} };
  const SNAPSHOT_KV = { get: async key => { kv.push(key); return null; }, put: async () => {} };
  const fetchFn = async url => new Response(String(url).includes('browse_rarity_values') ? '[]' : '{"cards":[],"printings":[],"images":[],"total":0}', { headers: { 'content-type': 'application/json' } });
  const env = { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'k', SUPABASE2_URL: 'https://two.test', SUPABASE2_SERVICE_KEY: 'k', SNAPSHOT_KV };
  const order = async query => {
    edge.length = kv.length = 0;
    const url = new URL(`https://cardseektcg.com/api/cards?limit=48&${query}`);
    await createReadApi({ env, fetchFn, edgeCache }).handle('cards', new Request(url), url, { waitUntil() {} }, env);
    return [edge.find(u => u.pathname.endsWith('/api/cards')).searchParams.get('order'), kv.find(key => key.includes('browse_cards_filtered'))?.split('|').slice(3).join('|')];
  };
  for (const sort of ['rarity-desc', 'rarity-asc']) assert.equal((await order(`game=yugioh&region=US&sort=${sort}`))[0], 'shown');
  assert.equal((await order('game=yugioh&region=US&sort=rarity-desc'))[1], 'rarity-desc|48|0|shown');
  assert.deepEqual(await order('game=pokemon&region=JP&sort=rarity-desc'), [null, 'rarity-desc|48|0'], '別的遊戲順序沒變，鍵也不變');
  assert.equal((await order('game=yugioh&region=US&sort=name-asc'))[0], null);
});
