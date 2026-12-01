// 露天 rtapi 沒有授權，這個模組只做純函式過濾，網站上線前要等露天同意。
export const NOT_SINGLE = /卡套|卡磚|卡冊|福袋|自製|空盒|預購|收購|整盒|一套|補充包|卡包|未拆|原盒|禮盒|組合|收納|盲抽|抽卡|隨機|代購|DIY|卡墊|牌墊/;
export const GRADED = /(?<![A-Za-z])(PSA|BGS|CGC|ARS|SGC|TAG|PCG)\s*[金銀黑白]?\s*\d|評級|鑑定/i;
// 異圖／平行卡是另一個版本；寶可夢普卡的球閃、能量閃、鏡面閃也是。
export const ALT_ART = /異圖|異畫|平行|parallel|alt\s*art|SPC|special card|SP卡|漫畫|manga|周年異|週年異|旗閃|特殊閃|★|(?<=[A-Z])星/i;
export const REVERSE_HOLO = /球閃|能量閃|鏡面閃|鏡閃|屬性閃|閃卡/;
// 七龍珠卡號（SB01-057）也會出現在別的商品；標題要有遊戲名或卡名。
export const DB_GAME = /龍珠|dragon\s*ball|融合|fusion|DBFW/i;
export const JP_ONLY = /日版|日文|日本正版/;
export const ZH = /中文|繁中|台版/;
// 寶可夢系列代號（S10b、SV11W、M2a、MC、SVM…），後面可接 F 等規則標記。
export const POKEMON_SET = /(?<![A-Za-z0-9])(s\d{1,2}[a-z]?|sv\d{1,2}[a-z]?|m\d{1,2}[a-z]?|mc|svm|sm\d{1,2}[a-z]?)f?(?![A-Za-z0-9])/gi;
// 航海王預組常重印舊卡號，需排除非本預組的重印卡。
export const ONEPIECE_ST = /(?<![A-Za-z0-9])ST-?\d{1,2}(?![A-Za-z0-9])/gi;
export const RARITIES = ['SAR', 'SSR', 'CHR', 'CSR', 'MUR', 'BWR', 'SR', 'UR', 'AR', 'RRR', 'RR', 'PR', 'SEC', 'SP', 'R', 'UC', 'C'];
// 賣家常用 9999／99999／999999 當缺貨或詢價佔位價。
export const PLACEHOLDER_PRICES = new Set([9999, 99999, 999999]);

const norm = s => String(s ?? '').normalize('NFKC').toLowerCase().replace(/[\s・·.\-]/g, '');
// 前後不能接英數，避免 M1L、SV11W 之類的系列代號被當稀有度。
const rarityTokens = title => RARITIES.filter(r => new RegExp(`(?<![A-Za-z0-9])${r}(?![A-Za-z0-9])`, 'i').test(title));
// 三個以上不同卡號（不含分母）就是合售。
const isMulti = title => new Set([...title.matchAll(/(?<![\d/])(\d{3})(?![\d])/g)].map(m => m[1])).size >= 3;
const numberRe = card => card.game === 'pokemon'
  ? new RegExp(`(?<![0-9])0*${Number(card.num)}(?![0-9])`)
  : new RegExp(`(?<![A-Za-z0-9])${card.num.replace('-', '[\\s-]?')}(?![0-9])`, 'i');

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
  if (card.game === 'onepiece') {
    // 標題標註他組 ST 預組代號代表重印版本，價格與原彈不同。
    const stSets = [...t.matchAll(ONEPIECE_ST)].map(m => norm(m[0]));
    if (stSets.length && !stSets.includes(norm(card.code))) return { kind: null, why: 'other-set' };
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

// 佔位價或低於中位數 1/5、高於 5 倍的價格都視為離群，避免拉偏行情。
export function dropOutliers(rows) {
  const prices = rows.map(r => r.price).sort((a, b) => a - b), mid = prices[Math.floor(prices.length / 2)] ?? 0;
  return rows.map(r => ({ ...r, outlier: r.price <= 1 || PLACEHOLDER_PRICES.has(r.price) || (prices.length >= 3 && (r.price < mid / 5 || r.price > mid * 5)) }));
}

export function filterListings(listings, input) {
  const card = { ...input, totals: learnTotals(listings, input) }, tagged = listings.map(l => ({ ...l, ...classify(l, card) }));
  return { raw: dropOutliers(tagged.filter(l => l.kind === 'raw')), graded: tagged.filter(l => l.kind === 'graded'), dropped: tagged.filter(l => !l.kind) };
}
