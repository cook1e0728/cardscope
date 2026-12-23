// 輕量量測正式站速度：每組 3 個不同網址，各打 1 次冷（邊緣快取多半沒有）＋2 次熱，每組最多 9 次請求。
// 用法：node scripts/measure-speed.mjs [--base https://cardseektcg.com] [--only 組名片段] [--out 檔案.json]
import { writeFileSync } from 'node:fs';

const arg = (name, fallback = '') => { const i = process.argv.indexOf(name); return i === -1 ? fallback : process.argv[i + 1]; };
const base = arg('--base', 'https://cardseektcg.com');
const only = arg('--only');

const page = (params) => `/api/cards?${new URLSearchParams({ limit: '60', offset: '0', region: 'all', rarity: 'all', sort: 'number-asc', ...params })}`;
const search = (q, more = {}) => `/api/search?${new URLSearchParams({ q, region: 'ALL', limit: '60', offset: '0', ...more })}`;
const cards = ['pokemon-tcgdex-ja-m6a-001', 'pokemon-tcgdex-ja-mc-766', 'pokemon-tcgdex-ja-sv8-132'];

const GROUPS = {
  '首頁 HTML': ['/', '/?game=pokemon', '/?view=market'],
  '目錄 catalog': ['/api/catalog', '/api/products', '/api/catalog/coverage'],
  '首頁區塊': ['/api/hot-cards', '/api/price-movers', '/api/market-events', '/api/pack-prizes', '/api/series-hits', '/api/snkrdunk-prices?main=1'],
  '卡牆 卡號排序': [page({ game: 'pokemon' }), page({ game: 'yugioh' }), page({ game: 'onepiece' })],
  '卡牆 往下捲': [page({ game: 'pokemon', offset: '1260' }), page({ game: 'pokemon', offset: '6000' }), page({ game: 'yugioh', offset: '2400' })],
  '卡牆 稀有度排序': [page({ game: 'pokemon', sort: 'rarity-desc' }), page({ game: 'yugioh', sort: 'rarity-desc' }), page({ game: 'onepiece', sort: 'rarity-desc' })],
  '卡牆 地區篩選': [page({ game: 'pokemon', region: 'JP' }), page({ game: 'pokemon', region: 'TW' }), page({ game: 'pokemon', region: 'US' })],
  '卡牆 價格排序': [page({ game: 'pokemon', sort: 'price-desc' }), page({ game: 'pokemon', sort: 'price-desc', region: 'JP' }), page({ game: 'pokemon', sort: 'price-asc' })],
  '搜尋 中文': [search('噴火龍'), search('皮卡丘'), search('夢幻')],
  '搜尋 日文': [search('リザードン'), search('ピカチュウ'), search('ミュウツー')],
  '搜尋 英文': [search('charizard'), search('umbreon'), search('gengar')],
  '搜尋 卡號': [search('201/165'), search('OP01-001'), search('025/165')],
  '搜尋 建議': [search('伊布', { fields: 'suggest', limit: '6' }), search('mewtwo', { fields: 'suggest', limit: '6' }), search('路卡利歐', { fields: 'suggest', limit: '6' })],
  '卡片頁 HTML': cards.map(id => `/?card=${id}`),
  '卡片 詳細': cards.map(id => `/api/cards/${id}`),
  '卡片 價格': cards.map(id => `/api/cards/${id}/market`),
  '卡片 相關': cards.map(id => `/api/cards/${id}/related`),
  '卡片 走勢': cards.map(id => `/api/cards/${id}/price-history`),
  '行情 鞋店排行': ['/api/snkrdunk-prices?rank=1']
};

async function hit(path) {
  const started = performance.now();
  try {
    const res = await fetch(base + path, { headers: { 'user-agent': 'Mozilla/5.0 (speed check)', 'sec-fetch-dest': 'empty' } });
    const ttfb = performance.now() - started;
    const body = await res.arrayBuffer();
    return { status: res.status, ttfb: Math.round(ttfb), total: Math.round(performance.now() - started), kb: Math.round(body.byteLength / 1024), timing: res.headers.get('server-timing') || '', stale: res.headers.get('x-cardseek-stale') || '' };
  } catch (error) {
    return { status: 0, ttfb: null, total: Math.round(performance.now() - started), kb: 0, timing: String(error?.message || error), stale: '' };
  }
}

const median = list => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const rows = [];
await hit('/api/health'); // 先把連線建好，不算 TLS 時間
for (const [name, paths] of Object.entries(GROUPS)) {
  if (only && !name.includes(only)) continue;
  const cold = [], warm = [];
  for (const path of paths) {
    for (let i = 0; i < 3; i++) {
      const r = await hit(path);
      rows.push({ name, path, run: i ? 'warm' : 'cold', ...r });
      (i ? warm : cold).push(r.total);
      if (!i) console.log(`    ${r.status} ${String(r.total).padStart(6)}ms ${String(r.kb).padStart(5)}KB ${decodeURIComponent(path)} ${r.timing}`);
    }
  }
  console.log(`${name}｜冷 中位 ${median(cold)} 最慢 ${Math.max(...cold)}｜熱 中位 ${median(warm)} 最慢 ${Math.max(...warm)}`);
}
if (arg('--out')) writeFileSync(arg('--out'), JSON.stringify({ base, at: new Date().toISOString(), rows }, null, 1));
