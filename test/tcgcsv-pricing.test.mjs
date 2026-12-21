import test from 'node:test';
import assert from 'node:assert/strict';
import { mapGroupsByCode, matchGroupPrices, runTcgcsvPricing } from '../providers/tcgcsv-pricing.mjs';

const product = (productId, number) => ({ productId, extendedData: [{ name: 'Number', value: number }] });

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
