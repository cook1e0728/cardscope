// Keyboard focus for the card detail dialog (PRODUCT_PLAN section 4): move focus in when it opens,
// keep Tab inside while open, and return focus to the opener when it closes. Open/close is tracked
// through the `open` class so every existing close path (button, backdrop, Escape, Back) is covered.
// `trap` (default always) lets a dialog that is only a side panel at wide widths (card detail, REDESIGN_PLAN stage 4) leave Tab free: focus still moves in and returns, but it is never held.
(function(){
  const FOCUSABLE='a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
  // 多個鎖焦點視窗或導覽重疊開關時分開記鎖，全部關完才解開背景主內容的 inert
  const inertLocks=new WeakMap();
  function setDialogInert(owner,active,doc=document){
    const main=doc?.getElementById?.('main');
    if(!main)return;
    let locks=inertLocks.get(main);
    if(!locks){locks=new Set();inertLocks.set(main,locks)}
    if(active)locks.add(owner);else locks.delete(owner);
    const on=locks.size>0;
    // 背景的頂欄、底部導覽、側欄、跳到主內容連結也要鎖，否則 Tab／螢幕報讀還能跑到視窗後面；包含開著的視窗本身的地標不鎖（例如手機側欄導覽）
    const owners=[...locks];
    const landmarks=[main,...['header.top','nav.bottom','#sideNav','.skip-link'].map(selector=>doc.querySelector?.(selector)).filter(Boolean)];
    for(const node of new Set(landmarks)){
      const lock=on&&!owners.some(item=>item===node||node.contains?.(item));
      node.inert=lock;
      if(lock)node.setAttribute?.('inert','');else node.removeAttribute?.('inert');
    }
  }
  function installDialogFocus(modal,{doc=document,initialFocus,returnTarget,trap=()=>true}={}){
    if(!modal||modal.dataset.dialogFocus)return;
    modal.dataset.dialogFocus='1';
    let opener=null,wasOpen=modal.classList.contains('open');
    const focusables=()=>[...modal.querySelectorAll(FOCUSABLE)].filter(item=>!item.hidden&&item.getClientRects().length>0);
    // 只有鎖焦點模式才把背景主內容設成 inert；桌機側板不鎖焦點，讓背景維持可操作
    const syncInert=()=>setDialogInert(modal,modal.classList.contains('open')&&Boolean(trap()),doc);
    const sync=()=>{
      const open=modal.classList.contains('open');
      if(open===wasOpen){syncInert();return}
      wasOpen=open;
      if(open){
        const active=doc.activeElement;
        if(active&&active!==doc.body&&!modal.contains(active))opener=active;
        syncInert();
        (initialFocus?.()||focusables()[0])?.focus();
        return;
      }
      // 先解開背景 inert 再把焦點還給開啟元素，否則瀏覽器會忽略對 inert 內元素的 focus()
      syncInert();
      const target=returnTarget?.()||opener;opener=null;
      if(target&&target.isConnected!==false&&typeof target.focus==='function')target.focus({preventScroll:true});
    };
    syncInert();
    modal.syncDialogFocus=sync;
    if(typeof MutationObserver==='function')new MutationObserver(sync).observe(modal,{attributes:true,attributeFilter:['class']});
    doc.addEventListener('keydown',event=>{
      if(event.key!=='Tab'||!modal.classList.contains('open')||!trap())return;
      const active=doc.activeElement,inside=active&&modal.contains(active);
      // Another dialog (card zoom) manages its own focus while it is on top.
      if(!inside&&active&&active!==doc.body)return;
      const items=focusables();
      if(!items.length){event.preventDefault();return}
      const first=items[0],last=items.at(-1);
      if(!inside){event.preventDefault();(event.shiftKey?last:first).focus()}
      else if(event.shiftKey&&active===first){event.preventDefault();last.focus()}
      else if(!event.shiftKey&&active===last){event.preventDefault();first.focus()}
    });
  }
  window.setDialogInert=setDialogInert;
  window.installDialogFocus=installDialogFocus;
})();
