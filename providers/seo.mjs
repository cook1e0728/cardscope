// SEO 純函式：標題、描述、canonical、Open Graph／Twitter、JSON-LD、robots.txt 與 sitemap。
// 不碰網路與資料庫；server.mjs 負責查資料後把結果交給這裡。所有輸出字串都已跳脫。

export const SITE_NAME = '好卡在 CardSeek';
export const DEFAULT_BASE_URL = 'https://cardseektcg.com';
export const DEFAULT_IMAGE_PATH = '/assets/brand/web/og-default-1200x630.png';
export const DEFAULT_IMAGE_SIZE = { width: 1200, height: 630 };
export const SITEMAP_MAX_URLS = 40000;
// 卡片頁與系列頁的伺服器 HTML 最後一次大改的日期（加入版本與卡片連結）；sitemap 的 lastmod 不早於這天，頁面內容確實在這天變了。
export const PAGE_TEMPLATE_REVISED = '2026-12-11';
const revised = date => (date && date > PAGE_TEMPLATE_REVISED ? date : PAGE_TEMPLATE_REVISED);

const GAME_NAMES = { pokemon: '寶可夢', onepiece: '航海王', yugioh: '遊戲王', haikyuu: '排球少年', 'weiss-schwarz': '黑白雙翼 Weiß Schwarz', 'dragonball-fw': '七龍珠超 Fusion World', 'union-arena': 'UNION ARENA' };
const REGION_LABELS = { JP: '日版', TW: '台版', US: '美版', CN: '陸版', KR: '韓版', ASIA: '亞洲版' };
const PROXIED_IMAGE_PATHS = new Map([['asia-tc.onepiece-cardgame.com', '/images/cardlist/card/'], ['asia-en.onepiece-cardgame.com', '/images/cardlist/card/'], ['en.onepiece-cardgame.com', '/images/cardlist/card/'], ['www.unionarena-tcg.com', ['/jp/images/cardlist/card/', '/tc/images/cardlist/card/', '/en/images/cardlist/card/']]]);
const DESCRIPTION_TAIL = 'CardSeek 提供卡圖與版本對照，可用中、日、英文名稱查詢。';
const DESCRIPTION_MAX = 150;

const text = value => (value === null || value === undefined ? '' : String(value)).trim();
const pickFirst = (...values) => values.map(text).find(Boolean) || '';

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}

