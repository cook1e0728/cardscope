import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const root=new URL('..',import.meta.url);
const [html,css,ui,switcher]=await Promise.all([
  readFile(new URL('index.html',root),'utf8'),
  readFile(new URL('catalog-layout.css',root),'utf8'),
  readFile(new URL('ui-enhancements.js',root),'utf8'),
  readFile(new URL('game-switcher.js',root),'utf8')
]);

test('catalog defaults to the visual grid and exposes an explicit IP landing scope',()=>{
  assert.match(ui,/let cardViewMode='grid'/);
  assert.match(ui,/cardGroupMode='none'/,'grouping is its own switch, not a third display mode');
  assert.match(ui,/segment\('cardViewSwitch',t\('顯示方式'\),'view',\[\['grid',t\('圖鑑'\)\],\['list',t\('清單'\)\]\]\)/);
  assert.match(html,/game==='all'/);
  assert.doesNotMatch(html,/classList\.add\('game-entry-grid'\)/,'the landing no longer draws a second game chooser');
  assert.match(html,/不同 IP 不會合併|每個 IP 獨立呈現/);
  assert.doesNotMatch(html+ui,/\bgameFilters\b/);
});

test('rarity choices remain directly switchable after a filtered request',()=>{
  assert.match(html,/id="rarityFilter"/);
  assert.match(html,/全部稀有度/);
  assert.match(ui,/const rarityOptionMemory=new Map\(\)/);
  assert.match(ui,/function installRarityOptionMemory\(\)/);
  assert.match(ui,/new MutationObserver\(restoreRarityOptions\)/);
  assert.match(ui,/select\.value=known\.has\(selected\)\?selected:'all'/);
});

test('card detail and zoom controls reserve a complete viewport',()=>{
  assert.match(ui,/card-zoom-viewport/);
  assert.match(ui,/card-zoom-canvas/);
  assert.match(ui,/card-zoom-media/);
  assert.match(ui,/container-type:inline-size/);
  assert.match(ui,/max-height:100%/);
  assert.match(ui,/data-zoom-preset="fit"/);
  assert.match(ui,/data-zoom-preset="4"/);
  assert.match(ui,/card-zoom-close/);
  assert.match(ui,/event\.key==='Escape'/);
});

test('card opening control stays separate from nested card actions',()=>{
  assert.match(ui,/<a class="card-open-hit" href="\$\{e\(window\.cardHref\?\.\(cardGameId\(card\),cardOpenId\(card\),open\?\.printingId\)\)\}" data-card-open=[^\n]*?><span class="sr-only">\$\{e\(\[title,number\]/,'卡片是真連結，錨點文字是卡名與卡號，搜尋引擎找得到單卡頁');
  assert.doesNotMatch(ui,/data-card-open="\$\{id\}" role="button"/);
  assert.match(ui,/\.card-actions\{position:relative;z-index:2\}/);
});

test('desktop and mobile brand layouts keep rabbit artwork separate from copy',()=>{
  assert.match(css,/\.brand-showcase\{grid-template-columns:minmax\(250px,clamp\(280px,30vw,430px\)\) minmax\(0,1fr\)/);
  assert.match(css,/\.brand-showcase\{display:grid;grid-template-columns:minmax\(128px,42%\) minmax\(0,1fr\)/);
  assert.match(css,/@media\(max-width:420px\)[\s\S]*\.brand-showcase\{grid-template-columns:1fr/);
  assert.match(css,/\.brand-showcase-copy\{width:auto;min-width:0/);
});

test('primary navigation is real buttons and the logo tiles are the only game chooser',()=>{
  const nav=html.match(/<nav class="nav"[^]*?<\/nav>/)[0];
  assert.deepEqual([...nav.matchAll(/data-nav="([^"]+)"[^>]*>[\s\S]*?<span data-i18n>([^<]+)<\/span>(?:<span class="nav-badge" data-binder-count>0<\/span>)?<\/button>/g)].map(match=>[match[1],match[2]]),[['home','首頁'],['browse','圖鑑'],['market','行情'],['collection','收藏冊']]);
  assert.doesNotMatch(nav,/<b[ >]/,'the old non-focusable <b> labels are gone');
  assert.doesNotMatch(switcher,/\.game-pick|className='game-switch'|picker\.classList|aria-haspopup/,'the header drop-down and its dialog duplicated the tiles');
  assert.match(switcher,/scope\.openCollection/);
  assert.match(switcher,/navigate\[button\.dataset\.nav\]/);
});

test('「載入更多」是連到下一頁（?pages=N）的真連結，一般點擊仍在原頁載入',()=>{
  assert.match(html,/<a class="load-more" id="loadMore" href="\/" data-i18n>載入更多卡片<\/a>/);
  assert.equal(html.match(/button\.href=window\.nextPageHref\?\.\(\)\|\|'\/'/g)?.length,2,'系列與搜尋載完都更新下一頁網址');
  assert.match(html,/\$\('loadMore'\)\.onclick=event=>\{if\(event&&window\.plainClick&&!window\.plainClick\(event\)\)return;event\?\.preventDefault\(\);if\(\$\('loadMore'\)\.disabled\)return;/,'Ctrl／中鍵交給瀏覽器開新分頁；載入中不重複觸發');
});

test('遊戲選單是真連結（/?game=X，全部遊戲連首頁），點擊仍走 data-do="choose"',()=>{
  assert.match(html,/return`<a class="channel \$\{game===d\.id\?'on':''\}" href="\$\{d\.id==='all'\?'\/':'\/\?game='\+encodeURIComponent\(d\.id\)\}"[^`]*data-do="choose" data-arg="\$\{e\(d\.id\)\}">/);
  assert.match(html,/<b>\$\{e\(t\(d\.name\)\)\}<\/b><span class="hg-cta" aria-hidden="true">\$\{e\(t\('進入圖鑑'\)\)\} →<\/span><\/span><\/a>`\}\)\.join\(''\)/);
});

test('retryCatalog 不依賴 init() 裡的區域 get（資料庫降級時重試目錄不會 ReferenceError）', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const body = html.slice(html.indexOf('function retryCatalog('), html.indexOf('function retryCatalog(') + 200);
  assert.doesNotMatch(body, /[^.\w]get\(/);
  assert.match(body, /fetch\('\/api\/catalog\?jpwall=1'\)/);
});
