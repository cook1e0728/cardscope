// 漲跌榜改前、改後讀取的資料頁數與內容（14.1 萬列快照，和正式庫同量級）。不連任何資料庫。
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { PGlite } from '@electric-sql/pglite';
os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); // Windows 會把背景的 node 降速到約四分之一
const fn = path => { const sql = readFileSync(new URL(`../../../supabase/${path}`, import.meta.url), 'utf8'), a = sql.search(/create or replace function public\.price_movers/i); return sql.slice(a, sql.indexOf('$function$;', a) + 11); };
const pg = new PGlite();
await pg.exec(`create table tcg_series (id text primary key, official_code text, name_zh text, name_ja text, name_en text);
  create table tcg_cards (id text primary key, series_id text, name_zh text, name_ja text, name_en text, official_card_number text);
  create table tcg_printings (id bigint primary key, card_id text, local_card_number text, image_url text);
  create table card_images (id bigint primary key, card_id text, image_url text, image_rights_status text, is_primary boolean);
  create table price_snapshots (card_id text, provider text, variant text, currency text, snapshot_date date, amount numeric(12,2), observed_at timestamptz default now(), created_at timestamptz default now(), primary key (card_id, provider, variant, snapshot_date));
  create function price_products_shared(p text[]) returns setof text language sql stable as $$ select md5((n * 7)::text) from generate_series(1, 300) n $$;
  insert into tcg_cards select md5(n::text), null, '卡'||n, null, 'Card', n::text from generate_series(1,9000) n;
  insert into price_snapshots select md5(n::text), p, 'normal', case p when 'cardmarket' then 'EUR' else 'USD' end, current_date - d, 1 + n % 60 + round((random() * 6)::numeric, 2)
    from generate_series(17, 0, -1) d, generate_series(1,9000) n, unnest(array['cardmarket','tcgplayer']) p where random() < 0.435 order by d desc, random();`);
await pg.exec('vacuum analyze'); await pg.exec('set random_page_cost = 1.1');
const sql = 'select * from public.price_movers(14, 5, 20)', seen = [];
for (const [name, path] of [['改前', 'rollback/20261227210000_db_efficiency_3.down.sql'], ['改後', 'migrations/20261227210000_db_efficiency_3.sql']]) {
  await pg.exec(fn(path)); seen.push(JSON.stringify((await pg.query(sql)).rows));
  const plan = (await pg.query(`explain (analyze, buffers, format json) ${sql}`)).rows[0]['QUERY PLAN'][0];
  console.log('漲跌榜', name, '資料頁', plan.Plan['Shared Hit Blocks'] + plan.Plan['Shared Read Blocks'], 'ms', Math.round(plan['Execution Time']));
}
console.log('列數', (await pg.query('select count(*)::int n from price_snapshots')).rows[0].n, '內容相同', seen[0] === seen[1], '上榜', JSON.parse(seen[0]).length);
await pg.close();
