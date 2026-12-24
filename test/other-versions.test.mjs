import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { matchVersions, refreshVersionPrices, versionTags } from '../providers/other-versions.mjs';
import { canonicalizeCatalog } from '../providers/catalog-core.mjs';
import { insertSql, rollbackSql } from '../scripts/import-other-versions.mjs';

// ADR 0075：英文版寶可夢的蓋章版、異工藝、大尺寸卡掛在既有的卡下面。分不出來就不收，也不建新卡。
const p = (productId, name, number, extra = {}) => ({ productId, name, imageCount: 1, extendedData: [{ name: 'Rarity', value: 'Common' }, ...(number ? [{ name: 'Number', value: number }] : [])], ...extra });
const card = (series, number, name, product = null) => ({ id: `pokemon-pokemontcg-${series}-${number}`, series: `pokemon-pokemontcg-${series}`, number, name, product });
const BASE = [['1', 'Alakazam'], ['8', 'Machamp'], ['11', 'Grookey'], ['20', 'Ditto'], ['30', "Iono's Tadbulb"]];
const cards = [
  ...BASE.map(([n, name]) => card('aa1', n, name)), card('bb1', '8', 'Machamp'), card('bb1', '9', 'Mew'), card('bb1', '10', 'Muk'),
  card('basep', '6', 'Arcanine'), card('basep', '11', 'Eevee'), card('basep', '47', 'Mew'), card('sve', '4', 'Basic Lightning Energy')
];
const main = [
  { groupId: 1, products: BASE.map(([n, name], i) => p(100 + i, name, `${n.padStart(3, '0')}/102`)) },
  { groupId: 2, products: [p(200, 'Machamp', '008/111'), p(201, 'Mew', '009/111'), p(202, 'Muk', '010/111')] },
  { groupId: 1418, products: [p(300, 'Arcanine', '06/53'), p(301, 'Eevee', '11/53'), p(302, 'Mew (47)', '47/53'), p(303, 'Eevee (JR East Stamp Rally)', '11/53')] },
  { groupId: 3, products: [p(400, 'Basic Lightning Energy', '004')] }
];
const run = groups => matchVersions({ cards, main, groups });

test('卡號、總張數、卡名都相同才掛上去；價格依工藝分開', () => {
  const { rows, skipped } = run([{ groupId: 22880, products: [p(1, 'Machamp - 008/102 (Cosmos Holofoil)', '008/102'), p(2, 'Machamp - 008/111', '008/111'), p(3, 'Pikachu - 011/102', '011/102'), p(4, 'Machamp - 008/099', '008/099'), p(5, 'Fire Energy', null)],
    prices: [{ productId: 1, subTypeName: 'Normal', marketPrice: 1.234 }, { productId: 1, subTypeName: 'Holofoil', marketPrice: 5 }, { productId: 2, subTypeName: 'Normal', marketPrice: null }] }]);
  assert.deepEqual(rows.map(r => [r.productId, r.cardId, r.kind, r.note, r.usd]), [
    [1, 'pokemon-pokemontcg-aa1-8', 'prize-pack', 'Cosmos Holo', { Normal: 1.23, Holofoil: 5 }], [2, 'pokemon-pokemontcg-bb1-8', 'prize-pack', null, null]]);
  assert.deepEqual(skipped.map(s => [s.productId, s.why]), [[3, 'name-differs'], [4, 'no-card'], [5, 'no-number']]);
});

test('特典系列的原版不算其他版本，蓋章的才算；早期特典印 06/53 也一樣', () => {
  const { rows } = run([{ groupId: 1418, products: main[2].products, prices: [] }]);
  assert.deepEqual(rows.map(r => [r.productId, r.cardId]), [[303, 'pokemon-pokemontcg-basep-11']]);
  assert.throws(() => run([{ groupId: 1423, products: main[2].products, prices: [] }]), /1423/);
});

test('MEE 能量、圖和卡號矛盾的商品、整組賣的 V-UNION 都不掛', () => {
  const { rows, skipped } = run([{ groupId: 22880, products: [p(1, 'Basic Lightning Energy - 004', '004'), p(2, 'Basic Lightning Energy - MEE 004', '004'), p(695476, 'Grookey (Library Exclusive)', '011/102'), p(3, 'Mew V-Union (SWSH1-4) [Set of 4]', '009/111')], prices: [] }]);
  assert.deepEqual(rows.map(r => r.productId), [1]);
  assert.deepEqual(skipped.map(s => s.why), ['no-card', 'image-differs', 'set-of-cards']);
});

