// ADR 0042: once a day, store the TCGdex-relayed reference prices (Cardmarket trend, TCGplayer marketPrice) of every card the detail page prices,
// but only when the value moved >= 2% (or 7 days passed) since the card's last stored value. Polite: one request at a time, at most one per second.
import { readFile } from 'node:fs/promises';
import { TCGDEX_OFFICIAL_JP_SERIES, TCGDEX_REQUEST_TIMEOUT_MS, createTcgdexPricing, tcgdexLookupForPrinting } from './tcgdex-pricing.mjs';
import { catalogCollectionAllowed } from './source-policy.mjs';

export const PRICE_SNAPSHOT_PROVIDER = 'price-snapshot';
export const MIN_SNAPSHOT_AMOUNT = 0.5;            // EUR / USD; below this the card is not stored
export const SNAPSHOT_CHANGE_PERCENT = 2;          // store when the value moved by at least this much
export const SNAPSHOT_MAX_AGE_DAYS = 7;            // ... or when the last stored value is this old
export const SNAPSHOT_REQUEST_INTERVAL_MS = 1000;  // one TCGdex request per second
export const SNAPSHOT_MAX_CONSECUTIVE_FAILURES = 20;
export const SNAPSHOT_PAGE_SIZE = 1000;            // PostgREST page (keyset)
export const SNAPSHOT_CHUNK_SIZE = 50;             // cards priced, then compared and written together
export const SNAPSHOT_WRITE_BATCH_SIZE = 200;
export const SNAPSHOT_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const SNAPSHOT_INITIAL_DELAY_MS = 5 * 60 * 1000;
// ADR 0046 automatic brake: at 440 MB (pg_database_size) a round does not start and a running round stops after the current chunk; the run note says DB_SIZE_BRAKE.
export const SNAPSHOT_DB_BRAKE_BYTES = 440 * 1024 * 1024;
export const SNAPSHOT_BRAKE_CHECK_CHUNKS = 10;

const DAY_MS = 24 * 60 * 60 * 1000;
const DB_STATEMENT_TIMEOUT = /57014|statement timeout/i;
const PRINTING_COLUMNS = 'id,card_id,source,provider_id,region,local_set_code,local_card_number';
const PRINTING_SELECT = `${PRINTING_COLUMNS},card:tcg_cards(game_id,name_ja,name_en)`;
const PRIMARY_KEY = 'card_id,provider,variant,snapshot_date';
const quoteList = values => `in.(${[...values].map(value => `"${String(value).replaceAll('"', '')}"`).join(',')})`;
const emptySkipped = () => ({ notFound: 0, noPrice: 0, httpError: 0, timeout: 0, networkError: 0, unchanged: 0, sameDay: 0 });
const defaultSleep = (ms, signal) => new Promise(resolve => {
  if (signal?.aborted) return resolve();
  const timer = setTimeout(done, ms);
  function done() { clearTimeout(timer); signal?.removeEventListener('abort', done); resolve(); }
  signal?.addEventListener('abort', done, { once: true });
});

export async function loadEnSetMap() {
  return JSON.parse(await readFile(new URL('../data/tcgdex-en-set-map.json', import.meta.url), 'utf8')).sets;
}

// PRICE_SNAPSHOT_ENABLED=false or the registry's tcgdex-pricing collectionEnabled:false stops the snapshot; stored rows stay.
export function priceSnapshotEnabled({ env = process.env, collectionAllowed = catalogCollectionAllowed } = {}) {
  return String(env.PRICE_SNAPSHOT_ENABLED ?? '').trim().toLowerCase() !== 'false' && collectionAllowed('tcgdexPricing') === true;
}

// The same three families the detail page prices (ADR 0036/0037/0038). Each is a keyset-paged printing query; tcgdexLookupForPrinting makes the final call.
// tcgdex-ja is priced by provider ID alone, so its pages skip the card (the embed costs one tcg_cards lookup per row).
export function snapshotBranches({ enSetMap, officialJpSeries = TCGDEX_OFFICIAL_JP_SERIES }) {
  return [
    { name: 'tcgdex-ja', select: PRINTING_COLUMNS, filter: { source: 'eq.tcgdex-ja' } },
    { name: 'official-jp', filter: { region: 'eq.JP', source: 'neq.tcgdex-ja', local_set_code: quoteList(officialJpSeries) } },
    { name: 'us', filter: { source: 'eq.pokemontcg', region: 'eq.US', local_set_code: quoteList(Object.keys(enSetMap)) } }
  ];
}

