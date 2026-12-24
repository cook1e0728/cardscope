// eBay 現售掛牌價（Browse API）：開卡時才查，只回傳固定價掛牌摘要，不存資料庫。
// 標題必須含卡號才算對到；eBay 的標題、賣家名稱是外部不可信字串，前端顯示時要跳脫。
import { createBoundedSnapshotCache } from './backend-reliability.mjs';

export const EBAY_TOKEN_URL = 'https://api.ebay.com/identity/v1/oauth2/token';
export const EBAY_SEARCH_URL = 'https://api.ebay.com/buy/browse/v1/item_summary/search';
export const EBAY_SINGLE_CARD_CATEGORY = '183454';
export const EBAY_TTL_MS = 60 * 60 * 1000;
// eBay Browse API 預設每天 5000 次；品相四格一張卡扣 3，3000 次約 1000 張卡，留餘裕給 eBay 端計數差異。
export const EBAY_DAILY_LOOKUPS = 3000;
export const EBAY_MAX_ITEMS = 10;

export const NAME_PATTERN = /^[\p{L}\p{N} '.:&,!-]{1,60}$/u;
const SET_PATTERN = /^[A-Za-z0-9-]{1,12}$/, NUMBER_PATTERN = /^(?:[A-Za-z]{0,3}\d{1,4}(?:\/[A-Za-z0-9]{1,5})?|[A-Za-z]{1,3}\/[A-Za-z]{2,5})$/;
// 有連字號的卡號：航海王 OP05-060、P-045，七龍珠 FB01-001，黑白雙翼 SFN/S108-001，排球少年 HV-P02-005，遊戲王 LOB-JP001，UNION ARENA UA01BT/CGH-1-004。
export const HYPHEN_NUMBER = /^[A-Za-z]{1,5}\d{0,3}[A-Za-z]{0,2}(?:\/[A-Za-z]{1,4}\d{0,4})?(?:-[A-Za-z]{0,3}\d{1,4}[A-Za-z]{0,4}){1,2}$/;
// 標題要有完整卡號，不分大小寫；卡號裡的 - 與 / 在標題可寫成 -、/、空白或不寫（OP05 060）。
const hyphenRegExp = number => new RegExp(`(?<![A-Za-z0-9])${number.split(/[-/]/).join('[\\s/-]?')}(?![A-Za-z0-9])`, 'i');

// 商品連結只收 ebay.com 與其子網域；圖片只收 ebayimg.com 與其子網域（例 i.ebayimg.com）。
const hostIn = (host, root) => host === root || host.endsWith(`.${root}`);
function safeUrl(value, root) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && hostIn(url.hostname.toLowerCase(), root) ? url.href : null;
  } catch { return null; }
}

// "025/165" 與 "25/165" 視為同一張；有分母時標題也要有分母，避免 "PSA 10" 之類的數字誤中卡號 10。
const TOKEN = /(?<![A-Za-z0-9])([A-Za-z]{0,3})(\d{1,4})(?:\s*\/\s*(\d{1,4}))?(?![A-Za-z0-9])/g;
// 鑑定級別（PSA 10、BGS 9.5）不是卡號。
const GRADE = /(?<![A-Za-z0-9])(?:PSA|BGS|CGC|SGC|TAG|ACE|CSG|ARS)\s*\d+(?:\.\d)?(?![A-Za-z0-9])/gi;
export const isGraded = title => new RegExp(GRADE.source, 'i').test(String(title ?? ''));
// 異圖與普通版價差大，分開過濾避免掛牌混在一起。
const ALT_ART = /(?<![A-Za-z0-9])(?:alt\s+art|alternate\s+art|parallel|manga|special\s+card)(?![A-Za-z0-9])|異圖|異畫|平行|★/i;
export const isAltArt = title => ALT_ART.test(String(title ?? ''));
const isAltRarity = rarity => /SP|P-|パラレル|parallel/i.test(String(rarity ?? ''));
const normalizeToken = (prefix, digits, total) => `${prefix.toLowerCase()}${Number(digits)}${total ? `/${Number(total)}` : ''}`;
export const normalizeCardNumber = value => { const m = /^([A-Za-z]{0,3})(\d{1,4})(?:\/(\d{1,4}))?$/.exec(String(value ?? '').trim()); return m ? normalizeToken(m[1], m[2], m[3]) : null; };
// 全字母卡號（30th 夢幻「R/RGB」）：標題要有「R/RGB」，或同時有「#R」與「RGB」字樣（例「Mew RGB Rare #B」）。
const LETTER_NUMBER = /^([A-Za-z]{1,3})\/([A-Za-z]{2,5})$/;
const word = text => new RegExp(`(?<![A-Za-z0-9])${text}(?![A-Za-z0-9])`, 'i');
export function titleHasNumber(title, number) {
  if (HYPHEN_NUMBER.test(String(number ?? '').trim())) return hyphenRegExp(String(number).trim()).test(String(title ?? ''));
  const letters = LETTER_NUMBER.exec(String(number ?? '').trim());
  if (letters) {
    const t = String(title ?? ''), [, mark, suffix] = letters;
    return word(`${mark}\\s*/\\s*${suffix}`).test(t) || (word(`#${mark}`).test(t) && word(suffix).test(t));
  }
  const want = normalizeCardNumber(number);
  if (!want) return false;
  for (const m of String(title ?? '').replace(GRADE, ' ').matchAll(TOKEN)) {
    const got = normalizeToken(m[1], m[2], m[3]);
    if (got === want || (!want.includes('/') && got.split('/')[0] === want)) return true;
  }
  return false;
}

