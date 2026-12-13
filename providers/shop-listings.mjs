// 日本網購現售價（Yahoo!ショッピング V3 + 樂天市場）：開卡時才查，只回傳含稅固定價掛牌摘要，不存資料庫。
// 標題必須含卡號才算對到；商店標題、店名皆為外部不可信字串，前端顯示時要跳脫。
import { HYPHEN_NUMBER, isGraded, titleHasNumber } from './ebay-listings.mjs';
import { joinInFlight } from './backend-reliability.mjs';

export const YAHOO_SEARCH_URL = 'https://shopping.yahooapis.jp/ShoppingWebService/V3/itemSearch';
export const RAKUTEN_SEARCH_URL = 'https://app.rakuten.co.jp/services/api/IchibaItem/Search/20220601';
export const SHOP_TTL_MS = 6 * 60 * 60 * 1000;
export const SHOP_DAILY_LIMIT = 2000;
export const SHOP_RATE_INTERVAL_MS = 1100;
export const SHOP_MAX_PER_SHOP = 5;
export const SHOP_CACHE_MAX = 500;
// ADR 0064：安全開放全部 7 大日系 IP，維持 ADR 0060 全部限流、配額、快取、白名單與不入庫紅線。
export const SHOP_GAME_KEYWORDS = Object.freeze({
  pokemon: 'ポケモンカード',
  onepiece: 'ワンピースカード',
  yugioh: '遊戯王',
  'weiss-schwarz': 'ヴァイスシュヴァルツ',
  haikyuu: 'ハイキュー バボカ',
  'dragonball-fw': 'ドラゴンボール フュージョンワールド',
  'union-arena': 'ユニオンアリーナ'
});

