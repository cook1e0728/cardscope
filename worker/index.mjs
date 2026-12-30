// 第 2 步收尾 Cloudflare Worker：全數公開讀取 API、認證／收藏雲端同步寫入 API、KV 預產快照／Sitemap 與需 DB 的 SEO 頁皆由 Worker 直接處理，僅 /api/admin/* 保留代理（且攔截 Render 502/503/504 HTML 錯誤頁）。
import { createRateLimiter } from '../providers/backend-reliability.mjs';
import {
  API_CSP,
  NOT_FOUND_HTML,
  REVALIDATE_EXTENSIONS,
  buildPageCsp,
  computeInlineScriptSources,
  isPublicStaticPath,
  mergeVaryHeader,
  renderSecurityTxt,
  securityHeadersForPath,
  seoRequestTarget
} from '../providers/http-security.mjs';
import { KV_KEYS } from '../providers/kv-snapshots.mjs';
import { SECOND_DB_GAMES } from '../providers/supabase-client.mjs';
import { googleCallbackLocation } from '../providers/auth-sync.mjs';
import { createReadApi, priceHistoryNote } from '../providers/read-api.mjs';
import { isBot, isCrawler } from '../providers/page-stats.mjs';
import { shopQuery } from '../providers/shop-listings.mjs';
import { isVersionedPath, readSharedAsset } from '../providers/versioned-assets.mjs';
import { applyNoindexToHtml, applySeoToHtml, homeSeo, normalizeBaseUrl, renderRobotsTxt, viewSeo, withSeriesPages } from '../providers/seo.mjs';

export { KV_KEYS };

export const DEFAULT_ORIGIN_URL = 'https://cardscope.onrender.com';
export const WORKER_GAME_IDS = Object.freeze([
  'pokemon',
  'onepiece',
  'yugioh',
  'haikyuu',
  'weiss-schwarz',
  'dragonball-fw',
  'union-arena'
]);

export const DEFAULT_MIGRATED_APIS = Object.freeze([
  'catalog-health',
  'providers',
  'catalog-sources',
  'catalog-sync-status',
  'catalog-image-status',
  'trends',
  'buyback-prices',
  'images-onepiece',
  'catalog',
  'products',
  'cards',
  'search',
  'card-detail',
  'card-market',
  'card-related',
  'card-price-history',
  'exchange-rates',
  'hot-cards',
  'market-events',
  'price-movers',
  'prices-reference',
  'reports-meta',
  'reports',
  'auth-config',
  'auth-exchange',
  'auth-refresh',
  'auth-logout',
  'sync-pull',
  'sync-push',
  'sync-delete',
  'price-reports',
  'price-reports-save',
  'price-reports-delete',
  'pack-prizes',
  'series-hits',
  'catalog-coverage',
  'graded-prices',
  'ebay-listings',
  'shop-listings',
  'snkrdunk-prices',
  'sitemaps',
  'seo-db'
]);

const DEFAULT_MIGRATED_SET = new Set(DEFAULT_MIGRATED_APIS);

const MIGRATED_API_ALIASES = new Map([
  ['/api/catalog/health', 'catalog-health'],
  ['/api/providers', 'providers'],
  ['/api/catalog/sources', 'catalog-sources'],
  ['/api/catalog/sync-status', 'catalog-sync-status'],
  ['/api/catalog/image-status', 'catalog-image-status'],
  ['image-status', 'catalog-image-status'],
  ['/api/trends', 'trends'],
  ['/api/buyback-prices', 'buyback-prices'],
  ['/api/images/onepiece', 'images-onepiece'],
  ['/api/catalog', 'catalog'],
  ['/api/products', 'products'],
  ['/api/cards', 'cards'],
  ['/api/search', 'search'],
  ['/api/cards/:id', 'card-detail'],
  ['/api/cards/:id/market', 'card-market'],
  ['/api/cards/:id/related', 'card-related'],
  ['/api/cards/:id/price-history', 'card-price-history'],
  ['price-history', 'card-price-history'],
  ['/api/exchange-rates', 'exchange-rates'],
  ['/api/hot-cards', 'hot-cards'],
  ['/api/market-events', 'market-events'],
  ['/api/price-movers', 'price-movers'],
  ['/api/prices/reference', 'prices-reference'],
  ['/api/reports/meta', 'reports-meta'],
  ['/api/reports', 'reports'],
  ['/api/auth/config', 'auth-config'],
  ['/api/auth/exchange', 'auth-exchange'],
  ['/api/auth/refresh', 'auth-refresh'],
  ['/api/auth/logout', 'auth-logout'],
  ['/api/sync/pull', 'sync-pull'],
  ['/api/sync/push', 'sync-push'],
  ['/api/sync/delete', 'sync-delete'],
  ['/api/price-reports', 'price-reports'],
  ['/api/price-reports/delete', 'price-reports-delete'],
  ['/api/pack-prizes', 'pack-prizes'],
  ['/api/series-hits', 'series-hits'],
  ['/api/catalog/coverage', 'catalog-coverage'],
  ['coverage', 'catalog-coverage'],
  ['/api/graded-prices', 'graded-prices'],
  ['/api/ebay-listings', 'ebay-listings'],
  ['/api/shop-listings', 'shop-listings'],
  ['/api/snkrdunk-prices', 'snkrdunk-prices'],
  ['/sitemap.xml', 'sitemaps'],
  ['/sitemaps/*', 'sitemaps'],
  ['sitemap', 'sitemaps'],
  ['/?card', 'seo-db'],
  ['/?series', 'seo-db'],
  ['seo', 'seo-db']
]);

