// 遊戲王日版每次收錄：抓取可續跑、整理不猜、寫進第二庫後網站讀到的東西一個字都不變。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { parseYgoJpPackCards, parseYgoJpPacks, ygoJpDetailUrl, ygoJpPackUrl, YGO_JP_PACK_LIST } from '../providers/yugioh-official-jp.mjs';
import { crawlYgoJp, readNdjson, trimDetail } from '../scripts/crawl-yugioh-jp-releases.mjs';
import { applyReleases, buildReleases, matchCards } from '../scripts/import-yugioh-jp-releases.mjs';

// ---- 官方頁面的最小片段（結構取自 2026-12-26 實際頁面）----
const SITE = '遊戯王ニューロン(オフィシャルカードゲーム カードデータベース)';
const packRow = (pid, date, name, category) => `<div class="t_row packc11 sff_1"><div class="inside"><div class="sub"><div class="time">
 ${date}
 </div><div class="catergory"><span class="ws_nowrap">【${category}】</span><span class="ws_nowrap">2026年4月～</span></div></div><div class="main"><p>${name}</p>
 <input type="hidden" class="link_value" value="/yugiohdb/card_search.action?ope=1&sess=1&pid=${pid}&rp=99999"></div></div></div>`;
const packList = (...rows) => `<title>収録 | ${SITE}</title>${rows.join('')}`;
const packPage = (...cards) => `<title>パック | ${SITE}</title><div class="text">全${cards.length}枚</div>${cards.map(([cid, name]) => `<div class="t_row c_normal open"><span class="card_name">
 ${name}
 </span><input type="hidden" class="cid" value="${cid}"></div>`).join('')}`;
const detailRow = (ciid, date, number, pid, packName, ...rarities) => `<div class="t_row  pack_iid_${ciid}"><div class="inside"><div class="time">
 ${date}
 </div><div class="flex_1 contents "><div class="card_number">
 ${number}
 </div><div class="pack_name flex_1" >
 ${packName}
 </div><input type="hidden" class="link_value" value="/yugiohdb/card_search.action?ope=1&sess=1&pid=${pid}&rp=99999"></div>
 <div class="icon rarity">${rarities.map(code => `<div class="lr_icon rid_1" style="color:#000"><p>${code.split('（')[0]}</p><span style="color:#000">${code.replace('（', '仕様（')}</span></div>`).join('')}</div></div></div>`;
const detailPage = (name, cid, ciids, ...rows) => `<title>${name} | カード詳細 | ${SITE}</title><script>${ciids.map(ciid => `x('/yugiohdb/get_image.action?type=2&cid=${cid}&ciid=${ciid}&enc=E${cid}')`).join('\n')}</script><p>很長的說明</p>
<!-- ///CardDetail_packlist  --><div id="update_list" class="list">${rows.join('\n')}</div><!--#update_list--><div class="t_row c_normal">關聯卡</div>`;

const PACKS = [packRow('9', '2026/12/28', '未公開', '書籍'), packRow('2', '2023/02/18', 'RARITY COLLECTION', 'その他ブースターパック'), packRow('1', '1999/02/04', 'Vol.1', '基本ブースターパック')];
const DETAILS = {
  4007: detailPage('青眼の白龍', '4007', ['1', '2'], detailRow('2', '2023-02-18', 'RC04-JP001', '2', 'RARITY COLLECTION', 'UR'), detailRow('2', '2023-02-18', 'RC04-JP001', '2', 'RARITY COLLECTION', 'SE'), detailRow('1', '1999-02-04', '', '1', 'Vol.1', 'UR')),
  5000: detailPage('デーモン', '5000', ['1'], detailRow('1', '2023-02-18', 'RC04-JP002', '2', 'RARITY COLLECTION', 'SR', 'N'), detailRow('1', '2023-02-18', 'RC04-JP002', '2', 'RARITY COLLECTION', 'SR（SPECIAL RED Ver.）')),
  6000: detailPage('日版だけ', '6000', ['1'], detailRow('1', '2023-02-18', 'RC04-JP003', '2', 'RARITY COLLECTION', 'N'))
};
const pages = { list: packList(...PACKS), packs: { 9: `<title>未公開 | ${SITE}</title>Coming Soon`, 2: packPage(['4007', '青眼の白龍'], ['5000', 'デーモン'], ['6000', '日版だけ']), 1: packPage(['4007', '青眼の白龍']) }, details: DETAILS };
function site({ list = pages.list, packs = pages.packs, details = pages.details, fail = {} } = {}) {
  const seen = [];
  return { seen, fetchJson: async () => ({ data: [{ id: 89631139, name: 'BEWD', misc_info: [{ konami_id: 4007 }] }, { id: 5, name: 'Demon', misc_info: [{ konami_id: 5000 }] }, { id: 6, name: 'OCG only', misc_info: [{ konami_id: 6000 }] }] }),
    fetchText: async url => {
      seen.push(url);
      if (fail[url]) throw new Error(`www.db.yugioh-card.com_${fail[url]}`);
      return url === YGO_JP_PACK_LIST ? list : packs[url.match(/pid=(\d+)/)?.[1]] ?? details[url.match(/cid=(\d+)/)?.[1]];
    } };
}
const inTemp = async run => { const cache = mkdtempSync(join(tmpdir(), 'ygo-jp-')); try { await run(cache); } finally { rmSync(cache, { recursive: true, force: true }); } };
const crawl = (cache, web, extra = {}) => crawlYgoJp({ cache, delay: 0, today: '2026-12-26', log: () => {}, ...web, ...extra });

