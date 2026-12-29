import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { collectDragonballFw, fwPromoMoves, FRIEREN_TITLE, FRIEREN_TITLE_EN, fwCatalogRows, fwEnglishRows, fwFillPatches, haikyuuCardRows, officialText, parseFwCards, parseFwCategories, parseFwProducts, parseFwRarities, syncDragonballFw, syncHaikyuu, parseWeissEnCards, parseWeissEnExpansions, syncWeissFrieren, WEISS_TITLES, weissCardRows, weissEnglishRows, weissEnToJpNumber, weissSeriesRow, weissSetCode } from '../providers/official-ip-sync.mjs';
import { catalogSyncStatus } from '../scripts/background-job.mjs';

const haikyuuItem = (ID, card_no, name, extra = {}) => ({ ID: String(ID), card_no, name, name_ruby: 'ひなた しょうよう', product_type: card_no.split('-').slice(0, 2).join('-'), vobarity: 'P', image_end: 'P', category: 'CHARACTER', position: 'MB', affiliation: '烏野·1年', ...extra });

test('排球少年：欄位與首次匯入的資料相同（ID、作品層、圖片網址）', () => {
  const { card, printing } = haikyuuCardRows(haikyuuItem(1045, 'HV-PR-074', '日向 翔陽'), 'PR／特典卡');
  assert.equal(card.id, 'haikyuu-1045');
  assert.equal(card.canonical_id, 'haikyuu-hv-pr-hv-pr-074');
  assert.equal(card.series_id, 'haikyuu-hv-pr');
  assert.deepEqual(card.aliases, ['日向 翔陽', 'ひなた しょうよう', 'HV-PR', 'PR／特典卡']);
  assert.equal(card.search_text, '日向 翔陽 ひなた しょうよう HV-PR-074 HV-PR PR／特典卡');
  assert.equal(printing.image_url, 'https://www.takaratomy.co.jp/products/haikyuvobacabreak/cardlist/card/HV-PR-074-P.webp');
  assert.equal(printing.provider_id, '1045');
});

test('芙莉蓮：卡號決定系列代碼，試玩牌組為 -TD', () => {
  assert.equal(weissSetCode('SFN/S108-001'), 'S108');
  assert.equal(weissSetCode('SFN/S108-T01'), 'S108-TD');
  assert.equal(weissSetCode('SFN/S136-001S'), 'S136');
  const { card, printing } = weissCardRows({ id: 53208, card_number: 'SFN/S108-001', card_name: '大切な記憶 ヒンメル', card_name_kana: 'タイセツナキオク ヒンメル', rare: 'RR', cost: '0', card_kind: '2', color: '[[yellow.gif]]', level: '0', power: '2000', picture: 's/sfn_s108/sfn_s108_001.png' });
  assert.equal(card.id, 'weiss-53208');
  assert.equal(card.canonical_id, 'weiss-sfn/s108-001');
  assert.equal(card.series_id, 'weiss-frieren-s108');
  assert.equal(printing.image_url, 'https://ws-tcg.com/wordpress/wp-content/images/cardlist/s/sfn_s108/sfn_s108_001.png');
  assert.equal(printing.source_url, 'https://ws-tcg.com/cardlist/cardsearch/?cardno=SFN%2FS108-001');
});

function mockDb(stored) {
  const posts = [], runs = [], patches = [], reads = [];
  const db = async (path, options = {}) => {
    if (path.startsWith('/catalog_sync_runs')) { runs.push({ path, method: options.method, body: options.body && JSON.parse(options.body) }); return options.method === 'POST' ? [{ id: 1 }] : null; }
    if (options.method === 'PATCH') { patches.push({ path, body: JSON.parse(options.body) }); return null; }
    if (options.method === 'POST') { posts.push({ path, prefer: options.headers?.Prefer, rows: JSON.parse(options.body) }); return null; }
    reads.push(path);
    const table = path.split('?')[0], offset = Number(new URL(`http://x${path}`).searchParams.get('offset') || 0);
    return offset ? [] : (stored[table] || []);
  };
  return { db, posts, runs, patches, reads };
}

test('排球少年同步只新增資料庫沒有的卡，既有卡不寫入，官方值不同只回報', async () => {
  const items = [haikyuuItem(1, 'HV-P01-001', '日向 翔陽', { vobarity: '秘' }), haikyuuItem(1045, 'HV-PR-074', '日向 翔陽')];
  const fetchJson = async url => url.includes('master.php') ? { series: [{ id: '1', product_type: 'HV-P01', product_name: 'ブースターパック' }, { id: '6', product_type: 'HV-PR', product_name: 'プロモカード' }] } : { items, count: 2 };
  const { db, posts, runs } = mockDb({
    '/tcg_series': [{ id: 'haikyuu-hv-p01', name_zh: '補充包 垃圾場的決戰' }, { id: 'haikyuu-hv-pr', name_zh: 'PR／特典卡' }],
    '/tcg_cards': [{ id: 'haikyuu-1', official_card_number: 'HV-P01-001', name_ja: '日向 翔陽', rarity: '頂' }],
    '/tcg_printings': [{ id: 9, provider_id: '1' }]
  });
  const stats = await syncHaikyuu(db, { fetchJson, delay: 0 });
  assert.deepEqual(posts.map(p => [p.path.split('?')[0], p.rows.map(r => r.id || r.provider_id)]), [['/tcg_cards', ['haikyuu-1045']], ['/tcg_printings', ['1045']]]);
  assert.ok(posts.every(p => p.prefer.includes('resolution=ignore-duplicates')));
  assert.deepEqual(stats.metadata.differences, [{ id: 'haikyuu-1', field: 'rarity', stored: '頂', official: '秘' }]);
  assert.equal(runs.at(-1).body.status, 'completed');
});

test('讀站內既有列時照現有索引排序，卡片與版本不照主鍵走過全站', async () => {
  const { db, reads } = mockDb({ '/tcg_cards': [{ id: 'haikyuu-1', official_card_number: 'HV-P01-001', name_ja: '日向 翔陽', rarity: '頂' }] });
  const fetchJson = async url => url.includes('master.php') ? { series: [{ id: '1', product_type: 'HV-P01', product_name: 'ブースターパック' }] } : { items: [haikyuuItem(1, 'HV-P01-001', '日向 翔陽')], count: 1, max_page: 1 };
  await syncHaikyuu(db, { fetchJson, delay: 0 });
  const query = table => new URL(`http://x${reads.find(path => path.startsWith(`${table}?`))}`).searchParams;
  assert.deepEqual([query('/tcg_cards').get('source'), query('/tcg_cards').get('game_id'), query('/tcg_cards').get('order')], ['eq.haikyu-official', 'eq.haikyuu', 'official_card_number,id']);
  assert.deepEqual([query('/tcg_printings').get('source'), query('/tcg_printings').get('order')], ['eq.haikyu-official', 'provider_id,id']);
});

test('排球少年：官方重編 ID（新 ID 的卡號＋稀有度已在庫裡）不當新卡寫入，只回報', async () => {
  // 2026-11 官方把 HV-P04-005 從 ID 1074 改成 1231：舊同步把 1231 當新卡寫入，網站出現兩張
  const items = [haikyuuItem(1231, 'HV-P04-005', '西谷 夕', { vobarity: 'R' }), haikyuuItem(1300, 'HV-P05-001', '新卡', { vobarity: 'R' })];
  const fetchJson = async url => url.includes('master.php') ? { series: [] } : { items, count: 2 };
  const { db, posts, runs } = mockDb({
    '/tcg_cards': [{ id: 'haikyuu-1074', official_card_number: 'HV-P04-005', name_ja: '西谷 夕', rarity: 'R' }],
    '/tcg_printings': [{ id: 9, provider_id: '1074' }]
  });
  const stats = await syncHaikyuu(db, { fetchJson, delay: 0 });
  assert.deepEqual(posts.map(p => [p.path.split('?')[0], p.rows.map(r => r.id || r.provider_id)]), [['/tcg_cards', ['haikyuu-1300']], ['/tcg_printings', ['1300']]]);
  assert.deepEqual(stats.metadata.renumbered, [{ id: 'haikyuu-1231', storedId: 'haikyuu-1074', number: 'HV-P04-005', rarity: 'R' }]);
  assert.equal(stats.metadata.renumberedCount, 1);
  assert.equal(runs.at(-1).body.status, 'completed');
});