const MIGRATED_API_GROUPS = new Map([
  ['auth', ['auth-config', 'auth-exchange', 'auth-refresh', 'auth-logout']],
  ['/api/auth', ['auth-config', 'auth-exchange', 'auth-refresh', 'auth-logout']],
  ['/api/auth/*', ['auth-config', 'auth-exchange', 'auth-refresh', 'auth-logout']],
  ['sync', ['sync-pull', 'sync-push', 'sync-delete']],
  ['/api/sync', ['sync-pull', 'sync-push', 'sync-delete']],
  ['/api/sync/*', ['sync-pull', 'sync-push', 'sync-delete']]
]);

const AUTH_POST_APIS = new Set(['auth-exchange', 'auth-refresh', 'auth-logout']);
const SYNC_POST_APIS = new Set(['sync-pull', 'sync-push', 'sync-delete']);
const REPORT_POST_APIS = new Set(['price-reports-save', 'price-reports-delete']);

function normalizeApiTokens(token) {
  const key = String(token || '').trim().toLowerCase();
  if (!key) return [];
  const group = MIGRATED_API_GROUPS.get(key);
  if (group) return group;
  if (DEFAULT_MIGRATED_SET.has(key)) return [key];
  return [MIGRATED_API_ALIASES.get(key) || key];
}

/**
 * 解析 MIGRATED_API 環境變數：
 * - 未設定／all／default：啟用全部 DEFAULT_MIGRATED_APIS
 * - none / off / false / 0：全部切回代理 Render
 * - "-cards,-search,-sync-push,-auth-exchange"（或群組 "-auth,-sync"）：在預設清單中關閉指定端點以便單支回滾
 * - "all,-cards,-search" / "default,-catalog"：全部啟用後再扣除指定端點
 * - "cards,search"（或搭配 "-search"）：先加入正向白名單再扣除負向項目
 */
export function resolveMigratedApis(env) {
  const raw = env?.MIGRATED_API;
  if (raw === undefined || raw === null) return new Set(DEFAULT_MIGRATED_APIS);
  const text = String(raw).trim();
  if (!text || text.toLowerCase() === 'all' || text.toLowerCase() === 'default') return new Set(DEFAULT_MIGRATED_APIS);
  if (['none', 'off', 'false', '0'].includes(text.toLowerCase())) return new Set();

  const tokens = text.split(',').map(part => part.trim()).filter(Boolean);
  if (!tokens.length) return new Set(DEFAULT_MIGRATED_APIS);

  const allNegative = tokens.every(token => token.startsWith('-'));
  let hasAll = false;
  const positives = [];
  const negatives = [];
  for (const token of tokens) {
    if (token.startsWith('-')) {
      for (const key of normalizeApiTokens(token.slice(1))) {
        if (key) negatives.push(key);
      }
      continue;
    }
    const lower = token.toLowerCase();
    if (lower === 'all' || lower === 'default') {
      hasAll = true;
      continue;
    }
    for (const key of normalizeApiTokens(token)) {
      if (DEFAULT_MIGRATED_SET.has(key)) positives.push(key);
    }
  }

  const enabled = (allNegative || hasAll)
    ? new Set(DEFAULT_MIGRATED_APIS)
    : new Set(positives);
  for (const key of negatives) enabled.delete(key);
  return enabled;
}

const EXACT_GET_API_MAP = new Map([
  ['/api/providers', 'providers'],
  ['/api/catalog/sources', 'catalog-sources'],
  ['/api/catalog/sync-status', 'catalog-sync-status'],
  ['/api/catalog/image-status', 'catalog-image-status'],
  ['/api/trends', 'trends'],
  ['/api/buyback-prices', 'buyback-prices'],
  ['/api/images/onepiece', 'images-onepiece'],
  ['/api/catalog', 'catalog'],
  ['/api/products', 'products'],
  ['/api/cards', 'cards'],
  ['/api/search', 'search'],
  ['/api/exchange-rates', 'exchange-rates'],
  ['/api/hot-cards', 'hot-cards'],
  ['/api/market-events', 'market-events'],
  ['/api/price-movers', 'price-movers'],
  ['/api/reports/meta', 'reports-meta'],
  ['/api/reports', 'reports'],
  ['/api/auth/config', 'auth-config'],
  ['/api/price-reports', 'price-reports'],
  ['/api/pack-prizes', 'pack-prizes'],
  ['/api/series-hits', 'series-hits'],
  ['/api/catalog/coverage', 'catalog-coverage'],
  ['/api/graded-prices', 'graded-prices'],
  ['/api/ebay-listings', 'ebay-listings'],
  ['/api/shop-listings', 'shop-listings'],
  ['/api/snkrdunk-prices', 'snkrdunk-prices']
]);

const EXACT_POST_API_MAP = new Map([
  ['/api/prices/reference', 'prices-reference'],
  ['/api/auth/exchange', 'auth-exchange'],
  ['/api/auth/refresh', 'auth-refresh'],
  ['/api/auth/logout', 'auth-logout'],
  ['/api/sync/pull', 'sync-pull'],
  ['/api/sync/push', 'sync-push'],
  ['/api/sync/delete', 'sync-delete'],
  ['/api/price-reports', 'price-reports-save'],
  ['/api/price-reports/delete', 'price-reports-delete']
]);

