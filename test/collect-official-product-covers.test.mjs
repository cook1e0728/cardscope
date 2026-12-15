import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findMissingCoverSeries,
  loadRiskAcceptedSources,
  sourceForSeries,
  parseUaProducts,
  parseOnePieceOfficialProducts,
  parseWeissJpProducts,
  parseWeissEnProducts,
  parseHaikyuuProducts,
  parseYugiohUsProducts,
  matchUaSeries,
  matchOnePieceSeries,
  matchWeissSeries,
  matchHaikyuuSeries,
  matchYugiohUsSeries,
  buildCoverProductId,
  buildCoversSql
} from '../scripts/collect-official-product-covers.mjs';

test('findMissingCoverSeries follows series-band cover() rules and skips promos', () => {
  const series = [
    { id: 'union-arena-ua01bt', game: 'union-arena', region: 'JP', officialCode: 'UA01BT', imageUrl: null },
    { id: 'union-arena-ua02bt', game: 'union-arena', region: 'JP', officialCode: 'UA02BT', imageUrl: 'https://example.com/s.png' },
    { id: 'onepiece-official-st-01', game: 'onepiece', region: 'ASIA', officialCode: 'ST-01', imageUrl: null },
    { id: 'onepiece-official-st-04', game: 'onepiece', region: 'ASIA', officialCode: 'ST-04', imageUrl: null },
    { id: 'onepiece-official-p', game: 'onepiece', region: 'ASIA', officialCode: 'P', imageUrl: null },
    { id: 'haikyuu-hv-pr', game: 'haikyuu', region: 'JP', officialCode: 'HV-PR', imageUrl: null },
    { id: 'haikyuu-hvbp', game: 'haikyuu', region: 'JP', officialCode: 'HVBP', imageUrl: null },
    { id: 'dragonball-fw-pr', game: 'dragonball-fw', region: 'TW', officialCode: 'PR', imageUrl: null },
    { id: 'pokemon-sv1', game: 'pokemon', region: 'JP', officialCode: 'SV1', imageUrl: null },
    { id: 'yugioh-ygoprodeck-mzmc', game: 'yugioh', region: 'US', officialCode: 'MZMC', imageUrl: null },
    { id: 'yugioh-jp-only', game: 'yugioh', region: 'JP', officialCode: 'INFO', imageUrl: null }
  ];
  const products = [
    { id: 'op-st04', seriesId: 'onepiece-official-st-04', imageUrl: 'https://example.com/st04.png', imageKind: 'sealed-product' },
    { id: 'op-st01-logo', seriesId: 'onepiece-official-st-01', imageUrl: 'https://example.com/logo.png', imageKind: 'series-logo' }
  ];
  const missing = findMissingCoverSeries(series, products).map(s => s.id);
  assert.deepEqual(missing, [
    'union-arena-ua01bt',
    'onepiece-official-st-01',
    'haikyuu-hvbp',
    'yugioh-ygoprodeck-mzmc'
  ]);
});

test('sourceForSeries only returns risk-accepted sources from source-registry.json', () => {
  const accepted = loadRiskAcceptedSources();
  assert.equal(sourceForSeries('union-arena', 'JP', accepted), 'union-arena-official');
  assert.equal(sourceForSeries('union-arena', 'TW', accepted), 'union-arena-official-tc');
  assert.equal(sourceForSeries('union-arena', 'ASIA', accepted), 'union-arena-official-en');
  assert.equal(sourceForSeries('weiss-schwarz', 'JP', accepted), 'weiss-schwarz-official');
  assert.equal(sourceForSeries('weiss-schwarz', 'US', accepted), 'weiss-schwarz-official');
  assert.equal(sourceForSeries('haikyuu', 'JP', accepted), 'haikyu-official');
  assert.equal(sourceForSeries('onepiece', 'ASIA', accepted), 'onepiece-official');
  assert.equal(sourceForSeries('onepiece', 'TW', accepted), 'onepiece-official-tw');
  assert.equal(sourceForSeries('yugioh', 'US', accepted), 'yugioh-official-us');
});

