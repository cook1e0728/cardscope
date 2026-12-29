// 正式站檢查（只看不動）。步驟與判讀見 docs/SITE_CHECK.md。
// 用法：node scripts/site-check.mjs [--only=<正規式，比對 chromium-390-light/home 這種名稱>] [--base=<網址>] [--update-baseline]
// 結束代碼：0 沒問題、1 有問題、2 工具自己壞掉或沒跑完
import {execFile} from 'node:child_process';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {promisify} from 'node:util';

const HOME=path.join(process.env.LOCALAPPDATA||os.homedir(),'cardseek-site-check'),BASELINE=path.join(HOME,'baseline');
const HEIGHT={390:844,768:1024,1440:900},API_PER_MIN=74,MAX_BROWSERS=3,STOP_AFTER_MS=9*60_000,HARD_STOP_MS=9.7*60_000,KEEP_RUNS=10;
// HeadlessChrome 會讓 ws-tcg.com 的圖變空白，所以 Chromium 用一般 Chrome 的身分
const CHROME_UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const NO_PRICE='沒有[^\\n]{0,6}價格|暫不顯示參考價';

// ready：等到這個元素才開始判斷；must：[說明, 在頁面內執行的條件]
const wallPriced=['至少一張卡有價格',()=>[...document.querySelectorAll('#cards .card-pricing')].some(e=>/[$¥€]\s?\d/.test(e.innerText))];
const cards=n=>[`至少 ${n} 張卡`,n=>document.querySelectorAll('#cards .card').length>=n,n];
// 卡牆載完才會出現上一張／下一張那一列，所以卡片頁也要等卡牆
const detail=text=>({ready:'body:has(#cards .card) #detail .detail-flow:not(.detail-preview)',must:[[`是「${text}」這張卡`,text=>document.querySelector('#detail').innerText.includes(text),text],['有價格或明確的無價格說明',re=>{const t=document.querySelector('#detail [data-price-headline]')?.innerText||'';return /[$¥€]\s?\d/.test(t)||new RegExp(re).test(t)},NO_PRICE],['卡圖有顯示',()=>[...document.querySelectorAll('#detail .detail-visual img')].some(i=>i.naturalWidth&&i.offsetWidth)]]});
const PAGES={
  home:{name:'首頁',url:'/',ready:'.ms-toc-thumb',must:[['本彈大獎有卡',()=>document.querySelectorAll('.prize-foot button').length>0],['頁面上有價格',()=>/NT\$\s?\d/.test(document.querySelector('main').innerText)]]},
  all:{name:'寶可夢全部卡片',url:'/?game=pokemon&region=JP&view=all',ready:'#cards .card',must:[cards(40),wallPriced]},
  series:{name:'單一系列（寶可夢 M7）',url:'/?game=pokemon&region=JP&series=pokemon-official-ja-m7',ready:'#cards .card',must:[cards(40),wallPriced]},
  search:{name:'搜尋皮卡丘',url:'/?q='+encodeURIComponent('皮卡丘'),ready:'#cards .card',must:[cards(20),['第一張卡名含皮卡丘',()=>/皮卡丘/.test(document.querySelector('#cards .card h3')?.innerText)]]},
  pokemon:{name:'卡片頁：寶可夢',url:'/?game=pokemon&card=pokemon-tcgplayer-ja-m7-114',...detail('路卡利歐')},
  onepiece:{name:'卡片頁：航海王',url:'/?game=onepiece&region=TW&card=onepiece-official-st38-001-p1',...detail('克洛克達爾')},
  yugioh:{name:'卡片頁：遊戲王',url:'/?game=yugioh&region=US&series=yugioh-ygoprodeck-glvi&card=yugioh-ygoprodeck-899287&printing=64048',...detail('GLVI-EN')},
  market:{name:'行情',url:'/?view=market',ready:'.trend-card',must:[['日本店家排行有內容',()=>!!document.querySelector('.shop-rank')],['行情卡有價格',()=>[...document.querySelectorAll('.trend-card')].some(e=>/[$¥€]\s?\d/.test(e.innerText))]]},
  collection:{name:'收藏冊（空）',url:'/?view=collection',ready:'.coll-empty',must:[['空收藏冊的兔子圖有顯示',()=>document.querySelector('.coll-empty img')?.naturalWidth>0]]},
  about:{name:'關於',url:'/?view=about',ready:'main',must:[['有說明文字',()=>document.querySelector('main').innerText.trim().length>300]]}
};
// 版面比對時遮掉的內容：圖、價格、輪播與每天會換的清單。遮的是元素外框，框的位置或大小變了仍會抓到
const MASK=['main img','#detail img','.trend-card','.shop-rank-row','#eventsSection li','.image-fallback','#cards .card','[data-price-headline]'];

