import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const SEARCH = '20261230190000_search_short_terms', FACETS = '20261230191000_browse_facet_rarity_sets';

async function database(main) {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
  await pg.exec(read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, ''));
  if (main) await pg.exec('create table public.card_other_versions (id int)');
  await pg.exec(`insert into public.tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','a','a','a'), ('union-arena','b','b','b') on conflict do nothing;
    insert into public.tcg_series (id, game_id, official_code, name_zh, name_en, region) values ('s1','yugioh','S1','海馬套牌','S1','JP'), ('s2','union-arena','S2','第二','S2','JP');`);
  return pg;
}

for (const [name, main, up] of [['主庫', true, `migrations/${SEARCH}.sql`], ['第二庫', false, `ip2/${SEARCH}.sql`]]) test(`一、兩個字又沒有卡名符合的搜尋（${name}）：改前、改後、復原後逐字相同，而且不再讀文字索引`, async () => {
  const pg = await database(main);
  try {
    if (main) { // 主庫的六參數版是另一種寫法（plpgsql），要用主庫那份
      const sql = read('migrations/20261225190000_db_efficiency_2.sql'), from = sql.indexOf('CREATE OR REPLACE FUNCTION public.search_cards_ranked(');
      await pg.exec(sql.slice(from, sql.indexOf('$function$;', from) + 11));
    }
    // 只有備援文字才有的詞：青眼超過 100 張（要取最前面 100 張）、混大小寫的 Zq、々、ẞ、數字；一張卡多個地區
    await pg.exec(`
      insert into public.tcg_cards (id, game_id, series_id, official_card_number, rarity, name_zh, name_en, canonical_id, metadata, source, provider_id, search_text)
        select 'c'||md5(n::text), 'yugioh', 's1', 'N-'||n, (array['C','SR'])[n%2+1], '卡'||(n%50), 'Card '||n, 'c'||md5((case when n%9=0 then n-1 else n end)::text), '{}', 't', 'p'||n,
          'Card '||n||case when n%4=0 then ' 青眼套牌' else '' end||case when n%7=0 then ' Zq' when n%7=1 then ' zQ' else '' end||case when n%31=0 then ' 佐々木ẞ' else '' end||case when n%37=0 then ' ブル 가나 ７７' else '' end
        from generate_series(1,480) n order by md5(n::text||'x');
      insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, rarity_code, source, provider_id, metadata)
        select 'c'||md5(n::text), 's1', r, 'x', 'S', n::text, (array['C','SR'])[n%2+1], (array['C','SR'])[n%2+1], 't', r||n, '{}'
        from generate_series(1,480) n cross join lateral unnest(case n%3 when 0 then array['JP','US'] when 1 then array['JP'] else array['TW'] end) r;
      analyze;`);
    const terms = ['青眼', '眼', '套牌', '海馬', '沒有', 'zq', 'ZQ', 'q', '佐々', '々', 'ß', 'ẞ', 'ブル', '가나', '７７', '卡1', 'zz', '青眼套', '眼套牌', 'card 1', '\\%', '\\_', '%', 'a_'];
    const answers = async () => (await pg.query(`select t, r, y, public.search_cards_ranked(array['%'||t||'%'], array[t], 40, r, o, y) v
      from unnest($1::text[]) t, unnest(array['JP','TW',null]) r, unnest(array[0,40]) o, (values (null::text[]), (array['sr'])) x(y)`, [terms])).rows;
    const two = async () => (await pg.query(`select public.search_cards_ranked(array['%沒有%','%青眼%'], array['沒有','青眼'], 100, null, 0, null) v`)).rows[0].v;
    const access = async () => (await pg.query(`select proacl::text a, provolatile v, proconfig c from pg_proc where oid = 'public.search_cards_ranked(text[],text[],integer,text,integer,text[])'::regprocedure`)).rows[0];
    const plan = async (term, forced) => {
      const { d } = (await pg.query(`select prosrc d from pg_proc where oid = 'public.search_cards_ranked(text[],text[],integer,text,integer,text[])'::regprocedure`)).rows[0];
      const body = main ? d.slice(d.indexOf('return (') + 8, d.lastIndexOf(');')) : d.trim().replace(/;$/, '');
      const values = { p_patterns: `array['%${term}%']`, p_needles: `array['${term}']`, p_limit: '40', p_region: 'null::text', p_offset: '0', p_rarities: 'null::text[]' };
      await pg.exec(`set random_page_cost = 1.1; set enable_seqscan = ${forced ? 'off' : 'on'}`); // 1.1 是正式庫的設定
      const lines = (await pg.query(`explain (analyze, costs off, timing off, summary off) ${body.replace(/\bp_(patterns|needles|limit|region|offset|rarities)\b/g, key => values[key])}`)).rows.map(row => row['QUERY PLAN']);
      await pg.exec('reset enable_seqscan');
      return lines.filter(line => !line.includes('never executed'));
    };
    const usesTextIndex = async term => (await plan(term, true)).some(line => line.includes('on tcg_cards_search_trgm_idx'));
    // 一般掃表（Seq Scan）在表超過記憶體四分之一後，每次都會從磁碟重讀；要走 Tid Range Scan 才留得在記憶體。
    const staysCached = async term => { const lines = await plan(term); return lines.some(line => line.includes('Tid Range Scan on tcg_cards')); };
    const before = await answers(), mixed = await two(), permissions = await access();
    const hit = term => before.find(row => row.t === term && row.r === null && !row.y).v;
    assert.deepEqual([hit('青眼').matchedBy, hit('青眼').matchCount, hit('zq').matchedBy, hit('zz').matchedBy ?? null, hit('海馬').matchedBy], ['text', 100, 'text', null, 'series'], '測資真的走到要改的那一段');
    assert.equal(await usesTextIndex('青眼'), true, '改前兩個字會讀文字索引');
    for (const [sql, applied] of [[read(up), true], [read(up), true], [read(`rollback/${SEARCH}.down.sql`), false], [read(`rollback/${SEARCH}.down.sql`), false]]) {
      await pg.exec(sql);
      assert.deepEqual(await answers(), before);
      assert.deepEqual(await two(), mixed);
      assert.equal(await usesTextIndex('青眼'), !applied);
      assert.deepEqual([await staysCached('青眼'), await staysCached('zq')], [applied, applied]);
      assert.equal(await usesTextIndex('青眼套'), true, '三個字以上照舊走索引');
      const now = await access();
      assert.deepEqual({ ...now, c: now.c.filter(x => !x.startsWith('synchronize_seqscans')) }, permissions);
      assert.equal(now.c.includes('synchronize_seqscans=off'), applied);
    }
    await pg.exec('create or replace function public.search_cards_ranked(p_patterns text[], p_needles text[], p_limit integer, p_region text, p_offset integer, p_rarities text[]) returns jsonb language sql as $$ select null::jsonb $$');
    await assert.rejects(() => pg.exec(read(up)), /找不到唯一的文字備援條件/);
  } finally { await pg.close(); }
});

