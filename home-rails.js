// 首頁 W28 版面資料層：熱門卡片封面跨頁、漲跌榜、我的收藏冊小卡、本彈大獎與第二層時事。
// 所有資料皆來自正式 API（/api/hot-cards、/api/price-movers、/api/pack-prizes、/api/market-events）與 collection-store.js，不放假卡或示意數字。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  function localPrice(v,tight){return typeof I18N!=='undefined'&&I18N.money?I18N.money(v,tight):`NT$${tight?'':' '}${Math.round(Number(v)).toLocaleString('en-US')}`}
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const HOT_LIMIT=12,BINDER_SLOTS=6,MOVERS_DESKTOP_N=5,EVENTS_N=6,COVER_INTERVAL=6000;
  const shared=()=>root.priceMoversShared;
  // 小縮圖也是官方原檔（單張可到 2.3 MB）：快捲到才載（loadWhenNear 在 ui-actions.js）
  const near=html=>html.replaceAll('<img src=','<img data-src=');
  const ln=row=>typeof root.localName==='function'?root.localName(row):''; // i18n.js：卡名依介面語系，中文介面回空字串
  const plain=name=>root.priceMoversShared?.plainName?.(name)??String(name||'');// 去掉「<小霞的>」的角括號，規則在 price-movers.js
  const pad2=n=>String(n).padStart(2,'0');
  const gameName=id=>{const n=(root.CARD_GAMES||[]).find(game=>game.id===id)?.name||'';return n?t(n):''};
  const regionLabel=r=>({JP:t('日版'),TW:t('台版'),ASIA:t('亞洲版'),US:t('美版')})[r]||'';
  const md=date=>{const s=String(date||'').trim();return /^\d{4}-\d{2}-\d{2}/.test(s)?s.slice(5,10).replace('-','/'):s};

  // ---- 純格式化與備援邏輯（匯出供單元測試） ----
  function formatPriceTwd(value){
    if(value==null||value==='')return '—';
    const n=Number(value);
    return Number.isFinite(n)&&n>0?localPrice(n,false):'—';
  }
  function formatChangePercent(percent,isUp){
    const n=Number(percent);
    if(!Number.isFinite(n))return '—';
    const up=typeof isUp==='boolean'?isUp:isUp==='up'?true:isUp==='down'?false:n>=0;
    const text=Math.abs(n).toLocaleString('en-US',{minimumFractionDigits:1,maximumFractionDigits:1});
    return `${up?'▲ +':'▼ \u2212'}${text}%`;
  }
  function formatDateRange(fromDate,toDate){
    const a=md(fromDate),b=md(toDate);
    if(a&&b)return a===b?a:`${a} → ${b}`;
    return a||b||'';
  }
  const cleanHot=body=>(Array.isArray(body?.data)?body.data:[]).filter(row=>row&&typeof row==='object'&&row.cardId).slice(0,HOT_LIMIT);
  const cleanRows=list=>(Array.isArray(list)?list:[]).filter(row=>row&&typeof row==='object'&&row.cardId);
  const cleanMovers=list=>(Array.isArray(list)?list:[]).filter(row=>row&&typeof row==='object'&&row.cardId&&row.from&&row.to);
  const FAILED={failed:true};
  const cleanPrizes=body=>({
    failed:body===FAILED,
    pinned:cleanRows(body?.pinned),
    games:(Array.isArray(body?.games)?body.games:[]).map(g=>({
      ...g,
      data:cleanRows(g?.data),
      versions:(Array.isArray(g?.versions)?g.versions:[]).map(v=>({...v,data:cleanRows(v?.data)})).filter(v=>v.region&&v.data.length)
    })).filter(g=>g.data.length),
    meta:body?.meta||{}
  });

  // 熱門卡片為 0 張時改用本彈大獎的前幾張真卡，絕不塞假卡；仍在讀或發生錯誤則維持該狀態。
  function resolveHotCoverCards(hot,prizes=null,limit=HOT_LIMIT){
    if(!hot)return {mode:'loading',cards:[]};
    if(hot.failed)return {mode:'error',cards:[]};
    if(Array.isArray(hot.rows)&&hot.rows.length)return {mode:'hot',cards:hot.rows.slice(0,limit)};
    if(prizes?.loading)return {mode:'loading',cards:[]};
    if(!prizes||prizes.failed)return {mode:'empty',cards:[]};
    const seen=new Set(),fallback=[];
    const push=row=>{
      if(!row||!row.cardId||fallback.length>=limit)return;
      const key=String(row.cardId);
      if(seen.has(key))return;
      seen.add(key);fallback.push(row);
    };
    for(const row of prizes.pinned||[])push(row);
    for(const g of prizes.games||[])for(const row of g.data||[])push({...row,region:row?.region||g.region||'',seriesId:row?.seriesId||g.seriesId||''});
    return fallback.length?{mode:'prizes',cards:fallback}:{mode:'empty',cards:[]};
  }

  const load=url=>typeof fetch!=='function'?Promise.resolve(null):fetch(url).then(r=>r.ok?r.json():r.status===404?null:FAILED).catch(()=>FAILED);
  const quiet=(text,state='')=>`<p class="rails-note${state}" role="status">${text}</p>`;
  const failed=(text,id)=>`<div class="rails-note rails-failed" role="status"><p>${text}</p><button type="button" class="rails-retry" data-rails-retry="${id}">${t('重試')}</button></div>`;
  const cardLink=(game,cardId)=>typeof root.cardHref==='function'?root.cardHref(game,cardId):`/?${game?`game=${encodeURIComponent(game)}&`:''}card=${encodeURIComponent(cardId)}`;
  const seriesLink=(game,seriesId,region)=>typeof root.seriesHref==='function'?root.seriesHref(game,seriesId,region):`/?game=${encodeURIComponent(game)}&series=${encodeURIComponent(seriesId)}${region?`&region=${encodeURIComponent(region)}`:''}`;

  // 收藏狀態統一向 ui-enhancements.js 查詢，避免各區塊各自維護副本。
  const quantity=id=>Number(root.railCollectQuantity?.(id))||0;
  const collectState=(id,name,style='pill')=>{
    const q=quantity(id);
    // 封面用文字鈕，讀屏名稱要含畫面上的字；本彈大獎用和卡牆相同的寶箱（站長 12-25），沒有字，名稱全在 aria-label
    const text=style==='pill'?'':q?t('✓ 已收藏'):t('＋ 加入收藏');
    const label=text?`${text} ${name}`:q?t('已收藏：{name}，按一下取消',{name}):t('加入我的收藏：{name}',{name});
    return {pressed:String(q>0),collected:q>0,label,text,title:q?t('已收藏'):t('加入我的收藏')};
  };
  const rowsById=new Map();

  // ---- 區塊 3：熱門卡片封面跨頁 ----
  function hotPanel(hot,prizes,activeIndex=0){
    const meta=hot?.meta||{},days=Number(meta.windowDays)||7,min=Number(meta.minOpens)||0;
    const info=typeof root.infoTip==='function'?root.infoTip(t('熱門排行的算法'),`<p><b>${t('來源')}</b>${t('依本站近 {days} 天卡片被開啟的次數排序，不記錄是誰開的。',{days})}</p>${min?`<p><b>${t('門檻')}</b>${t('被開啟至少 {min} 次才會上榜。',{min})}</p>`:''}`):'';
    const resolved=resolveHotCoverCards(hot,prizes,HOT_LIMIT);
    const cards=resolved.cards,total=cards.length;
    const cur=total?((activeIndex%total)+total)%total:0;
    const controls=total>1
      ?`<div class="ms-controls"><span class="ms-counter mono-num">${pad2(cur+1)} / ${pad2(total)}</span><span class="sr-only" id="msLive" aria-live="polite"></span><button type="button" class="ms-nav ms-prev" data-cover-step="-1" aria-label="${esc(t('上一張封面'))}">‹</button><button type="button" class="ms-nav ms-next" data-cover-step="1" aria-label="${esc(t('下一張封面'))}">›</button></div>`
      :`<div class="ms-controls"><span class="sr-only" id="msLive" aria-live="polite"></span></div>`;
    const head=`<div class="ms-head"><div class="ms-heading"><span class="kicker">${t('封面特集')}</span><h2 class="ms-title">${t('熱門卡片')}</h2>${info}</div>${controls}</div>`;

    if(resolved.mode==='loading')return `<div class="ms">${head}<div class="ms-state">${quiet(t('讀取中…'),' is-loading')}</div></div>`;
    if(resolved.mode==='error')return `<div class="ms">${head}<div class="ms-state">${failed(t('暫時讀不到熱門排行，請稍後再試。'),'hot')}</div></div>`;
    if(!total){
      return `<div class="ms">${head}<div class="rails-empty ms-empty"><img src="/assets/brand/web/rabbit-offline.webp" alt="" width="128" height="85" loading="lazy"><p>${t('熱門排行統計中，累積幾天後就會出現')}</p></div></div>`;
    }

    cards.forEach(row=>rowsById.set(String(row.cardId),row));
    const card=cards[cur],name=ln(card)||plain(card.name)||card.nameJa||card.cardNumber||t('未命名卡片');
    const gLabel=gameName(card.game)||card.game||'';
    const codeText=[card.seriesCode,card.cardNumber].filter(Boolean).join(' · ');
    const subSeries=ln({nameJa:card.seriesNameJa,nameEn:card.seriesNameEn})||card.seriesName||'';
    const altTitle=card.nameJa&&card.nameJa!==name?card.nameJa:'';
    const issueTag=resolved.mode==='prizes'?t('本彈大獎精選'):t('近 {days} 天熱門',{days});
    const cs=collectState(card.cardId,name,'cover');
    const castCount=Math.min(3,Math.max(0,total-1));
    const castHtml=castCount?`<div class="ms-cast"><span class="ms-cast-label">${t('同場收錄')}</span><div class="ms-cast-list" aria-label="${esc(t('同場收錄熱門卡片'))}">${Array.from({length:castCount},(_,offset)=>{
      const subIdx=(cur+offset+1)%total,sub=cards[subIdx],subName=ln(sub)||plain(sub.name)||sub.nameJa||sub.cardNumber||t('未命名卡片');
      return `<button type="button" class="ms-cast-card" data-cover-zoom="${subIdx}" aria-label="${esc(t('放大檢視 {name}',{name:subName}))}"><span class="ms-cast-art">${near(shared().image(sub.imageUrl,''))}</span><span class="ms-cast-name">${esc(subName)}</span></button>`;
    }).join('')}</div></div>`:'';

    const tocHtml=`<div class="ms-toc" aria-label="${esc(t('熱門卡片目次'))}"><span class="ms-toc-label">${t('目次')}</span><div class="ms-toc-list" role="list">${cards.map((item,idx)=>{
      const itemName=ln(item)||plain(item.name)||item.nameJa||item.cardNumber||t('未命名卡片'),on=idx===cur;
      return `<button type="button" class="ms-toc-item${on?' is-active':''}" role="listitem" data-cover-pick="${idx}"${on?' aria-current="true"':''} aria-label="${esc(t('切換到 No.{num} {name}',{num:pad2(idx+1),name:itemName}))}"><span class="ms-toc-thumb">${near(shared().image(item.imageUrl,''))}</span><span class="ms-toc-num mono-num">${pad2(idx+1)}</span></button>`;
    }).join('')}</div></div>`;

    // 卡圖按鈕不寫 aria-label：名稱由內容組成，圖載不到換成「圖片待補」時讀屏也讀得到
    return `<div class="ms" tabindex="0" role="region" aria-roledescription="${esc(t('雜誌封面跨頁'))}" aria-label="${esc(t('熱門卡片封面跨頁，可用左右方向鍵或下方目次切換'))}">${head}`+
      (total>1?'<div class="ms-progress-track" aria-hidden="true"><div class="ms-progress-fill"></div></div>':'')+
      `<div class="ms-spread"><div class="ms-cover-col"><button type="button" class="ms-cover-btn" data-cover-zoom="${cur}"><span class="ms-tape" aria-hidden="true"></span><span class="ms-cover-art">${shared().image(card.imageUrl,'').replace('loading="lazy"','fetchpriority="high"')}</span><span class="ms-cover-hint">${t('點擊放大檢視')}</span><span class="sr-only"> ${esc(name)}</span></button></div>`+
      `<div class="ms-ed-col"><div class="ms-issue-row"><span class="ms-no" aria-hidden="true">No.${pad2(cur+1)}</span><div class="ms-issue-meta">${gLabel?`<span class="ms-rarity">${esc(gLabel)}</span>`:''}<span class="ms-issue-tag">${esc(issueTag)}</span></div></div>`+
      `<h3 class="ms-name">${esc(name)}</h3>`+
      `<div class="ms-meta-block">${subSeries?`<p class="ms-series-line">${esc(subSeries)}</p>`:''}${codeText?`<p class="ms-code-line mono-num">${esc(codeText)}</p>`:''}${altTitle?`<p class="ms-orig-line">${esc(altTitle)}</p>`:''}</div>`+
      `<div class="ms-actions"><a class="ms-detail-link" href="${esc(cardLink(card.game,card.cardId))}" data-do="openCard" data-arg="${esc(card.cardId)}">${t('看卡片詳情')} →</a><button type="button" class="ms-collect-btn rail-collect${cs.collected?' is-collected':''}" data-rail-collect="${esc(card.cardId)}" data-rail-name="${esc(name)}" data-collect-style="cover" aria-pressed="${cs.pressed}" aria-label="${esc(cs.label)}" title="${esc(cs.title)}" data-rail-region="${esc(card.region||'')}" data-rail-series="${esc(card.seriesId||'')}">${esc(cs.text)}</button></div>`+
      `${castHtml}</div></div>${tocHtml}</div>`;
  }

  // ---- 區塊 4：漲跌榜（漲最多／跌最多切換，無品相切換） ----
  function moverRow(row,isUp){
    const name=ln(row)||plain(row.name)||row.cardNumber||t('未命名卡片');
    const series=ln({nameJa:row.seriesNameJa,nameEn:row.seriesNameEn})||row.seriesName||row.seriesCode||'',number=row.cardNumber?`${series?'・':''}${row.cardNumber}`:'';
    const dates=formatDateRange(row.from?.date,row.to?.date);
    const priceText=formatPriceTwd(row.to?.amountTwd);
    const deltaText=formatChangePercent(row.changePercent,isUp);
    return `<a class="mover-row" href="${esc(cardLink(row.game||'pokemon',row.cardId))}" data-do="openCard" data-arg="${esc(row.cardId)}">`+
      `<span class="mover-thumb">${shared().image(row.imageUrl,'')}</span>`+
      `<span class="mover-info"><span class="mover-name">${esc(name)}</span>${series||number?`<span class="mover-sub mono-num"><span class="mover-series">${esc(series)}</span><span>${esc(number)}</span></span>`:''}<span class="mover-price-line mono-num">${esc(priceText)}${dates?` <span class="mover-dates">${esc(dates)}</span>`:''}</span></span>`+
      `<span class="mover-delta ${isUp?'is-up':'is-down'} mono-num">${esc(deltaText)}</span></a>`;
  }

  function moversPanel(movers,dir='up'){
    const isUp=dir!=='down';
    const meta=movers?.meta||{},days=Number(meta.windowDays)||14;
    const up=movers?.up||[],down=movers?.down||[];
    const rows=(isUp?up:down).slice(0,MOVERS_DESKTOP_N);
    const info=movers&&!movers.failed&&(up.length||down.length)?shared().info(up,down,meta):'';
    const head=`<div class="movers-head"><div class="movers-title-row"><span class="kicker movers-kicker">${t('近 {days} 天',{days})}</span><div class="movers-heading-line"><h3 class="sec-h3">${t('漲跌榜')}</h3>${info}</div></div>`+
      `<div class="movers-controls"><div class="seg-group" role="group" aria-label="${esc(t('漲跌切換'))}">`+
      `<button type="button" class="${isUp?'is-on':''}" aria-pressed="${isUp}" data-movers-dir="up"><span class="tri tri-up" aria-hidden="true">▲</span>${t('漲最多')}</button>`+
      `<button type="button" class="${!isUp?'is-on':''}" aria-pressed="${!isUp}" data-movers-dir="down"><span class="tri tri-down" aria-hidden="true">▼</span>${t('跌最多')}</button>`+
      `</div></div></div>`;
    let body='';
    if(!movers)body=quiet(t('讀取中…'),' is-loading');
    else if(movers.failed)body=failed(t('暫時讀不到漲跌榜，請稍後再試。'),'movers');
    else if(!rows.length)body=quiet(t('目前沒有近期的參考價漲跌資料'));
    else body=`<div class="movers-list">${rows.map(row=>moverRow(row,isUp)).join('')}</div>`;
    const foot=`<div class="movers-foot"><span class="movers-note">${t('歐洲平台參考價，不是成交價')}</span><a class="movers-more" href="/?view=market#trendsSection" data-spa>${t('看完整行情')} →</a></div>`;
    return head+body+foot;
  }

  // ---- 區塊 5：我的收藏冊小卡（真實本機／同步收藏數與最近收藏的卡圖） ----
  function readCollectionFallback(){
    if(typeof root.cardscopeCollectionSummary==='function')return root.cardscopeCollectionSummary();
    try{
      const rawList=JSON.parse(root.localStorage?.getItem('cardscope-watchlist')||'{}');
      const rawMeta=JSON.parse(root.localStorage?.getItem('cardscope-watchlist-meta')||'{}');
      const ids=Object.keys(rawList||{}).filter(id=>Number(rawList[id])>0);
      const recent=ids.slice(-BINDER_SLOTS).reverse().map(id=>{
        const m=rawMeta?.[id]||{};
        return {cardId:id,game:m.game||'',name:ln(m)||m.nameZh||m.nameJa||m.nameEn||m.officialCardNumber||id,imageUrl:m.image||''};
      });
      return {count:ids.length,recent,synced:false,seriesCount:0};
    }catch{return {count:0,recent:[],synced:false,seriesCount:0}}
  }

  function binderPanel(summary=readCollectionFallback()){
    const count=Math.max(0,Number(summary?.count)||0);
    const recent=Array.isArray(summary?.recent)?summary.recent.slice(0,BINDER_SLOTS):[];
    // 不足六張用空卡格補滿，像翻開的卡冊頁，也不會在小卡中間留一大塊空白；手機只顯示前 3 張（CSS）
    const slots='<span class="binder-slot" aria-hidden="true"></span>'.repeat(BINDER_SLOTS-recent.length);
    const seriesCount=Math.max(0,Number(summary?.seriesCount)||0);
    const badgeText=summary?.synced?t('雲端同步中'):t('免登入・本機');
    const subNote=seriesCount>0?t('橫跨 {n} 個系列',{n:seriesCount}):t('只存在此裝置，不用登入');
    const thumbsHtml=recent.length
      ?`<div class="binder-recent"><span class="caption-meta binder-recent-label">${t('最近收藏')}</span><div class="binder-thumbs">${recent.map(item=>{
        const itemName=plain(item.name)||item.cardId;
        return `<a class="binder-thumb" href="${esc(cardLink(item.game,item.cardId))}" data-do="openCard" data-arg="${esc(item.cardId)}"><span class="binder-thumb-art">${shared().image(item.imageUrl,'')}</span><span class="binder-thumb-name">${esc(itemName)}</span></a>`;
      }).join('')}${slots}</div></div>`
      :`<div class="binder-empty"><p>${t('還沒有收藏卡片')}</p><span class="caption-meta">${t('點卡片上的收藏鈕，就會出現在這裡。')}</span></div>`;
    return `<div class="binder-top"><div class="binder-head"><h3 class="sec-h3">${t('我的收藏冊')}</h3><span class="badge-yellow">${esc(badgeText)}</span></div>`+
      `<div class="binder-stats"><div class="binder-progress-row"><span class="binder-progress-num mono-num">${t('已收 {n} 張',{n:`<strong>${count.toLocaleString('en-US')}</strong>`})}</span></div><span class="caption-meta">${esc(subNote)}</span></div></div>`+
      thumbsHtml+
      `<a class="btn-mag btn-mag--full" href="/?view=collection" data-spa>${t('打開收藏冊')}</a>`;
  }

  // ---- 區塊 6：本彈大獎（遊戲膠囊切換＋版本切換＋橫向卡列） ----
  const pickVersion=(g,picks)=>(g.versions||[]).find(v=>v.region===picks?.[g.game])||g;

  function prizeTabs(prizes,picks={}){
    if(!prizes)return [];
    const tabs=[];
    if(prizes.pinned.length)tabs.push({key:'pinned',label:t('精選'),rows:prizes.pinned,mixed:true,game:null,version:null});
    for(const g of prizes.games||[]){
      const v=pickVersion(g,picks);
      const label=[gameName(g.game)||g.game,v.seriesName].filter(Boolean).join('・');
      tabs.push({key:g.game,label,seriesName:v.seriesName||g.seriesName||'',rows:v.data,mixed:false,game:g,version:v});
    }
    return tabs;
  }

  function prizeCard(row,mixed,tier='top',regionText='',region='',seriesId=''){
    rowsById.set(String(row.cardId),row);
    const name=ln(row)||plain(row.name)||row.cardNumber||t('未命名卡片');
    const twd=row.game==='pokemon'?Number(row.referencePrice?.amountTwd):0;
    const priceReg=regionLabel(row.priceRegion);
    const altMatch=/-p(\d+)$/i.exec(String(row.cardId||''));
    const altLabel=row.altArt||altMatch?(altMatch?t('異圖 {n}',{n:Number(altMatch[1])}):t('異圖')):'';
    const shortNo=String(row.cardNumber||'').replace(/^[A-Za-z][A-Za-z0-9]*\//,'');
    const codeLine=mixed?[gameName(row.game),row.seriesCode||shortNo].filter(Boolean).join('・'):[shortNo,regionText].filter(Boolean).join('・');
    // 日本鞋店價套用在 ShopMain.isMain 的版本（和卡片頁同一套判斷），以及精選頁中獨立日版 ID 的寶可夢卡。
    const effectiveRegion=region||row.region||'';
    const allowShop=root.ShopMain?.isMain(effectiveRegion,row.game)||(mixed&&row.game==='pokemon'&&/(?:-jp$|^pokemon-(?:official|tcgdex)-ja-)/i.test(String(row.cardId||'')));
    const blocked=allowShop&&Boolean(root.ShopMain?.noEstimate?.(String(row.cardId)));
    const shop=allowShop&&!blocked?(root.ShopMain?.text(String(row.cardId))||''):'';
    const priceHtml=blocked?(row.game==='pokemon'&&!mixed?`<span class="prize-price is-none">—</span><small class="prize-price-note">${t('暫不估價')}</small>`:''):shop?`<span class="prize-price mono-num">${esc(shop)}</span><small class="prize-price-note"${effectiveRegion==='TW'?` title="${esc(t('台灣成交價可能不同'))}"`:''}>${effectiveRegion==='TW'?t('日本行情'):t('日本成交價')}</small>`:twd>0
      ?`<span class="prize-price mono-num">${esc(localPrice(twd,false))}</span><small class="prize-price-note">${esc(priceReg?t('{region}參考價（約）',{region:priceReg}):t('參考價（約）'))}</small>`
      :row.game==='pokemon'&&!mixed
        ?`<span class="prize-price is-none">—</span><small class="prize-price-note">${t('目前沒有參考價')}</small>`
        :'';
    const cs=collectState(row.cardId,name,'pill');
    const href=cardLink(row.game,row.cardId);
    // 卡圖和下面的卡名連到同一張卡：讀屏與 Tab 只留卡名，異圖標記也補在卡名
    return `<article class="prize-card"><a class="prize-art trend-card" aria-hidden="true" tabindex="-1" href="${esc(href)}" data-do="openCard" data-arg="${esc(row.cardId)}"><div class="trend-image">${shared().image(row.imageUrl,'',{rgb:shared().rgbLetter?.(row.rarity,row.cardNumber)})}${altLabel?`<span class="tc-alt">${esc(altLabel)}</span>`:''}</div></a>`+
      `<div class="prize-caption"><a class="prize-title" href="${esc(href)}" data-do="openCard" data-arg="${esc(row.cardId)}">${esc(name)}${altLabel?`<span class="sr-only"> ${esc(altLabel)}</span>`:''}</a>`+
      `<span class="prize-code mono-num" title="${esc(row.cardNumber||'')}">${esc(codeLine)}</span>${priceHtml}</div>`+
      `<div class="prize-foot">${row.rarity?`<span class="card-rarity" data-tier="${tier}">${esc(row.rarityLabel||row.rarity)}</span>`:''}`+
      `<button type="button" class="collect-btn rail-collect${cs.collected?' is-collected':''}" data-rail-collect="${esc(row.cardId)}" data-rail-name="${esc(name)}" data-collect-style="pill" aria-pressed="${cs.pressed}" aria-label="${esc(cs.label)}" title="${esc(cs.title)}" data-rail-region="${esc(effectiveRegion)}" data-rail-series="${esc(seriesId||row.seriesId||'')}">${esc(cs.text)}</button></div></article>`;
  }

  function trendingPanel(prizes,picks={},activeGame=''){
    const days=Number(prizes?.meta?.windowDays)||90;
    const info=typeof root.infoTip==='function'?root.infoTip(t('本彈大獎怎麼挑'),`<p><b>${t('系列')}</b>${t('寶可夢、航海王、黑白雙翼各取近 {days} 天最新的主流補充包（不含預組、禮盒、周邊、特典；航海王只看 OP／EB／PRB），預設日版（全球最通用），有台版或亞洲版時可切換卡圖語言，每個版本只放該版本的卡。',{days})}</p><p><b>${t('卡片')}</b>${t('只列最高稀有度（寶可夢 SAR 以上、航海王 SEC／SP／TR、黑白雙翼 SP 以上），航海王異圖排在原版前；寶可夢有參考價時同稀有度價高的先；只顯示該版本自己的參考價，不跨版本借價。參考價不是成交價。')}</p>`):'';
    const tabs=prizeTabs(prizes,picks);
    const active=tabs.find(item=>item.key===activeGame)||tabs[0]||null;
    const regionSwitch=active?.game?.versions?.length>1
      ?`<div class="seg-light rails-regions" role="group" aria-label="${esc(t('{game}卡圖版本',{game:gameName(active.game.game)||active.game.game}))}">${active.game.versions.map(v=>`<button type="button" data-prize-region="${esc(active.game.game)}" data-region="${esc(v.region)}" aria-pressed="${v.region===active.version.region}" class="${v.region===active.version.region?'is-on on':''}">${esc(regionLabel(v.region)||v.region)}</button>`).join('')}</div>`
      :'';
    const subtitle=active?.seriesName?active.label:t('各遊戲最新主流彈的最高稀有度卡');
    const head=`<div class="prizes-head"><div class="prizes-head-copy"><span class="tile-kicker">${t('近期大獎')}</span><div class="prizes-title-row"><h2 class="tile-title" id="prizeTileTitle">${t('本彈大獎')}</h2>${info}</div><span class="caption-meta">${esc(subtitle)}</span></div>${regionSwitch}</div>`;

    if(!prizes)return head+quiet(t('讀取中…'));
    if(prizes.failed)return head+failed(t('暫時讀不到本彈大獎，請稍後再試。'),'trending');
    if(!active)return head+quiet(t('近期沒有新彈的大獎資料'))+`<div class="prizes-foot"><a class="text-action" href="/?view=market#trendsSection" data-spa>${t('看參考價漲跌')} →</a></div>`;

    const tabsHtml=tabs.length>1?`<div class="prizes-games" role="group" aria-label="${esc(t('選擇遊戲系列'))}">${tabs.map(item=>`<button type="button" class="${item.key===active.key?'is-on':''}" data-prize-game="${esc(item.key)}" aria-pressed="${item.key===active.key}">${esc(item.label)}</button>`).join('')}</div>`:'';
    const order=[...new Set(active.rows.map(row=>row?.rarity).filter(Boolean))];
    const regionCode=active.version?.region||active.game?.region||'';
    const regionText=regionCode?regionLabel(regionCode):'',seriesId=active.version?.seriesId||active.game?.seriesId||'';
    const railHtml=`<div class="prizes-rail" aria-label="${esc(t('本彈大獎卡片橫向列'))}">${active.rows.map(row=>prizeCard(row,active.mixed,active.mixed?'top':['top','high','mid'][Math.min(order.indexOf(row.rarity),2)]||'top',regionText,regionCode,seriesId)).join('')}</div>`;
    const seriesMore=seriesId&&active.game?.game?`<a class="text-action" href="${esc(seriesLink(active.game.game,seriesId,active.version?.region||''))}" data-spa>${t('看本彈全部卡片')} →</a>`:'';
    const foot=`<div class="prizes-foot">${seriesMore}<a class="text-action" href="/?view=market#trendsSection" data-spa>${t('看參考價漲跌')} →</a></div>`;
    return head+tabsHtml+railHtml+foot;
  }

  // ---- 第二層：卡牌時事 ----
  const eventRegion=label=>({日版:t('日版'),美版:t('美版'),台版:t('台版'),亞洲版:t('亞洲版')})[label]||t(label||'');
  const cleanTitle=value=>{const raw=String(value??'').replace(/\s*\u2014\s*/g,'：');const m=raw.match(/^(?:(日版|美版|台版|亞洲版)\s+)?新系列發售：(.+)$/);return m?(m[1]?t('{region} 新系列發售：{name}',{region:eventRegion(m[1]),name:m[2]}):t('新系列發售：{name}',{name:m[2]})):t(raw)};
  function eventsPanel(rows,today){
    return `<div class="rails-head"><h3>${t('卡牌時事')}</h3><div class="title-note"><span class="meta">${t('發售日與官方消息，不代表價格會漲跌')}</span><a class="panel-more-link" href="/?view=market#eventsSection" data-spa>${t('看完整行情與時事')} →</a></div></div>`+
      `<ul class="event-list">${rows.map(e=>`<li><time datetime="${esc(e.date)}">${esc(e.date.slice(5).replace('-','/'))}${e.date>today?`<span class="soon">${t('即將')}</span>`:''}</time><span>${esc(gameName(e.game)||e.game||'')}｜${esc(cleanTitle(e.title))}</span></li>`).join('')}</ul>`;
  }

  // 首頁資料只在首頁（body[data-view=landing]）請求，避免在遊戲頁、行情頁與說明頁多打 API。
  const looksLikeHome=()=>{try{const params=new URLSearchParams(root.location.search),view=params.get('view')||'';return(params.get('game')||'all')==='all'&&!['about','privacy','collection','market','list'].includes(view)&&!params.get('card')&&!params.get('series')&&!params.get('q')&&!params.get('illustrator')}catch{return true}};
  function whenLanding(doc,run){
    const body=doc.body;
    if(!body||!body.dataset||typeof root.MutationObserver!=='function'||looksLikeHome())return run();
    let done=false,timer=0,observer=null;
    const go=()=>{if(done||body.dataset.view!=='landing')return;done=true;observer?.disconnect();run()};
    const check=()=>{clearTimeout(timer);if(!done&&body.dataset.view==='landing')timer=setTimeout(go,300)};
    observer=new root.MutationObserver(check);observer.observe(body,{attributes:true,attributeFilter:['data-view']});check();
  }

  let latestState=null,lastClickedRows=null;
  const railLists=st=>{
    const out=[];
    const hotCover=resolveHotCoverCards(st?.hot,st?.prizes,HOT_LIMIT);
    if(hotCover.cards.length)out.push({key:'hot',rows:hotCover.cards});
    if(st?.prizes?.pinned?.length)out.push({key:'pinned',rows:st.prizes.pinned});
    for(const g of st?.prizes?.games||[]){
      const v=pickVersion(g,st.prizeRegion);
      if(v?.data?.length)out.push({key:`prize:${g.game}:${v.region||''}`,rows:v.data});
    }
    return out;
  };

  // 供放大檢視與詳細頁換卡：優先回傳使用者剛點擊的那一排，否則找含該卡的第一排（clickedOnly 時不找）。
  function listForCard(cardId,clickedOnly=false){
    const target=String(cardId||'');if(!target||!latestState)return null;
    if(lastClickedRows?.some(r=>String(r.cardId)===target))return lastClickedRows.slice();
    if(clickedOnly)return null;
    const found=railLists(latestState).find(l=>l.rows.some(r=>String(r.cardId)===target));
    return found?found.rows.slice():null;
  }

  const reducedMotion=()=>typeof root.matchMedia==='function'&&root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const motionAllowed=()=>!reducedMotion()&&!root.document?.documentElement?.hasAttribute?.('data-cs-paused');

  function init(doc){
    const section=doc.getElementById('homeRails');if(!section||!shared())return;
    const panel=id=>doc.getElementById('railsPanel-'+id);
    const state={coverIndex:0,moversDir:'up',prizeGame:'',prizeRegion:{}};
    latestState=state;

    // 封面自動輪播與跟手滑動狀態
    let coverHovered=false,coverFocused=false,coverTouching=false,coverElapsed=0,coverWait=0,coverLastTs=0,coverCoolTimer=0,coverSwallowClick=false;
    let coverSwipe=null,rafStarted=false;

    const currentCoverCards=()=>resolveHotCoverCards(state.hot,state.prizes||{loading:true},HOT_LIMIT).cards;

    const paintHot=(dir=0)=>{
      const node=panel('hot');if(!node)return;
      const prizesForCover=state.prizes||{loading:true};
      const cards=resolveHotCoverCards(state.hot,prizesForCover,HOT_LIMIT).cards;
      if(cards.length)state.coverIndex=((state.coverIndex%cards.length)+cards.length)%cards.length;
      else state.coverIndex=0;
      node.innerHTML=hotPanel(state.hot,prizesForCover,state.coverIndex);coverWait=0;root.loadWhenNear?.(node,'0px');// scrollMargin 已提早 300px，再加會讓目次小圖跟封面搶頻寬
      node.hidden=false;
      if(dir&&motionAllowed()){
        const spread=node.querySelector?.('.ms-spread');
        if(spread){spread.classList.add(dir>0?'is-turn-next':'is-turn-prev')}
      }
      const live=node.querySelector?.('#msLive');
      if(live&&dir&&cards.length){
        const c=cards[state.coverIndex];
        live.textContent=t('第 {i}／{n} 張，{name}',{i:state.coverIndex+1,n:cards.length,name:ln(c)||c.name||c.nameJa||c.cardNumber||''});
      }
    };
    const paintMovers=()=>{const node=panel('movers');if(!node)return;node.innerHTML=near(moversPanel(state.movers,state.moversDir));root.loadWhenNear?.(node,'0px');node.hidden=false};
    const paintBinder=()=>{const node=panel('binder');if(!node)return;node.innerHTML=binderPanel(readCollectionFallback());node.hidden=false};
    const paintTrending=()=>{const node=panel('trending');if(!node)return;node.innerHTML=trendingPanel(state.prizes,state.prizeRegion,state.prizeGame);node.hidden=false};

    const stepCover=(target,dir=1)=>{
      const cards=currentCoverCards();if(cards.length<2)return;
      coverElapsed=0;
      state.coverIndex=((target%cards.length)+cards.length)%cards.length;
      paintHot(dir);
    };

    const startCoverTicker=()=>{
      if(rafStarted||typeof root.requestAnimationFrame!=='function')return;
      rafStarted=true;
      const tick=ts=>{
        if(!coverLastTs)coverLastTs=ts;
        const dt=Math.min(100,ts-coverLastTs);coverLastTs=ts;
        const cards=currentCoverCards();
        const zoomOpen=Boolean(doc.getElementById('cardZoom')?.classList?.contains('open'));
        const modalOpen=Boolean(doc.getElementById('modal')?.classList?.contains('open'));
        const offHome=Boolean(doc.body?.dataset?.view)&&doc.body.dataset.view!=='landing'; // 離開首頁後首頁區塊隱藏，不必再換卡、畫進度條
        const coverLoading=panel('hot')?.querySelector?.('.ms-cover-art img')?.complete===false&&(coverWait+=dt)<20000; // 網路慢時先讓這張載完再換，不然每張都白載；圖床卡住時最多等 20 秒
        const paused=!motionAllowed()||cards.length<2||coverHovered||coverFocused||coverTouching||Boolean(doc.hidden)||zoomOpen||modalOpen||offHome||coverLoading;
        if(!paused){
          coverElapsed+=dt;
          if(coverElapsed>=COVER_INTERVAL){
            coverElapsed=0;
            state.coverIndex=(state.coverIndex+1)%cards.length;
            paintHot(1);
          }
          const fill=panel('hot')?.querySelector?.('.ms-progress-fill');
          if(fill)fill.style.setProperty('--ms-prog',(coverElapsed/COVER_INTERVAL).toFixed(4));
        }
        root.requestAnimationFrame(tick);
      };
      root.requestAnimationFrame(tick);
    };

    paintHot();paintMovers();paintBinder();paintTrending();

    // 封面跨頁滑動手勢（只攔觸控水平滑動，直向捲動留給瀏覽器）
    const hotNode=panel('hot');
    if(hotNode&&typeof hotNode.addEventListener==='function'){
      hotNode.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse')coverHovered=true});
      hotNode.addEventListener('pointerleave',e=>{if(e.pointerType==='mouse')coverHovered=false});
      hotNode.addEventListener('focusin',e=>{coverFocused=Boolean(e.target?.matches?.(':focus-visible'))});
      hotNode.addEventListener('focusout',e=>{if(!hotNode.contains?.(e.relatedTarget))coverFocused=false});
      hotNode.addEventListener('keydown',e=>{
        if(e.key!=='ArrowLeft'&&e.key!=='ArrowRight')return;
        if(!e.target?.closest?.('.ms'))return;
        e.preventDefault();
        stepCover(state.coverIndex+(e.key==='ArrowRight'?1:-1),e.key==='ArrowRight'?1:-1);
        hotNode.querySelector?.('.ms')?.focus?.({preventScroll:true});
      });
      hotNode.addEventListener('pointerdown',e=>{
        if(e.pointerType==='mouse'||!e.target?.closest?.('.ms-spread')||e.target?.closest?.('.ms-toc-list'))return;
        if(currentCoverCards().length<2)return;
        const vw=root.innerWidth||375;
        if(e.clientX<28||e.clientX>vw-28)return;
        const now=typeof performance!=='undefined'?performance.now():Date.now();
        coverSwipe={x:e.clientX,y:e.clientY,axis:null,hist:[[e.clientX,now]]};
        coverTouching=true;clearTimeout(coverCoolTimer);
      });
      hotNode.addEventListener('pointermove',e=>{
        if(!coverSwipe)return;
        const dx=e.clientX-coverSwipe.x,dy=e.clientY-coverSwipe.y;
        const now=typeof performance!=='undefined'?performance.now():Date.now();
        coverSwipe.hist.push([e.clientX,now]);
        while(coverSwipe.hist.length>2&&now-coverSwipe.hist[0][1]>80)coverSwipe.hist.shift();
        if(!coverSwipe.axis){
          if(Math.hypot(dx,dy)<8)return;
          coverSwipe.axis=Math.abs(dx)>Math.abs(dy)*1.4?'x':'y';
          if(coverSwipe.axis==='x')e.target?.closest?.('.ms-spread')?.setPointerCapture?.(e.pointerId);
        }
        if(coverSwipe.axis!=='x'||!motionAllowed())return;
        const btn=hotNode.querySelector?.('.ms-cover-btn');
        if(btn){
          btn.style.transition='none';
          btn.style.transform=`translate3d(${dx}px,0,0) rotate(${Math.max(-3.5,Math.min(3.5,dx/28))}deg)`;
          btn.style.opacity=String(Math.max(.78,1-Math.abs(dx)/600));
        }
      });
      const finishSwipe=e=>{
        if(!coverSwipe)return;
        const g=coverSwipe;coverSwipe=null;
        clearTimeout(coverCoolTimer);
        coverCoolTimer=setTimeout(()=>{coverTouching=false},2800);
        if(g.axis!=='x')return;
        coverSwallowClick=true;setTimeout(()=>{coverSwallowClick=false},350);
        const dx=e.clientX-g.x;
        const h0=g.hist[0],h1=g.hist[g.hist.length-1],vx=(h1[0]-h0[0])/Math.max(1,h1[1]-h0[1]);
        const spread=hotNode.querySelector?.('.ms-spread');
        const w=spread?.getBoundingClientRect?.().width||320;
        const hit=e.type!=='pointercancel'&&(Math.abs(dx)>=Math.max(52,w*0.22)||(Math.abs(vx)>=0.45&&Math.abs(dx)>=24));
        const btn=hotNode.querySelector?.('.ms-cover-btn');
        if(btn){
          btn.style.transition=motionAllowed()?'transform .22s cubic-bezier(.22,1,.36,1), opacity .22s':'none';
          btn.style.transform='';btn.style.opacity='';
          setTimeout(()=>{btn.style.transition=''},240);
        }
        if(hit){
          const dir=dx<0?1:-1;
          stepCover(state.coverIndex+dir,dir);
          try{if(typeof navigator?.vibrate==='function')navigator.vibrate(10)}catch{}
        }
      };
      hotNode.addEventListener('pointerup',finishSwipe);
      hotNode.addEventListener('pointercancel',finishSwipe);
      hotNode.addEventListener('click',e=>{if(coverSwallowClick){e.preventDefault();e.stopPropagation()}},true);
    }

    section.addEventListener('click',event=>{
      const retryId=event.target.closest?.('[data-rails-retry]')?.dataset?.railsRetry;
      if(retryId){
        if(retryId==='hot'){state.hot=undefined;paintHot();fetchHot();panel('hot')?.focus?.()}
        else if(retryId==='movers'){state.movers=undefined;paintMovers();fetchMovers();panel('movers')?.focus?.()}
        else if(retryId==='trending'){state.prizes=undefined;paintTrending();fetchPrizes();panel('trending')?.focus?.()}
        return;
      }
      const coverStep=event.target.closest?.('[data-cover-step]');
      if(coverStep){
        const d=Number(coverStep.dataset.coverStep)||1;
        stepCover(state.coverIndex+d,d);
        panel('hot')?.querySelector?.(`[data-cover-step="${d}"]`)?.focus?.();
        return;
      }
      const coverPick=event.target.closest?.('[data-cover-pick]');
      if(coverPick){
        const idx=Number(coverPick.dataset.coverPick);
        if(Number.isInteger(idx)&&idx!==state.coverIndex)stepCover(idx,idx>state.coverIndex?1:-1);
        panel('hot')?.querySelector?.(`[data-cover-pick="${idx}"]`)?.focus?.();
        return;
      }
      const coverZoom=event.target.closest?.('[data-cover-zoom]');
      if(coverZoom){
        const cards=currentCoverCards(),idx=Number(coverZoom.dataset.coverZoom)||0,card=cards[idx];
        if(card){
          lastClickedRows=cards;
          const opened=typeof root.openRailCardZoom==='function'&&root.openRailCardZoom(card,cards,idx,(nextIdx,_c,dir)=>stepCover(nextIdx,dir||1));
          if(!opened&&typeof root.openCard==='function')root.openCard(card.cardId);
        }
        return;
      }
      const moversDir=event.target.closest?.('[data-movers-dir]')?.dataset?.moversDir;
      if(moversDir&&moversDir!==state.moversDir){
        state.moversDir=moversDir;paintMovers();
        panel('movers')?.querySelector?.(`[data-movers-dir="${moversDir}"]`)?.focus?.();
        return;
      }
      const prizeGame=event.target.closest?.('[data-prize-game]')?.dataset?.prizeGame;
      if(prizeGame&&prizeGame!==state.prizeGame){
        state.prizeGame=prizeGame;paintTrending();
        panel('trending')?.querySelector?.(`[data-prize-game="${prizeGame}"]`)?.focus?.();
        return;
      }
      const pick=event.target.closest?.('[data-prize-region]');
      if(pick?.dataset?.prizeRegion){
        state.prizeRegion={...state.prizeRegion,[pick.dataset.prizeRegion]:pick.dataset.region};
        paintTrending();
        panel('trending')?.querySelector?.(`[data-prize-region="${pick.dataset.prizeRegion}"][data-region="${pick.dataset.region}"]`)?.focus?.();
        return;
      }
      const cardEl=event.target.closest?.('[data-do="openCard"][data-arg]');
      if(cardEl){
        const inside=id=>cardEl.closest?.('#railsPanel-'+id);
        const tabs=prizeTabs(state.prizes,state.prizeRegion);
        lastClickedRows=inside('hot')?currentCoverCards()
          :inside('movers')?(state.movers?.[state.moversDir==='down'?'down':'up']||[]).slice(0,MOVERS_DESKTOP_N)
          :inside('binder')?(readCollectionFallback().recent||[]).slice(0,BINDER_SLOTS)
          :(tabs.find(tab=>tab.key===state.prizeGame)||tabs[0])?.rows||null;
      }
      const button=event.target.closest?.('[data-rail-collect]'),row=button&&rowsById.get(button.dataset.railCollect);
      if(row&&typeof root.collectRailCard==='function')root.collectRailCard(row,{region:button.dataset.railRegion,seriesId:button.dataset.railSeries});
    });

    const fetchHot=()=>load('/api/hot-cards').then(body=>{
      state.hot={rows:cleanHot(body),meta:body?.meta||{},failed:body===FAILED};
      paintHot();
      startCoverTicker();
    });
    const fetchPrizes=()=>load('/api/pack-prizes').then(body=>{
      state.prizes=cleanPrizes(body);
      paintTrending();
      root.ShopMain?.load().then(()=>paintTrending());
      // 若熱門卡片為 0 張，本彈大獎到位後立即補進封面跨頁
      if(state.hot&&!state.hot.failed&&!state.hot.rows.length){paintHot();startCoverTicker()}
    });
    const fetchMovers=()=>{
      if(typeof shared().request!=='function')return Promise.resolve();
      return shared().request().catch(()=>({failed:true})).then(body=>{
        state.movers={up:cleanMovers(body?.data?.up),down:cleanMovers(body?.data?.down),meta:body?.meta||{},failed:Boolean(body?.failed)};
        paintMovers();
      });
    };
    const fetchEvents=()=>{
      const eventsNode=doc.getElementById('homeEvents');if(!eventsNode)return;
      load('/api/market-events').then(body=>{
        const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
        const all=(Array.isArray(body?.data)?body.data:[]).filter(e=>e&&typeof e.date==='string'&&e.title);
        const rows=root.MarketEvents?root.MarketEvents.arrange(all,today,EVENTS_N):all.slice(0,EVENTS_N);
        eventsNode.hidden=!rows.length;
        eventsNode.innerHTML=rows.length?eventsPanel(rows,today):'';
      });
    };

    whenLanding(doc,()=>{fetchHot();fetchPrizes();fetchMovers();fetchEvents()});
  }

  // 收藏在別處變動後就地更新按鈕狀態與收藏冊小卡，保留鍵盤焦點。
  function refreshCollect(doc=root.document){
    for(const button of doc?.querySelectorAll?.('#homeRails [data-rail-collect]')||[]){
      const style=button.dataset?.collectStyle||'pill';
      const s=collectState(button.dataset.railCollect,button.dataset.railName||'',style);
      button.setAttribute('aria-pressed',s.pressed);
      button.setAttribute('aria-label',s.label);
      button.title=s.title;
      button.textContent=s.text;
      button.classList?.toggle?.('is-collected',s.collected);
    }
    refreshBinder(doc);
  }
  function refreshBinder(doc=root.document){
    const node=doc?.getElementById?.('railsPanel-binder');
    if(node)node.innerHTML=binderPanel(readCollectionFallback());
  }

  root.homeRails={
    formatPriceTwd,
    formatChangePercent,
    formatDateRange,
    resolveHotCoverCards,
    hotPanel,
    moversPanel,
    binderPanel,
    trendingPanel,
    eventsPanel,
    init,
    refreshCollect,
    refreshBinder,
    listForCard
  };
  if(root.document)init(root.document);
})(window);
