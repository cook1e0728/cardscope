import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

// docs/UA_SECOND_DB_PLAN.md 第 2 段：union-arena 的卡表在第二個 Supabase 專案；其他遊戲、價格、統計照舊在主庫。
const FETCH_BAD_PORTS=new Set([1,7,9,11,13,15,17,19,20,21,22,23,25,37,42,43,53,69,77,79,87,95,101,102,103,104,109,110,111,113,115,117,119,123,135,137,139,143,161,179,389,427,465,512,513,514,515,526,530,531,532,540,548,554,556,563,587,601,636,989,990,993,995,1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,6665,6666,6667,6668,6669,6679,6697,10080]);
async function freePort(){
  for(;;){
    const probe=createServer();
    await new Promise((resolve,reject)=>{probe.once('error',reject);probe.listen(0,'127.0.0.1',resolve)});
    const {port}=probe.address();
    await new Promise(resolve=>probe.close(resolve));
    if(!FETCH_BAD_PORTS.has(port))return port;
  }
}
const listen=async server=>{await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));return 'http://127.0.0.1:'+server.address().port};
const close=server=>server?new Promise(resolve=>server.close(resolve)):null;

const card=(game,id,name)=>({id,canonicalId:id,game,seriesId:`${game}-s1`,officialCardNumber:'001',rarity:'SR',nameZh:null,nameJa:name,nameEn:null,nameKo:null,aliases:[],metadata:{},printings:[{id:1,cardId:id,seriesId:`${game}-s1`,region:'JP',language:'ja-JP',localSetCode:'S1',localCardNumber:'001',rarity:'SR',imageUrl:null,imageRehostRequired:false}],images:[]});
const MAIN_CARD=card('pokemon','pokemon-s1-001','テスト獣'),UA_CARD=card('union-arena','union-arena-ua01bt-001','テスト獣UA'),MAIN_SERIES={id:'pokemon-s1',game:'pokemon',officialCode:'S1',region:'JP',nameJa:'S1'};

// One mock project: records each request as [path, body]; `routes` answers by the last path segment, everything else gets [].
function mockProject(routes={}){
  const requests=[],server=createServer((req,res)=>{
    const url=new URL(req.url,'http://mock');let body='';
    req.on('data',chunk=>body+=chunk);
    req.on('end',()=>{
      const name=url.pathname.split('/').at(-1);requests.push([url.pathname.replace('/rest/v1',''),body]);
      const answer=routes[name]?.(body?JSON.parse(body):null,url.searchParams);
      const [status,value,headers={}]=Array.isArray(answer)&&typeof answer[0]==='number'?answer:[200,answer??[]];
      res.writeHead(status,{'Content-Type':'application/json',...headers});res.end(JSON.stringify(value));
    });
  });
  return {server,requests,paths:()=>requests.map(([path])=>path)};
}

async function withApp(name,{main,second=null,secondUrl=null,env={}},run){
  const keys=['PORT','CATALOG_SYNC_ON_START','CATALOG_WARM_ON_START','CARD_IMAGE_CACHE_ON_START','SUPABASE_URL','SUPABASE_SERVICE_KEY','SUPABASE2_URL','SUPABASE2_SERVICE_KEY','SUPABASE2_TIMEOUT_MS','SECOND_DB_ENABLED'],previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
  let app;
  try{
    Object.assign(process.env,{PORT:String(await freePort()),CATALOG_SYNC_ON_START:'false',CATALOG_WARM_ON_START:'false',CARD_IMAGE_CACHE_ON_START:'false',SUPABASE_URL:await listen(main.server),SUPABASE_SERVICE_KEY:'main-key',SUPABASE2_TIMEOUT_MS:'1500'});
    if(second)process.env.SUPABASE2_URL=await listen(second.server);else if(secondUrl)process.env.SUPABASE2_URL=secondUrl;else delete process.env.SUPABASE2_URL;
    if(second||secondUrl)process.env.SUPABASE2_SERVICE_KEY='second-key';else delete process.env.SUPABASE2_SERVICE_KEY;
    delete process.env.SECOND_DB_ENABLED;Object.assign(process.env,env);
    ({server:app}=await import('../server.mjs?second-db-'+name));
    if(!app.listening)await new Promise(resolve=>app.once('listening',resolve));
    const base='http://127.0.0.1:'+app.address().port;
    return await run(path=>fetch(base+path).then(async response=>{const text=await response.text();let body=null;try{body=JSON.parse(text)}catch{}return {status:response.status,body,text,cache:response.headers.get('cache-control')}}));
  }finally{
    for(const key of keys){if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key]}
    if(app?.listening)await new Promise(resolve=>app.close(resolve));
    await close(main.server);await close(second?.server);
  }
}

