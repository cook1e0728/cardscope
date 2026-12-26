import test from 'node:test';
import assert from 'node:assert/strict';
import { collectYugiohJp, konamiIdMap, orderYgoJpTargets, parseYgoJpDetail, syncYugiohJp, ygoJpImageUrl, ygoJpNamePatches, ygoJpRows } from '../providers/yugioh-official-jp.mjs';
import { catalogCollectionAllowed, imageRightsAllowDisplay } from '../providers/source-policy.mjs';

// ---- 官方詳細頁的最小片段（結構取自 2026-11-05 實際頁面）----
const detailRow = (ciid, date, number, pid, packName, ...rarities) => `<div class="t_row  pack_iid_${ciid}"><div class="inside"><div class="time">
 ${date}
 </div><div class="flex_1 contents "><div class="card_number">
 ${number}
 </div><div class="pack_name flex_1" >
 ${packName}
 </div><input type="hidden" class="link_value" value="/yugiohdb/card_search.action?ope=1&sess=1&pid=${pid}&rp=99999"></div>
 <div class="icon rarity">${rarities.map(([code, label]) => `<div class="lr_icon rid_1" style="color:#000"><p>${code}</p><span style="color:#000">${label}</span></div>`).join('')}</div></div></div>`;
const detailPage = (name, cid, enc, ciids, ...rows) => `<title>${name} | カード詳細 | 遊戯王ニューロン</title><script>${ciids.map(ciid => `$('#pop_card_image_${ciid},#update_list_card_image_${ciid}').attr('src', '/yugiohdb/get_image.action?type=2&cid=${cid}&ciid=${ciid}&enc=${enc}');`).join('\n')}</script>${rows.join('\n')}`;
const N = ['N', 'ノーマル仕様'], UR = ['UR', 'ウルトラレア仕様'], SE = ['SE', 'シークレットレア仕様'];

test('詳細頁：卡名、卡號、稀有度、發售日、圖片編號與 enc；沒有卡號的列略過，一列多個稀有度各算一筆', () => {
  const detail = parseYgoJpDetail(detailPage('青眼の白龍', '4007', 'TOKEN-a_b', ['1', '3'],
    detailRow('3', '2011-05-14', 'BE01-JP089', '3312002', "BEGINNER&#039;S EDITION 1 [ 2011 ]", UR),
    detailRow('1', '2022-04-23', '', '1000008503001', '3枚セット', SE),
    detailRow('1', '2020-12-19', 'PGB1-JP012', '3304012', 'PRISMATIC GOD BOX SPECIAL PACK', ['UL', 'アルティメットレア仕様'], ['M+UR', 'ミレニアム仕様'])));
  assert.equal(detail.name, '青眼の白龍');
  assert.deepEqual([...detail.images], [['1', 'TOKEN-a_b'], ['3', 'TOKEN-a_b']]);
  assert.equal(detail.skippedNoNumber, 1);
  assert.deepEqual(detail.printings.map(p => [p.pid, p.date, p.number, p.rarity, p.ciid, p.packName]), [
    ['3312002', '2011-05-14', 'BE01-JP089', 'UR', '3', "BEGINNER'S EDITION 1 [ 2011 ]"],
    ['3304012', '2020-12-19', 'PGB1-JP012', 'UL', '1', 'PRISMATIC GOD BOX SPECIAL PACK'],
    ['3304012', '2020-12-19', 'PGB1-JP012', 'M+UR', '1', 'PRISMATIC GOD BOX SPECIAL PACK']]);
  assert.equal(ygoJpImageUrl('4007', '3', detail.images.get('3')), 'https://www.db.yugioh-card.com/yugiohdb/get_image.action?type=1&osplang=1&cid=4007&ciid=3&enc=TOKEN-a_b&request_locale=ja');
  assert.equal(ygoJpImageUrl('4007', '9', undefined), null, '沒有 enc 官方會回替代圖，所以不給網址');
});

