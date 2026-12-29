// Node 與 Cloudflare Worker 共用的無 Node 依賴核心純函式與常數（零 node:*、零 Buffer、零 AsyncLocalStorage）。
import fallbackCatalogData from '../data/catalog.json' with { type: 'json' };
import seriesZhData from '../data/series-zh.json' with { type: 'json' };
import tcgdexEnSetMapData from '../data/tcgdex-en-set-map.json' with { type: 'json' };

import { auditCatalogLinks, chunkCardIds, imageSourceOf, summarizeImageHealth } from './backend-reliability.mjs';
import { CATALOG_BASELINE_REGISTRY, aggregateCatalogBaselines } from './catalog-baseline.mjs';
import {
  rarityCanonicalCode as normalizeRarityCanonicalCode,
  rarityDefinition as normalizeRarityDefinition,
  rarityDisplayLabel as normalizeRarityDisplayLabel,
  rarityRank as normalizeRarityRank,
  rarityToken as normalizeRarityToken,
  weissEnToJpNumber
} from './normalize.mjs';
import { normalizeProduct } from './products.mjs';
import { anniversaryTerms, postgrestLike } from './search-query.mjs';
import { imageRightsAllowDisplay } from './source-policy.mjs';
import { SECOND_DB_GAMES, dbForGame, dbForId } from './supabase-client.mjs';
import { tcgdexLookupForPrinting } from './tcgdex-pricing.mjs';

export const SHORT_CACHE = Object.freeze({ 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' });
export const UPSTREAM_ERROR = 'UPSTREAM_UNAVAILABLE';

export const FX_CACHE_MS = 24 * 60 * 60 * 1000;
export const FX_JUMP_LIMIT = 0.05;
export const FX_JUMP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const MARKET_CACHE_MS = 5 * 60 * 1000;

// 官網只讓自家網站載入（Cross-Origin-Resource-Policy: same-site）的 Bandai 官方卡圖：經 /api/images/onepiece 轉送、不轉存。
// 主機 → 允許的路徑開頭；UNION ARENA 於 2026-11-25 加入（首頁大獎與卡牆的 UA 卡圖原本全部被瀏覽器擋下）。
export const PROXIED_IMAGE_PATHS = new Map([
  ['asia-tc.onepiece-cardgame.com', '/images/cardlist/card/'],
  ['asia-en.onepiece-cardgame.com', '/images/cardlist/card/'],
  // 美版（en.）同樣是 CORP same-site：首頁「最新」亞洲英文版系列的縮圖會用到（2026-12-08 破圖）。
  ['en.onepiece-cardgame.com', '/images/cardlist/card/'],
  ['www.unionarena-tcg.com', ['/jp/images/cardlist/card/', '/tc/images/cardlist/card/', '/en/images/cardlist/card/']]
]);
export const ONEPIECE_IMAGE_HOSTS = new Set(PROXIED_IMAGE_PATHS.keys());
export const ONEPIECE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const ONEPIECE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/avif', 'image/gif']);

export const BROWSE_CACHE_MS = 5 * 60 * 1000;
export const BROWSE_PAGE_MAX = 100;
export const BROWSE_SERIES_FALLBACK_MAX = 3000;
export const BROWSE_CARD_SELECT = 'id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,metadata,source,providerId:provider_id,createdAt:created_at,updatedAt:updated_at';
export const BROWSE_PRINTING_SELECT = 'id,cardId:card_id,seriesId:series_id,region,language,localSetCode:local_set_code,localCardNumber:local_card_number,rarity,rarityCode:rarity_code,rarityLabel:rarity_label,imageUrl:image_url,sourceUrl:source_url,source,providerId:provider_id,releaseDate:release_date,imageRehostRequired:image_rehost_required,imageRightsStatus:image_rights_status,imageLicenseExpiresAt:image_license_expires_at,metadata,createdAt:created_at,updatedAt:updated_at';
export const BROWSE_IMAGE_SELECT = 'id,cardId:card_id,language,source,imageUrl:image_url,sourceUrl:source_url,isPrimary:is_primary,fetchedAt:fetched_at,imageRightsStatus:image_rights_status,imageLicenseExpiresAt:image_license_expires_at';
export const BROWSE_RARITY_FORMAT = /^[\p{L}\p{N}\p{M}\p{S}\p{P}\p{Zs}]{1,64}$/u;
export const BROWSE_PRICE_SORTS = new Set(['price-asc', 'price-desc']);

export const DB_NEAR_LIMIT_BYTES = 430 * 1024 * 1024;
export const SEARCH_PATTERNS_MAX = 12;
export const SEARCH_SERIES_IDS_MAX = 50;
export const SEARCH_CANDIDATE_LIMIT = 100;
export const SEARCH_RESULT_LIMIT = 40;
export const SEARCH_PAGE_MAX = 100;
export const PRICE_HISTORY_DAYS = 180;
export const PRICE_HISTORY_IDS_MAX = 30;
export const HOME_EVENTS_PAST_DAYS = 45;
export const PRICE_MOVERS_DAYS = 14;
export const PRICE_MOVERS_MIN_EUR = 5;
export const HOT_CARDS_DAYS = 7;
export const HOT_CARDS_LIMIT = 12;
export const HOT_CARDS_MIN_OPENS = 3;

export const ALLOWED_PLATFORMS = ['卡拍拍', '露天拍賣', '蝦皮購物', '露天/蝦皮以外的台灣賣場', '其他'];
export const ALLOWED_CURRENCIES = ['TWD', 'USD', 'JPY', 'EUR'];
export const MAX_PRICE = 5000000;
export const PUBLIC_REPORT_SELECT = 'id,cardName:card_name,cardId:card_id,game,platform,currency,price,condition,note,tradedAt:traded_at,createdAt:created_at,status';

export const CATALOG_GAMES_PATH = '/tcg_games?select=id,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko&order=id';
export const CATALOG_SERIES_PATH = '/tcg_series?select=id,game:game_id,officialCode:official_code,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,region,language,releaseDate:release_date,aliases,sourceUrl:source_url,imageUrl:image_url,imageKind:image_kind,metadata&order=release_date.desc';

export const TCGDEX_EN_SET_MAP = tcgdexEnSetMapData.sets;
export const SERIES_ZH_ENTRIES = Object.freeze(Array.isArray(seriesZhData.entries) ? seriesZhData.entries : []);

export const getFallbackCatalogCopy = () => structuredClone(fallbackCatalogData);

const textEncoder = new TextEncoder();
export const utf8ByteLength = value => textEncoder.encode(String(value ?? '')).byteLength;

export const withTimeout = (promise, ms, message = 'TIMEOUT') => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(message)), ms);
  promise.then(
    value => { clearTimeout(timer); resolve(value); },
    error => { clearTimeout(timer); reject(error); }
  );
});

export const postgrestInList = values => `in.(${[...(values || [])].map(value => `"${String(value ?? '').replace(/["\\]/g, '')}"`).join(',')})`;

export const validCardId = id => {
  const value = String(id ?? '');
  return Boolean(value) && value.length <= 128 && /^[A-Za-z0-9._:@/+~-]+$/.test(value);
};

export const compareAscii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const compareIsoDesc = (a, b) => {
  const sa = String(a || '');
  const sb = String(b || '');
  return sa === sb ? 0 : sb > sa ? 1 : -1;
};

export const uniqueValues = (...groups) => [...new Set(groups.flat().filter(Boolean).map(String))];

