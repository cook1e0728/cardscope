// 搜尋結果的「整個系列」與「照稀有度／編號／發售日排全部結果」。server.mjs 與 Worker（read-api.mjs）共用。
// search_cards_ranked 遇到系列名時只取前 100 筆印刷，後面的大獎進不了結果。這裡改成先讀輕量名單（只有 id、卡號、稀有度），
// 在記憶體排好順序，再用主鍵抓這一頁的卡。兩個查詢都走現有索引（tcg_printings.series_id、tcg_cards 的 id／canonical_id）。
import { BROWSE_IMAGE_SELECT, BROWSE_PRINTING_SELECT, browseRarityRank, rarityDefinition } from './catalog-core.mjs';
import { foldSearch, printingMatchesRarity } from './search-query.mjs';

export const SEARCH_SORTS = new Set(['rarity-desc', 'rarity-asc', 'number-asc', 'number-desc', 'release-desc']);
const SERIES_MAX = 12;
// shortcut: 名單最多讀 6,000 筆印刷；同名系列加起來超過時只列得到前面的，真的遇到再改成資料庫端分頁。
const KEY_PAGE_ROWS = 1000, KEY_PAGES_MAX = 6, NAME_KEYS_MAX = 3000;
const CARD_SELECT = `id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,metadata,printings:tcg_printings!tcg_printings_card_id_fkey(${BROWSE_PRINTING_SELECT}),images:card_images(${BROWSE_IMAGE_SELECT})`;
const SERIES_KEY_SELECT = 'cardId:card_id,seriesId:series_id,rarity,rarityCode:rarity_code,localCardNumber:local_card_number,releaseDate:release_date,card:tcg_cards!tcg_printings_card_id_fkey(canonicalId:canonical_id,game:game_id)';
const collator = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' });
const quoted = ids => ids.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',');

// 名稱或代號含查詢詞的系列，規則與順序同 search_cards_ranked 的 series_hit（發售日新到舊、沒有日期的最後、再依 id）。只讀已快取的目錄。
export function matchSeriesRows(seriesList, terms, { region = 'ALL', accept = () => true } = {}) {
  const needles = terms.map(term => String(term).toLowerCase()).filter(Boolean);
  return (seriesList || [])
    .filter(row => row?.id && accept(row.id) && (region === 'ALL' || row.region === region)
      && [row.nameZh, row.nameJa, row.nameEn, row.nameKo, row.officialCode].some(value => value && needles.some(needle => String(value).toLowerCase().includes(needle))))
    .sort((a, b) => (a.releaseDate || '') === (b.releaseDate || '') ? (a.id < b.id ? -1 : 1) : (a.releaseDate || '') > (b.releaseDate || '') ? -1 : 1)
    .slice(0, SERIES_MAX);
}

// 同一張卡（canonical）只留第一筆印刷，順序就是傳入的順序。
function groupKeys(rows) {
  const groups = new Map();
  for (const row of rows) {
    const id = row.canonicalId || row.cardId;
    if (!groups.has(id)) groups.set(id, { ...row, id, parallel: /-p\d+$/.test(String(row.cardId)) ? 1 : 0 });
  }
  return [...groups.values()];
}

// 稀有度各遊戲各有一張表，名次不能直接跨遊戲比；換算成「在自己那張表的第幾成」再比，同一個遊戲內的順序不變。
export function sortSearchGroups(groups, sort) {
  if (!SEARCH_SORTS.has(sort)) return groups;
  const direction = sort.endsWith('desc') ? -1 : 1;
  const keyed = groups.map((group, index) => {
    const rank = sort.startsWith('rarity') ? browseRarityRank(group.game, group.rarity) : 0;
    return { group, index, level: rank === Number.MAX_SAFE_INTEGER ? null : rank / ((rarityDefinition(group.game).highToLow || []).length || 1) };
  });
  const byNumber = (a, b) => collator.compare(String(a.group.number || ''), String(b.group.number || '')) || a.index - b.index;
  keyed.sort((a, b) => {
    if (sort.startsWith('number')) return direction * byNumber(a, b);
    if (sort === 'release-desc') return String(b.group.releaseDate || '').localeCompare(String(a.group.releaseDate || '')) || a.index - b.index;
    if ((a.level === null) !== (b.level === null)) return a.level === null ? 1 : -1;
    return -direction * (a.level - b.level) || String(a.group.game).localeCompare(String(b.group.game)) || collator.compare(String(a.group.rarity || ''), String(b.group.rarity || ''))
      || direction * (a.group.parallel - b.group.parallel) || byNumber(a, b);
  });
  return keyed.map(item => item.group);
}

