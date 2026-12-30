// ADR 0078：舊彈大獎卡第一批 179 張在 PGlite 上跑。既有台版卡用台灣官方搜尋的存檔；另外放同代號、同卡號的日版卡和價格，確認不會互相影響。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { parseCsvRows } from '../scripts/build-pokemon-ja-en.mjs';
import { buildTwCardImageSql } from '../providers/pokemon-tw-card-images-plan.mjs';
import { hydrateBrowseCard } from '../providers/catalog-core.mjs';
import { tcgdexLookupForPrinting } from '../providers/tcgdex-pricing.mjs';
import { migratedDb } from './helpers/main-db.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const NAME = '20261229150000_pokemon_tw_secret_batch1', BATCH = 'pokemon-tw-secret-batch1-20261229', DIR = `docs/evidence/curated/${BATCH}`;
const up = read(`supabase/migrations/${NAME}.sql`), down = read(`supabase/rollback/${NAME}.down.sql`), imagesDown = read(`supabase/rollback/${NAME}.images.down.sql`);
const preflight = read(`${DIR}/preflight.sql`), status = read(`${DIR}/status.sql`);
const official = Object.values(JSON.parse(read('docs/evidence/pokemon-tw/official-rarity-20261002.json')).details);
const [header, ...body] = parseCsvRows(read(`${DIR}/cards.csv`)).filter(row => row.length > 1);
const plan = body.map(row => Object.fromEntries(header.map((key, i) => [key, row[i]])));
const COUNT = { S12: 11, S12a: 4, S11: 27, S11a: 26, S10a: 28, S10b: 20, S10P: 21, S10D: 21, S4: 21 }, SETS = Object.keys(COUNT);
const idOf = card => `pokemon-curated-tw-${card.set}-${card.number}`.toLowerCase(), jaId = card => `pokemon-tcgdex-ja-${card.set}-${card.number}`.toLowerCase();
const TABLES = ['tcg_games', 'tcg_series', 'tcg_canonical_cards', 'tcg_cards', 'tcg_printings', 'card_images', 'tcg_rarities', 'price_snapshots'];

let pg;
const rows = async (sql, params) => (await pg.query(sql, params)).rows;
const value = async (sql, params) => (await rows(`select ${sql} v`, params))[0].v;
const snapshot = async () => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await rows(`select to_jsonb(t)::text v from public.${table} t order by 1`)).map(row => row.v)])));
const apply = async () => (await pg.exec(up)).flatMap(result => result.rows).find(row => 'inserted_cards' in row);
const refuses = async (sql, message) => { await assert.rejects(pg.exec(sql), message); await pg.exec('rollback'); };
const DONE = { inserted_cards: 179, inserted_printings: 179, inserted_images: 179 }, NONE = { inserted_cards: 0, inserted_printings: 0, inserted_images: 0 };

before(async () => {
  pg = await migratedDb(NAME);
  const lists = [...new Set([...SETS, ...plan.map(card => card.name_zh_official_card.split('-')[0])])];
  // S10b 的 8 張基本能量沒有卡號，站上用屬性代碼當號碼（audit-20261014）。
  const energy = ['DAR', 'FIG', 'FIR', 'GRA', 'LIG', 'MET', 'PSY', 'WAT'];
  const tw = official.filter(card => lists.includes(card.list) && (card.number || card.list === 'S10b'))
    .map(card => ({ region: 'TW', source: 'tcgdex-zh-tw', series: `pokemon-tcgdex-tw-${card.list}`.toLowerCase(), code: card.list, number: card.number || energy.shift(), zh: card.nameZh, ja: null }));
  const jp = plan.map(card => ({ region: 'JP', source: 'tcgdex-ja', series: `pokemon-tcgdex-ja-${card.set}`.toLowerCase(), code: card.set, number: card.number, zh: null, ja: card.name_ja }));
  const cards = JSON.stringify([...tw, ...jp].map(card => ({ ...card, id: `${card.series}-${card.number}`.toLowerCase() })));
  const input = 'jsonb_to_recordset($1::jsonb) x(id text, region text, source text, series text, code text, number text, zh text, ja text)';
  await pg.exec(`insert into tcg_rarities (game_id, rarity_code, rarity_label, rarity_tier) values ('pokemon','SR','SR',8), ('pokemon','HR','HR',5), ('pokemon','UR','UR',3), ('pokemon','CHR','CHR',9), ('pokemon','CSR','CSR',7) on conflict do nothing`);
  await pg.query(`insert into tcg_series (id, game_id, official_code, provider_id, name_zh, region, source) select distinct series, 'pokemon', code, code, code, region, source from ${input}`, [cards]);
  await pg.query(`insert into tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, name_zh, name_ja, source)
    select distinct on (id) id, id, 'pokemon', series, code || '-' || number, number, zh, ja, source from ${input}`, [cards]);
  await pg.query(`insert into tcg_printings (card_id, series_id, provider_id, region, language, local_set_code, local_card_number, source)
    select distinct on (id) id, series, code || '-' || number, region, case region when 'TW' then 'zh-Hant-TW' else 'ja-JP' end, code, number, source from ${input}`, [cards]);
  await pg.exec(`insert into price_snapshots (card_id, provider, variant, currency, snapshot_date, amount) select id, 'tcgplayer', 'tcgcsv-Holofoil', 'USD', current_date, 12.34 from tcg_cards where id like 'pokemon-tcgdex-ja-%'`);
});
after(() => pg?.close());

