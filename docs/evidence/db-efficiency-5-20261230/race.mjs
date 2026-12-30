// 雙連線測試（本機 Postgres 17，不連正式庫）：稀有度數量的 migration 和正在跑的發布誰先誰後，篩選選項都要和即時計算相同。
//   PG=<pg 套件的 index 路徑> PGPORT=54917 node docs/evidence/db-efficiency-5-20261230/race.mjs
// 需要一個空的本機 Postgres 17（使用者 postgres、不用密碼），會建立並刪除資料庫 race5。正式庫的 schema 用 supabase/ip2 那份，兩庫的瀏覽函式相同。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const { default: pg } = await import(process.env.PG ? pathToFileURL(process.env.PG).href : 'pg');
const read = path => readFileSync(new URL(`../../../supabase/${path}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const conf = { host: '127.0.0.1', port: Number(process.env.PGPORT || 5432), user: 'postgres' };
const open = async database => { const c = new pg.Client({ ...conf, database }); await c.connect(); return c; };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const NAME = '20261230191000_browse_facet_rarity_sets', up = read(`migrations/${NAME}.sql`), down = read(`rollback/${NAME}.down.sql`);
const unlocked = up.replace(/do \$\$ declare g text;[\s\S]*?end \$\$;\n/, ''); // 審查時的版本：沒有鎖
assert.notEqual(unlocked, up);

const admin = await open('postgres');
for (const role of ['anon', 'authenticated', 'service_role']) await admin.query(`do $$ begin create role ${role}; exception when duplicate_object or unique_violation then null; end $$`);
let next = 1000;
async function scenario(name, run) {
  await admin.query('drop database if exists race5'); await admin.query('create database race5 template template0');
  const c = await open('race5'), p = await open('race5'), m = await open('race5');
  try {
    await c.query(`create schema extensions; create schema cron; create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint'; set search_path = public, extensions`);
    await c.query(read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, ''));
    await c.query(read('migrations/20261129150000_browse_keys_cron_builds_stale.sql').replace(/^\s*select cron\..*$/gm, ''));
    await c.query(`create table public.card_other_versions (id int);
      insert into public.tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','a','a','a'), ('union-arena','b','b','b') on conflict do nothing;
      insert into public.tcg_series (id, game_id, official_code, name_zh, name_en, region) values ('s1','yugioh','S1','一','S1','JP'), ('s2','union-arena','S2','二','S2','JP')`);
    const seed = (game, count) => c.query(`with n as (select generate_series(${next}, ${(next += count) - 1}) n), k as (
        insert into public.tcg_cards (id, game_id, series_id, official_card_number, rarity, name_zh, canonical_id, metadata, source, provider_id)
        select 'c'||n, '${game}', '${game === 'yugioh' ? 's1' : 's2'}', 'N-'||n, (array['C','SR','UR'])[n%3+1], '卡'||n, 'c'||n, '{}', 't', 'p'||n from n returning id)
      select count(*) from k`);
    const facets = async kind => (await c.query(`select g, public.browse_cards_facets${kind}(g, null, '[]'::jsonb) v from unnest(array['yugioh','union-arena']) g`)).rows;
    const stored = async () => (await c.query(`select count(*)::int n from public.browse_key_facets where kind = 'raws' and game_id = 'yugioh'`)).rows[0].n;
    const hooked = async () => (await c.query(`select prosrc like '%browse_store_rarity_sets%' h from pg_proc where proname = 'browse_refresh_keys_publish'`)).rows[0].h;
    await seed('yugioh', 60); await seed('union-arena', 30);
    for (const g of ['yugioh', 'union-arena']) { await c.query('select public.browse_refresh_keys_build($1)', [g]); await c.query('select public.browse_refresh_keys_publish($1)', [g]); }
    const attempt = sql => m.query(sql).then(() => null, async error => { await m.query('rollback'); return error.message; });
    const fresh = async () => assert.deepEqual(await facets(''), await facets('_live'));
    console.log(name, '→', await run({ c, p, m, seed, facets, stored, hooked, attempt, fresh }));
  } finally { for (const x of [c, p, m]) await x.end(); }
}

await scenario('1 沒有鎖、舊發布先開始', async ({ p, seed, facets, stored, attempt, c }) => {
  await seed('yugioh', 30); await c.query(`select public.browse_refresh_keys_build('yugioh')`);
  await p.query('begin'); await p.query(`select public.browse_refresh_keys_publish('yugioh')`);
  assert.equal(await attempt(unlocked), null);
  await p.query('commit');
  assert.notDeepEqual(await facets(''), await facets('_live'));
  return `重現審查說的問題：留下 ${await stored()} 列舊世代，篩選數量和實際不同`;
});

for (const [label, start] of [['單一遊戲發布', p => p.query(`select public.browse_refresh_keys_publish('yugioh')`)], ['每小時的工作（重建加發布）', p => p.query('select public.browse_publish_pending_keys()')]]) {
  await scenario(`2 有鎖、${label}先開始`, async ({ c, p, seed, stored, hooked, attempt, fresh }) => {
    await seed('yugioh', 30); if (label === '單一遊戲發布') await c.query(`select public.browse_refresh_keys_build('yugioh')`);
    await p.query('begin'); await start(p);
    const t = performance.now(), message = await attempt(up), ms = Math.round(performance.now() - t);
    assert.match(message, /yugioh 正在重建或發布/);
    assert.deepEqual([await stored(), await hooked()], [0, false], '整筆沒有改動');
    await p.query('commit'); await fresh();
    assert.equal(await attempt(up), null); await fresh();
    assert.ok(await stored() > 0);
    return `${ms} 毫秒就失敗、沒有改動；發布完再跑一次成功，數量正確`;
  });

  await scenario(`3 migration 先、${label}後（舊版函式已經開始等鎖）`, async ({ c, p, m, seed, stored, hooked, fresh }) => {
    await seed('yugioh', 30); if (label === '單一遊戲發布') await c.query(`select public.browse_refresh_keys_build('yugioh')`);
    await m.query(up.slice(0, up.lastIndexOf('commit;')));
    const running = start(p); await sleep(400);
    assert.equal((await c.query(`select count(*)::int n from pg_locks where locktype = 'advisory' and not granted`)).rows[0].n, 1, '發布真的在等');
    await m.query('commit'); await running; await fresh();
    const after = await stored();
    assert.equal(await hooked(), true);
    await seed('yugioh', 15); await fresh();
    await p.query('select public.browse_publish_pending_keys()'); await fresh();
    assert.ok(await stored() > 0);
    return `發布等到 migration 結束才繼續，數量正確（先算好的列剩 ${after}，沒有就逐張算）；再下一次發布後補齊並正確`;
  });
}

await scenario('4 復原檔、發布先開始', async ({ c, p, seed, hooked, attempt, fresh, stored }) => {
  assert.equal(await attempt(up), null);
  await seed('yugioh', 30); await c.query(`select public.browse_refresh_keys_build('yugioh')`);
  await p.query('begin'); await p.query(`select public.browse_refresh_keys_publish('yugioh')`);
  assert.match(await attempt(down), /正在重建或發布/); await p.query('commit');
  assert.equal(await hooked(), true); await fresh();
  assert.equal(await attempt(down), null); await fresh();
  assert.deepEqual([await stored(), await hooked()], [0, false]);
  return '擋下、沒有改動；發布完再復原成功';
});
await admin.query('drop database race5'); await admin.end();
