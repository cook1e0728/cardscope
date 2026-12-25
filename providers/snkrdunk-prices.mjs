// SNKRDUNK（鞋店）賣家最低開價和成交價，ADR 0068。站上的程式不連它的網站：站長的電腦每天收集、配對後寫進 KV，這裡只讀。
// 依卡片 ID 分成 16 包，開一張卡只讀一包。每包 {collectedAt, cards:{卡片 ID:{item, a, psa10, was}}}，was 是上次收集時的開價；sold 是成交摘要 {a, psa10}（ADR 0069）：最近一筆 last、日期 date、近 90 天筆數 n、行情估值 est 與可信度 tier（便宜到看不出真正價格時改給 floor，現在開價不到一半時改給 cut，ADR 0071）、近 w 天賣出 m 筆、近 13 週每週中位數 week；遊戲王一張卡合併很多版本，改放 {versions:[{no, rarity, note, item, a, psa10}]}。同一張卡的初版（1ED）等其他印刷另外放在 others:[{note, item, a, psa10, sold, at}]，不當主價格（ADR 0073）。美版卡和寶可夢日版卡（那個版本自己）的 TCGplayer 市價放在 us:{usd, at}，沒有其他價格時才當主價格（ADR 0074）。
// 卡片輪流重查，不是最新那天收集的卡另有 at（自己的收集日期）。
// 收集超過 7 天就不顯示。排行另外一包，由站長的電腦算好。全部下架的步驟見 ADR 0068。
const BUCKETS = 16;
export const SNKRDUNK_RANK_KEY = 'snkrdunk-rank:v2', SNKRDUNK_MAIN_KEY = 'snkrdunk-main:v1';
export const snkrdunkKvKey = cardId => `snkrdunk-prices:v2:${[...cardId].reduce((sum, c) => sum + c.codePointAt(0), 0) % BUCKETS}`;
const MAX_AGE_MS = 7 * 86400000;

// 可信度與參考區間，和站長電腦的 publish_site.py 一樣（ADR 0069）。
const RANGE = { high: 0.15, mid: 0.25 };
// 每張卡 5 天內會輪流重查一次；超過代表收集出問題，可信度降一級。
const LATE_MS = 5 * 86400000;

const NOTES = new Set(['', 'manga-color', 'manga-mono', 'over-frame']), PRINTS = new Set(['1ed', 'first', 'mirror']);

const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value);
const fresh = (day, now) => isDay(day) && now - Date.parse(day) <= MAX_AGE_MS;
const yen = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

const round3 = value => Number(value.toPrecision(3));

function dealOf(deal, late) {
  const last = yen(deal?.last), est = yen(deal?.est), w = yen(deal?.w);
  if (!last || !isDay(deal.date)) return null;
  const known = est && Object.hasOwn(RANGE, deal.tier) ? deal.tier : null, tier = late ? (known === 'high' ? 'mid' : null) : known;
  return {
    last, date: deal.date, n: yen(deal.n) || 0,
    ...(tier && { tier, est, low: round3(est * (1 - RANGE[tier])), high: round3(est * (1 + RANGE[tier])) }),
    ...(known && !tier && { late: true }),
    ...(!known && deal.floor === true && { floor: true }),
    ...(!known && deal.cut === true && { cut: true }),
    ...(w && w <= 30 && { w, m: yen(deal.m) || 0 }),
    ...(Array.isArray(deal.week) && deal.week.length === 13 && deal.week.filter(yen).length >= 4 && { week: deal.week.map(yen) })
  };
}

// 近 90 天只有 1 筆成交，且目前最低開價比那筆成交低 20% 以上時，主價格暫不估價。
export function isSingleSaleAskDrop(deal, ask) {
  const last = yen(deal?.last), minAsk = yen(ask);
  return Boolean(deal && !deal.tier && deal.n === 1 && last && minAsk && minAsk * 5 <= last * 4);
}

