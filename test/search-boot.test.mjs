import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const read=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
const [html,showcaseCss,navigation]=await Promise.all(['index.html','look-showcase.css','navigation-state.js'].map(read));

const early=html.match(/<script>(try\{const p=new URLSearchParams\(location\.search\)[\s\S]*?)<\/script>/)[1];
const boot=search=>{const body={dataset:{}};vm.runInNewContext(early,{URLSearchParams,location:{search},document:{body,documentElement:{dataset:{}}},localStorage:{getItem:()=>null}});return `${body.dataset.view}/${body.dataset.side||''}`};
test('網址帶搜尋：第一個畫面就是結果頁，不先畫首頁或別的獨立頁',()=>{
  for(const search of ['?q=mew','?q=mew&card=x','?q=mew&view=market','?q=mew&view=collection','?illustrator=mitsuhiro','?q=%20&illustrator=mitsuhiro','?q=mew&card=x&printing=y'])assert.equal(boot(search),'landing/results',search);
  for(const [search,want] of [['','landing/'],['?q=','landing/'],['?q=%20','landing/'],['?card=x','landing/'],['?view=market','market/'],['?view=collection','collection/collection'],['?game=pokemon&q=mew','game/game']])assert.equal(boot(search),want,search);
});

function bootPage(){
  const nodes=new Map(),node=id=>{if(!nodes.has(id)){const list=new Set();nodes.set(id,{value:'',textContent:'',innerHTML:'',style:{},classList:{add:x=>list.add(x),remove:(...xs)=>xs.forEach(x=>list.delete(x)),contains:x=>list.has(x)}})}return nodes.get(id)};
  const pick=name=>html.match(new RegExp(`(?:^|\\n)(function ${name}\\([\\s\\S]*?\\n?\\})(?=\\n)`))?.[1]||'';
  const context=vm.createContext({URLSearchParams,location:{search:'?q=mew'},document:{body:{dataset:{side:'results'}}},$:node,t:(key,vars)=>key.replace(/\{(\w+)\}/g,(m,n)=>vars?.[n]??m),siteView:'market',game:'all',activeSearch:null,
    window:{},setNoticeState(){},refreshRarityOptions(){},syncSort(){},showApplied(){},syncCardsMode(){},syncSearchClear(){},setCardDisplayState(kind){node('cards').innerHTML=kind}});
  vm.runInContext(['renderGameLanding','leaveSearch','showBootSearch'].map(pick).join('\n')+'\nglobalThis.showBootSearch?.()',context);
  return {node,run:code=>vm.runInContext(code,context),results:()=>node('cardsSection').classList.contains('has-results')};
}
test('等目錄時：首頁重畫不會蓋掉結果頁外框，按清除搜尋會回首頁',()=>{
  const page=bootPage();
  assert.equal(page.results(),true);assert.equal(page.node('cards').innerHTML,'loading');assert.equal(page.node('cardsTitle').textContent,'「mew」的搜尋結果');assert.equal(page.node('q').value,'mew');
  page.run('renderGameLanding()');assert.equal(page.results(),true);assert.equal(page.node('cards').innerHTML,'loading');
  page.run("location.search='?q=mew&illustrator=mitsuhiro';showBootSearch()");assert.equal(page.node('cardsTitle').textContent,'繪師「mitsuhiro」的卡片','繪師優先，和 restore() 一致');
  page.run('leaveSearch()');assert.equal(page.results(),false);assert.equal(page.node('cards').innerHTML,'');assert.equal(page.node('q').value,'');
  assert.match(html,/activeSearch\|\|globalThis\.cardscopeBootSearch\?leaveSearch\(\)/,'清除鈕在還沒真的搜尋時也有作用');
});

// 頂欄「搜尋」與「×」用網頁裡真正的程式
const buttons=[/\$\('go'\)\.onclick=.*/,/function leaveSearch\(\)\{.*/,/\$\('qClear'\)\.onclick=\(\)=>\{.*?\?\.focus\(\)\};/].map(part=>html.match(part)[0]).join('\n');
function restorePage({search='?q=mew',hash='',catalogReady=true}={}){
  const calls=[],nodes=new Map(),listeners={},node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',dataset:{},classList:{contains:()=>false,add(){},remove(){}},on:[],addEventListener(type,run){if(type==='click')this.on.push(run)},click(){this.onclick?.({});this.on.forEach(run=>run({}))},focus(){},querySelector:()=>null,closest:()=>null,before(){},after(){},append(){}});return nodes.get(id)};
  const location={origin:'http://localhost',pathname:'/',search,hash,href:'http://localhost/'+search+hash};
  const go=(state,_,url)=>{const next=new URL(url,'http://localhost/');location.search=next.search;location.hash=next.hash;location.href=next.href};
  const context=vm.createContext({URL,URLSearchParams,setTimeout,clearTimeout,location,console,requestAnimationFrame:run=>run(),scrollTo(){},addEventListener:(type,run)=>{listeners[type]=run},
    history:{state:{},replaceState:go,pushState:go},document:{body:{dataset:{}},getElementById:node,querySelector:()=>null,addEventListener(){}},
    C:{games:catalogReady?[{id:'pokemon'}]:[]},game:'all',siteView:'',browse:{},activeSearch:null,cardFilters:{},closeDetail(){},cardscopeBootSearch:true,calls,$:node,hintEmptySearch(){},
    renderGameLanding(){if(!context.cardscopeBootSearch)calls.push('landing')}});
  context.window=context;
  vm.runInContext(`choose=async id=>{game=id;calls.push('view:'+siteView);renderGameLanding()};search=async(again,more,opts)=>{cardscopeBootSearch=false;const illustrator=opts?.illustrator||'',q=illustrator||$('q').value;activeSearch={q,illustrator,state:browse,game};calls.push('search')};syncSearchClear=()=>{};${buttons}`,context);
  vm.runInContext(navigation,context);
  return {context,calls,listeners,location,node,url:()=>location.search+location.hash,settle:()=>new Promise(resolve=>setTimeout(resolve,120))};
}
test('還原搜尋網址：只畫結果，不經過首頁或別的獨立頁',async()=>{
  for(const search of ['?q=mew','?q=mew&view=market','?q=mew&view=list']){const page=restorePage({search});await page.settle();assert.deepEqual(page.calls,['view:','search'],search)}
});
test('等目錄時按了清除搜尋，目錄回來也不再搜尋；按返回回到首頁；搜尋丟出例外不會停在載入中',async()=>{
  const cleared=restorePage({catalogReady:false});cleared.node('qClear').click();cleared.context.C.games.push({id:'pokemon'});await cleared.settle();
  assert.deepEqual(cleared.calls,['landing']);assert.equal(cleared.location.search,'');
  const back=restorePage({catalogReady:false});back.location.search='';back.listeners.popstate({type:'popstate'});assert.equal(back.calls[0],'landing','外框馬上收掉，首頁不等目錄');
  back.context.C.games.push({id:'pokemon'});await back.settle();assert.equal(back.calls.includes('search'),false);
  const broken=restorePage({catalogReady:false});broken.context.search=async()=>{throw Error('boom')};broken.context.C.games.push({id:'pokemon'});
  await broken.listeners.popstate({type:'popstate'}).catch(()=>{});
  assert.deepEqual(broken.calls,['view:','landing']);
});

test('等目錄時按 ×：網址馬上拿掉搜尋與分頁，只留錨點和開著的卡，重新整理不會復活',async()=>{
  for(const [search,hash,want] of [['?illustrator=Alpha','#main','#main'],['?q=Beta','#main','#main'],['?q=Beta&illustrator=Alpha&view=collection&pages=3','',''],['?illustrator=Alpha&card=x','','?card=x']]){
    const page=restorePage({search,hash,catalogReady:search.includes('view=')});page.node('qClear').click();await page.settle();
    assert.equal(page.url(),want,search+'：目錄還沒回來就要改好');
    page.context.C.games.push({id:'pokemon'});await page.settle();assert.equal(page.url(),want);assert.equal(page.calls.includes('search'),false);
  }
});
test('等目錄時改搜再清除、清除後再搜：都以最後的動作為準；清除只作用在那一次還原',async()=>{
  const type=(page,q)=>{page.node('q').value=q;page.node('go').click()};
  const changed=restorePage({search:'?illustrator=Alpha',catalogReady:false});type(changed,'Gamma');changed.node('qClear').click();
  changed.context.C.games.push({id:'pokemon'});await changed.settle();assert.equal(changed.url(),'');assert.equal(changed.context.activeSearch,null);
  const again=restorePage({search:'?illustrator=Alpha',catalogReady:false});again.node('qClear').click();type(again,'Gamma');
  again.context.C.games.push({id:'pokemon'});await again.settle();assert.equal(again.url(),'?q=Gamma');assert.equal(again.context.activeSearch.q,'Gamma');
  const race=restorePage({search:'?illustrator=Alpha',catalogReady:false});race.node('qClear').click();race.location.search='?illustrator=Delta';
  const newer=race.listeners.popstate({type:'popstate'});race.context.C.games.push({id:'pokemon'});await newer;await race.settle();
  assert.equal(race.url(),'?illustrator=Delta');assert.equal(race.context.activeSearch.illustrator,'Delta');
});
test('搜尋與收藏／分享清單同時在網址：目錄沒回來就先搜尋，不經過那一頁',async()=>{
  for(const search of ['?q=Beta&view=collection','?illustrator=Alpha&view=list']){
    const page=restorePage({search,catalogReady:false});await page.settle();assert.deepEqual(page.calls,['view:','search'],search);
    const shown=page.context.activeSearch;page.context.C.games.push({id:'pokemon'});await page.settle();assert.equal(page.context.activeSearch,shown,'目錄晚到不清結果');
  }
  assert.match(html,/function catalogArrived\(\)\{if\(activeSearch\?\.state===browse&&activeSearch\.game===game\|\|[^\n]*?\{channels\(\);productCategories\(\);series\(\)\}else if/,'目錄晚到時有搜尋就不重畫首頁');
});

test('站內按上一頁／下一頁回到搜尋：也先放結果頁外框；較早那次還原晚回來，不能收掉新的',async()=>{
  const page=restorePage({search:''});await page.settle();page.context.cardscopeBootSearch=false;page.calls.length=0;
  page.context.showBootSearch=()=>{page.context.cardscopeBootSearch=true;page.calls.push('boot')};
  page.location.search='?q=mew';await page.listeners.popstate({type:'popstate'});assert.deepEqual(page.calls,['boot','view:','search']);
  const race=restorePage({catalogReady:false});race.context.showBootSearch=()=>{race.context.cardscopeBootSearch=true};
  race.location.search='?q=pikachu';const second=race.listeners.popstate({type:'popstate'});
  race.context.C.games.push({id:'pokemon'});await second;await race.settle();
  assert.deepEqual(race.calls.filter(x=>x==='landing'||x==='search'),['search']);
});

test('首頁煤炭圖不跟標題一起藏',()=>{
  const hold=showcaseCss.match(/^.*:not\(\.cs1-play\) body\[data-view="landing"\] \.hero-intro[^\n]*cs1-show 0s[^\n]*$/m)[0];
  assert.match(hold,/\.hero-intro>:not\(\.hero-coal\)\{opacity:0/);
});