test('UNION ARENA parser excludes sleeves/playmats and matches booster, deck, precious, and advanced deck', () => {
  const html = `
    <ul>
      <li class="productsDetail" data-tags="boosters,IMS">
        <a href="./boosters/ims-1.php">
          <div class="productsthumbnail"><img src="../images/products/boosters/ims-1/img_thumbnail.png" alt=""></div>
          <span class="js_productsTit">補充包 <br>偶像大師 閃耀色彩</span>
        </a>
      </li>
      <li class="productsDetail" data-tags="boosters,IMS">
        <a href="./boosters/pc_ims.php">
          <div class="productsthumbnail"><img src="../images/products/boosters/pc_ims/img_thumbnail.png" alt=""></div>
          <span class="js_productsTit">PRECIOUS補充包 <br>偶像大師閃耀色彩</span>
        </a>
      </li>
      <li class="productsDetail" data-tags="decks,BLC">
        <a href="./decks/blc-1.php">
          <div class="productsthumbnail"><img src="../images/products/decks/blc-1/img_thumbnail.png" alt=""></div>
          <span class="js_productsTit">起始牌組 <br>BLEACH 死神 千年血戰篇</span>
        </a>
      </li>
      <li class="productsDetail" data-tags="decks,BLC">
        <a href="./decks/dc-blc.php">
          <div class="productsthumbnail"><img src="../images/products/decks/dc-blc/img_thumbnail.png" alt=""></div>
          <span class="js_productsTit">進階牌組 <br>BLEACH 死神 千年血戰篇</span>
        </a>
      </li>
      <li class="productsDetail" data-tags="other,BLC">
        <a href="./other/sleeve/blc-1.php">
          <div class="productsthumbnail"><img src="../images/products/other/sleeve/blc-1/img_thumbnail.png" alt=""></div>
          <span class="js_productsTit">官方卡套 BLEACH</span>
        </a>
      </li>
      <li class="productsDetail" data-tags="other,MHA">
        <a href="./other/new_card_selection/mha.php">
          <div class="productsthumbnail"><img src="../images/products/other/new_card_selection/mha/img_thumbnail.png" alt=""></div>
          <span class="js_productsTit">NEW CARD SELECTION <br>僕のヒーローアカデミア</span>
        </a>
      </li>
    </ul>
  `;
  const products = parseUaProducts(html, 'https://www.unionarena-tcg.com/tc/products/');
  assert.equal(products.length, 5);
  assert.ok(products.every(p => !p.sourceUrl.includes('/sleeve/')));

  const bt = matchUaSeries({ officialCode: 'UA04BT', nameZh: '偶像大師 閃耀色彩' }, products);
  assert.equal(bt.matched?.sourceUrl, 'https://www.unionarena-tcg.com/tc/products/boosters/ims-1.php');

  const pc = matchUaSeries({ officialCode: 'PC01BT', nameZh: '偶像大師 閃耀色彩' }, products);
  assert.equal(pc.matched?.sourceUrl, 'https://www.unionarena-tcg.com/tc/products/boosters/pc_ims.php');

  const dc = matchUaSeries({ officialCode: 'UA01DC', nameZh: 'BLEACH 死神 千年血戰篇' }, products);
  assert.equal(dc.matched?.sourceUrl, 'https://www.unionarena-tcg.com/tc/products/decks/dc-blc.php');

  const ncs = matchUaSeries({ officialCode: '570705', nameJa: 'NEW CARD SELECTION 僕のヒーローアカデミア' }, products);
  assert.equal(ncs.matched?.sourceUrl, 'https://www.unionarena-tcg.com/tc/products/other/new_card_selection/mha.php');
});

test('One Piece parser separates multiple decks sharing the same page URL', () => {
  const html = `
    <ul>
      <li class="linkListColBox" data-cat="decks">
        <a href="https://asia-tc.onepiece-cardgame.com/products/decks/st01-04.php" class="linkListColItem">
          <img data-src="https://asia-tc.onepiece-cardgame.com/renewal/images/products/decks/st01/img_item01.webp" alt="">
          <h4 class="linkListColTitle">起始牌組 草帽一行人【ST-01】</h4>
        </a>
      </li>
      <li class="linkListColBox" data-cat="decks">
        <a href="https://asia-tc.onepiece-cardgame.com/products/decks/st01-04.php" class="linkListColItem">
          <img data-src="https://asia-tc.onepiece-cardgame.com/renewal/images/products/decks/st02/img_item01.webp" alt="">
          <h4 class="linkListColTitle">起始牌組 最可怕世代【ST-02】</h4>
        </a>
      </li>
      <li class="linkListColBox" data-cat="others">
        <a href="https://asia-tc.onepiece-cardgame.com/products/other/sleeve01.php" class="linkListColItem">
          <img data-src="https://asia-tc.onepiece-cardgame.com/renewal/images/products/other/sleeve.webp" alt="">
          <h4 class="linkListColTitle">官方卡套</h4>
        </a>
      </li>
    </ul>
  `;
  const products = parseOnePieceOfficialProducts(html, 'https://asia-tc.onepiece-cardgame.com/');
  assert.equal(products.length, 2);
  const st01 = matchOnePieceSeries({ officialCode: 'ST-01', nameZh: '起始牌組 草帽一行人【ST-01】' }, products);
  const st02 = matchOnePieceSeries({ officialCode: 'ST-02', nameZh: '起始牌組 最可怕世代【ST-02】' }, products);
  assert.equal(st01.matched?.imageUrl, 'https://asia-tc.onepiece-cardgame.com/renewal/images/products/decks/st01/img_item01.webp');
  assert.equal(st02.matched?.imageUrl, 'https://asia-tc.onepiece-cardgame.com/renewal/images/products/decks/st02/img_item01.webp');
});