const ranked=cards=>()=>({matchedBy:'name',matchCount:cards.length,groupCount:cards.length,cards:cards.map(c=>({...c,hit:true}))});
const detail=cards=>body=>({cards:cards.filter(c=>c.id===body.p_id),series:[],games:[]});

test('without SUPABASE2_* nothing changes: UA is not a game, UA ids are not found, nothing is asked of a second project',async()=>{
  const main=mockProject({search_cards_ranked:ranked([MAIN_CARD]),get_card_detail:detail([MAIN_CARD])});
  await withApp('off',{main},async get=>{
    const uaOff=await get('/api/cards?game=union-arena');
    assert.equal(uaOff.status,503,'union-arena reports 503 unavailable when the second project is not configured');
    assert.equal(uaOff.body.error,'此遊戲資料暫時無法連線');
    assert.equal((await get('/api/cards?game=no-such-game')).status,400,'unknown games still return 400');
    const search=await get('/api/search?q=テスト獣');
    assert.deepEqual(search.body.data.map(c=>c.id),[MAIN_CARD.id]);
    assert.equal((await get('/api/cards/'+UA_CARD.id)).status,404);
    assert.ok(!main.requests.some(([path,body])=>path==='/rpc/get_card_detail'&&body.includes('union-arena')),'a UA id is never looked up in the main project');
    const health=await get('/api/catalog/health');
    assert.equal(health.body.data.secondStorage,undefined);
  });
});

test('a UA game page, card and series go only to the second project; other games and prices stay on the main one',async()=>{
  const main=mockProject({browse_cards_page:()=>({total:1,cards:[MAIN_CARD]}),tcg_series:()=>[MAIN_SERIES]});
  const second=mockProject({browse_cards_page:()=>({total:1,cards:[UA_CARD]}),get_card_detail:detail([UA_CARD]),tcg_games:()=>[{id:'union-arena',nameEn:'UNION ARENA'}],tcg_series:(_,query)=>query.get('select').startsWith('id,game_id')?[{id:'union-arena-s1',game_id:'union-arena',region:'JP',official_code:'UA01BT'}]:[{id:'union-arena-s1',game:'union-arena',officialCode:'UA01BT',region:'JP',nameJa:'UA 1 弾'}],sitemap_card_groups:()=>[[UA_CARD.id,'union-arena',null]],db_size_report:()=>({databaseBytes:12*1024*1024,tables:[]})});
  await withApp('on',{main,second},async get=>{
    const ua=await get('/api/cards?game=union-arena&limit=10');
    assert.equal(ua.status,200);assert.deepEqual(ua.body.data.map(c=>c.id),[UA_CARD.id]);
    const pokemon=await get('/api/cards?game=pokemon&limit=10');
    assert.deepEqual(pokemon.body.data.map(c=>c.id),[MAIN_CARD.id]);
    assert.equal(main.requests.filter(([path,body])=>path==='/rpc/browse_cards_page'&&body.includes('union-arena')).length,0);
    assert.equal(second.requests.filter(([path,body])=>path==='/rpc/browse_cards_page'&&body.includes('pokemon')).length,0);
    const detailResponse=await get('/api/cards/'+UA_CARD.id);
    assert.equal(detailResponse.status,200);assert.equal(detailResponse.body.data.id,UA_CARD.id);
    assert.ok(second.paths().includes('/rpc/get_card_detail'));
    assert.ok(!second.paths().some(path=>/^\/(rpc\/)?(price_|jp_buyback|exchange_rates|reports|page_stats|card_hot)/.test(path)),'prices and stats never go to the second project');
    const catalog=await get('/api/catalog');
    assert.ok(catalog.body.data.series.some(s=>s.id==='union-arena-s1'),'second-project series join the catalog');
    assert.ok(catalog.body.data.series.some(s=>s.id==='pokemon-s1'),'main series are still there');
    const health=await get('/api/catalog/health');
    assert.equal(health.body.data.secondStorage.status,'ok');
    const sitemapSeries=await get('/sitemaps/series.xml');
    assert.match(sitemapSeries.text,/series=union-arena-s1/,'second-project series are in the sitemap');
    assert.ok(second.paths().includes('/rpc/sitemap_card_groups'),'second-project cards are grouped for the sitemap too');
  });
});

