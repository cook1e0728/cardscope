import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

// 整站美術第一批（2026-12-25）：預設排序、載入失敗、標籤位置、目前版本、收藏空狀態、箭頭、角括號、遊戲王卡號。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const html = read('index.html'), ui = read('ui-enhancements.js'), nav = read('navigation-state.js'), band = read('series-band.js'), css = read('look-archive.css'), api = read('providers/read-api.mjs'), warm = read('scripts/warm-cache.mjs');
const slice = (source, from, to) => { const start = source.indexOf(from), end = source.indexOf(to, start + from.length); assert.ok(start >= 0 && end > start, `${from} … ${to}`); return source.slice(start, end); };
const plain = value => JSON.parse(JSON.stringify(value));

function sorter(game) {
  const options = ['relevance', 'release-desc', 'number-asc', 'name-asc'].map(value => ({ value, hidden: false, disabled: false })), select = { options, value: '' };
  const ctx = vm.createContext({ game, browse: { seriesId: '' }, cardFilters: { sort: 'number-asc', sortChosen: false }, $: () => select });
  vm.runInContext(`var activeSearch=null;${slice(html, 'const DATED_GAMES', 'function invalidateBrowseRequest')}`, ctx);
  return { select, run: code => vm.runInContext(code, ctx), sort: code => vm.runInContext(`${code};syncSort();cardFilters.sort`, ctx) };
}

test('預設排序：全部卡片最新發布、單一系列依編號、沒鎖系列的搜尋依相關度', () => {
  const pokemon = sorter('pokemon');
  assert.equal(pokemon.sort('0'), 'release-desc');
  assert.equal(pokemon.select.options[0].disabled, true, '沒在搜尋就沒有「最相關」可選');
  assert.equal(pokemon.sort("browse.seriesId='s1'"), 'number-asc');
  assert.equal(pokemon.sort("activeSearch={parsed:null}"), 'relevance');
  assert.equal(pokemon.select.options[0].disabled, false);
  assert.equal(pokemon.select.value, 'relevance');
  assert.equal(pokemon.sort("activeSearch={parsed:{series:'SV6a'}}"), 'number-asc');
  assert.equal(sorter('onepiece').sort('0'), 'number-asc', '沒有發售日的遊戲維持依編號');
});