// JSON-LD sits inside <script>: keep "<", "&" and the JS line separators from ending or breaking it.
export function jsonLdScript(data) {
  const body = JSON.stringify(data).replace(/[<>&\u2028\u2029]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return `<script type="application/ld+json">${body}</script>`;
}

export function normalizeBaseUrl(value) {
  try {
    const url = new URL(text(value));
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch { /* fall through to the default */ }
  return DEFAULT_BASE_URL;
}

// Canonical URLs keep only the identity parameters: the same card or series is one page however it was reached.
export function canonicalUrl(baseUrl, { game, card, series, region, view } = {}) {
  const base = normalizeBaseUrl(baseUrl), params = new URLSearchParams();
  if (view) params.set('view', view);
  else if (game) params.set('game', game);
  if (card) params.set('card', card);
  else if (series) { params.set('series', series); if (region) params.set('region', region); }
  const query = params.toString();
  return `${base}/${query ? `?${query}` : ''}`;
}

export const gameName = (gameId, game) => pickFirst(game?.nameZh, GAME_NAMES[gameId], game?.nameEn, game?.nameJa, gameId);
// 航海王台灣官方站是日文印刷，站內一律叫「亞洲日文版」（index.html 的 rn()），標題要同名。
export const regionLabel = (region, gameId = '') => {
  const code = String(region || '').toUpperCase();
  return code === 'TW' && gameId === 'onepiece' ? '亞洲日文版' : REGION_LABELS[code] || '';
};
export const seriesName = series => pickFirst(series?.nameZh, series?.nameJa, series?.nameEn, series?.nameKo, series?.officialCode);

const clamp = (value, max) => { const chars = Array.from(value); return chars.length <= max ? value : `${chars.slice(0, max - 1).join('')}…`; };
const SERIES_PAGE_SIZE = 48;
const SERIES_LINK_MAX = 1000;

// 清理台版官方卡名來源標記：<火箭隊的>超夢ex → 火箭隊的超夢ex、博士的研究 [支援者] → 博士的研究。
// 僅清理含中日文字元的 <...>／[...] 標記，避免動到非標記或惡意 HTML 測試字串（後者仍由 escapeHtml 跳脫）。
function cleanCardName(value) {
  const raw = text(value)
    .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/<([^<>]*[\u3040-\u30ff\u3400-\u9fff][^<>]*)>/g, '$1')
    .trim();
  const match = raw.match(/^(.+?)\s*\[([^\[\]]*[\u3040-\u30ff\u3400-\u9fff][^\[\]]*)\]$/);
  return match ? match[1].trim() : raw;
}

// 英文／數字與中日文交界補空白（如 UNION ARENA 卡牌圖鑑、日版 UNION ARENA），中日文相接維持緊貼。
function joinZh(left, right) {
  if (!left || !right) return `${left}${right}`;
  const asciiEnd = /[A-Za-z0-9]$/.test(left), cjkStart = /^[\u3040-\u30ff\u3400-\u9fff]/.test(right);
  const cjkEnd = /[\u3040-\u30ff\u3400-\u9fff]$/.test(left), asciiStart = /^[A-Za-z0-9]/.test(right);
  return (asciiEnd && cjkStart) || (cjkEnd && asciiStart) ? `${left} ${right}` : `${left}${right}`;
}

// Chinese name first; without one, the name in the language of the reference printing, then any other.
function cardNames(card, printing) {
  const region = String(printing?.region || card?.region || '').toUpperCase();
  const original = region === 'JP' ? card?.nameJa : region === 'KR' ? card?.nameKo : region === 'US' ? card?.nameEn : null;
  const all = [cleanCardName(card?.nameZh), original, card?.nameJa, card?.nameEn, card?.nameKo].map(text).filter(Boolean);
  const primary = all[0] || '';
  return { primary, alternate: all.find(name => name !== primary) || '' };
}

function absoluteImage(baseUrl, imageUrl) {
  const raw = text(imageUrl), base = normalizeBaseUrl(baseUrl);
  if (!raw) return null;
  try {
    const url = new URL(raw, `${base}/`);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    // One Piece art is only served through the same-origin proxy (the browser does the same).
    if (PROXIED_IMAGE_PATHS.has(url.hostname) && [].concat(PROXIED_IMAGE_PATHS.get(url.hostname)).some(prefix => url.pathname.startsWith(prefix))) return `${base}/api/images/onepiece?url=${encodeURIComponent(url.href)}`;
    // 遊戲王官方圖照瀏覽器語言給圖；沒指定語言的都是日版（美版已帶 request_locale=en），同 index.html 的 displayImageUrl
    if (url.hostname === 'www.db.yugioh-card.com' && url.pathname === '/yugiohdb/get_image.action' && !url.searchParams.has('request_locale')) return `${url.href}&request_locale=ja`;
    return url.href;
  } catch { return null; }
}

const defaultImage = baseUrl => `${normalizeBaseUrl(baseUrl)}${DEFAULT_IMAGE_PATH}`;

function breadcrumbList(items) {
  return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: items.map((item, index) => ({ '@type': 'ListItem', position: index + 1, name: item.name, item: item.url })) };
}

function describe(parts, tail = DESCRIPTION_TAIL) { return clamp(`${parts}${tail}`, DESCRIPTION_MAX); }