test('search: a full main page never asks the second project; a short one is filled from it after the main hits',async()=>{
  const many=Array.from({length:40},(_,i)=>card('pokemon',`pokemon-s1-${String(i).padStart(3,'0')}`,`テスト獣${i}`));
  let mainCards=many;
  let mainTotal=41;
  const main=mockProject({search_cards_ranked:()=>({...ranked(mainCards)(),groupCount:mainTotal??mainCards.length})});
  const second=mockProject({search_cards_ranked:ranked([UA_CARD])});
  await withApp('search',{main,second},async get=>{
    const full=await get('/api/search?q=テスト獣');
    assert.equal(full.body.data.length,40);
    assert.equal(second.paths().filter(path=>path==='/rpc/search_cards_ranked').length,0,'a full main page with more behind it costs nothing extra');
    // The main matches end exactly on this page: the second project may still have more, so it is asked for its count only (hasMore stays true).
    mainCards=many.slice(0,40);mainTotal=40;
    const exact=await get('/api/search?q=テスト獣y');
    assert.equal(exact.body.data.length,40);assert.equal(exact.body.meta.total,41);assert.equal(exact.body.meta.hasMore,true);
    assert.equal(JSON.parse(second.requests.find(([path])=>path==='/rpc/search_cards_ranked')[1]).p_limit,1,'a probe, not a page');
    mainTotal=null;
    mainCards=[MAIN_CARD];
    const short=await get('/api/search?q=テスト獣x');
    assert.deepEqual(short.body.data.map(c=>c.id),[MAIN_CARD.id,UA_CARD.id],'main first, then the second project');
    assert.equal(short.body.meta.total,2);
    const sent=JSON.parse(second.requests.filter(([path])=>path==='/rpc/search_cards_ranked').at(-1)[1]);
    assert.equal(sent.p_offset,0);assert.equal(sent.p_limit,39,'asks only for the rest of the page');
  });
});

