import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { browseRarityRank, buildBrowsePage, rarityCanonicalToken } from '../providers/catalog-core.mjs';
import { rarityCanonicalCode } from '../providers/normalize.mjs';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const rarityUp = read('ip2/20261227220000_browse_printing_rarity_order.sql');
const rarityDown = read('rollback/20261227220000_ip2_browse_printing_rarity_order.down.sql');
const namesUp = read('migrations/20261227223000_fix_dragonball_html_entities.sql');
const namesDown = read('rollback/20261227223000_fix_dragonball_html_entities.down.sql');

const rarityMap = raws => JSON.stringify(raws.map(raw => {
  const code = rarityCanonicalCode('yugioh', raw), rank = code ? browseRarityRank('yugioh', code) : Number.MAX_SAFE_INTEGER;
  return { raw, code, token: code ? rarityCanonicalToken('yugioh', code) : null, rank: rank === Number.MAX_SAFE_INTEGER ? null : rank };
}));

// 第二庫：結構加上資料庫效率第三批（20261227213000），就是這支 SQL 要疊上去的狀態。
async function secondDb() {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
  await pg.exec(read('ip2/20261114120000_ip2_catalog_schema.sql').replace(/^create extension if not exists pg_cron;$/m, ''));
  await pg.exec(read('ip2/20261202080000_ip2_catch_up_main_1129_1130.sql'));
  await pg.exec(read('ip2/20261227213000_db_efficiency_3.sql'));
  await pg.exec(`insert into public.tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','a','a','a'), ('union-arena','b','b','b') on conflict do nothing;
    insert into public.tcg_series (id, game_id, official_code, name_en, region) values ('s','yugioh','S','S','JP'), ('u','union-arena','U','U','JP');`);
  return pg;
}

test('buildBrowsePage uses on-screen Yu-Gi-Oh! printing rarity for all-cards (seriesId=null)', () => {
  const cards = [
    {
      id: 'ygo-a',
      game: 'yugioh',
      officialCardNumber: 'A-001',
      rarity: 'Quarter Century Secret Rare'
    },
    {
      id: 'ygo-b',
      game: 'yugioh',
      officialCardNumber: 'B-001',
      rarity: 'Ultra Rare'
    },
    {
      id: 'ygo-c',
      game: 'yugioh',
      officialCardNumber: 'C-001',
      rarity: 'Quarter Century Secret Rare'
    }
  ];
  const printingByCard = new Map([
    ['ygo-a', [
      { id: 1, cardId: 'ygo-a', region: 'JP', seriesId: 's-jp', localCardNumber: 'JP001', rarity: 'Quarter Century Secret Rare', releaseDate: '2024-01-01' },
      { id: 2, cardId: 'ygo-a', region: 'US', seriesId: 's-us', localCardNumber: 'EN001', rarity: 'Ultra Rare', releaseDate: '2024-02-01' }
    ]],
    ['ygo-b', [
      { id: 3, cardId: 'ygo-b', region: 'US', seriesId: 's-us2', localCardNumber: 'EN002', rarity: 'Quarter Century Secret Rare', releaseDate: '2024-03-01' }
    ]],
    ['ygo-c', [
      { id: 4, cardId: 'ygo-c', region: 'JP', seriesId: 's-jp2', localCardNumber: 'JP003', rarity: 'Quarter Century Secret Rare', releaseDate: '2024-01-01' },
      { id: 5, cardId: 'ygo-c', region: 'US', seriesId: 's-us3', localCardNumber: 'EN003', rarity: '', releaseDate: '2024-02-01' }
    ]]
  ]);

  const usOrdered = buildBrowsePage(cards, {
    seriesId: null,
    region: 'US',
    sort: 'rarity-desc',
    printingByCard
  });
  assert.deepEqual(usOrdered.data.map(x => x.id), ['ygo-b', 'ygo-a', 'ygo-c']);

  // Single-region non-Yu-Gi-Oh! games stay card-level when seriesId is null (still sorting -p1 parallel first).
  const dbsNormal = { id: 'dbs-1', game: 'dragonball-fw', officialCardNumber: 'FB01-001', rarity: 'SR' };
  const dbsParallel = { id: 'dbs-1-p1', game: 'dragonball-fw', officialCardNumber: 'FB01-001', rarity: 'SR' };
  const dbsPrintings = new Map([
    ['dbs-1', [{ id: 10, cardId: 'dbs-1', region: 'JP', rarity: 'SR' }]],
    ['dbs-1-p1', [{ id: 11, cardId: 'dbs-1-p1', region: 'JP', rarity: 'SR' }]]
  ]);
  const dbsOrdered = buildBrowsePage([dbsNormal, dbsParallel], { seriesId: null, region: 'JP', sort: 'rarity-desc', printingByCard: dbsPrintings });
  assert.deepEqual(dbsOrdered.data.map(x => x.id), ['dbs-1-p1', 'dbs-1']);
});

