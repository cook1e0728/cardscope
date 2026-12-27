import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import {
  DEFAULT_BASE_URL, SITEMAP_MAX_URLS, applyNoindexToHtml, applySeoToHtml, canonicalUrl, cardSeo, cardSitemapEntries, chunkEntries, dateOnly, escapeHtml,
  gameName, homeSeo, jsonLdScript, mergeCardSitemapRows, normalizeBaseUrl, pageSitemapEntries, renderRobotsTxt, renderSitemapIndex, renderUrlSet, seoNoscript, seriesSeo, seriesSeoCards, seriesSitemapEntries, viewSeo,
  withSeriesPages
} from '../providers/seo.mjs';

const BASE = 'https://cardseektcg.com';
const printing = (over = {}) => ({ id: 'p1', cardId: 'pokemon-tcgdex-ja-sv6a-090', seriesId: 'pokemon-tcgdex-ja-sv6a', region: 'JP', language: 'ja-JP', localSetCode: 'SV6a', localCardNumber: '090', rarity: 'SAR', imageUrl: null, ...over });
const card = (over = {}) => ({ id: 'pokemon-tcgdex-ja-sv6a-090', game: 'pokemon', nameZh: '桃歹郎ex', nameJa: 'モモワロウex', nameEn: null, nameKo: null, officialCardNumber: '090', rarity: 'SAR', imageUrl: null, printings: [printing()], ...over });
const series = { id: 'pokemon-tcgdex-ja-sv6a', game: 'pokemon', officialCode: 'SV6a', nameZh: '黑夜漫遊者', nameJa: 'ナイトワンダラー', region: 'JP', releaseDate: '2024-06-07' };
const label = (game, value) => ({ SAR: 'SAR', UR: '終極稀有' })[value] || value;
const seo = (c = card(), over = {}) => cardSeo({ card: c, series, game: { id: 'pokemon', nameZh: '寶可夢' }, baseUrl: BASE, rarityLabel: label, ...over });
const chars = value => Array.from(value).length;

test('gameName maps union-arena to UNION ARENA', () => {
  assert.equal(gameName('union-arena'), 'UNION ARENA');
});

test('card title is name（original name） number rarity｜series｜好卡在 CardSeek, leaving out whatever is missing', () => {
  assert.equal(seo().title, '桃歹郎ex（モモワロウex） 090 SAR｜黑夜漫遊者｜好卡在 CardSeek');
  assert.equal(seo(card({ nameZh: null })).title, 'モモワロウex 090 SAR｜黑夜漫遊者｜好卡在 CardSeek', 'no Chinese name: the original name alone, no empty parentheses');
  const us = card({ nameZh: null, nameJa: null, nameEn: 'Charizard ex', rarity: 'UR', printings: [printing({ region: 'US', language: 'en-US', localSetCode: 'sv3pt5', localCardNumber: '6', rarity: 'UR' })] });
  assert.equal(seo(us).title, 'Charizard ex 6 終極稀有｜黑夜漫遊者｜好卡在 CardSeek', 'the rarity uses its display label');
  assert.equal(seo(card({ rarity: 'NONE', printings: [printing({ rarity: 'NONE' })] })).title, '桃歹郎ex（モモワロウex） 090｜黑夜漫遊者｜好卡在 CardSeek', 'NONE is not a rarity to show');
  assert.equal(seo(card({ printings: [] })).title, '桃歹郎ex（モモワロウex） 090 SAR｜黑夜漫遊者｜好卡在 CardSeek', 'no printing: the card number and rarity still come from the card');
  assert.equal(seo(card(), { series: null }).title, '桃歹郎ex（モモワロウex） 090 SAR｜好卡在 CardSeek', 'no series: that segment is dropped');
  const bare = seo(card({ officialCardNumber: null, rarity: null, nameJa: null, printings: [] }), { series: null }).title;
  assert.equal(bare, '桃歹郎ex｜好卡在 CardSeek', 'only a name: no empty parentheses, no stray spaces or separators');
  for (const title of [seo().title, bare, seo(card(), { series: null }).title]) assert.doesNotMatch(title, /（）|\s\s|^｜|｜｜|\s｜|｜\s/, title);
  assert.equal(seo(card({ nameZh: null, nameJa: null }), {}), null, 'a card without any name has no page');
});

test('card description names the game, series, edition, number, rarity and version count, in 80-150 characters and without price talk', () => {
  const description = seo(card({ printings: [printing(), printing({ id: 'p2', region: 'TW', localSetCode: 'SV6a', localCardNumber: '090' })] })).description;
  for (const part of ['寶可夢', '黑夜漫遊者', 'SV6a', '090', 'SAR', '2 個版本', '桃歹郎ex（モモワロウex）']) assert.match(description, new RegExp(part.replace(/[（）]/g, '\\$&')));
  assert.ok(chars(description) >= 80 && chars(description) <= 150, `length ${chars(description)}`);
  assert.doesNotMatch(description, /價|NT\$|\$|¥|円|元/);
  const long = seo(card({ nameZh: '極長的名稱'.repeat(30) })).description;
  assert.ok(chars(long) <= 150 && long.endsWith('…'), 'over-long descriptions are cut with an ellipsis');
});

test('canonical keeps only game and card, whatever else the request carried', () => {
  assert.equal(seo().canonical, `${BASE}/?game=pokemon&card=pokemon-tcgdex-ja-sv6a-090`);
  assert.equal(canonicalUrl(BASE, { game: 'pokemon', card: 'a b&c', series: 'ignored-when-card' }), `${BASE}/?game=pokemon&card=a+b%26c`);
  assert.equal(canonicalUrl(BASE, { game: 'yugioh', series: 's1' }), `${BASE}/?game=yugioh&series=s1`);
  assert.equal(canonicalUrl(BASE, { game: 'pokemon', series: 's1', region: 'TW' }), `${BASE}/?game=pokemon&series=s1&region=TW`, 'a series link names its region, or the front end falls back to the game default region');
  assert.equal(canonicalUrl(BASE, { game: 'pokemon', card: 'c1', region: 'TW' }), `${BASE}/?game=pokemon&card=c1`, 'a card link never carries a region');
  assert.equal(canonicalUrl(BASE, {}), `${BASE}/`);
  assert.equal(normalizeBaseUrl('https://example.test/some/path/'), 'https://example.test');
  assert.equal(normalizeBaseUrl('javascript:alert(1)'), DEFAULT_BASE_URL);
  assert.equal(normalizeBaseUrl(undefined), DEFAULT_BASE_URL);
});

