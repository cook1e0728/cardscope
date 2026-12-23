import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const html = await read('index.html');
const script = html.match(/<script id="themeInit">([^]*?)<\/script>/)[1];

function boot({ saved = null, systemDark = false, storageBlocked = false } = {}) {
  const store = new Map(saved === null ? [] : [['cardseek-theme', saved]]), on = {};
  const system = { matches: systemDark, addEventListener: (type, fn) => { on.system = fn; } };
  const buttons = ['light', 'dark', 'system'].map(themeSet => ({ dataset: { themeSet }, setAttribute(name, value) { this[name] = value; }, closest() { return this; } }));
  const root = { dataset: {} }, meta = { content: '#F8F5EE' };
  const blocked = () => { throw Error('blocked'); };
  vm.runInNewContext(script, {
    document: { documentElement: root, querySelector: () => meta, querySelectorAll: () => buttons, addEventListener: (type, fn) => { on[type] = fn; } },
    localStorage: storageBlocked ? { getItem: blocked, setItem: blocked } : { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) },
    matchMedia: () => system,
  });
  return { root, meta, store, system, on, pressed: () => buttons.filter(b => b['aria-pressed'] === 'true').map(b => b.dataset.themeSet).join(), toggle: () => on.click({ target: { dataset: {}, closest() { return this; } } }), pick: name => on.click({ target: buttons.find(b => b.dataset.themeSet === name) }) };
}

test('深淺色：沒選過跟隨系統並隨系統切換；選過就固定並記住', () => {
  const page = boot({ systemDark: true });
  assert.equal(page.root.dataset.theme, 'dark');
  assert.equal(page.meta.content, '#151413');
  assert.equal(page.pressed(), 'system');
  page.system.matches = false; page.on.system();
  assert.equal(page.root.dataset.theme, 'light');
  assert.equal(page.meta.content, '#F8F5EE');
  page.pick('dark');
  assert.equal(page.root.dataset.theme, 'dark');
  assert.equal(page.store.get('cardseek-theme'), 'dark');
  assert.equal(page.pressed(), 'dark');
  assert.equal(boot({ saved: 'light', systemDark: true }).root.dataset.theme, 'light');
  assert.equal(boot({ saved: '亂填', systemDark: true }).pressed(), 'system');
});

test('深淺色：頂欄按鈕切到目前畫面的相反模式並記住', () => {
  const page = boot({ systemDark: true });
  page.toggle();
  assert.equal(page.root.dataset.theme, 'light');
  assert.equal(page.store.get('cardseek-theme'), 'light');
  page.toggle();
  assert.equal(page.pressed(), 'dark');
  assert.match(html, /<button type="button" class="theme-btn" data-theme-toggle aria-label=/);
});

test('深淺色：瀏覽器擋儲存空間時照樣能切換', () => {
  const page = boot({ storageBlocked: true });
  page.pick('dark');
  assert.equal(page.root.dataset.theme, 'dark');
});

test('深淺色：在樣式表之前決定，避免先閃白底', () => {
  assert.ok(html.indexOf('cardseek-theme') < html.indexOf('rel="stylesheet"'));
});

test('深色色票：內文、次要文字、漲跌與黃底按鈕的對比都 ≥4.5:1', async () => {
  const css = await read('look-archive.css'), dark = css.slice(css.indexOf('深色模式（'));
  const token = name => dark.match(new RegExp(`${name}:(#[0-9A-F]{6})`, 'i'))[1];
  const lum = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(v => v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return .2126 * r + .7152 * g + .0722 * b; };
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + .05) / (y + .05); };
  for (const bg of ['--bv-page', '--bv-paper', '--bv-well'].map(token)) for (const fg of ['--bv-ink', '--bv-muted', '--bv-up', '--bv-down'].map(token)) assert.ok(ratio(bg, fg) >= 4.5, `${bg} / ${fg}`);
  assert.ok(ratio('#E9C94A', '#22201D') >= 4.5);
  const [, navTint, navText] = css.match(/html\[data-theme="dark"\]\{--nav-tint:(#[0-9A-F]{6});--nav-text:(#[0-9A-F]{6})\}/i);
  assert.ok(ratio(navTint, navText) >= 4.5, '深色導覽鈕');
  const light = name => css.match(new RegExp(`${name}:(#[0-9A-F]{6})`, 'i'))[1];
  for (const bg of ['--bv-page', '--bv-paper'].map(light)) for (const fg of ['--bv-ink', '--bv-muted', '--bv-up', '--bv-down'].map(light)) assert.ok(ratio(bg, fg) >= 4.5, `淺色 ${bg} / ${fg}`);
});

test('頁尾是墨底：連結不能套用墨色的站內連結樣式', async () => {
  const css = await read('look-archive.css');
  assert.doesNotMatch(css.match(/站內文字連結改用墨色[^]*?\{/)[0], /brand-footer/);
  assert.match(css, /\.brand-footer a\{\s*color:#FFFDF8/);
});
