import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createReadApi } from '../providers/read-api.mjs';
import { yugiohJpWallOn } from '../providers/yugioh-jp-wall.mjs';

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

function setup(flag, { fail = null } = {}) {
  const calls = [], keys = [], puts = [];
  const env = { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'k', SUPABASE2_URL: 'https://two.test', SUPABASE2_SERVICE_KEY: 'k', ...(flag === undefined ? {} : { YUGIOH_JP_WALL: flag }) };
  const fetchFn = async input => {
    const url = String(input?.url || input); calls.push(url);
    if (fail?.test(url)) return new Response('{"message":"x"}', { status: 500 });
    const body = url.includes('/yugioh_jp_packs') ? PACKS.filter(p => !/pid=eq/.test(url) || url.includes(`pid=eq.${p.pid}`))
      : url.includes('/yugioh_jp_releases') ? (url.includes('card_id=') ? RELEASES.filter(r => r.cardId === 'yugioh-1') : url.includes('pid=eq.100') ? RELEASES : [])
      : url.includes('/rpc/get_card_detail') ? DETAIL
      : url.includes('/rpc/') ? { cards: [], printings: [], images: [], total: 0 }
      : url.includes('/tcg_games') ? [url.startsWith('https://two') ? { id: 'yugioh', nameZh: '遊戲王' } : { id: 'pokemon', nameZh: '寶可夢' }]
      : url.includes('/tcg_series') && url.startsWith('https://two') ? [US_SERIES].filter(row => !/[?&]id=eq/.test(url) || url.includes(`id=eq.${row.id}&`))
      : url.includes('/tcg_cards') && /canonicalId/.test(url) ? [1, 2, 3].map(cardRow) : [];
    return Response.json(body, { headers: { 'content-range': `0-0/${Array.isArray(body) ? body.length : 1}` } });
  };
  const edgeCache = { match: async r => { keys.push(r.url); }, put: async (r, res) => { puts.push(r.url); await res.arrayBuffer(); } };
  const waits = [], api = createReadApi({ env, fetchFn, edgeCache });
  const ask = async path => {
    calls.length = keys.length = puts.length = 0;
    const url = new URL(`https://cardseektcg.com${path}`), op = /^\/api\/cards\/./.test(url.pathname) ? 'card-detail' : url.pathname.slice(5);
    const res = await api.handle(op, new Request(url), url, { waitUntil: p => waits.push(p) }, env);
    const body = await res.json(); await Promise.all(waits.splice(0));
    return { status: res.status, body, calls: [...calls], keys: [...keys], puts: [...puts] };
  };
  return { ask, api };
}
const wall = (extra = '') => `/api/cards?game=yugioh&series=yugioh-jp-100&region=JP&limit=48${extra}`;
const PATHS = ['/api/catalog', wall(), '/api/cards/yugioh-1', '/api/cards?game=yugioh&series=yugioh-us&region=US&limit=48', '/api/search?q=Card&region=JP'];

test('開關只認 on；沒設、空字串、false、1 都是關', () => {
  assert.equal(yugiohJpWallOn({ YUGIOH_JP_WALL: ' ON ' }), true);
  for (const value of [undefined, '', 'off', 'false', '1', 'true']) assert.equal(yugiohJpWallOn({ YUGIOH_JP_WALL: value }), false, String(value));
  assert.doesNotMatch(read('wrangler.toml'), /YUGIOH_JP_WALL/, '正式設定沒有這個開關');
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
  assert.deepEqual(jp.map(p => String(p.id)).sort(), ['901', '902', 'jp-1']);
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
  assert.match(js, /rarities=\(selectedPrinting\?\.metadata\?\.release\?\[selectedPrinting\.rarity\]:/);
  assert.match(js, /fallbacks:release\?\[\]:/);
});