test('og:image is the card art when displayable, the One Piece proxy for official art, and the site logo otherwise', () => {
  assert.equal(seo().image, `${BASE}/assets/brand/web/og-default-1200x630.png`);
  assert.equal(seo().imageIsCardArt, false);
  assert.equal(seo(card({ imageUrl: 'https://img.example.test/sv6a-090.jpg' })).image, 'https://img.example.test/sv6a-090.jpg');
  assert.equal(seo(card({ imageUrl: '/assets/cards/a.webp' })).image, `${BASE}/assets/cards/a.webp`);
  const op = 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP01-001.png';
  assert.equal(seo(card({ imageUrl: op })).image, `${BASE}/api/images/onepiece?url=${encodeURIComponent(op)}`);
  const konami = 'https://www.db.yugioh-card.com/yugiohdb/get_image.action?type=1&osplang=1&cid=4031&ciid=1&enc=a-b_c';
  assert.equal(seo(card({ imageUrl: konami })).image, `${konami}&request_locale=ja`, '遊戲王日版官方圖指定日文');
  for (const url of [`${konami}&request_locale=ja`, `${konami}&request_locale=en`]) assert.equal(seo(card({ imageUrl: url })).image, url);
  assert.equal(seo(card({ imageUrl: 'javascript:alert(1)' })).image, `${BASE}/assets/brand/web/og-default-1200x630.png`);
});

test('JSON-LD is a BreadcrumbList home > game > series > card, with no Product or Offer', () => {
  const [crumbs] = seo().jsonLd;
  assert.equal(crumbs['@type'], 'BreadcrumbList');
  assert.deepEqual(crumbs.itemListElement.map(item => [item.position, item.name, item.item]), [
    [1, '首頁', `${BASE}/`], [2, '寶可夢', `${BASE}/?game=pokemon`], [3, '黑夜漫遊者', `${BASE}/?game=pokemon&series=pokemon-tcgdex-ja-sv6a&region=JP`], [4, '桃歹郎ex', `${BASE}/?game=pokemon&card=pokemon-tcgdex-ja-sv6a-090`]
  ]);
  assert.equal(JSON.stringify(seo().jsonLd).includes('Product'), false);
  assert.equal(JSON.stringify(seo().jsonLd).includes('Offer'), false);
  assert.equal(seo(card(), { series: null }).jsonLd[0].itemListElement.length, 3, 'no known series: that level is skipped');
  const script = jsonLdScript({ name: '</script><script>alert(1)</script> & \u2028' });
  assert.equal(script.slice('<script type="application/ld+json">'.length, -'</script>'.length).includes('<'), false);
  assert.equal(JSON.parse(script.replace(/^<script[^>]*>|<\/script>$/g, '')).name, '</script><script>alert(1)</script> & \u2028', 'the escaping round-trips');
});

test('series page N (load more) has its own canonical and title; other pages are untouched', () => {
  const base = seriesSeo({ series, baseUrl: BASE, printingCount: 106 });
  const page2 = withSeriesPages(base, '2');
  assert.equal(page2.canonical, `${base.canonical}&pages=2`);
  assert.equal(page2.title, '黑夜漫遊者 卡表｜日版寶可夢・共 106 張｜第 2 頁｜好卡在 CardSeek');
  assert.equal(withSeriesPages(base, '99').canonical, `${base.canonical}&pages=3`, 'capped by printingCount (106 / 48 -> 3 pages)');
  const small = seriesSeo({ series, baseUrl: BASE, printingCount: 30 });
  assert.equal(withSeriesPages(small, '2'), small, 'single-page series stays on page 1');
  const unknown = seriesSeo({ series, baseUrl: BASE });
  assert.equal(withSeriesPages(unknown, '99').canonical, `${unknown.canonical}&pages=20`, 'unknown count falls back to 20-page cap');
  for (const pages of [null, '1', 'x', '0']) assert.equal(withSeriesPages(base, pages), base);
  const card = { kind: 'card', canonical: 'c', title: 't' };
  assert.equal(withSeriesPages(card, '3'), card);
});

test('O5/O6: home WebSite+SearchAction JSON-LD, game/view BreadcrumbList, English-Chinese spacing, and card markup cleanup', () => {
  const home = homeSeo({ baseUrl: BASE });
  assert.equal(home.jsonLd.length, 1);
  assert.equal(home.jsonLd[0]['@type'], 'WebSite');
  assert.equal(home.jsonLd[0].name, '好卡在 CardSeek');
  assert.equal(home.jsonLd[0].potentialAction['@type'], 'SearchAction');
  assert.equal(home.jsonLd[0].potentialAction.target, `${BASE}/?q={search_term_string}`);

  const ua = homeSeo({ gameId: 'union-arena', baseUrl: BASE });
  assert.equal(ua.title, 'UNION ARENA 卡牌圖鑑｜好卡在 CardSeek');
  assert.match(ua.description, /^UNION ARENA 卡牌圖鑑/);
  assert.equal(ua.jsonLd.length, 1);
  assert.equal(ua.jsonLd[0]['@type'], 'BreadcrumbList');
  assert.deepEqual(ua.jsonLd[0].itemListElement.map(i => [i.position, i.name, i.item]), [
    [1, '首頁', `${BASE}/`],
    [2, 'UNION ARENA', `${BASE}/?game=union-arena`]
  ]);

  const about = viewSeo({ view: 'about', baseUrl: BASE });
  assert.equal(about.jsonLd.length, 1);
  assert.equal(about.jsonLd[0]['@type'], 'BreadcrumbList');
  assert.deepEqual(about.jsonLd[0].itemListElement.map(i => [i.position, i.name]), [
    [1, '首頁'],
    [2, '資料收錄狀態']
  ]);

  const tagged = seo(card({ nameZh: '<火箭隊的>超夢ex', nameJa: 'ロケット団のミュウツーex' }));
  assert.equal(tagged.title.includes('<'), false);
  assert.equal(tagged.title.includes('>'), false);
  assert.match(tagged.title, /^火箭隊的超夢ex（ロケット団のミュウツーex）/);
  assert.equal(tagged.summary.heading, '火箭隊的超夢ex');

  const supporter = seo(card({ nameZh: '博士的研究 [支援者]', nameJa: '博士の研究' }));
  assert.equal(supporter.title.includes('[支援者]'), false);
  assert.match(supporter.title, /^博士的研究（博士の研究）/);
});