test('YGOPRODeck 的 konami_id 對到既有卡 id；沒有 konami_id 或只有 TCG 賽制的不收', () => {
  const map = konamiIdMap([{ id: 89631139, name: 'Blue-Eyes', misc_info: [{ konami_id: 4007, formats: ['TCG', 'OCG'] }] }, { id: 1, misc_info: [{ views: 3 }] }, { id: 2, misc_info: [{ konami_id: 0 }] },
    { id: 3, misc_info: [{ konami_id: 55, formats: ['TCG'] }] }, { id: 4, name: 'No formats', misc_info: [{ konami_id: 66 }] }]);
  assert.deepEqual([...map], [['4007', { cardId: 'yugioh-ygoprodeck-89631139', name: 'Blue-Eyes' }], ['66', { cardId: 'yugioh-ygoprodeck-4', name: 'No formats' }]]);
});

// YGOPRODeck 帶 misc=yes 時，卡片代碼可能是其中一張卡圖的編號（2026-12-26 實際有 15 張，黑魔導是 46986420）；不帶時是 46986414，站上存的是後者
const art = (id, name, cid, ...images) => ({ id, name, card_images: [id, ...images].map(image => ({ id: image })), misc_info: [{ konami_id: cid, formats: ['TCG', 'OCG'] }] });
const site = (id, name) => ({ id: `yugioh-ygoprodeck-${id}`, series_id: null, name_ja: null, name_en: name, aliases: [], search_text: name });

test('konami_id 對卡：來源給的是卡圖編號時，用同一張卡的其他卡圖編號加完全相同的卡名找回站上的卡；分不出來就留空', () => {
  const mapped = (cards, stored) => [...konamiIdMap(cards, stored)].map(([cid, { cardId }]) => [cid, cardId.split('-').at(-1)]);
  const magician = art(46986420, 'Dark Magician', 4041, 46986414, 46986415);
  assert.deepEqual(mapped([magician], [site(46986414, 'Dark Magician')]), [['4041', '46986414']]);
  assert.deepEqual(mapped([magician], [site(46986420, 'Dark Magician'), site(46986414, 'Dark Magician')]), [['4041', '46986420']], '代碼直接對得到就用它');
  assert.deepEqual(mapped([magician], [site(46986414, 'Magician of Black')]), [['4041', '46986420']], '卡名不同不收');
  assert.deepEqual(mapped([magician], [site(46986414, 'Dark Magician'), site(46986415, 'Dark Magician')]), [['4041', '46986420']], '對到兩張不收');
  assert.deepEqual(mapped([magician, art(5, 'Other', 9, 46986414)], [site(46986414, 'Dark Magician')]), [['4041', '46986420'], ['9', '5']], '卡圖編號同時屬於兩張卡不收');
  assert.equal(konamiIdMap([magician], [site(46986420, 'Someone Else'), site(46986414, 'Dark Magician')]).get('4041').cardId, null, '代碼對得到但卡名不同：來源可能剛把代碼換給別張卡，先留空');
});

test('版本列：每種卡圖一筆，卡號與稀有度取最早發售的收錄（同日取頁面第一筆），包代碼清單只放代碼', () => {
  const detail = parseYgoJpDetail(detailPage('青眼の白龍', '4007', 'T', ['1', '2', '3'],
    detailRow('1', '2024-09-07', 'SD47-JP001', '9', 'SD47', N),
    detailRow('1', '2002-05-01', 'LB-JP001', '2', 'LB', ['SR', 'スーパー'], UR),
    detailRow('1', '2002-05-01', 'LB-JP001', '3', 'LB再販', N),
    detailRow('2', '2011-05-14', 'BE01-JP089', '4', 'BE01', UR),
    detailRow('3', '2022-04-23', '', '5', '無卡號', SE)));
  const { printings, skippedKeyConflict } = ygoJpRows({ cardId: 'yugioh-ygoprodeck-89631139', seriesId: 'yugioh-ygoprodeck-lob', cid: '4007', detail });
  assert.equal(skippedKeyConflict, 0);
  assert.deepEqual(printings.map(p => [p.provider_id, p.local_set_code, p.local_card_number, p.rarity, p.release_date, p.series_id]), [
    ['jp:4007:1', 'LB', 'LB-JP001', 'SR', '2002-05-01', 'yugioh-ygoprodeck-lob'],
    ['jp:4007:2', 'BE01', 'BE01-JP089', 'UR', '2011-05-14', 'yugioh-ygoprodeck-lob']], '沒有卡號的卡圖 3 不寫；ciid 1 取 2002 年第一筆（SR）');
  assert.deepEqual(printings[0].metadata, { cid: '4007', ciid: '1', packCodes: ['SD47', 'LB'], imageLanguage: 'ja' });
  assert.ok(printings.every(p => p.region === 'JP' && p.language === 'ja-JP' && p.source === 'yugioh-neuron' && p.image_url.includes('&enc=T') && !('rights_note' in p)));
});

