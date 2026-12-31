import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const [navigation,ui,html]=await Promise.all([
  readFile(new URL('../navigation-state.js',import.meta.url),'utf8'),
  readFile(new URL('../ui-enhancements.js',import.meta.url),'utf8'),
  readFile(new URL('../index.html',import.meta.url),'utf8')
]);

function navigationHarness(initialSearch='?game=pokemon&region=JP&rarity=SR&price=priced&sort=price-desc&q=luffy&pages=2&card=pk-1',catalogSeries=[],games=[{id:'pokemon',nameZh:'寶可夢'}],startGame=null){
  const location={origin:'http://localhost',pathname:'/',search:initialSearch,hash:'',get href(){return this.origin+this.pathname+this.search+this.hash}},historyCalls=[],documentListeners=new Map(),windowListeners=new Map(),nodes=new Map();
  const initialParams=new URLSearchParams(initialSearch);
  const classList=()=>{
    const values=new Set();
    return {add(...items){items.forEach(item=>values.add(item))},remove(...items){items.forEach(item=>values.delete(item))},contains(item){return values.has(item)}};
  };
  const makeNode=(id,value='')=>{
    const listeners=new Map(),node={id,value,style:{},dataset:{},classList:classList(),children:[],textContent:'',
      addEventListener(type,handler){const handlers=listeners.get(type)||[];handlers.push(handler);listeners.set(type,handlers)},
      dispatchEvent(event){for(const handler of listeners.get(event.type)||[])handler(event)},
      querySelector(){return null},querySelectorAll(){return[]},closest(){return null},after(){},append(){},prepend(){},
      setAttribute(){},removeAttribute(){},focus(){this.focused=true}};
    nodes.set(id,node);return node;
  };
  for(const id of ['browseRegion','rarityFilter','priceFilter','cardSort','q','go','modal','close','detail','cardZoom'])makeNode(id);
  nodes.get('browseRegion').value=initialParams.get('region')||'all';
  nodes.get('priceFilter').value=initialParams.get('price')||'all';
  nodes.get('cardSort').value=initialParams.get('sort')||'number-asc';
  nodes.get('q').value=initialParams.get('q')||'';
  const document={
    getElementById:id=>nodes.get(id),
    querySelector:()=>null,
    createElement:()=>makeNode(`created-${nodes.size}`),
    addEventListener(type,handler){const handlers=documentListeners.get(type)||[];handlers.push(handler);documentListeners.set(type,handlers)}
  };
  const applyUrl=url=>{const parsed=new URL(url,location.origin);location.pathname=parsed.pathname;location.search=parsed.search;location.hash=parsed.hash};
  const history={state:{scrollY:0},replaceState(state,unused,url){this.state=state;historyCalls.push({method:'replace',url,state});applyUrl(url)},pushState(state,unused,url){this.state=state;historyCalls.push({method:'push',url,state});applyUrl(url)},back(){historyCalls.push({method:'back'})}};
  const context=vm.createContext({document,history,location,URL,URLSearchParams,console,setTimeout,clearTimeout,requestAnimationFrame:callback=>{callback();return 1},window:null,
    C:{games,series:catalogSeries},game:startGame||initialParams.get('game')||'all',siteView:'',browse:{seriesId:'',offset:Number(initialParams.get('pages')||1)>1?96:0,loading:false,hasMore:false},
    cardFilters:{rarity:initialParams.get('rarity')||'all',price:initialParams.get('price')||'all',sort:initialParams.get('sort')||'number-asc'},
    openCalls:[],openOptions:[],chooseCalls:[]});
  context.window=context;
  context.scrollTo=()=>{};
  context.addEventListener=(type,handler)=>{const handlers=windowListeners.get(type)||[];handlers.push(handler);windowListeners.set(type,handlers)};
  vm.runInContext("let activeDetailCardId=null; choose=async id=>{chooseCalls.push(id);game=id}; openCard=async (id,options)=>{openCalls.push(id);openOptions.push(options);activeDetailCardId=id;document.getElementById('modal').classList.add('open')};",context);
  vm.runInContext(navigation,context);
  const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
  const dispatchWindow=(type,event={type})=>Promise.all((windowListeners.get(type)||[]).map(handler=>handler(event)));
  const dispatchDocument=(type,event={type})=>{for(const handler of documentListeners.get(type)||[])handler(event);return event};
  context.dispatchEvent=event=>dispatchWindow(event.type,event);
  const setSearch=search=>{location.search=search};
  const dispatchPopstate=async()=>{await dispatchWindow('popstate',{type:'popstate'})};
  const dispatchEscape=(target,prevented=false)=>{const event={type:'keydown',key:'Escape',target,defaultPrevented:prevented,preventDefault(){this.defaultPrevented=true}};dispatchDocument('keydown',event);return event};
  return {context,nodes,historyCalls,flush,setSearch,dispatchPopstate,dispatchEscape,dispatchDocument,run:code=>vm.runInContext(code,context)};
}

test('shareable browsing URLs preserve every public catalog dimension',()=>{
  for(const key of ['game','region','series','rarity','price','sort','q','card','pages'])assert.match(navigation,new RegExp(`params\\.set\\('${key}'`),`${key} is missing from URL state`);
  assert.match(navigation,/popstate/);
  assert.match(navigation,/scrollRestoration='manual'/);
  assert.match(navigation,/scrollY/);
  assert.match(navigation,/loadCardsPage\(false\)/);
  assert.match(navigation,/分享此卡/);
  assert.match(html,/navigation-state\.js/);
});

test('primary catalog content is moved ahead of secondary coverage content',()=>{
  assert.match(navigation,/main\.insertBefore\(guidance,brand\)/);
  assert.match(navigation,/main\.insertBefore\(coverage,brand\)/);
});

test('card detail waits only for core card data',()=>{
  const coreFetch=ui.indexOf("const getCard=()=>");
  const optionalFetch=ui.indexOf('Promise.allSettled',coreFetch);
  const coreCheck=ui.indexOf('if(!cr.ok)throw Error',coreFetch);
  assert.ok(coreFetch>=0&&coreCheck>coreFetch&&optionalFetch>coreCheck,'optional market/report requests must start after the core card response succeeds');
  assert.match(ui,/行情服務暫時無法回應；卡片資料仍可正常查看/);
});

test('Back to a URL without a card closes detail and preserves browsing state',async()=>{
  const h=navigationHarness();
  await h.flush();
  assert.equal(h.nodes.get('modal').classList.contains('open'),true);
  assert.equal(h.run('activeDetailCardId'),'pk-1');
  h.setSearch('?game=pokemon&region=JP&rarity=SR&price=priced&sort=price-desc&q=luffy&pages=2');
  await h.dispatchPopstate();
  assert.equal(h.nodes.get('modal').classList.contains('open'),false);
  assert.equal(h.run('activeDetailCardId'),null);
  const params=new URL(h.historyCalls.at(-1).url,'http://localhost').searchParams;
  for(const [key,value] of [['game','pokemon'],['region','JP'],['rarity','SR'],['price','priced'],['sort','price-desc'],['q','luffy'],['pages','2']])assert.equal(params.get(key),value,key);
  assert.equal(params.has('card'),false);
});

test('開在卡片上面的對話框（回報成交價、雲端同步）按 Esc 只關它自己，不關卡片',async()=>{
  const h=navigationHarness('');
  h.run("document.getElementById('modal').classList.add('open')");
  const event=h.dispatchEscape({closest:selector=>selector==='dialog[open]'?{}:null});
  assert.equal(event.defaultPrevented,false);
});
test('Escape clears card history only when zoom is not active',async()=>{
  const h=navigationHarness('');
  await h.flush();
  h.setSearch('?game=pokemon&region=JP&card=pk-2');
  h.run("activeDetailCardId='pk-2';document.getElementById('modal').classList.add('open')");
  h.dispatchEscape();
  assert.equal(h.nodes.get('modal').classList.contains('open'),false);
  assert.equal(h.run('activeDetailCardId'),null);
  assert.equal(new URL(h.historyCalls.at(-1).url,'http://localhost').searchParams.has('card'),false);

  h.setSearch('?game=pokemon&region=JP&card=pk-3');
  h.run("activeDetailCardId='pk-3';document.getElementById('modal').classList.add('open');document.getElementById('cardZoom').classList.add('open')");
  const before=h.historyCalls.length;
  h.dispatchEscape();
  assert.equal(h.nodes.get('modal').classList.contains('open'),true);
  assert.equal(h.run('activeDetailCardId'),'pk-3');
  assert.equal(new URL(h.context.location.href||`http://localhost${h.context.location.pathname}${h.context.location.search}`,'http://localhost').searchParams.get('card'),'pk-3');
  assert.equal(h.historyCalls.length,before);
});

test('Forward and reload with a card reopen the requested detail',async()=>{
  const h=navigationHarness('');
  await h.flush();
  h.setSearch('?game=pokemon&region=JP&card=pk-forward');
  await h.dispatchPopstate();
  assert.equal(h.nodes.get('modal').classList.contains('open'),true);
  assert.equal(h.run('activeDetailCardId'),'pk-forward');

  const reloaded=navigationHarness('?game=pokemon&region=JP&card=pk-reload');
  await reloaded.flush();
  assert.equal(reloaded.nodes.get('modal').classList.contains('open'),true);
  assert.equal(reloaded.run('activeDetailCardId'),'pk-reload');
});

