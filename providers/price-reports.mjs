// 玩家回報成交價（ADR 0077）：Node 與 Cloudflare Worker 共用。只收寶可夢台版，存在第二庫 user_price_reports，
// 和 price_snapshots、鞋店價完全分開；不讀也不寫其他價格來源。
import '../collection-store.js';
import { bearerOfHeader, authConfigured, secondDbConfigured } from './auth-sync.mjs';

const { CONDITIONS, LIMITS } = globalThis.CollectionStore;
export const REPORT_CONDITIONS = CONDITIONS.map(([key]) => key).filter(key => key && key !== 'SLAB');
export const REPORT_DAYS = 90;
export const RANGE_MIN = 3;
export const MAIN_MIN = 5;
export const DAILY_MAX = 10;
const OUTLIER_TIMES = 3;
const BODY_MAX_BYTES = 1024;
const DAY_MS = 86400000;

// 台灣日期（UTC+8，沒有夏令時間）
export const taipeiDay = (ms, daysBack = 0) => new Date(ms + 8 * 3600000 - daysBack * DAY_MS).toISOString().slice(0, 10);

const validCardId = id => typeof id === 'string' && id.startsWith('pokemon-') && id.length <= LIMITS.idMax && !/[\u0000-\u001f\u007f]/.test(id);

function validDay(value, nowMs) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value && value >= taipeiDay(nowMs, REPORT_DAYS) && value <= taipeiDay(nowMs);
}

export function validateReport(body, nowMs) {
  return validCardId(body?.cardId) && REPORT_CONDITIONS.includes(body.condition) &&
    Number.isInteger(body.amount) && body.amount >= 1 && body.amount <= LIMITS.costMax && validDay(body.tradedOn, nowMs);
}

