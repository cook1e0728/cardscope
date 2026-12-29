import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const pair = name => [read(`migrations/${name}.sql`), read(`rollback/${name}.down.sql`)];
const schema = `create table card_other_versions (id int);
  create table tcg_series (id text primary key, official_code text, name_zh text, name_ja text, name_en text);
  create table tcg_cards (id text primary key, series_id text, name_zh text, name_ja text, name_en text, official_card_number text);
  create table card_images (id bigint primary key, card_id text, image_url text, image_rights_status text, is_primary boolean);
  create table tcg_printings (id bigint primary key, card_id text, source text, provider_id text, region text, local_set_code text, local_card_number text, image_url text, unique (source, provider_id));`;

test('漲跌榜提早篩選：上榜卡、價格與順序和第三批完全相同，含剛好 5 歐元、同卡多版本與別的平台', async () => {
  const [up, down] = pair('20261229100000_price_movers_prefilter');
  const pg = new PGlite();
  try {
    await pg.exec(`${schema}
      create table price_snapshots (card_id text, provider text, variant text, currency text, snapshot_date date, amount numeric(12,2) check (amount > 0), primary key (card_id, provider, variant, snapshot_date));
      create function price_products_shared(p text[]) returns setof text language sql stable as $$ select 'c' || n from generate_series(1, 400, 37) n $$;
      insert into tcg_series values ('s','S1','系列',null,null);
      insert into tcg_cards select 'c'||n, 's', '卡'||n, null, 'Card '||n, n::text from generate_series(1,400) n;
      select setseed(0.42);
      -- 價格集中在 5 歐元上下，讓最新價、最近 5 天最高價落在門檻兩側的組合都出現
      insert into price_snapshots
        select 'c'||n, p, v, case p when 'cardmarket' then 'EUR' else 'USD' end, current_date - d, greatest(0.01, round((3 + n % 5 + (n % 5 - 2) * (16 - d) * 0.15 + random() * 1.5)::numeric * case when random() < 0.01 then 4 else 1 end, 2))
        from generate_series(1,400) n, unnest(array['cardmarket','tcgplayer']) p, unnest(array['normal','','holo','reverse','other']) v, generate_series(0,17) d
        where random() < 0.55 and (n % 11 <> 0 or d > 5) and (n % 13 <> 0 or d < 7) and (v = 'normal' or n % 3 = 0);
      insert into tcg_cards select x, 's', x, null, x, x from unnest(array['now5','from5','was5','other-platform','two-variants']) x;
      insert into price_snapshots select x.c, x.p, x.v, 'EUR', current_date - x.d, x.a from (values
        ('now5','cardmarket','normal',14,9.00), ('now5','cardmarket','normal',3,7.00), ('now5','cardmarket','normal',0,5.00),
        ('from5','cardmarket','normal',14,5.00), ('from5','cardmarket','normal',3,7.00), ('from5','cardmarket','normal',0,9.00),
        ('was5','cardmarket','normal',14,9.00), ('was5','cardmarket','normal',3,5.00), ('was5','cardmarket','normal',0,4.99),
        ('other-platform','cardmarket','normal',14,3.00), ('other-platform','cardmarket','normal',3,4.00), ('other-platform','cardmarket','normal',0,4.90),
        ('other-platform','tcgplayer','normal',14,30.00), ('other-platform','tcgplayer','normal',3,40.00), ('other-platform','tcgplayer','normal',0,49.00),
        ('two-variants','cardmarket','normal',14,2.00), ('two-variants','cardmarket','normal',3,2.50), ('two-variants','cardmarket','normal',0,3.00),
        ('two-variants','cardmarket','holo',14,5.00), ('two-variants','cardmarket','holo',3,8.00), ('two-variants','cardmarket','holo',0,12.00)) x(c,p,v,d,a);`);
    const rows = async () => (await pg.query(`select x.d, x.m, x.l, r.* from (values (14,5,20),(14,5,50),(14,0.5,50),(14,4.99,50),(7,1,50),(1,5,50),(30,5,50),(14,1000,20),(14,null::numeric,20)) x(d, m, l) cross join lateral public.price_movers(x.d, x.m, x.l) with ordinality r`)).rows;
    const access = async () => (await pg.query(`select proacl::text a, prosecdef, provolatile from pg_proc where proname = 'price_movers'`)).rows;
    await pg.exec(down); await pg.exec('create role anon; revoke all on function price_movers(int, numeric, int) from public; grant execute on function price_movers(int, numeric, int) to anon;');
    const permissions = await access();
    for (const days of [0, 1, 3]) { // 同一批資料往前挪幾天，換一組起點與最新日
      if (days) await pg.exec(`delete from price_snapshots where snapshot_date > current_date - ${days}`);
      await pg.exec(down); const before = await rows();
      assert.ok(before.length > 60, `上榜 ${before.length} 列，足以比較`);
      for (const sql of days ? [up] : [up, up, down, down]) { await pg.exec(sql); assert.deepEqual(await rows(), before); assert.deepEqual(await access(), permissions); }
      if (days) continue;
      const listed = new Map((await pg.query(`select card_id, variant, from_amount::float f, to_amount::float t from public.price_movers(14, 5, 50) where card_id !~ '^c[0-9]'`)).rows.map(row => [row.card_id, [row.variant, row.f, row.t]]));
      assert.deepEqual([...listed].sort(), [['from5', ['normal', 5, 9]], ['now5', ['normal', 9, 5]], ['two-variants', ['holo', 5, 12]]], '剛好 5 歐元要上榜；4.99、別的平台的價格不行');
    }
    await pg.exec('drop table card_other_versions');
    for (const sql of [up, down]) { await assert.rejects(() => pg.exec(sql), /只給主庫/); await pg.exec('rollback'); }
  } finally { await pg.close(); }
});

