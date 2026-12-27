// 掛錯的遊戲王卡（日版、美版印刷與英文卡圖）：只動該動的、整列備份、重跑無害、可完整退回、現況不同就不做、每日同步不會改回去。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { syncCatalog } from '../providers/catalog-sync.mjs';
import { cacheYugiohImages } from '../providers/image-cache.mjs';
import { pgliteRest } from './helpers/pglite-rest.mjs';
import { ACRO, DARK, DIAB, MAGE, THEO, swappedCardsDb } from './helpers/yugioh-swapped-db.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const UP = read('supabase/ip2/20261227120000_yugioh_swapped_cards.sql'), DOWN = read('supabase/rollback/20261227120000_ip2_yugioh_swapped_cards.down.sql');
const REFERENCES = read('docs/evidence/yugioh-jp-fix-20261226/references.sql');
const TABLES = ['tcg_cards', 'tcg_printings', 'tcg_canonical_cards', 'card_images', 'tcg_series', 'price_snapshots', 'collection_sync'];
const state = async pg => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await pg.query(`select to_jsonb(t) v from ${table} t order by 1`)).rows.map(row => row.v)])));
const find = (rows, id) => rows.find(row => row.id === id);
const img = id => `https://img.cardseektcg.com/yugioh/${id}.jpg`;

/** 修好的樣子：卡名、日文名、卡圖、日版與美版卡號都屬於同一張卡。 */
async function assertFixed(pg) {
  const { rows } = await pg.query(`select c.id, c.name_en, c.name_ja, (select array_agg(i.image_url) from card_images i where i.card_id = c.id) images,
    (select array_agg(p.id || ' ' || p.local_card_number order by p.id) from tcg_printings p where p.card_id = c.id) printings from tcg_cards c where c.id = any($1) order by c.id`, [[THEO, ACRO, DARK, DIAB]]);
  assert.deepEqual(Object.fromEntries(rows.map(({ id, ...row }) => [id, row])), {
    [THEO]: { name_en: 'Theorealize', name_ja: '無垢なる予幻視', images: [img(48739627)], printings: ['63224 DUAD-JP055', '64912 BLGG-EN127'] },
    [ACRO]: { name_en: 'Artmage Academic Arcane Arts Acropolis', name_ja: '神芸学都アルトメギア', images: [img(74733322)], printings: ['63223 DUAD-JP054', '64911 MAMO-EN101'] },
    [DARK]: { name_en: 'The Sanctified Darklord', name_ja: '神属の堕天使', images: [img(48152161)], printings: ['45147 FLOD-EN075', '58816 FLOD-JP075', '63964 MAMS-EN114'] },
    [DIAB]: { name_en: 'Curse of Diabell', name_ja: 'カース・オブ・ディアベル', images: [img(64998567)], printings: ['17674 ALIN-EN072', '63099 ALIN-JP072', '64035 MAMS-EN117'] }
  });
}