test('Weiß Schwarz JP and EN parsers distinguish Booster Pack, Trial Deck, and exclude Supply Set / BRO promos', () => {
  const jpHtml = `
    <ul>
      <li class="products__item">
        <a href="https://ws-tcg.com/products/spy_bp/" class="products__link">
          <div class="products__thumbImg"><img src="https://ws-tcg.com/uploads/spy_bp.png" alt=""></div>
          <ul class="products__catLists"><li class="products__catItem">ブースターパック</li></ul>
          <p class="products__name">SPY×FAMILY</p>
        </a>
      </li>
      <li class="products__item">
        <a href="https://ws-tcg.com/products/spy_td/" class="products__link">
          <div class="products__thumbImg"><img src="https://ws-tcg.com/uploads/spy_td.png" alt=""></div>
          <ul class="products__catLists"><li class="products__catItem">トライアルデッキ</li></ul>
          <p class="products__name">SPY×FAMILY</p>
        </a>
      </li>
    </ul>
  `;
  const jpProducts = parseWeissJpProducts(jpHtml);
  assert.equal(jpProducts.length, 2);
  assert.equal(matchWeissSeries({ officialCode: 'S106', nameJa: 'SPY×FAMILY' }, jpProducts).matched?.sourceUrl, 'https://ws-tcg.com/products/spy_bp/');
  assert.equal(matchWeissSeries({ officialCode: 'S106-TD', nameJa: '[TD]SPY×FAMILY' }, jpProducts).matched?.sourceUrl, 'https://ws-tcg.com/products/spy_td/');

  const enHtml = `
    <ul>
      <li class="c-product__item"><a href="https://en.ws-tcg.com/products/ss-aot/">
        <img src="https://en.ws-tcg.com/uploads/ss.png" alt="">
        <p class="c-product__category">Supply Set</p>
        <p class="c-product__ttl">Supply Set Attack On Titan: Final Season</p>
      </a></li>
      <li class="c-product__item"><a href="https://en.ws-tcg.com/products/bp-aot3/">
        <img src="https://en.ws-tcg.com/uploads/bp.png" alt="">
        <p class="c-product__category">Booster Pack</p>
        <p class="c-product__ttl">Booster Pack Attack On Titan: Final Season</p>
      </a></li>
      <li class="c-product__item"><a href="https://en.ws-tcg.com/products/td-aot2/">
        <img src="https://en.ws-tcg.com/uploads/td.png" alt="">
        <p class="c-product__category">Trial Deck</p>
        <p class="c-product__ttl">Trial Deck+ Attack On Titan: Final Season</p>
      </a></li>
    </ul>
  `;
  const enProducts = parseWeissEnProducts(enHtml);
  assert.equal(enProducts.length, 2);
  assert.equal(matchWeissSeries({ officialCode: 'SX04', nameEn: 'Attack On Titan: Final Season' }, enProducts).matched?.sourceUrl, 'https://en.ws-tcg.com/products/bp-aot3/');
  assert.equal(matchWeissSeries({ officialCode: 'BRO2022', nameEn: 'Attack On Titan: Final Season' }, enProducts).matched, null);
});

test('Haikyuu parser excludes sleeves and matches official code when present', () => {
  const html = `
    <a href="HV-P04.html"><img src="./img/HV-P04-thum.webp" alt="">HV-P04 ハイキュー!! バボカ!! BREAK ブースターパック 才能とセンス 発売日 2026年10月24日</a>
    <a href="sleeve-hv-p04_a.html"><img src="./img/sleeve-hv-p04_a-thum.webp" alt="">ハイキュー!! DXカードスリーブ 周辺商品</a>
  `;
  const products = parseHaikyuuProducts(html);
  assert.equal(products.length, 1);
  assert.equal(products[0].code, 'HV-P04');
  assert.equal(matchHaikyuuSeries({ officialCode: 'HV-P04', nameJa: '才能とセンス' }, products).matched?.imageUrl, 'https://www.takaratomy.co.jp/products/haikyuvobacabreak/product/img/HV-P04-thum.webp');
  assert.equal(matchHaikyuuSeries({ officialCode: 'HVBP', nameJa: 'ドンピシャデッキ' }, products).matched, null);
});

