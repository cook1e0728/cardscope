import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCards, cardsSql } from '../scripts/import-pokemon-jp-tcgplayer.mjs';

const p = (productId, name, number, rarity = 'Common', type) => ({ productId, name, extendedData: [{ name: 'Rarity', value: rarity }, ...(number ? [{ name: 'Number', value: number }] : []), ...(type ? [{ name: 'CardType', value: type }] : [])] });
const JA = { Plusle: 'プラスル', Mewtwo: 'ミュウツー', Totodile: 'ワニノコ', "Rocket's Zapdos": 'R団のサンダー' };
const build = products => buildCards({ code: 'PCG-P', products, nameJa: n => JA[n.replace(/ [(-].*$/, '')] || null, nameZh: ja => ({ プラスル: '正電拍拍', ミュウツー: '超夢' })[ja], hasImage: id => id !== 4 });

test('鏡閃、同號同名重複與基本能量不收，特殊能量保留', () => {
  const cards = build([p(2, 'Plusle (First Print)', '004/PLAY'), p(1, 'Plusle', '004/PLAY'), p(3, 'Mewtwo (Mirror Holofoil)', '005/PLAY'), p(5, 'Basic Water Energy 011/015', '011/015'), p(6, 'Metal Energy (Special)', '016/015', 'Common', 'Special Energy')]);
  assert.deepEqual(cards.map(c => [c.id, c.product]), [['pokemon-tcgplayer-ja-pcg-p-004', '1'], ['pokemon-tcgplayer-ja-pcg-p-016', '6']]);
});

test('沒卡號用商品編號；同號不同卡都留；δ 接在名字後面；不猜名字', () => {
  const cards = build([p(4, 'Totodile', null), p(7, 'Mewtwo (Delta Species) - 107/PCG-P', '107/PCG-P', 'None'), p(8, "Rocket's Zapdos", '009/011'), p(9, 'Unknown Thing', '009/011')]);
  const by = Object.fromEntries(cards.map(c => [c.product, c]));
  assert.equal(by[4].id, 'pokemon-tcgplayer-ja-pcg-p-tp4');
  assert.equal(by[4].image, false);
  assert.deepEqual([by[7].ja, by[7].zh, by[7].en, by[7].number, by[7].rarity], ['ミュウツー δ', '超夢 δ', 'Mewtwo δ', '107', null]);
  assert.deepEqual([by[8].id, by[9].id, by[9].ja], ['pokemon-tcgplayer-ja-pcg-p-009-tp8', 'pokemon-tcgplayer-ja-pcg-p-009-tp9', null]);
});

test('卡名裡的單引號會跳脫，既有卡不會被改寫', () => {
  const sql = cardsSql({ code: 'P', date: null }, build([p(8, "Rocket's Zapdos", '009/P')]), 'b');
  assert.match(sql, /Rocket''s Zapdos/);
  assert.match(sql, /on conflict \(id\) do nothing/);
  assert.doesNotMatch(sql, /do update|delete /i);
});