export const normalizeSearch = s => String(s || '').toLocaleLowerCase().normalize('NFKC').replace(/[\s・·._:：'’"\-<>\[\]​-‍⁠﻿]/g, '');

export const EXTERNAL_QUERY_ALIASES = {
  '皮卡丘': { query: 'Pikachu', game: 'pokemon' },
  pikachu: { query: 'Pikachu', game: 'pokemon' },
  'ピカチュウ': { query: 'Pikachu', game: 'pokemon' },
  '피카츄': { query: 'Pikachu', game: 'pokemon' },
  '噴火龍': { query: 'Charizard', game: 'pokemon' },
  '喷火龙': { query: 'Charizard', game: 'pokemon' },
  charizard: { query: 'Charizard', game: 'pokemon' },
  'リザードン': { query: 'Charizard', game: 'pokemon' },
  '리자몽': { query: 'Charizard', game: 'pokemon' },
  '超夢': { query: 'Mewtwo', game: 'pokemon' },
  '超梦': { query: 'Mewtwo', game: 'pokemon' },
  mewtwo: { query: 'Mewtwo', game: 'pokemon' },
  'ミュウツー': { query: 'Mewtwo', game: 'pokemon' },
  '뮤츠': { query: 'Mewtwo', game: 'pokemon' },
  '夢幻': { query: 'Mew', game: 'pokemon' },
  '梦幻': { query: 'Mew', game: 'pokemon' },
  mew: { query: 'Mew', game: 'pokemon' },
  'ミュウ': { query: 'Mew', game: 'pokemon' },
  '뮤': { query: 'Mew', game: 'pokemon' },
  '魯夫': { query: 'Luffy', game: 'one-piece' },
  '路飛': { query: 'Luffy', game: 'one-piece' },
  '路飞': { query: 'Luffy', game: 'one-piece' }
};

export const externalAliasIndex = new Map(Object.entries(EXTERNAL_QUERY_ALIASES).map(([alias, value]) => [normalizeSearch(alias), value]));

export function onePieceImageTarget(value) {
  try {
    const raw = String(value || '');
    if (!raw || raw.length > 512 || /[\u0000-\u001f\u007f\\]/.test(raw)) return null;
    const target = new URL(raw);
    if (target.protocol !== 'https:' || target.port || target.username || target.password || !ONEPIECE_IMAGE_HOSTS.has(target.hostname)) return null;
    if (/%2e|%2f|%5c|%00|\\/i.test(target.pathname)) return null;
    const decoded = decodeURIComponent(target.pathname);
    if (decoded.includes('..') || /[\u0000-\u001f\u007f\\]/.test(decoded)) return null;
    if (![].concat(PROXIED_IMAGE_PATHS.get(target.hostname)).some(prefix => decoded.startsWith(prefix)) || !/\.(?:png|jpe?g|webp)$/i.test(decoded)) return null;
    target.hash = '';
    return target;
  } catch {
    return null;
  }
}

/** 串流讀取圖片回應並在超出 maxBytes 時立即中止，只回傳 Uint8Array（不依賴 Node Buffer）。 */
export async function readBoundedBytes(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const body = new Uint8Array(await response.arrayBuffer());
    if (body.byteLength > maxBytes) throw Object.assign(new Error('IMAGE_TOO_LARGE'), { code: 'IMAGE_TOO_LARGE' });
    return body;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += chunk.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Object.assign(new Error('IMAGE_TOO_LARGE'), { code: 'IMAGE_TOO_LARGE' });
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export function providerStatusFromEnv(env = {}) {
  return {
    ygoprodeck: { enabled: true, capability: '免費遊戲王卡片資料與各版本 set price 參考價（24 小時快取；圖片需自行保存）' },
    kapaipai: { enabled: false, capability: '等待公開頁面結構與存取方式確認' },
    snkrdunk: { enabled: false, capability: '站上不連線；站長另外收集的賣家開價由 KV 提供（ADR 0068，未取得授權）' },
    yuyutei: { enabled: Boolean(env?.SCRAPE_SECRET), capability: '遊々亭買取行情；建議每日排程一次' },
    reportsDb: { enabled: Boolean(env?.SUPABASE_URL && env?.SUPABASE_SERVICE_KEY), capability: 'Supabase：回報、多語名稱、日版行情、匯率' }
  };
}

export const storageStatus = report => {
  const bytes = Number(report?.databaseBytes);
  return !Number.isFinite(bytes) ? 'unknown' : bytes >= DB_NEAR_LIMIT_BYTES ? 'near-limit' : 'ok';
};

export function fxJump(previous, next) {
  for (const currency of ['JPY', 'USD', 'EUR']) {
    const before = Number(previous?.[currency]);
    const after = Number(next?.[currency]);
    if (before > 0 && after > 0 && Math.abs(after / before - 1) > FX_JUMP_LIMIT) return currency;
  }
  return null;
}

export function amountToTwd(amount, currency, fx) {
  const value = Number(amount);
  const rate = Number(fx?.rates?.[currency]);
  return Number.isFinite(value) && Number.isFinite(rate) ? Math.round(value * rate) : null;
}

export function normalizeBrowseRegion(value) {
  const region = String(value || '').trim().toUpperCase();
  return !region || region === 'ALL' ? null : region;
}

export function normalizeBrowseRarity(value) {
  const rarity = String(value || '').trim();
  return !rarity || rarity.toLowerCase() === 'all' ? null : rarity;
}

export function normalizeBrowseSort(value, game = null) {
  const sort = String(value || 'number-asc').trim().toLowerCase();
  return new Set(['number-asc', 'number-desc', 'release-asc', 'release-desc', 'rarity-asc', 'rarity-desc', 'name-asc', 'name-desc']).has(sort)
    || (game === 'pokemon' && BROWSE_PRICE_SORTS.has(sort))
    ? sort
    : 'number-asc';
}

export function rarityRankingToken(value) {
  return normalizeRarityToken(value);
}

export function rarityDefinition(game) {
  return normalizeRarityDefinition(game);
}

export function rarityCanonicalCode(game, value) {
  return normalizeRarityCanonicalCode(game, value);
}

export function rarityCanonicalToken(game, value) {
  return rarityRankingToken(rarityCanonicalCode(game, value));
}

export function rarityDisplayLabel(game, value) {
  return normalizeRarityDisplayLabel(game, value);
}

export function browseRarityRank(game, value) {
  return normalizeRarityRank(game, rarityDefinition(game)?.rankAs?.[value] ?? value);
}

export function browseValues(card, printings, key) {
  const values = [];
  if (key === 'rarity') {
    values.push(
      rarityCanonicalCode(card?.game, card?.rarity),
      ...(printings || []).flatMap(p => [p.rarity, p.rarityCode, p.rarityLabel]).map(value => rarityCanonicalCode(card?.game, value))
    );
  }
  if (key === 'region') values.push(card?.region, ...(printings || []).map(p => p.region));
  if (key === 'language') values.push(card?.language, ...(printings || []).map(p => p.language));
  return uniqueValues(values);
}

export function browseHasUsableImage(row) {
  return Boolean(row?.imageUrl && row.imageRehostRequired !== true && imageRightsAllowDisplay(row.imageRightsStatus, row.imageLicenseExpiresAt, imageSourceOf(row)));
}

/**
 * 寶可夢台版卡借用的日版圖，和自己的圖分開送（ADR 0078）：從 images／printings 拿掉，改放 fallbackImageUrls 並標 JP。
 * 只讀 imageUrl 的畫面（熱門卡、搜尋建議、相關卡、收藏縮圖、分享圖）沒有地方放標示，因此不會拿到它。
 */
export function separateBorrowedArt(card) {
  const printings = card?.printings || [];
  if (card?.game !== 'pokemon' || !printings.length || printings.some(p => p.region !== 'TW')) return card;
  const isJp = image => imageRegion(image) === 'JP' || imageRegion({ imageUrl: image?.imageUrl }) === 'JP';
  const isJpPrinting = p => imageRegion({ imageUrl: p.imageUrl }) === 'JP';
  const images = card.images || [];
  const borrowed = [...images.filter(isJp), ...printings.filter(isJpPrinting)];
  if (!borrowed.length) return card;
  const result = {
    ...card,
    printings: printings.map(p => (isJpPrinting(p) ? { ...p, imageUrl: null } : p)),
    images: images.filter(image => !isJp(image))
  };
  addFallbackImages(result, borrowed.filter(browseHasUsableImage).map(row => ({ url: row.imageUrl, region: 'JP' })), { first: true });
  return result;
}

/** 併入備用圖並依網址去重，最多 3 張；有地區資訊時附上平行陣列 fallbackImageRegions。 */
function addFallbackImages(card, entries, { first = false } = {}) {
  const current = (card.fallbackImageUrls || []).map((url, index) => ({ url, region: card.fallbackImageRegions?.[index] || null }));
  const byUrl = new Map();
  for (const item of first ? [...entries, ...current] : [...current, ...entries]) {
    const known = byUrl.get(item.url);
    if (!known) byUrl.set(item.url, { ...item });
    else if (!known.region) known.region = item.region;
  }
  const list = [...byUrl.values()].slice(0, 3);
  if (!list.length) return;
  card.fallbackImageUrls = list.map(item => item.url);
  if (list.some(item => item.region)) card.fallbackImageRegions = list.map(item => item.region || null);
}

/** 主圖欄位。台版卡借用日版圖時，連同改過的 images、printings 與備用圖一起回傳，呼叫端要展開在最後。 */
export function cardImageFields(card, printings) {
  const source = { game: card?.game, images: card?.images, printings };
  const own = separateBorrowedArt(source);
  if (own === source) return mainImageFields(card, printings);
  const { game, ...fields } = own;
  return { ...mainImageFields(own, own.printings), ...fields };
}

function mainImageFields(card, printings) {
  const image = (card?.images || []).find(browseHasUsableImage);
  const imageFields = image
    ? { imageUrl: image.imageUrl, imageSource: image.source, imageRightsStatus: image.imageRightsStatus, imageLicenseExpiresAt: image.imageLicenseExpiresAt || null }
    : null;
  // 遊戲王官方印刷圖常出現 Coming Soon 佔位，有可用快取圖時優先採用。
  if (card?.game === 'yugioh' && imageFields) return imageFields;
  const printing = (printings || []).find(p => p.imageUrl && !p.imageRehostRequired);
  if (printing) return { imageUrl: printing.imageUrl };
  return imageFields || { imageUrl: null };
}

export const REGION_PRIORITY = { JP: 0, TW: 1, US: 2, KR: 3, ASIA: 4 };

export function comparePrintings(a, b) {
  return (REGION_PRIORITY[a?.region] ?? 9) - (REGION_PRIORITY[b?.region] ?? 9)
    || Number(Boolean(b?.imageUrl && !b?.imageRehostRequired)) - Number(Boolean(a?.imageUrl && !a?.imageRehostRequired))
    || compareIsoDesc(a?.releaseDate, b?.releaseDate);
}

export function buildPrintingIndex(rows = []) {
  const byCard = new Map();
  for (const printing of rows) {
    const list = byCard.get(printing.cardId) || [];
    list.push(printing);
    byCard.set(printing.cardId, list);
  }
  for (const list of byCard.values()) list.sort(comparePrintings);
  return byCard;
}

const TCGPLAYER_IMAGE = /^https:\/\/product-images\.tcgplayer\.com\//i;

/** 從圖片／印刷／卡片紀錄的地區、語言、來源或明確的官方分區網址推得地區代碼（JP／TW／US／KR／CN／ASIA），判斷不到回 null。 */
export function imageRegion(record) {
  if (!record || typeof record !== 'object') return null;
  const direct = String(record.region || '').trim().toUpperCase();
  if (/^(JP|TW|US|KR|CN|ASIA)$/.test(direct)) return direct;
  const lang = String(record.language || '').trim().toLowerCase();
  if (lang) {
    if (lang.startsWith('ja')) return 'JP';
    if (lang === 'zh-tw' || lang === 'zh-hant' || lang.startsWith('zh-hant-tw') || lang.endsWith('-tw') || lang.endsWith('-hk')) return 'TW';
    if (lang === 'zh-cn' || lang === 'zh-hans' || lang.endsWith('-cn')) return 'CN';
    if (lang.startsWith('ko')) return 'KR';
    // TCGplayer 圖的語言欄不能當成美版：524 張日文卡圖曾被記成 en-US。改看它屬於哪一版的卡。
    if (lang.startsWith('en')) return TCGPLAYER_IMAGE.test(record.imageUrl || record.url || '') ? null : 'US';
  }
  const source = String(record.source || '').trim().toLowerCase();
  if (source.includes('official-jp') || source.endsWith('-ja') || source.endsWith('-jp')) return 'JP';
  if (source.includes('-tw-') || source.endsWith('-tw') || source.includes('zh-tw')) return 'TW';
  if (source.includes('pokemontcg') || source.endsWith('-en') || source.endsWith('-us')) return 'US';
  if (source.endsWith('-ko') || source.endsWith('-kr')) return 'KR';
  const url = String(record.imageUrl || record.url || '').trim();
  if (/^https:\/\/www\.pokemon-card\.com\//i.test(url) || /^https:\/\/assets\.tcgdex\.net\/ja\//i.test(url)) return 'JP';
  if (/^https:\/\/asia\.pokemon-card\.com\/tw\//i.test(url) || /^https:\/\/assets\.tcgdex\.net\/zh-tw\//i.test(url)) return 'TW';
  if (/^https:\/\/assets\.tcgdex\.net\/en\//i.test(url) || /^https:\/\/images\.(?:pokemontcg\.io|scrydex\.com)\//i.test(url)) return 'US';
  if (/^https:\/\/assets\.tcgdex\.net\/ko\//i.test(url)) return 'KR';
  return null;
}

/** 整理 browse_series_cards 回傳的 siblingImages（保留地區資訊並依網址去重）。 */
export function collectSiblingFallbacks(siblingImages) {
  const byGroup = new Map();
  for (const image of Array.isArray(siblingImages) ? siblingImages : []) {
    if (!browseHasUsableImage(image)) continue;
    const region = imageRegion(image);
    const list = byGroup.get(image.groupId) || [];
    const existing = list.find(item => item.url === image.imageUrl);
    if (!existing) list.push({ url: image.imageUrl, region });
    else if (!existing.region && region) existing.region = region;
    byGroup.set(image.groupId, list);
  }
  return byGroup;
}

/** 整理搜尋結果裡沒有顯示的同作品層兄弟卡備用圖（保留地區資訊並依網址去重，順序與版本優先順序相同）。 */
export function collectCardSiblingFallbacks(cards, includedCardIds) {
  const byGroup = new Map();
  for (const c of Array.isArray(cards) ? cards : []) {
    if (includedCardIds?.has?.(c.id)) continue;
    const fields = cardImageFields(c, c.printings);
    const url = fields.imageUrl || fields.fallbackImageUrls?.[0];
    if (!url) continue;
    const matchedImage = (c.images || []).find(img => img?.imageUrl === url);
    const matchedPrinting = (c.printings || []).find(p => p?.imageUrl === url);
    const region = (!fields.imageUrl && fields.fallbackImageRegions?.[0]) || imageRegion(matchedImage) || imageRegion(matchedPrinting) || imageRegion(c.printings?.[0]) || imageRegion({ ...c, imageUrl: url });
    const key = c.canonicalId || c.id;
    const list = byGroup.get(key) || [];
    const existing = list.find(item => item.url === url);
    if (!existing) list.push({ url, region });
    else if (!existing.region && region) existing.region = region;
    byGroup.set(key, list);
  }
  for (const list of byGroup.values()) list.sort((a, b) => (REGION_PRIORITY[a.region] ?? 9) - (REGION_PRIORITY[b.region] ?? 9));
  return byGroup;
}

/** 將同作品層備用圖寫到卡片上：維持 fallbackImageUrls 字串陣列相容性，並在有地區資訊時附上平行陣列 fallbackImageRegions。 */
export function applySiblingFallbacks(card, siblingMap) {
  // 其他遊戲的同作品組包含異圖卡（-p1、-r1），不能互借；寶可夢同組是同一張插圖
  if (card?.game !== 'pokemon' || !siblingMap) return;
  const entries = siblingMap.get(card.canonicalId || card.id);
  if (!entries?.length) return;
  addFallbackImages(card, entries.map(item => (typeof item === 'string' ? { url: item, region: null } : item)));
}

export function hydrateBrowseCard(row, printingByCard, imageByCard) {
  const card = separateBorrowedArt({ ...row, printings: printingByCard.get(row.id) || [], images: imageByCard?.get(row.id) || [] });
  const { printings, images } = card;
  const image = images.find(browseHasUsableImage) || printings.find(browseHasUsableImage);
  const safePrintings = printings.map(printing => (browseHasUsableImage(printing) ? printing : { ...printing, imageUrl: null }));
  return {
    ...card,
    printings: safePrintings,
    images: images.map(item => (browseHasUsableImage(item) ? item : { ...item, imageUrl: null })),
    region: printings[0]?.region || card.region || null,
    language: printings[0]?.language || card.language || null,
    imageUrl: image?.imageUrl || null,
    imageSource: image?.source || null,
    imageRightsStatus: image?.imageRightsStatus || null
  };
}

const BROWSE_LOCALE = 'en-US';
export const browseNumberCollator = new Intl.Collator(BROWSE_LOCALE, { numeric: true, sensitivity: 'base' });
export const browseIdCollator = new Intl.Collator(BROWSE_LOCALE);
export const browseNameCollator = new Intl.Collator(BROWSE_LOCALE, { sensitivity: 'base' });

const notPrinted = card => card?.metadata?.numberStatus === 'not-printed';

export function buildBrowseFacets(rows, printingByCard) {
  const facets = { rarity: {}, region: {}, language: {} };
  const rarityLabels = {};
  const grouped = new Map();
  for (const card of rows) {
    const identity = String(card?.canonicalId || card?.id || '');
    if (!identity) continue;
    const current = grouped.get(identity) || { cards: [] };
    current.cards.push(card);
    grouped.set(identity, current);
  }
  for (const { cards } of grouped.values()) {
    for (const key of Object.keys(facets)) {
      const values = new Set(cards.flatMap(card => browseValues(card, printingByCard.get(card.id) || [], key)));
      if (!values.size) values.add('unknown');
      for (const value of new Set(values)) {
        facets[key][value] = (facets[key][value] || 0) + 1;
        if (key === 'rarity' && value !== 'unknown') rarityLabels[value] = rarityDisplayLabel(cards[0]?.game, value);
      }
    }
  }
  return { ...facets, rarityLabels };
}

export function filterBrowseCards(rows, { region = null, seriesId = null, printingByCard = new Map() } = {}) {
  const regionToken = region ? String(region).toUpperCase() : null;
  return rows.filter(card => {
    const printings = printingByCard.get(card.id) || [];
    if (seriesId && card.seriesId !== seriesId && !printings.some(printing => printing.seriesId === seriesId)) return false;
    if (regionToken && !browseValues(card, printings, 'region').some(value => String(value).toUpperCase() === regionToken)) return false;
    return true;
  });
}

function filterBrowseByRarity(baseMatching, rarity, printingByCard) {
  if (!rarity) return baseMatching;
  const rarityTokenByGame = new Map();
  return baseMatching.filter(card => {
    const game = card?.game;
    let targetToken = rarityTokenByGame.get(game);
    if (targetToken === undefined) {
      targetToken = rarityCanonicalToken(game, rarity);
      rarityTokenByGame.set(game, targetToken);
    }
    if (!targetToken) return true;
    const printings = printingByCard.get(card.id) || [];
    return browseValues(card, printings, 'rarity').some(value => rarityCanonicalToken(game, value) === targetToken);
  });
}

/** 遊戲王單一系列的卡牆顯示哪一個印刷：和 index.html 的 wallPrinting 同一套規則，排序才會和畫面上的卡號、稀有度一致。 */
export function seriesWallPrinting(card, printings, { seriesId, region = null } = {}) {
  const wanted = region ? String(region).toUpperCase() : null;
  const best = list => list.find(p => p.localCardNumber) || list[0];
  const inSeries = p => seriesId && p.seriesId === seriesId;
  const own = printings.filter(p => p.region === (wanted || printings[0]?.region || card?.region));
  return best(own.filter(inSeries)) || (!wanted && best(printings.filter(inSeries))) || best(own) || (!wanted && best(printings)) || null;
}

function sortBrowseCards(filtered, { sort = 'number-asc', printingByCard = new Map(), priceByCard = null, seriesId = null, region = null } = {}) {
  const isRaritySort = sort === 'rarity-asc' || sort === 'rarity-desc';
  const isReleaseSort = sort === 'release-asc' || sort === 'release-desc';
  const isNameSort = sort === 'name-asc' || sort === 'name-desc';
  const isPriceSort = BROWSE_PRICE_SORTS.has(sort);
  const rarityDir = sort.endsWith('desc') ? 'desc' : 'asc';

  const keyed = filtered.map((card, idx) => {
    const printings = printingByCard.get(card.id) || [];
    const num = String(card?.officialCardNumber || printings.find(p => p.localCardNumber)?.localCardNumber || '');
    const item = { card, idx, num, unnumbered: 0, notPrinted: notPrinted(card), id: String(card.id) };
    // 遊戲王的 officialCardNumber 是 8 位密碼；單一系列照卡牆顯示的印製卡號與稀有度排，沒有印製卡號的一律排最後
    const wallShown = card?.game === 'yugioh' ? seriesWallPrinting(card, printings, { seriesId, region }) : null;
    const shown = seriesId && card?.game === 'yugioh' ? wallShown : null;
    if (shown?.localCardNumber) item.num = String(shown.localCardNumber);
    else if (seriesId && card?.game === 'yugioh') item.unnumbered = 1;
    if (isPriceSort) item.price = priceByCard?.get(card.id);
    if (isReleaseSort) item.rel = String(printings.map(p => p.releaseDate).filter(Boolean).sort().at(-1) || card?.releaseDate || '');
    if (isRaritySort) {
      const multiRegion = Boolean(wallShown && printings.some(p => p.region !== wallShown.region));
      const rawRarity = multiRegion ? (wallShown.rarity || '') : (wallShown?.rarity || browseValues(card, printings, 'rarity')[0] || '');
      const firstRarity = rawRarity ? rarityCanonicalCode(card.game, rawRarity) : '';
      item.rarityRank = browseRarityRank(card?.game, firstRarity);
      item.rarityText = String(firstRarity || '');
      // 航海王、七龍珠的異圖（id 結尾 -p1、-p2…）沿用原卡稀有度代碼，但更難抽：同級時異圖排在原卡前面
      item.parallel = /-p\d+$/.test(item.id) ? 1 : 0;
    }
    if (isNameSort) item.name = String(card.nameZh || card.nameEn || card.nameJa || card.id);
    return item;
  });

  const cmpNumber = (a, b, direction = 1) =>
    (a.unnumbered - b.unnumbered)
    || direction * (browseNumberCollator.compare(a.num, b.num)
      || (a.notPrinted && b.notPrinted ? a.idx - b.idx : 0)
      || browseIdCollator.compare(a.id, b.id));

  keyed.sort((a, b) => {
    if (sort === 'number-desc') return cmpNumber(a, b, -1);
    if (isPriceSort) {
      const pa = a.price;
      const pb = b.price;
      if ((pa == null) !== (pb == null)) return pa == null ? 1 : -1;
      if (pa != null && pa !== pb) return sort === 'price-desc' ? pb - pa : pa - pb;
      return cmpNumber(a, b);
    }
    if (isReleaseSort) {
      const direction = sort === 'release-desc' ? -1 : 1;
      return direction * browseIdCollator.compare(a.rel, b.rel) || cmpNumber(a, b, direction);
    }
    if (isRaritySort) {
      const ar = a.rarityRank;
      const br = b.rarityRank;
      let cmp;
      if (ar === Number.MAX_SAFE_INTEGER || br === Number.MAX_SAFE_INTEGER) {
        cmp = ar !== br ? (ar === Number.MAX_SAFE_INTEGER ? 1 : -1) : browseNumberCollator.compare(a.rarityText, b.rarityText);
      } else if (ar !== br) {
        cmp = rarityDir === 'desc' ? ar - br : br - ar;
      } else {
        cmp = browseNumberCollator.compare(a.rarityText, b.rarityText);
      }
      return cmp || (rarityDir === 'desc' ? b.parallel - a.parallel : a.parallel - b.parallel) || cmpNumber(a, b);
    }
    if (isNameSort) {
      const value = browseNameCollator.compare(a.name, b.name) || cmpNumber(a, b);
      return sort === 'name-desc' ? -value : value;
    }
    return cmpNumber(a, b);
  });

  return keyed.map(({ card }) => card);
}

/** 預先過濾與排序系列卡片，供大型系列分頁快取安全重用已排序清單而免重複排序。 */
export function prepareBrowseSeriesSorted(rows, {
  region = null,
  rarity = null,
  seriesId = null,
  sort = 'number-asc',
  printingByCard = new Map(),
  priceByCard = null
} = {}) {
  const baseMatching = filterBrowseCards(rows, { region, seriesId, printingByCard });
  const filtered = filterBrowseByRarity(baseMatching, rarity, printingByCard);
  return sortBrowseCards(filtered, { sort, printingByCard, priceByCard, seriesId, region });
}

/**
 * 系列／目錄瀏覽分頁（Schwartzian transform 預計算排序鍵＋僅 hydrate 分頁切片＋支援快取好的 facets 與排序清單），
 * 在大型系列下維持與原本完全一致的排序／計數結果並壓低單次請求 CPU 消耗。
 */
export function buildBrowsePage(rows, {
  region = null,
  rarity = null,
  seriesId = null,
  sort = 'number-asc',
  limit = 60,
  offset = 0,
  printingByCard = new Map(),
  imageByCard = new Map(),
  facetStatus = 'complete',
  priceByCard = null,
  precomputedFacets = null,
  precomputedSorted = null,
  siblingUrls = null
} = {}) {
  const hasSorted = Array.isArray(precomputedSorted);
  const baseMatching = !precomputedFacets || !hasSorted
    ? filterBrowseCards(rows, { region, seriesId, printingByCard })
    : null;
  const sortedCards = hasSorted
    ? precomputedSorted
    : sortBrowseCards(filterBrowseByRarity(baseMatching, rarity, printingByCard), { sort, printingByCard, priceByCard, seriesId, region });

  const take = Math.min(Math.max(Number(limit) || 60, 1), BROWSE_PAGE_MAX);
  const skip = Math.max(Number(offset) || 0, 0);
  const page = sortedCards.slice(skip, skip + take).map(card => {
    const hydrated = hydrateBrowseCard(card, printingByCard, imageByCard);
    if (siblingUrls) applySiblingFallbacks(hydrated, siblingUrls);
    return hydrated;
  });

  const facets = precomputedFacets
    ? {
        rarity: { ...precomputedFacets.rarity },
        region: { ...precomputedFacets.region },
        language: { ...precomputedFacets.language },
        rarityLabels: { ...precomputedFacets.rarityLabels }
      }
    : buildBrowseFacets(baseMatching, printingByCard);

  return {
    data: page,
    total: sortedCards.length,
    hasMore: skip + page.length < sortedCards.length,
    facets,
    facetStatus,
    limit: take,
    offset: skip
  };
}

// 詳細頁的參考價照「打開的那個版本」取，和卡牆同一筆；合併後的代表卡 ID 可能是別的版本（例：日版卡的代表是台版）。
// 這個版本沒有價格時才借別版：日版優先，前端會註明是哪一版的價格。priced＝每個版本 { id, referencePrice? }。
export function detailPriceIds(data, id) {
  return [...new Set([id, ...(data.printings || []).map(p => p.cardId), data.id].filter(Boolean).map(String))];
}

export const isRetiredPriceVariant = variant => /^tcgapi-/i.test(String(variant || ''));

const PRICE_VARIANT_RANK = {
  normal: 0,
  holo: 1,
  reverse: 2,
  holofoil: 3,
  unlimited: 4,
  'unlimited-holofoil': 5,
  'tcgcsv-normal': 6,
  'tcgcsv-holofoil': 7,
  'tcgcsv-unlimited': 8,
  'tcgcsv-unlimited-holofoil': 9,
  'reverse-holofoil': 10,
  'tcgcsv-reverse-holofoil': 11
};

export function priceVariantRank(rawVariant) {
  const value = String(rawVariant || '');
  if (Object.hasOwn(PRICE_VARIANT_RANK, value)) return PRICE_VARIANT_RANK[value];
  return value === '' ? 13 : 12;
}

export function searchReferenceCardId(card, region = 'ALL') {
  if (!card) return null;
  const printings = Array.isArray(card.printings) ? card.printings : [];
  const wanted = region && String(region).toUpperCase() !== 'ALL' ? String(region).toUpperCase() : null;
  // 搜尋合組後 card.id 是作品代表，卡牆與詳情開啟的是 referencePrintingId 所屬的實體卡。
  const shown = card.referencePrintingId == null ? null : printings.find(p => String(p?.id ?? p?.cardId) === String(card.referencePrintingId));
  if (shown && (!wanted || String(shown.region).toUpperCase() === wanted)) return shown.cardId ? String(shown.cardId) : null;
  if (wanted) {
    const matched = printings.find(p => String(p?.region || '').toUpperCase() === wanted && p?.cardId);
    if (matched) return String(matched.cardId);
    return String(card.region || '').toUpperCase() === wanted && card.id ? String(card.id) : null;
  }
  if (card.id && printings.some(p => String(p?.cardId || '') === String(card.id))) return String(card.id);
  return printings[0]?.cardId ? String(printings[0].cardId) : (card.id ? String(card.id) : null);
}

export function applyVersionReferencePrices(data, id, priced) {
  const byId = new Map((priced || []).filter(row => row.referencePrice).map(row => [String(row.id), row.referencePrice]));
  const printings = data.printings || [];
  data.printings = printings.map(p => (byId.has(String(p.cardId)) ? { ...p, referencePrice: byId.get(String(p.cardId)) } : p));
  const ownId = String(id);
  if (!byId.has(ownId)) return data;
  const region = printings.find(p => String(p.cardId) === ownId)?.region || data.region || null;
  data.referencePrice = { ...byId.get(ownId), cardId: ownId, ...(region ? { region } : {}) };
  return data;
}

export function referencePriceFromRow(row) {
  const amount = Number(row?.amount);
  const date = String(row?.snapshot_date || '').slice(0, 10);
  const usd = row?.currency === 'USD';
  const rawVariant = String(row?.variant || '');
  if (!row?.card_id || isRetiredPriceVariant(rawVariant) || !Number.isFinite(amount) || amount <= 0 || !(row.currency === 'EUR' || usd) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const isTcgcsv = usd && /^tcgcsv-/i.test(rawVariant);
  return {
    amount,
    currency: row.currency,
    source: usd ? 'tcgplayer' : 'cardmarket',
    variant: isTcgcsv ? rawVariant.replace(/^tcgcsv-/i, '') : rawVariant,
    ...(isTcgcsv ? { rawVariant } : {}),
    observedAt: row.observed_at || `${date}T00:00:00.000Z`,
    snapshotDate: date
  };
}

export const REFERENCE_FLAT_PCT = 0.5;
export function referenceChange(price, prior) {
  const before = Number(prior?.amount);
  const date = String(prior?.snapshot_date || '').slice(0, 10);
  if (!price || !(before > 0) || prior.currency !== price.currency || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return {};
  const pct = (price.amount - before) / before * 100;
  return Number.isFinite(pct) ? { changePct: Math.abs(pct) < REFERENCE_FLAT_PCT ? 0 : Math.round(pct * 10) / 10, changeFrom: date, changeBase: before } : {};
}

export function databaseRelationQuery(table, select, cardIds) {
  const query = new URLSearchParams({ select, card_id: postgrestInList(cardIds), order: 'id.asc' });
  return `/${table}?${query}`;
}

export function databaseRelationQueryWithinLimit(table, select, cardIds, { supabaseUrl = '', maxBytes = 8 * 1024 } = {}) {
  const path = databaseRelationQuery(table, select, cardIds);
  const url = `${supabaseUrl || ''}/rest/v1${path}&limit=1000&offset=9999999999`;
  return utf8ByteLength(url) <= maxBytes;
}

export function chunkDatabaseRelationCardIds(table, select, cardIds, legacySelect = null, { batchSize = 100, supabaseUrl = '', maxBytes = 8 * 1024 } = {}) {
  const selects = [select, legacySelect].filter(Boolean);
  const batches = [];
  for (const sizedBatch of chunkCardIds(cardIds, batchSize)) {
    let batch = [];
    for (const cardId of sizedBatch) {
      const candidate = [...batch, cardId];
      const fits = selects.every(candidateSelect => databaseRelationQueryWithinLimit(table, candidateSelect, candidate, { supabaseUrl, maxBytes }));
      if (batch.length && !fits) {
        batches.push(batch);
        batch = [cardId];
      } else {
        batch = candidate;
      }
      if (!selects.every(candidateSelect => databaseRelationQueryWithinLimit(table, candidateSelect, batch, { supabaseUrl, maxBytes }))) {
        throw new Error('RELATION_QUERY_TOO_LARGE');
      }
    }
    if (batch.length) batches.push(batch);
  }
  return batches;
}

export function coverageMetric(covered, denominator, status = 'complete', details = {}) {
  const safeCovered = covered === null || covered === undefined ? null : Number.isFinite(Number(covered)) ? Number(covered) : null;
  const safeDenominator = denominator === null || denominator === undefined ? null : Number.isFinite(Number(denominator)) && Number(denominator) >= 0 ? Number(denominator) : null;
  const percent = safeCovered !== null && safeDenominator !== null && safeDenominator > 0 ? Math.round(safeCovered / safeDenominator * 10000) / 100 : null;
  return { covered: safeCovered, denominator: safeDenominator, percent, status, ...details };
}

export function coverageIso(value) {
  const time = Date.parse(String(value || ''));
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function coverageTimestamp(...groups) {
  const fallbackTimestamp = typeof groups.at(-1) === 'string' ? groups.pop() : null;
  const values = groups.flatMap(group => (Array.isArray(group) ? group : [])).flatMap(row => [row?.updatedAt, row?.fetchedAt]).map(coverageIso).filter(Boolean);
  if (!values.length && fallbackTimestamp) {
    const fallback = coverageIso(fallbackTimestamp);
    if (fallback) values.push(fallback);
  }
  values.sort();
  return {
    latest: values.at(-1) || null,
    oldest: values[0] || null,
    status: values.length ? 'observed' : 'unknown',
    field: values.length ? (fallbackTimestamp && !groups.some(group => Array.isArray(group) && group.some(row => row?.updatedAt || row?.fetchedAt)) ? 'catalog.updatedAt' : 'updated_at/fetched_at') : 'not-available'
  };
}

export function coverageFreshness(timestamp, now = Date.now()) {
  const time = Date.parse(String(timestamp || ''));
  if (!Number.isFinite(time)) return { status: 'unknown', observedAt: null, ageHours: null };
  const ageHours = Math.max(0, Math.round((now - time) / 3600000 * 10) / 10);
  return { status: ageHours <= 72 ? 'fresh' : 'stale', observedAt: new Date(time).toISOString(), ageHours };
}

export function compactCatalogBaseline(game) {
  const regions = (game?.regions || []).map(region => ({
    region: region.region,
    baseline: region.baseline,
    seriesCount: (region.series || []).length,
    acceptedSeriesCount: (region.series || []).filter(row => row?.accepted).length,
    quarantinedSeriesCount: (region.series || []).filter(row => row?.baseline?.evidenceStatus === 'quarantined').length,
    limitations: region.limitations || []
  }));
  return { ...(game?.baseline || { kind: 'unknown', value: null, status: 'unknown' }), regions, limitations: game?.limitations || [] };
}

export function catalogBaselineReport(series = []) {
  try {
    return { report: aggregateCatalogBaselines({ series }), error: null };
  } catch (error) {
    console.error('catalog baselines failed', error?.message || error);
    return { report: aggregateCatalogBaselines(), error: UPSTREAM_ERROR };
  }
}

export function attachCatalogBaselines(games, report) {
  const rows = new Map((report?.games || []).map(game => [game.gameId, game]));
  for (const [gameId, game] of Object.entries(games || {})) game.baseline = compactCatalogBaseline(rows.get(gameId));
  return games;
}

const COVERAGE_SAMPLE_LIMIT = 50;
export function createCoverageAccumulator() {
  return {
    cards: 0,
    displayableImages: 0,
    chineseNames: 0,
    rarities: 0,
    cardsWithImageUrls: 0,
    cardsWithSeries: 0,
    totalPrintings: 0,
    totalImages: 0,
    seriesIds: new Set(),
    cardSeries: new Set(),
    printingSeries: new Set(),
    sources: [new Set(), new Set(), new Set()],
    health: { urlRecords: 0, policyEligibleUrlRecords: 0, policyUnknownUrlRecords: 0, policyExcludedUrlRecords: 0, displayableCards: 0, cardCount: 0 },
    audit: {
      cards: 0,
      stableIdentityCards: 0,
      unkeyedCards: 0,
      cardsWithPrintings: 0,
      cardsWithImages: 0,
      printingReferences: 0,
      linkedPrintingReferences: 0,
      imageReferences: 0,
      linkedImageReferences: 0,
      orphanPrintings: 0,
      orphanImages: 0,
      crossGameReferences: 0,
      missingImages: { count: 0, sampleIds: [] },
      missingChineseNames: { count: 0, sampleIds: [] }
    },
    providerKeys: new Map(),
    missingDisplayable: { count: 0, sampleIds: [] },
    timestamp: { latest: null, oldest: null, raw: false }
  };
}

export function accumulateCoverage(acc, cards = [], printings = [], images = []) {
  const rows = Array.isArray(cards) ? cards : [];
  const cardIds = new Set(rows.map(card => card?.id).filter(Boolean));
  const selectedPrintings = (printings || []).filter(printing => cardIds.has(printing?.cardId));
  const selectedImages = (images || []).filter(image => cardIds.has(image?.cardId));
  const printingByCard = buildPrintingIndex(selectedPrintings);
  const imageByCard = new Map();
  for (const image of selectedImages) {
    const list = imageByCard.get(image.cardId) || [];
    list.push(image);
    imageByCard.set(image.cardId, list);
  }
  const cardHasImageUrl = card => Boolean((imageByCard.get(card.id) || []).some(image => image?.imageUrl) || (printingByCard.get(card.id) || []).some(printing => printing?.imageUrl) || card?.imageUrl);
  const cardHasUsableImage = card => Boolean((imageByCard.get(card.id) || []).some(browseHasUsableImage) || (printingByCard.get(card.id) || []).some(browseHasUsableImage) || (card?.imageUrl && imageRightsAllowDisplay(card.imageRightsStatus, card.imageLicenseExpiresAt, imageSourceOf(card))));
  // 與 SQL migration 20261202100000 一致：nameZh 與 nameJa 相同但來自台版卡表（zh-TW）仍算有中文名。
  const cardHasChineseName = card => {
    const zh = String(card?.nameZh || '').trim();
    return Boolean(zh) && (zh !== String(card?.nameJa || '').trim() || card?.metadata?.displayNameLanguage === 'zh-TW');
  };
  const cardHasRarity = card => browseValues(card, printingByCard.get(card.id) || [], 'rarity').length;
  const health = summarizeImageHealth({
    cards: rows,
    printings: selectedPrintings,
    images: selectedImages,
    isDisplayable: browseHasUsableImage,
    isPolicyEligible: row => imageRightsAllowDisplay(row?.imageRightsStatus, row?.imageLicenseExpiresAt, imageSourceOf(row))
  });
  const audit = auditCatalogLinks({ cards: rows, printings: selectedPrintings, images: selectedImages, providerKeys: acc.providerKeys });
  const missingDisplayable = rows.filter(card => !cardHasUsableImage(card));
  const timestamp = coverageTimestamp(rows, selectedPrintings, selectedImages);

  acc.cards += rows.length;
  acc.displayableImages += rows.length - missingDisplayable.length;
  acc.chineseNames += rows.filter(cardHasChineseName).length;
  acc.rarities += rows.filter(cardHasRarity).length;
  acc.cardsWithImageUrls += rows.filter(cardHasImageUrl).length;
  acc.cardsWithSeries += rows.filter(card => Boolean(card?.seriesId) || Boolean((printingByCard.get(card.id) || []).some(printing => printing?.seriesId))).length;
  acc.totalPrintings += selectedPrintings.length;
  acc.totalImages += selectedImages.length;

  for (const row of rows) {
    if (row?.seriesId) {
      acc.seriesIds.add(row.seriesId);
      acc.cardSeries.add(String(row.seriesId));
    }
    for (const key of [row?.source, row?.imageSource, row?.providerId, row?.provider]) if (key) acc.sources[0].add(String(key));
  }
  for (const printing of selectedPrintings) {
    if (printing?.seriesId) acc.seriesIds.add(printing.seriesId);
    const set = printing?.seriesId || printing?.localSetCode;
    if (set) acc.printingSeries.add(String(set));
    for (const key of [printing?.source, printing?.imageSource, printing?.providerId, printing?.provider]) if (key) acc.sources[1].add(String(key));
  }
  for (const image of selectedImages) {
    for (const key of [image?.source, image?.imageSource, image?.providerId, image?.provider]) if (key) acc.sources[2].add(String(key));
  }
  for (const key of Object.keys(acc.health)) acc.health[key] += health[key];
  for (const key of Object.keys(acc.audit)) if (typeof acc.audit[key] === 'number') acc.audit[key] += audit[key];
  for (const key of ['missingImages', 'missingChineseNames']) {
    acc.audit[key].count += audit[key].count;
    const room = COVERAGE_SAMPLE_LIMIT - acc.audit[key].sampleIds.length;
    if (room > 0) acc.audit[key].sampleIds.push(...audit[key].sampleIds.slice(0, room));
  }
  acc.missingDisplayable.count += missingDisplayable.length;
  {
    const room = COVERAGE_SAMPLE_LIMIT - acc.missingDisplayable.sampleIds.length;
    if (room > 0) acc.missingDisplayable.sampleIds.push(...missingDisplayable.slice(0, room).map(card => card.id));
  }
  if (timestamp.latest && (!acc.timestamp.latest || timestamp.latest > acc.timestamp.latest)) acc.timestamp.latest = timestamp.latest;
  if (timestamp.oldest && (!acc.timestamp.oldest || timestamp.oldest < acc.timestamp.oldest)) acc.timestamp.oldest = timestamp.oldest;
  if ([rows, selectedPrintings, selectedImages].some(group => group.some(row => row?.updatedAt || row?.fetchedAt))) acc.timestamp.raw = true;
  return acc;
}

export function finishCoverage(acc, gameId, options = {}) {
  const rowsLength = acc.cards;
  const imageHealth = { ...summarizeImageHealth(), ...acc.health };
  const stableIdentityCards = acc.audit.stableIdentityCards;
  const duplicateProviderKeys = [...acc.providerKeys.entries()].filter(([, ids]) => ids.length > 1).map(([key, ids]) => ({ key: key.replace('\u001f', ':'), cardIds: ids }));
  const linkAudit = {
    status: 'observed',
    cards: acc.audit.cards,
    stableIdentityCards,
    unkeyedCards: acc.audit.unkeyedCards,
    cardsWithPrintings: acc.audit.cardsWithPrintings,
    cardsWithImages: acc.audit.cardsWithImages,
    printingReferences: acc.audit.printingReferences,
    linkedPrintingReferences: acc.audit.linkedPrintingReferences,
    imageReferences: acc.audit.imageReferences,
    linkedImageReferences: acc.audit.linkedImageReferences,
    orphanPrintings: acc.audit.orphanPrintings,
    orphanImages: acc.audit.orphanImages,
    crossGameReferences: acc.audit.crossGameReferences,
    duplicateProviderKeys,
    missingImages: acc.audit.missingImages,
    missingChineseNames: acc.audit.missingChineseNames,
    complete: acc.audit.cards > 0 && stableIdentityCards === acc.audit.cards && acc.audit.orphanPrintings === 0 && acc.audit.orphanImages === 0 && acc.audit.crossGameReferences === 0
  };
  const fallbackText = typeof options.fallbackUpdatedAt === 'string' && options.fallbackUpdatedAt ? options.fallbackUpdatedAt : null;
  const fallbackIsoValue = fallbackText ? coverageIso(fallbackText) : null;
  const hasRows = Boolean(acc.timestamp.latest);
  const observed = hasRows || Boolean(fallbackIsoValue);
  const timestamp = {
    latest: hasRows ? acc.timestamp.latest : fallbackIsoValue,
    oldest: hasRows ? acc.timestamp.oldest : fallbackIsoValue,
    status: observed ? 'observed' : 'unknown',
    field: observed ? (fallbackText && !acc.timestamp.raw ? 'catalog.updatedAt' : 'updated_at/fetched_at') : 'not-available'
  };
  const freshness = coverageFreshness(timestamp.latest, options.now);
  const cardStatus = options.cardStatus || 'complete';
  const printingStatus = options.printingStatus || 'complete';
  const imageStatus = options.imageStatus || 'complete';
  const cardDenominator = cardStatus === 'unknown' ? null : rowsLength;
  const imageMetricStatus = imageStatus === 'unknown' && printingStatus === 'unknown' ? 'unknown' : imageStatus === 'complete' ? 'complete' : imageStatus;
  const coveredSets = uniqueValues([...acc.cardSeries], [...acc.printingSeries]);
  const displayableImages = acc.displayableImages;
  const cardsWithPrintings = acc.audit.cardsWithPrintings;
  const fields = {
    cards: coverageMetric(rowsLength, null, cardStatus === 'complete' ? 'observed-total' : 'unknown', { denominatorStatus: 'unknown', note: '目前僅能確認資料庫觀測到的卡片列數；各 IP 可驗證的完整分母尚未提供。' }),
    images: coverageMetric(displayableImages, cardDenominator, imageMetricStatus, {
      urlRecords: imageHealth.urlRecords,
      policyEligibleUrlRecords: imageHealth.policyEligibleUrlRecords,
      policyUnknownUrlRecords: imageHealth.policyUnknownUrlRecords,
      policyExcludedUrlRecords: imageHealth.policyExcludedUrlRecords,
      cardsWithImageUrls: acc.cardsWithImageUrls,
      sampledLoadCount: imageHealth.sampledLoadCount,
      sampledLoadStatus: imageHealth.sampledLoadStatus
    }),
    chineseNames: coverageMetric(acc.chineseNames, cardDenominator, cardStatus === 'unknown' ? 'unknown' : cardStatus, { field: 'tcg_cards.name_zh' }),
    rarity: coverageMetric(acc.rarities, cardDenominator, cardStatus === 'unknown' ? 'unknown' : cardStatus, { field: 'tcg_cards.rarity or tcg_printings.rarity' }),
    printings: coverageMetric(cardsWithPrintings, cardDenominator, printingStatus === 'unknown' ? 'unknown' : printingStatus, { records: acc.totalPrintings }),
    versions: coverageMetric(cardsWithPrintings, cardDenominator, printingStatus === 'unknown' ? 'unknown' : printingStatus, { records: acc.totalPrintings, note: '版本以 tcg_printings 的 region/language 列表示。' }),
    identity: coverageMetric(linkAudit.stableIdentityCards, cardDenominator, cardStatus === 'unknown' ? 'unknown' : cardStatus, { unkeyedCards: linkAudit.unkeyedCards }),
    missingImages: coverageMetric(displayableImages, cardDenominator, imageMetricStatus, { missing: acc.missingDisplayable.count, sampleIds: acc.missingDisplayable.sampleIds, definition: 'cards-without-policy-displayable-image' }),
    missingChineseNames: coverageMetric(cardDenominator === null ? null : Math.max(0, rowsLength - linkAudit.missingChineseNames.count), cardDenominator, cardStatus === 'unknown' ? 'unknown' : cardStatus, { missing: linkAudit.missingChineseNames.count, sampleIds: linkAudit.missingChineseNames.sampleIds }),
    sourceTimestamp: { value: timestamp.latest, oldest: timestamp.oldest, status: timestamp.status, field: timestamp.field }
  };
  const sources = uniqueValues([...acc.sources[0]], [...acc.sources[1]], [...acc.sources[2]]);
  const expectedCards = options.expectedCards ?? null;
  return {
    cards: rowsLength,
    displayableImages,
    chineseNames: acc.chineseNames,
    rarities: acc.rarities,
    cardsWithImageUrls: acc.cardsWithImageUrls,
    cardsWithSeries: acc.cardsWithSeries,
    totalPrintings: acc.totalPrintings,
    totalImages: acc.totalImages,
    totalSeries: acc.seriesIds.size,
    coveredSets,
    totalSets: coveredSets.length,
    expectedCards,
    completeness: expectedCards === null ? '未核定' : '已核對',
    sources,
    sourceTimestamp: timestamp.latest,
    sourceTimestampStatus: timestamp.status,
    observationWindow: timestamp,
    freshness,
    coverage: fields,
    fields,
    linkAudit,
    imageHealth,
    imageUrlRecords: imageHealth.urlRecords,
    policyEligibleImageUrlRecords: imageHealth.policyEligibleUrlRecords,
    sampledImageLoadCount: imageHealth.sampledLoadCount,
    sampledImageLoadStatus: imageHealth.sampledLoadStatus,
    metricStatus: {
      cards: cardStatus,
      printings: printingStatus,
      images: imageStatus,
      chineseNames: cardStatus,
      rarities: cardStatus,
      versions: printingStatus,
      sourceTimestamp: timestamp.status,
      expectedTotals: expectedCards === null ? 'unknown' : 'complete'
    },
    sample: options.sample ?? false,
    complete: options.complete ?? (cardStatus === 'complete' && printingStatus === 'complete' && imageStatus === 'complete'),
    scope: {
      sample: options.sample ?? false,
      complete: options.complete ?? (cardStatus === 'complete' && printingStatus === 'complete' && imageStatus === 'complete'),
      kind: options.scopeKind || 'current-observed-rows',
      expectedTotal: expectedCards,
      expectedTotalStatus: expectedCards === null ? 'unknown' : 'provided',
      coveredSets,
      totalSets: coveredSets.length,
      freshness,
      limitations: options.limitations || ['目前未取得各 IP 可驗證的完整卡表分母，因此百分比僅表示目前資料列的欄位覆蓋率，不宣稱全系列完整。']
    }
  };
}

export function adjustCoverageGame(report, options = {}) {
  if (options.printingStatus !== 'unknown' && options.imageStatus !== 'unknown') return report;
  if (options.printingStatus === 'unknown') {
    report.rarities = null;
    for (const key of ['rarity', 'printings', 'versions']) {
      report.coverage[key] = { ...report.coverage[key], covered: null, denominator: null, percent: null, status: 'unknown' };
    }
    report.metricStatus.rarities = 'unknown';
  }
  report.displayableImages = null;
  report.cardsWithImageUrls = null;
  report.imageUrlRecords = null;
  report.policyEligibleImageUrlRecords = null;
  report.sampledImageLoadCount = null;
  report.imageHealth = null;
  report.totalPrintings = options.printingStatus === 'unknown' ? null : report.totalPrintings;
  report.totalImages = options.imageStatus === 'unknown' ? null : report.totalImages;
  report.coverage.images = { ...report.coverage.images, covered: null, denominator: null, percent: null, status: 'unknown', urlRecords: null, policyEligibleUrlRecords: null, policyUnknownUrlRecords: null, policyExcludedUrlRecords: null, cardsWithImageUrls: null, sampledLoadCount: null };
  report.coverage.missingImages = { ...report.coverage.missingImages, covered: null, denominator: null, percent: null, status: 'unknown', missing: null, sampleIds: [] };
  report.linkAudit = { ...report.linkAudit, missingImages: { count: null, sampleIds: [] } };
  report.metricStatus.images = 'unknown';
  report.complete = false;
  report.scope.complete = false;
  report.scope.limitations = [...report.scope.limitations, '圖片或印刷版本關聯查詢失敗；可顯示圖片與缺圖數量暫時無法核定。'];
  return report;
}

export function buildCoverageGame(gameId, cards = [], printings = [], images = [], options = {}) {
  return adjustCoverageGame(finishCoverage(accumulateCoverage(createCoverageAccumulator(), cards, printings, images), gameId, options), options);
}

export function buildFallbackCatalogCoverage(fallback, extra = {}, now = Date.now()) {
  const games = {};
  for (const game of fallback.games || []) {
    const rows = (fallback.cards || []).filter(card => card.game === game.id);
    const printings = rows.flatMap(card => {
      const list = Array.isArray(card.printings) && card.printings.length
        ? card.printings
        : [{ cardId: card.id, region: card.region, language: card.language, localCardNumber: card.officialCardNumber, rarity: card.rarity, imageUrl: card.imageUrl, source: card.imageSource, sourceUrl: card.sourceUrl }];
      return list.map(printing => ({ ...printing, cardId: printing.cardId || card.id }));
    });
    const images = rows.flatMap(card => {
      const list = Array.isArray(card.images) && card.images.length
        ? card.images
        : card.imageUrl
          ? [{ cardId: card.id, imageUrl: card.imageUrl, source: card.imageSource, sourceUrl: card.sourceUrl }]
          : [];
      return list.map(image => ({ ...image, cardId: image.cardId || card.id }));
    });
    games[game.id] = buildCoverageGame(game.id, rows, printings, images, {
      cardStatus: 'catalog-file',
      printingStatus: 'catalog-file',
      imageStatus: 'catalog-file',
      scopeKind: 'fallback-catalog-file',
      sample: true,
      fallbackUpdatedAt: fallback.updatedAt,
      now,
      limitations: ['這是隨版本控管的公開備援資料檔，不是各 IP 完整卡表分母。']
    });
  }
  const baseline = catalogBaselineReport();
  const coveredGames = Object.keys(games).filter(gameId => games[gameId].cards > 0);
  const coveredSets = uniqueValues(Object.values(games).flatMap(game => game.coveredSets || []));
  const freshness = coverageFreshness(fallback.updatedAt, now);
  attachCatalogBaselines(games, baseline.report);
  return {
    totalCards: (fallback.cards || []).length,
    totalMatchingRecords: (fallback.cards || []).length,
    games,
    coveredGames,
    coveredSets,
    totalSets: coveredSets.length,
    source: 'catalog.json',
    updatedAt: fallback.updatedAt || null,
    expectedTotals: { value: null, status: 'unknown', reason: '未提供各 IP 可驗證的完整卡表分母' },
    baselineRegistry: {
      schemaVersion: baseline.report.schemaVersion,
      registryVersion: baseline.report.registryVersion,
      reviewedAt: baseline.report.reviewedAt,
      status: baseline.report.summary.status,
      error: baseline.error
    },
    freshness,
    sample: true,
    complete: false,
    scope: {
      sample: true,
      complete: false,
      kind: 'fallback-catalog-file',
      expectedTotal: null,
      expectedTotalStatus: 'unknown',
      totalMatchingRecords: (fallback.cards || []).length,
      coveredGames,
      coveredSets,
      totalSets: coveredSets.length,
      freshness,
      limitations: ['資料庫未設定時使用公開備援資料檔；僅代表檔案內可觀測範圍。']
    },
    metricStatus: {
      cards: 'catalog-file',
      printings: 'catalog-file',
      images: 'catalog-file',
      chineseNames: 'catalog-file',
      rarities: 'catalog-file',
      versions: 'catalog-file',
      sourceTimestamp: fallback.updatedAt ? 'catalog-file' : 'unknown',
      expectedTotals: 'unknown'
    },
    ...extra
  };
}

export function trendObservationWindow(rows = []) {
  const values = rows.map(row => coverageIso(row?.updatedAt)).filter(Boolean).sort();
  return { latest: values.at(-1) || null, oldest: values[0] || null, status: values.length ? 'observed' : 'unknown', field: values.length ? 'scraped_at' : 'not-available' };
}

export function trendRecordKey(row) {
  const values = [row?.game, row?.setCode, row?.cardCode || row?.cardNumber, row?.cardName].map(value => String(value || '').trim().toLocaleLowerCase());
  return values.some(Boolean) ? values.join('|') : null;
}

export function trendMeta(snapshot, now = Date.now()) {
  const rowsScanned = Number(snapshot?.rowsScanned) || 0;
  const validRows = Number(snapshot?.validRows) || 0;
  const uniqueCards = Number(snapshot?.uniqueCards) || 0;
  const window = snapshot?.observationWindow || trendObservationWindow([]);
  const complete = snapshot?.status === 'complete';
  const coveredGames = snapshot?.coveredGames || [];
  const coveredSets = snapshot?.coveredSets || [];
  const freshness = coverageFreshness(window.latest, now);
  const limitations = [
    '資料只涵蓋遊々亭日版買取價，不是全市場掛牌、成交或玩家熱度資料。',
    '漲幅以同筆觀測中的 previous_price 與 price 計算；缺少其中一項的列不列入排名。'
  ];
  return {
    source: 'yuyutei-buyback',
    label: '單一來源買取漲幅（遊々亭）',
    formula: '(price - previous_price) / previous_price',
    priceType: 'buyback',
    market: 'JP',
    totalMatchingRecords: rowsScanned,
    coveredGames,
    coveredSets,
    observationWindow: window,
    freshness,
    sample: false,
    complete,
    scope: {
      source: 'yuyutei',
      market: 'JP',
      priceType: 'buyback',
      filter: 'source=yuyutei AND previous_price IS NOT NULL AND price > previous_price',
      rowsScanned,
      totalMatchingRecords: rowsScanned,
      rowsWithValidChange: validRows,
      uniqueCards,
      coveredGames,
      coveredSets,
      observationWindow: window,
      freshness,
      sample: false,
      complete,
      coverage: 'source-only',
      limitations
    },
    completeness: {
      status: complete ? 'complete' : 'unavailable',
      sample: false,
      rowsScanned,
      totalMatchingRecords: rowsScanned,
      denominatorStatus: 'source-filtered-observations-only',
      coveredGames,
      coveredSets,
      freshness
    },
    limitations,
    warning: '只反映遊々亭日版買取調價，不代表全市場熱度、成交量、掛牌價或成交價。'
  };
}

export function pokemonProductNameZh(title, type) {
  const replacements = [
    ['強化拡張パック', '強化補充包'],
    ['ハイクラスパック', '高級補充包'],
    ['拡張パック', '補充包'],
    ['スターターセット', '起始組合'],
    ['スタートデッキ', '起始牌組'],
    ['構築デッキ', '構築牌組'],
    ['デッキ', '牌組'],
    ['カードファイル', '卡冊'],
    ['デッキシールド', '卡套'],
    ['デッキケース', '牌盒'],
    ['プレイマット', '遊戲墊']
  ];
  let result = String(title || '');
  for (const [ja, zh] of replacements) result = result.replace(ja, zh);
  return result === title ? `寶可夢${/周辺|サプライ/.test(type) ? '周邊' : '商品'}｜${title}` : result;
}

export function regionLabel(region, language, game) {
  if (region === 'JP') return '日版';
  if (region === 'TW') return game === 'onepiece' ? '亞洲日文版' : '台版';
  if (region === 'KR') return '韓版';
  if (region === 'US') return '美版';
  if (region === 'ASIA' && String(language).startsWith('en')) return '亞洲英文版';
  return region || language || '版本待確認';
}

export function buildCuratedProducts(catalog = fallbackCatalogData) {
  return (catalog.series || []).map(s => ({
    id: `curated-${s.id}`,
    game: s.game,
    name: s.nameEn || s.nameJa || s.nameZh,
    nameZh: s.nameZh,
    nameJa: s.nameJa,
    nameKo: s.nameKo || null,
    officialCode: s.officialCode,
    region: s.region,
    language: s.region === 'JP' ? 'ja-JP' : s.region === 'KR' ? 'ko-KR' : s.region === 'TW' ? 'zh-Hant-TW' : 'en-US',
    versionLabel: null,
    releaseDate: s.releaseDate,
    sealedCount: null,
    cardsCount: null,
    imageUrl: null,
    imageKind: 'series-logo',
    productType: '系列',
    source: 'curated-official-index',
    sourceUrl: s.sourceUrl || null
  }));
}

export function buildProductSetsFromSources({ stored = [], curated = [], twSeriesNames = new Map(), seriesTranslations = SERIES_ZH_ENTRIES } = {}) {
  const seen = new Set();
  const all = [...stored, ...curated]
    .filter(x => {
      if (x.imageKind === 'card') return false;
      if (!['sealed-product', 'series-logo'].includes(x.imageKind) && x.imageUrl) return false;
      const identity = x.imageKind === 'sealed-product' ? x.id : x.officialCode || x.nameZh || x.nameJa || x.name || x.nameKo || x.id;
      const key = `${x.game}:${x.region}:${x.imageKind || ''}:${identity}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(row => ({
      ...normalizeProduct(row),
      imageUrl: imageRightsAllowDisplay(row.metadata?.imageRightsStatus, row.metadata?.imageLicenseExpiresAt, imageSourceOf(row)) ? row.imageUrl : null
    }))
    .sort((a, b) => compareIsoDesc(a?.releaseDate, b?.releaseDate));

  const series = all.filter(x => x.imageKind === 'series-logo');
  const seriesByCode = new Map();
  const seriesRowByCode = new Map();
  for (const row of series.filter(x => x.officialCode)) {
    const key = `${row.game}:${String(row.officialCode).toUpperCase()}`;
    const current = seriesRowByCode.get(key);
    if (!current || row.region === 'TW') {
      seriesRowByCode.set(key, row);
      if (row.seriesId) seriesByCode.set(key, row.seriesId);
    }
  }

  const configured = new Map((seriesTranslations || []).map(row => [`${row.game}:${String(row.code || '').toUpperCase()}`, row]));
  const products = all.filter(x => x.imageKind === 'sealed-product').map(x => {
    const key = x.officialCode ? `${x.game}:${String(x.officialCode).toUpperCase()}` : null;
    const entry = key ? configured.get(key) : null;
    const crossRegion = x.game === 'pokemon' && key
      ? seriesRowByCode.get(key) || (twSeriesNames.get(key) ? { nameZh: twSeriesNames.get(key) } : null)
      : null;
    const metadata = { ...(x.metadata || {}) };
    const original = x.nameJa || x.name || x.nameEn || x.nameKo || '原名待補';
    let nameZh = x.nameZh;
    if (entry) {
      nameZh = entry.nameZh;
      metadata.translationStatus = 'maintained-map';
      metadata.translationSource = entry.source;
    } else if (crossRegion?.nameZh) {
      nameZh = `${pokemonProductNameZh(String(x.productType || '商品'), x.productType).replace(String(x.productType || ''), '')}｜${crossRegion.nameZh}`;
      metadata.translationStatus = 'official-cross-region';
    } else if (['unofficial', 'category-only'].includes(metadata.translationStatus)) {
      nameZh = `官方尚未有中文名稱｜${original}`;
    }
    return { ...x, seriesId: x.seriesId || (key ? seriesByCode.get(key) : null) || null, nameZh, metadata };
  });

  return { products, series };
}

export function productFeedMeta({ products, series }) {
  const games = ['pokemon', 'onepiece', 'yugioh', 'haikyuu', 'weiss-schwarz', 'dragonball-fw', 'union-arena'];
  const counts = rows => Object.fromEntries(games.map(game => [game, rows.filter(row => row.game === game).length]));
  const productSources = [...new Set(products.map(row => row.source).filter(Boolean))].sort();
  const seriesSources = [...new Set(series.map(row => row.source).filter(Boolean))].sort();
  return {
    productCount: products.length,
    seriesCount: series.length,
    productCountsByGame: counts(products),
    seriesCountsByGame: counts(series),
    productImageCountsByGame: counts(products.filter(row => row.imageUrl)),
    seriesImageCountsByGame: counts(series.filter(row => row.imageUrl)),
    productSources,
    seriesSources,
    sources: [...new Set([...productSources, ...seriesSources])].sort(),
    warning: '實體商品與系列索引分開計數；系列圖不是卡盒封面。缺少可靠封面時顯示圖片待補，不借用單卡圖。'
  };
}

export function mergeCatalogRows(fallbackRows = [], databaseRows = [], { keepFallbackOnly = true } = {}) {
  const rows = new Map(fallbackRows.map(row => [row.id, structuredClone(row)]));
  for (const row of databaseRows) {
    const fallback = rows.get(row.id) || {};
    const merged = { ...fallback, ...row };
    for (const key of ['nameZh', 'nameJa', 'nameEn', 'nameKo', 'imageSource', 'sourceUrl']) {
      if (!merged[key]) merged[key] = fallback[key] || null;
    }
    if (!Object.hasOwn(row, 'imageUrl')) merged.imageUrl = fallback.imageUrl || null;
    merged.aliases = uniqueValues(fallback.aliases || [], row.aliases || []);
    merged.printings = [...(fallback.printings || []), ...(row.printings || [])];
    rows.set(row.id, merged);
  }
  if (!keepFallbackOnly) {
    const ids = new Set(databaseRows.map(row => row.id));
    return [...rows.values()].filter(row => ids.has(row.id));
  }
  return [...rows.values()];
}

// 第二庫沒設（或關閉）時，catalog.json 備援裡的第二庫遊戲不能出現在目錄：點進去讀不到卡。
export function omitSecondDbGames(catalog) {
  return { ...catalog, games: (catalog.games || []).filter(row => !SECOND_DB_GAMES.has(row.id)), series: (catalog.series || []).filter(row => !SECOND_DB_GAMES.has(row.game)), cards: (catalog.cards || []).filter(row => !SECOND_DB_GAMES.has(row.game)) };
}

export function canonicalizeCatalog(catalog) {
  const grouped = new Map();
  for (const physical of catalog.cards || []) {
    const canonicalId = physical.canonicalId || physical.id;
    const existing = grouped.get(canonicalId);
    const derivedPrinting = {
      id: physical.id,
      cardId: physical.id,
      region: physical.region || null,
      language: physical.language || null,
      localSetCode: physical.localSetCode || null,
      localCardNumber: physical.officialCardNumber || null,
      imageUrl: physical.imageUrl || null,
      imageSource: physical.imageSource || null,
      source: physical.source || null,
      sourceUrl: physical.sourceUrl || null,
      imageRightsStatus: physical.imageRightsStatus || 'not-provided',
      imageLicenseExpiresAt: physical.imageLicenseExpiresAt || null,
      imageRehostRequired: physical.imageRehostRequired === true,
      releaseDate: physical.releaseDate || null,
      seriesId: physical.seriesId || null,
      rarity: physical.rarity || null,
      nameZh: physical.nameZh || null,
      nameJa: physical.nameJa || null,
      nameEn: physical.nameEn || null,
      nameKo: physical.nameKo || null
    };
    const printings = (physical.printings?.length ? physical.printings : [derivedPrinting]).map(p => ({
      ...derivedPrinting,
      ...p,
      id: p.id || p.cardId || physical.id,
      cardId: p.cardId || physical.id,
      seriesId: p.seriesId || physical.seriesId || null,
      localCardNumber: p.localCardNumber || physical.officialCardNumber || null,
      imageUrl: p.imageUrl || physical.imageUrl || null,
      imageSource: p.imageSource || physical.imageSource || null,
      source: p.source || physical.source || null
    }));
    if (!existing) {
      const usablePrinting = printings.find(browseHasUsableImage);
      grouped.set(canonicalId, {
        ...physical,
        id: canonicalId,
        canonicalId,
        physicalCardIds: [physical.id],
        aliases: uniqueValues(physical.aliases || [], physical.nameZh, physical.nameJa, physical.nameEn, physical.nameKo),
        printings,
        region: printings[0]?.region || physical.region || null,
        language: printings[0]?.language || physical.language || null,
        imageUrl: usablePrinting?.imageUrl || (imageRightsAllowDisplay(physical.imageRightsStatus, physical.imageLicenseExpiresAt, imageSourceOf(physical)) ? physical.imageUrl : null)
      });
      continue;
    }
    existing.physicalCardIds = uniqueValues(existing.physicalCardIds, physical.id);
    existing.aliases = uniqueValues(existing.aliases, physical.aliases || [], physical.nameZh, physical.nameJa, physical.nameEn, physical.nameKo);
    existing.printings.push(...printings);
    if (physical.fallbackImageUrls) addFallbackImages(existing, physical.fallbackImageUrls.map((url, index) => ({ url, region: physical.fallbackImageRegions?.[index] || null })));
    for (const key of ['nameZh', 'nameJa', 'nameEn', 'nameKo', 'rarity', 'imageUrl', 'imageSource']) {
      if (!existing[key] && physical[key]) existing[key] = physical[key];
    }
  }
  for (const card of grouped.values()) {
    const seen = new Set();
    card.printings = card.printings.filter(p => {
      const key = [p.id || p.providerId || '', p.cardId, p.region, p.language, p.localSetCode, p.localCardNumber, p.rarity || p.rarityCode || '', p.metadata?.variantKey || p.metadata?.imageId || ''].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).sort(comparePrintings);
    const preferred = card.printings[0];
    const usable = card.printings.find(browseHasUsableImage);
    // 遊戲王主圖優先改用快取卡圖，避免 Konami 官方圖床回傳 Coming Soon 佔位圖。
    const usableCardImage = card.game === 'yugioh' ? (card.images || []).find(browseHasUsableImage) : null;
    card.region = preferred?.region || card.region || null;
    card.language = preferred?.language || card.language || null;
    card.referenceRegion = preferred?.region || null;
    card.referencePrintingId = preferred?.id || preferred?.cardId || null;
    card.imageUrl = usableCardImage?.imageUrl || usable?.imageUrl || (imageRightsAllowDisplay(card.imageRightsStatus, card.imageLicenseExpiresAt, imageSourceOf(card)) ? card.imageUrl : null);
    card.printings = card.printings.map(printing => (browseHasUsableImage(printing) ? printing : { ...printing, imageUrl: null }));
    card.images = (card.images || []).map(item => (browseHasUsableImage(item) ? item : { ...item, imageUrl: null }));
  }
  return { ...catalog, cards: [...grouped.values()] };
}

export const cardNumberTerms = term => {
  const text = String(term ?? '').normalize('NFKC').trim();
  const bareSlash = text.match(/^(\d{1,4})\/\d{1,4}$/);
  if (bareSlash) {
    const num = bareSlash[1];
    const spellings = [num];
    if (/^\d{1,2}$/.test(num)) spellings.push(num.padStart(3, '0'));
    else if (/^0+\d+$/.test(num)) spellings.push(num.replace(/^0+/, ''));
    return [...new Set(spellings)].filter(v => v.toLowerCase() !== text.toLowerCase());
  }
  const tokens = text.split(/[\s\-‐-―]+/).filter(Boolean);
  const head = tokens.slice(0, -1).join('');
  const rawLast = tokens.at(-1) || '';
  const slashMatch = rawLast.match(/^([a-z]{0,3}\d{1,4})\/\d{1,4}$/i);
  const hasDenom = Boolean(slashMatch);
  const last = slashMatch ? slashMatch[1] : rawLast;
  if (tokens.length < 2 || tokens.length > 3 || !tokens.slice(0, -1).every(t => /^[a-z0-9]+$/i.test(t)) || !/^[a-z]{1,5}\d{0,3}[a-z]?$/i.test(head) || !/^[a-z]{0,3}\d{1,4}$/i.test(last)) return [];
  const spellings = [`${head}-${last}`];
  if (/^\d{1,2}$/.test(last)) spellings.push(`${head}-${last.padStart(3, '0')}`);
  if (hasDenom) {
    spellings.push(`${head} ${last}`, last);
    if (/^\d{1,2}$/.test(last)) spellings.push(last.padStart(3, '0'));
  }
  return [...new Set(spellings)].filter(v => v.toLowerCase() !== text.toLowerCase());
};

export const sourceMarkupTerms = term => {
  if (term.includes('<')) return [];
  const variants = [];
  for (let i = term.indexOf('的'); i > 0 && i < term.length - 1 && variants.length < 3; i = term.indexOf('的', i + 1)) {
    variants.push(`<${term.slice(0, i + 1)}>${term.slice(i + 1)}`);
  }
  return variants;
};

// 黑白雙翼的英文卡號（AOT/S35-E101）只在版本表；搜尋比對的卡片表存日文卡號，所以一併查日文卡號。
const weissJpNumber = term => weissEnToJpNumber(term.normalize('NFKC').toUpperCase().replace(/[\s\-‐-―]+/g, '-'));

export const searchQueryTerms = rawQuery => {
  const raws = [].concat(rawQuery);
  const mapped = externalAliasIndex.get(normalizeSearch(raws[0]))?.query;
  const typed = [...raws, mapped].filter(Boolean).map(value => String(value).trim());
  // 縮寫卡名（C.C.、A.O.）去掉句點只剩兩個字母，會先帶出幾百張 Piccolo 之類的卡，所以只比對原樣。
  const isInitials = value => /^[a-z0-9]{1,2}$/i.test(postgrestLike(value)) && /[a-z0-9][.,]+[a-z0-9]/i.test(value);
  const plain = typed.map(value => (isInitials(value) ? value : postgrestLike(value))).filter(Boolean);
  return [...new Set([
    ...plain,
    // 名稱本身有逗號、句點、括號（Mr. Mime、Tony Tony.Chopper (Parallel)）時要比對原樣；撇號在資料裡有 ' 和 ’ 兩種寫法。
    ...typed,
    ...typed.map(value => (value.includes('’') ? value.replaceAll('’', "'") : value.replaceAll("'", '’'))),
    ...plain.flatMap(term => [...sourceMarkupTerms(term), ...anniversaryTerms(term), ...cardNumberTerms(term), weissJpNumber(term)])
  ])].filter(Boolean).slice(0, SEARCH_PATTERNS_MAX);
};

export function suggestBody(body, region) {
  const pick = c => {
    const list = c.printings || [];
    if (list.length < 2) return c;
    const p = list.find(x => x.imageUrl && (region === 'ALL' || x.region === region)) || list.find(x => x.imageUrl) || list[0];
    return { ...c, printings: [p] };
  };
  return { ...body, data: (body.data || []).map(pick) };
}

export const cardMatchRank = (card, needles) => {
  const names = [card.nameZh, card.nameJa, card.nameEn, card.nameKo, card.officialCardNumber].map(normalizeSearch).filter(Boolean);
  if (names.some(name => needles.includes(name))) return 0;
  if (names.some(name => needles.some(needle => name.startsWith(needle)))) return 1;
  if (names.some(name => needles.some(needle => name.includes(needle)))) return 2;
  return 3;
};

export const searchTimedOut = error => /57014|statement timeout|aborted due to timeout|TimeoutError/i.test(`${error?.name || ''} ${error?.message || error || ''}`);

export function tcgdexLookups(card) {
  const seen = new Map();
  // printings 先走：card.id 可能是合併後的代表 ID，不是這個版本的實體卡。
  for (const x of [...(card.printings || []), card]) {
    const l = tcgdexLookupForPrinting(x, card, { enSetMap: TCGDEX_EN_SET_MAP });
    if (l && !seen.has(`${l.language}:${l.id}`)) seen.set(`${l.language}:${l.id}`, { ...l, cardId: x.cardId || x.id || card.id, cardNumber: x.localCardNumber || x.officialCardNumber || null });
  }
  return [...seen.values()].slice(0, 3);
}

// 2026-12-22 前，反閃版（reverse）存的是同一天其他版本的 Cardmarket 價格；ADR 0066 之後才讀真正的反閃價。兩種畫在同一條線會變成假的大漲大跌，所以不畫舊的那幾筆。
export const REVERSE_PRICE_FROM = '2026-12-22';
export function dropCopiedReversePrices(rows) {
  const key = row => JSON.stringify([row.card_id, String(row.snapshot_date).slice(0, 10), Number(row.amount)]);
  const cardmarket = (rows || []).filter(row => row?.provider === 'cardmarket');
  const others = new Set(cardmarket.filter(row => row.variant !== 'reverse').map(key));
  return (rows || []).filter(row => !(row?.provider === 'cardmarket' && row.variant === 'reverse' && String(row.snapshot_date) < REVERSE_PRICE_FROM && others.has(key(row))));
}

export function priceHistoryCardIds(card, requestedId) {
  return [...new Set([requestedId, card?.id, ...(card?.printings || []).map(p => p.cardId)].filter(id => typeof id === 'string' && id))].slice(0, PRICE_HISTORY_IDS_MAX);
}

const VERSION_REGION_ORDER = ['JP', 'TW', 'US', 'KR', 'ASIA'];
const SNAPSHOT_SOURCE_NAMES = { cardmarket: 'Cardmarket', tcgplayer: 'TCGplayer' };

export function buildVersionPrices(card, records = [], snapshotCards = [], { fx = null, sharedIds = [] } = {}) {
  const printings = new Map();
  const shared = new Set((sharedIds || []).map(String));
  for (const p of card?.printings || []) if (p?.cardId && !printings.has(p.cardId)) printings.set(p.cardId, p);
  if (!printings.size && card?.id) printings.set(card.id, { cardId: card.id, region: card.region, language: card.language, localCardNumber: card.officialCardNumber });
  const perRegion = new Map();
  for (const p of printings.values()) perRegion.set(p.region || '', (perRegion.get(p.region || '') || 0) + 1);
  const snapshots = new Map((snapshotCards || []).map(entry => [entry.cardId, entry.prices || []]));
  const order = region => {
    const index = VERSION_REGION_ORDER.indexOf(region);
    return index < 0 ? VERSION_REGION_ORDER.length : index;
  };
  return [...printings.values()]
    .sort((a, b) => order(a.region) - order(b.region) || compareAscii(String(a.localCardNumber || ''), String(b.localCardNumber || '')) || compareAscii(String(a.cardId), String(b.cardId)))
    .map(p => {
      const live = perRegion.get(p.region || '') === 1
        ? (records || []).filter(r => r?.region === p.region && r.confidence !== 'unreliable' && !(r.market === 'Cardmarket' && shared.has(String(r.cardId || p.cardId))) && Number.isFinite(Number(r.amount))).map(r => ({
            provider: r.provider,
            source: r.provider === 'yuyutei' ? '遊々亭' : (r.market || r.provider),
            priceType: r.priceType,
            variant: r.variant || '',
            currency: r.currency,
            amount: Number(r.amount),
            amountTwd: r.priceTwd ?? amountToTwd(r.amount, r.currency, fx),
            observedAt: r.observedAt || null,
            origin: 'market'
          }))
        : [];
      const has = new Set(live.filter(r => r.priceType === 'market').map(r => `${r.source}|${r.variant}`));
      const snapshot = (snapshots.get(p.cardId) || [])
        .filter(r => !r.stale && !isRetiredPriceVariant(r.rawVariant || r.variant) && !(r.provider === 'cardmarket' && shared.has(String(p.cardId))) && SNAPSHOT_SOURCE_NAMES[r.provider] && !has.has(`${SNAPSHOT_SOURCE_NAMES[r.provider]}|${r.variant || ''}`))
        .map(r => ({
          provider: r.provider,
          source: SNAPSHOT_SOURCE_NAMES[r.provider],
          priceType: 'market',
          variant: r.variant || '',
          currency: r.currency,
          amount: r.amount,
          amountTwd: r.amountTwd ?? null,
          observedAt: r.snapshotDate ? `${r.snapshotDate}T00:00:00.000Z` : null,
          origin: 'snapshot'
        }));
      return {
        cardId: p.cardId,
        region: p.region || null,
        language: p.language || null,
        localSetCode: p.localSetCode || null,
        localCardNumber: p.localCardNumber || null,
        variantName: p.metadata?.variantName || null,
        prices: [...live, ...snapshot].sort((a, b) => compareAscii(a.source, b.source) || compareAscii(a.priceType, b.priceType) || compareAscii(a.variant, b.variant))
      };
    });
}

export function buildPriceMovers(rows, fx, now = Date.now()) {
  const up = [];
  const down = [];
  for (const row of rows || []) {
    const from = Number(row.from_amount);
    const to = Number(row.to_amount);
    const change = Number(row.change_percent);
    if (!row?.card_id || !Number.isFinite(from) || !Number.isFinite(to) || !Number.isFinite(change)) continue;
    // 反閃版在 12-22 換過算法（見 dropCopiedReversePrices），跨過那天的漲跌是假的；資料庫留 16 天，2027-01-07 起沒有更早的紀錄，這行可以刪
    if (row.variant === 'reverse' && String(row.from_date) < REVERSE_PRICE_FROM && String(row.to_date) >= REVERSE_PRICE_FROM) continue;
    (row.direction === 'up' ? up : down).push({
      cardId: row.card_id,
      name: row.name_zh || row.name_ja || row.name_en || row.card_number || row.card_id,
      nameJa: row.name_ja || null,
      nameEn: row.name_en || null,
      cardNumber: row.card_number || null,
      seriesCode: row.series_code || null,
      seriesName: row.series_name || null,
      imageUrl: row.image_url || null,
      variant: row.variant || '',
      currency: row.currency,
      changePercent: change,
      from: { date: String(row.from_date).slice(0, 10), amount: from, amountTwd: amountToTwd(from, row.currency, fx) },
      to: { date: String(row.to_date).slice(0, 10), amount: to, amountTwd: amountToTwd(to, row.currency, fx) }
    });
  }
  return {
    data: { up, down },
    meta: {
      provider: 'cardmarket',
      windowDays: PRICE_MOVERS_DAYS,
      minAmount: PRICE_MOVERS_MIN_EUR,
      currency: 'EUR',
      note: '這是歐洲平台的參考價，不是成交價或台灣行情；新台幣以今日匯率換算，未含運費與關稅，也不是買賣建議。',
      generatedAt: new Date(now).toISOString()
    }
  };
}

export function buildHotCardsPayload(rows, now = Date.now()) {
  return {
    data: (rows || []).filter(row => row?.card_id).map(row => ({
      cardId: row.card_id,
      name: row.name_zh || row.name_ja || row.name_en || row.card_number || row.card_id,
      nameJa: row.name_ja || null,
      nameEn: row.name_en || null,
      cardNumber: row.card_number || null,
      seriesCode: row.series_code || null,
      seriesName: row.series_name || null,
      seriesNameJa: row.series_name_ja || null,
      seriesNameEn: row.series_name_en || null,
      game: row.game || null,
      imageUrl: row.image_url || null
    })),
    meta: {
      windowDays: HOT_CARDS_DAYS,
      minOpens: HOT_CARDS_MIN_OPENS,
      generatedAt: new Date(now).toISOString()
    }
  };
}

// 最熱卡：card_hot_top_ids（主庫，只回排名 id）之後，卡片資料依 dbForId 到各庫補；第二庫失敗只少那幾張，主庫失敗照常丟錯。
// shortcut: 每庫只讀一頁（1000 筆）印刷，印刷極多的卡可能漏掉版號／圖，漏掉時退回 official_card_number 與 card_images。
export async function hotCardRowsFromIds(ids, fetchRows, { secondDbConfigured = true } = {}) {
  const quote = postgrestInList;
  const groups = { main: [], ip2: [] };
  for (const id of ids) groups[dbForId(id)].push(id);
  const hydrate = async (targetDb, list) => {
    if (!list.length) return [];
    const [cards, printings, images] = await Promise.all([
      fetchRows(`/tcg_cards?${new URLSearchParams({ select: 'id,name_zh,name_ja,name_en,official_card_number,game_id,series_id', id: quote(list) })}`, targetDb),
      fetchRows(`/tcg_printings?${new URLSearchParams({ select: 'card_id,region,local_card_number,image_url', card_id: quote(list), order: 'id.asc', limit: '1000' })}`, targetDb),
      fetchRows(`/card_images?${new URLSearchParams({ select: 'card_id,language,source,image_url', card_id: quote(list), image_url: 'not.is.null', image_rights_status: 'neq.not-displayable', order: 'is_primary.desc,id.asc', limit: '1000' })}`, targetDb)
    ]);
    const seriesIds = [...new Set((cards || []).map(card => card.series_id).filter(Boolean))];
    const series = new Map((seriesIds.length ? await fetchRows(`/tcg_series?${new URLSearchParams({ select: 'id,official_code,name_zh,name_ja,name_en', id: quote(seriesIds) })}`, targetDb) : []).map(row => [row.id, row]));
    const firstPrinting = new Map(), printingImage = new Map(), cardImage = new Map();
    for (const row of printings || []) if (!firstPrinting.has(row.card_id)) firstPrinting.set(row.card_id, row);
    // 熱門卡沒有地方放「暫用日版卡圖」，借來的日版圖不送
    const rowsOf = (rows, id) => (rows || []).filter(row => row.card_id === id).map(row => ({ ...row, imageUrl: row.image_url }));
    for (const { id, game_id: game } of cards || []) {
      const own = separateBorrowedArt({ game, printings: rowsOf(printings, id), images: rowsOf(images, id) });
      printingImage.set(id, own.printings.find(row => row.imageUrl)?.imageUrl);
      cardImage.set(id, own.images.find(row => row.imageUrl)?.imageUrl);
    }
    return (cards || []).map(card => {
      const serie = series.get(card.series_id);
      return {
        card_id: card.id, name_zh: card.name_zh, name_ja: card.name_ja, name_en: card.name_en,
        card_number: firstPrinting.get(card.id)?.local_card_number || card.official_card_number || null,
        series_code: serie?.official_code || null, series_name: serie?.name_zh || serie?.name_ja || serie?.name_en || null, series_name_ja: serie?.name_ja || null, series_name_en: serie?.name_en || null,
        // 遊戲王熱門卡優先用 card_images 快取圖，避開 Konami 官方 Coming Soon 佔位圖。
        game: card.game_id, image_url: (card.game_id === 'yugioh' ? cardImage.get(card.id) || printingImage.get(card.id) : printingImage.get(card.id) || cardImage.get(card.id)) || null
      };
    });
  };
  let partial = false;
  const [mainRows, secondRows] = await Promise.all([
    hydrate('main', groups.main),
    secondDbConfigured ? hydrate('ip2', groups.ip2).catch(error => { partial = true; console.error('second database hot cards failed', error?.message || error); return []; }) : []
  ]);
  const byId = new Map([...mainRows, ...secondRows].map(row => [row.card_id, row]));
  const rows = ids.map(id => byId.get(id)).filter(Boolean);
  if (partial) rows.partial = true; // 第二庫失敗少了幾張：呼叫端不可把這份快取起來
  return rows;
}

// fetchJson(path, { db, method, body, timeoutMs })：card_hot_top_ids 還沒套用（404）時退回舊的 card_hot_top（它在主庫 join，遊戲搬到第二庫後會漏）。
export async function loadHotCardRows(fetchJson, params, { secondDbConfigured = true, secondDbTimeoutMs } = {}) {
  const call = name => fetchJson(`/rpc/${name}`, { db: 'main', method: 'POST', body: JSON.stringify(params) });
  let idRows;
  try {
    idRows = await call('card_hot_top_ids');
  } catch (error) {
    if (!/PGRST202|SUPABASE_404/.test(error?.message || '')) throw error;
    return call('card_hot_top');
  }
  const fetchRows = (path, targetDb) => fetchJson(path, { db: targetDb, ...(targetDb === 'ip2' ? { timeoutMs: secondDbTimeoutMs } : {}) });
  return hotCardRowsFromIds((idRows || []).map(row => row?.card_id).filter(Boolean), fetchRows, { secondDbConfigured });
}

// 部分結果（第二庫失敗只剩主庫）不進快取：loader 用 throwPartial 丟出，快取保留上一次好的值；沒有舊值時由 readSnapshotAllowPartial 回這份一次性結果（cache.status 'partial'）。
export function throwPartial(what, partial) {
  throw Object.assign(new Error(`${what}_PARTIAL`), { partial });
}
export async function readSnapshotAllowPartial(cache, loader, options) {
  try {
    return await cache.get(loader, options);
  } catch (error) {
    if (error?.partial === undefined) throw error;
    return { data: error.partial, cache: { status: 'partial', stale: false, error: null } };
  }
}

// 覆蓋基準的系列列：主庫只留主庫遊戲、第二庫只留第二庫遊戲（觀察期兩邊都有遊戲王，不能重複），且第二庫的遊戲要登記在基準表（UNION ARENA 沒有）。
const BASELINE_GAME_IDS = new Set(CATALOG_BASELINE_REGISTRY.games.map(game => game.gameId));
export function mergeCoverageSeriesRows(mainRows, secondRows) {
  return [
    ...(mainRows || []).filter(row => dbForGame(row.gameId) === 'main'),
    ...(secondRows || []).filter(row => dbForGame(row.gameId) === 'ip2' && BASELINE_GAME_IDS.has(row.gameId))
  ];
}

// 健康快照：第二庫（UNION ARENA、遊戲王）的遊戲以第二庫的數字為準，總數由合併後的 games 重算，孤兒計數相加。
// 第二庫是舊版快照（沒有逐遊戲 totalPrintings）時，印刷總數是「不知道」不是 0：省略該欄。
export function mergeHealthSnapshots(main, second) {
  if (!main || !second || typeof second.games !== 'object' || !second.games) return main;
  const games = { ...(main.games || {}) };
  for (const [id, entry] of Object.entries(second.games)) if (dbForGame(id) === 'ip2') games[id] = entry;
  const sum = key => Object.values(games).reduce((total, game) => total + (Number(game?.[key]) || 0), 0);
  const orphans = main.orphans && second.orphans
    ? Object.fromEntries([...new Set([...Object.keys(main.orphans), ...Object.keys(second.orphans)])].map(key => [key, (Number(main.orphans[key]) || 0) + (Number(second.orphans[key]) || 0)]))
    : main.orphans;
  const merged = { ...main, games, totalCards: sum('cards'), ...(orphans ? { orphans } : {}) };
  if (main.totalPrintings != null) {
    if (Object.entries(second.games).every(([id, entry]) => dbForGame(id) !== 'ip2' || entry?.totalPrintings != null)) merged.totalPrintings = sum('totalPrintings');
    else delete merged.totalPrintings;
  }
  return merged;
}

// 第二庫的健康快照（v2，失敗退回舊版）；任何失敗都回 null，呼叫端只用主庫。fetchSecond(path, { method, body, timeoutMs }) 要綁第二庫。
export const SECOND_HEALTH_TIMEOUT_MS = 20000;
export async function loadSecondHealthSnapshot(fetchSecond, policies) {
  try {
    return await fetchSecond('/rpc/catalog_health_snapshot_v2', { method: 'POST', body: JSON.stringify({ p_display_policies: policies }), timeoutMs: SECOND_HEALTH_TIMEOUT_MS });
  } catch {
    try {
      return await fetchSecond('/rpc/catalog_health_snapshot', { method: 'POST', body: '{}', timeoutMs: SECOND_HEALTH_TIMEOUT_MS });
    } catch (error) {
      console.error('second database catalog health failed; main only', error?.message || error);
      return null;
    }
  }
}

export function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function buildStats(rows) {
  const groups = {};
  for (const r of rows) (groups[r.currency] ??= []).push(Number(r.price));
  const stats = {};
  for (const [currency, p] of Object.entries(groups)) {
    stats[currency] = {
      count: p.length,
      min: Math.min(...p),
      max: Math.max(...p),
      median: median(p),
      avg: Math.round(p.reduce((a, b) => a + b, 0) / p.length * 100) / 100
    };
  }
  return stats;
}