test('官方總數與實際取得張數不同時停止，不寫入', async () => {
  const fetchJson = async url => url.includes('master.php') ? { series: [] } : { items: [haikyuuItem(1, 'HV-P01-001', 'A')], count: 21 };
  const { db, posts, runs } = mockDb({});
  await assert.rejects(syncHaikyuu(db, { fetchJson, delay: 0 }), /HAIKYUU_COUNT_MISMATCH|HAIKYUU_ITEMS_MISSING/);
  assert.equal(posts.length, 0);
  assert.equal(runs.at(-1).body.status, 'failed');
});

// 英文官網所有作品共用的推廣卡收錄彈，標籤不會列出全部作品。
const enPromoOptions = '<option class="side-1 category-4 title-134" value="3">PR Card 【Weiẞ Side】</option><option class="side-2 category-4 title-1 title-115" value="4">PR Card 【Schwarz Side】</option>';
const noEnPromo = url => /expansion=[34]$/.test(url), enPromoPage = `var max_page = 1;<li class="ex-item">\n<a href="/cardlist/?cardno=BD/W47-PE01&expansion=3">\n<div class="image"><img src="/x.png" alt="Other"/></div><dt>Rarity</dt>\n<dd>PR</dd></li>`;
const noPromoExpansion = { id: 13, name: 'PRカード【Sサイド】', title_name: '1' }, noPromoItems = { items: [], total: 0, page_count: 0 };

test('芙莉蓮同步只讀作品編號 147 的擴充包，新系列與新卡只新增', async () => {
  const fetchJson = async url => {
    if (url.endsWith('/filter-options')) return { expansions: [{ id: 563, name: '葬送のフリーレン Vol.2', title_name: '147' }, { id: 1, name: 'D.C.', title_name: '1' }, noPromoExpansion] };
    if (url.includes('expansion=13&')) return noPromoItems;
    assert.match(url, /expansion=563/);
    return { items: [{ id: 70000, card_number: 'SFN/S136-001', card_name: 'フリーレン', rare: 'RR', picture: 's/x.png' }], total: 1, page_count: 1 };
  };
  const fetchText = async url => url.endsWith('/cardlist/') ? '<option class="side-2 category-1 title-183" value="240">Frieren</option><option class="side-1 category-1 title-9" value="7">X</option>' + enPromoOptions
    : noEnPromo(url) ? enPromoPage : (assert.match(url, /searchresults\/\?expansion=240$/), `var max_page = 1;${weissEnItem('SFN/S136-E001', 'Frieren', 'RR')}${weissEnItem('SFN/S136-PE01', 'Frieren the Slayer', 'PR')}`);
  const { db, posts, patches } = mockDb({ '/tcg_series': [], '/tcg_cards': [{ id: 'weiss-70000' }], '/tcg_printings': [] });
  const stats = await syncWeissFrieren(db, { fetchJson, fetchText, delay: 0 });
  assert.deepEqual(posts.map(p => p.path.split('?')[0]), ['/tcg_series', '/tcg_cards', '/tcg_printings']);
  assert.equal(posts[0].rows[0].id, 'weiss-frieren-s136');
  assert.deepEqual(posts[1].rows.map(r => r.id), ['weiss-en-sfn/s136-pe01']);
  assert.deepEqual(posts[2].rows.map(r => [r.card_id, r.region, r.provider_id]), [['weiss-70000', 'JP', '70000'], ['weiss-70000', 'US', 'en:SFN/S136-E001'], ['weiss-en-sfn/s136-pe01', 'US', 'en:SFN/S136-PE01']]);
  assert.deepEqual(patches.map(p => [p.path, p.body]), [['/tcg_cards?id=eq.weiss-70000&name_en=is.null', { name_en: 'Frieren' }]]);
  assert.deepEqual(stats.metadata.perExpansion, { 563: 1 });
});

const weissEnItem = (no, name, rarity) => `<li class="ex-item">\n<a href="/cardlist/?cardno=${no}&expansion=240&view=text">\n<div class="image"><img src="/wordpress/wp-content/images/cardimages/${no.replace('-', '_')}.png" alt="${name}" decoding="async"/></div><p class="number">${no}</p><dl><dt>Rarity</dt>\n<dd>${rarity}</dd></dl></li>`;

test('芙莉蓮英文版：卡號對回日文卡號，英文推廣卡另建卡', () => {
  assert.equal(weissEnToJpNumber('SFN/S108-E001SSP'), 'SFN/S108-001SSP');
  assert.equal(weissEnToJpNumber('SFN/S108-TE01R'), 'SFN/S108-T01R');
  assert.equal(weissEnToJpNumber('SFN/S108-PE01'), null);
  const cards = parseWeissEnCards(weissEnItem('SFN/S108-TE01R', '&quot;Mage&quot; Frieren&#039;s', 'RRR'));
  assert.deepEqual(cards, [{ cardNo: 'SFN/S108-TE01R', image: 'https://en.ws-tcg.com/wordpress/wp-content/images/cardimages/SFN/S108_TE01R.png', name: `"Mage" Frieren's`, rarity: 'RRR' }]);
  const { printings } = weissEnglishRows([{ expansion: { id: '239' }, cards }], [{ id: 'weiss-9', official_card_number: 'SFN/S108-T01R', series_id: 'weiss-frieren-s108-td' }]);
  assert.equal(printings[0].local_set_code, 'S108-TD');
  assert.equal(printings[0].source_url, 'https://en.ws-tcg.com/cardlist/?cardno=SFN%2FS108-TE01R&expansion=239');
});

test('ADR 0065：WEISS_TITLES 5 部白名單、動態 series_id／metadata.ip 與多作品同步（預設仍相容芙莉蓮）', async () => {
  assert.equal(FRIEREN_TITLE, '147');
  assert.equal(FRIEREN_TITLE_EN, '183');
  assert.deepEqual(WEISS_TITLES.map(t => [t.key, t.jpTitleId, t.enTitleId]), [
    ['frieren', '147', '183'],
    ['spy-family', '130', '168'],
    ['oshi-no-ko', '146', '175'],
    ['bocchi-the-rock', '141', '171'],
    ['attack-on-titan', '65', '115'],
    ['cho-kaguya-hime', '175', null]
  ]);

  const spyCfg = WEISS_TITLES.find(t => t.key === 'spy-family');
  const spySeries = weissSeriesRow({ id: 420, name: 'SPY×FAMILY' }, 'S106', spyCfg);
  assert.equal(spySeries.id, 'weiss-spy-family-s106');
  assert.equal(spySeries.metadata.ip, 'spy-family');
  assert.ok(spySeries.aliases.includes('間諜家家酒') && spySeries.aliases.includes('SPY×FAMILY'));

  const { card: spyCard, printing: spyPrinting } = weissCardRows({ id: 81001, card_number: 'SPY/S106-001', card_name: 'アーニャ・フォージャー', card_name_kana: 'アーニャ', rare: 'RR', picture: 's/spy_s106/spy_s106_001.png' }, spyCfg);
  assert.equal(spyCard.series_id, 'weiss-spy-family-s106');
  assert.equal(spyCard.metadata.ip, 'spy-family');
  assert.ok(spyCard.aliases.includes('間諜家家酒') && spyCard.search_text.includes('SPY×FAMILY'));
  assert.equal(spyPrinting.series_id, 'weiss-spy-family-s106');

  assert.equal(weissSetCode('AOT/S35-P01'), 'S35');

  const enHtml = [
    '<option class="side-2 category-1 title-168" value="212">SPY x FAMILY</option>',
    '<option class="side-1 category-1 title-171" value="221">BOCCHI THE ROCK!</option>',
    enPromoOptions
  ].join('\n');
  assert.deepEqual(parseWeissEnExpansions(enHtml, '168'), [{ id: '212', name: 'SPY x FAMILY' }]);
  assert.deepEqual(parseWeissEnExpansions(enHtml, null), []);

  let enIndexCalls = 0;
  const fetchJson = async url => {
    if (url.endsWith('/filter-options')) {
      return {
        expansions: [
          { id: 420, name: 'SPY×FAMILY', title_name: '130' },
          { id: 444, name: 'ぼっち・ざ・ろっく！', title_name: '141' },
          { id: 1, name: 'D.C.', title_name: '1' },
          noPromoExpansion
        ]
      };
    }
    if (url.includes('expansion=420')) return { items: [{ id: 81001, card_number: 'SPY/S106-001', card_name: 'アーニャ', rare: 'RR', picture: 's/spy.png' }], total: 1, page_count: 1 };
    if (url.includes('expansion=444')) return { items: [{ id: 82001, card_number: 'BTR/W107-001', card_name: '後藤ひとり', rare: 'RR', picture: 'w/btr.png' }], total: 1, page_count: 1 };
    if (url.includes('expansion=13&')) return noPromoItems;
    throw new Error(`unexpected json url: ${url}`);
  };
  const fetchText = async url => {
    if (url.endsWith('/cardlist/')) { enIndexCalls++; return enHtml; }
    if (noEnPromo(url)) return enPromoPage;
    if (url.includes('expansion=212')) return `var max_page = 1;${weissEnItem('SPY/S106-E001', 'Anya Forger', 'RR')}${weissEnItem('SPY/S106-PE01', 'Anya Promo', 'PR')}`;
    if (url.includes('expansion=221')) return `var max_page = 1;${weissEnItem('BTR/W107-E001', 'Hitori Gotoh', 'RR')}`;
    throw new Error(`unexpected text url: ${url}`);
  };
  const { db, posts, patches } = mockDb({ '/tcg_series': [], '/tcg_cards': [{ id: 'weiss-81001' }, { id: 'weiss-82001' }], '/tcg_printings': [] });
  const stats = await syncWeissFrieren(db, { fetchJson, fetchText, delay: 0 });
  assert.equal(enIndexCalls, 1, '英文版卡表首頁只請求一次並共用');
  assert.deepEqual(posts[0].rows.map(r => [r.id, r.metadata.ip]), [
    ['weiss-spy-family-s106', 'spy-family'],
    ['weiss-bocchi-the-rock-w107', 'bocchi-the-rock']
  ]);
  assert.deepEqual(posts[1].rows.map(r => [r.id, r.series_id, r.metadata.ip]), [
    ['weiss-en-spy/s106-pe01', 'weiss-spy-family-s106', 'spy-family']
  ]);
  assert.deepEqual(patches.map(p => [p.path, p.body]), [
    ['/tcg_cards?id=eq.weiss-81001&name_en=is.null', { name_en: 'Anya Forger' }],
    ['/tcg_cards?id=eq.weiss-82001&name_en=is.null', { name_en: 'Hitori Gotoh' }]
  ]);
  assert.deepEqual(stats.metadata.titles, ['spy-family', 'bocchi-the-rock']);
  assert.equal(stats.metadata.perTitle['spy-family'].enOnlyCards, 1);
  assert.equal(stats.metadata.perTitle['bocchi-the-rock'].jpCards, 1);
});

