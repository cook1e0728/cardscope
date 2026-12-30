// ADR 0078：舊彈大獎卡第 2–4 批在 PGlite 上跑，三批用同一組檢查。做法和第一批的測試相同；這三批寫入時就帶「依日版推定」。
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
const key = card => `${card.set}-${card.number}`, idOf = card => `pokemon-curated-tw-${key(card)}`.toLowerCase(), jaId = card => `pokemon-tcgdex-ja-${key(card)}`.toLowerCase();
const load = (no, stamp, count, others, rarity) => {
  const name = `${stamp}_pokemon_tw_secret_batch${no}`, batch = `pokemon-tw-secret-batch${no}-20261229`, dir = `docs/evidence/curated/${batch}`;
  const [header, ...body] = parseCsvRows(read(`${dir}/cards.csv`)).filter(row => row.length > 1);
  const plan = body.map(row => Object.fromEntries(header.map((field, i) => [field, row[i]])));
  return { no, name, batch, count, others, rarity, plan, sets: Object.keys(count), total: plan.length, up: read(`supabase/migrations/${name}.sql`), down: read(`supabase/rollback/${name}.down.sql`), imagesDown: read(`supabase/rollback/${name}.images.down.sql`),
    preflight: read(`${dir}/preflight.sql`), status: read(`${dir}/status.sql`) };
};
// others：寫入前這幾個系列在正式站的張數（2026-12-29 用公開 API 查）。rarity：拿來測「稀有度表缺」的代碼。
const BATCHES = [
  load(2, '20261229170000', { S9: 27, S9a: 26, S8: 29, S8b: 99 }, 451, 'CSR'),
  load(3, '20261229170500', { S7D: 23, S7R: 23, S6a: 32, S6H: 25, S6K: 25, S5a: 26, S5R: 21, S5I: 21 }, 553, 'HR'),
  load(4, '20261229171000', { S4a: 137 }, 190, 'SSR')
];
const ALL = BATCHES.flatMap(batch => batch.plan);
const official = Object.values(JSON.parse(read('docs/evidence/pokemon-tw/official-rarity-20261002.json')).details);
// 官方存檔裡沒有卡號的兩種：S8a 基本能量在站上用屬性代碼當號碼，S8b 莫魯貝可V-UNION 是 056–059 四張。
const ENERGY = { 基本草能量: 'GRA', 基本火能量: 'FIR', 基本水能量: 'WAT', 基本雷能量: 'LIG', 基本超能量: 'PSY', 基本鬥能量: 'FIG', 基本惡能量: 'DAR', 基本鋼能量: 'MET' };
const site = official.flatMap(card => card.number ? [card] : card.list === 'S8a' && ENERGY[card.nameZh] ? [{ ...card, number: ENERGY[card.nameZh] }]
  : card.list === 'S8b' && card.nameZh === '莫魯貝可V-UNION' ? ['056', '057', '058', '059'].map(number => ({ ...card, number })) : []);
// 官方存檔的 Ｑ 是半形，站上（TCGdex 來源）存的是全形。2026-12-30 用唯讀查詢核對：514 張的佐證卡只有 S5I-027、S8b-076、S8b-077 不同；搜尋會一起出現的 SCb-064、SI-197 也是全形。
for (const card of site) if (['S5I-027', 'S8b-076', 'S8b-077', 'SCB-064', 'SI-197'].includes(`${card.list}-${card.number}`)) card.nameZh = card.nameZh.replace('Q', 'Ｑ');
const TABLES = ['tcg_games', 'tcg_series', 'tcg_canonical_cards', 'tcg_cards', 'tcg_printings', 'card_images', 'tcg_rarities', 'price_snapshots'], WRITTEN = ['tcg_cards', 'tcg_printings', 'tcg_canonical_cards', 'card_images'];
const labelStatus = read('docs/evidence/curated/pokemon-tw-inferred-label-20261229/status.sql');
const ui = read('ui-enhancements.js');
const { badge } = vm.runInNewContext(`${ui.slice(ui.indexOf('const hasListing='), ui.indexOf('// Search merges a canonical group'))};({ badge: listingBadge })`, { t: text => text, e: text => text });
const label = card => badge(card).match(/>([^<]+)</)?.[1] || '';

