// 「你可能也在找」：自動（同系列／孿生系列、同一高階稀有度）＋策展（解析檔）合併去重；解析腳本的對應邏輯；/api/cards/:id/related 端點（假 Supabase）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { isHighRarity, pickAutoRelatedIds, relatedForCard, relatedSeriesIds, topRarityCode } from '../providers/card-related.mjs';
import { resolveGroups } from '../scripts/resolve-card-related-groups.mjs';

const printing = (cardId, over = {}) => ({ id: `p-${cardId}`, cardId, seriesId: 's-b', region: 'TW', language: 'zh-TW', localCardNumber: '174', rarity: 'BWR', rarityCode: 'BWR', imageUrl: `https://img.test/${cardId}.png`, imageRehostRequired: false, source: 'tcgdex', ...over });
const card = (id, over = {}) => ({ id, canonicalId: id, game: 'pokemon', seriesId: 's-b', officialCardNumber: '174', rarity: 'BWR', nameZh: `卡${id}`, printings: [printing(id)], ...over });

test('高階稀有度看 rarity-rankings 前四分之一；topRarityCode 取排名最前的拼法（含 Black White Rare）', () => {
  for (const code of ['MUR', 'BWR', 'UR', 'HR', 'SAR', 'Black White Rare', 'Special Illustration Rare']) assert.equal(isHighRarity('pokemon', code), true, code);
  for (const code of ['SR', 'AR', 'RR', 'R', 'C', '', null, '不存在']) assert.equal(isHighRarity('pokemon', code), false, String(code));
  assert.equal(isHighRarity('不存在的遊戲', 'SAR'), false);
  assert.equal(topRarityCode(card('a', { rarity: 'C', printings: [printing('a', { rarity: 'Black White Rare', rarityCode: null }), printing('a', { rarity: 'R', rarityCode: 'R' })] })), 'BWR');
  assert.equal(topRarityCode({ game: 'pokemon', printings: [] }), null);
});

test('孿生系列：同遊戲、同地區、同發售日的其他系列一起查；沒有發售日或地區不同的不算', () => {
  const series = [
    { id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' }, { id: 's-w', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' },
    { id: 'ja-w', game: 'pokemon', region: 'JP', releaseDate: '2025-06-20' }, { id: 's-old', game: 'pokemon', region: 'TW', releaseDate: '2025-01-01' },
    { id: 's-null', game: 'pokemon', region: 'TW', releaseDate: null }, { id: 'op', game: 'onepiece', region: 'TW', releaseDate: '2025-06-20' }
  ];
  assert.deepEqual(relatedSeriesIds(card('a'), series), ['s-b', 's-w']);
  assert.deepEqual(relatedSeriesIds(card('a', { printings: [printing('a'), printing('a', { seriesId: 'ja-w', region: 'JP' })] }), series), ['s-b', 'ja-w', 's-w']);
  assert.deepEqual(relatedSeriesIds(card('a', { seriesId: 'zzz', printings: [] }), series), ['zzz']);
});

