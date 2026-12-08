import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const tFn = ui.match(/function t\(key,vars\)\{[^\n]*\}/)[0];
const fn = ui.match(/function detailFailText\(error\)\{[^\n]*\}/)[0];
const detailFailText = new Function(`${tFn};${fn};return detailFailText`)();

test('detail error text: only real transport failures say 連線失敗', () => {
  assert.equal(detailFailText(Object.assign(new TypeError('Failed to fetch'), { network: true })), '連線失敗，請稍後再試');
  assert.equal(detailFailText({ name: 'AbortError' }), '連線失敗，請稍後再試');
  assert.equal(detailFailText(new TypeError("Cannot read properties of undefined (reading 'x')")), "卡片資料載入失敗：Cannot read properties of undefined (reading 'x')");
});

test('openCard retries the card fetch once before giving up', () => {
  assert.match(ui, /getCard\(\)\.catch\(\(\)=>stale\(\)\?\[\]:new Promise\(resolve=>setTimeout\(resolve,800\)\)\.then\(getCard\)\)/);
  assert.match(ui, /box\.innerHTML=`<div class="state">\$\{e\(detailFailText\(error\)\)\}/);
});