// card: canonical card with printings (as returned by the card detail loader); series: that card's reference series.
// neutral：只介紹這張卡，不寫任何一版的卡號、系列、稀有度（遊戲王日版卡牆打開時，網址可能指向別次收錄）。
export function cardSeo({ card, series = null, game = null, baseUrl = DEFAULT_BASE_URL, rarityLabel = (gameId, value) => value, seriesById = new Map(), neutral = false } = {}) {
  if (!card?.id) return null;
  const base = normalizeBaseUrl(baseUrl), printings = Array.isArray(card.printings) ? card.printings : [], printing = neutral ? null : printings[0] || null, edition0 = neutral ? {} : card;
  const names = cardNames(card, printing);
  if (!names.primary) return null;
  const gameId = card.game || game?.id || '', gameLabel = gameName(gameId, game);
  const region = regionLabel(printing?.region || edition0.region, gameId), setCode = pickFirst(printing?.localSetCode, series?.officialCode);
  const number = pickFirst(printing?.localCardNumber, edition0.officialCardNumber);
  const rawRarity = pickFirst(printing?.rarityCode, printing?.rarity, edition0.rarity);
  let rarity = rawRarity && rawRarity.toUpperCase() !== 'NONE' ? pickFirst(rarityLabel(gameId, rawRarity), printing?.rarityLabel, rawRarity) : '';
  if (rarity.toUpperCase() === 'NONE') rarity = '';
  const seriesLabel = seriesName(series), edition = [region, setCode, number].filter(Boolean).join(' ');
  // 照人實際會搜的詞：{名稱}（{原文名}）{卡號} {稀有度}｜{系列}｜CardSeek，缺的部分整段略過。
  const title = [[`${names.primary}${names.alternate ? `（${names.alternate}）` : ''}`, number, rarity].filter(Boolean).join(' '), seriesLabel, SITE_NAME].filter(Boolean).join('｜');
  const intro = `${names.primary}${names.alternate ? `（${names.alternate}）` : ''}${joinZh('是', joinZh(gameLabel, '卡牌'))}`;
  const where = seriesLabel ? `，收錄於${region}「${seriesLabel}」${setCode ? `${setCode} ` : ''}系列` : edition ? `，${edition}` : '';
  const details = [number ? `卡號 ${number}` : '', rarity ? `稀有度 ${rarity}` : '', printings.length ? `共整理 ${printings.length} 個版本` : ''].filter(Boolean).join('，');
  const description = describe(`${intro}${where}${details ? `，${details}` : ''}。`);
  const gameId2 = gameId || undefined, canonical = canonicalUrl(base, { game: gameId2, card: card.id });
  const image = absoluteImage(base, card.imageUrl), hasArt = Boolean(image);
  const crumbs = [{ name: '首頁', url: `${base}/` }];
  if (gameId2) crumbs.push({ name: gameLabel, url: canonicalUrl(base, { game: gameId2 }) });
  if (series?.id && seriesLabel) crumbs.push({ name: seriesLabel, url: canonicalUrl(base, { game: gameId2, series: series.id, region: text(series.region) || undefined }) });
  crumbs.push({ name: names.primary, url: canonical });
  return {
    kind: 'card', title, description, canonical,
    image: image || defaultImage(base), imageAlt: hasArt ? `${names.primary} 卡圖` : `${SITE_NAME} 標誌`, imageIsCardArt: hasArt,
    jsonLd: [breadcrumbList(crumbs)],
    summary: {
      heading: names.primary,
      lines: [['遊戲', gameLabel], ['系列', [seriesLabel, setCode && seriesLabel ? `（${setCode}）` : ''].join('')], ['版本', region], ['卡號', number], ['稀有度', rarity], ['其他名稱', otherNames(card, names.primary)]].filter(([, value]) => value),
      links: printingLinks(base, gameId2, printings, seriesById, value => value && value.toUpperCase() !== 'NONE' ? pickFirst(rarityLabel(gameId, value), value) : ''),
      linksHeading: '收錄版本'
    }
  };
}

const otherNames = (card, primary) => [...new Set([card?.nameZh && cleanCardName(card.nameZh), card?.nameJa, card?.nameEn, card?.nameKo, ...(Array.isArray(card?.aliases) ? card.aliases : [])].map(text).filter(name => name && name !== primary))].slice(0, 6).join('、');

// 每個版本連到它的系列頁，爬蟲不必執行 JavaScript 也能從卡片頁走到系列頁，再走到同系列其他卡。
function printingLinks(base, game, printings, seriesById, rarityLabel) {
  const seen = new Set(), links = [];
  for (const printing of printings) {
    const series = seriesById.get(printing?.seriesId);
    if (!series?.id || links.length >= 40) continue;
    const label = [regionLabel(printing.region || series.region, game), seriesName(series), text(printing.localCardNumber), rarityLabel(pickFirst(printing.rarityCode, printing.rarity))].filter(Boolean).join(' ');
    if (seen.has(label)) continue;
    seen.add(label);
    links.push({ label, url: canonicalUrl(base, { game, series: series.id, region: text(series.region) || undefined }) });
  }
  return links;
}

