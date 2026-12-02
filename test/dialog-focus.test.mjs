import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const [source,ui,html]=await Promise.all([
  readFile(new URL('../dialog-focus.js',import.meta.url),'utf8'),
  readFile(new URL('../ui-enhancements.js',import.meta.url),'utf8'),
  readFile(new URL('../index.html',import.meta.url),'utf8')
]);

function harness(){
  const listeners=[],doc={activeElement:null,addEventListener(type,handler){if(type==='keydown')listeners.push(handler)}};
  const node=name=>({name,hidden:false,isConnected:true,dataset:{},getClientRects:()=>[1],focus(){doc.activeElement=this}});
  doc.body=node('body');doc.activeElement=doc.body;
  const close=node('close'),link=node('link'),last=node('last'),opener=node('opener'),zoomButton=node('zoom'),inside=new Set([close,link,last]),classes=new Set();
  const modal={dataset:{},classList:{add:name=>classes.add(name),remove:name=>classes.delete(name),contains:name=>classes.has(name)},contains:item=>inside.has(item),querySelectorAll:()=>[close,link,last]};
  const context=vm.createContext({window:{},document:doc});
  vm.runInContext(source,context);
  const tab=(shiftKey=false)=>{const event={key:'Tab',shiftKey,defaultPrevented:false,preventDefault(){this.defaultPrevented=true}};listeners.forEach(handler=>handler(event));return event};
  const setOpen=open=>{open?classes.add('open'):classes.delete('open');modal.syncDialogFocus()};
  return {context,doc,modal,close,link,last,opener,zoomButton,tab,setOpen};
}

test('card detail dialog moves focus in, traps Tab, and returns focus on close',()=>{
  const h=harness();
  h.context.window.installDialogFocus(h.modal,{doc:h.doc,initialFocus:()=>h.close});
  h.opener.focus();
  h.setOpen(true);
  assert.equal(h.doc.activeElement,h.close,'focus moves to the close button');
  h.last.focus();
  assert.equal(h.tab().defaultPrevented,true);
  assert.equal(h.doc.activeElement,h.close,'Tab from the last control wraps to the first');
  assert.equal(h.tab(true).defaultPrevented,true);
  assert.equal(h.doc.activeElement,h.last,'Shift+Tab from the first control wraps to the last');
  h.doc.activeElement=h.doc.body;
  h.tab();
  assert.equal(h.doc.activeElement,h.close,'focus lost to the page after a re-render is pulled back in');
  h.zoomButton.focus();
  assert.equal(h.tab().defaultPrevented,false,'a dialog stacked on top keeps its own focus');
  h.setOpen(false);
  assert.equal(h.doc.activeElement,h.opener,'closing returns focus to the opener');
});

test('closing prefers the tile of the card last shown',()=>{
  const h=harness(),tile={isConnected:true,focus(){h.doc.activeElement=this}};
  h.context.window.installDialogFocus(h.modal,{doc:h.doc,initialFocus:()=>h.close,returnTarget:()=>tile});
  h.opener.focus();h.setOpen(true);h.setOpen(false);
  assert.equal(h.doc.activeElement,tile);
});

