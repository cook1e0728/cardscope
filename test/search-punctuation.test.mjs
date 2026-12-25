// 名稱帶標點、英文卡號：資料庫比對的是原樣，查詢詞不能先把標點刪掉（server.mjs 與 Worker 共用 searchQueryTerms）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { searchQueryTerms } from '../providers/catalog-core.mjs';
import { postgrestPattern } from '../providers/search-query.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

const card=(id,nameEn,officialCardNumber,extra={})=>({id,canonicalId:id,game:'weiss-schwarz',seriesId:'s',officialCardNumber,rarity:'PR',nameZh:null,nameJa:null,nameEn,nameKo:null,aliases:[],metadata:{},printings:[{id:`p-${id}`,cardId:id,seriesId:'s',region:'US',language:'en-US',localCardNumber:officialCardNumber,rarity:'PR',imageUrl:null}],...extra});
const CARDS=[
  card('eren','Warring Front Lines, Eren','AOT/S35-PE01'),
  card('chimi','Chimi Armin','AOT/S35-101'),
  card('mime','Mr. Mime','22'),
  card('chopper','Tony Tony.Chopper (Parallel)','OP01-015'),
  card('oden','Kouzuki Oden','OP01-031',{nameZh:'光月御田(異圖卡)'}),
  card('duck-a',"Farfetch'd",'27'),
  card('duck-b','Farfetch’d','126'),
  card('percent','100% Luck_y','X-1'),
  card('null','Type: Null','125'),
  card('cc','C.C.','CGH-2-002'),
  card('piccolo','King Piccolo','FB06-095'),
  card('kid','Eustass"Captain"Kid','OP01-051')
];
// 與資料庫相同的比對：search_names（名稱＋卡號）like 樣式，\ 是跳脫字元。
const like=pattern=>new RegExp(`^${pattern.replace(/\\([\s\S])|%|_|[^\\%_]/g,(match,escaped)=>escaped?`\\u{${escaped.codePointAt(0).toString(16)}}`:match==='%'?'[\\s\\S]*':match==='_'?'[\\s\\S]':[...match].map(char=>`\\u{${char.codePointAt(0).toString(16)}}`).join(''))}$`,'iu');
const searchNames=item=>[item.nameZh,item.nameJa,item.nameEn,item.nameKo,item.officialCardNumber].map(value=>value||'').join('\u0001');
const ranked=body=>{const cards=CARDS.filter(item=>body.p_patterns.some(pattern=>like(pattern).test(searchNames(item)))).map(item=>({...item,hit:true}));return {matchedBy:cards.length?'name':null,matchedSeries:0,matchCount:cards.length,groupCount:cards.length,cards}};

const CASES=[
  ['Warring Front Lines, Eren',['eren']],
  ['AOT/S35-E101',['chimi']],
  ['aot/s35 e101',['chimi']],
  ['S35-E101',['chimi']],
  ['AOT/S35-101',['chimi']],
  ['AOT/S35-PE01',['eren']],
  ['Mr. Mime',['mime']],
  ['Tony Tony.Chopper (Parallel)',['chopper']],
  ['光月御田(異圖卡)',['oden']],
  ["Farfetch'd",['duck-a','duck-b']],
  ['Farfetch’d',['duck-a','duck-b']],
  ['100% Luck_y',['percent']],
  ['Type: Null',['null']],
  ['C.C.',['cc']],
  ['(Piccolo),',['piccolo']],
  ['Eustass"Captain"Kid',['kid']]
];
const EMPTY_RPC={'/rpc/search_fold_names':[],'/rpc/search_name_suggestion':null};
const answer=(path,body,rankedOk=true)=>path==='/rpc/search_cards_ranked'?(rankedOk?[ranked(body)]:[{message:'down'},500]):[path in EMPTY_RPC?EMPTY_RPC[path]:[]];

