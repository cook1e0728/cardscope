import test from 'node:test';
import assert from 'node:assert/strict';
import { collectOnePieceUsCards, onePiecePageCards, onePieceSeriesCode, onePieceUsRows, parseOnePieceCards, parseOnePieceSeries, pickOnePiecePromoOption, syncCatalog } from '../providers/catalog-sync.mjs';

// The official card-list dropdown has three options with no bracketed set code. They are not sets, but their pages hold
// the alt-art / promo versions of numbers already synced and the P-xxx promo numbers.
const option=(value,name)=>`<option value="${value}" >${name}</option>`;
const enIndex=['<option value>ALL</option>',option(556101,'BOOSTER PACK &lt;br class=&quot;spInline&quot;&gt;-ROMANCE DAWN- [OP-01]'),option(556701,'Family Deck Set'),option(556901,'Promotion card'),option(556801,'Limited Product Card')].join('\n');
const twIndex=['<option value>全部</option>',option(554101,'補充包 ROMANCE DAWN【OP-01】'),option(554701,'家庭牌組套裝'),option(554901,'推廣卡'),option(554801,'限定商品收錄卡牌')].join('\n');
const card=(file,number,rarity,type,name)=>`<a class="modalOpen" data-fancybox="group_1" data-src="#${file}"><img class="lazy" src="/images/cardlist/dummy.gif" data-src="../images/cardlist/card/${file}.png?260929" alt="${name}"></a>\n<dl class="modalCol" id="${file}"><dt><div class="infoCol">\n<span>${number}</span> | <span>${rarity}</span> | <span>${type}</span>\n</div><div class="cardName">${name}</div></dt></dl>`;
const page=(...cards)=>`<html>${cards.join('\n')}</html>`;

const enPages={
  556101:page(card('OP01-001','OP01-001','L','LEADER','Roronoa Zoro')),
  556701:page(card('P-010','P-010','P','CHARACTER','Family Card')),
  556901:page(card('OP01-001_p1','OP01-001','L','LEADER','Roronoa Zoro'),card('P-001','P-001','P','CHARACTER','Monkey.D.Luffy'),card('P-002','P-002','P','CHARACTER','Nami')),
  556801:page(card('OP01-002_p1','OP01-002','C','CHARACTER','Limited Card'))
};
// US site: same numbers and image file names as the Asia English list; P-003 exists only on the Traditional Chinese list so far, P-777 only on the US list.
const usIndex=['<option value>ALL</option>',option(569101,'BOOSTER PACK &lt;br class=&quot;spInline&quot;&gt;-ROMANCE DAWN- [OP-01]'),option(569901,'Promotion card')].join('\n');
const usPages={
  569101:page(card('OP01-001','OP01-001','L','LEADER','Roronoa Zoro')),
  569901:page(card('OP01-001_p1','OP01-001','L','LEADER','Roronoa Zoro'),card('P-001','P-001','P','CHARACTER','Monkey.D.Luffy'),card('P-003','P-003','P','CHARACTER','Tony Tony.Chopper'),card('P-777','P-777','P','CHARACTER','Don&#039;t Panic Nami'))
};
const twPages={
  554101:page(card('OP01-001','OP01-001','L','LEADER','羅羅亞·索隆')),
  554701:page(card('P-010','P-010','P','CHARACTER','家庭卡')),
  554901:page(card('OP01-001_p1','OP01-001','L','LEADER','羅羅亞·索隆'),card('P-001','P-001','P','CHARACTER','蒙其·D·魯夫'),card('P-002','P-002','P','CHARACTER','娜美'),card('P-003','P-003','P','CHARACTER','喬巴')),
  554801:page(card('OP01-002_p1','OP01-002','C','CHARACTER','限定卡'))
};

