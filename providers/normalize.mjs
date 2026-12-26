import rarityRankingsData from '../data/rarity-rankings.json' with { type: 'json' };

export const PRICE_TYPES = new Set(['listing','sale','buyback','retail','market','user_report']);

// Keep the rarity vocabulary in one place for providers and the public browse
// API. The JSON file remains the reviewable source of truth; loading it once at
// module initialization avoids a database round trip and keeps fallback mode
// deterministic.
export const RARITY_RANKINGS = rarityRankingsData;

// Catalog enrichment is deliberately normalized separately from market data.
// The database keeps source evidence and review state beside every name and
// rarity mapping so a later import cannot silently turn a reviewed value into
// an unverified one.
export const CATALOG_DATA_STATUSES = new Set(['verified','pending','incomplete']);
export const CARD_NAME_TYPES = new Set(['official','alias','romanized','search-alias']);

/** 黑白雙翼英文卡號對回日文卡號：SFN/S108-E001SSP → SFN/S108-001SSP、SFN/S108-TE01R → SFN/S108-T01R（沒打作品代號的 S108-E001 也可以）；PE 等英文推廣卡沒有日文版，回 null。 */
export const weissEnToJpNumber = number => /(?:\/[A-Z0-9]+|^[WS]E?\d+)-T?E\d/.test(number) ? number.replace(/-(T?)E(\d)/, '-$1$2') : null;