const NAME_PATTERN = /^[\p{L}\p{N} ・ー'.:&!-]{1,40}$/u;
const POKEMON_PROMO_PATTERN = /^([A-Za-z]{1,6}(?:-[A-Za-z]{1,3})?)\s+(\d{1,4})$/;
const POKEMON_STANDARD_PATTERN = /^(?:[A-Za-z]{0,3}\d{1,4}(?:\/[A-Za-z0-9]{1,5})?|[A-Za-z]{1,3}\/[A-Za-z]{2,5})$/;
const ONEPIECE_NUMBER_PATTERN = /^([A-Za-z]{1,4}\d{0,2})-(\d{1,4})$/i;
const POKEMON_ALNUM_DENOM = /^([A-Za-z]{0,3})(\d{1,4})\/([A-Za-z0-9]{1,5})$/;

// 排除福袋、多張合售、整盒、卡包、卡套、預組、未開封，以及不嵌在英文字中的 BOX。
const EXCLUDED_TITLE = /(?:オリパ|まとめ|セット|ボックス|パック|スリーブ|デッキ|未開封)|(?<![A-Za-z])BOX(?![A-Za-z])/i;

const YAHOO_LINK_HOSTS = ['store.shopping.yahoo.co.jp', 'shopping.yahoo.co.jp', 'ck.jp.ap.valuecommerce.com'];
const RAKUTEN_LINK_HOSTS = ['item.rakuten.co.jp', 'hb.afl.rakuten.co.jp'];
const IMAGE_EXACT_HOSTS = new Set([
  'item-shopping.c.yimg.jp',
  'shopping.c.yimg.jp',
  'thumbnail.image.rakuten.co.jp'
]);

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const taipeiDay = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
const cleanText = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

function parseSafeHttps(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

function safeShopUrl(value, roots) {
  const url = parseSafeHttps(value);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  return roots.some(root => host === root || host.endsWith(`.${root}`)) ? url.href : null;
}

function safeImageUrl(value) {
  const url = parseSafeHttps(value);
  if (!url) return null;
  return IMAGE_EXACT_HOSTS.has(url.hostname.toLowerCase()) ? url.href : null;
}

function jpyPrice(value) {
  const num = typeof value === 'number' || (typeof value === 'string' && value.trim() !== '') ? Number(value) : NaN;
  return Number.isFinite(num) && num >= 0 ? { value: num, currency: 'JPY' } : null;
}

/**
 * Validate and normalize Japanese shop lookup input for all 7 supported TCG games (ADR 0060 / ADR 0064).
 */
export function shopQuery(input = {}) {
  if (!input || typeof input !== 'object') return null;
  const game = typeof input.game === 'string' ? input.game.trim() : '';
  if (!Object.hasOwn(SHOP_GAME_KEYWORDS, game)) return null;

  const name = String(input.name ?? '').trim();
  const rawNumber = String(input.number ?? '').trim();
  if (game === 'pokemon' && !name) return null;
  if (name && !NAME_PATTERN.test(name)) return null;

  let number = rawNumber;
  if (game === 'pokemon') {
    const promo = POKEMON_PROMO_PATTERN.exec(rawNumber);
    if (promo) {
      number = `${promo[1]} ${promo[2]}`;
    } else if (!POKEMON_STANDARD_PATTERN.test(rawNumber)) {
      return null;
    }
  } else if (!(ONEPIECE_NUMBER_PATTERN.test(rawNumber) || HYPHEN_NUMBER.test(rawNumber))) {
    return null;
  }

  const queryText = [name, number, SHOP_GAME_KEYWORDS[game]].filter(Boolean).join(' ');
  const key = `${game}:${name.toLowerCase()}:${number.toLowerCase()}`;
  return { key, game, name, number, queryText };
}

function matchesCardNumber(title, game, number) {
  const text = String(title ?? '');
  if (game === 'onepiece') {
    const m = ONEPIECE_NUMBER_PATTERN.exec(number);
    if (m) {
      const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(m[1])}[-ー－\\s]+${escapeRegExp(m[2])}(?![A-Za-z0-9])`, 'i');
      return re.test(text);
    }
  }

  if (game !== 'pokemon') {
    return titleHasNumber(text.replace(/[ー－]/g, '-'), number);
  }

  const promo = POKEMON_PROMO_PATTERN.exec(number);
  if (promo) {
    const pfx = escapeRegExp(promo[1]);
    const digits = String(Number(promo[2]));
    const re = new RegExp(`(?<![A-Za-z0-9])(?:${pfx}[\\s\\-/]*0*${digits}|0*${digits}\\s*/\\s*${pfx})(?![A-Za-z0-9])`, 'i');
    return re.test(text);
  }

  if (titleHasNumber(text, number)) return true;

  const alnum = POKEMON_ALNUM_DENOM.exec(number);
  if (alnum && !/^\d+$/.test(alnum[3])) {
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(alnum[1])}0*${Number(alnum[2])}\\s*/\\s*${escapeRegExp(alnum[3])}(?![A-Za-z0-9])`, 'i');
    return re.test(text);
  }
  return false;
}

function isEligibleTitle(title, game, number) {
  return Boolean(title) && !isGraded(title) && !EXCLUDED_TITLE.test(title) && matchesCardNumber(title, game, number);
}

function extractYahooItem(raw) {
  const title = cleanText(raw?.name, 200);
  const price = jpyPrice(raw?.price);
  const url = safeShopUrl(raw?.url, YAHOO_LINK_HOSTS);
  if (!title || !price || !url) return null;
  const code = raw?.shipping?.code;
  const postage = code === 2 ? 'free' : code != null ? 'extra' : null;
  const image = safeImageUrl(raw?.image?.medium || raw?.image?.small || raw?.exImage?.url);
  return {
    shop: 'yahoo',
    title,
    price,
    postage,
    store: cleanText(raw?.seller?.name, 100),
    url,
    image
  };
}

function extractRakutenImage(item) {
  const firstEntry = list => {
    if (!Array.isArray(list) || !list.length) return null;
    const first = list[0];
    if (typeof first === 'string') return first;
    if (first && typeof first === 'object' && typeof first.imageUrl === 'string') return first.imageUrl;
    return null;
  };
  return safeImageUrl(firstEntry(item?.mediumImageUrls) || firstEntry(item?.smallImageUrls));
}

function extractRakutenItem(raw, useAffiliate) {
  const item = raw && typeof raw === 'object' && raw.Item && typeof raw.Item === 'object' ? raw.Item : raw;
  const title = cleanText(item?.itemName, 200);
  const price = jpyPrice(item?.itemPrice);
  const rawUrl = useAffiliate ? item?.affiliateUrl : item?.itemUrl;
  const url = safeShopUrl(rawUrl, RAKUTEN_LINK_HOSTS);
  if (!title || !price || !url) return null;
  const postage = item?.postageFlag === 0 ? 'free' : item?.postageFlag === 1 ? 'extra' : null;
  return {
    shop: 'rakuten',
    title,
    price,
    postage,
    store: cleanText(item?.shopName, 100),
    url,
    image: extractRakutenImage(item)
  };
}

function pickShopItems(rows, extractor, game, number) {
  if (!Array.isArray(rows)) return [];
  const items = [];
  for (const row of rows) {
    const item = extractor(row);
    if (item && isEligibleTitle(item.title, game, number)) {
      items.push(item);
    }
  }
  items.sort((a, b) => a.price.value - b.price.value);
  return items.slice(0, SHOP_MAX_PER_SHOP);
}

/**
 * Create a rate-limited, daily-capped, in-memory cached lookup client for Yahoo! Shopping and Rakuten Ichiba.
 */
export function createShopListings({
  yahooAppId,
  yahooAffiliateId,
  rakutenAppId,
  rakutenAffiliateId,
  fetchFn = globalThis.fetch,
  now = () => Date.now(),
  dailyLimit = SHOP_DAILY_LIMIT,
  maxEntries = SHOP_CACHE_MAX,
  ttlMs = SHOP_TTL_MS,
  minIntervalMs = SHOP_RATE_INTERVAL_MS
} = {}) {
  const yAppId = String(yahooAppId ?? '').trim();
  const yAffId = String(yahooAffiliateId ?? '').trim();
  const rAppId = String(rakutenAppId ?? '').trim();
  const rAffId = String(rakutenAffiliateId ?? '').trim();

  const yahooEnabled = Boolean(yAppId);
  const rakutenEnabled = Boolean(rAppId);
  const affiliate = (yahooEnabled && Boolean(yAffId)) || (rakutenEnabled && Boolean(rAffId));

  const memCache = new Map();
  const pending = new Map();
  // 不再用跨請求 Promise queue 排隊（Workers 上等待他請求 I/O 會丟錯），改以 lastAt 判斷間隔內直接回 limited。
  const shopState = {
    yahoo: { day: '', used: 0, lastAt: -Infinity },
    rakuten: { day: '', used: 0, lastAt: -Infinity }
  };

  const shopConfigs = {
    yahoo: {
      enabled: yahooEnabled,
      buildUrl(queryText) {
        const params = new URLSearchParams({
          appid: yAppId,
          query: queryText,
          results: '20',
          sort: '+price',
          in_stock: 'true'
        });
        if (yAffId) {
          params.set('affiliate_type', 'vc');
          params.set('affiliate_id', yAffId);
        }
        return `${YAHOO_SEARCH_URL}?${params}`;
      },
      extract(body, query) {
        return pickShopItems(body?.hits, extractYahooItem, query.game, query.number);
      }
    },
    rakuten: {
      enabled: rakutenEnabled,
      buildUrl(queryText) {
        const params = new URLSearchParams({
          applicationId: rAppId,
          keyword: queryText,
          hits: '20',
          sort: '+itemPrice',
          availability: '1',
          format: 'json',
          formatVersion: '2'
        });
        if (rAffId) {
          params.set('affiliateId', rAffId);
        }
        return `${RAKUTEN_SEARCH_URL}?${params}`;
      },
      extract(body, query) {
        return pickShopItems(body?.Items, row => extractRakutenItem(row, Boolean(rAffId)), query.game, query.number);
      }
    }
  };

  async function runShop(shopName, query) {
    const state = shopState[shopName];
    const config = shopConfigs[shopName];
    if (!config.enabled) return { status: 'disabled', items: [] };

    const current = now();
    const today = taipeiDay(current);
    if (state.day !== today) {
      state.day = today;
      state.used = 0;
    }
    if (state.used >= dailyLimit) return { status: 'limited', items: [], reason: 'DAILY_LIMIT' };

    if (current - state.lastAt < minIntervalMs) {
      return { status: 'limited', items: [], reason: 'RATE_LIMIT' };
    }

    state.used++;
    state.lastAt = current;

    try {
      const response = await fetchFn(config.buildUrl(query.queryText), {
        signal: AbortSignal.timeout(10000),
        headers: { Accept: 'application/json' }
      });
      if (!response.ok) {
        return { status: 'error', code: `${shopName.toUpperCase()}_SEARCH_${response.status}`, items: [] };
      }
      const body = await response.json();
      return { status: 'ok', items: config.extract(body, query) };
    } catch (err) {
      const code = err?.name === 'AbortError' || err?.name === 'TimeoutError'
        ? `${shopName.toUpperCase()}_TIMEOUT`
        : `${shopName.toUpperCase()}_FETCH_ERROR`;
      return { status: 'error', code, items: [] };
    }
  }

  async function executeLookup(query) {
    const [yahooRes, rakutenRes] = await Promise.all([
      runShop('yahoo', query),
      runShop('rakuten', query)
    ]);
    const fetchedAt = new Date(now()).toISOString();
    const results = [
      ['yahoo', yahooRes],
      ['rakuten', rakutenRes]
    ].filter(([, r]) => r.status !== 'disabled');

    const okCount = results.filter(([, r]) => r.status === 'ok').length;
    const limitedCount = results.filter(([, r]) => r.status === 'limited').length;

    if (limitedCount === results.length) {
      return { status: 'limited', shops: { yahoo: [], rakuten: [] }, lowest: null, affiliate, fetchedAt };
    }

    const errors = {};
    for (const [shopName, r] of results) {
      if (r.status === 'error') errors[shopName] = r.code;
      else if (r.status === 'limited') errors[shopName] = r.reason || 'DAILY_LIMIT';
    }
    const hasErrors = Object.keys(errors).length > 0;

    if (okCount === 0) {
      return { status: 'error', shops: { yahoo: [], rakuten: [] }, lowest: null, affiliate, fetchedAt, errors };
    }

    const yahoo = yahooRes.status === 'ok' ? yahooRes.items : [];
    const rakuten = rakutenRes.status === 'ok' ? rakutenRes.items : [];
    const lowestCandidates = [yahoo[0], rakuten[0]].filter(Boolean).sort((a, b) => a.price.value - b.price.value);
    const lowest = lowestCandidates[0] ?? null;
    const status = yahoo.length + rakuten.length > 0 ? 'ok' : 'empty';

    const payload = {
      status,
      shops: { yahoo, rakuten },
      lowest,
      affiliate,
      fetchedAt,
      ...(hasErrors ? { errors } : {})
    };

    if (!hasErrors && maxEntries > 0 && ttlMs > 0) {
      if (memCache.has(query.key)) memCache.delete(query.key);
      else if (memCache.size >= maxEntries) memCache.delete(memCache.keys().next().value);
      memCache.set(query.key, { value: payload, expiresAt: now() + ttlMs });
    }

    return payload;
  }

  return async function lookup(input) {
    const query = shopQuery(input);
    if (!query) {
      return {
        status: 'unsupported',
        shops: { yahoo: [], rakuten: [] },
        lowest: null,
        affiliate: false,
        fetchedAt: new Date(now()).toISOString()
      };
    }
    if (!yahooEnabled && !rakutenEnabled) {
      return {
        status: 'not-configured',
        shops: { yahoo: [], rakuten: [] },
        lowest: null,
        affiliate: false,
        fetchedAt: new Date(now()).toISOString()
      };
    }

    const cached = memCache.get(query.key);
    if (cached && cached.expiresAt > now()) {
      return cached.value;
    }
    if (cached) memCache.delete(query.key);

    if (pending.has(query.key)) {
      const shared = pending.get(query.key);
      return joinInFlight(
        shared,
        () => { if (pending.get(query.key) === shared) pending.delete(query.key); },
        () => lookup(input)
      );
    }

    const task = executeLookup(query).finally(() => {
      pending.delete(query.key);
    });
    pending.set(query.key, task);
    return task;
  };
}
