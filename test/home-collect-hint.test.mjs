import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

// 柔性登入提示（使用者回報①）：沒登入、沒開同步碼的人，第 3 次收藏成功時提醒一次；其餘情況都不出現。
const read=name=>readFile(new URL(`../${name}`,import.meta.url),'utf8');
const [ui,layout,v2]=await Promise.all(['ui-enhancements.js','catalog-layout.css','look-v2.css'].map(read));
const cut=ui.slice(ui.indexOf('// 柔性登入提示'),ui.indexOf('function setWatchQuantity'));

function setup({signedIn=false,failWrites=false,stored={},userAgent=''}={}){
  const storage=new Map(Object.entries(stored)),nodes={},timers=[],log={sync:0,toast:0};
  const mk=()=>{const handlers={};return {hidden:false,className:'',attrs:{},innerHTML:'',classList:{add(){},remove(){}},setAttribute(k,v){this.attrs[k]=v},addEventListener(t,fn){handlers[t]=fn},click(act){handlers.click({target:{closest:()=>({dataset:{syncHint:act}})}})},contains:()=>false}};
  const body={append(node){nodes[node.id]=node}};
  const sandbox=vm.createContext({
    t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k,
    syncState:signedIn?{google:true}:null,
    uiLocal:{get:(key,fallback)=>storage.get(key)||fallback,set:(key,value)=>{if(failWrites)return false;storage.set(key,value);return true}},
    $:id=>nodes[id]||null,document:{body,activeElement:null,createElement:()=>mk()},
    openSyncDialog:()=>{log.sync++},setTimeout:fn=>timers.push(fn)&&timers.length,clearTimeout(){},
    navigator:{userAgent},toastShown:0
  });
  vm.runInContext(cut.replace("let toast=$('brandCollectionToast');","let toast={classList:{add(){log.toast++},remove(){}},setAttribute(){},innerHTML:''};").replace(/if\(!toast\)\{[^}]*\}/,''),sandbox);
  Object.assign(sandbox,{log});
  return {storage,nodes,timers,log,collect:()=>vm.runInContext('showCollectionToast()',sandbox)};
}

test('第 3 次收藏才出現提示；前兩次與之後都只出一般的「已加入收藏」小卡',()=>{
  const t=setup();
  t.collect();t.collect();
  assert.equal(t.nodes.syncHint,undefined);assert.equal(t.log.toast,2);
  t.collect();
  assert.equal(t.log.toast,2,'第 3 次用提示取代小卡，兩張卡不疊在一起');
  const hint=t.nodes.syncHint;
  assert.equal(hint.hidden,false);
  assert.match(hint.innerHTML,/收藏只存在這台裝置的瀏覽器。登入 Google 可以在其他裝置同步。/);
  assert.match(hint.innerHTML,/data-sync-hint="login">登入同步<\/button>/);assert.match(hint.innerHTML,/data-sync-hint="dismiss">不用了<\/button>/);
  assert.equal(hint.attrs.role,'status');
  assert.doesNotMatch(hint.innerHTML,/\son[a-z]+=/);
  assert.equal(t.storage.get('cardscope-sync-hint-seen'),'1');
  hint.hidden=true;t.collect();t.collect();
  assert.equal(t.nodes.syncHint.hidden,true,'看過一次就不再出現');assert.equal(t.log.toast,4);
});

test('從 Instagram 等 App 的內建瀏覽器進來：第 1 次收藏就提醒，只提醒一次',()=>{
  const t=setup({userAgent:'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/21F90 Instagram 390.0.0'});
  t.collect();
  assert.match(t.nodes.syncHint.innerHTML,/收藏只存在這個 App 的內建瀏覽器/);assert.doesNotMatch(t.nodes.syncHint.innerHTML,/登入 Google/);
  t.nodes.syncHint.hidden=true;t.collect();t.collect();
  assert.equal(t.nodes.syncHint.hidden,true);assert.equal(t.log.toast,2);
});

