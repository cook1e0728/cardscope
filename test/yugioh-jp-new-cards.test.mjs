// 站上沒有的遊戲王日版卡：官方頁怎麼變成列、匯入只新增、每日同步不動它、美版出現時合到同一張（id 不變）、退回。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { syncCatalog } from '../providers/catalog-sync.mjs';
import { cacheYugiohImages } from '../providers/image-cache.mjs';
import { parseOfficialStats, planNewCards } from '../providers/yugioh-jp-new-cards.mjs';
import { jpFirstCardIds, konamiIdMap } from '../providers/yugioh-official-jp.mjs';
import { applyNewCards, readSite } from '../scripts/import-yugioh-jp-new-cards.mjs';
import { matchCards } from '../scripts/import-yugioh-jp-releases.mjs';
import { crawlNewCards, trimCard } from '../scripts/crawl-yugioh-jp-new-cards.mjs';
import { pgliteRest } from './helpers/pglite-rest.mjs';
import { swappedCardsDb } from './helpers/yugioh-swapped-db.mjs';

const DOWN = readFileSync(new URL('../supabase/rollback/20261226130000_ip2_yugioh_jp_new_cards.down.sql', import.meta.url), 'utf8');

// ---- 官方頁（照真實頁面的結構） ----
const box = (title, value) => `<div class="item_box"> <span class="item_box_title"> ${title} </span> <span class="item_box_value"> ${value} </span> </div>`;
const icon = name => `<img class="icon_img" src="external/image/parts/${name}.png" alt="" title="">`;
const monster = (species, boxes) => `${boxes} <p class="species"> <span>${species.replaceAll('／', '</span> <span>／</span> <span>')}</span> </p>`;
const IMP = monster('悪魔族／通常', box(icon('attribute/attribute_icon_dark'), '闇属性') + box(icon('icon_level'), 'レベル 4') + box('ATK', '1300') + box('DEF', '1000'));
const LINK = monster('鳥獣族／リンク／効果', box(icon('attribute/attribute_icon_light'), '光属性') + box(icon('link5'), 'リンク 5') + box('ATK', '?') + box('DEF', '-'));
const TRAP = box('効果 <img src="x">', '通常罠');
const row = (date, number, pack, rarity = 'N', ciid = 1) => `<div class="t_row pack_iid_${ciid}"> <div class="time"> ${date} </div> <div class="card_number"> ${number} </div> <div class="pack_name flex_1"> ${pack} </div> <input type="hidden" class="link_value" value="/x?pid=${number ? 200 : 100}&rp=1"> <div class="lr_icon rid_1"> <p>${rarity}</p> <span>${rarity}仕様</span> </div> </div>`;
const officialHtml = (cid, name, stats, rows, locales = ['ja']) => `<title>${name} | カード詳細 | 遊戯王ニューロン</title> get_image.action?type=2&cid=${cid}&ciid=1&enc=E${cid} <div class="cardname"> <h1> <span class="ruby">よみ</span> ${name} </h1> </div> <div class="CardText"> ${stats} </div>
${['ja', 'ae', 'en'].map(locale => `<button onclick="javascript:ChangeLanguage('${locale}')" ${locales.includes(locale) ? '' : 'disabled'}>x</button>`).join('')} <div id="CardRelation"> <!-- ///CardDetail_packlist --> ${rows.join('')} <!--#update_list-->`;
const page = (cid, locale, ...rest) => ({ cid, locale, html: trimCard(officialHtml(cid, ...rest), cid) });
const PAGES = [
  page('4031', 'ja', 'インプ', IMP, [row('2023-01-01', '', '復刻'), row('1999-11-18', '', 'Vol.6')]),
  page('14796', 'ja', '天元の荒鷲王', LINK, [row('2022-08-06', '2022-JP001', '大会', 'UR'), row('2019-08-10', '2019-JP001', 'WCS 2019', 'EXSE'), row('2001-01-01', '', 'おまけ')], ['ja', 'en']),
  page('14796', 'en', 'Kaiser Eagle, the Heavens&#39; Mandate', LINK, []),
  page('24058', 'ja', '王の記憶', TRAP, [row('2026-12-19', 'PP27-JP001', 'PREMIUM PACK 2027', 'SR')])];