test('view=all and a series in the URL pick the game page view without loading the default first',async()=>{
  const all=navigationHarness('?game=pokemon&view=all');
  all.run('browse.all=true');
  await all.flush();
  assert.equal(JSON.stringify(all.context.cardscopeEntry),'{"series":"","all":true}');
  assert.equal(new URL(all.historyCalls.at(-1).url,'http://localhost').searchParams.get('view'),'all','the full-list view survives the URL rewrite');
  const series=navigationHarness('?game=pokemon&series=pokemon-jp-m6a');
  await series.flush();
  assert.equal(JSON.stringify(series.context.cardscopeEntry),'{"series":"pokemon-jp-m6a","all":false}');
  const plain=navigationHarness('?game=pokemon');
  await plain.flush();
  assert.equal(plain.context.cardscopeEntry,null,'a bare game URL opens the default newest series');
});
test('the browse and search announcements from index.html update the URL',async()=>{
  assert.match(navigation,/addEventListener\('cardscope:browse'/);
  assert.match(navigation,/addEventListener\('cardscope:search'/);
  assert.match(html,/new CustomEvent\('cardscope:browse'/);
  assert.match(html,/new CustomEvent\('cardscope:search'/);
});

test('a series deep link without region takes the series own region from the catalog, not the default region',async()=>{
  const tw=navigationHarness('?game=pokemon&series=pokemon-tcgdex-tw-sv8a',[{id:'pokemon-tcgdex-tw-sv8a',region:'TW'}]);
  await tw.flush();
  assert.equal(tw.nodes.get('browseRegion').value,'TW');
  assert.equal(new URL(tw.historyCalls.at(-1).url,'http://localhost').searchParams.get('region'),'TW','the rewritten URL carries the region');
  const explicit=navigationHarness('?game=pokemon&region=JP&series=pokemon-tcgdex-tw-sv8a',[{id:'pokemon-tcgdex-tw-sv8a',region:'TW'}]);
  await explicit.flush();
  assert.equal(explicit.nodes.get('browseRegion').value,'TW','a region the series is not in would show 0 cards: the series own region wins');
  const unknown=navigationHarness('?game=pokemon&series=nope',[{id:'pokemon-tcgdex-tw-sv8a',region:'TW'}]);
  await unknown.flush();
  assert.equal(unknown.nodes.get('browseRegion').value,'all','a series the catalog does not know leaves the region alone');
});

test('a region that has its own series for that game never shows another region\'s series as 0 cards',async()=>{
  const op=[{id:'onepiece-official-eb-05',game:'onepiece',region:'ASIA'},{id:'onepiece-official-tw-eb-05',game:'onepiece',region:'TW'}];
  const stale=navigationHarness('?game=onepiece&region=TW&series=onepiece-official-eb-05',op);
  await stale.flush();
  assert.equal(stale.nodes.get('browseRegion').value,'ASIA','亞洲日文版有自己的 tw- 系列，英文版系列配 TW 一定是 0 張');
  assert.equal(new URL(stale.historyCalls.at(-1).url,'http://localhost').searchParams.get('region'),'ASIA');
  const yg=[{id:'yugioh-ygoprodeck-glvi',game:'yugioh',region:'US'}];
  const shared=navigationHarness('?game=yugioh&region=JP&series=yugioh-ygoprodeck-glvi',yg);
  await shared.flush();
  assert.equal(shared.nodes.get('browseRegion').value,'US','遊戲王版本選單只有美版：留著 JP 會被 ensureRegion 換掉，直接用系列的版本');
});

test('錨點：上方內容晚到時跟著目標對齊，使用者一動就放手',()=>{
  const h=navigationHarness('?view=market');let moved=0,resize=null,off=0;
  h.context.scrollBelowHeader=()=>{moved++};h.context.removeEventListener=()=>{};
  h.context.document.getElementById=(get=>id=>id==='main'?{}:get(id))(h.context.document.getElementById);
  h.context.ResizeObserver=class{constructor(fn){resize=fn}observe(){}disconnect(){off++}};
  h.context.scrollToTarget({});assert.equal(moved,1);
  resize();assert.equal(moved,1,'開始觀察時的第一次回報不算變動');resize();assert.equal(moved,2,'上方長高就再對齊');
  h.context.dispatchEvent({type:'wheel'});assert.equal(off,1,'使用者捲動後不再拉回');
});

test('遊戲王：網址記下打開的印刷，分享、重新整理回到同一個；換卡就清掉',async()=>{
  const h=navigationHarness('?game=yugioh&region=US&series=glvi',[],[{id:'yugioh',nameZh:'遊戲王'}]);
  await h.flush();
  const param=()=>new URL(h.context.location.href).searchParams.get('printing');
  h.run("var activeDetailPrintingId=''");
  await h.run("openCard('yugioh-1')");h.run("activeDetailPrintingId='3'");
  h.dispatchDocument('cardscope:detail',{type:'cardscope:detail',detail:{phase:'preview'}});
  assert.equal(param(),null,'預覽還不是最後的印刷');
  h.dispatchDocument('cardscope:detail',{type:'cardscope:detail',detail:{phase:'detail'}});
  assert.equal(param(),'3');
  assert.equal(h.run('window.cardShareUrl()'),'http://localhost/?game=yugioh&card=yugioh-1&printing=3');
  assert.equal(h.historyCalls.filter(call=>call.method==='push').length,1);
  await h.run("openCard('yugioh-2')");
  assert.equal(param(),null,'換一張卡不沿用上一張的印刷');
  assert.equal(navigation.match(/originalOpenCard\(state\.card,\{region:state\.region,printingId:state\.printing,view:state\.view\}\)/g).length,2,'兩條還原路徑都帶印刷和要去的頁面');
});

test('上一頁、下一頁、重新整理開卡時，把要去的頁面一起傳過去（畫面上可能還是離開前的那一頁）',async()=>{
  const card='card=yugioh-1&printing=jp-1.2.1.TWO-JP002.UR',games=[{id:'yugioh',nameZh:'遊戲王'}],pages=[['?game=yugioh&region=US&'+card,''],['?view=collection&'+card,'collection'],['?view=list&t=coll&ids=yugioh-1&'+card,'list']];
  for(const [search,view] of pages){
    const first=navigationHarness(search,[],games);await first.flush();assert.equal(first.context.openOptions.at(-1)?.view,view,'重新整理 '+search);
    for(const [from] of pages.filter(([other])=>other!==search)){
      const h=navigationHarness(from.replace('&'+card,''),[],games);await h.flush();h.setSearch(search);await h.dispatchPopstate();await h.flush();
      assert.deepEqual([h.context.openCalls.at(-1),h.context.openOptions.at(-1)?.view,h.context.openOptions.at(-1)?.printingId],['yugioh-1',view,'jp-1.2.1.TWO-JP002.UR'],from+' → '+search);
    }
  }
});

test('opening a card from the list pushes one history entry; next/previous replace it, switching version replaces the card in the URL, and closing steps back once',async()=>{
  const h=navigationHarness('?game=pokemon&region=JP&series=s1');
  await h.flush();
  const pushes=()=>h.historyCalls.filter(call=>call.method==='push').length,card=()=>new URL(h.context.location.href).searchParams.get('card');
  await h.run("openCard('a')");
  assert.equal(pushes(),1);assert.equal(card(),'a');
  await h.run("openCard('b')");
  assert.equal(pushes(),1,'stepping to another card does not add history');assert.equal(card(),'b');
  await h.run("openCard('t',{keepPosition:true})");
  assert.equal(card(),'t','the version switch puts the shown version in the URL (share, reload)');assert.equal(pushes(),1,'without adding history');
  assert.equal(h.run('window.cardShareUrl()'),'http://localhost/?game=pokemon&card=t','sharing gives the canonical URL of the shown version, without region or series');
  h.nodes.get('close').dispatchEvent({type:'click'});
  assert.equal(h.historyCalls.filter(call=>call.method==='back').length,1,'one Back returns to the list');
  const shared=navigationHarness('?game=pokemon&region=JP&card=x');
  await shared.flush();
  await shared.run("openCard('y')");
  assert.equal(shared.historyCalls.filter(call=>call.method==='push').length,0,'a shared-link card steps without pushing');
  shared.nodes.get('close').dispatchEvent({type:'click'});
  assert.equal(shared.historyCalls.filter(call=>call.method==='back').length,0);
  assert.equal(new URL(shared.context.location.href).searchParams.has('card'),false,'closing drops the card from the URL');
});

test('openCard ignores an answer that arrives after a newer card was requested',()=>{
  assert.match(ui,/const version=\+\+detailRequestVersion,stale=\(\)=>version!==detailRequestVersion/);
  const body=ui.match(/openCard=async function[^]*?window\.openCard=openCard/)[0];
  assert.equal((body.match(/if\(stale\(\)\)return/g)||[]).length,4,'checked after the card answer, after the market/report answers, after a price retry, and in the catch');
});

// ---- 階段 4：側板與歷史（五件事之二）----
const urlOf = h => new URL(h.context.location.href), backs = h => h.historyCalls.filter(call => call.method === 'back').length, pushes = h => h.historyCalls.filter(call => call.method === 'push').length;

test('側板開著時在側欄換系列：網址帶新系列與 card，重新整理會直接開這張；Esc 只關側板，不退回上一個系列', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&series=s1');
  await h.flush();
  h.context.detailMode = () => 'panel';
  await h.run("openCard('a')");
  assert.equal(pushes(h), 1);
  assert.equal(h.context.history.state.cardEntry, true, '從列表打開的那一筆歷史帶 cardEntry');
  // 側板開著，使用者在側欄選了別的系列（index.html 宣告 cardscope:browse，push）
  h.run("browse.seriesId='s2'");
  h.dispatchDocument('cardscope:browse', { type: 'cardscope:browse', detail: { push: true } });
  assert.equal(pushes(h), 2);
  assert.equal(urlOf(h).searchParams.get('series'), 's2');
  assert.equal(urlOf(h).searchParams.get('card'), 'a', '側板還開著，網址仍帶 card');
  assert.equal(h.context.history.state.cardEntry, false, '這一筆已經不是「從列表打開」的那一筆');
  const event = h.dispatchEscape();
  assert.equal(event.defaultPrevented, true);
  assert.equal(backs(h), 0, 'Esc 不用 history.back（否則會退回舊系列）');
  assert.equal(h.nodes.get('modal').classList.contains('open'), false);
  assert.equal(urlOf(h).searchParams.get('series'), 's2', '留在新系列');
  assert.equal(urlOf(h).searchParams.has('card'), false, '只拿掉 card');
  assert.equal(pushes(h), 2, '關閉沒有新增歷史');
});

test('從列表打開側板後 Esc：退回打開前的那一筆歷史（一步），Back 之後的 popstate 不會重複還原', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&series=s1');
  await h.flush();
  h.context.detailMode = () => 'panel';
  await h.run("openCard('a')");
  await h.run("openCard('b')");
  assert.equal(pushes(h), 1, '上一張／下一張只改網址，不加歷史');
  h.dispatchEscape();
  assert.equal(backs(h), 1);
  assert.equal(h.nodes.get('modal').classList.contains('open'), false, '先關側板再退，畫面不等網址');
  const calls = h.historyCalls.length;
  h.setSearch('?game=pokemon&region=JP&series=s1');
  await h.dispatchPopstate();
  assert.equal(h.historyCalls.length, calls, '自己發起的返回不再還原一次（會重畫卡牆、捲動跳掉）');
});

test('Back 關閉側板：回到沒有 card 的網址就關，沒有 card 的 Forward 再回來會重開', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&series=s1');
  await h.flush();
  h.context.detailMode = () => 'panel';
  await h.run("openCard('a')");
  h.setSearch('?game=pokemon&region=JP&series=s1');
  await h.dispatchPopstate();
  assert.equal(h.nodes.get('modal').classList.contains('open'), false);
  assert.equal(h.run('activeDetailCardId'), null);
  h.setSearch('?game=pokemon&region=JP&series=s1&card=a');
  await h.dispatchPopstate();
  assert.equal(h.nodes.get('modal').classList.contains('open'), true);
  assert.equal(h.run('activeDetailCardId'), 'a');
});

test('網址直開（重新整理）：card 在網址上就直接開側板；這種情況 Esc 只拿掉 card，不離開頁面', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&series=s1&card=pk-9');
  await h.flush();
  h.context.detailMode = () => 'panel';
  assert.equal(h.nodes.get('modal').classList.contains('open'), true);
  assert.equal(h.run('activeDetailCardId'), 'pk-9');
  h.dispatchEscape();
  assert.equal(backs(h), 0, '這筆歷史不是 openCard 推出來的，退回去會離開網站');
  assert.equal(urlOf(h).searchParams.has('card'), false);
  assert.equal(urlOf(h).searchParams.get('region'), 'JP', '其餘網址狀態不動');
});

test('側板常駐時，搜尋框、選單裡的 Esc 留給它們自己；全螢幕詳細頁與其他地方的 Esc 照樣關閉', async () => {
  const input = { closest: selector => (/input/.test(selector) ? {} : null) }, plain = { closest: () => null };
  const panel = navigationHarness('?game=pokemon&region=JP&series=s1');
  await panel.flush();
  panel.context.detailMode = () => 'panel';
  await panel.run("openCard('a')");
  const typed = panel.dispatchEscape(input);
  assert.equal(typed.defaultPrevented, false);
  assert.equal(panel.nodes.get('modal').classList.contains('open'), true, '搜尋框裡的 Esc 不關側板');
  panel.dispatchEscape(plain);
  assert.equal(panel.nodes.get('modal').classList.contains('open'), false, '側欄、卡牆、側板內的 Esc 關側板');
  const page = navigationHarness('?game=pokemon&region=JP&series=s1');
  await page.flush();
  page.context.detailMode = () => 'page';
  await page.run("openCard('a')");
  page.dispatchEscape(input);
  assert.equal(page.nodes.get('modal').classList.contains('open'), false, '全螢幕詳細頁蓋住整頁，Esc 一律關閉');
});

test('ⓘ 說明先處理 Esc（已 preventDefault）：這時詳細頁不關', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&series=s1');
  await h.flush();
  await h.run("openCard('a')");
  h.dispatchEscape({ closest: () => null }, true);
  assert.equal(h.nodes.get('modal').classList.contains('open'), true);
});

