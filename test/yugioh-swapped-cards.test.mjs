// 兩張遊戲王卡的日版印刷互換：只動該動的欄位、印刷 ID 不變、重跑無害、可退回、現況不同就不做。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const UP = read('ip2/20261227120000_yugioh_swapped_cards.sql'), DOWN = read('rollback/20261227120000_ip2_yugioh_swapped_cards.down.sql');
const THEO = 'yugioh-ygoprodeck-74733322', ACRO = 'yugioh-ygoprodeck-48739627';

async function ip2() {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
  for (const file of ['20261114120000_ip2_catalog_schema.sql', '20261202080000_ip2_catch_up_main_1129_1130.sql', '20261225030000_printing_number_search.sql', '20261225200000_db_efficiency.sql']) {
    await pg.exec(read(`ip2/${file}`).replace(/^create extension if not exists pg_cron;$/m, ''));
  }
  // 正式站 2026-12-26 公開 API 的樣子（印刷 ID 也照實）
  await pg.exec(`set search_path = public, extensions;
    insert into tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','Yu-Gi-Oh!','遊戲王','遊戯王') on conflict do nothing;
    insert into tcg_series (id, game_id, official_code, name_en, region) values ('blgg','yugioh','BLGG','Glorious Gallery','US'), ('mamo','yugioh','MAMO','Magnificent Monsters','US');
    insert into tcg_canonical_cards (id, game_id) values ('${THEO}','yugioh'), ('${ACRO}','yugioh'), ('other','yugioh') on conflict do nothing;
    insert into tcg_cards (id, canonical_id, game_id, series_id, official_card_number, name_ja, name_en, aliases, source, provider_id, search_text) values
      ('${THEO}','${THEO}','yugioh','blgg','74733322','神芸学都アルトメギア','Theorealize','{Artmage,神芸学都アルトメギア}','ygoprodeck','74733322','Theorealize 74733322 神芸学都アルトメギア'),
      ('${ACRO}','${ACRO}','yugioh','mamo','48739627','無垢なる予幻視','Artmage Academic Arcane Arts Acropolis','{Artmage}','ygoprodeck','48739627','Artmage Academic Arcane Arts Acropolis 48739627'),
      ('other','other','yugioh','mamo','1','別のカード','Other','{}','ygoprodeck','1','Other');
    insert into tcg_printings (id, card_id, series_id, region, language, local_set_code, local_card_number, rarity, source, provider_id) overriding system value values
      (63223,'${THEO}','mamo','JP','ja-JP','DUAD','DUAD-JP054','R','yugioh-neuron','jp:21465:1'), (63224,'${ACRO}','blgg','JP','ja-JP','DUAD','DUAD-JP055','N','yugioh-neuron','jp:21466:1'),
      (64912,'${THEO}','blgg','US','en-US','BLGG','BLGG-EN127','Ultra Rare','ygoprodeck','us1'), (64911,'${ACRO}','mamo','US','en-US','MAMO','MAMO-EN101','Ultra Rare','ygoprodeck','us2'),
      (5,'other','mamo','JP','ja-JP','DUAD','DUAD-JP001','N','yugioh-neuron','jp:9:1');`);
  return pg;
}
const rows = async (pg, table) => (await pg.query(`select to_jsonb(t) - 'updated_at' v from ${table} t order by id`)).rows.map(row => row.v);
const state = async pg => ({ cards: await rows(pg, 'tcg_cards'), printings: await rows(pg, 'tcg_printings'), works: await rows(pg, 'tcg_canonical_cards') });

test('換掛：日版印刷與日文名跟著官方編號走，印刷 ID、卡號、系列與其他資料都不變；重跑無害、可退回', async () => {
  const pg = await ip2();
  try {
    const before = await state(pg);
    for (let round = 0; round < 2; round++) {
      await pg.exec(UP);
      const after = await state(pg), card = id => after.cards.find(row => row.id === id);
      assert.deepEqual(after.printings, before.printings.map(row => ({ ...row, card_id: { 63223: ACRO, 63224: THEO }[row.id] || row.card_id })), '只有兩筆日版印刷的 card_id 變');
      assert.deepEqual([card(THEO).name_ja, card(THEO).aliases, card(THEO).search_text], ['無垢なる予幻視', ['Artmage', '無垢なる予幻視'], 'Theorealize 74733322 無垢なる予幻視']);
      assert.deepEqual([card(ACRO).name_ja, card(ACRO).aliases, card(ACRO).search_text], ['神芸学都アルトメギア', ['Artmage'], 'Artmage Academic Arcane Arts Acropolis 48739627']);
      const work = id => after.works.find(row => row.id === id);
      assert.deepEqual([work(THEO).name_ja, work(ACRO).name_ja], ['無垢なる予幻視', '神芸学都アルトメギア'], '作品列也一起換');
      assert.ok(!work(THEO).aliases.includes('神芸学都アルトメギア') && !work(ACRO).aliases.includes('無垢なる予幻視'));
      assert.deepEqual(card('other'), before.cards.find(row => row.id === 'other'));
      const series = Object.fromEntries(after.cards.map(row => [row.id, row.series_id]));
      assert.ok(after.printings.every(row => row.series_id === series[row.card_id]), '搬過去後印刷的系列和卡片一致');
    }
    const found = async number => (await pg.query(`select to_jsonb(r) v from search_printings_by_number(array[$1], 'JP') r`, [number])).rows.map(row => JSON.stringify(row.v));
    assert.match((await found('duadjp054'))[0], new RegExp(ACRO), '用卡號搜尋會到正確的卡');
    assert.match((await found('duadjp055'))[0], new RegExp(THEO));
    for (let round = 0; round < 2; round++) { await pg.exec(DOWN); assert.deepEqual(await state(pg), before); }
  } finally { await pg.close(); }
});

test('換掛：現況和預期不同，或打到主庫，就整份不做', async () => {
  const pg = await ip2();
  const refuses = async (sql, message) => { await assert.rejects(() => pg.exec(sql), message); await pg.exec('rollback'); };
  try {
    await pg.exec(`update tcg_cards set name_ja = '已改' where id = '${THEO}'`);
    const before = await state(pg);
    await refuses(UP, /現況和預期不同/);
    await refuses(DOWN, /現況和預期不同/);
    assert.deepEqual(await state(pg), before);
    await pg.exec('create table public.card_other_versions (id int)');
    for (const sql of [UP, DOWN]) await refuses(sql, /--db ip2/);
  } finally { await pg.close(); }
});

test('舊的 ?printing= 連結：換掛後找不到那個印刷，留在網址寫的那張卡，不會開成別張', () => {
  const ui = readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8'), start = ui.indexOf('function printingFor(');
  const printingFor = vm.runInNewContext(`(${ui.slice(start, ui.indexOf('\n}\n', start) + 2)})`);
  const theo = [{ id: 63224, cardId: THEO, region: 'JP', localCardNumber: 'DUAD-JP055' }, { id: 64912, cardId: THEO, region: 'US', localCardNumber: 'BLGG-EN127' }];
  assert.equal(printingFor(theo, { printingId: '63223', region: 'JP' }), null);
  assert.equal(printingFor(theo, { printingId: '63224' }).localCardNumber, 'DUAD-JP055');
});