// ---- YGOPRODeck ----
const up = (id, name, cid, card_sets = [], more = {}) => ({ id, name, type: 'Normal Monster', race: 'Fiend', attribute: 'DARK', frameType: 'normal', card_sets, card_images: [{ id, image_url_small: `https://images.ygoprodeck.com/images/cards_small/${id}.jpg` }], misc_info: [{ konami_id: cid, formats: ['OCG'] }], ...more });
const set = (set_name, set_code, set_rarity = 'Ultra Rare') => ({ set_name, set_code, set_rarity, set_price: '0' });
const BASE = [up(74733322, 'Theorealize', 21465, [set('Battles of Legend: Glorious Gallery', 'BLGG-EN127')]), up(69669405, 'Horn Imp', 4031), up(100463001, 'Fan Name', 24058)];
const SETS = [['BLGG', 'Battles of Legend: Glorious Gallery'], ['NEW1', 'New US Set']].map(([set_code, set_name]) => ({ set_code, set_name, num_of_cards: 1 }));

/** 跑一次真的每日同步（目錄、日版、卡圖）；cards 是來源這天的內容，不該連到的網址會報錯。 */
async function dailySync(pg, cards, plain = cards) {
  const realFetch = globalThis.fetch, saved = { CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID, CF_API_TOKEN: process.env.CF_API_TOKEN }, runs = [], rest = pgliteRest(pg);
  Object.assign(process.env, { CF_ACCOUNT_ID: 'x', CF_API_TOKEN: 'x' });
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).endsWith('cardsets.php')) return Response.json(SETS);
    if (String(url).endsWith('misc=yes')) return Response.json({ data: cards });
    if (String(url).endsWith('cardinfo.php')) return Response.json({ data: plain.map(({ misc_info, ...card }) => card) });
    if (String(url).startsWith('https://images.ygoprodeck.com/')) return new Response(Buffer.from([1]), { headers: { 'content-type': 'image/jpeg' } });
    if (init.method === 'PUT' && String(url).includes('/r2/buckets/')) return new Response('{}');
    throw new Error(`不該連到 ${url}`);
  };
  const db = async (path, options = {}) => {
    if (!path.startsWith('/catalog_sync_runs')) return rest(path, options);
    if (options.method === 'PATCH') runs.push(JSON.parse(options.body));
    return options.method === 'POST' ? [{ id: 1 }] : [];
  };
  try {
    const result = await syncCatalog(db, { providers: ['yugioh', 'yugiohJp'] });
    assert.deepEqual([result.yugioh.error, result.yugiohJp.error], [undefined, undefined]);
    assert.equal((await cacheYugiohImages(db)).failed, 0);
    return result;
  } finally { globalThis.fetch = realFetch; for (const key in saved) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
}
const rows = async (pg, sql) => (await pg.query(sql)).rows;
const mine = pg => rows(pg, `select to_jsonb(c) card, (select jsonb_agg(to_jsonb(p) order by p.id) from tcg_printings p where p.card_id = c.id) printings from tcg_cards c where c.id like 'yugioh-neuron-%' order by c.id`);
async function withCards(run) {
  const pg = await swappedCardsDb();
  try {
    // 基本資料裡還沒修的那兩張不是這裡要測的，先拿掉
    await pg.exec(`delete from tcg_cards where id <> 'yugioh-ygoprodeck-74733322'; delete from tcg_printings where id not in (63223, 64912); update tcg_cards set name_ja = null; delete from collection_sync`);
    const db = pgliteRest(pg), plan = planNewCards({ pages: PAGES, misc: BASE, site: await readSite(db) });
    await run(pg, db, plan);
  } finally { await pg.close(); }
}