test('parseOnePieceSeries keeps options without a set code as code:null',()=>{
  const en=parseOnePieceSeries(enIndex),tw=parseOnePieceSeries(twIndex);
  assert.equal(en.length,4);assert.equal(tw.length,4);
  assert.deepEqual(en.filter(s=>!s.code).map(s=>[s.providerId,s.name]),[['556701','Family Deck Set'],['556901','Promotion card'],['556801','Limited Product Card']]);
  assert.deepEqual(tw.filter(s=>!s.code).map(s=>[s.providerId,s.name]),[['554701','家庭牌組套裝'],['554901','推廣卡'],['554801','限定商品收錄卡牌']]);
  assert.equal(en[0].code,'OP-01','coded options are unchanged');
  assert.equal(parseOnePieceSeries(`${option(1,'Family Deck Set')}${option(1,'Family Deck Set')}`).length,1,'still de-duplicated by providerId');
});

test('the promo series is named after the uncoded list holding the most P- cards',()=>{
  const options=parseOnePieceSeries(enIndex),cards=[[],[{number:'P-010'}],[{number:'OP01-001'},{number:'P-001'},{number:'P-002'}],[]];
  assert.equal(pickOnePiecePromoOption(options,cards).providerId,'556901');
  assert.equal(pickOnePiecePromoOption(options,[[{number:'P-001'}],[],[],[]]),null,'a coded list never names the promo series');
  assert.equal(pickOnePiecePromoOption(options,[[],[],[],[]]),null);
});

