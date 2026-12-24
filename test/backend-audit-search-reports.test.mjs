import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

// Spawns server.mjs against a mock Supabase on ephemeral ports.
async function withApp(handler,run){
  const mock=createServer(handler),mockPort=await listenOnUsablePort(mock);
  let started;
  try{
    started=await spawnTestServer({env:{SUPABASE_URL:`http://127.0.0.1:${mockPort}`,SUPABASE_SERVICE_KEY:'local-fixture-key'}});
    await run(path=>fetch(`${started.baseUrl}${path}`).then(async response=>({response,body:await response.json()})));
  }finally{
    await started?.stop();
    await closeHttpServer(mock);
  }
}

const card={id:'onepiece-luffy-fixture',canonicalId:'onepiece-luffy-fixture',game:'onepiece',seriesId:'onepiece-op05-jp',officialCardNumber:'OP05-119',rarity:'SEC',nameZh:'魯夫',nameJa:null,nameEn:'Monkey.D.Luffy',nameKo:null,aliases:[],metadata:{}};
const printing=(n,region,imageUrl)=>({id:`p${n}`,cardId:card.id,seriesId:card.seriesId,region,language:region==='JP'?'ja-JP':'en-US',localSetCode:'OP05',localCardNumber:`OP05-11${n}`,rarity:'SEC',imageUrl,imageRightsStatus:'not-provided',source:'onepiece-official',imageRehostRequired:false});
const printings=[printing(1,'JP',null),printing(2,'JP','https://example.test/jp.png'),printing(3,'US',null),printing(4,'US','https://example.test/us.png'),printing(5,'TW','https://example.test/tw.png')];

test('/api/search fields=suggest keeps one printing per card and leaves the default response alone',async()=>{
  const mock=(req,res)=>{
    const url=new URL(req.url,'http://mock'),table=url.pathname.split('/').at(-1),respond=body=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(body))};
    if(table==='tcg_cards'&&url.searchParams.has('or'))return respond([card]);
    if(table==='tcg_printings')return respond(printings);
    return respond([]);
  };
  await withApp(mock,async api=>{
    const full=await api(`/api/search?q=${encodeURIComponent('魯夫')}`);
    const target=full.body.data.find(c=>c.id===card.id);
    assert.equal(target.printings.length,5,'default response keeps every printing');
    const slim=await api(`/api/search?q=${encodeURIComponent('魯夫')}&fields=suggest`);
    const slimCard=slim.body.data.find(c=>c.id===card.id);
    assert.equal(slimCard.printings.length,1);
    assert.equal(slimCard.printings[0].id,'p1');
    assert.deepEqual({...slimCard,printings:null},{...target,printings:null},'other card fields are untouched');
    assert.equal(slim.body.meta.total,full.body.meta.total);
    const tw=await api(`/api/search?q=${encodeURIComponent('魯夫')}&fields=suggest&region=TW`);
    assert.equal(tw.body.data.find(c=>c.id===card.id).printings[0].id,'p5','prefers the current region');
    const again=await api(`/api/search?q=${encodeURIComponent('魯夫')}`);
    assert.equal(again.body.data.find(c=>c.id===card.id).printings.length,5,'suggest responses never poison the search cache');
  });
});

test('/api/reports escapes ilike wildcards in cardName',async()=>{
  const seen=[];
  const mock=(req,res)=>{const url=new URL(req.url,'http://mock');if(url.pathname.endsWith('/reports'))seen.push(url.searchParams.get('card_name'));res.writeHead(200,{'content-type':'application/json'});res.end('[]')};
  await withApp(mock,async api=>{
    const {response}=await api(`/api/reports?cardName=${encodeURIComponent('a%b_c\\d*e')}`);
    assert.equal(response.status,200);
    assert.ok(seen.length>0);
    for(const value of seen)assert.equal(value,'ilike.*a\\%b\\_c\\\\d_e*');
  });
});
