import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const up = read('migrations/20261225150000_db_efficiency.sql');
const down = read('rollback/20261225150000_db_efficiency.down.sql');

async function open() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema cron;
    create table cron.job (name text primary key, schedule text, command text);
    create function cron.schedule(n text, s text, c text) returns bigint language sql as
      'insert into cron.job values (n, s, c) on conflict (name) do update set schedule = excluded.schedule, command = excluded.command; select 1::bigint';
    create table tcg_games (id text primary key);
    create table tcg_cards (id text primary key, game_id text references tcg_games(id), canonical_id text);
    create table tcg_printings (id text primary key, card_id text, source text, region text, local_set_code text);
    create table price_product_links (card_id text primary key, product_id bigint);
    create table price_snapshots (card_id text, provider text, variant text, currency text, amount numeric, snapshot_date date, observed_at timestamptz default now(), primary key (card_id, provider, variant, snapshot_date));
    create table fresh (game_id text primary key);
    create function browse_keys_fresh(g text) returns boolean language sql stable as 'select exists (select 1 from public.fresh f where f.game_id = g)';
    insert into tcg_games values ('pokemon'), ('onepiece'), ('empty');
    insert into tcg_cards values ('a','pokemon',null), ('b','pokemon',null), ('b2','pokemon','b'), ('c','pokemon',null), ('d','onepiece',null);
    insert into price_product_links values ('a',1), ('c',1), ('b',2), ('b2',2), ('d',3);
    insert into price_snapshots values
      ('a','cardmarket','normal','EUR',9,current_date), ('a','tcgplayer','holofoil','USD',7,current_date), ('a','tcgplayer','tcgapi-normal','USD',1,current_date),
      ('b','cardmarket','holo','EUR',5,current_date), ('b','cardmarket','normal','EUR',4,current_date - 1), ('b','cardmarket','normal','EUR',3,current_date - 2),
      ('d','cardmarket','normal','EUR',2,current_date - 15), ('d','tcgplayer','','USD',6,current_date - 14);
    insert into fresh values ('pokemon');
    set check_function_bodies = off;
  `);
  return pg;
}
const answers = async pg => {
  const out = {};
  for (const [name, sql] of Object.entries({
    stale: 'select browse_keys_stale() v',
    shared: 'select v from price_products_shared(null) v order by 1',
    sharedIds: `select v from price_products_shared('{a,a,b,none}') v order by 1`,
    sharedEmpty: `select v from price_products_shared('{}') v`,
    best: 'select card_id, variant, currency, amount from price_reference_best(null) order by 1',
    bestIds: `select card_id, variant, currency, amount from price_reference_best('{b,a,d,a}') order by 1`,
    prior: `select card_id, variant, amount from price_reference_prior('{a,b,d}', 1) order by 1, 2`,
    cron: 'select schedule, command from cron.job'
  })) out[name] = (await pg.query(sql)).rows;
  return out;
};

test('資料庫效率 migration：可重複執行、結果與舊函式相同、復原完整', async () => {
  const pg = await open();
  try {
    await pg.exec(down);
    const before = await answers(pg);
    assert.deepEqual(before.stale[0].v, ['onepiece']);
    assert.deepEqual(before.shared.map(r => r.v), ['a', 'c']);
    assert.deepEqual(before.best.map(r => [r.card_id, r.variant]), [['a', 'holofoil'], ['b', 'normal'], ['d', '']]);
    await pg.exec(up);
    await pg.exec(up);
    const after = await answers(pg);
    assert.match(after.cron[0].command, /price_reference_refresh/);
    assert.deepEqual({ ...after, cron: 0 }, { ...before, cron: 0 });
    await pg.exec(down);
    await pg.exec(down);
    assert.deepEqual(await answers(pg), before);
    assert.equal((await pg.query(`select to_regclass('public.price_reference_state') is null and to_regproc('public.price_reference_refresh') is null as gone`)).rows[0].gone, true);
  } finally { await pg.close(); }
});

test('參考價重整：來源沒變就跳過，有寫入就重算', async () => {
  const pg = await open();
  try {
    await pg.exec(down);
    await pg.exec(up);
    await pg.exec('create materialized view price_reference_mat as select * from price_reference_best(null); create unique index on price_reference_mat (card_id)');
    const refresh = async () => { await pg.query('select pg_stat_force_next_flush()'); return (await pg.query('select price_reference_refresh() v')).rows[0].v; };
    assert.equal(await refresh(), true);
    assert.equal(await refresh(), false);
    await pg.query(`update price_snapshots set amount = 42 where card_id = 'b' and variant = 'normal' and snapshot_date = current_date - 1`);
    assert.equal(await refresh(), true);
    assert.equal(Number((await pg.query(`select amount from price_reference_mat where card_id = 'b'`)).rows[0].amount), 42);
    assert.equal(await refresh(), false);
    // 只改挑價規則、資料沒動，也要重算。
    await pg.exec((await pg.query(`select replace(pg_get_functiondef('price_reference_best'::regproc), 'current_date - 14', 'current_date - 13') d`)).rows[0].d);
    assert.equal(await refresh(), true);
    assert.equal((await pg.query(`select count(*)::int n from price_reference_mat where card_id = 'd'`)).rows[0].n, 0);
  } finally { await pg.close(); }
});