test('官方頁 → 列：能力值、最早一次收錄、沒印卡號就留空、英文名只用官方英文頁', () => {
  assert.deepEqual(parseOfficialStats(IMP), { kind: 'モンスター', attribute: '闇属性', species: '悪魔族', types: ['通常'], level: 4, atk: 1300, def: 1000 });
  assert.deepEqual(parseOfficialStats(LINK), { kind: 'モンスター', attribute: '光属性', species: '鳥獣族', types: ['リンク', '効果'], link: 5, atk: '?' });
  assert.deepEqual(parseOfficialStats(TRAP), { kind: '罠', effectKind: '通常罠' });
  const { cards, printings, skipped } = planNewCards({ pages: PAGES, misc: BASE, site: { cards: [], printings: [] } });
  assert.deepEqual(skipped, []);
  assert.deepEqual(cards.map(card => [card.id, card.name_ja, card.name_en, card.name_zh, card.official_card_number, card.metadata.numberStatus, card.metadata.passcode]), [
    ['yugioh-neuron-4031', 'インプ', null, null, null, 'not-printed', '69669405'],
    ['yugioh-neuron-14796', '天元の荒鷲王', "Kaiser Eagle, the Heavens' Mandate", null, '2019-JP001', undefined, undefined],
    ['yugioh-neuron-24058', '王の記憶', null, null, 'PP27-JP001', undefined, '100463001']]);
  assert.deepEqual(printings.map(row => [row.provider_id, row.region, row.local_set_code, row.local_card_number, row.rarity, row.release_date, row.metadata.packName, row.series_id]), [
    ['jp:4031:1', 'JP', null, null, 'N', '1999-11-18', 'Vol.6', null], ['jp:14796:1', 'JP', '2019', '2019-JP001', 'EXSE', '2019-08-10', 'WCS 2019', null], ['jp:24058:1', 'JP', 'PP27', 'PP27-JP001', 'SR', '2026-12-19', 'PREMIUM PACK 2027', null]]);
});

test('站上可能已有的不建：官方編號相同、代碼給卡圖編號、同名而且分不清', () => {
  const site = { cards: [{ id: 'yugioh-ygoprodeck-1', name_en: 'A', name_ja: null }, { id: 'yugioh-ygoprodeck-2', name_en: 'B', name_ja: '王の記憶' }, { id: 'yugioh-ygoprodeck-3', name_en: 'C', name_ja: 'インプ' }], printings: [{ provider_id: 'jp:14796:1', card_id: 'yugioh-ygoprodeck-1' }] };
  const reasons = extra => planNewCards({ pages: PAGES, misc: BASE, site: { ...site, ...extra } }).skipped.map(row => [row.cid, row.cardId, row.reason.slice(0, 4)]);
  assert.deepEqual(reasons({}), [['4031', 'yugioh-ygoprodeck-3', '和站上的'], ['14796', 'yugioh-ygoprodeck-1', '站上已有'], ['24058', 'yugioh-ygoprodeck-2', '和站上的']]);
  // 站上同名的那張掛著另一個官方編號：官方自己分成兩張，可以建
  assert.deepEqual(reasons({ printings: [{ provider_id: 'jp:900:1', card_id: 'yugioh-ygoprodeck-3' }, { provider_id: 'jp:901:1', card_id: 'yugioh-ygoprodeck-2' }] }), []);
  // 站上有兩張同名，其中一張沒有官方編號：還是分不清
  assert.deepEqual(planNewCards({ pages: PAGES.slice(0, 1), misc: BASE, site: { cards: [site.cards[2], { id: 'yugioh-ygoprodeck-4', name_en: 'D', name_ja: 'インプ' }], printings: [{ provider_id: 'jp:900:1', card_id: 'yugioh-ygoprodeck-4' }] } }).skipped.map(row => row.cardId), ['yugioh-ygoprodeck-3']);
  // 來源給的是卡圖編號，站上存的是另一個
  const alt = [up(46986420, 'A', 14796, [], { card_images: [{ id: 46986420 }, { id: 1 }] })];
  assert.deepEqual(planNewCards({ pages: PAGES.slice(1, 3), misc: alt, site: { cards: site.cards, printings: [] } }).skipped.map(row => row.cardId), ['yugioh-ygoprodeck-1']);
});

