// 卡片詳情的「你可能有興趣」：依連圖（strip / set-strip）、策展對卡（group）、同系列高階稀有度（same-rarity）、同套同名其他版本（same-name）分區推薦，並提供同系列上下張（prev / next）。
// 資料庫存取由呼叫端的 fetchJson 提供（Worker 與 server.mjs 各自的 Supabase 客戶端），這個模組只有純邏輯與查詢字串。
import RESOLVED from '../data/card-related-resolved.json' with { type: 'json' };
import { BROWSE_CARD_SELECT, BROWSE_IMAGE_SELECT, BROWSE_PRINTING_SELECT, applySiblingFallbacks, buildPrintingIndex, collectCardSiblingFallbacks, hydrateBrowseCard } from './catalog-core.mjs';
import { rarityCanonicalCode, rarityDefinition, rarityRank } from './normalize.mjs';
import { rarityMatchValues } from './search-query.mjs';

export const RELATED_LIMIT = 8;
// HR（金卡、彩卡）是 CG 工作室統一製作，相鄰也不連圖，不算進插畫類稀有度。
export const ART_RARITIES = new Set(['AR', 'SAR', 'CHR', 'CSR', 'SA']);
const ASIA_REGIONS = new Set(['JP', 'TW']);

const TWIN_SERIES_MAX = 6;
const SERIES_PRINTINGS_MAX = 1500;
const AUTO_CANDIDATES = 36;
const STRIP_LIMIT = 5;
const SET_STRIP_MAX = 2;
const SAME_RARITY_LIMIT = 12;
const SAME_NAME_LIMIT = 6;

// 日版／台版官方卡圖存在 card_images，沒一起查的話推薦卡全部沒圖（舊版「你可能也在找」也是這樣）。
const CARD_WITH_PRINTINGS_SELECT = `${BROWSE_CARD_SELECT},printings:tcg_printings!tcg_printings_card_id_fkey(${BROWSE_PRINTING_SELECT}),images:card_images(${BROWSE_IMAGE_SELECT})`;

// 找同一組插畫時整個系列最多讀 200 張，但只會顯示十幾張：先只讀分組、排序要用的欄位（沒有卡圖表），選出來的再抓完整資料。
const ART_POOL_SELECT = 'id,canonicalId:canonical_id,game:game_id,seriesId:series_id,officialCardNumber:official_card_number,rarity,metadata,printings:tcg_printings!tcg_printings_card_id_fkey(cardId:card_id,region,localCardNumber:local_card_number,rarity,rarityCode:rarity_code,imageUrl:image_url,imageRehostRequired:image_rehost_required,releaseDate:release_date)';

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

const hydrateRows = rows => {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return [];
  const printingByCard = buildPrintingIndex(list.flatMap(row => row.printings || []));
  const imageByCard = new Map(list.map(row => [row.id, (row.images || []).slice().sort((a, b) => Number(Boolean(b.isPrimary)) - Number(Boolean(a.isPrimary)))]));
  return list.map(({ printings, images, ...row }) => hydrateBrowseCard(row, printingByCard, imageByCard));
};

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
  const params = new URLSearchParams({ select: CARD_WITH_PRINTINGS_SELECT, id: `in.(${inList(ids)})`, limit: String(ids.length) });
  return hydrateRows(await fetchJson(`/tcg_cards?${params}`));
}

// 策展檔解析出來的成員是 canonical id（日台連卡時常是台版那張）；同一張卡的其他版本（canonical_id 指向它）一起查回，才能挑到和目前這張同版本的對卡。
export async function loadCanonicalSiblings(fetchJson, canonicalIds) {
  if (!canonicalIds.length) return [];
  const params = new URLSearchParams({ select: CARD_WITH_PRINTINGS_SELECT, canonical_id: `in.(${inList(canonicalIds)})`, limit: '100' });
  return hydrateRows(await fetchJson(`/tcg_cards?${params}`));
}

