import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { REFRESH_REFERENCE_SQL } from '../scripts/cleanup-price-dirty-data.mjs';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const first = read('migrations/20261225150000_db_efficiency.sql');
const up = read('migrations/20261225190000_db_efficiency_2.sql');
const down = read('rollback/20261225190000_db_efficiency_2.down.sql');

async function open() {
  const pg = new PGlite();
  await pg.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema cron;
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';
    create table tcg_games (id text primary key);
    create table tcg_cards (id text primary key, game_id text, canonical_id text, name text);
    create table tcg_printings (id text primary key, card_id text, source text, region text, local_set_code text);
    create table price_product_links (card_id text primary key, product_id bigint, updated_at timestamptz default now());
    create table price_snapshots (card_id text, provider text, variant text, currency text, amount numeric, snapshot_date date, observed_at timestamptz default now(), primary key (card_id, provider, variant, snapshot_date));
    insert into tcg_cards values ('a','p',null), ('b','p',null), ('b2','p','b'), ('c','p',null), ('d','p',null), ('e','p',null);
    insert into price_product_links values ('a',1), ('b',2), ('b2',2), ('c',3), ('d',4);
    insert into price_snapshots select id, 'cardmarket', 'normal', 'EUR', 5, current_date from tcg_cards where id <> 'e';
    insert into price_snapshots values ('a','tcgplayer','normal','USD',9,current_date), ('e','cardmarket','normal','EUR',2,current_date - 14);
    set check_function_bodies = off;
  `);
  await pg.exec(first);
  await pg.exec(`create materialized view price_reference_mat as select b.card_id, b.currency, b.amount from price_reference_best(null) b;
    create unique index price_reference_mat_card_id_idx on price_reference_mat (card_id)`);
  return pg;
}
const kind = async pg => (await pg.query(`select relkind::text k from pg_class where oid = 'price_reference_mat'::regclass`)).rows[0].k;
const refresh = async pg => (await pg.query('select price_reference_refresh() v')).rows[0].v;
const table = async pg => (await pg.query('select card_id, currency, amount::float8 from price_reference_mat order by 1')).rows;
const truth = async pg => (await pg.query('select card_id, currency, amount::float8 from price_reference_best(null) order by 1')).rows;

test('參考價只重算有變動的卡，結果和整份重算相同', async () => {
  const pg = await open();
  try {
    await pg.exec(up);
    await pg.exec(up);
    assert.equal(await kind(pg), 'r');
    assert.equal(await refresh(pg), true, '觸發器裝好後先整份重算一次');
    assert.equal(await refresh(pg), false);
    // [說明, SQL, 這一輪要不要重算, 哪些卡的價格會變]
    for (const [name, sql, recompute, changed] of [
      ['新價格', `insert into price_snapshots values ('b','cardmarket','','EUR',1,current_date), ('new','tcgplayer','','USD',3,current_date)`, true, ['new']],
      ['改價格', `update price_snapshots set amount = 7 where card_id = 'b' and variant = 'normal'`, true, ['b']],
      ['刪價格', `delete from price_snapshots where card_id = 'new'`, true, ['new']],
      ['只動時間的對照', `insert into price_product_links values ('a',1) on conflict (card_id) do update set product_id = excluded.product_id, updated_at = now()`, false, []],
      ['卡片改別的欄位', `update tcg_cards set name = 'x'`, false, []],
      ['對照改成和別張卡共用', `update price_product_links set product_id = 1 where card_id = 'c'`, true, ['a', 'c']],
      ['對照不再共用', `update price_product_links set product_id = 9 where card_id = 'c'`, true, ['a', 'c']],
      ['新增對照而共用', `insert into price_product_links values ('e',4)`, true, ['d', 'e']],
      ['刪掉對照', `delete from price_product_links where card_id = 'e'`, true, ['d', 'e']],
      ['同一張卡的兩個版本拆開', `update tcg_cards set canonical_id = null where id = 'b2'`, true, ['b', 'b2']],
      ['刪掉共用的那張卡', `delete from tcg_cards where id = 'b2'`, true, ['b', 'b2']],
      ['窗口外的舊價格', `insert into price_snapshots values ('a','cardmarket','holo','EUR',1,current_date - 40); delete from price_snapshots where snapshot_date = current_date - 40`, false, []],
      ['清空對照表', 'truncate price_product_links', true, null]
    ]) {
      const before = await table(pg);
      await pg.exec(sql);
      assert.equal(await refresh(pg), recompute, name);
      const after = await table(pg);
      assert.deepEqual(after, await truth(pg), name);
      const ids = [...new Set([...before, ...after].map(row => row.card_id))].filter(id => JSON.stringify(before.find(r => r.card_id === id)) !== JSON.stringify(after.find(r => r.card_id === id)));
      if (changed) assert.deepEqual(ids.sort(), changed, name);
    }
    // 換日：昨天還在 14 天內、今天掉出去的價格要消失，不必整份重算。
    await pg.exec(`insert into price_reference_mat values ('old','EUR',1); insert into price_snapshots values ('old','cardmarket','normal','EUR',1,current_date - 15);
      update price_reference_state set refreshed_at = now() - interval '1 day'`);
    assert.equal(await refresh(pg), true);
    assert.deepEqual(await table(pg), await truth(pg));
    // 掉出窗口的那筆在重整之前就被刪掉，也要記得。
    await pg.exec(`insert into price_reference_mat values ('old','EUR',1); update price_reference_state set refreshed_at = now() - interval '1 day'; delete from price_snapshots where card_id = 'old'`);
    assert.equal(await refresh(pg), true);
    assert.deepEqual(await table(pg), await truth(pg));
    // 只改挑價規則、資料沒動，也要整份重算。
    await pg.exec((await pg.query(`select replace(pg_get_functiondef('price_reference_best'::regproc), 'current_date - 14', 'current_date - 13') d`)).rows[0].d);
    assert.equal(await refresh(pg), true);
    assert.deepEqual(await table(pg), await truth(pg));
  } finally { await pg.close(); }
});

test('每天第一次整份重算：漏算會自己修好並記下差幾列，該變的不算漏算', async () => {
  const pg = await open();
  const drift = async () => (await pg.query('select drift_rows as rows, drift_at = refreshed_at as now from price_reference_state')).rows[0];
  const nextDay = () => pg.exec(`update price_reference_state set refreshed_at = now() - interval '1 day'`);
  try {
    await pg.exec(up);
    // 第一次整份重算是為了補裝觸發器之前的變動，不是漏算。
    await pg.exec(`update price_reference_mat set amount = 99 where card_id = 'a'`);
    assert.equal(await refresh(pg), true);
    assert.deepEqual(await table(pg), await truth(pg));
    assert.equal((await drift()).rows, null);
    // 換日時同時有正常的新價格、改對照和過期價格，都不算漏算。
    await pg.exec(`insert into price_snapshots values ('new','tcgplayer','','USD',3,current_date), ('old','cardmarket','normal','EUR',1,current_date - 15);
      insert into price_reference_mat values ('old','EUR',1); update price_product_links set product_id = 1 where card_id = 'c'`);
    await nextDay();
    assert.equal(await refresh(pg), true);
    assert.deepEqual(await table(pg), await truth(pg));
    assert.equal((await drift()).rows, null);
    // 觸發器關掉：改價沒記到、一列被改壞、一列不見、一列多出來。
    for (const name of ['price_snapshots', 'price_product_links', 'tcg_cards']) await pg.exec(`alter table ${name} disable trigger user`);
    await pg.exec(`update price_snapshots set amount = 8 where card_id = 'd'; update price_reference_mat set amount = 77 where card_id = 'e';
      delete from price_reference_mat where card_id = 'new'; insert into price_reference_mat values ('ghost','EUR',1)`);
    assert.equal(await refresh(pg), false, '同一天的增量看不到');
    assert.notDeepEqual(await table(pg), await truth(pg));
    await nextDay();
    assert.equal(await refresh(pg), true);
    assert.deepEqual(await table(pg), await truth(pg));
    assert.deepEqual(await drift(), { rows: 4, now: true });
    // 之後沒有漏算的那天，紀錄要留著。
    await nextDay();
    assert.equal(await refresh(pg), true, '沒有變動也每天整份算一次');
    assert.deepEqual(await drift(), { rows: 4, now: false });
    assert.equal(await refresh(pg), false, '同一天只整份算一次');
  } finally { await pg.close(); }
});

test('第二批 migration 復原後回到第一批的狀態，可再套用', async () => {
  const pg = await open();
  try {
    const shape = async () => (await pg.query(`select p.proname, p.prosrc, l.lanname from pg_proc p join pg_language l on l.oid = p.prolang where p.pronamespace = 'public'::regnamespace and p.proname in ('price_reference_refresh', 'price_reference_note') order by 1`)).rows;
    const before = await shape(), prices = await table(pg);
    await pg.exec(up);
    await pg.exec(down);
    await pg.exec(down);
    assert.equal(await kind(pg), 'm');
    assert.deepEqual(await shape(), before);
    assert.deepEqual(await table(pg), prices);
    assert.equal((await pg.query(`select count(*)::int n from pg_trigger where not tgisinternal`)).rows[0].n, 0);
    assert.equal(await refresh(pg), true, '第一批的重整函式能用');
    await pg.exec(up);
    assert.equal(await kind(pg), 'r');
  } finally { await pg.close(); }
});

test('清理與還原價格的腳本：套用第二批前後都能重整參考價', async () => {
  const pg = await open();
  try {
    for (const amount of [11, 12]) {
      await pg.exec(`update price_snapshots set amount = ${amount} where card_id = 'b'`);
      await pg.exec(REFRESH_REFERENCE_SQL);
      assert.equal((await table(pg)).find(row => row.card_id === 'b').amount, amount);
      await pg.exec(up);
    }
    assert.equal(await kind(pg), 'r');
  } finally { await pg.close(); }
});
