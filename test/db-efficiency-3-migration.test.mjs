import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');

for (const [name, main, upPath, downPath] of [
  ['主庫', true, 'migrations/20261227210000_db_efficiency_3.sql', 'rollback/20261227210000_db_efficiency_3.down.sql'],
  ['第二庫', false, 'ip2/20261227213000_db_efficiency_3.sql', 'rollback/20261227213000_ip2_db_efficiency_3.down.sql']
]) test(`資料庫效率第三批（${name}）：卡片列表、篩選、瀏覽索引改前、改後、復原後的內容都相同`, async () => {
  const pg = new PGlite({ extensions: { pg_trgm } });
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
      create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
    await pg.exec(read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, ''));
    if (main) await pg.exec('create table public.card_other_versions (id int)');
    // 卡號重複、寫入順序打亂、一張卡多個版本、沒有版本的卡、別的遊戲的同地區卡都要有
    await pg.exec(`
      insert into public.tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','a','a','a'), ('union-arena','b','b','b') on conflict do nothing;
      insert into public.tcg_series (id, game_id, official_code, name_en, region) values ('s1','yugioh','S1','S1','JP'), ('s2','union-arena','S2','S2','JP');
      insert into public.tcg_cards (id, game_id, series_id, official_card_number, rarity, name_zh, name_en, canonical_id, metadata, source, provider_id)
        select 'c'||md5(n::text), case when n%7=0 then 'union-arena' else 'yugioh' end, case when n%7=0 then 's2' else 's1' end, 'N-'||(n%40), (array['C','SR',null])[n%3+1], '卡'||(n%50), 'Card '||n,
          'c'||md5((case when n%9=0 then n-1 else n end)::text), '{}', case when n%2=0 then 'pokemontcg' else 't' end, 'p'||n from generate_series(1,200) n order by md5(n::text||'x');
      insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, source, provider_id, metadata)
        select 'c'||md5(n::text), case when n%7=0 then 's2' else 's1' end, r, 'x', 'S', n::text, (array['C','SR','UR'])[n%3+1], 't', r||n, '{"variantName":"v"}'
        from generate_series(1,200) n cross join lateral unnest(case n%4 when 0 then array['JP','US'] when 1 then array['JP'] when 2 then array['US'] else array[]::text[] end) r;`);
    const rmap = '[{"raw":"SR","code":"SR","token":"SR","rank":1},{"raw":"C","code":"C","token":"C","rank":3}]';
    const rebuild = async () => { for (const game of ['yugioh', 'union-arena']) { await pg.query('select public.browse_refresh_keys_build($1)', [game]); await pg.query('select public.browse_refresh_keys_publish($1)', [game]); } };
    const answers = async () => {
      await rebuild();
      return {
        page: (await pg.query(`select g, r, o, d, public.browse_cards_page(g, 13, o, d, r) v from unnest(array['yugioh','union-arena','none']) g, unnest(array['JP','US','XX',null]) r, unnest(array[0,13,500]) o, unnest(array[true,false]) d order by 1,2,3,4`)).rows,
        filtered: (await pg.query(`select g, r, s, t, public.browse_cards_filtered(g, r, t, s, 11, 11, $1::jsonb) v from unnest(array['yugioh','union-arena']) g, unnest(array['JP',null]) r, unnest(array['number-asc','name-desc','release-asc','rarity-desc']) s, unnest(array['SR',null]) t order by 1,2,3,4`, [rmap])).rows,
        facets: (await pg.query(`select g, r, public.browse_cards_facets(g, r, $1::jsonb) v from unnest(array['yugioh','union-arena']) g, unnest(array['JP',null]) r order by 1,2`, [rmap])).rows,
        keys: (await pg.query(`select to_jsonb(k) - 'gen' v from public.browse_card_keys_mat k order by k.id collate "C"`)).rows,
        access: (await pg.query(`select p.proname, p.proacl::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('browse_cards_page','browse_refresh_keys_build') order by 1`)).rows
      };
    };
    const onDisk = async () => (await pg.query(`select k.id from public.browse_card_keys_mat k where k.game_id = 'yugioh' order by k.ctid`)).rows.map(row => row.id);
    const byId = async () => (await pg.query(`select k.id from public.browse_card_keys_mat k where k.game_id = 'yugioh' order by k.id`)).rows.map(row => row.id);
    const linked = async () => (await pg.query(`select to_regclass('public.tcg_cards_pokemontcg_linked_idx') is not null v`)).rows[0].v;
    const up = read(upPath), down = read(downPath);
    const before = await answers();
    const jp = before.page.find(row => row.g === 'yugioh' && row.r === 'JP' && row.o === 0 && !row.d);
    assert.equal(jp.v.cards.length, 14, '一頁 13 張加 1 張判斷有沒有下一頁');
    assert.ok(jp.v.total > 14);
    for (const [sql, applied] of [[up, true], [up, true], [down, false], [down, false]]) {
      await pg.exec(sql);
      await pg.exec('truncate public.browse_card_keys_mat'); // 只看新寫入的順序，不受舊世代留下的空位影響
      assert.deepEqual(await answers(), before);
      assert.equal(await linked(), main && applied);
      if (applied) assert.deepEqual(await onDisk(), await byId(), '瀏覽索引照主鍵順序寫入');
    }
    if (main) {
      await pg.exec(up);
      await pg.exec(`set enable_seqscan = off; prepare linked as select id, canonical_id from public.tcg_cards where source = $1 and not canonical_id like $2 order by id limit $3 offset $4`);
      const plan = (await pg.query(`explain execute linked('pokemontcg','pokemon-pokemontcg-%',1000,0)`)).rows.map(row => row['QUERY PLAN']).join('\n');
      assert.match(plan, /tcg_cards_pokemontcg_linked_idx/, '每日同步的查詢用得到新索引');
    }
    await pg.exec(main ? 'drop table public.card_other_versions' : 'create table public.card_other_versions (id int)');
    for (const sql of [up, down]) { await assert.rejects(() => pg.exec(sql), main ? /只給主庫/ : /--db ip2/); await pg.exec('rollback'); }
  } finally { await pg.close(); }
});

