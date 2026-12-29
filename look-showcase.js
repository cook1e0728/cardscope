// 首頁「星圖手牌」（ADR 0051）：兔子卡居中的高稀有度手牌、標題進場、首次導覽、頂欄按鈕與底部 dock。樣式在 look-showcase.css。卡片只用 /api/cards 的真實回應，沒有圖就不顯示。
(()=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  const doc=document,root=doc.documentElement,$=s=>doc.querySelector(s);
  const DONE='cs-tour-done';
  const landing=()=>doc.body?.dataset.view==='landing';
  const vis=e=>!!e&&e.getClientRects().length>0;
  const el=(tag,cls,text)=>{const n=doc.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n};
  const ready=f=>doc.readyState==='loading'?doc.addEventListener('DOMContentLoaded',f,{once:true}):f();

  /* ---------- 1. 標題逐字：每字 aria-hidden 視覺層，h1 以 aria-label 保留完整文字 ---------- */
  function splitTitle(){
    const h=$('.hero-intro h1');
    if(h&&!h.dataset.cs1){
      // 用 ?card= 連結進站時伺服器把 h1 換成卡名（給搜尋引擎），這裡換回原標題。
      const text=(h.dataset.home?t(h.dataset.home):h.textContent).trim(),vis=el('span');
      h.dataset.cs1='1';h.setAttribute('aria-label',text);vis.setAttribute('aria-hidden','true');
      // 繁中主標維持 W28 兩段不斷字與「一次」芥末黃底線；其他語系沿用逐詞斷行，日文沒有空格，改在「・」「を」後面斷
      let i=0;
      const appendChars=(parent,str)=>{[...str].forEach(c=>{const s=el('span','cs1-ch',c);s.style.setProperty('--i',i++);parent.append(s)})};
      if(text==='找卡、比價、收藏一次搞定'){
        const a=el('span','nobr'),b=el('span','nobr'),mk=el('mark','hero-h1-mark');
        appendChars(a,'找卡、比價、收藏');appendChars(mk,'一次');b.append(mk);appendChars(b,'搞定');vis.append(a,b);
      }else{
        text.split(/(?<= )|(?= )|(?<=[・を])/).forEach(part=>{if(part===' '){i++;return vis.append(' ')}const box=/[A-Za-z぀-ヿ가-힯]/.test(part)?el('span','cs1-word'):vis;if(box!==vis){box.style.cssText='display:inline-block;white-space:nowrap';vis.append(box)}appendChars(box,part)});
      }
      h.textContent='';h.append(vis);
    }
    root.classList.add('cs1-play');
  }

  /* ---------- 2. 目前頁標記（頂欄與底部導覽）：landing＝首頁、game＝圖鑑、market＝行情、collection＝收藏冊 ---------- */
  // 首頁的「首頁」「圖鑑」是同一頁內的捲動：被點的那個兩處（頂欄與底部導覽）一起亮；獨立頁依 data-view 亮。
  let picked=null;
  function syncNav(){
    const view=doc.body.dataset.view,cur=doc.body.dataset.side==='results'?undefined:view==='collection'?'collection':view==='market'?'market':view==='game'?'browse':view==='landing'?picked||'home':undefined; // 搜尋結果不屬於任何分頁，都不亮
    doc.querySelectorAll('header.top .nav [data-nav], nav.bottom [data-nav]').forEach(b=>b.dataset.nav===cur?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));
  }

  /* ---------- 3. 卡片星軌：沿兔子的彗尾，由近到遠排成一道弧 ---------- */
  const gameLabel=id=>({pokemon:t('寶可夢'),onepiece:t('航海王'),yugioh:t('遊戲王'),'weiss-schwarz':t('黑白雙翼'),haikyuu:t('排球少年'),'dragonball-fw':t('七龍珠超'),'union-arena':'UNION ARENA'})[id]||'';
  const imgOf=c=>{
    const u=c.imageUrl||c.printings?.find(p=>p.imageUrl&&!p.imageRehostRequired)?.imageUrl;if(!u)return'';
    return typeof displayImageUrl==='function'?displayImageUrl(u):u;
  };
  // 航海王、Weiß Schwarz 官方圖本身印著 SAMPLE 浮水印，放在展示位不好看 → 不選
  const sampled=u=>/onepiece-cardgame\.com|ws-tcg\.com|\/api\/images\/onepiece/.test(u);
  const nameOf=c=>String(c.nameZh||c.nameJa||c.nameEn||c.name||'').replace(/\s*\[[^\]]*\]$/,'');
  const loads=src=>new Promise(res=>{const i=new Image(),t=setTimeout(()=>res(false),5000);i.onload=()=>{clearTimeout(t);res(i.naturalWidth>40)};i.onerror=()=>{clearTimeout(t);res(false)};i.src=src});
  // 航海王、芙莉蓮只有印著 SAMPLE 的官方圖，所以只從這三個 IP 選；排球少年同角色的各稀有度是同一張圖 → 最多一張
  const CAP={pokemon:3,yugioh:3,haikyuu:1};
  async function pickCards(){
    const lists=await Promise.all(Object.keys(CAP).map(g=>fetch(`/api/cards?game=${g}&limit=40&sort=rarity-desc`).then(r=>r.ok?r.json():null).then(j=>{
      // 同名（同角色、多半同一張圖）只留最高稀有度；稀有度沒出現過的排前面，避免兩張長得一樣的全金卡並排
      const names=new Set(),rars=new Set();
      const rows=(j?.data||[]).map(c=>({id:c.id,game:g,name:nameOf(c),rarity:String(c.rarity||'').trim(),src:imgOf(c)})).filter(c=>c.src&&!sampled(c.src)&&!names.has(c.name)&&names.add(c.name));
      const first=rows.filter(c=>!rars.has(c.rarity)&&rars.add(c.rarity));
      return [...first,...rows.filter(c=>!first.includes(c))].slice(0,CAP[g]+1);
    }).catch(()=>[])));
    const cand=[0,1,2,3].flatMap(k=>lists.map(l=>l[k]).filter(Boolean)),ok=await Promise.all(cand.map(c=>loads(c.src))),count={},out=[];
    cand.forEach((c,i)=>{if(ok[i]&&out.length<4&&(count[c.game]||0)<CAP[c.game]){count[c.game]=(count[c.game]||0)+1;out.push(c)}});
    return out;
  }
  // 580×380 的「手牌」區：兔子卡居中在最前，4 張卡像握在手上的牌往兩側展開（cx,cy 為卡片中心）
  const ZONE={w:580,h:380},RABBIT={cx:290,cy:190,w:210};
  const POS=[{cx:410,cy:196,w:150,r:9},{cx:170,cy:196,w:150,r:-9},{cx:504,cy:232,w:136,r:18},{cx:76,cy:232,w:136,r:-18}];
  const SPARKLE='M0-6L1.4-1.4 6 0 1.4 1.4 0 6-1.4 1.4-6 0-1.4-1.4Z';
  // 通過各點的平滑曲線（Catmull-Rom 轉三次貝茲）
  const smooth=pts=>pts.reduce((d,p,i)=>{
    if(!i)return`M${p[0]} ${p[1]}`;
    const a=pts[i-2]||pts[i-1],b=pts[i-1],c=p,e=pts[i+1]||p;
    return d+` C${b[0]+(c[0]-a[0])/6} ${b[1]+(c[1]-a[1])/6} ${c[0]-(e[0]-b[0])/6} ${c[1]-(e[1]-b[1])/6} ${c[0]} ${c[1]}`;
  },'');
  /* 兔子形象圖：進場跳進來、星星閃爍、偶爾一道流星、游標傾斜卡面與光澤（這是 CardSeek 自己的插畫，不是卡圖） */
  const lively=()=>matchMedia('(prefers-reduced-motion:no-preference)').matches&&!root.hasAttribute('data-cs-paused');
  function runComet(comet){if(!comet||!lively())return;comet.classList.remove('go');void comet.offsetWidth;comet.classList.add('go')}
  function decorateRabbit(art){
    const img=art.querySelector('img');if(!img||art.querySelector('.cs1-tilt'))return;
    const tilt=el('span','cs1-tilt');img.before(tilt);tilt.append(img,el('span','cs1-sheen'));
    // 星點落在星空處，避開兔子本體
    [[18,14,0],[72,8,.9],[88,30,1.7],[10,46,2.4],[30,70,.5],[84,84,1.3],[16,90,3]].forEach(([x,y,d])=>{const t=el('span','cs1-twinkle');t.style.cssText=`left:${x}%;top:${y}%;--d:${d}s`;tilt.append(t)});
    tilt.append(el('span','cs1-shoot'));
    const fine=matchMedia('(hover:hover) and (pointer:fine)');let raf=0;
    art.addEventListener('pointermove',e=>{
      if(!fine.matches||!lively()||raf)return;
      raf=requestAnimationFrame(()=>{raf=0;const r=art.getBoundingClientRect(),x=(e.clientX-r.left)/r.width,y=(e.clientY-r.top)/r.height;
        tilt.style.setProperty('--tx',((x-.5)*12).toFixed(2)+'deg');tilt.style.setProperty('--ty',((.5-y)*10).toFixed(2)+'deg');tilt.style.setProperty('--sx',(x*100).toFixed(1)+'%');tilt.style.setProperty('--sy',(y*100).toFixed(1)+'%')});
    });
    art.addEventListener('pointerenter',()=>{if(fine.matches)runComet($('.cs1-comet'))});
    art.addEventListener('pointerleave',()=>{['--tx','--ty'].forEach(k=>tilt.style.setProperty(k,'0deg'))});
  }
  let lastCard=null;
  function openCard(c,btn){
    lastCard=btn;
    if(typeof window.openCard==='function')window.openCard(c.id);else location.href=`/?game=${encodeURIComponent(c.game)}&card=${encodeURIComponent(c.id)}`;
  }
  function cardBtn(c,i,pos){
    const gn=gameLabel(c.game),b=el('button','cs1-card'),f=el('span','cs1-float'),im=el('img'),cap=el('span','cs1-cap',[gn,c.rarity].filter(Boolean).join(' · '));
    b.type='button';b.setAttribute('aria-label',t('開啟 {name}（{meta}）的卡片詳細資料',{name:c.name||t('這張卡'),meta:`${gn}${c.rarity?' '+c.rarity:''}`}));b.style.setProperty('--i',i);
    if(pos){
      const h=pos.w*88/63;
      b.style.setProperty('--x',(pos.cx-pos.w/2)+'px');b.style.setProperty('--y',(pos.cy-h/2)+'px');b.style.setProperty('--w',pos.w+'px');b.style.setProperty('--r',pos.r+'deg');
      // 進場：從兔子卡背後收成一疊，再像發牌一樣往兩側攤開
      b.style.setProperty('--fx',(RABBIT.cx-pos.cx)+'px');b.style.setProperty('--fy',(RABBIT.cy-pos.cy)+'px');b.style.setProperty('--fr',(-pos.r)+'deg');
      b.style.zIndex=String(4-Math.floor(i/2));
    }
    cap.setAttribute('aria-hidden','true');
    im.src=c.src;im.alt='';im.decoding='async';f.append(im);b.append(f,cap);b.onclick=()=>openCard(c,b);return b;
  }
  // 先擺好兔子卡與星軌（版面不會在卡片到達時跳動），卡片資料回來再發牌進來
  function buildFan(){
    const hero=$('#hero'),art=$('.hero-art');
    if(!hero||$('.cs1-fan'))return null;
    const NS='http://www.w3.org/2000/svg',fan=el('div','cs1-fan'),svg=doc.createElementNS(NS,'svg');
    svg.setAttribute('viewBox',`0 0 ${ZONE.w} ${ZONE.h}`);svg.setAttribute('aria-hidden','true');
    // 一道星軌像皇冠一樣跨過整手牌的上緣，左右各收成一顆星
    const pts=[[8,128],[96,62],[200,24],[290,6],[380,24],[484,62],[572,128]];
    svg.innerHTML=`<defs><linearGradient id="cs1-trail" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${ZONE.w}" y2="0"><stop offset="0" stop-color="#E7BA4C" stop-opacity=".1"/><stop offset=".5" stop-color="#E7BA4C" stop-opacity=".8"/><stop offset="1" stop-color="#E7BA4C" stop-opacity=".1"/></linearGradient></defs>`
      +`<path class="cs1-trail" d="${smooth(pts)}" pathLength="1"/>`
      +pts.map((p,i)=>`<path class="cs1-spark${i===3?' cs1-spark-end':''}" style="--i:${Math.abs(i-3)}" d="${SPARKLE}" transform="translate(${p[0]} ${p[1]}) scale(${i===3?1.5:1-Math.abs(i-3)*.15})"/>`).join('');
    const comet=el('span','cs1-comet');comet.style.offsetPath=`path("${smooth(pts)}")`;
    fan.append(svg,comet);
    hero.append(fan);
    // 兔子卡在寬螢幕時搬進手牌區當主角，窄一點就放回原位
    if(art){
      const home=art.parentElement,next=art.nextSibling,wide=matchMedia('(min-width:1200px)');
      const place=()=>{if(wide.matches){if(art.parentElement!==fan)fan.append(art)}else if(art.parentElement!==home)home.insertBefore(art,next)};
      place();wide.addEventListener('change',place);decorateRabbit(art);
    }
    // 手機：兔子卡先放在標題卡裡（高度先佔好），兩側的卡之後補上
    const intro=$('.hero-intro');
    if(intro){
      const strip=el('div','cs1-strip'),bunny=el('span','cs1-card cs1-strip-rabbit'),bf=el('span','cs1-float'),bi=el('img');
      bunny.setAttribute('aria-hidden','true');bunny.style.setProperty('--i',1);bi.alt='';bf.append(bi);bunny.append(bf);
      strip.append(bunny);intro.append(strip,$('.cs1-replay-m')||'');
    }
    if(root.classList.contains('cs1-play'))setTimeout(()=>runComet(comet),1700);
    return fan;
  }
  // 手牌的卡只在首頁、視窗 ≥1600px 才看得到（1200–1599px 只留兔子卡，look-showcase.css 把卡片 display:none）：其他情況不挑卡、不預載候選圖（省約 4 MB）；之後進到首頁或把視窗拉寬才補挑，只挑一次
  // 樣式表把整個手牌或手機卡帶藏起來時（look-archive.css），不挑卡也不下載兔子圖；之後看得到了，init 的 ResizeObserver 會再呼叫一次
  // 延後 300ms 再確認：開遊戲頁網址時 render() 會短暫閃過 landing，不能因此就挑卡
  const FAN_CARDS_QUERY='(min-width:1600px)';
  let fanLoaded=false,fanTimer=0;
  function loadBunny(){const im=$('.cs1-strip-rabbit img');if(im&&!im.getAttribute('src')&&vis($('.cs1-strip')))im.src='/assets/brand/web/rabbit-explore.webp'}
  function loadFan(){loadBunny();clearTimeout(fanTimer);if(!fanLoaded)fanTimer=setTimeout(()=>{if(fanLoaded||!landing()||!matchMedia(FAN_CARDS_QUERY).matches||!vis($('.cs1-fan')))return;fanLoaded=true;pickCards().then(addCards).catch(()=>{})},300)}
  function addCards(cards){
    const hero=$('#hero'),intro=$('.hero-intro'),fan=$('.cs1-fan');
    if(!hero||!intro||!fan||cards.length<2||fan.querySelector('.cs1-card'))return;
    fan.setAttribute('role','group');fan.setAttribute('aria-label',t('精選高稀有度卡片'));
    cards.forEach((c,i)=>fan.append(cardBtn(c,i,POS[i])));
    // 精確指標的桌面：游標移動時整手牌跟著輕微偏移（視差）
    const fine=matchMedia('(hover:hover) and (pointer:fine)');let raf=0;
    hero.addEventListener('pointermove',e=>{
      if(!fine.matches||!lively()||raf)return;
      raf=requestAnimationFrame(()=>{raf=0;const r=hero.getBoundingClientRect();fan.style.setProperty('--px',((e.clientX-r.left)/r.width*2-1).toFixed(3));fan.style.setProperty('--py',((e.clientY-r.top)/r.height*2-1).toFixed(3))});
    });
    hero.addEventListener('pointerleave',()=>{fan.style.setProperty('--px',0);fan.style.setProperty('--py',0)});
    // 手機和桌面同一個構圖：兔子卡居中、兩側各一張
    const strip=$('.cs1-strip'),bunny=strip?.querySelector('.cs1-strip-rabbit');
    if(strip&&bunny){strip.setAttribute('role','group');strip.setAttribute('aria-label',t('精選高稀有度卡片'));bunny.before(cardBtn(cards[0],0));bunny.after(cardBtn(cards[1],2))}
    // 關閉詳細頁後焦點回到被點的卡
    const m=$('#modal');
    if(m)new MutationObserver(()=>{if(!m.classList.contains('open')&&lastCard&&doc.activeElement===doc.body){lastCard.focus({preventScroll:true});lastCard=null}}).observe(m,{attributes:true,attributeFilter:['class']});
  }

  /* ---------- 4. 聚光燈導覽 ---------- */
  let tour=null;
  const mobile=()=>matchMedia('(max-width:760px)').matches;
  const tourDone=()=>{try{return!!localStorage.getItem(DONE)}catch{return false}};
  // 導覽按鈕（桌面在「版本」那一列、手機在標題小卡內）：沒看過導覽時叫「看導覽」（第一次進站不自動跳出，改由這顆按鈕開始），看過才叫「重看導覽」
  const syncReplayLabel=()=>{const done=tourDone();for(const b of doc.querySelectorAll('.cs1-replay')){b.textContent=done?t('✦ 重看導覽'):t('✦ 看導覽');b.classList.toggle('cs1-replay-new',!done)}};
  const firstVis=sel=>[...doc.querySelectorAll(sel)].find(vis);
  const union=sels=>{
    let r=null;
    sels.forEach(s=>{const e=firstVis(s);if(!e)return;const b=e.getBoundingClientRect();if(!b.width||!b.height)return;
      r=r?{l:Math.min(r.l,b.left),t:Math.min(r.t,b.top),r:Math.max(r.r,b.right),b:Math.max(r.b,b.bottom)}:{l:b.left,t:b.top,r:b.right,b:b.bottom}});
    return r;
  };
  const stepDefs=()=>[
    {t:['#homeSearch','.top .search'],h:t('先從這裡找卡'),p:t('輸入卡名、卡號或系列；也可以點旁邊的範例直接試試。')},
    mobile()?{t:['nav.bottom [data-nav="browse"]'],h:t('點「圖鑑」挑一個遊戲'),p:t('從底部的「圖鑑」選一個作品，直接進入它的圖鑑。')}:{t:['#channels'],h:t('挑一個遊戲開始翻閱'),p:t('選一個作品，直接進入它的圖鑑。')},
    {t:['#homeRails'],h:t('最新、最夯、最熱'),p:t('往下捲依序是最新系列、各遊戲新彈的大獎卡，和本站最多人開的卡；點卡片右下角的像素寶箱可以直接收藏。')},
    {t:['nav.bottom [data-nav="collection"]','header.top .nav [data-nav="collection"]'],h:t('我的收藏'),p:t('卡片上加入收藏的卡，都會集中在這裡。')}
  ].filter(s=>union(s.t));

  const setTourInert=(owner,on)=>{
    if(typeof window.setDialogInert==='function'){window.setDialogInert(owner,on,doc);return}
    const main=$('#main');if(!main)return;
    main.inert=on;if(on)main.setAttribute?.('inert','');else main.removeAttribute?.('inert');
  };
  function closeTour(mark){
    if(!tour)return;
    const t=tour;tour=null;
    doc.removeEventListener('keydown',t.key,true);removeEventListener('resize',t.place);removeEventListener('scroll',t.place,true);t.mo.disconnect();t.ov.remove();
    setTourInert(t.ov,false);
    if(mark){try{localStorage.setItem(DONE,'1')}catch{}syncReplayLabel()}
    // 只在有開啟鈕時還原焦點；自動跳出的導覽關掉後不移到 #main，免得下一次 Tab 跳過「跳到主要內容」
    if(t.back&&t.back.isConnected&&t.back!==doc.body)t.back.focus({preventScroll:true});
  }
  function startTour(opener){
    if(tour||!landing())return;
    const steps=stepDefs();if(steps.length<3)return;
    // 在背景設成 inert 前記住開啟來源，避免瀏覽器先把焦點清掉
    const back=opener&&opener.isConnected!==false?opener:(doc.activeElement&&doc.activeElement!==doc.body?doc.activeElement:null);
    let i=0,raf=0;
    const ov=el('div','cs1-tour'),spot=el('div','cs1-tour-spot'),card=el('div','cs1-tour-card'),head=el('div','cs1-tour-head'),av=el('img'),stepEl=el('p','cs1-tour-step');
    const body=el('div'),title=el('h2','cs1-tour-title'),text=el('p','cs1-tour-text'),foot=el('div','cs1-tour-foot'),dots=el('div','cs1-dots'),btns=el('div','cs1-tour-btns'),skip=el('button','cs1-skip',t('略過')),next=el('button','cs1-next');
    av.src='/assets/brand/web/rabbit-profile-96.webp';av.alt='';av.width=av.height=44;
    title.id='cs1TourTitle';card.setAttribute('role','dialog');card.setAttribute('aria-modal','true');card.setAttribute('aria-labelledby','cs1TourTitle');card.tabIndex=-1;
    body.setAttribute('aria-live','polite');body.append(title,text);dots.setAttribute('aria-hidden','true');steps.forEach(()=>dots.append(el('i')));
    skip.type=next.type='button';btns.append(skip,next);head.append(av,stepEl);foot.append(dots,btns);card.append(head,body,foot);
    const shade=el('div','cs1-tour-shade');ov.append(shade,spot,card);doc.body.append(ov);
    setTourInert(ov,true);
    const place=()=>{
      cancelAnimationFrame(raf);raf=requestAnimationFrame(()=>{
        const r=union(steps[i].t);if(!r)return;
        const vw=innerWidth,vh=innerHeight,pad=8,L=Math.max(4,r.l-pad),T=Math.max(4,r.t-pad),R=Math.min(vw-4,r.r+pad),B=Math.min(vh-4,r.b+pad);
        Object.assign(spot.style,{left:L+'px',top:T+'px',width:Math.max(0,R-L)+'px',height:Math.max(0,B-T)+'px'});
        const cw=card.offsetWidth,ch=card.offsetHeight;
        let top=B+14;if(top+ch>vh-12)top=T-14-ch;if(top<12)top=vh-ch-12;
        card.style.top=top+'px';card.style.left=Math.min(Math.max(12,(L+R)/2-cw/2),vw-cw-12)+'px';
      });
    };
    const show=n=>{
      i=n;const s=steps[i],r=union(s.t);
      if(r&&(r.t<80||r.b>innerHeight-90))firstVis(s.t[0])?.scrollIntoView({block:'center',behavior:'instant'});
      stepEl.textContent=t('第 {i}／{n} 步',{i:i+1,n:steps.length});title.textContent=s.h;text.textContent=s.p;
      next.textContent=i===steps.length-1?t('開始探索'):t('下一步');
      [...dots.children].forEach((d,k)=>d.classList.toggle('on',k===i));
      place();
    };
    next.onclick=()=>i<steps.length-1?show(i+1):closeTour(true);
    skip.onclick=()=>closeTour(true);
    // 點暗幕（卡片以外的地方）等同略過
    shade.onclick=()=>closeTour(true);
    const key=e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();return closeTour(true)}
      if(e.key==='Tab'){const f=[skip,next],k=f.indexOf(doc.activeElement);e.preventDefault();f[(k+(e.shiftKey?-1:1)+f.length)%f.length].focus();return}
      if(/^(Arrow(Left|Right)|\d|r|R)$/.test(e.key)&&!e.metaKey&&!e.ctrlKey&&!e.altKey)e.stopPropagation(); // 不讓預覽切換器的快捷鍵在導覽中誤觸
    };
    // 使用者離開首頁（點進遊戲、搜尋）就自動收起
    const mo=new MutationObserver(()=>{if(!landing())closeTour(true)});mo.observe(doc.body,{attributes:true,attributeFilter:['data-view']});
    tour={ov,key,place,mo,back};
    doc.addEventListener('keydown',key,true);addEventListener('resize',place);addEventListener('scroll',place,true);
    show(0);next.focus({preventScroll:true});
  }

  // 導覽不再自動跳出（桌面、手機都一樣）：它會鎖住整頁、打斷捲動，也擋住使用者第一眼要找的搜尋框。想看的人按「✦ 看導覽」。

  /* ---------- 5. 頂欄 placeholder 縮短（我的收藏摘要已在階段 3 併進卡牆工具列，不再於手機折進「更多工具」） ---------- */
  function shortPlaceholder(){
    // 量實際寬度：頂欄搜尋框的寬度隨頁面與語言變，不能只看視窗寬
    // 用頁面裡的 span 量，不用 canvas：canvas 不吃頁面語言，韓文會量到另一套字型。
    // 每個候選文字各放一個 span：字型晚到、寬度真的變了，ResizeObserver 才會通知，不必每批字型到貨都重量整頁
    for(const q of [$('#q'),$('#heroQ')]){
      if(!q)continue;
      const rulers=[q.placeholder,t('卡名或卡號'),t('搜尋')].map(text=>{const s=el('span','',text);s.setAttribute('aria-hidden','true');s.style.cssText='position:fixed;top:0;left:0;visibility:hidden;white-space:pre';doc.body.append(s);return s});
      // 每幀最多一次：先換字型，下一幀才量寬度，不在通知裡寫完馬上量（會觸發 ResizeObserver loop 錯誤）
      let frame=0;
      const queue=()=>{frame||=requestAnimationFrame(()=>{frame=0;sync()})};
      const sync=()=>{
        if(!q.clientWidth)return;
        const s=getComputedStyle(q),font=`${s.fontWeight} ${s.fontSize} ${s.fontFamily}`,room=q.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight);
        if(rulers[0].dataset.font!==font){for(const r of rulers)r.style.font=r.dataset.font=font;return queue()}
        const text=rulers.find(r=>r.getBoundingClientRect().width<=room)?.textContent||'';if(q.placeholder!==text)q.placeholder=text;
      };
      const watch=new ResizeObserver(queue);for(const node of [q,...rulers])watch.observe(node);
    }
  }

  function init(){
    splitTitle();syncNav();shortPlaceholder();
    // 重看導覽：桌面在「版本」那一列，手機在標題小卡內
    const mk=(cls)=>{const b=el('button',cls,t('✦ 重看導覽'));b.type='button';b.classList.add('cs1-replay');b.onclick=()=>startTour(b);return b};
    $('.browse-regions')?.append(mk(''));
    $('.hero-intro')?.append(mk('cs1-replay-m'));syncReplayLabel();
    new MutationObserver(()=>{picked=null;syncNav();loadFan()}).observe(doc.body,{attributes:true,attributeFilter:['data-view']});
    new MutationObserver(syncNav).observe(doc.body,{attributes:true,attributeFilter:['data-side']});
    new MutationObserver(syncNav).observe(doc.body,{subtree:true,attributes:true,attributeFilter:['open']});doc.addEventListener('close',syncNav,true);
    doc.querySelectorAll('[data-nav="home"],[data-nav="search"],[data-nav="browse"]').forEach(b=>b.addEventListener('click',()=>{picked=b.dataset.nav==='browse'?'browse':'home';syncNav()}));matchMedia(FAN_CARDS_QUERY).addEventListener('change',loadFan);
    // 桌機浮動快捷列：往下滑約一格滾輪才升起，樣式表同時收起頂欄（站長 12-23：常駐太擋視線）；離首頁立即隱藏
    const fab=$('#homeFabBar');
    if(fab){
      let pastHero=false;
      const syncFab=()=>{fab.classList.toggle('is-on',pastHero&&landing()&&!doc.body.dataset.side)};
      const onScroll=()=>{const next=window.scrollY>60;if(next!==pastHero){pastHero=next;syncFab()}};syncFab();
      window.addEventListener('scroll',onScroll,{passive:true});onScroll();
      new MutationObserver(syncFab).observe(doc.body,{attributes:true,attributeFilter:['data-view','data-side']});
    }
    buildFan();const seen=new ResizeObserver(loadFan);doc.querySelectorAll('.cs1-fan,.cs1-strip').forEach(n=>seen.observe(n));loadFan();
    // catalog-layout.css 替遊戲頁預留系列列與系列面板的高度；8 秒後仍沒出現就收回，避免留白。目錄還沒回來（或失敗等重試）時位置照留，卡牆還空著就先放骨架；之後由 index.html 放行
    setTimeout(()=>{if(doc.body.dataset.view==='game'&&window.catalogLoad!=='ready'){if(!$('#cards')?.firstChild)window.setCardDisplayState?.('loading',window.I18N?.t?.('讀取中…')||'讀取中…');return}root.classList.add('cs-tools-ready');if(!$('#seriesBand'))root.classList.add('cs-no-hold-band');if(!$('#selectedProduct')?.firstChild)root.classList.add('cs-no-hold-panel')},8000);
  }
  ready(()=>{try{init()}catch(e){}});
  window.csPreview1={startTour,closeTour};
  window.csStartTour=()=>startTour();
})();
