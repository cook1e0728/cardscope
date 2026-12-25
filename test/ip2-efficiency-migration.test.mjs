import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');

test('第二庫效率 migration：真的第二庫結構上，三支函式改前、改後、復原後的內容都相同', async () => {
  const pg = new PGlite({ extensions: { pg_trgm } });
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
      create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
    await pg.exec(read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, ''));
    await pg.exec(`
      insert into public.tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','Yu-Gi-Oh!','遊戲王','遊戯王'), ('union-arena','UNION ARENA','UNION ARENA','UNION ARENA'), ('empty','Empty','空','空') on conflict do nothing;
      insert into public.tcg_series (id, game_id, official_code, name_en, region) values ('s1','yugioh','IGAS','Ignition Assault','JP'), ('s2','union-arena','EX06','MHA','JP');
      insert into public.tcg_canonical_cards (id, game_id) values ('a','yugioh'), ('c','union-arena') on conflict do nothing;
      insert into public.tcg_cards (id, game_id, series_id, official_card_number, name_zh, name_ja, name_en, canonical_id, metadata, source, provider_id) values
        ('a','yugioh','s1','IGAS-JP000','青眼白龍','青眼の白龍','Blue-Eyes','a','{"nameZhBasis":"official","x":1}','t','a'),
        ('b','yugioh','s1','IGAS-JP001',null,'青眼の白龍','Blue-Eyes','a','{}','t','b'),
        ('c','union-arena','s2','EX06-1',null,'緑谷','Deku','c','{}','t','c');
      insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, source, provider_id, metadata) values
        ('a','s1','JP','ja','IGAS','IGAS-JP000','t','pa','{"variantName":"UR","y":2}'), ('b','s1','JP','ja','IGAS','IGAS-JP001','t','pb','{}'), ('c','s2','JP','ja','EX06','EX06-1','t','pc','{}');
      insert into public.card_images (card_id, canonical_id, source, language, image_url, is_primary) values ('a','a','t','ja','https://example.com/a.webp',true), ('b','a','t','ja','https://example.com/b.webp',false);`);
    const answers = async () => ({
      detail: (await pg.query(`select id, public.get_card_detail(id) v from unnest(array['a','b','c','none']) id order by 1`)).rows,
      series: (await pg.query(`select s, public.browse_series_cards(g, s) v from (values ('yugioh','s1'),('union-arena','s2'),('yugioh','s2')) x(g, s) order by g, s`)).rows,
      stale: (await pg.query(`select public.browse_keys_stale() v`)).rows[0].v,
      access: (await pg.query(`select p.proname, has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('service_role', p.oid, 'execute') service from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in ('get_card_detail','browse_series_cards','browse_keys_stale') order by 1`)).rows
    });
    const language = async () => (await pg.query(`select l.lanname from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = 'public.get_card_detail(text)'::regprocedure`)).rows[0].lanname;
    const up = read('ip2/20261225200000_db_efficiency.sql'), down = read('rollback/20261225200000_ip2_db_efficiency.down.sql');
    const before = await answers();
    assert.equal(before.detail[0].v.cards.length, 2);
    assert.equal(before.series.find(row => row.s === 's1').v.cards.length, 2);
    assert.deepEqual(before.stale, ['union-arena', 'yugioh'], '有卡但還沒發布的遊戲；沒有卡的遊戲不算');
    for (const [sql, expected] of [[up, 'plpgsql'], [up, 'plpgsql'], [down, 'sql'], [down, 'sql']]) {
      await pg.exec(sql);
      assert.deepEqual(await answers(), before);
      assert.equal(await language(), expected);
    }
    await pg.exec('create table public.card_other_versions (id int)'); // 主庫才有這張表
    for (const sql of [up, down]) { await assert.rejects(() => pg.exec(sql), /--db ip2/); await pg.exec('rollback'); }
    assert.equal(await language(), 'sql');
  } finally { await pg.close(); }
});