test('a failing or unreachable second project only blanks UA: search, catalog and other games keep working',async()=>{
  for(const [label,second,secondUrl] of [['error',mockProject({search_cards_ranked:()=>[500,{message:'boom'}],browse_cards_page:()=>[500,{message:'boom'}],tcg_games:()=>[500,{message:'boom'}],tcg_series:()=>[500,{message:'boom'}],db_size_report:()=>[500,{message:'boom'}]}),null],['down',null,'http://127.0.0.1:9']]){
    const main=mockProject({search_cards_ranked:ranked([MAIN_CARD]),browse_cards_page:()=>({total:1,cards:[MAIN_CARD]}),tcg_series:()=>[MAIN_SERIES]});
    await withApp('fail-'+label,{main,second,secondUrl},async get=>{
      const search=await get('/api/search?q=テスト獣');
      assert.equal(search.status,200);assert.deepEqual(search.body.data.map(c=>c.id),[MAIN_CARD.id]);
      assert.deepEqual((await get('/api/cards?game=pokemon')).body.data.map(c=>c.id),[MAIN_CARD.id]);
      const catalog=await get('/api/catalog');
      assert.equal(catalog.status,200);assert.deepEqual(catalog.body.data.series.map(s=>s.id),['pokemon-s1']);
      const ua=await get('/api/cards?game=union-arena');
      assert.ok(ua.status!==200||ua.body.data.length===0,'UA is blank or reports the failure');
      const health=await get('/api/catalog/health');
      assert.equal(health.body.data.secondStorage.status,'unknown');
    });
  }
});

test('a search with no hit anywhere can take its typo suggestion from the second project',async()=>{
  const none=()=>({matchedBy:null,matchCount:0,groupCount:0,cards:[]});
  const main=mockProject({search_cards_ranked:none,search_name_suggestion:()=>null});
  const second=mockProject({search_cards_ranked:none,search_name_suggestion:()=>'テスト獣UA'});
  await withApp('suggest',{main,second},async get=>{
    const result=await get('/api/search?q=テスト獣UB');
    assert.equal(result.body.data.length,0);
    assert.equal(result.body.meta.suggestion?.q,'テスト獣UA');
  });
});

test('market events include second-project release dates; a failing second project only drops those',async()=>{
  const soon=new Date(Date.now()+5*86400000).toISOString().slice(0,10);
  const row=(game,name,host)=>({game_id:game,region:'JP',release_date:soon,name_ja:name,source_url:`https://${host}/x`});
  const events=query=>query.get('select').startsWith('game_id,region,release_date');
  const main=mockProject({tcg_series:(_,query)=>events(query)?[row('pokemon','テスト弾','www.pokemon-card.com')]:[]});
  const second=mockProject({tcg_series:(_,query)=>events(query)?[row('union-arena','UA テスト','www.unionarena-tcg.com')]:[]});
  await withApp('events',{main,second},async get=>{
    const body=(await get('/api/market-events')).body;
    assert.ok(body.data.some(e=>e.game==='union-arena'&&e.source==='UNION ARENA 官網'),'UA release from the second project');
    assert.ok(body.data.some(e=>e.game==='pokemon'));
  });
  const main2=mockProject({tcg_series:(_,query)=>events(query)?[row('pokemon','テスト弾','www.pokemon-card.com')]:[]});
  await withApp('events-down',{main:main2,secondUrl:'http://127.0.0.1:9'},async get=>{
    const body=(await get('/api/market-events')).body;
    assert.ok(!body.data.some(e=>e.game==='union-arena'));
    assert.ok(body.data.some(e=>e.game==='pokemon'),'main events survive');
  });
});

// docs/YUGIOH_TO_IP2_PLAN.md：遊戲王也在第二庫，主庫 RPC／讀取寫死主庫的地方要補上第二庫。
const YGO_CARD=card('yugioh','yugioh-ygoprodeck-1','ブルーアイズ');
const YGO_SERIES_ROW={id:'yugioh-ygoprodeck-lob',official_code:'LOB',name_zh:null,name_ja:null,name_en:'Legend of Blue Eyes'};

