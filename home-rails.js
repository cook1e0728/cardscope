// 首頁「最新｜最夯｜最熱」（重新設計 v2，REDESIGN_PLAN 第 3 節）：夜空展示區下方三排直接疊著顯示（2026-11-24 拿掉分頁，不用點就看得到大獎與熱門）。
// 最新＝原本的 #homeLatest（series-band.js 照舊畫，標記直接放在 index.html 的面板裡）。
// 最夯＝本彈大獎（/api/pack-prizes）：寶可夢、航海王、黑白雙翼各一排，近 90 天最新主流彈的最高稀有度卡；手動置頂排最前。漲跌榜只在行情頁（?view=market），這裡留一個連結。
// 最熱＝/api/hot-cards 近 7 天被開最多次的卡前 12 張；沒有這支 API（404）或還沒有資料時顯示安靜的空白狀態。
// 榜上有 1–5 張卡（不到一排）時那一排整個不顯示；0 張沿用安靜的空白狀態。
// 大獎與最熱的每張卡右上角有 ☆（和搜尋結果同一套收藏），卡片本身與 ☆ 是兩顆並排的按鈕，不巢狀。
// 寬螢幕（≥1024px）多欄（NEXT_PHASE_PLAN L1）：搜尋區右邊放「漲最多」，榜單右邊放「跌最多」與「卡牌時事」，資料缺了那一塊就退場、另一塊佔滿；手機與窄螢幕不顯示也不請求。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  function localPrice(v,tight){return typeof I18N!=='undefined'&&I18N.money?I18N.money(v,tight):`NT$${tight?'':' '}${Math.round(Number(v)).toLocaleString('en-US')}`}
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const HOT_LIMIT=12,MIN_CARDS=6,WIDE='(min-width:1024px)',MOVERS_N=3,EVENTS_N=6;
  const shared=()=>root.priceMoversShared;
  const gameName=id=>{const n=(root.CARD_GAMES||[]).find(game=>game.id===id)?.name||'';return n?t(n):''};
  const regionLabel=r=>({JP:t('日版'),TW:t('台版'),ASIA:t('亞洲版'),US:t('美版')})[r]||'';
  const cleanHot=body=>(Array.isArray(body?.data)?body.data:[]).filter(row=>row&&typeof row==='object'&&row.cardId).slice(0,HOT_LIMIT);
  const cleanRows=list=>(Array.isArray(list)?list:[]).filter(row=>row&&typeof row==='object'&&row.cardId);
  const cleanPrizes=body=>({failed:body===FAILED,pinned:cleanRows(body?.pinned),games:(Array.isArray(body?.games)?body.games:[]).map(g=>({...g,data:cleanRows(g?.data),versions:(Array.isArray(g?.versions)?g.versions:[]).map(v=>({...v,data:cleanRows(v?.data)})).filter(v=>v.region&&v.data.length)})).filter(g=>g.data.length),meta:body?.meta||{}});
  const head=(title,note,info,tag='h3')=>`<div class="rails-head"><${tag}>${title}</${tag}><div class="title-note"><span class="meta">${note}</span>${info}</div></div>`;
  const quiet=text=>`<p class="rails-note" role="status">${text}</p>`;
  // 讀取失敗（網路或 5xx）和「真的沒資料」分開：失敗時寫「暫時讀不到」並給重試鈕（體檢 HCI-05）。404＝沒有這支 API，仍當空的。
  const FAILED={failed:true};
  const load=url=>typeof fetch!=='function'?Promise.resolve(null):fetch(url).then(r=>r.ok?r.json():r.status===404?null:FAILED).catch(()=>FAILED);
  const failed=(text,id)=>`<div class="rails-note rails-failed" role="status"><p>${text}</p><button type="button" class="rails-retry" data-rails-retry="${id}">${t('重試')}</button></div>`;

  // ☆ 的狀態向 ui-enhancements.js 問（還沒載入就當沒收藏）；點下去交給它的 toggleFavorite，收藏變動後它再呼叫 refreshCollect。
  const quantity=id=>Number(root.railCollectQuantity?.(id))||0;
  const collectState=(id,name)=>{const q=quantity(id);return {pressed:String(q>0),label:q?t('已收藏：{name}，按一下取消',{name}):t('加入我的收藏：{name}',{name}),text:q?'★':'☆',title:q?t('已收藏'):t('加入我的收藏')}};
  const collectBtn=(row,name)=>{const s=collectState(row.cardId,name);return `<button type="button" class="favorite-toggle rail-collect" data-rail-collect="${esc(row.cardId)}" data-rail-name="${esc(name)}" aria-pressed="${s.pressed}" aria-label="${esc(s.label)}" title="${esc(s.title)}">${s.text}</button>`};
  const rowsById=new Map();
  const cell=(row,name,inner)=>{rowsById.set(String(row.cardId),row);return `<div class="trend-cell">${inner}${collectBtn(row,name)}</div>`};
  function hotCard(row){
    const name=row.name||row.nameJa||row.cardNumber||t('未命名卡片');
    return cell(row,name,`<a class="trend-card" href="${esc(window.cardHref?.(row.game,row.cardId))}" data-do="openCard" data-arg="${esc(row.cardId)}"><div class="trend-image">${shared().image(row.imageUrl,'')}</div>`+
      `<div class="trend-card-head"><b>${esc(name)}</b></div>`+
      `<span class="trend-card-number">${esc([row.seriesCode,row.cardNumber].filter(Boolean).join(' · '))}</span>`+
      `<small>${esc([gameName(row.game),row.seriesName].filter(Boolean).join(' · '))}</small></a>`);
  }
  // hot：undefined＝還在讀；{rows,meta,failed}＝讀完（failed＝讀取失敗，rows 是空的）
  function hotPanel(hot){
    const meta=hot?.meta||{},days=Number(meta.windowDays)||7,min=Number(meta.minOpens)||0;
    const info=root.infoTip(t('熱門排行的算法'),`<p><b>${t('來源')}</b>${t('依本站近 {days} 天卡片被開啟的次數排序，不記錄是誰開的。',{days})}</p>${min?`<p><b>${t('門檻')}</b>${t('被開啟至少 {min} 次才會上榜。',{min})}</p>`:''}`);
    const body=!hot?quiet(t('讀取中…')):hot.failed?failed(t('暫時讀不到熱門排行，請稍後再試。'),'hot'):hot.rows.length?`<div class="rails-rail">${hot.rows.map(hotCard).join('')}</div>`:
      `<div class="rails-empty"><img src="/assets/brand/web/rabbit-offline.webp" alt="" width="128" height="85" loading="lazy"><p>${t('熱門排行統計中，累積幾天後就會出現')}</p></div>`;
    return head(t('近 {days} 天最多人開的卡',{days}),t('本站被開啟次數'),info)+body;
  }
  // 卡號那行可換行（手機上 EB05-006、SFN/S136-002SSP 會被截掉）；遊戲與系列已寫在每排標題，只有「精選」那排才在卡上寫。
  function prizeCard(row,mixed,tier='top'){
    const name=row.name||row.cardNumber||t('未命名卡片'),twd=row.game==='pokemon'?Number(row.referencePrice?.amountTwd):0,priceReg=regionLabel(row.priceRegion);
    // 依 cardId 尾碼 -pN 區分同卡號多張異圖，與卡牆一致
    const altMatch=/-p(\d+)$/i.exec(String(row.cardId||'')),altLabel=row.altArt||altMatch?(altMatch?t('異圖 {n}',{n:Number(altMatch[1])}):t('異圖')):'';
    return cell(row,name,`<a class="trend-card" href="${esc(window.cardHref?.(row.game,row.cardId))}" data-do="openCard" data-arg="${esc(row.cardId)}"><div class="trend-image">${shared().image(row.imageUrl,'',{rgb:shared().rgbLetter?.(row.rarity,row.cardNumber)})}${altLabel?`<span class="tc-alt">${altLabel}</span>`:''}</div>`+
      `<div class="trend-card-head"><b>${esc(name)}</b></div>`+
      // 同卡牆：同一行左邊卡號、右邊稀有度膠囊（顏色依這一排的稀有度高低，見 prizeRail）；放不下時膠囊整顆換行，不留「·」。
      // 卡號去掉斜線前的系列前綴（UA「EX17BT/」、黑白雙翼「SFN/」，排標題已寫系列），完整卡號放 title；異圖改成卡圖角上的小標。
      `<span class="trend-card-meta"><span class="tc-no" title="${esc(row.cardNumber||'')}">${esc(String(row.cardNumber||'').replace(/^[A-Za-z][A-Za-z0-9]*\//,''))}</span>${row.rarity?`<span class="card-rarity" data-tier="${tier}">${esc(row.rarityLabel||row.rarity)}</span>`:''}</span>`+
      (twd>0?`<strong class="trend-price">${localPrice(twd,true)}</strong><small>${esc(priceReg?t('{region}參考價（約）',{region:priceReg}):t('參考價（約）'))}</small>`:row.game==='pokemon'&&!mixed?`<strong class="trend-price is-none">—</strong><small>${t('目前沒有參考價')}</small>`:mixed?`<small>${esc([gameName(row.game),row.seriesCode].filter(Boolean).join(' · '))}</small>`:'')+'</a>');
  }
  // 伺服器已依 data/rarity-rankings.json 由高到低排好：這一排出現的第一種稀有度金、第二種銀、其餘銅；跨遊戲的「精選」排無從比較，一律金。
  const prizeRail=(title,rows,mixed=false,switcher='')=>{const order=[...new Set(rows.map(row=>row?.rarity).filter(Boolean))];
    return `${switcher?'<div class="rails-sub-row">':''}<h4 class="rails-sub">${esc(title)}</h4>${switcher?switcher+'</div>':''}<div class="rails-rail">${rows.map(row=>prizeCard(row,mixed,mixed?'top':['top','high','mid'][Math.min(order.indexOf(row.rarity),2)]||'top')).join('')}</div>`;};
  // 一彈有多個版本（日版、台版、亞洲版）時可切換卡圖語言；預設是伺服器排第一的版本（日版，全球最通用）。picks：遊戲 → 選中的地區。
  const pickVersion=(g,picks)=>(g.versions||[]).find(v=>v.region===picks?.[g.game])||g;
  const regionSwitch=(g,shown)=>g.versions?.length>1?`<div class="series-band-regions rails-regions" role="group" aria-label="${esc(t('{game}卡圖版本',{game:gameName(g.game)||g.game}))}">${g.versions.map(v=>`<button type="button" data-prize-region="${esc(g.game)}" data-region="${esc(v.region)}" aria-pressed="${v.region===shown.region}" class="${v.region===shown.region?'on':''}">${esc(regionLabel(v.region)||v.region)}</button>`).join('')}</div>`:'';
  // prizes：undefined＝還在讀；{pinned,games,failed}＝讀完（failed＝讀取失敗）
  function trendingPanel(prizes,picks={}){
    const days=Number(prizes?.meta?.windowDays)||90;
    const info=root.infoTip(t('本彈大獎怎麼挑'),`<p><b>${t('系列')}</b>${t('寶可夢、航海王、黑白雙翼各取近 {days} 天最新的主流補充包（不含預組、禮盒、周邊、特典；航海王只看 OP／EB／PRB），預設日版（全球最通用），有台版或亞洲版時可切換卡圖語言，每個版本只放該版本的卡。',{days})}</p><p><b>${t('卡片')}</b>${t('只列最高稀有度（寶可夢 SAR 以上、航海王 SEC／SP／TR、黑白雙翼 SP 以上），航海王異圖排在原版前；寶可夢有參考價時同稀有度價高的先；該版本沒有參考價時借同卡號別版的價格並標出是哪一版的參考價。參考價不是成交價。')}</p>`);
    const rows=prizes?[...(prizes.pinned.length?[prizeRail(t('精選'),prizes.pinned,true)]:[]),...prizes.games.map(g=>{const v=pickVersion(g,picks);return prizeRail([gameName(g.game)||g.game,v.seriesName].filter(Boolean).join(' · '),v.data,false,regionSwitch(g,v))})]:[];
    const body=!prizes?quiet(t('讀取中…')):prizes.failed?failed(t('暫時讀不到本彈大獎，請稍後再試。'),'trending'):rows.length?rows.join(''):quiet(t('近期沒有新彈的大獎資料'));
    return head(t('本彈大獎'),t('各遊戲最新主流彈的最高稀有度卡'),info)+body+`<p class="rails-more"><a href="/?view=market" data-spa>${t('看參考價漲跌')}</a></p>`;
  }
  // ---- 寬螢幕多欄的右側面板 ----
  const cleanMovers=list=>(Array.isArray(list)?list:[]).filter(row=>row&&typeof row==='object'&&row.cardId&&row.from&&row.to);
  const twd=value=>value==null||!Number.isFinite(Number(value))?'—':localPrice(value);
  // 緊湊一列：小圖、卡名與編號、漲跌幅（文字有 ↑／↓ 與正負號，不只靠顏色）、前後參考價。
  function moverRow(row,up){
    const pct=Math.abs(Number(row.changePercent)).toLocaleString('en-US',{maximumFractionDigits:1}),name=row.name||row.cardNumber||t('未命名卡片');
    return `<li><a class="mover-row" href="${esc(window.cardHref?.(row.game||'pokemon',row.cardId))}" data-do="openCard" data-arg="${esc(row.cardId)}"><span class="mover-img">${shared().image(row.imageUrl,'')}</span>`+
      `<span class="mover-name"><b>${esc(name)}</b><small>${esc([row.seriesCode,row.cardNumber].filter(Boolean).join(' · '))}</small><small>${esc(twd(row.from.amountTwd))} → ${esc(twd(row.to.amountTwd))}</small></span>`+
      `<span class="mover-chg ${up?'is-up':'is-down'}">${up?'↑ +':'↓ -'}${pct}%</span></a></li>`;
  }
  function moversPanel(up,rows,meta,info){
    const days=Number(meta.windowDays)||14;
    const moreLink=up?`<p class="panel-more"><a href="/?view=market" data-spa>${t('看完整行情')} →</a></p>`:`<p class="panel-more"><a href="/?view=market" data-spa>${t('看完整漲跌榜與時事')}</a></p>`;
    return head(up?t('近 {days} 天參考價漲最多',{days}):t('近 {days} 天參考價跌最多',{days}),t('寶可夢，歐洲平台參考價，不是成交價'),info,'h2')+`<ul class="mover-list">${rows.slice(0,MOVERS_N).map(row=>moverRow(row,up)).join('')}</ul>`+moreLink;
  }
  const cleanTitle=value=>String(value??'').replace(/\s*\u2014\s*/g,'：');
  function eventsPanel(rows,today){
    return head(t('卡牌時事'),t('發售日與官方消息，不代表價格會漲跌'),'','h2')+`<ul class="event-list">${rows.map(e=>`<li><time datetime="${esc(e.date)}">${esc(e.date.slice(5).replace('-','/'))}${e.date>today?`<span class="soon">${t('即將')}</span>`:''}</time><span>${esc(gameName(e.game)||e.game||'')}｜${esc(cleanTitle(e.title))}</span></li>`).join('')}</ul>`;
  }
  const fill=(node,html)=>{node.hidden=!html;node.innerHTML=html||''};
  // 榜單資料只有首頁（body[data-view=landing]）用得到：直開遊戲頁、行情頁、說明頁時不請求。網址看起來就是首頁時立刻開始（不等 2 秒多的目錄載完）；
  // 其他網址等 data-view 變成 landing（再確認 300ms，避開網址帶遊戲時 render() 短暫閃過首頁）才開始，只開始一次。沒有 body／MutationObserver 的環境（測試）照舊立刻開始。
  const looksLikeHome=()=>{try{const params=new URLSearchParams(root.location.search),view=params.get('view')||'';return(params.get('game')||'all')==='all'&&!['about','privacy','collection','market','list'].includes(view)&&!params.get('card')&&!params.get('series')&&!params.get('q')&&!params.get('illustrator')}catch{return true}};
  function whenLanding(doc,run){
    const body=doc.body;
    if(!body||!body.dataset||typeof root.MutationObserver!=='function'||looksLikeHome())return run();
    let done=false,timer=0,observer=null;
    const go=()=>{if(done||body.dataset.view!=='landing')return;done=true;observer?.disconnect();run()};
    const check=()=>{clearTimeout(timer);if(!done&&body.dataset.view==='landing')timer=setTimeout(go,300)};
    observer=new root.MutationObserver(check);observer.observe(body,{attributes:true,attributeFilter:['data-view']});check();
  }
  function initAside(doc,rails){
    const hero=doc.getElementById('hero');if(!hero||!shared()||!doc.createElement)return;
    const make=(tag,id,label,html)=>{const node=doc.createElement(tag);node.id=id;node.className=tag==='aside'?'home-aside':'home-panel';node.setAttribute('aria-label',label);node.innerHTML=html;node.hidden=true;return node};
    const up=make('section','homeMoversUp',t('近期參考價漲最多'),''),down=make('section','homeMoversDown',t('近期參考價跌最多'),''),events=make('section','homeEvents',t('卡牌時事'),'');
    const aside=make('aside','homeAside',t('參考價跌幅與卡牌時事'),'');aside.append(up,down,events);rails.after(aside);
    const settle=()=>{aside.hidden=up.hidden&&down.hidden&&events.hidden};
    const start=()=>{
      shared().request().catch(()=>null).then(body=>{
        const list=key=>cleanMovers(body?.data?.[key]),rise=list('up'),fall=list('down'),meta=body?.meta||{},info=rise.length||fall.length?shared().info(rise,fall,meta):'';
        fill(up,rise.length&&moversPanel(true,rise,meta,info));fill(down,fall.length&&moversPanel(false,fall,meta,info));settle();
      });
      load('/api/market-events').then(body=>{
        const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),all=(Array.isArray(body?.data)?body.data:[]).filter(e=>e&&typeof e.date==='string'&&e.title);
        const rows=root.MarketEvents?root.MarketEvents.arrange(all,today,EVENTS_N):all.slice(0,EVENTS_N);
        fill(events,rows.length&&eventsPanel(rows,today));settle();
      });
    };
    // 窄螢幕不顯示這幾塊，也就不去要資料；視窗之後變寬才開始。
    const wide=root.matchMedia?root.matchMedia(WIDE):null;
    let started=false;const go=()=>{if(!started){started=true;start()}};
    whenLanding(doc,()=>{if(!wide||wide.matches)go();else wide.addEventListener('change',()=>{if(wide.matches)go()})});
  }
  let latestState=null,lastClickedRail='';
  const railLists=st=>{
    const out=[];
    if(st?.hot?.rows?.length)out.push({key:'hot',rows:st.hot.rows});
    if(st?.prizes?.pinned?.length)out.push({key:'pinned',rows:st.prizes.pinned});
    for(const g of st?.prizes?.games||[]){const v=pickVersion(g,st.prizeRegion);if(v?.data?.length)out.push({key:`prize:${g.game}:${v.region||''}`,rows:v.data})}
    return out;
  };
  // 供放大檢視左右滑換卡：優先回傳使用者剛點擊的那一排，否則找含該卡的第一排
  function listForCard(cardId){
    const target=String(cardId||'');if(!target||!latestState)return null;
    const lists=railLists(latestState);
    if(lastClickedRail){const hit=lists.find(l=>l.key===lastClickedRail&&l.rows.some(r=>String(r.cardId)===target));if(hit)return hit.rows.slice()}
    const found=lists.find(l=>l.rows.some(r=>String(r.cardId)===target));
    return found?found.rows.slice():null;
  }
  function init(doc){
    const section=doc.getElementById('homeRails');if(!section||!shared())return;
    const panel=id=>doc.getElementById('railsPanel-'+id);const state={};latestState=state;
    // 榜上只有 1–5 張卡（不到一排）就整排不顯示。0 張沿用安靜的空白狀態。
    const sparse=count=>count>0&&count<MIN_CARDS,prizeCount=prizes=>prizes?prizes.pinned.length+prizes.games.reduce((sum,game)=>sum+game.data.length,0):0;
    const paint=id=>{const node=panel(id);if(!node)return;node.innerHTML=id==='hot'?hotPanel(state.hot):trendingPanel(state.prizes,state.prizeRegion);
      node.hidden=id==='hot'?!!state.hot&&sparse(state.hot.rows.length):!!state.prizes&&sparse(prizeCount(state.prizes))};
    paint('hot');paint('trending');
    section.addEventListener('click',event=>{
      const cardLink=event.target.closest?.('.trend-card[data-arg]');
      if(cardLink){const block=cardLink.closest?.('#railsPanel-hot');lastClickedRail=block?'hot':(railLists(state).find(l=>l.key!=='hot'&&l.rows.some(r=>String(r.cardId)===String(cardLink.dataset.arg)))?.key||'')}
      const pick=event.target.closest?.('[data-prize-region]');
      if(pick?.dataset?.prizeRegion){state.prizeRegion={...state.prizeRegion,[pick.dataset.prizeRegion]:pick.dataset.region};paint('trending');
        panel('trending')?.querySelector(`[data-prize-region="${pick.dataset.prizeRegion}"][data-region="${pick.dataset.region}"]`)?.focus();return} // 重畫後焦點留在剛按的鈕
      const button=event.target.closest?.('[data-rail-collect]'),row=button&&rowsById.get(button.dataset.railCollect);
      if(row&&typeof root.collectRailCard==='function')root.collectRailCard(row);
    });
    const fetchHot=()=>load('/api/hot-cards').then(body=>{state.hot={rows:cleanHot(body),meta:body?.meta||{},failed:body===FAILED};paint('hot')});
    const fetchPrizes=()=>load('/api/pack-prizes').then(body=>{state.prizes=cleanPrizes(body);paint('trending')});
    whenLanding(doc,()=>{fetchHot();fetchPrizes()});
    section.addEventListener('click',event=>{
      const id=event.target.closest?.('[data-rails-retry]')?.dataset.railsRetry;if(!id)return;
      const node=panel(id);if(id==='hot'){state.hot=undefined;paint('hot');fetchHot()}else{state.prizes=undefined;paint('trending');fetchPrizes()}
      node?.focus?.(); // 重試鈕被換掉，焦點移到該排，不掉到頁面最上方
    });
    initAside(doc,section);
  }
  // 收藏在別處變動（詳細頁、搜尋結果、雲端同步）後，把首頁每顆 ☆ 的狀態改到最新；就地改屬性，鍵盤焦點不會掉。
  function refreshCollect(doc=root.document){
    for(const button of doc?.querySelectorAll?.('#homeRails [data-rail-collect]')||[]){
      const s=collectState(button.dataset.railCollect,button.dataset.railName||'');
      button.setAttribute('aria-pressed',s.pressed);button.setAttribute('aria-label',s.label);button.title=s.title;button.textContent=s.text;
    }
  }
  root.homeRails={hotPanel,trendingPanel,init,refreshCollect,listForCard};
  if(root.document)init(root.document);
})(window);
