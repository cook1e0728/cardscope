// ADR 0078：53 張補卡的 SQL 在 PGlite 上跑，資料表由 supabase/migrations 建出來，既有卡用台灣官方搜尋的存檔。
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { buildSeriesGapManifest, officialSeriesFromEvidence } from '../providers/series-gap-manifest.mjs';
import { seriesNameFromLabel } from '../scripts/sync-pokemon-tw-new-series.mjs';
import { buildTwCardImageSql } from '../providers/pokemon-tw-card-images-plan.mjs';
import { hydrateBrowseCard } from '../providers/catalog-core.mjs';
import { parseCsvRows } from '../scripts/build-pokemon-ja-en.mjs';
import { migratedDb } from './helpers/main-db.mjs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const NAME = '20261227230000_pokemon_tw_sc2_pilot';
const up = read(`supabase/migrations/${NAME}.sql`), down = read(`supabase/rollback/${NAME}.down.sql`);
const preflight = read('docs/evidence/curated/pokemon-tw-sc2-20261227/preflight.sql');
const official = JSON.parse(read('docs/evidence/pokemon-tw/official-rarity-20261002.json')).details;
const officialNames = JSON.parse(read('docs/evidence/pokemon-tw/official-expansion-names-20261003.json')).expansions;
const [header, ...body] = parseCsvRows(read('docs/evidence/curated/pokemon-tw-sc2-20261227/cards.csv')).filter(row => row.length > 1);
const plan = body.map(row => Object.fromEntries(header.map((key, i) => [key, row[i]])));
const TABLES = ['tcg_games', 'tcg_series', 'tcg_canonical_cards', 'tcg_cards', 'tcg_printings', 'card_images', 'tcg_rarities'];
const BATCH = "metadata->>'curatedBatch' = 'pokemon-tw-sc2-pilot-20261227'";

let pg;
const rows = async (sql, params) => (await pg.query(sql, params)).rows;
const snapshot = async () => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await rows(`select to_jsonb(t)::text v from public.${table} t order by 1`)).map(row => row.v)])));
const apply = async () => (await pg.exec(up)).flatMap(result => result.rows).find(row => 'inserted_cards' in row);
const refuses = async (sql, message) => { await assert.rejects(pg.exec(sql), message); await pg.exec('rollback'); };

before(async () => {
  pg = await migratedDb(NAME);

  const cards = Object.values(official).filter(card => ['SC2a', 'SC2b', 'SC2D', 'S4a'].includes(card.list) && card.number)
    .map(card => ({ id: `pokemon-tcgdex-tw-${card.list}-${card.number}`.toLowerCase(), code: card.list, number: card.number, zh: card.nameZh }));
  await pg.query(`insert into tcg_rarities (game_id, rarity_code, rarity_label, rarity_tier) values ('pokemon','SR','SR',8), ('pokemon','HR','HR',5), ('pokemon','UR','UR',3) on conflict do nothing`);
  await pg.query(`insert into tcg_series (id, game_id, official_code, provider_id, name_zh, region, source) select 'pokemon-tcgdex-tw-' || lower(c), 'pokemon', c, c, c, 'TW', 'tcgdex-zh-tw' from unnest(array['SC2a','SC2b','SC2D','S4a']) c`);
  await pg.query(`insert into tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, name_zh, source)
    select distinct on (id) id, id, 'pokemon', 'pokemon-tcgdex-tw-' || lower(code), code || '-' || number, number, zh, 'tcgdex-zh-tw' from jsonb_to_recordset($1::jsonb) x(id text, code text, number text, zh text)`, [JSON.stringify(cards)]);
  await pg.query(`insert into tcg_printings (card_id, series_id, provider_id, region, language, local_set_code, local_card_number, source)
    select c.id, c.series_id, c.provider_id, 'TW', 'zh-Hant-TW', s.official_code, c.official_card_number, 'tcgdex-zh-tw' from tcg_cards c join tcg_series s on s.id = c.series_id`);
});
after(() => pg?.close());