test('「登入同步」開雲端同步對話框、「不用了」只關掉；兩者都收起提示',()=>{
  const login=setup();for(let i=0;i<3;i++)login.collect();
  login.nodes.syncHint.click('login');
  assert.equal(login.log.sync,1);assert.equal(login.nodes.syncHint.hidden,true);
  const skip=setup();for(let i=0;i<3;i++)skip.collect();
  skip.nodes.syncHint.click('dismiss');
  assert.equal(skip.log.sync,0);assert.equal(skip.nodes.syncHint.hidden,true);
});

test('15 秒後自己收起，沒有擋住操作的遮罩',()=>{
  const t=setup();for(let i=0;i<3;i++)t.collect();
  t.timers.at(-1)();
  assert.equal(t.nodes.syncHint.hidden,true);
});

test('已登入或已開同步碼不提示；記錄已看過、或 localStorage 寫不進去也不提示',()=>{
  const signed=setup({signedIn:true});for(let i=0;i<5;i++)signed.collect();
  assert.equal(signed.nodes.syncHint,undefined);assert.equal(signed.log.toast,5);
  const seen=setup({stored:{'cardscope-sync-hint-seen':'1','cardscope-collect-adds':'2'}});seen.collect();
  assert.equal(seen.nodes.syncHint,undefined);
  const broken=setup({failWrites:true});for(let i=0;i<5;i++)broken.collect();
  assert.equal(broken.nodes.syncHint,undefined,'寫不進去就無法記住「看過」，寧可不出現');
});

test('樣式：按鈕至少 44px、固定在角落（不蓋整頁、不用遮罩）、手機停在底部導覽上方、側板開著時移到右上角',()=>{
  const block=layout.slice(layout.indexOf('.sync-hint{position:fixed'),layout.indexOf('.sync-hint button:focus-visible'));
  assert.match(block,/\.sync-hint\{position:fixed;right:22px;bottom:22px/);
  assert.match(block,/\.sync-hint\[hidden\]\{display:none\}/);
  assert.match(block,/\.sync-hint button\{min-width:44px;min-height:44px/);
  assert.doesNotMatch(block,/backdrop|inset:0|width:100(?:vw|%)/);
  assert.match(layout,/\.brand-collection-toast,\.sync-hint\{right:12px;bottom:74px\}/);
  assert.match(v2,/body:has\(#modal\[data-mode="panel"\]\.open\) \.sync-hint\{top:calc/);
  assert.match(ui,/hint\.addEventListener\('click'/);
});

test('連續收藏第 3 次顯示 syncHint 時，立即收起還在畫面上的 brandCollectionToast',()=>{
  const storage=new Map(),nodes={},cleared=[];
  let nextTimer=1;
  const mk=()=>{
    const classes=new Set(),handlers={};
    return {
      hidden:false,className:'',attrs:{},innerHTML:'',
      classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)},
      setAttribute(k,v){this.attrs[k]=v},addEventListener(t,fn){handlers[t]=fn},contains:()=>false
    };
  };
  const body={append(node){nodes[node.id]=node}};
  const sandbox=vm.createContext({
    t:(k,v)=>v?String(k).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(v,n)?String(v[n]):m):k,
    syncState:null,
    uiLocal:{get:(k,f)=>storage.get(k)||f,set:(k,v)=>{storage.set(k,v);return true}},
    $:id=>nodes[id]||null,document:{body,activeElement:null,createElement:()=>mk()},
    openSyncDialog(){},setTimeout:()=>nextTimer++,clearTimeout:id=>cleared.push(id)
  });
  vm.runInContext(cut,sandbox);
  vm.runInContext('showCollectionToast();showCollectionToast();',sandbox);
  const toast=nodes.brandCollectionToast;
  assert.equal(toast.classList.contains('show'),true,'第 2 次收藏後小卡還在顯示中');
  const toastTimer=sandbox.showCollectionToast.timer;
  vm.runInContext('showCollectionToast();',sandbox);
  assert.equal(nodes.syncHint.hidden,false,'第 3 次顯示同步提示');
  assert.equal(toast.classList.contains('show'),false,'顯示同步提示時立即收起收藏小卡，避免重疊');
  assert.ok(cleared.includes(toastTimer),'同時清掉舊的小卡計時器');
});