/** 判斷請求是否對應已搬遷的端點 key；未搬遷（如 /api/admin/*）回 null。 */
export function matchMigratedApi(url, method = 'GET') {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return null;
  if (pathname === '/api/catalog/health' && (method === 'GET' || method === 'HEAD')) return 'catalog-health';
  if (method === 'POST') return EXACT_POST_API_MAP.get(pathname) || null;
  if (method !== 'GET') return null;

  const exact = EXACT_GET_API_MAP.get(pathname);
  if (exact) return exact;

  if (pathname.startsWith('/api/cards/')) {
    let tail = '';
    try {
      tail = decodeURIComponent(pathname.slice(11));
    } catch {
      return 'card-detail';
    }
    if (tail.endsWith('/price-history')) return 'card-price-history';
    if (tail.endsWith('/market')) return 'card-market';
    if (tail.endsWith('/related')) return 'card-related';
    return 'card-detail';
  }
  return null;
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host'
]);

export function resolveOriginUrl(env) {
  const raw = String(env?.ORIGIN_URL || '').trim();
  if (raw) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.origin;
    } catch { /* 退回預設原點 */ }
  }
  return DEFAULT_ORIGIN_URL;
}

/**
 * /api/* 裡 Worker 不認得的請求（不含仍代理給 Render 的 /api/admin/*）：路徑存在但方法不對回 405，路徑不存在回 404。
 * 以前一律轉給 Render，源站停用時回 502，而且不經 Worker 限流（體檢 SEC-01）。回 null＝照原本流程。
 */
export function apiMisroute(url, method = 'GET') {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/') || pathname.startsWith('/api/admin/')) return null;
  if (matchMigratedApi(url, method)) return null;
  const allow = [];
  if (EXACT_GET_API_MAP.has(pathname) || pathname.startsWith('/api/cards/') || pathname === '/api/auth/google/callback') allow.push('GET');
  if (pathname === '/api/health' || pathname === '/api/catalog/health') allow.push('GET', 'HEAD');
  if (EXACT_POST_API_MAP.has(pathname)) allow.push('POST');
  return allow.length ? { status: 405, allow: allow.join(', ') } : { status: 404 };
}

export function isSitemapPath(pathname) {
  return pathname === '/sitemap.xml' || /^\/sitemaps\/(?:pages|series|cards-\d+)\.xml$/.test(pathname);
}

export function shouldProxyToOrigin(url, method, env) {
  const migrated = resolveMigratedApis(env);
  if (url.pathname.startsWith('/api/')) {
    const apiKey = matchMigratedApi(url, method);
    if (apiKey && migrated.has(apiKey)) return null;
    return 'api';
  }
  if ((method === 'GET' || method === 'HEAD') && isSitemapPath(url.pathname)) {
    return migrated.has('sitemaps') ? null : 'sitemap';
  }
  if ((method === 'GET' || method === 'HEAD') && url.pathname === '/' && Boolean(seoRequestTarget(url))) {
    return migrated.has('seo-db') ? null : 'seo-db';
  }
  return null;
}

const TEXT_ENCODER = new TextEncoder();

async function sha1Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-1', TEXT_ENCODER.encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Bytes(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(text));
  return new Uint8Array(digest);
}

async function safeTokenEqual(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || !actual || !expected) return false;
  const [a, b] = await Promise.all([sha256Bytes(actual), sha256Bytes(expected)]);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

async function adminAuthorized(request, env) {
  const expected = env?.SCRAPE_SECRET;
  if (typeof expected !== 'string' || !expected) return false;
  const xScrapeToken = request.headers.get('x-scrape-token');
  const authorization = String(request.headers.get('authorization') || '');
  const bearerMatch = authorization.match(/^Bearer\s+(.+)$/i);
  const bearer = bearerMatch ? bearerMatch[1] : null;
  const token = xScrapeToken || bearer;
  return safeTokenEqual(token, expected);
}

