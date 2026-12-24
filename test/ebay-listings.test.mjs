import test from 'node:test';
import assert from 'node:assert/strict';
import { ebayQuery, titleHasNumber, normalizeCardNumber, summarizeListing, createEbayListings, isAltArt, pickListings, pickTier, ebayTierQueries } from '../providers/ebay-listings.mjs';

const item = (over = {}) => ({
  itemId: 'v1|123|0', title: 'Pokemon Pikachu 025/165 SV2a 151 NM', price: { value: '4.50', currency: 'USD' }, condition: 'Near Mint or Better',
  seller: { username: 'card_shop' }, image: { imageUrl: 'https://i.ebayimg.com/images/g/abc/s-l225.jpg' }, itemWebUrl: 'https://www.ebay.com/itm/123',
  shippingOptions: [{ shippingCost: { value: '1.25', currency: 'USD' } }], ...over
});
const search = items => ({ ok: true, status: 200, json: async () => ({ itemSummaries: items }) });
const tokenOk = (expires = 7200) => ({ ok: true, status: 200, json: async () => ({ access_token: 'T', expires_in: expires }) });
const clock = (iso = '2026-11-17T00:00:00Z') => { let t = Date.parse(iso); const now = () => t; now.add = ms => { t += ms; }; return now; };
function make(overrides = {}, searchItems = [item()]) {
  const calls = [];
  const fetchFn = async (url, opts = {}) => { calls.push({ url: String(url), opts }); return String(url).includes('oauth2') ? tokenOk() : search(searchItems); };
  return { calls, lookup: createEbayListings({ clientId: 'id', clientSecret: 'secret', fetchFn, ...overrides }) };
}

test('query joins name, set and number and rejects unsafe input', () => {
  const q = ebayQuery({ name: 'Pikachu', set: 'SV2a', number: '025/165' });
  assert.equal(q.params.q, 'Pikachu SV2a 025/165');
  assert.equal(q.params.category_ids, '183454');
  assert.equal(q.params.filter, 'buyingOptions:{FIXED_PRICE}');
  assert.equal(ebayQuery({ name: 'Pikachu', number: '25' }).params.q, 'Pikachu 25');
  for (const bad of [{ name: '', number: '1' }, { name: 'Pikachu' }, { name: 'a<b', number: '1' }, { name: 'Pikachu', set: 'a b', number: '1' }, { name: 'Pikachu', number: '1;2' }, { name: 'x'.repeat(61), number: '1' }]) assert.equal(ebayQuery(bad), null);
});

test('the title must contain the card number, with zeros normalized', () => {
  assert.equal(normalizeCardNumber('025/165'), '25/165');
  assert.equal(titleHasNumber('Pikachu 25/165', '025/165'), true);
  assert.equal(titleHasNumber('Pikachu 025/165', '25/165'), true);
  assert.equal(titleHasNumber('Pikachu 025/165', '25'), true);
  assert.equal(titleHasNumber('Pikachu 025/193', '25/165'), false);
  assert.equal(titleHasNumber('Pikachu 25th anniversary', '25'), false);
  assert.equal(titleHasNumber('Pikachu PSA 10', '10'), false);
  assert.equal(titleHasNumber('Pikachu SV025', 'SV025'), true);
  assert.equal(titleHasNumber('Pikachu no number', '25/165'), false);
});

test('listings without the card number are dropped and eBay order is kept', async () => {
  const { lookup } = make({}, [item({ itemId: 'a', title: 'Pikachu 25/165' }), item({ itemId: 'wrong', title: 'Pikachu 58/102' }), item({ itemId: 'b', title: 'Pikachu 025/165 holo' })]);
  const result = await lookup({ name: 'Pikachu', set: 'SV2a', number: '25/165' });
  assert.deepEqual(result.items.map(i => i.itemId), ['a', 'b']);
  assert.equal(result.status, 'ok');
  const none = await make({}, [item({ title: 'Raichu 26/165' })]).lookup({ name: 'Pikachu', number: '25/165' });
  assert.deepEqual([none.status, none.items], ['no-match', []]);
});

test('output keeps only the fields the display needs', async () => {
  const { lookup } = make();
  const [row] = (await lookup({ name: 'Pikachu', set: 'SV2a', number: '25' })).items;
  assert.deepEqual(row, {
    itemId: 'v1|123|0', title: 'Pokemon Pikachu 025/165 SV2a 151 NM', price: { value: '4.50', currency: 'USD' }, shipping: { value: '1.25', currency: 'USD' },
    condition: 'Near Mint or Better', seller: 'card_shop', image: 'https://i.ebayimg.com/images/g/abc/s-l225.jpg', itemWebUrl: 'https://www.ebay.com/itm/123', itemEndDate: null
  });
});