export function parseSnapshotCursor(cursor) {
  const match = /^(\d+):(\d+)$/.exec(String(cursor ?? ''));
  return match ? { branch: Number(match[1]), id: Number(match[2]) } : { branch: 0, id: 0 };
}

// One printing row → the card to price, or null when TCGdex cannot price it. Only tcgdex-ja rows may come without the card: that source is Pokemon only.
function snapshotItem(row, { enSetMap, officialJpSeries }) {
  const card = Array.isArray(row.card) ? row.card[0] : row.card;
  if (card ? card.game_id !== 'pokemon' : row.source !== 'tcgdex-ja') return null;
  const lookup = tcgdexLookupForPrinting({ cardId: row.card_id, source: row.source, providerId: row.provider_id, region: row.region, localSetCode: row.local_set_code, localCardNumber: row.local_card_number, nameJa: card?.name_ja, nameEn: card?.name_en }, { nameEn: card?.name_en }, { enSetMap, officialJpSeries });
  return lookup ? { cardId: row.card_id, ...lookup, printingId: row.id } : null;
}

// The same three families as snapshotBranches, as a test on one printing row.
const inSnapshotBranch = (row, { enSetMap, officialJpSeries }) => row.source === 'tcgdex-ja'
  || (row.region === 'JP' && officialJpSeries.has(row.local_set_code))
  || (row.source === 'pokemontcg' && row.region === 'US' && Object.hasOwn(enSetMap, row.local_set_code));

// Stale-first pass: the cards whose latest snapshot is older than `before`, oldest first (migration 20261204100000), as pages like
// listSnapshotCandidates but without a cursor: a run cut here leaves the round cursor alone, and the next run's list no longer has the cards
// priced meanwhile (they now have a row dated today). Yields nothing while the function is missing.
export async function* listStaleCandidates(db, { enSetMap, officialJpSeries = TCGDEX_OFFICIAL_JP_SERIES, before, limit = 20000, batchSize = 100, signal, log = console } = {}) {
  const stale = [], page = 1000; // PostgREST returns at most 1000 rows per request (max-rows), RPCs included
  try {
    for (let offset = 0; offset < limit; offset += page) {
      const rows = (await db(`/rpc/price_snapshot_stale_cards?limit=${page}&offset=${offset}`, { method: 'POST', body: JSON.stringify({ p_before: before, p_limit: limit }) })) || [];
      stale.push(...rows);
      if (rows.length < page) break;
    }
  } catch (error) {
    log.warn?.('price snapshot stale-first pass skipped', error.message);
    if (!stale.length) return;
  }
  for (let i = 0; i < stale.length; i += batchSize) {
    if (signal?.aborted) return;
    const ids = stale.slice(i, i + batchSize).map(row => row.card_id);
    const params = new URLSearchParams({ select: PRINTING_SELECT, card_id: quoteList(ids), order: 'id.asc' });
    const byCard = new Map();
    for (const row of (await db(`/tcg_printings?${params}`)) || []) {
      if (byCard.has(row.card_id) || !inSnapshotBranch(row, { enSetMap, officialJpSeries })) continue;
      const item = snapshotItem(row, { enSetMap, officialJpSeries });
      if (item) byCard.set(row.card_id, item);
    }
    const items = ids.map(id => byCard.get(id)).filter(Boolean);
    if (items.length) yield { items, rowsScanned: 0, branch: 'stale' };
  }
}

