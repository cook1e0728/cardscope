// search_card_sort_keys：真 Postgres（PGlite）驗證結果和排名查詢同一批卡、名稱條件走索引、兩庫內容相同、可回復。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFile(new URL(`../supabase/${path}`, import.meta.url), 'utf8').then(text => text.replaceAll('\r\n', '\n'));
const FILE = '20261227150000_search_card_sort_keys.sql';

test('search_card_sort_keys：同一批卡、走索引、只給 service_role、兩庫同一份、回復 SQL 可執行', async () => {
  const [main, second, ranked] = await Promise.all([read(`migrations/${FILE}`), read(`ip2/${FILE}`), read('migrations/20261225190000_db_efficiency_2.sql')]);
  const sql = text => text.slice(text.indexOf('\nbegin;'));
  assert.equal(sql(main), sql(second), '兩庫的函式要一樣');
  // 名稱條件要和排名查詢一字不差，否則總數會對不起來。
  const conditions = text => [...text.slice(text.indexOf('with name_matched'), text.indexOf('\n  ),')).matchAll(/(?:where|and) .*(?:pattern).*/g)].map(match => match[0].trim());
  assert.deepEqual(conditions(main), conditions(ranked));

  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role; create extension pg_trgm;
    create function public.tcg_search_bigrams(t text) returns text[] language sql immutable as $$ select coalesce(array_agg(distinct substr(t, i, 2)), '{}') from generate_series(1, greatest(length(t) - 1, 0)) i $$;
    create table public.tcg_cards(id text primary key, canonical_id text, game_id text, rarity text, official_card_number text, search_names text);
    create index tcg_cards_canonical_idx on public.tcg_cards(canonical_id);
    create table public.tcg_printings(id serial primary key, card_id text not null, region text, rarity text, rarity_code text, local_card_number text, release_date date);
    create index tcg_printings_card_idx on public.tcg_printings(card_id);
    insert into public.tcg_cards select 'f' || g, null, 'pokemon', 'C', g::text, md5(g::text) from generate_series(1, 5000) g;
    insert into public.tcg_cards values ('jp1', 'c1', 'pokemon', 'SAR', '110', 'ピカチュウex'), ('tw1', 'c1', 'pokemon', 'SAR', '110', '皮卡丘ex'), ('solo', null, 'pokemon', 'C', '001', '皮卡丘'), ('bare', null, 'pokemon', 'U', '002', '皮卡丘v');
    insert into public.tcg_printings(card_id, region, rarity, rarity_code, local_card_number) values ('jp1', 'JP', 'SAR', 'SAR', '110'), ('tw1', 'TW', 'SAR', 'SAR', '111'), ('solo', 'TW', 'C', 'C', '001');
    insert into public.tcg_printings(card_id, region, rarity, rarity_code, local_card_number) select 'f' || g, 'JP', 'C', 'C', g::text from generate_series(1, 5000) g;
    create index tcg_cards_search_names_bigram_idx on public.tcg_cards using gin (tcg_search_bigrams(search_names));
    create index tcg_cards_search_names_trgm_idx on public.tcg_cards using gin (search_names gin_trgm_ops);
    analyze;`);
  await pg.exec(main);
  await pg.exec(main); // 可重跑
  const keys = async (patterns, region = null, rarities = null) => (await pg.query('select public.search_card_sort_keys($1, $2, $3) as rows', [patterns, region, rarities])).rows[0].rows;
  const all = await keys(['%皮卡丘%']);
  assert.deepEqual(all.map(row => [row.cardId, row.canonicalId, row.rarity, row.number]), [['bare', null, 'U', '002'], ['tw1', 'c1', 'SAR', '110'], ['solo', null, 'C', '001']]);
  assert.deepEqual((await keys(['%皮卡%'])).map(row => row.cardId), all.map(row => row.cardId), '兩字走 bigram，結果一樣');
  assert.deepEqual((await keys(['%皮卡丘%'], 'JP')).map(row => [row.cardId, row.number]), [['tw1', '110']], '中文名搜日版：同一張卡的日版印刷也算');
  assert.deepEqual((await keys(['%皮卡丘%'], null, ['sar'])).map(row => row.cardId), ['tw1']);
  assert.deepEqual(await keys(['%沒有這張%']), []);

  const body = main.match(/return \(\n([\s\S]*?)\n  \);\nend;/)[1];
  for (const [pattern, index] of [['%皮卡丘%', 'trgm_idx'], ['%皮卡%', 'bigram_idx']]) {
    const plan = (await pg.query(`explain (analyze, costs off, timing off, summary off) ${body.replaceAll('p_patterns', `array['${pattern}']`).replaceAll('p_region', 'null::text').replaceAll('p_rarities', 'null::text[]')}`)).rows.map(row => row['QUERY PLAN']).join('\n');
    assert.match(plan, new RegExp(`tcg_cards_search_names_${index}`), plan);
    // 只有單字樣式那一支可以掃表，這兩種輸入都不能執行到它。
    for (const line of plan.split('\n').filter(row => /Seq Scan on tcg_cards/.test(row))) assert.match(line, /never executed/, plan);
    assert.doesNotMatch(plan, /Seq Scan on tcg_printings/, plan);
  }

  // 名單上限要在篩選之後才套用：排在 3,000 張普卡後面的大獎仍要回得來。
  await pg.exec("insert into public.tcg_cards select 'm' || lpad(g::text, 5, '0'), null, 'pokemon', 'C', g::text, '量產獸' from generate_series(1, 3100) g; insert into public.tcg_cards values ('z-last', null, 'pokemon', 'SAR', '999', '量產獸'); insert into public.tcg_printings(card_id, region, rarity, rarity_code, local_card_number) values ('z-last', 'JP', 'SAR', 'SAR', '999')");
  assert.deepEqual((await keys(['%量產獸%'], null, ['sar'])).map(row => row.cardId), ['z-last']);
  assert.equal((await keys(['%量產獸%'])).length, 3000);

  assert.deepEqual((await pg.query("select r, has_function_privilege(r, 'public.search_card_sort_keys(text[],text,text[])', 'execute') as ok from unnest(array['anon','authenticated','service_role']) r")).rows.map(row => row.ok), [false, false, true]);
  await pg.exec(main.split('回復 SQL')[1].split('\n\n')[0].split('\n').filter(line => /^--\s+(drop|notify) /.test(line)).map(line => line.replace(/^--\s+/, '')).join('\n'));
  assert.equal((await pg.query("select to_regprocedure('public.search_card_sort_keys(text[],text,text[])') is null as gone")).rows[0].gone, true);
  await pg.close();
});
