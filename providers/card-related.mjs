// 卡片詳情的「你可能也在找」：最多 8 張，來源兩種、合併去重。
//   策展：data/card-related-resolved.json（scripts/resolve-card-related-groups.mjs 從 data/card-related-groups.json 解析出的 card id），排最前面。
//   自動：同一系列（含同日發售的孿生系列，例如 SV11B／SV11W）、同一個高階稀有度的其他卡；只走 tcg_printings.series_id 索引。
// 資料庫存取由呼叫端的 fetchJson 提供（Worker 與 server.mjs 各自的 Supabase 客戶端），這個模組只有純邏輯與查詢字串。
import RESOLVED from '../data/card-related-resolved.json' with { type: 'json' };
import { BROWSE_CARD_SELECT, BROWSE_PRINTING_SELECT, buildPrintingIndex, hydrateBrowseCard } from './catalog-core.mjs';
import { rarityCanonicalCode, rarityDefinition, rarityRank } from './normalize.mjs';
import { rarityMatchValues } from './search-query.mjs';

export const RELATED_LIMIT = 8;
const TWIN_SERIES_MAX = 6, SERIES_PRINTINGS_MAX = 1500, AUTO_CANDIDATES = RELATED_LIMIT * 3;

// 高階稀有度＝該遊戲排名（data/rarity-rankings.json highToLow）最前面的四分之一（寶可夢：MUR、RGB、FUR、BWR、UR、HR、SAR、MA、SSR）。
export function isHighRarity(game, value) {
  const total = rarityDefinition(game)?.highToLow?.length || 0;
  return total > 0 && rarityRank(game, value) < Math.ceil(total / 4);
}

// 這張卡所有 printing 裡排名最前面的稀有度代碼（沒有 printing 時退回卡本身的 rarity）。
export function topRarityCode(card) {
  let best = null, bestRank = Number.MAX_SAFE_INTEGER;
  for (const value of [...(card.printings || []).flatMap(p => [p.rarityCode, p.rarity]), card.rarity]) {
    const code = rarityCanonicalCode(card.game, value);
    if (!code) continue;
    const rank = rarityRank(card.game, code);
    if (!best || rank < bestRank) { best = code; bestRank = rank; }
  }
  return best;
}

// 自動來源要查的系列：卡本身的系列，加上同遊戲、同地區、同發售日的孿生系列。
export function relatedSeriesIds(card, seriesList = []) {
  const own = [...new Set([card.seriesId, ...(card.printings || []).map(p => p.seriesId)].filter(Boolean))].slice(0, 4);
  const ownSet = new Set(own), ownSeries = seriesList.filter(s => ownSet.has(s.id));
  const twins = seriesList.filter(s => !ownSet.has(s.id) && s.releaseDate && ownSeries.some(o => o.game === s.game && o.region === s.region && o.releaseDate === s.releaseDate));
  return [...own, ...twins.slice(0, TWIN_SERIES_MAX).map(s => s.id)];
}

// 從這些系列的 printing 列挑出和 card 同一個高階稀有度的其他卡 id（卡號由小到大，本系列在前）。
export function pickAutoRelatedIds(card, printings = [], seriesOrder = []) {
  const code = topRarityCode(card);
  if (!code || !isHighRarity(card.game, code)) return [];
  const self = new Set([card.id, card.canonicalId, ...(card.printings || []).map(p => p.cardId)].filter(Boolean)), order = new Map(seriesOrder.map((id, index) => [id, index]));
  const rows = printings.filter(p => !self.has(p.cardId) && [p.rarityCode, p.rarity].some(v => v && rarityCanonicalCode(card.game, v) === code));
  rows.sort((a, b) => (order.get(a.seriesId) ?? 99) - (order.get(b.seriesId) ?? 99) || String(a.localCardNumber ?? '').localeCompare(String(b.localCardNumber ?? ''), 'en', { numeric: true }) || String(a.cardId).localeCompare(String(b.cardId)));
  return [...new Set(rows.map(p => p.cardId))].slice(0, AUTO_CANDIDATES);
}

const inList = ids => ids.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',');