// 官方把推廣卡放在所有作品共用的「PRカード」收錄彈，要用作品代號查。
const promoFetch = (promos, { total } = {}) => {
  const urls = [];
  const fetchJson = async url => {
    urls.push(url);
    if (url.endsWith('/filter-options')) return { expansions: [{ id: 563, name: '葬送のフリーレン Vol.2', title_name: '147' }, { id: 13, name: 'PRカード【Sサイド】', title_name: '1,2' }] };
    if (url.includes('expansion=563')) return { items: [{ id: 70000, card_number: 'SFN/S136-001', card_name: 'フリーレン', rare: 'RR', picture: 's/x.png' }], total: 1, page_count: 1 };
    const page = Number(new URL(url).searchParams.get('page'));
    return { items: promos.slice(page - 1, page), total: total ?? promos.length, page_count: promos.length };
  };
  return { fetchJson, urls };
};
const promoItem = (id, card_number) => ({ id, card_number, card_name: '推しカード', rare: 'PR', picture: 's/pr.png' });
const jpOnly = [{ ...WEISS_TITLES[0], enTitleId: null }];

test('黑白雙翼推廣卡：用作品代號查共用的 PRカード，逐頁讀完並掛進既有系列，別部作品的卡不收', async () => {
  const { fetchJson, urls } = promoFetch([promoItem(90001, 'SFN/S136-P01'), promoItem(90002, 'SFN/S136-P02'), promoItem(90003, 'XSFN/S99-P01')]);
  const { db, posts } = mockDb({ '/tcg_series': [{ id: 'weiss-frieren-s136' }], '/tcg_cards': [{ id: 'weiss-70000' }, { id: 'weiss-90001' }], '/tcg_printings': [{ id: 'a', provider_id: '70000' }, { id: 'b', provider_id: '90001' }] });
  const stats = await syncWeissFrieren(db, { fetchJson, delay: 0, titles: jpOnly });
  assert.deepEqual(urls.filter(url => url.includes('expansion=13')).map(url => new URL(url).search), [1, 2, 3].map(page => `?expansion=13&keyword=SFN%2F&page=${page}`));
  assert.deepEqual(posts.map(p => p.path.split('?')[0]), ['/tcg_cards', '/tcg_printings'], '只新增站內沒有的那張，不新增系列');
  assert.deepEqual(posts[0].rows.map(r => [r.id, r.series_id, r.official_card_number, r.rarity]), [['weiss-90002', 'weiss-frieren-s136', 'SFN/S136-P02', 'PR']]);
  assert.deepEqual([stats.metadata.promoCards, stats.metadata.promoWaiting, stats.metadata.officialCount], [2, [], 1]);
});

test('黑白雙翼推廣卡：所屬收錄彈還沒公開時先不寫，只記在執行紀錄', async () => {
  const { fetchJson } = promoFetch([promoItem(90001, 'SFN/S150-P01')]);
  const { db, posts } = mockDb({ '/tcg_series': [{ id: 'weiss-frieren-s136' }], '/tcg_cards': [{ id: 'weiss-70000' }], '/tcg_printings': [{ id: 'a', provider_id: '70000' }] });
  const stats = await syncWeissFrieren(db, { fetchJson, delay: 0, titles: jpOnly });
  assert.deepEqual(posts, []);
  assert.deepEqual([stats.metadata.promoCards, stats.metadata.promoWaiting], [0, ['SFN/S150-P01']]);
});

test('黑白雙翼推廣卡：官方總數與取得張數不同時停止，不寫入', async () => {
  const { fetchJson } = promoFetch([promoItem(90001, 'SFN/S136-P01')], { total: 5 });
  const { db, posts, runs } = mockDb({ '/tcg_series': [], '/tcg_cards': [], '/tcg_printings': [] });
  await assert.rejects(syncWeissFrieren(db, { fetchJson, delay: 0, titles: jpOnly }), /WEISS_PROMO_COUNT_MISMATCH:frieren:13:1\/5/);
  assert.deepEqual(posts, []);
  assert.equal(runs.at(-1).body.status, 'failed');
});

test('黑白雙翼推廣卡：官方選項裡找不到 PRカード 時停止，不默默漏卡', async () => {
  const fetchJson = async () => ({ expansions: [{ id: 563, name: '葬送のフリーレン Vol.2', title_name: '147' }] });
  const { db, posts, runs } = mockDb({});
  await assert.rejects(syncWeissFrieren(db, { fetchJson, delay: 0, titles: jpOnly }), /WEISS_PROMO_EXPANSIONS_MISSING/);
  assert.deepEqual(posts, []);
  assert.equal(runs.at(-1).body.status, 'failed');
});

const storedPromo = (id, official_card_number, series_id = 'weiss-frieren-s136') => ({ id, official_card_number, series_id, rarity: 'PR' });

test('黑白雙翼推廣卡：兩個 PRカード 只改名一個時停止並記為失敗，不寫入', async () => {
  const { fetchJson } = promoFetch([promoItem(90001, 'SFN/S136-P01')]);
  const renamed = async url => {
    const body = await fetchJson(url);
    return url.endsWith('/filter-options') ? { expansions: [...body.expansions, { id: 12, name: 'プロモーションカード【Wサイド】', title_name: '1' }] } : body;
  };
  const { db, posts, runs } = mockDb({ '/tcg_cards': [storedPromo('weiss-90001', 'SFN/S136-P01'), storedPromo('weiss-90002', 'SFN/S136-P02')] });
  await assert.rejects(syncWeissFrieren(db, { fetchJson: renamed, delay: 0, titles: jpOnly }), /WEISS_PROMO_LOST:1:SFN\/S136-P02$/);
  assert.deepEqual(posts, []);
  assert.equal(runs.at(-1).body.status, 'failed');
});

