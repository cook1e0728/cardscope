import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { readLocale } from '../scripts/i18n-keys.mjs';

const root = new URL('..', import.meta.url);
const [html, v2, archive, i18nSrc, marketEventsSrc, priceMoversSrc, uiSrc] = await Promise.all([
  'index.html', 'look-v2.css', 'look-archive.css', 'i18n.js', 'market-events.js', 'price-movers.js', 'ui-enhancements.js'
].map(file => readFile(new URL(file, root), 'utf8')));

const i18nModule = { exports: {} };
vm.runInNewContext(i18nSrc, { module: i18nModule });
const i18nApi = i18nModule.exports;
const dicts = Object.fromEntries(await Promise.all(['zh-TW', 'en', 'ja', 'ko', 'zh-CN'].map(async lang => [lang, await readLocale(lang)])));
const translator = lang => i18nApi.create({ lang, dict: dicts[lang] }).t;

test('#7 首頁搜尋按鈕改用單一整句翻譯鍵，各語系不再拼接成生硬詞彙', () => {
  assert.match(html, /<button type="submit" id="heroGo"><span class="m-only" data-i18n>搜尋<\/span><span class="m-hide" data-i18n>搜尋卡片<\/span><\/button>/);
  assert.match(archive, /\.m-only\{\s*display:none;\s*\}/);
  assert.match(archive, /@media \(max-width:760px\)\{[\s\S]*\.m-hide\{\s*display:none!important;\s*\}[\s\S]*\.m-only\{\s*display:inline;\s*\}/);
  assert.equal(dicts.en['搜尋卡片'], 'Search cards');
  assert.equal(dicts.ja['搜尋卡片'], 'カード検索');
  assert.equal(dicts.ko['搜尋卡片'], '카드 검색');
  assert.equal(dicts['zh-CN']['搜尋卡片'], '搜索卡片');
  assert.equal(dicts['zh-TW']['搜尋卡片'], '搜尋卡片');
});

test('#1/#2/#3/#6/#9 CSS 切字、溢出與對齊保護規則就位且不改全局斷點與圓角', () => {
  // #1 日韓英手機頂欄下拉依內容貼齊寬度
  assert.match(v2, /html\.look-clean:is\(\[lang\^="en"\],\[lang\^="ja"\],\[lang\^="ko"\]\) body\[data-view\] #mobileHeaderScope :is\(#mobileGameSelect,#mobileRegionSelect\)\{width:auto;max-width:min\(11em,44vw\);field-sizing:content\}/);
  // #2 英文手機卡片頁縮減按鈕與計數器內距，保留操作列與正文對齊
  assert.doesNotMatch(v2, /html\.look-clean body\[data-view\] #modal \.detail-bar\{padding:6px 8px\}/);
  assert.match(archive, /:lang\(en\) body\[data-view\] \.detail-bar button:is\(\.detail-jump,\.detail-share,\[data-detail-share\]\):not\(#_#_\)\{padding-inline:3px\}/);
  assert.match(v2, /html\.look-clean body\[data-view\] #modal \.detail-bar \.detail-pos\{min-width:0;padding:0 4px\}/);
  // #3 手機首頁熱搜詞允許換行，不硬切溢出
  assert.match(archive, /body\[data-view="landing"\] \.home-examples\{\s*display:flex;\s*flex-wrap:wrap;[\s\S]*overflow:visible;/);
  assert.match(archive, /body\[data-view="landing"\] \.home-examples-list\{\s*display:flex;\s*flex-wrap:wrap;[\s\S]*overflow:visible;/);
  // #6 搜尋結果卡片遊戲標籤不再被版本晶片壓縮截斷
  assert.match(v2, /body\[data-view\] \.cards \.card \.card-ctx \.card-game>\.ip-badge\{flex:0 0 auto;max-width:68%;min-width:0\}/);
  assert.match(v2, /body\[data-view\] \.cards \.card \.card-ctx \.card-game>\.card-versions\{flex:1 1 0;min-width:0;flex-wrap:nowrap\}/);
  // #9 關於頁 IP 收錄狀態卡 header 固定直向堆疊對齊狀態徽章
  assert.match(v2, /body\[data-view="about"\] \.coverage-status-card\{align-content:start\}/);
  assert.match(v2, /body\[data-view="about"\] \.coverage-status-card header\{display:flex;flex-direction:column;justify-content:flex-start;align-items:flex-start;gap:6px\}/);
});

test('#4 關於頁總數膠囊、摘要卡、#coverageStatus 與 .brand-showcase 在四語皆無繁中殘留', () => {
  const sumStart = html.indexOf('function verifiedCatalogCardTotal(');
  const sumEnd = html.indexOf('\nasync function init(', sumStart);
  const sumSrc = html.slice(sumStart, sumEnd);

  for (const lang of ['en', 'ja', 'ko', 'zh-CN']) {
    const t = translator(lang);
    const ctx = vm.createContext({ t });
    vm.runInContext(sumSrc, ctx);
    ctx.input = {
      catalog: { cards: Array.from({ length: 10 }, () => ({})) },
      catalogState: 'ready',
      coverage: { source: 'supabase-current-rows', sample: false, totalCards: 103677, updatedAt: '2026-12-24', metricStatus: { cards: 'complete' } },
      coverageState: 'ready',
      productsState: 'ready',
      productsCount: 120
    };
    const summary = vm.runInContext('catalogStatusSummary(input)', ctx);
    assert.doesNotMatch(summary.betaStatus, /已收錄|張/);
    assert.doesNotMatch(summary.sourceLabel, /目前收錄/);
    assert.doesNotMatch(summary.betaCoverage, /持續補齊中|目前已收錄/);

    const nodes = { coverageStatusGrid: {}, coverageStatusSource: {}, coverageStatusIntro: {}, coverageStatusNote: {} };
    const covCtx = vm.createContext({ t, document: { getElementById: id => nodes[id] || null } });
    for (const prefix of ['const labels=', 'const escapeValue=', 'const read=', 'const number=', 'const first=', 'const metric=', 'const baselineDetails=', 'const count=', 'const gap=', 'const render=']) {
      let def;
      if (prefix === 'const metric=') {
        const s = html.indexOf('  const metric=');
        const e = html.indexOf('\n  const baselineDetails=', s);
        def = html.slice(s, e).trim();
      } else {
        def = html.split('\n').find(line => line.trim().startsWith(prefix));
      }
      vm.runInContext(def, covCtx);
    }
    covCtx.payload = { data: { source: 'supabase-current-rows', updatedAt: '2026-12-24', games: { pokemon: { cards: 64095, chineseNames: 60000, rarities: 62000, displayableImages: 63000 } } } };
    vm.runInContext('render(payload)', covCtx);
    const joined = `${nodes.coverageStatusIntro.textContent}\n${nodes.coverageStatusGrid.innerHTML}\n${nodes.coverageStatusNote.textContent}`;
    const leakedList = lang === 'zh-CN'
      ? ['目前觀測', '寶可夢', '遊戲王', '黑白雙翼', '可顯示圖片', '欄位', '張']
      : ['目前觀測', '完整分母未核定', '寶可夢', '航海王', '遊戲王', '黑白雙翼', '排球少年', '可顯示圖片', '缺口'];
    for (const leaked of leakedList) {
      assert.doesNotMatch(joined, new RegExp(leaked), `${lang} 關於頁殘留繁中：${leaked}`);
    }
    // .brand-showcase 靜態鍵在四語皆有翻譯（簡中除外仍為有效字串）
    assert.ok(dicts[lang]['你的卡牌宇宙，一眼找到']);
    if (lang !== 'zh-CN') assert.notEqual(dicts[lang]['你的卡牌宇宙，一眼找到'], '你的卡牌宇宙，一眼找到');
  }
});

test('#5 行情頁卡牌時事、歐美參考價警語、卡片頁平台參考價與混算說明在四語正確翻譯', () => {
  const noteKey = '這是歐洲平台的參考價，不是成交價或台灣行情；新台幣以今日匯率換算，未含運費與關稅，也不是買賣建議。';
  const warnKey = '不同價格性質不混算中位價；目前沒有可靠成交來源時，不顯示成交價或交易量。';
  const newsNoteKey = '發售日與官方消息，不代表會影響價格。';

  for (const lang of ['en', 'ja', 'ko', 'zh-CN']) {
    const t = translator(lang);
    assert.notEqual(t(noteKey), noteKey, `${lang} 歐美參考價警語未翻譯`);
    assert.notEqual(t(warnKey), warnKey, `${lang} 混算說明未翻譯`);
    assert.notEqual(t(newsNoteKey), newsNoteKey, `${lang} 卡牌時事副標未翻譯`);
    assert.notEqual(t('平台參考價'), '平台參考價', `${lang} 平台參考價未翻譯`);

    // market-events.js 來源名稱與新系列發售標題翻譯
    const meSandbox = { window: {}, I18N: { t } };
    vm.runInNewContext(marketEventsSrc, meSandbox);
    assert.notEqual(meSandbox.window.MarketEvents.sourceLabel('YGOPRODeck 資料庫'), 'YGOPRODeck 資料庫');
    assert.notEqual(meSandbox.window.MarketEvents.sourceLabel('航海王卡牌亞洲英文官網'), '航海王卡牌亞洲英文官網');
    assert.notEqual(meSandbox.window.MarketEvents.sourceLabel('航海王卡牌繁中官網'), '航海王卡牌繁中官網');
    const title = meSandbox.window.MarketEvents.cleanTitle('美版 新系列發售：Immortal Phoenix');
    assert.ok(title.includes('Immortal Phoenix'));
    assert.doesNotMatch(title, /新系列發售/);

    // price-movers.js info() 翻譯 meta.note
    let capturedBody = '';
    const pmSandbox = {
      window: {
        infoTip: (_label, body) => { capturedBody = body; return body; },
        document: { getElementById: () => null, querySelectorAll: () => [] }
      },
      I18N: { t, money: v => String(v) },
      fetch: () => Promise.resolve({ ok: false })
    };
    vm.runInNewContext(priceMoversSrc, pmSandbox);
    pmSandbox.window.priceMoversShared.info(
      [{ from: { date: '2026-12-01' }, to: { date: '2026-12-15' }, changePercent: 12 }],
      [],
      { windowDays: 14, minAmount: 5, note: noteKey }
    );
    assert.doesNotMatch(capturedBody, /台灣行情|新台幣以今日匯率/, `${lang} 漲跌榜 info() 殘留繁中警語`);
  }

  // ui-enhancements.js versionPriceTable 翻譯平台參考價（非繁中）
  const vptStart = uiSrc.indexOf('function versionPriceTable(');
  const vptEnd = uiSrc.indexOf('\n// 收錄版本列', vptStart);
  const enT = translator('en');
  const vptCtx = vm.createContext({
    t: enT,
    e: s => String(s ?? ''),
    rn: r => (r === 'JP' ? 'Japanese' : 'Traditional Chinese'),
    printingLanguage: () => 'Japanese',
    setCodeText: s => s,
    MARKET_VARIANTS: { normal: 'Normal' },
    localPrice: v => `$${v}`,
    marketDate: () => '2026/12/24',
    tipMarkup: () => ''
  });
  vm.runInContext(uiSrc.slice(vptStart, vptEnd), vptCtx);
  const tableHtml = vptCtx.versionPriceTable({
    meta: { priceTypes: { market: '平台參考價' } },
    versions: [
      { cardId: 'a', region: 'JP', localSetCode: 'M7', localCardNumber: '002', prices: [{ source: 'Cardmarket', priceType: 'market', variant: 'normal', currency: 'EUR', amount: 1.5, amountTwd: 50, observedAt: '2026-12-24', origin: 'snapshot' }] },
      { cardId: 'b', region: 'TW', localSetCode: 'M7', localCardNumber: '002', prices: [] }
    ]
  }, 'pokemon', 'a');
  assert.match(tableHtml, /Platform reference price · Normal · Daily snapshot/);
  assert.doesNotMatch(tableHtml, /平台參考價/);
});

test('補充觀察：韓文／日文空系列標題不再出現「포켓몬 카드 카드」或「ポケモンカードカード」疊字', () => {
  const line = html.split('\n').find(l => l.startsWith('function cardsHeading('));
  assert.ok(line);
  for (const [lang, expected] of [
    ['ko', '포켓몬 카드'],
    ['ja', 'ポケモンカード'],
    ['en', 'Pokémon cards'],
    ['zh-TW', '寶可夢卡片'],
    ['zh-CN', '宝可梦卡片']
  ]) {
    const ctx = vm.createContext({
      t: translator(lang),
      game: 'pokemon',
      G: () => ({ nameZh: '寶可夢' }),
      titleName: p => p.name
    });
    vm.runInContext(line, ctx);
    assert.equal(ctx.cardsHeading({ all: false, product: null }), expected, `${lang} cardsHeading`);
  }
  // 其他遊戲（例如遊戲王）不以「카드／カード」結尾，照常加後綴
  const koCtx = vm.createContext({ t: translator('ko'), game: 'yugioh', G: () => ({ nameZh: '遊戲王' }), titleName: p => p.name });
  vm.runInContext(line, koCtx);
  assert.equal(koCtx.cardsHeading({ all: false, product: null }), '유희왕 카드');
});
