import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const [html,css,ui]=await Promise.all(['../index.html','../catalog-layout.css','../ui-enhancements.js'].map(path=>readFile(new URL(path,import.meta.url),'utf8')));

test('game pages are marked before first paint and kept in sync by render',()=>{
  assert.ok(html.indexOf("document.body.dataset.view=")<html.indexOf('class="skip-link"'),'the view is set before any content paints');
  assert.match(html,/function render\(\)\{const gameView=game!=='all';if\(document\.body\?\.dataset\)\{document\.body\.dataset\.view=gameView\?'game':\['about','privacy','collection','market','list'\]\.includes\(siteView\)\?siteView:'landing';document\.body\.dataset\.game=game\}placeTrends\(gameView\);/);
});

test('game pages open on series and cards; the landing keeps its introduction',()=>{
  assert.match(css,/body\[data-view="game"\] \.hero-intro,body\[data-view="game"\] \.hero-trust/);
  assert.match(css,/body\[data-view="game"\] \.channel-art\{display:none\}/);
  assert.match(css,/body\[data-view="game"\] #trendsSection:empty\{display:none\}/);
  assert.match(html,/if\(gameView\)\{if\(cardsSection\.nextElementSibling!==trends\)cardsSection\.after\(trends\)\}/);
});

// 重新設計 v2 階段 3（決定 11）：工具列只有一套。手機不再有「篩選與排序」底部面板，同一排橫向捲動。
test('the card toolbar is one row for every width: no phone bottom sheet, no second copy of the filters',async()=>{
  const archive=await readFile(new URL('../look-archive.css',import.meta.url),'utf8');
  assert.doesNotMatch(ui,/installFilterSheet|filter-sheet-toggle|filter-sheet-apply|refreshFilterSummary/,'the phone sheet is gone');
  assert.match(ui,/installCardUtilities\(\);/);
  assert.match(ui,/controls\.id='cardControls'/,'primary filters (region, rarity, sort) live in cardControls');
  assert.match(ui,/controls\.append\(regionField,\.\.\.\[rarityField,sortField\]\.filter\(Boolean\)\)/,'the existing rarity and sort selects are moved, not copied');
  assert.match(ui,/moreBody\.append\(display,group,\.\.\.\[priceField,modeBtn,priceInfo\]\.filter\(Boolean\)\)/,'secondary controls fold into moreToolsBody');
  assert.match(ui,/\(moreBody\|\|\$\('cardControls'\)\|\|tools\)\.append\(state\)/,'the collection state group lives in the folded tools container');
  assert.match(archive,/@media \(max-width:760px\)\{[^@]*#cardToolRow,\.shop-rank-tools \.seg-group\)[^{]*\{display:flex;flex-flow:row nowrap;[^}]*overflow-x:auto/,'phones keep the filters on one sideways-scrolling row (owner, 12-25)');
  assert.match(archive,/#cardToolRow #cardControls \.filter-field[^{]*\{flex:none;width:calc\(var\(--fit,140\)\*1px/,'sort and rarity widths follow the selected text in each language');
  assert.match(ui,/function fitCardFilters\(\)/,'--fit is measured from the selected option');
});

test('the series band replaces the old title band and the game-page 商品圖鑑',async()=>{
  const [band,theme]=await Promise.all(['../series-band.js','../theme-binder.css'].map(path=>readFile(new URL(path,import.meta.url),'utf8')));
  assert.ok(html.includes('<script src="/series-navigator.js"></script><script src="/series-band.js"></script>'),'the band wraps series() after the navigator defines it');
  assert.ok(theme.includes('body[data-view="game"] #gameContext{display:none}'));
  assert.ok(theme.includes('body[data-view="game"] section.section:has(> #series)'));
  assert.doesNotMatch(html,/renderLatestSeries|latestSeriesEntry/,'the retired 最新系列 button is gone');
  assert.ok(band.includes("regionOrder=['JP','TW','US'"),'Japanese first, per the data priority');
  assert.ok(band.includes('if(!regions.includes(select.value)||')&&band.includes('select.value=first[0]||regions[0]'),'a game page always browses one region');
});

test('a region-limited search offers the IP\'s other regions and survives a region switch',async()=>{
  const [band,theme]=await Promise.all(['../series-band.js','../theme-binder.css'].map(path=>readFile(new URL(path,import.meta.url),'utf8')));
  assert.match(band,/<button type="button" data-search-region="\$\{id\}">/,'other regions are real buttons');
  assert.ok(band.includes('沒有符合的系列或商品'),'an empty region still explains itself inside the search tab');
  assert.ok(band.includes('found.length||elsewhere.length'),'the search tab stays when only other regions match');
  assert.ok(band.includes("closest('[data-region],[data-search-region]')"),'both button kinds switch region the same way');
  assert.ok(html.includes("else if(activeSearch?.game===game&&activeSearch.state===browse)search(activeSearch.q,false,{illustrator:activeSearch.illustrator})"),'a region change re-runs the active search');
  assert.ok(html.includes('沒有符合的卡；'),'the notice names the other regions');
  assert.match(theme,/\.series-band-regions button\{[^}]*min-height:44px/,'the switch buttons share the 44px region button style');
});

test('the landing is search first; statistics, health and the purple CTA live on ?view=about',async()=>{
  const theme=await readFile(new URL('../theme-binder.css',import.meta.url),'utf8');
  assert.ok(html.indexOf('id="homeSearch"')<html.indexOf('id="channels"'),'the search box comes before the game tiles');
  assert.match(html,/data-example="皮卡丘"/);
  assert.doesNotMatch(html,/class="tabs"|最新收錄/,'the dead 最新收錄 tab row is gone');
  assert.match(html,/href="\/\?view=about"/,'the footer links to the data status');
  assert.match(html,/\['about','privacy','collection','market','list'\]\.includes\(p\.get\('view'\)\)\?p\.get\('view'\):'landing'/,'the view is set before first paint');
  assert.match(theme,/body:not\(\[data-view="about"\]\) #coverageStatus/);
  assert.match(theme,/body:not\(\[data-view="about"\]\) \.brand-showcase/);
  assert.match(theme,/body\[data-view="landing"\] section\.section:has\(> #series\)/,'the empty 商品圖鑑 frame is gone from the landing');
  assert.match(theme,/body\[data-view="landing"\]:where\(:not\(:has\(#cardsSection\.has-results\)\)\) \.top \.search\{display:none\}/,'one visible search box at a time; search results (has-results) get the top-bar box back');
});
test('loading shows grey card-shaped skeletons and results scroll below the sticky header',()=>{
  assert.match(html,/class="sk-card"/);
  assert.match(html,/function scrollBelowHeader\(/);
  assert.doesNotMatch(html,/scrollIntoView/,'every scroll target clears the header');
  assert.match(html,/id="cardsTitle"[^>]*tabindex="-1"/,'the result heading can take focus');
});

test('UI 收尾（ADR 0047）：分頁籤附數量、手機稀有度膠囊列、分享備援、原始頁面 44px',async()=>{
  const [band,clean]=await Promise.all(['../series-band.js','../look-clean.css'].map(path=>readFile(new URL(path,import.meta.url),'utf8')));
  assert.match(band,/<span class="count" aria-hidden="true">\$\{count\}<\/span>/,'tab count comes from lists already in memory');
  assert.match(band,/aria-label="\$\{esc\(aria\)\}"/,'screen readers hear the unit, e.g. 朱／紫系列，12 個系列');
  assert.match(band,/t\('\{text\}，\{count\} 個系列'/,'series tab aria-label includes unit');
  assert.match(clean,/\.series-band-tabs \.count\{[^}]*font-variant-numeric:tabular-nums/);
  assert.doesNotMatch(ui,/installRarityPills|rarity-pills|RARITY_ZH_META/,'階段 3：手機稀有度快選已移除，稀有度只用工具列的下拉（決定 9）');
  const nav=await readFile(new URL('../navigation-state.js',import.meta.url),'utf8');assert.match(nav,/AbortError'\)return/,'cancelling the share sheet is not an error');
  assert.match(nav,/field\.readOnly=true/,'the last fallback is a selectable read-only URL field');
  assert.match(clean,/\.detail-meta a\{[^}]*min-height:44px/);
  assert.match(clean,/\.card-identity>div\{grid-template-columns:64px minmax\(0,1fr\)/,'phones get compact key-value rows');
});