test('series pages get a title, description, canonical and breadcrumb of their own', () => {
  const result = seriesSeo({ series, baseUrl: BASE, printingCount: 106 });
  assert.equal(result.title, '黑夜漫遊者 卡表｜日版寶可夢・共 106 張｜好卡在 CardSeek');
  assert.equal(seriesSeo({ series, baseUrl: BASE }).title, '黑夜漫遊者 卡表｜日版寶可夢｜好卡在 CardSeek', 'no count: the count is left out');
  assert.equal(result.canonical, `${BASE}/?game=pokemon&series=pokemon-tcgdex-ja-sv6a&region=JP`);
  assert.match(result.description, /黑夜漫遊者（SV6a）是寶可夢日版的卡牌系列，發售日 2024-06-07，共收錄 106 張卡/);
  assert.ok(chars(result.description) >= 80 && chars(result.description) <= 150);
  assert.deepEqual(result.jsonLd[0].itemListElement.map(item => item.name), ['首頁', '寶可夢', '黑夜漫遊者']);
  assert.equal(seriesSeo({ series: { ...series, nameZh: null, nameJa: null, officialCode: null }, baseUrl: BASE }), null);
  assert.doesNotMatch(seriesSeo({ series, baseUrl: BASE }).description, /共收錄/, 'no count: the sentence is left out');
});