// 這一頁的卡（含同一張卡的其他地區版本），照 groups 的順序。
async function fetchGroupCards(groups, fetchJson) {
  if (!groups.length) return [];
  const canonical = groups.filter(group => group.canonicalId).map(group => group.canonicalId), alone = groups.filter(group => !group.canonicalId).map(group => group.cardId);
  const filter = canonical.length && alone.length ? { or: `(canonical_id.in.(${quoted(canonical)}),id.in.(${quoted(alone)}))` } : canonical.length ? { canonical_id: `in.(${quoted(canonical)})` } : { id: `in.(${quoted(alone)})` };
  const rows = await fetchJson(`/tcg_cards?${new URLSearchParams({ select: CARD_SELECT, ...filter, order: 'id.asc', limit: '1000' })}`) || [];
  const position = new Map(groups.map((group, index) => [group.id, index]));
  return rows.filter(card => position.has(card.canonicalId || card.id)).sort((a, b) => position.get(a.canonicalId || a.id) - position.get(b.canonicalId || b.id));
}

// 回傳形狀同 search_cards_ranked，後面的組卡流程不用分兩種。
const asRanked = (cards, groups, matchedBy, matchedSeries = 0) => ({ matchedBy, matchedSeries, matchCount: groups.length, groupCount: groups.length, cards });

async function seriesSearchPage({ fetchJson, remember, seriesRows, region, rarityValues, sort = '', limit, offset, ranked = null }) {
  const ids = seriesRows.map(row => row.id), order = new Map(ids.map((id, index) => [id, index]));
  const rows = await remember(`search-series:${region}|${ids.join(',')}`, async () => {
    const out = [];
    for (let page = 0; page < KEY_PAGES_MAX; page++) {
      const batch = await fetchJson(`/tcg_printings?${new URLSearchParams({ select: SERIES_KEY_SELECT, series_id: `in.(${quoted(ids)})`, ...(region === 'ALL' ? {} : { region: `eq.${region}` }), order: 'local_card_number.asc,card_id.asc,id.asc', limit: String(KEY_PAGE_ROWS), offset: String(page * KEY_PAGE_ROWS) })}`) || [];
      out.push(...batch.map(({ card, localCardNumber, ...row }) => ({ ...row, number: localCardNumber, canonicalId: card?.canonicalId || null, game: card?.game || null })));
      if (batch.length < KEY_PAGE_ROWS) break;
    }
    return out.sort((a, b) => order.get(a.seriesId) - order.get(b.seriesId));
  });
  const groups = sortSearchGroups(groupKeys(rows.filter(row => printingMatchesRarity(row, rarityValues))), sort), page = groups.slice(offset, offset + limit);
  // 沒指定排序的第一頁，排名查詢回的就是同一批卡：直接用，只補正確的總數，不再抓一次。
  const known = [...new Set((ranked?.cards || []).map(card => card.canonicalId || card.id))];
  const cards = known.length && known.length === page.length && known.every((id, index) => id === page[index].id) ? ranked.cards.map(({ hit, ...card }) => card) : await fetchGroupCards(page, fetchJson);
  return asRanked(cards.map(card => ({ ...card, matchRank: 3 })), groups, 'series', seriesRows.length);
}

// 搜卡名又指定排序：search_card_sort_keys 用和排名查詢相同的名稱條件，只回排序要的欄位。名單太長（被截斷）時回 null，照原本流程走。
async function nameKeys({ fetchJson, remember, patterns, region, rarityValues }) {
  const rows = await remember(`search-keys:${region}|${rarityValues.join(',')}|${patterns.join('|')}`, async () => {
    const list = await fetchJson('/rpc/search_card_sort_keys', { method: 'POST', body: JSON.stringify({ p_patterns: patterns, p_region: region === 'ALL' ? null : region, p_rarities: rarityValues.length ? rarityValues : null }) });
    return Array.isArray(list) ? list : [];
  });
  return rows.length < NAME_KEYS_MAX ? rows : null;
}

// 兩個資料庫都有卡名命中時，把兩份名單合起來排，再各自抓這一頁的卡；只有一邊有、或任一邊拿不到名單時回 null，照原本「主庫排完接第二庫」走。
// keys(db) 回名單；cards(db, groups) 回 searchCatalogDatabaseIn 的結果。
export async function sortAcrossDatabases({ databases, keys, cards, sort, limit, offset }) {
  let lists;
  try { lists = await Promise.all(databases.map(keys)); } catch (error) { console.error('search sort keys across databases failed', error?.message || error); return null; }
  if (lists.some(list => !list?.length)) return null;
  const groups = sortSearchGroups(groupKeys(lists.flatMap((list, index) => list.map(row => ({ ...row, db: databases[index] })))), sort), page = groups.slice(offset, offset + limit);
  const position = new Map(page.map((group, index) => [group.id, index]));
  const answers = await Promise.all(databases.map(db => { const own = page.filter(group => group.db === db); return own.length ? cards(db, own) : null; }));
  const found = answers.filter(Boolean), out = found.flatMap(answer => answer.cards);
  return { ...(found[0] || { cards: [], searched: true, timings: {}, matchedSeries: 0, candidateLimit: 0, resultLimit: limit }), cards: out.sort((a, b) => position.get(a.canonicalId || a.id) - position.get(b.canonicalId || b.id)), candidateCount: groups.length, mayHaveMore: offset + page.length < groups.length, total: groups.length, paged: true, sorted: true };
}

