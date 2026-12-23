import test from 'node:test';
import assert from 'node:assert/strict';
import { inQuietHours } from '../scripts/warm-cache.mjs';

test('預熱避開台灣 03:50～06:00，不管排程晚多久才跑', () => {
  const at = time => inQuietHours(Date.parse(`2026-12-24T${time}:00+08:00`));
  assert.deepEqual(['03:49', '03:50', '04:30', '05:59', '06:00', '12:00', '00:00'].map(at), [false, true, true, true, false, false, false]);
});