test('稀有度排序（第二庫）：照卡牆顯示的印刷排，重建照主鍵寫入，退回到資料庫效率第三批之後的狀態', async () => {
  const pg = await secondDb();
  try {
    await pg.exec(`
      insert into public.tcg_cards (id, canonical_id, game_id, series_id, official_card_number, rarity, name_en, source, provider_id, metadata)
        select x.id, x.id, x.game, x.s, x.num, x.rarity, x.id, 't', x.id, '{}' from (values
          ('y-both-ur', 'yugioh', 's', '1000001', 'Quarter Century Secret Rare'),
          ('y-us-qcsr', 'yugioh', 's', '1000002', 'Ultra Rare'),
          ('y-us-blank', 'yugioh', 's', '1000003', 'Quarter Century Secret Rare'),
          ('y-us-sr', 'yugioh', 's', '1000004', 'Quarter Century Secret Rare'),
          ('y-no-printing', 'yugioh', 's', '1000005', 'Rare'),
          ('u-sr', 'union-arena', 'u', 'U-1', 'SR'), ('u-r', 'union-arena', 'u', 'U-2', 'R')) x(id, game, s, num, rarity);
      insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, release_date, source, provider_id, metadata)
        select x.id, x.s, x.region, 'x', 'S', x.num, x.rarity, x.d::date, 't', x.num, '{}' from (values
          ('y-both-ur', 's', 'JP', 'JP01', 'Quarter Century Secret Rare', '2024-01-01'),
          ('y-both-ur', 's', 'US', 'EN01', 'Ultra Rare', '2024-02-01'),
          ('y-us-qcsr', 's', 'US', 'EN02', 'Quarter Century Secret Rare', '2024-03-01'),
          ('y-us-blank', 's', 'JP', 'JP03', 'Quarter Century Secret Rare', '2024-01-01'),
          ('y-us-blank', 's', 'US', 'EN03', null, '2024-02-01'),
          ('y-us-sr', 's', 'US', 'EN04', 'Super Rare', '2024-02-01'),
          ('u-sr', 'u', 'JP', 'U-1', 'R', '2024-01-01'), ('u-r', 'u', 'JP', 'U-2', 'UR', '2024-01-01')) x(id, s, region, num, rarity, d);`);
    const rmap = rarityMap(['Quarter Century Secret Rare', 'Ultra Rare', 'Super Rare', 'Rare', 'UR', 'SR', 'R']);
    for (const game of ['yugioh', 'union-arena']) await pg.query('select public.browse_refresh_keys($1)', [game]);
    const ids = async (kind, game, region, sort) => (await pg.query(`select public.browse_cards_filtered_${kind}($1, $2, null, $3, 48, 0, $4::jsonb) r`, [game, region, sort, rmap])).rows[0].r.cards.map(c => c.id);
    const state = async () => ({
      functions: (await pg.query(`select p.oid::regprocedure::text n, pg_get_functiondef(p.oid) d, p.proacl::text a from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname like 'browse%' order by 1`)).rows,
      columns: (await pg.query(`select column_name, data_type from information_schema.columns where table_schema = 'public' and table_name = 'browse_card_keys_mat' order by ordinal_position`)).rows
    });
    const others = async () => { // 這次不該動到的：遊戲王的其他排序、別的遊戲的全部排序
      const out = {};
      for (const [game, sorts] of [['yugioh', []], ['union-arena', ['rarity-desc', 'rarity-asc']]]) for (const region of ['JP', null]) for (const sort of [...sorts, 'number-asc', 'number-desc', 'name-asc', 'name-desc', 'release-asc', 'release-desc']) out[`${game} ${region} ${sort}`] = await ids('mat', game, region, sort);
      return out;
    };
    const before = await state(), beforeOthers = await others(), beforeUs = await ids('mat', 'yugioh', 'US', 'rarity-desc');
    assert.equal(beforeUs.at(-1), 'y-us-qcsr', '改之前：卡片本身的稀有度排最後，雖然畫面上是最稀有的');

    for (let run = 0; run < 2; run++) { // 檔案自己會重建，套用完就要是新順序
      await pg.exec(rarityUp);
      assert.deepEqual(await ids('mat', 'yugioh', 'US', 'rarity-desc'), ['y-us-qcsr', 'y-both-ur', 'y-us-sr', 'y-us-blank']);
      assert.deepEqual(await ids('mat', 'yugioh', 'US', 'rarity-asc'), ['y-us-sr', 'y-both-ur', 'y-us-qcsr', 'y-us-blank']);
      assert.deepEqual(await ids('mat', 'yugioh', null, 'rarity-desc'), ['y-both-ur', 'y-us-qcsr', 'y-us-blank', 'y-us-sr', 'y-no-printing']);
      for (const region of ['US', 'JP', null]) for (const sort of ['rarity-desc', 'rarity-asc']) assert.deepEqual(await ids('live', 'yugioh', region, sort), await ids('mat', 'yugioh', region, sort), `即時算法和索引相同 ${region} ${sort}`);
      assert.deepEqual(await others(), beforeOthers);
    }
    const build = (await state()).functions.find(row => row.n.includes('browse_refresh_keys_build')).d;
    assert.match(build, /from computed c\s+order by c\.id;/, '資料庫效率第三批的寫入順序要留著');
    assert.match(build, /ygo\.shown_raws end as first_raws/, '新排序要的欄位');
    await pg.exec('truncate public.browse_card_keys_mat');
    await pg.query(`select public.browse_refresh_keys('yugioh')`);
    const keyIds = async by => (await pg.query(`select k.id from public.browse_card_keys_mat k order by k.${by}`)).rows.map(row => row.id);
    assert.deepEqual(await keyIds('ctid'), await keyIds('id'));
    await pg.query(`select public.browse_refresh_keys('union-arena')`);

    for (let run = 0; run < 2; run++) {
      await pg.exec(rarityDown);
      assert.deepEqual(await state(), before, '函式、權限、欄位都和套用前一模一樣');
      assert.deepEqual(await ids('mat', 'yugioh', 'US', 'rarity-desc'), beforeUs);
    }
    await pg.exec(rarityUp); // 兩支都要退時：先退這支，再退第三批
    await pg.exec(rarityDown);
    await pg.exec(read('rollback/20261227213000_ip2_db_efficiency_3.down.sql'));
    await pg.query(`select public.browse_refresh_keys('yugioh')`);
    assert.deepEqual(await ids('mat', 'yugioh', 'US', 'rarity-desc'), beforeUs);
    await assert.rejects(() => pg.exec(rarityUp), /要先套用 20261227213000/); await pg.exec('rollback');

    const undone = await state();
    await pg.exec('create table public.card_other_versions (id int)');
    for (const sql of [rarityUp, rarityDown]) { await assert.rejects(() => pg.exec(sql), /--db ip2/); await pg.exec('rollback'); }
    assert.deepEqual(await state(), undone, '放錯庫時什麼都不改');
  } finally { await pg.close(); }
});