test('パック一覧與パック頁：代號、日期、系列名、分類、張數與卡', () => {
  assert.deepEqual(parseYgoJpPacks(pages.list)[1], { pid: '2', date: '2023-02-18', name: 'RARITY COLLECTION', category: 'その他ブースターパック' });
  assert.deepEqual(parseYgoJpPackCards(pages.packs[1]), { count: 1, cards: [{ cid: '4007', name: '青眼の白龍' }] });
  assert.equal(trimDetail(DETAILS[4007], '4007').includes('關聯卡'), false);
  assert.equal(trimDetail(`${DETAILS[4007]}get_image.action?type=2&cid=99&ciid=1&enc=OTHER`, '4007').includes('OTHER'), false, '頁面上別張卡的圖片代碼不收');
});

test('抓取：中斷後續跑不重抓；寫到一半的最後一行會重抓；新的再版出現時只補那幾張', () => inTemp(async cache => {
  const blocked = site({ fail: { [ygoJpDetailUrl('5000')]: 403 } });
  await assert.rejects(crawl(cache, blocked), /_403/);
  assert.equal(blocked.seen.filter(url => url === ygoJpDetailUrl('5000')).length, 1, '被拒絕就停，不重試');
  assert.equal(blocked.seen.includes(ygoJpDetailUrl('6000')), false);

  appendFileSync(join(cache, 'cards.ndjson'), '{"cid":"5000","ht'); // 突然關機
  const resumed = site();
  await crawl(cache, resumed);
  assert.deepEqual(resumed.seen, [YGO_JP_PACK_LIST, ygoJpPackUrl('9'), ygoJpDetailUrl('5000'), ygoJpDetailUrl('6000')], '未公開的パック下次再看，其他不重抓');
  assert.deepEqual([...new Set(readNdjson(join(cache, 'cards.ndjson')).map(row => row.cid))], ['4007', '5000', '6000']);

  const reprint = site({ packs: { ...pages.packs, 9: packPage(['5000', 'デーモン']) }, details: { ...DETAILS, 5000: detailPage('デーモン', '5000', ['1'], detailRow('1', '2026-12-28', 'NEW1-JP001', '9', '未公開', 'N'), detailRow('1', '2023-02-18', 'RC04-JP002', '2', 'RARITY COLLECTION', 'SR', 'N')) } });
  await crawl(cache, reprint);
  assert.deepEqual(reprint.seen, [YGO_JP_PACK_LIST, ygoJpPackUrl('9'), ygoJpDetailUrl('5000')]);
}));

test('抓取：回 200 但不是官方頁面（擋爬蟲）立刻停，不存', () => inTemp(async cache => {
  await assert.rejects(crawl(cache, { fetchText: async () => '<html><iframe src="/_Incapsula_Resource"></iframe></html>', fetchJson: async () => ({ data: [] }) }), /UNEXPECTED_PAGE/);
  assert.deepEqual(readNdjson(join(cache, 'cards.ndjson')), []);
}));

const input = (over = {}) => ({ packs: parseYgoJpPacks(pages.list), packCards: [2, 1].map(pid => ({ pid: String(pid), ...parseYgoJpPackCards(pages.packs[pid]) })), details: Object.entries(DETAILS).map(([cid, html]) => ({ cid, html: trimDetail(html, cid) })),
  cardIdByCid: new Map([['4007', 'yugioh-ygoprodeck-89631139'], ['5000', 'yugioh-ygoprodeck-5']]), ...over });