test('新增正好 179 張卡、版本、圖，逐張對得上清單；重跑 0 筆；既有資料逐列不變；退回後完全還原', async () => {
  const original = await snapshot();
  const EMPTY = { cards: 0, printings: 0, tw_only: 0, with_label: 0, borrowed: 0, other_images: 0, linked: 0, priced: 0, other_cards: 916 };
  for (const sql of [preflight, status]) assert.match(sql, /^(select|with)\b/, 'run-sql.mjs --read-only 只收 SELECT／WITH 開頭');
  assert.deepEqual(await rows(preflight), []);
  assert.deepEqual(await rows(status), [EMPTY]);

  assert.deepEqual(await apply(), DONE);
  const applied = await snapshot();
  for (const table of TABLES) {
    const now = new Set(applied[table]);
    assert.ok(original[table].every(row => now.has(row)), `${table} 既有列不變`);
    assert.equal(applied[table].length - original[table].length, ['tcg_cards', 'tcg_printings', 'tcg_canonical_cards', 'card_images'].includes(table) ? 179 : 0, table);
  }
  assert.deepEqual(await rows(preflight), [], '這一批自己的卡不算衝突');
  assert.deepEqual(await rows(status), [{ ...EMPTY, cards: 179, printings: 179, tw_only: 179, with_label: 179, borrowed: 179 }]);

  const stored = await rows(`select c.id, c.canonical_id, c.series_id, c.rarity, p.rarity_code, p.region, p.source_url, p.image_url printing_image, c.source, c.data_status, c.official_card_number number, p.local_card_number, c.name_zh, c.name_ja, c.name_en,
      c.metadata->>'nameZhOfficialCard' zh_card, c.metadata->>'jpCounterpart' jp, i.language, i.source image_source, i.image_url, i.source_url image_page, i.is_primary, i.rights_note
    from tcg_cards c join tcg_printings p on p.card_id = c.id join card_images i on i.card_id = c.id where c.metadata->>'curatedBatch' = '${BATCH}' and c.rarity_tier is not null order by c.id`);
  assert.deepEqual(stored, plan.map(card => ({ id: idOf(card), canonical_id: idOf(card), series_id: `pokemon-tcgdex-tw-${card.set}`.toLowerCase(), rarity: card.rarity, rarity_code: card.rarity, region: 'TW', source_url: null, printing_image: null,
    source: 'tcgplayer', data_status: 'pending', number: card.number, local_card_number: card.number, name_zh: card.name_zh, name_ja: card.name_ja, name_en: card.name_en, zh_card: card.name_zh_official_card, jp: card.jp_counterpart,
    language: 'ja-JP', image_source: 'tcgplayer', image_url: `https://product-images.tcgplayer.com/fit-in/400x400/${card.jp_tcgplayer_product}.jpg`, image_page: `https://www.tcgplayer.com/product/${card.jp_tcgplayer_product}`, is_primary: false,
    rights_note: `ADR 0078 暫用日版卡圖（${BATCH}） stand-in:${card.jp_counterpart}` })).sort((a, b) => a.id < b.id ? -1 : 1));

  assert.deepEqual(await apply(), NONE);
  assert.deepEqual(await snapshot(), applied);
  await pg.exec(down);
  assert.deepEqual(await snapshot(), original);
  await pg.exec(down);
  assert.deepEqual(await snapshot(), original);
});