// 已經抓回來的卡：照畫面會顯示的那個版本排序。
function cardGroups(cards, { region, rarityValues }) {
  const shown = card => (card.printings || []).find(p => (region === 'ALL' || p.region === region) && printingMatchesRarity(p, rarityValues));
  return groupKeys(cards.map(card => { const p = shown(card); return { cardId: card.id, canonicalId: card.canonicalId, game: card.game, rarity: p?.rarity || card.rarity, number: card.officialCardNumber || p?.localCardNumber, releaseDate: p?.releaseDate }; }));
}
export function sortSearchCards(cards, sort, filters) {
  const position = new Map(sortSearchGroups(cardGroups(cards, filters), sort).map((group, index) => [group.id, index]));
  return [...cards].sort((a, b) => position.get(a.canonicalId || a.id) - position.get(b.canonicalId || b.id));
}

// 排名查詢的前後各一步。before：不必跑排名查詢就答得出來（後續頁的系列、有排序的卡名）；after：把系列命中補成完整系列，或把 100 組以內的結果排好。
// 兩步都回 null 就照原本流程。keysMissing：排序函式還沒套用（或失敗）時，五分鐘內不再試。
export function searchPager({ fetchJson, remember, catalogSeries, accept, terms, patterns, region, rarityValues, sort = '', match = '', limit, offset, keysMissing, db, keyed = null, now = Date.now }) {
  const seriesRows = matchSeriesRows(catalogSeries, terms, { region, accept }), page = { fetchJson, remember, region, rarityValues, sort, limit, offset };
  const series = async ranked => {
    try { return { ...await seriesSearchPage({ ...page, seriesRows, ranked: sort ? null : ranked }), sorted: Boolean(sort) }; }
    catch (error) { pager.failed = true; console.error('search full series failed; using the ranked page', error?.message || error); return null; }
  };
  const pager = {
    failed: false,
    // 要自己排序時得先拿到全部（最多 100 組）；ask 是排名查詢該要的範圍。
    ask: sort ? { limit: 100, offset: 0 } : { limit, offset },
    async before() {
      if (match === 'series' && seriesRows.length) { const full = await series(null); if (full) return full; }
      if (keyed) return { ...asRanked(await fetchGroupCards(keyed, fetchJson), keyed, 'name'), sorted: true };
      const rows = await pager.keys();
      if (!rows?.length) return null;
      const groups = sortSearchGroups(groupKeys(rows), sort);
      return { ...asRanked(await fetchGroupCards(groups.slice(offset, offset + limit), fetchJson), groups, 'name'), sorted: true };
    },
    // 沒指定排序、函式還沒套用、失敗或名單太長：null。
    async keys() {
      if (!sort || now() < keysMissing[db]) return null;
      try { return await nameKeys({ ...page, patterns }); }
      catch (error) { keysMissing[db] = now() + 300000; console.error('search sort keys failed; sorting only small results', error?.message || error); return null; }
    },
    // filtered：ranked 已照版本、稀有度篩過（四參數的舊函式沒有，不能拿來切頁）。
    async after(ranked, filtered) {
      if (ranked.matchedBy === 'series' && seriesRows.length) { const full = await series(ranked); if (full) return full; }
      if (!sort || !filtered) return null;
      const groups = cardGroups(ranked.cards, page);
      // 系列命中走到這裡代表拿不到完整名單，手上的可能被截斷過，不能當成全部。
      const whole = Number(ranked.groupCount) <= groups.length && ranked.matchedBy !== 'series', wanted = new Map((whole ? sortSearchGroups(groups, sort) : groups).slice(offset, offset + limit).map((group, index) => [group.id, index]));
      // 超過 100 組又沒有排序函式：前 100 組內照原順序切頁，之後的頁由呼叫端重問。
      if (!whole && offset + limit > groups.length) return null;
      return { ...ranked, sorted: whole, cards: ranked.cards.filter(card => wanted.has(card.canonicalId || card.id)).sort((a, b) => wanted.get(a.canonicalId || a.id) - wanted.get(b.canonicalId || b.id)) };
    }
  };
  return pager;
}

// 搜尋結果上方的「看完整系列」：搜的是系列名，或正好是某個系列的代號（OP-05 會先命中卡號）。
export function seriesLinksFor(seriesList, terms, { region, matched }) {
  const exact = new Set(terms.map(foldSearch).filter(Boolean));
  return matchSeriesRows(seriesList, terms, { region })
    .filter(row => matched || (row.officialCode && exact.has(foldSearch(row.officialCode))))
    .slice(0, 4).map(({ id, game, region: home, officialCode, nameZh, nameJa, nameEn, nameKo }) => ({ id, game, region: home, officialCode, nameZh, nameJa, nameEn, nameKo }));
}