function etagMatches(request, etag) {
  const header = request.headers.get('if-none-match');
  if (!header) return false;
  return header.split(',').some(value => value.trim().replace(/^W\//i, '') === etag);
}

function pathExtension(pathname) {
  const base = pathname.split('/').at(-1) || '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot).toLowerCase() : '';
}

function gameIdsForEnv(env) {
  // 與 supabase-client 的 secondDbConfigured 一致：沒設第二庫金鑰或明確關閉，就不收第二庫的遊戲。
  const list = env?.SECOND_DB_ENABLED === 'false' || !env?.SUPABASE2_URL || !env?.SUPABASE2_SERVICE_KEY
    ? WORKER_GAME_IDS.filter(id => !SECOND_DB_GAMES.has(id))
    : WORKER_GAME_IDS;
  return new Set(list);
}

function readApiSignature(env) {
  return [
    env?.SUPABASE_URL || '',
    env?.SUPABASE_SERVICE_KEY || '',
    env?.SUPABASE2_URL || '',
    env?.SUPABASE2_SERVICE_KEY || '',
    env?.SUPABASE2_ANON_KEY || '',
    env?.SUPABASE2_TIMEOUT_MS || '',
    env?.SECOND_DB_ENABLED || '',
    env?.YUGIOH_JP_WALL || '',
    env?.AUTH_CACHE_MS || '',
    env?.AUTH_CACHE_MAX || '',
    env?.SCRAPE_SECRET || '',
    env?.JPY_TO_TWD || '',
    env?.USD_TO_TWD || '',
    env?.CATALOG_CACHE_TTL_MS || '',
    env?.PRODUCT_CACHE_TTL_MS || '',
    env?.CATALOG_SNAPSHOT_CACHE_MS || '',
    env?.CATALOG_SNAPSHOT_MAX_STALE_MS || '',
    env?.POKEMONPRICETRACKER_API_KEY || '',
    env?.EBAY_CLIENT_ID || '',
    env?.EBAY_CLIENT_SECRET || '',
    env?.YAHOO_SHOPPING_APPID || '',
    env?.YAHOO_VC_AFFILIATE_ID || '',
    env?.RAKUTEN_APPLICATION_ID || '',
    env?.RAKUTEN_AFFILIATE_ID || '',
    env?.SHOP_DAILY_LIMIT || '',
    env?.PRICE_ARCHIVE_SHARD_BUDGET || '',
    env?.PUBLIC_BASE_URL || ''
  ].join('\u001f');
}

export function createWorkerHandler({ fetchFn = globalThis.fetch, now = Date.now, edgeCache = undefined } = {}) {
  let cachedIndex = null;
  const readApiInstances = new Map();
  const rateLimiters = new Map();

  function getRateLimiters(env) {
    const apiLimit = Math.max(1, Math.floor(Number(env?.API_RATE_LIMIT_PER_MINUTE) || 240));
    const imageLimit = Math.max(1, Math.floor(Number(env?.IMAGE_RATE_LIMIT_PER_MINUTE) || 1200));
    const authLimit = Math.max(1, Math.floor(Number(env?.AUTH_RATE_LIMIT_PER_MINUTE) || 10));
    const syncLimit = Math.max(1, Math.floor(Number(env?.SYNC_RATE_LIMIT_PER_MINUTE) || 6));
    const reportLimit = Math.max(1, Math.floor(Number(env?.REPORT_RATE_LIMIT_PER_MINUTE) || 10));
    const gradedLimit = Math.max(1, Math.floor(Number(env?.GRADED_RATE_LIMIT_PER_MINUTE) || 15));
    const ebayLimit = Math.max(1, Math.floor(Number(env?.EBAY_RATE_LIMIT_PER_MINUTE) || 15));
    const shopLimit = Math.max(1, Math.floor(Number(env?.SHOP_RATE_LIMIT_PER_MINUTE) || 15));
    const seoLimit = Math.max(1, Math.floor(Number(env?.SEO_RATE_LIMIT_PER_MINUTE) || 60));
    const assetLimit = Math.max(1, Math.floor(Number(env?.ASSET_RATE_LIMIT_PER_MINUTE) || 1200));
    const key = `${apiLimit}|${imageLimit}|${authLimit}|${syncLimit}|${reportLimit}|${gradedLimit}|${ebayLimit}|${shopLimit}|${seoLimit}|${assetLimit}`;
    let group = rateLimiters.get(key);
    if (!group) {
      group = {
        apiLimiter: createRateLimiter({ limit: apiLimit, windowMs: 60000, maxKeys: 2000, now }),
        imageLimiter: createRateLimiter({ limit: imageLimit, windowMs: 60000, maxKeys: 2000, now }),
        authLimiter: createRateLimiter({ limit: authLimit, windowMs: 60000, maxKeys: 2000, now }),
        syncLimiter: createRateLimiter({ limit: syncLimit, windowMs: 60000, maxKeys: 2000, now }),
        reportLimiter: createRateLimiter({ limit: reportLimit, windowMs: 60000, maxKeys: 2000, now }),
        gradedLimiter: createRateLimiter({ limit: gradedLimit, windowMs: 60000, maxKeys: 2000, now }),
        ebayLimiter: createRateLimiter({ limit: ebayLimit, windowMs: 60000, maxKeys: 2000, now }),
        shopLimiter: createRateLimiter({ limit: shopLimit, windowMs: 60000, maxKeys: 2000, now }),
        seoLimiter: createRateLimiter({ limit: seoLimit, windowMs: 60000, maxKeys: 2000, now }),
        assetLimiter: createRateLimiter({ limit: assetLimit, windowMs: 60000, maxKeys: 2000, now })
      };
      rateLimiters.set(key, group);
      while (rateLimiters.size > 4) rateLimiters.delete(rateLimiters.keys().next().value);
    }
    return group;
  }

  function getReadApi(env) {
    const key = readApiSignature(env);
    let instance = readApiInstances.get(key);
    if (!instance) {
      instance = createReadApi({ env, fetchFn, now, edgeCache });
      readApiInstances.set(key, instance);
      while (readApiInstances.size > 8) readApiInstances.delete(readApiInstances.keys().next().value);
    }
    return instance;
  }

  async function loadIndexAndCsp(env, origin) {
    if (cachedIndex) return cachedIndex;
    if (!env?.ASSETS?.fetch) return { indexHtml: null, pageCsp: buildPageCsp([]) };
    try {
      const res = await env.ASSETS.fetch(new Request(new URL('/index.html', origin)));
      if (!res || !res.ok) return { indexHtml: null, pageCsp: buildPageCsp([]) };
      const indexHtml = await res.text();
      const inlineSources = await computeInlineScriptSources(indexHtml);
      cachedIndex = { indexHtml, pageCsp: buildPageCsp(inlineSources) };
      return cachedIndex;
    } catch {
      return { indexHtml: null, pageCsp: buildPageCsp([]) };
    }
  }

  function applyHeaders(headers, pathname, pageCsp) {
    for (const [name, value] of Object.entries(securityHeadersForPath(pathname, pageCsp))) {
      headers.set(name, value);
    }
    headers.set('Vary', mergeVaryHeader(headers.get('Vary')));
    return headers;
  }

  function respondJson(pathname, status, body, pageCsp, extraHeaders = {}) {
    const headers = new Headers({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders
    });
    applyHeaders(headers, pathname, pageCsp);
    return new Response(JSON.stringify(body), { status, headers });
  }

  function respondText(pathname, status, body, contentType, cacheControl, pageCsp, method = 'GET') {
    const headers = new Headers({
      'Content-Type': contentType,
      'Cache-Control': cacheControl
    });
    applyHeaders(headers, pathname, pageCsp);
    return new Response(method === 'HEAD' ? null : body, { status, headers });
  }

  function respondNotFound(pathname, pageCsp, method = 'GET') {
    if (pathname.startsWith('/api/')) return respondJson(pathname, 404, { error: 'Not found' }, pageCsp);
    return respondText(pathname, 404, NOT_FOUND_HTML, 'text/html; charset=utf-8', 'no-store', pageCsp, method);
  }

  // 查不到 SEO 資料時的 index.html 沒有 canonical：給爬蟲 503 請它稍後重抓，免得收錄成重複頁
  function crawlerRetryLater(request, url, pageCsp) {
    const headers = new Headers({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Retry-After': '120' });
    applyHeaders(headers, url.pathname, pageCsp);
    return new Response(request.method === 'HEAD' ? null : 'Temporarily unavailable, please retry later.', { status: 503, headers });
  }

  function fallbackForUnavailableOrigin(request, url, proxyKind, indexHtml, pageCsp) {
    if (proxyKind === 'seo-db' && indexHtml !== null) {
      if (isBot(request.headers.get('user-agent'))) return crawlerRetryLater(request, url, pageCsp);
      return respondText(url.pathname, 200, indexHtml, 'text/html; charset=utf-8', 'no-cache', pageCsp, request.method);
    }
    if (proxyKind === 'sitemap') {
      return respondJson(url.pathname, 503, { error: 'Sitemap 暫時無法產生' }, pageCsp);
    }
    if (url.pathname === '/api/graded-prices') {
      return respondJson(url.pathname, 200, { data: { status: 'not-configured' } }, API_CSP);
    }
    if (url.pathname === '/api/ebay-listings') {
      return respondJson(url.pathname, 200, { data: { status: 'not-configured', enabled: false, limited: false, items: [] } }, API_CSP);
    }
    if (url.pathname === '/api/shop-listings') {
      const query = shopQuery({
        game: url.searchParams.get('game') || '',
        name: url.searchParams.get('name') || '',
        number: url.searchParams.get('number') || ''
      });
      if (!query) return respondJson(url.pathname, 400, { error: '參數無效' }, API_CSP);
      return respondJson(
        url.pathname,
        200,
        {
          data: {
            status: 'not-configured',
            shops: { yahoo: [], rakuten: [] },
            lowest: null,
            affiliate: false,
            fetchedAt: new Date(now()).toISOString()
          }
        },
        API_CSP
      );
    }
    if (url.pathname.startsWith('/api/cards/') && url.pathname.endsWith('/price-history')) {
      return respondJson(
        url.pathname,
        200,
        {
          series: [],
          meta: {
            unavailable: 'price-history-unavailable',
            note: priceHistoryNote([]),
            windowDays: 180,
            generatedAt: new Date(now()).toISOString()
          }
        },
        API_CSP
      );
    }
    return respondJson(url.pathname, 502, { error: '資料暫時無法讀取' }, API_CSP);
  }

  async function proxyRequest(request, url, env, proxyKind, indexHtml, pageCsp) {
    const originUrl = resolveOriginUrl(env);
    const targetUrl = new URL(`${url.pathname}${url.search}`, originUrl);
    const outReqHeaders = new Headers();
    for (const [name, value] of request.headers.entries()) {
      const lower = name.toLowerCase();
      if (HOP_BY_HOP_HEADERS.has(lower)) continue;
      if (lower === 'x-origin-verify' || lower === 'x-client-ip') continue;
      if (lower.startsWith('cf-')) continue;
      outReqHeaders.set(name, value);
    }
    if (env?.ORIGIN_VERIFY_SECRET) {
      outReqHeaders.set('x-origin-verify', String(env.ORIGIN_VERIFY_SECRET));
      // Render 也在 Cloudflare 後面，cf-connecting-ip 會被改成 Worker 出口 IP；真實訪客 IP 改用 x-client-ip 傳，只在帶密鑰時送。
      const clientIp = request.headers.get('cf-connecting-ip');
      if (clientIp) outReqHeaders.set('x-client-ip', clientIp);
    }

    let upstream;
    try {
      const init = {
        method: request.method,
        headers: outReqHeaders,
        redirect: 'manual',
        signal: AbortSignal.timeout(proxyKind === 'seo-db' ? 1500 : 30000)
      };
      if (request.method !== 'GET' && request.method !== 'HEAD' && request.body) {
        init.body = request.body;
        init.duplex = 'half';
      }
      upstream = await fetchFn(targetUrl.href, init);
    } catch {
      return fallbackForUnavailableOrigin(request, url, proxyKind, indexHtml, pageCsp);
    }

    // 攔截 Render 停權或休眠失敗的 502/503/504 非 JSON（例如 HTML 503 錯誤頁），避免直接轉發給前端。
    if (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) {
      if (proxyKind === 'seo-db' && indexHtml !== null) {
        upstream.body?.cancel?.().catch(() => {});
        return fallbackForUnavailableOrigin(request, url, proxyKind, indexHtml, pageCsp);
      }
      const contentType = String(upstream.headers.get('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        upstream.body?.cancel?.().catch(() => {});
        return fallbackForUnavailableOrigin(request, url, proxyKind, indexHtml, pageCsp);
      }
      const rawText = await upstream.text().catch(() => '');
      let validNodeJson = false;
      try {
        const parsed = JSON.parse(rawText);
        validNodeJson = Boolean(parsed && typeof parsed === 'object' && typeof parsed.error === 'string');
      } catch {
        validNodeJson = false;
      }
      if (!validNodeJson) {
        return fallbackForUnavailableOrigin(request, url, proxyKind, indexHtml, pageCsp);
      }
      const resHeaders = new Headers();
      for (const [name, value] of upstream.headers.entries()) {
        if (HOP_BY_HOP_HEADERS.has(name.toLowerCase())) continue;
        resHeaders.append(name, value);
      }
      resHeaders.delete('content-encoding');
      resHeaders.delete('content-length');
      applyHeaders(resHeaders, url.pathname, pageCsp);
      if (proxyKind === 'api') resHeaders.set('Content-Security-Policy', API_CSP);
      return new Response(request.method === 'HEAD' ? null : rawText, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: resHeaders
      });
    }

    const resHeaders = new Headers();
    for (const [name, value] of upstream.headers.entries()) {
      if (HOP_BY_HOP_HEADERS.has(name.toLowerCase())) continue;
      resHeaders.append(name, value);
    }
    // fetch() 已自動解壓回應串流，必須移除不再對應 stream 長度與編碼的標頭，避免客戶端二次解碼失敗。
    if (request.method !== 'HEAD' && resHeaders.has('content-encoding')) {
      resHeaders.delete('content-encoding');
      resHeaders.delete('content-length');
    }
    applyHeaders(resHeaders, url.pathname, pageCsp);
    if (proxyKind === 'api') resHeaders.set('Content-Security-Policy', API_CSP);

    const noBody = request.method === 'HEAD' || upstream.status === 204 || upstream.status === 304;
    return new Response(noBody ? null : upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders
    });
  }

  return {
    async fetch(request, env, ctx) {
      try {
      let url;
      try {
        url = new URL(request.url);
        decodeURIComponent(url.pathname);
      } catch {
        const pageCsp = cachedIndex?.pageCsp || buildPageCsp([]);
        return respondJson('/api/bad-url', 400, { error: '網址格式錯誤' }, pageCsp);
      }

      const publicBaseUrl = normalizeBaseUrl(env?.PUBLIC_BASE_URL);
      const canonicalHost = new URL(publicBaseUrl).hostname.toLowerCase();

      // www 與正式網域的明文 http 都轉到 https 正式網址（HSTS 只在第一次走過 https 後才生效）。
      const host = url.hostname.toLowerCase();
      if (host === `www.${canonicalHost}` || (host === canonicalHost && url.protocol === 'http:' && publicBaseUrl.startsWith('https:'))) {
        const pageCsp = cachedIndex?.pageCsp || buildPageCsp([]);
        const headers = new Headers({
          Location: `${publicBaseUrl}${url.pathname}${url.search}`,
          'Cache-Control': 'public, max-age=86400'
        });
        applyHeaders(headers, url.pathname, pageCsp);
        return new Response(null, { status: 301, headers });
      }

      // 輕量健康檢查：不查資料庫、不經限流，回 200 與版本資訊。
      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/api/health') {
        const version = String(env?.APP_VERSION || env?.CF_VERSION_METADATA?.id || '1.0.0');
        const res = respondJson(url.pathname, 200, { ok: true, status: 'ok', version }, API_CSP);
        return request.method === 'HEAD' ? new Response(null, { status: 200, headers: res.headers }) : res;
      }

      // robots.txt 已禁止爬 /api/，但會執行網頁程式的爬蟲（2026-12-23：meta-webindexer）仍會呼叫，每開一張卡多打 6～7 次。
      // 頁面本身的標題與說明已在 HTML 裡，這裡直接拒絕，不碰資料庫。圖片（連結預覽）與健康檢查照常。
      if (url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/images/') && url.pathname !== '/api/catalog/health' && isCrawler(request.headers.get('user-agent'))) {
        return respondJson(url.pathname, 403, { error: '爬蟲請依 robots.txt，不要讀取 API' }, API_CSP);
      }

      // Google 登入回呼：/api/* 其餘路徑會轉給 Render，這條要先攔下。
      if (request.method === 'GET' && url.pathname === '/api/auth/google/callback') {
        const headers = new Headers({ Location: googleCallbackLocation(url.searchParams) });
        applyHeaders(headers, url.pathname, API_CSP);
        // 登入回呼含授權參數，保留不快取與不送 Referer。
        headers.set('Cache-Control', 'no-store');
        headers.set('Referrer-Policy', 'no-referrer');
        return new Response(null, { status: 302, headers });
      }

      const misroute = apiMisroute(url, request.method);
      if (misroute) {
        const extra = misroute.allow ? { Allow: misroute.allow } : {};
        const res = respondJson(url.pathname, misroute.status, { error: misroute.status === 405 ? '不支援這個請求方法' : '找不到這個 API' }, API_CSP, extra);
        return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
      }

      const migrated = resolveMigratedApis(env);
      const apiKey = matchMigratedApi(url, request.method);
      if (apiKey && migrated.has(apiKey)) {
        const clientIp = String(request.headers.get('cf-connecting-ip') || '').trim() || 'unknown';
        const { apiLimiter, imageLimiter, authLimiter, syncLimiter, reportLimiter, gradedLimiter, ebayLimiter, shopLimiter } = getRateLimiters(env);
        const hasAdminHeader = Boolean(env?.SCRAPE_SECRET && (request.headers.get('x-scrape-token') || request.headers.get('authorization')));
        const isAdmin = hasAdminHeader ? await adminAuthorized(request, env) : false;
        if (!isAdmin) {
          const limiter = apiKey === 'images-onepiece' ? imageLimiter : apiLimiter;
          if (!limiter(clientIp)) {
            return respondJson(url.pathname, 429, { error: '請求太頻繁，請稍後再試' }, API_CSP, { 'Retry-After': '60' });
          }
          if (apiKey === 'graded-prices' && !gradedLimiter(clientIp)) {
            return respondJson(url.pathname, 429, { error: '請求太頻繁，請稍後再試' }, API_CSP, { 'Retry-After': '60' });
          }
          if (apiKey === 'ebay-listings' && !ebayLimiter(clientIp)) {
            return respondJson(url.pathname, 429, { error: '請求太頻繁，請稍後再試' }, API_CSP, { 'Retry-After': '60' });
          }
          if (apiKey === 'shop-listings' && !shopLimiter(clientIp)) {
            return respondJson(url.pathname, 429, { error: '請求太頻繁，請稍後再試' }, API_CSP, { 'Retry-After': '60' });
          }
        }
        if (AUTH_POST_APIS.has(apiKey)) {
          if (!authLimiter(clientIp)) {
            return respondJson(url.pathname, 429, { error: '登入太頻繁，請一分鐘後再試' }, API_CSP, { 'Retry-After': '60' });
          }
        } else if (SYNC_POST_APIS.has(apiKey)) {
          if (!syncLimiter(clientIp)) {
            return respondJson(url.pathname, 429, { error: '同步太頻繁，請一分鐘後再試' }, API_CSP, { 'Retry-After': '60' });
          }
        } else if (REPORT_POST_APIS.has(apiKey) && !reportLimiter(clientIp)) {
          return respondJson(url.pathname, 429, { error: '回報太頻繁，請一分鐘後再試' }, API_CSP, { 'Retry-After': '60' });
        }
        const apiResponse = await getReadApi(env).handle(apiKey, request, url, ctx, env);
        const headers = new Headers(apiResponse.headers);
        applyHeaders(headers, url.pathname, API_CSP);
        headers.set('Content-Security-Policy', API_CSP);
        const noBody = request.method === 'HEAD' || apiResponse.status === 204 || apiResponse.status === 304;
        return new Response(noBody ? null : apiResponse.body, {
          status: apiResponse.status,
          statusText: apiResponse.statusText,
          headers
        });
      }

      const proxyKind = shouldProxyToOrigin(url, request.method, env);
      const needsPageAsset = !proxyKind || proxyKind === 'seo-db';
      const { indexHtml, pageCsp } = needsPageAsset ? await loadIndexAndCsp(env, url.origin) : { indexHtml: null, pageCsp: API_CSP };

      if (proxyKind) {
        return proxyRequest(request, url, env, proxyKind, indexHtml, pageCsp);
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/index.html') {
        const headers = new Headers({
          Location: `/${url.search}`,
          'Cache-Control': 'public, max-age=86400'
        });
        applyHeaders(headers, url.pathname, pageCsp);
        return new Response(null, { status: 301, headers });
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && isSitemapPath(url.pathname)) {
        const sitemapResponse = await getReadApi(env).handleSitemap(request, url, ctx, env);
        const headers = new Headers(sitemapResponse.headers);
        applyHeaders(headers, url.pathname, pageCsp);
        return new Response(request.method === 'HEAD' ? null : sitemapResponse.body, {
          status: sitemapResponse.status,
          statusText: sitemapResponse.statusText,
          headers
        });
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/.well-known/security.txt') {
        return respondText(
          url.pathname,
          200,
          renderSecurityTxt(publicBaseUrl, now()),
          'text/plain; charset=utf-8',
          'public, max-age=3600',
          pageCsp,
          request.method
        );
      }


      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/robots.txt') {
        return respondText(
          url.pathname,
          200,
          renderRobotsTxt(publicBaseUrl),
          'text/plain; charset=utf-8',
          'public, max-age=3600',
          pageCsp,
          request.method
        );
      }

      if ((request.method === 'GET' || request.method === 'HEAD') && url.pathname === '/') {
        getReadApi(env).recordPageOpen(request, url, ctx);
        const seoTarget = seoRequestTarget(url);
        if (seoTarget) {
          const clientIp = String(request.headers.get('cf-connecting-ip') || '').trim() || 'unknown';
          if (!(await adminAuthorized(request, env))) {
            const { seoLimiter } = getRateLimiters(env);
            if (!seoLimiter(clientIp)) {
              return respondJson(url.pathname, 429, { error: '請求太頻繁，請稍後再試' }, pageCsp, { 'Retry-After': '60' });
            }
          }
          if (indexHtml === null) return respondJson(url.pathname, 404, { error: 'Not found' }, pageCsp);
          const entry = await getReadApi(env).loadSeo(seoTarget, publicBaseUrl, ctx, env);
          if (entry?.missing) {
            return respondText(
              url.pathname,
              404,
              applyNoindexToHtml(indexHtml),
              'text/html; charset=utf-8',
              'no-cache',
              pageCsp,
              request.method
            );
          }
          // SEO 查詢逾時／失敗時的 index.html 沒有 canonical、標題也是通用的：爬蟲收到會把一堆系列／卡片頁判成同一頁（Search Console「重複網頁；使用者未選取標準網頁」）。
          // 爬蟲改回 503＋Retry-After 請它稍後重抓；一般訪客照常拿到頁面，前端自己載入資料。
          if (!entry?.seo && isBot(request.headers.get('user-agent'))) return crawlerRetryLater(request, url, pageCsp);
          const body = entry?.seo ? applySeoToHtml(indexHtml, withSeriesPages(entry.seo, seoTarget.pages)) : indexHtml;
          const etag = `"${await sha1Hex(body)}"`;
          if (etagMatches(request, etag)) {
            const headers = new Headers({ 'Cache-Control': 'no-cache', ETag: etag });
            applyHeaders(headers, url.pathname, pageCsp);
            return new Response(null, { status: 304, headers });
          }
          const headers = new Headers({
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-cache',
            ETag: etag
          });
          applyHeaders(headers, url.pathname, pageCsp);
          return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
        }

        if (indexHtml === null) return respondNotFound(url.pathname, pageCsp, request.method);
        const game = url.searchParams.get('game');
        const view = url.searchParams.get('view');
        const hasQ = Boolean((url.searchParams.get('q') || '').trim());
        const gameSet = gameIdsForEnv(env);
        // view=all 為單一遊戲全部卡片頁，沿用遊戲首頁 SEO 而不列進 VIEW_PAGES 以免重複進 sitemap。
        const matchedViewSeo = url.searchParams.has('view') && view !== 'all'
          ? viewSeo({ view, baseUrl: publicBaseUrl })
          : null;
        const hasUnknownView = url.searchParams.has('view') && view !== 'all' && !matchedViewSeo;
        const seo = url.searchParams.has('view') && view !== 'all'
          ? matchedViewSeo
          : homeSeo({ gameId: gameSet.has(game) ? game : '', baseUrl: publicBaseUrl });
        let body = seo ? applySeoToHtml(indexHtml, seo) : indexHtml;
        if ((hasQ && !seo?.noindex) || hasUnknownView) {
          body = applyNoindexToHtml(body, 'noindex,follow');
        }
        const etag = `"${await sha1Hex(body)}"`;
        if (etagMatches(request, etag)) {
          const headers = new Headers({ 'Cache-Control': 'no-cache', ETag: etag });
          applyHeaders(headers, url.pathname, pageCsp);
          return new Response(null, { status: 304, headers });
        }
        const headers = new Headers({
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          ETag: etag
        });
        applyHeaders(headers, url.pathname, pageCsp);
        return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
      }

      // 這一版有的 /v/ 檔由 Static Assets 直接回，走到這裡代表這一版沒有。
      if (isVersionedPath(url.pathname) && (request.method === 'GET' || request.method === 'HEAD')) {
        const clientIp = String(request.headers.get('cf-connecting-ip') || '').trim() || 'unknown';
        if (!getRateLimiters(env).assetLimiter(clientIp)) {
          return respondJson(url.pathname, 429, { error: '請求太頻繁，請稍後再試' }, pageCsp, { 'Retry-After': '60' });
        }
        const shared = await readSharedAsset(env?.CARD_IMAGES, url.pathname);
        if (!shared) return respondNotFound(url.pathname, pageCsp, request.method);
        return respondText(url.pathname, 200, shared.body, shared.contentType, 'public, max-age=31536000, immutable', pageCsp, request.method);
      }

      if (!isPublicStaticPath(url.pathname)) {
        return respondNotFound(url.pathname, pageCsp, request.method);
      }

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const headers = new Headers({ Allow: 'GET, HEAD', 'Cache-Control': 'no-store' });
        applyHeaders(headers, url.pathname, pageCsp);
        return new Response(null, { status: 405, headers });
      }

      if (!env?.ASSETS?.fetch) return respondNotFound(url.pathname, pageCsp, request.method);

      const assetReq = new Request(new URL(url.pathname, url.origin), {
        method: request.method,
        headers: request.headers
      });
      const assetRes = await env.ASSETS.fetch(assetReq);
      if (!assetRes || assetRes.status === 404) {
        return respondNotFound(url.pathname, pageCsp, request.method);
      }

      const headers = new Headers(assetRes.headers);
      applyHeaders(headers, url.pathname, pageCsp);
      if (REVALIDATE_EXTENSIONS.has(pathExtension(url.pathname)) && !url.pathname.startsWith('/v/')) {
        headers.set('Cache-Control', 'no-cache');
      }

      const noBody = request.method === 'HEAD' || assetRes.status === 204 || assetRes.status === 304;
      return new Response(noBody ? null : assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers
      });
      } catch (error) {
        console.error('worker unhandled error', error?.message || error);
        let pathname = '/api/error';
        try {
          pathname = new URL(request.url).pathname || pathname;
        } catch { /* ignore */ }
        const csp = pathname.startsWith('/api/') ? API_CSP : (cachedIndex?.pageCsp || buildPageCsp([]));
        return respondJson(pathname, 500, { error: '伺服器暫時發生錯誤' }, csp);
      }
    }
  };
}

export default createWorkerHandler();
