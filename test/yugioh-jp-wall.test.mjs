import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { seoRequestTarget } from '../providers/http-security.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import { jpWallAsked, yugiohJpWallOn } from '../providers/yugioh-jp-wall.mjs';

// 遊戲王日版卡牆測試版：開關 YUGIOH_JP_WALL 預設關，關著時 API 與快取鍵都和以前一樣。
const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const pack = { nameJa: 'テストパック', releaseDate: '2025-01-25', codes: ['ALIN'] };
const rel = (id, card, ciid, cardNumber, rarity, extra = {}) => ({ id, cardId: `yugioh-${card}`, cid: 4000 + card, pid: '100', ciid, cardNumber, rarity, rarityVersion: null, enc: `enc${id}`, printingId: null, pack, ...extra });
const RELEASES = [
  rel(1, 1, 1, 'ALIN-JP001', 'N'), rel(2, 1, 1, 'ALIN-JP001', 'SE', { printingId: 901 }),
  rel(3, 2, 1, 'ALIN-JP002', 'UR'), rel(4, 2, 2, 'ALIN-JP002', 'QCSE'),
  rel(5, 3, 1, null, 'N')
];
const PACKS = [{ pid: '100', category: '基本ブースターパック', officialCount: 3, ...pack }, { pid: '7', nameJa: '付録カード', category: '書籍', releaseDate: '2024-01-01', codes: [], officialCount: 1 }];
// 資料庫裡的卡：密碼、美版稀有度、美版印刷都在，日版卡牆一個都不能帶出來
const cardRow = n => ({ id: `yugioh-${n}`, canonicalId: `c${n}`, nameZh: null, nameJa: `カード${n}`, nameEn: `Card ${n}`, nameKo: null });
const detail = { id: 'yugioh-1', canonicalId: 'yugioh-1', game: 'yugioh', officialCardNumber: '46986414', nameJa: 'カード1', nameEn: 'Card 1', seriesId: 'yugioh-us', rarity: 'Ultra Rare' };
const printing = (id, region, localCardNumber, rarity) => ({ id, cardId: 'yugioh-1', card_id: 'yugioh-1', region, language: region === 'JP' ? 'ja-JP' : 'en-US', localCardNumber, rarity, seriesId: region === 'US' ? 'yugioh-us' : null, imageUrl: null, metadata: {} });
const US_SERIES = { id: 'yugioh-us', game: 'yugioh', officialCode: 'LOB', nameEn: 'Legend', region: 'US', releaseDate: '2002-03-08' };
const DETAIL = { series: [US_SERIES], games: [{ id: 'yugioh', nameZh: '遊戲王' }], cards: [{ ...detail, printings: [printing(901, 'JP', 'ALIN-JP001', 'SE'), printing(902, 'JP', '46986414', 'R'), printing(903, 'US', 'LOB-001', 'Ultra Rare')], images: [] }] };

function setup(flag, { fail = null, respond = null, edge = null, kv = null } = {}) {
  const calls = [], keys = [], puts = [];
  const env = { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'k', SUPABASE2_URL: 'https://two.test', SUPABASE2_SERVICE_KEY: 'k', ...(flag === undefined ? {} : { YUGIOH_JP_WALL: flag }), ...(kv ? { SNAPSHOT_KV: kv } : {}) };
  const fetchFn = async input => {
    const url = String(input?.url || input); calls.push(url);
    if (fail?.test(url)) return new Response('{"message":"x"}', { status: 500 });
    const special = respond?.(url); if (special) return special;
    const body = url.includes('/yugioh_jp_packs') ? PACKS.filter(p => !/pid=eq/.test(url) || url.includes(`pid=eq.${p.pid}`))
      : url.includes('/yugioh_jp_releases') ? (url.includes('card_id=') ? RELEASES.filter(r => r.cardId === 'yugioh-1') : url.includes('pid=eq.100') ? RELEASES : [])
      : url.includes('/rpc/get_card_detail') ? DETAIL
      : url.includes('/rpc/') ? { cards: [], printings: [], images: [], total: 0 }
      : url.includes('/tcg_games') ? [url.startsWith('https://two') ? { id: 'yugioh', nameZh: '遊戲王' } : { id: 'pokemon', nameZh: '寶可夢' }]
      : url.includes('/tcg_series') && url.startsWith('https://two') ? [US_SERIES].filter(row => !/[?&]id=eq/.test(url) || url.includes(`id=eq.${row.id}&`))
      : url.includes('/tcg_cards') && /canonicalId/.test(url) ? [1, 2, 3].map(cardRow) : [];
    return Response.json(body, { headers: { 'content-range': `0-0/${Array.isArray(body) ? body.length : 1}` } });
  };
  const edgeCache = { match: async r => { keys.push(r.url); return edge?.get(r.url)?.clone(); }, put: async (r, res) => { puts.push(r.url); if (edge) edge.set(r.url, res.clone()); await res.arrayBuffer(); } };
  const waits = [], api = createReadApi({ env, fetchFn, edgeCache });
  const raw = async path => {
    calls.length = keys.length = puts.length = 0;
    const url = new URL(`https://cardseektcg.com${path}`), op = /^\/api\/cards\/./.test(url.pathname) ? 'card-detail' : url.pathname.slice(5);
    const res = await api.handle(op, new Request(url), url, { waitUntil: p => waits.push(p) }, env);
    const body = await res.json(); await Promise.all(waits.splice(0));
    return { status: res.status, body, calls: [...calls], keys: [...keys], puts: [...puts] };
  };
  // 新前端每個請求都帶 jpwall=1；raw 是照原樣送（舊分頁沒有這個標記）
  const ask = path => raw(`${path}${path.includes('?') ? '&' : '?'}jpwall=1`);
  return { ask, raw, api };
}
const wall = (extra = '') => `/api/cards?game=yugioh&series=yugioh-jp-100&region=JP&limit=48${extra}`;
const PATHS = ['/api/catalog', wall(), '/api/cards/yugioh-1', '/api/cards?game=yugioh&series=yugioh-us&region=US&limit=48', '/api/search?q=Card&region=JP'];