test('Yu-Gi-Oh! US parser matches slug code and exact name, prefers booster on duplicate candidates', () => {
  const html = `
    <li>
      <div class="bg"></div>
      <section class="detail clear">
        <section class="alpha">
          <a href="#"><img src="/en/wp-content/uploads/2026/10/msmc_display-550.png" alt="Maze of Machines" /></a>
          <h3><a href="#">Maze of Machines</a></h3>
        </section>
        <section class="beta">
          <a class="btn" href="/en/products/mzmc/">Learn more &gt;</a>
        </section>
      </section>
    </li>
    <li>
      <div class="bg"></div>
      <section class="detail clear">
        <section class="alpha">
          <a href="#"><img src="/en/wp-content/uploads/2025/11/l5dd.png" alt="Legendary 5D's Decks" /></a>
          <h3><a href="#">Legendary 5D&#8217;s Decks</a></h3>
        </section>
        <section class="beta">
          <a class="btn" href="/en/products/l5dd/">Learn more &gt;</a>
        </section>
      </section>
    </li>
  `;
  const products = parseYugiohUsProducts(html, 'Booster Pack');
  assert.equal(products.length, 2);
  const mzmc = matchYugiohUsSeries({ officialCode: 'MZMC', nameEn: 'Maze of Machines' }, products);
  assert.equal(mzmc.matched?.imageUrl, 'https://www.yugioh-card.com/en/wp-content/uploads/2026/10/msmc_display-550.png');
  assert.equal(mzmc.reason, 'slug-code');

  const l5dd = matchYugiohUsSeries({ officialCode: 'L5DD', nameEn: "Legendary 5D&apos;s Decks" }, products);
  assert.equal(l5dd.matched?.sourceUrl, 'https://www.yugioh-card.com/en/products/l5dd/');

  // Ambiguous non-booster candidates must stay unmatched
  const ambiguous = matchYugiohUsSeries({ officialCode: 'XX01', nameEn: 'Dup Name' }, [
    { productName: 'Dup Name', strippedName: 'Dup Name', productType: 'Tin', slug: 'tin-a', imageUrl: 'https://a', sourceUrl: 'https://a' },
    { productName: 'Dup Name', strippedName: 'Dup Name', productType: 'Box Set', slug: 'box-b', imageUrl: 'https://b', sourceUrl: 'https://b' }
  ]);
  assert.equal(ambiguous.matched, null);
  assert.match(ambiguous.reason, /^ambiguous-candidates/);
});

test('buildCoversSql groups by db, escapes quotes, and avoids existing id collisions', () => {
  const existing = new Set(['yugioh-cover-yugioh-ygoprodeck-l5dd']);
  assert.equal(buildCoverProductId('yugioh', 'yugioh-ygoprodeck-l5dd', existing), 'yugioh-cover-yugioh-ygoprodeck-l5dd-2');

  const sql = buildCoversSql([
    {
      seriesId: 'yugioh-ygoprodeck-l5dd',
      game: 'yugioh',
      region: 'US',
      officialCode: 'L5DD',
      productName: "Legendary 5D's Decks",
      productType: 'Box Set',
      imageUrl: 'https://www.yugioh-card.com/en/wp-content/uploads/l5dd.png',
      sourceUrl: 'https://www.yugioh-card.com/en/products/l5dd/',
      source: 'yugioh-official-us',
      db: 'ip2'
    },
    {
      seriesId: 'onepiece-official-tw-st-01',
      game: 'onepiece',
      region: 'TW',
      officialCode: 'ST-01',
      productName: '起始牌組 草帽一行人【ST-01】',
      productType: '起始牌組',
      imageUrl: 'https://asia-tc.onepiece-cardgame.com/st01.webp',
      sourceUrl: 'https://asia-tc.onepiece-cardgame.com/products/decks/st01-04.php',
      source: 'onepiece-official-tw',
      db: 'main'
    }
  ], { existingIds: existing, generatedAt: '2026-12-15T08:00:00.000Z' });

  assert.match(sql, /-- === Database: main \(1 rows\) ===/);
  assert.match(sql, /-- === Database: ip2 \(1 rows\) ===/);
  assert.match(sql, /'yugioh-cover-yugioh-ygoprodeck-l5dd-2'/);
  assert.match(sql, /'Legendary 5D''s Decks'/);
  assert.match(sql, /'onepiece-cover-onepiece-official-tw-st-01'/);
  assert.match(sql, /'sealed-product'/);
  assert.match(sql, /on conflict \(id\) do nothing;/);
});
