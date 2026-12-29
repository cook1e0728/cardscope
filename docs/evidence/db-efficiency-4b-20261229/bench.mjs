// 這批改前、改後的資料頁數、毫秒、內容與索引大小。不連任何資料庫。用法：node docs/evidence/db-efficiency-4b-20261229/bench.mjs [snapshot|movers]
import { readFileSync } from 'node:fs';
import os from 'node:os';
import { PGlite } from '@electric-sql/pglite';
os.setPriority(os.constants.priority.PRIORITY_ABOVE_NORMAL); // Windows 會把背景的 node 降速到約四分之一
const read = path => readFileSync(new URL(`../../../supabase/${path}`, import.meta.url), 'utf8');
const pg = new PGlite(), only = process.argv[2];
await pg.exec(`create table card_other_versions (id int);
  create table tcg_series (id text primary key, official_code text, name_zh text, name_ja text, name_en text);
  create table tcg_cards (id text primary key, series_id text, game_id text, name_zh text, name_ja text, name_en text, official_card_number text, pad text);
  create table tcg_printings (id bigint primary key, card_id text, source text, provider_id text, region text, local_set_code text, local_card_number text, image_url text, unique (source, provider_id));
  create table card_images (id bigint primary key, card_id text, image_url text, image_rights_status text, is_primary boolean);
  create table price_snapshots (card_id text, provider text, variant text, currency text, snapshot_date date, amount numeric(12,2), observed_at timestamptz default now(), created_at timestamptz default now(), primary key (card_id, provider, variant, snapshot_date));
  create function price_products_shared(p text[]) returns setof text language sql stable as $$ select md5((n * 7)::text) from generate_series(1, 300) n $$;`);
const explain = async sql => { const { rows } = await pg.query(`explain (analyze, buffers, format json) ${sql}`), plan = rows[0]['QUERY PLAN'][0]; return { hit: plan.Plan['Shared Hit Blocks'] + plan.Plan['Shared Read Blocks'], ms: plan['Execution Time'] }; };

if (only !== 'movers') {
  // 列數、來源張數、來源之間的間隔和正式庫同量級（12-29：92,791 列，tcgdex-ja 10,394、pokemontcg 20,776）
  await pg.exec(`insert into tcg_printings select n, 'pokemon-card-'||md5(n::text), s, case when s = 'other' then 'official-' else 'set-' end||n, case s when 'pokemontcg' then 'US' else 'JP' end, 'S'||(n % 170), (n % 200)::text, 'https://images.example.com/cards/'||md5(n::text)||'/high.webp'
      from generate_series(1, 92791) n cross join lateral (select case when n between 4284 and 24453 or n between 92000 and 92605 then 'pokemontcg' when n between 38000 and 47999 or n between 80000 and 80393 then 'tcgdex-ja' else 'other' end s) x;
    insert into tcg_cards select card_id, 's', 'pokemon', '卡', 'カード', 'Card', id::text, repeat('x', 420) from tcg_printings order by md5(id::text);`);
  await pg.exec('vacuum analyze'); await pg.exec('set random_page_cost = 1.1');
  const cols = 'p.id, p.card_id, p.source, p.provider_id, p.region, p.local_set_code, p.local_card_number';
  const join = `left join lateral (select c.game_id, c.name_ja, c.name_en from tcg_cards c where c.id = p.card_id limit 1) c on true`;
  const sets = `'{${Array.from({ length: 170 }, (_, n) => `S${n}`).join(',')}}'::text[]`;
  const round = async (where, card) => { // 照快照程式的分頁走完一整輪
    let after = 0, hit = 0, ms = 0, worst = 0, pages = 0; const ids = [];
    for (;;) {
      const sql = `select ${cols}${card ? ', row_to_json(c.*) card' : ''} from tcg_printings p ${card ? join : ''} where ${where} and p.id > ${after} order by p.id limit 1000`;
      const cost = await explain(sql), { rows } = await pg.query(sql);
      pages++; hit += cost.hit; ms += cost.ms; worst = Math.max(worst, cost.hit); ids.push(...rows.map(row => row.id));
      if (rows.length < 1000) return { pages, hit, worst, ms: Math.round(ms), ids: ids.join() };
      after = rows.at(-1).id;
    }
  };
  const ja = `p.source = 'tcgdex-ja'`, us = `p.source = 'pokemontcg' and p.region = 'US' and p.local_set_code = any(${sets})`;
  const show = (name, r) => console.log(name, r.pages, '頁', '資料頁共', r.hit, '最多的一頁', r.worst, 'ms', r.ms);
  const a = await round(ja, true), b = await round(ja, false), c = await round(us, true);
  const t = Date.now(); await pg.exec(read('migrations/20261229101000_printings_snapshot_idx.sql')); const built = Date.now() - t;
  const d = await round(ja, false), e = await round(us, true);
  show('tcgdex-ja 改前        ', a); show('tcgdex-ja 不查卡片表  ', b); show('tcgdex-ja 再加小索引  ', d); show('pokemontcg 改前       ', c); show('pokemontcg 加小索引   ', e);
  console.log('順序相同', a.ids === b.ids && b.ids === d.ids && c.ids === e.ids, '建索引 ms', built, '索引 KiB', (await pg.query(`select indexrelname n, pg_relation_size(indexrelid) / 1024 kib from pg_stat_user_indexes where indexrelname like 'tcg_printings_%_id_idx'`)).rows.map(row => `${row.n} ${row.kib}`).join('、'));
  await pg.exec('truncate tcg_cards, tcg_printings');
}
if (only !== 'snapshot') {
  await pg.exec(`insert into tcg_cards (id, name_zh, name_en, official_card_number) select md5(n::text), '卡'||n, 'Card', n::text from generate_series(1,9000) n;
    insert into price_snapshots select md5(n::text), p, 'normal', case p when 'cardmarket' then 'EUR' else 'USD' end, current_date - d, 0.5 + n % 9 * 1.0 + round((random() * 2)::numeric, 2)
      from generate_series(17, 0, -1) d, generate_series(1,9000) n, unnest(array['cardmarket','tcgplayer']) p where random() < 0.435 order by d desc, random();`);
  await pg.exec('vacuum analyze'); await pg.exec(`set random_page_cost = 1.1; set work_mem = '2184kB'`);
  const seen = [], ms = [[], []], versions = [read('rollback/20261229100000_price_movers_prefilter.down.sql'), read('migrations/20261229100000_price_movers_prefilter.sql')];
  for (let turn = 0; turn < 3; turn++) for (const [n, sql] of versions.entries()) { await pg.exec(sql); seen.push(JSON.stringify((await pg.query('select * from public.price_movers(14, 5, 20)')).rows)); ms[n].push(Math.round((await explain('select * from public.price_movers(14, 5, 20)')).ms)); }
  console.log('漲跌榜 改前 ms', ms[0].join('、'), '改後 ms', ms[1].join('、'), '內容相同', new Set(seen).size === 1, '上榜', JSON.parse(seen[0]).length);
}
await pg.close();
