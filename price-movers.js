// 參考價漲跌榜：把 /api/price-movers 畫進行情頁的 #trendsSection（遊々亭買取漲幅已停用，空出這個位置）。
// 只是 Cardmarket 平台參考價的變動，不是成交價、買取價或價差；文字標示 ▲／▼ 與正負號，不只靠顏色。點卡片開本站詳細頁看完整走勢。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  function localPrice(v,tight){return typeof I18N!=='undefined'&&I18N.money?I18N.money(v,tight):`NT$${tight?'':' '}${Math.round(Number(v)).toLocaleString('en-US')}`}
  const ln=row=>typeof root.localName==='function'?root.localName(row):'';
  // 台灣官方卡名把所有人寫成「<小霞的>拉普拉斯」：和卡牆的 zhParts 一樣只拿掉半形角括號，其他括號是卡名本身，照留。
  const plainName=value=>String(value||'').replace(/<([^<>]+的)>/g,'$1');
  const BIG=200,esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const twd=value=>value==null?'':localPrice(value);
  const eur=value=>`€${Number(value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const md=date=>String(date||'').slice(5).replace('-','/');
  const fallback=hidden=>`<span class="image-fallback unified-image-fallback"${hidden?' hidden':''}><b>${t('圖片待補')}</b><small>${hidden?t('圖片來源連不上，恢復後會再顯示'):t('圖片來源尚未收錄')}</small></span>`;
  // 卡圖標記（含載入失敗時的退回）；首頁的最夯／最熱（home-rails.js）共用。
  // 官方還沒公開卡圖的 RGB 稀有度（30th 赤／綠／藍夢幻，卡號 R／G／B）：不用任何卡圖，畫自家的配色佔位。
  const rgbLetter=(rarity,number)=>String(rarity||'').toUpperCase()==='RGB'&&/^[RGB]$/i.test(String(number||'').trim())?String(number).trim().toUpperCase():'';
  const rgbFallback=letter=>`<span class="image-fallback unified-image-fallback rgb-fallback" data-rgb="${letter.toLowerCase()}"><b aria-hidden="true">${letter}</b><small>${t('官方尚未公開卡圖')}</small></span>`;
  function image(url,alt,{rgb=''}={}){
    // displayImageUrl 是 index.html 頂層的 const（不在 window 上），要直接用名字取；航海王卡圖靠它改走 /api/images/onepiece。
    const show=typeof root.displayImageUrl==='function'?root.displayImageUrl:typeof displayImageUrl==='function'?displayImageUrl:null;
    const src=url&&(show?show(url):url);
    if(!src&&rgb)return rgbFallback(rgb);
    return src?`<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" data-img-error="swap-hidden">${fallback(true)}`:fallback(false);
  }
  const pctLabel=(row,up)=>`${up?'▲ +':'▼ −'}${Math.abs(Number(row.changePercent)).toLocaleString('en-US',{maximumFractionDigits:1})}%`;
  // 站長看卡的順序是先金額、再漲跌幅（2026-12-23 選版 2）：前後金額在上，底部色帶放漲跌幅和差額，不蓋卡圖。
  function card(row,up){
    const from=row.from.amountTwd,to=row.to.amountTwd,diff=from==null||to==null?'':`${up?'+':'−'}${twd(Math.abs(to-from))}`;
    return `<a class="trend-card${up?'':' trend-fall'}" href="${esc(window.cardHref?.(row.game||'pokemon',row.cardId))}" data-do="openCard" data-arg="${esc(row.cardId)}"><div class="trend-image">${image(row.imageUrl,'')}</div>`+
      `<div class="trend-card-head"><b>${esc(ln(row)||plainName(row.name))}</b></div>`+
      `<span class="trend-card-number">${esc([row.seriesCode,row.cardNumber].filter(Boolean).join(' · '))}</span>`+
      `<strong class="mv-price"><span>${esc(twd(from))} →</span> <span>${esc(twd(to))}</span></strong><small>${esc(md(row.from.date))} → ${esc(md(row.to.date))}</small>`+
      `<span class="mv-band"><b class="mv-pct">${esc(pctLabel(row,up))}</b>${diff?`<span class="mv-diff">${esc(diff)}</span>`:''}</span></a>`;
  }
  // 自己畫的 16×16 像素箭頭；跌幅用 CSS 上下翻轉。
  const ARROW='<svg viewBox="0 0 16 16" width="32" height="32" shape-rendering="crispEdges" aria-hidden="true"><path fill="#22201D" d="M7 1h2v1h1v1h1v1h1v1h1v1h1v1h1v2h-4v6h-6v-6h-4v-2h1v-1h1v-1h1v-1h1v-1h1v-1h1v-1h1z"/><path fill="#FFFDF8" d="M7 2h2v1h1v1h1v1h1v1h1v1h1v1h-4v6h-4v-6h-4v-1h1v-1h1v-1h1v-1h1v-1h1v-1h1z"/><path fill="#E9C94A" d="M7 3h1v1h-1zM6 4h1v1h-1zM5 5h1v1h-1zM6 8h1v5h-1z"/></svg>';
  function head(rows,up,title,days){
    const top=rows[0];
    return `<div class="movers-head${up?'':' trend-fall'}"><span class="mv-icon">${ARROW}</span><div><h3>${title}</h3><small>${t('近 {days} 天・{n} 張',{days:esc(days),n:rows.length})}</small></div>`+
      `${top?`<div class="mv-top"><small>${esc(ln(top)||plainName(top.name))}</small><b class="mv-pct">${esc(pctLabel(top,up))}</b></div>`:''}</div>`;
  }
  const rail=(rows,up,title,days)=>`<div class="movers-col">${head(rows,up,title,days)}<div class="trend-rail">${rows.length?rows.map(row=>card(row,up)).join(''):`<div class="trend-empty"><b>${t('目前沒有符合條件的卡')}</b></div>`}</div></div>`;
  let pending=null;
  // 部署後第一個請求常因冷快取逾時（502）：隔 3 秒再試一次；仍失敗就清掉，下次進頁再試
  const get=()=>fetch('/api/price-movers').then(r=>r.ok?r.json():Promise.reject(new Error(String(r.status))));
  const request=()=>pending=pending||get().catch(()=>new Promise(done=>setTimeout(done,3000)).then(get)).catch(()=>{pending=null;return {failed:true}});
  // 標題旁的 ⓘ：來源與連結、前後觀測時間、適用範圍（PRODUCT_PLAN 第 6 節）；漲跌榜與首頁的最夯用同一份。
  function info(up,down,meta){
    const rows=[...up,...down],from=rows.map(row=>row.from?.date).filter(Boolean).sort()[0],to=rows.map(row=>row.to?.date).filter(Boolean).sort().at(-1);
    const cmLink='<a href="https://www.cardmarket.com/" target="_blank" rel="noopener noreferrer">cardmarket.com</a>';
    const srcLink=`<a href="/?view=privacy#sources" data-spa>${t('資料來源')}</a>`;
    const bigNote=rows.some(row=>Math.abs(Number(row.changePercent))>=BIG)?t('漲跌超過 200% 的卡，多半是成交稀少、少數高價刊登拉動，請先點進去看走勢。'):'';
    const noteText=meta.note?t(meta.note):'',_defaultNote=t('這是歐洲平台的參考價，不是成交價或台灣行情；新台幣以今日匯率換算，未含運費與關稅，也不是買賣建議。');void _defaultNote;
    return root.infoTip(t('參考價漲跌榜的來源與範圍'),
      `<p><b>${t('來源')}</b>${t('歐洲 Cardmarket 平台參考價（歐元，{cmLink}）。其他來源見{srcLink}。',{cmLink,srcLink})}</p>`+
      `<p><b>${t('觀測時間')}</b>${from&&to?t('本榜涵蓋 {from} → {to}（近 {days} 天）；',{from:esc(md(from)),to:esc(md(to)),days:esc(meta.windowDays||14)}):''}${t('每張卡下方標出它自己前後兩次的觀測日。')}</p>`+
      `<p><b>${t('適用範圍')}</b>${t('只含寶可夢；共 {total} 張上榜（漲 {up}、跌 {down}）；已排除 €{min} 以下的低價卡與單日異常跳動。',{total:rows.length,up:up.length,down:down.length,min:esc(meta.minAmount||5)})}${bigNote}</p>`+
      `<p>${esc(noteText)}</p>`);
  }
  root.priceMoversShared={plainName,request,card,image,info,rgbLetter,head};
  // 行情頁由上往下出現：上一塊還在讀，下面的先不顯示（look-v2.css），變長變短都不會把看得到的內容推走。
  // 滿 8 秒（頁面捲得動時再等使用者往下捲）或按了跳轉鈕就放行：同一刻把這塊換成精簡的重試訊息（section.late），之後高度不變，不會推動下面的。
  const settle=section=>{clearTimeout(section.holdTimer);if(section.release)root.removeEventListener?.('scroll',section.release);section.release=null;section.late=false;section.classList.remove('is-loading')};
  const hold=(section,title,retry)=>{
    settle(section);section.classList.add('is-loading');
    const release=section.release=()=>{
      if(root.document?.body?.dataset?.view!=='market'||!section.classList.contains('is-loading'))return;
      settle(section);section.late=true;
      section.innerHTML=`${title?`<div class="title"><div><h2>${title}</h2></div></div>`:''}<div class="trend-empty" role="status"><b>${t('這一區讀得比較久')}</b><p class="meta">${t('不影響其他資料，可稍後再試。')}</p><button type="button" class="rails-retry">${t('重試')}</button></div>`;
      // 資料已經到了就直接用，還沒到就重新請求
      section.querySelector('.rails-retry').addEventListener('click',()=>{const ready=section.late==='ready';section.innerHTML='';retry(ready)},{once:true});
    };
    section.holdTimer=setTimeout(()=>{if(!root.scrollY&&root.document?.documentElement?.scrollHeight>root.innerHeight)root.addEventListener('scroll',release,{passive:true});else release()},8000);
  };
  // 回應到了能不能畫：重試後舊請求的回應不算；已經放行的，只有還在畫面下方才換上；其他位置會推動看得到的內容（在上方也算，補捲動位置 CLS 照算），留著等使用者按重試或跳回來。
  const due=(section,asked,ok)=>{
    if(section.asked!==asked)return false;
    if(!section.late)return true;
    if(!ok)return false;
    section.late='ready';
    return section.getBoundingClientRect().top>=root.innerHeight;
  };
  root.marketHold={hold,settle,due};
  // 重試後把焦點帶回來；使用者已經移到別處就不搶
  const refocus=target=>{const at=root.document?.activeElement;if(!at||at===root.document.body)target?.focus?.({preventScroll:true})};
  const retryMovers=section=>ready=>{if(!ready)pending=null;section.late=false;root.renderPriceMovers(section).then(()=>refocus(section))};
  root.renderPriceMovers=section=>{
    section.hidden=false;section.classList.add('price-movers');
    // 看有沒有真的榜單，不看是不是空的：遊々亭的舊榜會先寫進來
    if(!section.late&&!section.innerHTML.includes('movers-cols')){
      hold(section,'',retryMovers(section));
      section.innerHTML=`<div class="trend-empty" role="status"><b>${t('正在讀取參考價漲跌資料…')}</b></div>`;
    }
    const asked=section.asked=request();
    return asked.then(body=>{
      if(!due(section,asked,!body?.failed))return;
      const up=body?.data?.up||[],down=body?.data?.down||[],meta=body?.meta||{};
      settle(section);
      if(body?.failed){
        // 讀取失敗不要畫成「沒有資料」（體檢 HCI-05）
        section.innerHTML=`<div class="trend-empty" role="status"><b>${t('暫時讀不到參考價漲跌資料')}</b><p class="meta">${t('可能是網路或伺服器暫時有問題。')}</p><button type="button" class="rails-retry">${t('重試')}</button></div>`;
        section.querySelector('.rails-retry').addEventListener('click',()=>{section.innerHTML='';root.renderPriceMovers(section).then(()=>refocus(section))},{once:true});
        return;
      }
      if(!up.length&&!down.length){
        pending=null;
        section.innerHTML=`<div class="trend-empty"><b>${t('目前沒有近期的參考價漲跌資料')}</b><p class="meta">${t('待累積前後兩次 Cardmarket 價格快照後會自動列出。')}</p></div>`;
        return;
      }
      // 標題下只留一句「不是成交價」；其餘都收進 ⓘ。
      const info=root.priceMoversShared.info(up,down,meta);
      section.innerHTML=`<div class="title"><div><h2>${t('近 {days} 天參考價漲跌（寶可夢）',{days:esc(meta.windowDays||14)})}</h2><div class="title-note"><span class="meta">${t('歐洲平台參考價，不是成交價')}</span>${info}</div></div></div>`+
        `<div class="movers-cols">${rail(up,true,t('漲幅榜'),meta.windowDays||14)}${rail(down,false,t('跌幅榜'),meta.windowDays||14)}</div>`;
    });
  };

  // 行情頁的鞋店行情排行（ADR 0068；漲跌和價差用成交價）：/api/snkrdunk-prices?rank=1 是站長電腦每天算好的名次，這裡只切換和排版。
  const yen=v=>`¥${Number(v).toLocaleString('en-US')}`,gradeName=g=>g==='a'?t('A 品'):'PSA10';
  const shopKinds=()=>({
    up:{label:t('漲最多'),value:r=>r.pct,big:r=>`▲ +${r.pct.toFixed(1)}%`,tone:'cr-up',small:r=>`${gradeName(r.grade)} ${yen(r.from)} → ${yen(r.to)}`},
    down:{label:t('跌最多'),value:r=>-r.pct,big:r=>`▼ −${Math.abs(r.pct).toFixed(1)}%`,tone:'cr-down',small:r=>`${gradeName(r.grade)} ${yen(r.from)} → ${yen(r.to)}`},
    ratio:{label:t('PSA10 價差'),value:r=>r.times,big:r=>t('{n} 倍',{n:r.times.toFixed(1)}),small:r=>`${gradeName('a')} ${yen(r.soldA)} / PSA10 ${yen(r.soldPsa10)}`},
    hot:{label:t('賣最快'),value:r=>r.m/r.w,big:r=>r.w<30?t('{w} 天 {n}+ 筆',{w:r.w,n:r.m}):t('30 天 {n} 筆',{n:r.m}),small:r=>`${gradeName(r.grade)} ${yen(r.to)}`},
    high:{label:t('開價最高'),value:r=>Math.max(r.a||0,r.psa10||0),big:r=>yen(Math.max(r.a||0,r.psa10||0)),small:r=>gradeName((r.psa10||0)>=(r.a||0)?'psa10':'a')}
  });
  const shopGames=()=>({pokemon:t('寶可夢'),onepiece:t('航海王'),yugioh:t('遊戲王'),'dragonball-fw':t('七龍珠超'),'union-arena':'UNION ARENA','weiss-schwarz':t('黑白雙翼')});
  // 漲跌和賣最快一列是一張卡的一種等級，可以再依等級、價位篩選；另外兩種排行沒有這兩項。
  const SHOP_BANDS={all:[0,Infinity],low:[0,10000],mid:[10000,50000],top:[50000,Infinity]};
  // 純函式：選一個遊戲或全部，依這種排行由高到低取前 10 名。
  function shopRows(games,game,kind,limit=10,{grade='all',band='all'}={}){
    const value=shopKinds()[kind].value,[from,to]=SHOP_BANDS[band];
    return Object.entries(games||{}).filter(([id])=>game==='all'||id===game).flatMap(([id,lists])=>(lists?.[kind]||[]).map(row=>({...row,game:id}))).filter(row=>!row.grade||(grade==='all'||row.grade===grade)&&row.to>=from&&row.to<to).sort((x,y)=>value(y)-value(x)).slice(0,limit);
  }
  let shopPending=null,shopPick={kind:'',game:'all',grade:'all',band:'all'};
  const shopHead=note=>`<div class="title"><div><h2>${t('鞋店行情排行')}</h2><span class="meta">${note}</span></div></div>`;
  function drawShopRank(section,data){
    const left=['kind','game'].map(key=>section.querySelector(`.shop-rank-${key}`)?.scrollLeft||0);
    const kinds=shopKinds(),names=shopGames(),games=data.games;
    if(!shopPick.kind)shopPick.kind=Object.keys(kinds).find(kind=>shopRows(games,'all',kind).length>=3)||'high';
    const rows=shopRows(games,shopPick.game,shopPick.kind,10,shopPick),kind=kinds[shopPick.kind];
    const date=esc(data.collectedAt),note=shopPick.kind==='high'?t('SNKRDUNK 賣家最低開價，不是成交價；{date} 收集。',{date}):shopPick.kind==='ratio'?t('依 SNKRDUNK 成交算出的行情估值，兩種等級都估得出來才列；{date} 收集。',{date}):shopPick.kind==='hot'?t('依 SNKRDUNK 每天平均成交筆數排序；來源最多只給 20 筆，標「+」的可能更多；{date} 收集。',{date}):t('SNKRDUNK 成交中位數，近 14 天和 28～59 天前比，兩段都要有 4 筆以上，只列差 10% 以上的。這是已經發生的變動，不是預測；{date} 收集。',{date});
    const seg=(key,label,options)=>`<div class="seg-group slide-row shop-rank-${key}" role="group" aria-label="${esc(label)}">${options.map(([id,text])=>`<button type="button" data-shop-${key}="${esc(id)}" aria-pressed="${shopPick[key]===id}">${esc(text)}</button>`).join('')}</div>`;
    const pick=(key,label,options)=>`<label>${esc(label)}<select data-shop-pick="${key}">${options.map(([id,text])=>`<option value="${id}"${shopPick[key]===id?' selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
    const item=(row,i)=>`<li><a class="shop-rank-row" href="${esc(root.cardHref?.(row.game,row.id))}" data-do="openCard" data-arg="${esc(row.id)}"${row.game==='yugioh'?` data-number="${esc(row.no)}"`:''}><span class="shop-rank-no">${i+1}</span><span class="shop-rank-thumb">${image(row.image,'')}</span>`+
      `<span class="shop-rank-name"><b>${esc(ln(row)||plainName(row.nameZh)||row.nameJa||row.no)}</b><small>${esc([shopPick.game==='all'?names[row.game]:'',row.no].filter(Boolean).join(' · '))}</small></span>`+
      `<span class="shop-rank-value"><b class="${kind.tone||''}">${esc(kind.big(row))}</b><small>${esc(kind.small(row))}</small></span></a></li>`;
    section.innerHTML=shopHead(note)+
      `<div class="shop-rank-tools">${seg('kind',t('排行方式'),Object.entries(kinds).map(([id,k])=>[id,k.label]))}${seg('game',t('遊戲'),[['all',t('全部')],...Object.keys(names).filter(id=>games[id]).map(id=>[id,names[id]])])}${kind===kinds.ratio||kind===kinds.high?'':`<div class="shop-rank-filters">${pick('grade',t('等級'),[['all',t('全部')],['a',t('A 品')],['psa10','PSA10']])}${pick('band',t('價位'),[['all',t('全部')],['low',t('¥10,000 以下')],['mid','¥10,000～50,000'],['top',t('¥50,000 以上')]])}</div>`}</div>`+
      (rows.length?`<ol class="shop-rank">${rows.map(item).join('')}</ol>`:`<div class="trend-empty" role="status"><b>${t('這個排行目前沒有卡')}</b>${shopPick.kind==='high'?'':`<p class="meta">${t('成交筆數不夠的卡不列入，資料會每天累積。')}</p>`}</div>`);
    // 重畫後留在剛才滑到的位置
    ['kind','game'].forEach((key,i)=>{const row=section.querySelector(`.shop-rank-${key}`);if(row)row.scrollLeft=left[i]});root.slideHints?.();
    section.querySelectorAll('[data-shop-kind],[data-shop-game]').forEach(button=>button.addEventListener('click',()=>{
      const key=button.dataset.shopKind?'kind':'game';shopPick[key]=button.dataset.shopKind||button.dataset.shopGame;
      drawShopRank(section,data);section.querySelector(`[data-shop-${key}][aria-pressed="true"]`)?.focus();
    }));
    section.querySelectorAll('[data-shop-pick]').forEach(select=>select.addEventListener('change',()=>{
      shopPick[select.dataset.shopPick]=select.value;drawShopRank(section,data);section.querySelector(`[data-shop-pick="${select.dataset.shopPick}"]`)?.focus();
    }));
  }
  const west=root.document?.getElementById?.('trendsSection');
  root.renderShopRank=()=>{
    const section=root.document?.getElementById('shopRankSection');if(!section)return;
    if(root.document.body?.dataset?.view!=='market'){section.hidden=true;return}
    // 目錄回來會再畫一次頁面：失敗訊息留著等人按重試，不自己變回讀取中；離開行情頁再回來才重抓
    if(!section.hidden&&section.querySelector('.rails-retry'))return;
    section.hidden=false;if(west?.classList?.contains('is-loading')&&!west.holdTimer)hold(west,'',retryMovers(west));
    if(!section.innerHTML||!shopPending||section.late){hold(section,t('鞋店行情排行'),ready=>{if(!ready)shopPending=null;root.renderShopRank().then(()=>refocus(section))});section.innerHTML=shopHead(t('讀取中…'))}
    shopPending=shopPending||fetch('/api/snkrdunk-prices?rank=1').then(r=>r.ok?r.json():Promise.reject(new Error(String(r.status)))).then(body=>({data:body.data})).catch(()=>({failed:true}));
    const asked=section.asked=shopPending;
    return asked.then(({data,failed})=>{
      if(!section.late&&!section.classList.contains('is-loading')||!due(section,asked,data))return;
      settle(section);
      if(data)return drawShopRank(section,data);
      shopPending=null;
      section.innerHTML=shopHead('')+`<div class="trend-empty" role="status"><b>${failed?t('暫時讀不到日本鞋店行情'):t('目前沒有日本鞋店行情')}</b><p class="meta">${t('不影響其他資料，可稍後再試。')}</p><button type="button" class="rails-retry">${t('重試')}</button></div>`;
      section.querySelector('.rails-retry').addEventListener('click',()=>{section.innerHTML='';root.renderShopRank().then(()=>refocus(section))},{once:true});
    });
  };
  // 標題旁的切換：跳到對應區塊，亮起的是目前看到的那一區。兩種行情各自標來源，不混在一起。
  const jumps=[...root.document?.querySelectorAll?.('[data-market-jump]')||[]];
  jumps.forEach(button=>button.addEventListener('click',()=>{const target=root.document.getElementById(button.dataset.marketJump);jumps.forEach(other=>other.setAttribute('aria-pressed',String(other===button)));/* 還在等上一塊就先放行，才跳得到 */if(target===west)root.document.getElementById('shopRankSection')?.release?.();/* 晚到的資料已經在手上：按了就換上 */if(target.late==='ready')target.querySelector('.rails-retry')?.click();(root.scrollToTarget||root.scrollBelowHeader)(target);target.focus({preventScroll:true})}));
  if(jumps.length&&west&&typeof IntersectionObserver==='function')new IntersectionObserver(([entry])=>{
    const on=entry.boundingClientRect.height>0&&entry.boundingClientRect.top<root.innerHeight/2;
    jumps.forEach(button=>button.setAttribute('aria-pressed',String((button.dataset.marketJump===west.id)===on)));
  },{rootMargin:'0px 0px -50% 0px'}).observe(west);
  root.ShopRank={shopRows};
  root.renderShopRank();
})(window);