// spellings：只回這些稀有度拼法（小寫）的 printing，讓資料庫在 series_id 索引內就篩掉其他稀有度，不用整個系列搬回來。
export async function loadSeriesPrintings(fetchJson, seriesIds, spellings = []) {
  if (!seriesIds.length) return [];
  const orFilter = spellings.length ? { or: `(${spellings.flatMap(v => [`rarity_code.ilike.${inList([v])}`, `rarity.ilike.${inList([v])}`]).join(',')})` } : {};
  const params = new URLSearchParams({ ...orFilter, select: 'cardId:card_id,seriesId:series_id,rarity,rarityCode:rarity_code,localCardNumber:local_card_number', series_id: `in.(${inList(seriesIds)})`, order: 'series_id.asc,local_card_number.asc,card_id.asc', limit: String(SERIES_PRINTINGS_MAX) });
  return (await fetchJson(`/tcg_printings?${params}`)) || [];
}

// 一次查回卡片列與 printing（取圖、稀有度用），形狀和卡牆一樣。
export async function loadRelatedCards(fetchJson, ids) {
  if (!ids.length) return [];
  const params = new URLSearchParams({ select: `${BROWSE_CARD_SELECT},printings:tcg_printings!tcg_printings_card_id_fkey(${BROWSE_PRINTING_SELECT})`, id: `in.(${inList(ids)})`, limit: String(ids.length) });
  const rows = (await fetchJson(`/tcg_cards?${params}`)) || [], printingByCard = buildPrintingIndex(rows.flatMap(row => row.printings || []));
  return rows.map(({ printings, ...row }) => hydrateBrowseCard(row, printingByCard, null));
}

// card 在策展解析結果裡的群組（用 card.id 或 canonicalId 查）。
export function curatedGroupsFor(card, resolved = RESOLVED) {
  const cards = resolved?.cards || {};
  return cards[card.id] || cards[card.canonicalId] || [];
}

const publicCard = (card, reason, groupLabel) => ({
  id: card.id, canonicalId: card.canonicalId || card.id, game: card.game, seriesId: card.seriesId, officialCardNumber: card.officialCardNumber,
  nameZh: card.nameZh, nameJa: card.nameJa, nameEn: card.nameEn, rarity: topRarityCode(card) || card.rarity || null, region: card.region || null,
  imageUrl: card.imageUrl || null, reason, ...(groupLabel ? { groupLabel } : {})
});

// 回 { data: [卡片…], meta: { groups: [{id,label}], partial? } }；資料庫查詢失敗時只丟掉那一路（策展或自動），另一路照給並標 meta.partial（呼叫端不快取）。
export async function relatedForCard({ card, seriesList = [], fetchJson, resolved = RESOLVED, limit = RELATED_LIMIT, log = () => {} }) {
  const groups = curatedGroupsFor(card, resolved), wanted = [];
  let partial = false;
  for (const group of groups) for (const id of group.cardIds || []) wanted.push({ id, groupId: group.groupId, label: group.label });
  let autoIds = [];
  // 只有高階稀有度的卡才有「同系列同稀有度」可找；一般卡不查資料庫。
  const autoCode = topRarityCode(card);
  if (wanted.length < limit && card.game && autoCode && isHighRarity(card.game, autoCode)) {
    try {
      const seriesIds = relatedSeriesIds(card, seriesList);
      autoIds = pickAutoRelatedIds(card, await loadSeriesPrintings(fetchJson, seriesIds, rarityMatchValues([autoCode])), seriesIds);
    } catch (error) { partial = true; log('related auto failed', error?.message || error); }
  }
  const ids = [...new Set([...wanted.map(w => w.id), ...autoIds])].filter(id => id !== card.id);
  let loaded = [];
  if (ids.length) {
    try { loaded = await loadRelatedCards(fetchJson, ids); } catch (error) { partial = true; log('related cards failed', error?.message || error); }
  }
  const byId = new Map(loaded.map(c => [c.id, c])), seen = new Set([card.canonicalId || card.id, card.id]), data = [];
  const add = (id, reason, label) => {
    const found = byId.get(id), key = found && (found.canonicalId || found.id);
    if (!found || seen.has(key) || seen.has(found.id) || data.length >= limit) return;
    seen.add(key); seen.add(found.id);
    data.push(publicCard(found, reason, label));
  };
  for (const w of wanted) add(w.id, 'group', w.label);
  for (const id of autoIds) add(id, 'auto');
  return { data, meta: { groups: groups.map(g => ({ id: g.groupId, label: g.label })), ...(partial ? { partial: true } : {}) } };
}
