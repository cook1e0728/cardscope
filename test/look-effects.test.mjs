import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// look-effects.js／.css：互動動效的守門測試（不跑瀏覽器，只檢查三道閘門、功能偵測與安全限制是否還在）。
const js = readFileSync(new URL('../look-effects.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../look-effects.css', import.meta.url), 'utf8');

test('motion gates: reduced-motion, pause switch and hover+fine pointer are all honoured', () => {
  assert.match(js, /prefers-reduced-motion: reduce/);
  assert.match(js, /data-cs-paused/);
  assert.match(js, /hover: hover\) and \(pointer: fine/);
  assert.match(css, /prefers-reduced-motion:no-preference/);
  assert.match(css, /\(hover:hover\) and \(pointer:fine\)/);
  assert.match(css, /:not\(\[data-cs-paused\]\)/);
  assert.match(css, /html\[data-cs-paused\] \.fx-tilt-btn/);
});

test('hidden reveal state only exists after JS adds .fx-pre, never by default', () => {
  const rules = [...css.matchAll(/([^{}@]+)\{[^{}]*opacity:0[^{}]*\}/g)].map(match => match[1]);
  assert.ok(rules.length > 0);
  for (const selector of rules) assert.match(selector, /\.fx-pre|\.fx-holo-layer::|\s\.card-peek$/, `opacity:0 only on .fx-pre, the decorative holo pseudo layers or the on-demand hover peek: ${selector.trim()}`);
  assert.match(js, /typeof IntersectionObserver === 'function'/);
});

test('card-open transition feature-detects startViewTransition and falls back to the plain open', () => {
  assert.match(js, /typeof doc\.startViewTransition !== 'function'/);
  assert.match(js, /return original\.apply\(this, args\)/);
  assert.match(js, /skipTransition/);
  assert.match(css, /::view-transition-group\(fx-card\)/);
});

