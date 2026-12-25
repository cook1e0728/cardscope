// 搜尋卡號：「SV6a 090」（空格）也查資料裡的「SV6a-090」寫法。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { cardNumberTerms } from '../providers/catalog-core.mjs';
import { cardNumberPrintingMatches, cardNumberPrintingPatterns, isCardNumberQuery } from '../providers/search-query.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

// 搜尋延遲（docs/evidence/search-perf-20261015.md）：對沖請求、單飛、過期先回、不分大小寫快取鍵、卡號寫法。
// 每個測試各起一個假 Supabase 與一個 server.mjs 子行程，環境變數只影響該子行程。

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const card={id:'pokemon-tcgdex-tw-sv2a-006',canonicalId:'pokemon-tcgdex-tw-sv2a-006',game:'pokemon',seriesId:'pokemon-tcgdex-tw-sv2a',officialCardNumber:'006',rarity:'RR',nameZh:'測試獸ex',nameJa:null,nameEn:'Testmon ex',nameKo:null,aliases:[],metadata:{}};
const printing={id:'p-006',cardId:card.id,seriesId:card.seriesId,region:'TW',language:'zh-TW',localSetCode:'SV2a',localCardNumber:'006',rarity:'RR',imageUrl:null,imageRehostRequired:false};
const rankedAnswer=(name='測試獸ex')=>({matchedBy:'name',matchedSeries:0,matchCount:1,groupCount:1,cards:[{...card,nameZh:name,printings:[printing],hit:true}]});

// handler(call, respond, body) answers search_cards_ranked; call counts from 1. Other tables answer [].
async function withApp(env,handler,run,otherHandler=(table,url,db,respond)=>respond([])){
  const {secondDb=false,...childEnv}=env;
  const calls={ranked:0,all:[]};
  const mock=createServer((req,res)=>{
    const url=new URL(req.url,'http://mock-supabase'),table=url.pathname.split('/').at(-1),db=url.pathname.startsWith('/ip2/')?'ip2':'main',chunks=[];
    req.on('data',chunk=>chunks.push(chunk));
    req.on('end',()=>{
      const body=Buffer.concat(chunks).toString('utf8'),respond=(payload,status=200)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(payload))};
      calls.all.push(`${db}:${table}:${url.searchParams.get('or')||url.searchParams.get('id')||''}`);
      if(table==='search_cards_ranked'){calls.ranked++;return handler(calls.ranked,respond,body,table,url,db)}
      if(table==='tcg_series'||table==='tcg_printings'||table==='tcg_cards')return otherHandler(table,url,db,respond);
      respond([]);
    });
  });
  const supabasePort=await listenOnUsablePort(mock);
  let started;
  try{
    started=await spawnTestServer({label:'search-perf server',env:{SUPABASE_URL:`http://127.0.0.1:${supabasePort}`,SUPABASE_SERVICE_KEY:'local-fixture-key',...(secondDb?{SUPABASE2_URL:`http://127.0.0.1:${supabasePort}/ip2`,SUPABASE2_SERVICE_KEY:'local-fixture-key'}:{}),...childEnv}});
    const search=async(q,region='')=>{const t0=performance.now(),response=await fetch(`${started.baseUrl}/api/search?q=${encodeURIComponent(q)}${region?`&region=${region}`:''}`);return {status:response.status,body:await response.json(),timing:response.headers.get('server-timing')||'',ms:performance.now()-t0}};
    return await run({search,calls});
  }finally{
    await started?.stop();
    await closeHttpServer(mock);
  }
}

test('a card number typed with a space also searches the stored spelling (SV6a 090 -> SV6a-090)',async()=>{
  const bodies=[];
  await withApp({SEARCH_HEDGE_MS:'0'},(call,respond,body)=>{bodies.push(JSON.parse(body));respond({matchedBy:null,matchedSeries:0,matchCount:0,groupCount:0,cards:[]})},async({search})=>{
    const spaced=await search('SV6a 090');
    assert.deepEqual(bodies[0].p_patterns,['%SV6a 090%','%SV6a-090%']);
    assert.deepEqual(spaced.body.meta.queryTerms,['SV6a 090','SV6a-090']);
    const short=await search('sv6a 90');
    assert.deepEqual(bodies[1].p_patterns,['%sv6a 90%','%sv6a-90%','%sv6a-090%']);
    assert.equal(short.status,200);
    for(const plain of ['Pikachu ex','luffy','30th','三十周年','SV6a-090']){await search(plain)}
    assert.ok(bodies.slice(2).every(b=>!b.p_patterns.some(p=>/^%[a-z0-9]{1,4}-\d+%$/i.test(p)&&p.toLowerCase()!=='%sv6a-090%'&&p.toLowerCase()!=='%30th%')),'other queries get no extra card-number spelling');
  });
});