test('黑白雙翼推廣卡：關鍵字查詢一律回 0 張時停止並記為失敗，不寫入', async () => {
  const { fetchJson } = promoFetch([]);
  const { db, posts, runs } = mockDb({ '/tcg_cards': [storedPromo('weiss-90001', 'SFN/S136-P01')] });
  await assert.rejects(syncWeissFrieren(db, { fetchJson, delay: 0, titles: jpOnly }), /WEISS_PROMO_LOST:1:SFN\/S136-P01$/);
  assert.deepEqual(posts, []);
  assert.equal(runs.at(-1).body.status, 'failed');
});

test('黑白雙翼推廣卡：各彈自己的 PR 卡、官方重編 ID、英文版卡、這次沒同步的作品都不算少', async () => {
  const { fetchJson } = promoFetch([promoItem(90009, 'SFN/S136-P01')]);
  const { db, runs } = mockDb({ '/tcg_cards': [storedPromo('weiss-70000', 'SFN/S136-001'), storedPromo('weiss-90001', 'SFN/S136-P01'), storedPromo('weiss-en-sfn/s136-pe01', 'SFN/S136-PE01'), storedPromo('weiss-90003', 'SPY/S106-P01', 'weiss-spy-family-s106')] });
  await syncWeissFrieren(db, { fetchJson, delay: 0, titles: jpOnly });
  assert.equal(runs.at(-1).body.status, 'completed');
});

const enSync = ({ index, page2, own = weissEnItem('BTR/W107-PE01', 'Hitori', 'PR'), ownPages = 'var max_page = 1;', page1 = weissEnItem('BD/W47-PE01', 'Other work', 'PR') + weissEnItem('BTR/BCS2425-03', 'With 4 of Us!', 'PR') }) => {
  const urls = [];
  const fetchJson = async url => url.endsWith('/filter-options') ? { expansions: [{ id: 444, name: 'ぼっち・ざ・ろっく！', title_name: '141' }, noPromoExpansion] }
    : url.includes('expansion=13&') ? noPromoItems : { items: [{ id: 82001, card_number: 'BTR/W107-101', card_name: 'ちみキャラ', rare: 'PR', picture: 'w/btr.png' }], total: 1, page_count: 1 };
  const fetchText = async url => {
    urls.push(url);
    if (url.endsWith('/cardlist/')) return index;
    if (url.includes('cardsearch_ex')) return page2;
    if (url.endsWith('expansion=221')) return `${ownPages}${own}`;
    if (url.endsWith('expansion=3')) return `var max_page = 2;${page1}`;
    return enPromoPage;
  };
  return { urls, run: db => syncWeissFrieren(db, { fetchJson, fetchText, delay: 0, titles: WEISS_TITLES.filter(title => title.key === 'bocchi-the-rock') }) };
};
const enIndex = '<option class="side-1 category-3 title-171" value="221">BOCCHI THE ROCK!</option>';

test('黑白雙翼英文推廣卡：讀完共用的 PR Card 全部頁面，只收這部作品；有日文卡的只補英文版本，其餘另建卡', async () => {
  const { run, urls } = enSync({ index: enIndex + enPromoOptions, page2: weissEnItem('BTR/W107-E101', 'Chimi', 'PR') + weissEnItem('AW/S18-PE05', 'Other work', 'PR') });
  const { db, posts } = mockDb({ '/tcg_cards': [{ id: 'weiss-82001' }, { id: 'weiss-en-btr/w107-pe01' }], '/tcg_series': [{ id: 'weiss-bocchi-the-rock-w107' }], '/tcg_printings': [{ id: 'a', provider_id: '82001' }, { id: 'b', provider_id: 'en:BTR/W107-PE01' }] });
  await run(db);
  assert.ok(urls.some(url => url.includes('expansion=3&view=text&page=2')));
  assert.deepEqual(posts.map(p => [p.path.split('?')[0], p.rows.map(row => row.provider_id)]), [['/tcg_series', ['en:3:BTR/BCS2425']], ['/tcg_cards', ['en:BTR/BCS2425-03']], ['/tcg_printings', ['en:BTR/BCS2425-03', 'en:BTR/W107-E101']]]);
  assert.deepEqual([posts[0].rows[0].name_en, posts[0].rows[0].official_code], ['BOCCHI THE ROCK! PR Card', 'BTR/BCS2425'], '活動代號各作品共用，要帶作品代號才不會撞唯一鍵');
  assert.equal(posts[2].rows[1].card_id, 'weiss-82001', '日文卡已在庫裡，只掛英文版本');
});

const btrStored = {
  '/tcg_series': [{ id: 'weiss-bocchi-the-rock-w107' }, { id: 'weiss-bocchi-the-rock-bcs2425', official_code: 'BCS2425' }],
  '/tcg_cards': [{ id: 'weiss-82001', name_en: '人工改過的名稱' }, { id: 'weiss-en-btr/w107-pe01', name_en: 'Hitori' }, { id: 'weiss-en-btr/bcs2425-03', name_en: 'With 4 of Us!' }],
  '/tcg_printings': [{ id: 'a', provider_id: '82001' }, ...[['BTR/W107-PE01', 'w107'], ['BTR/BCS2425-03', 'bcs2425'], ['BTR/W107-E101', 'w107']].map(([number, code]) => ({ id: number, provider_id: `en:${number}`, series_id: `weiss-bocchi-the-rock-${code}` }))]
};
const btrPage2 = weissEnItem('BTR/W107-E101', 'Chimi', 'PR');
// 真資料庫會照條件過濾；mockDb 不會，這裡補上「英文名是空白」這個條件。
const filteredDb = stored => { const mock = mockDb(stored); return { ...mock, db: async (path, options) => { const rows = await mock.db(path, options); return path.includes('name_en=is.null') && Array.isArray(rows) ? rows.filter(row => row.name_en == null) : rows; } }; };

test('黑白雙翼英文推廣卡：站內已有代號 BCS2425 的舊系列時不重複新增，人工改過的英文名不覆蓋', async () => {
  const { db, posts, patches, runs } = filteredDb(btrStored);
  await enSync({ index: enIndex + enPromoOptions, page2: btrPage2 }).run(db);
  assert.deepEqual([posts, patches], [[], []]);
  assert.equal(runs.at(-1).body.status, 'completed');
});

test('黑白雙翼英文版：站內已有的英文版本少看到一張就停止並記為失敗（含作品自己的收錄彈整個讀不到）', async () => {
  for (const [index, own, error] of [[enIndex, weissEnItem('BTR/W107-E101', 'Chimi', 'PR'), /WEISS_EN_LOST:1:BTR\/W107-PE01$/], ['', '', /WEISS_EN_LOST:1:BTR\/W107-PE01$/]]) {
    const { db, posts, runs } = mockDb(btrStored);
    await assert.rejects(enSync({ index: index + enPromoOptions, page2: btrPage2, own }).run(db), error);
    assert.deepEqual(posts, []);
    assert.equal(runs.at(-1).body.status, 'failed');
  }
});

test('黑白雙翼英文版：讀不到 max_page，或有卡片解析不出來時停止，不當成只有一頁', async () => {
  const broken = '<li><a href="/cardlist/?cardno=BTR/W107-E102&expansion=221">版面改了</a></li>';
  for (const [extra, error] of [[{ ownPages: '' }, /WEISS_EN_PAGES_MISSING:221/], [{ own: weissEnItem('BTR/W107-PE01', 'Hitori', 'PR') + broken }, /WEISS_EN_CARDS_UNPARSED:221:1:1\/2/]]) {
    const { db, posts, runs } = mockDb({});
    await assert.rejects(enSync({ index: enIndex + enPromoOptions, page2: btrPage2, ...extra }).run(db), error);
    assert.deepEqual(posts, []);
    assert.equal(runs.at(-1).body.status, 'failed');
  }
});

test('黑白雙翼英文推廣卡：作品沒有自己的英文收錄彈時，仍收共用收錄彈裡的卡', async () => {
  const { db, posts } = mockDb({});
  await enSync({ index: enPromoOptions, page2: btrPage2 }).run(db);
  assert.deepEqual(posts.at(-1).rows.map(row => row.provider_id), ['82001', 'en:BTR/BCS2425-03', 'en:BTR/W107-E101']);
});