test('稀有度排序不比改前慢：同一個資料庫裡新舊函式交錯各跑 40 次，中位數最多慢 10%', async () => {
  const pg = await secondDb();
  try {
    // 和正式庫相近：15,000 張、兩個版本、四十多種稀有度寫法，三成的卡只有一個版本
    const raws = ['Common', 'Rare', 'Super Rare', 'Ultra Rare', 'Secret Rare', 'Ultimate Rare', 'Ghost Rare', 'Starlight Rare', 'Prismatic Secret Rare', 'Quarter Century Secret Rare', 'Platinum Secret Rare', "Collector's Rare", 'Gold Rare', 'Short Print',
      'N', 'R', 'SR', 'UR', 'SE', 'UL', 'GR', 'CR', 'PSE', 'QCSE', 'KC', 'KC+R', 'KC+UR', 'P', 'P+R', 'P+SR', 'P+UR', 'M', 'M+SE', 'NP', 'NR', 'HR', 'EXSE', '20th SE', '10000 SE', 'New', 'Duel Terminal Normal Parallel Rare', 'Mosaic Rare'];
    const rmap = rarityMap(raws), list = `array[${raws.map(raw => `'${raw.replaceAll("'", "''")}'`).join(',')}]`;
    await pg.exec(`
      insert into public.tcg_cards (id, canonical_id, game_id, series_id, official_card_number, rarity, name_en, source, provider_id, metadata)
        select 'yugioh-ygoprodeck-'||g, 'yugioh-ygoprodeck-'||g, 'yugioh', 's', lpad((g * 7919 % 99999989)::text, 8, '0'), (${list})[1 + g % 14], 'Monster '||g, 't', g::text, '{}' from generate_series(1, 15000) g;
      insert into public.tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, release_date, source, provider_id, metadata)
        select 'yugioh-ygoprodeck-'||g, 's', r, r, 'S', r||g, case r when 'JP' then (${list})[15 + g * 3 % 28] else (${list})[1 + g * 5 % 14] end, date '2020-01-01' + g % 1000, 't', r||g, '{}'
        from generate_series(1, 15000) g cross join unnest(array['JP','US']) r where r = 'US' or g % 10 > 2;
      analyze;`);
    // 舊函式讀自己那份舊索引（沒有新欄位），索引變寬造成的變慢才量得到
    await pg.query(`select public.browse_refresh_keys('yugioh')`);
    await pg.exec('create table public.old_keys (like public.browse_card_keys_mat including all); insert into public.old_keys select * from public.browse_card_keys_mat order by game_id, gen, id;');
    const oldSql = (await pg.query(`select pg_get_functiondef('public.browse_cards_filtered_mat'::regproc) d`)).rows[0].d;
    await pg.exec(oldSql.replace('public.browse_cards_filtered_mat', 'public.browse_old').replaceAll('public.browse_card_keys_mat', 'public.old_keys'));
    await pg.exec(rarityUp);
    await pg.exec(`update public.old_keys set gen = (select gen from public.browse_key_state where game_id = 'yugioh')`);
    for (const table of ['old_keys', 'browse_card_keys_mat']) await pg.exec(`vacuum full public.${table}`);
    await pg.exec('analyze');
    const median = list => list.sort((a, b) => a - b)[list.length >> 1];
    for (const [region, sort] of [['US', 'rarity-desc'], ['JP', 'rarity-desc'], [null, 'rarity-desc'], ['US', 'number-asc']]) {
      const round = async () => {
        const times = { browse_old: [], browse_cards_filtered_mat: [] };
        for (let i = 0; i < 44; i++) for (const fn of i % 2 ? Object.keys(times) : Object.keys(times).reverse()) {
          const start = performance.now();
          const { r } = (await pg.query(`select public.${fn}('yugioh', $1, null, $2, 48, 0, $3::jsonb) r`, [region, sort, rmap])).rows[0];
          if (i > 3) times[fn].push(performance.now() - start);
          if (!i) assert.equal(r.cards.length, 48);
        }
        return median(times.browse_cards_filtered_mat) / median(times.browse_old);
      };
      // 真的變慢每一輪都會超過；偶爾一輪超過是機器忙，最多量三輪
      const ratios = [];
      do ratios.push(await round()); while (ratios.at(-1) > 1.1 && ratios.length < 3);
      console.log(`${region || '全部'} ${sort} 新／舊 ${ratios.map(ratio => ratio.toFixed(2)).join('、')}`);
      assert.ok(ratios.at(-1) <= 1.1, `${region || '全部'} ${sort} 比改前慢：${ratios.map(ratio => ratio.toFixed(2)).join('、')} 倍`);
    }
  } finally { await pg.close(); }
});

