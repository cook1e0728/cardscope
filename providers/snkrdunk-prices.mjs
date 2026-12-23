// SNKRDUNK（鞋店）賣家最低開價，ADR 0068。站上的程式不連它的網站：站長的電腦每天收集、配對後寫進 KV，這裡只讀。
// KV 內容 {collectedAt, cards:{卡片 ID:{item, a, psa10}}}；遊戲王一張卡合併很多版本，改放 {versions:[{no, rarity, note, item, a, psa10}]}。
// 卡片輪流重查，不是最新那天收集的卡另有 at（自己的收集日期）。
// 收集超過 7 天就不顯示，刪掉這個鍵就全站停止顯示。
export const SNKRDUNK_KV_KEY = 'snkrdunk-prices:v1';
const MAX_AGE_MS = 7 * 86400000;

const NOTES = new Set(['', 'manga-color', 'manga-mono', 'over-frame']);

const yen = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

function priceOf(row) {
  const a = yen(row?.a), psa10 = yen(row?.psa10);
  return yen(row?.item) && (a || psa10) ? { item: row.item, a, psa10 } : null;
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
  if (!/^\d{4}-\d{2}-\d{2}$/.test(collectedAt) || !(now - Date.parse(collectedAt) <= MAX_AGE_MS)) return null;
  const versions = Array.isArray(row?.versions) ? row.versions.map(versionOf).filter(Boolean) : [];
  const price = versions.length ? { versions } : priceOf(row);
  return price && { ...price, collectedAt };
}