// 首頁與遊戲頁（?game=X）：標題、描述、canonical、預設分享圖與 JSON-LD（首頁 WebSite＋SearchAction、遊戲頁 BreadcrumbList）。
const HOME_DESCRIPTION = 'CardSeek 收錄寶可夢、遊戲王、航海王等 TCG 卡牌，可用中、日、英文名稱搜尋，並依系列與稀有度瀏覽。';
export function homeSeo({ gameId = '', baseUrl = DEFAULT_BASE_URL } = {}) {
  const base = normalizeBaseUrl(baseUrl), label = gameId ? gameName(gameId) : '';
  const canonical = canonicalUrl(base, { game: gameId || undefined });
  const jsonLd = label
    ? [breadcrumbList([{ name: '首頁', url: `${base}/` }, { name: label, url: canonical }])]
    : [{
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: SITE_NAME,
        url: `${base}/`,
        potentialAction: {
          '@type': 'SearchAction',
          target: `${base}/?q={search_term_string}`,
          'query-input': 'required name=search_term_string'
        }
      }];
  return {
    kind: 'home', title: label ? `${joinZh(label, '卡牌圖鑑')}｜${SITE_NAME}` : `${SITE_NAME}｜TCG 卡牌圖鑑`, description: label ? describe(`${joinZh(label, '卡牌圖鑑')}，依系列、稀有度與版本瀏覽。`) : HOME_DESCRIPTION,
    canonical, image: defaultImage(base), imageAlt: `${SITE_NAME} 標誌`, imageIsCardArt: false, jsonLd, summary: null
  };
}

// ?view=about／privacy／market：站內頁各有自己的標題與 canonical，也都列進 sitemap。行情頁只有參考價與官方公告，沒有登入或個人資料。
export const VIEW_PAGES = {
  about: { title: `資料收錄狀態｜${SITE_NAME}`, description: 'CardSeek 各遊戲的收錄張數、欄位完整度與資料更新時間，公開說明卡牌資料的來源與缺口。' },
  privacy: { title: `隱私說明、使用條款與權利通知｜${SITE_NAME}`, description: 'CardSeek 不需登入、不放 cookie 與廣告追蹤碼，僅用無 cookie 的 Cloudflare Web Analytics；收藏預設只存在你的瀏覽器，這裡說明隱私、使用條款、資料來源與權利通知。' },
  market: { title: `卡牌參考價漲跌與時事｜${SITE_NAME}`, description: '寶可夢卡近期的歐洲平台參考價漲跌榜，以及各遊戲近期的發售日與官方消息；參考價不是成交價。' }
};
// ?view=collection（我的收藏）與 ?view=list（唯讀分享清單，ADR 0064）屬個人／動態清單，伺服器沒有固定內容可收錄：有標題與 canonical，但標 noindex，也不進 sitemap。
export const LOCAL_VIEW_PAGES = {
  collection: { title: `我的收藏｜${SITE_NAME}`, description: 'CardSeek 的收藏預設只存在這台裝置，不用登入；要跨裝置可自己開啟雲端同步。', noindex: true },
  list: { title: `分享清單｜${SITE_NAME}`, description: 'CardSeek 玩家分享的唯讀卡片清單；無須登入即可查看卡圖與參考價小計。', noindex: true }
};
export function viewSeo({ view = '', baseUrl = DEFAULT_BASE_URL } = {}) {
  const page = Object.hasOwn(VIEW_PAGES, view) ? VIEW_PAGES[view] : Object.hasOwn(LOCAL_VIEW_PAGES, view) ? LOCAL_VIEW_PAGES[view] : null;
  if (!page) return null;
  const base = normalizeBaseUrl(baseUrl), canonical = canonicalUrl(base, { view });
  const pageLabel = page.title.split('｜')[0];
  return {
    kind: 'home', ...page, canonical, image: defaultImage(base), imageAlt: `${SITE_NAME} 標誌`, imageIsCardArt: false,
    jsonLd: [breadcrumbList([{ name: '首頁', url: `${base}/` }, { name: pageLabel, url: canonical }])],
    summary: null
  };
}

