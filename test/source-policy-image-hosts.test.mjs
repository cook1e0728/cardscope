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
    'https://i.ebayimg.com/images/g/abc/s-l500.jpg'
  ];
  for (const url of sampleUrls) {
    assert.ok(findSourcesForImageUrl(url).length >= 1, `no imageHosts match for ${url}`);
    const host = new URL(url).hostname;
    assert.ok(security.includes(host) || security.includes('*.supabase.co') || security.includes('*.onepiece-cardgame.com'), `unexpected host ${host}`);
  }
});