// 黑白雙翼美版等卡名常含引號，組查詢前先轉空白並合併多餘空白再驗證。
const cleanName = value => String(value ?? '').replace(/["“”「」]/g, ' ').replace(/\s+/g, ' ').trim();

export function ebayQuery({ name, set, number, rarity, altArt: alt = false, jp = false } = {}) {
  const n = cleanName(name), s = String(set ?? '').trim(), c = String(number ?? '').trim();
  if (!NAME_PATTERN.test(n) || !(NUMBER_PATTERN.test(c) || HYPHEN_NUMBER.test(c)) || (s && !SET_PATTERN.test(s))) return null;
  const q = [n, s, c].filter(Boolean).join(' '), altArt = alt === true || isAltRarity(rarity);
  // 同卡號的普通版與異圖版結果不同，快取鍵需區分。
  return { key: `${q.toLowerCase()}|${altArt ? 'alt' : 'std'}${jp === true ? '|jp' : ''}`, number: c, altArt, japanese: jp === true, params: { q, category_ids: EBAY_SINGLE_CARD_CATEGORY, filter: 'buyingOptions:{FIXED_PRICE}', limit: '50' } };
}

const amount = (value, currency) => { const v = Number(value); return Number.isFinite(v) && v >= 0 && /^[A-Z]{3}$/.test(String(currency)) ? { value: String(value), currency } : null; };
const text = (value, max) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : null);

export function summarizeListing(item) {
  const price = amount(item?.price?.value, item?.price?.currency), link = safeUrl(item?.itemWebUrl, 'ebay.com'), id = text(item?.itemId, 64), title = text(item?.title, 200);
  if (!price || !link || !id || !title) return null;
  const ship = item.shippingOptions?.[0]?.shippingCost;
  return {
    itemId: id, title, price, shipping: ship ? amount(ship.value, ship.currency) : null, condition: text(item.condition, 60),
    seller: text(item.seller?.username, 64), image: safeUrl(item.image?.imageUrl, 'ebayimg.com'), itemWebUrl: link, itemEndDate: text(item.itemEndDate, 40)
  };
}

export function pickListings(body, number, { altArt = false } = {}) {
  const rows = Array.isArray(body?.itemSummaries) ? body.itemSummaries : [];
  // 鑑定卡另有成交區，掛牌區只留裸卡並分開普通版與異圖；只排除不重排（eBay 顯示規定）。
  return rows.filter(item => !isGraded(item?.title) && titleHasNumber(item?.title, number) && isAltArt(item?.title) === Boolean(altArt)).map(summarizeListing).filter(Boolean).slice(0, EBAY_MAX_ITEMS);
}

// ADR 0063 品相四格：每格只取 eBay 依「價格＋運費」排序後、過濾剩下的真實掛單，不重排、不算統計值（API License 第 119 項）。
export const EBAY_TIERS = ['nm', 'lp', 'psa10', 'bgs10'];
export const EBAY_TIER_ITEMS = 5;
// 實測（2026-12-09）裸卡最便宜的幾筆多是信用卡貼紙、金屬卡、展示盒、空插頁、自製卡。
// 不收 sleeve、case、gold card 這類字：正常裸卡常寫「in sleeve」，金卡（Hyper Rare）也叫 gold card。
const JUNK = /(?<![A-Za-z])(?:skins?|stickers?|decals?|metal|art\s+case|display|insert|no\s+card|custom|proxy|replica|fan\s*art|playmat|digital|code\s+card|lot|bundle|\d+[-\s]?pocket|binder|portfolio|frame[ds]?|toploader\s+only|key\s*chain|magnet|acrylic|poster|artwork|gold\s+foil|cracked)(?![A-Za-z])/i;
// 標題塞多家鑑定字樣（「BGS 9.5 … PSA 10」、「TAG 10 … PSA 10 BGS 10」）的掛單不可信，鑑定格只收只提到一家鑑定公司的標題。
const GRADERS = /(?<![A-Za-z])(PSA|BGS|CGC|SGC|TAG|ACE|CSG|ARS)(?![A-Za-z])/gi;
const onlyGrader = (title, want) => { const found = new Set([...title.matchAll(GRADERS)].map(m => m[1].toUpperCase())); return found.size === 1 && found.has(want); };
// 英文版卡號查到的日、韓、中文等其他語言版本另有行情，排除；用日版卡號查的卡（jp）反過來只收日文版。
const JAPANESE = /japanese|japan|日本|日版|(?<![A-Za-z0-9])(?:jpn|jp)(?![A-Za-z0-9])/i;
const OTHER_LANG = /korean|chinese|portuguese|german|french|italian|spanish|thai|indonesian|한국|(?<![A-Za-z0-9])(?:ita|kor|ger|pt)(?![A-Za-z0-9])/i;
const languageFits = (title, japanese) => !OTHER_LANG.test(title) && JAPANESE.test(title) === Boolean(japanese);
// 卡號沒有分母時（例 161）eBay 會混進別的卡（Honchkrow V 161），所以標題還要有卡名的第一個字（整個字，Mew 不算 Mewtwo）。
const nameWord = name => { const first = cleanName(name).split(' ')[0] || ''; return first.length >= 3 ? new RegExp(`(?<![\\p{L}\\p{N}])${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'iu') : null; };
// 卡名沒有的後綴（VMAX、VSTAR、GX）出現在標題，就是別張卡（「Blastoise」查到「Blastoise VMAX … 2/102」金卡）。
// 不收 EX、V：EX 也是品相 Excellent 的縮寫，V 太短容易誤判。
const SUFFIXES = /(?<![A-Za-z0-9])(VMAX|VSTAR|GX)(?![A-Za-z0-9])/gi;
const sameSuffixes = (title, name) => { const own = new Set([...cleanName(name).matchAll(SUFFIXES)].map(m => m[1].toUpperCase())); return [...title.matchAll(SUFFIXES)].every(m => own.has(m[1].toUpperCase())); };
const PSA10 = /(?<![A-Za-z0-9])PSA\s*(?:GEM\s*(?:MINT|MT)\s*)?10(?![\d.])/i;
const BGS10 = /(?<![A-Za-z0-9])BGS\s*(?:(?:PRISTINE|BLACK\s*LABEL)\s*){0,2}10(?![\d.])/i;
const BLACK_LABEL = /black\s*label/i;
// 「PSA 9 ENGLISH (PSA 10 …」這類標題提到不只一個分數，分數全部是 10 才算。
const GRADE_NUMBERS = /(?<![A-Za-z])(?:PSA|BGS)\s*(?:GEM\s*(?:MINT|MT)\s*|(?:PRISTINE|BLACK\s*LABEL)\s*){0,2}(\d+(?:\.\d)?)/gi;
const allTen = title => [...title.matchAll(GRADE_NUMBERS)].every(m => m[1] === '10');

// 一張卡查 3 次：鑑定、裸卡 Near Mint or Better、裸卡 Lightly Played。
// 鑑定先限定 PSA／BGS 的 10 分再用標題分格：不先篩分數時，最便宜的 200 筆會被 7～9 分佔滿，實測 PSA 10 排不進來。
export function ebayTierQueries(query) {
  const base = { q: query.params.q, category_ids: EBAY_SINGLE_CARD_CATEGORY, sort: 'price' };
  const raw = condition => ({ ...base, filter: 'buyingOptions:{FIXED_PRICE},conditionIds:{4000}', aspect_filter: `categoryId:${EBAY_SINGLE_CARD_CATEGORY},Card Condition:{${condition}}`, limit: '100' });
  return [
    { tiers: ['psa10', 'bgs10'], params: { ...base, filter: 'buyingOptions:{FIXED_PRICE},conditionIds:{2750}', aspect_filter: `categoryId:${EBAY_SINGLE_CARD_CATEGORY},Professional Grader:{Professional Sports Authenticator (PSA)|Beckett Grading Services (BGS)},Grade:{10}`, limit: '200' } },
    { tiers: ['nm'], params: raw('Near Mint or Better') },
    { tiers: ['lp'], params: raw('Lightly Played (Excellent)') }
  ];
}

// 賣家填的鑑定欄位不可全信（PSA10 篩選曾出現標題寫 PSA 8），標題要再核對分數。只刪不重排。
export function pickTier(body, number, { altArt = false, tier, name = '', japanese = false } = {}) {
  const rows = Array.isArray(body?.itemSummaries) ? body.itemSummaries : [], named = nameWord(name);
  const fits = title => tier === 'psa10' ? PSA10.test(title) && onlyGrader(title, 'PSA') && allTen(title) : tier === 'bgs10' ? BGS10.test(title) && onlyGrader(title, 'BGS') && allTen(title) : !isGraded(title);
  return rows.filter(item => {
    const title = String(item?.title ?? '');
    return titleHasNumber(title, number) && (!named || (named.test(title) && sameSuffixes(title, name))) && isAltArt(title) === Boolean(altArt) && !JUNK.test(title) && languageFits(title, japanese) && fits(title);
  }).map(item => { const row = summarizeListing(item); return row && tier === 'bgs10' && BLACK_LABEL.test(row.title) ? { ...row, blackLabel: true } : row; }).filter(Boolean).slice(0, EBAY_TIER_ITEMS);
}

const taipeiDay = ms => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);

// shortcut: token、快取、每日計數都只在記憶體，行程重啟會歸零（正式站的 Worker 另把計數寫進 KV），所以上限設得低於官方額度。
export function createEbayListings({ clientId, clientSecret, fetchFn, now = () => Date.now(), dailyLimit = EBAY_DAILY_LOOKUPS, maxEntries = 500, ttlMs = EBAY_TTL_MS }) {
  const caches = new Map();
  let day = '', used = 0, token = null, tokenPending = null;
  const enabled = Boolean(clientId && clientSecret);

  async function getToken() {
    if (token && token.expiresAt - 60000 > now()) return token.value;
    tokenPending ??= (async () => {
      const response = await fetchFn(EBAY_TOKEN_URL, {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope'
      });
      if (!response.ok) throw new Error(`EBAY_TOKEN_${response.status}`);
      const body = await response.json();
      if (typeof body?.access_token !== 'string' || !(Number(body.expires_in) > 0)) throw new Error('EBAY_TOKEN_INVALID');
      token = { value: body.access_token, expiresAt: now() + Number(body.expires_in) * 1000 };
      return token.value;
    })().finally(() => { tokenPending = null; });
    return tokenPending;
  }

  async function search(query) {
    const auth = await getToken();
    const response = await fetchFn(`${EBAY_SEARCH_URL}?${new URLSearchParams(query.params)}`, {
      signal: AbortSignal.timeout(10000), headers: { Authorization: `Bearer ${auth}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US', Accept: 'application/json' }
    });
    if (!response.ok) throw new Error(`EBAY_SEARCH_${response.status}`);
    return pickListings(await response.json(), query.number, { altArt: query.altArt });
  }

  return async function lookup(input) {
    const query = ebayQuery(input);
    if (!query) return { status: 'unsupported', enabled, limited: false, items: [] };
    if (!enabled) return { status: 'not-configured', enabled: false, limited: false, items: [] };
    let cache = caches.get(query.key);
    const fresh = cache?.peek() && cache.peek().expiresAt > now();
    const today = taipeiDay(now());
    if (today !== day) { day = today; used = 0; }
    if (!fresh && used >= dailyLimit) return { status: 'limited', enabled: true, limited: true, items: [] };
    if (!cache) {
      if (caches.size >= maxEntries) caches.delete(caches.keys().next().value);
      cache = createBoundedSnapshotCache({ ttlMs, maxStaleMs: 0, now });
      caches.set(query.key, cache);
    }
    const { data } = await cache.get(async () => { used++; return search(query); });
    return { status: data.length ? 'ok' : 'no-match', enabled: true, limited: false, items: data };
  };
}