test('對卡：先用卡片代碼；來源改過代碼的用完全相同而且唯一的英文卡名；其他不收', () => {
  const site = [['1', null], ['46986414', 'Dark Magician'], ['70', 'Twin'], ['71', 'Twin']].map(([id, nameEn]) => ({ id: `yugioh-ygoprodeck-${id}`, nameEn }));
  const source = [{ id: 1, name: 'A', cid: 10 }, { id: 46986420, name: 'Dark Magician', cid: 4041 }, { id: 80, name: 'Twin', cid: 11 }, { id: 90, name: 'OCG only', cid: 12 }, { id: 91, name: 'No cid', cid: null }];
  assert.deepEqual([...matchCards(source, site)], [['10', 'yugioh-ygoprodeck-1'], ['4041', 'yugioh-ygoprodeck-46986414']]);
});

test('整理：同系列多個稀有度分開；沒印卡號留空並列出；站上沒有的卡只列出、不寫', () => {
  const { packs, releases, issues, completeness } = buildReleases(input());
  assert.deepEqual(releases.map(row => [row.card_id, row.pid, row.ciid, row.card_number, row.rarity, row.enc]), [
    ['yugioh-ygoprodeck-89631139', '1', 1, null, 'UR', 'E4007'], ['yugioh-ygoprodeck-89631139', '2', 2, 'RC04-JP001', 'SE', 'E4007'], ['yugioh-ygoprodeck-89631139', '2', 2, 'RC04-JP001', 'UR', 'E4007'],
    ['yugioh-ygoprodeck-5', '2', 1, 'RC04-JP002', 'N', 'E5000'], ['yugioh-ygoprodeck-5', '2', 1, 'RC04-JP002', 'SR', 'E5000'], ['yugioh-ygoprodeck-5', '2', 1, 'RC04-JP002', 'SR', 'E5000']]);
  assert.deepEqual(releases.filter(row => row.rarity === 'SR').map(row => row.rarity_version), [null, 'SPECIAL RED Ver.'], '同代碼的特別版是另一筆，不算重複');
  assert.deepEqual(issues.duplicate, []);
  assert.deepEqual(issues.noCard, [{ cid: 6000, name: '日版だけ', releases: 1 }]);
  assert.equal(issues.noNumber.length, 1);
  assert.deepEqual(packs.map(pack => [pack.pid, pack.codes, pack.official_count]), [['9', [], null], ['2', ['RC04'], 3], ['1', [], 1]]);
  assert.deepEqual(completeness.map(row => [row.pid, row.official, row.actual, row.missing, row.extra]), [['9', null, 0, 0, 0], ['2', 3, 3, 0, 0], ['1', 1, 1, 0, 0]]);
});

test('整理：官方系列頁有、詳細頁沒有的卡算缺少；兩張卡同卡號、系列頁沒列的收錄都要列出', () => {
  const { issues, completeness } = buildReleases(input({
    packCards: [{ pid: '2', count: 3, cards: [{ cid: '4007' }, { cid: '7777' }, { cid: '6000' }] }],
    details: [['4007', DETAILS[4007]], ['6000', DETAILS[6000]], ['5000', detailPage('デーモン', '5000', ['1'], detailRow('1', '2023-02-18', 'RC04-JP001', '2', 'RARITY COLLECTION', 'N'))]].map(([cid, html]) => ({ cid, html })) }));
  assert.deepEqual(issues.missingInDetail.map(row => [row.pid, row.cid, row.fetched]), [['2', '7777', false]]);
  assert.deepEqual(issues.extraInDetail.map(row => row.cid), ['5000']);
  assert.deepEqual(issues.sharedNumber, [{ pid: '2', number: 'RC04-JP001', cids: [4007, 5000] }]);
  const rc04 = completeness.find(row => row.pid === '2');
  assert.deepEqual([rc04.official, rc04.actual, rc04.missing, rc04.extra], [3, 2, 1, 1]);
});

