// F4 (SITE_IMPROVEMENT_PLAN decision 4): how many times each kind of page was opened per day.
// Totals only. Never stores an IP, user agent, query string or referrer: record() reads them, bumps the counters and forgets them.
// Counts live in memory and are added into one database row per Taipei day by the page_stats_add RPC.

export const PAGE_KINDS = ['home', 'game', 'series', 'card', 'search', 'other', 'bot'];
// Our own social links carry utm_source; these three are counted as from-<source> next to the page kind. The page_stats_add RPC drops any key it does not know, so a new source also needs a migration.
export const SOURCES = ['instagram', 'threads', 'facebook'];
// bot 採詞界比對並排除 Cubot 手機型號，避免把一般 Android 瀏覽器誤算成爬蟲。
const BOT_PATTERN = /\b(?!cubot\b)[a-z]*bot(?:\b|\/)|crawl|spider|slurp|facebookexternalhit|meta-external|preview|uptimerobot|curl|wget|python|headless/i;

export const isBot = userAgent => BOT_PATTERN.test(String(userAgent || ''));

// 自報身分的搜尋／AI／SEO 爬蟲。不含連結預覽（facebookexternalhit）、監測（UptimeRobot）與我們自己的 curl、headless 測試。
const CRAWLER_PATTERN = /\b(?!cubot\b|uptimerobot\b)[a-z]*bot(?:\b|\/)|crawl|spider|slurp|meta-(?:external|web)/i;
export const isCrawler = userAgent => CRAWLER_PATTERN.test(String(userAgent || ''));

// The most specific parameter wins: ?card=… is a card page whatever else is in the URL.
export function pageKind(params) {
  if (params.get('card')) return 'card';
  if (params.get('series')) return 'series';
  if (params.get('q')) return 'search';
  if (params.get('view')) return 'other';
  if (params.get('game')) return 'game';
  return 'home';
}

// One page open as counters: a bot, or the page kind plus which of our social links it came from.
export function openCounts(params, userAgent) {
  if (isBot(userAgent)) return { bot: 1 };
  const source = params.get('utm_source');
  return { [pageKind(params)]: 1, ...(SOURCES.includes(source) ? { [`from-${source}`]: 1 } : {}) };
}

// Taiwan has no daylight saving time, so a fixed +8 h shift is the Asia/Taipei calendar date.
export const taipeiDay = ms => new Date(ms + 8 * 3600 * 1000).toISOString().slice(0, 10);

export function createPageStats({ db, enabled = () => true, now = Date.now, intervalMs = 10 * 60 * 1000, maxDays = 3, logger = console } = {}) {
  const days = new Map(); // day -> { kind: count } not yet written to the database
  let warned = false, timer = null, chain = Promise.resolve();

  function record(params, userAgent, fetchDest) {
    // Browsers label a page navigation "document"; the service worker's precache and fetch() calls are not page opens.
    if (!enabled() || (fetchDest && fetchDest !== 'document')) return;
    const day = taipeiDay(now());
    let row = days.get(day);
    if (!row) { row = {}; days.set(day, row); while (days.size > maxDays) days.delete([...days.keys()].sort()[0]); } // a long outage cannot grow memory
    for (const [key, n] of Object.entries(openCounts(params, userAgent))) row[key] = (row[key] || 0) + n;
  }

  async function flushOnce() {
    if (!enabled()) return;
    for (const day of [...days.keys()].sort()) {
      const sent = { ...days.get(day) };
      if (!Object.keys(sent).length) { days.delete(day); continue; }
      try { await db('/rpc/page_stats_add', { method: 'POST', body: JSON.stringify({ p_day: day, p_counts: sent }), signal: AbortSignal.timeout(10000) }); }
      catch (error) {
        if (!warned) { warned = true; logger.warn('page stats flush failed; keeping counts in memory and retrying:', error?.message); }
        return; // keep every delta; the next flush retries
      }
      warned = false;
      const current = days.get(day) || {}; // visits that arrived while the request was in flight stay
      for (const kind of Object.keys(sent)) { current[kind] = (current[kind] || 0) - sent[kind]; if (current[kind] <= 0) delete current[kind]; }
      if (!Object.keys(current).length) days.delete(day);
    }
  }

  // Serialized so a SIGTERM flush never overlaps the interval flush and double-sends; flushOnce never throws.
  const flush = () => (chain = chain.then(flushOnce));
  return {
    record, flush,
    start() { if (!timer) { timer = setInterval(flush, intervalMs); timer.unref(); } },
    stop() { clearInterval(timer); timer = null; },
    pending: () => Object.fromEntries([...days].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, row]) => [day, { ...row }]))
  };
}

// How many times each card was opened per day, so the site can list the most opened ones (user approved 2026-11-12).
// Only a card id and a count: record() takes no IP, user agent or session. The database keeps the top 50 cards per day (card_hot_add).
export const CARD_ID_PATTERN = /^[\w:.\-]{1,120}$/;

export function createCardHotStats({ db, enabled = () => true, now = Date.now, intervalMs = 10 * 60 * 1000, maxDays = 3, maxIdsPerDay = 5000, sendLimit = 200, logger = console } = {}) {
  const days = new Map(); // day -> Map(cardId -> opens) not yet written to the database
  let warned = false, timer = null, chain = Promise.resolve();
  const top = (row, limit) => [...row].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, limit);

  function record(cardId) {
    if (!enabled() || typeof cardId !== 'string' || !CARD_ID_PATTERN.test(cardId)) return;
    const day = taipeiDay(now());
    let row = days.get(day);
    if (!row) { row = new Map(); days.set(day, row); while (days.size > maxDays) days.delete([...days.keys()].sort()[0]); } // a long outage cannot grow memory
    if (row.has(cardId)) row.set(cardId, row.get(cardId) + 1);
    else if (row.size < maxIdsPerDay) row.set(cardId, 1); // shortcut: ids past the cap are not counted that day, they only appear again once a flush frees room
  }

  async function flushOnce() {
    if (!enabled()) return;
    for (const day of [...days.keys()].sort()) {
      const sent = top(days.get(day), sendLimit);
      if (!sent.length) { days.delete(day); continue; }
      try { await db('/rpc/card_hot_add', { method: 'POST', body: JSON.stringify({ p_day: day, p_counts: Object.fromEntries(sent) }), signal: AbortSignal.timeout(10000) }); }
      catch (error) {
        if (!warned) { warned = true; logger.warn('card hot flush failed; keeping counts in memory and retrying:', error?.message); }
        return; // keep every delta; the next flush retries
      }
      warned = false;
      const current = days.get(day); // opens that arrived while the request was in flight stay
      if (!current) continue;
      for (const [id, count] of sent) { const left = current.get(id) - count; if (left > 0) current.set(id, left); else current.delete(id); }
      if (!current.size) days.delete(day);
    }
  }

  // Serialized so a SIGTERM flush never overlaps the interval flush and double-sends; flushOnce never throws.
  const flush = () => (chain = chain.then(flushOnce));
  return {
    record, flush,
    start() { if (!timer) { timer = setInterval(flush, intervalMs); timer.unref(); } },
    stop() { clearInterval(timer); timer = null; },
    pending: () => Object.fromEntries([...days].sort(([a], [b]) => (a < b ? 1 : -1)).map(([day, row]) => [day, Object.fromEntries(top(row, 50))]))
  };
}