// card 在策展解析結果裡的群組（用 card.id 或 canonicalId 查）。
export function curatedGroupsFor(card, resolved = RESOLVED) {
  const cards = resolved?.cards || {};
  return cards[card.id] || cards[card.canonicalId] || [];
}

const artRarityCode = card => String((card?.game ? topRarityCode(card) : null) || card?.rarity || '').trim().toUpperCase();

const cardNumberRaw = card => String(card?.officialCardNumber ?? card?.printings?.[0]?.localCardNumber ?? '').trim();

// 卡號拆成「前綴＋尾端數字」：寶可夢 201 → ('', 201)；Union Arena EX17BT/REZ-2-009 → ('EX17BT/REZ-2-', 9)。
const splitCardNumber = raw => {
  const m = String(raw || '').trim().match(/^(.*?)(\d+)$/);
  return m ? { prefix: m[1], n: parseInt(m[2], 10), width: m[2].length } : null;
};

const stageRank = card => {
  const stage = String(card?.metadata?.art?.stage || '').trim().toLowerCase();
  if (stage === 'basic' || stage === 'たね' || stage === '基礎') return 0;
  if (stage === 'stage1' || stage === 'stage 1' || stage === '1進化' || stage === '1階進化') return 1;
  if (stage === 'stage2' || stage === 'stage 2' || stage === '2進化' || stage === '2階進化') return 2;
  return 99;
};

const compareCardsInStrip = (a, b) =>
  stageRank(a) - stageRank(b) ||
  cardNumberRaw(a).localeCompare(cardNumberRaw(b), 'en', { numeric: true }) ||
  String(a.id).localeCompare(String(b.id));

// 同一組插畫（純函式）：同系列、插畫類稀有度（AR/SAR/CHR/CSR/SA）、同一位畫家的卡算一組，至少 2 張。
// 不再要求進化關係或卡號相鄰：實測（2026-12-08，全寶可夢 91 個系列）那兩個條件會漏掉三神鳥 105/107/108、索財靈＋賽富豪ex、
// 卡蒂狗＋沙儷這類明顯成組的插畫，也沒讓結果更準；畫面文案只說「同一位畫家畫的」，不宣稱一定連成一幅圖。
// 組內依進化階段（Basic→Stage1→Stage2）再依卡號排序。
export function artStrips(cards = []) {
  const buckets = new Map(), seen = new Set();
  for (const c of cards || []) {
    const ill = String(c?.metadata?.art?.illustrator || '').trim();
    if (!c?.id || seen.has(c.id) || !ill || !ART_RARITIES.has(artRarityCode(c))) continue;
    seen.add(c.id);
    const key = `${c.seriesId || ''}|${ill.toLowerCase()}`;
    (buckets.get(key) || buckets.set(key, []).get(key)).push(c);
  }
  const strips = [...buckets.values()].filter(group => group.length >= 2).map(group => group.sort(compareCardsInStrip));
  strips.sort((x, y) =>
    cardNumberRaw(x[0]).localeCompare(cardNumberRaw(y[0]), 'en', { numeric: true }) ||
    String(x[0].id).localeCompare(String(y[0].id))
  );
  return strips;
}

export function stripFor(card, cards = []) {
  if (!card?.id || !String(card.metadata?.art?.illustrator || '').trim()) return [];
  const pool = [];
  const seen = new Set();
  for (const c of cards || []) {
    if (!c?.id || seen.has(c.id)) continue;
    seen.add(c.id);
    pool.push(c.id === card.id && !c.metadata?.art ? { ...c, metadata: card.metadata } : c);
  }
  if (!seen.has(card.id)) pool.push(card);
  return artStrips(pool).find(s => s.some(c => c.id === card.id)) || [];
}

