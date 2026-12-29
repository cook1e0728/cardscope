function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
function localPrice(v,tight){return typeof I18N!=='undefined'&&I18N.money?I18N.money(v,tight):`NT$${tight?'':' '}${Math.round(Number(v)).toLocaleString('en-US')}`}
const uiLocal={get(key,fallback){try{return localStorage.getItem(key)||fallback}catch{return fallback}},set(key,value){try{localStorage.setItem(key,value);return true}catch{return false}}};
// ⓘ 說明按鈕的標記由 ui-actions.js 的 window.infoTip 產生；沒載入時（單元測試）就不顯示。
const tipMarkup=(label,body)=>typeof window!=='undefined'&&window.infoTip?window.infoTip(label,body):'';
let cardViewMode='grid',cardGroupMode='none',wallMixed=false;
let activeDetailCardId=null,detailReturnCardId=null,activeDetailViewingRegion='',activeDetailPrintingId='';
let favoritesOnly=uiLocal.get('cardscope-favorites-only','0')==='1';
const legacyFavoriteIds=readUiArray('cardscope-favorites');
const watchlist=readUiObject('cardscope-watchlist');
const watchlistMeta=readUiObject('cardscope-watchlist-meta');
let syncState=null; // 雲端同步的本機狀態；在下方「雲端同步」區塊讀入（需要 CollectionStore）
const rarityOptionMemory=new Map();

function rarityOptionScopeKey(){
  const region=document.getElementById('browseRegion')?.value||'all';
  const seriesId=typeof browse!=='undefined'&&browse?.seriesId||'';
  return `${typeof game!=='undefined'?game:'all'}|${region}|${seriesId}`;
}

function rememberRarityOptions(){
  const select=document.getElementById('rarityFilter');
  if(!select||typeof game==='undefined'||game==='all')return;
  const key=rarityOptionScopeKey(),known=rarityOptionMemory.get(key)||new Map();
  [...select.options].forEach(option=>{
    if(option.value==='all')return;
    known.set(option.value,{value:option.value,label:option.textContent});
  });
  rarityOptionMemory.set(key,known);
}

function restoreRarityOptions(){
  const select=document.getElementById('rarityFilter');
  if(!select||typeof game==='undefined'||game==='all')return;
  rememberRarityOptions();
  const known=rarityOptionMemory.get(rarityOptionScopeKey());
  if(!known||known.size<=Math.max(0,select.options.length-1))return;
  const selected=select.value,fragment=document.createDocumentFragment(),makeOption=(label,value)=>{const option=document.createElement('option');option.value=value;option.textContent=label;return option};
  fragment.append(makeOption(t('全部稀有度'),'all'));
  known.forEach(option=>fragment.append(makeOption(option.label,option.value)));
  select.replaceChildren(fragment);
  select.value=known.has(selected)?selected:'all';
}

function installRarityOptionMemory(){
  const select=document.getElementById('rarityFilter');
  if(!select||select.dataset.rarityMemoryReady)return;
  select.dataset.rarityMemoryReady='1';
  if(typeof MutationObserver==='undefined'){rememberRarityOptions();return}
  const observer=new MutationObserver(restoreRarityOptions);
  observer.observe(select,{childList:true});
  select.addEventListener('change',rememberRarityOptions);
  rememberRarityOptions();
}

function installDetailModalAccessibility(){
  const modal=document.getElementById('modal');
  if(!modal||modal.dataset.a11yReady)return;
  modal.dataset.a11yReady='1'; // 對話框語意只放在裡面的 .dialog，外層不再重複一層同名 dialog（體檢 HCI-02）
  const sync=()=>modal.setAttribute('aria-hidden',String(!modal.classList.contains('open')));
  if(typeof MutationObserver==='undefined'){sync();return}
  new MutationObserver(sync).observe(modal,{attributes:true,attributeFilter:['class']});
  sync();
}

const renderSeriesForSelectedGame=series;
series=function(){
  if(game!=='all')return renderSeriesForSelectedGame();
  const host=$('series'),controls=document.getElementById('seriesControls');
  if(controls)controls.remove();
  if(host){host.classList.add('series-nav-host');host.innerHTML=`<div class="browse-gate"><b>${t('商品與系列會依 IP 分開')}</b><span>${t('先選擇單一遊戲，這裡才會顯示該 IP 的系列、版本與最近瀏覽。')}</span></div>`}
};

function readUiArray(key){try{const value=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(value)?value.map(String):[]}catch{return[]}}
function readUiObject(key){try{const value=JSON.parse(localStorage.getItem(key)||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return{}}}
// ADR 0044 Q12：畫面一律顯示稀有度代碼（SAR），全名放 title；NONE 顯示「無標記」。沿用 index.html 的 rarityCanonicalCode／rarityRankings。
function rarityInfo(raw,gameId){
  const value=String(raw??'').trim();
  if(!value)return{code:'',text:'',full:''};
  const code=typeof rarityCanonicalCode==='function'?rarityCanonicalCode(gameId,value):value,definition=typeof rarityRankings!=='undefined'&&rarityRankings.systems?.[gameId]||{};
  if(code==='NONE'||value==='無標記'||value===t('無標記'))return{code:'NONE',text:t('無標記'),full:t('沒有稀有度標記')};
  return{code,text:code,full:value!==code?value:(definition.canonicalLabels?.[code]||definition.aliases?.[code]?.[0]||'')};
}
function rarityMarkup(raw,gameId,showFull=false){
  const info=rarityInfo(raw,gameId),full=info.full&&info.full!==info.text?info.full:'';
  if(!info.text)return '';
  return `<abbr class="rarity-code"${full?` title="${e(full)}"`:''}>${e(info.text)}</abbr>${showFull&&full&&info.code!=='NONE'?`<small class="meta rarity-full">（${e(full)}）</small>`:''}`;
}
function cardRarityRaw(card){const shown=wallPrinting(card);if(shown&&(shown.metadata?.release||(card.printings||[]).some(p=>p.region!==shown.region)))return String(shown.rarity||'');return String(shown?.rarity||card.rarity||card.printings?.find(printing=>printing.rarity)?.rarity||'')}
const RARITY_PENDING=t('稀有度待補');
function cardRarityLabel(card){return rarityInfo(cardRarityRaw(card),cardGameId(card)).code||RARITY_PENDING}
function cardRarityMarkup(card){return rarityMarkup(cardRarityRaw(card),cardGameId(card))||RARITY_PENDING}
// DP-era Japanese cards print no number (metadata.numberStatus 'not-printed'); only a missing value is '卡號待補'.
// metadata.release 是遊戲王日版卡牆（測試版）的收錄資料；開關關著時伺服器不會給，用到它的地方都不會出現。
function cardNumberLabel(card){if((card?.__collection||card?.__watchlistSnapshot)&&(card?.game?.id||card?.game)==='yugioh')return printedNumber('yugioh',wallPrinting(card)?.localCardNumber||card.officialCardNumber);const shown=wallPrinting(card);if(shown?.metadata?.release&&!shown.localCardNumber)return t('未印卡號');return shown?.localCardNumber||card.officialCardNumber||card.printings?.find(printing=>printing.localCardNumber)?.localCardNumber||(card.notPrinted||card.metadata?.numberStatus==='not-printed'?t('未印卡號'):t('卡號待補'))}
function cardPriceLabel(price){return price&&Number.isFinite(Number(price.price))&&price.currency?t('{currency} {price} 買取',{currency:e(price.currency),price:Number(price.price).toLocaleString()}):''}
// 卡牆參考價（只有寶可夢）：browse 回應的 referencePrice＝該 printing 最新一筆 Cardmarket 每日快照（EUR，14 天內）；有 amountTwd 時以新台幣為主。格狀只留一行「NT$ 金額＋來源平台名（Cardmarket／TCGplayer；使用者回饋縮寫看不懂）＋極短版本」，原幣、觀測日、完整來源名放 title／aria-label／滑過或長按（:active）提示，清單模式保留原幣；沒有資料就不顯示，不放 0。
// Cardmarket 沒有這張卡的價格時，改用 TCGplayer 美元市價（TCGdex 或 TCGCSV 轉供）。
const REFERENCE_SOURCE_NAMES={cardmarket:'Cardmarket',tcgplayer:'TCGplayer'},REFERENCE_SOURCE_SHORT={cardmarket:t('歐洲 Cardmarket'),tcgplayer:t('美國 TCGplayer')};
function referenceAmountText(amount,currency){const value=Number(amount);return Number.isFinite(value)?`${currency==='EUR'?'€':currency==='USD'?'US$':currency+' '}${value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`:''}
// 近 7 天漲跌（server 的 referencePrice.changePct／changeFrom）：台灣慣例紅漲綠跌；沒有 changePct 就回 null，畫面不放 0。
function referenceChangeInfo(ref){
  const pct=ref?.changePct==null?NaN:Number(ref.changePct);if(!Number.isFinite(pct))return null;
  const from=String(ref.changeFrom||'').slice(5,10),hasFrom=/^\d{2}-\d{2}$/.test(from),dir=pct>0?'up':pct<0?'down':'flat',text=`${Math.abs(pct).toLocaleString('en-US',{maximumFractionDigits:1})}%`;
  return {dir,label:dir==='flat'?(hasFrom?t('近 7 天持平（比 {from}）',{from}):t('近 7 天持平')):(hasFrom?t('{arrow}{pct} 近 7 天（比 {from}）',{arrow:dir==='up'?'▲':'▼',pct:text,from}):t('{arrow}{pct} 近 7 天',{arrow:dir==='up'?'▲':'▼',pct:text})),mark:dir==='up'?`▲${text}`:dir==='down'?`▼${text}`:t('持平'),say:dir==='flat'?(hasFrom?t('近 7 天持平（比 {from}）',{from}):t('近 7 天持平')):dir==='up'?(hasFrom?t('近 7 天上漲 {pct}（比 {from}）',{pct:text,from}):t('近 7 天上漲 {pct}',{pct:text})):(hasFrom?t('近 7 天下跌 {pct}（比 {from}）',{pct:text,from}):t('近 7 天下跌 {pct}',{pct:text}))};
}
// 卡牆與詳細頁共用的有效參考價條件：只有寶可夢、金額為正、Cardmarket 歐元或 TCGplayer 美元。
function usableReference(card){const ref=card?.referencePrice,amount=Number(ref?.amount);return cardGameId(card)==='pokemon'&&ref&&Number.isFinite(amount)&&amount>0&&(ref.currency==='EUR'||ref.currency==='USD'&&ref.source==='tcgplayer')?ref:null}
function prefersReducedMotion(){return (typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches)||Boolean(typeof document!=='undefined'&&document.documentElement?.hasAttribute?.('data-cs-paused'))}
// 日版卡有鞋店 A 品的估值或最近成交時，卡牆、版本列、首頁大獎都用它，和卡片頁頭條同一個數字（ADR 0070）。{卡片 ID: 日圓}，整站讀一次。
let shopMain=null,shopNoEstimate=new Set(),shopLate=0,shopMainRequest=null;
function loadShopMain(){return shopMainRequest??=fetch('/api/snkrdunk-prices?main=1').then(r=>r.ok?r.json():Promise.reject(new Error(`HTTP ${r.status}`))).then(async body=>{await loadJpyRate();shopLate=body.data?.late||0;shopMain=body.data?.cards||{};shopNoEstimate=new Set(Array.isArray(body.data?.noEstimate)?body.data.noEstimate.map(String):[])}).catch(()=>{shopMainRequest=null})}
const shopEst=id=>shopMain&&Object.hasOwn(shopMain,id)?shopMain[id]:0;
const shopBlocked=id=>shopNoEstimate.has(String(id));
const shopText=est=>jpyTwd(est)||yenText(est);
// 名單讀不到、是空的，或超過 5% 的卡過期沒列出：總值會少算，不能記進走勢（ADR 0071）。
const shopReady=()=>Boolean(shopMain)&&(Object.keys(shopMain).length+shopNoEstimate.size)>19*shopLate;
// 日本鞋店價能不能當這個版本的主價格，卡片頁、卡牆、收藏總值、首頁大獎都問這裡。航海王、七龍珠沒有繁體中文卡，台版就是同一張日文卡，所以也用（標「日本行情」，站長 2026-12-24）；其他遊戲只給日版。
const TW_IS_JP_CARD=new Set(['onepiece','dragonball-fw']);
const shopIsMain=(region,gid)=>region==='JP'||region==='TW'&&TW_IS_JP_CARD.has(gid);
// 總值用的鞋店價；還沒選版本的卡不知道是哪一張，不給；其他版本（美版、亞洲英文版等）不套用日本鞋店價。
const SHARED_ID_SHOP_GAMES=new Set(['onepiece','dragonball-fw','union-arena','yugioh','weiss-schwarz']);
function isJpShopEntry(entry){
  const id=String(entry?.id||''),meta=typeof watchlistMeta!=='undefined'?watchlistMeta[id]:null;
  const region=entry?.region||meta?.region||'',gid=entry?.game||meta?.game||'';
  if(entry?.__regionAmbiguous||entry?.__printingUnconfirmed||entry?.versionUnconfirmed||meta?.versionUnconfirmed||meta?.printingUnconfirmed||meta?.ambiguous)return false;
  if(/^yugioh-jp-/.test(entry?.seriesId||meta?.seriesId||''))return false;// 鞋店價只有卡片 ID，分不出是哪一次日版收錄
  if(region)return shopIsMain(region,gid);
  if(SHARED_ID_SHOP_GAMES.has(gid)||/^(?:onepiece|dragonball-fw|union-arena|yugioh|weiss-schwarz)-/.test(id))return false;
  return true;
}
function shopPrices(entries){
  const rate=Number(collectionUi.priceMeta?.exchangeRates?.rates?.JPY)||jpyRate;
  const out=new Map();
  for(const entry of entries){
    if(entry.versionUnconfirmed||entry.__regionAmbiguous||entry.__printingUnconfirmed||watchlistMeta[entry.id]?.ambiguous||watchlistMeta[entry.id]?.versionUnconfirmed||watchlistMeta[entry.id]?.printingUnconfirmed||!isJpShopEntry(entry))continue;
    if(shopBlocked(entry.id)){out.set(entry.id,{noEstimate:true});continue}
    const est=shopEst(entry.id);
    if(est)out.set(entry.id,{variant:'',currency:'JPY',amount:est,amountTwd:rate?est*rate:null});
  }
  return out;
}
if(typeof window!=='undefined')window.ShopMain={load:loadShopMain,isMain:shopIsMain,noEstimate:shopBlocked,text:id=>shopEst(id)?shopText(shopEst(id)):''};
function activeBrowseRegion(){
  const el=typeof document!=='undefined'&&typeof document.getElementById==='function'?document.getElementById('browseRegion'):null;
  const fromEl=el&&typeof el.value==='string'?el.value:'';
  const fromUrl=!fromEl&&typeof location!=='undefined'&&typeof location.search==='string'&&typeof URLSearchParams==='function'?new URLSearchParams(location.search).get('region')||'':'';
  const raw=fromEl||fromUrl;
  return raw&&!/^all$/i.test(String(raw))?String(raw).toUpperCase():'';
}
function cardDisplayRegion(card,openId){
  if(card?.__regionAmbiguous)return'';
  const filterRegion=activeBrowseRegion();
  const ps=Array.isArray(card?.printings)?card.printings:[];
  const own=ps.filter(p=>p?.cardId&&String(p.cardId)===String(openId));
  // 獨立 ID（只對應單一地區印刷，例：台版頁跨地區搜尋出的日版卡）直接以該印刷自己的地區為準；
  // 共用 ID（多地區共用同一個 cardId，例：UNION ARENA / 航海王 / 七龍珠）優先依目前瀏覽地區 #browseRegion / 網址決定。
  if(own.length===1&&own[0].region)return String(own[0].region).toUpperCase();
  if(filterRegion){
    if(own.length>1){
      const hit=own.find(p=>String(p?.region||'').toUpperCase()===filterRegion);
      if(hit)return filterRegion;
    }else if(ps.some(p=>String(p?.region||'').toUpperCase()===filterRegion)||String(card?.region||'').toUpperCase()===filterRegion||(!ps.length&&!card?.region)){
      return filterRegion;
    }
  }
  const hit=own.find(p=>p.region);
  return String(hit?.region||card?.region||ps[0]?.region||'').toUpperCase();
}
function cardReferenceMarkup(card,openId){
  // 依價格排序時順序照歐美參考價排，所以畫面也顯示同一種價格；日本鞋店價只套用在 shopIsMain 的版本。
  if(card?.__regionAmbiguous||card?.__printingUnconfirmed||/^yugioh-jp-/.test(card?.seriesId||''))return'';// 日版收錄：這裡的價格只有卡片 ID，分不出是哪一次收錄
  const displayRegion=cardDisplayRegion(card,openId),tw=displayRegion==='TW';
  const useShop=!(typeof cardFilters!=='undefined'&&String(cardFilters.sort).startsWith('price-'))&&shopIsMain(displayRegion,cardGameId(card));
  if(useShop&&shopBlocked(openId))return '';
  const est=useShop?shopEst(String(openId)):0;
  if(est){
    const money=shopText(est),yen=yenText(est),label=tw?t('日本行情'):t('日本鞋店'),tip=tw?t('SNKRDUNK 日本成交價，A 品單卡；台灣成交價可能不同'):t('SNKRDUNK 日本成交價，A 品單卡；不是台灣行情');
    return `<div class="card-price card-reference" data-card-open="${e(openId)}" aria-label="${e(`${label} ${money}，${tip}`)}"><span class="cr-amount">${e(money)}</span><small class="cr-src" title="${e(tip)}" aria-hidden="true">${e(label)}</small>${money===yen?'':`<small class="cr-original" aria-hidden="true">${e(yen)}</small>`}<small class="card-reference-tip" aria-hidden="true">${e(tip)}</small></div>`;
  }
  const ref=usableReference(card);if(!ref)return '';
  const amount=Number(ref.amount),chg=referenceChangeInfo(ref);
  const source=REFERENCE_SOURCE_SHORT[ref.source]||String(ref.source||t('參考來源')),variantKey=String(ref.variant||''),variant=variantKey?(typeof MARKET_VARIANTS!=='undefined'&&MARKET_VARIANTS[variantKey])||variantKey:'',seen=typeof marketDate==='function'?marketDate(ref.observedAt):'',
    tipHead=ref.source==='tcgplayer'?t('{source} 平台參考價（美國市場，近全新品相）',{source:REFERENCE_SOURCE_NAMES[ref.source]}):t('{source} 平台參考價',{source}),tip=t('{head}{variant}{seen}；不是成交價或台灣行情',{head:tipHead,variant:variant?t('（{variant}）',{variant}):'',seen:seen?t('，更新於 {date}',{date:seen}):''}),label=t('{source} 參考',{source}),original=referenceAmountText(amount,ref.currency),twd=Number(ref.amountTwd),money=Number.isFinite(twd)&&twd>0?localPrice(twd,true):original,text=money===original?`${label} ${money}`:t('{label} 約 {money}（{original}）',{label,money,original});
  const short=REFERENCE_SOURCE_SHORT[ref.source]||String(source).slice(0,3).toUpperCase(),shortVariant=variant.split(' ')[0];
  return `<div class="card-price card-reference" data-card-open="${e(openId)}" aria-label="${e(text+(chg?'，'+chg.say:'')+'，'+tip)}"><span class="cr-amount">${e(money)}</span>${chg&&chg.dir!=='flat'?`<small class="cr-chg cr-${chg.dir}" aria-hidden="true">${e(chg.mark)}</small>`:''}<small class="cr-src" title="${e(seen?t('{source}；{original}；更新於 {date}；參考價，不是成交價',{source,original,date:seen}):t('{source}；{original}；參考價，不是成交價',{source,original}))}" aria-hidden="true">${e(short)}</small>${shortVariant?`<small class="cr-var" aria-hidden="true">${e(shortVariant)}</small>`:''}${money===original?'':`<small class="cr-original" aria-hidden="true">${e(original)}</small>`}<small class="card-reference-tip" aria-hidden="true">${e(tip)}</small></div>`;
}
// 詳細頁卡名下方的價格列：點它捲到下方的「價格」區塊（沒有分頁，走勢區塊進入視窗才載入）。沒有參考價就不畫，也不放 0。
// 價格區塊用的是比快照新的即時價；同來源、同版本的即時價較新時改用它，漲跌也用它對 7 天前重算，兩處數字才一致。
function liveReference(ref,records){
  const source=REFERENCE_SOURCE_NAMES[ref.source],isTcgcsv=ref.source==='tcgplayer'&&/^tcgcsv-/i.test(String(ref.rawVariant||''));
  const live=(Array.isArray(records)?records:[]).find(r=>r.priceType==='market'&&r.confidence!=='unreliable'&&r.market===source&&(r.variant||'')===(ref.variant||'')&&r.currency===ref.currency&&!(isTcgcsv&&r.provider==='tcgdex')&&(ref.cardId?Boolean(r.cardId)&&String(r.cardId)===String(ref.cardId):!r.cardId)&&Number(r.amount)>0&&Number(r.priceTwd)>0&&Date.parse(r.observedAt)>Date.parse(ref.observedAt));
  if(!live)return ref;const base=Number(ref.changeBase),pct=base>0?(Number(live.amount)-base)/base*100:NaN,taipei=new Date(Date.parse(live.observedAt)+8*3600000).toISOString().slice(0,10);
  return {...ref,region:live.region||ref.region,amount:Number(live.amount),amountTwd:Number(live.priceTwd),observedAt:live.observedAt||ref.observedAt,snapshotDate:taipei,...(Number.isFinite(pct)?{changePct:Math.abs(pct)<0.5?0:Math.round(pct*10)/10}:{changePct:null})};
}
// 伺服器剛醒時參考價可能逾時（referencePriceFailed）：留一顆重試鈕，不讓價格列無聲消失。
function detailPriceMarkup(card,records,viewingRegion){
  let ref=usableReference(card);if(!ref)return card?.referencePriceFailed&&cardGameId(card)==='pokemon'?`<button type="button" class="detail-price detail-price-retry" data-detail-price-retry><b class="dp-retry">${t('參考價暫時讀不到')}</b><small class="dp-note">${t('按一下重新讀取')}</small></button>`:'';ref=liveReference(ref,records);
  const currentRegion=viewingRegion??(typeof activeDetailViewingRegion!=='undefined'?activeDetailViewingRegion:''),gid=cardGameId(card),refRegion=ref.region||(card?.printings||[]).find(p=>p.cardId&&String(p.cardId)===String(ref.cardId||card.id))?.region||card?.region||'';
  if(refRegion&&currentRegion&&refRegion!==currentRegion)return '';
  const source=REFERENCE_SOURCE_NAMES[ref.source]||String(ref.source||t('參考來源')),refLabel=t('{source} 參考',{source}),twd=Number(ref.amountTwd),money=twd>0?localPrice(twd):referenceAmountText(ref.amount,ref.currency),chg=referenceChangeInfo(ref),date=String(ref.snapshotDate||'').slice(5,10),
    note=`${refLabel}${/^\d{2}-\d{2}$/.test(date)?` · ${date}`:''} · ${t('非成交價')}`,disclaimer=t('平台參考價，不是成交價或台灣行情');
  return `<button type="button" class="detail-price" data-detail-price title="${e(t('{disclaimer}；點一下看價格走勢',{disclaimer}))}" aria-label="${e(`${money}，${chg?chg.say+'，':''}${refLabel}${date?' '+date:''}；${disclaimer}；${t('跳到價格區塊')}`)}"><b class="dp-amount">${e(money)}</b>${chg?`<span class="dp-chg cr-${chg.dir}">${e(chg.label)}</span>`:''}<small class="dp-note">${e(note)}</small></button>`;
}
// 詳細頁中欄頭條價格：單一主價格（與走勢最新價同源、同版本、同地區）＋漲跌＋來源與更新日＋其他平台一行；絕不跨地區借價，遊戲王未選印刷版本時主價格留空。
// 和別張卡共用同一個 Cardmarket 商品的歐元價不當頭條，和卡牆（price_reference_best）同一條規則
function unsharedRecords(market){const shared=new Set((market?.meta?.sharedPriceCardIds||[]).map(String));return (Array.isArray(market?.records)?market.records:[]).filter(r=>!(r.market==='Cardmarket'&&shared.has(String(r.cardId))))}
function headlineFromRecord(best,gid){
  if(!best)return null;
  const reg=best.region||'',regionName=reg?rn(reg,gid):'',twdNum=Number(best.priceTwd),orig=referenceAmountText(best.amount,best.currency),twd=Number.isFinite(twdNum)&&twdNum>0?localPrice(twdNum):orig;
  const obs=Date.parse(best.observedAt||''),date=Number.isFinite(obs)?new Date(obs+8*3600000).toISOString().slice(5,10):'';
  return {twd,twdNum:Number.isFinite(twdNum)?twdNum:0,orig,tone:'none',pct:'',provider:String(best.market||best.provider||'').toLowerCase(),market:best.market||best.provider||'',region:reg,regionName,cardId:best.cardId||'',variant:best.variant||'',date:/^\d{2}-\d{2}$/.test(date)?date:''};
}
function headlineFromCardMarket(card,market,viewingRegion,options={}){
  const gid=cardGameId(card),records=unsharedRecords(market);
  // 遊戲王（決定 3／P0-6）：永遠排除 cross-version-lowest；多印刷版本且尚未選定單一印刷時，主價格留空請使用者先選版本。
  if(gid==='yugioh'){
    const ps=card?.printings||[],explicit=Boolean(options.explicitPrinting)||ps.length<=1;
    if(!explicit||viewingRegion==='JP')return null;
    const picked=options.selectedPrinting||ps[0]||null;
    const cardNo=String(picked?.localCardNumber||picked?.localSetCode||'').trim().toUpperCase(),rarity=String(picked?.rarity||'').trim().toLowerCase();
    const ygoRows=records.filter(r=>r.priceType==='market'&&r.confidence!=='unreliable'&&r.scope!=='cross-version-lowest'&&(!viewingRegion||r.region===viewingRegion)&&(Number(r.priceTwd)>0||Number(r.amount)>0));
    const hit=ygoRows.find(r=>{const rCode=String(r.setCode||r.cardNumber||'').trim().toUpperCase();return (!cardNo||rCode===cardNo)&&(!rarity||String(r.rarity||'').trim().toLowerCase()===rarity)})||(ps.length<=1&&ygoRows.length===1?ygoRows[0]:null);
    return headlineFromRecord(hit,gid);
  }
  let ref=usableReference(card);
  const refRegion=ref?(ref.region||(card?.printings||[]).find(p=>p.cardId&&String(p.cardId)===String(ref.cardId||card.id))?.region||card?.region||''):'';
  // 硬規則：主價格只屬於正在看的這個地區與版本，絕不跨地區借別版當主價格。
  if(ref&&viewingRegion&&refRegion&&refRegion!==viewingRegion)ref=null;
  if(ref)ref=liveReference(ref,records);
  if(ref){
    const regionName=refRegion?rn(refRegion,gid):'';
    const marketName=REFERENCE_SOURCE_NAMES[ref.source]||String(ref.source||t('參考來源')),twdNum=Number(ref.amountTwd),twd=Number.isFinite(twdNum)&&twdNum>0?localPrice(twdNum):referenceAmountText(ref.amount,ref.currency);
    // 不帶伺服器算的近 7 天漲跌：它看不到更早的異常紀錄，走勢載入後才由 emitHeadline 決定寫漲跌或「價格紀錄有異常」
    const rawDate=String(ref.snapshotDate||'').slice(5,10),rawVariant=String(ref.rawVariant||'');
    return {twd,twdNum:Number.isFinite(twdNum)?twdNum:0,tone:'none',pct:'',provider:ref.source||'',market:marketName,region:refRegion,regionName,cardId:ref.cardId||card.id||'',variant:ref.variant||'',...(rawVariant?{rawVariant,channel:/^tcgcsv-/i.test(rawVariant)?'tcgcsv':''}:{}),date:/^\d{2}-\d{2}$/.test(rawDate)?rawDate:''};
  }
  const mRows=records.filter(r=>r.priceType==='market'&&r.confidence!=='unreliable'&&r.scope!=='cross-version-lowest'&&(Number(r.priceTwd)>0||Number(r.amount)>0));
  const best=viewingRegion?mRows.find(r=>r.region===viewingRegion):mRows[0];
  return headlineFromRecord(best,gid);
}
// 決定 2：台版卡沒有台版價格時，取出同作品日版價格（鞋店價優先，其次歐美參考價）另列一行，絕不當成台版主價格。
function jpReferenceForTw(card,market,shop){
  if(shop&&!shop.noEstimate)return {kind:'shop',shop};
  const gid=cardGameId(card),records=unsharedRecords(market);
  const jpPrinting=(card?.printings||[]).find(p=>p.region==='JP'&&p.referencePrice);
  // 對應的日版卡暫不估價時照實寫，不能換成歐美平台的價格
  const jpId=(jpPrinting||(card?.printings||[]).find(p=>p.region==='JP'&&p.cardId))?.cardId;
  if(shop?.noEstimate||jpId&&shopBlocked(jpId))return {kind:'blocked'};
  if(jpPrinting){
    const ref=liveReference({...jpPrinting.referencePrice,cardId:jpPrinting.cardId,region:'JP'},records);
    const marketName=REFERENCE_SOURCE_NAMES[ref.source]||String(ref.source||t('參考來源')),twdNum=Number(ref.amountTwd),twd=Number.isFinite(twdNum)&&twdNum>0?localPrice(twdNum):referenceAmountText(ref.amount,ref.currency);
    const rawDate=String(ref.snapshotDate||'').slice(5,10),rawVariant=String(ref.rawVariant||'');
    const primary={twd,twdNum:Number.isFinite(twdNum)?twdNum:0,tone:'none',pct:'',provider:ref.source||'',market:marketName,region:'JP',regionName:rn('JP',gid),cardId:jpPrinting.cardId,variant:ref.variant||'',...(rawVariant?{rawVariant,channel:/^tcgcsv-/i.test(rawVariant)?'tcgcsv':''}:{}),date:/^\d{2}-\d{2}$/.test(rawDate)?rawDate:''};
    if(headlineConfidence(primary,records)!=='unreliable')return {kind:'market',primary};
  }
  const jpRec=records.find(r=>r.region==='JP'&&r.priceType==='market'&&r.confidence!=='unreliable'&&r.scope!=='cross-version-lowest'&&(Number(r.priceTwd)>0||Number(r.amount)>0));
  return jpRec?{kind:'market',primary:headlineFromRecord(jpRec,gid)}:null;
}
function jpReferenceLineMarkup(jpRef){
  if(!jpRef)return '';
  if(jpRef.kind==='blocked')return `<div class="dhp-others dhp-jp-ref">${t('日版：暫不估價')}</div>`;
  if(jpRef.kind==='shop'&&jpRef.shop){
    const s=jpRef.shop,twd=jpyTwd(s.price),yen=yenText(s.price);
    const label=s.tier?t('日版成交行情（SNKRDUNK A 品）'):t('日版最近成交（SNKRDUNK A 品）');
    const items=[label,twd?twd.replace(/ /g,'\u00a0'):yen,twd?yen:'',s.collectedAt?t('{date} 收集',{date:s.collectedAt.slice(5)}):''].filter(Boolean);
    return `<div class="dhp-others dhp-jp-ref">${keepDate(priceItems(items.join(' · ')))}</div>`;
  }
  if(jpRef.kind==='market'&&jpRef.primary){
    const p=jpRef.primary;
    const items=[t('日版參考價（{market}）',{market:placedMarket(p.market,'')}),String(p.twd||'').replace(/ /g,'\u00a0'),p.date?t('{date} 更新',{date:p.date}):''].filter(Boolean);
    return `<div class="dhp-others dhp-jp-ref">${keepDate(priceItems(items.join(' · ')))}</div>`;
  }
  return '';
}
// 平台名帶歐洲／美國，卡片版本放後面：「歐洲 Cardmarket 日版 NT$ 66」
function placedMarket(market,regionName){const name=REFERENCE_SOURCE_SHORT[String(market||'').toLowerCase()]||market;return regionName?`${name} ${regionName}`:name}
function otherPlatformPrices(primary,platforms,market,gameId,viewingRegion){
  if(!primary)return [];
  const baseRegion=primary.region||viewingRegion||'',seen=new Set([`${primary.region||''}|${(primary.market||primary.provider||'').toLowerCase()}`]),out=[],
    unreliable=row=>headlineConfidence({market:row.market||row.provider,region:row.region,cardId:row.cardId,variant:row.variant},market?.records)==='unreliable';
  if(Array.isArray(platforms?.recent)&&platforms.recent.length){
    for(const row of platforms.recent){
      if(unreliable(row))continue;
      const key=`${row.region||''}|${(row.market||row.provider||'').toLowerCase()}`;
      if(seen.has(key))continue;
      seen.add(key);
      out.push(`${placedMarket(row.market,row.region!==baseRegion&&row.region?row.regionName:'')} ${row.twd}`);
    }
    return out;
  }
  const records=unsharedRecords(market);
  for(const r of records){
    if(r.priceType!=='market'||r.confidence==='unreliable'||r.scope==='cross-version-lowest'||!(Number(r.priceTwd)>0))continue;
    const reg=r.region||'',mkt=r.market||r.provider||'',key=`${reg}|${mkt.toLowerCase()}`;
    if(!mkt||seen.has(key))continue;
    seen.add(key);
    out.push(`${placedMarket(mkt,reg&&reg!==baseRegion?rn(reg,gameId):'')} ${localPrice(r.priceTwd)}`);
  }
  return out;
}
// 參考價下方的「去哪查行情」：冷門卡常沒有 Cardmarket 紀錄，日本實際行情要看 SNKRDUNK、メルカリ、卡店。目前看的版本那一區排前面。
// 日版、台版卡把 SNKRDUNK（台灣玩家說的鞋店）放成主按鈕，下面接「我的參考價」：看完行情自己填回來，只存在自己的收藏。
function detailQuickShopsMarkup(card,region,collectKey=''){
  const pt=window.PriceTimeline;if(!pt?.shopSearchLinks)return '';
  const links=pt.shopSearchLinks(card,card?.game),snk=pt.snkrdunkUrl?.(card),lead=snk&&(region==='JP'||region==='TW');
  const groups={jp:[...(snk&&!lead?[{label:'SNKRDUNK',url:snk}]:[]),...links.filter(x=>x.region==='jp')],tw:links.filter(x=>x.region==='tw')};
  const order=region==='TW'?['tw','jp']:['jp','tw'],titles={jp:t('日本'),tw:t('台灣')};
  const rows=order.filter(k=>groups[k].length).map(k=>`<div class="dqs-row"><span class="dqs-region">${titles[k]}</span>${groups[k].map(x=>`<a class="dqs-link" href="${e(x.url)}" target="_blank" rel="noopener noreferrer">${e(x.label)}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a>`).join('')}</div>`).join('');
  const leadHtml=lead?`<a class="dqs-main" href="${e(snk)}" target="_blank" rel="noopener noreferrer">${t('看鞋店行情（SNKRDUNK）')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a><div class="dqs-hint" data-snk-price hidden></div>${region==='TW'?`<p class="dqs-hint">${shopIsMain('TW',cardGameId(card))?t('鞋店是日本行情，台灣成交價可能不同。'):t('鞋店是日版行情，不是台版價格。')}</p>`:''}`:'';
  const mine=collectKey?`<div class="detail-my-price" data-my-price="${e(collectKey)}"></div>`:'';
  return rows||leadHtml||mine?`<div class="detail-quick-shops" role="group" aria-label="${e(t('去哪查行情'))}"><p class="dqs-title">${t('去哪查行情')}<span class="dqs-note">${t('搜尋連結，結果不一定都是這張卡')}</span></p>${leadHtml}${mine}${rows}</div>`:'';
}
// 圖解用的小圖：未鑑定的單卡、PSA 硬殼、價格牌。
const SNK_ART={
  raw:'<path d="M4 1h8v1h1v12h-1v1H4v-1H3V2h1z"/><path class="snk-hole" d="M5 3h6v5H5zM5 10h6v1H5zM5 12h4v1H5z"/>',
  slab:'<path d="M2 0h12v16H2z"/><path class="snk-hole" d="M3 1h10v3H3zM4 6h8v9H4z"/><path d="M4 2h4v1H4zM10 2h2v1h-2zM5 7h6v5H5zM5 13h4v1H5z"/>',
  tag:'<path d="M7 1h8v8h-1v1h-1v1h-1v1h-1v1h-1v1H9v1H7v-1H6v-1H5v-1H4v-1H3v-1H2V9H1V7h1V6h1V5h1V4h1V3h1V2h1z"/><path class="snk-hole" d="M11 3h2v2h-2zM5 8h1v1H5zM6 9h1v1H6zM7 10h1v1H7zM7 6h1v1H7zM8 7h1v1H8zM9 8h1v1H9z"/>'
};
function snkGuideMarkup(){
  const row=(art,title,text)=>`<li><svg viewBox="0 0 16 16" width="48" height="48" aria-hidden="true" shape-rendering="crispEdges">${SNK_ART[art]}</svg><span><b>${title}</b>${text}</span></li>`;
  return `<details class="snk-guide"><summary>${t('A 品、PSA10、估值是什麼？')}</summary><ul>${
    row('raw',t('A 品'),t('沒有送鑑定的單卡。賣家從 A～D 選狀態，A 是最好的一級。'))}${
    row('slab','PSA10',t('送 PSA 鑑定拿到最高的 10 分，封在硬殼裡，通常比較貴。'))}${
    row('tag',t('賣家最低開價'),t('收集當天最低的標價，不是成交價，也不含運費和手續費。鞋店的標價最低是 ¥1,000。'))}${
    row('tag',t('行情估值'),t('最後一筆成交和最近 5 筆中位數的平均，只用成交價，不看開價，也不預測漲跌。成交太少或價格差太多就不估。'))}</ul><p><a href="/?view=privacy#snkPriceMethod" data-spa>${t('估值怎麼算、有哪些限制')}</a></p></details>`;
}
// 鞋店成交價與賣家最低開價（ADR 0068）：寶可夢台版卡借唯一對應的日版，其他遊戲的日版、台版是同一個卡片 ID。
// 有資料時按鈕改連到那張卡的商品頁；遊戲王一頁有很多版本，逐項列出各自的連結，按鈕維持搜尋。
// 一個等級一格：行情估值、參考區間、最近成交、賣得快不快、最低開價（ADR 0069）。估不出來要寫原因，不留空白。
function snkGradeMarkup(label,deal,ask,collectedAt){
  const row=(name,value)=>value?`<div><dt>${e(name)}</dt><dd>${value}</dd></div>`:'';
  let head='';
  if(deal?.tier){
    const twd=jpyTwd(deal.est);
    head=`<p>${t('行情估值')}</p><p class="snk-est"><b>${e(yenText(deal.est))}</b>${twd?` <span>${e(t('約 {amount}',{amount:twd}))}</span>`:''}</p><p>${e(t('參考區間 {low}～{high}',{low:yenText(deal.low),high:yenText(deal.high)}))}</p><p class="snk-tier" data-tier="${deal.tier==='high'?'high':'mid'}">${deal.tier==='high'?t('成交穩定'):t('區間較寬')}</p>`;
  }else if(deal){
    const why=deal.floor?t('鞋店成交都在 ¥1,000 以上，便宜的卡看不出真正價格'):deal.cut?t('現在的最低開價不到成交價的一半'):deal.late?t('資料好幾天沒更新'):!deal.n?t('近 90 天沒有成交'):deal.n<3?t('近 90 天只有 {n} 筆成交',{n:deal.n}):t('成交價格差太多');
    head=`<p class="snk-est snk-none"><b>${t('暫不估價')}</b></p><p>${e(why)}</p>`;
  }else head=`<p class="snk-est snk-none"><b>${t('暫不估價')}</b></p><p>${t('沒有成交紀錄')}</p>`;
  const days=deal?Math.floor((Date.parse(collectedAt)-Date.parse(deal.date))/86400000):0;
  return `<section class="snk-grade"><h4>${e(label)}</h4>${head}<dl>${
    row(t('最近成交'),deal&&`${e(yenText(deal.last))} <span>${e(deal.date.replace(/-/g,'/'))}${days>0?e(t('（{n} 天前）',{n:days})):''}</span>`)}${
    row(t('賣出'),deal?.w?e(deal.w<30?t('近 {w} 天至少 {n} 筆',{w:deal.w,n:deal.m}):t('近 30 天 {n} 筆',{n:deal.m})):'')}${
    row(t('最低開價'),ask)}</dl></section>`;
}
// 近 13 週每週成交中位數；少於 2 筆的那週沒有點，直接連到下一點。上下至少留一成，小波動不會看起來像大漲大跌。
function snkWeeksMarkup(sold,collectedAt){
  const day=i=>new Date(Date.parse(collectedAt)-(12-i)*7*86400000).toISOString().slice(5,10).replace('-','/');
  const charts=[['a',t('A 品')],['psa10','PSA10']].map(([k,label])=>{
    const points=(sold[k]?.week||[]).map((value,i)=>({value,i})).filter(p=>p.value);if(points.length<4)return '';
    const values=points.map(p=>p.value),top=Math.max(...values),bottom=Math.min(...values),middle=(top+bottom)/2,hi=Math.max(top,middle*1.1),lo=Math.min(bottom,middle*.9);
    const x=i=>(6+i*24).toFixed(1),y=value=>(10+(hi-value)/(hi-lo)*70).toFixed(1),first=points[0],last=points.at(-1);
    const text=t('{grade} 每週成交中位數：{from} 是 {first}，{to} 是 {last}；最高 {top}，最低 {bottom}',{grade:label,from:day(first.i),first:yenText(first.value),to:day(last.i),last:yenText(last.value),top:yenText(top),bottom:yenText(bottom)});
    return `<figure><figcaption><b>${e(label)}</b> <span>${e(t('最高 {top}・最低 {bottom}',{top:yenText(top),bottom:yenText(bottom)}))}</span></figcaption><svg viewBox="0 0 300 90" role="img" aria-label="${e(text)}"><polyline points="${points.map(p=>`${x(p.i)},${y(p.value)}`).join(' ')}"/>${points.map(p=>`<circle cx="${x(p.i)}" cy="${y(p.value)}" r="3"/>`).join('')}</svg><div class="snk-axis" aria-hidden="true"><span>${day(0)}</span><span>${day(12)}</span></div></figure>`;
  }).join('');
  return charts?`<details class="snk-weeks"${window.innerWidth>760?' open':''}><summary>${t('近 13 週成交走勢')}</summary>${charts}<p>${t('每個點是一週成交的中位數，一週少於 2 筆就不畫。')}</p></details>`:'';
}
// 和上次收集（更早一天）比的漲跌；沒變或沒有上次就不寫。
function snkChange(row,k){
  const was=row.was?.[k],pct=was&&row[k]?(row[k]/was-1)*100:0;if(Math.abs(pct)<.05)return '';
  return ` <span class="snk-change ${pct>0?'cr-up':'cr-down'}">${e(t('{change}（和 {date} 比）',{change:`${pct>0?'▲ +':'▼ −'}${Math.abs(pct).toFixed(1)}%`,date:row.was.date.slice(5).replace('-','/')}))}</span>`;
}
// 同一張卡的鞋店價和美版價在同一份回應裡，正在讀就共用，不多發一次請求。讀不到會丟錯，由 openCard 改寫成「暫時讀不到」
let snkrdunkPending=null;
function snkrdunkBody(id){
  if(snkrdunkPending?.id!==id){const p=snkrdunkPending={id};p.body=fetch('/api/snkrdunk-prices?card='+encodeURIComponent(id)).then(r=>{if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json()}).finally(()=>{if(snkrdunkPending===p)snkrdunkPending=null})}
  return snkrdunkPending.body;
}
async function fillSnkrdunkPrice(box,id,card,region,stale){
  const slot=box.querySelector('[data-snk-price]');if(!slot)return;
  // 日本鞋店價只在日版（主價格）與台版（航海王、七龍珠當主價格，其他另列一行日版參考）讀取；美版、亞洲版等絕不套用。
  if(region&&region!=='JP'&&region!=='TW')return;
  const ids=region==='JP'||cardGameId(card)!=='pokemon'?[id]:[...new Set((card.printings||[]).filter(p=>p.region==='JP'&&p.cardId).map(p=>p.cardId))];
  if(ids.length!==1)return;
  const body=await snkrdunkBody(ids[0]);
  const data=body?.data,itemUrl=row=>window.PriceTimeline?.snkrdunkItemUrl?.(row?.item),high=v=>Math.max(v.a||0,v.psa10||0);
  let url=itemUrl(data),versions=(data?.versions||[]).filter(itemUrl).sort((x,y)=>high(y)-high(x)),others=(data?.others||[]).filter(itemUrl);
  if(!url&&!versions.length&&!others.length)return;
  // 日版收錄：卡號＋稀有度在鞋店和這張卡的收錄裡都只有一個，才確定是這一版的價格；其他版本和認不出版本的單筆價格都不顯示
  const release=card.__printing?.metadata?.release&&card.__printing;
  if(release){
    const code=value=>rarityInfo(value||'','yugioh').code,same=(no,rarity)=>Boolean(no)&&no===release.localCardNumber&&code(rarity)===code(release.rarity);
    versions=versions.filter(v=>same(v.no,v.rarity));
    if(versions.length!==1||versions[0].note||release.metadata.release.unconfirmed||release.metadata.release.version||card.printings.filter(p=>p.metadata?.release&&!p.metadata.release.unconfirmed&&same(p.localCardNumber,p.rarity)).length!==1){if(!stale()&&slot.isConnected){slot.textContent=t('鞋店有這張卡的價格，但不能確定是這一版，所以不顯示。');slot.hidden=false}return}
    url='';others=[];
  }
  await loadJpyRate();
  if(stale()||!slot.isConnected)return;
  const prices=row=>{
    const sold=row.sold||{},est=k=>sold[k]?.tier&&sold[k].est;
    const grades=[['a',t('A 品')],['psa10','PSA10']].filter(([k])=>row[k]||sold[k]).map(([k,label])=>snkGradeMarkup(label,sold[k],row[k]?`${yenText(row[k])}${snkChange(row,k)}`:'',row.collectedAt||data.collectedAt));
    const times=est('a')&&est('psa10')>=est('a')*1.05?`<p>${e(t('PSA10 約是 A 品的 {n} 倍',{n:(est('psa10')/est('a')).toFixed(1)}))}</p>`:'';
    return `<div class="snk-grades">${grades.join('')}</div>${times}${snkWeeksMarkup(sold,row.collectedAt||data.collectedAt)}`;
  };
  const outside=`<span class="sr-only">${t('（外部網站，另開分頁）')}</span>`;
  const notes={'manga-color':t('漫畫風彩色版'),'manga-mono':t('漫畫風黑白版'),'over-frame':t('Over Frame 版')};
  const items=versions.map(v=>`<li><a href="${e(itemUrl(v))}" target="_blank" rel="noopener noreferrer">${e([`${v.no} ${v.rarity}`,notes[v.note]].filter(Boolean).join(' · '))}${outside}</a>${prices(v)}</li>`),ul=rows=>`<ul class="snk-versions">${rows.join('')}</ul>`;
  // 熱門卡有四十幾個版本，先列開價最高的 5 個，其餘收起來
  const list=items.length&&ul(items.slice(0,5))+(items.length>5?`<details class="snk-more"><summary>${e(t('其餘 {n} 個版本',{n:items.length-5}))}</summary>${ul(items.slice(5))}</details>`:'');
  // 初版（1ED）、鏡面版是同一張卡的另一種印刷，價格常差很多：一定標名稱、排在一般版下面，不進頭條；收集日和一般版不同時各自寫（ADR 0073）
  const prints={'1ed':t('初版（卡面有 1ED 標記）'),first:t('最早的初版（沒有稀有度符號）'),mirror:t('鏡面版')};
  const more=others.length?`<p><b>${url||versions.length?t('同一張卡的其他印刷，價格和一般版不同'):t('鞋店目前沒有一般版的價格，只有以下印刷')}</b></p>${ul(others.map(o=>`<li><a href="${e(itemUrl(o))}" target="_blank" rel="noopener noreferrer">${e(prints[o.note])}${outside}</a>${o.collectedAt===data.collectedAt?'':` <small>${e(t('{date} 收集',{date:o.collectedAt}))}</small>`}${prices(o)}</li>`))}`:'';
  slot.innerHTML=`${list||(url?prices(data):'')}${more}${e([data,...versions,...others].some(row=>row.sold)?t('SNKRDUNK 的成交紀錄和賣家最低開價；{date} 收集。',{date:data.collectedAt}):t('鞋店賣家最低開價，不是成交價；{date} 收集。',{date:data.collectedAt}))}${snkGuideMarkup()}`;
  slot.hidden=false;if(url)box.querySelector('.dqs-main').href=url;
  const row=release?versions[0]:data,deal=row.sold?.a;
  if(versions.length&&!release||!deal||deal.floor||deal.cut||deal.late)return;
  if(deal.askDrop&&deal.last>=1500)return {...deal,noEstimate:true,ask:row.a,collectedAt:row.collectedAt||data.collectedAt,regionName:rn('JP',cardGameId(card))};
  if(!(deal.tier||deal.n&&deal.last>=1500))return;
  return {...deal,price:deal.tier?deal.est:deal.last,collectedAt:row.collectedAt||data.collectedAt,regionName:rn('JP',cardGameId(card))};
}
// 美版的 TCGplayer 市價（ADR 0074）：台版、日版和美版常共用一個卡片 ID。正在看美版時可以當頭條，看別的版本只在主價格下面另列一行。寶可夢每個版本各有自己的 ID，美版和日版都是那一版自己的價格。
async function loadUsPrice(cardId,gid,region){
  if(gid==='pokemon'&&!['US','JP'].includes(region))return null;
  const us=(await snkrdunkBody(cardId))?.data?.us;
  if(!us)return null;
  await loadJpyRate();
  // 沒有匯率，或換算後不到 NT$1（會變成 NT$ 0）：直接寫美元
  const own=gid==='pokemon'?region:'US',twdNum=us.usd*usdRate,usd=`US$${us.usd.toFixed(2)}`;
  return {twd:twdNum>=1?localPrice(twdNum):usd,twdNum,usd,provider:'tcgplayer',market:'TCGplayer',region:own,regionName:rn(own,gid),cardId,date:us.at.slice(5)};
}
const usPriceLine=us=>`<div class="dhp-others">${keepDate(e([t('美版市價（TCGplayer）'),us.usd,us.twd===us.usd?'':t('約 {amount}',{amount:us.twd}).replace(/ /g,'\u00a0'),t('{date} 更新',{date:us.date})].filter(Boolean).join(' · ')))}</div>`;
// 手機窄螢幕會把日期從「-」拆成兩行；傳進來的已經跳脫過
// 頭條（ADR 0070）：鞋店 A 品有估值就當主價格；沒有估值但 90 天內有 ¥1,500 以上的成交，用最近一筆。歐美參考價列在下面。
// 每個平台的「版本＋金額」自成一組，手機換行時不拆成「美版／NT$ 66」
const priceItems=line=>line.split(' · ').map(item=>`<span class="nowrap">${e(item)}</span>`).join(' · ');
function shopHeadlineMarkup(shop,west,viewingRegionName,viewingRegion){
  const tw=viewingRegion==='TW',cross=tw?`<div class="dhp-flag">${t('台灣成交價可能不同')}</div>`:viewingRegionName&&viewingRegionName!==shop.regionName?`<div class="dhp-flag">${e(t('這是{region}的價格，不是{viewing}價格',{region:shop.regionName,viewing:viewingRegionName}))}</div>`:'';
  if(shop.noEstimate){
    const lastTwd=jpyTwd(shop.last),askTwd=jpyTwd(shop.ask);
    const lastLine=[t('最近成交 {price}（{date}）',{price:yenText(shop.last),date:shop.date.replace(/-/g,'/')}),lastTwd?t('約 {amount}',{amount:lastTwd.replace(/ /g,'\u00a0')}):''].filter(Boolean).join(' · ');
    const askLine=[t('目前最低開價 {price}',{price:yenText(shop.ask)}),askTwd?t('約 {amount}',{amount:askTwd.replace(/ /g,'\u00a0')}):''].filter(Boolean).join(' · ');
    const source=['SNKRDUNK',t('A 品'),t('{date} 收集',{date:shop.collectedAt.slice(5)})].filter(Boolean).join(' · ');
    return `<div class="dhp-main"><span class="dhp-kicker">${tw?t('日本行情'):t('日本成交行情')}</span><b class="dhp-amount dhp-none">${t('暫不估價')}</b></div>${cross}<div class="dhp-source">${e(lastLine)}</div><div class="dhp-source">${e(askLine)}</div><div class="dhp-source">${keepDate(e(source))}</div>`;
  }
  const twd=jpyTwd(shop.price);
  const source=['SNKRDUNK',t('A 品'),twd?yenText(shop.price):'',t('{date} 收集',{date:shop.collectedAt.slice(5)})].filter(Boolean).join(' · ');
  const how=shop.tier?`${t('參考區間 {low}～{high}',{low:yenText(shop.low),high:yenText(shop.high)})} · ${shop.tier==='high'?t('成交穩定'):t('區間較寬')}`:`${t('{date} 成交',{date:shop.date.replace(/-/g,'/')})} · ${shop.n<3?t('近 90 天只有 {n} 筆成交',{n:shop.n}):t('成交價格差太多')}`;
  return `<div class="dhp-main"><span class="dhp-kicker">${tw?t('日本行情'):shop.tier?t('日本成交行情'):t('日本最近成交')}</span><b class="dhp-amount">${e(twd||yenText(shop.price))}</b></div>${cross}<div class="dhp-source">${e(how)}</div><div class="dhp-source">${keepDate(e(source))}</div>${west?`<div class="dhp-others">${priceItems(west)}</div>`:''}`;
}
// 走勢圖讀完會回報最新價；只有和頭條同平台、同版本、同管道的線才更新頭條，換看別條線不會改頭條。
function sameHeadlineLine(current,next,market){
  if(!current)return !(next.provider==='cardmarket'&&(market?.meta?.sharedPriceCardIds||[]).map(String).includes(String(next.cardId)));
  const curCsv=current.channel==='tcgcsv'||/^tcgcsv-/i.test(String(current.rawVariant||''));
  const nextCsv=next.channel==='tcgcsv'||/^tcgcsv-/i.test(String(next.rawVariant||''));
  if(curCsv!==nextCsv)return false;
  return next.provider===current.provider&&(!next.cardId||!current.cardId||String(next.cardId)===String(current.cardId))&&(!next.variant||!current.variant||next.variant===current.variant);
}
// ADR 0066：頭條對應的即時紀錄可信度（high／low／unreliable）；強制比對 cardId，不套用同地區別張卡的可信度。
function headlineConfidence(primary,records){
  const market=String(primary?.market||primary?.provider||'').toLowerCase();if(!market)return '';
  const hit=(Array.isArray(records)?records:[]).find(r=>r?.priceType==='market'&&r.confidence&&String(r.market||'').toLowerCase()===market&&(!primary.region||r.region===primary.region)&&(!primary.cardId||(Boolean(r.cardId)&&String(r.cardId)===String(primary.cardId)))&&(!primary.variant||(r.variant||'')===primary.variant));
  return hit?hit.confidence:'';
}
const keepDate=html=>html.replace(/\d\d-\d\d/g,'<span class="nowrap">$&</span>');
function detailHeadlineMarkup({loading=false,primary=null,others=[],retry=false,confidence='',viewingRegion='',viewingRegionName='',shop=null,jpReference=null,needsVersionPick=false}={}){
  if(loading)return `<p class="dhp-state" role="status">${t('正在讀取價格…')}</p>`;
  if(shop)return shopHeadlineMarkup(shop,[primary&&confidence!=='unreliable'?`${placedMarket(primary.market,primary.regionName===shop.regionName?'':primary.regionName)} ${primary.twd}`:'',...others].filter(Boolean).join(' · '),viewingRegionName,viewingRegion);
  if(!primary&&retry)return `<button type="button" class="detail-price detail-price-retry" data-detail-price-retry><b class="dp-retry">${t('參考價暫時讀不到')}</b><small class="dp-note">${t('按一下重新讀取')}</small></button>`;
  if(!primary&&needsVersionPick)return `<p class="dhp-empty">${t('請先在下方選擇印刷版本以查看價格')}</p>`;
  if(!primary&&viewingRegion==='TW')return `<p class="dhp-empty">${t('目前沒有台版價格')}</p>${jpReference?jpReferenceLineMarkup(jpReference):''}`;
  if(!primary)return `<p class="dhp-empty">${t('目前沒有價格紀錄')}</p>`;
  if(confidence==='unreliable')return `<p class="dhp-empty">${t('平台的幾個價格差太多，暫不顯示參考價')}</p>`;
  const chgHtml=primary.tone==='up'?`<span class="dhp-chg cr-up">↑${e(primary.pct)}%</span>`:primary.tone==='down'?`<span class="dhp-chg cr-down">↓${e(primary.pct)}%</span>`:primary.tone==='flat'?`<span class="dhp-chg cr-flat">${t('持平')}</span>`:'';
  const kicker=/^cardmarket$/i.test(primary.market||'')?t('歐洲參考價'):primary.usd?t('美國市價'):/^tcgplayer$/i.test(primary.market||'')?t('美國參考價'):t('參考價'),srcHead=[primary.regionName,primary.market].filter(Boolean).join(' · '),origText=primary.usd||primary.orig||'',srcLine=[srcHead,origText===primary.twd?'':origText,/^tcgplayer$/i.test(primary.market||'')?t('近全新品相'):'',primary.date?t('{date} 更新',{date:primary.date}):''].filter(Boolean).join(' · '),otherLine=(Array.isArray(others)?others.filter(Boolean):[]).join(' · ');
  const cross=viewingRegionName&&primary.regionName&&primary.regionName!==viewingRegionName?`<div class="dhp-flag">${e(t('這是{region}的價格，不是{viewing}價格',{region:primary.regionName,viewing:viewingRegionName}))}</div>`:'',low=(confidence==='low'?`<div class="dhp-flag">${t('成交少，價格僅供參考')}</div>`:'')+(primary.tone==='unsure'?`<div class="dhp-flag">${t('價格紀錄有異常，暫不顯示漲跌')}</div>`:'');
  return `<div class="dhp-main"><span class="dhp-kicker">${kicker}</span><b class="dhp-amount">${e(primary.twd)}</b>${chgHtml}</div>${low}${cross}${srcLine?`<div class="dhp-source">${keepDate(e(srcLine))}</div>`:''}${otherLine?`<div class="dhp-others">${priceItems(otherLine)}</div>`:''}`;
}
// 詳細頁取得較新即時參考價時，同步更新卡牆資料與對應卡片價格列
function syncWallCardPrice(openId,card,market,primary){
  const ids=new Set([openId,card?.id,primary?.cardId,...(card?.physicalCardIds||[]),...(card?.printings||[]).map(p=>p?.cardId)].filter(Boolean).map(String));
  const rows=Array.isArray(currentCardRows)?currentCardRows.filter(row=>ids.has(String(cardOpenId(row)))||ids.has(String(row?.id))||(Array.isArray(row?.physicalCardIds)&&row.physicalCardIds.some(x=>ids.has(String(x))))):[];
  if(!rows.length)return 0;
  let updated=0;
  for(const row of rows){
    if(cardGameId(row)!=='pokemon')continue;
    // 只用這一格自己版本的價格，不把別版的價格寫進來
    const rowId=String(cardOpenId(row)||row.id||''),own=usableReference(card),mine=usableReference(row)||(own&&(!own.cardId||String(own.cardId)===rowId)?own:null);
    if(!mine)continue;
    const base={...mine,cardId:rowId};
    const prev=row.referencePrice;
    let next=liveReference(base,market?.records);
    if(primary&&Number(primary.twdNum)>0&&(!primary.cardId||String(primary.cardId)===rowId)&&(!primary.provider||!next.source||primary.provider===next.source)&&(!next.variant||!primary.variant||next.variant===primary.variant)){
      next={...next,amountTwd:Number(primary.twdNum)};
    }
    const changed=!prev||Number(next.amountTwd)!==Number(prev.amountTwd)||Number(next.amount)!==Number(prev.amount)||String(next.snapshotDate||'')!==String(prev.snapshotDate||'')||String(next.observedAt||'')!==String(prev.observedAt||'');
    if(!changed)continue;
    row.referencePrice=next;
    const rowOpenId=String(cardOpenId(row)||row.id||openId||'');
    if(typeof renderedCards!=='undefined'&&renderedCards?.set&&rowOpenId)renderedCards.set(rowOpenId,row);
    const tile=typeof detailTile==='function'?detailTile(rowOpenId):null;
    if(tile){
      const markup=cardReferenceMarkup(row,rowOpenId);
      const existing=tile.querySelector?.('.card-reference');
      if(existing&&markup&&typeof document!=='undefined'&&document.createElement){
        const tmp=document.createElement('div');tmp.innerHTML=markup;
        const nextEl=tmp.firstElementChild;
        if(nextEl&&existing.replaceWith){existing.replaceWith(nextEl)}
        else if(existing){const amt=existing.querySelector?.('.cr-amount');if(amt)amt.textContent=Number(next.amountTwd)>0?localPrice(next.amountTwd,true):referenceAmountText(next.amount,next.currency)}
      }else if(existing&&!markup){
        existing.remove?.();
      }else if(!existing&&markup&&typeof document!=='undefined'&&document.createElement){
        const pricing=tile.querySelector?.('.card-pricing');
        if(pricing){const tmp=document.createElement('div');tmp.innerHTML=markup;if(tmp.firstElementChild)pricing.append(tmp.firstElementChild)}
      }
    }
    updated++;
  }
  return updated;
}
if(typeof window!=='undefined'){window.detailHeadlineMarkup=detailHeadlineMarkup;window.headlineConfidence=headlineConfidence;window.headlineFromCardMarket=headlineFromCardMarket;window.otherPlatformPrices=otherPlatformPrices;window.syncWallCardPrice=syncWallCardPrice}
function cardGameLabel(card){const catalogName=G(card.game).nameZh;if(catalogName)return t(catalogName);const found=(window.CARD_GAMES||[]).find(item=>item.id===card.game)?.name;return found?t(found):card.game||t('IP 待補')}
// 數量就是收藏：數量 > 0 即「已收藏」，☆ 只是把數量設成 1（或詢問後移除）的快速鍵。
function watchQuantity(id){const value=Number(watchlist[String(id)]);return Number.isInteger(value)&&value>0?value:0}
function isFavorite(id){return watchQuantity(id)>0}
function isWish(id){return watchlistMeta[String(id)]?.wish===true}
function tradeQuantity(id){const qty=watchQuantity(id),value=Number(watchlistMeta[String(id)]?.trade);return qty>0&&Number.isInteger(value)&&value>0?Math.min(value,qty):0}
function allKnownCards(){const rows=[...(currentCardRows||[]),...(C?.cards||[])];return [...new Map(rows.map(card=>[String(card.id),card])).values()]}
function cardForWatch(id){const saved=watchlistMeta[String(id)],card=allKnownCards().find(item=>String(item.id)===String(id));/* 日版收錄只看存的那一次，畫面上同一張卡可能是別次收錄 */if(saved?.v&&(/^yugioh-jp-/.test(saved.seriesId||'')||saved.printingId&&card?.printings?.some(p=>p.metadata?.release)))return{...saved,__watchlistSnapshot:true};if(card)return card;const snapshot=watchlistMeta[String(id)];return snapshot?{...snapshot,__watchlistSnapshot:true}:null}
// ADR 0045：收藏以實體卡 ID 為鍵（搜尋列的 id 是作品層 ID，所以用 cardOpenId 取畫面上那個版本的實體卡）；舊資料若以作品層 ID 存，仍對得上。
const CS=window.CollectionStore,COMMON_FINISHES=['normal','holo','reverse'],renderedCards=new Map();
function physicalIdOf(card){const id=String(cardOpenId(card));return id===String(card.id)&&card.physicalCardIds?.length===1?String(card.physicalCardIds[0]):id}
function entryKey(card){const key=physicalIdOf(card);return[key,String(card.id)].find(item=>watchQuantity(item)>0||isWish(item))||key}
function cardSnapshot(card,key,preferredRegion='',allowDetail=true,shown=null){
  const ps=Array.isArray(card?.printings)?card.printings:[];
  const own=ps.filter(p=>String(p.cardId)===String(key));
  const detailReg=allowDetail&&typeof activeDetailViewingRegion!=='undefined'&&activeDetailViewingRegion&&String(activeDetailCardId||'')===String(key)?String(activeDetailViewingRegion).toUpperCase():'';
  const inCollection=typeof inCollectionView==='function'&&inCollectionView(),wantedRegion=String(preferredRegion||(card.__shownRegion!=null?card.__shownRegion:detailReg||(!inCollection?activeBrowseRegion():''))||'').toUpperCase();
  const regions=[...new Set((own.length?own:ps).map(p=>String(p?.region||'').toUpperCase()).filter(Boolean))],regionAmbiguous=regions.length>1;
  const printing=shown||(own.length===1?own[0]:null)||(wantedRegion&&own.find(p=>String(p?.region||'').toUpperCase()===wantedRegion))||(wantedRegion&&ps.find(p=>String(p?.region||'').toUpperCase()===wantedRegion))||(!regionAmbiguous?own[0]||ps[0]:null);
  const region=String(printing?.region||(wantedRegion&&(!regionAmbiguous||regions.includes(wantedRegion))?wantedRegion:'')||(!regionAmbiguous?card.region||ps[0]?.region:'')||'').toUpperCase();
  const isYgo=cardGameId(card)==='yugioh',cardNum=isYgo?printedNumber('yugioh',printing?.localCardNumber):(card.officialCardNumber||printing?.localCardNumber||''),fill=isYgo&&shown?{}:card;/* 遊戲王已指定印刷：缺的欄位留空，不借卡片層（別的印刷）的 */
  return{id:String(key),canonicalId:String(card.canonicalId||card.id||''),game:cardGameId(card)||'',...(printing?.seriesId||fill.seriesId?{seriesId:printing?.seriesId||fill.seriesId}:{}),...(isYgo&&printing?.id!=null?{printingId:String(printing.id)}:{}),nameZh:card.nameZh||'',nameEn:card.nameEn||'',nameJa:card.nameJa||'',nameKo:card.nameKo||'',officialCardNumber:cardNum,...(cardNum?{}:card.notPrinted||card.metadata?.numberStatus==='not-printed'?{notPrinted:true}:isYgo||card.__collection||card.__watchlistSnapshot?{}:{notPrinted:false}),rarity:printing?.rarity||fill.rarity||'',region,version:printing?.metadata?.variantName||printing?.metadata?.release?.version||card.metadata?.variantName||'',image:(printing?.imageUrl&&!printing.imageRehostRequired?printing.imageUrl:printing?.metadata?.release?'':image(card))||''};
}
// 遊戲王的 8 位數字是卡片密碼，不是印在卡上的卡號，收藏不顯示。
function printedNumber(gameId,raw){return gameId==='yugioh'&&/^\d+$/.test(String(raw??'').trim())?'':raw||''}
// 日版卡牆把舊印刷換成收錄：沒有編號的舊收藏要和換之前的印刷比（release.was）；後來補進來的收錄舊站沒有，不參加，免得只剩一筆時指到別張。
const releaseOf=p=>p?.metadata?.release||null,isJpReleaseId=id=>/^jp-\d+\.\d+\.\d+\./.test(String(id??''));
function ygoPrintingBefore(p,meta){
  const release=releaseOf(p);if(!release||release.unconfirmed||release.unavailable||/^yugioh-jp-/.test(meta.seriesId||''))return p;
  return release.was?{region:p.region,...release.was}:null;
}
// 收藏記的是哪一個遊戲王印刷：有印刷 ID 就用它；只有一種版本就是它；否則已記的地區、系列、稀有度剛好只對上一個才算。其他都不猜，並標示版本未確認。
function ygoPrintingState(card,meta){
  const all=Array.isArray(card?.printings)?card.printings:[];
  if(meta.printingId!=null&&meta.printingId!==''){
    const pid=String(meta.printingId),known=all.find(p=>String(p.id)===pid||releaseOf(p)?.key===pid);
    if(known)return{hit:known,candidates:[known],unconfirmed:false};
    // 日版收錄讀不到或開關關閉：不是玩家記錯，照原樣保留，不標未確認，之後再查
    if(isJpReleaseId(pid)&&card?.jpWall!=='ready')return{hit:null,candidates:[],unconfirmed:false,unknown:true};
    return{hit:null,candidates:all,unconfirmed:all.length>0};
  }
  if(!all.length)return{hit:null,candidates:[],unconfirmed:false};
  const old=all.map(p=>({p,was:ygoPrintingBefore(p,meta)})).filter(x=>x.was);
  if(old.length===1&&['region','seriesId'].every(key=>!meta[key]||old[0].was[key]===meta[key]))return{hit:old[0].p,candidates:[old[0].p],unconfirmed:false};
  const same=meta.region?old.filter(({was})=>was.region===meta.region&&(!meta.seriesId||was.seriesId===meta.seriesId)&&(!meta.rarity||(was.rarity||'')===meta.rarity)).map(x=>x.p):[];
  if(same.length===1)return{hit:same[0],candidates:same,unconfirmed:false};
  return{hit:null,candidates:same.length>1?same:all,unconfirmed:true};
}
function savedYgoPrinting(card,meta){return ygoPrintingState(card,meta).hit}
function ygoPrintingChoice(p){const release=releaseOf(p);return{printingId:String(p.id),region:p.region||'',seriesId:p.seriesId||'',set:p.localSetCode||'',number:printedNumber('yugioh',p.localCardNumber),rarity:p.rarity||'',variant:p.metadata?.variantName||'',image:p.imageUrl&&!p.imageRehostRequired?p.imageUrl:'',...(release?{version:release.version||'',pack:release.pack||''}:{})}}
// 對不回印刷時，已記下的版本照舊，不換成別的印刷，也不看畫面上正在看哪個版本；多候選或無法確認時標記 printingUnconfirmed。
function savedYgoSnapshot(card,key,meta){
  const state=ygoPrintingState(card,meta),hit=state.hit,snapshot=cardSnapshot({...card,__shownRegion:''},key,meta.region||'',false,hit||{region:meta.region,seriesId:meta.seriesId,rarity:meta.rarity});
  if(!hit){
    snapshot.officialCardNumber=printedNumber('yugioh',meta.officialCardNumber);
    /* 日版收錄打開時，玩家確認前只留原本存的圖和版本，沒有就空著，不借別張 */
    if(card.jpWall||/^yugioh-jp-/.test(meta.seriesId||'')||isJpReleaseId(meta.printingId)){snapshot.image=meta.image||'';snapshot.version=meta.version||''}else if(meta.image)snapshot.image=meta.image;
    if(meta.printingId!=null&&meta.printingId!=='')snapshot.printingId=String(meta.printingId);
    if(state.unconfirmed){snapshot.printingUnconfirmed=true;snapshot.printingChoices=state.candidates.filter(p=>p?.id!=null).map(ygoPrintingChoice)}
  }
  // 從舊印刷連回來的：玩家原本存的系列、稀有度照留，不換成收錄的寫法
  else if(releaseOf(hit)?.was)for(const field of ['seriesId','rarity'])if(meta[field])snapshot[field]=meta[field];
  return snapshot;
}
// 一張卡只存一筆收藏。遊戲王日版：畫面上這一版不是收藏的那一版時，回傳收藏的那一版（saved 是 null 代表現在認不出來），張數、價格、移除都要停用。
function heldOtherRelease(key,card){
  const meta=watchlistMeta[String(key)];
  if(!meta||!card||card.__collection||card.__watchlistSnapshot||cardGameId(card)!=='yugioh'||!(watchQuantity(key)||isWish(key)))return null;
  if(!/^yugioh-jp-/.test(meta.seriesId||'')&&!card.jpWall&&!(card.printings||[]).some(p=>p.metadata?.release)||!meta.printingId&&!meta.region)return null;
  const state=ygoPrintingState(card,meta),saved=state.hit;
  return saved&&saved===wallPrinting(card)?null:{meta,saved,unknown:Boolean(state.unknown)};
}
function heldReleaseLabel({meta,saved}){
  const release=saved?.metadata?.release,rarity=saved?.rarity||meta.rarity;
  return [rn(saved?.region||meta.region,'yugioh'),printedNumber('yugioh',saved?.localCardNumber||meta.officialCardNumber),rarity&&rarityInfo(rarity,'yugioh').code,release?.version||meta.version,release?.pack].filter(Boolean).join(' · ');
}
const heldReleaseText=(key,held)=>watchQuantity(key)?t('你收藏的是：{version}',{version:heldReleaseLabel(held)}):t('你的願望單裡是：{version}',{version:heldReleaseLabel(held)});
function persistCollection(){if(typeof stampSync==='function')stampSync();return writeCollection()}
// 日版收錄的收藏另存一份舊前端不認得的鍵，連同當時的同步紀錄；原本的鍵只留版本、不放金額。還開著的舊分頁會把別版的價格寫進這一筆、或整包存檔蓋掉它，讀回時一律以這一份為準。
const HELD_KEY='cardscope-jp-releases',PRICE_FIELDS=['refJpy','refDate','cost'],HELD_FIELDS=['printingId','printingAt','region','seriesId','rarity','version','image','officialCardNumber','notPrinted','numberChecked','printingChecked','printingUnconfirmed','printingChoices','picked',...PRICE_FIELDS];
const readHeld=()=>{try{return JSON.parse(uiLocal.get(HELD_KEY,'{}'))||{}}catch{return{}}},withoutFields=(row,fields)=>Object.fromEntries(Object.entries(row).filter(([key])=>!fields.includes(key)));
// 寫入前一定先跑這裡：上次讀到或寫出的（collBase）、這個分頁現在的、剛讀到的最新資料三方比對。別的分頁剛存、這裡還沒收到通知的收錄與金額才不會被整包蓋掉；同步紀錄也一起接過來。
// 讀到的三個鍵都沒變就直接跳過。全部是空的（瀏覽器資料被清掉）不算別的分頁逐筆移除；真的清空由 storage 通知（event）處理。
const COLL_KEYS=['cardscope-watchlist','cardscope-watchlist-meta',HELD_KEY],collRaw=()=>COLL_KEYS.map(key=>uiLocal.get(key,''));
let collBase={raw:[],list:'{}',metas:'{}'};
const rememberCollection=(raw,list,metas)=>{collBase={raw,list:JSON.stringify(list),metas:JSON.stringify(metas)}};
function catchUp(event){
  const raw=collRaw(),ready=typeof oldTabPrices!=='undefined'&&oldTabPrices,sync=typeof adoptSync==='function';
  if(!CS||!event&&(raw.every((value,at)=>value===collBase.raw[at])||!raw.some(Boolean))){if(sync)adoptSync();return}
  const read=text=>{try{const value=JSON.parse(text||'{}');return value&&typeof value==='object'&&!Array.isArray(value)?value:{}}catch{return{}}},list=read(raw[0]),metas=read(raw[1]),lost=restoreHeld(list,metas);
  const repicked=ready?restorePicked(metas):[],merged=CS.mergeTabs({list:read(collBase.list),metas:read(collBase.metas)},{list:watchlist,metas:watchlistMeta},{list,metas},HELD_FIELDS);
  rememberCollection(raw,list,metas);
  [[watchlist,merged.list],[watchlistMeta,merged.metas]].forEach(([target,fresh])=>{Object.keys(target).forEach(id=>delete target[id]);Object.assign(target,fresh)});
  // 只替「照剛讀到的」那些卡整理同步紀錄；這個分頁剛改的要留給 stampSync 記時間
  if(sync){const theirs=id=>watchlistMeta[id]===metas[id];adoptSync();repicked.filter(theirs).forEach(resignSync);settleHeld(theirs)}
  if(!ready)return;
  noteLostPrices([...merged.lost.map(lostEntry),...(event?[]:lost)]);
  // 別的新分頁分幾次寫入，收到通知時可能只讀到一半，會誤以為有衝突：等寫完再讀一次才列
  if(event&&lost.length){clearTimeout(heldTimer);heldTimer=setTimeout(()=>noteLostPrices(restoreHeld(readUiObject('cardscope-watchlist'),readUiObject('cardscope-watchlist-meta'))),500)}
}
const lostEntry=({id,q,meta})=>({...meta,id,kept:{q,meta}});
function writeCollection(){
  catchUp();
  if(typeof keepPicked==='function')keepPicked();
  const held={},metas={...watchlistMeta},before=readHeld(),prev=collRaw(),seen=id=>syncState&&syncUi.sent?.[id]!==undefined?syncUi.sent[id]:before[id]?.up;
  // 換回一般印刷的卡也繼續記在獨立那一份：還開著的舊分頁可能再把日版收錄（沒有金額）整包寫回來，要認得出那是舊的
  for(const [id,meta] of Object.entries(watchlistMeta))if(CS?.isJpRelease(meta)||before[id]){held[id]={q:watchQuantity(id),meta,rec:syncState?.records[id],up:seen(id)};if(CS?.isJpRelease(meta))metas[id]=withoutFields(meta,['picked',...PRICE_FIELDS])}
  // 先存這一份再改原本的鍵，最後才拿掉不用的：存到一半失敗也不會少了金額
  const first=JSON.stringify({...before,...held});
  for(const id of Object.keys(before))if(!held[id]&&syncState&&seen(id))held[id]={up:seen(id)}; // 剛移除、還沒同步：記得這台看過哪一份，同步時才分得出雲端的是不是別台後來改的
  const last=JSON.stringify(held),any=last!=='{}',put=(at,value)=>value===prev[at]||uiLocal.set(COLL_KEYS[at],value),drop=at=>{try{localStorage.removeItem(COLL_KEYS[at])}catch{}};
  if(!((first==='{}'||put(2,first))&&uiLocal.set(COLL_KEYS[0],JSON.stringify(watchlist))&&(!prev[1]&&!Object.keys(metas).length||uiLocal.set(COLL_KEYS[1],JSON.stringify(metas))))){
    prev.forEach((value,at)=>{if(collRaw()[at]!==value){if(value)uiLocal.set(COLL_KEYS[at],value);else drop(at)}}); // 寫到一半失敗就放回原樣，不留一半的修改
    return false;
  }
  if(last!==first){if(any)uiLocal.set(HELD_KEY,last);else drop(2)}
  if(any&&syncState)syncUi.sent=undefined;
  rememberCollection(collRaw(),watchlist,watchlistMeta);
  return true;
}
// 把獨立的那一份疊回剛讀進來的收藏。舊分頁移除的卡會回來（分不出是玩家移除還是被舊資料蓋掉，寧可留著）；回傳舊分頁寫進來、沒有沿用的版本與金額。
function restoreHeld(list,metas){
  const held=readHeld(),lost=[],priced=meta=>meta.refJpy>0||meta.cost>0,at=meta=>Date.parse(meta.printingAt)||0;
  for(const [id,saved] of Object.entries(held)){
    if(!saved?.meta)continue;
    const theirs=metas[id],special=CS?.isJpRelease(saved.meta);
    // 已經換回一般印刷：只有舊分頁又寫回日版收錄、或更早的選擇時才還原，其他照舊分頁的（一般卡在舊分頁本來就能改）
    if(!special&&!(theirs&&(CS?.isJpRelease(theirs)||at(theirs)<at(saved.meta))))continue;
    if(theirs&&(priced(theirs)||theirs.printingId&&theirs.printingId!==saved.meta.printingId))lost.push(lostEntry({id,q:Number(list[id])||saved.q,meta:theirs}));
    if(saved.q>0&&!(Number(list[id])>0))list[id]=saved.q;
    metas[id]=theirs?{...withoutFields(theirs,HELD_FIELDS),...Object.fromEntries(HELD_FIELDS.filter(key=>key in saved.meta).map(key=>[key,saved.meta[key]]))}:{...saved.meta};
  }
  // 沒有獨立那一份的日版收錄，只會是舊分頁匯入的：金額可能是看著別版填的，不沿用
  for(const [id,meta] of Object.entries(metas))if(!held[id]&&CS?.isJpRelease(meta)&&priced(meta)){lost.push({...meta,id});metas[id]=withoutFields(meta,['picked',...PRICE_FIELDS])}
  return lost;
}
const heldLost=restoreHeld(watchlist,watchlistMeta);
rememberCollection(collRaw(),watchlist,watchlistMeta);
// 舊 ☆ 清單只在第一次載入時搬成數量 1（已有數量的不變）。舊鍵原封不動留作備份；數量寫入成功才記下已搬移，失敗下次載入再搬，不會遺失。
function migrateLegacyFavorites(){
  if(!CS||uiLocal.get('cardscope-collection-unified','')==='1')return;
  Object.assign(watchlist,CS.migrateFavorites(legacyFavoriteIds,watchlist).watchlist);
  if(writeCollection())uiLocal.set('cardscope-collection-unified','1');
}
migrateLegacyFavorites();
// 在收藏內時保留畫面快照與使用者填的品況／版本／備註；移出收藏就一併刪除。
function touchMeta(key,selectedNow=false){
  const qty=watchQuantity(key),meta=watchlistMeta[key];
  if(!qty&&!meta?.wish){delete watchlistMeta[key];return}
  if(meta&&meta.trade>0){if(!qty)delete meta.trade;else if(meta.trade>qty)meta.trade=qty}
  if(meta&&!qty){delete meta.cost;delete meta.refJpy;delete meta.refDate}
  const card=renderedCards.get(key)||allKnownCards().find(item=>String(item.id)===key);
  if(card&&!card.__collection){
    const old=watchlistMeta[key]||{},adopt=!old.printingId&&!old.region&&(selectedNow||!qty&&!old.v);
    if(!adopt&&cardGameId(card)==='yugioh')return; // 已在收藏的遊戲王卡不拿畫面上這一列重判印刷（系列卡牆只帶該系列的印刷）；缺的資料由 resolveCollection 用完整卡片資料補
    const allowDetail=selectedNow||Boolean(old.region)||(!old.versionUnconfirmed&&!old.v),shown=!old.v||selectedNow&&!old.region?wallPrinting(card):null,snapshot=cardSnapshot(card,key,old.region||'',allowDetail,(card.printings||[]).includes(shown)?shown:null),next={...old,...snapshot,v:1};
    if(snapshot.printingId){next.printingAt=CS.nextPrintingAt(old.printingAt,Date.now());delete next.printingUnconfirmed;delete next.printingChoices}
    if(selectedNow&&snapshot.region&&new Set(['onepiece','dragonball-fw']).has(snapshot.game)){next.versionConfirmed=true;delete next.versionUnconfirmed;delete next.versionChoices}
    watchlistMeta[key]=next;
  }
}

const cardscopeBaseFilteredCards=typeof filteredCards==='function'?filteredCards:null;
if(cardscopeBaseFilteredCards){
  filteredCards=function(rows){const result=cardscopeBaseFilteredCards(rows);const owned=favoritesOnly?result.filter(card=>isFavorite(entryKey(card))):result;return missingOnlyActive()?owned.filter(card=>!isFavorite(entryKey(card))):owned};
  // 預設（依編號）排序時，搜尋到的完整卡號命中留在最上面：B1-38 不排在寶可夢 web1-038 後面。
  const numberSortedCards=filteredCards;
  filteredCards=function(rows){const shown=numberSortedCards(rows);return cardFilters.sort==='number-asc'?[...shown].sort((a,b)=>Boolean(b.exactNumber)-Boolean(a.exactNumber)):shown};
}

// 官方還沒公開卡圖的 RGB 稀有度（30th 赤／綠／藍夢幻，卡號 R／G／B）：不用任何卡圖，畫自家的配色佔位（與 price-movers.js 同一組樣式）。
function cardRgbLetter(card){const n=String(cardNumberLabel(card)).trim();return cardRarityLabel(card)==='RGB'&&/^[RGB]$/i.test(n)?n.toUpperCase():''}
function missingImageMarkup(message=t('圖片來源尚未收錄'),rgb=''){
  if(rgb)return `<span class="image-fallback unified-image-fallback rgb-fallback" data-rgb="${rgb.toLowerCase()}"><b aria-hidden="true">${e(rgb)}</b><small>${t('官方尚未公開卡圖')}</small></span>`;
  return `<span class="image-fallback unified-image-fallback"><b>${t('圖片待補')}</b><small>${e(message)}</small></span>`;
}

function cardGameId(card){return typeof card?.game==='object'?card.game.id:card?.game}
function cardHasEmbeddedSample(card,src){
  const gameId=cardGameId(card),values=[src,card?.imageUrl,card?.imageSource,...(card?.images||[]).flatMap(item=>[item.imageUrl,item.sourceUrl,item.source]),...(card?.printings||[]).flatMap(item=>[item.imageUrl,item.sourceUrl,item.source])].filter(Boolean);
  const joined=values.map(value=>{try{return decodeURIComponent(String(value))}catch{return String(value)}}).join(' ').toLowerCase();
  return gameId==='onepiece'&&(/(?:asia-tc|asia-en|en)\.onepiece-cardgame\.com/.test(joined)||joined.includes('/api/images/onepiece?'))||gameId==='weiss-schwarz'&&joined.includes('ws-tcg.com')||gameId==='yugioh'&&/^https:\/\/www\.db\.yugioh-card\.com\/yugiohdb\/get_image\.action/.test(String(src||''));
}
function cardIsSigned(card){
  const values=[card?.rarity,...(card?.printings||[]).flatMap(item=>[item.rarity,item.rarityCode,item.rarityLabel,item.metadata?.variantKey,item.metadata?.variantName])].filter(Boolean).join(' ').toUpperCase();
  return /(^|[^A-Z0-9])(SSP|SP|SEC\+?|OFR|AGR|SIGNED|SIGNATURE|AUTOGRAPH)([^A-Z0-9]|$)/.test(values);
}
// 日版／台版卡沒有自己的圖時，借用同一張英文版卡（同圖鑑編號、同稀有度、唯一候選）的圖；卡面文字不同，要標明。
function cardEnglishStandIn(card,src){const region=card?.region||card?.printings?.[0]?.region;return cardGameId(card)==='pokemon'&&(region==='JP'||region==='TW')&&/^https:\/\/images\.(?:pokemontcg\.io|scrydex\.com)\//.test(String(src||''))}
function cardWatermarkOptions(card,src){const embeddedSample=cardHasEmbeddedSample(card,src),signed=cardIsSigned(card);return{embeddedSample,signed,suppressOverlay:signed&&!embeddedSample,englishStandIn:cardEnglishStandIn(card,src)}}

// 卡片頁的卡圖載不到時不能放大：拿掉按鈕、讀屏說明與「點擊卡圖可放大」（留位置，版面不動）；之後載到了再恢復，並記下該張卡實際載成功的網址供放大優先使用。
function setDetailZoom(img,on){
  const art=img.closest?.('.detail-art');if(!art||!(art.dataset.cardZoomSrc||art.dataset.cardZoomSources))return;
  const loaded=on?String(img.currentSrc||img.src||'').trim():'';
  if(loaded)art.dataset.cardZoomLoadedSrc=loaded;else delete art.dataset.cardZoomLoadedSrc;
  art.classList.toggle('can-zoom',on);art.tabIndex=on?0:-1;
  if(on)art.setAttribute('role','button');else art.removeAttribute('role');
  const label=art.querySelector(':scope>.sr-only'),hint=art.closest('.detail-visual')?.querySelector('.detail-zoom-hint');
  if(label)label.hidden=!on;if(hint)hint.style.visibility=on?'':'hidden';
}
// 卡圖載入事件（markup 的 data-img-error="card"）：error／load 不冒泡，用 document 的 capture 監聽；其他種類的圖在 ui-actions.js。
function cardImageFailed(img){
  setDetailZoom(img,false);
  syncCardFallbackNote(img,'');
  const sample=img.parentElement?.querySelector?.('.card-sample-watermark');if(sample)sample.hidden=true;
  // 本站圖片代理已在 Worker 等過逾時，不再延遲 1.5 秒重試同一網址，直接進備援或佔位。
  const isProxy=/(?:^|\/\/[^/]+)\/api\/images\/onepiece(?:[?#]|$)/.test(String(img.src||''));
  if(!isProxy&&!img.dataset.retried){img.dataset.retried='1';img.style.visibility='hidden';setTimeout(()=>{if(img.isConnected===false)return;img.src=img.src+(img.src.includes('?')?'&':'?')+'retry=1'},1500);return}
  const next=JSON.parse(img.dataset.fallbacks||'[]');
  while(next.length){
    const item=next.shift(),nextUrl=typeof item==='string'?item:item?.url||'';
    if(!nextUrl)continue;
    img.dataset.fallbacks=JSON.stringify(next);
    const nextRegion=typeof item==='string'?'':String(item?.region||'').trim().toUpperCase(),ownRegion=String(img.dataset.imgRegion||'').trim().toUpperCase();
    if(nextRegion&&nextRegion!==ownRegion)img.dataset.fallbackRegion=nextRegion;else delete img.dataset.fallbackRegion;
    img.src=nextUrl;return;
  }
  img.dataset.fallbacks='[]';
  delete img.dataset.fallbackRegion;
  syncCardFallbackNote(img,'',true);
  img.hidden=true;img.nextElementSibling.hidden=false;
}
function syncLoadedCardImages(root=document){
  root?.querySelectorAll?.('img[data-img-error="card"]')?.forEach?.(img=>{if(img.complete&&img.naturalWidth>0)cardImageLoaded(img)});
}
function cardImageLoaded(img){
  if(img.hidden)return;
  img.style.visibility='';
  const sample=img.parentElement?.querySelector?.('.card-sample-watermark');if(sample)sample.hidden=img.naturalWidth===0;
  const region=String(img.dataset?.fallbackRegion||'').trim().toUpperCase(),ownRegion=String(img.dataset?.imgRegion||'').trim().toUpperCase();
  syncCardFallbackNote(img,region&&region!==ownRegion?region:'');
  setDetailZoom(img,true);
}
function syncCardFallbackNote(img,region,allFailed=false){
  if(!img?.closest||typeof document?.createElement!=='function')return;
  const detailVisual=img.closest('.detail-visual'),cardEl=!detailVisual&&img.closest('article.card');
  if(!detailVisual&&!cardEl)return;
  const isList=Boolean(cardEl&&cardEl.classList?.contains?.('card-list'));
  const host=detailVisual?detailVisual.querySelector('.detail-position'):isList?cardEl.querySelector('.card-list-facts'):cardEl.querySelector('.card-flags');
  const scope=host||detailVisual||cardEl;
  const clearNote=()=>{
    const prev=scope?.querySelector?.('.card-lang-note[data-runtime-fallback-note]');
    if(prev){const parent=prev.parentElement;prev.remove();if(parent?.dataset?.runtimeFlags==='1'&&!parent.children.length)parent.remove()}
    if(allFailed)scope?.querySelectorAll?.('.card-lang-note').forEach(el=>{el.hidden=true});
  };
  if(!region){clearNote();return}
  const gameId=img.dataset?.imgGame||'',regionName=typeof rn==='function'?rn(region,gameId):region;
  const label=t('暫用{region}卡圖',{region:regionName}),tip=t('原本的卡圖暫時無法載入，暫用{region}同一張卡的圖；卡面文字可能不同',{region:regionName});
  let container=host;
  if(!container&&cardEl&&!isList){
    container=document.createElement('div');
    container.className='card-flags';
    container.dataset.runtimeFlags='1';
    const actions=cardEl.querySelector('.card-actions');
    if(actions)cardEl.insertBefore(container,actions);else cardEl.append(container);
  }
  if(!container)return;
  let note=container.querySelector('.card-lang-note[data-runtime-fallback-note]')||container.querySelector('.card-lang-note');
  if(!note){
    note=document.createElement('span');
    note.className='badge card-lang-note';
    note.dataset.runtimeFallbackNote='1';
    if(isList){
      const before=container.querySelector('strong,.card-reference');
      if(before)container.insertBefore(note,before);else container.append(note);
    }else container.append(note);
  }
  note.hidden=false;
  if(note.textContent!==label){note.textContent=label;note.title=tip}
  note.dataset.runtimeFallbackNote='1';
}
document.addEventListener('error',event=>{if(event.target?.dataset?.imgError==='card')cardImageFailed(event.target)},true);
document.addEventListener('load',event=>{if(event.target?.dataset?.imgError==='card')cardImageLoaded(event.target)},true);

// 卡圖來源說明放在卡圖外（以前疊在圖上會蓋住卡面）：TCGplayer 商品圖、借用英文版或其他版本的圖都要標明。
function cardImageNote(src,options={}){
  const show=url=>typeof displayImageUrl==='function'?displayImageUrl(url):url,own=show(src);
  const fallbackUrl=item=>show(typeof item==='string'?item:item?.url||'');
  src=own||(options.fallbacks||[]).map(fallbackUrl).find(Boolean);
  if(!src)return '';
  const otherVersion=!own;
  const borrowed=borrowedImageRegion(src,options);
  if(borrowed){const region=rn(borrowed,options.game);return `<span class="badge card-lang-note" data-runtime-fallback-note="1" title="${e(t('這個版本沒有可用的卡圖，暫用其他版本同一張卡的圖；卡面文字可能不同'))}">${e(t('暫用{region}卡圖',{region}))}</span>`}
  return /^https:\/\/product-images\.tcgplayer\.com\//.test(src)?`<span class="badge card-lang-note" title="${e(t('官方與 TCGdex 都沒有這張卡的圖，暫用 TCGplayer 的商品圖'))}">${t('TCGplayer 卡圖')}</span>`:options.englishStandIn?`<span class="badge card-lang-note" title="${e(t('這個版本沒有可用的卡圖，暫用英文版同一張卡的圖；卡面文字不同'))}">${t('英文版卡圖')}</span>`:otherVersion?`<span class="badge card-lang-note" title="${e(t('這個版本沒有可用的卡圖，暫用其他版本同一張卡的圖；卡面文字可能不同'))}">${e(options.otherVersionLabel||t('其他版本卡圖'))}</span>`:'';
}

function resilientImage(src,alt,message,options={}){
  const show=url=>typeof displayImageUrl==='function'?displayImageUrl(url):url;
  src=show(src);
  // 第一次載入失敗先隔 1.5 秒用同網址（加 retry=1）重試一次（官方站偶爾回 503）；還失敗才依序改用其他版本的圖（例如台灣官方站維護時改用日版圖），與放大檢視一致
  const fallbackMap=new Map();
  for(const raw of options.fallbacks||[]){
    const url=show(typeof raw==='string'?raw:raw?.url||'');
    const region=typeof raw==='string'?'':String(raw?.region||'').trim().toUpperCase();
    const cleanRegion=/^(JP|TW|US|KR|CN|ASIA)$/.test(region)?region:'';
    if(!url||url===src)continue;
    const prev=fallbackMap.get(url);
    if(!prev)fallbackMap.set(url,{url,region:cleanRegion});
    else if(!prev.region&&cleanRegion)prev.region=cleanRegion;
  }
  const fallbackItems=[...fallbackMap.values()];
  // 這個版本本身沒有圖（例如日版 M6a 的 SAR）：直接用其他版本同一張卡的圖，並標示
  const otherVersion=!src&&fallbackItems.length>0;
  if(otherVersion)src=fallbackItems.shift().url;
  if(!src)return missingImageMarkup(message,options.rgb);
  const sample=options.embeddedSample||options.suppressOverlay?'':`<span class="card-sample-watermark" aria-hidden="true" hidden>SAMPLE</span>`;
  // 走到這裡一定有圖片網址，載不到是來源的問題，不能說成沒有收錄
  const fallbackTitle=String(alt||'').trim();
  const serializedFallbacks=fallbackItems.map(item=>item.region?{url:item.url,region:item.region}:item.url);
  const ownRegion=/^(JP|TW|US|KR|CN|ASIA)$/.test(String(options.region||'').trim().toUpperCase())?String(options.region).trim().toUpperCase():'';
  const borrowed=borrowedImageRegion(src,options);
  const borrowedAttr=borrowed?` data-fallback-region="${e(borrowed)}"`:'';
  const regionAttr=ownRegion?` data-img-region="${e(ownRegion)}"`:'';
  const gameAttr=ownRegion&&options.game?` data-img-game="${e(options.game)}"`:'';
  return `<img src="${e(src)}" alt="${e(alt)}" loading="lazy" decoding="async"${serializedFallbacks.length?` data-fallbacks="${e(JSON.stringify(serializedFallbacks))}"`:''}${regionAttr}${gameAttr}${borrowedAttr} data-img-error="card"><span class="image-fallback unified-image-fallback is-unavailable" hidden><b>${fallbackTitle?e(fallbackTitle):t('圖片待補')}</b><small>${t('圖片來源連不上，恢復後會再顯示')}</small></span>${sample}`;
}

// 台版寶可夢會用到的日版圖網址；options 與 resilientImage 相同
function jpArtUrls(options={}){
  if(options.game!=='pokemon'||String(options.region||'').toUpperCase()!=='TW')return [];
  return (options.fallbacks||[]).filter(item=>item?.region==='JP').map(item=>item.url);
}
// 這張台版卡只有借來的日版圖時，放大要用的網址
const borrowedArtSources=(card,printing)=>jpArtUrls({game:cardGameId(card),region:printing?.region||card.region||card.printings?.[0]?.region,fallbacks:cardFallbackItems(card,printing,collectImageSources((card.fallbackImageUrls||[]).flatMap(url=>[providerHighResolutionSource(url),url])))});
// 合組搜尋可能一開始就顯示別版的圖，載入前後都要保留來源標示。
function borrowedImageRegion(src,options){
  if(options.game!=='pokemon'||!options.region)return '';
  const url=String(src||'').replace(/[?&]retry=1$/,'');
  const region=(options.fallbacks||[]).find(item=>item?.url===url&&item.region)?.region;
  return region&&region!==options.region?region:'';
}

function installViewToggle(){
  const tools=$('cardTools');if(!tools||$('cardViewSwitch'))return;
  // 第一屏工具列只放 3 個主篩選（版本／地區、稀有度、排序）；其餘工具收進「更多篩選與工具」<details>。
  const controls=document.createElement('div');controls.id='cardControls';controls.className='card-controls';
  const regionField=document.createElement('div');regionField.className='filter-field filter-region';
  const regLabel=document.createElement('label');regLabel.setAttribute('for','cardRegionFilter');regLabel.textContent=t('版本');
  const regSel=document.createElement('select');regSel.id='cardRegionFilter';regSel.setAttribute('aria-label',t('版本'));
  regionField.append(regLabel,regSel);
  const more=document.createElement('details');more.id='moreTools';more.className='more-tools';
  const moreSum=document.createElement('summary');moreSum.textContent=t('更多篩選與工具');
  const moreBody=document.createElement('div');moreBody.id='moreToolsBody';moreBody.className='more-tools-body';
  more.append(moreSum,moreBody);
  const segment=(id,label,key,items)=>{const host=document.createElement('div');host.id=id;host.className='view-switch';host.setAttribute('role','group');host.setAttribute('aria-label',label);host.innerHTML=items.map(([value,text])=>`<button type="button" data-${key}="${value}" aria-pressed="false">${e(text)}</button>`).join('');return host};
  const display=segment('cardViewSwitch',t('顯示方式'),'view',[['grid',t('圖鑑')],['list',t('清單')]]),group=segment('cardGroupSwitch',t('分組'),'group',[['none',t('不分組')],['rarity',t('依稀有度')]]);
  const rarityField=$('rarityFilter')?.closest?.('.filter-field'),sortField=$('cardSort')?.closest?.('.filter-field'),priceField=$('priceFilter')?.closest?.('.filter-field');
  controls.append(regionField,...[rarityField,sortField].filter(Boolean));
  const modeBtn=$('cardsMode'),priceInfo=$('priceInfo');
  moreBody.append(display,group,...[priceField,modeBtn,priceInfo].filter(Boolean));
  // 手機把篩選收成一排可左右滑；電腦版這層是 display:contents，版面不變
  const row=document.createElement('div');row.id='cardToolRow';row.className='slide-row';row.append(controls,more);tools.prepend(row);
  // 展開「更多篩選與工具」時支援從頂端區下拉關閉，保留內容捲動與點擊操作
  attachPullDownClose({root:more,handle:moreSum,panel:moreBody,scroller:moreBody,topZone:56,isOpen:()=>Boolean(more.open),onClose:()=>{more.open=false}});
  const browseSel=$('browseRegion');
  const syncRegion=()=>{
    if(!regSel||!browseSel)return;
    const hide=(typeof game==='undefined'||game==='all')||inCollectionView()||(typeof activeSearch!=='undefined'&&Boolean(activeSearch)&&activeSearch.game!=='all');
    regionField.hidden=hide;
    if(hide)return;
    const opts=[...(browseSel.options||[])].map(o=>`<option value="${e(o.value)}">${e(o.textContent)}</option>`).join('');
    if(regSel.innerHTML!==opts)regSel.innerHTML=opts;
    regSel.value=browseSel.value||'all';
    fitCardFilters();
  };
  if(regSel&&browseSel){
    regSel.onchange=()=>{if(browseSel.value!==regSel.value){browseSel.value=regSel.value;browseSel.dispatchEvent?.(new Event('change',{bubbles:true}))}};
    browseSel.addEventListener?.('change',syncRegion);
    document.addEventListener?.('cardscope:browse',syncRegion);
    document.addEventListener?.('cardscope:search',syncRegion);
    window.syncRegionScope=syncRegion;// 搜尋開始、結束時由 syncCardsMode 呼叫：那時才知道結果是不是跨版本
    if(globalThis.MutationObserver&&document.body)new MutationObserver(syncRegion).observe(document.body,{attributes:true,attributeFilter:['data-game','data-view']});
    syncRegion();
  }
  controls.onchange=fitCardFilters;if(globalThis.MutationObserver){const refit=new MutationObserver(fitCardFilters);refit.observe(controls,{childList:true,subtree:true});const grid=document.getElementById('cards');if(grid)refit.observe(grid,{childList:true})}fitCardFilters();document.fonts?.ready.then(fitCardFilters);
  display.onclick=event=>{const button=event.target.closest('[data-view]');if(!button||button.dataset.view===cardViewMode)return;cardViewMode=button.dataset.view;drawViewButtons();cards(currentCardRows,true)};
  group.onclick=event=>{const button=event.target.closest('[data-group]');if(!button||button.dataset.group===cardGroupMode)return;cardGroupMode=button.dataset.group;if(cardGroupMode==='rarity'&&!String(cardFilters.sort).startsWith('rarity-')){cardFilters.sort='rarity-desc';cardFilters.sortChosen=true;const sortControl=$('cardSort');if(sortControl)sortControl.value='rarity-desc'}drawViewButtons();if(game!=='all'&&!activeSearch&&cardGroupMode==='rarity')loadCardsPage(true);else if(activeSearch&&cardGroupMode==='rarity'&&typeof resortSearch==='function')resortSearch();else cards(currentCardRows,true)};
  drawViewButtons();
}
// 手機排序與稀有度同一行：依「目前選項」的實際字寬分配寬度（各語系字長不同），只寫 --fit，套不套用由 CSS 媒體查詢決定
let fitCanvas;
// 可左右滑的一排（.slide-row）：還有內容沒露出來的那一側淡出，樣式在 look-archive.css
function slideHints(){document.querySelectorAll('.slide-row').forEach(row=>{const x=Math.abs(row.scrollLeft);row.classList.toggle('more-left',x>4);row.classList.toggle('more-right',x+row.clientWidth<row.scrollWidth-4)})}
window.slideHints=slideHints;
document.addEventListener?.('scroll',event=>{if(event.target.classList?.contains('slide-row'))slideHints()},{capture:true,passive:true});
window.addEventListener?.('resize',slideHints);
function fitCardFilters(){document.querySelectorAll('#cardControls .filter-field select').forEach(select=>{const option=select.selectedOptions[0],style=getComputedStyle(select);if(!option)return;fitCanvas??=document.createElement('canvas').getContext('2d');fitCanvas.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;select.parentElement.style.setProperty('--fit',Math.ceil(fitCanvas.measureText(option.textContent).width)+37)});slideHints()} // 37 = 左右內距 16 + 原生下拉箭頭約 21
function drawViewButtons(){
  const mark=(selector,attribute,current)=>document.querySelectorAll(selector).forEach(button=>{const on=button.dataset[attribute]===current;button.classList.toggle('on',on);button.setAttribute('aria-pressed',String(on))});
  mark('#cardViewSwitch [data-view]','view',cardViewMode);mark('#cardGroupSwitch [data-group]','group',cardGroupMode);
}

// 混合牆（決定：卡片三行）：搜尋結果，或載入的卡跨了不同遊戲、系列、版本（日／台…）。同名同號的卡要靠遊戲、系列、版本標籤分辨；單一系列頁已經是同一批，不重複顯示。
function wallIsMixed(rows){
  if(typeof activeSearch!=='undefined'&&activeSearch)return true;
  if(typeof browse!=='undefined'&&browse?.seriesId&&!inCollectionView())return false;
  const games=new Set(),series=new Set(),regions=new Set();
  for(const card of rows||[]){games.add(cardGameId(card));series.add(card.seriesId||card.printings?.find(p=>p.seriesId)?.seriesId||'');regions.add(card.region||card.printings?.[0]?.region||'')}
  return games.size>1||series.size>1||regions.size>1;
}
function cardActionsMarkup(card){
  const key=entryKey(card);renderedCards.set(key,card);if(renderedCards.size>800)renderedCards.delete(renderedCards.keys().next().value);
  const id=e(key),quantity=watchQuantity(key),cardName=wallName(card);
  // 收藏是一個開關（使用者 2026-11-26：不管張數）：☆ 按一下收藏，★ 再按一下取消。資料層仍存數量（新收藏為 1），畫面不顯示。
  const body=`<button type="button" class="favorite-toggle" data-action="favorite" data-favorite-id="${id}" aria-pressed="${quantity?'true':'false'}" aria-label="${e(quantity?t('已收藏：{name}，按一下取消',{name:cardName}):t('加入我的收藏：{name}',{name:cardName}))}" title="${e(quantity?t('已收藏，按一下取消'):t('加入我的收藏'))}">${quantity?'★':'☆'}</button>`;
  return `<div class="card-actions" data-action="card-actions" data-card-key="${id}">${body}</div>`;
}

// Three sticker tiers for the binder theme: top (SAR/UR/SEC…), high (SR/AR/RRR…), and everything else.
// TR 依遊戲：航海王的 TR 是最高稀有度；寶可夢的 TR 排在 RRR 後面（data/rarity-rankings.json）。
function rarityTier(label,game){const code=String(label||'').trim().toUpperCase();if(/^TR\b/.test(code))return game==='onepiece'?'top':'high';if(/^(SAR|UR|FUR|BWR|SEC|HR|SSR|MA|CSR|SP|SSP|OFR|BSR|MUR|RGB|ACE)\b/.test(code))return 'top';if(/^(SR|AR|RRR|CHR|K|L|PR|S)\b/.test(code))return 'high';return 'base'}
// Cards kept although the Japanese official card search does not list them (M6a 104–135, B/G/R: listed by the Taiwanese official search or TCGdex only).
const hasListing=(card,value)=>card?.metadata?.officialListing===value||(card?.printings||[]).some(p=>p.metadata?.officialListing===value);
const notOfficiallyListed=card=>hasListing(card,'jp-not-listed');
const officialPageConfirmed=card=>hasListing(card,'jp-search-omitted');
const searchOmittedTitle=t('日本官方商品頁證實這張卡存在，但官方卡片搜尋沒有收錄');
// 台灣官方卡片搜尋沒列、依非官方卡表補的台版卡（ADR 0078）。
const twNumberUnconfirmed=card=>hasListing(card,'tw-not-listed');
// 沒看過中文卡面、照日版推定的（ADR 0078）。確認後只改資料就會拿掉標示。
const twJpInferred=card=>hasListing(card,'tw-jp-inferred');
function listingState(card){
  if(notOfficiallyListed(card))return{text:t('待日本官方確認'),title:t('日本官方卡片搜尋目前沒有列出這張卡；資料來自 TCGdex 或台灣官方')};
  if(twJpInferred(card))return{text:t('依日版推定'),title:t('卡號、稀有度與卡圖依日版推定，還沒對過中文版實卡')};
  if(twNumberUnconfirmed(card))return{text:t('非官方卡號，待確認'),title:t('台灣官方卡片搜尋沒有列出這張卡；卡號還沒用台版實卡確認')};
  return officialPageConfirmed(card)?{text:t('官方商品頁已證實'),title:searchOmittedTitle,confirmed:true}:null;
}
function listingBadge(card){const s=listingState(card);return s?`<span class="badge listing-badge${s.confirmed?' listing-badge-confirmed':''}" title="${e(s.title)}">${s.text}</span>`:''}
function listingNote(card){const s=listingState(card);return s?` <small class="meta listing-note${s.confirmed?' listing-note-confirmed':''}" title="${e(s.title)}">${s.text}</small>`:''}
// Search merges a canonical group into one row whose id is the canonical card while its label follows referencePrintingId; open the labelled version.
const cardOpenId=card=>{const ref=card?.referencePrintingId!=null&&(card.printings||[]).find(p=>String(p.id??p.cardId)===String(card.referencePrintingId));return ref?.cardId||card?.id};
// Same region and number: list 版本 1, 2, 3… in order (an original card can be 版本 2 when its TCGdex image is that version, ADR 0043).
const versionNumber=p=>Number(String(p?.metadata?.variantName||'').match(/\d+/)?.[0]||0);
function versionOrder(ps){const first=new Map();ps.forEach((p,i)=>{const key=`${p.region}|${p.localSetCode}|${p.localCardNumber}`;if(!first.has(key))first.set(key,i)});return ps.map((p,i)=>({p,i,g:first.get(`${p.region}|${p.localSetCode}|${p.localCardNumber}`)})).sort((a,b)=>a.g-b.g||versionNumber(a.p)-versionNumber(b.p)||a.i-b.i).map(x=>x.p)}
// 卡格的系列名與版本晶片（同名同號的卡靠這兩樣分辨）：系列名取自目錄，查不到時退回印刷版本的系列代碼；系列頁本身已是單一系列，不重複顯示。
let seriesIndex=null,seriesIndexSource=null;
const CARD_REGION_ORDER=['JP','TW','US','KR','CN','ASIA'];
function cardSeriesLabel(card){
  if(seriesIndexSource!==C.series){seriesIndexSource=C.series;seriesIndex=new Map((C.series||[]).map(row=>[row.id,row]))}
  if(browse?.seriesId&&!activeSearch&&!inCollectionView())return '';
  const id=card.seriesId||card.printings?.find(p=>p.seriesId)?.seriesId,row=seriesIndex.get(id),label=String((typeof localName==='function'&&localName(row))||row?.nameZh||row?.nameJa||row?.nameEn||row?.officialCode||setCodeText(card.printings?.[0]?.localSetCode)||'').replace(/^.*?系列｜/,'');
  return label?`<div class="card-series" title="${e([row?.officialCode,label].filter(Boolean).join('・'))}">${e(label)}</div>`:'';
}
// 有多個版本時並列「日 台」小晶片（整組用 aria-label 讀出完整版本名）；只有一個版本維持原本的「日版」標籤。
const cardRegions=card=>[...new Set([card.region,...(card.printings||[]).map(p=>p.region)].filter(Boolean))].sort((a,b)=>CARD_REGION_ORDER.indexOf(a)-CARD_REGION_ORDER.indexOf(b));
function cardVersionBadges(card){
  const regions=cardRegions(card);
  if(regions.length<2)return `<span class="badge">${e(rn(card.region||card.printings?.[0]?.region,card.game))}</span>`;
  return `<span class="card-versions" role="group" aria-label="${e(t('收錄版本：{versions}',{versions:regions.map(r=>rn(r,card.game)).join('、')}))}">${regions.map(r=>`<span class="badge region-chip" aria-hidden="true">${e(rn(r,card.game).replace(/版$/,''))}</span>`).join('')}</span>`;
}
// 混合牆（收藏、搜尋）的遊戲與版本依卡格寬度換行，沒有系列時也保留系列空行。
function cardGameLine(card,gameLabel,versionMarkup){
  const regions=cardRegions(card),text=[gameLabel,(regions.length?regions:[card.region||card.printings?.[0]?.region]).map(r=>rn(r,card.game)).join('、')].join('・');
  return `<div class="card-game" title="${e(text)}"><span class="badge ip-badge">${e(gameLabel)}</span><span class="card-dot" aria-hidden="true"> · </span>${versionMarkup}</div>`;
}
function cardParallelLabel(card){
  const gid=cardGameId(card),openId=String(cardOpenId(card)||card?.id||'');
  const printing=(card?.printings||[]).find(p=>String(p?.cardId||'')===openId)||card?.printings?.[0]||null;
  const label=(printing&&parallelLabel(printing,gid))||parallelLabel({cardId:openId,imageUrl:card?.imageUrl||image(card)},gid)||(/-([pr])(\d+)$/i.test(openId)?t('異圖 {n}',{n:Number(openId.match(/-([pr])(\d+)$/i)[2])}):'');
  return label;
}
function cardParallelBadge(card){
  const label=cardParallelLabel(card);
  return label?`<span class="badge card-alt-badge">${e(label)}</span>`:'';
}
function collectionVersionPromptMarkup(card){
  if(!card?.__collection)return'';
  const key=entryKey(card),meta=watchlistMeta[key];if(!meta?.versionUnconfirmed)return'';
  const regions=[...new Set((Array.isArray(meta.versionChoices)?meta.versionChoices:[]).map(value=>String(value||'').toUpperCase()).filter(Boolean))];
  if(!TW_IS_JP_CARD.has(cardGameId(card)||meta.game)||(typeof shopMain!=='undefined'&&shopMain&&!shopEst(key)&&!shopBlocked(key))||regions.length<2)return'';
  const shortLabel=region=>({TW:t('日文'),US:t('美版'),ASIA:t('亞洲英文')}[region]||rn(region,card.game));
  return`<div class="coll-region-prompt" role="group" aria-label="${e(t('選擇你持有的版本'))}"><span>${t('選版本')}</span>${regions.map(region=>{const full=rn(region,card.game);return`<button type="button" data-coll-region="${e(key)}" data-region="${e(region)}" aria-label="${e(t('選擇你持有的版本'))}：${e(full)}" title="${e(full)}">${e(shortLabel(region))}</button>`}).join('')}</div>`;
}
// 遊戲王美版印刷沒有中文名：顯示印在卡上的英文名，不用日文名。
const printedEnglish=card=>wallPrinting(card)?.region==='US'&&!zhParts(card.nameZh).name&&!(typeof localName==='function'&&localName(card))&&card.nameEn||'';
function wallName(card){return printedEnglish(card)||name(card)}
// 遊戲王一個卡片 ID 有多個地區、多個印刷：點開時帶著卡牆顯示的那一個。其他遊戲只有搜尋結果、且同一張卡有多個印刷時才帶；其餘回傳 null，照原本的地區開。
const searchPrinting=card=>{if(typeof activeSearch==='undefined'||!activeSearch||card?.referencePrintingId==null)return null;const ps=card.printings||[],p=ps.find(p=>String(p.id)===String(card.referencePrintingId));return p&&ps.some(other=>other!==p&&other.cardId===p.cardId)?p:null};
function wallOpen(card){const p=wallPrinting(card)||searchPrinting(card);return p?{region:p.region||'',printingId:p.id==null?'':String(p.id),seriesId:p.seriesId||'',rarity:p.rarity||''}:null}
// 遊戲王美版沒有自己的圖、借到日版圖時要標明是其他版本。
function ygoBorrowsJpArt(card,src){const p=wallPrinting(card);return Boolean(p&&src)&&p.region!=='JP'&&(card.printings||[]).some(item=>ygoJpArt(item)&&displayImageUrl(item.imageUrl)===src)}
function cardMarkup(card){
  const release=wallPrinting(card)?.metadata?.release,title=wallName(card),art=image(card),source=ygoBorrowsJpArt(card,art)?'':art,price=priceFor(card),number=cardNumberLabel(card),rarity=cardRarityLabel(card),rarityHtml=cardRarityMarkup(card),mixed=wallMixed,versionMarkup=mixed?cardVersionBadges(card):'',seriesMarkup=mixed?cardSeriesLabel(card)||'<div class="card-series" aria-hidden="true"></div>':'',gameLabel=cardGameLabel(card),printing=wallPrinting(card),ownRegion=String(printing?.region||card.region||card.printings?.[0]?.region||'').trim().toUpperCase(),imageOptions={...cardWatermarkOptions(card,art),rgb:cardRgbLetter(card),region:ownRegion,game:cardGameId(card)||'',fallbacks:cardFallbackItems(card,printing,[...cardImageSourceCandidates(card,printing),...(card.fallbackImageUrls||[])])},picture=resilientImage(source,title,t('這張卡尚未收錄可公開顯示的圖片'),imageOptions),altBadge=cardParallelBadge(card),id=e(cardOpenId(card)),priceMarkup=cardPriceLabel(price),referenceMarkup=cardReferenceMarkup(card,cardOpenId(card));
  const variant=card.metadata?.variantName||card.printings?.find(p=>p.metadata?.variantName)?.metadata?.variantName,unknownVersion=card.__printingUnconfirmed?t('版本未確認'):card.__regionAmbiguous?t('版本不明'):card.__ambiguous?t('版本待確認'):'',flags=`${altBadge}${variant?`<span class="badge variant-badge">${e(variant)}</span>`:''}${unknownVersion?`<span class="badge">${unknownVersion}</span>`:''}${listingBadge(card)}${cardImageNote(source,imageOptions)}`,owned=watchQuantity(entryKey(card))>0?' is-owned':'',regionPrompt=collectionVersionPromptMarkup(card);
  const releaseEn=release&&card.nameEn&&card.nameEn!==title?`<div class="meta card-name-en" lang="en">${e(card.nameEn)}</div>`:'',releaseBadges=(release?.version?`<span class="badge">${e(release.version)}</span>`:'')+(card.releaseCount>1?`<span class="badge" title="${e(t('這張卡在這個系列有 {n} 次收錄（卡號、卡圖、稀有度或特別版不同），點開可以看全部',{n:card.releaseCount}))}">${t('共 {n} 種',{n:card.releaseCount})}</span>`:'');
  const openLabel=t('開啟{name}的卡片詳細資料',{name:title}),open=wallOpen(card);
  const openControl=`<a class="card-open-hit" href="${e(window.cardHref?.(cardGameId(card),cardOpenId(card),open?.printingId))}" data-card-open="${id}" data-card-region="${e(open?open.region:card.region||'')}"${open?` data-card-print="${e(JSON.stringify(open))}"`:''} aria-label="${e(openLabel)}"><span class="sr-only">${e([title,number].filter(Boolean).join(' '))}</span></a>`; // 錨點文字給搜尋引擎；畫面上卡名已在 h3
  const collTags=card.__collection?(()=>{const key=entryKey(card),qty=watchQuantity(key),tr=tradeQuantity(key),list=[];if(isWish(key)&&qty===0)list.push(`<span class="coll-wish-tag">${t('徵')}</span>`);if(tr>0)list.push(`<span class="coll-trade-tag">${t('可換 ×{n}',{n:tr})}</span>`);return list.length?`<div class="coll-card-tags">${list.join('')}</div>`:''})():'';
  if(cardViewMode==='list')return `<article class="card card-list${owned}">${openControl}<div class="art">${picture}</div><div class="card-list-main">${mixed?`<span class="badge ip-badge">${e(gameLabel)}</span>`:''}<h3>${e(title)}</h3>${collTags}${seriesMarkup}${original(card)?(original(card)!==title?`<div class="meta">${e(original(card))}</div>`:releaseEn):`<div class="meta">${t('原名待補')}</div>`}</div><div class="card-list-facts">${number?`<b>${e(number)}</b>`:''}<span>${rarityHtml}</span>${versionMarkup}${flags}${releaseBadges}${priceMarkup?`<strong>${priceMarkup}</strong>`:''}${referenceMarkup||(priceMarkup?'':`<span class="meta">${t('參考價待補')}</span>`)}</div>${regionPrompt}${cardActionsMarkup(card)}</article>`;
  // 卡片三行：卡名（旁邊是收藏）、卡號＋稀有度、價格（有才顯示）。遊戲、系列、版本只在混合牆出現。
  const pricing=priceMarkup||referenceMarkup||releaseEn?`<div class="card-pricing">${releaseEn}${priceMarkup?`<div class="card-price">${priceMarkup}</div>`:''}${referenceMarkup}</div>`:'';
  const numberMeta=number?`<span class="card-no">${e(number)}</span><span class="card-sep"> · </span>`:'';
  return `<article class="card${mixed?' card-mixed':''}${owned}">${openControl}<div class="art">${picture}${collTags}</div>${mixed?`<div class="card-ctx">${cardGameLine(card,gameLabel,versionMarkup)}${seriesMarkup}</div>`:''}<h3>${e(title)}</h3><div class="meta">${numberMeta}<span class="card-rarity" data-tier="${rarityTier(rarity,card.game)}"${rarityHtml===RARITY_PENDING?` title="${e(RARITY_PENDING)}"`:''}>${rarityHtml===RARITY_PENDING?t('待補'):rarityHtml}</span></div>${pricing}${regionPrompt}${flags||releaseBadges?`<div class="card-flags">${flags}${releaseBadges}</div>`:''}${cardActionsMarkup(card)}</article>`;
}

function activeLocalFilterLabels(){
  const labels=[];
  if(favoritesOnly)labels.push(t('只看已收藏'));
  if(missingOnlyActive())labels.push(t('只看還缺'));
  if(typeof cardFilters!=='undefined'&&cardFilters.rarity&&cardFilters.rarity!=='all')labels.push(t('稀有度：{rarity}',{rarity:cardFilters.rarity}));
  if(typeof cardFilters!=='undefined'&&cardFilters.price&&cardFilters.price!=='all')labels.push(cardFilters.price==='priced'?t('只看有參考價'):t('還沒有參考價'));
  return labels;
}
function clearLocalFilters(){
  const hadRarity=typeof cardFilters!=='undefined'&&Boolean(cardFilters.rarity)&&cardFilters.rarity!=='all';
  favoritesOnly=false;missingOnly=false;
  uiLocal.set('cardscope-favorites-only','0');
  if(typeof cardFilters!=='undefined'){cardFilters.rarity='all';cardFilters.price='all'}
  const rf=$('rarityFilter');if(rf)rf.value='all';
  const pf=$('priceFilter');if(pf)pf.value='all';
  const inSearch=typeof activeSearch!=='undefined'&&Boolean(activeSearch)&&typeof browse!=='undefined'&&activeSearch.state===browse&&activeSearch.game===game;
  if(hadRarity&&typeof loadCardsPage==='function'&&(typeof game==='undefined'||game!=='all')&&!inSearch)loadCardsPage(true);else cards(currentCardRows,true);
  $('cardsTitle')?.focus?.({preventScroll:true});
}
// 遊戲王：詳細頁切過版本後，卡牆的寶箱與懸停仍用卡牆那一個印刷，詳細頁的收藏用詳細頁那一個
let detailCard=null;
function pinCard(key,card){if(card&&cardGameId(card)==='yugioh')renderedCards.set(String(key),card)}
function pinWallCard(key){pinCard(key,(currentCardRows||[]).find(card=>entryKey(card)===String(key)))}
function activateCardActions(root=$('cards')){
  if(!root)return;
  if(typeof syncLoadedCardImages==='function')syncLoadedCardImages(root);
  root.querySelectorAll('[data-card-open]').forEach(card=>{const region=()=>card.dataset.cardRegion||(inCollectionView()||inSharedListView()?'':$('browseRegion')?.value),options=()=>{const print=(card.closest?.('.card')?.querySelector?.('[data-card-print]')||card).dataset.cardPrint;return print?JSON.parse(print):{region:region()}};card.onclick=event=>{if(event.target.closest('[data-action]'))return;if(card.tagName==='A'){if(!window.plainClick(event))return;event.preventDefault()}openCard(card.dataset.cardOpen,options())};card.onkeydown=event=>{if(event.target.closest('[data-action]')||card.tagName==='A')return;if(event.key==='Enter'||event.key===' '){event.preventDefault();openCard(card.dataset.cardOpen,options())}}});
  root.querySelectorAll('[data-favorite-id]').forEach(button=>{button.onclick=event=>{event.stopPropagation();pinWallCard(button.dataset.favoriteId);toggleFavorite(button.dataset.favoriteId)}});
  root.querySelectorAll('[data-clear-filters]').forEach(button=>{button.onclick=()=>clearLocalFilters()});
}

function renderCardEmpty(){return `<div class="cards-empty mascot-empty" role="status"><img src="/assets/brand/web/rabbit-offline.webp" alt="${e(t('奔跑中的 CardSeek 兔子'))}" loading="lazy"><div><b>${t('兔子還在尋找卡片')}</b><p>${t('若是尚未發售商品，代表官方尚未公開卡表；圖片待補時也會保留卡片資料。')}</p></div></div>`}
function renderFilteredEmpty(){
  const labels=activeLocalFilterLabels();
  return `<div class="cards-empty cards-filtered-empty" role="status"><div><b>${t('目前篩選沒有符合的卡')}</b><p>${labels.length?e(t('已套用條件：{labels}。',{labels:labels.join('、')})):t('請調整或清除篩選條件後再試。')}</p><button type="button" class="notice-retry" data-clear-filters>${t('清除篩選')}</button></div></div>`;
}

function renderCardRows(rows,filteredEmpty=false){
  if(!rows.length)return filteredEmpty?renderFilteredEmpty():renderCardEmpty();
  if(cardGroupMode!=='rarity')return rows.map(cardMarkup).join('');
  const groups=new Map();rows.forEach(card=>{const rarity=cardRarityLabel(card),gameLabel=cardGameLabel(card),key=`${card.game||'unknown'}\u0000${rarity}`;if(!groups.has(key))groups.set(key,{gameId:cardGameId(card)||'unknown',gameLabel,rarity,cards:[]});groups.get(key).cards.push(card)});
  const direction=cardFilters.sort==='rarity-asc'?'asc':'desc',gameOrder=new Map((window.CARD_GAMES||[]).map((item,index)=>[item.id,index])),ordered=[...groups.values()].sort((a,b)=>(gameOrder.get(a.gameId)??999)-(gameOrder.get(b.gameId)??999)||compareRarityLabels(a.gameId,a.rarity,b.rarity,direction));
  return ordered.map(({gameId,gameLabel,rarity,cards:cardsForRarity},groupIndex)=>`<section class="rarity-group" aria-labelledby="rarity-${groupIndex}"><header><h2 id="rarity-${groupIndex}"><span>${e(gameLabel)}</span>｜<span>${rarityMarkup(rarity,gameId)||e(rarity)}</span></h2><span>${t('{n} 張',{n:cardsForRarity.length.toLocaleString()})}</span></header><div class="cards rarity-group-cards${cardViewMode==='list'?' list-view':''}">${cardsForRarity.map(cardMarkup).join('')}</div></section>`).join('');
}

// ── 分頁標題 ──
// 文案與 providers/seo.mjs 的伺服器端標題一致；畫面內容變動時由 syncPageTitle 依目前狀態重算，所以關掉詳細頁自然回到底下頁面的標題。
const TITLE_SITE=t('好卡在 CardSeek'),TITLE_REGIONS={JP:t('日版'),TW:t('台版'),US:t('美版'),CN:t('陸版'),KR:t('韓版'),ASIA:t('亞洲版')};
let detailTitleInfo=null;
function pageTitleFor(view){
  const v=view||{},text=value=>String(value??'').trim(),gameTitle=t('{game}卡牌圖鑑｜{site}',{game:text(v.game),site:TITLE_SITE});
  if(v.kind==='collection')return `${t('我的收藏')}｜${TITLE_SITE}`;
  if(v.kind==='list')return `${text(v.label)||t('分享清單')}｜${TITLE_SITE}`;
  if(v.kind==='market')return `${t('卡牌參考價漲跌與時事')}｜${TITLE_SITE}`;
  if(v.kind==='about')return `${t('資料收錄狀態')}｜${TITLE_SITE}`;
  if(v.kind==='privacy')return `${t('隱私說明')}｜${TITLE_SITE}`;
  if(v.kind==='illustrator'&&text(v.illustrator))return t('繪師「{name}」的卡片｜{site}',{name:text(v.illustrator),site:TITLE_SITE});
  if(v.kind==='search'&&text(v.query))return t('「{query}」搜尋結果｜{site}',{query:text(v.query),site:TITLE_SITE});
  if(v.kind==='card'&&text(v.name)){const head=text(v.name)+(text(v.original)?`（${text(v.original)}）`:''),tail=[text(v.number),text(v.rarity)].filter(Boolean).join(' '),first=[head,tail].filter(Boolean).join(' ');/* 與 providers/seo.mjs 的 cardSeo 相同：名稱段與卡號稀有度之間一個空格 */return [first,text(v.series),TITLE_SITE].filter(Boolean).join('｜')}
  if(v.kind==='series'&&text(v.name)){const count=Number(v.count),place=text(v.region)&&text(v.game)?t('{region}{game}',{region:text(v.region),game:text(v.game)}):`${text(v.region)}${text(v.game)}`,countPart=Number.isFinite(count)&&count>0?t('・共 {count} 張',{count}):'';return t('{name} 卡表｜{place}{count}｜{site}',{name:text(v.name),place,count:countPart,site:TITLE_SITE})}
  if((v.kind==='game'||v.kind==='series')&&text(v.game))return gameTitle;
  return `${TITLE_SITE}｜${t('TCG 卡牌圖鑑')}`;
}
function cardTitleParts(c,selected){
  const primary=(typeof localName==='function'&&localName(c))||zhParts(c.nameZh).name||printedEnglish(c)||original(c),series=printingSeries(c,selected),rarity=rarityInfo(selected?.rarity||cardRarityRaw(c),cardGameId(c)).code;
  return{name:primary,original:[c.nameJa,c.nameEn,c.nameKo].map(value=>String(value||'').trim()).find(value=>value&&value!==primary)||'',number:selected?.localCardNumber||(selected?.metadata?.release?'':c.officialCardNumber)||'',rarity:rarity==='NONE'?'':rarity,series:series&&(series.nameZh||series.nameJa||series.nameEn||series.nameKo||series.officialCode)||''};
}
function currentTitleView(){
  const label=id=>t(G(id).nameZh||(window.CARD_GAMES||[]).find(item=>item.id===id)?.name||id);
  if(detailTitleInfo&&$('modal')?.classList.contains('open'))return{kind:'card',...detailTitleInfo};
  if(inCollectionView())return{kind:'collection'};
  if(document.body?.dataset?.view==='list')return{kind:'list',label:$('cardsTitle')?.textContent||t('分享清單')};
  if(document.body?.dataset?.view==='market')return{kind:'market'};
  if(typeof activeSearch!=='undefined'&&activeSearch?.illustrator)return{kind:'illustrator',illustrator:activeSearch.illustrator};
  if(typeof activeSearch!=='undefined'&&activeSearch?.q)return{kind:'search',query:activeSearch.q};
  if(document.body?.dataset?.view==='about')return{kind:'about'};
  if(document.body?.dataset?.view==='privacy')return{kind:'privacy'};
  if(game==='all')return{kind:'home'};
  const row=browse.seriesId&&(C.series||[]).find(item=>item.id===browse.seriesId);
  if(!row)return{kind:'game',game:label(game)};
  const count=seriesTotals.get(row.id)||(cardFilters.rarity==='all'&&browse.total>0?browse.total:null);
  return{kind:'series',name:(typeof localName==='function'&&localName(row))||row.nameZh||row.nameJa||row.nameEn||row.nameKo||row.officialCode,region:(row.region==='TW'&&game==='onepiece'?t('亞洲日文版'):TITLE_REGIONS[row.region])||'',game:label(game),count};
}
function syncHeadingHierarchy(){
  if(typeof document==='undefined')return;
  const view=document.body?.dataset?.view||'landing';
  const picked=$('selectedProduct'),pickedOpen=Boolean(picked?.classList?.contains?.('open')),pickedH2=picked?.querySelector?.('h2');
  const cardsTitle=$('cardsTitle');
  if(pickedH2){
    if(pickedOpen){pickedH2.setAttribute?.('role','heading');pickedH2.setAttribute?.('aria-level','1')}
    else{pickedH2.removeAttribute?.('role');pickedH2.removeAttribute?.('aria-level')}
  }
  if(cardsTitle){
    const cardsIsH1=(view==='game'&&!pickedOpen)||view==='collection'||view==='list';
    if(cardsIsH1){cardsTitle.setAttribute?.('role','heading');cardsTitle.setAttribute?.('aria-level','1')}
    else{cardsTitle.removeAttribute?.('role');cardsTitle.removeAttribute?.('aria-level')}
  }
  document.querySelectorAll?.('#privacy > h3')?.forEach?.(h=>{if(!h.getAttribute?.('aria-level')){h.setAttribute?.('role','heading');h.setAttribute?.('aria-level','2')}});
}
function syncPageTitle(){
  try{const title=pageTitleFor(currentTitleView());if(document.title!==title)document.title=title}catch{/* 標題只是輔助：算不出來就保留原標題 */}
  try{syncSeriesCrumbs()}catch{/* 麵包屑也是輔助 */}
  try{syncHeadingHierarchy()}catch{}
  // 搜尋與切頁時同步側欄與手機頂欄版本選單的顯示狀態。
  try{window.syncMobileHeaderScope?.();window.cardscopeSideNav?.sync?.()}catch{}
}
window.syncPageTitle=syncPageTitle;
// 麵包屑：系列頁卡牆上方「遊戲（版本）› 系列」，詳細頁頂端再加卡名。前面幾格是站內連結（data-spa，由 navigation-state.js 以 pushState 導覽；詳細頁開著時先關掉）；最後一格是目前頁（aria-current，不是連結）。
function crumbTrail(gid,region,series,gameRow=null){
  // 遊戲和版本合成一格「寶可夢（台版）」並帶著版本：只連 ?game= 會落回預設的日版，台版、美版的人點了會被換版本
  const gName=G(gid).nameZh||gameRow?.nameZh,to=params=>'/?'+new URLSearchParams(params),label=gName?t(gName):gid;
  // 網站沒有「遊戲版本總覽」頁，點這格打開該版本的系列目錄（navigation-state.js 依 data-crumb-directory 攔截；href 留給新分頁）
  const cjkLang=typeof I18N==='undefined'||!I18N.lang||['zh-TW','zh-CN','ja'].includes(I18N.lang);
  const firstLabel=region?(cjkLang?`${label}（${rn(region,gid)}）`:`${label} (${rn(region,gid)})`):label;
  const trail=[{label:firstLabel,href:region?to({game:gid,region}):to({game:gid}),directory:true,title:t('打開{version}的系列目錄',{version:firstLabel})}];
  if(series?.id)trail.push({label:titleName(series),href:to({game:gid,series:series.id})});
  return trail;
}
function crumbsMarkup(trail){
  const last=trail.length-1;
  return `<nav class="crumbs" aria-label="${e(t('麵包屑'))}"><ol>${trail.map((item,i)=>i===last?`<li><span aria-current="page">${e(item.label)}</span></li>`:`<li><a href="${e(item.href)}" data-spa${item.directory?' data-crumb-directory':''}${item.title?` title="${e(item.title)}"`:''}>${e(item.label)}</a></li>`).join('')}</ol></nav>`;
}
function syncSeriesCrumbs(){
  const section=$('cardsSection');if(!section)return;
  const row=document.body?.dataset?.view==='game'&&game!=='all'&&!(typeof activeSearch!=='undefined'&&activeSearch)&&!browse.all&&browse.seriesId&&(C.series||[]).find(item=>item.id===browse.seriesId),host=$('seriesCrumbs');
  if(!row){host?.remove();return}
  const html=crumbsMarkup(crumbTrail(game,row.region,row));
  if(host?.innerHTML===html)return;
  const box=host||Object.assign(document.createElement('div'),{id:'seriesCrumbs'});box.innerHTML=html;if(!host)section.prepend(box);
}
// ── 分頁標題 end ──

// 鞋店估值比卡牆晚讀到時，只換價格那一塊，不重畫整面牆
function paintShopPrices(host){
  for(const row of currentCardRows){
    const id=String(cardOpenId(row));
    if(!shopEst(id)&&!shopBlocked(id))continue;
    const tile=host.querySelector(`.card-open-hit[data-card-open="${CSS.escape(id)}"]`)?.closest('.card');if(!tile)continue;
    const markup=cardReferenceMarkup(row,id),old=tile.querySelector('.card-reference');
    if(!markup){if(old)old.remove();continue}
    if(old)old.outerHTML=markup;
    else if(tile.classList.contains('card-list'))tile.querySelector('.card-list-facts')?.insertAdjacentHTML('beforeend',markup);
    else tile.querySelector(':scope>.meta')?.insertAdjacentHTML('afterend',`<div class="card-pricing">${markup}</div>`);
  }
}
let lastWallShownCount=-1;
cards=function(rows,keepSource=false){
  // 請求還在跑（骨架畫面）時空列表只是「還沒有資料」，載入失敗的說明也不能被重繪（換價格、切換顯示方式）蓋掉，都不能變成「沒有卡」的空白狀態；回應到了由呼叫端先設成 ready，0 張才顯示。
  const waiting=cardDisplayState==='loading'||keepSource&&cardDisplayState==='error',prevCount=Array.isArray(currentCardRows)?currentCardRows.length:0;
  if(!keepSource){currentCardRows=rows;refreshRarityOptions(rows)}
  const shown=filteredCards(currentCardRows),host=$('cards');
  if(waiting&&!shown.length)return;
  const filteredEmpty=currentCardRows.length>0&&!shown.length;
  cardDisplayState='ready';wallMixed=wallIsMixed(currentCardRows);host.classList.toggle('list-view',cardViewMode==='list');host.classList.toggle('rarity-view',cardGroupMode==='rarity');drawViewButtons();
  const filtered=favoritesOnly||missingOnlyActive()||shown.length!==currentCardRows.length;
  $('filterSummary').dataset.filtered=filtered?'1':'';
  setFilterSummary(t('目前載入 {loaded} 張，篩選後 {shown} 張',{loaded:currentCardRows.length.toLocaleString(),shown:shown.length.toLocaleString()})+(favoritesOnly?t('；目前只看我的收藏'):'')+(missingOnlyActive()?t('；目前只看缺的卡'):''),!filtered);
  host.innerHTML=renderCardRows(shown,filteredEmpty);
  if(typeof primeCardImages==='function')primeCardImages(host.dataset.cardscopeGame||game,browse);
  if(shown.length&&!shopMain)loadShopMain().then(()=>shopMain&&paintShopPrices(host));
  activateCardActions(host);renderFavoritesControl();renderWatchlistSummary();renderSeriesProgress();syncPageTitle();
  const loadedMore=!keepSource&&prevCount>0&&currentCardRows.length>prevCount;
  if(loadedMore)announceLive(t('已載入更多，目前顯示 {n} 張卡片',{n:shown.length.toLocaleString()}));
  else if(keepSource&&shown.length!==lastWallShownCount&&(document.body?.dataset?.view!=='landing'||(typeof activeSearch!=='undefined'&&activeSearch)||shown.length>0))announceLive(shown.length?t('篩選已更新，目前顯示 {n} 張卡片',{n:shown.length.toLocaleString()}):t('目前篩選沒有符合的卡'));
  lastWallShownCount=shown.length;
};

function renderFavoritesControl(){
  const current=missingOnlyActive()?'missing':favoritesOnly?'owned':'all';
  document.querySelectorAll('#collectionState [data-coll-state]').forEach(button=>{const on=button.dataset.collState===current;button.classList.toggle('on',on);button.setAttribute('aria-pressed',String(on))});
}
// 收藏狀態一組三選一（全部／已收藏／還缺）。「已收藏」沿用既有的 cardscope-favorites-only；「還缺」只在系列頁、不記住（換系列就回到全部）。
function setCollectionState(state){
  favoritesOnly=state==='owned';missingOnly=state==='missing';if(missingOnly)missingOnlySeries=browse.seriesId;
  uiLocal.set('cardscope-favorites-only',favoritesOnly?'1':'0');cards(currentCardRows,true);
}

// ☆ 與詳細頁的按鈕共用：未收藏 → 收藏；已收藏 → 直接取消。只有填過品況、版本或備註時先問，因為取消會一併刪掉（避免資料遺失）。回傳是否有變動。
const hasCollectionNotes=key=>{const meta=watchlistMeta[String(key)];return Boolean(meta&&(meta.condition||meta.finish||meta.note||meta.cost>0||meta.refJpy>0))};
function toggleFavorite(id){
  const key=String(id),quantity=watchQuantity(key),held=typeof heldOtherRelease==='function'&&heldOtherRelease(key,renderedCards.get(key));
  if(held){const text=t('你存的是別的版本（{version}），要移除請到「我的收藏」。',{version:heldReleaseLabel(held)});announceLive(text);window.cardseekToast?.(text);return false}
  if(!quantity){setWatchQuantity(key,1);return true}
  if(hasCollectionNotes(key)){
    const meta=watchlistMeta[key],title=meta?.v?name(meta):(renderedCards.get(key)?name(renderedCards.get(key)):key);
    if(!confirm(t('從「我的收藏」移除 {title}？品況、版本與備註也會一併刪除。',{title})))return false;
  }
  setWatchQuantity(key,0);return true;
}
function toggleWish(id){
  const key=String(id),was=isWish(key);
  const beforeCard=(typeof renderedCards!=='undefined'&&renderedCards.get?.(key))||(typeof cardForWatch==='function'?cardForWatch(key):null);
  if(was){
    if(watchlistMeta[key]){delete watchlistMeta[key].wish;if(!watchQuantity(key))delete watchlistMeta[key]}
  }else{
    watchlistMeta[key]={...watchlistMeta[key],id:key,wish:true};
    touchMeta(key);
  }
  persistCollection();
  if(typeof refreshGrid==='function')refreshGrid();else if(typeof renderDetailCollect==='function')renderDetailCollect();
  if(typeof announceLive==='function'){
    const label=beforeCard&&typeof name==='function'?name(beforeCard):key;
    announceLive(was?t('{label}：已移出願望單',{label}):t('{label}：已加入願望單',{label}));
  }
  return !was;
}

// 柔性登入提示：沒登入、沒開同步碼的人，第 3 次收藏成功時提醒一次「收藏只在這台裝置」。不擋操作；按任一鈕、自己收起都不再出現（localStorage，讀寫失敗就不顯示）。
// Instagram、Threads（Barcelona）、Facebook、LINE 的內建瀏覽器，以及其他 Android App 的內嵌網頁（; wv)）：Google 一律拒絕登入，收藏也和手機的 Safari／Chrome 分開存，所以第 1 次收藏就提醒。
const inAppBrowser=()=>typeof navigator!=='undefined'&&/Instagram|Barcelona|FBAN|FBAV|FB_IAB|\bLine\/|; wv\)/.test(navigator.userAgent||'');
const SYNC_HINT_ADDS='cardscope-collect-adds',SYNC_HINT_SEEN='cardscope-sync-hint-seen';
function syncHintDue(){
  if(syncState||uiLocal.get(SYNC_HINT_SEEN,''))return false;
  const count=(Number(uiLocal.get(SYNC_HINT_ADDS,'0'))||0)+1;
  return uiLocal.set(SYNC_HINT_ADDS,String(count))&&(inAppBrowser()||count===3);
}
function showSyncHint(){
  // 兩者在手機位置相同，顯示同步提示前先把還在畫面上的收藏小卡收起，避免重疊
  const toast=$('brandCollectionToast');if(toast){clearTimeout(showCollectionToast.timer);toast.classList.remove('show')}
  uiLocal.set(SYNC_HINT_SEEN,'1');
  let hint=$('syncHint');
  if(!hint){
    hint=document.createElement('div');hint.id='syncHint';hint.className='sync-hint';hint.setAttribute('role','status');hint.hidden=true;
    const inApp=inAppBrowser();
    hint.innerHTML=`<p>${inApp?t('收藏只存在這個 App 的內建瀏覽器，換用手機瀏覽器會看不到。用同步碼就能帶過去。'):t('收藏只存在這台裝置的瀏覽器。登入 Google 可以在其他裝置同步。')}</p><div><button type="button" data-sync-hint="login">${inApp?t('雲端同步'):t('登入同步')}</button><button type="button" data-sync-hint="dismiss">${t('不用了')}</button></div>`;
    hint.addEventListener('click',event=>{const act=event.target.closest?.('[data-sync-hint]')?.dataset.syncHint;if(!act)return;hint.hidden=true;if(act==='login')openSyncDialog()});
    document.body.append(hint);
  }
  hint.hidden=false;clearTimeout(showSyncHint.timer);
  showSyncHint.timer=setTimeout(()=>{if(!hint.contains(document.activeElement))hint.hidden=true},15000);
}
function showCollectionToast(){
  if(syncHintDue())return showSyncHint();
  let toast=$('brandCollectionToast');
  if(!toast){toast=document.createElement('div');toast.id='brandCollectionToast';toast.className='brand-collection-toast';toast.setAttribute('role','status');document.body.append(toast)}
  toast.innerHTML=`<img src="/assets/brand/web/rabbit-success-160.webp" alt=""><div><b>${t('已加入我的收藏')}</b><span>${t('彩虹寶箱兔幫你收好了')}</span></div>`;
  toast.classList.add('show');clearTimeout(showCollectionToast.timer);showCollectionToast.timer=setTimeout(()=>toast.classList.remove('show'),2600);
}

function setWatchQuantity(id,quantity){
  const key=String(id),previous=watchQuantity(key),next=Math.max(0,Math.min(999,Number(quantity)||0));
  const beforeCard=(typeof renderedCards!=='undefined'&&renderedCards.get?.(key))||(typeof cardForWatch==='function'?cardForWatch(key):null);
  if(next)watchlist[key]=next;else delete watchlist[key];
  touchMeta(key,previous===0&&next>0);persistCollection();repaintCollected(key,previous,next);globalThis.homeRails?.refreshCollect?.();globalThis.syncBinderBadges?.();
  if(previous!==next&&typeof announceLive==='function'){
    const label=beforeCard&&typeof wallName==='function'?wallName(beforeCard):beforeCard&&typeof name==='function'?name(beforeCard):key;
    const total=typeof collectionTotal==='function'?collectionTotal():0;
    announceLive(next>0?t('{label}：已收藏，目前共收藏 {total} 張',{label,total}):t('{label}：已取消收藏，目前共收藏 {total} 張',{label,total}));
  }
  if(previous===0&&next>0)showCollectionToast();
}
function setTrade(id,n){
  const key=String(id),qty=watchQuantity(key);
  const raw=Math.floor(Number(n)||0),next=qty>0?Math.max(0,Math.min(qty,raw)):0;
  if(next>0){watchlistMeta[key]={...watchlistMeta[key],id:key,trade:next};touchMeta(key)}
  else if(watchlistMeta[key]){delete watchlistMeta[key].trade}
  const saved=persistCollection();
  if(!saved&&typeof collectionStatus==='function')collectionStatus('無法寫入瀏覽器儲存空間，這次的變更關掉頁面後會消失；請先匯出備份。');
  if(typeof inCollectionView==='function'&&inCollectionView()){if(typeof renderCollectionPage==='function')renderCollectionPage();if(typeof renderDetailCollect==='function')renderDetailCollect()}
  else if(typeof refreshCollectionValue==='function')refreshCollectionValue();
  return next;
}

function watchlistEntries(){
  return Object.entries(watchlist).map(([id,quantity])=>({id,quantity:watchQuantity(id),card:cardForWatch(id)})).filter(entry=>entry.quantity>0);
}

function watchlistTotals(){
  const totals=new Map();watchlistEntries().forEach(({card})=>{if(!card||card.__watchlistSnapshot)return;const price=priceFor(card),amount=price&&Number(price.price),currency=price&&String(price.currency||'').trim();if(!Number.isFinite(amount)||!currency)return;totals.set(currency,(totals.get(currency)||0)+amount)});return totals;
}
// 收藏數量變動後只重畫動到的那張卡的收藏區（B7：整片重繪會讓圖片閃一下、鍵盤焦點掉光）。
// 只有開著「已收藏／還缺」篩選、而且這張卡進出了牆面時，才整片重繪。
function repaintCollected(key,previous,next){
  // 收藏頁：卡進出牆（0 ↔ 1）要重畫整面牆與側欄；其餘只重畫那一張，再更新摘要。
  if(inCollectionView()){
    if(previous===0||next===0){renderCollectionPage();renderDetailCollect();return}
    refreshCardCollect(key,next);refreshCollectionValue();renderDetailCollect();return;
  }
  if((favoritesOnly||missingOnlyActive())&&(previous===0||next===0)){cards(currentCardRows,true);renderDetailCollect();return}
  refreshCardCollect(key,next);renderFavoritesControl();renderWatchlistSummary();renderSeriesProgress();renderDetailCollect();
}
// 同一張卡在牆上可能出現不只一處（清單、分組），逐一處理；焦點在被換掉的按鈕上時，換完放回同一個位置。
function refreshCardCollect(key,next){
  const boxes=[...(document.querySelectorAll?.('#cards .card-actions')||[])].filter(box=>box.dataset.cardKey===key);
  if(!boxes.length)return;
  const card=renderedCards.get(key);if(!card){cards(currentCardRows,true);return}
  for(const box of boxes){
    const active=box.contains(document.activeElement)?document.activeElement:null;
    box.insertAdjacentHTML('afterend',cardActionsMarkup(card));const fresh=box.nextElementSibling,article=box.closest('.card');box.remove();
    article?.classList.toggle('is-owned',next>0);activateCardActions(article||fresh.parentElement);
    if(active)fresh.querySelector('[data-favorite-id]')?.focus({preventScroll:true});
  }
}
// 螢幕閱讀器統一播報區：優先使用 index.html 預置的 #a11yLive，並避免重複相同文字時不重報。
let lastA11yMessage='';
function announceLive(text){
  const msg=String(text||'').trim();if(!msg||typeof document==='undefined')return;
  let live=document.getElementById('a11yLive')||document.getElementById('collectLive');
  if(!live){live=document.createElement('div');live.id='a11yLive';live.className='sr-only';live.setAttribute('role','status');live.setAttribute('aria-live','polite');document.body?.append?.(live)}
  live.textContent=msg===lastA11yMessage?`${msg}\u200B`:msg;
  lastA11yMessage=msg;
}
window.announceLive=announceLive;
function announceCollect(text){announceLive(text)}


// 「我的收藏」= 數量 > 0 的卡；款數與總張數在網格、摘要與收藏視窗用同一組函式。
function collectionIds(){return Object.keys(watchlist).filter(id=>watchQuantity(id)>0)}
// 收藏不計張數：一張卡算一張，舊資料記了多張也一樣
function collectionTotal(){return collectionIds().length}
// 系列集卡進度（圖鑑系列頁）。已收藏 = 這台裝置收藏中屬於該系列的卡（同一張的多張複本只算一張）；共 = 伺服器回報的系列卡數（browse.total，沒有稀有度篩選時才記下）。
// 舊收藏沒存 seriesId 時改用目前卡牆上的卡 id 比對（只比得到已載入的頁），並順手補存 seriesId；開過該系列就不再有這個限制。
let missingOnly=false,missingOnlySeries='';
const seriesTotals=new Map(),seriesTotalFailed=new Set();
function seriesWall(){return typeof browse!=='undefined'&&typeof game!=='undefined'&&game!=='all'&&!!browse.seriesId&&!(typeof activeSearch!=='undefined'&&activeSearch)}
function missingOnlyActive(){return missingOnly&&seriesWall()&&browse.seriesId===missingOnlySeries}
function seriesProgressState(){
  if(!seriesWall())return null;
  const sid=browse.seriesId;
  if(cardFilters.rarity==='all'&&browse.rows.length&&browse.total>0)seriesTotals.set(sid,browse.total);
  const total=seriesTotals.get(sid);if(!total)return null;
  const keys=browse.rows.map(entryKey);let changed=false;
  // 遊戲王同一個卡片 ID 在很多系列都有，不能把正在看的系列當成使用者的版本；進度照樣用卡牆上的卡 ID 算
  if(game!=='yugioh')keys.forEach(key=>{if(watchQuantity(key)>0&&!watchlistMeta[key]?.seriesId){watchlistMeta[key]={...watchlistMeta[key],id:key,seriesId:sid};changed=true}});
  if(changed)persistCollection();
  return{hasMore:browse.hasMore,...CS.seriesProgress(CS.ownedInSeries(collectionItems(),sid,keys),total)};
}
const progressBar=(p,label)=>`<div class="series-progress-bar" role="progressbar" aria-label="${e(label)}" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.owned}"><i style="width:${p.owned>0?Math.max(2,p.percent):0}%"></i></div>`;
function renderSeriesProgress(){
  const host=$('seriesProgress'),missingButton=$('missingOnly');
  const p=host||missingButton?seriesProgressState():null;
  // 「還缺」是收藏狀態那一組的第三顆：只有系列頁（算得出進度）才出現
  if(missingButton){missingButton.hidden=!p;if(p)missingButton.textContent=t('還缺 {n}',{n:p.missing})}
  if(!host)return;
  if(!p){host.hidden=true;host.innerHTML='';return}
  host.hidden=false;
  host.innerHTML=`<div class="series-progress-row"><span class="series-progress-text">${t('已收藏 {owned}／共 {total} 張',{owned:p.owned,total:p.total})}</span>${p.missing>0?`<button type="button" id="copyMissing">${t('複製缺卡清單')}</button>`:''}</div>${progressBar(p,t('本系列集卡進度'))}${missingOnlyActive()&&p.hasMore?`<small class="meta">${t('只篩選已載入的卡；還有卡沒載入，按「載入更多卡片」才會看到其餘缺的卡。')}</small>`:''}`;
}
function renderWatchlistSummary(){
  const host=$('watchlistSummary');if(!host)return;
  const entries=watchlistEntries(),totals=watchlistTotals(),verified=[...totals].map(([currency,amount])=>`${e(currency)} ${amount.toLocaleString()}`).join(' ／ ');
  const total=verified?t('已驗證總價：{verified}',{verified}):game==='pokemon'?t('收購價總計：寶可夢沒有店家收購資料，參考價見「我的收藏」'):t('已驗證總價：目前沒有可加總的價格');
  host.innerHTML=`<span class="wl-count"><b>${t('我的收藏')}</b> ${t('共 {n} 張',{n:collectionTotal()})}</span>${tipMarkup(t('我的收藏的儲存方式與總價'),`<p>${t('僅儲存在此裝置，不會送出採購或販售。')}</p><p>${total}</p>`)}<button type="button" id="downloadWatchlist" title="${e(t('下載清單 CSV'))}"${entries.length?'':' disabled'}>${t('下載 CSV')}</button>`;
  const button=$('downloadWatchlist');if(button)button.onclick=downloadWatchlistCsv;
}

function csvCell(value){let text=String(value??'');if(/^[\s]*[=+@-]/.test(text))text="'"+text;return `"${text.replace(/"/g,'""')}"`}
function downloadWatchlistCsv(){
  const items=typeof collectionEntries==='function'?collectionEntries():collectionItems();if(!items.length)return;
  const header=[items.some(CS.isJpRelease)?'卡片 ID（含日版收錄）':'卡片 ID','名稱','原名','官方卡號','稀有度','數量','已驗證價格幣別','已驗證單價','已驗證小計','品況','版本','備註','作品層 ID','系列 ID','遊戲','地區','印刷編號','願望單','可換張數','購入成本','我的參考價（日圓）','我的參考價日期'];
  const rows=items.map(item=>{const id=item.id,quantity=item.quantity||0,card=cardForWatch(id),price=card&&!card.__watchlistSnapshot&&priceFor(card),amount=price&&Number(price.price),valid=Number.isFinite(amount)&&price.currency,known=card&&(!card.__watchlistSnapshot||card.v);return[id,known?name(card):'卡片資料待載入',known?original(card):'',known?(card.__watchlistSnapshot?card.officialCardNumber:cardNumberLabel(card)):'',known?(card.__watchlistSnapshot?card.rarity:cardRarityLabel(card)):'',quantity,valid?price.currency:'',valid?amount:'',valid?amount*quantity:'',CS.CONDITIONS.find(([key])=>key===item.condition)?.[1]||'',item.finish,item.note,item.canonicalId,item.seriesId||'',item.game||'',item.region||'',item.printingId||'',item.wish?'是':'',item.trade||'',item.cost||'',item.refJpy||'',item.refDate||''].map(csvCell).join(',')});
  downloadFile('cardscope-watchlist.csv','text/csv;charset=utf-8',`\uFEFF${[header.map(csvCell).join(','),...rows].join('\r\n')}`);
}

function installCardUtilities(){
  const tools=$('cardTools');if(!tools||$('collectionState'))return;
  const state=document.createElement('div');state.id='collectionState';state.className='view-switch collection-state';state.setAttribute('role','group');state.setAttribute('aria-label',t('收藏狀態'));
  state.innerHTML=`<button type="button" data-coll-state="all" aria-pressed="true">${t('全部')}</button><button type="button" id="favoritesOnly" data-coll-state="owned" aria-pressed="false">${t('已收藏')}</button><button type="button" id="missingOnly" data-coll-state="missing" aria-pressed="false" hidden>${t('還缺')}</button>`;
  state.onclick=event=>{const button=event.target.closest('[data-coll-state]');if(button)setCollectionState(button.dataset.collState)};
  const summary=document.createElement('div');summary.id='watchlistSummary';summary.className='watchlist-summary';const progress=document.createElement('div');progress.id='seriesProgress';progress.className='series-progress';progress.hidden=true;
  const moreBody=$('moreToolsBody');
  (moreBody||$('cardControls')||tools).append(state);(moreBody||tools).append(summary,progress);renderFavoritesControl();renderWatchlistSummary();renderSeriesProgress();
}

function officialRulesLink(card,selectedPrinting){
  const metadata=card?.metadata||{},originalText=metadata.effectText||metadata.cardText||metadata.ability||metadata.text||metadata.effect||null;
  if(originalText)return '';
  const url=selectedPrinting?.sourceUrl||card?.sourceUrl||card?.printings?.find?.(p=>/^https:\/\//.test(p?.sourceUrl||''))?.sourceUrl||'';
  return /^https:\/\//.test(url)?`<p class="card-text-official"><a class="ptl-ext-link" href="${e(url)}" target="_blank" rel="noopener noreferrer">${t('技能與規則見官方卡表')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a></p>`:'';
}
function cardTextBlock(card){
  const metadata=card?.metadata||{},originalText=metadata.effectText||metadata.cardText||metadata.ability||metadata.text||metadata.effect||null,translatedText=metadata.effectTextZh||metadata.cardTextZh||metadata.abilityZh||metadata.textZh||null;
  if(!originalText)return '';
  if(!translatedText)return `<section class="dpanel dpanel-text"><h3 class="dpanel-title">${t('卡片文字')}</h3><div class="text-switch"><button type="button" class="on" data-text-mode="original" aria-pressed="true">${t('原文')}</button><button type="button" data-text-mode="translated" aria-pressed="false">${t('中文翻譯')}</button></div><div data-text-panel="original" class="card-rules-text">${e(originalText)}</div><div data-text-panel="translated" class="card-rules-text" hidden>${t('中文翻譯尚未收錄；不以未驗證翻譯冒充官方內容。')}</div></section>`;
  return `<section class="dpanel dpanel-text"><h3 class="dpanel-title">${t('卡片文字')}</h3><div class="text-switch"><button type="button" class="on" data-text-mode="original" aria-pressed="true">${t('原文')}</button><button type="button" data-text-mode="translated" aria-pressed="false">${t('中文翻譯')}</button></div><div data-text-panel="original" class="card-rules-text">${e(originalText)}</div><div data-text-panel="translated" class="card-rules-text" hidden>${e(translatedText)}<small>${t('機器翻譯僅供參考，請以卡面原文與官方規則為準。')}</small></div></section>`;
}

function setZoomModalInert(active){
  const modal=$('modal');if(!modal)return;
  modal.inert=active;
  if(active)modal.setAttribute?.('inert','');else modal.removeAttribute?.('inert');
}

function collectImageSources(value){
  const sources=[],seen=new Set();
  const push=source=>{if(typeof source!=='string')return;const clean=source.trim();if(clean&&!seen.has(clean)){seen.add(clean);sources.push(clean)}};
  const visit=(record,depth=0)=>{
    if(record==null||depth>2)return;
    if(typeof record==='string'){push(record);return}
    if(Array.isArray(record)){record.forEach(item=>visit(item,depth+1));return}
    if(typeof record!=='object')return;
    for(const key of ['highResImageUrl','highResolutionImageUrl','highResUrl','high','imageUrlHiRes','imageLarge','image_large','imageBase','image_base','originalImageUrl','originalUrl','original','largeImageUrl','largeUrl','large','imageUrl','image_url','url','src','href'])visit(record[key],depth+1);
    for(const key of ['sources','images','image','imageData','metadata'])visit(record[key],depth+1);
  };
  visit(value);
  return sources;
}

function providerHighResolutionSource(value){
  const source=typeof value==='string'?value.trim():'';
  if(!source)return null;
  if(/^https:\/\/assets\.tcgdex\.net\//i.test(source))return /\/low\.webp(?:\?|$)/i.test(source)?source.replace(/\/low\.webp(?=\?|$)/i,'/high.webp'):/\/(?:high)\.webp(?:\?|$)/i.test(source)?source:`${source.replace(/\/$/,'')}/high.webp`;
  if(/^https:\/\/images\.pokemontcg\.io\//i.test(source)&&!/_hires\.png(?:\?|$)/i.test(source)&&/\.png(?:\?|$)/i.test(source))return source.replace(/\.png(?=\?|$)/i,'_hires.png');
  if(/^https:\/\/images\.ygoprodeck\.com\/images\/cards_small\//i.test(source))return source.replace('/images/cards_small/','/images/cards/');
  return null;
}

// 版本切換的滑動底塊：點下去就滑向新版本；內容重畫時從舊底塊當下的位置接著滑，不會跳。動態偏好由 look-v2.css 的全域規則處理。
function versionThumbState(box){const t=typeof getComputedStyle==='function'&&box.querySelector?.('.detail-ver-switch .vs-thumb');if(!t)return null;const s=getComputedStyle(t);return {transform:s.transform,width:s.width}}
function mountVersionThumb(box,from){
  const sw=box.querySelector?.('.detail-ver-switch .view-switch');if(!sw?.prepend)return;
  const thumb=document.createElement('span');thumb.className='vs-thumb';thumb.setAttribute('aria-hidden','true');sw.prepend(thumb);sw.parentElement.classList.add('has-thumb');
  const place=b=>{if(!b)return;thumb.style.setProperty('--x',b.offsetLeft+'px');thumb.style.setProperty('--y',b.offsetTop+'px');thumb.style.setProperty('--w',b.offsetWidth+'px');thumb.style.setProperty('--h',b.offsetHeight+'px')};
  thumb.style.transition='none';
  if(from){thumb.style.transform=from.transform;thumb.style.width=from.width}
  place(sw.querySelector('button.on'));void thumb.offsetWidth;
  thumb.style.transition='';thumb.style.transform='';thumb.style.width='';place(sw.querySelector('button.on'));
  sw.querySelectorAll('[data-version-card]').forEach(b=>b.addEventListener('click',()=>{sw.querySelector('button.on')?.classList.remove('on');b.classList.add('on');place(b)}));
  // 位置是像素值：轉向或視窗變寬窄時按鈕會變大小，要跟著重算，不然底塊會偏到旁邊
  if(typeof ResizeObserver==='function')new ResizeObserver(()=>place(sw.querySelector('button.on'))).observe(sw);
}
// 語言碼寫法不一（zh-TW／zh-Hant-TW）：只比語言與地區
const sameLang=(a,b)=>{const k=v=>{const x=String(v||'').split('-');return `${x[0]}-${x.at(-1)}`.toLowerCase()};return Boolean(a&&b)&&k(a)===k(b)};
// 寶可夢同一作品是同一張插圖，遊戲王有自己的規則；其他遊戲的版本可能是異圖卡，只用這個版本自己的圖
function ownArtOnly(card,selectedPrinting){const gid=cardGameId(card);return Boolean(selectedPrinting&&gid)&&gid!=='pokemon'&&gid!=='yugioh'}
function cardImageSourceCandidates(card,selectedPrinting){
  const candidates=[];
  const add=value=>collectImageSources(value).forEach(source=>{for(const candidate of [providerHighResolutionSource(source),source]){if(!candidate)continue;const displaySource=typeof displayImageUrl==='function'?displayImageUrl(candidate):candidate;if(!candidates.includes(displaySource))candidates.push(displaySource)}});
  // 遊戲王日版只用日版自己的圖：快取圖是英文卡面，官方圖載不到時寧可顯示「圖片待補」，也不換成別版的圖
  if(cardGameId(card)==='yugioh'&&(selectedPrinting?.metadata?.release||ygoJpArt(selectedPrinting))){add(selectedPrinting);candidates.own=candidates.length;return candidates}
  if(ownArtOnly(card,selectedPrinting)){add(selectedPrinting.metadata);add(selectedPrinting);candidates.own=candidates.length;return candidates}
  // 遊戲王官方印刷圖常是 Coming Soon 佔位，若有快取卡圖則優先作為主圖候選。
  const ygoCachedFirst=cardGameId(card)==='yugioh'&&Array.isArray(card?.images)&&card.images.some(item=>collectImageSources(item).length>0);
  if(ygoCachedFirst)add(card.images);
  // Keep the selected region/language first. The API may provide explicit high-resolution
  // fields on either the printing or its card_images record; use those when available.
  add(selectedPrinting?.metadata);
  add(selectedPrinting);
  if(!ygoCachedFirst&&selectedPrinting&&Array.isArray(card?.images)){
    const sameLanguage=card.images.filter(item=>!selectedPrinting.language||!item.language||item.language===selectedPrinting.language);
    add(sameLanguage);
  }
  // own：這個版本自己的圖（版本本身，或語言相同的卡圖）；0 張時下面加進來的都是別的版本的圖
  candidates.own=!selectedPrinting?candidates.length:collectImageSources(selectedPrinting.metadata).length+collectImageSources(selectedPrinting).length+(Array.isArray(card?.images)?card.images.filter(item=>!item.language||sameLang(item.language,selectedPrinting.language)).length:0);
  add(card);
  if(typeof image==='function')add(image(card));
  return candidates;
}

function cardImageRegionFromRecord(record,url=''){
  const direct=String(record?.region||'').trim().toUpperCase();
  if(/^(JP|TW|US|KR|CN|ASIA)$/.test(direct))return direct;
  const lang=String(record?.language||'').trim().toLowerCase();
  if(lang){
    if(lang.startsWith('ja'))return 'JP';
    if(lang==='zh-tw'||lang==='zh-hant'||lang.startsWith('zh-hant-tw')||lang.endsWith('-tw')||lang.endsWith('-hk'))return 'TW';
    if(lang==='zh-cn'||lang==='zh-hans'||lang.endsWith('-cn'))return 'CN';
    if(lang.startsWith('ko'))return 'KR';
    // TCGplayer 圖的語言欄不能當成美版：524 張日文卡圖曾被記成 en-US。改看它屬於哪一版的卡。與後端 imageRegion 相同。
    if(lang.startsWith('en'))return /^https:\/\/product-images\.tcgplayer\.com\//i.test(record.imageUrl||record.url||'')?'':'US';
  }
  const source=String(record?.source||'').trim().toLowerCase();
  if(source.includes('official-jp')||source.endsWith('-ja')||source.endsWith('-jp'))return 'JP';
  if(source.includes('-tw-')||source.endsWith('-tw')||source.includes('zh-tw'))return 'TW';
  if(source.includes('pokemontcg')||source.endsWith('-en')||source.endsWith('-us'))return 'US';
  if(source.endsWith('-ko')||source.endsWith('-kr'))return 'KR';
  const raw=String(url||record?.imageUrl||record?.url||'').trim();
  if(/^https:\/\/www\.pokemon-card\.com\//i.test(raw)||/^https:\/\/assets\.tcgdex\.net\/ja\//i.test(raw))return 'JP';
  if(/^https:\/\/asia\.pokemon-card\.com\/tw\//i.test(raw)||/^https:\/\/assets\.tcgdex\.net\/zh-tw\//i.test(raw))return 'TW';
  if(/^https:\/\/assets\.tcgdex\.net\/en\//i.test(raw)||/^https:\/\/images\.(?:pokemontcg\.io|scrydex\.com)\//i.test(raw))return 'US';
  if(/^https:\/\/assets\.tcgdex\.net\/ko\//i.test(raw))return 'KR';
  return '';
}

function cardFallbackItems(card,selectedPrinting,urls){
  const show=url=>typeof displayImageUrl==='function'?displayImageUrl(url):url;
  const regionByUrl=new Map();
  const mark=(value,region)=>{
    if(!region)return;
    for(const source of collectImageSources(value)){
      for(const candidate of [providerHighResolutionSource(source),source]){
        if(!candidate)continue;
        const d=show(candidate);
        if(d&&!regionByUrl.has(d))regionByUrl.set(d,region);
      }
    }
  };
  const ps=Array.isArray(card?.printings)?card.printings:[];
  const regionByCardId=new Map();
  for(const p of ps){const r=cardImageRegionFromRecord(p);if(r&&p?.cardId!=null&&!regionByCardId.has(String(p.cardId)))regionByCardId.set(String(p.cardId),r)}
  // 圖片自己標的語言先算：後端會把借來的日版圖掛在台版版本下，先看版本會把它當成台版圖
  for(const item of Array.isArray(card?.images)?card.images:[]){
    const r=cardImageRegionFromRecord(item)||(item?.cardId!=null?regionByCardId.get(String(item.cardId))||'':'');
    if(r)mark(item,r);
  }
  if(selectedPrinting){const ownR=cardImageRegionFromRecord(selectedPrinting);if(ownR){mark(selectedPrinting.metadata,ownR);mark(selectedPrinting,ownR)}}
  for(const p of ps){const r=cardImageRegionFromRecord(p);if(r){mark(p.metadata,r);mark(p,r)}}
  const fbUrls=Array.isArray(card?.fallbackImageUrls)?card.fallbackImageUrls:[],fbRegions=Array.isArray(card?.fallbackImageRegions)?card.fallbackImageRegions:[];
  fbUrls.forEach((u,index)=>{
    const r=cardImageRegionFromRecord({region:fbRegions[index]},u);
    if(r)mark(u,r);
  });
  return (urls||[]).map(raw=>{
    const u=typeof raw==='string'?raw:raw?.url||'';
    const d=show(u);
    if(!d)return null;
    const byUrl=cardImageRegionFromRecord(null,d),r=byUrl==='JP'?byUrl:(typeof raw==='object'&&raw?.region)||regionByUrl.get(d)||byUrl; // 日版官方網址比資料列的地區可靠
    return r?{url:d,region:r}:d;
  }).filter(Boolean);
}

// 詳細頁補圖候選：僅在寶可夢台版主圖載入失敗（例如官網維護 503）時，從同張卡的 card.images 挑出合規日版圖作備援；
// 維持所選印刷主圖優先，不放寬來源與版本限制，不把其他語言、其他印刷或不同卡混進候選。
const POKEMON_JP_FALLBACK_SOURCES=new Set(['pokemon-card-official-jp','tcgdex','tcgplayer']);
function detailImageFallbackCandidates(card,selectedPrinting){
  if(!card||cardGameId(card)!=='pokemon')return [];
  const ownRegion=String(selectedPrinting?.region||card.region||'').trim().toUpperCase();
  if(ownRegion!=='TW')return [];
  if(!Array.isArray(card.images)||!card.images.length)return [];
  const sameCardIds=new Set([card.id,selectedPrinting?.cardId,...(Array.isArray(card.physicalCardIds)?card.physicalCardIds:[])].filter(v=>v!=null&&v!=='').map(String));
  const canonicalId=card.canonicalId!=null&&card.canonicalId!==''?String(card.canonicalId):'';
  const selectedPrintingId=selectedPrinting?.id!=null&&selectedPrinting.id!==''?String(selectedPrinting.id):'';
  const selectedVariant=String(selectedPrinting?.metadata?.variantKey||'').trim();
  const show=url=>typeof displayImageUrl==='function'?displayImageUrl(url):url;
  const out=[],now=Date.now();
  for(const item of card.images){
    if(!item||typeof item!=='object')continue;
    if(item.imageRehostRequired===true)continue;
    const rights=String(item.imageRightsStatus||'not-provided').trim().toLowerCase();
    const licensedRights=rights==='licensed'||rights==='partner-provided'||rights==='user-provided';
    if(!licensedRights&&rights!=='not-provided')continue;
    if(item.imageLicenseExpiresAt&&!(Date.parse(String(item.imageLicenseExpiresAt))>now))continue;
    const rawUrl=typeof item.imageUrl==='string'?item.imageUrl.trim():'';
    if(!rawUrl||!/^https:\/\//i.test(rawUrl))continue;
    const source=String(item.source||item.imageSource||'').trim().toLowerCase();
    if(source==='yuyutei')continue;
    if(source){
      if(!licensedRights&&!POKEMON_JP_FALLBACK_SOURCES.has(source))continue;
    }else if(!licensedRights&&!/^https:\/\/(?:www\.pokemon-card\.com\/|assets\.tcgdex\.net\/ja\/)/i.test(rawUrl)){
      continue;
    }
    if(item.cardId!=null&&item.cardId!==''&&sameCardIds.size&&!sameCardIds.has(String(item.cardId)))continue;
    if(item.canonicalId!=null&&item.canonicalId!==''&&canonicalId&&String(item.canonicalId)!==canonicalId)continue;
    const itemPrintingId=item.printingId??item.printing_id;
    if(itemPrintingId!=null&&itemPrintingId!==''&&selectedPrintingId&&String(itemPrintingId)!==selectedPrintingId)continue;
    const itemVariant=String(item.variantKey??item.metadata?.variantKey??'').trim();
    if(itemVariant&&selectedVariant&&itemVariant!==selectedVariant)continue;
    const itemRegion=String(item.region||'').trim().toUpperCase();
    if(itemRegion&&itemRegion!=='JP')continue;
    const itemLang=String(item.language||'').trim().toLowerCase();
    if(itemLang&&!itemLang.startsWith('ja'))continue;
    if(cardImageRegionFromRecord(item,rawUrl)!=='JP')continue;
    for(const candidate of [providerHighResolutionSource(rawUrl),rawUrl]){
      if(!candidate)continue;
      const d=show(candidate);
      if(d&&!out.includes(d))out.push(d);
    }
  }
  return out;
}

function cardZoomSourcesFromElement(tilt){
  if(!tilt)return[];
  let base=[];
  if(tilt.dataset.cardZoomSources){
    try{base=collectImageSources(JSON.parse(tilt.dataset.cardZoomSources))}catch{}
  }
  if(!base.length)base=collectImageSources(tilt.dataset.cardZoomSrc);
  const img=tilt.querySelector?.('img');
  const loaded=img?.hidden?'':tilt.dataset.cardZoomLoadedSrc;
  const active=img&&!img.hidden&&img.style?.visibility!=='hidden'&&img.complete&&img.naturalWidth>0?(img.currentSrc||img.src):'';
  return collectImageSources([loaded,active,...base]);
}

// 手機手勢純判斷：換卡索引循環、拖曳軸鎖定、滑動與下拉門檻（匯出供側欄與測試共用）
function wrapCardIndex(index,step,length){
  const n=Number(length)||0;
  if(n<=0)return -1;
  return (((Number(index)||0)+(Number(step)||0))%n+n)%n;
}
function decideDragAxis(dx,dy,lockDist=8,ratio=1.4){
  if(Math.hypot(dx,dy)<lockDist)return null;
  if(Math.abs(dx)>Math.abs(dy)*ratio)return 'x';
  return dy>0?'y':'none';
}
function dragVelocity(history){
  if(!Array.isArray(history)||history.length<2)return {vx:0,vy:0};
  const h0=history[0],h1=history[history.length-1],dt=Math.max(1,h1[2]-h0[2]);
  return {vx:(h1[0]-h0[0])/dt,vy:(h1[1]-h0[1])/dt};
}
function shouldSwipeCard(dx,vx,width){
  const minDist=Math.max(52,(Number(width)||0)*0.22);
  return Math.abs(dx)>=minDist||(Math.abs(vx)>=0.45&&Math.abs(dx)>=24);
}
function shouldPullClose(dy,vy){
  return dy>=90||(vy>=0.5&&dy>=24);
}
function mobileMotionAllowed(){
  return !prefersReducedMotion()&&!document.documentElement?.hasAttribute?.('data-cs-paused');
}
function triggerLightBuzz(){
  try{if(typeof navigator?.vibrate==='function')navigator.vibrate(10)}catch{}
}
// 抽屜／底部面板下拉關閉：只從頂端區或內容已捲回最上（scrollTop<=0）才啟動，不破壞內部捲動
function attachPullDownClose({root,handle,panel,scroller,scrim,topZone=56,isOpen,onClose,onAfterReset}){
  if(!root||!panel||typeof root.addEventListener!=='function')return;
  let drag=null,swallowClick=false,swallowTimer=0,springTimer=0;
  const resetStyle=(spring=false)=>{
    clearTimeout(springTimer);
    if(spring&&mobileMotionAllowed()){
      panel.style.transition='transform .22s cubic-bezier(.22,1,.36,1), opacity .22s';
      panel.style.transform='translate3d(0,0,0)';
      panel.style.opacity='';
      if(scrim)scrim.style.opacity='';
      springTimer=setTimeout(()=>{panel.style.transition='';panel.style.transform='';onAfterReset?.()},240);
      return;
    }
    panel.style.transition='';panel.style.transform='';panel.style.opacity='';
    if(scrim)scrim.style.opacity='';
    onAfterReset?.();
  };
  const canStart=event=>{
    if(!isOpen()||event.pointerType==='mouse')return null;
    const target=event.target;
    if(target?.closest?.('input,select,textarea,[role="slider"]'))return null;
    const inHandle=Boolean(handle&&target&&handle.contains?.(target));
    if(inHandle)return {inHandle:true};
    const scrollTop=scroller?scroller.scrollTop||0:0;
    if(scrollTop>0||!panel.contains?.(target))return null;
    const rect=panel.getBoundingClientRect?.();
    if(rect&&topZone>0&&event.clientY-rect.top>topZone)return null;
    return {inHandle:false};
  };
  const onDown=event=>{
    const hit=canStart(event);
    if(!hit)return;
    const now=typeof performance!=='undefined'?performance.now():Date.now();
    drag={id:event.pointerId,x:event.clientX,y:event.clientY,inHandle:hit.inHandle,axis:null,hist:[[event.clientX,event.clientY,now]],moved:false};
  };
  const onMove=event=>{
    if(!drag||event.pointerId!==drag.id)return;
    const dx=event.clientX-drag.x,dy=event.clientY-drag.y,now=typeof performance!=='undefined'?performance.now():Date.now();
    drag.hist.push([event.clientX,event.clientY,now]);
    while(drag.hist.length>2&&now-drag.hist[0][2]>80)drag.hist.shift();
    if(!drag.axis){
      const axis=decideDragAxis(dx,dy);
      if(!axis)return;
      if(axis!=='y'||(!drag.inHandle&&scroller&&(scroller.scrollTop||0)>0)){drag=null;return}
      drag.axis='y';drag.moved=true;
      root.setPointerCapture?.(event.pointerId);
      panel.style.transition='none';
    }
    const y=Math.max(0,dy);
    if(mobileMotionAllowed()){
      panel.style.transform=`translate3d(0,${y.toFixed(1)}px,0)`;
      if(scrim)scrim.style.opacity=String(Math.max(0.25,1-y/360));
      else panel.style.opacity=String(Math.max(0.35,1-y/300));
    }
  };
  const onEnd=event=>{
    if(!drag||event.pointerId!==drag.id)return;
    const g=drag;drag=null;
    if(!g.moved)return;
    swallowClick=true;clearTimeout(swallowTimer);swallowTimer=setTimeout(()=>{swallowClick=false},350);
    const dy=event.clientY-g.y,{vy}=dragVelocity(g.hist);
    if(event.type!=='pointercancel'&&shouldPullClose(dy,vy)){resetStyle(false);onClose();return}
    resetStyle(true);
  };
  root.addEventListener('pointerdown',onDown);
  root.addEventListener('pointermove',onMove);
  root.addEventListener('pointerup',onEnd);
  root.addEventListener('pointercancel',onEnd);
  root.addEventListener('click',event=>{if(swallowClick){event.preventDefault();event.stopPropagation()}},true);
}
window.CardScopeMobileGestures={wrapCardIndex,decideDragAxis,dragVelocity,shouldSwipeCard,shouldPullClose,attachPullDownClose};

function zoomItemFromCard(card){
  if(!card||typeof card!=='object')return null;
  if(Array.isArray(card.sources)&&card.sources.length)return card;
  const isRailRow=card.cardId!=null&&card.id==null;
  const id=isRailRow?card.cardId:cardOpenId(card);
  const sources=isRailRow
    ?collectImageSources([providerHighResolutionSource(card.imageUrl),card.imageUrl].map(u=>u&&(typeof displayImageUrl==='function'?displayImageUrl(u):u)))
    :cardImageSourceCandidates(card,wallPrinting(card));
  if(!sources.length&&typeof image==='function'){const fallback=image(card);if(fallback)sources.push(fallback)}
  if(!sources.length&&!isRailRow)sources.push(...borrowedArtSources(card,wallPrinting(card)));
  const alt=(isRailRow?(typeof localName==='function'&&localName(card))||card.name||card.nameJa||card.cardNumber:name(card))||t('卡片');
  const watermark=cardWatermarkOptions(card,sources[0]||'');
  const printing=isRailRow?null:wallPrinting(card),region=printing?.region||card.region||card.printings?.[0]?.region;
  return {id,alt,sources,embeddedSample:watermark.embeddedSample,suppressOverlay:watermark.suppressOverlay,jpSources:jpArtUrls({game:cardGameId(card),region,fallbacks:cardFallbackItems(card,printing,sources)}),jpInferred:twJpInferred(card)};
}
function detailZoomList(){
  let rows=detailStepRows(),index=rows.findIndex(card=>stepCardId(card)===String(activeDetailCardId));
  if(index<0||rows.length<2){
    const railRows=window.homeRails?.listForCard?.(activeDetailCardId);
    if(Array.isArray(railRows)&&railRows.length>1){
      const railIdx=railRows.findIndex(card=>String(card.cardId)===String(activeDetailCardId));
      if(railIdx>=0){rows=railRows;index=railIdx}
    }
  }
  if(index<0||rows.length<2)return null;
  return {
    items:rows,
    index,
    onChange:(_idx,card)=>{
      const nextId=card?.cardId!=null&&card?.id==null?card.cardId:cardOpenId(card);
      if(nextId)stepToCard(nextId,card);
    }
  };
}

// 供首頁封面跨頁與大獎橫列共用放大檢視，保留高解析圖與浮水印旗標
window.openRailCardZoom=(row,list,index=0,onChange)=>{
  const item=zoomItemFromCard(row);
  if(!item?.sources?.length)return false;
  openCardZoom(item.sources,item.alt,{detailFor:row,embeddedSample:item.embeddedSample,suppressOverlay:item.suppressOverlay,jpSources:item.jpSources,jpInferred:item.jpInferred,list:Array.isArray(list)&&list.length>1?{items:list,index,onChange}:null});
  return true;
};

let cardZoomSession=0;

function closeCardZoom(){
  cardZoomSession+=1;
  const zoom=$('cardZoom');
  if(!zoom)return;
  zoom._cleanupZoom?.();
  zoom._cleanupZoom=null;
  window.CardScopeEffects?.stopZoomTilt?.();
  setZoomModalInert(false);
  zoom.classList.remove('open','is-dragging','has-list');
  zoom.style.removeProperty('--zoom-bg-alpha');
  zoom.setAttribute('aria-hidden','true');
  document.body?.classList.remove('card-zoom-open');
  zoom.syncDialogFocus?.();
}

function openCardZoom(source,alt,options={}){
  let activeSources=collectImageSources(source).concat(collectImageSources(options.sources||options.fallback)).filter((item,index,array)=>array.indexOf(item)===index);
  if(!activeSources.length)return;
  const listItems=Array.isArray(options.list?.items)&&options.list.items.length>1?options.list.items:null;
  const startIndex=listItems?Math.max(0,Math.min(listItems.length-1,Number(options.list.index)||0)):0;
  let zoom=$('cardZoom');
  if(!zoom){
    zoom=document.createElement('div');
    zoom.id='cardZoom';
    zoom.className='card-zoom';
    zoom.setAttribute('role','dialog');
    zoom.setAttribute('aria-modal','true');
    zoom.setAttribute('aria-label',t('卡片放大檢視'));
    document.body.append(zoom);
    window.installDialogFocus?.(zoom,{initialFocus:()=>zoom.querySelector('.card-zoom-close')});
  }
  zoom._cleanupZoom?.();
  zoom._cleanupZoom=null;
  const session=++cardZoomSession;
  const sampleMarkup=options.embeddedSample||options.suppressOverlay?'':`<span class="card-sample-watermark card-sample-watermark-zoom" aria-hidden="true" hidden>SAMPLE</span>`;
  const navMarkup=listItems?`<div class="card-zoom-nav" role="group" aria-label="${e(t('切換放大檢視卡片'))}"><button type="button" class="card-zoom-prev" data-zoom-step="-1" aria-label="${e(t('上一張卡'))}">‹</button><span class="card-zoom-count" data-zoom-count aria-live="polite">${startIndex+1} / ${listItems.length}</span><button type="button" class="card-zoom-next" data-zoom-step="1" aria-label="${e(t('下一張卡'))}">›</button></div>`:'';
  const detailMarkup=options.detailFor?`<button type="button" class="card-zoom-detail" data-zoom-detail>${t('查看卡片詳細')} →</button>`:'';
  const tipMarkupZoom=`<p class="card-zoom-note" data-zoom-note hidden>${e(t('暫用{region}卡圖',{region:rn('JP','pokemon')}))}</p><p class="card-zoom-note" data-zoom-inferred${options.jpInferred?'':' hidden'}>${e(t('依日版推定'))}</p><p class="card-zoom-tip">${listItems?t('左右滑換卡・往下拉關閉'):t('往下拉關閉')}</p>`;
  zoom.innerHTML=`<button type="button" class="card-zoom-close" aria-label="${e(t('關閉放大卡圖'))}" title="${e(t('關閉'))}">×</button><div class="card-zoom-viewport" tabindex="0" aria-label="${e(t('卡片檢視區；可拖曳平移，觸控可雙指縮放'))}"><div class="card-zoom-canvas"><div class="card-zoom-media"><img class="card-zoom-image" alt="${e(t('{name}放大卡圖',{name:alt||t('卡片')}))}" draggable="false"><span class="card-zoom-fallback" hidden role="status">${t('圖片待補')}<br><small>${t('目前來源無法顯示')}</small></span>${sampleMarkup}<span class="tilt-shine card-zoom-shine" aria-hidden="true"></span></div></div></div><div class="card-zoom-aux">${navMarkup}${detailMarkup}${tipMarkupZoom}</div><div class="card-zoom-toolbar" role="toolbar" aria-label="${e(t('卡片縮放工具'))}"><button type="button" data-zoom-preset="fit" aria-label="${e(t('適合視窗'))}">${t('適合視窗')}</button><button type="button" data-zoom-preset="1" aria-label="${e(t('顯示 100%'))}">100%</button><button type="button" data-zoom-preset="2" aria-label="${e(t('顯示 200%'))}">200%</button><button type="button" data-zoom-preset="4" aria-label="${e(t('顯示 400%'))}">400%</button><span class="card-zoom-divider" aria-hidden="true"></span><button type="button" data-zoom-action="out" aria-label="${e(t('縮小卡圖'))}" title="${e(t('縮小'))}">−</button><output data-zoom-label aria-live="polite">${t('適合視窗')}</output><button type="button" data-zoom-action="in" aria-label="${e(t('放大卡圖'))}" title="${e(t('放大'))}">＋</button><button type="button" data-zoom-action="reset" aria-label="${e(t('重設卡圖位置與縮放'))}" title="${e(t('重設'))}">${t('重設')}</button><span class="card-zoom-quality" data-image-quality aria-live="polite">${t('解析度檢查中')}</span></div>`;
  zoom.classList.add('open');
  zoom.classList.toggle('has-list',Boolean(listItems));
  zoom.style.removeProperty('--zoom-bg-alpha');
  zoom.setAttribute('aria-hidden','false');
  document.body?.classList.add('card-zoom-open');
  zoom.syncDialogFocus?.();
  setZoomModalInert(true);

  const viewport=zoom.querySelector('.card-zoom-viewport'),canvas=zoom.querySelector('.card-zoom-canvas'),media=zoom.querySelector('.card-zoom-media'),fallback=zoom.querySelector('.card-zoom-fallback'),label=zoom.querySelector('[data-zoom-label]'),quality=zoom.querySelector('[data-image-quality]'),close=zoom.querySelector('.card-zoom-close'),countEl=zoom.querySelector('[data-zoom-count]'),jpNote=zoom.querySelector('[data-zoom-note]'),inferredNote=zoom.querySelector('[data-zoom-inferred]');
  let img=zoom.querySelector('.card-zoom-image'),sample=zoom.querySelector('.card-sample-watermark'),resizeObserver=null,jpSources=options.jpSources||[];
  const state={scale:1,maxScale:4,mode:'fit',x:0,y:0,sx:0,sy:0,pointers:new Map(),gesture:null,swipe:null,sourceIndex:0,loadToken:0,downs:new Map(),tap:null,multi:false,listIndex:startIndex,stepToken:0,stepTimer:0,stepResetTimer:0,springTimer:0,wantSample:!(options.embeddedSample||options.suppressOverlay)};
  const isCurrentZoom=()=>session===cardZoomSession&&zoom.classList.contains('open')&&Boolean(img)&&img.isConnected!==false&&(!zoom.contains||zoom.contains(img));
  zoom.querySelector('[data-zoom-detail]')?.addEventListener('click',()=>{const id=zoomItemFromCard(listItems?listItems[state.listIndex]:options.detailFor)?.id;closeCardZoom();if(id)window.openCard?.(id)});
  const clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
  const viewportGeometry=()=>{const rect=viewport?.getBoundingClientRect?.();return{left:rect?.left||0,top:rect?.top||0,width:rect?.width||viewport?.clientWidth||window.innerWidth||900,height:rect?.height||viewport?.clientHeight||window.innerHeight||700}};
  const viewportSize=()=>{const {width,height}=viewportGeometry();return{width,height}};
  const panLimits=()=>{const size=viewportSize(),baseWidth=media?.clientWidth||canvas?.clientWidth||size.width,baseHeight=media?.clientHeight||canvas?.clientHeight||size.height;return{x:Math.max(0,(baseWidth*state.scale-size.width)/2),y:Math.max(0,(baseHeight*state.scale-size.height)/2)}};
  const applyZoom=()=>{
    const limits=panLimits();state.x=clamp(state.x,-limits.x,limits.x);state.y=clamp(state.y,-limits.y,limits.y);
    const tilt=state.sx?clamp(state.sx/28,-3.5,3.5):0;
    if(media)media.style.transform=state.sx||state.sy?`translate3d(${(state.x+state.sx).toFixed(2)}px,${(state.y+state.sy).toFixed(2)}px,0) rotate(${tilt.toFixed(2)}deg) scale(${state.scale.toFixed(3)})`:`translate3d(${state.x.toFixed(2)}px,${state.y.toFixed(2)}px,0) scale(${state.scale.toFixed(3)})`;
    const zoomText=state.scale===1&&state.mode==='fit'?t('適合視窗'):`${Math.round(state.scale*100)}%`;
    if(label)label.value=zoomText;
    if(label)label.textContent=zoomText;
    if(viewport)viewport.classList.toggle('is-zoomed',state.scale>1);
  };
  const setZoom=(requested,anchor)=>{
    const previous=state.scale,next=requested==='fit'?1:clamp(Number(requested)||1,1,state.maxScale);
    if(anchor&&previous!==next){const geometry=viewportGeometry(),point={x:anchor.clientX-geometry.left-geometry.width/2,y:anchor.clientY-geometry.top-geometry.height/2};state.x=point.x-(point.x-state.x)*(next/previous);state.y=point.y-(point.y-state.y)*(next/previous)}
    state.scale=next;state.mode=requested==='fit'?'fit':'percent';if(next===1&&requested==='fit'){state.x=0;state.y=0}applyZoom();
  };
  const stepZoom=direction=>{const levels=[...new Set([1,2,4,state.maxScale].filter(level=>level<=state.maxScale+.01))].sort((a,b)=>a-b),next=direction>0?levels.find(level=>level>state.scale+.01)||state.maxScale:[...levels].reverse().find(level=>level<state.scale-.01)||1;setZoom(next)};
  const springZoomBack=()=>{
    clearTimeout(state.springTimer);
    zoom.style.removeProperty('--zoom-bg-alpha');
    if(media)media.style.transition=mobileMotionAllowed()?'transform .22s cubic-bezier(.22,1,.36,1)':'none';
    state.sx=0;state.sy=0;applyZoom();
    state.springTimer=setTimeout(()=>{if(isCurrentZoom()&&media)media.style.transition=''},mobileMotionAllowed()?240:0);
  };
  const fitMediaToViewport=()=>{if(!media||!img?.naturalWidth||!img?.naturalHeight)return null;const size=viewportSize(),ratio=img.naturalWidth/img.naturalHeight,width=Math.min(size.width,size.height*ratio),height=width/ratio;media.style.width=`${Math.max(1,width).toFixed(2)}px`;media.style.height=`${Math.max(1,height).toFixed(2)}px`;return{width,height}};
  const applyLoadedImage=()=>{
    if(!isCurrentZoom())return;
    img.hidden=false;img.style.visibility='';if(jpNote)jpNote.hidden=!isJpSource();if(fallback)fallback.hidden=true;if(sample)sample.hidden=!state.wantSample;
    const fitted=fitMediaToViewport();
    state.maxScale=fitted?clamp(Math.min(img.naturalWidth/fitted.width,img.naturalHeight/fitted.height),1,4):1;
    zoom.querySelectorAll('[data-zoom-preset]').forEach(button=>{const preset=button.dataset.zoomPreset,requested=preset==='fit'?1:Number(preset);button.disabled=requested>state.maxScale+.01;button.title=button.disabled?t('來源原始像素最高支援 {pct}%',{pct:Math.floor(state.maxScale*100)}):''});
    if(quality){const limited=state.maxScale<3.99;quality.textContent=limited?t('來源 {w}×{h} · 最高無損 {pct}%',{w:img.naturalWidth,h:img.naturalHeight,pct:Math.floor(state.maxScale*100)}):t('來源 {w}×{h}',{w:img.naturalWidth,h:img.naturalHeight});quality.classList.toggle('is-low-resolution',state.maxScale<2)}
    if(state.scale>state.maxScale)state.scale=state.maxScale;
    applyZoom();
  };
  const startZoomLoad=index=>{
    if(!isCurrentZoom())return;
    state.sourceIndex=index;
    const loadToken=++state.loadToken,targetImg=img;
    const isCurrentLoad=()=>isCurrentZoom()&&targetImg===img&&loadToken===state.loadToken;
    targetImg.onload=()=>{if(!isCurrentLoad())return;applyLoadedImage()};
    targetImg.onerror=()=>{if(!isCurrentLoad())return;if(sample)sample.hidden=true;if(state.sourceIndex<activeSources.length-1){startZoomLoad(state.sourceIndex+1);return}targetImg.hidden=true;if(fallback)fallback.hidden=false};
    targetImg.style.visibility=isJpSource()||jpNote&&!jpNote.hidden?'hidden':'';
    if(jpNote)jpNote.hidden=true;
    targetImg.src=activeSources[index];
    if(targetImg.complete&&targetImg.naturalWidth&&isCurrentLoad())applyLoadedImage();
  };
  // 日版圖載完才和標示一起出現；換掉日版圖時先藏起來，新圖到之前不會留著沒標示的舊圖
  const isJpSource=()=>jpSources.includes(String(activeSources[state.sourceIndex]||'').replace(/[?&]retry=1$/,''));
  const loadZoomItem=item=>{
    if(!isCurrentZoom())return;
    const nextSources=collectImageSources(item?.sources);
    if(!nextSources.length)return;
    activeSources=nextSources;jpSources=item.jpSources||[];if(inferredNote)inferredNote.hidden=!item.jpInferred;state.sourceIndex=0;state.scale=1;state.maxScale=4;state.mode='fit';state.x=0;state.y=0;
    const wantSample=!(item.embeddedSample||item.suppressOverlay);
    state.wantSample=wantSample;
    if(wantSample&&!sample&&media){sample=document.createElement('span');sample.className='card-sample-watermark card-sample-watermark-zoom';sample.setAttribute('aria-hidden','true');sample.hidden=true;sample.textContent='SAMPLE';media.append(sample)}
    if(sample)sample.hidden=true;
    const nextImg=document.createElement('img');
    nextImg.className='card-zoom-image';
    nextImg.draggable=false;
    nextImg.alt=t('{name}放大卡圖',{name:item.alt||t('卡片')});
    img.onload=null;img.onerror=null;
    if(typeof img.replaceWith==='function')img.replaceWith(nextImg);
    else img.parentNode?.replaceChild?.(nextImg,img);
    img=nextImg;
    if(fallback)fallback.hidden=true;
    zoom.querySelectorAll('[data-zoom-preset]').forEach(button=>{button.disabled=false;button.title=''});
    if(quality){quality.textContent=t('解析度檢查中');quality.classList.remove('is-low-resolution')}
    startZoomLoad(0);
  };
  // 放大層換卡：舊卡往滑動方向移出、新卡從另一側滑入；減少動態時立即切換
  const stepCard=dir=>{
    if(!listItems||!isCurrentZoom())return;
    const nextIdx=wrapCardIndex(state.listIndex,dir,listItems.length);
    if(nextIdx<0)return;
    const nextCard=listItems[nextIdx],item=zoomItemFromCard(nextCard);
    state.listIndex=nextIdx;
    const token=++state.stepToken;
    clearTimeout(state.stepTimer);clearTimeout(state.stepResetTimer);
    if(countEl)countEl.textContent=`${nextIdx+1} / ${listItems.length}`;
    announceLive(`${nextIdx+1} / ${listItems.length} ${item?.alt||''}`.trim());
    triggerLightBuzz();
    options.list?.onChange?.(nextIdx,nextCard,dir);
    if(!item?.sources?.length)return;
    if(!mobileMotionAllowed()||!media){state.sx=0;state.sy=0;loadZoomItem(item);applyZoom();return}
    const w=Math.min(viewportGeometry().width,520);
    media.style.transition='transform .14s cubic-bezier(.4,0,1,1), opacity .14s';
    state.sx=-dir*w*0.7;state.sy=0;media.style.opacity='0';applyZoom();
    state.stepTimer=setTimeout(()=>{
      if(token!==state.stepToken||!isCurrentZoom())return;
      loadZoomItem(item);
      media.style.transition='none';state.sx=dir*w*0.7;state.sy=0;applyZoom();void media.offsetWidth;
      media.style.transition='transform .3s cubic-bezier(.22,1,.36,1), opacity .2s';
      state.sx=0;media.style.opacity='';applyZoom();
      state.stepResetTimer=setTimeout(()=>{if(token===state.stepToken&&isCurrentZoom()&&media)media.style.transition=''},320);
    },140);
  };
  const midpoint=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
  const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const pointerPosition=event=>({x:event.clientX,y:event.clientY});
  const beginGesture=()=>{
    const entries=[...state.pointers.entries()];
    if(entries.length>=2){
      if(state.swipe){state.swipe=null;state.sx=0;state.sy=0;zoom.classList.remove('is-dragging');zoom.style.removeProperty('--zoom-bg-alpha');if(media)media.style.transition=''}
      const first=entries[0][1],second=entries[1][1],mid=midpoint(first,second);state.gesture={type:'pinch',startDistance:Math.max(1,distance(first,second)),startScale:state.scale,startX:state.x,startY:state.y,startMid:mid};return;
    }
    const entry=entries[0];if(entry)state.gesture={type:'pan',pointerId:entry[0],startPointer:entry[1],startX:state.x,startY:state.y};
  };
  const updateGesture=()=>{
    const entries=[...state.pointers.entries()];
    if(state.gesture?.type==='pinch'&&entries.length>=2){
      const first=entries[0][1],second=entries[1][1],mid=midpoint(first,second),g=state.gesture,geometry=viewportGeometry(),startPoint={x:g.startMid.x-geometry.left-geometry.width/2,y:g.startMid.y-geometry.top-geometry.height/2},next=clamp(g.startScale*(distance(first,second)/g.startDistance),1,state.maxScale);state.scale=next;state.x=startPoint.x-(startPoint.x-g.startX)*(next/g.startScale)+(mid.x-g.startMid.x);state.y=startPoint.y-(startPoint.y-g.startY)*(next/g.startScale)+(mid.y-g.startMid.y);applyZoom();return}
    if(state.gesture?.type==='pan'&&entries.length===1&&state.scale>1.01){const entry=entries[0][1],g=state.gesture;state.x=g.startX+entry.x-g.startPointer.x;state.y=g.startY+entry.y-g.startPointer.y;applyZoom()}
  };
  const endPointer=event=>{
    if(state.swipe&&event.pointerId===state.swipe.id){
      const g=state.swipe;state.swipe=null;
      zoom.classList.remove('is-dragging');
      if(g.axis==='x'||g.axis==='y'){
        const dx=event.clientX-g.x,dy=event.clientY-g.y,{vx,vy}=dragVelocity(g.hist),w=viewportGeometry().width;
        if(event.type!=='pointercancel'&&g.axis==='x'&&listItems&&shouldSwipeCard(dx,vx,w)){
          zoom.style.removeProperty('--zoom-bg-alpha');
          stepCard(dx<0?1:-1);
        }else if(event.type!=='pointercancel'&&g.axis==='y'&&shouldPullClose(dy,vy)){
          state.sx=0;state.sy=0;zoom.style.removeProperty('--zoom-bg-alpha');
          if(media)media.style.transition='';
          closeCardZoom();
        }else springZoomBack();
      }
    }
    state.pointers.delete(event.pointerId);if(state.pointers.size)beginGesture();else{state.gesture=null;state.multi=false}
  };
  // 雙擊／雙觸：兩次 pointerup 間隔 <300ms、各自位移與兩點距離都小才算；在點擊處於 1x 與 2.5x 間切換，走同一個 setZoom（過場本來就沒有動畫，不受 reduced-motion 影響）。滑鼠與觸控共用，不另掛 dblclick 以免重複觸發。
  const tapToggle=event=>{
    const down=state.downs.get(event.pointerId);state.downs.delete(event.pointerId);
    if(!down||state.multi||Math.hypot(event.clientX-down.x,event.clientY-down.y)>10){state.tap=null;return}
    const last=state.tap;
    if(last&&event.timeStamp-last.t<300&&Math.hypot(event.clientX-last.x,event.clientY-last.y)<30){state.tap=null;setZoom(state.scale>1.01?'fit':2.5,event)}else state.tap={t:event.timeStamp,x:event.clientX,y:event.clientY};
  };

  startZoomLoad(0);
  // 轉向或視窗改大小：卡圖尺寸是像素值，要重新貼合畫面
  if(viewport&&typeof ResizeObserver==='function'){resizeObserver=new ResizeObserver(()=>{if(isCurrentZoom()&&viewport.isConnected&&!img.hidden&&img.complete&&img.naturalWidth)applyLoadedImage()});resizeObserver.observe(viewport)}
  zoom._cleanupZoom=()=>{clearTimeout(state.springTimer);clearTimeout(state.stepTimer);clearTimeout(state.stepResetTimer);resizeObserver?.disconnect?.();resizeObserver=null;if(img){img.onload=null;img.onerror=null}};
  close?.addEventListener('click',closeCardZoom);
  zoom.onclick=event=>{if(event.target===zoom)closeCardZoom()};
  zoom.querySelectorAll('[data-zoom-step]').forEach(button=>button.addEventListener('click',()=>stepCard(Number(button.dataset.zoomStep)||1)));
  zoom.querySelectorAll('[data-zoom-preset]').forEach(button=>button.addEventListener('click',()=>setZoom(button.dataset.zoomPreset)));
  zoom.querySelector('[data-zoom-action="out"]')?.addEventListener('click',()=>stepZoom(-1));
  zoom.querySelector('[data-zoom-action="in"]')?.addEventListener('click',()=>stepZoom(1));
  zoom.querySelector('[data-zoom-action="reset"]')?.addEventListener('click',()=>setZoom('fit'));
  viewport?.addEventListener('wheel',event=>{event.preventDefault();setZoom(clamp(state.scale*(event.deltaY<0?1.25:.8),1,state.maxScale),event)},{passive:false});
  viewport?.addEventListener('pointerdown',event=>{
    if(event.pointerType==='mouse'&&event.button!==0)return;
    event.preventDefault();viewport.setPointerCapture?.(event.pointerId);
    state.pointers.set(event.pointerId,pointerPosition(event));state.downs.set(event.pointerId,pointerPosition(event));
    if(state.pointers.size>1)state.multi=true;
    if(event.pointerType!=='mouse'&&state.pointers.size===1&&state.scale<=1.01){
      const now=typeof performance!=='undefined'?performance.now():Date.now();
      state.swipe={id:event.pointerId,x:event.clientX,y:event.clientY,axis:null,hist:[[event.clientX,event.clientY,now]]};
    }
    beginGesture();
  });
  viewport?.addEventListener('pointermove',event=>{
    if(!state.pointers.has(event.pointerId))return;
    event.preventDefault();state.pointers.set(event.pointerId,pointerPosition(event));
    if(state.swipe&&event.pointerId===state.swipe.id&&state.pointers.size===1&&state.scale<=1.01){
      const dx=event.clientX-state.swipe.x,dy=event.clientY-state.swipe.y,now=typeof performance!=='undefined'?performance.now():Date.now();
      state.swipe.hist.push([event.clientX,event.clientY,now]);
      while(state.swipe.hist.length>2&&now-state.swipe.hist[0][2]>80)state.swipe.hist.shift();
      if(!state.swipe.axis){
        const axis=decideDragAxis(dx,dy);
        if(!axis)return;
        state.swipe.axis=axis;
        if(axis==='x'||axis==='y'){zoom.classList.add('is-dragging');if(media)media.style.transition='none'}
      }
      if(state.swipe.axis==='x'){state.sx=listItems?dx:dx*0.25;state.sy=0}
      else if(state.swipe.axis==='y'){state.sy=Math.max(0,dy);state.sx=0;zoom.style.setProperty('--zoom-bg-alpha',String(Math.max(0.25,1-state.sy/360)))}
      if((state.swipe.axis==='x'||state.swipe.axis==='y')&&mobileMotionAllowed())applyZoom();
      return;
    }
    updateGesture();
  });
  viewport?.addEventListener('pointerup',event=>{tapToggle(event);endPointer(event)});viewport?.addEventListener('pointercancel',event=>{state.downs.delete(event.pointerId);state.tap=null;endPointer(event)});viewport?.addEventListener('lostpointercapture',event=>{if(state.pointers.has(event.pointerId))endPointer(event)});
  zoom.onkeydown=event=>{
    if(event.key==='Escape'){event.preventDefault();closeCardZoom();return}
    if(listItems&&(event.key==='ArrowLeft'||event.key==='ArrowRight')&&state.scale<=1.01){event.preventDefault();stepCard(event.key==='ArrowRight'?1:-1);return}
    if(event.key==='+'||event.key==='='){event.preventDefault();stepZoom(1);return}
    if(event.key==='-'||event.key==='_'){event.preventDefault();stepZoom(-1);return}
  };
  window.CardScopeEffects?.prepZoomTilt?.();
  if(!window.installDialogFocus)close?.focus();
  return zoom;
}

function activateDetailInteractions(){
  if(typeof syncLoadedCardImages==='function')syncLoadedCardImages((typeof $==='function'&&$('detail'))||document);
  document.querySelectorAll('[data-text-mode]').forEach(button=>button.onclick=()=>{document.querySelectorAll('[data-text-mode]').forEach(x=>{const active=x===button;x.classList.toggle('on',active);x.setAttribute('aria-pressed',String(active))});document.querySelectorAll('[data-text-panel]').forEach(panel=>panel.hidden=panel.dataset.textPanel!==button.dataset.textMode)});
  document.querySelectorAll('.tilt-card').forEach(tilt=>{
    const surface=tilt.querySelector('.tilt-card-surface');
    const reset=()=>{surface.style.setProperty('--tilt-x','0deg');surface.style.setProperty('--tilt-y','0deg');surface.style.setProperty('--shine-opacity','0')};
    tilt.onpointermove=event=>{if(prefersReducedMotion())return;const rect=tilt.getBoundingClientRect(),x=Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width)),y=Math.max(0,Math.min(1,(event.clientY-rect.top)/rect.height));surface.style.setProperty('--tilt-x',`${((.5-y)*12).toFixed(2)}deg`);surface.style.setProperty('--tilt-y',`${((x-.5)*14).toFixed(2)}deg`);surface.style.setProperty('--shine-x',`${(x*100).toFixed(1)}%`);surface.style.setProperty('--shine-y',`${(y*100).toFixed(1)}%`);surface.style.setProperty('--shine-opacity','.38')};
    tilt.onpointerleave=reset;tilt.onblur=reset;
    if(tilt.dataset.cardZoomSrc||tilt.dataset.cardZoomSources){const sources=()=>cardZoomSourcesFromElement(tilt),options=()=>({embeddedSample:tilt.dataset.cardEmbeddedSample==='1',suppressOverlay:tilt.dataset.cardSuppressSample==='1',jpSources:JSON.parse(tilt.dataset.cardZoomJp||'[]'),jpInferred:twJpInferred(detailCard),list:detailZoomList()}),open=()=>{if(tilt.classList.contains('can-zoom'))openCardZoom(sources(),tilt.dataset.cardZoomAlt,options())};tilt.classList.add('can-zoom');tilt.onclick=open;tilt.onkeydown=event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();open()}}}
  });
}

function detailRows(){const rows=filteredCards(currentCardRows||[]);return rows.length?rows:(currentCardRows||[])}
// 上一張／下一張走的那一排：沒有卡牆的頁面（首頁）是使用者剛點的那一排，其餘是卡牆
const stepCardId=card=>String(card?.cardId!=null&&card?.id==null?card.cardId:cardOpenId(card));
const onHome=()=>document.body?.dataset?.view==='landing'&&!document.body.dataset.side;
function detailStepRows(){const rail=onHome()?window.homeRails?.listForCard?.(activeDetailCardId,true):null;return rail?.length>1?rail:detailRows()}
// 置中視窗後面的頁面不動，關掉才會回到原位；首頁的卡照它自己的版本開，不套卡牆的版本篩選
function stepToCard(id,card){if(window.detailMode()!=='dialog')detailTile(id)?.scrollIntoView?.({block:'nearest',inline:'nearest'});openCard(id,onHome()?undefined:wallOpen(card)||{region:$('browseRegion')?.value})}
function openAdjacentCard(step){const rows=detailStepRows(),index=rows.findIndex(card=>stepCardId(card)===String(activeDetailCardId));if(index<0||rows.length<2)return;{const next=rows[(index+step+rows.length)%rows.length];stepToCard(stepCardId(next),next)}}

// ADR 0044 Q10：資料來源 id 轉成人看得懂的名稱（名稱對照 data/source-registry.json；未知 id 照原樣顯示）。
const DETAIL_SOURCE_NAMES={'pokemon-card-official-jp':t('日本官方卡片搜尋'),'pokemon-jp':t('日本官方卡片搜尋'),'pokemon-tw-official':t('台灣官方卡片搜尋'),'pokemon-tw':t('台灣官方卡片搜尋'),'asia-pokemon-card-official-tw':t('台灣官方卡片搜尋'),tcgdex:'TCGdex','tcgdex-ja':'TCGdex','tcgdex-zh-tw':'TCGdex','tcgdex-zh-hant-tw':'TCGdex',pokemontcg:'PokemonTCG',tcgplayer:'TCGplayer',bulbapedia:'Bulbapedia',tcgapi:'TCG API',ygoprodeck:'YGOPRODeck','cardscope-yugioh-cache':'YGOPRODeck','yugioh-official-us':t('遊戲王美國官方卡片資料庫'),'yugioh-neuron':t('遊戲王官方 Neuron 資料庫'),'onepiece-official':t('ONE PIECE 官方卡表'),'onepiece-official-p':t('ONE PIECE 官方卡表'),'onepiece-official-runtime':t('ONE PIECE 官方卡表'),'onepiece-official-tw':t('ONE PIECE 台灣官方卡表'),'onepiece-official-tw-p':t('ONE PIECE 台灣官方卡表'),'onepiece-tw':t('ONE PIECE 台灣官方卡表'),'optcg-api':'OPTCG API','weiss-schwarz-official':t('Weiß Schwarz 官方卡表'),'haikyu-official':t('排球少年卡牌官方卡表'),'dbs-fw-official':t('七龍珠超 FW 官方卡表'),'union-arena-official':t('UNION ARENA 官方卡表')};
// 系列名要跟隨「目前顯示」那個版本：日版卡不顯示台版系列名（目錄查不到該版本的系列時寧可顯示「系列待補」）。
function printingSeries(c,selected){
  const base=c.series&&typeof c.series==='object'?c.series:null;
  if(selected?.seriesId&&selected.seriesId!==base?.id)return(typeof C!=='undefined'&&C.series||[]).find(row=>row.id===selected.seriesId)||(c.printingSeries||[]).find(row=>row.id===selected.seriesId)||null;
  return base&&(!selected?.region||!base.region||base.region===selected.region)?base:null;
}
const setCodeText=value=>/^unspecified$/i.test(String(value||'').trim())?'':String(value||'');
function detailInfoMeta(c,ps,selected){
  const series=printingSeries(c,selected),seriesName=series&&((typeof localName==='function'&&localName(series))||series.nameZh||series.nameJa||series.nameEn),code=setCodeText(series?.officialCode||selected?.localSetCode),tags=[(series?.region||selected?.region)&&rn(series?.region||selected?.region,c.game),code].filter(Boolean).join('・'),
    sources=[...new Set([...ps.map(p=>p.source),c.source].filter(Boolean).map(id=>DETAIL_SOURCE_NAMES[id]||id))],link=/^https:\/\//.test(selected?.sourceUrl||'')?` <a href="${e(selected.sourceUrl)}" target="_blank" rel="noopener noreferrer">${t('原始頁面')}</a>`:'',updated=ps.map(p=>p.updatedAt).filter(Boolean).map(String).sort().at(-1),
    cardId=String(selected?.cardId||c?.id||'').trim(),
    idRow=cardId?`<div><dt>${t('卡片 ID')}</dt><dd class="detail-id-row"><code>${e(cardId)}</code><button type="button" class="detail-id-copy" data-copy-id="${e(cardId)}">${t('複製卡片 ID')}</button></dd></div>`:'',
    reportRow=cardId?`<p class="detail-report-row"><a href="https://docs.google.com/forms/d/e/1FAIpQLSetznyu6Gr-jE1RPHepE683QFHV35PX-9YwAKSgrFhfz1Yajg/viewform" target="_blank" rel="noopener noreferrer">${t('回報此卡資料錯誤')}</a></p>`:'';
  return `<div class="dpanel-more-source"><h4 class="dpanel-sub-title">${t('系列與來源')}</h4><dl class="card-identity detail-meta"><div><dt>${t('系列')}</dt><dd>${seriesName?`${e(seriesName)}${tags?`<span class="nowrap">（${e(tags)}）</span>`:''}`:`${t('系列待補')}${tags?`（${e(tags)}）`:''}`}</dd></div><div><dt>${t('資料來源')}</dt><dd>${sources.length?e(sources.join('、')):t('來源待補')}${link}</dd></div>${updated?`<div><dt>${t('更新時間')}</dt><dd><time datetime="${e(updated)}">${e(updated.slice(0,10))}</time></dd></div>`:''}${idRow}</dl>${reportRow}</div>`;
}
// ADR 0042／0044：參考價走勢不拖慢詳細頁開啟。階段 4 起沒有分頁，價格區塊一直排在資訊下面：走勢區塊捲進視窗（或按頂端的「價格」）才請求（price-timeline.js）。
function bindPriceTrend(gameId,market,card,cardRegion,onHeadlineUpdate,trendOptions={}){
  const slot=document.querySelector('#detail [data-price-trend]');if(!slot||!window.PriceTimeline)return;
  const skipShopLinks=Boolean(document.querySelector('#detail .detail-quick-shops'));
  // P5：各平台價格總覽。Cardmarket／TCGplayer 表等走勢讀完才有，eBay 掛牌與鑑定卡成交區載入完回報有／沒有／查不到，每次回報就重畫；總覽不放任何 eBay 數字
  const overview=document.querySelector('#detail [data-price-overview]'),view={ebay:'loading',graded:'loading'};
  const paint=patch=>{Object.assign(view,patch);if(overview?.isConnected)overview.innerHTML=window.PriceTimeline.overviewMarkup({...view,card});if('platforms' in patch)onHeadlineUpdate?.({platforms:patch.platforms})};
  overview?.addEventListener('click',event=>{const link=event.target.closest?.('[data-jump]'),target=link&&document.getElementById(link.dataset.jump);if(!target)return;event.preventDefault();const fold=target.closest('details');if(fold)fold.open=true;target.scrollIntoView({block:'start',behavior:prefersReducedMotion()?'auto':'smooth'});target.focus({preventScroll:true})});
  const load=()=>{
    if(slot.dataset.loaded)return;slot.dataset.loaded='1';paint({});
    // 日本網購現售價（樂天・Yahoo!ショッピング）只查寶可夢與航海王，排在 eBay 掛牌前面；條件不符不插入區塊
    const graded=document.querySelector('#detail [data-graded-prices]'),shop=graded&&window.PriceTimeline.shopQueryString?.(card,gameId)&&document.createElement('div');if(shop){shop.id='shop-listings';shop.tabIndex=-1;shop.setAttribute('data-shop-listings','');graded.before(shop);window.PriceTimeline.loadShops?.(shop,{card,gameId})}
    // P2：eBay 現售掛牌價排在鑑定卡成交價上面（掛牌在上、成交在下），所有遊戲都查；沒有英文名時 loadEbay 不查、區塊留空不顯示
    const ebay=graded&&document.createElement('div');if(ebay){ebay.id='ebay-listings';ebay.tabIndex=-1;ebay.setAttribute('data-ebay-listings','');graded.before(ebay);window.PriceTimeline.loadEbay?.(ebay,{card,ask:true,onState:state=>paint({ebay:state})})}
    const onGraded=state=>paint({graded:state});
    if(gameId==='pokemon'||gameId?.id==='pokemon')window.PriceTimeline.loadGraded?.(document.querySelector('#detail [data-graded-prices]'),{market,card,gameId,onState:onGraded,skipShopLinks});else window.PriceTimeline.loadSnkrdunk?.(document.querySelector('#detail [data-graded-prices]'),{card,gameId,onState:onGraded,skipShopLinks});
    const art=document.querySelector('#detail .detail-art img'),preferredLine=typeof trendOptions.getPreferredLine==='function'?trendOptions.getPreferredLine():trendOptions.preferredLine||null;window.PriceTimeline.load(slot,{onPlatforms:paint,onHeadline:primary=>onHeadlineUpdate?.({primary}),market,preferredLine,cardRegion:cardRegion||(typeof activeDetailViewingRegion!=='undefined'?activeDetailViewingRegion:'')||card?.region||'',cardNumber:card.officialCardNumber||card.printings?.find(printing=>printing.localCardNumber)?.localCardNumber||'',details:document.querySelector('#detail .ptl-details'),shared:market?.meta?.sharedPriceCardIds?.length>0,image:art?.currentSrc||art?.src||'',cards:art?[art]:[],regionLabel:region=>region?rn(region,gameId):'',variantLabel:variant=>typeof MARKET_VARIANTS!=='undefined'&&MARKET_VARIANTS[variant]||variant})
  };
  if(typeof IntersectionObserver!=='function')return load();
  const watch=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){watch.disconnect();load()}},{rootMargin:'300px 0px'});
  // 看外面的區塊而不是空的 slot：index.html 的 .price-trend:empty 是 display:none，沒有盒子的元素 IntersectionObserver 永遠不回報。
  watch.observe(slot.closest('.dpanel-trend')||slot);
}

// 價格區塊的跨版本對照表（server 的 market 回應 versions）：一個版本（printing）一組，只並列各版本自己的價格——不排名、不算最便宜、不加總，來源／價格種類／variant 不同的各佔一列。
// 沒有價格的版本照實寫「沒有各平台價格」；共用 Cardmarket 商品的歐元價不列入。
// 版本切換按鈕（寬側板顯示成直列）補上各版本的參考價：只用該版本自己的價格；可用日本行情的地區由 shopIsMain 判斷。
function fillVersionPrices(box,market,card){
  const versions=Array.isArray(market?.versions)?market.versions:[],shared=new Set((market?.meta?.sharedPriceCardIds||[]).map(String)),gid=cardGameId(card),typeMap={listing:t('最低掛牌價'),buyback:t('店家買取／回收'),market:t('平台參考價'),sale:t('可驗證成交'),user_report:t('使用者回報（未驗證）')},typeText=key=>typeMap[key]||(market?.meta?.priceTypes?.[key]?t(market.meta.priceTypes[key]):key);
  box.querySelectorAll?.('[data-vs-price]').forEach(slot=>{const v=versions.find(x=>String(x.cardId)===slot.dataset.vsPrice),own=(card?.printings||[]).find(x=>String(x.cardId)===slot.dataset.vsPrice)?.referencePrice,good=(v?.prices||[]).filter(p=>Number(p.amountTwd)>0&&!(p.source==='Cardmarket'&&shared.has(String(v.cardId)))),pick=Number(own?.amountTwd)>0?{amountTwd:own.amountTwd,source:REFERENCE_SOURCE_NAMES[own.source]||own.source,priceType:'market'}:good.find(p=>p.priceType==='market')||good[0],useShop=shopIsMain(slot.dataset.vsRegion,gid);if(useShop&&typeof shopBlocked==='function'&&shopBlocked(slot.dataset.vsPrice)){slot.textContent=t('暫不估價');slot.classList.add('vs-none');slot.title=t('暫不估價');return}const est=useShop?shopEst(slot.dataset.vsPrice):0;if(est){slot.textContent=shopText(est);slot.classList.remove('vs-none');slot.title=slot.dataset.vsRegion==='TW'?t('日本行情'):t('日本鞋店');return}if(slot.dataset.player==='1'&&!pick)return;slot.textContent=pick?localPrice(pick.amountTwd):t('無價格');slot.classList.toggle('vs-none',!pick);if(pick)slot.title=`${pick.source} · ${typeText(pick.priceType)}`});
}
function refreshVersionPricesOnShopReady(box,market,card,stale=()=>false){let needsShop=false;box.querySelectorAll?.('[data-vs-price]').forEach(slot=>{if(shopIsMain(slot.dataset.vsRegion,cardGameId(card)))needsShop=true});if(!needsShop)return Promise.resolve();return loadShopMain().then(()=>{if(!stale())fillVersionPrices(box,market,card)})}
function versionPriceTable(market,gameId,selectedCardId){
  const versions=Array.isArray(market?.versions)?market.versions:[];if(versions.length<2)return '';
  const shared=new Set((market?.meta?.sharedPriceCardIds||[]).map(String)),pricesOf=v=>(v.prices||[]).filter(p=>!(p.source==='Cardmarket'&&shared.has(String(v.cardId))));
  const types=market?.meta?.priceTypes||{},typeMap={listing:t('最低掛牌價'),buyback:t('店家買取／回收'),market:t('平台參考價'),sale:t('可驗證成交'),user_report:t('使用者回報（未驗證）')},typeText=key=>typeMap[key]||(types[key]?t(types[key]):key),variantName=key=>key?(typeof MARKET_VARIANTS!=='undefined'&&MARKET_VARIANTS[key])||key:'',
    amount=(value,currency)=>{const number=Number(value);return Number.isFinite(number)?`${e(currency)} ${number.toLocaleString('en-US',currency==='JPY'?{maximumFractionDigits:0}:{minimumFractionDigits:2,maximumFractionDigits:2})}`:'—'},
    twd=value=>value!=null&&Number.isFinite(Number(value))?localPrice(value):'—',
    seen=value=>{const text=typeof marketDate==='function'?marketDate(value):'';return text?`<time datetime="${e(value)}">${e(text)}</time>`:'—'};
  const rows=versions.map(version=>{
    const label=`<th scope="row"><b>${e(rn(version.region,gameId))}</b>${String(version.cardId)===String(selectedCardId)?` <span class="badge">${t('目前顯示')}</span>`:''}<small>${e([printingLanguage(version,gameId),setCodeText(version.localSetCode),version.localCardNumber,version.variantName].filter(Boolean).join(' · '))}</small></th>`;
    if(!pricesOf(version).length)return `<tr>${label}<td colspan="2" class="vp-none">${t('沒有各平台價格')}</td></tr>`;
    return pricesOf(version).map((price,index)=>`<tr>${index?`<th scope="row" class="vp-same"><span class="sr-only">${e(rn(version.region,gameId))}</span></th>`:label}<td>${e(price.source)}<small>${e([typeText(price.priceType),variantName(price.variant),price.origin==='snapshot'&&t('每日快照')].filter(Boolean).join(' · '))}</small></td><td class="vp-price"><b>${twd(price.amountTwd)}</b><small>${amount(price.amount,price.currency)}・${seen(price.observedAt)}</small></td></tr>`).join('');
  }).join('');
  return `<section class="dpanel dpanel-prices"><h4 class="dpanel-title">${t('各版本價格對照')}</h4>${tipMarkup(t('各版本價格對照的規則'),`<p>${t('只並列各版本自己的價格，不判斷哪裡比較便宜；來源、價格種類與版本不同的價格不合併，新台幣為換算參考。')}</p>`)}<div class="version-prices" role="region" aria-label="${e(t('各版本價格對照'))}" tabindex="0"><table class="version-price-table"><thead><tr><th scope="col">${t('版本')}</th><th scope="col">${t('來源・價格種類')}</th><th scope="col" class="vp-price">${t('新台幣')}<small>${t('原幣・更新日期')}</small></th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

// 收錄版本列：平行卡（圖片網址或卡 ID 帶 _p1／_r2）標「異圖 N」；航海王台灣版是日文印刷，語言顯示日文（只改顯示）；遊戲王卡號顯示印刷編號，密碼放次要資訊。
function parallelLabel(p,gameId){const m=String(p?.imageUrl||'').match(/_([pr])(\d+)\.\w+(?:\?|$)/i)||(gameId==='onepiece'?String(p?.cardId||'').match(/-([pr])(\d+)$/i):null);return m?t('異圖 {n}',{n:Number(m[2])}):''}
// 收錄版本列：日版再版多半同語言、同稀有度，要靠系列名稱、日期才分得出來；對不準是哪次收錄的照實寫。
function ygoReleaseText(p){const release=p?.metadata?.release;if(!release)return'';const parts=[release.version,release.pack,release.pack&&p.releaseDate,release.unconfirmed&&t('對不準是哪一次收錄')].filter(Boolean);return parts.map(text=>`<span class="ver-seg ver-pack"> · ${e(text)}</span>`).join('')}
function printingLanguage(p,gameId){return gameId==='onepiece'&&p?.region==='TW'?t('日文'):ln(p?.language)}
function detailNumber(c,selected){const passcode=String(c.officialCardNumber||''),printed=selected?.localCardNumber;if(cardGameId(c)==='yugioh'&&printed&&/^\d+$/.test(passcode)&&printed!==passcode)return `${e(printed)} <small class="meta" title="${e(t('遊戲王卡片密碼（Passcode）'))}">${t('密碼 {passcode}',{passcode:e(passcode)})}</small>`;const label=cardNumberLabel(c);return e(printed&&!String(label).startsWith(printed)?printed:label)}
function detailKeyFacts(c,selected){
  const gid=cardGameId(c),series=printingSeries(c,selected),seriesName=series&&((typeof localName==='function'&&localName(series))||series.nameZh||series.nameJa||series.nameEn),code=setCodeText(series?.officialCode||selected?.localSetCode);
  const seriesHref=series?.id&&gid?'/?'+new URLSearchParams({game:gid,series:series.id}):'';
  const seriesText=seriesName?`${e(seriesName)}${code?` <span class="dkf-code">${e(code)}</span>`:''}`:(code?e(code):'');
  const seriesChip=seriesText?(seriesHref?`<a class="dkf-chip dkf-series" href="${e(seriesHref)}" data-spa>${seriesText}</a>`:`<span class="dkf-chip dkf-series">${seriesText}</span>`):'';
  const numHtml=detailNumber(c,selected),numChip=numHtml?`<span class="dkf-chip dkf-number">${numHtml}</span>`:'';
  const rawRarity=gid==='yugioh'?cardRarityRaw(c):selected?.rarity||c.rarity||'',rarityHtml=rawRarity?rarityMarkup(typeof rarityText==='function'?rarityText(rawRarity):rawRarity,gid):'';
  const rarityChip=rarityHtml?`<span class="dkf-chip dkf-rarity">${rarityHtml}</span>`:'';
  const items=[seriesChip,numChip,rarityChip,twJpInferred(c)||twNumberUnconfirmed(c)?listingBadge(c):''].filter(Boolean); // 下方「版本與資料來源」預設收合，這個提醒要直接看得到
  return items.length?`<div class="detail-key-facts">${items.join('')}</div>`:'';
}
// 詳細頁的收藏按鈕：開關是卡名右側的寶箱鈕（和卡牆同一個開關），下方留願望單與收藏後的張數、品況、備註。
function renderDetailCollect(){
  const slot=document.querySelector('#detail [data-detail-collect]');if(!slot)return;
  const key=slot.dataset.detailCollect,quantity=watchQuantity(key),wished=isWish(key),focused=slot.contains(document.activeElement)?document.activeElement.dataset.collectAct:'';
  const head=document.querySelector('#detail [data-head-collect]'),held=typeof heldOtherRelease==='function'&&heldOtherRelease(key,detailCard);
  if(held){
    if(head){head.disabled=true;head.setAttribute('aria-pressed','false');head.title='';head.innerHTML=`<span class="detail-head-collect-text">${e(quantity?t('已收藏別的版本'):t('願望單是別的版本'))}</span>`}
    // 沒記下印刷編號的收藏要能在這裡指定；讀不到收錄時不給換，免得換錯
    const pick=activeDetailPrintingId&&!held.unknown?`<button type="button" class="detail-wish" data-held-pick>${held.meta.printingId?t('改收藏目前顯示的印刷版本'):t('確認為目前顯示的印刷版本')}</button>`:'';
    slot.innerHTML=`<p class="dqs-hint">${e(heldReleaseText(key,held))}</p>${held.saved?`<button type="button" data-held-open>${t('看收藏的版本')}</button>`:`<p class="dqs-hint">${t('要移除請到「我的收藏」。')}</p>`}${pick}`;
    slot.oninput=slot.onchange=null;slot.onclick=event=>{if(event.target.closest('[data-held-pick]')){const card=detailCard;if(switchCollectionPrinting(key,card)){pinCard(key,card);renderDetailCollect();document.querySelector('#detail [data-detail-collect] button')?.focus()}}else if(event.target.closest('[data-held-open]'))openCard(key,{keepPosition:true,region:held.saved.region,printingId:String(held.saved.id)})};
    const mine=document.querySelector('#detail [data-my-price]');if(mine){mine.innerHTML='';mine.oninput=null}
    return;
  }
  // 看得到的字就是按鈕名稱（不另設 aria-label，免得唸出來和畫面不同），收藏狀態靠 aria-pressed
  if(head){head.disabled=false;head.setAttribute('aria-pressed',quantity?'true':'false');head.removeAttribute('aria-label');head.title=quantity?t('已收藏，按一下取消'):t('加入收藏');head.innerHTML=`<span class="detail-head-collect-text">${e(quantity?t('已收藏'):t('點我加入收藏'))}</span>`;head.onclick=()=>{pinCard(key,detailCard);toggleFavorite(key)}}
  const wishBtn=`<button type="button" class="detail-wish" data-collect-act="wish" aria-pressed="${wished?'true':'false'}"${wished?` title="${e(t('在願望單，按一下移除'))}"`:''}>${wished?t('在願望單'):t('加入願望單')}</button>`;
  const savedMeta=watchlistMeta[key]||{};
  const canSwitchPrinting=quantity>0&&detailCard&&cardGameId(detailCard)==='yugioh'&&activeDetailPrintingId&&(savedMeta.printingUnconfirmed||String(savedMeta.printingId||'')!==String(activeDetailPrintingId));
  const switchBtn=canSwitchPrinting?`<button type="button" class="detail-wish" data-collect-act="switch-printing">${savedMeta.printingUnconfirmed?t('確認為目前顯示的印刷版本'):t('改收藏目前顯示的印刷版本')}</button>`:'';
  slot.innerHTML=wishBtn+switchBtn;
  if(quantity)slot.innerHTML+=collectionEditorHtml(key);
  slot.oninput=event=>{if(event.target.dataset?.collField)onCollectionField(event.target,key)};
  const mine=document.querySelector('#detail [data-my-price]');
  if(mine?.dataset.myPrice===key){mine.innerHTML=myPriceHtml(key);mine.oninput=slot.oninput}
  slot.onchange=event=>{const pick=event.target.dataset?.collPick;if(pick&&event.target.value)chooseCollectionVersion(pick,event.target.value);const printPick=event.target.dataset?.collPrintingPick;if(printPick&&event.target.value)confirmCollectionPrinting(printPick,event.target.value)};
  slot.onclick=event=>{const act=event.target.closest('[data-collect-act]')?.dataset.collectAct;if(act)pinCard(key,detailCard);if(act==='toggle')toggleFavorite(key);else if(act==='wish')toggleWish(key);else if(act==='switch-printing')switchCollectionPrinting(key,detailCard);else if(act==='trade-inc'||act==='trade-dec'){setTrade(key,tradeQuantity(key)+(act==='trade-inc'?1:-1));if(!inCollectionView())renderDetailCollect()}};
  if(focused)(slot.querySelector(`[data-collect-act="${focused}"]`)||slot.querySelector('[data-collect-act="wish"]'))?.focus();
}

// ── 詳細資料（ADR 0076）：有卡牆的頁面且 ≥1200px 是右側側板（panel）；其餘 ≥1000px 是置中大視窗（dialog）；<1000px 或矮視窗是全螢幕一頁（page） ──
const desktopQuery=typeof matchMedia==='function'?matchMedia('(min-width:1000px) and (min-height:501px)'):null; // 矮視窗（含 200% 縮放）用全螢幕（體檢 HCI-07）
const panelQuery=typeof matchMedia==='function'?matchMedia('(min-width:1200px) and (min-height:501px)'):null;
// body[data-side]（side-nav.js）只有遊戲頁、搜尋結果、我的收藏才有，也就是有卡牆可以並排的頁面
window.detailMode=()=>!desktopQuery?.matches?'page':panelQuery?.matches&&document.body?.dataset?.side?'panel':'dialog';
// 側板不鎖整頁，是旁邊的補充區塊（complementary）；置中視窗與全螢幕才是真的對話框（role=dialog＋aria-modal）
function syncDetailMode(){
  const modal=$('modal');if(!modal)return;
  const mode=window.detailMode(),panel=mode==='panel';modal.dataset.mode=mode;
  const dialog=modal.querySelector('.dialog');if(!dialog)return;
  dialog.setAttribute('role',panel?'complementary':'dialog');
  if(panel)dialog.removeAttribute('aria-modal');else dialog.setAttribute('aria-modal','true');
  // 視窗跨過斷點時同步更新背景主內容的 inert 狀態
  modal.syncDialogFocus?.();
  // 側板變成視窗時，焦點若還在剛鎖住的背景，移進視窗
  if(modal.classList.contains('open')&&document.activeElement?.closest?.('[inert]'))$('close')?.focus();
}
for(const query of [desktopQuery,panelQuery])query?.addEventListener?.('change',syncDetailMode);
if(typeof MutationObserver==='function'&&document.body)new MutationObserver(syncDetailMode).observe(document.body,{attributes:true,attributeFilter:['data-side']});
const detailTile=id=>{const hit=[...document.querySelectorAll('#cards .card-open-hit')].find(item=>item.dataset.cardOpen===String(id));return hit?.closest('.card')||hit||null};
// 側板開關會讓卡牆變窄（6→4 欄）、卡換行：改變前後量同一張卡的位置，把差距捲回去，使用者正在看的那張不會跳走。
function holdPlace(id,change){
  const tile=id==null?null:detailTile(id),rect=tile?.getBoundingClientRect(),visible=Boolean(rect&&rect.bottom>0&&rect.top<window.innerHeight),before=visible?rect.top:0;
  change();
  if(visible&&tile.isConnected){const delta=tile.getBoundingClientRect().top-before;if(Math.abs(delta)>1)window.scrollBy({top:delta,behavior:'instant'})}
}
// 卡牆上標出現在開著的那張（aria-current）；上一張／下一張的位置與可用狀態跟著卡牆走
function syncWall(){
  const active=activeDetailCardId==null?'':String(activeDetailCardId);
  document.querySelectorAll('#cards .card-open-hit').forEach(hit=>{if(active&&hit.dataset.cardOpen===active)hit.setAttribute('aria-current','true');else hit.removeAttribute('aria-current')});
  const rows=detailStepRows(),index=active?rows.findIndex(card=>stepCardId(card)===active):-1,position=$('detailPos'),jump=document.querySelector('#modal [data-detail-jump]');
  if(position)position.textContent=index>=0?`${index+1} / ${rows.length}`:'';
  document.querySelectorAll('#modal [data-card-step]').forEach(button=>{button.disabled=button.hidden=!(index>=0&&rows.length>1)});/* 沒有卡牆可翻（分享連結、推薦列開的卡）就不顯示兩顆按不了的淡箭頭 */
  if(jump)jump.disabled=!$('detailPriceTitle');
}
// 唯一的關閉入口（Esc、關閉鈕、返回、站內連結都走這裡）：作廢還在路上的請求，關閉前後同樣守住卡牆的位置
window.closeCardDetail=function(){
  // 放大卡圖、異圖展示都開在詳細頁上面；詳細頁關掉（返回鍵、換頁）時一起關，否則它們留在畫面上、背後還被 inert 鎖住。
  if($('cardZoom')?.classList.contains('open'))closeCardZoom();
  if($('stripShowcase')?.classList.contains('open'))closeStripShowcase({restoreFocus:false});
  holdPlace(activeDetailCardId,()=>{$('modal').classList.remove('open')});
  detailRequestVersion++;activeDetailCardId=null;syncWall();syncModalBgArt('');
};
function jumpToPrice(){
  const title=$('detailPriceTitle');if(!title)return;
  title.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches||document.documentElement.hasAttribute('data-cs-paused')?'auto':'smooth'});
  title.focus({preventScroll:true});
}
// 方向鍵換卡：側板常駐，所以只有焦點在側板、卡牆或沒有焦點時才換；搜尋框、側欄、工具列、選單、滑桿、捲動表格與對話框的方向鍵是它們自己的。
function canStepWithKey(event){
  const target=event.target;
  if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return false;
  if(document.querySelector?.('dialog[open]'))return false;
  if(target?.closest?.('input,select,textarea,[contenteditable="true"],[contenteditable=""],[role="combobox"],[role="listbox"],[role="slider"],[role="tab"],[role="radio"],[role="menu"],.ptl-table,.version-prices,[role="region"]'))return false;
  if(window.detailMode()!=='panel')return true;
  return !target||target===document.body||target===document.documentElement||Boolean(target.closest?.('#modal,#cards'));
}
// 純函式：組裝詳細頁「複製卡名＋系列碼＋卡號」字串（匯出到 window 供單元測試）。
function formatCardCopyText(card,selectedPrinting,seriesRow){
  if(!card)return '';
  const zh=typeof zhParts==='function'?zhParts(card.nameZh).name:String(card.nameZh||'').trim();
  const orig=typeof original==='function'?original(card):String(card.nameJa||card.nameEn||card.nameKo||'').trim();
  const cardName=zh||printedEnglish(card)||orig||'';
  const rawSet=setCodeText(selectedPrinting?.localSetCode||(selectedPrinting?.metadata?.release?seriesRow?.id===selectedPrinting.seriesId&&seriesRow.officialCode:seriesRow?.officialCode||card.series?.officialCode)||'').trim();
  const number=String(selectedPrinting?.localCardNumber||(selectedPrinting?.metadata?.release?'':card.officialCardNumber)||'').trim();
  const setInNumber=rawSet&&number&&number.toUpperCase().startsWith(rawSet.toUpperCase());
  const code=setInNumber?'':rawSet;
  const rawRarity=selectedPrinting?.rarity||cardRarityRaw(card);
  const rarityCode=rarityInfo(rawRarity,cardGameId(card)).code;
  const rarity=rarityCode&&rarityCode!=='NONE'?rarityCode:'';
  return [cardName,code,number,rarity].filter(Boolean).join(' ');
}
window.formatCardCopyText=formatCardCopyText;
// 純函式：詳細頁副標（原名）；若與主標完全相同就回傳空字串，避免印出兩行一樣的卡名。
function detailSubname(card){
  if(!card)return '';
  if(card.__printing?.metadata?.release&&card.nameEn)return card.nameEn===wallName(card)?'':card.nameEn;
  const zh=typeof zhParts==='function'?zhParts(card.nameZh).name:String(card.nameZh||'').trim();
  const orig=String((typeof original==='function'?original(card):card.nameJa||card.nameEn||card.nameKo)||'').trim();
  const main=String((typeof name==='function'?name(card):zh||orig)||'').trim();
  if(!zh||!orig||orig===zh||orig===main)return '';
  return orig;
}
window.detailSubname=detailSubname;
const illustratorButtonMarkup=by=>{const artist=String(by||'').trim();return artist?`<button type="button" class="illustrator-link" data-illustrator-search="${e(artist)}">${e(artist)}</button>`:''};
// 純函式：渲染資料庫 metadata 中已有的卡片屬性（寶可夢 supertype/subtypes、遊戲王 type/race/attribute、繪師）。
function cardMetadataRows(card){
  const m=card?.metadata;if(!m||typeof m!=='object')return '';
  const rows=[];
  const supertype=String(m.supertype||'').trim(),subtypes=Array.isArray(m.subtypes)?m.subtypes.map(v=>String(v||'').trim()).filter(Boolean).join('、'):'';
  if(supertype)rows.push([t('類型'),subtypes?`${supertype}（${subtypes}）`:supertype]);
  else if(subtypes)rows.push([t('子類型'),subtypes]);
  const ygoType=String(m.type||'').trim(),ygoRace=String(m.race||'').trim(),ygoAttr=String(m.attribute||'').trim();
  if(ygoType)rows.push([t('種類'),ygoType]);
  if(ygoRace)rows.push([t('種族／分類'),ygoRace]);
  if(ygoAttr)rows.push([t('屬性'),ygoAttr]);
  const out=rows.map(([k,v])=>`<div><dt>${e(k)}</dt><dd>${e(v)}</dd></div>`);
  const illustrator=String(m.art?.illustrator||'').trim();
  if(illustrator)out.push(`<div><dt>${t('繪師')}</dt><dd>${illustratorButtonMarkup(illustrator)}</dd></div>`);
  return out.join('');
}
async function copyCardText(text,button){
  if(!text)return;
  let ok=false;
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);ok=true}}catch{}
  if(!ok){
    try{const ta=document.createElement('textarea');ta.value=text;ta.setAttribute('readonly','');ta.style.cssText='position:fixed;opacity:0;pointer-events:none';document.body.append(ta);ta.select();ok=document.execCommand('copy');ta.remove()}catch{}
  }
  if(ok){
    if(button){const orig=button.dataset.origLabel||button.textContent;button.dataset.origLabel=orig;button.textContent=t('已複製');clearTimeout(button._copyTimer);button._copyTimer=setTimeout(()=>{button.textContent=orig},2000)}
    const msg=t('已複製：{text}',{text});
    announceLive(msg);
    window.cardseekToast?.(msg);
  }else{
    announceLive(t('無法自動複製，請手動選取複製'));
  }
}
// 先畫卡牆已有的資料（卡名、卡號、稀有度、卡圖）；沒有對應的卡牆資料（網址直開、搜尋建議）就畫骨架
// 遊戲王：依印刷 ID 找，沒有 ID 時（收藏紀錄、鞋店排行）用地區＋系列＋稀有度或印製卡號，只有一個符合才算數
function printingFor(ps,options={}){
  const byId=options.printingId&&ps.find(p=>String(p.id??`${p.region||''}|${p.localSetCode||''}|${p.rarity||''}`)===String(options.printingId)||p.metadata?.release?.key===String(options.printingId));if(byId)return byId;
  if(/^jp-/.test(options.printingId||''))return null;// 指定了日版收錄卻找不到，不用別的條件猜
  const number=String(options.number||'').trim().split(/\s+/)[0].toUpperCase(),same=number?ps.filter(p=>String(p.localCardNumber||'').toUpperCase()===number):options.region&&options.seriesId&&options.rarity?ps.filter(p=>p.region===options.region&&p.seriesId===options.seriesId&&p.rarity===options.rarity):[];
  return same.length===1?same[0]:null;
}
function detailPreviewRow(id){return [...(currentCardRows||[]),...(typeof C!=='undefined'&&C?.cards||[])].find(card=>String(cardOpenId(card))===String(id)||String(card.id)===String(id))||null}
function detailPreviewMarkup(card){
  const printing=wallPrinting(card),ownRegion=String(printing?.region||card.region||card.printings?.[0]?.region||'').trim().toUpperCase(),sources=cardImageSourceCandidates(card,printing),url=sources[0]||image(card),imageOptions={...cardWatermarkOptions(card,url),rgb:cardRgbLetter(card),region:ownRegion,game:cardGameId(card)||'',fallbacks:cardFallbackItems(card,printing,[...sources,...(card.fallbackImageUrls||[])])},picture=resilientImage(url,wallName(card),t('這張卡尚未收錄可公開顯示的圖片'),imageOptions);
  return `<div class="detail detail-flow detail-preview" data-ip="${e(cardGameId(card))}"><div class="detail-visual"><div class="detail-visual-stage"><div class="detail-art">${picture}</div></div><div class="detail-position">${cardImageNote(url,imageOptions)}</div><h2>${e(wallName(card))}</h2><dl class="card-identity"><div><dt>${t('卡號')}</dt><dd>${e(cardNumberLabel(card))}${twJpInferred(card)?listingNote(card):''}</dd></div><div><dt>${t('稀有度')}</dt><dd>${cardRarityMarkup(card)}</dd></div></dl></div><div class="detail-flow-main"><div class="dsk dsk-flow" aria-busy="true"><span class="sr-only" role="status">${t('正在載入卡片資料…')}</span><div class="dsk-text" aria-hidden="true"><span class="dsk-line s"></span><span class="dsk-line m"></span><span class="dsk-line m"></span><span class="dsk-line s"></span></div></div></div></div>`;
}
const detailPainted=phase=>{syncWall();if(typeof CustomEvent==='function')document.dispatchEvent?.(new CustomEvent('cardscope:detail',{detail:{phase}}))};
// 置中大視窗左欄靜止背景層（ADR 0076）：留在 .dialog 內不隨 #detail 重建，雙小圖 crossfade 避免左右換卡閃爍
let modalBgUrl='',modalBgSlot=0,modalBgSeq=0;
function ensureModalBgLayer(){
  const dlg=$('modal')?.querySelector?.('.dialog');if(!dlg||typeof document.createElement!=='function')return null;
  let layer=dlg.querySelector('.modal-bg-layer');
  if(!layer){
    layer=document.createElement('div');layer.className='modal-bg-layer';layer.setAttribute('aria-hidden','true');
    layer.innerHTML='<div class="modal-bg-canvas"><div class="modal-bg-seigaiha"></div><div class="modal-bg-glow"><img class="modal-bg-glow-img" alt="" decoding="async" referrerpolicy="no-referrer"><img class="modal-bg-glow-img" alt="" decoding="async" referrerpolicy="no-referrer"></div></div>';
    dlg.insertBefore(layer,dlg.firstChild);
  }
  return layer;
}
function syncModalBgArt(rawUrl){
  const layer=ensureModalBgLayer();if(!layer)return;
  const imgs=layer.querySelectorAll('.modal-bg-glow-img');if(imgs.length<2)return;
  const url=rawUrl?(typeof displayImageUrl==='function'?displayImageUrl(rawUrl):rawUrl):'';
  if(!url){modalBgSeq++;modalBgUrl='';imgs.forEach(img=>img.classList.remove('is-active'));return}
  if(url===modalBgUrl)return;
  modalBgUrl=url;const seq=++modalBgSeq,nextSlot=1-modalBgSlot,nextImg=imgs[nextSlot],prevImg=imgs[modalBgSlot];
  const activate=()=>{if(seq!==modalBgSeq)return;nextImg.classList.add('is-active');prevImg.classList.remove('is-active');modalBgSlot=nextSlot};
  nextImg.onload=()=>{(nextImg.decode?nextImg.decode().catch(()=>{}):Promise.resolve()).then(activate)};
  nextImg.onerror=()=>{if(seq!==modalBgSeq)return;modalBgUrl='';imgs.forEach(img=>img.classList.remove('is-active'));nextImg.removeAttribute('src')};
  nextImg.src=url;
  if(nextImg.complete&&nextImg.naturalWidth>0)(nextImg.decode?nextImg.decode().catch(()=>{}):Promise.resolve()).then(activate);
}

function recImgUrl(item){
  const raw=typeof displayImageUrl==='function'?displayImageUrl(item?.imageUrl):item?.imageUrl;
  return raw&&/^(?:https?:\/\/|\/)/i.test(String(raw))?String(raw):'';
}
function stripShowcaseCssUrl(url){return String(url||'').replace(/["'()\\\r\n]/g,ch=>encodeURIComponent(ch))}
function stripShowcaseMarkup(list){
  const items=Array.isArray(list)?list.filter(Boolean):[];
  const by=items.find(x=>x.illustrator)?.illustrator||'';
  const titleText=by?t('整組展示：{by}',{by:e(by)}):t('整組展示');
  const bgLayers=items.map(item=>{
    const u=recImgUrl(item);
    return u?`<span class="strip-bg-layer" style="background-image:url(&quot;${e(stripShowcaseCssUrl(u))}&quot;)"></span>`:'<span class="strip-bg-layer is-empty"></span>';
  }).join('');
  const cardsHtml=items.map(item=>{
    const u=recImgUrl(item),r=rarityInfo(item.rarity,item.game).text||item.rarity||'',num=item.officialCardNumber||'',label=[name(item),r,num].filter(Boolean).join(' ');
    const hi=u&&providerHighResolutionSource(u)||'',media=u?`<img src="${e(hi||u)}"${hi?` data-fallback-src="${e(u)}"`:' data-img-error="swap-hidden"'} alt="" draggable="false"><span class="strip-card-missing" hidden>${t('圖片待補')}</span>`:`<span class="strip-card-missing">${t('圖片待補')}</span>`;
    return `<button type="button" class="strip-card${item.current?' is-current':''}" data-showcase-card="${e(item.id)}">${media}<span class="sr-only"> ${e(t('開啟{name}的卡片詳細資料',{name:label}))}</span></button>`;
  }).join('');
  const captionItems=items.map(item=>{
    const r=rarityMarkup(item.rarity,item.game),num=item.officialCardNumber?e(item.officialCardNumber):'';
    const meta=[r,num].filter(Boolean).join(' · ');
    return `<li><b>${e(name(item))}</b>${meta?` <span class="strip-cap-meta">${meta}</span>`:''}</li>`;
  }).join('');
  return `<h2 id="stripShowcaseTitle" class="sr-only">${titleText}</h2><button type="button" class="strip-showcase-close" aria-label="${e(t('關閉整組展示'))}" title="${e(t('關閉'))}">×</button><div class="strip-showcase-stage"><div class="strip-showcase-scroll" data-many="${items.length>3?'1':'0'}" data-count="${items.length}"><div class="strip-frame" style="--strip-count:${items.length}"><span class="strip-screw tl" aria-hidden="true"></span><span class="strip-screw tr" aria-hidden="true"></span><span class="strip-screw bl" aria-hidden="true"></span><span class="strip-screw br" aria-hidden="true"></span><div class="strip-backdrop" aria-hidden="true">${bgLayers}</div><div class="strip-vignette" aria-hidden="true"></div><div class="strip-cards">${cardsHtml}</div></div></div><div class="strip-showcase-caption"><ul class="strip-caption-cards">${captionItems}</ul>${by?`<p class="strip-caption-by">${t('畫家 {il}',{il:e(by)})}</p>`:''}</div><div class="strip-zoom-bar" role="toolbar" aria-label="${e(t('縮放整組卡圖'))}"><button type="button" data-strip-zoom="out" aria-label="${e(t('縮小'))}">－</button><span class="strip-zoom-label" data-strip-zoom-label aria-live="polite">${t('整組')}</span><button type="button" data-strip-zoom="in" aria-label="${e(t('放大'))}">＋</button><button type="button" data-strip-zoom="reset">${t('看整組')}</button></div><p class="strip-zoom-hint">${t('雙指可縮放、放大後可拖曳；點卡片開啟該卡')}</p></div>`;
}
// 整組展示縮放：預設整組塞滿畫面，雙指／按鈕／滾輪 1～4 倍，放大後拖曳。只縮放 .strip-cards，不縮模糊背景（手機每格重算模糊會卡）。
// 不做雙擊放大：單點卡片要直接開那張卡。
// shortcut: 手勢和 openCardZoom 各寫一份（openCardZoom 有原始碼比對測試），兩邊手勢要再加功能時抽成共用。
function attachStripZoom(overlay){
  const frame=overlay.querySelector('.strip-frame'),cards=overlay.querySelector('.strip-cards'),label=overlay.querySelector('[data-strip-zoom-label]');
  overlay.querySelectorAll('img[data-fallback-src]').forEach(img=>img.addEventListener('error',()=>{const low=img.dataset.fallbackSrc;img.removeAttribute('data-fallback-src');if(low&&img.src!==low){img.src=low;return}img.hidden=true;img.nextElementSibling?.removeAttribute('hidden')}));
  if(!frame||!cards)return null;
  const s={scale:1,x:0,y:0,pts:new Map(),g:null,moved:false,down:null},MAX=4,clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  const apply=()=>{const lx=cards.offsetWidth*(s.scale-1)/2,ly=cards.offsetHeight*(s.scale-1)/2;s.x=clamp(s.x,-lx,lx);s.y=clamp(s.y,-ly,ly);cards.style.transform=s.scale>1.001?`translate3d(${s.x.toFixed(1)}px,${s.y.toFixed(1)}px,0) scale(${s.scale.toFixed(3)})`:'';frame.classList.toggle('is-zoomed',s.scale>1.001);if(label)label.textContent=s.scale>1.001?`${Math.round(s.scale*100)}%`:t('整組')};
  const center=()=>{const r=frame.getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}};
  if(typeof ResizeObserver==='function')new ResizeObserver(apply).observe(frame);
  const zoomTo=(next,at)=>{next=clamp(next,1,MAX);const c=center(),p=at?{x:at.x-c.x,y:at.y-c.y}:{x:0,y:0},k=next/s.scale;s.x=p.x-(p.x-s.x)*k;s.y=p.y-(p.y-s.y)*k;s.scale=next;if(next===1){s.x=0;s.y=0}apply()};
  const step=dir=>zoomTo(dir>0?(s.scale<1.99?2:4):(s.scale>2.01?2:1));
  const begin=()=>{const p=[...s.pts.values()];s.g=p.length>=2?{pinch:true,d:Math.max(1,Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)),scale:s.scale,mid:{x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2},x:s.x,y:s.y}:p.length?{start:p[0],x:s.x,y:s.y}:null};
  frame.addEventListener('pointerdown',ev=>{if(ev.pointerType==='mouse'&&ev.button!==0)return;s.pts.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});if(s.pts.size===1){s.moved=false;s.down={x:ev.clientX,y:ev.clientY}}begin()});
  frame.addEventListener('pointermove',ev=>{if(!s.pts.has(ev.pointerId))return;s.pts.set(ev.pointerId,{x:ev.clientX,y:ev.clientY});const p=[...s.pts.values()],g=s.g;if(!g)return;
    if(g.pinch&&p.length>=2){s.moved=true;const mid={x:(p[0].x+p[1].x)/2,y:(p[0].y+p[1].y)/2},next=clamp(g.scale*Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y)/g.d,1,MAX),c=center(),a={x:g.mid.x-c.x,y:g.mid.y-c.y},k=next/g.scale;s.scale=next;s.x=a.x-(a.x-g.x)*k+(mid.x-g.mid.x);s.y=a.y-(a.y-g.y)*k+(mid.y-g.mid.y);apply();return}
    if(!g.pinch&&s.scale>1.001){const dx=p[0].x-g.start.x,dy=p[0].y-g.start.y;if(Math.hypot(dx,dy)>8)s.moved=true;s.x=g.x+dx;s.y=g.y+dy;apply()}});
  const end=ev=>{if(!s.pts.delete(ev.pointerId))return;if(s.scale<1.02&&!s.pts.size)zoomTo(1);begin()};
  ['pointerup','pointercancel','pointerleave'].forEach(type=>frame.addEventListener(type,end));
  // 拖曳或雙指縮放結束時不要順便開卡片或關視窗
  frame.addEventListener('click',ev=>{if(s.moved){ev.stopPropagation();ev.preventDefault();s.moved=false}},true);
  frame.addEventListener('wheel',ev=>{ev.preventDefault();zoomTo(s.scale*(ev.deltaY<0?1.25:.8),{x:ev.clientX,y:ev.clientY})},{passive:false});
  overlay.querySelector('[data-strip-zoom="in"]')?.addEventListener('click',()=>step(1));
  overlay.querySelector('[data-strip-zoom="out"]')?.addEventListener('click',()=>step(-1));
  overlay.querySelector('[data-strip-zoom="reset"]')?.addEventListener('click',()=>zoomTo(1));
  return{step,zoomTo,state:s};
}
let stripShowcaseOpener=null;
function closeStripShowcase(options={}){
  const overlay=$('stripShowcase');
  if(!overlay)return;
  setZoomModalInert(false);
  overlay.classList.remove('open');
  overlay.setAttribute('aria-hidden','true');
  document.body?.classList.remove('strip-showcase-open');
  overlay.syncDialogFocus?.();
  if(!window.installDialogFocus&&options.restoreFocus!==false)stripShowcaseOpener?.focus?.({preventScroll:true});
  stripShowcaseOpener=null;
}
function openStripShowcase(list,options={}){
  const items=Array.isArray(list)?list.filter(Boolean):[];
  if(items.filter(item=>Boolean(recImgUrl(item))).length<2)return null;
  stripShowcaseOpener=options.opener||document.activeElement||null;
  let overlay=$('stripShowcase');
  if(!overlay){
    overlay=document.createElement('div');
    overlay.id='stripShowcase';
    overlay.className='strip-showcase';
    overlay.setAttribute('role','dialog');
    overlay.setAttribute('aria-modal','true');
    overlay.setAttribute('aria-labelledby','stripShowcaseTitle');
    document.body.append(overlay);
    window.installDialogFocus?.(overlay,{initialFocus:()=>overlay.querySelector('.strip-showcase-close')});
  }
  overlay.dataset.count=String(items.length);
  overlay.innerHTML=stripShowcaseMarkup(items);
  void overlay.offsetWidth;
  overlay.classList.add('open');
  overlay.setAttribute('aria-hidden','false');
  document.body?.classList.add('strip-showcase-open');
  overlay.syncDialogFocus?.();
  setZoomModalInert(true);
  const zoom=attachStripZoom(overlay);
  overlay.querySelector('.strip-showcase-close')?.addEventListener('click',()=>closeStripShowcase());
  overlay.onclick=event=>{
    if(event.target===overlay||event.target?.classList?.contains('strip-showcase-stage')||event.target?.classList?.contains('strip-showcase-scroll')){closeStripShowcase();return}
    const cardBtn=event.target?.closest?.('[data-showcase-card]');
    if(cardBtn){const cardId=cardBtn.dataset.showcaseCard;closeStripShowcase({restoreFocus:false});if(cardId)window.openCard?.(cardId)}
  };
  overlay.onkeydown=event=>{if(event.key==='Escape'){event.preventDefault();closeStripShowcase();return}if(event.key==='+'||event.key==='='){event.preventDefault();zoom?.step(1)}else if(event.key==='-'||event.key==='_'){event.preventDefault();zoom?.step(-1)}};
  if(!window.installDialogFocus)overlay.querySelector('.strip-showcase-close')?.focus();
  return overlay;
}

// 同一張英文卡的其他版本（ADR 0075）：蓋章、特殊閃、大尺寸、牌組重印。只在看美版時出現；價格是那個版本自己的，不進主價格、收藏總值與面交計算機。
const OTHER_VERSIONS_SHOWN=4;
function otherVersionName(kind){
  return {'prize-pack':t('比賽獎勵包蓋章版'),league:t('聯盟活動版'),championship:t('錦標賽版'),prerelease:t('售前賽蓋章版'),'worlds-deck':t('世界賽牌組重印版'),deck:t('牌組限定版'),'battle-academy':t('Battle Academy 牌組版'),blister:t('吊卡包限定版'),professor:t('教授計畫版'),'southeast-asia':t('東南亞活動版'),store:t('店家限定版'),'set-stamp':t('蓋章版'),foil:t('特殊閃卡版'),jumbo:t('大尺寸卡'),staff:t('工作人員版')}[kind]||t('活動特典版');
}
// TCGplayer 的標示：常見的翻譯，活動、店家和選手名照原文
function otherVersionNote(note){
  const known={Staff:t('工作人員版'),Winner:t('優勝'),Champion:t('冠軍'),Finalist:t('亞軍'),'Semi-Finalist':t('四強'),'Semi Finalist':t('四強'),'Quarter-Finalist':t('八強'),'Quarter Finalist':t('八強'),'Cosmos Holo':t('宇宙閃（Cosmos Holo）'),'Cracked Ice Holo':t('碎冰閃（Cracked Ice Holo）'),'Non-Holo':t('無閃'),'Reverse Holo':finishLabel('reverse')};
  const topWords={sixteen:'16','thirty-two':'32',eight:'8',four:'4'};
  const rank=text=>{
    const place=text.match(/^([1-4])(?:st|nd|rd|th) Place$/);if(place)return t('第 {n} 名',{n:place[1]});
    const top=text.match(/^Top (\d+|Sixteen|Thirty-Two|Eight|Four)$/i);if(top)return t('前 {n} 強',{n:topWords[top[1].toLowerCase()]||top[1]});
    return Object.hasOwn(known,text)?known[text]:null;
  };
  return String(note||'').split(' · ').map(part=>{
    const direct=rank(part);if(direct!==null)return direct;
    const dated=part.match(/^(\d{4}) (.+)$/);if(dated){const r=rank(dated[2]);if(r!==null)return `${dated[1]} ${r}`;}
    return part;
  }).join(' · ');
}
function otherVersionsMarkup(printing,cardName=''){
  const top=v=>Math.max(0,...Object.values(v.usd||{}).map(Number)),list=(printing?.otherVersions||[]).filter(v=>Number.isInteger(v?.productId)).sort((a,b)=>top(b)-top(a));
  if(!list.length||printing.metadata?.release)return '';// 這一段是 TCGplayer 美國價，日版收錄不列
  const rows=list.map(v=>{
    const label=otherVersionName(v.kind),note=otherVersionNote(v.note),full=[label,note].filter(Boolean).join(' · '),zoomLabel=[cardName,full].filter(Boolean).join(' · '),img=size=>`https://product-images.tcgplayer.com/fit-in/${size}x${size}/${v.productId}.jpg`,prices=Object.entries(v.usd||{}).filter(([,usd])=>Number(usd)>0);
    const art=v.image?`<button type="button" class="ov-art" data-version-zoom="${e(img(1000))}" data-version-label="${e(zoomLabel)}"><img data-src="${e(img(200))}" alt="" loading="lazy" width="72" height="101" data-img-error="swap-hidden"><span class="ov-missing" hidden>${t('圖片待補')}</span><span class="sr-only"> ${e(t('放大{name}',{name:zoomLabel}))}</span></button>`:`<span class="ov-art"><span class="ov-missing">${t('圖片待補')}</span></span>`;
    const price=prices.map(([finish,usd])=>`<span class="ov-price">${prices.length>1?`${e(finishLabel(finish.toLowerCase().replace(/ /g,'-')))} `:''}<span class="nowrap">US$${Number(usd).toFixed(2)}</span><span data-version-usd="${Number(usd)}"></span></span>`).join('');
    return `<li>${art}<div class="ov-text"><b>${e(label)}</b>${note?`<span class="ov-note">${e(note)}</span>`:''}${price?`${price}<small>${keepDate(e(t('{date} 更新',{date:String(v.pricedOn||'').slice(5)})))}</small>`:`<small>${v.pricedOn?t('參考價已過期（超過 14 天）'):t('目前沒有價格紀錄')}</small>`}</div></li>`;
  }),ul=items=>`<ul class="ov-list">${items.join('')}</ul>`,rest=rows.length-OTHER_VERSIONS_SHOWN;
  return `<section class="detail-versions" aria-labelledby="otherVersionsTitle"><h3 id="otherVersionsTitle">${t('這張卡的其他版本')} <span class="ov-count">${rows.length}</span></h3><p class="ov-why"><span>${t('卡號和卡名相同，蓋章、閃卡或尺寸不同。')}</span> <span>${t('價格是 TCGplayer 美國市價，不算進主價格和收藏總值。')}</span></p>${ul(rows.slice(0,OTHER_VERSIONS_SHOWN))}${rest>0?`<details class="snk-more"><summary>${e(t('其餘 {n} 個版本',{n:rest}))}</summary>${ul(rows.slice(OTHER_VERSIONS_SHOWN))}</details>`:''}</section>`;
}
function mountOtherVersions(box,stale){
  const host=box.querySelector('.detail-versions');if(!host)return;
  window.loadWhenNear?.(host);
  host.querySelectorAll('[data-version-zoom]').forEach(button=>{button.addEventListener('click',()=>openCardZoom([button.dataset.versionZoom],button.dataset.versionLabel));button.querySelector('img').addEventListener('error',()=>{button.disabled=true})});
  if(typeof I18N!=='undefined'&&I18N.lang==='en')return;// 英文介面本來就用美元
  // 匯率可能還沒讀到：先顯示美元，讀到再補換算；換算後不到 NT$1 就只留美元
  Promise.resolve(loadJpyRate()).then(()=>{if(stale()||!usdRate)return;host.querySelectorAll('[data-version-usd]').forEach(slot=>{const twd=Number(slot.dataset.versionUsd)*usdRate;if(twd>=1)slot.innerHTML=` · <span class="nowrap">${e(t('約 {amount}',{amount:localPrice(twd)}))}</span>`})});
}

// 「你可能有興趣」：詳情畫好後另外查 /api/cards/:id/related，依連圖、上下張、其他連圖、對卡、同稀有度、同卡其他版本分區顯示；全部為空或失敗時不畫。
async function mountRelatedCards(box,id,stale,ctx={}){
  try{
    const response=await fetch('/api/cards/'+encodeURIComponent(id)+'/related');if(!response.ok||stale())return;
    const body=await response.json();if(stale())return;
    const host=box.querySelector('.detail-flow-main');if(!host)return;
    const items=Array.isArray(body?.data)?body.data:[],meta=body?.meta||{};
    const stripItems=items.filter(x=>x?.reason==='strip');
    const otherMap=new Map();
    for(const item of items)if(item?.reason==='set-strip'){const k=item.strip??0;const list=otherMap.get(k)||[];list.push(item);otherMap.set(k,list)}
    const otherStrips=[...otherMap.entries()].sort((a,b)=>a[0]-b[0]).map(([,list])=>list).filter(list=>list.length>=2);
    const groupItems=items.filter(x=>x?.reason==='group');
    const sameRarityItems=items.filter(x=>x?.reason==='same-rarity');
    const sameNameItems=items.filter(x=>x?.reason==='same-name');
    const prev=meta.prev||null,next=meta.next||null;
    host.querySelector('.detail-related')?.remove();
    if(!prev&&!next&&!stripItems.length&&!otherStrips.length&&!groupItems.length&&!sameRarityItems.length&&!sameNameItems.length)return;
    const recHref=item=>e(window.cardHref?.(item.game,item.id)||'#');
    const recImg=(item,w)=>{
      const h=Math.round(w*1.396),safeUrl=recImgUrl(item),alt=[name(item),item.rarity,item.officialCardNumber].filter(Boolean).join(' ');
      if(!safeUrl)return `<span class="rec-art-missing">${t('圖片待補')}</span>`;
      return `<img data-src="${e(safeUrl)}" alt="${e(alt)}" loading="lazy" width="${w}" height="${h}" data-img-error="swap-hidden"><span class="rec-art-missing" hidden>${t('圖片待補')}</span>`;
    };
    const showcaseStrips=[];
    const showcaseBtn=list=>{
      if(list.filter(item=>Boolean(recImgUrl(item))).length<2)return '';
      const idx=showcaseStrips.push(list)-1;
      return `<button type="button" class="strip-showcase-btn" data-strip-showcase="${idx}">${t('整組展示')}</button>`;
    };
    const renderStrip=(list,imgW)=>`<div class="art-strip">${list.map(item=>{
      const r=rarityMarkup(item.rarity,item.game),rPlain=rarityInfo(item.rarity,item.game).text||item.rarity||'',num=item.officialCardNumber?e(item.officialCardNumber):'',fullCap=[name(item),rPlain,item.officialCardNumber].filter(Boolean).join(' '),cap=`<span class="cap"${item.current?` data-here-label="${e(t('這張'))}"`:''} title="${e(fullCap)}"><b>${e(name(item))}</b>${r?' '+r:''}${num?' '+num:''}</span>`;
      if(item.current)return `<div class="rec-strip-item here" aria-current="page">${recImg(item,imgW)}${cap}</div>`;
      return `<a class="rec-strip-item" href="${recHref(item)}" data-do="openCard" data-arg="${e(item.id)}">${recImg(item,imgW)}${cap}</a>`;
    }).join('')}</div>`;
    const renderShelf=list=>`<div class="shelf">${list.map(item=>{
      const r=rarityMarkup(item.rarity,item.game),num=item.officialCardNumber?e(item.officialCardNumber):'',sub=[r,num].filter(Boolean).join(' · ');
      return `<a href="${recHref(item)}" data-do="openCard" data-arg="${e(item.id)}">${recImg(item,140)}<span class="cap">${e(name(item))}${sub?`<small>${sub}</small>`:''}</span></a>`;
    }).join('')}</div>`;
    const block=(titleHtml,whyHtml,innerHtml,actionHtml='')=>`<div class="rec-block"><div class="rec-head${actionHtml?' has-action':''}">${actionHtml?`<div class="rec-head-main"><h3>${titleHtml}</h3>${whyHtml?`<p class="rec-why">${whyHtml}</p>`:''}</div>${actionHtml}`:`<h3>${titleHtml}</h3>${whyHtml?`<p class="rec-why">${whyHtml}</p>`:''}`}</div>${innerHtml}</div>`;
    const parts=[];
    if(stripItems.length){
      const by=stripItems.find(x=>x.illustrator)?.illustrator||'';
      const why=by?t('畫家 {by} · {n} 張',{by:illustratorButtonMarkup(by),n:stripItems.length}):t('{n} 張',{n:stripItems.length});
      parts.push(block(t('同一組插畫'),why,renderStrip(stripItems,220),showcaseBtn(stripItems)));
    }
    if(prev||next){
      const navItem=(item,dir)=>{
        // 箭頭與數字間改用不換行空白，避免窄欄在箭頭和卡號之間斷行
        const r=rarityMarkup(item.rarity,item.game),num=item.officialCardNumber?e(item.officialCardNumber):'',rawLabel=dir==='prev'?(num?t('← 上一張 {num}',{num}):t('← 上一張')):(num?t('下一張 {num} →',{num}):t('下一張 →')),label=rawLabel.replace(/←\s+/g,'←\u00A0').replace(/\s+→/g,'\u00A0→').replace(/\s+(?=\S+(?:\u00A0→)?$)/g,'\u00A0'),text=`<span><small>${label}</small><b>${e(name(item))}${r?' '+r:''}</b></span>`;
        return `<a class="recs-nav-${dir}" href="${recHref(item)}" data-do="openCard" data-arg="${e(item.id)}">${dir==='prev'?recImg(item,40)+text:text+recImg(item,40)}</a>`;
      };
      parts.push(`<p class="rec-why recs-nav-cap">${t('同系列上下張')}</p><nav class="recs-nav" aria-label="${e(t('同系列上下張'))}">${prev?navItem(prev,'prev'):''}${next?navItem(next,'next'):''}</nav>`);
    }
    if(otherStrips.length){
      parts.push(block(otherStrips.length===1?t('這套還有1組插畫'):t('這套還有{n}組插畫',{n:otherStrips.length}),t('同一套裡其他畫家的連圖插畫'),`<div class="strip-pair">${otherStrips.map(s=>{const il=s.find(x=>x.illustrator)?.illustrator||'',btn=showcaseBtn(s),foot=il||btn?`<div class="strip-pair-foot">${il?`<p class="strip-by">${t('畫家 {il}',{il:illustratorButtonMarkup(il)})}</p>`:''}${btn}</div>`:'';return `<div class="strip-pair-col">${renderStrip(s,76)}${foot}</div>`}).join('')}</div>`));
    }
    if(groupItems.length){
      const why=e([...new Set(groupItems.map(x=>x.groupLabel).filter(Boolean))].join('、'));
      parts.push(block(t('社群公認對卡'),why,renderShelf(groupItems)));
    }
    if(sameRarityItems.length){
      // 標題的稀有度要和下面列出的卡一致：後端挑的是這張卡所有版本裡最高的稀有度（可能不是目前顯示版本的稀有度），所以以列出的卡為準。系列名取不到（例如日版印刷沿用美版系列）就不寫系列字樣。
      const seriesLabel=ctx.seriesName||'',gid=ctx.card?cardGameId(ctx.card):sameRarityItems[0]?.game,rarityLabel=rarityInfo(sameRarityItems[0]?.rarity||ctx.rarity||'',gid).text||sameRarityItems[0]?.rarity||ctx.rarity||'';
      const why=seriesLabel?(rarityLabel?t('{series} 的其他 {rarity}',{series:e(seriesLabel),rarity:e(rarityLabel)}):t('{series} 的其他同稀有度卡片',{series:e(seriesLabel)})):(rarityLabel?t('其他 {rarity}',{rarity:e(rarityLabel)}):'');
      parts.push(block(t('同稀有度'),why,renderShelf(sameRarityItems)));
    }
    if(sameNameItems.length){
      const curName=ctx.card?name(ctx.card):name(sameNameItems[0]);
      parts.push(block(t('{name} 的其他版本',{name:e(curName)}),t('同一套裡的不同稀有度'),renderShelf(sameNameItems)));
    }
    const relatedHtml=`<section class="detail-related recs" aria-labelledby="detailRelatedTitle"><h2 class="recs-title" id="detailRelatedTitle" title="${e(t('依這張卡的系列、稀有度、畫家與進化關係挑出來的，不是廣告。'))}">${t('你可能有興趣')}</h2>${parts.join('')}</section>`;
    const priceSec=host.querySelector('.detail-versions')||host.querySelector('#detailPrice');
    if(priceSec&&typeof priceSec.insertAdjacentHTML==='function')priceSec.insertAdjacentHTML('afterend',relatedHtml);
    else host.insertAdjacentHTML('beforeend',relatedHtml);
    const rel=host.querySelector('.detail-related');
    window.loadWhenNear?.(rel);
    if(rel&&ctx.relatedScroll)rel.scrollTop=ctx.relatedScroll;
    rel?.querySelectorAll?.('[data-strip-showcase]').forEach(btn=>{
      btn.addEventListener('click',()=>{
        const list=showcaseStrips[Number(btn.dataset.stripShowcase)];
        if(list?.length)openStripShowcase(list,{opener:btn});
      });
    });
  }catch{}
}

// 三段畫：①點下去立刻畫卡牆已有的資料；②卡片 API 回來後補上版本、系列、卡面文字（價格區塊標 aria-busy）；③市場資料回來後只填價格區塊。每一段回來都先確認還是現在要看的那張卡（stale），不是就丟掉。
// 只有真的讀不到資料才說「連線失敗」；畫面程式出錯（也常是 TypeError）照實寫出來，回報時才分得出是哪一種
function detailFailText(error){return error?.network||error?.name==='AbortError'?t('連線失敗，請稍後再試'):t('卡片資料載入失敗：{msg}',{msg:error?.message||error?.name||t('未知錯誤')})}
// 日版收錄的價格：行情資料只認得卡片 ID，混著美版和別次收錄，所以整段不讀；只留鞋店裡對得準是這一次收錄的價格。收錄讀不到就不放任何金額，給重試。
async function paintReleasePrice(box,id,card,stale,needsPick,retry){
  const slot=box.querySelector('[data-price-headline]'),body=box.querySelector('[data-price-body]'),down=card.jpWall==='unavailable';
  const paint=html=>{slot.innerHTML=html;slot.removeAttribute('aria-busy');const again=slot.querySelector('[data-detail-price-retry]');if(again)again.onclick=retry};
  body.innerHTML=down?'':`<p class="meta">${t('這裡只放這次收錄自己的價格，不放美版或其他收錄的行情。')}</p>`;body.removeAttribute('aria-busy');
  if(down)paint(`<p class="dhp-empty" role="status">${t('日版收錄資料暫時讀不到，先不顯示價格。')}</p><button type="button" class="notice-retry" data-detail-price-retry>${t('重試')}</button>`);
  else if(needsPick)paint(detailHeadlineMarkup({needsVersionPick:true}));
  else try{
    const shop=await fillSnkrdunkPrice(box,card.__printing.cardId||id,card,'JP',stale);if(stale())return;
    paint(shop?detailHeadlineMarkup({shop,viewingRegion:'JP',viewingRegionName:rn('JP','yugioh')}):`<p class="dhp-empty">${t('目前沒有這次收錄的成交行情')}</p>`);
  }catch{if(stale())return;paint(detailHeadlineMarkup({retry:true}))}
  detailPainted('price');
}
// 從網址直接開卡時，卡片可能比目錄早到，那時還不知道有沒有日版收錄。目錄到了才發現開著的卡是舊格式，就重開一次（index.html 換目錄時呼叫）。
let reopenOldCard=null;
window.catalogChanged=()=>{if(reopenOldCard&&jpWallListed())reopenOldCard()};
openCard=async function(id,options={}){
  // A slower earlier answer must not paint over the card clicked last (and leave the URL, position and shown card disagreeing).
  const version=++detailRequestVersion,stale=()=>version!==detailRequestVersion,box=$('detail'),refocusTop=Boolean(options.keepPosition&&document.activeElement?.closest?.('#detail .detail-ver-switch')),refocus=Boolean(options.keepPosition&&document.activeElement?.closest?.('#detail [data-version-card]'));
  if(!options.keepPosition){activeDetailCardId=id;if(window.detailMode()!=='dialog'||!$('modal').classList.contains('open'))detailReturnCardId=id}if(!options.keepPosition)detailTitleInfo=null;
  if(!$('modal').classList.contains('open'))holdPlace(id,()=>$('modal').classList.add('open'));
  // 開著的還是開放前的舊格式、目錄已經有日版收錄：舊價格、走勢、明細和複製內容在重讀前就整個拿掉，讀完再回到原本的捲動位置
  const dialog=$('modal')?.querySelector?.('.dialog'),scrolled=()=>({dialog:dialog?.scrollTop||0,box:box.scrollTop||0,visual:box.querySelector('.detail-visual')?.scrollTop||0,related:box.querySelector('.detail-related')?.scrollTop||0}),outdated=options.keepPosition&&reopenOldCard&&jpWallListed()?scrolled():null;
  if(outdated){box.removeAttribute('aria-busy');detailCard=null;box.innerHTML=typeof detailSkeleton==='function'?detailSkeleton():t('正在載入…');detailPainted('preview')}
  // 換版本時保留目前內容、只標記忙碌（變淡），不閃回骨架；新內容換上或失敗時拿掉
  else if(options.keepPosition&&box.querySelector('.detail'))box.setAttribute('aria-busy','true');
  else{box.removeAttribute('aria-busy');const found=detailPreviewRow(id),print=found&&cardGameId(found)==='yugioh'?printingFor(found.printings||[],options):null,row=print?{...found,__printing:print}:options.printingId&&(/^jp-/.test(options.printingId)||found?.printings?.some(p=>p.metadata?.release))?null:found,pu=row?(cardImageSourceCandidates(row,wallPrinting(row))[0]||image(row)):'';syncModalBgArt(pu);box.innerHTML=row?detailPreviewMarkup(row):typeof detailSkeleton==='function'?detailSkeleton():t('正在載入…');detailPainted('preview')}
  try{
    // 手機網路偶爾斷一下：卡片資料讀不到（連不上或回應不是 JSON）就隔一下再試一次；兩次都失敗才算連線失敗
    const fromRelease=isJpReleaseId(options.printingId)||/^yugioh-jp-/.test(options.seriesId||'')||(detailPreviewRow(id)?.printings||[]).some(releaseOf),cardUrl='/api/cards/'+encodeURIComponent(id)+'?jpwall=1&open=1',getCard=async()=>{
      const got=await fetchCard(cardUrl,fromRelease);
      // 目錄還沒到，分不出這份舊格式是還沒開放、還是瀏覽器留著的舊資料：等目錄到了再畫，不先放出可能過期的價格
      if(window.catalogLoad!=='loading'||!got[0].ok||cardGameId(got[1].data)!=='yugioh'||got[1].data.jpWall)return got;
      await window.catalogTask;return jpWallListed()&&!stale()?fetchCard(cardUrl,true):got;
    };
    const [cr,cb]=await getCard().catch(()=>stale()?[]:new Promise(resolve=>setTimeout(resolve,800)).then(getCard)).catch(error=>{error.network=true;throw error});
    if(stale())return;
    if(!cr.ok)throw Error(cb.error);
    const c=cb.data;
    // 從「我的收藏」打開有日版收錄的卡：回到當時存的那一次收錄，不看畫面順序
    const asked=options;reopenOldCard=cardGameId(c)==='yugioh'&&!c.jpWall?()=>{if(!stale())openCard(id,{...asked,keepPosition:true})}:null;
    const jpWall=cardGameId(c)==='yugioh'&&c.jpWall||'',savedMeta=jpWall&&!options.printingId&&inCollectionView()&&watchlistMeta[id]||null,savedState=savedMeta&&ygoPrintingState(c,savedMeta);
    if(savedState?.hit)options={...options,printingId:String(savedState.hit.id)};else if(savedMeta?.printingId)options={...options,printingId:String(savedMeta.printingId)};
    const pickSaved=Boolean(savedState?.unconfirmed&&!savedMeta.printingId);
    // 多地區共用同一個卡片 ID 時，依來源地區選中對應版本（不再把亞洲版強制改回台版）；遊戲王亦支援點選單一印刷版本（options.printingId）。
    const ps=c.printings||[],gid=cardGameId(c),reqRegion=options.region&&!/^all$/i.test(String(options.region))?String(options.region).toUpperCase():'',wantedPrinting=printingFor(ps,gid==='yugioh'?options:{printingId:options.printingId}),explicitPrinting=Boolean(gid==='yugioh'?wantedPrinting:options.printingId)||ps.length<=1;
    const ref=ps.find(p=>p.region==='JP')||ps.find(p=>p.region==='TW')||ps.find(p=>p.region==='US')||ps.find(p=>p.region==='KR')||ps[0];
    const selectedPrinting=wantedPrinting||(reqRegion&&ps.find(p=>p.region===reqRegion&&p.cardId&&String(p.cardId)===String(id)))||ps.find(p=>p.cardId&&String(p.cardId)===String(id))||(reqRegion&&ps.find(p=>p.region===reqRegion))||ps.find(p=>c.referencePrintingId&&String(p.id??p.cardId)===String(c.referencePrintingId))||ps.find(p=>p.region===c.region&&p.language===c.language)||ref;
    // 指定的日版收錄找不到（還沒讀到、開關關了、資料改了）：照實說，不換成別版
    const lostRelease=pickSaved||gid==='yugioh'&&!wantedPrinting&&(jpWall?Boolean(options.printingId):/^jp-/.test(options.printingId||''));
    if(gid==='yugioh')c.__printing=lostRelease?{region:pickSaved&&savedMeta.region||'JP',metadata:{release:{}}}:selectedPrinting;activeDetailPrintingId=lostRelease?String(options.printingId||''):gid==='yugioh'&&explicitPrinting&&ps.length>1&&selectedPrinting?.id!=null?String(selectedPrinting.id):'';
    const printingKeyOf=p=>String(p?.id??`${p?.region||''}|${p?.localSetCode||''}|${p?.rarity||''}`);
    const versionRow=p=>{const diff=[];if(!lostRelease&&ref&&p!==ref&&p.localCardNumber&&p.localCardNumber!==ref.localCardNumber)diff.push(t('卡號不同'));if(!lostRelease&&ref&&p!==ref&&p.rarity&&ref.rarity&&p.rarity!==ref.rarity)diff.push(t('稀有度不同'));const isCurrent=!lostRelease&&p===selectedPrinting&&(gid!=='yugioh'||explicitPrinting),switchable=!isCurrent&&(gid==='yugioh'||(p.cardId&&(String(p.cardId)!==String(selectedPrinting?.cardId)||p.region!==selectedPrinting?.region))),body=`<b>${e(rn(p.region,c.game))}</b>${isCurrent?`<span class="ver-seg"> · <span class="badge">${t('目前顯示')}</span></span>`:''}<span class="ver-seg"> · ${e(printingLanguage(p,gid))}</span><span class="ver-seg"> · ${e(setCodeText(p.localSetCode)||t('系列未標示'))}</span>${p.localCardNumber?`<span class="ver-seg"> · ${e(p.localCardNumber)}</span>`:''}<span class="ver-seg">${parallelLabel(p,gid)?` · <span class="badge">${e(parallelLabel(p,gid))}</span>`:''}</span><span class="ver-seg">${p.rarity?` · ${rarityMarkup(p.rarity,gid)}`:''}</span>${p.metadata?.variantName?`<span class="ver-seg"> · ${e(p.metadata.variantName)}</span>`:''}${ygoReleaseText(p)}${diff.length?`<br><span class="meta">${t('版本差異：{diff}',{diff:e(diff.join('、'))})}</span>`:''}${switchable?`<span class="sr-only">${t('，點擊查看此版本的卡圖')}</span>`:''}`;return switchable?`<button type="button" class="state version-switch" data-version-card="${e(p.cardId||id)}" data-version-region="${e(p.region||'')}" data-version-printing="${e(printingKeyOf(p))}">${body}</button>`:`<div class="state${isCurrent?' is-current':''}"${isCurrent?' aria-current="true"':''}>${body}</div>`},versions=versionOrder(ps).map(versionRow).join('');
    if(lostRelease){
      const held=heldOtherRelease(id,c),likely=pickSaved&&savedState.candidates.length<ps.length?savedState.candidates:null,title=pickSaved?t('還不確定你收藏的是哪一個版本'):t('找不到當時的收錄');detailCard=null;detailTitleInfo={name:wallName(c)};syncPageTitle();syncModalBgArt('');box.removeAttribute('aria-busy');
      box.innerHTML=`<div class="detail detail-flow" data-ip="yugioh"><div class="detail-visual"><div class="detail-visual-stage"><div class="detail-art">${missingImageMarkup(title)}</div></div></div><div class="detail-flow-main"><div class="detail-head"><h2>${e(wallName(c))}</h2></div><div class="detail-lost"><div class="state" role="status" data-lost-release><b>${title}</b><p>${pickSaved?t('這筆收藏沒有記下印刷編號，資料也對不出唯一的版本。請從下面點選你持有的那一張，再按「確認為目前顯示的印刷版本」。確認之前，收藏不會更動。'):t('收藏或網址記下的收錄現在讀不到，所以不顯示其他版本的圖片和價格。')}</p>${held?`<p>${e(heldReleaseText(id,held))}</p>`:''}${pickSaved?'':`<button type="button" class="notice-retry" data-detail-retry>${t('重試')}</button>`}</div><div class="dpanel-more-versions"><h3 class="dpanel-sub-title">${likely?t('符合的版本'):t('收錄版本')}</h3><div class="version-list">${likely?versionOrder(likely).map(versionRow).join(''):versions}</div></div></div>${likely?`<details class="dpanel dpanel-more"><summary>${t('其他版本')}</summary><div class="dpanel-more-versions"><div class="version-list">${versionOrder(ps.filter(p=>!likely.includes(p))).map(versionRow).join('')}</div></div></details>`:''}</div></div>`;
      const again=box.querySelector('[data-detail-retry]');if(again)again.onclick=()=>openCard(id,asked);
      box.querySelectorAll('[data-version-card]').forEach(button=>{button.onclick=()=>openCard(button.dataset.versionCard,{keepPosition:true,region:button.dataset.versionRegion,printingId:button.dataset.versionPrinting||''})});
      detailPainted('detail');return;
    }
    // 查價連結只帶正在看的這一次收錄，不借別次的卡號
    const release=selectedPrinting?.metadata?.release,shopCard=release?{...c,printings:[selectedPrinting]}:c;
    const detailImageSources=cardImageSourceCandidates(c,selectedPrinting),detailImageUrl=detailImageSources[0]||(ownArtOnly(c,selectedPrinting)?'':image(c)),zoomSources=detailImageSources.length||release?detailImageSources:borrowedArtSources(c,selectedPrinting),shownImageUrl=detailImageUrl||zoomSources[0]||'',zhPart=zhParts(c.nameZh),zhName=zhPart.name||t('中文名稱待補'),rarityCodes=new Set(),rarities=(release?[selectedPrinting.rarity]:[selectedPrinting?.rarity,c.rarity,...ps.map(p=>p.rarity)]).filter(Boolean).map(rarityText).filter(value=>{const key=rarityInfo(value,gid).code||value;if(rarityCodes.has(key))return false;rarityCodes.add(key);return true}).map(value=>rarityMarkup(value,gid,true)).join('、')||t('稀有度待補');
    const collectKey=[selectedPrinting?.cardId,id,c.id].filter(Boolean).map(String).find(key=>watchQuantity(key)>0||isWish(key))||String(selectedPrinting?.cardId||id),watermarkOptions=cardWatermarkOptions(c,detailImageUrl),zoomSourceAttribute=zoomSources.length?`data-card-zoom-src="${e(zoomSources[0])}" data-card-zoom-sources="${e(JSON.stringify(zoomSources))}" data-card-zoom-alt="${e(wallName(c))}" data-card-embedded-sample="${watermarkOptions.embeddedSample?'1':'0'}" data-card-suppress-sample="${watermarkOptions.suppressOverlay?'1':'0'}"`:'';
    // 選的版本沒有自己的卡圖（例如日版 M6a 新卡）：不把別版的圖當成這版，改標「暫用台版卡圖」
    // 只在確定那張圖屬於另一個版本（卡圖的語言對得上那個版本）時才標，資料不足時照舊不標
    const standInFrom=selectedPrinting&&detailImageSources.length&&!detailImageSources.own?ps.find(p=>p!==selectedPrinting&&!sameLang(p.language,selectedPrinting.language)&&((c.images||[]).some(item=>sameLang(item.language,p.language))||p.region==='JP'&&ygoBorrowsJpArt(c,detailImageSources[0]))):null,standIn=Boolean(standInFrom),standInLabel=standIn?t('暫用{region}卡圖',{region:rn(standInFrom.region,c.game)}):'';
    // 卡圖正下方的版本切換（同一張卡的各版本；同地區多個版本時補卡號或異圖標記），不用滑到「收錄版本」
    // 確定沒有自己卡圖的版本（版本本身沒圖、卡圖都標了語言且沒有這個版本的）：按鈕上先寫「無圖」，點之前就知道
    const noOwnImage=p=>!collectImageSources(p.metadata).length&&!collectImageSources(p).length&&(c.images||[]).length>0&&c.images.every(item=>item.language&&!sameLang(item.language,p.language));
    const versionChips=(()=>{const seen=new Set(),list=versionOrder(ps).filter(p=>p.cardId&&!seen.has(String(p.cardId))&&seen.add(String(p.cardId)));// 只在 2–4 個版本、每個版本只屬一個地區時才放上方切換（航海王一張卡可多達十幾種異圖、台美亞洲共用同一個卡片 ID），其餘交給下方「收錄版本」
      const regionsOf=id=>new Set(ps.filter(p=>String(p.cardId)===id).map(p=>p.region));if(list.length<2||list.length>4||list.some(p=>regionsOf(String(p.cardId)).size>1))return'';const perRegion={};list.forEach(p=>{perRegion[p.region]=(perRegion[p.region]||0)+1});
      const plain=list.map(p=>`${rn(p.region,c.game)}|${perRegion[p.region]>1?(parallelLabel(p,gid)||p.localCardNumber||''):''}`);if(new Set(plain).size<plain.length)return'';
      return `<div class="detail-ver-switch"><p class="vs-title" aria-hidden="true">${release?t('切換版本'):t('各版本參考價')}</p><div class="view-switch" role="group" aria-label="${e(t('切換版本'))}">${list.map(p=>{const extra=perRegion[p.region]>1?(parallelLabel(p,gid)||p.localCardNumber||''):'',label=`${e(rn(p.region,c.game))}${extra?` <small>${e(extra)}</small>`:''}${noOwnImage(p)?` <small>· ${t('無圖')}</small>`:''}`;const sub=[setCodeText(p.localSetCode),p.releaseDate&&t('{date} 發售',{date:String(p.releaseDate).slice(0,10)})].filter(Boolean).join(' · '),inner=`<span class="vs-row"><span class="vs-name">${label}</span><span class="vs-price" data-vs-price="${e(p.cardId)}" data-vs-region="${e(p.region||'')}"></span></span>${sub?`<small class="vs-sub">${e(sub)}</small>`:''}`;return String(p.cardId)===String(selectedPrinting?.cardId)?`<button type="button" class="on" aria-pressed="true">${inner}</button>`:`<button type="button" aria-pressed="false" data-version-card="${e(p.cardId)}">${inner}</button>`}).join('')}</div></div>`})();
    detailTitleInfo=cardTitleParts(c,selectedPrinting);syncPageTitle();const crumbSeries=printingSeries(c,selectedPrinting),detailCrumbs=crumbsMarkup([...crumbTrail(gid,crumbSeries?.region||selectedPrinting?.region,crumbSeries,typeof c.game==='object'?c.game:null),{label:wallName(c)}]);
    const viewingRegion=selectedPrinting?.region||c.region||'';activeDetailViewingRegion=viewingRegion;
    const subname=detailSubname(c),hideZhPending=!zhPart.name&&(gid==='yugioh'||gid==='union-arena'),copyText=formatCardCopyText(c,selectedPrinting,crumbSeries);
    // 卡圖按鈕不寫 aria-label：名稱由內容（卡圖或「圖片待補」＋sr-only 說明）組成，圖載不到時才不會和畫面對不上
    const artAttrs=shownImageUrl?`role="button" tabindex="0" ${zoomSourceAttribute}`:'';
    const factsListHtml=`<dl class="card-identity">${hideZhPending||(zhPart.name&&!zhPart.note&&!["derived-same-name","derived-cross-series"].includes(c.metadata?.nameZhBasis))?"":`<div><dt>${t('中文名')}</dt><dd>${e(zhName)}${zhPart.note?` <small class="meta" title="${e(t('台版來源在名稱後附加的標記'))}">${e(zhPart.note)}</small>`:''}${c.nameZh&&['derived-same-name','derived-cross-series'].includes(c.metadata?.nameZhBasis)?` <small class="meta" title="${e(c.metadata.nameZhBasis==='derived-cross-series'?t('台版未收錄這張卡；中文名沿用其他系列同日文名卡片的台版官方名稱'):t('台版未收錄這張卡；中文名沿用同系列同日文名卡片的台版官方名稱'))}">${t('參考同名譯名')}</small>`:''}</dd></div>`}<div><dt>${t('卡號')}</dt><dd>${detailNumber(c,selectedPrinting)}${listingNote(c)}</dd></div><div><dt>${t('稀有度')}</dt><dd>${rarities}${ps.filter(p=>p.metadata?.rarityBeforeOfficial?.rarity&&p.rarity).map(p=>` <small class="meta" title="${e(t('依日本官方卡片資料修正；原資料來源標為 {rarity}',{rarity:p.metadata.rarityBeforeOfficial.rarity}))}">${e(t('{region}依官方修正（原資料為 {rarity}）',{region:rn(p.region,c.game),rarity:p.metadata.rarityBeforeOfficial.rarity}))}</small>`).join('')}</dd></div>${cardMetadataRows(c)}</dl>`;
    const morePanelHtml=`<details class="dpanel dpanel-more"><summary>${t('版本與資料來源')}</summary><div class="dpanel-more-body">${factsListHtml}<div class="dpanel-more-versions"><h4 class="dpanel-sub-title">${t('收錄版本')}</h4>${tipMarkup(t('收錄版本的顯示規則'),t('每個版本分別標示語言、卡號與稀有度；沒有日版時依序顯示台版、美版、韓版或其他版本。'))}<div class="version-list">${versions||`<div class="state">${t('版本待補')}</div>`}</div></div>${detailInfoMeta(c,ps,selectedPrinting)}${officialRulesLink(c,selectedPrinting)}</div></details>`;
    const keepScroll=options.keepPosition?outdated||scrolled():null;
    const detailExtraFallbacks=!standIn&&detailImageUrl?detailImageFallbackCandidates(c,selectedPrinting):[];
    const imageOptions={...watermarkOptions,rgb:cardRgbLetter(c),otherVersionLabel:standInLabel,region:viewingRegion,game:gid||'',fallbacks:cardFallbackItems(c,selectedPrinting,[...detailImageSources,...(c.fallbackImageUrls||[]),...detailExtraFallbacks])},jpArt=detailImageSources.length?jpArtUrls(imageOptions):zoomSources;
    const thumbFrom=versionThumbState(box);box.removeAttribute('aria-busy');box.innerHTML=`${detailCrumbs}<div class="detail detail-flow" data-ip="${e(gid)}"><div class="detail-visual"><div class="detail-visual-stage"><div class="detail-art tilt-card" ${artAttrs}${jpArt.length?` data-card-zoom-jp="${e(JSON.stringify(jpArt))}"`:''}><div class="tilt-card-surface">${resilientImage(standIn?'':detailImageUrl,wallName(c),t('這張卡尚未收錄可公開顯示的圖片'),imageOptions)}<span class="tilt-shine" aria-hidden="true"></span></div>${shownImageUrl?`<span class="sr-only"> ${e(t('點擊放大卡圖；移動游標可傾斜查看'))}</span>`:''}</div></div><div class="detail-position">${shownImageUrl?`<small class="meta detail-zoom-hint">${t('點擊卡圖可放大')}</small>`:`<small class="meta">${t('圖片來源待補')}</small>`}${cardImageNote(standIn?'':detailImageUrl,imageOptions)}</div>${versionChips}${standIn?`<p class="detail-standin" role="status">${e(t('{region}卡圖還沒收錄，先顯示{from}的圖。',{region:rn(selectedPrinting.region,c.game),from:rn(standInFrom.region,c.game)}))}</p>`:''}<div class="detail-actions"><div class="detail-collect" data-detail-collect="${e(collectKey)}" role="group" aria-label="${e(t('我的收藏'))}"></div>${copyText?`<button type="button" class="detail-copy-btn" data-detail-copy="${e(copyText)}">${t('複製卡名／卡號')}</button>`:''}</div><p class="detail-ip">${e(c.game?.nameZh?t(c.game.nameZh):G(c.game).nameZh?t(G(c.game).nameZh):c.game)}</p></div><div class="detail-flow-main"><div class="detail-head"><div class="detail-title-row"><h2>${e(wallName(c))}</h2><button type="button" class="detail-head-collect" data-head-collect data-collect-act="toggle" aria-pressed="false"></button></div>${subname?`<div class="detail-subname">${e(subname)}</div>`:''}</div>${detailKeyFacts(c,selectedPrinting)}<section class="detail-price-section" id="detailPrice" aria-labelledby="detailPriceTitle"><div class="detail-headline-box"><h3 class="detail-section-title sr-only" id="detailPriceTitle" tabindex="-1">${t('價格')}</h3><div class="detail-headline-price" data-price-headline aria-busy="true">${detailHeadlineMarkup({loading:true})}</div></div>${detailQuickShopsMarkup(shopCard,viewingRegion,collectKey)}<div data-price-body aria-busy="true"><p class="state" role="status">${t('正在讀取價格…')}</p></div></section>${otherVersionsMarkup(selectedPrinting,name(c))}${cardTextBlock(c)}${morePanelHtml}</div></div>`;
    detailCard=c;if(!heldOtherRelease(collectKey,c))renderedCards.set(collectKey,c);syncModalBgArt(standIn?'':detailImageUrl);activateDetailInteractions();renderDetailCollect();mountOtherVersions(box,stale);
    let shop=null,repaintHeadline=null,pricesFailed=false;const pricesFail=()=>{pricesFailed=true;repaintHeadline?.()};
    if(!release)fillSnkrdunkPrice(box,selectedPrinting?.cardId||id,c,viewingRegion,stale).then(found=>{shop=found||null;if(shop)repaintHeadline?.()}).catch(pricesFail);
    let usPrice=null;if(!release)loadUsPrice(selectedPrinting?.cardId||id,gid,viewingRegion).then(found=>{usPrice=found;if(usPrice)repaintHeadline?.()}).catch(pricesFail);
    const playerPrice=viewingRegion==='TW'&&gid==='pokemon'?mountPlayerPrice(String(selectedPrinting?.cardId||id),[name(c),cardNumberLabel(c)].filter(Boolean).join(' · '),()=>repaintHeadline?.()):null;
    const copyBtn=box.querySelector('[data-detail-copy]');if(copyBtn)copyBtn.addEventListener('click',()=>copyCardText(copyBtn.dataset.detailCopy,copyBtn));
    const copyIdBtn=box.querySelector('[data-copy-id]');if(copyIdBtn)copyIdBtn.addEventListener('click',()=>copyCardText(copyIdBtn.dataset.copyId,copyIdBtn));
    box.querySelectorAll('[data-version-card]').forEach(button=>{button.onclick=()=>openCard(button.dataset.versionCard,{keepPosition:true,region:button.dataset.versionRegion,printingId:button.dataset.versionPrinting||''})});mountVersionThumb(box,thumbFrom);if(keepScroll){if(outdated&&dialog)dialog.scrollTop=keepScroll.dialog;box.scrollTop=keepScroll.box;const v=box.querySelector('.detail-visual');if(v)v.scrollTop=keepScroll.visual}else{box.scrollTop=0;if(dialog)dialog.scrollTop=0}if(refocus){const more=box.querySelector('.dpanel-more');if(more)more.open=true}if(refocusTop)box.querySelector('.detail-ver-switch .on')?.focus();else if(refocus){const current=box.querySelector('.version-list [aria-current="true"]');if(current){current.tabIndex=-1;current.focus()}}
    detailPainted('detail');
    const relatedSeriesName=(crumbSeries&&((typeof localName==='function'&&localName(crumbSeries))||crumbSeries.nameZh||crumbSeries.nameJa||crumbSeries.nameEn))||'';
    mountRelatedCards(box,id,stale,{card:c,seriesName:relatedSeriesName,rarity:selectedPrinting?.rarity||c.rarity||'',relatedScroll:keepScroll?.related||0});
    if(release)return paintReleasePrice(box,id,c,stale,gid==='yugioh'&&ps.length>1&&!explicitPrinting,()=>openCard(id,{...options,keepPosition:true}));
    // ③ 市場資料（參考價、走勢、各版本價格）
    // 台版的日版對照行要知道日版卡有沒有被擋，畫之前先讀到總表
    const jpCheck=viewingRegion==='TW'&&!shopIsMain(viewingRegion,gid)&&ps.some(p=>p.region==='JP'&&p.cardId);
    const [marketResult]=await Promise.allSettled([fetch('/api/cards/'+encodeURIComponent(id)+'/market'),jpCheck?loadShopMain():null]),marketResponse=marketResult.status==='fulfilled'?marketResult.value:null,marketFailed=!marketResponse?.ok,marketRateLimited=marketResponse?.status===429,mb=marketResponse?.ok?await marketResponse.json().catch(()=>({data:{records:[],meta:{}}})):{data:{records:[],meta:{warning:marketRateLimited?t('查詢太頻繁，請一分鐘後再試。'):t('行情服務暫時無法回應；卡片資料仍可正常查看。')}}},m=mb.data||{records:[],meta:{}};
    if(stale())return;
    fillVersionPrices(box,m,c);
    refreshVersionPricesOnShopReady(box,m,c,stale);
    const markets=m.records?.length?m.records.map(r=>`<div class="market"><b>${e(r.provider)}</b> · ${e(r.priceType)} · ${e(r.currency)} ${Number(r.amount).toLocaleString()}</div>`).join(''):`<div class="state">${t('目前沒有可靠對應價格，不以假價格補空白。')}</div>`;
    const marketErrBanner=marketFailed?`<div class="state ptl-err" role="status"><span>${e(marketRateLimited?t('查詢太頻繁，請一分鐘後再試。'):t('行情資料暫時無法讀取，不影響其他資料。'))}</span> <button type="button" class="ptl-retry" data-market-retry>${t('重試')}</button></div>`:'';
    const body=box.querySelector('[data-price-body]');body.innerHTML=`<section class="dpanel dpanel-trend"><h4 class="dpanel-title" data-trend-title>${t('價格走勢')}</h4><p class="meta dpanel-trend-note" data-trend-note hidden></p><div class="price-trend" data-price-trend="${e(id)}"></div></section><details class="dpanel dpanel-more price-platforms-fold"><summary>${t('各平台價格')}</summary><div class="price-overview" data-price-overview></div></details><details class="dpanel dpanel-more price-more"><summary>${t('更多行情與賣場連結')}</summary><div class="graded-prices" id="graded-prices" data-graded-prices tabindex="-1"></div></details><details class="ptl-details"><summary>${t('這個價格怎麼來的？各版本明細')}</summary><p class="meta">${t('平台參考價，不是成交價或台灣行情。')}${tipMarkup(t('價格紀錄怎麼算'),`<p>${t('新台幣用今日匯率換算，過去的點也一樣。')}</p><p>${t('價格變動約 2% 以上或滿 7 天才新增一筆紀錄，沒紀錄的日子沿用前一筆。')}</p>`)}</p>${versionPriceTable(m,c.game&&typeof c.game==='object'?c.game.id:c.game,selectedPrinting?.cardId)}${typeof marketBlock==='function'?marketBlock(m,c.game):`<p class="meta">${e(m.meta?.warning?t(m.meta.warning):t('不同價格性質不混算。'))}</p>${markets}`}</details>`;body.removeAttribute('aria-busy');
    if(marketErrBanner)body.innerHTML=marketErrBanner+body.innerHTML;
    body.querySelector?.('[data-market-retry]')?.addEventListener?.('click',()=>openCard(id,{...options,keepPosition:true}),{once:true});
    activeDetailViewingRegion=viewingRegion;
    const hlSlot=box.querySelector('[data-price-headline]');
    const needsVersionPick=gid==='yugioh'&&ps.length>1&&!explicitPrinting;
    const hlOpts={selectedPrinting,explicitPrinting};
    const hlState={primary:headlineFromCardMarket(c,m,viewingRegion,hlOpts),platforms:undefined};
    const paintHeadline=(patch={})=>{
      if(stale()||!hlSlot?.isConnected)return;
      // 走勢圖回報只更新同平台、同版本、同地區的主頭條；台版無台版價或遊戲王未選版本時，絕不把別版走勢覆寫進主頭條。
      if(patch.primary&&!needsVersionPick&&(!viewingRegion||!patch.primary.region||patch.primary.region===viewingRegion)&&sameHeadlineLine(hlState.primary,patch.primary,m))hlState.primary=patch.primary;
      if('platforms' in patch)hlState.platforms=patch.platforms;
      const us=usPrice?.region===viewingRegion?usPrice:null;
      // 日本鞋店價只當 shopIsMain 的版本的主價格；其他遊戲的台版卡若無台版價格，改為另列一行日版參考價（決定 2）。
      const shopForHeadline=shopIsMain(viewingRegion,gid)&&!needsVersionPick?shop:null;
      let shown=needsVersionPick?null:(hlState.primary||us),confidence=headlineConfidence(shown,m.records);
      if(confidence==='unreliable'){const alt=headlineFromCardMarket({...c,referencePrice:null},m,viewingRegion,hlOpts);if(alt){shown=alt;confidence=headlineConfidence(alt,m.records)}}
      const jpRef=viewingRegion==='TW'&&!shown&&!shopForHeadline?jpReferenceForTw(c,m,shop):null;
      const others=otherPlatformPrices(shown,hlState.platforms,m,gid,viewingRegion);
      hlSlot.innerHTML=detailHeadlineMarkup({primary:shown,others,confidence,shop:shopForHeadline,jpReference:jpRef,needsVersionPick,viewingRegion,viewingRegionName:viewingRegion?rn(viewingRegion,gid):'',retry:!shown&&!jpRef&&!needsVersionPick&&Boolean(pricesFailed||c?.referencePriceFailed&&gid==='pokemon')})+(usPrice&&!us?usPriceLine(usPrice):'');
      if(!shown)playerPrice?.paint(hlSlot);
      hlSlot.removeAttribute('aria-busy');
      // 日版鞋店頭條下方的歐美走勢圖保留，標題寫明是歐美參考價、和上方鞋店價是不同市場。
      const trendTitle=box.querySelector('[data-trend-title]'),trendNote=box.querySelector('[data-trend-note]');
      if(trendTitle)trendTitle.textContent=shopForHeadline?t('歐美參考價走勢'):t('價格走勢');
      if(trendNote){trendNote.hidden=!shopForHeadline;trendNote.textContent=shopForHeadline?t('此走勢為歐美平台參考價，與上方日本鞋店成交價屬不同市場。'):''}
      // 左欄各版本價格裡，主價格那個版本改寫成和頭條同一個數字
      const p=confidence==='unreliable'?null:shown,main=shopForHeadline?(shopForHeadline.noEstimate?{noEstimate:true,region:viewingRegion}:{twd:shopText(shopForHeadline.price),region:viewingRegion,regionName:shopForHeadline.regionName,market:'SNKRDUNK'}):p,slot=main&&box.querySelector('.detail-ver-switch button.on [data-vs-price]');
      if(slot&&main.noEstimate&&main.region&&slot.dataset.vsRegion===main.region){slot.textContent=t('暫不估價');slot.classList.add('vs-none');slot.title=t('暫不估價')}
      else if(slot&&main.twd&&main.region&&slot.dataset.vsRegion===main.region){slot.textContent=main.twd;slot.classList.remove('vs-none');slot.title=[main.regionName,main.market].filter(Boolean).join(' ')}
      syncWallCardPrice(id,c,m,p);
      const retry=hlSlot.querySelector?.('[data-detail-price-retry]');
      if(retry)retry.onclick=async()=>{if(pricesFailed)return openCard(id,{...options,keepPosition:true});retry.disabled=true;const note=retry.querySelector('.dp-note');if(note)note.textContent=t('正在重新讀取…');let fresh=null;try{const r=await fetch('/api/cards/'+encodeURIComponent(id)+'?jpwall=1',{cache:'no-store'});fresh=r.ok?(await r.json()).data:null}catch{}if(stale())return;activeDetailViewingRegion=viewingRegion;hlState.primary=headlineFromCardMarket(fresh||c,m,viewingRegion,hlOpts);paintHeadline()};
    };
    const getPreferredLine=()=>{
      if(hlState.primary)return {cardId:hlState.primary.cardId,provider:hlState.primary.provider,variant:hlState.primary.variant,rawVariant:hlState.primary.rawVariant};
      if(viewingRegion==='TW'){const jpRef=jpReferenceForTw(c,m,null);if(jpRef?.primary)return {cardId:jpRef.primary.cardId,provider:jpRef.primary.provider,variant:jpRef.primary.variant,rawVariant:jpRef.primary.rawVariant};const jpP=ps.find(p=>p.region==='JP'&&p.cardId);if(jpP)return {cardId:jpP.cardId}}
      return selectedPrinting?.cardId?{cardId:selectedPrinting.cardId}:null;
    };
    repaintHeadline=paintHeadline;paintHeadline();
    bindPriceTrend(c.game,m,c,viewingRegion,paintHeadline,{getPreferredLine});
    detailPainted('price')
  }catch(error){if(stale())return;box.removeAttribute('aria-busy');if(!error?.network)console.error('openCard',error);box.innerHTML=`<div class="state">${e(detailFailText(error))} <button type="button" class="notice-retry" data-detail-retry>${t('重試')}</button></div>`;const retry=box.querySelector('[data-detail-retry]');if(retry){retry.onclick=()=>openCard(id,options).then(()=>{if(document.activeElement===document.body)(box.querySelector('[data-detail-retry]')||$('close'))?.focus()});if(refocus)retry.focus()}detailPainted('error')}
};
window.openCard=openCard;
// 首頁大獎／最熱（home-rails.js）的 ☆：列上只有 cardId（實體卡 ID，ADR 0045 的收藏鍵）與少數欄位，組成最小的卡片物件給收藏快照用，其餘照搜尋結果的 ☆。
window.railCollectQuantity=id=>watchQuantity(id);
// shown：畫面上那一列的版本與系列（幾個版本會共用同一個卡片 ID）。__shownRegion 讓 cardSnapshot 以它為準，不套版本選單；列上不知道版本就留空，不猜
window.collectRailCard=(row,shown={})=>{
  const key=String(row.cardId);
  renderedCards.set(key,{id:key,game:row.game||'',nameZh:row.name||'',nameJa:row.nameJa||'',officialCardNumber:row.cardNumber||'',rarity:row.rarity||'',imageUrl:row.imageUrl||'',__shownRegion:shown.region||'',region:shown.region||'',...(shown.seriesId?{seriesId:shown.seriesId}:{})});
  return toggleFavorite(key);
};
// 供頂欄徽章、底部導覽與首頁「我的收藏冊」小卡讀取真實收藏數與最近收藏的卡圖
window.cardscopeCollectionSummary=()=>{
  const ids=Object.keys(watchlist).filter(id=>watchQuantity(id)>0);
  const recent=ids.slice(-6).reverse().map(id=>{
    const meta=watchlistMeta[id]||{},card=cardForWatch(id);
    const rawImg=meta.image||(card?image(card):'')||'';
    const img=rawImg&&(typeof displayImageUrl==='function'?displayImageUrl(rawImg):rawImg);
    const label=(meta.v?name(meta):card?name(card):'')||meta.officialCardNumber||id;
    return {cardId:id,game:meta.game||card?.game||'',name:label,imageUrl:img||''};
  });
  const seriesSet=new Set(ids.map(id=>watchlistMeta[id]?.seriesId||cardForWatch(id)?.seriesId).filter(Boolean));
  return {count:ids.length,recent,synced:typeof syncState!=='undefined'&&Boolean(syncState),seriesCount:seriesSet.size};
};
function syncBinderBadges(){
  const summary=window.cardscopeCollectionSummary();
  for(const el of document.querySelectorAll?.('[data-binder-count]')||[])el.textContent=String(summary.count);
  globalThis.homeRails?.refreshBinder?.();
}
window.syncBinderBadges=syncBinderBadges;
// 換版本載入中（#detail[aria-busy]）舊內容只是變淡：pointer-events 擋得了滑鼠，鍵盤的 Enter／Space／方向鍵還要在捕獲階段另外擋；Escape、Tab 照常。
(()=>{const busy=event=>$('detail')?.getAttribute('aria-busy')==='true'&&event.target?.closest?.('#detail'),stop=event=>{event.preventDefault();event.stopPropagation()};document.addEventListener('click',event=>{if(busy(event))stop(event)},true);document.addEventListener('keydown',event=>{if(busy(event)&&['Enter',' ','ArrowLeft','ArrowRight','Home','End'].includes(event.key))stop(event)},true)})();

const SYNC_CHEVRON='<svg class="sync-chevron" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 7.5 10 12.5 15 7.5"/></svg>';
function installFeatureTour(){
  if($('cardscopeFeatureTour'))return;
  const section=document.createElement('details');section.id='cardscopeFeatureTour';section.className='feature-tour section';section.setAttribute('aria-label',t('CardSeek 使用說明'));
  section.innerHTML=`<summary><span class="help-summary-copy"><b>${t('快速使用說明')}</b><small>${t('稀有度分組與我的收藏')}</small></span><img src="/assets/brand/web/cardscope-rabbit-mark-96.webp" alt="" loading="lazy">${SYNC_CHEVRON}</summary><div class="help-grid"><article class="help-item"><b>${t('先選瀏覽方式')}</b><p>${t('圖鑑模式看卡面，清單模式看欄位；需要依真實稀有度整理時，切換稀有度分組。')}</p></article><article class="help-item"><b>${t('我的收藏')}</b><p>${t('點卡片右下角的像素寶箱即可收藏，預設只儲存在此裝置（不用登入）；在「我的收藏」可編輯品況、版本、備註，看平台參考價總值，並匯出備份。')}</p></article><article class="help-item"><b>${t('資料不足會明確標示')}</b><p>${t('沒有可靠卡圖、名稱或價格時保留待補提示，不以生成內容補成官方資料。')}</p></article></div>`;
  const footer=document.querySelector?.('.brand-footer'),notice=$('notice');
  if(footer)footer.insertAdjacentElement('beforebegin',section);else if(notice)notice.insertAdjacentElement('afterend',section);
}

const enhancementStyle=document.createElement('style');enhancementStyle.textContent=`.unified-image-fallback{width:100%;height:100%;background:repeating-linear-gradient(135deg,#f4f4f4,#f4f4f4 10px,#ededed 10px,#ededed 20px);gap:5px;align-content:center}.unified-image-fallback b{color:#555}.unified-image-fallback small{max-width:150px}.view-switch{display:flex;align-self:end;margin-right:auto}.view-switch button,.text-switch button{border:1px solid #d5d5d5;background:#fff;padding:8px 12px;cursor:pointer}.view-switch button:first-child,.text-switch button:first-child{border-radius:9px 0 0 9px}.view-switch button:last-child,.text-switch button:last-child{border-radius:0 9px 9px 0}.view-switch button.on,.text-switch button.on{background:#111;color:#fff;border-color:#111}.cards.list-view{grid-template-columns:1fr;gap:8px}.card-list{display:grid;grid-template-columns:76px minmax(0,1fr) minmax(180px,auto);gap:14px;align-items:center;border:1px solid var(--line);border-radius:12px;padding:9px}.card-list .art{width:76px;aspect-ratio:5/7}.card-list h3{white-space:normal;margin:0}.card-list-facts{display:grid;grid-template-columns:repeat(2,minmax(80px,auto));gap:3px 12px;align-items:center}.detail-flow{grid-template-columns:270px 1fr}.detail-visual-stage{position:relative}.tilt-card{perspective:1000px;overflow:visible;background:transparent;outline:none}.tilt-card:focus-visible{box-shadow:0 0 0 4px var(--y)}.tilt-card-surface{position:relative;width:100%;height:100%;overflow:hidden;border-radius:13px;transform:rotateX(var(--tilt-x,0deg)) rotateY(var(--tilt-y,0deg));transform-style:preserve-3d;transition:transform .18s ease;box-shadow:0 16px 35px #0002}.tilt-card-surface>img,.tilt-card-surface>.image-fallback{width:100%;height:100%;object-fit:contain}.tilt-shine{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle at var(--shine-x,50%) var(--shine-y,50%),#fff9 0,transparent 38%);mix-blend-mode:screen;opacity:var(--shine-opacity,0);transition:opacity .18s}.detail-position{display:flex;justify-content:space-between;gap:10px;margin:10px 3px 0;color:var(--muted);font-size:12px}.card-rules-text{white-space:pre-wrap;background:var(--soft);border-radius:10px;padding:14px;margin-top:8px}.card-rules-text small{display:block;color:#8a6500;margin-top:10px}.text-switch{display:flex}.feature-tour{overflow:hidden}@media(prefers-reduced-motion:reduce){.tilt-card-surface{transition:none!important}}@media(max-width:760px){.view-switch{width:100%}.view-switch button{flex:1}.card-list{grid-template-columns:58px 1fr}.card-list .art{width:58px}.card-list-facts{grid-column:2;grid-template-columns:repeat(2,1fr)}.detail-flow{grid-template-columns:1fr}.detail-visual{max-width:280px;margin:auto}.detail-position small{display:none}}`;document.head.append(enhancementStyle);
const utilityStyle=document.createElement('style');utilityStyle.textContent=`.view-switch{flex-wrap:wrap;gap:0}.cards.rarity-view{display:block}.rarity-group{margin:0 0 24px}.rarity-group>header{display:flex;align-items:center;justify-content:space-between;margin:0 0 10px;padding:10px 13px;border-left:4px solid var(--y);background:var(--soft);border-radius:8px}.rarity-group>header h2,.rarity-group>header h3{margin:0;font-size:17px}.rarity-group>header span{color:var(--muted);font-size:13px}.rarity-group-cards{grid-template-columns:repeat(6,minmax(0,1fr));gap:22px 14px}.card-actions{display:flex;align-items:center;justify-content:space-between;gap:7px;margin-top:8px}.favorite-toggle{width:32px;height:30px;padding:0;border:1px solid #d4d4d4;border-radius:8px;background:#fff;color:#666;font-size:20px;line-height:1;cursor:pointer}.favorite-toggle[aria-pressed=true]{color:#b18b00;border-color:#e0c534;background:#fff8bf}.card-list{grid-template-columns:76px minmax(0,1fr) minmax(180px,auto) auto}.card-list .card-actions{margin:0;display:grid;gap:5px}.card-list .favorite-toggle{justify-self:center}.watchlist-summary{display:flex;align-items:center;justify-content:space-between;gap:13px;flex:1 1 360px;min-width:260px;color:#444}.watchlist-summary>div{display:grid;gap:2px}.watchlist-summary span{color:var(--muted);font-size:13px}.watchlist-summary small{color:var(--muted);font-size:12px}.watchlist-summary em{font-style:normal;color:#7b6100;font-size:12px}.watchlist-summary button{border:1px solid #d4d4d4;border-radius:9px;background:#fff;padding:8px 11px;font-weight:800;cursor:pointer;white-space:nowrap}.watchlist-summary button:disabled{color:#aaa;cursor:not-allowed}.cards-empty{grid-column:1/-1;display:flex;align-items:center;justify-content:center;gap:16px;min-height:155px;padding:24px;border:1px dashed #d4d4d4;border-radius:14px;color:var(--muted)}.cards-empty img{width:68px;height:68px;object-fit:contain;opacity:.72}.cards-empty b{display:block;color:#444}.cards-empty p{margin:5px 0 0}.feature-tour{margin:8px 0 18px;padding:0;border:1px solid var(--line);border-radius:13px;background:#fff;overflow:hidden}.feature-tour summary{display:flex;align-items:center;gap:12px;padding:11px 14px;cursor:pointer;list-style:none}.feature-tour summary::-webkit-details-marker{display:none}.help-summary-copy{display:grid;gap:2px;flex:1}.help-summary-copy small{color:var(--muted);font-size:13px}.feature-tour summary img{width:34px;height:34px;object-fit:contain;opacity:.78}.help-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;padding:0 14px 14px}.help-item{padding:13px;border-radius:10px;background:var(--soft)}.help-item b{font-size:14px}.help-item p{margin:6px 0 0;color:#555;font-size:13px;line-height:1.55}@media(max-width:1100px){.rarity-group-cards{grid-template-columns:repeat(4,minmax(0,1fr))}}@media(max-width:760px){.view-switch{width:100%}.view-switch button{flex:1}.card-list{grid-template-columns:58px 1fr}.card-list .art{width:58px}.card-list-facts{grid-column:2;grid-template-columns:repeat(2,1fr)}.card-list .card-actions{grid-column:2;display:flex;justify-self:start}.watchlist-summary{flex-basis:100%;min-width:0}.watchlist-summary button{margin-left:auto}.help-grid{grid-template-columns:1fr}.cards-empty{align-items:flex-start}.cards-empty img{width:54px;height:54px}}`;document.head.append(utilityStyle);
const zoomStyle=document.createElement('style');zoomStyle.textContent=`.tilt-card.can-zoom{cursor:zoom-in}.card-identity{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px;margin:12px 0}.card-identity>div{padding:8px 10px;border-radius:9px;background:var(--soft)}.card-identity dt{font-size:11px;color:var(--muted);font-weight:800}.card-identity dd{margin:2px 0 0;font-weight:800}.card-zoom{position:fixed;inset:0;z-index:50;display:none;place-items:center;padding:22px;background:#090909e8;cursor:zoom-out}.card-zoom.open{display:grid}.card-zoom img{display:block;max-width:min(94vw,900px);max-height:94vh;object-fit:contain;filter:drop-shadow(0 24px 45px #000)}.card-zoom-close{position:fixed;right:18px;top:16px;z-index:1;width:44px;height:44px;border:1px solid #fff5;border-radius:50%;background:#111;color:#fff;font-size:27px;cursor:pointer}@media(max-width:520px){.card-identity{grid-template-columns:1fr}.card-zoom{padding:10px}}`;document.head.append(zoomStyle);
const interactiveZoomStyle=document.createElement('style');interactiveZoomStyle.textContent=`body.card-zoom-open{overflow:hidden}.card-zoom{display:none;grid-template-rows:minmax(0,1fr) auto;gap:12px;padding:58px 16px 16px;background:#090909ed;color:#fff;cursor:default;overscroll-behavior:contain}.card-zoom.open{display:grid}.card-zoom-viewport{position:relative;min-width:0;min-height:0;justify-self:stretch;align-self:stretch;display:grid;place-items:center;overflow:hidden;touch-action:none;cursor:grab;outline:none}.card-zoom-viewport:active{cursor:grabbing}.card-zoom-viewport:focus-visible{box-shadow:inset 0 0 0 3px var(--y)}.card-zoom-canvas{position:relative;width:100%;height:100%;display:grid;place-items:center;overflow:visible}.card-zoom-media{position:relative;display:grid;place-items:center;max-width:100%;max-height:100%;container-type:inline-size;transform-origin:center center;will-change:transform}.card-zoom-image{display:block;width:100%;height:100%;max-width:none;max-height:none;object-fit:contain;user-select:none;-webkit-user-drag:none;filter:drop-shadow(0 18px 34px #000)}.card-zoom-media .card-sample-watermark-zoom{left:7%;right:7%;top:58%;font-size:clamp(22px,15cqi,78px);letter-spacing:.08em;white-space:nowrap}.card-zoom-fallback{display:grid;place-items:center;text-align:center;color:#ddd;font-size:18px;line-height:1.6}.card-zoom-fallback small{font-size:12px;color:#aaa}.card-zoom-toolbar{position:relative;z-index:2;display:flex;align-items:center;justify-self:center;gap:4px;max-width:100%;padding:7px;border:1px solid #fff3;border-radius:13px;background:#151515ee;box-shadow:0 10px 30px #0008;color:#fff;overflow-x:auto}.card-zoom-toolbar button{border:1px solid #fff3;border-radius:8px;background:#292929;color:#fff;padding:7px 10px;cursor:pointer;white-space:nowrap}.card-zoom-toolbar button:hover,.card-zoom-toolbar button:focus-visible{background:#444;border-color:#fff8}.card-zoom-toolbar button:disabled{opacity:.38;cursor:not-allowed}.card-zoom-toolbar output{min-width:72px;padding:0 4px;text-align:center;font-size:13px;font-variant-numeric:tabular-nums}.card-zoom-quality{margin-left:5px;color:#bbb;font-size:11px;white-space:nowrap}.card-zoom-quality.is-low-resolution{color:#ffd66b}.card-zoom-divider{flex:0 0 1px;width:1px;height:25px;margin:0 3px;background:#fff4}.card-zoom-close{position:fixed;right:18px;top:14px;z-index:3;width:44px;height:44px;border:1px solid #fff5;border-radius:50%;background:#111;color:#fff;font-size:27px;line-height:1;cursor:pointer}.card-zoom-close:hover,.card-zoom-close:focus-visible{background:#333;outline:2px solid var(--y);outline-offset:2px}@media(max-width:520px){.card-identity{grid-template-columns:1fr}.card-zoom{gap:8px;padding:54px 8px 8px}.card-zoom-canvas{width:100%;height:100%}.card-zoom-toolbar{justify-self:stretch;justify-content:flex-start;gap:2px;padding:5px}.card-zoom-toolbar button{padding:7px 6px;font-size:12px}.card-zoom-toolbar output{min-width:57px;font-size:12px}.card-zoom-quality{margin-left:3px}.card-zoom-divider{height:21px;margin:0 1px}}@media(prefers-reduced-motion:reduce){.card-zoom-media{transition:none}}`;document.head.append(interactiveZoomStyle);
const nextStageStyle=document.createElement('style');
nextStageStyle.textContent=`
  .card{position:relative}
  .card-open-hit{position:absolute;inset:0;z-index:1;width:100%;height:100%;border:0;border-radius:inherit;background:transparent;cursor:pointer}
  .card-open-hit:focus-visible{outline:3px solid var(--y);outline-offset:3px}
  .card-actions{position:relative;z-index:2}
  .favorite-toggle{min-width:44px;min-height:44px}
  .detail-collect{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0}
  .detail-collect button{min-width:44px;min-height:44px;padding:0 14px;border:1px solid #d4d4d4;border-radius:10px;background:#fff;color:#222;font:inherit;font-weight:800;cursor:pointer}
  .detail-collect button[aria-pressed=true]{background:#fff8bf;border-color:#c9a800;color:#5c4900}
  .detail-collect .detail-wish[aria-pressed=true],html.look-clean body[data-view] .detail-collect .detail-wish[aria-pressed=true]{background:#FDECEC;border-color:#B42318;color:#7A1811}
  .detail-collect button:focus-visible{outline:3px solid var(--y);outline-offset:2px}
  .coll-list-switch,html.look-clean body:not([data-view="collection"]) .coll-list-switch{display:none}
  body[data-view="collection"] .coll-list-switch,html.look-clean body[data-view="collection"] .coll-list-switch{display:flex;gap:4px;max-width:100%;margin:14px 0 12px;border-bottom:2px solid #e6e0d4;box-sizing:border-box}
  body[data-view="collection"] .coll-list-switch button,html.look-clean body[data-view="collection"] .coll-list-switch button{position:relative;min-height:48px;padding:0 18px;border:0;border-radius:0;background:none;box-shadow:none;color:#6b6b6b;font:inherit;font-size:16px;font-weight:700;white-space:nowrap;cursor:pointer}
  html body[data-view="collection"] .coll-list-switch .coll-tab-n{margin-left:2px;color:#8a8a8a;font-weight:600;font-variant-numeric:tabular-nums}
  html body[data-view="collection"] .coll-list-switch button[aria-pressed=true],html body[data-view="collection"] .coll-list-switch button[aria-pressed=true] .coll-tab-n{color:#1f1f1f}
  html body[data-view="collection"] .coll-list-switch button[aria-pressed=true]::after{content:"";position:absolute;left:10px;right:10px;bottom:-2px;height:3px;border-radius:3px;background:#1f1f1f}
  body[data-view="collection"] .coll-list-switch button:focus-visible{outline:3px solid var(--y,#ffe500);outline-offset:-3px}
  body[data-view="collection"] .coll-is-empty #cardTools{justify-content:space-between;flex-wrap:wrap;gap:8px}
  .coll-card-tags{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 2px}
  .card .art .coll-card-tags{position:absolute;left:6px;bottom:6px;z-index:4;margin:0;flex-direction:column;align-items:flex-start;pointer-events:none}
  .coll-wish-tag,.coll-trade-tag{display:inline-flex;align-items:center;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:700;line-height:1.3;max-width:100%;color:#fff}
  .card .art .coll-wish-tag,.card .art .coll-trade-tag{box-shadow:0 1px 3px rgba(0,0,0,.3)}
  .coll-wish-tag{background:#B42318}
  .coll-trade-tag{background:#146C43}
  .coll-trade{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
  .coll-trade-label{font-weight:800}
  .coll-step{display:inline-flex;align-items:center;border:1px solid #d4d4d4;border-radius:10px;overflow:hidden;background:#fff}
  .detail-collect .coll-step button,html.look-clean body[data-view] .detail-collect .coll-step button{min-width:44px;min-height:44px;padding:0;border:0;border-radius:0;background:#f6f3ec;box-shadow:none;color:#222;font-size:20px;line-height:1}
  .detail-collect .coll-step button[aria-disabled=true],html.look-clean body[data-view] .detail-collect .coll-step button[aria-disabled=true]{color:#b0aca4;cursor:default}
  .coll-step output{min-width:44px;text-align:center;font-weight:800;font-size:18px;font-variant-numeric:tabular-nums}
  .coll-trade small{color:#6b6b6b}
  .coll-cost-list{display:grid;gap:4px;margin:4px 0 6px;padding:0;list-style:none}
  .coll-history-svg{display:block;width:100%;height:120px;margin:4px 0}
  .coll-history-legend{display:flex;flex-wrap:wrap;gap:10px;margin:2px 0 4px;font-size:12px;color:#5A5348}
  .coll-history-legend span{display:inline-flex;align-items:center;gap:4px}
  .coll-history-legend i{display:inline-block;width:12px;height:3px;border-radius:2px}
  .coll-hist-main{background:var(--v2-ink,#211C17)}
  .coll-hist-cardmarket{background:#857C70}
  .coll-hist-tcgplayer{background:#B8860B}
  .coll-trade-calc{display:grid;gap:12px;margin:10px 0 14px;padding:14px;border:1px solid #D9D1C0;border-radius:12px;background:#FBF9F4;color:#1F1B16;box-sizing:border-box;max-width:100%}
  .coll-trade-calc[hidden]{display:none}
  .tc-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
  .tc-head h3{margin:0;font-size:18px}
  .tc-head h3:focus-visible,.coll-trade-calc button:focus-visible,.coll-trade-calc input:focus-visible,.coll-trade-calc .tc-item:focus{outline:2px solid var(--v2-ink,#1F1B16);outline-offset:2px}
  .tc-close,.tc-fill,.tc-remove{min-width:44px;min-height:44px;padding:0 12px;border:1px solid #D9D1C0;border-radius:8px;background:#fff;color:#1F1B16;font:inherit;font-size:14px;font-weight:700;white-space:nowrap;flex:none;cursor:pointer;box-sizing:border-box}
  .tc-close:hover:not(:disabled),.tc-fill:hover:not(:disabled),.tc-remove:hover:not(:disabled){background:#F3ECE0}
  .tc-fill:disabled{opacity:.5;cursor:not-allowed}
  .tc-cols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .tc-col{display:grid;gap:8px;align-content:start;min-width:0;padding:10px;border:1px solid #E7E1D4;border-radius:10px;background:#fff;box-sizing:border-box}
  .tc-col-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}
  .tc-col-head h4{margin:0;font-size:16px}
  .tc-count{font-weight:600;color:#5A5348;font-variant-numeric:tabular-nums}
  .tc-search{display:block}
  .tc-search input{width:100%;min-height:44px;padding:8px 10px;border:1px solid #B9AF9B;border-radius:8px;background:#F8F5EE;color:#1F1B16;font:inherit;font-size:14px;box-sizing:border-box}
  .tc-note{margin:0;font-size:13px;color:#7A4F01}
  .tc-note[hidden]{display:none}
  .tc-results{display:grid;grid-auto-rows:max-content;gap:4px;max-height:260px;overflow-y:auto}
  .tc-results:empty{display:none}
  .tc-res-btn{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:6px 8px;border:1px solid #E7E1D4;border-radius:8px;background:#fff;color:#1F1B16;font:inherit;text-align:left;cursor:pointer;box-sizing:border-box}
  .tc-res-btn:hover{background:#F3EEE3}
  .tc-res-btn img,.tc-res-noimg{flex:none;width:40px;height:56px;object-fit:contain;border-radius:4px;background:#EFEAE0}
  .tc-res-text{min-width:0;display:grid;gap:2px}
  .tc-res-name{font-weight:700;font-size:14px;overflow-wrap:anywhere}
  .tc-res-sub{font-size:12px;color:#5A5348;overflow-wrap:anywhere}
  .tc-list{display:grid;gap:6px;margin:0;padding:0;list-style:none}
  .tc-list:empty{display:none}
  .tc-item{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;border:1px solid #EFEAE0;border-radius:8px;background:#FBF9F4;min-width:0}
  .tc-item-info{min-width:0;display:grid;gap:2px}
  .tc-item-name{font-weight:700;font-size:14px;overflow-wrap:anywhere}
  .tc-item-sub,.tc-item-price{font-size:12px;color:#5A5348;overflow-wrap:anywhere}
  .tc-jpy{display:grid;gap:4px;margin-top:4px;font-size:12px;color:#5A5348}
  .tc-jpy input{width:100%;max-width:180px;min-height:44px;padding:8px 10px;border:1px solid #B9AF9B;border-radius:8px;background:#fff;color:#1F1B16;font:inherit;font-size:16px;box-sizing:border-box}
  .tc-summary{display:grid;gap:6px;padding:10px 12px;border:1px solid #E7E1D4;border-radius:10px;background:#fff;font-variant-numeric:tabular-nums}
  .tc-summary p{margin:0;font-size:14px;overflow-wrap:anywhere}
  .tc-warn{color:#7A4F01;font-size:13px}
  .tc-footnote{margin:0;font-size:12px;color:#5A5348}
  @media(max-width:639px){.tc-cols{grid-template-columns:1fr}}
  .modal.open{place-items:start center}
  .modal .dialog{max-height:calc(100dvh - 32px);overflow:auto}
  /* 檢視區高度交給 grid 第一列（minmax(0,1fr)）：原本的最小高度只扣掉工具列，下面還有切換鈕與提示時卡圖會蓋過去（2026-12-20 手機實測） */
  .card-zoom-viewport{min-height:0}
  .card-zoom-canvas{width:100%;height:100%;max-height:100%}
  .card-zoom-media{max-width:100%;max-height:100%}
  @media(max-width:760px){
    .modal.open{place-items:stretch}
    .modal .dialog{max-height:none;overflow:auto}
    body[data-view="collection"] .coll-list-switch,html.look-clean body[data-view="collection"] .coll-list-switch{gap:0;width:100%}
    body[data-view="collection"] .coll-list-switch button,html.look-clean body[data-view="collection"] .coll-list-switch button{flex:1 1 auto;padding:0 4px;font-size:15px}
  }
`;
document.head.append(nextStageStyle);

function betaValue(row,keys,fallback=''){
  for(const key of keys){const parts=String(key).split('.');let value=row;for(const part of parts)value=value&&typeof value==='object'?value[part]:undefined;if(value!==undefined&&value!==null&&String(value).trim()!=='')return value}
  return fallback;
}
function betaNumber(value){const number=Number(value);return Number.isFinite(number)?number:null}
function betaDate(value){if(!value)return'更新時間待補';const text=String(value);if(/^\d{4}-\d{2}-\d{2}$/.test(text))return text;const date=new Date(text);return Number.isNaN(date.getTime())?text.slice(0,24):date.toLocaleString('zh-TW',{dateStyle:'short',timeStyle:'short'})}
function betaTrendState(row){const raw=String(betaValue(row,['status','verificationStatus','verification_status','dataStatus','data_status'],'功能驗證資料')).toLowerCase();if(/verified|complete|confirmed|已驗證/.test(raw))return'已驗證來源';if(/partial|incomplete|pending|unverified|待補|待核/.test(raw))return'資料不完整／待核實';return'功能驗證資料'}
function betaTrendSource(row){return betaValue(row,['sourceLabel','providerName','provider','source','market'],'來源待補')}
function betaTrendType(row){return betaValue(row,['dataType','priceType','price_type','type'],'價格變動')}
function betaTrendScope(row){return betaValue(row,['scope','coverage','range','region','market'],'目前可取得樣本')}
function betaTrendImage(row){const value=betaValue(row,['imageUrl','image_url','image','cardImageUrl','card_image_url'],'');return typeof displayImageUrl==='function'?displayImageUrl(value):value}
function betaTrendAmount(value,currency=''){const amount=betaNumber(value);return amount===null?'價格待補':`${currency?e(currency)+' ':''}${amount.toLocaleString()}`}
function renderPublicTrends(){
  const section=document.getElementById('trendsSection');if(!section)return;
  section.classList.remove('is-loading');if(section.late&&typeof trendMeta!=='undefined'&&trendMeta?.failed)return;
  // 讀取失敗不要畫成「沒有資料」
  if(typeof trendMeta!=='undefined'&&trendMeta?.failed){
    section.hidden=false;section.innerHTML=`<div class="trend-empty" role="status"><b>${t('暫時讀不到參考價漲跌資料')}</b><p class="meta">${t('可能是網路或伺服器暫時有問題。')}</p><button type="button" class="rails-retry">${t('重試')}</button></div>`;
    section.querySelector('.rails-retry').addEventListener('click',event=>{event.currentTarget.disabled=true;reloadTrends().then(()=>(section.querySelector('.rails-retry')||document.getElementById('marketTitle'))?.focus({preventScroll:true}))},{once:true});
    return;
  }
  // 遊々亭買取漲幅停用後，這個位置改放 Cardmarket 參考價漲跌榜（price-movers.js）。
  if(typeof trendMeta!=='undefined'&&trendMeta?.disabled){if(typeof window.renderPriceMovers==='function')window.renderPriceMovers(section);else{section.hidden=true;section.innerHTML=''}return}
  const rows=typeof trendRows!=='undefined'&&Array.isArray(trendRows)?trendRows:[],meta=typeof trendMeta!=='undefined'&&trendMeta&&typeof trendMeta==='object'?trendMeta:{},first=rows[0]||{},source=betaValue(meta,['label','source'],betaTrendSource(first)),type=betaValue(meta,['priceType','scope.priceType'],betaTrendType(first)),coveredGames=betaValue(meta,['scope.coveredGames','coveredGames'],[]),coveredSets=betaValue(meta,['scope.coveredSets','coveredSets'],[]),scope=Array.isArray(coveredGames)&&coveredGames.length?`${coveredGames.length} 個 IP · ${Array.isArray(coveredSets)?coveredSets.length:0} 個系列`:betaTrendScope(first),updated=betaDate(betaValue(meta,['observationWindow.latest','scope.observationWindow.latest'],betaValue(first,['updatedAt','updated_at','fetchedAt','fetched_at','observedAt','observed_at'],''))),state=rows.length?(meta.complete===false?'資料不完整／待核實':betaTrendState(first)):'等待可驗證資料';
  const cards=rows.map((row,index)=>{const cardName=betaValue(row,['cardName','card_name','name','title'],betaValue(row,['cardNumber','card_number'],'卡片名稱待補')),cardNumber=betaValue(row,['cardNumber','card_number','officialCardNumber','official_card_number'],'卡號待補'),gameId=betaValue(row,['game','gameId','game_id'],''),gameLabel=G(gameId).nameZh||({pokemon:'寶可夢',onepiece:'航海王',yugioh:'遊戲王',haikyuu:'排球少年','weiss-schwarz':'芙莉蓮'}[gameId]||''),currency=betaValue(row,['currency','priceCurrency','price_currency'],''),current=betaValue(row,['price','currentPrice','current_price'],''),previous=betaValue(row,['previousPrice','previous_price','priorPrice','prior_price'],''),change=betaNumber(betaValue(row,['changePercent','change_percent','change'],'')),image=betaTrendImage(row),cardUrl=(url=>/^https:\/\//i.test(String(url))?url:'#')(betaValue(row,['cardUrl','card_url','url','sourceUrl','source_url'],'#')),status=betaTrendState(row),observed=betaDate(betaValue(row,['updatedAt','updated_at','observedAt','observed_at','fetchedAt','fetched_at'],'')),priceLabel=previous!==''&&current!==''?`${betaTrendAmount(previous,currency)} → ${betaTrendAmount(current,currency)}`:'前次／目前價格待補',changeLabel=change===null?'變動待補':`${change>=0?'+':''}${change}%`,safeHref=e(cardUrl),cardClass=cardUrl==='#'?'trend-card is-static':'trend-card';return`<a class="${cardClass}" href="${safeHref}"${cardUrl==='#'?' aria-disabled="true"':''} target="_blank" rel="noopener"><div class="trend-image">${image?`<img src="${e(image)}" alt="${e(cardName)}" loading="lazy" data-img-error="swap-hidden"><span class="image-fallback unified-image-fallback" hidden><b>圖片待補</b><small>${t('圖片來源連不上，恢復後會再顯示')}</small></span>`:'<span class="image-fallback unified-image-fallback"><b>圖片待補</b><small>圖片來源尚未收錄</small></span>'}</div><div class="trend-card-head"><b>${e(cardName)}</b><span class="trend-rise">${e(changeLabel)}</span></div><span class="trend-card-number">${e(gameLabel?`${gameLabel} · `:'')}${e(cardNumber)}</span><strong>${e(priceLabel)}</strong><div class="trend-card-facts"><span>${e(betaTrendSource(row))}</span><span>${e(betaTrendType(row))}</span><span>${e(status)}</span></div><small>觀測：${e(observed)}</small></a>`}).join('');
  section.hidden=false;section.innerHTML=`<div class="title"><div><h2>單一來源買取漲幅</h2><span class="meta">試驗性市場資料；只呈現有前次價格可對照的項目，不代表全市場人氣或成交量</span></div><span class="meta">${rows.length?`目前 ${rows.length} 筆`:'資料待補'}</span></div><div class="trend-scope" aria-label="漲勢資料範圍"><div class="trend-scope-item"><b>來源</b><span>${e(source)}</span></div><div class="trend-scope-item"><b>資料型態</b><span>${e(type)}</span></div><div class="trend-scope-item"><b>範圍</b><span>${e(scope)}</span></div><div class="trend-scope-item"><b>狀態／更新</b><span>${e(state)} · ${e(updated)}</span></div><p class="trend-scope-note">資料只供查卡時參考；未提供成交量、全市場代表性或投資建議。沒有真實前次價格時不建立示範排名。</p></div><div class="trend-rail">${cards||'<div class="trend-empty"><b>目前沒有可驗證的漲勢資料</b><span>需要同一來源的前次與目前價格；資料補齊後會在此呈現，暫不以示範數字填空。</span></div>'}</div>`;
}
function installTrendTransparency(){
  if(typeof renderTrends!=='function')return;
  const base=renderTrends;if(base.__cardscopeWrapped)return;
  const wrapped=function(){base();renderPublicTrends()};wrapped.__cardscopeWrapped=true;renderTrends=wrapped;
  // Render now only if the trends request already finished; otherwise the wrapped renderTrends does it when data arrives
  // (an early 'no data' render was shorter than the real rail and made the page jump).
  setTimeout(()=>{if(window.trendsLoaded)renderPublicTrends()},0);
}
function healthNumber(row,keys){if((keys.includes('displayableImages')&&row?.metricStatus?.images==='unknown')||(keys.includes('rarities')&&row?.metricStatus?.rarities==='unknown'))return null;for(const key of keys){const value=betaNumber(row?.[key]);if(value!==null)return value}return null}
function verifiedEnhancementCardTotal(data){const total=healthNumber(data,['totalCards']);return Number.isSafeInteger(total)&&total>=0&&((data?.source==='supabase-current-rows'&&data.sample===false&&data.metricStatus?.cards==='complete')||(data?.metricStatus?.cards==='observed-physical-cards'&&data.sample!==true&&!String(data?.source||'').startsWith('catalog.json')))?total:null}
function enhancementCoverageLabel(data,loadedCount){const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;const verifiedTotal=verifiedEnhancementCardTotal(data);if(verifiedTotal!==null)return t('目前已收錄 {n} 張卡片（持續補齊中）',{n:verifiedTotal.toLocaleString()});const isFallback=data?.sample===true||String(data?.source||'').startsWith('catalog.json'),fallbackCount=healthNumber(data,['totalCards'])??loadedCount;if(isFallback)return t('本機備援樣本 {n} 張；資料庫總數未核定',{n:fallbackCount===null?t('待載入'):fallbackCount.toLocaleString()});return loadedCount===null?t('資料庫總數查核中；尚無載入樣本'):t('目前載入樣本 {n} 張；資料庫總數待核',{n:loadedCount.toLocaleString()})}
function healthPercent(value,expected){return value!==null&&expected!==null&&expected>0?Math.max(0,Math.min(100,value/expected*100)):null}
function healthMetric(label,value,denominator,{showGap=false}={}){const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;const percent=healthPercent(value,denominator),display=value===null?t('待核'):value.toLocaleString(),width=percent===null?0:Math.round(percent),missing=showGap&&value!==null&&denominator!==null?Math.max(0,denominator-value):null;return`<div class="health-metric"><div><span>${e(label)}</span><b>${e(display)}</b></div>${percent===null?`<small>${value===null?t('關聯資料待核'):t('尚無目前收錄基準')}</small>`:`<div class="health-meter" role="progressbar" aria-label="${e(t('{label}欄位覆蓋率',{label}))}" aria-valuenow="${width}" aria-valuemin="0" aria-valuemax="100"><span class="health-meter-fill" style="width:${width}%"></span></div><small>${t('{pct}%（以目前收錄卡片為分母）',{pct:width})}${missing===null?'':` · ${t('缺口 {n}',{n:missing.toLocaleString()})}`}</small>`}</div>`}
function installCatalogHealth(){
  if(document.getElementById('catalogHealth'))return;
  const section=document.createElement('details');section.id='catalogHealth';section.className='catalog-health';section.innerHTML=`<summary>${t('資料完整度與圖片權利狀態')}</summary><p class="health-note">${t('正在讀取資料健康報告…')}</p>`;
  const footer=document.querySelector('.brand-footer');if(footer)footer.insertAdjacentElement('beforebegin',section);else document.querySelector('main')?.append(section);
  const loadCoverage=()=>window.coverageOnce?.()||fetch('/api/catalog/coverage',{cache:'no-store'}).then(async response=>{const body=await response.json();if(!response.ok)throw Error(body.error||t('讀取失敗'));return body}),coverageRequest=window.onAboutView?new Promise(resolve=>window.onAboutView(()=>resolve(loadCoverage()))):loadCoverage();
  coverageRequest.then(body=>{const data=body.data||{},games=data.games||{},labels={pokemon:t('寶可夢'),onepiece:t('航海王'),yugioh:t('遊戲王'),'weiss-schwarz':t('黑白雙翼'),haikyuu:t('排球少年'),'dragonball-fw':`${t('七龍珠超')} Fusion World`,'union-arena':'UNION ARENA'},totalLabel=enhancementCoverageLabel(data,Array.isArray(C?.cards)?C.cards.length:null),updated=betaDate(data.updatedAt||data.updated_at),items=Object.entries(labels).map(([id,label])=>{const row=games[id]||{},cards=healthNumber(row,['cards','cardCount','card_count']),expected=healthNumber(row,['expectedCards','expected_cards','officialTotal','official_total']),names=healthNumber(row,['chineseNames','chinese_names','translatedNames','translated_names']),rarities=healthNumber(row,['rarities','rarityCount','rarity_count']),images=healthNumber(row,['displayableImages','displayable_images']),imageUrls=healthNumber(row,['cardsWithImageUrls','cards_with_image_urls']),metricStatus=betaValue(row,['completeness','status','dataStatus','data_status'],t('未核定')),scope=typeof row.scope==='object'?betaValue(row,['scope.kind'],t('目前收錄資料')):betaValue(row,['scope','coverage','region'],t('目前收錄資料'));return`<article class="health-item" data-game="${e(id)}"><div class="health-item-heading"><b>${e(label)}</b><span>${cards===null?t('卡片數待補'):t('{n} 張',{n:cards.toLocaleString()})}</span></div><span class="health-scope">${e(t(scope))} · ${e(t(metricStatus))}</span>${healthMetric(t('中文名'),names,cards)}${healthMetric(t('稀有度'),rarities,cards)}${healthMetric(t('可顯示圖片'),images,cards,{showGap:true})}${healthMetric(t('已有圖片網址'),imageUrls,cards)}${expected===null?`<small class="health-status">${t('完整分母未核定，不顯示假完成率。')}</small>`:''}</article>`}).join('');section.innerHTML=`<summary>${t('資料完整度與圖片權利狀態')}</summary><div class="health-head"><div><b>${t('各遊戲分開檢視')}</b><span>${e(t('{total}；報告更新：{updated}',{total:totalLabel,updated}))}</span></div><span class="health-head-status">${e(data.metricStatus?.cards?t(data.metricStatus.cards):t('以目前資料列計算'))}</span></div><div class="health-grid">${items}</div><p class="health-note">${t('圖片是否可顯示依來源與目前權利狀態判斷；顯示圖片不等於已取得著作權授權。完整分母尚未核定的 IP 只顯示收錄量與欄位覆蓋，不把收錄量冒充完整度。')}<a href="#betaGuidanceTitle">${t('查看勘誤與權利通知方式')}</a></p>`;const betaUpdated=document.getElementById('betaUpdatedAt');if(betaUpdated&&data.updatedAt)betaUpdated.textContent=`${String(data.updatedAt).slice(0,10)} · ${t('覆蓋報告')}`}).catch(error=>{const totalLabel=enhancementCoverageLabel(null,Array.isArray(C?.cards)?C.cards.length:null);section.innerHTML=`<summary>${t('資料完整度與圖片權利狀態')}</summary><p class="health-note">${e(t('完整度報告暫時無法讀取：{error}；{total}；資料庫總數待核。',{error:error.message,total:totalLabel}))}</p>`})
}
function installReportTemplate(){const button=document.getElementById('copyReportTemplate');if(!button||button.dataset.ready)return;button.dataset.ready='1';button.onclick=async()=>{const template='CardSeek 勘誤／權利通知\n卡片 ID：\n官方卡號：\nIP／版本：\n來源網址：\n問題描述：\n可供核對的官方連結：';const status=document.getElementById('betaCopyStatus');try{await navigator.clipboard.writeText(template);if(status)status.textContent=t('已複製模板')}catch{if(status)status.textContent=t('目前無法自動複製，請依上方欄位手動整理')}}}
// ADR 0049：手機版單行緊湊頂欄（左側：遊戲 Logo 下拉＋版本下拉；右側：膠囊搜尋框＋圓形放大鏡鈕）。桌面版以 CSS 隱藏。
function installMobileCompactHeader(){
  const bar=document.querySelector('.top .bar'),searchBox=bar?.querySelector('.search'),regionSelect=$('browseRegion');
  if(!bar||!searchBox||$('mobileHeaderScope'))return;
  const host=document.createElement('div');host.id='mobileHeaderScope';host.className='mobile-header-scope';
  host.innerHTML=`<label class="mobile-scope-pill"><span class="sr-only">${t('切換遊戲')}</span><img id="mobileScopeLogo" src="/assets/brand/web/cardscope-rabbit-mark-96.webp" alt="" width="24" height="24"><select id="mobileGameSelect" aria-label="${e(t('切換卡牌遊戲'))}"></select></label><span class="mobile-scope-sep" aria-hidden="true">|</span><label class="mobile-region-pill"><span class="sr-only">${t('切換地區版本')}</span><select id="mobileRegionSelect" aria-label="${e(t('切換地區版本'))}"></select></label>`;
  searchBox.before(host);
  const gameSel=$('mobileGameSelect'),regSel=$('mobileRegionSelect'),logo=$('mobileScopeLogo');
  const sync=()=>{
    const choices=window.CARD_GAMES||[{id:'all',name:t('全遊戲')},{id:'pokemon',name:t('寶可夢')},{id:'onepiece',name:t('航海王')},{id:'yugioh',name:t('遊戲王')},{id:'weiss-schwarz',name:t('黑白雙翼')},{id:'haikyuu',name:t('排球少年')},{id:'dragonball-fw',name:t('七龍珠超')},{id:'union-arena',name:'UNION ARENA'}];
    const currentGame=typeof game!=='undefined'?game:'all';
    const gameSig=choices.map(c=>c.id).join('|');
    if(gameSel.dataset.sig!==gameSig){
      gameSel.dataset.sig=gameSig;
      gameSel.innerHTML=choices.map(c=>`<option value="${e(c.id)}">${e(c.id==='all'?t('全遊戲'):t(c.name))}</option>`).join('');
    }
    gameSel.value=currentGame;
    const visual=typeof window.gameNavImage==='function'?window.gameNavImage(currentGame):'/assets/brand/web/cardscope-rabbit-mark-96.webp';
    if(logo&&visual)logo.src=visual;
    // 在遊戲頁搜尋是跨遊戲、不分版本，隱藏無效的版本下拉避免誤導切換。
    const hideRegion=typeof activeSearch!=='undefined'&&Boolean(activeSearch)&&activeSearch.game!=='all';
    const regPill=regSel?.closest?.('.mobile-region-pill'),sep=host.querySelector('.mobile-scope-sep');
    if(regPill){regPill.hidden=hideRegion;regPill.style.display=hideRegion?'none':''}
    if(sep){sep.hidden=hideRegion;sep.style.display=hideRegion?'none':''}
    if(!hideRegion&&regionSelect){
      const opts=[...regionSelect.options].map(o=>`<option value="${e(o.value)}">${e(o.value==='all'?t('全版本'):o.textContent)}</option>`).join('');
      if(regSel.innerHTML!==opts)regSel.innerHTML=opts;
      regSel.value=regionSelect.value||'all';
    }
  };
  gameSel.onchange=()=>{if(typeof window.choose==='function')window.choose(gameSel.value);setTimeout(sync,30)};
  regSel.onchange=()=>{if(!regionSelect)return;regionSelect.value=regSel.value;regionSelect.dispatchEvent(new Event('change',{bubbles:true}));setTimeout(sync,30)};
  if(regionSelect)regionSelect.addEventListener('change',sync);
  document.addEventListener('cardscope:browse',sync);
  document.addEventListener('cardscope:search',sync);
  if(typeof MutationObserver!=='undefined'&&document.body)new MutationObserver(sync).observe(document.body,{attributes:true,attributeFilter:['data-game','data-view']});
  sync();
  window.syncMobileHeaderScope=sync;
}

installTrendTransparency();
installReportTemplate();
installFeatureTour();
installCatalogHealth();
installRarityOptionMemory();
installDetailModalAccessibility();
syncDetailMode();
// 點擊繪師名稱：關閉詳細頁（含整組展示）並以繪師參數搜尋站內卡片
document.addEventListener('click',event=>{
  const artistBtn=event.target?.closest?.('[data-illustrator-search]');if(!artistBtn)return;
  const artist=String(artistBtn.dataset.illustratorSearch||'').trim();if(!artist)return;
  if($('stripShowcase')?.classList.contains('open'))closeStripShowcase({restoreFocus:false});
  window.closeCardDetail?.();
  if(typeof window.searchByIllustrator==='function')window.searchByIllustrator(artist);
  else{const q=$('q');if(q){q.value=artist;$('go')?.click()}}
});
// 頂端列（上一張／下一張／跳到價格）在 #detail 之外，換卡重畫時焦點不會掉
document.addEventListener('click',event=>{
  if(!event.target.closest?.('#modal'))return;
  const step=event.target.closest?.('[data-card-step]');if(step&&!step.disabled)return openAdjacentCard(Number(step.dataset.cardStep));
  if(event.target.closest?.('[data-detail-jump]'))jumpToPrice();
});
// 卡牆重畫（換系列、篩選、載入更多、收藏單張重畫）後，標記與「3 / 48」跟著更新
if($('cards')&&typeof MutationObserver==='function'){let frame=0;new MutationObserver(()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;syncWall()})}).observe($('cards'),{childList:true,subtree:true})}
// 手機／平板的全螢幕詳細頁：左右滑換卡（走勢圖、表格、輸入元件上的橫向手勢、螢幕邊緣的返回手勢不算）
(()=>{let start=null,last=null;
  // 手指落在「你可能有興趣」整區（含上一張／下一張那排）、卡片列、插畫列（就算目前沒超出寬度）或任何可左右捲動的區塊：橫向手勢是捲那一列，不換卡。外層 .dialog 不算，否則展開說明氣泡撐寬時整頁都不能滑
  // 觸控目標若是文字節點，先轉回父元素才不會因缺少 closest／classList 而失敗或漏判。
  const inScrollX=el=>{if(el?.nodeType===3)el=el.parentElement;for(;el&&el.id!=='modal'&&!el.classList?.contains('dialog');el=el.parentElement){if(el.scrollWidth>el.clientWidth+1&&/auto|scroll/.test(getComputedStyle(el).overflowX))return true}return false};
  document.addEventListener('touchstart',event=>{const t=event.touches[0],target=event.target?.nodeType===3?event.target.parentElement:event.target;start=!target?.closest?.('#modal')||window.detailMode()!=='page'||event.touches.length!==1||$('cardZoom')?.classList.contains('open')||$('stripShowcase')?.classList.contains('open')||t.clientX<32||t.clientX>innerWidth-32||target.closest?.('.detail-related,.shelf,.art-strip,.ptl-chart,.version-prices,.ptl-table,input,select,textarea,[role="slider"],[role="region"]')||inScrollX(target)?null:{x:t.clientX,y:t.clientY};last=null},{passive:true});
  // 記錄最後移動座標，避免 touchend 缺少 changedTouches 時無法判定滑動距離
  document.addEventListener('touchmove',event=>{if(!start||event.touches?.length!==1)return;const t=event.touches[0];last={clientX:t.clientX,clientY:t.clientY}},{passive:true});
  document.addEventListener('touchend',event=>{if(!start)return;const c=event.changedTouches?.[0],t=c&&Number.isFinite(c.clientX)&&Number.isFinite(c.clientY)?c:last,s=start;start=null;last=null;if(!t)return;const dx=t.clientX-s.x,dy=t.clientY-s.y;if(Math.abs(dx)>=56&&Math.abs(dx)>Math.abs(dy)*1.4)openAdjacentCard(dx<0?1:-1)},{passive:true});
  // iOS 系統接管手勢（邊緣返回等）時只送 touchcancel，不清起點會讓下一次觸控誤判成滑動
  document.addEventListener('touchcancel',()=>{start=null;last=null},{passive:true});
})();
installViewToggle();
installCardUtilities();
installMobileCompactHeader();
// 分頁標題跟著內容走：換頁面種類（body data-*）、開關詳細頁（#modal class）、瀏覽／搜尋事件時重算。
if(typeof MutationObserver!=='undefined'&&document.body){const watch=(node,filter)=>node&&new MutationObserver(syncPageTitle).observe(node,{attributes:true,attributeFilter:filter});watch($('modal'),['class']);watch(document.body,['data-view','data-game']);const picked=$('selectedProduct');if(picked)new MutationObserver(syncHeadingHierarchy).observe(picked,{attributes:true,attributeFilter:['class'],childList:true})}
syncHeadingHierarchy();
document.addEventListener('cardscope:browse',syncPageTitle);document.addEventListener('cardscope:search',syncPageTitle);
if(currentCardRows.length)cards(currentCardRows,true);
// Phone bottom bar: jump to sections that already exist on the page (探索 also focuses the search box).
document.querySelectorAll('nav.bottom [data-jump]').forEach(button=>{button.onclick=()=>{
  const behavior=prefersReducedMotion()?'auto':'smooth';
  if(button.dataset.jump==='q'){scrollTo({top:0,behavior});$('q')?.focus({preventScroll:true});return}
  const target=$(button.dataset.jump)?.getClientRects().length?$(button.dataset.jump):button.dataset.jump==='cardTools'?$('cards'):null;
  target?.scrollIntoView({block:'start',behavior});
}});
// The watchlist only exists inside a game's card view; hide 我的 while there is nothing to jump to.
const bottomWatchlist=document.querySelector('nav.bottom [data-jump="watchlistSummary"]');
if(bottomWatchlist&&$('cardTools')&&typeof ResizeObserver==='function')new ResizeObserver(()=>{bottomWatchlist.hidden=!$('watchlistSummary')?.getClientRects().length}).observe($('cardTools'));
// Return focus to the tile of the card last shown (arrow keys can move past the one that was opened).
window.installDialogFocus?.($('modal'),{initialFocus:()=>$('close'),trap:()=>window.detailMode()!=='panel',returnTarget:()=>detailReturnCardId&&[...document.querySelectorAll('[data-card-open]')].find(item=>item.dataset.cardOpen===String(detailReturnCardId))});

// An Escape already handled (the zoom view closes itself first) must not also close the detail. Closing the detail on Escape lives in navigation-state.js (it knows the history entry); here only the zoom view and the arrow keys.
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&$('stripShowcase')?.classList.contains('open')){event.preventDefault();event.stopPropagation();closeStripShowcase()}},true);
document.addEventListener('keydown',event=>{if(event.defaultPrevented)return;if($('stripShowcase')?.classList.contains('open'))return;if(event.key==='Escape'&&$('cardZoom')?.classList.contains('open')){closeCardZoom();return}if(!$('modal')?.classList.contains('open')||$('cardZoom')?.classList.contains('open'))return;const step={ArrowLeft:-1,ArrowRight:1}[event.key];if(step&&canStepWithKey(event))openAdjacentCard(step)});

const referencePriceStyle=document.createElement('style');
referencePriceStyle.textContent=`
  .card-reference{position:relative;z-index:2;width:fit-content;max-width:100%}
  .card-reference{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 4px;white-space:normal;font-variant-numeric:tabular-nums}.card-reference .cr-amount{white-space:nowrap}.card-reference .cr-src,.card-reference .cr-var,.card-reference .cr-original{font-size:.7em;font-weight:500;color:var(--v2-ink-2,#5A5348);max-width:100%;overflow-wrap:anywhere}.card-reference .cr-var{min-width:0;overflow:hidden;text-overflow:ellipsis}.card:not(.card-list) .card-reference .cr-original{display:none}
  .card-reference:focus-visible{outline:3px solid var(--y,#ffe500);outline-offset:2px}
  .card-reference .cr-chg{font-size:.78em;font-weight:700;min-width:0;overflow:hidden}.cr-up{color:#C4000F}.cr-down{color:#1F6F43}.cr-flat{color:#5A5348}
  .detail-price{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;width:100%;margin:0 0 10px;padding:8px 10px;border:1px solid var(--lc-hair,#d9d1c0);border-radius:8px;background:#fff;color:inherit;text-align:left;cursor:pointer}.detail-price:hover{border-color:var(--ink,#171717)}.detail-price:focus-visible{outline:3px solid var(--y,#ffe500);outline-offset:2px}
  .detail-price .dp-amount{font-size:24px;line-height:1.2;font-variant-numeric:tabular-nums}.detail-price .dp-chg{font-size:14px;font-weight:700}.detail-price .dp-note{flex-basis:100%;font-size:12px;color:var(--lc-ink-2,#5A5348)}
  .card-reference-tip{display:none;position:absolute;left:0;bottom:calc(100% + 4px);width:max-content;max-width:min(240px,80vw);padding:6px 9px;border-radius:8px;background:#171717;color:#fff;font:500 12px/1.4 system-ui,"Noto Sans TC",sans-serif;white-space:normal;box-shadow:0 2px 8px #0006;pointer-events:none}
  .card-reference:hover .card-reference-tip,.card-reference:focus-visible .card-reference-tip,.card-reference:active .card-reference-tip{display:block}
  .version-prices{max-width:100%;overflow-x:auto;margin:8px 0 14px;border:1px solid var(--line,#e5e5e5);border-radius:10px;-webkit-overflow-scrolling:touch}
  .version-prices:focus-visible{outline:3px solid var(--y,#ffe500);outline-offset:2px}
  .version-price-table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
  .version-price-table th,.version-price-table td{padding:8px 6px;border-bottom:1px solid var(--line,#e5e5e5);text-align:left;vertical-align:top}
  .version-price-table thead th{background:#F7F3EA;font-size:12px}
  .version-price-table tbody tr:last-child>*{border-bottom:0}
  .version-price-table th[scope=row]{font-weight:400}
  .version-price-table small{display:block;color:var(--muted,#666);font-size:11px}
  .version-price-table .vp-price{text-align:right;white-space:nowrap}
  .version-price-table td.vp-price b{font-size:14px}
  .version-price-table .vp-same{border-top-color:transparent}
  .version-price-table .vp-none{color:var(--muted,#666)}
`;
document.head.append(referencePriceStyle);
const detailTabsStyle=document.createElement('style');
detailTabsStyle.textContent=`.rarity-code{text-decoration:none;cursor:help}.rarity-full{font-size:12px}.detail-meta{margin:0 0 14px}`;
document.head.append(detailTabsStyle);
const seriesProgressStyle=document.createElement('style');
seriesProgressStyle.textContent=`.series-progress{display:grid;gap:8px;flex:1 1 100%;width:100%;margin-top:8px;padding:10px 12px;border:1px solid #D9D1C0;border-radius:10px;background:#FBF9F4;color:#1F1B16;box-sizing:border-box}.series-progress[hidden]{display:none}.series-progress-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px}.series-progress-row span{font-variant-numeric:tabular-nums}.series-progress #missingOnly{min-height:44px;margin-left:auto}.series-progress #copyMissing{min-height:44px;margin-left:auto;padding:8px 14px;border:1px solid #1F1B16;border-radius:8px;background:#fff;color:#1F1B16;font:600 14px/1.2 inherit;cursor:pointer;max-width:100%;box-sizing:border-box}.series-progress #copyMissing:hover:not(:disabled){background:#F3ECE0}.series-progress #copyMissing:disabled{opacity:.65;cursor:wait}.series-progress #copyMissing:focus-visible{outline:3px solid var(--y,#ffe500);outline-offset:2px}.copy-list-dialog{width:min(520px,calc(100vw - 24px));max-width:100%;padding:16px;border:1px solid #D9D1C0;border-radius:12px;background:#fff;color:#1F1B16;box-sizing:border-box}.copy-list-dialog::backdrop{background:rgba(23,23,23,.55)}.copy-list-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px}.copy-list-head h2{margin:0;font-size:16px}.copy-list-close{min-width:44px;min-height:44px;border:1px solid #D9D1C0;border-radius:8px;background:#fff;color:#1F1B16;font-size:20px;line-height:1;cursor:pointer}.copy-list-note{margin:0 0 8px;font-size:13px;color:#5A5348}.copy-list-text{width:100%;min-height:220px;padding:10px;border:1px solid #D9D1C0;border-radius:8px;font:13px/1.5 ui-monospace,SFMono-Regular,Consolas,monospace;box-sizing:border-box;resize:vertical}.series-progress-bar{height:10px;border-radius:999px;background:#E6DFCE;overflow:hidden}.series-progress-bar i{display:block;height:100%;border-radius:999px;background:#1F1B16}.coll-series-list{display:grid;gap:10px;margin:0;padding:0;list-style:none}.coll-series-list li{display:grid;gap:4px}.coll-series-name{font-weight:700;overflow-wrap:anywhere}.coll-series-count{font-size:13px;color:#5A5348;font-variant-numeric:tabular-nums}.coll-import{display:grid;gap:8px;padding:12px;border:2px solid #D49B1B;border-radius:10px;background:#FFF8E7;color:#1F1B16}.coll-import h3,.coll-import p{margin:0}.coll-import ul{margin:6px 0 0;padding-left:20px}.coll-import summary{min-height:44px;display:flex;align-items:center;cursor:pointer}.coll-replace{display:flex;align-items:center;gap:8px;min-height:44px}.coll-replace input{width:20px;height:20px;flex:none}.coll-lost p{text-wrap:balance}.coll-lost ul{max-height:240px;overflow:auto}.coll-lost button{justify-self:start;min-height:44px}#collLostHost:empty,body:not([data-view="collection"]) #collLostHost{display:none}.coll-import-actions{display:flex;flex-wrap:wrap;gap:8px}.coll-import-actions button,.coll-lost button{min-height:44px}.coll-lost li button{margin:4px 0 4px 8px}`;
document.head.append(seriesProgressStyle);

// 「我的收藏」是獨立一頁（?view=collection；window.openCollection 走 navigation-state.js 的 window.openView，網址與上一頁由它管）。免登入（ADR 0045），資料只在這台裝置。
// 左側欄只列有收藏的遊戲／系列；中間是卡牆（階段 3 的卡片與工具列，資料來自本機快照）；點卡開右側側板，品況・閃卡版本・備註在側板（renderDetailCollect）；匯出入、CSV、各系列進度收在工具列右邊的「管理」選單。
const collectionUi={prices:{},priceMeta:null,pricesState:'idle',failed:new Set(),progress:'',pending:null,filter:{game:'',series:'',list:''},showSeries:false,active:false};
const sharedListUi={key:'',kind:'coll',ids:[],rows:[],prices:{},priceMeta:null,state:'idle',seq:0};
const COLLECTION_REASONS={slab:t('鑑定卡不計入'),['no-estimate']:t('暫不估價'),none:t('尚無參考價（平價卡或無來源）'),choose:t('請選擇版本'),['no-match']:t('所選版本沒有對應的參考價')};
function collectionItems(){return CS.itemsFromLegacy([],watchlist,watchlistMeta).filter(item=>item.quantity>0)}
function collectionEntries(){return CS.itemsFromLegacy([],watchlist,watchlistMeta).filter(item=>item.quantity>0||item.wish)}
const inCollectionView=()=>document.body?.dataset?.view==='collection';
const inSharedListView=()=>document.body?.dataset?.view==='list';
// 收藏頁的狀態列是 #collStatus；其他頁（在側板改品況）沒有這個節點，改用螢幕閱讀器的播報區。
const collectionStatus=text=>{collectionUi.progress=text||'';const node=$('collStatus');if(node)node.textContent=collectionUi.progress;else if(text)announceCollect(text)};
function finishLabel(key){return key===''?t('未指定'):(typeof MARKET_VARIANTS!=='undefined'&&MARKET_VARIANTS[key])||key}
// 這張卡只有一種價格版本時，版本欄預設選它（只是顯示，不寫入；估值本來就會用唯一的版本）。
function shownFinish(item){return item.finish||CS.soleFinish((collectionUi.prices[item.id]||[]).filter(price=>!price.stale))}
function finishChoices(item){const seen=new Set(),keys=['',...(collectionUi.prices[item.id]||[]).map(price=>price.variant).filter(Boolean),...COMMON_FINISHES];if(item.finish&&!keys.some(key=>CS.finishKey(key)===CS.finishKey(item.finish)))keys.push(item.finish);return keys.filter(key=>!seen.has(CS.finishKey(key))&&seen.add(CS.finishKey(key)))}
// 伺服器把超過 14 天的快照標 stale:true（與詳細頁及 DB RPC 同規則，ADR 0064）：估值只用新鮮的；過期的仍在 collectionUi.prices 裡，只在各卡列標「已過期」。
// 依目前分頁（全部／願望單／可換）過濾後重算總值；願望單可能數量為 0，計價以 1 張代入。
function collectionValuation(listMode=collectionUi?.filter?.list||''){const fresh={};for(const [id,list] of Object.entries(collectionUi.prices))fresh[id]=list.filter(price=>!price.stale);const owned=collectionItems().map(item=>({...item,quantity:item.quantity||1})),entries=listMode==='wish'?(typeof collectionEntries==='function'?collectionEntries():owned).filter(item=>item.wish).map(item=>({...item,quantity:1})):listMode==='trade'?owned.filter(item=>item.trade>0):owned,priceable=entries.filter(item=>!item.versionUnconfirmed&&!watchlistMeta[item.id]?.versionUnconfirmed&&!watchlistMeta[item.id]?.printingUnconfirmed);return{...CS.valuate(priceable,fresh,shopPrices(priceable)),mine:CS.refTotal(priceable),unconfirmed:entries.length-priceable.length}}
// 日圓參考價的換算匯率：收藏頁查價時會一起拿到；其他頁第一次要用時才查一次，查不到就只顯示日圓。
let usdRate=0,jpyRate=0,jpyRateRequest=null,jpyRetryAt=0;
function loadJpyRate(){
  if(Date.now()<jpyRetryAt)return;// 剛失敗過：一分鐘內不再問，免得每打一個字就查一次
  return jpyRateRequest??=fetch('/api/exchange-rates').then(r=>{if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json()}).then(body=>{usdRate=Number(body.data?.rates?.USD)||0;jpyRate=Number(body.data?.rates?.JPY)||0;if(jpyRate){refreshCollectionValue();renderTradeCalcSummary()}}).catch(()=>{jpyRateRequest=null;jpyRetryAt=Date.now()+60000});
}
const yenText=value=>`¥${Math.round(value).toLocaleString('en-US')}`;
// 日圓換成使用者選的幣別；日文介面或還沒有匯率時是空字串。
function jpyTwd(jpy){
  const rate=Number(collectionUi.priceMeta?.exchangeRates?.rates?.JPY)||jpyRate;
  if(typeof I18N!=='undefined'&&I18N.lang==='ja')return '';
  if(!rate){loadJpyRate();return ''}
  return localPrice(jpy*rate);
}
function jpyText(jpy){
  const amount=jpyTwd(jpy);
  return yenText(jpy)+(amount?t('（約 {amount}）',{amount}):'');
}
const parseJpy=value=>Math.min(CS.LIMITS.refJpyMax,Number(String(value??'').normalize('NFKC').replace(/\D/g,''))||0);
function myPriceNote(meta){return meta?.refJpy>0?[jpyText(meta.refJpy),meta.refDate?t('{date} 填寫',{date:meta.refDate}):''].filter(Boolean).join(' · '):t('只有你看得到，會用在收藏總值和面交計算機。')}
function myPriceHtml(key){
  if(!watchQuantity(key))return `<p class="dqs-hint">${t('收藏這張卡後，可以在這裡記下你查到的日圓價。')}</p>`;
  const meta=watchlistMeta[key]||{};
  return `<label>${t('我的參考價（日圓）')}<input type="text" inputmode="numeric" maxlength="11" value="${meta.refJpy>0?e(meta.refJpy):''}" data-coll-field="refJpy" aria-describedby="myPriceNote" autocomplete="off"></label><p class="dqs-hint" id="myPriceNote">${e(myPriceNote(meta))}</p>`;
}
function reasonText(id,reason){return watchlistMeta[id]?.ambiguous?t('請先選擇卡片版本'):COLLECTION_REASONS[reason]||''}
function rowPriceHtml(item,valuation){
  const state=collectionUi.pricesState,entry=valuation.perEntry[item.id];
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  if(watchlistMeta[item.id]?.ambiguous||watchlistMeta[item.id]?.versionUnconfirmed||watchlistMeta[item.id]?.printingUnconfirmed)return `<span class="coll-skip">${t('未計入：請先選擇卡片版本')}</span>`;
  if(state==='loading'||state==='idle')return `<span class="meta">${t('查詢參考價中…')}</span>`;
  if(state==='error'||!entry)return '';
  const priceLine=(provider,price,stale)=>`<span class="${stale?'coll-skip':'coll-price-line'}">${t('{provider} 參考價 {currency} {amount}',{provider:e(t(CS.PROVIDER_LABELS[provider])),currency:e(price.currency),amount:Number(price.amount).toLocaleString()})}${Number.isFinite(price.amountTwd)?t('（約 {amount}）',{amount:e(fmtMoney(price.amountTwd))}):''} · ${provider==='tcgplayer'?`${t('近全新品相')} · `:''}${e(price.snapshotDate)}${stale?` · <b>${t('已過期')}</b>${t('，不計入')}`:''}</span>`,used=entry.counted[0];
  if(used?.provider==='snkrdunk')return `<span class="coll-price-line">${watchlistMeta[item.id]?.region==='TW'?t('日本行情'):t('日本鞋店')} ${e(yenText(used.price.amount))}${Number.isFinite(used.price.amountTwd)?t('（約 {amount}）',{amount:e(fmtMoney(used.price.amountTwd))}):''} · ${t('A 品')}${watchlistMeta[item.id]?.region==='TW'?` · ${t('台灣成交價可能不同')}`:''}</span>`;
  const seen=new Set(),stale=(collectionUi.prices[item.id]||[]).filter(price=>price.stale&&price.provider!==used?.provider&&(!item.finish||CS.finishKey(price.variant)===CS.finishKey(item.finish))&&!seen.has(price.provider)&&seen.add(price.provider)).map(price=>priceLine(price.provider,price,true)).join('');
  if(!used)return `<span class="coll-skip">${t('未計入：{reason}',{reason:e(entry.reason==='no-estimate'?reasonText(item.id,entry.reason):stale?t('參考價已過期（超過 14 天）'):reasonText(item.id,entry.reason))})}</span>${entry.reason==='no-estimate'?'':stale}`;
  return priceLine(used.provider,used.price,false)+stale+(watchlistMeta[item.id]?.region==='JP'&&shopReady()?`<span class="coll-skip">${t('沒有可用的日本鞋店價，先用歐美參考價')}</span>`:'');
}
function valueHtml(valuation){
  const state=collectionUi.pricesState;
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  if(!valuation?.total)return '';
  const mineBlock=valuation.mine?.entries>0?`<h3>${t('我的參考價')}</h3><p>${t('已填 {n} 款，合計',{n:valuation.mine.entries})} <b>${e(jpyText(valuation.mine.jpy))}</b></p><p class="meta">${t('你自己填的日圓價，和平台參考價分開算，不相加。')}</p>`:'';
  if(state==='loading'||state==='idle')return `<h3>${t('參考總值')}</h3><p class="meta">${t('正在查詢參考價…')}</p>${mineBlock}`;
  if(state==='error')return `<h3>${t('參考總值')}</h3><p class="meta">${t('參考價暫時無法取得，不影響收藏本身。')}</p>${mineBlock}`;
  const fx=collectionUi.priceMeta?.exchangeRates,sum=valuationSum(valuation),sums=Object.entries(CS.SOURCE_LABELS).filter(([key])=>valuation.byProvider[key]).map(([key,label])=>{const row=valuation.byProvider[key];return `<li><span>${e(t(label))}</span><b>${t('約 {amount}',{amount:e(fmtMoney(row.twd))})}</b><small>${t('{n} 款',{n:row.entries})}${row.missingFx?t('；{n} 款缺匯率未換算',{n:row.missingFx}):''}</small></li>`}).join('');
  const cost=valuation?.cost,both=Object.values(cost?.byProvider||{}).reduce((all,row)=>({twd:all.twd+row.twd,cost:all.cost+row.cost}),{twd:0,cost:0}),a=Math.round(both.twd),b=Math.round(both.cost),diff=a-b,sign=diff<0?'−':'+',costRow=b>0?`<p>${t('參考總值 NT$ {price}，成本 NT$ {cost}，帳面 {sign}NT$ {diff}（{sign}{pct}%）',{price:a.toLocaleString(),cost:b.toLocaleString(),sign,diff:Math.abs(diff).toLocaleString(),pct:Math.abs(Math.round(diff/b*100))})}</p>`:'';
  const costBlock=cost?.entries>0?`<h3>${t('購入成本')}</h3><p>${t('已填 {n} 款，合計',{n:cost.entries})} <b>NT$ ${Math.round(cost.total).toLocaleString()}</b></p>${costRow}<p class="meta">${t('只比較同時有成本與參考價的卡；參考價不是成交價。')}</p>`:'';
  const historyBlock=collectionUi?.filter?.list?'':valueHistoryHtml(readValueHistory());
  return `<h3>${t('參考總值')}</h3>${sums?`<p><b>${t('約 {amount}',{amount:e(fmtMoney(sum.twd))})}</b></p><ul class="coll-sums">${sums}</ul>`:`<p>${t('目前沒有可計入的參考價。')}</p>`}<p class="meta">${t('{counted}／{total} 款有參考價',{counted:valuation.counted,total:valuation.total})}${valuation.uncounted.length?t('；其餘 {n} 款未計入（原因標在各卡）',{n:valuation.uncounted.length}):''}。${valuation.dateFrom?t('快照日期 {from}{to}。',{from:e(valuation.dateFrom),to:valuation.dateTo!==valuation.dateFrom?t(' 至 {date}',{date:e(valuation.dateTo)}):''}):''}${t('每張卡只算一個價格：有日本鞋店成交價就用它，沒有才用歐洲、再來美國的參考價。品況不調整價格。')}${valuation.byProvider.tcgplayer?t('TCGplayer 參考價大約是近全新品相的行情，有磨損的卡通常便宜很多。'):''}${fx?.source==='fallback'?t('匯率為備用值，僅供概略。'):fx?.updatedAt?t('匯率日期 {date}。',{date:e(fx.updatedAt)}):''}</p>${shopReady()?'':`<p class="meta">${t('日本鞋店價暫時讀不全，缺的先用歐美參考價，今天的總值不記進走勢。')}</p>`}<p class="meta">${valuation.byProvider.snkrdunk?`${t('SNKRDUNK 日本成交價，A 品單卡；不是台灣行情')}。`:''}${e(collectionUi.priceMeta?.note?t(collectionUi.priceMeta.note):t('參考價不是成交價或台灣行情。'))}</p>${mineBlock}${costBlock}${historyBlock}`;
}
// 總值歷史（只存在這台裝置）：每天開收藏頁查價成功時記一筆，最多保留 400 天。p.main 是現在的總值；p.cardmarket、p.tcgplayer 是改算法（ADR 0071）以前各來源分開算的，只留著畫舊的線。
const VALUE_HISTORY_KEY='cardscope-value-history',VALUE_HISTORY_MAX=400,VALUE_HISTORY_DAY=/^\d{4}-\d{2}-\d{2}$/,VALUE_HISTORY_COLORS={main:'var(--v2-ink,#211C17)',cardmarket:'#857C70',tcgplayer:'#B8860B'};
function localDateKey(now=new Date()){
  const d=now instanceof Date?now:new Date(now);if(Number.isNaN(d.getTime()))return'';
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function readValueHistory(){
  try{
    const raw=JSON.parse(uiLocal.get(VALUE_HISTORY_KEY,'[]'));if(!Array.isArray(raw))return[];
    const out=[];
    for(const row of raw){
      if(!row||typeof row!=='object'||Array.isArray(row)||typeof row.d!=='string'||!VALUE_HISTORY_DAY.test(row.d)||Number.isNaN(Date.parse(row.d))||!row.p||typeof row.p!=='object'||Array.isArray(row.p))return[];
      const p={};
      for(const [k,v] of Object.entries(row.p)){if(typeof v!=='number'||!Number.isFinite(v)||v<0)return[];p[k]=Math.round(v)}
      if(typeof row.n!=='number'||!Number.isFinite(row.n)||row.n<0||typeof row.t!=='number'||!Number.isFinite(row.t)||row.t<0||typeof row.c!=='number'||!Number.isFinite(row.c)||row.c<0)return[];
      out.push({d:row.d,p,n:Math.round(row.n),t:Math.round(row.t),c:Math.round(row.c)});
    }
    return out.sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:0).slice(-VALUE_HISTORY_MAX);
  }catch{return[]}
}
function recordValueHistory(valuation,now=new Date()){
  if(!valuation||!(valuation.total>0))return[];
  const sum=valuationSum(valuation);
  if(!shopReady()||sum.missingFx||collectionUi.priceMeta?.exchangeRates?.source==='fallback')return[];// 價格或匯率不齊的那天不記，免得走勢出現假的漲跌
  const d=localDateKey(now);if(!d)return[];
  const p=sum.entries?{main:Math.round(sum.twd)}:{};
  const entry={d,p,n:Math.round(valuation.counted||0),t:Math.round(valuation.total||0),c:Math.round(valuation.cost?.total||0)};
  const list=readValueHistory().filter(row=>row.d!==d);list.push(entry);list.sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:0);
  const trimmed=list.length>VALUE_HISTORY_MAX?list.slice(list.length-VALUE_HISTORY_MAX):list;
  try{uiLocal.set(VALUE_HISTORY_KEY,JSON.stringify(trimmed))}catch{}
  return trimmed;
}
function valueHistoryHtml(history){
  if(!Array.isArray(history)||!history.length)return '';
  const marketNote=`<p class="meta">${t('加入日本行情後總值會變高，不是漲價。')}</p>`;
  if(history.length===1)return `<h3>${t('總值走勢（這台裝置）')}</h3>${marketNote}<p class="meta">${t('明天起會開始畫走勢（每天開收藏頁記一次）')}</p>`;
  const series=Object.entries({main:'參考總值',...CS.PROVIDER_LABELS}).map(([key,label])=>({key,label:t(label),color:VALUE_HISTORY_COLORS[key],pts:history.map(row=>typeof row.p?.[key]==='number'&&Number.isFinite(row.p[key])?{d:row.d,v:row.p[key]}:null).filter(Boolean)})).filter(s=>s.pts.length>0);
  if(!series.length)return '';
  const allVals=series.flatMap(s=>s.pts.map(pt=>pt.v)),minVal=Math.min(...allVals),maxVal=Math.max(...allVals);
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  const maxLabel=fmtMoney(maxVal),minLabel=fmtMoney(minVal);
  const W=320,H=120,padL=Math.min(110,Math.max(48,Math.ceil(Math.max(maxLabel.length,minLabel.length)*6+10))),padR=66,padT=14,padB=22,pw=W-padL-padR,ph=H-padT-padB;
  const from=Date.parse(history[0].d),days=Date.parse(history.at(-1).d)-from,xOf=d=>padL+(days?(Date.parse(d)-from)/days*pw:pw/2),yOf=v=>maxVal===minVal?padT+ph/2:padT+ph-(v-minVal)/(maxVal-minVal)*ph;
  const usedY=[];
  const lines=series.map(s=>{
    const poly=s.pts.length>=2?`<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"${s.key==='main'?'':' stroke-dasharray="5 4"'} points="${s.pts.map(pt=>`${xOf(pt.d).toFixed(1)},${yOf(pt.v).toFixed(1)}`).join(' ')}"/>`:'';
    const last=s.pts.at(-1),lx=xOf(last.d),ly=yOf(last.v),dot=`${poly}<circle cx="${lx.toFixed(1)}" cy="${ly.toFixed(1)}" r="3" fill="${s.color}"/>`;
    if(last.d!==history.at(-1).d)return dot;// 停在以前的線不寫金額，免得蓋住現在的線
    let ty=ly+3.5;if(usedY.some(y=>Math.abs(y-ty)<11))ty=ty+11<=H-padB+2?ty+11:Math.max(10,ty-11);usedY.push(ty);
    return `${dot}<text x="${(lx+5).toFixed(1)}" y="${ty.toFixed(1)}" font-size="10" font-weight="700" fill="${s.color}">${e(fmtMoney(last.v))}</text>`;
  }).join('');
  const grid=`<line x1="${padL}" y1="${padT}" x2="${W-padR}" y2="${padT}" stroke="var(--v2-line,#E6E0D4)" stroke-width="1"/><line x1="${padL}" y1="${padT+ph}" x2="${W-padR}" y2="${padT+ph}" stroke="var(--v2-line,#E6E0D4)" stroke-width="1"/>`;
  const yLabels=`<text x="${padL-4}" y="${padT+4}" font-size="10" fill="var(--v2-ink-2,#5A5348)" text-anchor="end">${e(maxLabel)}</text>${maxVal!==minVal?`<text x="${padL-4}" y="${padT+ph+3}" font-size="10" fill="var(--v2-ink-2,#5A5348)" text-anchor="end">${e(minLabel)}</text>`:''}`;
  const xLabels=`<text x="${padL}" y="${H-4}" font-size="10" fill="var(--v2-ink-2,#5A5348)" text-anchor="start">${e(history[0].d)}</text><text x="${W-padR}" y="${H-4}" font-size="10" fill="var(--v2-ink-2,#5A5348)" text-anchor="end">${e(history.at(-1).d)}</text>`;
  const primary=series[0].pts,ariaLabel=t('總值走勢：從 {fromDate} 的 {fromVal} 到 {toDate} 的 {toVal}',{fromDate:primary[0].d,fromVal:fmtMoney(primary[0].v),toDate:primary.at(-1).d,toVal:fmtMoney(primary.at(-1).v)});
  const legend=series.length>1?`<div class="coll-history-legend" aria-hidden="true">${series.map(s=>`<span><i class="coll-hist-${e(s.key)}"></i>${e(s.label)}</span>`).join('')}</div>`:'';
  const since=series.length>1&&series[0].key==='main'?`<p class="meta">${t('{date} 起總值改成優先用日本行情，和之前的虛線不能直接比。',{date:e(series[0].pts[0].d)})}</p>`:'';
  return `<h3>${t('總值走勢（這台裝置）')}</h3>${marketNote}${legend}${since}<svg role="img" aria-label="${e(ariaLabel)}" class="coll-history-svg" viewBox="0 0 ${W} ${H}" width="100%" height="120">${grid}${yLabels}${xLabels}${lines}</svg>`;
}
// 每張卡只算在一個來源裡，所以各來源小計加起來就是總值（ADR 0071）。
function valuationSum(valuation){return Object.values(valuation.byProvider).reduce((sum,row)=>({twd:sum.twd+row.twd,entries:sum.entries+row.entries,missingFx:sum.missingFx+row.missingFx}),{twd:0,entries:0,missingFx:0})}
function valueSumText(valuation){
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  const sum=valuationSum(valuation),shop=valuation.byProvider.snkrdunk?.entries||0;if(!sum.entries)return t('目前沒有可計入的參考價');
  const mix=[[t('日本行情'),shop],[t('歐美參考價'),sum.entries-shop]].filter(([,n])=>n).map(([label,n])=>`${label} ${t('{n} 款',{n})}`).join('・');
  return t('參考總值：{sums}',{sums:`${t('約 {amount}',{amount:fmtMoney(sum.twd)})} · ${mix}`})+(shopReady()?'':` · ${t('日本鞋店價暫時讀不全')}`);
}
// 收藏頁摘要裡的一行參考總值（詳細的小計、來源、日期、匯率收在旁邊的 ⓘ，內容是上面的 valueHtml）。
function collectionValueLine(valuation){
  const state=collectionUi.pricesState;
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  const mine=valuation?.mine?.entries>0?t('；我的參考價 {n} 款 {amount}',{n:valuation.mine.entries,amount:jpyText(valuation.mine.jpy)}):'';
  const cost=mine+(valuation?.cost?.entries>0?t('；已填成本 {n} 款 NT$ {amount}',{n:valuation.cost.entries,amount:Math.round(valuation.cost.total).toLocaleString()}):'');
  const summary=state==='loading'||state==='idle'?t('參考總值查詢中…'):state==='error'?t('參考價暫時無法取得'):valueSumText(valuation);
  return e(summary+cost)+(valuation?.unconfirmed?` <span>· ${e(t('另有 {n} 款版本未確認，未計入',{n:valuation.unconfirmed}))}</span>`:'');
}
// 側板裡這張卡的參考價列（只有收藏頁查過價格才有）。
function panelPriceHtml(key){const item=(typeof collectionEntries==='function'?collectionEntries():collectionItems()).find(row=>row.id===key);return item&&collectionUi.pricesState==='ready'&&collectionUi.prices[key]?rowPriceHtml(item,collectionValuation()):''}
function refreshCollectionValue(){
  const valuation=collectionValuation(),count=$('collSumCount');
  const list=collectionUi.filter.list||'';/* 摘要跟著目前分頁：願望單數「徵」幾張，可換數可換的總張數 */
  if(count)count.textContent=list==='wish'?t('徵 {n} 張',{n:collectionEntries().filter(item=>item.wish).length}):list==='trade'?t('可換 {n} 張',{n:collectionItems().reduce((sum,item)=>sum+(item.trade>0?item.trade:0),0)}):t('共 {n} 張',{n:collectionTotal()});
  const line=$('collValue');if(line)line.innerHTML=collectionValueLine(valuation);
  const detail=$('collValueDetail');if(detail)detail.innerHTML=valueHtml(valuation);
  const myNote=$('myPriceNote');if(myNote)myNote.textContent=myPriceNote(watchlistMeta[myNote.closest('[data-my-price]').dataset.myPrice]);
  const price=document.querySelector('#detail [data-detail-collect] .coll-price');if(price)price.innerHTML=panelPriceHtml(price.closest('[data-detail-collect]').dataset.detailCollect);
}
// Alt-art versions can share region, set and number; add the id only when the label alone would not tell them apart.
function choiceLabels(choices,gameId){const labels=choices.map(choice=>[choice.cardId,[rn(choice.region,gameId),choice.set,choice.number,choice.rarity,choice.variant,choice.version,choice.pack].filter(Boolean).join(' · ')]);return labels.map(([cardId,label])=>[cardId,labels.filter(row=>row[1]===label).length>1?`${label} · ${cardId}`:label])}
// 卡牆的列：把本機快照整理成與 /api/cards 相同形狀，卡片、工具列、側板都沿用圖鑑那一套。還沒補到快照的卡先顯示「資料載入中」，由 resolveCollection 補齊。
const collectionGameName=id=>t(G(id).nameZh||(window.CARD_GAMES||[]).find(item=>item.id===id)?.name||id);
function collectionWallRow(item){
  const meta=watchlistMeta[item.id]||{},known=Boolean(meta.v),region=meta.region||item.region||'',seriesId=meta.seriesId||item.seriesId||'',variant={variantName:meta.version||''},
    rawNum=printedNumber(meta.game||item.game,meta.officialCardNumber),
    printingId=!meta.printingUnconfirmed&&(meta.printingId||item.printingId)?String(meta.printingId||item.printingId):'',
    pendingName=collectionUi.failed.has(item.id)?t('查無這張卡的資料（{id}）',{id:item.id}):t('卡片資料載入中（{id}）',{id:item.id});
  return{id:item.id,game:meta.game||item.game||'',region,seriesId,nameZh:known?meta.nameZh||'':pendingName,nameEn:known?meta.nameEn||'':'',nameJa:known?meta.nameJa||'':'',nameKo:known?meta.nameKo||'':'',officialCardNumber:rawNum,notPrinted:meta.notPrinted===true,rarity:meta.rarity||'',imageUrl:meta.image||'',physicalCardIds:[item.id],metadata:variant,
    printings:[{...(printingId?{id:printingId}:{}),cardId:item.id,region,seriesId,rarity:meta.rarity||'',localCardNumber:rawNum,imageUrl:meta.image||'',metadata:variant}],__collection:true,__ambiguous:Boolean(meta.ambiguous||meta.versionUnconfirmed||meta.printingUnconfirmed),__regionAmbiguous:Boolean(meta.versionUnconfirmed),__printingUnconfirmed:Boolean(meta.printingUnconfirmed)};
}
const collectionRowMatches=row=>{const filter=collectionUi.filter;return(!filter.game||row.game===filter.game)&&(!filter.series||row.seriesId===filter.series)};
// 側欄：有收藏的遊戲（後面是款數），選了某個遊戲才展開它底下有收藏的系列。選中＝粗體＋左側線（aria-pressed），不只靠顏色。
function collectionSideHtml(rows){
  if(!rows.length)return `<p class="meta coll-side-empty">${t('還沒有收藏')}</p>`;
  const filter=collectionUi.filter,games=new Map(),series=new Map(),order=new Map((window.CARD_GAMES||[]).map((item,index)=>[item.id,index]));
  rows.forEach(row=>{if(!row.game)return;games.set(row.game,(games.get(row.game)||0)+1);if(row.seriesId&&row.game===filter.game)series.set(row.seriesId,(series.get(row.seriesId)||0)+1)});
  const button=(attrs,label,count,on)=>`<button type="button" class="coll-side-btn${on?' on':''}" ${attrs} aria-pressed="${on}"><span class="coll-side-name">${e(label)}</span><span class="coll-side-count">${count}</span></button>`;
  const sub=[...series].map(([id,count])=>[id,count,seriesLabel(id)]).sort((a,b)=>a[2].localeCompare(b[2],'zh-Hant')).map(([id,count,label])=>`<li>${button(`data-coll-game="${e(filter.game)}" data-coll-series="${e(id)}"`,label,count,filter.series===id)}</li>`).join('');
  const list=[...games].sort((a,b)=>(order.get(a[0])??999)-(order.get(b[0])??999)).map(([id,count])=>`<li>${button(`data-coll-game="${e(id)}"`,collectionGameName(id),count,filter.game===id&&!filter.series)}${filter.game===id&&sub?`<ul class="coll-side-sub">${sub}</ul>`:''}</li>`).join('');
  const allLabel=filter.list==='wish'?t('全部願望單'):filter.list==='trade'?t('全部可換'):t('全部收藏');
  return `<ul class="coll-side-list"><li>${button('data-coll-all',allLabel,rows.length,!filter.game&&!filter.series)}</li>${list}</ul>`;
}
window.collectionFilterLabel=()=>{const filter=collectionUi.filter;return filter.series?seriesLabel(filter.series):filter.game?collectionGameName(filter.game):filter.list==='wish'?t('願望單'):filter.list==='trade'?t('可換'):t('全部收藏')};
// 側板的收藏資料（品況・閃卡版本・可換張數・備註）：只在已收藏時出現；每次輸入就存（沿用原本的做法）。
function collectionEditorHtml(key){
  const item=collectionItems().find(row=>row.id===key);if(!item)return '';
  const meta=watchlistMeta[key]||{},id=e(key),pick=meta.ambiguous?`<label class="coll-pick">${t('選擇你持有的版本')}<select data-coll-pick="${id}"><option value="">${t('請選擇…')}</option>${choiceLabels(meta.choices||[],meta.game).map(([cardId,label])=>`<option value="${e(cardId)}">${e(label)}</option>`).join('')}</select></label>`:'';
  const printPick=meta.printingUnconfirmed&&Array.isArray(meta.printingChoices)&&meta.printingChoices.length?`<label class="coll-pick">${t('版本未確認，請選擇你持有的印刷版本')}<select data-coll-printing-pick="${id}"><option value="">${t('請選擇…')}</option>${meta.printingChoices.map(choice=>{const label=[rn(choice.region,'yugioh'),choice.set||choice.seriesId,choice.number,choice.rarity,choice.variant,choice.version,choice.pack].filter(Boolean).join(' · ')||choice.printingId;return`<option value="${e(choice.printingId)}">${e(label)}</option>`}).join('')}</select></label>`:'';
  const maxTrade=item.quantity||1,curTrade=Math.min(item.trade||0,maxTrade),tradeStep=`<div class="coll-trade" role="group" aria-label="${e(t('可換張數'))}"><span class="coll-trade-label">${t('可換')}</span><span class="coll-step"><button type="button" data-collect-act="trade-dec" aria-label="${e(t('可換少一張'))}"${curTrade<=0?' aria-disabled="true"':''}>−</button><output aria-live="polite">${curTrade}</output><button type="button" data-collect-act="trade-inc" aria-label="${e(t('可換多一張'))}"${curTrade>=maxTrade?' aria-disabled="true"':''}>＋</button></span><small>${t('持有 {n} 張',{n:maxTrade})}</small></div>`;
  const costField=`<label>${t('購入成本（NT$，這張卡總共）')}<input type="text" inputmode="numeric" pattern="[0-9]*" maxlength="8" value="${item.cost>0?e(item.cost):''}" data-coll-field="cost" autocomplete="off"></label>`;
  return `<div class="coll-edit" role="group" aria-label="${e(t('這張卡的收藏資料'))}">${pick}${printPick}${tradeStep}${costField}<label>${t('品況')}<select data-coll-field="condition">${CS.CONDITIONS.map(([k,label])=>`<option value="${e(k)}"${k===item.condition?' selected':''}>${e(label)}</option>`).join('')}</select></label><label>${t('閃卡版本')}<select data-coll-field="finish">${finishChoices(item).map(k=>`<option value="${e(k)}"${CS.finishKey(k)===CS.finishKey(shownFinish(item))?' selected':''}>${e(finishLabel(k))}</option>`).join('')}</select></label><label class="coll-note-field">${t('備註')}<input type="text" maxlength="${CS.LIMITS.noteMax}" value="${e(item.note)}" data-coll-field="note" autocomplete="off"></label><div class="coll-price">${panelPriceHtml(key)}</div></div>`;
}
function seriesLabel(seriesId){const row=(typeof C!=='undefined'&&C.series||[]).find(item=>item.id===seriesId);return row?`${titleName(row)||seriesId}${row.region?`（${rn(row.region,row.game)}）`:''}`:seriesId}
function collectionSeriesHtml(){
  const {rows,seriesCount,unknown}=CS.seriesBreakdown(collectionItems(),10),note=unknown?`<p class="meta">${t('另有 {n} 款還沒有系列資料；打開該系列的卡牆（圖鑑 → 系列）就會自動補上。',{n:unknown})}</p>`:'';
  if(!rows.length)return note;
  return `<h3 id="collSeriesTitle" tabindex="-1">${t('各系列進度')}${seriesCount>rows.length?t('（前 {shown} 名，共 {total} 個系列）',{shown:rows.length,total:seriesCount}):''}</h3><ul class="coll-series-list">${rows.map(row=>{const total=seriesTotals.get(row.seriesId),p=total&&CS.seriesProgress(row.owned,total),label=seriesLabel(row.seriesId);return `<li><span class="coll-series-name">${e(label)}</span><span class="coll-series-count">${p?t('已收藏 {owned} / 共 {total} 張（{pct}%）',{owned:p.owned,total:p.total,pct:p.owned>0&&p.percent===0?'&lt;1':p.percent}):t('已收藏 {owned} 張（{status}）',{owned:row.owned,status:seriesTotalFailed.has(row.seriesId)?t('總數暫時查不到'):t('總數查詢中…')})}</span>${p?progressBar(p,t('{label} 集卡進度',{label})):''}</li>`}).join('')}</ul>${note}`;
}
// 前 10 名系列的卡數各查一次（limit=1 只取 meta.total）；查不到的不擋畫面。
async function loadSeriesTotals(){
  const todo=CS.seriesBreakdown(collectionItems(),10).rows.filter(row=>!seriesTotals.has(row.seriesId)&&!seriesTotalFailed.has(row.seriesId));if(!todo.length)return;
  await Promise.all(todo.map(async row=>{
    try{
      const gameId=row.game||(C.series||[]).find(item=>item.id===row.seriesId)?.game,response=await fetch('/api/cards?'+new URLSearchParams({game:gameId,series:row.seriesId,limit:'1',offset:'0',region:'all',rarity:'all',sort:'number-asc',...(/^yugioh-jp-/.test(row.seriesId)?{jpwall:'1'}:{})})),total=Number((await response.json()).meta?.total);
      if(!response.ok||!(total>0))throw Error('no total');seriesTotals.set(row.seriesId,total);
    }catch{seriesTotalFailed.add(row.seriesId)}
  }));
  renderCollectionSeries();
}
// 匯入預覽：確認前不動既有收藏。
function importConflictSummary(entry){
  const parts=[entry.region||'',entry.seriesId||'',entry.printingId?`#${entry.printingId}`:t('版本未確認'),entry.refJpy>0?`¥${Number(entry.refJpy).toLocaleString('en-US')}`:'',entry.cost>0?`NT$${Number(entry.cost).toLocaleString('en-US')}`:''].filter(Boolean);
  return parts.join(' · ')||entry.id;
}
function importPreviewHtml(){
  const pending=collectionUi.pending;if(!pending)return '';
  const {parsed,replace}=pending,choices=pending.conflictChoices||(pending.conflictChoices=Object.create(null)),existing=typeof collectionEntries==='function'?collectionEntries():collectionItems(),plan=CS.planImport(existing,parsed.items,replace),bad=parsed.problems,conflicts=replace?[]:(plan.conflicts||[]),pickedReplace=conflicts.filter(c=>choices[c.id]==='incoming').length,empty=!parsed.items.length,nothing=!plan.added&&!plan.updated&&!plan.removed&&!pickedReplace,isExt=parsed.format==='external';
  const extTitles={collectr:'從 Collectr 匯入',pricecharting:'從 PriceCharting 匯入',generic:'從 CSV 匯入'},extFormats={collectr:'Collectr CSV',pricecharting:'PriceCharting CSV',generic:'外部 CSV'};
  const heading=isExt?extTitles[parsed.source]||'從 CSV 匯入':'匯入預覽',kind=isExt?extFormats[parsed.source]||'外部 CSV':parsed.format==='csv'?'CSV':'JSON 備份';
  const badList=bad.slice(0,20).map(p=>`<li>${p.line!=null?`第 ${p.line} 列：${e(p.reason)}`:`第 ${p.index} 筆：${e(p.reason)}`}</li>`).join('');
  const conflictHtml=conflicts.length?`<p class="coll-import-conflicts" role="status">${e(t('另有 {n} 筆因印刷版本不同或無法確認相同而未合併（既有資料與價格／成本維持原樣，不會混併）。你可以維持保留目前收藏、在下方逐筆改用匯入檔，或勾選「以匯入檔取代全部」。',{n:conflicts.length}))}</p><details class="coll-import-conflict-details"><summary>${e(t('查看未合併項目與選擇處理方式（{n} 筆）',{n:conflicts.length}))}</summary><ul>${conflicts.slice(0,50).map(c=>{const picked=choices[c.id]==='incoming'?'incoming':'keep',card=cardForWatch(c.id),label=card&&(!card.__watchlistSnapshot||card.v)?name(card):c.id;return`<li><b>${e(label)}</b>（${e(t('目前：{existing}；匯入檔：{incoming}',{existing:importConflictSummary(c.existing),incoming:importConflictSummary(c.incoming)}))}）<label><span class="sr-only">${e(t('處理方式'))}</span><select data-coll-conflict="${e(c.id)}"><option value="keep"${picked==='keep'?' selected':''}>${e(t('保留目前這筆（不合併）'))}</option><option value="incoming"${picked==='incoming'?' selected':''}>${e(t('改用匯入檔這筆（取代原印刷與價格）'))}</option></select></label></li>`}).join('')}</ul></details>`:'';
  return `<section class="coll-import" id="collImport" aria-label="匯入預覽"><h3 id="collImportTitle" tabindex="-1">${e(heading)}</h3><p class="meta">${e(pending.fileName)}（${e(kind)}，共 ${parsed.rows} 筆資料）。按下確認前不會改動你的收藏；同一張卡取較大的數量，不會相加，重複匯入不會翻倍。</p>${isExt?'<p class="meta">外部檔案的購入價幣別不明，沒有匯入成本，可在卡片上自行填寫。</p>':''}<p class="coll-import-counts" role="status"><b>將新增 ${plan.added} 筆、更新 ${plan.updated} 筆、略過 ${bad.length} 筆格式錯誤</b>${conflicts.length?`、${e(t('未合併 {n} 筆',{n:conflicts.length-pickedReplace}))}`:''}${pickedReplace?`（${e(t('其中 {n} 筆改用匯入檔',{n:pickedReplace}))}）`:''}${replace?`；移除目前有、檔案裡沒有的 ${plan.removed} 筆`:''}${plan.unchanged?`（另有 ${plan.unchanged} 筆內容相同，不變）`:''}</p>${conflictHtml}${bad.length?`<details><summary>看略過的原因（${bad.length>20?'前 20 筆':`${bad.length} 筆`}）</summary><ul>${badList}</ul></details>`:''}${empty?'<p class="coll-skip">檔案裡沒有可匯入的資料。</p>':''}<label class="coll-replace"><input type="checkbox" data-coll-replace${replace?' checked':''}${empty?' disabled':''}> 以匯入檔取代全部（目前的收藏會被刪除，會再問一次）</label><div class="coll-import-actions"><button type="button" data-coll-import-confirm${replace?' data-danger':''}${empty||nothing?' disabled':''}>${replace?'取代全部收藏':'確認匯入'}</button><button type="button" data-coll-import-cancel>取消</button></div></section>`;
}
function refreshGrid(){window.homeRails?.refreshCollect?.();globalThis.syncBinderBadges?.();if(inCollectionView()){renderCollectionPage();renderDetailCollect();return}if(inSharedListView()){renderSharedListPage();renderDetailCollect();return}renderWatchlistSummary();if($('cards')&&typeof currentCardRows!=='undefined')cards(currentCardRows,true);renderDetailCollect()}

// 把 items 寫回三個既有 localStorage 鍵；畫面快照（名稱、圖、地區）依 id 沿用。
function applyItems(items){
  const old={...watchlistMeta};Object.keys(watchlist).forEach(key=>delete watchlist[key]);Object.keys(watchlistMeta).forEach(key=>delete watchlistMeta[key]);
  items.forEach(item=>{
    if(!item?.id||['__proto__','constructor','prototype'].includes(item.id))return;
    const quantity=CS.collectedQuantity(item);if(quantity>0)watchlist[item.id]=quantity;
    if(quantity===0&&!item.wish)return;
    const nextMeta={...old[item.id],id:item.id,canonicalId:item.canonicalId||old[item.id]?.canonicalId||'',condition:item.condition,finish:item.finish,note:item.note,...Object.fromEntries(['seriesId','game','region','printingId'].filter(key=>item[key]).map(key=>[key,item[key]]))};
    if(item.versionUnconfirmed===true){nextMeta.versionUnconfirmed=true;nextMeta.region='';delete nextMeta.versionConfirmed;delete nextMeta.versionChoices;delete nextMeta.versionChecked}
    else if(item.versionConfirmed===true){nextMeta.versionConfirmed=true;delete nextMeta.versionUnconfirmed;delete nextMeta.versionChoices;nextMeta.versionChecked=true}
    else{delete nextMeta.versionConfirmed;delete nextMeta.versionUnconfirmed;delete nextMeta.versionChoices;if(typeof TW_IS_JP_CARD!=='undefined'&&TW_IS_JP_CARD.has(nextMeta.game)&&(!nextMeta.region||nextMeta.region==='TW'))delete nextMeta.versionChecked}
    // 印刷換了或清掉（取代匯入、另一台改的）：舊印刷的卡號、稀有度、圖不能留著，下次開收藏頁再用完整卡片資料補
    const oldMeta=old[item.id]||{},pid=item.printingId||'',ygo=nextMeta.game==='yugioh'||/^yugioh-/.test(item.id),samePid=pid===(oldMeta.printingId||'');
    if(!samePid||ygo&&!pid&&['region','seriesId'].some(key=>item[key]&&oldMeta[key]&&item[key]!==oldMeta[key])){
      for(const field of ['officialCardNumber','notPrinted','rarity','image','version','numberChecked','printingChecked','printingUnconfirmed','printingChoices'])delete nextMeta[field];
      if(!pid){delete nextMeta.printingId;if(!item.region)delete nextMeta.region;if(!item.seriesId)delete nextMeta.seriesId;if(ygo)nextMeta.printingUnconfirmed=true}
      if(typeof collectionUi!=='undefined'&&collectionUi.prices)delete collectionUi.prices[item.id];
    }else if(pid){delete nextMeta.printingUnconfirmed;delete nextMeta.printingChoices}
    else if(ygo)delete nextMeta.printingChecked;
    // 印刷是何時選的：雲端合併與搬 ID 會帶著 printingAt 進來；其餘（匯入、取代）換了印刷，或換成沒有編號的另一筆，就是使用者現在的選擇
    if('printingAt' in item)nextMeta.printingAt=item.printingAt;
    else if(!samePid||ygo&&!pid&&['refJpy','cost'].some(key=>(item[key]||0)!==(oldMeta[key]||0)))nextMeta.printingAt=CS.nextPrintingAt(oldMeta.printingAt,Date.now());
    if(!nextMeta.printingAt)delete nextMeta.printingAt;
    const trade=Number.isInteger(Number(item.trade))&&Number(item.trade)>0?Math.min(Number(item.trade),quantity):0;
    const cost=quantity>0&&Number.isInteger(Number(item.cost))&&Number(item.cost)>0?Math.min(Number(item.cost),CS.LIMITS.costMax):0;
    if(item.wish)nextMeta.wish=true;else delete nextMeta.wish;
    if(trade>0)nextMeta.trade=trade;else delete nextMeta.trade;
    if(cost>0)nextMeta.cost=cost;else delete nextMeta.cost;
    delete nextMeta.refJpy;delete nextMeta.refDate;
    if(quantity>0&&item.refJpy>0)Object.assign(nextMeta,{refJpy:item.refJpy,...(item.refDate?{refDate:item.refDate}:{})});
    watchlistMeta[item.id]=nextMeta;
  });
  const saved=persistCollection();
  if(!saved)collectionStatus('無法寫入瀏覽器儲存空間（可能是無痕模式或空間已滿），這次的變更關掉頁面後會消失；請先匯出備份。');
  return saved;
}
// 匯入一次寫入：儲存失敗就把原本的收藏放回去，不會留下一半的收藏。
function commitItems(items){
  const before=[JSON.stringify(watchlist),JSON.stringify(watchlistMeta)],from=collBase;
  if(applyItems(items))return true;
  [watchlist,watchlistMeta].forEach((target,at)=>{Object.keys(target).forEach(key=>delete target[key]);Object.assign(target,JSON.parse(before[at]))});
  if(collBase!==from)collBase={...from,raw:[]}; // 失敗前已經接過別的分頁的資料：放回原樣後重新比對一次
  persistCollection();return false;
}

// 舊資料搬移：收藏鍵可能是作品層 ID（搜尋、詳細頁）或實體卡 ID（圖鑑）。逐筆向 /api/cards/:id 查，換成實體卡 ID 並補快照；
// 只有一張實體卡才自動換，多版本不猜（留給使用者選）；查不到或失敗就原封不動保留。
// 日版收錄剛開放或剛關閉時，瀏覽器可能還留著另一種狀態的卡片資料。目錄、卡牆或收藏已經是日版收錄、這份卻不是，就跳過快取重讀一次；還是不對就當成讀不到，不拿舊格式的價格來顯示。
async function fetchCard(url,release=false){
  const read=async options=>{const response=await fetch(url,options);return[response,await response.json().catch(error=>{if(response.status===404)return{};throw error})]},first=await read();
  const stale=body=>body?.data&&cardGameId(body.data)==='yugioh'&&!body.data.jpWall;
  if(!first[0].ok||!stale(first[1])||!release&&!jpWallListed())return first;
  const again=await read({cache:'reload'}).catch(()=>first),card=(again[0].ok?again:first)[1].data;
  if(again[0].ok&&!stale(again[1]))return again;
  Object.assign(card,{jpWall:'unavailable',printings:(card.printings||[]).map(p=>p.region==='JP'?{...p,metadata:{...p.metadata,release:{unavailable:true}}}:p)});
  return again[0].ok?again:first;
}
function jpWallListed(){return(typeof C!=='undefined'&&C?.series||[]).some(item=>/^yugioh-jp-/.test(item.id))}
async function resolveCollectionEntry(key){
  const [response,body]=await fetchCard('/api/cards/'+encodeURIComponent(key)+'?jpwall=1');
  if(response.status===404){collectionUi.failed.add(key);if(watchlistMeta[key]?.v){watchlistMeta[key].numberChecked=true;watchlistMeta[key].printingChecked=true}return}
  if(!response.ok)throw Error(`HTTP ${response.status}`);
  const card=body.data;
  if(card.jpWall==='unavailable')throw Error('jp releases unavailable');// 日版收錄讀不到：收藏先不動，下次再查
  const where=CS.locateCard(key,card),items=where.id===key?[]:typeof collectionEntries==='function'?collectionEntries():collectionItems(),from=items.find(item=>item.id===key),keepBoth=Boolean(from&&!CS.moveItem(items,from,where.id));
  if(keepBoth)where.id=key; // 印刷不同或價格分不清是哪個印刷：不搬，兩筆都留著
  const oldMeta=watchlistMeta[where.id]||watchlistMeta[key]||{},savedRegion=String(oldMeta.region||'').toUpperCase(),allPrintings=Array.isArray(card.printings)?card.printings:[],own=allPrintings.filter(printing=>String(printing.cardId)===String(where.id)),regionChoices=[...new Set((own.length?own:allPrintings).map(printing=>String(printing.region||'').toUpperCase()).filter(Boolean))],gid=cardGameId(card);
  const shopLoaded=typeof shopReady==='function'?shopReady():true,sharedMainPrice=TW_IS_JP_CARD.has(gid)&&(shopEst(where.id)>0||shopBlocked(where.id))&&regionChoices.length>1,keepUnconfirmed=Boolean(!shopLoaded&&oldMeta.versionUnconfirmed&&!oldMeta.versionConfirmed&&(!savedRegion||savedRegion==='TW')),versionUnconfirmed=(sharedMainPrice&&!oldMeta.versionConfirmed&&(oldMeta.versionUnconfirmed||!savedRegion||savedRegion==='TW'))||keepUnconfirmed;
  const known=Boolean(savedRegion&&savedRegion!=='TW'),confirmed=Boolean(!versionUnconfirmed&&(oldMeta.versionConfirmed||known&&TW_IS_JP_CARD.has(gid)));/* 其他遊戲沒有「確認版本」這一步，自動確認會在合併時蓋掉另一台後來選的版本 */
  const checked=Boolean(versionUnconfirmed||confirmed||known||!TW_IS_JP_CARD.has(gid)||regionChoices.length<=1||shopLoaded);
  const waiting=gid==='yugioh'&&Boolean(ygoPrintingState(card,oldMeta).unknown);/* 日版收錄編號現在查不到，不算查過 */
  const snapshot={...(gid==='yugioh'?{...savedYgoSnapshot(card,where.id,{...oldMeta,region:savedRegion}),numberChecked:!waiting,printingChecked:!waiting}:cardSnapshot({...card,__shownRegion:''},where.id,versionUnconfirmed?'':savedRegion,false)),id:where.id,canonicalId:where.canonicalId||String(card.canonicalId||card.id),ambiguous:!!where.ambiguous,choices:where.choices||[],v:1,versionChecked:checked};
  if(versionUnconfirmed){snapshot.region='';snapshot.versionUnconfirmed=true;snapshot.versionChoices=oldMeta.versionChoices?.length?oldMeta.versionChoices:regionChoices;delete snapshot.versionConfirmed}
  else{delete snapshot.versionUnconfirmed;delete snapshot.versionChoices;if(confirmed)snapshot.versionConfirmed=true}
  if(where.id!==key&&from){
    const target=watchlistMeta[where.id],source=watchlistMeta[key]||{};
    const move=newer=>applyItems(CS.moveItem(items,{...from,canonicalId:snapshot.canonicalId},where.id,newer).map(item=>item.id===where.id?{...item,printingAt:(target&&(target.printingId||'')===(item.printingId||'')?target:source).printingAt||''}:item));
    if(typeof moveSync==='function')moveSync(key,where.id,move);else move(false);
  }
  const mergedMeta={...watchlistMeta[where.id],...snapshot};
  if(gid==='yugioh'&&!snapshot.printingUnconfirmed){delete mergedMeta.printingUnconfirmed;delete mergedMeta.printingChoices}
  watchlistMeta[where.id]=mergedMeta;if(typeof resignSync==='function')resignSync(where.id);
  return keepBoth;
}
const keptBothText=()=>t('同一張卡有兩筆收藏，印刷版本不同，或分不清價格屬於哪個版本，所以兩筆都保留，沒有合併。');
async function resolveCollection(){
  // 每批 200 筆、補到完；tried 擋住暫時失敗（非 404）的卡，避免同一批無限重試。
  const allOf=()=>typeof collectionEntries==='function'?collectionEntries():collectionItems();
  const regionCheckCandidate=id=>{const meta=watchlistMeta[id]||{},gid=meta.game||(String(id).startsWith('onepiece-')?'onepiece':String(id).startsWith('dragonball-fw-')?'dragonball-fw':''),region=String(meta.region||'').toUpperCase();return Boolean(!meta.versionConfirmed&&!meta.versionChecked&&TW_IS_JP_CARD.has(gid)&&(meta.versionUnconfirmed||!region||region==='TW'))};
  if(allOf().some(item=>regionCheckCandidate(item.id)))await loadShopMain();
  const needsRegionCheck=id=>regionCheckCandidate(id)&&Boolean(shopEst(id)||shopBlocked(id));
  // 舊快照沒有記「卡片上本來就沒印卡號」，沒有卡號的補查一次；遊戲王舊快照存成 8 位密碼或缺印刷確認的也重查一次（查過就記 numberChecked／printingChecked，對不到也不再查）
  const needsData=id=>{const meta=watchlistMeta[id];return !meta?.v||needsRegionCheck(id)||(!meta.numberChecked&&meta.notPrinted===undefined&&!printedNumber(meta.game,meta.officialCardNumber))||(meta.game==='yugioh'&&!meta.printingId&&!meta.printingChecked)};
  const tried=new Set(),next=()=>allOf().map(item=>item.id).filter(id=>needsData(id)&&!collectionUi.failed.has(id)&&!tried.has(id)).slice(0,200);
  let pending=next();if(!pending.length)return false;
  const kept=collectionUi.progress,total=allOf().filter(item=>needsData(item.id)&&!collectionUi.failed.has(item.id)).length;let done=0,keptBoth=false;
  while(pending.length){
    const queue=[...pending],worker=async()=>{while(queue.length){const key=queue.shift();tried.add(key);try{if(await resolveCollectionEntry(key))keptBoth=true}catch{}done++;collectionUi.progress=`正在補齊卡片資料（${done}／${total}）…`;collectionStatus(collectionUi.progress)}};
    await Promise.all([worker(),worker(),worker(),worker()]);persistCollection();pending=next();
  }
  collectionStatus(keptBoth?keptBothText():kept);return true;
}
async function loadCollectionPrices(){
  const entries=typeof collectionEntries==='function'?collectionEntries():collectionItems();
  const ids=entries.map(item=>item.id).filter(id=>!watchlistMeta[id]?.ambiguous&&!(id in collectionUi.prices));
  collectionUi.pricesState='loading';const shop=loadShopMain();
  try{for(let index=0;index<ids.length;index+=100){const response=await fetch('/api/prices/reference',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cardIds:ids.slice(index,index+100)})});if(!response.ok)throw Error(`HTTP ${response.status}`);const body=(await response.json()).data;body.cards.forEach(row=>{collectionUi.prices[row.cardId]=row.prices});collectionUi.priceMeta=body.meta}await shop;collectionUi.pricesState='ready';recordValueHistory(collectionValuation(''))}catch{collectionUi.pricesState='error'}
  if(typeof inCollectionView==='function'&&inCollectionView()&&typeof rerenderCollection==='function')rerenderCollection();
  refreshCollectionValue();
}

function downloadFile(filename,type,text){const url=URL.createObjectURL(new Blob([text],{type})),link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),0)}
async function importCollectionFile(file){
  if(!file)return;
  if(file.size>CS.LIMITS.fileMaxChars){collectionStatus('沒有匯入：檔案過大（上限 2 MB）。既有收藏沒有變動。');return}
  let text='';try{text=await file.text()}catch{collectionStatus('讀不到這個檔案。既有收藏沒有變動。');return}
  const parsed=CS.parseImport(text);
  if(parsed.error){collectionUi.pending=null;renderCollectionExtras();collectionStatus(`沒有匯入：${parsed.error}。既有收藏沒有變動。`);return}
  if(parsed.format==='external'){
    const ext=parsed.external,srcLabel={collectr:'Collectr',pricecharting:'PriceCharting',generic:'CSV'}[ext.source]||'CSV';
    collectionUi.pending=null;renderCollectionExtras();
    collectionStatus(`正在比對 ${ext.rows.length} 列（${srcLabel}）…`);
    // 相同卡名只查一次，且最多同時 2 個請求，避免打爆搜尋端點。
    const queries=new Map();
    for(const row of ext.rows){const key=row.name.trim().toLowerCase();if(!queries.has(key))queries.set(key,row.name)}
    const queue=[...queries.entries()],cache=new Map();
    const worker=async()=>{
      while(queue.length){
        const [key,q]=queue.shift();
        try{
          const res=await fetch('/api/search?q='+encodeURIComponent(q)+'&limit=10');
          if(!res.ok)cache.set(key,{ok:false});
          else{const body=await res.json().catch(()=>null);cache.set(key,body&&Array.isArray(body.data)?{ok:true,data:body.data}:{ok:false})}
        }catch{cache.set(key,{ok:false})}
      }
    };
    await Promise.all(Array.from({length:Math.min(2,queue.length)},worker));
    const seriesMap=new Map((typeof C!=='undefined'&&Array.isArray(C?.series)?C.series:[]).map(s=>[s.id,s]));
    const seriesNameOf=id=>{const row=seriesMap.get(id);return row?[row.nameEn,row.nameZh,row.nameJa,row.officialCode].filter(Boolean).join(' '):''};
    const matched=[],problems=[...(parsed.problems||[])];
    for(const row of ext.rows){
      const key=row.name.trim().toLowerCase(),res=cache.get(key),label=[row.name,row.number].filter(Boolean).join(' ');
      if(!res?.ok){problems.push({line:row.line,reason:`${label}：暫時查不到，請稍後再匯入一次`});continue}
      const hit=CS.pickExternalMatch(row,res.data,seriesNameOf);
      if(hit.id)matched.push({row,raw:{id:hit.id,quantity:row.quantity,condition:row.graded?'SLAB':''}});
      else problems.push({line:row.line,reason:`${label}：${hit.reason}`});
    }
    const checked=CS.collect(matched.map(m=>m.raw),{strict:true});
    for(const p of checked.problems){
      const src=matched[p.index-1]?.row,label=src?[src.name,src.number].filter(Boolean).join(' '):'';
      problems.push({line:src?.line??p.index,reason:label?`${label}：${p.reason}`:p.reason});
    }
    problems.sort((a,b)=>(a.line??0)-(b.line??0));
    collectionUi.pending={parsed:{format:'external',source:ext.source,items:checked.items,problems,rows:ext.rows.length+(parsed.problems||[]).length},fileName:file.name,replace:false};
    collectionStatus('');renderCollectionExtras();$('collImportTitle')?.focus();$('collImport')?.scrollIntoView({block:'nearest'});
    return;
  }
  collectionUi.pending={parsed,fileName:file.name,replace:false};collectionStatus('');renderCollectionExtras();$('collImportTitle')?.focus();$('collImport')?.scrollIntoView({block:'nearest'});
}
async function confirmCollectionImport(){
  const pending=collectionUi.pending;if(!pending)return;
  const existing=typeof collectionEntries==='function'?collectionEntries():collectionItems(),plan=CS.planImport(existing,pending.parsed.items,pending.replace),skipped=pending.parsed.problems.length,choices=pending.conflictChoices||Object.create(null);
  if(!pending.parsed.items.length)return collectionStatus('檔案裡沒有可匯入的資料，沒有變動。');
  let replacedConflicts=0,unmergedConflicts=0;
  if(!pending.replace&&Array.isArray(plan.conflicts)&&plan.conflicts.length){
    const byId=new Map(plan.items.map(item=>[item.id,item]));
    for(const c of plan.conflicts){
      if(choices[c.id]==='incoming'){byId.set(c.id,c.incoming);replacedConflicts++}
      else unmergedConflicts++;
    }
    plan.items=[...byId.values()];
  }
  if(plan.items.length>CS.LIMITS.itemsMax)return collectionStatus(`匯入後會超過 ${CS.LIMITS.itemsMax.toLocaleString('en-US')} 款上限，沒有匯入。`);
  if(pending.replace&&!confirm(`這會刪除目前的 ${existing.length} 款收藏，只留下匯入檔的 ${plan.items.length} 款，無法復原。真的要取代全部嗎？`))return;
  if(!commitItems(plan.items))return collectionStatus('無法寫入瀏覽器儲存空間（可能是無痕模式或空間已滿），匯入已取消，既有收藏沒有變動。');
  collectionUi.pending=null;refreshGrid();renderCollectionExtras();if(pending.parsed.lost)noteLostPrices(pending.parsed.lost);
  const updatedCount=plan.updated+replacedConflicts;
  collectionStatus(`已匯入：新增 ${plan.added} 筆、更新 ${updatedCount} 筆${plan.removed?`、移除 ${plan.removed} 筆`:''}${unmergedConflicts?`、${t('未合併 {n} 筆（印刷不同或未確認）',{n:unmergedConflicts})}`:''}${skipped?`、略過 ${skipped} 筆格式錯誤`:''}。`);
  collectionUi.pricesState='idle';await resolveCollection();rerenderCollection();await loadCollectionPrices();if(collectionUi.showSeries)loadSeriesTotals();
}
// 側板的欄位（品況／閃卡版本／備註）：每次輸入就存。數量用卡牆與側板上的 − ＋，不在這裡改。
function onCollectionField(input,id){
  const field=input.dataset.collField;if(!id||!field)return;
  if(field==='cost'){
    const digits=String(input.value??'').replace(/\D/g,''),cost=digits?Math.min(CS.LIMITS.costMax,Number.parseInt(digits,10)||0):0,clean=cost>0?String(cost):'';
    if(input.value!==clean)input.value=clean;
    if(cost>0){watchlistMeta[id]={...watchlistMeta[id],id,cost};if(typeof touchMeta==='function')touchMeta(id)}
    else if(watchlistMeta[id])delete watchlistMeta[id].cost;
  }else if(field==='refJpy'){
    const refJpy=parseJpy(input.value),clean=refJpy>0?String(refJpy):'';
    if(input.value!==clean)input.value=clean;
    if(refJpy>0){if(watchlistMeta[id]?.refJpy!==refJpy)watchlistMeta[id]={...watchlistMeta[id],id,refJpy,refDate:localDateKey()};touchMeta(id)}
    else if(watchlistMeta[id]){delete watchlistMeta[id].refJpy;delete watchlistMeta[id].refDate}
  }else{
    watchlistMeta[id]={...watchlistMeta[id],id,[field]:field==='note'?input.value.slice(0,CS.LIMITS.noteMax):input.value};
  }
  if(!persistCollection())collectionStatus('無法寫入瀏覽器儲存空間，這次的變更關掉頁面後會消失；請先匯出備份。');
  refreshCollectionValue();
}
// 舊資料的作品層 ID 對到多張實體卡時，在側板選你持有的那個版本：換成實體卡 ID，再補快照與參考價。
function chooseCollectionVersion(from,to){
  const items=typeof collectionEntries==='function'?collectionEntries():collectionItems(),item=items.find(row=>row.id===from);if(!item||!to)return;
  const next=CS.moveItem(items,item,to);if(!next)return collectionStatus(keptBothText());
  applyItems(next);refreshGrid();
  if($('modal')?.classList.contains('open'))openCard(to,{keepPosition:true});
  resolveCollection().then(()=>loadCollectionPrices()).then(rerenderCollection);
}
function confirmCollectionRegion(id,region){
  const key=String(id||''),selected=String(region||'').toUpperCase(),meta=watchlistMeta[key];
  if(!meta?.versionUnconfirmed||!Array.isArray(meta.versionChoices)||!meta.versionChoices.includes(selected))return false;
  meta.region=selected;meta.versionConfirmed=true;meta.versionChecked=true;delete meta.versionUnconfirmed;delete meta.versionChoices;
  if(!persistCollection())collectionStatus('無法寫入瀏覽器儲存空間，這次的變更關掉頁面後會消失；請先匯出備份。');
  refreshGrid();return true;
}
function confirmCollectionPrinting(id,printingId){
  const key=String(id||''),pid=String(printingId||'').trim(),meta=watchlistMeta[key];
  if(!meta||!pid||!Array.isArray(meta.printingChoices))return false;
  const picked=meta.printingChoices.find(choice=>String(choice.printingId)===pid);if(!picked)return false;
  meta.printingId=pid;meta.printingAt=CS.nextPrintingAt(meta.printingAt,Date.now());
  if(picked.region)meta.region=picked.region;
  if(picked.seriesId)meta.seriesId=picked.seriesId;
  if(picked.rarity)meta.rarity=picked.rarity;else delete meta.rarity;
  if(picked.number)meta.officialCardNumber=picked.number;else meta.officialCardNumber='';
  if(picked.image||picked.version!==undefined)meta.image=picked.image||'';
  if(picked.version!==undefined)meta.version=picked.version;
  meta.printingChecked=true;meta.numberChecked=true;delete meta.printingUnconfirmed;delete meta.printingChoices;
  if(collectionUi.prices)delete collectionUi.prices[key];
  if(!persistCollection())collectionStatus('無法寫入瀏覽器儲存空間，這次的變更關掉頁面後會消失；請先匯出備份。');
  refreshGrid();
  if(typeof refreshCollectionValue==='function')refreshCollectionValue();
  if(typeof inCollectionView==='function'&&inCollectionView()&&typeof loadCollectionPrices==='function')loadCollectionPrices();
  if($('modal')?.classList.contains('open')&&String(activeDetailCardId||'')===key)openCard(key,{keepPosition:true,region:picked.region,printingId:pid});
  return true;
}
function switchCollectionPrinting(id,card){
  const key=String(id||''),printing=card?.__printing,meta=watchlistMeta[key];
  if(!meta||!printing||printing.id==null)return false;
  const pid=String(printing.id),isCrossPrinting=!meta.printingUnconfirmed&&Boolean(meta.printingId)&&String(meta.printingId)!==pid;
  const hasOldPricing=Boolean(meta.refJpy>0||meta.refDate||meta.cost>0);
  if(isCrossPrinting&&hasOldPricing&&typeof confirm==='function'&&!confirm(t('切換成其他印刷版本時，原版本的「我的參考價」與「購入成本」不會沿用並會清除，確定切換嗎？')))return false;
  const snapshot=cardSnapshot({...card,__shownRegion:''},key,printing.region||'',false,printing);
  const nextMeta={...meta,...snapshot,printingId:pid,printingAt:CS.nextPrintingAt(meta.printingAt,Date.now()),v:1,numberChecked:true,printingChecked:true};
  delete nextMeta.printingUnconfirmed;delete nextMeta.printingChoices;
  if(isCrossPrinting){delete nextMeta.refJpy;delete nextMeta.refDate;delete nextMeta.cost}
  watchlistMeta[key]=nextMeta;
  if(collectionUi.prices)delete collectionUi.prices[key];
  if(!persistCollection())collectionStatus('無法寫入瀏覽器儲存空間，這次的變更關掉頁面後會消失；請先匯出備份。');
  refreshGrid();
  if(typeof refreshCollectionValue==='function')refreshCollectionValue();
  if(typeof inCollectionView==='function'&&inCollectionView()&&typeof loadCollectionPrices==='function')loadCollectionPrices();
  return true;
}
function openCollection(){return window.openView?.('collection')}
window.openCollection=openCollection;

// 供語系鍵收集器收錄收藏頁／管理選單／面交計算機之介面文字（實際由 I18N.translateDom 於非繁中語系即時翻譯）。
const COLL_I18N_KEYS=[t('管理'),t('管理我的收藏'),t('清單分類'),t('各系列集卡進度'),t('全部收藏'),t('願望單'),t('可換'),t('匯出備份'),t('把收藏存成 JSON 備份檔'),t('匯入備份'),t('匯入 CardSeek 備份，或 Collectr／PriceCharting 匯出的 CSV'),t('下載 CSV'),t('下載清單 CSV'),t('複製收藏清單'),t('複製成 PTT／LINE 可貼的文字'),t('複製收換清單'),t('複製徵卡與可換清單（PTT／LINE 可貼）'),t('面交計算機'),t('比較交換雙方卡片的參考總值'),t('雲端同步'),t('用同步碼在多台裝置同步收藏'),t('各系列進度'),t('參考總值與儲存方式'),t('收藏預設只存在這台裝置，不用登入；開啟「管理 → 雲端同步」才會上傳。清除瀏覽器資料或換裝置就會消失，建議定期用「管理 → 匯出備份」存檔。'),t('看卡牌行情'),t('關閉'),t('我給出'),t('我換到'),t('加入我的可換卡'),t('加入我的願望單'),t('搜尋卡名或卡號'),t('參考價是歐美平台行情換算，不是台灣成交價；TCGplayer 的價格大約是近全新品相，有磨損的卡通常便宜很多。面交請以雙方議定為準。'),t('「我的參考價」請填日圓；在這裡改只影響這次計算，不會存進收藏。')];
const REGION_PRICE_I18N_KEYS=[t('版本不明'),t('選版本'),t('日文'),t('美版'),t('亞洲英文'),t('加入日本行情後總值會變高，不是漲價。')];
void COLL_I18N_KEYS;
void REGION_PRICE_I18N_KEYS;
// 工具列右邊的「管理」按鈕與卡牆上方的狀態／摘要／匯入預覽／系列進度，第一次進收藏頁才建立。
function ensureCollectionHosts(){
  if(!$('collExtras')){
    const extras=document.createElement('div');extras.id='collExtras';extras.className='coll-extras';
    extras.innerHTML='<p class="coll-status" id="collStatus" role="status" aria-live="polite"></p><div id="collLostHost"></div><div class="coll-summary" id="collSummary" hidden></div><div id="collImportHost"></div><section class="coll-trade-calc" id="collTradeCalc" aria-labelledby="collTradeCalcTitle" hidden></section><section class="coll-series" id="collSeries" aria-label="各系列集卡進度" hidden></section>';
    $('cards').before(extras);
    window.I18N?.translateDom?.(extras);
  }
  if(!$('collListSwitch')){
    const sw=document.createElement('div');sw.id='collListSwitch';sw.className='coll-list-switch';sw.setAttribute('role','group');sw.setAttribute('aria-label',t('清單分類'));
    sw.innerHTML='<button type="button" data-coll-list="" aria-pressed="true"></button><button type="button" data-coll-list="wish" aria-pressed="false"></button><button type="button" data-coll-list="trade" aria-pressed="false"></button>';
    $('cardTools')?.before(sw);
  }
  if(!$('collManage')){
    const box=document.createElement('div');box.id='collManage';box.className='coll-manage';
    box.innerHTML='<button type="button" id="collManageBtn" class="coll-manage-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="collMenu">管理 <span aria-hidden="true">▾</span></button><div class="coll-menu" id="collMenu" role="menu" aria-label="管理我的收藏" hidden><button type="button" role="menuitem" data-coll-export title="把收藏存成 JSON 備份檔">匯出備份</button><button type="button" role="menuitem" data-coll-import title="匯入 CardSeek 備份，或 Collectr／PriceCharting 匯出的 CSV">匯入備份</button><button type="button" role="menuitem" id="collectionCsv" title="下載清單 CSV">下載 CSV</button><button type="button" role="menuitem" data-coll-copy-text title="複製成 PTT／LINE 可貼的文字">複製收藏清單</button><button type="button" role="menuitem" data-coll-copy-trade title="複製徵卡與可換清單（PTT／LINE 可貼）">複製收換清單</button><button type="button" role="menuitem" data-coll-trade-calc title="比較交換雙方卡片的參考總值">面交計算機</button><button type="button" role="menuitem" data-coll-sync title="用同步碼在多台裝置同步收藏">雲端同步</button><button type="button" role="menuitemcheckbox" aria-checked="false" data-coll-series-toggle>各系列進度</button></div><div class="coll-menu-scrim" data-coll-menu-scrim hidden></div><input type="file" id="collFile" accept="application/json,.json,text/csv,.csv" hidden>';
    ($('cardToolRow')||$('cardTools')).append(box);
    window.I18N?.translateDom?.(box);
  }
}
const collectionSummaryHtml=()=>`<b id="collSumCount"></b><span class="coll-sum-value" id="collValue"></span>${tipMarkup(t('參考總值與儲存方式'),`<div id="collValueDetail"></div><p>${t('收藏預設只存在這台裝置，不用登入；開啟「管理 → 雲端同步」才會上傳。清除瀏覽器資料或換裝置就會消失，建議定期用「管理 → 匯出備份」存檔。')}</p>`)}<button type="button" id="collQuickCopy" class="coll-quick-copy" data-coll-quick-copy hidden></button><button type="button" id="collShareLink" class="coll-share-link" data-coll-share-link hidden></button><a class="coll-market-link" href="/?view=market" data-spa>看卡牌行情</a>`;
const collectionEmptyHtml=()=>`<div class="coll-empty"><img src="/assets/brand/web/rabbit-point.webp" alt="" width="120" height="120" loading="lazy"><p>${t('還沒有收藏。點卡片右下角的像素寶箱就會收在這裡。')}</p><button type="button" class="coll-empty-cta" data-coll-explore>${t('去圖鑑找卡')}</button></div>`;
const wishEmptyHtml=()=>`<div class="coll-empty"><p>${t('在卡片詳細資料按「加入願望單」，想收的卡會列在這裡。')}</p><button type="button" class="coll-empty-cta" data-coll-explore>${t('去圖鑑找卡')}</button></div>`;
const tradeEmptyHtml=()=>`<div class="coll-empty"><p>${t('還沒有可換的卡。在已收藏卡片的詳細資料設定「可換張數」，就會列在這裡。')}</p></div>`;
function renderCollectionListSwitch(ownedCount,wishCount,tradeCount){
  const sw=$('collListSwitch');if(!sw)return;
  const cur=collectionUi.filter.list||'',labels={'':['全部收藏',ownedCount],wish:['願望單',wishCount],trade:['可換',tradeCount]};
  sw.querySelectorAll('[data-coll-list]').forEach(btn=>{const val=btn.dataset.collList||'',on=val===cur;btn.classList.toggle('on',on);btn.setAttribute('aria-pressed',String(on));const[label,n]=labels[val]||[];if(label)btn.innerHTML=`${e(t(label))} <span class="coll-tab-n">${Number(n)||0}</span>`});
}
function renderCollectionSeries(){
  const host=$('collSeries');if(!host)return;
  host.hidden=!collectionUi.showSeries||!collectionItems().length;if(!host.hidden)host.innerHTML=collectionSeriesHtml();
}
// ── 面交計算機（純記憶體狀態，不寫入 localStorage）：左右兩邊搜尋或快速帶入，只在同一價格來源內比較參考總值 ──
const TRADE_CALC_MAX=50;
const tradeCalc={open:false,give:[],get:[],prices:new Map(),loading:new Set(),priceError:false,seq:0,timers:{give:0,get:0},reqs:{give:0,get:0},results:{give:[],get:[]},notice:{give:'',get:''}};
function ensureTradeCalcHost(){
  let host=$('collTradeCalc');
  if(!host&&$('collExtras')){host=document.createElement('section');host.id='collTradeCalc';host.className='coll-trade-calc';host.setAttribute('aria-labelledby','collTradeCalcTitle');host.hidden=true;$('collExtras').append(host)}
  return host;
}
function tradeCalcFreshPrices(){
  const fresh={};
  for(const [id,rows] of tradeCalc.prices)fresh[id]=(rows||[]).filter(p=>!p.stale);
  return fresh;
}
function tradeCalcCardSub(card){
  const p=card?.printings?.[0]||{},sid=p.seriesId||card?.seriesId;
  const sRow=sid?(typeof C!=='undefined'&&C.series||[]).find(s=>s.id===sid):null;
  const code=setCodeText(p.localSetCode||sRow?.officialCode||''),num=p.localCardNumber||card?.officialCardNumber||'';
  return [code,num].filter(Boolean).join(' ');
}
function tradeCalcItemPriceText(item,fresh){
  const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  if(tradeCalc.loading.has(item.id))return t('查詢參考價中…');
  if(!tradeCalc.prices.has(item.id))return tradeCalc.priceError?t('參考價暫時無法取得'):t('查詢參考價中…');
  const v=CS.valuate([{id:item.id,quantity:1,condition:'',finish:item.finish||''}],fresh),entry=v.perEntry[item.id];
  const staleMsg=(tradeCalc.prices.get(item.id)||[]).some(p=>p.stale&&(!item.finish||CS.finishKey(p.variant)===CS.finishKey(item.finish)))?'參考價已過期（超過 14 天），未計入':'';
  if(!entry||!entry.counted.length)return entry?.reason==='choose'?t('有多個閃卡版本，未計入'):staleMsg?t('參考價已過期（超過 14 天），未計入'):t('尚無參考價');
  const parts=entry.counted.filter(({price})=>Number.isFinite(price.amountTwd)).map(({provider,price})=>`${t(CS.PROVIDER_LABELS[provider])} ${fmtMoney(price.amountTwd)}`);
  return parts.length?parts.join('・'):t('尚無參考換算價');
}
function renderTradeCalcLists(){
  const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;
  const host=$('collTradeCalc');if(!host||host.hidden)return;
  const fresh=tradeCalcFreshPrices();
  const tradeableCount=collectionItems().filter(item=>item.trade>0).length;
  const wishCount=collectionEntries().filter(item=>item.wish).length;
  for(const side of ['give','get']){
    const items=tradeCalc[side];
    const countEl=host.querySelector(`[data-tc-count="${side}"]`);if(countEl)countEl.textContent=`(${items.length})`;
    const fillBtn=host.querySelector(`[data-tc-fill="${side}"]`);if(fillBtn)fillBtn.disabled=(side==='give'?tradeableCount===0:wishCount===0)||items.length>=TRADE_CALC_MAX;
    const noteEl=host.querySelector(`[data-tc-note="${side}"]`);
    if(noteEl){noteEl.textContent=tradeCalc.notice[side]||'';noteEl.hidden=!tradeCalc.notice[side]}
    const listEl=host.querySelector(`[data-tc-list="${side}"]`);
    if(listEl){
      const sideLabel=side==='give'?t('我給出'):t('我換到');
      const act=listEl.ownerDocument?.activeElement,typing=act&&listEl.contains(act)?act.dataset?.tcJpy||'':'',keep=act&&listEl.contains(act)&&act.matches?.('li.tc-item')?act.dataset.tcItem:'';// 價格回來重畫時焦點不掉
      listEl.innerHTML=items.map(item=>`<li class="tc-item" tabindex="-1" data-tc-item="${item.uid}"><div class="tc-item-info"><span class="tc-item-name">${e(item.name)}</span>${item.sub?`<span class="tc-item-sub">${e(item.sub)}</span>`:''}<span class="tc-item-price">${e(tradeCalcItemPriceText(item,fresh))}</span><label class="tc-jpy">${t('我的參考價（日圓）')}<input type="text" inputmode="numeric" maxlength="11" value="${item.refJpy>0?e(item.refJpy):''}" data-tc-jpy="${item.uid}" autocomplete="off"></label></div><button type="button" class="tc-remove" data-tc-remove="${side}" data-tc-uid="${item.uid}" aria-label="${e(t('從{side}移除 {name}',{side:sideLabel,name:item.name}))}">${t('移除')}</button></li>`).join('');
      if(keep)listEl.querySelector(`[data-tc-item="${keep}"]`)?.focus({preventScroll:true});
      else if(typing){const input=listEl.querySelector(`[data-tc-jpy="${typing}"]`);input?.focus({preventScroll:true});input?.setSelectionRange(input.value.length,input.value.length)}
    }
  }
  renderTradeCalcSummary();
}
// 在計算機裡改的日圓價只影響這次計算，不寫回收藏。
function setTradeCalcJpy(input){
  const item=[...tradeCalc.give,...tradeCalc.get].find(x=>String(x.uid)===input.dataset.tcJpy);if(!item)return;
  item.refJpy=parseJpy(input.value);const clean=item.refJpy>0?String(item.refJpy):'';if(input.value!==clean)input.value=clean;
  renderTradeCalcSummary();
}
function renderTradeCalcSummary(){
  const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;
  const sumEl=$('tcSummary');if(!sumEl)return;
  const fresh=tradeCalcFreshPrices();
  const giveTotal=tradeCalc.give.length,getTotal=tradeCalc.get.length;
  if(!giveTotal&&!getTotal){sumEl.innerHTML=`<p class="meta">${t('在兩邊加入卡片後，會依來源分別比較參考總值。')}</p>`;return}
  const bal=CS.tradeBalance(tradeCalc.give,tradeCalc.get,fresh);
  const providers=Object.entries(CS.PROVIDER_LABELS).filter(([k])=>bal.byProvider[k]);
  const mineGive=CS.refTotal(tradeCalc.give),mineGet=CS.refTotal(tradeCalc.get),hasMine=mineGive.entries+mineGet.entries>0;
  if(!providers.length&&!hasMine){
    sumEl.innerHTML=tradeCalc.loading.size?`<p class="meta">${t('正在查詢參考價…')}</p>`:tradeCalc.priceError?`<p class="meta">${t('參考價暫時無法取得，請稍後再試。')}</p>`:`<p class="meta">${t('目前的卡片都沒有可計入的參考價。')}</p>`;
    return;
  }
  let hasMissing=false;
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  // 自己填的日圓價放第一列，用日圓比較；平台價照舊各自比，彼此不相加。
  const rows=[...(hasMine?[[t('我的參考價'),{give:mineGive.jpy,get:mineGet.jpy,giveCounted:mineGive.entries,getCounted:mineGet.entries},jpyText]]:[]),...providers.map(([key,label])=>[t(label),bal.byProvider[key],fmtMoney])];
  const rowsHtml=rows.map(([label,row,fmtMoney])=>{
    const gSum=Math.round(row.give),rSum=Math.round(row.get),diff=rSum-gSum;
    if(row.giveCounted<giveTotal||row.getCounted<getTotal)hasMissing=true;
    const diffText=!row.giveCounted||!row.getCounted?'無法比較（有一邊沒有這個來源的參考價）':diff>0?t('+{amount}（你多拿）',{amount:fmtMoney(diff)}):diff<0?t('−{amount}（你少拿）',{amount:fmtMoney(Math.abs(diff))}):t('{amount}（打平）',{amount:fmtMoney(0)});
    const shownDiff=!row.giveCounted||!row.getCounted?t('無法比較（有一邊沒有這個來源的參考價）'):diffText;
    return `<p class="tc-row"><b>${e(label)}</b>：${t('給出 {give}（{giveCounted}/{giveTotal} 張有價）・換到 {get}（{getCounted}/{getTotal}）・差額 {diff}',{give:fmtMoney(gSum),giveCounted:row.giveCounted,giveTotal,get:fmtMoney(rSum),getCounted:row.getCounted,getTotal,diff:shownDiff})}</p>`;
  }).join('');
  sumEl.innerHTML=rowsHtml+(hasMissing?`<p class="tc-warn">${t('有卡沒有該來源參考價時，差額只供參考。')}</p>`:'')+(tradeCalc.loading.size?`<p class="meta">${t('部分卡片仍在查詢參考價…')}</p>`:'');
}
function renderTradeCalc(){
  const host=ensureTradeCalcHost();if(!host)return;
  host.hidden=!tradeCalc.open;
  if(!tradeCalc.open)return;
  if(!host.firstChild){
    const col=(side,title,fillLabel)=>`<div class="tc-col" data-tc-col="${side}"><div class="tc-col-head"><h4>${title} <span class="tc-count" data-tc-count="${side}">(0)</span></h4><button type="button" class="tc-fill" data-tc-fill="${side}">${fillLabel}</button></div><label class="tc-search"><span class="sr-only">搜尋加入「${title}」的卡片</span><input type="search" data-tc-q="${side}" placeholder="搜尋卡名或卡號" autocomplete="off"></label><p class="tc-note" data-tc-note="${side}" role="status" hidden></p><div class="tc-results" data-tc-results="${side}"></div><ul class="tc-list" data-tc-list="${side}"></ul></div>`;
    host.innerHTML=`<div class="tc-head"><h3 id="collTradeCalcTitle" tabindex="-1">面交計算機</h3><button type="button" class="tc-close" data-tc-close>關閉</button></div><div class="tc-cols">${col('give','我給出','加入我的可換卡')}${col('get','我換到','加入我的願望單')}</div><div class="tc-summary" id="tcSummary" aria-live="polite"></div><p class="tc-footnote">參考價是歐美平台行情換算，不是台灣成交價；TCGplayer 的價格大約是近全新品相，有磨損的卡通常便宜很多。面交請以雙方議定為準。</p><p class="tc-footnote">「我的參考價」請填日圓；在這裡改只影響這次計算，不會存進收藏。</p>`;
    typeof window!=='undefined'&&window.I18N?.translateDom?.(host);
  }
  renderTradeCalcLists();
}
async function loadTradeCalcPrices(ids){
  const todo=[...new Set((ids||[]).filter(id=>id&&!tradeCalc.prices.has(id)&&!tradeCalc.loading.has(id)))];
  if(!todo.length){renderTradeCalcLists();return}
  todo.forEach(id=>tradeCalc.loading.add(id));tradeCalc.priceError=false;renderTradeCalcLists();
  try{
    for(let i=0;i<todo.length;i+=100){
      const batch=todo.slice(i,i+100);
      const res=await fetch('/api/prices/reference',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cardIds:batch})});
      if(!res.ok)throw Error(`HTTP ${res.status}`);
      const body=(await res.json()).data,returned=new Set();
      (body?.cards||[]).forEach(row=>{tradeCalc.prices.set(row.cardId,row.prices||[]);returned.add(row.cardId)});
      batch.forEach(id=>{if(!returned.has(id))tradeCalc.prices.set(id,[])});
    }
  }catch{tradeCalc.priceError=true}
  finally{todo.forEach(id=>tradeCalc.loading.delete(id));renderTradeCalcLists()}
}
function addTradeCalcCard(side,card){
  if(tradeCalc[side].length>=TRADE_CALC_MAX){tradeCalc.notice[side]=`每邊最多 ${TRADE_CALC_MAX} 張卡。`;renderTradeCalcLists();return}
  const id=String(cardOpenId(card)||card?.printings?.[0]?.cardId||card?.id||'');if(!id)return;
  const label=card.nameZh||card.nameEn||card.nameJa||id,sub=tradeCalcCardSub(card);
  tradeCalc[side].push({uid:++tradeCalc.seq,id,name:label,sub,finish:'',refJpy:watchlistMeta[id]?.refJpy||0});
  tradeCalc.notice[side]='';renderTradeCalcLists();loadTradeCalcPrices([id]);
}
function fillTradeCalc(side){
  const source=side==='give'?collectionItems().filter(item=>item.trade>0):collectionEntries().filter(item=>item.wish);
  if(!source.length)return;
  const existingIds=new Set(tradeCalc[side].map(x=>x.id)),addedIds=[];let capped=false;
  for(const item of source){
    if(existingIds.has(item.id))continue;
    if(tradeCalc[side].length>=TRADE_CALC_MAX){capped=true;break}
    const card=cardForWatch(item.id),known=card&&(!card.__watchlistSnapshot||card.v);
    const label=known?(card.nameZh||card.nameEn||card.nameJa||item.id):item.id;
    const sub=known?tradeCalcCardSub(card):'';
    tradeCalc[side].push({uid:++tradeCalc.seq,id:item.id,name:label,sub,finish:item.finish||'',refJpy:item.refJpy||0});
    existingIds.add(item.id);addedIds.push(item.id);
  }
  tradeCalc.notice[side]=capped?`已達每邊 ${TRADE_CALC_MAX} 張上限，其餘卡片未加入。`:'';
  renderTradeCalcLists();if(addedIds.length)loadTradeCalcPrices(addedIds);
}
function scheduleTradeCalcSearch(side,rawQ){
  clearTimeout(tradeCalc.timers[side]);
  const q=String(rawQ||'').trim(),box=$('collTradeCalc')?.querySelector(`[data-tc-results="${side}"]`);
  if(!q){tradeCalc.reqs[side]++;tradeCalc.results[side]=[];if(box)box.innerHTML='';return}
  tradeCalc.timers[side]=setTimeout(async()=>{
    const reqId=++tradeCalc.reqs[side];
    if(box)box.innerHTML='<p class="meta">搜尋中…</p>';
    try{
      const res=await fetch('/api/search?q='+encodeURIComponent(q)+'&limit=8');
      if(reqId!==tradeCalc.reqs[side])return;
      if(!res.ok)throw Error(`HTTP ${res.status}`);
      const body=await res.json(),rows=Array.isArray(body?.data)?body.data:[];
      if(reqId!==tradeCalc.reqs[side])return;
      tradeCalc.results[side]=rows;
      if(!box)return;
      if(!rows.length){box.innerHTML='<p class="meta">找不到符合的卡</p>';return}
      box.innerHTML=rows.map((card,idx)=>{
        const rawImg=card.printings?.[0]?.imageUrl||card.imageUrl||'',imgSrc=typeof displayImageUrl==='function'?displayImageUrl(rawImg):rawImg,safeImg=/^https?:\/\/|^\//i.test(String(imgSrc||''))?imgSrc:'';
        const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
        const title=card.nameZh||card.nameEn||card.nameJa||card.id,ref=usableReference(card),sub=[tradeCalcCardSub(card),card.printings?.[0]?.rarity||card.rarity].filter(Boolean).join('・'),old=ref?.snapshotDate&&Date.now()-Date.parse(ref.snapshotDate+'T00:00:00+08:00')>14*864e5,price=ref?.amountTwd>0?(old?t('已過期・{price}',{price:fmtMoney(ref.amountTwd)}):t('參考價 {price}',{price:fmtMoney(ref.amountTwd)})):'';
        const imgHtml=safeImg?`<img src="${e(safeImg)}" alt="" width="40" height="56" loading="lazy" data-img-error="swap-hidden"><span class="tc-res-noimg" aria-hidden="true" hidden></span>`:'<span class="tc-res-noimg" aria-hidden="true"></span>';
        return `<button type="button" class="tc-res-btn" data-tc-add="${side}" data-tc-idx="${idx}">${imgHtml}<span class="tc-res-text"><span class="tc-res-name">${e(title)}</span>${sub?`<span class="tc-res-sub">${e(sub)}</span>`:''}${price?`<span class="tc-res-sub tc-res-price">${e(price)}</span>`:''}</span></button>`;
      }).join('');
    }catch{
      if(reqId!==tradeCalc.reqs[side])return;
      tradeCalc.results[side]=[];
      if(box)box.innerHTML='<p class="meta">搜尋暫時失敗，請稍後再試。</p>';
    }
  },300);
}
function renderCollectionExtras(){
  ensureCollectionHosts();
  const entries=collectionEntries(),ownedEmpty=!collectionItems().length,entriesEmpty=!entries.length,wishCount=entries.filter(item=>item.wish).length,tradeCount=entries.filter(item=>item.quantity>0&&item.trade>0).length,tradeEmpty=!(wishCount||tradeCount),summary=$('collSummary'),importHost=$('collImportHost'),html=importPreviewHtml(),status=$('collStatus');
  document.querySelectorAll('#collMenu [data-coll-export],#collectionCsv').forEach(button=>{button.disabled=entriesEmpty});
  document.querySelectorAll('#collMenu [data-coll-copy-text]').forEach(button=>{button.disabled=ownedEmpty});
  document.querySelectorAll('#collMenu [data-coll-copy-trade]').forEach(button=>{button.disabled=tradeEmpty});
  if(status&&status.textContent!==collectionUi.progress)status.textContent=collectionUi.progress;
  summary.hidden=entriesEmpty;if(!entriesEmpty&&(!summary.firstChild||summary.dataset.mode==='shared')){summary.dataset.mode='collection';summary.innerHTML=collectionSummaryHtml();window.I18N?.translateDom?.(summary)}
  const quickCopy=$('collQuickCopy'),shareLink=$('collShareLink');
  const listMode=collectionUi.filter.list||'';
  if(quickCopy){
    if(listMode==='wish'&&wishCount>0){quickCopy.hidden=false;quickCopy.dataset.collQuickCopy='wish';quickCopy.textContent=t('複製徵卡清單')}
    else if(listMode==='trade'&&tradeCount>0){quickCopy.hidden=false;quickCopy.dataset.collQuickCopy='trade';quickCopy.textContent=t('複製可換清單')}
    else if(!listMode&&!tradeEmpty){quickCopy.hidden=false;quickCopy.dataset.collQuickCopy='all-trade';quickCopy.textContent=t('複製收換清單')}
    else if(!listMode&&!ownedEmpty){quickCopy.hidden=false;quickCopy.dataset.collQuickCopy='collection';quickCopy.textContent=t('複製收藏清單')}
    else{quickCopy.hidden=true;quickCopy.dataset.collQuickCopy=''}
  }
  if(shareLink){
    if(listMode==='wish'&&wishCount>0){shareLink.hidden=false;shareLink.dataset.collShareLink='wish';shareLink.textContent=t('分享徵卡連結')}
    else if(listMode==='trade'&&tradeCount>0){shareLink.hidden=false;shareLink.dataset.collShareLink='trade';shareLink.textContent=t('分享可換連結')}
    else if(!listMode&&!ownedEmpty){shareLink.hidden=false;shareLink.dataset.collShareLink='coll';shareLink.textContent=t('分享圖文連結')}
    else if(!listMode&&wishCount>0){shareLink.hidden=false;shareLink.dataset.collShareLink='wish';shareLink.textContent=t('分享徵卡連結')}
    else{shareLink.hidden=true;shareLink.dataset.collShareLink=''}
  }
  if(importHost.__html!==html){importHost.innerHTML=html;importHost.__html=html}
  renderLostPrices();
  document.querySelector('#collMenu [data-coll-series-toggle]')?.setAttribute('aria-checked',String(collectionUi.showSeries));
  renderTradeCalc();renderCollectionSeries();refreshCollectionValue();
}
function renderCollectionPage(){
  if(!inCollectionView()||!$('cards'))return;
  ensureCollectionHosts();
  const host=$('cards'),active=document.activeElement,wasInWall=Boolean(active?.closest?.('#cards')),focusKey=active?.closest?.('#cards .card')?.querySelector('[data-card-open]')?.dataset.cardOpen;
  const ownedItems=collectionItems(),allEntries=collectionEntries(),wishItems=allEntries.filter(item=>item.wish),tradeItems=ownedItems.filter(item=>item.trade>0);
  const filter=collectionUi.filter,listMode=filter.list||'';
  const sourceItems=listMode==='wish'?wishItems:listMode==='trade'?tradeItems:ownedItems;
  renderCollectionListSwitch(ownedItems.length,wishItems.length,tradeItems.length);
  const all=sourceItems.map(collectionWallRow);
  if(filter.game&&!all.some(row=>row.game===filter.game)){filter.game='';filter.series=''}
  if(filter.series&&!all.some(row=>row.game===filter.game&&row.seriesId===filter.series))filter.series='';
  const rows=all.filter(collectionRowMatches),filtered=Boolean(filter.game||filter.series);
  cardDisplayState='ready';host.classList.remove('game-entry-grid');$('loadMore').style.display='none';
  if(typeof showApplied==='function')showApplied(null);
  if(typeof syncCardsMode==='function')syncCardsMode();
  $('cardsTitle').textContent='我的收藏';$('cardsTitle').textContent=t('我的收藏');$('cardsMeta').textContent=filtered?t('{label}：{count} 款・{sync}',{label:window.collectionFilterLabel(),count:rows.length,sync:collectionSyncMeta()}):collectionSyncMeta();renderCollAccount();
  $('cardsSection').classList.toggle('coll-is-empty',!all.length);$('cardTools').hidden=false;
  // shortcut: renders whole collection, add paging if collections exceed ~500 cards
  if(all.length)cards(rows);
  else{currentCardRows=[];refreshRarityOptions([]);$('filterSummary').textContent='';host.classList.remove('list-view','rarity-view');host.innerHTML=listMode==='wish'?wishEmptyHtml():listMode==='trade'?tradeEmptyHtml():collectionEmptyHtml()}
  $('sideColl').innerHTML=collectionSideHtml(all);
  renderCollectionExtras();window.cardscopeSideNav?.refresh?.();syncPageTitle();
  if(wasInWall){const hit=focusKey&&[...host.querySelectorAll('[data-card-open]')].find(button=>button.dataset.cardOpen===focusKey);(hit||$('cardsTitle'))?.focus?.({preventScroll:true})}
}
const rerenderCollection=()=>{if(inCollectionView())renderCollectionPage()};
// ── 免登入唯讀圖文分享清單頁（?view=list，ADR 0064）──
const sharedListKindLabel=kind=>kind==='wish'?t('徵卡清單'):kind==='trade'?t('可換清單'):t('收藏清單');
function sharedListValuationText(){
  const fmtMoney=v=>typeof localPrice==='function'?localPrice(v):`NT$ ${Math.round(Number(v)).toLocaleString('en-US')}`;
  if(sharedListUi.state==='loading')return t('參考總值查詢中…');
  if(!sharedListUi.rows.length)return '';
  const fresh={};
  for(const [id,list] of Object.entries(sharedListUi.prices||{}))fresh[id]=(list||[]).filter(p=>!p.stale);
  return valueSumText(CS.valuate(sharedListUi.rows.map(row=>({id:row.id,quantity:1,condition:'',finish:''})),fresh,shopPrices(sharedListUi.rows)));
}
function renderSharedListSummary(){
  const summary=$('collSummary');if(!summary)return;
  const label=sharedListKindLabel(sharedListUi.kind),count=sharedListUi.state==='ready'?sharedListUi.rows.length:sharedListUi.ids.length;
  summary.hidden=false;summary.dataset.mode='shared';
  summary.innerHTML=`<b class="shared-list-badge">${e(t('{title}（共 {n} 張・唯讀分享）',{title:label,n:count}))}</b><span class="coll-sum-value" id="sharedListVal">${e(sharedListValuationText())}</span><button type="button" class="coll-quick-copy" data-shared-list-copy${sharedListUi.rows.length?'':' disabled'}>${t('複製文字清單')}</button><a class="coll-share-link" href="/?view=collection" data-spa>${t('建立我的清單')}</a>`;
}
async function loadSharedListData(kind,ids,key){
  const seq=++sharedListUi.seq;
  Object.assign(sharedListUi,{key,kind,ids,rows:[],prices:{},priceMeta:null,state:'loading'});
  renderSharedListSummary();
  setCardDisplayState('loading',t('正在載入分享清單…'));
  const results=new Array(ids.length).fill(null);
  let cursor=0;
  const worker=async()=>{
    while(cursor<ids.length){
      const idx=cursor++,id=ids[idx];
      try{
        const res=await fetch('/api/cards/'+encodeURIComponent(id)+'?jpwall=1');
        if(!res.ok)continue;
        const body=await res.json();
        if(body?.data)results[idx]=CS.sharedListCardRow(body.data,id);
      }catch{}
    }
  };
  const priceTask=fetch('/api/prices/reference',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cardIds:ids})})
    .then(r=>r.ok?r.json():null)
    .then(b=>b?.data||null)
    .catch(()=>null);
  await Promise.all([Promise.all(Array.from({length:Math.min(6,ids.length)},worker)),priceTask.then(data=>{
    if(!data||sharedListUi.seq!==seq)return;
    const map={};(data.cards||[]).forEach(row=>{map[row.cardId]=row.prices||[]});
    sharedListUi.prices=map;sharedListUi.priceMeta=data.meta||null;
  }),loadShopMain()]);
  if(sharedListUi.seq!==seq||!inSharedListView())return;
  const rows=results.filter(Boolean);
  sharedListUi.rows=rows;sharedListUi.state='ready';
  const host=$('cards');
  $('cardsMeta').textContent=t('共 {n} 張・唯讀分享',{n:rows.length});
  renderSharedListSummary();
  if(rows.length){cardDisplayState='ready';cards(rows)}
  else if(host){currentCardRows=[];host.classList.remove('list-view','rarity-view');host.innerHTML=`<div class="coll-empty"><p>${t('找不到這份分享清單中的卡片資料。')}</p><button type="button" class="coll-empty-cta" data-coll-explore>${t('回圖鑑首頁')}</button></div>`}
  syncPageTitle();
}
function renderSharedListPage(){
  if(!inSharedListView()||!$('cards'))return;
  ensureCollectionHosts();
  const parsed=CS.decodeSharedList(typeof location!=='undefined'?location.search:'');
  const label=sharedListKindLabel(parsed.kind),listKey=`${parsed.kind}:${parsed.ids.join(',')}`;
  const host=$('cards');
  $('cardsTitle').textContent=label;
  $('cardTools').hidden=true;$('loadMore').style.display='none';
  if(typeof showApplied==='function')showApplied(null);
  if(typeof syncCardsMode==='function')syncCardsMode();
  if(!parsed.ids.length){
    Object.assign(sharedListUi,{key:listKey,kind:parsed.kind,ids:[],rows:[],prices:{},priceMeta:null,state:'empty'});
    $('cardsMeta').textContent=t('唯讀分享清單');
    const summary=$('collSummary');if(summary)summary.hidden=true;
    currentCardRows=[];host.classList.remove('list-view','rarity-view','game-entry-grid');
    host.innerHTML=`<div class="coll-empty"><p>${t('這份分享清單網址是空的或格式不正確。')}</p><button type="button" class="coll-empty-cta" data-coll-explore>${t('回圖鑑首頁')}</button></div>`;
    syncPageTitle();return;
  }
  $('cardsMeta').textContent=t('共 {n} 張・唯讀分享',{n:sharedListUi.key===listKey&&sharedListUi.state==='ready'?sharedListUi.rows.length:parsed.ids.length});
  if(sharedListUi.key!==listKey){loadSharedListData(parsed.kind,parsed.ids,listKey);return}
  renderSharedListSummary();
  if(sharedListUi.state==='ready'&&sharedListUi.rows.length)cards(sharedListUi.rows);
  syncPageTitle();
}
function shareCollectionLink(kind,button){
  const listKind=kind==='wish'||kind==='trade'?kind:'coll';
  const items=listKind==='wish'?collectionEntries().filter(item=>item.wish):listKind==='trade'?collectionItems().filter(item=>item.trade>0):collectionItems();
  const encoded=CS.encodeSharedList({kind:listKind,items});
  if(!encoded.ids.length)return;
  const origin=(typeof location!=='undefined'&&location.origin)||'https://cardseektcg.com';
  const url=`${origin}/?view=list&t=${encoded.kind}&ids=${encoded.ids.map(encodeURIComponent).join(',')}`;
  const title=`${sharedListKindLabel(encoded.kind)} - CardSeek`;
  const toastText=encoded.truncated?t('已複製前 {max} 張卡片的分享連結（原清單共 {total} 張）',{max:CS.SHARED_LIST_MAX,total:encoded.total}):t('已複製分享連結（共 {n} 張）',{n:encoded.ids.length});
  window.shareCardSeekUrl?.(url,button,{title,copiedText:t('已複製連結'),toastText});
}
async function copySharedListText(button){
  if(!sharedListUi.rows.length)return;
  const seriesMap=new Map((typeof C!=='undefined'&&C.series||[]).map(row=>[row.id,row]));
  const rows=sharedListUi.rows.map(card=>{
    const gameId=card.game||(typeof cardGameId==='function'?cardGameId(card):'')||'';
    const seriesId=card.seriesId||card.printings?.find?.(p=>p.seriesId)?.seriesId||'';
    const sRow=seriesId?seriesMap.get(seriesId):null;
    const seriesName=sRow?(typeof titleName==='function'?titleName(sRow):sRow.nameZh||sRow.nameJa||sRow.nameEn||''):'';
    const regionCode=card.region||sRow?.region||card.printings?.[0]?.region||'';
    const regionLabel=regionCode&&typeof rn==='function'?rn(regionCode,gameId):'';
    return{gameName:gameId?collectionGameName(gameId):'',seriesName,...(regionLabel?{regionLabel}:{}),number:cleanListNumber(cardNumberLabel(card)),name:name(card),rarity:[cleanListRarity(cardRarityLabel(card)),cardParallelLabel(card)].filter(Boolean).join(' '),quantity:1,condition:''};
  });
  const url=typeof location!=='undefined'?location.href:'';
  const text=sharedListUi.kind==='wish'?CS.tradeListText({wants:rows,trades:[],url}):sharedListUi.kind==='trade'?CS.tradeListText({wants:[],trades:rows,url}):CS.collectionListText({items:rows,url});
  const result=await copyListText(text,sharedListKindLabel(sharedListUi.kind),button);
  if(result.ok){
    const msg=t('已複製 {n} 張卡片文字清單',{n:rows.length});
    if(typeof window!=='undefined'){window.cardseekToast?.(msg);window.announceLive?.(msg)}
    button?.focus?.();
  }
}
// 進入收藏頁（不是每次重畫）：價格與篩選從頭來，補齊快照後再查參考價。
function enterCollectionPage(){
  tradeCalc.open=false;
  Object.assign(collectionUi,{active:true,prices:{},priceMeta:null,pricesState:'idle',progress:'',pending:null,showSeries:false,filter:{game:'',series:'',list:''}});
  if(collectionEntries().length)resolveCollection().then(changed=>{if(changed)rerenderCollection();if(collectionEntries().length)return loadCollectionPrices()});
  syncIfStale();
}

// ── 雲端同步（docs/NEXT_PHASE_PLAN.md Y4）──
// 同步碼等於密碼：只放在這台瀏覽器的 localStorage（'cardscope-sync'），只在 POST body 送出，不進網址、不進訊息。
// 用 Google 登入時同一個鍵存 {google:true,...}（沒有同步碼），請求改帶 Authorization: Bearer（token 在下方「Google 登入」區塊）。
// 每張卡記一筆 [簽名, 最後改動時間, 是否已刪]：收藏每次寫入（persistCollection）就比對簽名，不同的卡把時間設成現在、不見的卡留墓碑。
// 開啟同步當下已有的卡：自己新開的記成現在；加入別人的雲端時，雲端已有的卡記成 0（最舊），所以兩邊不一樣時雲端版本優先，這台舊資料不會蓋掉它。
// 合併規則全在 CollectionStore.mergeSync（新的贏、墓碑保留 30 天）；網路或伺服器出錯只在這裡顯示狀態，本機收藏照常使用。
const SYNC_KEY='cardscope-sync',AUTH_KEY='cardscope-auth',PKCE_KEY='cardscope-pkce',OAUTH_STATE_KEY='cardscope-oauth-state',SYNC_DEBOUNCE_MS=3000,SYNC_GAP_MS=15000,SYNC_RETRY_MS=60000,SYNC_TOMBSTONE_MS=30*86400000;
const syncUi={busy:false,again:false,joining:false,status:'idle',text:'',at:0,timer:0,retry:0,stamp:0,applying:false,unsaved:false,paused422:false,confirm:'',notice:'',authBusy:false,authUrl:''};
// Google 頭像只收 Google 圖片主機的 https 網址（CSP img-src 也只開這台）。
const safeAvatar=url=>typeof url==='string'&&/^https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9/_=.%~-]{1,500}$/.test(url)?url:'';
function readAuthState(){
  try{
    const raw=JSON.parse(uiLocal.get(AUTH_KEY,'null'));
    if(!raw||typeof raw.accessToken!=='string'||!raw.accessToken||typeof raw.refreshToken!=='string'||!raw.refreshToken||!Number.isFinite(raw.expiresAt))return null;
    return{accessToken:raw.accessToken,refreshToken:raw.refreshToken,expiresAt:Number(raw.expiresAt),email:typeof raw.email==='string'?raw.email.slice(0,320):'',avatar:safeAvatar(raw.avatar)};
  }catch{return null}
}
let authState=readAuthState(),authPending=null;
const saveAuth=()=>authState?uiLocal.set(AUTH_KEY,JSON.stringify(authState)):false;
function clearAuth(){authState=null;authPending=null;try{localStorage.removeItem(AUTH_KEY)}catch{}}
function readSyncState(){
  try{
    const raw=JSON.parse(uiLocal.get(SYNC_KEY,'null')),google=raw?.google===true,code=google?'':CS.normalizeSyncCode(raw?.code);
    if((!google&&!code)||!raw.records||typeof raw.records!=='object'||Array.isArray(raw.records))return null;
    if(google&&!authState)return null;
    const records=Object.create(null);
    for(const [id,rec] of Object.entries(raw.records))if(Array.isArray(rec)&&typeof rec[0]==='string'&&Number.isFinite(rec[1]))records[id]=[rec[0],rec[1],rec[2]?1:0];
    const revision=Number.isInteger(raw.revision)&&raw.revision>0?raw.revision:0,dirty=Boolean(raw.dirty);
    return google?{google:true,revision,dirty,records}:{code,revision,dirty,records};
  }catch{return null}
}
syncState=readSyncState();
let syncSeen=uiLocal.get(SYNC_KEY,''); // 這個分頁上次讀到或寫出的同步紀錄
// 簽名和收藏要一起存：只存到其中一個，下次開頁會把補過資料的卡全部當成「剛改過」。
const saveSync=()=>{
  if(!syncState)return false;
  catchUp();if(syncUi.unsaved){syncUi.unsaved=false;writeCollection()}
  const text=JSON.stringify(syncState);if(!uiLocal.set(SYNC_KEY,text))return false;
  syncSeen=text;return true;
};
// 同一組同步的別的分頁改過哪些卡，就接過它記的時間；否則這個分頁會把別人的修改當成自己剛改的，或把別人的紀錄整份蓋掉。
function adoptSync(){
  const raw=syncState?uiLocal.get(SYNC_KEY,''):'';if(!raw||raw===syncSeen)return;
  let seen={};try{seen=JSON.parse(syncSeen||'{}').records||{}}catch{}
  const theirs=readSyncState();syncSeen=raw;
  if(!theirs||Boolean(theirs.google)!==Boolean(syncState.google)||theirs.code!==syncState.code)return;
  for(const [id,rec] of Object.entries(theirs.records)){
    if(String(seen[id])===String(rec)||syncState.records[id]?.[1]>=rec[1])continue;
    syncState.records[id]=rec;if(theirs.dirty){syncState.dirty=true;syncUi.stamp++}
  }
}
// Google 登入的 access token：離過期不到 60 秒或強制換新時，打 /api/auth/refresh 換新；換不過就清掉登入（回 ''）。
async function authToken(force=false){
  authToken.lastStatus=0;
  if(!authState){authToken.lastStatus=401;return''}
  if(!force&&authState.expiresAt*1000>Date.now()+60000)return authState.accessToken;
  if(authPending)return authPending;
  const current=authState;
  authPending=(async()=>{
    try{
      const response=await fetch('/api/auth/refresh',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({refreshToken:current.refreshToken}),cache:'no-store'});
      authToken.lastStatus=response.status;
      if(response.status===401||response.status===400){if(authState===current)clearAuth();return''}
      const data=(await response.json().catch(()=>null))?.data;
      if(!response.ok||!data?.accessToken||!data?.refreshToken||!Number.isFinite(data?.expiresAt))return force?'':current.accessToken;
      authState={accessToken:data.accessToken,refreshToken:data.refreshToken,expiresAt:Number(data.expiresAt),email:typeof data.email==='string'&&data.email?data.email:current.email,avatar:safeAvatar(data.avatar)||current.avatar||''};
      saveAuth();return authState.accessToken;
    }catch{authToken.lastStatus=0;return force?'':current.accessToken}
    finally{authPending=null}
  })();
  return authPending;
}
function base64Url(bytes){
  let bin='';for(const b of bytes)bin+=String.fromCharCode(b);
  if(typeof btoa==='function')return btoa(bin).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  return globalThis.Buffer.from(bin,'latin1').toString('base64url');
}
function utf8Bytes(text){
  if(typeof TextEncoder==='function')return new TextEncoder().encode(text);
  const s=unescape(encodeURIComponent(text)),out=new Uint8Array(s.length);
  for(let i=0;i<s.length;i++)out[i]=s.charCodeAt(i);
  return out;
}
async function makePkce(){
  const cryptoApi=(typeof window!=='undefined'&&window.crypto)||globalThis.crypto;
  const raw=cryptoApi.getRandomValues(new Uint8Array(32)),verifier=base64Url(raw);
  const digest=await cryptoApi.subtle.digest('SHA-256',utf8Bytes(verifier));
  return{verifier,challenge:base64Url(new Uint8Array(digest))};
}
const inAppLoginText=()=>t('App 內建的瀏覽器不能用 Google 登入。請從 App 的「⋯」選單改用手機瀏覽器開啟；這裡已有的收藏，可以用同步碼帶過去。');
async function startGoogleLogin(){
  if(syncUi.authBusy||syncUi.joining)return;
  if(inAppBrowser()){
    if(!$('syncDialog')?.open)openSyncDialog();
    return setSyncNotice(syncState?inAppLoginText():'');// 還沒同步時，對話框已經把登入鈕換成這段說明
  }
  syncUi.authBusy=true;setSyncNotice('正在前往 Google 登入…');
  try{
    let base=syncUi.authUrl,clientId=syncUi.googleClientId;
    if(!base){
      const response=await fetch('/api/auth/config',{cache:'no-store'});
      const data=(await response.json().catch(()=>null))?.data||{};
      base=data.url||'';clientId=data.googleClientId||'';
      if(base){syncUi.authUrl=base;syncUi.googleClientId=clientId}
    }
    if(!base)return setSyncNotice('Google 登入目前還沒有開放，請改用同步碼。');
    const {verifier,challenge}=await makePkce(),state=clientId?base64Url(window.crypto.getRandomValues(new Uint8Array(24))):'';
    try{sessionStorage.setItem(PKCE_KEY,verifier);if(state)sessionStorage.setItem(OAUTH_STATE_KEY,state);else sessionStorage.removeItem(OAUTH_STATE_KEY)}catch{return setSyncNotice('無法寫入瀏覽器儲存空間（可能是無痕模式），無法使用 Google 登入。')}
    const origin=(typeof location!=='undefined'&&location.origin)||'https://cardseektcg.com';
    // 有自家用戶端 ID 就直接找 Google、回到自家網域（同意畫面顯示 cardseektcg.com）；沒有就沿用 Supabase 轉址。
    const target=clientId
      ?`https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({client_id:clientId,redirect_uri:`${origin}/api/auth/google/callback`,response_type:'code',scope:'openid email',code_challenge:challenge,code_challenge_method:'S256',state,prompt:'select_account'})}`
      :`${base}/auth/v1/authorize?${new URLSearchParams({provider:'google',redirect_to:`${origin}/?view=collection`,code_challenge:challenge,code_challenge_method:'s256'})}`;
    if(typeof location!=='undefined')location.assign?location.assign(target):(location.href=target);
  }catch{setSyncNotice('連不上登入服務，請確認網路後再試。')}
  finally{syncUi.authBusy=false}
}
// 登入完成：若這台原本在用同步碼，先把同步碼雲端那份拉下來和本機合併，再切換成 Google 同步（同步碼停用，之後只跟 Google 帳號同步）。
async function enableGoogleSync(session){
  const hadCode=syncState&&!syncState.google?syncState.code:'';
  const prevRecords=syncState?.records||Object.create(null),oldAuth=authState,oldSync=syncState,now=Date.now();
  let remoteItems=[],googleRemote=[];
  if(hadCode){
    try{
      const pulled=await syncPost('pull',{code:hadCode},false);
      if(pulled.status!==200){setSyncNotice(`${syncFailText(pulled)}，尚未切換為 Google 登入，同步碼與本機收藏都還在。`);return false}
      if(Array.isArray(pulled.data?.items))remoteItems=pulled.data.items;
    }catch{setSyncNotice('連不上同步服務，尚未切換為 Google 登入，同步碼與本機收藏都還在。');return false}
  }
  authState={accessToken:session.accessToken,refreshToken:session.refreshToken,expiresAt:Number(session.expiresAt),email:String(session.email||''),avatar:safeAvatar(session.avatar)};
  const googleKnown=new Set();
  try{
    const gPulled=await syncPost('pull',{},true);
    if(gPulled.status!==200){authState=oldAuth;setSyncNotice(`${syncFailText(gPulled)}，沒有切換為 Google 同步，本機收藏不受影響。`);return false}
    if(Array.isArray(gPulled.data?.items)){googleRemote=gPulled.data.items;for(const entry of googleRemote)if(entry?.id)googleKnown.add(entry.id)}
  }catch{authState=oldAuth;setSyncNotice('連不上同步服務，沒有切換為 Google 同步，本機收藏不受影響。');return false}
  if(!saveAuth()){authState=oldAuth;if(!oldAuth)clearAuth();setSyncNotice('無法寫入瀏覽器儲存空間，沒有開啟同步。');return false}
  catchUp();const liveIds=new Set(syncAllItems().map(item=>item.id)),records=Object.create(null);
  for(const item of syncAllItems()){const prev=prevRecords[item.id];records[item.id]=[syncSig(item),prev&&!prev[2]?prev[1]:googleKnown.has(item.id)?0:now,0]}
  for(const [id,rec] of Object.entries(prevRecords))if(rec[2]&&!liveIds.has(id))records[id]=rec;
  const state={google:true,revision:0,dirty:true,records};
  const mergedRemote=CS.mergeSync(remoteItems,googleRemote);let lost=[];
  if(mergedRemote.length){
    const local=[];
    for(const item of syncAllItems()){const rec=records[item.id];local.push(syncItem(item,rec&&!rec[2]?rec[1]:0))}
    for(const [id,rec] of Object.entries(records))if(rec[2])local.push({id,deleted:true,updatedAt:syncIso(rec[1])});
    const {entries,replaced}=guardReleases(state,local.map(CS.normalizeSyncEntry).filter(Boolean),mergedRemote,[...remoteItems,...googleRemote]),merged=CS.mergeSync(entries,mergedRemote);
    lost=[...CS.droppedPrices(local,[...remoteItems,...googleRemote],merged),...replaced(merged)];
    try{applyMerged(state,merged,local)}catch(err){
      authState=oldAuth;syncState=oldSync;
      if(oldAuth)saveAuth();else clearAuth();
      if(oldSync)saveSync();else try{localStorage.removeItem(SYNC_KEY)}catch{}
      setSyncNotice(`${syncFailText(err)}，沒有切換為 Google 同步，本機收藏不受影響。`);
      return false;
    }
  }
  syncState=state;
  if(!saveSync()){syncState=oldSync;authState=oldAuth;if(oldAuth)saveAuth();else clearAuth();if(oldSync)saveSync();else try{localStorage.removeItem(SYNC_KEY)}catch{};setSyncNotice('無法寫入瀏覽器儲存空間，沒有開啟同步。');return false}
  Object.assign(syncUi,{status:'idle',text:'',notice:'',confirm:''});
  noteLostPrices(lost);refreshSyncTitleMeta();renderSyncDialog();await syncNow();
  return true;
}
// 從 Google 導回 ?view=collection&code=...（或 error=...）：立刻把網址上的參數清掉，拿 sessionStorage 的 verifier 向自家伺服器換 token（verifier 用過即刪）。
async function completeGoogleRedirect(){
  // 登入失敗的原因寫在同步對話框裡；對話框沒開使用者就看不到，所以失敗時直接打開它（體檢 SEC-05）
  const fail=text=>{setSyncNotice(text);openSyncDialog();return false};
  if(typeof location==='undefined'||!location.search)return false;
  const params=new URLSearchParams(location.search),code=params.get('code'),state=params.get('state'),oauthError=params.get('error')||(params.get('login')==='failed'?'failed':''),oauthDesc=params.get('error_description');
  if(!code&&!oauthError)return false;
  params.delete('code');params.delete('state');params.delete('login');params.delete('error');params.delete('error_description');
  const qs=params.toString(),cleanUrl=`${location.pathname}${qs?`?${qs}`:''}${location.hash||''}`;
  try{history.replaceState(history.state,'',cleanUrl)}catch{}
  if(!code){
    try{sessionStorage.removeItem(PKCE_KEY)}catch{}
    try{sessionStorage.removeItem(OAUTH_STATE_KEY)}catch{}
    return fail(oauthError==='access_denied'?'已取消 Google 登入，本機收藏不受影響。':oauthError==='failed'?'Google 登入沒有完成，本機收藏不受影響。':`${oauthDesc||oauthError||'Google 登入失敗'}，本機收藏不受影響。`);
  }
  let verifier='',savedState='';
  try{verifier=sessionStorage.getItem(PKCE_KEY)||'';savedState=sessionStorage.getItem(OAUTH_STATE_KEY)||'';sessionStorage.removeItem(PKCE_KEY);sessionStorage.removeItem(OAUTH_STATE_KEY)}catch{}
  // 帶 state 的是自家網域回呼：state 要和出發時存的一樣（防 CSRF 登入），交換時註明 provider。
  if(state&&state!==savedState)return fail('登入驗證不符，請再按一次「用 Google 登入」。');
  if(!verifier)return fail('登入驗證已過期，請再按一次「用 Google 登入」。');
  syncUi.authBusy=true;setSyncNotice('正在完成 Google 登入…');
  try{
    const response=await fetch('/api/auth/exchange',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(state?{code,verifier,provider:'google'}:{code,verifier}),cache:'no-store'});
    const payload=await response.json().catch(()=>null);
    if(!response.ok||!payload?.data?.accessToken)return fail((payload?.error||'Google 登入失敗')+'，本機收藏不受影響。');
    const ok=await enableGoogleSync(payload.data);if(!ok)openSyncDialog(); // 合併失敗的原因同樣要看得到
    return ok;
  }catch{return fail('連不上登入服務，請確認網路後再試。')}
  finally{syncUi.authBusy=false}
}
async function logoutGoogle(notice='已登出 Google 帳號，這台裝置已停止同步；本機的收藏都還在。'){
  const token=authState?.accessToken||'';
  clearAuth();stopSync(notice);
  if(token)try{await fetch('/api/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${token}`},cache:'no-store'})}catch{}
}
function collectionSyncMeta(){
  const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;
  if(!syncState)return t('未登入・只存在這台裝置');
  const time=syncUi.at?`（${new Date(syncUi.at).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})}）`:'';
  const state=syncUi.status==='syncing'?t('同步中…'):syncUi.status==='offline'?t('離線'):syncUi.status==='error'?t('同步暫時失敗'):syncUi.status==='ok'?`${t('已同步')}${time}`:syncState.dirty?t('待同步'):t('已開啟同步');
  return syncState.google?t('Google 雲端同步・{state}',{state}):t('同步碼同步・{state}',{state});
}
// 頁首右上角的帳號頭像：一眼看出有沒有登入、登入哪個帳號；點開可登入、登出或開同步設定。
// 有 Google 大頭照就顯示（直接從 Google 載入、不帶本站網址），沒有或載入失敗就用信箱第一個字。
const ACCOUNT_PERSON_ICON='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/></svg>';
function accountKind(){return !syncState?'none':syncState.google?'google':'code'}
function renderAccountMenu(){
  const menu=$('accountMenu');if(!menu||menu.hidden)return;
  const kind=accountKind(),email=authState?.email||'';
  const head=kind==='google'?`<p class="account-menu-who"><span class="account-menu-label">${t('已用 Google 登入')}</span><b>${e(email||t('Google 帳號'))}</b></p>`:kind==='code'?`<p class="account-menu-who"><span class="account-menu-label">${t('用同步碼同步中')}</span><b>${t('沒有登入帳號')}</b></p>`:`<p class="account-menu-who"><span class="account-menu-label">${t('未登入')}</span><b>${t('收藏只存在這台裝置')}</b></p>`;
  const state=kind==='none'?'':`<p class="account-menu-state">${e(collectionSyncMeta())}</p>`;
  const actions=kind==='none'?`<button type="button" class="sync-btn sync-google-btn" data-account="login">${GOOGLE_G_ICON}<span>${t('用 Google 登入同步')}</span></button><button type="button" class="account-menu-code" data-account="code">${t('不想登入？改用同步碼')}</button>`:`<button type="button" class="sync-btn" data-account="settings">${t('同步設定')}</button>${kind==='google'?`<button type="button" class="sync-btn" data-account="logout">${t('登出')}</button>`:''}`;
  menu.innerHTML=`<button type="button" class="sync-close account-menu-close" data-account="close" aria-label="${e(t('關閉'))}">×</button>${head}${state}<div class="account-menu-actions">${actions}</div>`;
}
function closeAccountMenu(focus){
  const menu=$('accountMenu'),btn=$('accountBtn');if(!menu||menu.hidden)return;
  menu.hidden=true;btn?.setAttribute('aria-expanded','false');if(focus)btn?.focus();
}
function renderAccountAvatar(){
  const bar=document.querySelector?.('header.top .bar');if(!bar)return;
  let btn=$('accountBtn');
  if(!btn){
    const box=document.createElement('div');box.className='account';
    box.innerHTML=`<button type="button" id="accountBtn" class="account-btn" aria-haspopup="true" aria-expanded="false" aria-controls="accountMenu"></button><div class="account-menu" id="accountMenu" role="group" aria-label="${e(t('帳號與雲端同步'))}" hidden></div>`;
    bar.append(box);btn=$('accountBtn');
    btn.addEventListener('click',()=>{const menu=$('accountMenu'),open=menu.hidden;menu.hidden=!open;btn.setAttribute('aria-expanded',String(open));if(open)renderAccountMenu()});
    $('accountMenu').addEventListener('click',event=>{
      const act=event.target.closest?.('[data-account]')?.dataset.account;if(!act)return;
      closeAccountMenu(act==='close');if(act==='close')return;
      if(act==='login')startGoogleLogin();else if(act==='logout')logoutGoogle();else{openSyncDialog($('accountBtn'));const alt=act==='code'&&$('syncDialog')?.querySelector('.sync-alt');if(alt)alt.open=true}
    });
    document.addEventListener('click',event=>{if(!box.contains(event.target))closeAccountMenu(false)});
    document.addEventListener('keydown',event=>{const menu=$('accountMenu');if(event.key==='Escape'&&menu&&!menu.hidden){event.preventDefault();event.stopPropagation();closeAccountMenu(true)}},true);
  }
  const kind=accountKind(),email=authState?.email||'';
  btn.dataset.kind=kind;
  const initial=`<span aria-hidden="true">${e((email.trim()[0]||'G').toUpperCase())}</span>`,avatar=kind==='google'?safeAvatar(authState?.avatar):'';
  btn.innerHTML=kind!=='google'?ACCOUNT_PERSON_ICON:avatar?`<img class="account-avatar" src="${e(avatar)}" alt="" width="40" height="40" referrerpolicy="no-referrer" decoding="async">`:initial;
  btn.querySelector('img')?.addEventListener('error',()=>{btn.innerHTML=initial},{once:true});
  const label=kind==='google'?t('帳號：已用 {email} 登入',{email:email||'Google'}):kind==='code'?t('帳號：用同步碼同步中'):t('帳號：未登入');
  const title=kind==='google'?t('已用 {email} 登入',{email:email||'Google'}):kind==='code'?t('用同步碼同步中'):t('未登入');
  btn.setAttribute('aria-label',label);btn.title=title;
  renderAccountMenu();
}
// 標題旁的帳號按鈕：未登入直接 Google 登入；Google 已登入直接登出；用同步碼的開同步設定。不必先點「管理」。
function renderCollAccount(){
  const meta=$('cardsMeta');if(!meta)return;
  let btn=$('collAccountBtn');
  if(!btn){
    btn=document.createElement('button');btn.type='button';btn.id='collAccountBtn';btn.className='coll-account-btn';
    btn.addEventListener('click',()=>{const kind=btn.dataset.kind;if(kind==='login')startGoogleLogin();else if(kind==='logout')logoutGoogle();else openSyncDialog()});
    meta.after(btn);
  }
  const kind=!syncState?'login':syncState.google?'logout':'settings';
  btn.dataset.kind=kind;btn.hidden=kind==='logout';
  btn.innerHTML=kind==='login'?`${GOOGLE_G_ICON}<span>${t('用 Google 登入同步')}</span>`:kind==='logout'?t('登出'):t('同步設定');
  btn.title=kind==='logout'&&authState?.email?t('目前登入：{email}（登出後本機收藏都還在）',{email:authState.email}):'';
}
function refreshSyncTitleMeta(){
  renderAccountAvatar();
  if(!inCollectionView())return;
  renderCollAccount();
  const meta=$('cardsMeta');if(!meta)return;
  const filter=collectionUi.filter,filtered=Boolean(filter.game||filter.series);
  if(filtered){const listMode=filter.list||'',src=listMode==='wish'?syncAllItems().filter(item=>item.wish):listMode==='trade'?collectionItems().filter(item=>item.trade>0):collectionItems();const rows=src.map(collectionWallRow).filter(collectionRowMatches);meta.textContent=`${window.collectionFilterLabel()}：${rows.length} 款・${collectionSyncMeta()}`}
  else meta.textContent=collectionSyncMeta();
}
const syncAllItems=()=>typeof collectionEntries==='function'?collectionEntries():CS.itemsFromLegacy([],watchlist,watchlistMeta).filter(item=>item.quantity>0||item.wish);
// 只看使用者會改的欄位；seriesId／game／region 這類補存的提示不算改動。
// 印刷編號不放進簽章（回退到舊前端時，舊版 stampSync 才不會把沒改過的卡重新蓋時間）；玩家選或換印刷靠 printingAt 觸發同步。
function syncSig(item){
  const text=JSON.stringify([item.canonicalId,item.favorite,item.quantity,item.condition,item.finish,item.note,...(item.wish||item.trade>0?[Boolean(item.wish),Number(item.trade)||0]:[]),...(item.cost>0?[Number(item.cost)]:[]),...(item.refJpy>0?[['ref',item.refJpy,item.refDate||'']]:[]),...(item.versionConfirmed?[['edition',item.region||'']]:[])])/* 沒用到願望單／可換／成本／我的參考價／已確認版本的舊項目簽章不變，上線時才不會全部重新蓋時間 */;
  let a=0x811c9dc5,b=5381;for(let at=0;at<text.length;at++){const code=text.charCodeAt(at);a=Math.imul(a^code,16777619);b=Math.imul(b,33)^code}
  return (a>>>0).toString(36)+(b>>>0).toString(36);
}
const syncIso=ms=>new Date(ms).toISOString();
const syncItem=(item,ms)=>({...item,printingAt:watchlistMeta[item.id]?.printingAt,updatedAt:syncIso(ms)});
const syncCanon=list=>JSON.stringify(list.map(entry=>JSON.stringify(entry,Object.keys(entry).sort())));
// 舊前端（還開著的舊分頁、退回舊版）不認得印刷：拉回別台資料或匯入時會只換價格、或把編號洗掉。所以每次存檔都在選過印刷的卡上留一份 picked（當時的印刷與價格），
// 載入時對不上就是舊前端動過：版本（地區、系列）被換掉就連價格整組還原；版本沒變只有價格不同，先記在 oldTabPrices，同步時雲端是同一個印刷、這台又比較新才留著（使用者在舊分頁填的），其他就用回 picked 的價格（可能是舊前端從雲端拉下來的）。
var oldTabPrices=new Map(); // var：開頁搬舊資料時會比這行先存檔，那時還沒核對，不可以蓋掉 picked
const pickFields=(from,keys)=>Object.fromEntries(keys.filter(key=>from[key]).map(key=>[key,from[key]])),priceKey=meta=>JSON.stringify(pickFields(meta,PRICE_FIELDS));
function keepPicked(){
  if(!oldTabPrices)return;
  for(const [id,meta] of Object.entries(watchlistMeta)){
    if(oldTabPrices.has(id)&&oldTabPrices.get(id)===priceKey(meta))continue;
    oldTabPrices.delete(id);
    if(meta.printingAt)meta.picked=pickFields(meta,['printingId','region','seriesId',...PRICE_FIELDS]);else delete meta.picked;
  }
}
function restorePicked(metas=watchlistMeta){
  const lost=[],changed=[];oldTabPrices.clear();
  for(const [id,meta] of Object.entries(metas)){
    const picked=meta.printingAt&&meta.picked;if(!picked)continue;
    const priced=priceKey(meta)!==priceKey(picked),moved=['region','seriesId'].some(key=>(meta[key]||'')!==(picked[key]||''));
    if(moved&&priced)lost.push({...meta,id});
    if(moved||(meta.printingId||'')!==(picked.printingId||'')){
      for(const field of ['printingId','officialCardNumber','notPrinted','rarity','image','version','numberChecked','printingChecked','printingUnconfirmed','printingChoices',...(moved?['region','seriesId',...PRICE_FIELDS]:[])])delete meta[field];
      Object.assign(meta,moved?picked:pickFields(picked,['printingId']));if(!picked.printingId)meta.printingUnconfirmed=true;
      changed.push(id);
    }
    if(!moved&&priced&&picked.printingId)oldTabPrices.set(id,priceKey(meta));
  }
  noteLostPrices(lost);return changed;
}
const ownPrices=(local,remote)=>oldTabPrices.size?local.map(entry=>{
  if(entry.deleted)return entry;
  const far=oldTabPrices.has(entry.id)&&remote.find(row=>row.id===entry.id);if(!far||far.printingId===entry.printingId&&entry.updatedAt>far.updatedAt)return entry;
  const {refJpy,refDate,cost,...rest}=entry;return{...rest,...pickFields(watchlistMeta[entry.id].picked,PRICE_FIELDS)};
}):local;
// 沒沿用的金額存在這台裝置，收藏頁一直列著，直到使用者按「知道了」；同步常在別的頁面跑，只閃一下狀態列會沒人看到。
const LOST_KEY='cardscope-lost-prices',lostPriceRow=item=>`${watchlistMeta[item.id]?.nameZh||watchlistMeta[item.id]?.nameEn||item.id}（${importConflictSummary(item)}）`;
const lostPriceText=(lost,list)=>t('有 {n} 張卡兩邊的印刷版本不同或未確認，這些參考價與成本沒有沿用，要用的話請到卡片上重填：{list}',{n:new Set(lost.map(item=>item.id)).size,list});
function noteLostPrices(lost){
  lost=lost.filter(({id,kept,...row})=>{const now=watchlistMeta[id];return !kept||!now||['printingId','refJpy','cost'].some(key=>(row[key]||'')!==(now[key]||''))});
  if(!lost.length)return;
  const saved=readUiObject(LOST_KEY);
  for(const {id,region,seriesId,printingId,refJpy,cost,kept} of lost){const key=JSON.stringify([id,printingId,refJpy,cost]);saved[key]={...saved[key],id,region,seriesId,printingId,refJpy,cost,...(kept?{kept}:{})}}
  uiLocal.set(LOST_KEY,JSON.stringify(saved));
  setSyncNotice(lostPriceText(lost,`${lost.slice(0,5).map(lostPriceRow).join('、')}${lost.length>5?'…':''}`));renderLostPrices();
}
function dropLostPrices(keys){
  const saved=readUiObject(LOST_KEY);for(const key of keys)delete saved[key];
  if(Object.keys(saved).length)uiLocal.set(LOST_KEY,JSON.stringify(saved));else try{localStorage.removeItem(LOST_KEY)}catch{}
  renderLostPrices();
}
// 改用沒沿用的那一筆：印刷和金額整組換回去，張數和備註留現在的；被換下來的也列出來，可以再換回來。
function useLostPrice(key){
  const row=readUiObject(LOST_KEY)[key];if(!row?.kept)return false;
  catchUp();
  const {id,kept}=row,now=watchlistMeta[id],q=watchQuantity(id),had=now&&(q>0||now.wish)?lostEntry({id,q,meta:now}):null;
  if(kept.q>0&&!q)watchlist[id]=kept.q;
  const {picked,...meta}={...kept.meta,...withoutFields(had?now:{},HELD_FIELDS),printingAt:CS.nextPrintingAt(now?.printingAt,Date.now())};
  watchlistMeta[id]=meta;if(collectionUi.prices)delete collectionUi.prices[id];
  if(!persistCollection()){collectionStatus('無法寫入瀏覽器儲存空間，這次的變更關掉頁面後會消失；請先匯出備份。');return false}
  dropLostPrices([key]);if(had)noteLostPrices([had]);
  refreshGrid();return true;
}
function renderLostPrices(){
  const host=$('collLostHost');if(!host)return;
  const rows=Object.entries(readUiObject(LOST_KEY)).filter(([,item])=>item?.id),lost=rows.map(([,item])=>item);host.__keys__=rows.map(([key])=>key);
  const html=lost.length?`<section class="coll-import coll-lost"><p role="status">${e(lostPriceText(lost,''))}</p><ul>${rows.map(([key,item])=>`<li>${e(lostPriceRow(item))}${item.kept?` <button type="button" data-coll-lost-use="${e(key)}" aria-label="${e(`${t('改用這一筆')}：${lostPriceRow(item)}`)}">${e(t('改用這一筆'))}</button>`:''}</li>`).join('')}</ul><button type="button" data-coll-lost-ok>${e(t('知道了'))}</button></section>`:'';
  if(host.__html!==html){host.innerHTML=html;host.__html=html}
}
// 舊分頁一存檔就把去掉金額的日版收錄都當成剛改過：張數、品況這些沒變的，時間還原成原本的，才不會贏過另一台後來改的。
function settleHeld(only=()=>true){
  if(syncState)for(const [id,saved] of Object.entries(readHeld())){
    const rec=syncState.records[id],itemOf=(q,meta)=>CS.itemsFromLegacy([],{[id]:q},{[id]:meta})[0];if(!rec||rec[2]||!saved?.meta||!watchlistMeta[id]||!only(id))continue;
    if(Array.isArray(saved.rec)&&!saved.rec[2]&&saved.rec[1]<rec[1]&&syncSig(itemOf(saved.q,saved.meta))===syncSig(itemOf(watchlist[id],watchlistMeta[id])))rec[1]=saved.rec[1];
    resignSync(id);
  }
}
// 這台看過的、雲端上的日版收錄記一份內容（up）。本機的和它不同＝還沒上傳過；雲端的和它不同＝這台還沒看過。這兩種都不可以被別處的移除或另一版無聲取代：
// 還沒上傳的遇到移除就留著；被另一版或另一個金額取代的，列出來讓玩家改回。
const sentKey=(state,item)=>JSON.stringify([state.google?'google':state.code.slice(0,4),item.printingId,item.printingAt||'',item.quantity,Boolean(item.wish),item.trade||0,item.condition||'',item.finish||'',item.note||'',item.refJpy||0,item.refDate||'',item.cost||0]);
function guardReleases(state,local,remote,clouds=remote){
  const held=readHeld(),far=new Map(remote.map(entry=>[entry.id,entry])),unseen=entry=>!entry.deleted&&CS.isJpRelease(entry)&&!(state.revision>0&&held[entry.id]?.up===sentKey(state,entry)),rows=[];
  const entries=local.map(entry=>{
    if(!unseen(entry))return entry;
    rows.push({id:entry.id,q:watchQuantity(entry.id),meta:{...watchlistMeta[entry.id]}});
    const gone=far.get(entry.id),ms=gone?.deleted?Date.parse(gone.updatedAt)+1:0;if(!(ms>Date.parse(entry.updatedAt)))return entry;
    state.records[entry.id]=[state.records[entry.id]?.[0]||'',ms,0];return{...entry,updatedAt:syncIso(ms)};
  });
  for(const entry of clouds)if(unseen(entry)){const {updatedAt,quantity,favorite,...meta}=entry;rows.push({id:entry.id,q:quantity,meta})}
  return{entries,replaced:merged=>{const kept=new Map(merged.map(entry=>[entry.id,entry]));return rows.filter(({id,meta})=>{const now=kept.get(id);return !now||now.deleted||now.printingId!==meta.printingId||['refJpy','cost'].some(key=>meta[key]>0&&meta[key]!==now[key])}).map(lostEntry)}};
}
restorePicked().forEach(resignSync);
settleHeld();
if(heldLost.length){noteLostPrices(heldLost);writeCollection()}
// persistCollection 每次寫入都會呼叫：簽名不同、剛選過印刷、或還沒有紀錄的卡記成現在，不見的卡記成墓碑；有改動就稍後同步。套用雲端變更時（applying）不記。
function stampSync(saving=true){
  if(!syncState||syncUi.applying)return;
  catchUp();
  const live=new Map(syncAllItems().map(item=>[item.id,item])),records=syncState.records,now=Date.now();let changed=false;
  for(const [id,item] of live){
    const sig=syncSig(item),rec=records[id],at=Date.parse(watchlistMeta[id]?.printingAt)||0;
    if(rec&&!rec[2]&&at>rec[1])syncUi.paused422=false; // 重新選了印刷，值得再同步一次
    if(!rec||rec[2]||rec[0]!==sig||at>rec[1]){records[id]=[sig,Math.max(now,at),0];changed=true}
  }
  if(saving)for(const [id,rec] of Object.entries(records))if(!live.has(id)&&!rec[2]){records[id]=[rec[0],now,1];changed=true}
  if(changed){syncState.dirty=true;syncUi.stamp++;saveSync();if(saving)syncSoon()}else if(syncUi.unsaved)saveSync();
}
// 自動補資料不是使用者改的：只換簽名、不換時間，補出來的內容才不會贏過另一台較新的版本。改完一筆就要馬上叫，否則使用者同時改別張時會一起被記成現在。
function resignSync(id){
  const rec=syncState?.records[id];if(!rec||rec[2])return;
  const item=CS.itemsFromLegacy([],{[id]:watchlist[id]},{[id]:watchlistMeta[id]})[0];if(item){rec[0]=syncSig(item);syncUi.unsaved=true}
}
// 舊 ID 自動換成實體卡 ID：新舊兩筆都用原本的時間。只有兩筆合成一筆、或那張實體卡在別台刪過時多 1 毫秒，合併後的內容才留得住；使用者真的改過的仍然比較新。
function moveSync(from,to,move){
  const a=syncState?.records[from],b=syncState?.records[to];syncUi.applying=true;
  try{move(Boolean(a&&b&&!a[2]&&!b[2]&&a[1]>b[1]))}finally{syncUi.applying=false}
  if(!a||a[2])return;
  syncState.records[to]=['',b?Math.max(a[1],b[1])+1:a[1],0];syncState.records[from]=[a[0],a[1],1];resignSync(to);
  syncState.dirty=true;syncUi.stamp++;syncSoon();
}
// 目前收藏 → 要送出的項目（含墓碑，超過 30 天的墓碑順手清掉）；過不了同一套驗證的項目不送，免得整份被伺服器拒絕。
function syncEntries(){
  const live=new Map(syncAllItems().map(item=>[item.id,item])),records=syncState.records,cut=Date.now()-SYNC_TOMBSTONE_MS,out=[];
  for(const item of live.values()){const rec=records[item.id];out.push(syncItem(item,rec&&!rec[2]?rec[1]:0))}
  for(const [id,rec] of Object.entries(records))if(rec[2]&&!live.has(id)){if(rec[1]<cut)delete records[id];else out.push({id,deleted:true,updatedAt:syncIso(rec[1])})}
  return out.map(CS.normalizeSyncEntry).filter(Boolean);
}
// google：帶 Bearer、body 拿掉 code；伺服器回 401 時先換新 token 再試一次，還是 401 就交給呼叫端（syncNow 會登出）。
async function syncPost(action,body,google=Boolean(syncState?.google)){
  for(let attempt=0;;attempt++){
    const headers={'Content-Type':'application/json'};
    if(google){const token=await authToken(attempt>0);if(!token)return{status:authToken.lastStatus>=500?authToken.lastStatus:authToken.lastStatus===0?502:401,data:null,error:''};headers.Authorization=`Bearer ${token}`}
    const control=new AbortController(),timer=setTimeout(()=>control.abort(),15000),{code,...rest}=body||{};
    try{
      const response=await fetch(`/api/sync/${action}?jpwall=1`,{method:'POST',headers,body:JSON.stringify(google?rest:body),signal:control.signal,cache:'no-store'});
      if(google&&response.status===401&&!attempt)continue;
      const payload=await response.json().catch(()=>null);
      return{status:response.status,data:payload?.data,error:payload?.error||''};
    }finally{clearTimeout(timer)}
  }
}
function syncFailText(error){
  const status=error?.status;
  if(status===401)return'登入已失效，請重新用 Google 登入';
  if(status===429)return'同步太頻繁了';
  if(status===503)return'雲端同步目前還沒有開放';
  if(status===413)return'收藏資料太大，無法同步';
  if(status===400)return'收藏裡有格式無法同步的資料';
  if(status===409)return'另一台裝置正好也在同步';
  if(status===422)return t('雲端收藏包含新版印刷版本資訊，請重新載入頁面後再同步');
  if(status===-1)return'無法寫入瀏覽器儲存空間，沒有套用雲端的變更';
  return'同步服務暫時連不上';
}
function syncStatusText(){
  const head=syncState?.google&&authState?.email?`已用 ${authState.email} 登入・`:'';
  if(syncUi.status==='syncing')return`${head}同步中…`;
  if(syncUi.status==='offline')return`${head}目前離線，連上網路後會自動同步。`;
  if(syncUi.status==='error')return syncUi.paused422?`${head}${syncUi.text}。${t('本機收藏與尚未同步的修改都已保留，已暫停自動重試。')}`:`${head}${syncUi.text}。本機收藏不受影響，稍後會自動再試。`;
  if(syncUi.status==='ok')return`${head}已同步\u2060（${new Date(syncUi.at).toLocaleTimeString('zh-TW',{hour:'2-digit',minute:'2-digit',hour12:false})}）`;
  return`${head}${syncState?.dirty?'有改動還沒同步。':'還沒同步。'}`;
}
function setSyncStatus(status,text=''){
  Object.assign(syncUi,{status,text});
  const node=$('syncState');if(node)node.textContent=syncStatusText();
  refreshSyncTitleMeta();
}
function setSyncNotice(text){syncUi.notice=text;const node=$('syncNotice');if(node)node.textContent=text}
// 套用合併結果：只換收藏內容，畫面快照沿用；寫不進去就整個放棄（commitItems 會還原）。然後以合併結果重建每張卡的紀錄。
function applyMerged(state,merged,local){
  const before=new Map(local.map(entry=>[entry.id,entry])),live=merged.filter(entry=>!entry.deleted).map(({updatedAt,...item})=>({...item,printingAt:item.printingAt||''})),had=new Set(syncAllItems().map(item=>item.id));
  const changed=merged.filter(entry=>!before.has(entry.id)||syncCanon([before.get(entry.id)])!==syncCanon([entry])).length;
  const printingChanged=live.some(item=>(item.printingId||'')!==(before.get(item.id)?.printingId||''));
  syncUi.applying=true;
  try{if(!commitItems(live))throw{status:-1}}finally{syncUi.applying=false}
  const items=new Map(syncAllItems().map(item=>[item.id,item])),records=Object.create(null);
  for(const entry of merged){const ts=Date.parse(entry.updatedAt)||0;if(entry.deleted)records[entry.id]=['',ts,1];else if(items.has(entry.id))records[entry.id]=[syncSig(items.get(entry.id)),ts,0]}
  state.records=records;syncUi.unsaved=true;saveSync();
  refreshGrid();
  if(inCollectionView()){
    collectionStatus(`雲端同步：已套用其他裝置的 ${changed} 筆變更。`);
    if(printingChanged||live.some(item=>!had.has(item.id))){collectionUi.pricesState='idle';resolveCollection().then(()=>{rerenderCollection();return loadCollectionPrices()}).catch(()=>{})}
  }
}
// 一次同步。快路徑：只有本機有改動、又知道雲端版本時直接寫（一次請求）；版本不符（409）或印刷版本資訊需先合併（422）就拉回來合併再寫，最多兩輪。
async function syncOnce(state){
  const alive=()=>syncState===state,{code}=state;
  const finish=(revision,mark,entries)=>{
    if(oldTabPrices.size){oldTabPrices.clear();syncUi.unsaved=true}
    const held=readHeld(),seen=entries.filter(entry=>held[entry.id]||CS.isJpRelease(entry));if(seen.length){syncUi.sent=Object.fromEntries(seen.map(entry=>[entry.id,!entry.deleted&&CS.isJpRelease(entry)?sentKey(state,entry):'']));syncUi.unsaved=true}
    state.revision=revision;state.dirty=syncUi.stamp!==mark;saveSync();
  };
  // 同步前（stampSync(false)）先接上別的分頁剛存的，沒有開同步的分頁改的也補記時間；不見的卡不在這時當成移除，只有存檔時才算
  catchUp();stampSync(false);
  if(state.dirty&&state.revision>0&&!oldTabPrices.size){
    const mark=syncUi.stamp,items=syncEntries(),sent=await syncPost('push',{code,items,revision:state.revision});
    if(!alive())return;
    if(sent.status===200)return finish(sent.data.revision,mark,items);
    if(sent.status!==409&&sent.status!==422)throw sent;
  }
  for(let round=0;round<2;round++){
    const pulled=await syncPost('pull',{code});if(!alive())return;
    if(pulled.status!==200)throw pulled;
    const remote=pulled.data.items,revision=pulled.data.revision;
    if(state.revision>0&&revision===0)return stopSync('雲端資料已經被刪除（可能是另一台裝置刪的），這台裝置已停止同步，本機收藏沒有動。');
    catchUp();stampSync(false);
    const {entries:local,replaced}=guardReleases(state,syncEntries(),remote),mark=syncUi.stamp,merged=CS.mergeSync(ownPrices(local,remote),remote),remoteClean=CS.mergeSync([],remote);
    const lost=[...CS.droppedPrices(local,remote,merged,id=>state.dirty||oldTabPrices.has(id)),...replaced(merged)];
    if(syncCanon(merged)!==syncCanon(local))applyMerged(state,merged,local);
    noteLostPrices(lost);
    if(syncCanon(merged)===syncCanon(remoteClean))return finish(revision,mark,merged); // 雲端已經是這一份，不用寫
    const stripConfirmed=list=>list.map(({versionConfirmed,...rest})=>rest),repaired=state.repaired||(state.repaired=Object.create(null));
    const onlyStripped=syncCanon(stripConfirmed(merged))===syncCanon(stripConfirmed(remoteClean));
    const strippedEntries=onlyStripped?merged.filter(entry=>entry.versionConfirmed&&!remoteClean.find(row=>row.id===entry.id)?.versionConfirmed):[];
    if(onlyStripped&&strippedEntries.length&&strippedEntries.every(entry=>repaired[entry.id]===entry.updatedAt))return finish(revision,mark,merged);
    const pushed=await syncPost('push',{code,items:merged,revision});if(!alive())return;
    if(pushed.status===200){if(onlyStripped)strippedEntries.forEach(entry=>{repaired[entry.id]=entry.updatedAt});return finish(pushed.data.revision,mark,merged)}
    if(pushed.status!==409)throw pushed;
  }
  throw{status:409};
}
async function syncNow(){
  if(!syncState)return;
  if(syncUi.busy){syncUi.again=true;return}
  clearTimeout(syncUi.timer);clearTimeout(syncUi.retry);
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return setSyncStatus('offline');
  const state=syncState;syncUi.busy=true;syncUi.again=false;syncUi.paused422=false;setSyncStatus('syncing');
  try{await syncOnce(state);if(syncState===state){syncUi.at=Date.now();setSyncStatus('ok')}}
  catch(error){
    if(syncState===state){
      if(state.google&&error?.status===401){clearAuth();stopSync('Google 登入已失效，請重新登入；這台裝置的收藏都還在。');return}
      if(error?.status===422){
        // 持續印刷版本衝突：保留本機未同步修改與 dirty 旗標，停止自動排程重試，待使用者重載或手動處理後再繼續。
        syncUi.paused422=true;syncUi.again=false;state.dirty=true;saveSync();
        setSyncStatus('error',syncFailText(error));
        return;
      }
      setSyncStatus('error',syncFailText(error));syncUi.retry=setTimeout(syncNow,error?.status===429?SYNC_RETRY_MS+5000:SYNC_RETRY_MS);
    }
  }
  finally{syncUi.busy=false;if(syncUi.again&&syncState&&!syncUi.paused422){syncUi.again=false;syncSoon(500)}}
}
function syncSoon(delay=SYNC_DEBOUNCE_MS){if(!syncState||syncUi.paused422)return;clearTimeout(syncUi.timer);syncUi.timer=setTimeout(syncNow,delay)}
const syncIfStale=force=>{if(syncState&&!syncUi.paused422&&(force||syncState.dirty||Date.now()-syncUi.at>SYNC_GAP_MS))syncNow()};
// 開啟：沒有 codeText 就產生新碼；有就是加入別台裝置的碼（雲端要真的有這組資料才加入）。
async function startSync(codeText){
  if(syncState||syncUi.joining)return;
  const joining=String(codeText||'').trim()!=='',code=joining?CS.normalizeSyncCode(codeText):CS.generateSyncCode(),now=Date.now(),known=new Set();
  if(!code)return setSyncNotice('同步碼格式不對：要 26 個以上的英文字母與數字（橫線、空格與大小寫都沒關係）。');
  if(joining){
    syncUi.joining=true;setSyncNotice('正在確認同步碼…');
    try{
      const pulled=await syncPost('pull',{code});
      if(pulled.status!==200)return setSyncNotice(`${syncFailText(pulled)}，沒有加入。`);
      if(!pulled.data?.revision)return setSyncNotice('找不到這組同步碼的雲端資料。請確認同步碼，或先在原本的裝置開啟雲端同步。');
      for(const entry of pulled.data.items||[])known.add(entry?.id);
    }catch{return setSyncNotice('連不上同步服務，請確認網路後再試。')}
    finally{syncUi.joining=false}
    catchUp();const records=Object.create(null);
    for(const item of syncAllItems()){
      records[item.id]=[syncSig(item),known.has(item.id)?0:now,0];
      if(known.has(item.id)&&watchlistMeta[item.id]){delete watchlistMeta[item.id].printingAt;syncUi.unsaved=true} // 雲端已有的卡以雲端為準，印刷也一樣
    }
    syncState={code,revision:0,dirty:true,records};
    if(!saveSync()){syncState=null;return setSyncNotice('無法寫入瀏覽器儲存空間，沒有開啟同步。')}
    Object.assign(syncUi,{status:'idle',text:'',notice:'',confirm:''});refreshSyncTitleMeta();renderSyncDialog('#syncCode');syncNow();
    return;
  }
  syncUi.joining=true;setSyncNotice('正在建立雲端同步空間…');
  try{
    catchUp();const records=Object.create(null),entries=[];
    for(const item of syncAllItems()){records[item.id]=[syncSig(item),now,0];entries.push(syncItem(item,now))}
    const mark=syncUi.stamp,pushed=await syncPost('push',{code,items:entries.map(CS.normalizeSyncEntry).filter(Boolean),revision:0},false);
    if(pushed.status!==200)return setSyncNotice(`${syncFailText(pushed)}，沒有開啟同步。`);
    syncState={code,revision:pushed.data.revision,dirty:syncUi.stamp!==mark,records};
    if(!saveSync()){syncState=null;return setSyncNotice('無法寫入瀏覽器儲存空間，沒有開啟同步。')}
    syncUi.at=Date.now();Object.assign(syncUi,{status:'ok',text:'',notice:'',confirm:''});refreshSyncTitleMeta();renderSyncDialog('#syncCode');
    if(syncState.dirty)syncSoon();
  }catch{setSyncNotice('連不上同步服務，請確認網路後再試。')}
  finally{syncUi.joining=false}
}
// 只清掉這台裝置上的同步碼與紀錄；雲端資料不動，收藏不動。
function stopSync(notice){
  const wasGoogle=Boolean(syncState?.google);
  clearTimeout(syncUi.timer);clearTimeout(syncUi.retry);syncState=null;
  if(wasGoogle)clearAuth();
  try{localStorage.removeItem(SYNC_KEY)}catch{}
  Object.assign(syncUi,{status:'idle',text:'',again:false,paused422:false,confirm:'',notice});
  refreshSyncTitleMeta();
  if($('syncDialog')?.open)renderSyncDialog('[data-sync-google],[data-sync-start]');
}
async function deleteCloud(){
  if(!syncState)return;
  if(syncUi.busy){syncUi.confirm='';renderSyncDialog('[data-sync-delete]');return setSyncNotice('正在同步中，請等它完成再刪除。')}
  syncUi.busy=true;const {code,google}=syncState;
  try{
    const done=await syncPost('delete',{code});
    if(done.status!==200)throw done;
    const token=google?authState?.accessToken||'':'';
    stopSync('已刪除雲端資料，這台裝置也已停止同步；這台的收藏都還在。其他裝置下次同步時會發現雲端資料不見而停止同步。');
    if(token)try{await fetch('/api/auth/logout',{method:'POST',headers:{Authorization:`Bearer ${token}`},cache:'no-store'})}catch{}
  }catch(error){syncUi.confirm='';renderSyncDialog('[data-sync-delete]');setSyncNotice(`${syncFailText(error)}，雲端資料沒有刪除。`)}
  finally{syncUi.busy=false}
}
// ── 雲端同步的對話框（原生 <dialog>：Esc 關閉、焦點留在裡面；內容只用 class，沒有行內事件）──
const GOOGLE_G_ICON='<svg class="sync-google-icon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/></svg>';
function syncDialogHtml(){
  const t=typeof globalThis.t==='function'?globalThis.t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k;
  const top=`<div class="sync-top"><h2 id="syncTitle" tabindex="-1">${t('雲端同步')}</h2><button type="button" class="sync-close" data-sync-close aria-label="${e(t('關閉'))}">×</button></div>`;
  if(!syncState)return `<div class="sync-box">${top}<div class="sync-hero"><p class="sync-lead"><span class="sync-line">${t('登入後，手機與電腦')}<b>${t('自動共用同一份收藏')}</b>，</span><span class="sync-line">${t('現有收藏會')}<b>${t('自動合併、不覆蓋')}</b>。</span></p>${inAppBrowser()?`<p class="sync-lead">${e(inAppLoginText())}</p>`:`<button type="button" class="sync-btn sync-google-btn" data-sync-google>${GOOGLE_G_ICON}<span>${t('用 Google 登入，自動同步')}</span></button>`}<ul class="sync-facts"><li><b>${t('不寄信、不公開')}</b>${t('，隨時可登出或刪除雲端資料')}</li><li><b>${t('超過 180 天')}</b>${t('未同步或更新，雲端資料會自動清除')}</li></ul></div><details class="sync-alt"${inAppBrowser()?' open':''}><summary><span>${t('不想登入？改用同步碼')}</span>${SYNC_CHEVRON}</summary><div class="sync-alt-body"><p class="meta">${t('免登入，')}<b>${t('同步碼就是密碼')}</b>${t('，遺失無法重設或找回，請自行妥善記下。')}</p><button type="button" class="sync-btn" data-sync-start>${t('開啟雲端同步（產生同步碼）')}</button><form class="sync-join" data-sync-join novalidate><label for="syncJoinCode">${t('已有同步碼？輸入後加入')}</label><div class="sync-row"><input id="syncJoinCode" class="sync-input" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="80" placeholder="${e(t('貼上 28 碼同步碼'))}" aria-describedby="syncNotice"><button type="submit" class="sync-btn">${t('加入')}</button></div></form></div></details><p class="sync-notice" id="syncNotice" role="status" aria-live="polite">${e(syncUi.notice)}</p></div>`;
  const isGoogle=Boolean(syncState.google),stop=syncUi.confirm==='stop';
  const confirm=syncUi.confirm?`<section class="sync-confirm" aria-labelledby="syncConfirmTitle"><h3 id="syncConfirmTitle" tabindex="-1">${stop?(isGoogle?t('登出 Google 帳號？'):t('停止同步？')):t('刪除雲端資料？')}</h3><p>${stop?(isGoogle?t('這台裝置會停止同步，本機收藏不會刪；下次用同帳號登入即可接回。'):t('只會清掉這台裝置上的同步碼，雲端資料不會刪。重新加入需使用同一組同步碼。')):(isGoogle?t('會永久刪除雲端上的收藏與玩家回報成交價，這台裝置也會停止同步（本機收藏不受影響）。'):t('會永久刪除雲端上的收藏，這台裝置也會停止同步（本機收藏不受影響）。'))}</p><div class="sync-actions"><button type="button" class="sync-btn sync-danger" data-sync-confirm="${stop?'stop':'delete'}">${stop?(isGoogle?t('登出'):t('停止同步')):t('刪除雲端資料')}</button><button type="button" class="sync-btn" data-sync-cancel>${t('取消')}</button></div></section>`:'';
  if(isGoogle){
    return `<div class="sync-box">${top}<div class="sync-status-card"><p class="sync-state" id="syncState" role="status" aria-live="polite">${e(syncStatusText())}</p><p class="meta">${t('其他裝置登入同一帳號即可')}<b>${t('自動同步')}</b>。</p></div><p class="sync-notice" id="syncNotice" role="status" aria-live="polite">${e(syncUi.notice)}</p>${confirm||`<div class="sync-footer"><div class="sync-actions"><button type="button" class="sync-btn sync-primary" data-sync-now>${t('立即同步')}</button><button type="button" class="sync-btn" data-sync-stop>${t('登出')}</button></div><button type="button" class="sync-btn sync-danger" data-sync-delete>${t('刪除雲端資料')}</button></div>`}</div>`;
  }
  return `<div class="sync-box">${top}<p class="sync-state" id="syncState" role="status" aria-live="polite">${e(syncStatusText())}</p><div class="sync-codebox"><b id="syncCodeLabel">${t('這台裝置的同步碼')}</b><div class="sync-code" id="syncCode" role="textbox" aria-readonly="true" aria-multiline="true" aria-labelledby="syncCodeLabel" aria-describedby="syncHelp" tabindex="0">${e(CS.formatSyncCode(syncState.code))}</div><button type="button" class="sync-btn" data-sync-copy>${t('複製同步碼')}</button><p class="meta" id="syncHelp"><span class="sync-line">${t('在另一台裝置輸入這組同步碼即可加入。')}</span><span class="sync-line"><b>${t('同步碼就是密碼')}</b>${t('，請勿公開。')}</span></p></div><div class="sync-upgrade"><button type="button" class="sync-btn sync-google-btn" data-sync-google>${GOOGLE_G_ICON}<span>${t('改用 Google 登入（併入 Google 帳號）')}</span></button></div><p class="sync-notice" id="syncNotice" role="status" aria-live="polite">${e(syncUi.notice)}</p>${confirm||`<div class="sync-footer"><div class="sync-actions"><button type="button" class="sync-btn sync-primary" data-sync-now>${t('立即同步')}</button><button type="button" class="sync-btn" data-sync-stop>${t('停止同步')}</button></div><button type="button" class="sync-btn sync-danger" data-sync-delete>${t('刪除雲端資料')}</button></div>`}</div>`;
}
function renderSyncDialog(focus){
  const dialog=$('syncDialog');if(!dialog)return;
  dialog.innerHTML=syncDialogHtml();
  if(focus)dialog.querySelector(focus)?.focus();
}
let syncDialogOpener=null;
function restoreSyncDialogFocus(){
  const opener=syncDialogOpener;syncDialogOpener=null;
  const usable=el=>el&&el.isConnected!==false&&typeof el.focus==='function'&&el.offsetParent!==null;
  const target=usable(opener)?opener:usable($('collManageBtn'))?$('collManageBtn'):usable($('accountBtn'))?$('accountBtn'):$('main');
  target?.focus?.({preventScroll:true});
}
function openSyncDialog(opener){
  let dialog=$('syncDialog');
  const active=opener||document.activeElement;
  if(active&&active!==document.body&&(!dialog||!dialog.contains(active)))syncDialogOpener=active;
  if(!dialog){
    dialog=document.createElement('dialog');dialog.id='syncDialog';dialog.className='sync-dialog';dialog.setAttribute('aria-labelledby','syncTitle');document.body.append(dialog);
    dialog.addEventListener('close',()=>{syncUi.confirm='';syncUi.notice='';restoreSyncDialogFocus()});
    dialog.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation()}); // 只關這個對話框，不讓頁面上其他 Esc 處理（側板）一起動
  }
  syncUi.confirm='';renderSyncDialog();
  if(!dialog.open){if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','')}
  $('syncTitle')?.focus();
  syncIfStale();
}
function closeSyncDialog(){const dialog=$('syncDialog');if(!dialog?.open)return;if(typeof dialog.close==='function')dialog.close();else{dialog.removeAttribute('open');syncUi.confirm='';syncUi.notice='';restoreSyncDialogFocus()}}
async function copySyncCode(){
  const code=CS.formatSyncCode(syncState?.code||'');if(!code)return;
  try{await navigator.clipboard.writeText(code);setSyncNotice('已複製同步碼。')}
  catch{
    let ok=false;
    try{const node=$('syncCode'),range=document.createRange(),picked=getSelection();range.selectNodeContents(node);picked.removeAllRanges();picked.addRange(range);ok=document.execCommand('copy')}catch{}
    setSyncNotice(ok?'已複製同步碼。':'無法自動複製：同步碼已選取，請按 Ctrl＋C 複製。');
  }
}
function onSyncClick(event){
  const target=event.target;if(!target?.closest)return;
  if(target.id==='syncDialog')return closeSyncDialog(); // 點到對話框外的暗處
  const hit=name=>target.closest(`[data-sync-${name}]`);
  if(hit('close'))return closeSyncDialog();
  if(hit('google'))return startGoogleLogin();
  if(hit('start'))return startSync('');
  if(hit('copy'))return copySyncCode();
  if(hit('now')){setSyncNotice('');return syncNow()}
  if(hit('stop')||hit('delete')){syncUi.confirm=hit('stop')?'stop':'delete';return renderSyncDialog('#syncConfirmTitle')}
  if(hit('cancel')){const was=syncUi.confirm;syncUi.confirm='';return renderSyncDialog(was==='delete'?'[data-sync-delete]':'[data-sync-stop]')}
  const yes=target.closest('[data-sync-confirm]');
  if(yes)return yes.dataset.syncConfirm==='delete'?deleteCloud():syncState?.google?logoutGoogle():stopSync('已停止同步：這台裝置上的同步碼已清掉，雲端資料沒有刪，收藏照常使用。');
}
function onSyncSubmit(event){
  const form=event.target?.closest?.('[data-sync-join]');if(!form)return;
  event.preventDefault();startSync($('syncJoinCode')?.value||'');
}
document.addEventListener?.('click',onSyncClick);
document.addEventListener?.('submit',onSyncSubmit);
document.addEventListener?.('visibilitychange',()=>{if(document.visibilityState==='visible')syncIfStale()});
window.addEventListener?.('online',()=>syncIfStale(true));
// 別的分頁改了收藏：記憶體換成最新的，否則這個分頁下次整包存檔會蓋掉別的分頁剛加的卡（key 為 null 是 localStorage 被清空）。
let heldTimer=0;
function reloadCollectionFromStorage(event){
  if(event.key!==null&&!['cardscope-watchlist','cardscope-watchlist-meta',HELD_KEY].includes(event.key))return;
  catchUp(event);
  refreshGrid();
}
window.addEventListener?.('storage',reloadCollectionFromStorage);
// 按上一頁回來、從瀏覽器留著的整頁恢復時，離開期間的通知不會補送
window.addEventListener?.('pageshow',event=>{if(event.persisted)reloadCollectionFromStorage({key:HELD_KEY})});
// ── 玩家回報成交價（ADR 0077）：只在寶可夢台版卡片頁、沒有台版價格時出現；和其他價格分開算，不進走勢、卡牆與收藏總值 ──
const reportConditions=()=>CS.CONDITIONS.filter(([key])=>key&&key!=='SLAB');
const REPORT_RETURN_KEY='cardscope-report-card';
const reportDay=back=>new Date(Date.now()+8*3600000-back*86400000).toISOString().slice(0,10);
const reportCondition=key=>reportConditions().find(([k])=>k===key)?.[1]||key;
async function reportCall(cardId,body,remove){
  for(let attempt=0;;attempt++){
    const token=authState?await authToken(attempt>0):'';
    if(body&&!token)return{status:authState?502:401};
    try{
      const response=await fetch(body?`/api/price-reports${remove?'/delete':''}`:`/api/price-reports?card=${encodeURIComponent(cardId)}`,{method:body?'POST':'GET',headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000),cache:'no-store'});
      if(body&&response.status===401&&!attempt)continue;
      return{status:response.status,data:(await response.json().catch(()=>null))?.data};
    }catch{return{status:0}}
  }
}
function playerPriceMarkup(data){
  const priced=data.conditions.filter(row=>row.level==='main'||row.level==='range'),main=priced.find(row=>row.level==='main'),span=row=>`${localPrice(row.low)}～${localPrice(row.high)}`,ends=row=>`<span class="nowrap">${e(localPrice(row.low))}～</span><wbr><span class="nowrap">${e(localPrice(row.high))}</span>`;
  const lead=main||priced[0],button=`<button type="button" class="report-open" data-report-open>${data.mine.length?t('我的回報'):t('回報我的成交價')}</button>`;
  const line=row=>row===lead?'':`<div class="dhp-source">${row.level==='few'?t('{condition}：已有 {n} 筆回報，還不夠顯示價格',{condition:e(reportCondition(row.condition)),n:row.count}):row.level==='split'?t('{condition}：{n} 筆回報的價格差太多，先不顯示',{condition:e(reportCondition(row.condition)),n:row.count}):t('{condition}：{range}（{n} 筆）',{condition:e(reportCondition(row.condition)),range:ends(row),n:row.count})}</div>`;
  const head=lead?`<div class="report-row"><div class="dhp-main"><span class="dhp-kicker">${t('台版玩家回報')}</span><b class="dhp-amount${main?'':' report-range'}">${main?e(localPrice(main.median)):ends(lead)}</b></div>${button}</div><div class="dhp-source">${priceItems([reportCondition(lead.condition),main?t('近 90 天 {n} 筆的中位數',{n:lead.count}):t('近 90 天 {n} 筆',{n:lead.count}),main?'':t('未經查證')].filter(Boolean).join(' · '))}</div>${main?`<div class="dhp-source">${priceItems([t('區間 {range}',{range:span(lead)}),t('未經查證')].join(' · '))}</div>`:''}`:`<div class="report-row"><p class="dhp-empty">${t('目前沒有台版價格')}</p>${button}</div>`;
  const pendingNote=data.mine.some(row=>row.pending)?`<div class="dhp-source">${t('已收到你的回報，明天更新時計入')}</div>`:'';
  return head+data.conditions.map(line).join('')+pendingNote;
}
// 讀到回報後請頭條重畫；paint 把「目前沒有台版價格」換成回報區。讀不到或功能未開放就維持原樣。
function mountPlayerPrice(cardId,label,repaint){
  const report={cardId,label,data:null,paint(slot){
    const empty=this.data&&slot.querySelector('.dhp-empty');if(!empty)return;
    empty.outerHTML=playerPriceMarkup(this.data);
    slot.querySelector('[data-report-open]').onclick=()=>openReportDialog(this);
    // 左欄版本鈕和頭條寫同一個數字；不到 5 筆就維持「無價格」
    const main=this.data.conditions.find(row=>row.level==='main'),chip=document.querySelector('#detail .detail-ver-switch button.on [data-vs-region="TW"]');
    if(chip&&(main||chip.dataset.player)){chip.textContent=main?t('玩家回報 {amount}',{amount:localPrice(main.median)}):t('無價格');chip.classList.toggle('vs-none',!main);if(main)chip.dataset.player='1';else delete chip.dataset.player}
  },set(data){this.data=data;repaint()}};
  reportCall(cardId).then(reply=>{if(reply.data)report.set(reply.data)});
  return report;
}
function reportDialogHtml(report){
  const top=`<div class="sync-top"><h2 id="reportTitle" tabindex="-1">${t('回報台版成交價')}</h2><button type="button" class="sync-close" data-report-close aria-label="${e(t('關閉'))}">×</button></div><p class="report-card">${e(report.label)}</p>`,notice='<p class="sync-notice" data-report-notice role="status"></p>';
  if(!authState)return `<div class="sync-box">${top}<p class="sync-lead">${t('請先登入再回報，每個帳號只算一筆。')}</p>${inAppBrowser()?`<p class="sync-lead">${e(inAppLoginText())}</p>`:`<button type="button" class="sync-btn sync-google-btn" data-report-login>${GOOGLE_G_ICON}<span>${t('用 Google 登入')}</span></button><p class="meta">${t('登入後，這台裝置的收藏也會同步到雲端。')}</p>`}${notice}</div>`;
  const mine=report.data.mine.map(row=>`<li><span><b>${e(reportCondition(row.condition))}</b><span class="nowrap">NT$ ${row.amount.toLocaleString('en-US')}</span> · <span class="nowrap">${e(row.tradedOn.replace(/-/g,'/'))}</span>${row.pending?`<small>${t('已收到，明天更新時計入')}</small>`:row.excluded?`<small>${t('和其他回報差太多，暫時不列入')}</small>`:''}</span><button type="button" class="sync-btn sync-danger" data-report-delete="${e(row.condition)}" aria-label="${e(t('刪除 {condition} 的回報',{condition:reportCondition(row.condition)}))}">${t('刪除')}</button></li>`).join('');
  return `<div class="sync-box">${top}<form class="report-form" data-report-form><label>${t('成交價（新台幣）')}<input class="sync-input" name="amount" type="number" inputmode="numeric" min="1" max="${CS.LIMITS.costMax}" step="1" required></label><label>${t('品況')}<select class="sync-input" name="condition" required><option value="">${t('請選擇')}</option>${reportConditions().map(([key,name])=>`<option value="${key}">${e(name)}</option>`).join('')}</select></label><label>${t('成交日期')}<input class="sync-input" name="tradedOn" type="date" min="${reportDay(90)}" max="${reportDay(0)}" required></label><p class="meta">${t('只填自己買到的單張台版卡，不含運費。鑑定卡先不收。')}</p><button type="submit" class="sync-btn sync-primary">${t('送出回報')}</button></form>${notice}${mine?`<section class="report-mine"><h3>${t('我的回報')}</h3><ul>${mine}</ul><p class="meta">${t('同一種品況再回報一次，會取代舊的。')}</p></section>`:''}<p class="meta">${t('我們只存帳號代碼、卡片、金額、品況和日期，不會公開你的帳號。你可以隨時刪除。')}</p></div>`;
}
function openReportDialog(report){
  const dialog=document.createElement('dialog');dialog.className='sync-dialog report-dialog';dialog.setAttribute('aria-labelledby','reportTitle');document.body.append(dialog);
  const say=text=>{const node=dialog.querySelector('[data-report-notice]');if(node)node.textContent=text},draw=()=>{dialog.innerHTML=reportDialogHtml(report)};
  const send=async(body,remove)=>{
    if(dialog.dataset.busy)return;
    dialog.dataset.busy='1';say(t('正在處理…'));
    const reply=await reportCall(report.cardId,{cardId:report.cardId,...body},remove);delete dialog.dataset.busy;
    if(reply.status===200&&reply.data){report.set(reply.data);draw();say(remove?t('已刪除這筆回報。'):t('已收到，明天更新時計入。'));dialog.querySelector('#reportTitle').focus();return}
    if(!authState)draw();
    say(reply.status===401?t('登入已失效，請重新用 Google 登入'):reply.status===429?t('回報太頻繁了。每個帳號 24 小時內最多 10 筆，請晚點再試。'):reply.status===400?t('金額、品況或日期不正確，請再檢查一次。'):t('暫時連不上，請稍後再試。'));
  };
  dialog.addEventListener('close',()=>{dialog.remove();document.querySelector('[data-report-open]')?.focus({preventScroll:true})});
  dialog.addEventListener('keydown',event=>event.stopPropagation()); // 方向鍵、Esc 都不傳到後面的卡片
  dialog.addEventListener('click',async event=>{
    if(event.target===dialog||event.target.closest('[data-report-close]'))return dialog.close();
    const remove=event.target.closest('[data-report-delete]');if(remove)return send({condition:remove.dataset.reportDelete},true);
    if(event.target.closest('[data-report-login]')){try{sessionStorage.setItem(REPORT_RETURN_KEY,report.cardId)}catch{}await startGoogleLogin();say(syncUi.notice)}
  });
  dialog.addEventListener('submit',event=>{event.preventDefault();const form=event.target;send({amount:Number(form.elements.amount.value),condition:form.elements.condition.value,tradedOn:form.elements.tradedOn.value})});
  draw();dialog.showModal();dialog.querySelector('#reportTitle').focus();
}
// 從回報表單去登入的人，登入完回到原本那張卡
function returnToReportCard(done){
  let id='';try{id=sessionStorage.getItem(REPORT_RETURN_KEY)||'';sessionStorage.removeItem(REPORT_RETURN_KEY)}catch{}
  if(done&&id)location.replace(`/?card=${encodeURIComponent(id)}`);
}
if(typeof location!=='undefined'&&/[?&](?:code|error|login)=/.test(location.search||''))completeGoogleRedirect().then(returnToReportCard); // login=failed 是 Worker 回呼驗證不過時帶的
else if(syncState?.dirty)syncSoon();
// ── 雲端同步結束 ──

// ── 管理選單：按鈕開關；↑↓／Home／End 移動、Esc 關掉並把焦點還給按鈕、Tab 離開就關。 ──
const manageItems=()=>[...document.querySelectorAll('#collMenu [role^="menuitem"]:not(:disabled)')];
function setManageMenu(open,focusFirst){
  const menu=$('collMenu'),button=$('collManageBtn');if(!menu||!button)return;
  menu.hidden=!open;button.setAttribute('aria-expanded',String(open));
  const scrim=document.querySelector('[data-coll-menu-scrim]');if(scrim)scrim.hidden=!open;
  // 開側板時按鈕會換到左邊，靠右對齊的下拉會超出畫面，改從按鈕左緣展開
  menu.classList.remove('from-left');menu.classList.toggle('from-left',menu.getBoundingClientRect().left<0);
  // ≤760px 是底部抽屜（look-v2.css），不用捲；桌機下拉若超出視窗才捲到可見
  if(open&&!matchMedia('(max-width:760px)').matches)menu.scrollIntoView({block:'nearest'});
  if(open&&focusFirst)manageItems()[0]?.focus();
}
function exportCollection(){
  const items=collectionEntries(),filename=`cardscope-collection-${window.taipeiDate()}.json`;downloadFile(filename,'application/json;charset=utf-8',JSON.stringify(CS.exportBackup(items)));
  collectionStatus(`已匯出 ${items.length} 張，備份檔 ${filename}（在瀏覽器的下載資料夾）。`);
}
// ── 收換卡清單複製（系列缺卡／收藏清單共用）：Clipboard API → 隱藏 textarea execCommand → 原生 <dialog> 手動複製 ──
let copyListDialogOpener=null,copyMissingResetTimer=0;
function openCopyListDialog(text,title,opener){
  let dialog=$('copyListDialog');
  copyListDialogOpener=opener||document.activeElement;
  if(!dialog){
    dialog=document.createElement('dialog');dialog.id='copyListDialog';dialog.className='copy-list-dialog';dialog.setAttribute('aria-labelledby','copyListTitle');
    dialog.innerHTML=`<div class="copy-list-head"><h2 id="copyListTitle" tabindex="-1"></h2><button type="button" class="copy-list-close" data-copy-list-close aria-label="${e(t('關閉'))}">×</button></div><p class="copy-list-note">${t('無法自動複製，請全選後按 Ctrl＋C（或長按複製）：')}</p><textarea class="copy-list-text" id="copyListTextarea" readonly></textarea>`;
    document.body.append(dialog);
    dialog.addEventListener('close',()=>{const back=copyListDialogOpener;copyListDialogOpener=null;if(back?.isConnected)back.focus()});
    dialog.addEventListener('keydown',event=>{if(event.key==='Escape')event.stopPropagation()});
    dialog.addEventListener('click',event=>{if(event.target===dialog||event.target.closest?.('[data-copy-list-close]')){if(typeof dialog.close==='function')dialog.close();else{dialog.removeAttribute('open');const back=copyListDialogOpener;copyListDialogOpener=null;back?.focus?.()}}});
  }
  const heading=$('copyListTitle'),area=$('copyListTextarea');
  if(heading)heading.textContent=title||t('複製清單');
  if(area)area.value=text;
  if(!dialog.open){if(typeof dialog.showModal==='function')dialog.showModal();else dialog.setAttribute('open','')}
  area?.focus();area?.select?.();
}
async function copyListText(text,title,opener){
  try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);return{ok:true,method:'clipboard'}}}catch{}
  try{
    const area=document.createElement('textarea');
    area.value=text;area.setAttribute('readonly','');area.style.cssText='position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(area);area.select();area.setSelectionRange?.(0,text.length);
    const ok=Boolean(document.execCommand?.('copy'));area.remove();
    if(ok)return{ok:true,method:'exec'};
  }catch{}
  openCopyListDialog(text,title,opener);
  return{ok:false,method:'dialog'};
}
const cleanListNumber=value=>{const s=String(value||'').trim();return s==='卡號待補'||s==='未印卡號'||s===t('卡號待補')||s===t('未印卡號')?'':s};
const cleanListRarity=value=>{const s=String(value||'').trim();return s===RARITY_PENDING?'':s};
async function copyMissingCards(){
  const button=$('copyMissing');
  if(!button||button.disabled||!seriesWall())return;
  const targetGame=game,targetSeries=browse.seriesId,targetRegion=$('browseRegion')?.value||'all',pageSize=typeof CARDS_PAGE_SIZE==='number'?CARDS_PAGE_SIZE:48;
  clearTimeout(copyMissingResetTimer);
  button.disabled=true;button.textContent=t('整理中…');
  try{
    const reuse=cardFilters.rarity==='all'&&cardFilters.sort==='number-asc'&&browse.rows.length>0;
    const allRows=reuse?[...browse.rows]:[];
    let offset=reuse?browse.offset:0,hasMore=reuse?Boolean(browse.hasMore):true,pages=0,total=Number(browse.total)||seriesTotals.get(targetSeries)||0;
    while(hasMore&&pages<30){
      pages++;
      const params=new URLSearchParams({game:targetGame,region:targetRegion,series:targetSeries,rarity:'all',sort:'number-asc',limit:String(pageSize),offset:String(offset),...(targetGame==='yugioh'?{order:'printed-2'}:{}),...(/^yugioh-jp-/.test(targetSeries)?{jpwall:'1'}:{})});
      const response=await fetch('/api/cards?'+params),body=await response.json();
      if(!response.ok)throw Error(body.error||t('載入失敗'));
      const batch=(body.data||[]).filter(c=>c.game===targetGame);
      allRows.push(...batch);
      offset+=Number(body.meta?.limit)||pageSize;hasMore=Boolean(body.meta?.hasMore);
      if(Number(body.meta?.total)>0)total=Number(body.meta.total);
      if(!batch.length)break;
    }
    const seen=new Set(),missing=[];
    for(const card of allRows){
      const key=entryKey(card);if(seen.has(key))continue;seen.add(key);
      if(watchQuantity(key)===0)missing.push({number:cleanListNumber(cardNumberLabel(card)),name:name(card),rarity:[cleanListRarity(cardRarityLabel(card)),cardParallelLabel(card)].filter(Boolean).join(' ')});
    }
    const seriesRow=(typeof C!=='undefined'&&C.series||[]).find(item=>item.id===targetSeries);
    const seriesName=seriesRow?(typeof titleName==='function'?titleName(seriesRow):seriesRow.nameZh||seriesRow.nameJa||seriesRow.nameEn||''):'';
    const url=(typeof location!=='undefined'&&location.origin?location.origin:'')+`/?game=${encodeURIComponent(targetGame)}&series=${encodeURIComponent(targetSeries)}`;
    const text=CS.missingListText({gameName:collectionGameName(targetGame),seriesName,total:total||seen.size,cards:missing,url});
    const result=await copyListText(text,t('缺卡清單'),button);
    const current=$('copyMissing')||button;
    current.disabled=false;
    if(result.ok){
      const msg=t('已複製 {n} 張',{n:missing.length});
      current.textContent=msg;announceLive(msg);
      copyMissingResetTimer=setTimeout(()=>{const btn=$('copyMissing');if(btn&&btn.textContent===msg)btn.textContent=t('複製缺卡清單')},3000);
    }else{
      current.textContent=t('複製缺卡清單');announceLive(t('請手動複製缺卡清單'));
    }
  }catch{
    const current=$('copyMissing')||button;
    current.disabled=false;current.textContent=t('複製失敗，請再試一次');announceLive(t('複製失敗，請再試一次'));
  }
}
function collectionListRow(item,seriesMap,qty){
  const card=cardForWatch(item.id),known=card&&(!card.__watchlistSnapshot||card.v);
  const gameId=item.game||card?.game||(typeof cardGameId==='function'&&card?cardGameId(card):'')||'';
  const seriesId=item.seriesId||card?.seriesId||card?.printings?.find?.(p=>p.seriesId)?.seriesId||'';
  const sRow=seriesId?seriesMap.get(seriesId):null;
  const seriesName=sRow?(typeof titleName==='function'?titleName(sRow):sRow.nameZh||sRow.nameJa||sRow.nameEn||''):'';
  const regionCode=item.region||sRow?.region||card?.region||card?.printings?.find?.(p=>String(p.cardId)===String(item.id))?.region||'';
  const regionLabel=regionCode&&typeof rn==='function'?rn(regionCode,gameId):'';
  const rawNum=known?(card.__watchlistSnapshot?printedNumber(cardGameId(card),card.officialCardNumber):cardNumberLabel(card)):'';
  const rawRarity=known?(card.__watchlistSnapshot?card.rarity:cardRarityLabel(card)):'';
  return{gameName:gameId?collectionGameName(gameId):'',seriesName,...(regionLabel?{regionLabel}:{}),number:cleanListNumber(rawNum),name:known?name(card):item.id,rarity:[cleanListRarity(rawRarity),card?cardParallelLabel(card):''].filter(Boolean).join(' '),quantity:qty,condition:item.condition||''};
}
async function copyCollectionList(back){
  const list=collectionItems();if(!list.length){back?.();return}
  const seriesMap=new Map((typeof C!=='undefined'&&C.series||[]).map(row=>[row.id,row]));
  const rows=list.map(item=>collectionListRow(item,seriesMap,item.quantity||1));
  const url=typeof location!=='undefined'&&location.origin?location.origin:'';
  const text=CS.collectionListText({items:rows,url});
  const result=await copyListText(text,t('收藏清單'),$('collManageBtn'));
  if(result.ok){
    const msg=t('已複製 {n} 款收藏清單，可直接貼到 Discord／FB／LINE／PTT。',{n:list.length});
    collectionStatus(msg);
    if(typeof window!=='undefined'){window.cardseekToast?.(msg);window.announceLive?.(msg)}
    back?.();
  }
}
async function copyTradeList(back,mode='all'){
  const entries=collectionEntries(),wantItems=mode==='trade'?[]:entries.filter(item=>item.wish),tradeItems=mode==='wish'?[]:entries.filter(item=>item.quantity>0&&item.trade>0);
  if(!wantItems.length&&!tradeItems.length){collectionStatus(t('目前沒有徵或可換的卡。'));back?.();return}
  const seriesMap=new Map((typeof C!=='undefined'&&C.series||[]).map(row=>[row.id,row]));
  const wants=wantItems.map(item=>collectionListRow(item,seriesMap,1));
  const trades=tradeItems.map(item=>collectionListRow(item,seriesMap,item.trade));
  const url=typeof location!=='undefined'&&location.origin?location.origin:'';
  const text=CS.tradeListText({wants,trades,url});
  const dialogTitle=mode==='wish'?t('徵卡清單'):mode==='trade'?t('可換清單'):t('收換清單');
  const result=await copyListText(text,dialogTitle,$('collManageBtn'));
  if(result.ok){
    const parts=[];
    if(wantItems.length)parts.push(t('徵 {n} 款',{n:wantItems.length}));
    if(tradeItems.length)parts.push(t('可換 {n} 張',{n:tradeItems.reduce((sum,item)=>sum+(item.trade||0),0)}));
    const msg=t('已複製收換清單（{parts}），可直接貼到 Discord／FB／LINE／PTT。',{parts:parts.join('、')});
    collectionStatus(msg);
    if(typeof window!=='undefined'){window.cardseekToast?.(msg);window.announceLive?.(msg)}
    back?.();
  }
}

function onManageItem(item){
  setManageMenu(false);
  const back=()=>$('collManageBtn')?.focus();
  if('collExport' in item.dataset){exportCollection();back()}
  else if('collImport' in item.dataset)$('collFile')?.click();
  else if('collSync' in item.dataset)openSyncDialog();
  else if(item.id==='collectionCsv'){downloadWatchlistCsv();collectionStatus(`已下載清單 CSV（${collectionItems().length} 款）。`);back()}
  else if('collCopyText' in item.dataset){copyCollectionList(back)}
  else if('collCopyTrade' in item.dataset){copyTradeList(back)}
  else if('collTradeCalc' in item.dataset){tradeCalc.open=true;renderTradeCalc();$('collTradeCalcTitle')?.focus();$('collTradeCalc')?.scrollIntoView({block:'nearest'})}
  else if('collSeriesToggle' in item.dataset){collectionUi.showSeries=!collectionUi.showSeries;renderCollectionExtras();if(collectionUi.showSeries){loadSeriesTotals();$('collSeriesTitle')?.focus()}else back()}
}
function onCollectionClick(event){
  const target=event.target;if(!target?.closest)return;
  const regionChoice=target.closest('[data-coll-region]');
  if(regionChoice){event.stopPropagation();confirmCollectionRegion(regionChoice.dataset.collRegion,regionChoice.dataset.region);return}
  if(target.closest('#copyMissing'))return copyMissingCards();
  const shareLinkBtn=target.closest('[data-coll-share-link]');
  if(shareLinkBtn){shareCollectionLink(shareLinkBtn.dataset.collShareLink,shareLinkBtn);return}
  const sharedCopyBtn=target.closest('[data-shared-list-copy]');
  if(sharedCopyBtn&&!sharedCopyBtn.disabled){copySharedListText(sharedCopyBtn);return}
  const quickCopy=target.closest('[data-coll-quick-copy]');
  if(quickCopy){
    const kind=quickCopy.dataset.collQuickCopy,back=()=>quickCopy.focus();
    if(kind==='collection')return copyCollectionList(back);
    if(kind==='wish')return copyTradeList(back,'wish');
    if(kind==='trade')return copyTradeList(back,'trade');
    if(kind==='all-trade')return copyTradeList(back,'all');
    return;
  }
  const listBtn=target.closest('#collListSwitch [data-coll-list]');
  if(listBtn){
    const next=listBtn.dataset.collList||'';
    if((collectionUi.filter.list||'')!==next){
      collectionUi.filter.list=next;
      renderCollectionPage();
      document.querySelector(`#collListSwitch [data-coll-list="${next}"]`)?.focus?.({preventScroll:true});
    }
    return;
  }
  const menu=$('collMenu'),toggle=target.closest('#collManageBtn'),item=target.closest('#collMenu [role^="menuitem"]');
  if(toggle&&menu){const open=menu.hidden;setManageMenu(open,open&&event.detail===0);return}
  if(target.closest('[data-coll-menu-scrim]')){setManageMenu(false);$('collManageBtn')?.focus();return}
  if(item&&!item.disabled)return onManageItem(item);
  if(menu&&!menu.hidden&&!target.closest('#collManage'))setManageMenu(false);
  const side=target.closest('#sideColl .coll-side-btn');
  if(side){
    const filter=collectionUi.filter,data=side.dataset,inSide=Boolean($('sideNav')?.contains(document.activeElement));
    if(data.collSeries){filter.game=data.collGame;filter.series=data.collSeries}else{filter.game=data.collGame||'';filter.series=''}
    renderCollectionPage();
    if(inSide)[...document.querySelectorAll('#sideColl .coll-side-btn')].find(button=>button.dataset.collGame===data.collGame&&button.dataset.collSeries===data.collSeries)?.focus();
    return;
  }
  if(target.closest('[data-coll-explore]'))return Promise.resolve(window.openView?.('')).then(()=>{const tabs=$('channels');if(!tabs)return;window.scrollBelowHeader?.(tabs,8);(tabs.querySelector('.channel.on')||tabs.querySelector('.channel'))?.focus({preventScroll:true})});
  if(target.closest('[data-coll-import-confirm]'))return confirmCollectionImport();
  if(target.closest('[data-coll-lost-ok]')){dropLostPrices($('collLostHost')?.__keys__||[]);$('collManageBtn')?.focus();return}
  const useLost=target.closest('[data-coll-lost-use]');if(useLost){if(useLostPrice(useLost.dataset.collLostUse)){refreshCollectionValue();loadCollectionPrices();($('collLostHost')?.querySelector('[data-coll-lost-use],[data-coll-lost-ok]')||$('collManageBtn'))?.focus()}return}
  if(target.closest('[data-coll-import-cancel]')){collectionUi.pending=null;renderCollectionExtras();collectionStatus('已取消匯入，收藏沒有變動。');$('collManageBtn')?.focus()}
  if(target.closest('[data-tc-close]')){tradeCalc.open=false;renderTradeCalc();$('collManageBtn')?.focus();return}
  const tcFill=target.closest('[data-tc-fill]');if(tcFill&&!tcFill.disabled){fillTradeCalc(tcFill.dataset.tcFill);return}
  const tcAdd=target.closest('[data-tc-add]');if(tcAdd){const side=tcAdd.dataset.tcAdd,card=tradeCalc.results[side]?.[Number(tcAdd.dataset.tcIdx)];if(card){const before=tradeCalc[side].length;addTradeCalcCard(side,card);if(tradeCalc[side].length===before)return;const q=$('collTradeCalc')?.querySelector(`[data-tc-q="${side}"]`);if(q)q.value='';scheduleTradeCalcSearch(side,'');$('collTradeCalc')?.querySelector(`[data-tc-list="${side}"] li:last-child`)?.focus()}/* 焦點留在剛加入的卡，手機不會再跳鍵盤 */return}
  const tcRem=target.closest('[data-tc-remove]');if(tcRem){const side=tcRem.dataset.tcRemove,uid=Number(tcRem.dataset.tcUid);tradeCalc[side]=tradeCalc[side].filter(x=>x.uid!==uid);tradeCalc.notice[side]='';renderTradeCalcLists();return}
}
// Esc 不限焦點位置（Safari 用滑鼠點按鈕不給焦點）。和帳號選單一樣在 capture 先接，卡片側板才不會先被關掉；疊在選單上面的視窗開著就留給它
function onManageEsc(event){
  const menu=$('collMenu');if(event.key!=='Escape'||!menu||menu.hidden||event.defaultPrevented||document.querySelector('dialog[open],#cardZoom.open,#stripShowcase.open')||($('modal')?.classList.contains('open')&&window.detailMode()!=='panel'))return;
  event.preventDefault();event.stopPropagation();setManageMenu(false);$('collManageBtn')?.focus();
}
function onCollectionKey(event){
  const button=$('collManageBtn'),menu=$('collMenu');if(!button||!menu)return;
  const onButton=event.target===button,inMenu=Boolean(event.target.closest?.('#collMenu'));if(!onButton&&!inMenu)return;
  const open=!menu.hidden,key=event.key;
  if(key==='Tab'&&open){setManageMenu(false);return}
  if(!['ArrowDown','ArrowUp','Home','End'].includes(key))return;
  event.preventDefault();if(!open)setManageMenu(true);
  const list=manageItems();if(!list.length)return;
  const at=list.indexOf(document.activeElement),last=list.length-1;
  list[key==='Home'?0:key==='End'?last:key==='ArrowDown'?(at+1)%list.length:at<=0?last:at-1].focus();
}
function onCollectionChange(event){
  const target=event.target;
  if(target.dataset?.collReplace!==undefined&&collectionUi.pending){collectionUi.pending.replace=target.checked;renderCollectionExtras();document.querySelector('#collImport [data-coll-replace]')?.focus();return}
  if(target.dataset?.collConflict&&collectionUi.pending){const choices=collectionUi.pending.conflictChoices||(collectionUi.pending.conflictChoices=Object.create(null));choices[target.dataset.collConflict]=target.value==='incoming'?'incoming':'keep';renderCollectionExtras();return}
  if(target.id==='collFile'){const file=target.files?.[0];target.value='';importCollectionFile(file)}
}
function onCollectionInput(event){
  if(event.target?.dataset?.tcJpy){setTradeCalcJpy(event.target);return}
  const input=event.target?.closest?.('[data-tc-q]');
  if(!input||event.isComposing)return;
  scheduleTradeCalcSearch(input.dataset.tcQ,input.value);
}
document.addEventListener('click',onCollectionClick);
document.addEventListener('keydown',onManageEsc,true);
document.addEventListener('keydown',onCollectionKey);
document.addEventListener('change',onCollectionChange);
document.addEventListener('input',onCollectionInput);
document.addEventListener('compositionend',event=>{const input=event.target?.closest?.('[data-tc-q]');if(input)scheduleTradeCalcSearch(input.dataset.tcQ,input.value)});
// 收藏頁沒有遊戲的 renderGameLanding：render() 走到「全部遊戲」時改畫收藏牆；離開收藏頁就把 active 清掉，下次進來再重新補快照與查價。
if(typeof renderGameLanding==='function'){
  const baseLanding=renderGameLanding;
  renderGameLanding=function(){
    if(inSharedListView()){renderSharedListPage();return}
    if(!inCollectionView())return baseLanding.apply(this,arguments);
    if(!collectionUi.active)enterCollectionPage();
    renderCollectionPage();
  };
}
if(typeof render==='function'){
  const baseRender=render;
  render=function(){const result=baseRender.apply(this,arguments);if(!inCollectionView())collectionUi.active=false;if(!inSharedListView())sharedListUi.key='';return result};
}

// 搜尋框即時建議：輸入停 0.25 秒後查 /api/search（6 筆），在框下列出卡片；↑↓ 選、Enter 開卡、Esc 關。
// 查詢若帶稀有度（阿爾宙斯UR），第一列說明已拆成「卡名＋稀有度」；Enter 沒選列時照原本的搜尋流程。
(function installSearchSuggest(){
  if(typeof document.head?.appendChild!=='function')return; // 測試用的假 DOM 沒有 head，不裝
  const style=document.createElement('style');style.textContent=`.search-suggest{position:fixed;z-index:1000;max-height:min(70vh,460px);overflow:auto;margin:0;padding:6px;list-style:none;border:1px solid #D8D0C2;border-radius:12px;background:#fff;box-shadow:0 12px 28px rgba(33,28,23,.16);text-align:left}
.search-suggest[hidden]{display:none}
.search-suggest li{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 8px;border-radius:8px;cursor:pointer;color:#211C17}
.search-suggest li[aria-selected=true],.search-suggest li:hover{background:#F3EEE3}
.search-suggest li[aria-selected=true]{box-shadow:inset 3px 0 0 #211C17}
.search-suggest.ss-stale{opacity:.55;pointer-events:none}
.ss-live{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}
.search-suggest img,.search-suggest .ss-noimg{flex:none;width:32px;height:44px;border-radius:3px;object-fit:cover;background:#EFE9DB}
.search-suggest .ss-text{min-width:0;display:grid;gap:1px}
.search-suggest .ss-name{font-weight:700;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.search-suggest .ss-sub{font-size:12px;color:#5A5348;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.search-suggest .ss-action{justify-content:space-between;font-size:14px}
.search-suggest .ss-action b{font-weight:700}
.search-suggest .ss-chip{padding:1px 8px;border-radius:999px;background:#211C17;color:#fff;font-size:12px;font-weight:700}
.search-suggest .ss-state{cursor:default;color:#5A5348;font-size:13px}
.search-suggest .ss-state:hover{background:none}
.search-suggest .ss-hist-head{display:flex;justify-content:space-between;align-items:center;min-height:44px;padding:0 0 0 8px;cursor:default;font-size:12px;font-weight:700;color:#5A5348}
.search-suggest .ss-hist-head:hover{background:none}
.search-suggest .ss-hist{justify-content:space-between;padding-right:0}
.search-suggest .ss-hist-q{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px}
.search-suggest .ss-hist button,.search-suggest .ss-hist-head button{flex:none;min-width:44px;min-height:44px;border:0;background:none;color:#5A5348;font:inherit;font-size:13px;cursor:pointer}`;document.head.appendChild(style);
  // 最近搜尋：只存在這台裝置（localStorage），最多 8 筆；任何真正執行的搜尋都會發 cardscope:search
  const HIST_KEY='cardscope:searchHistory',HIST_MAX=8;
  const readHist=()=>{try{const v=JSON.parse(localStorage.getItem(HIST_KEY)||'[]');return Array.isArray(v)?v.filter(x=>typeof x==='string'&&x).slice(0,HIST_MAX):[]}catch{return[]}};
  const writeHist=list=>{try{localStorage.setItem(HIST_KEY,JSON.stringify(list.slice(0,HIST_MAX)))}catch{}};
  document.addEventListener('cardscope:search',event=>{const q=String(event.detail?.q||'').trim().slice(0,60);if(q)writeHist([q,...readHist().filter(x=>x!==q)])});
  const attach=input=>{
    if(!input||input.dataset.suggest)return;input.dataset.suggest='1';
    // 搜尋框外層 overflow:hidden（按鈕方角），清單改用 fixed 對齊外層，開啟、捲動、縮放時重算位置
    const host=input.parentElement;
    const list=document.createElement('ul'),listId=`${input.id}-suggest`;list.id=listId;list.className='search-suggest';list.setAttribute('role','listbox');list.setAttribute('aria-label',t('搜尋建議'));list.hidden=true;document.body.appendChild(list);
    // 即時播報（螢幕閱讀器）：建議筆數、搜尋中、找不到
    const live=document.createElement('div');live.className='ss-live';live.setAttribute('role','status');live.setAttribute('aria-live','polite');document.body.appendChild(live);
    const place=()=>{if(list.hidden)return;const box=host.getBoundingClientRect();const width=Math.min(innerWidth-16,Math.max(box.width,340));list.style.width=`${width}px`;list.style.left=`${Math.max(8,Math.min(box.left,innerWidth-8-width))}px`;list.style.top=`${box.bottom+6}px`};
    addEventListener('resize',place);addEventListener('scroll',place,true);
    input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-controls',listId);input.setAttribute('aria-expanded','false');
    let timer=0,controller=null,items=[],active=-1,lastQ='';
    const close=()=>{list.hidden=true;list.classList.remove('ss-stale');input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');live.textContent='';items=[];active=-1};
    const runSearch=q=>{close();if(typeof window.searchFor==='function')window.searchFor(q)};
    // 只執行目前清單裡真的存在的可選列；「搜尋中／找不到」列沒有 data-index
    const choose=index=>{const item=list.querySelector(`li[data-index="${index}"]`)&&items[index];if(!item)return;close();item.run()};
    const mark=index=>{active=index;list.querySelectorAll('li[data-index]').forEach(li=>li.setAttribute('aria-selected',String(Number(li.dataset.index)===index)));const li=list.querySelector(`li[data-index="${index}"]`);if(li?.id){input.setAttribute('aria-activedescendant',li.id);li.scrollIntoView({block:'nearest'})}else input.removeAttribute('aria-activedescendant')};
    const render=(q,body)=>{
      const cards=Array.isArray(body?.data)?body.data:[],meta=body?.meta||{},parsed=meta.parsed||{},total=Number(meta.total)||cards.length;
      items=[];const rows=[];
      const add=(html,run,cls='')=>{const index=items.length;items.push({run});rows.push(`<li role="option" id="${listId}-${index}" class="${cls}" data-index="${index}" aria-selected="false">${html}</li>`)};
      const chips=[...(parsed.series?.label?[parsed.series.label]:[]),...(parsed.rarities||[]),...(parsed.region?[rn(parsed.region)]:[])];
      if(parsed.name&&chips.length)add(`<span>${t('搜尋「{name}」',{name:`<b>${e(parsed.name)}</b>`})}</span><span>${chips.map(code=>`<span class="ss-chip">${e(code)}</span>`).join(' ')}</span>`,()=>runSearch(q),'ss-action');
      const setCodeOf=c=>{const p=c.printings?.find(x=>x.localSetCode)||c.printings?.[0];if(p?.localSetCode)return p.localSetCode;const sid=p?.seriesId||c.seriesId;return sid&&(typeof C!=='undefined'?C.series||[]:[]).find(s=>s.id===sid)?.officialCode||''};
      for(const c of cards){const img=image(c),setCode=setCodeOf(c),number=c.officialCardNumber||c.printings?.find(p=>p.localCardNumber)?.localCardNumber||'',gName=G(c.game)?.nameZh,game=gName?t(gName):'',sub=[game,setCode,number,c.rarity?rarityText(c.rarity):''].filter(Boolean).join(' · ');
        add(`${img?`<img src="${e(img)}" alt="" loading="lazy" data-img-error="swap-hidden"><span class="ss-noimg" aria-hidden="true" hidden></span>`:'<span class="ss-noimg" aria-hidden="true"></span>'}<span class="ss-text"><span class="ss-name">${e(name(c))}</span><span class="ss-sub">${e(sub)}</span>${twJpInferred(c)?`<span class="ss-sub">${t('依日版推定')}</span>`:''}</span>`,()=>{input.value='';openCard(cardOpenId(c))})}
      const reasonText=typeof suggestReason==='function'?suggestReason(meta.suggestion?.reason):(/^[ -~]*$/.test(String(meta.suggestion?.reason||'').trim())?'':String(meta.suggestion?.reason||'').trim());
      if(!cards.length&&meta.suggestion?.q)add(`<span>${t('試試「{q}」',{q:`<b>${e(meta.suggestion.q)}</b>`})}</span>${reasonText?`<span class="ss-sub">${e(reasonText)}</span>`:''}`,()=>runSearch(meta.suggestion.q),'ss-action');
      if(cards.length&&total>cards.length)add(`<span>${/* 打系列名時提示用的總數最多只到 100，不寫數字 */meta.match==='database-series'?t('查看全部結果'):t('查看全部 {n} 筆結果',{n:`<b>${total.toLocaleString('en-US')}</b>`})}</span><span aria-hidden="true">›</span>`,()=>runSearch(q),'ss-action');
      if(!rows.length)rows.push(`<li class="ss-state" role="option" aria-disabled="true">${e(meta.hint?.message||t('找不到「{q}」，按 Enter 用完整搜尋',{q}))}</li>`);
      list.innerHTML=rows.join('');list.classList.remove('ss-stale');list.hidden=false;place();input.setAttribute('aria-expanded','true');input.removeAttribute('aria-activedescendant');active=-1;
      live.textContent=items.length?t('{n} 筆建議',{n:items.length}):t('找不到符合的卡');
    };
    const showHistory=()=>{
      const hist=readHist();if(!hist.length||document.activeElement!==input)return close();
      items=hist.map(q=>({run:()=>runSearch(q)}));
      list.innerHTML=`<li class="ss-hist-head" role="option" aria-disabled="true"><span>${t('最近搜尋')}</span><button type="button" data-hist-clear>${t('清除紀錄')}</button></li>`+hist.map((q,i)=>`<li role="option" id="${listId}-${i}" class="ss-hist" data-index="${i}" aria-selected="false"><span class="ss-hist-q">${e(q)}</span><button type="button" data-hist-del="${e(q)}" aria-label="${e(t('刪除這筆搜尋紀錄'))}">×</button></li>`).join('');
      list.classList.remove('ss-stale');list.hidden=false;place();input.setAttribute('aria-expanded','true');input.removeAttribute('aria-activedescendant');active=-1;lastQ='';
    };
    // 伺服器在美國、資料庫在東京，一次查詢約 0.7–1.5 秒；同一個詞（刪字再打回、重新聚焦）直接用記住的結果
    /* 跟 search() 同規則：遊戲頁的地區是自動設的，搜尋一律跨地區；只有首頁的版本選擇帶進建議 */const memo=new Map(),regionNow=()=>document.body?.dataset?.view==='game'?'all':document.getElementById('browseRegion')?.value||'all',memoKey=q=>`${regionNow()}|${q}`;
    const fetchSuggest=async q=>{
      controller?.abort();controller=new AbortController();const key=memoKey(q);
      try{const response=await fetch(`/api/search?limit=6&fields=suggest&q=${encodeURIComponent(q)}&region=${encodeURIComponent(regionNow())}`,{signal:controller.signal});if(!response.ok)return close();const body=await response.json();memo.delete(key);memo.set(key,body);if(memo.size>60)memo.delete(memo.keys().next().value);if(q!==input.value.trim()||document.activeElement!==input)return;render(q,body)}catch(error){if(error?.name!=='AbortError')close()}
    };
    const schedule=()=>{
      clearTimeout(timer);const q=input.value.trim();
      // 中日文 1 個字、英數 2 個字以上才查，避免一個字母就灑出整個卡庫
      if(!q){controller?.abort();clearTimeout(timer);return showHistory()}
      if(!/[^\x00-\x7F]/.test(q)&&q.length<2){controller?.abort();lastQ='';return close()}
      if(q===lastQ&&!list.hidden)return;
      const known=memo.get(memoKey(q));if(known){controller?.abort();lastQ=q;render(q,known);return}
      // 查詢變了：舊結果不可再被選（↓ Enter 會開出上一輪的卡），清單若還開著就淡化到新結果回來
      items=[];active=-1;input.removeAttribute('aria-activedescendant');if(!list.hidden)list.classList.add('ss-stale');
      timer=setTimeout(()=>{lastQ=q;if(list.hidden){list.innerHTML=`<li class="ss-state" role="option" aria-disabled="true">${t('搜尋中…')}</li>`;list.hidden=false;place();input.setAttribute('aria-expanded','true');live.textContent=t('搜尋中')}fetchSuggest(q)},150);
    };
    // 輸入法組字中不查；組字結束（compositionend）再查一次
    input.addEventListener('input',event=>{if(event.isComposing)clearTimeout(timer);else schedule()});
    input.addEventListener('compositionend',schedule);
    input.addEventListener('keydown',event=>{
      if(event.isComposing)return;
      if(event.key==='Escape'){clearTimeout(timer);controller?.abort();if(!list.hidden){event.preventDefault();event.stopPropagation();close()}return}
      if(list.hidden||!items.length){if(event.key==='Enter'){clearTimeout(timer);controller?.abort();close()}return}
      if(event.key==='ArrowDown'){event.preventDefault();mark((active+1)%items.length)}
      else if(event.key==='ArrowUp'){event.preventDefault();mark(active<=0?items.length-1:active-1)}
      else if(event.key==='Enter'){clearTimeout(timer);controller?.abort();if(active>=0){event.preventDefault();event.stopImmediatePropagation();choose(active)}else close()}
    },true);
    list.addEventListener('mousedown',event=>event.preventDefault());
    input.addEventListener('focus',()=>{if(!input.value.trim())showHistory()});
    list.addEventListener('click',event=>{const del=event.target.closest('[data-hist-del]');if(del){event.stopPropagation();writeHist(readHist().filter(x=>x!==del.dataset.histDel));return showHistory()}if(event.target.closest('[data-hist-clear]')){writeHist([]);return close()}const li=event.target.closest('li[data-index]');if(li)choose(Number(li.dataset.index))});
    input.addEventListener('blur',()=>setTimeout(close,120));
    document.addEventListener('cardscope:search',()=>{clearTimeout(timer);controller?.abort();close()});
  };
  attach(document.getElementById('q'));attach(document.getElementById('heroQ'));
})();
renderAccountAvatar();
// 卡牆懸停摘要（只在桌面滑鼠）：停 350ms 在卡片旁浮出一張資訊卡，只用畫面上已有的卡片資料、不發請求。
// 浮層 aria-hidden＋pointer-events:none，不擋點擊；同樣的資訊鍵盤與報讀已能從卡片本身與詳細頁取得。捲動、按鍵、點擊、卡牆重畫都會收起。
(function cardPeek(){
  const fine=window.matchMedia?.('(hover:hover) and (pointer:fine)');if(!fine||typeof window.addEventListener!=='function'||typeof document.addEventListener!=='function')return;
  const DELAY=350,GAP=12,EDGE=16;let peek=null,timer=0,current=null;
  const hide=()=>{clearTimeout(timer);timer=0;current=null;peek?.classList.remove('is-on')};
  // 卡片上已有的遊戲、系列、卡號、稀有度只當錨點縮小；補卡片上沒有的：系列代號＋卡號、發售日、價格日期與來源、非官方譯名。
  const PEEK_STALE_DAYS=7;
  function peekMarkup(card,key){
    const ref=usableReference(card),chg=ref&&referenceChangeInfo(ref),twd=Number(ref?.amountTwd),qty=watchQuantity(key);
    const money=ref?(twd>0?localPrice(twd):referenceAmountText(ref.amount,ref.currency)):'';
    const openId=String(cardOpenId(card)),printing=wallPrinting(card)||(card.printings||[]).find(p=>String(p.cardId)===openId)||card.printings?.[0]||{};
    const seriesRow=seriesIndex?.get(printing.seriesId||card.seriesId),code=seriesRow?.officialCode||setCodeText(printing.localSetCode)||'';
    const number=cardNumberLabel(card),release=String(printing.releaseDate||'').slice(0,10);
    const orig=original(card),basis=String(card.metadata?.nameZhBasis||''),unofficial=basis.startsWith('derived');
    const date=String(ref?.snapshotDate||''),age=date?(Date.now()-Date.parse(date+'T00:00:00+08:00'))/86400000:0,stale=age>PEEK_STALE_DAYS;
    const facts=[[t('編號'),e([code,number].filter(Boolean).join(' '))],[t('稀有度'),cardRarityMarkup(card)],[t('版本'),cardVersionBadges(card)],[t('發售'),/^\d{4}-\d{2}-\d{2}$/.test(release)?e(release.replace(/-/g,'/')):'']].filter(([,v])=>v).map(([k,v])=>`<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    const src=REFERENCE_SOURCE_SHORT[ref?.source]||t('平台'),priceNote=date?t('{source} 參考價・{date}，非成交價',{source:src,date:date.slice(5).replace('-','/')}):t('{source} 參考價，非成交價',{source:src});
    return `<p class="cp-name">${e(wallName(card))}${unofficial?`<span class="cp-tag" title="${e(t('中文名是比對推得，不是官方譯名'))}">${t('非官方譯名')}</span>`:''}</p>${orig&&orig!==wallName(card)?`<p class="cp-orig">${e(orig)}</p>`:''}<dl class="cp-facts">${facts}</dl>${money?`<p class="cp-price"><b>${e(money)}</b>${chg?`<span class="cp-chg cp-${chg.dir}">${e(chg.label)}</span>`:''}<small>${e(priceNote)}${stale?`<span class="cp-stale">${t('較舊')}</span>`:''}</small></p>`:''}<p class="cp-foot">${qty?`<span class="cp-owned">${t('已收藏 {n} 張',{n:qty})}</span>`:`<span>${t('尚未收藏')}</span>`}</p>`;
  }
  // 先放右邊、再放左邊；兩邊都會超出 bounds 就回傳 null，不顯示。
  function peekSpot(rect,width,bounds){
    if(rect.right+GAP+width<=bounds.right)return {side:'right',left:rect.right+GAP};
    if(rect.left-GAP-width>=bounds.left)return {side:'left',left:rect.left-GAP-width};
    return null;
  }
  function show(el){
    const key=el.querySelector('.card-actions')?.dataset.cardKey,card=key&&(pinWallCard(key),renderedCards.get(key));
    if(!card||!el.isConnected||!fine.matches)return;
    if(!peek){peek=document.createElement('div');peek.className='card-peek';peek.setAttribute('aria-hidden','true');document.body.append(peek)}
    peek.innerHTML=peekMarkup(card,key);
    const r=el.getBoundingClientRect(),w=peek.offsetWidth,h=peek.offsetHeight;
    // 側邊面板開著時只能留在卡牆裡，不蓋到面板
    const spot=peekSpot(r,w,$('modal')?.classList.contains('open')?el.closest('.cards').getBoundingClientRect():{left:EDGE,right:innerWidth-EDGE});
    if(!spot)return;
    peek.dataset.side=spot.side;
    peek.style.left=`${spot.left}px`;
    peek.style.top=`${Math.min(Math.max(r.top,EDGE),Math.max(EDGE,innerHeight-h-EDGE))}px`;
    peek.classList.add('is-on');current=el;
  }
  document.addEventListener('pointerover',event=>{
    if(event.pointerType&&event.pointerType!=='mouse')return;
    const el=event.target.closest?.('.cards .card:not(.card-list)');
    if(!el){if(current||timer)hide();return}
    if(el===current||el.dataset.peekWait)return;
    hide();el.dataset.peekWait='1';
    timer=setTimeout(()=>{delete el.dataset.peekWait;timer=0;if(el.matches(':hover'))show(el)},DELAY);
    el.addEventListener('pointerleave',()=>{delete el.dataset.peekWait;if(current===el||!current)hide()},{once:true});
  });
  for(const type of ['pointerdown','keydown','wheel'])document.addEventListener(type,hide,{passive:true,capture:true});
  window.addEventListener('scroll',hide,{passive:true,capture:true});window.addEventListener('blur',hide);
})();
if(typeof document!=='undefined')syncBinderBadges();
