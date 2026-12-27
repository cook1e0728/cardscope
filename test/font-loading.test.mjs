import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const read=name=>readFile(new URL('../'+name,import.meta.url),'utf8');
const [html,showcase,i18n]=await Promise.all(['index.html','look-showcase.js','i18n.js'].map(read));

test('只有中文字型延後：樣式先以 print 載入、由內嵌腳本套用；拉丁字與標題小字型照舊；沒有 JS 時照常載入',()=>{
  const noscript=html.match(/<noscript>(<link rel="stylesheet" href="[^"]*Noto\+Sans\+TC[^"]*">)<\/noscript>/)?.[1];
  assert.ok(noscript);
  const live=html.replace(noscript,'').match(/<link [^>]*fonts\.googleapis\.com\/css2[^>]*>/g);
  assert.deepEqual(live.map(link=>/media="print" data-font="Noto Sans TC"/.test(link)),[false,false,true]);
  assert.deepEqual(live.map(link=>link.includes('Noto+Sans+TC')),[false,false,true]);
  assert.match(i18n,/link\.media = 'print'[\s\S]*link\.dataset\.font = [\s\S]*root\.loadFont\(link\)/,'日韓簡用同一套');
});

const HREF='https://fonts.example/tc',KEY='cardscope-font:'+HREF;
function fontPage({stored={},blocked=false,now=5000,sheet={},images=[],faces=[{status:'loaded'}],cjk="'Noto Sans TC'",skeleton={}}={}){
  const events={},timers=[],loads=[],link={href:HREF,dataset:{font:'Noto Sans TC'},media:'print',sheet,on:{},addEventListener(type,run){this.on[type]=run}},heard={};
  const guard=()=>{if(blocked)throw Error('blocked')};
  const context=vm.createContext({innerHeight:800,clearTimeout:id=>{if(timers[id-1])timers[id-1].run=null},performance:{now:()=>now},localStorage:{getItem(key){guard();return stored[key]??null},setItem(key,value){guard();stored[key]=value},removeItem(key){guard();delete stored[key]}},
    document:{readyState:'loading',documentElement:{},fonts:{load:async(...args)=>{loads.push(args);return faces}},images,querySelector:()=>skeleton.on?{}:null,querySelectorAll:()=>[link],addEventListener:(type,run)=>{heard[type]=run},removeEventListener:type=>{delete heard[type]}},getComputedStyle:()=>({getPropertyValue:()=>cjk}),
    addEventListener:(type,run)=>{events[type]=run},setTimeout:(run,ms)=>timers.push({run,ms}),requestAnimationFrame:run=>run()});
  context.window=context;vm.runInContext(html.match(/<script id="fontLoader">([\s\S]*?)<\/script>/)?.[1]||'',context);
  return {link,events,images,heard,pass(ms){for(const timer of timers)if(timer.run&&timer.ms<=ms){const run=timer.run;timer.run=null;run()}},stored,loads,settle:()=>new Promise(resolve=>setImmediate(resolve))};
}
test('第一次來：網頁載完、第一屏的圖到了才套用，最多再等 3 秒；確定抓到字型才記住',async()=>{
  const page=fontPage();assert.equal(page.link.media,'print','載完以前不套用');
  page.events.load();assert.equal(page.link.media,'all','圖都到了就不多等');await page.settle();assert.ok(Date.now()-page.stored[KEY]<5000);
  const image=(top,complete=false)=>({complete,isConnected:true,reads:0,getBoundingClientRect(){this.reads++;return{width:100,top,bottom:top+100}}});
  const slow=fontPage({images:[image(100)]});slow.events.load();assert.equal(slow.link.media,'print');slow.heard.load();assert.equal(slow.link.media,'print','別的圖到了不算');slow.images[0].complete=true;slow.heard.error();assert.equal(slow.link.media,'all','圖失敗也算有結果');assert.equal(slow.images[0].reads,1,'位置只量一次');assert.deepEqual(slow.heard,{},'套用後不再聽');
  const skeleton={on:true},cards=fontPage({skeleton});cards.events.load();assert.equal(cards.link.media,'print','還是骨架就先等');skeleton.on=false;cards.heard.load();assert.equal(cards.link.media,'all');
  assert.equal((below=>{below.events.load();return below.link.media})(fontPage({images:[image(5000)]})),'all','第一屏以外的圖不等');
  for(const [now,limit] of [[9000,3000],[600,600]]){const stuck=fontPage({now,images:[image(100)]});stuck.events.load();stuck.pass(limit-1);assert.equal(stuck.link.media,'print');stuck.pass(limit);assert.equal(stuck.link.media,'all',`最多等 ${limit}`)}
  const failed=fontPage({faces:[]});failed.events.load();await failed.settle();assert.deepEqual(failed.stored,{});
  const japanese=fontPage({cjk:"'Noto Sans JP'"});japanese.events.load();await japanese.settle();assert.equal(japanese.loads.length,0,'日文介面不多抓繁中字型');
});
test('一天內回訪：一開始就套用；過期、字型抓不到、讀不到 localStorage 都退回第一次的走法',async()=>{
  const recent=Date.now()-36e5,back=fontPage({stored:{[KEY]:recent}});assert.equal(back.link.media,'all');
  await back.settle();assert.equal(back.stored[KEY],recent,'不展延期限，和樣式的快取同時到期');
  const lost=fontPage({stored:{[KEY]:recent},faces:[]});await lost.settle();assert.deepEqual(lost.stored,{});
  assert.equal(fontPage({stored:{[KEY]:Date.now()-9e7}}).link.media,'print');
  assert.equal(fontPage({stored:{[KEY]:Date.now()+9e7}}).link.media,'print','未來的時間不算數');
  const blocked=fontPage({blocked:true});assert.equal(blocked.link.media,'print');blocked.events.load();assert.equal(blocked.link.media,'all');await blocked.settle();
});