// ---- 寫進第二庫 ----
const read = path => readFileSync(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
const UP = read('ip2/20261226120000_yugioh_jp_releases.sql'), DOWN = read('rollback/20261226120000_ip2_yugioh_jp_releases.down.sql');

/** 真的第二庫結構，加上一張美版系列的卡：兩個美版印刷、一個站上原本的日版印刷。 */
async function ip2() {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
  for (const file of ['20261114120000_ip2_catalog_schema.sql', '20261202080000_ip2_catch_up_main_1129_1130.sql', '20261202100000_coverage_count_tw_same_ja_zh_name.sql', '20261225030000_printing_number_search.sql', '20261225200000_db_efficiency.sql']) {
    await pg.exec(read(`ip2/${file}`).replace(/^create extension if not exists pg_cron;$/m, ''));
  }
  await pg.exec(`set search_path = public, extensions;
    insert into tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','Yu-Gi-Oh!','遊戲王','遊戯王') on conflict do nothing;
    insert into tcg_series (id, game_id, official_code, name_en, region) values ('yugioh-ygoprodeck-lob','yugioh','LOB','Legend of Blue Eyes','US');
    insert into tcg_canonical_cards (id, game_id) values ('yugioh-ygoprodeck-89631139','yugioh'), ('yugioh-ygoprodeck-5','yugioh') on conflict do nothing;
    insert into tcg_cards (id, game_id, series_id, official_card_number, rarity, name_zh, name_ja, name_en, canonical_id, source, provider_id, search_text) values
      ('yugioh-ygoprodeck-89631139','yugioh','yugioh-ygoprodeck-lob','LOB-001','Ultra Rare','青眼白龍','青眼の白龍','Blue-Eyes','yugioh-ygoprodeck-89631139','ygoprodeck','89631139','Blue-Eyes 青眼の白龍'),
      ('yugioh-ygoprodeck-5','yugioh','yugioh-ygoprodeck-lob','LOB-002','Common',null,'デーモン','Demon','yugioh-ygoprodeck-5','ygoprodeck','5','Demon デーモン');
    insert into tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, release_date, source, provider_id) values
      ('yugioh-ygoprodeck-89631139','yugioh-ygoprodeck-lob','US','en-US','LOB','LOB-001','Ultra Rare',null,'ygoprodeck','us1'),
      ('yugioh-ygoprodeck-5','yugioh-ygoprodeck-lob','US','en-US','LOB','LOB-002','Common',null,'ygoprodeck','us2'),
      ('yugioh-ygoprodeck-89631139','yugioh-ygoprodeck-lob','JP','ja-JP','RC04','RC04-JP001 SE','SE','2023-02-18','yugioh-neuron','jp:4007:2'),
      ('yugioh-ygoprodeck-5','yugioh-ygoprodeck-lob','JP','ja-JP','GONE','GONE-JP001','N','2001-01-01','yugioh-neuron','jp:5000:9');
    select browse_refresh_keys_build('yugioh'); select browse_refresh_keys_publish('yugioh');`);
  return pg;
}
// 假的 PostgREST：只做匯入程式會用到的兩種請求
const restOver = pg => async (path, { method, headers, body }) => {
  assert.equal(method, 'POST');
  if (path.startsWith('/rpc/')) return Object.values((await pg.query(`select public.${path.slice(5)}() v`)).rows[0])[0];
  const [, table, conflict] = path.match(/^\/(\w+)\?on_conflict=([\w,]+)$/), rows = JSON.parse(body), columns = Object.keys(rows[0]).join(','), merge = headers.Prefer.includes('merge-duplicates');
  await pg.query(`insert into public.${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::public.${table}, $1) on conflict (${conflict}) do ${merge ? `update set ${Object.keys(rows[0]).map(name => `${name} = excluded.${name}`).join(', ')}` : 'nothing'}`, [JSON.stringify(rows)]);
};
const RMAP = `'[{"raw":"Ultra Rare","code":"UR","token":"ur","rank":1},{"raw":"Common","code":"N","token":"n","rank":9},{"raw":"SE","code":"SE","token":"se","rank":2},{"raw":"N","code":"N","token":"n","rank":9}]'::jsonb`;
// 網站讀第二庫的每一條路：卡牆、篩選與稀有度、系列頁、卡片頁、四種搜尋、sitemap、健康頁、瀏覽鍵，以及整份目錄資料表
const SITE_READS = {
  ...Object.fromEntries(['null', "'JP'", "'US'"].flatMap(region => [
    [`page ${region}`, `select browse_cards_page('yugioh', 60, 0, false, ${region}) v`],
    [`filtered ${region}`, `select * from browse_cards_filtered('yugioh', ${region}, null, 'number-asc', 60, 0, ${RMAP})`],
    [`rarity ${region}`, `select * from browse_cards_filtered('yugioh', ${region}, 'n', 'rarity-desc', 60, 0, ${RMAP})`],
    [`facets ${region}`, `select * from browse_cards_facets('yugioh', ${region}, ${RMAP})`],
    [`ranked ${region}`, `select * from search_cards_ranked(array['%デーモン%'], array['デーモン'], 40, ${region})`],
    [`number ${region}`, `select * from search_printings_by_number(array['rc04jp001','rc04jp002','lob001'], ${region})`]])),
  rarities: `select browse_rarity_values('yugioh') v`,
  series: `select browse_series_cards('yugioh', 'yugioh-ygoprodeck-lob') v`,
  detail: `select get_card_detail(id) v from unnest(array['yugioh-ygoprodeck-89631139','yugioh-ygoprodeck-5']) id`,
  siblings: `select * from search_cards_with_siblings(array['%Blue%'])`,
  suggestion: `select search_name_suggestion('Blue-Eyez') v`,
  sitemap: `select * from sitemap_card_groups()`,
  health: `select catalog_health_snapshot_v2() v`,
  stale: `select browse_keys_stale() v`,
  ...Object.fromEntries(['tcg_games', 'tcg_series', 'tcg_products', 'tcg_cards', 'tcg_canonical_cards', 'tcg_printings', 'card_images', 'browse_card_keys_mat', 'browse_key_state', 'browse_key_changes'].map(table => [table, `select * from ${table} order by 1, 2`]))
};
async function siteView(pg) {
  const view = {};
  for (const [name, sql] of Object.entries(SITE_READS)) view[name] = (await pg.query(sql)).rows;
  view.health = JSON.parse(JSON.stringify(view.health).replace(/"\d{4}-\d\d-\d\d[T ][^"]*"/g, '"時間"'));
  return view;
}

test('寫進第二庫：網站的每條讀取路徑和目錄資料表，匯入前、匯入兩次後、退回後都完全相同', async () => {
  const pg = await ip2(), quiet = { log: () => {} };
  try {
    const before = await siteView(pg);
    assert.equal(before.detail[0].v.cards[0].printings.length, 2);
    assert.equal(before["number 'JP'"].length, 1);
    assert.deepEqual(before.stale, [{ v: [] }]);
    const data = buildReleases(input()), db = restOver(pg);
    for (let round = 0; round < 2; round++) {
      await pg.exec(UP);
      const { link } = await applyReleases(db, data, quiet);
      assert.deepEqual([link.printings, link.linked, link.unlinkedSample.length], [2, 1, 1], '找不到原收錄的舊印刷要列出來');
      assert.equal((await pg.query('select count(*)::int n from yugioh_jp_releases')).rows[0].n, data.releases.length, '重跑不重複，沒有卡號的也不重複');
      assert.deepEqual(await siteView(pg), before);
    }
    assert.deepEqual((await pg.query(`select r.card_number, r.rarity, p.provider_id from yugioh_jp_releases r join tcg_printings p on p.id = r.printing_id`)).rows, [{ card_number: 'RC04-JP001', rarity: 'SE', provider_id: 'jp:4007:2' }], '舊印刷的編號沿用，只對到自己那一次收錄');
    assert.deepEqual((await pg.query(`select count(*) filter (where has_table_privilege('anon', c.oid, 'select'))::int anon, count(*) filter (where c.relrowsecurity)::int rls from pg_class c where c.relname in ('yugioh_jp_packs','yugioh_jp_releases')`)).rows, [{ anon: 0, rls: 2 }]);
    assert.equal((await pg.query(`select count(*)::int n from pg_constraint where confrelid in ('tcg_cards'::regclass,'tcg_printings'::regclass) and conrelid = 'yugioh_jp_releases'::regclass`)).rows[0].n, 0, '沒有外鍵掛到既有表');
    // 後來才公開卡表的パック：重跑會補上張數與代號
    await applyReleases(db, { ...data, packs: data.packs.map(pack => pack.pid === '9' ? { ...pack, official_count: 80, codes: ['NEW1'] } : pack) }, quiet);
    assert.deepEqual((await pg.query(`select official_count, codes from yugioh_jp_packs where pid = '9'`)).rows, [{ official_count: 80, codes: ['NEW1'] }]);
    assert.deepEqual(await siteView(pg), before);
    // 反證：同一筆資料寫進 tcg_printings，這個比對就會發現
    await pg.exec(`begin; insert into tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, source, provider_id) values ('yugioh-ygoprodeck-5','yugioh-ygoprodeck-lob','JP','ja-JP','RC04','RC04-JP002','SR','yugioh-neuron','jp:5000:1')`);
    await assert.rejects(async () => assert.deepEqual(await siteView(pg), before));
    await pg.exec('rollback');
    for (let round = 0; round < 2; round++) { await pg.exec(DOWN); assert.deepEqual(await siteView(pg), before); }
    await pg.exec('create table public.card_other_versions (id int)'); // 主庫才有這張表
    for (const sql of [UP, DOWN]) { await assert.rejects(() => pg.exec(sql), /--db ip2/); await pg.exec('rollback'); }
  } finally { await pg.close(); }
});

test('沒印卡號的印刷：唯一一筆同樣沒印卡號的收錄才連；有兩筆、或一邊有卡號就留空', async () => {
  const pg = await ip2();
  try {
    await pg.exec(UP);
    await pg.exec(`insert into yugioh_jp_packs (pid, name_ja, release_date) values ('1','Vol.1','1999-02-04'), ('2','同日的另一個','1999-02-04'), ('3','Vol.2','1999-05-25')`);
    const release = (pid, ciid, number, rarity = 'N', version = null) => pg.query(`insert into yugioh_jp_releases (card_id, cid, pid, ciid, card_number, rarity, rarity_version) values ('yugioh-ygoprodeck-5', 5000, $1, $2, $3, $4, $5)`, [pid, ciid, number, rarity, version]);
    const printing = (ciid, number, date = '1999-02-04') => pg.query(`insert into tcg_printings (card_id, series_id, region, language, local_set_code, local_card_number, rarity, release_date, source, provider_id) values ('yugioh-ygoprodeck-5','yugioh-ygoprodeck-lob','JP','ja-JP',$1,$2,'N',$3,'yugioh-neuron','jp:5000:' || $1)`, [String(ciid), number, date]);
    await release('1', 1, null); await release('3', 1, null); await printing(1, null); // 另一天的那次不算
    await release('1', 2, null); await release('2', 2, null); await printing(2, null); // 同一天兩個系列
    await release('1', 3, null); await release('1', 3, null, 'N', 'SPECIAL RED Ver.'); await printing(3, null); // 一般版與特別版
    await release('1', 4, 'AB-01'); await printing(4, null); // 收錄有卡號
    await release('1', 5, null); await printing(5, 'AB-02'); // 印刷有卡號
    await release('1', 6, null); await printing(6, ''); // 空字串也是沒卡號
    for (let round = 0; round < 2; round++) await pg.query('select yugioh_jp_link_printings()');
    assert.deepEqual((await pg.query(`select r.pid, r.ciid, p.provider_id from yugioh_jp_releases r join tcg_printings p on p.id = r.printing_id order by r.ciid`)).rows, [{ pid: '1', ciid: 1, provider_id: 'jp:5000:1' }, { pid: '1', ciid: 6, provider_id: 'jp:5000:6' }]);
  } finally { await pg.close(); }
});

test('容量到安全線就不寫', async () => {
  const calls = [];
  await assert.rejects(applyReleases(async path => { calls.push(path); return 431 * 1024 * 1024; }, { packs: [{ pid: '1' }], releases: [] }), /DB_SIZE_BLOCKED/);
  assert.deepEqual(calls, ['/rpc/cardscope_db_size_bytes']);
});

test('同步、預熱都沒有讀這兩張表；網站只有日版卡牆模組會讀，而且要開 YUGIOH_JP_WALL', () => {
  // yugioh_swapped_cards.sql 只是把這張表列在「不用檢查引用」的名單，不讀寫它（它照官方編號對卡，本來就掛對）
  const files = execFileSync('git', ['grep', '-l', '--untracked', 'yugioh_jp_'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' }).trim().split('\n').filter(file => !file.startsWith('docs/')).sort();
  assert.deepEqual(files, ['providers/yugioh-jp-wall.mjs', 'scripts/import-yugioh-jp-releases.mjs', 'supabase/ip2/20261226120000_yugioh_jp_releases.sql', 'supabase/ip2/20261227120000_yugioh_swapped_cards.sql', 'supabase/rollback/20261226120000_ip2_yugioh_jp_releases.down.sql', 'supabase/rollback/20261226130000_ip2_yugioh_jp_new_cards.down.sql', 'test/yugioh-jp-new-cards.test.mjs', 'test/yugioh-jp-releases.test.mjs', 'test/yugioh-jp-wall.test.mjs']);
});
