import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEnJa, resolveEnToJa } from '../scripts/fill-pokemon-en-ja-names.mjs';

const map = buildEnJa({ species: { 'ラルトス': 'Ralts', 'カメックス': 'Blastoise', "カモネギ": 'Farfetch’d', 'ガーディ': 'Growlithe' }, items: {}, trainers: { 'ナンジャモ': 'Iono' } });

test('英文卡名反查日文：整名、後綴、前綴、基本能量；不確定的不猜', () => {
  assert.equal(resolveEnToJa('Ralts', map), 'ラルトス');
  assert.equal(resolveEnToJa('Blastoise ex', map), 'カメックスex');
  assert.equal(resolveEnToJa('Blastoise-GX', map), 'カメックスGX');
  assert.equal(resolveEnToJa('Hisuian Growlithe', map), 'ヒスイガーディ');
  assert.equal(resolveEnToJa("Farfetch'd", map), 'カモネギ');
  assert.equal(resolveEnToJa('Iono', map), 'ナンジャモ');
  assert.equal(resolveEnToJa('Water Energy', map), '基本水エネルギー');
  assert.equal(resolveEnToJa("Blaine's Blastoise", map), null);
  assert.equal(resolveEnToJa('Ralts δ', map), null);
});

test('同一個英文名對到兩個日文名就作廢', () => {
  const dup = buildEnJa({ species: {}, items: { 'キズぐすり': 'Potion', 'きずぐすり': 'Potion' }, trainers: {} });
  assert.equal(resolveEnToJa('Potion', dup), null);
});
