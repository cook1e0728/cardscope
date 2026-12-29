// 純 Web 標準的 Supabase REST/RPC 客戶端：顯式傳入 env 與目標庫（main / ip2），不依賴 node:* 與 AsyncLocalStorage。

export const BASE_CATALOG_GAME_IDS = Object.freeze([
  'pokemon',
  'onepiece',
  'haikyuu',
  'weiss-schwarz',
  'dragonball-fw'
]);

export const SECOND_DB_GAMES = new Set(['union-arena', 'yugioh']);
export const CATALOG_REGION_IDS = new Set(['JP', 'TW', 'US', 'CN', 'KR', 'ASIA']);

// 價格、統計、同步紀錄、匯率、買取與回報只存在主庫，即使目前視圖是第二庫遊戲也不走 ip2。健康快照（catalog_health*）兩庫各算一份，由呼叫端指定 db。
export const MAIN_ONLY_PATH = /^\/(?:rpc\/)?(?:price_|card_hot|page_stats|catalog_sync|exchange_rates|jp_buyback|reports)/;

export const dbForGame = game => (SECOND_DB_GAMES.has(String(game || '')) ? 'ip2' : 'main');

export const dbForId = id => ([...SECOND_DB_GAMES].some(game => String(id || '').startsWith(`${game}-`)) ? 'ip2' : 'main');

// 把 (path, options) => 資料庫呼叫 綁到第二庫（寫遊戲王用）；MAIN_ONLY_PATH（同步紀錄 catalog_sync_runs）照舊走主庫。
export const ip2Db = db => (path, options = {}) => db(path, MAIN_ONLY_PATH.test(path) ? options : { ...options, db: 'ip2' });

const responseByteSizes = new WeakMap();
export function getResponseByteSize(value) {
  return value && typeof value === 'object' ? (responseByteSizes.get(value) ?? null) : null;
}

/**
 * 建立綁定特定環境變數與 fetch 實作的 Supabase 客戶端。
 * Worker 與 Node 可共用相同呼叫介面，避免依賴全域 process.env 或 AsyncLocalStorage。
 */
export function createSupabaseClient({ env = {}, fetchFn = globalThis.fetch, defaultTimeoutMs = 12000 } = {}) {
  const supabaseConfigured = () => Boolean(env?.SUPABASE_URL && env?.SUPABASE_SERVICE_KEY);
  const secondDbConfigured = () => Boolean(env?.SUPABASE2_URL && env?.SUPABASE2_SERVICE_KEY) && env?.SECOND_DB_ENABLED !== 'false';
  const secondDbTimeoutMs = Math.max(100, Number(env?.SUPABASE2_TIMEOUT_MS || 4000));

  function catalogGameIds() {
    const ids = new Set(BASE_CATALOG_GAME_IDS);
    if (secondDbConfigured()) {
      for (const game of SECOND_DB_GAMES) ids.add(game);
    }
    return ids;
  }

  function resolveDb(pathAndQuery, db) {
    if (MAIN_ONLY_PATH.test(pathAndQuery)) return 'main';
    return db === 'ip2' ? 'ip2' : 'main';
  }

  function target(pathAndQuery, db) {
    const which = resolveDb(pathAndQuery, db);
    const [base, key] = which === 'ip2'
      ? [env?.SUPABASE2_URL, env?.SUPABASE2_SERVICE_KEY]
      : [env?.SUPABASE_URL, env?.SUPABASE_SERVICE_KEY];
    if (!base || !key) {
      throw new Error(which === 'ip2' ? 'SUPABASE2_NOT_CONFIGURED' : 'SUPABASE_NOT_CONFIGURED');
    }
    return { base: String(base).replace(/\/+$/, ''), key: String(key), db: which };
  }

  async function fetchJson(pathAndQuery, { db, timeoutMs, signal, headers, ...options } = {}) {
    const { base, key } = target(pathAndQuery, db);
    const effectiveSignal = signal || AbortSignal.timeout(timeoutMs || defaultTimeoutMs);
    const response = await fetchFn(`${base}/rest/v1${pathAndQuery}`, {
      ...options,
      signal: effectiveSignal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        ...(headers || {})
      }
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`SUPABASE_${response.status}:${text.slice(0, 200)}`);
    }
    const text = await response.text();
    if (!text) return null;
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') responseByteSizes.set(parsed, text.length);
      return parsed;
    } catch {
      return null;
    }
  }

  async function fetchPage(pathAndQuery, { db, timeoutMs, signal } = {}) {
    const { base, key } = target(pathAndQuery, db);
    const effectiveSignal = signal || AbortSignal.timeout(timeoutMs || defaultTimeoutMs);
    const response = await fetchFn(`${base}/rest/v1${pathAndQuery}`, {
      signal: effectiveSignal,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        Accept: 'application/json',
        Prefer: 'count=exact'
      }
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`SUPABASE_${response.status}:${text.slice(0, 200)}`);
    }
    const contentRange = String(response.headers.get('content-range') || '');
    const totalToken = contentRange.split('/').at(-1);
    const total = /^\d+$/.test(totalToken) ? Number(totalToken) : null;
    return { data: await response.json(), total };
  }

  async function fetchAll(pathAndQuery, pageSize = 1000, { db, maxPages = Infinity, timeoutMs, strict = false } = {}) {
    const rows = [];
    let pages = 0;
    for (let offset = 0; ; offset += pageSize) {
      if (pages >= maxPages) throw new Error('SUPABASE_MAX_PAGES_EXCEEDED');
      pages++;
      const separator = pathAndQuery.includes('?') ? '&' : '?';
      const batch = await fetchJson(`${pathAndQuery}${separator}limit=${pageSize}&offset=${offset}`, { db, timeoutMs });
      // strict：空本文、壞 JSON 會變成 null，不能當成「讀完了」
      if (strict && !Array.isArray(batch)) throw new Error('SUPABASE_BAD_ROWS');
      rows.push(...(batch || []));
      if (!batch || batch.length < pageSize) return rows;
    }
  }

  return {
    supabaseConfigured,
    secondDbConfigured,
    secondDbTimeoutMs,
    catalogGameIds,
    target,
    fetchJson,
    fetchPage,
    fetchAll
  };
}
