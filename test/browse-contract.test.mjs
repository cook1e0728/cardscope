import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const indexSource=html;
const uiSource=await readFile(new URL('../ui-enhancements.js',import.meta.url),'utf8');
const serverSource=await readFile(new URL('../server.mjs',import.meta.url),'utf8');
const rarityRankings=JSON.parse(await readFile(new URL('../data/rarity-rankings.json',import.meta.url),'utf8'));
const appSource=[...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match=>match[1]).join('\n').split('async function init()')[0];

function createHarness(fetchImpl=async()=>({ok:true,json:async()=>({data:[],meta:{hasMore:false}})}),withUi=false,initialStore={}){
  const nodes=new Map(),created=[];
  const classList={toggle(){},add(){},remove(){},contains(){return false}};
  const node=(id='')=>{
    const value={id,value:'all',innerHTML:'',textContent:'',style:{},classList,children:[],dataset:{},disabled:false,
      append(...items){this.children.push(...items)},prepend(...items){this.children.unshift(...items)},before(){},after(){},insertAdjacentElement(){},
      setAttribute(){},querySelectorAll(){return[]},querySelector(){return null},scrollIntoView(){},closest(){return null},click(){}};
    created.push(value);if(id)nodes.set(id,value);return value;
  };
  for(const id of ['browseRegion','channels','productCategories','series','selectedProduct','cardsTitle','cardsMeta','cardTools','cards','loadMore','filterSummary','rarityFilter','priceFilter','cardSort','notice','modal','detail','status'])node(id);
  const body=node('body'),head=node('head');
  const store=new Map(Object.entries(initialStore));
  const document={body,head,getElementById:id=>nodes.get(id)||created.find(item=>item.id===id)||null,createElement:()=>node(),querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}};
  const context=vm.createContext({document,window:{},console,fetch:fetchImpl,localStorage:{getItem:key=>store.get(key)||null,setItem:(key,value)=>store.set(key,String(value))},matchMedia:()=>({matches:false}),setTimeout,Blob,URL,URLSearchParams});
  context.window=context;
  vm.runInContext(appSource,context);
  if(withUi)vm.runInContext(uiSource,context);
  return {run:code=>vm.runInContext(code,context),context,nodes};
}

test('card catalog always starts in grid mode even after a previous rarity view',()=>{
  const h=createHarness(undefined,true,{'cardscope-card-view':'rarity'});
  assert.equal(h.run('cardViewMode'),'grid');
});