// 確保傳進 relatedForCard 的 card 具有請求那張實體卡的 id、seriesId、officialCardNumber、region 與 metadata。
export async function resolveCardForRelated(card, requestedId, fetchJson) {
  if (!card) return null;
  const id = requestedId || card.id;
  let target = card;
  // 正式站的卡片物件可能是 id 換成台版、系列與地區卻還是日版（canonical）的合併物件：一律以這張卡自己的 printing 為準。
  const ownPrinting = (card.printings || []).find(p => p.cardId === id);
  if (id !== card.id || (ownPrinting && (ownPrinting.seriesId !== card.seriesId || ownPrinting.region !== card.region))) {
    const printing = ownPrinting;
    target = {
      ...card,
      id,
      ...(printing ? {
        seriesId: printing.seriesId || card.seriesId,
        officialCardNumber: printing.localCardNumber || card.officialCardNumber,
        region: printing.region || card.region
      } : {})
    };
    // 只留這張實體卡那個地區的 printing，免得 relatedSeriesIds 把其他地區的系列也算進「同稀有度」。
    const region = target.region;
    if (region && Array.isArray(card.printings)) target.printings = card.printings.filter(p => p.cardId === id || p.region === region);
  }
  if (fetchJson) {
    try {
      const safeId = String(id).replace(/[(),"\\]/g, '');
      if (safeId) {
        const rows = await fetchJson(`/tcg_cards?${new URLSearchParams({
          select: 'id,seriesId:series_id,officialCardNumber:official_card_number,rarity,nameZh:name_zh,nameJa:name_ja,nameEn:name_en,metadata',
          id: `eq.${safeId}`,
          limit: '1'
        })}`);
        const row = Array.isArray(rows) ? rows[0] : null;
        if (row) {
          target = {
            ...target,
            seriesId: row.seriesId || target.seriesId,
            officialCardNumber: row.officialCardNumber || target.officialCardNumber,
            metadata: row.metadata ?? target.metadata,
            rarity: row.rarity || target.rarity,
            nameZh: row.nameZh || target.nameZh,
            nameJa: row.nameJa || target.nameJa,
            nameEn: row.nameEn || target.nameEn
          };
        }
      }
    } catch {}
  }
  return target;
}

const publicCard = (card, extra = {}) => ({
  id: card.id,
  canonicalId: card.canonicalId || card.id,
  game: card.game,
  seriesId: card.seriesId,
  officialCardNumber: card.officialCardNumber,
  nameZh: card.nameZh,
  nameJa: card.nameJa,
  nameEn: card.nameEn,
  rarity: topRarityCode(card) || card.rarity || null,
  region: card.region || null,
  imageUrl: card.imageUrl || null,
  ...(card.fallbackImageUrls?.length ? { fallbackImageUrls: card.fallbackImageUrls } : {}),
  ...(card.fallbackImageRegions?.length ? { fallbackImageRegions: card.fallbackImageRegions } : {}),
  ...(card.metadata?.art?.illustrator ? { illustrator: card.metadata.art.illustrator } : {}),
  ...extra
});

const cloneForFallbacks = card => ({
  ...card,
  ...(card.fallbackImageUrls ? { fallbackImageUrls: [...card.fallbackImageUrls] } : {}),
  ...(card.fallbackImageRegions ? { fallbackImageRegions: [...card.fallbackImageRegions] } : {})
});

const numberSpellings = (prefix, n, width) => [...new Set([String(n), String(n).padStart(width, '0'), String(n).padStart(3, '0')].map(d => prefix + d))];

const pickNeighbor = (rows, prefix, targetInt, preferredLen, selfId) => {
  const candidates = (rows || []).filter(r => {
    if (!r || r.id === selfId) return false;
    const num = splitCardNumber(cardNumberRaw(r));
    return num !== null && num.prefix === prefix && num.n === targetInt;
  });
  if (!candidates.length) return null;
  candidates.sort((a, b) => {
    const aMatch = cardNumberRaw(a).length === preferredLen ? 0 : 1;
    const bMatch = cardNumberRaw(b).length === preferredLen ? 0 : 1;
    return aMatch - bMatch || String(a.id).localeCompare(String(b.id));
  });
  return candidates[0];
};

const sliceStripAroundCurrent = (strip, currentId) => {
  if (strip.length <= STRIP_LIMIT) return strip;
  const idx = strip.findIndex(c => c.id === currentId);
  if (idx < 0) return strip.slice(0, STRIP_LIMIT);
  const start = Math.max(0, Math.min(idx - Math.floor(STRIP_LIMIT / 2), strip.length - STRIP_LIMIT));
  return strip.slice(start, start + STRIP_LIMIT);
};

// 只看這張卡自己那筆 printing 的地區（同一張卡的其他地區 printing 不算，否則美版會被當成日版）。
const cardHasRegion = (card, region) =>
  ((card.printings || []).find(p => p.cardId === card.id)?.region || card.region) === region;

// 回 { data: [卡片…], meta: { groups: [{id,label}], prev, next, partial? } }；各分區有自己的上限，limit 只限制策展對卡（group）那一區。
// 每一路資料庫查詢各有 try/catch，單一路失敗只丟掉該分區並標 meta.partial（呼叫端不快取）。
export async function relatedForCard({ card, seriesList = [], fetchJson, resolved = RESOLVED, limit = RELATED_LIMIT, log = () => {} }) {
  const groups = curatedGroupsFor(card, resolved);
  const wanted = [];
  for (const group of groups) {
    for (const id of group.cardIds || []) wanted.push({ id, groupId: group.groupId, label: group.label });
  }

  let partial = false;
  const autoCode = topRarityCode(card);
  const curNumRaw = cardNumberRaw(card);
  const curNum = splitCardNumber(curNumRaw);
  const curNumInt = curNum ? curNum.n : null;
  const prevInt = curNumInt !== null && curNumInt > 0 ? curNumInt - 1 : null;
  const nextInt = curNumInt !== null ? curNumInt + 1 : null;
  const nameZhClean = String(card.nameZh || '').trim();
  const nameJaClean = String(card.nameJa || '').trim();
  const sameNameCol = nameZhClean ? 'name_zh' : nameJaClean ? 'name_ja' : null;
  const sameNameVal = (nameZhClean || nameJaClean).replace(/[\u0000-\u001f\u007f]/g, '');

  // 台版、美版卡多半沒有畫家資料：向同一張卡（同 canonical）有畫家資料的版本（通常是日版）借，用它的系列找同一組插畫，再換回目前地區的版本。
  const loadArtDonor = async () => {
    if (card.metadata?.art || !ART_RARITIES.has(artRarityCode(card))) return null;
    try {
      const params = new URLSearchParams({ select: CARD_WITH_PRINTINGS_SELECT, canonical_id: `eq.${card.canonicalId || card.id}`, 'metadata->art': 'not.is.null', limit: '5' });
      return hydrateRows(await fetchJson(`/tcg_cards?${params}`)).find(c => c.id !== card.id && (c.canonicalId || c.id) === (card.canonicalId || card.id) && c.seriesId && String(c.metadata?.art?.illustrator || '').trim()) || null;
    } catch (error) {
      partial = true;
      log('related art donor failed', error?.message || error);
      return null;
    }
  };
  let artDonor = null;
  let artCard = card;

  const loadArt = async target => {
    if (!target.seriesId || !target.metadata?.art) return [];
    try {
      const params = new URLSearchParams({
        select: ART_POOL_SELECT,
        series_id: `eq.${target.seriesId}`,
        'metadata->art': 'not.is.null',
        order: 'official_card_number.asc,id.asc',
        limit: '200'
      });
      return hydrateRows(await fetchJson(`/tcg_cards?${params}`)).map(row => ({ ...row, poolOnly: true }));
    } catch (error) {
      partial = true;
      log('related art failed', error?.message || error);
      return [];
    }
  };

  const loadPrevNext = async () => {
    if (!card.seriesId || curNumInt === null) return [];
    try {
      const spellings = [
        ...(prevInt !== null ? numberSpellings(curNum.prefix, prevInt, curNum.width) : []),
        ...(nextInt !== null ? numberSpellings(curNum.prefix, nextInt, curNum.width) : [])
      ];
      if (!spellings.length) return [];
      const params = new URLSearchParams({
        select: CARD_WITH_PRINTINGS_SELECT,
        series_id: `eq.${card.seriesId}`,
        official_card_number: `in.(${inList(spellings)})`,
        limit: '10'
      });
      return hydrateRows(await fetchJson(`/tcg_cards?${params}`));
    } catch (error) {
      partial = true;
      log('related prev/next failed', error?.message || error);
      return [];
    }
  };

  const loadAutoIds = async () => {
    if (!card.game || !autoCode || !isHighRarity(card.game, autoCode)) return [];
    try {
      const seriesIds = relatedSeriesIds(card, seriesList);
      return pickAutoRelatedIds(card, await loadSeriesPrintings(fetchJson, seriesIds, rarityMatchValues([autoCode])), seriesIds);
    } catch (error) {
      partial = true;
      log('related auto failed', error?.message || error);
      return [];
    }
  };

  const loadSameName = async () => {
    if (!card.seriesId || !sameNameCol || !sameNameVal) return [];
    try {
      const params = new URLSearchParams({
        select: CARD_WITH_PRINTINGS_SELECT,
        series_id: `eq.${card.seriesId}`,
        [sameNameCol]: `eq.${sameNameVal}`,
        order: 'official_card_number.asc,id.asc',
        limit: '10'
      });
      return hydrateRows(await fetchJson(`/tcg_cards?${params}`));
    } catch (error) {
      partial = true;
      log('related same-name failed', error?.message || error);
      return [];
    }
  };

  // 借來的整組換成目前這張卡的地區版本（沒有該地區版本就留原卡）；畫家資料跟著帶過去，借資料的那張換成目前這張卡。
  let artSiblings = [];
  const artCanonicalIds = new Set();
  const localizeStrips = async strips => {
    const region = card.region || card.printings?.[0]?.region || null;
    const members = strips.flat(), canon = [...new Set(members.map(c => c.canonicalId || c.id))];
    canon.forEach(cid => artCanonicalIds.add(cid));
    let sibs = [];
    try { sibs = await loadCanonicalSiblings(fetchJson, canon); } catch (error) { partial = true; log('related art siblings failed', error?.message || error); }
    artSiblings = sibs;
    const inRegion = c => c.region === region || (c.printings || []).some(p => p.region === region);
    const pick = c => {
      if (c.id === artDonor.id) return { ...card, metadata: { ...(card.metadata || {}), art: c.metadata.art } };
      const sib = region ? sibs.find(s => (s.canonicalId || s.id) === (c.canonicalId || c.id) && s.id !== c.id && inRegion(s)) : null;
      return sib ? { ...sib, metadata: { ...(sib.metadata || {}), art: c.metadata?.art } } : c;
    };
    return strips.map(s => s.map(pick));
  };

  const [artRows, prevNextRows, autoIds, sameNameRows] = await Promise.all([
    loadArtDonor().then(donor => {
      artDonor = donor;
      artCard = donor || card;
      return loadArt(artCard);
    }),
    loadPrevNext(),
    loadAutoIds(),
    loadSameName()
  ]);

  // 選出來要顯示的連圖卡；完整資料和下面的推薦卡一起抓。
  const shownStrips = [];
  const seenIds = new Set();
  const seenCanonical = new Set();
  const markSeen = c => {
    seenIds.add(c.id);
    seenCanonical.add(c.canonicalId || c.id);
  };

  // 1. strip & 2. set-strip
  let allStrips = [];
  if (artCard.metadata?.art && (artRows.length || String(artCard.metadata.art.illustrator || '').trim())) {
    const pool = [];
    const poolIds = new Set();
    for (const row of artRows) {
      if (!row?.id || poolIds.has(row.id)) continue;
      poolIds.add(row.id);
      pool.push(row.id === artCard.id && !row.metadata?.art ? { ...row, metadata: artCard.metadata } : row);
    }
    if (!poolIds.has(artCard.id)) pool.push(artCard);
    allStrips = artStrips(pool);
  }
  if (artDonor && allStrips.length) allStrips = await localizeStrips(allStrips);

  const myStripRaw = allStrips.find(s => s.some(c => c.id === card.id)) || [];
  if (myStripRaw.length >= 2) {
    for (const c of sliceStripAroundCurrent(myStripRaw, card.id)) {
      markSeen(c);
      shownStrips.push([c, { reason: 'strip', ...(c.id === card.id ? { current: true } : {}) }]);
    }
  }

  // 整條連圖（含超過 5 張沒顯示的）都算看過，策展對卡不再重複列出同一批卡的其他地區版本。
  for (const c of myStripRaw) { seenIds.add(c.id); seenCanonical.add(c.canonicalId || c.id); }

  // Current card must never appear outside `strip`
  seenIds.add(card.id);
  seenCanonical.add(card.canonicalId || card.id);

  const curArtRarity = artRarityCode(card);
  const otherStrips = allStrips.filter(s =>
    !s.some(c => c.id === card.id) &&
    (!curArtRarity || s.some(c => artRarityCode(c) === curArtRarity))
  );
  let setStripIndex = 0;
  for (const s of otherStrips) {
    if (setStripIndex >= SET_STRIP_MAX) break;
    const clean = s.filter(c => !seenIds.has(c.id)).slice(0, STRIP_LIMIT);
    if (clean.length < 2) continue;
    for (const c of clean) {
      markSeen(c);
      shownStrips.push([c, { reason: 'set-strip', strip: setStripIndex }]);
    }
    setStripIndex++;
  }

  const stripIds = shownStrips.flatMap(([c]) => (c.poolOnly ? [c.id] : []));
  const ids = [...new Set([...[...wanted.map(w => w.id), ...autoIds].filter(id => id !== card.id), ...stripIds])];
  const groupIds = [...new Set(wanted.map(w => w.id))];
  let loaded = [], siblings = [];
  if (ids.length) {
    const [cards, sibs] = await Promise.all([
      loadRelatedCards(fetchJson, ids).catch(error => { partial = true; log('related cards failed', error?.message || error); return []; }),
      loadCanonicalSiblings(fetchJson, groupIds).catch(error => { partial = true; log('related siblings failed', error?.message || error); return []; })
    ]);
    loaded = cards;
    siblings = sibs;
  }
  const byId = new Map(loaded.map(c => [c.id, c]));
  const siblingsOf = new Map();
  for (const c of siblings) if (c.id !== card.id) (siblingsOf.get(c.canonicalId) || siblingsOf.set(c.canonicalId, []).get(c.canonicalId)).push(c);
  const outEntries = shownStrips.flatMap(([c, extra]) => {
    const full = c.poolOnly ? byId.get(c.id) : c;
    return full ? [[cloneForFallbacks(full), extra]] : [];
  });

  // 3. group (curated, region-filtered when any same-region members exist)
  const groupLimit = Math.min(RELATED_LIMIT, limit);
  const curRegion = card.region || card.printings?.[0]?.region || null;
  let groupCount = 0;
  for (const group of groups) {
    if (groupCount >= groupLimit) break;
    const members = (group.cardIds || [])
      .filter(id => id !== card.id)
      .flatMap(id => [byId.get(id), ...(siblingsOf.get(id) || [])])
      .filter(m => m && m.id !== card.id);
    // 同地區優先；日版、台版卡圖與卡號相同算同一層；其他地區（美版）只在前兩層都沒有成員時才用。
    const tier = m => !curRegion || cardHasRegion(m, curRegion) ? 0 : ASIA_REGIONS.has(curRegion) && [...ASIA_REGIONS].some(r => cardHasRegion(m, r)) ? 1 : 2;
    const best = Math.min(...members.map(tier));
    const chosen = members.filter(m => tier(m) === best);
    for (const m of chosen) {
      if (groupCount >= groupLimit) break;
      const key = m.canonicalId || m.id;
      if (seenIds.has(m.id) || seenCanonical.has(key)) continue;
      markSeen(m);
      outEntries.push([cloneForFallbacks(m), { reason: 'group', ...(group.label ? { groupLabel: group.label } : {}) }]);
      groupCount++;
    }
  }

  // 4. same-rarity
  let sameRarityCount = 0;
  for (const id of autoIds) {
    if (sameRarityCount >= SAME_RARITY_LIMIT) break;
    const found = byId.get(id);
    if (!found) continue;
    const key = found.canonicalId || found.id;
    if (seenIds.has(found.id) || seenCanonical.has(key)) continue;
    markSeen(found);
    outEntries.push([cloneForFallbacks(found), { reason: 'same-rarity' }]);
    sameRarityCount++;
  }

  // 5. same-name (same series, any rarity, different card ids)
  let sameNameCount = 0;
  for (const found of sameNameRows) {
    if (sameNameCount >= SAME_NAME_LIMIT) break;
    if (!found || seenIds.has(found.id)) continue;
    seenIds.add(found.id);
    outEntries.push([cloneForFallbacks(found), { reason: 'same-name' }]);
    sameNameCount++;
  }

  const prevCard = prevInt !== null ? pickNeighbor(prevNextRows, curNum.prefix, prevInt, curNumRaw.length, card.id) : null;
  const nextCard = nextInt !== null ? pickNeighbor(prevNextRows, curNum.prefix, nextInt, curNumRaw.length, card.id) : null;
  const prevClone = prevCard ? cloneForFallbacks(prevCard) : null;
  const nextClone = nextCard ? cloneForFallbacks(nextCard) : null;

  // 寶可夢台版推薦卡與上下張：依 ADR 0031 補充，只有本身已有合規原圖可先嘗試的台版卡才查同作品層日版作備用圖（原圖維護失聯時切換並標示）；
  // 沒有原圖的卡須仰賴 separateBorrowedArt 已分離的核准借圖（ADR 0078），未核准的無圖台版卡不借圖也不查兄弟卡；日版或其他地區不反向借圖。
  const twPokemonCards = [...outEntries.map(([c]) => c), prevClone, nextClone]
    .filter(c => c?.game === 'pokemon' && cardHasRegion(c, 'TW') && Boolean(c.imageUrl) && !c.fallbackImageRegions?.includes('JP'));
  if (twPokemonCards.length) {
    const fetchedCanon = new Set([...(ids.length ? groupIds : []), ...artCanonicalIds]);
    const missingCanon = [...new Set(twPokemonCards.map(c => c.canonicalId || c.id).filter(cid => cid && !fetchedCanon.has(cid)))];
    const extraSibs = missingCanon.length
      ? await loadCanonicalSiblings(fetchJson, missingCanon).catch(error => {
          partial = true;
          log('related fallback siblings failed', error?.message || error);
          return [];
        })
      : [];
    const jpSiblingMap = new Map();
    for (const [key, list] of collectCardSiblingFallbacks([...artSiblings, ...siblings, ...extraSibs], new Set(twPokemonCards.map(c => c.id)))) {
      const jpOnly = list.filter(item => item.region === 'JP');
      if (jpOnly.length) jpSiblingMap.set(key, jpOnly);
    }
    for (const c of twPokemonCards) applySiblingFallbacks(c, jpSiblingMap);
  }

  const data = outEntries.map(([c, extra]) => publicCard(c, extra));
  const prev = prevClone ? publicCard(prevClone) : null;
  const next = nextClone ? publicCard(nextClone) : null;

  return {
    data,
    meta: {
      groups: groups.map(g => ({ id: g.groupId, label: g.label })),
      prev,
      next,
      ...(partial ? { partial: true } : {})
    }
  };
}
