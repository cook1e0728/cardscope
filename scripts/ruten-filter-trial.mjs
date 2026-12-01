// 露天搜尋結果過濾試驗：只讀標題、價格、連結，不存資料庫、不上網站。
// 用法：node scripts/ruten-filter-trial.mjs cards.json > out.json（cards.json 是 [{game,zh,num,rarity,code}]）
// shortcut: 用露天前端的搜尋 API（rtapi），沒有授權也沒有文件；只供小量試驗，要上線得先取得授權。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { filterListings } from '../providers/ruten-filter.mjs';

const SEARCH = 'https://rtapi.ruten.com.tw/api/search/v3/index.php/core/prod';
const DETAIL = 'https://rtapi.ruten.com.tw/api/prod/v2/index.php/prod';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = async url => { const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' }, signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`${r.status} ${url}`); return r.json(); };

async function search(card) {
  const find = async q => (await get(`${SEARCH}?${new URLSearchParams({ q, type: 'direct', sort: 'rnk/dc', offset: '1', limit: '30' })}`)).Rows?.map(r => r.Id) ?? [];
  let q = `${card.zh} ${card.num}`, ids = await find(q);
  // 中文名寫法不一（・、空白）會搜不到；有連字號的卡號本身夠獨特，改用卡號重搜。
  if (!ids.length && card.num.includes('-')) { await sleep(2000); q = card.num; ids = await find(q); }
  if (!ids.length) return { q, listings: [] };
  await sleep(2000);
  const items = await get(`${DETAIL}?id=${ids.join(',')}`);
  return { q, listings: items.map(i => ({ title: i.ProdName, price: Number(i.PriceRange?.[0]), url: `https://www.ruten.com.tw/item/show?${i.ProdId}` })) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cards = JSON.parse(readFileSync(process.argv[2], 'utf8')), out = [];
  for (const card of cards) {
    try {
      const { q, listings } = await search(card);
      out.push({ card, q, listings, ...filterListings(listings, card) });
    } catch (e) { out.push({ card, error: String(e.message) }); }
    await sleep(2000);
  }
  console.log(JSON.stringify(out, null, 1));
}
