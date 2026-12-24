// 價格分頁的互動時間軸（ADR 0042 的讀取端）：把 /api/cards/:id/price-history 與 market 回應畫成「可拖動日期、數字跟著變」的走勢。
// 只是平台參考價，不是成交價或台灣行情。每條線只屬於一張實體卡＋來源＋版本，不合併；走勢完全相同的版本才併成一個選項。
// 快照只在價格變動時才寫，沒紀錄的日子沿用前一筆並照實標示，所以線是階梯，不是推測的斜線。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  function localPrice(v,tight){return typeof I18N!=='undefined'&&I18N.money?I18N.money(v,tight):`NT$${tight?'':' '}${Math.round(Number(v)).toLocaleString('en-US')}`}
  const DAY_MS=86400000,STALE_DAYS=7,MIN_LOW=0.1,GAP_RATIO=3;let seq=0;
  const SOURCES={cardmarket:{market:'Cardmarket',seller:t('歐洲'),plain:t('歐洲 Cardmarket')},tcgplayer:{market:'TCGplayer',seller:t('美國'),plain:t('美國 TCGplayer')}};
  const sourceInfo=p=>p==='cardmarket'?{market:'Cardmarket',seller:t('歐洲'),plain:t('歐洲 Cardmarket')}:p==='tcgplayer'?{market:'TCGplayer',seller:t('美國'),plain:t('美國 TCGplayer')}:{market:p,seller:'',plain:p};
  const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const ms=date=>{const match=/^(\d{4})-(\d{2})-(\d{2})/.exec(String(date||''));return match?Date.UTC(+match[1],+match[2]-1,+match[3]):NaN};
  const iso=time=>new Date(time).toISOString().slice(0,10),md=time=>iso(time).slice(5);
  const ntd=value=>localPrice(value);
  const weekdays=()=>[t('日'),t('一'),t('二'),t('三'),t('四'),t('五'),t('六')];
  const dayText=time=>t('{date}（{day}）',{date:iso(time),day:weekdays()[new Date(time).getUTCDay()]});
  // 來源標的更新時間，固定用台北時間；封存的舊紀錄沒有時間就不顯示
  const sourceTime=value=>{const time=new Date(value||NaN);if(Number.isNaN(time.getTime()))return '';const taipei=new Date(time.getTime()+8*3600000).toISOString();return `${taipei.slice(5,10)} ${taipei.slice(11,16)}`};

  // 純函式：一條線的紀錄（依日期排序、同日取最後一筆，並接上比快照新的即時價）。
  function linePoints(item,live){
    const byDate=new Map();
    for(const point of Array.isArray(item?.points)?item.points:[]){const time=ms(point?.date),twd=Number(point?.amountTwd);if(Number.isFinite(time)&&point?.amountTwd!=null&&Number.isFinite(twd)&&twd>0)byDate.set(time,{time,twd,amount:Number(point.amount),observedAt:point.observedAt||null})}
    // 即時價的日期算台北時間，才會和畫面上的來源更新時間同一天
    const observed=new Date(live?.observedAt||NaN).getTime(),liveTime=Number.isNaN(observed)?NaN:ms(new Date(observed+8*3600000).toISOString()),liveTwd=Number(live?.priceTwd),top=Math.max(0,...byDate.keys());
    // 快照日期是 UTC、即時價是台北日：同一筆觀測會差一天，價格相同就不另加一個平盤點，但更新最後一點台幣換算價讓圖表與頭條一致
    const repeat=top>0&&liveTime-top===DAY_MS&&Math.abs(byDate.get(top).amount-Number(live?.amount))<.005;
    if(live&&Number.isFinite(liveTime)&&Number.isFinite(liveTwd)&&liveTwd>0){
      const targetTime=repeat?top:(top>liveTime?NaN:liveTime);
      if(Number.isFinite(targetTime))byDate.set(targetTime,{...(byDate.get(targetTime)||{}),time:targetTime,twd:liveTwd,amount:Number(live.amount),observedAt:live.observedAt});
    }
    return [...byDate.values()].sort((a,b)=>a.time-b.time);
  }
  const isTcgcsvItem=item=>item?.channel==='tcgcsv'||/^tcgcsv-/i.test(String(item?.rawVariant||''));
  const findRecord=(records,item,type)=>records.find(r=>r.priceType===type&&r.market===SOURCES[item.provider]?.market&&(r.variant||'')===(item.variant||'')&&(item.cardId?Boolean(r.cardId)&&String(r.cardId)===String(item.cardId):!r.cardId)&&!(isTcgcsvItem(item)&&r.provider==='tcgdex'));
  const matchesPreferred=(line,pref)=>{
    if(!pref)return false;
    if(pref.provider&&line.provider!==pref.provider)return false;
    if(pref.cardId&&String(line.cardId||'')!==String(pref.cardId))return false;
    if(pref.rawVariant&&line.rawVariant&&line.rawVariant!==pref.rawVariant)return false;
    if(pref.variant&&!line.variants.includes(pref.variant))return false;
    return true;
  };
  // 純函式：API 回應 → 可選的線。重複走勢併成一個選項；已停更的來源在有其他線時不列，但絕不刪掉頭條正在顯示的那條線（preferredLine）。
  function model(history,market,options={}){
    const records=Array.isArray(market?.records)?market.records:[],find=(item,type)=>findRecord(records,item,type),pref=options.preferredLine||null;
    let lines=(Array.isArray(history?.series)?history.series:[]).map(item=>{
      const current=find(item,'market'),low=find(item,'listing'),points=linePoints(item,current),amount=Number(points.at(-1)?.amount),lowAmount=Number(low?.amount);
      const fx=Number(history?.meta?.exchangeRates?.rates?.[item.currency]),rate=fx>0?fx:Number(current?.priceTwd)/Number(current?.amount),average=value=>Number(value)>=MIN_LOW&&rate>0?Math.round(Number(value)*rate):null;
      const rawVariant=item.rawVariant||item.variant||'',channel=item.channel||(isTcgcsvItem(item)?'tcgcsv':'');
      return {avg7:average(current?.avg7),avg30:average(current?.avg30),cardId:item.cardId,region:item.region,provider:item.provider,variants:[item.variant||''],rawVariant,channel,points,low:low&&lowAmount>=MIN_LOW&&low.priceTwd!=null?Number(low.priceTwd):null,gap:low&&lowAmount>=MIN_LOW&&amount/lowAmount>=GAP_RATIO?Math.round(amount/lowAmount):0,currency:item.currency,observedAt:current?.observedAt||null};
    }).filter(line=>line.points.length);
    if(lines.some(line=>line.points.length>=2))lines=lines.filter(line=>line.points.length>=2||matchesPreferred(line,pref));
    const newest=Math.max(...lines.map(line=>line.points.at(-1).time),0);
    lines=lines.filter(line=>newest-line.points.at(-1).time<STALE_DAYS*DAY_MS||matchesPreferred(line,pref));
    const merged=new Map();
    for(const line of lines){const key=JSON.stringify([line.cardId,line.provider,line.channel||'',line.points.map(p=>[p.time,p.twd])]),same=merged.get(key);if(same)same.variants.push(...line.variants);else merged.set(key,line)}
    const out=[...merged.values()],regions=new Set(out.map(line=>line.region)),sources=new Set(out.map(line=>line.provider));
    const prefIndex=pref?out.findIndex(line=>matchesPreferred(line,pref)):-1;
    if(prefIndex>0){const [chosen]=out.splice(prefIndex,1);out.unshift(chosen)}
    const showRegion=(region,set,cardRegion)=>Boolean(region)&&(set.size>1||(Boolean(cardRegion)&&region!==cardRegion));
    for(const line of out){
      const variant=line.variants.map(v=>v&&(options.variantLabel?options.variantLabel(v):v)).filter(Boolean).join('／');
      const regionText=options.regionLabel?options.regionLabel(line.region):line.region;
      line.otherRegion=line.region&&options.cardRegion&&line.region!==options.cardRegion?(regionText||line.region):'';
      line.label=[showRegion(line.region,regions,options.cardRegion)&&regionText,sources.size>1&&SOURCES[line.provider]?.market,variant].filter(Boolean).join(' · ')||t('參考價');
      line.days=expand(line.points);
    }
    return out;
  }
  // 純函式：每天一個點，沒紀錄的日子沿用前一筆。
  function expand(points){
    const days=[];let at=0;
    for(let time=points[0].time;time<=points.at(-1).time;time+=DAY_MS){while(at+1<points.length&&points[at+1].time<=time)at++;days.push({time,twd:points[at].twd,fresh:points[at].time===time,from:points[at].time,observedAt:points[at].observedAt||null,amount:points[at].amount})}
    return days;
  }
  // 純函式：和範圍起點相比的白話句。days＝兩天之間的每一天；中間有 3 倍以上的跳動時漲跌幅不可信，不寫（和頭條同一條規則）。
  function compareText(start,current,days=[]){
    const diff=current.twd-start.twd,pct=Math.round(Math.abs(diff)/start.twd*100),label=md(start.time);
    if(current.time===start.time)return {tone:'flat',text:t('這是 {date} 的起點',{date:label})};
    if(biggestJump(days))return {tone:'flat',text:t('價格紀錄有異常，暫不顯示漲跌')};
    if(!diff)return {tone:'flat',text:t('和 {date} 一樣',{date:label})};
    return diff<0?{tone:'down',text:t('比 {date} 便宜 {amount}（↓ {pct}%）',{date:label,amount:ntd(-diff),pct})}:{tone:'up',text:t('比 {date} 貴 {amount}（↑ {pct}%）',{date:label,amount:ntd(diff),pct})};
  }
  // 純函式：這段範圍的重點日。
  function highlights(days,start){
    let worst=-1,hi=start,lo=start;
    for(let i=start;i<days.length;i++){if(days[i].twd>days[hi].twd)hi=i;if(days[i].twd<days[lo].twd)lo=i;if(i>start&&days[i].twd<days[i-1].twd&&(worst<0||days[i].twd-days[i-1].twd<days[worst].twd-days[worst-1].twd))worst=i}
    return [worst>=0&&{index:worst,text:t('跌最多的一天 {date}（−{amount}）',{date:md(days[worst].time),amount:ntd(days[worst-1].twd-days[worst].twd)})},days[hi].twd!==days[lo].twd&&{index:hi,text:t('最高 {amount}',{amount:ntd(days[hi].twd)})},days[hi].twd!==days[lo].twd&&{index:lo,text:t('最低 {amount}',{amount:ntd(days[lo].twd)})}].filter(Boolean);
  }
  // 純函式：範圍選項（資料夠長才出現）。
  const rangeOptions=count=>[count>8&&{days:7,label:t('7 天')},count>31&&{days:30,label:t('30 天')},count>91&&{days:90,label:t('90 天')},count>8&&{days:0,label:t('全部')}].filter(Boolean);

  // 純函式：最新價和近 30 天平均相比的白話句；差不到 5% 算差不多。
  function versusAverage(twd,avg30){if(!avg30)return '';const pct=Math.round((twd-avg30)/avg30*100);return Math.abs(pct)<5?t('和近 30 天平均差不多'):pct>0?t('比近 30 天平均貴 {pct}%，可能剛被拉高，別只看這個數字',{pct}):t('比近 30 天平均便宜 {pct}%',{pct:-pct})}
  // 純函式：事件分成圖上範圍內（可跳過去）和最新一天之後（即將發生）。
  function eventsIn(events,days,start){const items=[];for(const event of Array.isArray(events)?events:[]){const time=ms(event?.date);if(!Number.isFinite(time)||!/^https:\/\//.test(String(event.url||'')))continue;const index=days.findIndex(day=>day.time===time);if(index>=start)items.push({...event,index});else if(time>days.at(-1).time)items.push({...event,index:-1})}return items}
  // 純函式：X 軸日期刻度的位置，頭尾都有、不重複。
  const dateTicks=(from,to,count)=>[...new Set(Array.from({length:count},(_,i)=>Math.round(from+(to-from)*i/(count-1))))];

  // 純函式：播放一段要多久。進場只掃過一次，要短，才不會擋住要看的數字；按播放才慢慢看。
  const sweepMs=(steps,quick)=>quick?Math.max(700,Math.min(1600,steps*60)):Math.max(1800,Math.min(6000,steps*240));

  const SYMBOLS={EUR:'€',USD:'$'},MIN_BARS={week:2,month:3};
  const original=(amount,currency)=>Number.isFinite(Number(amount))?`${SYMBOLS[currency]||`${currency} `}${Number(amount).toFixed(2)}`:'';
  const signed=(diff,base)=>`${diff>=0?'+':'−'}${ntd(Math.abs(diff))}${biggestJump([{twd:base},{twd:base+diff}])?'':`（${diff>=0?'+':'−'}${Math.round(Math.abs(diff)/base*100)}%）`}`;
  // 純函式：每週（週一起算）或每月一根，由每日參考價算出，不是真實成交。
  function periodBars(days,kind){
    const bars=[];
    for(const day of days){
      const key=kind==='month'?iso(day.time).slice(0,7):iso(day.time-((new Date(day.time).getUTCDay()+6)%7)*DAY_MS);
      let bar=bars.at(-1);
      if(!bar||bar.key!==key){bar={key,first:day.time,last:day.time,open:day.twd,high:day.twd,low:day.twd,close:day.twd};bars.push(bar)}
      bar.last=day.time;bar.high=Math.max(bar.high,day.twd);bar.low=Math.min(bar.low,day.twd);bar.close=day.twd;
    }
    return bars;
  }
  // 純函式：近 n 天平均，天數不夠的位置是 null。
  const movingAverage=(days,n)=>days.map((_,i)=>i+1<n?null:days.slice(i+1-n,i+1).reduce((sum,day)=>sum+day.twd,0)/n);
  // 純函式：相鄰兩筆紀錄差 3 倍以上的最大一次跳動，通常代表成交稀少。
  function biggestJump(points){
    let best=null;
    for(let i=1;i<points.length;i++){const ratio=Math.max(points[i].twd/points[i-1].twd,points[i-1].twd/points[i].twd);if(ratio>=3&&(!best||ratio>best.ratio))best={ratio,time:points[i].time,from:points[i-1].twd,to:points[i].twd}}
    return best;
  }
  // 純函式：每筆紀錄，新的在前。
  const recordRows=(points,currency)=>points.map((point,i)=>({date:dayText(point.time),twd:ntd(point.twd),original:original(point.amount,currency),change:i?signed(point.twd-points[i-1].twd,points[i-1].twd):t('第一筆'),observed:sourceTime(point.observedAt)})).reverse();
  // 純函式：平台商品頁。TCGplayer 用商品編號；Cardmarket 只收 cardmarket.com 的 https 連結（紀錄的 sourceUrl 多半是 TCGdex 頁，不能標成 Cardmarket）。沒有就回 null，改用搜尋頁。
  const productUrl=(provider,record)=>provider==='tcgplayer'&&record?.idProduct!=null&&record.idProduct!==''?`https://www.tcgplayer.com/product/${encodeURIComponent(record.idProduct)}`:provider==='cardmarket'&&/^https:\/\/([a-z0-9-]+\.)*cardmarket\.com\//i.test(String(record?.sourceUrl||''))?String(record.sourceUrl):null;
  // 純函式：各平台現況。太久沒更新的價格分開列，不和近期價格放在一起比。
  function platformSummary(history,options={}){
    const records=Array.isArray(options.market?.records)?options.market.records:[],series=(Array.isArray(history?.series)?history.series:[]).map(item=>{const record=findRecord(records,item,'market'),points=linePoints(item,record);return {item,record,last:points.at(-1)}}).filter(row=>row.last&&SOURCES[row.item.provider]);
    const newest=Math.max(...series.map(row=>row.last.time),0),regions=new Set(series.map(row=>row.item.region));
    const showRegion=region=>Boolean(region)&&(regions.size>1||(Boolean(options.cardRegion)&&region!==options.cardRegion));
    const rows=series.map(({item,record,last})=>({url:productUrl(item.provider,record),provider:item.provider,market:SOURCES[item.provider].market,region:item.region||'',regionName:item.region&&options.regionLabel?options.regionLabel(item.region):(item.region||''),cardId:item.cardId||'',variant:item.variant||'',label:[showRegion(item.region)&&(options.regionLabel?options.regionLabel(item.region):item.region),item.variant?(options.variantLabel?options.variantLabel(item.variant):item.variant):t('版本未標示')].filter(Boolean).join(' · '),twd:ntd(last.twd),twdNum:last.twd,original:original(last.amount,item.currency),time:last.time,recent:newest-last.time<STALE_DAYS*DAY_MS}));
    const recent=rows.filter(row=>row.recent),stale=rows.filter(row=>!row.recent),names=[...new Set(recent.map(row=>row.market))],stopped=[...new Set(stale.map(row=>row.market))].filter(name=>!names.includes(name));
    const lastOf=name=>md(Math.max(...stale.filter(row=>row.market===name).map(row=>row.time)));
    const text=stopped.length?t('目前只有 {active} 是近期價格，{stopped}，不能直接比。',{active:names.join('、'),stopped:stopped.map(name=>t('{name} 停在 {date}',{name,date:lastOf(name)})).join('、')}):names.length>1?t('{names} 都有近期價格，但市場不同，只能當參考。',{names:names.join(t(' 和 '))}):t('目前只有 {name} 有近期價格。',{name:names[0]||t('一個平台')});
    return {text,recent,stale};
  }
  // 平台搜尋頁，不是該卡的精確商品頁，所以文字要寫「搜尋」。
  const searchUrl=(provider,name)=>provider==='cardmarket'?`https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=${encodeURIComponent(name)}`:`https://www.tcgplayer.com/search/pokemon/product?q=${encodeURIComponent(name)}`;
  // 純函式：SNKRDUNK（日本）的搜尋頁外連，P4(b)。只在瀏覽器組網址、讓使用者自己點開；本站的程式不對 SNKRDUNK 發任何請求（站長另外收集的開價由 /api/snkrdunk-prices 提供，見 ADR 0068）。
  // 關鍵字＝卡名（優先日文名，沒有才用英文名）＋卡號；沒有卡名就不給連結，只有卡號搜不準。
  // 遊戲王的 officialCardNumber 是卡片密碼（數字），賣家標題寫卡面卡號（IGAS-JP000）；依賣場地區挑對應版本的卡號，沒有該地區版本就取第一個有卡號的版本。
  const printedNumber=(card,regions=['JP'])=>{const printings=(card?.printings||[]).filter(printing=>printing?.localCardNumber);if(/^yugioh-/.test(String(card?.id||'')))return String((regions.map(region=>printings.find(printing=>printing.region===region)).find(Boolean)||printings[0])?.localCardNumber||'').trim();return String(card?.officialCardNumber||printings[0]?.localCardNumber||'').trim()};
  const snkrdunkUrl=(card,cardNumber)=>{const name=String(card?.nameJa||card?.nameEn||'').trim();if(!name)return null;const number=String(cardNumber||printedNumber(card)).trim();return `https://snkrdunk.com/search?keywords=${encodeURIComponent([name,number].filter(Boolean).join(' '))}`};
  // 到其他賣場搜這張卡：只放搜尋連結，不讀對方資料（條款查證見 docs/research/shop-scraping-terms-20261201.md）；日本賣場用日文名，台灣賣場用中文名，都加卡號。
  // 遊々亭依遊戲分站，沒有賣的遊戲（排球少年、七龍珠）不放；它拒絕提供資料，所以只連過去。
  const YUYUTEI={pokemon:'poc',onepiece:'opc',yugioh:'ygo','weiss-schwarz':'ws','union-arena':'ua'};
  const SHOP_SEARCH=[
    ['jp','メルカリ',q=>`https://jp.mercari.com/search?keyword=${q}`],
    ['jp',t('悠悠亭'),(q,game)=>`https://yuyu-tei.jp/sell/${YUYUTEI[game]}/s/search?search_word=${q}`,Object.keys(YUYUTEI)],
    ['jp',t('駿河屋'),q=>`https://www.suruga-ya.jp/search?search_word=${q}`],
    ['jp','晴れる屋2',q=>`https://www.hareruya2.com/search?q=${q}`,['pokemon']],
    ['tw',t('露天'),q=>`https://www.ruten.com.tw/find/?q=${q}`],
    ['tw',t('蝦皮'),q=>`https://shopee.tw/search?keyword=${q}`],
    ['tw',t('Yahoo拍賣'),q=>`https://tw.bid.yahoo.com/search/auction/product?p=${q}`]
  ];
  function shopSearchLinks(card,gameId){
    const number=printedNumber(card),game=String(gameId?.id||gameId||card?.game?.id||card?.game||'');
    // 日本賣家標題不寫英文名；沒有日文名時只用卡號搜。
    const words={jp:card?.nameJa?[card.nameJa,number]:[number||card?.nameEn],tw:[card?.nameZh||card?.nameJa||card?.nameEn,number]};
    return SHOP_SEARCH.filter(([,, ,only])=>!only||only.includes(game)).map(([region,label,url])=>{const q=words[region].map(w=>String(w||'').replace(/[<>＜＞]/g,'').trim()).filter(Boolean).join(' ');return q?{region,label,url:url(encodeURIComponent(q),game)}:null}).filter(Boolean);
  }
  const shopSearchMarkup=(card,gameId)=>{const links=shopSearchLinks(card,gameId);if(!links.length)return '';const group=(region,title)=>{const l=links.filter(x=>x.region===region);return l.length?`<p class="ptl-shop-search-label">${title}</p><div class="ptl-shop-search">${l.map(x=>`<a class="ptl-ext-link" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.label)}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a>`).join('')}</div>`:''};return `<div class="ptl-now ptl-shop-links"><h4>${t('到賣場搜這張卡')}</h4><p class="meta">${t('只是搜尋連結，CardSeek 不讀取也不顯示這些賣場的價格；搜尋結果不一定都是這張卡。')}</p>${group('jp',t('日本'))}${group('tw',t('台灣'))}</div>`};
  const snkrdunkItemUrl=item=>/^\d{1,12}$/.test(String(item))?`https://snkrdunk.com/apparels/${item}`:null;
  const snkrdunkMarkup=(card,cardNumber,gameId,{includeShops=true}={})=>{const url=snkrdunkUrl(card,cardNumber);return (url?`<div class="ptl-now ptl-snkrdunk"><h4>${t('日本行情')}</h4><p class="meta">${t('SNKRDUNK 是日本的交易平台。CardSeek 和它沒有合作關係，價格以它的網站為準。')}</p><a class="ptl-ext-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t('到 SNKRDUNK 查看')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a></div>`:'')+(includeShops?shopSearchMarkup(card,gameId):'')};
  const gradedSearchUrl=(name,number)=>`https://www.ebay.com/sch/i.html?_nkw=${encodeURIComponent([name,number,'PSA 10'].filter(Boolean).join(' '))}&LH_Sold=1&LH_Complete=1`;
  const gradedSearchLink=card=>{const name=String(card?.nameEn||card?.nameJa||card?.nameZh||'').trim();if(!name)return '';const number=printedNumber(card,['US','EU','JP']);return `<p class="ptl-graded-search"><a class="ptl-ext-link" href="${esc(gradedSearchUrl(name,number))}" target="_blank" rel="noopener noreferrer">${t('到 eBay 查 PSA 10 已成交')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a></p>`};
  // 時間軸滑桿的無障礙讀數（aria-valuetext），讓螢幕閱讀器報出日期與新台幣金額，而非純索引數字
  const rangeValueText=day=>day?t('{date}，{amount}',{date:dayText(day.time),amount:ntd(day.twd)}):'';
  const barValueText=(bar,period)=>bar?(period==='month'?t('這個月 {from} 到 {to}，{amount}',{from:md(bar.first),to:md(bar.last),amount:ntd(bar.close)}):t('這週 {from} 到 {to}，{amount}',{from:md(bar.first),to:md(bar.last),amount:ntd(bar.close)})):'';

  const motionOff=()=>{if(root.matchMedia?.('(prefers-reduced-motion:reduce)').matches)return true;if(root.document?.documentElement?.hasAttribute?.('data-cs-paused'))return true;try{return /^(1|true)$/.test(root.localStorage.getItem('cardscope-motion-paused')||'')}catch{return false}};
  const PLAY='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3l12 7-12 7z" fill="currentColor"/></svg>',PAUSE='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3h4v14H5zM11 3h4v14h-4z" fill="currentColor"/></svg>';

  function mount(slot,lines,options){
    const off=motionOff(),gid=`ptl-fill-${++seq}`,notes=options.shared?`<div class="ptl-warn">${t('這張卡的價格和其他卡共用同一筆商品資料，可能不是這張卡自己的價格。')}</div>`:'';
    let line=lines[0],start=0,shownStart=0,shownLo=0,shownHi=0,index=0,pos=0,dotY=null,pin=null,shown=0,timer=0,tween=0,dragging=false,zoom=0,period='day',bars=[],barAt=0;const avgOn={5:true,20:false};
    slot.innerHTML=`<div class="ptl-head"><div class="ptl-readout"><div class="ptl-readout-row"><span class="ptl-when" data-r="when"></span><b class="ptl-val" data-r="big"></b><span class="ptl-say" data-r="say" aria-live="polite"></span></div><div class="ptl-held" data-r="prev"></div><dl class="ptl-cells"><div><dt>${t('原幣')}</dt><dd data-r="cOrig"></dd></div><div><dt>${t('來源更新（台北）')}</dt><dd data-r="cSrc"></dd></div><div><dt>${t('狀態')}</dt><dd data-r="cState"></dd></div><div><dt>${t('當天事件')}</dt><dd data-r="cEvent"></dd></div></dl></div></div><p class="ptl-plain" data-r="plain"></p><div data-r="jump"></div><div data-r="trend"><div class="ptl-top">${lines.length>1?`<div class="ptl-lines" data-r="lines" role="group" aria-label="${esc(t('選擇版本'))}">${lines.map((item,i)=>`<button type="button" class="ptl-chip${i?'':' on'}" data-line="${i}" aria-pressed="${!i}">${esc(item.label)}</button>`).join('')}</div>`:''}<div class="ptl-seg" data-r="ranges" role="group" aria-label="${esc(t('時間範圍'))}"></div></div><div class="ptl-short" data-r="barNote" hidden></div><div data-r="chartArea"><div class="ptl-chart" data-r="chart"><svg data-r="svg" aria-hidden="true"><defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#211C17" stop-opacity=".16"/><stop offset="1" stop-color="#211C17" stop-opacity="0"/></linearGradient></defs><g data-r="base"></g><rect class="ptl-band" data-r="band"/><line class="ptl-pin" data-r="pinLine"/><path class="ptl-past" data-r="past"/><line class="ptl-guide" data-r="guide"/><circle class="ptl-ring" data-r="ring" r="8"/><circle class="ptl-dot" data-r="dot" r="8"/><rect class="ptl-tip" data-r="tip" y="2" height="24" rx="4"/><text class="ptl-tip-text" data-r="tipText" y="19" text-anchor="middle"></text></svg></div><div class="ptl-controls"><button type="button" class="ptl-play" data-r="play"></button><input data-r="range" type="range" aria-label="${esc(t('拖動時間軸選日期'))}"></div><details class="ptl-howto"><summary>${t('ⓘ 圖表怎麼看')}</summary><p class="ptl-caption" data-r="caption"></p></details><details class="ptl-bar-detail" data-r="barOnly" hidden><summary>${t('看這段的最高和最低')}</summary><p data-r="barText"></p></details></div><details class="ptl-adv"><summary>${t('進階分析')}</summary><div class="ptl-adv-body"><div class="ptl-seg" data-r="period" role="group" aria-label="${esc(t('圖表粒度'))}"><button type="button" class="ptl-seg-btn on" data-period="day" aria-pressed="true">${t('每天')}</button><button type="button" class="ptl-seg-btn" data-period="week" aria-pressed="false">${t('每週')}</button><button type="button" class="ptl-seg-btn" data-period="month" aria-pressed="false">${t('每月')}</button></div><div class="ptl-avgs" data-r="avgs" role="group" aria-label="${esc(t('平均線'))}"></div><button type="button" class="ptl-chip" data-r="pin" aria-pressed="false"></button></div></details><div class="ptl-events" data-r="events"></div></div><div data-r="short" class="ptl-short" hidden>${t('才剛開始記錄這張卡的價格，還看不出漲跌。')}</div>${notes}<details class="ptl-rec-details ptl-market-details" data-r="market"><summary data-r="marketTitle">${t('這個版本的行情')}</summary><section class="ptl-now ptl-market"><div data-r="low"></div></section></details><div data-r="records"></div>`;
    const $=name=>slot.querySelector(`[data-r="${name}"]`),pad={l:66,r:14,t:32,b:26},events=options.events||[];
    const last=()=>line.days.length-1;
    const domain=()=>{const values=line.days.slice(start).map(d=>d.twd);return [Math.min(...values),Math.max(...values)]};
    // Y 軸標籤靠右對齊在 pad.l-6；12px 數字每字約 6.6px。韓圓等長金額（₩10,000,000）放不下時加寬左邊留白。
    const axisPad=(hi,lo)=>Math.max(66,Math.ceil(Math.max(ntd(hi).length,ntd(lo).length)*6.6+16));
    const geometry=()=>{const W=$('chart').clientWidth||500,H=$('svg').clientHeight||200,lo=shownLo,hi=shownHi;pad.l=axisPad(hi,lo);const margin=(hi-lo||hi*.1)*.12;return {W,H,lo,hi,x:i=>pad.l+(W-pad.l-pad.r)*(i-shownStart)/Math.max(last()-shownStart,1),y:v=>pad.t+(H-pad.t-pad.b)*(1-(v-(lo-margin))/((hi+margin)-(lo-margin)))}};
    const attrs=(node,values)=>{for(const key in values)node.setAttribute(key,values[key])};
    // 讀數小格：固定四格，沒有的寫「—」，高度固定，拖動時版面不會跳
    const cells=(...texts)=>['cOrig','cSrc','cState','cEvent'].forEach((name,i)=>{const node=$(name);node.textContent=texts[i]||'—';node.title=texts[i]||''});
    // 提示框寬度優先量實際字寬，量不到（元素隱藏或沒有排版）才退回估算
    const tipWidth=label=>{const text=$('tipText');text.textContent=label;let width=0;try{width=text.getComputedTextLength()}catch{}return (width>0?width:label.length*7.6)+16};
    // 範圍內最高、最低點標小圓點與價格，平盤不標；透明大圓是點擊範圍，點了跳到那天
    const extremes=(g,from)=>{let hi=from,lo=from;for(let i=from;i<=last();i++){if(line.days[i].twd>line.days[hi].twd)hi=i;if(line.days[i].twd<line.days[lo].twd)lo=i}if(line.days[hi].twd===line.days[lo].twd)return '';return [[hi,-9],[lo,17]].map(([i,dy])=>{const x=g.x(i),y=g.y(line.days[i].twd),nearLeft=x<pad.l+42,nearRight=x>g.W-pad.r-42,anchor=nearLeft?'start':nearRight?'end':'middle',tx=nearLeft?Math.max(pad.l+8,x+6):nearRight?Math.min(g.W-pad.r-4,x-6):x;return `<circle class="ptl-ext" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4"/><text class="ptl-ext-text" x="${tx.toFixed(1)}" y="${(y+dy).toFixed(1)}" text-anchor="${anchor}" paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round">${esc(ntd(line.days[i].twd))}</text><circle class="ptl-ext-hit" data-i="${i}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="14"/>`}).join('')};
    // 線尾實心圓點標「現在在這裡」；左上角寫這段範圍的漲跌（紅漲綠跌），和 TCGplayer／Collectr 一樣一眼看出整段方向
    const ends=(g,from)=>{const first=line.days[from],now=line.days[last()],diff=now.twd-first.twd,pct=first.twd?Math.abs(diff)/first.twd*100:0,jump=biggestJump(line.days.slice(from)),tone=pct<0.5?'flat':diff>0?'up':'down',p=pct<10?pct.toFixed(1):Math.round(pct),text=jump?'':tone==='flat'?t('這段持平'):diff>0?t('這段 ↑ {pct}%',{pct:p}):t('這段 ↓ {pct}%',{pct:p});return `<circle class="ptl-end" cx="${g.x(last()).toFixed(1)}" cy="${g.y(now.twd).toFixed(1)}" r="5"/><text class="ptl-corner ${tone}" x="${pad.l}" y="14">${esc(text)}</text>`};
    const path=(g,from,to)=>{let d='';for(let i=from;i<=to;i++){const x=g.x(i).toFixed(1),y=g.y(line.days[i].twd).toFixed(1);d+=i===from?`M${x} ${y}`:`L${x} ${g.y(line.days[i-1].twd).toFixed(1)}L${x} ${y}`}return d};
    // 底圖（軸、線、紀錄點）只在範圍或尺寸變動時重畫；播放時每格只動讀數頭，手機才跑得順。
    function drawBase(){
      if(line.days.length<2)return;
      if(period!=='day')return drawBars();
      const g=geometry(),from=Math.max(0,Math.ceil(shownStart)),whole=path(g,from,last()),base=g.H-pad.b,yTicks=Math.round(g.hi)===Math.round(g.lo)?[g.hi]:[g.hi,(g.hi+g.lo)/2,g.lo],grid=yTicks.map(v=>`<line class="ptl-grid" x1="${pad.l}" x2="${g.W-pad.r}" y1="${g.y(v).toFixed(1)}" y2="${g.y(v).toFixed(1)}"/><text class="ptl-axis" x="${pad.l-6}" y="${(g.y(v)+4).toFixed(1)}" text-anchor="end">${esc(ntd(v))}</text>`).join(''),xTicks=dateTicks(Math.max(from,Math.ceil(shownStart)),last(),g.W<420?4:g.W<640?6:9).map((i,n,all)=>`<text class="ptl-axis" x="${g.x(i).toFixed(1)}" y="${g.H-6}" text-anchor="${n?n===all.length-1?'end':'middle':'start'}">${md(line.days[i].time)}</text>`).join(''),flags=eventsIn(events,line.days,from).filter(event=>event.index>=0).map(event=>{const x=g.x(event.index).toFixed(1);return `<line class="ptl-event-line" x1="${x}" x2="${x}" y1="${pad.t}" y2="${base}"/><path class="ptl-event" d="M${x} ${base-5}l4 5l-4 5l-4-5z"/>`}).join(''),averages=[5,20].filter(n=>avgOn[n]).map(n=>{let d='';movingAverage(line.days,n).forEach((value,i)=>{if(value!=null&&i>=from)d+=`${d?'L':'M'}${g.x(i).toFixed(1)} ${g.y(value).toFixed(1)}`});return d?`<path class="ptl-ma ptl-ma${n}" d="${d}"/>`:''}).join(''),dots=line.days.map((d,i)=>d.fresh&&i>=from?`<circle class="ptl-rec" cx="${g.x(i).toFixed(1)}" cy="${g.y(d.twd).toFixed(1)}" r="3"/>`:'').join('');
      $('base').innerHTML=`${grid}${xTicks}<path class="ptl-area" fill="url(#${gid})" d="${whole}L${g.x(last()).toFixed(1)} ${base}L${g.x(from).toFixed(1)} ${base}Z"/><path class="ptl-line" d="${whole}"/>${averages}${dots}${flags}${extremes(g,from)}${ends(g,from)}`;
    }
    function drawHead(){
      if(line.days.length<2)return;
      if(period!=='day')return drawBarHead();
      const g=geometry(),from=Math.max(0,Math.ceil(shownStart)),base=g.H-pad.b,at=Math.max(from,Math.min(last(),Math.floor(pos))),x=g.x(Math.max(pos,from)),y=g.y(line.days[at].twd),day=line.days[index],label=`${md(day.time)}  ${ntd(day.twd)}`,bw=tipWidth(label),bx=Math.max(pad.l,Math.min(g.W-pad.r-bw,x-bw/2));
      // 播放時圓點追著價格滑過去，線本身仍是階梯；拖動時不延遲，手指到哪就到哪
      dotY=dotY==null||!timer?y:dotY+(y-dotY)*.3;
      attrs($('past'),{d:`${path(g,from,Math.max(from,at))}L${x.toFixed(1)} ${y.toFixed(1)}`});
      attrs($('guide'),{x1:x.toFixed(1),x2:x.toFixed(1),y1:26,y2:base});
      for(const name of ['dot','ring'])attrs($(name),{cx:x.toFixed(1),cy:dotY.toFixed(1)});
      attrs($('tip'),{x:bx.toFixed(1),width:bw.toFixed(1)});attrs($('tipText'),{x:(bx+bw/2).toFixed(1)});$('tipText').textContent=label;
      const pinned=pin!=null&&pin>=from;$('band').style.display=$('pinLine').style.display=pinned?'':'none';
      if(pinned){const px=g.x(pin),diff=day.twd-line.days[pin].twd;attrs($('band'),{x:Math.min(px,x).toFixed(1),width:Math.abs(px-x).toFixed(1),y:pad.t,height:base-pad.t,class:`ptl-band${diff<0?' down':''}`});attrs($('pinLine'),{x1:px.toFixed(1),x2:px.toFixed(1),y1:pad.t,y2:base})}
    }
    const barGeometry=()=>{const W=$('chart').clientWidth||500,H=$('svg').clientHeight||200,lo=Math.min(...bars.map(bar=>bar.low)),hi=Math.max(...bars.map(bar=>bar.high));pad.l=axisPad(hi,lo);const margin=(hi-lo||hi*.1)*.12,step=(W-pad.l-pad.r)/bars.length;return {W,H,lo,hi,step,x:i=>pad.l+(i+.5)*step,y:v=>pad.t+(H-pad.t-pad.b)*(1-(v-(lo-margin))/((hi+margin)-(lo-margin)))}};
    function drawBars(){
      if(!bars.length)return;
      const g=barGeometry(),width=Math.min(g.step*.5,44),every=Math.ceil(bars.length/(g.W<420?4:7)),grid=(Math.round(g.hi)===Math.round(g.lo)?[g.hi]:[g.hi,(g.hi+g.lo)/2,g.lo]).map(v=>`<line class="ptl-grid" x1="${pad.l}" x2="${g.W-pad.r}" y1="${g.y(v).toFixed(1)}" y2="${g.y(v).toFixed(1)}"/><text class="ptl-axis" x="${pad.l-6}" y="${(g.y(v)+4).toFixed(1)}" text-anchor="end">${esc(ntd(v))}</text>`).join('');
      $('base').innerHTML=grid+bars.map((bar,i)=>{const x=g.x(i),top=g.y(Math.max(bar.open,bar.close)),bottom=g.y(Math.min(bar.open,bar.close)),tone=bar.close>bar.open?'up':bar.close<bar.open?'down':'flat';return `<line class="ptl-wick ${tone}" x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${g.y(bar.high).toFixed(1)}" y2="${g.y(bar.low).toFixed(1)}"/><rect class="ptl-body ${tone}" x="${(x-width/2).toFixed(1)}" y="${top.toFixed(1)}" width="${width.toFixed(1)}" height="${Math.max(bottom-top,2).toFixed(1)}" rx="2"/>${i%every===0?`<text class="ptl-axis" x="${x.toFixed(1)}" y="${g.H-6}" text-anchor="middle">${esc(period==='month'?t('{m} 月',{m:bar.key.slice(5)}):md(bar.first))}</text>`:''}`}).join('');
    }
    function drawBarHead(){
      const bar=bars[barAt];if(!bar)return;
      const g=barGeometry(),x=g.x(barAt),y=g.y(bar.close),label=`${md(bar.first)}  ${ntd(bar.close)}`,bw=tipWidth(label),bx=Math.max(pad.l,Math.min(g.W-pad.r-bw,x-bw/2));
      attrs($('past'),{d:''});$('band').style.display=$('pinLine').style.display='none';
      attrs($('guide'),{x1:x.toFixed(1),x2:x.toFixed(1),y1:26,y2:g.H-pad.b});
      for(const name of ['dot','ring'])attrs($(name),{cx:x.toFixed(1),cy:y.toFixed(1)});
      attrs($('tip'),{x:bx.toFixed(1),width:bw.toFixed(1)});attrs($('tipText'),{x:(bx+bw/2).toFixed(1)});$('tipText').textContent=label;
    }
    function selectBar(i){
      if(!bars.length)return;barAt=Math.max(0,Math.min(bars.length-1,i));const bar=bars[barAt],compare=compareText({time:bar.first,twd:bar.open},{time:bar.last,twd:bar.close},line.days.filter(day=>day.time>=bar.first&&day.time<=bar.last));
      $('when').textContent=period==='month'?t('這個月 {from} 到 {to}',{from:md(bar.first),to:md(bar.last)}):t('這週 {from} 到 {to}',{from:md(bar.first),to:md(bar.last)});setNumber(bar.close,true);
      $('say').className=`ptl-say ${compare.tone}`;$('say').textContent=bar.first===bar.last?t('這段只有一天'):compare.text;$('prev').textContent='';cells('','',t('每日參考價彙整'),'');
      $('barText').textContent=t('開頭 {open} · 最高 {high} · 最低 {low} · 結尾 {close}',{open:ntd(bar.open),high:ntd(bar.high),low:ntd(bar.low),close:ntd(bar.close)});$('range').value=barAt;$('range').setAttribute('aria-valuetext',barValueText(bar,period));drawBarHead();
    }
    function setPeriod(next){
      stop();period=next;
      for(const chip of $('period').children){const on=chip.dataset.period===next;chip.classList.toggle('on',on);chip.setAttribute('aria-pressed',String(on))}
      const isDay=next==='day';bars=isDay?[]:periodBars(line.days,next);const enough=isDay||bars.length>=MIN_BARS[next];
      for(const name of ['avgs','pin','ranges'])$(name).hidden=!isDay;$('barOnly').hidden=isDay;$('play').hidden=!isDay;$('chartArea').hidden=!enough;$('barNote').hidden=enough;
      if(!enough){$('barNote').textContent=next==='month'?t('每月的資料還不夠：目前只有 {n} 個月，累積到 {min} 個月才會顯示。',{n:bars.length,min:MIN_BARS.month}):t('每週的資料還不夠：目前還不到兩週。');period='day';bars=[];select(last());period=next;return}
      if(isDay){$('caption').textContent=t('圓點是當天有新紀錄，其他天沿用前一筆。藍線是平均：實線近 5 天，虛線近 20 天。圖上標出這段的最高、最低價。');$('range').min=start;$('range').max=last();select(last());draw();return}
      $('caption').textContent=next==='month'?t('每根代表一個月：粗的部分是頭尾價格，細線是最高和最低，紅色漲、綠色跌。頭尾兩根可能不滿一個月。由每日參考價算出，不是真實成交紀錄。'):t('每根代表一週：粗的部分是頭尾價格，細線是最高和最低，紅色漲、綠色跌。頭尾兩根可能不滿一週。由每日參考價算出，不是真實成交紀錄。');
      $('range').min=0;$('range').max=bars.length-1;selectBar(bars.length-1);drawBars();
    }
    const draw=()=>{drawBase();drawHead()};
    // 價格變動的那天讓圓點擴散一圈，看得出「這裡動了」；關閉動態時不做
    const pulse=()=>{if(!off)$('ring').animate?.([{transform:'scale(1)',opacity:.6},{transform:'scale(2.6)',opacity:0}],{duration:420,easing:'cubic-bezier(0.23, 1, 0.32, 1)'})};
    function setNumber(value,animate){root.cancelAnimationFrame(tween);if(!animate||off){shown=value;$('big').textContent=ntd(value);return}const from=shown,t0=root.performance.now();const step=t=>{const k=Math.min((t-t0)/260,1);shown=from+(value-from)*(1-(1-k)**3);$('big').textContent=ntd(shown);if(k<1)tween=root.requestAnimationFrame(step)};tween=root.requestAnimationFrame(step)}
    function select(i,animate=false,gliding=false){
      index=Math.max(start,Math.min(last(),i));if(!gliding)pos=index;const base=pin??start,day=line.days[index],compare=compareText(line.days[base],day,line.days.slice(Math.min(base,index),Math.max(base,index)+1)),event=events.find(item=>ms(item?.date)===day.time&&/^https:\/\//.test(String(item.url||'')));
      $('when').textContent=index===last()?t('{date}（最新）',{date:dayText(day.time)}):dayText(day.time);setNumber(day.twd,animate);
      $('say').className=`ptl-say ${compare.tone}`;$('say').textContent=line.days.length>1?compare.text:'';cells(original(day.amount,line.currency),sourceTime(day.observedAt),day.fresh?t('當日新紀錄'):t('沿用 {date}',{date:md(day.from)}),event?.title);
      const before=index>0?line.days[index-1]:null;$('prev').textContent=before?(day.twd===before.twd?t('和前一天一樣'):t('比前一天 {change}',{change:signed(day.twd-before.twd,before.twd)})):'';$('pin').textContent=pin==null?t('從這天開始比較'):t('取消比較（從 {date}）',{date:md(line.days[pin].time)});$('pin').setAttribute('aria-pressed',String(pin!=null));for(const item of $('events').querySelectorAll('[data-i]'))item.classList.toggle('on',Number(item.dataset.i)===index);$('range').value=index;$('range').setAttribute('aria-valuetext',rangeValueText(day));
      drawHead();
    }
    function stop(){root.cancelAnimationFrame(timer);timer=0;$('play').innerHTML=PLAY;$('play').setAttribute('aria-label',t('播放價格變化'))}
    function play(){
      if(timer){stop();drawHead();return}
      if(index>=last())select(start);
      $('play').innerHTML=PAUSE;$('play').setAttribute('aria-label',t('暫停'));
      const from=index,to=last(),total=sweepMs(to-from),t0=root.performance.now();
      // 位置隨時間連續前進，跨過一天才換讀數；關閉動態時一天一格
      const tick=now=>{
        if(!slot.isConnected)return stop();
        const k=Math.max(0,Math.min((now-t0)/total,1)),exact=from+(to-from)*k,day=Math.floor(exact+1e-6);
        pos=off?day:exact;
        if(day!==index){const moved=line.days[day].twd!==line.days[index].twd;select(day,true,true);if(moved)pulse()}else drawHead();
        if(k<1)timer=root.requestAnimationFrame(tick);else{stop();drawHead()}
      };
      timer=root.requestAnimationFrame(tick);
    }
    const cleanTitle=value=>String(value??'').replace(/\s*\u2014\s*/g,'：');
    function listEvents(){const items=eventsIn(events,line.days,start);$('events').innerHTML=items.length?`<details class="ptl-rec-details ptl-events-details"><summary>${t('同期時事（{n}）',{n:items.length})}</summary><ul>${items.map(item=>`<li>${item.index>=0?`<button type="button" class="ptl-event-day" data-i="${item.index}">${esc(item.date.slice(5))}</button>`:`<span class="ptl-event-day soon">${esc(t('{date} 即將',{date:item.date.slice(5)}))}</span>`}<span>${esc(cleanTitle(item.title))}</span><a href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.source)}</a></li>`).join('')}</ul><p>${t('整個遊戲或系列的消息，不是這張卡專屬，也不代表造成圖上的漲跌。')}</p></details>`:''}
    // 範圍或版本一換，時間與價格兩個軸一起滑到新位置，看得出是同一條線被放大。
    function moveView(target){root.cancelAnimationFrame(zoom);const [lo,hi]=domain(),fromStart=shownStart,fromLo=shownLo,fromHi=shownHi,t0=root.performance.now();const anim=t=>{if(!slot.isConnected)return;const k=off?1:Math.max(0,Math.min((t-t0)/260,1)),eased=1-(1-k)**3;shownStart=fromStart+(target-fromStart)*eased;shownLo=fromLo+(lo-fromLo)*eased;shownHi=fromHi+(hi-fromHi)*eased;draw();if(k<1)zoom=root.requestAnimationFrame(anim)};zoom=root.requestAnimationFrame(anim)}
    function emitHeadline(){
      if(!options.onHeadline||!line?.days?.length)return;
      const firstDay=line.days[start],lastDay=line.days[last()],diff=lastDay.twd-firstDay.twd,pct=firstDay.twd?Math.abs(diff)/firstDay.twd*100:0;
      // 期間內有單筆 3 倍以上的跳動時，起點或終點多半是來源的異常值（例：噴火龍 10-19 記成 €0.02），漲跌幅不可信就不顯示，改寫一句說明（tone 'unsure'）
      const tone=line.days.length<2?'none':biggestJump(line.days.slice(start))?'unsure':pct<0.5?'flat':diff>0?'up':'down';
      const regionName=line.region&&options.regionLabel?options.regionLabel(line.region):(line.region||'');
      options.onHeadline({twd:ntd(lastDay.twd),twdNum:lastDay.twd,tone,pct:tone==='up'||tone==='down'?(pct<10?pct.toFixed(1):String(Math.round(pct))):'',provider:line.provider,market:SOURCES[line.provider]?.market||line.provider||'',region:line.region||'',regionName,cardId:line.cardId||'',variant:line.variants?.[0]||'',...(line.channel?{rawVariant:line.rawVariant||'',channel:line.channel}:{}),date:md(lastDay.time)});
    }
    function setRange(days){stop();start=days?Math.max(0,last()-days):0;if(pin!=null&&pin<start)pin=null;$('range').min=start;listEvents();select(index);emitHeadline();moveView(start)}
    function setLine(next){
      const first=!shownHi;stop();line=next;start=0;shownStart=0;pin=null;period='day';bars=[];if(first)[shownLo,shownHi]=domain();const hasTrend=line.days.length>1;$('trend').hidden=!hasTrend;$('short').hidden=hasTrend;
      const source=sourceInfo(line.provider);
      const latest=line.days.at(-1).twd,now=[[t('最新參考價'),latest],[t('近 7 天平均'),line.avg7],[t('近 30 天平均'),line.avg30],[source.seller?t('{seller}最低掛牌價',{seller:source.seller}):t('最低掛牌價'),line.low]].filter(item=>item[1]!=null),versus=versusAverage(latest,line.avg30);
      $('low').innerHTML=`<dl>${now.map(item=>`<div><dt>${esc(item[0])}</dt><dd>${esc(ntd(item[1]))}</dd></div>`).join('')}</dl>${versus?`<p>${esc(versus)}</p>`:''}${line.avg30?`<small>${t('平均是 Cardmarket 提供的數字，它沒有公開是否只算成交。')}</small>`:''}${line.low!=null?`<small>${t('最低掛牌價常是卡況較差或其他語言的卡，不一定買得到好卡況。')}</small>`:''}${line.gap?`<div class="ptl-warn">${t('最低賣價和參考價差約 {gap} 倍，這個數字可能不太準，兩個一起看。',{gap:line.gap})}</div>`:''}`;
      $('marketTitle').textContent=line.otherRegion?t('{region}行情',{region:line.otherRegion}):t('這個版本的行情');
      $('market').open=false;
      // TCGplayer 的市價實測貼近 Near Mint（2026-12-22 抽查 10 張），磨損的老卡會便宜很多，要講清楚。
      const nearMint=line.provider==='tcgplayer';
      $('plain').textContent=nearMint?(line.otherRegion?t('這是{region}在{source}的價格換算，大約是近全新品相的行情，有磨損的卡通常便宜很多；不是台灣賣場價，也不是實際成交價。',{region:line.otherRegion,source:source.plain}):t('這是{source} 的價格換算，大約是近全新品相的行情，有磨損的卡通常便宜很多；不是台灣賣場價，也不是實際成交價。',{source:source.plain})):line.otherRegion?t('這是{region}在{source}的價格換算，未分卡況，不是台灣賣場價，也不是實際成交價。',{region:line.otherRegion,source:source.plain}):t('這是{source} 的價格換算，未分卡況，不是台灣賣場價，也不是實際成交價。',{source:source.plain});
      const jump=biggestJump(line.points);$('jump').innerHTML=jump?`<div class="ptl-warn">${esc(jump.to>jump.from?t('{date} 這筆從 {from} 跳到 {to}，可能是成交稀少，不代表買賣得到這個價。',{date:md(jump.time),from:ntd(jump.from),to:ntd(jump.to)}):t('{date} 這筆從 {from} 掉到 {to}，可能是成交稀少，不代表買賣得到這個價。',{date:md(jump.time),from:ntd(jump.from),to:ntd(jump.to)}))}</div>`:'';
      const avgChip=n=>{const missing=n-line.days.length;if(missing>0)avgOn[n]=false;return `<button type="button" class="ptl-chip ptl-avg ptl-avg${n}${avgOn[n]?' on':''}" data-avg="${n}" aria-pressed="${avgOn[n]}" aria-label="${esc(missing>0?t('近 {n} 天平均線，還差 {missing} 天',{n,missing}):t('近 {n} 天平均線',{n}))}"${missing>0?' disabled':''}><i aria-hidden="true"></i>${missing>0?t('近 {n} 天：還差 {missing} 天',{n,missing}):t('近 {n} 天',{n})}</button>`};$('avgs').innerHTML=avgChip(5)+avgChip(20);
      $('records').innerHTML=`<details class="ptl-rec-details"><summary>${t('每筆價格紀錄（共 {n} 筆）',{n:line.points.length})}</summary><div class="ptl-now"><small>${t('沒列出的日子沒有新紀錄。紀錄日和來源更新可能差一天，時間都是台北時間。')}</small><div class="ptl-table" role="region" aria-label="${esc(t('每筆價格紀錄，可捲動'))}" tabindex="0"><table><thead><tr><th scope="col">${t('紀錄日')}</th><th scope="col">${t('新台幣')}</th><th scope="col">${t('原幣')}</th><th scope="col">${t('比上一筆')}</th><th scope="col">${t('來源更新')}</th></tr></thead><tbody>${recordRows(line.points,line.currency).map(row=>`<tr><td>${esc(row.date)}</td><td><b>${esc(row.twd)}</b></td><td>${esc(row.original||'—')}</td><td>${esc(row.change)}</td><td>${esc(row.observed||'—')}</td></tr>`).join('')}</tbody></table></div></div></details>`;
      $('range').min=0;$('range').max=last();
      const ranges=rangeOptions(line.days.length);$('ranges').innerHTML=ranges.map((item,i)=>{const on=i===ranges.length-1;return `<button type="button" class="ptl-seg-btn${on?' on':''}" data-days="${item.days}" aria-pressed="${on}">${esc(item.label)}</button>`}).join('');
      setPeriod('day');listEvents();emitHeadline();if(first)draw();else moveView(0);
    }
    function fromPointer(event){const rect=$('chart').getBoundingClientRect();if(period!=='day')return bars.length&&selectBar(Math.floor((event.clientX-rect.left-pad.l)/barGeometry().step));const g=geometry();select(Math.round(shownStart+(event.clientX-rect.left-pad.l)/(g.W-pad.l-pad.r)*(last()-shownStart)))}
    const chart=$('chart');
    chart.addEventListener('pointerdown',event=>{stop();dragging=true;chart.setPointerCapture?.(event.pointerId);const hit=event.target.closest?.('[data-i]');if(hit&&period==='day')select(Number(hit.dataset.i),true);else fromPointer(event)});
    chart.addEventListener('pointermove',event=>{if(dragging||(event.pointerType==='mouse'&&!timer))fromPointer(event)});
    for(const type of ['pointerup','pointercancel'])chart.addEventListener(type,()=>{dragging=false});
    $('range').addEventListener('input',event=>{stop();if(period!=='day')selectBar(Number(event.target.value));else select(Number(event.target.value))});
    // 方向鍵在時間軸上是換日期，不能冒泡到詳細頁變成換卡
    $('range').addEventListener('keydown',event=>{if(/^Arrow|^Home$|^End$/.test(event.key))event.stopPropagation()});
    $('play').addEventListener('click',()=>play());
    $('ranges').addEventListener('click',event=>{const button=event.target.closest('[data-days]');if(!button)return;for(const chip of $('ranges').children){chip.classList.toggle('on',chip===button);chip.setAttribute('aria-pressed',String(chip===button))}setRange(Number(button.dataset.days))});
    $('events').addEventListener('click',event=>{const button=event.target.closest('[data-i]');if(button){if(period!=='day')setPeriod('day');stop();select(Number(button.dataset.i),true)}});
    $('period').addEventListener('click',event=>{const button=event.target.closest('[data-period]');if(button)setPeriod(button.dataset.period)});
    $('avgs').addEventListener('click',event=>{const button=event.target.closest('[data-avg]');if(!button)return;const n=button.dataset.avg;avgOn[n]=!avgOn[n];button.classList.toggle('on',avgOn[n]);button.setAttribute('aria-pressed',String(avgOn[n]));drawBase()});
    $('lines')?.addEventListener('click',event=>{const button=event.target.closest('[data-line]');if(!button)return;for(const chip of $('lines').children){const on=chip===button;chip.classList.toggle('on',on);chip.setAttribute('aria-pressed',String(on))}setLine(lines[Number(button.dataset.line)])});
    $('pin').addEventListener('click',()=>{stop();pin=pin==null?index:null;select(index)});
    if(typeof root.ResizeObserver==='function')new root.ResizeObserver(draw).observe(chart);
    setLine(line);
    // 進場和切換版本都直接停在最新；要看變化過程由使用者按播放
  }

  // 瀏覽器端：打開價格區塊時才請求；失敗或 429 時顯示錯誤提示與重試按鈕。
  async function load(slot,options={}){
    if(!slot||slot.dataset.ptState==='loading'||slot.dataset.ptState==='done')return;
    const cardId=slot.dataset.priceTrend,fetchFn=options.fetchFn||root.fetch.bind(root),alive=()=>slot.isConnected&&slot.dataset.priceTrend===cardId,details=options.details;
    slot.dataset.ptState='loading';slot.innerHTML=`<div class="state" role="status">${t('正在讀取價格紀錄…通常幾秒內完成')}</div>`;
    let history=null,status=0;
    try{const response=await fetchFn(`/api/cards/${encodeURIComponent(cardId)}/price-history`);status=response.status;if(response.ok)history=await response.json()}catch{history=null}
    if(!alive())return;
    if(!history||history.meta?.unavailable||!Array.isArray(history.series)){
      slot.dataset.ptState='';
      const msg=status===429?t('查詢太頻繁，請一分鐘後再試。'):t('價格走勢暫時無法讀取，不影響其他資料。');
      slot.innerHTML=`<div class="state ptl-err" role="status"><span>${esc(msg)}</span> <button type="button" class="ptl-retry" data-ptl-retry>${t('重試')}</button></div>`;
      slot.querySelector?.('[data-ptl-retry]')?.addEventListener?.('click',()=>load(slot,options),{once:true});
      options.onPlatforms?.({platforms:null});return;
    }
    slot.dataset.ptState='done';
    const lines=model(history,options.market,options);
    // 沒有紀錄（例如還沒接價格來源的遊戲）時保持明細折疊，由價格頭條說明沒有價格紀錄
    if(!lines.length){slot.innerHTML='';options.onPlatforms?.({platforms:{recent:[],stale:[],text:''}});return}
    mount(slot,lines,{...options,events:history.meta?.events});
    // 各平台價格總覽在走勢區塊外面（詳細側板最上面），由呼叫端接手畫
    options.onPlatforms?.({platforms:platformSummary(history,options),searchName:(Array.isArray(options.market?.records)?options.market.records:[]).find(record=>record.cardName)?.cardName||''});
  }

  // 鑑定卡：英文版用 TCGplayer 編號、日版用系列代號＋卡號；有兩個以上候選就不查，避免對錯卡。
  function gradedQuery(card,market){
    const ids=[...new Set((Array.isArray(market?.records)?market.records:[]).filter(record=>record.market==='TCGplayer'&&record.idProduct!=null).map(record=>String(record.idProduct)))];
    if(ids.length===1)return `tcgPlayerId=${encodeURIComponent(ids[0])}`;
    const jp=[...new Map((card?.printings||[]).filter(printing=>printing.region==='JP'&&printing.localSetCode&&printing.localCardNumber).map(printing=>[`${printing.localSetCode}|${printing.localCardNumber}`,printing])).values()];
    return !ids.length&&jp.length===1?`set=${encodeURIComponent(jp[0].localSetCode)}&number=${encodeURIComponent(jp[0].localCardNumber)}`:null;
  }
  const usd=value=>value==null?'—':`US$${Number(value).toLocaleString('en-US',{maximumFractionDigits:2})}`;
  // 標題不能省「鑑定卡」：這區只有 PSA／BGS 等鑑定卡成交，沒有裸卡成交價。
  const gradedTitle=()=>t('eBay 鑑定卡成交價（第三方彙整，未驗證）'),gradedSection=(text,extra='')=>`<div class="ptl-now"><h4>${gradedTitle()}</h4><p class="meta" role="status">${esc(text)}</p>${extra}</div>`;
  function gradedMarkup(data,card){
    const notes={'no-match':t('找不到能確定是同一張卡的鑑定卡資料，所以不顯示價格。'),'no-sales':t('對到這張卡，但目前沒有鑑定卡成交紀錄。'),'daily-limit':t('今天的鑑定卡查詢次數已用完，明天再試。'),'rate-limited':t('查詢太頻繁，請一分鐘後再試。')};
    const link=gradedSearchLink(card);
    if(data?.status!=='ok')return notes[data?.status]?gradedSection(notes[data.status],(data.status==='rate-limited'?`<button type="button" class="ptl-retry" data-graded-retry>${t('重試')}</button>`:'')+link):'';
    return `<div class="ptl-now"><h4>${gradedTitle()}</h4><p class="meta">${data.setName?esc(t('對到：{name}（{set}）',{name:data.name,set:data.setName})):esc(t('對到：{name}',{name:data.name}))}</p><div class="ptl-table" role="region" aria-label="${esc(t('鑑定卡成交價，可捲動'))}" tabindex="0"><table><thead><tr><th scope="col">${t('級別')}</th><th scope="col">${t('成交中位數')}</th><th scope="col">${t('美元')}</th><th scope="col">${t('筆數')}</th><th scope="col">${t('最低～最高')}</th><th scope="col">${t('最後成交')}</th></tr></thead><tbody>${data.grades.map(row=>`<tr><td><b>${esc(row.grade)}</b></td><td><b>${row.medianTwd!=null?esc(localPrice(row.medianTwd,true)):'—'}</b></td><td>${esc(usd(row.medianUsd))}</td><td>${esc(row.count)}${row.count<3?t('（筆數少，僅供參考）'):''}</td><td>${esc(usd(row.minUsd))}～${esc(usd(row.maxUsd))}</td><td>${row.lastSaleDate?esc(iso(row.lastSaleDate)):'—'}</td></tr>`).join('')}</tbody></table></div><small>${t('eBay 與 Fanatics 的成交彙整，資料來自 PokemonPriceTracker；筆數的統計期間來源沒有說明，新台幣用今日匯率換算。不是買賣建議。')}</small>${link}</div>`;
  }
  // P2：eBay 現售掛牌價（/api/ebay-listings）。照 API 回傳順序列前 5 筆，不重排；掛牌不是成交價，自成一區，不和其他來源的數字同列。
  // eBay 標題、賣家、狀態是外部不可信字串，全部經 esc；連結與圖片網址再驗一次 https 與 eBay 主機（用正規式不用 URL，沙箱沒有 URL 也一樣）。
  const EBAY_SHOWN=5,EBAY_AGREEMENT='https://www.ebay.com/help/policies/member-behaviour-policies/user-agreement?id=4259';
  const ebayLink=value=>/^https:\/\/([a-z0-9-]+\.)*ebay\.com(?=[\/?#]|$)/i.test(String(value||''))?String(value):null,ebayImage=value=>/^https:\/\/([a-z0-9-]+\.)*ebayimg\.com(?=[\/?#]|$)/i.test(String(value||''))?String(value):null;
  const ebayMoney=amount=>Number.isFinite(Number(amount?.value))?`${amount.currency==='USD'?'US$':`${amount.currency} `}${Number(amount.value).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`:'';
  // 純函式：可畫的掛牌（連結要合格、已結束的不列），順序不動。
  const ebayItems=(items,now=Date.now())=>(Array.isArray(items)?items:[]).filter(item=>ebayLink(item?.itemWebUrl)&&item.title&&ebayMoney(item.price)&&!(Date.parse(item.itemEndDate)<now)).slice(0,EBAY_SHOWN);
  const ebayNote=status=>({'no-match':t('目前沒有對得上這張卡的掛牌。'),limited:t('今天的 eBay 查詢次數已用完，明天再試。'),'rate-limited':t('查詢太頻繁，請一分鐘後再試。'),'not-configured':t('eBay 掛牌資料目前沒有開放。'),forbidden:t('這項查詢只在本站頁面提供'),loading:t('正在讀取 eBay 掛牌…')})[status]||t('暫時讀不到。');
  // ADR 0063 品相四格：每格是 eBay 依「價格＋運費」排序、過濾後的第一筆真實掛單，不是算出來的參考價（eBay API 條款禁止推算價格）。
  const EBAY_TIERS=[['nm',t('裸卡 A≈（Near Mint）')],['lp',t('裸卡 B≈（Lightly Played）')],['psa10','PSA 10'],['bgs10','BGS 10']];
  const tierItems=data=>EBAY_TIERS.flatMap(([key])=>ebayItems(data?.tiers?.[key]));
  function ebayRow(item){const image=ebayImage(item.image),ship=item.shipping?(Number(item.shipping.value)===0?t('免運費'):t('運費 {amount}',{amount:ebayMoney(item.shipping)})):t('運費另計');
      return `<li class="ebay-item">${image?`<img class="ebay-img" src="${esc(image)}" alt="" width="64" height="64" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:''}<div class="ebay-body"><a class="ebay-title" href="${esc(ebayLink(item.itemWebUrl))}" target="_blank" rel="${item.affiliate===true?'sponsored noopener noreferrer':'noopener noreferrer'}">${esc(item.title)}<span class="sr-only">${t('（eBay 外部網站，另開分頁）')}</span></a><div class="ebay-money"><b class="ebay-price">${esc(ebayMoney(item.price))}</b><span class="ebay-ship">${esc(ship)}</span></div><div class="ebay-meta">${item.condition?`<span>${esc(t('狀態：{value}',{value:item.condition}))}</span>`:''}${item.seller?`<span>${esc(t('賣家：{value}',{value:item.seller}))}</span>`:''}</div></div></li>`}
  const shipText=item=>item.shipping?(Number(item.shipping.value)===0?t('免運費'):t('運費 {amount}',{amount:ebayMoney(item.shipping)})):t('運費另計');
  function tierCell([key,label],data){
    const raw=data?.tiers?.[key],items=ebayItems(raw),first=items[0];
    if(raw===null)return `<div class="ebay-tier"><h5>${esc(label)}</h5><p class="ebay-tier-none">${t('暫時讀不到。')}</p></div>`;
    if(!first)return `<div class="ebay-tier"><h5>${esc(label)}</h5><p class="ebay-tier-none">${t('目前沒有掛單')}</p></div>`;
    const black=key==='bgs10'&&first.blackLabel===true?` <span class="ebay-tier-tag">${t('黑標')}</span>`:'';
    return `<div class="ebay-tier"><h5>${esc(label)}</h5><a class="ebay-tier-price" href="${esc(ebayLink(first.itemWebUrl))}" target="_blank" rel="${first.affiliate===true?'sponsored noopener noreferrer':'noopener noreferrer'}">${esc(ebayMoney(first.price))}<span class="sr-only">${t('（eBay 外部網站，另開分頁）')}</span></a>${black}<span class="ebay-ship">${esc(shipText(first))}</span><details><summary>${t('看 {count} 筆掛單',{count:items.length})}</summary><ol class="ebay-list">${items.map(ebayRow).join('')}</ol></details></div>`;
  }
  // 共用查詢時間文字：eBay 與日本網購共用同一格式並依頁面語系排版
  const fetchedTimeText=fetchedAt=>Date.parse(fetchedAt)?esc(t('查詢時間 {time}',{time:new Date(Date.parse(fetchedAt)).toLocaleString(globalThis.document?.documentElement?.lang||undefined,{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})})):'';
  function ebayMarkup(data){
    const tiered=Boolean(data?.tiers),items=data?.status==='ok'?(tiered?tierItems(data):ebayItems(data.items)):[],note=items.length?'':ebayNote(data?.status==='ok'?'no-match':data?.status);
    const retry=!items.length&&(!data||data.status==='rate-limited'||data.status==='error')?` <button type="button" class="ptl-retry" data-ebay-retry>${t('重試')}</button>`:'';
    const rows=tiered?'':items.map(ebayRow).join('');
    const fetched=fetchedTimeText(data?.fetchedAt);
    const body=items.length&&tiered?`<div class="ebay-tiers">${EBAY_TIERS.map(tier=>tierCell(tier,data)).join('')}</div><p class="meta">${t('每格是 eBay 依價格（含運費）排序後最便宜的一筆掛單，不是成交價，也不是行情平均，可能有誤。裸卡 A≈／B≈ 是 eBay 的品相分類，不是日本店家的狀態 A／B。')}${fetched?` ${fetched}`:''}</p>`:rows?`<ol class="ebay-list">${rows}</ol>`:`<p class="ebay-note" role="status">${esc(note)}${retry}</p>`;
    return `<section class="ptl-now ebay-listings"><h4>${t('eBay 現售掛牌價')}</h4><p class="meta">${t('現售掛牌，不是成交價；依 eBay 搜尋結果，不保證就是這張卡。')}${items.some(item=>item.affiliate===true)?`<span class="ebay-aff">${t('含聯盟連結：從這裡購買，本站可能獲得分潤，價格不變。')}</span>`:''}</p>${body}<p class="ebay-foot">${t('資料來源：{source}。',{source:'<span class="ebay-word">eBay</span>'})}<a href="${EBAY_AGREEMENT}" target="_blank" rel="noopener noreferrer">${t('eBay 使用者協議')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a></p></section>`;
  }
  // 英文名＋卡號；沒有英文名、或字元不合伺服器的白名單就不查（省一次 400）。
  // 卡號只對得上日版印刷、沒有美版或歐版時，是用日版卡號查：後端改成只收日文版掛單（ADR 0063）。
  const jpOnly=(card,printed)=>{const has=regions=>(card?.printings||[]).some(p=>regions.includes(p?.region)&&String(p?.localCardNumber||'').trim()===printed);return !has(['US','EU'])&&has(['JP'])};
  function ebayQueryString(card){
    // 與後端一致：黑白雙翼美版等卡名常含引號，先轉空白再驗證；日版寶可夢無英文名時改用動態對照的 ebayQueryName。
    const name=String(card?.nameEn||card?.ebayQueryName||'').replace(/["“”「」]/g,' ').replace(/\s+/g,' ').trim(),printed=printedNumber(card,['US','EU']);
    // 卡片 id 結尾 -p1 是異圖（平行）版：alt=1 讓 eBay 只留異圖掛牌，普通版則排除異圖。
    // 全字母卡號（30th 夢幻 R／G／B）卡面印「R/RGB」：補上稀有度才查得準
    const rarity=String(card?.rarity||'').trim(),number=/^[A-Za-z]{1,3}$/.test(printed)&&/^[A-Za-z]{2,5}$/.test(rarity)?`${printed}/${rarity}`:printed;
    return /^[\p{L}\p{N} '.:&,!-]{1,60}$/u.test(name)&&/^(?:[A-Za-z]{0,3}\d{1,4}(?:\/[A-Za-z0-9]{1,5})?|[A-Za-z]{1,3}\/[A-Za-z]{2,5}|[A-Za-z]{1,5}\d{0,3}[A-Za-z]?(?:\/[A-Za-z]{1,3}\d{1,4})?(?:-[A-Za-z]{0,3}\d{1,4}[A-Za-z]{0,4}){1,2})$/.test(number)?`name=${encodeURIComponent(name)}&number=${encodeURIComponent(number)}${/-p\d+$/.test(String(card?.id||''))?'&alt=1':''}${jpOnly(card,printed)?'&jp=1':''}`:null;
  }
  async function loadEbay(slot,opts={}){
    const {card,fetchFn=root.fetch.bind(root),onState}=opts;
    const query=ebayQueryString(card);
    if(!slot||slot.dataset.ebayState)return;
    if(!query)return onState?.('na');
    // ask：先只放按鈕，使用者點了才查。爬蟲打開卡片頁會自動查 eBay，把每日額度用光（2026-12-10 eBay 回 429）
    if(opts.ask){slot.dataset.ebayState='ask';slot.innerHTML=`<section class="ptl-now ebay-listings"><h4>${t('eBay 現售掛牌價')}</h4><p class="meta">${t('點了才向 eBay 查詢，避免每日查詢額度被自動用完。')}</p><div class="ebay-ask-row"><button type="button" class="ptl-retry" data-ebay-ask>${t('查 eBay 掛單')}</button></div><p class="ebay-foot">${t('資料來源：{source}。',{source:'<span class="ebay-word">eBay</span>'})}<a href="${EBAY_AGREEMENT}" target="_blank" rel="noopener noreferrer">${t('eBay 使用者協議')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a></p></section>`;slot.querySelector?.('[data-ebay-ask]')?.addEventListener?.('click',()=>{slot.dataset.ebayState='';loadEbay(slot,{...opts,ask:false})},{once:true});return onState?.('ask')}
    slot.dataset.ebayState='loading';slot.innerHTML=ebayMarkup({status:'loading'});
    let body=null,status=0;
    try{const response=await fetchFn(`/api/ebay-listings?${query}&tiers=1`);status=response.status;if(response.ok)body=await response.json()}catch{body=null}
    if(!slot.isConnected)return;
    // 400＝伺服器認為這張卡的名稱或卡號不能查：整區不顯示，不寫「讀不到」
    if(status===400){slot.innerHTML='';return onState?.('na')}
    // 403 表示跨站或非本站頁面請求被擋下，改顯示提示文字且不提供重試鈕。
    const data=status===403?{status:'forbidden'}:status===429?{status:'rate-limited'}:body?.data||null;
    slot.dataset.ebayState=body?'done':'';slot.innerHTML=ebayMarkup(data);
    slot.querySelector?.('[data-ebay-retry]')?.addEventListener?.('click',()=>{slot.dataset.ebayState='';loadEbay(slot,opts)},{once:true});
    onState?.(body?ebayState(body.data):'error');
  }
  // 日本網購現售價（樂天市場・Yahoo!ショッピング，/api/shop-listings）：支援全 7 大 IP（ADR 0060／0064）；全部外部字串經過 esc，商品連結與圖片再驗白名單。
  const SHOP_SHOWN=5,shopLabel=key=>({rakuten:t('樂天市場'),yahoo:'Yahoo!ショッピング'})[key];
  const SHOP_GAMES=new Set(['pokemon','onepiece','yugioh','weiss-schwarz','haikyuu','dragonball-fw','union-arena']);
  const SHOP_NAME=/^[\p{L}\p{N} ・ー'.:&!-]{1,40}$/u;
  const SHOP_PKM_NUM=/^(?:[A-Za-z]{1,5}(?:-[A-Za-z0-9]{1,4})+\s+\d{1,4}|[A-Za-z]{0,3}\d{1,4}(?:\/[A-Za-z0-9]{1,5})?|[A-Za-z]{1,3}\/[A-Za-z]{2,5})$/;
  const SHOP_OP_NUM=/^[A-Za-z]{1,4}\d{0,2}-\d{1,4}$/i;
  const SHOP_HYPHEN_NUM=/^[A-Za-z]{1,5}\d{0,3}[A-Za-z]{0,2}(?:\/[A-Za-z]{1,4}\d{0,4})?(?:-[A-Za-z]{0,3}\d{1,4}[A-Za-z]{0,4}){1,2}$/;
  const shopLink=value=>/^https:\/\/([a-z0-9-]+\.)*(?:store\.shopping\.yahoo\.co\.jp|shopping\.yahoo\.co\.jp|ck\.jp\.ap\.valuecommerce\.com|item\.rakuten\.co\.jp|hb\.afl\.rakuten\.co\.jp)(?=[\/?#]|$)/i.test(String(value||''))?String(value):null;
  const shopImage=value=>/^https:\/\/(?:item-shopping\.c\.yimg\.jp|shopping\.c\.yimg\.jp|thumbnail\.image\.rakuten\.co\.jp)(?=[\/?#]|$)/i.test(String(value||''))?String(value):null;
  const shopMoney=amount=>{const value=Number(amount?.value);return Number.isFinite(value)&&value>=0&&(!amount?.currency||amount.currency==='JPY')?`¥${Math.round(value).toLocaleString('en-US')}`:''};
  const shopItems=items=>(Array.isArray(items)?items:[]).filter(item=>shopLink(item?.url)&&item?.title&&shopMoney(item?.price)).slice(0,SHOP_SHOWN);
  const shopNote=status=>({empty:t('沒有對得上的商品'),'no-match':t('沒有對得上的商品'),limited:t('今天次數已用完'),'rate-limited':t('查詢太頻繁，請一分鐘後再試。'),'not-configured':t('目前沒有開放'),loading:t('正在讀取日本網購現售價…')})[status]||t('暫時讀不到');
  function shopQueryString(card,gameId){
    const game=String(gameId?.id||gameId||card?.game?.id||card?.game||'').trim();
    if(!SHOP_GAMES.has(game))return null;
    const printed=String(card?.officialCardNumber||(card?.printings||[]).find(printing=>printing?.localCardNumber)?.localCardNumber||'').trim();
    const name=String(card?.nameJa||'').trim();
    if(game==='pokemon'){
      const rarity=String(card?.rarity||'').trim(),number=/^[A-Za-z]{1,3}$/.test(printed)&&/^[A-Za-z]{2,5}$/.test(rarity)?`${printed}/${rarity}`:printed;
      return SHOP_NAME.test(name)&&SHOP_PKM_NUM.test(number)?`game=pokemon&name=${encodeURIComponent(name)}&number=${encodeURIComponent(number)}`:null;
    }
    if(!SHOP_OP_NUM.test(printed)&&!SHOP_HYPHEN_NUM.test(printed))return null;
    const safeName=SHOP_NAME.test(name)?name:'';
    return `game=${encodeURIComponent(game)}${safeName?`&name=${encodeURIComponent(safeName)}`:''}&number=${encodeURIComponent(printed)}`;
  }
  function shopsMarkup(data){
    const ok=data?.status==='ok',rakuten=ok?shopItems(data?.shops?.rakuten):[],yahoo=ok?shopItems(data?.shops?.yahoo):[],total=rakuten.length+yahoo.length;
    const rel=data?.affiliate===true?'noopener noreferrer sponsored':'noopener noreferrer';
    const hasErr=key=>Array.isArray(data?.errors)?data.errors.includes(key):Boolean(data?.errors?.[key]);
    const renderItem=item=>{
      const url=shopLink(item.url),image=shopImage(item.image),ship=item.postage==='free'?t('免運'):item.postage==='extra'?t('運費另計'):'';
      return `<li class="shop-item">${image?`<img class="shop-img" src="${esc(image)}" alt="" width="64" height="64" loading="lazy" decoding="async" referrerpolicy="no-referrer">`:''}<div class="shop-body"><a class="shop-title" href="${esc(url)}" target="_blank" rel="${rel}">${esc(item.title)}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a><div class="shop-money"><b class="shop-price">${esc(shopMoney(item.price))}</b>${ship?`<span class="shop-ship">${esc(ship)}</span>`:''}</div>${item.store?`<div class="shop-meta"><span>${esc(t('店家：{store}',{store:item.store}))}</span></div>`:''}</div></li>`;
    };
    const low=data?.lowest,lowestValid=total&&low&&shopLabel(low.shop)&&shopMoney(low.price)&&(!('url' in low)||shopLink(low.url))?low:null;
    const lowestLine=lowestValid?`<p class="shop-lowest">${esc(t('目前最低：{price}（{shop}）',{price:shopMoney(lowestValid.price),shop:shopLabel(lowestValid.shop)}))}</p>`:'';
    const note=total?'':shopNote(ok?'empty':data?.status);
    const retry=!total&&(!data||data.status==='rate-limited'||data.status==='error')?` <button type="button" class="ptl-retry" data-shop-retry>${t('重試')}</button>`:'';
    const cols=total?`<div class="shop-columns">${[['rakuten',t('樂天市場'),rakuten],['yahoo','Yahoo!ショッピング',yahoo]].map(([key,label,items])=>`<div class="shop-col" data-shop="${key}"><h5 class="shop-col-title">${label}</h5>${items.length?`<ol class="shop-list">${items.map(renderItem).join('')}</ol>`:`<p class="shop-col-empty">${hasErr(key)?t('暫時讀不到'):t('沒有對得上的商品')}</p>`}</div>`).join('')}</div>`:`<p class="shop-note" role="status">${esc(note)}${retry}</p>`;
    const fetched=fetchedTimeText(data?.fetchedAt);
    const foot=`<p class="shop-foot">${t('資料來源：')}<a href="https://developer.yahoo.co.jp/sitemap/" target="_blank" rel="noopener noreferrer">Webサービス by Yahoo! JAPAN</a>・<a href="https://developers.rakuten.com/" target="_blank" rel="noopener noreferrer">Supported by Rakuten Developers</a>${data?.affiliate===true?`・<span>${t('含聯盟連結')}</span>`:''}${fetched?`・<span>${fetched}</span>`:''}</p>`;
    return `<section class="ptl-now shop-listings"><h4>${t('日本網購現售價（樂天・Yahoo!ショッピング）')}</h4><p class="meta">${t('網購現售價（含稅日圓，不含運費）；依商品標題比對卡號，不保證就是這張卡')}</p>${lowestLine}${cols}${foot}</section>`;
  }
  const shopState=data=>data?.status==='ok'?(shopItems(data?.shops?.rakuten).length||shopItems(data?.shops?.yahoo).length)?'yes':'no':data?.status==='empty'||data?.status==='not-configured'?'no':'error';
  async function loadShops(slot,opts={}){
    const {card,gameId,fetchFn=root.fetch.bind(root),onState}=opts;
    const query=shopQueryString(card,gameId);
    if(!slot||slot.dataset.shopState)return;
    if(!query)return onState?.('na');
    slot.dataset.shopState='loading';slot.innerHTML=shopsMarkup({status:'loading'});
    let body=null,status=0;
    try{const response=await fetchFn(`/api/shop-listings?${query}`);status=response.status;if(response.ok)body=await response.json()}catch{body=null}
    if(!slot.isConnected)return;
    // 還沒設定金鑰時整塊不顯示，避免每張卡都多一個「目前沒有開放」
    if(status===400||body?.data?.status==='not-configured'){slot.innerHTML='';return onState?.('na')}
    // 403 表示跨站或非本站頁面請求被擋下，改顯示提示文字且不提供重試鈕。
    const data=status===403?{status:'forbidden'}:status===429?{status:'rate-limited'}:body?.data||null;
    slot.dataset.shopState=body?'done':'';slot.innerHTML=shopsMarkup(data);
    slot.querySelector?.('[data-shop-retry]')?.addEventListener?.('click',()=>{slot.dataset.shopState='';loadShops(slot,opts)},{once:true});
    onState?.(body?shopState(body.data):'error');
  }
  async function loadGraded(slot,opts={}){
    const {card,market,gameId,fetchFn=root.fetch.bind(root),onState,skipShopLinks=false}=opts;
    const query=gradedQuery(card,market);
    if(!slot||slot.dataset.gradedState)return;
    if(!query)return loadSnkrdunk(slot,{card,gameId,onState,skipShopLinks});
    slot.dataset.gradedState='loading';
    let body=null,status=0;
    try{const response=await fetchFn(`/api/graded-prices?${query}`);status=response.status;if(response.ok)body=await response.json()}catch{body=null}
    if(!slot.isConnected)return;
    // 403 表示跨站或非本站頁面請求被擋下，改顯示提示文字且不提供重試鈕。
    const data=status===403?{status:'forbidden'}:status===429?{status:'rate-limited'}:body?.data||null;
    slot.dataset.gradedState=body?'done':'';
    const link=gradedSearchLink(card);
    const gradedHtml=gradedMarkup(data,card)||gradedSection(body?t('目前沒有成交資料來源。'):t('暫時讀不到。'),(body?'':`<button type="button" class="ptl-retry" data-graded-retry>${t('重試')}</button>`)+link);
    slot.innerHTML=gradedHtml+(skipShopLinks?'':snkrdunkMarkup(card,'',gameId));
    slot.querySelector?.('[data-graded-retry]')?.addEventListener?.('click',()=>{slot.dataset.gradedState='';loadGraded(slot,opts)},{once:true});
    onState?.(body?gradedState(body.data):'error');
  }
  // 沒有鑑定卡查詢（台版、其他遊戲）的卡，明寫沒有成交資料來源，底下仍放 SNKRDUNK 外連（非寶可夢上方已放過時可略過重複）；已經載入過的區塊不覆蓋。
  function loadSnkrdunk(slot,{card,gameId,onState,skipShopLinks=false}={}){if(!slot||slot.dataset.gradedState)return;slot.dataset.gradedState='done';slot.innerHTML=gradedSection(t('目前沒有成交資料來源。'),gradedSearchLink(card))+(skipShopLinks?'':snkrdunkMarkup(card,'',gameId));onState?.('no')}

  // P5：「各平台價格」總覽。上半是 Cardmarket／TCGplayer 的參考價表；下半只標每個來源「有／沒有／查不到」並跳到該區或外連，不把 eBay 數字抄進來。
  // ebayState／gradedState 把兩個區塊的載入結果收成同一組狀態（yes／no／error／na），由 loadEbay／loadGraded 的 onState 回報。
  const ebayState=data=>data?.status==='ok'?(data.tiers?tierItems(data):ebayItems(data.items)).length?'yes':'no':data?.status==='no-match'||data?.status==='not-configured'?'no':'error';
  const gradedState=data=>data?.status==='ok'?'yes':data?.status==='daily-limit'?'error':'no';
  const ovNature=p=>({cardmarket:t('參考價'),tcgplayer:t('市價')})[p]||t('參考價');
  const ovState=s=>({loading:[t('讀取中…'),'wait'],yes:[t('有'),'yes'],no:[t('沒有'),'no'],error:[t('查不到'),'no'],na:[t('不查詢'),'no'],ask:[t('點了才查'),'wait']})[s]||[t('查不到'),'no'];
  const OV_EBAY_ID='ebay-listings',OV_GRADED_ID='graded-prices';
  function platformsBlock(platforms,searchName){
    if(platforms===undefined)return `<p class="meta" role="status">${t('正在讀取價格紀錄…通常幾秒內完成')}</p>`;
    if(!platforms)return `<p class="meta" role="status">${t('暫時讀不到價格紀錄，不影響其他資料。')}</p>`;
    const {text,recent=[],stale=[]}=platforms,link=row=>row.url?`<a href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">${esc(t('到 {market} 看這張',{market:row.market}))}</a>`:searchName?`<a href="${esc(searchUrl(row.provider,searchName))}" target="_blank" rel="noopener noreferrer">${esc(t('到 {market} 搜尋這張',{market:row.market}))}</a>`:'';
    const table=recent.length?`<p class="meta">${esc(text)}</p><div class="ptl-table" role="region" aria-label="${esc(t('Cardmarket 與 TCGplayer 參考價，可捲動'))}" tabindex="0"><table><thead><tr><th scope="col">${t('價格性質與版本')}</th><th scope="col">${t('新台幣')}<span class="pov-th-sub">${t('（原幣・更新日）')}</span></th></tr></thead><tbody>${recent.map(row=>`<tr><td><b>${esc(sourceInfo(row.provider).plain||row.market)} ${esc(ovNature(row.provider))}</b> ${esc(row.label)}${link(row)?`<br>${link(row)}`:''}</td><td><b>${esc(row.twd)}</b><br><small>${row.original?`${esc(row.original)}・`:''}${esc(t('{date} 更新',{date:md(row.time)}))}</small></td></tr>`).join('')}</tbody></table></div>`:`<p class="meta" role="status">${stale.length?t('沒有近期參考價。'):t('沒有各平台的價格紀錄；查得到日本鞋店或 TCGplayer 市價時，會顯示在頁面上方。')}</p>`;
    return table+(stale.length?`<h5>${t('過期的舊紀錄，僅供參考')}</h5><ul class="ptl-stale">${stale.map(row=>`<li>${esc(row.original?t('{market} {label}：{twd}（{original}），{date} 的紀錄',{market:row.market,label:row.label,twd:row.twd,original:row.original,date:md(row.time)}):t('{market} {label}：{twd}，{date} 的紀錄',{market:row.market,label:row.label,twd:row.twd,date:md(row.time)}))}</li>`).join('')}</ul>${[...new Map(stale.map(row=>[row.provider,row])).values()].map(link).join(' ')}`:'');
  }
  // 純函式：platforms 未傳＝還在讀、null＝讀不到；ebay／graded 是 loading／yes／no／error／na。
  function overviewMarkup({platforms,ebay='loading',graded='loading',card,searchName}={}){
    const row=(name,state,jump,jumpText)=>{const [label,tone]=ovState(state);return `<li class="pov-row"><span class="pov-name">${esc(name)}</span><b class="pov-state pov-${tone}">${esc(label)}</b>${jump&&state!=='loading'&&state!=='na'?`<a class="pov-jump" href="#${jump}" data-jump="${jump}">${esc(jumpText)}</a>`:''}</li>`},snkrdunk=snkrdunkUrl(card);
    const snk=snkrdunk?`<li class="pov-row"><span class="pov-name">SNKRDUNK</span><b class="pov-state pov-no">${t('外部網站')}</b><a class="pov-jump" href="${esc(snkrdunk)}" target="_blank" rel="noopener noreferrer">${t('到 SNKRDUNK 查看')}<span class="sr-only">${t('（外部網站，另開分頁）')}</span></a></li>`:`<li class="pov-row"><span class="pov-name">SNKRDUNK</span><b class="pov-state pov-no">${t('沒有')}</b></li>`;
    return `<section class="ptl-now pov" aria-labelledby="pov-title"><h4 id="pov-title">${t('各平台價格')}</h4>${platformsBlock(platforms,searchName)}<h5>${t('其他來源')}</h5><p class="meta">${t('價格性質不同，不放進同一張表，這裡只標有沒有。')}</p><ul class="pov-list">${row(t('eBay 現售掛牌'),ebay,OV_EBAY_ID,t('看掛牌'))}${row(t('eBay 鑑定卡成交價'),graded,OV_GRADED_ID,t('看成交'))}${snk}</ul></section>`;
  }

  root.PriceTimeline={overviewMarkup,platformsBlock,ebayState,gradedState,ebayMarkup,ebayItems,ebayQueryString,printedNumber,loadEbay,shopQueryString,shopsMarkup,loadShops,gradedQuery,gradedMarkup,gradedSearchLink,loadGraded,loadSnkrdunk,snkrdunkUrl,snkrdunkItemUrl,snkrdunkMarkup,shopSearchLinks,shopSearchMarkup,versusAverage,model,expand,compareText,highlights,rangeOptions,eventsIn,dateTicks,sweepMs,periodBars,movingAverage,biggestJump,recordRows,platformSummary,searchUrl,productUrl,gradedSearchUrl,rangeValueText,barValueText,dayText,sourceTime,load};
})(typeof window!=='undefined'?window:globalThis);