test('新增正好 53 張，重跑 0 筆，既有資料逐列不變，退回後完全還原', async () => {
  const original = await snapshot();
  assert.deepEqual(await rows(`select series_id, count(*)::int n from tcg_cards where series_id like '%sc2%' group by 1 order by 1`),
    [['a', 145], ['b', 144], ['d', 157]].map(([set, n]) => ({ series_id: `pokemon-tcgdex-tw-sc2${set}`, n })));

  assert.deepEqual(await apply(), { inserted_cards: 53, inserted_printings: 53 });
  const applied = await snapshot();
  for (const table of TABLES) {
    const now = new Set(applied[table]);
    assert.ok(original[table].every(row => now.has(row)), `${table} 既有列不變`);
    assert.equal(applied[table].length - original[table].length, ['tcg_cards', 'tcg_printings', 'tcg_canonical_cards'].includes(table) ? 53 : 0, table);
  }

  assert.deepEqual(await rows(`select p.local_set_code "set", p.local_card_number number, p.rarity_code rarity, c.name_zh, c.name_ja, c.name_en, c.metadata->>'nameZhOfficialCard' name_zh_official_card, c.metadata->>'jpCounterpart' jp_counterpart
    from tcg_cards c join tcg_printings p on p.card_id = c.id where c.${BATCH} and c.rarity = p.rarity_code and c.official_card_number = p.local_card_number and c.rarity_tier is not null order by 1, 2`),
  plan.map(({ jp_tcgplayer_product, ...card }) => card));
  assert.deepEqual(await rows(`select distinct c.source, c.data_status, p.source ps, p.data_status pd, p.source_url, p.image_url from tcg_cards c join tcg_printings p on p.card_id = c.id where c.${BATCH}`),
    [{ source: 'bulbapedia', data_status: 'pending', ps: 'bulbapedia', pd: 'pending', source_url: null, image_url: null }]);

  assert.deepEqual(await apply(), { inserted_cards: 0, inserted_printings: 0 });
  assert.deepEqual(await snapshot(), applied);

  await pg.exec(down);
  assert.deepEqual(await snapshot(), original);
  await pg.exec(down);
  assert.deepEqual(await snapshot(), original);
});

test('狀態和盤點不同就整批停下，不留半套', async () => {
  const original = await snapshot();
  for (const [change, undo, message] of [
    ["update tcg_series set region = 'X' where id = 'pokemon-tcgdex-tw-sc2a'", "update tcg_series set region = 'TW' where id = 'pokemon-tcgdex-tw-sc2a'", /放錯庫.*SC2a=0/],
    ["update tcg_cards set name_zh = '別的名字' where id = 'pokemon-tcgdex-tw-s4a-147'", "update tcg_cards set name_zh = '智揮猩' where id = 'pokemon-tcgdex-tw-s4a-147'", /中文名.*SC2a-168/],
    ["update tcg_rarities set rarity_tier = null where rarity_code = 'HR'", "update tcg_rarities set rarity_tier = 5 where rarity_code = 'HR'", /稀有度表/]
  ]) {
    await pg.exec(change);
    await refuses(up, message);
    assert.equal((await rows(`select count(*)::int n from tcg_cards where ${BATCH}`))[0].n, 0);
    await pg.exec(undo);
  }
  await apply();
  await pg.exec("delete from tcg_cards where id = 'pokemon-curated-tw-sc2a-146'");
  await refuses(down, /實際 52 張/);
  await refuses(up, /作品列.*sc2a-146/);
  await pg.exec("delete from tcg_canonical_cards where id = 'pokemon-curated-tw-sc2a-146'");
  await apply();
  await pg.exec("update tcg_cards set canonical_id = 'pokemon-curated-tw-sc2a-146' where id = 'pokemon-tcgdex-tw-sc2a-002'");
  await refuses(down, /先解除連結/);
  await pg.exec("update tcg_cards set canonical_id = id where id = 'pokemon-tcgdex-tw-sc2a-002'");
  await pg.exec(down);
  assert.equal((await rows(`select count(*)::int n from tcg_canonical_cards where id like 'pokemon-curated-tw-%'`))[0].n, 0);
  assert.equal((await snapshot()).tcg_cards.length, original.tcg_cards.length);
});

