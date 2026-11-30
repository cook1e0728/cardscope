import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const sql = await readFile(new URL('../supabase/migrations/20261201090000_image_official_jp_targets_skip_old.sql', import.meta.url), 'utf8');

test('image_official_jp_targets migration: function signature, permissions and search_path', () => {
  assert.match(sql, /create or replace function public\.image_official_jp_targets\(p_limit integer default 100\)/i);
  assert.match(sql, /set search_path to ''/i);
  assert.match(sql, /revoke all on function public\.image_official_jp_targets\(integer\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.image_official_jp_targets\(integer\) to service_role;/i);
});

test('image_official_jp_targets migration: excludes pre-DP eras without matching ep08', () => {
  for (const prefix of [
    'pokemon-tcgdex-ja-pmcg%',
    'pokemon-tcgdex-ja-adv%',
    'pokemon-tcgdex-ja-pcg%',
    'pokemon-tcgdex-ja-neo%',
    'pokemon-tcgdex-ja-vs%',
    'pokemon-tcgdex-ja-web%'
  ]) {
    assert.ok(sql.includes(prefix), `missing exclusion for ${prefix}`);
  }
  for (const exact of [
    'pokemon-tcgdex-ja-e1',
    'pokemon-tcgdex-ja-e2',
    'pokemon-tcgdex-ja-e3',
    'pokemon-tcgdex-ja-e4',
    'pokemon-tcgdex-ja-e5',
    'pokemon-tcgdex-ja-gym1',
    'pokemon-tcgdex-ja-gym2',
    'pokemon-tcgdex-ja-play'
  ]) {
    assert.ok(sql.includes(`'${exact}'`), `missing exclusion for ${exact}`);
  }
  assert.doesNotMatch(sql, /'pokemon-tcgdex-ja-e%'/);
});

test('image_official_jp_targets migration: treats stand-in images as still missing and orders newest first', () => {
  assert.match(sql, /coalesce\(i\.rights_note,\s*''\)\s*not like\s*'%stand-in:%'/i);
  assert.match(sql, /group by s\.id,\s*s\.official_code,\s*s\.release_date/i);
  assert.match(sql, /order by s\.release_date desc nulls last,\s*s\.id/i);
  assert.match(sql, /回滾/);
});