for (const cached of [false, true]) test(`套用、重跑、退回、再退回：掛錯的都歸位，其他資料一個字不變，退回後每一列（含刪掉的三筆）完全復原（美版印刷${cached ? '有' : '沒有'}圖網址）`, async () => {
  const pg = await swappedCardsDb();
  try {
    if (cached) await pg.exec(`update tcg_printings set image_url = 'https://img.cardseektcg.com/yugioh/' || split_part(card_id, '-', 3) || '.jpg', image_rehost_required = false where source = 'ygoprodeck'`);
    const before = await state(pg);
    let first;
    for (let round = 0; round < 2; round++) {
      await pg.exec(UP);
      await assertFixed(pg);
      const after = await state(pg);
      if (first) assert.deepEqual(after, first, '重跑不寫任何東西'); else first = after;
      assert.deepEqual(after.tcg_printings.map(row => row.id), before.tcg_printings.map(row => row.id).filter(id => ![13000, 45395, 63965].includes(id)), '只少那三筆，其他印刷 ID 都在');
      for (const row of after.tcg_printings) if (![63223, 63224, 64911, 64912].includes(row.id)) assert.deepEqual(row, find(before.tcg_printings, row.id));
      const series = Object.fromEntries(after.tcg_cards.map(row => [row.id, row.series_id]));
      for (const id of [63223, 63224]) { const row = find(after.tcg_printings, id); assert.equal(row.series_id, series[row.card_id], '日版印刷的系列和卡片一致'); }
      for (const table of ['tcg_series', 'price_snapshots', 'collection_sync']) assert.deepEqual(after[table], before[table]);
      for (const row of after.tcg_cards) if (![THEO, ACRO].includes(row.id)) assert.deepEqual(row, find(before.tcg_cards, row.id));
      for (const [id, file] of [[64911, 74733322], [64912, 48739627]]) assert.equal(find(after.tcg_printings, id).image_url, cached ? img(file) : null);
      const acro = find(after.tcg_cards, ACRO);
      assert.deepEqual([acro.aliases, acro.search_text, find(after.tcg_canonical_cards, ACRO).aliases], [['Artmage'], 'Artmage Academic Arcane Arts Acropolis 48739627', ['Artmage', 'Artmage Academic Arcane Arts Acropolis', '神芸学都アルトメギア']]);
      const theo = find(after.tcg_cards, THEO), work = find(after.tcg_canonical_cards, THEO);
      assert.deepEqual([theo.aliases, theo.search_text], [['無垢なる予幻視'], 'Theorealize 74733322 無垢なる予幻視']);
      assert.deepEqual([work.name_en, work.name_ja, work.aliases], ['Theorealize', '無垢なる予幻視', ['Theorealize', '無垢なる予幻視']]);
    }
    assert.deepEqual((await pg.query(`select has_table_privilege('anon', 'yugioh_swap_fix_backup', 'select') anon, (select count(*)::int from yugioh_swap_fix_backup) n`)).rows, [{ anon: false, n: 13 }]);
    const found = async number => (await pg.query(`select to_jsonb(r) v from search_printings_by_number(array[$1], null) r`, [number])).rows.map(row => JSON.stringify(row.v)).join();
    for (const [number, card] of [['duadjp054', ACRO], ['mamoen101', ACRO], ['duadjp055', THEO], ['blggen127', THEO], ['mamsen117', DIAB]]) {
      const hit = await found(number);
      assert.deepEqual([THEO, ACRO, DARK, DIAB].filter(id => hit.includes(id)), [card], `搜尋 ${number} 只到正確的卡`);
    }
    for (let round = 0; round < 2; round++) { await pg.exec(DOWN); assert.deepEqual(await state(pg), before); }
    assert.equal((await pg.query(`select to_regclass('public.yugioh_swap_fix_backup') t`)).rows[0].t, null);
  } finally { await pg.close(); }
});

test('現況和預期差一項、有資料引用、或打到主庫，就整份不做', async () => {
  const pg = await swappedCardsDb();
  try {
    const before = await state(pg);
    for (const [change, message] of [
      [`update tcg_cards set name_ja = '已改' where id = '${THEO}'`, /卡名和預期不同/],
      [`update tcg_printings set rarity = 'Common' where id = 64911`, /不是同一筆/],
      [`delete from tcg_printings where id = 64035`, /印刷和預期不同（符合 7／8/],
      [`update card_images set image_url = 'x' where card_id = '${ACRO}'`, /卡圖和預期不同/],
      [`insert into price_snapshots (card_id, provider, currency, snapshot_date, amount) values ('${THEO}', 'tcgplayer', 'USD', '2026-12-01', 1)`, /price_snapshots\.card_id 有 1 列引用到/],
      ['create table some_prices (id int, printing_id bigint); insert into some_prices values (1, 13000)', /some_prices\.printing_id 有 1 列引用到/],
      ['create table many_prices (printing_ids bigint[]); insert into many_prices values (array[1, 45395])', /many_prices\.printing_ids 有 1 列引用到/],
      [`update collection_sync set items = '[{"id":"x","printingId":63965}]'`, /collection_sync\.items 有 2 列引用到/],
      [`update tcg_printings set image_url = 'x' where id = 64911`, /印刷或圖和預期不同（共 6 筆，符合 5 筆/],
      [`insert into tcg_printings (id, card_id, region, language, local_set_code, local_card_number, source, provider_id) overriding system value values (90001, '${THEO}', 'US', 'en-US', 'x', 'x', 'ygoprodeck', 'x')`, /印刷或圖和預期不同（共 7 筆/],
      ['create table linked (p bigint references tcg_printings(id) on delete cascade)', /有外鍵掛在 tcg_printings/],
      ['create table card_other_versions (id int)', /--db ip2/]]) {
      await pg.exec(`begin; ${change}; savepoint s`);
      await assert.rejects(() => pg.exec(UP.replace(/^(begin|commit);$/gm, '')), message);
      await pg.exec('rollback');
      assert.deepEqual(await state(pg), before);
    }
    // 套用後又有人把刪掉的編號放回去：重跑和退回都不硬做
    await pg.exec(UP);
    await pg.exec(`insert into tcg_printings (id, card_id, region, language, local_set_code, local_card_number) overriding system value values (13000, '${MAGE}', 'US', 'en-US', 'x', 'x')`);
    for (const [sql, message] of [[UP, /現況不是修好的樣子/], [DOWN, /備份或現況和預期不同/]]) { await assert.rejects(() => pg.exec(sql), message); await pg.exec('rollback'); }
  } finally { await pg.close(); }
});