test('every string is HTML-escaped in the head and the noscript summary, and "$&" in a name stays literal', () => {
  const hostile = card({ nameZh: '<img src=x onerror=alert(1)> "q" \'s\' & $& $1', imageUrl: 'https://img.example.test/a.jpg?x=1&y="2"' });
  const html = '<!doctype html><html><head><meta charset="utf-8"><title>好卡在 CardSeek｜TCG 卡牌圖鑑</title><meta name="description" content="old"><meta property="og:title" content="old"><meta property="og:type" content="website"></head><body><main>x</main></body></html>';
  const out = applySeoToHtml(html, seo(hostile));
  assert.equal(out.includes('<img src=x'), false, 'no raw tag from the name');
  assert.equal(out.includes('onerror=alert(1)>'), false);
  assert.match(out, /<title>&lt;img src=x onerror=alert\(1\)&gt; &quot;q&quot; &#39;s&#39; &amp; \$&amp; \$1（/);
  assert.ok(out.includes('<meta property="og:image" content="https://img.example.test/a.jpg?x=1&amp;y=%222%22">'));
  assert.match(out, /<noscript><section aria-label="卡片摘要"><h2>&lt;img/);
  assert.equal((out.match(/<title>/g) || []).length, 1);
  assert.equal((out.match(/name="description"/g) || []).length, 1, 'the old description is replaced, not duplicated');
  assert.equal((out.match(/property="og:title"/g) || []).length, 1);
  assert.equal((out.match(/property="og:type"/g) || []).length, 1, 'tags we do not override stay');
  assert.match(out, /<link rel="canonical" href="https:\/\/cardseektcg.com\/\?game=pokemon&amp;card=/);
  assert.match(out, /<meta name="twitter:card" content="summary">/);
  assert.match(out, /<body><noscript>/);
  assert.equal(applyNoindexToHtml(html).includes('<meta name="robots" content="noindex"></head>'), true);
});

test('noscript carries the visible card facts only', () => {
  const out = applySeoToHtml('<html><head></head><body class="x"><main></main></body></html>', seo());
  const noscript = out.match(/<noscript>[\s\S]*?<\/noscript>/)[0];
  for (const part of ['桃歹郎ex', '寶可夢', '黑夜漫遊者', '日版', '090', 'SAR']) assert.ok(noscript.includes(part), part);
  assert.equal(/display:\s*none|hidden/i.test(noscript), false);
  assert.ok(out.startsWith('<html><head><title>'), 'a missing title is added');
});

test('robots.txt allows everything but /api/, and points to the sitemap index', () => {
  const robots = renderRobotsTxt('https://example.test/');
  assert.match(robots, /^User-agent: \*\nAllow: \/\n/);
  assert.match(robots, /\nDisallow: \/api\/\n/);
  assert.match(robots, /\nUser-agent: SemrushBot\nUser-agent: SERankingBacklinksBot\nDisallow: \/\n/);
  assert.match(robots, /\nSitemap: https:\/\/example\.test\/sitemap\.xml\n$/);
  assert.ok(robots.indexOf('Allow: /api/images/') < robots.indexOf('Disallow: /api/'), 'the image proxy stays reachable for link previews');
});

test('sitemap helpers: index and url set format, escaped URLs, 40,000-URL files, canonical card rows', () => {
  const urlset = renderUrlSet([{ loc: `${BASE}/?game=pokemon&card=a`, lastmod: '2026-10-14' }, { loc: `${BASE}/` }]);
  assert.match(urlset, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  assert.ok(urlset.includes('<url><loc>https://cardseektcg.com/?game=pokemon&amp;card=a</loc><lastmod>2026-10-14</lastmod></url>'));
  assert.ok(urlset.includes('<url><loc>https://cardseektcg.com/</loc></url>'));
  const index = renderSitemapIndex([{ loc: `${BASE}/sitemaps/cards-1.xml`, lastmod: '2026-10-15' }]);
  assert.ok(index.includes('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://cardseektcg.com/sitemaps/cards-1.xml</loc><lastmod>2026-10-15</lastmod></sitemap></sitemapindex>'));
  const many = Array.from({ length: SITEMAP_MAX_URLS * 2 + 1 }, (_, i) => ({ loc: `u${i}` }));
  assert.deepEqual(chunkEntries(many).map(part => part.length), [SITEMAP_MAX_URLS, SITEMAP_MAX_URLS, 1]);
  assert.equal(chunkEntries(many.slice(0, 5), 10 ** 9).length, 1, 'a size above 40,000 is capped');
  assert.deepEqual(chunkEntries([]), []);
  assert.deepEqual(pageSitemapEntries(BASE, ['pokemon', 'yugioh']).map(entry => entry.loc), [`${BASE}/`, `${BASE}/?game=pokemon`, `${BASE}/?game=yugioh`, `${BASE}/?view=about`, `${BASE}/?view=privacy`, `${BASE}/?view=market`]);
  assert.equal(pageSitemapEntries(BASE, ['pokemon']).some(entry => entry.loc.includes('collection')), false, 'the collection page lives on the visitor\'s device: not in the sitemap');
  assert.equal(dateOnly('2026-10-14 08:19:19.5761+00'), '2026-10-14');
  assert.equal(dateOnly('nonsense'), '');

  const groups = mergeCardSitemapRows([
    { id: 'a', canonical_id: 'g1', game_id: 'pokemon', updated_at: '2026-10-01T00:00:00Z', name_zh: '甲', name_ja: null, name_en: null, name_ko: null },
    { id: 'b', canonical_id: 'g1', game_id: 'pokemon', updated_at: '2027-01-14T00:00:00Z', name_zh: null, name_ja: 'ビー', name_en: null, name_ko: null },
    { id: 'c', canonical_id: 'c', game_id: 'yugioh', updated_at: '2026-09-01T00:00:00Z', name_zh: '  ', name_ja: '', name_en: null, name_ko: null },
    { id: 'd', canonical_id: null, game_id: 'yugioh', updated_at: '2026-08-01T00:00:00Z', name_zh: null, name_ja: null, name_en: 'Dee', name_ko: null }
  ]);
  assert.deepEqual(cardSitemapEntries(BASE, groups), [{ loc: `${BASE}/?game=yugioh&card=d`, lastmod: '2026-12-11' }, { loc: `${BASE}/?game=pokemon&card=g1`, lastmod: '2027-01-14' }], 'sorted by id, one entry per canonical id, newest updated_at, never before the page template revision');
  assert.equal(seriesSitemapEntries(BASE, [{ id: 's1', game_id: 'pokemon', name_zh: '一', updated_at: '2026-10-02T00:00:00Z' }, { id: 's2', game_id: 'pokemon' }, { id: 's3', name_zh: '無遊戲' }]).length, 1, 'nameless or gameless series are left out');
});

// --- Over HTTP, with Supabase replaced by a fixture server ---

import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';
const root = new URL('..', import.meta.url);
const SITEMAP_CARD_SELECT = 'id,canonical_id,game_id,updated_at,name_zh,name_ja,name_en,name_ko';
const named = { name_zh: '卡', name_ja: null, name_en: null, name_ko: null };
const cardRows = Array.from({ length: 2100 }, (_, i) => ({ id: `c${String(i).padStart(4, '0')}`, canonical_id: `c${String(i).padStart(4, '0')}`, game_id: i % 2 ? 'yugioh' : 'pokemon', updated_at: '2026-10-01T00:00:00+00:00', ...named }));
Object.assign(cardRows[1], { canonical_id: 'group-a', updated_at: '2026-10-01T00:00:00+00:00' });
Object.assign(cardRows[2], { canonical_id: 'group-a', updated_at: '2026-10-14T08:19:19+00:00' });
Object.assign(cardRows[3], { name_zh: '', name_ja: null, name_en: '   ', name_ko: null });
const EXPECTED_CARD_URLS = 2100 - 1 - 1; // one nameless row, and two rows sharing one canonical page
const seriesRows = [{ id: 'pokemon-tcgdex-ja-sv6a', game_id: 'pokemon', region: 'JP', official_code: 'SV6a', name_zh: '黑夜漫遊者', updated_at: '2026-10-02T00:00:00+00:00', name_ja: null, name_en: null, name_ko: null }, { id: 'yugioh-x', game_id: 'yugioh', region: 'US', official_code: null, name_zh: null, name_ja: null, name_en: 'X Set', name_ko: null, updated_at: '2026-10-03T00:00:00+00:00' }, { id: 'ghost', game_id: 'pokemon', official_code: null, name_zh: null, name_ja: null, name_en: null, name_ko: null, updated_at: '2026-10-03T00:00:00+00:00' }];
const detail = (cardRow, seriesRow = series) => ({ cards: [cardRow], series: [seriesRow], games: [{ id: cardRow.game, nameZh: '寶可夢' }] });
const detailBase = { canonicalId: null, seriesId: series.id, officialCardNumber: '090', nameEn: null, nameKo: null, aliases: [], metadata: {} };
const fixtureCards = {
  'pokemon-tcgdex-ja-sv6a-090': detail({ ...detailBase, id: 'pokemon-tcgdex-ja-sv6a-090', game: 'pokemon', rarity: 'SAR', nameZh: '桃歹郎ex', nameJa: 'モモワロウex', printings: [{ ...printing(), source: 'pokemon-card-official-jp', providerId: 'x', imageUrl: 'https://img.example.test/sv6a-090.jpg', imageRehostRequired: false, imageRightsStatus: 'not-provided', metadata: {} }] }),
  'pokemon-noimage': detail({ ...detailBase, id: 'pokemon-noimage', game: 'pokemon', rarity: 'RR', nameZh: null, nameJa: null, nameEn: 'Charizard ex', officialCardNumber: '6', printings: [{ ...printing({ id: 'p9', cardId: 'pokemon-noimage', region: 'US', language: 'en-US', localSetCode: 'sv3pt5', localCardNumber: '6', rarity: 'RR' }), source: 'tcgdex-ja', providerId: 'y', imageUrl: 'https://img.example.test/hidden.jpg', imageRehostRequired: false, imageRightsStatus: 'not-provided', metadata: {} }] }),
  'pokemon-hostile': detail({ ...detailBase, id: 'pokemon-hostile', game: 'pokemon', rarity: 'RR', nameZh: '</title><script>alert(1)</script>', nameJa: null, printings: [{ ...printing({ id: 'p8', cardId: 'pokemon-hostile' }), source: 'tcgdex-ja', providerId: 'z', imageRehostRequired: false, metadata: {} }] })
};
const mock = { server: null, port: 0, sitemapPages: 0, failSitemap: false };
let app, appPort, indexHtml;

before(async () => {
  indexHtml = await readFile(new URL('index.html', root), 'utf8');
  mock.server = createServer((req, res) => {
    const url = new URL(req.url, 'http://mock-supabase'), table = url.pathname.split('/').at(-1);
    let raw = '';
    req.on('data', chunk => { raw += chunk; });
    req.on('end', () => {
      const reply = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
      const cardId = table === 'get_card_detail' ? JSON.parse(raw || '{}').p_id : null;
      if (cardId === 'pokemon-slow') return void setTimeout(() => { try { reply(200, { cards: [], series: [], games: [] }); } catch { /* the server hung up first */ } }, 4000);
      if (cardId === 'pokemon-broken') return reply(500, { message: 'boom' });
      if (cardId !== null) return reply(200, fixtureCards[cardId] || { cards: [], series: [], games: [] });
      if (table === 'tcg_cards' && url.searchParams.get('select') === SITEMAP_CARD_SELECT) {
        mock.sitemapPages += 1;
        if (mock.failSitemap) return reply(500, { message: 'sitemap boom' });
        const after = (url.searchParams.get('id') || '').replace(/^gt\./, ''), limit = Number(url.searchParams.get('limit'));
        assert.equal(url.searchParams.get('order'), 'id.asc');
        assert.ok(limit <= 1000, 'pages are at most 1000 rows');
        return reply(200, cardRows.filter(row => row.id > after).slice(0, limit));
      }
      if (table === 'tcg_printings' && url.searchParams.get('series_id')) { const rows = Array.from({ length: 120 }, (_, i) => ({ card_id: `c${i % 106}` })); return reply(200, rows, { 'content-range': '0-119/120' }); }
      if (table === 'tcg_cards') return reply(500, { message: 'broken' });
      if (table === 'tcg_series' && url.searchParams.get('id')?.startsWith('eq.')) {
        const row = seriesRows.find(item => `eq.${item.id}` === url.searchParams.get('id'));
        return reply(200, row ? [{ id: row.id, game: row.game_id, officialCode: row.official_code, nameZh: row.name_zh, nameJa: row.name_ja, nameEn: row.name_en, nameKo: row.name_ko, region: 'JP', releaseDate: '2024-06-07' }] : []);
      }
      if (table === 'tcg_series') {
        const after = (url.searchParams.get('id') || '').replace(/^gt\./, '');
        return reply(200, seriesRows.filter(row => row.id > after).sort((a, b) => (a.id < b.id ? -1 : 1)).slice(0, Number(url.searchParams.get('limit'))));
      }
      reply(200, []);
    });
  });
  mock.port = await listenOnUsablePort(mock.server);
  app = await spawnTestServer({ label: 'seo fixture', cwd: root, env: { SUPABASE_URL: `http://127.0.0.1:${mock.port}`, SUPABASE_SERVICE_KEY: 'local-fixture-key', PUBLIC_BASE_URL: 'https://seo.example.test', SITEMAP_URLS_PER_FILE: '1000' } });
  appPort = app.port;
});

after(async () => {
  await app?.stop();
  await closeHttpServer(mock.server);
});

const get = async path => { const response = await fetch(`http://127.0.0.1:${appPort}${path}`); return { status: response.status, type: response.headers.get('content-type'), headers: response.headers, body: await response.text() }; };
const head = body => body.slice(0, body.indexOf('</head>'));

test('HTTP: a card URL gets its own title, description, canonical, Open Graph, JSON-LD and noscript summary', async () => {
  const page = await get('/?game=pokemon&card=pokemon-tcgdex-ja-sv6a-090&region=JP&sort=rarity-desc&q=%E6%A1%83');
  assert.equal(page.status, 200);
  assert.match(page.type, /^text\/html/);
  assert.match(head(page.body), /<title>桃歹郎ex（モモワロウex） 090 SAR｜黑夜漫遊者｜好卡在 CardSeek<\/title>/);
  assert.match(head(page.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/\?game=pokemon&amp;card=pokemon-tcgdex-ja-sv6a-090">/);
  assert.match(head(page.body), /<meta property="og:image" content="https:\/\/img\.example\.test\/sv6a-090\.jpg">/);
  assert.match(head(page.body), /<meta property="og:title" content="桃歹郎ex（モモワロウex） 090 SAR｜黑夜漫遊者｜好卡在 CardSeek">/);
  assert.match(page.body, /<div class="hero-intro"><h1 data-home="找卡、比價、收藏一次搞定">桃歹郎ex<\/h1>/, 'the hero h1 carries the card name');
  assert.equal(page.body.includes('<h1>找卡、比價、收藏一次搞定</h1>'), false);
  assert.match(head(page.body), /<meta name="description" content="桃歹郎ex（モモワロウex）是寶可夢卡牌，收錄於日版「黑夜漫遊者」SV6a 系列/);
  assert.match(head(page.body), /<script type="application\/ld\+json">\{"@context":"https:\/\/schema\.org","@type":"BreadcrumbList"/);
  assert.equal((page.body.match(/<title>/g) || []).length, 1);
  assert.equal((page.body.match(/<link rel="canonical"/g) || []).length, 1);
  assert.match(page.body, /<body><noscript><section aria-label="卡片摘要"><h2>桃歹郎ex<\/h2>/);
  assert.equal(page.body.includes('og:image" content="https://img.example.test/hidden.jpg'), false);
  assert.ok(page.body.includes('<main class="wrap"'), 'the rest of the page is untouched');
});

test('HTTP: a card without a displayable image uses the site logo and its original name', async () => {
  const page = await get('/?game=pokemon&card=pokemon-noimage');
  assert.equal(page.status, 200);
  assert.match(head(page.body), /<title>Charizard ex 6 RR｜黑夜漫遊者｜好卡在 CardSeek<\/title>/);
  assert.match(head(page.body), /<meta property="og:image" content="https:\/\/seo\.example\.test\/assets\/brand\/web\/og-default-1200x630\.png">/);
  assert.equal(head(page.body).includes('hidden.jpg'), false, 'an image the policy does not allow is never advertised');
});

test('HTTP: card names cannot break out of the head', async () => {
  const page = await get('/?game=pokemon&card=pokemon-hostile');
  assert.equal(page.status, 200);
  assert.equal(head(page.body).includes('<script>alert(1)</script>'), false);
  assert.match(head(page.body), /<title>&lt;\/title&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; 090 SAR｜/);
  assert.match(page.body, /<div class="hero-intro"><h1 data-home="找卡、比價、收藏一次搞定">&lt;\/title&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/h1>/, 'the hero h1 is escaped too');
  assert.equal(page.body.includes('<noscript><section aria-label="卡片摘要"><h2></title>'), false);
});

test('HTTP: a series URL gets a series title and canonical', async () => {
  const page = await get('/?game=pokemon&series=pokemon-tcgdex-ja-sv6a&region=JP');
  assert.equal(page.status, 200);
  assert.match(head(page.body), /<title>黑夜漫遊者 卡表｜日版寶可夢・共 106 張｜好卡在 CardSeek<\/title>/);
  assert.match(page.body, /<div class="hero-intro"><h1 data-home="找卡、比價、收藏一次搞定">黑夜漫遊者<\/h1>/, 'the hero h1 carries the series name');
  assert.match(head(page.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/\?game=pokemon&amp;series=pokemon-tcgdex-ja-sv6a&amp;region=JP">/);
  assert.match(head(page.body), /共收錄 106 張卡/);
  assert.match(page.body, /<noscript><section aria-label="系列摘要">/);
});

test('HTTP: a card or series that does not exist is a 404 with the normal page and noindex', async () => {
  for (const path of ['/?game=pokemon&card=no-such-card', '/?game=pokemon&series=no-such-series']) {
    const page = await get(path);
    assert.equal(page.status, 404, path);
    assert.match(page.type, /^text\/html/);
    assert.ok(page.body.includes('<main class="wrap"'), 'the front end still loads to show its own not-found state');
    assert.match(head(page.body), /<meta name="robots" content="noindex">/);
    assert.match(head(page.body), /<title>好卡在 CardSeek｜TCG 卡牌圖鑑<\/title>/);
  }
});

test('HTTP: card and series pages revalidate (no-cache + ETag, 304 on a matching If-None-Match); the 404 page has no ETag', async () => {
  for (const path of ['/?game=pokemon&card=pokemon-tcgdex-ja-sv6a-090', '/?game=pokemon&series=pokemon-tcgdex-ja-sv6a&region=JP']) {
    const first = await get(path), etag = first.headers.get('etag');
    assert.equal(first.status, 200, path);
    assert.equal(first.headers.get('cache-control'), 'no-cache', path);
    assert.match(etag, /^"[0-9a-f]{40}(?:-(?:br|gz))?"$/, path);
    for (const header of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const again = await fetch(`http://127.0.0.1:${appPort}${path}`, { headers: { 'if-none-match': header } });
      assert.equal(again.status, 304, `${path} with If-None-Match ${header}`);
      assert.equal(await again.text(), '');
      assert.equal(again.headers.get('etag'), etag);
      assert.equal(again.headers.get('cache-control'), 'no-cache');
    }
    const stale = await fetch(`http://127.0.0.1:${appPort}${path}`, { headers: { 'if-none-match': '"stale"' } });
    assert.equal(stale.status, 200, 'a different ETag gets the full page');
  }
  const missing = await get('/?game=pokemon&card=no-such-card');
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('cache-control'), 'no-cache');
  assert.equal(missing.headers.get('etag'), null);
});

test('HTTP: every kind of response carries the security headers; pages also carry the enforced CSP', async () => {
  for (const path of ['/', '/?game=pokemon&card=no-such-card', '/?game=pokemon&series=pokemon-tcgdex-ja-sv6a', '/robots.txt', '/sitemaps/pages.xml', '/no-such-file', '/api/providers']) {
    const { headers } = await get(path);
    assert.equal(headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(headers.get('x-frame-options'), 'SAMEORIGIN', path);
    assert.equal(headers.get('referrer-policy'), 'strict-origin-when-cross-origin', path);
    assert.ok(headers.get('strict-transport-security'), path);
    assert.ok(headers.get('permissions-policy').includes('camera=()') && headers.get('permissions-policy').includes('gyroscope=(self)') && headers.get('permissions-policy').includes('accelerometer=(self)'), path);
    assert.equal(headers.get('cross-origin-opener-policy'), 'same-origin', path);
    assert.equal(headers.has('content-security-policy'), true, path);
    assert.equal(headers.get('content-security-policy') === "default-src 'none'", path.startsWith('/api/'), path);
  }
  const csp = (await get('/')).headers.get('content-security-policy');
  assert.ok(csp.includes('https://images.pokemontcg.io'));
  assert.equal((await get('/')).headers.has('content-security-policy-report-only'), false, 'enforced, not report-only');
});

test('HTTP: a database failure or a slow database serves the original page with 200', async () => {
  const broken = await get('/?game=pokemon&card=pokemon-broken');
  assert.equal(broken.status, 200);
  assert.equal(broken.body, indexHtml);
  const started = Date.now(), slow = await get('/?game=pokemon&card=pokemon-slow');
  assert.equal(slow.status, 200);
  assert.equal(slow.body, indexHtml);
  assert.ok(Date.now() - started < 3500, `answered after the 1.5 s limit (${Date.now() - started} ms), not after the database`);
});

test('HTTP: the home page and game pages get a canonical, og:image and (games) their own title; sub-pages with view and other parameters stay as they are', async () => {
  const home = await get('/');
  assert.equal(home.status, 200);
  assert.match(head(home.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/">/);
  assert.match(head(home.body), /<meta property="og:image" content="https:\/\/seo\.example\.test\/assets\/brand\/web\/og-default-1200x630\.png">/);
  assert.match(head(home.body), /<meta property="og:image:width" content="1200">/);
  assert.match(head(home.body), /<meta property="og:image:height" content="630">/);
  assert.match(head(home.body), /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(head(home.body), /<title>好卡在 CardSeek｜TCG 卡牌圖鑑<\/title>/);
  assert.equal(home.body.includes('<noscript>'), indexHtml.includes('<noscript>'), 'no card summary is added to the home page');
  assert.equal((home.body.match(/rel="canonical"/g) || []).length, 1);
  for (const path of ['/?game=haikyuu&region=JP&sort=rarity-desc&q=x&pages=2', '/?game=haikyuu']) {
    const page = await get(path);
    assert.equal(page.status, 200, path);
    assert.match(head(page.body), /<title>排球少年卡牌圖鑑｜好卡在 CardSeek<\/title>/, path);
    assert.match(head(page.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/\?game=haikyuu">/, path);
    assert.match(head(page.body), /<meta property="og:image" content="https:\/\/seo\.example\.test\/assets\/brand\/web\/og-default-1200x630\.png">/, path);
  }
  // 遊戲王在第二庫：沒設定第二庫（這個測試只有主庫）時它不是有效遊戲，當成首頁。
  assert.match(head((await get('/?game=yugioh')).body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/">/, 'yugioh needs the second database');
  assert.match(head((await get('/?game=bogus')).body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/">/, 'an unknown game is the home page');
  const onepieceAll = await get('/?game=onepiece&view=all');
  assert.equal(onepieceAll.status, 200);
  assert.match(head(onepieceAll.body), /<title>航海王卡牌圖鑑｜好卡在 CardSeek<\/title>/);
  assert.match(head(onepieceAll.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/\?game=onepiece">/);
  assert.match(head(onepieceAll.body), /<meta property="og:image" content="https:\/\/seo\.example\.test\/assets\/brand\/web\/og-default-1200x630\.png">/);
  const pagesSitemap = await get('/sitemaps/pages.xml');
  assert.equal(pagesSitemap.status, 200);
  assert.doesNotMatch(pagesSitemap.body, /view=all/);
  for (const path of ['/?view=other', '/?game=pokemon&view=other']) {
    const res = await get(path);
    assert.equal(res.status, 200, path);
    assert.match(head(res.body), /<meta name="robots" content="noindex,follow">/, path);
  }
  const indexRes = await fetch(`http://127.0.0.1:${appPort}/index.html`, { redirect: 'manual' });
  assert.equal(indexRes.status, 301);
  assert.equal(indexRes.headers.get('location'), '/');
});

test('HTTP: ?view=about and ?view=privacy have their own title, canonical and description', async () => {
  for (const [view, title] of [['about', '資料收錄狀態｜好卡在 CardSeek'], ['privacy', '隱私說明、使用條款與權利通知｜好卡在 CardSeek']]) {
    const page = await get(`/?view=${view}`);
    assert.equal(page.status, 200, view);
    assert.match(head(page.body), new RegExp(`<title>${title}</title>`), view);
    assert.match(head(page.body), new RegExp(`<link rel="canonical" href="https://seo\\.example\\.test/\\?view=${view}">`), view);
    assert.equal((page.body.match(/rel="canonical"/g) || []).length, 1, view);
    assert.equal((page.body.match(/name="description"/g) || []).length, 1, view);
    assert.equal(page.body.includes('<noscript><section'), false, 'no card summary on a view page');
    assert.match(head(page.body), /<meta name="twitter:card" content="summary_large_image">/, view);
    if (view === 'privacy') {
      assert.match(head(page.body), /<meta name="description" content="[^"]*不放 cookie 與廣告追蹤碼[^"]*Cloudflare Web Analytics[^"]*">/);
    }
  }
});

test('HTTP: ?view=market has its own title, canonical and description and is in the sitemap; ?view=collection is noindex and not', async () => {
  const market = await get('/?view=market');
  assert.equal(market.status, 200);
  assert.match(head(market.body), /<title>卡牌參考價漲跌與時事｜好卡在 CardSeek<\/title>/);
  assert.match(head(market.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/\?view=market">/);
  assert.match(head(market.body), /<meta name="description" content="[^"]*參考價不是成交價[^"]*">/);
  assert.equal(market.body.includes('name="robots"'), false, 'the market page is indexable');
  const collection = await get('/?view=collection');
  assert.equal(collection.status, 200);
  assert.match(head(collection.body), /<title>我的收藏｜好卡在 CardSeek<\/title>/);
  assert.match(head(collection.body), /<link rel="canonical" href="https:\/\/seo\.example\.test\/\?view=collection">/);
  assert.match(head(collection.body), /<meta name="robots" content="noindex">/, 'local data: nothing for a crawler to index');
  const pages = await get('/sitemaps/pages.xml');
  assert.match(pages.body, /view=market/);
  assert.doesNotMatch(pages.body, /view=collection/);
  assert.equal(viewSeo({ view: 'collection', baseUrl: BASE }).noindex, true);
  assert.equal(viewSeo({ view: 'market', baseUrl: BASE }).noindex, undefined);
});

test('HTTP: a card page with art uses the small twitter card; the default image gets 1200x630 and the large one', async () => {
  const art = head((await get('/?game=pokemon&card=pokemon-tcgdex-ja-sv6a-090')).body);
  assert.match(art, /<meta name="twitter:card" content="summary">/);
  assert.equal(art.includes('og:image:width'), false, 'no fixed size for card art');
  const plain = head((await get('/?game=pokemon&card=pokemon-noimage')).body);
  assert.match(plain, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(plain, /<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">/);
});

test('HTTP: /.well-known/security.txt is served as plain text with the contact mailbox and a future expiry', async () => {
  const page = await get('/.well-known/security.txt');
  assert.equal(page.status, 200);
  assert.match(page.type, /^text\/plain/);
  assert.match(page.body, /^Contact: mailto:contact@cardseektcg.com$/m);
  assert.match(page.body, /^Preferred-Languages: zh-TW, en$/m);
  assert.doesNotMatch(page.body, /placeholder/i);
  const expires = Date.parse(page.body.match(/^Expires: (.+)$/m)[1]);
  assert.ok(expires > Date.now() + 360 * 86400000 && expires < Date.now() + 370 * 86400000, 'about a year out');
});

test('HTTP: an unknown path is a Chinese 404 page with a link home; /api/ stays JSON', async () => {
  for (const path of ['/nonexistent', '/some/missing/page', '/favicon.ico']) {
    const page = await get(path);
    assert.equal(page.status, 404, path);
    assert.match(page.type, /^text\/html/, path);
    assert.match(page.body, /<a href="\/">/, path);
    assert.equal(page.headers.get('x-content-type-options'), 'nosniff', path);
  }
  const api = await get('/api/no-such-route');
  assert.equal(api.status, 404);
  assert.match(api.type, /^application\/json/);
  assert.deepEqual(JSON.parse(api.body), { error: 'Not found' });
});

// RFC 9309：先挑名稱相符的那一組（沒有才用 *），組內最長的規則優先，同長時 Allow 優先。
function robotsAllows(robots, agent, path) {
  const groups = robots.split('\n\n').map(block => block.split('\n').map(line => line.split(/:\s*/)));
  const named = name => groups.find(lines => lines.some(([key, value]) => key === 'User-agent' && value.toLowerCase() === name));
  const hits = (named(agent) || named('*')).filter(([key, value]) => /^(Dis)?allow$/i.test(key)
    && new RegExp('^' + value.split('*').map(part => part.replace(/[.?+^$()[\]{}|\\]/g, '\\$&')).join('.*')).test(path));
  hits.sort((a, b) => b[1].length - a[1].length || a[0].length - b[0].length);
  return hits[0]?.[0] !== 'Disallow';
}

test('robots.txt keeps meta-webindexer off single card pages only, and changes nothing for other crawlers', () => {
  const robots = renderRobotsTxt('https://example.test');
  const cards = ['/?game=pokemon&card=pokemon-pokemontcg-base1-4', '/?card=a', '/?card=a&game=pokemon', '/?game=onepiece&region=JP&lang=ja&card=a&series=s', '/index.html?card=a', '/?view=collection&card=a'];
  const pages = ['/', '/?game=pokemon', '/?game=pokemon&series=pokemon-tcgdex-ja-sv6a', '/?series=s&region=JP', '/?view=market', '/?q=card', '/?game=pokemon&sort=price-desc&page=2', '/sitemap.xml', '/sitemaps/cards-1.xml', '/look-v2.css', '/api/images/onepiece'];
  for (const path of cards) assert.equal(robotsAllows(robots, 'meta-webindexer', path), false, path);
  for (const path of pages) assert.equal(robotsAllows(robots, 'meta-webindexer', path), true, path);
  assert.equal(robotsAllows(robots, 'meta-webindexer', '/api/cards'), false, 'its own group must repeat the /api/ rule');
  for (const agent of ['facebookexternalhit', 'meta-externalagent', 'googlebot', 'bingbot']) {
    for (const path of [...cards, ...pages]) assert.equal(robotsAllows(robots, agent, path), true, `${agent} ${path}`);
    assert.equal(robotsAllows(robots, agent, '/api/cards'), false, agent);
  }
  assert.equal(robotsAllows(robots, 'semrushbot', '/'), false);
});

test('HTTP: /robots.txt allows everything but /api/ and names the sitemap index', async () => {
  const robots = await get('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.type, /^text\/plain/);
  assert.match(robots.body, /^User-agent: \*\nAllow: \/\n/);
  assert.match(robots.body, /\nDisallow: \/api\/\n/);
  assert.match(robots.body, /\nSitemap: https:\/\/seo\.example\.test\/sitemap\.xml\n$/);
});

test('HTTP: pages.xml needs no database', async () => {
  const pages = await get('/sitemaps/pages.xml');
  assert.equal(pages.status, 200);
  assert.match(pages.type, /^application\/xml/);
  assert.deepEqual([...pages.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replaceAll('&amp;', '&')), ['https://seo.example.test/', ...['pokemon', 'onepiece', 'haikyuu', 'weiss-schwarz', 'dragonball-fw'].map(game => `https://seo.example.test/?game=${game}`), 'https://seo.example.test/?view=about', 'https://seo.example.test/?view=privacy', 'https://seo.example.test/?view=market']);
});

test('HTTP: a failed sitemap build is a 503 and is not cached; concurrent requests share one build; keyset paging covers every card once', async () => {
  mock.failSitemap = true;
  const failed = await Promise.all([get('/sitemap.xml'), get('/sitemaps/cards-1.xml')]);
  assert.deepEqual(failed.map(r => r.status), [503, 503]);
  mock.failSitemap = false;
  mock.sitemapPages = 0;
  const [index, ...others] = await Promise.all([get('/sitemap.xml'), get('/sitemap.xml'), get('/sitemaps/cards-1.xml')]);
  assert.equal(index.status, 200, 'the failure was not remembered');
  assert.deepEqual(others.map(r => r.status), [200, 200]);
  assert.equal(mock.sitemapPages, 3, '2,100 rows at 1,000 per page is three database pages for all three requests together');
  assert.match(index.type, /^application\/xml/);
  assert.match(index.body, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<sitemapindex xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const locs = [...index.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.deepEqual(locs, ['pages', 'series', 'cards-1', 'cards-2', 'cards-3'].map(name => `https://seo.example.test/sitemaps/${name}.xml`));
  assert.match(index.body, /<lastmod>\d{4}-\d{2}-\d{2}<\/lastmod>/);

  const urls = [];
  for (const n of [1, 2, 3]) {
    const file = await get(`/sitemaps/cards-${n}.xml`);
    assert.equal(file.status, 200);
    const found = [...file.body.matchAll(/<url><loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?<\/url>/g)].map(m => ({ loc: m[1].replaceAll('&amp;', '&'), lastmod: m[2] }));
    assert.ok(found.length <= 1000);
    urls.push(...found);
  }
  assert.equal(urls.length, EXPECTED_CARD_URLS);
  assert.equal(new Set(urls.map(u => u.loc)).size, EXPECTED_CARD_URLS, 'no URL twice');
  assert.ok(urls.every(u => /^https:\/\/seo\.example\.test\/\?game=(pokemon|yugioh)&card=[A-Za-z0-9-]+$/.test(u.loc)), 'canonical format');
  assert.ok(urls.every(u => /^\d{4}-\d{2}-\d{2}$/.test(u.lastmod)));
  assert.equal(urls.some(u => u.loc.endsWith('card=c0003')), false, 'a card without a name is not listed');
  assert.equal(urls.some(u => u.loc.endsWith('card=c0001') || u.loc.endsWith('card=c0002')), false, 'linked cards are listed under their canonical id only');
  assert.equal(urls.find(u => u.loc.endsWith('card=group-a')).lastmod, '2026-12-11', 'older data still reports the page template revision date');
  assert.equal((await get('/sitemaps/cards-4.xml')).status, 404);
  assert.equal((await get('/sitemaps/cards-0.xml')).status, 404);

  const series = await get('/sitemaps/series.xml');
  assert.equal(series.status, 200);
  assert.deepEqual([...series.body.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1].replaceAll('&amp;', '&')), ['https://seo.example.test/?game=pokemon&series=pokemon-tcgdex-ja-sv6a&region=JP', 'https://seo.example.test/?game=yugioh&series=yugioh-x&region=US']);
  assert.match(series.body, /<lastmod>2026-12-11<\/lastmod>/);
  assert.equal(mock.sitemapPages, 3, 'the built sitemap is served from the cache');
});

test('escapeHtml leaves safe text alone', () => {
  assert.equal(escapeHtml('桃歹郎ex'), '桃歹郎ex');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml('a&b<c>"d\'e'), 'a&amp;b&lt;c&gt;&quot;d&#39;e');
});

test('One Piece Taiwan titles say 亞洲日文版 like the site labels; other games keep 台版', () => {
  const op = seriesSeo({ series: { id: 'op18', game: 'onepiece', region: 'TW', nameZh: 'OP-18' }, baseUrl: BASE, printingCount: 106 });
  assert.match(op.title, /亞洲日文版/);
  assert.doesNotMatch(op.title, /台版/);
  const pk = seriesSeo({ series: { id: 'pk', game: 'pokemon', region: 'TW', nameZh: '151' }, baseUrl: BASE, printingCount: 106 });
  assert.match(pk.title, /台版/);
});
// 不執行 JavaScript 的爬蟲：系列頁列出每張卡的連結，卡片頁列出各版本所在系列的連結
test('noscript summaries carry crawlable links: series → cards, card → series of each printing', () => {
  const cards = seriesSeoCards([
    { card_id: 'p-1', local_card_number: 'OP13-001', card: { canonical_id: 'op13-001', name_zh: '魯夫' } },
    { card_id: 'p-1b', local_card_number: 'OP13-001', card: { canonical_id: 'op13-001', name_zh: '魯夫' } },
    { card_id: 'p-2', local_card_number: 'OP13-002', card: { canonical_id: null, name_zh: null, name_en: 'Zoro' } }
  ]);
  assert.deepEqual(cards.map(c => c.id), ['op13-001', 'p-2'], 'one link per canonical card, own id when there is no canonical');
  const series = seriesSeo({ series: { id: 's-op13', game: 'onepiece', nameZh: 'OP-13', region: 'ASIA' }, baseUrl: BASE, printingCount: 2, cards });
  const html = seoNoscript(series);
  assert.ok(html.includes(`<h3>收錄卡片</h3>`));
  assert.ok(html.includes(`<a href="${BASE}/?game=onepiece&amp;card=op13-001">OP13-001 魯夫</a>`));
  assert.ok(html.includes('OP13-002 Zoro'));
  const card = cardSeo({
    baseUrl: BASE,
    card: { id: 'op13-001', game: 'onepiece', nameZh: '魯夫', nameEn: 'Luffy', aliases: ['魯夫', 'Monkey.D.Luffy'], printings: [
      { region: 'ASIA', seriesId: 's-op13', localCardNumber: 'OP13-001', rarity: 'L' },
      { region: 'ASIA', seriesId: 's-op13', localCardNumber: 'OP13-001', rarity: 'L' },
      { region: 'TW', seriesId: 'gone', localCardNumber: 'OP13-001' }
    ] },
    seriesById: new Map([['s-op13', { id: 's-op13', nameZh: 'OP-13', region: 'ASIA' }]])
  });
  assert.deepEqual(card.summary.links, [{ label: '亞洲版 OP-13 OP13-001 L', url: `${BASE}/?game=onepiece&series=s-op13&region=ASIA` }], 'duplicates and unknown series are skipped');
  assert.ok(seoNoscript(card).includes('<li>其他名稱：Luffy、Monkey.D.Luffy</li>'));
  assert.ok(!seoNoscript(seriesSeo({ series: { id: 's', game: 'pokemon', nameZh: '空' }, baseUrl: BASE })).includes('<h3>'), 'no card list, no heading');
});