test('抓取：有英文版才抓英文頁，中斷後續跑不重抓，頁面不對就停', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path');
  const cache = mkdtempSync(join(tmpdir(), 'ygo-new-')), asked = [];
  const fetchText = async url => { const cid = url.match(/cid=(\d+)/)[1], locale = url.match(/locale=(\w+)/)[1]; asked.push(`${cid}${locale}`); return cid === '9' ? '<title>x' : officialHtml(cid, 'N', TRAP, [], cid === '2' ? ['ja', 'ae'] : ['ja']); };
  const run = cids => crawlNewCards({ cids, cache, delay: 0, fetchText, log: () => {} });
  try {
    await assert.rejects(run(['1', '9']), /CARD_PAGE_UNREADABLE:9/);
    await run(['1', '2']);
    assert.deepEqual(asked, ['1ja', '9ja', '2ja', '2ae']);
  } finally { rmSync(cache, { recursive: true, force: true }); }
});

test('匯入只新增、重跑不重複；每日同步跑兩次，不刪、不改、不重複建；收錄匯入認得這些卡', () => withCards(async (pg, db, plan) => {
  const others = () => rows(pg, `select to_jsonb(c) v from tcg_cards c where id not like 'yugioh-neuron-%'`), before = await others();
  assert.deepEqual((({ cards, printings }) => [cards, printings])(await applyNewCards(db, plan)), [3, 3]);
  const first = await mine(pg);
  await applyNewCards(db, plan);
  assert.deepEqual(await mine(pg), first);
  assert.deepEqual(await others(), before);
  assert.deepEqual(first.map(item => item.printings.length), [1, 1, 1]);
  for (let round = 0; round < 2; round++) {
    const result = await dailySync(pg, BASE);
    assert.deepEqual(result.yugioh.metadata.jpFirst, { cards: 3, merged: 0, held: [], conflicts: [] });
    assert.deepEqual((({ missingCardCids, misattachedCount, newPrintings }) => [missingCardCids, misattachedCount, newPrintings])(result.yugiohJp.metadata), [0, 0, 0]);
    assert.deepEqual(await mine(pg), first);
  }
  const ids = matchCards(BASE.map(card => ({ id: card.id, name: card.name, cid: card.misc_info[0].konami_id })), (await readSite(db)).cards.map(card => ({ id: card.id, nameEn: card.name_en })));
  assert.deepEqual([ids.get('4031'), ids.get('21465'), ids.get('14796')], ['yugioh-neuron-4031', 'yugioh-ygoprodeck-74733322', 'yugioh-neuron-14796']);
  await db('/rpc/cardscope_db_size_bytes', { method: 'POST', body: '{}' });
  await assert.rejects(applyNewCards(async path => (path.startsWith('/rpc/') ? 431 * 1024 * 1024 : []), plan), /DB_SIZE_BLOCKED/);
  await assert.rejects(applyNewCards(async (path, options = {}) => (path.startsWith('/rpc/') ? 1 : options.method ? null : []), plan), /IMPORT_INCOMPLETE:6/);
}));