test('引用查詢：列出每個能指到卡片或印刷的欄位，收藏只算筆數不印內容', async () => {
  const pg = await swappedCardsDb();
  try {
    await pg.exec(`create table big (note jsonb); insert into collection_sync (sync_key_hash, items) values ('${'c'.repeat(64)}', '[{"id":"x","printingId":13000}]'); update pg_class set reltuples = 30000 where relname = 'big'`);
    assert.match(REFERENCES, /^with\b/, 'run-sql.mjs --read-only 只收 select／with 開頭');
    const rows = (await pg.query(REFERENCES)).rows, count = Object.fromEntries(rows.map(row => [`${row.table_name}.${row.column_name}`, row.rows]));
    assert.deepEqual([count['tcg_printings.id'], count['tcg_printings.card_id'], count['tcg_cards.id'], count['card_images.card_id'], count['price_snapshots.card_id'], count['collection_sync.items'], count['big.note']], [8, 13, 4, 4, 0, 2, null]);
    assert.deepEqual(Object.keys(rows[0]), ['table_name', 'column_name', 'rows']);
  } finally { await pg.close(); }
});

// ---- 修好之後跑一次真的每日同步 ----
const set = (set_name, set_code, set_rarity = 'Ultra Rare') => ({ set_name, set_code, set_rarity, set_price: '0' });
const upstream = (id, name, cid, card_sets, arts = [id]) => ({ id, name, type: 'Spell Card', race: 'Normal', card_sets, card_images: arts.map(art => ({ id: art, image_url_small: `https://images.ygoprodeck.com/images/cards_small/${art}.jpg` })), misc_info: [{ konami_id: cid, formats: ['TCG', 'OCG'] }] });
const cardinfo = mageId => ({ data: [
  upstream(74733322, 'Theorealize', 21466, [set('Battles of Legend: Glorious Gallery', 'BLGG-EN127')]),
  { ...upstream(48739627, 'Artmage Academic Arcane Arts Acropolis', 21465, [set('Magnificent Monsters', 'MAMO-EN101')]), archetype: 'Artmage' },
  upstream(48152161, 'The Sanctified Darklord', 13629, [set('Flames of Destruction', 'FLOD-EN075', 'Rare'), set('Magnificent Maestros', 'MAMS-EN114')]),
  upstream(64998567, 'Curse of Diabell', 21209, [set('Alliance Insight', 'ALIN-EN072', 'Common'), set('Magnificent Maestros', 'MAMS-EN117')]),
  upstream(mageId, 'Dark Magician', 4041, [set('Legend of Blue Eyes White Dragon', 'LOB-005')], mageId === 46986414 ? [46986414, 46986420] : [46986420, 46986414])] });
const SETS = [['BLGG', 'Battles of Legend: Glorious Gallery'], ['MAMO', 'Magnificent Monsters'], ['FLOD', 'Flames of Destruction'], ['MAMS', 'Magnificent Maestros'], ['ALIN', 'Alliance Insight'], ['LOB', 'Legend of Blue Eyes White Dragon']].map(([set_code, set_name]) => ({ set_code, set_name, num_of_cards: 1 }));
const MAGE_PAGE = `<title>ブラック・マジシャン | カード詳細 | 遊戯王ニューロン</title>get_image.action?type=2&cid=4041&ciid=1&enc=E
<div class="t_row  pack_iid_1"><div class="time">2000-05-18</div><div class="card_number">LB-05</div><div class="pack_name flex_1">LB</div>pid=1&rp=1<div class="lr_icon rid_1"><p>UR</p><span>ウルトラ</span></div></div>`;

