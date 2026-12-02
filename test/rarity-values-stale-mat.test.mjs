import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('稀有度清單：建過索引就用 _mat（過期也是），沒建過才用 _live', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261202150000_browse_rarity_values_stale_mat.sql', import.meta.url), 'utf8');
  assert.match(sql, /if exists \(select 1 from public\.browse_key_state s where s\.game_id = p_game\) then return public\.browse_rarity_values_mat\(p_game\)/);
  assert.doesNotMatch(sql, /browse_keys_fresh/, '不再依新鮮度決定');
  assert.match(sql, /return public\.browse_rarity_values_live\(p_game\);\s*end;/);
});