test('只撤圖：卡片留著，重跑正式 SQL 會把圖放回去；已有台版圖的卡略過，整批退回會停下', async () => {
  const original = await snapshot(), ID = idOf(plan[0]);
  await apply();
  await pg.exec(imagesDown);
  assert.deepEqual((await rows(status)).map(row => [row.cards, row.borrowed]), [[179, 0]]);
  await pg.exec(`insert into card_images (card_id, canonical_id, language, source, image_url) values ('${ID}', '${ID}', 'zh-Hant-TW', 'pokemon-tw-official', 'https://asia.pokemon-card.com/tw/card-img/x.png')`);
  assert.deepEqual(await apply(), { ...NONE, inserted_images: 178 });
  await refuses(down, /別的版本或卡圖/);
  await pg.exec(`delete from card_images where source = 'pokemon-tw-official'`);
  await pg.exec(down);
  assert.deepEqual(await snapshot(), original);
});

test('狀態和盤點不同、號碼或 id 已被占用：整批停下，一筆都不寫', async () => {
  const clean = await snapshot(), S = 'pokemon-tcgdex-tw-', first = `${S}s10a-001`, tier = await value("(select rarity_tier from tcg_rarities where game_id = 'pokemon' and rarity_code = 'CHR')");
  const number = (id, to) => `update tcg_cards set official_card_number = '${to}' where id = '${id}'; update tcg_printings set local_card_number = '${to}' where card_id = '${id}';`;
  const printing = (id, to) => `update tcg_printings set local_card_number = '${to}' where card_id = '${id}';`;
  for (const [name, change, undo, message, listed = null] of [
    ['系列地區不對', `update tcg_series set region = 'X' where id = '${S}s11'`, `update tcg_series set region = 'TW' where id = '${S}s11'`, /系列張數.*S11=0/],
    ['稀有度表缺 CHR', "update tcg_rarities set rarity_tier = null where rarity_code = 'CHR'", `update tcg_rarities set rarity_tier = ${tier} where rarity_code = 'CHR'`, /稀有度表缺：CHR/],
    ['中文名的佐證卡不見了', number(`${S}s4a-112`, '912'), number(`${S}s4a-112`, '112'), /中文名.*S4-119/],
    ['有前導零的號碼', number(first, '072'), number(first, '001'), /已有同號.*S10a-072/, 'S10a-072'],
    ['沒補零', number(first, '72'), number(first, '001'), /已有同號.*S10a-072/, 'S10a-072'],
    ['帶代碼與分母', number(first, 's10a-099/071'), number(first, '001'), /已有同號.*S10a-099/, 'S10a-099'],
    ['全形與空白', number(`${S}s12-001`, ' １１５'), number(`${S}s12-001`, '001'), /已有同號.*S12-115/, 'S12-115'],
    ['只有版本同號', printing(`${S}s10p-001`, '88'), printing(`${S}s10p-001`, '001'), /已有同號.*S10P-088/, 'S10P-088'],
    ['版本掛在別的系列', `update tcg_printings set local_set_code = 's11', local_card_number = '101' where card_id = '${S}s4a-112'`, `update tcg_printings set local_set_code = 'S4a', local_card_number = '112' where card_id = '${S}s4a-112'`, /已有同號.*S11-101/, 'S11-101'],
    ['同 id 的別張卡', "insert into tcg_cards (id, canonical_id, game_id, official_card_number, name_zh, source) values ('pokemon-curated-tw-s4-101', 'pokemon-curated-tw-s4-101', 'pokemon', '9', '別張', 'x')", "delete from tcg_cards where id = 'pokemon-curated-tw-s4-101'; delete from tcg_canonical_cards where id = 'pokemon-curated-tw-s4-101'", /同 id.*s4-101/],
    ['孤立的作品列', "insert into tcg_canonical_cards (id, game_id, name_zh) values ('pokemon-curated-tw-s4-101', 'pokemon', 'x')", "delete from tcg_canonical_cards where id = 'pokemon-curated-tw-s4-101'", /作品列.*s4-101/]
  ]) {
    await pg.exec(change);
    const occupied = await snapshot();
    await refuses(up, message);
    if (listed) assert.deepEqual([...new Set((await rows(preflight)).map(row => row.target))], [listed], `${name}：上線前檢查`);
    assert.deepEqual(await snapshot(), occupied, name);
    await pg.exec(undo);
    assert.deepEqual(await snapshot(), clean, name);
  }
});

