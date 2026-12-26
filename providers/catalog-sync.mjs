import { normalizeCardNameRecord, normalizeRarityRecord, normalizeRarityValue } from './normalize.mjs';
import { auditCatalogLinks } from './backend-reliability.mjs';
import { syncDragonballFw, syncHaikyuu, syncWeissFrieren } from './official-ip-sync.mjs';
import { jpFirstCardIds, syncYugiohJp, YGO_JP_CARD_PREFIX, YGO_JP_SOURCE, YGOPRODECK_MISC } from './yugioh-official-jp.mjs';
import { ip2Db } from './supabase-client.mjs';
import { readFileSync } from 'node:fs';
// 遊戲王熱門卡的台灣常用叫法（非官方中文名，只作搜尋別名；ADR 0052 Q8）。每日同步會重寫 search_text，所以在這裡一併帶入，不必同步後重跑腳本。
const YUGIOH_ZH_ALIASES=(()=>{try{const file=JSON.parse(readFileSync(new URL('../data/yugioh-zh-aliases.json',import.meta.url),'utf8'));return new Map((file.entries||[]).map(entry=>[String(entry.nameEn||'').toLowerCase(),entry.aliases||[]]))}catch{return new Map()}})();
export const yugiohZhAliasTerms=name=>{const aliases=YUGIOH_ZH_ALIASES.get(String(name||'').toLowerCase())||[];return [...new Set(aliases.flatMap(alias=>[alias.trim(),alias.trim().replace(/[\s\-・·]/g,'')]).filter(Boolean))]};

const SOURCE_URLS={
  pokemontcg:'https://docs.pokemontcg.io/',
  tcgdex:'https://tcgdex.dev/',
  ygoprodeck:'https://ygoprodeck.com/api-guide/',
  'onepiece-official':'https://asia-en.onepiece-cardgame.com/',
  'onepiece-official-tw':'https://asia-tc.onepiece-cardgame.com/'
};