test('每日同步（目錄、日版、卡圖）跑兩次：修好的卡不會變回去，刪掉的印刷不會再長出來，黑魔導補上日版；之後仍可退回', async () => {
  const pg = await swappedCardsDb(), realFetch = globalThis.fetch, env = { ...process.env }, asked = [];
  globalThis.fetch = async url => {
    asked.push(String(url));
    const reply = String(url).endsWith('cardsets.php') ? SETS : String(url).endsWith('misc=yes') ? cardinfo(46986420) : String(url).endsWith('cardinfo.php') ? cardinfo(46986414) : null;
    if (reply) return Response.json(reply);
    if (String(url).includes('yugioh-card.com') && String(url).includes('cid=4041&')) return new Response(MAGE_PAGE);
    throw new Error(`不該連到 ${url}`);
  };
  Object.assign(process.env, { CF_ACCOUNT_ID: 'x', CF_API_TOKEN: 'x' });
  try {
    const links = async () => (await pg.query(`select id, card_id, region, local_card_number, rarity, provider_id, case when id = 63965 or card_id in ('${THEO}', '${ACRO}') then image_url || image_rehost_required end image from tcg_printings where card_id <> $1 order by id`, [MAGE])).rows, names = async () => (await pg.query('select id, name_ja, name_en, aliases from tcg_cards where id <> $1 order by id', [MAGE])).rows;
    const before = [await links(), await names()];
    await pg.exec(UP);
    const rest = pgliteRest(pg), runs = [], db = async (path, options = {}) => {
      if (!path.startsWith('/catalog_sync_runs')) return rest(path, options);
      if (options.method === 'PATCH') runs.push(JSON.parse(options.body));
      return options.method === 'POST' ? [{ id: 1 }] : [];
    };
    const ids = async () => (await pg.query('select id from tcg_printings order by id')).rows.map(row => row.id), fixed = await ids();
    for (let round = 0; round < 2; round++) {
      const result = await syncCatalog(db, { providers: ['yugioh', 'yugiohJp'] });
      assert.equal(result.yugioh.error, undefined); assert.equal(result.yugiohJp.error, undefined);
      assert.deepEqual((({ misattachedCount, newPrintings, filledNames }) => [misattachedCount, newPrintings, filledNames])(result.yugiohJp.metadata), round ? [0, 0, 0] : [0, 1, 1]);
      const images = await cacheYugiohImages(db);
      assert.deepEqual([images.failed, images.bytes], [0, 0], '只接回已存的圖，不重抓');
      await assertFixed(pg);
      const now = await ids();
      assert.deepEqual(fixed.filter(id => !now.includes(id)), [], '原有印刷 ID 都還在');
      assert.equal(now.length, fixed.length + 1, '只多黑魔導的一筆日版');
    }
    assert.deepEqual((await pg.query(`select card_id, image_url from tcg_printings where id in (64911, 64912) order by id`)).rows, [{ card_id: ACRO, image_url: img(74733322) }, { card_id: THEO, image_url: img(48739627) }]);
    assert.deepEqual((await pg.query(`select c.name_ja, p.local_card_number from tcg_cards c join tcg_printings p on p.card_id = c.id and p.region = 'JP' where c.id = '${MAGE}'`)).rows, [{ name_ja: 'ブラック・マジシャン', local_card_number: 'LB-05' }]);
    assert.ok(runs.every(run => run.status === 'completed'));
    assert.equal(asked.filter(url => url.includes('yugioh-card.com')).length, 1);
    // 套用後才出的重印版，退回時圖也要跟著卡片
    await pg.exec(`insert into tcg_printings (id, card_id, region, language, local_set_code, local_card_number, source, provider_id, image_url) overriding system value values (90001, '${THEO}', 'US', 'en-US', 'x', 'x', 'ygoprodeck', 'x', '${img(48739627)}')`);
    await pg.exec(DOWN);
    assert.deepEqual((await pg.query('delete from tcg_printings where id = 90001 returning image_url')).rows, [{ image_url: img(74733322) }]);
    assert.deepEqual([await links(), await names()], before, '同步跑過之後才退回，一樣回到原樣（搜尋文字每天由同步重寫，不比）');
  } finally { globalThis.fetch = realFetch; for (const key of ['CF_ACCOUNT_ID', 'CF_API_TOKEN']) if (env[key] === undefined) delete process.env[key]; else process.env[key] = env[key]; await pg.close(); }
});

test('舊的 ?printing= 連結：找不到那個印刷就不選別張', () => {
  const ui = read('ui-enhancements.js'), start = ui.indexOf('function printingFor(');
  const printingFor = vm.runInNewContext(`(${ui.slice(start, ui.indexOf('\n}\n', start) + 2)})`);
  const theo = [{ id: 63224, cardId: THEO, region: 'JP', localCardNumber: 'DUAD-JP055' }, { id: 64912, cardId: THEO, region: 'US', localCardNumber: 'BLGG-EN127' }];
  for (const printingId of ['63223', '13000']) assert.equal(printingFor(theo, { printingId, region: 'JP' }), null);
  assert.equal(printingFor(theo, { printingId: '64912' }).localCardNumber, 'BLGG-EN127');
});