test('美版出現：合到同一張，id、日文名、日版印刷、收藏都不變，不會變兩張；之後代碼再改也一樣', () => withCards(async (pg, db, plan) => {
  await applyNewCards(db, plan);
  await pg.exec(`insert into collection_sync (sync_key_hash, items) values ('${'d'.repeat(64)}', '[{"id":"yugioh-neuron-4031"},{"id":"yugioh-neuron-24058"}]')`);
  const before = await mine(pg), count = async () => (await rows(pg, `select count(*)::int n from tcg_cards`))[0].n, total = await count();
  // 4031：代碼相同。24058：暫時代碼換成正式代碼，而且兩個網址給的代碼不同（卡圖編號）
  const us = [BASE[0], up(69669405, 'Horn Imp', 4031, [set('New US Set', 'NEW1-EN001'), set('New US Set', 'NEW1-EN050', 'Secret Rare')]), up(55555551, "Obelisk's Memory", 24058, [set('New US Set', 'NEW1-EN002')], { card_images: [{ id: 55555550 }, { id: 55555551 }] })];
  const plain = us.map(card => (card.id === 55555551 ? { ...card, id: 55555550 } : card));
  for (let round = 0; round < 2; round++) {
    const result = await dailySync(pg, us, plain);
    assert.deepEqual(result.yugioh.metadata.jpFirst, { cards: 3, merged: 2, held: [], conflicts: [] });
    assert.deepEqual((({ missingCardCids, misattachedCount }) => [missingCardCids, misattachedCount])(result.yugiohJp.metadata), [0, 0]);
    assert.equal(await count(), total, '沒有多出第二張');
    const [eagle, obelisk, imp] = ['14796', '24058', '4031'], after = Object.fromEntries((await mine(pg)).map(item => [item.card.id.split('-').at(-1), item])), old = Object.fromEntries(before.map(item => [item.card.id.split('-').at(-1), item]));
    assert.deepEqual(after[eagle], old[eagle], '沒有美版的那張不動');
    for (const [cid, passcode, nameEn, numbers] of [[imp, '69669405', 'Horn Imp', ['NEW1-EN001', 'NEW1-EN050']], [obelisk, '55555550', "Obelisk's Memory", ['NEW1-EN002']]]) {
      const { card, printings } = after[cid], jp = printings.filter(item => item.region === 'JP'), usRows = printings.filter(item => item.region === 'US');
      assert.deepEqual([card.name_ja, card.name_en, card.official_card_number, card.provider_id, card.source, card.canonical_id], [old[cid].card.name_ja, nameEn, passcode, passcode, 'ygoprodeck', card.id]);
      assert.deepEqual([card.metadata.official, card.metadata.cid, card.metadata.numberStatus, card.metadata.type], [old[cid].card.metadata.official, cid, undefined, 'Normal Monster']);
      assert.deepEqual(jp, old[cid].printings, '日版印刷一個字不變');
      assert.deepEqual(usRows.map(item => [item.local_card_number, item.image_url]), numbers.map(number => [number, `https://img.cardseektcg.com/yugioh/${passcode}.jpg`]));
    }
  }
  // 之後來源改了代碼，或這天漏給官方編號，都還是同一張
  await dailySync(pg, us.map(card => (card.id === 69669405 ? { ...card, id: 77777777 } : card)));
  assert.equal(await count(), total);
  await dailySync(pg, us.map(card => (card.id === 69669405 ? { ...card, id: 77777777, misc_info: [{ formats: ['OCG', 'TCG'] }] } : card)));
  assert.equal(await count(), total);
  await assert.rejects(pg.exec(DOWN), /已經合到美版/);
  await pg.exec('rollback');
}));

test('來源還沒給官方編號、又可能是日版卡時先不建，給了編號再合；站上原本就有的照常更新', () => withCards(async (pg, db, plan) => {
  await applyNewCards(db, plan);
  const eagle = more => up(11111111, "Kaiser Eagle, the Heavens' Mandate", null, [set('New US Set', 'NEW1-EN003')], more), noCid = { misc_info: [{ formats: ['OCG', 'TCG'] }] };
  let result = await dailySync(pg, [{ ...BASE[0], name: 'Theorealize 2', misc_info: noCid.misc_info }, eagle(noCid), BASE[1], up(22222222, 'TCG Only', null, [set('New US Set', 'NEW1-EN004')], { misc_info: [{ formats: ['TCG'] }] })]);
  assert.deepEqual(result.yugioh.metadata.jpFirst, { cards: 3, merged: 0, held: [11111111], conflicts: [] });
  assert.deepEqual((await rows(pg, `select id, name_en from tcg_cards where id like 'yugioh-ygoprodeck-%' order by id`)), [{ id: 'yugioh-ygoprodeck-22222222', name_en: 'TCG Only' }, { id: 'yugioh-ygoprodeck-74733322', name_en: 'Theorealize 2' }]);
  result = await dailySync(pg, [BASE[0], eagle({ misc_info: [{ konami_id: 14796, formats: ['OCG', 'TCG'] }] })]);
  assert.equal(result.yugioh.metadata.jpFirst.merged, 1);
  assert.equal((await rows(pg, `select count(*)::int n from tcg_cards where id = 'yugioh-ygoprodeck-11111111'`))[0].n, 0);
}));

