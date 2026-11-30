import test from 'node:test';
import assert from 'node:assert/strict';
import { filterListings } from '../scripts/ruten-filter-trial.mjs';

const why = (card, titles) => filterListings(titles.map((title, i) => ({ title, price: 10 + i, url: 'u' })), card);

test('pokemon: same number in another set, Japanese print, reverse holo and bundles are dropped', () => {
  const card = { game: 'pokemon', zh: '皮卡丘', num: '027', rarity: 'NONE', code: 'M6a', region: 'TW' };
  const r = why(card, [
    '寶可夢 PTCG 中文版 M6a 皮卡丘 027/103',
    '寶可夢卡牌 中文正版 30週年 027/103 皮卡丘',
    '寶可夢 PTCG 中文版 S10b 027/071 C 皮卡丘',
    '寶可夢 中文版 PROMO 027/S-P 皮卡丘',
    '寶可夢 日版 M6a 027/103 皮卡丘',
    '寶可夢 中文版 M6a 027/103 皮卡丘 球閃',
    '寶可夢 中文版 052、053、027 皮卡丘 一起賣',
    '寶可夢 中文版 M6a 027/103 皮卡丘 PSA 10'
  ]);
  assert.equal(r.raw.length, 2);
  assert.deepEqual(r.dropped.map(x => x.why), ['other-set', 'other-set', 'language', 'reverse-holo', 'not-single']);
  assert.equal(r.graded.length, 1);
});

test('rarity tokens ignore set codes like M1L, and alt art is dropped unless the card is the SP', () => {
  const pk = { game: 'pokemon', zh: '穿山鼠', num: '020', rarity: 'C', code: 'M1L', region: 'TW' };
  assert.equal(why(pk, ['寶可夢 中文版 M1L 020/063 穿山鼠']).raw.length, 1);
  const op = { game: 'onepiece', zh: '砂糖', num: 'OP10-065', rarity: 'R', code: 'OP-10' };
  assert.deepEqual(why(op, ['航海王 OP10-065 R 砂糖', '航海王 異圖 OP10-065 R 砂糖', 'OP10-065 SR 砂糖', 'One Piece OP10-065 Sugar']).dropped.map(x => x.why), ['alt-art', 'rarity:SR', 'foreign-title']);
  assert.equal(why({ ...op, rarity: 'SP卡' }, ['航海王 異圖 SP OP10-065 R 砂糖']).raw.length, 1);
});

test('placeholder prices are flagged as outliers', () => {
  const op = { game: 'onepiece', zh: '鯊星', num: 'OP11-110', rarity: 'C', code: 'OP-11' };
  const r = filterListings([5, 5, 10, 1, 99999].map(price => ({ title: 'OP11-110 C 鯊星', price })), op);
  assert.deepEqual(r.raw.map(x => x.outlier), [false, false, false, true, true]);
});