async function viaWorker(run,rankedOk=true){
  const paths=[],env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_KEY:'fixture'};
  const fetchFn=async(url,options={})=>{const target=new URL(url),path=target.pathname.replace('/rest/v1','');paths.push(decodeURIComponent(target.search.replaceAll('+',' ')));const [payload,status=200]=answer(path,options.body?JSON.parse(options.body):null,rankedOk);return new Response(JSON.stringify(payload),{status,headers:{'content-type':'application/json'}})};
  const api=createReadApi({env,fetchFn,edgeCache:null});
  return run(async q=>{const url=new URL(`https://x.test/api/search?q=${encodeURIComponent(q)}`);return (await api.handle('search',new Request(url),url,{waitUntil(){}},env)).json()},paths);
}
async function viaServer(run,rankedOk=true){
  const paths=[],mock=createServer((req,res)=>{const url=new URL(req.url,'http://mock'),chunks=[];req.on('data',chunk=>chunks.push(chunk));req.on('end',()=>{paths.push(decodeURIComponent(url.search.replaceAll('+',' ')));const text=Buffer.concat(chunks).toString('utf8'),[payload,status=200]=answer(url.pathname.replace('/rest/v1',''),text?JSON.parse(text):null,rankedOk);res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(payload))})});
  const port=await listenOnUsablePort(mock);let started;
  try{
    started=await spawnTestServer({label:'search-punctuation server',env:{SUPABASE_URL:`http://127.0.0.1:${port}`,SUPABASE_SERVICE_KEY:'local-fixture-key',SEARCH_HEDGE_MS:'0'}});
    return await run(async q=>(await fetch(`${started.baseUrl}/api/search?q=${encodeURIComponent(q)}`)).json(),paths);
  }finally{await started?.stop();await closeHttpServer(mock)}
}

for(const [label,via] of [['Worker',viaWorker],['server.mjs',viaServer]]){
  test(`${label}：用完整名稱（逗號、句點、括號、撇號、冒號、%）或英文卡號都找得到那張卡`,async()=>{
    await via(async search=>{for(const [q,ids] of CASES){const body=await search(q);assert.deepEqual(body.data.map(item=>item.id).sort(),ids,q);assert.equal(body.meta.total,ids.length,q)}});
  });
  test(`${label}：RPC 失敗改用 PostgREST 篩選時，標點不會打斷篩選語法`,async()=>{
    await via(async(search,paths)=>{
      await search('Warring Front Lines, Eren (Parallel)');
      const filter=paths.find(path=>path.includes('name_en.ilike.'));
      assert.ok(filter?.includes('name_en.ilike.*Warring Front Lines_ Eren _Parallel_*'),filter);
      assert.ok(!/ilike\.\*[^*]*[(),][^*]*\*/.test(filter),filter);
    },false);
  });
}

test('沒有標點的查詢詞與展開不變；原本的查詢詞排第一，原樣接在後面',()=>{
  for(const [q,terms] of [['皮卡丘',['皮卡丘','Pikachu']],['SV6a 090',['SV6a 090','SV6a-090']],['OP17-118',['OP17-118']],['AOT/S35-PE01',['AOT/S35-PE01']],['皮卡丘,',['皮卡丘','皮卡丘,']],['Mr. Mime',['Mr Mime','Mr. Mime']],['AOT/S35-TE01R',['AOT/S35-TE01R','AOT/S35-T01R']]])assert.deepEqual(searchQueryTerms(q),terms);
});

test('縮寫卡名只比對原樣，不用去掉句點的兩個字母；其他短詞照舊',()=>{
  assert.deepEqual(searchQueryTerms('C.C.'),['C.C.']);
  assert.deepEqual(searchQueryTerms('ex.'),['ex','ex.']);
  assert.deepEqual(searchQueryTerms('(小智)'),['小智','(小智)']);
});

test('postgrestPattern 把語法與萬用字元換成單字元萬用字',()=>{
  assert.equal(postgrestPattern('Lines, Eren (A.B) 100%_*\\'),'*Lines_ Eren _A_B_ 100____*');
});

test('Worker：搜尋邊緣快取換用 search-v3，不讀部署前的舊 0 筆快取',async()=>{
  const keys=[],edgeCache={async match(req){keys.push(`match:${req.url}`);return null},async put(req){keys.push(`put:${req.url}`)}};
  const env={SUPABASE_URL:'https://db.test',SUPABASE_SERVICE_KEY:'fixture'};
  const fetchFn=async(url,options={})=>{const target=new URL(url),path=target.pathname.replace('/rest/v1',''),[payload,status=200]=answer(path,options.body?JSON.parse(options.body):null,true);return new Response(JSON.stringify(payload),{status,headers:{'content-type':'application/json'}})};
  const api=createReadApi({env,fetchFn,edgeCache});
  const url=new URL('https://x.test/api/search?q=Warring+Front+Lines%2C+Eren');
  await api.handle('search',new Request(url),url,{waitUntil(){}},env);
  assert.ok(keys.some(key=>key.startsWith('match:')&&key.includes('/search-v3/api/search')),keys.join('\n'));
  assert.ok(keys.some(key=>key.startsWith('put:')&&key.includes('/search-v3/api/search')),keys.join('\n'));
});
