// ADR 0045：免登入收藏的批次參考價（POST /api/prices/reference）。只讀 public.price_snapshots，不打外部來源；純函式便於測試。
import { TCGDEX_PRICING_MAX_AGE_MS } from './tcgdex-pricing.mjs';
export const REFERENCE_MAX_IDS=100,REFERENCE_ID_MAX_LENGTH=128,REFERENCE_ROW_LIMIT=5000,REFERENCE_BODY_MAX_BYTES=20000;
// 來源名稱依實際回傳的列出（TCGdex 現在不回 TCGplayer）；14 天門檻與詳細頁 dropStaleTcgdexPricing 及 DB RPC 相同（ADR 0064）。
export const referenceNote=providers=>`參考價為${providers.length?` ${providers.join('／')} 的`:''}平台參考價（經 TCGdex 轉供），不是成交價、可售價或台灣行情；新台幣以今日匯率換算，快照日期為該筆參考價的記錄日；超過 14 天的標「已過期」，不計入小計。`;
export const REFERENCE_NOTE=referenceNote([]);
const PROVIDERS=new Set(['cardmarket','tcgplayer']),PROVIDER_NAMES={cardmarket:'Cardmarket',tcgplayer:'TCGplayer'};

// Trust boundary: strict shape, count, type and length checks; extra keys are rejected. Returns {ids} (deduplicated, input order) or {error}.
export function validateReferenceRequest(body){
  if(!body||typeof body!=='object'||Array.isArray(body))return {error:'請求內容必須是 JSON 物件'};
  if(Object.keys(body).some(key=>key!=='cardIds'))return {error:'只接受 cardIds 欄位'};
  const list=body.cardIds;
  if(!Array.isArray(list)||!list.length)return {error:'cardIds 必須是非空陣列'};
  if(list.length>REFERENCE_MAX_IDS)return {error:`cardIds 最多 ${REFERENCE_MAX_IDS} 筆`};
  for(const id of list)if(typeof id!=='string'||!id||id.length>REFERENCE_ID_MAX_LENGTH||/[\u0000-\u001f\u007f"\\]/.test(id))return {error:'cardIds 內含無效的卡片 ID'};
  return {ids:[...new Set(list)]};
}

// One request; the primary key (card_id, provider, variant, snapshot_date) serves the card_id filter. Newest first so a truncated page drops the oldest rows.
export function referenceQueryParams(ids){return {select:'card_id,provider,variant,currency,snapshot_date,amount',card_id:`in.(${ids.map(id=>`"${id}"`).join(',')})`,order:'snapshot_date.desc',limit:String(REFERENCE_ROW_LIMIT)}}

// sharedIds：和別張卡共用同一個 Cardmarket 商品的卡，歐元價可能是別張卡的，不列（卡牆的 price_reference_best 同一條規則）。
// Latest row per card+provider+variant (compares dates, so row order does not matter). Cards without rows get prices:[].
export function buildReferencePrices(rows,ids,{fx,amountToTwd,now=Date.now(),sharedIds=[],sharedLookupFailed=false}){
  const latest=new Map(),shared=new Set(sharedIds);
  for(const row of rows||[]){
    const amount=Number(row?.amount),date=String(row?.snapshot_date||'').slice(0,10),rawVariant=String(row?.variant||'');
    if(!row?.card_id||!PROVIDERS.has(row.provider)||/^tcgapi-/i.test(rawVariant)||!Number.isFinite(amount)||amount<=0||(row.provider==='cardmarket'&&(sharedLookupFailed||shared.has(row.card_id)))||!/^\d{4}-\d{2}-\d{2}$/.test(date))continue;
    // tcgcsv-* 與 TCGdex 各自以原始 variant 分開取最新一筆，不跨資料管道覆蓋（停用來源 tcgapi-* 已排除）。
    const isTcgcsv=row.provider==='tcgplayer'&&/^tcgcsv-/i.test(rawVariant);
    const variant=isTcgcsv?rawVariant.replace(/^tcgcsv-/i,''):rawVariant;
    const key=JSON.stringify([row.card_id,row.provider,rawVariant]),hit=latest.get(key);
    if(!hit||date>hit.snapshotDate)latest.set(key,{cardId:row.card_id,provider:row.provider,variant,...(isTcgcsv?{rawVariant}:{}),currency:row.currency,amount,amountTwd:amountToTwd(amount,row.currency,fx),snapshotDate:date,...(now-Date.parse(date)>TCGDEX_PRICING_MAX_AGE_MS?{stale:true}:{})});
  }
  const byCard=new Map(ids.map(id=>[id,[]]));
  for(const {cardId,...price} of latest.values())byCard.get(cardId)?.push(price);
  const cmp=(a,b)=>a<b?-1:a>b?1:0;
  return {cards:ids.map(cardId=>({cardId,prices:byCard.get(cardId).sort((a,b)=>cmp(a.provider,b.provider)||cmp(a.variant,b.variant)||cmp(a.rawVariant||'',b.rawVariant||''))})),meta:{exchangeRates:fx,note:referenceNote([...new Set([...latest.values()].map(p=>PROVIDER_NAMES[p.provider]))]),truncated:(rows||[]).length>=REFERENCE_ROW_LIMIT,generatedAt:new Date(now).toISOString()}};
}