const clean = value => value == null ? null : String(value).trim() || null;
const numberOrNull = value => {
  if(value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const objectOrEmpty = value => value && typeof value === 'object' && !Array.isArray(value) ? value : {};

const RARITY_TOKEN_CACHE_MAX = 512;
const rarityTokenCache = new Map();

// ★ 留著：UNION ARENA 平行卡的 SR★、SR★★★ 是不同稀有度（其他遊戲沒有用到 ★）。
export function rarityToken(value){
  if(typeof value==='string'){
    const cached=rarityTokenCache.get(value);
    if(cached!==undefined)return cached;
  }
  const token=String(value ?? '').normalize('NFKC').toLocaleUpperCase().replace(/[\s・·._:：'’"\-]/g,'').replace(/[^\p{L}\p{N}+★]/gu,'');
  if(typeof value==='string'){
    if(rarityTokenCache.size>=RARITY_TOKEN_CACHE_MAX)rarityTokenCache.delete(rarityTokenCache.keys().next().value);
    rarityTokenCache.set(value,token);
  }
  return token;
}

export function rarityDefinition(gameId){
  const systems=RARITY_RANKINGS.systems || {};
  const key=String(gameId ?? '').trim();
  return Object.hasOwn(systems,key)?systems[key]:null;
}

function rarityEntries(definition){
  if(!definition)return [];
  if(Array.isArray(definition.entries)&&definition.entries.length)return definition.entries;
  const codes=Array.isArray(definition.canonicalCodes)?definition.canonicalCodes:[],labels=definition.canonicalLabels||{},aliases=definition.aliases||{};
  return (definition.highToLow||[]).map((group,index)=>{
    const code=String(codes[index]??group?.[0]??'').trim(),groupValues=(Array.isArray(group)?group:[]).filter(Boolean).map(String);
    return {code,label:String(labels[code]??code).trim()||code,aliases:[...new Set([...groupValues,...(Array.isArray(aliases[code])?aliases[code]:[])].filter(value=>String(value).trim()&&String(value).trim()!==code).map(String))]};
  }).filter(entry=>entry.code);
}

// RARITY_RANKINGS is read once at load, so each game's token -> entry index is built once; browse pages look rarities up
// thousands of times per request. The first entry (in ranking order) that lists a token keeps it, as a linear search would.
const rarityIndexes=new Map();
function rarityIndex(gameId){
  const key=String(gameId ?? '').trim();
  let index=rarityIndexes.get(key);
  if(!index){
    index=new Map();
    for(const entry of rarityEntries(rarityDefinition(key)))for(const candidate of [entry.code,entry.label,...(entry.aliases||[])]){const token=rarityToken(candidate);if(token&&!index.has(token))index.set(token,entry)}
    rarityIndexes.set(key,index);
  }
  return index;
}

function rarityEntry(gameId,value){
  const token=rarityToken(value);
  if(!token)return null;
  // NONE is No rarity mark (ADR 0010); a source's "None"/"none" means unknown and must not map to it.
  if(token==='NONE'&&String(value).trim()!=='NONE')return null;
  return rarityIndex(gameId).get(token)||null;
}

export function rarityCanonicalCode(gameId,value){
  const raw=String(value ?? '').trim();
  if(!raw)return null;
  return rarityEntry(gameId,raw)?.code || raw;
}

export function rarityDisplayLabel(gameId,value){
  const raw=String(value ?? '').trim(),entry=rarityEntry(gameId,raw);
  return entry?.label || raw;
}

const rarityRankIndexes=new Map();
function rarityRankIndex(gameId,definition){
  const key=String(gameId ?? '').trim();
  let index=rarityRankIndexes.get(key);
  if(!index){
    index=new Map();
    (Array.isArray(definition.highToLow)?definition.highToLow:[]).forEach((group,position)=>{for(const label of Array.isArray(group)?group:[]){const token=rarityToken(label);if(!index.has(token))index.set(token,position)}});
    rarityRankIndexes.set(key,index);
  }
  return index;
}

export function rarityRank(gameId,value){
  const raw=String(value ?? '').trim(),definition=rarityDefinition(gameId),canonical=rarityCanonicalCode(gameId,raw);
  if(!raw||!definition)return Number.MAX_SAFE_INTEGER;
  const index=rarityRankIndex(gameId,definition).get(rarityToken(canonical));
  return index===undefined?Number.MAX_SAFE_INTEGER:index;
}

export function normalizeRarityValue(gameId,value){
  const raw=value&&typeof value==='object'&&!Array.isArray(value)
    ? value.raw ?? value.sourceLabel ?? value.label ?? value.name ?? value.value ?? value.code
    : value;
  const cleanRaw=clean(raw),entry=rarityEntry(gameId,cleanRaw),code=entry?.code||cleanRaw,label=entry?.label||cleanRaw,rank=entry?rarityRank(gameId,code):Number.MAX_SAFE_INTEGER;
  return {raw:cleanRaw,code:code||null,label:label||null,rank:rank===Number.MAX_SAFE_INTEGER?null:rank,known:Boolean(entry)};
}

export function normalizeCardNameRecord(input = {}){
  const cardId = clean(input.cardId ?? input.card_id);
  const locale = clean(input.locale);
  const name = clean(input.name);
  if(!cardId || !locale || !name)return null;
  const nameType = clean(input.nameType ?? input.name_type) || 'official';
  if(!CARD_NAME_TYPES.has(nameType))throw new Error(`UNSUPPORTED_CARD_NAME_TYPE:${nameType}`);
  const dataStatus = clean(input.dataStatus ?? input.data_status) || 'incomplete';
  if(!CATALOG_DATA_STATUSES.has(dataStatus))throw new Error(`UNSUPPORTED_CATALOG_DATA_STATUS:${dataStatus}`);
  return {
    card_id: cardId,
    locale,
    name,
    name_type: nameType,
    source: clean(input.source),
    source_url: clean(input.sourceUrl ?? input.source_url),
    data_status: dataStatus,
    metadata: objectOrEmpty(input.metadata)
  };
}

export function normalizeRarityRecord(input = {}){
  const gameId = clean(input.gameId ?? input.game_id);
  const rawRarity = input.rawRarity ?? input.raw_rarity ?? input.rarity ?? input.rarityCode ?? input.rarity_code ?? input.rarityLabel ?? input.rarity_label;
  const normalized = normalizeRarityValue(gameId, rawRarity);
  if(!gameId || !normalized.code)return null;
  const dataStatus = clean(input.dataStatus ?? input.data_status) || 'incomplete';
  if(!CATALOG_DATA_STATUSES.has(dataStatus))throw new Error(`UNSUPPORTED_CATALOG_DATA_STATUS:${dataStatus}`);
  const tier = input.rarityTier ?? input.rarity_tier;
  const rarityTier = tier == null || tier === '' ? normalized.rank : numberOrNull(tier);
  const sourceRarity = rawRarity && typeof rawRarity === 'object' && !Array.isArray(rawRarity) ? rawRarity : normalized.raw;
  const metadata = objectOrEmpty(input.metadata),provenance = {
    ...metadata,
    rawRarity: sourceRarity,
    normalizedRarityCode: normalized.code,
    normalizedRarityLabel: normalized.label,
    rarityStatus: normalized.known ? 'mapped' : 'unmapped'
  };
  return {
    game_id: gameId,
    rarity_code: normalized.code,
    rarity_label: normalized.label || clean(input.rarityLabel ?? input.rarity_label),
    rarity_tier: rarityTier,
    source: clean(input.source),
    source_url: clean(input.sourceUrl ?? input.source_url),
    data_status: dataStatus,
    metadata: provenance
  };
}

export function normalizeMarketRecord(input = {}){
  const priceType = clean(input.priceType) || 'listing';
  if(!PRICE_TYPES.has(priceType)) throw new Error(`UNSUPPORTED_PRICE_TYPE:${priceType}`);
  return {
    provider: clean(input.provider),
    market: clean(input.market),
    marketplaceId: clean(input.marketplaceId),
    cardId: clean(input.cardId),
    providerCardId: clean(input.providerCardId),
    cardName: clean(input.cardName),
    cardNumber: clean(input.cardNumber),
    setCode: clean(input.setCode),
    rarity: clean(input.rarity),
    language: clean(input.language),
    priceType,
    amount: numberOrNull(input.amount),
    currency: clean(input.currency)?.toUpperCase() || null,
    shippingAmount: numberOrNull(input.shippingAmount),
    priceTwd: numberOrNull(input.priceTwd),
    shippingTwd: numberOrNull(input.shippingTwd),
    landedPriceTwd: numberOrNull(input.landedPriceTwd),
    condition: clean(input.condition),
    imageUrl: clean(input.imageUrl),
    sourceUrl: clean(input.sourceUrl),
    observedAt: input.observedAt || new Date().toISOString()
  };
}

export function withTwd(record, fx){
  const convert = (amount, currency) => {
    const n = numberOrNull(amount), rate = Number(fx?.rates?.[currency]);
    return n == null || !Number.isFinite(rate) ? null : Math.round(n * rate);
  };
  const priceTwd = convert(record.amount, record.currency);
  const shippingTwd = convert(record.shippingAmount, record.currency);
  return {...record, priceTwd, shippingTwd, landedPriceTwd: priceTwd == null ? null : priceTwd + (shippingTwd || 0)};
}

const HTML_NAMED_ENTITIES = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'", nbsp: ' ' };

/** 解碼官方 HTML 屬性中的字元實體（含雙重編碼如 &amp;#039;、&amp;quot;），最多三輪直到穩定。 */
export function decodeHtmlEntities(text){
  let current = String(text ?? '');
  for (let pass = 0; pass < 3; pass++) {
    const next = current.replace(/&(quot|amp|lt|gt|apos|nbsp|#\d+|#x[0-9a-f]+);/gi, (match, name) => {
      if (name[0] === '#') {
        const cp = name[1].toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
        return Number.isInteger(cp) && cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : match;
      }
      return HTML_NAMED_ENTITIES[name.toLowerCase()] ?? match;
    });
    if (next === current) break;
    current = next;
  }
  return current.trim();
}
