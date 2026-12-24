import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const band = readFileSync(new URL('../series-band.js', import.meta.url), 'utf8');
const map = JSON.parse(readFileSync(new URL('../data/pokemon-us-jp-series-map.json', import.meta.url), 'utf8'));
const start = band.indexOf('  const POKEMON_US_JP='), end = band.indexOf('\n  }', band.indexOf('function sameSeries(')) + 4;

const series = [
  { id: 'jp-w', game: 'pokemon', region: 'JP', officialCode: 'SV11W' },
  { id: 'tw-w', game: 'pokemon', region: 'TW', officialCode: 'SV11W' },
  { id: 'us-w', game: 'pokemon', region: 'US', officialCode: 'rsv10pt5' },
  { id: 'jp-1s', game: 'pokemon', region: 'JP', officialCode: 'SV1S' },
  { id: 'us-sv1', game: 'pokemon', region: 'US', officialCode: 'sv1' }
];
const context = vm.createContext({ C: { series } });
vm.runInContext(band.slice(start, end), context);
const same = (id, region) => vm.runInContext(`sameSeries(C.series.find(r=>r.id===${JSON.stringify(id)}),${JSON.stringify(region)})?.id||null`, context);

test('series-band 的美版↔日版對照和 data/pokemon-us-jp-series-map.json 一致', () => {
  assert.deepEqual({ ...vm.runInContext('POKEMON_US_JP', context) }, Object.fromEntries(map.pairs.map(p => [p.us, p.jp])));
  assert.equal(new Set(map.pairs.map(p => p.jp.toUpperCase())).size, map.pairs.length, '日版代碼不重複（一對一）');
});

test('sameSeries：寶可夢美版只照對照表連日／台版；不在表上的不連', () => {
  assert.equal(same('us-w', 'JP'), 'jp-w');
  assert.equal(same('us-w', 'TW'), 'tw-w');
  assert.equal(same('jp-w', 'US'), 'us-w');
  assert.equal(same('tw-w', 'US'), 'us-w');
  assert.equal(same('jp-w', 'TW'), 'tw-w');
  assert.equal(same('us-sv1', 'JP'), null);
  assert.equal(same('jp-1s', 'US'), null);
});

test('cover：同系列有卡冊組和補充包時，封面用補充包', () => {
  const s = band.indexOf('  const BOOSTER_TYPE='), e = band.indexOf('\n  }', band.indexOf('function cover(')) + 4;
  const ctx = vm.createContext({
    productMatchesCategory: (row, id) => row.cat === id,
    P: [
      { seriesId: 'jp-151', imageUrl: 'file.jpg', imageKind: 'sealed-product', cat: 'sealed', productType: 'その他の商品' },
      { seriesId: 'jp-151', imageUrl: 'deck.jpg', imageKind: 'sealed-product', cat: 'decks', productType: '構築デッキ' },
      { seriesId: 'jp-151', imageUrl: 'pack.jpg', imageKind: 'sealed-product', cat: 'sealed', productType: '拡張パック' },
      { seriesId: 'tw-x', imageUrl: 'tw-deck.jpg', imageKind: 'sealed-product', cat: 'decks', productType: '構築牌組' },
      { seriesId: 'tw-x', imageUrl: 'tw-other.jpg', imageKind: 'sealed-product', cat: 'sealed', productType: '其他商品' }
    ]
  });
  vm.runInContext(band.slice(s, e), ctx);
  assert.equal(vm.runInContext(`cover({id:'jp-151'})`, ctx), 'pack.jpg');
  assert.equal(vm.runInContext(`cover({id:'tw-x'})`, ctx), 'tw-other.jpg', '沒有補充包時照舊：密封商品優先於牌組');
});
