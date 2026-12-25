#!/usr/bin/env node
// 背景工作（原本在 Render 長駐伺服器裡用計時器跑，2026-11-25 起改由 GitHub Actions 排程呼叫，見 .github/workflows/background-jobs.yml）：
//   node scripts/background-job.mjs catalog-sync     目錄同步（只同步超過 72 小時沒更新的來源）＋重建瀏覽排序鍵＋遊戲王卡圖快取
//   node scripts/background-job.mjs price-snapshot   每日價格快照（一次最多跑 --budget-minutes，沒跑完下一輪從 cursor 接著跑）
//   node scripts/background-job.mjs price-archive    把 30 天前的價格快照封存到 Storage
//   node scripts/background-job.mjs tcgapi-pricing   TCGAPI 日版價格與卡圖（需要 TCGAPI_KEY；2026-12-22 起不排程，改用 tcgcsv-pricing）
//   node scripts/background-job.mjs tcgcsv-pricing   TCGCSV 日版 TCGplayer 市價，與英文卡其他版本的市價（免金鑰）
//   node scripts/background-job.mjs yugioh-images    只跑遊戲王卡圖快取（取代 /api/admin/catalog/cache-images）
//   node scripts/background-job.mjs official-jp-images 寶可夢日版缺圖卡補日本官方外連卡圖（每週）
//   node scripts/background-job.mjs price-health     每日匯率寫入＋價格異常清單（週一加抽查 20 張），寫進 Actions 摘要（ADR 0066）
// 需要的環境變數：SUPABASE_URL、SUPABASE_SERVICE_KEY（tcgapi-pricing 另需 TCGAPI_KEY）。工作本身失敗時結束碼為 1。
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { MAIN_ONLY_PATH } from '../providers/supabase-client.mjs';
import { catalogProvidersNeedingSync, closeInterruptedCatalogRuns, refreshBrowseKeys, syncCatalog, withoutSecondDbProviders } from '../providers/catalog-sync.mjs';
import { cacheYugiohImages } from '../providers/image-cache.mjs';
import { createArchiveStorage, runPriceArchive } from '../providers/price-archive.mjs';
import { planNextSnapshotRun, runPriceSnapshot } from '../providers/price-snapshot.mjs';
import { createTcgapiPricing } from '../providers/tcgapi-pricing.mjs';
import { runTcgcsvPricing } from '../providers/tcgcsv-pricing.mjs';
import { refreshVersionPrices } from '../providers/other-versions.mjs';
import { runOfficialJpImages } from '../providers/pokemon-jp-official-images.mjs';
import { runPriceHealth } from '../providers/price-health.mjs';
import { filterAllowedCatalogProviders, imageCollectionAllowed } from '../providers/source-policy.mjs';

// 與 server.mjs 的 supabaseFetch 相同：預設主庫，options.db === 'ip2' 才打第二庫；價格、統計、同步紀錄只在主庫。
export function createDb(env = process.env, fetchImpl = (...args) => globalThis.fetch(...args)) {
  return async function supabaseFetch(pathAndQuery, { db, ...options } = {}) {
    const which = db === 'ip2' && !MAIN_ONLY_PATH.test(pathAndQuery) ? 'ip2' : 'main';
    const [base, key] = which === 'ip2' ? [env.SUPABASE2_URL, env.SUPABASE2_SERVICE_KEY] : [env.SUPABASE_URL, env.SUPABASE_SERVICE_KEY];
    if (!base || !key) throw new Error(which === 'ip2' ? 'SUPABASE2_NOT_CONFIGURED' : 'SUPABASE_NOT_CONFIGURED');
    const response = await fetchImpl(`${String(base).replace(/\/+$/, '')}/rest/v1${pathAndQuery}`, { ...options, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(options.headers || {}) } });
    if (!response.ok) { const text = await response.text().catch(() => ''); throw new Error(`SUPABASE_${response.status}:${text.slice(0, 200)}`); }
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
  };
}