test('One Piece sync reads the uncoded lists, adds the promo series and keeps sets and products to coded options',async()=>{
  const originalFetch=globalThis.fetch,originalSetTimeout=globalThis.setTimeout,requested=[],writes=new Map(),delays=[];
  // The one-second politeness pause is real in production; here it would only slow the test.
  globalThis.setTimeout=(fn,ms,...args)=>{delays.push(ms);return originalSetTimeout(fn,ms>=1000?0:ms,...args)};
  globalThis.fetch=async input=>{
    const url=new URL(typeof input==='string'?input:input.url);requested.push(url.href);
    const tw=url.hostname.startsWith('asia-tc'),us=url.hostname==='en.onepiece-cardgame.com';
    let body;
    if(url.pathname.startsWith('/products'))body='<html></html>';
    else if(url.pathname==='/cardlist/'&&url.searchParams.has('series'))body=(us?usPages:tw?twPages:enPages)[url.searchParams.get('series')];
    else if(url.pathname==='/cardlist/')body=us?usIndex:tw?twIndex:enIndex;
    if(body===undefined)throw new Error(`Unexpected provider request: ${url.href}`);
    return new Response(body,{status:200,headers:{'Content-Type':'text/html'}});
  };
  const db=async(path,options={})=>{
    if(path==='/catalog_sync_runs'&&options.method==='POST')return [{id:'sync-test'}];
    if(options.method==='POST'){const name=path.split('?')[0],rows=JSON.parse(options.body);writes.set(name,[...(writes.get(name)||[]),...rows])}
    return [];
  };
  const last=(table,id)=>(writes.get(table)||[]).filter(row=>row.id===id).at(-1);
  try{
    const result=await syncCatalog(db,{providers:['onepiece']});
    assert.ok(!result.onepiece.error,JSON.stringify(result.onepiece));
    for(const ids of [['556101','556701','556901','556801'],['554101','554701','554901','554801'],['569101','569901']])for(const id of ids)assert.ok(requested.some(url=>url.includes('cardlist/?search=true&series='+id)),`card page ${id} is requested`);

    const series=writes.get('/tcg_series'),seriesIds=new Set(series.map(row=>row.id));
    assert.deepEqual([...seriesIds].sort(),['onepiece-official-op-01','onepiece-official-p','onepiece-official-tw-op-01','onepiece-official-tw-p']);
    const promo=last('/tcg_series','onepiece-official-p'),twPromo=last('/tcg_series','onepiece-official-tw-p');
    assert.deepEqual([promo.official_code,promo.name_en,promo.region,promo.provider_id,promo.source,promo.metadata.productType],['P','Promotion card','ASIA','556901','onepiece-official','Promotion card']);
    assert.equal(promo.source_url,'https://asia-en.onepiece-cardgame.com/cardlist/?search=true&series=556901');
    assert.deepEqual([twPromo.official_code,twPromo.name_zh,twPromo.region,twPromo.provider_id,twPromo.source,twPromo.metadata.productType],['P','推廣卡','TW','554901','onepiece-official-tw','推廣卡']);
    assert.equal(twPromo.source_url,'https://asia-tc.onepiece-cardgame.com/cardlist/?search=true&series=554901');

    const products=writes.get('/tcg_products');
    assert.deepEqual(products.map(row=>row.series_id).sort(),['onepiece-official-op-01','onepiece-official-tw-op-01'],'no product for the uncoded lists or the promo series');
    assert.ok(products.every(row=>row.official_code==='OP-01'));

    const printing=(source,providerId)=>writes.get('/tcg_printings').find(row=>row.source===source&&row.provider_id===providerId);
    assert.equal(printing('onepiece-official','P-001').series_id,'onepiece-official-p');
    assert.equal(printing('onepiece-official','P-010').series_id,'onepiece-official-p');
    assert.equal(printing('onepiece-official','OP01-001_p1').series_id,'onepiece-official-op-01','alt art from an uncoded page keeps its set');
    assert.equal(printing('onepiece-official','OP01-002_p1').series_id,'onepiece-official-op-01');
    assert.equal(printing('onepiece-official-tw','P-001').series_id,'onepiece-official-tw-p');
    assert.equal(printing('onepiece-official-tw','OP01-001_p1').series_id,'onepiece-official-tw-op-01');
    assert.equal(last('/tcg_cards','onepiece-official-p-001').series_id,'onepiece-official-p');
    assert.equal(last('/tcg_cards','onepiece-official-op01-001-p1').series_id,'onepiece-official-op-01');

    assert.equal(last('/tcg_series','onepiece-official-op-01').metadata.cardsCount,3);
    assert.equal(last('/tcg_series','onepiece-official-p').metadata.cardsCount,3);
    assert.equal(last('/tcg_series','onepiece-official-tw-op-01').metadata.cardsCount,3);
    assert.equal(last('/tcg_series','onepiece-official-tw-p').metadata.cardsCount,4);
    assert.equal(result.onepiece.metadata.twCards,7);

    // US: a region US printing on the card with the same file name, P-777 as a US-only card, and a blank name_en filled from the US list.
    const us=id=>writes.get('/tcg_printings').find(row=>row.source==='onepiece-official'&&row.provider_id===`us:${id}`);
    assert.deepEqual([us('OP01-001').card_id,us('OP01-001').region,us('OP01-001').language,us('OP01-001').series_id,us('OP01-001').metadata.imageLanguage],['onepiece-official-op01-001','US','en-US','onepiece-official-op-01','en']);
    assert.equal(us('OP01-001').image_url,'https://en.onepiece-cardgame.com/images/cardlist/card/OP01-001.png?260929');
    assert.equal(us('OP01-001_p1').card_id,'onepiece-official-op01-001-p1');
    assert.equal(us('P-001').series_id,'onepiece-official-p');
    assert.equal(last('/tcg_cards','onepiece-official-op01-001').provider_id,'OP01-001','existing card rows keep their provider_id');
    assert.ok(!(writes.get('/tcg_cards')||[]).some(row=>row.provider_id==='us:OP01-001'||row.provider_id==='us:P-001'),'matched US cards create no new card');
    const only=last('/tcg_cards','onepiece-official-p-777');
    assert.deepEqual([only.provider_id,only.name_en,only.name_zh??null,only.official_card_number,only.series_id,only.metadata.englishOnly,only.source],['us:P-777',"Don't Panic Nami",null,'P-777','onepiece-official-p',true,'onepiece-official']);
    assert.equal(us('P-777').card_id,'onepiece-official-p-777');
    assert.deepEqual([last('/tcg_cards','onepiece-official-p-003').name_zh,last('/tcg_cards','onepiece-official-p-003').name_en],['喬巴','Tony Tony.Chopper'],'a blank English name is filled from the US list');
    assert.equal(last('/tcg_cards','onepiece-official-p-001').name_en,'Monkey.D.Luffy');
    const all=writes.get('/tcg_printings');
    assert.equal(new Set(all.map(row=>`${row.source}|${row.provider_id}`)).size,all.length,'(source, provider_id) stays unique');
    assert.equal(new Set(all.map(row=>[row.card_id,row.region,row.language,row.local_set_code,row.local_card_number].join('|'))).size,all.length,'the printing unique key stays unique');
    assert.equal(all.filter(row=>row.region==='US').length,5);assert.equal(result.onepiece.metadata.usOnlyCards,1);assert.equal(result.onepiece.metadata.usPrintings,5);
    assert.equal(delays.filter(ms=>ms===1100).length,3,'one 1.1 s pause before each of the three US requests');
  }finally{
    globalThis.fetch=originalFetch;globalThis.setTimeout=originalSetTimeout;
  }
});

