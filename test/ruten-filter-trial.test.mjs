import test from 'node:test';
import assert from 'node:assert/strict';
import { filterListings, dropOutliers } from '../providers/ruten-filter.mjs';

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

test('dragon ball: star parallels, CGC gold labels and unrelated items with the same number', () => {
  const db = { game: 'dragonball-fw', zh: '布瑪/孫悟空：少年期', num: 'SB01-057', rarity: 'SR', code: 'SB01', region: 'TW' };
  const r = why(db, ['龍珠 融合世界 SB01-057 布林瑪少年孫悟空 SR卡', '七龍珠 SB01-057 SR★ 布林瑪', '七龍珠 SB01-057 SR星 布林瑪', '明星書籍內頁專賣SB01-057王菲報導', '七龍珠 CGC金10 SB01-057 SR']);
  assert.equal(r.raw.length, 1);
  assert.deepEqual(r.dropped.map(x => x.why), ['alt-art', 'alt-art', 'no-name']);
  assert.equal(r.graded.length, 1);
});

test('onepiece: starter deck reprints (ST23/ST-26) are dropped as other-set unless the card belongs to that deck', () => {
  const op = { game: 'onepiece', zh: '羅羅亞·索隆', num: 'OP01-025', rarity: 'SR', code: 'OP-01' };
  const r = why(op, ['航海王 OP01-025 SR 索隆', '航海王 ST23 重印 OP01-025 SR 索隆', '航海王 ST-26 預組 OP01-025 SR 索隆']);
  assert.equal(r.raw.length, 1);
  assert.deepEqual(r.dropped.map(x => x.why), ['other-set', 'other-set']);
  const st = { game: 'onepiece', zh: '紅髮傑克', num: 'ST23-001', rarity: 'SR', code: 'ST-23' };
  assert.equal(why(st, ['航海王 ST23 ST23-001 SR 紅髮傑克']).raw.length, 1);
});

test('placeholder prices (9999/99999/999999 or <=1) are always outliers regardless of listing count', () => {
  for (const price of [9999, 99999, 999999, 1, 0]) {
    assert.deepEqual(dropOutliers([{ title: '單筆佔位', price }]).map(x => x.outlier), [true], `price=${price}`);
  }
  assert.deepEqual(dropOutliers([{ title: '正常1', price: 120 }, { title: '佔位', price: 9999 }]).map(x => x.outlier), [false, true]);
});