// cards: [{ id, number, name }]，系列卡表的卡片頁連結，給不執行 JavaScript 的爬蟲走到每張卡。
export function seriesSeo({ series, game = null, baseUrl = DEFAULT_BASE_URL, printingCount = null, cards = [] } = {}) {
  if (!series?.id) return null;
  const base = normalizeBaseUrl(baseUrl), label = seriesName(series);
  if (!label) return null;
  const gameId = series.game || game?.id || '', gameLabel = gameName(gameId, game), region = regionLabel(series.region, gameId), code = text(series.officialCode);
  const release = text(series.releaseDate).slice(0, 10), count = Number(printingCount);
  const hasCount = Number.isFinite(count) && count > 0;
  const title = [`${label} 卡表`, `${joinZh(region, gameLabel)}${hasCount ? `・共 ${count} 張` : ''}`, SITE_NAME].filter(Boolean).join('｜');
  const facts = [release ? `發售日 ${release}` : '', hasCount ? `共收錄 ${count} 張卡` : ''].filter(Boolean).join('，');
  const description = describe(`${label}${code && code !== label ? `（${code}）` : ''}${joinZh('是', joinZh(gameLabel, region))}的卡牌系列${facts ? `，${facts}` : ''}。`);
  const canonical = canonicalUrl(base, { game: gameId || undefined, series: series.id, region: text(series.region) || undefined });
  const crumbs = [{ name: '首頁', url: `${base}/` }];
  if (gameId) crumbs.push({ name: gameLabel, url: canonicalUrl(base, { game: gameId }) });
  crumbs.push({ name: label, url: canonical });
  const maxPages = hasCount ? Math.min(20, Math.max(1, Math.ceil(count / SERIES_PAGE_SIZE))) : 20;
  return {
    kind: 'series', title, description, canonical, maxPages, image: defaultImage(base), imageAlt: `${SITE_NAME} 標誌`, imageIsCardArt: false,
    jsonLd: [breadcrumbList(crumbs)],
    summary: {
      heading: label,
      lines: [['遊戲', gameLabel], ['版本', region], ['系列代碼', code && code !== label ? code : ''], ['發售日', release], ['收錄卡數', hasCount ? String(count) : '']].filter(([, value]) => value),
      links: cards.filter(card => card?.id && text(card.name)).slice(0, SERIES_LINK_MAX).map(card => ({ label: [text(card.number), text(card.name)].filter(Boolean).join(' '), url: canonicalUrl(base, { game: gameId || undefined, card: card.id }) })),
      linksHeading: '收錄卡片'
    }
  };
}

// tcg_printings 列（card_id、local_card_number、card: tcg_cards 的 canonical_id 與卡名）→ 系列頁卡片連結；一張卡（canonical id）只列一次，用第一個版本的卡號與卡名。
export function seriesSeoCards(rows) {
  const seen = new Set(), cards = [];
  for (const row of rows || []) {
    const id = text(row?.card?.canonical_id) || text(row?.card_id);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    cards.push({ id, number: row.local_card_number, name: pickFirst(row.card?.name_zh, row.card?.name_ja, row.card?.name_en, row.card?.name_ko) });
  }
  return cards;
}
export const SERIES_SEO_SELECT = 'card_id,local_card_number,card:tcg_cards(canonical_id,name_zh,name_ja,name_en,name_ko)';

// 系列頁的「載入更多」連到 ?pages=N（前 N×48 張）；每一頁用自己的 canonical 與標題，並依系列總數限制最大頁數（上限 20）。
export function withSeriesPages(seo, pages) {
  const cap = Number.isInteger(seo?.maxPages) && seo.maxPages >= 1 ? Math.min(20, seo.maxPages) : 20;
  const n = Math.min(cap, Math.floor(Number(pages)));
  if (seo?.kind !== 'series' || !(n > 1)) return seo;
  return { ...seo, canonical: `${seo.canonical}&pages=${n}`, title: seo.title.replace(/｜([^｜]+)$/, (_, site) => `｜第 ${n} 頁｜${site}`) };
}