test('開關只認 on；沒設、空字串、false、1 都是關', () => {
  assert.equal(yugiohJpWallOn({ YUGIOH_JP_WALL: ' ON ' }), true);
  for (const value of [undefined, '', 'off', 'false', '1', 'true']) assert.equal(yugiohJpWallOn({ YUGIOH_JP_WALL: value }), false, String(value));
  // 正式設定可以啟用；寫了就只能是 on，寫成 true、1 會安靜地維持關閉
  const configured = /^\s*YUGIOH_JP_WALL\s*=\s*(.*?)\s*$/m.exec(read('wrangler.toml'))?.[1];
  assert.ok(configured === undefined || /^"on"$/.test(configured), `wrangler.toml 的 YUGIOH_JP_WALL 是 ${configured}`);
});

test('開關關著：不查新表、快取鍵不變、回應沒有日版收錄', async () => {
  const { ask } = setup(undefined);
  for (const path of PATHS) {
    const got = await ask(path);
    assert.equal(got.status, 200, path);
    assert.ok(!got.calls.some(url => url.includes('yugioh_jp_')), path);
    assert.ok(![...got.keys, ...got.puts].some(url => url.includes('jpwall')), path);
    assert.doesNotMatch(JSON.stringify(got.body.data), /yugioh-jp-|"release"|releaseCount|テストパック/, path);
  }
  const { body } = await ask(wall());
  assert.deepEqual([body.data, body.meta.total], [[], 0]);
});

test('開關打開也不影響別的頁：美版系列與搜尋的快取鍵、回應都一樣', async () => {
  const off = setup(undefined), on = setup('on');
  for (const path of PATHS.slice(3)) {
    const [a, b] = [await off.ask(path), await on.ask(path)];
    assert.deepEqual(b.keys, a.keys, path);
    assert.deepEqual(b.body.data, a.body.data, path);
    assert.ok(!b.calls.some(url => url.includes('yugioh_jp_')), path);
  }
});

test('舊分頁（mixed-main-on）：沒帶標記的請求，開關打開後狀態、內容、查詢、快取鍵都和關著時一樣', async () => {
  const off = setup(undefined), on = setup('on');
  for (const path of PATHS.slice(0, 3)) {
    const marked = await on.ask(path), a = await off.raw(path), b = await on.raw(path);
    assert.deepEqual([b.status, b.keys, b.puts], [a.status, a.keys, a.puts], path);
    assert.deepEqual({ ...b.body.data, updatedAt: 0 }, { ...a.body.data, updatedAt: 0 }, `${path}：新前端先問過，也不會拿到它的清單`);
    assert.ok(![...b.keys, ...b.calls].some(url => /jpwall|yugioh_jp_/.test(url)), path);
    assert.ok(!marked.keys.some(key => a.keys.includes(key)), `${path}：新舊前端不共用快取`);
  }
  assert.equal((await on.raw('/api/cards/yugioh-1?jpwall=0')).body.data.jpWall, undefined);
});