test('「載入更多」的下一頁網址照目前狀態組：不帶卡、頁數跟已載入張數走、最多 20 頁、搜尋連回同一個搜尋',()=>{
  const h=navigationHarness('?game=pokemon&region=JP');
  h.run("browse.seriesId='s-new';browse.offset=48");
  assert.equal(h.run('nextPageHref()'),'/?game=pokemon&region=JP&series=s-new&pages=2','切換系列後網址還沒更新，也要指向新系列');
  h.run('browse.offset=144');assert.match(h.run('nextPageHref()'),/&pages=4$/);
  h.run('browse.offset=48*30');assert.match(h.run('nextPageHref()'),/&pages=20$/,'和 pages 解析上限一致');
  h.run("var activeSearch={hasMore:true};document.getElementById('q').value='皮卡丘'");
  assert.doesNotMatch(h.run('nextPageHref()'),/pages=/,'搜尋不還原分頁');
});

test('離線直開 ?view=collection 不等待目錄載入，其他 view 仍會等待 C.games', async () => {
  const collection = navigationHarness('?view=collection', [], []);
  await collection.flush();
  assert.equal(collection.context.siteView, 'collection');
  assert.deepEqual(collection.context.chooseCalls, ['all']);

  // 非 collection 的 view 仍需等目錄載入（C.games 有資料後才呼叫 choose）
  const market = navigationHarness('?view=market', [], []);
  await market.flush();
  assert.deepEqual(market.context.chooseCalls, [], '目錄未載入前不應提前執行');
  market.context.C.games.push({ id: 'pokemon', nameZh: '寶可夢' });
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(market.context.siteView, 'market');
  assert.deepEqual(market.context.chooseCalls, ['all']);
});

test('a search started on a game page is cross-game: the URL and the results label drop the old game, series and region',async()=>{
  const h=navigationHarness('?game=onepiece&region=TW&series=op18',[{id:'op18',region:'TW'}],[{id:'onepiece',nameZh:'航海王'}]);
  await h.flush();
  h.run("activeSearch={q:'皮卡丘',game:'onepiece'}");
  h.nodes.get('q').value='皮卡丘';
  h.dispatchDocument('cardscope:search',{type:'cardscope:search',detail:{q:'皮卡丘'}});
  const params=new URL(h.historyCalls.at(-1).url,'http://localhost').searchParams;
  assert.equal(params.get('q'),'皮卡丘');
  for(const key of ['game','series','region'])assert.equal(params.has(key),false,`${key} must not outlive a cross-game search`);
  h.run("activeSearch=null");
  h.dispatchDocument('cardscope:search',{type:'cardscope:search',detail:{q:''}});
  assert.equal(new URL(h.historyCalls.at(-1).url,'http://localhost').searchParams.get('game'),'onepiece','clearing the search keeps the game page');
  const side=await readFile(new URL('../side-nav.js',import.meta.url),'utf8');
  assert.match(side,/crossGame=typeof activeSearch!=='undefined'&&Boolean\(activeSearch\)&&activeSearch\.game!=='all'/);
  assert.match(side,/region=!crossGame&&/);
  assert.match(side,/game=crossGame\?null:/);
});

test('illustrator query parameter is read, written and restored via search()', async () => {
  const searchCalls = [];
  const h = navigationHarness('?illustrator=miki+kudo');
  h.context.search = async (q, more, opts) => { searchCalls.push({ q, more, opts }); };
  await h.flush();
  await h.dispatchPopstate();
  assert.ok(searchCalls.some(call => call.opts?.illustrator === 'miki kudo'), 'restores illustrator search');
  assert.equal(h.nodes.get('q').value, 'miki kudo');
  const lastUrl = new URL(h.historyCalls.at(-1).url, 'http://localhost');
  assert.equal(lastUrl.searchParams.get('illustrator'), 'miki kudo');
  assert.equal(lastUrl.searchParams.has('q'), false);

  h.dispatchDocument('cardscope:search', { type: 'cardscope:search', detail: { q: '', illustrator: 'Ken Sugimori' } });
  const pushed = new URL(h.historyCalls.at(-1).url, 'http://localhost');
  assert.equal(pushed.searchParams.get('illustrator'), 'Ken Sugimori');
  assert.equal(pushed.searchParams.has('q'), false);
});