const metaTag = (attr, key, content) => `<meta ${attr}="${key}" content="${escapeHtml(content)}">`;

export function seoHeadTags(seo) {
  const tags = [
    metaTag('name', 'description', seo.description),
    `<link rel="canonical" href="${escapeHtml(seo.canonical)}">`,
    metaTag('property', 'og:title', seo.title), metaTag('property', 'og:description', seo.description), metaTag('property', 'og:url', seo.canonical),
    metaTag('property', 'og:image', seo.image), metaTag('property', 'og:image:alt', seo.imageAlt)
  ];
  if (!seo.imageIsCardArt) tags.push(metaTag('property', 'og:image:width', DEFAULT_IMAGE_SIZE.width), metaTag('property', 'og:image:height', DEFAULT_IMAGE_SIZE.height));
  // Card art is portrait, so the small "summary" card avoids a bad crop; the default image is landscape 1200x630 and fits the large card.
  tags.push(metaTag('name', 'twitter:card', seo.imageIsCardArt ? 'summary' : 'summary_large_image'), metaTag('name', 'twitter:title', seo.title), metaTag('name', 'twitter:description', seo.description), metaTag('name', 'twitter:image', seo.image), metaTag('name', 'twitter:image:alt', seo.imageAlt));
  for (const data of seo.jsonLd || []) tags.push(jsonLdScript(data));
  return tags.join('');
}

// The same facts a visitor sees in the detail view, for visitors and crawlers that run without JavaScript. Never hidden by CSS.
export function seoNoscript(seo) {
  if (!seo.summary) return '';
  const items = seo.summary.lines.map(([label, value]) => `<li>${escapeHtml(label)}：${escapeHtml(value)}</li>`).join('');
  const links = seo.summary.links?.length ? `<h3>${escapeHtml(seo.summary.linksHeading)}</h3><ul>${seo.summary.links.map(link => `<li><a href="${escapeHtml(link.url)}">${escapeHtml(link.label)}</a></li>`).join('')}</ul>` : '';
  return `<noscript><section aria-label="${escapeHtml(seo.kind === 'card' ? '卡片摘要' : '系列摘要')}"><h2>${escapeHtml(seo.summary.heading)}</h2><ul>${items}</ul>${links}</section></noscript>`;
}