test('yugioh routing: the game and its ids are second-project; the base game list has it only when the second project is configured',async()=>{
  const { BASE_CATALOG_GAME_IDS, SECOND_DB_GAMES, dbForGame, dbForId, createSupabaseClient, ip2Db }=await import('../providers/supabase-client.mjs');
  assert.equal(dbForGame('yugioh'),'ip2');assert.equal(dbForGame('pokemon'),'main');
  assert.equal(dbForId('yugioh-ygoprodeck-1'),'ip2');assert.equal(dbForId('yugioh-neuron-x'),'ip2');assert.equal(dbForId('pokemon-yugioh-1'),'main');
  assert.ok(SECOND_DB_GAMES.has('yugioh')&&SECOND_DB_GAMES.has('union-arena'));
  assert.ok(!BASE_CATALOG_GAME_IDS.includes('yugioh'));
  const without=createSupabaseClient({env:{SUPABASE_URL:'https://m',SUPABASE_SERVICE_KEY:'k'}}),withSecond=createSupabaseClient({env:{SUPABASE_URL:'https://m',SUPABASE_SERVICE_KEY:'k',SUPABASE2_URL:'https://s',SUPABASE2_SERVICE_KEY:'k2'}});
  assert.ok(!without.catalogGameIds().has('yugioh'));assert.ok(withSecond.catalogGameIds().has('yugioh'));
  // ip2Db binds data tables to the second project; main-only paths (sync runs, hot cards) stay on main.
  const seen=[],bound=ip2Db(async(path,options={})=>{seen.push([path,options.db??null]);return null});
  await bound('/tcg_cards?limit=1');await bound('/rpc/browse_keys_stale',{method:'POST'});await bound('/catalog_sync_runs?limit=1',{method:'POST'});await bound('/rpc/card_hot_top_ids');
  assert.deepEqual(seen,[['/tcg_cards?limit=1','ip2'],['/rpc/browse_keys_stale','ip2'],['/catalog_sync_runs?limit=1',null],['/rpc/card_hot_top_ids',null]]);
});

test('hot cards: ranked ids come from the main project and each card is read from the project its id belongs to (old card_hot_top while the id function is missing; a down second project only drops its cards)',async()=>{
  const askedMain=[],askedSecond=[];
  const mainCard={id:MAIN_CARD.id,name_zh:null,name_ja:'テスト獣',name_en:null,official_card_number:'001',game_id:'pokemon',series_id:'pokemon-s1'};
  const mainRoutes={
    card_hot_top_ids:()=>[{card_id:YGO_CARD.id},{card_id:MAIN_CARD.id}],
    tcg_cards:(_,q)=>{askedMain.push(q.get('id'));return [mainCard]},
    tcg_printings:()=>[{card_id:MAIN_CARD.id,local_card_number:'S1-001',image_url:'https://img.example/main.png'}],
    tcg_series:()=>[{id:'pokemon-s1',official_code:'S1',name_zh:null,name_ja:'S1 弾',name_en:null}]
  };
  const main=mockProject(mainRoutes);
  const second=mockProject({
    tcg_cards:(_,q)=>{askedSecond.push(q.get('id'));return [{id:YGO_CARD.id,name_zh:'青眼白龍',name_ja:null,name_en:'Blue-Eyes White Dragon',official_card_number:'89631139',game_id:'yugioh',series_id:YGO_SERIES_ROW.id}]},
    tcg_printings:()=>[{card_id:YGO_CARD.id,local_card_number:'LOB-EN001',image_url:null}],
    card_images:()=>[{card_id:YGO_CARD.id,image_url:'https://img.example/ygo.jpg'}],
    tcg_series:()=>[YGO_SERIES_ROW]
  });
  await withApp('hot',{main,second},async get=>{
    const body=(await get('/api/hot-cards')).body;
    assert.deepEqual(body.data.map(r=>[r.cardId,r.name,r.cardNumber,r.seriesCode,r.imageUrl,r.game]),[
      [YGO_CARD.id,'青眼白龍','LOB-EN001','LOB','https://img.example/ygo.jpg','yugioh'],
      [MAIN_CARD.id,'テスト獣','S1-001','S1','https://img.example/main.png','pokemon']
    ],'ranking order kept; a card without a printing image uses card_images');
    assert.ok(askedMain[0].includes(MAIN_CARD.id)&&!askedMain[0].includes('yugioh'),'the main project is only asked for its own ids');
    assert.ok(askedSecond[0].includes(YGO_CARD.id)&&!askedSecond[0].includes('pokemon'),'the second project is only asked for its own ids');
    assert.ok(!main.paths().includes('/rpc/card_hot_top'));
  });
  const old=mockProject({card_hot_top_ids:()=>[404,{code:'PGRST202',message:'not found'}],card_hot_top:()=>[{card_id:MAIN_CARD.id,name_ja:'テスト獣',game:'pokemon'}]});
  await withApp('hot-old',{main:old,second:mockProject()},async get=>{
    assert.deepEqual((await get('/api/hot-cards')).body.data.map(r=>r.cardId),[MAIN_CARD.id],'falls back to card_hot_top');
  });
  const downMain=mockProject(mainRoutes);
  await withApp('hot-down',{main:downMain,secondUrl:'http://127.0.0.1:9'},async get=>{
    const response=await get('/api/hot-cards');
    assert.equal(response.status,200);assert.deepEqual(response.body.data.map(r=>r.cardId),[MAIN_CARD.id]);
    assert.equal(response.cache,'no-store','a list missing the second project cards is not cacheable');
    await get('/api/hot-cards');
    assert.equal(downMain.paths().filter(path=>path==='/rpc/card_hot_top_ids').length,2,'and it is not kept in the snapshot cache either');
  });
});