function priceOf(row, late) {
  const a = yen(row?.a), psa10 = yen(row?.psa10);
  const was = isDay(row?.was?.date) ? { a: yen(row.was.a), psa10: yen(row.was.psa10), date: row.was.date } : null;
  const soldA = dealOf(row?.sold?.a, late);
  const sold = { a: soldA && isSingleSaleAskDrop(soldA, a) ? { ...soldA, askDrop: true } : soldA, psa10: dealOf(row?.sold?.psa10, late) };
  return yen(row?.item) && (a || psa10 || sold.a || sold.psa10) ? { item: row.item, a, psa10, ...(was && { was }), ...((sold.a || sold.psa10) && { sold }) } : null;
}

function versionOf(row, late) {
  const price = priceOf(row, late);
  if (!price || !/^[A-Z0-9-]{3,16}$/.test(row.no) || !/^[A-Z0-9][A-Za-z0-9 ]{0,9}$/.test(row.rarity) || !NOTES.has(row.note)) return null;
  return { no: row.no, rarity: row.rarity, note: row.note, ...price };
}

export function snkrdunkPrice(saved, cardId, now) {
  const cards = saved?.cards;
  if (!cards || typeof cards !== 'object' || !Object.hasOwn(cards, cardId)) return null;
  const row = cards[cardId], collectedAt = row?.at ?? saved.collectedAt, isLate = day => now - Date.parse(day) > LATE_MS;
  const versions = Array.isArray(row?.versions) ? row.versions.map(version => versionOf(version, isLate(collectedAt))).filter(Boolean) : [];
  const price = fresh(collectedAt, now) ? (versions.length ? { versions } : priceOf(row, isLate(collectedAt))) : null;
  const others = (Array.isArray(row?.others) ? row.others : []).flatMap(other => {
    const print = PRINTS.has(other?.note) && fresh(other.at, now) && priceOf(other, isLate(other.at));
    return print ? [{ note: other.note, ...print, collectedAt: other.at }] : [];
  });
  const us = Number.isFinite(row?.us?.usd) && row.us.usd > 0 && fresh(row.us.at, now) ? { usd: row.us.usd, at: row.us.at } : null;
  if (!price && !others.length && !us) return null;
  return { ...price, ...(others.length && { others }), ...(us && { us }), collectedAt: price ? collectedAt : others[0]?.collectedAt ?? us.at };
}

// 排行 {collectedAt, games:{遊戲:{up, down, hot, ratio, high}}}；過期就整份不給。
export function snkrdunkRank(saved, now) {
  return saved?.games && typeof saved.games === 'object' && fresh(saved.collectedAt, now) ? { collectedAt: saved.collectedAt, games: saved.games } : null;
}

// 日版卡的主價格（ADR 0070）{cards:{卡片 ID: A 品日圓}}：卡牆、版本列、首頁大獎用。存的是 {卡片 ID: [估值, 可信度, 收集日]}，沒有估值的是 [最近成交, 'last', 收集日]；過期和降級的規則和卡片頁一樣。late 是因此沒列出的張數：收集停擺時會逐天變多，收藏總值靠它知道名單不完整（ADR 0071）。近 90 天只有 1 筆成交且目前最低開價低 20% 以上時，不進 cards，另列在 noEstimate 防止退回其他平台價格。
export function snkrdunkMain(saved, now, priceCards = null) {
  const cards = {}, noEstimate = [];
  let late = 0;
  for (const [id, row] of Object.entries(saved?.cards && typeof saved.cards === 'object' ? saved.cards : {})) {
    const [price, tier, day] = Array.isArray(row) ? row : [];
    if (!yen(price) || !['high', 'mid', 'last'].includes(tier) || !isDay(day)) continue;
    if (!fresh(day, now) || (tier === 'mid' && now - Date.parse(day) > LATE_MS)) {
      late++;
      continue;
    }
    if (tier === 'last' && priceCards && Object.hasOwn(priceCards, id)) {
      const detail = priceCards[id];
      if (detail && !Array.isArray(detail.versions) && isSingleSaleAskDrop(detail.sold?.a, detail.a)) {
        noEstimate.push(id);
        continue;
      }
    }
    cards[id] = price;
  }
  return { cards, late, ...(noEstimate.length ? { noEstimate } : {}) };
}
