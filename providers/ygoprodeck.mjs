const CACHE_MS = 24 * 60 * 60 * 1000;

function numeric(value){
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function yugiohPasscode(card){
  const fromId=/^yugioh-ygoprodeck-(\d+)$/.exec(String(card?.id||'').trim())?.[1];
  return [card?.providerId,card?.officialCardNumber,fromId].map(v=>String(v||'').trim()).find(v=>/^\d+$/.test(v))||null;
}

/** 建立獨立的 YGOPRODeck 查詢器，支援注入 fetchFn 與 now 以便 Worker 與測試隔離快取。 */
export function createYgoProDeckClient({fetchFn=null,now=Date.now,cacheMs=CACHE_MS,maxEntries=300}={}){
  const cache=new Map();
  const cap=Math.max(1,Math.floor(Number(maxEntries)||300));
  return async function searchYgoProDeckWithClient(query,{limit=10,fetchFn:callFetch=null,mode='fname'}={}){
    const q=String(query||'').trim();
    if(mode==='id'){
      if(!/^\d+$/.test(q)) throw new Error('YGOPRODECK_INVALID_ID');
    }else if(q.length<2){
      throw new Error('YGOPRODECK_QUERY_TOO_SHORT');
    }
    const key=mode==='id'?`id:${q}`:mode==='name'?`name:${q.toLowerCase()}`:`${q.toLowerCase()}:${limit}`;
    const hit=cache.get(key);
    if(hit&&hit.expiresAt>now()) return hit.data;
    if(hit) cache.delete(key);

    const url=new URL('https://db.ygoprodeck.com/api/v7/cardinfo.php');
    if(mode==='id'){
      url.searchParams.set('id',q);
    }else if(mode==='name'){
      url.searchParams.set('name',q);
    }else{
      url.searchParams.set('fname',q);
      url.searchParams.set('num',String(Math.min(Math.max(Number(limit)||10,1),20)));
      url.searchParams.set('offset','0');
    }
    const impl=callFetch||fetchFn||globalThis.fetch;
    const response=await impl(url,{headers:{Accept:'application/json','User-Agent':'CardScope/1.0'},signal:AbortSignal.timeout(12000)});
    if(!response.ok){
      if(response.status===400) return [];
      throw new Error(`YGOPRODECK_${response.status}`);
    }
    const body=await response.json();
    const observedAt=new Date(now()).toISOString();
    const data=(body.data||[]).map(card=>({
      provider:'ygoprodeck',
      game:'yugioh',
      providerCardId:String(card.id),
      name:card.name,
      type:card.type||null,
      race:card.race||null,
      attribute:card.attribute||null,
      archetype:card.archetype||null,
      description:card.desc||null,
      imageUrl:card.card_images?.[0]?.image_url_small||null,
      imageRehostRequired:true,
      sets:(card.card_sets||[]).map(set=>({
        setName:set.set_name||null,
        setCode:set.set_code||null,
        rarity:set.set_rarity||null,
        rarityCode:set.set_rarity_code||null,
        setPriceUsd:numeric(set.set_price)
      })),
      referencePrices:{
        cardmarketEur:numeric(card.card_prices?.[0]?.cardmarket_price),
        tcgplayerUsd:numeric(card.card_prices?.[0]?.tcgplayer_price),
        ebayUsd:numeric(card.card_prices?.[0]?.ebay_price),
        amazonUsd:numeric(card.card_prices?.[0]?.amazon_price),
        coolstuffincUsd:numeric(card.card_prices?.[0]?.coolstuffinc_price)
      },
      priceType:'market',
      priceNote:'referencePrices 是 YGOPRODeck 彙整各平台的跨版本最低價，不能當成某個版本的價格；單一版本只能用 sets[].setPriceUsd（來源平台未標示）。不是 CardSeek 驗證成交價。',
      observedAt
    }));
    cache.delete(key);
    cache.set(key,{data,expiresAt:now()+cacheMs});
    if(cache.size>cap){
      const current=now();
      for(const [entryKey,entry] of cache)if(entry.expiresAt<=current)cache.delete(entryKey);
      while(cache.size>cap)cache.delete(cache.keys().next().value);
    }
    return data;
  };
}

const defaultSearchYgoProDeck=createYgoProDeckClient();

export async function searchYgoProDeck(query,{limit=10,fetchFn=null,mode='fname'}={}){
  return defaultSearchYgoProDeck(query,{limit,fetchFn,mode});
}


// 單一版本都查不到 set price 時的退路：YGOPRODeck 彙整的平台跨版本最低價。一定要標成跨版本，不能當成某個版本的價格。
export function crossVersionLowestPrices(match){
  const prices=match?.referencePrices||{};
  return [['TCGplayer',prices.tcgplayerUsd,'USD'],['Cardmarket',prices.cardmarketEur,'EUR']].filter(([,amount])=>amount!=null).map(([market,amount,currency])=>({market,amount,currency}));
}

const rarityKey=value=>String(value||'').toLowerCase().replace(/[^a-z0-9]/g,'');
// 依該 printing 的卡號（set code）＋稀有度，從 card_sets 精確配對 set_price（YGOPRODeck 文件只寫「$ value」，不標平台）。
// 沒有稀有度時只在該卡號唯一一筆才配；同卡號同稀有度有多筆但價格不同、或配不到，一律回 null，不猜。
export function matchYgoprodeckSet(sets,{number,rarity}={}){
  const code=String(number||'').trim().toUpperCase();
  if(!code) return null;
  const sameCode=(sets||[]).filter(set=>String(set.setCode||'').toUpperCase()===code);
  const wanted=rarityKey(rarity);
  const hits=wanted?sameCode.filter(set=>rarityKey(set.rarity)===wanted||(rarityKey(set.rarityCode)&&rarityKey(set.rarityCode)===wanted)):sameCode.length===1?sameCode:[];
  const priced=hits.filter(set=>set.setPriceUsd!=null);
  return priced.length&&priced.every(set=>set.setPriceUsd===priced[0].setPriceUsd)?priced[0]:null;
}