test('標示：牌組裡的位置與系列名不算，名次、選手、年份要留', () => {
  assert.equal(versionTags('Bunnelby (4)'), '');
  assert.equal(versionTags('Druddigon - 94/135 (BW Plasma Storm)'), '');
  assert.equal(versionTags('Delibird - 38/149 (Pokemon League) [3rd Place]'), 'Pokemon League · 3rd Place');
  assert.equal(versionTags('Jolteon Star - 2007 (Tom Roos)'), '2007 · Tom Roos');
  assert.equal(versionTags('Fire Energy (2024)'), '2024');
});

test('每日對價：所有系列抓完一次更新，不碰 price_snapshots；有檔案抓不到時其他照寫，最後報錯', async () => {
  const calls = [], db = async (path, init) => { calls.push([path, JSON.parse(init.body)]); return 1; };
  const fetchFn = async url => ({ ok: true, json: async () => ({ results: /\/22880\/prices$/.test(url) ? [{ productId: 1, subTypeName: 'Normal', marketPrice: 2.5 }, { productId: 2, subTypeName: 'Normal', marketPrice: 0 }, { subTypeName: 'Normal', marketPrice: 9 }] : [] }) });
  await refreshVersionPrices({ db, fetchFn, gapMs: 0, now: () => new Date('2026-12-25T00:00:00Z'), log: {} });
  assert.deepEqual(calls, [['/rpc/refresh_other_version_prices', { p_prices: { 1: { Normal: 2.5 } }, p_day: '2026-12-25' }]]);
  const partly = async url => (/\/1539\//.test(url) ? { ok: false, status: 503 } : fetchFn(url));
  await assert.rejects(refreshVersionPrices({ db, fetchFn: partly, gapMs: 0, log: {} }), /1539 TCGCSV_HTTP_503/);
  assert.deepEqual(calls[1][1].p_prices, { 1: { Normal: 2.5 } });
});

test('匯入只新增、可依批次撤回；引號會跳脫', () => {
  const sql = insertSql([{ productId: 1, cardId: 'x', kind: 'store', note: "Toys R' Us Promo", image: true, usd: null }], { batch: 'b1', pricedOn: '2026-12-24' });
  assert.match(sql, /Toys R'' Us Promo/);
  assert.match(sql, /on conflict \(product_id\) do nothing/);
  assert.doesNotMatch(sql, /do update|delete |tcg_printings|insert into public\.tcg_cards/i);
  assert.match(rollbackSql('b1'), /delete from public\.card_other_versions where batch = 'b1'/);
});

test('資料表只有 service_role 能用；其他版本只從 get_card_detail 給出去', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261224120000_card_other_versions.sql', import.meta.url), 'utf8');
  assert.match(sql, /enable row level security/);
  assert.match(sql, /revoke all on table public\.card_other_versions from public, anon, authenticated/);
  assert.match(sql, /when p\.region = 'US' then/);
  assert.equal(sql.match(/create or replace function/gi).length, 2);
});

// 卡片詳情的 API 沒有為這個欄位寫任何程式，靠的是 canonicalizeCatalog 保留 printing 的其他欄位；改那裡會先在這裡失敗。
test('卡片詳情把 otherVersions 原樣帶到前端，卡片本身的價格、張數與版本數不變', () => {
  const versions = [{ productId: 1, kind: 'jumbo', note: null, image: true, usd: { Normal: 3 }, pricedOn: '2026-12-24' }];
  const row = other => ({ id: 'c1', game: 'pokemon', nameEn: 'Mew', printings: [{ id: 1, cardId: 'c1', region: 'US', language: 'en-US', ...other }] });
  const [plain] = canonicalizeCatalog({ cards: [row({})] }).cards, [full] = canonicalizeCatalog({ cards: [row({ otherVersions: versions })] }).cards;
  assert.deepEqual(full.printings[0].otherVersions, versions);
  delete full.printings[0].otherVersions;
  assert.deepEqual(full, plain);
});
