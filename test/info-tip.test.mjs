import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

// ⓘ 說明（ui-actions.js 的 window.infoTip）：用 <details>，鍵盤 Enter／Space 是原生行為；這裡測標記、Esc、點外面。
const source=await readFile(new URL('../ui-actions.js',import.meta.url),'utf8');
function setup(open=[]){
  const listeners=[],window={},document={querySelectorAll:()=>open.filter(tip=>tip.open),querySelector:()=>open.find(tip=>tip.open)||null,addEventListener:(type,fn,capture)=>listeners.push({type,fn,capture:Boolean(capture)})};
  vm.runInNewContext(source,{document,window,Object,innerWidth:375});
  return {window,listeners,fire:(type,event)=>listeners.filter(l=>l.type===type).forEach(l=>l.fn(event))};
}

test('infoTip is a details/summary with a 說明 label, escaped, and an aria-hidden glyph',()=>{
  const {window}=setup();
  const html=window.infoTip('a"<b>','<p>內容</p>');
  assert.match(html,/^<details class="info-tip"><summary aria-label="說明：a&#34;&#60;b&#62;"><span aria-hidden="true">ⓘ<\/span><\/summary><div class="info-body"><p>內容<\/p><\/div><\/details>$/);
  assert.doesNotMatch(html,/\son[a-z]+=/);
});

test('Esc closes an open ⓘ first (capture phase, stops the event so a dialog behind stays open) and refocuses its button',()=>{
  const summary={focused:false,focus(){this.focused=true}},tip={open:true,querySelector:()=>summary};
  const {listeners,fire}=setup([tip]);
  assert.ok(listeners.filter(l=>l.type==='keydown').every(l=>l.capture),'must run before the dialog handlers');
  let stopped=0;
  fire('keydown',{key:'Enter',stopPropagation:()=>stopped++});assert.equal(tip.open,true);assert.equal(stopped,0);
  fire('keydown',{key:'Escape',stopPropagation:()=>stopped++,preventDefault(){}});
  assert.deepEqual([tip.open,summary.focused,stopped],[false,true,1]);
  fire('keydown',{key:'Escape',stopPropagation:()=>stopped++,preventDefault(){}});assert.equal(stopped,1,'with nothing open, Esc passes through');
});

test('a click outside closes an open ⓘ; a click inside does not',()=>{
  const inside={},tip={open:true,contains:node=>node===inside};
  const {fire}=setup([tip]);
  fire('click',{target:inside,closest:()=>null});assert.equal(tip.open,true);
  fire('click',{target:{},closest:()=>null});assert.equal(tip.open,false);
});

test('the rules that moved into ⓘ are still reachable: movers source/time/scope, version rules, price scope, collection storage',async()=>{
  const read=name=>readFile(new URL(`../${name}`,import.meta.url),'utf8');
  const [movers,ui,html]=await Promise.all(['price-movers.js','ui-enhancements.js','index.html'].map(read));
  // 漲跌榜：標題下只留「不是成交價」，ⓘ 有來源與連結、觀測時間、適用範圍（PRODUCT_PLAN 第 6 節）
  assert.match(movers,/歐洲平台參考價，不是成交價/);
  assert.match(movers,/https:\/\/www\.cardmarket\.com\//);
  assert.match(movers,/<b>\$\{t\('來源'\)\}<\/b>[^`]*\{cmLink\}/);
  assert.match(movers,/<b>\$\{t\('觀測時間'\)\}<\/b>/);
  assert.match(movers,/<b>\$\{t\('適用範圍'\)\}<\/b>/);
  assert.doesNotMatch(movers,/class="trend-scope-note/);
  assert.match(ui,/tipMarkup\(t\('收錄版本的顯示規則'\)/);
  assert.match(ui,/tipMarkup\(t\('我的收藏的儲存方式與總價'\),`<p>\$\{t\('僅儲存在此裝置，不會送出採購或販售。'\)\}<\/p>/);
  assert.match(html,/id="priceInfoBody"/);
  assert.match(html,/function setFilterSummary\(text,redundant=false\)\{[^}]*priceScopeNote\(\)/,'the price-scope text (and referenceSortHint side effects) still runs on every render');
  assert.doesNotMatch(html,/<span>一次搜全部遊戲；可先選日版／台版縮小範圍<\/span>/);
});

test('toggle leaves CSS right alignment intact when delta===0 and shifts left/right on viewport overflow', () => {
  const { listeners, fire } = setup();
  assert.ok(listeners.filter(l => l.type === 'toggle').every(l => l.capture), 'toggle does not bubble: needs capture');
  const makeTip = (rect, offsetLeft = 0) => {
    const body = { style: { left: '12px', right: '12px' }, offsetLeft, getBoundingClientRect: () => rect };
    return { body, tip: { open: true, matches: sel => sel === 'details.info-tip', querySelector: () => body } };
  };

  // delta === 0 (right-aligned inside innerWidth=375): must clear left/right and not write left='0px'
  const rightAligned = makeTip({ left: 20, right: 360 }, -316);
  fire('toggle', { target: rightAligned.tip });
  assert.equal(rightAligned.body.style.left, '');
  assert.equal(rightAligned.body.style.right, '');

  // overflows right edge: box.right 400 > 375 - 8 (367) => delta = -33
  const overflowRight = makeTip({ left: 100, right: 400 }, 0);
  fire('toggle', { target: overflowRight.tip });
  assert.equal(overflowRight.body.style.left, '-33px');
  assert.equal(overflowRight.body.style.right, 'auto');

  // overflows left edge: box.left -20 < 8 => delta = +28 from offsetLeft=-316 => -288px
  const overflowLeft = makeTip({ left: -20, right: 340 }, -316);
  fire('toggle', { target: overflowLeft.tip });
  assert.equal(overflowLeft.body.style.left, '-288px');
  assert.equal(overflowLeft.body.style.right, 'auto');
});

test('小手機 320px「收錄版本」說明泡泡：純 CSS 寬度即留在畫面內，不需等 toggle 補救也不超出左緣', async () => {
  const v2 = await readFile(new URL('../look-v2.css', import.meta.url), 'utf8');
  const match = v2.match(/html\.look-clean \.dpanel-more-versions>\.info-tip \.info-body\{[^}]*width:min\(360px,calc\(100vw - (\d+)px\)\)/);
  assert.ok(match, 'dpanel-more-versions info-body should narrow its viewport-relative width for small phones');
  const inset = Number(match[1]);
  assert.ok(inset >= 56, `expected viewport inset >= 56px so 320px right-aligned popover stays inside viewport, got ${inset}px`);
  // 320px 視窗下 .dpanel-more-versions > .info-tip 右緣約在 281px（內縮 39px），泡泡寬度 <= 281 - 8 時純 CSS 就不會溢出左緣
  const tipRightAt320 = 281;
  const bubbleWidthAt320 = Math.min(360, 320 - inset);
  const bubbleLeftAt320 = tipRightAt320 - bubbleWidthAt320;
  assert.ok(bubbleLeftAt320 >= 8, `expected bubble left >= 8px at 320px before JS fitTip, got ${bubbleLeftAt320}px`);
  assert.equal(Math.min(360, 1280 - inset), 360, '1280px 電腦版維持原本 360px 寬度');
});
