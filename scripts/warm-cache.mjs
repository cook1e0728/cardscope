// 依序開常看的卡牆第一頁，讓 Worker 更新 KV（見 providers/read-api.mjs 的 browseKvFirst）。一次一個，不給資料庫壓力。
import { pathToFileURL } from 'node:url';

const BASE = process.env.WARM_BASE_URL || 'https://cardseektcg.com';
const wall = (game, region, sort, limit = '48') => `/api/cards?${new URLSearchParams({ game, limit, offset: '0', region, rarity: 'all', sort })}`;
const PATHS = [
  '/api/hot-cards',
  '/api/price-movers',
  ...['JP', 'TW', 'US'].flatMap(region => [wall('pokemon', region, 'release-desc'), wall('pokemon', region, 'rarity-desc')]),
  wall('pokemon', 'JP', 'price-desc'),
  wall('yugioh', 'JP', 'release-desc'),
  wall('onepiece', 'TW', 'number-asc'),
  wall('pokemon', 'all', 'rarity-desc', '40'),
  wall('yugioh', 'all', 'rarity-desc', '40')
];

// GitHub 排程常晚好幾小時才跑，避不避得開只能執行時再看：台灣 03:50～06:00 是資料庫維護與鞋店更新，不開。
export const inQuietHours = (at = Date.now()) => {
  const minute = Math.floor((at + 8 * 3600000) / 60000) % 1440;
  return minute >= 230 && minute < 360;
};

async function main() {
  if (inQuietHours()) return console.log('台灣 03:50～06:00 不預熱，這次跳過');
  let failed = 0;
  for (const path of PATHS) {
    const started = performance.now();
    try {
      const res = await fetch(BASE + path, { headers: { 'user-agent': 'Mozilla/5.0 (CardSeek warm-up)', 'sec-fetch-dest': 'empty' }, signal: AbortSignal.timeout(30000) });
      await res.arrayBuffer();
      const stale = res.headers.has('x-cardseek-stale'); // 資料庫失敗、改回上一份
      if (!res.ok || stale) failed++;
      console.log(res.status, stale ? '舊資料' : '', `${Math.round(performance.now() - started)}ms`, path);
    } catch (error) {
      failed++;
      console.log('ERR', error?.message || error, path);
    }
  }
  if (failed > PATHS.length / 2) process.exitCode = 1; // 單頁偶爾逾時下一輪再補，過半失敗才算錯
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