export function catalogSyncStatus(sync) {
  if (!sync || typeof sync !== 'object') return { status: 'completed' };
  const failures = [];
  for (const [provider, value] of Object.entries(sync)) {
    // 瀏覽鍵重建失敗不影響目錄資料，只看各資料來源的同步錯誤。
    if (provider === 'browseKeys' || provider === 'browseKeysIp2') continue;
    if (value?.error) failures.push(`${provider}: ${value.error}`);
  }
  return failures.length ? { status: 'failed', error: failures.join('; ').slice(0, 300) } : { status: 'completed' };
}

export async function runCatalogSync({ db, env = process.env, log = console, startedAt = new Date().toISOString(), sync = syncCatalog }) {
  // Actions 的 concurrency 讓目錄同步不會重疊，所以開始時還在 running 的目錄同步紀錄一定是被砍掉的上一輪；不關掉它，那個來源要 6 小時後才會再同步。
  await closeInterruptedCatalogRuns(db, startedAt).catch(error => log.warn('closing interrupted catalog runs failed', error?.message));
  const maxAgeHours = Math.max(1, Number(env.CATALOG_SYNC_MAX_AGE_HOURS) || 72);
  const needed = await catalogProvidersNeedingSync(db, maxAgeHours, { includeTcgdexTw: env.TCGDEX_TW_SYNC === 'true' });
  const secondDbReady = Boolean(env.SUPABASE2_URL && env.SUPABASE2_SERVICE_KEY) && env.SECOND_DB_ENABLED !== 'false';
  // 搬資料期間暫停某些來源（repo 變數 CATALOG_SYNC_PAUSE，例如 yugioh,yugiohJp），見 docs/YUGIOH_TO_IP2_PLAN.md 第 3 步。
  const paused = pausedProviders(env);
  const providers = withoutSecondDbProviders(filterAllowedCatalogProviders(needed), secondDbReady).filter(provider => !paused.has(provider)), blocked = needed.filter(provider => !providers.includes(provider));
  if (blocked.length) log.warn('catalog sync skipped (source policy, second DB or CATALOG_SYNC_PAUSE)', blocked.join(','));
  const result = { providers, sync: null, browseKeys: null, images: null };
  if (providers.length) { log.log('starting catalog sync', providers.join(',')); result.sync = await sync(db, { providers }); }
  result.browseKeys = await refreshBrowseKeys(db);
  if (env.CARD_IMAGE_CACHE_ON_START !== 'false' && providers.includes('yugioh')) result.images = await runYugiohImages({ db, env });
  return Object.assign(result, catalogSyncStatus(result.sync));
}

export const pausedProviders = env => new Set(String(env.CATALOG_SYNC_PAUSE || '').split(',').map(item => item.trim()).filter(Boolean));

export async function runYugiohImages({ db, env = process.env }) {
  if (pausedProviders(env).has('yugioh')) return { status: 'paused', note: 'CATALOG_SYNC_PAUSE 含 yugioh' };
  if (!imageCollectionAllowed('yugioh')) return { status: 'disabled', note: '來源政策尚未允許保存遊戲王卡圖' };
  if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) return { status: 'not-configured', note: '沒有 CF_ACCOUNT_ID／CF_API_TOKEN，不存遊戲王卡圖' };
  return cacheYugiohImages(db, { limit: Number(env.CARD_IMAGE_CACHE_LIMIT || 15000), concurrency: Number(env.CARD_IMAGE_CACHE_CONCURRENCY || 4) });
}

// Render 時期補圖靠記憶體記「上次補圖」每 7 天一次；Actions 每次都是新程序，改成每週一（UTC）才補圖，其他天整份額度拿來抓價。
// shortcut: 週一補圖若被額度打斷，要等下週一才接著補；缺圖多到一天補不完時再改成把上次補圖時間存進資料庫。
export const tcgapiImagesDue = (date = new Date()) => date.getUTCDay() === 1;

export async function runSnapshotJob({ db, env = process.env, budgetMinutes = 300, now = Date.now, log = console, run = runPriceSnapshot }) {
  const plan = await planNextSnapshotRun(db, { now });
  if (plan.action !== 'run') return { status: plan.action, waitMinutes: Math.round((plan.waitMs || 0) / 60000) };
  return run({ db, env, log, now, cursor: plan.cursor ?? null, resumedFrom: plan.resumedFrom ?? null, deadline: now() + budgetMinutes * 60000 });
}

