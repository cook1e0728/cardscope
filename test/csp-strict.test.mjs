import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';

import { importTestServer } from './helpers/test-server.mjs';

// Strict script CSP: no 'unsafe-inline' in script-src, no inline event-handler attributes anywhere, inline <script> blocks allowed by SHA-256 only.
const root = new URL('../', import.meta.url);
async function withServer(run) {
  const started = await importTestServer('csp-strict', { env: { SUPABASE_URL: undefined, SUPABASE_SERVICE_KEY: undefined } });
  try {
    return await run(started.baseUrl);
  } finally {
    await started.stop();
  }
}
const executableScripts = html => [...html.matchAll(/<script(?![^>]*\s(?:src|type)=)[^>]*>([\s\S]*?)<\/script>/g)].map(match => match[1]);
const hashOf = code => `'sha256-${createHash('sha256').update(code).digest('base64')}'`;

test('index.html 只用 LF 換行：瀏覽器算內嵌腳本雜湊前會把 CRLF 換成 LF，混進一行就整段被 CSP 擋掉', async () => {
  assert.equal((await readFile(new URL('index.html', root), 'utf8')).includes('\r'), false);
});

test('every served page: script-src has no unsafe-inline, script-src-attr is none, and each executable inline script is allowed by its hash', async () => {
  await withServer(async base => {
    for (const path of ['/', '/index.html', '/?game=pokemon', '/?game=dragonball-fw&view=about', '/?game=pokemon&card=no-such-card', '/?game=pokemon&series=no-such-series', '/no-such-page']) {
      const response = await fetch(base + path), csp = response.headers.get('content-security-policy'), body = await response.text();
      const directive = name => csp.split(';').map(part => part.trim()).find(part => part.startsWith(name + ' ')) ?? '';
      assert.doesNotMatch(directive('script-src'), /unsafe-inline|unsafe-eval|nonce-/, path);
      assert.equal(directive('script-src-attr'), "script-src-attr 'none'", path);
      assert.doesNotMatch(csp, /script-src[^;]*unsafe-inline/, path);
      assert.match(directive('script-src'), /^script-src 'self'/, path);
      for (const code of executableScripts(body)) assert.ok(directive('script-src').includes(hashOf(code)), `${path}: inline script ${code.slice(0, 40)} is not in script-src`);
      if (path !== '/no-such-page') assert.ok(executableScripts(body).length >= 3, path);
      else assert.equal(executableScripts(body).length, 0, 'the 404 page has no script');
      // JSON-LD is a data block: it is not executed and is not governed by script-src, so it is not hashed.
      assert.ok(!directive('script-src').includes(hashOf('{')), path);
    }
    // the hashes come from the file itself: editing index.html changes them, nothing to keep in sync by hand
    const csp = (await fetch(base + '/')).headers.get('content-security-policy'), html = await readFile(new URL('index.html', root), 'utf8');
    assert.equal(executableScripts(html).length, (csp.match(/'sha256-/g) || []).length);
    // the other directives are unchanged
    assert.match(csp, /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/);
    assert.match(csp, /img-src [^;]*https:\/\/www\.dbs-cardgame\.com/);
    assert.match(csp, /img-src [^;]*https:\/\/www\.unionarena-tcg\.com/, 'UNION ARENA card images are hotlinked from the official site');
    assert.match(csp, /frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'$/);
  });
});

test('no served source has an inline event-handler attribute, a javascript: URL, eval or a string timer', async () => {
  const files = ['index.html', 'sw.js', 'server.mjs', 'providers/seo.mjs', ...(await readdir(root)).filter(name => /^[a-z0-9-]+\.(?:js|html)$/.test(name))];
  for (const file of new Set(files)) {
    const text = await readFile(new URL(file, root), 'utf8');
    assert.doesNotMatch(text, /[\s"'`]on[a-z]+\s*=\s*\\?["']/, `${file}: inline event-handler attribute (use data-do / data-img-error, see ui-actions.js)`);
    assert.doesNotMatch(text, /javascript:/i, `${file}: javascript: URL`);
    assert.doesNotMatch(text, /\beval\s*\(|new Function\s*\(|set(?:Timeout|Interval)\(\s*['"`]/, `${file}: string-evaluated code`);
  }
});

// A tiny DOM stand-in: addEventListener records the listeners, and `dispatch` runs them the way a capture/bubble listener on document would.
function fakeDocument() {
  const listeners = [];
  return { listeners, querySelectorAll: () => [], addEventListener: (type, fn, capture) => listeners.push({ type, fn, capture: Boolean(capture) }), dispatch: (type, event) => listeners.filter(l => l.type === type).forEach(l => l.fn(event)) };
}

test('loadWhenNear: 快捲到才換上真正的圖片網址，每張只換一次；沒有 IntersectionObserver 就直接載', async () => {
  const source = await readFile(new URL('ui-actions.js', root), 'utf8');
  const image = src => ({ dataset: { src }, src: '', getAttribute: name => ({ width: '220', height: '307' })[name], removeAttribute(name) { if (name === 'data-src') delete this.dataset.src; } });
  const load = Observer => { const window = {}; vm.runInContext(source, vm.createContext({ document: fakeDocument(), window, ...(Observer ? { IntersectionObserver: Observer } : {}) })); return window.loadWhenNear; };
  let seen;
  class Observer { constructor(fn, options) { this.fn = fn; this.options = options; this.targets = new Set(); seen = this; } observe(x) { this.targets.add(x); } unobserve(x) { this.targets.delete(x); } }
  const near = image('https://x/near.png'), far = image('https://x/far.png');
  load(Observer)({ querySelectorAll: () => [near, far] }, '0px');
  assert.equal(seen.options.rootMargin, '0px'); assert.match(near.src, /^data:image\/svg\+xml,.*viewBox='0 0 220 307'/, '同比例佔位，版面不跳動');
  seen.fn([{ target: near, isIntersecting: true }, { target: far, isIntersecting: false }]);
  assert.equal(near.src, 'https://x/near.png'); assert.equal(near.dataset.src, undefined); assert.match(far.src, /^data:/); assert.deepEqual([...seen.targets], [far]);
  const again = image('https://x/near.png'), next = load(Observer); next({ querySelectorAll: () => [again] }); seen.fn([{ target: again, isIntersecting: true }]);
  const repaint = image('https://x/near.png'); next({ querySelectorAll: () => [repaint] }); assert.equal(repaint.src, 'https://x/near.png', '載過的圖重畫時直接換上，不閃');
  const old = image('https://x/old.png'); load(null)({ querySelectorAll: () => [old] }); assert.equal(old.src, 'https://x/old.png');
  assert.doesNotThrow(() => load(Observer)(null));
});

test('ui-actions.js: data-do clicks reach the current window function; unknown actions and non-functions are ignored; image errors are handled in the capture phase', async () => {
  const document = fakeDocument(), calls = [], timers = [], window = { choose: id => calls.push(['choose', id]), openCard: id => calls.push(['openCard', id]), openProduct: id => calls.push(['openProduct', id]), chooseProductCategory: id => calls.push(['cat', id]), alert: () => calls.push(['BAD']) };
  vm.runInContext(await readFile(new URL('ui-actions.js', root), 'utf8'), vm.createContext({ document, window, setTimeout: (fn, ms) => timers.push([fn, ms]), Object }));
  const click = (action, arg) => document.dispatch('click', { target: { closest: selector => selector === '[data-do]' ? { dataset: { do: action, arg } } : null } });
  click('choose', 'pokemon'); click('openCard', 'a:b'); click('openProduct', 'p1'); click('chooseProductCategory', 'box');
  click('alert', 'x'); click('constructor', 'x'); click('missingFn', 'x');
  document.dispatch('click', { target: { closest: () => null } });
  assert.deepEqual(calls, [['choose', 'pokemon'], ['openCard', 'a:b'], ['openProduct', 'p1'], ['cat', 'box']]);
  window.choose = id => calls.push(['wrapped', id]); click('choose', 'x');
  assert.deepEqual(calls.at(-1), ['wrapped', 'x'], 'looked up at click time, so the navigation-state wrapper runs');
  assert.ok(document.listeners.filter(l => l.type === 'error').every(l => l.capture), 'error does not bubble: needs capture');

  const fail = img => document.dispatch('error', { target: img });
  let removed = 0;
  const remove = { dataset: { imgError: 'remove' }, remove: () => removed++ };
  fail(remove); assert.equal(removed, 1);
  const display = { dataset: { imgError: 'swap-display' }, style: {}, nextElementSibling: { style: {} } };
  fail(display); assert.deepEqual([display.style.display, display.nextElementSibling.style.display], ['none', 'grid']);
  const hidden = { dataset: { imgError: 'swap-hidden' }, nextElementSibling: { hidden: true } };
  fail(hidden); assert.deepEqual([hidden.hidden, hidden.nextElementSibling.hidden], [true, false]);
  // series tiles: retry once after 1.5 s with retry=1, then become the code tile
  const classes = new Set(), tile = { dataset: { imgError: 'retry-type' }, src: 'https://x/a.png', parentElement: { classList: { add: name => classes.add(name) } }, remove: () => { tile.gone = true; } };
  fail(tile); assert.deepEqual([tile.dataset.retried, timers.length, timers[0][1], tile.gone], ['1', 1, 1500, undefined]);
  timers[0][0](); assert.equal(tile.src, 'https://x/a.png?retry=1');
  fail(tile); assert.deepEqual([classes.has('is-type'), tile.gone, timers.length], [true, true, 1]);
  const withQuery = { dataset: { imgError: 'retry-type' }, src: 'https://x/api/images/a?url=u' }; fail(withQuery); timers.at(-1)[0](); assert.equal(withQuery.src, 'https://x/api/images/a?url=u&retry=1');
  // images without a kind, window-level errors and unknown kinds do nothing
  assert.doesNotThrow(() => { fail({ dataset: {} }); fail({}); fail(undefined); fail({ dataset: { imgError: 'toString' } }); document.dispatch('error', {}); });
});

test('卡圖備援文字：有網址但載不到說來源暫時連不上，沒有網址的卡維持原句，五種語言都有翻譯', async () => {
  const ui = await readFile(new URL('ui-enhancements.js', root), 'utf8');
  const sandbox = vm.createContext({ t: k => k, e: String, displayImageUrl: url => url });
  vm.runInContext(ui.slice(ui.indexOf('function missingImageMarkup'), ui.indexOf('function cardGameId')) + ui.slice(ui.indexOf('function resilientImage'), ui.indexOf('function installViewToggle')), sandbox);
  const none = '這張卡尚未收錄可公開顯示的圖片', later = '圖片來源連不上，恢復後會再顯示';
  const note = (src, fallbacks = []) => sandbox.resilientImage(src, '測試卡', none, { fallbacks }).match(/<small>(.*?)<\/small>/)[1];
  assert.equal(note('/api/images/onepiece?url=a'), later);
  assert.equal(note('https://cardseektcg.com/api/images/yugioh/1.jpg'), later);
  assert.equal(note('', ['/api/images/onepiece?url=a']), later, '借用其他版本的代理圖');
  assert.equal(note(''), none);
  assert.equal(note('https://x/a.png'), later);
  assert.match(sandbox.resilientImage('https://x/a.png', '測試卡', none), /unified-image-fallback is-unavailable" hidden>/, '手機樣式靠這個類別顯示說明');
  assert.doesNotMatch(sandbox.resilientImage('', '測試卡', none), /is-unavailable/);
  assert.match(await readFile(new URL('look-v2.css', root), 'utf8'), /\.cards \.card:not\(\.card-list\) \.unified-image-fallback:not\(\.is-unavailable\) small\{display:none\}/);
  for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko']) assert.ok(JSON.parse(await readFile(new URL(`locales/${lang}.json`, root), 'utf8'))[later], lang);
});

test('card images: the first failure waits 1.5 s and retries with retry=1, then the fallbacks, then 圖片待補; a load clears the hidden state', async () => {
  const ui = await readFile(new URL('ui-enhancements.js', root), 'utf8'), start = ui.indexOf('function setDetailZoom'), end = ui.indexOf('function resilientImage');
  const document = fakeDocument(), timers = [], sandbox = vm.createContext({ document, setTimeout: (fn, ms) => timers.push([fn, ms]), JSON, t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k, e: value => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;'), displayImageUrl: url => url, missingImageMarkup: () => '<span>none</span>' });
  vm.runInContext(ui.slice(start, end), sandbox);
  vm.runInContext(ui.slice(end, ui.indexOf('function installViewToggle')), sandbox);
  const markup = vm.runInContext("resilientImage('https://asia.pokemon-card.com/tw/card-img/a.png','測試卡','待補',{fallbacks:['/jp.png','/jp2.png']})", sandbox);
  assert.doesNotMatch(markup, /\son[a-z]+=/);
  assert.match(markup, /data-img-error="card"/);
  assert.match(markup, /^<img /);
  assert.match(markup, /<span class="card-sample-watermark" aria-hidden="true" hidden>SAMPLE<\/span>/, 'SAMPLE watermark starts hidden until the card image finishes loading');
  const fail = img => document.dispatch('error', { target: img }), settle = img => document.dispatch('load', { target: img });
  const sample = { hidden: true };
  const img = { dataset: { imgError: 'card', fallbacks: JSON.stringify(['/jp.png', '/jp2.png']) }, src: 'https://asia.pokemon-card.com/tw/card-img/a.png', style: {}, hidden: false, nextElementSibling: { hidden: true }, parentElement: { querySelector: () => sample } };
  fail(img);
  assert.equal(img.dataset.retried, '1');
  assert.equal(img.src, 'https://asia.pokemon-card.com/tw/card-img/a.png', 'not swapped yet: it waits first');
  assert.deepEqual([timers.length, timers[0][1], img.style.visibility, sample.hidden], [1, 1500, 'hidden', true], 'SAMPLE watermark stays hidden during the 1.5 s retry delay');
  timers[0][0]();
  assert.equal(img.src, 'https://asia.pokemon-card.com/tw/card-img/a.png?retry=1');
  settle(img); assert.deepEqual([img.style.visibility, sample.hidden], ['', false], 'a successful load shows both the image and the SAMPLE watermark');
  fail(img); assert.deepEqual([img.src, sample.hidden], ['/jp.png', true], 'the retry failed too: fallback takes over and SAMPLE hides while loading'); assert.equal(timers.length, 1, 'no second retry');
  fail(img); assert.deepEqual([img.src, sample.hidden], ['/jp2.png', true]);
  fail(img); assert.deepEqual([img.hidden, img.nextElementSibling.hidden, sample.hidden], [true, false, true], 'everything failed: 圖片待補 is shown and the SAMPLE mark stays hidden');
  // A zero-width image load must never expose SAMPLE on a blank background
  const emptySample = { hidden: true };
  settle({ dataset: { imgError: 'card' }, style: {}, hidden: false, naturalWidth: 0, parentElement: { querySelector: () => emptySample } });
  assert.equal(emptySample.hidden, true);
  // Already-complete cached card images reveal SAMPLE immediately; broken/pending ones stay hidden
  const cachedSample = { hidden: true }, pendingSample = { hidden: true }, brokenSample = { hidden: true };
  sandbox.syncLoadedCardImages({
    querySelectorAll: () => [
      { complete: true, naturalWidth: 400, hidden: false, style: { visibility: 'hidden' }, parentElement: { querySelector: () => cachedSample } },
      { complete: false, naturalWidth: 0, hidden: false, style: {}, parentElement: { querySelector: () => pendingSample } },
      { complete: true, naturalWidth: 0, hidden: false, style: {}, parentElement: { querySelector: () => brokenSample } }
    ]
  });
  assert.deepEqual([cachedSample.hidden, pendingSample.hidden, brokenSample.hidden], [false, true, true]);
  const withQuery = { dataset: { imgError: 'card' }, src: 'https://x/api/images/other?url=a', style: {}, nextElementSibling: { hidden: true }, parentElement: { querySelector: () => null } };
  fail(withQuery); timers.at(-1)[0](); assert.equal(withQuery.src, 'https://x/api/images/other?url=a&retry=1');
  const proxyImg = { dataset: { imgError: 'card' }, src: 'https://x/api/images/onepiece?url=a', style: {}, hidden: false, nextElementSibling: { hidden: true }, parentElement: { querySelector: () => null } };
  const timersBeforeProxy = timers.length;
  fail(proxyImg);
  assert.equal(timers.length, timersBeforeProxy, '航海王代理網址不再排程 1.5 秒重試');
  assert.deepEqual([proxyImg.hidden, proxyImg.nextElementSibling.hidden], [true, false]);
  const other = { dataset: {}, style: { visibility: 'hidden' } }; settle(other); fail(other); assert.equal(other.style.visibility, 'hidden', 'other images are left alone');
});

test('卡片頁的卡圖載不到：不是按鈕、沒有放大說明；備用圖載到了再恢復', async () => {
  const ui = await readFile(new URL('ui-enhancements.js', root), 'utf8'), start = ui.indexOf('function setDetailZoom'), end = ui.indexOf('// 卡圖來源說明放在卡圖外');
  const document = fakeDocument(), timers = [], sandbox = vm.createContext({ document, setTimeout: fn => timers.push(fn), JSON });
  vm.runInContext(ui.slice(start, end), sandbox);
  const classes = new Set(['can-zoom']), attrs = { role: 'button' }, label = { hidden: false }, hint = { style: {} };
  const art = { dataset: { cardZoomSrc: 'https://x/a.png' }, tabIndex: 0, classList: { toggle: (n, on) => on ? classes.add(n) : classes.delete(n) }, setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; }, querySelector: () => label, closest: () => ({ querySelector: () => hint }) };
  const img = { dataset: { imgError: 'card', fallbacks: '["/b.png"]' }, src: 'https://x/a.png', style: {}, closest: () => art, nextElementSibling: { hidden: true }, parentElement: { querySelector: () => null } };
  const state = () => [classes.has('can-zoom'), attrs.role, art.tabIndex, label.hidden, hint.style.visibility];
  const off = [false, undefined, -1, true, 'hidden'];
  document.dispatch('error', { target: img }); assert.deepEqual(state(), off, '第一次失敗、還在等重試時就不能點');
  timers[0](); document.dispatch('error', { target: img }); assert.equal(img.src, '/b.png');
  document.dispatch('load', { target: img }); assert.deepEqual(state(), [true, 'button', 0, false, '']);
  document.dispatch('error', { target: img }); assert.deepEqual(state(), off);
  art.dataset = {}; document.dispatch('load', { target: img }); assert.deepEqual(state(), off, '沒有放大來源的卡圖不會變成按鈕');
});

test('卡片頁重試或備圖恢復後，放大檢視優先使用實際載入成功的網址，切卡／重繪不串圖', async () => {
  const ui = await readFile(new URL('ui-enhancements.js', root), 'utf8');
  const document = fakeDocument(), timers = [], sandbox = vm.createContext({ document, setTimeout: fn => timers.push(fn), JSON });
  vm.runInContext(
    ui.slice(ui.indexOf('function setDetailZoom'), ui.indexOf('// 卡圖來源說明放在卡圖外')) +
    ui.slice(ui.indexOf('function collectImageSources'), ui.indexOf('function providerHighResolutionSource')) +
    ui.slice(ui.indexOf('function cardZoomSourcesFromElement'), ui.indexOf('// 手機手勢純判斷')),
    sandbox
  );
  const makeArt = (sources, src) => {
    const classes = new Set(['can-zoom']), attrs = { role: 'button' }, label = { hidden: false }, hint = { style: {} };
    const img = { dataset: { imgError: 'card' }, src, currentSrc: src, style: {}, hidden: false, complete: false, naturalWidth: 0, nextElementSibling: { hidden: true }, parentElement: { querySelector: () => null } };
    const art = { dataset: { cardZoomSrc: sources[0], cardZoomSources: JSON.stringify(sources) }, tabIndex: 0, classList: { toggle: (n, on) => on ? classes.add(n) : classes.delete(n) }, setAttribute: (k, v) => { attrs[k] = v; }, removeAttribute: k => { delete attrs[k]; }, querySelector: sel => sel === 'img' ? img : label, closest: () => ({ querySelector: () => hint }) };
    img.closest = () => art;
    return { art, img };
  };

  const zoomSources = art => [...sandbox.cardZoomSourcesFromElement(art)];

  // 單一網址卡片：原網址失敗、?retry=1 恢復後，放大應優先使用重試成功網址並保留原清單退回
  const cardA = makeArt(['https://x/a.png'], 'https://x/a.png');
  document.dispatch('error', { target: cardA.img });
  assert.equal(cardA.art.dataset.cardZoomLoadedSrc, undefined);
  timers[0]();
  cardA.img.currentSrc = cardA.img.src;
  cardA.img.complete = true; cardA.img.naturalWidth = 400;
  document.dispatch('load', { target: cardA.img });
  assert.deepEqual(
    zoomSources(cardA.art),
    ['https://x/a.png?retry=1', 'https://x/a.png'],
    '重試成功後應優先以實際載入成功的網址放大，同時保留原始候選作退回'
  );

  // 切換到不同卡／版本（重繪新的 .detail-art）不殘留前一張卡的已恢復網址
  const cardB = makeArt(['https://x/b.png'], 'https://x/b.png');
  assert.deepEqual(
    zoomSources(cardB.art),
    ['https://x/b.png'],
    '切換卡片後不得串入前一張卡的重試網址'
  );

  // 備用圖恢復：應優先使用實際載入成功的備圖，並保留原清單退回；若後續又失敗則清除
  const cardC = makeArt(['https://x/c.png', 'https://x/c-sibling.png'], 'https://x/c.png');
  cardC.img.dataset.fallbacks = JSON.stringify(['https://x/c-sibling.png']);
  document.dispatch('error', { target: cardC.img });
  timers.at(-1)();
  document.dispatch('error', { target: cardC.img });
  cardC.img.currentSrc = cardC.img.src;
  cardC.img.complete = true; cardC.img.naturalWidth = 400;
  document.dispatch('load', { target: cardC.img });
  assert.deepEqual(
    zoomSources(cardC.art),
    ['https://x/c-sibling.png', 'https://x/c.png'],
    '備圖恢復後應優先使用備圖網址，並保留原始清單'
  );
  cardC.img.hidden = true; cardC.img.complete = false; cardC.img.naturalWidth = 0;
  document.dispatch('error', { target: cardC.img });
  assert.equal(cardC.art.dataset.cardZoomLoadedSrc, undefined);
  assert.deepEqual(zoomSources(cardC.art), ['https://x/c.png', 'https://x/c-sibling.png']);

  // 已直接完成載入的 <img>（尚未經 error/load 重設）也會被納入優先來源；但隱藏中的 <img> 不沿用舊載入網址
  const cardD = makeArt(['https://x/d.png'], 'https://x/d-loaded.png');
  cardD.img.currentSrc = 'https://x/d-loaded.png'; cardD.img.complete = true; cardD.img.naturalWidth = 300;
  assert.deepEqual(zoomSources(cardD.art), ['https://x/d-loaded.png', 'https://x/d.png']);
  cardD.art.dataset.cardZoomLoadedSrc = 'https://x/stale.png';
  cardD.img.hidden = true;
  assert.deepEqual(zoomSources(cardD.art), ['https://x/d.png']);
});

test('放大視窗關閉、重開或換卡後，舊圖的延遲 onload／onerror／計時器與 ResizeObserver 不得改動新視窗狀態', async () => {
  const ui = await readFile(new URL('ui-enhancements.js', root), 'utf8');
  const makeClassList = () => {
    const set = new Set();
    return {
      add: (...names) => names.forEach(n => set.add(n)),
      remove: (...names) => names.forEach(n => set.delete(n)),
      toggle: (n, force) => (force === undefined ? (set.has(n) ? (set.delete(n), false) : (set.add(n), true)) : (force ? (set.add(n), true) : (set.delete(n), false))),
      contains: n => set.has(n)
    };
  };
  const makeNode = (tag, extra = {}) => {
    const listeners = new Map();
    return {
      tagName: tag.toUpperCase(),
      isConnected: true,
      hidden: false,
      disabled: false,
      title: '',
      textContent: '',
      value: '',
      alt: '',
      src: '',
      complete: false,
      naturalWidth: 0,
      naturalHeight: 0,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      classList: makeClassList(),
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      removeAttribute(k) { delete this.attrs[k]; },
      addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
      dispatch(type, event = {}) { for (const fn of listeners.get(type) || []) fn(event); },
      focus() {},
      ...extra
    };
  };
  const makeZoomEl = () => {
    let nodes = null;
    const zoom = makeNode('div', {
      id: 'cardZoom',
      syncDialogFocus() {},
      contains(target) { return Boolean(nodes && nodes.all.has(target)); },
      querySelector(sel) {
        if (!nodes) return null;
        if (sel === '.card-zoom-viewport') return nodes.viewport;
        if (sel === '.card-zoom-canvas') return nodes.canvas;
        if (sel === '.card-zoom-media') return nodes.media;
        if (sel === '.card-zoom-image') return nodes.img;
        if (sel === '.card-zoom-fallback') return nodes.fallback;
        if (sel === '.card-sample-watermark') return nodes.sample;
        if (sel === '[data-zoom-label]') return nodes.label;
        if (sel === '[data-image-quality]') return nodes.quality;
        if (sel === '.card-zoom-close') return nodes.close;
        if (sel === '[data-zoom-count]') return nodes.count;
        return null;
      },
      querySelectorAll(sel) {
        if (!nodes) return [];
        if (sel === '[data-zoom-preset]') return nodes.presets;
        if (sel === '[data-zoom-step]') return nodes.steps;
        return [];
      }
    });
    Object.defineProperty(zoom, 'innerHTML', {
      get() { return ''; },
      set(html) {
        if (nodes) for (const node of nodes.all) node.isConnected = false;
        const viewport = makeNode('div', { clientWidth: 400, clientHeight: 560, getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 560 }) });
        const canvas = makeNode('div', { clientWidth: 400, clientHeight: 560 });
        const media = makeNode('div', { clientWidth: 400, clientHeight: 560, offsetWidth: 400, append(el) { nodes.all.add(el); el.isConnected = true; } });
        const img = makeNode('img');
        const fallback = makeNode('span', { hidden: true });
        const sample = html.includes('card-sample-watermark-zoom') ? makeNode('span') : null;
        const label = makeNode('output');
        const quality = makeNode('span');
        const close = makeNode('button');
        const count = html.includes('data-zoom-count') ? makeNode('span') : null;
        const presets = ['fit', '1', '2', '4'].map(p => makeNode('button', { dataset: { zoomPreset: p } }));
        const steps = html.includes('data-zoom-step') ? ['-1', '1'].map(s => makeNode('button', { dataset: { zoomStep: s } })) : [];
        const all = new Set([viewport, canvas, media, img, fallback, label, quality, close, ...presets, ...steps]);
        if (sample) all.add(sample);
        if (count) all.add(count);
        const wireReplace = target => {
          target.replaceWith = next => {
            target.isConnected = false;
            all.delete(target);
            next.isConnected = true;
            all.add(next);
            nodes.img = next;
            wireReplace(next);
          };
        };
        wireReplace(img);
        nodes = { viewport, canvas, media, img, fallback, sample, label, quality, close, count, presets, steps, all };
      }
    });
    return zoom;
  };

  const zoom = makeZoomEl();
  const observers = [];
  const timers = new Map();
  let nextTimerId = 1;
  let allowMotion = false;
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; this.disconnected = false; observers.push(this); }
    observe() {}
    disconnect() { this.disconnected = true; }
  }
  const document = {
    body: { classList: makeClassList(), append() {} },
    createElement: tag => makeNode(tag)
  };
  const sandbox = vm.createContext({
    document,
    window: { innerWidth: 900, innerHeight: 700, CardScopeEffects: { stopZoomTilt() {}, prepZoomTilt() {} } },
    ResizeObserver: FakeResizeObserver,
    $: id => (id === 'cardZoom' ? zoom : null),
    t: (key, vars) => (vars ? String(key).replace(/\{(\w+)\}/g, (_, k) => String(vars[k])) : key),
    e: v => String(v ?? ''),
    rn: r => r,
    setZoomModalInert() {},
    announceLive() {},
    triggerLightBuzz() {},
    mobileMotionAllowed: () => allowMotion,
    zoomItemFromCard: card => card,
    setTimeout: fn => { const id = nextTimerId++; timers.set(id, fn); return id; },
    clearTimeout: id => { timers.delete(id); }
  });
  vm.runInContext(
    ui.slice(ui.indexOf('function collectImageSources'), ui.indexOf('function providerHighResolutionSource')) +
    ui.slice(ui.indexOf('function wrapCardIndex'), ui.indexOf('function decideDragAxis')) +
    ui.slice(ui.indexOf('let cardZoomSession=0;'), ui.indexOf('function activateDetailInteractions')),
    sandbox
  );

  // 1. 舊放大視窗（100x140 延遲中）按關閉後，開啟新放大視窗（4000x5600），再觸發舊圖 onload 與 onerror
  sandbox.openCardZoom(['https://x/small-retry.svg?retry=1', 'https://x/small-backup.svg'], 'SmallCard');
  const firstImg = zoom.querySelector('.card-zoom-image');
  const firstFallback = zoom.querySelector('.card-zoom-fallback');
  const firstObserver = observers.at(-1);
  const staleOnload = firstImg.onload;
  const staleOnerror = firstImg.onerror;
  assert.equal(typeof staleOnload, 'function');
  assert.equal(typeof staleOnerror, 'function');

  sandbox.closeCardZoom();
  assert.equal(firstObserver.disconnected, true, '關閉放大視窗應中斷 ResizeObserver');
  assert.equal(firstImg.onload, null, '關閉放大視窗應移除舊圖 onload');
  assert.equal(firstImg.onerror, null, '關閉放大視窗應移除舊圖 onerror');

  // 關閉期間舊圖失敗不應觸發備圖重試或顯示錯誤佔位
  staleOnerror();
  assert.equal(firstImg.src, 'https://x/small-retry.svg?retry=1');
  assert.equal(firstFallback.hidden, true);

  // 開啟新的高解析放大視窗（4000x5600）並載入完成
  sandbox.openCardZoom(['https://x/highres.svg'], 'HighResCard');
  const secondImg = zoom.querySelector('.card-zoom-image');
  const secondFallback = zoom.querySelector('.card-zoom-fallback');
  const secondQuality = zoom.querySelector('[data-image-quality]');
  const preset2 = zoom.querySelectorAll('[data-zoom-preset]').find(b => b.dataset.zoomPreset === '2');
  const preset4 = zoom.querySelectorAll('[data-zoom-preset]').find(b => b.dataset.zoomPreset === '4');
  secondImg.naturalWidth = 4000; secondImg.naturalHeight = 5600; secondImg.complete = true;
  secondImg.onload();
  assert.equal(preset2.disabled, false, '高解析新視窗 200% 按鈕應可用');
  assert.equal(preset4.disabled, false, '高解析新視窗 400% 按鈕應可用');
  assert.match(secondQuality.textContent, /4000×5600/);

  // 舊小圖（100x140）此時抵達並執行已保留的 onload／onerror／ResizeObserver 回呼
  firstImg.naturalWidth = 100; firstImg.naturalHeight = 140; firstImg.complete = true;
  staleOnload();
  staleOnerror();
  firstObserver.cb();
  assert.equal(preset2.disabled, false, '舊圖延遲 onload 不得停用新視窗 200% 按鈕');
  assert.equal(preset2.title, '', '舊圖延遲 onload 不得覆寫新視窗按鈕提示');
  assert.equal(preset4.disabled, false, '舊圖延遲 onload 不得停用新視窗 400% 按鈕');
  assert.match(secondQuality.textContent, /4000×5600/, '舊圖延遲 onload 不得覆寫新視窗解析度資訊');
  assert.equal(secondImg.hidden, false, '舊圖延遲 onerror 不得隱藏新視窗圖片');
  assert.equal(secondFallback.hidden, true, '舊圖延遲 onerror 不得顯示新視窗錯誤佔位');

  // 2. 放大層清單內換卡（stepCard -> loadZoomItem）：舊卡延遲 onload／onerror 不得覆蓋新卡縮放按鈕與圖片，且當前卡的備圖退回仍正常運作
  sandbox.openCardZoom(['https://x/card-a-small.svg'], 'CardA', {
    list: {
      index: 0,
      items: [
        { alt: 'CardA', sources: ['https://x/card-a-small.svg'] },
        { alt: 'CardB', sources: ['https://x/card-b-bad.svg', 'https://x/card-b-highres.svg'] }
      ]
    }
  });
  const cardAImg = zoom.querySelector('.card-zoom-image');
  const cardAOnload = cardAImg.onload;
  const cardAOnerror = cardAImg.onerror;
  const nextBtn = zoom.querySelectorAll('[data-zoom-step]').find(b => b.dataset.zoomStep === '1');
  nextBtn.dispatch('click');

  const cardBImg = zoom.querySelector('.card-zoom-image');
  assert.notEqual(cardBImg, cardAImg, '換卡時應替換為新的 <img> 節點');
  assert.equal(cardAImg.isConnected, false);
  assert.equal(cardAImg.onload, null);
  assert.equal(cardAImg.onerror, null);
  assert.equal(cardBImg.src, 'https://x/card-b-bad.svg');

  // CardB 第一來源失敗，退回第二高解析來源並成功載入
  cardBImg.onerror();
  assert.equal(cardBImg.src, 'https://x/card-b-highres.svg', '當前有效放大請求的備圖退回鏈應維持正常');
  cardBImg.naturalWidth = 4000; cardBImg.naturalHeight = 5600; cardBImg.complete = true;
  cardBImg.onload();
  const listPreset2 = zoom.querySelectorAll('[data-zoom-preset]').find(b => b.dataset.zoomPreset === '2');
  assert.equal(listPreset2.disabled, false);

  // 舊卡 A 延遲載入 100x140 或失敗時，不得改動 CardB 的 200% 按鈕與畫面
  cardAImg.naturalWidth = 100; cardAImg.naturalHeight = 140; cardAImg.complete = true;
  cardAOnload();
  cardAOnerror();
  assert.equal(listPreset2.disabled, false, '換卡後舊圖延遲 onload 不得停用新卡 200% 按鈕');
  assert.equal(zoom.querySelector('.card-zoom-fallback').hidden, true);
  assert.equal(cardBImg.hidden, false);

  // 3. 動態換卡（140ms timer）期間關閉並重開另一張卡，舊計時器不得影響新視窗
  allowMotion = true;
  nextBtn.dispatch('click');
  const pendingStepTimers = [...timers.values()];
  assert.ok(pendingStepTimers.length > 0, '啟用動態時換卡應排程過場計時器');
  sandbox.closeCardZoom();
  assert.equal(timers.size, 0, '關閉放大視窗應清除尚未執行的換卡計時器');
  sandbox.openCardZoom(['https://x/fresh.svg'], 'FreshCard');
  const freshImg = zoom.querySelector('.card-zoom-image');
  freshImg.naturalWidth = 4000; freshImg.naturalHeight = 5600; freshImg.complete = true;
  freshImg.onload();
  for (const fn of pendingStepTimers) fn();
  assert.equal(zoom.querySelector('.card-zoom-image'), freshImg, '舊換卡計時器即使觸發也不得替換新視窗圖片');
  assert.equal(zoom.querySelectorAll('[data-zoom-preset]').find(b => b.dataset.zoomPreset === '2').disabled, false);
});

test('手機詳細頁卡圖載不到：套用緊湊內距、卡名最多兩行與 12px 說明，避免矮手機孤立逗號與裁字', async () => {
  const css = await readFile(new URL('look-v2.css', root), 'utf8');
  const mediaStart = css.indexOf('@media (max-width:760px){\n  /* 手機首頁底色改用 --v2-page');
  assert.ok(mediaStart >= 0, '應找到 @media (max-width:760px) 手機收斂區塊');
  const mediaBlock = css.slice(mediaStart, css.indexOf('\n}\n', mediaStart) + 3);
  assert.match(mediaBlock, /html\.look-clean body\[data-view\] #detail \.detail-art \.unified-image-fallback\.is-unavailable\{padding:8px\}/);
  assert.match(mediaBlock, /html\.look-clean body\[data-view\] #detail \.detail-art \.unified-image-fallback\.is-unavailable b\{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere\}/);
  assert.match(mediaBlock, /html\.look-clean body\[data-view\] #detail \.detail-art \.unified-image-fallback\.is-unavailable small\{font-size:12px;line-height:1\.35\}/);
});

test('the Yuyu-tei buyback lookup passes the card number literally (the old backslash escaping never matched numbers with . _ %)', async () => {
  const server = await readFile(new URL('server.mjs', root), 'utf8'), body = server.slice(server.indexOf('async function yuyuteiMarket'), server.indexOf('\n', server.indexOf('async function yuyuteiMarket')));
  assert.match(body, /card_number:`eq\.\$\{card\.officialCardNumber\}`/);
  assert.doesNotMatch(body, /esc\(|replace\(\/\[\\\\/);
});