test('版本列：兩種卡圖卡號相同時不撞唯一鍵（後來的列加稀有度，仍衝突再加圖片編號），卡沒有系列則 series_id 為 null', () => {
  const detail = parseYgoJpDetail(detailPage('X', '1', 'T', ['1', '2', '3'],
    detailRow('1', '2020-01-01', 'AB01-JP001', '1', 'AB01', UR), detailRow('2', '2020-01-01', 'AB01-JP001', '1', 'AB01', SE), detailRow('3', '2020-01-01', 'AB01-JP001', '1', 'AB01', SE)));
  const { printings } = ygoJpRows({ cardId: 'c', cid: '1', detail });
  assert.deepEqual(printings.map(p => p.local_card_number), ['AB01-JP001', 'AB01-JP001 SE', 'AB01-JP001 SE 3']);
  assert.equal(new Set(printings.map(p => `${p.card_id}|${p.region}|${p.language}|${p.local_set_code}|${p.local_card_number}`)).size, 3);
  assert.equal(new Set(printings.map(p => p.provider_id)).size, 3);
  assert.ok(printings.every(p => p.series_id === null));
});

test('日文卡名只補 null 的欄位，已有日文名的卡不動', () => {
  const patches = ygoJpNamePatches([
    { id: 'a', name_ja: null, aliases: ['Blue-Eyes White Dragon'], search_text: 'Blue-Eyes White Dragon 89631139' },
    { id: 'b', name_ja: '既有', aliases: [], search_text: 'x' }, { id: 'c', name_ja: null, aliases: [], search_text: 'x' }],
  new Map([['a', '青眼の白龍'], ['b', '青眼の白龍'], ['d', '無關']]));
  assert.deepEqual(patches, [{ id: 'a', guard: 'name_ja=is.null', body: { name_ja: '青眼の白龍', aliases: ['Blue-Eyes White Dragon', '青眼の白龍'], search_text: 'Blue-Eyes White Dragon 89631139 青眼の白龍' } }]);
});

test('待處理的 cid：游標之後的先做（由小到大），再回頭做游標之前的', () => {
  assert.deepEqual(orderYgoJpTargets(['30', '4', '100', '7'], null), ['4', '7', '30', '100']);
  assert.deepEqual(orderYgoJpTargets(['30', '4', '100', '7'], '7'), ['30', '100', '4', '7']);
});

test('來源政策：日版遊戲王官方 DB 已啟用，圖片顯示為 risk-accepted', () => {
  assert.equal(catalogCollectionAllowed('yugiohJp'), true);
  assert.equal(imageRightsAllowDisplay('not-provided', null, 'yugioh-neuron'), true);
});

// ---- 整輪同步 ----
const ygoCards = [
  { id: 89631139, name: 'Blue-Eyes', misc_info: [{ konami_id: 4007, formats: ['TCG', 'OCG'] }] },
  { id: 44430454, name: 'Footsoldier', misc_info: [{ konami_id: 7276, formats: ['OCG'] }] },
  { id: 555, name: 'OCG only', misc_info: [{ konami_id: 9999, formats: ['OCG'] }] },
  { id: 777, name: 'Already', misc_info: [{ konami_id: 1234, formats: ['OCG'] }] }];