test('health: the second project snapshot is merged (its games win, totals are recomputed); a failing second project keeps the main snapshot',async()=>{
  const snapshot=(games,totalCards,orphan)=>({source:'supabase-health-snapshot-v2',totalCards,totalPrintings:totalCards*2,games,orphans:{cardsWithoutCanonical:orphan}});
  const game=cards=>({cards,totalPrintings:cards*2});
  const mainSnapshot=snapshot({pokemon:game(10),yugioh:game(5)},15,1);
  const main=mockProject({catalog_health_snapshot_v2:()=>mainSnapshot});
  const second=mockProject({catalog_health_snapshot_v2:()=>snapshot({yugioh:game(3),'union-arena':game(2),pokemon:game(99)},5,2)});
  await withApp('health-merge',{main,second},async get=>{
    const data=(await get('/api/catalog/health')).body.data;
    assert.equal(data.games.yugioh.cards,3,'the second project owns yugioh');
    assert.equal(data.games.pokemon.cards,10,'a second-project row for a main game is ignored');
    assert.equal(data.games['union-arena'].cards,2);
    assert.equal(data.totalCards,15);assert.equal(data.totalPrintings,30);
    assert.equal(data.orphans.cardsWithoutCanonical,3);
  });
  const failing=mockProject({catalog_health_snapshot_v2:()=>[500,{message:'boom'}],catalog_health_snapshot:()=>[500,{message:'boom'}]});
  const downMain=mockProject({catalog_health_snapshot_v2:()=>mainSnapshot});
  await withApp('health-second-down',{main:downMain,second:failing},async get=>{
    const data=(await get('/api/catalog/health')).body.data;
    assert.equal(data.games.yugioh.cards,5);assert.equal(data.totalCards,15);
    assert.equal(data.cache.status,'partial');
    await get('/api/catalog/health');
    assert.equal(downMain.paths().filter(path=>path==='/rpc/catalog_health_snapshot_v2').length,2,'a main-only snapshot is not cached');
  });
});

