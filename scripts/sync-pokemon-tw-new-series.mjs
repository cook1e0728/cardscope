// 台版寶可夢新彈自動偵測與匯入（站長 12-20：波導探求者 M7 開賣兩週沒進站，「需要避免同樣的問題再次發生」）。
// 台灣官方卡片搜尋首頁列出最新的商品（代號、名稱、發售日）。跟資料庫的台版系列比對，缺的就照 ADR 0015 的閘門匯入：
// 稀有度清單（限該系列）、系列清單、每張卡詳細頁 → buildOfficialTwSeriesPlans → gated SQL（預跑結果不符就整批回滾）。
// 匯入後順便補日文／英文名（fill-pokemon-tw-ja-en-names.mjs）。官方請求一次一個、間隔 1.5 秒。
// 用法：node scripts/sync-pokemon-tw-new-series.mjs            只列出缺的系列（有缺時 exit 2，給排程開 issue）
//       node scripts/sync-pokemon-tw-new-series.mjs --import   匯入全部缺的系列（需要 .env.local 的 SUPABASE_ACCESS_TOKEN）
//       node scripts/sync-pokemon-tw-new-series.mjs --import M7
//       node scripts/sync-pokemon-tw-new-series.mjs --images M7   只補卡圖連結（ADR 0031，匯入時也會自動做）
import { execFileSync } from 'node:child_process';
import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { OFFICIAL_TW_ORIGIN, OFFICIAL_TW_RARITY_FILTERS, officialTwDetailUrl, officialTwListUrl, parseOfficialTwDetail, parseOfficialTwList } from '../providers/pokemon-tw-official.mjs';
import { buildOfficialTwSeriesPlans } from '../providers/pokemon-tw-official-series-plan.mjs';
import { buildOfficialJpSeriesSql } from '../providers/pokemon-jp-official-series-plan.mjs';
import { buildTwCardImageSql, planTwOfficialCardImages, twCardImageBatches } from '../providers/pokemon-tw-card-images-plan.mjs';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const FILL_NAMES = fileURLToPath(new URL('./fill-pokemon-tw-ja-en-names.mjs', import.meta.url));
// 特典卡（M-P、SV-P…）不是一般卡表，另有流程
const isPromo = code => /-P$/i.test(code);
const GAP_MS = 1500;