test('來源對調代碼、把舊代碼給新卡、官方編號改給站上原有的卡：同步都不會失敗，也不會合錯', () => withCards(async (pg, db, plan) => {
  await applyNewCards(db, plan);
  const imp = id => up(id, 'Horn Imp', 4031, [set('New US Set', 'NEW1-EN001')]), obelisk = id => up(id, "Obelisk's Memory", 24058, [set('New US Set', 'NEW1-EN002')]);
  const cards = () => rows(pg, `select id, name_en, provider_id from tcg_cards where id <> 'yugioh-neuron-14796' order by id`), theo = { id: 'yugioh-ygoprodeck-74733322', name_en: 'Theorealize', provider_id: '74733322' };
  const newcomer = up(20, 'Newcomer', 999, [set('New US Set', 'NEW1-EN009')], { misc_info: [{ konami_id: 999, formats: ['TCG'] }] });
  await dailySync(pg, [BASE[0], imp(10), obelisk(20)]);
  await dailySync(pg, [BASE[0], imp(20), obelisk(10)]);
  assert.deepEqual(await cards(), [{ id: 'yugioh-neuron-24058', name_en: "Obelisk's Memory", provider_id: '10' }, { id: 'yugioh-neuron-4031', name_en: 'Horn Imp', provider_id: '20' }, theo]);
  await dailySync(pg, [BASE[0], newcomer, imp(30), obelisk(10)]);
  assert.deepEqual(await cards(), [{ id: 'yugioh-neuron-24058', name_en: "Obelisk's Memory", provider_id: '10' }, { id: 'yugioh-neuron-4031', name_en: 'Horn Imp', provider_id: '30' }, { id: 'yugioh-ygoprodeck-20', name_en: 'Newcomer', provider_id: '20' }, theo]);
  // 站上原有的卡，來源說它就是先建的那張：不動 id、不合，只回報；同一個官方編號來兩張也只合一張
  const before = await cards(), result = await dailySync(pg, [{ ...BASE[0], misc_info: [{ konami_id: 14796, formats: ['OCG', 'TCG'] }] }, newcomer, imp(30), obelisk(10), up(40, 'Horn Imp', 4031, [set('New US Set', 'NEW1-EN001')])]);
  assert.deepEqual(result.yugioh.metadata.jpFirst, { cards: 3, merged: 2, held: [40], conflicts: [{ id: 74733322, cardId: 'yugioh-neuron-14796' }, { id: 40, cardId: 'yugioh-neuron-4031' }] });
  assert.deepEqual(await cards(), before);
}));

test('兩張卡在來源對調代碼：照官方編號認，不照代碼', () => {
  const owned = [{ id: 'yugioh-neuron-1', provider_id: '10', metadata: {} }, { id: 'yugioh-neuron-2', provider_id: '20', metadata: {} }];
  const find = jpFirstCardIds(owned, [up(20, 'one', 1), up(10, 'two', 2), up(30, 'other', 3), up(40, 'token', null, [], { frameType: 'token' })]);
  assert.deepEqual([20, 10, 30, 40].map(id => find({ id })?.id), ['yugioh-neuron-1', 'yugioh-neuron-2', undefined, undefined]);
  assert.deepEqual([...konamiIdMap([up(20, 'one', 1), up(30, 'other', 3)], [{ id: 'yugioh-neuron-1', name_en: null }])], [['1', { cardId: 'yugioh-neuron-1', name: 'one' }], ['3', { cardId: 'yugioh-ygoprodeck-30', name: 'other' }]]);
});

test('退回：全部拿掉、重跑無害；被收藏就整份不做', () => withCards(async (pg, db, plan) => {
  const state = () => rows(pg, `select 'c' t, to_jsonb(c) v from tcg_cards c union all select 'p', to_jsonb(p) from tcg_printings p union all select 'k', to_jsonb(k) from tcg_canonical_cards k order by 1, 2`), before = await state();
  await applyNewCards(db, plan);
  await pg.exec(`insert into collection_sync (sync_key_hash, items) values ('${'d'.repeat(64)}', '[{"id":"yugioh-neuron-4031"}]')`);
  await assert.rejects(pg.exec(DOWN), /collection_sync\.items 有 1 列用到/);
  await pg.exec('rollback; delete from collection_sync');
  for (let round = 0; round < 2; round++) { await pg.exec(DOWN); assert.deepEqual(await state(), before); }
  await pg.exec('create table card_other_versions (id int)');
  await assert.rejects(pg.exec(DOWN), /--db ip2/);
}));