test('七龍珠卡名的 HTML 字元（主庫）：只改有問題的卡，退回後每一列和改前相同', async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`create role anon; create role authenticated; create role service_role; create table public.card_other_versions (id int);
      create table public.refreshed (game text); create function public.browse_refresh_keys(p_game text) returns jsonb language sql as $$ insert into public.refreshed values (p_game) returning to_jsonb(game) $$;
      create table public.tcg_cards (id text primary key, game_id text not null, name_zh text, name_ja text, name_en text, name_ko text, aliases text[] not null default '{}', search_text text, updated_at timestamptz not null default '2026-01-01');
      insert into public.tcg_cards (id, game_id, name_zh, name_ja, name_en, aliases, search_text) values
        ('lab', 'dragonball-fw', null, 'ゲロ博士の研究所', 'Dr. Gero&#039;s Lab', array['Dr. Gero&#039;s Lab', 'b', 'a'], 'fb01-102 dr. gero&#039;s lab'),
        ('extra', 'dragonball-fw', '神龍的「附贈品」', '神龍の"オマケ"', 'Shenron&#039;s Extra', array['神龍の"オマケ"', 'Shenron''s Extra', 'Shenron&#039;s Extra'], '神龍の"オマケ" shenron&#039;s extra'),
        ('do-over', 'dragonball-fw', null, '3分間の&quot;やり直し&quot;', '3-Minute &quot;Do-Over&quot;', '{}', null),
        ('double', 'dragonball-fw', null, null, 'A &amp;#039;B&amp;quot; & C', '{}', 'x'),
        ('clean', 'dragonball-fw', '孫悟空', '孫悟空', 'Son Goku', array['Son''s "Goku"'], 'son goku'),
        ('other-game', 'onepiece', null, null, 'A &#039;B', array['&quot;'], 'x');
      update public.tcg_cards set updated_at = timestamptz '2026-01-01 03:04:05.123456+00' + length(id) * interval '1 day';`);
    // 時間用文字比，微秒也要相同
    const rows = async () => (await pg.query('select id, name_zh, name_ja, name_en, name_ko, aliases, search_text, updated_at::text from public.tcg_cards order by id')).rows;
    const content = list => list.map(({ updated_at, ...row }) => row);
    const games = async () => (await pg.query('delete from public.refreshed returning game')).rows.map(row => row.game);
    const original = await rows(), get = (list, id) => list.find(row => row.id === id);

    await pg.exec(namesUp);
    const fixed = await rows();
    assert.deepEqual(fixed.filter((row, i) => row.updated_at !== original[i].updated_at).map(row => row.id), ['do-over', 'double', 'extra', 'lab']);
    assert.deepEqual(await games(), ['dragonball-fw'], '改完馬上重建七龍珠的索引');
    assert.deepEqual(get(fixed, 'lab'), { ...get(original, 'lab'), updated_at: get(fixed, 'lab').updated_at, name_en: "Dr. Gero's Lab", aliases: ["Dr. Gero's Lab", 'b', 'a'], search_text: "fb01-102 dr. gero's lab" });
    assert.equal(get(fixed, 'do-over').name_ja, '3分間の"やり直し"');
    assert.equal(get(fixed, 'double').name_en, `A 'B" & C`);
    for (const id of ['clean', 'other-game']) assert.deepEqual(get(fixed, id), get(original, id));
    await pg.exec(namesUp);
    assert.deepEqual(await rows(), fixed, '重跑不再動任何一列');
    assert.deepEqual((await pg.query(`select r, has_table_privilege(r, 'public.dragonball_html_entities_backup', 'select') ok from unnest(array['anon','authenticated']) r`)).rows.map(row => row.ok), [false, false]);
    assert.equal((await pg.query(`select relrowsecurity ok from pg_class where relname = 'dragonball_html_entities_backup'`)).rows[0].ok, true);

    for (let run = 0; run < 2; run++) { await pg.exec(namesDown); assert.deepEqual(await rows(), original, '整列相同：本來就有的引號、原本的更新時間都要留著'); }
    await pg.exec(namesUp);
    assert.deepEqual(content(await rows()), content(fixed), '退回後可以再套用');
    // 上線後：lab 補了中文名；同步把 do-over 的英文名寫回沒解開的字元，再套用一次
    await pg.exec(`update public.tcg_cards set name_zh = '後來補的中文名', updated_at = '2027-02-01' where id = 'lab';
      update public.tcg_cards set name_en = '3-Minute &quot;Do-Over&quot;', updated_at = '2027-02-02' where id = 'do-over';`);
    const later = await rows();
    await pg.exec(namesUp);
    assert.deepEqual(content(await rows()), content(fixed).map(row => row.id === 'lab' ? { ...row, name_zh: '後來補的中文名' } : row));
    await pg.exec(namesDown);
    assert.deepEqual(await rows(), original.map(row => row.id === 'lab' ? { ...row, name_zh: '後來補的中文名', updated_at: get(later, 'lab').updated_at }
      : row.id === 'do-over' ? { ...row, updated_at: get(later, 'do-over').updated_at } : row), '上線後才改的欄位和時間不能被退回蓋掉；重跑不能蓋掉第一次存的日文原文');

    await pg.exec('drop table public.card_other_versions');
    const last = await rows();
    for (const sql of [namesUp, namesDown]) { await assert.rejects(() => pg.exec(sql), /只給主庫/); await pg.exec('rollback'); }
    assert.deepEqual(await rows(), last);
  } finally { await pg.close(); }
});