test('退回時有別的卡連進來、作品列不是這批建的、或缺了一張，就停下', async () => {
  const link = 'pokemon-tcgdex-tw-s11-001';
  await apply();
  await pg.exec(`update tcg_cards set canonical_id = 'pokemon-curated-tw-s11-101' where id = '${link}'`);
  await refuses(down, /先解除連結/);
  await pg.exec(`update tcg_cards set canonical_id = id where id = '${link}'`);
  await pg.exec(`update tcg_canonical_cards set created_at = created_at - interval '1 day' where id = 'pokemon-curated-tw-s11-101'`);
  await refuses(down, /作品列不是這一批/);
  await pg.exec(`update tcg_canonical_cards set created_at = created_at + interval '1 day' where id = 'pokemon-curated-tw-s11-101'`);
  await pg.exec(`delete from tcg_cards where id = 'pokemon-curated-tw-s11-101'`);
  await refuses(down, /實際 178 張/);
  await pg.exec(`delete from tcg_canonical_cards where id = 'pokemon-curated-tw-s11-101'`);
  assert.deepEqual(await apply(), { inserted_cards: 1, inserted_printings: 1, inserted_images: 1 });
  await pg.exec(down);
  assert.equal(await value(`(select count(*)::int from tcg_canonical_cards where id like 'pokemon-curated-tw-%')`), 0);
});

test('系列張數、寶可夢總數、搜尋：剛好多這批；同代號同號的日版卡照舊', async () => {
  const seriesIds = async (set, region = 'tw') => (await value('browse_series_cards($1, $2)', ['pokemon', `pokemon-tcgdex-${region}-${set}`.toLowerCase()])).cards.map(card => card.id);
  const total = async region => (await value('browse_cards_page($1, 1, 0, false, $2)', ['pokemon', region])).total;
  const before = { tw: await total('TW'), jp: await total('JP'), all: await total(null) };
  const sets = new Map(await Promise.all(SETS.map(async set => [set, await seriesIds(set)])));
  await apply();
  assert.ok(before.tw > 0 && before.jp === 179, JSON.stringify(before));
  assert.deepEqual({ tw: await total('TW'), jp: await total('JP'), all: await total(null) }, { tw: before.tw + 179, jp: before.jp, all: before.all + 179 });
  for (const set of SETS) {
    const mine = plan.filter(card => card.set === set);
    assert.equal(mine.length, COUNT[set]);
    assert.deepEqual((await seriesIds(set)).sort(), [...sets.get(set), ...mine.map(idOf)].sort(), set);
    assert.deepEqual((await seriesIds(set, 'ja')).sort(), mine.map(jaId).sort(), `${set} 日版系列`);
  }
  for (const card of plan) {
    const text = `${card.set}-${card.number}`, find = async region => (await value(`search_cards_ranked(array[$1], array[$2], 40, $3, 0, null)`, [`%${text}%`.toLowerCase(), text, region])).cards.map(row => row.id);
    assert.ok((await find('TW')).includes(idOf(card)), `${text} 台版搜尋`);
    assert.ok(!(await find('JP')).includes(idOf(card)), `${text} 不出現在日版搜尋`);
  }
  await pg.exec(down);
});

test('價格：日版同代號同號的價格不會跑到台版卡，補價與補圖的名單也不變', async () => {
  const targets = async () => Promise.all(['price_tcgcsv_targets', 'price_tcgapi_targets', 'image_tcgapi_targets', 'image_official_jp_targets'].map(name => rows(`select to_jsonb(t)::text v from ${name}() t order by 1`)));
  const before = await targets();
  assert.ok(before[0].length, '日版卡本來就在補價名單，這個檢查才有意義');
  await apply();
  assert.deepEqual(await targets(), before);
  const ids = plan.map(idOf);
  assert.equal((await rows('select 1 from price_reference_best($1)', [plan.map(jaId)])).length, 179, '日版卡查得到價格');
  assert.deepEqual(await rows('select * from price_reference_best($1)', [ids]), []);
  assert.deepEqual(await rows('select * from price_reference_prior($1)', [ids]), []);
  for (const card of plan) {
    const detail = await value('get_card_detail($1)', [idOf(card)]);
    assert.deepEqual(detail.cards.map(row => row.id), [idOf(card)], '卡片頁只有自己，沒有日版');
    const [printing] = detail.cards[0].printings;
    assert.equal(tcgdexLookupForPrinting({ ...printing, nameJa: card.name_ja, nameEn: card.name_en }), null, '不會拿日版編號去查價');
  }
  await pg.exec(down);
});