test('card detail viewer exposes real magnification controls and pan gestures',()=>{
  assert.match(uiSource,/data-zoom-preset="4"/);
  assert.match(uiSource,/class="card-zoom-media"/);
  assert.match(uiSource,/media\.style\.transform=/);
  assert.match(uiSource,/data-image-quality/);
  assert.match(uiSource,/state\.maxScale/);
  assert.match(uiSource,/最高無損/);
  assert.match(uiSource,/button\.disabled=requested>state\.maxScale/);
  assert.match(uiSource,/touch-action:none/);
  assert.match(uiSource,/pointerdown/);
  assert.match(uiSource,/wheel/);
  assert.match(uiSource,/installDialogFocus\?\.\(zoom/);
});

test('only images without an embedded SAMPLE receive one horizontal overlay',()=>{
  const h=createHarness(undefined,true);
  const markup=h.run("resilientImage('/card.png','測試卡','圖片待補')");
  assert.match(markup,/card-sample-watermark/);
  assert.match(markup,/card-sample-watermark" aria-hidden="true" hidden>SAMPLE</);
  assert.match(uiSource,/card-sample-watermark card-sample-watermark-zoom" aria-hidden="true" hidden>SAMPLE</);
  const onePiece=h.run("resilientImage('https://cardscope.onrender.com/api/images/onepiece?url=https%3A%2F%2Fasia-tc.onepiece-cardgame.com%2Fimages%2Fcardlist%2Fcard%2FEB01-001.png','光月御田','圖片待補',cardWatermarkOptions({game:'onepiece'},'https://cardscope.onrender.com/api/images/onepiece?url=https%3A%2F%2Fasia-tc.onepiece-cardgame.com%2Fimages%2Fcardlist%2Fcard%2FEB01-001.png'))");
  assert.doesNotMatch(onePiece,/>SAMPLE</);
  // 遊戲王官方圖本身印有 SAMPLE；只看顯示中的圖，YGOPRODeck 快取圖仍要加
  const konami='https://www.db.yugioh-card.com/yugiohdb/get_image.action?type=1&osplang=1&cid=23522&ciid=1&enc=x';
  assert.equal(h.run(`cardWatermarkOptions({game:'yugioh',printings:[{imageUrl:'${konami}'}]},'${konami}')`).embeddedSample,true);
  assert.equal(h.run(`cardWatermarkOptions({game:'yugioh',printings:[{imageUrl:'${konami}'}]},'https://example.supabase.co/storage/v1/object/public/card-images/yugioh/1.jpg')`).embeddedSample,false);
  const unsignedPlacement=h.run("cardWatermarkOptions({game:'weiss-schwarz',rarity:'SSP'},'/unsigned-source.png')");
  assert.equal(unsignedPlacement.suppressOverlay,true);
  assert.match(uiSource,/card-sample-watermark-zoom/);
  assert.match(uiSource,/if\(sample\)sample\.hidden=true/);
});

test('card image falls back to the other versions before showing 圖片待補',()=>{
  const h=createHarness(undefined,true);
  const markup=h.run("resilientImage('/tw.png','測試卡','圖片待補',{fallbacks:['/tw.png','/jp.png','/jp.png']})");
  assert.match(markup,/data-fallbacks="\[&quot;\/jp\.png&quot;\]"/);
  assert.match(markup,/data-img-error="card"/);
  assert.doesNotMatch(h.run("resilientImage('/tw.png','測試卡','圖片待補')"),/data-fallbacks/);
  // 本卡沒有圖：直接顯示其他版本的圖並標示，不先顯示圖片待補
  const standIn=h.run("resilientImage(null,'測試卡','圖片待補',{fallbacks:['/tw.png','/en.png']})");
  assert.match(standIn,/<img src="\/tw\.png"/);
  assert.match(standIn,/data-fallbacks="\[&quot;\/en\.png&quot;\]"/);
  assert.doesNotMatch(standIn,/其他版本卡圖/,'說明不疊在卡圖上');
  assert.match(h.run("cardImageNote(null,{fallbacks:['/tw.png','/en.png']})"),/title="[^"]+">其他版本卡圖</);
  assert.equal(h.run("cardImageNote('/x.png')"),'','本卡自己的圖不標');
  assert.equal(h.run("cardImageNote(null)"),'','沒有圖就沒有來源可標');
  assert.match(h.run("resilientImage(null,'測試卡','圖片待補')"),/<b>圖片待補<\/b>/);
  assert.match(h.run("resilientImage('/x.png','測試卡','圖片待補')"),/<b>測試卡<\/b><small>圖片來源連不上，恢復後會再顯示<\/small>/);
  assert.match(h.run("resilientImage('/x.png','','圖片待補')"),/<b>圖片待補<\/b><small>圖片來源連不上，恢復後會再顯示<\/small>/);
  assert.match(h.run("cardImageNote('https://product-images.tcgplayer.com/fit-in/400x400/1.jpg')"),/title="[^"]+">TCGplayer 卡圖</);
});

test('card detail prefers provider high-resolution images before thumbnails',()=>{
  const h=createHarness(undefined,true);
  const tcgdex=h.run("cardImageSourceCandidates({images:[],printings:[]},{metadata:{imageBase:'https://assets.tcgdex.net/zh-tw/S/S10P/001'},imageUrl:'https://assets.tcgdex.net/zh-tw/S/S10P/001/low.webp'})");
  assert.equal(tcgdex[0],'https://assets.tcgdex.net/zh-tw/S/S10P/001/high.webp');
  assert.ok(tcgdex.indexOf('https://assets.tcgdex.net/zh-tw/S/S10P/001/low.webp')>0);
  const sources=h.run("cardImageSourceCandidates({images:[],printings:[]},{metadata:{imageLarge:'https://images.pokemontcg.io/swsh10/001_hires.png'},imageUrl:'https://images.pokemontcg.io/swsh10/001.png'})");
  assert.equal(sources[0],'https://images.pokemontcg.io/swsh10/001_hires.png');
  assert.ok(sources.indexOf('https://images.pokemontcg.io/swsh10/001.png')>0);
  const derived=h.run("cardImageSourceCandidates({images:[],printings:[]},{imageUrl:'https://images.ygoprodeck.com/images/cards_small/46986414.jpg'})");
  assert.equal(derived[0],'https://images.ygoprodeck.com/images/cards/46986414.jpg');
  const ygo=h.run("cardImageSourceCandidates({game:'yugioh',images:[{imageUrl:'https://example.supabase.co/storage/v1/object/public/card-images/yugioh/89631139.jpg'}],printings:[{imageUrl:'https://www.db.yugioh-card.com/yugiohdb/get_image.action?cid=4007&ciid=18'}]},{imageUrl:'https://www.db.yugioh-card.com/yugiohdb/get_image.action?cid=4007&ciid=18'})");
  assert.equal(ygo[0],'https://example.supabase.co/storage/v1/object/public/card-images/yugioh/89631139.jpg');
  assert.equal(ygo[1],'https://www.db.yugioh-card.com/yugiohdb/get_image.action?cid=4007&ciid=18');
  const pkm=h.run("cardImageSourceCandidates({game:'pokemon',images:[{imageUrl:'https://cache.example/x.jpg'}],printings:[{imageUrl:'https://assets.tcgdex.net/jp/sv2a/001/low.webp'}]},{imageUrl:'https://assets.tcgdex.net/jp/sv2a/001/low.webp'})");
  assert.equal(pkm[0],'https://assets.tcgdex.net/jp/sv2a/001/high.webp');
});

test('詳細頁與放大：異圖卡只用自己的圖，不換成同卡號的另一張插圖；寶可夢照舊可換同圖的其他版本',()=>{
  const h=createHarness(undefined,true),own='https://example.com/OP18-011_p1.png',base='https://example.com/OP18-011.png';
  const pick=(game,printing)=>h.run(`(()=>{const list=cardImageSourceCandidates({game:${JSON.stringify(game)},imageUrl:'${base}',printings:[]},${JSON.stringify(printing)});return [...list,list.own]})()`);
  for(const game of ['onepiece','union-arena','dragonball-fw','weiss-schwarz','haikyuu',{id:'onepiece'}]){
    assert.deepEqual([...pick(game,{region:'TW',imageUrl:own})],[own,1]);
    assert.deepEqual([...pick(game,{region:'TW',imageUrl:null})],[0],'自己沒有圖就不顯示別張');
  }
  assert.deepEqual([...pick('pokemon',{region:'TW',imageUrl:own})],[own,base,1]);
});

test('遊戲王日版官方圖一律指定日文：清單、卡片頁、放大、收藏裡的舊網址；美版與其他遊戲不變',()=>{
  const h=createHarness(undefined,true);h.context.URL=URL;h.context.location??={origin:'https://cardseektcg.com',search:'',pathname:'/'};
  const old='https://www.db.yugioh-card.com/yugiohdb/get_image.action?type=1&osplang=1&cid=4031&ciid=1&enc=a-b_c',ja=old+'&request_locale=ja',en=old+'&request_locale=en',cached='https://img.cardseektcg.com/yugioh/1.jpg';
  const show=url=>h.run(`displayImageUrl(${JSON.stringify(url)})`);
  assert.equal(show(old),ja);
  assert.equal(show(ja),ja,'新網址不重複加');
  for(const url of [en,cached,'','https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=1','https://www.pokemon-card.com/assets/images/card_images/large/SF/1.jpg','https://ws-tcg.com/a.png','https://example.com/get_image.action?cid=1'])assert.equal(show(url),url);
  assert.match(show('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP01-001.png'),/^\/api\/images\/onepiece\?url=/);
  // 收藏裡存的是舊網址，畫的時候才補
  const row=JSON.stringify({game:'yugioh',region:'JP',imageUrl:old});
  assert.equal(h.run(`image(${row})`),ja);
  assert.match(h.run(`resilientImage(image(${row}),'x','')`),/request_locale=ja"/);
  // 看日版只用日版自己的圖，載不到也不換成英文快取圖；看美版維持快取圖
  const pick=printing=>h.run(`(()=>{const list=cardImageSourceCandidates({game:'yugioh',imageUrl:'${cached}',images:[{imageUrl:'${cached}',language:'en-US'}],printings:[]},${JSON.stringify(printing)});return [...list,list.own]})()`);
  assert.deepEqual([...pick({region:'JP',language:'ja-JP',imageUrl:old})],[ja,1]);
  assert.equal(pick({region:'US',language:'en-US',imageUrl:cached})[0],cached);
  assert.deepEqual([...pick({region:'JP',language:'ja-JP',imageUrl:null})],[cached,0]);
  // 卡牆與放大左右換卡：顯示日版印刷就畫日版圖，顯示美版就畫快取圖
  const jp={region:'JP',language:'ja-JP',localCardNumber:'B2-29',imageUrl:old},us={region:'US',language:'en-US',localCardNumber:'MP1-014',imageUrl:null};
  const tile=(shown,imageUrl=cached)=>JSON.stringify({id:'yugioh-1',game:'yugioh',nameEn:'Turtle Bird',imageUrl,images:imageUrl===cached?[{imageUrl:cached,language:'en-US'}]:[],printings:[jp,us],__printing:shown});
  assert.equal(h.run(`image(${tile(jp)})`),ja);
  assert.equal(h.run(`image(${tile(us)})`),cached);
  assert.deepEqual([...h.run(`zoomItemFromCard(${tile(jp)}).sources`)],[ja]);
  assert.equal(h.run(`zoomItemFromCard(${tile(us)}).sources[0]`),cached);
  assert.doesNotMatch(h.run(`cardMarkup(${tile(jp)})`),/img\.cardseektcg\.com|其他版本卡圖/);
  // 美版沒有自己的圖時借日版圖，要標明
  assert.match(h.run(`cardMarkup(${tile(us,old)})`),/其他版本卡圖/);
  assert.doesNotMatch(h.run(`cardMarkup(${tile(us)})`),/其他版本卡圖/);
});

test('mobile layout constrains header, dialogs, filters, and long text to the viewport',async()=>{
  const [layout,switcher]=await Promise.all([
    readFile(new URL('../catalog-layout.css',import.meta.url),'utf8'),
    readFile(new URL('../game-switcher.js',import.meta.url),'utf8')
  ]);
  for(const rule of ['overflow-x:clip','grid-template-columns:minmax(0,1fr) auto','grid-column:1/-1','min-height:100dvh','overflow-wrap:anywhere'])assert.match(layout,new RegExp(rule.replace(/[()]/g,'\\$&')));
  assert.match(layout,/\.channel-art img\{width:auto;height:auto;max-width:92px;max-height:44px;padding:0\}/);
  assert.match(layout,/\.brand-showcase picture\{position:absolute;inset:0 0 0 42%;width:auto\}/);
  assert.doesNotMatch(switcher,/\.game-pick|className='game-switch'|picker\.classList/,'the duplicate game chooser (header drop-down and dialog) is gone');
});

test('default catalog browsing fetches only the requested page and its image relations',()=>{
  assert.match(serverSource,/function databaseFastBrowseEligible/);
  assert.match(serverSource,/supabaseFetchPage\(`\/tcg_cards\?\$\{params\}`\)/);
  assert.match(serverSource,/loadDatabasePageRelations\('tcg_printings'/);
  assert.match(serverSource,/loadDatabasePageRelations\('card_images'/);
  assert.match(serverSource,/Prefer:'count=exact'/);
  assert.match(indexSource,/t\('正在載入\{game\}卡片與圖片…',\{game:t\(G\(selectedGame\)\.nameZh\|\|selectedGame\)\}\)/);
  assert.match(indexSource,/legacyRarityValues=\[\.\.\.new Set\(countedRarities\)\]/,'the rarity menu lists only what the current scope has');
});

test('series browsing scopes printing and card queries before loading images',()=>{
  assert.match(serverSource,/async function browseDatabaseSeriesCards/);
  assert.match(serverSource,/series_id:`eq\.\$\{safeSeries\}`/);
  assert.match(serverSource,/chunkCardIds\(cardIds,RELATION_BATCH_SIZE\)/);
  assert.match(serverSource,/if\(options\.seriesId\)return browseDatabaseSeriesCards\(game,options\)/);
});

test('taxonomy keeps card systems separate from current and planned franchises',async()=>{
  const taxonomy=JSON.parse(await readFile(new URL('../data/game-taxonomy.json',import.meta.url),'utf8'));
  const weiss=taxonomy.systems.find(system=>system.id==='weiss-schwarz');
  assert.equal(weiss.nameZh,'Weiß Schwarz');
  assert.equal(weiss.franchises.find(item=>item.id==='frieren').status,'active');
  assert.equal(weiss.franchises.find(item=>item.id==='rezero').status,'planned');
  assert.equal(taxonomy.systems.find(system=>system.id==='union-arena').status,'active');
  assert.equal(taxonomy.assetPolicy.officialPermissionRequired,true);
});

test('rarity order is game-specific in both directions and keeps unknown values last',()=>{
  const h=createHarness();
  h.run(`rarityRankings=${JSON.stringify(rarityRankings)}`);
  assert.ok(h.run("compareRarityLabels('pokemon','SAR','C','desc')")<0);
  assert.equal(h.run("rarityCanonicalCode('pokemon','Radiant Rare')"),'K');
  assert.ok(h.run("compareRarityLabels('pokemon','K','RRR','desc')")<0);
  assert.ok(h.run("compareRarityLabels('pokemon','K','RRR','asc')")>0);
  assert.ok(h.run("compareRarityLabels('pokemon','SAR','C','asc')")>0);
  assert.ok(h.run("compareRarityLabels('onepiece','SEC','UC','desc')")<0);
  assert.ok(h.run("compareRarityLabels('yugioh','Ghost Rare','Common','desc')")<0);
  assert.ok(h.run("compareRarityLabels('weiss-schwarz','SEC+','SEC','desc')")<0);
  assert.ok(h.run("compareRarityLabels('haikyuu','SP','C','desc')")<0);
  assert.ok(h.run("compareRarityLabels('dragonball-fw','SCR','C','desc')")<0);
  assert.ok(h.run("compareRarityLabels('dragonball-fw','PR','C','desc')")>0);
  assert.ok(h.run("compareRarityLabels('pokemon','尚待對照','C','desc')")>0);
  assert.ok(h.run("compareRarityLabels('pokemon','尚待對照','C','asc')")>0);
});

test('rarity grouping follows the selected high-to-low or low-to-high order',()=>{
  const h=createHarness(undefined,true);
  const rows="[{id:'c',game:'pokemon',nameZh:'普通卡',rarity:'C',officialCardNumber:'003'},{id:'sar',game:'pokemon',nameZh:'特別卡',rarity:'SAR',officialCardNumber:'001'},{id:'u',game:'pokemon',nameZh:'未知卡',rarity:'尚待對照',officialCardNumber:'002'}]";
  h.run(`rarityRankings=${JSON.stringify(rarityRankings)};C={games:[{id:'pokemon',nameZh:'寶可夢'}],cards:[]};cardGroupMode='rarity';cardFilters.sort='rarity-desc'`);
  const high=h.run(`renderCardRows(${rows})`);
  assert.ok(high.indexOf('>SAR<')<high.indexOf('>C<'));
  assert.ok(high.indexOf('>C<')<high.indexOf('>尚待對照<'));
  h.run("cardFilters.sort='rarity-asc'");
  const low=h.run(`renderCardRows(${rows})`);
  assert.ok(low.indexOf('>C<')<low.indexOf('>SAR<'));
  assert.ok(low.indexOf('>SAR<')<low.indexOf('>尚待對照<'));
});

test('all-game default renders the IP chooser and no individual cards',()=>{
  const h=createHarness();
  const calls=JSON.parse(h.run(`calls=[];C={cards:[{id:'card-1'}]};P=[{id:'product-1',catalogCategory:'sealed'}];game='all';productCategory='sealed';productCategoryId='sealed';channels=()=>calls.push('channels');productCategories=()=>calls.push('categories');series=()=>calls.push('series');clearProduct=()=>calls.push('clear');renderGameLanding=()=>calls.push('landing');cards=rows=>calls.push({kind:'cards',ids:rows.map(row=>row.id)});render();JSON.stringify(calls)`));
  assert.deepEqual(calls,['channels','categories','series','clear','landing']);
  assert.equal(calls.some(call=>typeof call==='object'&&call.kind==='cards'),false);
});

test('selected IP loading keeps only cards belonging to that IP',async()=>{
  let requestedUrl='';
  const h=createHarness(async url=>{requestedUrl=String(url);return{ok:true,json:async()=>({data:[{id:'pk-1',game:'pokemon',nameZh:'寶可夢卡'},{id:'op-1',game:'onepiece',nameZh:'航海王卡'}],meta:{hasMore:false}})}});
  h.run("game='pokemon';browse={rows:[],offset:0,seriesId:'',product:null,hasMore:false,loading:false};currentCardRows=[];cards=rows=>{currentCardRows=rows}");
  await h.run('loadCardsPage(true)');
  assert.match(requestedUrl,/game=pokemon/);
  assert.equal(h.run('currentCardRows.map(card=>card.id).join(",")'),'pk-1');
  assert.equal(h.run('currentCardRows.every(card=>card.game===game)'),true);
});

test('cross-IP rarity mode creates one group for each IP and rarity pair',()=>{
  const h=createHarness(undefined,true);
  const rendered=h.run(`C={games:[{id:'pokemon',nameZh:'寶可夢'},{id:'onepiece',nameZh:'航海王'}],cards:[]};cardGroupMode='rarity';renderCardRows([
    {id:'pk-sr',game:'pokemon',nameZh:'寶可夢 SR',officialCardNumber:'PK-1',rarity:'SR',region:'JP'},
    {id:'op-sr',game:'onepiece',nameZh:'航海王 SR',officialCardNumber:'OP-1',rarity:'SR',region:'JP'},
    {id:'pk-r',game:'pokemon',nameZh:'寶可夢 R',officialCardNumber:'PK-2',rarity:'R',region:'JP'},
    {id:'op-r',game:'onepiece',nameZh:'航海王 R',officialCardNumber:'OP-2',rarity:'R',region:'JP'}
  ])`);
  const groups=[...rendered.matchAll(/<section class="rarity-group"[\s\S]*?<\/section>/g)].map(match=>match[0]);
  assert.equal(groups.length,4);
  for(const [gameName,rarity,id,otherId] of [['寶可夢','SR','pk-sr','op-sr'],['航海王','SR','op-sr','pk-sr'],['寶可夢','R','pk-r','op-r'],['航海王','R','op-r','pk-r']]){
    const group=groups.find(item=>item.includes(gameName)&&item.includes(`>${rarity}<`));
    assert.ok(group,`${gameName} ${rarity} heading is missing`);
    assert.match(group,new RegExp(`data-card-open="${id}"`));
    assert.doesNotMatch(group,new RegExp(`data-card-open="${otherId}"`));
  }
});

test('a card whose era prints no number says so instead of asking for one', () => {
  const h=createHarness(undefined,true);
  assert.equal(h.run("cardNumberLabel({metadata:{numberStatus:'not-printed'}})"),'未印卡號');
  assert.equal(h.run("cardNumberLabel({metadata:{}})"),'卡號待補');
  assert.equal(h.run("cardNumberLabel({officialCardNumber:'001',metadata:{numberStatus:'not-printed'}})"),'001');
});
