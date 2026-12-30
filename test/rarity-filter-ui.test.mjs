import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const source=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match=>match[1]).join('\n').split('async function init()')[0];
const rankings=JSON.parse(await readFile(new URL('../data/rarity-rankings.json',import.meta.url),'utf8'));

function harness(responses){
  const nodes=new Map(),requests=[];
  const node=(id='')=>{
    if(id&&nodes.has(id))return nodes.get(id);
    const value={id,value:'all',innerHTML:'',textContent:'',style:{},dataset:{},classList:{add(){},remove(){}},disabled:false,scrollIntoView(){}};
    if(id)nodes.set(id,value);return value;
  };
  for(const id of ['browseRegion','rarityFilter','priceFilter','cardSort','notice','loadMore','cards','filterSummary','cardsTitle','cardsMeta','selectedProduct'])node(id);
  const document={getElementById:id=>nodes.get(id)||null,createElement:()=>node(),querySelector:()=>null,querySelectorAll:()=>[]};
  const fetch=async url=>{requests.push(String(url));return responses.shift()||{ok:true,json:async()=>({data:[],meta:{hasMore:false}})}};
  const context=vm.createContext({document,window:{},console,fetch,URL,URLSearchParams,location:{origin:'http://localhost'}});
  context.window=context;
  vm.runInContext(source,context);
  return {run:code=>vm.runInContext(code,context),node,requests};
}

test('SP aliases collapse into one canonical option and remain available after filtering',async()=>{
  const responses=[
    {ok:true,json:async()=>({data:[{id:'sp',game:'onepiece',rarity:'SP CARD',officialCardNumber:'OP-1'},{id:'sec',game:'onepiece',rarity:'SEC',officialCardNumber:'OP-2'}],meta:{hasMore:false,total:2,facets:{rarity:{'SP CARD':1,'SP卡':1,SEC:1}}}})},
    {ok:true,json:async()=>({data:[{id:'sp',game:'onepiece',rarity:'SP CARD',officialCardNumber:'OP-1'}],meta:{hasMore:false,total:1,facets:{rarity:{'SP CARD':1}}}})},
    {ok:true,json:async()=>({data:[{id:'sec',game:'onepiece',rarity:'SEC',officialCardNumber:'OP-2'}],meta:{hasMore:false,total:1,facets:{rarity:{SEC:1}}}})}
  ];
  const h=harness(responses);
  h.run(`rarityRankings=${JSON.stringify(rankings)};game='onepiece';C={games:[{id:'onepiece',nameZh:'航海王'}],cards:[]};browse={rows:[],offset:0,seriesId:'',product:null,hasMore:false,loading:false,total:0,facets:null};cardFilters={rarity:'all',price:'all',sort:'number-asc'}`);
  await h.run('loadCardsPage(true)');
  assert.match(h.node('rarityFilter').innerHTML,/value="SP"/);
  assert.doesNotMatch(h.node('rarityFilter').innerHTML,/value="SP CARD"/);
  assert.match(h.node('rarityFilter').innerHTML,/value="SEC"/);

  h.run("cardFilters.rarity='SP'");
  await h.run('loadCardsPage(true)');
  assert.equal(h.node('rarityFilter').value,'SP');
  assert.match(h.node('rarityFilter').innerHTML,/value="SEC"/);
  assert.match(h.node('rarityFilter').innerHTML,/全部稀有度/);

  h.run("cardFilters.rarity='SEC'");
  await h.run('loadCardsPage(true)');
  assert.match(h.requests[2],/rarity=SEC/);
});

test('rarity mapping does not strip CARD from unknown values',()=>{
  const h=harness([]);
  h.run(`rarityRankings=${JSON.stringify(rankings)}`);
  assert.equal(h.run("rarityCanonicalCode('onepiece','SP CARD')"),'SP');
  assert.equal(h.run("rarityCanonicalCode('onepiece','SP卡')"),'SP');
  assert.equal(h.run("rarityCanonicalCode('onepiece','CUSTOM CARD')"),'CUSTOM CARD');
});