// Pages of { items: [{ cardId, id, expectedName, language, printingId, cursor }] }; every item is one card to price. Read-only, keyset on the printing id, <= 1000 rows per request.
export async function* listSnapshotCandidates(db, { enSetMap, officialJpSeries = TCGDEX_OFFICIAL_JP_SERIES, pageSize = SNAPSHOT_PAGE_SIZE, cursor = null, signal } = {}) {
  const branches = snapshotBranches({ enSetMap, officialJpSeries }), start = parseSnapshotCursor(cursor);
  for (let branch = start.branch; branch < branches.length; branch++) {
    let after = branch === start.branch ? start.id : 0;
    for (;;) {
      if (signal?.aborted) return;
      const params = new URLSearchParams({ select: branches[branch].select ?? PRINTING_SELECT, ...branches[branch].filter, id: `gt.${after}`, order: 'id.asc', limit: String(pageSize) });
      const rows = (await db(`/tcg_printings?${params}`)) || [], items = [];
      for (const row of rows) {
        const item = snapshotItem(row, { enSetMap, officialJpSeries });
        if (item) items.push({ ...item, cursor: `${branch}:${row.id}` });
      }
      if (rows.length) yield { items, rowsScanned: rows.length, branch: branches[branch].name, cursor: `${branch}:${rows.at(-1).id}` };
      if (rows.length < pageSize) break;
      after = rows.at(-1).id;
    }
  }
}

const daysBetween = (from, to) => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS;

// 寫入前崩塌底價攔截：前筆為正常價（≥ 0.50）卻暴跌 10 倍以上到 ≤ 0.05（例如 Cardmarket 異常 €0.02），不寫入資料庫。
export const COLLAPSED_FLOOR_MAX = 0.05;
export const COLLAPSED_DROP_RATIO = 10;
export function isCollapsedPrice(previous, amount) {
  const next = Number(amount), prev = Number(previous?.amount);
  return Number.isFinite(next) && next > 0 && next <= COLLAPSED_FLOOR_MAX && Number.isFinite(prev) && prev >= MIN_SNAPSHOT_AMOUNT && prev / next >= COLLAPSED_DROP_RATIO;
}

// previous = the card's latest stored row for the same provider and variant (or null). Amounts compare in whole cents.
export function snapshotDecision(previous, amount, today) {
  if (isCollapsedPrice(previous, amount)) return { store: false, reason: 'collapsed' };
  if (!previous) return { store: true, reason: 'first' };
  if (previous.snapshot_date === today) return { store: false, reason: 'sameDay' };
  if (daysBetween(previous.snapshot_date, today) >= SNAPSHOT_MAX_AGE_DAYS) return { store: true, reason: 'age' };
  const before = Math.round(Number(previous.amount) * 100), after = Math.round(Number(amount) * 100);
  if (!(before > 0) || Math.abs(after - before) * 100 >= before * SNAPSHOT_CHANGE_PERCENT) return { store: true, reason: 'changed' };
  return { store: false, reason: 'unchanged' };
}

const providerOf = market => market === 'TCGplayer' ? 'tcgplayer' : market === 'Cardmarket' ? 'cardmarket' : null;

// Only the platform reference price (priceType market); listing prices are never stored.
export function snapshotRowsFromRecords(cardId, records, today) {
  const rows = [], below = [], seen = new Set();
  let belowThreshold = 0;
  for (const record of records) {
    const provider = providerOf(record.market);
    // ADR 0066: a trend that disagrees with its own averages by more than 2.5x is not stored.
    if (record.priceType !== 'market' || !provider || record.confidence === 'unreliable') continue;
    const amount = Number(record.amount), variant = String(record.variant ?? '').trim(), key = `${provider}|${variant}`;
    if (!Number.isFinite(amount) || seen.has(key)) continue;
    seen.add(key);
    const row = { card_id: cardId, provider, variant, currency: record.currency, snapshot_date: today, amount: Math.round(amount * 100) / 100, observed_at: record.observedAt ?? null };
    if (amount < MIN_SNAPSHOT_AMOUNT) { belowThreshold++; if (row.amount > 0) below.push(row); continue; }
    rows.push(row);
  }
  return { rows, below, belowThreshold };
}