test('黑白雙翼英文版：兩部作品同一個活動代號時系列代號不同，作品自己的收錄彈也一樣', () => {
  const series = [['bocchi-the-rock', 'BTR/BCS2526-01'], ['attack-on-titan', 'AOT/BCS2526-02']].flatMap(([key, number]) =>
    weissEnglishRows([{ expansion: { id: '175', name: 'Own' }, cards: [{ cardNo: number, name: 'x', rarity: 'PR', image: 'https://en.ws-tcg.com/x.png' }] }], [], WEISS_TITLES.find(title => title.key === key)).series);
  assert.deepEqual(series.map(row => [row.id, row.official_code, row.provider_id]), [['weiss-bocchi-the-rock-bcs2526', 'BTR/BCS2526', 'en:175:BTR/BCS2526'], ['weiss-attack-on-titan-bcs2526', 'AOT/BCS2526', 'en:175:AOT/BCS2526']]);
});

test('黑白雙翼英文推廣卡：日版系列還沒公開時先不寫，只記在執行紀錄', async () => {
  const { db, posts, runs } = mockDb(btrStored);
  await enSync({ index: enIndex + enPromoOptions, page2: btrPage2 + weissEnItem('BTR/W150-PE01', 'Future', 'PR') }).run(db);
  assert.deepEqual(posts, []);
  assert.deepEqual(runs.at(-1).body.metadata.enWaiting, ['BTR/W150-PE01']);
});

test('黑白雙翼英文推廣卡：官方把共用的 PR Card 標上這部作品時，仍不把別部作品的卡收進來', () => {
  const tagged = '<option class="side-1 category-4 title-134 title-171" value="3">PR Card 【Weiẞ Side】</option>';
  assert.deepEqual(parseWeissEnExpansions(enIndex + tagged, '171').map(expansion => expansion.id), ['221']);
});

test('黑白雙翼英文推廣卡：共用的 PR Card 少一側或某頁讀不到卡時停止，不寫入', async () => {
  for (const [options, page2, error, page1] of [[enPromoOptions.split('<option class="side-2')[0], '', /WEISS_EN_PROMO_EXPANSIONS_MISSING:1/], [enPromoOptions, '', /FRIEREN_EN_PAGE_EMPTY:3:2/], [enPromoOptions, weissEnItem('BTR/W107-E101', 'Chimi', 'PR'), /FRIEREN_EN_EXPANSION_EMPTY:3/, '']]) {
    const { db, posts, runs } = mockDb({});
    await assert.rejects(enSync({ index: enIndex + options, page2, page1 }).run(db), error);
    assert.deepEqual(posts, []);
    assert.equal(runs.at(-1).body.status, 'failed');
  }
});

// ---- 七龍珠超 Fusion World ----

const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const fwLi = (no, variant, name) => `<li class="cardItem"><a href="javascript:void(0);" data-src="detail.php?card_no=${no}${variant ? `&p=${variant}` : ''}" class="cardStr"><img class="lazy" src="../../images/cards/card/noimage.webp" data-src="../../images/cards/card/jp/${no}${variant}.webp" alt="${no} ${name}"></a></li>`;
const fwPage = items => `<ul>${items.map(([no, variant, name]) => fwLi(no, variant || '', name)).join('\n')}</ul>`;

test('七龍珠超：收錄彈選項取出系列代碼，推廣卡沒有代碼用 PR，稀有度取自篩選選項', async () => {
  const root = await fixture('fw-cardlist-root.html');
  assert.deepEqual(parseFwCategories(root), [
    { id: '596011', code: 'FB11', name: '補充包 BRIGHTNESS OF HOPE' },
    { id: '596201', code: 'SB01', name: 'MANGA BOOSTER 01' },
    { id: '596108', code: 'FS08', name: '起始牌組 -達爾(迷你) 超級賽亞人3-' },
    { id: '596901', code: 'PR', name: '推廣卡' }
  ]);
  assert.deepEqual(parseFwRarities(root), ['L', 'C', 'PR']);
});

test('七龍珠超：卡表頁解出卡號、版本、繁中名稱與絕對圖片網址（領袖卡取正面）', async () => {
  const cards = parseFwCards(await fixture('fw-cardlist-fb11.html'));
  assert.deepEqual(cards.map(c => [c.cardNo, c.variant, c.name]), [['FB11-001', '', '孫悟空'], ['FB11-001', '_p1', '孫悟空'], ['FB11-002', '', '賽亞超人'], ['FB09-071', '', '神龍の"オマケ"']]);
  assert.equal(cards[1].image, 'https://www.dbs-cardgame.com/fw/images/cards/card/jp/FB11-001_f_p1.webp');
  assert.deepEqual(parseFwCards('<li class="cardItem"><a data-src="detail.php?card_no=FB11-003&amp;p=_p2"><img data-src="../../images/cards/card/jp/FB11-003_p2.webp" alt="FB11-003 A"></a></li>').map(c => [c.cardNo, c.variant]), [['FB11-003', '_p2']]);
});

const fwSources = () => ({
  categories: [{ id: '1', code: 'FB01', name: '補充包 覺醒的心跳' }, { id: '2', code: 'SB01', name: 'MANGA BOOSTER 01' }, { id: '9', code: 'PR', name: '推廣卡' }],
  jaCategories: [{ id: '5', code: 'FB01', name: 'ブースターパック　覚醒の鼓動' }],
  categoryCards: new Map([
    ['1', parseFwCards(fwPage([['FB01-001', '', '孫悟空'], ['FB01-001', '_p1', '孫悟空']]))],
    ['2', parseFwCards(fwPage([['FB01-005', '', '龜仙人'], ['E-42', '', '能量標記'], ['E01-01', '', '能量標記']]))],
    ['9', parseFwCards(fwPage([['FP-001', '', '孫悟空'], ['FB01-005', '_p1', '龜仙人']]))]
  ]),
  rarityByKey: new Map([['FB01-001', 'L'], ['FB01-001_p1', 'SCR'], ['FB01-005', 'C'], ['FB01-005_p1', 'PR'], ['FP-001', 'PR']]),
  jaNameByNo: new Map([['FB01-001', '孫悟空'], ['FB01-005', '亀仙人'], ['FP-001', '孫悟空']])
});

test('七龍珠超：平行版和航海王一樣各自一張卡（-p1），canonical 指回基本卡；版本掛在列出它的收錄彈', () => {
  const { series, cards, printings } = fwCatalogRows(fwSources());
  assert.deepEqual(series.map(s => [s.id, s.official_code, s.name_ja]), [['dragonball-fw-fb01', 'FB01', 'ブースターパック　覚醒の鼓動'], ['dragonball-fw-sb01', 'SB01', null], ['dragonball-fw-pr', 'PR', null]]);
  assert.ok(series.every(s => s.game_id === 'dragonball-fw' && s.region === 'TW' && s.source === 'dbs-fw-official'));
  assert.deepEqual(cards.map(c => [c.id, c.series_id, c.rarity, c.name_ja]), [
    ['dragonball-fw-fb01-001', 'dragonball-fw-fb01', 'L', '孫悟空'],
    ['dragonball-fw-fb01-001-p1', 'dragonball-fw-fb01', 'SCR', '孫悟空'],
    ['dragonball-fw-fb01-005', 'dragonball-fw-fb01', 'C', '亀仙人'],
    ['dragonball-fw-e-42', 'dragonball-fw-sb01', '能量標記', null],
    ['dragonball-fw-e01-01', 'dragonball-fw-sb01', '能量標記', null],
    ['dragonball-fw-fp-001', 'dragonball-fw-pr', 'PR', '孫悟空'],
    ['dragonball-fw-fb01-005-p1', 'dragonball-fw-fb01', 'PR', '亀仙人']
  ]);
  assert.equal(cards.find(c => c.id === 'dragonball-fw-fb01-001-p1').canonical_id, 'dragonball-fw-fb01-001');
  const keys = printings.map(p => [p.card_id, p.region, p.language, p.local_set_code, p.local_card_number].join('|'));
  assert.equal(new Set(keys).size, keys.length, '版本唯一鍵不重複');
  assert.deepEqual(printings.map(p => [p.provider_id, p.series_id, p.rarity]), [
    ['FB01-001', 'dragonball-fw-fb01', 'L'], ['FB01-001_p1', 'dragonball-fw-fb01', 'SCR'], ['FB01-005', 'dragonball-fw-sb01', 'C'], ['E-42', 'dragonball-fw-sb01', '能量標記'], ['E01-01', 'dragonball-fw-sb01', '能量標記'],
    ['FP-001', 'dragonball-fw-pr', 'PR'], ['FB01-005_p1', 'dragonball-fw-pr', 'PR']
  ]);
  const promoVariant = printings.find(p => p.provider_id === 'FB01-005_p1');
  assert.equal(promoVariant.card_id, 'dragonball-fw-fb01-005-p1');
  assert.equal(promoVariant.local_set_code, 'PR');
  assert.equal(promoVariant.source_url, 'https://www.dbs-cardgame.com/fw/asia-tc/cardlist/detail.php?card_no=FB01-005&p=_p1');
  assert.equal(promoVariant.image_url, 'https://www.dbs-cardgame.com/fw/images/cards/card/jp/FB01-005_p1.webp');
  assert.equal(promoVariant.region, 'TW');
  assert.equal(promoVariant.image_rehost_required, false);
});