test('已有同號的卡、版本或作品列：整批拒絕，既有列逐欄不變', async () => {
  const clean = await snapshot();
  const move = (id, to) => `update tcg_cards set official_card_number = '${to}' where id = '${id}'; update tcg_printings set local_card_number = '${to}' where card_id = '${id}';`;
  const first = 'pokemon-tcgdex-tw-sc2a-001';
  for (const [name, change, undo, message] of [
    ['來源缺 localId，存成完整代碼', move(first, 'SC2a-146'), move(first, '001'), /已有同號.*SC2a-146/],
    ['前導空白', move(first, ' 146'), move(first, '001'), /已有同號.*SC2a-146/],
    ['總張數不變、卡號被占用', move(first, '146'), move(first, '001'), /已有同號.*SC2a-146/],
    ['卡號帶分母', move(first, '146/145'), move(first, '001'), /已有同號.*SC2a-146/],
    ['只有版本同號', `update tcg_printings set local_card_number = '0170' where card_id = '${first}'`, `update tcg_printings set local_card_number = '001' where card_id = '${first}'`, /已有同號.*SC2a-170/],
    ['版本掛在別的系列', "update tcg_printings set local_set_code = 'sc2b', local_card_number = '172' where card_id = 'pokemon-tcgdex-tw-s4a-001'", "update tcg_printings set local_set_code = 'S4a', local_card_number = '001' where card_id = 'pokemon-tcgdex-tw-s4a-001'", /已有同號.*SC2b-172/],
    ['孤立的作品列', "insert into tcg_canonical_cards (id, game_id, name_zh) values ('pokemon-curated-tw-sc2a-146', 'pokemon', 'orphan')", "delete from tcg_canonical_cards where id = 'pokemon-curated-tw-sc2a-146'", /作品列.*sc2a-146/],
    ['同 id 的別張卡', "insert into tcg_cards (id, canonical_id, game_id, official_card_number, name_zh, source) values ('pokemon-curated-tw-sc2b-145', 'pokemon-curated-tw-sc2b-145', 'pokemon', '9', '別張', 'x')", "delete from tcg_cards where id = 'pokemon-curated-tw-sc2b-145'; delete from tcg_canonical_cards where id = 'pokemon-curated-tw-sc2b-145'", /同 id.*sc2b-145/]
  ]) {
    await pg.exec(change);
    const occupied = await snapshot();
    await refuses(up, message);
    assert.deepEqual(await snapshot(), occupied, name);
    await pg.exec(down);
    assert.deepEqual(await snapshot(), occupied, `${name}：沒套用成功就退回，也不動既有列`);
    await pg.exec(undo);
    assert.deepEqual(await snapshot(), clean, name);
  }
});

