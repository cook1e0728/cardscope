// 依序開常看的卡牆第一頁，讓 Worker 更新 KV（見 providers/read-api.mjs 的 browseKvFirst）。一次一個，不給資料庫壓力。
const BASE = process.env.WARM_BASE_URL || 'https://cardseektcg.com';
const wall = (game, region, sort, limit = '48') => `/api/cards?${new URLSearchParams({ game, limit, offset: '0', region, rarity: 'all', sort })}`;
const PATHS = [
  '/api/hot-cards',
  '/api/price-movers',
  ...['JP', 'TW', 'US'].flatMap(region => [wall('pokemon', region, 'number-asc'), wall('pokemon', region, 'rarity-desc')]),
  wall('pokemon', 'JP', 'price-desc'),
  wall('yugioh', 'JP', 'number-asc'),
  wall('onepiece', 'JP', 'number-asc'),
  wall('pokemon', 'all', 'rarity-desc', '40'),
  wall('yugioh', 'all', 'rarity-desc', '40')
];

let failed = 0;
for (const path of PATHS) {
  const started = performance.now();
  try {
    const res = await fetch(BASE + path, { headers: { 'user-agent': 'Mozilla/5.0 (CardSeek warm-up)', 'sec-fetch-dest': 'empty' }, signal: AbortSignal.timeout(30000) });
    await res.arrayBuffer();
    if (!res.ok) failed++;
    console.log(res.status, `${Math.round(performance.now() - started)}ms`, path);
  } catch (error) {
    failed++;
    console.log('ERR', error?.message || error, path);
  }
}
if (failed === PATHS.length) process.exitCode = 1; // 全部失敗才算錯，單頁偶爾逾時下一輪再補