const clean=s=>String(s||'').trim();
const slug=s=>clean(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'unknown';
const ymd=s=>clean(s).replaceAll('/','-').slice(0,10)||null;
const searchText=(...values)=>{
  const raw=[...new Set(values.flat(Infinity).filter(Boolean).map(clean))];
  const normalized=raw.map(v=>v.toLocaleLowerCase().normalize('NFKC').replace(/[\s・·._:：'’"\-]/g,''));
  return [...new Set([...raw,...normalized])].join(' ');
};
const chunks=(rows,size=150)=>Array.from({length:Math.ceil(rows.length/size)},(_,i)=>rows.slice(i*size,(i+1)*size));
const absolute=(value,base)=>value?new URL(value,base).href:null;
const decodeHtml=s=>clean(s).replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/<[^>]+>/g,' ').replace(/&#039;|&apos;/g,"'").replace(/&quot;/g,'"').replace(/&amp;/g,'&').replace(/\s+/g,' ');
const PRODUCT_ZH=new Map(Object.entries({'Scarlet & Violet':'朱／紫','Paldea Evolved':'帕底亞進化','Obsidian Flames':'黑曜火焰','Paradox Rift':'悖謬裂谷','Paldean Fates':'帕底亞命運','Temporal Forces':'時空力量','Twilight Masquerade':'暮夜假面','Shrouded Fable':'迷霧傳說','Stellar Crown':'星晶王冠','Surging Sparks':'奔湧火花','Prismatic Evolutions':'稜彩進化','Journey Together':'並肩同行','Destined Rivals':'宿命勁敵','White Flare':'純白閃焰','Black Bolt':'漆黑伏特','Mega Evolution':'超級進化','Phantasmal Flames':'幻影火焰','Perfect Order':'完美秩序','Chaos Rising':'混沌崛起','Pitch Black':'漆黑','Sword & Shield':'劍／盾','ROMANCE DAWN':'浪漫黎明','Paramount War':'頂上戰爭','Pillars of Strength':'強大之敵','Kingdoms of Intrigue':'謀略王國','Awakening of the New Era':'新時代的主角','Wings of Captain':'船長之翼','500 Years in the Future':'500 年後的未來','Two Legends':'雙璧霸王','Emperors in the New World':'新世界的四皇','Royal Blood':'王族血統','A Fist of Divine Speed':'神速的一拳','The Three Captains':'三船長','The Three Brothers Bond':'三兄弟的羈絆','Straw Hat Crew':'草帽一夥','Worst Generation':'極惡世代','The Navy':'海軍','Animal Kingdom Pirates':'百獸海賊團','The Seven Warlords of the Sea':'王下七武海','Big Mom Pirates':'BIG MOM 海賊團'}));
const TYPE_ZH={pokemon:'寶可夢系列',yugioh:'遊戲王系列',onepiece:'航海王系列','BOOSTER PACK':'補充包','EXTRA BOOSTER':'額外補充包','PREMIUM BOOSTER':'高級補充包','STARTER DECK':'起始牌組','STARTER DECK EX':'起始牌組 EX','ULTIMATE DECK':'終極牌組',boosters:'補充包',others:'周邊產品'};

const CARD_NAME_LOCALES={name_zh:'zh-Hant-TW',name_ja:'ja-JP',name_en:'en',name_ko:'ko'};
const PROTECTED_CARD_FIELDS=new Set(['name_zh','name_ja','name_en','name_ko','rarity','rarity_tier','aliases']);
const PRINTING_RARITY_FIELDS=new Set(['rarity','rarity_code','rarity_label']);
const CARD_NAME_SOURCE_URLS={
  pokemontcg:'https://github.com/PokemonTCG/pokemon-tcg-data',
  'tcgdex-zh-tw':'https://www.tcgdex.net/',
  ygoprodeck:SOURCE_URLS.ygoprodeck,
  'onepiece-official':'https://asia-en.onepiece-cardgame.com/cardlist/',
  'onepiece-official-tw':'https://asia-tc.onepiece-cardgame.com/cardlist/'
};

const sourceValue=value=>clean(value);
const rarityEvidence=value=>{
  if(value&&typeof value==='object'){
    const code=sourceValue(value.code??value.id??value.name??value.label),label=sourceValue(value.label??value.name??value.code);
    return {code,label,raw:value};
  }
  const code=sourceValue(value);
  return {code,label:code,raw:value};
};
const rarityRow=(gameId,value,{source,sourceUrl,metadata={}}={})=>{
  const evidence=rarityEvidence(value);if(!evidence.code)return null;
  const normalized=normalizeRarityValue(gameId,evidence.code);
  return normalizeRarityRecord({gameId,rarityCode:evidence.code,rarityLabel:evidence.label,rawRarity:evidence.raw,source,sourceUrl,dataStatus:normalized.known||evidence.label!==evidence.code?'verified':'incomplete',metadata:{...metadata,rawRarity:evidence.raw,labelStatus:evidence.label===evidence.code?'source-value':'source-labeled'}});
};
const rarityMetadata=(gameId,value,metadata={})=>{
  const normalized=normalizeRarityValue(gameId,value);
  return {...metadata,rawRarity:normalized.raw,normalizedRarityCode:normalized.code,normalizedRarityLabel:normalized.label,rarityStatus:normalized.known?'mapped':'unmapped'};
};
const rarityFields=(gameId,value)=>{const normalized=normalizeRarityValue(gameId,value);return {rarity:normalized.raw,rarity_code:normalized.code,rarity_label:normalized.label};};
const cardRarityFields=(gameId,value)=>{const normalized=normalizeRarityValue(gameId,value);return {rarity:normalized.raw,rarity_tier:normalized.rank};};
const cardNameRows=(card,{source,sourceUrl,dataStatus='verified'}={})=>Object.entries(CARD_NAME_LOCALES)
  .map(([field,locale])=>normalizeCardNameRecord({cardId:card.id,locale,name:card[field],nameType:'official',source,sourceUrl:sourceUrl||CARD_NAME_SOURCE_URLS[source],dataStatus}))
  .filter(Boolean);
const protectNullEnrichment=row=>Object.fromEntries(Object.entries(row).filter(([key,value])=>!PROTECTED_CARD_FIELDS.has(key)||value!=null&&(key!=='aliases'||Array.isArray(value)&&value.length>0)));
export const omitEmptyPrintingRarity=row=>Object.fromEntries(Object.entries(row).filter(([key,value])=>!PRINTING_RARITY_FIELDS.has(key)||clean(value)));
export function localizeProductName(game,name,productType){const original=clean(name),exact=PRODUCT_ZH.get(original);if(exact)return exact;let translated=original;for(const [english,zh] of PRODUCT_ZH)translated=translated.replaceAll(english,zh);translated=translated.replace(/BOOSTER PACK/gi,'補充包').replace(/EXTRA BOOSTER/gi,'額外補充包').replace(/PREMIUM BOOSTER/gi,'高級補充包').replace(/STARTER DECK EX/gi,'起始牌組 EX').replace(/STARTER DECK/gi,'起始牌組').replace(/ULTIMATE DECK/gi,'終極牌組').replace(/Official Playmat/gi,'官方遊戲墊').replace(/Official Storage Box/gi,'官方收納盒').replace(/Premium Card Collection/gi,'高級卡片收藏組').replace(/Limited Card Sleeve/gi,'限定卡套');if(translated!==original)return translated;return `${TYPE_ZH[productType]||TYPE_ZH[game]||'系列'}｜${original}`}

export function parsePokemonSpeciesNames(csv){
  const rows=new Map();
  for(const line of String(csv).split(/\r?\n/)){const m=line.match(/^(\d+),(4|9),("(?:[^"]|"")*"|[^,]*),/);if(!m)continue;const id=Number(m[1]),name=m[3].replace(/^"|"$/g,'').replaceAll('""','"'),row=rows.get(id)||{};row[m[2]==='4'?'zh':'en']=name;rows.set(id,row)}
  return rows;
}
export const POKEMON_NAME_AFFIXES=/^(?: (?:ex|EX|GX|V|VMAX|VSTAR|V-UNION|BREAK|LV\.X|δ|★|◇|G|GL|E4|C|FB|LEGEND|\[.+\]))+$/;
export function localizePokemonName(name,pokedexNumbers,speciesNames){
  const row=(pokedexNumbers||[]).map(id=>speciesNames.get(Number(id))).find(x=>x?.zh&&x?.en);if(!row)return null;
  const value=clean(name),lower=value.toLocaleLowerCase(),english=row.en.toLocaleLowerCase();
  if(lower===english)return row.zh;
  // Only mechanic labels may follow the species; anything else ("& Zekrom-GX", "Sandy Cloak") would leave a half-English name.
  if(lower.startsWith(`${english} `)&&POKEMON_NAME_AFFIXES.test(value.slice(row.en.length)))return `${row.zh}${value.slice(row.en.length)}`;
  return null;
}

async function providerJson(url,{timeout=60000}={}){
  for(let attempt=1;attempt<=3;attempt++){const response=await fetch(url,{headers:{Accept:'application/json','User-Agent':'CardScope/1.0'},signal:AbortSignal.timeout(timeout)});if(response.ok)return response.json();if(attempt===3||![429,500,502,503,504].includes(response.status))throw new Error(`${new URL(url).hostname}_${response.status}`);await new Promise(resolve=>setTimeout(resolve,attempt*750))}
}
async function providerText(url,{timeout=60000}={}){
  for(let attempt=1;attempt<=3;attempt++){const response=await fetch(url,{headers:{Accept:'text/html','Accept-Language':'en','User-Agent':'CardScope/1.0'},signal:AbortSignal.timeout(timeout)});if(response.ok)return response.text();if(attempt===3||![429,500,502,503,504].includes(response.status))throw new Error(`${new URL(url).hostname}_${response.status}`);await new Promise(resolve=>setTimeout(resolve,attempt*750))}
}

export function groupRowsByShape(rows=[]){
  const groups=new Map();
  for(const row of rows){
    if(!row||typeof row!=='object'||Array.isArray(row))continue;
    const signature=Object.keys(row).sort().join('\u001f'),group=groups.get(signature)||[];
    group.push(row);groups.set(signature,group);
  }
  return [...groups.values()];
}

export { auditCatalogLinks };

const SYNC_WRITE_TIMEOUT_MS=60000;
const stableJson=value=>JSON.stringify(value,(key,inner)=>inner&&typeof inner==='object'&&!Array.isArray(inner)?Object.fromEntries(Object.keys(inner).sort().map(name=>[name,inner[name]])):inner)??'null';

// Full resyncs used to rewrite every row each run (about 70,000 per provider), burning the small
// database instance's CPU on identical data. Read the batch back by its most selective conflict
// column and keep only rows whose supplied fields differ; any read problem falls back to writing all.
export async function onlyChangedRows(db,path,rows,conflictColumns){
  const lookup=['id','provider_id','card_id'].find(column=>conflictColumns.includes(column))||conflictColumns[0];
  const values=[...new Set(rows.map(row=>row[lookup]).filter(value=>value!==null&&value!==undefined))];
  if(!rows.length||!values.length)return rows;
  const columns=[...new Set([...conflictColumns,...rows.flatMap(row=>Object.keys(row))])].filter(column=>column!=='updated_at');
  try{
    const list=values.map(value=>`"${String(value).replace(/\\/g,'\\\\').replace(/"/g,'\\"')}"`).join(',');
    const existing=await db(`${path}?select=${columns.join(',')}&${lookup}=in.(${encodeURIComponent(list)})`);
    if(!Array.isArray(existing))return rows;
    const key=row=>conflictColumns.map(column=>String(row[column]??'')).join('\u001f'),current=new Map(existing.map(row=>[key(row),row]));
    return rows.filter(row=>{const stored=current.get(key(row));return !stored||Object.keys(row).some(column=>column!=='updated_at'&&stableJson(row[column])!==stableJson(stored[column]))});
  }catch{return rows}
}

async function upsert(db,path,rows,onConflict='id'){
  rows=(rows||[]).filter(Boolean);
  if(path==='/tcg_cards')rows=rows.map(protectNullEnrichment);
  if(path==='/tcg_printings')rows=rows.map(omitEmptyPrintingRarity);
  if(path==='/tcg_products'||path==='/tcg_series')rows=rows.map(row=>{if(row.name_zh)return row;const nameZh=localizeProductName(row.game_id,row.name_en,row.product_type);return {...row,name_zh:nameZh,metadata:{...(row.metadata||{}),translationStatus:'unofficial',translationOriginal:row.name_en}}});
  const conflictColumns=onConflict.split(','),deduped=[...new Map(rows.map(row=>[conflictColumns.map(column=>String(row[column]??'')).join('\u001f'),row])).values()];let written=0;
  // PostgREST rejects a bulk JSON payload when objects do not expose the same
  // keys (PGRST102). Grouping by shape keeps omitted card enrichments and
  // printing rarity fields out of their respective request payloads.
  for(const sameShapeRows of groupRowsByShape(deduped))for(const planned of chunks(sameShapeRows)){
    const batch=await onlyChangedRows(db,path,planned,conflictColumns);if(!batch.length)continue;
    // Bulk upserts on a small database instance can exceed the server's 12 s default fetch timeout.
    await db(`${path}?on_conflict=${encodeURIComponent(onConflict)}`,{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify(batch),signal:AbortSignal.timeout(SYNC_WRITE_TIMEOUT_MS)});
    written+=batch.length;
  }
  return written;
}
async function upsertCardEnrichment(db,{rarities=[]}={}){
  // tcg_card_names 已停用並刪除（P0-D，2026-11-30）：網站不讀它；卡名只寫在 tcg_cards。
  rarities=(rarities||[]).filter(Boolean);
  let written=0;
  if(rarities.length){
    try{written+=await upsert(db,'/tcg_rarities',rarities,'game_id,rarity_code')}
    catch(error){
      const legacy=rarities.map(({source,source_url,data_status,metadata,...row})=>row);
      try{written+=await upsert(db,'/tcg_rarities',legacy,'game_id,rarity_code')}
      catch{throw error}
    }
  }
  return written;
}
async function startRun(db,provider,scope){
  const rows=await db('/catalog_sync_runs',{method:'POST',headers:{Prefer:'return=representation'},body:JSON.stringify([{provider,scope,status:'running'}])});
  return rows?.[0]?.id;
}
async function finishRun(db,id,status,stats,error=null){
  if(!id)return;
  await db(`/catalog_sync_runs?id=eq.${id}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status,rows_seen:stats.seen||0,rows_written:stats.written||0,cursor:stats.cursor||null,error:error?String(error).slice(0,1000):null,metadata:stats.metadata||{},finished_at:new Date().toISOString()})});
}

// The official product lists show 12 boxes per page. Each box is read on its own so one without a date (accessories
// marked TBA) is kept instead of being skipped; the set code comes from the title ("[OP-13]" or "【OP-18】").
export function onePieceSetKey(code){return String(code||'').toUpperCase().replace(/[^A-Z0-9]/g,'')}
export function parseOnePieceProducts(html,base=SOURCE_URLS['onepiece-official']){
  const items=[];
  for(const box of String(html).split('<li class="linkListColBox"').slice(1)){
    const href=box.match(/<a href="([^"]+)" class="linkListColItem"/)?.[1];if(!href)continue;
    const category=decodeHtml(box.match(/^\s*data-cat="([^"]+)"/)?.[1]||''),image=box.match(/<img[^>]+data-src="([^"]+)"/)?.[1]||box.match(/<img[^>]+src="([^"]+)"/)?.[1]||null,title=decodeHtml(box.match(/<h4 class="linkListColTitle">([\s\S]*?)<\/h4>/)?.[1]||''),date=box.match(/<time[^>]+datetime="([^"]+)"/)?.[1]||null;
    const code=title.match(/[[【]((?:OP|ST|EB|PRB)-?\d+)[\]】]/i)?.[1]?.toUpperCase().replace(/^([A-Z]+)-?(\d+)$/,'$1-$2')||null;
    const sourceUrl=absolute(href,base),providerId=new URL(sourceUrl).pathname.replace(/\/$/,'').split('/').pop()||String(items.length);
    items.push({id:`onepiece-product-${slug(providerId)}`,game_id:'onepiece',series_id:null,official_code:code,product_type:category,name_zh:null,name_ja:null,name_en:title,name_ko:null,aliases:code?[code]:[],region:'ASIA',language:'en',release_date:date?ymd(date):null,image_url:absolute(image,base),image_kind:'sealed-product',source:'onepiece-official',source_url:sourceUrl,provider_id:providerId,metadata:{category},updated_at:new Date().toISOString()});
  }
  return items;
}

export function parseOnePieceCards(html,base='https://asia-en.onepiece-cardgame.com/cardlist/'){
  const cards=[],seen=new Set(),re=/<a class="modalOpen"[\s\S]*?data-src="([^"]*\/images\/cardlist\/card\/([^"?]+?\.png)[^"]*)"[^>]*alt="([^"]*)"[^>]*><\/a>\s*<dl[\s\S]*?<div class="infoCol">\s*<span>([^<]+)<\/span>\s*\|\s*<span>([^<]+)<\/span>\s*\|\s*<span>([^<]+)<\/span>[\s\S]*?<div class="cardName">([^<]+)<\/div>/g;
  let m;
  while((m=re.exec(html))){const number=clean(m[4]),file=clean(m[2]),providerId=file.replace(/\.png$/i,''),key=`${number}:${providerId}`;if(seen.has(key))continue;seen.add(key);cards.push({providerId,number,rarity:clean(m[5]),cardType:clean(m[6]),name:decodeHtml(m[7]),imageUrl:absolute(m[1],base),sourceUrl:base})}
  return cards;
}

// 版本歸哪個系列：原版照卡號開頭；再錄（_rN）與異圖（_pN）跟著它出現的商品卡表（ST-28 收錄的 OP06-100_r2 算 ST-28，不算 OP-06），沒有代號的頁面（促銷、限定）退回卡號開頭
export const onePieceSeriesCode=({number,providerId,pageCode})=>String((providerId!==number&&pageCode)||String(number).split('-')[0]||'').replace('-','');

// 每頁的卡去重（同一張圖只留一筆）並記下它出現在哪個商品頁：同時在促銷等無代號頁和商品頁（P-029_r1 在 ST-16）時用商品頁
export function onePiecePageCards(pageLists,options){
  const byId=new Map();
  for(const [index,list] of pageLists.entries())for(const card of list){const pageCode=options[index]?.code||null,seen=byId.get(card.providerId);if(!seen)byId.set(card.providerId,{...card,pageCode});else if(!seen.pageCode&&pageCode)seen.pageCode=pageCode}
  return [...byId.values()];
}

// Options without a bracketed set code (Family Deck Set, Promotion card, Limited Product Card) come back with code:null: their
// pages hold alt-art and promo cards, but they are not sets, so series and product rows are built from coded options only.
export function parseOnePieceSeries(html){
  // 只讀系列下拉選單：美版頁面另有費用／力量下拉（數字選項），整頁抓會把 0、1、2 當成系列。
  const block=String(html).match(/<select[^>]*name="series"[^>]*>([\s\S]*?)<\/select>/)?.[1]??String(html);
  const rows=[],seen=new Set(),re=/<option value="(\d+)"[^>]*>([^<]+)/g;let m;
  while((m=re.exec(block))){const providerId=m[1],name=decodeHtml(m[2]),code=name.match(/[\[【]([^\]】]+)[\]】]/)?.[1]||null;if(seen.has(providerId))continue;seen.add(providerId);const productType=['高級補充包','特殊補充包','補充包','起始牌組','終極牌組','PREMIUM BOOSTER','EXTRA BOOSTER','BOOSTER PACK','STARTER DECK EX','STARTER DECK','ULTIMATE DECK'].find(type=>name.startsWith(type))||'系列';rows.push({providerId,code,name,productType})}
  return rows;
}

const POKEMON_SETS_URL='https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/sets/en.json';
// 靜態鏡像 sets/en.json 是依發行日升冪的純陣列；舊 API 回 {data:[...]} 且依 releaseDate 降冪，這裡統一成降冪（同日維持檔案順序）。
export function buildPokemonSeriesRows(body,now=new Date().toISOString()){
  const sets=(Array.isArray(body)?body:body?.data||[]).filter(s=>s&&s.id);
  return sets.map((s,index)=>({s,index,date:ymd(s.releaseDate)||''})).sort((x,y)=>y.date.localeCompare(x.date)||x.index-y.index).map(({s})=>({id:`pokemon-pokemontcg-${slug(s.id)}`,game_id:'pokemon',official_code:s.id,name_zh:null,name_ja:null,name_en:s.name,name_ko:null,region:'US',language:'en-US',release_date:ymd(s.releaseDate),aliases:[s.id,s.series,s.ptcgoCode].filter(Boolean),source_url:'https://www.pokemontcg.io/',image_url:s.images?.logo||null,image_kind:'series-logo',source:'pokemontcg',provider_id:s.id,metadata:{ptcgoCode:s.ptcgoCode||null,printedTotal:s.printedTotal,total:s.total,symbolUrl:s.images?.symbol||null},updated_at:now}));
}

async function syncPokemon(db,{maxPages=Infinity}={}){
  const provider='pokemontcg',runId=await startRun(db,provider,'catalog'),stats={seen:0,written:0,cursor:null,metadata:{}};
  try{
    const [setBody,speciesCsv]=await Promise.all([providerJson(POKEMON_SETS_URL),providerText('https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/pokemon_species_names.csv')]),speciesNames=parsePokemonSpeciesNames(speciesCsv);
    const series=buildPokemonSeriesRows(setBody);
    stats.written+=await upsert(db,'/tcg_series',series);
    const products=series.map(s=>({id:`pokemon-series-${slug(s.provider_id)}`,game_id:'pokemon',series_id:s.id,official_code:s.official_code,product_type:'系列',name_zh:null,name_ja:null,name_en:s.name_en,name_ko:null,aliases:s.aliases,region:'US',language:'en-US',release_date:s.release_date,image_url:s.image_url,image_kind:'series-logo',source:provider,source_url:s.source_url,provider_id:s.provider_id,metadata:s.metadata,updated_at:new Date().toISOString()}));
    stats.written+=await upsert(db,'/tcg_products',products);
    const selectedSeries=series.slice(0,Number.isFinite(maxPages)?Math.max(0,maxPages):series.length);let processedSets=0;const missedSets=[],rarityByKey=new Map(),staleTotals=[];let nameCount=0,rarityCount=0;
    // ADR 0062 把美版卡的 canonical_id 指到日版卡；同步只給新卡預設值，已連好的照舊（12-11 同步曾把 711 張全蓋回自己）。讀不到就停，不冒險覆寫。
    const linkedCanonical=new Map();
    for(let offset=0;;offset+=1000){const page=await db(`/tcg_cards?select=id,canonical_id&source=eq.pokemontcg&canonical_id=not.like.pokemon-pokemontcg-*&order=id&limit=1000&offset=${offset}`);if(!Array.isArray(page))throw new Error('POKEMONTCG_LINKS_UNAVAILABLE');for(const row of page)linkedCanonical.set(row.id,row.canonical_id);if(page.length<1000)break}
    for(const setBatch of chunks(selectedSeries,6)){
      const payloads=await Promise.all(setBatch.map(async set=>{try{return {set,items:await providerJson(`https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en/${encodeURIComponent(set.provider_id)}.json`)}}catch(error){return {set,error}}}));
      for(const {set,items,error} of payloads){if(error){missedSets.push({id:set.provider_id,error:error.message});continue}stats.seen+=items.length;if(items.length>Math.max(Number(set.metadata.printedTotal)||0,Number(set.metadata.total)||0))staleTotals.push({...set,metadata:{...set.metadata,printedTotal:null,total:null,cardsInSource:items.length,totalsStale:true}});stats.cursor=set.provider_id;const setNameRows=[],cardRows=items.map(c=>{const nameZh=localizePokemonName(c.name,c.nationalPokedexNumbers,speciesNames),card={id:`pokemon-pokemontcg-${slug(c.id)}`,canonical_id:linkedCanonical.get(`pokemon-pokemontcg-${slug(c.id)}`)||`pokemon-pokemontcg-${slug(c.id)}`,game_id:'pokemon',series_id:set.id,official_card_number:c.number||c.id,...cardRarityFields('pokemon',c.rarity),name_zh:nameZh,name_ja:null,name_en:c.name,name_ko:null,aliases:nameZh?[nameZh]:[],source:provider,provider_id:c.id,search_text:searchText(c.name,nameZh,c.number,c.id,set.name_en,set.provider_id,set.aliases),metadata:{...rarityMetadata('pokemon',c.rarity,{supertype:c.supertype||null,subtypes:c.subtypes||[],nationalPokedexNumbers:c.nationalPokedexNumbers||[]})},updated_at:new Date().toISOString()};setNameRows.push(...cardNameRows(card,{source:provider,sourceUrl:`https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/cards/en/${encodeURIComponent(set.provider_id)}.json`}));const rarity=rarityRow('pokemon',c.rarity,{source:provider,sourceUrl:CARD_NAME_SOURCE_URLS[provider],metadata:{setCode:set.provider_id,cardId:c.id}});rarityCount++;if(rarity)rarityByKey.set(`${rarity.game_id}|${rarity.rarity_code}`,rarity);return card});stats.written+=await upsert(db,'/tcg_cards',cardRows);const printingRows=items.map(c=>({card_id:`pokemon-pokemontcg-${slug(c.id)}`,series_id:set.id,region:'US',language:'en-US',local_set_code:set.provider_id,local_card_number:c.number||c.id,...rarityFields('pokemon',c.rarity),image_url:c.images?.small||null,source_url:`https://www.pokemon.com/us/pokemon-tcg/pokemon-cards/${encodeURIComponent(c.id)}/`,release_date:set.release_date,source:provider,provider_id:c.id,image_rehost_required:false,data_status:c.rarity?'verified':'incomplete',source_locale:'en-US',metadata:rarityMetadata('pokemon',c.rarity,{imageLarge:c.images?.large||null}),updated_at:new Date().toISOString()}));stats.written+=await upsert(db,'/tcg_printings',printingRows,'source,provider_id');
      // Names go out per set and rarities are kept one row per code (the upsert keeps the last per code anyway): holding every card's rows to the end cost tens of MB.
      stats.written+=await upsertCardEnrichment(db,{names:setNameRows});nameCount+=setNameRows.length;processedSets++}
    }
    // 靜態系列檔的總數可能比同 repo 的卡片檔舊（如 svp 寫 75、卡片 165），此時總數改記為未知，避免覆蓋率分母小於實際張數。
    if(staleTotals.length)stats.written+=await upsert(db,'/tcg_series',staleTotals);
    stats.written+=await upsertCardEnrichment(db,{rarities:[...rarityByKey.values()]});stats.metadata={sets:series.length,processedSets,totalCards:stats.seen,missedSets,dataSource:'PokemonTCG/pokemon-tcg-data',staleTotals:staleTotals.map(s=>s.provider_id),enrichment:{names:nameCount,rarities:rarityCount}};await finishRun(db,runId,'completed',stats);return stats;
  }catch(error){await finishRun(db,runId,'failed',stats,error);throw error}
}

async function syncPokemonZhTw(db){
  const provider='tcgdex-zh-tw',runId=await startRun(db,provider,'catalog'),stats={seen:0,written:0,cursor:null,metadata:{}};
  try{
    const [cards,sets]=await Promise.all([providerJson('https://api.tcgdex.net/v2/zh-tw/cards'),providerJson('https://api.tcgdex.net/v2/zh-tw/sets')]);
    const series=(sets||[]).map(s=>({id:`pokemon-tcgdex-tw-${slug(s.id)}`,game_id:'pokemon',official_code:s.id,name_zh:s.name||null,name_ja:null,name_en:null,name_ko:null,region:'TW',language:'zh-Hant-TW',release_date:ymd(s.releaseDate),aliases:[s.id].filter(Boolean),source_url:`https://www.tcgdex.net/database/sets/${encodeURIComponent(s.id)}`,image_url:s.logo?`${s.logo}.webp`:null,image_kind:'series-logo',source:provider,provider_id:s.id,metadata:{symbolUrl:s.symbol?`${s.symbol}.webp`:null,total:s.cardCount?.total??s.cardCount?.official??null},updated_at:new Date().toISOString()}));
    stats.written+=await upsert(db,'/tcg_series',series);
    stats.written+=await upsert(db,'/tcg_products',series.map(s=>({id:`pokemon-tcgdex-tw-series-${slug(s.provider_id)}`,game_id:'pokemon',series_id:s.id,official_code:s.official_code,product_type:'系列',name_zh:s.name_zh,name_ja:null,name_en:null,name_ko:null,aliases:s.aliases,region:'TW',language:'zh-Hant-TW',release_date:s.release_date,image_url:s.image_url,image_kind:'series-logo',source:provider,source_url:s.source_url,provider_id:s.provider_id,metadata:s.metadata,updated_at:new Date().toISOString()})));
    const setIds=series.map(s=>String(s.provider_id)).sort((a,b)=>b.length-a.length),seriesById=new Map(series.map(s=>[String(s.provider_id).toLocaleLowerCase(),s.id])),nameRows=[],rarityRows=[];
    for(const batch of chunks(cards||[],150)){
      const normalized=batch.map(c=>{const id=String(c.id),setId=setIds.find(value=>id.toLocaleLowerCase().startsWith(`${value.toLocaleLowerCase()}-`))||id.split('-')[0],seriesId=seriesById.get(setId.toLocaleLowerCase())||null,imageUrl=c.image?`${c.image}/low.webp`:null,rawRarity=c.rarity??c.rarityLabel??null,card={id:`pokemon-tcgdex-tw-${slug(c.id)}`,canonical_id:`pokemon-tcgdex-tw-${slug(c.id)}`,game_id:'pokemon',series_id:seriesId,official_card_number:c.localId||c.id,...cardRarityFields('pokemon',rawRarity),name_zh:c.name||null,name_ja:null,name_en:null,name_ko:null,aliases:[c.id].filter(Boolean),source:provider,provider_id:c.id,search_text:searchText(c.name,c.localId,c.id,c.setId,rawRarity),metadata:rarityMetadata('pokemon',rawRarity,{tcgdexId:c.id}),updated_at:new Date().toISOString()};nameRows.push(...cardNameRows(card,{source:provider,sourceUrl:`https://www.tcgdex.net/database/cards/${encodeURIComponent(c.id)}`}));rarityRows.push(rarityRow('pokemon',rawRarity,{source:provider,sourceUrl:CARD_NAME_SOURCE_URLS[provider],metadata:{setCode:setId,cardId:c.id}}));return {...c,setId,seriesId,imageUrl,rawRarity,card}});
      stats.written+=await upsert(db,'/tcg_cards',normalized.map(c=>c.card));
      stats.written+=await upsert(db,'/tcg_printings',normalized.map(c=>({card_id:c.card.id,series_id:c.seriesId,region:'TW',language:'zh-Hant-TW',local_set_code:c.setId,local_card_number:c.localId||c.id,...rarityFields('pokemon',c.rawRarity),image_url:c.imageUrl,source_url:`https://www.tcgdex.net/database/cards/${encodeURIComponent(c.id)}`,release_date:null,source:provider,provider_id:c.id,image_rehost_required:false,data_status:c.rawRarity?'verified':'incomplete',source_locale:'zh-Hant-TW',metadata:rarityMetadata('pokemon',c.rawRarity,{imageBase:c.image||null}),updated_at:new Date().toISOString()})),'source,provider_id');stats.seen+=batch.length;stats.cursor=batch.at(-1)?.id||stats.cursor;
    }
    stats.written+=await upsertCardEnrichment(db,{names:nameRows,rarities:rarityRows});stats.metadata={sets:series.length,cards:stats.seen,language:'zh-Hant-TW',dataSource:'TCGdex',enrichment:{names:nameRows.length,rarities:rarityRows.length}};await finishRun(db,runId,'completed',stats);return stats;
  }catch(error){await finishRun(db,runId,'failed',stats,error);throw error}
}

function yugiohPrintingDescriptors(card){
  const sets=Array.isArray(card.card_sets)&&card.card_sets.length?card.card_sets:[{set_name:null,set_code:String(card.id),set_rarity:null}],images=Array.isArray(card.card_images)&&card.card_images.length?card.card_images:[null];
  return sets.flatMap((set,setIndex)=>images.map((image,imageIndex)=>({
    set,
    setIndex,
    image,
    imageIndex,
    setName:set.set_name||'unspecified',
    setCode:set.set_code||String(card.id),
    rarity:sourceValue(set.set_rarity),
    imageId:sourceValue(image?.id),
    imageUrl:sourceValue(image?.image_url_small||image?.image_url_cropped||image?.image_url)
  })));
}

const yugiohVariantToken=descriptor=>slug([descriptor.setCode,descriptor.rarity||'unknown',descriptor.imageId||descriptor.imageUrl||descriptor.imageIndex].join('-'));

async function syncYugioh(db){
  const provider='ygoprodeck',runId=await startRun(db,provider,'catalog'),stats={seen:0,written:0,cursor:null,metadata:{}};
  try{
    // 先建的日版卡：美版出現時合到同一張，id 不變。沒有這種卡就不用多抓一次。
    const jpFirst=[];for(let offset=0;;offset+=1000){const page=await db(`/tcg_cards?select=id,provider_id,metadata&id=like.${YGO_JP_CARD_PREFIX}*&order=id&limit=1000&offset=${offset}`);if(!Array.isArray(page))throw new Error('YGO_JP_CARDS_UNAVAILABLE');jpFirst.push(...page);if(page.length<1000)break}
    const jpCardFor=jpFirst.length?jpFirstCardIds(jpFirst,(await providerJson(YGOPRODECK_MISC,{timeout:120000}))?.data||[]):()=>undefined;
    const [sets,cardsBody]=await Promise.all([providerJson('https://db.ygoprodeck.com/api/v7/cardsets.php'),providerJson('https://db.ygoprodeck.com/api/v7/cardinfo.php',{timeout:120000})]);
    // 只收有 TCG 印刷的卡：沒有 card_sets 的是 OCG 限定、遊戲用卡、衍生物或尚未發售的卡，收進來只會變成「unspecified」版本；正式收錄進系列後下次同步會帶著系列加回來。
    const withSets=(cardsBody?.data||[]).filter(c=>c.card_sets?.length),setKey=name=>decodeHtml(name).toLowerCase(),ownId=c=>`yugioh-ygoprodeck-${c.id}`;
    // 站上已經有自己那張的一律照舊更新；和先建的日版卡重複時只回報（conflicts），由人處理。held：可能是先建的卡，但來源還沒給官方編號，先不建。
    const candidates=withSets.filter(c=>jpCardFor(c)!==undefined),onSite=new Set(),jpCards=new Map(),held=new Set(),conflicts=[];
    for(const batch of chunks(candidates,100))for(const row of await db(`/tcg_cards?select=id&id=in.(${batch.map(ownId)})`)||[])onSite.add(row.id);
    for(const c of candidates){const jpCard=jpCardFor(c),own=onSite.has(ownId(c)),taken=[...jpCards.values()].includes(jpCard);if(jpCard&&!own&&!taken){jpCards.set(c.id,jpCard);continue}if(jpCard)conflicts.push({id:c.id,cardId:jpCard.id});if(!own)held.add(c.id)}
    const cards=withSets.filter(c=>!held.has(c.id)),byCode=new Map(cards.map(c=>[String(c.id),c]));
    // 來源把代碼換給別張卡時，先放掉舊代碼，不然 (source, provider_id) 會撞在一起，整輪同步失敗
    for(const jpCard of jpFirst){const taker=byCode.get(String(jpCard.provider_id));if(taker&&jpCards.get(taker.id)!==jpCard)await db(`/tcg_cards?id=eq.${jpCard.id}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({provider_id:null})})}
    // 只建立有卡用到的系列：YGOPRODeck 系列清單裡有些系列沒有任何卡的 card_sets 用到這個名稱，建了只會是 0 張的空系列。名稱不分大小寫比對（例如 Tag Force 5 促銷卡兩邊大小寫不同）。
    const usedSetNames=new Set(cards.flatMap(c=>c.card_sets.map(set=>setKey(set.set_name))));
    const series=(sets||[]).filter(s=>usedSetNames.has(setKey(s.set_name))).map(s=>({id:`yugioh-ygoprodeck-${slug(s.set_code||s.set_name)}`,game_id:'yugioh',official_code:s.set_code||slug(s.set_name),name_zh:null,name_ja:null,name_en:decodeHtml(s.set_name),name_ko:null,region:'US',language:'en-US',release_date:ymd(s.tcg_date),aliases:[s.set_code].filter(Boolean),source_url:SOURCE_URLS.ygoprodeck,image_url:s.set_image||null,image_kind:'series-logo',source:provider,provider_id:s.set_code||s.set_name,metadata:{cardsCount:Number(s.num_of_cards)||null},updated_at:new Date().toISOString()}));
    stats.written+=await upsert(db,'/tcg_series',series);stats.written+=await upsert(db,'/tcg_products',series.map(s=>({id:`yugioh-series-${slug(s.provider_id)}`,game_id:'yugioh',series_id:s.id,official_code:s.official_code,product_type:'系列',name_zh:null,name_ja:null,name_en:s.name_en,name_ko:null,aliases:s.aliases,region:'US',language:'en-US',release_date:s.release_date,image_url:s.image_url,image_kind:'series-logo',source:provider,source_url:s.source_url,provider_id:s.provider_id,metadata:s.metadata,updated_at:new Date().toISOString()})));
    const seriesByName=new Map(series.map(s=>[setKey(s.name_en),s.id])),rarityByKey=new Map();let nameCount=0,rarityCount=0;stats.seen=cardsBody?.data?.length||0;
    for(const batch of chunks(cards,100)){
      const descriptorsByCard=batch.map(c=>({c,descriptors:yugiohPrintingDescriptors(c)}));
      const cardRows=[],printings=[],batchNames=[];
      for(const {c,descriptors} of descriptorsByCard){
        const jpCard=jpCards.get(c.id),baseId=jpCard?.id||ownId(c),baseRarity=c.card_sets?.[0]?.set_rarity,{numberStatus:_numberStatus,passcode:_passcode,...jpMetadata}=jpCard?.metadata||{},baseCard={id:baseId,canonical_id:baseId,game_id:'yugioh',series_id:seriesByName.get(setKey(c.card_sets[0].set_name))||null,official_card_number:String(c.id),...cardRarityFields('yugioh',baseRarity),name_zh:null,name_ja:null,name_en:c.name,name_ko:null,aliases:[c.archetype].filter(Boolean),source:provider,provider_id:String(c.id),search_text:searchText(c.name,c.id,c.archetype,(c.card_sets||[]).flatMap(s=>[s.set_name,s.set_code,s.set_rarity]),yugiohZhAliasTerms(c.name)),metadata:{...jpMetadata,...rarityMetadata('yugioh',baseRarity,{type:c.type||null,race:c.race||null,attribute:c.attribute||null})},updated_at:new Date().toISOString()};
        cardRows.push(baseCard);batchNames.push(...cardNameRows(baseCard,{source:provider,sourceUrl:`https://db.ygoprodeck.com/card/?search=${encodeURIComponent(c.name)}`}));
        for(const descriptor of descriptors){
          const variantToken=yugiohVariantToken(descriptor),providerId=`${c.id}:${descriptor.setCode}:${descriptor.rarity||'unknown'}:${descriptor.imageId||descriptor.imageUrl||descriptor.imageIndex}`;
          {const rarity=rarityRow('yugioh',descriptor.rarity,{source:provider,sourceUrl:SOURCE_URLS.ygoprodeck,metadata:{setCode:descriptor.setCode,cardId:String(c.id),imageId:descriptor.imageId||null}});rarityCount++;if(rarity)rarityByKey.set(`${rarity.game_id}|${rarity.rarity_code}`,rarity)}
          printings.push({card_id:baseId,series_id:seriesByName.get(setKey(descriptor.setName))||null,region:'US',language:'en-US',local_set_code:decodeHtml(descriptor.setName),local_card_number:descriptor.setCode,...rarityFields('yugioh',descriptor.rarity),image_url:null,source_url:`https://db.ygoprodeck.com/card/?search=${encodeURIComponent(c.name)}`,release_date:null,source:provider,provider_id:providerId,image_rehost_required:true,data_status:descriptor.rarity?'verified':'incomplete',source_locale:'en-US',metadata:rarityMetadata('yugioh',descriptor.rarity,{providerImageUrl:descriptor.imageUrl||null,imageId:descriptor.imageId||null,setPriceUsd:descriptor.set.set_price||null,variantKey:variantToken}),updated_at:new Date().toISOString()});
        }
      }
      stats.written+=await upsert(db,'/tcg_cards',cardRows);stats.written+=await upsert(db,'/tcg_printings',printings,'card_id,region,language,local_set_code,local_card_number');
      stats.written+=await upsertCardEnrichment(db,{names:batchNames});nameCount+=batchNames.length;
    }
    stats.written+=await upsertCardEnrichment(db,{rarities:[...rarityByKey.values()]});stats.metadata={sets:series.length,cards:cards.length,skippedWithoutSets:stats.seen-cards.length,imagePolicy:'rehost-required',jpFirst:{cards:jpFirst.length,merged:jpCards.size,held:[...held],conflicts},enrichment:{names:nameCount,rarities:rarityCount}};await finishRun(db,runId,'completed',stats);return stats;
  }catch(error){await finishRun(db,runId,'failed',stats,error);throw error}
}

// ADR 0027: the official One Piece card lists are read one page at a time, at least 1 s apart.
const ONEPIECE_PAGE_DELAY_MS=1000;
const politePause=()=>new Promise(resolve=>setTimeout(resolve,ONEPIECE_PAGE_DELAY_MS));
// Covers and release dates come from every page of each product category, read at the same pace as the card lists.
const ONEPIECE_PRODUCT_CATEGORIES=['boosters','decks','others'];
async function fetchOnePieceProducts(base){
  const items=[],seen=new Set();let first=true;
  for(const category of ONEPIECE_PRODUCT_CATEGORIES)for(let page=1;page<=30;page++){
    if(!first)await politePause();first=false;
    const found=parseOnePieceProducts(await providerText(`${base}products/?subcategory=${category}&page=${page}`),base);
    if(!found.length)break;
    for(const item of found)if(!seen.has(item.id)){seen.add(item.id);items.push(item)}
  }
  return items;
}
// The promo numbers (P-001, ...) belong to no set code; the uncoded list holding the most of them names their series.
export function pickOnePiecePromoOption(options,pageCards){let best=null,bestCount=0;for(const [index,option] of options.entries()){if(option.code)continue;const count=(pageCards[index]||[]).filter(c=>/^P-/i.test(c.number)).length;if(count>bestCount){best=option;bestCount=count}}return best}
const coversByCode=covers=>{const map=new Map();for(const cover of covers){const key=onePieceSetKey(cover.official_code);if(key&&!map.has(key))map.set(key,cover)}return map};
// 美版（en.onepiece-cardgame.com；ADR 0027 範圍經使用者 2026-11-05 同意擴大）：卡號與圖檔名跟亞洲英文版相同，所以同一張卡再掛一筆 region US 的版本，
// provider_id 加 `us:` 前綴避開既有 (source, provider_id)；美版獨有的卡（如美國推廣卡）另建卡。單一連線，每個請求間隔 ≥ 1.1 秒。
export const ONEPIECE_US_BASE='https://en.onepiece-cardgame.com/cardlist/';
const ONEPIECE_US_DELAY_MS=1100;
export async function collectOnePieceUsCards({fetchText=providerText,delay=ONEPIECE_US_DELAY_MS}={}){
  const pause=()=>new Promise(resolve=>setTimeout(resolve,delay));
  await pause();const options=parseOnePieceSeries(await fetchText(`${ONEPIECE_US_BASE}?search=true`));if(!options.length)throw new Error('ONEPIECE_US_SERIES_MISSING');
  const lists=[];for(const option of options){await pause();const cards=parseOnePieceCards(await fetchText(`${ONEPIECE_US_BASE}?search=true&series=${option.providerId}`),ONEPIECE_US_BASE);if(!cards.length)throw new Error(`ONEPIECE_US_SERIES_EMPTY:${option.providerId}`);lists.push({option,cards})}
  return lists;
}
// knownCards：id → 既有卡列（亞洲英文／繁中同步組出的）；seriesIdFor：(卡號, 頁面代號, 圖檔 id) → 系列 id。回傳美版版本列與美版獨有的新卡列。
export function onePieceUsRows(lists,knownCards,seriesIdFor=()=>null,now=new Date().toISOString()){
  const printings=[],newCards=[],seen=new Set(),codeFor=new Map();
  for(const {option,cards} of lists)for(const c of cards)if(option.code&&!codeFor.has(c.providerId))codeFor.set(c.providerId,option.code);
  for(const {option,cards} of lists)for(const c of cards){
    if(seen.has(c.providerId))continue;seen.add(c.providerId);
    // 異圖的 _pN 編號亞洲與美版官網不一定相同（OP13-118 亞洲是 SP、美版是 SEC 原版）：同 id 但稀有度不同就不是同一張圖，另建美版獨有卡，不掛到亞洲卡上
    const sameId=`onepiece-official-${slug(c.providerId)}`,known=knownCards.get(sameId),rarityCode=value=>normalizeRarityValue('onepiece',value).code;
    const id=known?.rarity&&c.rarity&&rarityCode(known.rarity)!==rarityCode(c.rarity)?`onepiece-official-us-${slug(c.providerId)}`:sameId,seriesId=seriesIdFor(c.number,codeFor.get(c.providerId)||option.code,c.providerId);
    if(!knownCards.has(id))newCards.push({id,canonical_id:`onepiece-${slug(c.number)}`,game_id:'onepiece',series_id:seriesId,official_card_number:c.number,...cardRarityFields('onepiece',c.rarity),name_zh:null,name_ja:null,name_en:c.name,name_ko:null,aliases:[],source:'onepiece-official',provider_id:`us:${c.providerId}`,search_text:searchText(c.name,c.number,c.rarity,c.cardType),metadata:rarityMetadata('onepiece',c.rarity,{cardType:c.cardType,englishOnly:true,displayNameLanguage:'en'}),updated_at:now});
    printings.push({card_id:id,series_id:seriesId,region:'US',language:'en-US',local_set_code:c.number.split('-')[0]||'unknown',local_card_number:c.number,...rarityFields('onepiece',c.rarity),image_url:c.imageUrl,source_url:`${ONEPIECE_US_BASE}?search=true&series=${option.providerId}`,release_date:null,source:'onepiece-official',provider_id:`us:${c.providerId}`,image_rehost_required:false,metadata:rarityMetadata('onepiece',c.rarity,{cardType:c.cardType,imageLanguage:'en'}),updated_at:now});
  }
  return {printings,newCards};
}
// 新卡先寫，版本的 card_id 才對得上。
async function writeOnePieceUs(db,{newCards,printings}){return await upsert(db,'/tcg_cards',newCards)+await upsert(db,'/tcg_printings',printings,'source,provider_id')}
async function syncOnePiece(db){
  const provider='onepiece-official',runId=await startRun(db,'onepiece-official-tw','catalog'),stats={seen:0,written:0,cursor:null,metadata:{}};
  try{
    const productCovers=await fetchOnePieceProducts('https://asia-en.onepiece-cardgame.com/'),indexHtml=await providerText('https://asia-en.onepiece-cardgame.com/cardlist/?search=true'),allOptions=parseOnePieceSeries(indexHtml),setOptions=allOptions.filter(s=>s.code),coverByCode=coversByCode(productCovers),optionCodes=new Set(setOptions.map(s=>onePieceSetKey(s.code))),series=setOptions.map(s=>({id:`onepiece-official-${slug(s.code)}`,game_id:'onepiece',official_code:s.code,name_zh:null,name_ja:null,name_en:s.name,name_ko:null,region:'ASIA',language:'en',release_date:coverByCode.get(onePieceSetKey(s.code))?.release_date||null,aliases:[s.code],source_url:`https://asia-en.onepiece-cardgame.com/cardlist/?search=true&series=${s.providerId}`,image_url:null,image_kind:'series-logo',source:provider,provider_id:s.providerId,metadata:{productType:s.productType},updated_at:new Date().toISOString()}));
    stats.written+=await upsert(db,'/tcg_series',series);
    const coverById=new Map(productCovers.map(p=>[p.id,p])),optionProducts=setOptions.map(s=>{const base={id:`onepiece-product-${slug(s.code)}`,game_id:'onepiece',series_id:`onepiece-official-${slug(s.code)}`,official_code:s.code,product_type:s.productType,name_zh:null,name_ja:null,name_en:s.name,name_ko:null,aliases:[s.code],region:'ASIA',language:'en',release_date:null,image_url:null,image_kind:'series-logo',source:provider,source_url:`https://asia-en.onepiece-cardgame.com/cardlist/?search=true&series=${s.providerId}`,provider_id:slug(s.code),metadata:{cardListSeriesId:s.providerId},updated_at:new Date().toISOString()},cover=coverById.get(base.id)||coverByCode.get(onePieceSetKey(s.code));return cover?{...base,name_en:cover.name_en||base.name_en,product_type:cover.product_type||base.product_type,release_date:cover.release_date,image_url:cover.image_url,image_kind:'sealed-product',source_url:cover.source_url,metadata:{...base.metadata,...cover.metadata}}:base}),extraCovers=productCovers.filter(p=>!optionProducts.some(x=>x.id===p.id)&&!(p.official_code&&optionCodes.has(onePieceSetKey(p.official_code))));stats.written+=await upsert(db,'/tcg_products',[...optionProducts,...extraCovers]);
    // Parse each page as it arrives and keep only the parsed cards (copied so no string pins its page's HTML); holding every page's HTML cost 100 MB+ of Render's heap.
    const pageCards=[];for(const [index,s] of allOptions.entries()){if(index)await politePause();pageCards.push(JSON.parse(JSON.stringify(parseOnePieceCards(await providerText(`https://asia-en.onepiece-cardgame.com/cardlist/?search=true&series=${s.providerId}`)))))}
    const promoOption=pickOnePiecePromoOption(allOptions,pageCards);if(promoOption)series.push({id:'onepiece-official-p',game_id:'onepiece',official_code:'P',name_zh:null,name_ja:null,name_en:promoOption.name,name_ko:null,region:'ASIA',language:'en',release_date:null,aliases:['P'],source_url:`https://asia-en.onepiece-cardgame.com/cardlist/?search=true&series=${promoOption.providerId}`,image_url:null,image_kind:'series-logo',source:provider,provider_id:promoOption.providerId,metadata:{productType:promoOption.name},updated_at:new Date().toISOString()});
    const cards=onePiecePageCards(pageCards,allOptions);stats.seen=productCovers.length+allOptions.length+cards.length;
    const cardRows=cards.map(c=>({id:`onepiece-official-${slug(c.providerId)}`,canonical_id:`onepiece-${slug(c.number)}`,game_id:'onepiece',series_id:null,official_card_number:c.number,...cardRarityFields('onepiece',c.rarity),name_zh:null,name_ja:null,name_en:c.name,name_ko:null,aliases:[],source:provider,provider_id:c.providerId,search_text:searchText(c.name,c.number,c.rarity,c.cardType),metadata:rarityMetadata('onepiece',c.rarity,{cardType:c.cardType}),updated_at:new Date().toISOString()}));
    const seriesByCode=new Map(series.map(s=>[s.official_code.replace('-',''),s.id])),printingRows=cards.map(c=>({card_id:`onepiece-official-${slug(c.providerId)}`,series_id:seriesByCode.get(onePieceSeriesCode(c))||null,region:'ASIA',language:'en',local_set_code:c.number.split('-')[0]||'unknown',local_card_number:c.number,...rarityFields('onepiece',c.rarity),image_url:c.imageUrl,source_url:c.sourceUrl,release_date:null,source:provider,provider_id:c.providerId,image_rehost_required:false,metadata:rarityMetadata('onepiece',c.rarity,{cardType:c.cardType}),updated_at:new Date().toISOString()}));
    const counts=new Map();for(const printing of printingRows)if(printing.series_id)counts.set(printing.series_id,(counts.get(printing.series_id)||0)+1);stats.written+=await upsert(db,'/tcg_series',series.map(s=>({...s,metadata:{...s.metadata,cardsCount:counts.get(s.id)||0}})));
    const twBase='https://asia-tc.onepiece-cardgame.com/',twCardBase=`${twBase}cardlist/`,twCovers=await fetchOnePieceProducts(twBase),twIndexHtml=await providerText(`${twCardBase}?search=true`),twAllOptions=parseOnePieceSeries(twIndexHtml),twOptions=twAllOptions.filter(s=>s.code),twCoverByCode=coversByCode(twCovers),twSeries=twOptions.map(s=>({id:`onepiece-official-tw-${slug(s.code)}`,game_id:'onepiece',official_code:s.code,name_zh:s.name,name_ja:null,name_en:null,name_ko:null,region:'TW',language:'zh-Hant-TW',release_date:twCoverByCode.get(onePieceSetKey(s.code))?.release_date||null,aliases:[s.code],source_url:`${twCardBase}?search=true&series=${s.providerId}`,image_url:null,image_kind:'series-logo',source:'onepiece-official-tw',provider_id:s.providerId,metadata:{productType:s.productType},updated_at:new Date().toISOString()}));
    stats.written+=await upsert(db,'/tcg_series',twSeries);
    const twProducts=twOptions.map(s=>{const cover=twCoverByCode.get(onePieceSetKey(s.code))||twCovers.find(p=>String(p.name_en||'').includes(s.code));return {id:`onepiece-tw-product-${slug(s.code)}`,game_id:'onepiece',series_id:`onepiece-official-tw-${slug(s.code)}`,official_code:s.code,product_type:s.productType,name_zh:cover?.name_en||s.name,name_ja:null,name_en:null,name_ko:null,aliases:[s.code],region:'TW',language:'zh-Hant-TW',release_date:cover?.release_date||null,image_url:cover?.image_url||null,image_kind:cover?.image_url?'sealed-product':'series-logo',source:'onepiece-official-tw',source_url:cover?.source_url||`${twCardBase}?search=true&series=${s.providerId}`,provider_id:s.providerId,metadata:{cardListSeriesId:s.providerId},updated_at:new Date().toISOString()}});
    stats.written+=await upsert(db,'/tcg_products',twProducts);
    const twPageCards=[];for(const [index,s] of twAllOptions.entries()){if(index)await politePause();twPageCards.push(JSON.parse(JSON.stringify(parseOnePieceCards(await providerText(`${twCardBase}?search=true&series=${s.providerId}`),twCardBase))))}
    const twPromoOption=pickOnePiecePromoOption(twAllOptions,twPageCards);if(twPromoOption)twSeries.push({id:'onepiece-official-tw-p',game_id:'onepiece',official_code:'P',name_zh:twPromoOption.name,name_ja:null,name_en:null,name_ko:null,region:'TW',language:'zh-Hant-TW',release_date:null,aliases:['P'],source_url:`${twCardBase}?search=true&series=${twPromoOption.providerId}`,image_url:null,image_kind:'series-logo',source:'onepiece-official-tw',provider_id:twPromoOption.providerId,metadata:{productType:twPromoOption.name},updated_at:new Date().toISOString()});
    const usLists=await collectOnePieceUsCards(),usByProviderId=new Map(usLists.flatMap(list=>list.cards).map(c=>[c.providerId,c]));
    const twCards=onePiecePageCards(twPageCards,twAllOptions);
    const englishByProviderId=new Map(cards.map(c=>[c.providerId,c])),twSeriesByCode=new Map(twSeries.map(s=>[s.official_code.replace('-',''),s.id]));
    const twCardRows=twCards.map(c=>{const en=englishByProviderId.get(c.providerId)||usByProviderId.get(c.providerId),rawRarity=c.rarity||en?.rarity||null;return {id:`onepiece-official-${slug(c.providerId)}`,canonical_id:`onepiece-${slug(c.number)}`,game_id:'onepiece',series_id:seriesByCode.get((c.number.split('-')[0]||'').replace('-',''))||null,official_card_number:c.number,...cardRarityFields('onepiece',rawRarity),name_zh:c.name,name_ja:null,name_en:en?.name||null,name_ko:null,aliases:[c.name,en?.name].filter(Boolean),source:provider,provider_id:c.providerId,search_text:searchText(c.name,en?.name,c.number,c.rarity,c.cardType),metadata:rarityMetadata('onepiece',rawRarity,{cardType:c.cardType}),updated_at:new Date().toISOString()}});
    const twPrintingRows=twCards.map(c=>({card_id:`onepiece-official-${slug(c.providerId)}`,series_id:twSeriesByCode.get(onePieceSeriesCode(c))||null,region:'TW',language:'zh-Hant-TW',local_set_code:c.number.split('-')[0]||'unknown',local_card_number:c.number,...rarityFields('onepiece',c.rarity),image_url:c.imageUrl,source_url:c.sourceUrl,release_date:null,source:'onepiece-official-tw',provider_id:c.providerId,image_rehost_required:false,metadata:rarityMetadata('onepiece',c.rarity,{cardType:c.cardType}),updated_at:new Date().toISOString()}));
    const twCounts=new Map();for(const printing of twPrintingRows)if(printing.series_id)twCounts.set(printing.series_id,(twCounts.get(printing.series_id)||0)+1);stats.written+=await upsert(db,'/tcg_series',twSeries.map(s=>({...s,metadata:{...s.metadata,cardsCount:twCounts.get(s.id)||0}})));
    stats.written+=await upsert(db,'/tcg_cards',twCardRows);
    // Both sites share card IDs; the Traditional Chinese row already carries the English name, so writing the
    // English-only row as well made the two versions overwrite each other on every run. Write English rows only
    // for cards the Traditional Chinese list lacks, after the cards exist so the printings' card_id resolves.
    const twCardIds=new Set(twCardRows.map(card=>card.id));
    stats.written+=await upsert(db,'/tcg_cards',cardRows.filter(card=>!twCardIds.has(card.id)));
    stats.written+=await upsert(db,'/tcg_printings',printingRows,'source,provider_id');
    stats.written+=await upsert(db,'/tcg_printings',twPrintingRows,'source,provider_id');
    // 美版：只新增美版版本與美版獨有的卡；既有卡列不動（英文名只在亞洲英文版沒有時，由上面的 twCardRows 以美版名補空白）。
    const usRows=onePieceUsRows(usLists,new Map([...cardRows,...twCardRows].map(card=>[card.id,card])),(number,pageCode,providerId)=>seriesByCode.get(onePieceSeriesCode({number,pageCode,providerId}))||null);
    stats.written+=await writeOnePieceUs(db,usRows);stats.seen+=usRows.printings.length;
    const nameRows=[...cardRows.flatMap(card=>cardNameRows(card,{source:provider,sourceUrl:CARD_NAME_SOURCE_URLS[provider]})),...twCardRows.flatMap(card=>cardNameRows(card,{source:'onepiece-official-tw',sourceUrl:CARD_NAME_SOURCE_URLS['onepiece-official-tw']})),...usRows.newCards.flatMap(card=>cardNameRows(card,{source:provider,sourceUrl:CARD_NAME_SOURCE_URLS[provider]}))],rarityRows=[...cardRows.map(card=>rarityRow('onepiece',card.rarity,{source:provider,sourceUrl:CARD_NAME_SOURCE_URLS[provider]})),...twCardRows.map(card=>rarityRow('onepiece',card.rarity,{source:'onepiece-official-tw',sourceUrl:CARD_NAME_SOURCE_URLS['onepiece-official-tw']}))];
    stats.written+=await upsertCardEnrichment(db,{names:nameRows,rarities:rarityRows});stats.seen+=twCovers.length+twAllOptions.length+twCards.length;stats.metadata={products:optionProducts.length,productCovers:productCovers.length,sets:series.length,cards:cards.length,twProducts:twProducts.length,twSets:twSeries.length,twCards:twCards.length,usSets:usLists.length,usPrintings:usRows.printings.length,usOnlyCards:usRows.newCards.length,enrichment:{names:nameRows.length,rarities:rarityRows.filter(Boolean).length}};await finishRun(db,runId,'completed',stats);return stats;
  }catch(error){await finishRun(db,runId,'failed',stats,error);throw error}
}

// TCGdex zh-tw is only a Source archive now: Taiwanese series names, rarities and statuses are
// maintained from the Taiwanese official card search (ADR 0010, 0014, 0015), and a TCGdex resync
// would overwrite them, so it is left out of scheduled syncs unless explicitly opted in.
const STALE_RUN_HOURS=6;
// 單一執行個體：開機前留下的 catalog running 列一定是被重啟（部署或 OOM）打斷的；標成 failed，下一輪就不會被它擋 6 小時。
export async function closeInterruptedCatalogRuns(db,bootedAt){
  return db(`/catalog_sync_runs?scope=eq.catalog&status=eq.running&started_at=lt.${encodeURIComponent(bootedAt)}`,{method:'PATCH',headers:{Prefer:'return=minimal'},body:JSON.stringify({status:'failed',error:'INTERRUPTED_BY_RESTART',finished_at:new Date().toISOString()})});
}
export async function catalogProvidersNeedingSync(db,maxAgeHours=72,{includeTcgdexTw=false}={}){
  const cutoff=new Date(Date.now()-maxAgeHours*3600000).toISOString(),rows=await db(`/catalog_sync_runs?select=provider,status,metadata,started_at&status=in.(completed,running)&started_at=gte.${encodeURIComponent(cutoff)}&limit=100`),
    // A run interrupted by a restart stays 'running' forever; after STALE_RUN_HOURS it no longer counts as covered.
    staleBefore=Date.now()-STALE_RUN_HOURS*3600000,live=(rows||[]).filter(row=>row.status!=='running'||!row.started_at||Date.parse(row.started_at)>=staleBefore),
    covered=new Set(live.filter(row=>row.status==='running'||(row.provider!=='onepiece-official-tw'||Number(row.metadata?.twCards)>0)&&(row.provider!==YGO_JP_SOURCE||row.metadata?.complete!==false)).map(row=>row.provider)),providerNames={pokemon:'pokemontcg',...(includeTcgdexTw?{pokemonZhTw:'tcgdex-zh-tw'}:{}),onepiece:'onepiece-official-tw',yugioh:'ygoprodeck',haikyuu:'haikyu-official',weissFrieren:'weiss-schwarz-official',dragonballFw:'dbs-fw-official',yugiohJp:YGO_JP_SOURCE};return Object.entries(providerNames).filter(([,stored])=>!covered.has(stored)).map(([runtime])=>runtime);
}

// 第二庫沒設或關閉時，遊戲王來源不同步：否則會先下載大檔、寫入時才失敗。
export const withoutSecondDbProviders=(providers,secondDbReady)=>secondDbReady?providers:providers.filter(provider=>provider!=='yugioh'&&provider!=='yugiohJp');

export async function shouldSyncCatalog(db,maxAgeHours=72){return (await catalogProvidersNeedingSync(db,maxAgeHours)).length>0}

// Browse keys (migration 20261017110000): the game-wide browse RPCs read a materialized key table that must be rebuilt after the catalog changes.
// Writes are noticed by database triggers, so a stale game just falls back to the slow live query until it is rebuilt; this rebuilds the stale ones.
// build and publish are separate transactions because one PostgREST request is cut at 20 s (a cold build can need more; the pages it read stay cached, so a retry is fast).
export async function refreshBrowseKeys(db,{games=null,attempts=3}={}){
  // 查哪些遊戲過期這一步逾時（資料庫忙）也只回報、不丟錯：丟出去會讓排程同步跳過後面的遊戲王卡圖快取（11-06 起新卡都沒圖就是這樣）
  let stale;try{stale=await db('/rpc/browse_keys_stale',{method:'POST',body:'{}'})}catch(error){return{staleCheck:{error:error.message}}}
  const targets=(Array.isArray(stale)?stale:[]).filter(game=>!games||games.includes(game)),results={};
  const call=(name,game)=>db(`/rpc/${name}`,{method:'POST',body:JSON.stringify({p_game:game})});
  for(const game of targets){
    for(let attempt=1;attempt<=attempts;attempt++){let built;try{built=await call('browse_refresh_keys_build',game)}catch(error){results[game]={error:error.message,attempts:attempt};continue}
      // A publish cut by the 20 s limit (Pokemon needs ~25 s) is not retried with a new build: the database cron job browse-keys-publish (migration 20261028120000) publishes the pending generation at :25 (and since 20261129150000 also builds games still stale, since a Pokemon build ~35 s never fits in 20 s).
      try{results[game]={built,published:await call('browse_refresh_keys_publish',game),attempts:attempt}}catch(error){results[game]={built,publishDeferred:true,error:error.message,attempts:attempt}}
      break}
  }
  return results;
}

export async function syncCatalog(db,{providers=['pokemon','onepiece','yugioh'],maxPokemonPages=Infinity}={}){
  // 遊戲王在第二庫（SECOND_DB_GAMES）：兩個遊戲王來源的資料表都寫第二庫，同步紀錄（catalog_sync_runs）照舊在主庫（MAIN_ONLY_PATH）。
  const results={},second=ip2Db(db);
  for(const provider of providers){try{results[provider]=provider==='pokemon'?await syncPokemon(db,{maxPages:maxPokemonPages}):provider==='pokemonZhTw'?await syncPokemonZhTw(db):provider==='onepiece'?await syncOnePiece(db):provider==='haikyuu'?await syncHaikyuu(db):provider==='weissFrieren'?await syncWeissFrieren(db):provider==='dragonballFw'?await syncDragonballFw(db):provider==='yugiohJp'?await syncYugiohJp(second):await syncYugioh(second)}catch(error){results[provider]={error:error.message}}}
  // Whatever the providers wrote (even partly, after an error) is picked up by the key rebuild; a failure here only leaves the slow live query in place.
  try{const keys=await refreshBrowseKeys(db);if(Object.keys(keys).length)results.browseKeys=keys}catch(error){results.browseKeys={error:error.message}}
  // 瀏覽鍵每個庫各自重建：遊戲王寫在第二庫，所以第二庫也要重建一次。
  if(providers.some(provider=>provider==='yugioh'||provider==='yugiohJp')){try{const keys=await refreshBrowseKeys(second);if(Object.keys(keys).length)results.browseKeysIp2=keys}catch(error){results.browseKeysIp2={error:error.message}}}
  return results;
}

