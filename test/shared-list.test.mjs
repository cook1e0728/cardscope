// ADR 0064 提案 A：免登入唯讀圖文分享清單網址（?view=list）編解碼、30 張上限、安全過濾、絕不洩露隱私欄位與 SEO noindex。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pageSitemapEntries, viewSeo } from '../providers/seo.mjs';

const win = {};
new Function('window', readFileSync(new URL('../collection-store.js', import.meta.url), 'utf8'))(win);
const CS = win.CollectionStore;

test('encodeSharedList: deduplicates, caps at 30, drops unsafe/XSS IDs, never leaks note/cost/syncCode', () => {
  assert.equal(CS.SHARED_LIST_MAX, 30);
  const items = [
    { id: 'pokemon-jp-sv6a-039', note: '私密備註', cost: 2500, syncCode: 'SECRET-CODE' },
    { id: 'pokemon-jp-sv6a-039', note: '重複' },
    { id: '__proto__' },
    { id: 'constructor' },
    { id: 'prototype' },
    { id: '<script>alert(1)</script>' },
    { id: 'bad,comma' },
    { id: 'bad&param=1' },
    { id: 'bad space' },
    { id: 'onepiece-op05-119-jp' },
    { id: 'union-arena-ua01bt-cgh-1-004-p1' }
  ];
  const encoded = CS.encodeSharedList({ kind: 'wish', items });
  assert.deepEqual(encoded, {
    kind: 'wish',
    ids: ['pokemon-jp-sv6a-039', 'onepiece-op05-119-jp', 'union-arena-ua01bt-cgh-1-004-p1'],
    truncated: false,
    total: 3
  });
  const serialized = JSON.stringify(encoded);
  assert.doesNotMatch(serialized, /私密備註|2500|SECRET-CODE/);

  // 超過 30 張自動截斷並標記 truncated + total
  const many = Array.from({ length: 35 }, (_, i) => ({ id: `card-${i + 1}` }));
  const capped = CS.encodeSharedList({ kind: 'trade', items: many });
  assert.equal(capped.kind, 'trade');
  assert.equal(capped.ids.length, 30);
  assert.equal(capped.truncated, true);
  assert.equal(capped.total, 35);
  assert.equal(capped.ids[0], 'card-1');
  assert.equal(capped.ids[29], 'card-30');

  // 未知 kind 退回 coll
  assert.equal(CS.encodeSharedList({ kind: 'admin', items: ['card-1'] }).kind, 'coll');
});

test('decodeSharedList: validates kind & IDs strictly, enforces 30-card limit, round-trips URL query', () => {
  const encoded = CS.encodeSharedList({ kind: 'wish', items: ['pokemon-jp-sv6a-039', 'onepiece-op05-119-jp'] });
  const qs = `?view=list&t=${encoded.kind}&ids=${encoded.ids.map(encodeURIComponent).join(',')}`;
  assert.deepEqual(CS.decodeSharedList(qs), {
    kind: 'wish',
    ids: ['pokemon-jp-sv6a-039', 'onepiece-op05-119-jp']
  });
  assert.deepEqual(CS.decodeSharedList(new URLSearchParams(qs)), {
    kind: 'wish',
    ids: ['pokemon-jp-sv6a-039', 'onepiece-op05-119-jp']
  });

  // 過濾惡意字元與重複項、未知 t 退回 coll、上限 30
  const dirty = Array.from({ length: 35 }, (_, i) => `c-${i}`).concat(['__proto__', '<b>x</b>', 'c-0']).join(',');
  const decoded = CS.decodeSharedList(`t=evil&ids=${encodeURIComponent(dirty)}`);
  assert.equal(decoded.kind, 'coll');
  assert.equal(decoded.ids.length, 30);
  assert.ok(!decoded.ids.includes('__proto__'));
  assert.ok(!decoded.ids.includes('<b>x</b>'));

  // 空／壞輸入不拋例外
  for (const empty of ['', null, undefined, '?view=list', '?view=list&t=wish&ids=']) {
    assert.deepEqual(CS.decodeSharedList(empty).ids, []);
  }
});

test('?view=list SEO is noindex and excluded from pages.xml sitemap (no kv-snapshots rebuild required)', () => {
  const seo = viewSeo({ view: 'list', baseUrl: 'https://cardseektcg.com' });
  assert.ok(seo);
  assert.equal(seo.noindex, true);
  assert.match(seo.title, /分享清單/);
  assert.equal(pageSitemapEntries('https://cardseektcg.com', ['pokemon']).some(e => e.loc.includes('view=list')), false);
});

test('sharedListCardRow: 詳細資料轉成指定實體版本的卡牆列（不顯示 [object Object]、不換成一般版）', () => {
  const detail = {
    id: 'onepiece-eb05-016', canonicalId: 'onepiece-eb05-016', game: { id: 'onepiece', nameZh: '航海王' }, rarity: 'SR', seriesId: 'onepiece-official-eb-05',
    imageUrl: 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-016.png', series: { id: 'x' }, printingSeries: [], physicalCardIds: ['a'],
    printings: [
      { cardId: 'onepiece-official-eb05-016', region: 'TW', rarity: 'SR', imageUrl: 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-016.png' },
      { cardId: 'onepiece-official-eb05-016-p2', region: 'ASIA', rarity: 'SP CARD', imageUrl: 'https://asia-en.onepiece-cardgame.com/images/cardlist/card/EB05-016_p2.png' },
      { cardId: 'onepiece-official-eb05-016-p2', region: 'TW', rarity: 'SP卡', seriesId: 'onepiece-official-tw-eb-05', imageUrl: 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/EB05-016_p2.png' }
    ]
  };
  const row = CS.sharedListCardRow(detail, 'onepiece-official-eb05-016-p2');
  assert.equal(row.id, 'onepiece-official-eb05-016-p2');
  assert.equal(row.game, 'onepiece');
  assert.equal(row.rarity, 'SR', 'a shared multi-region ID does not borrow one printing\'s rarity');
  assert.equal(row.region, '', 'a shared multi-region ID stays unknown');
  assert.equal(row.__regionAmbiguous, true);
  assert.equal(row.__ambiguous, true);
  assert.equal(row.imageUrl, detail.imageUrl, 'an ambiguous row does not borrow one region printing\'s image');
  assert.equal(row.printings.length, 2);
  assert.ok(row.printings.every(p => p.cardId === 'onepiece-official-eb05-016-p2'));
  assert.equal(row.series, undefined);
  assert.equal(CS.sharedListCardRow(null, 'x'), null);
});
