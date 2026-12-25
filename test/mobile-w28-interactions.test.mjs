import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const root = new URL('..', import.meta.url);
const [uiSrc, fxSrc, sideSrc, railsSrc, archiveCss] = await Promise.all(
  ['ui-enhancements.js', 'look-effects.js', 'side-nav.js', 'home-rails.js', 'look-archive.css']
    .map(file => readFile(new URL(file, root), 'utf8'))
);

function loadGestureHelpers({ reducedMotion = false, paused = false } = {}) {
  const start = uiSrc.indexOf('function wrapCardIndex(');
  const end = uiSrc.indexOf('function zoomItemFromCard(');
  assert.ok(start > 0 && end > start, 'gesture helper block exists in ui-enhancements.js');
  const snippet = uiSrc.slice(start, end);
  let nowMs = 1000;
  const timers = [];
  const docEl = { hasAttribute: name => paused && name === 'data-cs-paused' };
  const ctx = vm.createContext({
    window: {},
    document: { documentElement: docEl },
    navigator: {},
    performance: { now: () => nowMs },
    prefersReducedMotion: () => reducedMotion,
    setTimeout: (fn, ms) => { const id = timers.length + 1; timers.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout: id => { const hit = timers.find(item => item.id === id); if (hit) hit.cleared = true; }
  });
  ctx.window = ctx;
  vm.runInContext(snippet, ctx);
  return {
    g: ctx.CardScopeMobileGestures,
    setNow: ms => { nowMs = ms; },
    flushTimers: () => { timers.filter(item => !item.cleared).forEach(item => { item.cleared = true; item.fn(); }); }
  };
}

test('W28 純手勢邏輯：索引循環、軸鎖定、速度計算、換卡與下拉關閉門檻', () => {
  const { g } = loadGestureHelpers();

  // wrapCardIndex
  assert.equal(g.wrapCardIndex(0, -1, 12), 11);
  assert.equal(g.wrapCardIndex(11, 1, 12), 0);
  assert.equal(g.wrapCardIndex(2, 1, 12), 3);
  assert.equal(g.wrapCardIndex(0, -13, 12), 11);
  assert.equal(g.wrapCardIndex(0, 1, 0), -1);

  // decideDragAxis
  assert.equal(g.decideDragAxis(3, 4), null, '移動小於 8px 不鎖定方向');
  assert.equal(g.decideDragAxis(30, 5), 'x', '明顯橫向鎖定為 x');
  assert.equal(g.decideDragAxis(-25, 10), 'x', '向左滑鎖定為 x');
  assert.equal(g.decideDragAxis(6, 20), 'y', '向下拉鎖定為 y');
  assert.equal(g.decideDragAxis(6, -20), 'none', '向上拉不觸發下拉關閉');

  // dragVelocity
  assert.deepEqual({ ...g.dragVelocity([]) }, { vx: 0, vy: 0 });
  assert.deepEqual({ ...g.dragVelocity([[10, 20, 100]]) }, { vx: 0, vy: 0 });
  assert.deepEqual({ ...g.dragVelocity([[0, 0, 100], [50, 100, 200]]) }, { vx: 0.5, vy: 1 });
  assert.deepEqual({ ...g.dragVelocity([[0, 0, 100], [10, 20, 100]]) }, { vx: 10, vy: 20 }, 'dt 至少為 1ms 避免除以 0');

  // shouldSwipeCard
  assert.equal(g.shouldSwipeCard(-88, -0.1, 390), true, '超過 22% 寬度即換卡');
  assert.equal(g.shouldSwipeCard(-30, -0.6, 390), true, '快速輕甩（>=0.45 px/ms 且 >=24px）即換卡');
  assert.equal(g.shouldSwipeCard(-20, -0.9, 390), false, '距離不足 24px 不誤觸');
  assert.equal(g.shouldSwipeCard(-40, -0.2, 390), false, '慢速且未達門檻應回彈');

  // shouldPullClose
  assert.equal(g.shouldPullClose(90, 0.1), true, '下拉滿 90px 關閉');
  assert.equal(g.shouldPullClose(30, 0.6), true, '快速下甩（>=0.5 px/ms 且 >=24px）關閉');
  assert.equal(g.shouldPullClose(20, 0.9), false, '下拉距離不到 24px 不關閉');
  assert.equal(g.shouldPullClose(60, 0.2), false, '慢拉未滿 90px 回彈');
  assert.equal(g.shouldPullClose(-100, -1), false, '往上滑不關閉');
});

test('attachPullDownClose：頂端下拉超過門檻關閉、未達門檻回彈、內容未捲到頂時不攔截捲動', () => {
  const mkNode = (scrollTop = 0, top = 100) => {
    const listeners = {};
    const node = {
      scrollTop,
      style: {},
      contains: target => target === node || target?.parent === node,
      getBoundingClientRect: () => ({ top, left: 0, width: 390, height: 400 }),
      addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); },
      setPointerCapture() {},
      fire: (type, ev) => (listeners[type] || []).forEach(fn => fn(ev))
    };
    return node;
  };

  // 1. 正常下拉超過 90px 關閉
  const { g, setNow, flushTimers } = loadGestureHelpers();
  const rootEl = mkNode(0, 100), handle = mkNode(0, 100), panel = mkNode(0, 140), scroller = mkNode(0, 140), scrim = mkNode(0, 0);
  let open = true, closed = 0;
  g.attachPullDownClose({ root: rootEl, handle, panel, scroller, scrim, topZone: 56, isOpen: () => open, onClose: () => { closed++; open = false; } });

  setNow(1000);
  rootEl.fire('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 120, clientY: 110, target: handle });
  setNow(1050);
  rootEl.fire('pointermove', { pointerType: 'touch', pointerId: 1, clientX: 122, clientY: 220, target: handle });
  assert.match(panel.style.transform, /translate3d\(0,110\.0px,0\)/);
  setNow(1100);
  rootEl.fire('pointerup', { type: 'pointerup', pointerType: 'touch', pointerId: 1, clientX: 122, clientY: 220, target: handle });
  assert.equal(closed, 1);
  assert.equal(panel.style.transform, '');

  // 2. 下拉未達門檻則回彈，不關閉
  open = true;
  setNow(2000);
  rootEl.fire('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 120, clientY: 110, target: handle });
  setNow(2200);
  rootEl.fire('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 120, clientY: 160, target: handle });
  setNow(2400);
  rootEl.fire('pointerup', { type: 'pointerup', pointerType: 'touch', pointerId: 2, clientX: 120, clientY: 160, target: handle });
  assert.equal(closed, 1, '未達門檻不關閉');
  assert.match(panel.style.transition, /transform \.22s/);
  flushTimers();
  assert.equal(panel.style.transition, '');

  // 3. 內容區 scrollTop > 0 時不啟動下拉，保留內部捲動
  scroller.scrollTop = 40;
  const bodyTarget = { parent: panel, closest: () => null };
  setNow(3000);
  rootEl.fire('pointerdown', { pointerType: 'touch', pointerId: 3, clientX: 120, clientY: 150, target: bodyTarget });
  setNow(3050);
  rootEl.fire('pointermove', { pointerType: 'touch', pointerId: 3, clientX: 120, clientY: 280, target: bodyTarget });
  rootEl.fire('pointerup', { type: 'pointerup', pointerType: 'touch', pointerId: 3, clientX: 120, clientY: 280, target: bodyTarget });
  assert.equal(closed, 1, '內容未捲回頂端時不可攔截為關閉');

  // 4. 滑鼠事件與 pointercancel 不觸發關閉
  scroller.scrollTop = 0;
  rootEl.fire('pointerdown', { pointerType: 'mouse', pointerId: 4, clientX: 120, clientY: 110, target: handle });
  rootEl.fire('pointermove', { pointerType: 'mouse', pointerId: 4, clientX: 120, clientY: 260, target: handle });
  rootEl.fire('pointerup', { type: 'pointerup', pointerType: 'mouse', pointerId: 4, clientX: 120, clientY: 260, target: handle });
  assert.equal(closed, 1);

  setNow(4000);
  rootEl.fire('pointerdown', { pointerType: 'touch', pointerId: 5, clientX: 120, clientY: 110, target: handle });
  setNow(4030);
  rootEl.fire('pointermove', { pointerType: 'touch', pointerId: 5, clientX: 120, clientY: 260, target: handle });
  rootEl.fire('pointercancel', { type: 'pointercancel', pointerType: 'touch', pointerId: 5, clientX: 120, clientY: 260, target: handle });
  assert.equal(closed, 1, 'pointercancel 應回彈而非關閉');

  // 5. prefers-reduced-motion 下不做位移與彈簧動畫，但超過門檻仍可關閉
  const rm = loadGestureHelpers({ reducedMotion: true });
  const rRoot = mkNode(0, 100), rHandle = mkNode(0, 100), rPanel = mkNode(0, 140);
  let rClosed = 0;
  rm.g.attachPullDownClose({ root: rRoot, handle: rHandle, panel: rPanel, scroller: rPanel, isOpen: () => true, onClose: () => { rClosed++; } });
  rm.setNow(5000);
  rRoot.fire('pointerdown', { pointerType: 'touch', pointerId: 6, clientX: 100, clientY: 110, target: rHandle });
  rm.setNow(5040);
  rRoot.fire('pointermove', { pointerType: 'touch', pointerId: 6, clientX: 100, clientY: 220, target: rHandle });
  assert.equal(rPanel.style.transform || '', '', 'reduced-motion 下不寫位移 transform');
  rRoot.fire('pointerup', { type: 'pointerup', pointerType: 'touch', pointerId: 6, clientX: 100, clientY: 220, target: rHandle });
  assert.equal(rClosed, 1);
});

test('W28 樣式與程式接線：look-archive.css 尾端區塊、橫列 overscroll、按壓縮放、輕震與陀螺儀共用', () => {
  const w28Start = archiveCss.indexOf('/* W28 手機互動 */');
  assert.ok(w28Start > 0, 'look-archive.css 末尾有 /* W28 手機互動 */ 區塊');
  const w28 = archiveCss.slice(w28Start);
  assert.match(w28, /overscroll-behavior-x:contain/);
  assert.match(w28, /scroll-snap-align:start/);
  assert.match(w28, /@media \(hover:none\)[\s\S]*transform:scale\(\.97\)/);
  assert.match(w28, /@media \(prefers-reduced-motion:reduce\)[\s\S]*transform:none!important/);
  assert.match(w28, /#sideNav \.side-head\{[\s\S]*touch-action:none/);
  assert.match(w28, /\.more-tools\[open\]>summary\{[\s\S]*touch-action:pan-x/);
  assert.doesNotMatch(w28, /#F4B860|#EFC57E/i, '不使用已退場的舊暖黃色');

  assert.match(fxSrc, /navigator\?\.vibrate === 'function'\) navigator\.vibrate\(10\)/);
  assert.match(fxSrc, /window\.CardScopeEffects = \{ motionOK, buzz, pageTurn, gyroStart, gyroStop, prepZoomTilt, stopZoomTilt \}/);
  assert.match(uiSrc, /class="card-zoom-nav"/);
  assert.match(uiSrc, /event\.key==='ArrowLeft'\|\|event\.key==='ArrowRight'/);
  assert.match(uiSrc, /attachPullDownClose\(\{root:more,handle:moreSum,panel:moreBody,scroller:moreBody/);
  assert.match(sideSrc, /CardScopeMobileGestures\?\.attachPullDownClose\?\./);
  assert.match(railsSrc, /listForCard/);
});

test('home-rails listForCard：回傳所屬橫列的卡片陣列供放大層左右換卡', async () => {
  const panels = { hot: { innerHTML: '', hidden: false }, trending: { innerHTML: '', hidden: false } };
  const handlers = {};
  const section = { addEventListener: (type, fn) => { handlers[type] = fn; }, after() {} };
  const doc = {
    body: { dataset: { view: 'landing' } },
    getElementById: id => id === 'homeRails' ? section : id === 'railsPanel-hot' ? panels.hot : id === 'railsPanel-trending' ? panels.trending : null
  };
  const hotData = Array.from({ length: 6 }, (_, i) => ({ cardId: `hot-${i + 1}`, game: 'pokemon', name: `熱門 ${i + 1}`, imageUrl: `/h${i + 1}.png` }));
  const prizeData = Array.from({ length: 6 }, (_, i) => ({ cardId: `prize-${i + 1}`, game: 'onepiece', name: `大獎 ${i + 1}`, imageUrl: `/p${i + 1}.png` }));
  const ctx = vm.createContext({
    window: {},
    document: doc,
    location: { search: '' },
    URLSearchParams,
    infoTip: () => '',
    priceMoversShared: { image: () => '', rgbLetter: () => '' },
    fetch: async url => ({
      ok: true,
      status: 200,
      json: async () => url === '/api/hot-cards'
        ? { data: hotData, meta: {} }
        : { pinned: [], games: [{ game: 'onepiece', seriesName: 'OP-17', region: 'JP', data: prizeData }], meta: {} }
    })
  });
  ctx.window = ctx;
  vm.runInContext(railsSrc, ctx);
  await new Promise(resolve => setTimeout(resolve, 20));

  const hotList = ctx.homeRails.listForCard('hot-2');
  assert.equal(hotList.length, 6);
  assert.equal(hotList[0].cardId, 'hot-1');
  const prizeList = ctx.homeRails.listForCard('prize-4');
  assert.equal(prizeList.length, 6);
  assert.equal(prizeList[3].cardId, 'prize-4');
  assert.equal(ctx.homeRails.listForCard('not-found'), null);
  // 詳細頁的上一張／下一張只認使用者點過的那一排（分享連結進來就沒有）
  assert.equal(ctx.homeRails.listForCard('prize-4', true), null);
  const link = { dataset: { arg: 'prize-4' }, closest: selector => selector === '#railsPanel-hot' || selector === '#railsPanel-movers' || selector === '#railsPanel-binder' ? null : link };
  handlers.click({ target: { closest: selector => selector === '[data-do="openCard"][data-arg]' ? link : null } });
  assert.deepEqual(Array.from(ctx.homeRails.listForCard('prize-4', true), row => row.cardId), prizeData.map(row => row.cardId));
  assert.equal(ctx.homeRails.listForCard('hot-2', true), null, '不在點過的那一排');
});