test('links and images outside the eBay allowlist are dropped', () => {
  assert.equal(summarizeListing(item({ itemWebUrl: 'http://www.ebay.com/itm/1' })), null);
  assert.equal(summarizeListing(item({ itemWebUrl: 'https://evil.com/itm/1' })), null);
  assert.equal(summarizeListing(item({ itemWebUrl: 'https://ebay.com.evil.com/itm/1' })), null);
  assert.equal(summarizeListing(item({ itemWebUrl: 'https://user:pw@www.ebay.com/itm/1' })), null);
  assert.equal(summarizeListing(item({ itemWebUrl: 'javascript:alert(1)' })), null);
  assert.equal(summarizeListing(item({ image: { imageUrl: 'https://evil.com/a.jpg' } })).image, null);
  assert.equal(summarizeListing(item({ image: { imageUrl: 'http://i.ebayimg.com/a.jpg' } })).image, null);
  assert.equal(summarizeListing(item({ price: { value: 'abc', currency: 'USD' } })), null);
});

test('missing keys return an empty enabled:false result without calling eBay', async () => {
  const calls = [];
  const lookup = createEbayListings({ clientId: '', clientSecret: '', fetchFn: async url => { calls.push(url); } });
  assert.deepEqual(await lookup({ name: 'Pikachu', number: '25' }), { status: 'not-configured', enabled: false, limited: false, items: [] });
  assert.equal(calls.length, 0);
});

test('daily limit counts searches, resets on the Taipei date, and cache hits are free', async () => {
  const now = clock('2026-11-17T15:00:00Z'); // 23:00 in Taipei
  const { lookup, calls } = make({ dailyLimit: 2, now });
  const ask = n => lookup({ name: `Pikachu${n}`, number: '25' });
  assert.equal((await ask(1)).status, 'ok');
  assert.equal((await ask(1)).status, 'ok');
  assert.equal((await ask(2)).status, 'ok');
  assert.equal(calls.filter(c => c.url.includes('/search')).length, 2);
  const limited = await ask(3);
  assert.deepEqual([limited.status, limited.limited, limited.items], ['limited', true, []]);
  assert.equal((await ask(1)).status, 'ok'); // still cached
  now.add(61 * 60 * 1000); // 00:01 next day in Taipei
  assert.equal((await ask(3)).status, 'ok');
});

