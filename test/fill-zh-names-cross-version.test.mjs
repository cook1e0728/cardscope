import test from 'node:test';
import assert from 'node:assert/strict';
import { pickName, planSql } from '../scripts/fill-zh-names-cross-version.mjs';

test('pickName prefers canonical, then number, ja, en', () => {
  assert.deepEqual(pickName({ id: 'a', z_canonical: '皮卡丘', z_number: null, z_ja: 'X', z_en: 'Y' }), { id: 'a', name_zh: '皮卡丘', rule: 'canonical' });
  assert.deepEqual(pickName({ id: 'b', z_canonical: null, z_number: null, z_ja: null, z_en: '巴達克' }), { id: 'b', name_zh: '巴達克', rule: 'en' });
  assert.equal(pickName({ id: 'c', z_canonical: null, z_number: null, z_ja: null, z_en: null }), null);
});

test('planSql only donates unambiguous official names', () => {
  const q = planSql(['onepiece']);
  assert.match(q, /having count\(distinct zh\) = 1/);
  assert.match(q, /basis <> 'derived-community'/);
  assert.match(q, /displayNameLanguage' is distinct from 'zh-TW'/);
  assert.match(q, /game_id <> 'pokemon'/);
  assert.match(q, /異圖卡/);
});