test('empty search input does not pushState on click or Enter', async () => {
  const h = navigationHarness('/');
  await h.flush();
  const pushesBefore = h.historyCalls.filter(c => c.method === 'push').length;
  h.nodes.get('q').value = '   ';
  h.nodes.get('go').dispatchEvent({ type: 'click' });
  h.nodes.get('q').dispatchEvent({ type: 'keydown', key: 'Enter' });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(h.historyCalls.filter(c => c.method === 'push').length, pushesBefore, '空字串搜尋不應 pushState');
});
test('慢網下還原還在等目錄時使用者先搜尋：不重畫首頁、不清掉關鍵字，網址補上 q', async () => {
  const h=navigationHarness('',[],[]);await h.flush();
  h.run("var activeSearch={q:'皮卡丘',illustrator:'',game,state:browse}");
  h.nodes.get('q').value='皮卡丘';
  h.run("C.games.push({id:'pokemon',nameZh:'寶可夢'})");
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(h.context.chooseCalls.length,0,'restore must not re-render the landing over the results');
  assert.equal(h.nodes.get('q').value,'皮卡丘');
  assert.equal(new URLSearchParams(h.context.location.search).get('q'),'皮卡丘');
  assert.match(html,/function catalogArrived\(\)\{if\(activeSearch\?\.state===browse&&activeSearch\.game===game\|\|[^\n]*\{channels\(\);productCategories\(\);series\(\)\}else if\(game!=='all'/,'the catalog callback keeps a live search too');
});

// ---- 返回鍵：先寫歷史再載入 ----
const stackOf = h => h.historyCalls.reduce((stack, { method, url }) => { if (method === 'push') stack.push(url); else if (method === 'replace') stack[stack.length - 1] = url; return stack; }, ['']).map(url => new URL(url, 'http://localhost').search);
const announce = h => h.dispatchDocument('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });

test('從首頁點遊戲：點下去就寫新的一筆，載入中的 cardscope:browse 不會蓋掉首頁那一筆', async () => {
  const h = navigationHarness('');
  await h.flush();
  h.context.CardScopeEffects = { pageTurn: run => { h.context.duringWipe = stackOf(h); const loading = run(); h.run("browse.seriesId='op-1'"); announce(h); return loading; } };
  await h.run("window.choose('onepiece')");
  assert.deepEqual(h.context.duringWipe, ['', '?game=onepiece'], '還沒開始載入，歷史就有兩筆');
  assert.deepEqual(stackOf(h), ['', '?game=onepiece&series=op-1'], '首頁那一筆還是首頁');
});

test('轉場還沒換頁就按返回：先前點的遊戲不會再載入，網址停在首頁', async () => {
  const h = navigationHarness('');
  await h.flush();
  let go; h.context.CardScopeEffects = { pageTurn: run => new Promise(resolve => { go = () => resolve(run()); }) };
  const tapped = h.run("window.choose('onepiece')");
  h.setSearch('');
  await h.dispatchPopstate();
  go(); await tapped;
  assert.equal(h.context.chooseCalls.includes('onepiece'), false);
  assert.equal(h.context.game, 'all');
  assert.equal(h.context.location.search, '');
});

test('目錄還沒到就點遊戲：照樣多一筆歷史，之後目錄到了也不改首頁那一筆', async () => {
  const h = navigationHarness('', [], []);
  await h.flush();
  await h.run("window.choose('onepiece')");
  h.run("C.games.push({id:'onepiece',nameZh:'航海王'})");
  await new Promise(resolve => setTimeout(resolve, 120));
  assert.deepEqual(stackOf(h), ['', '?game=onepiece']);
  assert.deepEqual(h.context.chooseCalls, ['onepiece'], '較早的還原作廢，不會把畫面換回首頁');
});

test('從遊戲頁返回首頁不等目錄；有轉場就由轉場換頁，瀏覽器自己有返回動畫時不疊加', async () => {
  const h = navigationHarness('?game=onepiece');
  await h.flush();
  h.run('C.games.length=0');
  const turned = []; h.context.CardScopeEffects = { pageTurn: (run, { kind, id }) => { turned.push(kind + ' ' + id); return run(); } };
  h.setSearch('');
  await h.dispatchPopstate();
  assert.deepEqual(turned, ['close onepiece']);
  assert.equal(h.context.game, 'all');
  h.run("game='onepiece'"); h.setSearch('');
  await h.context.dispatchEvent({ type: 'popstate', hasUAVisualTransition: true });
  assert.equal(turned.length, 1);
  assert.equal(h.context.game, 'all');
});

test('遊戲還在載入時使用者就搜尋：載完後搜尋網址還在', async () => {
  const h = navigationHarness('');
  await h.flush();
  let done; h.context.CardScopeEffects = { pageTurn: run => { run(); return new Promise(resolve => { done = resolve; }); } };
  const tapped = h.run("window.choose('onepiece')");
  h.run("var activeSearch={q:'魯夫',illustrator:'',game,state:browse}");
  h.nodes.get('q').value = '魯夫';
  h.dispatchDocument('cardscope:search', { type: 'cardscope:search', detail: { q: '魯夫' } });
  announce(h); done(); await tapped;
  assert.equal(new URLSearchParams(h.context.location.search).get('q'), '魯夫');
  assert.equal(stackOf(h).length, 3, '首頁、遊戲、搜尋各一筆');
});

test('較早的還原還在等資料時又換頁：不會再繼續搜尋或關掉新畫面', async () => {
  const h = navigationHarness('?game=pokemon&q=luffy');
  const searches = []; h.context.search = async () => { searches.push(1); };
  await h.run("window.choose('onepiece')");
  await h.flush(); await h.flush();
  assert.deepEqual(searches, []);
  assert.equal(new URLSearchParams(h.context.location.search).get('game'), 'onepiece');
});

test('換頁轉場：點遊戲交給 tap、前進回遊戲是 open、導覽到收藏冊是短淡換；同一頁內不演', async () => {
  const h = navigationHarness('');
  await h.flush();
  const turned = []; h.context.CardScopeEffects = { pageTurn: (run, { kind, id } = {}) => { turned.push([kind, id].join(' ').trim()); return run(); } };
  await h.run("window.choose('onepiece')");
  h.setSearch(''); await h.dispatchPopstate();
  h.setSearch('?game=onepiece'); await h.dispatchPopstate();
  h.setSearch('?game=onepiece&sort=price-desc'); await h.dispatchPopstate();
  await h.context.openView('collection');
  assert.deepEqual(turned, ['tap onepiece', 'close onepiece', 'open onepiece', '']);
});

test('進遊戲從最上面開始；離開前的捲動位置留在首頁那一筆', async () => {
  const h = navigationHarness('');
  await h.flush();
  const scrolls = []; h.context.scrollTo = options => { scrolls.push(options.top); h.context.scrollY = options.top; };
  h.context.scrollY = 640;
  await h.run("window.choose('onepiece')");
  const states = h.historyCalls.map(call => call.state?.scrollY);
  assert.ok(states.includes(640), '首頁那一筆記住 640');
  assert.equal(states.at(-1), 0);
  assert.deepEqual(scrolls, [0]);
});

test('換頁途中又搜尋：之後的捲動位置照樣記得住', async () => {
  const h = navigationHarness('');
  await h.flush();
  let go; h.context.CardScopeEffects = { pageTurn: run => new Promise(resolve => { go = () => resolve(run()); }) };
  const tapped = h.run("window.choose('onepiece')");
  h.dispatchDocument('cardscope:search', { type: 'cardscope:search', detail: { q: '魯夫' } });
  go(); await tapped;
  delete h.context.CardScopeEffects;
  h.context.scrollY = 512; h.historyCalls.length = 0;
  await h.run("window.choose('pokemon')");
  assert.equal(h.historyCalls[0].state.scrollY, 512);
});

// ---- 目錄很慢：預設系列要等目錄，不能靠固定秒數先切成全部卡片 ----
const later = (h, ms) => h.run(`{const now=Date.now;Date.now=()=>now()+${ms}}`);
const ticks = () => new Promise(resolve => setTimeout(resolve, 120));
const GAMES = "C.games.push({id:'pokemon',nameZh:'寶可夢'})";

test('遊戲頁等目錄：超過 10 秒、甚至失敗後很久才重試成功，都不先切成全部卡片，目錄到了只載一次', async () => {
  for (const search of ['?game=pokemon&region=JP', '?game=pokemon&series=sv4a']) {
    const h = navigationHarness(search, [], []);
    await h.flush(); later(h, 60000); await ticks();
    assert.deepEqual(h.context.chooseCalls, [], search);
    assert.equal(h.context.location.search, search, '網址不能自己加上 view=all');
    h.run(GAMES); await ticks();
    assert.deepEqual(h.context.chooseCalls, ['pokemon']);
  }
});

test('不需要系列的網址（全部卡片、搜尋、首頁）照舊最多等 10 秒', async () => {
  for (const search of ['?game=pokemon&view=all', '?game=pokemon&q=luffy', '?view=market']) {
    const h = navigationHarness(search, [], []); h.context.search = async () => {};
    await h.flush(); later(h, 11000); await ticks();
    assert.equal(h.context.chooseCalls.length, 1, search);
  }
});

test('目錄失敗時，不需要系列的網址立刻載入，不等滿 10 秒；遊戲頁繼續等重試', async () => {
  for (const [search, expected] of [['?game=pokemon&view=all', ['pokemon']], ['?game=pokemon', []]]) {
    const h = navigationHarness(search, [], []); await h.flush(); h.context.catalogLoad = 'error'; await ticks();
    assert.deepEqual(h.context.chooseCalls, expected, search); if (!expected.length) h.run(GAMES);
  }
});

test('遊戲頁等目錄時導覽不鎖住：換頁、搜尋、換遊戲都以使用者為準，目錄晚到也不拉回來', async () => {
  const away = navigationHarness('?game=pokemon', [], []);
  await away.flush(); const opened = away.context.openView('collection'); await opened;
  assert.deepEqual(away.context.chooseCalls, ['all']); assert.equal(away.context.siteView, 'collection');
  away.run(GAMES); await ticks(); assert.deepEqual(away.context.chooseCalls, ['all']);
  for (const view of ['market', '']) {
    const h = navigationHarness('?game=pokemon', [], []);
    await h.flush(); h.context.openView(view); await h.flush(); await h.flush();
    assert.deepEqual(h.context.chooseCalls, ['all'], `「${view || '首頁'}」不需要目錄，點了就換`); assert.equal(h.context.siteView, view);
  }

  const searched = navigationHarness('?game=pokemon', [], []);
  await searched.flush(); searched.run("var activeSearch={q:'皮卡丘',illustrator:'',game,state:browse}"); searched.nodes.get('q').value = '皮卡丘';
  await ticks(); assert.equal(new URLSearchParams(searched.context.location.search).get('q'), '皮卡丘', '不用等目錄就寫進網址');
  searched.run(GAMES); await ticks(); assert.deepEqual(searched.context.chooseCalls, []);

  const tapped = navigationHarness('?game=pokemon', [], []);
  await tapped.flush(); await tapped.run("window.choose('onepiece')"); tapped.run(GAMES); await ticks();
  assert.deepEqual(tapped.context.chooseCalls, ['onepiece']);
});

test('等目錄時關掉分享連結開的卡：網址拿掉 card，目錄到了不再打開', async () => {
  const h = navigationHarness('?game=pokemon&series=sv4a&card=pk-1', [], []);
  await h.flush(); assert.deepEqual(h.context.openCalls, ['pk-1']);
  h.nodes.get('close').dispatchEvent({ type: 'click' });
  assert.equal(h.nodes.get('modal').classList.contains('open'), false);
  assert.equal(h.context.location.search, '?game=pokemon&series=sv4a');
  h.run(GAMES); await ticks();
  assert.equal(h.nodes.get('modal').classList.contains('open'), false); assert.equal(new URLSearchParams(h.context.location.search).has('card'), false);
});

test('全部卡片、搜尋、首頁等目錄時，點行情也立刻換頁', async () => {
  for (const search of ['?game=pokemon&view=all', '?game=pokemon&q=luffy', '']) {
    const h = navigationHarness(search, [], []); h.context.search = async () => {};
    await h.flush(); await h.context.openView('market');
    assert.deepEqual([h.context.chooseCalls, h.context.siteView], [['all'], 'market'], search);
    h.run(GAMES); await ticks(); assert.deepEqual(h.context.chooseCalls, ['all'], '目錄晚到不拉回來');
  }
});

test('目錄沒到或失敗時按上一頁回遊戲頁：立刻換過去，目錄到了才開系列，網址不丟系列', async () => {
  for (const catalogLoad of ['loading', 'error']) {
    const h = navigationHarness('?view=market', [], []); h.context.catalogLoad = catalogLoad;
    await h.flush(); h.setSearch('?game=pokemon&region=JP&series=sv4a'); h.dispatchPopstate(); await h.flush();
    assert.deepEqual(h.context.chooseCalls, ['pokemon'], '先換過去'); assert.equal(h.context.catalogHeld(), true, '預設系列先不要開');
    h.run(GAMES); await ticks();
    assert.deepEqual(h.context.chooseCalls, ['pokemon', 'pokemon']); assert.equal(h.context.catalogHeld(), false);
    assert.equal(h.context.cardscopeEntry.series, 'sv4a');
  }
});

test('等目錄時使用者開全部卡片：寫進網址，還原作廢，目錄晚到不蓋掉', async () => {
  const h = navigationHarness('?view=market', [], []); h.context.catalogLoad = 'loading';
  await h.flush(); h.setSearch('?game=pokemon&region=JP'); h.dispatchPopstate(); await h.flush();
  h.run('browse.all=true'); h.dispatchDocument('cardscope:browse', { type: 'cardscope:browse', detail: { push: true } });
  const url = h.context.location.search; assert.match(url, /view=all/); assert.equal(h.context.catalogHeld(), false);
  h.run(GAMES); await ticks();
  assert.deepEqual(h.context.chooseCalls, ['pokemon']); assert.equal(h.context.location.search, url);
});

test('等目錄時換版本或排序：立刻寫進網址，目錄到了照使用者選的開，原本的網址不蓋回來', async () => {
  const change = async (h, id, value) => { h.nodes.get(id).value = value; h.nodes.get(id).dispatchEvent({ type: 'change' }); await h.flush(); };
  for (const search of ['?game=pokemon&region=JP&series=sv4a', '?game=pokemon&region=JP&view=all']) {
    const h = navigationHarness(search, [], [], 'all'); h.context.catalogLoad = 'loading'; // 第一次載入：index.html 還沒設遊戲
    await h.flush(); await change(h, 'browseRegion', 'US');
    const params = new URLSearchParams(h.context.location.search);
    assert.deepEqual([params.get('game'), params.get('region'), params.has('series')], ['pokemon', 'US', false]);
    assert.deepEqual(h.context.chooseCalls, ['pokemon'], '卡牆放回骨架'); assert.equal(h.context.catalogHeld(), true);
    h.run(GAMES); await ticks();
    assert.deepEqual(h.context.chooseCalls, ['pokemon', 'pokemon']); assert.equal(h.nodes.get('browseRegion').value, 'US');
  }
  const sorted = navigationHarness('?game=pokemon&region=JP&series=sv4a', [], []); sorted.context.catalogLoad = 'loading';
  await sorted.flush(); await change(sorted, 'cardSort', 'price-desc'); sorted.run(GAMES); await ticks();
  assert.equal(sorted.context.cardFilters.sort, 'price-desc'); assert.equal(sorted.context.cardscopeEntry.series, 'sv4a');
  const searching = navigationHarness('?q=luffy', [], []); let searches = 0; searching.context.search = async () => { searches++ };
  await searching.flush(); await change(searching, 'priceFilter', 'priced'); searching.run(GAMES); await ticks();
  assert.equal(searches, 1, '網址上的搜尋照常執行'); assert.equal(searching.context.cardFilters.price, 'priced');
});

test('等目錄時開卡：網址記下這張卡，目錄到了不關掉也不重開；關掉就退回上一步', async () => {
  const h = navigationHarness('', [], []);
  await h.flush(); await h.context.openCard('pk-9', {});
  assert.equal(h.context.location.search, '?card=pk-9'); assert.equal(h.context.history.state.cardEntry, true);
  h.run(GAMES); await ticks();
  assert.deepEqual(h.context.openCalls, ['pk-9']); assert.equal(h.nodes.get('modal').classList.contains('open'), true); assert.equal(h.context.location.search, '?card=pk-9');

  const closed = navigationHarness('', [], []);
  await closed.flush(); await closed.context.openCard('pk-9', {}); closed.nodes.get('close').dispatchEvent({ type: 'click' });
  assert.equal(closed.historyCalls.at(-1).method, 'back');
  closed.setSearch(''); closed.run(GAMES); await ticks();
  assert.equal(closed.nodes.get('modal').classList.contains('open'), false); assert.equal(closed.context.location.search, '');
});

test('等目錄或目錄失敗時搜尋：還原先寫好網址，搜尋鈕再寫一次也只有一筆歷史，按一次上一頁就回去', async () => {
  for (const [catalogLoad, search] of [['loading', ''], ['loading', '?game=pokemon&region=JP'], ['error', '?game=pokemon&region=JP']]) for (const [id, event] of [['go', { type: 'click' }], ['q', { type: 'keydown', key: 'Enter' }]]) {
    const h = navigationHarness(search, [], []); h.context.catalogLoad = catalogLoad;
    await h.flush(); h.nodes.get('q').value = 'mew';
    h.run("var activeSearch={q:'mew',illustrator:'',game,state:browse}"); await ticks();
    assert.equal(pushes(h), 1, '還原寫的那一筆');
    h.nodes.get(id).dispatchEvent(event); await ticks();
    assert.equal(pushes(h), 1, `${search} ${id}`); assert.equal(urlOf(h).searchParams.get('q'), 'mew');
    h.nodes.get('q').value = 'eevee'; h.nodes.get(id).dispatchEvent(event); await ticks();
    assert.equal(pushes(h), 2, '換關鍵字照樣是新的一步');
  }
});

// Safari 10 秒內最多寫 100 次歷史，超過就丟 SecurityError。假時鐘：每 16 毫秒一次捲動事件。
async function safariHarness(t,search){
  t.mock.timers.enable({apis:['setTimeout']});
  const h=navigationHarness(search);let now=0;const writes=[];
  const tick=async ms=>{for(let at=0;at<ms;at++){now++;t.mock.timers.tick(1);if(at%16===0)await Promise.resolve()}};
  await tick(400);
  for(const method of ['replaceState','pushState']){const write=h.context.history[method].bind(h.context.history);h.context.history[method]=(...args)=>{writes.push(now);if(writes.filter(at=>now-at<10000).length>100)throw Object.assign(new Error('Attempt to use history more than 100 times per 10 seconds'),{name:'SecurityError'});return write(...args)}}
  return {h,tick,writes,scroll:async(y,type='scroll')=>{h.context.scrollY=y;await h.context.dispatchEvent({type})}};
}

test('快速連續滑動 20 秒：不會用完 Safari 的歷史寫入次數，之後點卡片照樣打開',async t=>{
  for(const [on,off] of [[500,50],[400,40],[200,120]]){
    const {h,tick,writes,scroll}=await safariHarness(t,'?game=pokemon&series=s1');let y=0;
    for(let spent=0;spent<20000;spent+=on+off){for(let at=0;at<on;at+=16){await scroll(y+=7);await tick(16)}await scroll(y,'scrollend');await tick(off)}
    assert.ok(writes.length<=5,`滑動 ${on}/${off}：寫了 ${writes.length} 次`);
    const opened=h.run("openCard('pk-9')");await tick(50);await opened;
    assert.equal(h.run('activeDetailCardId'),'pk-9');
    assert.deepEqual([h.historyCalls.at(-1).method,h.historyCalls.at(-1).state.cardEntry],['push',true]);
    assert.equal(h.historyCalls.findLast(call=>call.method==='replace').state.scrollY,y,'離開前記下停的位置');
    t.mock.timers.reset();
  }
});

test('歷史寫入次數已經用完：點卡片、換排序都不會跟著停掉',async t=>{
  const {h,tick}=await safariHarness(t,'?game=pokemon&series=s1');
  h.context.history.replaceState=h.context.history.pushState=()=>{throw Object.assign(new Error('limit'),{name:'SecurityError'})};
  h.context.scrollY=900;
  const opened=h.run("openCard('pk-9')");await tick(50);await opened;
  assert.equal(h.run('activeDetailCardId'),'pk-9');
});

test('換排序、篩選、搜尋後按上一頁：記的是卡牆清空之前的位置',async t=>{
  for(const [id,type,event] of [['cardSort','change',{}],['rarityFilter','change',{}],['go','click',{}],['q','keydown',{key:'Enter'}]]){
    const {h,tick}=await safariHarness(t,'?game=pokemon&series=s1');

    h.nodes.get('q').value='pikachu';h.context.scrollY=800;
    const target=h.nodes.get(id);target.closest=selector=>selector===`#${id}`?target:null;
    h.dispatchDocument(type,{type,target,...event});
    h.context.scrollY=547;// 頁面自己的處理清空卡牆，瀏覽器把捲動拉回來
    if(id==='cardSort')h.run("cardFilters.sort='price-desc';cardFilters.sortChosen=true");if(id==='rarityFilter')h.run("cardFilters.rarity='SR'");
    target.dispatchEvent({type,target,...event});await tick(5);
    const push=h.historyCalls.findLastIndex(call=>call.method==='push');
    assert.ok(push>0,id);
    assert.equal(h.historyCalls[push-1].state.scrollY,800,`${id}：上一頁的位置`);
    t.mock.timers.reset();
  }
});

test('目錄已到但卡片載入途中（await loading 空窗）使用者先搜尋：推出新歷史而非覆蓋原頁，按上一頁回得去', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&view=all', [], [{ id: 'pokemon', nameZh: '寶可夢' }]);
  h.run('browse.loading=true');
  await h.flush();
  h.nodes.get('q').value = 'mew';
  h.run("var activeSearch={q:'mew',illustrator:'',game:'pokemon',state:browse}");
  h.nodes.get('go').dispatchEvent({ type: 'click' });
  await new Promise(resolve => setTimeout(resolve, 20));
  h.run('browse.loading=false');
  await new Promise(resolve => setTimeout(resolve, 80));
  assert.equal(pushes(h), 1, '原頁保留，搜尋推成新的一筆歷史');
  assert.deepEqual(stackOf(h), ['', '?q=mew'], '原頁（第 0 筆）未被 replace 蓋掉，搜尋在下一筆');
});

// ---- 搜尋框裡還沒送出的字 ----
// search 照 index.html：同步換掉 activeSearch 並填回搜尋框，結果晚點才到
const withSearch = (h, results = () => Promise.resolve()) => h.context.search = (again, more, opts) => { const q = opts?.illustrator || (typeof again === 'string' ? again : h.nodes.get('q').value); h.nodes.get('q').value = q; h.context.__q = q; h.context.__i = opts?.illustrator || ''; h.run('activeSearch={q:__q,illustrator:__i,game,state:browse}'); return results(q); };
const submit = async (h, q) => { h.nodes.get('q').value = q; h.context.search(); h.nodes.get('go').dispatchEvent({ type: 'click' }); await ticks(); };
const freshBrowse = "var activeSearch=null; choose=async id=>{game=id;browse={seriesId:'',offset:0,loading:false,hasMore:false,all:true}}";

test('卡片載入中打字但沒送出：字留在搜尋框，不寫進原頁網址；送出後按上一頁回得到原頁', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&view=all');
  h.run('var activeSearch=null;browse.all=true;browse.loading=true'); await h.flush(); withSearch(h);
  h.nodes.get('q').value = 'me'; h.run('browse.loading=false'); await ticks();
  assert.deepEqual(stackOf(h), ['?game=pokemon&region=JP&view=all']);
  assert.equal(h.nodes.get('q').value, 'me', '打到一半的字還在');
  await submit(h, 'mew');
  assert.deepEqual(stackOf(h), ['?game=pokemon&region=JP&view=all', '?q=mew']);
});

test('打字沒送出就開卡、換排序：網址不帶那些字；已送出的搜尋照樣留著', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&view=all');
  h.run('var activeSearch=null;browse.all=true'); await h.flush(); withSearch(h);
  h.nodes.get('q').value = 'mew'; await h.run("openCard('pk-9')");
  assert.equal(urlOf(h).searchParams.has('q'), false, '開卡');
  h.nodes.get('cardSort').dispatchEvent({ type: 'change' }); await ticks();
  assert.equal(urlOf(h).searchParams.has('q'), false, '換排序');
  await submit(h, 'pikachu'); h.nodes.get('q').value = 'pikachu ex'; await h.run("openCard('pk-8')");
  assert.equal(urlOf(h).searchParams.get('q'), 'pikachu', '結果頁改了字沒送出：網址是畫面上那個搜尋');
});

test('等目錄時打字沒送出：目錄到了不清掉打到一半的字', async () => {
  const h = navigationHarness('?game=pokemon&region=JP&view=all', [], []); h.run('var activeSearch=null'); await h.flush();
  h.nodes.get('q').value = 'me'; h.run("C.games.push({id:'pokemon',nameZh:'寶可夢'})"); await ticks();
  assert.equal(h.nodes.get('q').value, 'me'); assert.equal(urlOf(h).searchParams.has('q'), false);
});

test('回到搜尋頁、結果還沒到時又打字或又搜尋：搜的是原本那個字，新的搜尋是新的一筆，不蓋掉舊的', async () => {
  for (const [url, key, word] of [['?q=mew', 'q', 'mew'], ['?illustrator=Ken+Sugimori', 'illustrator', 'Ken Sugimori']]) for (const send of [false, true]) {
    const h = navigationHarness('?game=pokemon&view=all'); h.run(freshBrowse); await h.flush();
    let done; const asked = []; withSearch(h, q => { asked.push(q); return asked.length === 1 ? new Promise(resolve => { done = resolve; }) : Promise.resolve(); });
    h.setSearch(url); const back = h.dispatchPopstate(); await ticks();
    const before = pushes(h);
    if (send) await submit(h, 'pikachu'); else h.nodes.get('q').value = 'pika';
    done(); await back; await ticks();
    assert.equal(asked[0], word);
    assert.equal(pushes(h), before + (send ? 1 : 0));
    assert.equal(urlOf(h).searchParams.get(send ? 'q' : key), send ? 'pikachu' : word);
    assert.equal(h.nodes.get('q').value, send ? 'pikachu' : 'pika');
  }
});

test('還原還在補後面幾頁時就搜尋：多一筆，不蓋掉原頁，也不再補頁洗掉結果', async () => {
  const h = navigationHarness('?game=pokemon&view=all&pages=3'); let done, loads = 0;
  h.context.loadCardsPage = async () => { loads++; await new Promise(resolve => { done = resolve; }); h.run('browse.offset+=48'); };
  h.run('var activeSearch=null;browse.offset=48;browse.hasMore=true;browse.all=true'); withSearch(h);
  await ticks(); assert.equal(loads, 1);
  await submit(h, 'mew'); done(); await ticks();
  assert.equal(loads, 1);
  assert.equal(pushes(h), 1); assert.equal(urlOf(h).searchParams.get('q'), 'mew');
});

test('卡片還沒載完就送出搜尋（按鈕、範例字、繪師）：馬上多一筆歷史，不等卡片載完', async () => {
  for (const [kind, expected] of [['go', '?q=mew'], ['chip', '?q=mew'], ['artist', '?illustrator=Foo']]) {
    const h = navigationHarness('?game=pokemon&region=JP&view=all');
    h.run('var activeSearch=null;browse.all=true;browse.loading=true'); await h.flush(); withSearch(h);
    if (kind === 'go') await submit(h, 'mew');
    else { const detail = kind === 'chip' ? { q: 'mew', illustrator: '' } : { q: '', illustrator: 'Foo' }; h.dispatchDocument('cardscope:search', { type: 'cardscope:search', detail }); h.context.search(detail.q, false, detail); await ticks(); }
    assert.deepEqual(stackOf(h), ['', expected], `${kind}：卡片還在載入`);
    h.run('browse.loading=false'); await ticks();
    assert.deepEqual(stackOf(h), ['', expected], `${kind}：載完也不改`);
  }
});

// ---- 卡片網址有版本無系列：卡牆開到所屬系列，且背景查詢期間操作不丟失 ----
function cardSeriesHarness(initialSearch, { catalogSeries = [], games = [{ id: 'pokemon', nameZh: '寶可夢' }, { id: 'yugioh', nameZh: '遊戲王' }, { id: 'onepiece', nameZh: '航海王' }], fetchImpl, wallGate } = {}) {
  const location = { origin: 'http://localhost', pathname: '/', search: initialSearch, hash: '', get href() { return this.origin + this.pathname + this.search + this.hash; } };
  const historyCalls = [], documentListeners = new Map(), windowListeners = new Map(), nodes = new Map(), fetchCalls = [];
  const initialParams = new URLSearchParams(initialSearch);
  const classList = () => { const s = new Set(); return { add(...xs) { xs.forEach(x => s.add(x)); }, remove(...xs) { xs.forEach(x => s.delete(x)); }, contains(x) { return s.has(x); } }; };
  const makeNode = (id, value = '') => {
    const listeners = new Map();
    const n = {
      id, value, style: {}, dataset: {}, classList: classList(), children: [], textContent: '',
      addEventListener(type, fn) { const a = listeners.get(type) || []; a.push(fn); listeners.set(type, a); },
      dispatchEvent(ev) { for (const fn of listeners.get(ev.type) || []) fn(ev); },
      querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; },
      after() {}, append() {}, prepend() {}, setAttribute() {}, removeAttribute() {}, focus() { this.focused = true; },
    };
    nodes.set(id, n);
    return n;
  };
  for (const id of ['browseRegion', 'rarityFilter', 'priceFilter', 'cardSort', 'q', 'go', 'modal', 'close', 'detail', 'cardZoom', 'main']) makeNode(id);
  nodes.get('browseRegion').value = initialParams.get('region') || 'all';
  nodes.get('priceFilter').value = initialParams.get('price') || 'all';
  nodes.get('cardSort').value = initialParams.get('sort') || 'number-asc';
  nodes.get('q').value = initialParams.get('q') || '';
  const document = {
    body: { dataset: {} },
    getElementById: id => nodes.get(id),
    querySelector: () => null,
    createElement: () => makeNode(`created-${nodes.size}`),
    addEventListener(type, fn) { const a = documentListeners.get(type) || []; a.push(fn); documentListeners.set(type, a); },
  };
  const applyUrl = url => { const p = new URL(url, location.origin); location.pathname = p.pathname; location.search = p.search; location.hash = p.hash; };
  const history = {
    state: { scrollY: 0 },
    replaceState(state, _u, url) { this.state = state; historyCalls.push({ method: 'replace', url, state }); applyUrl(url); },
    pushState(state, _u, url) { this.state = state; historyCalls.push({ method: 'push', url, state }); applyUrl(url); },
    back() { historyCalls.push({ method: 'back' }); },
  };
  const fetch = async (url, opts) => {
    fetchCalls.push(String(url));
    if (fetchImpl) return fetchImpl(String(url), opts);
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const context = vm.createContext({
    document, history, location, URL, URLSearchParams, console, setTimeout, clearTimeout, fetch,
    requestAnimationFrame: cb => { cb(); return 1; },
    window: null,
    C: { games, series: catalogSeries },
    game: initialParams.get('game') || 'all',
    siteView: '',
    browse: { seriesId: '', offset: 0, loading: false, hasMore: false },
    cardFilters: { rarity: 'all', price: 'all', sort: 'number-asc' },
    openCalls: [], openOptions: [], chooseCalls: [],
  });
  context.window = context;
  context.scrollTo = () => {};
  context.addEventListener = (type, fn) => { const a = windowListeners.get(type) || []; a.push(fn); windowListeners.set(type, a); };
  context.__wallGate = wallGate || null;
  vm.runInContext(`
    let activeDetailCardId = null;
    choose = async id => {
      const entry = window.cardscopeEntry;
      chooseCalls.push({ id, entry, region: document.getElementById('browseRegion').value, siteView });
      game = id;
      document.body.dataset.game = id;
      document.body.dataset.view = id !== 'all' ? 'game' : (siteView || 'landing');
      browse.seriesId = entry?.series || '';
      browse.all = Boolean(entry?.all);
      browse.loading = false;
      if (__wallGate && id !== 'all') {
        const gate = __wallGate;
        __wallGate = null;
        browse.loading = true;
        gate.then(() => { browse.loading = false; });
      }
    };
    openCard = async (id, options) => {
      openCalls.push(id); openOptions.push(options);
      activeDetailCardId = id;
      document.getElementById('modal').classList.add('open');
    };
  `, context);
  vm.runInContext(navigation, context);
  const flush = () => new Promise(r => setTimeout(r, 20));
  const dispatchDoc = (type, ev) => { for (const fn of documentListeners.get(type) || []) fn(ev); return ev; };
  const dispatchPopstate = () => Promise.all((windowListeners.get('popstate') || []).map(fn => fn({ type: 'popstate' })));
  const setSearch = search => { location.search = search; };
  return { context, nodes, historyCalls, fetchCalls, flush, dispatchDoc, dispatchPopstate, setSearch, run: code => vm.runInContext(code, context) };
}

test('卡片網址有版本、沒系列：查卡所屬系列並對齊卡牆，合併卡與明確 printing 皆選對，規範分享網址正確', async () => {
  const catalogSeries = [
    { id: 'pokemon-jp-s11', game: 'pokemon', region: 'JP' },
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
    { id: 'ygo-lob', game: 'yugioh', region: 'US' },
    { id: 'ygo-mrd', game: 'yugioh', region: 'US' },
  ];
  const merged = {
    id: 'jp-s11-101', game: { id: 'pokemon' }, region: 'JP', seriesId: 'pokemon-jp-s11',
    printings: [
      { id: 'p-jp', cardId: 'jp-s11-101', region: 'JP', seriesId: 'pokemon-jp-s11' },
      { id: 'p-tw', cardId: 'tw-s11-101', region: 'TW', seriesId: 'pokemon-tw-s11' },
    ],
  };
  for (const [search, cardData, wantSeries, wantRegion, wantShare] of [
    ['?game=pokemon&region=TW&card=tw-s11-101', { id: 'tw-s11-101', game: { id: 'pokemon' }, region: 'TW', seriesId: 'pokemon-tw-s11' }, 'pokemon-tw-s11', 'TW', 'http://localhost/?game=pokemon&card=tw-s11-101'],
    ['?game=pokemon&region=TW&card=tw-s11-101', merged, 'pokemon-tw-s11', 'TW', 'http://localhost/?game=pokemon&card=tw-s11-101'],
    ['?game=pokemon&region=TW&card=jp-s11-101', merged, 'pokemon-jp-s11', 'JP', 'http://localhost/?game=pokemon&card=jp-s11-101'],
    ['?game=pokemon&card=tw-s11-101', merged, 'pokemon-tw-s11', 'TW', 'http://localhost/?game=pokemon&card=tw-s11-101'],
    ['?game=yugioh&region=US&card=ygo-1&printing=p-2', {
      id: 'ygo-1', game: { id: 'yugioh' }, region: 'US', seriesId: 'ygo-lob',
      printings: [
        { id: 'p-1', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-lob' },
        { id: 'p-2', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-mrd' },
      ],
    }, 'ygo-mrd', 'US', 'http://localhost/?game=yugioh&card=ygo-1&printing=p-2'],
    ['?game=yugioh&region=US&card=ygo-1&printing=p-only', {
      id: 'ygo-1', game: { id: 'yugioh' }, region: 'US', seriesId: 'ygo-mrd', series: { id: 'ygo-mrd', officialCode: 'MRD' },
      printings: [{ id: 'p-only', cardId: 'ygo-1', region: 'US', seriesId: null, localSetCode: 'MRD' }],
    }, 'ygo-mrd', 'US', 'http://localhost/?game=yugioh&card=ygo-1&printing=p-only'],
  ]) {
    const h = cardSeriesHarness(search, { catalogSeries, fetchImpl: async () => ({ ok: true, json: async () => ({ data: cardData }) }) });
    await h.flush();
    assert.equal(h.fetchCalls.length, 1, search);
    assert.equal(h.context.chooseCalls.at(-1)?.entry?.series, wantSeries, search);
    assert.equal(h.nodes.get('browseRegion').value, wantRegion, search);
    assert.equal(new URLSearchParams(h.context.location.search).get('series'), wantSeries, search);
    assert.equal(h.run('window.cardShareUrl()'), wantShare, search);
  }
});

test('有明確系列、view=all 或搜尋／繪師頁不多查；卡片查詢失敗或遊戲不符不套用錯誤系列', async () => {
  for (const search of [
    '?game=pokemon&region=TW&series=pokemon-tw-s11&card=tw-s11-101',
    '?game=pokemon&region=TW&view=all&card=tw-s11-101',
    '?game=pokemon&region=TW&q=mew&card=tw-s11-101',
    '?game=pokemon&region=TW&illustrator=Arita&card=tw-s11-101',
  ]) {
    const h = cardSeriesHarness(search, {
      catalogSeries: [{ id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' }],
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: { id: 'tw-s11-101', game: 'pokemon', region: 'TW', seriesId: 'pokemon-tw-s11' } }) }),
    });
    h.context.search = async () => {};
    await h.flush();
    assert.equal(h.fetchCalls.length, 0, `${search} 不應多查`);
  }

  for (const [label, fetchImpl] of [
    ['fetch reject', async () => { throw new Error('network down'); }],
    ['HTTP 500', async () => ({ ok: false, status: 500, json: async () => ({ error: 'boom' }) })],
    ['invalid JSON', async () => ({ ok: true, json: async () => { throw new SyntaxError('bad json'); } })],
    ['game mismatch string', async () => ({ ok: true, json: async () => ({ data: { id: 'op-1', game: 'onepiece', region: 'JP', seriesId: 'op-10' } }) })],
    ['game mismatch object', async () => ({ ok: true, json: async () => ({ data: { id: 'op-1', game: { id: 'onepiece' }, region: 'JP', seriesId: 'op-10' } }) })],
    ['catalog series game mismatch', async () => ({ ok: true, json: async () => ({ data: { id: 'x-1', region: 'JP', seriesId: 'op-10' } }) })],
  ]) {
    const h = cardSeriesHarness('?game=pokemon&region=TW&card=tw-s11-101', {
      catalogSeries: [{ id: 'op-10', game: 'onepiece', region: 'JP' }],
      fetchImpl,
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null, `${label} 應走預設流程`);
    assert.equal(h.nodes.get('browseRegion').value, 'TW', `${label} 保留原本版本`);
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false, `${label} 不寫錯系列`);
  }
});

test('延遲背景查系列期間：換卡、關卡（按鈕與 Esc）、切版本、改版本、進收藏與 popstate 皆正常且遲到回應不蓋掉新操作', async () => {
  const catalogSeries = [
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
    { id: 'pokemon-jp-s11', game: 'pokemon', region: 'JP' },
    { id: 'onepiece-jp-op10', game: 'onepiece', region: 'JP' },
    { id: 'ygo-lob', game: 'yugioh', region: 'US' },
    { id: 'ygo-mrd', game: 'yugioh', region: 'US' },
  ];
  const makeDelayed = (search, cardPayload) => {
    let release;
    const h = cardSeriesHarness(search, {
      catalogSeries,
      fetchImpl: () => new Promise(resolve => {
        release = () => resolve({ ok: true, json: async () => ({ data: cardPayload }) });
      }),
    });
    return { h, release: () => release?.() };
  };
  const card101 = { id: 'tw-s11-101', game: { id: 'pokemon' }, region: 'TW', seriesId: 'pokemon-tw-s11' };

  // 1. 點另一張卡 103：畫面、網址與分享卡號皆為 103
  {
    const { h, release } = makeDelayed('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await h.flush();
    await h.run("openCard('tw-s11-103')");
    release();
    await h.flush();
    assert.equal(h.run('activeDetailCardId'), 'tw-s11-103');
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'tw-s11-103');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=tw-s11-103');
  }

  // 2. 按 × 與 Esc：一次關閉，遲到回應不重開也不寫回 101
  for (const via of ['close', 'esc']) {
    const { h, release } = makeDelayed('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await h.flush();
    if (via === 'close') h.nodes.get('close').dispatchEvent({ type: 'click' });
    else h.dispatchDoc('keydown', { type: 'keydown', key: 'Escape', target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
    assert.equal(h.nodes.get('modal').classList.contains('open'), false, `${via} 立即關閉`);
    assert.equal(new URLSearchParams(h.context.location.search).has('card'), false, `${via} 網址立刻移除 card`);
    release();
    await h.flush();
    assert.equal(h.nodes.get('modal').classList.contains('open'), false, `${via} 舊回應不重開`);
    assert.equal(h.run('activeDetailCardId'), null, `${via} 無殘留卡號`);
    assert.equal(new URLSearchParams(h.context.location.search).has('card'), false, `${via} 網址不回寫 card`);
  }

  // 3. 切換版本（換卡號與換 printing）：遲到回應不蓋回舊版／舊系列
  {
    const { h, release } = makeDelayed('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await h.flush();
    await h.run("openCard('jp-s11-101', { keepPosition: true, region: 'JP' })");
    release();
    await h.flush();
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'jp-s11-101');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=jp-s11-101');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false, '換版本後不套用舊版系列');
  }
  {
    const ygoCard = {
      id: 'ygo-1', game: { id: 'yugioh' }, region: 'US', seriesId: 'ygo-lob',
      printings: [
        { id: 'p-1', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-lob' },
        { id: 'p-2', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-mrd' },
      ],
    };
    const { h, release } = makeDelayed('?game=yugioh&region=US&card=ygo-1&printing=p-1', ygoCard);
    await h.flush();
    await h.run("openCard('ygo-1', { keepPosition: true, region: 'US', printingId: 'p-2' })");
    release();
    await h.flush();
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'p-2');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=yugioh&card=ygo-1&printing=p-2');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false, '換印刷後不套用舊印刷系列');
  }

  // 4. 等待期間手動切換 #browseRegion：不被舊回應改回原本版本與系列
  {
    const { h, release } = makeDelayed('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await h.flush();
    h.nodes.get('browseRegion').value = 'JP';
    h.nodes.get('browseRegion').dispatchEvent({ type: 'change' });
    await h.flush();
    release();
    await h.flush();
    assert.equal(h.nodes.get('browseRegion').value, 'JP');
    assert.equal(new URLSearchParams(h.context.location.search).get('region'), 'JP');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
  }

  // 5. 跳我的收藏：立即進入收藏且遲到回應不蓋掉
  {
    const { h, release } = makeDelayed('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await h.flush();
    await h.context.openView('collection');
    release();
    await h.flush();
    assert.equal(h.context.siteView, 'collection');
    assert.equal(h.nodes.get('modal').classList.contains('open'), false);
    assert.equal(h.context.location.search, '?view=collection');
  }

  // 6. popstate 切到航海王 OP10：保留 OP10，舊回應不覆蓋
  {
    const { h, release } = makeDelayed('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await h.flush();
    h.setSearch('?game=onepiece&region=JP&series=onepiece-jp-op10');
    await h.dispatchPopstate();
    release();
    await h.flush();
    assert.equal(h.context.game, 'onepiece');
    assert.equal(h.context.browse.seriesId, 'onepiece-jp-op10');
    assert.equal(h.context.location.search, '?game=onepiece&region=JP&series=onepiece-jp-op10');
  }
});

test('明確 printing 找不到或無法證實系列歸屬、以及明確地區無對應印刷時：保留原印刷與原地區，退回預設卡牆', async () => {
  const catalogSeries = [
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
    { id: 'pokemon-jp-s11', game: 'pokemon', region: 'JP' },
    { id: 'ygo-lob', game: 'yugioh', region: 'US' },
    { id: 'ygo-mrd', game: 'yugioh', region: 'US' },
  ];
  const lob = { id: 'lob-print', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-lob', localSetCode: 'LOB' };
  const mrdNull = { id: 'mrd-print', cardId: 'ygo-1', region: 'US', seriesId: null, localSetCode: 'MRD' };
  const jp = { id: 'jp-print', cardId: 'jp-s11-101', region: 'JP', seriesId: 'pokemon-jp-s11', localSetCode: 'S11' };

  // 1. 指定一般 printing ID 找不到：不可採用其他 printing（LOB）
  {
    const h = cardSeriesHarness('?game=yugioh&region=US&card=ygo-1&printing=missing-print', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: { id: 'ygo-1', game: { id: 'yugioh' }, region: 'US', seriesId: 'ygo-lob', printings: [lob] } }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null, '找不到 printing 應走預設卡牆');
    assert.equal(h.nodes.get('browseRegion').value, 'US');
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'missing-print');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=yugioh&card=ygo-1&printing=missing-print');
  }

  // 2. 指定 printing 有命中但 seriesId 為 null，同地區不同彈不可借頂層系列
  {
    const h = cardSeriesHarness('?game=yugioh&region=US&card=ygo-1&printing=mrd-print', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: { id: 'ygo-1', game: { id: 'yugioh' }, region: 'US', seriesId: 'ygo-lob', series: { id: 'ygo-lob', officialCode: 'LOB' }, printings: [lob, mrdNull] } }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null, '無法證實系列歸屬應走預設卡牆');
    assert.equal(h.nodes.get('browseRegion').value, 'US');
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'mrd-print');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=yugioh&card=ygo-1&printing=mrd-print');
  }

  // 3. 明確地區 TW 但 API 只回同作品 JP 印刷：保留 TW，不可改寫為 JP 與 JP 系列
  {
    const h = cardSeriesHarness('?game=pokemon&region=TW&card=tw-s11-101', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: { id: 'jp-s11-101', game: { id: 'pokemon' }, region: 'JP', seriesId: 'pokemon-jp-s11', printings: [jp] } }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null, '明確地區無相符列應走預設卡牆');
    assert.equal(h.nodes.get('browseRegion').value, 'TW', '保留原本明確地區 TW');
    assert.equal(new URLSearchParams(h.context.location.search).get('region'), 'TW');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
  }
});

test('第二等待點（所屬系列已查完、卡牆請求未完成）：換卡、關卡（按鈕與 Esc）、切版本／printing、進收藏與 popstate 皆不被舊回應蓋掉，且不多打卡牆', async () => {
  const catalogSeries = [
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
    { id: 'pokemon-jp-s11', game: 'pokemon', region: 'JP' },
    { id: 'onepiece-jp-op10', game: 'onepiece', region: 'JP' },
    { id: 'ygo-lob', game: 'yugioh', region: 'US' },
    { id: 'ygo-mrd', game: 'yugioh', region: 'US' },
  ];
  const card101 = {
    id: 'tw-s11-101', game: { id: 'pokemon' }, region: 'TW', seriesId: 'pokemon-tw-s11',
    printings: [
      { id: 'jp-print', cardId: 'jp-s11-101', region: 'JP', seriesId: 'pokemon-jp-s11' },
      { id: 'tw-print', cardId: 'tw-s11-101', region: 'TW', seriesId: 'pokemon-tw-s11' },
    ],
  };
  const ygoCard = {
    id: 'ygo-1', game: { id: 'yugioh' }, region: 'US', seriesId: 'ygo-lob',
    printings: [
      { id: 'lob-print', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-lob' },
      { id: 'mrd-print', cardId: 'ygo-1', region: 'US', seriesId: 'ygo-mrd' },
    ],
  };
  const makeWallHeld = (search, cardPayload) => {
    let releaseWall;
    const wallGate = new Promise(resolve => { releaseWall = resolve; });
    const h = cardSeriesHarness(search, {
      catalogSeries,
      wallGate,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: cardPayload }) }),
    });
    return { h, releaseWall: () => releaseWall?.() };
  };
  const settle = () => new Promise(r => setTimeout(r, 80));

  // 1. 換卡 103：畫面、網址、分享皆為 103，卡牆維持 pokemon-tw-s11 且只呼叫一次 choose
  {
    const { h, releaseWall } = makeWallHeld('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await settle();
    assert.equal(h.context.browse.loading, true);
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-s11');
    await h.run("openCard('tw-s11-103')");
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'tw-s11-103', '卡牆未完成前網址已更新');
    releaseWall();
    await settle();
    assert.equal(h.run('activeDetailCardId'), 'tw-s11-103');
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-s11');
    assert.equal(new URLSearchParams(h.context.location.search).get('series'), 'pokemon-tw-s11');
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'tw-s11-103');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=tw-s11-103');
    assert.equal(h.context.chooseCalls.length, 1, '詳情換卡不多打一輪卡牆');
  }

  // 2. 關閉（#close 與 Esc）：立即關閉並清網址，卡牆完成後不重開
  for (const via of ['close', 'esc']) {
    const { h, releaseWall } = makeWallHeld('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await settle();
    if (via === 'close') h.nodes.get('close').dispatchEvent({ type: 'click' });
    else h.dispatchDoc('keydown', { type: 'keydown', key: 'Escape', target: null, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
    assert.equal(h.nodes.get('modal').classList.contains('open'), false, `${via} 立即關閉`);
    assert.equal(new URLSearchParams(h.context.location.search).has('card'), false, `${via} 網址立刻清 card`);
    releaseWall();
    await settle();
    assert.equal(h.nodes.get('modal').classList.contains('open'), false, `${via} 卡牆完成不重開`);
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-s11');
    assert.equal(new URLSearchParams(h.context.location.search).get('series'), 'pokemon-tw-s11');
    assert.equal(new URLSearchParams(h.context.location.search).has('card'), false);
    assert.equal(h.context.chooseCalls.length, 1);
  }

  // 3. 切版本（jp-s11-101）與切 printing（mrd-print）：卡牆維持原系列且不多查
  {
    const { h, releaseWall } = makeWallHeld('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await settle();
    await h.run("openCard('jp-s11-101', { keepPosition: true, region: 'JP', printingId: 'jp-print' })");
    releaseWall();
    await settle();
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-s11');
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'jp-s11-101');
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'jp-print');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=jp-s11-101&printing=jp-print');
    assert.equal(h.context.chooseCalls.length, 1);
  }
  {
    const { h, releaseWall } = makeWallHeld('?game=yugioh&region=US&card=ygo-1&printing=lob-print', ygoCard);
    await settle();
    await h.run("openCard('ygo-1', { keepPosition: true, region: 'US', printingId: 'mrd-print' })");
    releaseWall();
    await settle();
    assert.equal(h.context.browse.seriesId, 'ygo-lob');
    assert.equal(new URLSearchParams(h.context.location.search).get('series'), 'ygo-lob');
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'mrd-print');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=yugioh&card=ygo-1&printing=mrd-print');
    assert.equal(h.context.chooseCalls.length, 1);
  }

  // 4. 進收藏：立即進收藏，舊卡牆完成不覆蓋
  {
    const { h, releaseWall } = makeWallHeld('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await settle();
    await h.context.openView('collection');
    releaseWall();
    await settle();
    assert.equal(h.context.siteView, 'collection');
    assert.equal(h.nodes.get('modal').classList.contains('open'), false);
    assert.equal(h.context.location.search, '?view=collection');
  }

  // 5. popstate 到航海王 OP10：立即還原 OP10，舊卡牆完成不覆蓋
  {
    const { h, releaseWall } = makeWallHeld('?game=pokemon&region=TW&card=tw-s11-101', card101);
    await settle();
    h.setSearch('?game=onepiece&region=JP&series=onepiece-jp-op10');
    await h.dispatchPopstate();
    releaseWall();
    await settle();
    assert.equal(h.context.game, 'onepiece');
    assert.equal(h.context.browse.seriesId, 'onepiece-jp-op10');
    assert.equal(h.context.location.search, '?game=onepiece&region=JP&series=onepiece-jp-op10');
  }
});

test('永久作品 ID（實際 canonicalizeCatalog／sitemap 與多區合併作品）：無地區、有地區、缺地區與明確 printing 皆對齊規則且不放寬實體卡限制', async () => {
  const { canonicalizeCatalog } = await import('../providers/catalog-core.mjs');
  const { cardSitemapEntries, mergeCardSitemapRows } = await import('../providers/seo.mjs');

  // 1. 受追蹤 data/catalog.json 經 canonicalizeCatalog 與 sitemap 產生的噴火龍永久連結
  {
    const catalog = canonicalizeCatalog(JSON.parse(await readFile(new URL('../data/catalog.json', import.meta.url), 'utf8')));
    const chosen = catalog.cards.find(c => c.id === 'pokemon-charizard-base-set-4');
    assert.ok(chosen, 'catalog.json 應包含噴火龍作品');
    const gameRow = catalog.games.find(g => g.id === chosen.game);
    const seriesRow = catalog.series.find(s => s.id === chosen.seriesId);
    const data = { ...chosen, game: gameRow, series: seriesRow };
    const [link] = cardSitemapEntries('https://fixture.invalid', mergeCardSitemapRows([
      { id: chosen.physicalCardIds[0], canonical_id: chosen.id, game_id: gameRow.id, name_en: 'Charizard' },
    ]));
    assert.equal(new URL(link.loc).search, '?game=pokemon&card=pokemon-charizard-base-set-4');
    const h = cardSeriesHarness(new URL(link.loc).search, {
      catalogSeries: catalog.series,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry?.series, 'pokemon-base1-us');
    assert.equal(h.nodes.get('browseRegion').value, 'US');
    assert.equal(h.context.location.search, '?game=pokemon&region=US&series=pokemon-base1-us&card=pokemon-charizard-base-set-4');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=pokemon-charizard-base-set-4');
  }

  // 2. 多區合併作品（無地區、有地區、缺地區、指定不存在 printing，以及實體卡不借別區系列）
  const catalogSeries = [
    { id: 'pokemon-jp-s11', game: 'pokemon', region: 'JP' },
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
  ];
  const jp = { id: 'jp-print', cardId: 'jp-s11-101', region: 'JP', language: 'ja-JP', seriesId: 'pokemon-jp-s11' };
  const tw = { id: 'tw-print', cardId: 'tw-s11-101', region: 'TW', language: 'zh-Hant-TW', seriesId: 'pokemon-tw-s11' };
  const canonicalWork = {
    id: 'pokemon-canonical-s11-101',
    canonicalId: 'pokemon-canonical-s11-101',
    physicalCardIds: ['jp-s11-101', 'tw-s11-101'],
    referencePrintingId: 'jp-print',
    game: { id: 'pokemon' },
    region: 'JP',
    language: 'ja-JP',
    seriesId: 'pokemon-jp-s11',
    printings: [jp, tw],
  };

  // 2a. 無地區作品連結：依 referencePrintingId 開 JP 系列，維持作品分享連結
  {
    const h = cardSeriesHarness('?game=pokemon&card=pokemon-canonical-s11-101', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: canonicalWork }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry?.series, 'pokemon-jp-s11');
    assert.equal(h.nodes.get('browseRegion').value, 'JP');
    assert.equal(h.context.location.search, '?game=pokemon&region=JP&series=pokemon-jp-s11&card=pokemon-canonical-s11-101');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=pokemon-canonical-s11-101');
  }

  // 2b. 有地區 TW 的作品連結：依作品內 TW 印刷開 TW 系列，維持作品分享連結
  {
    const h = cardSeriesHarness('?game=pokemon&region=TW&card=pokemon-canonical-s11-101', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: canonicalWork }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry?.series, 'pokemon-tw-s11');
    assert.equal(h.nodes.get('browseRegion').value, 'TW');
    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-s11&card=pokemon-canonical-s11-101');
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=pokemon-canonical-s11-101');
  }

  // 2c. 有地區 US 但作品只有 JP/TW 印刷：保留 US 並退回預設卡牆，不借 JP/TW
  {
    const h = cardSeriesHarness('?game=pokemon&region=US&card=pokemon-canonical-s11-101', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: canonicalWork }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null);
    assert.equal(h.nodes.get('browseRegion').value, 'US');
    assert.equal(new URLSearchParams(h.context.location.search).get('region'), 'US');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
  }

  // 2d. 作品連結帶不存在的明確 printing：保留 printing 走預設卡牆，不借其他印刷系列
  {
    const h = cardSeriesHarness('?game=pokemon&card=pokemon-canonical-s11-101&printing=missing-print', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: canonicalWork }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null);
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'missing-print');
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=pokemon-canonical-s11-101&printing=missing-print');
  }

  // 2e. 實體卡號自身當 canonicalId 且缺對應印刷時，不可借同作品他版印刷系列
  {
    const physicalMissingOwn = {
      ...canonicalWork,
      id: 'tw-s11-101',
      canonicalId: 'tw-s11-101',
      physicalCardIds: ['tw-s11-101', 'jp-s11-101'],
      printings: [jp],
    };
    const h = cardSeriesHarness('?game=pokemon&card=tw-s11-101', {
      catalogSeries,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: physicalMissingOwn }) }),
    });
    await h.flush();
    assert.equal(h.context.chooseCalls.at(-1)?.entry, null);
    assert.equal(new URLSearchParams(h.context.location.search).has('series'), false);
  }
});