// 快照被 5 小時上限切斷時，workflow 立刻自己再排一次（GitHub 常略過排程，靠排程要一天才續跑一次，一輪永遠跑不完）。
export const snapshotShouldContinue = result => result?.status === 'failed' && result?.error === 'TIME_BUDGET';

const FAILED = new Set(['failed']);
async function main(argv = process.argv.slice(2), env = process.env) {
  const [job] = argv, budgetArg = argv.find(arg => arg.startsWith('--budget-minutes='));
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_URL / SUPABASE_SERVICE_KEY 未設定');
  const db = createDb(env);
  let result;
  if (job === 'catalog-sync') result = await runCatalogSync({ db, env });
  else if (job === 'price-snapshot') result = await runSnapshotJob({ db, env, budgetMinutes: Number(budgetArg?.split('=')[1]) || 300 });
  else if (job === 'price-archive') result = env.PRICE_ARCHIVE_ENABLED === 'false' ? { status: 'disabled' } : await runPriceArchive({ db, storage: createArchiveStorage({ baseUrl: env.SUPABASE_URL, key: env.SUPABASE_SERVICE_KEY }) });
  // 營利後不能再用限非商業的 TCG API（PRODUCT_PLAN 規則）。
  else if (job === 'tcgapi-pricing' && String(env.MONETIZATION || '').trim().toLowerCase() === 'on') result = { status: 'disabled', note: 'MONETIZATION=on，TCG API 限非商業，略過' };
  else if (job === 'tcgapi-pricing') result = env.TCGAPI_KEY ? await createTcgapiPricing({ apiKey: env.TCGAPI_KEY, db, lastImageRun: tcgapiImagesDue() ? 0 : Date.now() }).runOnce() : { status: 'not-configured', note: '沒有設定 TCGAPI_KEY，略過' };
  else if (job === 'tcgcsv-pricing') {
    const runRows = await db('/catalog_sync_runs', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify([{ provider: 'tcgcsv-pricing', scope: `daily-${new Date().toISOString().slice(0, 10)}`, status: 'running' }]) }).catch(() => null);
    const runId = runRows?.[0]?.id;
    try {
      result = await runTcgcsvPricing({ db, log: console });
      // 日版價格先寫完，再更新英文卡其他版本的價格（ADR 0075）；資料庫太滿而暫停時兩個都不寫。
      if (result.status === 'completed') result.otherVersions = await refreshVersionPrices({ db, log: console });
      if (runId) await db(`/catalog_sync_runs?id=eq.${runId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: result.status === 'failed' ? 'failed' : 'completed', rows_seen: result.matched || 0, rows_written: result.written || 0, error: result.error || null, finished_at: new Date().toISOString() }) }).catch(() => {});
    } catch (error) {
      if (runId) await db(`/catalog_sync_runs?id=eq.${runId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status: 'failed', error: String(error?.message || error).slice(0, 1000), finished_at: new Date().toISOString() }) }).catch(() => {});
      throw error;
    }
  }
  else if (job === 'yugioh-images') result = await runYugiohImages({ db, env });
  else if (job === 'official-jp-images') result = await runOfficialJpImages({ db });
  else if (job === 'price-health') {
    result = await runPriceHealth({ db });
    if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, result.markdown);
    delete result.markdown;
  }
  else throw new Error(`未知的工作：${job || '(空白)'}；可用 catalog-sync、price-snapshot、price-archive、tcgapi-pricing、tcgcsv-pricing、yugioh-images、official-jp-images、price-health`);
  console.log(job, JSON.stringify(result));
  if (job === 'price-snapshot' && snapshotShouldContinue(result) && env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, 'continue=true\n');
  // 快照時間到（TIME_BUDGET）是正常的分段，不算失敗；其他 failed 讓 Actions 顯示紅燈。
  if (FAILED.has(result?.status) && result?.error !== 'TIME_BUDGET') process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error?.message || error); process.exitCode = 1; });