const fwProducts = `<ul class="prpductList"><li class="prpductListItem cardCol"><a href="https://www.dbs-cardgame.com/fw/asia-tc/products/01_422.html" class="cardLink"><div class="cardThumb"><img class="lazy" src="/fw/images/products/item/noimage2.webp" data-src="/fw/bccard/asia-tc/news/2026/07/13/x/FB11_jp.png" alt=""></div><div class="cardDetail"><h3 class="cardText">補充包 BRIGHTNESS OF HOPE [FB11]</h3><div class="cardInfo"><dl class="cardInfoBox"><dt class="cardInfoTit">發售日期</dt><dd class="cardInfoTxt">2026.9.12</dd></dl></div></div></a></li>
<li class="prpductListItem cardCol"><a href="#" class="cardLink"><div class="cardThumb"><img class="lazy" data-src="/fw/x/sleeve.png" alt=""></div><div class="cardDetail"><h3 class="cardText">官方卡套01</h3><div class="cardInfo"><dl class="cardInfoBox"><dt class="cardInfoTit">發售日期</dt><dd class="cardInfoTxt">2024.02.16</dd></dl></div></div></a></li></ul>`;

test('七龍珠超：商品頁只取帶系列代碼的商品，補發售日與包裝圖', () => {
  assert.deepEqual(parseFwProducts(fwProducts), [{ code: 'FB11', name: '補充包 BRIGHTNESS OF HOPE [FB11]', releaseDate: '2026-09-12', image: 'https://www.dbs-cardgame.com/fw/bccard/asia-tc/news/2026/07/13/x/FB11_jp.png' }]);
});

function fwFetch({ emptyCategory = null, energy = false, enTooMany = false, twTooMany = null } = {}) {
  const seen = [];
  const fetchText = async url => {
    seen.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith('/products/')) return u.searchParams.get('page') === '1' ? fwProducts : '<ul class="prpductList"></ul>';
    if (!u.searchParams.has('category[0]') && !u.searchParams.has('rarity[0]')) return fixture('fw-cardlist-root.html');
    if (twTooMany && u.pathname.includes('/fw/asia-tc/') && u.searchParams.get('rarity[0]') === twTooMany) {
      const id = u.searchParams.get('category[0]');
      if (!id) return '<p>檢索結果過多。 請重新調整檢索項目。</p>';
      return fwPage([[`FB11-${id.slice(-3)}`, '', '孫悟空']]);
    }
    if (enTooMany && u.pathname.includes('/fw/en/')) {
      const id = u.searchParams.get('category[0]');
      if (!id) return '<p>Too many search results. Please adjust the search items.</p>';
      return fwPage(u.searchParams.has('rarity[0]') ? [[`FB11-${id.slice(-3)}`, '_p2', 'Son Goku']] : [[`FB11-${id.slice(-3)}`, '', 'Son Goku'], [`FB11-${id.slice(-3)}`, '_p2', 'Son Goku']]);
    }
    if (u.searchParams.has('category[0]')) {
      const id = u.searchParams.get('category[0]'), jp = u.pathname.includes('/fw/jp/');
      return id === emptyCategory ? '<ul></ul>' : fwPage([[`FB11-${id.slice(-3)}`, '', jp ? '日文類別名' : '孫悟空'], ...(energy && id.endsWith('901') ? [['E-42', '', jp ? 'エナジーマーカー' : '能量標記']] : [])]);
    }
    return fwPage(u.searchParams.get('rarity[0]') === 'L' ? ['011', '201', '108', '901'].map(n => ['FB11-' + n, '', '孫悟空']) : [['FB11-011', '_p1', '孫悟空']]);
  };
  return { fetchText, seen };
}

