import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// 站長 12-20：手機「更多篩選與工具」做成獨立捲動區（max-height＋overflow:auto＋overscroll contain）後，
// 登入時內容變長，手指在面板內整頁捲不動。面板必須跟整頁一起捲。
test('「更多篩選與工具」面板不可變成獨立捲動區', () => {
  for (const file of readdirSync(new URL('..', import.meta.url)).filter(f => f.endsWith('.css'))) {
    const css = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    for (const [, selector, body] of css.matchAll(/([^{}]*more-tools-body[^{}]*)\{([^{}]*)\}/g)) {
      assert.doesNotMatch(body, /overflow(-y)?\s*:\s*(auto|scroll)|max-height|overscroll-behavior/, `${file}: ${selector.trim()}`);
    }
  }
});
