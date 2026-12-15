import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  allImageHosts,
  curatedImageSourceAllowed,
  findSourcesForImageUrl,
  imageDisplayPolicies,
  imageHostsForSource,
  imageUrlMatchesSourceHost,
  sourceById,
  sourceDisplayDenied
} from '../providers/source-policy.mjs';

test('data/source-registry.json imageHosts covers all active risk-accepted card-image sources', () => {
  const policies = imageDisplayPolicies();
  const hosts = allImageHosts();
  for (const [sourceId, policy] of Object.entries(policies)) {
    if (policy !== 'risk-accepted' || sourceId === 'optcg-api') continue;
    assert.ok(Array.isArray(hosts[sourceId]) && hosts[sourceId].length > 0, `missing imageHosts for ${sourceId}`);
  }
  assert.equal(curatedImageSourceAllowed('pokemon-card-official-jp'), true);
  assert.equal(curatedImageSourceAllowed('onepiece-official-tw'), true);
  assert.equal(curatedImageSourceAllowed('union-arena-official'), true);
  for (const region of ['tc', 'en']) assert.equal(imageUrlMatchesSourceHost(`union-arena-official-${region}`, `https://www.unionarena-tcg.com/${region}/images/cardlist/card/UA04BT_IMS-1-001.png?v5`), true);
});

test('external-only, link-only and denied sources are blocked by curatedImageSourceAllowed', () => {
  assert.equal(sourceDisplayDenied('yuyutei'), true);
  assert.equal(curatedImageSourceAllowed('yuyutei'), false);
  assert.equal(curatedImageSourceAllowed('pokemon-jp'), false);
  assert.equal(curatedImageSourceAllowed('pokemon-tw'), false);
  assert.equal(curatedImageSourceAllowed('onepiece-tw'), false);
  assert.equal(curatedImageSourceAllowed('snkrdunk'), false);
  assert.equal(curatedImageSourceAllowed('unknown-source'), false);
});

test('imageUrlMatchesSourceHost enforces https, exact host, pathPrefix and rejects traversal/http', () => {
  assert.equal(imageUrlMatchesSourceHost('pokemon-card-official-jp', 'https://www.pokemon-card.com/assets/images/card_images/large/SM5p/001.jpg'), true);
  assert.equal(imageUrlMatchesSourceHost('pokemon-card-official-jp', 'http://www.pokemon-card.com/assets/images/card_images/large/SM5p/001.jpg'), false);
  assert.equal(imageUrlMatchesSourceHost('pokemon-card-official-jp', 'https://www.pokemon-card.com/other/001.jpg'), false);
  assert.equal(imageUrlMatchesSourceHost('pokemon-card-official-jp', 'https://www.pokemon-card.com/assets/images/card_images/../secret.jpg'), false);
  assert.equal(imageUrlMatchesSourceHost('pokemon-card-official-jp', 'https://evil.com/assets/images/card_images/001.jpg'), false);
  assert.deepEqual(imageHostsForSource('tcgplayer'), [{ host: 'product-images.tcgplayer.com', pathPrefix: '/' }]);
});

test('CSP image hosts in providers/http-security.mjs map to known registry imageHosts', async () => {
  const security = await readFile(new URL('../providers/http-security.mjs', import.meta.url), 'utf8');
  const sampleUrls = [
    'https://www.pokemon-card.com/assets/images/card_images/x.jpg',
    'https://asia.pokemon-card.com/tw/card-img/x.png',
    'https://images.pokemontcg.io/base1/1.png',
    'https://images.scrydex.com/pokemon/me55-R/large.webp',
    'https://assets.tcgdex.net/ja/sv/sv1/001/high.webp',
    'https://images.ygoprodeck.com/images/cards/123.jpg',
    'https://ubiaftrvmywwmifqzmik.supabase.co/storage/v1/object/public/card-images/yugioh/123.jpg',
    'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP01-001.png',
    'https://asia-en.onepiece-cardgame.com/images/cardlist/card/OP01-001.png',
    'https://en.onepiece-cardgame.com/images/cardlist/card/OP01-001.png',
    'https://ws-tcg.com/wordpress/wp-content/images/cardlist/s/sfn_s108/1.png',
    'https://en.ws-tcg.com/wordpress/wp-content/images/cardimages/SFN/1.png',
    'https://www.takaratomy.co.jp/products/haikyuvobacabreak/cardlist/card/HV-P01-001.webp',
    'https://www.dbs-cardgame.com/fw/images/cards/card/jp/FB01-001.webp',
    'https://www.unionarena-tcg.com/jp/images/cardlist/card/UA01BT_CGH-1-004.png',
    'https://www.db.yugioh-card.com/yugiohdb/get_image.action?ope=1&cid=4007',
    'https://product-images.tcgplayer.com/fit-in/400x400/123.jpg',
    'https://i.ebayimg.com/images/g/abc/s-l500.jpg',
    'https://item-shopping.c.yimg.jp/i/n/example_123',
    'https://shopping.c.yimg.jp/lib/example/item.jpg',
    'https://thumbnail.image.rakuten.co.jp/@0_mall/example/cabinet/item.jpg'
  ];
  for (const url of sampleUrls) {
    assert.ok(findSourcesForImageUrl(url).length >= 1, `no imageHosts match for ${url}`);
    const host = new URL(url).hostname;
    assert.ok(security.includes(host) || security.includes('*.supabase.co') || security.includes('*.onepiece-cardgame.com'), `unexpected host ${host}`);
  }
});

