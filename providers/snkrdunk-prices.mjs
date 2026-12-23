// SNKRDUNK（鞋店）賣家最低開價，ADR 0068。站上的程式不連它的網站：站長的電腦每天收集、配對後寫進 KV，這裡只讀。
// 依卡片 ID 分成 16 包，開一張卡只讀一包。每包 {collectedAt, cards:{卡片 ID:{item, a, psa10, was}}}，was 是上次收集時的價格；遊戲王一張卡合併很多版本，改放 {versions:[{no, rarity, note, item, a, psa10}]}。
// 卡片輪流重查，不是最新那天收集的卡另有 at（自己的收集日期）。
// 收集超過 7 天就不顯示。排行另外一包，由站長的電腦算好。全部下架的步驟見 ADR 0068。
const BUCKETS = 16;
export const SNKRDUNK_RANK_KEY = 'snkrdunk-rank:v1';
export const snkrdunkKvKey = cardId => `snkrdunk-prices:v2:${[...cardId].reduce((sum, c) => sum + c.codePointAt(0), 0) % BUCKETS}`;
const MAX_AGE_MS = 7 * 86400000;

const NOTES = new Set(['', 'manga-color', 'manga-mono', 'over-frame']);

const isDay = value => /^\d{4}-\d{2}-\d{2}$/.test(value);
const fresh = (day, now) => isDay(day) && now - Date.parse(day) <= MAX_AGE_MS;
const yen = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

function priceOf(row) {
  const a = yen(row?.a), psa10 = yen(row?.psa10);
  const was = isDay(row?.was?.date) ? { a: yen(row.was.a), psa10: yen(row.was.psa10), date: row.was.date } : null;
  return yen(row?.item) && (a || psa10) ? { item: row.item, a, psa10, ...(was && { was }) } : null;
}

function versionOf(row) {
  const price = priceOf(row);
  if (!price || !/^[A-Z0-9-]{3,16}$/.test(row.no) || !/^[A-Z0-9][A-Za-z0-9 ]{0,9}$/.test(row.rarity) || !NOTES.has(row.note)) return null;
  return { no: row.no, rarity: row.rarity, note: row.note, ...price };
}

export function snkrdunkPrice(saved, cardId, now) {
  const cards = saved?.cards;
  if (!cards || typeof cards !== 'object' || !Object.hasOwn(cards, cardId)) return null;
  const row = cards[cardId], collectedAt = row?.at ?? saved.collectedAt;
  if (!fresh(collectedAt, now)) return null;
  const versions = Array.isArray(row?.versions) ? row.versions.map(versionOf).filter(Boolean) : [];
  const price = versions.length ? { versions } : priceOf(row);
  return price && { ...price, collectedAt };
}

// 排行 {collectedAt, games:{遊戲:{up, down, ratio, high}}}；過期就整份不給。
export function snkrdunkRank(saved, now) {
  return saved?.games && typeof saved.games === 'object' && fresh(saved.collectedAt, now) ? { collectedAt: saved.collectedAt, games: saved.games } : null;
}