test('同號的各種寫法：卡片、版本各自都擋得住，上線前檢查列得出來；不同號不誤擋', async () => {
  const clean = await snapshot();
  const cross = (...lists) => lists.reduce((all, list) => all.flatMap(head => list.map(item => [...head, item])), [[]]);
  const prefixes = code => ['', `${code}-`, `${code.toLowerCase()}-`, `${code.toUpperCase()}-`, `${code} `, `${code}_`, code, `${code}–`, `pokemon-tcgdex-tw-${code.toLowerCase()}-`];
  const fullWidth = text => text.replace(/[!-~]/g, char => String.fromCharCode(char.charCodeAt(0) + 0xfee0));
  const used = new Set(plan.map(card => card.name_zh_official_card));
  const sets = ['SC2a', 'SC2b'].map(code => ({
    code, targets: plan.filter(card => card.set === code).map(card => card.number),
    // 中文名佐證用到的卡不能改號，否則會先被另一道檢查擋下。
    victims: Object.values(official).filter(card => card.list === code && !used.has(`${code}-${card.number}`)).map(card => `pokemon-tcgdex-tw-${code}-${card.number}`.toLowerCase()),
    forms: cross(['', ' ', '\t', '\u3000', '\u00a0'], prefixes(code), ['', '0', '000'], ['', ' ', '/145', ' / 145', '-2']).map(([space, prefix, zeros, tail]) => n => `${space}${prefix}${zeros}${n}${tail}`)
      .concat(n => fullWidth(`${code}-${n}/145`), n => `${code} - ${n}`, n => `#${n}`)
  }));
  const occupy = async (column, moves) => {
    const [table, key] = column === 'official_card_number' ? ['tcg_cards', 'id'] : ['tcg_printings', 'card_id'];
    await pg.query(`update ${table} t set ${column} = x.num, provider_id = coalesce(x.provider, t.provider_id) from jsonb_to_recordset($1::jsonb) x(id text, num text, provider text) where t.${key} = x.id`, [JSON.stringify(moves)]);
  };
  // 一次放進一批寫法，每種各占一個號碼；up 失敗後整筆交易退回，連同這裡的改動。
  const check = async (column, moves) => {
    await pg.exec('begin');
    await occupy(column, moves);
    const expected = moves.map(row => row.target).sort();
    const listed = await rows(preflight);
    const missed = moves.filter(row => !listed.some(hit => hit.card_id === row.id && hit.target === row.target)).map(row => JSON.stringify(row.num));
    assert.deepEqual(missed, [], `${column}：上線前檢查漏掉`);
    assert.equal(listed.length, moves.length);
    const error = await pg.exec(up).then(() => assert.fail(`${column}：沒有擋下`), e => e);
    await pg.exec('rollback');
    assert.match(error.message, /已有同號的卡或版本/);
    assert.deepEqual(error.message.split('：')[1].split(', ').sort(), expected, column);
  };
  assert.match(preflight, /^(select|with)\b/, 'run-sql.mjs --read-only 只收 SELECT／WITH 開頭');
  assert.deepEqual(await rows(preflight), []);
  for (const column of ['official_card_number', 'local_card_number']) {
    const batch = Math.min(...sets.map(set => set.targets.length));
    for (let from = 0; from < sets[0].forms.length; from += batch) {
      await check(column, sets.flatMap(({ code, targets, victims, forms }) => forms.slice(from, from + batch)
        .map((form, i) => ({ id: victims[i], num: form(targets[i]), target: `${code}-${targets[i]}` }))));
    }
    // 號碼欄是空的，只剩來源編號認得出來。
    await check(column, sets.flatMap(({ code, targets, victims }) => ['', ' '].map((num, i) => ({ id: victims[i], num, provider: `${code}-${targets[i]}`, target: `${code}-${targets[i]}` }))));
  }
  const others = sets.flatMap(({ code, victims }) => [`${code}-14`, `${code}-1460`, '1/146', ` ${code}-001/146`, 'SC2D-146'].map((num, i) => ({ id: victims[i], num })));
  for (const column of ['official_card_number', 'local_card_number']) await occupy(column, others);
  assert.deepEqual(await rows(preflight), []);
  assert.deepEqual(await apply(), { inserted_cards: 53, inserted_printings: 53 });
  assert.deepEqual(await rows(preflight), [], '這一批自己的卡不算衝突');
  await pg.exec(down);
  const original = others.map(({ id }) => ({ id, num: id.split('-').at(-1) }));
  for (const column of ['official_card_number', 'local_card_number']) await occupy(column, original);
  assert.deepEqual(await snapshot(), clean);
});

test('退回時遇到不是這一批建立的列就停下', async () => {
  await apply();
  const card = 'pokemon-curated-tw-sc2a-146';
  for (const [change, undo, message] of [
    [`update tcg_canonical_cards set created_at = created_at - interval '1 day' where id = '${card}'`, `update tcg_canonical_cards set created_at = created_at + interval '1 day' where id = '${card}'`, /作品列不是這一批建立/],
    [`update tcg_printings set card_id = '${card}' where card_id = 'pokemon-tcgdex-tw-sc2a-001'`, `update tcg_printings set card_id = 'pokemon-tcgdex-tw-sc2a-001' where card_id = '${card}' and source = 'tcgdex-zh-tw'`, /別的版本或卡圖/],
    [`insert into card_images (card_id, source, image_url) values ('${card}', 'x', 'https://example.test/a.png')`, `delete from card_images where card_id = '${card}'`, /別的版本或卡圖/]
  ]) {
    await pg.exec(change);
    const before = await snapshot();
    await refuses(down, message);
    assert.deepEqual(await snapshot(), before);
    await pg.exec(undo);
  }
  await pg.exec(down);
  assert.equal((await rows(`select count(*)::int n from tcg_cards where ${BATCH}`))[0].n, 0);
});

