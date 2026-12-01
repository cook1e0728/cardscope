// 露天搜尋結果過濾試驗：只讀標題、價格、連結，不存資料庫、不上網站。
// 用法：node scripts/ruten-filter-trial.mjs cards.json > out.json（cards.json 是 [{game,zh,num,rarity,code}]）
// shortcut: 用露天前端的搜尋 API（rtapi），沒有授權也沒有文件；只供小量試驗，要上線得先取得授權。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SEARCH = 'https://rtapi.ruten.com.tw/api/search/v3/index.php/core/prod';
const DETAIL = 'https://rtapi.ruten.com.tw/api/prod/v2/index.php/prod';
const NOT_SINGLE = /卡套|卡磚|卡冊|福袋|自製|空盒|預購|收購|整盒|一套|補充包|卡包|未拆|原盒|禮盒|組合|收納|盲抽|抽卡|隨機|代購|DIY|卡墊|牌墊/;
const GRADED = /(?<![A-Za-z])(PSA|BGS|CGC|ARS|SGC|TAG|PCG)\s*[金銀黑白]?\s*\d|評級|鑑定/i;
// 異圖／平行卡是另一個版本；寶可夢普卡的球閃、能量閃、鏡面閃也是。
const ALT_ART = /異圖|異畫|平行|parallel|alt\s*art|SPC|special card|SP卡|漫畫|manga|周年異|週年異|旗閃|特殊閃|★|(?<=[A-Z])星/i;
const REVERSE_HOLO = /球閃|能量閃|鏡面閃|鏡閃|屬性閃|閃卡/;
// 七龍珠卡號（SB01-057）也會出現在別的商品；標題要有遊戲名或卡名。
const DB_GAME = /龍珠|dragon\s*ball|融合|fusion|DBFW/i;
const JP_ONLY = /日版|日文|日本正版/, ZH = /中文|繁中|台版/;
// 寶可夢系列代號（S10b、SV11W、M2a、MC、SVM…），後面可接 F 等規則標記。
const POKEMON_SET = /(?<![A-Za-z0-9])(s\d{1,2}[a-z]?|sv\d{1,2}[a-z]?|m\d{1,2}[a-z]?|mc|svm|sm\d{1,2}[a-z]?)f?(?![A-Za-z0-9])/gi;
const RARITIES = ['SAR', 'SSR', 'CHR', 'CSR', 'MUR', 'BWR', 'SR', 'UR', 'AR', 'RRR', 'RR', 'PR', 'SEC', 'SP', 'R', 'UC', 'C'];

const norm = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s・·.\-]/g, '');
// 前後不能接英數，避免 M1L、SV11W 之類的系列代號被當稀有度。
const rarityTokens = title => RARITIES.filter(r => new RegExp(`(?<![A-Za-z0-9])${r}(?![A-Za-z0-9])`, 'i').test(title));
// 三個以上不同卡號（不含分母）就是合售。
const isMulti = title => new Set([...title.matchAll(/(?<![\d/])(\d{3})(?![\d])/g)].map(m => m[1])).size >= 3;
const numberRe = card => card.game === 'pokemon'
  ? new RegExp(`(?<![0-9])0*${Number(card.num)}(?![0-9])`)
  : new RegExp(`(?<![A-Za-z0-9])${card.num.replace('-', '[\\s-]?')}(?![0-9])`, 'i');

// 回傳 {kind:'raw'|'graded'|null, why}
export function classify(listing, card) {
  const t = listing.title;
  if (!numberRe(card).test(t)) return { kind: null, why: 'no-number' };
  // 寶可夢卡號只有數字，另需中文名（去掉 ex 等字尾也算）或系列代號才算這張卡。
  if (card.game === 'pokemon' && !(norm(t).includes(norm(card.zh).replace(/ex$/, '')) || norm(t).includes(norm(card.code)))) return { kind: null, why: 'no-name' };
  if (card.game === 'dragonball-fw' && !DB_GAME.test(t) && !norm(t).includes(norm(card.zh))) return { kind: null, why: 'no-name' };
  if (NOT_SINGLE.test(t) || isMulti(t) || /[二三四2-4]張一組/.test(t)) return { kind: null, why: 'not-single' };
  if (card.game === 'pokemon') {
    // 寶可夢卡號各系列重複：標題寫了別的系列、或分母和本系列不同，就是別張卡。
    const sets = [...t.matchAll(POKEMON_SET)].map(m => norm(m[1]));
    if ((sets.length && !sets.includes(norm(card.code))) || /promo|\/\s*S-?P(?![A-Za-z])/i.test(t)) return { kind: null, why: 'other-set' };
    const total = new RegExp(`(?<![0-9])0*${Number(card.num)}\\s*/\\s*0*(\\d{2,3})(?![0-9])`).exec(t)?.[1];
    if (total && card.totals?.length && !card.totals.includes(Number(total))) return { kind: null, why: 'other-set' };
  }
  if (!/\p{Script=Han}/u.test(t)) return { kind: null, why: 'foreign-title' };
  if (card.region === 'TW' && JP_ONLY.test(t) && !ZH.test(t)) return { kind: null, why: 'language' };
  const want = String(card.rarity || '').toUpperCase().replace(/[^A-Z]/g, ''), seen = rarityTokens(t);
  if (RARITIES.includes(want) && seen.length && !seen.includes(want)) return { kind: null, why: `rarity:${seen.join('/')}` };
  if (want !== 'SP' && ALT_ART.test(t)) return { kind: null, why: 'alt-art' };
  if (card.game === 'pokemon' && ['', 'NONE', 'C', 'U', 'UC'].includes(want) && REVERSE_HOLO.test(t)) return { kind: null, why: 'reverse-holo' };
  return { kind: GRADED.test(t) ? 'graded' : 'raw', why: 'ok' };
}

// 本系列分母：從標題有本系列代號的掛牌學，取最常見的一個（資料庫沒存分母）。
export function learnTotals(listings, card) {
  if (card.game !== 'pokemon') return [];
  const count = {}, re = new RegExp(`(?<![0-9])0*${Number(card.num)}\\s*/\\s*0*(\\d{2,3})(?![0-9])`);
  for (const { title } of listings) {
    const sets = [...title.matchAll(POKEMON_SET)].map(m => norm(m[1])), total = re.exec(title)?.[1];
    if (total && sets.includes(norm(card.code))) count[Number(total)] = (count[Number(total)] || 0) + 1;
  }
  const best = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
  return best ? [Number(best[0])] : [];
}

// 價格離群：低於中位數 1/5 或高於 5 倍、或 ≤ 1 元。
export function dropOutliers(rows) {
  const prices = rows.map(r => r.price).sort((a, b) => a - b), mid = prices[Math.floor(prices.length / 2)] ?? 0;
  return rows.map(r => ({ ...r, outlier: r.price <= 1 || (prices.length >= 3 && (r.price < mid / 5 || r.price > mid * 5)) }));
}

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

// 四層過濾後分成裸卡（含離群標記）、鑑定卡、排除。
export function filterListings(listings, input) {
  const card = { ...input, totals: learnTotals(listings, input) }, tagged = listings.map(l => ({ ...l, ...classify(l, card) }));
  return { raw: dropOutliers(tagged.filter(l => l.kind === 'raw')), graded: tagged.filter(l => l.kind === 'graded'), dropped: tagged.filter(l => !l.kind) };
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
