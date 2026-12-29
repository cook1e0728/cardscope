import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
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

// 2026-12-29（PR #335、#336）正式站的配對函式原文：開關打開時還開著的舊分頁就是跑這一段
const OLD_FRONT = `function ygoPrintingState(card,meta){
  const all=Array.isArray(card?.printings)?card.printings:[];
  if(meta.printingId!=null&&meta.printingId!==''){
    const known=all.find(p=>String(p.id)===String(meta.printingId));
    return known?{hit:known,candidates:[known],unconfirmed:false}:{hit:null,candidates:all,unconfirmed:all.length>0};
  }
  if(!all.length)return{hit:null,candidates:[],unconfirmed:false};
  if(all.length===1&&['region','seriesId'].every(key=>!meta[key]||all[0][key]===meta[key]))return{hit:all[0],candidates:all,unconfirmed:false};
  const same=meta.region?all.filter(p=>p.region===meta.region&&(!meta.seriesId||p.seriesId===meta.seriesId)&&(!meta.rarity||(p.rarity||'')===meta.rarity)):[];
  if(same.length===1)return{hit:same[0],candidates:same,unconfirmed:false};
  return{hit:null,candidates:same.length>1?same:all,unconfirmed:true};
}`;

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

test('舊分頁（mixed-main-on、mixed-main-on-then-head-on）：兩筆都符合的舊收藏不會被配到 902；重新載入新版後仍請玩家選', async () => {
  const twins = [printing(901, 'JP', 'ALIN-JP001', 'SE'), printing(902, 'JP', 'OLD-JP999', 'SE'), printing(903, 'US', 'LOB-001', 'Ultra Rare')].map(p => ({ ...p, seriesId: p.region === 'JP' ? 'yugioh-old' : 'yugioh-us' }));
  const { ask, raw } = setup('on', { respond: url => url.includes('/rpc/get_card_detail') ? Response.json({ ...DETAIL, cards: [{ ...DETAIL.cards[0], printings: twins }] }) : null });
  const fresh = (await ask('/api/cards/yugioh-1')).body.data, stale = (await raw('/api/cards/yugioh-1')).body.data;
  const front = {}; vm.runInNewContext(OLD_FRONT, front);
  const meta = { game: 'yugioh', region: 'JP', seriesId: 'yugioh-old', rarity: 'SE', officialCardNumber: 'ALIN-JP001', refJpy: 7777, cost: 444 };
  assert.equal(front.ygoPrintingState(fresh, meta).hit.id, 902, '反例成立：舊前端拿到新清單就會配錯');
  const seen = front.ygoPrintingState(stale, meta);
  assert.deepEqual([seen.hit, Array.from(seen.candidates, p => p.id)], [null, [901, 902]]);
  const now = uiContext(['ygoPrintingState']).ygoPrintingState(fresh, meta);
  assert.deepEqual([now.hit, Array.from(now.candidates, p => p.id).sort()], [null, [901, 902]]);
});