test('card detail markup is a labelled modal dialog wired to the focus helper',()=>{
  assert.match(html,/class="dialog" role="dialog" aria-modal="true" aria-label="卡片詳細資料"/);
  assert.match(html,/id="close" aria-label="關閉卡片詳細資料"/);
  assert.ok(html.indexOf('/dialog-focus.js')<html.indexOf('/ui-enhancements.js'),'helper loads before the UI script that installs it');
  assert.match(ui,/installDialogFocus\?\.\(\$\('modal'\)/);
});

test('Escape handled by the zoom view (and arrow keys handled by the tab list) do not also act on the detail dialog',()=>{
  const listener=ui.slice(ui.indexOf("document.addEventListener('keydown',event=>{if(event.defaultPrevented)return;"));
  assert.match(listener,/^document\.addEventListener\('keydown',event=>\{if\(event\.defaultPrevented\)return;/);
});

// ---- 階段 4：桌機側板不鎖 Tab，手機／平板全螢幕才鎖；視窗寬度跨過 1000px 時即時切換 ----
test('side panel mode (trap off): focus still moves in and returns, but Tab is never held inside',()=>{
  const h=harness();let panel=true;
  h.context.window.installDialogFocus(h.modal,{doc:h.doc,initialFocus:()=>h.close,trap:()=>!panel});
  h.opener.focus();
  h.setOpen(true);
  assert.equal(h.doc.activeElement,h.close,'focus still moves into the panel when it opens');
  h.last.focus();
  assert.equal(h.tab().defaultPrevented,false,'Tab from the last control leaves the panel for the wall');
  assert.equal(h.tab(true).defaultPrevented,false);
  h.doc.activeElement=h.doc.body;
  assert.equal(h.tab().defaultPrevented,false,'focus on the page is not pulled back in');
  h.setOpen(false);
  assert.equal(h.doc.activeElement,h.opener,'closing returns focus to the card that opened it');
});

test('crossing the breakpoint while open switches between free Tab and the full-screen trap',()=>{
  const h=harness();let panel=true;
  h.context.window.installDialogFocus(h.modal,{doc:h.doc,initialFocus:()=>h.close,trap:()=>!panel});
  h.opener.focus();h.setOpen(true);
  h.last.focus();
  assert.equal(h.tab().defaultPrevented,false,'wide: free');
  panel=false;
  h.last.focus();
  assert.equal(h.tab().defaultPrevented,true,'narrow (rotated phone, resized window): the full-screen page traps again');
  assert.equal(h.doc.activeElement,h.close);
  h.doc.activeElement=h.doc.body;
  h.tab();
  assert.equal(h.doc.activeElement,h.close,'focus that is out on the page is pulled into the full-screen page');
  panel=true;
  h.last.focus();
  assert.equal(h.tab().defaultPrevented,false,'back to wide: free again');
});

test('the card detail installs the focus helper with trap = full-screen mode only',()=>{
  assert.match(ui,/installDialogFocus\?\.\(\$\('modal'\),\{initialFocus:\(\)=>\$\('close'\),trap:\(\)=>window\.detailMode\(\)!=='panel'/);
});

test('FOCUSABLE includes summary so details disclosures inside dialogs are keyboard-reachable',()=>{
  assert.match(source,/const FOCUSABLE='[^']*,summary,/);
  const h=harness();
  let queried='';
  h.modal.querySelectorAll=sel=>{queried=sel;return [h.close,h.last]};
  h.context.window.installDialogFocus(h.modal,{doc:h.doc,initialFocus:()=>h.close});
  h.setOpen(true);
  h.last.focus();
  h.tab();
  assert.ok(queried.split(',').includes('summary'));
});

test('full-screen modal sets inert on #main and clears it before returning focus; side panel mode never sets inert',()=>{
  const listeners=[],main={inert:false,attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]}};
  const doc={activeElement:null,getElementById:id=>id==='main'?main:null,addEventListener(type,fn){if(type==='keydown')listeners.push(fn)}};
  let inertWhenFocused=null;
  const node=(name,onFocus)=>({name,hidden:false,isConnected:true,dataset:{},getClientRects:()=>[1],focus(){onFocus?.();doc.activeElement=this}});
  doc.body=node('body');doc.activeElement=doc.body;
  const close=node('close'),opener=node('opener',()=>{inertWhenFocused=main.inert});
  const makeModal=()=>{const cls=new Set();return {dataset:{},classList:{add:n=>cls.add(n),remove:n=>cls.delete(n),contains:n=>cls.has(n)},contains:item=>item===close,querySelectorAll:()=>[close]}};
  const modal=makeModal(),sideNav=makeModal();
  const context=vm.createContext({window:{},document:doc});
  vm.runInContext(source,context);

  let panel=true;
  context.window.installDialogFocus(modal,{doc,initialFocus:()=>close,trap:()=>!panel});
  context.window.installDialogFocus(sideNav,{doc,initialFocus:()=>close});

  // 桌機側板模式開啟：不設 inert
  opener.focus();
  modal.classList.add('open');modal.syncDialogFocus();
  assert.equal(main.inert,false,'側板模式不應把 #main 設成 inert');
  assert.equal('inert' in main.attrs,false);

  // 視窗縮窄跨過 1000px 變全螢幕模式：即時補上 inert
  panel=false;
  modal.syncDialogFocus();
  assert.equal(main.inert,true,'切換成全螢幕模式後 #main 應設為 inert');
  assert.equal(main.attrs.inert,'');

  // 同時開啟第二個鎖焦點選單（sideNav）：關閉 modal 後仍維持 inert，直到兩者都關閉
  sideNav.classList.add('open');sideNav.syncDialogFocus();
  modal.classList.remove('open');modal.syncDialogFocus();
  assert.equal(main.inert,true,'還有其他鎖焦點選單開著時維持 inert');
  sideNav.classList.remove('open');sideNav.syncDialogFocus();
  assert.equal(main.inert,false,'全部關閉後移除 #main 的 inert');
  assert.equal('inert' in main.attrs,false);

  // 關閉前先移除 inert 再還原焦點
  inertWhenFocused=null;
  opener.focus();
  modal.classList.add('open');modal.syncDialogFocus();
  assert.equal(main.inert,true);
  modal.classList.remove('open');modal.syncDialogFocus();
  assert.equal(inertWhenFocused,false,'歸還焦點給開啟按鈕時 #main 必須已解除 inert');
  assert.equal(doc.activeElement,opener);
  assert.match(ui,/function syncDetailMode\(\)\{[\s\S]*?modal\.syncDialogFocus\?\.\(\)/,'視窗寬度切換時同步呼叫 syncDialogFocus');
});

test('a locking dialog makes the top bar, bottom nav, side nav and skip link inert too, but never the landmark that holds the open dialog',()=>{
  const mark=name=>({name,inert:false,attrs:{},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},contains(item){return item===this.child}});
  const main=mark('main'),top=mark('top'),bottom=mark('bottom'),side=mark('side'),skip=mark('skip');
  const bySelector={'header.top':top,'nav.bottom':bottom,'#sideNav':side,'.skip-link':skip};
  const doc={getElementById:id=>id==='main'?main:null,querySelector:selector=>bySelector[selector]||null};
  const context=vm.createContext({window:{},document:doc});
  vm.runInContext(source,context);
  const modal={};
  context.window.setDialogInert(modal,true,doc);
  assert.deepEqual([main,top,bottom,side,skip].map(node=>node.inert),[true,true,true,true,true]);
  context.window.setDialogInert(modal,false,doc);
  assert.deepEqual([main,top,bottom,side,skip].map(node=>node.inert),[false,false,false,false,false]);
  // 手機側欄導覽：視窗本身在 #sideNav 裡，#sideNav 不能鎖
  const drawer={};side.child=drawer;
  context.window.setDialogInert(drawer,true,doc);
  assert.equal(side.inert,false);assert.equal(main.inert,true);assert.equal(top.inert,true);
});
