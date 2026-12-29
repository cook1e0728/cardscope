// 卡牌時事：把 /api/market-events 畫進行情頁（?view=market）；其他頁不顯示也不請求。近期排前面，即將發生的標「即將」；只是發售日與官方消息，不代表會影響價格。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  const LIMIT=8,gameLabel=id=>({pokemon:t('寶可夢'),yugioh:t('遊戲王'),onepiece:t('航海王'),haikyuu:t('排球少年'),'weiss-schwarz':t('黑白雙翼'),'dragonball-fw':t('七龍珠超'),'union-arena':'UNION ARENA'})[id]||id;
  const sourceLabel=name=>({'Pokémon 官方':t('Pokémon 官方'),'寶可夢卡牌日本官網':t('寶可夢卡牌日本官網'),'寶可夢卡牌繁中官網':t('寶可夢卡牌繁中官網'),'航海王卡牌繁中官網':t('航海王卡牌繁中官網'),'航海王卡牌亞洲英文官網':t('航海王卡牌亞洲英文官網'),'七龍珠超卡牌官網':t('七龍珠超卡牌官網'),'TAKARA TOMY 官網':t('TAKARA TOMY 官網'),'Weiß Schwarz 官網':t('Weiß Schwarz 官網'),'UNION ARENA 官網':t('UNION ARENA 官網'),'TCGdex 卡牌資料庫':t('TCGdex 卡牌資料庫'),'Pokémon TCG 資料庫':t('Pokémon TCG 資料庫'),'YGOPRODeck 資料庫':t('YGOPRODeck 資料庫')})[name]||t(name||'');
  const regionLabel=label=>({日版:t('日版'),美版:t('美版'),台版:t('台版'),亞洲版:t('亞洲版')})[label]||t(label||'');
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  // 純函式：即將發生的由近到遠排最前，接著已發生的由新到舊，只取前幾筆。
  function arrange(events,today,limit=LIMIT){const list=Array.isArray(events)?events:[],soon=list.filter(e=>e.date>today).sort((a,b)=>a.date<b.date?-1:1),past=list.filter(e=>e.date<=today).sort((a,b)=>a.date<b.date?1:-1);return [...soon,...past].slice(0,limit)}
  const cleanTitle=value=>{const raw=String(value??'').replace(/\s*\u2014\s*/g,'：');const m=raw.match(/^(?:(日版|美版|台版|亞洲版)\s+)?新系列發售：(.+)$/);return m?(m[1]?t('{region} 新系列發售：{name}',{region:regionLabel(m[1]),name:m[2]}):t('新系列發售：{name}',{name:m[2]})):t(raw)};
  const item=(event,today,showGame)=>`<li><time datetime="${esc(event.date)}">${esc(event.date.slice(5))}${event.date>today?`<span class="soon">${t('即將')}</span>`:''}</time><div>${showGame?`<span class="game">${esc(gameLabel(event.game))}</span>`:''}<b>${esc(cleanTitle(event.title))}</b>${/^https:\/\//.test(event.url)?`<a href="${esc(event.url)}" target="_blank" rel="noopener noreferrer">${esc(t('來源：{source}',{source:sourceLabel(event.source)}))}</a>`:''}</div></li>`;
  let pending=null;
  function render(){
    const section=root.document?.getElementById('eventsSection');if(!section)return;
    const view=root.document.body?.dataset||{},game=view.game&&view.game!=='all'?view.game:null;
    if(view.view!=='market'){section.hidden=true;return}
    if(!section.hidden&&section.querySelector('.rails-retry'))return;
    if(!pending||section.late){root.marketHold?.hold(section,t('卡牌時事'),ready=>{if(!ready)pending=null;render()});section.classList.add('is-loading');section.innerHTML=`<div class="title"><div><h2>${t('卡牌時事')}</h2><span class="meta">${t('讀取中…')}</span></div></div>`}
    section.hidden=!section.innerHTML;
    pending=pending||root.fetch('/api/market-events').then(async r=>r.ok?{ok:true,body:await r.json()}:{ok:false,status:r.status}).catch(()=>({ok:false,status:0}));
    const asked=section.asked=pending;
    asked.then(res=>{
      if(!section.late&&!section.classList.contains('is-loading')||root.marketHold&&!root.marketHold.due(section,asked,res?.ok))return;
      root.marketHold?.settle(section);section.classList.remove('is-loading');
      if(!res?.ok){
        pending=null;
        const msg=res?.status===429?t('查詢太頻繁，請一分鐘後再試。'):t('暫時讀不到卡牌時事資料');
        section.innerHTML=`<div class="title"><div><h2>${t('卡牌時事')}</h2></div></div><div class="trend-empty" role="status"><b>${esc(msg)}</b><p class="meta">${t('不影響其他資料，可稍後再試。')}</p><button type="button" class="rails-retry">${t('重試')}</button></div>`;
        section.querySelector('.rails-retry')?.addEventListener('click',()=>{section.innerHTML='';render()},{once:true});
        return;
      }
      const body=res.body;
      const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10),rows=arrange((body?.data||[]).filter(e=>!game||e.game===game),today);
      // 沒有時事就收起整欄；左欄已經畫好才知道的話改留一句話，不讓榜單整個變寬（窄版這句不顯示，見 look-v2.css）
      const late=!rows.length&&!root.document.getElementById('shopRankSection')?.classList.contains('is-loading');
      section.hidden=!rows.length&&!late;section.classList.toggle('is-empty',late);
      section.innerHTML=late?`<div class="title"><div><h2>${t('卡牌時事')}</h2><span class="meta">${t('近期沒有卡牌時事')}</span></div></div>`:rows.length?`<div class="title"><div><h2>${t('卡牌時事')}</h2><span class="meta">${esc(body.meta?.note?t(body.meta.note):t('發售日與官方消息，不代表會影響價格。'))}</span></div></div><ul>${rows.map(e=>item(e,today,!game)).join('')}</ul>`:'';
    });
  }
  root.renderMarketEvents=render;root.MarketEvents={arrange,sourceLabel,cleanTitle};
  render();
})(typeof window!=='undefined'?window:globalThis);
