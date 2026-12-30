(()=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  // Same page size as index.html's CARDS_PAGE_SIZE (the first screen is 48 cards).
  const PAGE_SIZE=typeof CARDS_PAGE_SIZE==='number'?CARDS_PAGE_SIZE:48;
  const allowedGames=new Set(['all','pokemon','onepiece','yugioh','haikyuu','weiss-schwarz','dragonball-fw','union-arena']);
  const allowedRegions=new Set(['all','JP','TW','US','CN','KR','ASIA']);
  const allowedSorts=new Set(['number-asc','number-desc','rarity-desc','rarity-asc','price-asc','price-desc','release-desc','relevance']);
  const allowedPrices=new Set(['all','priced','unpriced']);
  const SITE_VIEWS=['about','privacy','collection','market','list'];
  let restoring=false,pendingSpaUrl=null,pendingSpaAfter=null;
  // 還原正在等目錄或查所屬系列（waiting）：這段時間 catalogHeld() 為真；restoringState 涵蓋整個還原（含卡牆載入中），讓換卡、關卡、切版本、進收藏都能即時反映且不被舊回應蓋掉。
  let waiting=null,restoringState=null;
  const busy=()=>restoring&&!waiting;
  const activeRestore=()=>waiting||restoringState;
  // 站內回到遊戲頁、目錄還沒到：畫面先放骨架，系列由還原流程決定，index.html 不要自己先開預設系列
  window.catalogHeld=()=>Boolean(waiting);
  // 每次換頁、每新增一筆歷史就加一：慢網路時較早那次載完，不能再改網址或畫面。
  let moves=0;
  // 使用者清除搜尋時記下是哪一次還原：那次還原不能再搜尋，也不能把舊的搜尋寫回網址。之後的換頁序號不同，自動失效。
  let cleared=-1;window.cardscopeSearchCleared=()=>{cleared=moves};
  // 已寫好新的一筆、畫面還沒換過去：這時的捲動位置是上一頁的，不能記進新的一筆。存的是那次換頁的序號，之後又有別的動作就自動失效。
  let arriving=-1;

  const node=id=>document.getElementById(id);
  const clean=value=>String(value||'').trim();
  const number=(value,fallback=0)=>{const parsed=Number(value);return Number.isFinite(parsed)&&parsed>=0?parsed:fallback};
  function findHashTarget(hash=location.hash){
    if(!hash||hash.length<2)return null;
    try{return node(decodeURIComponent(hash.slice(1)))}catch{return null}
  }
  // 內容晚到時會把錨點推走（Safari 不會自動修正），或頁面還不夠長、捲不到記下的位置：使用者還沒動之前，版面一變就再對齊一次
  let releaseTarget=()=>{},aligning=false;
  function scrollToTarget(target){
    // 重新對齊時直接到位：平滑捲動會被下一次版面變動打斷，停在半路
    if(target)keepAligned(jump=>window.scrollBelowHeader?window.scrollBelowHeader(target,undefined,jump):target.scrollIntoView?.());
  }
  function keepAligned(align){
    releaseTarget();
    const runAlign=jump=>{aligning=true;try{align(jump)}finally{aligning=false}};
    runAlign();
    const main=node('main');if(!main||typeof ResizeObserver!=='function')return;
    let first=true;const observer=new ResizeObserver(()=>{if(first)first=false;else runAlign(true)}),types=['wheel','touchstart','pointerdown','keydown','popstate'];
    const timer=setTimeout(()=>releaseTarget(),15000);
    releaseTarget=()=>{clearTimeout(timer);aligning=false;observer.disconnect();types.forEach(type=>window.removeEventListener(type,releaseTarget,true));releaseTarget=()=>{}};
    types.forEach(type=>window.addEventListener(type,releaseTarget,{capture:true,passive:true}));
    observer.observe(main);
  }
  window.scrollToTarget=scrollToTarget;
  function focusTarget(el){
    if(!el?.focus)return;
    if(el.getAttribute?.('tabindex')==null)el.tabIndex=-1;
    el.focus({preventScroll:true});
  }
  const activeCardId=()=>{
    try{return typeof activeDetailCardId!=='undefined'?activeDetailCardId:window.activeDetailCardId}
    catch{return window.activeDetailCardId}
  };
  const currentCardId=()=>clean(activeCardId()||document.querySelector('#modal.open [data-card-id]')?.dataset.cardId);
  // 詳情開啟中若切換過版本（keepPosition），網址上的 card 才是目前顯示與分享的版本，activeDetailCardId 保留給列表上一張／下一張定位。
  const urlCardId=()=>{
    const current=currentCardId();
    if(!current)return '';
    const inUrl=typeof location!=='undefined'?clean(new URLSearchParams(location.search).get('card')):'';
    return inUrl||current;
  };
  const waitFor=(predicate,timeout=10000)=>new Promise((resolve,reject)=>{const started=Date.now(),tick=()=>{if(predicate())return resolve();if(Date.now()-started>=timeout)return reject(new Error('STATE_RESTORE_TIMEOUT'));setTimeout(tick,40)};tick()});

  function clearActiveDetailCard(){
    try{if(typeof activeDetailCardId!=='undefined')activeDetailCardId=null}catch{}
    if('activeDetailCardId'in window)window.activeDetailCardId=null;
  }

  // ui-enhancements.js owns the open/close of the detail (it also keeps the card the user was looking at from jumping when the side panel changes the wall width).
  function closeDetail(){
    if(typeof window.closeCardDetail==='function'){window.closeCardDetail();return}
    node('modal')?.classList.remove('open');
    clearActiveDetailCard();
  }
  // 搜尋框、選單、滑桿自己處理 Esc／方向鍵；側板常駐時不能被這裡搶走。
  const editable=target=>Boolean(target?.closest?.('input,select,textarea,[contenteditable="true"],[contenteditable=""],[role="combobox"],[role="listbox"],[role="slider"]'));

  function moveSecondaryContent(){
    const main=document.querySelector('main.wrap'),brand=main?.querySelector('.brand-showcase'),guidance=node('betaGuidanceTitle')?.closest('.beta-guidance'),coverage=node('coverageStatus');
    if(!main||!brand)return;
    if(guidance)main.insertBefore(guidance,brand);
    if(coverage)main.insertBefore(coverage,brand);
  }

  function readLocation(){
    const params=new URLSearchParams(location.search),requestedGame=clean(params.get('game'))||'all',requestedRegion=clean(params.get('region'))||'all';
    const view=['all',...SITE_VIEWS].includes(clean(params.get('view')))?clean(params.get('view')):'';
    return {
      // 我的收藏、行情、分享清單是獨立頁，不屬於哪個遊戲：帶了 game 也當全部遊戲
      game:allowedGames.has(requestedGame)&&!['collection','market','list'].includes(view)?requestedGame:'all',
      region:allowedRegions.has(requestedRegion)?requestedRegion:'all',
      series:clean(params.get('series')),
      // view=all: a game's full card list; view=about: the data-status page; view=privacy: privacy and data sources; view=collection: 我的收藏 (this device only); view=market: 行情 (price movers and events); view=list: 唯讀圖文分享清單 (ADR 0064).
      view,
      listType:clean(params.get('t')),
      listIds:clean(params.get('ids')),
      rarity:clean(params.get('rarity'))||'all',
      price:allowedPrices.has(clean(params.get('price')))?clean(params.get('price')):'all',
      sort:allowedSorts.has(clean(params.get('sort')))?clean(params.get('sort')):'',
      query:clean(params.get('q')),
      illustrator:clean(params.get('illustrator')),
      card:clean(params.get('card')),
      printing:clean(params.get('printing')),
      pages:Math.min(20,Math.max(1,Math.floor(number(params.get('pages'),1)))),
      scrollY:number(history.state?.scrollY,number(params.get('scroll'),0))
    };
  }

  const isLanding=state=>state.game==='all'&&!state.view&&!state.query&&!state.illustrator&&!state.card;

  // 遊戲頁的搜尋是跨遊戲、不帶地區（index.html search()）：網址不能還掛著舊的 game／series／region，否則重新整理會回到那個遊戲的系列。
  const crossGameSearch=()=>typeof activeSearch!=='undefined'&&Boolean(activeSearch)&&activeSearch.game!=='all';
  // 畫面上真正送出的搜尋（換頁後 activeSearch 可能還留著舊的，不算）
  const liveSearch=()=>typeof activeSearch!=='undefined'&&activeSearch&&activeSearch.state===browse&&activeSearch.game===game?activeSearch:null;
  const searchScope=q=>q&&game!=='all'?{game:'all',series:'',region:'all'}:{};
  function urlFor(overrides={}){
    const curSearch=typeof location!=='undefined'?new URLSearchParams(location.search):null;
    const params=new URLSearchParams(),selectedGame=overrides.game??(crossGameSearch()?'all':game),region=overrides.region??(crossGameSearch()?'all':node('browseRegion')?.value??'all'),series=overrides.series??(crossGameSearch()?'':browse?.seriesId??''),rarity=overrides.rarity??cardFilters?.rarity??'all',price=overrides.price??cardFilters?.price??'all',sort=overrides.sort??(cardFilters?.sortChosen?cardFilters.sort:''),live=liveSearch(),activeIllustrator=clean(live?.illustrator),illustrator=overrides.illustrator!==undefined?clean(overrides.illustrator):(overrides.query?'':activeIllustrator),query=overrides.query!==undefined?clean(overrides.query):(illustrator?'':/* 不讀搜尋框：裡面可能是還沒送出的字 */clean(live?.q)),card=overrides.card??urlCardId(),view=overrides.view??(selectedGame==='all'?(SITE_VIEWS.includes(document.body?.dataset?.view)?document.body.dataset.view:''):!series&&browse?.all?'all':''),pages=overrides.pages??Math.max(1,Math.ceil(number(browse?.offset,0)/PAGE_SIZE));
    const listType=overrides.listType!==undefined?clean(overrides.listType):clean(curSearch?.get('t')),listIds=overrides.listIds!==undefined?clean(overrides.listIds):clean(curSearch?.get('ids'));
    if(selectedGame&&selectedGame!=='all')params.set('game',selectedGame);
    if(region&&region!=='all')params.set('region',region);
    if(series)params.set('series',series);
    if(rarity&&rarity!=='all')params.set('rarity',rarity);
    if(price&&price!=='all')params.set('price',price);
    if(sort)params.set('sort',sort);
    if(illustrator)params.set('illustrator',illustrator);
    else if(query)params.set('q',query);
    if(view)params.set('view',view);
    if(view==='list'){if(listType)params.set('t',listType);if(listIds)params.set('ids',listIds)}
    if(card)params.set('card',card);
    const printing=overrides.printing??(card&&card===clean(curSearch?.get('card'))?clean(curSearch.get('printing')):'');if(card&&printing)params.set('printing',printing);
    if(pages>1)params.set('pages',String(pages));
    const search=params.toString();return `${location.pathname}${search?`?${search}`:''}${location.hash||''}`;
  }

  // 「載入更多」連到下一頁：照目前狀態組，不讀 location（切換系列時網址要等載完才更新）。搜尋不還原分頁，就連回同一個搜尋。
  window.nextPageHref=()=>urlFor({card:'',pages:typeof activeSearch!=='undefined'&&activeSearch?1:Math.min(20,Math.ceil(number(browse?.offset,0)/PAGE_SIZE)+1)});

  function saveScroll(){
    if(!history.replaceState||restoring||aligning||arriving===moves)return;
    const y=Math.max(0,Math.round(window.scrollY||0));
    if(history.state?.scrollY===y)return;
    // Safari 10 秒內寫超過 100 次歷史就會丟錯：記不到位置沒關係，不能讓後面的開卡、換頁跟著停掉
    try{history.replaceState({...history.state,scrollY:y},'',location.href)}catch{}
  }
  window.saveNavigationScroll=saveScroll;
  // 停下 250 毫秒才寫一次；離開這一頁的動作自己會先叫 saveScroll
  let scrollSaveTimer=0;
  function scheduleSaveScroll(){clearTimeout(scrollSaveTimer);scrollSaveTimer=setTimeout(saveScroll,250)}

  // history.state.cardEntry marks the one entry that was pushed when a card was opened from the list. Closing the detail steps back
  // only from that entry; after the list changed under an open side panel (new series, search, filter) the entry is a different one
  // and closing just drops card= from it, so Esc never walks back to the previous series.
  function writeUrl(mode='replace',overrides={}){
    if(restoring){
      if(mode!=='push'||!waiting&&!overrides.query&&!overrides.illustrator&&!(restoringState&&overrides.browsePush))return;
      // 等目錄或卡牆還原時使用者自己開全部卡片、選系列、開商品，或還原途中送出搜尋：以使用者為準，還原作廢，馬上多一筆歷史，不讓舊還原收尾覆蓋原頁
      restoring=false;waiting=restoringState=pendingSpaUrl=pendingSpaAfter=null;window.cardscopeKeepScroll=false;
    }
    if(mode==='push'){moves++;clearTimeout(scrollSaveTimer);scrollSaveTimer=0}
    // 等目錄時搜尋，還原與搜尋鈕會各寫一次同樣的網址（WebKit、Firefox）：網址沒變就不多一筆歷史，否則要按兩次上一頁
    const url=urlFor(overrides),push=mode==='push'&&new URL(url,location.href).href!==location.href,method=push?'pushState':'replaceState',cardEntry=(push?overrides.cardEntry:history.state?.cardEntry)===true&&/[?&]card=/.test(url);
    try{history[method]({...history.state,scrollY:overrides.scrollY??Math.max(0,Math.round(window.scrollY||0)),cardEntry},'',url)}catch{}
  }

  // 分享網址只放規範網址 /?game=<遊戲>&card=<卡>，不帶搜尋、排序、分頁；卡號讀網址（切換版本時只改網址的 card，activeDetailCardId 還是舊的）。
  const GAME_PREFIXES=[['weiss-','weiss-schwarz'],['dragonball-fw-','dragonball-fw'],['union-arena-','union-arena'],['pokemon-','pokemon'],['onepiece-','onepiece'],['yugioh-','yugioh'],['haikyuu-','haikyuu']];
  function shareUrl(){
    const card=clean(new URLSearchParams(location.search).get('card'))||currentCardId();if(!card)return new URL(urlFor(),location.origin).href;
    const rows=typeof currentCardRows!=='undefined'&&Array.isArray(currentCardRows)?currentCardRows:[];
    const cardGame=rows.find(row=>row?.id===card)?.game||GAME_PREFIXES.find(([prefix])=>card.startsWith(prefix))?.[1]||(game&&game!=='all'?game:'');
    const params=new URLSearchParams();if(cardGame)params.set('game',cardGame);params.set('card',card);
    const printing=clean(new URLSearchParams(location.search).get('printing'));if(printing)params.set('printing',printing);
    return `${location.origin}/?${params}`;
  }
  let toastTimer=0;
  function showToast(msg){
    const text=clean(msg);if(!text||typeof document==='undefined'||!document.body)return;
    let el=node('cardseekToast');
    if(!el){el=document.createElement('div');el.id='cardseekToast';el.className='cardseek-toast';el.setAttribute('role','status');el.setAttribute('aria-live','polite');el.hidden=true;document.body.append(el)}
    el.textContent=text;el.hidden=false;el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer=setTimeout(()=>{el.classList.remove('show');el.hidden=true},2600);
  }
  window.cardseekToast=showToast;

  window.cardShareUrl=shareUrl;
  async function copyCurrentUrl(button,opts={}){
    const url=opts.url||shareUrl();
    const copiedText=opts.copiedText||t('已複製分享網址');
    const toastText=opts.toastText||copiedText;
    // 先用系統分享（使用者取消不算錯），再試剪貼簿，都不行就顯示唯讀、已全選的網址欄。
    if(navigator.share){try{await navigator.share({title:opts.title||document.title||`${node('detail')?.querySelector('h2')?.textContent||t('卡片')} - CardSeek`,url});return}catch(error){if(error?.name==='AbortError')return}}
    try{
      await navigator.clipboard.writeText(url);
      if(button){
        const orig=button.dataset.origLabel||button.textContent;
        button.dataset.origLabel=orig;
        button.textContent=copiedText;
        clearTimeout(button._shareTimer);
        button._shareTimer=setTimeout(()=>{button.textContent=orig},2500);
      }
      window.announceLive?.(toastText);
      showToast(toastText);
      return;
    }catch{}
    if(!button)return;
    let field=button.parentElement?.querySelector?.('.share-url');
    if(!field){field=document.createElement('input');field.type='text';field.readOnly=true;field.className='share-url';field.setAttribute('aria-label',t('分享網址（請複製）'));field.addEventListener('focus',()=>field.select());button.after(field)}
    field.value=url;button.textContent=t('請複製下方網址');field.focus();field.select();
  }
  window.shareCardSeekUrl=(url,button,opts={})=>copyCurrentUrl(button,{...opts,url});

  function installDetailShare(){
    const detail=node('detail');if(!detail||detail.querySelector('[data-share-card]'))return;
    const button=document.createElement('button');button.type='button';button.className='source-link';button.dataset.shareCard='';button.textContent=t('分享此卡');button.addEventListener('click',()=>copyCurrentUrl(button));const actions=detail.querySelector('.detail-actions');if(actions)actions.append(button);else detail.querySelector('.card-identity')?.after(button);
  }
  document.addEventListener('click',event=>{
    const btn=event.target?.closest?.('[data-detail-share]');
    if(btn)copyCurrentUrl(btn);
  });

  const originalChoose=window.choose;
  if(typeof originalChoose==='function')window.choose=async id=>{
    saveScroll();
    // 先寫歷史再載入：等載完才寫，載入中的 cardscope:browse 會把首頁那一筆改成遊戲頁，這時按返回也會直接離開網站。
    // 還原途中（慢網路等目錄）使用者就點了遊戲：以使用者為準，還原作廢。
    const entry=window.cardscopeEntry,fresh={game:id,rarity:'all',query:'',illustrator:'',pages:1};
    restoring=false;waiting=restoringState=pendingSpaUrl=pendingSpaAfter=null;window.cardscopeKeepScroll=false;window.cardscopeBootSearch=false;
    // 換遊戲一律從頁面最上面開始；離開前的捲動位置已由 saveScroll 記在上一筆。
    const changed=id!==game;
    writeUrl('push',{...fresh,series:entry?.series||'',...(id==='all'?{region:'all'}:{view:entry?.all?'all':''}),...(changed?{scrollY:0}:{})});
    const move=moves,turn=changed&&window.CardScopeEffects?.pageTurn;
    if(changed)arriving=moves;
    const run=()=>{if(move!==moves)return;arriving=-1;const loading=originalChoose(id);if(changed)window.scrollTo({top:0,behavior:'auto'});return loading};
    const result=await(turn?turn(run,{kind:'tap',id}):run());
    if(move===moves)writeUrl('replace',fresh);
    return result;
  };

  const originalOpenProduct=window.openProduct;
  if(typeof originalOpenProduct==='function')window.openProduct=async id=>{
    saveScroll();const before=game,loading=originalOpenProduct(id),push=()=>{if(!busy())writeUrl('push',{series:browse?.seriesId||'',query:'',illustrator:'',pages:1})};
    // 同遊戲：先寫歷史再等載入；換遊戲時 choose 已經先寫一筆，等它載完才知道系列。
    if(game===before){push();return loading}
    const move=moves,result=await loading;if(move===moves)push();return result;
  };

  const originalOpenCard=window.openCard;
  // 只有「從列表第一次打開」才新增歷史；已開著時換上一張／下一張只改網址，關閉時才能一步退回列表。切換版本（keepPosition）只換網址裡的卡（replace，不新增歷史），分享與重新整理看到的就是切到的那一版；上一張／下一張仍依列表裡的那張卡（activeDetailCardId 不變）。
  if(typeof originalOpenCard==='function')window.openCard=async(id,options)=>{
    saveScroll();
    // 還原期間（等目錄、查所屬系列、或卡牆載入中）開卡／換卡／切版本：立刻更新網址與目標卡，還原收尾不蓋回舊卡，也不重打卡牆。
    const active=activeRestore();
    if(active){
      const open=node('modal')?.classList.contains('open'),url=new URL(location.href),printing=clean(options?.printingId);
      url.searchParams.set('card',id);
      if(printing)url.searchParams.set('printing',printing);else url.searchParams.delete('printing');
      active.card=id;active.printing=printing;active.opened=true;
      history[open?'replaceState':'pushState']({...history.state,cardEntry:open?history.state?.cardEntry===true:true},'',url.pathname+url.search+url.hash);
    }
    else if(!restoring&&options?.keepPosition)writeUrl('replace',{card:id});else if(!restoring){const open=node('modal')?.classList.contains('open');writeUrl(open?'replace':'push',{card:id,cardEntry:!open})}const result=await originalOpenCard(id,options);installDetailShare();return result;
  };
  // openCard 每畫一次（先畫卡牆已有的資料、再畫完整內容）分享鈕都會被換掉，畫完就補回去
  document.addEventListener('cardscope:detail',installDetailShare);
  // 遊戲王一個卡片 ID 有多個印刷：完整內容一畫好（不等價格）就在網址記下是哪一個，分享、重新整理、上一頁都回到同一個
  document.addEventListener('cardscope:detail',event=>{if(restoring||event.detail?.phase!=='detail'||typeof activeDetailPrintingId==='undefined')return;const params=new URLSearchParams(location.search),card=clean(params.get('card'));if(card&&card===currentCardId()&&clean(params.get('printing'))!==activeDetailPrintingId)writeUrl('replace',{card,printing:activeDetailPrintingId})});

  // 從列表點開的卡，關閉時退回上一筆歷史（按返回鍵就離開列表，不會重開這張卡）；從分享連結直接進來、或開著側板又換過系列／搜尋的，只把 card 參數拿掉。
  let skipRestore=false;
  function closeDetailWithHistory(){
    const back=history.state?.cardEntry===true;
    closeDetail();
    const active=activeRestore();
    if(active){
      active.card='';active.printing='';active.opened=true;
      if(!back){const url=new URL(location.href);url.searchParams.delete('card');url.searchParams.delete('printing');if(!waiting&&active.series){if(!url.searchParams.get('series'))url.searchParams.set('series',active.series);if(active.region&&active.region!=='all'&&!url.searchParams.get('region'))url.searchParams.set('region',active.region)}history.replaceState({...history.state,cardEntry:false},'',url.pathname+url.search+url.hash);return}
    }
    if(back){skipRestore=true;setTimeout(()=>{skipRestore=false},1500);history.back()}else writeUrl('replace',{card:''});
  }
  // 等目錄時先把目標遊戲頁畫成骨架；記下這是還原自己換的，不算使用者換遊戲
  function paintWaiting(state){window.cardscopeEntry=null;originalChoose?.(state.game)?.catch?.(()=>{});state.from=game}
  // 等目錄時換版本、篩選或排序：記進要還原的狀態與網址，目錄到了照使用者選的開，不會被原本的網址蓋掉
  function filterChanged(id,key){
    const state=waiting;
    if(!state||state.game==='all'&&!state.query&&!state.illustrator)return writeUrl('push',{pages:1});
    const value=node(id).value,url=new URL(location.href);
    state[key]=value;state.pages=1;url.searchParams.set(key,value);url.searchParams.delete('pages');
    if(key==='region'){state.series='';url.searchParams.delete('series')}
    history.replaceState(history.state,'',url.pathname+url.search+url.hash);
    // 第一次載入時遊戲還沒設好，index.html 會當成首頁把卡牆收掉：重新放回這個遊戲的骨架
    if(game!==state.game&&!state.query&&!state.illustrator)paintWaiting(state);
  }
  // 沒有真的搜尋到（還原失敗、按了返回）就把外框收掉、畫回首頁，不能留一頁載入中
  function endBootSearch(){if(!window.cardscopeBootSearch)return;window.cardscopeBootSearch=false;if(game==='all')renderGameLanding()}
  function resolveCardSeries(own,state){
    if(!own||typeof own!=='object')return null;
    const ownGame=own.game&&typeof own.game==='object'?clean(own.game.id):clean(own.game);
    if(ownGame&&ownGame!==state.game)return null;
    const ps=Array.isArray(own.printings)?own.printings:[],reqRegion=state.region&&state.region!=='all'?state.region:'';
    const printingKey=p=>String(p?.id??`${p?.region||''}|${p?.localSetCode||''}|${p?.rarity||''}`);
    const refId=own.referencePrintingId!=null?String(own.referencePrintingId):'';
    const exactCard=p=>Boolean(clean(p?.cardId))&&String(p.cardId)===state.card;
    const compatibleCard=p=>!clean(p?.cardId)||String(p.cardId)===state.card;
    const ownCanonical=clean(own.canonicalId);
    const physicalIds=Array.isArray(own.physicalCardIds)?own.physicalCardIds.map(clean).filter(Boolean):[];
    // 僅在 API 回應可證實為作品 ID（canonicalId 相符、含實體卡清單且網址卡號不在實體卡或印刷 cardId 內）時走作品規則。
    const isCanonicalWork=Boolean(ownCanonical&&ownCanonical===state.card&&physicalIds.length>0&&!physicalIds.includes(state.card)&&!ps.some(exactCard));
    const sameTopPrinting=p=>Boolean(clean(own.seriesId))
      &&(!p.region||!own.region||p.region===own.region)
      &&(!p.localSetCode||!own.series?.officialCode||String(p.localSetCode).toUpperCase()===String(own.series.officialCode).toUpperCase())
      &&(ps.length===1||(Boolean(refId)&&String(p.id??p.cardId)===refId));
    const build=(seriesId,region)=>{
      seriesId=clean(seriesId);if(!seriesId)return null;
      const catalogRow=(C?.series||[]).find(row=>row.id===seriesId);
      if(catalogRow?.game&&catalogRow.game!==state.game)return null;
      return {seriesId,region:clean(region||catalogRow?.region||own.region)};
    };
    if(state.printing){
      // 明確指定 printing：必須命中同一筆印刷，找不到或無法證實系列歸屬時退回預設卡牆流程（保留連結指定的 printing）。
      const byPrinting=ps.find(p=>printingKey(p)===state.printing||String(p?.metadata?.release?.key||'')===state.printing)||null;
      if(!byPrinting)return null;
      return build(byPrinting.seriesId||(sameTopPrinting(byPrinting)?own.seriesId:''),byPrinting.region);
    }
    if(isCanonicalWork){
      // 永久作品連結（sitemap / canonicalId）：與詳情頁 ui-enhancements.js:2496 同規則解析地區與 referencePrintingId；
      // 有明確地區但同作品無該區印刷時保留原地區，退回預設卡牆。
      const ref=ps.find(p=>p?.region==='JP')||ps.find(p=>p?.region==='TW')||ps.find(p=>p?.region==='US')||ps.find(p=>p?.region==='KR')||ps[0]||null;
      const picked=reqRegion
        ?(ps.find(p=>p?.region===reqRegion)||null)
        :((refId&&ps.find(p=>String(p?.id??p?.cardId)===refId))||ps.find(p=>p?.region===own.region&&(!own.language||p?.language===own.language))||ps.find(p=>p?.region===own.region)||ref);
      if(picked)return build(picked.seriesId||(sameTopPrinting(picked)?own.seriesId:''),picked.region);
      if(ps.length)return null;
      if(reqRegion&&own.region&&own.region!==reqRegion)return null;
      return build(own.seriesId,own.region);
    }
    // 未指定 printing 的實體卡連結：與詳情頁 ui-enhancements.js:2496 的優先序一致（同區確切卡號 → 確切卡號 → 同區相容印刷）；
    // 不拿不同 cardId 的印刷湊用；有明確地區且缺相符資料時保留原地區，退回預設卡牆。
    const picked=(reqRegion&&refId&&ps.find(p=>p?.region===reqRegion&&exactCard(p)&&String(p?.id??p?.cardId)===refId))
      ||(reqRegion&&ps.find(p=>p?.region===reqRegion&&exactCard(p)))
      ||ps.find(exactCard)
      ||(reqRegion&&refId&&ps.find(p=>p?.region===reqRegion&&compatibleCard(p)&&String(p?.id??p?.cardId)===refId))
      ||(reqRegion&&ps.find(p=>p?.region===reqRegion&&compatibleCard(p)))
      ||(!reqRegion&&refId&&ps.find(p=>compatibleCard(p)&&String(p?.id??p?.cardId)===refId))
      ||(!reqRegion&&ps.find(p=>p?.region===own.region&&compatibleCard(p)))
      ||null;
    if(picked)return build(picked.seriesId||(sameTopPrinting(picked)?own.seriesId:''),picked.region);
    if(ps.length)return null;
    if(reqRegion&&own.region&&own.region!==reqRegion)return null;
    if(reqRegion&&clean(own.id)&&String(own.id)!==state.card)return null;
    return build(own.seriesId,own.region);
  }
  async function restore(state=readLocation()){
    const move=++moves;let landed=false;restoring=true;waiting=null;restoringState=state;
    // 搜尋網址的結果頁外框還在、使用者就按了返回：回首頁
    if(!state.query&&!state.illustrator)endBootSearch();
    else if(state.game==='all')window.showBootSearch?.();
    let searchBefore=liveSearch();state.from=game;
    // 使用者在還原途中自己搜尋：以使用者的為準，還原不能再蓋過去。搜尋框和開始時不同，就是使用者正在打字，留著
    const searched=()=>{const now=liveSearch();return Boolean(now&&now!==searchBefore)},boxBefore=node('q')?.value;
    // 貼網址／重新整理帶搜尋、又沒有存過捲動位置：讓 search() 把畫面捲到結果；有存過位置（返回、重新整理）就以它為準，search() 不要再捲。
    const landOnResults=Boolean(state.query||state.illustrator)&&!state.scrollY&&history.state?.scrollY==null;window.cardscopeKeepScroll=!landOnResults;
    // 系列／稀有度網址同理：沒有存過位置時，載入完成後捲到卡牆（固定頂欄下方），不要停在首屏頂端。
    const landOnSeries=!state.query&&!state.illustrator&&!state.card&&state.game!=='all'&&Boolean(state.series||state.rarity!=='all')&&!state.scrollY&&history.state?.scrollY==null;
    // 分享連結直接開卡：先開詳細頁（只等卡片 API），列表在背後照常還原
    // 網址帶 card 時 index.html 會先打開視窗放骨架，那不算已經開著卡片
    const earlyCard=state.card&&typeof originalOpenCard==='function'&&(!node('modal')?.classList.contains('open')||node('detail')?.querySelector('.dsk'))?originalOpenCard(state.card,{region:state.region,printingId:state.printing,view:state.view}).then(installDetailShare).catch(()=>{}):null;
    try{
      // 遊戲頁要靠目錄決定開哪個系列：等到目錄真的回來（失敗就等使用者按重試），不用秒數猜，否則會先切成全部卡片再切回系列。其他網址不需要系列，最多等 10 秒，失敗就不等。
      const inSite=move>1,needsSeries=state.game!=='all'&&state.view!=='all'&&!state.query&&!state.illustrator;
      const needsCardSeries=Boolean(state.card&&!state.opened&&needsSeries&&!state.series);
      // 收藏頁與分享清單不需先等目錄載入（否則會卡 10 秒）；站內換到不需要系列的頁也不等，否則點了還停在原頁。
      if(state.view!=='collection'&&state.view!=='list'&&(needsSeries||!inSite)){
        const userMoved=()=>move!==moves||cleared===move||game!==state.from||searched();
        waiting=state;
        // 站內回到遊戲頁（上一頁、連結）而目錄還沒到：先換過去放骨架（失敗過就重新載入），不停在上一頁等
        if(inSite&&window.catalogLoad&&window.catalogLoad!=='ready'){if(!state.card)closeDetail();paintWaiting(state);window.scrollTo({top:0,behavior:'auto'})}
        await waitFor(()=>userMoved()||Array.isArray(C?.games)&&C.games.length>0||!needsSeries&&window.catalogLoad==='error',needsSeries?Infinity:10000).catch(()=>{});
      }
      // 卡片網址有遊戲、無系列（不論有沒有帶版本）：背後的卡表改開這張卡自己的系列與版本，不要先載預設的最新系列、還把它寫進網址；查詢期間維持 waiting，讓換卡、關卡、切版本、換頁都不被擋住，且遲到回應不蓋掉新操作。
      if(typeof fetch==='function'&&needsCardSeries&&!searched()&&game===state.from&&move===moves&&cleared!==move&&state.card&&!state.opened&&!state.series){
        waiting=state;
        const askedCard=state.card,askedPrinting=state.printing,askedRegion=state.region;
        const own=await fetch('/api/cards/'+encodeURIComponent(askedCard)).then(r=>r.ok?r.json():null).then(body=>body?.data).catch(()=>null);
        if(waiting===state)waiting=null;
        if(searched()||game!==state.from||move!==moves||cleared===move)return;
        if(state.card===askedCard&&state.printing===askedPrinting&&state.region===askedRegion&&!state.series){
          const resolved=resolveCardSeries(own,state);
          if(resolved?.seriesId){state.series=resolved.seriesId;if(resolved.region)state.region=resolved.region}
        }
      }
      if(waiting===state)waiting=null;
      if(searched()||game!==state.from||move!==moves||cleared===move)return;
      // 系列深連結（sitemap、分享）常沒帶 region：用該系列自己的地區，否則會套預設地區而顯示 0 張。
      // 網址的 region 與系列不符（舊連結、手打）一律改用系列自己的版本：版本選單只列有系列的版本，留著別的版本會被 series-band 的 ensureRegion 換成第一個版本而顯示 0 張
      const ownSeries=state.series&&(C.series||[]).find(row=>row.id===state.series&&(!row.game||row.game===state.game));
      if(ownSeries?.region&&state.region!=='all'&&state.region!==ownSeries.region)state.region=ownSeries.region;
      if(node('browseRegion'))node('browseRegion').value=state.region!=='all'?state.region:ownSeries?.region||'all';
      cardFilters.rarity=state.rarity;cardFilters.price=state.price;cardFilters.sort=state.sort||'number-asc';cardFilters.sortChosen=Boolean(state.sort);
      if(node('priceFilter'))node('priceFilter').value=state.price;
      if(node('cardSort'))node('cardSort').value=cardFilters.sort;
      if(node('q')?.value===boxBefore)for(const id of ['q','heroQ'])if(node(id))node(id).value=state.illustrator||state.query;
      if(typeof siteView!=='undefined')siteView=SITE_VIEWS.includes(state.view)?state.view:'';
      // 網址同時帶搜尋與獨立頁：以搜尋結果為準，不先畫那一頁
      if(state.query||state.illustrator)siteView='';
      // The game page opens on the series (or full list) named in the URL, without first loading the default newest series.
      window.cardscopeEntry=state.game!=='all'&&(state.series||state.view==='all')?{series:state.series,all:!state.series&&state.view==='all'}:null;
      const page=()=>game+document.body?.dataset?.view,pageBefore=page(),loading=originalChoose?.(state.game);
      // 站內換頁：畫面一換好就先捲到位，不等價格載完；捲到位了，最後那次就不再捲，免得把已經往下看的人拉回來。
      if(move>1&&page()!==pageBefore&&!landOnSeries&&!landOnResults&&!(location.hash&&history.state?.scrollY==null)){window.scrollTo({top:state.scrollY,behavior:'auto'});landed=Math.abs((window.scrollY||0)-state.scrollY)<2}
      await loading;
      await waitFor(()=>move!==moves||searched()||!browse?.loading).catch(()=>{});
      if(move!==moves||searched())return;
      // 換遊戲時 choose 會把稀有度重設成全部；網址指定了稀有度就再套用一次
      if(state.game!=='all'&&state.rarity&&state.rarity!=='all'&&cardFilters.rarity!==state.rarity){cardFilters.rarity=state.rarity;if(node('rarityFilter'))node('rarityFilter').value=state.rarity;if(typeof loadCardsPage==='function')await loadCardsPage(true);await waitFor(()=>move!==moves||searched()||!browse?.loading).catch(()=>{})}
      while(move===moves&&!searched()&&state.game!=='all'&&state.pages>1&&browse?.hasMore&&Math.ceil(number(browse.offset,0)/PAGE_SIZE)<state.pages)await loadCardsPage(false);
      if(move!==moves||cleared===move||searched())return;
      // 首頁重畫時還沒在搜尋，「最相關」會被換掉；網址指定的排序在搜尋前再套一次
      if(state.sort){cardFilters.sort=state.sort;cardFilters.sortChosen=true}
      if((state.illustrator||state.query)&&typeof window.search==='function'){
        const typed=node('q')?.value,running=state.illustrator?window.search('',false,{illustrator:state.illustrator}):window.search(state.query);
        // search() 會把搜尋框填成要還原的字：使用者打到一半的字放回去
        for(const id of ['q','heroQ'])if(node(id))node(id).value=typed;
        searchBefore=liveSearch();await running;
      }
      if(move!==moves||searched())return;
      if(state.card&&typeof originalOpenCard==='function'){if(!state.opened){if(earlyCard)await earlyCard;else{await originalOpenCard(state.card,{region:state.region,printingId:state.printing,view:state.view});installDetailShare()}}}
      else closeDetail();
      if(move!==moves)return;
      const hashEl=!state.scrollY&&history.state?.scrollY==null&&!landOnSeries&&!landOnResults&&location.hash?findHashTarget(location.hash):null;
      if(!pendingSpaUrl){
        if(landOnSeries)requestAnimationFrame(()=>window.scrollBelowHeader?.(node('cardsTitle')));
        else if(hashEl)requestAnimationFrame(()=>{scrollToTarget(hashEl);if(!state.card)focusTarget(hashEl)});
        else if(!landOnResults&&!landed)requestAnimationFrame(()=>keepAligned(()=>{window.scrollTo({top:state.scrollY,behavior:'auto'});if(Math.abs((window.scrollY||0)-state.scrollY)<2)setTimeout(()=>releaseTarget(),0)}));
      }
    }finally{
      if(waiting===state)waiting=null;
      if(restoringState===state)restoringState=null;
      if(cleared===move){state.illustrator=state.query='';state.card=urlCardId()||state.card}
      if(move===moves)endBootSearch();
      if(move===moves){
        window.cardscopeKeepScroll=false;restoring=false;/* 還原途中使用者自己搜尋了：是新的一步，按返回要回得來 */
        const newSearch=searched(),keepScrollY=newSearch?undefined:state.scrollY;
        writeUrl(newSearch?'push':'replace',{card:state.card||'',...(keepScrollY!=null&&!landOnSeries&&!landOnResults?{scrollY:keepScrollY}:{}),...(newSearch?{}:{illustrator:state.illustrator,query:state.illustrator?'':state.query})});
        const nextSpa=pendingSpaUrl,nextAfter=pendingSpaAfter;
        if(nextSpa){pendingSpaUrl=null;pendingSpaAfter=null;await navigateSpa(nextSpa,nextAfter)}
      }
    }
  }

  // 站內換到另一頁：由 look-effects.js 的 pageTurn 換頁（同一頁內的搜尋、篩選、開關卡片不演）。瀏覽器自己已有返回動畫（iPhone 邊緣滑動）就不疊加。
  function turnTo(state,event){
    const here=game!=='all'?game:document.body?.dataset?.view||'landing',landing=isLanding(state),there=state.game!=='all'?state.game:state.view||'landing',turn=window.CardScopeEffects?.pageTurn;
    if(!turn||here===there||event?.hasUAVisualTransition)return restore(state);
    const move=++moves;restoring=true;waiting=null;restoringState=null;
    return turn(()=>move===moves?restore(state):undefined,landing&&game!=='all'?{kind:'close',id:game}:here==='landing'&&state.game!=='all'?{kind:'open',id:state.game}:{});
  }

  // 換篩選、排序、搜尋會先清空卡牆，瀏覽器把捲動拉回去之後再記就是錯的：在頁面自己的處理之前（capture）先記
  const filterIds=['browseRegion','rarityFilter','priceFilter','cardSort'];
  document.addEventListener('change',event=>{if(filterIds.includes(event.target?.id))saveScroll()},true);
  document.addEventListener('click',event=>{if(event.target?.closest?.('#go'))saveScroll()},true);
  document.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target?.id==='q')saveScroll()},true);
  for(const [id,key] of [['browseRegion','region'],['rarityFilter','rarity'],['priceFilter','price'],['cardSort','sort']])node(id)?.addEventListener('change',()=>setTimeout(()=>filterChanged(id,key),0));
  const pushSearchUrl=()=>{const q=node('q')?.value?.trim()||'';if(!q){const cur=new URLSearchParams(location.search);if(cur.get('q')||cur.get('illustrator'))setTimeout(()=>{/* 已經換到另一個搜尋（例如馬上按了上一頁）：別拿掉它的網址 */if(!liveSearch())writeUrl('replace',{query:'',illustrator:'',pages:1})},0);return}setTimeout(()=>writeUrl('push',{...searchScope(q),query:q,illustrator:'',pages:1}),0)};
  node('go')?.addEventListener('click',pushSearchUrl);
  node('q')?.addEventListener('keydown',event=>{if(event.key==='Enter')pushSearchUrl()});
  node('loadMore')?.addEventListener('click',()=>setTimeout(()=>writeUrl('replace'),0));
  node('close')?.addEventListener('click',()=>{if(!busy()||restoringState)closeDetailWithHistory()});
  // 從視窗裡拖曳選字、放開在背景上也會觸發背景的 click：按下去的地方也要是背景才關
  let pressedBackdrop=true;
  node('modal')?.addEventListener('pointerdown',event=>{pressedBackdrop=event.target===node('modal')});
  node('modal')?.addEventListener('click',event=>{if(event.target===node('modal')&&pressedBackdrop&&(!busy()||restoringState))closeDetailWithHistory()});
  // 側板與置中視窗（桌機）：Esc 在任何地方都只關詳細資料（側欄、卡牆、側板內都是），但搜尋框、選單裡的 Esc 留給它們自己（清字、關建議）；ⓘ 說明先關（ui-actions.js 已 preventDefault）。
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||event.defaultPrevented||(busy()&&!restoringState)||event.target?.closest?.('dialog[open]')||node('cardZoom')?.classList.contains('open')||!node('modal')?.classList.contains('open'))return;
    if(window.detailMode?.()!=='page'&&editable(event.target))return;
    event.preventDefault();
    closeDetailWithHistory();
  },true);
  // index.html announces a browse view the page picked (newest series) or the user chose (series tile, 全部卡片), and searches it started itself (example chips, cancelled conditions).
  document.addEventListener('cardscope:browse',event=>{/* 載入途中使用者已經開始搜尋：晚到的「載完了」不能清掉搜尋網址；卡牆還原期間主動換系列／全部卡片立刻推入新歷程並作廢舊還原；被動事件保留已選版本與印刷、網址相同時不重寫 */const push=Boolean(event.detail?.push);if(push?(busy()&&!restoringState):(busy()||liveSearch()))return;const overrides=push?{pages:1,query:'',illustrator:'',browsePush:true}:{query:'',illustrator:''};if(!push&&new URL(urlFor(overrides),location.href).href===location.href)return;writeUrl(push?'push':'replace',overrides)});
  document.addEventListener('cardscope:search',event=>{saveScroll();const q=clean(event.detail?.q),illustrator=clean(event.detail?.illustrator);writeUrl('push',{...searchScope(q||illustrator),query:illustrator?'':q,illustrator,pages:1})});
  function navigateSpa(url,after){
    saveScroll();if(node('modal')?.classList.contains('open'))closeDetail();
    history.pushState({},'',url.pathname+url.search+url.hash);
    // restore() 結束前排了一個 rAF 把捲動拉回 scrollY；錨點的捲動排在它後面
    return turnTo(readLocation()).then(()=>requestAnimationFrame(()=>{
      if(typeof after==='function'){after();return}
      const target=findHashTarget(url.hash);if(target)scrollToTarget(target);/* 焦點跟著移到新內容（錨點目標或主內容），不留在已關掉的詳細頁或被重畫掉的節點上 */focusTarget(target||node('main'));
    }));
  }
  const isCrumbDirectory=el=>Boolean(el?.hasAttribute?.('data-crumb-directory')||(el?.dataset&&'crumbDirectory'in el.dataset));
  function sameDirectoryScope(url){
    if(crossGameSearch())return false;
    const view=document.body?.dataset?.view;
    if(view&&view!=='game')return false;
    const targetGame=clean(url.searchParams.get('game'))||'all',targetRegion=clean(url.searchParams.get('region'))||'all';
    const currentGame=clean(typeof game!=='undefined'?game:'')||'all',currentRegion=clean(node('browseRegion')?.value)||'all';
    if(targetGame==='all'||targetGame!==currentGame)return false;
    return targetRegion==='all'||targetRegion===currentRegion;
  }
  // 站內連結（頁尾、麵包屑；標記 data-spa）：不整頁重載，存下捲動位置後 pushState 再依新網址還原。詳細頁開著時先關掉（不用 history.back，新網址是新的一步）。帶修飾鍵、非左鍵、別的網域照瀏覽器預設。
  // 麵包屑第一格（data-crumb-directory）：同遊戲同版本不換網址，直接打開系列目錄；不同版本先導覽再打開系列目錄。
  document.addEventListener('click',event=>{
    const link=event.target.closest?.('a[data-spa]');
    if(!link||event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
    const url=new URL(link.getAttribute('href'),location.href);if(url.origin!==location.origin)return;
    event.preventDefault();
    if(isCrumbDirectory(link)){
      if(busy()){pendingSpaUrl=url;pendingSpaAfter=()=>window.cardscopeSideNav?.showSeries?.(link);return}
      if(sameDirectoryScope(url)){
        if(node('modal')?.classList.contains('open'))closeDetail();
        window.cardscopeSideNav?.showSeries?.(link);
        return;
      }
      navigateSpa(url,()=>window.cardscopeSideNav?.showSeries?.(link));
      return;
    }
    if(busy()){pendingSpaUrl=url;pendingSpaAfter=null;return}
    navigateSpa(url);
  });
  // 頂欄、底部導覽的「我的收藏」：不整頁重載，pushState 後依新網址還原（上一頁回到原本那頁）。已經在該頁就只回到頁首。
  window.openView=view=>{
    if(busy()&&!restoringState)return;
    if(view&&document.body?.dataset?.view===view){window.scrollTo({top:0,behavior:'auto'});node(view==='market'?'marketTitle':'cardsTitle')?.focus?.({preventScroll:true});return}
    saveScroll();if(node('modal')?.classList.contains('open'))closeDetail();
    history.pushState({},'',view?`${location.pathname}?view=${view}`:location.pathname);
    return turnTo(readLocation()).then(()=>{window.scrollTo({top:0,behavior:'auto'});node(view==='market'?'marketTitle':view==='collection'?'cardsTitle':'main')?.focus?.({preventScroll:true})});
  };
  window.addEventListener('scroll',scheduleSaveScroll,{passive:true});
  window.addEventListener('pagehide',saveScroll);
  window.addEventListener('beforeunload',saveScroll);
  window.addEventListener('popstate',event=>{
    if(skipRestore){skipRestore=false;return}
    return turnTo(readLocation(),event);
  });
  if('scrollRestoration'in history)history.scrollRestoration='manual';
  moveSecondaryContent();
  restore(readLocation());
})();
