// Worker 與共用讀取端點引擎（零 node:*、零 Buffer、零 AsyncLocalStorage）。
import { marketEventsFor, catalogEventsFrom, mergeMarketEvents } from './market-events.mjs';
import { normalizeMarketRecord, withTwd } from './normalize.mjs';
import { REFERENCE_BODY_MAX_BYTES, buildReferencePrices, referenceQueryParams, validateReferenceRequest } from './collection-valuation.mjs';
import { createAuthSyncController } from './auth-sync.mjs';
import { createPriceReports } from './price-reports.mjs';
import {
  EBAY_DAILY_LOOKUPS,
  EBAY_SEARCH_URL,
  EBAY_TOKEN_URL,
  EBAY_TTL_MS,
  EBAY_TIERS,
  ebayTierQueries,
  pickTier,
  ebayQuery,
  pickListings
} from './ebay-listings.mjs';
import defaultPokemonJaEn from '../data/pokemon-ja-en.json' with { type: 'json' };
import { resolvePokemonJaToEn } from './pokemon-ja-en.mjs';
import {
  SHOP_TTL_MS,
  createShopListings,
  shopQuery
} from './shop-listings.mjs';
import {
  GRADED_DAILY_LOOKUPS,
  GRADED_ENDPOINT,
  GRADED_TTL_MS,
  gradedQuery,
  pickGradedCard,
  summarizeGrades
} from './graded-prices.mjs';
import { SNKRDUNK_MAIN_KEY, SNKRDUNK_RANK_KEY, snkrdunkKvKey, snkrdunkMain, snkrdunkPrice, snkrdunkRank } from './snkrdunk-prices.mjs';
import {
  KV_KEYS,
  buildFallbackPackPrizes,
  buildFallbackSeriesHits,
  normalizeKvCatalogCoverage,
  normalizeKvPackPrizes,
  normalizeKvSeriesHits,
  normalizeKvSitemapIndex,
  normalizeKvSitemapXml,
  sitemapCardsKvKey
} from './kv-snapshots.mjs';
import {
  applyNoindexToHtml,
  applySeoToHtml,
  cardSeo,
  normalizeBaseUrl,
  pageSitemapEntries,
  renderUrlSet,
  seriesSeo,
  seriesSeoCards,
  SERIES_SEO_SELECT
} from './seo.mjs';
import { relatedForCard, resolveCardForRelated } from './card-related.mjs';
import { expandSearchAliasVariants, loadSearchAliases } from './search-aliases.mjs';
import { didYouMean } from './search-did-you-mean.mjs';
import { SEARCH_SORTS, limitedScope, noteSlow, searchAcrossDatabases, searchPager, seriesLinksFor, showPrinting, sliceRanked, sortSearchCards, widerScope } from './search-sort.mjs';
import { buildSeriesIndex, cardNumberKeys, cardNumberPrintingMatches, escapeLike, foldSearch, foldedSpan, franchiseQueryFor, gameHintFor, maySplitSeries, parseSearchQuery, PRINTING_NUMBER_TIMEOUT_MS, postgrestPattern, printingMatchesRarity, rarityMatchValues } from './search-query.mjs';
import { catalogCollectionAllowed, imageDisplayPolicies, publicSourcePolicies, sourceDisplayDenied, sourcePolicySummary } from './source-policy.mjs';
import { createTcgdexPricing } from './tcgdex-pricing.mjs';
import { createYgoProDeckClient, crossVersionLowestPrices, matchYgoprodeckSet, yugiohPasscode } from './ygoprodeck.mjs';
import { chunkCardIds, createBoundedSnapshotCache, joinInFlight } from './backend-reliability.mjs';
import { JP_PACKS_PATH, jpCardReleasesPath, jpPackId, jpPackReleasesPath, jpPackSeries, jpOwnImages, jpRarityOnly, jpReleaseSeries, jpWallAsked, jpWallBundle, withJpReleases, yugiohJpWallOn } from './yugioh-jp-wall.mjs';
import { CARD_ID_PATTERN, isBot, openCounts, taipeiDay } from './page-stats.mjs';
import { CATALOG_REGION_IDS, createSupabaseClient, dbForGame, dbForId, getResponseByteSize } from './supabase-client.mjs';
import {
  ALLOWED_CURRENCIES,
  ALLOWED_PLATFORMS,
  BROWSE_CACHE_MS,
  BROWSE_CARD_SELECT,
  BROWSE_IMAGE_SELECT,
  BROWSE_PAGE_MAX,
  BROWSE_PRICE_SORTS,
  BROWSE_PRINTING_SELECT,
  BROWSE_RARITY_FORMAT,
  CATALOG_GAMES_PATH,
  CATALOG_SERIES_PATH,
  FX_CACHE_MS,
  FX_JUMP_WINDOW_MS,
  HOME_EVENTS_PAST_DAYS,
  HOT_CARDS_DAYS,
  HOT_CARDS_LIMIT,
  HOT_CARDS_MIN_OPENS,
  MARKET_CACHE_MS,
  MAX_PRICE,
  ONEPIECE_IMAGE_MAX_BYTES,
  ONEPIECE_IMAGE_MIMES,
  PRICE_HISTORY_DAYS,
  PRICE_MOVERS_DAYS,
  PRICE_MOVERS_MIN_EUR,
  PUBLIC_REPORT_SELECT,
  SEARCH_CANDIDATE_LIMIT,
  SEARCH_PAGE_MAX,
  SEARCH_PATTERNS_MAX,
  SEARCH_RESULT_LIMIT,
  SEARCH_SERIES_IDS_MAX,
  SERIES_ZH_ENTRIES,
  SHORT_CACHE,
  UPSTREAM_ERROR,
  amountToTwd,
  applySiblingFallbacks,
  browseHasUsableImage,
  buildBrowseFacets,
  buildBrowsePage,
  buildCuratedProducts,
  buildFallbackCatalogCoverage,
  buildHotCardsPayload,
  loadHotCardRows,
  omitSecondDbGames,
  readSnapshotAllowPartial,
  throwPartial,
  loadSecondHealthSnapshot,
  mergeHealthSnapshots,
  buildPriceMovers,
  buildPrintingIndex,
  buildProductSetsFromSources,
  buildStats,
  buildVersionPrices,
  canonicalizeCatalog,
  cardImageFields,
  cardMatchRank,
  chunkDatabaseRelationCardIds,
  collectCardSiblingFallbacks,
  collectSiblingFallbacks,
  databaseRelationQuery,
  filterBrowseCards,
  fxJump,
  getFallbackCatalogCopy,
  hydrateBrowseCard,
  mergeCatalogRows,
  normalizeBrowseRarity,
  normalizeBrowseRegion,
  normalizeBrowseSort,
  normalizeSearch,
  onePieceImageTarget,
  prepareBrowseSeriesSorted,
  dropCopiedReversePrices,
  isRetiredPriceVariant,
  priceHistoryCardIds,
  priceVariantRank,
  productFeedMeta,
  providerStatusFromEnv,
  rarityCanonicalCode,
  rarityCanonicalToken,
  rarityDisplayLabel,
  browseRarityRank,
  readBoundedBytes,
  referenceChange,
  referencePriceFromRow,
  searchReferenceCardId,
  detailPriceIds,
  applyVersionReferencePrices,
  regionLabel,
  searchQueryTerms,
  searchTimedOut,
  storageStatus,
  suggestBody,
  tcgdexLookups,
  trendMeta,
  trendObservationWindow,
  trendRecordKey,
  uniqueValues,
  validCardId,
  withTimeout,
  postgrestInList
} from './catalog-core.mjs';

const WORKER_SERIES_FALLBACK_MAX = 500;
const BROWSE_HEAVY_TIMEOUT_MS = 25000;
const RELATION_BATCH_SIZE = 100;
const RELATION_QUERY_MAX_BYTES = 8 * 1024;
const RELATION_QUERY_CONCURRENCY = 4;
const SEARCH_SUBREQUEST_BUDGET = 30;
const BUYBACK_PROVIDER_GAMES = new Map([['pokemon', 'poc']]);
const YUGIOH_CACHE_SOURCE = 'cardscope-yugioh-cache';

const ARCHIVE_BUCKET = 'price-archive';
const ARCHIVE_PREFIX = 'v1';
const ARCHIVE_SHARDS = 32;
const ARCHIVE_FORMAT_VERSION = 1;
const ARCHIVE_DECODED_MAX_BYTES = 64 * 1024 * 1024;
const ARCHIVE_CACHE_MAX_ENTRIES = 16;
const ARCHIVE_CACHE_MAX_ROWS = 120000;
const ARCHIVE_CACHE_TTL_MS = 60 * 60 * 1000;
const ARCHIVE_MANIFEST_TTL_MS = 5 * 60 * 1000;
const ARCHIVE_STORAGE_TIMEOUT_MS = 20000;
const ARCHIVE_READ_DEADLINE_MS = 8000;
// 180 天最多跨 7 個月，每個版本每月一個分片：2 個版本要 14 個。原本 6 個，3 個版本以上的卡只畫得出最近幾天（2026-12-23）。
// 免費方案每次請求共 50 個子請求（Cache API 也算），走勢圖其他查詢約用 11 個，分片最多用 36 個：查快取＋下載各 1，剩下的才存快取。
// shortcut: 超過 18 個就少畫最舊的月份（3 個版本滿 7 個月起），升級 Workers 付費（1000 個）後可調高。
const DEFAULT_ARCHIVE_SHARD_BUDGET = 18;
const ARCHIVE_SUBREQUEST_BUDGET = 36;
const ARCHIVE_DIGEST_LENGTH = 12;
const ARCHIVE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ARCHIVE_PROVIDERS = new Set(['cardmarket', 'tcgplayer']);
const ARCHIVE_CURRENCIES = new Set(['EUR', 'USD']);
const PRICE_HISTORY_TTL_MS = 3600000;
const PRICE_HISTORY_CACHE_MAX = 150;
const PRICE_SOURCE_LABELS = { cardmarket: 'Cardmarket', tcgplayer: 'TCGplayer' };
const SEO_LOAD_TIMEOUT_MS = 1500;
const SEO_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const SEO_NEGATIVE_TTL_MS = 10 * 60 * 1000;
const SEO_CACHE_MAX = 500;

// Cloudflare Edge Cache（caches.default）TTL 與回給瀏覽器的 SHORT_CACHE 分離：
// 瀏覽器仍收 SHORT_CACHE（60s + 300s SWR）維持即時感與 parity，邊緣節點則快取 30 分鐘～12 小時大幅降低 Supabase Egress 與 Log Ingestion。
// Cloudflare 的 cache.put／cache.match 不支援 stale-while-revalidate，由 writeEdgeCache／matchEdgeCache 自己做：
// 過了 max-age 先回舊的並在背景更新，最久舊到 max-age＋stale-while-revalidate。沒寫 stale-while-revalidate 的到期就重查。
const EDGE_CACHE_CATALOG = 'public, max-age=3600, stale-while-revalidate=21600';
const EDGE_CACHE_BROWSE = 'public, max-age=1800, stale-while-revalidate=3600';
const EDGE_CACHE_DETAIL = 'public, max-age=3600, stale-while-revalidate=7200';
const EDGE_CACHE_SNAPSHOT = 'public, max-age=3600, stale-while-revalidate=7200';
const EDGE_CACHE_PRICE_HISTORY = 'public, max-age=21600, stale-while-revalidate=21600';
const EDGE_FRESH_UNTIL = 'X-Edge-Fresh-Until';
const EDGE_STALE = 'X-Edge-Stale';
const EDGE_CACHE_MARKET = 'public, max-age=1800';
const EDGE_CACHE_SITEMAP = 'public, max-age=21600';
const CATALOG_KV_KEY = 'snapshot:catalog:v1';
const PRODUCTS_KV_KEY = 'snapshot:products:v1';
const CATALOG_KV_TTL_MS = 6 * 60 * 60 * 1000;

