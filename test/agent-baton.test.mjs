import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// 接力棒每次開工都會讀；2026-12-23 曾長到 15 萬字。
test('AGENT_BATON.md 維持短版', () => {
  const size = readFileSync(new URL('../docs/AGENT_BATON.md', import.meta.url), 'utf8').length;
  assert.ok(size < 20_000, `目前 ${size} 字，請把已完成的段落搬到 docs/BATON_HISTORY.md`);
});
