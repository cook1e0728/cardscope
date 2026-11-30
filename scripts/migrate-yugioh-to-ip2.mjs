#!/usr/bin/env node
// 遊戲王目錄資料 主庫 → 二庫（docs/YUGIOH_TO_IP2_PLAN.md 第 4 步）。預設只讀、只報筆數；加 --apply 才寫二庫。
//   讀主庫：Management API SQL（SUPABASE_ACCESS_TOKEN，主庫組織）；寫二庫：PostgREST（SUPABASE2_URL、SUPABASE2_SERVICE_KEY）。
//   tcg_printings、card_images 的 id 是各庫自己的 identity，不帶 id，改用自然鍵 upsert（2026-11-30 實測主庫遊戲王這些鍵沒有空值、沒有重複），可重跑。
import { pathToFileURL } from 'node:url';

const GAME = 'yugioh';
const PAGE = 1000;
const BATCH = 500;
// 依外鍵順序；skip = 二庫自己產生的欄位（generated／identity）
export const TABLES = [
  { table: 'tcg_games', where: `id = '${GAME}'`, key: 'id', conflict: 'id' },
  { table: 'tcg_rarities', where: `game_id = '${GAME}'`, key: 'rarity_code', conflict: 'game_id,rarity_code' },
  { table: 'tcg_series', where: `game_id = '${GAME}'`, key: 'id', conflict: 'id' },
  { table: 'tcg_products', where: `game_id = '${GAME}'`, key: 'id', conflict: 'id' },
  { table: 'tcg_canonical_cards', where: `game_id = '${GAME}'`, key: 'id', conflict: 'id' },
  { table: 'tcg_cards', where: `game_id = '${GAME}'`, key: 'id', conflict: 'id', skip: ['search_names'] },
  { table: 'tcg_printings', where: `card_id like '${GAME}-%'`, key: 'id', filter: `card_id=like.${GAME}-*`, conflict: 'source,provider_id', skip: ['id'] },
  { table: 'card_images', where: `card_id like '${GAME}-%'`, key: 'id', filter: `card_id=like.${GAME}-*`, conflict: 'card_id,source,image_url', skip: ['id'] }
];
// 二庫 PostgREST 篩選式（與上面 where 對應），用來數筆數
export const ip2Filter = t => t.filter || (t.table === 'tcg_games' ? `id=eq.${GAME}` : `game_id=eq.${GAME}`);

export function stripColumns(rows, skip = []) {
  return rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !skip.includes(k))));
}

function env(name) {
  const v = process.env[name];
  if (!v) throw new Error(`缺環境變數 ${name}`);
  return v;
}

// 暫時性錯誤（429、5xx、逾時）重試 4 次，間隔 2、4、8、16 秒。
async function withRetry(label, fn) {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); } catch (error) {
      if (attempt >= 4 || !/HTTP (429|5\d\d)|TimeoutError|aborted|fetch failed/i.test(`${error?.name} ${error?.message}`)) throw error;
      console.error(`${label} 重試 ${attempt + 1}：${error.message}`);
      await new Promise(resolve => setTimeout(resolve, 2000 * 2 ** attempt));
    }
  }
}

const mainSql = (ref, query) => withRetry('主庫查詢', async () => {
  const r = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('SUPABASE_ACCESS_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(60000)
  });
  if (!r.ok) throw new Error(`主庫查詢 HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return r.json();
});

function ip2(path, init = {}) {
  const base = env('SUPABASE2_URL').replace(/\/+$/, '');
  const key = env('SUPABASE2_SERVICE_KEY');
  return fetch(`${base}/rest/v1${path}`, { signal: AbortSignal.timeout(60000), ...init, headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...init.headers } });
}

async function ip2Count(t) {
  const r = await ip2(`/${t.table}?${ip2Filter(t)}&select=*`, { method: 'HEAD', headers: { Prefer: 'count=exact', Range: '0-0' } });
  const total = (r.headers.get('content-range') || '').split('/')[1];
  if (![200, 206, 416].includes(r.status) || !/^\d+$/.test(total || '')) throw new Error(`二庫筆數 ${t.table} HTTP ${r.status}（content-range: ${r.headers.get('content-range')}）`);
  return Number(total);
}

async function mainCount(ref, t) {
  const [row] = await mainSql(ref, `select count(*)::int n from public.${t.table} where ${t.where}`);
  return row.n;
}

async function* mainPages(ref, t) {
  let last = null;
  for (;;) {
    const after = last === null ? '' : ` and ${t.key} > ${typeof last === 'number' ? last : `'${String(last).replace(/'/g, "''")}'`}`;
    const [row] = await mainSql(ref, `select coalesce(json_agg(x order by x.${t.key}), '[]') r from (select * from public.${t.table} where ${t.where}${after} order by ${t.key} limit ${PAGE}) x`);
    const rows = row.r;
    if (!rows.length) return;
    yield rows;
    last = rows[rows.length - 1][t.key];
    if (rows.length < PAGE) return;
  }
}

const writeBatch = (t, rows) => withRetry(`二庫寫入 ${t.table}`, async () => {
  const r = await ip2(`/${t.table}?on_conflict=${t.conflict}`, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows) });
  if (!r.ok) throw new Error(`二庫寫入 ${t.table} HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`);
});

export async function migrate({ apply = false, only = null, mainRef, log = console.log } = {}) {
  const report = [];
  for (const t of TABLES) {
    if (only && !only.includes(t.table)) continue;
    const before = { main: await mainCount(mainRef, t), ip2: await ip2Count(t) };
    let copied = 0;
    if (apply) {
      for await (const page of mainPages(mainRef, t)) {
        const rows = stripColumns(page, t.skip);
        for (let i = 0; i < rows.length; i += BATCH) await writeBatch(t, rows.slice(i, i + BATCH));
        copied += rows.length;
        log(`  ${t.table}: ${copied}/${before.main}`);
      }
    }
    const after = apply ? await ip2Count(t) : before.ip2;
    const line = { table: t.table, main: before.main, ip2Before: before.ip2, copied, ip2After: after, ok: !apply || after === before.main };
    report.push(line);
    log(JSON.stringify(line));
  }
  return report;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const onlyArg = args.find(a => a.startsWith('--only='));
  const refArg = args.find(a => a.startsWith('--main-ref='));
  const mainRef = refArg ? refArg.split('=')[1] : (process.env.SUPABASE_URL || '').match(/https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1];
  if (!mainRef) throw new Error('需要 --main-ref=<ref> 或 SUPABASE_URL');
  const report = await migrate({ apply, mainRef, only: onlyArg ? onlyArg.split('=')[1].split(',') : null });
  if (report.some(r => !r.ok)) { console.error('筆數不符，請檢查'); process.exit(1); }
  console.log(apply ? '完成，筆數一致' : '只讀模式（加 --apply 才寫入二庫）');
}