test('yahoo-shopping and rakuten-ichiba registry entries, policies, and exact image hosts are configured', () => {
  const policies = imageDisplayPolicies();
  assert.equal(policies['yahoo-shopping'], 'risk-accepted');
  assert.equal(policies['rakuten-ichiba'], 'risk-accepted');

  assert.deepEqual(imageHostsForSource('yahoo-shopping'), [
    { host: 'item-shopping.c.yimg.jp', pathPrefix: '/' },
    { host: 'shopping.c.yimg.jp', pathPrefix: '/' }
  ]);
  assert.deepEqual(imageHostsForSource('rakuten-ichiba'), [
    { host: 'thumbnail.image.rakuten.co.jp', pathPrefix: '/' }
  ]);

  assert.equal(imageUrlMatchesSourceHost('yahoo-shopping', 'https://item-shopping.c.yimg.jp/i/n/card_1'), true);
  assert.equal(imageUrlMatchesSourceHost('yahoo-shopping', 'https://shopping.c.yimg.jp/lib/shop/1.jpg'), true);
  assert.equal(imageUrlMatchesSourceHost('yahoo-shopping', 'http://item-shopping.c.yimg.jp/i/n/card_1'), false);
  assert.equal(imageUrlMatchesSourceHost('yahoo-shopping', 'https://item-shopping.c.yimg.jp.evil.test/1.jpg'), false);
  assert.equal(imageUrlMatchesSourceHost('rakuten-ichiba', 'https://thumbnail.image.rakuten.co.jp/@0_mall/shop/1.jpg'), true);
  assert.equal(imageUrlMatchesSourceHost('rakuten-ichiba', 'http://thumbnail.image.rakuten.co.jp/@0_mall/shop/1.jpg'), false);
  assert.equal(imageUrlMatchesSourceHost('rakuten-ichiba', 'https://thumbnail.image.rakuten.co.jp.evil.test/1.jpg'), false);

  for (const id of ['yahoo-shopping', 'rakuten-ichiba']) {
    const entry = sourceById(id);
    assert.ok(entry, `missing source-registry entry for ${id}`);
    assert.equal(entry.kind, 'market-api');
    assert.equal(entry.region, 'JP');
    assert.equal(entry.access, 'authenticated-api');
    assert.equal(entry.collectionEnabled, true);
    assert.equal(entry.imagePolicy, 'remote-listing-only');
    assert.equal(entry.attributionRequired, true);
    assert.equal(entry.refreshHours, 6);
    assert.match(entry.notes, /never stored in DB/i);
    assert.match(entry.notes, /6 hours/i);
  }
  assert.match(sourceById('yahoo-shopping').notes, /Webサービス by Yahoo! JAPAN/);
  assert.match(sourceById('yahoo-shopping').notes, /未核對/);
  assert.match(sourceById('rakuten-ichiba').notes, /503/);
});

test('curated official card-list sources are registered in data/source-registry.json sources', () => {
  for (const [id, game, region] of [
    ['pokemon-card-official-jp', 'pokemon', 'JP'],
    ['pokemon-tw-official', 'pokemon', 'TW'],
    ['yugioh-official-us', 'yugioh', 'US']
  ]) {
    const entry = sourceById(id);
    assert.ok(entry, `missing source-registry entry for ${id}`);
    assert.equal(entry.kind, 'official-page');
    assert.equal(entry.game, game);
    assert.equal(entry.region, region);
    assert.equal(entry.access, 'official-page');
    assert.equal(entry.metadataCollection, 'risk-accepted');
    assert.equal(entry.collectionEnabled, true);
    assert.equal(entry.imagePolicy, 'not-collected');
    assert.equal(curatedImageSourceAllowed(id), true);
  }
});