test('卡牆只在標了 JP 的備用圖放日版圖；補圖工具照樣補上台版圖', async () => {
  const ID = idOf(plan[0]), sql = buildTwCardImageSql([{ cardId: ID, detailId: '4321' }], 'later');
  const card = async () => {
    const images = (await rows('select card_id "cardId", language, source, image_url "imageUrl", is_primary "isPrimary", image_rights_status "imageRightsStatus" from card_images where card_id = $1', [ID]));
    return hydrateBrowseCard({ id: ID, game: 'pokemon' }, new Map([[ID, [{ cardId: ID, region: 'TW', language: 'zh-Hant-TW', source: 'tcgplayer' }]]]), new Map([[ID, images]]));
  };
  await apply();
  const borrowed = await card();
  assert.equal(borrowed.imageUrl, null);
  assert.deepEqual(borrowed.fallbackImageRegions, ['JP']);
  await pg.exec(sql.write);
  assert.match((await card()).imageUrl, /asia\.pokemon-card\.com\/tw\/card-img\/tw00004321\.png/);
  await pg.exec(`delete from card_images where source = 'pokemon-tw-official'`);
  await pg.exec(down);
});

test('核對表：卡號不重複、中文名都在台灣官方存檔、日版一張對一張、排除的不在裡面', () => {
  const names = new Map(official.map(card => [`${card.list}-${card.number}`, card.nameZh]));
  for (const card of plan) {
    assert.equal(card.name_zh, names.get(card.name_zh_official_card), `${card.set}-${card.number}`);
    assert.ok(!names.has(`${card.set}-${card.number}`), `${card.set}-${card.number} 官方沒列`);
    assert.ok(card.jp_counterpart.startsWith(`${card.set}-${card.number}/`));
  }
  for (const key of ['jp_counterpart', 'jp_tcgplayer_product']) assert.equal(new Set(plan.map(card => card[key])).size, 179);
  // 只有 S4 的 11 張 SR 對過繁中卡面，其餘都是推定。
  assert.deepEqual(plan.filter(card => card.match !== '推定').map(card => `${card.set}-${card.number}`), Array.from({ length: 11 }, (_, i) => `S4-${101 + i}`));
  for (const skipped of ['S10b-082', 'S10b-089', 'S12a-251', 'S12a-258']) assert.ok(!plan.some(card => `${card.set}-${card.number}` === skipped), skipped);
});

test('依日版推定：標 168 張，S4 對過繁中卡面的 11 張不標；系列、搜尋、詳細頁看得到，日版與一般台版沒有；退回還原', async () => {
  const LABEL = '20261229160500_pokemon_tw_secret_batch1_inferred_label', mark = read(`supabase/migrations/${LABEL}.sql`), unmark = read(`supabase/rollback/${LABEL}.down.sql`);
  const marked = async sql => { const row = (await pg.exec(sql)).flatMap(result => result.rows).find(item => 'marked' in item || 'unmarked' in item); return row.marked ?? row.unmarked; };
  const state = async () => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await rows(`select (to_jsonb(t) - 'updated_at')::text v from public.${table} t order by 1`)).map(row => row.v)])));
  await refuses(mark, /應該是 168 張，實際 0 張/);
  await apply();
  const original = await state();
  assert.equal(await marked(mark), 168);
  const after = await state();
  for (const table of TABLES.filter(name => name !== 'tcg_printings')) assert.deepEqual(after[table], original[table], `${table} 不變`);
  assert.deepEqual((await rows(`select card_id from tcg_printings where metadata->>'officialListing' = 'tw-jp-inferred' order by 1`)).map(row => row.card_id), plan.filter(card => card.match === '推定').map(idOf).sort());
  assert.deepEqual(await rows(read('docs/evidence/curated/pokemon-tw-inferred-label-20261229/status.sql')), [{ sc2_inferred: 0, sc2_plain: 0, batch1_inferred: 168, batch1_plain: 11, batch2_inferred: 0, batch3_inferred: 0, batch4_inferred: 0, other_inferred: 0 }]);
  assert.equal(await marked(mark), 0);

  const ui = read('ui-enhancements.js');
  const { badge } = vm.runInNewContext(`${ui.slice(ui.indexOf('const hasListing='), ui.indexOf('// Search merges a canonical group'))};({ badge: listingBadge })`, { t: key => key, e: text => text });
  const label = card => badge(card).match(/>([^<]+)</)?.[1] || '';
  const expected = card => (card.match === '推定' ? '依日版推定' : '非官方卡號，待確認');
  for (const set of SETS) {
    const page = await value('browse_series_cards($1, $2)', ['pokemon', `pokemon-tcgdex-tw-${set}`.toLowerCase()]);
    const got = Object.fromEntries(page.cards.map(card => [card.id, label({ ...card, printings: page.printings.filter(item => item.cardId === card.id) })]).filter(([, text]) => text));
    assert.deepEqual(got, Object.fromEntries(plan.filter(card => card.set === set).map(card => [idOf(card), expected(card)])), set);
  }
  for (const card of plan) {
    assert.equal(label((await value('get_card_detail($1)', [idOf(card)])).cards.find(item => item.id === idOf(card))), expected(card), `${idOf(card)} 詳細頁`);
    const found = await value(`search_cards_ranked(array[$1], array[$2], 40, null, 0, null)`, [`%${card.set}-${card.number}%`.toLowerCase(), `${card.set}-${card.number}`]);
    assert.equal(label(found.cards.find(item => item.id === idOf(card))), expected(card), `${idOf(card)} 搜尋`);
    assert.ok(found.cards.filter(item => item.id !== idOf(card)).every(item => !label(item)), `${idOf(card)} 同號的日版沒有標示`);
  }
  assert.equal(await marked(unmark), 168);
  assert.deepEqual(await state(), original);
  await pg.exec(down);
});