test('價格快照分頁的小索引：每一頁內容與順序相同，兩個來源都不再走過別的來源', async () => {
  const [up, down] = pair('20261229101000_printings_snapshot_idx');
  const pg = new PGlite();
  try {
    // 和正式庫一樣：來源一段一段分開，中間隔著大量別的來源；一頁剛好滿、最後一頁不滿都有
    await pg.exec(`${schema}
      insert into tcg_printings (id, card_id, source, provider_id, region, local_set_code, local_card_number)
        select n, 'c'||n, s, case when s = 'tcgdex-ja' and n % 50 = 0 then null else 'p'||n end, case s when 'pokemontcg' then 'US' else 'JP' end, 'S'||(n % 3), n::text
        from generate_series(1, 30000) n cross join lateral (select case when n between 2000 and 2999 or n between 20000 and 20399 then 'pokemontcg' when n between 12000 and 12899 or n between 28000 and 28099 then 'tcgdex-ja' else 'other' end s) x;
      analyze;`);
    // 每次換定義都像新連線一樣重新準備（PostgREST 用預備語句，同一條連線跑超過 5 次後可能改用通用計畫；正式庫規模的限制見 README）
    const connect = () => pg.exec(`deallocate all;
      prepare ja as select id, card_id, source, provider_id, region, local_set_code, local_card_number from public.tcg_printings where source = $1 and id > $2 order by id limit $3 offset $4;
      prepare us as select id, card_id, source, provider_id, region, local_set_code, local_card_number from public.tcg_printings where source = $1 and region = $5 and local_set_code = any($6) and id > $2 order by id limit $3 offset $4;`);
    const branches = [['ja', 'tcgdex-ja', '', 1000], ['us', 'pokemontcg', `,'US','{S0,S1}'`, 932]];
    const call = (name, source, extra, after) => `execute ${name}('${source}',${after},200,0${extra})`;
    const pages = async () => {
      const out = [];
      for (const [name, source, extra, count] of branches) {
        let after = 0, seen = 0;
        for (;;) { const { rows } = await pg.query(call(name, source, extra, after)); out.push(rows); seen += rows.length; if (rows.length < 200) break; after = rows.at(-1).id; }
        assert.equal(seen, count);
      }
      return out;
    };
    const skipped = async () => {
      let total = 0;
      for (const [name, source, extra] of branches) for (const after of [0, 2999, 12899, 20199]) {
        const walk = node => { total += (node['Rows Removed by Filter'] || 0); (node.Plans || []).forEach(walk); };
        walk((await pg.query(`explain (analyze, format json) ${call(name, source, extra, after)}`)).rows[0]['QUERY PLAN'][0].Plan);
      }
      return total;
    };
    await connect();
    const before = await pages(), walked = await skipped();
    assert.ok(walked > 50000, `改前走過 ${walked} 列別的來源`);
    for (const [sql, applied] of [[up, true], [up, true], [down, false], [down, false]]) {
      await pg.exec(sql); await connect();
      assert.deepEqual(await pages(), before);
      if (applied) assert.ok(await skipped() < 1000 && await skipped() < 1000, '只剩同來源裡不在系列清單的列');
      assert.equal((await pg.query(`select count(*)::int n from pg_indexes where indexname in ('tcg_printings_tcgdex_ja_id_idx','tcg_printings_pokemontcg_id_idx')`)).rows[0].n, applied ? 2 : 0);
    }
    await pg.exec('drop table card_other_versions');
    for (const sql of [up, down]) { await assert.rejects(() => pg.exec(sql), /只給主庫/); await pg.exec('rollback'); }
  } finally { await pg.close(); }
});
