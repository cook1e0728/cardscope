// 用合成資料（主庫約正式庫一半張數、第二庫接近正式庫，列寬相近）比較第三批改前、改後讀取的資料頁數與內容。不連任何資料庫。
// 用法：node docs/evidence/db-efficiency-3-20261226/bench.mjs [main|ip2]
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); // Windows 會把背景的 node 降速到約四分之一
const which = process.argv[2] || 'main', main = which === 'main';
const read = path => readFileSync(new URL(`../../../supabase/${path}`, import.meta.url), 'utf8');
const up = read(main ? 'migrations/20261227210000_db_efficiency_3.sql' : 'ip2/20261227213000_db_efficiency_3.sql');
const down = read(main ? 'rollback/20261227210000_db_efficiency_3.down.sql' : 'rollback/20261227213000_ip2_db_efficiency_3.down.sql');
const pg = new PGlite({ extensions: { pg_trgm } });
await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
  create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
await pg.exec(read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, ''));
if (main) await pg.exec('create table public.card_other_versions (id int)');
const games = main ? { pokemon: 27000, onepiece: 6800, 'dragonball-fw': 4660, 'weiss-schwarz': 2700, haikyuu: 745 } : { yugioh: 20000, 'union-arena': 9000 };
const source = { 'dragonball-fw': 'dbs-fw-official', 'weiss-schwarz': 'weiss-schwarz-official', haikyuu: 'haikyu-official' };
for (const id of Object.keys(games)) {
  await pg.query(`insert into public.tcg_games (id, name_en, name_zh, name_ja) values ($1,$1,$1,$1) on conflict do nothing`, [id]);
  await pg.query(`insert into public.tcg_series (id, game_id, official_code, name_en, region) select $1||'-s'||g, $1, 'S'||g, 'S'||g, 'JP' from generate_series(1,200) g`, [id]);
}
await pg.exec(`create temp table seed as select row_number() over (order by md5(game||n)) o, game, n, case when game = 'pokemon' and n <= 10000 then 'pokemontcg' else src end src from (values ${Object.entries(games).map(([g, n]) => `('${g}',${n},'${source[g] || g + '-official'}')`).join(',')}) v(game, total, src) cross join lateral generate_series(1, v.total) n;
  alter table public.tcg_cards disable trigger all;
  insert into public.tcg_cards (id, game_id, series_id, official_card_number, rarity, name_zh, name_ja, name_en, canonical_id, metadata, source, provider_id, search_text)
    select case when src='pokemontcg' then 'pokemon-pokemontcg-' else game||'-' end||md5(game||n), game, game||'-s'||(n%200+1), lpad((n%300)::text,3,'0')||'/'||(n%200), (array['C','U','R','SR','SAR'])[n%5+1], '卡'||n, 'カード'||n, 'Card '||n,
      case when src='pokemontcg' and n%70=0 then 'pokemon-jp-'||n when src='pokemontcg' then 'pokemon-pokemontcg-'||md5(game||n) else game||'-'||md5(game||n) end, jsonb_build_object('x', repeat(md5(n::text), 8)), src, 'p'||n, '卡'||n||' '||repeat(md5(n::text||'s'), 4) from seed order by o;
  insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, source, provider_id, metadata)
    select case when src='pokemontcg' then 'pokemon-pokemontcg-' else game||'-' end||md5(game||n), game||'-s'||(n%200+1), r, 'x', 'S', n::text, (array['C','U','R','SR','SAR'])[n%5+1], src, r||n, jsonb_build_object('x', repeat(md5(n::text), 6))
    from seed cross join lateral (select (array['JP','TW','US'])[n%3+1] r union select 'JP' where n%5=0) z order by md5(n::text||r);
`);
await pg.exec('vacuum analyze');
await pg.exec('set random_page_cost = 1.1'); // 和正式庫相同
const list = Object.keys(games);
const calls = {
  '列表 有版本 第 1 頁': `select public.browse_cards_page('${list[0]}',48,0,false,'JP')`,
  '列表 有版本 第 5 頁 倒序': `select public.browse_cards_page('${list[0]}',48,192,true,'JP')`,
  '列表 不分版本': `select public.browse_cards_page('${list[1]}',48,48,false,null)`,
  '列表 沒有這個版本': `select public.browse_cards_page('${list[1]}',48,0,false,'XX')`,
  '篩選 名稱排序': `select public.browse_cards_filtered_mat('${list[0]}','JP',null,'name-asc',48,0,'[]')`,
  '篩選 稀有度': `select public.browse_cards_filtered_mat('${list[0]}',null,'SR','number-desc',48,96,'[{"raw":"SR","code":"SR","token":"SR","rank":1}]')`,
  '篩選選項': `select public.browse_cards_facets_mat('${list[0]}','JP','[]')`
};
const blocks = plan => plan['Shared Hit Blocks'] + plan['Shared Read Blocks'];
async function measure() {
  const out = {};
  for (const [name, sql] of Object.entries(calls)) {
    const { rows } = await pg.query(sql), text = JSON.stringify(Object.values(rows[0])[0]);
    const times = []; let hit;
    for (let i = 0; i < 3; i++) { const plan = (await pg.query(`explain (analyze, buffers, format json) ${sql}`)).rows[0]['QUERY PLAN'][0]; times.push(plan['Execution Time']); hit = blocks(plan.Plan); }
    out[name] = { hash: createHash('md5').update(text).digest('hex'), blocks: hit, ms: Math.round(times.sort((a, b) => a - b)[1]) };
  }
  return out;
}
const rebuild = async () => { const ms = []; await pg.exec('truncate public.browse_card_keys_mat'); for (const g of list) { const t = performance.now(); await pg.query('select public.browse_refresh_keys_build($1)', [g]); ms.push(Math.round(performance.now() - t)); await pg.query('select public.browse_refresh_keys_publish($1)', [g]); } await pg.exec('vacuum analyze public.browse_card_keys_mat'); return ms; };
await pg.exec(down); console.log('重建索引 改前 ms', await rebuild());
const before = await measure();
const keys = async () => (await pg.query(`select md5(string_agg((to_jsonb(k) - 'gen')::text, '|' order by k.id collate "C")) h from public.browse_card_keys_mat k`)).rows[0].h;
const keysBefore = await keys();
await pg.exec(up); console.log('重建索引 改後 ms', await rebuild());
const after = await measure();
console.log('瀏覽索引內容相同', keysBefore === await keys());
for (const name of Object.keys(calls)) console.log(name, '內容相同', before[name].hash === after[name].hash, '資料頁', before[name].blocks, '→', after[name].blocks, 'ms', before[name].ms, '→', after[name].ms);
if (main) {
  const page = async (label, sql, params) => {
    const text = `prepare q as ${sql}`; await pg.exec(text);
    const plan = (await pg.query(`explain (analyze, buffers, format json) execute q(${params})`)).rows[0]['QUERY PLAN'][0]; await pg.exec('deallocate q');
    console.log(label, '資料頁', blocks(plan.Plan), 'ms', Math.round(plan['Execution Time']));
  };
  const cards = 'select id, official_card_number, name_ja, rarity from public.tcg_cards where source = $1', prints = 'select id, provider_id from public.tcg_printings where source = $1';
  const ids = async (sql, order) => { const all = []; for (let offset = 0; ; offset += 1000) { const { rows } = await pg.query(`${sql} order by ${order} limit 1000 offset ${offset}`); all.push(...rows.map(r => r.id)); if (rows.length < 1000) return all; } };
  for (const [game, src] of Object.entries(source)) {
    const oldC = await ids(cards.replace('$1', `'${src}'`), 'id'), newC = await ids(`${cards.replace('$1', `'${src}'`)} and game_id = '${game}'`, 'official_card_number, id');
    const oldP = await ids(prints.replace('$1', `'${src}'`), 'id'), newP = await ids(prints.replace('$1', `'${src}'`), 'provider_id, id');
    console.log('同步讀取', src, '同一批列', JSON.stringify(oldC.sort()) === JSON.stringify(newC.sort()) && JSON.stringify(oldP.map(String).sort()) === JSON.stringify(newP.map(String).sort()), oldC.length, oldP.length);
  }
  for (const src of ['dbs-fw-official', 'haikyu-official']) {
    const game = Object.keys(source).find(g => source[g] === src);
    await page(`卡片 ${src} 改前`, `${cards} order by id limit $2 offset $3`, `'${src}',1000,0`);
    await page(`卡片 ${src} 改後`, `${cards} and game_id = $4 order by official_card_number, id limit $2 offset $3`, `'${src}',1000,0,'${game}'`);
    await page(`版本 ${src} 改前`, `${prints} order by id limit $2 offset $3`, `'${src}',1000,0`);
    await page(`版本 ${src} 改後`, `${prints} order by provider_id, id limit $2 offset $3`, `'${src}',1000,0`);
  }
  const links = `select id, canonical_id from public.tcg_cards where source = $1 and not canonical_id like $2 order by id limit $3 offset $4`;
  await page('美日連結 改後', links, `'pokemontcg','pokemon-pokemontcg-%',1000,0`);
  await pg.exec('drop index public.tcg_cards_pokemontcg_linked_idx'); await page('美日連結 改前', links, `'pokemontcg','pokemon-pokemontcg-%',1000,0`);
}
await pg.close();