test('搜尋小修的兩庫檔案，SQL 內容相同', () => {
  const sql = text => text.slice(text.indexOf('\nbegin;'));
  assert.equal(sql(read(`migrations/${SEARCH}.sql`)), sql(read(`ip2/${SEARCH}.sql`)));
});

test('篩選選項先算好稀有度數量：和逐張算、和即時算都相同，重建後跟著更新，可復原', async () => {
  const pg = await database(true);
  try {
    const seed = (from, to) => pg.exec(`
      insert into public.tcg_cards (id, game_id, series_id, official_card_number, rarity, name_zh, canonical_id, metadata, source, provider_id)
        select 'c'||n, case when n%7=0 then 'union-arena' else 'yugioh' end, case when n%7=0 then 's2' else 's1' end, 'N-'||n, (array['C','SR',null,' ','未知稀有度','a"b,{c}'])[n%6+1], '卡'||n,
          'c'||(case when n%9=0 and n%7<>0 and n%7<>1 then n-1 else n end), '{}', 't', 'p'||n from generate_series(${from}, ${to}) n;
      insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, rarity_code, rarity_label, source, provider_id, metadata)
        select 'c'||n, case when n%7=0 then 's2' else 's1' end, r, 'x', 'S', n::text, (array['C','SR','UR',null])[n%4+1], (array['c',null,'Ultra'])[n%3+1], case when r='US' then 'Ultra Rare' end, 't', r||n, '{}'
        from generate_series(${from}, ${to}) n cross join lateral unnest(case n%5 when 0 then array['JP','US'] when 1 then array['JP'] when 2 then array['US'] when 3 then array['TW','JP'] else array[]::text[] end) r;`);
    await seed(1, 400);
    const rebuild = async () => { for (const game of ['yugioh', 'union-arena']) { await pg.query('select public.browse_refresh_keys_build($1)', [game]); await pg.query('select public.browse_refresh_keys_publish($1)', [game]); } };
    // 三份對照表：完整（幾種寫法合成同一個代碼、有一種對到 null）、缺一項、空的
    const full = [['C', 'C'], ['c', 'C'], ['SR', 'SR'], ['UR', 'UR'], ['Ultra', 'UR'], ['Ultra Rare', 'UR'], [' ', null], ['未知稀有度', '未知稀有度'], ['a"b,{c}', null]].map(([raw, code]) => ({ raw, code }));
    const maps = [full, full.slice(1), []].map(map => JSON.stringify(map));
    const facets = async name => (await pg.query(`select g, r, m, public.${name}(g, r, m::jsonb) v from unnest(array['yugioh','union-arena','none']) g, unnest(array['JP','US','TW','KR',null]) r, unnest($1::text[]) m`, [maps])).rows;
    const stored = async () => (await pg.query(`select count(*)::int n from public.browse_key_facets where kind = 'raws'`)).rows[0].n;
    const reads = async () => { let blocks = 0; const walk = node => { if (node['Relation Name'] === 'browse_card_keys_mat') blocks += node['Actual Loops']; (node.Plans || []).forEach(walk); };
      const { d } = (await pg.query(`select prosrc d from pg_proc where proname = 'browse_cards_facets_mat'`)).rows[0];
      const values = { p_game: `'yugioh'`, p_region: 'null::text', p_rmap: `'${maps[0]}'::jsonb`, p_gen: 'null::bigint' };
      walk((await pg.query(`explain (analyze, format json) ${d.trim().replace(/;$/, '').replace(/\bp_(game|region|rmap|gen)\b/g, key => values[key])}`)).rows[0]['QUERY PLAN'][0].Plan); return blocks; };
    const others = async () => (await pg.query(`select game_id, region, kind, v, n from public.browse_key_facets where kind <> 'raws' order by 1,2,3,4`)).rows;
    await rebuild();
    const before = await facets('browse_cards_facets'), kinds = await others();
    assert.deepEqual(before, await facets('browse_cards_facets_live'));
    assert.ok(before.some(row => row.v.rarity.unknown) && before.some(row => row.v.unmapped));
    const up = read(`migrations/${FACETS}.sql`), down = read(`rollback/${FACETS}.down.sql`);
    for (const [sql, applied] of [[up, true], [up, true], [down, false], [down, false], [up, true]]) {
      await pg.exec(sql);
      assert.deepEqual(await facets('browse_cards_facets'), before, '套用當下就用得到，不必等重建');
      assert.equal(await stored() > 0, applied);
      assert.equal(await reads() === 0, applied, '改後不再逐張讀瀏覽索引表');
      assert.deepEqual(await others(), kinds);
    }
    // 和重建、發布用同一把鎖，而且在改任何東西之前就拿到（兩個連線互撞的情況在 docs/evidence/db-efficiency-5-20261230/race.mjs）。
    // 狀態表和待發布表裡、目錄已經沒有的遊戲也要鎖到；卡片不會有這種情況，外鍵會擋。
    await assert.rejects(() => pg.exec(`update public.tcg_cards set game_id = 'gone' where id = 'c1'`), /violates foreign key/);
    await pg.exec(`insert into public.browse_key_state (game_id, gen, refreshed_at, card_count, refresh_ms) values ('gone-state', 0, now(), 0, 0);
      insert into public.browse_key_pending (game_id, gen, seen, card_count, build_ms, built_at) values ('gone-pending', 0, '{}', 0, 0, now())`);
    for (const sql of [up, down, up]) {
      await pg.exec(sql.slice(0, sql.indexOf('end $$;', sql.indexOf('pg_try_advisory_xact_lock')) + 7));
      const held = (await pg.query(`select g.id, exists (select 1 from pg_locks l where l.locktype = 'advisory' and l.granted and l.objsubid = 1 and ((l.classid::bigint << 32) | l.objid::bigint) = hashtextextended('browse_keys:' || g.id, 0)) ok from (select id from public.tcg_games union all values ('gone-state'), ('gone-pending')) g`)).rows;
      assert.ok(held.length >= 4 && held.every(row => row.ok), JSON.stringify(held));
      await pg.exec('rollback');
      assert.ok(sql.indexOf('pg_try_advisory_xact_lock') < sql.search(/create or replace function|drop function|execute replace/i));
    }
    await pg.exec(`delete from public.browse_key_state where game_id = 'gone-state'; delete from public.browse_key_pending where game_id = 'gone-pending'`);
    assert.equal((await pg.query(`select has_function_privilege('anon', 'public.browse_store_rarity_sets(text, bigint)', 'execute') v`)).rows[0].v, false);
    // 新卡寫入、索引還沒重建：照舊即時算；重建後先算好的數量跟著換新，也沒有留下舊組合。
    await seed(401, 520);
    const live = await facets('browse_cards_facets_live');
    assert.notDeepEqual(live, before);
    assert.deepEqual(await facets('browse_cards_facets'), live);
    await rebuild();
    assert.deepEqual(await facets('browse_cards_facets'), live);
    assert.equal(await reads(), 0);
    const total = (await pg.query(`select sum(n)::int n from public.browse_key_facets where kind = 'raws' and region = '' and game_id = 'yugioh'`)).rows[0].n;
    assert.equal(total, (await pg.query(`select count(distinct canonical_id)::int n from public.tcg_cards where game_id = 'yugioh'`)).rows[0].n);
    // 只有這個遊戲沒有先算好的資料時，退回逐張算。
    await pg.exec(`delete from public.browse_key_facets where kind = 'raws'`);
    assert.deepEqual(await facets('browse_cards_facets'), live);
    await pg.exec('drop table public.card_other_versions');
    for (const sql of [up, down]) { await assert.rejects(() => pg.exec(sql), /只給主庫/); await pg.exec('rollback'); }
  } finally { await pg.close(); }
});