test('US list rows: same-file cards get a US printing, unknown cards become englishOnly cards',()=>{
  const lists=[{option:{providerId:'569901'},cards:parseOnePieceCards(usPages[569901],'https://en.onepiece-cardgame.com/cardlist/')}];
  const known=new Map([['onepiece-official-p-001',{}],['onepiece-official-op01-001-p1',{}]]);
  const {printings,newCards}=onePieceUsRows(lists,known,number=>number.startsWith('P-')?'onepiece-official-p':null,'2026-11-05T00:00:00.000Z');
  assert.deepEqual(printings.map(p=>p.provider_id),['us:OP01-001_p1','us:P-001','us:P-003','us:P-777']);
  assert.deepEqual(newCards.map(c=>c.id),['onepiece-official-p-003','onepiece-official-p-777']);
  assert.equal(printings.find(p=>p.local_card_number==='OP01-001').series_id,null);
  assert.ok(newCards.every(c=>c.provider_id.startsWith('us:')&&c.metadata.englishOnly&&c.canonical_id===`onepiece-${c.official_card_number.toLowerCase()}`));
  assert.equal(onePieceUsRows([...lists,...lists],known).printings.length,4,'a card listed on two pages is written once');
});

test('US list collection stops when a series parses to no cards',async()=>{
  const fetchText=async url=>{const u=new URL(url);return u.searchParams.has('series')?usPages[u.searchParams.get('series')]??'<html></html>':usIndex};
  assert.equal((await collectOnePieceUsCards({fetchText,delay:0})).length,2);
  await assert.rejects(collectOnePieceUsCards({fetchText:async url=>new URL(url).searchParams.get('series')==='569901'?'<html></html>':fetchText(url),delay:0}),/ONEPIECE_US_SERIES_EMPTY:569901/);
  await assert.rejects(collectOnePieceUsCards({fetchText:async()=>'<html></html>',delay:0}),/ONEPIECE_US_SERIES_MISSING/);
});

test('an empty US series fails the whole One Piece run before any card is written',async()=>{
  const originalFetch=globalThis.fetch,originalSetTimeout=globalThis.setTimeout,writes=new Map();
  globalThis.setTimeout=(fn,ms,...args)=>originalSetTimeout(fn,ms>=1000?0:ms,...args);
  globalThis.fetch=async input=>{
    const url=new URL(typeof input==='string'?input:input.url),tw=url.hostname.startsWith('asia-tc'),us=url.hostname==='en.onepiece-cardgame.com',series=url.searchParams.get('series');
    const body=url.pathname.startsWith('/products')?'<html></html>':series?(us?(series==='569901'?'<html></html>':usPages[series]):(tw?twPages:enPages)[series]):us?usIndex:tw?twIndex:enIndex;
    return new Response(body,{status:200,headers:{'Content-Type':'text/html'}});
  };
  const db=async(path,options={})=>{
    if(path==='/catalog_sync_runs'&&options.method==='POST')return [{id:'sync-test'}];
    if(options.method==='POST'){const name=path.split('?')[0];writes.set(name,[...(writes.get(name)||[]),...JSON.parse(options.body)])}
    return [];
  };
  try{
    const result=await syncCatalog(db,{providers:['onepiece']});
    assert.match(result.onepiece.error,/ONEPIECE_US_SERIES_EMPTY:569901/);
    assert.ok(!writes.has('/tcg_cards')&&!writes.has('/tcg_printings'),'no cards or printings are written');
  }finally{
    globalThis.fetch=originalFetch;globalThis.setTimeout=originalSetTimeout;
  }
});

