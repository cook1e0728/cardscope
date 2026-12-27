import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {harness,html,source} from './helpers/page.mjs';

test('region filter includes matching printings and excludes other versions',()=>{
  const h=harness();h.node('browseRegion').value='TW';
  assert.equal(h.run("regionMatches({region:'JP',printings:[{region:'TW'}]})"),true);
  assert.equal(h.run("regionMatches({region:'JP'})"),false);
});
test('old game response cannot replace a newly selected game',async()=>{
  const pending=[];const h=harness(()=>new Promise(resolve=>pending.push(resolve)));
  h.run("game='pokemon'");const first=h.run('loadCardsPage(true)');
  h.run("game='onepiece';clearProduct()");const second=h.run('loadCardsPage(true)');
  pending[1]({ok:true,json:async()=>({data:[{id:'new',game:'onepiece',nameZh:'魯夫'}],meta:{hasMore:false}})});await second;
  pending[0]({ok:true,json:async()=>({data:[{id:'old',game:'pokemon'}],meta:{hasMore:true}})});await first;
  assert.equal(h.run('currentCardRows[0].id'),'new');
  assert.equal(h.run('browse.hasMore'),false);
});
test('product without verified series association does not request unrelated cards',async()=>{
  let requests=0;const h=harness(async()=>{requests++;throw Error('unexpected request')});
  h.run("game='pokemon';P=[{id:'box',game:'pokemon',nameZh:'測試商品',catalogCategory:'原盒'}]");
  await h.run("openProduct('box')");
  assert.equal(requests,0);assert.equal(h.run('currentCardRows.length'),0);
  assert.match(h.node('cardsMeta').textContent,/尚無可靠/);
});
test('cross-game product selection waits for the game reset before opening',async()=>{
  const h=harness();let finishSwitch;
  h.context.switchGate=new Promise(resolve=>{finishSwitch=resolve});
  h.run("game='pokemon';P=[{id:'op-box',game:'onepiece',nameZh:'航海王商品',catalogCategory:'原盒'}];window.choose=async id=>{await switchGate;game=id;clearProduct()}");
  const opening=h.run("openProduct('op-box')");
  assert.equal(h.run('browse.product'),null);
  finishSwitch();await opening;
  assert.equal(h.run('game'),'onepiece');
  assert.equal(h.run('browse.product.id'),'op-box');
  assert.match(h.node('cardsMeta').textContent,/尚無可靠/);
});
test('series image opens its exact card set without counting as a box',async()=>{
  const requests=[];const h=harness(async url=>{requests.push(String(url));return{ok:true,json:async()=>({data:[],meta:{total:0,hasMore:false,facets:{rarity:{}}}})}});
  h.run("game='pokemon';S=[{id:'series-sv8',game:'pokemon',seriesId:'pokemon-tcgdex-tw-sv8',imageKind:'series-logo',nameZh:'超電突圍',region:'TW'}]");
  await h.run("openSeriesIndex('series-sv8')");
  assert.equal(h.run('browse.seriesId'),'pokemon-tcgdex-tw-sv8');
  assert.match(h.node('selectedProduct').innerHTML,/系列索引圖・非卡盒封面/);
  assert.equal(requests.length,1);
  assert.match(requests[0],/series=pokemon-tcgdex-tw-sv8/);
});
test('series index is a labelled fallback only when an IP has no physical products',async()=>{
  const navigator=await readFile(new URL('../series-navigator.js',import.meta.url),'utf8'),definition=navigator.split('\n').find(line=>line.startsWith('function baseSeriesRows()'));
  const context=vm.createContext({P:[],S:[{id:'tw-series',game:'pokemon',imageKind:'series-logo',seriesId:'sv8',region:'TW'},{id:'us-series',game:'pokemon',imageKind:'series-logo',seriesId:'sv8-us',region:'US'}],game:'pokemon',productCategoryId:'sealed',productCategory:'原盒',document:{getElementById:()=>({value:'TW'})},productMatchesCategory:()=>true});
  vm.runInContext(definition,context);
  assert.equal(vm.runInContext('baseSeriesRows().map(row=>row.id).join(",")',context),'tw-series');
  context.document.getElementById=()=>({value:'all'});
  assert.equal(vm.runInContext('baseSeriesRows().map(row=>row.id).join(",")',context),'tw-series,us-series');
  context.P=[{id:'real-box',game:'pokemon'}];
  assert.equal(vm.runInContext('baseSeriesRows().map(row=>row.id).join(",")',context),'real-box');
  context.P=[];context.productCategoryId='decks';
  assert.equal(vm.runInContext('baseSeriesRows().length',context),0);
  assert.match(navigator,/系列圖・非卡盒/);
});
test('series-only navigation clearly distinguishes an index from physical products',async()=>{
  const navigator=await readFile(new URL('../series-navigator.js',import.meta.url),'utf8');
  const definition=navigator.split('\n').find(line=>line.startsWith('function setSeriesContext('));
  const title={textContent:''},description={textContent:''};
  const section={querySelector:selector=>selector==='.title h2'?title:description};
  const context=vm.createContext({document:{getElementById:()=>({closest:()=>section})}});
  vm.runInContext(definition,context);
  vm.runInContext('setSeriesContext(true,276)',context);
  assert.match(title.textContent,/系列導覽（非卡盒）/);
  assert.match(description.textContent,/276 個系列索引/);
  assert.match(description.textContent,/不是卡盒封面/);
  vm.runInContext('setSeriesContext(false,32)',context);
  assert.equal(title.textContent,'商品圖鑑');
  assert.doesNotMatch(description.textContent,/276|卡盒封面/);
});
test('unclassified Pokémon series do not precede verified era groups',async()=>{
  const navigator=await readFile(new URL('../series-navigator.js',import.meta.url),'utf8');
  const definition=navigator.split('\n').find(line=>line.startsWith('function seriesGroupBuckets('));
  const context=vm.createContext({game:'pokemon',seriesGroup:item=>item.group,seriesRegionRank:{JP:0,TW:1,US:2}});
  vm.runInContext(definition,context);
  context.rows=[{group:'待確認系列',releaseDate:'2026-01-01',region:'US',imageKind:'series-logo'},{group:'朱／紫系列',releaseDate:'2024-01-01',region:'TW',imageKind:'series-logo'},{group:'MEGA 系列',releaseDate:'2025-01-01',region:'US',imageKind:'series-logo'}];
  assert.equal(vm.runInContext('seriesGroupBuckets(rows).map(bucket=>bucket.label).join(",")',context),'朱／紫系列,MEGA 系列,待確認系列');
});
test('verified prices cannot leak across games or non-Japanese editions',()=>{
  const h=harness();h.run("game='pokemon';verifiedPrices.set('001',{price:100,currency:'JPY'})");
  assert.equal(h.run("priceFor({game:'onepiece',region:'JP',officialCardNumber:'001'})"),null);
  assert.equal(h.run("priceFor({game:'pokemon',region:'US',officialCardNumber:'001'})"),null);
  assert.equal(h.run("priceFor({game:'pokemon',region:'JP',officialCardNumber:'001'}).price"),100);
});
test('removed gameFilters is not referenced by homepage scripts',()=>{
  assert.doesNotMatch(source,/\bgameFilters\b/);
  assert.match(html,/coal-lens(?:-\d+)?\.(?:png|webp)/);
});
test('IP navigation uses explicitly non-official CardScope artwork',async()=>{
  const switcher=await readFile(new URL('../game-switcher.js',import.meta.url),'utf8');
  assert.doesNotMatch(switcher,/非官方分類圖/,'official logos are labelled as logos, not as unofficial art');
  for(const id of ['pokemon','onepiece','yugioh','haikyuu','frieren','dragonball-fw']){
    const svg=await readFile(new URL(`../assets/ip-${id}.svg`,import.meta.url),'utf8');
    assert.match(svg,/CardScope 自製/);
    assert.doesNotMatch(svg,/OFFICIAL CARD GAME|TRADING CARD GAME/);
  }
});
test('all seven rabbit roles are wired to local brand assets',async()=>{
  for(const name of ['hero','hero-mobile','profile','success','explore','silhouette','offline']){
    assert.match(html+source+await readFile(new URL('../ui-enhancements.js',import.meta.url),'utf8'),new RegExp(`rabbit-${name}(?:-\\d+)?\\.(?:jpg|png|webp)`));
  }
  assert.match(html,/mascot-gallery/);
});
test('search shows the real total, applied conditions, load more, and a suggestion when nothing matches',async()=>{
  const calls=[],rows=(offset,n)=>Array.from({length:n},(_,i)=>({id:`c${offset}-${i}`,game:'pokemon',nameZh:'桃歹郎'}));
  const h=harness(async url=>{
    calls.push(String(url));const params=new URL(String(url),'http://localhost').searchParams,offset=Number(params.get('offset')||0);
    if(params.get('q')==='zero')return{ok:true,json:async()=>({data:[],meta:{total:0,suggestion:{q:'桃歹郎',reason:''}}})};
    return{ok:true,json:async()=>({data:rows(offset,2),meta:{total:225,offset,limit:2,hasMore:offset<2,parsed:{q:'桃歹郎 SAR 日版',name:'桃歹郎',rarities:['SAR'],region:'JP'}}})};
  });
  h.run("game='all';$('q').value='桃歹郎 SAR 日版'");
  await h.run('search()');
  assert.match(h.node('cardsTitle').textContent,/桃歹郎 SAR 日版.*225/,'the heading carries the real total, not the page size');
  assert.match(h.node('appliedFilters').innerHTML,/取消條件 SAR/);
  assert.match(h.node('appliedFilters').innerHTML,/取消條件 日版/);
  assert.equal(h.node('loadMore').style.display,'block');
  assert.match(calls[0],/limit=48/);
  await h.run('search(null,true)');
  assert.match(calls[1],/offset=2/,'load more continues from the server offset');
  assert.equal(h.run('currentCardRows.length'),4,'the next page is appended');
  assert.equal(h.node('loadMore').style.display,'none');
  h.run('cancelAppliedFilter("rarity","SAR")');
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(new URL(calls.at(-1),'http://localhost').searchParams.get('q'),'桃歹郎 日版','cancelling a chip searches the name plus the remaining conditions');
  h.run("$('q').value='zero'");
  await h.run('search()');
  assert.match(h.node('cards').innerHTML,/找不到「zero」的結果/);
  assert.match(h.node('cards').innerHTML,/data-search="桃歹郎"/,'the suggestion is clickable');
  assert.equal(h.node('appliedFilters').hidden,true);
});
test('搜尋換稀有度排序由伺服器排全部結果：畫面照伺服器順序，後續頁帶同一個排序與系列提示；沒排成就說明只排已載入的',async()=>{
  const calls=[],card=(id,rarity,game='pokemon')=>({id,game,nameZh:id,rarity,printings:[]});let served=true;
  const h=harness(async url=>{
    const params=new URL(String(url),'http://localhost').searchParams,offset=Number(params.get('offset')||0),sort=params.get('sort')||'';calls.push(params);
    const data=!sort?[card('n1','C'),card('n2','RR')]:offset?[card('s3','AR'),card('s4','RR')]:[card('s1','MUR'),card('s2','SAR')];
    return{ok:true,json:async()=>({data,meta:{total:4,offset,limit:2,hasMore:!offset,match:'database-series',...(sort&&served?{sort}:{})}})};
  });
  h.run("game='all';window.searchFor=q=>search(q);cardFilters.rarity='all';cardFilters.price='all';$('q').value='烈獄狂火'");
  await h.run('search()');
  assert.equal(calls[0].get('sort'),null);
  h.run("cardFilters.sort='rarity-desc';cardFilters.sortChosen=true");
  await h.run('resortSearch()');
  assert.equal(calls[1].get('sort'),'rarity-desc','還有沒載入的結果：請伺服器重排，不是只排畫面上的');
  await h.run('search(null,true)');
  assert.deepEqual([calls[2].get('offset'),calls[2].get('sort')],['2','rarity-desc']);
  assert.equal(h.run('filteredCards(currentCardRows).map(c=>c.id).join()'),'s1,s2,s3,s4');
  assert.doesNotMatch(h.node('cardsMeta').textContent,/只套用/);
  h.run("cardFilters.sort='relevance'");
  await h.run('resortSearch()');
  assert.equal(calls[3].get('sort'),null,'換回最相關要重抓，不能留著稀有度的順序');
  served=false;h.run("cardFilters.sort='rarity-desc'");
  await h.run('resortSearch()');
  assert.match(h.node('cardsMeta').textContent,/排序只套用在已載入的卡片/);
  await h.run('search(null,true)');
  assert.equal(calls.at(-1).get('sort'),null,'第一頁沒排成，後面不能突然換順序');
});
test('第一頁排過、下一頁排不了：改成不排序從頭取，不把兩種順序接在一起；只列部分系列時寫明範圍',async()=>{
  const calls=[],card=id=>({id,game:'pokemon',nameZh:id,rarity:'C',printings:[]});let limited=null;
  const h=harness(async url=>{
    const params=new URL(String(url),'http://localhost').searchParams,offset=Number(params.get('offset')||0),sort=params.get('sort')||'';calls.push(params);
    return{ok:true,json:async()=>({data:(sort&&!offset?['d','c']:offset?['c','d']:['a','b']).map(card),meta:{total:4,offset,limit:2,hasMore:!offset,...(sort&&!offset?{sort}:{}),...(limited?{limited}:{})}})};
  });
  h.run("game='all';cardFilters.rarity='all';cardFilters.price='all';cardFilters.sort='rarity-desc';cardFilters.sortChosen=true;$('q').value='星河'");
  await h.run('search()');
  await h.run('search(null,true)');
  assert.deepEqual(calls.map(p=>[p.get('offset'),p.get('sort')]),[[null,'rarity-desc'],['2','rarity-desc'],[null,null]]);
  assert.equal(h.run('currentCardRows.map(c=>c.id).join()'),'a,b');
  await h.run('search(null,true)');
  assert.deepEqual([calls.at(-1).get('offset'),calls.at(-1).get('sort'),h.run('currentCardRows.map(c=>c.id).join()')],['2',null,'a,b,c,d']);
  assert.doesNotMatch(h.node('cardsMeta').textContent,/只列出/);
  limited={shown:12,matched:13};
  await h.run('search()');
  assert.match(h.node('cardsMeta').textContent,/只列出/);
});
test('後面幾頁才知道只列部分系列：提示留到最後一頁，新的搜尋才清掉；零筆時說的是已列出的系列裡沒有',async()=>{
  const h=harness(async url=>{
    const params=new URL(String(url),'http://localhost').searchParams,offset=Number(params.get('offset')||0),q=params.get('q');
    if(q==='零')return{ok:true,json:async()=>({data:[],meta:{total:0,limit:2,limited:{shown:12,matched:13}}})};
    return{ok:true,json:async()=>({data:[{id:`c${offset}`,game:'pokemon',nameZh:'x',printings:[]}],meta:{total:9,offset,limit:2,hasMore:offset<4,...(q==='星河'&&offset===2?{limited:{shown:13,matched:14}}:{})}})};
  });
  h.run("game='all';cardFilters.rarity='all';cardFilters.price='all';cardFilters.sort='relevance';$('q').value='星河'");
  await h.run('search()');assert.doesNotMatch(h.node('cardsMeta').textContent,/只列出/);
  await h.run('search(null,true)');assert.match(h.node('cardsMeta').textContent,/只列出/);
  await h.run('search(null,true)');assert.match(h.node('cardsMeta').textContent,/只列出/,'最後一頁沒帶也要留著');
  h.run("$('q').value='別的'");await h.run('search()');assert.doesNotMatch(h.node('cardsMeta').textContent,/只列出/);
  h.run("$('q').value='零'");await h.run('search()');
  assert.match(h.node('cards').innerHTML,/已列出的系列裡沒有/);assert.match(h.node('cardsMeta').textContent,/只列出/);
});
test('沒查完整：零筆不說找不到；載入更多那一頁留在原位、可以重試，重試後整頁換掉不重複',async()=>{
  const calls=[],card=id=>({id,game:'pokemon',nameZh:id,rarity:'C',printings:[]});let partial=true;
  const h=harness(async url=>{
    const params=new URL(String(url),'http://localhost').searchParams,offset=Number(params.get('offset')||0),q=params.get('q');calls.push(params);
    if(q==='零')return{ok:true,json:async()=>({data:[],meta:{total:0,limit:2,partial:true}})};
    if(!offset)return{ok:true,json:async()=>({data:['a','b'].map(card),meta:{total:3,offset,limit:2,hasMore:true,aliasExpanded:{from:'俗稱',to:'甲',variants:['甲','乙']}}})};
    return{ok:true,json:async()=>({data:(partial?['c']:['d','c']).map(card),meta:{total:partial?3:4,offset,limit:2,hasMore:false,...(partial?{partial:true}:{})}})};
  });
  h.run("game='all';cardFilters.rarity='all';cardFilters.price='all';cardFilters.sort='relevance';$('q').value='俗稱'");
  await h.run('search()');await h.run('search(null,true)');
  assert.deepEqual([calls[1].get('q'),calls[1].get('noAlias')],['俗稱',null],'後續頁照送原查詢，由伺服器展開同一組候選');
  assert.equal(h.run('currentCardRows.map(c=>c.id).join()'),'a,b,c');
  assert.match(h.node('moreNotice').innerHTML,/結果可能不完整[\s\S]*重試/);
  assert.equal(h.node('loadMore').style.display,'block','沒查完就不能收掉按鈕');
  partial=false;await h.run('search(null,true)');
  assert.deepEqual([calls.at(-1).get('offset'),h.run('currentCardRows.map(c=>c.id).join()'),h.node('loadMore').style.display],['2','a,b,d,c','none']);
  h.run("$('q').value='零'");await h.run('search()');
  assert.match(h.node('cards').innerHTML,/結果可能不完整[\s\S]*重試/);assert.doesNotMatch(h.node('cards').innerHTML,/找不到/);
});
test('第一頁沒查完整：畫面停在提示，不停在會把提示蓋住的標題；查完整才停在標題',async()=>{
  let partial=true;const h=harness(async()=>({ok:true,json:async()=>({data:[{id:'a',game:'pokemon'}],meta:{total:1,...(partial?{partial:true}:{})}})}));
  h.run("game='all';cardFilters.price='all';var landed;scrollBelowHeader=target=>{landed=target};$('q').value='甲'");
  await h.run('search()');assert.equal(h.run("landed===$('notice')"),true);
  partial=false;await h.node('notice').retry();assert.equal(h.run("landed===$('cardsTitle')"),true);
});
test('目錄恢復時正在看搜尋結果：只補系列列，不把結果清掉；沒在搜尋才重畫',async()=>{
  const h=harness(async url=>({ok:true,json:async()=>/catalog/.test(String(url))?{data:{games:[],series:[],cards:[]},meta:{}}:{data:[{id:'a',game:'pokemon'}],meta:{total:1}}}));
  let wait;h.context.setTimeout=run=>{wait=run};
  h.run("game='all';var drawn=[];render=()=>drawn.push('render');channels=productCategories=()=>{};series=()=>drawn.push('series');cardFilters.price='all';$('q').value='甲'");
  await h.run('search()');h.run('retryCatalog(1)');wait();await new Promise(setImmediate);
  assert.deepEqual([h.run('drawn.join()'),h.run('currentCardRows.length'),h.run('window.catalogPartial')],['series',1,false]);
  h.run('activeSearch=null;retryCatalog(1)');wait();await new Promise(setImmediate);
  assert.equal(h.run('drawn.join()'),'series,render');
});
test('稀有度高到低：SR、AR 在 RR 前面；跨遊戲混排時每張卡都有一致的先後',async()=>{
  const h=harness();h.context.rankings=JSON.parse(await readFile(new URL('../data/rarity-rankings.json',import.meta.url),'utf8'));
  h.run("game='all';rarityRankings=rankings;cardFilters.rarity='all';cardFilters.price='all';cardFilters.sort='rarity-desc'");
  h.context.rows=['RR','AR','C','SAR','SR','MUR'].map((rarity,i)=>({id:`p${i}`,game:'pokemon',rarity,printings:[]}));
  assert.equal(h.run("filteredCards(rows).map(c=>c.rarity).join()"),'MUR,SAR,SR,AR,RR,C');
  h.context.rows.push(...['Common','Ultra Rare'].map((rarity,i)=>({id:`y${i}`,game:'yugioh',rarity,printings:[]})),...['C','SEC'].map((rarity,i)=>({id:`o${i}`,game:'onepiece',rarity,printings:[]})));
  const order=h.run("filteredCards(rows).map(c=>c.id).join()");
  assert.equal(h.run("filteredCards([...rows].reverse()).map(c=>c.id).join()"),order,'換個輸入順序結果要一樣');
  assert.equal(h.run("filteredCards(rows).filter(c=>c.game==='pokemon').map(c=>c.rarity).join()"),'MUR,SAR,SR,AR,RR,C');
});
test('搜尋結果頂部的「你可能要找」與「看完整系列」；新的搜尋開始就收起',async()=>{
  const h=harness(async url=>({ok:true,json:async()=>(/%E7%85%89/.test(String(url))?{data:[],meta:{total:0,suggestion:{q:'烈獄狂火X'},suggestions:[{q:'烈獄狂火X',reason:'similar-series',series:{id:'m2',game:'pokemon',region:'TW',officialCode:'M2'}}]}}:{data:[{id:'a',game:'pokemon'}],meta:{total:1}})}));
  h.run("game='all';C={games:[],series:[{id:'m2',game:'pokemon',region:'TW',officialCode:'M2',nameZh:'烈獄狂火X'}],cards:[]};window.seriesHref=(g,s,r)=>`/?game=${g}&region=${r}&series=${s}`;$('q').value='煉獄狂火'");
  await h.run('search()');
  const guide=h.node('searchGuide');
  assert.equal(guide.hidden,false);
  assert.match(guide.innerHTML,/你可能要找：[\s\S]*data-search="烈獄狂火X"/);
  assert.match(guide.innerHTML,/data-guide-series="m2"[^>]*href="\/\?game=pokemon&amp;region=TW&amp;series=m2"/);
  assert.doesNotMatch(h.node('cards').innerHTML,/試試：/,'同一個建議不說兩次');
  h.run("$('q').value='皮卡丘'");const next=h.run('search()');
  assert.equal(guide.hidden,true);
  await next;assert.equal(guide.hidden,true);
});
test('an older search response without the new meta still shows its row count',async()=>{
  const h=harness(async()=>({ok:true,json:async()=>({data:[{id:'a',game:'pokemon',nameZh:'噴火龍'},{id:'b',game:'pokemon',nameZh:'噴火龍'}],meta:{}})}));
  h.run("game='all';$('q').value='噴火龍'");
  await h.run('search()');
  assert.match(h.node('cardsTitle').textContent,/噴火龍.*2/);
  assert.equal(h.node('loadMore').style.display,'none');
  assert.equal(h.node('appliedFilters').hidden,true);
});
test('a game page opens on a series or the full list, 48 cards at a time',async()=>{
  const requests=[],h=harness(async url=>{requests.push(String(url));return{ok:true,json:async()=>({data:[],meta:{total:0,hasMore:false,facets:{rarity:{}}}})}});
  h.run("game='pokemon';C={games:[],series:[],cards:[]};window.openBandSeries=async item=>{browse.seriesId=item.id;await loadCardsPage(true)}");
  await h.run("loadGameCards('pokemon')");
  assert.equal(h.run('browse.all'),true,'no catalog series: the full list is the fallback');
  assert.match(requests[0],/limit=48/);
  assert.doesNotMatch(requests[0],/series=/);
  h.run("C={games:[],series:[{id:'s1',game:'pokemon'}],cards:[]}");
  await h.run("loadGameCards('pokemon',{series:'s1'})");
  assert.match(requests[1],/series=s1/);
  assert.equal(h.run('browse.all'),false);
  await h.run("loadGameCards('pokemon',{all:true})");
  assert.doesNotMatch(requests[2],/series=/);
  assert.equal(h.run('browse.all'),true);
});
test('a filter changed while a page is loading reloads with the latest filter; only 載入更多 is dropped',async()=>{
  const pending=[],answer=(index,id)=>pending[index]({ok:true,json:async()=>({data:[{id,game:'pokemon'}],meta:{hasMore:true,total:1}})});
  const h=harness(()=>new Promise(resolve=>pending.push(resolve)));
  h.run("game='pokemon'");
  const first=h.run('loadCardsPage(true)');
  h.run("cardFilters.rarity='SAR'");const second=h.run('loadCardsPage(true)');
  h.run("cardFilters.rarity='AR'");const third=h.run('loadCardsPage(true)');
  assert.equal(pending.length,3,'each filter change sends its own request');
  await h.run('loadCardsPage(false)');
  assert.equal(pending.length,3,'載入更多 while loading is still ignored');
  answer(0,'sar-old');await first;answer(1,'ar-old');await second;
  assert.equal(h.run('browse.loading'),true,'stale answers neither finish nor clear the newest load');
  answer(2,'ar-new');await third;
  assert.equal(h.run('currentCardRows.map(row=>row.id).join()'),'ar-new');
  assert.equal(h.run('browse.loading'),false);
  assert.equal(h.node('loadMore').disabled,false);
});
test('cards and search fetch attach AbortSignal.timeout(20000) when available, omit when missing, and surface error + retry UI on TimeoutError',async()=>{
  const calls=[];
  const nodes=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',style:{},classList:{add(){},remove(){}},scrollIntoView(){}});return nodes.get(id)};
  const fakeSignal={aborted:false,reason:'timeout'};
  let timeoutMs=null;
  const states=[],notices=[];
  const context=vm.createContext({
    document:{getElementById:node},
    window:{},
    console,
    URLSearchParams,
    AbortSignal:{timeout:ms=>{timeoutMs=ms;return fakeSignal}},
    fetch:async(url,opts)=>{calls.push([String(url),opts]);return {ok:true,json:async()=>({data:[],meta:{hasMore:false,total:0}})}}
  });
  vm.runInContext(source,context);
  const retries=[];context.__pushState=(s,m,r)=>{states.push([s,m]);if(s==='error')retries.push(typeof r)};
  context.__pushNotice=(s,m,r)=>notices.push([s,m,typeof r]);
  vm.runInContext("setCardDisplayState=__pushState;setNoticeState=__pushNotice;window.syncQuery=()=>'';t=k=>k;",context);
  nodes.set('browseRegion',{value:'all',style:{},classList:{add(){},remove(){}},scrollIntoView(){}});

  await vm.runInContext("game='pokemon';loadCardsPage(true)",context);
  await vm.runInContext("$('q').value='皮卡丘';search()",context);
  assert.equal(timeoutMs,20000);
  assert.equal(calls.length,2);
  assert.match(calls[0][0],/^\/api\/cards\?/);
  assert.equal(calls[0][1]?.signal,fakeSignal);
  assert.match(calls[1][0],/^\/api\/search\?/);
  assert.equal(calls[1][1]?.signal,fakeSignal);

  // 沒有 AbortSignal.timeout 時不傳多餘的 options 物件
  calls.length=0;
  context.AbortSignal=undefined;
  await vm.runInContext("loadCardsPage(true)",context);
  await vm.runInContext("$('q').value='超夢';search()",context);
  assert.equal(calls[0][1],undefined);
  assert.equal(calls[1][1],undefined);

  // 請求逾時（TimeoutError）要從 loading 切換成連線失敗與重試，而不是停在骨架
  states.length=0;notices.length=0;retries.length=0;
  context.fetch=async()=>{const err=new Error('signal timed out');err.name='TimeoutError';throw err};
  await vm.runInContext("loadCardsPage(true)",context);
  await vm.runInContext("$('q').value='噴火龍';search()",context);
  assert.deepEqual(states,[['loading','正在載入{game}卡片與圖片…'],['error','連線失敗，請稍後再試'],['loading','正在搜尋完整圖鑑…'],['error','連線失敗，請稍後再試']]);
  assert.deepEqual(retries,['function','function'],'錯誤框裡有重試');
  assert.deepEqual(notices.filter(n=>n[0]==='error'),[],'同一個錯誤只顯示一次，不再另外跳提示');
});
