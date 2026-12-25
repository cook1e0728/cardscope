// 搜尋卡號：「SV6a 090」（空格）也查資料裡的「SV6a-090」寫法。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { cardNumberTerms } from '../providers/catalog-core.mjs';
import { buildSeriesIndex, cardNumberKeys, cardNumberPrintingMatches, isCardNumberQuery, parseSearchQuery } from '../providers/search-query.mjs';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

// 搜尋延遲（docs/evidence/search-perf-20261015.md）：對沖請求、單飛、過期先回、不分大小寫快取鍵、卡號寫法。
// 每個測試各起一個假 Supabase 與一個 server.mjs 子行程，環境變數只影響該子行程。

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const card={id:'pokemon-tcgdex-tw-sv2a-006',canonicalId:'pokemon-tcgdex-tw-sv2a-006',game:'pokemon',seriesId:'pokemon-tcgdex-tw-sv2a',officialCardNumber:'006',rarity:'RR',nameZh:'測試獸ex',nameJa:null,nameEn:'Testmon ex',nameKo:null,aliases:[],metadata:{}};
const printing={id:'p-006',cardId:card.id,seriesId:card.seriesId,region:'TW',language:'zh-TW',localSetCode:'SV2a',localCardNumber:'006',rarity:'RR',imageUrl:null,imageRehostRequired:false};
const rankedAnswer=(name='測試獸ex')=>({matchedBy:'name',matchedSeries:0,matchCount:1,groupCount:1,cards:[{...card,nameZh:name,printings:[printing],hit:true}]});

// handler(call, respond, body) answers search_cards_ranked; call counts from 1. Other tables answer [].
async function withApp(env,handler,run){
  const calls={ranked:0,all:[]};
  const mock=createServer((req,res)=>{
    const url=new URL(req.url,'http://mock-supabase'),table=url.pathname.split('/').at(-1),chunks=[];
    req.on('data',chunk=>chunks.push(chunk));
    req.on('end',()=>{
      const body=Buffer.concat(chunks).toString('utf8'),respond=(payload,status=200)=>{if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(payload))};
      calls.all.push(table);
      if(table==='search_cards_ranked'){calls.ranked++;return handler(calls.ranked,respond,body)}
      respond([]);
    });
  });
  const supabasePort=await listenOnUsablePort(mock);
  let started;
  try{
    started=await spawnTestServer({label:'search-perf server',env:{SUPABASE_URL:`http://127.0.0.1:${supabasePort}`,SUPABASE_SERVICE_KEY:'local-fixture-key',...env}});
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

test('版本卡號查詢接受舊編號、大小寫與無連字號，系列代碼與系列＋卡名不算卡號',()=>{
  for(const query of ['IGAS-JP000','igas-jp000','IGASJP000','LB-01','LB01','ME-27','ME27','B1-38','B138','G5-B1','G5B1','BPT-J01','BPTJ01','GB8-003','GB8003','301-051','301051','20PP-JP012','DS14-JPMS1','5DS3-EN024','5DS3EN024','L5DD-ENA24','L5DDENA24','SR05-ENTKN','SR05ENTKN','AOT/S35-E101','AOT/S35E101','AOT/S35-101','AOT/S35-E002S','BTR/W107-E001SSP','BTR/W107E001SSP','2025-FRP01','20TH-JPC00','UA28BT/KJ8-1-001','UA28BT/KJ81001','EX06BT/MHA-2-AP01']){
    assert.equal(isCardNumberQuery(query),true,query);
    assert.ok(cardNumberKeys(query).length,query);
  }
  for(const query of ['IGAS','YSD6','MP01','Pikachu ex','OP05 Nami','BT01 Goku','EB01 Ace'])assert.equal(isCardNumberQuery(query),false,query);
  const seriesIndex=buildSeriesIndex(['SV6a','BETB','S106-TD','M2a','G5','LB'].map((code,i)=>({id:`s${i}`,gameId:'pokemon',officialCode:code})));
  for(const query of ['SV6a 090','BETB EN060','G5 B1','LB 01'])assert.equal(parseSearchQuery(query,{seriesIndex}).name,query,query);
  for(const [query,code] of [['Budew M2a','M2a'],['Budew M2a 001','M2a'],['S106-TD 001','S106-TD']])assert.equal(parseSearchQuery(query,{seriesIndex}).series?.label,code,query);
  assert.deepEqual(cardNumberKeys(['IGAS-JP000']),[]);
  assert.deepEqual(cardNumberKeys('IGAS-JP000 pikachu'),[]);
  assert.deepEqual(cardNumberKeys('PW 1'),['pw','pw1']);
  for(const [stored,query,expected] of [['IMPH-JP030 PSE','IMPH-JP030',true],['PAC1-JP001 SR','pac1jp001',true],['PAC1-JP001 UR 2','PAC1-JP001',true],['PAC1-JP001 UR 2','PAC1-JP001 UR 2',true],['QCCU-JP001','QCCU-JP001 QCSE 2',true],['LB-01','LB 01',true],['PW 1','PW 1',true],['PW 1','PW',false],['IGAS-JP000SP','IGAS-JP000',false],['IGAS-EN000','IGAS-JP000',false],['AOT/S35-E002S','AOT/S35-E002',false],['LB-010','LB-01',false],['B1-38','B-138',false],['LB-01','L-B01',false],['ST1-01','ST10-1',false]])assert.equal(cardNumberPrintingMatches(stored,query),expected,`${stored} / ${query}`);
});
