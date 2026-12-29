// 我的收藏（ADR 0045，v0 免登入）：純函式，不碰 DOM 與 localStorage，方便測試。資料只存在這台裝置。
// 一筆收藏 = {id（實體卡 id）, canonicalId, favorite, quantity, condition, finish, note, wish?, trade?, cost?, refJpy?, refDate?, seriesId?, game?, region?, printingId?, versionConfirmed?, versionUnconfirmed?}；平台價格不存（refJpy 是使用者自己填的日圓參考價），只在看總值時向 /api/prices/reference 查。
(root=>{
  function t(key,vars){return typeof I18N!=='undefined'&&I18N.t?I18N.t(key,vars):vars?String(key).replace(/\{(\w+)\}/g,(m,n)=>Object.prototype.hasOwnProperty.call(vars,n)?String(vars[n]):m):key}
  // 保留繁中原文供 CSV 匯入相容，畫面顯示走翻譯。
  const RAW_CONDITIONS=[['','未指定'],['NM','近全新 NM'],['LP','輕微使用痕跡 LP'],['MP','中度使用痕跡 MP'],['HP','明顯使用痕跡 HP'],['DMG','損傷 DMG'],['SLAB','鑑定卡（不計入參考總值）']];
  const CONDITIONS=[['',t('未指定')],['NM',t('近全新 NM')],['LP',t('輕微使用痕跡 LP')],['MP',t('中度使用痕跡 MP')],['HP',t('明顯使用痕跡 HP')],['DMG',t('損傷 DMG')],['SLAB',t('鑑定卡（不計入參考總值）')]];
  const LIMITS={itemsMax:10000,fileMaxChars:2097152,idMax:128,finishMax:60,noteMax:200,quantityMax:999,costMax:10000000,refJpyMax:100000000};
  const BACKUP_APP='cardscope-collection',BACKUP_VERSION=2,JP_BACKUP_VERSION=3,BACKUP_VERSIONS=[1,2,3]; // v2 adds the optional seriesId／game／region hints; v1 files still import。v3 只用在含日版收錄的備份：不認得收錄編號的舊前端會整份拒收，不會當成普通卡匯入
  // 鍵＝繁中原文，畫面端用 t() 翻譯；帶地區名，避免「日版 Cardmarket」被當成日本行情
  const PROVIDER_LABELS={cardmarket:'歐洲 Cardmarket',tcgplayer:'美國 TCGplayer'};
  const SOURCE_LABELS={snkrdunk:'日本行情',...PROVIDER_LABELS}; // 總值用的來源，依優先順序（ADR 0071）
  const CONTROL=/[\u0000-\u001f\u007f]/g,FINISH=/^[A-Za-z0-9._-]*$/,PRINTING_ID=/^[A-Za-z0-9._:-]{1,128}$/,UNSAFE_ID=new Set(['__proto__','constructor','prototype']);
  const idOf=value=>typeof value==='string'&&value.length>0&&value.length<=LIMITS.idMax&&!/[\u0000-\u001f\u007f]/.test(value);
  const printingIdOf=value=>typeof value==='string'&&PRINTING_ID.test(value)&&!UNSAFE_ID.has(value);
  // 遊戲王日版收錄的固定編號（jp-<cid>.<pid>.<ciid>.…，見 providers/yugioh-jp-wall.mjs 的 jpReleaseKey）
  const isJpRelease=item=>/^jp-\d+\.\d+\.\d+\./.test(String(item?.printingId??''))&&(!item.game||item.game==='yugioh');
  const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

  // Why an item is unusable (shown in the import preview), or '' when it passes. normalizeItem is this check plus the clean copy.
  function problem(raw){
    if(!plain(raw))return'不是物件';
    if(!idOf(raw.id))return'卡 id 缺少或不合理';
    const canonicalId=raw.canonicalId==null||raw.canonicalId===''?'':raw.canonicalId,condition=raw.condition==null?'':raw.condition,finish=raw.finish==null?'':raw.finish,note=raw.note==null?'':raw.note,quantity=raw.quantity==null?0:raw.quantity,favorite=raw.favorite==null?false:raw.favorite,wish=raw.wish==null?false:raw.wish,trade=raw.trade==null?0:raw.trade,cost=raw.cost==null?0:raw.cost;
    if(canonicalId!==''&&!idOf(canonicalId))return'作品層 id 不合理';
    if(raw.printingId!=null&&raw.printingId!==''&&!printingIdOf(raw.printingId))return'印刷編號格式不合理';
    if(typeof favorite!=='boolean')return'favorite 必須是 true 或 false';
    if(typeof wish!=='boolean')return'wish 必須是 true 或 false';
    if(!Number.isInteger(quantity)||quantity<0||quantity>LIMITS.quantityMax||(!(favorite||wish)&&quantity===0))return`數量必須是 1–${LIMITS.quantityMax} 的整數`;
    if(!Number.isInteger(trade)||trade<0||trade>quantity)return'可換張數必須是 0 到擁有數量的整數';
    if(!Number.isInteger(cost)||cost<0||cost>LIMITS.costMax)return`購入成本必須是 0–${LIMITS.costMax} 的整數`;
    if(raw.refJpy!=null&&(!Number.isInteger(raw.refJpy)||raw.refJpy<0||raw.refJpy>LIMITS.refJpyMax))return`我的參考價必須是 0–${LIMITS.refJpyMax} 的整數`;
    if(!CONDITIONS.some(([key])=>key===condition))return'品況不認得';
    if(typeof finish!=='string'||finish.length>LIMITS.finishMax||!FINISH.test(finish))return'版本格式不合理';
    if(typeof note!=='string'||note.length>LIMITS.noteMax)return`備註超過 ${LIMITS.noteMax} 字`;
    return'';
  }
  // seriesId／game／region／printingId are hints for series progress and exact printing identity: a malformed hint is dropped, never a reason to lose the card; empty ones are left out of the item.
  const HINT=/^[A-Za-z0-9._:-]{1,40}$/;
  const hintsOf=raw=>{const out={};if(idOf(raw.seriesId))out.seriesId=raw.seriesId;if(typeof raw.game==='string'&&HINT.test(raw.game))out.game=raw.game;if(typeof raw.region==='string'&&HINT.test(raw.region))out.region=raw.region;if(printingIdOf(raw.printingId))out.printingId=raw.printingId;return out};
  // 使用者自己填的日圓參考價與填寫日期：只跟著收藏中的卡；日期格式不對就只留價格。
  const refOf=(raw,owned)=>owned&&raw.refJpy>0?{refJpy:raw.refJpy,...(/^\d{4}-\d{2}-\d{2}$/.test(raw.refDate)?{refDate:raw.refDate}:{})}:{};
  // Strict per-item check for untrusted input (backup files). Returns a clean item or null; never throws.
  function normalizeItem(raw){
    if(problem(raw))return null;
    const {id}=raw,canonicalId=raw.canonicalId||'',condition=raw.condition||'',finish=raw.finish||'',note=raw.note||'',quantity=raw.quantity||0,favorite=raw.favorite||false,wish=raw.wish===true,trade=raw.trade||0,cost=(quantity>0||favorite)&&raw.cost>0?raw.cost:0;
    const versionConfirmed=raw.versionConfirmed===true,versionUnconfirmed=!versionConfirmed&&raw.versionUnconfirmed===true;
    return{id,canonicalId,favorite,quantity,condition,finish,note:note.replace(CONTROL,' ').trim(),...(wish?{wish:true}:{}),...(trade>0?{trade}:{}),...(cost>0?{cost}:{}),...refOf(raw,quantity>0||favorite),...hintsOf(raw),...(versionConfirmed?{versionConfirmed:true}:versionUnconfirmed?{versionUnconfirmed:true}:{})};
  }

  const editionClash=(a,b)=>['region','seriesId'].some(key=>a[key]&&b[key]&&a[key]!==b[key]);
  // 同卡合併前先檢查印刷／版本是否明確不同或無法確認相同：不同印刷或無法確認時，不可把另一筆的參考價／成本／日期混補進留下的那筆。
  function printingMismatch(a,b){
    if(!a||!b)return'';
    const pa=printingIdOf(a.printingId)?a.printingId:'',pb=printingIdOf(b.printingId)?b.printingId:'';
    if(pa&&pb)return pa===pb?'':'different';
    if(pa!==pb)return'unconfirmed';
    if(a.seriesId&&b.seriesId&&a.seriesId!==b.seriesId)return'different';
    if(Boolean(a.versionConfirmed)!==Boolean(b.versionConfirmed)){
      const unconf=a.versionConfirmed?b:a;
      if(!unconf.refJpy&&!unconf.cost)return'';
      return'unconfirmed';
    }
    if(a.region&&b.region&&a.region!==b.region)return'different';
    if(a.versionUnconfirmed||b.versionUnconfirmed)return'unconfirmed';
    if((a.game==='yugioh'||b.game==='yugioh')&&!pa&&!pb)return'unconfirmed';
    return'';
  }

  // Same card twice: star if either has it, larger quantity (re-importing never doubles), the existing text fields win unless empty. A confirmed edition owns its region over an older guess.
  // planImport checks printingMismatch and moveItem has its own checks. Legacy UI moves IDs using mergeItems(...).items and cannot handle skipped rows.
  function mergeItem(a,b){
    const quantity=Math.max(a.quantity,b.quantity),wish=Boolean(a.wish||b.wish),trade=Math.min(quantity,Math.max(a.trade||0,b.trade||0)),cost=(quantity>0||a.favorite||b.favorite)?(a.cost||b.cost||0):0;
    const versionConfirmed=Boolean(a.versionConfirmed||b.versionConfirmed),versionUnconfirmed=!versionConfirmed&&Boolean(a.versionUnconfirmed||b.versionUnconfirmed);
    const region=a.versionConfirmed?a.region:b.versionConfirmed?b.region:a.region||b.region;
    return{id:a.id,canonicalId:a.canonicalId||b.canonicalId,favorite:a.favorite||b.favorite,quantity,condition:a.condition||b.condition,finish:a.finish||b.finish,note:a.note||b.note,...(wish?{wish:true}:{}),...(trade>0?{trade}:{}),...(cost>0?{cost}:{}),...refOf(a.refJpy>0?a:b,quantity>0||a.favorite||b.favorite),...hintsOf({seriesId:a.seriesId||b.seriesId,game:a.game||b.game,region,printingId:a.printingId||b.printingId}),...(versionConfirmed?{versionConfirmed:true}:versionUnconfirmed?{versionUnconfirmed:true}:{})};
  }
  function mergeItems(existing,incoming,strict=false){
    const map=new Map(existing.map(item=>[item.id,item])),conflicts=[];let added=0,merged=0;
    for(const item of incoming){
      const hit=map.get(item.id);
      if(hit){
        if(JSON.stringify(hit)===JSON.stringify(item))continue;
        const reason=strict&&printingMismatch(hit,item);
        if(reason){conflicts.push({id:item.id,reason,existing:hit,incoming:item});continue}
        const next=mergeItem(hit,item);
        if(JSON.stringify(next)!==JSON.stringify(hit))merged++;
        map.set(item.id,next);
      }else{map.set(item.id,item);added++}
    }
    return{items:[...map.values()],added,merged,conflicts};
  }

  // 舊 ID 那筆併進實體卡 to（同一張卡，不是匯入）：空欄互補、張數取大；newer＝舊 ID 那筆較新，內容與張數以它為準。
  // 遊戲王兩筆的印刷不同，或分不清價格屬於哪個印刷時回傳 null：兩筆都留著，不丟資料也不混價。
  function moveItem(items,from,to,newer=false){
    const moved={...from,id:to},same=items.find(item=>item.id===to),rest=items.filter(item=>item.id!==from.id);
    if(!same)return[...rest,moved];
    const pa=same.printingId||'',pb=moved.printingId||'',priced=item=>item.refJpy>0||item.cost>0;
    if((pa||pb||same.game==='yugioh'||moved.game==='yugioh')&&!(pa&&pa===pb)&&(pa&&pb||editionClash(same,moved)||priced(moved)&&(pa||priced(same))||priced(same)&&pb))return null;
    const merged=newer?{...mergeItem(moved,same),quantity:moved.quantity}:mergeItem(same,moved);
    return rest.map(item=>item.id===to?merged:item);
  }

  // Compact on purpose (empty fields left out): 10,000 cards must still fit under the 2 MB import limit.
  const exportItem=({id,canonicalId,favorite,quantity,condition,finish,note,wish,trade,cost,refJpy,refDate,seriesId,game,region,printingId,versionConfirmed,versionUnconfirmed})=>Object.fromEntries(Object.entries({id,canonicalId,favorite:favorite||'',quantity,condition,finish,note,wish:wish||'',trade:trade>0?trade:'',cost:cost>0?cost:'',refJpy:refJpy>0?refJpy:'',refDate,seriesId,game,region,printingId,versionConfirmed:versionConfirmed||'',versionUnconfirmed:versionUnconfirmed||''}).filter(([,value])=>value!==''&&value!=null));
  function exportBackup(items,now=new Date()){return{app:BACKUP_APP,version:items.some(isJpRelease)?JP_BACKUP_VERSION:BACKUP_VERSION,exportedAt:now.toISOString(),items:items.map(exportItem)}}

  // The one validator behind both the old parseBackup and the import preview. Whole-file problems reject the file; single bad items are skipped with a reason.
  function readBackupJson(text){
    let data;try{data=JSON.parse(text)}catch{return{error:'不是有效的 JSON 檔案'}}
    if(!plain(data)||data.app!==BACKUP_APP)return{error:'不是 CardSeek 收藏備份檔'};
    if(!BACKUP_VERSIONS.includes(data.version))return{error:'備份檔版本不支援'};
    if(!Array.isArray(data.items))return{error:'備份檔缺少 items'};
    if(data.items.length>LIMITS.itemsMax)return{error:`備份檔超過 ${LIMITS.itemsMax.toLocaleString('en-US')} 筆上限`};
    return{rows:data.items,beforeReleases:data.version<JP_BACKUP_VERSION};
  }
  function collect(rows,{strict=false}={}){
    const seen=new Map(),problems=[];
    rows.forEach((raw,index)=>{
      let reason=problem(raw);if(!reason&&strict&&(UNSAFE_ID.has(raw.id)||(raw.canonicalId!=null&&UNSAFE_ID.has(raw.canonicalId))))reason='卡 id 不安全';
      if(reason){problems.push({index:index+1,reason});return}
      // Import: owning means quantity >= 1; a star-only item from an old v1 backup counts as 1 (same rule as the app).
      let item=normalizeItem(raw);if(strict)item={...item,favorite:false,quantity:collectedQuantity(item)};
      if(seen.has(item.id)){
        const prev=seen.get(item.id);
        if(JSON.stringify(prev)!==JSON.stringify(item)&&printingMismatch(prev,item)){
          problems.push({index:index+1,reason:'同卡印刷版本不同或無法確認相同，未自動合併'});
          return;
        }
        seen.set(item.id,mergeItem(prev,item));
      }else seen.set(item.id,item);
    });
    return{items:[...seen.values()],problems};
  }
  function parseBackup(text){
    if(typeof text!=='string'||!text.trim())return{error:'檔案是空的'};
    if(text.length>LIMITS.fileMaxChars)return{error:'檔案過大（上限 2 MB）'};
    const file=readBackupJson(text);if(file.error)return file;
    const {items,problems}=collect(file.rows);
    return{items,skipped:problems.length};
  }

  // CSV as written by the 「下載清單 CSV」 button (BOM, quoted cells, a leading ' in front of formula-like text). Returns rows of cells.
  function parseCsv(text){
    const rows=[];let row=[],cell='',quoted=false;
    const src=text.charCodeAt(0)===0xFEFF?text.slice(1):text;
    for(let i=0;i<src.length;i++){
      const ch=src[i];
      if(quoted){if(ch==='"'){if(src[i+1]==='"'){cell+='"';i++}else quoted=false}else cell+=ch}
      else if(ch==='"'&&cell==='')quoted=true;
      else if(ch===','){row.push(cell);cell=''}
      else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&src[i+1]==='\n')i++;row.push(cell);cell='';rows.push(row);row=[]}
      else cell+=ch;
    }
    if(cell!==''||row.length){row.push(cell);rows.push(row)}
    return rows.filter(cells=>cells.some(value=>value!==''));
  }
  const CSV_ID='卡片 ID',JP_CSV_ID='卡片 ID（含日版收錄）'; // 含日版收錄的 CSV 換掉必要欄名：舊前端會整份拒收
  const CSV_COLUMNS={[CSV_ID]:'id',[JP_CSV_ID]:'id','作品層 ID':'canonicalId','數量':'quantity','品況':'condition','版本':'finish','備註':'note','系列 ID':'seriesId','遊戲':'game','地區':'region','印刷編號':'printingId','願望單':'wish','可換張數':'trade','購入成本':'cost','我的參考價（日圓）':'refJpy','我的參考價日期':'refDate'};
  function readBackupCsv(text){
    const table=parseCsv(text),header=table[0]||[],cols=header.map(name=>CSV_COLUMNS[name.trim()]);
    if(!cols.includes('id')||!cols.includes('quantity'))return{error:'不是 CardSeek 匯出的 CSV（缺少「卡片 ID」或「數量」欄）'};
    if(table.length-1>LIMITS.itemsMax)return{error:`CSV 超過 ${LIMITS.itemsMax.toLocaleString('en-US')} 筆上限`};
    const unquote=value=>value.replace(/^'(?=\s*[=+@-])/,'');
    return{beforeReleases:!header.some(name=>name.trim()===JP_CSV_ID),rows:table.slice(1).map(cells=>{
      const raw={};cols.forEach((key,at)=>{if(key)raw[key]=unquote(cells[at]??'')});
      // quantity is text in a CSV: digits only; anything else stays a string so the shared check rejects it
      if(/^\d+$/.test(raw.quantity))raw.quantity=Number(raw.quantity);
      const label=raw.condition;if(label)raw.condition=(CONDITIONS.find(([key,name])=>key===label||name===label)||RAW_CONDITIONS.find(([key,name])=>name===label))?.[0]??label;else raw.condition='';
      if('printingId' in raw){const pid=String(raw.printingId).trim();if(pid==='')delete raw.printingId;else raw.printingId=pid}
      if('wish' in raw){const w=String(raw.wish).trim();if(w===''||/^(否|false|0|no|n)$/i.test(w))delete raw.wish;else if(/^(是|true|1|yes|y)$/i.test(w))raw.wish=true}
      if('trade' in raw){const t=String(raw.trade).trim();if(t==='')delete raw.trade;else if(/^\d+$/.test(t))raw.trade=Number(t)}
      if('cost' in raw){const c=String(raw.cost).trim();if(c==='')delete raw.cost;else if(/^\d+$/.test(c))raw.cost=Number(c)}
      if('refJpy' in raw){const r=String(raw.refJpy).trim();if(r==='')delete raw.refJpy;else if(/^\d+$/.test(r))raw.refJpy=Number(r)}
      return raw;
    })};
  }

  // ---- 外部 CSV 匯入（Collectr／PriceCharting／一般 CSV）----
  // 欄名不分大小寫、去頭尾空白，將連字號／底線／空白視為相同。
  const EXT_LIMIT=300,EXT_GRADED=/PSA|BGS|CGC|SGC|ARS|TAG|\b(10|9\.5|9)\b/i,EXT_UNGRADED=/\b(ungraded|raw)\b/i;
  const normHeader=s=>String(s??'').trim().toLowerCase().replace(/[-_\s]+/g,' ');
  const EXT_COLS={name:new Set(['product name','name','card name','card']),set:new Set(['set','set name','console name','console','expansion']),number:new Set(['card number','number','no','collector number']),quantity:new Set(['quantity','qty','count']),grade:new Set(['grade','condition','card condition'])};
  function splitTrailingNumber(rawName){
    const text=String(rawName??'').trim();
    const hash=text.match(/^(.+?)\s+#([A-Za-z0-9][A-Za-z0-9/_-]*)$/);
    if(hash)return{name:hash[1].trim(),number:hash[2].trim()};
    const slash=text.match(/^(.+?)\s+([A-Za-z0-9_-]*\d[A-Za-z0-9_-]*\/[A-Za-z0-9_-]+)$/);
    if(slash)return{name:slash[1].trim(),number:slash[2].trim()};
    return{name:text,number:''};
  }
  function readExternalCsv(text){
    const table=parseCsv(text),header=table[0]||[],rawLower=new Set(header.map(h=>String(h??'').trim().toLowerCase())),norms=header.map(normHeader),normSet=new Set(norms);
    const findCol=set=>norms.findIndex(h=>set.has(h));
    const nameCol=findCol(EXT_COLS.name);
    if(nameCol<0)return{error:'認不出這個 CSV 的欄位（需要卡名欄，例如 Product Name）'};
    const setCol=findCol(EXT_COLS.set),numCol=findCol(EXT_COLS.number),qtyCol=findCol(EXT_COLS.quantity);
    const gradeCols=norms.reduce((acc,h,i)=>{if(EXT_COLS.grade.has(h))acc.push(i);return acc},[]);
    const source=normSet.has('portfolio name')||(normSet.has('product name')&&normSet.has('card number'))?'collectr':rawLower.has('product-name')||rawLower.has('console-name')?'pricecharting':'generic';
    const dataRows=table.slice(1).map((cells,i)=>({cells,line:i+2})).filter(({cells})=>cells.some(v=>String(v??'').trim()!==''));
    if(dataRows.length>EXT_LIMIT)return{error:`外部 CSV 一次最多 ${EXT_LIMIT} 列，請分批匯入`};
    const rows=[],problems=[];
    for(const {cells,line} of dataRows){
      const cell=at=>at>=0?String(cells[at]??'').trim():'';
      let name=cell(nameCol),number=cell(numCol);
      const set=cell(setCol),qtyRaw=cell(qtyCol);
      if(!number&&name){const pulled=splitTrailingNumber(name);name=pulled.name;number=pulled.number}
      if(!name){problems.push({line,reason:'缺少卡名'});continue}
      let quantity=1;
      if(qtyRaw!==''){
        if(!/^\d+$/.test(qtyRaw)){problems.push({line,reason:`數量必須是 1–${LIMITS.quantityMax} 的整數`});continue}
        const n=Number(qtyRaw);
        if(n<1||n>LIMITS.quantityMax){problems.push({line,reason:`數量必須是 1–${LIMITS.quantityMax} 的整數`});continue}
        quantity=n;
      }
      const graded=gradeCols.some(at=>{const v=cell(at);return Boolean(v)&&!EXT_UNGRADED.test(v)&&EXT_GRADED.test(v)});
      rows.push({line,name,set,number,quantity,graded});
    }
    return{source,rows,problems};
  }
  // 卡號正規化：去開頭 #、取 / 前半、去空白大寫；純數字去掉前導 0，含字母的保留原字樣。
  function cardNumberKey(text){
    const s=String(text??'').trim().replace(/^#+\s*/,'').split('/')[0].trim().toUpperCase().replace(/\s+/g,' ');
    return /^\d+$/.test(s)?String(Number(s)):s;
  }
  const setMatchKey=text=>String(text??'').toLowerCase().replace(/[\p{P}\p{S}\s]+/gu,'');
  function pickExternalMatch(row,results,seriesNameOf){
    const list=Array.isArray(results)?results:[],getSeries=typeof seriesNameOf==='function'?seriesNameOf:()=>'';
    const wantNum=cardNumberKey(row?.number),wantName=String(row?.name??'').trim().toLowerCase();
    const seen=new Map();
    for(const card of list){
      if(!card||typeof card!=='object')continue;
      const ps=Array.isArray(card.printings)&&card.printings.length?card.printings:[{cardId:card.id,localCardNumber:card.officialCardNumber,seriesId:card.seriesId,nameEn:card.nameEn}];
      for(const p of ps){
        if(!p||typeof p!=='object')continue;
        const cid=String(p.cardId||card.id||'');if(!cid)continue;
        let hit=false;
        if(wantNum){
          const pNum=p.localCardNumber??(ps.length===1?card.officialCardNumber:'');
          hit=Boolean(pNum)&&cardNumberKey(pNum)===wantNum;
        }else if(wantName){
          hit=String(card.nameEn||'').trim().toLowerCase()===wantName||String(p.nameEn||'').trim().toLowerCase()===wantName;
        }
        if(hit&&!seen.has(cid))seen.set(cid,{id:cid,seriesId:p.seriesId||card.seriesId||''});
      }
    }
    const candidates=[...seen.values()];
    if(!candidates.length)return{reason:'找不到相符的卡'};
    if(candidates.length===1)return{id:candidates[0].id};
    const setKey=setMatchKey(row?.set);
    if(setKey){
      const narrowed=candidates.filter(c=>setMatchKey(getSeries(c.seriesId)).includes(setKey));
      if(narrowed.length===1)return{id:narrowed[0].id};
    }
    return{reason:'有多張同名同號，無法判斷系列'};
  }

  // Import preview input: a CardSeek JSON backup or CSV, or an external Collectr/PriceCharting/generic CSV. Every check runs here, before anything is written; bad rows are skipped with the reason.
  function parseImport(text){
    if(typeof text!=='string'||!text.trim())return{error:'檔案是空的'};
    text=text.replace(/^﻿/,''); // 記事本／Excel 存的 UTF-8 檔開頭有 BOM，JSON.parse 會失敗
    if(text.length>LIMITS.fileMaxChars)return{error:'檔案過大（上限 2 MB）'};
    const format=text.trimStart()[0]==='{'?'json':'csv',file=format==='json'?readBackupJson(text):readBackupCsv(text);
    if(file.error){
      if(format==='csv'){
        const ext=readExternalCsv(text);
        if(!ext.error)return{format:'external',external:{source:ext.source,rows:ext.rows},problems:ext.problems};
        if(ext.error.includes('300 列'))return ext;
      }
      return file;
    }
    const {items,problems}=collect(file.rows,{strict:true}),lost=[];
    // 舊格式卻有日版收錄：是不認得它的舊分頁匯出的，金額可能是看著別版填的。版本照收，金額不收、另外列出來。
    const clean=file.beforeReleases?items.map(item=>{
      if(!isJpRelease(item)||!(item.refJpy>0||item.cost>0))return item;
      lost.push(item);const {refJpy,refDate,cost,...rest}=item;return rest;
    }):items;
    return{format,items:clean,problems,rows:file.rows.length,...(lost.length?{lost}:{})};
  }
  // What an import would do. Merge: the same card keeps the larger quantity (never adds, so importing twice changes nothing), and conflicting/unconfirmed printings stay separate in conflicts without cross-filling prices/cost. Replace: the file becomes the whole collection.
  function planImport(existing,incoming,replace=false){
    if(!replace){const merged=mergeItems(existing,incoming,true);return{items:merged.items,added:merged.added,updated:merged.merged,unchanged:incoming.length-merged.added-merged.merged-merged.conflicts.length,removed:0,skippedConflicts:merged.conflicts.length,conflicts:merged.conflicts}}
    const old=new Map(existing.map(item=>[item.id,item])),keep=new Set(incoming.map(item=>item.id));let added=0,updated=0,unchanged=0;
    for(const item of incoming){const hit=old.get(item.id);if(!hit)added++;else if(JSON.stringify(hit)!==JSON.stringify(item))updated++;else unchanged++}
    return{items:incoming,added,updated,unchanged,removed:existing.filter(item=>!keep.has(item.id)).length,skippedConflicts:0,conflicts:[]};
  }

  // Owning a card is quantity > 0. The old star list moves into quantities once: an existing count stays, a star without a valid count becomes 1.
  function migrateFavorites(favoriteIds,watchlist){
    const next={...watchlist};let added=0;
    for(const id of favoriteIds){const count=Number(next[id]);if(idOf(id)&&!UNSAFE_ID.has(id)&&!(Number.isInteger(count)&&count>0)){next[id]=1;added++}}
    return{watchlist:next,added};
  }
  // A starred item from an old backup (quantity 0) counts as 1.
  const collectedQuantity=item=>item.quantity>0?item.quantity:item.favorite?1:0;

  // Legacy storage (cardscope-favorites array, cardscope-watchlist {id:quantity}, cardscope-watchlist-meta {id:snapshot}) <-> items.
  function itemsFromLegacy(favoriteIds,watchlist,meta){
    const has=id=>favoriteIds.has?favoriteIds.has(id):favoriteIds.includes(id);
    const wishIds=Object.keys(meta||{}).filter(id=>meta[id]?.wish===true);
    return[...new Set([...favoriteIds,...Object.keys(watchlist||{}),...wishIds])].map(id=>{
      const m=meta?.[id]||{},count=Number(watchlist?.[id]),quantity=Number.isInteger(count)&&count>0?Math.min(count,LIMITS.quantityMax):0,wish=m.wish===true,rawTrade=Number(m.trade),trade=Number.isInteger(rawTrade)&&rawTrade>0?Math.min(rawTrade,quantity):0,rawCost=Number(m.cost),cost=(quantity>0||has(id))&&Number.isInteger(rawCost)&&rawCost>0?Math.min(rawCost,LIMITS.costMax):0,refJpy=Number(m.refJpy),ref=refOf({refJpy:Number.isInteger(refJpy)?Math.min(refJpy,LIMITS.refJpyMax):0,refDate:m.refDate},quantity>0||has(id));
      const rawPrinting=m.printingId==null?'':String(m.printingId).trim(),printingId=printingIdOf(rawPrinting)?rawPrinting:'';
      const item={id,canonicalId:m.canonicalId,favorite:has(id),quantity,condition:m.condition,finish:m.finish,note:m.note,...(wish?{wish:true}:{}),...(trade>0?{trade}:{}),...(cost>0?{cost}:{}),...ref,seriesId:m.seriesId,game:m.game,region:m.region,...(printingId?{printingId}:{}),versionConfirmed:m.versionConfirmed,versionUnconfirmed:m.versionUnconfirmed};
      // An old stored entry that fails the strict check must not disappear: keep it with only what is certain.
      return normalizeItem(item)||{id:String(id),canonicalId:'',favorite:has(id),quantity,condition:'',finish:'',note:'',...(wish?{wish:true}:{}),...(trade>0?{trade}:{}),...(cost>0?{cost}:{}),...ref,...(printingId?{printingId}:{})};
    });
  }

  // Old entries may hold a canonical id (search, detail) or a physical id (browse). `card` is the /api/cards/:id payload.
  // A canonical id with several physical cards (JP/TW/US) is never guessed: it stays as is with choices to pick from.
  function locateCard(key,card){
    const ps=card?.printings||[],physical=[...new Set([...(card?.physicalCardIds||[]),...ps.map(p=>p.cardId)].filter(Boolean).map(String))],canonicalId=String(card?.canonicalId||card?.id||'');
    if(!physical.length||physical.includes(key))return{id:key,canonicalId};
    if(physical.length===1)return{id:physical[0],canonicalId};
    const seen=new Set();
    return{id:key,canonicalId,ambiguous:true,choices:ps.filter(p=>p.cardId&&!seen.has(p.cardId)&&seen.add(p.cardId)).map(p=>({cardId:String(p.cardId),region:p.region||'',set:p.localSetCode||'',number:p.localCardNumber||'',rarity:p.rarity||'',variant:p.metadata?.variantName||''}))};
  }

  // Cardmarket says holo / TCGplayer says holofoil for the same finish (the site labels them alike), so compare by this key.
  const FINISH_ALIASES={holofoil:'holo',reverseholofoil:'reverse',reverseholo:'reverse'};
  const finishKey=value=>{const key=String(value||'').toLowerCase().replace(/[-_ ]/g,'');return FINISH_ALIASES[key]||key};

  // The only finish a card has prices for (all rows share one finish key and it is not blank), else ''. The UI shows it as the default version; nothing is stored.
  const soleFinish=prices=>{const rows=prices||[];return rows.length&&new Set(rows.map(p=>finishKey(p.variant))).size===1?rows[0].variant||'':''};

  // Reference total. Per provider and entry: a chosen finish must match a snapshot variant (same finish key); with no finish chosen, one variant is used
  // and several variants mean "choose a version" (never picked for the user). Slabs and cards without snapshots are not counted.
  // 給了 shopById（Map：卡片 ID → 日本鞋店價）就是算總值：每張卡只算一個價格，依 SOURCE_LABELS 的順序取第一個（ADR 0071）。沒給就是面交計算機：各來源分開算，不能相加。
  function valuate(entries,pricesById,shopById){
    const owned=entries.filter(entry=>collectedQuantity(entry)>0);
    const byProvider={},perEntry={},uncounted=[],dates=[],cost={total:0,entries:0,byProvider:{}};
    for(const {id,condition,finish,cost:rawCost} of owned){
      const qty=1/* 收藏不計張數（2026-11-27）：舊資料的多張也只算一張 */,prices=Object.hasOwn(pricesById,id)&&pricesById[id]||[],counted=[];let needsFinish=false,reason='';
      const itemCost=Number.isInteger(rawCost)&&rawCost>0?rawCost:0;
      if(itemCost>0){cost.total+=itemCost;cost.entries++}
      const shop=['','normal','holo'].includes(finishKey(finish))&&shopById?.get(id); // 只有一般／閃卡才用鞋店一般版價（ADR 0071），反閃等特定版本不套用
      if(condition==='SLAB')reason='slab';
      else if(shop?.noEstimate)reason='no-estimate';
      else if(shop)counted.push({provider:'snkrdunk',price:shop,qty});
      else if(!prices.length)reason='none';
      else for(const provider of Object.keys(PROVIDER_LABELS)){
        const own=prices.filter(p=>p.provider===provider);if(!own.length)continue;
        const pick=finish?own.filter(p=>finishKey(p.variant)===finishKey(finish)):own.length===1?own:[];
        if(pick.length!==1){if(!finish)needsFinish=true;continue}
        counted.push({provider,price:pick[0],qty});
        if(shopById)break;
      }
      if(!reason&&!counted.length)reason=needsFinish?'choose':'no-match';
      perEntry[id]={counted,reason,needsFinish};
      if(counted.length){for(const {provider,price} of counted){const row=byProvider[provider]??={twd:0,entries:0,missingFx:0};row.entries++;if(Number.isFinite(price.amountTwd)){row.twd+=price.amountTwd*qty;if(itemCost>0){const crow=cost.byProvider[provider]??={cost:0,twd:0,entries:0};crow.cost+=itemCost;crow.twd+=price.amountTwd*qty;crow.entries++}}else row.missingFx++;if(price.snapshotDate)dates.push(price.snapshotDate)}}
      else uncounted.push({id,reason});
    }
    dates.sort();
    return{byProvider,perEntry,uncounted,counted:owned.length-uncounted.length,total:owned.length,dateFrom:dates[0]||'',dateTo:dates.at(-1)||'',cost};
  }

  // 自己填的日圓參考價合計：和平台參考價分開算、不相加；一張卡算一張（同 valuate）。
  function refTotal(entries){const rows=entries.filter(entry=>entry.refJpy>0);return{jpy:rows.reduce((sum,entry)=>sum+entry.refJpy,0),entries:rows.length}}

  // 面交計算機：雙方各自以 valuate 計算，只在同一來源內比較（絕不把 Cardmarket 與 TCGplayer 混加）。
  function tradeBalance(give,get,pricesById){
    const toEntries=list=>(Array.isArray(list)?list:[]).filter(x=>x&&idOf(x.id)).map(x=>({id:x.id,quantity:1,condition:'',finish:typeof x.finish==='string'?x.finish:''}));
    const prices=pricesById&&typeof pricesById==='object'?pricesById:{};
    const giveVal=valuate(toEntries(give),prices),getVal=valuate(toEntries(get),prices),byProvider={};
    for(const provider of Object.keys(PROVIDER_LABELS)){
      const gv=giveVal.byProvider[provider],gt=getVal.byProvider[provider];
      const giveCounted=gv?gv.entries-(gv.missingFx||0):0,getCounted=gt?gt.entries-(gt.missingFx||0):0;
      if(!giveCounted&&!getCounted)continue;
      const giveSum=gv?gv.twd:0,getSum=gt?gt.twd:0;
      byProvider[provider]={give:giveSum,get:getSum,diff:getSum-giveSum,giveCounted,getCounted};
    }
    return{give:giveVal,get:getVal,byProvider};
  }

  // Series progress. Owned = cards (not copies) in the collection that belong to the series: stored seriesId, or (older entries without one) an id on the wall now showing.
  function ownedInSeries(items,seriesId,wallIds=[]){
    const wall=new Set(wallIds.map(String)),hit=new Set();
    for(const item of items)if(collectedQuantity(item)>0&&((seriesId&&item.seriesId===seriesId)||wall.has(item.id)))hit.add(item.id);
    return hit.size;
  }
  function seriesProgress(owned,total){
    const have=Math.min(Math.max(owned,0),total);
    return{owned:have,total,missing:total-have,percent:total>0?have>=total?100:Math.min(99,Math.floor(have/total*100)):0};
  }
  // Collection grouped by the stored seriesId, most cards first; entries without one are counted apart (opening their series wall fills it in).
  function seriesBreakdown(items,limit=10){
    const groups=new Map();let unknown=0;
    for(const item of items){if(collectedQuantity(item)<1)continue;if(!item.seriesId){unknown++;continue}const group=groups.get(item.seriesId)||{seriesId:item.seriesId,game:item.game||'',owned:0};group.owned++;if(!group.game&&item.game)group.game=item.game;groups.set(item.seriesId,group)}
    const rows=[...groups.values()].sort((a,b)=>b.owned-a.owned||(a.seriesId<b.seriesId?-1:1));
    return{rows:rows.slice(0,limit),seriesCount:rows.length,unknown};
  }

  // ---- 雲端同步（docs/NEXT_PHASE_PLAN.md Y）----
  // 同步用的一筆 = 收藏項目加 updatedAt（ISO 字串），或墓碑 {id,deleted:true,updatedAt}。mergeSync 是純函式：同一 id 取 updatedAt 較新的；
  // 刪除留墓碑，超過 30 天清掉。兩邊順序對調結果相同（時間相同時墓碑勝，再相同就比欄位字串，所以不依賴順序）。
  // shortcut: 墓碑過期後清掉，所以停用超過 30 天的裝置回來時，它那邊沒改過的舊項目會把已刪的卡帶回來；要避免就得保留更久或改用版本向量。
  const SYNC_TOMBSTONE_DAYS=30,SYNC_FUTURE_MS=24*3600*1000;
  const ISO_TIME=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
  const timeOf=value=>{const ms=typeof value==='string'&&ISO_TIME.test(value)?Date.parse(value):NaN;return Number.isFinite(ms)?ms:0};
  const stable=entry=>JSON.stringify(entry,Object.keys(entry).sort());
  // The newer entry wins; on equal time a tombstone beats a live item, then the larger field string (a total order, so the result never depends on argument order).
  function newer(a,b){
    const ta=timeOf(a.updatedAt),tb=timeOf(b.updatedAt);
    if(ta!==tb)return ta>tb?a:b;
    if(Boolean(a.deleted)!==Boolean(b.deleted))return a.deleted?a:b;
    return stable(a)>=stable(b)?a:b;
  }
  // 印刷自己記時間 printingAt（不看整筆的 updatedAt）：玩家選定、換印刷、或改用沒有編號的備份（有 printingAt、沒有 printingId ＝明確清掉）才會更新。
  // 沒有 printingAt ＝舊前端留下或自動補的：只能補空，不能改掉別台選好的，也不能拿自己的舊金額蓋掉較新的輸入。使用者選過的印刷，參考價與成本跟著它走：另一個印刷的、或沒有編號那筆的價格都不帶過來（不知道是替哪個印刷填的，不猜），由畫面列出原本金額。
  const nextPrintingAt=(prev,nowMs)=>new Date(Math.max(nowMs,timeOf(prev)+1)).toISOString();
  const PRINTING_UNKNOWN=new Date(1).toISOString(); // 兩台的舊編號互相矛盾：清成待確認，任何一次真的選擇都比它新
  function mergePrinting(win,lose){
    const a=timeOf(win.printingAt),b=timeOf(lose.printingAt),pa=win.printingId||'',pb=lose.printingId||'',joined=!timeOf(lose.updatedAt); // joined：剛加入雲端的裝置，本機那筆時間是 0，不可信
    const only=keys=>Object.fromEntries(keys.filter(key=>lose[key]).map(key=>[key,lose[key]]));
    if(pa===pb)return b>a?{...win,printingAt:lose.printingAt}:win;
    if(a>b)return win;
    // 兩邊都沒選過：編號只是系統補的身分，金額仍是較新那筆的。剛加入雲端的裝置，雲端沒填的金額用它的補上（補完時間不變，其他台拿到同一時間的也要跟著補）
    if(!a&&!b&&!pa&&!editionClash(win,lose))return{...win,...only(['printingId','region','seriesId',...((joined||win.updatedAt===lose.updatedAt)&&collectedQuantity(win)>0?[...(win.refJpy?[]:['refJpy','refDate']),...(win.cost?[]:['cost'])]:[])])};
    // 待確認的記號是系統寫的，不是使用者的選擇：編號一樣清掉，金額留較新那筆的
    if(!a&&!pb&&lose.printingAt===PRINTING_UNKNOWN){const {printingId,...rest}=win;return{...rest,printingAt:PRINTING_UNKNOWN};}
    // 明確清掉一定會換新的時間：時間一樣卻少了編號，是舊前端匯入時弄丟的，照有編號的那份（伺服器也不收弄丟的，不這樣會一直同步失敗）
    const dropped=a>0&&a===b&&!pa;
    if(b>a||dropped||!pa&&!editionClash(win,lose)){
      const {printingId,printingAt,region,seriesId,refJpy,refDate,cost,...rest}=win;
      return{...rest,...(b>a||dropped||!region?{}:{region}),...(b>a||dropped||!seriesId?{}:{seriesId}),...only(['printingId','printingAt','region','seriesId',...(collectedQuantity(win)>0?['refJpy','refDate','cost']:[])])};
    }
    if(a||!pb||joined)return win;
    const {printingId,...rest}=win;return{...rest,printingAt:PRINTING_UNKNOWN};
  }
  function mergeEntry(a,b,nowMs){
    const win=newer(a,b),lose=win===a?b:a;
    if(win.deleted||lose.deleted)return win;
    let next=win,bumped=false;
    if(Boolean(win.versionConfirmed)!==Boolean(lose.versionConfirmed)){
      const confirmed=win.versionConfirmed?win:lose,{versionUnconfirmed,...rest}=next;
      const regionChanged=!win.versionConfirmed&&Boolean(confirmed.region)&&confirmed.region!==next.region;
      next={...rest,...(confirmed.region?{region:confirmed.region}:{}),versionConfirmed:true};
      if(regionChanged)bumped=true;
    }
    next=mergePrinting(next,lose);
    if(bumped){
      const nextMs=Math.min(timeOf(win.updatedAt)+1,nowMs+SYNC_FUTURE_MS);
      next={...next,updatedAt:new Date(nextMs).toISOString()};
    }
    return next;
  }
  // 合併後沒有沿用的參考價與成本，要列給使用者看。沒有編號那筆遇到使用者選過的印刷、或編號互相矛盾變成待確認，兩邊都算（本機沒編號的要還沒同步 unsynced 才算，否則是別台看過才改的）；本機比較新、金額卻被換掉的，和剛加入雲端、有編號的卡沒用到的金額也算。
  function droppedPrices(local,remote,merged,unsynced=()=>true){
    const kept=new Map(merged.map(entry=>[entry.id,entry])),out=new Map();
    const scan=(rows,mine)=>{for(const row of rows){
      const entry=kept.get(row.id);
      if(row.deleted||!entry||entry.deleted||!['refJpy','cost'].some(key=>row[key]>0&&row[key]!==entry[key]))continue;
      const unsure=entry.printingId?!row.printingId&&Boolean(entry.printingAt):Boolean(row.printingId)&&entry.printingAt===PRINTING_UNKNOWN;
      const key=JSON.stringify([row.id,row.refJpy,row.cost]); // 本機和雲端是同一組金額就只列一次
      if(!out.has(key)&&(mine?row.updatedAt===entry.updatedAt||row.printingId&&!timeOf(row.updatedAt)||unsure&&(row.printingId||unsynced(row.id)):unsure))out.set(key,row);
    }};
    scan(local,true);scan(remote,false);
    return[...out.values()];
  }
  // ---- 同一個瀏覽器的兩個分頁 ----
  // base＝這個分頁上次讀到或寫出的，mine＝這個分頁現在的，theirs＝剛讀到的最新資料；都是 {list:{id:張數},metas:{id:快照}}。只有一邊改過就用那一邊；
  // 移除只在另一邊沒有再改過時才算數；兩邊都改過就逐欄合併，印刷和金額（printFields）屬於同一版，不拆開混用。沒留下的那一份放進 lost，由畫面列出，玩家可以改回來。
  function mergeTabs(base,mine,theirs,printFields){
    const out={list:{},metas:{},lost:[]},side=(from,id)=>({q:Number(from.list[id])||0,meta:from.metas[id]||{}}),alive=x=>x.q>0||x.meta.wish===true;
    const flat=(x,keys=Object.keys(x.meta))=>JSON.stringify([x.q,...keys.filter(key=>key!=='picked'&&x.meta[key]&&!(Array.isArray(x.meta[key])&&!x.meta[key].length)).sort().map(key=>[key,x.meta[key]])]);
    const typed=['wish','trade','condition','finish','note','cost','refJpy','printingAt','versionConfirmed'],edited=(x,b)=>!alive(b)||flat(x,typed)!==flat(b,typed)||Boolean(b.meta.printingId)&&x.meta.printingId!==b.meta.printingId;
    const differs=(x,b,key)=>JSON.stringify(x.meta[key]||'')!==JSON.stringify(b.meta[key]||'');
    const merge=(id,b,m,t)=>{
      const mineNow=flat(m),baseNow=flat(b),theirsNow=flat(t);
      if(mineNow===baseNow||mineNow===theirsNow)return t;
      if(theirsNow===baseNow)return m;
      if(!alive(m)||!alive(t)){const [kept,gone]=alive(m)?[m,t]:[t,m];return alive(kept)&&edited(kept,b)?kept:gone}
      const meta={},moved=x=>differs(x,b,'printingAt')||Boolean(b.meta.printingId)&&differs(x,b,'printingId')||editionClash(x.meta,b.meta),take=(key,from)=>{if(key in from.meta)meta[key]=from.meta[key]};
      for(const key of new Set([...Object.keys(t.meta),...Object.keys(m.meta)]))if(!printFields.includes(key))take(key,differs(m,b,key)?m:t);
      const sameId=(m.meta.printingId||'')===(t.meta.printingId||''),keepsMoney=(x,from)=>['refJpy','cost'].every(key=>!(x.meta[key]>0)||x.meta[key]===from.meta[key]||!differs(x,b,key));
      if(!editionClash(m.meta,t.meta)&&(sameId||!moved(m)&&!moved(t))){
        const choose=key=>differs(m,b,key)&&(m.meta[key]||!differs(t,b,key))?m:t,money=choose('refJpy');
        for(const key of printFields)take(key,key==='refDate'?money:key==='picked'?moved(m)||differs(m,b,'refJpy')||differs(m,b,'cost')?m:t:choose(key));
        if(timeOf(t.meta.printingAt)>timeOf(meta.printingAt))meta.printingAt=t.meta.printingAt;
        if(!keepsMoney(t,{meta}))out.lost.push({id,...t});
      }else{
        const won=moved(m)!==moved(t)?moved(m)?m:t:timeOf(m.meta.printingAt)>=timeOf(t.meta.printingAt)?m:t,other=won===m?t:m;
        for(const key of printFields)take(key,won);
        if(moved(other)||!keepsMoney(other,won))out.lost.push({id,...other});
      }
      const q=m.q===b.q?t.q:m.q;if(meta.trade>q)meta.trade=q;
      return{q,meta};
    };
    for(const id of new Set([theirs,mine].flatMap(from=>[...Object.keys(from.list),...Object.keys(from.metas)]))){
      if(UNSAFE_ID.has(id))continue;
      const {q,meta}=merge(id,side(base,id),side(mine,id),side(theirs,id));
      if(q>0)out.list[id]=q;if(Object.keys(meta).length)out.metas[id]=meta;
    }
    return out;
  }
  function mergeSync(local,remote,now=Date.now()){
    const nowMs=now instanceof Date?now.getTime():typeof now==='string'?Date.parse(now):Number(now),winners=new Map();
    for(const entry of [...(Array.isArray(local)?local:[]),...(Array.isArray(remote)?remote:[])]){
      if(!plain(entry)||!idOf(entry.id)||UNSAFE_ID.has(entry.id))continue;
      const hit=winners.get(entry.id);winners.set(entry.id,hit?mergeEntry(hit,entry,nowMs):entry);
    }
    const limit=nowMs-SYNC_TOMBSTONE_DAYS*86400000;
    return[...winners.values()].filter(entry=>!(entry.deleted&&timeOf(entry.updatedAt)<limit)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  }
  // Untrusted sync entry (the server runs every pushed row through this): a live item passes the same check as an import and gains a valid updatedAt;
  // a tombstone may carry only id, deleted and updatedAt. Returns a clean entry or null; never throws.
  function normalizeSyncEntry(raw){
    if(!plain(raw)||UNSAFE_ID.has(raw.id)||(raw.canonicalId!=null&&UNSAFE_ID.has(raw.canonicalId))||typeof raw.updatedAt!=='string'||!ISO_TIME.test(raw.updatedAt)||!Number.isFinite(Date.parse(raw.updatedAt)))return null;
    if(raw.deleted!==undefined){
      return raw.deleted===true&&idOf(raw.id)&&Object.keys(raw).sort().join()==='deleted,id,updatedAt'?{id:raw.id,deleted:true,updatedAt:raw.updatedAt}:null;
    }
    const {updatedAt,...rest}=raw,item=normalizeItem(rest);
    if(!item)return null;
    // printingAt 不會比整筆還新；格式不對就當成沒有
    const chosen=Math.min(timeOf(raw.printingAt),timeOf(updatedAt)),stamps={...(chosen>0?{printingAt:new Date(chosen).toISOString()}:{}),updatedAt};
    const quantity=collectedQuantity(item);
    if(quantity>=1)return{...item,quantity,...(item.quantity===0?{favorite:false}:{}),...stamps};
    return item.wish?{...item,quantity:0,...stamps}:null;
  }
  // The sync code is a password: at least 26 characters of 0-9 A-Z (130 bits when random). Spaces and hyphens (grouped display) and case are ignored. '' when unusable.
  const SYNC_CODE=/^[0-9A-Z]{26,64}$/,SYNC_ALPHABET='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function normalizeSyncCode(text){
    const code=typeof text==='string'&&text.length<=200?text.replace(/[\s-]/g,'').toUpperCase():'';
    return SYNC_CODE.test(code)?code:'';
  }
  // New code: 28 characters of 0-9 A-Z (about 145 bits) from crypto.getRandomValues; bytes >= 252 are skipped so every character is equally likely. Shown as 7 groups of 4.
  function generateSyncCode(cryptoApi=root.crypto){
    let code='';
    while(code.length<28){const bytes=cryptoApi.getRandomValues(new Uint8Array(40));for(const byte of bytes)if(byte<252&&code.length<28)code+=SYNC_ALPHABET[byte%36]}
    return code;
  }
  const formatSyncCode=text=>(normalizeSyncCode(text)||'').replace(/(.{4})(?=.)/g,'$1-');

  // ---- 收換卡文字清單（Discord／FB／LINE／PTT 一鍵複製）----
  const cleanPart=value=>String(value??'').trim();
  const listGroupTitle=(gameName,seriesName,regionLabel)=>{
    const base=[cleanPart(gameName),cleanPart(seriesName)].filter(Boolean).join('｜'),region=cleanPart(regionLabel);
    if(!region)return base;
    return base?`${base}（${region}）`:region;
  };
  const listQty=value=>{const n=Number(value);return Number.isFinite(n)&&n>0?Math.floor(n):1};
  function missingListText({gameName,seriesName,regionLabel,total,cards,url}={}){
    const list=Array.isArray(cards)?cards:[],title=listGroupTitle(gameName,seriesName,regionLabel),all=Number.isFinite(Number(total))&&Number(total)>0?Number(total):list.length;
    const lines=[`【CardSeek 缺卡清單】${title}（缺 ${list.length}／共 ${all}）`];
    for(const card of list){const line=[cleanPart(card?.number),cleanPart(card?.name),cleanPart(card?.rarity)].filter(Boolean).join(' ');if(line)lines.push(line)}
    const link=cleanPart(url);if(link)lines.push(`清單來源：${link}`);
    return lines.join('\n');
  }
  function collectionListText({items,url}={}){
    const list=Array.isArray(items)?items:[],groups=new Map();let totalCards=0;
    for(const item of list){
      const qty=listQty(item?.quantity);totalCards+=qty;
      const key=listGroupTitle(item?.gameName,item?.seriesName,item?.regionLabel);
      if(!groups.has(key))groups.set(key,[]);
      const base=[cleanPart(item?.number),cleanPart(item?.name),cleanPart(item?.rarity)].filter(Boolean).join(' ');
      const cond=cleanPart(item?.condition),suffix=`×${qty}${cond?`（${cond}）`:''}`;
      groups.get(key).push(base?`${base} ${suffix}`:suffix);
    }
    const lines=[`【CardSeek 收藏清單】共 ${totalCards} 張`];
    for(const [label,rows] of groups){if(label)lines.push(`■ ${label}`);lines.push(...rows)}
    const link=cleanPart(url);if(link)lines.push(`清單來源：${link}`);
    return lines.join('\n');
  }

  function tradeListText({wants,trades,url}={}){
    const wantList=Array.isArray(wants)?wants:[],tradeList=Array.isArray(trades)?trades:[];
    const lines=['【CardSeek 收換清單】'];
    if(!wantList.length&&!tradeList.length){lines.push('（目前沒有徵或可換的卡）');return lines.join('\n')}
    if(wantList.length){
      const groups=new Map();
      for(const item of wantList){
        const key=listGroupTitle(item?.gameName,item?.seriesName,item?.regionLabel);
        if(!groups.has(key))groups.set(key,[]);
        const line=[cleanPart(item?.number),cleanPart(item?.name),cleanPart(item?.rarity)].filter(Boolean).join(' ');
        if(line)groups.get(key).push(line);
      }
      lines.push(`【徵】${wantList.length} 張`);
      for(const [label,rows] of groups){if(label)lines.push(`■ ${label}`);lines.push(...rows)}
    }
    if(tradeList.length){
      const groups=new Map();let totalTrades=0;
      for(const item of tradeList){
        const qty=listQty(item?.quantity??item?.trade);totalTrades+=qty;
        const key=listGroupTitle(item?.gameName,item?.seriesName,item?.regionLabel);
        if(!groups.has(key))groups.set(key,[]);
        const base=[cleanPart(item?.number),cleanPart(item?.name),cleanPart(item?.rarity)].filter(Boolean).join(' ');
        const cond=cleanPart(item?.condition),suffix=`×${qty}${cond?`（${cond}）`:''}`;
        groups.get(key).push(base?`${base} ${suffix}`:suffix);
      }
      lines.push(`【可換】${totalTrades} 張`);
      for(const [label,rows] of groups){if(label)lines.push(`■ ${label}`);lines.push(...rows)}
    }
    const link=cleanPart(url);if(link)lines.push(`清單來源：${link}`);
    return lines.join('\n');
  }

  // ---- 免登入唯讀圖文分享清單網址（ADR 0064：只帶類型與驗證過之實體卡 ID，上限 30 張，絕不帶備註／成本／同步碼）----
  const SHARED_LIST_MAX=30,SHARED_LIST_KINDS=new Set(['wish','trade','coll']);
  const sharedIdOk=value=>idOf(value)&&!UNSAFE_ID.has(value)&&!/[,&=?#<>"'\\\s]/.test(value);
  function encodeSharedList({kind='coll',items=[],max=SHARED_LIST_MAX}={}){
    const safeKind=SHARED_LIST_KINDS.has(kind)?kind:'coll';
    const rawLimit=Number(max),limit=Math.min(SHARED_LIST_MAX,Math.max(1,Number.isFinite(rawLimit)?Math.floor(rawLimit):SHARED_LIST_MAX));
    const seen=new Set(),all=[];
    for(const entry of Array.isArray(items)?items:[]){
      const raw=typeof entry==='string'?entry:entry?.id;
      if(typeof raw!=='string')continue;
      const id=raw.trim();
      if(!sharedIdOk(id)||seen.has(id))continue;
      seen.add(id);all.push(id);
    }
    return{kind:safeKind,ids:all.slice(0,limit),truncated:all.length>limit,total:all.length};
  }
  function decodeSharedList(input){
    let params;
    if(input instanceof URLSearchParams)params=input;
    else if(typeof input==='string')params=new URLSearchParams(input.startsWith('?')?input.slice(1):input);
    else if(plain(input))params=new URLSearchParams(Object.entries({t:input.t??'',ids:Array.isArray(input.ids)?input.ids.join(','):String(input.ids??'')}).map(([k,v])=>[k,String(v)]));
    else params=new URLSearchParams();
    const rawKind=String(params.get('t')||'').trim(),kind=SHARED_LIST_KINDS.has(rawKind)?rawKind:'coll';
    const rawIds=String(params.get('ids')||'');
    const seen=new Set(),ids=[];
    if(rawIds){
      for(const part of rawIds.split(',')){
        const id=part.trim();
        if(!sharedIdOk(id)||seen.has(id))continue;
        seen.add(id);ids.push(id);
        if(ids.length>=SHARED_LIST_MAX)break;
      }
    }
    return{kind,ids};
  }

  // /api/cards/:id 回的是整張卡（所有實體版本、game 為物件）；分享清單的卡牆要的是「這個實體版本」的瀏覽列。
  function sharedListCardRow(detail,id){
    if(!plain(detail))return null;
    const key=String(id||''),own=(Array.isArray(detail.printings)?detail.printings:[]).filter(p=>String(p?.cardId)===key);
    const regions=[...new Set(own.map(p=>String(p?.region||'').toUpperCase()).filter(Boolean))],regionAmbiguous=regions.length>1;
    const pick=own.find(p=>p.region==='TW')||own[0]||null;
    const{series,printingSeries,physicalCardIds,referencePrintingId,referenceRegion,...rest}=detail;
    const row={...rest,id:key||String(detail.id||''),game:plain(detail.game)?String(detail.game.id||''):String(detail.game||'')};
    if(regionAmbiguous)return{...row,region:'',printings:own,images:[],__ambiguous:true,__regionAmbiguous:true};
    if(!pick)return row;
    return{...row,printings:own,images:[],rarity:pick.rarity||row.rarity,seriesId:pick.seriesId||row.seriesId,region:pick.region||row.region,language:pick.language||row.language,imageUrl:pick.imageUrl||row.imageUrl,imageRightsStatus:pick.imageRightsStatus||row.imageRightsStatus,providerId:pick.providerId||row.providerId};
  }

  root.CollectionStore={isJpRelease,refTotal,CONDITIONS,LIMITS,PROVIDER_LABELS,SOURCE_LABELS,BACKUP_APP,BACKUP_VERSION,SHARED_LIST_MAX,normalizeItem,problem,collect,readExternalCsv,cardNumberKey,pickExternalMatch,parseImport,planImport,parseCsv,ownedInSeries,seriesProgress,seriesBreakdown,finishKey,soleFinish,migrateFavorites,collectedQuantity,printingMismatch,mergeItems,moveItem,nextPrintingAt,exportBackup,parseBackup,itemsFromLegacy,locateCard,valuate,tradeBalance,mergeTabs,mergeSync,droppedPrices,generateSyncCode,formatSyncCode,normalizeSyncEntry,normalizeSyncCode,SYNC_TOMBSTONE_DAYS,SYNC_FUTURE_MS,missingListText,collectionListText,tradeListText,encodeSharedList,decodeSharedList,sharedListCardRow};
})(typeof window!=='undefined'?window:globalThis);