test('新前端：只有目錄、日版牆、收藏以外的卡片頁帶標記；收藏補資料、清單、匯入、同步都不帶', () => {
  const ui = read('ui-enhancements.js'), html = read('index.html');
  assert.equal((html.match(/\/api\/catalog\?jpwall=1'/g) || []).length, 2); assert.doesNotMatch(html, /\/api\/catalog'/);
  assert.match(html, /yugioh-jp-[^\n]*params\.set\('jpwall','1'\)/);
  assert.equal((ui.match(/jpwall/g) || []).length, 1, 'ui-enhancements.js 只有 openCard 一處');
  assert.match(ui, /getCard=\(\)=>plain\?fetch\(cardUrl\+'\?open=1'\)[^\n]*:fetchCard\(cardUrl\+'\?jpwall=1&open=1',fromRelease\)/);
  for (const file of ['navigation-state.js', 'collection-store.js', 'server.mjs', 'providers/auth-sync.mjs']) assert.doesNotMatch(read(file), /jpwall|jpReleases|yugioh-jp-/i, file);
});

test('系列清單：日版收錄接在後面，只有一兩張卡的附錄標 sideRelease，快取換一把鍵', async () => {
  const { body, keys } = await setup('on').ask('/api/catalog');
  const jp = body.data.series.filter(s => s.region === 'JP');
  assert.deepEqual(jp.map(s => [s.id, s.officialCode, s.nameJa, s.metadata.sideRelease]), [['yugioh-jp-100', 'ALIN', 'テストパック', undefined], ['yugioh-jp-7', null, '付録カード', true]]);
  assert.ok(body.data.series.some(s => s.id === 'yugioh-us'));
  assert.ok(keys[0].includes('jpwall=1'));
});

test('卡牆：一張卡一格、寫明幾種；卡號、稀有度、卡圖只用日版收錄自己的', async () => {
  const { ask } = setup('on');
  const { body, keys } = await ask(wall('&sort=number-asc'));
  assert.equal(body.meta.total, 3);
  assert.ok(keys.some(url => url.includes('jpwall=1')));
  const shown = body.data.map(card => [card.id, card.printings[0].localCardNumber, card.printings[0].rarity, card.releaseCount]);
  assert.deepEqual(shown, [['yugioh-1', 'ALIN-JP001', 'SE', 2], ['yugioh-2', 'ALIN-JP002', 'UR', 2], ['yugioh-3', null, 'N', undefined]], '沒有卡號的排最後，留空');
  assert.equal(body.data[0].printings[0].id, 901, '對得到的沿用舊編號，收藏不會斷');
  for (const card of body.data) {
    assert.equal(card.officialCardNumber, null); assert.equal(card.rarity, null);
    assert.deepEqual([...new Set(card.printings.map(p => p.region))], ['JP']);
    assert.match(card.printings[0].imageUrl, /yugioh-card\.com/);
  }
  assert.doesNotMatch(JSON.stringify(body), /46986414|Ultra Rare|LOB-001/);
});

test('卡牆：翻頁不重複不漏，稀有度篩選顯示符合的那一種', async () => {
  const { ask } = setup('on');
  const pages = []; for (const offset of [0, 1, 2]) pages.push(...(await ask(wall(`&sort=number-desc&offset=${offset}`).replace('limit=48', 'limit=1'))).body.data.map(card => card.id));
  assert.equal(new Set(pages).size, 3);
  const { body } = await ask(wall('&rarity=QCSE'));
  assert.deepEqual(body.data.map(card => [card.id, card.printings[0].rarity, card.imageUrl === card.printings[0].imageUrl && /ciid=2/.test(card.imageUrl)]), [['yugioh-2', 'QCSE', true]], '圖也換成那一種的');
});

test('卡片頁：收錄另外放 jpPrintings，原本的欄位和關著時一模一樣；對不準的舊印刷留著並標明，密碼不當卡號', async () => {
  const off = (await setup(undefined).ask('/api/cards/yugioh-1')).body.data, { jpWall, jpPrintings, jpSeries, ...rest } = (await setup('on').ask('/api/cards/yugioh-1')).body.data;
  assert.deepEqual({ ...rest, updatedAt: 0 }, { ...off, updatedAt: 0 }, '收藏用的欄位一個都不變');
  assert.equal(jpWall, 'ready'); const jp = jpPrintings.filter(p => p.region === 'JP');
  assert.deepEqual(jp.map(p => String(p.id)).sort(), ['901', '902', 'jp-4001.100.1.ALIN-JP001.N']);
  const old = jp.find(p => p.id === 902);
  assert.deepEqual([old.localCardNumber, old.metadata.release], [null, { unconfirmed: true }]);
  assert.equal(jp.find(p => p.id === 901).metadata.release.pack, 'テストパック');
  assert.deepEqual(jpPrintings.find(p => p.id === 903), off.printings.find(p => p.id === 903), '美版不動');
  assert.deepEqual(jpSeries.map(s => s.id), ['yugioh-jp-100']);
});

test('讀新表失敗：不把「沒有資料」存進快取，其他內容照出', async () => {
  const { ask } = setup('on', { fail: /yugioh_jp_/ });
  const cards = await ask(wall()); assert.ok(cards.status >= 500); assert.deepEqual(cards.puts, []);
  const catalog = await ask('/api/catalog'); assert.equal(catalog.status, 200); assert.ok(catalog.body.data.series.length); assert.deepEqual(catalog.puts, []);
  const card = await ask('/api/cards/yugioh-1'); assert.equal(card.status, 200); assert.equal(card.body.data.printings.length, 3); assert.deepEqual(card.puts, []);
});

test('分享頁標題：開才有日版系列，關著查不到', async () => {
  const target = { kind: 'series', id: 'yugioh-jp-100' };
  const seo = flag => setup(flag).api.loadSeo(target, 'https://cardseektcg.com');
  assert.match(JSON.stringify(await seo('on')), /テストパック/);
  assert.doesNotMatch(JSON.stringify(await seo(undefined)), /テストパック/);
  assert.equal((await seo(undefined))?.seo ?? null, null);
});

test('前端：沒有卡號寫「未印卡號」，不拿密碼頂替；對不準的版本照實寫；沒有收錄資料時和以前一樣', () => {
  const js = read('ui-enhancements.js'), line = start => js.slice(js.indexOf(start), js.indexOf('\n', js.indexOf(start)));
  const ctx = vm.createContext({ wallPrinting: card => card.printings[0], t: text => text, e: text => text, printedNumber: (_, n) => n });
  vm.runInContext([line('function cardNumberLabel('), line('function ygoReleaseText(')].join('\n') + ';this.label=cardNumberLabel;this.text=ygoReleaseText', ctx);
  const card = (release, localCardNumber) => ({ game: 'yugioh', officialCardNumber: '46986414', printings: [{ localCardNumber, releaseDate: '2025-01-25', metadata: release ? { release } : {} }] });
  assert.equal(ctx.label(card({ pack: 'A' }, null)), '未印卡號');
  assert.equal(ctx.label(card({ pack: 'A' }, 'ALIN-JP001')), 'ALIN-JP001');
  assert.equal(ctx.label(card(null, null)), '46986414', '開關關著時照舊');
  assert.match(ctx.text(card({ unconfirmed: true }, 'X').printings[0]), /對不準是哪一次收錄/);
  assert.match(ctx.text(card({ pack: 'A' }, 'X').printings[0]), /A.*2025-01-25/);
  assert.equal(ctx.text(card(null, 'X').printings[0]), '');
});

test('前端：日版收錄的稀有度只用自己的；沒有收錄資料時照舊', () => {
  const js = read('ui-enhancements.js'), from = js.indexOf('function cardRarityRaw(');
  const ctx = vm.createContext({ wallPrinting: card => card.printings[0] });
  vm.runInContext(js.slice(from, js.indexOf('\n', from)) + ';this.raw=cardRarityRaw', ctx);
  assert.equal(ctx.raw({ rarity: 'Ultra Rare', printings: [{ region: 'JP', metadata: { release: {} } }, { region: 'JP', rarity: 'SE' }] }), '');
  assert.equal(ctx.raw({ rarity: 'Ultra Rare', printings: [{ region: 'JP' }] }), 'Ultra Rare');
  assert.match(js, /rarities=\(release\?\[selectedPrinting\.rarity\]:/);
});

// ---- Codex 審查 #315 的六項 ----
const wallModule = await import('../providers/yugioh-jp-wall.mjs');
const { jpReleaseKey, jpReleasePrinting, withJpReleases } = wallModule;

test('讀壞的頁（截斷的 JSON、204、null）當失敗：不存進程序內快取也不進 edge，恢復後讀得到', async () => {
  for (const bad of ['[{"id":1,', '', 'null', '{}']) for (const [path, table, count] of [[wall(), 'yugioh_jp_releases', r => r.body.meta.total], [wall(), 'tcg_cards', r => r.body.meta.total], ['/api/catalog', 'yugioh_jp_packs', r => r.body.data.series.length]]) {
    let broken = true;
    const { ask } = setup('on', { respond: url => broken && url.includes(`/${table}`) ? new Response(bad) : null });
    const first = await ask(path); assert.deepEqual(first.puts, [], `${table} ${bad}`);
    if (table !== 'yugioh_jp_packs') assert.equal(first.status, 502);
    broken = false;
    const next = await ask(path); assert.equal(next.status, 200); assert.equal(count(next), 3, `${table} ${bad}`); assert.ok(next.puts.length);
  }
});

test('第二頁讀壞也算失敗，不會只給前 1,000 筆', async () => {
  const many = Array.from({ length: 1000 }, (_, i) => rel(i + 1, 1, i + 1, `ALIN-JP${i}`, 'N'));
  const { ask } = setup('on', { respond: url => url.includes('/yugioh_jp_releases') ? /offset=0/.test(url) ? Response.json(many) : new Response('[{') : null });
  const got = await ask(wall()); assert.equal(got.status, 502); assert.deepEqual(got.puts, []);
});

test('分享頁：系列讀壞不當成「查無資料」；網址指定日版收錄時卡片預覽不寫任何一版的卡號、系列、稀有度，沒指定就和關著時相同', async () => {
  const bad = setup('on', { respond: url => url.includes('/yugioh_jp_packs') ? new Response('[{') : null });
  assert.deepEqual(await bad.api.loadSeo({ kind: 'series', id: 'yugioh-jp-100' }, 'https://cardseektcg.com'), { fallback: true });
  assert.deepEqual(await setup('on').api.loadSeo({ kind: 'series', id: 'yugioh-jp-404' }, 'https://cardseektcg.com'), { missing: true });
  const target = query => seoRequestTarget(new URL(`https://cardseektcg.com/?game=yugioh&card=yugioh-1${query}`)), jp = target('&printing=jp-1.2.1.TWO-JP002.UR');
  const load = async (flag, ask, api = setup(flag).api) => (await api.loadSeo(ask, 'https://cardseektcg.com')).seo, seo = flag => load(flag, jp);
  const { api } = setup('on'), plain = await load(undefined, target(''));
  for (const query of ['', '&printing=901', '&printing=903', '&region=US']) assert.deepEqual(await load('on', target(query), api), plain, query);
  assert.doesNotMatch((await load('on', jp, api)).title, /JP001/, '同一張卡的兩種標題不共用快取'); assert.deepEqual(await load('on', target(''), api), plain);
  const on = await seo('on'), head = JSON.stringify([on.title, on.description, on.summary.lines]);
  assert.match(on.title, /カード1/); assert.doesNotMatch(head, /JP001|LOB|46986414|SE|Ultra/);
  assert.match((await seo(undefined)).title, /ALIN-JP001/, '開關關著照舊');
});

test('稀有度篩選：先換成符合的那次收錄再排序、分頁；篩選選單與「共 N 種」照全部算', async () => {
  const list = [rel(1, 1, 1, 'A-JP001', 'UR'), rel(2, 1, 2, 'A-JP099', 'R'), rel(3, 2, 1, 'A-JP002', 'R'), rel(4, 3, 2, null, 'R'), rel(5, 3, 1, 'A-JP003', 'UR')];
  const { ask } = setup('on', { respond: url => url.includes('/yugioh_jp_releases') ? Response.json(list) : null });
  const pages = async sort => { const out = []; for (const offset of [0, 1, 2]) out.push((await ask(wall(`&sort=${sort}&rarity=R&offset=${offset}`).replace('limit=48', 'limit=1'))).body.data[0].printings.map(p => p.localCardNumber)); return out; };
  assert.deepEqual(await pages('number-asc'), [['A-JP002'], ['A-JP099'], [null]], '沒有卡號的那次也不換成別次的卡號');
  assert.deepEqual((await pages('number-desc'))[0], ['A-JP099']);
  const { body } = await ask(wall('&rarity=R'));
  assert.equal(body.data.find(c => c.id === 'yugioh-1').releaseCount, 2); assert.equal(body.meta.facets.rarity.UR, 2);
});

test('官方沒給卡圖的收錄：API 與卡牆都留空，不借同一張卡的另一種', async () => {
  const list = [rel(3, 2, 1, 'ALIN-JP002', 'UR'), rel(4, 2, 2, 'ALIN-JP002', 'QCSE', { enc: null })];
  const { ask } = setup('on', { respond: url => url.includes('/yugioh_jp_releases') ? Response.json(list) : null });
  const row = (await ask(wall('&rarity=QCSE'))).body.data[0]; assert.equal(row.imageUrl, null);
  const html = read('index.html'), from = html.indexOf('image=c=>'), src = html.slice(from, html.indexOf('},', from) + 1), art = html.slice(html.indexOf('const ygoJpArt='), html.indexOf('\n', html.indexOf('const ygoJpArt=')));
  const ctx = vm.createContext({ displayImageUrl: v => v || '', wallPrinting: c => c.printings[0] });
  vm.runInContext(`${art}\nvar ${src};this.image=image`, ctx);
  const both = { ...row, imageUrl: 'https://other', printings: [row.printings[0], { region: 'JP', imageUrl: 'https://other' }] };
  assert.equal(ctx.image(both), '');
  assert.equal(ctx.image({ ...both, printings: [{ region: 'US' }, both.printings[1]] }), 'https://other', '不是日版收錄照舊');
});

test('系列代碼有怪字元：先拒絕，不拿去讀真的系列；開關關著照舊', async () => {
  const path = wall().replace('jp-100', 'jp-1%2100');
  const on = await setup('on').ask(path); assert.equal(on.status, 400); assert.deepEqual(on.calls.filter(u => u.includes('yugioh_jp_')), []); assert.deepEqual(on.puts, []);
  assert.equal((await setup(undefined).ask(path)).status, 200);
});

// 從 ui-enhancements.js 取出真的函式來跑
const UI = read('ui-enhancements.js');
const STATE = ['releaseOf'];
const uiFn = name => { const at = UI.search(new RegExp(`(?:async )?function ${name}\\(|const ${name}=`)), eol = UI.indexOf('\n', at); return UI.slice(at, eol).trimEnd().endsWith('{') ? UI.slice(at, UI.indexOf('\n}', at) + 2) : UI.slice(at, eol); };
function uiContext(names, extra = {}) {
  const ctx = vm.createContext({ watchlist: {}, watchlistMeta: {}, collectionUi: { failed: new Set() }, C: { series: [] }, URL, URLSearchParams, console, renderedCards: new Map(),
    t: (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), e: s => String(s ?? ''), rn: r => ({ JP: '日版', US: '美版' }[r] || r), cardGameId: c => c.game?.id || c.game, wallPrinting: c => c.__printing || c.printings[0],
    rarityInfo: r => ({ code: r || 'NONE' }), image: c => c.imageUrl || '', inCollectionView: () => false, activeBrowseRegion: () => '', zhParts: () => ({ name: '' }), original: c => c.nameJa, ygoJpArt: p => p?.region === 'JP' && p.imageUrl || '', ...extra });
  vm.runInContext([...names, ...STATE.filter(n => !names.includes(n)), 'watchQuantity', 'isWish', 'printedNumber'].map(uiFn).join('\n') + `\n;Object.assign(this,{${names.join(',')}})`, ctx);
  return ctx;
}
const special = rel(77, 1, 1, 'ALIN-JP001', 'SE', { rarityVersion: 'SPECIAL RED Ver.' }), normalSe = rel(76, 1, 1, 'ALIN-JP001', 'SE'), otherPack = rel(66, 1, 2, 'OTHER-JP009', 'UR', { pid: '7', pack: { nameJa: '別のパック', releaseDate: '2026-01-25', codes: ['OTHER'] } });
const detailCard = releases => { const card = { ...structuredClone(DETAIL.cards[0]), imageUrl: 'https://img.test/EN.png' }; return { ...card, printings: withJpReleases(card, releases) }; };

test('收錄編號：重建表、之後才對到舊印刷，都還是同一個；六個欄位有一個不同就不同', () => {
  assert.equal(jpReleaseKey({ ...special, id: 5 }), jpReleaseKey(special));
  assert.equal(new Set([special, normalSe, otherPack, { ...special, ciid: 2 }, { ...special, cardNumber: null }].map(jpReleaseKey)).size, 5);
  const { printingFor } = uiContext(['printingFor']), id = jpReleasePrinting(special).id;
  const rebuilt = detailCard([{ ...otherPack, id: 77 }, { ...normalSe, id: 78 }, { ...special, id: 88, printingId: 901 }]).printings;
  const hit = printingFor(rebuilt, { printingId: id }); assert.deepEqual([hit.id, hit.metadata.release.version], [901, 'SPECIAL RED Ver.']);
  for (const old of ['901', '902', '903']) assert.equal(String(printingFor(rebuilt, { printingId: old }).id), old, '數字舊編號照舊有效');
  const gone = detailCard([otherPack]).printings, meta = { printingId: id, region: 'JP', seriesId: 'yugioh-jp-7', rarity: 'UR' };
  assert.equal(printingFor(gone, meta), null, '找不到就是找不到，不用系列、稀有度湊');
});

test('日版收錄的價格：鞋店只顯示唯一對得上的那一筆，單筆沒有版本的不用；卡牆與總值不用卡片 ID 的價格', async () => {
  const run = async (data, release, releases) => {
    const card = detailCard(releases); card.__printing = card.printings.find(p => p.id === jpReleasePrinting(release).id);
    const slot = { innerHTML: '', textContent: '', hidden: true, isConnected: true };
    const ctx = uiContext(['fillSnkrdunkPrice'], { snkrdunkBody: async () => ({ data }), loadJpyRate: async () => {}, yenText: n => `¥${n}`, snkGradeMarkup: (_l, _d, ask) => ask, snkWeeksMarkup: () => '', snkChange: () => '', snkGuideMarkup: () => '', window: { PriceTimeline: { snkrdunkItemUrl: n => n ? `https://snk/${n}` : null } } });
    const headline = await ctx.fillSnkrdunkPrice({ querySelector: s => s === '[data-snk-price]' ? slot : {} }, 'yugioh-1', card, 'JP', () => false);
    return [slot.innerHTML || slot.textContent, headline];
  };
  const versions = [{ no: 'OTHER-JP009', rarity: 'UR', item: 1, a: 99999, note: '' }, { no: 'ALIN-JP001', rarity: 'SE', item: 2, a: 2222, note: '' }], data = { versions, others: [{ item: 3, a: 5, note: '1ed' }], collectedAt: '2026-12-27' };
  const [exact] = await run(data, normalSe, [normalSe, otherPack]); assert.match(exact, /¥2222/); assert.doesNotMatch(exact, /99999|OTHER|¥5\b/);
  for (const [d, r, all] of [[data, special, [normalSe, special, otherPack]], [data, special, [special]], [{ ...data, versions: [...versions, { ...versions[1], item: 4, note: 'over-frame' }] }, normalSe, [normalSe]], [{ item: 9, a: 8000, sold: { a: { n: 3, tier: 'high', est: 8000, last: 8000 } }, collectedAt: '2026-12-27' }, normalSe, [normalSe]]]) {
    const [text, headline] = await run(d, r, all); assert.match(text, /不能確定是這一版/); assert.doesNotMatch(text, /¥/); assert.equal(headline, undefined);
  }
  const old = detailCard([otherPack]).printings.find(p => p.id === 901); assert.equal(old.metadata.release.unconfirmed, true);
  const ctx = uiContext(['isJpShopEntry', 'cardReferenceMarkup'], { shopIsMain: r => r === 'JP', SHARED_ID_SHOP_GAMES: new Set(['yugioh']) });
  assert.equal(ctx.isJpShopEntry({ id: 'yugioh-1', region: 'JP', seriesId: 'yugioh-jp-100', game: 'yugioh' }), false);
  assert.equal(ctx.isJpShopEntry({ id: 'yugioh-1', region: 'JP', seriesId: 'yugioh-x', game: 'yugioh' }), true);
  assert.equal(ctx.cardReferenceMarkup({ seriesId: 'yugioh-jp-100', region: 'JP' }, 'yugioh-1'), '');
});

test('沒有卡號的日版收錄：頁籤、複製、查價連結都不借密碼、美版代碼或別次的卡號', () => {
  const none = rel(50, 1, 1, null, 'UR', { pid: '9', pack: { nameJa: '初期', codes: [] } }), card = detailCard([none, normalSe]); card.series = US_SERIES;
  const shown = card.printings.find(p => p.id === jpReleasePrinting(none).id); card.__printing = shown;
  const ctx = uiContext(['cardTitleParts', 'formatCardCopyText', 'printingSeries', 'setCodeText'], { cardRarityRaw: c => c.rarity, printedEnglish: () => '' });
  assert.equal(ctx.cardTitleParts(card, shown).number, '');
  assert.equal(ctx.formatCardCopyText(card, shown, ctx.printingSeries(card, shown)), 'カード1 UR');
  assert.equal(ctx.formatCardCopyText(card, shown, US_SERIES), 'カード1 UR');
  const root = { window: {}, document: undefined }; root.window = root; vm.runInNewContext(read('price-timeline.js'), root);
  assert.match(UI, /shopCard=release\?\{\.\.\.c,printings:\[selectedPrinting\]\}:c/);
  assert.equal(new URL(root.PriceTimeline.snkrdunkUrl({ ...card, printings: [shown] })).searchParams.get('keywords'), 'カード1');
});

test('卡片頁明說收錄讀得到、讀不到；關著時沒有這個欄位，讀不到不進快取，也不留卡片密碼當卡號', async () => {
  const get = async (flag, options) => setup(flag, options).ask('/api/cards/yugioh-1');
  const off = await get(undefined), on = await get('on'), bad = await get('on', { fail: /yugioh_jp_releases/ });
  assert.equal('jpWall' in off.body.data, false); assert.equal(on.body.data.jpWall, 'ready');
  assert.equal(bad.body.data.jpWall, 'unavailable'); assert.deepEqual(bad.puts, []);
  const jp = bad.body.data.jpPrintings.filter(p => p.region === 'JP');
  assert.deepEqual(jp.map(p => [p.id, p.localCardNumber, p.metadata.release]), [[901, 'ALIN-JP001', { unavailable: true }], [902, null, { unavailable: true }]]);
  assert.deepEqual(bad.body.data.printings, off.body.data.printings);
});

test('日版收錄的價格區：不讀行情與美版價；讀不到就沒有金額、給重試', async () => {
  const run = async (jpWall, shop, needsPick = false) => {
    const mk = () => ({ innerHTML: '', removeAttribute() {}, querySelector(s) { return this.innerHTML.includes(s.slice(1, -1)) ? this.button ||= {} : null; } });
    const slot = mk(), body = mk(), asked = [];
    const ctx = uiContext(['paintReleasePrice'], { fillSnkrdunkPrice: async (_b, id) => { asked.push(id); if (shop instanceof Error) throw shop; return shop; }, detailPainted: () => {}, detailHeadlineMarkup: o => o.retry ? '<button data-detail-price-retry>' : o.needsVersionPick ? 'PICK' : `¥${o.shop.price}` });
    const retry = () => {}; await ctx.paintReleasePrice({ querySelector: s => /headline/.test(s) ? slot : body }, 'yugioh-1', { jpWall, __printing: { cardId: 'yugioh-1' } }, () => false, needsPick, retry);
    return { html: slot.innerHTML, body: body.innerHTML, asked, retries: slot.button?.onclick === retry };
  };
  const down = await run('unavailable', { price: 9 }); assert.match(down.html, /暫時讀不到/); assert.doesNotMatch(down.html + down.body, /¥|NT\$|US\$/); assert.deepEqual(down.asked, []); assert.ok(down.retries);
  assert.equal((await run('ready', { price: 9 })).html, '¥9');
  assert.match((await run('ready', null)).html, /目前沒有這次收錄/);
  assert.equal((await run('ready', null, true)).html, 'PICK');
  assert.ok((await run('ready', new Error('x'))).retries, '鞋店價讀壞也能重試');
  const flow = UI.slice(UI.indexOf('openCard=async function')), stop = flow.indexOf('if(release)return paintReleasePrice(');
  assert.ok(stop > 0 && stop < flow.indexOf("+'/market')"), '日版收錄不請求行情');
  assert.match(flow, /if\(!release\)fillSnkrdunkPrice\(/); assert.match(flow, /if\(!release\)loadUsPrice\(/);
});

// ── 開啟、關閉的切換期間：各層快取不可以拿錯狀態。組合表見 docs/JP_WALL_ROLLOUT.md ──
test('標記只認一個 jpwall=1；重複、矛盾、寫法不同都當成沒帶', async () => {
  const on = setup('on'), plain = await on.raw('/api/cards/yugioh-1');
  for (const query of ['jpwall', 'jpwall=', 'jpwall=0', 'jpwall=true', 'jpwall=01', 'jpwall=1x', 'JPWALL=1', 'jpwall=1&jpwall=0', 'jpwall=0&jpwall=1', 'jpwall=1&jpwall=1']) {
    assert.equal(jpWallAsked(new URL(`https://x.test/?${query}`)), false, query);
    assert.deepEqual((await on.raw(`/api/cards/yugioh-1?${query}`)).keys, plain.keys, query);
  }
  for (const query of ['jpwall=1', 'open=1&jpwall=1', 'jpwall=%31']) assert.equal(jpWallAsked(new URL(`https://x.test/?${query}`)), true, query);
});

test('共用快取（edge、KV）跨過 關→開→關→開 與新舊 Worker 並存：每一種請求都只拿到自己那種狀態，日版收錄不進 KV', async () => {
  const edge = new Map(), stored = new Map(), kv = { get: async key => stored.get(key) ?? null, put: async (key, value) => { stored.set(key, value); } };
  const shape = body => /yugioh-jp-100|"release"/.test(JSON.stringify(body.data)) ? 'release' : 'legacy';
  const workers = { off: setup(undefined, { edge, kv }), on: setup('on', { edge, kv }) };
  for (const flag of ['off', 'on', 'off', 'on', 'on', 'off']) for (const path of PATHS.slice(0, 3)) for (const marked of [false, true]) {
    const got = await workers[flag][marked ? 'ask' : 'raw'](path);
    assert.equal(shape(got.body), flag === 'on' && marked ? 'release' : 'legacy', `${flag} ${marked ? '新' : '舊'}分頁 ${path}`);
    if (path === '/api/cards/yugioh-1') assert.equal(got.body.data.jpWall, flag === 'on' && marked ? 'ready' : undefined);
  }
  assert.ok(![...stored].some(entry => /yugioh-jp-|jpwall|"release"/.test(entry.join())), 'KV 裡沒有日版收錄');
});

test('瀏覽器快取：開關切換後拿到另一種狀態的卡片資料會重讀；重讀還是不對就當成讀不到，不用舊格式的價格', async () => {
  const ui = read('ui-enhancements.js').replace(/\r\n/g, '\n'), code = ui.slice(ui.indexOf('async function fetchCard('), ui.indexOf('\n', ui.indexOf('function jpWallListed(')));
  const bodies = { off: (await setup(undefined).ask('/api/cards/yugioh-1')).body, on: (await setup('on').ask('/api/cards/yugioh-1')).body };
  const open = async ({ cached, server, catalog, release = false, offline = false, game = 'yugioh', load = 'ready', partial = false }) => {
    const asked = [], box = { C: { series: catalog === 'on' ? [{ id: 'yugioh-us' }, { id: 'yugioh-jp-100' }] : catalog === 'off' ? [{ id: 'yugioh-us' }] : undefined }, cardGameId: card => card.game, window: { catalogLoad: load, catalogPartial: partial } };
    box.fetch = async (url, options) => { asked.push(options?.cache || 'default'); if (options?.cache === 'reload' && offline) throw TypeError('offline'); const data = structuredClone(options?.cache === 'reload' ? bodies[server] : bodies[cached || server]); data.data.game = game; return { ok: true, status: 200, json: async () => data }; };
    vm.createContext(box); vm.runInContext(code, box);
    const [response, body] = await box.fetchCard('/api/cards/yugioh-1?jpwall=1&open=1', release);
    assert.equal(response.ok, true); return [body.data.jpWall || 'legacy', asked.join(), body.data];
  };
  const cases = [ // 瀏覽器快取, 伺服器, 目錄, 從日版收錄點進來, 結果, 讀取
    ['off', 'on', 'on', false, 'ready', 'default,reload'], ['off', 'on', 'off', true, 'ready', 'default,reload'], ['off', 'on', undefined, true, 'ready', 'default,reload'],
    [null, 'on', 'on', true, 'ready', 'default'], ['on', 'off', 'off', false, 'ready', 'default'], [null, 'on', 'off', false, 'ready', 'default'],
    [null, 'off', 'off', false, 'legacy', 'default'], ['off', 'on', 'off', false, 'legacy', 'default'], // 目錄也還是舊的：整頁都是開啟前的樣子，前後一致
    [null, 'off', 'on', false, 'unavailable', 'default,reload'], [null, 'off', 'on', true, 'unavailable', 'default,reload'] // 退回後，或部署中問到舊的 Worker
  ];
  for (const [cached, server, catalog, release, state, reads] of cases) {
    const label = JSON.stringify({ cached, server, catalog, release }), [got, asked, data] = await open({ cached, server, catalog, release });
    assert.deepEqual([got, asked], [state, reads], label);
    if (state === 'unavailable') assert.ok(data.jpPrintings.filter(p => p.region === 'JP').every(p => p.metadata.release?.unavailable) && data.jpPrintings.some(p => p.region === 'US' && !p.metadata.release), label);
  }
  assert.deepEqual((await open({ cached: 'off', server: 'on', catalog: 'on', offline: true })).slice(0, 2), ['unavailable', 'default,reload'], '重讀時斷線');
  assert.deepEqual((await open({ server: 'off', catalog: 'on', game: 'pokemon' })).slice(0, 2), ['legacy', 'default'], '別的遊戲不多讀');
  // 目錄還在路上、503／逾時、只有備援內容：分不出快取是哪一種狀態，一律問伺服器，不拿快取的舊價
  for (const [load, partial, catalog] of [['loading', false, undefined], ['error', false, undefined], ['ready', true, 'off']]) for (const server of ['on', 'off'])
    assert.deepEqual((await open({ cached: server === 'on' ? 'off' : 'on', server, catalog, load, partial })).slice(0, 2), [server === 'on' ? 'ready' : 'legacy', 'reload'], `${load} ${partial} ${server}`);
  await assert.rejects(open({ cached: 'off', server: 'on', load: 'error', offline: true }), TypeError, '目錄和卡片都讀不到：照讀取失敗處理，不顯示快取的舊價');
});

test('目錄少了日版系列（新表讀不到）會寫明，前端才會重試；讀得到或關著時沒有這個欄位', async () => {
  const meta = async (flag, options) => (await setup(flag, options).ask('/api/catalog')).body.meta;
  assert.equal((await meta('on', { fail: /yugioh_jp_packs/ })).jpWall, 'unavailable');
  for (const flag of ['on', undefined]) assert.equal('jpWall' in await meta(flag), false);
  assert.equal((read('index.html').match(/fallbackReason\|\|body\.meta\?\.jpWall/g) || []).length, 2);
});

test('只能瀏覽：日版收錄的格子沒有收藏鈕與已收藏標記，收藏快照也不會拿到它；一般卡照舊', () => {
  const release = { id: 'yugioh-1', game: 'yugioh', printings: [{ id: 'jp-1', region: 'JP', metadata: { release: {} } }] }, plain = { id: 'yugioh-1', game: 'yugioh', printings: [{ id: 901, region: 'JP', metadata: {} }] };
  const ctx = uiContext(['isReleaseRow', 'allKnownCards', 'cardForWatch'], { currentCardRows: [release] }); ctx.C.cards = [];
  ctx.watchlistMeta['yugioh-1'] = { v: 1, region: 'US', rarity: 'UR' };
  assert.deepEqual([ctx.allKnownCards().length, ctx.cardForWatch('yugioh-1').region], [0, 'US'], '匯出與補資料用自己存的那一筆');
  ctx.currentCardRows = [plain]; assert.equal(ctx.cardForWatch('yugioh-1'), plain);
  assert.equal((UI.match(/\$\{release\?'':cardActionsMarkup\(card\)\}/g) || []).length, 2); assert.match(UI, /owned=!release&&watchQuantity/);
  assert.match(UI, /if\(!seriesWall\(\)\|\|\/\^yugioh-jp-\/\.test\(browse\.seriesId\)\)return null;/, '日版系列不算收集進度、沒有缺卡清單');
  for (const lang of ['zh-TW', 'zh-CN', 'en', 'ja', 'ko']) assert.ok(JSON.parse(read(`locales/${lang}.json`))['日版收錄暫時不能加入收藏'], lang);
});

test('日版還不能收藏時：遊戲王先開美版，首頁最新系列不列日版；自己切到日版就留在日版；改一個設定就換回先開日版', () => {
  const band = read('series-band.js'), part = band.slice(band.indexOf('  function regionsFor('), band.indexOf('  const label=item=>'));
  const start = (jpFirst, wall = true) => {
    const select = { value: 'all' }, C = { series: [...['a', 'b', 'c'].map(id => ({ id, game: 'yugioh', region: 'US' })), ...(wall ? [1, 2, 3].map(n => ({ id: `yugioh-jp-${n}`, game: 'yugioh', region: 'JP' })) : []), ...[1, 2, 3].flatMap(n => ['JP', 'TW'].map(region => ({ id: `${region}${n}`, game: 'pokemon', region })))] };
    const ctx = vm.createContext({ C, P: [], browse: {}, game: 'yugioh', window: {}, regionOrder: ['JP', 'TW', 'US'], regionSelect: () => select });
    vm.runInContext((jpFirst ? part.replace('YGO_JP_FIRST=false', 'YGO_JP_FIRST=true') : part) + ';this.held=item=>heldBack(item);this.pick=value=>{jpPicked=value}', ctx);
    return { ctx, go: (value, game = 'yugioh', browse = {}, entry) => { select.value = value; ctx.game = game; ctx.browse = browse; ctx.window.cardscopeEntry = entry; const regions = vm.runInContext('ensureRegion().join()', ctx); return `${select.value} ${regions}`; } };
  };
  const s = start(false);
  assert.equal(s.go('all'), 'US JP,US', '直接進遊戲王'); assert.equal(s.go('JP', 'pokemon'), 'JP JP,TW'); assert.equal(s.go('JP'), 'US JP,US', '從日版寶可夢換過來');
  assert.equal(s.go('JP', 'yugioh', {}, { series: 'yugioh-jp-1' }), 'JP JP,US', '網址指定日版系列'); assert.equal(s.go('JP'), 'JP JP,US', '看過日版就留在日版');
  s.go('JP', 'pokemon'); assert.equal(s.go('JP'), 'US JP,US', '換過遊戲再回來'); s.ctx.pick(true); assert.equal(s.go('JP'), 'JP JP,US', '用版本選單切到日版');
  assert.equal(start(false).go('JP', 'yugioh', { all: true }), 'JP JP,US'); assert.equal(start(false).go('JP', 'yugioh', {}, { series: 'yugioh-old' }), 'US JP,US', '卡片網址帶出的舊日版系列不算選了日版'); assert.equal(s.ctx.held({ id: 'yugioh-jp-1' }), true); assert.equal(s.ctx.held({ id: 'yugioh-us' }), false);
  for (const value of ['all', 'JP', 'TW']) assert.equal(start(false, false).go(value), 'US US', '開關關著：和以前一樣');
  const later = start(true); assert.equal(later.go('all'), 'JP JP,US'); assert.equal(later.go('JP'), 'JP JP,US'); assert.equal(later.ctx.held({ id: 'yugioh-jp-1' }), false);
  assert.match(band, /YGO_JP_FIRST=false/); assert.match(band, /releaseDate<=today\(\)&&!heldBack\(item\)/, '首頁最新系列');
});