test('US list rows: same file name but different rarity becomes its own US card instead of joining the Asia card',()=>{
  const lists=[{option:{providerId:'x'},cards:[{providerId:'OP13-118',number:'OP13-118',name:'Monkey.D.Luffy',rarity:'SEC',imageUrl:'https://en.onepiece-cardgame.com/images/cardlist/card/OP13-118.png',cardType:'CHARACTER'},{providerId:'OP13-119',number:'OP13-119',name:'Portgas.D.Ace',rarity:'SP CARD',imageUrl:'https://en.onepiece-cardgame.com/images/cardlist/card/OP13-119.png',cardType:'CHARACTER'}]}];
  const known=new Map([['onepiece-official-op13-118',{rarity:'SP卡'}],['onepiece-official-op13-119',{rarity:'SP卡'}]]);
  const {printings,newCards}=onePieceUsRows(lists,known);
  assert.deepEqual(printings.map(p=>p.card_id),['onepiece-official-us-op13-118','onepiece-official-op13-119'],'SEC 不掛到亞洲 SP 卡；SP CARD 與 SP卡 視為同級');
  assert.deepEqual(newCards.map(c=>c.id),['onepiece-official-us-op13-118']);
});

// ST-28 官方卡表 15 張裡有 10 張是舊卡再錄（OP06-100_r2、領袖 OP06-022_p3…）：以前照卡號開頭全掛到 OP-06，ST-28 只剩 5 張
test('reprints and alt arts belong to the product page they are listed on; originals and uncoded pages keep the number prefix',()=>{
  assert.equal(onePieceSeriesCode({number:'OP06-100',providerId:'OP06-100_r2',pageCode:'ST-28'}),'ST28');
  assert.equal(onePieceSeriesCode({number:'OP06-022',providerId:'OP06-022_p3',pageCode:'ST-28'}),'ST28');
  assert.equal(onePieceSeriesCode({number:'ST28-001',providerId:'ST28-001',pageCode:'ST-28'}),'ST28');
  assert.equal(onePieceSeriesCode({number:'OP06-100',providerId:'OP06-100',pageCode:'ST-28'}),'OP06','the original print stays with its own booster');
  assert.equal(onePieceSeriesCode({number:'OP01-001',providerId:'OP01-001_p1',pageCode:null}),'OP01','promo / limited pages have no code');
  const lists=[{option:{providerId:'569028',code:'ST-28'},cards:[{providerId:'OP06-100_r2',number:'OP06-100',rarity:'UC',cardType:'CHARACTER',name:'x',imageUrl:'i'},{providerId:'ST28-001',number:'ST28-001',rarity:'C',cardType:'CHARACTER',name:'y',imageUrl:'j'}]}];
  const ids={ST28:'onepiece-official-st-28',OP06:'onepiece-official-op-06'};
  const {printings}=onePieceUsRows(lists,new Map(),(number,pageCode,providerId)=>ids[onePieceSeriesCode({number,pageCode,providerId})]||null);
  assert.deepEqual(printings.map(p=>p.series_id),['onepiece-official-st-28','onepiece-official-st-28']);
});

// P-029_r1 同時在「Promotion card」（無代號）與 ST-16 頁：先讀到促銷頁也要歸 ST-16，不能看讀取順序
test('a card on both an uncoded page and a product page follows the product page, whichever is read first',()=>{
  const card={providerId:'P-029_r1',number:'P-029'},options=[{providerId:'556901',code:null},{providerId:'569016',code:'ST-16'}];
  const [row]=onePiecePageCards([[card],[card]],options);
  assert.equal(row.pageCode,'ST-16');
  assert.equal(onePiecePageCards([[card],[card]],[...options].reverse())[0].pageCode,'ST-16');
  assert.equal(onePiecePageCards([[card]],[options[0]])[0].pageCode,null,'only on an uncoded page: no code');
  const ids={ST16:'onepiece-official-st-16',P:'onepiece-official-p'};
  const lists=options.map(option=>({option,cards:[{...card,rarity:'P',cardType:'CHARACTER',name:'x',imageUrl:'i'}]}));
  const {printings}=onePieceUsRows(lists,new Map(),(number,pageCode,providerId)=>ids[onePieceSeriesCode({number,pageCode,providerId})]||null);
  assert.deepEqual(printings.map(p=>p.series_id),['onepiece-official-st-16']);
});