async function startRun(db, scope) {
  const rows = await db('/catalog_sync_runs', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify([{ provider: PRICE_SNAPSHOT_PROVIDER, scope, status: 'running' }]) });
  return rows?.[0]?.id;
}
const patchRun = (db, id, body, extra = '') => db(`/catalog_sync_runs?id=eq.${id}${extra}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(body) });
async function finishRun(db, id, status, stats, error = null) {
  if (!id) return;
  await patchRun(db, id, { status, rows_seen: stats.seen || 0, rows_written: stats.written || 0, cursor: stats.cursor || null, error: error ? String(error).slice(0, 1000) : null, metadata: stats.metadata || {}, finished_at: new Date().toISOString() });
}

// Total database size from the server's own function (migration 20261020110000); null when it cannot be read.
export async function readDatabaseSize(db) {
  const size = Number(await db('/rpc/cardscope_db_size_bytes', { method: 'POST', body: '{}' }));
  return Number.isFinite(size) && size > 0 ? size : null;
}

async function loadPrevious(db, cardIds, since) {
  const latest = new Map(), pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const params = new URLSearchParams({ select: 'card_id,provider,variant,snapshot_date,amount', card_id: quoteList(cardIds), snapshot_date: `gte.${since}`, order: 'card_id.asc,provider.asc,variant.asc,snapshot_date.desc', limit: String(pageSize), offset: String(offset) });
    const rows = (await db(`/price_snapshots?${params}`)) || [];
    for (const row of rows) { const key = `${row.card_id}|${row.provider}|${row.variant}`; if (!latest.has(key)) latest.set(key, row); }
    if (rows.length < pageSize) return latest;
  }
}

// One run: list candidates, price each card (throttled), compare with the last stored value, insert the changed ones. Never throws for a failed run; check stats.status.
export async function runPriceSnapshot(options = {}) {
  const { db: rawDb, env = process.env, collectionAllowed = catalogCollectionAllowed, fetch: fetchImpl = (...args) => globalThis.fetch(...args), now = Date.now, sleep = defaultSleep, signal,
    cursor: resumeCursor = null, resumedFrom = null, deadline = null, intervalMs = SNAPSHOT_REQUEST_INTERVAL_MS, timeoutMs = TCGDEX_REQUEST_TIMEOUT_MS, maxConsecutiveFailures = SNAPSHOT_MAX_CONSECUTIVE_FAILURES, backoffMs = 60 * 1000, maxConsecutiveBackoffs = 30,
    pageSize = SNAPSHOT_PAGE_SIZE, chunkSize = SNAPSHOT_CHUNK_SIZE, writeBatchSize = SNAPSHOT_WRITE_BATCH_SIZE, onProgress, log = console, officialJpSeries = TCGDEX_OFFICIAL_JP_SERIES, dbBrakeBytes = SNAPSHOT_DB_BRAKE_BYTES, brakeCheckChunks = SNAPSHOT_BRAKE_CHECK_CHUNKS, dbRetries = 3, dbRetryMs = 30 * 1000 } = options;
  const today = new Date(now()).toISOString().slice(0, 10), startedAt = now();
  const stats = { status: 'running', date: today, candidates: 0, staleFirst: 0, rowsScanned: 0, requests: 0, written: 0, dbSizeBytes: null, droppedBelow: 0, belowThreshold: 0, skipped: emptySkipped(), errorCodes: {}, errorSamples: [], cursor: resumeCursor, resumedFrom, error: null, startedAt: new Date(startedAt).toISOString(), finishedAt: null, durationMs: 0 };
  const skippedTotal = () => Object.values(stats.skipped).reduce((sum, n) => sum + n, 0);
  const snapshot = () => ({ ...stats, skipped: { ...stats.skipped }, skippedTotal: skippedTotal() });
  if (!priceSnapshotEnabled({ env, collectionAllowed })) return { ...snapshot(), status: 'disabled' };
  if (!rawDb) throw new Error('PRICE_SNAPSHOT_DB_REQUIRED');
  // 資料庫偶爾回 57014 statement timeout（例如剛好撞上目錄同步大量寫入）：被取消的語句沒有生效，等一下再試，連續 dbRetries 次才讓整輪失敗。
  const db = async (...args) => {
    for (let attempt = 1; ; attempt++) {
      try { return await rawDb(...args); } catch (error) {
        if (attempt > dbRetries || signal?.aborted || !DB_STATEMENT_TIMEOUT.test(String(error?.message || error))) throw error;
        log.warn?.('price snapshot db statement timeout, retrying', attempt);
        await sleep(dbRetryMs * attempt, signal);
      }
    }
  };

  const enSetMap = options.enSetMap ?? await loadEnSetMap();
  let runId = null, lastStatus = null, nextRequestAt = 0, consecutiveFailures = 0, consecutiveBackoffs = 0, stopReason = null;
  const heartbeat = async () => { if (!runId) return; try { await patchRun(db, runId, { rows_seen: stats.candidates, rows_written: stats.written, cursor: stats.cursor, metadata: { heartbeatAt: new Date(now()).toISOString(), requests: stats.requests, skipped: stats.skipped, errorCodes: stats.errorCodes, errorSamples: stats.errorSamples, belowThreshold: stats.belowThreshold } }); } catch (error) { log.warn?.('price snapshot heartbeat failed', error.message); } };

  // Fail open (log only) when the size cannot be read: a broken probe must not silently end the daily snapshot, but a readable size at or over the limit always stops it.
  const brakeCheck = async () => {
    try {
      const size = await readDatabaseSize(db);
      stats.dbSizeBytes = size;
      if (size != null && size >= dbBrakeBytes) { stopReason = 'DB_SIZE_BRAKE'; log.warn?.('price snapshot paused by the database size brake', size, dbBrakeBytes); }
    } catch (error) { log.warn?.('price snapshot size probe failed', error.message); }
  };

  // The only way out to TCGdex: sequential, at most one request per intervalMs, abortable.
  const throttledFetch = async (url, init = {}) => {
    lastStatus = null;
    const wait = nextRequestAt - now();
    if (wait > 0) await sleep(wait, signal);
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    nextRequestAt = now() + intervalMs;
    stats.requests++;
    const combined = init.signal && signal ? AbortSignal.any([init.signal, signal]) : init.signal || signal;
    const response = await fetchImpl(url, { ...init, signal: combined });
    lastStatus = response.status;
    return response;
  };

  try {
    runId = await startRun(db, `daily-${today}`);
    if (resumedFrom) await patchRun(db, resumedFrom, { status: 'failed', error: 'INTERRUPTED', finished_at: new Date().toISOString() }, '&status=eq.running').catch(() => {});
    // Fail before any TCGdex request when the table is missing (migration not applied yet).
    await db('/price_snapshots?select=card_id&limit=1');
    await brakeCheck();
    let chunksDone = 0;

    const since = new Date(Date.parse(`${today}T00:00:00Z`) - SNAPSHOT_MAX_AGE_DAYS * DAY_MS).toISOString().slice(0, 10);
    const belowSince = new Date(Date.parse(`${today}T00:00:00Z`) - 16 * DAY_MS).toISOString().slice(0, 10);
    // 最久沒更新的卡先查（GitHub 一次只跑 5 小時，排在一輪尾端的卡曾經兩週輪不到），再照原本順序從 cursor 跑完一輪；先查過的卡這輪不再查。
    const pricedFirst = new Set();
    async function* pages() {
      for await (const page of listStaleCandidates(db, { enSetMap, officialJpSeries, before: since, signal, log })) { stats.staleFirst += page.items.length; page.items.forEach(item => pricedFirst.add(item.cardId)); yield page; }
      for await (const page of listSnapshotCandidates(db, { enSetMap, officialJpSeries, pageSize, cursor: resumeCursor, signal })) {
        const items = page.items.filter(item => !pricedFirst.has(item.cardId));
        if (items.length < page.items.length) { stats.skipped.sameDay += page.items.length - items.length; if (!items.length) { stats.rowsScanned += page.rowsScanned; stats.cursor = page.cursor; continue; } }
        yield { ...page, items };
      }
    }
    if (!stopReason) for await (const page of pages()) {
      stats.rowsScanned += page.rowsScanned;
      for (let i = 0; i < page.items.length && !stopReason; i += chunkSize) {
        // GitHub Actions 單一工作最多 6 小時：時間到就在兩批之間停，留下 cursor，下一輪排程從這裡接著跑（planNextSnapshotRun 會續跑非 ABORTED 的失敗）。
        if (deadline && now() >= deadline) { stopReason = 'TIME_BUDGET'; break; }
        const chunk = page.items.slice(i, i + chunkSize);
        const pricing = { ja: createTcgdexPricing({ language: 'ja', fetch: throttledFetch, now, timeoutMs }), en: createTcgdexPricing({ language: 'en', fetch: throttledFetch, now, timeoutMs }) };
        const found = [], foundBelow = [], productLinks = new Map();
        let done = 0;
        for (const item of chunk) {
          if (signal?.aborted) { stopReason = 'ABORTED'; break; }
          const before = stats.requests;
          lastStatus = null;
          let records;
          try {
            records = await pricing[item.language === 'en' ? 'en' : 'ja'](item.id, { expectedName: item.expectedName });
          } catch (error) {
            if (signal?.aborted) { stopReason = 'ABORTED'; break; }
            done++;
            const kind = error?.name === 'TimeoutError' ? 'timeout' : String(error?.message).startsWith('TCGDEX_PRICING_') ? 'httpError' : 'networkError';
            stats.skipped[kind]++;
            // 記下狀態碼分布與前幾個例子，Render 上的錯誤才查得到原因（本機重打同一批卡都是 200）。
            const code = kind === 'httpError' ? String(error.message).slice('TCGDEX_PRICING_'.length) : kind;
            stats.errorCodes[code] = (stats.errorCodes[code] || 0) + 1;
            if (stats.errorSamples.length < 10) stats.errorSamples.push(`${item.language}:${item.id}:${code}`);
            // TCGdex 偶爾連續回 503（實測一次 9 張）：429／5xx 先暫停再繼續，不算進連續失敗；連續退避太多次（約 30 分鐘）才停。
            if (/^(429|5\d\d)$/.test(code)) {
              if (++consecutiveBackoffs >= maxConsecutiveBackoffs) { stopReason = 'UPSTREAM_UNAVAILABLE'; break; }
              try { await sleep(backoffMs, signal); } catch { stopReason = 'ABORTED'; break; }
              continue;
            }
            if (++consecutiveFailures >= maxConsecutiveFailures) { stopReason = 'CONSECUTIVE_FAILURES'; break; }
            continue;
          }
          done++;
          if (stats.requests > before) { consecutiveFailures = 0; consecutiveBackoffs = 0; }
          if (lastStatus === 404) { stats.skipped.notFound++; continue; }
          const productId = records.find(record => record.market === 'Cardmarket' && record.idProduct != null)?.idProduct;
          if (productId != null) productLinks.set(item.cardId, { card_id: item.cardId, product_id: productId, updated_at: new Date(now()).toISOString() });
          const { rows, below, belowThreshold } = snapshotRowsFromRecords(item.cardId, records, today);
          stats.belowThreshold += belowThreshold;
          if (!rows.length && !belowThreshold) stats.skipped.noPrice++;
          found.push(...rows);
          foundBelow.push(...below);
        }
        stats.candidates += done;
        if (found.length || foundBelow.length) {
          const previous = (found.length ? await loadPrevious(db, [...new Set(found.map(row => row.card_id))], since) : new Map()), toWrite = new Map();
          for (const row of found) {
            const decision = snapshotDecision(previous.get(`${row.card_id}|${row.provider}|${row.variant}`), row.amount, today);
            if (!decision.store) { stats.skipped[decision.reason]++; continue; }
            toWrite.set(`${row.card_id}|${row.provider}|${row.variant}|${row.snapshot_date}`, row);
          }
          // 跌破門檻：只有上一筆還在門檻以上時寫一筆（走勢跟著跌下去，不會停在舊高點），之後不再寫。
          // 上一筆可能在 7 天前（stale-first 撈出的卡），所以往回看到快照保留期限 16 天，不然走勢會停在舊高點。
          const previousBelow = foundBelow.length ? await loadPrevious(db, [...new Set(foundBelow.map(row => row.card_id))], belowSince) : new Map();
          for (const row of foundBelow) {
            const last = previousBelow.get(`${row.card_id}|${row.provider}|${row.variant}`);
            if (isCollapsedPrice(last, row.amount)) { stats.skipped.collapsed = (stats.skipped.collapsed || 0) + 1; continue; }
            if (last && last.snapshot_date !== today && Number(last.amount) >= MIN_SNAPSHOT_AMOUNT) { toWrite.set(`${row.card_id}|${row.provider}|${row.variant}|${row.snapshot_date}`, row); stats.droppedBelow++; }
          }
          const rows = [...toWrite.values()];
          for (let offset = 0; offset < rows.length; offset += writeBatchSize) {
            const batch = rows.slice(offset, offset + writeBatchSize);
            await db(`/price_snapshots?on_conflict=${PRIMARY_KEY}`, { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(batch) });
            stats.written += batch.length;
          }
        }
        // 共用商品的判斷資料（price_products_shared）；寫失敗不影響價格快照本身。
        // 先讀現有的對照，只寫新的或商品換了的（累計 46 萬次寫入幾乎都沒變）；updated_at 因此是「最後一次改變」的時間。
        if (productLinks.size) {
          try {
            const stored = new Map(((await db(`/price_product_links?${new URLSearchParams({ select: 'card_id,product_id', card_id: quoteList([...productLinks.keys()]) })}`)) || []).map(row => [row.card_id, Number(row.product_id)]));
            const changed = [...productLinks.values()].filter(row => stored.get(row.card_id) !== Number(row.product_id));
            if (changed.length) await db('/price_product_links?on_conflict=card_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(changed) });
          } catch (error) { log.warn?.('price product links failed', error.message); }
        }
        if (done && chunk[done - 1].cursor) stats.cursor = chunk[done - 1].cursor;
        await heartbeat();
        if (++chunksDone % brakeCheckChunks === 0) await brakeCheck();
        onProgress?.(snapshot());
      }
      if (stopReason) break;
    }
    if (!stopReason && signal?.aborted) stopReason = 'ABORTED';
    stats.status = stopReason ? (stopReason === 'ABORTED' ? 'aborted' : stopReason === 'DB_SIZE_BRAKE' ? 'paused' : 'failed') : 'completed';
    stats.error = stopReason;
  } catch (error) {
    stats.status = 'failed';
    stats.error = String(error?.message || error).slice(0, 300);
    log.error?.('price snapshot failed', stats.error);
  }
  stats.finishedAt = new Date(now()).toISOString();
  stats.durationMs = now() - startedAt;
  const final = snapshot();
  try {
    await finishRun(db, runId, stats.status === 'completed' ? 'completed' : stats.status === 'paused' ? 'skipped' : 'failed', { seen: stats.candidates, written: stats.written, cursor: stats.status === 'completed' ? null : stats.cursor, metadata: { date: today, requests: stats.requests, staleFirst: stats.staleFirst, rowsScanned: stats.rowsScanned, skipped: stats.skipped, errorCodes: stats.errorCodes, errorSamples: stats.errorSamples, skippedTotal: final.skippedTotal, belowThreshold: stats.belowThreshold, dbSizeBytes: stats.dbSizeBytes, resumedFrom, durationMs: stats.durationMs } }, stats.error);
  } catch (error) { log.error?.('price snapshot run record failed', error.message); }
  return final;
}

// Resume window is 48 h: GitHub drops many scheduled runs, so the next one can come a day later and must still continue the round.
// Decide what the scheduler does next from the latest price-snapshot run: wait (done within the interval), busy (another instance is alive), or run (fresh, or resume an interrupted run).
export async function planNextSnapshotRun(db, { now = Date.now, intervalMs = SNAPSHOT_INTERVAL_MS, resumeWindowMs = 48 * 60 * 60 * 1000, heartbeatStaleMs = 10 * 60 * 1000 } = {}) {
  const params = new URLSearchParams({ select: 'id,status,cursor,error,started_at,metadata', provider: `eq.${PRICE_SNAPSHOT_PROVIDER}`, order: 'started_at.desc', limit: '1' });
  const latest = ((await db(`/catalog_sync_runs?${params}`)) || [])[0];
  if (!latest) return { action: 'run' };
  const age = now() - Date.parse(latest.started_at), resume = latest.cursor && age <= resumeWindowMs ? { action: 'run', cursor: latest.cursor, resumedFrom: latest.id } : { action: 'run' };
  if (latest.status === 'running') {
    const heartbeat = Date.parse(latest.metadata?.heartbeatAt || latest.started_at);
    return now() - heartbeat < heartbeatStaleMs ? { action: 'busy', waitMs: heartbeatStaleMs } : resume;
  }
  if (latest.status === 'completed') return age < intervalMs - 60_000 ? { action: 'wait', waitMs: intervalMs - age } : { action: 'run' };
  return latest.error === 'ABORTED' ? { action: 'run' } : resume;
}

// What server.mjs wires in: a daily scheduler plus run / status / stop for the admin endpoints. Rounds never overlap (one in-process run at a time).
export function createPriceSnapshotController({ db, log = console, intervalMs = SNAPSHOT_INTERVAL_MS, initialDelayMs = SNAPSHOT_INITIAL_DELAY_MS, minGapMs = 10 * 60 * 1000, isBlocked = () => false, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, ...runOptions } = {}) {
  let timer = null, running = null, abort = null, progress = null, last = null, nextRunAt = null, disposed = false;
  const enabled = () => priceSnapshotEnabled({ env: runOptions.env, collectionAllowed: runOptions.collectionAllowed });

  function execute(plan = {}) {
    abort = new AbortController();
    progress = null;
    running = runPriceSnapshot({ ...runOptions, db, log, now, signal: abort.signal, cursor: plan.cursor ?? null, resumedFrom: plan.resumedFrom ?? null, onProgress: value => { progress = value; } })
      .then(result => { last = result; log.log?.('price snapshot', JSON.stringify({ status: result.status, candidates: result.candidates, requests: result.requests, written: result.written, skipped: result.skipped, belowThreshold: result.belowThreshold, error: result.error })); return result; })
      .catch(error => { last = { status: 'failed', error: String(error?.message || error) }; log.error?.('price snapshot failed', last.error); return last; })
      .finally(() => { running = null; abort = null; progress = null; });
    return running;
  }

  function schedule(delayMs) {
    if (disposed) return;
    nextRunAt = new Date(now() + delayMs).toISOString();
    timer = setTimer(tick, delayMs);
    timer?.unref?.();
  }

  async function tick() {
    timer = null; nextRunAt = null;
    let delay = intervalMs;
    try {
      if (running || isBlocked()) delay = minGapMs;
      else if (!enabled()) delay = intervalMs;
      else {
        const plan = await planNextSnapshotRun(db, { now, intervalMs });
        if (plan.action === 'wait') delay = Math.max(minGapMs, plan.waitMs);
        else if (plan.action === 'busy') delay = plan.waitMs;
        else { const startedAt = now(); await execute(plan); delay = Math.max(minGapMs, intervalMs - (now() - startedAt)); }
      }
    } catch (error) { log.error?.('price snapshot scheduler failed', error.message); delay = 60 * 60 * 1000; }
    schedule(delay);
  }

  return {
    // Starts the daily schedule (first look after initialDelayMs). Safe to call once at start-up.
    start() { if (!timer && !disposed) schedule(initialDelayMs); return this; },
    // Manual round for the admin endpoint; returns at once, the round keeps going in the background.
    async runNow() {
      if (running) return { started: false, reason: 'already-running' };
      if (!enabled()) return { started: false, reason: 'disabled' };
      execute();
      return { started: true };
    },
    // Aborts the current round (it is recorded as failed/ABORTED and not resumed); the daily schedule stays.
    stop() { if (!running) return { stopped: false, reason: 'not-running' }; abort.abort(); return { stopped: true }; },
    status() { return { enabled: enabled(), running: Boolean(running), schedulerActive: Boolean(timer) || Boolean(running), nextRunAt, progress, last }; },
    // Stops timers and any running round (for shutdown and tests).
    dispose() { disposed = true; if (timer) clearTimer(timer); timer = null; abort?.abort(); return running ?? Promise.resolve(); }
  };
}