// <a class="expansionLink" href="...expansionCodes=M7"> … <h3 class="expansionTitle">擴充包「波導探求者」</h3> … <time datetime="12-04-2026">
export function parseExpansionList(html) {
  return String(html).split('class="expansionLink"').slice(1).map(block => {
    const code = decodeURIComponent(block.match(/expansionCodes=([^"&]+)/)?.[1] || '');
    const label = block.match(/class="expansionTitle">([\s\S]*?)<\/h3>/)?.[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() || null;
    const [, mm, dd, yyyy] = block.match(/datetime="(\d{2})-(\d{2})-(\d{4})"/) || [];
    return { code, label, releaseDate: yyyy ? `${yyyy}-${mm}-${dd}` : null };
  }).filter(row => row.code);
}

// 擴充包「波導探求者」→ 波導探求者；牌組類前綴保留（與 build-pokemon-tw-official-series-plan.mjs 同規則）
export const seriesNameFromLabel = label => String(label || '').replace(/^(?:擴充包|強化擴充包|高級擴充包)\s*/, '').replace(/\s*[「」]\s*/g, ' ').replace(/\s+/g, ' ').trim();

export const missingSeries = (list, dbCodes) => {
  const have = new Set([...dbCodes].map(code => String(code).toUpperCase()));
  const seen = new Set();
  return list.filter(row => { const code = row.code.toUpperCase(); if (isPromo(code) || have.has(code) || seen.has(code)) return false; seen.add(code); return true; });
};

let lastRequest = 0, requests = 0;
async function politeGet(url) {
  const wait = lastRequest + GAP_MS - Date.now();
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
  lastRequest = Date.now(); requests++;
  const response = await fetch(url, { headers: { 'User-Agent': 'CardSeek/1.0 (+https://cardseektcg.com; new-set check, low rate)', Accept: 'text/html' }, signal: AbortSignal.timeout(60000) });
  if (response.status !== 200) throw new Error(`OFFICIAL_TW_HTTP_${response.status} ${url}`);
  return response.text();
}

async function collectList(urlFor) {
  const pages = {};
  for (let page = 1, total = 1; page <= total; page++) {
    const parsed = parseOfficialTwList(await politeGet(urlFor(page)));
    total = parsed.totalPages;
    pages[page] = parsed.detailIds;
    if (!parsed.detailIds.length) break;
  }
  return { pages, complete: true };
}

// 台版系列代號：正式機用 REST（排程只有 service key），本機用 run-sql
async function databaseCodes() {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_KEY: key } = process.env;
  if (url && key) {
    const res = await fetch(`${url}/rest/v1/tcg_series?select=provider_id&or=(id.like.pokemon-official-tw-*,id.like.pokemon-tcgdex-tw-*)&limit=5000`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!res.ok) throw new Error(`SUPABASE_HTTP_${res.status}`);
    const rows = await res.json();
    return rows.map(row => row.provider_id);
  }
  return sql(`select coalesce(provider_id, '') provider_id, upper(regexp_replace(id, '^pokemon-(official|tcgdex)-tw-', '')) code from tcg_series where game_id = 'pokemon' and id ~ '^pokemon-(official|tcgdex)-tw-'`).flatMap(row => [row.provider_id, row.code]);
}

function sql(query, file = false) {
  let path;
  try {
    if (file) { path = join(mkdtempSync(join(tmpdir(), 'twsync-')), 'q.sql'); writeFileSync(path, query); }
    return JSON.parse(execFileSync('node', [RUN_SQL, ...(file ? [path] : ['--read-only', '-e', query])], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }));
  } finally { if (path) unlinkSync(path); }
}

// 新卡掛台灣官方卡圖外連（ADR 0031）：用卡上的官方詳細頁 ID，同號多版本的不猜
async function addImages(code, cache = { seriesLists: {}, details: {} }) {
  const seriesId = `pokemon-official-tw-${code.toLowerCase()}`;
  const cards = sql(`select c.id card_id, '${code.replace(/'/g, '')}' code, c.official_card_number num, c.name_zh, c.metadata->'officialDetailIds' ids
    from tcg_cards c where c.series_id = '${seriesId.replace(/'/g, '')}' and not exists (select 1 from card_images ci where ci.card_id = c.id and coalesce(ci.rights_note, '') not like '%stand-in:%')`);
  const { matched, unmatched } = planTwOfficialCardImages({ cards, allCards: cards, cache });
  twCardImageBatches(matched).forEach((rows, i) => sql(buildTwCardImageSql(rows, `${code}-img-${i + 1}`).write, true));
  console.log(`${code} images: +${matched.length}${unmatched.length ? `, skipped ${unmatched.length}` : ''}`);
}

async function importSeries({ code, label, releaseDate }) {
  const cache = { rarityLists: {}, seriesLists: {}, details: {} };
  for (const value of Object.keys(OFFICIAL_TW_RARITY_FILTERS)) cache.rarityLists[value] = await collectList(page => officialTwListUrl({ seriesCode: code, rarityValue: value, page }));
  cache.seriesLists[code] = await collectList(page => officialTwListUrl({ seriesCode: code, page }));
  const ids = Object.values(cache.seriesLists[code].pages).flat();
  if (!ids.length) return console.log(`${code}: 官方還沒有卡表，略過`);
  // 分頁標記改版時 totalPages 會退成 1：多看下一頁，還有卡就停，不可只匯入第一頁
  const pageCount = Object.keys(cache.seriesLists[code].pages).length;
  if (parseOfficialTwList(await politeGet(officialTwListUrl({ seriesCode: code, page: pageCount + 1 }))).detailIds.some(id => !ids.includes(id))) throw new Error(`OFFICIAL_TW_PAGINATION_CHANGED:${code}`);
  for (const id of ids) cache.details[id] = { ...parseOfficialTwDetail(await politeGet(officialTwDetailUrl(id))), list: code, fetchedAt: new Date().toISOString() };
  const observedAt = Object.values(cache.details).map(d => d.fetchedAt).sort().at(-1);
  const result = buildOfficialTwSeriesPlans({ code, seriesNameZh: seriesNameFromLabel(label), cache, observedAt });
  console.log(JSON.stringify(result.summary));
  if (!result.plans.length || !result.plans[0].cards.length) throw new Error(`TW_IMPORT_NOTHING_ACCEPTED:${code}`); // 全部隔離＝官網格式變了，要紅燈
  for (const plan of result.plans) {
    plan.series.release_date = releaseDate;
    const { gated } = buildOfficialJpSeriesSql(plan, 'github-actions:tw-new-series', 'private.import_pokemon_tw_official_series');
    sql(gated, true);
    console.log(`${code} batch ${plan.batch.index}/${plan.batch.count} imported`);
  }
  await addImages(code, cache);
}

async function main() {
  const args = process.argv.slice(2), doImport = args.includes('--import'), only = args.find(a => !a.startsWith('--'))?.toUpperCase().split(',');
  if (args.includes('--images')) { for (const code of only || []) await addImages(args.find(a => a.toUpperCase() === code) || code); return; }
  const list = parseExpansionList(await politeGet(`${OFFICIAL_TW_ORIGIN}/tw/card-search/`));
  if (!list.length) throw new Error('OFFICIAL_TW_EXPANSION_LIST_EMPTY'); // 官網改版時要紅燈，不可默默當作沒有新彈
  const missing = missingSeries(list, await databaseCodes()).filter(row => !only || only.includes(row.code.toUpperCase()));
  console.log(JSON.stringify({ officialListed: list.length, missing }));
  if (!missing.length) return;
  if (!doImport) { process.exitCode = 2; return; }
  for (const row of missing) await importSeries(row);
  execFileSync('node', [FILL_NAMES, '--apply'], { stdio: 'inherit' });
  console.log(`done: ${requests} official requests`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
