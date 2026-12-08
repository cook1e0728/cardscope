// 首頁「最新系列」卡片的資料邏輯（只有純函式，畫面在 series-band.js）：顯示名稱、對應大獎縮圖、卡片上的小資訊。
// 名稱用目錄原有的欄位（nameZh 來自 data/series-zh.json 與 localizeProductName）；縮圖來自 /api/series-hits；沒有的欄位就不顯示，不補空格。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  const CJK=/[㐀-鿿豈-﫿]/,fold=value=>String(value||'').toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
  // 去掉「寶可夢系列｜」「官方尚未有中文名稱｜」這類前綴，以及結尾與系列代號重複的【EB-05】／[EB-05]（代號另外顯示）。
  const tidy=(value,code)=>{
    let text=String(value||'').replace(/^.*?系列｜/,'').replace(/^官方尚未有中文名稱｜/,'').trim();
    const tag=text.match(/\s*[【\[]([^】\]]+)[】\]]$/);
    if(tag&&code&&fold(tag[1])===fold(code))text=text.slice(0,tag.index).trim();
    return text;
  };
  // 標題優先用中文（nameZh 去前綴後還有中文字）；沒有就用日文、英文原名。原名另外留成次要文字，標題已經是原名時不重複。
  function names(item){
    const code=item?.officialCode||'',zh=tidy(item?.nameZh,code),ja=tidy(item?.nameJa,code),en=tidy(item?.nameEn,code);
    const title=(CJK.test(zh)?zh:'')||ja||en||zh||code||t('名稱待補');
    const original=[ja,en].find(name=>name&&fold(name)!==fold(title))||'';
    return {title,original:title===zh?original:''};
  }
  // 這張卡片對應的縮圖資料：先比系列 id；這個版本沒有卡（或沒資料）時借同遊戲、同代號的其他版本。
  // 寶可夢美版的系列切法與日／台版不同（同 series-band.js 的 sameSeries），美版只和美版借。
  function setFor(item,sets){
    const list=(Array.isArray(sets)?sets:[]).filter(set=>set?.game===item?.game),code=String(item?.officialCode||'').toUpperCase();
    return list.find(set=>set.seriesIds?.includes(item.id))||list.find(set=>code&&String(set.code||'').toUpperCase()===code&&(item.game!=='pokemon'||(item.region==='US')===(set.region==='US')))||null;
  }
  // 最多 3 張有圖的縮圖（伺服器已依稀有度排好）；沒有就回空陣列，畫面只放系列圖。
  const hitsOf=(set,count=3)=>(Array.isArray(set?.hits)?set.hits:[]).filter(hit=>hit?.cardId&&hit.imageUrl).slice(0,count);
  const cardCount=item=>[item?.metadata?.cardsCount,item?.metadata?.total,item?.metadata?.printedTotal].map(Number).find(value=>value>0)||0;
  // 卡片下方一行小資訊：發售日（今年省略年份，或即將發售）、收錄張數、最高稀有度；知道才寫。
  function facts(item,hits,today){
    const out=[],date=item?.releaseDate;
    // 今年的日期省略年份（「11/12」），一行放得下「最高 Ultimate Rare」這類長的稀有度名稱
    if(date)out.push(date>today?t('即將發售'):(date.slice(0,4)===String(today).slice(0,4)?date.slice(5):date).replace(/-/g,'/'));
    const count=cardCount(item);if(count)out.push(t('{n} 張',{n:count}));
    if(hits?.[0])out.push(t('最高 {rarity}',{rarity:hits[0].rarityLabel||hits[0].rarity}));
    return out;
  }
  root.homeSeriesCard={names,setFor,hitsOf,facts,cardCount};
})(typeof window!=='undefined'?window:globalThis);