test('玩家看得到「非官方卡號，待確認」：系列、搜尋、詳細頁各 53 張，別的卡沒有，清掉標記就消失', async () => {
  const ui = read('ui-enhancements.js');
  const { badge, note } = vm.runInNewContext(`${ui.slice(ui.indexOf('const hasListing='), ui.indexOf('// Search merges a canonical group'))};({ badge: listingBadge, note: listingNote })`, { t: key => key, e: value => value });
  const shows = card => badge(card).includes('>非官方卡號，待確認<') && note(card).includes('>非官方卡號，待確認<');
  const value = async (sql, params) => (await rows(`select ${sql} v`, params))[0].v;
  const seriesCards = async set => {
    const page = await value('browse_series_cards($1, $2)', ['pokemon', `pokemon-tcgdex-tw-${set}`]);
    return page.cards.map(card => ({ ...card, printings: page.printings.filter(printing => printing.cardId === card.id) }));
  };
  await apply();
  const listed = [...await seriesCards('sc2a'), ...await seriesCards('sc2b'), ...await seriesCards('sc2d')];
  assert.deepEqual(listed.filter(shows).map(card => card.id).sort(), plan.map(card => `pokemon-curated-tw-${card.set}-${card.number}`.toLowerCase()).sort());
  for (const { set, number } of plan) {
    const id = `pokemon-curated-tw-${set}-${number}`.toLowerCase();
    assert.ok(shows((await value('get_card_detail($1)', [id])).cards.find(card => card.id === id)), `${id} 詳細頁`);
    const found = await value(`search_cards_ranked(array[$1], array[$2], 40, 'TW', 0, null)`, [`%${set}-${number}%`.toLowerCase(), `${set}-${number}`]);
    assert.ok(shows(found.cards.find(card => card.id === id)), `${id} 搜尋`);
  }
  await pg.exec("update tcg_printings set metadata = metadata - 'officialListing' where source = 'bulbapedia'");
  assert.equal((await seriesCards('sc2a')).filter(shows).length, 0);
  await pg.exec(down);
});