test('DeviceOrientationEvent.requestPermission is only called inside the button click handler', () => {
  const calls = [...js.matchAll(/DeviceOrientationEvent\.requestPermission\(/g)];
  assert.equal(calls.length, 1);
  const clickStart = js.indexOf("button.addEventListener('click'"), at = calls[0].index;
  assert.ok(clickStart > 0 && at > clickStart, 'the call sits after the click listener opens');
  assert.ok(!js.slice(clickStart, at).includes('\n    });\n'), 'and before that listener closes');
  assert.match(js, /MAX = 12/);
});

test('decorative layers are aria-hidden and non-interactive; no inline handlers, eval or external hosts', () => {
  assert.match(js, /setAttribute\('aria-hidden', 'true'\)/);
  assert.match(css, /\.fx-holo-layer\{[^}]*pointer-events:none/);
  assert.match(css, /\.fx-burst\{[^}]*pointer-events:none/);
  assert.doesNotMatch(js, /\beval\(|new Function|innerHTML|setAttribute\('on|https?:\/\//);
  assert.doesNotMatch(css, /@import|url\(/);
});

test('animates only compositor-friendly properties', () => {
  const animated = [...js.matchAll(/\.animate\(\[([^\]]*)\]/g)].map(match => match[1]).join(' ');
  for (const property of animated.matchAll(/(\w+):/g)) assert.match(property[1], /^(transform|opacity|strokeDasharray|strokeDashoffset)$/);
});

test('chest collect buttons: pixel chest icon, grey when not collected, chest-and-rays pop only for those buttons', () => {
  const v2 = readFileSync(new URL('../look-v2.css', import.meta.url), 'utf8');
  assert.ok(readFileSync(new URL('../assets/pixel/chest.png', import.meta.url)).length > 0);
  assert.match(v2, /:is\(\.cards \.card \.favorite-toggle,#homeRails \.rail-collect,#detail \.detail-head-collect\)::before,\.fx-chest-base,\.fx-chest-lid\{[^}]*url\(\/assets\/pixel\/chest\.png\)[^}]*image-rendering:pixelated/);
  assert.match(v2, /\[aria-pressed="false"\]::before\{filter:grayscale\(1\)/);
  assert.match(js, /const CHEST = '\[data-action="favorite"\],\[data-rail-collect\],\[data-head-collect\]'/);
  assert.match(js, /if \(button\.matches\(CHEST\)\) return chestPop\(button\)/);
  assert.match(js, /easing: 'steps\(1,end\)'/);
});

test('card peek: desktop mouse only, never blocks clicks, hidden from screen readers', async () => {
  const { readFile } = await import('node:fs/promises');
  const js = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../look-effects.css', import.meta.url), 'utf8');
  assert.ok(js.includes("matchMedia?.('(hover:hover) and (pointer:fine)')"));
  assert.ok(js.includes("peek.setAttribute('aria-hidden','true')"));
  assert.ok(/\.card-peek\{[^}]*pointer-events:none/.test(css));
  assert.ok(css.includes('@media (hover:none),(pointer:coarse){.card-peek{display:none}}'));
});

test('tilt button labels go through t() so English and Korean are translated', () => {
  assert.doesNotMatch(js, /textContent = '傾斜卡片'|textContent = '未取得傾斜權限'/);
  assert.match(js, /textContent = t\('傾斜卡片'\)/);
  assert.match(js, /textContent = t\('未取得傾斜權限'\)/);
});

test('換頁轉場：0.3 秒內、等待有上限、不擋點擊、減少動態或不支援時直接換頁', () => {
  const [, open, close] = js.match(/const TURN = \{ open: (\d+), close: (\d+) \}/);
  assert.ok(open <= 300 && close <= 300);
  assert.match(js, /if \(!motionOK\(\) \|\| doc\.hidden \|\| typeof doc\.startViewTransition !== 'function'\) return run\(\);/);
  assert.match(js, /const until = Date\.now\(\) \+ 120/, '資料再慢也會開演');
  assert.match(js, /if \(!started\) turn\.skipTransition\(\)/);
  assert.match(css, /html\[data-fx-turn\]::view-transition\{pointer-events:none/);
  assert.match(js, /if \(playing && event\.target === root && !twice\) playing\.skipTransition\(\)/, '動畫中按下只跳過動畫；連點的第二下不算');
  assert.doesNotMatch(js, /dispatchEvent\(new MouseEvent|elementFromPoint\([^)]*\)\?\.click/, '不代替使用者點擊：會誤開卡片、改到收藏');
  assert.match(js, /if \(twice && event\.detail\) \{ event\.stopImmediatePropagation\(\); event\.preventDefault\(\); \}/, '點遊戲格的慢連點不會點到新畫面');
  assert.doesNotMatch(js + css, /fx-wipe|wipeInto/);
});

test('換頁轉場：WebKit 直接換頁不呼叫 startViewTransition（避免分頁崩潰），Chromium 仍正常啟用', async () => {
  const vm = await import('node:vm');
  const runWithUA = userAgent => {
    let vtCalls = 0, ran = 0;
    const doc = {
      documentElement: { dataset: {}, classList: { contains: () => false }, hasAttribute: () => false, style: {} },
      body: { dataset: { view: 'game', game: 'pokemon' } },
      hidden: false,
      readyState: 'complete',
      addEventListener() {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      startViewTransition(cb) {
        vtCalls++;
        const done = Promise.resolve().then(() => cb?.());
        return { ready: done, updateCallbackDone: done, finished: done, skipTransition() {} };
      },
    };
    const win = {
      document: doc,
      navigator: { userAgent },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      innerHeight: 900,
      innerWidth: 1440,
    };
    vm.runInNewContext(js, { window: win, document: doc, navigator: win.navigator, matchMedia: win.matchMedia, addEventListener() {}, removeEventListener() {}, MutationObserver: class { observe() {} disconnect() {} }, setTimeout, clearTimeout, requestAnimationFrame: fn => fn(), innerHeight: 900, innerWidth: 1440, WeakSet, Set, Promise, Date, Math, Object, String, Number, Array });
    win.CardScopeEffects.pageTurn(() => { ran++; return 'ok'; }, { kind: 'fade' });
    return { vtCalls, ran };
  };
  const webkitSafari = runWithUA('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15');
  assert.deepEqual(webkitSafari, { vtCalls: 0, ran: 1 }, 'Safari/WebKit 不呼叫 startViewTransition');
  const iosChrome = runWithUA('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1');
  assert.deepEqual(iosChrome, { vtCalls: 0, ran: 1 }, 'iOS WebKit 內核瀏覽器也不呼叫 startViewTransition');
  const desktopChrome = runWithUA('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36');
  assert.equal(desktopChrome.vtCalls, 1, 'Chromium 桌面版維持換頁轉場');
});

test('開卡轉場：WebKit 點卡直接開卡、不呼叫 startViewTransition，Chromium 與 Firefox 照舊飛入', async () => {
  const vm = await import('node:vm');
  const tapCard = async userAgent => {
    let vtCalls = 0;
    const clicks = [], opened = [];
    const image = { isConnected: true, style: {}, getBoundingClientRect: () => ({ width: 100, top: 200, bottom: 340, left: 50, right: 150 }) };
    const card = { querySelector: () => image };
    const hit = { closest: selector => selector.includes('[data-card-open]') ? hit : selector.startsWith('.card') ? card : null };
    const doc = {
      documentElement: { dataset: {}, classList: { contains: () => false }, hasAttribute: () => false, style: {} },
      body: { dataset: { view: 'game', game: 'pokemon' } },
      hidden: false,
      readyState: 'complete',
      addEventListener: (type, fn) => { if (type === 'click') clicks.push(fn); },
      getElementById: () => null,
      querySelector: selector => selector.startsWith('#detail') ? { style: {} } : null,
      querySelectorAll: () => [],
      startViewTransition(cb) {
        vtCalls++;
        const done = Promise.resolve().then(cb);
        return { ready: done, updateCallbackDone: done, finished: done, skipTransition() {} };
      },
    };
    const win = { document: doc, matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, openCard: id => { opened.push(id); return 'opened'; } };
    vm.runInNewContext(js, { window: win, document: doc, navigator: { userAgent }, matchMedia: win.matchMedia, addEventListener() {}, MutationObserver: class { observe() {} disconnect() {} }, setTimeout, clearTimeout, requestAnimationFrame: fn => fn(), innerHeight: 900, innerWidth: 1440 });
    clicks.forEach(fn => fn({ target: hit }));
    const result = await win.openCard('sv4a-1');
    return { vtCalls, opened, result, leftover: image.style.viewTransitionName || '' };
  };
  const plain = { vtCalls: 0, opened: ['sv4a-1'], result: 'opened', leftover: '' }, flies = { ...plain, vtCalls: 1 };
  assert.deepEqual(await tapCard('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15'), plain, 'Safari');
  assert.deepEqual(await tapCard('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1'), plain, 'iOS Chrome');
  assert.deepEqual(await tapCard('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36'), flies, 'Chromium');
  assert.deepEqual(await tapCard('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:144.0) Gecko/20100101 Firefox/144.0'), flies, 'Firefox');
});
