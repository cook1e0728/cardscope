import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

// 首頁「最新｜最夯｜最熱」（home-rails.js）：標記跳脫、ARIA、鍵盤、預設分頁、API 失敗／空資料時的空白狀態。
const read=name=>readFile(new URL(`../${name}`,import.meta.url),'utf8');
const [html,railsSrc,moversSrc,css]=await Promise.all(['index.html','home-rails.js','price-movers.js','look-v2.css'].map(read));
const tick=()=>new Promise(resolve=>setImmediate(resolve));

const moverRow=(i,extra={})=>({cardId:`pokemon-up-${i}`,name:`漲幅卡 ${i}`,cardNumber:`${i}/100`,seriesCode:'SV5',changePercent:80-i,imageUrl:`https://img.example/${i}.png`,from:{date:'2026-10-29',amount:10,amountTwd:350},to:{date:'2026-11-11',amount:18,amountTwd:630},...extra});
const moverBody=(n=6)=>({data:{up:Array.from({length:n},(_,i)=>moverRow(i+1)),down:Array.from({length:n},(_,i)=>moverRow(i+1,{changePercent:-30,cardId:`pokemon-down-${i}`}))},meta:{windowDays:14,minAmount:5,note:''}});
const eventBody={data:[{date:'2099-12-01',game:'pokemon',title:'<script>1</script>新彈'},{date:'2026-01-01',game:'yugioh',title:'舊聞'},null,{date:3,title:'壞資料'}],meta:{}};
const prizeRow=(i,extra={})=>({cardId:`onepiece-op17-${i}`,name:`大獎卡 ${i}`,cardNumber:`OP17-11${i}`,rarity:'SEC',altArt:false,seriesCode:'OP-17',game:'onepiece',imageUrl:`https://img.example/p${i}.png`,...extra});
const prizes=(games,pinned=[])=>({pinned,games,meta:{windowDays:90}});
const hotRow=(i,extra={})=>({cardId:`pokemon-hot-${i}`,name:`熱門卡 ${i}`,nameJa:'ホット',cardNumber:`${i}/190`,seriesCode:'SV6a',seriesName:'夜之狂亂',game:'pokemon',imageUrl:`https://img.example/h${i}.png`,...extra});

// 兩支 script 跑在同一個假的 window 裡（和瀏覽器一樣：home-rails 向 price-movers 要共用的請求）。
function load({responses={},doc,runTimers=false}={}){
  const calls=[],ctx={infoTip:(label,body)=>`[ⓘ ${label}|${body}]`,setTimeout:runTimers?(fn=>{fn();return 0}):(()=>0),document:doc};
  ctx.window=ctx;
  ctx.fetch=url=>{calls.push(url);const r=responses[url];return r instanceof Error?Promise.reject(r):Promise.resolve(r||{ok:false,status:404,json:async()=>({})})};
  vm.createContext(ctx);
  vm.runInContext(moversSrc,ctx);vm.runInContext(railsSrc,ctx);
  return {ctx,calls,rails:ctx.homeRails};
}
const ok=body=>({ok:true,status:200,json:async()=>body});

test('最熱：空資料與讀取中的空白狀態；兔子素材用 BRAND_RABBIT 的檔案，一句話說明',()=>{
  const {rails}=load();
  const empty=rails.hotPanel({rows:[],meta:{}});
  assert.match(empty,/rails-empty/);
  assert.match(empty,/src="\/assets\/brand\/web\/rabbit-offline\.webp" alt=""/,'裝飾圖，alt 留空');
  assert.match(empty,/熱門排行統計中，累積幾天後就會出現/);
  assert.doesNotMatch(empty,/trend-card/);
  assert.match(rails.hotPanel(undefined),/讀取中/);
  assert.doesNotMatch(rails.hotPanel(undefined),/rails-empty/,'還沒回應時不能先說「統計中」');
});