test('過期同遊戲被動 cardscope:browse（兩種放行順序）與側欄切換：不可用 activeDetailCardId 蓋掉已切換的版本、printing、分享與分頁', async () => {
  const catalogSeries = [
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
    { id: 'pokemon-tw-new', game: 'pokemon', region: 'TW' },
    { id: 'pokemon-jp-s11', game: 'pokemon', region: 'JP' },
  ];
  const card101 = {
    id: 'tw-s11-101', game: { id: 'pokemon' }, region: 'TW', seriesId: 'pokemon-tw-s11',
    printings: [
      { id: 'jp-print', cardId: 'jp-s11-101', region: 'JP', seriesId: 'pokemon-jp-s11' },
      { id: 'tw-print', cardId: 'tw-s11-101', region: 'TW', seriesId: 'pokemon-tw-s11' },
    ],
  };

  for (const order of ['series-first', 'wall-first']) {
    let releaseSeries;
    const h = cardSeriesHarness('?game=pokemon&region=TW&card=tw-s11-101', {
      catalogSeries,
      fetchImpl: () => new Promise(resolve => {
        releaseSeries = () => resolve({ ok: true, json: async () => ({ data: card101 }) });
      }),
    });
    // 模擬真實 ui-enhancements.js：keepPosition:true 時 activeDetailCardId 保持原本的列表定位 ID（tw-s11-101）
    h.run(`
      const _origOpen = openCard;
      openCard = async (id, options) => {
        const prev = activeDetailCardId;
        await _origOpen(id, options);
        if (options?.keepPosition && prev) activeDetailCardId = prev;
      };
    `);
    // 等候初始 earlyCard 與 series 查詢掛住
    await h.flush();
    assert.equal(h.run('activeDetailCardId'), 'tw-s11-101');
    // 還原途中切到 JP 版本（keepPosition:true，保留 activeDetailCardId='tw-s11-101'）
    await h.run("window.openCard('jp-s11-101', { keepPosition: true, region: 'JP', printingId: 'jp-print' })");
    assert.equal(h.run('activeDetailCardId'), 'tw-s11-101', `${order}: activeDetailCardId 應保留定位 ID`);
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'jp-s11-101');
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'jp-print');

    const fireStaleBrowse = () => h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
    if (order === 'wall-first') {
      fireStaleBrowse();
      assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'jp-s11-101');
      assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'jp-print');
      releaseSeries();
      await h.flush();
    } else {
      releaseSeries();
      await h.flush();
      h.run("browse.seriesId='pokemon-tw-new'");
      h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
      const writesBefore = h.historyCalls.length;
      fireStaleBrowse();
      assert.equal(h.historyCalls.length, writesBefore, '網址未變動時，過期被動 cardscope:browse 不應多寫一次 replaceState');
    }
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'jp-s11-101', `${order}: 網址維持已切版本`);
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'jp-print', `${order}: 網址維持已切 printing`);
    assert.equal(h.run('window.cardShareUrl()'), 'http://localhost/?game=pokemon&card=jp-s11-101&printing=jp-print', `${order}: 分享維持已切版本與 printing`);

    // 側欄主動切系列（push:true）仍保留已切版本與 printing；關閉詳情後被動事件不可把卡片寫回網址
    h.run("browse.seriesId='pokemon-tw-s11'; browse.offset=96");
    h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
    assert.equal(new URLSearchParams(h.context.location.search).get('pages'), '2', `${order}: 被動事件不覆蓋已載入分頁`);
    h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: true } });
    assert.equal(new URLSearchParams(h.context.location.search).get('card'), 'jp-s11-101');
    assert.equal(new URLSearchParams(h.context.location.search).get('printing'), 'jp-print');
    assert.equal(new URLSearchParams(h.context.location.search).has('pages'), false, '主動切系列回到第一頁');
    h.nodes.get('close').dispatchEvent({ type: 'click' });
    assert.equal(new URLSearchParams(h.context.location.search).has('card'), false);
    assert.equal(new URLSearchParams(h.context.location.search).has('printing'), false);
    fireStaleBrowse();
    assert.equal(new URLSearchParams(h.context.location.search).has('card'), false, '關閉詳情後被動事件不可把舊卡寫回');
  }
});

