// 搜尋結果的「整個系列」與「照稀有度／編號／發售日排全部結果」。server.mjs 與 Worker（read-api.mjs）共用。
// search_cards_ranked 遇到系列名時只取前 100 筆印刷，後面的大獎進不了結果。這裡改成先讀輕量名單（只有 id、卡號、稀有度），
// 在記憶體排好順序，再用主鍵抓這一頁的卡。兩個查詢都走現有索引（tcg_printings.series_id、tcg_cards 的 id／canonical_id）。
import { BROWSE_IMAGE_SELECT, BROWSE_PRINTING_SELECT, browseHasUsableImage, browseRarityRank, comparePrintings, rarityDefinition } from './catalog-core.mjs';
import { foldSearch, printingMatchesRarity } from './search-query.mjs';

export const SEARCH_SORTS = new Set(['rarity-desc', 'rarity-asc', 'number-asc', 'number-desc', 'release-desc']);
// 一次最多列 12 個同名系列、6,000 筆印刷；超過時只列完整的系列，並在 meta.limited 說明範圍（見 addScopes）。
const SERIES_MAX = 12, KEY_PAGE_ROWS = 1000, KEY_PAGES_MAX = 6;
// 卡名命中超過這個數就不排序（函式最多回 3,001 筆，多的那筆用來判斷超過）。
const NAME_KEYS_MAX = 3000;
const CARD_SELECT = `id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,nameKo:name_ko,aliases,metadata,printings:tcg_printings!tcg_printings_card_id_fkey(${BROWSE_PRINTING_SELECT}),images:card_images(${BROWSE_IMAGE_SELECT})`;
const SERIES_KEY_SELECT = 'printingId:id,cardId:card_id,seriesId:series_id,rarity,rarityCode:rarity_code,localCardNumber:local_card_number,releaseDate:release_date,card:tcg_cards!tcg_printings_card_id_fkey(canonicalId:canonical_id,game:game_id)';
const collator = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' });
const quoted = ids => ids.map(id => `"${String(id).replace(/["\\]/g, '')}"`).join(',');

