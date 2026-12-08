import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../collection-store.js', import.meta.url), 'utf8');
const win = {};
new Function('window', source)(win);
const CS = win.CollectionStore;

test('missingListText: formats header, card lines in order, and source url', () => {
  const text = CS.missingListText({
    gameName: '寶可夢',
    seriesName: 'SV9 對戰搭檔',
    total: 120,
    cards: [
      { number: 'SV9-012', name: '皮卡丘 ex', rarity: 'RR' },
      { number: 'SV9-013', name: '雷丘', rarity: 'R' }
    ],
    url: 'https://cardseektcg.com/?game=pokemon&series=sv9'
  });
  assert.equal(text, [
    '【CardSeek 缺卡清單】寶可夢｜SV9 對戰搭檔（缺 2／共 120）',
    'SV9-012 皮卡丘 ex RR',
    'SV9-013 雷丘 R',
    '清單來源：https://cardseektcg.com/?game=pokemon&series=sv9'
  ].join('\n'));
});

test('missingListText: omits blank fields without extra spaces and omits url line when empty', () => {
  const text = CS.missingListText({
    gameName: '寶可夢',
    seriesName: '',
    total: 10,
    cards: [
      { number: '', name: '皮卡丘', rarity: '' },
      { number: '002', name: '', rarity: 'SR' },
      { number: '  ', name: '  ', rarity: null }
    ],
    url: ''
  });
  assert.equal(text, [
    '【CardSeek 缺卡清單】寶可夢（缺 3／共 10）',
    '皮卡丘',
    '002 SR'
  ].join('\n'));
  assert.doesNotMatch(text, /清單來源/);
  assert.doesNotMatch(text, /  /);
});

test('collectionListText: preserves first-seen group order, writes ×1, and formats condition code', () => {
  const text = CS.collectionListText({
    items: [
      { gameName: '寶可夢', seriesName: 'SV9 對戰搭檔', number: 'SV9-012', name: '皮卡丘 ex', rarity: 'RR', quantity: 2, condition: 'NM' },
      { gameName: '航海王', seriesName: 'OP-05', number: 'OP05-119', name: '魯夫', rarity: 'SEC', quantity: 1, condition: '' },
      { gameName: '寶可夢', seriesName: 'SV9 對戰搭檔', number: 'SV9-020', name: '超夢', rarity: 'SAR', quantity: 1, condition: 'LP' }
    ],
    url: 'https://cardseektcg.com'
  });
  assert.equal(text, [
    '【CardSeek 收藏清單】共 4 張',
    '■ 寶可夢｜SV9 對戰搭檔',
    'SV9-012 皮卡丘 ex RR ×2（NM）',
    'SV9-020 超夢 SAR ×1（LP）',
    '■ 航海王｜OP-05',
    'OP05-119 魯夫 SEC ×1',
    '清單來源：https://cardseektcg.com'
  ].join('\n'));
});

test('collectionListText: omits empty fields, missing seriesName, and empty url without extra spaces', () => {
  const text = CS.collectionListText({
    items: [
      { gameName: '七龍珠', seriesName: '', number: '', name: '孫悟空', rarity: '', quantity: 3, condition: 'HP' },
      { gameName: '', seriesName: '', number: 'PROMO-1', name: '', rarity: 'PR', quantity: 0, condition: null }
    ]
  });
  assert.equal(text, [
    '【CardSeek 收藏清單】共 4 張',
    '■ 七龍珠',
    '孫悟空 ×3（HP）',
    'PROMO-1 PR ×1'
  ].join('\n'));
  assert.doesNotMatch(text, /清單來源/);
  assert.doesNotMatch(text, /（）/);
  assert.doesNotMatch(text, /  /);
});

test('ui wiring: series #copyMissing visibility, manage menu item, and 44px touch target', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  assert.match(ui, /p\.missing>0\?`<button type="button" id="copyMissing">\$\{t\('複製缺卡清單'\)\}<\/button>`:''/);
  assert.match(ui, /<button type="button" role="menuitem" data-coll-copy-text title="複製成 PTT／LINE 可貼的文字">複製收藏清單<\/button>/);
  assert.match(ui, /'collCopyText' in item\.dataset/);
  assert.match(ui, /\.series-progress #copyMissing\{[^}]*min-height:44px/);
  assert.match(ui, /navigator\.clipboard\?\.writeText/);
  assert.match(ui, /document\.execCommand\?\.\('copy'\)/);
  assert.match(ui, /createElement\('dialog'\)/);
  assert.match(ui, /announceLive\(msg\)/);
});

