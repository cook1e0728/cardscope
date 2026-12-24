import test from 'node:test';
import assert from 'node:assert/strict';
import { GROUP_OVERRIDES, mapGroupsByCode, matchGroupPrices, runTcgcsvPricing } from '../providers/tcgcsv-pricing.mjs';

const product = (productId, number, name) => ({ productId, name, extendedData: [{ name: 'Number', value: number }] });
const price = productId => ({ productId, subTypeName: 'Normal', marketPrice: productId });
const pairs = (cards, products) => matchGroupPrices(cards, products, products.map(p => price(p.productId))).map(m => [m.cardId, m.productId]);

test('系列代號重複就不對應', () => {
  const map = mapGroupsByCode([{ groupId: 1, abbreviation: 'M7' }, { groupId: 2, abbreviation: 'MF' }, { groupId: 3, abbreviation: 'mf' }]);
  assert.equal(map.get('m7'), 1);
  assert.equal(map.has('mf'), false);
});

test('卡號兩邊都只能有一張，才配價格', () => {
  const cards = [{ id: 'a', number: '001' }, { id: 'b', number: '002' }, { id: 'c', number: '003' }, { id: 'd', number: '003' }];
  const products = [product(10, '001/078'), product(20, '002/078'), product(21, '002/078'), product(30, '003/078')];
  const prices = [{ productId: 10, subTypeName: 'Holofoil', marketPrice: 1.234 }, { productId: 10, subTypeName: 'Normal', marketPrice: null }, { productId: 20, subTypeName: 'Normal', marketPrice: 5 }, { productId: 30, subTypeName: 'Normal', marketPrice: 9 }];
  assert.deepEqual(matchGroupPrices(cards, products, prices), [{ cardId: 'a', productId: 10, variant: 'tcgcsv-holofoil', amount: 1.23 }]);
});

test('鏡閃版不算同號重複；寶可夢名字對不上就不配；道具名裡有寶可夢名不誤擋', () => {
  const cards = [{ id: 'a', number: '001', name: 'ビードル' }, { id: 'b', number: '002', name: 'ママンボウ' }, { id: 'c', number: '003', name: 'リーリエのピッピ人形' }, { id: 'd', number: '004', name: 'ニドラン♀' }];
  const products = [product(1, '001/070', 'Weedle'), product(2, '001/070', 'Weedle (Mirror Holofoil)'), product(3, '002/020', 'Growlithe'), product(4, '003/049', "Lillie's Poke Doll - 043/049"), product(5, '004/070', 'Nidoran F')];
  assert.deepEqual(pairs(cards, products), [['a', 1], ['c', 4], ['d', 5]]);
});

test('沒有卡號的初代系列用卡名配，同名兩張就不配', () => {
  const plain = (productId, name) => ({ productId, name, extendedData: [{ name: 'Rarity', value: 'Common' }] });
  const cards = [{ id: 'a', number: '017', name: 'わるいリザードン' }, { id: 'b', number: '036', name: 'マチスのピカチュウ' }, { id: 'c', number: '002', name: 'エリカのナゾノクサ' }, { id: 'd', number: '003', name: 'エリカのナゾノクサ' }];
  assert.deepEqual(pairs(cards, [plain(1, 'Dark Charizard'), plain(2, "Lt. Surge's Pikachu"), plain(3, "Erika's Oddish")]), [['a', 1], ['b', 2]]);
});

test('代號對不上的系列用對照表，共用同一系列的牌組只抓一次', async () => {
  const urls = [];
  const db = async path => path === '/rpc/price_tcgcsv_targets' ? [{ official_code: 'CS1t', cards: [{ id: 'a', number: '001' }] }, { official_code: 'CS1p', cards: [{ id: 'b', number: '004' }] }] : null;
  const files = { groups: [], [`${GROUP_OVERRIDES.cs1t}/products`]: [product(1, '001/009'), product(2, '004/009')], [`${GROUP_OVERRIDES.cs1t}/prices`]: [price(1), price(2)] };
  const result = await runTcgcsvPricing({ db, dryRun: true, gapMs: 0, log: {}, fetchFn: async url => { urls.push(url); return { ok: true, json: async () => ({ results: files[url.split('/85/')[1]] }) }; } });
  assert.deepEqual([result.unmapped, result.cards, urls.length], [0, 2, 3]);
});

test('寫入沿用快照規則：沒變不寫、跌破 0.5 照寫一筆', async () => {
  const writes = [], today = '2026-12-22';
  const db = async (path, init) => {
    if (path.startsWith('/rpc/database_size') || path.includes('database_size')) return 100;
    if (path === '/rpc/price_tcgcsv_targets') return [{ official_code: 'M7', cards: [{ id: 'a', number: '1' }, { id: 'b', number: '2' }, { id: 'c', number: '3' }] }];
    if (path.startsWith('/price_snapshots?select')) return [
      { card_id: 'a', variant: 'tcgcsv-normal', snapshot_date: '2026-12-20', amount: 2 },
      { card_id: 'b', variant: 'tcgcsv-normal', snapshot_date: '2026-12-20', amount: 0.9 }];
    if (path.startsWith('/price_snapshots?on_conflict')) { writes.push(...JSON.parse(init.body)); return null; }
    throw new Error(path);
  };
  const files = { groups: [{ groupId: 7, abbreviation: 'M7' }], '7/products': [product(1, '001/100'), product(2, '002/100'), product(3, '003/100')],
    '7/prices': [{ productId: 1, subTypeName: 'Normal', marketPrice: 2.01 }, { productId: 2, subTypeName: 'Normal', marketPrice: 0.3 }, { productId: 3, subTypeName: 'Normal', marketPrice: 0.2 }] };
  const fetchFn = async url => ({ ok: true, json: async () => ({ results: files[url.split('/85/')[1]] }) });
  const result = await runTcgcsvPricing({ db, fetchFn, now: () => new Date(`${today}T19:00:00Z`), gapMs: 0, log: {} });
  assert.deepEqual(writes.map(w => [w.card_id, w.variant, w.amount, w.snapshot_date]), [['b', 'tcgcsv-normal', 0.3, today]]);
  assert.deepEqual(result.skipped, { unchanged: 1, below: 1 });
});

test('帶商品編號的老卡直接用編號對價格，沒有卡號也可以；系列用資料庫給的 groupId', async () => {
  const db = async path => path === '/rpc/price_tcgcsv_targets' ? [{ official_code: 'neo1', group_id: 23727, cards: [{ id: 'a', number: null, name: 'チコリータ', product: '9' }, { id: 'b', number: null, name: 'ワニノコ', product: '8' }] }] : null;
  const files = { groups: [], '23727/products': [{ productId: 9, name: 'Chikorita', extendedData: [] }], '23727/prices': [price(9)] };
  const result = await runTcgcsvPricing({ db, dryRun: true, gapMs: 0, log: {}, fetchFn: async url => ({ ok: true, json: async () => ({ results: files[url.split('/85/')[1]] }) }) });
  assert.deepEqual(result.samples.map(m => [m.cardId, m.productId, m.amount]), [['a', 9, 9]]);
});