// ---------- 判定（test/site-check.test.mjs 有測） ----------
// 每一輪是 [{check,detail}]；同一種檢查兩輪都失敗才算問題，只失敗一輪的是偶發
export function classify(first,second){
  const again=new Set(second.map(x=>x.check)),before=new Set(first.map(x=>x.check)),seen=new Set(),out={problems:[],flaky:[]};
  for(const x of [...second,...first]){const key=x.check+'|'+x.detail;if(seen.has(key))continue;seen.add(key);out[again.has(x.check)&&before.has(x.check)?'problems':'flaky'].push(x)}
  return out;
}
export const exitCode=r=>r.problems.length?1:r.toolErrors.length?2:0;
export function summarize(r){
  const where=x=>`${x.page}｜${x.width}｜${x.engine}${x.theme==='dark'?'｜深色':''}`,line=x=>`- **${x.check}**：${x.detail}${x.note?`（${x.note}）`:''}\n  - ${where(x)}${x.shot?`\n  - 截圖：${x.shot}`:''}`;
  const group=list=>{const m=new Map();for(const x of list){const k=x.check+'|'+x.detail;m.has(k)?m.get(k).more.push(where(x)):m.set(k,{...x,more:[]})}return [...m.values()].map(x=>line(x)+(x.more.length?`\n  - 另有 ${x.more.length} 處相同：${x.more.join('、')}`:'')).join('\n')};
  const head=r.problems.length?`有問題：${new Set(r.problems.map(x=>x.check+'|'+x.detail)).size} 項`:r.toolErrors.length?'無法判定：工具沒有跑完':'沒有發現問題'+(r.undecided.length?'，但版面比對無法判定（沒有標準圖）':'');
  return [`# CardSeek 網站檢查：${head}`,'',`${r.startedAt}｜${r.base}｜${r.seconds} 秒｜檢查 ${r.checked} 個畫面與操作｜本站 API 每分鐘最多 ${r.apiPeak} 次`,
    ...(r.toolErrors.length?['','## 工具沒跑完的部分（這些沒有檢查到）','',...r.toolErrors.map(x=>'- '+x)]:[]),
    ...(r.problems.length?['','## 問題（重跑後仍失敗）','',group(r.problems)]:[]),
    ...(r.flaky.length?['','## 偶發（只失敗一次）','',group(r.flaky)]:[]),
    ...(r.undecided.length?['',`## 版面比對：無法判定 ${r.undecided.length} 個畫面`,'','沒有標準圖，不能算通過。建立方法見 docs/SITE_CHECK.md。',...r.undecided.map(x=>'- '+x)]:[]),
    ...(r.thirdParty.length?['','## 第三方網址失敗（只列出，不算本站問題）','',...r.thirdParty.map(x=>'- '+x)]:[]),
    ...(r.blockedWrites.length?['','## 已攔下的寫入請求（沒有送出）','',...r.blockedWrites.map(x=>'- '+x)]:[]),''].join('\n');
}

// ---------- 程序清理：Windows 上只關主程序會殘留子程序，要用專屬 user-data-dir 找出整個家族 ----------
// shortcut: 只在 Windows 逐一核對；其他系統只靠 Playwright 關閉，要在 Mac／Linux 排程時再補
async function processes(){
  if(process.platform!=='win32')return [];
  const cmd='[Console]::OutputEncoding=[Text.Encoding]::UTF8;Get-CimInstance Win32_Process|%{[pscustomobject]@{pid=$_.ProcessId;ppid=$_.ParentProcessId;start=[string]$_.CreationDate.Ticks;cmd=$_.CommandLine}}|ConvertTo-Json -Compress';
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',cmd],{maxBuffer:64e6,windowsHide:true});
  return JSON.parse(stdout);
}
function family(list,tag){
  const own=new Set(list.filter(p=>p.pid!==process.pid&&p.cmd?.includes(tag)).map(p=>p.pid)),born=new Map(list.map(p=>[p.pid,BigInt(p.start||0)]));
  for(let n=-1;n!==own.size;){n=own.size;for(const p of list)if(own.has(p.ppid)&&BigInt(p.start||0)>=born.get(p.ppid))own.add(p.pid)}
  return list.filter(p=>own.has(p.pid));
}
async function closeBrowser(s){
  if(s.launch)s.ctx=await s.launch.catch(()=>null); // 啟動到一半就中斷時，先等它開完才找得到程序
  const key=p=>p.pid+'@'+p.start,known=new Set(family(await processes(),s.tag).map(key));
  await Promise.race([s.ctx?.close().catch(()=>{}),sleep(10_000)]);
  let left=[];
  for(let i=0;i<6;i++){const list=await processes(),ids=new Set(family(list,s.tag).map(key));left=list.filter(p=>known.has(key(p))||ids.has(key(p)));if(!left.length)break;for(const p of left)try{process.kill(p.pid)}catch{}await sleep(400)}
  await fs.promises.rm(s.dir,{recursive:true,force:true,maxRetries:8,retryDelay:300});
  if(left.length)throw new Error(`還有 ${left.length} 個瀏覽器程序沒關掉：${left.map(p=>p.pid).join('、')}`);
}

