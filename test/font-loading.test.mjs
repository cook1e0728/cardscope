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
function fontPage({stored={},blocked=false,now=5000,sheet={},images=[],faces=[{status:'loaded'}],cjk="'Noto Sans TC'"}={}){
  const events={},timers=[],loads=[],link={href:HREF,dataset:{font:'Noto Sans TC'},media:'print',sheet,on:{},addEventListener(type,run){this.on[type]=run}};
  const guard=()=>{if(blocked)throw Error('blocked')};
  const context=vm.createContext({innerHeight:800,performance:{now:()=>now},localStorage:{getItem(key){guard();return stored[key]??null},setItem(key,value){guard();stored[key]=value},removeItem(key){guard();delete stored[key]}},
    document:{readyState:'loading',documentElement:{},fonts:{load:async(...args)=>{loads.push(args);return faces}},images,querySelector:()=>null,querySelectorAll:()=>[link]},getComputedStyle:()=>({getPropertyValue:()=>cjk}),
    addEventListener:(type,run)=>{events[type]=run},setTimeout:(run,ms)=>timers.push({run,ms}),requestAnimationFrame:run=>run()});
  context.window=context;vm.runInContext(html.match(/<script id="fontLoader">([\s\S]*?)<\/script>/)?.[1]||'',context);
  return {link,events,images,tick(){const {run,ms}=timers.shift();now+=ms;run()},stored,loads,settle:()=>new Promise(resolve=>setImmediate(resolve))};
}
test('第一次來：網頁載完、第一屏的圖到了才套用，最多再等 3 秒；確定抓到字型才記住',async()=>{
  const page=fontPage();assert.equal(page.link.media,'print','載完以前不套用');
  page.events.load();assert.equal(page.link.media,'all','圖都到了就不多等');await page.settle();assert.ok(Date.now()-page.stored[KEY]<5000);
  const image=(top,complete=false)=>({complete,getBoundingClientRect:()=>({width:100,top,bottom:top+100})});
  const slow=fontPage({images:[image(100)]});slow.events.load();assert.equal(slow.link.media,'print');slow.images[0].complete=true;slow.tick();assert.equal(slow.link.media,'all');
  assert.equal((below=>{below.events.load();return below.link.media})(fontPage({images:[image(5000)]})),'all','第一屏以外的圖不等');
  for(const [now,limit] of [[9000,3000],[600,600]]){const stuck=fontPage({now,images:[image(100)]});stuck.events.load();let waited=0;while(stuck.link.media==='print'&&waited<9999){waited+=250;stuck.tick()}assert.ok(waited>=limit&&waited<limit+250,`最多等 ${limit}，實際 ${waited}`)}
  const failed=fontPage({faces:[]});failed.events.load();await failed.settle();assert.deepEqual(failed.stored,{});
  const japanese=fontPage({cjk:"'Noto Sans JP'"});japanese.events.load();await japanese.settle();assert.equal(japanese.loads.length,0,'日文介面不多抓繁中字型');
});
test('一天內回訪：一開始就套用；過期、字型抓不到、讀不到 localStorage 都退回第一次的走法',async()=>{
  const recent=Date.now()-36e5,back=fontPage({stored:{[KEY]:recent}});assert.equal(back.link.media,'all');
  await back.settle();assert.equal(back.stored[KEY],recent,'不展延期限，和樣式的快取同時到期');
  const lost=fontPage({stored:{[KEY]:recent},faces:[]});await lost.settle();assert.deepEqual(lost.stored,{});
  assert.equal(fontPage({stored:{[KEY]:Date.now()-9e7}}).link.media,'print');
  const blocked=fontPage({blocked:true});assert.equal(blocked.link.media,'print');blocked.events.load();assert.equal(blocked.link.media,'all');await blocked.settle();
});

test('搜尋提示字：寬度沒變就不重量，字型到貨讓字變寬才換短的',()=>{
  const code=showcase.match(/  function shortPlaceholder\(\)\{[\s\S]*?\n  \}\n/)[0],watchers=[],fontEvents=[];let reads=0,wide=1;
  const input={placeholder:'一二三四五六七八九十',clientWidth:120},made=[];
  const el=(tag,cls,text)=>{const n={textContent:text,dataset:{},style:{},setAttribute(){},getBoundingClientRect(){reads++;return{width:n.textContent.length*10*wide}}};made.push(n);return n};
  vm.runInNewContext(code+'shortPlaceholder()',{$:sel=>sel==='#q'?input:null,t:x=>x,el,parseFloat,getComputedStyle:()=>({fontWeight:'400',fontSize:'14px',fontFamily:'x',paddingLeft:'0',paddingRight:'0'}),
    doc:{createElement:tag=>el(tag,'',''),body:{append(){}},fonts:{addEventListener:(type,run)=>fontEvents.push(run)}},ResizeObserver:class{constructor(run){this.run=run;this.nodes=[];watchers.push(this)}observe(n){this.nodes.push(n)}}});
  watchers[0].run();assert.equal(input.placeholder,'一二三四五六七八九十');
  const before=reads;for(let i=0;i<20;i++)fontEvents.forEach(run=>run());assert.equal(reads,before,'20 批字型到貨都不重量');
  assert.ok(watchers[0].nodes.length>1,'量字的 span 也要觀察，字變寬才會通知');
  wide=2;watchers[0].run();assert.equal(input.placeholder,'卡名或卡號');
  wide=1;watchers[0].run();assert.equal(input.placeholder,'一二三四五六七八九十','變回夠寬就換回完整提示');
});