test('七龍珠超同步：只新增資料庫沒有的列，紀錄為 dbs-fw-official，請求只打官方卡表', async () => {
  const { fetchText, seen } = fwFetch();
  const { db, posts, runs } = mockDb({ '/tcg_series': [{ id: 'dragonball-fw-fb11' }], '/tcg_cards': [], '/tcg_printings': [] });
  const stats = await syncDragonballFw(db, { fetchText, delay: 0 });
  assert.deepEqual(posts.map(p => p.path.split('?')[0]), ['/tcg_series', '/tcg_cards', '/tcg_printings']);
  assert.ok(!posts[0].rows.some(r => r.id === 'dragonball-fw-fb11'), '已存在的系列不再寫入');
  assert.ok(posts.every(p => p.prefer.includes('resolution=ignore-duplicates')));
  assert.equal(runs[0].body[0].provider, 'dbs-fw-official');
  assert.equal(runs.at(-1).body.status, 'completed');
  assert.equal(stats.metadata.cards, 4);
  assert.equal(stats.metadata.officialCount, 4);
  assert.ok(seen.every(url => /^https:\/\/www\.dbs-cardgame\.com\/fw\/(asia-tc|jp|en)\/cardlist\/|^https:\/\/www\.dbs-cardgame\.com\/fw\/asia-tc\/products\//.test(url)));
  assert.equal(seen.length, 1 + 1 + 4 + 3 * 2 + 4 + 2 + 1 + 4 + 3, '根頁、日文根頁、4 個收錄彈、3 個稀有度各查中日文、4 個日文收錄彈、商品頁 2 頁（第 2 頁沒有新商品就停）、英文根頁、4 個英文收錄彈與 3 個英文稀有度頁');
  const en = posts[2].rows.filter(p => p.region === 'US');
  assert.equal(en.length, 4, '英文版本掛在既有的卡上');
  assert.ok(en.every(p => p.language === 'en-US' && p.provider_id.startsWith('en:') && p.rarity));
  assert.equal(stats.metadata.enPrintings, 4);
});

test('七龍珠超同步：某個收錄彈解析不到卡時停止並記為失敗，不寫入', async () => {
  const { fetchText } = fwFetch({ emptyCategory: '596201' });
  const { db, posts, runs } = mockDb({});
  await assert.rejects(syncDragonballFw(db, { fetchText, delay: 0 }), /FW_CATEGORY_EMPTY:596201/);
  assert.equal(posts.length, 0);
  assert.equal(runs.at(-1).body.status, 'failed');
});

test('七龍珠超：沒有稀有度的卡（能量標記）用日文收錄彈卡表補日文名，稀有度頁已有的日文名不被覆蓋；日文收錄彈依系列代碼對應', async () => {
  const { fetchText, seen } = fwFetch({ energy: true });
  const rows = await collectDragonballFw({ fetchText, delay: 0 });
  const energy = rows.cards.find(c => c.official_card_number === 'E-42');
  assert.deepEqual([energy.rarity, energy.name_ja, energy.aliases, energy.search_text], ['能量標記', 'エナジーマーカー', ['能量標記', 'エナジーマーカー'], '能量標記 エナジーマーカー E-42']);
  assert.equal(rows.cards.find(c => c.official_card_number === 'FB11-011').name_ja, '孫悟空', '稀有度頁的日文名優先');
  assert.equal(rows.missingJa, 0);
  assert.ok(seen.some(url => url.includes('/fw/jp/cardlist/?search=true&category%5B0%5D=596901')));
});

test('七龍珠超：英文稀有度頁回「結果太多」時改用稀有度＋收錄彈查，英文獨有卡拿到官方稀有度並補到資料庫的空白', async () => {
  const { fetchText, seen } = fwFetch({ enTooMany: true });
  const rows = await collectDragonballFw({ fetchText, delay: 0 });
  const enOnly = rows.en.cards.find(c => c.id === 'dragonball-fw-fb11-201-p2');
  assert.ok(enOnly?.rarity, '英文獨有卡有稀有度');
  assert.ok(seen.some(url => url.includes('/fw/en/cardlist/?search=true&rarity%5B0%5D=') && url.includes('&category%5B0%5D=')));
  const { cardPatches } = fwFillPatches(rows, [], [
    { id: 'dragonball-fw-fb11-201-p2', name_ja: 'x', name_en: 'Son Goku', rarity: null },
    { id: 'dragonball-fw-fb11-108-p2', name_ja: 'x', name_en: 'Son Goku', rarity: 'SR' }
  ]);
  assert.deepEqual(cardPatches, [{ id: 'dragonball-fw-fb11-201-p2', guard: 'rarity=is.null', body: { rarity: enOnly.rarity } }]);
});

const fwStoredRows = rows => ({ series: rows.series, cards: rows.cards });

test('七龍珠超補空白：只補目前是 null 的系列發售日／包裝圖與卡片日文名，已有的值一律不動', () => {
  const rows = fwCatalogRows({ ...fwSources(), products: [{ code: 'FB01', releaseDate: '2024-11-22', image: 'https://img/fb01.png' }, { code: 'SB01', releaseDate: '2025-01-01', image: 'https://img/sb01.png' }] });
  const { seriesPatches, cardPatches } = fwFillPatches(fwStoredRows(rows), [
    { id: 'dragonball-fw-fb01', release_date: null, image_url: null, image_kind: null },
    { id: 'dragonball-fw-sb01', release_date: '2025-02-02', image_url: null, image_kind: null },
    { id: 'dragonball-fw-pr', release_date: null, image_url: 'https://manual/pr.png', image_kind: 'series-logo' },
    { id: 'dragonball-fw-gone', release_date: null, image_url: null }
  ], [
    { id: 'dragonball-fw-fb01-001', name_ja: null, aliases: ['孫悟空', '悟空'], search_text: '孫悟空 FB01-001' },
    { id: 'dragonball-fw-fb01-005', name_ja: '手動日文名', aliases: [], search_text: '' },
    { id: 'dragonball-fw-e-42', name_ja: null, aliases: [], search_text: '' },
    { id: 'dragonball-fw-fp-001', name_ja: null, aliases: ['孫悟空'], search_text: '手動整理的搜尋字 孫悟空' }
  ]);
  assert.deepEqual(seriesPatches, [
    { id: 'dragonball-fw-fb01', guard: 'release_date=is.null', body: { release_date: '2024-11-22' } },
    { id: 'dragonball-fw-fb01', guard: 'image_url=is.null', body: { image_url: 'https://img/fb01.png', image_kind: 'series-logo' } },
    { id: 'dragonball-fw-sb01', guard: 'image_url=is.null', body: { image_url: 'https://img/sb01.png', image_kind: 'series-logo' } }
  ]);
  assert.deepEqual(cardPatches.map(p => [p.id, p.guard, p.body]), [
    ['dragonball-fw-fb01-001', 'name_ja=is.null', { name_ja: '孫悟空', aliases: ['孫悟空', '悟空'], search_text: '孫悟空 孫悟空 FB01-001' }],
    ['dragonball-fw-fp-001', 'name_ja=is.null', { name_ja: '孫悟空', aliases: ['孫悟空'], search_text: '手動整理的搜尋字 孫悟空' }]
  ], '手動日文名不覆蓋；官方沒有日文名的卡不動；搜尋字已有日文名就不重複');
});

test('七龍珠超同步：補空白以 PATCH 寫入並帶 is.null 條件，數量記在執行紀錄；沒有可補的就不送 PATCH', async () => {
  const { fetchText } = fwFetch({ energy: true });
  const stored = { '/tcg_series': [{ id: 'dragonball-fw-fb11', release_date: null, image_url: null, image_kind: null }], '/tcg_cards': [{ id: 'dragonball-fw-e-42', name_ja: null, aliases: ['能量標記'], search_text: '能量標記 E-42' }], '/tcg_printings': [] };
  const first = mockDb(stored);
  const stats = await syncDragonballFw(first.db, { fetchText, delay: 0 });
  assert.deepEqual(first.patches.map(p => [p.path, p.body]), [
    ['/tcg_series?id=eq.dragonball-fw-fb11&release_date=is.null', { release_date: '2026-09-12' }],
    ['/tcg_series?id=eq.dragonball-fw-fb11&image_url=is.null', { image_url: 'https://www.dbs-cardgame.com/fw/bccard/asia-tc/news/2026/07/13/x/FB11_jp.png', image_kind: 'series-logo' }],
    ['/tcg_cards?id=eq.dragonball-fw-e-42&name_en=is.null', { name_en: '能量標記' }],
    ['/tcg_cards?id=eq.dragonball-fw-e-42&name_ja=is.null', { name_ja: 'エナジーマーカー', aliases: ['能量標記', 'エナジーマーカー'], search_text: '能量標記 エナジーマーカー E-42' }]
  ]);
  assert.deepEqual([stats.metadata.filledSeries, stats.metadata.filledNames], [2, 2]);
  const second = mockDb({ '/tcg_series': [{ id: 'dragonball-fw-fb11', release_date: '2026-01-01', image_url: 'https://manual', image_kind: 'series-logo' }], '/tcg_cards': [{ id: 'dragonball-fw-e-42', name_ja: 'x', name_en: 'y' }], '/tcg_printings': [] });
  const again = await syncDragonballFw(second.db, { fetchText: fwFetch({ energy: true }).fetchText, delay: 0 });
  assert.equal(second.patches.length, 0);
  assert.deepEqual([again.metadata.filledSeries, again.metadata.filledNames], [0, 0]);
});

test('七龍珠超英文版：既有的卡沿用繁中稀有度；英文獨有的卡另建，名字沿用基本卡、稀有度取英文稀有度頁；活動包歸推廣卡', () => {
  const card = (cardNo, variant = '') => ({ cardNo, variant, name: 'Son Goku', image: `https://www.dbs-cardgame.com/fw/images/cards/card/en/${cardNo}_f${variant}.webp` });
  const tw = new Map([['dragonball-fw-fb11-001', { id: 'dragonball-fw-fb11-001', rarity: 'L', name_zh: '孫悟空', name_ja: '孫悟空' }]]);
  const { printings, enNameById, cards } = fwEnglishRows([
    { category: { id: '583011', code: 'FB11' }, cards: [card('FB11-001'), card('FB11-001', '_p1')] },
    { category: { id: '583904', code: 'PR' }, cards: [card('FB11-001', '_p1'), card('FP-007')] }
  ], tw, new Set(['FB11', 'PR']), new Map([['FB11-001_p1', 'SCR'], ['FP-007', 'PR']]));
  assert.deepEqual(printings.map(p => [p.card_id, p.series_id, p.rarity, p.provider_id, p.region]), [
    ['dragonball-fw-fb11-001', 'dragonball-fw-fb11', 'L', 'en:FB11:FB11-001', 'US'],
    ['dragonball-fw-fb11-001-p1', 'dragonball-fw-fb11', 'SCR', 'en:FB11:FB11-001_p1', 'US'],
    ['dragonball-fw-fb11-001-p1', 'dragonball-fw-pr', 'SCR', 'en:PR:FB11-001_p1', 'US'],
    ['dragonball-fw-fp-007', 'dragonball-fw-pr', 'PR', 'en:PR:FP-007', 'US']
  ]);
  assert.deepEqual(cards.map(c => [c.id, c.canonical_id, c.series_id, c.rarity, c.name_zh, c.name_en, c.provider_id]), [
    ['dragonball-fw-fb11-001-p1', 'dragonball-fw-fb11-001', 'dragonball-fw-fb11', 'SCR', '孫悟空', 'Son Goku', 'en:FB11-001_p1'],
    ['dragonball-fw-fp-007', 'dragonball-fw-fp-007', 'dragonball-fw-pr', 'PR', null, 'Son Goku', 'en:FP-007']
  ]);
  assert.equal(printings[1].source_url, 'https://www.dbs-cardgame.com/fw/en/cardlist/detail.php?card_no=FB11-001&p=_p1');
  assert.equal(enNameById.get('dragonball-fw-fb11-001'), 'Son Goku');
});

test('weissEnglishRows：英文版獨有的宣傳卡系列（AOT/BRO2022）補一筆英文版系列，卡片不指向不存在的系列', () => {
  const aot = WEISS_TITLES.find(t => t.key === 'attack-on-titan');
  const out = weissEnglishRows([{ expansion: { id: '501', name: 'Bushiroad Promo 2022' }, cards: [{ cardNo: 'AOT/BRO2022-01', name: 'Eren', rarity: 'PR', image: 'https://en.ws-tcg.com/x.png' }] }], [], aot);
  assert.equal(out.cards.length, 1);
  assert.equal(out.cards[0].series_id, 'weiss-attack-on-titan-bro2022');
  assert.equal(out.series.length, 1);
  assert.equal(out.series[0].id, 'weiss-attack-on-titan-bro2022');
  assert.equal(out.series[0].region, 'US');
  assert.equal(out.series[0].name_en, 'Bushiroad Promo 2022');
  assert.equal(out.series[0].provider_id, 'en:501:AOT/BRO2022');
  // 有日版對應的卡不另建系列
  const jp = weissEnglishRows([{ expansion: { id: '239' }, cards: [{ cardNo: 'SFN/S108-E001', name: 'Frieren', rarity: 'RR', image: 'https://en.ws-tcg.com/y.png' }] }], [{ id: 'weiss-1', official_card_number: 'SFN/S108-001', series_id: 'weiss-frieren-s108' }]);
  assert.equal(jp.series.length, 0);
});

test('七龍珠超：繁中稀有度頁回「檢索結果過多」時改用稀有度＋收錄彈查，不再整批失敗', async () => {
  const tooMany = 'C';
  const { fetchText, seen } = fwFetch({ twTooMany: tooMany });
  const rows = await collectDragonballFw({ fetchText, delay: 0 });
  assert.ok(rows.cards.length > 0);
  assert.ok(seen.some(url => url.includes(`/fw/asia-tc/cardlist/?search=true&rarity%5B0%5D=${encodeURIComponent(tooMany)}&category%5B0%5D=`)));
  assert.ok(rows.printings.some(p => p.rarity === tooMany), '分收錄彈查回來的卡拿到該稀有度');
});

test('七龍珠超：英文版先歸推廣卡（en:PR:）、繁中補上收錄彈後改掛新系列，不重複新增撞唯一鍵', () => {
  const en = [
    { provider_id: 'en:FB12:FB12-001', series_id: 'dragonball-fw-fb12' },
    { provider_id: 'en:FB12:FB12-002', series_id: 'dragonball-fw-fb12' },
    { provider_id: 'en:PR:FP-001', series_id: 'dragonball-fw-pr' },
    { provider_id: 'en:FB11:FB11-001', series_id: 'dragonball-fw-fb11' }
  ];
  const moves = fwPromoMoves(en, ['en:PR:FB12-001', 'en:PR:FP-001', 'en:FB11:FB11-001', 'en:PR:FB11-001']);
  assert.deepEqual(moves, [{ provider_id: 'en:PR:FB12-001', guard: 'provider_id=eq.en%3APR%3AFB12-001', body: { provider_id: 'en:FB12:FB12-001', series_id: 'dragonball-fw-fb12' } }],
    '只搬舊的 en:PR: 列；新的已存在、本來就是推廣卡、沒有舊列的都不動');
});

// 依序回應 fetch（最後一個一直沿用），並把等待換成立即執行、記下毫秒數。
function stubFetch(t, ...replies) {
  const urls = [], waits = [], signals = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => { urls.push(url); signals.push(options.signal); return replies[Math.min(urls.length, replies.length) - 1](); });
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => { waits.push(ms); setImmediate(fn); });
  return { urls, waits, signals };
}
const dropped = (message, code) => new TypeError(message, { cause: Object.assign(new Error(code), { code }) });
const refuse = () => { throw dropped('fetch failed', 'ECONNRESET'); };
const cutBody = () => new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('<ul>')); controller.error(dropped('terminated', 'UND_ERR_SOCKET')); } }));
const connectTimeout = () => { throw dropped('fetch failed', 'UND_ERR_CONNECT_TIMEOUT'); };
const socketClosed = () => { throw dropped('fetch failed', 'UND_ERR_SOCKET'); };
const allIpsFailed = () => { throw new TypeError('fetch failed', { cause: new AggregateError([Object.assign(new Error('connect ETIMEDOUT 192.0.2.1:443'), { code: 'ETIMEDOUT' }), new Error('other')]) }); };
const timedOut = () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); };
const PAGE = 'https://www.dbs-cardgame.com/fw/asia-tc/cardlist/?search=true&category%5B0%5D=596201';