function ygoFetch({ status = {}, emptyAll = false } = {}) {
  const seen = [];
  const pages = {
    'cid=7276': detailPage('六武衆の侍従', '7276', 'E1', ['1'], detailRow('1', '2007-07-21', 'GLAS-JP001', '1110001', 'GLAS', N)),
    'cid=4007': detailPage('青眼の白龍', '4007', 'E2', ['1', '2'], detailRow('1', '2007-07-21', 'GLAS-JP002', '1110001', 'GLAS', UR), detailRow('2', '2026-10-31', 'YAS1-JP001', '1000009611000', 'YAS1', UR))
  };
  const fetchText = async url => { seen.push(url); const key = Object.keys(pages).find(k => url.includes(k)); if (status[key]) throw new Error(`www.db.yugioh-card.com_${status[key]}`); return emptyAll ? '<html>改版</html>' : pages[key]; };
  return { fetchText, fetchJson: async () => ({ data: ygoCards }), seen };
}
function mockDb(stored, { cursor = null } = {}) {
  const posts = [], runs = [], patches = [];
  const db = async (path, options = {}) => {
    if (path.startsWith('/catalog_sync_runs')) { runs.push({ path, method: options.method, body: options.body && JSON.parse(options.body) }); return options.method === 'POST' ? [{ id: 1 }] : options.method ? null : (cursor ? [{ cursor }] : []); }
    if (options.method === 'PATCH') { patches.push({ path, body: JSON.parse(options.body) }); return null; }
    if (options.method === 'POST') { posts.push({ path, prefer: options.headers?.Prefer, rows: JSON.parse(options.body) }); return null; }
    const table = path.split('?')[0], offset = Number(new URL(`http://x${path}`).searchParams.get('offset') || 0);
    return offset ? [] : (stored[table] || []);
  };
  return { db, posts, runs, patches };
}
const storedCards = [{ id: 'yugioh-ygoprodeck-89631139', series_id: 'yugioh-ygoprodeck-lob', name_ja: null, aliases: [], search_text: 'Blue-Eyes' },
  { id: 'yugioh-ygoprodeck-44430454', series_id: null, name_ja: '既有名', aliases: [], search_text: 'Footsoldier' }, { id: 'yugioh-ygoprodeck-777', series_id: null, name_ja: null, aliases: [], search_text: 'Already' }];
const storedPrinting = { provider_id: 'jp:1234:1' };

test('同步：只開還沒有日版版本的卡一次，只新增版本（不建系列）、記為 yugioh-neuron，日文名只補空的，OCG 獨有的卡只回報', async () => {
  const { fetchText, fetchJson, seen } = ygoFetch();
  const { db, posts, runs, patches } = mockDb({ '/tcg_cards': storedCards, '/tcg_printings': [storedPrinting] });
  const stats = await syncYugiohJp(db, { fetchText, fetchJson, delay: 0 });
  assert.deepEqual(posts.map(p => p.path.split('?')[0]), ['/tcg_printings']);
  assert.ok(posts[0].prefer.includes('resolution=ignore-duplicates'));
  assert.deepEqual(posts[0].rows.map(r => [r.provider_id, r.card_id, r.series_id]), [
    ['jp:4007:1', 'yugioh-ygoprodeck-89631139', 'yugioh-ygoprodeck-lob'], ['jp:4007:2', 'yugioh-ygoprodeck-89631139', 'yugioh-ygoprodeck-lob'], ['jp:7276:1', 'yugioh-ygoprodeck-44430454', null]]);
  assert.deepEqual(seen, ['https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=4007&request_locale=ja', 'https://www.db.yugioh-card.com/yugiohdb/card_search.action?ope=2&cid=7276&request_locale=ja'],
    '已有日版版本的 1234 與資料庫沒有的 9999 都不開，也不讀パック頁');
  assert.deepEqual(patches.map(p => [decodeURIComponent(p.path), p.body.name_ja]), [['/tcg_cards?id=eq.yugioh-ygoprodeck-89631139&name_ja=is.null', '青眼の白龍']], '44430454 已有日文名不動；777 沒開頁不補');
  assert.equal(runs[0].body[0].provider, 'yugioh-neuron');
  assert.equal(runs.at(-1).body.status, 'completed');
  assert.equal(runs.at(-1).body.cursor, '7276');
  assert.equal(stats.metadata.complete, true);
  assert.equal(stats.metadata.newPrintings, 3);
  assert.equal(stats.metadata.missingCardCids, 1);
  assert.deepEqual(stats.metadata.missingCardSample, [{ cid: '9999', cardId: 'yugioh-ygoprodeck-555', name: 'OCG only' }]);
});