let pg;
const rows = async (sql, params) => (await pg.query(sql, params)).rows;
const value = async (sql, params) => (await rows(`select ${sql} v`, params))[0].v;
const snapshot = async () => Object.fromEntries(await Promise.all(TABLES.map(async table => [table, (await rows(`select to_jsonb(t)::text v from public.${table} t order by 1`)).map(row => row.v)])));
const apply = async batch => Object.values((await pg.exec(batch.up)).flatMap(result => result.rows).find(row => 'inserted_cards' in row));
const refuses = async (sql, message) => { await assert.rejects(pg.exec(sql), message); await pg.exec('rollback'); };
const inferred = async () => { const { batch2_inferred: b2, batch3_inferred: b3, batch4_inferred: b4, other_inferred: other } = (await rows(labelStatus))[0]; return [b2, b3, b4, other]; };

before(async () => {
  pg = await migratedDb(BATCHES[0].name);
  const lists = new Set([...BATCHES.flatMap(batch => batch.sets), ...ALL.map(card => card.name_zh_official_card.split('-')[0])]);
  const tw = site.filter(card => lists.has(card.list)).map(card => ({ region: 'TW', source: 'tcgdex-zh-tw', series: `pokemon-tcgdex-tw-${card.list}`.toLowerCase(), code: card.list, number: card.number, zh: card.nameZh, ja: null }));
  const jp = ALL.map(card => ({ region: 'JP', source: 'tcgdex-ja', series: `pokemon-tcgdex-ja-${card.set}`.toLowerCase(), code: card.set, number: card.number, zh: null, ja: card.name_ja }));
  const cards = JSON.stringify([...tw, ...jp].map(card => ({ ...card, id: `${card.series}-${card.number}`.toLowerCase() })));
  const input = 'jsonb_to_recordset($1::jsonb) x(id text, region text, source text, series text, code text, number text, zh text, ja text)';
  await pg.exec(`insert into tcg_rarities (game_id, rarity_code, rarity_label, rarity_tier) values ('pokemon','SR','SR',8), ('pokemon','HR','HR',5), ('pokemon','UR','UR',3), ('pokemon','CHR','CHR',9), ('pokemon','CSR','CSR',7), ('pokemon','S','S',8), ('pokemon','SSR','SSR',6) on conflict do nothing`);
  await pg.query(`insert into tcg_series (id, game_id, official_code, provider_id, name_zh, region, source) select distinct series, 'pokemon', code, code, code, region, source from ${input}`, [cards]);
  await pg.query(`insert into tcg_cards (id, canonical_id, game_id, series_id, provider_id, official_card_number, name_zh, name_ja, search_text, source)
    select distinct on (id) id, id, 'pokemon', series, code || '-' || number, number, zh, ja, concat_ws(' ', code || '-' || number, zh, ja), source from ${input}`, [cards]);
  await pg.query(`insert into tcg_printings (card_id, series_id, provider_id, region, language, local_set_code, local_card_number, source)
    select distinct on (id) id, series, code || '-' || number, region, case region when 'TW' then 'zh-Hant-TW' else 'ja-JP' end, code, number, source from ${input}`, [cards]);
  await pg.exec(`insert into price_snapshots (card_id, provider, variant, currency, snapshot_date, amount) select id, 'tcgplayer', 'tcgcsv-Holofoil', 'USD', current_date, 12.34 from tcg_cards where id like 'pokemon-tcgdex-ja-%'`);
  await pg.exec('analyze');
});
after(() => pg?.close());

test('核對表：張數、卡號不重複、中文名和站上的台灣官方卡逐字相同、日版一張對一張、排除的不在裡面、全部是推定', () => {
  const names = new Map(site.map(card => [`${card.list}-${card.number}`, card.nameZh]));
  assert.deepEqual(BATCHES.map(batch => batch.total), [181, 196, 137]);
  for (const batch of BATCHES) for (const set of batch.sets) assert.equal(batch.plan.filter(card => card.set === set).length, batch.count[set], set);
  for (const card of ALL) {
    assert.equal(card.name_zh, names.get(card.name_zh_official_card), key(card));
    assert.ok(!names.has(key(card)), `${key(card)} 官方沒列`);
    assert.ok(card.jp_counterpart.startsWith(`${key(card)}/`), key(card));
    assert.equal(card.match, '推定');
  }
  for (const pick of [key, card => card.jp_counterpart, card => card.jp_tcgplayer_product]) assert.equal(new Set(ALL.map(pick)).size, 514);
  for (const skipped of ['S8b-263', 'S8b-266', 'S4a-191', 'S4a-192', 'S4a-197']) assert.ok(!ALL.some(card => key(card) === skipped), skipped);
});