test('最熱：ⓘ 寫明依本站被開啟次數、不記錄是誰開的；meta 的數字被轉成數字',()=>{
  const {rails}=load();
  const html=rails.hotPanel({rows:[hotRow(1)],meta:{windowDays:7,minOpens:3}});
  assert.match(html,/\[ⓘ 熱門排行的算法\|/);
  assert.match(html,/依本站近 7 天卡片被開啟的次數排序，不記錄是誰開的/);
  assert.match(html,/至少 3 次/);
  const evil=rails.hotPanel({rows:[],meta:{windowDays:'7<script>',minOpens:'<b>'}});
  assert.doesNotMatch(evil,/<script|NaN|門檻/);
  assert.match(evil,/近 7 天/);
});

test('最熱：卡名、卡號、圖片網址都跳脫；點卡用 data-do="openCard"，沒有行內事件',()=>{
  const {rails}=load();
  const out=rails.hotPanel({rows:[hotRow(1,{name:'<img src=x onerror=alert(1)>',cardId:'a"b',imageUrl:'https://x/"><script>1</script>',seriesName:'<i>',cardNumber:'<u>'}),hotRow(2,{imageUrl:null})],meta:{}});
  assert.doesNotMatch(out,/<img src=x|<script|<i>|<u>/);
  assert.match(out,/&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(out,/data-do="openCard" data-arg="a&quot;b"/);
  assert.doesNotMatch(out.replace(/"[^"]*"/g,'""'),/<[^>]*\son[a-z]+=/,'屬性值外沒有 onXXX=（卡名裡的 onerror= 已被跳脫在 alt 裡）');
  assert.match(out,/data-img-error="swap-hidden"/,'圖片失敗退回既有的 swap-hidden');
  assert.match(out,/圖片待補/,'沒有圖網址時直接顯示待補');
});

test('最夯＝本彈大獎：遊戲膠囊切換、顯示系列名、手動置頂排最前、異圖有標記、ⓘ 寫明挑法、留著去行情頁的連結',()=>{
  const {rails}=load();
  const body=prizes([{game:'onepiece',seriesName:'世界最強的戰士',data:[prizeRow(1,{altArt:true}),prizeRow(2)]},{game:'pokemon',seriesName:'30th CELEBRATION',data:[prizeRow(3,{game:'pokemon',rarity:'SAR',referencePrice:{amountTwd:1234.4}})]}],[prizeRow(9,{name:'置頂卡'})]);
  const outPinned=rails.trendingPanel(body);
  assert.match(outPinned,/本彈大獎/);
  assert.match(outPinned,/data-prize-game="pinned" aria-pressed="true"/,'手動置頂排第一顆膠囊並預設選中');
  assert.match(outPinned,/置頂卡/);
  assert.match(outPinned,/data-prize-game="onepiece"/);
  assert.match(outPinned,/data-prize-game="pokemon"/);
  const outOp=rails.trendingPanel(body,{},'onepiece');
  assert.equal(outOp.match(/<article class="prize-card"/g).length,2);
  assert.match(outOp,/世界最強的戰士/);
  assert.match(outOp,/<span class="tc-alt">異圖<\/span>/,'異圖標在卡圖角上');
  assert.match(outOp,/<span class="card-rarity" data-tier="top">SEC<\/span>/);
  assert.match(outOp,/data-do="openCard" data-arg="onepiece-op17-1"/);
  const numberedAlt=rails.trendingPanel(prizes([{game:'onepiece',seriesName:'OP-17',data:[prizeRow(1,{cardId:'onepiece-official-op17-118-p2',altArt:true}),prizeRow(2,{cardId:'onepiece-official-op17-119-p1',altArt:false})]}]));
  assert.match(numberedAlt,/<span class="tc-alt">異圖 2<\/span>/,'cardId 結尾 -p2 顯示異圖 2');
  assert.match(numberedAlt,/<span class="tc-alt">異圖 1<\/span>/,'cardId 結尾 -p1 顯示異圖 1');
  const outPk=rails.trendingPanel(body,{},'pokemon');
  assert.match(outPk,/<span class="prize-price mono-num">NT\$ 1,234<\/span><small class="prize-price-note">參考價（約）<\/small>/,'寶可夢有參考價才顯示，金額採 NT$ 千分位');
  const tiers=rails.trendingPanel(prizes([{game:'union-arena',seriesName:'x',data:[prizeRow(1,{rarity:'SR★★★'}),prizeRow(2,{rarity:'SR★★★'}),prizeRow(3,{rarity:'SR★★'}),prizeRow(4,{rarity:'SR★'}),prizeRow(5,{rarity:'UR'})]}]));
  assert.deepEqual([...tiers.matchAll(/data-tier="(\w+)"/g)].map(m=>m[1]),['top','top','high','mid','mid'],'每排第一種稀有度金、第二種銀、其餘銅');
  assert.match(rails.trendingPanel(prizes([{game:'pokemon',seriesName:'x',data:[prizeRow(4,{game:'pokemon',referencePrice:{amountTwd:840},priceRegion:'JP'})]}])),/NT\$ 840<\/span><small class="prize-price-note">日版參考價（約）/,'借日版價格要寫明');
  assert.match(rails.trendingPanel(prizes([{game:'pokemon',seriesName:'x',data:[prizeRow(4,{game:'pokemon'})]}])),/<span class="prize-price is-none">—<\/span><small class="prize-price-note">目前沒有參考價<\/small>/,'寶可夢沒有參考價也佔同一個位置，卡片排版一致');
  assert.doesNotMatch(outOp,/prize-price/,'其他遊戲不放價格');
  assert.match(outOp,/\[ⓘ 本彈大獎怎麼挑\|[^\]]*近 90 天[^\]]*參考價不是成交價/);
  assert.match(outOp,/<a class="text-action" href="\/\?view=market#trendsSection" data-spa>看參考價漲跌 →<\/a>/);
});

test('最夯：讀取中與沒有資料時各一句話；卡名、系列名跳脫',()=>{
  const {rails}=load();
  assert.match(rails.trendingPanel(undefined),/讀取中/);
  assert.match(rails.trendingPanel(prizes([])),/近期沒有新彈的大獎資料/);
  const evil=rails.trendingPanel(prizes([{game:'onepiece',seriesName:'<i>x</i>',data:[prizeRow(1,{name:'<script>1</script>',cardId:'a"b'})]}]));
  assert.doesNotMatch(evil,/<script>|<i>/);
  assert.match(evil,/data-arg="a&quot;b"/);
});

test('本彈大獎：一彈有多個版本時出現日版／台版切換，預設第一個；picks 換版本時卡與系列名一起換',()=>{
  const {rails}=load();
  const jp=[1,2,3].map(i=>prizeRow(i,{cardId:`jp-${i}`})),tw=[4,5,6].map(i=>prizeRow(i,{cardId:`tw-${i}`}));
  const g={game:'pokemon',region:'JP',seriesName:'日版名',data:jp,versions:[{region:'JP',seriesName:'日版名',data:jp},{region:'TW',seriesName:'台版名',data:tw}]};
  const html=rails.trendingPanel(prizes([g]));
  assert.match(html,/data-prize-region="pokemon" data-region="JP" aria-pressed="true"/);
  assert.match(html,/data-region="TW" aria-pressed="false"[^>]*>台版</);
  assert.match(html,/data-arg="jp-1"/);assert.doesNotMatch(html,/data-arg="tw-4"/);
  const picked=rails.trendingPanel(prizes([g]),{pokemon:'TW'});
  assert.match(picked,/data-arg="tw-4"/);assert.match(picked,/台版名/);assert.doesNotMatch(picked,/data-arg="jp-1"/);
  assert.doesNotMatch(rails.trendingPanel(prizes([{...g,versions:undefined}])),/data-prize-region/,'只有一個版本就不出切換');
});

// ---- init：用最小的假 DOM 走一遍三排的載入、失敗路徑與 ☆ ----
function fakeDom(){
  const panels=Object.fromEntries(['latest','hot','movers','binder','trending'].map(id=>[id,{hidden:false,innerHTML:'',focused:false,focus(){this.focused=true}}]));
  const eventsEl={hidden:true,innerHTML:''};
  const handlers={},buttons=[];
  const section={dataset:{},addEventListener:(type,fn)=>{const prev=handlers[type];handlers[type]=prev?event=>{prev(event);fn(event)}:fn}};
  const doc={getElementById:id=>id==='homeRails'?section:id==='homeEvents'?eventsEl:id.startsWith('railsPanel-')?panels[id.slice(11)]:null,querySelectorAll:()=>buttons};
  return {doc,panels,eventsEl,section,handlers,buttons,visible:()=>Object.keys(panels).filter(id=>!panels[id].hidden)};
}

test('W28 首頁 Bento：熱門、漲跌榜、本彈大獎、時事皆請求真實 API 並正確呈現',async()=>{
  const dom=fakeDom();
  const {calls}=load({doc:dom.doc,responses:{
    '/api/hot-cards':ok({data:[1,2,3,4,5,6].map(i=>hotRow(i)),meta:{windowDays:7,minOpens:3}}),
    '/api/pack-prizes':ok(prizes([{game:'onepiece',seriesName:'OP-17',data:[1,2,3,4,5,6].map(i=>prizeRow(i))}])),
    '/api/price-movers':ok(moverBody()),
    '/api/market-events':ok(eventBody)
  }});
  assert.match(dom.panels.hot.innerHTML,/讀取中/,'資料回來前先說讀取中');
  await tick();await tick();await tick();
  assert.deepEqual(dom.visible(),['latest','hot','movers','binder','trending']);
  assert.match(dom.panels.hot.innerHTML,/熱門卡 1/);
  assert.match(dom.panels.movers.innerHTML,/漲跌榜/);
  assert.match(dom.panels.movers.innerHTML,/NT\$ 630/);
  assert.match(dom.panels.trending.innerHTML,/大獎卡 1/);
  assert.equal(dom.eventsEl.hidden,false);
  assert.equal(calls.filter(url=>url==='/api/price-movers').length,1);
  assert.equal(calls.filter(url=>url==='/api/pack-prizes').length,1);
  assert.equal(calls.filter(url=>url==='/api/hot-cards').length,1);
  assert.equal(calls.filter(url=>url==='/api/market-events').length,1);
});

test('預設：/api/hot-cards 404、空陣列時兩排都是安靜的空白狀態，不藏起來',async()=>{
  for(const response of [undefined,ok({data:[],meta:{windowDays:7,minOpens:3}}),ok({data:null})]){
    const dom=fakeDom();
    load({doc:dom.doc,responses:{'/api/hot-cards':response,'/api/pack-prizes':response}});
    await tick();await tick();await tick();
    assert.match(dom.panels.hot.innerHTML,/熱門排行統計中/);
    assert.match(dom.panels.trending.innerHTML,/近期沒有新彈的大獎資料/);
    assert.deepEqual(dom.visible(),['latest','hot','movers','binder','trending']);
  }
});

test('讀取失敗（連線中斷、5xx、壞 JSON）不能畫成「沒有資料」：寫「暫時讀不到」並給重試鈕，重試會重新請求（體檢 HCI-05）',async()=>{
  for(const response of [new Error('offline'),{ok:false,status:502,json:async()=>({})},{ok:true,json:async()=>{throw new Error('bad json')}}]){
    const dom=fakeDom();
    const {calls}=load({doc:dom.doc,responses:{'/api/hot-cards':response,'/api/pack-prizes':response}});
    await tick();await tick();await tick();
    for(const id of ['hot','trending']){
      assert.match(dom.panels[id].innerHTML,/暫時讀不到/);
      assert.match(dom.panels[id].innerHTML,new RegExp(`data-rails-retry="${id}"`));
    }
    assert.doesNotMatch(dom.panels.hot.innerHTML,/熱門排行統計中/);
    assert.doesNotMatch(dom.panels.trending.innerHTML,/近期沒有新彈的大獎資料/);
    assert.equal(dom.panels.hot.hidden,false,'失敗的那排不能被當成「不到一排」藏起來');
    const before=calls.filter(url=>url==='/api/hot-cards').length;
    dom.handlers.click({target:{closest:()=>({dataset:{railsRetry:'hot'}})}});
    assert.match(dom.panels.hot.innerHTML,/讀取中/,'按重試先回到讀取中');
    assert.equal(dom.panels.hot.focused,true,'焦點移到那一排，不掉到頁首');
    await tick();await tick();
    assert.equal(calls.filter(url=>url==='/api/hot-cards').length,before+1);
  }
});

test('最夯：不收壞資料列，整排都壞就不畫那一排',async()=>{
  const dom=fakeDom();
  load({doc:dom.doc,responses:{'/api/pack-prizes':ok({pinned:[null,{name:'沒有 id'}],games:[{game:'pokemon',data:[{cardId:'x'},null,'bad']},{game:'weiss-schwarz',data:[null]},null],meta:{}})}});
  await tick();await tick();await tick();
  assert.equal(dom.panels.trending.innerHTML.match(/<article class="prize-card"/g).length,1);
  assert.doesNotMatch(dom.panels.trending.innerHTML,/data-prize-game="(?:pinned|weiss-schwarz)"/);
});

test('熱門卡片：1–5 張也正常顯示封面跨頁；0 張時改用本彈大獎真實卡不造假；兩者皆空顯示安靜空狀態',async()=>{
  const dom=fakeDom();
  load({doc:dom.doc,responses:{'/api/hot-cards':ok({data:[hotRow(1),hotRow(2),hotRow(3)],meta:{}}),'/api/pack-prizes':ok(prizes([{game:'onepiece',seriesName:'OP-17',data:[1,2,3].map(i=>prizeRow(i))}]))}});
  await tick();await tick();await tick();
  assert.equal(dom.panels.hot.hidden,false,'1–5 張熱門卡不再藏起來');
  assert.match(dom.panels.hot.innerHTML,/熱門卡 1/);
  assert.match(dom.panels.hot.innerHTML,/data-cover-pick="2"/);
  const fallback=fakeDom();
  load({doc:fallback.doc,responses:{'/api/hot-cards':ok({data:[],meta:{}}),'/api/pack-prizes':ok(prizes([{game:'onepiece',seriesName:'OP-17',data:[prizeRow(1),prizeRow(2)]}]))}});
  await tick();await tick();await tick();
  assert.match(fallback.panels.hot.innerHTML,/大獎卡 1/,'熱門 0 張改用本彈大獎真實卡');
  assert.match(fallback.panels.hot.innerHTML,/本彈大獎精選/);
  const none=fakeDom();load({doc:none.doc,responses:{'/api/pack-prizes':ok(prizes([])),'/api/hot-cards':ok({data:[]})}});
  await tick();await tick();await tick();
  assert.match(none.panels.hot.innerHTML,/熱門排行統計中/,'兩者皆空沿用安靜的空白狀態');
});

test('收藏按鈕：不巢狀包在連結內、狀態跟收藏數量、點擊交給 collectRailCard、refreshCollect 就地更新',async()=>{
  const dom=fakeDom();
  const {ctx,rails}=load({doc:dom.doc,responses:{'/api/pack-prizes':ok(prizes([{game:'onepiece',seriesName:'OP-17',data:[1,2,3].map(i=>prizeRow(i,i===1?{name:'<b>壞</b>'}:{}))}]))}});
  const owned={'onepiece-op17-2':3},got=[];
  ctx.railCollectQuantity=id=>owned[id]||0;ctx.collectRailCard=(row,shown)=>got.push({...row,shown});
  await tick();await tick();await tick();
  const out=dom.panels.trending.innerHTML;
  assert.equal(out.match(/class="collect-btn rail-collect/g).length,3);
  assert.doesNotMatch(out.replace(/<(?:button|a)\b[^>]*>/g,'\u0001').replace(/<\/(?:button|a)>/g,'\u0002'),/\u0001[^\u0002]*\u0001/,'沒有按鈕或連結互相包住');
  assert.match(out,/data-rail-collect="onepiece-op17-1" data-rail-name="&lt;b&gt;壞&lt;\/b&gt;" data-collect-style="pill" aria-pressed="false" aria-label="加入我的收藏：&lt;b&gt;壞&lt;\/b&gt;"[^>]*><\/button>/);
  assert.match(out,/data-rail-collect="onepiece-op17-2"[^>]*aria-pressed="true" aria-label="已收藏：大獎卡 2，按一下取消"[^>]*><\/button>/);
  const target={dataset:{railCollect:'onepiece-op17-3',railRegion:'ASIA',railSeries:'op17-asia'}};
  dom.handlers.click({target:{closest:sel=>sel==='[data-rail-collect]'?target:null}});
  assert.equal(got.length,1);assert.equal(got[0].cardId,'onepiece-op17-3');assert.equal(got[0].game,'onepiece');assert.equal(got[0].shown.region,'ASIA');assert.equal(got[0].shown.seriesId,'op17-asia');
  dom.handlers.click({target:{closest:()=>null}});assert.equal(got.length,1,'點卡片本身不收藏（交給 data-do="openCard"）');
  const attrs={},button={dataset:{railCollect:'onepiece-op17-3',railName:'大獎卡 3',collectStyle:'pill'},classList:{toggle(){}},setAttribute(k,v){attrs[k]=v},title:'',textContent:'＋'};
  dom.buttons.push(button);owned['onepiece-op17-3']=1;rails.refreshCollect(dom.doc);
  assert.deepEqual([attrs['aria-pressed'],attrs['aria-label'],button.textContent,button.title],['true','已收藏：大獎卡 3，按一下取消','','已收藏']);
});

test('讀屏名稱：封面按鈕包含畫面上的字；本彈大獎同一張卡只唸一次，異圖標記留在卡名',async()=>{
  const {ctx,rails}=load(),own={};ctx.railCollectQuantity=id=>own[id]||0;
  const cover=()=>rails.hotPanel({rows:[hotRow(1)],meta:{}});
  const button=/<button type="button" class="ms-cover-btn"([^>]*)>(.*?)<\/button>/.exec(cover());
  assert.doesNotMatch(button[1],/aria-label/,'名稱由內容組成，卡圖載不到換成「圖片待補」時才不會對不上');
  assert.match(button[2],/圖片待補.*>點擊放大檢視<\/span><span class="sr-only"> 熱門卡 1<\/span>$/);
  assert.match(cover(),/class="ms-collect-btn[^>]*aria-label="＋ 加入收藏 熱門卡 1"[^>]*>＋ 加入收藏</);
  own['pokemon-hot-1']=1;assert.match(cover(),/class="ms-collect-btn[^>]*aria-label="✓ 已收藏 熱門卡 1"[^>]*>✓ 已收藏</);
  const dom=fakeDom();load({doc:dom.doc,responses:{'/api/pack-prizes':ok(prizes([{game:'onepiece',seriesName:'OP-17',data:[prizeRow(1,{altArt:true}),prizeRow(2),prizeRow(3)]}]))}});
  await tick();await tick();await tick();const out=dom.panels.trending.innerHTML;
  assert.equal(out.match(/<a class="prize-art trend-card" aria-hidden="true" tabindex="-1" /g).length,3,'卡圖連結不進讀屏與 Tab');
  assert.equal(out.match(/<a class="prize-title" href="[^"]+" data-do="openCard"/g).length,3,'卡名連結仍可到達');
  assert.match(out,/>大獎卡 1<span class="sr-only"> 異圖<\/span><\/a>/);assert.match(out,/>大獎卡 2<\/a>/);
});

test('index.html：W28 Bento 四格＋價格說明三橫卡＋第二層保留既有區塊，沒有分頁與裝飾報頭',()=>{
  const section=html.slice(html.indexOf('<section class="home-rails bento"'),html.indexOf('<section class="about-intro"'));
  assert.doesNotMatch(section,/role="tab|data-rails-tab|rails-switch/);
  assert.doesNotMatch(html,/VOL\.12|2026 DECEMBER|特集/);
  assert.deepEqual([...section.matchAll(/id="(railsPanel-\w+)"/g)].map(m=>m[1]),['railsPanel-hot','railsPanel-movers','railsPanel-binder','railsPanel-trending','railsPanel-latest']);
  assert.match(section,/id="sec-pricing"[\s\S]*SELL[\s\S]*BUY[\s\S]*SOLD/);
  assert.match(section,/id="railsPanel-latest"><section class="home-latest" id="homeLatest" aria-labelledby="homeLatestTitle" hidden><div class="rails-head"><h3 id="homeLatestTitle" data-i18n>最新系列<\/h3>/);
  assert.match(section,/id="homeEvents"/,'第二層保留卡牌時事');
  assert.match(section,/id="homeFranchisesFold"[\s\S]*id="homeFranchises"[\s\S]*id="railsPanel-hot"/,'依作品找排在熱門卡片上面（站長 12-22）');
  assert.match(section,/id="browseRegion"/,'保留版本下拉選單');
  assert.doesNotMatch(html.slice(html.indexOf('<section class="hero'),html.indexOf('<section class="home-rails')),/id="homeLatest"/,'#homeLatest 只剩一份');
  assert.ok(html.indexOf('<section class="home-rails')>html.indexOf('id="hero"'));
  assert.match(html,/const anchor=\$\('marketIntro'\)\|\|\$\('homeRails'\)\|\|hero;const blocks=\[\$\('shopRankSection'\),trends\]/,'行情頁：標題之後先放日本鞋店行情，再放參考價漲跌榜');
  assert.match(html,/<section class="market-intro" id="marketIntro"[^>]*><h2 id="marketTitle" role="heading" aria-level="1" tabindex="-1" data-i18n>行情<\/h2>/,'行情頁的標題');
  assert.ok(html.indexOf('id="marketIntro"')<html.indexOf('id="homeRails"'));
  assert.doesNotMatch(railsSrc,/PICK_WAIT|role="tab|nextTab/,'不再等最熱決定預設分頁');
});

test('載入順序與 CSP：home-rails.js 在 ui-actions（infoTip）與 price-movers（共用請求）之後，沒有行內事件',()=>{
  const at=name=>html.indexOf(`<script src="/${name}"></script>`);
  assert.ok(at('ui-actions.js')>0&&at('price-movers.js')>at('ui-actions.js')&&at('home-rails.js')>at('price-movers.js'));
  assert.doesNotMatch(railsSrc,/\son[a-z]+=/);
  assert.match(moversSrc,/root\.priceMoversShared=\{plainName,request,card,image,info,rgbLetter,head\}/);
  assert.match(moversSrc,/歐洲平台參考價，不是成交價/,'完整漲跌榜標題旁的警語還在');
});

test('樣式：三排間距、☆ 44×44 疊在圖上、手機頂欄選單縮窄且沒有小於 12px 的字',()=>{
  assert.match(css,/\.home-rails \.rails-block\+\.rails-block\{margin-top:/);
  assert.match(css,/body:not\(\[data-view="landing"\]\) #homeRails\{display:none\}/);
  assert.match(css,/#mobileHeaderScope select\{width:2\.5em/);
  assert.match(css,/#homeRails \.trend-card:active\{transform:scale\(\.97\)\}/);
  assert.match(css,/#homeRails \.rail-collect\{position:absolute;[^}]*width:var\(--btn-h\);height:var\(--btn-h\)/);
  assert.doesNotMatch(css,/rails-switch|data-pending/);
  assert.doesNotMatch(css.slice(css.indexOf('/* ===== 8.'),css.indexOf('/* ===== 9.')),/transition:all|font-size:\s*(?:[0-9]|1[01])(?:\.\d+)?px|@keyframes|animation:/);
});

// ---- W28 漲跌榜、收藏冊小卡、時事與純函式單元測試 ----
test('漲跌榜與時事：標題寫漲跌榜（不寫寶可夢）、只有漲最多／跌最多切換（不做裸卡/PSA10）、價格與日期格式正確、跳脫且無行內事件',async()=>{
  const dom=fakeDom();
  const {calls,rails}=load({doc:dom.doc,responses:{'/api/price-movers':ok(moverBody()),'/api/market-events':ok(eventBody)}});
  await tick();await tick();await tick();
  const upHtml=dom.panels.movers.innerHTML;
  assert.match(upHtml,/>漲跌榜</);
  assert.doesNotMatch(upHtml,/寶可夢漲跌榜|裸卡|PSA10/);
  assert.equal(upHtml.match(/class="mover-row"/g).length,5,'最多列前 5 名');
  assert.match(upHtml,/▲ \+79\.0%/);
  assert.match(upHtml,/NT\$ 630/);
  assert.match(upHtml,/10\/29 → 11\/11/);
  assert.match(upHtml,/data-do="openCard" data-arg="pokemon-up-1"/);
  assert.match(upHtml,/<a class="movers-more" href="\/\?view=market#trendsSection" data-spa>看完整行情 →<\/a>/);
  const downHtml=rails.moversPanel({up:moverBody().data.up,down:moverBody().data.down,meta:moverBody().meta},'down');
  assert.match(downHtml,/▼ −30\.0%/);
  assert.equal(dom.eventsEl.innerHTML.match(/<li>/g).length,2,'壞資料列被濾掉');
  assert.doesNotMatch(dom.eventsEl.innerHTML,/<script>/);
  assert.match(dom.eventsEl.innerHTML,/即將/);
  assert.equal(dom.eventsEl.hidden,false);
  assert.doesNotMatch(upHtml+downHtml+dom.eventsEl.innerHTML,/\son[a-z]+=|style=/);
  assert.ok(calls.includes('/api/price-movers')&&calls.includes('/api/market-events'));
});

test('漲跌榜失敗顯示重試鈕；時事失敗或空資料時安靜隱藏',async()=>{
  const dom=fakeDom();
  load({doc:dom.doc,runTimers:true,responses:{'/api/price-movers':{ok:false,status:502,json:async()=>({})},'/api/market-events':{ok:false,status:500,json:async()=>({})}}});
  await tick();await tick();await tick();await tick();
  assert.match(dom.panels.movers.innerHTML,/暫時讀不到漲跌榜/);
  assert.match(dom.panels.movers.innerHTML,/data-rails-retry="movers"/);
  assert.equal(dom.eventsEl.hidden,true);
});

test('我的收藏冊小卡：顯示真實張數與最多 6 張最近收藏卡圖（不足補空卡格），不含假分母或假百分比',()=>{
  const {rails}=load();
  const empty=rails.binderPanel({count:0,recent:[],synced:false});
  assert.match(empty,/已收 <strong>0<\/strong> 張/);
  assert.match(empty,/還沒有收藏卡片/);
  assert.doesNotMatch(empty,/\/120|%|進度/);
  const filled=rails.binderPanel({count:4,synced:true,seriesCount:2,recent:[
    {cardId:'c1',game:'pokemon',name:'皮卡丘',imageUrl:'https://img.example/1.png'},
    {cardId:'c2',game:'onepiece',name:'魯夫',imageUrl:'https://img.example/2.png'},
    {cardId:'c3',game:'yugioh',name:'青眼白龍',imageUrl:'https://img.example/3.png'},
    {cardId:'c4',game:'pokemon',name:'噴火龍',imageUrl:'https://img.example/4.png'}
  ]});
  assert.match(filled,/已收 <strong>4<\/strong> 張/);
  assert.match(filled,/雲端同步中/);
  assert.match(filled,/橫跨 2 個系列/);
  assert.equal(filled.match(/class="binder-thumb"/g).length,4);
  assert.equal(filled.match(/class="binder-slot"/g).length,2);
  assert.doesNotMatch(empty,/binder-slot/,'0 張時不畫空卡格');
  const many=rails.binderPanel({count:8,recent:Array.from({length:8},(_,i)=>({cardId:`m${i}`,name:`卡 ${i}`}))});
  assert.equal(many.match(/class="binder-thumb"/g).length,6,'最多顯示 6 張最近收藏');
  assert.doesNotMatch(many,/binder-slot/);
});

test('純函式單元測試：formatPriceTwd、formatChangePercent、formatDateRange、resolveHotCoverCards',()=>{
  const {rails}=load();
  assert.equal(rails.formatPriceTwd(1936),'NT$ 1,936');
  assert.equal(rails.formatPriceTwd(1234.6),'NT$ 1,235');
  assert.equal(rails.formatPriceTwd(null),'—');
  assert.equal(rails.formatPriceTwd(NaN),'—');
  assert.equal(rails.formatPriceTwd(-5),'—');

  assert.equal(rails.formatChangePercent(907.24,'up'),'▲ +907.2%');
  assert.equal(rails.formatChangePercent(-95,'down'),'▼ \u221295.0%');
  assert.equal(rails.formatChangePercent(0,'up'),'▲ +0.0%');
  assert.equal(rails.formatChangePercent('bad','up'),'—');

  assert.equal(rails.formatDateRange('2026-10-29','2026-11-11'),'10/29 → 11/11');
  assert.equal(rails.formatDateRange('2026-11-11','2026-11-11'),'11/11');
  assert.equal(rails.formatDateRange('',''),'');

  assert.equal(rails.resolveHotCoverCards(undefined,undefined).mode,'loading');
  assert.equal(rails.resolveHotCoverCards({failed:true},undefined).mode,'error');
  assert.equal(rails.resolveHotCoverCards({rows:[],meta:{}},undefined).mode,'empty');
  const hot3=rails.resolveHotCoverCards({rows:[hotRow(1),hotRow(2),hotRow(3)],meta:{}},prizes([{game:'onepiece',data:[prizeRow(1)]}]));
  assert.equal(hot3.mode,'hot');
  assert.equal(hot3.cards.length,3);
  const fb=rails.resolveHotCoverCards({rows:[],meta:{}},prizes([{game:'onepiece',seriesName:'OP-17',data:[prizeRow(1),prizeRow(1),prizeRow(2)]}],[prizeRow(9,{name:'置頂'})]));
  assert.equal(fb.mode,'prizes');
  assert.deepEqual([...fb.cards.map(c=>c.cardId)],['onepiece-op17-9','onepiece-op17-1','onepiece-op17-2'],'0 張熱門時改用本彈大獎並依 cardId 去重');
});

test('封面跨頁不顯示價錢，改顯示系列名與卡號；look-archive.css 不含舊暖黃色碼且維持最後載入',async()=>{
  const {rails}=load();
  const out=rails.hotPanel({rows:[hotRow(1,{seriesName:'夜之狂亂',cardNumber:'001/190',referencePrice:{amountTwd:9999}})],meta:{windowDays:7}});
  assert.match(out,/夜之狂亂/);
  assert.match(out,/001\/190/);
  assert.doesNotMatch(out,/NT\$|9,999/,'熱門封面跨頁不放價錢');
  const archiveCss=await read('look-archive.css');
  assert.doesNotMatch(archiveCss,/#F4B860|#EFC57E/i,'禁用舊暖黃色碼');
  const styles=[...html.matchAll(/<link rel="stylesheet" href="(\/[^"]+\.css)">/g)].map(m=>m[1]);
  assert.equal(styles.at(-1),'/look-archive.css','look-archive.css 必須是最後載入的樣式表');
});

test('頂欄導覽只在沒有搜尋框時絕對置中，否則會疊在搜尋框上',async()=>{
  const centered=(await read('look-archive.css')).split(/\r?\n/).filter(line=>/header\.top \.nav\{[^}]*position:absolute/.test(line));
  assert.equal(centered.length,1);
  assert.match(centered[0],/:where\(\[data-view="landing"\]:not\(:has\(#cardsSection\.has-results\)\)\)/);
});

test('像素風按鈕：四種底色的文字對比都 ≥4.5:1，且已收藏蓋過加入收藏的黃色',async()=>{
  const css=await read('look-archive.css'),px=css.slice(css.indexOf('像素風按鈕（'));
  const lum=h=>{const [r,g,b]=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b};
  const ratio=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((m,n)=>n-m);return (x+.05)/(y+.05)};
  const token=name=>css.match(new RegExp(`${name}:(#[0-9A-F]{6})`,'i'))[1];
  const ink=token('--bv-ink'),paper=token('--bv-paper');
  for(const [bg,fg] of [[paper,ink],[token('--bv-mustard'),ink],[ink,paper],[token('--px-danger'),paper]])assert.ok(ratio(bg,fg)>=4.5,`${bg} / ${fg}`);
  const boost=selector=>(selector.match(/:not\(#_#_\)/g)||[]).length;
  const main=px.match(/\.rail-collect,\.detail-head-collect\s*\)([^{]*)\{--px-face:var\(--bv-mustard\)/)[1];
  const selected=px.match(/\.is-collected[^{]*\{/)[0];
  assert.ok(boost(selected)>boost(main));
});

test('樣式：≥1024px 首頁多欄（搜尋左／漲幅右、榜單左／跌幅與時事右）、缺一塊另一塊佔滿、<1024px 面板不顯示、.wrap 放寬',async()=>{
  const showcase=await read('look-showcase.css');
  const block=showcase.slice(showcase.indexOf('首頁電腦版多欄'));
  assert.match(block,/\.home-panel,\.home-aside\{display:none\}/,'預設不顯示（窄螢幕單欄）');
  assert.match(block,/@media \(min-width:1024px\)\{[^]*grid-template-columns:minmax\(0,1fr\) var\(--home-aside\)/);
  assert.match(block,/\.wrap\{max-width:1640px\}/);
  assert.match(block,/#hero:has\(~ #homeAside\[hidden\]\)[^{]*\{grid-column:1\/-1\}/);
  assert.match(block,/#homeRails:has\(~ #homeAside\[hidden\]\)[^{]*\{grid-column:1\/-1\}/);
  assert.match(block,/\.home-panel\[hidden\],\.home-aside\[hidden\]\{display:none!important\}/);
  assert.match(block,/#homeRails \.rails-block\[hidden\]\{display:none!important\}/,'不足一排而藏起來的那排');
  assert.doesNotMatch(block,/font-size:\s*(?:[0-9]|1[01])(?:\.\d+)?px|transition:\s*all/);
  assert.doesNotMatch(block.replace(/@media \(hover:hover\) and \(pointer:fine\)\{[^}]*\}/g,''),/:hover/,':hover 只放在 (hover:hover) 裡');
});

test('SEO：卡片與系列是真連結；一般點擊留在頁內，Ctrl／Cmd／中鍵開新分頁', async () => {
  const src = await readFile(new URL('../ui-actions.js', import.meta.url), 'utf8');
  const sandbox = { window: {}, document: { addEventListener() {} } };
  vm.runInNewContext(src, sandbox);
  const { cardHref, seriesHref, plainClick } = sandbox.window;
  assert.equal(cardHref('pokemon', 'pokemon-tcgdex-ja-m6a-r'), '/?game=pokemon&card=pokemon-tcgdex-ja-m6a-r');
  assert.equal(cardHref('', 'a b&c'), '/?card=a%20b%26c', '沒有遊戲就不帶 game；卡片 ID 會編碼');
  assert.equal(seriesHref('pokemon', 'pokemon-tcgdex-ja-m6a', 'JP'), '/?game=pokemon&series=pokemon-tcgdex-ja-m6a&region=JP');
  assert.equal(plainClick({ button: 0 }), true);
  for (const modifier of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) assert.equal(plainClick({ button: 0, ...modifier }), false);
});

test('looksLikeHome：網址有 view=list、q 或 illustrator 時不算首頁，不提前請求榜單', async () => {
  for (const [search, view] of [['?view=list&ids=a', 'list'], ['?q=%E7%9A%AE%E5%8D%A1%E4%B8%98', 'search'], ['?illustrator=miki', 'search']]) {
    const dom = fakeDom();
    dom.doc.body = { dataset: { view } };
    const calls = [];
    const ctx = {
      infoTip: () => '',
      setTimeout: () => 0,
      clearTimeout() {},
      URLSearchParams,
      location: { search },
      MutationObserver: class { observe() {} disconnect() {} },
      document: dom.doc
    };
    ctx.window = ctx;
    ctx.fetch = url => { calls.push(url); return Promise.resolve(ok({ data: [] })); };
    vm.createContext(ctx);
    vm.runInContext(moversSrc, ctx);
    vm.runInContext(railsSrc, ctx);
    await tick();
    assert.deepEqual(calls, [], `${search} 不應提前請求首頁榜單`);
  }
});

test('首頁載入順序：封面圖優先，目次與漲跌榜小圖捲近才載，封面沒載完不換下一張',()=>{
  const {rails}=load();
  const hot=rails.hotPanel({rows:[hotRow(1),hotRow(2),hotRow(3)],meta:{}});
  assert.match(hot,/ms-cover-art"><img src="[^"]+"[^>]*fetchpriority="high"/);
  assert.equal((hot.match(/<img src=/g)||[]).length,1,'只有封面直接載，其他都是 data-src');
  assert.match(railsSrc,/near\(moversPanel\(/);
  assert.match(railsSrc,/\|\|offHome\|\|coverLoading;/);
  assert.match(rails.moversPanel(undefined,'up'),/is-loading/);
  assert.doesNotMatch(rails.moversPanel({up:[],down:[],meta:{}},'up'),/is-loading/,'沒有資料時不能留著載入中的高度');
});

test('字型樣式只列有用到的字族，字重寫成範圍（逐一列字重會讓擋住畫面的樣式檔從 35 KB 變 245 KB）',()=>{
  const url=[...new Set(html.match(/fonts\.googleapis\.com\/css2\?[^"]*/g))].filter(link=>!link.includes('Chiron')).join('&');
  assert.doesNotMatch(url,/wght@\d+;/);
  assert.deepEqual([...url.matchAll(/family=([^:&]+)/g)].map(m=>m[1]).sort(),['JetBrains+Mono','Noto+Sans+TC','Oswald','Space+Grotesk']);
});