// The page's single hero <h1> (inside .hero-intro) carries the card or series name; the other headings are not touched.
// 原標題存進 data-home：前端載入後換回原標題給人看，卡名只留在伺服器送出的 HTML 給搜尋引擎。
const HERO_H1 = /(<div\b[^>]*\bclass\s*=\s*["'][^"']*\bhero-intro\b[^"']*["'][^>]*>\s*<h1)(\b[^>]*>)([\s\S]*?)(<\/h1>)/i;
const SEO_HEAD_META =/<meta\b[^>]*\b(?:name|property)\s*=\s*["'](?:description|og:title|og:description|og:url|og:image[^"']*|twitter:[^"']*)["'][^>]*>/gi;
const CANONICAL_LINK = /<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/gi;

// Function replacers throughout: card names may contain "$&" and the like, which a string replacement would interpret.
export function applySeoToHtml(html, seo) {
  let out = String(html);
  out = out.replace(SEO_HEAD_META, () => '').replace(CANONICAL_LINK, () => '');
  const title = `<title>${escapeHtml(seo.title)}</title>`;
  out = /<title\b[^>]*>[\s\S]*?<\/title>/i.test(out) ? out.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, () => title) : out.replace(/<\/head>/i, () => `${title}</head>`);
  out = out.replace(/<\/head>/i, () => `${seoHeadTags(seo)}</head>`);
  out = out.replace(/<body\b[^>]*>/i, match => `${match}${seoNoscript(seo)}`);
  if (seo.noindex) out = applyNoindexToHtml(out);
  if (seo.summary?.heading) out = out.replace(HERO_H1, (_, open, attrs, home, close) => `${open} data-home="${escapeHtml(home.trim())}"${attrs}${escapeHtml(seo.summary.heading)}${close}`);
  return out;
}

// A card or series that does not exist: the page still loads (the front end shows its own "not found"), but stays out of search results.
export function applyNoindexToHtml(html, content = 'noindex') {
  return String(html).replace(/<\/head>/i, () => `<meta name="robots" content="${escapeHtml(content)}"></head>`);
}

export function renderRobotsTxt(baseUrl) {
  const base = normalizeBaseUrl(baseUrl);
  // 只賣反向連結資料的爬蟲：對搜尋排名與訪客都沒有幫助，2026-12-23 取樣約佔爬蟲請求的兩成。
  // meta-webindexer（Meta 的 AI 搜尋）只擋單張卡片頁，首頁與系列頁照常；連結預覽是另一支 facebookexternalhit。有自己的一組就不看 *，所以 /api/ 要重寫。
  return ['User-agent: *', 'Allow: /', 'Allow: /api/images/', 'Disallow: /api/', '', 'User-agent: meta-webindexer', 'Allow: /api/images/', 'Disallow: /api/', 'Disallow: /*?card=', 'Disallow: /*&card=', '', 'User-agent: SemrushBot', 'User-agent: SERankingBacklinksBot', 'Disallow: /', '', `Sitemap: ${base}/sitemap.xml`, ''].join('\n');
}

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n';
export const escapeXml = escapeHtml;
export const dateOnly = value => { const ms = Date.parse(value); return Number.isFinite(ms) ? new Date(ms).toISOString().slice(0, 10) : ''; };
const xmlEntry = (tag, { loc, lastmod }) => `<${tag}><loc>${escapeXml(loc)}</loc>${lastmod ? `<lastmod>${escapeXml(lastmod)}</lastmod>` : ''}</${tag}>`;

export function renderUrlSet(entries) {
  return `${XML_HEADER}<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map(entry => xmlEntry('url', entry)).join('\n')}</urlset>\n`;
}
export function renderSitemapIndex(entries) {
  return `${XML_HEADER}<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries.map(entry => xmlEntry('sitemap', entry)).join('\n')}</sitemapindex>\n`;
}
export function chunkEntries(entries, size = SITEMAP_MAX_URLS) {
  const limit = Math.max(1, Math.min(SITEMAP_MAX_URLS, Math.floor(size) || SITEMAP_MAX_URLS)), chunks = [];
  for (let index = 0; index < entries.length; index += limit) chunks.push(entries.slice(index, index + limit));
  return chunks;
}

export function pageSitemapEntries(baseUrl, gameIds) {
  const base = normalizeBaseUrl(baseUrl);
  return [{ loc: `${base}/` }, ...gameIds.map(game => ({ loc: canonicalUrl(base, { game }) })), ...Object.keys(VIEW_PAGES).map(view => ({ loc: canonicalUrl(base, { view }) }))];
}

// Rows are physical cards (id, canonical_id, game_id, updated_at, names). Linked cards share one canonical page, so one URL per
// canonical id with its newest updated_at; a card without any name is left out. Pass a Map to keep merging across pages.
export function mergeCardSitemapRows(rows, groups = new Map()) {
  for (const row of rows) {
    if (!row?.id || ![row.name_zh, row.name_ja, row.name_en, row.name_ko].some(name => text(name))) continue;
    const id = text(row.canonical_id) || row.id, updated = dateOnly(row.updated_at), known = groups.get(id);
    if (!known) groups.set(id, { id, game: text(row.game_id), lastmod: updated });
    else if (updated > known.lastmod) known.lastmod = updated;
  }
  return groups;
}
export function cardSitemapEntries(baseUrl, groups) {
  return [...groups.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(group => ({ loc: canonicalUrl(baseUrl, { game: group.game || undefined, card: group.id }), lastmod: revised(group.lastmod) }));
}
export function seriesSitemapEntries(baseUrl, rows) {
  return rows.filter(row => row?.id && row.game_id && [row.name_zh, row.name_ja, row.name_en, row.name_ko, row.official_code].some(name => text(name)))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map(row => ({ loc: canonicalUrl(baseUrl, { game: row.game_id, series: row.id, region: text(row.region) || undefined }), lastmod: revised(dateOnly(row.updated_at)) }));
}