function median(sorted) {
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

/**
 * 一張卡 90 天內的回報 → 各品相的公開結果，加上本人的回報。主鍵保證每個帳號每種品相只有一列，所以列數就是帳號數。
 * 3 筆以上才判斷離譜值：和中位數差 3 倍以上的不列入；列入的沒有過半就代表意見分歧，先不顯示價格。
 * 不到門檻時只回筆數，金額不外流。
 */
export function summarizeReports(rows, accountHash = '') {
  const conditions = [], mine = [];
  for (const condition of REPORT_CONDITIONS) {
    const own = rows.filter(row => row.condition === condition);
    if (!own.length) continue;
    const middle = median(own.map(row => row.amount_twd).sort((a, b) => a - b));
    const fits = row => own.length < RANGE_MIN || (row.amount_twd * OUTLIER_TIMES > middle && row.amount_twd < middle * OUTLIER_TIMES);
    const kept = own.filter(fits).map(row => row.amount_twd).sort((a, b) => a - b);
    const level = kept.length * 2 <= own.length ? 'split' : kept.length >= MAIN_MIN ? 'main' : kept.length >= RANGE_MIN ? 'range' : 'few';
    conditions.push({
      condition, level, count: level === 'split' ? own.length : kept.length,
      ...(level === 'range' || level === 'main' ? { low: kept[0], high: kept.at(-1) } : {}),
      ...(level === 'main' ? { median: median(kept) } : {})
    });
    const self = accountHash && own.find(row => row.account_hash === accountHash);
    if (self) mine.push({ condition, amount: self.amount_twd, tradedOn: self.traded_on, ...(fits(self) ? {} : { excluded: true }) });
  }
  return { conditions, mine };
}

const fail = (status, error) => ({ status, body: { error } });

export function createPriceReports({ getEnv, supabaseFetch, accountKey, now = Date.now }) {
  const ready = env => secondDbConfigured(env) && authConfigured(env);
  const TABLE = '/user_price_reports';

  async function summary(cardId, accountHash) {
    // shortcut: 一張卡最多讀 1000 個帳號的回報（PostgREST 單頁上限），超過時改成資料庫函式彙整
    const query = new URLSearchParams({ card_id: `eq.${cardId}`, traded_on: `gte.${taipeiDay(now(), REPORT_DAYS)}`, select: 'account_hash,condition,amount_twd,traded_on', order: 'updated_at.desc', limit: '1000' });
    return summarizeReports(await supabaseFetch(`${TABLE}?${query}`, { db: 'ip2' }) || [], accountHash);
  }

  // 公開讀取。帶有效的 Bearer 時多回本人的回報；驗不過就只回公開結果，不擋人看價格。
  async function read({ cardId, authorizationHeader }) {
    if (!validCardId(cardId)) return fail(400, '卡片 ID 格式不正確');
    const env = getEnv();
    if (!ready(env)) return { status: 200, body: { data: null, meta: { unavailable: 'not-configured' } } };
    const token = bearerOfHeader(authorizationHeader);
    try {
      return { status: 200, body: { data: await summary(cardId, token ? await accountKey(env, token).catch(() => '') : '') } };
    } catch (error) {
      // 資料表還沒建立：當作功能未開放，畫面不出現按鈕
      if (String(error?.message || '').startsWith('SUPABASE_404')) return { status: 200, body: { data: null, meta: { unavailable: 'not-configured' } } };
      return fail(502, '回報服務暫時無法使用');
    }
  }

  async function write({ action, authorizationHeader, readBody }) {
    const token = bearerOfHeader(authorizationHeader);
    if (!token) return fail(401, '請先用 Google 登入');
    let body;
    try {
      body = await readBody(BODY_MAX_BYTES);
    } catch (error) {
      return error?.message === 'BODY_TOO_LARGE' ? fail(413, '請求內容過大') : fail(400, 'JSON 格式錯誤');
    }
    if (action === 'delete' ? !(validCardId(body?.cardId) && REPORT_CONDITIONS.includes(body.condition)) : !validateReport(body, now())) {
      return fail(400, '回報內容不正確');
    }
    const env = getEnv();
    if (!ready(env)) return fail(503, '玩家回報尚未開放');
    const { cardId, condition } = body;
    try {
      const account = await accountKey(env, token);
      if (!account) return fail(401, '登入已失效，請重新用 Google 登入');
      if (action === 'delete') {
        const query = new URLSearchParams({ account_hash: `eq.${account}`, card_id: `eq.${cardId}`, condition: `eq.${condition}` });
        await supabaseFetch(`${TABLE}?${query}`, { db: 'ip2', method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      } else {
        const printing = await supabaseFetch(`/tcg_printings?${new URLSearchParams({ card_id: `eq.${cardId}`, region: 'eq.TW', select: 'card_id', limit: '1' })}`, { db: 'main' });
        if (!printing?.length) return fail(400, '只收寶可夢台版卡片的回報');
        // shortcut: 先查再寫，同時送出多筆可能略超過每日上限；主鍵仍保證不能重複灌票，要嚴格時改成資料庫函式
        const recent = await supabaseFetch(`${TABLE}?${new URLSearchParams({ account_hash: `eq.${account}`, updated_at: `gt.${new Date(now() - DAY_MS).toISOString()}`, select: 'card_id', limit: String(DAILY_MAX) })}`, { db: 'ip2' });
        if (recent?.length >= DAILY_MAX) return fail(429, `每個帳號 24 小時內最多回報 ${DAILY_MAX} 筆`);
        await supabaseFetch(`${TABLE}?on_conflict=account_hash,card_id,condition`, {
          db: 'ip2', method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
          body: JSON.stringify({ account_hash: account, card_id: cardId, condition, amount_twd: body.amount, traded_on: body.tradedOn, updated_at: new Date(now()).toISOString() })
        });
      }
      return { status: 200, body: { data: await summary(cardId, account) } };
    } catch {
      return fail(502, '回報服務暫時無法使用');
    }
  }

  return { read, write };
}