// eBay 帶 campaign 查詢時回 itemAffiliateWebUrl；只換成 eBay 網域的網址，並標 affiliate 讓前端標示「含聯盟連結」。
export function withAffiliateUrls(items, body) {
  const byId = new Map((Array.isArray(body?.itemSummaries) ? body.itemSummaries : []).map(row => [String(row?.itemId || ''), String(row?.itemAffiliateWebUrl || '')]));
  return items.map(item => { const url = byId.get(item.itemId) || ''; return /^https:\/\/([a-z0-9-]+\.)*ebay\.com(?=[\/?#]|$)/i.test(url) ? { ...item, itemWebUrl: url, affiliate: true } : item; });
}

export function priceHistoryNote(series) {
  const names = [...new Set((series || []).map(x => PRICE_SOURCE_LABELS[x.provider]).filter(Boolean))];
  return `參考價為${names.length ? ` ${names.join('／')} 的` : ''}平台參考價（經 TCGdex 轉供），不是成交價或台灣行情；新台幣以今日匯率換算，歷史點位不代表當時匯率。`;
}

export function buildPriceHistory(rows, { card, requestedId, fx, now = Date.now(), sharedIds = [], sharedLookupFailed = false }) {
  const groups = new Map();
  const shared = new Set((sharedIds || []).map(String));
  const regionOf = cardId => (card?.printings || []).find(p => p.cardId === cardId)?.region || (card?.id === cardId ? card.region : null) || null;
  for (const row of dropCopiedReversePrices(rows)) {
    const amount = Number(row.amount);
    const rawVariant = String(row?.variant || '');
    if (!row?.card_id || !row.snapshot_date || !Number.isFinite(amount) || isRetiredPriceVariant(rawVariant)) continue;
    // 查共用商品失敗時 fail-closed：不顯示 Cardmarket 走勢，避免共用商品錯價外漏。
    if (row.provider === 'cardmarket' && (sharedLookupFailed || shared.has(String(row.card_id)))) continue;
    // 保留原始 variant 前綴區隔資料管道（tcgcsv-* 與 TCGdex 不混縫在同一條走勢線）；顯示用 variant 另行轉乾淨名稱。
    const isTcgcsv = row.provider === 'tcgplayer' && /^tcgcsv-/i.test(rawVariant);
    const variant = isTcgcsv ? rawVariant.replace(/^tcgcsv-/i, '') : rawVariant;
    const key = JSON.stringify([row.card_id, row.provider, rawVariant, row.currency]);
    let group = groups.get(key);
    if (!group) {
      group = {
        cardId: row.card_id,
        region: regionOf(row.card_id),
        provider: row.provider,
        variant,
        ...(isTcgcsv ? { rawVariant, channel: 'tcgcsv' } : {}),
        currency: row.currency,
        points: []
      };
      groups.set(key, group);
    }
    group.points.push({
      date: String(row.snapshot_date).slice(0, 10),
      amount,
      amountTwd: amountToTwd(amount, row.currency, fx),
      observedAt: row.observed_at || null
    });
  }
  const series = [...groups.values()].map(g => ({
    ...g,
    points: g.points.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  }));
  const freshCutoff = new Date(now - 14 * 86400000).toISOString().slice(0, 10);
  const isFresh = g => (g.points.at(-1)?.date >= freshCutoff ? 1 : 0);
  const regionOrder = ['JP', 'US', 'TW', 'KR', 'ASIA'];
  const regionRank = r => { const i = regionOrder.indexOf(r); return i < 0 ? regionOrder.length : i; };
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  // 與 price_reference_best 同一套優先序：本卡 > 14 天內新鮮 > 地區 > Cardmarket 優先 > 固定 variant 優先序（空 variant 放最後）。
  series.sort((a, b) =>
    (b.cardId === requestedId) - (a.cardId === requestedId) ||
    isFresh(b) - isFresh(a) ||
    regionRank(a.region) - regionRank(b.region) ||
    (a.provider !== 'cardmarket') - (b.provider !== 'cardmarket') ||
    priceVariantRank(a.rawVariant ?? a.variant) - priceVariantRank(b.rawVariant ?? b.variant) ||
    cmp(a.cardId + a.provider + (a.rawVariant ?? a.variant), b.cardId + b.provider + (b.rawVariant ?? b.variant))
  );
  const from = new Date(now - PRICE_HISTORY_DAYS * 86400000).toISOString().slice(0, 10);
  return {
    series,
    meta: {
      exchangeRates: fx,
      note: priceHistoryNote(series),
      windowDays: PRICE_HISTORY_DAYS,
      from,
      events: marketEventsFor(card?.game, from, now),
      generatedAt: new Date(now).toISOString()
    }
  };
}

const archivePad = shard => String(shard).padStart(2, '0');
const archiveMonthOf = date => String(date).slice(0, 7);
const archiveRowKey = row => `${row.card_id}\u0000${row.provider}\u0000${row.variant ?? ''}\u0000${String(row.snapshot_date).slice(0, 10)}`;
const archiveCmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const compareArchiveRows = (a, b) =>
  archiveCmp(a.card_id, b.card_id) ||
  archiveCmp(a.provider, b.provider) ||
  archiveCmp(a.variant, b.variant) ||
  archiveCmp(a.snapshot_date, b.snapshot_date);
const archiveShortDigest = digest => String(digest).slice(0, ARCHIVE_DIGEST_LENGTH);

function normalizeArchiveRowWeb(row) {
  const amount = Number(row?.amount);
  const date = String(row?.snapshot_date ?? '').slice(0, 10);
  if (
    !row ||
    typeof row.card_id !== 'string' ||
    !row.card_id ||
    row.card_id.length > 200 ||
    !ARCHIVE_PROVIDERS.has(row.provider) ||
    typeof (row.variant ?? '') !== 'string' ||
    !ARCHIVE_CURRENCIES.has(row.currency) ||
    !ARCHIVE_DATE_RE.test(date) ||
    !Number.isFinite(amount) ||
    !(amount > 0)
  ) {
    throw new Error(`ARCHIVE_ROW_INVALID: ${JSON.stringify(row)?.slice(0, 120)}`);
  }
  return {
    card_id: row.card_id,
    provider: row.provider,
    variant: row.variant ?? '',
    currency: row.currency,
    snapshot_date: date,
    amount: Math.round(amount * 100) / 100
  };
}

function mergeSnapshotRowsWeb(dbRows, archiveRows) {
  const map = new Map();
  for (const row of archiveRows || []) map.set(archiveRowKey(row), row);
  for (const row of dbRows || []) map.set(archiveRowKey(row), row);
  return [...map.values()].sort(compareArchiveRows);
}

const shardMemo = new Map();
async function shardOfWeb(cardId, shards = ARCHIVE_SHARDS) {
  const key = `${shards}:${cardId}`;
  const cached = shardMemo.get(key);
  if (cached !== undefined) return cached;
  const digest = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(String(cardId)));
  const shard = new DataView(digest).getUint32(0, false) % shards;
  shardMemo.set(key, shard);
  while (shardMemo.size > 5000) shardMemo.delete(shardMemo.keys().next().value);
  return shard;
}

async function sha256HexBytes(bytes) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

async function gunzipWebBounded(gzBytes, maxBytes = ARCHIVE_DECODED_MAX_BYTES) {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('ARCHIVE_CORRUPT: DecompressionStream unavailable');
  }
  const ds = new globalThis.DecompressionStream('gzip');
  const stream = new Blob([gzBytes]).stream().pipeThrough(ds);
  const reader = stream.getReader();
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
        throw new Error('maxOutputLength exceeded');
      }
      chunks.push(chunk);
    }
  } catch (error) {
    throw new Error(`ARCHIVE_CORRUPT: gunzip ${error?.message || error}`);
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function decodeShardWeb(gzBytes, { month, shard } = {}) {
  const bytes = await gunzipWebBounded(gzBytes, ARCHIVE_DECODED_MAX_BYTES);
  let doc;
  try {
    doc = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error('ARCHIVE_CORRUPT: json');
  }
  if (doc?.v !== ARCHIVE_FORMAT_VERSION || !Array.isArray(doc.rows) || doc.shards !== ARCHIVE_SHARDS) {
    throw new Error('ARCHIVE_CORRUPT: header');
  }
  if ((month != null && doc.month !== month) || (shard != null && doc.shard !== shard)) {
    throw new Error(`ARCHIVE_CORRUPT: expected ${month}/${shard}, got ${doc.month}/${doc.shard}`);
  }
  const rows = doc.rows.map(tuple =>
    normalizeArchiveRowWeb({
      card_id: tuple?.[0],
      provider: tuple?.[1],
      variant: tuple?.[2],
      currency: tuple?.[3],
      snapshot_date: tuple?.[4],
      amount: tuple?.[5]
    })
  );
  for (const row of rows) {
    // 不逐列重算分片雜湊（每次請求約 30 ms CPU，免費方案只給 10 ms）：呼叫端會用整份檔案的雜湊和清單比對，寫入端也已逐列檢查。
    if (archiveMonthOf(row.snapshot_date) !== doc.month) {
      throw new Error(`ARCHIVE_CORRUPT: row outside ${doc.month}/${doc.shard}`);
    }
  }
  const digest = await sha256HexBytes(bytes);
  return { rows, digest, month: doc.month, shard: doc.shard };
}

function createWebArchiveReader({ getEnv, fetchFn, now, edgeCache = null }) {
  const cache = new Map();
  const pending = new Map();
  let manifestEntry = null;
  let manifestPending = null;
  let cachedRows = 0;

  const evict = () => {
    while (cache.size > ARCHIVE_CACHE_MAX_ENTRIES || (cachedRows > ARCHIVE_CACHE_MAX_ROWS && cache.size)) {
      const [key, value] = cache.entries().next().value;
      cache.delete(key);
      cachedRows -= value.rowCount;
    }
  };
  const drop = key => {
    const hit = cache.get(key);
    if (hit) {
      cache.delete(key);
      cachedRows -= hit.rowCount;
    }
  };

  function getStorageConfig() {
    const activeEnv = getEnv() || {};
    const baseUrl = String(activeEnv.SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = String(activeEnv.SUPABASE_SERVICE_KEY || '').trim();
    if (!baseUrl || !key) return null;
    const rawBudget = Number(activeEnv.PRICE_ARCHIVE_SHARD_BUDGET);
    const shardBudget = Number.isFinite(rawBudget) && rawBudget > 0
      ? Math.max(1, Math.floor(rawBudget))
      : DEFAULT_ARCHIVE_SHARD_BUDGET;
    return { baseUrl, key, shardBudget };
  }

  async function storageGetBytes(cfg, path, { version } = {}) {
    const encodedPath = path.split('/').map(encodeURIComponent).join('/');
    const bust = version
      ? `?v=${encodeURIComponent(version)}`
      : `?n=${now().toString(36)}${Math.random().toString(36).slice(2)}`;
    const url = `${cfg.baseUrl}/storage/v1/object/authenticated/${ARCHIVE_BUCKET}/${encodedPath}${bust}`;
    const response = await fetchFn(url, {
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`,
        'Cache-Control': 'no-cache'
      },
      signal: AbortSignal.timeout(ARCHIVE_STORAGE_TIMEOUT_MS)
    });
    if (response.status === 404) return null;
    if (response.status === 400) {
      const text = await response.clone().text().catch(() => '');
      if (/"statusCode"\s*:\s*"?404/.test(text) || /not[_ ]found/i.test(text)) return null;
    }
    if (!response.ok) {
      const text = (await response.text().catch(() => '')).slice(0, 160);
      throw new Error(`ARCHIVE_STORAGE_GET_${response.status}: ${text}`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }

  function parseManifestBytes(bytes) {
    if (!bytes) return { v: ARCHIVE_FORMAT_VERSION, months: {} };
    let doc;
    try {
      doc = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      throw new Error('ARCHIVE_MANIFEST_CORRUPT: json');
    }
    if (doc?.v !== ARCHIVE_FORMAT_VERSION || !doc.months || typeof doc.months !== 'object') {
      throw new Error('ARCHIVE_MANIFEST_CORRUPT: header');
    }
    return doc;
  }

  async function loadManifest(cfg) {
    if (manifestEntry && now() - manifestEntry.at < ARCHIVE_MANIFEST_TTL_MS) return manifestEntry.value;
    if (manifestPending) { const shared = manifestPending; return joinInFlight(shared, () => { if (manifestPending === shared) manifestPending = null; }, () => loadManifest(cfg)); }
    manifestPending = storageGetBytes(cfg, `${ARCHIVE_PREFIX}/manifest.json`)
      .then(bytes => {
        const value = parseManifestBytes(bytes);
        manifestEntry = { at: now(), value };
        return value;
      })
      .finally(() => {
        manifestPending = null;
      });
    return manifestPending;
  }

  async function loadShardRows(cfg, month, shard, expected, store) {
    const key = `${month}|${shard}|${expected}`;
    const hit = cache.get(key);
    if (hit && now() - hit.at < ARCHIVE_CACHE_TTL_MS) {
      cache.delete(key);
      cache.set(key, hit);
      return hit.byCard;
    }
    if (hit) drop(key);
    if (pending.has(key)) { const shared = pending.get(key); return joinInFlight(shared, () => { if (pending.get(key) === shared) pending.delete(key); }, () => loadShardRows(cfg, month, shard, expected, store)); }
    const task = (async () => {
      const path = `${ARCHIVE_PREFIX}/${month}/${archivePad(shard)}.json.gz`;
      // 檔名加內容雜湊就不會變：放 Edge Cache，不讓每個 isolate 都向 Supabase 下載（2.2 MB 的檔案曾一天傳 310 MB，超過免費的每月 5 GB）。
      const edgeKey = new Request(`https://cardseek-cache.invalid/price-archive/${path}?v=${expected}`);
      const saved = await edgeCache?.match?.(edgeKey).catch(() => null);
      let decoded = saved ? await saved.arrayBuffer().then(raw => decodeShardWeb(new Uint8Array(raw), { month, shard })).catch(() => null) : null;
      // 快取那份壞掉或對不上就當作沒有，重新下載並蓋掉。
      if (!decoded || archiveShortDigest(decoded.digest) !== expected) {
        let bytes = await storageGetBytes(cfg, path, { version: expected });
        if (!bytes) throw new Error(`ARCHIVE_FILE_MISSING: ${month}/${archivePad(shard)} is in the manifest but not in the bucket`);
        decoded = await decodeShardWeb(bytes, { month, shard });
        if (archiveShortDigest(decoded.digest) !== expected) {
          bytes = await storageGetBytes(cfg, path);
          decoded = bytes ? await decodeShardWeb(bytes, { month, shard }) : decoded;
          if (archiveShortDigest(decoded.digest) !== expected) {
            throw new Error(`ARCHIVE_STALE: ${month}/${archivePad(shard)} expected ${expected}, got ${archiveShortDigest(decoded.digest)}`);
          }
        }
        if (store) await edgeCache?.put?.(edgeKey, new Response(bytes, { headers: { 'Cache-Control': 'public, max-age=2592000' } })).catch(() => {});
      }
      const byCard = new Map();
      for (const row of decoded.rows) {
        const list = byCard.get(row.card_id);
        if (list) list.push(row);
        else byCard.set(row.card_id, [row]);
      }
      if (decoded.rows.length <= ARCHIVE_CACHE_MAX_ROWS) {
        cache.set(key, { at: now(), rowCount: decoded.rows.length, byCard });
        cachedRows += decoded.rows.length;
        evict();
      }
      return byCard;
    })().finally(() => {
      pending.delete(key);
    });
    pending.set(key, task);
    return task;
  }

  return {
    async rowsFor(cardIds, { from } = {}) {
      const cfg = getStorageConfig();
      if (!cfg || !cardIds?.length) return [];
      const ids = [...new Set(cardIds)];
      const wanted = new Set(ids);
      const fromMonth = from ? archiveMonthOf(from) : '0000-00';
      const doc = await loadManifest(cfg);
      const shards = [...new Set(await Promise.all(ids.map(id => shardOfWeb(id))))];
      const plan = [];
      for (const month of Object.keys(doc.months).sort()) {
        if (month < fromMonth) continue;
        for (const shard of shards) {
          const entry = doc.months[month]?.[archivePad(shard)];
          if (entry) plan.push([month, shard, entry.d]);
        }
      }
      const needed = plan.length;
      while (plan.length > cfg.shardBudget) {
        const oldest = plan[0][0];
        plan.splice(0, plan.filter(([month]) => month === oldest).length);
      }
      if (needed && !plan.length) {
        throw new Error(`ARCHIVE_SHARD_BUDGET_EXCEEDED: ${needed} shards needed, budget is ${cfg.shardBudget}`);
      }
      const out = [];
      const started = now();
      const concurrency = 4;
      for (let i = 0; i < plan.length; i += concurrency) {
        if (now() - started > ARCHIVE_READ_DEADLINE_MS) {
          throw new Error(`ARCHIVE_READ_TIMEOUT: ${i} of ${plan.length} files read`);
        }
        const loaded = await Promise.all(
          plan.slice(i, i + concurrency).map(([month, shard, digest], j) => loadShardRows(cfg, month, shard, digest, i + j < ARCHIVE_SUBREQUEST_BUDGET - 2 * plan.length))
        );
        for (const byCard of loaded) {
          for (const id of wanted) {
            for (const row of byCard.get(id) || []) {
              if (!from || row.snapshot_date >= from) out.push(row);
            }
          }
        }
      }
      return out.sort(compareArchiveRows);
    }
  };
}

function createSearchBudget(limit = SEARCH_SUBREQUEST_BUDGET) {
  // short：有查詢因為額度用完而沒送出（或被跳過），結果可能不完整。
  let used = 0, short = false;
  return {
    slow: new Set(), // 這次請求裡已經逾時的資料庫（見 searchAcrossDatabases）
    get used() { return used; },
    get remaining() { return Math.max(0, limit - used); },
    get short() { return short; },
    exhausted() { if (used >= limit) short = true; return used >= limit; },
    consume(n = 1) {
      if (used + n > limit) { short = true; return false; }
      used += n;
      return true;
    },
    charge(n = 1) {
      const count = Math.max(0, Math.floor(Number(n) || 0));
      used += count;
      return used;
    }
  };
}

function shortHash(text) {
  let h = 2166136261;
  const s = String(text || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

async function sha1Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-1', new TextEncoder().encode(String(text || '')));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function isJsonContentType(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!raw) return false;
  const mediaType = raw.split(';', 1)[0].trim();
  return mediaType === 'application/json' || mediaType.endsWith('+json');
}

async function readJsonBodyBounded(request, maxBytes) {
  const contentLength = request.headers?.get?.('content-length');
  if (contentLength !== null && contentLength !== undefined && contentLength !== '') {
    const len = Number(contentLength);
    if (Number.isFinite(len) && len > maxBytes) {
      await request.body?.cancel?.().catch(() => {});
      throw new Error('BODY_TOO_LARGE');
    }
  }
  if (!request.body || typeof request.body.getReader !== 'function') {
    const raw = new Uint8Array(await request.arrayBuffer());
    if (raw.byteLength > maxBytes) throw new Error('BODY_TOO_LARGE');
    if (!raw.byteLength) return {};
    try {
      return JSON.parse(new TextDecoder().decode(raw));
    } catch {
      throw new Error('INVALID_JSON');
    }
  }
  const reader = request.body.getReader();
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
        throw new Error('BODY_TOO_LARGE');
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  if (!total) return {};
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(merged));
  } catch {
    throw new Error('INVALID_JSON');
  }
}

/**
 * 建立 Worker 讀取 API 引擎，綁定 env、fetchFn、now 與選用的 Edge Cache，完全不使用 Node 專屬 API。
 */
export function createReadApi({ env = {}, fetchFn = globalThis.fetch, now = Date.now, edgeCache = undefined, pokemonJaEnDict = defaultPokemonJaEn } = {}) {
  let currentEnv = env;
  const db = createSupabaseClient({ env, fetchFn });
  const authSync = createAuthSyncController({
    getEnv: () => currentEnv,
    fetchFn,
    supabaseFetch: (path, opts) => db.fetchJson(path, opts),
    now
  });
  const priceReports = createPriceReports({ getEnv: () => currentEnv, supabaseFetch: (path, opts) => db.fetchJson(path, opts), accountKey: authSync.googleSyncKey, now });
  const jpyToTwdFallback = Number(env?.JPY_TO_TWD || 0.22);
  const usdToTwdFallback = Number(env?.USD_TO_TWD || 32);
  const resolvedEdgeCache = edgeCache === undefined ? (globalThis.caches?.default || null) : edgeCache;
  const cacheNamespace = shortHash([
    env?.SUPABASE_URL || '',
    env?.SUPABASE_SERVICE_KEY ? '1' : '0',
    env?.SUPABASE2_URL || '',
    env?.SUPABASE2_SERVICE_KEY ? '1' : '0',
    env?.SCRAPE_SECRET ? '1' : '0'
  ].join('|'));

  const searchYgo = createYgoProDeckClient({ fetchFn, now });
  const fetchTcgdexJa = createTcgdexPricing({ language: 'ja', fetch: fetchFn, now });
  const fetchTcgdexEn = createTcgdexPricing({ language: 'en', fetch: fetchFn, now });

  // Isolate 記憶體快取（遵守 Workers 單實例上限，避免膨脹）
  const browseCache = new Map();
  const BROWSE_CACHE_ROWS_MAX = 5000;
  const BROWSE_CACHE_BYTES_MAX = 12 * 1024 * 1024;
  const BROWSE_CACHE_KEYS_MAX = 200;
  const SNAPSHOT_TTL_MS = Math.max(1000, Number(env?.CATALOG_SNAPSHOT_CACHE_MS) || BROWSE_CACHE_MS);
  const COVERAGE_TTL_MS = Math.max(1000, Number(env?.CATALOG_SNAPSHOT_CACHE_MS) || 60 * 60 * 1000);
  const SNAPSHOT_MAX_STALE_MS = Math.max(1000, Number(env?.CATALOG_SNAPSHOT_MAX_STALE_MS) || 24 * 60 * 60 * 1000);
  const CATALOG_CACHE_TTL_MS = Number(env?.CATALOG_CACHE_TTL_MS ?? 600000);
  const PRODUCT_CACHE_TTL_MS = Number(env?.PRODUCT_CACHE_TTL_MS ?? 600000);

  const fxCache = { data: null, expiresAt: 0 };
  let fxPending = null;
  const catalogHealthCache = createBoundedSnapshotCache({ ttlMs: SNAPSHOT_TTL_MS, maxStaleMs: SNAPSHOT_MAX_STALE_MS, now, serveStaleWhileRevalidate: true });
  const CATALOG_HEALTH_KV_KEY = 'snapshot:catalog-health:v1';
  const CATALOG_HEALTH_KV_TTL_MS = 24 * 60 * 60 * 1000;
  const CATALOG_HEALTH_REFRESH_CLAIM_MS = 15 * 60 * 1000;
  let catalogHealthKvRefreshPending = null;
  const catalogCoverageFallbackCache = createBoundedSnapshotCache({ ttlMs: COVERAGE_TTL_MS, maxStaleMs: SNAPSHOT_MAX_STALE_MS, now, serveStaleWhileRevalidate: true });
  const trendCache = { data: null, expiresAt: 0, promise: null };
  const TREND_CACHE_MS = 5 * 60 * 1000;
  const storageCaches = {
    main: { data: null, expiresAt: 0, promise: null, retryAt: 0 },
    ip2: { data: null, expiresAt: 0, promise: null, retryAt: 0 }
  };
  let productCache = { value: null, at: 0, pending: null };
  let catalogCache = { value: null, at: 0, pending: null };
  const seriesIndexCache = new WeakMap();
  const seriesByIdCache = new WeakMap();
  const localCardSearchCache = new WeakMap();
  const catalogJsonCache = new WeakMap();
  const productJsonCache = new WeakMap();
  const marketFxCacheable = new WeakMap();
  const SEARCH_CACHE_TTL_MS = 600000;
  const SEARCH_CACHE_MAX = 150;
  const searchCache = new Map();
  let rankedPageMissingUntil = 0;
  let numberRpcMissingUntil = 0, numberRpcSlowUntil = 0;
  let rankedSeriesMissingUntil = 0;
  // 兩庫各記一份：第二庫還沒有 search_cards_by_rarity 時，不能連主庫的稀有度搜尋一起停掉。
  const rankedRarityMissingUntil = { main: 0, ip2: 0 };
  const sortKeysDown = {};
  const CARD_CACHE_TTL_MS = 600000;
  const CARD_CACHE_MAX = 200;
  const cardCache = new Map();
  const MARKET_CACHE_MAX = 150;
  const marketCache = new Map();
  let catalogEventsCache = null;
  const priceMoversCache = createBoundedSnapshotCache({ ttlMs: 3600000, maxStaleMs: 24 * 60 * 60 * 1000, now, serveStaleWhileRevalidate: true });
  const hotCardsCache = createBoundedSnapshotCache({ ttlMs: 3600000, maxStaleMs: 24 * 60 * 60 * 1000, now, serveStaleWhileRevalidate: true });
  const browseFacetFailures = new Map();
  const seriesBundleCache = new WeakMap();
  const priceHistoryCache = new Map();
  const archiveReader = createWebArchiveReader({ getEnv: () => currentEnv, fetchFn, now, edgeCache: resolvedEdgeCache });
  const seoCache = new Map();
  const gradedCache = new Map();
  const gradedPending = new Map();
  let gradedQuota = { day: '', used: 0, syncedFromKv: false, lastWriteUsed: 0, lastWriteAt: 0 };
  const ebayCache = new Map();
  const ebayPending = new Map();
  let ebayToken = null;
  let ebayTokenPending = null;
  let ebayQuota = { day: '', used: 0, syncedFromKv: false, lastWriteUsed: 0, lastWriteAt: 0 };
  const shopCache = new Map();
  const shopPending = new Map();
  const shopLookups = new Map();
  const ONEPIECE_IMG_CONCURRENCY = 4;
  const ONEPIECE_IMG_QUEUE_TIMEOUT_MS = 4000;
  // 名額以租約記錄：Workers 裡請求被取消時 finally 可能永遠不跑，舊租約逾時就收回，避免 4 個名額全卡死。
  const ONEPIECE_IMG_LEASE_MS = 30000;
  const onePieceImgLeases = new Set();
  const onePieceImgQueue = [];
  const onePieceImgPending = new Map();

  function reclaimStaleOnePieceLeases() {
    const cutoff = now() - ONEPIECE_IMG_LEASE_MS;
    for (const lease of onePieceImgLeases) if (lease.at < cutoff) onePieceImgLeases.delete(lease);
  }

  function takeOnePieceLease() {
    const lease = { at: now() };
    onePieceImgLeases.add(lease);
    return lease;
  }

  function acquireOnePieceSlot() {
    reclaimStaleOnePieceLeases();
    if (onePieceImgLeases.size < ONEPIECE_IMG_CONCURRENCY) return Promise.resolve(takeOnePieceLease());
    return new Promise((resolve, reject) => {
      const entry = {
        settled: false,
        resolve,
        timer: setTimeout(() => {
          if (entry.settled) return;
          entry.settled = true;
          const idx = onePieceImgQueue.indexOf(entry);
          if (idx !== -1) onePieceImgQueue.splice(idx, 1);
          reject(new Error('ONEPIECE_QUEUE_TIMEOUT'));
        }, ONEPIECE_IMG_QUEUE_TIMEOUT_MS)
      };
      onePieceImgQueue.push(entry);
    });
  }

  function releaseOnePieceSlot(lease) {
    onePieceImgLeases.delete(lease);
    reclaimStaleOnePieceLeases();
    while (onePieceImgQueue.length && onePieceImgLeases.size < ONEPIECE_IMG_CONCURRENCY) {
      const next = onePieceImgQueue.shift();
      if (next.settled) continue;
      next.settled = true;
      clearTimeout(next.timer);
      next.resolve(takeOnePieceLease());
    }
  }

  async function fetchOnePieceImageOnce(href, timeoutMs) {
    let response;
    try {
      response = await fetchFn(href, {
        redirect: 'manual', // Workers fetch 不支援 'error'，會直接丟例外
        headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8', 'User-Agent': 'CardSeek/1.0 (+https://cardseektcg.com; contact@cardseektcg.com)' },
        signal: AbortSignal.timeout(timeoutMs) // 取得並行名額進入 fetchFn 才計時，避免排隊消耗請求逾時額度
      });
    } catch {
      return { ok: false, retryable: true, error: '官方卡圖暫時無法讀取' };
    }
    if (response.status >= 300 && response.status < 400) {
      response.body?.cancel?.().catch(() => {});
      return { ok: false, error: '官方卡圖暫時無法讀取' };
    }
    const contentType = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const length = Number(response.headers.get('content-length') || 0);
    if (!response.ok || !ONEPIECE_IMAGE_MIMES.has(contentType) || (length && length > ONEPIECE_IMAGE_MAX_BYTES)) {
      response.body?.cancel?.().catch(() => {});
      return { ok: false, error: '官方卡圖回應無效' };
    }
    try {
      const body = await readBoundedBytes(response, ONEPIECE_IMAGE_MAX_BYTES);
      return { ok: true, body, contentType };
    } catch (error) {
      return { ok: false, retryable: error?.code !== 'IMAGE_TOO_LARGE', error: error?.code === 'IMAGE_TOO_LARGE' ? '官方卡圖超過大小限制' : '官方卡圖暫時無法讀取' };
    }
  }

  // 官方圖床會間歇卡住 Cloudflare 回源（2026-12-19 實測：CF 快取命中幾毫秒，回源一律逾時），各節點 Edge Cache 又會被淘汰；
  // 抓成功過的圖也放進 R2（CARD_IMAGES）當全球共用快取，之後先讀 R2。
  // 隱私說明與 ADR 0052／0057 承諾「不永久轉存、快取最多 30 天」：bucket 設 30 天自動刪除，讀取時也不用超過 30 天的檔。
  // shortcut: R2 鍵不含 ?版本號，官方換圖同網址時最多留舊圖 30 天。
  const ONEPIECE_R2_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
  const onePieceR2Key = href => { const u = new URL(href); return `img/${u.hostname}${u.pathname}`; };
  async function readOnePieceR2(href) {
    const bucket = currentEnv?.CARD_IMAGES;
    if (!bucket || typeof bucket.get !== 'function') return null;
    try {
      const obj = await bucket.get(onePieceR2Key(href));
      if (!obj) return null;
      if (obj.uploaded && now() - new Date(obj.uploaded).getTime() > ONEPIECE_R2_MAX_AGE_MS) return null;
      const contentType = String(obj.httpMetadata?.contentType || '').toLowerCase();
      if (!ONEPIECE_IMAGE_MIMES.has(contentType)) return null;
      const body = new Uint8Array(await obj.arrayBuffer());
      return body.byteLength ? { ok: true, body, contentType } : null;
    } catch (error) {
      console.error('onepiece r2 read failed', error?.message || error);
      return null;
    }
  }
  async function writeOnePieceR2(href, result) {
    const bucket = currentEnv?.CARD_IMAGES;
    if (!bucket || typeof bucket.put !== 'function' || !result.body?.byteLength) return;
    try {
      await bucket.put(onePieceR2Key(href), result.body, { httpMetadata: { contentType: result.contentType } });
    } catch (error) {
      console.error('onepiece r2 write failed', error?.message || error);
    }
  }

  // 回源失敗時在 R2 留一個 miss/ 記號（內容是原網址），由 GitHub Actions（不經 Cloudflare，官方圖床連得上）
  // 定時補抓進 img/（scripts/fill-card-image-misses.mjs）。同一個 isolate 同一張只記一次。
  const onePieceMissMarked = new Set();
  async function markOnePieceMiss(href) {
    const bucket = currentEnv?.CARD_IMAGES;
    if (!bucket || typeof bucket.put !== 'function') return;
    const key = `miss/${onePieceR2Key(href).slice('img/'.length)}`;
    if (onePieceMissMarked.has(key)) return;
    if (onePieceMissMarked.size > 5000) onePieceMissMarked.clear();
    onePieceMissMarked.add(key);
    try {
      await bucket.put(key, href, { httpMetadata: { contentType: 'text/plain' } });
    } catch (error) {
      console.error('onepiece r2 miss mark failed', error?.message || error);
    }
  }

  async function fetchOnePieceImageBytes(targetHref) {
    const stored = await readOnePieceR2(targetHref);
    if (stored) return stored;
    const result = await fetchOnePieceImageFromOrigin(targetHref);
    if (result.ok) await writeOnePieceR2(targetHref, result);
    else if (result.retryable === true) await markOnePieceMiss(targetHref);
    return result;
  }

  async function fetchOnePieceImageFromOrigin(targetHref) {
    // 排隊超過 4 秒直接放棄，避免卡住 Worker 並減輕官方圖床堆積壓力。
    let lease;
    try {
      lease = await acquireOnePieceSlot();
    } catch {
      return { ok: false, error: '官方卡圖暫時無法讀取' };
    }
    try {
      const first = await fetchOnePieceImageOnce(targetHref, 6000);
      // 官方圖床偶爾對某個「?版本號」網址在部分 Cloudflare 節點卡住不回應；同一張圖不帶版本號通常立刻回來，只重試這一次。
      const bare = new URL(targetHref);
      if (first.ok || !first.retryable || !bare.search) return first;
      bare.search = '';
      return await fetchOnePieceImageOnce(bare.href, 8000);
    } finally {
      releaseOnePieceSlot(lease);
    }
  }

  function publicReason(label, error) {
    console.error(label, error?.message || error);
    return UPSTREAM_ERROR;
  }

  function jsonRes(status, body, extraHeaders = {}) {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...extraHeaders
      }
    });
  }

  function canonicalEdgeKeyRequest(scope, pathname, params = null) {
    const search = new URLSearchParams();
    if (params && typeof params === 'object') {
      for (const key of Object.keys(params).sort()) {
        const value = params[key];
        if (value === null || value === undefined || value === '') continue;
        search.set(key, String(value));
      }
    }
    const qs = search.toString();
    return new Request(`https://cardseek-cache.invalid/${cacheNamespace}/${scope}${pathname}${qs ? `?${qs}` : ''}`, { method: 'GET' });
  }

  function writeEdgeCache(ctx, cacheReq, response, cacheControlForEdge = null) {
    if (!resolvedEdgeCache || typeof resolvedEdgeCache.put !== 'function') return;
    let toStore = response.clone();
    if (cacheControlForEdge) {
      const headers = new Headers(toStore.headers);
      const fresh = Number(/max-age=(\d+)/.exec(cacheControlForEdge)?.[1]), stale = Number(/stale-while-revalidate=(\d+)/.exec(cacheControlForEdge)?.[1]);
      headers.set('Cache-Control', stale ? `public, max-age=${fresh + stale}` : cacheControlForEdge);
      if (stale) headers.set(EDGE_FRESH_UNTIL, String(now() + fresh * 1000));
      toStore = new Response(toStore.body, { status: toStore.status, statusText: toStore.statusText, headers });
    }
    const task = resolvedEdgeCache.put(cacheReq, toStore).catch(() => {});
    if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task);
  }

  // 過了新鮮期的回應帶 EDGE_STALE，由 handleWithRefresh 收掉並在背景更新；更新那一次（reqState.refresh）不讀快取。
  async function matchEdgeCache(cacheReq, clientCacheControl = null, reqState = null) {
    if (reqState?.refresh || !resolvedEdgeCache || typeof resolvedEdgeCache.match !== 'function') return null;
    try {
      const hit = await resolvedEdgeCache.match(cacheReq);
      if (!hit) return null;
      if (!clientCacheControl) return hit;
      const headers = new Headers(hit.headers);
      headers.set('Cache-Control', clientCacheControl);
      const freshUntil = Number(headers.get(EDGE_FRESH_UNTIL));
      headers.delete(EDGE_FRESH_UNTIL);
      if (freshUntil && now() >= freshUntil) headers.set(EDGE_STALE, '1');
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    } catch {
      return null;
    }
  }

  function browseCacheBytes(data) {
    const known = getResponseByteSize(data);
    if (known !== null) return known;
    try {
      return JSON.stringify(data)?.length || 0;
    } catch {
      return 0;
    }
  }

  function trimBrowseCacheBytes() {
    let total = 0;
    for (const entry of browseCache.values()) total += entry.bytes || 0;
    for (const [entryKey, entry] of browseCache) {
      if (total <= BROWSE_CACHE_BYTES_MAX) break;
      if (entry.bytes) {
        browseCache.delete(entryKey);
        total -= entry.bytes;
      }
    }
  }

  async function cachedBrowseRows(key, loader, ttlMs = BROWSE_CACHE_MS) {
    const current = now();
    const cached = browseCache.get(key);
    if (cached?.data && cached.expiresAt > current) return cached.data;
    if (cached?.promise) return joinInFlight(cached.promise, () => { if (browseCache.get(key) === cached) browseCache.delete(key); }, () => cachedBrowseRows(key, loader, ttlMs));
    const promise = Promise.resolve().then(loader).then(data => {
      if (Array.isArray(data) && data.length > BROWSE_CACHE_ROWS_MAX) {
        browseCache.delete(key);
      } else {
        const bytes = browseCacheBytes(data);
        if (bytes > BROWSE_CACHE_BYTES_MAX / 2) browseCache.delete(key);
        else {
          browseCache.set(key, { data, expiresAt: now() + ttlMs, bytes });
          trimBrowseCacheBytes();
        }
      }
      return data;
    }).catch(error => {
      browseCache.delete(key);
      throw error;
    });
    browseCache.set(key, { promise, expiresAt: current + ttlMs });
    for (const [entryKey, entry] of browseCache) {
      if (entry.data && entry.expiresAt <= current) browseCache.delete(entryKey);
    }
    while (browseCache.size > BROWSE_CACHE_KEYS_MAX) browseCache.delete(browseCache.keys().next().value);
    return promise;
  }

  // ---- 匯率（純讀取，絕不在 Worker 寫入資料庫）----
  async function loadStoredTwdRates() {
    try {
      const rows = await db.fetchJson('/exchange_rates?select=currency,rate_to_twd,rate_date,source,fetched_at&order=fetched_at.desc&limit=30', { db: 'main' });
      if (!Array.isArray(rows) || !rows.length) return null;
      const latest = new Map();
      for (const row of rows) if (!latest.has(row.currency)) latest.set(row.currency, row);
      if (!['JPY', 'USD', 'EUR'].every(c => latest.has(c))) return null;
      const times = [...latest.values()].map(r => new Date(r.fetched_at).getTime()).filter(Number.isFinite).sort((a, b) => b - a);
      if (!times[0]) return null;
      const rates = { TWD: 1 };
      for (const [currency, row] of latest) {
        const rate = Number(row.rate_to_twd);
        if (Number.isFinite(rate) && rate > 0) rates[currency] = rate;
      }
      return {
        rates,
        updatedAt: latest.get('JPY')?.rate_date || null,
        fetchedAt: new Date(times[0]).toISOString(),
        source: `Supabase cache (${latest.get('JPY')?.source || 'unknown'})`
      };
    } catch {
      return null;
    }
  }

  async function getTwdRates() {
    const current = now();
    if (fxCache.data && fxCache.expiresAt > current) return { data: fxCache.data, cacheable: true };
    if (fxPending) { const shared = fxPending; return joinInFlight(shared, () => { if (fxPending === shared) fxPending = null; }, () => getTwdRates()); }
    const task = (async () => {
      const stored = db.supabaseConfigured() ? await loadStoredTwdRates() : null;
      const storedAge = stored ? current - new Date(stored.fetchedAt).getTime() : Infinity;
      if (storedAge < FX_CACHE_MS) {
        fxCache.data = stored;
        fxCache.expiresAt = current + Math.max(60000, FX_CACHE_MS - storedAge);
        return { data: stored, cacheable: true };
      }
      const fallback = stored || {
        rates: { TWD: 1, JPY: jpyToTwdFallback, USD: usdToTwdFallback, EUR: 35 },
        updatedAt: null,
        fetchedAt: new Date(current).toISOString(),
        source: 'fallback'
      };
      try {
        const response = await fetchFn('https://open.er-api.com/v6/latest/TWD', { signal: AbortSignal.timeout(12000) });
        if (!response.ok) throw new Error(`FX_${response.status}`);
        const body = await response.json();
        const rates = { TWD: 1 };
        if (body.result !== 'success') throw new Error('FX_RESULT');
        for (const currency of ['JPY', 'USD', 'EUR', 'KRW', 'HKD', 'CNY']) {
          const value = Number(body.rates?.[currency]);
          if (Number.isFinite(value) && value > 0) rates[currency] = 1 / value;
        }
        if (!['JPY', 'USD', 'EUR'].every(c => rates[c])) throw new Error('FX_INCOMPLETE');
        const jump = storedAge < FX_JUMP_WINDOW_MS && fxJump(stored.rates, rates);
        if (jump) throw new Error(`FX_JUMP_${jump}`);
        const data = {
          rates,
          updatedAt: body.time_last_update_utc ? new Date(body.time_last_update_utc).toISOString().slice(0, 10) : null,
          fetchedAt: new Date(now()).toISOString(),
          source: 'ExchangeRate-API'
        };
        fxCache.data = data;
        fxCache.expiresAt = now() + FX_CACHE_MS;
        return { data, cacheable: true };
      } catch (error) {
        console.error('fx fetch failed', error?.message || error);
        fxCache.data = fallback;
        fxCache.expiresAt = now() + 60 * 60 * 1000;
        return { data: fallback, cacheable: false };
      }
    })().finally(() => {
      if (fxPending === task) fxPending = null;
    });
    fxPending = task;
    return task;
  }

  // ---- Storage / Health ----
  function loadStorageReport(targetDb = 'main') {
    if (!(targetDb === 'ip2' ? db.secondDbConfigured() : db.supabaseConfigured())) return Promise.resolve(null);
    const cache = storageCaches[targetDb];
    const current = now();
    if (cache.data && cache.expiresAt > current) return Promise.resolve(cache.data);
    if (cache.promise) { const shared = cache.promise; return joinInFlight(shared, () => { if (cache.promise === shared) cache.promise = null; }, () => loadStorageReport(targetDb)); }
    if (current < cache.retryAt) return Promise.resolve(cache.data);
    // 公開狀態只看總大小；db_size_report 還會算各表排名，每次約 219 ms，這支約 10 ms。
    return cache.promise = db.fetchJson('/rpc/cardscope_db_size_bytes', {
      db: targetDb,
      method: 'POST',
      body: '{}',
      timeoutMs: 15000
    }).then(bytes => {
      if (!(Number(bytes) > 0)) throw new Error('bad cardscope_db_size_bytes');
      const report = { databaseBytes: Number(bytes) };
      cache.data = report;
      cache.expiresAt = now() + 60 * 60 * 1000;
      return report;
    }).catch(error => {
      console.warn('db size lookup failed', targetDb, error?.message);
      cache.retryAt = now() + 60 * 1000;
      return cache.data;
    }).finally(() => {
      cache.promise = null;
    });
  }

  async function loadCatalogHealth(ctx = null) {
    const cacheOpts = { waitUntil: p => ctx?.waitUntil?.(p) };
    if (!db.supabaseConfigured()) {
      const snapshot = await catalogHealthCache.get(async () => buildFallbackCatalogCoverage(getFallbackCatalogCopy(), {}, now()), cacheOpts);
      return { ...snapshot.data, cache: snapshot.cache, policy: sourcePolicySummary(), _fallback: false };
    }
    try {
      const cached = await readSnapshotAllowPartial(catalogHealthCache, async () => {
        const policies = imageDisplayPolicies();
        const mainSnapshot = async () => {
          try {
            return await db.fetchJson('/rpc/catalog_health_snapshot_v2', {
              db: 'main',
              method: 'POST',
              body: JSON.stringify({ p_display_policies: policies }),
              timeoutMs: 60000
            });
          } catch (v2Error) {
            console.error('catalog health v2 snapshot failed; falling back to legacy snapshot', v2Error?.message || v2Error);
            const legacy = await db.fetchJson('/rpc/catalog_health_snapshot', { db: 'main', method: 'POST', body: '{}' });
            return { ...legacy, metricStatus: { ...(legacy.metricStatus || {}), images: 'legacy-strict' }, healthCompatibilityWarning: 'v2 snapshot unavailable' };
          }
        };
        // 第二庫的遊戲（UNION ARENA、遊戲王）也算進健康頁；第二庫失敗或逾時只回主庫的結果。
        const [main, second] = await Promise.all([
          mainSnapshot(),
          db.secondDbConfigured() ? loadSecondHealthSnapshot((path, options) => db.fetchJson(path, { db: 'ip2', ...options }), policies) : null
        ]);
        const merged = mergeHealthSnapshots(main, second);
        // 第二庫設了卻沒讀到：這份只有主庫的結果不進快取。
        if (db.secondDbConfigured() && !second) throwPartial('HEALTH', merged);
        return merged;
      }, cacheOpts);
      return { ...cached.data, policy: sourcePolicySummary(), cache: cached.cache, _fallback: false };
    } catch (error) {
      // Worker 不得在 RPC 雙雙失敗時退回全庫掃描（會超過 CPU／subrequest 上限），直接退回靜態備援摘要。
      const reason = publicReason('catalog health failed', error);
      const fallback = buildFallbackCatalogCoverage(getFallbackCatalogCopy(), {}, now());
      return { ...fallback, policy: sourcePolicySummary(), healthFallbackReason: reason, _fallback: true };
    }
  }

  // ---- Catalog & Products ----
  async function loadSecondDbCatalogRows(counter = { count: 0 }) {
    if (!db.secondDbConfigured()) return { games: [], series: [] };
    try {
      return await withTimeout((async () => {
        const [games, series] = await Promise.all([
          (counter.count++, db.fetchJson(CATALOG_GAMES_PATH, { db: 'ip2', timeoutMs: db.secondDbTimeoutMs })),
          db.fetchAll(CATALOG_SERIES_PATH, 1000, { db: 'ip2', maxPages: 15, timeoutMs: db.secondDbTimeoutMs })
            .then(rows => { counter.count += Math.floor((rows?.length || 0) / 1000) + 1; return rows; }, err => { counter.count++; throw err; })
        ]);
        return { games: games || [], series: series || [] };
      })(), db.secondDbTimeoutMs, 'SECOND_DB_TIMEOUT');
    } catch (error) {
      console.error('second database catalog failed; main catalog only', error?.message || error);
      return { games: [], series: [], failed: true };
    }
  }

  async function loadCatalogUncached(counter = { count: 0 }) {
    const catalog = await loadCatalogRaw(counter);
    return db.secondDbConfigured() ? catalog : omitSecondDbGames(catalog);
  }

  async function loadCatalogRaw(counter = { count: 0 }) {
    const fallback = getFallbackCatalogCopy();
    if (!db.supabaseConfigured()) return canonicalizeCatalog({ ...fallback, source: 'catalog.json' });
    try {
      const [games, series, cards, second] = await Promise.all([
        (counter.count++, db.fetchJson(CATALOG_GAMES_PATH, { db: 'main' })),
        db.fetchAll(CATALOG_SERIES_PATH, 1000, { db: 'main', maxPages: 15 })
          .then(rows => { counter.count += Math.floor((rows?.length || 0) / 1000) + 1; return rows; }, err => { counter.count++; throw err; }),
        (counter.count++, db.fetchJson('/tcg_cards?select=id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases&order=created_at.asc&limit=250', { db: 'main' })),
        loadSecondDbCatalogRows(counter)
      ]);
      const cardIds = (cards || []).map(c => `"${String(c.id).replaceAll('"', '')}"`).join(',');
      const [printings, images] = cardIds
        ? await Promise.all([
            db.fetchAll(`/tcg_printings?${new URLSearchParams({ select: BROWSE_PRINTING_SELECT, card_id: `in.(${cardIds})` })}`, 1000, { db: 'main', maxPages: 10 })
              .then(rows => { counter.count += Math.floor((rows?.length || 0) / 1000) + 1; return rows; }, err => { counter.count++; throw err; }),
            (counter.count++, db.fetchJson(`/card_images?${new URLSearchParams({ select: BROWSE_IMAGE_SELECT, card_id: `in.(${cardIds})`, order: 'is_primary.desc,fetched_at.desc', limit: '1000' })}`, { db: 'main' }).catch(() => []))
          ])
        : [[], []];
      const printingByCard = new Map();
      const imageByCard = new Map();
      for (const p of printings || []) {
        const list = printingByCard.get(p.cardId) || [];
        list.push(p);
        printingByCard.set(p.cardId, list);
      }
      for (const i of images || []) {
        const list = imageByCard.get(i.cardId) || [];
        list.push(i);
        imageByCard.set(i.cardId, list);
      }
      const databaseCards = (cards || []).map(c => hydrateBrowseCard(c, printingByCard, imageByCard));
      const merged = {
        version: 3,
        updatedAt: new Date(now()).toISOString(),
        source: 'supabase+catalog.json',
        // 第二庫失敗只剩主庫：借用 fallbackReason 讓這份不進快取、不寫邊緣快取。
        ...(second.failed ? { fallbackReason: 'second database unavailable; partial catalog' } : {}),
        games: mergeCatalogRows(fallback.games, [...(games || []), ...second.games]),
        series: mergeCatalogRows(fallback.series, [...(series || []), ...second.series], { keepFallbackOnly: false }),
        cards: mergeCatalogRows(fallback.cards, databaseCards, { keepFallbackOnly: false })
      };
      return canonicalizeCatalog(merged);
    } catch (error) {
      return canonicalizeCatalog({ ...fallback, source: 'catalog.json', fallbackReason: publicReason('catalog load failed; using catalog.json', error) });
    }
  }

  async function saveCatalogLikeKv(activeEnv, kvKey, value, secondDb) {
    const at = now();
    const existing = parseKvJson(await readKvRaw(activeEnv, kvKey));
    const existingAt = Date.parse(existing?.savedAt || '');
    if (existing?.secondDb === secondDb && Number.isFinite(existingAt) && at - existingAt < CATALOG_KV_TTL_MS) return;
    await writeKvRaw(activeEnv, kvKey, {
      savedAt: new Date(at).toISOString(),
      secondDb,
      value
    }, 7 * 86400);
  }

  function loadCatalogShared(ctx = null, { budget = null } = {}) {
    const activeEnv = currentEnv;
    const hasKv = Boolean(activeEnv?.SNAPSHOT_KV || activeEnv?.CARDSCOPE_KV);
    const effectiveTtlMs = hasKv ? Math.max(CATALOG_CACHE_TTL_MS, CATALOG_KV_TTL_MS) : CATALOG_CACHE_TTL_MS;
    const secondDb = db.secondDbConfigured();
    const refresh = (chargeBudget = false) => {
      if (!catalogCache.pending) {
        const counter = { count: 0 };
        const task = loadCatalogUncached(counter).then(value => {
          if (!value.fallbackReason) {
            catalogCache = { value, at: now(), pending: null };
            if (db.supabaseConfigured() && hasKv) {
              const kvWrite = saveCatalogLikeKv(activeEnv, CATALOG_KV_KEY, value, secondDb).catch(() => {});
              ctx?.waitUntil?.(kvWrite);
            }
          } else {
            catalogCache.pending = null;
          }
          return value;
        }, error => {
          catalogCache.pending = null;
          throw error;
        });
        catalogCache.pending = task;
        return chargeBudget && budget ? task.finally(() => { budget.charge(counter.count); }) : task;
      }
      const shared = catalogCache.pending;
      return joinInFlight(shared, () => { if (catalogCache.pending === shared) catalogCache.pending = null; }, () => refresh(chargeBudget));
    };
    if (catalogCache.value) {
      if (now() - catalogCache.at >= effectiveTtlMs) {
        const task = refresh(false).catch(() => {});
        ctx?.waitUntil?.(task);
      }
      return Promise.resolve(catalogCache.value);
    }
    if (db.supabaseConfigured() && hasKv) {
      return (async () => {
        const kvStored = parseKvJson(await readKvRaw(activeEnv, CATALOG_KV_KEY));
        const savedAtMs = Date.parse(kvStored?.savedAt || '');
        if (kvStored?.value && kvStored.secondDb === secondDb && Number.isFinite(savedAtMs)) {
          catalogCache = { value: kvStored.value, at: savedAtMs, pending: null };
          if (now() - savedAtMs >= CATALOG_KV_TTL_MS) {
            const task = refresh(false).catch(() => {});
            ctx?.waitUntil?.(task);
          }
          return kvStored.value;
        }
        return refresh(true);
      })();
    }
    return refresh(true);
  }

  async function loadStoredProducts() {
    if (!db.supabaseConfigured()) return [];
    const productsPath = '/tcg_products?select=id,game:game_id,seriesId:series_id,officialCode:official_code,productType:product_type,nameZh:name_zh,nameJa:name_ja,name:name_en,nameKo:name_ko,region,language,releaseDate:release_date,imageUrl:image_url,imageKind:image_kind,source,sourceUrl:source_url,metadata&order=release_date.desc.nullslast';
    let secondFailed = false;
    const [mainRows, secondRows] = await Promise.all([
      db.fetchAll(productsPath, 1000, { db: 'main', maxPages: 20 }),
      db.secondDbConfigured()
        ? withTimeout(db.fetchAll(productsPath, 1000, { db: 'ip2', maxPages: 20, timeoutMs: db.secondDbTimeoutMs }), db.secondDbTimeoutMs, 'SECOND_DB_TIMEOUT').catch(error => { console.error('second database products failed; main products only', error?.message || error); secondFailed = true; return []; })
        : []
    ]);
    const stored = [...mainRows, ...secondRows].map(row => ({
      ...row,
      versionLabel: regionLabel(row.region, row.language, row.game),
      cardsCount: row.metadata?.cardsCount ?? row.metadata?.total ?? null
    }));
    // 第二庫失敗時商品清單少了遊戲，標成 partial 讓它不被快取。
    stored.partial = secondFailed;
    return stored;
  }

  async function loadProductSetsUncached() {
    let storedFailed = false;
    const stored = await loadStoredProducts().catch(() => { storedFailed = true; return []; });
    if (stored.partial) storedFailed = true;
    const curated = buildCuratedProducts(getFallbackCatalogCopy());
    const twSeriesNames = new Map();
    if (db.supabaseConfigured()) {
      try {
        const rows = await db.fetchAll('/tcg_series?select=game:game_id,code:official_code,nameZh:name_zh,source&region=eq.TW&name_zh=not.is.null', 1000, { db: 'main', maxPages: 20 });
        for (const row of rows) {
          const key = `${row.game}:${String(row.code || '').toUpperCase()}`;
          if (!twSeriesNames.has(key) || row.source === 'asia-pokemon-card-official-tw') twSeriesNames.set(key, row.nameZh);
        }
      } catch (error) {
        console.error('tw series names for products failed', error?.message || error);
      }
    }
    const { products, series } = buildProductSetsFromSources({ stored, curated, twSeriesNames, seriesTranslations: SERIES_ZH_ENTRIES });
    return storedFailed ? { products, series, partial: true } : { products, series };
  }

  async function loadProductSets(ctx = null) {
    const activeEnv = currentEnv;
    const hasKv = Boolean(activeEnv?.SNAPSHOT_KV || activeEnv?.CARDSCOPE_KV);
    const effectiveTtlMs = hasKv ? Math.max(PRODUCT_CACHE_TTL_MS, CATALOG_KV_TTL_MS) : PRODUCT_CACHE_TTL_MS;
    const secondDb = db.secondDbConfigured();
    const refresh = () => {
      if (!productCache.pending) {
        productCache.pending = loadProductSetsUncached().then(value => {
          if (!value.partial) {
            productCache = { value, at: now(), pending: null };
            if (db.supabaseConfigured() && hasKv) {
              const kvWrite = saveCatalogLikeKv(activeEnv, PRODUCTS_KV_KEY, value, secondDb).catch(() => {});
              ctx?.waitUntil?.(kvWrite);
            }
          } else {
            productCache.pending = null;
          }
          return value;
        }, error => {
          productCache.pending = null;
          throw error;
        });
        return productCache.pending;
      }
      const shared = productCache.pending;
      return joinInFlight(shared, () => { if (productCache.pending === shared) productCache.pending = null; }, refresh);
    };
    if (productCache.value) {
      if (now() - productCache.at >= effectiveTtlMs) {
        const task = refresh().catch(() => {});
        ctx?.waitUntil?.(task);
      }
      return productCache.value;
    }
    if (db.supabaseConfigured() && hasKv) {
      const kvStored = parseKvJson(await readKvRaw(activeEnv, PRODUCTS_KV_KEY));
      const savedAtMs = Date.parse(kvStored?.savedAt || '');
      if (kvStored?.value && kvStored.secondDb === secondDb && Number.isFinite(savedAtMs)) {
        productCache = { value: kvStored.value, at: savedAtMs, pending: null };
        if (now() - savedAtMs >= CATALOG_KV_TTL_MS) {
          const task = refresh().catch(() => {});
          ctx?.waitUntil?.(task);
        }
        return kvStored.value;
      }
    }
    return refresh();
  }

  // ---- Reference Prices ----
  async function referenceRpc(key, name, args) {
    let timer;
    return Promise.race([
      cachedBrowseRows(key, () => db.fetchJson(`/rpc/${name}`, { db: 'main', method: 'POST', body: JSON.stringify(args) }), 10 * 60 * 1000),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('REFERENCE_PRICE_TIMEOUT')), 1500); })
    ]).finally(() => clearTimeout(timer));
  }

  async function loadReferencePrices(ids, { prior = false } = {}) {
    const unique = [...new Set((ids || []).filter(id => typeof id === 'string' && id))].sort();
    const prices = new Map();
    if (!unique.length || !db.supabaseConfigured()) return prices;
    const hash = await sha1Hex(unique.join('|'));
    try {
      const [rows, priorRows] = await Promise.all([
        referenceRpc(`refprice:${hash}`, 'price_reference_best', { p_ids: unique }),
        prior
          ? referenceRpc(`refprior:${hash}`, 'price_reference_prior', { p_ids: unique, p_days: 7 }).catch(error => {
              console.error('reference prior lookup failed; no change shown', error?.message || error);
              return [];
            })
          : []
      ]);
      const priorByKey = new Map((Array.isArray(priorRows) ? priorRows : []).map(row => [`${row.card_id}|${row.provider}|${row.variant || ''}`, row]));
      for (const row of Array.isArray(rows) ? rows : []) {
        const price = referencePriceFromRow(row);
        if (price) prices.set(row.card_id, { ...price, ...referenceChange(price, priorByKey.get(`${row.card_id}|${price.source}|${row.variant || ''}`)) });
      }
    } catch (error) {
      prices.failed = true;
      console.error('reference price lookup failed; cards go out without it', error?.message || error);
    }
    return prices;
  }

  async function attachReferencePrices(cards, { region = null } = {}) {
    const idOf = card => (region ? searchReferenceCardId(card, region) : card.id);
    const prices = await loadReferencePrices((cards || []).map(idOf).filter(Boolean), { prior: true });
    let rates = {};
    if (prices.size) {
      try {
        rates = (await getTwdRates()).data.rates || {};
      } catch (error) {
        console.error('reference price fx failed', error?.message || error);
      }
    }
    for (const card of cards || []) {
      const lookupId = idOf(card);
      const price = lookupId ? prices.get(lookupId) : null;
      const rate = Number(rates[price?.currency]);
      if (price) {
        const extra = lookupId !== card.id ? { cardId: lookupId } : {};
        card.referencePrice = rate > 0 ? { ...price, ...extra, amountTwd: Math.round(price.amount * rate) } : { ...price, ...extra };
      }
    }
    return Object.assign(cards, { referenceFailed: !!prices.failed });
  }

  async function seriesPriceMap(cards, sort) {
    if (!BROWSE_PRICE_SORTS.has(sort)) return null;
    const prices = await loadReferencePrices(cards.map(card => card.id));
    let usdToEur = null;
    if ([...prices.values()].some(price => price.currency === 'USD')) {
      try {
        const r = (await getTwdRates()).data.rates || {};
        usdToEur = Number(r.USD) / Number(r.EUR) || null;
      } catch (error) {
        console.error('series price fx failed', error?.message || error);
      }
    }
    return new Map([...prices].flatMap(([id, price]) => price.currency === 'EUR' ? [[id, price.amount]] : usdToEur ? [[id, Math.round(price.amount * usdToEur * 100) / 100]] : []));
  }

  async function seriesReferencePricedCount(game, cards) {
    if (game !== 'pokemon' || !cards?.length) return null;
    const prices = await loadReferencePrices(cards.map(card => card.id));
    return prices.failed ? null : prices.size;
  }

  // ---- Browse (/api/cards) ----
  async function loadDatabasePageRelations(table, select, cardIds, targetDb, { legacySelect = null } = {}) {
    if (!cardIds.length) return [];
    try {
      return await db.fetchAll(databaseRelationQuery(table, select, cardIds), 1000, { db: targetDb, maxPages: 10 });
    } catch (error) {
      if (!legacySelect) throw error;
      const rows = await db.fetchAll(databaseRelationQuery(table, legacySelect, cardIds), 1000, { db: targetDb, maxPages: 10 });
      return table === 'card_images' ? rows.map(row => ({ ...row, imageRightsStatus: 'not-provided' })) : rows;
    }
  }

  async function loadDatabaseRelationsForCards(table, select, cardIds, targetDb, { legacySelect = null } = {}) {
    const supabaseUrl = targetDb === 'ip2' ? (env?.SUPABASE2_URL || '') : (env?.SUPABASE_URL || '');
    const batches = chunkDatabaseRelationCardIds(table, select, cardIds, legacySelect, {
      batchSize: RELATION_BATCH_SIZE,
      supabaseUrl,
      maxBytes: RELATION_QUERY_MAX_BYTES
    });
    if (!batches.length) return [];
    const rows = [];
    for (let index = 0; index < batches.length; index += RELATION_QUERY_CONCURRENCY) {
      const pageRows = await Promise.all(batches.slice(index, index + RELATION_QUERY_CONCURRENCY).map(batch => loadDatabasePageRelations(table, select, batch, targetDb, { legacySelect })));
      rows.push(...pageRows.flat());
    }
    return rows;
  }

  async function loadDatabaseImages(cardIds = [], targetDb = 'main') {
    if (!Array.isArray(cardIds) || !cardIds.length) return [];
    const hash = await sha1Hex(cardIds.join('|'));
    const key = `images:${targetDb}:${hash}`;
    return cachedBrowseRows(key, async () => {
      const legacy = 'id,cardId:card_id,language,source,imageUrl:image_url,sourceUrl:source_url,isPrimary:is_primary,fetchedAt:fetched_at';
      return loadDatabaseRelationsForCards('card_images', BROWSE_IMAGE_SELECT, cardIds, targetDb, { legacySelect: legacy });
    });
  }

  function databaseFastBrowseEligible({ rarity = null, seriesId = null, sort = 'number-asc' } = {}) {
    return !rarity && !seriesId && (sort === 'number-asc' || sort === 'number-desc');
  }

  // 卡牆的資料庫原始結果也放 KV，換機房或久沒人看時不用等資料庫暖起來（冷的時候 1～6 秒）。這裡不含價格，價格每次另外即時查。
  // 只收數量固定的 key（第一頁＋常用排序、篩選數字、稀有度清單），KV 免費方案每天只有 1000 次寫入。
  // SQL 函式的輸出格式改了要把 v1 加一。
  const BROWSE_KV_SORTS = new Set(['number-asc', 'release-desc', 'rarity-desc', 'price-desc']);
  function browseKvFirst(cacheKey, loader, { ctx, useful, refresh = false, priceSort = false }) {
    return kvFirst(`browse:v1:${cacheKey}`, loader, ctx, { freshMs: (priceSort ? 3 : 12) * 3600000, maxStaleMs: (priceSort ? 6 : 24) * 3600000, useful, refresh });
  }
  // 只有寶可夢有站內參考價，價格排序只收寶可夢。
  const browsePageKvEligible = ({ game, sort, take, skip, token = '' }) => skip === 0 && !token && (take === 48 || take === 40) && BROWSE_KV_SORTS.has(sort) && (sort !== 'price-desc' || game === 'pokemon');
  const browsePageUseful = page => Array.isArray(page?.cards) && page.cards.length > 0 && Number.isFinite(Number(page.total)) && !page.unmapped;

  async function loadBrowseRarityMap(game, targetDb, { refresh = false, ctx = null } = {}) {
    const key = `rarity-values:${targetDb}:${game}`;
    if (refresh) browseCache.delete(key);
    const values = await cachedBrowseRows(
      key,
      () => browseKvFirst(key, () => db.fetchJson('/rpc/browse_rarity_values', { db: targetDb, method: 'POST', body: JSON.stringify({ p_game: game }), timeoutMs: BROWSE_HEAVY_TIMEOUT_MS }), { ctx, refresh, useful: values => Array.isArray(values) && values.length > 0 }),
      60 * 60 * 1000
    );
    return (Array.isArray(values) ? values : []).map(raw => {
      const code = rarityCanonicalCode(game, raw);
      const rank = code ? browseRarityRank(game, code) : Number.MAX_SAFE_INTEGER;
      return { raw, code, token: code ? rarityCanonicalToken(game, code) : null, rank: rank === Number.MAX_SAFE_INTEGER ? null : rank };
    });
  }

  async function browseDatabaseCardsFiltered(game, options = {}, targetDb = 'main') {
    const safeGame = String(game).replace(/[^a-z0-9-]/gi, '');
    const take = Math.min(Math.max(Number(options.limit) || 60, 1), BROWSE_PAGE_MAX);
    const skip = Math.max(Number(options.offset) || 0, 0);
    const sort = normalizeBrowseSort(options.sort, safeGame);
    const region = normalizeBrowseRegion(options.region);
    const priceSort = BROWSE_PRICE_SORTS.has(sort);
    const token = options.rarity ? rarityCanonicalToken(safeGame, options.rarity) : '';
    const rpcCall = (name, body) => db.fetchJson(`/rpc/${name}`, { db: targetDb, method: 'POST', body: JSON.stringify(body), timeoutMs: BROWSE_HEAVY_TIMEOUT_MS });

    const loadFacets = async (facetKey, rmap, refresh) => {
      if (now() - (browseFacetFailures.get(facetKey) || 0) < 60000) return null;
      try {
        const facets = await cachedBrowseRows(
          facetKey,
          () => browseKvFirst(facetKey, async () => rpcCall('browse_cards_facets', { p_game: safeGame, p_region: region || null, p_rmap: await rmap() }), { ctx: options.ctx, refresh, useful: value => Boolean(value?.rarity) && typeof value.rarity === 'object' && !value.unmapped }),
          30 * 60 * 1000
        );
        return facets && typeof facets.rarity === 'object' ? facets : null;
      } catch (error) {
        browseFacetFailures.set(facetKey, now());
        console.error('browse facets failed; page sent without them', error?.message || error);
        return null;
      }
    };

    for (let attempt = 0; ; attempt++) {
      // 只有真的要查資料庫時才需要對照表；頁面和篩選數字共用同一次。
      let rmapPending = null;
      const rmap = () => (rmapPending ??= loadBrowseRarityMap(safeGame, targetDb, { refresh: attempt > 0, ctx: options.ctx }));
      const pageKey = `rpc:browse_cards_filtered:${targetDb}:${safeGame}|${region || ''}|${token}|${sort}|${take}|${skip}${safeGame === 'yugioh' && sort.startsWith('rarity-') ? '|shown' : ''}`;
      const facetKey = `rpc:browse_cards_facets:${targetDb}:${safeGame}|${region || ''}`;
      const loadPage = async () => priceSort
        ? rpcCall('browse_cards_priced', { p_game: safeGame, p_region: region || null, p_token: token || null, p_desc: sort === 'price-desc', p_limit: take, p_offset: skip, p_rmap: await rmap() })
        : rpcCall('browse_cards_filtered', { p_game: safeGame, p_region: region || null, p_token: token || null, p_sort: sort, p_limit: take, p_offset: skip, p_rmap: await rmap() });
      const facetsPending = loadFacets(facetKey, rmap, attempt > 0); // 和這一頁同時查，自己處理錯誤
      let page;
      try {
        page = await cachedBrowseRows(pageKey, () => browsePageKvEligible({ game: safeGame, sort, take, skip, token })
          ? browseKvFirst(pageKey, loadPage, { ctx: options.ctx, useful: browsePageUseful, refresh: attempt > 0, priceSort })
          : loadPage());
      } catch (error) {
        if (!priceSort) throw error;
        console.error('price-sorted browse failed; using number order', error?.message || error);
        return { ...await browseDatabaseCardsFiltered(game, { ...options, sort: 'number-asc' }, targetDb), sortFallback: true };
      }
      const facets = await facetsPending;
      if (!page || !Array.isArray(page.cards) || !Number.isFinite(Number(page.total))) throw new Error('BROWSE_FILTERED_BAD_RESPONSE');
      if ((page.unmapped || facets?.unmapped) && attempt === 0) {
        browseCache.delete(pageKey);
        browseCache.delete(facetKey);
        continue;
      }
      const cards = page.cards.slice(0, take);
      const printingByCard = buildPrintingIndex(cards.flatMap(card => card.printings || []));
      const imageByCard = new Map(cards.map(card => [card.id, card.images || []]));
      const data = cards.map(({ printings, images, ...card }) => hydrateBrowseCard(card, printingByCard, imageByCard));
      const total = Number(page.total);
      const rarityLabels = {};
      if (facets) for (const value of Object.keys(facets.rarity)) if (value !== 'unknown') rarityLabels[value] = rarityDisplayLabel(safeGame, value);
      return {
        data,
        total,
        hasMore: skip + data.length < total,
        facets: facets ? { rarity: { ...facets.rarity }, region: { ...facets.region }, language: { ...facets.language }, rarityLabels } : null,
        facetStatus: facets ? 'complete' : 'deferred',
        limit: take,
        offset: skip,
        errors: { printings: null, images: null }
      };
    }
  }

  async function browseDatabasePageFast(game, options = {}, targetDb = 'main') {
    const safeGame = String(game).replace(/[^a-z0-9-]/gi, '');
    const take = Math.min(Math.max(Number(options.limit) || 60, 1), BROWSE_PAGE_MAX);
    const skip = Math.max(Number(options.offset) || 0, 0);
    const direction = options.sort === 'number-desc' ? 'desc' : 'asc';
    const region = normalizeBrowseRegion(options.region);
    let rpc = null;
    try {
      const pageKey = `rpc:browse_cards_page:${targetDb}:${safeGame}|${take}|${skip}|${direction}|${region || ''}`;
      const loadPage = () =>
        db.fetchJson('/rpc/browse_cards_page', {
          db: targetDb,
          method: 'POST',
          body: JSON.stringify({ p_game: safeGame, p_limit: take, p_offset: skip, p_desc: direction === 'desc', ...(region ? { p_region: region } : {}) })
        });
      rpc = await cachedBrowseRows(pageKey, () => browsePageKvEligible({ game: safeGame, sort: `number-${direction}`, take, skip })
        ? browseKvFirst(pageKey, loadPage, { ctx: options.ctx, useful: browsePageUseful })
        : loadPage());
    } catch (error) {
      console.error('browse rpc failed; using PostgREST queries', error?.message || error);
    }
    if (rpc && Array.isArray(rpc.cards) && Number.isFinite(Number(rpc.total))) {
      const cards = rpc.cards.slice(0, take);
      const printingByCard = buildPrintingIndex(cards.flatMap(card => card.printings || []));
      const imageByCard = new Map(cards.map(card => [card.id, card.images || []]));
      const data = cards.map(({ printings, images, ...card }) => hydrateBrowseCard(card, printingByCard, imageByCard));
      const total = Number(rpc.total);
      return { data, total, hasMore: skip + data.length < total, facets: null, facetStatus: 'deferred', limit: take, offset: skip, errors: { printings: null, images: null } };
    }
    if (region) return browseDatabaseCardsFiltered(game, { ...options, rarity: null }, targetDb);
    const params = new URLSearchParams({ select: BROWSE_CARD_SELECT, game_id: `eq.${safeGame}`, order: `official_card_number.${direction},id.${direction}`, limit: String(take + 1), offset: String(skip) });
    const page = await db.fetchPage(`/tcg_cards?${params}`, { db: targetDb });
    const cards = (page.data || []).slice(0, take);
    const cardIds = cards.map(card => card.id);
    const fallbackPrintingSelect = 'id,cardId:card_id,seriesId:series_id,region,language,localSetCode:local_set_code,localCardNumber:local_card_number,rarity,imageUrl:image_url,sourceUrl:source_url,releaseDate:release_date,imageRehostRequired:image_rehost_required';
    const legacyImageSelect = 'id,cardId:card_id,language,source,imageUrl:image_url,sourceUrl:source_url,isPrimary:is_primary,fetchedAt:fetched_at';
    const [printingResult, imageResult] = await Promise.all([
      loadDatabasePageRelations('tcg_printings', BROWSE_PRINTING_SELECT, cardIds, targetDb, { legacySelect: fallbackPrintingSelect }).then(rows => ({ rows, status: 'complete' })).catch(error => ({ rows: [], status: 'partial', error })),
      loadDatabasePageRelations('card_images', BROWSE_IMAGE_SELECT, cardIds, targetDb, { legacySelect: legacyImageSelect }).then(rows => ({ rows, status: 'complete' })).catch(error => ({ rows: [], status: 'unknown', error }))
    ]);
    const printingByCard = buildPrintingIndex(printingResult.rows);
    const imageByCard = new Map();
    for (const image of imageResult.rows) {
      const list = imageByCard.get(image.cardId) || [];
      list.push(image);
      imageByCard.set(image.cardId, list);
    }
    const data = cards.map(card => hydrateBrowseCard(card, printingByCard, imageByCard));
    const total = page.total ?? skip + data.length + (page.data?.length > take ? 1 : 0);
    return {
      data,
      total,
      hasMore: skip + data.length < total,
      facets: null,
      facetStatus: 'deferred',
      limit: take,
      offset: skip,
      errors: { printings: printingResult.error ? publicReason('browse printings failed', printingResult.error) : null, images: imageResult.status === 'complete' ? null : '圖片資料暫時無法讀取' }
    };
  }

  function prepareSeriesBundle(rawRpc) {
    const printingByCard = buildPrintingIndex(rawRpc.printings);
    const imageByCard = new Map();
    for (const image of rawRpc.images) {
      const list = imageByCard.get(image.cardId) || [];
      list.push(image);
      imageByCard.set(image.cardId, list);
    }
    const siblingUrls = collectSiblingFallbacks(rawRpc.siblingImages);
    return {
      cards: rawRpc.cards,
      printingByCard,
      imageByCard,
      siblingUrls,
      facetsByRegion: new Map(),
      sortedByKey: new Map()
    };
  }

  // ---- 遊戲王日版卡牆（測試版，YUGIOH_JP_WALL=on 且請求帶 jpwall=1 才給） ----
  const jpWallCatalogs = new WeakMap();
  // 新表一律這樣讀：每一頁都要是陣列，讀壞了就丟錯，不會被當成「沒有資料」存進快取
  const jpRows = path => db.fetchAll(path, 1000, { db: 'ip2', maxPages: 5, strict: true });
  // 日版系列只接在 /api/catalog 的回應上，不進共用目錄與 KV：搜尋、sitemap 用的目錄不變。
  async function withYugiohJpPacks(catalog) {
    if (!db.secondDbConfigured()) return { data: catalog, complete: true };
    try {
      const packs = await cachedBrowseRows('yugioh-jp-packs', () => jpRows(JP_PACKS_PATH));
      const last = jpWallCatalogs.get(catalog);
      if (last?.packs === packs) return { data: last.data, complete: true };
      const data = { ...catalog, series: [...(catalog.series || []), ...packs.map(jpPackSeries)] };
      jpWallCatalogs.set(catalog, { packs, data });
      return { data, complete: true };
    } catch (error) {
      console.error('yugioh jp packs failed; catalog sent without them', error?.message || error);
      return { data: catalog, complete: false };
    }
  }

  const jpWallCard = id => String(id).startsWith('yugioh-') && yugiohJpWallOn(currentEnv) && db.secondDbConfigured();
  const jpWallPack = (game, seriesId) => (game === 'yugioh' && yugiohJpWallOn(currentEnv) ? jpPackId(seriesId) : null);

  async function loadYugiohJpWall(pid, seriesId) {
    const releases = await jpRows(jpPackReleasesPath(pid));
    const batches = chunkCardIds([...new Set(releases.map(row => row.cardId))], RELATION_BATCH_SIZE);
    const cards = await Promise.all(batches.map(ids => jpRows(`/tcg_cards?${new URLSearchParams({ select: 'id,canonicalId:canonical_id,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko', id: postgrestInList(ids) })}`)));
    return jpWallBundle(seriesId, releases, cards.flat());
  }

  const safeSeriesId = value => String(value || '').replace(/[^a-z0-9:_-]/gi, '');

  async function browseDatabaseSeriesCards(game, options = {}, targetDb = 'main') {
    const safeGame = String(game).replace(/[^a-z0-9-]/gi, '');
    const safeSeries = safeSeriesId(options.seriesId);
    if (!safeSeries) return browseDatabasePageFast(game, options, targetDb);
    const jpPack = options.jpWall ? jpWallPack(safeGame, safeSeries) : null;
    const timings = {};
    const mark = (name, started) => { timings[name] = Math.round(performance.now() - started); };
    let bundle = null;
    let started = performance.now();
    try {
      const cached = await cachedBrowseRows(`rpc:browse_series_cards:${targetDb}:${safeGame}|${safeSeries}${jpPack ? '|jpwall' : ''}`, () => jpPack
        ? loadYugiohJpWall(jpPack, safeSeries)
        : db.fetchJson('/rpc/browse_series_cards', { db: targetDb, method: 'POST', body: JSON.stringify({ p_game: safeGame, p_series: safeSeries }) })
      );
      mark('rpc', started);
      if (cached && Array.isArray(cached.printings) && Array.isArray(cached.cards) && Array.isArray(cached.images)) {
        if (!cached.cards.length) {
          return { data: [], total: 0, hasMore: false, facets: { rarity: {}, region: {}, language: {}, rarityLabels: {} }, facetStatus: 'complete', limit: options.limit, offset: options.offset, errors: { printings: null, images: null }, timings };
        }
        started = performance.now();
        bundle = seriesBundleCache.get(cached);
        if (!bundle) {
          bundle = prepareSeriesBundle(cached);
          seriesBundleCache.set(cached, bundle);
        }
        mark('prep', started);
      }
    } catch (error) {
      if (jpPack) throw error; // 備援查的是 tcg_printings，那裡沒有日版系列，會把「讀取失敗」存成「沒有卡」
      console.error('series browse rpc failed; using PostgREST queries', error?.message || error);
    }
    if (bundle) {
      const printingByCard = jpPack && normalizeBrowseRarity(options.rarity) ? jpRarityOnly(bundle.printingByCard, options.rarity) : bundle.printingByCard;
      const [priceByCard, referencePriced] = await Promise.all([
        seriesPriceMap(bundle.cards, options.sort),
        seriesReferencePricedCount(safeGame, bundle.cards)
      ]);
      started = performance.now();
      let precomputedFacets = null;
      let precomputedSorted = null;
      if (options.seriesId === safeSeries) {
        const regionToken = normalizeBrowseRegion(options.region);
        const regionKey = regionToken || '';
        precomputedFacets = bundle.facetsByRegion.get(regionKey);
        if (!precomputedFacets) {
          const matching = filterBrowseCards(bundle.cards, {
            region: regionToken,
            seriesId: safeSeries,
            printingByCard: bundle.printingByCard
          });
          precomputedFacets = buildBrowseFacets(matching, bundle.printingByCard);
          bundle.facetsByRegion.set(regionKey, precomputedFacets);
        }
        const sort = normalizeBrowseSort(options.sort, safeGame);
        if (!BROWSE_PRICE_SORTS.has(sort)) {
          const rarity = normalizeBrowseRarity(options.rarity);
          const rarityKey = rarity ? rarityCanonicalToken(safeGame, rarity) : '';
          const sortKey = `${regionKey}|${rarityKey}|${sort}`;
          precomputedSorted = bundle.sortedByKey.get(sortKey);
          if (precomputedSorted) {
            bundle.sortedByKey.delete(sortKey);
            bundle.sortedByKey.set(sortKey, precomputedSorted);
          } else {
            precomputedSorted = prepareBrowseSeriesSorted(bundle.cards, {
              region: regionToken,
              rarity,
              seriesId: safeSeries,
              sort,
              printingByCard
            });
            bundle.sortedByKey.set(sortKey, precomputedSorted);
            while (bundle.sortedByKey.size > 16) bundle.sortedByKey.delete(bundle.sortedByKey.keys().next().value);
          }
        }
      }
      const page = buildBrowsePage(bundle.cards, {
        ...options,
        printingByCard,
        imageByCard: bundle.imageByCard,
        facetStatus: 'complete',
        priceByCard,
        precomputedFacets,
        precomputedSorted,
        siblingUrls: bundle.siblingUrls
      });
      if (jpPack) page.data = jpOwnImages(page.data, { seriesId: safeSeries, region: normalizeBrowseRegion(options.region) });
      mark('page', started);
      return { ...page, referencePriced, errors: { printings: null, images: null }, timings };
    }

    const printingParams = new URLSearchParams({ select: BROWSE_PRINTING_SELECT, series_id: `eq.${safeSeries}`, order: 'local_card_number.asc,id.asc' });
    const printings = await db.fetchAll(`/tcg_printings?${printingParams}`, 1000, { db: targetDb, maxPages: 6 });
    const cardIds = [...new Set((printings || []).map(printing => printing.cardId).filter(Boolean))];
    if (!cardIds.length) return { data: [], total: 0, hasMore: false, facets: { rarity: {}, region: {}, language: {}, rarityLabels: {} }, facetStatus: 'complete', limit: options.limit, offset: options.offset, errors: { printings: null, images: null } };
    if (cardIds.length > WORKER_SERIES_FALLBACK_MAX) throw Object.assign(new Error('這個系列太大，無法在備援模式下載入'), { code: 'BROWSE_REFUSED' });
    const cardBatches = chunkCardIds(cardIds, RELATION_BATCH_SIZE);
    const cards = [];
    for (let index = 0; index < cardBatches.length; index += RELATION_QUERY_CONCURRENCY) {
      const chunkResults = await Promise.all(cardBatches.slice(index, index + RELATION_QUERY_CONCURRENCY).map(batch => {
        const ids = batch.map(id => `"${String(id).replaceAll('"', '')}"`).join(',');
        const params = new URLSearchParams({ select: BROWSE_CARD_SELECT, game_id: `eq.${safeGame}`, id: `in.(${ids})`, order: 'official_card_number.asc,id.asc' });
        return db.fetchAll(`/tcg_cards?${params}`, 1000, { db: targetDb, maxPages: 4 });
      }));
      cards.push(...chunkResults.flat());
    }
    const imageResult = await loadDatabaseImages(cardIds, targetDb).then(rows => ({ rows, status: 'complete' })).catch(error => ({ rows: [], status: 'unknown', error }));
    const printingByCard = buildPrintingIndex(printings);
    const imageByCard = new Map();
    for (const image of imageResult.rows) {
      const list = imageByCard.get(image.cardId) || [];
      list.push(image);
      imageByCard.set(image.cardId, list);
    }
    const result = buildBrowsePage(cards, { ...options, printingByCard, imageByCard, facetStatus: 'complete', priceByCard: await seriesPriceMap(cards, options.sort) });
    return { ...result, errors: { printings: null, images: imageResult.status === 'complete' ? null : '圖片資料暫時無法讀取' } };
  }

  async function browseDatabaseCards(game, options) {
    const targetDb = dbForGame(game);
    if (options.seriesId) return browseDatabaseSeriesCards(game, options, targetDb);
    if (databaseFastBrowseEligible(options)) return browseDatabasePageFast(game, options, targetDb);
    return browseDatabaseCardsFiltered(game, options, targetDb);
  }

  // ---- Search (/api/search) ----
  function getSeriesSearchIndex(catalog) {
    const list = catalog?.series;
    if (!Array.isArray(list)) return buildSeriesIndex([]);
    let idx = seriesIndexCache.get(list);
    if (!idx) {
      idx = buildSeriesIndex(list);
      seriesIndexCache.set(list, idx);
    }
    return idx;
  }

  function getSeriesById(catalog) {
    const list = catalog?.series;
    if (!Array.isArray(list)) return new Map();
    let map = seriesByIdCache.get(list);
    if (!map) {
      map = new Map(list.map(s => [s.id, s]));
      seriesByIdCache.set(list, map);
    }
    return map;
  }

  function getLocalCardSearchEntries(catalog) {
    const cards = catalog?.cards;
    if (!Array.isArray(cards)) return [];
    const seriesList = catalog?.series;
    const cached = localCardSearchCache.get(cards);
    if (cached && cached.seriesList === seriesList) return cached.entries;

    const seriesById = getSeriesById(catalog);
    const seriesTermsCache = new Map();
    const normSeriesTerms = seriesId => {
      if (!seriesId) return [];
      let terms = seriesTermsCache.get(seriesId);
      if (terms) return terms;
      const s = seriesById.get(seriesId);
      terms = s
        ? [s.officialCode, s.nameZh, s.nameJa, s.nameEn, s.nameKo, ...(s.aliases || [])]
            .map(normalizeSearch)
            .filter(Boolean)
        : [];
      seriesTermsCache.set(seriesId, terms);
      return terms;
    };

    const entries = cards.map(c => {
      const printings = Array.isArray(c.printings) ? c.printings : [];
      const normNames = [
        c.nameZh,
        c.nameJa,
        c.nameEn,
        c.nameKo,
        ...(c.aliases || []),
        ...printings.flatMap(p => [p.nameZh, p.nameJa, p.nameEn, p.nameKo])
      ].map(normalizeSearch).filter(Boolean);
      const normOfficialNum = normalizeSearch(c.officialCardNumber);
      const normPrintings = printings.map(p => ({
        seriesId: p.seriesId,
        region: p.region,
        normSetCode: normalizeSearch(p.localSetCode),
        normCardNumber: normalizeSearch(p.localCardNumber)
      }));
      const regionSet = new Set();
      if (c.region) regionSet.add(c.region);
      for (const p of printings) if (p.region) regionSet.add(p.region);

      const allSet = new Set(normNames);
      if (normOfficialNum) allSet.add(normOfficialNum);
      for (const p of normPrintings) {
        if (p.normSetCode) allSet.add(p.normSetCode);
        if (p.normCardNumber) allSet.add(p.normCardNumber);
      }
      for (const t of normSeriesTerms(c.seriesId)) allSet.add(t);
      for (const p of printings) for (const t of normSeriesTerms(p.seriesId)) allSet.add(t);

      return {
        card: c,
        regionSet,
        normNames,
        normOfficialNum,
        normPrintings,
        allValues: [...allSet]
      };
    });

    localCardSearchCache.set(cards, { seriesList, entries });
    return entries;
  }

  function recallSearch(key) {
    const hit = searchCache.get(key);
    if (!hit) return null;
    searchCache.delete(key);
    if (now() - hit.at >= SEARCH_CACHE_TTL_MS) return null;
    searchCache.set(key, hit);
    return hit.body;
  }

  function rememberSearch(key, body) {
    searchCache.delete(key);
    searchCache.set(key, { at: now(), body });
    while (searchCache.size > SEARCH_CACHE_MAX) searchCache.delete(searchCache.keys().next().value);
  }

  async function foldedNameSpans(name, budget = null, onFail = () => {}) {
    const folded = foldSearch(name);
    if (folded.length < 3 || budget?.exhausted()) return [];
    try {
      const ask = targetDb => {
        if (budget && !budget.consume()) return Promise.resolve([]);
        return db.fetchJson('/rpc/search_fold_names', {
          db: targetDb,
          method: 'POST',
          body: JSON.stringify({ p_fold: folded, p_limit: 5 }),
          ...(targetDb === 'ip2' ? { timeoutMs: db.secondDbTimeoutMs } : {})
        });
      };
      const [rows, secondRows] = await Promise.all([
        ask('main'),
        db.secondDbConfigured() && !budget?.exhausted()
          ? budget?.slow.has('ip2') ? [] : withTimeout(ask('ip2'), db.secondDbTimeoutMs, 'SECOND_DB_TIMEOUT').catch(error => { if (budget) noteSlow(budget.slow, 'ip2', error); onFail(error); return []; })
          : []
      ]);
      return [...new Set([...(Array.isArray(rows) ? rows : []), ...(Array.isArray(secondRows) ? secondRows : [])]
        .map(row => foldedSpan(row?.name, folded))
        .filter(span => span && span.toLowerCase() !== String(name).trim().toLowerCase()))].slice(0, 3);
    } catch (error) {
      onFail(error);
      console.error('search fold retry failed', error?.message || error);
      return [];
    }
  }

  async function suggestCardName(name, region, budget = null) {
    const query = String(name || '').trim();
    if (query.length < 3 || budget?.exhausted()) return null;
    try {
      const ask = targetDb => {
        if (budget && !budget.consume()) return Promise.resolve(null);
        return db.fetchJson('/rpc/search_name_suggestion', {
          db: targetDb,
          method: 'POST',
          body: JSON.stringify({ p_q: query, p_region: region === 'ALL' ? null : region }),
          ...(targetDb === 'ip2' ? { timeoutMs: db.secondDbTimeoutMs } : {})
        });
      };
      let value = await ask('main');
      if (typeof value !== 'string' && db.secondDbConfigured() && !budget?.slow.has('ip2') && !budget?.exhausted()) {
        value = await withTimeout(ask('ip2'), db.secondDbTimeoutMs, 'SECOND_DB_TIMEOUT').catch(() => null);
      }
      const text = typeof value === 'string' ? value.trim() : '';
      return text && text.toLowerCase() !== query.toLowerCase() ? { q: text, reason: 'similar-name' } : null;
    } catch (error) {
      console.error('search name suggestion failed', error?.message || error);
      return null;
    }
  }

  async function searchCatalogDatabaseIn(rawQuery, region = 'ALL', limit = SEARCH_RESULT_LIMIT, { offset = 0, rarities = [], seriesIds = [], rarityOnly = false, numberLookup = false, sort = '', catalogSeries = null, keyed = null, seed = null, listOnly = false, later = offset > 0, budget = null } = {}, targetDb = 'main') {
    const scopedSeries = [...new Set((seriesIds || []).map(id => String(id || '').trim()).filter(Boolean))].slice(0, SEARCH_SERIES_IDS_MAX);
    const hasSeriesScope = scopedSeries.length > 0;
    const seriesIdSet = hasSeriesScope ? new Set(scopedSeries) : null;
    const rarityValues = rarityMatchValues(rarities);
    const filtered = region !== 'ALL' || rarityValues.length > 0 || hasSeriesScope;
    if (!db.supabaseConfigured()) return { cards: [], candidateCount: 0, candidateLimit: SEARCH_CANDIDATE_LIMIT, resultLimit: limit, mayHaveMore: false, searched: false };
    const terms = rarityOnly ? [] : searchQueryTerms(rawQuery).slice(0, SEARCH_PATTERNS_MAX);
    if (!terms.length && !(rarityOnly && rarityValues.length)) return { cards: [], candidateCount: 0, candidateLimit: SEARCH_CANDIDATE_LIMIT, resultLimit: limit, mayHaveMore: false, searched: false };

    const dbTimeoutOpt = targetDb === 'ip2' ? { timeoutMs: db.secondDbTimeoutMs } : {};
    const dbFetch = (pathAndQuery, opts = {}) => {
      if (budget && !budget.consume()) {
        return Promise.reject(Object.assign(new Error('SEARCH_SUBREQUEST_BUDGET'), { code: 'SEARCH_BUDGET_EXCEEDED' }));
      }
      return db.fetchJson(pathAndQuery, { db: targetDb, ...dbTimeoutOpt, ...opts });
    };

    const plainSelect = 'id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,metadata,searchText:search_text';
    let select = `${plainSelect},printings:tcg_printings!tcg_printings_card_id_fkey(${BROWSE_PRINTING_SELECT})`;
    const cardsFetch = async params => {
      try {
        return await dbFetch(`/tcg_cards?${new URLSearchParams({ select, ...params })}`);
      } catch (error) {
        if (select === plainSelect || searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
        console.error('search printing embed failed; retrying without it', error?.message || error);
        select = plainSelect;
        return dbFetch(`/tcg_cards?${new URLSearchParams({ select, ...params })}`);
      }
    };
    const timings = {};
    const timed = async (name, work) => {
      const started = performance.now();
      try { return await work; } finally { timings[name] = Math.round((timings[name] || 0) + performance.now() - started); }
    };
    const query = columns => {
      const filters = [];
      for (const term of terms) for (const column of columns) filters.push(`${column}.ilike.${postgrestPattern(term)}`);
      return cardsFetch({ or: `(${filters.join(',')})`, limit: String(SEARCH_CANDIDATE_LIMIT) });
    };
    const patterns = terms.map(term => `%${escapeLike(term)}%`);
    const rankedCall = body => timed('rpc', dbFetch('/rpc/search_cards_ranked', { method: 'POST', body: JSON.stringify(body) }));
    const rankedShape = value => Boolean(value && Array.isArray(value.cards) && Number.isFinite(Number(value.matchCount)));
    const regionArg = region === 'ALL' ? null : region;
    const needles = terms.map(normalizeSearch);
    let ranked = null;
    let paged = false;
    let viaRanked = false;
    let rankedHits = false;
    let rpc = null;
    let viaRpc = false;
    let cards = [];
    let matchedSeries = 0;
    let sorted = false;
    let scopeWhole = true;
    let exactNumber = false;
    // 有查詢失敗、少了資料：結果照回，但要提示而且不進快取。
    let incomplete = false;
    const failed = error => { if (!/PGRST202|SUPABASE_404/.test(error?.message || '')) incomplete = true; };
    // 版本表精確卡號。失敗只影響自己（結果照回、不進快取）。函式還沒建立或逾時後五分鐘內不再試；逾時那種可能少卡，期間也不進快取。
    const exactNumberCards = async () => {
      const keys = numberLookup && now() >= numberRpcMissingUntil && !budget?.exhausted() ? cardNumberKeys(rawQuery) : [];
      if (!keys.length) return [];
      if (now() < numberRpcSlowUntil) { incomplete = true; return []; }
      try {
        const rows = await timed('printing-number', dbFetch('/rpc/search_printings_by_number', { method: 'POST', body: JSON.stringify({ p_keys: keys, p_region: regionArg }), timeoutMs: PRINTING_NUMBER_TIMEOUT_MS })) || [];
        const ids = [...new Set(rows.filter(row => cardNumberPrintingMatches(row.local_card_number, rawQuery)).map(row => row.card_id))];
        if (!ids.length) return [];
        return await timed('printing-number-cards', cardsFetch({ id: `in.(${ids.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',')})`, limit: String(SEARCH_CANDIDATE_LIMIT) })) || [];
      } catch (error) {
        if (/PGRST202|SUPABASE_404/.test(error?.message || '')) numberRpcMissingUntil = now() + 300000;
        else {
          incomplete = true;
          if (searchTimedOut(error)) numberRpcSlowUntil = now() + 300000;
        }
        console.error('search printed number lookup failed', error?.message || error);
        return [];
      }
    };

    if (hasSeriesScope) {
      if (now() >= rankedSeriesMissingUntil && !budget?.exhausted()) {
        try {
          ranked = await rankedCall({ p_patterns: patterns, p_needles: terms, p_limit: limit, p_region: regionArg, p_offset: offset, p_rarities: rarityValues.length ? rarityValues : null, p_series_ids: scopedSeries });
          paged = rankedShape(ranked);
        } catch (error) {
          if (searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
          if (/PGRST202|SUPABASE_404/.test(error?.message || '')) rankedSeriesMissingUntil = now() + 300000;
          failed(error);
          console.error('search ranked series rpc failed; using PostgREST series intersection', error?.message || error);
        }
      }
      viaRanked = paged;
      rankedHits = viaRanked && ranked.cards.length > 0;
      if (viaRanked) {
        cards = rankedHits ? ranked.cards.map(({ hit, ...card }) => card) : [];
      } else if (!budget?.exhausted()) {
        const seriesIn = scopedSeries.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',');
        const pParams = { select: 'cardId:card_id,seriesId:series_id,region,rarity,rarityCode:rarity_code,localCardNumber:local_card_number', series_id: `in.(${seriesIn})`, order: 'series_id.asc,local_card_number.asc,card_id.asc', limit: '1000' };
        if (regionArg) pParams.region = `eq.${regionArg}`;
        const scopedPrintings = await timed('series-printings', dbFetch(`/tcg_printings?${new URLSearchParams(pParams)}`)) || [];
        const scopedCardIds = [...new Set(scopedPrintings.filter(p => printingMatchesRarity(p, rarityValues)).map(p => p.cardId))], matchingCardIds = scopedCardIds.slice(0, 400);
        scopeWhole = scopedPrintings.length < 1000 && scopedCardIds.length <= 400;
        const hitsNeedle = values => values.some(v => { const nv = normalizeSearch(v); return nv && needles.some(n => nv.includes(n)); });
        const searchable = c => [c.nameZh, c.nameJa, c.nameEn, c.nameKo, ...(c.aliases || []), c.officialCardNumber, c.searchText];
        const idList = ids => `in.(${ids.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',')})`;
        // 先只讀卡名、卡號等比對用的欄位，整張卡（含所有版本）只抓可能符合的。版本清單被 1,000 筆上限切斷時，有列到的卡號也算進來仍可能漏，所以不先篩。
        const possible = scopedPrintings.length < 1000 ? new Set(scopedPrintings.filter(p => hitsNeedle([p.localCardNumber])).map(p => p.cardId)) : null;
        if (possible) {
          for (let i = 0; i < matchingCardIds.length && !budget?.exhausted(); i += 100) {
            const rows = await timed('series-names', dbFetch(`/tcg_cards?${new URLSearchParams({ select: 'id,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,officialCardNumber:official_card_number,searchText:search_text', id: idList(matchingCardIds.slice(i, i + 100)), limit: '100' })}`)) || [];
            for (const row of rows) if (hitsNeedle(searchable(row))) possible.add(row.id);
          }
        }
        const wantedIds = possible ? matchingCardIds.filter(id => possible.has(id)) : matchingCardIds;
        if (wantedIds.length) {
          const fetched = [];
          // 同分的卡照抓回來的順序排，所以維持原本每 100 張一批的先後；一次抓得完就一次抓，抓不完照原本的分批，不能重新切。
          const batchOf = new Map(matchingCardIds.map((id, idx) => [id, Math.floor(idx / 100)]));
          const batches = wantedIds.length <= 100 ? [wantedIds] : [0, 1, 2, 3].map(n => wantedIds.filter(id => batchOf.get(id) === n)).filter(ids => ids.length);
          for (const ids of batches) {
            if (budget?.exhausted()) break;
            fetched.push(...await timed('series-cards', cardsFetch({ id: idList(ids), limit: '100' })) || []);
          }
          fetched.sort((a, b) => (batchOf.get(a.id) ?? 0) - (batchOf.get(b.id) ?? 0));
          const seriesOrder = new Map(scopedSeries.map((id, idx) => [id, idx]));
          cards = fetched.filter(c => hitsNeedle([...searchable(c), ...(c.printings || []).filter(p => seriesIdSet.has(p.seriesId) && (region === 'ALL' || p.region === region)).map(p => p.localCardNumber)])
          ).sort((a, b) => (seriesOrder.get(a.seriesId) ?? 999) - (seriesOrder.get(b.seriesId) ?? 999));
        }
      }
    } else if (rarityOnly) {
      // 只搜稀有度：search_cards_by_rarity 走 lower(rarity_code)／lower(rarity) 索引，回傳形狀與 search_cards_ranked 相同；RPC 還沒套用時當作沒有結果（不退回全表掃描）。
      if (now() >= rankedRarityMissingUntil[targetDb] && !budget?.exhausted()) {
        try {
          ranked = await timed('rpc', dbFetch('/rpc/search_cards_by_rarity', { method: 'POST', body: JSON.stringify({ p_rarities: rarityValues, p_region: regionArg, p_limit: limit, p_offset: offset }) }));
          paged = rankedShape(ranked);
        } catch (error) {
          if (searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
          if (/PGRST202|SUPABASE_404/.test(error?.message || '')) rankedRarityMissingUntil[targetDb] = now() + 300000;
          failed(error);
          console.error('search by rarity rpc failed', error?.message || error);
        }
      }
      viaRanked = paged;
      rankedHits = viaRanked && ranked.cards.length > 0;
      cards = rankedHits ? ranked.cards.map(({ hit, ...card }) => card) : [];
    } else {
      // 和排名查詢同時送出；查到就以它為準（子字串比對會把 FLOD-EN093 混進 LOD-EN093）。
      const pager = searchPager({ fetchJson: dbFetch, remember: (key, loader) => cachedBrowseRows(`${targetDb}:${key}`, loader), catalogSeries, accept: id => dbForId(id) === targetDb, terms, patterns, region, rarityValues, limit, offset, keysDown: sortKeysDown, db: targetDb, keyed, later, now });
      // 可分頁、可篩選的六參數版；沒有或失敗回 null。
      const askRanked = async range => {
        if (now() < rankedPageMissingUntil || budget?.exhausted()) return null;
        try {
          const answer = await rankedCall({ p_patterns: patterns, p_needles: terms, p_limit: range.limit, p_region: regionArg, p_offset: range.offset, p_rarities: rarityValues.length ? rarityValues : null });
          return rankedShape(answer) ? answer : null;
        } catch (error) {
          if (searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
          if (/PGRST202|SUPABASE_404/.test(error?.message || '')) rankedPageMissingUntil = now() + 300000;
          failed(error);
          console.error('search ranked page rpc failed; trying the four-argument search_cards_ranked', error?.message || error);
          return null;
        }
      };
      if (listOnly) return pager.list(askRanked);
      const numberPending = exactNumberCards();
      let full = await timed('pager', pager.before(askRanked));
      if (!full) { ranked = sliceRanked(seed, offset, limit) || await askRanked({ limit, offset }); paged = Boolean(ranked); }
      if (!full && !paged && !budget?.exhausted()) {
        ranked = null;
        try {
          ranked = await rankedCall({ p_patterns: patterns, p_needles: terms, p_limit: Math.min(offset + limit, SEARCH_PAGE_MAX), p_region: regionArg });
        } catch (error) {
          if (searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
          failed(error);
          console.error('search ranked rpc failed; trying search_cards_with_siblings', error?.message || error);
        }
      }
      if (!full && rankedShape(ranked)) {
        full = await timed('pager', pager.after(ranked));
      }
      // 完整系列抓失敗：這次照舊回前 100 組，但不進快取。
      if (pager.failed) incomplete = true;
      if (full) { ranked = full; paged = true; }
      viaRanked = Boolean(ranked && Array.isArray(ranked.cards) && Number.isFinite(Number(ranked.matchCount)));
      rankedHits = viaRanked && ranked.cards.length > 0;
      if (!viaRanked && !budget?.exhausted()) {
        try {
          rpc = await timed('rpc', dbFetch('/rpc/search_cards_with_siblings', { method: 'POST', body: JSON.stringify({ p_patterns: patterns, p_limit: SEARCH_CANDIDATE_LIMIT }) }));
        } catch (error) {
          if (searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
          failed(error);
          console.error('search rpc failed; using PostgREST queries', error?.message || error);
        }
      }
      viaRpc = Boolean(rpc && Array.isArray(rpc.hits) && Array.isArray(rpc.siblings));
      cards = rankedHits
        ? ranked.cards.map(({ hit, ...card }) => card)
        : viaRanked
          ? []
          : viaRpc && rpc.hits.length
            ? rpc.hits
            : viaRpc || budget?.exhausted()
              ? []
              : await timed('names', query(['name_zh', 'name_ja', 'name_en', 'name_ko', 'official_card_number']));
      matchedSeries = viaRanked && ranked.matchedBy === 'series' && (rankedHits || paged) ? Number(ranked.matchedSeries) || 1 : 0;
      const rankedMatched = viaRanked && Number(ranked.matchCount) > 0;
      const numberCards = await numberPending;
      if (numberCards.length) {
        cards = numberCards;
        exactNumber = true;
        paged = rankedHits = viaRpc = false;
        matchedSeries = 0;
      }
      if (!cards?.length && !(viaRanked && 'matchedBy' in ranked) && !budget?.exhausted()) cards = await timed('text', query(['search_text']));
      if (!cards?.length && !rankedMatched && !(viaRanked && 'matchedSeries' in ranked) && !budget?.exhausted()) {
        const seriesFilters = [];
        for (const term of terms) for (const column of ['name_zh', 'name_ja', 'name_en', 'name_ko', 'official_code']) seriesFilters.push(`${column}.ilike.${postgrestPattern(term)}`);
        const series = await dbFetch(`/tcg_series?${new URLSearchParams({ select: 'id', or: `(${seriesFilters.join(',')})`, limit: '5' })}`);
        if (series?.length && !budget?.exhausted()) {
          matchedSeries = series.length;
          const sIds = series.map(s => `"${String(s.id).replaceAll('"', '')}"`).join(',');
          const rows = await dbFetch(`/tcg_printings?${new URLSearchParams({ select: 'cardId:card_id', series_id: `in.(${sIds})`, order: 'series_id.asc,local_card_number.asc,card_id.asc', limit: String(SEARCH_CANDIDATE_LIMIT) })}`);
          const cardIds = [...new Set((rows || []).map(r => r.cardId))];
          if (cardIds.length && !budget?.exhausted()) {
            const order = new Map(cardIds.map((id, index) => [id, index]));
            cards = (await cardsFetch({ id: `in.(${cardIds.map(id => `"${String(id).replaceAll('"', '')}"`).join(',')})`, limit: String(SEARCH_CANDIDATE_LIMIT) }) || [])
              .sort((a, b) => (order.get(a.id) ?? SEARCH_CANDIDATE_LIMIT) - (order.get(b.id) ?? SEARCH_CANDIDATE_LIMIT));
          }
        }
      }
    }
    if (!cards?.length) {
      return {
        cards: [],
        candidateCount: 0,
        candidateLimit: SEARCH_CANDIDATE_LIMIT,
        resultLimit: limit,
        mayHaveMore: false,
        searched: true,
        matchedSeries,
        sorted,
        scope: ranked?.scope || null,
        timings,
        incomplete,
        ...(paged && offset && Number(ranked.groupCount) > 0 ? { total: Number(ranked.groupCount), paged } : {})
      };
    }
    const score = card => {
      const names = [card.nameZh, card.nameJa, card.nameEn, card.nameKo, ...(card.aliases || []), card.officialCardNumber].map(normalizeSearch).filter(Boolean);
      if (names.some(name => needles.some(needle => name === needle))) return 0;
      if (names.some(name => needles.some(needle => name.startsWith(needle)))) return 1;
      if (names.some(name => needles.some(needle => name.includes(needle)))) return 2;
      return 3;
    };
    if (!matchedSeries && !rankedHits) cards.sort((a, b) => score(a) - score(b) || String(a.nameEn || a.nameZh || '').localeCompare(String(b.nameEn || b.nameZh || '')));

    const candidateCount = rankedHits ? Number(ranked.matchCount) : cards.length;
    const knownIds = new Set(cards.map(c => c.id));
    const canonicalIds = [...new Set(cards.map(c => c.canonicalId).filter(Boolean))];
    if (canonicalIds.length && viaRpc && !matchedSeries && rpc.hits.length) {
      for (const sibling of rpc.siblings) if (!knownIds.has(sibling.id)) { knownIds.add(sibling.id); cards.push(sibling); }
    } else if (canonicalIds.length && !rankedHits && !budget?.exhausted()) {
      try {
        const siblings = await timed('siblings', cardsFetch({ canonical_id: `in.(${canonicalIds.map(id => `"${String(id).replaceAll('"', '')}"`).join(',')})`, limit: String(SEARCH_CANDIDATE_LIMIT * 2) }));
        for (const sibling of siblings || []) if (!knownIds.has(sibling.id)) { knownIds.add(sibling.id); cards.push(sibling); }
      } catch (error) {
        failed(error);
        console.error('search sibling cards failed', error?.message || error);
      }
    }
    const unembedded = cards.filter(c => !Array.isArray(c.printings));
    const ids = unembedded.map(c => `"${String(c.id).replaceAll('"', '')}"`).join(',');
    const printings = [
      ...cards.flatMap(c => (Array.isArray(c.printings) ? c.printings : [])),
      ...(ids && !budget?.exhausted() ? await timed('printings', dbFetch(`/tcg_printings?${new URLSearchParams({ select: BROWSE_PRINTING_SELECT, card_id: `in.(${ids})`, limit: '1000' })}`)) || [] : [])
    ];
    const byCard = new Map();
    for (const p of printings) {
      if ((region !== 'ALL' && p.region !== region) || !printingMatchesRarity(p, rarityValues) || (seriesIdSet && !seriesIdSet.has(p.seriesId))) continue;
      const list = byCard.get(p.cardId) || [];
      list.push(p);
      byCard.set(p.cardId, list);
    }
    const canonicalCards = canonicalizeCatalog({
      cards: cards.filter(c => !filtered || byCard.has(c.id)).map(c => ({
        ...c,
        printings: byCard.get(c.id) || [],
        region: byCard.get(c.id)?.[0]?.region || null,
        language: byCard.get(c.id)?.[0]?.language || null,
        ...cardImageFields(c, byCard.get(c.id))
      }))
    }).cards;

    if (paged && ranked.shown) for (const card of canonicalCards) showPrinting(card, ranked.shown.get(card.canonicalId || card.id));
    // 卡牆沒有顯示的其他版本（合組的或被篩選濾掉的）：圖留給本卡沒圖或載不到時改用，與系列卡牆的 fallbackImageUrls 一致
    const siblingUrls = collectCardSiblingFallbacks(cards, new Set(canonicalCards.map(card => searchReferenceCardId(card))));
    for (const card of canonicalCards) applySiblingFallbacks(card, siblingUrls);

    // 系列內搜尋的退路已把整個系列拿在手上（沒有碰到筆數上限），直接排。
    const wholeSeries = Boolean(sort) && hasSeriesScope && !paged && scopeWhole && !budget?.short;
    if (wholeSeries) sorted = true;
    const page = paged ? canonicalCards.slice(0, limit) : (wholeSeries ? sortSearchCards(canonicalCards, sort, { region, rarityValues }) : canonicalCards).slice(offset, offset + limit);
    const total = paged
      ? Math.max(Number(ranked.groupCount) || 0, offset + page.length)
      : rankedHits && !rarityValues.length && !hasSeriesScope
        ? Math.max(Number(ranked.groupCount) || 0, page.length)
        : canonicalCards.length;
    return {
      cards: page.map(card => ({ ...card, matchRank: card.matchRank ?? cardMatchRank(card, needles), ...(exactNumber ? { exactNumber } : {}) })),
      candidateCount,
      candidateLimit: SEARCH_CANDIDATE_LIMIT,
      resultLimit: limit,
      mayHaveMore: rankedHits ? Number(ranked.groupCount) > offset + page.length : candidateCount >= SEARCH_CANDIDATE_LIMIT || canonicalCards.length > limit,
      searched: true,
      matchedSeries,
      sorted,
      scope: ranked?.scope || null,
      timings,
      total,
      // 精確卡號的這一頁已經切好，total 是真的總數：不再和本地目錄合併。
      paged: paged || exactNumber,
      ...(exactNumber ? { exactNumber } : {}),
      incomplete
    };
  }

  async function searchCatalogDatabase(rawQuery, region = 'ALL', limit = SEARCH_RESULT_LIMIT, { offset = 0, rarities = [], seriesIds = [], rarityOnly = false, skipPrintingNumber = false, sort = '', catalogSeries = null, budget = null } = {}) {
    const scopedSeries = [...new Set((seriesIds || []).map(id => String(id || '').trim()).filter(Boolean))].slice(0, SEARCH_SERIES_IDS_MAX);
    const seriesOf = name => scopedSeries.filter(id => dbForId(id) === name);
    const databases = (db.secondDbConfigured() ? ['main', 'ip2'] : ['main']).filter(name => !scopedSeries.length || seriesOf(name).length);
    // 系列內搜尋沒有完整名單可以合起來排，只有單一資料庫能在自己裡面排；精確卡號只會有幾張、只搜稀有度沒有名單，都不排。
    const listed = !scopedSeries.length && !rarityOnly && !(skipPrintingNumber ? [] : cardNumberKeys(rawQuery)).length;
    return searchAcrossDatabases({
      databases, limit, offset, slow: budget?.slow, sort: listed ? sort : '', moved: (name, id) => name === 'main' && dbForId(id) !== 'main',
      ask: (targetDb, { limit: own, ...options }) => {
        const work = searchCatalogDatabaseIn(rawQuery, region, own, { rarities, rarityOnly, seriesIds: seriesOf(targetDb), sort: scopedSeries.length && databases.length === 1 ? sort : '', numberLookup: targetDb === 'ip2' && !skipPrintingNumber, catalogSeries, budget, ...options }, targetDb);
        return targetDb === 'ip2' ? withTimeout(work, db.secondDbTimeoutMs, 'SECOND_DB_TIMEOUT') : work;
      }
    });
  }

  // 繪師精確查詢：因既有搜尋 RPC 只比對卡名與系列，改直接以 PostgREST 查詢 metadata->art->>illustrator
  async function searchIllustratorIn(illustrator, region, limit, offset, budget, targetDb) {
    const plainSelect = 'id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,metadata,searchText:search_text';
    // card_images 一併帶回：許多寶可夢卡（日本官方、台灣官方圖）只把圖存在這張表，版本列沒有 image_url
    let select = `${plainSelect},printings:tcg_printings!tcg_printings_card_id_fkey(${BROWSE_PRINTING_SELECT}),images:card_images(${BROWSE_IMAGE_SELECT})`;
    const dbTimeoutOpt = targetDb === 'ip2' ? { timeoutMs: db.secondDbTimeoutMs } : {};
    const dbPage = async params => {
      if (budget && !budget.consume()) {
        throw Object.assign(new Error('SEARCH_SUBREQUEST_BUDGET'), { code: 'SEARCH_BUDGET_EXCEEDED' });
      }
      return db.fetchPage(`/tcg_cards?${new URLSearchParams({ select, ...params })}`, { db: targetDb, ...dbTimeoutOpt });
    };
    const queryParams = { 'metadata->art->>illustrator': `eq.${illustrator}`, order: 'id.asc', limit: String(limit), offset: String(offset) };
    let page;
    try {
      page = await dbPage(queryParams);
    } catch (error) {
      if (searchTimedOut(error) || error?.code === 'SEARCH_BUDGET_EXCEEDED') throw error;
      select = plainSelect;
      page = await dbPage(queryParams);
    }
    const rows = Array.isArray(page?.data) ? page.data : [];
    const total = page?.total ?? (offset + rows.length);
    const matchedCount = rows.length;
    // 繪師只記在某一版的卡列（多為 tcgdex 日版，常無可顯示圖）；同 canonical 的其他版卡（台版等）一併帶入，才有圖與完整版本
    const canonicalIds = [...new Set(rows.map(c => c.canonicalId).filter(Boolean))];
    if (canonicalIds.length && (!budget || budget.consume())) {
      try {
        const known = new Set(rows.map(c => c.id));
        const siblings = await db.fetchPage(`/tcg_cards?${new URLSearchParams({ select, canonical_id: `in.(${canonicalIds.map(id => `"${String(id).replaceAll('"', '')}"`).join(',')})`, limit: String(limit * 4) })}`, { db: targetDb, ...dbTimeoutOpt });
        for (const sibling of Array.isArray(siblings?.data) ? siblings.data : []) if (!known.has(sibling.id)) { known.add(sibling.id); rows.push(sibling); }
      } catch (error) {
        if (searchTimedOut(error)) throw error;
        console.error('illustrator sibling cards failed', error?.message || error);
      }
    }
    const unembedded = rows.filter(c => !Array.isArray(c.printings));
    let extraPrintings = [];
    if (unembedded.length && (!budget || budget.consume())) {
      const ids = unembedded.map(c => `"${String(c.id).replaceAll('"', '')}"`).join(',');
      extraPrintings = await db.fetchJson(`/tcg_printings?${new URLSearchParams({ select: BROWSE_PRINTING_SELECT, card_id: `in.(${ids})`, limit: '1000' })}`, { db: targetDb, ...dbTimeoutOpt }) || [];
    }
    const byCard = new Map();
    for (const p of [...rows.flatMap(c => (Array.isArray(c.printings) ? c.printings : [])), ...extraPrintings]) {
      if (region !== 'ALL' && p.region !== region) continue;
      const list = byCard.get(p.cardId) || [];
      list.push(p);
      byCard.set(p.cardId, list);
    }
    const filtered = region !== 'ALL';
    const hydrated = rows.filter(c => !filtered || byCard.has(c.id)).map(c => ({
      ...c,
      ...(Array.isArray(c.images) ? { images: c.images.map(image => (browseHasUsableImage(image) ? image : { ...image, imageUrl: null })) } : {}),
      printings: byCard.get(c.id) || [],
      region: byCard.get(c.id)?.[0]?.region || null,
      language: byCard.get(c.id)?.[0]?.language || null,
      ...cardImageFields(c, byCard.get(c.id))
    }));
    return { cards: canonicalizeCatalog({ cards: hydrated }).cards, total, rawCount: matchedCount };
  }

  async function searchIllustratorDatabase(illustrator, region, limit, offset, budget) {
    const main = await searchIllustratorIn(illustrator, region, limit, offset, budget, 'main');
    if (!db.secondDbConfigured() || budget?.exhausted()) {
      return { cards: main.cards, total: main.total, rawCount: main.rawCount, secondFailed: Boolean(budget?.short) };
    }
    const secondOffset = Math.max(offset - main.total, 0);
    const secondLimit = Math.max(limit - main.rawCount, 1);
    const probeOnly = main.rawCount >= limit;
    try {
      const second = await withTimeout(
        searchIllustratorIn(illustrator, region, probeOnly ? 1 : secondLimit, probeOnly ? 0 : secondOffset, budget, 'ip2'),
        db.secondDbTimeoutMs,
        'SECOND_DB_TIMEOUT'
      );
      if (probeOnly) {
        return { cards: main.cards, total: main.total + second.total, rawCount: main.rawCount, secondFailed: false };
      }
      const seen = new Set(main.cards.map(c => c.id));
      const merged = [...main.cards, ...second.cards.filter(c => !seen.has(c.id))];
      return { cards: merged, total: main.total + second.total, rawCount: main.rawCount + second.rawCount, secondFailed: false };
    } catch (error) {
      console.error('second database illustrator search failed; main results only', error?.message || error);
      return { cards: main.cards, total: main.total, rawCount: main.rawCount, secondFailed: true };
    }
  }

  // ---- Card Detail & Market ----
  async function loadCardDetailRpc(cardId, targetDb) {
    let detail = null;
    try {
      detail = await db.fetchJson('/rpc/get_card_detail', { db: targetDb, method: 'POST', body: JSON.stringify({ p_id: String(cardId) }) });
    } catch (error) {
      console.error('card detail rpc failed; using PostgREST queries', error?.message || error);
      return undefined;
    }
    if (!detail || !Array.isArray(detail.cards) || !Array.isArray(detail.series) || !Array.isArray(detail.games)) return undefined;
    if (!detail.cards.length) return null;
    const hydrated = detail.cards.map(c => ({ ...c, printings: c.printings || [], region: c.printings?.[0]?.region || null, language: c.printings?.[0]?.language || null, ...cardImageFields(c, c.printings) }));
    const cards = canonicalizeCatalog({ cards: hydrated }).cards;
    const canonical = cards.find(c => c.id === cardId) || cards[0];
    return { catalog: { source: 'supabase-full-catalog', cards: [canonical], series: detail.series, games: detail.games.filter(g => g.id === canonical.game) }, card: canonical };
  }

  async function loadCardFromDatabaseIn(cardId, targetDb) {
    if (!db.supabaseConfigured()) return null;
    const viaRpc = await loadCardDetailRpc(cardId, targetDb);
    if (viaRpc !== undefined) return viaRpc;
    const safe = String(cardId).replace(/[(),"\\]/g, '');
    if (!safe) return null;
    const cardSelect = 'id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,metadata';
    const cards = await db.fetchJson(`/tcg_cards?${new URLSearchParams({ select: cardSelect, or: `(id.eq.${safe},canonical_id.eq.${safe})`, limit: '100' })}`, { db: targetDb });
    if (!cards?.length) return null;
    const knownIds = new Set(cards.map(c => c.id));
    const siblingCanonicals = [...new Set(cards.map(c => c.canonicalId).filter(id => id && id !== safe))];
    if (siblingCanonicals.length) {
      const siblings = await db.fetchJson(`/tcg_cards?${new URLSearchParams({ select: cardSelect, canonical_id: `in.(${siblingCanonicals.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',')})`, limit: '100' })}`, { db: targetDb });
      for (const sibling of siblings || []) if (!knownIds.has(sibling.id)) { knownIds.add(sibling.id); cards.push(sibling); }
    }
    const ids = cards.map(c => `"${String(c.id).replace(/["\\]/g, '')}"`).join(',');
    const printings = await db.fetchJson(`/tcg_printings?${new URLSearchParams({ select: BROWSE_PRINTING_SELECT, card_id: `in.(${ids})`, limit: '1000' })}`, { db: targetDb });
    const byCard = new Map();
    for (const p of printings || []) {
      const list = byCard.get(p.cardId) || [];
      list.push(p);
      byCard.set(p.cardId, list);
    }
    const hydrated = cards.map(c => ({
      ...c,
      printings: byCard.get(c.id) || [],
      region: byCard.get(c.id)?.[0]?.region || null,
      language: byCard.get(c.id)?.[0]?.language || null,
      ...cardImageFields(c, byCard.get(c.id))
    }));
    const canonicalList = canonicalizeCatalog({ cards: hydrated }).cards;
    const canonical = canonicalList.find(c => c.id === cardId) || canonicalList[0];
    const seriesIds = [...new Set((canonical?.printings || []).map(p => p.seriesId).concat(canonical?.seriesId).filter(Boolean))];
    const series = seriesIds.length
      ? await db.fetchJson(`/tcg_series?select=id,game:game_id,officialCode:official_code,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,region,releaseDate:release_date&${new URLSearchParams({ id: `in.(${seriesIds.map(x => `"${String(x).replace(/["\\]/g, '')}"`).join(',')})` })}`, { db: targetDb })
      : [];
    const games = await db.fetchJson(`/tcg_games?select=id,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko&id=eq.${encodeURIComponent(canonical.game)}`, { db: targetDb });
    return { catalog: { source: 'supabase-full-catalog', cards: [canonical], series: series || [], games: games || [] }, card: canonical };
  }

  async function loadCardFromDatabase(cardId) {
    const targetDb = dbForId(cardId);
    if (targetDb === 'ip2' && !db.secondDbConfigured()) return null;
    return loadCardFromDatabaseIn(cardId, targetDb);
  }

  function loadCardCached(cardId) {
    const hit = cardCache.get(cardId);
    if (hit && (hit.pending || now() - hit.at < CARD_CACHE_TTL_MS)) return joinInFlight(hit.promise, () => { if (cardCache.get(cardId) === hit) cardCache.delete(cardId); }, () => loadCardCached(cardId));
    const entry = { pending: true, at: 0, promise: null };
    entry.promise = loadCardFromDatabase(cardId).then(value => {
      entry.pending = false;
      entry.at = now();
      if (!value) cardCache.delete(cardId);
      return value;
    }, error => {
      cardCache.delete(cardId);
      throw error;
    });
    cardCache.set(cardId, entry);
    while (cardCache.size > CARD_CACHE_MAX) cardCache.delete(cardCache.keys().next().value);
    return entry.promise;
  }

  async function getCard(cardId) {
    if (!db.supabaseConfigured()) {
      const localCatalog = canonicalizeCatalog({ ...getFallbackCatalogCopy(), source: 'catalog.json' });
      const match = localCatalog.cards.find(c => c.id === cardId)
        || localCatalog.cards.find(c => c.physicalCardIds?.includes(cardId) || c.printings?.some(p => p.cardId === cardId || p.id === cardId));
      return { catalog: localCatalog, card: match || null };
    }
    const found = await loadCardCached(cardId).catch(() => null);
    if (found) return found;
    if (catalogCache.value) {
      const shared = catalogCache.value;
      const match = shared.cards.find(c => c.id === cardId)
        || shared.cards.find(c => c.physicalCardIds?.includes(cardId) || c.printings?.some(p => p.cardId === cardId || p.id === cardId));
      if (match) return { catalog: shared, card: match };
    }
    return { catalog: { source: 'supabase-full-catalog', series: [], games: [] }, card: null };
  }

  async function yuyuteiMarket(card, fx) {
    if (!db.supabaseConfigured() || !card.officialCardNumber) return [];
    const params = new URLSearchParams({
      select: 'cardName:card_name,cardNumber:card_number,rarity,price,currency,cardUrl:card_url,imageUrl:image_url,setCode:set_code,setName:set_name,scrapedAt:scraped_at',
      card_number: `eq.${card.officialCardNumber}`,
      order: 'scraped_at.desc',
      limit: '10'
    });
    const rows = await db.fetchJson(`/jp_buyback_prices?${params}`, { db: 'main' });
    return (rows || []).map(r => ({
      ...withTwd(normalizeMarketRecord({
        provider: 'yuyutei',
        market: 'JP',
        cardId: card.id,
        cardName: r.cardName,
        cardNumber: r.cardNumber,
        setCode: r.setCode,
        rarity: r.rarity,
        language: 'ja-JP',
        priceType: 'buyback',
        amount: r.price,
        currency: r.currency,
        imageUrl: r.imageUrl,
        sourceUrl: r.cardUrl,
        observedAt: r.scrapedAt
      }), fx),
      region: 'JP'
    }));
  }

  async function loadVersionSnapshots(card, fx, lookupShared) {
    const ids = priceHistoryCardIds(card, card?.id);
    if (card?.game !== 'pokemon' || ids.length < 2 || !db.supabaseConfigured()) return [];
    try {
      let sharedLookupFailed = false;
      const [rows, sharedIds] = await Promise.all([
        db.fetchJson(`/price_snapshots?${new URLSearchParams(referenceQueryParams(ids))}`, { db: 'main' }),
        lookupShared().catch(error => {
          sharedLookupFailed = true;
          console.error('version price shared lookup failed', error?.message || error);
          return [];
        })
      ]);
      return buildReferencePrices(rows, ids, { fx, amountToTwd, now: now(), sharedIds: Array.isArray(sharedIds) ? sharedIds : [], sharedLookupFailed }).cards;
    } catch (error) {
      console.error('version price snapshots failed', error?.message || error);
      return [];
    }
  }

  async function unifiedMarket(card) {
    const { data: fx, cacheable: fxCacheable } = await getTwdRates();
    // 同一個請求裡各版本價格與 Cardmarket 判斷問的是同一批卡，只查一次。
    let sharedPending = null;
    const lookupShared = () => (sharedPending ??= db.fetchJson('/rpc/price_products_shared', { db: 'main', method: 'POST', body: JSON.stringify({ p_ids: priceHistoryCardIds(card, card.id) }) }));
    const snapshotsPending = loadVersionSnapshots(card, fx, lookupShared);
    const tasks = sourceDisplayDenied('yuyutei') ? [] : [['yuyutei', () => yuyuteiMarket(card, fx)]];
    if (card.game === 'yugioh') {
      tasks.push(['ygoprodeck', async () => {
        // 優先用卡片密碼 id= 精確查，無密碼時退回 name= 精確查，避免 fname=&num=20 把短名經典卡擠出前 20 筆。
        const observedAt = new Date(now()).toISOString();
        const passcode = yugiohPasscode(card);
        const wanted = String(card.nameEn || '').trim().toLowerCase();
        let match = null;
        if (passcode) {
          const byId = await searchYgo(passcode, { mode: 'id' });
          match = byId.find(x => String(x.providerCardId) === passcode) || byId[0] || null;
        }
        if (!match && wanted) {
          const byName = await searchYgo(card.nameEn, { mode: 'name' });
          match = byName.find(x => String(x.name).trim().toLowerCase() === wanted) || null;
        }
        if (!match) return [];
        const printings = card.printings?.length
          ? card.printings.map(p => ({ number: p.localCardNumber, rarity: p.rarity, region: p.region }))
          : [{ number: card.officialCardNumber, rarity: card.rarity, region: card.region }];
        const seen = new Set();
        const rows = [];
        for (const p of printings) {
          if (p.region === 'JP') continue;
          const set = matchYgoprodeckSet(match.sets, p);
          const key = set && `${set.setCode}|${set.rarity}`;
          if (!set || seen.has(key)) continue;
          seen.add(key);
          rows.push({
            ...withTwd(normalizeMarketRecord({
              provider: 'ygoprodeck',
              market: 'YGOPRODeck',
              cardId: card.id,
              providerCardId: match.providerCardId,
              cardName: match.name,
              cardNumber: set.setCode,
              setCode: set.setCode,
              rarity: set.rarity,
              priceType: 'market',
              amount: set.setPriceUsd,
              currency: 'USD',
              observedAt
            }), fx),
            region: p.region || null,
            scope: 'printing-set-price'
          });
        }
        if (!rows.length) {
          rows.notice = '沒有這個版本的 YGOPRODeck set price；改顯示跨版本最低參考價。';
          if (printings.some(p => p.region !== 'JP')) {
            for (const price of crossVersionLowestPrices(match)) {
              rows.push({
                ...withTwd(normalizeMarketRecord({
                  provider: 'ygoprodeck',
                  market: price.market,
                  cardId: card.id,
                  providerCardId: match.providerCardId,
                  cardName: match.name,
                  priceType: 'market',
                  amount: price.amount,
                  currency: price.currency,
                  observedAt
                }), fx),
                scope: 'cross-version-lowest'
              });
            }
          }
        }
        return rows;
      }]);
    }
    if (card.game === 'pokemon' && catalogCollectionAllowed('tcgdexPricing')) {
      const lookups = tcgdexLookups(card);
      if (lookups.length) {
        tasks.push(['tcgdex', async () => (
          await Promise.all(lookups.map(x => (x.language === 'en' ? fetchTcgdexEn : fetchTcgdexJa)(x.id, { expectedName: x.expectedName }).then(rows => rows.map(r => ({ ...r, en: x.language === 'en', lookupCardId: x.cardId, lookupNumber: x.cardNumber })))))
        ).flat().map(r => ({
          ...withTwd(normalizeMarketRecord({
            provider: r.provider,
            market: r.market,
            cardId: r.lookupCardId,
            providerCardId: r.providerCardId,
            cardName: r.en ? (card.nameEn || card.nameZh) : (card.nameJa || card.nameZh),
            cardNumber: r.lookupNumber || card.officialCardNumber,
            language: r.en ? 'en-US' : 'ja-JP',
            priceType: r.priceType,
            amount: r.amount,
            currency: r.currency,
            sourceUrl: r.sourceUrl,
            observedAt: r.observedAt
          }), fx),
          variant: r.variant,
          idProduct: r.idProduct,
          avg7: r.avg7,
          avg30: r.avg30,
          ...(r.confidence ? { confidence: r.confidence } : {}),
          region: r.en ? 'US' : 'JP'
        }))]);
      }
    }
    const settled = await Promise.all(tasks.map(async ([source, run]) => {
      try {
        return { source, status: 'ok', data: await run() };
      } catch (error) {
        return { source, status: 'unavailable', error: publicReason(`market source ${source} failed`, error) };
      }
    }));
    const records = settled.flatMap(x => (Array.isArray(x.data) ? x.data : []));
    let sharedPriceCardIds = [];
    let sharedLookupFailed = false;
    if (card.game === 'pokemon' && db.supabaseConfigured() && records.some(r => r.market === 'Cardmarket')) {
      const cardIds = priceHistoryCardIds(card, card.id);
      try {
        sharedPriceCardIds = await lookupShared() || [];
      } catch (error) {
        // 查共用商品失敗時不可當成沒有共用：將此卡相關 ID 全列為暫時排除 Cardmarket（fail-closed）
        sharedLookupFailed = true;
        sharedPriceCardIds = cardIds;
        console.error('price shared lookup failed', error?.message || error);
      }
    }
    const market = {
      records,
      versions: buildVersionPrices(card, records, await snapshotsPending, { fx, sharedIds: sharedPriceCardIds }),
      sources: settled.map(x => ({ source: x.source, status: x.status, error: x.error || null, notice: x.data?.notice || null })),
      meta: {
        sharedPriceCardIds,
        ...(sharedLookupFailed ? { sharedLookupFailed: true } : {}),
        exchangeRates: fx,
        priceTypes: { listing: '最低掛牌價', buyback: '店家買取／回收', market: '平台參考價', sale: '可驗證成交', user_report: '使用者回報（未驗證）' },
        warning: '不同價格性質不混算中位價；目前沒有可靠成交來源時，不顯示成交價或交易量。'
      }
    };
    marketFxCacheable.set(market, fxCacheable);
    return market;
  }

  function unifiedMarketCached(card) {
    const hit = marketCache.get(card.id);
    if (hit && (hit.pending || now() - hit.at < MARKET_CACHE_MS)) return joinInFlight(hit.promise, () => { if (marketCache.get(card.id) === hit) marketCache.delete(card.id); }, () => unifiedMarketCached(card));
    const entry = { pending: true, at: 0, promise: null };
    entry.promise = unifiedMarket(card).then(value => {
      entry.pending = false;
      entry.at = now();
      if (value.sources.some(source => source.status !== 'ok') || value.meta?.sharedLookupFailed || !marketFxCacheable.get(value)) marketCache.delete(card.id);
      return value;
    }, error => {
      marketCache.delete(card.id);
      throw error;
    });
    marketCache.set(card.id, entry);
    while (marketCache.size > MARKET_CACHE_MAX) marketCache.delete(marketCache.keys().next().value);
    return entry.promise;
  }

  // ---- Events / Movers / Hot Cards / Trends ----
  function loadCatalogEvents(current = now()) {
    if (catalogEventsCache && current - catalogEventsCache.at < 3600000) { const hit = catalogEventsCache; return joinInFlight(hit.promise, () => { if (catalogEventsCache === hit) catalogEventsCache = null; }, () => loadCatalogEvents(current)); }
    const day = offset => new Date(current + offset * 86400000).toISOString().slice(0, 10);
    const entry = { at: current, promise: null };
    const path = `/tcg_series?select=game_id,region,release_date,name_zh,name_ja,name_en,source_url&release_date=gte.${day(-PRICE_HISTORY_DAYS)}&release_date=lte.${day(60)}&order=release_date.asc&limit=500`;
    const second = db.secondDbConfigured()
      ? withTimeout(db.fetchJson(path, { db: 'ip2', timeoutMs: db.secondDbTimeoutMs }), db.secondDbTimeoutMs, 'SECOND_DB_TIMEOUT').catch(error => { console.error('second database events failed', error?.message || error); return []; })
      : Promise.resolve([]);
    entry.promise = Promise.all([db.fetchJson(path, { db: 'main' }), second])
      .then(([main, extra]) => catalogEventsFrom([...(main || []), ...(extra || [])]))
      .catch(error => { catalogEventsCache = null; throw error; });
    catalogEventsCache = entry;
    return entry.promise;
  }

  async function marketEventsResult(game, current = now()) {
    const from = new Date(current - HOME_EVENTS_PAST_DAYS * 86400000).toISOString().slice(0, 10);
    let degraded = false;
    const catalog = await loadCatalogEvents(current).catch(error => {
      degraded = true;
      console.error('catalog events unavailable', error?.message || error);
      return [];
    });
    const events = mergeMarketEvents(marketEventsFor(null, from, current), catalog.filter(event => event.date >= from)).filter(event => !game || event.game === game);
    return {
      payload: { data: events, meta: { note: '發售日與官方消息，不代表會影響價格。', generatedAt: new Date(current).toISOString() } },
      degraded
    };
  }

  // 漲跌榜一次要算 5～20 秒，各機房的快取同時過期時會好幾份一起算（2026-12-22 台北同時 6 份）。
  // 先用 KV 那份；滿 6 小時就回舊的，只讓搶到的那一個在背景重算。KV 只由這裡寫：若讓 saveLastGood 存，快取裡的舊榜單會被蓋上新時間，永遠不更新。
  async function loadPriceMovers(ctx = null) {
    return priceMoversCache.get(() => kvFirst('lastgood:v1:price-movers', computePriceMovers, ctx), { waitUntil: p => ctx?.waitUntil?.(p) });
  }

  // 先回 KV 那份；過了 freshMs 就回舊的，只讓搶到的那一個在背景重算；超過 maxStaleMs 不用舊的。refresh＝不讀 KV，重算後存回。
  async function kvFirst(key, compute, ctx, { freshMs = LAST_GOOD_REFRESH_MS, maxStaleMs = Infinity, useful = value => lastGoodUseful(JSON.stringify(value)), refresh = false } = {}) {
    const activeEnv = currentEnv;
    if (!(activeEnv?.SNAPSHOT_KV || activeEnv?.CARDSCOPE_KV)) return compute();
    const computeAndSave = async () => {
      const fresh = await compute();
      if (useful(fresh)) {
        const save = writeKvRaw(activeEnv, key, { savedAt: new Date(now()).toISOString(), body: JSON.stringify(fresh) }, 30 * 86400);
        if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(save); else await save;
      }
      return fresh;
    };
    if (refresh) return computeAndSave();
    const saved = parseKvJson(await readKvRaw(activeEnv, key));
    const value = parseKvJson(saved?.body), age = now() - Date.parse(saved?.savedAt || '');
    if (!value || !(age < maxStaleMs)) return computeAndSave();
    if (age >= freshMs) {
      // 占位寫在另一個 key：KV 同一個 key 每秒只收一次寫入，和存回共用的話，算得快時新資料會被 429 擋掉。
      // 占位 15 分鐘內不再重算；占位寫不進去（別人剛占走，或額度用完）也不算。
      const claimKey = `${key}:claim`;
      if (now() - Number(await readKvRaw(activeEnv, claimKey) || 0) < CATALOG_HEALTH_REFRESH_CLAIM_MS) return value;
      if (!(await writeKvRaw(activeEnv, claimKey, String(now()), CATALOG_HEALTH_REFRESH_CLAIM_MS / 1000))) return value;
      const task = computeAndSave().catch(error => console.error('kv refresh failed', key, error?.message || error));
      ctx?.waitUntil?.(task);
    }
    return value;
  }

  async function computePriceMovers() {
    const [rows, fxResult] = await Promise.all([
      db.fetchJson('/rpc/price_movers', { db: 'main', method: 'POST', body: JSON.stringify({ p_days: PRICE_MOVERS_DAYS, p_min: PRICE_MOVERS_MIN_EUR, p_limit: 20 }), timeoutMs: BROWSE_HEAVY_TIMEOUT_MS }),
      getTwdRates()
    ]);
    return buildPriceMovers(rows, fxResult.data, now());
  }

  async function loadHotCards(ctx = null) {
    return readSnapshotAllowPartial(hotCardsCache, async () => {
      return kvFirst('lastgood:v1:hot-cards', async () => {
        const rows = await loadHotCardRows((path, options) => db.fetchJson(path, options), { p_days: HOT_CARDS_DAYS, p_limit: HOT_CARDS_LIMIT, p_min: HOT_CARDS_MIN_OPENS }, { secondDbConfigured: db.secondDbConfigured(), secondDbTimeoutMs: db.secondDbTimeoutMs });
        const payload = buildHotCardsPayload(rows, now());
        if (rows.partial) throwPartial('HOT_CARDS', payload);
        return payload;
      }, ctx);
    }, { waitUntil: p => ctx?.waitUntil?.(p) });
  }

  async function loadTrendSnapshot() {
    if (trendCache.data && trendCache.expiresAt > now()) return trendCache.data;
    if (trendCache.promise) { const shared = trendCache.promise; return joinInFlight(shared, () => { if (trendCache.promise === shared) trendCache.promise = null; }, loadTrendSnapshot); }
    const promise = Promise.resolve().then(async () => {
      const params = new URLSearchParams({
        select: 'game,setCode:set_code,setName:set_name,cardCode:card_code,cardNumber:card_number,rarity,cardName:card_name,price,previousPrice:previous_price,currency,cardUrl:card_url,imageUrl:image_url,updatedAt:scraped_at,source',
        source: 'eq.yuyutei',
        previous_price: 'not.is.null',
        order: 'scraped_at.desc'
      });
      const rows = await db.fetchAll(`/jp_buyback_prices?${params}`, 1000, { db: 'main', maxPages: 20 });
      const valid = (rows || []).filter(row => Number(row.previousPrice) > 0 && Number.isFinite(Number(row.price)) && Number(row.price) > Number(row.previousPrice));
      const byCard = new Map();
      for (const row of valid) {
        const key = trendRecordKey(row);
        if (!key) continue;
        const existing = byCard.get(key);
        const rowTime = Date.parse(String(row.updatedAt || ''));
        const existingTime = Date.parse(String(existing?.updatedAt || ''));
        if (!existing || (!Number.isFinite(existingTime) && Number.isFinite(rowTime)) || rowTime > existingTime) byCard.set(key, row);
      }
      const data = [...byCard.values()].map(row => ({
        ...row,
        price: Number(row.price),
        previousPrice: Number(row.previousPrice),
        changePercent: Math.round((Number(row.price) - Number(row.previousPrice)) / Number(row.previousPrice) * 10000) / 100,
        priceType: 'buyback'
      })).sort((a, b) => b.changePercent - a.changePercent || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      return {
        status: 'complete',
        data,
        rowsScanned: (rows || []).length,
        validRows: valid.length,
        uniqueCards: data.length,
        coveredGames: uniqueValues((rows || []).map(row => row.game)),
        coveredSets: uniqueValues((rows || []).map(row => row.setCode || row.setName)),
        observationWindow: trendObservationWindow(rows || [])
      };
    }).then(data => {
      trendCache.data = data;
      trendCache.expiresAt = now() + TREND_CACHE_MS;
      return data;
    }).finally(() => {
      trendCache.promise = null;
    });
    trendCache.promise = promise;
    return promise;
  }

  async function readKvRaw(activeEnv, key) {
    const kv = activeEnv?.SNAPSHOT_KV || activeEnv?.CARDSCOPE_KV || null;
    if (!kv || typeof kv.get !== 'function') return null;
    try {
      return await kv.get(key);
    } catch (error) {
      console.error('kv snapshot read failed', key, error?.message || error);
      return null;
    }
  }

  async function writeKvRaw(activeEnv, key, value, expirationTtl = null) {
    const kv = activeEnv?.SNAPSHOT_KV || activeEnv?.CARDSCOPE_KV || null;
    if (!kv || typeof kv.put !== 'function') return false;
    try {
      const payload = typeof value === 'string' ? value : JSON.stringify(value);
      const opts = Number.isFinite(expirationTtl) && expirationTtl > 0 ? { expirationTtl: Math.floor(expirationTtl) } : undefined;
      await kv.put(key, payload, opts);
      return true;
    } catch (error) {
      console.error('kv snapshot write failed', key, error?.message || error);
      return false;
    }
  }

  function parseKvJson(raw) {
    if (!raw) return null;
    if (typeof raw === 'object') return raw;
    if (typeof raw !== 'string') return null;
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }

  // ---- Price History (/api/cards/:id/price-history) ----
  async function loadPriceHistory(card, requestedId) {
    const current = now();
    const ids = priceHistoryCardIds(card, requestedId);
    const from = new Date(current - PRICE_HISTORY_DAYS * 86400000).toISOString().slice(0, 10);
    let archiveUnavailable = false;
    // 五份資料互不相依，同時抓；與 price_reference_best 同一規則排除共用 Cardmarket 商品。
    const [rows, fxResult, archived, catalogEvents, sharedIds] = await Promise.all([
      db.fetchAll(
        `/price_snapshots?${new URLSearchParams({
          select: 'card_id,provider,variant,currency,snapshot_date,amount,observed_at',
          card_id: `in.(${ids.map(id => `"${id.replaceAll('"', '')}"`).join(',')})`,
          snapshot_date: `gte.${from}`,
          order: 'card_id.asc,provider.asc,variant.asc,snapshot_date.asc'
        })}`,
        1000,
        { db: 'main', maxPages: 25 }
      ),
      getTwdRates(),
      archiveReader.rowsFor(ids, { from }).catch(error => {
        archiveUnavailable = true;
        console.error('price archive unavailable', error?.message || error);
        return [];
      }),
      loadCatalogEvents(current).catch(() => []),
      card?.game === 'pokemon' && db.supabaseConfigured()
        ? db.fetchJson('/rpc/price_products_shared', { db: 'main', method: 'POST', body: JSON.stringify({ p_ids: ids }) }).then(
            list => ({ ids: Array.isArray(list) ? list : [], failed: false }),
            error => {
              console.error('price history shared lookup failed', error?.message || error);
              return { ids: [], failed: true };
            }
          )
        : Promise.resolve({ ids: [], failed: false })
    ]);
    const body = buildPriceHistory(mergeSnapshotRowsWeb(rows, archived), {
      card,
      requestedId,
      fx: fxResult.data,
      now: current,
      sharedIds: sharedIds.ids,
      sharedLookupFailed: sharedIds.failed
    });
    body.meta.events = mergeMarketEvents(
      body.meta.events,
      catalogEvents.filter(event => event.game === card?.game && event.date >= from)
    );
    if (archiveUnavailable) body.meta.archiveUnavailable = true;
    if (sharedIds.failed) body.meta.sharedLookupFailed = true;
    return body;
  }

  function priceHistoryCached(card, requestedId) {
    const current = now();
    const hit = priceHistoryCache.get(requestedId);
    if (hit && (hit.pending || current - hit.at < PRICE_HISTORY_TTL_MS)) return joinInFlight(hit.promise, () => { if (priceHistoryCache.get(requestedId) === hit) priceHistoryCache.delete(requestedId); }, () => priceHistoryCached(card, requestedId));
    const entry = { pending: true, at: 0, promise: null };
    entry.promise = loadPriceHistory(card, requestedId).then(
      value => {
        entry.pending = false;
        entry.at = now() - (value.meta?.archiveUnavailable || value.meta?.sharedLookupFailed ? PRICE_HISTORY_TTL_MS - 60000 : 0);
        return value;
      },
      error => {
        priceHistoryCache.delete(requestedId);
        throw error;
      }
    );
    priceHistoryCache.set(requestedId, entry);
    while (priceHistoryCache.size > PRICE_HISTORY_CACHE_MAX) {
      priceHistoryCache.delete(priceHistoryCache.keys().next().value);
    }
    return entry.promise;
  }

  async function priceHistoryResponse(requestedId) {
    let loaded = null;
    try {
      loaded = await getCard(requestedId);
    } catch {
      return {
        status: 200,
        body: {
          series: [],
          meta: {
            unavailable: 'price-history-unavailable',
            note: priceHistoryNote([]),
            generatedAt: new Date(now()).toISOString()
          }
        }
      };
    }
    if (!loaded?.card) return { status: 404, body: { error: '找不到這張卡' } };
    if (!db.supabaseConfigured()) {
      return {
        status: 200,
        body: {
          series: [],
          meta: {
            note: priceHistoryNote([]),
            windowDays: PRICE_HISTORY_DAYS,
            generatedAt: new Date(now()).toISOString()
          }
        }
      };
    }
    try {
      return { status: 200, body: await priceHistoryCached(loaded.card, requestedId) };
    } catch {
      return {
        status: 200,
        body: {
          series: [],
          meta: {
            unavailable: 'price-history-unavailable',
            note: priceHistoryNote([]),
            windowDays: PRICE_HISTORY_DAYS,
            generatedAt: new Date(now()).toISOString()
          }
        }
      };
    }
  }

  // ---- Graded Prices (/api/graded-prices) & eBay Listings (/api/ebay-listings) ----
  // 營利開關：MONETIZATION=on 時停用限非商業的鑑定卡價格，eBay 連結改走 EPN 聯盟網址。
  const monetized = () => String(currentEnv?.MONETIZATION || '').trim().toLowerCase() === 'on';
  const epnCampaign = () => { const id = String(currentEnv?.EPN_CAMPAIGN_ID || '').trim(); return monetized() && /^\d{5,12}$/.test(id) ? id : ''; };
  // 查無結果／無成交只留記憶體與 Edge 快取，不寫進 KV，避免耗盡每日 1,000 次 KV 寫入額度。
  const KV_SKIP_EMPTY_STATUSES = new Set(['no-match', 'no-sales', 'empty', 'unsupported']);
  // 免費方案 KV 一天只能寫 1000 次：每分鐘同步一次光一個 isolate 就可能寫上千次，放寬成每 50 次或 30 分鐘。
  const QUOTA_WRITE_BATCH = 50;
  const QUOTA_WRITE_INTERVAL_MS = 30 * 60_000;
  function shouldFlushQuota(quota, dailyLimit, current) {
    return quota.used >= dailyLimit
      || (quota.lastWriteUsed === 0 && quota.used > 0)
      || quota.used - quota.lastWriteUsed >= QUOTA_WRITE_BATCH
      || (quota.used > quota.lastWriteUsed && current - quota.lastWriteAt >= QUOTA_WRITE_INTERVAL_MS);
  }

  // 寫配額前先讀 KV，避免多個冷 isolate 交錯寫入把較高的已用次數覆蓋倒退。
  function flushQuota(kvKey, quota, day, current) {
    const localUsed = quota.used;
    const prevLastWriteUsed = quota.lastWriteUsed;
    const delta = Math.max(0, localUsed - prevLastWriteUsed);
    quota.lastWriteUsed = localUsed;
    quota.lastWriteAt = current;
    return (async () => {
      const kvQuota = parseKvJson(await readKvRaw(currentEnv, kvKey));
      const kvUsed = kvQuota && kvQuota.day === day && Number.isFinite(Number(kvQuota.used)) ? Number(kvQuota.used) : 0;
      const nextUsed = kvUsed > prevLastWriteUsed ? Math.max(localUsed, kvUsed + delta) : localUsed;
      if (quota.day === day) {
        const extraSinceSnap = Math.max(0, quota.used - localUsed);
        quota.used = Math.max(quota.used, nextUsed + extraSinceSnap);
        quota.lastWriteUsed = Math.max(quota.lastWriteUsed, nextUsed);
      }
      if (nextUsed <= kvUsed) return;
      await writeKvRaw(currentEnv, kvKey, { day, used: nextUsed }, 172800);
    })();
  }

  async function lookupGradedPrices(input, ctx) {
    const query = gradedQuery(input);
    if (!query) return { status: 'unsupported' };
    if (monetized()) return { status: 'not-configured' };
    const apiKey = String(currentEnv?.POKEMONPRICETRACKER_API_KEY || '').trim();
    if (!apiKey) return { status: 'not-configured' };

    const current = now();
    const memHit = gradedCache.get(query.key);
    if (memHit && memHit.expiresAt > current) return memHit.value;
    if (gradedPending.has(query.key)) { const shared = gradedPending.get(query.key); return joinInFlight(shared, () => { if (gradedPending.get(query.key) === shared) gradedPending.delete(query.key); }, () => lookupGradedPrices(input, ctx)); }

    const kvCacheKey = `${KV_KEYS.gradedCachePrefix}${query.key}`;
    const kvCached = parseKvJson(await readKvRaw(currentEnv, kvCacheKey));
    if (kvCached && kvCached.value && Number(kvCached.expiresAt) > current) {
      if (gradedCache.size >= 500) gradedCache.delete(gradedCache.keys().next().value);
      gradedCache.set(query.key, { value: kvCached.value, expiresAt: Number(kvCached.expiresAt) });
      return kvCached.value;
    }

    const today = new Date(current).toISOString().slice(0, 10);
    const rawLimit = Number(currentEnv?.GRADED_DAILY_LOOKUPS);
    const dailyLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : GRADED_DAILY_LOOKUPS;
    if (gradedQuota.day !== today) {
      gradedQuota = { day: today, used: 0, syncedFromKv: false, lastWriteUsed: 0, lastWriteAt: 0 };
    }
    if (!gradedQuota.syncedFromKv) {
      const kvQuota = parseKvJson(await readKvRaw(currentEnv, KV_KEYS.gradedQuota));
      if (kvQuota && kvQuota.day === today && Number.isFinite(Number(kvQuota.used))) {
        gradedQuota.used = Math.max(gradedQuota.used, Number(kvQuota.used));
        gradedQuota.lastWriteUsed = gradedQuota.used;
        gradedQuota.lastWriteAt = current;
      }
      gradedQuota.syncedFromKv = true;
    }
    if (gradedQuota.used >= dailyLimit) return { status: 'daily-limit' };
    gradedQuota.used++;
    // 節流 KV 配額寫入：首筆、每累計 50 次、滿 30 分鐘或達上限才同步，避免冷 isolate 每次請求寫 KV。
    if (shouldFlushQuota(gradedQuota, dailyLimit, current)) {
      const quotaWrite = flushQuota(KV_KEYS.gradedQuota, gradedQuota, today, current);
      if (ctx?.waitUntil) ctx.waitUntil(quotaWrite);
    }

    const task = (async () => {
      const [fxResult, response] = await Promise.all([
        getTwdRates(),
        fetchFn(`${GRADED_ENDPOINT}?${new URLSearchParams({ ...query.params, includeEbay: 'true', limit: '1' })}`, {
          headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
          signal: AbortSignal.timeout(15000)
        })
      ]);
      if (!response.ok) throw new Error(`GRADED_${response.status}`);
      const usdToTwd = fxResult.data?.rates?.USD;
      const card = pickGradedCard(await response.json(), query);
      const grades = card ? summarizeGrades(card, usdToTwd) : [];
      const value = card
        ? {
            status: grades.length ? 'ok' : 'no-sales',
            name: card.name || null,
            setName: card.setName || null,
            updatedAt: card.ebay?.updatedAt || null,
            grades
          }
        : { status: 'no-match' };
      const expiresAt = now() + GRADED_TTL_MS;
      if (gradedCache.size >= 500) gradedCache.delete(gradedCache.keys().next().value);
      gradedCache.set(query.key, { value, expiresAt });
      if (!KV_SKIP_EMPTY_STATUSES.has(value.status)) {
        const cacheWrite = writeKvRaw(currentEnv, kvCacheKey, { value, expiresAt }, Math.floor(GRADED_TTL_MS / 1000));
        if (ctx?.waitUntil) ctx.waitUntil(cacheWrite);
      }
      return value;
    })().finally(() => {
      gradedPending.delete(query.key);
    });
    gradedPending.set(query.key, task);
    return task;
  }

  async function getEbayAccessToken(clientId, clientSecret, ctx) {
    const current = now();
    if (ebayToken && ebayToken.expiresAt - 60000 > current) return ebayToken.value;
    if (ebayTokenPending) { const shared = ebayTokenPending; return joinInFlight(shared, () => { if (ebayTokenPending === shared) ebayTokenPending = null; }, () => getEbayAccessToken(clientId, clientSecret, ctx)); }
    ebayTokenPending = (async () => {
      const kvToken = parseKvJson(await readKvRaw(currentEnv, KV_KEYS.ebayToken));
      if (kvToken && typeof kvToken.value === 'string' && Number(kvToken.expiresAt) - 60000 > now()) {
        ebayToken = { value: kvToken.value, expiresAt: Number(kvToken.expiresAt) };
        return ebayToken.value;
      }
      const response = await fetchFn(EBAY_TOKEN_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope'
      });
      if (!response.ok) throw new Error(`EBAY_TOKEN_${response.status}`);
      const body = await response.json();
      if (typeof body?.access_token !== 'string' || !(Number(body.expires_in) > 0)) {
        throw new Error('EBAY_TOKEN_INVALID');
      }
      const expiresInSec = Number(body.expires_in);
      const freshToken = { value: body.access_token, expiresAt: now() + expiresInSec * 1000 };
      ebayToken = freshToken;
      // 寫入 KV 前再讀一次，若已有其他 isolate 寫入未過期 token 就不重複寫入以節省額度。
      const tokenWrite = (async () => {
        const existing = parseKvJson(await readKvRaw(currentEnv, KV_KEYS.ebayToken));
        if (existing && typeof existing.value === 'string' && Number(existing.expiresAt) - 60000 > now()) return;
        await writeKvRaw(currentEnv, KV_KEYS.ebayToken, freshToken, Math.max(60, expiresInSec - 60));
      })();
      if (ctx?.waitUntil) ctx.waitUntil(tokenWrite);
      return ebayToken.value;
    })().finally(() => {
      ebayTokenPending = null;
    });
    return ebayTokenPending;
  }

  async function lookupEbayListings(input, ctx) {
    const clientId = String(currentEnv?.EBAY_CLIENT_ID || '').trim();
    const clientSecret = String(currentEnv?.EBAY_CLIENT_SECRET || '').trim();
    const enabled = Boolean(clientId && clientSecret);
    const query = ebayQuery(input);
    if (!query) return { status: 'unsupported', enabled, limited: false, items: [] };
    if (!enabled) return { status: 'not-configured', enabled: false, limited: false, items: [] };

    // ADR 0063：tiers 模式一張卡查 3 次（鑑定、裸卡 NM、裸卡 LP），回傳品相四格；額度也算 3 次。
    const tiered = input.tiers === true, cost = tiered ? 3 : 1;
    const campaign = epnCampaign(), cacheKey = `${query.key}${tiered ? '|tiers' : ''}${campaign ? '|epn' : ''}`;
    const current = now();
    const memHit = ebayCache.get(cacheKey);
    if (memHit && memHit.expiresAt > current) return memHit.result;
    if (ebayPending.has(cacheKey)) { const shared = ebayPending.get(cacheKey); return joinInFlight(shared, () => { if (ebayPending.get(cacheKey) === shared) ebayPending.delete(cacheKey); }, () => lookupEbayListings(input, ctx)); }

    const task = (async () => {
      const today = new Date(current + 8 * 3600e3).toISOString().slice(0, 10);
      const rawLimit = Number(currentEnv?.EBAY_DAILY_LOOKUPS);
      const dailyLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : EBAY_DAILY_LOOKUPS;
      if (ebayQuota.day !== today) {
        ebayQuota = { day: today, used: 0, syncedFromKv: false, lastWriteUsed: 0, lastWriteAt: 0 };
      }
      if (!ebayQuota.syncedFromKv) {
        const kvQuota = parseKvJson(await readKvRaw(currentEnv, KV_KEYS.ebayQuota));
        if (kvQuota && kvQuota.day === today && Number.isFinite(Number(kvQuota.used))) {
          ebayQuota.used = Math.max(ebayQuota.used, Number(kvQuota.used));
          ebayQuota.lastWriteUsed = ebayQuota.used;
          ebayQuota.lastWriteAt = current;
        }
        ebayQuota.syncedFromKv = true;
      }
      if (ebayQuota.used + cost > dailyLimit) {
        return { status: 'limited', enabled: true, limited: true, items: [], ...(tiered ? { tiers: {} } : {}) };
      }
      ebayQuota.used += cost;
      // 節流 KV 配額寫入：首筆、每累計 50 次、滿 30 分鐘或達上限才同步，避免冷 isolate 放大寫入。
      if (shouldFlushQuota(ebayQuota, dailyLimit, current)) {
        const quotaWrite = flushQuota(KV_KEYS.ebayQuota, ebayQuota, today, current);
        if (ctx?.waitUntil) ctx.waitUntil(quotaWrite);
      }

      const auth = await getEbayAccessToken(clientId, clientSecret, ctx);
      const search = async params => {
        const response = await fetchFn(`${EBAY_SEARCH_URL}?${new URLSearchParams(params)}`, {
          signal: AbortSignal.timeout(10000),
          headers: {
            Authorization: `Bearer ${auth}`,
            'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US',
            ...(campaign ? { 'X-EBAY-C-ENDUSERCTX': `affiliateCampaignId=${campaign}` } : {}),
            Accept: 'application/json'
          }
        });
        if (!response.ok) throw new Error(`EBAY_SEARCH_${response.status}`);
        return response.json();
      };
      const affiliate = (items, body) => campaign ? withAffiliateUrls(items, body) : items;
      let result, partial = false;
      if (tiered) {
        // 三次查詢各自成敗：一次失敗只讓那幾格寫「暫時讀不到」（null），不丟掉其他格；全部失敗才算整體失敗。
        const tiers = {}, plans = ebayTierQueries(query);
        const settled = await Promise.allSettled(plans.map(plan => search(plan.params)));
        settled.forEach((outcome, i) => {
          for (const tier of plans[i].tiers) tiers[tier] = outcome.status === 'fulfilled' ? affiliate(pickTier(outcome.value, query.number, { altArt: query.altArt, tier, name: input.name, japanese: query.japanese }), outcome.value) : null;
        });
        if (settled.every(outcome => outcome.status === 'rejected')) throw settled[0].reason;
        partial = settled.some(outcome => outcome.status === 'rejected');
        const any = EBAY_TIERS.some(tier => tiers[tier]?.length);
        result = { status: any ? 'ok' : partial ? 'error' : 'no-match', enabled: true, limited: false, items: [], tiers, fetchedAt: new Date(now()).toISOString() };
      } else {
        const body = await search(query.params);
        const items = affiliate(pickListings(body, query.number, { altArt: query.altArt }), body);
        result = { status: items.length ? 'ok' : 'no-match', enabled: true, limited: false, items };
      }
      // 有一格讀失敗就不快取，下次開卡重查。
      if (!partial) {
        if (ebayCache.size >= 500) ebayCache.delete(ebayCache.keys().next().value);
        ebayCache.set(cacheKey, { result, expiresAt: now() + EBAY_TTL_MS });
      }
      return result;
    })().finally(() => {
      if (ebayPending.get(cacheKey) === task) ebayPending.delete(cacheKey);
    });
    ebayPending.set(cacheKey, task);
    return task;
  }

  // ---- Japan Shop Listings (/api/shop-listings) ----
  async function lookupShopListings(input, ctx) {
    const query = shopQuery(input);
    if (!query) return { status: 'unsupported' };
    const yahooAppId = String(currentEnv?.YAHOO_SHOPPING_APPID || '').trim();
    const yahooAffiliateId = String(currentEnv?.YAHOO_VC_AFFILIATE_ID || '').trim();
    const rakutenAppId = String(currentEnv?.RAKUTEN_APPLICATION_ID || '').trim();
    const rakutenAffiliateId = String(currentEnv?.RAKUTEN_AFFILIATE_ID || '').trim();
    if (!yahooAppId && !rakutenAppId) {
      return {
        status: 'not-configured',
        shops: { yahoo: [], rakuten: [] },
        lowest: null,
        affiliate: false,
        fetchedAt: new Date(now()).toISOString()
      };
    }

    const rawLimit = Number(currentEnv?.SHOP_DAILY_LIMIT);
    const dailyLimit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.floor(rawLimit) : undefined;
    const credKey = [yahooAppId, yahooAffiliateId, rakutenAppId, rakutenAffiliateId, dailyLimit ?? ''].join('\u001f');
    const memKey = `${credKey}\u001f${query.key}`;
    const current = now();
    const memHit = shopCache.get(memKey);
    if (memHit && memHit.expiresAt > current) return memHit.value;
    if (shopPending.has(memKey)) {
      const shared = shopPending.get(memKey);
      return joinInFlight(
        shared,
        () => { if (shopPending.get(memKey) === shared) shopPending.delete(memKey); },
        () => lookupShopListings(input, ctx)
      );
    }

    const task = (async () => {
      let lookup = shopLookups.get(credKey);
      if (!lookup) {
        lookup = createShopListings({
          yahooAppId,
          yahooAffiliateId,
          rakutenAppId,
          rakutenAffiliateId,
          fetchFn,
          now,
          ...(dailyLimit ? { dailyLimit } : {})
        });
        shopLookups.set(credKey, lookup);
        while (shopLookups.size > 4) shopLookups.delete(shopLookups.keys().next().value);
      }

      const value = await lookup(input);
      if (value && value.status !== 'error' && value.status !== 'limited' && value.status !== 'not-configured' && value.status !== 'unsupported' && !value.errors) {
        const expiresAt = now() + SHOP_TTL_MS;
        if (shopCache.size >= 500) shopCache.delete(shopCache.keys().next().value);
        shopCache.set(memKey, { value, expiresAt });
        // shop-listings 已有 6 小時 Edge Cache，不逐卡寫入 KV 以節省免費版每日 1,000 次寫入額度。
      }
      return value;
    })().finally(() => {
      if (shopPending.get(memKey) === task) shopPending.delete(memKey);
    });
    shopPending.set(memKey, task);
    return task;
  }

  // ---- SEO (/?card=<id>, /?series=<id>) & Sitemaps (/sitemap.xml, /sitemaps/*.xml) ----
  function seoCacheGet(key) {
    const hit = seoCache.get(key);
    if (hit && hit.expiresAt > now()) return hit.value;
    seoCache.delete(key);
    return undefined;
  }

  function seoCacheSet(key, value, ttlMs) {
    seoCache.delete(key);
    seoCache.set(key, { value, expiresAt: now() + ttlMs });
    while (seoCache.size > SEO_CACHE_MAX) seoCache.delete(seoCache.keys().next().value);
  }

  async function loadSeoForCard(cardId, publicBaseUrl, neutral = false) {
    const loaded = db.supabaseConfigured() ? await loadCardCached(cardId) : await getCard(cardId);
    if (!loaded?.card) return null;
    const { catalog, card } = loaded;
    const seriesId = card.printings?.[0]?.seriesId || card.seriesId;
    const series = (catalog.series || []).find(s => s.id === seriesId) || null;
    const game = (catalog.games || []).find(g => g.id === card.game) || null;
    const seriesById = new Map([...(catalog.series || []), ...(card.printingSeries || [])].filter(s => s?.id).map(s => [s.id, s]));
    return cardSeo({ card, series: neutral ? null : series, game, baseUrl: publicBaseUrl, rarityLabel: rarityDisplayLabel, seriesById, neutral });
  }

  // onPartial：先查到系列、卡表還沒回來時，交出沒有卡片連結的版本，逾時才用得上。
  async function loadSeoForSeries(seriesId, publicBaseUrl, ctx, onPartial) {
    let series = null;
    let printingCount = null;
    let cards = [];
    const targetDb = dbForId(seriesId);
    if (targetDb === 'ip2' && !db.secondDbConfigured()) return null;
    const jpPack = targetDb === 'ip2' ? jpWallPack('yugioh', seriesId) : null;
    if (jpPack) {
      const [pack] = await jpRows(`${JP_PACKS_PATH}&pid=eq.${jpPack}`);
      return pack ? seriesSeo({ series: jpPackSeries(pack), baseUrl: publicBaseUrl, printingCount: pack.officialCount, cards }) : null;
    }
    if (db.supabaseConfigured()) {
      // 兩個查詢一起送：各要 0.3～0.5 秒來回，一個接一個時常超過 1.5 秒上限。
      // 卡表以 tcg_printings 的不重複 card_id 為準（航海王 tw- 系列、遊戲王再錄彈的 tcg_cards.series_id 在別的系列）；超過一次撈得完的量就不報張數。
      // 同一次查詢帶出卡片頁連結（canonical id），給不執行 JavaScript 的爬蟲從系列頁走到每張卡。
      const printingsTask = db.fetchPage(`/tcg_printings?${new URLSearchParams({ select: SERIES_SEO_SELECT, series_id: `eq.${seriesId}`, order: 'local_card_number.asc,id.asc', limit: '3000' })}`, { db: targetDb });
      printingsTask.catch(() => {}); // 系列查詢先失敗時，這個結果沒有人等
      const rows = await db.fetchJson(
        `/tcg_series?${new URLSearchParams({
          select: 'id,game:game_id,officialCode:official_code,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,region,releaseDate:release_date',
          id: `eq.${seriesId}`,
          limit: '1'
        })}`,
        { db: targetDb }
      );
      series = rows?.[0] || null;
      if (series) {
        onPartial?.(seriesSeo({ series, baseUrl: publicBaseUrl, printingCount, cards }));
        const page = await printingsTask;
        printingCount = page.data.length >= page.total ? new Set(page.data.map(row => row.card_id)).size : null;
        cards = seriesSeoCards(page.data);
      }
    } else {
      const catalog = await loadCatalogShared(ctx);
      series = (catalog.series || []).find(s => s.id === seriesId) || null;
    }
    return series ? seriesSeo({ series, baseUrl: publicBaseUrl, printingCount, cards }) : null;
  }

  async function loadSeo(target, publicBaseUrl, ctx = null, runtimeEnv = env) {
    currentEnv = runtimeEnv || env;
    const baseUrl = normalizeBaseUrl(publicBaseUrl || currentEnv?.PUBLIC_BASE_URL);
    const jpWall = target.kind === 'series' ? Boolean(jpWallPack('yugioh', target.id)) : Boolean(target.release && jpWallCard(target.id));
    const key = `${target.kind}:${target.id}:${baseUrl}${jpWall ? ':jpwall' : ''}`;
    let entry = seoCacheGet(key);
    if (entry === undefined) {
      const cacheReq = canonicalEdgeKeyRequest('seo', '/seo', { kind: target.kind, id: target.id, base: baseUrl, jpwall: jpWall ? 1 : null });
      const edgeHit = await matchEdgeCache(cacheReq);
      if (edgeHit) {
        try {
          const parsed = await edgeHit.json();
          if (parsed && (parsed.seo || parsed.missing)) {
            seoCacheSet(key, parsed, parsed.seo ? SEO_CACHE_TTL_MS : SEO_NEGATIVE_TTL_MS);
            return parsed;
          }
        } catch {}
      }
      let partial = null;
      const load = (async () => {
        const seo = await (target.kind === 'card'
          ? loadSeoForCard(target.id, baseUrl, jpWall)
          : loadSeoForSeries(target.id, baseUrl, ctx, value => { partial = value; }));
        const loaded = seo ? { seo } : { missing: true };
        const ttlMs = seo ? SEO_CACHE_TTL_MS : SEO_NEGATIVE_TTL_MS;
        seoCacheSet(key, loaded, ttlMs);
        writeEdgeCache(ctx, cacheReq, jsonRes(200, loaded), `public, max-age=${Math.floor(ttlMs / 1000)}`);
        return loaded;
      })();
      // 逾時後讓查詢跑完並寫進快取：爬蟲照 Retry-After 回來時直接命中，不必重查一次、再逾時一次。
      ctx?.waitUntil?.(load.catch(() => {}));
      try {
        entry = await withTimeout(load, SEO_LOAD_TIMEOUT_MS, 'SEO_TIMEOUT');
      } catch (error) {
        console.error('seo lookup failed', error?.message || error);
        // 沒有卡片連結的版本只給這一次，不寫快取
        return partial ? { seo: partial } : { fallback: true };
      }
    }
    return entry;
  }

  function xmlRes(body) {
    return new Response(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Cache-Control': 'public, max-age=3600'
      }
    });
  }

  async function handleSitemap(request, url, ctx, runtimeEnv = env) {
    currentEnv = runtimeEnv || env;
    const pathname = url.pathname;
    const publicBaseUrl = normalizeBaseUrl(currentEnv?.PUBLIC_BASE_URL);
    if (pathname === '/sitemaps/pages.xml') {
      return xmlRes(renderUrlSet(pageSitemapEntries(publicBaseUrl, [...db.catalogGameIds()])));
    }

    const cacheReq = canonicalEdgeKeyRequest('sitemap', pathname);
    const cached = await matchEdgeCache(cacheReq, 'public, max-age=3600');
    if (cached) return cached;

    const indexDoc = normalizeKvSitemapIndex(await readKvRaw(currentEnv, KV_KEYS.sitemapIndex));
    if (!indexDoc) {
      if (!db.supabaseConfigured()) return jsonRes(503, { error: '尚未設定資料庫' });
      return jsonRes(503, { error: 'Sitemap 暫時無法產生' });
    }

    if (pathname === '/sitemap.xml') {
      const res = xmlRes(indexDoc.xml);
      writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SITEMAP);
      return res;
    }

    if (pathname === '/sitemaps/series.xml') {
      const seriesXml = normalizeKvSitemapXml(await readKvRaw(currentEnv, KV_KEYS.sitemapSeries));
      if (!seriesXml) {
        return jsonRes(503, { error: db.supabaseConfigured() ? 'Sitemap 暫時無法產生' : '尚未設定資料庫' });
      }
      const res = xmlRes(seriesXml);
      writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SITEMAP);
      return res;
    }

    const cardFile = pathname.match(/^\/sitemaps\/cards-(\d+)\.xml$/);
    const fileIndex = cardFile ? Number(cardFile[1]) : 0;
    if (!fileIndex || fileIndex < 1 || fileIndex > indexDoc.cardFileCount) {
      return jsonRes(404, { error: 'Not found' });
    }
    const cardXml = normalizeKvSitemapXml(await readKvRaw(currentEnv, sitemapCardsKvKey(fileIndex)));
    if (!cardXml) return jsonRes(404, { error: 'Not found' });
    const res = xmlRes(cardXml);
    writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SITEMAP);
    return res;
  }

  // ---- Endpoint Dispatch ----
  // 資料庫失敗時退回 KV 裡上一份成功的回應：只限首頁與行情頁會用到、沒有篩選的固定請求。
  const LAST_GOOD_REFRESH_MS = 6 * 3600 * 1000; // 最多每 6 小時寫一次 KV，免費方案一天 1000 次寫入
  const LAST_GOOD_COOLDOWN_MS = 5 * 60 * 1000; // 失敗後 5 分鐘內直接回 KV，不再讓使用者等資料庫逾時
  const lastGoodSavedAt = new Map();
  const lastGoodFailedUntil = new Map();

  function lastGoodKey(apiKey, request, url) {
    if (request.method !== 'GET') return null;
    const params = [...url.searchParams.keys()];
    if ((apiKey === 'price-movers' || apiKey === 'hot-cards') && params.length === 0) return `lastgood:v1:${apiKey}`;
    const game = url.searchParams.get('game');
    if (apiKey === 'cards' && params.length === 3 && url.searchParams.get('sort') === 'rarity-desc' && url.searchParams.get('limit') === '40' && db.catalogGameIds().has(game)) {
      return `lastgood:v1:cards:${game}:rarity-desc:40`;
    }
    return null;
  }

  function lastGoodUseful(text) {
    const body = parseKvJson(text);
    if (!body || body.meta?.unavailable) return false;
    const data = body.data;
    if (Array.isArray(data)) return data.length > 0;
    if (data && Array.isArray(data.up)) return data.up.length + (data.down?.length || 0) > 0;
    return Boolean(data);
  }

  const lastGoodDue = key => now() - (lastGoodSavedAt.get(key) || 0) >= LAST_GOOD_REFRESH_MS;

  async function saveLastGood(activeEnv, key, body) {
    const at = now();
    lastGoodSavedAt.set(key, at); // 先佔位，同一個 isolate 不重複寫
    const stored = parseKvJson(await readKvRaw(activeEnv, key));
    const storedAt = Date.parse(stored?.savedAt || '');
    if (at - storedAt < LAST_GOOD_REFRESH_MS) { lastGoodSavedAt.set(key, storedAt); return; }
    const text = await body;
    if (!lastGoodUseful(text) || !(await writeKvRaw(activeEnv, key, { savedAt: new Date(at).toISOString(), body: text }, 30 * 86400))) {
      lastGoodSavedAt.delete(key);
    }
  }

  async function readLastGood(activeEnv, key) {
    const stored = parseKvJson(await readKvRaw(activeEnv, key));
    if (typeof stored?.body !== 'string') return null;
    return new Response(stored.body, {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=60', 'X-CardSeek-Stale': stored.savedAt || '1' }
    });
  }

  const edgeRefreshAt = new Map();
  async function handleWithRefresh(apiKey, request, url, ctx, runtimeEnv) {
    const res = await handleRoute(apiKey, request, url, ctx, runtimeEnv);
    if (!res.headers.has(EDGE_STALE)) return res;
    const headers = new Headers(res.headers);
    headers.delete(EDGE_STALE);
    // 同一個網址一分鐘內只更新一次；失敗就維持舊的，到期後照原本流程重查。
    if (now() - (edgeRefreshAt.get(url.href) || 0) >= 60000) {
      edgeRefreshAt.set(url.href, now());
      while (edgeRefreshAt.size > 200) edgeRefreshAt.delete(edgeRefreshAt.keys().next().value);
      const refreshUrl = new URL(url);
      refreshUrl.searchParams.delete('open'); // 開頁次數已經記過
      const refresh = handleRoute(apiKey, request, refreshUrl, ctx, runtimeEnv, { refresh: true }).catch(error => console.error('edge refresh failed', error?.message || error));
      ctx?.waitUntil?.(refresh);
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }

  async function handle(apiKey, request, url, ctx, runtimeEnv = env) {
    const activeEnv = runtimeEnv || env;
    currentEnv = activeEnv;
    const kv = activeEnv?.SNAPSHOT_KV || activeEnv?.CARDSCOPE_KV;
    const key = kv ? lastGoodKey(apiKey, request, url) : null;
    if (!key) return handleWithRefresh(apiKey, request, url, ctx, runtimeEnv);
    if ((lastGoodFailedUntil.get(key) || 0) > now()) {
      const saved = await readLastGood(activeEnv, key);
      if (saved) return saved;
    }
    const res = await handleWithRefresh(apiKey, request, url, ctx, runtimeEnv);
    // 部分結果（第二庫失敗）回的是 no-store：不當成「好的」存進 KV。
    if (res.status === 200 && db.supabaseConfigured() && res.headers.get('Cache-Control') !== 'no-store') {
      lastGoodFailedUntil.delete(key);
      if (apiKey === 'price-movers' || apiKey === 'hot-cards' || !lastGoodDue(key)) return res; // 漲跌榜、最熱卡由 kvFirst 自己存
      const save = saveLastGood(activeEnv, key, res.clone().text()).catch(error => console.error('last-good save failed', key, error?.message || error));
      if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(save); else await save;
      return res;
    }
    if (res.status >= 500) {
      const saved = await readLastGood(activeEnv, key);
      if (saved) {
        lastGoodFailedUntil.set(key, now() + LAST_GOOD_COOLDOWN_MS);
        console.error('serving last-good snapshot', key);
        return saved;
      }
    }
    return res;
  }

  async function computeCatalogHealth(ctx) {
    const [healthRaw, storage, secondStorage] = await Promise.all([loadCatalogHealth(ctx), loadStorageReport('main'), loadStorageReport('ip2')]);
    const { _fallback, ...health } = healthRaw;
    const body = JSON.stringify({
      data: {
        ...health,
        storage: { status: storageStatus(storage) },
        ...(db.secondDbConfigured() ? { secondStorage: { status: storageStatus(secondStorage) } } : {})
      }
    });
    const cacheable = (
      !_fallback &&
      db.supabaseConfigured() &&
      !healthRaw.cache?.stale &&
      healthRaw.cache?.status !== 'partial' &&
      storage !== null &&
      (!db.secondDbConfigured() || secondStorage !== null)
    );
    return { body, cacheable };
  }

  async function handleRoute(apiKey, request, url, ctx, runtimeEnv = env, reqState = null) {
    currentEnv = runtimeEnv || env;
    try {
      switch (apiKey) {
        case 'catalog-health': {
          if (request.method === 'HEAD') {
            return new Response(null, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
          }
          // 監測用 ?storage=1：只回兩庫狀態，不跑整站收錄統計（那支 RPC 每次約 19 秒，曾佔主庫磁碟讀取一半以上）
          if (url.searchParams.get('storage') === '1') {
            const [storage, secondStorage] = await Promise.all([loadStorageReport('main'), loadStorageReport('ip2')]);
            return jsonRes(200, { data: {
              storage: { status: storageStatus(storage) },
              ...(db.secondDbConfigured() ? { secondStorage: { status: storageStatus(secondStorage) } } : {})
            } });
          }
          const cacheReq = canonicalEdgeKeyRequest('health', '/api/catalog/health');
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          const activeEnv = runtimeEnv || env;
          const kvStored = parseKvJson(await readKvRaw(activeEnv, CATALOG_HEALTH_KV_KEY));
          const kvSavedAtMs = Date.parse(kvStored?.savedAt || '');
          if (typeof kvStored?.body === 'string' && kvStored.body.length > 0 && Number.isFinite(kvSavedAtMs)) {
            const res = new Response(kvStored.body, {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
            });
            if (now() - kvSavedAtMs < CATALOG_HEALTH_KV_TTL_MS) {
              writeEdgeCache(ctx, cacheReq, res, 'public, max-age=600');
              return res;
            }
            if (!catalogHealthKvRefreshPending) {
              const refreshTask = (async () => {
                try {
                  // 先把舊快照的時間往後推 15 分鐘當作「有人在算了」：別的 isolate 讀到就直接回舊的，
                  // 不會同時各跑一次 19 秒的 catalog_health_snapshot_v2（主庫最耗 Disk IO 的查詢之一）。算失敗 15 分鐘後再有人重試。
                  await writeKvRaw(activeEnv, CATALOG_HEALTH_KV_KEY, {
                    savedAt: new Date(now() - CATALOG_HEALTH_KV_TTL_MS + CATALOG_HEALTH_REFRESH_CLAIM_MS).toISOString(),
                    body: kvStored.body
                  }).catch(() => {});
                  const { body, cacheable } = await computeCatalogHealth(ctx);
                  if (cacheable) {
                    await writeKvRaw(activeEnv, CATALOG_HEALTH_KV_KEY, {
                      savedAt: new Date(now()).toISOString(),
                      body
                    });
                  }
                } catch (error) {
                  console.error('catalog health kv refresh failed', error?.message || error);
                } finally {
                  catalogHealthKvRefreshPending = null;
                }
              })();
              catalogHealthKvRefreshPending = refreshTask;
              if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(refreshTask);
            }
            return res;
          }
          const { body, cacheable } = await computeCatalogHealth(ctx);
          const res = new Response(body, {
            status: 200,
            headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
          });
          if (cacheable) {
            writeEdgeCache(ctx, cacheReq, res, 'public, max-age=600');
            const kvWrite = writeKvRaw(activeEnv, CATALOG_HEALTH_KV_KEY, {
              savedAt: new Date(now()).toISOString(),
              body
            });
            if (typeof ctx?.waitUntil === 'function') ctx.waitUntil(kvWrite);
            else await kvWrite;
          }
          return res;
        }

        case 'providers':
          return jsonRes(200, { data: providerStatusFromEnv(env) });

        case 'catalog-sources':
          return jsonRes(200, { data: publicSourcePolicies(), meta: sourcePolicySummary() });

        case 'catalog-sync-status': {
          if (!db.supabaseConfigured()) return jsonRes(200, { data: [] });
          const cacheReq = canonicalEdgeKeyRequest('catalog-sync-status', '/api/catalog/sync-status');
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          try {
            const data = await db.fetchJson('/catalog_sync_runs?select=provider,scope,status,rowsSeen:rows_seen,rowsWritten:rows_written,startedAt:started_at,finishedAt:finished_at&provider=not.in.(price-snapshot,price-archive,tcgcsv-pricing)&order=started_at.desc&limit=12', { db: 'main' });
            const res = jsonRes(200, { data });
            writeEdgeCache(ctx, cacheReq, res, 'public, max-age=1800');
            return res;
          } catch (error) {
            console.error('sync status failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'trends': {
          const requestedLimit = Math.floor(Number(url.searchParams.get('limit')));
          const limit = Math.min(Math.max(Number.isFinite(requestedLimit) && requestedLimit > 0 ? requestedLimit : 12, 1), 50);
          if (sourceDisplayDenied('yuyutei')) {
            return jsonRes(200, {
              data: [],
              meta: { ...trendMeta({ status: 'unavailable', rowsScanned: 0, validRows: 0, uniqueCards: 0, observationWindow: trendObservationWindow([]) }, now()), disabled: true, disabledReason: 'source-denied' }
            });
          }
          if (!db.supabaseConfigured()) {
            return jsonRes(200, { data: [], meta: trendMeta({ status: 'unavailable', rowsScanned: 0, validRows: 0, uniqueCards: 0, observationWindow: trendObservationWindow([]) }, now()) });
          }
          try {
            const snapshot = await loadTrendSnapshot();
            return jsonRes(200, { data: snapshot.data.slice(0, limit), meta: trendMeta(snapshot, now()) });
          } catch (error) {
            console.error('trend snapshot failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取', meta: trendMeta({ status: 'unavailable', rowsScanned: 0, validRows: 0, uniqueCards: 0, observationWindow: trendObservationWindow([]) }, now()) });
          }
        }

        case 'buyback-prices': {
          if (!db.supabaseConfigured()) return jsonRes(200, { data: [], meta: { source: 'yuyutei-buyback', warning: '沒有資料庫時不建立示範價格' } });
          const requestedGame = (url.searchParams.get('game') || '').trim().toLowerCase();
          const providerGame = sourceDisplayDenied('yuyutei') ? null : BUYBACK_PROVIDER_GAMES.get(requestedGame) || null;
          if (!providerGame) return jsonRes(200, { data: [], meta: { source: 'yuyutei-buyback', warning: '此 IP 目前沒有可驗證的買取價格來源，因此不顯示價格。' } });
          try {
            const rows = await cachedBrowseRows(
              `buyback:${providerGame}`,
              () => db.fetchJson(`/jp_buyback_prices?select=game,cardNumber:card_number,rarity,cardName:card_name,price,currency,cardUrl:card_url,updatedAt:scraped_at&source=eq.yuyutei&game=eq.${providerGame}&order=scraped_at.desc&limit=500`, { db: 'main' })
            );
            const seen = new Set();
            const data = [];
            for (const row of rows || []) {
              const key = String(row.cardNumber || '').trim().toUpperCase();
              if (!key || seen.has(key) || !Number.isFinite(Number(row.price))) continue;
              seen.add(key);
              data.push({ ...row, price: Number(row.price), priceType: 'buyback' });
            }
            return jsonRes(200, { data, meta: { source: 'yuyutei-buyback', label: '遊々亭日版買取價', warning: '只用於篩選與排序有可靠對應的卡片；不是成交價、掛牌價或市場均價。' } });
          } catch (error) {
            console.error('buyback prices failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'images-onepiece': {
          const fetchSite = String(request.headers.get('sec-fetch-site') || '').trim().toLowerCase();
          if (fetchSite === 'cross-site') return jsonRes(403, { error: '禁止跨站讀取圖片' });
          const target = onePieceImageTarget(url.searchParams.get('url'));
          if (!target) return jsonRes(400, { error: '不支援的圖片來源' });
          const cacheReq = canonicalEdgeKeyRequest('onepiece-img', '/api/images/onepiece', { url: target.href });
          const cached = await matchEdgeCache(cacheReq);
          if (cached) return cached;
          let isInitiator = false;
          // 合併同 isolate 同網址的並行請求，並由單一發起者寫入 Edge Cache。
          const load = () => {
            const shared = onePieceImgPending.get(target.href);
            if (shared) {
              return joinInFlight(
                shared,
                () => { if (onePieceImgPending.get(target.href) === shared) onePieceImgPending.delete(target.href); },
                load
              );
            }
            isInitiator = true;
            const task = fetchOnePieceImageBytes(target.href).finally(() => {
              if (onePieceImgPending.get(target.href) === task) onePieceImgPending.delete(target.href);
            });
            onePieceImgPending.set(target.href, task);
            return task;
          };
          const result = await load();
          if (!result.ok) return jsonRes(502, { error: result.error });
          const res = new Response(result.body, {
            status: 200,
            headers: {
              'Content-Type': result.contentType,
              'Content-Length': String(result.body.byteLength),
              'Cache-Control': 'public, max-age=2592000, stale-while-revalidate=604800',
              'X-Content-Type-Options': 'nosniff',
              'X-Robots-Tag': 'noindex, noimageindex',
              'Cross-Origin-Resource-Policy': 'same-origin'
            }
          });
          if (isInitiator) writeEdgeCache(ctx, cacheReq, res);
          return res;
        }

        case 'catalog': {
          const jpWall = yugiohJpWallOn(currentEnv) && jpWallAsked(url);
          const cacheReq = canonicalEdgeKeyRequest('catalog', '/api/catalog', jpWall ? { jpwall: 1 } : null);
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          const catalog = await loadCatalogShared(ctx);
          const { data, complete } = jpWall ? await withYugiohJpPacks(catalog) : { data: catalog, complete: true };
          let res;
          if (!data.fallbackReason && complete) {
            let jsonStr = catalogJsonCache.get(data);
            if (jsonStr === undefined) {
              jsonStr = JSON.stringify({ data, meta: { source: data.source, fallbackReason: null } });
              catalogJsonCache.set(data, jsonStr);
            }
            res = new Response(jsonStr, {
              status: 200,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                ...SHORT_CACHE
              }
            });
            writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_CATALOG);
          } else {
            res = jsonRes(200, { data, meta: { source: data.source, fallbackReason: data.fallbackReason, ...(complete ? {} : { jpWall: 'unavailable' }) } });
          }
          return res;
        }

        case 'products': {
          const cacheReq = canonicalEdgeKeyRequest('products', '/api/products');
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          try {
            const catalog = await loadProductSets(ctx);
            let res;
            if (!catalog.partial) {
              let jsonStr = productJsonCache.get(catalog);
              if (jsonStr === undefined) {
                jsonStr = JSON.stringify({ data: catalog.products, series: catalog.series, meta: productFeedMeta(catalog) });
                productJsonCache.set(catalog, jsonStr);
              }
              res = new Response(jsonStr, {
                status: 200,
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  ...SHORT_CACHE
                }
              });
              writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_CATALOG);
            } else {
              res = jsonRes(200, { data: catalog.products, series: catalog.series, meta: productFeedMeta(catalog) }, {});
            }
            return res;
          } catch (error) {
            console.error('products failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'cards': {
          const requestedGame = (url.searchParams.get('game') || '').trim();
          const allowedGames = db.catalogGameIds();
          if (requestedGame && dbForGame(requestedGame) === 'ip2' && !db.secondDbConfigured()) return jsonRes(503, { error: '此遊戲資料暫時無法連線' });
          if (requestedGame && !allowedGames.has(requestedGame)) return jsonRes(400, { error: '請選擇單一卡牌遊戲' });
          const region = normalizeBrowseRegion(url.searchParams.get('region'));
          const rarity = normalizeBrowseRarity(url.searchParams.get('rarity'));
          const sort = normalizeBrowseSort(url.searchParams.get('sort'), requestedGame);
          const seriesId = (url.searchParams.get('series') || '').trim() || null;
          const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get('limit'))) || 60, 1), BROWSE_PAGE_MAX);
          const offset = Math.min(Math.max(Math.floor(Number(url.searchParams.get('offset'))) || 0, 0), 200000);
          if (region && !CATALOG_REGION_IDS.has(region)) return jsonRes(400, { error: '不支援的版本地區' });
          if (seriesId && seriesId.length > 128) return jsonRes(400, { error: '系列代碼過長' });
          if (rarity && !BROWSE_RARITY_FORMAT.test(rarity)) return jsonRes(400, { error: '稀有度格式不正確' });
          // 查詢會先去掉系列代碼裡的怪字元：去掉後才變成日版系列的先擋，不讓它用別的快取鍵讀真的系列
          const jpWall = jpWallAsked(url);
          if (jpWall && seriesId && !jpPackId(seriesId) && jpWallPack(requestedGame, safeSeriesId(seriesId))) return jsonRes(400, { error: '系列代碼格式不正確' });

          const cacheReq = canonicalEdgeKeyRequest('cards', '/api/cards', {
            game: requestedGame,
            region,
            rarity,
            sort,
            series: seriesId,
            limit,
            offset,
            // 開關打開前，這種系列編號會查到 0 張並存進快取：換一把鍵才不會讀到
            jpwall: jpWall && jpWallPack(requestedGame, seriesId) ? 1 : null,
            // 遊戲王單一系列改照印製卡號排：換一把鍵，舊順序的快取不會和新順序的下一頁接在一起
            // 「全部卡片」的稀有度排序改照顯示的印刷排，同樣換一把鍵；資料庫要先套用 20261227220000 再部署
            order: requestedGame !== 'yugioh' ? null : seriesId ? 'printed-2' : String(sort || '').startsWith('rarity-') ? 'shown' : null
          });
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;

          if (requestedGame && db.supabaseConfigured()) {
            try {
              const started = performance.now();
              const page = await browseDatabaseCards(requestedGame, { region, rarity, seriesId, sort, limit, offset, ctx, jpWall });
              const priced = requestedGame === 'pokemon' ? await attachReferencePrices(page.data) : null;
              const serverTiming = Object.entries(page.timings || {})
                .map(([name, dur]) => `${name};dur=${dur}`)
                .concat(`total;dur=${Math.round(performance.now() - started)}`)
                .join(', ');
              const res = jsonRes(
                200,
                {
                  data: page.data,
                  meta: {
                    source: 'supabase-full-catalog',
                    game: requestedGame,
                    seriesId,
                    region,
                    rarity,
                    sort,
                    limit,
                    offset,
                    hasMore: page.hasMore,
                    total: page.total,
                    facets: page.facets,
                    facetStatus: page.facetStatus,
                    errors: page.errors,
                    referencePriced: page.referencePriced ?? null
                  }
                },
                { ...SHORT_CACHE, 'Server-Timing': serverTiming }
              );
              // 價格排序失敗、改用卡號順序的那份不存，免得蓋掉還能用的舊資料。
              if (!priced?.referenceFailed && !page.sortFallback) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_BROWSE);
              return res;
            } catch (error) {
              if (error?.code === 'BROWSE_BUSY') return jsonRes(503, { error: '目前篩選與排序的請求較多，請稍後再試' }, { 'Retry-After': '5' });
              if (error?.code === 'BROWSE_REFUSED') return jsonRes(502, { error: '這個系列太大，無法在備援模式下載入' });
              console.error('browse failed', error?.message || error);
              return jsonRes(502, { error: '資料暫時無法讀取' });
            }
          }

          const catalog = await loadCatalogShared(ctx);
          const gameCards = requestedGame ? catalog.cards.filter(card => card.game === requestedGame) : catalog.cards;
          const printingByCard = buildPrintingIndex(gameCards.flatMap(card => (card.printings || []).map(printing => ({ ...printing, cardId: printing.cardId || card.id }))));
          const page = buildBrowsePage(gameCards, { region, rarity, seriesId, sort, limit, offset, printingByCard });
          const res = jsonRes(
            200,
            {
              data: page.data,
              meta: {
                source: catalog.source,
                game: requestedGame || null,
                seriesId,
                region,
                rarity,
                sort,
                limit,
                offset,
                hasMore: page.hasMore,
                total: page.total,
                facets: page.facets,
                facetStatus: page.facetStatus
              }
            },
            catalog.fallbackReason ? {} : SHORT_CACHE
          );
          if (!catalog.fallbackReason) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_BROWSE);
          return res;
        }

        case 'search': {
          const rawRegion = (url.searchParams.get('region') || '').trim().toUpperCase();
          const regionParam = !rawRegion || rawRegion === 'ALL' ? 'ALL' : rawRegion;
          if (regionParam !== 'ALL' && !CATALOG_REGION_IDS.has(regionParam)) return jsonRes(400, { error: '不支援的版本地區' });
          const rawQ = (url.searchParams.get('q') || '').trim().slice(0, 100);
          const illustrator = (url.searchParams.get('illustrator') || '').trim().slice(0, 100);
          const limit = Math.min(Math.max(Math.floor(Number(url.searchParams.get('limit'))) || SEARCH_RESULT_LIMIT, 1), SEARCH_PAGE_MAX);
          const offset = Math.min(Math.max(Math.floor(Number(url.searchParams.get('offset'))) || 0, 0), 200000);
          const suggestOnly = url.searchParams.get('fields') === 'suggest';
          const noAlias = url.searchParams.get('noAlias') === '1';
          const requestedSort = url.searchParams.get('sort') || '';
          const sort = !suggestOnly && SEARCH_SORTS.has(requestedSort) ? requestedSort : '';
          // 回傳內容改變就換邊緣快取鍵（v4：系列列完整、全部結果排序、相近建議），避免部署後舊結果留在邊緣快取（30 分鐘新鮮＋60 分鐘過期先回）。
          const cacheReq = canonicalEdgeKeyRequest('search-v4', '/api/search', {
            q: rawQ,
            ...(illustrator ? { illustrator } : {}),
            region: regionParam,
            limit,
            offset,
            fields: suggestOnly ? 'suggest' : '',
            alias: noAlias ? 'off' : '',
            ...(url.searchParams.get('game') ? { game: url.searchParams.get('game').trim() } : {}),
            ...(sort ? { sort } : {})
          });
          const edgeHit = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (edgeHit) return edgeHit;

          const budget = reqState?.searchBudget || createSearchBudget();

          if (illustrator) {
            const slimBody = body => (suggestOnly ? suggestBody(body, regionParam) : body);
            const illCacheKey = ['illustrator', regionParam, illustrator, offset, limit, suggestOnly ? 'suggest' : ''].join('|');
            const cachedIll = recallSearch(illCacheKey);
            if (cachedIll) {
              return jsonRes(200, slimBody(cachedIll), { ...SHORT_CACHE, 'Server-Timing': 'cache;desc="hit", total;dur=0' });
            }
            const parsedIll = { q: rawQ || illustrator, name: '', rarities: [], region: regionParam !== 'ALL' ? regionParam : null, illustrator };
            if (!db.supabaseConfigured()) {
              const localCatalog = canonicalizeCatalog({ ...getFallbackCatalogCopy(), source: 'catalog.json' });
              const matched = localCatalog.cards.filter(c => {
                if (String(c.metadata?.art?.illustrator || '').trim() !== illustrator) return false;
                if (regionParam === 'ALL') return true;
                return c.region === regionParam || (c.printings || []).some(p => p.region === regionParam);
              }).map(c => regionParam === 'ALL' ? c : { ...c, printings: (c.printings || []).filter(p => p.region === regionParam) });
              const page = matched.slice(offset, offset + limit).map(c => ({ ...c, matchRank: 0 }));
              const hasMore = offset + page.length < matched.length;
              return jsonRes(200, slimBody({
                data: page,
                meta: { source: localCatalog.source, architecture: 'canonical-card-with-printings', match: 'illustrator', resultLimit: limit, mayHaveMore: hasMore, queryTerms: [], total: matched.length, offset, limit, hasMore, parsed: parsedIll, suggestion: null }
              }));
            }
            try {
              const resDb = await searchIllustratorDatabase(illustrator, regionParam, limit, offset, budget);
              const data = resDb.cards.map(c => ({ ...c, matchRank: 0 }));
              if (!suggestOnly && data.length && !budget.exhausted()) {
                const pokemonCards = data.filter(card => card?.game === 'pokemon');
                if (pokemonCards.length && budget.consume(3)) await attachReferencePrices(pokemonCards, { region: regionParam });
              }
              const total = regionParam !== 'ALL' && offset === 0 && resDb.rawCount < limit ? data.length : Math.max(resDb.total, offset + data.length);
              const hasMore = resDb.rawCount > 0 && offset + resDb.rawCount < resDb.total;
              const body = {
                data,
                meta: { source: 'supabase-search', architecture: 'canonical-card-with-printings', match: 'illustrator', resultLimit: limit, mayHaveMore: hasMore, queryTerms: [], total, offset, limit, hasMore, parsed: parsedIll, suggestion: null, ...(resDb.secondFailed ? { partial: true } : {}) }
              };
              if (!resDb.secondFailed) rememberSearch(illCacheKey, body);
              const res = jsonRes(200, slimBody(body), resDb.secondFailed ? {} : SHORT_CACHE);
              if (!resDb.secondFailed) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_BROWSE);
              return res;
            } catch (error) {
              console.error('illustrator search failed', error?.message || error);
              return jsonRes(200, slimBody({
                data: [],
                meta: { source: 'supabase-search', architecture: 'canonical-card-with-printings', match: 'illustrator', resultLimit: limit, mayHaveMore: false, queryTerms: [], total: 0, offset, limit, hasMore: false, parsed: parsedIll, suggestion: null, databaseSearch: 'unavailable', partial: true }
              }));
            }
          }

          if (!/[\p{L}\p{N}]/u.test(normalizeSearch(rawQ))) {
            return jsonRes(200, {
              data: [],
              meta: {
                source: 'symbols-only',
                architecture: 'canonical-card-with-printings',
                match: 'symbols-only',
                resultLimit: limit,
                mayHaveMore: false,
                queryTerms: [],
                total: 0,
                offset,
                limit,
                hasMore: false,
                parsed: { q: rawQ, name: rawQ, rarities: [], region: null },
                suggestion: null,
                hint: { kind: 'symbols-only', message: '請輸入卡名、卡號或系列名稱。' }
              }
            }, SHORT_CACHE);
          }

          const searchStarted = performance.now();
          const catalog = await loadCatalogShared(ctx, { budget });
          const catalogDoneAt = performance.now();
          const seriesIndex = getSeriesSearchIndex(catalog);
          const gameParam = (url.searchParams.get('game') || '').trim() || null;
          const parsedQuery = parseSearchQuery(rawQ, { seriesIndex, region: regionParam, game: gameParam });
          const region = regionParam !== 'ALL' ? regionParam : (parsedQuery.region || 'ALL');
          const rarities = parsedQuery.rarities;
          const rarityValues = rarityMatchValues(rarities);
          const rawSeries = parsedQuery.series || null;
          const hasSeriesFeature = Boolean(rawSeries && Array.isArray(rawSeries.allIds) && rawSeries.allIds.length > 0);
          // 整句只打作品名時改搜作品範圍詞（見 franchiseQueryFor）；noAlias=1 時照原字搜。
          const franchiseQ = !noAlias && !rawSeries && !rarities.length && !parsedQuery.region ? franchiseQueryFor(parsedQuery.name) : null;
          const searchName = franchiseQ || (rawSeries && !hasSeriesFeature ? (rarities.length || parsedQuery.region ? `${rawSeries.label} ${parsedQuery.name}` : rawQ) : parsedQuery.name);
          let activeSeries = hasSeriesFeature ? { kind: rawSeries.kind, label: rawSeries.label, terms: rawSeries.terms } : null;
          const seriesIds = hasSeriesFeature ? (rawSeries.ids || []).slice(0, SEARCH_SERIES_IDS_MAX) : [];
          const allSeriesIds = hasSeriesFeature ? (rawSeries.allIds || []).slice(0, SEARCH_SERIES_IDS_MAX) : [];
          const buildParsed = (seriesMeta = activeSeries) => ({
            q: rawQ,
            name: searchName,
            rarities,
            region: regionParam !== 'ALL' ? null : parsedQuery.region,
            ...(parsedQuery.rarityOnly ? { rarityOnly: true } : {}),
            ...(seriesMeta ? { series: seriesMeta } : {})
          });
          let parsed = buildParsed();
          // 整份目錄都讀不到時，備援檔的系列不是全部：給空名單，搜到系列就會標成沒查完整。
          const paging = { sort, catalogSeries: suggestOnly ? null : catalog.source === 'catalog.json' ? [] : catalog.series };
          const slimBody = body => (suggestOnly ? suggestBody(body, region) : body);
          const seriesCacheKey = hasSeriesFeature ? `${rawSeries.label}:${seriesIds.join(',')}` : '';
          const searchCacheKey = [regionParam, gameParam || '', noAlias ? 'noAlias' : '', rawQ, searchName, rarities.join(','), parsed.region || '', seriesCacheKey, offset, limit, suggestOnly ? 'suggest' : '', sort].join('|');
          const cachedSearch = recallSearch(searchCacheKey);
          if (cachedSearch) {
            return jsonRes(200, slimBody(cachedSearch), { ...SHORT_CACHE, 'Server-Timing': 'cache;desc="hit", total;dur=0' });
          }

          // 只有稀有度（BWR、SAR 日版）沒有卡名：回該稀有度的卡（search_cards_by_rarity），不是符號查詢。
          const rarityOnly = Boolean(parsedQuery.rarityOnly);
          if (!rarityOnly && !/[\p{L}\p{N}]/u.test(normalizeSearch(searchName))) {
            return jsonRes(200, {
              data: [],
              meta: {
                source: 'symbols-only',
                architecture: 'canonical-card-with-printings',
                match: 'symbols-only',
                resultLimit: limit,
                mayHaveMore: false,
                queryTerms: [],
                total: 0,
                offset,
                limit,
                hasMore: false,
                parsed,
                suggestion: null,
                hint: { kind: 'symbols-only', message: '請輸入卡名、卡號或系列名稱。' }
              }
            }, SHORT_CACHE);
          }

          const q = normalizeSearch(searchName);
          // 邊打字提示和純系列代碼不查版本表。
          const skipPrintingNumber = suggestOnly || (!/[\s\-‐-―/]/.test(searchName) && Boolean(seriesIndex?.byCode?.has(foldSearch(searchName))));
          const emptyScopedDb = { cards: [], candidateCount: 0, candidateLimit: SEARCH_CANDIDATE_LIMIT, resultLimit: limit, mayHaveMore: false, searched: true, matchedSeries: 0, timings: {}, total: 0, paged: true };
          const databasePending = db.supabaseConfigured()
            ? (hasSeriesFeature && !seriesIds.length
                ? Promise.resolve({ value: emptyScopedDb, doneAt: performance.now() })
                : searchCatalogDatabase(searchName, region, limit, { offset, rarities, seriesIds, rarityOnly, skipPrintingNumber, ...paging, budget }).then(value => ({ value, doneAt: performance.now() }), error => ({ error })))
            : null;

          const localNeedles = searchQueryTerms(searchName).map(normalizeSearch).filter(Boolean);
          const localSeriesSet = hasSeriesFeature ? new Set(seriesIds) : null;
          const cardEntries = getLocalCardSearchEntries(catalog);
          const foundEntries = cardEntries.filter(entry => {
            if (region !== 'ALL' && !entry.regionSet.has(region)) return false;
            if (localSeriesSet) {
              const inSeries = localSeriesSet.has(entry.card.seriesId)
                || entry.normPrintings.some(p => localSeriesSet.has(p.seriesId) && (region === 'ALL' || p.region === region));
              if (!inSeries) return false;
              if (!localNeedles.length) return true;
              if (entry.normNames.some(nv => localNeedles.some(n => nv.includes(n)))) return true;
              if (entry.normOfficialNum && localNeedles.some(n => entry.normOfficialNum.includes(n))) return true;
              return entry.normPrintings.some(p => localSeriesSet.has(p.seriesId) && (region === 'ALL' || p.region === region) && p.normCardNumber && localNeedles.some(n => p.normCardNumber.includes(n)));
            }
            return !q || entry.allValues.some(nv => nv.includes(q));
          });
          const found = foundEntries.map(entry => entry.card);
          const exact = q
            ? foundEntries.filter(entry => entry.normNames.some(nv => nv === q || (localSeriesSet && localNeedles.includes(nv)))).map(entry => entry.card)
            : [];
          const narrowing = rarityValues.length > 0 || (regionParam === 'ALL' && Boolean(parsedQuery.region)) || Boolean(localSeriesSet);
          const narrowLocal = list => narrowing ? list.map(c => ({ ...c, printings: (c.printings || []).filter(p => (region === 'ALL' || p.region === region) && printingMatchesRarity(p, rarityValues) && (!localSeriesSet || localSeriesSet.has(p.seriesId))) })).filter(c => c.printings.length) : list;
          const withRank = list => list.map(c => (c.matchRank === undefined ? { ...c, matchRank: cardMatchRank(c, localNeedles) } : c));
          const pageLocal = list => { const items = narrowLocal(list); return { data: withRank(items.slice(offset, offset + limit)), total: items.length }; };
          const gameHint = gameHintFor(searchName);
          let effectiveQueryTerms = searchQueryTerms(searchName);
          const withPaging = (meta, data, total, suggestion = null) => {
            const hasMore = offset + data.length < total;
            const seriesTerms = activeSeries?.terms?.length ? activeSeries.terms : null;
            return {
              data,
              meta: {
                ...meta,
                resultLimit: limit,
                mayHaveMore: hasMore,
                queryTerms: effectiveQueryTerms,
                total,
                offset,
                limit,
                hasMore,
                parsed,
                suggestion,
                ...(seriesTerms ? { seriesTerms } : {}),
                ...(gameHint ? { gameHint: gameHint.gameId, franchiseHint: gameHint.franchiseId } : {})
              }
            };
          };
          const settle = dbRes => {
            if (dbRes.cards.length > 0 && dbRes.paged) return { data: dbRes.cards, total: dbRes.total };
            if (dbRes.paged && dbRes.total > 0) return { data: [], total: dbRes.total };
            if (dbRes.cards.length > 0) {
              const merged = offset ? dbRes.cards : narrowLocal(canonicalizeCatalog({ ...catalog, cards: [...exact, ...dbRes.cards] }).cards);
              return { data: withRank(merged.slice(0, limit)), total: Math.max(dbRes.total || 0, offset + merged.length) };
            }
            const page = pageLocal(exact.length ? exact : found);
            return { data: page.data, total: page.total };
          };

          if (!db.supabaseConfigured()) {
            const page = pageLocal(exact.length ? exact : found);
            return jsonRes(200, slimBody(withPaging({ source: catalog.source, architecture: 'canonical-card-with-printings', match: exact.length ? 'exact-name' : 'substring' }, page.data, page.total)));
          }

          try {
            const settled = await databasePending;
            if (settled.error) throw settled.error;
            let database = settled.value;
            let hasDatabaseMatches = database.cards.length > 0;
            let { data, total } = settle(database);
            // 少了資料（incomplete）要告訴使用者；它和排不了（sortFailed）、目錄不完整、額度用完都不進快取。
            let incomplete = Boolean(database.incomplete);
            const failed = error => { if (!/PGRST202|SUPABASE_404/.test(error?.message || '')) incomplete = true; };
            let matchedAs = null;
            let aliasExpanded = franchiseQ && total > 0 ? { from: rawQ, to: franchiseQ } : null;
            let retryMs = 0;

            if (total === 0 && !rarityOnly && (!hasSeriesFeature || seriesIds.length > 0) && !budget.exhausted()) {
              const retryStarted = performance.now();
              const spans = await foldedNameSpans(searchName, budget, failed);
              if (spans.length && !budget.exhausted()) {
                try {
                  const again = await searchCatalogDatabase(spans, region, limit, { offset, rarities, seriesIds, skipPrintingNumber: suggestOnly, ...paging, budget });
                  database = { ...database, scope: widerScope(database.scope, again.scope) };
                  incomplete ||= again.incomplete;
                  if (again.total) { database = again; hasDatabaseMatches = true; ({ data, total } = settle(again)); matchedAs = spans; }
                } catch (error) {
                  failed(error);
                  console.error('search fold retry failed', error?.message || error);
                }
              }
              retryMs = performance.now() - retryStarted;
            }

            // 社群俗稱／跨語別名多候選後備：原查詢 0 筆才展開，將最多 4 組候選一次併入 p_patterns（保留系列／稀有度／版本條件，共用同一個 subrequest budget）。每一頁都重新展開，候選才會相同。
            if (total === 0 && !noAlias && !rarityOnly && (!hasSeriesFeature || seriesIds.length > 0) && !budget.exhausted()) {
              const retryStarted = performance.now();
              try {
                const aliasIndex = await loadSearchAliases(gameParam);
                const nameVariants = expandSearchAliasVariants(searchName, aliasIndex);
                const aliasChanged = nameVariants.length > 1 || (nameVariants.length === 1 && nameVariants[0] !== searchName);
                if (aliasChanged && !budget.exhausted()) {
                  const aliasDb = await searchCatalogDatabase(nameVariants, region, limit, { offset, rarities, seriesIds, rarityOnly, ...paging, budget });
                  database = { ...database, scope: widerScope(database.scope, aliasDb.scope) };
                  incomplete ||= aliasDb.incomplete;
                  if (aliasDb.total) {
                    database = aliasDb;
                    hasDatabaseMatches = true;
                    effectiveQueryTerms = searchQueryTerms(nameVariants);
                    ({ data, total } = settle(aliasDb));
                    const expandedQueries = nameVariants.map(v => (searchName && rawQ.includes(searchName) ? rawQ.replace(searchName, v) : v));
                    aliasExpanded = expandedQueries.length > 1
                      ? { from: rawQ, to: expandedQueries[0], variants: expandedQueries }
                      : { from: rawQ, to: expandedQueries[0] };
                  }
                }
              } catch (error) {
                failed(error);
                console.error('search alias fallback failed', error?.message || error);
              }
              retryMs += performance.now() - retryStarted;
            }

            if (total === 0 && hasSeriesFeature && rawQ && rawQ !== searchName && !budget.exhausted()) {
              const retryStarted = performance.now();
              try {
                const rawAgain = await searchCatalogDatabase(rawQ, region, limit, { offset, rarities, skipPrintingNumber: suggestOnly, ...paging, budget });
                incomplete ||= rawAgain.incomplete;
                if (rawAgain.total) { database = rawAgain; hasDatabaseMatches = true; activeSeries = null; parsed = buildParsed(null); ({ data, total } = settle(rawAgain)); }
              } catch (error) {
                failed(error);
                console.error('search raw fallback failed', error?.message || error);
              }
              retryMs += performance.now() - retryStarted;
            }

            const timing = Object.entries({ catalog: catalogDoneAt - searchStarted, db: settled.doneAt - searchStarted, ...database.timings, ...(retryMs ? { retry: retryMs } : {}), total: performance.now() - searchStarted })
              .map(([name, ms]) => `${name};dur=${Math.round(ms)}`).join(', ');
            // 目錄少了系列：零筆不能當成真的沒有，拆得出系列的查詢也可能拆錯。
            incomplete ||= budget.short || Boolean(catalog.fallbackReason && (!database.total || maySplitSeries(parsedQuery)));
            let suggestion = null;
            let otherRegion = null;
            if (total === 0 && regionParam !== 'ALL' && !budget.exhausted()) {
              try {
                const all = await searchCatalogDatabase(searchName, 'ALL', 1, { rarities, seriesIds: hasSeriesFeature ? allSeriesIds : [], rarityOnly, skipPrintingNumber: true, budget });
                const hit = all.cards[0];
                const other = hit && (hit.region !== region ? hit.region : hit.printings?.find(p => p.region && p.region !== region)?.region);
                if (other) otherRegion = { region: other };
              } catch (error) {
                console.error('search region hint failed', error?.message || error);
              }
            }
            if (total === 0 && (hasSeriesFeature || rarities.length || parsed.region)) {
              if (!budget.exhausted()) {
                try {
                  const nameOnly = await searchCatalogDatabase(searchName, regionParam, 1, { skipPrintingNumber: true, budget });
                  if (nameOnly.cards.length) suggestion = { q: searchName, reason: hasSeriesFeature ? 'name-only-series' : 'name-only' };
                } catch (error) {
                  console.error('search suggestion failed', error?.message || error);
                }
              }
            }
            // 打錯字：先比已在記憶體裡的系列目錄與卡名表，有相近的就不再查資料庫。只有極少結果時也比，但只收幾乎確定的。
            let suggestions = [];
            if (!noAlias && offset === 0 && !rarityOnly && !otherRegion && !suggestion && !gameHint && (total === 0 || (!suggestOnly && total <= 3 && !data.some(card => card.matchRank === 0)))) {
              suggestions = didYouMean(searchName, { rawQ, seriesIndex, aliasIndex: await loadSearchAliases(), strict: total > 0, conditions: Boolean(rarities.length || hasSeriesFeature || parsedQuery.region) });
              if (total === 0) suggestion = suggestions[0] || null;
            }
            if (total === 0 && !suggestion && !(hasSeriesFeature || rarities.length || parsed.region) && !budget.exhausted()) {
              const trimmed = searchName.replace(/\s+[A-Za-z]$/, '');
              if (trimmed && trimmed !== searchName) {
                try {
                  const base = await searchCatalogDatabase(trimmed, regionParam, 1, { skipPrintingNumber: true, budget });
                  if (base.cards.length) suggestion = { q: trimmed, reason: 'trim-letter' };
                } catch (error) {
                  console.error('search suggestion failed', error?.message || error);
                }
              }
            }
            if (total === 0 && !suggestion && !gameHint && !otherRegion && !budget.exhausted()) suggestion = await suggestCardName(searchName, region, budget);

            if (!suggestOnly) {
              const pokemonCards = data.filter(card => card?.game === 'pokemon');
              if (pokemonCards.length && budget.consume(3)) await attachReferencePrices(pokemonCards, { region: regionParam });
            }

            const seriesLinks = suggestOnly || rarityOnly || hasSeriesFeature || !hasDatabaseMatches ? [] : seriesLinksFor(catalog.series, effectiveQueryTerms, { region, matched: Boolean(database.matchedSeries) });
            const searchBody = withPaging({
              ...(matchedAs ? { matchedAs } : {}),
              ...(aliasExpanded ? { aliasExpanded } : {}),
              ...(otherRegion ? { otherRegion } : {}),
              ...(suggestions.length ? { suggestions } : {}),
              ...(sort && total > 0 && database.sorted ? { sort } : {}),
              ...(seriesLinks.length ? { seriesLinks } : {}),
              ...limitedScope(database.scope),
              ...(incomplete ? { partial: true } : {}),
              source: hasDatabaseMatches ? 'supabase-search' : catalog.source,
              architecture: 'canonical-card-with-printings',
              match: hasDatabaseMatches
                ? (database.matchedSeries ? 'database-series' : activeSeries ? 'database-series+name' : exact.length ? 'exact-name+database-substring' : 'database-substring')
                : (exact.length ? 'exact-name' : 'substring'),
              databaseSearch: database.searched ? 'available' : 'skipped',
              searchScope: hasDatabaseMatches ? 'bounded-database-query' : 'loaded-catalog-only',
              candidateCount: database.candidateCount,
              candidateLimit: database.candidateLimit
            }, data, total, suggestion);
            const partialSearch = Boolean(incomplete || settled.value.sortFailed || database.sortFailed || budget.short || catalog.fallbackReason);
            if (!partialSearch) rememberSearch(searchCacheKey, searchBody);
            const res = jsonRes(200, slimBody(searchBody), { ...(partialSearch ? {} : SHORT_CACHE), 'Server-Timing': timing });
            if (!partialSearch) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_BROWSE);
            return res;
          } catch (error) {
            console.error('catalog search failed', error?.message || error);
            const page = pageLocal(exact.length ? exact : found);
            return jsonRes(200, slimBody(withPaging({
              source: catalog.source,
              architecture: 'canonical-card-with-printings',
              match: exact.length ? 'exact-name' : 'substring',
              databaseSearch: 'unavailable',
              searchScope: 'loaded-catalog-only',
              partial: true
            }, page.data, page.total)));
          }
        }

        case 'card-price-history': {
          let tail;
          try {
            tail = decodeURIComponent(url.pathname.slice(11));
          } catch {
            return jsonRes(400, { error: '網址格式錯誤' });
          }
          const id = tail.slice(0, -14);
          if (!validCardId(id)) return jsonRes(400, { error: '卡片 ID 格式不正確' });
          // 換用 v2 邊緣快取鍵，避免部署後約 12 小時內新畫面仍讀到舊版未排除共用商品／未對齊優先序的走勢快取。
          const cacheReq = canonicalEdgeKeyRequest('price-history-v2', `/api/cards/${encodeURIComponent(id)}/price-history`);
          const cached = await matchEdgeCache(cacheReq, 'no-store', reqState);
          if (cached) return cached;
          const result = await priceHistoryResponse(id);
          const res = jsonRes(result.status, result.body);
          if (
            result.status === 200 &&
            db.supabaseConfigured() &&
            !result.body?.meta?.archiveUnavailable &&
            !result.body?.meta?.sharedLookupFailed &&
            !result.body?.meta?.unavailable
          ) {
            writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_PRICE_HISTORY);
          }
          return res;
        }

        case 'snkrdunk-prices': {
          const cardId = (url.searchParams.get('card') || '').trim(), rank = url.searchParams.get('rank') === '1', main = url.searchParams.get('main') === '1';
          if (!rank && !main && (!cardId || cardId.length > 128)) return jsonRes(400, { error: '參數無效' });
          const saved = parseKvJson(await readKvRaw(currentEnv, main ? SNKRDUNK_MAIN_KEY : rank ? SNKRDUNK_RANK_KEY : snkrdunkKvKey(cardId)));
          const data = main ? snkrdunkMain(saved, now()) : rank ? snkrdunkRank(saved, now()) : snkrdunkPrice(saved, cardId, now());
          return jsonRes(200, { data }, { 'Cache-Control': 'public, max-age=300' });
        }

        case 'graded-prices': {
          const input = {
            tcgPlayerId: url.searchParams.get('tcgPlayerId'),
            set: url.searchParams.get('set'),
            number: url.searchParams.get('number')
          };
          const query = gradedQuery(input);
          if (!query) return jsonRes(200, { data: { status: 'unsupported' } });
          if (monetized() || !String(currentEnv?.POKEMONPRICETRACKER_API_KEY || '').trim()) {
            return jsonRes(200, { data: { status: 'not-configured' } });
          }
          const cacheReq = canonicalEdgeKeyRequest('graded-prices', '/api/graded-prices', { q: query.key });
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          try {
            const data = await lookupGradedPrices(input, ctx);
            const res = jsonRes(200, { data });
            if (data.status === 'ok' || data.status === 'no-sales' || data.status === 'no-match') {
              writeEdgeCache(ctx, cacheReq, res, `public, max-age=${Math.floor(GRADED_TTL_MS / 1000)}`);
            }
            return res;
          } catch (error) {
            console.error('graded prices failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'ebay-listings': {
          // 查詢額度只留給站內點按鈕的人：爬蟲（UA 含 bot／curl／python 等）、從別的網站發出的請求都不查（瀏覽器會帶 Sec-Fetch-Site）
          const ebayUa = request.headers.get('user-agent') || '';
          const fetchSite = request.headers.get('sec-fetch-site');
          if (isBot(ebayUa) || (fetchSite && fetchSite !== 'same-origin')) return jsonRes(403, { error: '只接受站內查詢' });
          const input = {
            name: url.searchParams.get('name') || '',
            set: url.searchParams.get('set') || '',
            number: url.searchParams.get('number') || '',
            altArt: url.searchParams.get('alt') === '1',
            tiers: url.searchParams.get('tiers') === '1',
            jp: url.searchParams.get('jp') === '1'
          };
          const query = ebayQuery(input);
          if (!query) return jsonRes(400, { error: '參數無效' });
          const clientId = String(currentEnv?.EBAY_CLIENT_ID || '').trim();
          const clientSecret = String(currentEnv?.EBAY_CLIENT_SECRET || '').trim();
          if (!clientId || !clientSecret) {
            return jsonRes(200, { data: { status: 'not-configured', enabled: false, limited: false, items: [] } });
          }
          const cacheReq = canonicalEdgeKeyRequest('ebay-listings', '/api/ebay-listings', { q: `${query.key}${input.tiers ? '|tiers' : ''}${epnCampaign() ? '|epn' : ''}` });
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          try {
            const data = await lookupEbayListings(input, ctx);
            const res = jsonRes(200, { data });
            // 品相四格有任一格讀失敗（null）就不進邊緣快取。
            if ((data.status === 'ok' || data.status === 'no-match') && !Object.values(data.tiers || {}).includes(null)) {
              // 3 小時：eBay 條款要求顯示的掛單不比 eBay 舊超過 6 小時（ADR 0063）
              writeEdgeCache(ctx, cacheReq, res, 'public, max-age=10800');
            }
            return res;
          } catch (error) {
            console.error('ebay listings failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'shop-listings': {
          const input = {
            game: url.searchParams.get('game') || '',
            name: url.searchParams.get('name') || '',
            number: url.searchParams.get('number') || ''
          };
          const query = shopQuery(input);
          if (!query) return jsonRes(400, { error: '參數無效' });
          const yahooAppId = String(currentEnv?.YAHOO_SHOPPING_APPID || '').trim();
          const yahooAffiliateId = String(currentEnv?.YAHOO_VC_AFFILIATE_ID || '').trim();
          const rakutenAppId = String(currentEnv?.RAKUTEN_APPLICATION_ID || '').trim();
          const rakutenAffiliateId = String(currentEnv?.RAKUTEN_AFFILIATE_ID || '').trim();
          if (!yahooAppId && !rakutenAppId) {
            return jsonRes(200, {
              data: {
                status: 'not-configured',
                shops: { yahoo: [], rakuten: [] },
                lowest: null,
                affiliate: false,
                fetchedAt: new Date(now()).toISOString()
              }
            });
          }
          const cacheReq = canonicalEdgeKeyRequest('shop-listings', '/api/shop-listings', {
            q: query.key,
            aff: (yahooAffiliateId || rakutenAffiliateId) ? '1' : '0'
          });
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          try {
            const data = await lookupShopListings(input, ctx);
            if (data.status === 'unsupported') return jsonRes(400, { error: '參數無效' });
            const res = jsonRes(200, { data });
            if ((data.status === 'ok' || data.status === 'empty') && !data.errors) {
              writeEdgeCache(ctx, cacheReq, res, 'public, max-age=21600');
            }
            return res;
          } catch (error) {
            console.error('shop listings failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'catalog-image-status': {
          if (!db.supabaseConfigured()) return jsonRes(502, { error: '資料暫時無法讀取' });
          if (!db.secondDbConfigured()) return jsonRes(503, { error: '此遊戲資料暫時無法連線' });
          const cacheReq = canonicalEdgeKeyRequest('image-status', '/api/catalog/image-status');
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          try {
            const data = await cachedBrowseRows(
              'catalog-image-status',
              async () => {
                // 筆數用 count=exact 加 limit=1（content-range），不分頁拉整張表。
                const count = async path => {
                  const { total } = await db.fetchPage(`${path}&limit=1`, { db: 'ip2', timeoutMs: db.secondDbTimeoutMs });
                  if (!Number.isInteger(total)) throw new Error('COUNT_UNAVAILABLE');
                  return total;
                };
                const [total, cachedCount] = await Promise.all([count('/tcg_cards?select=id&source=eq.ygoprodeck'), count(`/card_images?select=card_id&source=eq.${YUGIOH_CACHE_SOURCE}`)]);
                return { total, cached: cachedCount, missing: Math.max(0, total - cachedCount) };
              },
              10 * 60 * 1000
            );
            const res = jsonRes(200, { data });
            writeEdgeCache(ctx, cacheReq, res, 'public, max-age=3600');
            return res;
          } catch (error) {
            console.error('image status failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'card-related': {
          let tail;
          try {
            tail = decodeURIComponent(url.pathname.slice(11));
          } catch {
            return jsonRes(400, { error: '網址格式錯誤' });
          }
          const id = tail.slice(0, -8);
          if (!validCardId(id)) return jsonRes(400, { error: '卡片 ID 格式不正確' });
          const cacheReq = canonicalEdgeKeyRequest('related', `/api/cards/${encodeURIComponent(id)}/related`);
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          const [{ card }, catalog] = await Promise.all([getCard(id), loadCatalogShared(ctx)]);
          if (!card) return jsonRes(404, { error: '找不到這張卡' });
          const targetDb = dbForId(card.id);
          const fetchJson = pathAndQuery => db.fetchJson(pathAndQuery, { db: targetDb });
          const resolvedCard = await resolveCardForRelated(card, id, fetchJson);
          const related = await relatedForCard({
            card: resolvedCard,
            seriesList: catalog.series || [],
            fetchJson,
            log: (...args) => console.error(...args)
          });
          const res = jsonRes(200, related, related.meta.partial ? {} : SHORT_CACHE);
          if (!related.meta.partial) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_DETAIL);
          return res;
        }

        case 'card-market': {
          let tail;
          try {
            tail = decodeURIComponent(url.pathname.slice(11));
          } catch {
            return jsonRes(400, { error: '網址格式錯誤' });
          }
          const id = tail.slice(0, -7);
          if (!validCardId(id)) return jsonRes(400, { error: '卡片 ID 格式不正確' });
          const cacheReq = canonicalEdgeKeyRequest('market', `/api/cards/${encodeURIComponent(id)}/market`);
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          const { card } = await getCard(id);
          if (!card) return jsonRes(404, { error: '找不到這張卡' });
          const market = await unifiedMarketCached(card);
          const allOk = market.sources.every(source => source.status === 'ok') && !market.meta?.sharedLookupFailed;
          const fxCacheable = marketFxCacheable.get(market) !== false;
          const res = jsonRes(200, { data: market });
          if (allOk && fxCacheable) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_MARKET);
          return res;
        }

        case 'card-detail': {
          let tail;
          try {
            tail = decodeURIComponent(url.pathname.slice(11));
          } catch {
            return jsonRes(400, { error: '網址格式錯誤' });
          }
          if (!validCardId(tail)) return jsonRes(400, { error: '卡片 ID 格式不正確' });
          const jpWall = jpWallAsked(url) && jpWallCard(tail);
          const cacheReq = canonicalEdgeKeyRequest('card-detail', `/api/cards/${encodeURIComponent(tail)}`, jpWall ? { jpwall: 1 } : null);
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) { recordCardOpen(request, url, tail, ctx); return cached; } // 快取裡有就代表這張卡存在
          const [{ catalog, card }, jpReleases] = await Promise.all([
            getCard(tail),
            jpWall ? jpRows(jpCardReleasesPath(tail)).catch(error => { console.error('yugioh jp releases failed', error?.message || error); return null; }) : null
          ]);
          if (!card) return jsonRes(404, { error: '找不到這張卡' });
          recordCardOpen(request, url, card.id, ctx);
          const series = catalog.series.find(s => s.id === card.seriesId) || null;
          const game = catalog.games.find(g => g.id === card.game) || null;
          // 各版本的系列一起附上：深連結開詳細頁時前端系列清單可能還沒載入（ADR 0062 美版連結後必然遇到）。
          const seriesIds = new Set([card.seriesId, ...(card.printings || []).map(p => p.seriesId)].filter(Boolean));
          const data = { ...card, series, game, printingSeries: catalog.series.filter(s => seriesIds.has(s.id)) };
          // 日版收錄另外放一欄：printings 維持原樣，收藏照舊拿它配對版本與價格。讀壞要明說，前端才不會把舊印刷當成這次收錄；開關關閉時沒有這些欄位
          if (jpWall) Object.assign(data, { jpWall: jpReleases ? 'ready' : 'unavailable', jpPrintings: withJpReleases(card, jpReleases), jpSeries: jpReleaseSeries(jpReleases || []) });
          // 無英文名的日版寶可夢卡僅動態附加 eBay 查詢名，不覆蓋 nameEn 也不寫回資料庫
          if (card.game === 'pokemon' && !card.nameEn && card.nameJa) {
            const ebayQueryName = resolvePokemonJaToEn(card.nameJa, pokemonJaEnDict);
            if (ebayQueryName) data.ebayQueryName = ebayQueryName;
          }
          const priced = card.game === 'pokemon' ? await attachReferencePrices(detailPriceIds(data, tail).map(id => ({ id }))) : null;
          if (priced?.referenceFailed) data.referencePriceFailed = true;
          if (priced) applyVersionReferencePrices(data, tail, priced);
          const cacheable = !catalog.fallbackReason && !priced?.referenceFailed && !(jpWall && !jpReleases);
          const res = jsonRes(
            200,
            { data, meta: { source: catalog.source, imagePolicy: '優先使用已保存或來源允許的圖片；不長期 hotlink YGOPRODeck 圖片。' } },
            cacheable ? SHORT_CACHE : {}
          );
          if (cacheable) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_DETAIL);
          return res;
        }

        case 'exchange-rates': {
          const cacheReq = canonicalEdgeKeyRequest('fx', '/api/exchange-rates');
          const cached = await matchEdgeCache(cacheReq, 'no-store');
          if (cached) return cached;
          const { data, cacheable } = await getTwdRates();
          const res = jsonRes(200, { data });
          if (cacheable) writeEdgeCache(ctx, cacheReq, res, 'public, max-age=3600');
          return res;
        }

        case 'hot-cards': {
          if (!db.supabaseConfigured()) return jsonRes(200, { data: [], meta: { unavailable: 'not-configured' } });
          const cacheReq = canonicalEdgeKeyRequest('hot', '/api/hot-cards');
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          try {
            const snapshot = await loadHotCards(ctx);
            const partial = snapshot.cache?.status === 'partial';
            const res = jsonRes(200, snapshot.data, partial ? {} : SHORT_CACHE);
            if (!snapshot.cache?.stale && !partial) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SNAPSHOT);
            return res;
          } catch (error) {
            console.error('hot cards failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'market-events': {
          if (!db.supabaseConfigured()) return jsonRes(200, { data: [], meta: { unavailable: 'not-configured' } });
          const game = url.searchParams.get('game') || null;
          const validGame = !game || db.catalogGameIds().has(game);
          const cacheReq = canonicalEdgeKeyRequest('events', '/api/market-events', { game });
          if (validGame) {
            const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
            if (cached) return cached;
          }
          const { payload, degraded } = await marketEventsResult(game);
          const res = jsonRes(200, payload, SHORT_CACHE);
          if (!degraded && validGame) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SNAPSHOT);
          return res;
        }

        case 'price-movers': {
          if (!db.supabaseConfigured()) return jsonRes(200, { data: { up: [], down: [] }, meta: { unavailable: 'not-configured' } });
          const cacheReq = canonicalEdgeKeyRequest('movers', '/api/price-movers');
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          try {
            const snapshot = await loadPriceMovers(ctx);
            const res = jsonRes(200, snapshot.data, SHORT_CACHE);
            if (!snapshot.cache?.stale) writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SNAPSHOT);
            return res;
          } catch (error) {
            console.error('price movers failed', error?.message || error);
            return jsonRes(502, { error: '資料暫時無法讀取' });
          }
        }

        case 'prices-reference': {
          if (!isJsonContentType(request.headers.get('content-type'))) {
            return jsonRes(415, { error: 'Content-Type 須為 application/json' });
          }
          let body;
          try {
            body = await readJsonBodyBounded(request, REFERENCE_BODY_MAX_BYTES);
          } catch (error) {
            return jsonRes(error.message === 'BODY_TOO_LARGE' ? 413 : 400, {
              error: error.message === 'BODY_TOO_LARGE' ? '請求內容過大' : 'JSON 格式錯誤'
            });
          }
          const v = validateReferenceRequest(body);
          if (v.error) return jsonRes(400, { error: v.error });
          if (!db.supabaseConfigured()) return jsonRes(503, { error: '尚未設定資料庫' });
          try {
            const [rows, fxResult, sharedIds] = await Promise.all([
              db.fetchJson(`/price_snapshots?${new URLSearchParams(referenceQueryParams(v.ids))}`, { db: 'main' }),
              getTwdRates(),
              db.fetchJson('/rpc/price_products_shared', { db: 'main', method: 'POST', body: JSON.stringify({ p_ids: v.ids }) })
            ]);
            return jsonRes(200, { data: buildReferencePrices(rows, v.ids, { fx: fxResult.data, amountToTwd, now: now(), sharedIds }) });
          } catch {
            return jsonRes(502, { error: '參考價查詢失敗' });
          }
        }

        case 'reports-meta':
          return jsonRes(200, { data: { platforms: ALLOWED_PLATFORMS, currencies: ALLOWED_CURRENCIES, maxPrice: MAX_PRICE } });

        case 'reports': {
          const cardId = (url.searchParams.get('cardId') || '').trim();
          const cardName = (url.searchParams.get('cardName') || '').trim();
          const game = (url.searchParams.get('game') || '').trim();
          const limit = Math.min(100, Math.max(1, Math.floor(Number(url.searchParams.get('limit'))) || 20));
          if (!cardId && !cardName) return jsonRes(400, { error: '請提供 cardId 或 cardName' });
          if (cardId && (cardId.length > 128 || /[\u0000-\u001f\u007f]/.test(cardId))) return jsonRes(400, { error: 'cardId 格式不正確' });
          if (cardName && (cardName.length > 100 || /[\u0000-\u001f\u007f]/.test(cardName))) return jsonRes(400, { error: 'cardName 長度或格式不正確' });
          if (game && !db.catalogGameIds().has(game)) return jsonRes(400, { error: '不支援的卡牌遊戲' });
          if (!db.supabaseConfigured()) {
            return jsonRes(200, { data: { reports: [], stats: [], total: 0 }, meta: { status: 'unavailable', reason: '尚未設定使用者回報資料庫' } });
          }
          const base = new URLSearchParams();
          if (cardId) base.set('card_id', `eq.${cardId}`);
          else base.set('card_name', `ilike.*${cardName.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_')}*`);
          if (game) base.set('game', `eq.${game}`);
          try {
            const statsParams = new URLSearchParams(base);
            statsParams.set('select', 'currency,price');
            statsParams.set('limit', '1000');
            const recentParams = new URLSearchParams(base);
            recentParams.set('select', PUBLIC_REPORT_SELECT);
            recentParams.set('order', 'traded_at.desc');
            recentParams.set('limit', String(limit));
            const [all, recent] = await Promise.all([
              db.fetchJson(`/reports?${statsParams}`, { db: 'main' }),
              db.fetchJson(`/reports?${recentParams}`, { db: 'main' })
            ]);
            const allRows = Array.isArray(all) ? all : [];
            const recentRows = Array.isArray(recent) ? recent : [];
            return jsonRes(200, { data: { reports: recentRows, stats: buildStats(allRows), total: allRows.length } });
          } catch {
            return jsonRes(502, { error: '資料庫查詢失敗' });
          }
        }

        case 'auth-config':
          return jsonRes(200, { data: { url: authSync.configUrl(), googleClientId: authSync.googleClientId() } });

        case 'auth-exchange':
        case 'auth-refresh':
        case 'auth-logout': {
          const action = apiKey.slice(5);
          const ct = request.headers.get('content-type');
          if ((action !== 'logout' || ct) && !isJsonContentType(ct)) {
            return jsonRes(415, { error: 'Content-Type 須為 application/json' });
          }
          const result = await authSync.handleAuth({
            action,
            authorizationHeader: request.headers.get('authorization'),
            readBody: maxBytes => readJsonBodyBounded(request, maxBytes)
          });
          if (result.status === 204) {
            return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
          }
          return jsonRes(result.status, result.body, result.headers || {});
        }

        case 'sync-pull':
        case 'sync-push':
        case 'sync-delete': {
          if (!isJsonContentType(request.headers.get('content-type'))) {
            return jsonRes(415, { error: 'Content-Type 須為 application/json' });
          }
          const action = apiKey.slice(5);
          const result = await authSync.handleSync({
            action,
            authorizationHeader: request.headers.has('authorization') ? request.headers.get('authorization') : undefined,
            contentLengthHeader: request.headers.get('content-length'),
            readBody: maxBytes => readJsonBodyBounded(request, maxBytes)
          });
          return jsonRes(result.status, result.body, result.headers || {});
        }

        case 'price-reports': {
          const result = await priceReports.read({ cardId: url.searchParams.get('card'), authorizationHeader: request.headers.get('authorization') });
          return jsonRes(result.status, result.body);
        }

        case 'price-reports-save':
        case 'price-reports-delete': {
          if (!isJsonContentType(request.headers.get('content-type'))) {
            return jsonRes(415, { error: 'Content-Type 須為 application/json' });
          }
          const result = await priceReports.write({
            action: apiKey.slice(14),
            authorizationHeader: request.headers.get('authorization'),
            readBody: maxBytes => readJsonBodyBounded(request, maxBytes)
          });
          return jsonRes(result.status, result.body);
        }

        case 'pack-prizes': {
          const cacheReq = canonicalEdgeKeyRequest('pack-prizes', '/api/pack-prizes');
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          const kvValue = normalizeKvPackPrizes(await readKvRaw(currentEnv, KV_KEYS.packPrizes));
          if (kvValue) {
            const res = jsonRes(200, kvValue, SHORT_CACHE);
            writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SNAPSHOT);
            return res;
          }
          return jsonRes(200, buildFallbackPackPrizes(now()), SHORT_CACHE);
        }

        case 'series-hits': {
          const cacheReq = canonicalEdgeKeyRequest('series-hits', '/api/series-hits');
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          const kvValue = normalizeKvSeriesHits(await readKvRaw(currentEnv, KV_KEYS.seriesHits));
          if (kvValue) {
            const res = jsonRes(200, kvValue, SHORT_CACHE);
            writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SNAPSHOT);
            return res;
          }
          return jsonRes(200, await buildFallbackSeriesHits(now()), SHORT_CACHE);
        }

        case 'catalog-coverage': {
          const cacheReq = canonicalEdgeKeyRequest('catalog-coverage', '/api/catalog/coverage');
          const cached = await matchEdgeCache(cacheReq, SHORT_CACHE['Cache-Control'], reqState);
          if (cached) return cached;
          const kvValue = normalizeKvCatalogCoverage(await readKvRaw(currentEnv, KV_KEYS.catalogCoverage), {
            nowMs: now(),
            ttlMs: COVERAGE_TTL_MS,
            maxStaleMs: SNAPSHOT_MAX_STALE_MS
          });
          if (kvValue) {
            const res = jsonRes(200, kvValue, SHORT_CACHE);
            writeEdgeCache(ctx, cacheReq, res, EDGE_CACHE_SNAPSHOT);
            return res;
          }
          const fallback = await catalogCoverageFallbackCache.get(
            async () => buildFallbackCatalogCoverage(getFallbackCatalogCopy(), {}, now()),
            { waitUntil: p => ctx?.waitUntil?.(p) }
          );
          return jsonRes(200, { data: { ...fallback.data, cache: fallback.cache } }, SHORT_CACHE);
        }

        default:
          return jsonRes(404, { error: 'Not found' });
      }
    } catch (error) {
      console.error('worker api error', apiKey, error?.message || error);
      return jsonRes(500, { error: '伺服器暫時發生錯誤' });
    }
  }

  // ---- 頁面開啟數與最熱卡（page_stats_add／card_hot_add）----
  // Render 時代在記憶體累積、每 10 分鐘寫一次；Worker 的 isolate 隨時會被回收，改成同一個 isolate 最多每 10 秒寫一次（中間的開啟數合併進下一筆）。
  // 平常流量小，幾乎每次開啟都直接寫；被大量請求時寫入次數有上限。只送頁面種類、社群來源或卡號與次數，不存 IP、UA、查詢字串（與 providers/page-stats.mjs 同規則）。
  const STATS_FLUSH_MS = 10_000;
  // 2026-12-20：開頁有 99% 是爬蟲（每天 7～12k），只有 bot 計數時每 10 分鐘才寫一次，主庫寫入從每天約 9k 次降到幾百次。
  // shortcut: isolate 在 10 分鐘內被回收時，那段 bot 次數會遺失；bot 數本來就是概數。
  const STATS_BOT_FLUSH_MS = 10 * 60_000;
  // 冷 isolate 啟動時把 at 設為 now()，避免每個新 isolate 首筆請求就立刻搶寫當日單列鎖。
  const statsInitAt = now();
  const statsBuffers = { page_stats_add: { counts: {}, at: statsInitAt }, card_hot_add: { counts: {}, at: statsInitAt } };
  function bumpStats(rpc, counts, ctx) {
    if (!db.supabaseConfigured() || typeof ctx?.waitUntil !== 'function') return;
    const buffer = statsBuffers[rpc], day = taipeiDay(now());
    if (buffer.day && buffer.day !== day) buffer.counts = {}; // 換日：前一天沒寫出去的少量次數不跨日寫錯天
    buffer.day = day;
    for (const [key, n] of Object.entries(counts)) if (key in buffer.counts || Object.keys(buffer.counts).length < 200) buffer.counts[key] = (buffer.counts[key] || 0) + n;
    const onlyBots = Object.keys(buffer.counts).every(key => key === 'bot');
    const wait = (onlyBots ? STATS_BOT_FLUSH_MS : STATS_FLUSH_MS) - (now() - buffer.at);
    if (wait <= 0) { ctx.waitUntil(flushStats(rpc)); return; }
    // 真人開頁由這個請求自己等到時間再寫，不靠下一個請求來帶：流量小時 isolate 常在那之前就被回收，這筆就沒了（2026-12-23 正式站實測 3 筆只記到 2 筆）。
    if (onlyBots || buffer.waiting) return;
    buffer.waiting = true;
    ctx.waitUntil(new Promise(resolve => { setTimeout(resolve, wait).unref?.(); }).then(() => { buffer.waiting = false; return flushStats(rpc); }));
  }
  async function flushStats(rpc) {
    const buffer = statsBuffers[rpc], sent = buffer.counts;
    if (!Object.keys(sent).length) return;
    buffer.counts = {}; buffer.at = now();
    try { await db.fetchJson(`/rpc/${rpc}`, { db: 'main', method: 'POST', body: JSON.stringify({ p_day: buffer.day, p_counts: sent }), timeoutMs: 10000 }); }
    catch (error) { console.warn('stats write failed', rpc, error?.message || error); }
  }
  // 瀏覽器開頁的 Sec-Fetch-Dest 是 document；service worker 預載與 fetch() 不算開頁。
  function recordPageOpen(request, url, ctx) {
    const dest = request.headers.get('sec-fetch-dest');
    if (request.method !== 'GET' || (dest && dest !== 'document')) return;
    bumpStats('page_stats_add', openCounts(url.searchParams, request.headers.get('user-agent')), ctx);
  }
  function recordCardOpen(request, url, cardId, ctx) {
    if (url.searchParams.get('open') !== '1' || isBot(request.headers.get('user-agent')) || !CARD_ID_PATTERN.test(String(cardId || ''))) return;
    bumpStats('card_hot_add', { [cardId]: 1 }, ctx);
  }

  return { handle, handleSitemap, loadSeo, recordPageOpen };
}
