import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';

const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
const ui=await readFile(new URL('../ui-enhancements.js',import.meta.url),'utf8');

test('IP switching prioritizes only the first visible card images',()=>{
  assert.match(html,/CARDS_PAGE_SIZE=48/);
  assert.match(html,/matchMedia\('\(max-width:999px\)'\)/);
  assert.match(html,/CARD_IMAGE_PREFETCH_COUNT=isMobileCardWall\(\)\?6:8,CARD_IMAGE_PRIORITY_COUNT=isMobileCardWall\(\)\?3:6/);
  assert.match(html,/img\.loading='eager'/);
  assert.match(html,/img\.fetchPriority='high'/);
  assert.match(ui,/decoding="async"[^]*?data-img-error="card"/);
  assert.match(ui,/primeCardImages\(host\.dataset\.cardscopeGame\|\|game,browse\)/);

  const runPrime=(isMobile)=>{
    const imgs=Array.from({length:12},(_,i)=>({src:`https://img.example/${i}.webp`,dataset:{},loading:'lazy',fetchPriority:''}));
    const host={dataset:{cardscopeGame:'pokemon'},querySelectorAll:()=>imgs};
    const ctx=vm.createContext({
      $:id=>id==='cards'?host:null,
      browse:'b1',
      game:'pokemon',
      matchMedia:q=>({matches:q==='(max-width:999px)'&&isMobile})
    });
    const code=html.slice(html.indexOf('const isMobileCardWall='),html.indexOf('function markCardImageScope'));
    vm.runInContext(code,ctx);
    ctx.primeCardImages('pokemon','b1');
    return imgs;
  };
  const mobileImgs=runPrime(true);
  assert.equal(mobileImgs.filter(img=>img.loading==='eager').length,6);
  assert.equal(mobileImgs.filter(img=>img.fetchPriority==='high').length,3);
  const desktopImgs=runPrime(false);
  assert.equal(desktopImgs.filter(img=>img.loading==='eager').length,8);
  assert.equal(desktopImgs.filter(img=>img.fetchPriority==='high').length,6);
});

test('stale IP and search responses cannot repaint the selected catalog',()=>{
  assert.match(html,/browseRequestIsCurrent\(state,requestVersion,selectedGame,selectedRegion,selectedRarity,selectedPrice,selectedSort\)/);
  assert.match(html,/if\(game!==id\)return/);
  assert.match(html,/version===searchRequestVersion&&activeSearch&&browse===searchState&&game===searchGame&&\$\('browseRegion'\)\.value===searchRegion/);
  assert.match(html,/body\.data\|\|\[\]\)\.filter\(c=>c\.game===selectedGame&&!known\.has\(c\.id\)\)/);
});

test('image priority is scoped to the currently selected IP',()=>{
  assert.match(html,/host\.dataset\.cardscopeGame=scope\|\|game/);
  assert.match(html,/host\.dataset\.cardscopeGame!==scope/);
  assert.match(html,/scope!==game/);
});