test('核對表：卡號連續、中文名都在台灣官方存檔、日版 53 張剛好各對一張', () => {
  const span = (set, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${set}-${from + i}`);
  assert.deepEqual(plan.map(card => `${card.set}-${card.number}`), [...span('SC2a', 146, 170), ...span('SC2b', 145, 172)]);
  const names = new Map(Object.values(official).map(card => [`${card.list}-${card.number}`, card.nameZh]));
  for (const card of plan) assert.equal(card.name_zh, names.get(card.name_zh_official_card), `${card.set}-${card.number}`);
  assert.equal(new Set(plan.map(card => card.jp_counterpart)).size, 53);
  const count = {};
  for (const card of plan) count[card.set + card.rarity] = (count[card.set + card.rarity] || 0) + 1;
  assert.deepEqual(count, { SC2aSR: 12, SC2aHR: 9, SC2aUR: 4, SC2bSR: 15, SC2bHR: 8, SC2bUR: 5 });
});

test('稽核：官方原標籤和整理過的系列名結果相同；補完這 53 張後不再標記；判斷不了的會列出來', () => {
  const all = Object.values(official).filter(card => card.number && Number(card.total));
  const officialSeries = officialSeriesFromEvidence(officialNames, official);
  const cards = all.map(card => ({ id: `${card.list}-${card.number}`, seriesId: card.list, official_card_number: card.number }));
  const pilot = plan.map(card => ({ id: `new-${card.set}-${card.number}`, seriesId: card.set, official_card_number: card.number }));
  // metadata.total 是收錄總數（含高稀有度），故意給錯的值，確認沒有拿它當印刷總數。
  const audit = (rename, list) => buildSeriesGapManifest({ asOf: '2026-12-27T00:00:00Z', officialSeries, cards: list,
    series: [...new Set(all.map(card => card.list))].map(code => ({ id: code, game: 'pokemon', region: 'TW', officialCode: code, nameZh: rename(officialNames[code] ?? code), metadata: { total: 999 } })) }).summary;
  const flagged = audit(label => label, cards).expansionsWithoutSecretCards;
  for (const code of ['SC2a', 'SC2b', 'S4a']) assert.ok(flagged.includes(code), code);
  for (const code of ['SC2D', 'SV8a', 'SC1a']) assert.ok(!flagged.includes(code), code);
  assert.deepEqual(audit(seriesNameFromLabel, cards).expansionsWithoutSecretCards, flagged);
  const fixed = audit(seriesNameFromLabel, [...cards, ...pilot]).expansionsWithoutSecretCards;
  assert.deepEqual(flagged.filter(code => !fixed.includes(code)).sort(), ['SC2a', 'SC2b']);

  const { summary } = buildSeriesGapManifest({ officialSeries, cards: [{ id: 'x', seriesId: 'M9', official_card_number: '001' }], series: [{ id: 'M9', game: 'pokemon', region: 'TW', officialCode: 'M9', nameZh: '新的一彈' }] });
  assert.deepEqual(summary.secretCheckSkipped, [{ officialCode: 'M9', reason: 'type-unknown' }], '存檔之後才出的系列不能默默略過');
});

const ART = '20261229120000_pokemon_tw_sc2_borrowed_art', ART_DIR = 'docs/evidence/curated/pokemon-tw-sc2-jp-art-20261229';
const artUp = read(`supabase/migrations/${ART}.sql`), artDown = read(`supabase/rollback/${ART}.down.sql`), artPreflight = read(`${ART_DIR}/preflight.sql`), artOthers = read(`${ART_DIR}/other-jp-only.sql`);
const applyArt = async () => (await pg.exec(artUp)).flatMap(result => result.rows).find(row => 'inserted_images' in row).inserted_images;
const CLEAN = { cards: 53, tw_only: 53, linked: 0, with_image: 0, priced: 0, borrowed: 0 };

test('暫用日版卡圖：只新增 53 筆圖片，逐張對得上清單，重跑 0 筆，退回後完全還原', async () => {
  await refuses(artUp, /整批不寫/);
  await apply();
  const original = await snapshot();
  for (const sql of [artPreflight, artOthers]) assert.match(sql, /^(select|with)\b/, 'run-sql.mjs --read-only 只收 SELECT／WITH 開頭');
  assert.deepEqual(await rows(artPreflight), [CLEAN]);
  assert.equal(await applyArt(), 53);
  const applied = await snapshot();
  for (const table of TABLES.filter(table => table !== 'card_images')) assert.deepEqual(applied[table], original[table], `${table} 不變`);
  const [artHeader, ...artBody] = parseCsvRows(read(`${ART_DIR}/art-map.csv`)).filter(row => row.length > 1);
  const map = artBody.map(row => Object.fromEntries(artHeader.map((key, i) => [key, row[i]])));
  // 商品編號要和建卡時的盤點一致；27 張 SR 對過台版卡面，26 張 HR／UR 是推定
  assert.deepEqual(map.map(row => [row.set, row.number, row.tcgplayer_product]), plan.map(card => [card.set, card.number, card.jp_tcgplayer_product]));
  assert.deepEqual([map.filter(row => row.match === '已對過台版卡面').length, map.filter(row => row.match === '推定').length], [27, 26]);
  assert.ok(map.every(row => (row.rarity === 'SR') === (row.match === '已對過台版卡面')));
  assert.deepEqual((await rows('select card_id, rights_note from card_images order by card_id')).map(row => row.rights_note), [...map].sort((a, b) => `${a.set}-${a.number}` < `${b.set}-${b.number}` ? -1 : 1).map(row => `ADR 0078 暫用日版卡圖（pokemon-tw-sc2-jp-art-20261229） stand-in:${row.jp_card}`));
  assert.deepEqual(await rows(artPreflight), [{ ...CLEAN, with_image: 53, borrowed: 53 }]);
  const images = await rows('select card_id, canonical_id, language, source, image_url, source_url, is_primary, image_rights_status from card_images order by card_id');
  assert.deepEqual(images, map.map(row => { const id = `pokemon-curated-tw-${row.set}-${row.number}`.toLowerCase(); return { card_id: id, canonical_id: id, language: 'ja-JP', source: 'tcgplayer', image_url: row.image_url, source_url: `https://www.tcgplayer.com/product/${row.tcgplayer_product}`, is_primary: false, image_rights_status: 'not-provided' }; }).sort((a, b) => a.card_id < b.card_id ? -1 : 1));

  assert.equal(await applyArt(), 0);
  assert.deepEqual(await snapshot(), applied);
  await refuses(down, /卡圖|圖/);
  await pg.exec(artDown);
  assert.deepEqual(await snapshot(), original);
  await pg.exec(artDown);
  assert.deepEqual(await snapshot(), original);
});

test('暫用日版卡圖：已有台版圖的卡略過；卡片被改過就整批不寫；退回不動台版圖', async () => {
  const ID = 'pokemon-curated-tw-sc2a-146', count = async () => (await rows('select count(*)::int n from card_images'))[0].n;
  await pg.exec(`insert into card_images (card_id, canonical_id, language, source, image_url, image_rights_status) values ('${ID}', '${ID}', 'zh-Hant-TW', 'pokemon-tw-official', 'https://asia.pokemon-card.com/tw/card-img/x.png', 'not-provided')`);
  assert.equal(await applyArt(), 52);
  await pg.exec(artDown);
  assert.equal(await count(), 1);
  await pg.exec('delete from card_images');

  for (const [change, undo] of [
    [`update tcg_cards set rarity = 'UR' where id = '${ID}'`, `update tcg_cards set rarity = 'SR' where id = '${ID}'`],
    [`update tcg_cards set canonical_id = '${ID}' where id = 'pokemon-tcgdex-tw-sc2a-002'`, "update tcg_cards set canonical_id = id where id = 'pokemon-tcgdex-tw-sc2a-002'"],
    [`update tcg_printings set region = 'JP' where card_id = '${ID}'`, `update tcg_printings set region = 'TW' where card_id = '${ID}'`]
  ]) {
    await pg.exec(change);
    await refuses(artUp, /整批不寫.*SC2a-146/);
    assert.equal(await count(), 0);
    await pg.exec(undo);
  }
});

test('其他只有日版圖的台版卡：語言、來源、網址、掛在版本列上的圖都算到，這 53 張和有台版圖的不算', async () => {
  const card = n => `pokemon-tcgdex-tw-sc2a-00${n}`, count = async () => { const [row] = await rows(artOthers); return [Number(row.affected), Number(row.only_jp_art), Number(row.switches_to_own_art)]; };
  assert.deepEqual(await count(), [0, 0, 0]);
  await applyArt();
  assert.deepEqual(await count(), [0, 0, 0], '這 53 張不算在內');
  const image = (n, language, source, url) => pg.query('insert into card_images (card_id, canonical_id, language, source, image_url) values ($1, $1, $2, $3, $4)', [card(n), language, source, url]);
  const tw = 'https://asia.pokemon-card.com/tw/card-img/a.png';
  await image(1, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/1.jpg');
  await image(2, null, 'pokemon-card-official-jp', 'https://img.example/2.jpg');
  await pg.query('update tcg_printings set image_url = $2 where card_id = $1', [card(3), 'https://www.pokemon-card.com/3.jpg']);
  await image(4, 'ja-JP', 'tcgplayer', 'https://product-images.tcgplayer.com/4.jpg');
  await image(4, 'zh-Hant-TW', 'pokemon-tw-official', tw);
  await image(5, 'zh-Hant-TW', 'pokemon-tw-official', tw);
  assert.deepEqual(await count(), [4, 3, 1]);
  await pg.query('update tcg_printings set image_url = null where card_id = $1', [card(3)]);
  await pg.exec('delete from card_images');
});

test('借用圖仍算缺圖：補圖工具照樣補上台版圖，畫面改用台版圖，退回只刪日版圖', async () => {
  const ID = 'pokemon-curated-tw-sc2a-146', sql = buildTwCardImageSql([{ cardId: ID, detailId: '4321' }], 'later');
  await applyArt();
  await pg.exec(sql.write);
  const images = (await rows('select card_id, language, source, image_url, is_primary, image_rights_status from card_images where card_id = $1', [ID]))
    .map(row => ({ cardId: row.card_id, language: row.language, source: row.source, imageUrl: row.image_url, isPrimary: row.is_primary, imageRightsStatus: row.image_rights_status }));
  assert.equal(images.length, 2);
  const card = hydrateBrowseCard({ id: ID, game: 'pokemon' }, new Map([[ID, [{ cardId: ID, region: 'TW', language: 'zh-Hant-TW' }]]]), new Map([[ID, images]]));
  assert.match(card.imageUrl, /asia\.pokemon-card\.com\/tw\/card-img\/tw00004321\.png/);
  assert.deepEqual(card.fallbackImageRegions, ['JP']);
  await refuses(sql.write, /ELIGIBLE_COUNT_MISMATCH/);
  await pg.exec(artDown);
  assert.deepEqual((await rows('select source from card_images')).map(row => row.source), ['pokemon-tw-official']);
  await pg.exec('delete from card_images');
});

test('依日版推定：只標沒看過台版卡面的 26 張，重跑 0 筆，更正過的不被改回，退回完全還原', async () => {
  const LABEL = '20261229160000_pokemon_tw_sc2_inferred_label', mark = read(`supabase/migrations/${LABEL}.sql`), unmark = read(`supabase/rollback/${LABEL}.down.sql`);
  const marked = async sql => { const row = (await pg.exec(sql)).flatMap(result => result.rows).find(item => 'marked' in item || 'unmarked' in item); return row.marked ?? row.unmarked; };
  // updated_at 一定會變，其他欄位都要能還原
  const state = async () => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await rows(`select (to_jsonb(t) - 'updated_at')::text v from public.${table} t order by 1`)).map(row => row.v)])));
  await pg.exec(artDown); await pg.exec(down);
  await refuses(mark, /應該是 26 張，實際 0 張/);
  await apply();
  const original = await state();
  assert.equal(await marked(mark), 26);
  const after = await state();
  for (const table of TABLES.filter(name => name !== 'tcg_printings')) assert.deepEqual(after[table], original[table], `${table} 不變`);
  assert.equal(after.tcg_printings.filter(row => !original.tcg_printings.includes(row)).length, 26);
  const [artHeader, ...artBody] = parseCsvRows(read(`${ART_DIR}/art-map.csv`)).filter(row => row.length > 1);
  const guessed = artBody.map(row => Object.fromEntries(artHeader.map((key, i) => [key, row[i]]))).filter(row => row.match === '推定').map(row => `pokemon-curated-tw-${row.set}-${row.number}`.toLowerCase()).sort();
  const inferred = async () => (await rows(`select card_id from tcg_printings where metadata->>'officialListing' = 'tw-jp-inferred' order by 1`)).map(row => row.card_id);
  assert.deepEqual(await inferred(), guessed);
  assert.deepEqual(await rows(read('docs/evidence/curated/pokemon-tw-inferred-label-20261229/status.sql')), [{ sc2_inferred: 26, sc2_plain: 27, batch1_inferred: 0, batch1_plain: 0, batch2_inferred: 0, batch3_inferred: 0, batch4_inferred: 0, other_inferred: 0 }]);
  assert.equal(await marked(mark), 0);
  assert.deepEqual(await state(), after);

  // 確認一張：只改資料，標示就消失；重跑與退回都不會把它標回去
  const ID = 'pokemon-curated-tw-sc2a-158';
  await pg.exec(`update tcg_printings set metadata = metadata - 'officialListing', data_status = 'verified' where card_id = '${ID}'`);
  assert.equal(await marked(mark), 0);
  assert.deepEqual(await inferred(), guessed.filter(id => id !== ID));
  assert.equal(await marked(unmark), 25);
  assert.equal((await rows(`select metadata ? 'officialListing' v from tcg_printings where card_id = '${ID}'`))[0].v, false);
  // 退回後重新套用：看過實卡的那張照樣跳過；稀有度更正過也不影響重跑
  await pg.exec("update tcg_cards set rarity = 'SR' where id = 'pokemon-curated-tw-sc2a-159'");
  assert.equal(await marked(mark), 25);
  assert.equal(await marked(mark), 0);
  assert.deepEqual(await inferred(), guessed.filter(id => id !== ID));
  await pg.exec("update tcg_cards set rarity = 'HR' where id = 'pokemon-curated-tw-sc2a-159'");
  assert.equal(await marked(unmark), 25);
  await pg.exec(`update tcg_printings set data_status = 'pending' where card_id = '${ID}'`);
  await refuses(mark, /標示或狀態和核對時不同/);
  await pg.exec(`update tcg_printings set metadata = metadata || '{"officialListing": "tw-not-listed"}', data_status = 'pending' where card_id = '${ID}'`);
  assert.deepEqual(await state(), original);
  assert.equal(await marked(unmark), 0);
  await pg.exec(down);
});