test('使用者選過或網址帶的排序不被預設蓋掉；離開搜尋後「最相關」失效', () => {
  const s = sorter('pokemon');
  assert.equal(s.sort("cardFilters.sort='name-asc';cardFilters.sortChosen=true"), 'name-asc');
  assert.equal(s.sort("browse.seriesId='s1'"), 'name-asc');
  assert.equal(s.sort("activeSearch={parsed:null}"), 'name-asc');
  assert.equal(s.sort("cardFilters.sort='relevance'"), 'relevance');
  assert.equal(s.sort("activeSearch=null"), 'number-asc');
  assert.match(html, /\$\('cardSort'\)\.onchange=[^\n]*sortChosen=true/);
  assert.match(nav, /sortChosen=Boolean\(state\.sort\)/);
  assert.match(nav, /sort=overrides\.sort\?\?\(cardFilters\?\.sortChosen\?/, '預設排序不寫進網址');
});

test('新的預設第一頁有快取也有預熱，不會比原本慢', () => {
  assert.match(api, /BROWSE_KV_SORTS = new Set\([^)]*'release-desc'/);
  assert.match(warm, /wall\('pokemon', region, 'release-desc'\)/);
  assert.match(warm, /wall\('yugioh', 'JP', 'release-desc'\)/);
});

test('載入失敗：英文內部訊息不外露，錯誤框裡有重試', () => {
  const button = {}, host = { innerHTML: '', querySelector: () => button }, retry = () => {};
  const ctx = vm.createContext({ t: k => k, e: v => String(v), $: () => host, window: {}, cardDisplayState: '', retry });
  vm.runInContext(slice(html, 'function failText', 'window.failText') + slice(html, 'function setCardDisplayState', '\nfunction '), ctx);
  assert.equal(vm.runInContext("failText('讀取失敗：',new Error('server error'))", ctx), '連線失敗，請稍後再試');
  assert.equal(vm.runInContext("failText('讀取失敗：',new Error('卡片不存在'))", ctx), '讀取失敗：卡片不存在');
  vm.runInContext("setCardDisplayState('error','連線失敗，請稍後再試',retry)", ctx);
  assert.equal(host.innerHTML.match(/連線失敗/g).length, 1);
  assert.match(host.innerHTML, /role="alert"/);
  assert.equal(button.onclick, retry);
});

test('異圖與卡圖來源標籤在卡圖外，樣式不再絕對定位', () => {
  const markup = slice(ui, 'function cardMarkup(card){', '\nfunction ');
  assert.doesNotMatch(markup, /class="art">\$\{picture\}\$\{altBadge\}/);
  assert.match(markup, /flags=`\$\{altBadge\}[^`]*[\s\S]{0,400}\$\{cardImageNote\(/);
  for (const name of ['catalog-layout.css', 'look-v2.css', 'look-archive.css']) assert.doesNotMatch(read(name), /\.card-(?:lang-note|alt-badge)[^{}]*\{[^}]*position:absolute/, name);
});

test('目次無圖格只留素色卡框，不顯示切斷的字', () => {
  assert.match(css, /:is\(\.ms-toc-thumb,\.ms-cast-art\) \.image-fallback>\*\{display:none\}/);
});

test('跨版本搜尋只標出搜尋字指定的版本，否則寫明含全部版本', () => {
  const source = band.match(/const search=typeof activeSearch[^\n]*regionOn=[^\n]*;/)[0];
  const on = (search, id) => vm.runInNewContext(`${source}regionOn(${JSON.stringify(id)})`, { activeSearch: search, region: 'JP' });
  assert.equal(on(null, 'JP'), true);
  assert.equal(on({ game: 'pokemon', parsed: null }, 'JP'), false);
  assert.equal(on({ game: 'pokemon', parsed: { region: 'TW' } }, 'TW'), true);
  assert.match(band, /搜尋結果含全部版本/);
});

test('未印卡號：收藏快照記得卡片本來就沒印卡號，兩頁一致', () => {
  const ctx = vm.createContext({ t: k => k, wallPrinting: () => null });
  vm.runInContext(slice(ui, 'function cardNumberLabel', '\n'), ctx);
  const label = card => ctx.cardNumberLabel(card);
  assert.equal(label({ metadata: { numberStatus: 'not-printed' } }), '未印卡號');
  assert.equal(label({ notPrinted: true }), '未印卡號');
  assert.equal(label({ notPrinted: false }), '卡號待補');
  assert.match(ui, /card\.metadata\?\.numberStatus==='not-printed'\?\{notPrinted:true\}/);
});

test('收藏空狀態用去背兔子、不佔側欄；帳號視窗有關閉鈕與同步碼入口', () => {
  assert.match(slice(ui, 'class="coll-empty', '</div>'), /rabbit-point\.webp/);
  assert.match(ui, /class="sync-close account-menu-close" data-account="close" aria-label=/);
  assert.match(ui, /data-account="code">\$\{t\('不想登入？改用同步碼'\)\}/);
});

test('選系列箭頭：收合朝下，展開轉 180 度', () => {
  assert.match(html, /id="sideSheetBtn"[\s\S]{0,700}?d="M6 9l6 6 6-6"/);
  assert.match(css, /\.side-sheet-btn\[aria-expanded="true"\] svg\{transform:rotate\(180deg\)\}/);
  assert.doesNotMatch(read('look-v2.css') + read('catalog-layout.css'), /content:"[⌄⌃]"/);
});

test('卡名只去掉「<某某的>」的角括號，其他括號原樣', () => {
  const window = {};
  vm.runInNewContext(read('price-movers.js'), { window });
  const { plainName } = window.priceMoversShared;
  assert.equal(plainName('<小霞的>瑪瑙水母'), '小霞的瑪瑙水母');
  assert.equal(plainName('<IMAKUNI?的>多多'), 'IMAKUNI?的多多');
  for (const name of ['〈能量〉', '超夢（閃）', '<火爆獸>', 'A<B']) assert.equal(plainName(name), name);
});

test('遊戲王：優先顯示目前版本的印製卡號、稀有度與英文名，沒有就保留完整密碼', () => {
  const card = { game: 'yugioh', region: 'US', nameEn: 'Glife', nameJa: 'グライフ', officialCardNumber: '12345678', rarity: 'Secret Rare', printings: [
    { region: 'JP', seriesId: 'j', localCardNumber: 'GLVI-JP058', rarity: 'Normal' }, { region: 'US', seriesId: 'a', localCardNumber: 'OLD-EN001', rarity: 'Common' }, { region: 'US', seriesId: 'b', localCardNumber: 'GLVI-EN058', rarity: 'Rare' }] };
  const ctx = vm.createContext({ game: 'yugioh', browse: { seriesId: 'b' }, $: () => ({ value: 'US' }), card, t: k => k, zhParts: v => ({ name: v || '' }), name: c => c.nameJa });
  vm.runInContext(slice(html, 'const wallPrinting=', '\n') + '\n' + slice(ui, 'function cardNumberLabel', '\n') + '\n' + slice(ui, 'const printedEnglish', '\n') + '\n' + slice(ui, 'function wallName', '\n'), ctx);
  const run = code => plain(vm.runInContext(code, ctx));
  assert.equal(run('cardNumberLabel(card)'), 'GLVI-EN058');
  assert.equal(run('wallPrinting(card).rarity'), 'Rare');
  assert.equal(run('wallName(card)'), 'Glife');
  assert.equal(run("$=()=>({value:'all'});cardNumberLabel(card)"), 'GLVI-EN058', '沒選版本時也認得目前的系列');
  assert.equal(run("var activeSearch={};cardNumberLabel({...card,region:'JP',referencePrintingId:7,printings:[card.printings[0],{...card.printings[2],id:7}]})"), 'GLVI-EN058', '搜尋照命中的那個版本，和點開的卡一致');
  assert.equal(run('card.printings=[];cardNumberLabel(card)'), '12345678');
  assert.equal(run("wallPrinting({game:'pokemon',printings:[{localCardNumber:'1'}]})"), null);
  assert.match(css, /\.card-no:not\(#_#_\)\{flex:none;max-width:100%\}/, '密碼不截斷');
});

const GLIFE = { id: 'yugioh-1', game: 'yugioh', region: 'JP', nameEn: 'Glife the Phantom Bird', nameJa: '怪鳥グライフ', officialCardNumber: '899287', rarity: 'N', referencePrintingId: 1, printings: [
  { id: 1, cardId: 'yugioh-1', region: 'JP', seriesId: 'blrr', localCardNumber: 'CP18-JP008', rarity: 'N' },
  { id: 2, cardId: 'yugioh-1', region: 'US', seriesId: 'blrr', localCardNumber: 'BLRR-EN008', rarity: 'Secret Rare' },
  { id: 3, cardId: 'yugioh-1', region: 'US', seriesId: 'glvi', localCardNumber: 'GLVI-EN058', rarity: 'Rare' }] };
const CS = (win => { new Function('window', read('collection-store.js'))(win); return win.CollectionStore; })({ crypto: globalThis.crypto });
function ygoContext(extra = {}) {
  const ctx = vm.createContext({ CS, game: 'yugioh', browse: { seriesId: '' }, region: 'US', t: k => k, zhParts: v => ({ name: v || '' }), name: c => c.nameJa, cardGameId: c => c.game, GLIFE, image: () => '', activeBrowseRegion: () => 'US', activeDetailViewingRegion: '', activeDetailCardId: '', inCollectionView: () => false, ...extra });
  ctx.$ = () => ({ value: ctx.region });
  vm.runInContext([slice(html, 'const wallPrinting=', '\n'), slice(ui, 'function cardRarityRaw', '\n'), slice(ui, 'function cardNumberLabel', '\n'), slice(ui, 'const printedEnglish', '\n'), slice(ui, 'function wallName', '\n'), slice(ui, 'const searchPrinting=', '\n'), slice(ui, 'function wallOpen', '\n'), slice(ui, 'function printingFor', 'function detailPreviewRow')].join('\n'), ctx);
  return ctx;
}
// openCard 選印刷的那兩行原樣拿來跑：點開後的卡號、稀有度、卡名要和卡牆一致
function openedLikeWall(ctx, card) {
  ctx.card = card;
  return plain(vm.runInContext(`(()=>{const wall=[cardNumberLabel(card),cardRarityRaw(card),wallName(card)],options=wallOpen(card),id=card.id,c={...card},ps=c.printings,gid='yugioh',reqRegion=options.region,ref=ps[0],${slice(ui, 'wantedPrinting=printingFor', ';')};${slice(ui, 'const selectedPrinting=', ';')};c.__printing=selectedPrinting;return {wall,open:[cardNumberLabel(c),cardRarityRaw(c),wallName(c)],explicitPrinting}})()`, ctx));
}

test('遊戲王：卡牆點開的是同一個印刷（美版系列牆、LOB 同系列多印刷、搜尋 GLVI-EN058）', () => {
  const lob = { ...GLIFE, id: 'yugioh-2', nameEn: 'The 13th Grave', printings: [{ id: 11, region: 'JP', seriesId: 'lob', localCardNumber: 'LB-13', rarity: 'R' }, { id: 12, region: 'US', seriesId: 'lob', localCardNumber: 'LOB-014', rarity: 'Common' }, { id: 13, region: 'US', seriesId: 'lob', localCardNumber: 'LOB-EN014', rarity: 'Common' }] };
  for (const [extra, card, wall] of [
    [{ browse: { seriesId: 'glvi' } }, GLIFE, ['GLVI-EN058', 'Rare', 'Glife the Phantom Bird']],
    [{ browse: { seriesId: 'lob' } }, lob, ['LOB-014', 'Common', 'The 13th Grave']],
    [{ activeSearch: { q: 'glvi-en058' } }, GLIFE, ['GLVI-EN058', 'Rare', 'Glife the Phantom Bird']],
    [{ activeSearch: { q: 'グライフ' } }, GLIFE, ['CP18-JP008', 'N', '怪鳥グライフ']],
  ]) assert.deepEqual(openedLikeWall(ygoContext(extra), card), { wall, open: wall, explicitPrinting: true });
  assert.equal(vm.runInContext("wallOpen({game:'pokemon',region:'JP',printings:[{region:'JP'}]})", ygoContext()), null, '其他遊戲照原本的地區開');
  const twin = "wallOpen({game:'pokemon',referencePrintingId:2,printings:[{id:2,cardId:'a',region:'JP',rarity:'SAR'},{id:1,cardId:'a',region:'JP',rarity:'C'}]})";
  assert.equal(vm.runInContext(twin, ygoContext()), null, '瀏覽系列照舊');
  assert.equal(vm.runInContext(twin, ygoContext({ activeSearch: { q: 'x' } })).printingId, '2', '搜尋結果點開的是卡牆顯示的那個印刷');
});

test('遊戲王：目前地區的印刷缺卡號時顯示密碼，不拿別的地區的卡號和稀有度', () => {
  const ctx = ygoContext({ card: { ...GLIFE, printings: [GLIFE.printings[0], { id: 4, region: 'US', seriesId: 'x', rarity: '' }] } });
  assert.deepEqual(plain(vm.runInContext('[cardNumberLabel(card),cardRarityRaw(card)]', ctx)), ['899287', '']);
});

test('遊戲王：從卡牆收藏記下畫面上那個印刷；已有的收藏不改版本，再從收藏開也對得上', () => {
  const run = (meta, extra) => {
    const ctx = ygoContext({ browse: { seriesId: 'glvi' }, watchlistMeta: meta, watchQuantity: () => 1, renderedCards: new Map([['yugioh-1', GLIFE]]), allKnownCards: () => [], ...extra });
    vm.runInContext(slice(ui, 'function cardSnapshot', 'function persistCollection') + slice(ui, 'function touchMeta', 'const cardscopeBaseFilteredCards'), ctx);
    vm.runInContext("touchMeta('yugioh-1',true)", ctx);
    const { region, seriesId, rarity } = ctx.watchlistMeta['yugioh-1'];
    return { saved: plain({ region, seriesId, rarity }), ctx };
  };
  const added = run({});
  assert.deepEqual(added.saved, { region: 'US', seriesId: 'glvi', rarity: 'Rare' });
  assert.equal(vm.runInContext("printingFor(GLIFE.printings,wallOpen(watchlistMeta['yugioh-1'])).id", added.ctx), 3);
  const old = { region: 'US', seriesId: 'blrr', rarity: 'Secret Rare' };
  assert.deepEqual(run({ 'yugioh-1': { ...old, v: 1, note: 'keep' } }).saved, old);
  assert.equal(vm.runInContext("printingFor(GLIFE.printings,{number:'BLRR-EN008 SE'}).id", added.ctx), 2, '鞋店排行用印製卡號開');
});

test('遊戲王：詳細頁切到別的印刷後，卡牆的寶箱仍記卡牆那一個，詳細頁的收藏記詳細頁那一個；對不回印刷的舊收藏照舊', () => {
  const run = (meta, pin) => {
    const ctx = ygoContext({ browse: { seriesId: 'glvi' }, watchlistMeta: meta, watchQuantity: () => 1, renderedCards: new Map(), currentCardRows: [GLIFE], entryKey: c => c.id, allKnownCards: () => [] });
    vm.runInContext(slice(ui, 'function cardSnapshot', 'function persistCollection') + slice(ui, 'function touchMeta', 'const cardscopeBaseFilteredCards') + slice(ui, 'let detailCard=null', 'function activateCardActions'), ctx);
    vm.runInContext(`detailCard={...GLIFE,__printing:GLIFE.printings[1]};renderedCards.set('yugioh-1',detailCard);${pin};touchMeta('yugioh-1',true)`, ctx);
    const { region, seriesId, rarity } = ctx.watchlistMeta['yugioh-1'];
    return plain({ region, seriesId, rarity });
  };
  assert.deepEqual(run({}, "pinWallCard('yugioh-1')"), { region: 'US', seriesId: 'glvi', rarity: 'Rare' });
  assert.deepEqual(run({}, "pinCard('yugioh-1',detailCard)"), { region: 'US', seriesId: 'blrr', rarity: 'Secret Rare' });
  const old = { v: 1, region: 'US', seriesId: 'gone', rarity: 'Common' };
  assert.deepEqual(run({ 'yugioh-1': old }, "pinWallCard('yugioh-1')"), { region: 'US', seriesId: 'gone', rarity: 'Common' });
});

test('載入更多失敗：重試放在按鈕旁邊，上方的「正在載入」收掉；下一次載入再收掉重試', () => {
  const box = () => ({ dataset: {}, style: {}, classList: { toggle() {} }, setAttribute() {} }), nodes = { notice: box(), moreNotice: box() };
  const ctx = vm.createContext({ $: id => nodes[id], e: v => v, t: k => k });
  vm.runInContext(slice(html, 'function setNoticeState', '// 斷線'), ctx);
  vm.runInContext("setNoticeState('loading','正在載入');setNoticeState('error','失敗',()=>{},'moreNotice')", ctx);
  assert.equal(nodes.notice.style.display, 'none');
  assert.equal(nodes.moreNotice.style.display, 'block');
  assert.match(nodes.moreNotice.innerHTML, /data-action="retry"/);
  vm.runInContext("setNoticeState('loading','正在載入')", ctx);
  assert.equal(nodes.moreNotice.style.display, 'none');
  assert.match(html, /id="moreNotice"[^>]*><\/div>\s*<a[^>]*id="loadMore"/);
});

test('首頁熱門卡片主標與同場收錄不留角括號', () => {
  const rails = read('home-rails.js');
  assert.match(rails, /cards\[cur\],name=ln\(card\)\|\|plain\(card\.name\)/);
  assert.match(rails, /subName=ln\(sub\)\|\|plain\(sub\.name\)/);
});

test('抽屜無封面圖的系列有代碼小磚；行情頁手機平板的色帶上方高度固定', () => {
  assert.match(css, /\.band-tile-art\.is-type:before\{content:attr\(data-code\)/);
  assert.match(css, /@media \(max-width:1199px\)\{[\s\S]*?\.trend-card-head b[^{]*\{[^}]*-webkit-line-clamp:2;min-height:2\.7em/);
});