test('mobile rarity controls stay within the card tools width',async()=>{
  const css=await readFile(new URL('../catalog-layout.css',import.meta.url),'utf8');
  assert.match(css,/\.card-tools \.filter-field select\{width:100%;min-width:0;max-width:100%;/);
  assert.match(css,/\.card-tools \.filter-field:first-child\{flex-basis:100%\}/);
});

test('frontend pokemon rarity rank resolves all observed strings and orders Rare Secret < Rare Holo < Uncommon',()=>{
  const h=harness([]);
  h.run(`rarityRankings=${JSON.stringify(rankings)}`);
  const observed=['NONE','C','U','Common','Uncommon','Rare','R','SR','RR','Rare Holo','Promo','AR','Rare Ultra','SAR','Illustration Rare','S','Ultra Rare','Double Rare','Rare Secret','Rare Rainbow','Rare Holo EX','Rare Holo V','RRR','HR','Special Illustration Rare','UR','Rare Holo GX','Rare Shiny','Shiny Rare','Rare Holo VMAX','SSR','Trainer Gallery Rare Holo','Hyper Rare','TR','ACE','Rare Prism Star','CHR','Rare Holo LV.X','K','CSR','Rare Holo VSTAR','Rare Shiny GX','ACE SPEC Rare','Pikachu Rare','Rare BREAK','Rare Prime','PR','Classic Collection','Rare Holo Star','LEGEND','MA','MUR','Rare Shining','Radiant Rare','Rare ACE','Shiny Ultra Rare','Amazing Rare','Mega Hyper Rare','MEGA_ATTACK_RARE','BWR','RGB','FUR','Futuristic Rare','Black White Rare','Holo Rare VSTAR','Rare Holo ex','Holo Rare V','Holo Rare VMAX'];
  for(const r of observed){
    assert.ok(h.run(`rarityRank('pokemon',${JSON.stringify(r)})`)<Number.MAX_SAFE_INTEGER,`frontend rank missing for ${r}`);
  }
  assert.ok(h.run("rarityRank('pokemon','Rare Secret')<rarityRank('pokemon','Rare Holo')"));
  assert.ok(h.run("rarityRank('pokemon','Rare Holo')<rarityRank('pokemon','Uncommon')"));
});

test('clearLocalFilters reloads from server when rarity filter was active',async()=>{
  const ui=await readFile(new URL('../ui-enhancements.js',import.meta.url),'utf8');
  const start=ui.indexOf('function clearLocalFilters()');
  const end=ui.indexOf('function activateCardActions(',start);
  const fnSrc=ui.slice(start,end);
  let loaded=0,redrawn=0;
  const rf={value:'SAR'},pf={value:'all'};
  const ctx=vm.createContext({
    favoritesOnly:true,missingOnly:false,game:'pokemon',activeSearch:null,browse:{},
    currentCardRows:[{id:'a'}],cardFilters:{rarity:'SAR',price:'all'},
    uiLocal:{set(){}},
    $:id=>id==='rarityFilter'?rf:id==='priceFilter'?pf:null,
    loadCardsPage:reset=>{if(reset)loaded++},
    cards:()=>{redrawn++}
  });
  vm.runInContext(fnSrc,ctx);
  ctx.clearLocalFilters();
  assert.equal(loaded,1,'有稀有度篩選時應呼叫 loadCardsPage(true)');
  assert.equal(redrawn,0);
  assert.equal(ctx.cardFilters.rarity,'all');
  ctx.clearLocalFilters();
  assert.equal(loaded,1,'沒有稀有度篩選時改重繪本機卡牆');
  assert.equal(redrawn,1);
});

test('日版系列的卡牆在總數那行就說明暫時不能加入收藏；別的系列不變',async()=>{
  const page=()=>({ok:true,json:async()=>({data:[{id:'yugioh-1',game:'yugioh'}],meta:{hasMore:false,total:1}})}),h=harness([page(),page()]);
  h.run(`rarityRankings=${JSON.stringify(rankings)};game='yugioh';C={games:[{id:'yugioh',nameZh:'遊戲王'}],cards:[]};cardFilters={rarity:'all',price:'all',sort:'number-asc'}`);
  const meta=async id=>{h.run(`browse={rows:[],offset:0,seriesId:'${id}',product:null,hasMore:false,loading:false,total:0,facets:null}`);await h.run('loadCardsPage(true)');return h.node('cardsMeta').textContent};
  assert.equal(await meta('yugioh-jp-100'),'共 1 張，已顯示 1 張・日版收錄暫時不能加入收藏');
  assert.equal(await meta('yugioh-lob'),'共 1 張，已顯示 1 張');
});