test('自動挑選：同一高階稀有度、排除自己與同卡的其他版本、本系列在前、卡號由小到大；低階卡不挑', () => {
  const rows = [
    { cardId: 'w-174', seriesId: 's-w', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
    { cardId: 'b-174', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
    { cardId: 'b-100', seriesId: 's-b', rarity: 'Black White Rare', rarityCode: null, localCardNumber: '100' },
    { cardId: 'b-001', seriesId: 's-b', rarity: 'C', rarityCode: 'C', localCardNumber: '001' },
    { cardId: 'b-050', seriesId: 's-b', rarity: 'SAR', rarityCode: 'SAR', localCardNumber: '050' }
  ];
  assert.deepEqual(pickAutoRelatedIds(card('b-174'), rows, ['s-b', 's-w']), ['b-100', 'w-174']);
  assert.deepEqual(pickAutoRelatedIds(card('x', { rarity: 'R', printings: [printing('x', { rarity: 'R', rarityCode: 'R' })] }), rows, ['s-b']), []);
});

// 假資料庫：tcg_printings 回系列列、tcg_cards 回請求的 id（依 byId）。
const fakeDb = ({ printings = [], cards = {}, failCards = false } = {}) => {
  const calls = [];
  const fetchJson = async pathAndQuery => {
    calls.push(pathAndQuery);
    const params = new URLSearchParams(pathAndQuery.split('?')[1]);
    if (pathAndQuery.startsWith('/tcg_printings')) return printings;
    if (failCards) throw new Error('boom');
    return [...params.get('id').matchAll(/"([^"]+)"/g)].map(m => cards[m[1]]).filter(Boolean);
  };
  return { fetchJson, calls };
};
const series = [{ id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' }, { id: 's-w', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20' }];

test('relatedForCard：策展排前面、自動補後面，同一張卡的 TW／JP 版本只留一張，最多 8 張', async () => {
  const self = card('tw-b-174');
  const resolved = { cards: { 'tw-b-174': [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-w-174', 'tw-b-174'] }] } };
  const { fetchJson, calls } = fakeDb({
    printings: [
      { cardId: 'tw-w-174', seriesId: 's-w', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
      { cardId: 'ja-w-174', seriesId: 's-w', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' },
      { cardId: 'tw-b-175', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }
    ],
    cards: { 'tw-w-174': card('tw-w-174', { seriesId: 's-w' }), 'ja-w-174': card('ja-w-174', { canonicalId: 'tw-w-174', seriesId: 's-w', printings: [printing('ja-w-174', { region: 'JP' })] }), 'tw-b-175': card('tw-b-175') }
  });
  const result = await relatedForCard({ card: self, seriesList: series, fetchJson, resolved });
  assert.deepEqual(result.data.map(c => [c.id, c.reason, c.groupLabel]), [['tw-w-174', 'group', '黑白雙龍 BWR'], ['tw-b-175', 'auto', undefined]]);
  assert.deepEqual(result.meta, { groups: [{ id: 'bwr', label: '黑白雙龍 BWR' }] });
  assert.equal(result.data[0].rarity, 'BWR');
  assert.equal(result.data[0].imageUrl, 'https://img.test/tw-w-174.png');
  assert.ok(calls[0].includes('series_id=in.'), '自動來源只走 series_id 條件');
  assert.ok(!calls.some(c => /rarity=|lower\(/.test(c)), '不拿稀有度當資料庫條件（沒有索引）');

  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`c${i}`, card(`c${i}`)]));
  const big = await relatedForCard({ card: self, seriesList: series, ...fakeDb({ cards: many }), resolved: { cards: { 'tw-b-174': [{ groupId: 'g', label: 'G', cardIds: Object.keys(many) }] } } });
  assert.equal(big.data.length, 8);
});

test('relatedForCard：低階卡沒有自動來源（不查資料庫）；資料庫失敗時標 partial、不丟例外', async () => {
  const low = card('low', { rarity: 'R', printings: [printing('low', { rarity: 'R', rarityCode: 'R' })] });
  const quiet = fakeDb();
  assert.deepEqual(await relatedForCard({ card: low, seriesList: series, fetchJson: quiet.fetchJson, resolved: { cards: {} } }), { data: [], meta: { groups: [] } });
  assert.equal(quiet.calls.length, 0, '低階卡完全不查資料庫');
  // 高階卡查系列 printing 時，只要同稀有度的拼法（資料庫在 series_id 索引內就篩掉其他稀有度）。
  const hi = fakeDb();
  await relatedForCard({ card: card('tw-b-174'), seriesList: series, fetchJson: hi.fetchJson, resolved: { cards: {} } });
  const printingCall = hi.calls.find(c => c.startsWith('/tcg_printings'));
  assert.match(decodeURIComponent(printingCall), /or=\(rarity_code\.ilike\."bwr",rarity\.ilike\."bwr"/);
  const broken = await relatedForCard({ card: card('tw-b-174'), seriesList: series, ...fakeDb({ printings: [{ cardId: 'tw-b-175', seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }], failCards: true }), resolved: { cards: {} }, log: () => {} });
  assert.deepEqual([broken.data, broken.meta.partial], [[], true]);
});

test('resolveGroups：成員依 地區＋系列代碼＋卡號＋稀有度 對到 card id，同一張卡的各版本都能查到對方；對不到的成員列出原因', async () => {
  const requests = [];
  const fetchJson = async pathAndQuery => {
    requests.push(pathAndQuery);
    const params = new URLSearchParams(pathAndQuery.split('?')[1]);
    if (pathAndQuery.startsWith('/tcg_series')) {
      const key = `${params.get('region')}|${params.get('official_code')}`;
      return { 'eq.JP|ilike.SV11B': [{ id: 'ja-sv11b' }], 'eq.JP|ilike.SV11W': [{ id: 'ja-sv11w' }], 'eq.JP|ilike.SV11': [] }[key] || [];
    }
    if (pathAndQuery.startsWith('/tcg_printings')) {
      const series = params.get('series_id');
      if (series.includes('ja-sv11b')) return [{ cardId: 'ja-sv11b-174', rarity: 'BWR', rarityCode: 'BWR' }];
      if (series.includes('ja-sv11w')) return [{ cardId: 'ja-sv11w-174', rarity: 'BWR', rarityCode: 'BWR' }, { cardId: 'ja-sv11w-174x', rarity: 'SAR', rarityCode: 'SAR' }];
    }
    if (pathAndQuery.startsWith('/tcg_cards') && params.get('id')) return params.get('id').includes('sv11b') ? [{ id: 'ja-sv11b-174', canonicalId: 'tw-sv11b-174' }] : [{ id: 'ja-sv11w-174', canonicalId: 'tw-sv11w-174' }];
    if (pathAndQuery.startsWith('/tcg_cards')) return params.get('canonical_id').includes('sv11b') ? [{ id: 'tw-sv11b-174' }, { id: 'ja-sv11b-174' }] : [{ id: 'tw-sv11w-174' }, { id: 'ja-sv11w-174' }];
    return [];
  };
  const member = (setCode, over = {}) => ({ nameZh: setCode, region: 'JP', setCode, setCodeSystem: 'official-jp', number: '174', rarity: 'BWR', ...over });
  const { cards, resolved, unresolved } = await resolveGroups({
    groups: [
      { id: 'bwr', label: '黑白雙龍 BWR', members: [member('SV11B'), member('SV11W'), member('SV11', { nameZh: '找不到系列' }), member('SV11W', { number: '9', rarity: 'UR', nameZh: '稀有度不符' })] },
      { id: 'lonely', label: '只有一張', members: [member('SV11B')] }
    ],
    fetchJson
  });
  assert.deepEqual(resolved[0].members, ['tw-sv11b-174', 'tw-sv11w-174']);
  for (const id of ['tw-sv11b-174', 'ja-sv11b-174']) assert.deepEqual(cards[id], [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-sv11w-174'] }], id);
  for (const id of ['tw-sv11w-174', 'ja-sv11w-174']) assert.deepEqual(cards[id], [{ groupId: 'bwr', label: '黑白雙龍 BWR', cardIds: ['tw-sv11b-174'] }], id);
  assert.deepEqual(unresolved.map(u => [u.groupId, u.reason.replace(/（.*/, '')]), [['bwr', '找不到這個系列代碼'], ['bwr', '稀有度不符'], ['lonely', '只對到 1 個成員，不產生關聯']]);
  assert.ok(requests.every(r => !/^\/tcg_printings\?(?!.*series_id=)/.test(r)), '每次 printing 查詢都帶 series_id（走索引）');
});

const BAD_PORTS = new Set([6000, 6665, 6666, 6667, 6668, 6669, 10080]);
async function listen(httpServer) { for (;;) { await new Promise((resolve, reject) => { httpServer.once('error', reject); httpServer.listen(0, '127.0.0.1', resolve); }); const { port } = httpServer.address(); if (!BAD_PORTS.has(port)) return port; await close(httpServer); } }
async function close(httpServer) { if (httpServer?.listening) { httpServer.closeAllConnections?.(); await new Promise((resolve, reject) => httpServer.close(error => (error ? reject(error) : resolve()))); } }

test('GET /api/cards/:id/related（server.mjs＋假 Supabase）：回自動挑選的卡、帶快取標頭；找不到的卡 404', async () => {
  const self = card('pokemon-b-174'), other = card('pokemon-b-175');
  const mock = createServer((req, res) => {
    const url = new URL(req.url, 'http://mock-supabase'), name = url.pathname.split('/').at(-1), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      let payload = [];
      if (name === 'get_card_detail') {
        const id = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}').p_id;
        payload = id === self.id ? { cards: [self], series: [{ id: 's-b', game: 'pokemon', region: 'TW', releaseDate: '2025-06-20', nameZh: 'B' }], games: [{ id: 'pokemon', nameZh: '寶可夢' }] } : { cards: [], series: [], games: [] };
      } else if (name === 'tcg_printings') {
        payload = url.searchParams.get('series_id') ? [{ cardId: self.id, seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '174' }, { cardId: other.id, seriesId: 's-b', rarity: 'BWR', rarityCode: 'BWR', localCardNumber: '175' }] : [];
      } else if (name === 'tcg_cards') {
        payload = url.searchParams.get('id')?.includes(other.id) ? [other] : [];
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  const supabasePort = await listen(mock), probe = createServer(), appPort = await listen(probe);
  await close(probe);
  let app;
  try {
    app = spawn(process.execPath, ['server.mjs'], { cwd: new URL('..', import.meta.url), env: { ...process.env, PORT: String(appPort), SUPABASE_URL: `http://127.0.0.1:${supabasePort}`, SUPABASE_SERVICE_KEY: 'local-fixture-key', CATALOG_SYNC_ON_START: 'false', CARD_IMAGE_CACHE_ON_START: 'false' }, stdio: ['ignore', 'pipe', 'pipe'] });
    await new Promise((resolve, reject) => {
      let output = ''; const timer = setTimeout(() => reject(new Error(`server start timeout: ${output}`)), 8000);
      app.once('exit', (code, signal) => { clearTimeout(timer); reject(new Error(`server exited (${code ?? signal})`)); });
      app.stdout.on('data', chunk => { output += String(chunk); if (output.includes('CardScope is running')) { clearTimeout(timer); resolve(); } });
    });
    const ask = async id => { const response = await fetch(`http://127.0.0.1:${appPort}/api/cards/${id}/related`); return { status: response.status, cache: response.headers.get('cache-control'), body: await response.json() }; };
    const ok = await ask(self.id);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body.data.map(c => [c.id, c.reason, c.rarity]), [[other.id, 'auto', 'BWR']]);
    assert.match(ok.cache, /max-age=60/);
    assert.equal((await ask('pokemon-missing')).status, 404);
    assert.equal((await ask('a'.repeat(200))).status, 400);
  } finally {
    if (app && app.exitCode === null && app.signalCode === null) await new Promise(resolve => { app.once('exit', resolve); app.kill(); });
    await close(mock);
  }
});
