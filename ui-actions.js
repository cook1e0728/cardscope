// Delegated handlers for what used to be inline onclick/onerror attributes. The page's CSP has script-src-attr 'none',
// so markup carries data attributes instead: data-do="<action>" data-arg="<id>" for clicks, data-img-error="<kind>" for a failed <img>.
// (Card images use data-img-error="card"; that handler lives in ui-enhancements.js next to resilientImage.)
(function(){
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  // Whitelist, looked up on window at click time so navigation-state.js wrappers of choose/openCard are the ones that run.
  const ACTIONS=['choose','openCard','openProduct','chooseProductCategory'];
  // 卡片與系列是真連結（<a href>，搜尋引擎才找得到頁面）：一般點擊留在頁內開，Ctrl／Cmd／中鍵照瀏覽器預設開新分頁。
  window.plainClick=event=>event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.shiftKey&&!event.altKey;
  const query=params=>'/?'+Object.entries(params).filter(([,value])=>value).map(([key,value])=>`${key}=${encodeURIComponent(value)}`).join('&');
  window.cardHref=(game,card,printing)=>query({game,card,printing});
  window.seriesHref=(game,series,region)=>query({game,series,region});
  document.addEventListener('click',event=>{
    const el=event.target.closest?.('[data-do]');
    if(!el||!ACTIONS.includes(el.dataset.do)||typeof window[el.dataset.do]!=='function')return;
    if(el.tagName==='A'){if(!window.plainClick(event))return;event.preventDefault()}
    if(el.dataset.do==='openCard')el.focus?.({preventScroll:true}); // Safari 點連結不會給焦點，關閉詳細頁時才回得來
    window[el.dataset.do](el.dataset.arg,...(el.dataset.number?[{number:el.dataset.number}]:[]));
  });
  // ⓘ：解釋規則的句子收在這裡，點開才看。用 <details>，Enter／Space 開關；Esc、點外面或再按一次都能關。
  // label 與 body 由呼叫端跳脫（body 是 HTML）。內容用絕對定位浮在原處，不推動版面；太靠邊時往內推，不超出視窗。
  window.infoTip=(label,body,cls='')=>`<details class="info-tip${cls?' '+cls:''}"><summary aria-label="${t('說明：{label}',{label:String(label).replace(/[&<>"']/g,ch=>'&#'+ch.charCodeAt(0)+';')})}"><span aria-hidden="true">ⓘ</span></summary><div class="info-body">${body}</div></details>`;
  const fitTip=tip=>{
    const body=tip.querySelector('.info-body');if(!body)return;
    body.style.left='';body.style.right='';
    const box=body.getBoundingClientRect();
    const delta=Math.max(8-box.left,Math.min(0,innerWidth-8-box.right));
    if(delta!==0){body.style.left=((body.offsetLeft||0)+delta)+'px';body.style.right='auto'}
  };
  document.addEventListener('toggle',event=>{const tip=event.target;if(tip.matches?.('details.info-tip')&&tip.open)fitTip(tip)},true);
  // 轉向後畫面寬度變了，開著的說明要重新往內推
  window.addEventListener?.('resize',()=>document.querySelectorAll('details.info-tip[open]').forEach(fitTip));
  document.addEventListener('click',event=>{for(const tip of document.querySelectorAll('details.info-tip[open]'))if(!tip.contains(event.target))tip.open=false});
  // 捕獲階段先處理：開著說明時第一次 Esc 只關說明（不連帶關掉後面的詳細視窗），焦點回到 ⓘ。
  document.addEventListener('keydown',event=>{
    const tip=event.key==='Escape'&&document.querySelector('details.info-tip[open]');if(!tip)return;
    tip.open=false;tip.querySelector('summary').focus();event.stopPropagation();event.preventDefault();
  },true);
  // 官方卡圖與商品圖是原檔（一張 0.2～2.8 MB），瀏覽器內建的 lazy 會提早 1,250～2,500px 下載。標記寫 data-src，插入頁面後呼叫這支，快捲到才換上網址。
  // 先放同比例的透明圖佔位，載入前後版面不跳動；margin 是提早多少開始載。載過的網址直接換上，重畫時不閃。
  const loaded=new Set();
  window.loadWhenNear=(root,margin='300px',scrollMargin='300px')=>{
    const show=img=>{if(!img.dataset.src)return;loaded.add(img.dataset.src);img.src=img.dataset.src;img.removeAttribute('data-src')},imgs=[...root?.querySelectorAll?.('img[data-src]')||[]];
    if(typeof IntersectionObserver!=='function')return imgs.forEach(show);
    const watch=new IntersectionObserver(entries=>{for(const entry of entries)if(entry.isIntersecting){watch.unobserve(entry.target);show(entry.target)}},{rootMargin:margin,scrollMargin});
    for(const img of imgs){
      if(loaded.has(img.dataset.src)){show(img);continue}
      img.src=`data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${img.getAttribute('width')||1} ${img.getAttribute('height')||1}'/%3E`;
      watch.observe(img);
    }
  };
  const FAILED={
    remove:img=>img.remove(),
    'swap-display':img=>{img.style.display='none';img.nextElementSibling.style.display='grid'},
    'swap-hidden':img=>{img.hidden=true;img.nextElementSibling.hidden=false},
    // 官方站偶爾單次載入失敗：先隔 1.5 秒重試一次，仍失敗才改成代碼磚。
    'retry-type':img=>{
      // Cloudflare 縮圖失敗（未開啟、超過免費額度回 9422）：改載原圖，不算重試次數。
      const original=img.src.match(/\/cdn-cgi\/image\/[^/]+\/(https:\/\/.+)$/);if(original){img.src=original[1];return}
      if(!img.dataset.retried){img.dataset.retried='1';if(img.style)img.style.visibility='hidden';const src=img.src;setTimeout(()=>{img.src=src+(src.includes('?')?'&':'?')+'retry=1'},1500);return}
      img.parentElement.classList.add('is-type');img.remove();
    }
  };
  // error and load do not bubble, but capture listeners on document still see them.
  document.addEventListener('error',event=>{const kind=event.target?.dataset?.imgError;if(Object.hasOwn(FAILED,kind??''))FAILED[kind](event.target)},true);
  document.addEventListener('load',event=>{if(event.target?.dataset?.imgError==='retry-type'&&event.target.style)event.target.style.visibility=''},true);
})();
