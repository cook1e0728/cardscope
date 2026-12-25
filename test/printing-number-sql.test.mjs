// supabase/ip2 的印製卡號索引與函式：真 Postgres（PGlite）驗證走索引、鍵和程式一致、沒索引不掃表、可回復。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { cardNumberKeys, cardNumberPrintingMatches } from '../providers/search-query.mjs';

test('search_printings_by_number：走索引、與程式同一個鍵、沒有索引時回空且不掃表、回復 SQL 可執行', async () => {
  const file = await readFile(new URL('../supabase/ip2/20261225030000_printing_number_search.sql', import.meta.url), 'utf8');
  const pg = new PGlite();
  await pg.exec(`create role anon; create role authenticated; create role service_role;
    create table public.tcg_printings(id serial primary key, card_id text not null, region text not null, local_card_number text);
    insert into public.tcg_printings(card_id, region, local_card_number)
      select 'filler-' || g, 'JP', 'ZZ' || g || '-JP' || g from generate_series(1, 5000) g;
    insert into public.tcg_printings(card_id, region, local_card_number) values
      ('a', 'JP', 'IGAS-JP000'), ('b', 'US', 'IGAS-EN000'), ('c', 'JP', 'PAC1-JP001 UR 2'), ('d', 'JP', 'B1-38'),
      ('e', 'JP', 'EX06BT/MHA-2-AP01★'), ('f', 'JP', 'PW 1'), ('g', 'JP', null);`);
  await pg.exec(file);
  await pg.exec(file); // 可重跑
  const find = async (query, region = null) => (await pg.query('select * from public.search_printings_by_number($1, $2)', [cardNumberKeys(query), region])).rows
    .filter(row => cardNumberPrintingMatches(row.local_card_number, query)).map(row => row.card_id);
  for (const [query, expected] of [['IGAS-JP000', ['a']], ['igasjp000', ['a']], ['IGAS-EN000', ['b']], ['PAC1-JP001 UR 2', ['c']], ['PAC1-JP001', ['c']], ['B1-38', ['d']], ['b138', ['d']], ['B-138', []], ['EX06BT/MHA-2-AP01', ['e']], ['PW 1', ['f']]]) {
    assert.deepEqual(await find(query), expected, query);
  }
  assert.deepEqual(await find('IGAS-JP000', 'US'), []);

  // 函式本體用的條件要能走索引（和函式寫在同一份 SQL，逐字取出來 EXPLAIN）。
  const body = file.match(/as \$\$\n([\s\S]*?)\n\$\$;/)[1].replace(/;\s*$/, '').replaceAll('p_keys', "array['igasjp000','b138']").replaceAll('p_region', 'null::text').replaceAll('p_limit', '100');
  const plan = async () => (await pg.query(`explain (analyze, costs off, timing off, summary off) ${body}`)).rows.map(row => row['QUERY PLAN']).join('\n');
  const indexed = await plan();
  assert.match(indexed, /tcg_printings_local_card_number_norm_idx/, indexed);
  assert.doesNotMatch(indexed, /Seq Scan on tcg_printings/, indexed);

  await pg.exec('drop index public.tcg_printings_local_card_number_norm_idx');
  assert.deepEqual(await find('IGAS-JP000'), []);
  const bare = await plan();
  assert.match(bare, /Seq Scan on tcg_printings p \(never executed\)/, bare);

  const rollback = file.split('回復 SQL')[1].split('\n\n')[0].split('\n').filter(line => /^--\s+(drop|notify) /.test(line)).map(line => line.replace(/^--\s+/, '')).join('\n');
  assert.match(rollback, /drop function/);
  await pg.exec(rollback);
  assert.equal((await pg.query("select to_regprocedure('public.search_printings_by_number(text[],text,integer)') is null as gone")).rows[0].gone, true);
  await pg.close();
});