test('C2: 帶分母卡號（SV8a 217/187、217/187）剝離分母並展開 SV8a-217 與 217',()=>{
  const terms=cardNumberTerms('SV8a 217/187');
  assert.ok(terms.map(t=>t.toLowerCase()).includes('sv8a-217'),'含 sv8a-217');
  assert.ok(terms.includes('SV8a 217'),'含 SV8a 217');
  assert.ok(terms.includes('217'),'含 217');
  assert.equal(isCardNumberQuery('SV8a 217/187'),true);
  assert.equal(isCardNumberQuery('217/187'),true);
  assert.deepEqual(cardNumberTerms('217/187'),['217']);
  assert.deepEqual(cardNumberTerms('005/187'),['005','5']);
  assert.ok(cardNumberTerms('SV8a-217/187').map(t=>t.toLowerCase()).includes('sv8a-217'));
});

test('版本卡號查詢接受舊編號、大小寫與無連字號，系列代碼仍走原本行為',()=>{
  for(const query of ['IGAS-JP000','igas-jp000','IGASJP000','LB-01','LB01','ME-27','ME27','B1-38','B138','G5-B1','G5B1','BPT-J01','BPTJ01','GB8-003','GB8003','301-051','301051','20PP-JP012','DS14-JPMS1','5DS3-EN024','5DS3EN024','L5DD-ENA24','L5DDENA24','SR05-ENTKN','SR05ENTKN','AOT/S35-E101','AOT/S35E101','AOT/S35-101','AOT/S35-E002S','BTR/W107-E001SSP','BTR/W107E001SSP','2025-FRP01'])assert.equal(isCardNumberQuery(query),true,query);
  for(const query of ['IGAS','YSD6','MP01','Pikachu ex'])assert.equal(isCardNumberQuery(query),false,query);
  assert.ok(cardNumberPrintingPatterns('IGAS-JP000').includes('*IGAS*JP000*'));
  assert.ok(cardNumberPrintingPatterns('igasjp000').includes('*IGAS*JP000*'));
  assert.ok(cardNumberPrintingPatterns('301051').includes('*301*051*'));
  assert.ok(cardNumberPrintingPatterns('B138').includes('*B1*38*'));
  assert.ok(cardNumberPrintingPatterns('G5B1').includes('*G5*B1*'));
  assert.ok(cardNumberPrintingPatterns('LB01').includes('*LB*01*'));
  assert.ok(cardNumberPrintingPatterns('5DS3EN024').includes('*5DS3*EN024*'));
  assert.ok(cardNumberPrintingPatterns('L5DDENA24').includes('*L5DD*ENA24*'));
  assert.ok(cardNumberPrintingPatterns('SR05ENTKN').includes('*SR05*ENTKN*'));
  assert.ok(cardNumberPrintingPatterns('BTR/W107E001SSP').includes('*BTR/W107*E001SSP*'));
  assert.deepEqual(cardNumberPrintingPatterns('IGAS'),[]);
  assert.deepEqual(cardNumberPrintingPatterns(['IGAS-JP000']),[]);
  assert.equal(cardNumberPrintingPatterns('IGAS-JP000').length,2);
  assert.equal(cardNumberPrintingMatches('IMPH-JP030 PSE','IMPH-JP030'),true);
  assert.equal(cardNumberPrintingMatches('QCCU-JP001 QCSE','QCCU-JP001'),true);
  assert.equal(cardNumberPrintingMatches('PAC1-JP001 SR','pac1jp001'),true);
  assert.equal(cardNumberPrintingMatches('PAC1-JP001 UR 2','PAC1-JP001'),true);
  assert.equal(cardNumberPrintingMatches('20TH-JPC00 20SE','20TH-JPC00'),true);
  assert.equal(cardNumberPrintingMatches('PW 1','PW 1'),true);
  assert.equal(cardNumberPrintingMatches('PW 1','PW'),false);
  assert.equal(cardNumberPrintingMatches('IGAS-JP000SP','IGAS-JP000'),false);
  assert.equal(cardNumberPrintingMatches('IGAS-EN000','IGAS-JP000'),false);
  assert.equal(cardNumberPrintingMatches('AOT/S35-E002S','AOT/S35-E002'),false);
});