// 上次被強制結束（工作管理員、逾時）時來不及收尾，這次開工前先清掉；run 編號最後一段是當時的 node PID
async function sweepOldRuns(){
  const alive=pid=>{try{process.kill(pid,0);return true}catch(e){return e.code==='EPERM'}},owner=t=>Number(/cardseek-check-\d{8}-\d{6}-(\d+)-/.exec(t)?.[1]);
  const tags=new Set(fs.readdirSync(os.tmpdir()).filter(d=>owner(d)&&!alive(owner(d))));
  for(const tag of tags)await closeBrowser({tag,dir:path.join(os.tmpdir(),tag)});
}

// ---------- 在頁面內執行 ----------
const settled=ready=>{ // 回傳還沒好的原因；空字串代表載完
  const shown=e=>e.checkVisibility({visibilityProperty:true,opacityProperty:true}),inView=e=>{const r=e.getBoundingClientRect();return r.width&&r.top<innerHeight&&r.bottom>0&&r.left<innerWidth&&r.right>0};
  if(document.readyState!=='complete')return '頁面還在載入';
  if(!document.querySelector(ready))return '沒有出現 '+ready;
  if(document.querySelector('#modal.open #detail .dsk'))return '卡片頁還是骨架';
  const busy=[...document.querySelectorAll('body *')].find(e=>!e.children.length&&/正在讀取|正在載入|載入中/.test(e.textContent)&&shown(e));if(busy)return busy.textContent.trim().slice(0,30);
  const img=[...document.images].find(i=>i.src&&!i.complete&&inView(i)&&shown(i));if(img)return '圖片還在載入 '+img.src.slice(0,100);
  return document.fonts.status==='loaded'?'':'字型還在載入';
};
const audit=()=>{
  const vw=document.documentElement.clientWidth,shown=e=>e.offsetWidth&&e.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const name=e=>e.tagName.toLowerCase()+(e.id?'#'+e.id:'')+(typeof e.className==='string'&&e.className?'.'+e.className.trim().split(/\s+/).slice(0,2).join('.'):'');
  // html、body 設了 overflow-x:clip，scrollWidth 看不出溢出，要量每個元素；可以左右捲或已裁切的容器裡面不算
  const contained=e=>{for(let p=e;p&&p!==document.body;p=p.parentElement){const s=getComputedStyle(p);if(s.position==='fixed'||(p!==e&&s.overflowX!=='visible'))return true}return false};
  const out=[...document.body.querySelectorAll('*')].filter(e=>{const r=e.getBoundingClientRect();return (r.right>vw+2||r.left<-2)&&shown(e)&&r.height>1&&!contained(e)}).map(e=>`${name(e)} ${Math.round(e.getBoundingClientRect().left)}～${Math.round(e.getBoundingClientRect().right)}`);
  const wide=document.documentElement.scrollWidth-vw;
  return {overflow:[...(wide>1?[`整頁多 ${wide}px`]:[]),...new Set(out)].slice(0,4),broken:[...new Set([...document.images].filter(i=>i.src&&i.complete&&!i.naturalWidth&&i.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(i=>i.src.slice(0,160)))].slice(0,6)};
};
// 捲到頂時被上方固定列蓋住、捲到底時被下方固定列蓋住，使用者就沒辦法把按鈕捲出來
const covered=edge=>{
  const modal=document.querySelector('#modal.open'),root=modal||document.body,out=[];
  const pinned=e=>{for(let p=e;p&&p!==document.body;p=p.parentElement)if(p!==modal&&/fixed|sticky/.test(getComputedStyle(p).position))return p;return null};
  for(const e of root.querySelectorAll('button,a[href],select,input:not([type=hidden]),summary')){
    const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
    if(r.width<4||r.height<4||x<0||y<0||x>=innerWidth||y>=innerHeight||!e.checkVisibility({visibilityProperty:true,opacityProperty:true}))continue;
    const hit=document.elementFromPoint(x,y);if(!hit||e.contains(hit)||hit.contains(e))continue;
    const bar=pinned(hit);if(!bar||bar.contains(e)||(modal&&!modal.contains(bar)))continue;
    const b=bar.getBoundingClientRect(),atTop=b.top+b.height/2<innerHeight/2;
    if(pinned(e)||(edge==='top')===atTop)out.push(`「${(e.innerText||e.getAttribute('aria-label')||e.id).trim().slice(0,20)}」被 ${bar.id||bar.className||bar.tagName} 蓋住`);
  }
  return [...new Set(out)].slice(0,5);
};

// ---------- 執行 ----------
async function main(argv){
  const opt=Object.fromEntries(argv.map(a=>{const m=/^--([\w-]+)(?:=(.*))?$/s.exec(a);if(!m||!['only','base','update-baseline'].includes(m[1]))throw new Error('不認得的參數：'+a);return [m[1],m[2]??true]}));
  const base=new URL(opt.base||'https://cardseektcg.com').origin,only=new RegExp(opt.only||'.'),t0=Date.now();
  const modulePath=process.env.PLAYWRIGHT_MODULE||path.resolve('node_modules/playwright/index.mjs');
  if(!fs.existsSync(modulePath))throw new Error('找不到 Playwright，安裝方法見 docs/SITE_CHECK.md');
  const pw=await import(pathToFileURL(modulePath).href),axe=fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'),'utf8');
  const runId=new Date(t0).toLocaleString('sv').replace(/[-:]/g,'').replace(' ','-')+'-'+process.pid,OUT=path.join(HOME,'runs',runId);fs.mkdirSync(OUT,{recursive:true});
  const R={base,startedAt:new Date(t0).toLocaleString('sv'),seconds:0,checked:0,apiCalls:0,apiPeak:0,problems:[],flaky:[],undecided:[],toolErrors:[],thirdParty:new Set(),blockedWrites:new Set(),segments:{}};
  const late=()=>Date.now()-t0>STOP_AFTER_MS,live=new Set(),shots=[];let stopped=false;

  // 本站 API：全部瀏覽器共用一個閘門；成功的回應在同一次檢查裡重複使用，重跑時才重新讀
  const sent=[],saved=new Map();const turn={};
  // 網站自己等卡牆資料只等 20 秒：圖片分開排隊並留 24 次給資料，資料才不會排在幾十張圖後面被當成失敗
  const gate=(s,kind)=>{s.waiting=(s.waiting||0)+1;const limit=kind==='image'?API_PER_MIN-24:API_PER_MIN,mine=(turn[kind]||Promise.resolve()).then(async()=>{for(;;){const now=Date.now();while(sent.length&&now-sent[0]>=61_000)sent.shift();if(sent.length<limit)break;await sleep(200)}sent.push(Date.now());R.apiCalls++;R.apiPeak=Math.max(R.apiPeak,sent.length)}).finally(()=>s.waiting--);turn[kind]=mine.catch(()=>{});return mine};
  const saveKey=url=>new URL(url).pathname+new URL(url).search;

  async function openBrowser(s){
    s.tag=`cardseek-check-${runId}-${s.name}`;s.dir=path.join(os.tmpdir(),s.tag);live.add(s);
    s.launch=pw[s.engine].launchPersistentContext(s.dir,{headless:true,viewport:{width:s.width,height:HEIGHT[s.width]},locale:'zh-TW',timezoneId:'Asia/Taipei',colorScheme:s.theme,hasTouch:s.width<1000,serviceWorkers:'block',handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false,timeout:30_000,...(s.engine==='chromium'?{userAgent:CHROME_UA}:{})});
    s.ctx=await s.launch;
    await s.ctx.addInitScript(theme=>{try{localStorage.setItem('cardseek-theme',theme);localStorage.setItem('cardseek-lang','zh-TW');localStorage.setItem('cs-tour-done','1')}catch{}window.__csp=[];document.addEventListener('securitypolicyviolation',e=>window.__csp.push(e.effectiveDirective+' '+e.blockedURI))},s.theme);
    await s.ctx.route('**/*',async route=>{const q=route.request(),own=q.url().startsWith(base+'/');try{
      if(!['GET','HEAD'].includes(q.method())){R.blockedWrites.add(q.method()+' '+q.url().split('?')[0]);return await route.fulfill({status:204,body:''})}
      if(!own||!new URL(q.url()).pathname.startsWith('/api/'))return await route.continue();
      const hit=!s.fresh&&saved.get(saveKey(q.url()));if(hit)return await route.fulfill(hit);
      await gate(s,new URL(q.url()).pathname.startsWith('/api/images/')?'image':'data');await route.continue()}catch{/* 換頁時請求已取消 */}});
  }
  async function newPage(s){
    const p=await s.ctx.newPage();p.log=[];p.owner=s;p.setDefaultTimeout(20_000);
    p.on('pageerror',e=>p.log.push({check:'程式錯誤',detail:e.message.split('\n')[0].slice(0,200)}));
    p.on('console',m=>{if(m.type()==='error'&&/content[- ]security[- ]policy/i.test(m.text()))p.log.push({check:'CSP 阻擋',detail:m.text().slice(0,220)})});
    p.on('response',async r=>{const u=r.url(),own=u.startsWith(base+'/');
      if(r.status()>=400)return own?p.log.push({check:'本站 4xx／5xx',detail:r.status()+' '+u.slice(base.length,base.length+200)}):R.thirdParty.add(r.status()+' '+u.slice(0,200));
      if(own&&r.status()===200&&r.request().method()==='GET'&&new URL(u).pathname.startsWith('/api/')&&(s.fresh||!saved.has(saveKey(u))))try{const headers=await r.allHeaders();delete headers['content-encoding'];delete headers['content-length'];saved.set(saveKey(u),{status:200,headers,body:await r.body()})}catch{/* 頁面已關 */}});
    p.on('requestfailed',q=>{const why=q.failure()?.errorText||'';if(/abort|cancel|csp/i.test(why))return;const u=q.url();u.startsWith(base+'/')?p.log.push({check:'本站連線失敗',detail:why+' '+u.slice(base.length,base.length+200)}):R.thirdParty.add(why+' '+u.slice(0,200))});
    return p;
  }
  // 等到真的載完：條件連續三次成立，而且高度不再變。30 秒只是上限，排隊等 API 的時間不算
  async function ready(p,selector){
    let left=30_000,calm=0,height=-1,why='';
    while(left>0){const queued=p.owner.waiting>0,t=Date.now();why=await p.evaluate(settled,selector).catch(e=>'頁面切換中 '+e.message.slice(0,60));const h=await p.evaluate(()=>document.documentElement.scrollHeight).catch(()=>-1);
      calm=!why&&!queued&&h===height?calm+1:0;height=h;if(calm>=3)return '';await sleep(200);if(!queued)left-=Date.now()-t}
    return why||'頁面高度一直在變';
  }
  async function sweepDown(p){ // 捲過整頁讓延後載入的圖出現
    await p.evaluate(async()=>{const s=document.querySelector('#modal.open .dialog')||document.scrollingElement;for(let y=0;y<s.scrollHeight&&y<16_000;y+=innerHeight*.8){s.scrollTo({top:y,behavior:'instant'});await new Promise(r=>setTimeout(r,90))}});
  }
  const toEdge=(p,edge)=>p.evaluate(edge=>{const s=document.querySelector('#modal.open .dialog')||document.scrollingElement;s.scrollTo({top:edge==='top'?0:s.scrollHeight,behavior:'instant'})},edge);

  async function runAxe(p){
    await p.evaluate(axe);
    return p.evaluate(async()=>{
      // 卡圖上的 SAMPLE 浮水印是裝飾，已設 aria-hidden，axe 仍當成按鈕文字；只略過這一個元素的這一條
      const falseAlarm=(rule,e)=>rule==='label-content-name-mismatch'&&e?.matches('.detail-art')&&!!e.querySelector('.card-sample-watermark[aria-hidden="true"]');
      return (await axe.run(document,{resultTypes:['violations'],preload:false/* 開著會自己去抓 Google 字型，被 CSP 擋下變成假警報 */})).violations.map(v=>({...v,nodes:v.nodes.filter(n=>!falseAlarm(v.id,document.querySelector(n.target[0])))})).filter(v=>v.nodes.length&&/serious|critical/.test(v.impact)).map(v=>({check:'無障礙',detail:`${v.impact==='critical'?'嚴重':'重大'} ${v.id}`,note:`${v.nodes.length} 處，例如 ${v.nodes[0].target.join(' ').slice(0,120)}`}));
    });
  }
  async function checkPage(s,id){
    const P=PAGES[id],p=await newPage(s),bad=[],add=(check,list)=>{for(const detail of list)bad.push({check,detail})};
    try{
      await p.goto(base+P.url,{waitUntil:'load',timeout:45_000});
      const slow=await ready(p,P.ready);if(slow)add('沒有載完',[slow]);
      for(const [label,test,arg] of P.must)if(!await p.evaluate(test,arg).catch(()=>false))add('關鍵內容',['缺少：'+label]);
      const file=path.join(OUT,`${id}-${s.width}-${s.theme}-${s.engine}${s.again?'-retry':''}.png`);
      await toEdge(p,'top');add('固定列蓋住按鈕',await p.evaluate(covered,'top'));
      await p.screenshot({path:file,animations:'disabled'});
      const layout=file.replace('.png','-layout.png');await p.screenshot({path:layout,animations:'disabled',caret:'hide',mask:MASK.filter(m=>s.width>=1000||!P.ready.includes('#detail')||m.startsWith('#detail')||m.startsWith('[data-price')).map(m=>p.locator(m))/* 手機的卡片頁蓋住卡牆，遮底下的卡會連卡片頁一起塗掉 */});
      const axeOn=s.engine==='chromium'&&s.width!==768,first=axeOn?await runAxe(p):[];
      await sweepDown(p);await ready(p,P.ready);await toEdge(p,'bottom');
      add('固定列蓋住按鈕',await p.evaluate(covered,'bottom'));
      const a=await p.evaluate(audit);if(a.overflow.length)add('左右溢出',[a.overflow.join('；')]);add('破圖',a.broken);
      add('CSP 阻擋',[...new Set(await p.evaluate(()=>window.__csp))]);
      let a11y=null;if(first.length){await toEdge(p,'top');a11y=classify(first,await runAxe(p))} // 只重跑 axe，不必整頁重來
      bad.push(...p.log);
      return {bad,file,layout,a11y};
    }finally{await p.close().catch(()=>{})}
  }

  // ---------- 操作 ----------
  const OPS={
    'op-card':['開卡、重新整理、返回、上一張／下一張',async p=>{
      await start(p,'series');const wall=await tiles(p);await openTile(p,p.locator('#cards .card').nth(1));let d=await shownCard(p);expect(same(d,wall[1]),'點開的不是同一張卡',wall[1],d);
      await p.reload({waitUntil:'load'});await cardReady(p);d=await shownCard(p);expect(same(d,wall[1]),'重新整理後變成別張卡',wall[1],d);
      await p.goBack();await p.waitForFunction(()=>!document.querySelector('#modal').classList.contains('open')&&document.querySelector('#cards .card')&&!/[?&]card=/.test(location.search)).catch(()=>{throw new Error('按返回後沒有回到卡牆')});
      await ready(p,'#cards .card');await openTile(p,p.locator('#cards .card').nth(1));
      for(const [step,i,label] of [[1,2,'下一張'],[-1,1,'上一張']]){await p.locator(`#modal [data-card-step="${step}"]`).first().click();await p.waitForFunction(n=>document.querySelector('#detail').innerText.includes(n),wall[i].no).catch(()=>{});await cardReady(p);d=await shownCard(p);expect(same(d,wall[i]),label+'不是卡牆上的那張',wall[i],d)}
    }],
    'op-more':['載入更多不重複',async p=>{
      await start(p,'all');for(const n of [96,144]){await p.locator('#loadMore').click();await p.waitForFunction(n=>document.querySelectorAll('#cards .card').length>=n,n,{timeout:30_000}).catch(()=>{throw new Error(`按了載入更多，卡片沒有到 ${n} 張`)})}
      const ids=await p.evaluate(()=>[...document.querySelectorAll('#cards .card .card-open-hit')].map(e=>e.getAttribute('href')));expect(new Set(ids).size===ids.length,'載入更多出現重複的卡',ids.length,new Set(ids).size);
    }],
    'op-art':['借用卡圖的標示、圖站斷線時換圖',async p=>{
      const art=()=>[...document.querySelectorAll('#cards .card')].map(c=>{const i=c.querySelector('img[data-img-error]');return {no:c.querySelector('.card-no').innerText.trim(),region:c.querySelector('.card-open-hit').dataset.cardRegion,src:i?.src||'',shown:!!i?.naturalWidth&&i.checkVisibility(),note:c.querySelector('.card-lang-note')?.innerText.trim()||''}});
      // 日版舊彈借的是 TCGplayer 上的日文卡圖，資料庫有 524 張的語言記成英文
      await start(p,'series','/?game=pokemon&region=JP&series=pokemon-tcgdex-ja-pmcg1');const wall=(await p.evaluate(art)).filter(c=>c.src.includes('product-images.tcgplayer.com')),wrong=wall.filter(c=>c.note!=='TCGplayer 卡圖');
      expect(wall.length>0&&!wrong.length,'日文卡圖標錯','TCGplayer 卡圖',wrong[0]||'沒有 TCGplayer 圖');
      // 回空的圖來模擬斷線：WebKit 對中止的請求不觸發圖片錯誤
      let cut=0;await p.route('https://asia.pokemon-card.com/**',r=>{cut++;return r.fulfill({status:200,contentType:'image/png',body:''})});
      await start(p,'search','/?q='+encodeURIComponent('烈獄狂火X'));await sweepDown(p);
      // 載不到的圖會先等 1.5 秒重試才換備援，標示在載完後才出現，所以等到全部換好或逾時
      const bad=async()=>(await p.evaluate(art)).filter(c=>c.region==='TW'&&!(c.shown&&c.note==='暫用日版卡圖'));let left=await bad();
      for(let i=0;cut&&left.length&&i<40;i++){await sleep(500);left=await bad()}
      expect(!cut||!left.length,'台版圖站斷線時沒有改用日版圖','暫用日版卡圖',left[0]);
      // 航海王同一卡號有異圖卡：圖載不到時只能說連不上，不能換成另一張插圖
      const id='onepiece-official-op18-011',block=file=>p.route(u=>decodeURIComponent(u.href).includes(`/${file}.png`),r=>r.fulfill({status:200,contentType:'image/png',body:''}));
      const unavailable=async(where,box)=>{let got;for(let i=0;i<40;i++){got=await p.evaluate(s=>{const b=document.querySelector(s),i=b?.querySelector('img[data-img-error]');return {text:!!b?.querySelector('.image-fallback')?.checkVisibility(),other:i&&!i.hidden&&i.naturalWidth?decodeURIComponent(i.src).split('/').pop():''}},box);if(got.text||got.other)break;await sleep(500)}expect(got.text&&!got.other,where+'：異圖卡的圖載不到','圖片來源連不上',got)};
      await block('OP18-011');await start(p,'search','/?q='+encodeURIComponent('納菲魯塔利・薇薇'));const tile=`#cards .card:has([data-card-open="${id}"])`;await p.locator(tile).first().scrollIntoViewIfNeeded();await unavailable('搜尋',tile);
      // 換一張卡：上面擋掉的空圖會留在瀏覽器快取
      await block('OP18-001_p1');await p.goto(`${base}/?game=onepiece&region=TW&card=onepiece-official-op18-001-p1`,{waitUntil:'load'});await cardReady(p);await unavailable('卡片頁','#detail .detail-art');
    }],
    'op-yugioh':['遊戲王卡牆與點開是同一版本',async p=>{
      for(const [no,set] of [['GLVI-EN036','glvi'],['LOB-014','lob']]){
        await start(p,'series','/?game=yugioh&region=US&series=yugioh-ygoprodeck-'+set);
        const tile=p.locator('#cards .card').filter({has:p.locator('.card-no',{hasText:new RegExp('^\\s*'+no+'\\s*$')})}).first();
        for(let i=0;i<3&&!await tile.count();i++){const n=await p.locator('#cards .card').count();await p.locator('#loadMore').click();await p.waitForFunction(n=>document.querySelectorAll('#cards .card').length>n,n)}
        const wall=(await tiles(p)).find(t=>t.no===no);await openTile(p,tile);const d=await shownCard(p);expect(same(d,wall)&&d.facts.toLowerCase().includes(wall.rarity.toLowerCase())&&d.printing===wall.printing,'卡牆與點開不是同一版本',wall,d);
      }
    }]
  };
  const expect=(ok,msg,want,got)=>{if(!ok)throw new Error(`${msg}：應為 ${JSON.stringify(want)}，實際 ${JSON.stringify(got)}`)};
  const same=(d,t)=>d.name.startsWith(t.name)&&d.facts.includes(t.no);
  const start=async(p,id,url)=>{await p.goto(base+(url||PAGES[id].url),{waitUntil:'load',timeout:45_000});const why=await ready(p,'#cards .card');if(why)throw new Error('卡牆沒有載完：'+why)};
  const cardReady=async p=>{const why=await ready(p,'#modal.open #detail .detail-flow:not(.detail-preview)');if(why)throw new Error('卡片頁沒有載完：'+why)};
  const openTile=async(p,tile)=>{await tile.scrollIntoViewIfNeeded();await tile.locator('.card-open-hit').click();await cardReady(p)};
  const tiles=p=>p.evaluate(()=>[...document.querySelectorAll('#cards .card')].map(c=>({no:c.querySelector('.card-no').innerText.trim(),name:c.querySelector('h3').innerText.trim(),rarity:c.querySelector('.card-rarity').innerText.trim(),printing:new URL(c.querySelector('.card-open-hit').href).searchParams.get('printing')})));
  const shownCard=p=>p.evaluate(()=>({name:document.querySelector('#detail h2').innerText.trim(),facts:(document.querySelector('#detail .detail-key-facts,#detail .dkf,#detail .card-identity')?.innerText||'').replace(/\s+/g,' '),printing:new URLSearchParams(location.search).get('printing')}));
  async function checkOp(s,id){
    const p=await newPage(s),file=path.join(OUT,`${id}-${s.width}-${s.engine}${s.again?'-retry':''}.png`);let bad=[];
    try{try{await OPS[id][1](p)}catch(e){bad.push({check:'操作',detail:`${OPS[id][0]}：${e.message.split('\n')[0].slice(0,400)}`})}
      await p.screenshot({path:file}).catch(()=>{});return {bad:[...bad,...p.log],file}}finally{await p.close().catch(()=>{})}
  }

  // ---------- 標準圖比對：在空白分頁用 canvas 比，不另外裝比圖套件 ----------
  // shortcut: 只比第一個畫面；下方內容每天變，要比更下面時先決定哪些區塊固定
  const refOf=file=>path.join(BASELINE,path.basename(file).replace(/(-retry)?-layout/,''));
  async function layoutDiff(s,file){
    const ref=refOf(file);if(!fs.existsSync(ref))return null;
    const data=f=>'data:image/png;base64,'+fs.readFileSync(f,'base64');
    const p=await s.ctx.newPage();
    try{return await p.evaluate(async([a,b])=>{const load=async u=>{const i=new Image();i.src=u;await i.decode();const c=document.createElement('canvas');c.width=i.width;c.height=i.height;const x=c.getContext('2d');x.drawImage(i,0,0);return {w:i.width,h:i.height,d:x.getImageData(0,0,i.width,i.height).data}};
      const [x,y]=[await load(a),await load(b)];if(x.w!==y.w||x.h!==y.h)return {ratio:1,top:0,bottom:y.h};
      let n=0,top=x.h,bottom=0;for(let i=0;i<x.d.length;i+=4)if(Math.abs(x.d[i]-y.d[i])+Math.abs(x.d[i+1]-y.d[i+1])+Math.abs(x.d[i+2]-y.d[i+2])>96){n++;const row=Math.floor(i/4/x.w);top=Math.min(top,row);bottom=Math.max(bottom,row)}
      return {ratio:n/(x.w*x.h),top,bottom}},[data(ref),data(file)])}finally{await p.close()}
  }
  async function runCheck(s,id){
    const op=id.startsWith('op-'),once=async()=>{const r=op?await checkOp(s,id):await checkPage(s,id);if(r.layout&&!opt['update-baseline']){const d=await layoutDiff(s,r.layout);r.noRef=!d;if(d?.ratio>.015)r.bad.push({check:'版面和標準圖不同',detail:`${(d.ratio*100).toFixed(1)}% 的畫面，位置 y ${d.top}～${d.bottom}`})}return r};
    const guard=async f=>{
      let timer;const limit=Math.max(1000,Math.min(100_000,HARD_STOP_MS-(Date.now()-t0)));
      const timeout=new Promise((_,fail)=>{timer=setTimeout(()=>{for(const p of s.ctx.pages().slice(1))p.close().catch(()=>{});fail(new Error('時間到還沒檢查完'))},limit)});
      try{return await Promise.race([f(),timeout])}catch(e){return {bad:[{check:'開不起來',detail:e.message.split('\n')[0].slice(0,200)}]}}
      finally{clearTimeout(timer)} // 不取消的話，時間一到會關掉後面正在檢查的分頁
    };
    const t=Date.now();R.checked++;s.fresh=s.again=false;let r=await guard(once),verdict={problems:[],flaky:[]};
    if(r.bad.length&&late())R.toolErrors.push(`${s.name}/${id}：時間到，失敗後沒有重跑：${r.bad.map(x=>x.check+' '+x.detail).join('；').slice(0,300)}`);
    else if(r.bad.length&&!stopped){s.fresh=r.bad.some(x=>!/版面|溢出|蓋住/.test(x.check));s.again=true;const firstShot=r.file,again=await guard(once);verdict=classify(r.bad,again.bad);if(!verdict.problems.length&&firstShot)for(const x of verdict.flaky)if(r.bad.includes(x))x.shot=firstShot;r=again}
    console.error(`  ${s.name}/${id} ${((Date.now()-t)/1000).toFixed(1)} 秒${verdict.problems.length||r.a11y?.problems.length?'　有問題':verdict.flaky.length?'　偶發':''}`);
    const tag={page:op?OPS[id][0]:PAGES[id].name,width:s.width,engine:s.engine,theme:s.theme,shot:r.file};
    for(const k of ['problems','flaky'])R[k].push(...[...verdict[k],...(r.a11y?.[k]||[])].map(x=>({...tag,...x})));
    if(r.noRef)R.undecided.push(`${tag.page}｜${s.width}｜${s.engine}${s.theme==='dark'?'｜深色':''}`);
    if(r.layout&&!r.bad.some(x=>x.check!=='版面和標準圖不同'))shots.push(r.layout);
  }

  // 每段一個全新設定檔；淺色看全部寬度，深色抽查 Chromium 390 與 1440
  const segments=[];
  for(const width of [390,768,1440])for(const engine of ['chromium','webkit','firefox']){const mk=(theme,kind,ids)=>segments.push({name:`${engine}-${width}-${kind}`,engine,width,theme,ids});
    mk('light','light',Object.keys(PAGES));mk('light','ops',Object.keys(OPS));if(engine==='chromium'&&width!==768)mk('dark','dark',Object.keys(PAGES))}
  for(const s of segments)s.ids=s.ids.filter(id=>only.test(`${s.name}/${id}`));
  const queue=segments.filter(s=>s.ids.length);if(!queue.length)throw new Error('--only 沒有符合的區段：'+segments.map(s=>s.name).join('、'));
  const cleanup=async()=>{for(const s of [...live]){try{await closeBrowser(s)}catch(e){R.toolErrors.push(s.name+'：'+e.message)}live.delete(s)}};
  for(const sig of ['SIGINT','SIGTERM','SIGBREAK','SIGHUP'])process.on(sig,async()=>{if(stopped)return;stopped=true;console.error('中斷，正在關閉瀏覽器…');await cleanup();process.exit(2)});
  try{
    await sweepOldRuns();
    await Promise.all(Array.from({length:MAX_BROWSERS},async()=>{for(let s;!stopped&&(s=queue.shift());){
      if(late()){R.toolErrors.push(`${s.name}：時間到，沒有檢查`);continue}
      const t=Date.now();
      try{await openBrowser(s);for(const id of s.ids){if(stopped)break;if(late()){R.toolErrors.push(`${s.name} ${id}：時間到，沒有檢查`);continue}await runCheck(s,id)}}
      catch(e){R.toolErrors.push(`${s.name}：${e.message.split('\n')[0].slice(0,200)}`)}
      finally{if(!stopped){try{await closeBrowser(s)}catch(e){R.toolErrors.push(`${s.name}：${e.message}`)}live.delete(s)}}
      R.segments[s.name]=Math.round((Date.now()-t)/1000);console.error(`${s.name} 完成，${R.segments[s.name]} 秒`);
    }}));
  }finally{if(!stopped)await cleanup()}
  if(stopped)return new Promise(()=>{}); // 由上面的中斷處理收尾並結束
  if(opt['update-baseline']){fs.mkdirSync(BASELINE,{recursive:true});for(const f of shots)fs.copyFileSync(f,refOf(f));console.error(`標準圖更新 ${shots.length} 張：${BASELINE}`)}
  Object.assign(R,{seconds:Math.round((Date.now()-t0)/1000),thirdParty:[...R.thirdParty],blockedWrites:[...R.blockedWrites]});
  const text=summarize(R);fs.writeFileSync(path.join(OUT,'summary.md'),text);fs.writeFileSync(path.join(OUT,'result.json'),JSON.stringify({exitCode:exitCode(R),...R},null,1));
  for(const old of fs.readdirSync(path.join(HOME,'runs')).filter(d=>/^\d{8}-\d{6}-\d+$/.test(d)).sort().slice(0,-KEEP_RUNS))fs.rmSync(path.join(HOME,'runs',old),{recursive:true,force:true});
  console.log(text+`\n完整結果：${path.join(OUT,'result.json')}`);
  return exitCode(R);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main(process.argv.slice(2)).then(code=>process.exit(code),e=>{console.error('檢查工具自己壞掉：'+e.message);process.exit(2)});