test('upstream errors throw a bare status code, never the response body', async () => {
  const fetchFn = async url => String(url).includes('oauth2') ? tokenOk() : { ok: false, status: 500, json: async () => ({ secret: 'LEAK' }), text: async () => 'LEAK' };
  const lookup = createEbayListings({ clientId: 'id', clientSecret: 'secret', fetchFn });
  await assert.rejects(lookup({ name: 'Pikachu', number: '25' }), error => error.message === 'EBAY_SEARCH_500' && !/LEAK/.test(error.message));
  const badToken = createEbayListings({ clientId: 'id', clientSecret: 'secret', fetchFn: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
  await assert.rejects(badToken({ name: 'Pikachu', number: '25' }), /EBAY_TOKEN_401/);
});

test('token is reused until 60 seconds before it expires', async () => {
  const now = clock();
  const { lookup, calls } = make({ now });
  const tokens = () => calls.filter(c => c.url.includes('oauth2')).length;
  await lookup({ name: 'Pikachu', number: '1' });
  await lookup({ name: 'Pikachu', number: '2' });
  assert.equal(tokens(), 1);
  const first = calls.find(c => c.url.includes('/search'));
  assert.equal(first.opts.headers.Authorization, 'Bearer T');
  assert.equal(first.opts.headers['X-EBAY-C-MARKETPLACE-ID'], 'EBAY_US');
  now.add(7200e3 - 59e3);
  await lookup({ name: 'Pikachu', number: '3' });
  assert.equal(tokens(), 2);
});

test('results are cached for an hour and the cache is bounded', async () => {
  const now = clock();
  const { lookup, calls } = make({ now, maxEntries: 2 });
  const searches = () => calls.filter(c => c.url.includes('/search')).length;
  await lookup({ name: 'Pikachu', number: '1' });
  await lookup({ name: 'Pikachu', number: '1' });
  assert.equal(searches(), 1);
  now.add(3600e3 + 1);
  await lookup({ name: 'Pikachu', number: '1' });
  assert.equal(searches(), 2);
  await lookup({ name: 'Pikachu', number: '2' });
  await lookup({ name: 'Pikachu', number: '3' }); // evicts number 1
  await lookup({ name: 'Pikachu', number: '1' });
  assert.equal(searches(), 5);
});

test('graded listings (PSA/BGS/CGC/SGC/ARS + grade) are excluded and eBay order is kept', async () => {
  const { pickListings } = await import('../providers/ebay-listings.mjs');
  const item = (id, title) => ({ itemId: id, title, price: { value: '5.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/' + id });
  const titles = ['Charizard 125/197 NM', 'PSA 10 Charizard 125/197', 'Charizard 125/197 BGS 9.5', 'ARS10 Charizard 125/197', 'Charizard 125/197 LP'];
  const out = pickListings({ itemSummaries: titles.map((t, i) => item(String(i), t)) }, '125/197');
  assert.deepEqual(out.map(x => x.title), ['Charizard 125/197 NM', 'Charizard 125/197 LP']);
});

test('全字母卡號（30th 夢幻 R/RGB）：標題要有 R/RGB，或同時有 #R 與 RGB；其他卡號規則不變', () => {
  assert.ok(ebayQuery({ name: 'Mew', number: 'R/RGB' }));
  assert.equal(ebayQuery({ name: 'Mew', number: 'R' }), null, '只有字母沒有稀有度不查');
  assert.equal(titleHasNumber('Mew R/RGB Expansion Pack 30th Celebration M6a', 'R/RGB'), true);
  assert.equal(titleHasNumber('Mew R / RGB 30th', 'R/RGB'), true);
  assert.equal(titleHasNumber('Mew 2026 Pokemon 30th Celebration RGB RARE #G/RGB', 'G/RGB'), true);
  assert.equal(titleHasNumber('Mew 30th Celebration RGB Rare #B', 'B/RGB'), true);
  assert.equal(titleHasNumber('Mew G/RGB Expansion Pack 30th Celebration', 'R/RGB'), false);
  assert.equal(titleHasNumber('Mew ex 151 R', 'R/RGB'), false);
});

test('hyphenated card numbers (One Piece, Dragon Ball, Weiss, Yu-Gi-Oh) need the whole number in the title', () => {
  assert.ok(ebayQuery({ name: 'Roronoa Zoro', number: 'OP13-037' }));
  assert.ok(ebayQuery({ name: 'Son Goku', number: 'FB01-001' }));
  assert.equal(ebayQuery({ name: 'x', number: 'a-b-c-d' }), null);
  assert.ok(titleHasNumber('One Piece OP05-060 Monkey D Luffy SR', 'OP05-060'));
  assert.ok(titleHasNumber('one piece op05 060 luffy', 'OP05-060'));
  assert.ok(!titleHasNumber('OP05-061 Luffy', 'OP05-060'));
  assert.ok(!titleHasNumber('OP05-0601', 'OP05-060'));
  assert.ok(titleHasNumber('Weiss SFN/S108-001 RR', 'SFN/S108-001'));
  assert.ok(!titleHasNumber('Weiss SFN/S108-001S', 'SFN/S108-001'));
  assert.ok(titleHasNumber('OP01 P-045 Zoro promo', 'P-045'));
});

test('isAltArt detects English word-boundary and CJK alt-art markers', () => {
  for (const t of [
    'OP01-025 Roronoa Zoro Alt Art',
    'OP01-025 Roronoa Zoro Alternate Art',
    'OP01-025 Roronoa Zoro Parallel',
    'OP01-025 Manga Rare',
    'OP01-025 Special Card',
    'OP01-025 索隆 異圖',
    'OP01-025 索隆 異畫',
    'OP01-025 索隆 平行',
    'OP01-025 SR ★'
  ]) assert.equal(isAltArt(t), true, t);
  for (const t of [
    'OP01-025 Roronoa Zoro SR',
    'OP01-025 Unparalleled Zoro',
    'OP01-025 Mangaka Edition',
    'OP01-025 Salt Art',
    ''
  ]) assert.equal(isAltArt(t), false, t);
});

test('standard listings drop alt art, alt-art rarity keeps only alt art, and missing rarity defaults to standard', async () => {
  const rows = [
    item({ itemId: 'std1', title: 'OP01-025 Roronoa Zoro SR NM' }),
    item({ itemId: 'alt1', title: 'OP01-025 Roronoa Zoro Alt Art' }),
    item({ itemId: 'alt2', title: 'OP01-025 Roronoa Zoro Parallel' }),
    item({ itemId: 'alt3', title: 'OP01-025 Roronoa Zoro ★' }),
    item({ itemId: 'std2', title: 'OP01-025 Roronoa Zoro LP' })
  ];
  assert.deepEqual(pickListings({ itemSummaries: rows }, 'OP01-025').map(x => x.itemId), ['std1', 'std2']);
  assert.deepEqual(pickListings({ itemSummaries: rows }, 'OP01-025', { altArt: true }).map(x => x.itemId), ['alt1', 'alt2', 'alt3']);
  const { lookup, calls } = make({}, rows);
  const noRarity = await lookup({ name: 'Roronoa Zoro', number: 'OP01-025' });
  assert.deepEqual(noRarity.items.map(x => x.itemId), ['std1', 'std2']);
  const stdRarity = await lookup({ name: 'Roronoa Zoro', number: 'OP01-025', rarity: 'SR' });
  assert.deepEqual(stdRarity.items.map(x => x.itemId), ['std1', 'std2']);
  // 沒有 rarity 與普通 rarity 共用同一個普通版快取鍵。
  assert.equal(calls.filter(c => c.url.includes('/search')).length, 1);
  for (const rarity of ['P-SR', 'SP', 'パラレル', 'Parallel']) {
    const res = await lookup({ name: 'Roronoa Zoro', number: 'OP01-025', rarity });
    assert.deepEqual(res.items.map(x => x.itemId), ['alt1', 'alt2', 'alt3']);
  }
  // 異圖版與普通版分開快取，因此多查一次但不重複查多次。
  assert.equal(calls.filter(c => c.url.includes('/search')).length, 2);
});

test('卡名含雙引號或中文引號時先轉空白再組查詢，結果不含引號', () => {
  const q1 = ebayQuery({ name: 'Frieren "The Slayer"', number: 'SFN/S108-001' });
  assert.ok(q1);
  assert.equal(q1.params.q, 'Frieren The Slayer SFN/S108-001');
  assert.doesNotMatch(q1.params.q, /["“”「」]/);
  const q2 = ebayQuery({ name: '“Fern” 「Mage」', number: 'SFN/S108-002' });
  assert.ok(q2);
  assert.equal(q2.params.q, 'Fern Mage SFN/S108-002');
  assert.doesNotMatch(q2.params.q, /["“”「」]/);
  // 只有引號或其他非法字元仍拒查
  assert.equal(ebayQuery({ name: '""', number: 'SFN/S108-001' }), null);
  assert.equal(ebayQuery({ name: 'Frieren "<b>"', number: 'SFN/S108-001' }), null);
});

test('ADR 0063: tier queries are graded once plus raw NM and LP, all sorted by eBay price', () => {
  const plans = ebayTierQueries(ebayQuery({ name: 'Charizard ex', number: '199/165' }));
  assert.deepEqual(plans.map(p => p.tiers), [['psa10', 'bgs10'], ['nm'], ['lp']]);
  assert.ok(plans.every(p => p.params.sort === 'price' && p.params.category_ids === '183454'));
  assert.equal(plans[0].params.filter, 'buyingOptions:{FIXED_PRICE},conditionIds:{2750}');
  assert.equal(plans[1].params.aspect_filter, 'categoryId:183454,Card Condition:{Near Mint or Better}');
  assert.equal(plans[2].params.aspect_filter, 'categoryId:183454,Card Condition:{Lightly Played (Excellent)}');
});

test('ADR 0063: pickTier checks the grade in the title, drops junk and foreign printings, keeps eBay order', () => {
  const rows = titles => ({ itemSummaries: titles.map((title, i) => item({ itemId: String(i), title })) });
  const graded = rows(['Charizard ex 199/165 PSA 8 151', 'PSA 10 Charizard ex 199/165 GEM MINT', 'BGS Pristine 10 Black Label Charizard ex 199/165', 'Charizard ex 199/165 PSA 10 Japanese', 'Charizard ex 199/165 BGS 9.5', 'PSA GEM MT 10 Charizard 199/165', 'Charizard ex 199/165 BGS 9.5 All 9.5 Subgrades PSA 10', 'Charizard ex 199/165 TAG 10 GLOBAL RANK #1 PSA 10 BGS 10']);
  assert.deepEqual(pickTier(graded, '199/165', { tier: 'psa10' }).map(r => r.itemId), ['1', '5']);
  const bgs = pickTier(graded, '199/165', { tier: 'bgs10' });
  assert.deepEqual(bgs.map(r => [r.itemId, r.blackLabel]), [['2', true]]);
  const raw = rows(['Charizard ex 199/165 CREDIT CARD SKIN', 'Charizard ex 199/165 Gold Metal Card', 'Charizard ex 199/165 Art Insert for PSA No Card', 'Charizard ex 199/165 Custom', 'Charizard ex 199/165 151 LP', 'Charizard ex 199/165 Full Art (Keychain)', 'Charizard ex 199/165 SIR - 9-Pocket Binder Page', 'Charizard ex 199/165 151 NM', 'Charizard ex 199/165 PSA 10']);
  assert.deepEqual(pickTier(raw, '199/165', { tier: 'nm' }).map(r => r.itemId), ['4', '7']);
});

test('ADR 0063: without a denominator the title must also carry the card name, and non-English printings are dropped', () => {
  const body = { itemSummaries: ['Honchkrow V 161 Brilliant Stars NM', 'Umbreon ex 161/131 Holo', 'Pokemon PRE PT Portuguese SIR #161 Umbreon ex PSA 10', 'Umbreon ex 161 PSA 10'].map((title, i) => item({ itemId: String(i), title })) };
  assert.deepEqual(pickTier(body, '161', { tier: 'nm', name: 'Umbreon ex' }).map(r => r.itemId), ['1']);
  assert.deepEqual(pickTier(body, '161', { tier: 'psa10', name: 'Umbreon ex' }).map(r => r.itemId), ['3']);
});

test('ADR 0063: art inserts, gold foil fakes, cracked slabs, mixed grades and short language codes are dropped', () => {
  const body = { itemSummaries: ['Lugia V 186/195 Pokemon Extended Artwork For PSA CGC BGS', 'Lugia V 186/195 GOLD FOIL Collectible', 'Lugia V 186/195 Silver Tempest NM', 'Lugia V 186/195 PSA 9 ENGLISH (PSA 10 quality)', 'Lugia V 186/195 Cracked Slab PSA 10', 'Lugia V 186/195 ITA PSA 10', 'Lugia V 186/195 Silver Tempest PSA 10'].map((title, i) => item({ itemId: String(i), title })) };
  assert.deepEqual(pickTier(body, '186/195', { tier: 'nm', name: 'Lugia V' }).map(r => r.itemId), ['2']);
  assert.deepEqual(pickTier(body, '186/195', { tier: 'psa10', name: 'Lugia V' }).map(r => r.itemId), ['6']);
});

test('ADR 0063: a suffix the card name lacks (VMAX, GX) means another card', () => {
  const body = { itemSummaries: ['The Pokémon Company Blastoise VMAX Full Art Gold Holo 2/102', 'Blastoise 2/102 Celebrations Classic Collection Holo', 'Espeon EX 155/131'].map((title, i) => item({ itemId: String(i), title })) };
  assert.deepEqual(pickTier(body, '2/102', { tier: 'nm', name: 'Blastoise' }).map(r => r.itemId), ['1']);
  assert.deepEqual(pickTier(body, '155/131', { tier: 'nm', name: 'Espeon ex' }).map(r => r.itemId), ['2']);
});

test('ADR 0063: jp mode keeps only Japanese listings; English mode drops them; EX as a condition word and gold cards stay', () => {
  const body = { itemSummaries: ['PSA 10 Ralts 083/078 Art Rare Holo Japanese', 'Ralts 083/078 SV1S Japanese NM', 'Ralts 083/078 NM', 'Ralts 083/078 Japanese PT'].map((title, i) => item({ itemId: String(i), title })) };
  assert.deepEqual(pickTier(body, '083/078', { tier: 'nm', name: 'Ralts', japanese: true }).map(r => r.itemId), ['1']);
  assert.deepEqual(pickTier(body, '083/078', { tier: 'psa10', name: 'Ralts', japanese: true }).map(r => r.itemId), ['0']);
  assert.deepEqual(pickTier(body, '083/078', { tier: 'nm', name: 'Ralts' }).map(r => r.itemId), ['2']);
  const raw = { itemSummaries: ['Charizard 4/102 Base Set EX condition', 'Charizard 4/102 Gold Card in sleeve', 'Mewtwo 4/102'].map((title, i) => item({ itemId: String(i), title })) };
  assert.deepEqual(pickTier(raw, '4/102', { tier: 'lp', name: 'Charizard' }).map(r => r.itemId), ['0', '1']);
  assert.deepEqual(pickTier(raw, '4/102', { tier: 'nm', name: 'Mew' }).map(r => r.itemId), []);
  assert.equal(ebayQuery({ name: 'Ralts', number: '083/078', jp: true }).key.endsWith('|jp'), true);
});
