// SNKRDUNK（鞋店）賣家最低開價，ADR 0068。站上的程式不連它的網站：站長的電腦每天收集、配對後寫進 KV，這裡只讀。
// KV 內容 {collectedAt, cards:{卡片 ID:{item, a, psa10}}}；收集超過 7 天就不顯示，刪掉這個鍵就全站停止顯示。
export const SNKRDUNK_KV_KEY = 'snkrdunk-prices:v1';
const MAX_AGE_MS = 7 * 86400000;

const yen = value => (Number.isSafeInteger(value) && value > 0 ? value : null);

export function snkrdunkPrice(saved, cardId, now) {
  const cards = saved?.cards;
  if (!cards || typeof cards !== 'object' || !Object.hasOwn(cards, cardId)) return null;
  const row = cards[cardId], a = yen(row?.a), psa10 = yen(row?.psa10);
  if (!yen(row?.item) || (!a && !psa10)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(saved.collectedAt) || !(now - Date.parse(saved.collectedAt) <= MAX_AGE_MS)) return null;
  return { item: row.item, a, psa10, collectedAt: saved.collectedAt };
}