test('卡牆還原期間主動選新系列：立即 push 新歷程並作廢舊還原，兩種放行順序與被動事件皆不覆蓋原頁，Back 回原遊戲頁、Forward 回新系列', async () => {
  const catalogSeries = [
    { id: 'pokemon-tw-s11', game: 'pokemon', region: 'TW' },
    { id: 'pokemon-tw-new', game: 'pokemon', region: 'TW' },
  ];
  const card101 = { id: 'tw-s11-101', game: 'pokemon', region: 'TW', seriesId: 'pokemon-tw-s11' };
  const settle = () => new Promise(r => setTimeout(r, 80));

  // 1. 關閉詳情後點新系列（兩種放行順序：new-first 與 old-first）
  for (const order of ['new-first', 'old-first']) {
    let releaseOldWall;
    const oldWallGate = new Promise(resolve => { releaseOldWall = resolve; });
    const h = cardSeriesHarness('?game=pokemon&region=TW&card=tw-s11-101', {
      catalogSeries,
      wallGate: oldWallGate,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: card101 }) }),
    });
    await settle();
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-s11');
    assert.equal(h.context.browse.loading, true);

    // 等待期間收到被動事件不可推入歷程
    const pushesBeforePassive = h.historyCalls.filter(c => c.method === 'push').length;
    h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
    assert.equal(h.historyCalls.filter(c => c.method === 'push').length, pushesBeforePassive, `${order}: 被動事件不可推入歷程`);

    // 關閉詳情（原遊戲頁保留已解析系列 ?game=pokemon&region=TW&series=pokemon-tw-s11）
    h.nodes.get('close').dispatchEvent({ type: 'click' });
    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-s11');
    const callsAfterClose = h.historyCalls.length;

    // 點擊新系列：主動發出 cardscope:browse { push: true }
    h.run("browse.seriesId='pokemon-tw-new'; browse.loading=true");
    h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: true } });
    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-new', `${order}: 主動選系列立即更新網址`);
    assert.deepEqual(
      h.historyCalls.slice(callsAfterClose).map(c => c.method),
      ['push'],
      `${order}: 新系列應只推入一次歷程，不可覆蓋原遊戲頁`,
    );

    if (order === 'new-first') {
      h.run('browse.loading=false');
      h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
      releaseOldWall();
      await settle();
      h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
    } else {
      releaseOldWall();
      await settle();
      h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
      h.run('browse.loading=false');
      h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: false } });
    }

    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-new', `${order}: 舊卡牆與被動完成不可改回舊網址`);
    assert.equal(h.historyCalls.filter(c => c.method === 'push').length, 1, `${order}: 整個流程只 push 一次`);
    assert.equal(h.historyCalls.slice(callsAfterClose).length, 1, `${order}: 舊 restore 與冗餘被動事件不再補寫 replaceState`);

    // Back 回到原遊戲頁系列 ?game=pokemon&region=TW&series=pokemon-tw-s11，Forward 回到新系列
    h.setSearch('?game=pokemon&region=TW&series=pokemon-tw-s11');
    await h.dispatchPopstate();
    await settle();
    assert.equal(h.context.game, 'pokemon');
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-s11');
    assert.equal(h.nodes.get('modal').classList.contains('open'), false);
    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-s11');

    h.setSearch('?game=pokemon&region=TW&series=pokemon-tw-new');
    await h.dispatchPopstate();
    await settle();
    assert.equal(h.context.browse.seriesId, 'pokemon-tw-new');
    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-new');
  }

  // 2. 詳情仍開啟時直接主動選新系列（對應 active-pending 測例）：push 新歷程並保留 card，舊還原不覆蓋
  {
    let releaseOldWall;
    const oldWallGate = new Promise(resolve => { releaseOldWall = resolve; });
    const h = cardSeriesHarness('?game=pokemon&region=TW&card=tw-s11-101', {
      catalogSeries,
      wallGate: oldWallGate,
      fetchImpl: async () => ({ ok: true, json: async () => ({ data: card101 }) }),
    });
    await settle();
    h.run("browse.seriesId='pokemon-tw-new'; browse.loading=false");
    h.dispatchDoc('cardscope:browse', { type: 'cardscope:browse', detail: { push: true } });
    releaseOldWall();
    await settle();
    assert.deepEqual(h.historyCalls.map(c => c.method), ['push']);
    assert.equal(h.context.location.search, '?game=pokemon&region=TW&series=pokemon-tw-new&card=tw-s11-101');
  }

  // 3. pageTurn 換頁動畫期間（restoring=true 且 restoringState=null）仍擋下主動 cardscope:browse，不影響第二批換遊戲策略
  {
    const h = navigationHarness('?view=collection', catalogSeries, [{ id: 'pokemon', nameZh: '寶可夢' }]);
    await h.flush();
    let releaseTurn;
    h.context.CardScopeEffects = { pageTurn: run => new Promise(resolve => { releaseTurn = () => resolve(run()); }) };
    h.setSearch('?game=pokemon&region=TW');
    const turning = h.dispatchPopstate();
    const pushesDuringTurn = h.historyCalls.filter(c => c.method === 'push').length;
    h.run("browse.seriesId='pokemon-tw-new'");
    h.dispatchDocument('cardscope:browse', { type: 'cardscope:browse', detail: { push: true } });
    assert.equal(h.historyCalls.filter(c => c.method === 'push').length, pushesDuringTurn, 'pageTurn 轉場期間不應提前 push');
    releaseTurn();
    await turning;
  }
});