test('上線前檢查和寫入 SQL 用同一份對照表，寫入前的每一項檢查都有', () => {
  for (const { no, up, preflight } of BATCHES) {
    const list = up.split('insert into tw_secret values\n')[1].split(';\n')[0];
    assert.ok(preflight.includes(`${list}\n)`), `第 ${no} 批對照表`);
    const guard = up.split('do $$')[1].split('end $$')[0], flat = text => text.replace(/\s+/g, ' '), whole = flat(preflight);
    const checks = [...guard.matchAll(/ into bad\s+(from [^;]+);\s+if bad is not null then raise exception '([^%]+)：%'/g)];
    assert.equal(checks.length, guard.match(/ into bad/g).length, `第 ${no} 批每一項都比到`);
    for (const [, from, message] of checks) {
      assert.ok(whole.includes(flat(from)), `第 ${no} 批「${message}」的條件`);
      assert.ok(preflight.includes(`'${message.replace('放錯庫，或', '')}'`), `第 ${no} 批「${message}」的說明`);
    }
  }
});

for (const batch of BATCHES) {
  const { plan, total, sets } = batch, first = plan[0], last = plan.at(-1), S = 'pokemon-tcgdex-tw-';

  test(`第 ${batch.no} 批：新增正好 ${total} 張，逐張對得上清單；重跑 0 筆；既有資料逐列不變；退回後完全還原`, async () => {
    const original = await snapshot(), EMPTY = { cards: 0, printings: 0, tw_only: 0, with_label: 0, borrowed: 0, other_images: 0, linked: 0, priced: 0, other_cards: batch.others };
    for (const sql of [batch.preflight, batch.status]) assert.match(sql, /^(select|with)\b/, 'run-sql.mjs --read-only 只收 SELECT／WITH 開頭');
    assert.deepEqual(await rows(batch.preflight), []);
    assert.deepEqual(await rows(batch.status), [EMPTY]);
    assert.deepEqual(await apply(batch), [total, total, total]);
    const applied = await snapshot();
    for (const table of TABLES) {
      const now = new Set(applied[table]);
      assert.ok(original[table].every(row => now.has(row)), `${table} 既有列不變`);
      assert.equal(applied[table].length - original[table].length, WRITTEN.includes(table) ? total : 0, table);
    }
    assert.deepEqual(await rows(batch.preflight), [], '這一批自己的卡不算衝突');
    assert.deepEqual(await rows(batch.status), [{ ...EMPTY, cards: total, printings: total, tw_only: total, with_label: total, borrowed: total }]);
    const stored = await rows(`select c.id, c.canonical_id, c.series_id, c.rarity, p.rarity_code, p.region, p.source_url, p.image_url printing_image, p.metadata, c.source, c.data_status, c.official_card_number number, p.local_card_number, c.name_zh, c.name_ja, c.name_en,
        c.metadata->>'nameZhOfficialCard' zh_card, c.metadata->>'jpCounterpart' jp, i.language, i.source image_source, i.image_url, i.source_url image_page, i.is_primary, i.rights_note
      from tcg_cards c join tcg_printings p on p.card_id = c.id join card_images i on i.card_id = c.id where c.metadata->>'curatedBatch' = $1 and c.rarity_tier is not null order by c.id`, [batch.batch]);
    assert.deepEqual(stored, plan.map(card => ({ id: idOf(card), canonical_id: idOf(card), series_id: `${S}${card.set}`.toLowerCase(), rarity: card.rarity, rarity_code: card.rarity, region: 'TW', source_url: null, printing_image: null, metadata: { curatedBatch: batch.batch, officialListing: 'tw-jp-inferred' },
      source: 'tcgplayer', data_status: 'pending', number: card.number, local_card_number: card.number, name_zh: card.name_zh, name_ja: card.name_ja, name_en: card.name_en, zh_card: card.name_zh_official_card, jp: card.jp_counterpart,
      language: 'ja-JP', image_source: 'tcgplayer', image_url: `https://product-images.tcgplayer.com/fit-in/400x400/${card.jp_tcgplayer_product}.jpg`, image_page: `https://www.tcgplayer.com/product/${card.jp_tcgplayer_product}`, is_primary: false,
      rights_note: `ADR 0078 暫用日版卡圖（${batch.batch}） stand-in:${card.jp_counterpart}` })).sort((a, b) => a.id < b.id ? -1 : 1));
    assert.deepEqual(await apply(batch), [0, 0, 0]);
    assert.deepEqual(await snapshot(), applied);
    for (let run = 0; run < 2; run++) { await pg.exec(batch.down); assert.deepEqual(await snapshot(), original); }
  });

  test(`第 ${batch.no} 批：只撤圖後重跑會放回去；已有台版圖的卡略過；補圖工具照樣補上台版圖`, async () => {
    const original = await snapshot(), ID = idOf(first);
    const card = async () => hydrateBrowseCard({ id: ID, game: 'pokemon' }, new Map([[ID, [{ cardId: ID, region: 'TW', language: 'zh-Hant-TW', source: 'tcgplayer' }]]]),
      new Map([[ID, await rows('select card_id "cardId", language, source, image_url "imageUrl", is_primary "isPrimary", image_rights_status "imageRightsStatus" from card_images where card_id = $1', [ID])]]));
    await apply(batch);
    const borrowed = await card();
    assert.equal(borrowed.imageUrl, null);
    assert.deepEqual(borrowed.fallbackImageRegions, ['JP']);
    await pg.exec(batch.imagesDown);
    assert.deepEqual((await rows(batch.status)).map(row => [row.cards, row.borrowed]), [[total, 0]]);
    await pg.exec(buildTwCardImageSql([{ cardId: ID, detailId: '4321' }], 'later').write);
    assert.match((await card()).imageUrl, /asia\.pokemon-card\.com\/tw\/card-img\/tw00004321\.png/);
    assert.deepEqual(await apply(batch), [0, 0, total - 1]);
    await refuses(batch.down, /別的版本或卡圖/);
    await pg.exec(`delete from card_images where source = 'pokemon-tw-official'`);
    await pg.exec(batch.down);
    assert.deepEqual(await snapshot(), original);
  });

  test(`第 ${batch.no} 批：狀態和盤點不同、號碼或 id 已被占用，整批停下，一筆都不寫`, async () => {
    const clean = await snapshot(), series = `${S}${last.set}`.toLowerCase(), used = new Set(ALL.map(card => card.name_zh_official_card)),
      own = site.find(card => card.list === last.set && !used.has(`${card.list}-${card.number}`)).number, spare = `${series}-${own}`, elsewhere = `${S}s4-001`, bare = String(Number(last.number));
    const tier = await value(`(select rarity_tier from tcg_rarities where game_id = 'pokemon' and rarity_code = '${batch.rarity}')`), proof = last.name_zh_official_card, proofId = `${S}${proof}`.toLowerCase(), proofNumber = proof.split('-')[1];
    // 挑一張卡名有半形英文字母的，把站上那張改成全形。
    const latin = plan.find(card => /[A-Z]/.test(card.name_zh) && !/[\uff01-\uff5e]/.test(card.name_zh)), latinId = `${S}${latin.name_zh_official_card}`.toLowerCase(), wide = latin.name_zh.replace(/[A-Z]/g, letter => String.fromCharCode(letter.charCodeAt(0) + 0xfee0)),
      sameProof = plan.filter(card => card.name_zh_official_card === latin.name_zh_official_card).map(key).sort();
    // 不觸發作品列的別名同步，改回來才會和原本完全一樣。
    const quiet = sql => `set session_replication_role = replica; ${sql}; reset session_replication_role;`;
    const number = (id, to) => `update tcg_cards set official_card_number = '${to}' where id = '${id}'; update tcg_printings set local_card_number = '${to}' where card_id = '${id}';`;
    const target = key(last), taken = new RegExp(`已有同號.*${target}`), ID = idOf(first);
    assert.equal(await value(`(select count(*)::int from tcg_cards where id in ('${spare}', '${elsewhere}', '${proofId}'))`), 3);
    for (const [name, change, undo, message, listed = null] of [
      ['系列地區不對', `update tcg_series set region = 'X' where id = '${series}'`, `update tcg_series set region = 'TW' where id = '${series}'`, new RegExp(`系列張數.*${last.set}=0`)],
      ['稀有度表缺一種', `update tcg_rarities set rarity_tier = null where game_id = 'pokemon' and rarity_code = '${batch.rarity}'`, `update tcg_rarities set rarity_tier = ${tier} where game_id = 'pokemon' and rarity_code = '${batch.rarity}'`, new RegExp(`稀有度表缺：${batch.rarity}`)],
      ['中文名的佐證卡不見了', number(proofId, '912'), number(proofId, proofNumber), new RegExp(`中文名.*${target}`)],
      ['站上名稱只差全半形', quiet(`update tcg_cards set name_zh = '${wide}' where id = '${latinId}'`), quiet(`update tcg_cards set name_zh = '${latin.name_zh}' where id = '${latinId}'`), new RegExp(`中文名.*${key(latin)}`), sameProof],
      ['有前導零', number(spare, `0${last.number}`), number(spare, own), taken, [target]],
      ['沒補零', number(spare, bare), number(spare, own), taken, [target]],
      ['帶代碼與分母', number(spare, `${last.set.toLowerCase()}-${last.number}/070`), number(spare, own), taken, [target]],
      ['全形與空白', number(spare, ` ${last.number.replace(/\d/g, digit => String.fromCharCode(digit.charCodeAt(0) + 0xfee0))}`), number(spare, own), taken, [target]],
      ['只有版本同號', `update tcg_printings set local_card_number = '${bare}' where card_id = '${spare}'`, `update tcg_printings set local_card_number = '${own}' where card_id = '${spare}'`, taken, [target]],
      ['版本掛在別的系列', `update tcg_printings set local_set_code = '${last.set.toLowerCase()}', local_card_number = '${last.number}' where card_id = '${elsewhere}'`, `update tcg_printings set local_set_code = 'S4', local_card_number = '001' where card_id = '${elsewhere}'`, taken, [target]],
      ['同 id 的別張卡', `insert into tcg_cards (id, canonical_id, game_id, official_card_number, name_zh, source) values ('${ID}', '${ID}', 'pokemon', '9', '別張', 'x')`, `delete from tcg_cards where id = '${ID}'; delete from tcg_canonical_cards where id = '${ID}'`, new RegExp(`同 id.*${ID}`)],
      ['孤立的作品列', `insert into tcg_canonical_cards (id, game_id, name_zh) values ('${ID}', 'pokemon', 'x')`, `delete from tcg_canonical_cards where id = '${ID}'`, new RegExp(`作品列.*${ID}`)]
    ]) {
      await pg.exec(change);
      const occupied = await snapshot();
      assert.notDeepEqual(occupied, clean, `${name}：真的改到了`);
      await refuses(batch.up, message);
      const found = await rows(batch.preflight);
      assert.ok(found.some(row => message.test(`${row.problem}：${row.target}`)), `${name}：上線前檢查要先列出來`);
      if (listed) assert.deepEqual([...new Set(found.map(row => row.target))].sort(), listed, `${name}：只列出有問題的卡`);
      assert.deepEqual(await snapshot(), occupied, name);
      await pg.exec(undo);
      assert.deepEqual(await snapshot(), clean, name);
    }
  });

  test(`第 ${batch.no} 批：退回時有別的卡連進來、作品列不是這批建的、或缺了一張，就停下`, async () => {
    const link = `${S}${first.set}-001`.toLowerCase(), ID = idOf(first);
    await apply(batch);
    await pg.exec(`update tcg_cards set canonical_id = '${ID}' where id = '${link}'`);
    await refuses(batch.down, /先解除連結/);
    await pg.exec(`update tcg_cards set canonical_id = id where id = '${link}'; update tcg_canonical_cards set created_at = created_at - interval '1 day' where id = '${ID}'`);
    await refuses(batch.down, /作品列不是這一批/);
    await pg.exec(`update tcg_canonical_cards set created_at = created_at + interval '1 day' where id = '${ID}'; delete from tcg_cards where id = '${ID}'`);
    await refuses(batch.down, new RegExp(`實際 ${total - 1} 張`));
    await pg.exec(`delete from tcg_canonical_cards where id = '${ID}'`);
    assert.deepEqual(await apply(batch), [1, 1, 1]);
    await pg.exec(batch.down);
    assert.equal(await value(`(select count(*)::int from tcg_canonical_cards where id like 'pokemon-curated-tw-%')`), 0);
  });

  test(`第 ${batch.no} 批：系列、總數、搜尋剛好多這批，都標「依日版推定」；同號日版照舊；沒有串價；連結函式拒絕`, async () => {
    const page = (set, region = 'tw') => value('browse_series_cards($1, $2)', ['pokemon', `pokemon-tcgdex-${region}-${set}`.toLowerCase()]);
    const count = async region => (await value('browse_cards_page($1, 1, 0, false, $2)', ['pokemon', region])).total;
    const targets = () => Promise.all(['price_tcgcsv_targets', 'price_tcgapi_targets', 'image_tcgapi_targets', 'image_official_jp_targets'].map(name => rows(`select to_jsonb(t)::text v from ${name}() t order by 1`)));
    const totals = async () => [await count('TW'), await count('JP'), await count(null)];
    const start = await totals(), listed = await targets(), had = new Map();
    for (const set of sets) had.set(set, (await page(set)).cards.map(card => card.id));
    assert.ok(start[0] > 0 && start[1] === 514, JSON.stringify(start));
    assert.ok(listed[0].length, '日版卡本來就在補價名單，這個檢查才有意義');
    await apply(batch);
    assert.deepEqual(await totals(), [start[0] + total, start[1], start[2] + total]);
    assert.deepEqual(await targets(), listed, '補價與補圖的名單不變');
    for (const set of sets) {
      const mine = plan.filter(card => card.set === set), wall = await page(set);
      assert.deepEqual(wall.cards.map(card => card.id).sort(), [...had.get(set), ...mine.map(idOf)].sort(), set);
      assert.deepEqual((await page(set, 'ja')).cards.map(card => card.id).sort(), mine.map(jaId).sort(), `${set} 日版系列`);
      const marked = wall.cards.map(card => [card.id, label({ ...card, printings: wall.printings.filter(item => item.cardId === card.id) })]).filter(([, text]) => text);
      assert.deepEqual(Object.fromEntries(marked), Object.fromEntries(mine.map(card => [idOf(card), '依日版推定'])), `${set} 卡牆標示`);
    }
    const ids = plan.map(idOf);
    assert.equal((await rows('select 1 from price_reference_best($1)', [plan.map(jaId)])).length, total, '日版卡查得到價格');
    for (const name of ['price_reference_best', 'price_reference_prior']) assert.deepEqual(await rows(`select * from ${name}($1)`, [ids]), [], name);
    for (const card of plan) {
      const text = key(card), ID = idOf(card), find = async region => (await value('search_cards_ranked(array[$1], array[$2], 40, $3, 0, null)', [`%${text}%`.toLowerCase(), text, region])).cards;
      const tw = await find('TW'), jp = await find('JP');
      assert.equal(label(tw.find(row => row.id === ID)), '依日版推定', `${text} 台版搜尋`);
      assert.ok(jp.some(row => row.id === jaId(card)) && jp.every(row => row.id !== ID && !label(row)), `${text} 日版搜尋`);
      const detail = await value('get_card_detail($1)', [ID]);
      assert.deepEqual(detail.cards.map(row => row.id), [ID], '卡片頁只有自己，沒有日版');
      assert.equal(label(detail.cards[0]), '依日版推定', `${text} 卡片頁`);
      assert.equal(tcgdexLookupForPrinting({ ...detail.cards[0].printings[0], nameJa: card.name_ja, nameEn: card.name_en }), null, '不會拿日版編號去查價');
    }
    for (const card of plan.filter(card => /[\uff10-\uff5a]/.test(card.name_zh))) for (const text of [card.name_zh, card.name_zh.normalize('NFKC')]) {
      const found = (await value('search_cards_ranked(array[$1], array[$2], 40, $3, 0, null)', [`%${text}%`.toLowerCase(), text.toLowerCase(), 'TW'])).cards;
      assert.ok(found.some(row => row.id === idOf(card)), `${key(card)} 用「${text}」搜得到`);
    }
    const input = JSON.stringify({ version: 1, rule: 'adr-0024', rows: [{ jpCardId: jaId(first), twCardId: idOf(first) }] });
    await assert.rejects(value(`private.link_pokemon_jp_tw_same_number($1::jsonb, 'test', true)`, [input]), /tw-number-assumed/);
    await pg.exec(batch.down);
  });
}

test('三批各自獨立：任何順序都能套用，單獨退一批不影響另外兩批', async () => {
  const [two, three, four] = BATCHES, original = await snapshot();
  assert.deepEqual(await inferred(), [0, 0, 0, 0]);
  for (const batch of [four, two, three]) assert.deepEqual(await apply(batch), [batch.total, batch.total, batch.total]);
  for (const batch of BATCHES) { assert.deepEqual(await rows(batch.preflight), []); assert.deepEqual(await apply(batch), [0, 0, 0]); }
  assert.deepEqual(await inferred(), [181, 196, 137, 0]);
  await pg.exec(three.down);
  assert.deepEqual(await inferred(), [181, 0, 137, 0]);
  await pg.exec(two.imagesDown);
  assert.equal((await rows(four.status))[0].borrowed, 137);
  await pg.exec(four.down); await pg.exec(two.down);
  assert.deepEqual(await snapshot(), original);
});