test('products: the second project products join the feed; a failing second project keeps the main products',async()=>{
  const product=(id,game,name)=>({id,game,seriesId:`${game}-s`,officialCode:id.toUpperCase(),productType:'系列',nameZh:null,nameJa:null,name,nameKo:null,region:'US',language:'en-US',releaseDate:'2002-03-08',imageUrl:null,imageKind:'sealed-product',source:'test',sourceUrl:'https://example.test',metadata:{cardsCount:3}});
  const main=mockProject({tcg_products:()=>[product('pk-1','pokemon','Main Set')]});
  const second=mockProject({tcg_products:()=>[product('ygo-1','yugioh','Legend of Blue Eyes')]});
  await withApp('products',{main,second},async get=>{
    const body=(await get('/api/products')).body;
    assert.ok(body.data.some(p=>p.game==='yugioh'&&p.name==='Legend of Blue Eyes'),'second-project product is in the feed');
    assert.ok(body.data.some(p=>p.game==='pokemon'&&p.name==='Main Set'));
  });
  await withApp('products-down',{main:mockProject({tcg_products:()=>[product('pk-1','pokemon','Main Set')]}),secondUrl:'http://127.0.0.1:9'},async get=>{
    const response=await get('/api/products');
    assert.equal(response.status,200);assert.ok(response.body.data.some(p=>p.name==='Main Set'));
    assert.equal(response.cache,'no-store','a feed missing the second project products is not cacheable');
  });
});

test('rarity-only search also asks the second project; a second project without the function only adds nothing',async()=>{
  const none=()=>({matchedBy:null,matchCount:0,groupCount:0,cards:[]});
  const main=mockProject({search_cards_by_rarity:ranked([MAIN_CARD])});
  const second=mockProject({search_cards_by_rarity:ranked([YGO_CARD])});
  await withApp('rarity-only',{main,second},async get=>{
    const result=await get('/api/search?q=SR');
    assert.equal(result.status,200);assert.deepEqual(result.body.data.map(c=>c.id),[MAIN_CARD.id,YGO_CARD.id],'main first, then the second project');
    assert.ok(second.paths().includes('/rpc/search_cards_by_rarity'));
  });
  // The second project has no search_cards_by_rarity yet (404): main results stay, and main keeps asking its own function.
  const missing=mockProject({search_cards_by_rarity:()=>[404,{code:'PGRST202',message:'not found'}]});
  const main2=mockProject({search_cards_by_rarity:ranked([MAIN_CARD]),search_cards_ranked:none});
  await withApp('rarity-only-missing',{main:main2,second:missing},async get=>{
    for(const q of ['SR','SR 日版']){const result=await get('/api/search?q='+encodeURIComponent(q));assert.equal(result.status,200);assert.deepEqual(result.body.data.map(c=>c.id),[MAIN_CARD.id])}
    assert.equal(main2.paths().filter(path=>path==='/rpc/search_cards_by_rarity').length,2,'a missing function in the second project does not switch off the main one');
  });
});

test('image status reads the second project tables',async()=>{
  const main=mockProject({tcg_cards:()=>Array.from({length:99},(_,i)=>({id:`main-${i}`})),card_images:()=>Array.from({length:99},(_,i)=>({card_id:`main-${i}`}))});
  // The counts come from content-range (count=exact with limit=1), not from paging through the tables.
  const second=mockProject({tcg_cards:(_,q)=>[200,[{id:'yugioh-ygoprodeck-1'}],{'Content-Range':'0-0/3'}],card_images:()=>[200,[{card_id:'yugioh-ygoprodeck-1'}],{'Content-Range':'0-0/2'}]});
  await withApp('image-status',{main,second},async get=>{
    assert.deepEqual((await get('/api/catalog/image-status')).body.data,{total:3,cached:2,missing:1});
    assert.ok(!main.paths().includes('/tcg_cards'),'the main project is not asked');
    assert.deepEqual(second.requests.map(([path])=>path),['/tcg_cards','/card_images']);
  });
});