test('同步：游標之後的卡先做；請求超過上限時停下，游標停在最後處理的 cid，complete=false 讓排程續跑', async () => {
  const { fetchText, fetchJson, seen } = ygoFetch();
  const { db, runs } = mockDb({ '/tcg_cards': storedCards, '/tcg_printings': [storedPrinting] }, { cursor: '4007' });
  const stats = await syncYugiohJp(db, { fetchText, fetchJson, delay: 0, maxRequests: 1 });
  assert.ok(seen[0].includes('cid=7276'), '游標 4007 之後的 7276 先做');
  assert.equal(seen.length, 1);
  assert.equal(stats.metadata.complete, false);
  assert.equal(stats.metadata.cardsPending, 2);
  assert.equal(runs.at(-1).body.cursor, '7276');
});

test('同步：沒有日版收錄的卡不寫列、記在 noJpRows；連續讀到沒有任何收錄列的頁面就整輪失敗，不寫入', async () => {
  const empty = { fetchText: async () => detailPage('無收錄', '1', 'T', []), fetchJson: async () => ({ data: ygoCards }) };
  const first = mockDb({ '/tcg_cards': storedCards, '/tcg_printings': [storedPrinting] });
  const stats = await syncYugiohJp(first.db, { ...empty, delay: 0 });
  assert.equal(first.posts.length, 0);
  assert.equal(stats.metadata.noJpRowsCount, 2);
  const { fetchText } = ygoFetch({ emptyAll: true });
  const many = Array.from({ length: 12 }, (_, i) => ({ id: 1000 + i, name: `c${i}`, misc_info: [{ konami_id: 2000 + i, formats: ['OCG'] }] }));
  const { db, posts, runs } = mockDb({ '/tcg_cards': many.map(card => ({ id: `yugioh-ygoprodeck-${card.id}`, series_id: null, name_ja: null })), '/tcg_printings': [] });
  await assert.rejects(syncYugiohJp(db, { fetchText, fetchJson: async () => ({ data: many }), delay: 0 }), /YGO_JP_DETAIL_EMPTY:2009/);
  assert.equal(posts.length, 0);
  assert.equal(runs.at(-1).body.status, 'failed');
});

test('同步：非 200 停止（不重試 404），整輪不寫入', async () => {
  const { fetchText, fetchJson } = ygoFetch({ status: { 'cid=7276': 404 } });
  const { db, posts, runs } = mockDb({ '/tcg_cards': storedCards, '/tcg_printings': [] });
  await assert.rejects(syncYugiohJp(db, { fetchText, fetchJson, delay: 0 }), /yugioh-card\.com_404/);
  assert.equal(posts.length, 0);
  assert.equal(runs.at(-1).body.status, 'failed');
});

test('乾跑用的 only 只處理指定的 cid，不寫資料庫', async () => {
  const { fetchText, fetchJson, seen } = ygoFetch();
  const rows = await collectYugiohJp({ fetchText, fetchJson, delay: 0, only: ['7276'], stored: { cards: storedCards, printings: [] } });
  assert.equal(seen.length, 1);
  assert.deepEqual(rows.printings.map(p => p.provider_id), ['jp:7276:1']);
});

test('官方沒有的 cid（衍生物、只有英文版）標題是「カード詳細」：不當卡名、連續出現不算被擋；YGOPRODeck 的衍生物不收', async () => {
  const missingPage = '<html><head><title>カード詳細 | 遊戯王ニューロン(オフィシャルカードゲーム カードデータベース)</title></head><body></body></html>';
  assert.deepEqual([parseYgoJpDetail(missingPage).name, parseYgoJpDetail(missingPage).missing], [null, true]);
  assert.equal(konamiIdMap([{ id: 11050416, frameType: 'token', misc_info: [{ konami_id: 3987, formats: ['OCG'] }] }]).size, 0);
  const many = Array.from({ length: 12 }, (_, i) => ({ id: 1000 + i, name: `c${i}`, misc_info: [{ konami_id: 2000 + i, formats: ['OCG'] }] }));
  const { db, posts, patches } = mockDb({ '/tcg_cards': many.map(card => ({ id: `yugioh-ygoprodeck-${card.id}`, series_id: null, name_ja: null })), '/tcg_printings': [] });
  const stats = await syncYugiohJp(db, { fetchText: async () => missingPage, fetchJson: async () => ({ data: many }), delay: 0 });
  assert.equal(posts.length, 0);
  assert.equal(patches.length, 0);
  assert.equal(stats.metadata.noJpRowsCount, 12);
});

