import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeCatalog, cardImageFields, collectCardSiblingFallbacks, hotCardRowsFromIds, hydrateBrowseCard, applySiblingFallbacks } from '../providers/catalog-core.mjs';
import { cardSeo } from '../providers/seo.mjs';
import { createReadApi } from '../providers/read-api.mjs';

const JP = 'https://product-images.tcgplayer.com/fit-in/400x400/570345.jpg';
const TW = 'https://asia.pokemon-card.com/tw/card-img/tw00012345.png';
const ID = 'pokemon-curated-tw-sc2a-146';
const jpImage = { cardId: ID, language: 'ja-JP', source: 'tcgplayer', imageUrl: JP, isPrimary: false, imageRightsStatus: 'not-provided' };
const twImage = { cardId: ID, language: 'zh-Hant-TW', source: 'pokemon-tw-official', imageUrl: TW, isPrimary: true, imageRightsStatus: 'not-provided' };
const twPrinting = { id: 1, cardId: ID, seriesId: 's', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '146', rarity: 'SR' };
const base = { id: ID, canonicalId: ID, game: 'pokemon', seriesId: 's', officialCardNumber: '146', rarity: 'SR', nameZh: '巴大蝶V', nameJa: 'バタフリーV' };
const paths = {
  '卡牆 hydrateBrowseCard': (card, printings, images) => hydrateBrowseCard(card, new Map([[card.id, printings]]), new Map([[card.id, images]])),
  '搜尋、繪師、卡片頁 cardImageFields＋canonicalizeCatalog': (card, printings, images) => canonicalizeCatalog({ cards: [{ ...card, images, printings, region: printings[0].region, language: printings[0].language, ...cardImageFields({ ...card, images }, printings) }] }).cards[0]
};
// 沒有地方放標示的畫面只看這幾個欄位
const plainUrls = card => JSON.stringify([card.imageUrl, card.images, card.printings]);

for (const [name, run] of Object.entries(paths)) {
  test(`${name}：借來的日版圖只放在標了 JP 的備用圖`, () => {
    const card = JSON.parse(JSON.stringify(run(base, [twPrinting], [jpImage])));
    assert.equal(card.imageUrl, null);
    assert.ok(!plainUrls(card).includes(JP));
    assert.deepEqual([card.fallbackImageUrls, card.fallbackImageRegions], [[JP], ['JP']]);
    assert.deepEqual(card.printings.map(p => p.region), ['TW'], '不會多出日版版本');
    assert.equal(card.canonicalId, ID, '不改作品連結');
  });

  test(`${name}：之後有台版圖時主圖是台版，不管哪一筆排前面`, () => {
    for (const images of [[jpImage, twImage], [twImage, jpImage]]) {
      const card = run(base, [twPrinting], images);
      assert.equal(card.imageUrl, TW);
      assert.ok(!plainUrls(card).includes(JP));
      assert.deepEqual(card.fallbackImageRegions, ['JP']);
    }
    const printed = run(base, [{ ...twPrinting, imageUrl: TW, source: 'pokemon-tw-official' }], [jpImage]);
    assert.equal(printed.imageUrl, TW);
  });

  test(`${name}：日版卡、同時有日版版本的卡、其他遊戲、不可顯示的圖`, () => {
    const jpPrinting = { ...twPrinting, region: 'JP', language: 'ja-JP' };
    for (const [card, printings] of [[base, [jpPrinting]], [base, [twPrinting, { ...jpPrinting, id: 2 }]], [{ ...base, game: 'onepiece' }, [twPrinting]], [{ ...base, game: 'yugioh' }, [twPrinting]]]) {
      const out = run(card, printings, [jpImage]);
      assert.equal(out.imageUrl, JP);
      assert.equal(out.fallbackImageUrls, undefined);
    }
    const blocked = run(base, [twPrinting], [{ ...jpImage, imageRightsStatus: 'not-displayable' }]);
    assert.ok(!JSON.stringify(blocked).includes(JP));
  });
}