// 名稱或代號含查詢詞的系列，規則與順序同 search_cards_ranked 的 series_hit（發售日新到舊、沒有日期的最後、再依 id）。只讀已快取的目錄。
export function matchSeriesRows(seriesList, terms, { region = 'ALL', accept = () => true } = {}) {
  const needles = terms.map(term => String(term).toLowerCase()).filter(Boolean);
  return (seriesList || [])
    .filter(row => row?.id && accept(row.id) && (region === 'ALL' || row.region === region)
      && [row.nameZh, row.nameJa, row.nameEn, row.nameKo, row.officialCode].some(value => value && needles.some(needle => String(value).toLowerCase().includes(needle))))
    .sort((a, b) => (a.releaseDate || '') === (b.releaseDate || '') ? (a.id < b.id ? -1 : 1) : (a.releaseDate || '') > (b.releaseDate || '') ? -1 : 1);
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
  const keyed = groups.map(group => {
    const rank = sort.startsWith('rarity') ? browseRarityRank(group.game, group.rarity) : 0;
    return { group, level: rank === Number.MAX_SAFE_INTEGER ? null : rank / ((rarityDefinition(group.game).highToLow || []).length || 1) };
  });
  const byNumber = (a, b) => collator.compare(String(a.group.number || ''), String(b.group.number || '')) || (a.group.id < b.group.id ? -1 : 1);
  keyed.sort((a, b) => {
    if (sort.startsWith('number')) return direction * byNumber(a, b);
    if (sort === 'release-desc') return String(b.group.releaseDate || '').localeCompare(String(a.group.releaseDate || '')) || byNumber(a, b);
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

// 回傳形狀同 search_cards_ranked，後面的組卡流程不用分兩種。shown：每張卡要顯示哪一筆印刷（排序用的就是那一筆）。
const asRanked = (cards, groups, page, matchedBy, matchedSeries = 0) => ({ matchedBy, matchedSeries, matchCount: groups.length, groupCount: groups.length, cards, shown: new Map(page.map(group => [group.id, group.printingId])) });

// 卡牆的卡號、稀有度、系列、版本與點開的印刷都指向 printingId，其他印刷留在後面給版本切換。
export function showPrinting(card, printingId) {
  const shown = printingId == null ? null : card.printings.find(p => String(p.id) === String(printingId));
  if (!shown) return;
  Object.assign(card, { printings: [shown, ...card.printings.filter(p => p !== shown)], referencePrintingId: shown.id, referenceRegion: shown.region, region: shown.region, language: shown.language, seriesId: shown.seriesId || card.seriesId, rarity: shown.rarity || shown.rarityCode || card.rarity });
  // 遊戲王的 officialCardNumber 是卡片密碼，圖用快取卡圖，都不隨印刷改。
  if (card.game === 'yugioh') return;
  card.officialCardNumber = shown.localCardNumber || card.officialCardNumber;
  if (browseHasUsableImage(shown)) card.imageUrl = shown.imageUrl;
}

// 系列的印刷名單，由新到舊列完整的系列，合計不超過上限；第一個系列一定讀到完，尾端的大獎才不會被切掉。
async function seriesKeys({ fetchJson, remember, seriesRows, region }) {
  const ids = seriesRows.slice(0, SERIES_MAX).map(row => row.id), max = KEY_PAGES_MAX * KEY_PAGE_ROWS;
  const { rows, shown } = await remember(`search-series:${region}|${ids.join(',')}`, async () => {
    const read = async (from, limit, offset) => (await fetchJson(`/tcg_printings?${new URLSearchParams({ select: SERIES_KEY_SELECT, series_id: `in.(${quoted(from)})`, ...(region === 'ALL' ? {} : { region: `eq.${region}` }), order: 'series_id.asc,local_card_number.asc,card_id.asc,id.asc', limit: String(limit), offset: String(offset) })}`) || [])
      .map(({ card, localCardNumber, rarityCode, ...row }) => ({ ...row, rarity: row.rarity || rarityCode, rarityCode, number: localCardNumber, canonicalId: card?.canonicalId || null, game: card?.game || null }));
    const bulk = [];
    let more = true;
    while (more && bulk.length <= max) {
      const size = Math.min(KEY_PAGE_ROWS, max + 1 - bulk.length), batch = await read(ids, size, bulk.length);
      bulk.push(...batch);
      more = batch.length === size;
    }
    const bySeries = new Map(ids.map(id => [id, []]));
    for (const row of bulk) bySeries.get(row.seriesId)?.push(row);
    // 超過上限：資料庫照 id 給，最後一筆所屬的系列還沒讀完，之後的完全沒讀到；照新舊順序逐個補齊，放不下就停。
    const open = more ? bulk.at(-1).seriesId : null;
    let rows = [], shown = 0;
    for (const id of ids) {
      const own = bySeries.get(id), fits = () => !rows.length || rows.length + own.length <= max;
      let unread = more && (!own.length || id === open);
      while (unread && fits()) {
        const batch = await read([id], KEY_PAGE_ROWS, own.length);
        own.push(...batch);
        unread = batch.length === KEY_PAGE_ROWS;
      }
      if (!fits()) break;
      rows = rows.concat(own);
      shown += 1;
    }
    return { rows, shown };
  });
  return { rows, scope: { shown, matched: seriesRows.length } };
}

// 搜到系列時，每個資料庫的答案都帶 scope：符合幾個系列、列了幾個（零筆也帶）。兩庫相加；shown 少於 matched 才需要告訴使用者。
export const addScopes = (a, b) => (a && b ? { shown: a.shown + b.shown, matched: a.matched + b.matched } : a || b || null);
export const limitedScope = scope => (scope && scope.shown < scope.matched ? { limited: scope } : {});
// 排序時已經問過兩庫，這一頁卻可能只用到主庫：取知道得比較多的那個。
export const widerScope = (a, b) => ((b?.matched || 0) > (a?.matched || 0) ? b : a);

// 已經抓回來的卡：每張卡挑一筆符合條件的印刷，挑法和 search_card_sort_keys、canonicalizeCatalog 相同（版本順序、有圖、日期新、id 小）。
function cardGroups(cards, { region, rarityValues }) {
  const byGroup = new Map();
  for (const card of cards) { const id = card.canonicalId || card.id; byGroup.set(id, [...(byGroup.get(id) || []), card]); }
  return groupKeys([...byGroup.values()].map(([card, ...rest]) => {
    const p = [card, ...rest].flatMap(item => (item.printings || []).map(printing => ({ ...printing, cardId: printing.cardId || item.id })))
      .filter(printing => (region === 'ALL' || printing.region === region) && printingMatchesRarity(printing, rarityValues))
      .sort((a, b) => comparePrintings(a, b) || (a.id < b.id ? -1 : 1))[0];
    return { cardId: card.canonicalId && p ? p.cardId : card.id, canonicalId: card.canonicalId, printingId: p?.id, game: card.game, rarity: p?.rarity || p?.rarityCode || card.rarity, number: p?.localCardNumber || card.officialCardNumber, releaseDate: p?.releaseDate };
  }));
}
export function sortSearchCards(cards, sort, filters) {
  const position = new Map(sortSearchGroups(cardGroups(cards, filters), sort).map((group, index) => [group.id, index]));
  return [...cards].sort((a, b) => position.get(a.canonicalId || a.id) - position.get(b.canonicalId || b.id));
}

// 指定排序的搜尋。先確認每個資料庫的名單都完整，才合起來排、切頁；任一邊不完整就回 sorted:false，由呼叫端整段改走不排序的分頁，
// 不能把排過的一頁當成沒排的送出去（下一頁會接不上）。failed：暫時失敗，這次的結果不能進快取。seeds：已經問到的排名結果，退路直接用，不再問一次。
// list(db) 回 searchPager.list 的結果；cards(db, groups) 回 searchCatalogDatabaseIn 的結果。
export async function sortAcrossDatabases({ databases, list, cards, sort, limit, offset }) {
  const lists = [], seeds = {};
  const stop = () => ({ sorted: false, failed: lists.some(found => found.state === 'failed'), seeds, scope: lists.reduce((sum, found) => addScopes(sum, found.scope), null) });
  for (const db of databases) {
    const found = await list(db);
    lists.push(found);
    if (found.ranked) seeds[db] = found.ranked;
    if (found.state !== 'whole') return stop();
  }
  const groups = sortSearchGroups(groupKeys(lists.flatMap((found, index) => found.rows.map(row => ({ ...row, db: databases[index] })))), sort), page = groups.slice(offset, offset + limit);
  const position = new Map(page.map((group, index) => [group.id, index]));
  let answers;
  try { answers = await Promise.all(databases.map(db => { const own = page.filter(group => group.db === db); return own.length ? cards(db, own) : null; })); }
  catch (error) { console.error('search sorted page failed; showing the unsorted page', error?.message || error); return { sorted: false, failed: true, seeds }; }
  const found = answers.filter(Boolean), out = found.flatMap(answer => answer.cards);
  // 主庫有命中時，「搜系列」照主庫算（與不排序的分頁相同）。
  const matchedSeries = (lists.find(item => item.rows.length) || {}).matchedSeries || 0;
  return { ...(found[0] || { timings: {}, candidateLimit: 0, resultLimit: limit }), searched: true, matchedSeries, cards: out.sort((a, b) => position.get(a.canonicalId || a.id) - position.get(b.canonicalId || b.id)), candidateCount: groups.length, mayHaveMore: offset + page.length < groups.length, total: groups.length, paged: true, sorted: true };
}

// 從前 100 組的排名結果切出這一頁；不夠切就回 null。at：這份結果本來就是從那個位置問的。
export function sliceRanked(ranked, offset, limit) {
  if (ranked && ranked.at === offset) return ranked;
  const ids = [...new Set((ranked?.cards || []).map(card => card.canonicalId || card.id))];
  if (!ranked || (offset + limit > ids.length && ids.length < Number(ranked.groupCount))) return null;
  const wanted = new Set(ids.slice(offset, offset + limit));
  return { ...ranked, cards: ranked.cards.filter(card => wanted.has(card.canonicalId || card.id)) };
}

// before：不必跑排名查詢就答得出來的（後續頁的系列、已排好的一頁）；after：把系列命中補成完整系列。兩步都回 null 就照原本流程。
// list：排序要用的完整名單。keysDown：排序函式還沒套用（missing）或暫時失敗（failed）時先不再試。
export function searchPager({ fetchJson, remember, catalogSeries, accept, terms, patterns, region, rarityValues, match = '', limit, offset, keysDown, db, keyed = null, now = Date.now }) {
  const seriesRows = matchSeriesRows(catalogSeries, terms, { region, accept }), filters = { region, rarityValues };
  const seriesList = async () => { const { rows, scope } = await seriesKeys({ fetchJson, remember, seriesRows, region }); return { rows: rows.filter(row => printingMatchesRarity(row, rarityValues)), scope }; };
  const series = async ranked => {
    try {
      const { rows, scope } = await seriesList(), groups = groupKeys(rows), page = groups.slice(offset, offset + limit);
      // 第一頁排名查詢回的常常就是同一批卡：直接用，不再抓一次。
      const known = [...new Set((ranked?.cards || []).map(card => card.canonicalId || card.id))];
      const cards = known.length && known.length === page.length && known.every((id, index) => id === page[index].id) ? ranked.cards.map(({ hit, ...card }) => card) : await fetchGroupCards(page, fetchJson);
      return { ...asRanked(cards.map(card => ({ ...card, matchRank: 3 })), groups, page, 'series', seriesRows.length), scope };
    } catch (error) { pager.failed = true; console.error('search full series failed; using the ranked page', error?.message || error); return null; }
  };
  // search_card_sort_keys 用和排名查詢相同的名稱條件，只回排序要的欄位。
  const nameList = async () => {
    if (now() < (keysDown[db]?.until || 0)) return { state: keysDown[db].state };
    try {
      const rows = await remember(`search-keys:${region}|${rarityValues.join(',')}|${patterns.join('|')}`, async () => {
        const list = await fetchJson('/rpc/search_card_sort_keys', { method: 'POST', body: JSON.stringify({ p_patterns: patterns, p_region: region === 'ALL' ? null : region, p_rarities: rarityValues.length ? rarityValues : null }) });
        if (!Array.isArray(list)) throw new Error('SORT_KEYS_SHAPE');
        return list;
      });
      return rows.length > NAME_KEYS_MAX ? { state: 'over' } : { state: 'whole', rows };
    } catch (error) {
      const missing = /PGRST202|SUPABASE_404/.test(error?.message || '');
      if (error?.code !== 'SEARCH_BUDGET_EXCEEDED') keysDown[db] = { until: now() + (missing ? 300000 : 60000), state: missing ? 'missing' : 'failed' };
      console.error('search sort keys failed; keeping the relevance order', error?.message || error);
      return { state: missing ? 'missing' : 'failed' };
    }
  };
  const bySeries = async ranked => {
    try { const { rows, scope } = await seriesList(); return { state: scope.shown < scope.matched ? 'over' : 'whole', rows, scope, matchedSeries: seriesRows.length, ranked }; }
    catch (error) { console.error('search full series failed; not sorting', error?.message || error); return { state: 'failed', ranked }; }
  };
  const pager = {
    failed: false,
    async before() {
      if (keyed) return asRanked(await fetchGroupCards(keyed, fetchJson), keyed, keyed, 'name');
      return match === 'series' && seriesRows.length ? series(null) : null;
    },
    after: ranked => (ranked.matchedBy === 'series' && seriesRows.length ? series(ranked) : null),
    // 先問排名查詢（和不排序時同一次查詢）：100 組以內手上就是全部；超過 3,000 組或單字不再問名單。後續頁已知排得了，直接拿名單。
    async list(askRanked) {
      const own = found => (found.rows ? { ...found, rows: found.rows.filter(row => accept(row.cardId)) } : found);
      if (match === 'series' && db === 'main' && seriesRows.length) return own(await bySeries());
      const single = patterns.some(pattern => /^%[^%_\\]%$/u.test(pattern));
      // 單字超過 100 組一定不排：100 名以後的頁直接問那一頁，就能當退路用，不必再問一次。
      if (single && offset + limit > 100) {
        const page = await askRanked({ limit, offset });
        if (Number(page?.groupCount) > 100) return { state: 'over', ranked: { ...page, at: offset } };
      }
      const early = offset && !single ? await nameList() : null;
      if (early?.state === 'over' || early?.rows?.length) return own(early);
      const ranked = await askRanked({ limit: 100, offset: 0 });
      if (!ranked) return { state: 'failed' };
      if (ranked.matchedBy === 'series') return seriesRows.length ? own(await bySeries(ranked)) : { state: 'over', ranked };
      const rows = cardGroups(ranked.cards, filters), count = Number(ranked.groupCount), byText = ranked.matchedBy === 'text';
      // 全文比對在資料庫裡每個詞只取 100 張，滿了就可能不完整。
      if (count <= rows.length && !(byText && Number(ranked.matchCount) >= 100)) return own({ state: 'whole', rows, ranked });
      if (single || byText || count > NAME_KEYS_MAX) return { state: 'over', ranked };
      return { ...own(early || await nameList()), ranked };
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
