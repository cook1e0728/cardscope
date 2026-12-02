import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const [showcaseSrc, dialogSrc] = await Promise.all([
  readFile(new URL('../look-showcase.js', import.meta.url), 'utf8'),
  readFile(new URL('../dialog-focus.js', import.meta.url), 'utf8')
]);

function setupTour({withDialogFocus = true} = {}) {
  const keyListeners = [], created = [], storage = new Map();
  let mainFocusCalls = 0, replayFocusCalls = 0, inertAtReplayFocus = null;
  const rect = () => ({left: 10, top: 10, right: 110, bottom: 50, width: 100, height: 40});
  const makeNode = (tag, opts = {}) => {
    const classes = new Set(), attrs = {}, children = [];
    const node = {
      tag, className: '', textContent: '', dataset: {}, style: {setProperty(){}},
      isConnected: true, offsetWidth: 200, offsetHeight: 120, children,
      classList: {
        add: (...cs) => cs.forEach(c => classes.add(c)),
        remove: (...cs) => cs.forEach(c => classes.delete(c)),
        toggle: (c, on) => on ? classes.add(c) : classes.delete(c),
        contains: c => classes.has(c)
      },
      setAttribute(k, v) { attrs[k] = v; },
      removeAttribute(k) { delete attrs[k]; },
      getAttribute(k) { return attrs[k]; },
      append(...items) { items.forEach(x => { if (x && typeof x === 'object') { x.parentElement = node; children.push(x); } }); },
      remove() { node.isConnected = false; },
      getClientRects: () => [rect()],
      getBoundingClientRect: rect,
      scrollIntoView() {},
      addEventListener() {},
      querySelector: () => null,
      querySelectorAll: () => [],
      focus() { opts.onFocus?.(); doc.activeElement = node; },
      attrs
    };
    return node;
  };
  const body = makeNode('body');
  body.dataset.view = 'landing';
  const main = makeNode('main', {onFocus: () => { mainFocusCalls++; }});
  main.inert = false;
  const replayBtn = makeNode('button', {onFocus: () => { replayFocusCalls++; inertAtReplayFocus = main.inert; }});
  const target = makeNode('div');
  const doc = {
    readyState: 'complete',
    documentElement: makeNode('html'),
    body,
    activeElement: body,
    createElement(tag) { const n = makeNode(tag); created.push(n); return n; },
    createElementNS(_ns, tag) { return makeNode(tag); },
    getElementById: id => id === 'main' ? main : null,
    querySelector: sel => sel === '#main' ? main : null,
    querySelectorAll: sel => sel === '[data-nav]' || sel === '[data-nav="search"],[data-nav="browse"]' ? [] : [target],
    addEventListener(type, fn) { if (type === 'keydown') keyListeners.push(fn); },
    removeEventListener(type, fn) { const idx = keyListeners.indexOf(fn); if (idx >= 0) keyListeners.splice(idx, 1); }
  };
  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    location: {origin: 'https://cardseektcg.com', search: ''},
    matchMedia: () => ({matches: false, addEventListener(){}}),
    localStorage: {getItem: k => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v)},
    MutationObserver: class { observe(){} disconnect(){} },
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    addEventListener() {},
    removeEventListener() {},
    setTimeout: () => 1,
    clearTimeout() {}
  };
  win.window = win;
  const ctx = vm.createContext(win);
  if (withDialogFocus) vm.runInContext(dialogSrc, ctx);
  vm.runInContext(showcaseSrc, ctx);
  const pressEscape = () => {
    const ev = {key: 'Escape', defaultPrevented: false, preventDefault(){ this.defaultPrevented = true; }, stopPropagation(){}};
    [...keyListeners].forEach(fn => fn(ev));
    return ev;
  };
  return {win, doc, main, body, replayBtn, pressEscape, getMainFocusCalls: () => mainFocusCalls, getReplayFocusCalls: () => replayFocusCalls, getInertAtReplayFocus: () => inertAtReplayFocus};
}

test('cs1-tour 開啟時將 #main 設為 inert，按 Escape 關閉時移除；自動啟動關閉後不把焦點移到 #main', () => {
  const t = setupTour();
  t.doc.activeElement = t.body;
  t.win.csPreview1.startTour();
  assert.equal(t.main.inert, true, '導覽開啟時背景主內容設為 inert');
  assert.equal(t.main.attrs.inert, '');
  t.pressEscape();
  assert.equal(t.main.inert, false, '導覽關閉後移除 #main 的 inert');
  assert.equal('inert' in t.main.attrs, false);
  assert.equal(t.getMainFocusCalls(), 0, '沒有開啟按鈕時不把焦點放到 #main，以免下一次 Tab 跳過略過連結');
});

test('由開啟導覽按鈕啟動 cs1-tour 後按 Escape 關閉，先解除 inert 再把焦點還給開啟按鈕', () => {
  const t = setupTour();
  t.replayBtn.focus();
  t.win.csPreview1.startTour(t.replayBtn);
  assert.equal(t.main.inert, true);
  t.pressEscape();
  assert.equal(t.main.inert, false);
  assert.equal(t.getInertAtReplayFocus(), false, '還原焦點前 #main 已解除 inert');
  assert.equal(t.getReplayFocusCalls(), 2, '開啟前聚焦一次、關閉後焦點回到開啟按鈕');
  assert.equal(t.doc.activeElement, t.replayBtn);
  assert.equal(t.getMainFocusCalls(), 0);
});
