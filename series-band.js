// Game-page series band, in the shape of trade.kapaipai.tw/trade: a region switch, a text tab row
// (全部系列 / 最近瀏覽 / product categories / eras) and a rail of square tiles. Only the layout is borrowed. Series tiles
// are the catalog's own series (each opens its card table); product tiles are the 商品圖鑑 products, which this band
// replaces. Each IP is browsed one region at a time (JP first, per the data priority); a tile without an image shows
// its code or name on the IP colour instead of an empty placeholder.
(function(){
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  // A search adds a first tab with the series and products whose names match (the server's expanded terms, e.g. 30th / 30周年),
  // so box and series pages are found even when no card name matches.
  let bandSearch=null,searchSummary={here:0,others:[],label:''};
  const fold=value=>String(value||'').toLowerCase().normalize('NFKC').replace(/[\s・·._:：'’"\-<>\[\]「」｜|]/g,'');
  const filterNeedles=raw=>{const base=fold(raw);if(!base)return[];const m=base.match(/^(\d{1,2})(?:th|周年|週年|周年記念|週年紀念|thanniversary|thcelebration)$/);return m?[...new Set([base,`${m[1]}th`,`${m[1]}周年`,`${m[1]}週年`])]:[base]};
  const bandTab={},recentKey='cardscope-band-recent',regionOrder=['JP','TW','US','ASIA','KR','CN'];
  // 航海王的台灣官方站賣的是日文印刷的卡（亞洲發行），不是繁中版
  const regionLabel=r=>({JP:t('日版'),TW:t('台版'),US:t('美版'),CN:t('陸版'),KR:t('韓版'),ASIA:t('亞洲英文版')})[r],regionText=(r,g=game)=>r==='TW'&&g==='onepiece'?t('亞洲日文版'):regionLabel(r);
  const bucketText=label=>({'MEGA 系列':t('MEGA 系列'),'朱／紫系列':t('朱／紫系列'),'劍／盾系列':t('劍／盾系列'),'太陽／月亮系列':t('太陽／月亮系列'),'XY 系列':t('XY 系列'),'BW 系列':t('BW 系列'),'LEGEND 系列':t('LEGEND 系列'),'DP 系列':t('DP 系列'),'ADV／PCG 系列':t('ADV／PCG 系列'),'經典系列':t('經典系列'),'待確認系列':t('待確認系列'),'牌組':t('牌組'),'其他系列':t('其他系列'),'起始牌組':t('起始牌組'),'補充包／特典':t('補充包／特典'),'補充包':t('補充包'),'推廣卡':t('推廣卡'),'特別補充包':t('特別補充包'),'特別商品／推廣卡':t('特別商品／推廣卡')})[label]||label;
  const gameDisplayName=id=>{const n=(window.CARD_GAMES||[]).find(choice=>choice.id===id)?.name||'';return n?t(n):''};
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const FRANCHISE_SYSTEMS=['weiss-schwarz','union-arena'];
  const FRANCHISE_LABELS={
    frieren:t('葬送的芙莉蓮'),
    'spy-family':t('間諜家家酒'),
    'oshi-no-ko':t('我推的孩子'),
    'bocchi-the-rock':t('孤獨搖滾'),
    'attack-on-titan':t('進擊的巨人'),
    'cho-kaguya-hime':t('超時空輝夜姬'),
    'jujutsu-kaisen':t('咒術迴戰'),
    'hunter-x-hunter':t('HUNTER×HUNTER 獵人'),
    'demon-slayer':t('鬼滅之刃'),
    'sword-art-online':t('刀劍神域'),
    bleach:t('BLEACH 死神'),
    'code-geass':t('Code Geass 反叛的魯路修'),
    'my-hero-academia':t('我的英雄學院'),
    'uma-musume':t('賽馬娘')
  };
  const FALLBACK_FRANCHISES=[
    {gameId:'weiss-schwarz',id:'frieren',nameZh:'葬送的芙莉蓮',nameOriginal:'葬送のフリーレン',query:'芙莉蓮'},
    {gameId:'weiss-schwarz',id:'spy-family',nameZh:'間諜家家酒',nameOriginal:'SPY×FAMILY',query:'間諜家家酒'},
    {gameId:'weiss-schwarz',id:'oshi-no-ko',nameZh:'我推的孩子',nameOriginal:'【推しの子】',query:'我推的孩子'},
    {gameId:'weiss-schwarz',id:'bocchi-the-rock',nameZh:'孤獨搖滾',nameOriginal:'ぼっち・ざ・ろっく！',query:'孤獨搖滾'},
    {gameId:'weiss-schwarz',id:'attack-on-titan',nameZh:'進擊的巨人',nameOriginal:'進撃の巨人',query:'進擊的巨人'},
    {gameId:'weiss-schwarz',id:'cho-kaguya-hime',nameZh:'超時空輝夜姬',nameOriginal:'超かぐや姫！',query:'超時空輝夜姬'},
    {gameId:'union-arena',id:'jujutsu-kaisen',nameZh:'咒術迴戰',nameOriginal:'呪術廻戦',query:'呪術廻戦'},
    {gameId:'union-arena',id:'hunter-x-hunter',nameZh:'HUNTER×HUNTER 獵人',nameOriginal:'HUNTER×HUNTER',query:'HUNTER×HUNTER'},
    {gameId:'union-arena',id:'demon-slayer',nameZh:'鬼滅之刃',nameOriginal:'鬼滅の刃',query:'鬼滅の刃'},
    {gameId:'union-arena',id:'sword-art-online',nameZh:'刀劍神域',nameOriginal:'ソードアート・オンライン',query:'ソードアート'},
    {gameId:'union-arena',id:'bleach',nameZh:'BLEACH 死神',nameOriginal:'BLEACH 千年血戦篇',query:'BLEACH'},
    {gameId:'union-arena',id:'code-geass',nameZh:'Code Geass 反叛的魯路修',nameOriginal:'コードギアス 反逆のルルーシュ',query:'コードギアス'},
    {gameId:'union-arena',id:'my-hero-academia',nameZh:'我的英雄學院',nameOriginal:'僕のヒーローアカデミア',query:'僕のヒーローアカデミア'},
    {gameId:'union-arena',id:'uma-musume',nameZh:'賽馬娘',nameOriginal:'ウマ娘 プリティーダービー',query:'ウマ娘'}
  ];
  const franchiseLabel=item=>FRANCHISE_LABELS[item.id]||item.nameZh||item.nameOriginal||item.id;
  // 首頁作品圖卡的封面：每部作品挑一張最高稀有度的官方卡圖（2026-12-19 從 /api/search 挑出）。
  // shortcut: 手動清單，新增作品時沒有封面就只顯示作品名；作品多了再改成從 API 自動挑。
  const WS_IMG='https://ws-tcg.com/wordpress/wp-content/images/cardlist/',UA_IMG='https://www.unionarena-tcg.com/jp/images/cardlist/card/';
  const FRANCHISE_COVERS={
    frieren:WS_IMG+'s/sfn_s128/sfn_s128_002sec.png','spy-family':WS_IMG+'s/spy_s106/spy_s106_028sec.png',
    'oshi-no-ko':WS_IMG+'o/osk_s121/osk_s121_030ex.png','bocchi-the-rock':WS_IMG+'b/btr_w107/btr_w107_027s.png',
    'attack-on-titan':WS_IMG+'a/aot_s35/aot_s35_056sr.png','cho-kaguya-hime':WS_IMG+'c/cpk_we53/cpk_we53_25ssp.png',
    'jujutsu-kaisen':UA_IMG+'EX04BT_JJK-3-AP01.png','hunter-x-hunter':UA_IMG+'EX01BT_HTR-2-AP01.png',
    'demon-slayer':UA_IMG+'EX05BT_KMY-3-AP01.png','sword-art-online':UA_IMG+'UAPR_SAO-P-001.png',
    bleach:UA_IMG+'EX07BT_BLC-2-AP01.png','code-geass':UA_IMG+'EX02BT_CGH-2-AP01.png',
    'my-hero-academia':UA_IMG+'EX06BT_MHA-2-AP01.png','uma-musume':UA_IMG+'UA59BT_UPD-1-AP01.png'
  };
  function franchiseEntries(targetGame='all'){
    const ids=targetGame==='all'?FRANCHISE_SYSTEMS:[targetGame];
    const systems=Array.isArray(window.CARD_SCOPE_TAXONOMY?.systems)?window.CARD_SCOPE_TAXONOMY.systems:[];
    const out=[];
    for(const sysId of ids){
      const sys=systems.find(s=>s?.id===sysId);
      const list=(sys?.franchises||[]).filter(item=>item&&item.status!=='planned'&&item.query);
      const source=list.length?list:FALLBACK_FRANCHISES.filter(item=>item.gameId===sysId);
      for(const item of source)out.push({gameId:sysId,id:item.id,label:franchiseLabel(item),original:item.nameOriginal||'',query:item.query});
    }
    return out;
  }
  function franchiseChipsHtml(entries,activeQuery=''){
    if(!entries.length)return'';
    return`<span class="franchise-shortcuts-label">${esc(t('熱門作品快選'))}</span><div class="franchise-shortcuts-list">${entries.map(item=>{
      const on=Boolean(activeQuery)&&activeQuery===item.query;
      return`<button type="button" class="franchise-chip${on?' on':''}" data-franchise-game="${esc(item.gameId)}" data-franchise-query="${esc(item.query)}" aria-pressed="${on}" title="${esc(item.original||item.label)}">${esc(item.label)}</button>`;
    }).join('')}</div>`;
  }
  function renderHomeFranchises(){
    const host=document.getElementById('homeFranchises'),fold=document.getElementById('homeFranchisesFold');if(!host)return;
    const entries=game==='all'?franchiseEntries('all'):[];
    host.hidden=!entries.length;
    if(fold)fold.hidden=!entries.length;
    host.innerHTML=entries.length?franchiseCardsHtml(entries):'';window.loadWhenNear?.(host,'0px','0px');/* 封面是官方原檔，合計約 1 MB：手機第一屏看不到，捲到才載 */
  }
  // 首頁版：可左右滑的作品圖卡（站長 12-19：摺疊框裡的文字膠囊不會想點）；按鈕屬性和膠囊相同，共用同一個點擊處理
  function franchiseCardsHtml(entries){
    return`<div class="franchise-shortcuts-list works-rail">${entries.map(item=>{
      const raw=FRANCHISE_COVERS[item.id],cover=raw&&typeof displayImageUrl==='function'?displayImageUrl(raw):raw;
      return`<button type="button" class="franchise-chip work-card" data-franchise-game="${esc(item.gameId)}" data-franchise-query="${esc(item.query)}" aria-pressed="false" title="${esc(item.original||item.label)}"><span class="work-cover">${cover?`<img data-src="${esc(cover)}" alt="" decoding="async" fetchpriority="low" data-img-error="remove">`:''}</span><span class="work-name">${esc(item.label)}</span></button>`;
    }).join('')}</div>`;
  }
  async function openFranchiseShortcut(gameId,query){
    const targetGame=String(gameId||'').trim(),q=String(query||'').trim();
    if(!targetGame)return;
    if(game!==targetGame){
      if(q){bandFilter[targetGame]=q;bandShown[targetGame]=SHOW_STEP}
      await window.choose?.(targetGame);
      if(q)window.searchFor?.(q);
      return;
    }
    if(q){
      const same=bandFilter[targetGame]===q;
      bandFilter[targetGame]=same?'':q;
      bandShown[targetGame]=SHOW_STEP;
      render();
      if(!same)window.searchFor?.(q);
    }
  }
  // 分頁列的鍵盤（體檢 HCI-03）：左右鍵循環、Home／End 到頭尾，回傳要切過去的分頁；其他鍵回 null。只有選中的分頁在 Tab 順序裡（roving tabindex）。
  const tabKey=(event,selector)=>{
    const tabs=[...event.currentTarget.querySelectorAll(selector)],i=tabs.indexOf(event.target.closest?.(selector)),n=tabs.length,k=event.key;
    const j=i<0?-1:k==='ArrowRight'?(i+1)%n:k==='ArrowLeft'?(i+n-1)%n:k==='Home'?0:k==='End'?n-1:-1;
    if(j<0)return null;event.preventDefault();return tabs[j];
  };
  // 發售日以台灣日期為準：UTC 在台灣 00:00–08:00 還是前一天，會把當天發售的系列標成即將發售。
  const taipeiDate=(()=>{const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei'});return(daysAgo=0)=>day.format(Date.now()-daysAgo*864e5)})();window.taipeiDate=taipeiDate;
  const today=()=>taipeiDate();
  const regionSelect=()=>document.getElementById('browseRegion');
  function recent(){try{return JSON.parse(localStorage.getItem(recentKey)||'[]')}catch{return[]}}
  function remember(id){try{localStorage.setItem(recentKey,JSON.stringify([id,...recent().filter(x=>x!==id)].slice(0,12)))}catch{}}
  // A region is offered when it has a real catalog behind it (3+ series or products), or when it is the only one.
  function regionsFor(g,keep=()=>true){
    const counts={};for(const item of [...(C.series||[]),...(P||[])])if(item.game===g&&item.region&&keep(item))counts[item.region]=(counts[item.region]||0)+1;
    const present=regionOrder.filter(region=>counts[region]),offered=present.filter(region=>counts[region]>=3);
    return offered.length?offered:present;
  }
  // 遊戲王日版還不能收藏：遊戲頁先開美版，首頁最新系列也不列日版，要看日版就用版本選單切換。日版可以收藏後，這裡改成 true 就會先顯示日版。
  const YGO_JP_FIRST=false;
  const heldBack=item=>!YGO_JP_FIRST&&/^yugioh-jp-/.test(item.id);
  let jpPicked=false;// 使用者自己切到（或網址指定）日版；換到別的遊戲就重新算
  // Keep the browse region on one of this IP's regions; set silently so the card load that follows uses it.
  function ensureRegion(){
    if(game!=='yugioh')jpPicked=false;
    const select=regionSelect(),regions=regionsFor(game);if(!select||!regions.length)return regions;
    const first=regionsFor(game,item=>!heldBack(item)),entry=window.cardscopeEntry;
    if(game==='yugioh'&&select.value==='JP'&&(browse.all||entry?.all||/^yugioh-jp-/.test(browse.seriesId||entry?.series||'')))jpPicked=true;
    if(!regions.includes(select.value)||!jpPicked&&first.length&&!first.includes(select.value))select.value=first[0]||regions[0];
    return regions;
  }
  const label=item=>String(item.label).replace(/／.*$/,'');
  const productName=item=>{
    const translated=item.nameZh&&!['unofficial','category-only'].includes(item.metadata?.translationStatus);
    return String(translated?item.nameZh:(item.nameJa||item.name||item.nameEn||item.nameZh||t('名稱待補')))
      .replace(/^官方尚未有中文名稱｜/,'').replace(/^(補充包|擴充包|原盒)[｜ 　]*/,'').replace(/^「(.*)」$/,'$1');
  };
  const seriesName=item=>String(item.nameZh||item.nameJa||item.nameEn||item.officialCode||t('名稱待補')).replace(/^.*?系列｜/,'');
  // Newest first. Series without a release date (most 台版 rows) fall back to era, newest era first, then code descending.
  const eraOrder=['MEGA 系列','朱／紫系列','劍／盾系列','太陽／月亮系列','XY 系列','BW 系列','LEGEND 系列','DP 系列','ADV／PCG 系列','經典系列'];
  const eraRank=item=>{if(item.game!=='pokemon')return 0;const rank=eraOrder.indexOf(pokemonEra(item));return rank<0?eraOrder.length:rank};
  function byDate(list){return [...list].sort((a,b)=>compare(a,b))}
  // 只用於排序：台版等沒有發售日的系列借用日版同代號系列的日期，不會沉到列表最後；畫面上仍顯示自己的日期（待補）
  const sortDates=new WeakMap();
  // 日版日期晚於今天（未上市）就不借用，免得即將發售的系列排到最前；只在第一次算時比對，排序時不重算 Intl
  const sortDate=item=>{if(item.releaseDate)return item.releaseDate;if(!sortDates.has(item)){const borrowed=item.region!=='JP'?sameSeries(item,'JP')?.releaseDate||'':'';sortDates.set(item,borrowed>today()?'':borrowed)}return sortDates.get(item)};
  const compare=(a,b)=>String(sortDate(b)).localeCompare(String(sortDate(a)))||eraRank(a)-eraRank(b)||String(b.officialCode||'').localeCompare(String(a.officialCode||''),undefined,{numeric:true});
  // Pokémon eras already come newest first; other IPs' groups are often undated, so order them by their newest series.
  function orderBuckets(buckets){return game==='pokemon'?buckets:[...buckets].sort((a,b)=>compare(byDate(a.items)[0],byDate(b.items)[0]))}
  // A series has no picture of its own, so it borrows the box art of the sealed product linked to it (same region).
  const BOOSTER_TYPE=/パック|擴充包|補充包|booster/i;
  // 日版官網商品圖常是好幾 MB 的原圖（最大 39MB），縮圖只有幾十像素：經 Cloudflare 縮成 320 寬。只用一種寬度，每張圖每月只算一次免費額度（5,000）；縮圖失敗時 ui-actions 改回原圖。
  const thumb=url=>/^https:\/\/www\.pokemon-card\.com\//.test(url||'')?`/cdn-cgi/image/width=320,fit=scale-down,format=auto/${url}`:url;
  // 同一盒裝出兩、三副牌，官網把每副牌列成一個系列；商品只能連一個系列，所以兄弟系列借用同一盒的封面。
  const SHARED_BOX=(()=>{const map={},box={aec76a24550912ba:['dpt2-se','dpt2-sg'],'171ab79274358483':['dpt3-sg','dpt3-sl'],'351a13a99dec2ea4':['el','em'],'83338a59a21bf012':['bgsv','bgst'],'9c9f3c8bdb18852b':['dpt-epd','dpt-epg','dpt-epp'],'11f78c52569daf90':['dpt-gbhi','dpt-gbna','dpt-gbpi','dpt-gbpo'],'83f8f5d111f6ce85':['hsm','hsp','hst'],'0de0baf17185a1f1':['hszm','hszp','hszt']};for(const [hash,codes] of Object.entries(box))for(const code of codes)map[`pokemon-official-ja-${code}`]=`pokemon-jp-product-${hash}`;return map})();
  function cover(item){
    if(item.imageUrl)return item.imageUrl;
    // Prefer the booster box over a deck, and either over sleeves or playmats that share the series link.
    // 卡冊組、禮盒也算密封商品；類型是補充包的才是這一彈的封面（151 曾被卡冊組搶走）。
    const rank=row=>BOOSTER_TYPE.test(String(row.productType||''))?0:productMatchesCategory(row,'sealed')?1:productMatchesCategory(row,'decks')?2:3;
    return (P||[]).filter(row=>row.seriesId===item.id&&row.imageUrl&&row.imageKind==='sealed-product').sort((a,b)=>rank(a)-rank(b))[0]?.imageUrl
      ||(SHARED_BOX[item.id]&&(P||[]).find(row=>row.id===SHARED_BOX[item.id])?.imageUrl)||null;
  }
  function tile(kind,item,extra=''){
    const imageUrl=kind==='series'?cover(item):item.imageUrl,name=kind==='product'?productName(item):seriesName(item),code=item.officialCode||'',upcoming=item.releaseDate&&item.releaseDate>today(),fresh=!upcoming&&item.releaseDate&&item.releaseDate>=recentSince();
    // 官方站（pokemon-card.com、onepiece-cardgame.com）偶爾單次載入失敗：先隔 1.5 秒重試一次，仍失敗才改成代碼磚。
    const art=imageUrl?`<img data-src="${esc(thumb(imageUrl))}" alt="" loading="lazy" data-img-error="retry-type">`:'';
    const sub=(extra?extra+' · ':'')+(code||(kind==='product'?item.productSubtype||item.productType||item.releaseDate||'':t('代碼待補')));
    return`<${kind==='series'?`a href="${esc(window.seriesHref?.(item.game,item.id,item.region))}"`:'button type="button"'} class="band-tile" data-kind="${kind}" data-id="${esc(item.id)}" data-game="${esc(item.game)}" title="${esc([name,code,item.releaseDate].filter(Boolean).join('・'))}">`
      +`<span class="band-tile-art${art?'':code?' is-type':' is-type is-text'}" data-code="${esc(code||name)}">${art}${upcoming?`<span class="band-tile-flag">${t('即將發售')}</span>`:fresh?'<span class="band-tile-flag is-new">NEW</span>':''}</span>`
      +`<b class="band-tile-name">${esc(name)}</b><span class="band-tile-code">${esc(sub)}</span></${kind==='series'?'a':'button'}>`;
  }
  // 首頁最新系列卡片：系列圖＋最多 3 張大獎縮圖，下面固定四列文字（類別與代號／標題兩行／原名／小資訊），同一排的文字列等高對齊。
  // 名稱與小資訊的規則在 series-card.js；縮圖來自 /api/series-hits（只有寶可夢、航海王、黑白雙翼、UNION ARENA 有大獎規則），沒有資料就只放系列圖。
  let hitSets=[],hitsAsked=false;
  function loadHits(){
    if(hitsAsked||typeof fetch!=='function')return;hitsAsked=true;
    fetch('/api/series-hits').then(response=>response.ok?response.json():null).then(body=>{const sets=body?.data?.sets||body?.sets;if(Array.isArray(sets)&&sets.length){hitSets=sets;renderHome()}}).catch(()=>{});
  }
  function homeCard(item,extra){
    const SC=window.homeSeriesCard,{title,original}=SC.names(item),code=item.officialCode||'',hits=SC.hitsOf(SC.setFor(item,hitSets)),imageUrl=cover(item),
      upcoming=item.releaseDate&&item.releaseDate>today(),fresh=!upcoming&&item.releaseDate&&item.releaseDate>=recentSince(),facts=SC.facts(item,hits,today()),
      show=typeof displayImageUrl==='function'?displayImageUrl:String;
    const art=imageUrl?`<img data-src="${esc(thumb(imageUrl))}" alt="" loading="lazy" data-img-error="retry-type">`:'';
    const thumbs=hits.length?`<span class="band-card-hits" aria-hidden="true">${hits.map(hit=>`<span class="band-card-hit"><img data-src="${esc(show(hit.imageUrl))}" alt="" loading="lazy" data-img-error="remove"></span>`).join('')}</span>`:'';
    return`<a href="${esc(window.seriesHref?.(item.game,item.id,item.region))}" class="band-tile band-card" data-kind="series" data-id="${esc(item.id)}" data-game="${esc(item.game)}" title="${esc([title,original,code,item.releaseDate].filter(Boolean).join('・'))}">`
      +`<span class="band-card-visual"><span class="band-tile-art${art?'':code?' is-type':' is-type is-text'}" data-code="${esc(code||title)}">${art}${upcoming?`<span class="band-tile-flag">${t('即將發售')}</span>`:fresh?'<span class="band-tile-flag is-new">NEW</span>':''}</span>${thumbs}</span>`
      +`<span class="band-tile-code">${esc([extra,code].filter(Boolean).join(' · '))}</span><b class="band-tile-name">${esc(title)}</b><span class="band-card-orig">${esc(original)}</span><span class="band-card-facts">${esc(facts.join(' · '))}</span></a>`;
  }
  // 橫列左右的翻頁鈕：一次捲約八成寬，捲到頭的那側停用；沒有溢出時兩顆都隱藏（觸控裝置用 CSS 隱藏，照常手滑）。
  function railNav(rail){
    if(!rail)return;
    let wrap=rail.parentElement;
    if(!wrap.classList.contains('rail-wrap')){
      wrap=document.createElement('div');wrap.className='rail-wrap';rail.before(wrap);wrap.append(rail);
      for(const dir of[-1,1]){
        const button=document.createElement('button');button.type='button';button.className=`rail-nav ${dir<0?'is-prev':'is-next'}`;
        button.setAttribute('aria-label',dir<0?t('往左看更多系列'):t('往右看更多系列'));
        button.tabIndex=-1;// 鍵盤使用者直接在磚之間 Tab，磚會自動捲入視野
        button.innerHTML=`<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${dir<0?'M15 5l-7 7 7 7':'M9 5l7 7-7 7'}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        button.onclick=event=>{event.stopPropagation();rail.scrollBy({left:dir*Math.max(200,rail.clientWidth*.8),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})};
        wrap.append(button);
      }
      rail.addEventListener('scroll',()=>railSync(rail),{passive:true});
      if(typeof ResizeObserver==='function')new ResizeObserver(()=>railSync(rail)).observe(rail);
    }
    railSync(rail);
  }
  function railSync(rail){
    const wrap=rail.parentElement,max=rail.scrollWidth-rail.clientWidth;
    wrap.classList.toggle('has-overflow',max>4);
    // 按鈕對齊系列圖的垂直中心（圖的大小隨斷點變）
    const art=rail.querySelector('.band-tile-art');
    if(art)wrap.style.setProperty('--rail-mid',`${Math.round(art.getBoundingClientRect().top-rail.getBoundingClientRect().top+art.offsetHeight/2)}px`);
    wrap.querySelector('.is-prev').disabled=rail.scrollLeft<=4;
    wrap.querySelector('.is-next').disabled=rail.scrollLeft>=max-4;
  }
  // 同一系列在其他版本的對應列：同遊戲、同代號（不分大小寫）。寶可夢美版的系列切法與日／台版不同，只用一對一對照表（data/pokemon-us-jp-series-map.json，改那份要同步這裡）。
  const POKEMON_US_JP={det1:'SMP2',swsh45:'S4a',cel25:'S8a',pgo:'S10b',swsh12pt5:'S12a',sv3pt5:'SV2a',sv4pt5:'SV4a',sv6pt5:'SV6a',sv8pt5:'SV8a',rsv10pt5:'SV11W',zsv10pt5:'SV11B',me2:'M2',me2pt5:'M2a',me3:'M3',me4:'M4',me5:'M5',me55:'M6a',me6:'M6',sm35:'SM3p',sm75:'SM6a'};
  const POKEMON_JP_US=Object.fromEntries(Object.entries(POKEMON_US_JP).map(([us,jp])=>[jp.toUpperCase(),us.toUpperCase()]));
  function sameSeries(item,region){
    let code=String(item?.officialCode||'').toUpperCase();
    if(code&&item.game==='pokemon'&&(item.region==='US')!==(region==='US'))code=item.region==='US'?String(POKEMON_US_JP[code.toLowerCase()]||'').toUpperCase():POKEMON_JP_US[code]||'';
    if(!code||/^yugioh-jp-/.test(item.id))return null;// 遊戲王日版新系列：代號和美版相同不代表同一個商品（例：DL1、JMP）
    return (C.series||[]).find(row=>row.game===item.game&&row.region===region&&!/^yugioh-jp-/.test(row.id)&&String(row.officialCode||'').toUpperCase()===code)||null;
  }
  // 切換版本時留在同一系列：change 事件在 capture 階段先記下對應系列（此時 browse.seriesId 還是舊的），
  // 接著 index.html 的 onchange 呼叫 loadGameCards 時，沒有指定入口就改開這個系列。
  let pendingSame=null,focusTitleUntil=0;
  document.addEventListener('change',event=>{
    if(event.target?.id!=='browseRegion'||game==='all')return;
    jpPicked=event.target.value==='JP';
    pendingSame=sameSeries((C.series||[]).find(row=>row.id===browse.seriesId),event.target.value)?.id||null;
    setTimeout(()=>{pendingSame=null},0);
  },true);
  if(typeof loadGameCards==='function'){
    const previousLoad=loadGameCards;
    loadGameCards=function(id,entry=window.cardscopeEntry,quiet=false){if(!entry&&pendingSame)entry={series:pendingSame};pendingSame=null;return previousLoad(id,entry,quiet)};
  }
  // 系列區的篩選字與展開狀態（各遊戲分開記）；展開或篩選時系列改成多排網格，一次先排 SHOW_STEP 個。
  const bandFilter={},bandExpanded={},bandShown={},bandEras={},SHOW_STEP=120;
  // Released in the last 90 days: shown as a NEW badge on the series' own tile.
  const recentSince=()=>taipeiDate(90);
  // auto: the page opened this series as the game's default view, so it is not remembered as 最近瀏覽 and the page does not scroll.
  async function openSeries(item,{auto=false}={}){
    if(!auto)remember(item.id);resetRarityFilter();clearProduct();
    browse.product={...item,seriesId:item.id,versionLabel:regionText(item.region,item.game)};browse.seriesId=item.id;
    const box=document.getElementById('selectedProduct');box.classList.add('open');
    const art=cover(item),others=regionsFor(item.game).filter(region=>region!==item.region).map(region=>sameSeries(item,region)||(item.game==='yugioh'?{region,game:item.game}:null)).filter(Boolean);// 遊戲王日美版沒有同系列對照，直接切到那個版本
    const otherLinks=others.length?`<div class="selected-other-regions" role="group" aria-label="${esc(item.game==='yugioh'?t('地區版本'):t('同系列其他版本'))}"><span class="meta">${t('其他版本：')}</span>${others.map(row=>`<button type="button" data-other-region="${esc(row.region)}">${esc(regionText(row.region,row.game)||row.region)} ${esc(row.officialCode||'')}</button>`).join('')}</div>`:'';
    box.innerHTML=`<div class="selected-product-art"><span class="band-tile-art${art?'':' is-type'}" data-code="${esc(item.officialCode||'')}">${art?`<img src="${esc(thumb(art))}" alt="" data-img-error="retry-type">`:''}</span></div><div class="selected-product-info"><h2 tabindex="-1">${esc(seriesName(item))}</h2><div class="meta">${esc(regionText(item.region,item.game)||item.region||t('版本待補'))} · ${esc(item.officialCode||t('系列代碼待補'))} · ${esc(item.releaseDate||t('發售日待補'))}</div>${item.nameJa&&item.nameZh?`<p class="meta">${esc(item.nameJa)}</p>`:''}</div><div class="selected-product-actions">${otherLinks}<button type="button" class="series-share-btn" data-share-series>${t('分享此系列')}</button></div>`;
    const shareBtn=box.querySelector('[data-share-series]');
    if(shareBtn){
      const shareHref=window.seriesHref?.(item.game,item.id,item.region)||`/?game=${encodeURIComponent(item.game)}&series=${encodeURIComponent(item.id)}${item.region?`&region=${encodeURIComponent(item.region)}`:''}`;
      const fullUrl=`${location.origin}${shareHref}`;
      shareBtn.addEventListener('click',()=>{
        if(typeof window.shareCardSeekUrl==='function'){
          window.shareCardSeekUrl(fullUrl,shareBtn,{title:`${seriesName(item)} - CardSeek`,copiedText:t('已複製系列網址'),toastText:t('已複製系列網址')});
          return;
        }
        navigator.clipboard?.writeText?.(fullUrl).then(()=>{
          const orig=shareBtn.dataset.origLabel||shareBtn.textContent;shareBtn.dataset.origLabel=orig;
          shareBtn.textContent=t('已複製系列網址');
          clearTimeout(shareBtn._shareTimer);shareBtn._shareTimer=setTimeout(()=>{shareBtn.textContent=orig},2500);
          window.announceLive?.(t('已複製系列網址'));window.cardseekToast?.(t('已複製系列網址'));
        }).catch(()=>{});
      });
    }
    // 換版本走原本的版本切換（change 事件），由 pendingSame 開同代號的系列
    box.querySelectorAll('[data-other-region]').forEach(button=>button.onclick=()=>{const select=regionSelect();if(select&&select.value!==button.dataset.otherRegion){focusTitleUntil=Date.now()+10000;select.value=button.dataset.otherRegion;select.dispatchEvent(new Event('change',{bubbles:true}))}});
    if(!auto)window.saveNavigationScroll?.();
    // 先寫歷史再捲到新系列標題並等載入：載到一半按返回才會回到前一個系列，smooth scroll 也不會污染前一頁捲動值
    const loading=loadCardsPage(true);if(!auto){window.announceBrowse?.(true);scrollBelowHeader(box)}
    await loading;render();if(!auto&&browse.seriesId===item.id)window.announceBrowse?.(false);
    // 從「其他版本」鈕切過來：舊的鈕已被換掉，焦點放到新系列標題，不要掉回 body
    if(Date.now()<focusTitleUntil){focusTitleUntil=0;document.querySelector('#selectedProduct h2')?.focus({preventScroll:true})}
  }
  // Default view of a game page: the newest released series of the browsing region; one with no cards yet falls through to the next (three at most).
  async function openLatestSeries(){
    ensureRegion();const startGame=game,region=regionSelect()?.value||'all',list=byDate((C.series||[]).filter(item=>item.game===game&&(region==='all'||item.region===region)&&!(item.releaseDate&&item.releaseDate>today())&&!item.metadata?.sideRelease)).slice(0,3);
    for(const item of list){
      await openSeries(item,{auto:true});
      // A failed load keeps its retry button; only an empty series falls through to the next one.
      if(game!==startGame||browse.seriesId!==item.id||browse.rows.length||cardDisplayState==='error')return true;
    }
    return false;
  }
  // Landing: the newest dated series of each IP (its first region) as the same tiles the game page uses; a tile opens that game on that series.
  let homeTab='latest';
  function renderHome(){
    renderHomeFranchises();
    const host=document.getElementById('homeLatest'),rail=document.getElementById('homeLatestRail');if(!host||!rail)return;
    if(game!=='all'){host.hidden=true;return}
    const ids=(window.CARD_GAMES||C.games||[]).map(choice=>choice.id).filter(id=>id&&id!=='all'),picks=[];
    for(const id of ids){
      const rows=(C.series||[]).filter(item=>item.game===id&&item.releaseDate&&item.releaseDate<=today()&&!heldBack(item)&&!item.metadata?.sideRelease).sort((a,b)=>compare(a,b)||regionOrder.indexOf(a.region)-regionOrder.indexOf(b.region));
      const grouped=[],used=new Set();
      for(const row of rows){
        if(used.has(row.id))continue;
        const siblings=rows.filter(s=>!used.has(s.id)&&(s.id===row.id||(s.officialCode&&row.officialCode&&String(s.officialCode).toUpperCase()===String(row.officialCode).toUpperCase())||(s.releaseDate===row.releaseDate&&fold(seriesName(s))===fold(seriesName(row))))).sort((a,b)=>regionOrder.indexOf(a.region)-regionOrder.indexOf(b.region));
        siblings.forEach(s=>used.add(s.id));
        grouped.push(...siblings);
        if(grouped.length>=4)break;
      }
      picks.push(...grouped.slice(0,4));
    }
    const allDated=[];
    {const byRelease=[...picks].sort((a,b)=>String(b.releaseDate).localeCompare(String(a.releaseDate))||regionOrder.indexOf(a.region)-regionOrder.indexOf(b.region)),seen=new Set();
      for(const row of byRelease){
        if(seen.has(row.id))continue;
        const siblings=byRelease.filter(s=>!seen.has(s.id)&&s.game===row.game&&(s.id===row.id||(s.officialCode&&row.officialCode&&String(s.officialCode).toUpperCase()===String(row.officialCode).toUpperCase())||(s.releaseDate===row.releaseDate&&fold(seriesName(s))===fold(seriesName(row))))).sort((a,b)=>regionOrder.indexOf(a.region)-regionOrder.indexOf(b.region));
        siblings.forEach(s=>seen.add(s.id));
        allDated.push(...siblings);
      }
    }
    const gameTabs=ids.map(id=>{
      const name=gameDisplayName(id)||id;
      const count=allDated.filter(item=>item.game===id).length;
      return count?[id,name,count]:null;
    }).filter(Boolean);
    const tabs=[['latest',t('最新系列'),Math.min(8,allDated.length)],...gameTabs];
    if(!tabs.some(([id])=>id===homeTab))homeTab='latest';
    const list=(homeTab==='latest'?allDated:allDated.filter(item=>item.game===homeTab)).slice(0,8);
    host.hidden=!allDated.length;
    let tabBar=host.querySelector('.series-band-tabs');
    if(!tabBar){tabBar=document.createElement('div');tabBar.className='series-band-tabs home-latest-tabs';tabBar.setAttribute('role','tablist');tabBar.setAttribute('aria-label',t('最新系列快速分類'));rail.before(tabBar)}
    tabBar.innerHTML=tabs.map(([id,text,count])=>`<button type="button" role="tab" aria-selected="${id===homeTab}" tabindex="${id===homeTab?0:-1}" class="${id===homeTab?'on':''}" data-home-tab="${esc(id)}">${esc(text)} <span class="count" aria-hidden="true">${count}</span></button>`).join('');
    // 重畫會換掉按鈕：焦點原本在分頁列上，就放回新的選中分頁，不掉到 body
    const pickHome=btn=>{const back=tabBar.contains(document.activeElement);homeTab=btn.dataset.homeTab;renderHome();if(back)tabBar.querySelector(`[data-home-tab="${CSS.escape(homeTab)}"]`)?.focus()};
    tabBar.onclick=event=>{const btn=event.target.closest('[data-home-tab]');if(btn)pickHome(btn)};
    tabBar.onkeydown=event=>{const btn=tabKey(event,'[data-home-tab]');if(btn){btn.focus();pickHome(btn)}};
    // 縮圖資料晚到時會重畫一次：保留橫列捲到的位置
    const left=rail.scrollLeft,paint=window.homeSeriesCard?homeCard:(item,extra)=>tile('series',item,extra);
    rail.innerHTML=list.map(item=>paint(item,[gameDisplayName(item.game),regionText(item.region,item.game)||item.region||''].filter(Boolean).join(' '))).join('');
    rail.scrollLeft=left;
    window.loadWhenNear?.(rail);railNav(rail);if(window.homeSeriesCard)loadHits();
    rail.onclick=event=>{
      const button=event.target.closest('.band-tile'),item=button&&(C.series||[]).find(row=>row.id===button.dataset.id);if(!item)return;
      if(button.tagName==='A'){if(!window.plainClick(event))return;event.preventDefault()}
      const select=regionSelect();if(select)select.value=item.region;window.cardscopeEntry={series:item.id};window.choose(item.game);
    };
  }
  function render(){
    const anchor=document.getElementById('gameContext');let band=document.getElementById('seriesBand');
    if(game==='all'||!anchor){band?.remove();return}
    if(!band){band=document.createElement('section');band.id='seriesBand';band.className='series-band';band.setAttribute('aria-label',t('系列與商品快速入口'));anchor.after(band)}
    const regions=ensureRegion(),region=regionSelect()?.value||'all',inRegion=item=>item.game===game&&(region==='all'||item.region===region);
    const series=(C.series||[]).filter(inRegion),products=(P||[]).filter(inRegion),buckets=orderBuckets(seriesGroupBuckets(series));
    const seen=recent().map(id=>series.find(item=>item.id===id)).filter(Boolean);
    const categories=PRODUCT_CATEGORY_DEFINITIONS.filter(item=>item.id!=='singles').map(item=>({...item,rows:products.filter(row=>productMatchesCategory(row,item.id))})).filter(item=>item.rows.length);
    const needles=(bandSearch?.game===game?bandSearch.terms:[]).map(fold).filter(Boolean),matches=item=>needles.length&&[item.nameZh,item.nameJa,item.nameEn,item.officialCode,...(item.aliases||[])].some(value=>{const name=fold(value);return name&&needles.some(needle=>name.includes(needle))});
    const found=needles.length?[...byDate(series.filter(matches)).map(item=>['series',item]),...byDate(products.filter(matches)).map(item=>['product',item])].slice(0,60):[];
    // The same names in this IP's other regions: offered as one-click switches so a region-limited search is never a dead end.
    const perRegion={};if(needles.length)for(const item of [...(C.series||[]),...(P||[])])if(item.game===game&&item.region&&matches(item))perRegion[item.region]=(perRegion[item.region]||0)+1;
    const elsewhere=needles.length?regions.filter(id=>id!==region&&perRegion[id]).map(id=>[id,perRegion[id]]):[];
    searchSummary={here:found.length,others:elsewhere,label:regionText(region)||''};
    // [id, text, hint, count, aria]: the count comes from lists already in memory (no extra request); aria feeds the screen-reader label.
    const searchTabText=found.length||elsewhere.length?t('搜尋：{q}',{q:bandSearch.query}):'',allSeriesText=t('全部系列'),recentText=t('最近瀏覽');
    const tabs=[...(found.length||elsewhere.length?[['search',searchTabText,'',found.length,t('{text}，{count} 項',{text:searchTabText,count:found.length})]]:[]),['latest',allSeriesText,'',series.length,t('{text}，{count} 個系列',{text:allSeriesText,count:series.length})],...(seen.length?[['recent',recentText,'',seen.length,t('{text}，{count} 個系列',{text:recentText,count:seen.length})]]:[]),...buckets.map(bucket=>{const text=bucketText(bucket.label);return [`group:${bucket.label}`,text,'',bucket.items.length,t('{text}，{count} 個系列',{text,count:bucket.items.length})]}),...categories.map(item=>{const text=label(item);return [`product:${item.id}`,text,item.description,item.rows.length,t('{text}，{count} 項商品',{text,count:item.rows.length})]})];
    let active=bandTab[game]||'latest';if(!tabs.some(([id])=>id===active))active='latest';bandTab[game]=active;
    // 體檢 DES-08：世代分頁超過 4 個時先顯示前 3 個，其餘收進「更多世代」，讓系列清單早點出現；選中的在收起區時整排展開
    const eraIds=tabs.map(([id])=>id).filter(id=>id.startsWith('group:')),extraEras=eraIds.length>4&&!eraIds.slice(3).includes(active)?eraIds.slice(3):[],erasHidden=extraEras.length>0&&!bandEras[game];
    const dated=byDate(series),firstEraTab=buckets.length?tabs.findIndex(([id])=>id.startsWith('product:')):-1;
    let kind='series',list;
    if(active==='search')list=found;
    else if(active==='latest')list=dated;
    else if(active==='recent')list=seen;
    else if(active.startsWith('product:')){kind='product';list=byDate(categories.find(item=>`product:${item.id}`===active)?.rows||[]).slice(0,60)}
    else list=byDate(buckets.find(bucket=>`group:${bucket.label}`===active)?.items||[]);
    // 遊戲頁的搜尋橫跨全部版本：只有搜尋字指定了版本才標成選中，不能還亮著原本的日版
    const search=typeof activeSearch!=='undefined'&&activeSearch&&activeSearch.game!=='all'?activeSearch:null,regionOn=id=>search?search.parsed?.region===id:id===region;
    const key=`${game}|${region}|${active}|${list.length}`,keep=band.dataset.key===key?band.querySelector('.series-band-rail')?.scrollLeft||0:0;
    band.dataset.key=key;
    const tools=series.length>8;
    // 篩選字不為空時不管目前分頁，在這個版本的全部系列裡找名稱或代號
    const railMarkup=()=>{
      const needles=filterNeedles(bandFilter[game]||''),needle=needles[0]||'',grid=Boolean(needle)||Boolean(bandExpanded[game]);
      const rows=needle?byDate(series.filter(item=>[item.nameZh,item.nameJa,item.nameEn,item.officialCode,...(item.aliases||[])].some(value=>{const f=fold(value);return f&&needles.some(n=>f.includes(n))}))).map(item=>['series',item]):list.map(item=>Array.isArray(item)?item:[kind,item]);
      const shown=grid?rows.slice(0,bandShown[game]||SHOW_STEP):rows;
      const more=rows.length>shown.length?`<button type="button" class="series-band-more" data-band-more>${t('顯示更多（還有 {n} 個）',{n:rows.length-shown.length})}</button>`:'';
      const regLabel=regionText(region)||'';
      const empty=`<p class="series-band-empty">${needle?esc(t('{region}沒有名稱或代號含「{q}」的系列。',{region:regLabel,q:bandFilter[game]})):window.catalogPartial?t('系列資料載入中…'):active==='search'?esc(t('{region}沒有符合的系列或商品。',{region:regLabel})):esc(t('{region}目前沒有收錄這一類。',{region:regLabel}))}</p>`;
      return {grid,filtering:Boolean(needle),html:shown.length?shown.map(([tileKind,item])=>tile(tileKind,item)).join('')+more:empty};
    };
    const paint=()=>{
      const rail=band.querySelector('.series-band-rail'),{grid,filtering,html}=railMarkup();
      rail.innerHTML=html;band.classList.toggle('is-grid',grid);band.classList.toggle('is-filtering',filtering);railNav(rail);
      window.loadWhenNear?.(rail,'0px');// 手機的側欄收在畫面外緣，提早載會把沒打開的抽屜也算進去
      // 按鈕看「網格是否顯示」（展開或篩選中），paint 不重建按鈕所以在這裡同步
      const toggle=band.querySelector('[data-band-expand]');if(toggle){toggle.textContent=grid?t('收合'):t('展開全部');toggle.setAttribute('aria-expanded',grid)}
      const scope=band.querySelector('.series-band-scope');if(scope)scope.hidden=!filtering;
      const current=browse.product?.id||browse.seriesId;if(current)rail.querySelector(`.band-tile[data-id="${CSS.escape(String(current))}"]`)?.setAttribute('aria-current','true');
    };
    const filterExample={pokemon:'SV6a、151',onepiece:t('OP05、雙璧'),yugioh:'LOB、RA01','weiss-schwarz':t('芙莉蓮、S108'),haikyuu:t('烏野、音駒'),'dragonball-fw':t('FB01、悟空'),'union-arena':'UA、HUNTER'}[game]||t('系列名稱或代號');
    const gameFranchises=FRANCHISE_SYSTEMS.includes(game)?franchiseEntries(game):[];
    const franchiseBar=gameFranchises.length?`<div class="franchise-shortcuts is-band" role="group" aria-label="${esc(t('熱門動漫作品捷徑'))}">${franchiseChipsHtml(gameFranchises,bandFilter[game]||'')}</div>`:'';
    band.innerHTML=`<div class="series-band-head"><div class="series-band-regions" role="group" aria-label="${esc(t('地區版本'))}">${regions.map(id=>`<button type="button" data-region="${id}" aria-pressed="${regionOn(id)}" class="${regionOn(id)?'on':''}">${esc(regionText(id)||id)}</button>`).join('')}${search&&!search.parsed?.region?`<span class="series-band-note">${t('搜尋結果含全部版本')}</span>`:''}</div>`
      +(tools?`<div class="series-band-tools"><input type="search" class="series-band-filter" placeholder="${esc(t('篩選系列：{example}…',{example:filterExample}))}" aria-label="${esc(t('篩選系列名稱或代號'))}" enterkeyhint="search" value="${esc(bandFilter[game]||'')}"><button type="button" class="series-band-expand" data-band-expand aria-expanded="false">${t('展開全部')}</button></div>`:'')+`</div>`
      +franchiseBar
      +(extraEras.length?'<div class="series-band-tabrow">':'')
      +`<div class="series-band-tabs" role="tablist" aria-label="${esc(t('系列與商品分類'))}">${tabs.map(([id,text,hint,count,aria],index)=>`<button type="button" role="tab" aria-selected="${id===active}" tabindex="${id===active?0:-1}" class="${id===active?'on':''}${index===firstEraTab?' starts-eras':''}" data-band-tab="${esc(id)}"${erasHidden&&extraEras.includes(id)?' hidden':''}${hint?` title="${esc(hint)}"`:''} aria-label="${esc(aria)}">${esc(text)} <span class="count" aria-hidden="true">${count}</span></button>`).join('')}</div>`
      +(extraEras.length?`<button type="button" class="series-band-eras" data-band-eras aria-expanded="${!erasHidden}">${erasHidden?t('更多世代（{n}）',{n:extraEras.length}):t('收合世代')}</button></div>`:'')
      +(active==='search'&&elsewhere.length?`<div class="series-band-regions series-band-elsewhere" role="group" aria-label="${esc(t('其他版本的搜尋結果'))}"><span class="series-band-note">${t('其他版本也有符合：')}</span>${elsewhere.map(([id,count])=>`<button type="button" data-search-region="${id}">${esc(t('{region} {count} 項',{region:regionText(id)||id,count}))}</button>`).join('')}</div>`:'')
      +(tools?`<p class="series-band-scope" role="status" hidden>${t('篩選中：在這個版本的全部系列裡找，不分上方分頁。')}</p>`:'')
      +`<div class="series-band-rail" role="tabpanel"></div>`;
    paint();band.querySelector('.series-band-rail').scrollLeft=keep;railSync(band.querySelector('.series-band-rail'));
    const filter=band.querySelector('.series-band-filter');
    if(filter){
      let timer=0;
      const apply=()=>{clearTimeout(timer);if(!filter.isConnected)return;bandFilter[game]=filter.value;bandShown[game]=SHOW_STEP;paint()};
      filter.oninput=event=>{if(event.isComposing)return;clearTimeout(timer);timer=setTimeout(apply,120)};
      filter.addEventListener('compositionend',apply);
      filter.onkeydown=event=>{if(event.key==='Escape'&&filter.value){event.preventDefault();filter.value='';apply()}};
    }
    const pickBand=tab=>{const id=tab.dataset.bandTab,back=tab===document.activeElement;bandTab[game]=id;bandFilter[game]='';bandShown[game]=SHOW_STEP;render();if(back)band.querySelector(`[data-band-tab="${CSS.escape(id)}"]`)?.focus()};
    band.querySelector('.series-band-tabs').onkeydown=event=>{const tab=tabKey(event,'[data-band-tab]:not([hidden])');if(tab){tab.focus();pickBand(tab)}};
    band.onclick=event=>{
      const regionButton=event.target.closest('[data-region],[data-search-region]'),target=regionButton?.dataset.region||regionButton?.dataset.searchRegion;
      if(regionButton)jpPicked=target==='JP';
      if(regionButton&&search&&regionButton.dataset.region){if(search.parsed?.region!==target)window.searchInRegion?.(target);return}
      if(regionButton){const select=regionSelect();if(select&&select.value!==target){select.value=target;select.dispatchEvent(new Event('change',{bubbles:true}))}return}
      const tab=event.target.closest('[data-band-tab]');if(tab){pickBand(tab);return}
      if(event.target.closest('[data-band-eras]')){bandEras[game]=!bandEras[game];render();band.querySelector('[data-band-eras]')?.focus();return}
      if(event.target.closest('[data-band-expand]')){const open=band.classList.contains('is-grid');bandExpanded[game]=!open;if(open)bandFilter[game]='';bandShown[game]=SHOW_STEP;render();band.querySelector('[data-band-expand]')?.focus();return}
      if(event.target.closest('[data-band-more]')){const before=band.querySelectorAll('.band-tile').length;bandShown[game]=(bandShown[game]||SHOW_STEP)+SHOW_STEP;paint();band.querySelectorAll('.band-tile')[before]?.focus();return}
      const card=event.target.closest('.band-tile');if(!card)return;
      if(card.tagName==='A'){if(!window.plainClick(event))return;event.preventDefault()}
      // 從展開或篩選的網格選了系列：收回單排，讓下方卡表回到眼前
      // 要先收合重繪再開系列／商品，捲動位置才是收合後的版面（否則停在頁尾）
      if(band.classList.contains('is-grid')){bandExpanded[game]=false;bandFilter[game]='';bandShown[game]=SHOW_STEP;render()}
      
      if(card.dataset.kind==='product'){openProduct(card.dataset.id).then(render);scrollBelowHeader(document.getElementById('selectedProduct'));return}
      const item=series.find(row=>row.id===card.dataset.id);if(item)openSeries(item);
    };
  }
  const previous=series;
  series=function(){if(game==='all')jpPicked=false;else ensureRegion();previous();render()};
  window.renderSeriesBand=render;window.openBandSeries=openSeries;window.openLatestSeries=openLatestSeries;window.renderHomeLatest=renderHome;window.renderHomeFranchises=renderHomeFranchises;window.openFranchiseShortcut=openFranchiseShortcut;
  document.addEventListener('click',event=>{
    const chip=event.target?.closest?.('[data-franchise-game][data-franchise-query]');
    if(!chip)return;
    openFranchiseShortcut(chip.dataset.franchiseGame,chip.dataset.franchiseQuery);
  });
  const prevTaxonomyReady=window.onCardScopeTaxonomyReady;
  window.onCardScopeTaxonomyReady=(next,choices)=>{
    prevTaxonomyReady?.(next,choices);
    if(game==='all')renderHomeFranchises();
    else if(FRANCHISE_SYSTEMS.includes(game))render();
  };
  // Called by search(): opens the search tab when something matches and returns {here, others:[[region,count]], label}: matches in this region and in the IP's other regions.
  window.setBandSearch=(query,terms)=>{bandSearch=query?{query,game,terms:terms?.length?terms:[query]}:null;if(bandSearch)bandTab[game]='search';render();return bandSearch?searchSummary:{here:0,others:[],label:''}};
  if(typeof game!=='undefined'&&typeof C!=='undefined'){if(game==='all')renderHomeFranchises();else render()}
})();