test('官網連線：連不上、讀到一半斷線、逾時都會重試，間隔遞增，成功就回完整內容', async t => {
  for (const [name, fail] of Object.entries({ refuse, connectTimeout, socketClosed, allIpsFailed, cutBody, timedOut })) await t.test(name, async t => {
    const { urls, waits } = stubFetch(t, fail, fail, () => new Response('<ul>ok</ul>'));
    assert.equal(await officialText(PAGE), '<ul>ok</ul>');
    assert.deepEqual(urls, [PAGE, PAGE, PAGE]);
    assert.deepEqual(waits, [10000, 20000]);
  });
});

test('官網連線：重試用完後，工作的錯誤訊息（300 字內）與執行紀錄都有原因、次數與網址，不寫入資料', async t => {
  const { urls } = stubFetch(t, refuse);
  const { db, posts, runs } = mockDb({});
  const error = await syncDragonballFw(db, { delay: 0 }).then(() => null, error => error);
  const root = 'https://www.dbs-cardgame.com/fw/asia-tc/cardlist/?search=true';
  assert.equal(urls.length, 3);
  assert.equal(catalogSyncStatus({ dragonballFw: { error: error.message } }).error, `dragonballFw: ECONNRESET (tried 3) ${root}: ECONNRESET`);
  assert.ok(runs.at(-1).body.error.includes(`ECONNRESET (tried 3) ${root}`));
  assert.equal(posts.length, 0);
});

test('官網連線：重試用完後，各種斷線的訊息都寫得出底層原因', async t => {
  for (const [reason, fail] of Object.entries({ UND_ERR_CONNECT_TIMEOUT: connectTimeout, UND_ERR_SOCKET: cutBody, TimeoutError: timedOut, ETIMEDOUT: allIpsFailed })) await t.test(reason, async t => {
    const { urls } = stubFetch(t, fail);
    await assert.rejects(officialText(PAGE), error => error.message.startsWith(`${reason} (tried 3) ${PAGE}: `));
    assert.equal(urls.length, 3);
  });
});

test('官網連線：JSON 路徑同一頁先 503 再讀到一半斷線，合計三次內成功；每次重試都用新的逾時', async t => {
  const { waits, signals } = stubFetch(t, () => new Response('', { status: 503 }), cutBody, () => Response.json({ series: [] }), () => Response.json({ items: [], count: 0 }));
  await syncHaikyuu(mockDb({}).db, { delay: 0 });
  assert.deepEqual(waits, [1500, 20000, 0]);
  assert.equal(new Set(signals).size, 4);
});

test('官網連線：404 與格式錯誤不重試，503 照舊重試', async t => {
  await t.test('404', async t => {
    const { urls } = stubFetch(t, () => new Response('', { status: 404 }));
    await assert.rejects(officialText(PAGE), { message: `www.dbs-cardgame.com_404 (tried 1) ${PAGE}` });
    assert.equal(urls.length, 1);
  });
  await t.test('JSON 格式錯誤', async t => {
    const { urls } = stubFetch(t, () => new Response('<html>'));
    await assert.rejects(syncHaikyuu(mockDb({}).db, { delay: 0 }), /^Error: SyntaxError \(tried 1\) https:\/\/www\.takaratomy\.co\.jp\/.*master\.php/);
    assert.equal(urls.length, 1);
  });
  await t.test('503', async t => {
    const { waits } = stubFetch(t, () => new Response('', { status: 503 }), () => new Response('ok'));
    assert.equal(await officialText(PAGE), 'ok');
    assert.deepEqual(waits, [1500]);
  });
});