test('熱門卡沒有地方放標示：不送借來的日版圖，有台版圖才送', async () => {
  const run = (images, printings = [{ card_id: ID, region: 'TW', local_card_number: '146', image_url: null }]) => hotCardRowsFromIds([ID], async path => {
    if (path.startsWith('/tcg_cards')) return [{ id: ID, name_zh: '巴大蝶V', game_id: 'pokemon', series_id: null }];
    if (path.startsWith('/tcg_printings')) { assert.match(path, /region/); return printings; }
    if (path.startsWith('/card_images')) { assert.match(path, /language/); return images; }
    return [];
  });
  const jpRow = { card_id: ID, language: 'ja-JP', source: 'tcgplayer', image_url: JP };
  assert.equal((await run([jpRow]))[0].image_url, null);
  assert.equal((await run([jpRow, { card_id: ID, language: 'zh-Hant-TW', source: 'pokemon-tw-official', image_url: TW }]))[0].image_url, TW);
  assert.equal((await run([jpRow], [{ card_id: ID, region: 'JP', image_url: null }]))[0].image_url, JP, '日版卡照舊');
});

test('分享圖不用借來的日版圖', () => {
  const card = paths['卡牆 hydrateBrowseCard'](base, [twPrinting], [jpImage]);
  const seo = cardSeo({ card, series: null, game: { id: 'pokemon' }, baseUrl: 'https://cardseek.fixture.invalid', rarityLabel: (_, v) => v, seriesById: new Map() });
  assert.equal(seo.imageIsCardArt, false);
  assert.ok(!JSON.stringify(seo).includes(JP));
});

test('同作品其他版本的備用圖接在借來的圖後面，不會互相蓋掉', () => {
  const card = paths['卡牆 hydrateBrowseCard'](base, [twPrinting], [jpImage]), other = 'https://www.pokemon-card.com/jp.jpg';
  applySiblingFallbacks(card, new Map([[ID, [{ url: other, region: 'JP' }, { url: JP, region: 'JP' }]]]));
  assert.deepEqual(card.fallbackImageUrls, [JP, other]);
  assert.deepEqual(card.fallbackImageRegions, ['JP', 'JP']);
  const siblings = collectCardSiblingFallbacks([{ ...base, canonicalId: 'c', printings: [twPrinting], images: [jpImage] }], new Map());
  assert.deepEqual(siblings.get('c'), [{ url: JP, region: 'JP' }], '日版卡沒圖時仍能用同作品台版卡上的日版圖');
  const official = 'https://www.pokemon-card.com/a.jpg', printed = [{ ...twPrinting, imageUrl: official, source: 'pokemon-tw-official' }];
  assert.deepEqual(collectCardSiblingFallbacks([{ ...base, canonicalId: 'c', printings: printed, images: [] }], new Map()).get('c'), [{ url: official, region: 'JP' }], '日版圖掛在台版版本下，傳出去仍標日版');
});

test('卡片頁 API 與價格：主圖留空、沒有日版版本，價格來源不會被日版圖帶進來', async () => {
  const asked = [];
  const api = createReadApi({
    env: { SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_KEY: 'mock-key' },
    fetchFn: async (url, init) => {
      asked.push(`${url} ${init?.body || ''}`);
      if (String(url).endsWith('/rpc/get_card_detail')) return Response.json({ games: [{ id: 'pokemon' }], series: [{ id: 's', game: 'pokemon', region: 'TW' }], cards: [{ ...base, metadata: { jpCounterpart: 'S2a-071/070' }, printings: [{ ...twPrinting, localSetCode: 'SC2a', source: 'bulbapedia' }], images: [{ ...jpImage, sourceUrl: 'https://www.tcgplayer.com/product/570345' }] }] });
      return Response.json([]);
    }
  });
  const call = async (key, path) => { const url = new URL(`https://cardseek.fixture.invalid${path}`); return (await api.handle(key, new Request(url), url, { waitUntil() {} }, {})).json(); };
  const { data } = await call('card-detail', `/api/cards/${ID}`);
  assert.equal(data.imageUrl, null);
  assert.deepEqual([data.fallbackImageUrls, data.fallbackImageRegions], [[JP], ['JP']]);
  assert.deepEqual(data.printings.map(p => p.region), ['TW']);
  const market = await call('card-market', `/api/cards/${ID}/market`);
  assert.deepEqual(market.data?.records ?? market.data ?? [], []);
  assert.ok(!asked.some(line => /tcgdex\.net|570345|S2a-071/.test(line)), '沒有拿日版編號去查價');
});