test('漲跌榜只讀一次快照：隨機快照下，新舊函式的上榜卡、價格與順序完全相同', async () => {
  const functionSql = path => { const sql = read(path), start = sql.search(/create or replace function public\.price_movers/i); return sql.slice(start, sql.indexOf('$function$;', start) + 11); };
  const pg = new PGlite();
  try {
    await pg.exec(`
      create table tcg_series (id text primary key, official_code text, name_zh text, name_ja text, name_en text);
      create table tcg_cards (id text primary key, series_id text, name_zh text, name_ja text, name_en text, official_card_number text);
      create table tcg_printings (id bigint primary key, card_id text, local_card_number text, image_url text);
      create table card_images (id bigint primary key, card_id text, image_url text, image_rights_status text, is_primary boolean);
      create table price_snapshots (card_id text, provider text, variant text, currency text, snapshot_date date, amount numeric(12,2) check (amount > 0), primary key (card_id, provider, variant, snapshot_date));
      create function price_products_shared(p text[]) returns setof text language sql stable as $$ select 'c' || n from generate_series(1, 400, 37) n $$;
      insert into tcg_series values ('s','S1','系列',null,null);
      insert into tcg_cards select 'c'||n, 's', '卡'||n, null, 'Card '||n, n::text from generate_series(1,400) n;
      select setseed(0.42);
      -- 天數有缺口、停更、只有新資料、價格不變、一次跳很多倍、同一張卡多個版本都會出現；TCGplayer 的列不能混進來
      insert into price_snapshots
        select 'c'||n, p, v, case p when 'cardmarket' then 'EUR' else 'USD' end, current_date - d, greatest(0.01, round((2 + n % 30 + (n % 5 - 2) * (16 - d) * 0.3 + random() * 2)::numeric * case when random() < 0.01 then 4 else 1 end, 2))
        from generate_series(1,400) n, unnest(array['cardmarket','tcgplayer']) p, unnest(array['normal','','holo','reverse','other']) v, generate_series(0,17) d
        where random() < 0.55 and (n % 11 <> 0 or d > 5) and (n % 13 <> 0 or d < 7) and (v = 'normal' or n % 3 = 0);`);
    const oldSql = functionSql('rollback/20261227210000_db_efficiency_3.down.sql'), newSql = functionSql('migrations/20261227210000_db_efficiency_3.sql');
    assert.notEqual(oldSql, newSql);
    const rows = async () => (await pg.query(`select x.d, x.m, x.l, r.* from (values (14,5,20),(14,0.5,50),(7,1,50),(1,1,50),(30,5,50),(14,1000,20)) x(d, m, l) cross join lateral public.price_movers(x.d, x.m, x.l) with ordinality r`)).rows;
    for (const days of [0, 1, 3]) { // 同一批資料往前挪幾天，換一組起點與最新日
      if (days) await pg.exec(`delete from price_snapshots where snapshot_date > current_date - ${days}`);
      await pg.exec(oldSql); const before = await rows();
      await pg.exec(newSql); const after = await rows();
      assert.ok(before.length > 60, `上榜 ${before.length} 列，足以比較`);
      assert.deepEqual(after, before);
    }
  } finally { await pg.close(); }
});