test('同號連結函式：拒絕連推定卡，推定卡的中文名不影響整系列檢查；一般卡照連；退回後函式和原本相同', async () => {
  const LINK = '20261229161000_link_same_number_refuse_curated', change = read(`supabase/migrations/${LINK}.sql`), undo = read(`supabase/rollback/${LINK}.down.sql`);
  const source = () => value(`pg_get_functiondef('private.link_pokemon_jp_tw_same_number(jsonb,text,boolean)'::regprocedure)`);
  const link = async (...pairs) => (await value(`private.link_pokemon_jp_tw_same_number($1::jsonb, 'test', true)`, [JSON.stringify({ version: 1, rule: 'adr-0024', rows: pairs.map(([jpCardId, twCardId]) => ({ jpCardId, twCardId })) })])).links;
  await apply();
  // 日版 S11-101 有中文名時，舊函式會把它連到推定卡
  const JP = 'pokemon-tcgdex-ja-s11-101', TW = 'pokemon-curated-tw-s11-101', JP1 = 'pokemon-tcgdex-ja-s11-001', TW1 = 'pokemon-tcgdex-tw-s11-001';
  await pg.exec(`update tcg_cards set name_zh = '妖火紅狐V' where id = '${JP}';
    insert into tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, name_zh, source) select '${JP1}', '${JP1}', 'pokemon', 'pokemon-tcgdex-ja-s11', 'S11-001', '001', name_zh, 'tcgdex-ja' from tcg_cards where id = '${TW1}'`);
  const original = await source();
  assert.equal(await link([JP, TW]), 1);
  await pg.exec(change); await pg.exec(change);
  await assert.rejects(link([JP, TW]), /tw-number-assumed/);
  assert.equal(await link([JP1, TW1]), 1);
  // 推定卡和日版的中文名不同：以前整個系列都不能連
  await pg.exec(`update tcg_cards set name_zh = '別的名字' where id = '${JP}'`);
  assert.equal(await link([JP1, TW1]), 1);
  // 一般台版卡名字對不上，整個系列照樣停下
  await pg.exec(`update tcg_cards set name_zh = '別的名字', official_card_number = '002' where id = '${JP}'`);
  await assert.rejects(link([JP1, TW1]), /series not aligned: S11/);
  await pg.exec(`update tcg_cards set official_card_number = '101' where id = '${JP}'`);
  assert.equal((await rows(`select has_function_privilege('service_role', 'private.link_pokemon_jp_tw_same_number(jsonb,text,boolean)', 'execute') s, has_function_privilege('anon', 'private.link_pokemon_jp_tw_same_number(jsonb,text,boolean)', 'execute') a`)).map(row => `${row.s}${row.a}`)[0], 'truefalse');
  await pg.exec(undo); await pg.exec(undo);
  assert.equal(await source(), original);
  await assert.rejects(link([JP1, TW1]), /series not aligned: S11/);
  await pg.exec(`delete from tcg_cards where id = '${JP1}'; delete from tcg_canonical_cards where id = '${JP1}'; update tcg_cards set name_zh = null where id = '${JP}'`);
  await pg.exec(down);
});
