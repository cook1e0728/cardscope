import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 手機巡檢小修的守門測試（不跑瀏覽器，只檢查原始碼規則還在）。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const showcaseCss = read('look-showcase.css');
const v2Css = read('look-v2.css');
const cleanCss = read('look-clean.css');
const ui = read('ui-enhancements.js');
const html = read('index.html');

test('mobile: body keeps room for the fixed bottom nav (62px + safe area)', () => {
  const match = showcaseCss.match(/html\.look-clean body\{padding-bottom:calc\((\d+)px \+ (?:(\d+)px \+ )?env\(safe-area-inset-bottom\)\)\}\s*\n\s*html\.look-clean nav\.bottom\{/);
  assert.ok(match, 'mobile body padding-bottom rule sits right before the mobile nav.bottom rule');
  assert.ok(Number(match[1]) + Number(match[2] || 0) >= 62 + 16);
});

test('short CJK titles and buttons do not break inside a word', () => {
  assert.match(v2Css, /#cardsTitle\{[^}]*text-wrap:pretty/);
  assert.match(v2Css, /#cardsTitle\{[^}]*word-break:keep-all/);
  assert.match(v2Css, /\.ptl-ext-link\{[^}]*word-break:keep-all/);
  assert.match(v2Css, /:lang\(ko\)[^{]*\.listing-badge[^{]*\.listing-note[^{]*\{[^}]*word-break:keep-all/);
  assert.match(v2Css, /:lang\(ko\)[^{]*\.cards \.card h3[^{]*button[^{]*\{[^}]*word-break:keep-all/);
});

test('single-result detail: prev/next recommendations are labelled as same-series', () => {
  assert.match(ui, /recs-nav-cap">\$\{t\('同系列上下張'\)\}<\/p><nav class="recs-nav"/);
});

test('illustration-set heading has a singular key for n = 1', () => {
  assert.match(ui, /otherStrips\.length===1\?t\('這套還有1組插畫'\):t\('這套還有\{n\}組插畫'/);
});

test('rarity filter options translate the canonical label (無標記)', () => {
  assert.match(html, /\$\{e\(t\(option\.label\)\)\}\$\{option\.count===null/);
});

test('game view hides the separator dot together with the hidden game badge', () => {
  assert.match(cleanCss, /\.ip-badge\+\.card-dot\{display:none\}/);
});
test('上一張／下一張的稀有度自成一行，且窄欄兩側不溢出',async()=>{
  const {readFileSync}=await import('node:fs');
  const css=readFileSync(new URL('../look-v2.css',import.meta.url),'utf8');
  assert.match(css,/\.detail-related \.recs-nav\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(css,/\.recs-nav small\{[^}]*overflow-wrap:anywhere/);
  assert.match(css,/\.recs-nav b \.rarity-code\{display:block;width:fit-content;max-width:100%;[^}]*overflow-wrap:break-word/);
});