const numberCards=[
  {id:'yugioh-ygoprodeck-10000',canonicalId:'yugioh-ygoprodeck-10000',game:'yugioh',seriesId:'yugioh-ygoprodeck-igas',officialCardNumber:'10000',rarity:'10000 SE',nameZh:null,nameJa:'万物創世龍',nameEn:'Ten Thousand Dragon',nameKo:null,aliases:[],metadata:{},printings:[{id:59991,cardId:'yugioh-ygoprodeck-10000',seriesId:'yugioh-ygoprodeck-igas',region:'JP',language:'ja-JP',localSetCode:'IGAS',localCardNumber:'IGAS-JP000',rarity:'10000 SE'}]},
  {id:'yugioh-ygoprodeck-29603180',canonicalId:'yugioh-ygoprodeck-29603180',game:'yugioh',seriesId:'yugioh-ygoprodeck-igas',officialCardNumber:'29603180',rarity:'Rare',nameZh:null,nameJa:'ディザスター・デーモン',nameEn:'Annihilator Archfiend',nameKo:null,aliases:[],metadata:{},printings:[{id:12388,cardId:'yugioh-ygoprodeck-29603180',seriesId:'yugioh-ygoprodeck-igas',region:'US',language:'en-US',localSetCode:'Ignition Assault',localCardNumber:'IGAS-EN000',rarity:'Rare'},{id:60260,cardId:'yugioh-ygoprodeck-29603180',seriesId:'yugioh-ygoprodeck-wpp1',region:'JP',language:'ja-JP',localSetCode:'WPP1',localCardNumber:'WPP1-JP062',rarity:'N'}]}
];
const weissCard={id:'weiss-aot-s35-001',canonicalId:'weiss-aot-s35-001',game:'weiss-schwarz',seriesId:'weiss-aot-s35',officialCardNumber:'JP-S35-001',rarity:'PR',nameZh:null,nameJa:null,nameEn:'Card Number Fixture',nameKo:null,aliases:[],metadata:{},printings:[{id:501,cardId:'weiss-aot-s35-001',seriesId:'weiss-aot-s35',region:'US',language:'en-US',localSetCode:'AOT/S35',localCardNumber:'AOT/S35-E001',rarity:'PR'}]};
const emptyRanked=()=>({matchedBy:null,matchedSeries:0,matchCount:0,groupCount:0,cards:[]});
const ilikeMatches=(value,pattern)=>new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g,'\\$&').replaceAll('*','.*')}$`,'i').test(value);
function numberTableHandler(table,url,db,respond){
  const sourceCards=db==='ip2'?numberCards:[weissCard];
  if(table==='tcg_series')return respond(db==='ip2'?[{id:'yugioh-ygoprodeck-igas',gameId:'yugioh',officialCode:'IGAS',nameEn:'Ignition Assault'},{id:'yugioh-ygoprodeck-wpp1',gameId:'yugioh',officialCode:'WPP1',nameEn:'World Premiere Pack 2020'}]:[{id:'onepiece-op05',gameId:'onepiece',officialCode:'OP05',nameEn:'Awakening of the New Era'}]);
  if(table==='tcg_printings'){
    if(url.searchParams.has('series_id'))return respond(db==='ip2'?numberCards[1].printings:weissCard.printings);
    const orExpr=url.searchParams.get('or')||'';
    const pats=[...orExpr.matchAll(/local_card_number\.ilike\.([^,)]+)/g)].map(m=>m[1]);
    return respond(sourceCards.flatMap(card=>card.printings.filter(printing=>pats.some(pat=>ilikeMatches(printing.localCardNumber,pat))).map(({cardId,seriesId,region,localCardNumber})=>({cardId,seriesId,region,localCardNumber}))));
  }
  const ids=[...(url.searchParams.get('id')||'').matchAll(/"([^"]+)"/g)].map(match=>match[1]);
  return respond(sourceCards.filter(card=>ids.includes(card.id)));
}

test('server.mjs：版本表卡號精確回傳所屬卡，IGAS-JP000 與 IGAS-EN000 不會互換，一般卡名與系列代碼不查版本表',async()=>{
  await withApp({secondDb:true,SEARCH_HEDGE_MS:'0'},(call,respond)=>respond(emptyRanked()),async({search,calls})=>{
    const jp=await search('IGAS-JP000'),jpLower=await search('igas-jp000'),jpCompact=await search('IGASJP000');
    const en=await search('IGAS-EN000'),enCompact=await search('igasen000');
    for(const res of [jp,jpLower,jpCompact]){
      assert.deepEqual(res.body.data.map(card=>card.id),['yugioh-ygoprodeck-10000'],JSON.stringify(calls.all));
      assert.equal(res.body.data[0].nameEn,'Ten Thousand Dragon');
      assert.ok(res.body.data[0].printings.some(printing=>printing.localCardNumber==='IGAS-JP000'));
    }
    for(const res of [en,enCompact]){
      assert.deepEqual(res.body.data.map(card=>card.id),['yugioh-ygoprodeck-29603180']);
      assert.equal(res.body.data[0].nameEn,'Annihilator Archfiend');
      assert.ok(res.body.data[0].printings.some(printing=>printing.localCardNumber==='IGAS-EN000'));
    }
    const weiss=await search('AOT/S35-E001');
    assert.deepEqual(weiss.body.data.map(card=>card.id),['weiss-aot-s35-001']);
    assert.ok(calls.all.some(call=>call.startsWith('ip2:tcg_printings:')));
    assert.ok(calls.all.some(call=>call.startsWith('main:tcg_printings:')));
    const beforePlain=calls.all.length;
    await search('Pikachu');
    await search('OP05');
    await search('WPP1');
    const afterPlain=calls.all.slice(beforePlain);
    assert.equal(afterPlain.some(call=>call.includes(':tcg_printings:')),false,afterPlain.join('\n'));
  },numberTableHandler);
});

test('Worker：版本表卡號精確回傳第二庫所屬卡，IGAS-JP000 與 IGAS-EN000 不會互換，一般卡名與系列代碼不查版本表',async()=>{
  const env={SUPABASE_URL:'https://main.test',SUPABASE_SERVICE_KEY:'fixture',SUPABASE2_URL:'https://ip2.test',SUPABASE2_SERVICE_KEY:'fixture'};
  const printingCalls=[];
  const fetchFn=async(input,options={})=>{
    const url=new URL(String(input?.url||input)),db=url.host==='ip2.test'?'ip2':'main',table=url.pathname.split('/').at(-1);
    const respond=value=>new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
    if(table==='tcg_printings')printingCalls.push(`${db}:${url.searchParams.get('or')||''}`);
    if(table==='search_cards_ranked')return respond(emptyRanked());
    if(table==='tcg_series'||table==='tcg_printings'||table==='tcg_cards')return await new Promise(resolve=>numberTableHandler(table,url,db,value=>resolve(respond(value))));
    return respond([]);
  };
  const api=createReadApi({env,fetchFn,edgeCache:null});
  const search=async query=>{const url=new URL(`https://x.test/api/search?q=${encodeURIComponent(query)}`),response=await api.handle('search',new Request(url),url,{waitUntil(){}},env);return response.json()};
  const jp=await search('IGAS-JP000'),jpCompact=await search('igasjp000'),en=await search('IGAS-EN000');
  assert.deepEqual(jp.data.map(card=>card.id),['yugioh-ygoprodeck-10000']);
  assert.deepEqual(jpCompact.data.map(card=>card.id),['yugioh-ygoprodeck-10000']);
  assert.equal(jp.data[0].nameEn,'Ten Thousand Dragon');
  assert.deepEqual(en.data.map(card=>card.id),['yugioh-ygoprodeck-29603180']);
  assert.equal(en.data[0].nameEn,'Annihilator Archfiend');
  const weiss=await search('AOT/S35-E001');
  assert.deepEqual(weiss.data.map(card=>card.id),['weiss-aot-s35-001']);
  const beforePlain=printingCalls.length;
  await search('Pikachu');
  await search('OP05');
  await search('WPP1');
  assert.deepEqual(printingCalls.slice(beforePlain),[]);
});