test('coverage series baseline also reads the second project series',async()=>{
  const selects=[];
  // During the observation window yugioh series exist in both projects, and UNION ARENA is not in the baseline registry: neither may break the baselines.
  const yugiohSeries={id:'yugioh-ygoprodeck-lob',gameId:'yugioh',region:'US',language:'en-US',providerId:'LOB',sourceUrl:null,updatedAt:null,metadata:{}};
  const main=mockProject({tcg_series:()=>[MAIN_SERIES,yugiohSeries]});
  const second=mockProject({tcg_series:(_,q)=>{selects.push(q.get('select'));return [yugiohSeries,{...yugiohSeries,id:'union-arena-s1',gameId:'union-arena',providerId:'UA01'}]},tcg_cards:(_,q)=>q.get('game_id')==='eq.yugioh'?[{id:YGO_CARD.id,game:'yugioh',nameJa:'ブルーアイズ',providerId:'1'}]:[]});
  await withApp('coverage-series',{main,second},async get=>{
    const data=(await get('/api/catalog/coverage')).body.data;
    assert.ok(selects.some(select=>select?.startsWith('id,gameId:game_id')),'the second project is asked for the coverage series');
    assert.equal(data.games.yugioh.cards,1,'yugioh cards are counted from the second project');
    assert.equal(data.errors.baselines,null,'union-arena and the duplicated yugioh series do not break the baselines');
  });
});

test('SECOND_DB_ENABLED=false switches the second project off even with its keys present',async()=>{
  const main=mockProject({search_cards_ranked:ranked([MAIN_CARD]),browse_cards_page:()=>({total:1,cards:[MAIN_CARD]}),tcg_series:()=>[MAIN_SERIES]});
  const second=mockProject({search_cards_ranked:ranked([YGO_CARD]),tcg_series:()=>[{id:'yugioh-ygoprodeck-lob',game:'yugioh',region:'US'}]});
  await withApp('flag-off',{main,second,env:{SECOND_DB_ENABLED:'false'}},async get=>{
    assert.equal((await get('/api/cards?game=yugioh')).status,503);
    assert.deepEqual((await get('/api/search?q=テスト獣')).body.data.map(c=>c.id),[MAIN_CARD.id]);
    assert.ok(!(await get('/api/catalog')).body.data.games.some(g=>g.id==='yugioh'),'the fallback catalog does not list yugioh either');
    assert.equal((await get('/api/catalog/image-status')).status,503);
    assert.equal(second.requests.length,0,'nothing is asked of the second project');
  });
});

test('search during the observation window: a card in both projects is listed once, a short second answer is not cached, a page that ends exactly on the main matches still reports the second project',async()=>{
  const searches=project=>project.paths().filter(path=>path==='/rpc/search_cards_ranked').length;
  const dup=mockProject({search_cards_ranked:ranked([MAIN_CARD,YGO_CARD])});
  await withApp('search-dup',{main:dup,second:mockProject({search_cards_ranked:ranked([YGO_CARD])})},async get=>{
    const result=await get('/api/search?q=テスト獣');
    assert.deepEqual(result.body.data.map(c=>c.id),[MAIN_CARD.id,YGO_CARD.id]);assert.equal(result.body.meta.total,2,'not counted twice');
  });
  const okMain=mockProject({search_cards_ranked:ranked([MAIN_CARD])});
  await withApp('search-cached',{main:okMain,second:mockProject({search_cards_ranked:ranked([YGO_CARD])})},async get=>{
    await get('/api/search?q=テスト獣');const first=searches(okMain);await get('/api/search?q=テスト獣');
    assert.equal(searches(okMain),first,'a complete answer is served from the search cache');
  });
  const downMain=mockProject({search_cards_ranked:ranked([MAIN_CARD])});
  await withApp('search-partial',{main:downMain,secondUrl:'http://127.0.0.1:9'},async get=>{
    const first=await get('/api/search?q=テスト獣');
    assert.deepEqual(first.body.data.map(c=>c.id),[MAIN_CARD.id]);assert.equal(first.cache,'no-store');
    const asked=searches(downMain);await get('/api/search?q=テスト獣');
    assert.ok(searches(downMain)>asked,'a main-only answer is not remembered');
  });
});