test('字型樣式失敗或一直沒消息：清掉記號，下次冷開照第一次的走法；別的分頁剛寫的留著',async()=>{
  const recent=Date.now()-36e5;
  for(const fail of [page=>page.link.on.error(),page=>page.pass(1e4)]){
    const page=fontPage({stored:{[KEY]:recent},sheet:null});assert.equal(page.link.media,'all');fail(page);assert.deepEqual(page.stored,{});
    assert.equal(fontPage({stored:page.stored}).link.media,'print','下一次冷開');
    const other=fontPage({stored:{[KEY]:recent},sheet:null}),written=Date.now();other.stored[KEY]=written;fail(other);assert.equal(other.stored[KEY],written);
  }
  const fine=fontPage({stored:{[KEY]:recent}});await fine.settle();fine.pass(1e4);assert.equal(fine.stored[KEY],recent,'成功後期限到了不會誤刪');
});

test('搜尋提示字：寬度沒變就不重量，字型到貨讓字變寬才換短的；一幀最多一次，不在通知裡寫入',()=>{
  const code=showcase.match(/  function shortPlaceholder\(\)\{[\s\S]*?\n  \}\n/)[0],watchers=[],fontEvents=[];let reads=0,wide=1;
  const input={placeholder:'一二三四五六七八九十',clientWidth:120},made=[],frames=[],flush=()=>{while(frames.length)frames.shift()()};
  const el=(tag,cls,text)=>{const n={textContent:text,dataset:{},style:{},setAttribute(){},getBoundingClientRect(){reads++;return{width:n.textContent.length*10*wide}}};made.push(n);return n};
  vm.runInNewContext(code+'shortPlaceholder()',{$:sel=>sel==='#q'?input:null,t:x=>x,el,parseFloat,requestAnimationFrame:run=>frames.push(run),getComputedStyle:()=>({fontWeight:'400',fontSize:'14px',fontFamily:'x',paddingLeft:'0',paddingRight:'0'}),
    doc:{createElement:tag=>el(tag,'',''),body:{append(){}},fonts:{addEventListener:(type,run)=>fontEvents.push(run)}},ResizeObserver:class{constructor(run){this.run=run;this.nodes=[];watchers.push(this)}observe(n){this.nodes.push(n)}}});
  watchers[0].run();watchers[0].run();assert.equal(frames.length,1);assert.equal(reads,0);assert.ok(made.every(n=>!n.style.font));
  frames.shift()();assert.equal(reads,0,'換字型的那一幀不量');assert.ok(made.every(n=>n.style.font));flush();assert.equal(input.placeholder,'一二三四五六七八九十');
  const before=reads;for(let i=0;i<20;i++)fontEvents.forEach(run=>run());assert.equal(reads,before,'20 批字型到貨都不重量');
  assert.ok(watchers[0].nodes.length>1,'量字的 span 也要觀察，字變寬才會通知');
  wide=2;watchers[0].run();flush();assert.equal(input.placeholder,'卡名或卡號');
  wide=1;watchers[0].run();flush();assert.equal(input.placeholder,'一二三四五六七八九十','變回夠寬就換回完整提示');
});