test('collectYugiohJp copies parsed strings so a page of HTML is not kept alive (2026-11-05 OOM)', async () => {
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(new URL('../providers/yugioh-official-jp.mjs', import.meta.url), 'utf8');
  assert.match(source, /nameByCardId\.set\(cardId, JSON\.parse\(JSON\.stringify\(detail\.name\)\)\)/);
  assert.match(source, /printings\.push\(\.\.\.JSON\.parse\(JSON\.stringify\(rows\.printings\)\)\)/);
});

test('同步：來源給卡圖編號的卡也會補上日版印刷與日文名', async () => {
  const { db, posts, patches } = mockDb({ '/tcg_cards': [site(46986414, 'Dark Magician')], '/tcg_printings': [] });
  const stats = await syncYugiohJp(db, { delay: 0, fetchJson: async () => ({ data: [art(46986420, 'Dark Magician', 4041, 46986414)] }),
    fetchText: async () => detailPage('ブラック・マジシャン', '4041', 'E', ['1'], detailRow('1', '2000-05-18', 'LB-05', '1', 'LB', UR)) });
  assert.deepEqual(posts[0]?.rows.map(row => [row.provider_id, row.card_id, row.local_card_number]), [['jp:4041:1', 'yugioh-ygoprodeck-46986414', 'LB-05']]);
  assert.deepEqual(patches.map(p => [decodeURIComponent(p.path), p.body.name_ja]), [['/tcg_cards?id=eq.yugioh-ygoprodeck-46986414&name_ja=is.null', 'ブラック・マジシャン']]);
  assert.equal(stats.metadata.missingCardCids, 0);
});

test('同步：來源後來把代碼換給別張卡時，掛錯的日版印刷要列出來，不自動搬', async () => {
  const { db, posts, patches } = mockDb({ '/tcg_cards': [site(74733322, 'Theorealize'), site(48739627, 'Acropolis'), site(1, 'Same')],
    '/tcg_printings': [{ provider_id: 'jp:21465:1', card_id: 'yugioh-ygoprodeck-74733322' }, { provider_id: 'jp:21466:1', card_id: 'yugioh-ygoprodeck-48739627' }, { provider_id: 'jp:7:1', card_id: 'yugioh-ygoprodeck-1' }] });
  const stats = await syncYugiohJp(db, { delay: 0, fetchText: async () => assert.fail('都已有日版版本，不用開頁'),
    fetchJson: async () => ({ data: [art(74733322, 'Theorealize', 21466), art(48739627, 'Acropolis', 21465), art(1, 'Same', 7)] }) });
  assert.equal(stats.metadata.misattachedCount, 2);
  assert.deepEqual(stats.metadata.misattachedSample, [
    { providerId: 'jp:21465:1', cardId: 'yugioh-ygoprodeck-74733322', expected: 'yugioh-ygoprodeck-48739627' },
    { providerId: 'jp:21466:1', cardId: 'yugioh-ygoprodeck-48739627', expected: 'yugioh-ygoprodeck-74733322' }]);
  assert.deepEqual([posts, patches], [[], []]);
  // 應該在的那張卡站上還沒有，也要列出來
  const { db: other } = mockDb({ '/tcg_cards': [site(1, 'Old')], '/tcg_printings': [{ provider_id: 'jp:7:1', card_id: 'yugioh-ygoprodeck-1' }] });
  const moved = await syncYugiohJp(other, { delay: 0, fetchText: async () => assert.fail('不用開頁'), fetchJson: async () => ({ data: [art(2, 'New', 7)] }) });
  assert.deepEqual(moved.metadata.misattachedSample, [{ providerId: 'jp:7:1', cardId: 'yugioh-ygoprodeck-1', expected: 'yugioh-ygoprodeck-2' }]);
});