test('新前端：目錄、日版牆、詳情、收藏補資料、同步的請求都帶標記', () => {
  for (const file of ['index.html', 'ui-enhancements.js', 'navigation-state.js']) {
    const code = read(file);
    for (const [call] of code.matchAll(/(?:fetch|get)\(['`]\/api\/(?:catalog['?`]|cards\/['`]\+|sync\/)[^;]{0,90}/g)) if (!/\/(?:market|related|price-history)'/.test(call)) assert.match(call, /jpwall=1/, `${file}：${call}`);
    for (const { index } of code.matchAll(/fetch\('\/api\/cards\?'\+(?!again)/g)) assert.match(code.slice(index - 700, index + 220), /yugioh-jp-[^\n]*jpwall/, `${file}：日版牆 ${code.slice(index, index + 60)}`);
  }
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

test('卡片頁：補上每次收錄；對不準的舊印刷留著並標明，密碼不當卡號', async () => {
  const { body } = await setup('on').ask('/api/cards/yugioh-1');
  const jp = body.data.printings.filter(p => p.region === 'JP');
  assert.deepEqual(jp.map(p => String(p.id)).sort(), ['901', '902', 'jp-4001.100.1.ALIN-JP001.N']);
  const old = jp.find(p => p.id === 902);
  assert.deepEqual([old.localCardNumber, old.metadata.release], [null, { unconfirmed: true }]);
  assert.equal(jp.find(p => p.id === 901).metadata.release.pack, 'テストパック');
  assert.deepEqual(body.data.printings.find(p => p.id === 903).localCardNumber, 'LOB-001', '美版不動');
  assert.ok(body.data.printingSeries.some(s => s.id === 'yugioh-jp-100'));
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

test('分享頁：系列讀壞不當成「查無資料」；日版卡牆打開時卡片預覽不寫任何一版的卡號、系列、稀有度', async () => {
  const bad = setup('on', { respond: url => url.includes('/yugioh_jp_packs') ? new Response('[{') : null });
  assert.deepEqual(await bad.api.loadSeo({ kind: 'series', id: 'yugioh-jp-100' }, 'https://cardseektcg.com'), { fallback: true });
  assert.deepEqual(await setup('on').api.loadSeo({ kind: 'series', id: 'yugioh-jp-404' }, 'https://cardseektcg.com'), { missing: true });
  const seo = async flag => (await setup(flag).api.loadSeo({ kind: 'card', id: 'yugioh-1' }, 'https://cardseektcg.com')).seo;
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
const STATE = ['releaseOf', 'ygoPrintingBefore', 'ygoPrintingState', 'ygoPrintingChoice'];
const uiFn = name => { const at = UI.search(new RegExp(`(?:async )?function ${name}\\(|const ${name}=`)), eol = UI.indexOf('\n', at); return UI.slice(at, eol).trimEnd().endsWith('{') ? UI.slice(at, UI.indexOf('\n}', at) + 2) : UI.slice(at, eol); };
function uiContext(names, extra = {}) {
  const ctx = vm.createContext({ watchlist: {}, watchlistMeta: {}, collectionUi: { failed: new Set() }, C: { series: [] }, URL, URLSearchParams, console, renderedCards: new Map(),
    t: (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]), e: s => String(s ?? ''), rn: r => ({ JP: '日版', US: '美版' }[r] || r), cardGameId: c => c.game?.id || c.game, wallPrinting: c => c.__printing || c.printings[0],
    rarityInfo: r => ({ code: r || 'NONE' }), image: c => c.imageUrl || '', inCollectionView: () => false, activeBrowseRegion: () => '', zhParts: () => ({ name: '' }), original: c => c.nameJa, ygoJpArt: p => p?.region === 'JP' && p.imageUrl || '', ...extra });
  vm.runInContext([...names, ...STATE.filter(n => !names.includes(n)), 'watchQuantity', 'isWish', 'printedNumber'].map(uiFn).join('\n') + `\n;Object.assign(this,{${names.join(',')}})`, ctx);
  return ctx;
}
const special = rel(77, 1, 1, 'ALIN-JP001', 'SE', { rarityVersion: 'SPECIAL RED Ver.' }), normalSe = rel(76, 1, 1, 'ALIN-JP001', 'SE'), otherPack = rel(66, 1, 2, 'OTHER-JP009', 'UR', { pid: '7', pack: { nameJa: '別のパック', releaseDate: '2026-01-25', codes: ['OTHER'] } });
const detailCard = releases => withJpReleases({ ...structuredClone(DETAIL.cards[0]), imageUrl: 'https://img.test/EN.png' }, releases);

test('收錄編號：重建表、之後才對到舊印刷，都還是同一個；六個欄位有一個不同就不同', () => {
  assert.equal(jpReleaseKey({ ...special, id: 5 }), jpReleaseKey(special));
  assert.equal(new Set([special, normalSe, otherPack, { ...special, ciid: 2 }, { ...special, cardNumber: null }].map(jpReleaseKey)).size, 5);
  const { savedYgoPrinting, printingFor } = uiContext(['savedYgoPrinting', 'printingFor']), id = jpReleasePrinting(special).id;
  const rebuilt = detailCard([{ ...otherPack, id: 77 }, { ...normalSe, id: 78 }, { ...special, id: 88, printingId: 901 }]).printings;
  for (const hit of [printingFor(rebuilt, { printingId: id }), savedYgoPrinting({ printings: rebuilt }, { printingId: id })]) assert.deepEqual([hit.id, hit.metadata.release.version], [901, 'SPECIAL RED Ver.']);
  for (const old of ['901', '902', '903']) assert.equal(String(printingFor(rebuilt, { printingId: old }).id), old, '數字舊編號照舊有效');
  const gone = detailCard([otherPack]).printings, meta = { printingId: id, region: 'JP', seriesId: 'yugioh-jp-7', rarity: 'UR' };
  assert.equal(savedYgoPrinting({ printings: gone }, meta), null); assert.equal(printingFor(gone, meta), null, '找不到就是找不到，不用系列、稀有度湊');
});

test('收藏：存哪一次就開哪一次；快照不借別版的圖；備份、合併都留著是哪一次', () => {
  const ctx = uiContext(['cardSnapshot', 'savedYgoPrinting', 'savedYgoSnapshot', 'collectionWallRow', 'wallOpen', 'printingFor']);
  const card = detailCard([normalSe, { ...special, enc: null }, otherPack]), id = jpReleasePrinting(special).id, shown = card.printings.find(p => p.id === id);
  const meta = { ...ctx.cardSnapshot(card, 'yugioh-1', '', true, shown), v: 1 };
  assert.deepEqual([meta.printingId, meta.image, meta.version], [id, '', 'SPECIAL RED Ver.']);
  ctx.watchlistMeta['yugioh-1'] = meta; ctx.watchlist['yugioh-1'] = 1;
  assert.equal(ctx.printingFor(card.printings, ctx.wallOpen(ctx.collectionWallRow({ id: 'yugioh-1' }))), shown);
  assert.equal(ctx.savedYgoSnapshot(detailCard([otherPack]), 'yugioh-1', meta).image, '', '認不出來時也不借圖');
  const store = {}; vm.runInNewContext(read('collection-store.js'), store); const CS = store.CollectionStore;
  const item = CS.itemsFromLegacy([], { 'yugioh-1': 1 }, { 'yugioh-1': meta })[0]; assert.equal(item.printingId, id);
  const backup = CS.parseBackup(JSON.stringify(CS.exportBackup([item]))).items[0]; assert.equal(backup.printingId, id);
  // 備份是另一次收錄：不合併，兩邊的金額不混在一起
  const mine = { ...item, seriesId: 'yugioh-jp-7', printingId: 'jp-x', refJpy: 0 }, theirs = { ...backup, refJpy: 7777, cost: 444 }, plan = CS.planImport([mine], [theirs], false);
  assert.equal(plan.conflicts.length, 1); assert.equal(JSON.stringify(plan.items.map(i => [i.printingId, i.refJpy || 0, i.cost || 0])), '[["jp-x",0,0]]');
  const csv = `卡片 ID,數量,系列 ID,遊戲,地區,印刷編號\nyugioh-1,1,${item.seriesId},yugioh,JP,${id}`; assert.equal(CS.parseImport(csv).items[0].printingId, id, 'CSV 也帶得回來');
});

test('正在看的不是收藏的那一次：張數、價格、移除都停用並寫明是哪一版；開關關著的收藏照舊', () => {
  const removed = [], said = [], ctx = uiContext(['savedYgoPrinting', 'heldOtherRelease', 'heldReleaseLabel', 'heldReleaseText', 'toggleFavorite'], { setWatchQuantity: (key, n) => removed.push([key, n]), hasCollectionNotes: () => false, announceLive: s => said.push(s), window: {} });
  const card = detailCard([normalSe, special, otherPack]), id = jpReleasePrinting(special).id, at = pid => ({ ...card, __printing: card.printings.find(p => p.id === pid) });
  ctx.watchlist['yugioh-1'] = 1; ctx.watchlistMeta['yugioh-1'] = { v: 1, printingId: id, region: 'JP', seriesId: 'yugioh-jp-100', rarity: 'SE', officialCardNumber: 'ALIN-JP001' };
  assert.equal(ctx.heldOtherRelease('yugioh-1', at(id)), null);
  for (const other of [jpReleasePrinting(normalSe).id, jpReleasePrinting(otherPack).id, 903]) {
    const held = ctx.heldOtherRelease('yugioh-1', at(other)); assert.equal(held.saved.id, id);
    assert.equal(ctx.heldReleaseText('yugioh-1', held), '你收藏的是：日版 · ALIN-JP001 · SE · SPECIAL RED Ver. · テストパック');
    ctx.renderedCards.set('yugioh-1', at(other)); assert.equal(ctx.toggleFavorite('yugioh-1'), false);
  }
  assert.deepEqual(removed, []); assert.match(said[0], /SPECIAL RED Ver\./);
  ctx.renderedCards.set('yugioh-1', { ...at(id), __collection: true }); ctx.toggleFavorite('yugioh-1'); assert.deepEqual(removed, [['yugioh-1', 0]], '在「我的收藏」可以移除');
  const off = { ...DETAIL.cards[0], __printing: DETAIL.cards[0].printings[2] };
  assert.equal(ctx.heldOtherRelease('yugioh-1', off).saved, null, '開關關掉後，日版收藏不會被當成別版改掉');
  ctx.watchlistMeta['yugioh-1'] = { v: 1, printingId: '901', region: 'JP', seriesId: 'yugioh-x' }; assert.equal(ctx.heldOtherRelease('yugioh-1', off), null);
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

test('收藏的日版收錄：首頁縮圖、清單只看存的那一次；換成別版時不留舊圖', () => {
  const other = { id: 'yugioh-1', game: 'yugioh', imageUrl: 'https://other' }, ctx = uiContext(['cardForWatch', 'applyItems'], { allKnownCards: () => [other], CS: { collectedQuantity: i => i.quantity, LIMITS: {}, nextPrintingAt: () => 'now' }, persistCollection: () => true, collectionStatus: () => {} });
  const saved = { v: 1, id: 'yugioh-1', game: 'yugioh', region: 'JP', seriesId: 'yugioh-jp-100', printingId: 'jp-a', image: 'https://a', version: 'RED Ver.', officialCardNumber: 'ALIN-JP001' };
  ctx.watchlistMeta['yugioh-1'] = saved; assert.equal(ctx.cardForWatch('yugioh-1').seriesId, 'yugioh-jp-100');
  for (const next of [{ printingId: 'jp-b', seriesId: 'yugioh-jp-100', region: 'JP' }, { seriesId: 'yugioh-us', region: 'US' }]) {
    ctx.watchlistMeta['yugioh-1'] = saved; ctx.applyItems([{ id: 'yugioh-1', quantity: 1, game: 'yugioh', ...next }]);
    const meta = ctx.watchlistMeta['yugioh-1']; assert.deepEqual([meta.printingId, meta.image, meta.version, meta.officialCardNumber], [next.printingId, undefined, undefined, undefined]);
  }
  ctx.watchlistMeta['yugioh-1'] = { ...saved, seriesId: 'yugioh-us' }; assert.equal(ctx.cardForWatch('yugioh-1'), other);
});

test('找不到當時的日版收錄：打開卡片時明說，不換成別版', () => {
  assert.match(UI, /lostRelease=pickSaved\|\|gid==='yugioh'&&!wantedPrinting&&\(jpWall\?Boolean\(options\.printingId\):\/\^jp-\/\.test\(options\.printingId\|\|''\)\)/);
  const view = UI.slice(UI.indexOf('    if(lostRelease){'), UI.indexOf("detailPainted('detail');return;"));
  assert.match(view, /找不到當時的收錄/); assert.doesNotMatch(view, /data-price|detailQuickShopsMarkup|data-head-collect|resilientImage/);
});

test('收錄編號只用收藏存得下的字元：「P+HR」「RED SPECIAL」匯入、同步不會被丟掉', () => {
  const store = {}; vm.runInNewContext(read('collection-store.js'), store);
  for (const r of [rel(1, 1, 1, 'A-JP001', 'P+HR'), special]) {
    const printingId = jpReleaseKey(r); assert.match(printingId, /^[A-Za-z0-9._:-]{1,128}$/);
    assert.equal(store.CollectionStore.normalizeItem({ id: 'yugioh-1', quantity: 1, game: 'yugioh', printingId }).printingId, printingId);
  }
});

test('卡片頁明說收錄讀得到、讀不到；關著時沒有這個欄位，讀不到不進快取，也不留卡片密碼當卡號', async () => {
  const get = async (flag, options) => setup(flag, options).ask('/api/cards/yugioh-1');
  const off = await get(undefined), on = await get('on'), bad = await get('on', { fail: /yugioh_jp_releases/ });
  assert.equal('jpWall' in off.body.data, false); assert.equal(on.body.data.jpWall, 'ready');
  assert.equal(bad.body.data.jpWall, 'unavailable'); assert.deepEqual(bad.puts, []);
  const jp = bad.body.data.printings.filter(p => p.region === 'JP');
  assert.deepEqual(jp.map(p => [p.id, p.localCardNumber, p.metadata.release]), [[901, 'ALIN-JP001', { unavailable: true }], [902, null, { unavailable: true }]]);
  assert.equal(bad.body.data.printings.find(p => p.region === 'US').metadata.release, undefined);
});

// 沒有印刷編號的舊收藏（匯出檔、舊同步）：和換成收錄之前的印刷比
const old = (id, seriesId, rarity, region = 'JP') => ({ id, cardId: 'yugioh-1', region, language: 'x', localCardNumber: `N-${id}`, rarity, seriesId, imageUrl: null, metadata: {} });
const legacyCard = (printings, releases, jpWall = 'ready') => ({ ...withJpReleases({ ...detail, printings }, releases), jpWall });

test('舊收藏對回原收錄：唯一才連；兩筆都符合就留給使用者選，不因為只剩一筆就指過去', () => {
  const ctx = uiContext(['ygoPrintingState', 'savedYgoSnapshot', 'cardSnapshot']), meta = { game: 'yugioh', region: 'JP', seriesId: 'jp-old', rarity: 'Super Rare' };
  const linked = rel(2, 1, 1, 'ALIN-JP001', 'SR', { printingId: 901 }), added = [normalSe, otherPack];
  const one = legacyCard([old(901, 'jp-old', 'Super Rare'), old(903, 'us', 'Rare', 'US')], [linked, ...added]);
  assert.equal(ctx.ygoPrintingState(one, meta).hit.id, 901);
  const snapshot = ctx.savedYgoSnapshot(one, 'yugioh-1', meta);
  assert.deepEqual([snapshot.printingId, snapshot.seriesId, snapshot.rarity, snapshot.officialCardNumber], ['901', 'jp-old', 'Super Rare', 'ALIN-JP001'], '連回去，原本存的系列、稀有度不改');
  // 901 已換成收錄、902 還是舊印刷：兩筆在舊站都符合，不能剩 902 就選它
  const two = ctx.ygoPrintingState(legacyCard([old(901, 'jp-old', 'Super Rare'), old(902, 'jp-old', 'Super Rare')], [linked, ...added]), meta);
  assert.equal(two.hit, null); assert.equal(two.unconfirmed, true); assert.deepEqual(two.candidates.map(p => p.id).sort(), [901, 902], '候選只列符合的');
  const kept = ctx.savedYgoSnapshot(legacyCard([old(901, 'jp-old', 'Super Rare'), old(902, 'jp-old', 'Super Rare')], [linked]), 'yugioh-1', { ...meta, image: 'https://mine' });
  assert.deepEqual([kept.printingId, kept.seriesId, kept.rarity, kept.image, kept.printingUnconfirmed], [undefined, 'jp-old', 'Super Rare', 'https://mine', true]);
  const us = [old(903, 'us', 'Rare', 'US'), old(904, 'us', 'Rare', 'US')];
  assert.equal(ctx.ygoPrintingState(legacyCard(us, added), { region: 'US', seriesId: 'us', rarity: 'Rare' }).hit, null, '美版同系列兩張也不猜');
  assert.equal(ctx.ygoPrintingState(legacyCard(us, added), { printingId: '904' }).hit.id, 904);
  assert.equal(ctx.ygoPrintingState(legacyCard([old(903, 'us', 'Rare', 'US')], added), { region: 'JP' }).hit, null, '舊站沒有日版時，補進來的收錄不拿來猜');
});

test('還沒確認版本（amb-same）：儲存的圖、收藏牆的圖都不借候選或整張卡的；開關關著照舊', () => {
  const ctx = uiContext(['ygoPrintingState', 'savedYgoSnapshot', 'cardSnapshot', 'collectionWallRow']), pair = [old(901, 'jp-old', 'SE'), old(902, 'jp-old', 'SE')];
  const linked = rel(2, 1, 1, 'ALIN-JP001', 'SE', { printingId: 901, rarityVersion: 'V' }), meta = { game: 'yugioh', region: 'JP', seriesId: 'jp-old', rarity: 'SE', officialCardNumber: 'OLD-JP999' };
  const borrowed = { imageUrl: 'https://img.test/901.png', metadata: { variantName: '別版' } }, card = { ...legacyCard(pair, [linked]), ...borrowed };
  for (const own of [{}, { image: 'https://mine', version: '我的' }]) {
    const kept = ctx.savedYgoSnapshot(card, 'yugioh-1', { ...meta, ...own });
    assert.deepEqual([kept.image, kept.version, kept.printingId, kept.printingUnconfirmed], [own.image || '', own.version || '', undefined, true]);
    ctx.watchlistMeta['yugioh-1'] = { ...kept, v: 1 };
    const row = ctx.collectionWallRow({ id: 'yugioh-1' }); assert.deepEqual([row.imageUrl, row.printings[0].imageUrl], [own.image || '', own.image || '']);
  }
  assert.equal(ctx.savedYgoSnapshot({ ...detail, printings: pair, ...borrowed }, 'yugioh-1', meta).image, borrowed.imageUrl);
});

test('退回相容版（rollback-main 的正確做法：認得編號、開關關著）：不開成別張、不能改金額，再打開就回到那一次', () => {
  const ctx = uiContext(['ygoPrintingState', 'heldOtherRelease', 'savedYgoSnapshot', 'cardSnapshot']), id = jpReleaseKey(special), stored = [old(901, 'jp-old', 'SE'), old(903, 'us', 'Rare', 'US')];
  const meta = { v: 1, game: 'yugioh', printingId: id, region: 'JP', seriesId: 'yugioh-jp-100', rarity: 'SE', version: 'SPECIAL RED Ver.', refJpy: 7777, cost: 444 }, off = { ...detail, printings: stored };
  const front = {}; vm.runInNewContext(OLD_FRONT, front); assert.equal(front.ygoPrintingState(off, meta).unconfirmed, true, '反例成立：更舊的版本會改成請玩家選別張，所以不能退到它');
  ctx.watchlist['yugioh-1'] = 1; ctx.watchlistMeta['yugioh-1'] = meta;
  for (const p of stored) assert.deepEqual([ctx.heldOtherRelease('yugioh-1', { ...off, __printing: p })].map(h => [h.saved, h.unknown])[0], [null, true], '看哪一版都不能編輯');
  assert.deepEqual([ctx.savedYgoSnapshot(off, 'yugioh-1', meta)].map(s => [s.printingId, s.seriesId, s.version, s.printingUnconfirmed])[0], [id, 'yugioh-jp-100', 'SPECIAL RED Ver.', undefined]);
  assert.equal(ctx.ygoPrintingState(legacyCard(stored, [special]), meta).hit.id, id);
});

test('日版收錄編號暫時查不到（讀壞、開關關閉）：收藏照舊、不標未確認；真的不見才請使用者選', () => {
  const ctx = uiContext(['ygoPrintingState', 'savedYgoSnapshot', 'cardSnapshot']), meta = { game: 'yugioh', printingId: jpReleaseKey(special), region: 'JP', seriesId: 'yugioh-jp-100', rarity: 'SE', image: 'https://mine', version: 'V' };
  const stored = [old(901, 'jp-old', 'SE')];
  for (const card of [legacyCard(stored, null, 'unavailable'), { ...detail, printings: stored }]) {
    assert.equal(ctx.ygoPrintingState(card, meta).unknown, true);
    const kept = ctx.savedYgoSnapshot(card, 'yugioh-1', meta);
    assert.deepEqual([kept.printingId, kept.image, kept.version, kept.printingUnconfirmed], [meta.printingId, 'https://mine', 'V', undefined]);
  }
  assert.equal(ctx.ygoPrintingState(legacyCard(stored, [otherPack]), meta).unconfirmed, true);
  assert.match(UI, /if\(card\.jpWall==='unavailable'\)throw Error/, '讀不到時不寫進收藏');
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
test('標記只認一個 jpwall=1；重複、矛盾、寫法不同都當成沒帶，Node 伺服器和 Worker 用同一個判斷', async () => {
  const on = setup('on'), plain = await on.raw('/api/cards/yugioh-1');
  for (const query of ['jpwall', 'jpwall=', 'jpwall=0', 'jpwall=true', 'jpwall=01', 'jpwall=1x', 'JPWALL=1', 'jpwall=1&jpwall=0', 'jpwall=0&jpwall=1', 'jpwall=1&jpwall=1']) {
    assert.equal(jpWallAsked(new URL(`https://x.test/?${query}`)), false, query);
    assert.deepEqual((await on.raw(`/api/cards/yugioh-1?${query}`)).keys, plain.keys, query);
  }
  for (const query of ['jpwall=1', 'open=1&jpwall=1', 'jpwall=%31']) assert.equal(jpWallAsked(new URL(`https://x.test/?${query}`)), true, query);
  assert.match(read('server.mjs'), /jpReleases:jpWallAsked\(new URL\(req\.url,/);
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
  const ui = read('ui-enhancements.js').replace(/\r\n/g, '\n'), code = ui.slice(ui.indexOf('async function fetchCard('), ui.indexOf('async function resolveCollectionEntry('));
  const bodies = { off: (await setup(undefined).ask('/api/cards/yugioh-1')).body, on: (await setup('on').ask('/api/cards/yugioh-1')).body };
  const open = async ({ cached, server, catalog, release = false, offline = false, game = 'yugioh' }) => {
    const asked = [], box = { C: { series: catalog === 'on' ? [{ id: 'yugioh-us' }, { id: 'yugioh-jp-100' }] : catalog === 'off' ? [{ id: 'yugioh-us' }] : undefined }, cardGameId: card => card.game };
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
    if (state === 'unavailable') assert.ok(data.printings.filter(p => p.region === 'JP').every(p => p.metadata.release?.unavailable) && data.printings.some(p => p.region === 'US' && !p.metadata.release), label);
  }
  assert.deepEqual((await open({ cached: 'off', server: 'on', catalog: 'on', offline: true })).slice(0, 2), ['unavailable', 'default,reload'], '重讀時斷線');
  assert.deepEqual((await open({ server: 'off', catalog: 'on', game: 'pokemon' })).slice(0, 2), ['legacy', 'default'], '別的遊戲不多讀');
});
