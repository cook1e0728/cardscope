// docs/YUGIOH_TO_IP2_PLAN.md 的程式部分：遊戲王的寫入端、主庫 RPC 補第二庫、快照與腳本。HTTP 層的讀取行為在 test/second-db.test.mjs。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canonicalizeCatalog, cardImageFields, hotCardRowsFromIds, loadHotCardRows, loadSecondHealthSnapshot, mergeHealthSnapshots } from '../providers/catalog-core.mjs';
import { syncCatalog } from '../providers/catalog-sync.mjs';
import { cacheYugiohImages, yugiohImageStatus } from '../providers/image-cache.mjs';
import { buildPageCsp } from '../providers/http-security.mjs';
import { findSourcesForImageUrl } from '../providers/source-policy.mjs';
import { createSnapshotGenerator } from '../providers/kv-snapshots.mjs';
import { createWorkerHandler } from '../worker/index.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('mergeHealthSnapshots: second-project games win, totals are recomputed, orphans add up; no second snapshot leaves main untouched', () => {
  const main = { totalCards: 15, totalPrintings: 30, games: { pokemon: { cards: 10, totalPrintings: 20 }, yugioh: { cards: 5, totalPrintings: 10 } }, orphans: { a: 1 }, metricStatus: { images: 'x' } };
  const second = { games: { yugioh: { cards: 3, totalPrintings: 6 }, 'union-arena': { cards: 2, totalPrintings: 4 }, pokemon: { cards: 99 } }, orphans: { a: 2, b: 1 } };
  const merged = mergeHealthSnapshots(main, second);
  assert.deepEqual([merged.games.pokemon.cards, merged.games.yugioh.cards, merged.games['union-arena'].cards], [10, 3, 2]);
  assert.equal(merged.totalCards, 15);
  assert.equal(merged.totalPrintings, 30);
  assert.deepEqual(merged.orphans, { a: 3, b: 1 });
  assert.deepEqual(merged.metricStatus, { images: 'x' });
  assert.equal(mergeHealthSnapshots(main, null), main);
  assert.equal(mergeHealthSnapshots(main, []), main, 'an unexpected answer shape is ignored');
  const legacy = mergeHealthSnapshots({ totalCards: 5, games: { yugioh: { cards: 5 } } }, { games: { yugioh: { cards: 1 } } });
  assert.equal(legacy.totalCards, 1);
  assert.equal('totalPrintings' in legacy, false, 'the legacy snapshot has no printing total to invent');
});

test('loadSecondHealthSnapshot: v2 first, legacy second, null when both fail', async () => {
  const calls = [];
  const v2 = await loadSecondHealthSnapshot(async path => { calls.push(path); return { ok: path }; }, {});
  assert.deepEqual(v2, { ok: '/rpc/catalog_health_snapshot_v2' });
  const legacy = await loadSecondHealthSnapshot(async path => { if (path.endsWith('_v2')) throw new Error('SUPABASE_404:'); return { ok: path }; }, {});
  assert.deepEqual(legacy, { ok: '/rpc/catalog_health_snapshot' });
  const saved = console.error;
  console.error = () => {};
  try { assert.equal(await loadSecondHealthSnapshot(async () => { throw new Error('boom'); }, {}), null); } finally { console.error = saved; }
});

test('hotCardRowsFromIds: each id is read from its own project in ranking order; a failing second project drops only its ids', async () => {
  const asked = [];
  const fetchRows = async (path, db) => {
    asked.push([path.split('?')[0], db, new URL(path, 'http://x').searchParams.get('id') || new URL(path, 'http://x').searchParams.get('card_id')]);
    if (db === 'ip2') throw new Error('SECOND_DOWN');
    if (path.startsWith('/tcg_cards')) return [{ id: 'pokemon-1', name_zh: '皮卡丘', name_ja: null, name_en: null, official_card_number: '025', game_id: 'pokemon', series_id: null }];
    return [];
  };
  const saved = console.error;
  console.error = () => {};
  let rows;
  try { rows = await hotCardRowsFromIds(['yugioh-ygoprodeck-1', 'pokemon-1'], fetchRows, { secondDbConfigured: true }); } finally { console.error = saved; }
  assert.deepEqual(rows.map(row => [row.card_id, row.card_number, row.game]), [['pokemon-1', '025', 'pokemon']]);
  assert.ok(asked.filter(([, db]) => db === 'main').every(([, , ids]) => !ids.includes('yugioh')));
  assert.ok(asked.filter(([, db]) => db === 'ip2').every(([, , ids]) => !ids.includes('pokemon')));
  asked.length = 0;
  await hotCardRowsFromIds(['yugioh-ygoprodeck-1'], fetchRows, { secondDbConfigured: false });
  assert.equal(asked.length, 0, 'an unconfigured second project is never asked');
});

test('loadHotCardRows: only a missing id function (404) falls back to card_hot_top; other errors propagate', async () => {
  const body = { p_days: 7, p_limit: 12, p_min: 3 };
  const seen = [];
  const missing = async path => { seen.push(path); if (path.endsWith('_ids')) throw new Error('SUPABASE_404:{"code":"PGRST202"}'); return [{ card_id: 'pokemon-1' }]; };
  assert.deepEqual(await loadHotCardRows(missing, body), [{ card_id: 'pokemon-1' }]);
  assert.deepEqual(seen, ['/rpc/card_hot_top_ids', '/rpc/card_hot_top']);
  await assert.rejects(loadHotCardRows(async () => { throw new Error('SUPABASE_500:boom'); }, body), /SUPABASE_500/);
});

test('syncCatalog: yugioh writes data tables to the second project, sync runs stay on main, browse keys are rebuilt on both', async () => {
  const calls = [];
  const db = async (path, options = {}) => {
    calls.push([path.split('?')[0], options.db ?? 'main']);
    if (path.startsWith('/catalog_sync_runs') && options.method === 'POST') return [{ id: 7 }];
    if (path.startsWith('/rpc/browse_keys_stale')) return [];
    return null;
  };
  const saved = globalThis.fetch;
  const body = path => (path.includes('cardsets') ? [{ set_name: 'LOB', set_code: 'LOB', tcg_date: '2002-03-08', num_of_cards: 1 }] : { data: [{ id: 89631139, name: 'Blue-Eyes White Dragon', type: 'Normal Monster', card_sets: [{ set_name: 'LOB', set_code: 'LOB-EN001', set_rarity: 'Ultra Rare' }], card_images: [{ id: 89631139, image_url_small: 'https://x/1.jpg' }] }] });
  globalThis.fetch = async url => new Response(JSON.stringify(body(String(url))), { status: 200, headers: { 'content-type': 'application/json' } });
  try { await syncCatalog(db, { providers: ['yugioh'] }); } finally { globalThis.fetch = saved; }
  const tables = path => calls.filter(([name]) => name === path);
  assert.ok(tables('/tcg_cards').length && tables('/tcg_cards').every(([, target]) => target === 'ip2'), 'cards are read and written in the second project');
  assert.ok(tables('/tcg_printings').every(([, target]) => target === 'ip2'));
  assert.ok(tables('/tcg_series').every(([, target]) => target === 'ip2'));
  assert.ok(tables('/catalog_sync_runs').length >= 2 && tables('/catalog_sync_runs').every(([, target]) => target === 'main'), 'run bookkeeping stays on main');
  assert.deepEqual(tables('/rpc/browse_keys_stale').map(([, target]) => target).sort(), ['ip2', 'main']);
});

test('cacheYugiohImages: tables go to the second project, the image file goes to R2 and is served from img.cardseektcg.com', async () => {
  const saved = { fetch: globalThis.fetch, account: process.env.CF_ACCOUNT_ID, token: process.env.CF_API_TOKEN };
  process.env.CF_ACCOUNT_ID = 'acct';
  process.env.CF_API_TOKEN = 'r2-key';
  const fetched = [], calls = [];
  globalThis.fetch = async (url, init = {}) => {
    fetched.push([String(url), init.method || 'GET']);
    return String(url).startsWith('https://images.ygoprodeck.com/') ? new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/jpeg' } }) : new Response('{}', { status: 200 });
  };
  const db = async (path, options = {}) => {
    calls.push([path.split('?')[0], options.db ?? null, options.method || 'GET', options.body]);
    if (options.method) return null;
    if (path.startsWith('/tcg_cards')) return [{ id: 'yugioh-ygoprodeck-1', provider_id: '1' }];
    return [];
  };
  try {
    const stats = await cacheYugiohImages(db, { concurrency: 1 });
    assert.equal(stats.written, 1);
    assert.ok(calls.length >= 5 && calls.every(([, target]) => target === 'ip2'), 'every table call carries db: ip2');
    const publicUrl = 'https://img.cardseektcg.com/yugioh/1.jpg';
    assert.ok(findSourcesForImageUrl(publicUrl).includes('cardscope-yugioh-cache') && buildPageCsp().includes(' https://img.cardseektcg.com '), 'the page may show it');
    assert.ok(calls.some(([path, , method, body]) => path === '/tcg_printings' && method === 'PATCH' && JSON.parse(body).image_url === publicUrl));
    assert.ok(calls.some(([path, , method, body]) => path === '/card_images' && method === 'POST' && JSON.parse(body)[0].image_url === publicUrl));
    assert.ok(fetched.some(([url, method]) => method === 'PUT' && url === 'https://api.cloudflare.com/client/v4/accounts/acct/r2/buckets/cardseek-yugioh-images/objects/yugioh/1.jpg'), 'the file is uploaded to R2');
    const pageCalls = [];
    const status = await yugiohImageStatus(async (path, { db: target }) => { pageCalls.push([path, target]); return { data: [], total: path.startsWith('/tcg_cards') ? 5 : 2 }; });
    assert.deepEqual(status, { total: 5, cached: 2, missing: 3 });
    assert.ok(pageCalls.length === 2 && pageCalls.every(([path, target]) => target === 'ip2' && path.endsWith('&limit=1')), 'two count requests, no table scan');
  } finally {
    globalThis.fetch = saved.fetch;
    for (const [name, value] of [['CF_ACCOUNT_ID', saved.account], ['CF_API_TOKEN', saved.token]]) value === undefined ? delete process.env[name] : (process.env[name] = value);
  }
});

test('coverage snapshot: the series baseline is read from both projects; a failing second project marks the series unknown but keeps the main rows', async () => {
  const hosts = [];
  const make = failSecond => createSnapshotGenerator({
    env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'k1', SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'k2' },
    fetchFn: async input => {
      const url = new URL(String(input?.url || input));
      if (url.pathname.endsWith('/tcg_series') && url.searchParams.get('select')?.startsWith('id,gameId:game_id')) {
        hosts.push(url.host);
        if (failSecond && url.host.startsWith('ip2')) return new Response('{"message":"boom"}', { status: 500 });
      }
      return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } });
    },
    retryDelayMs: 1
  });
  const saved = console.error;
  console.error = () => {};
  try {
    const ok = await make(false).computeCatalogCoverageSnapshot();
    assert.deepEqual([...new Set(hosts)].sort(), ['ip2.example.test', 'main.example.test']);
    assert.equal(ok.data.baselineRegistry.seriesStatus, 'complete');
    const degraded = await make(true).computeCatalogCoverageSnapshot();
    assert.equal(degraded.data.baselineRegistry.seriesStatus, 'unknown');
  } finally { console.error = saved; }
});

test('worker: with SECOND_DB_ENABLED=false yugioh and union-arena pages fall back to the home page SEO, other games keep theirs', async () => {
  const html = '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>CardSeek</title></head><body></body></html>';
  const canonical = async (game, flag, keys = true) => {
    const worker = createWorkerHandler({ fetchFn: () => { throw new Error('no network'); }, edgeCache: null });
    const response = await worker.fetch(new Request('https://cardseektcg.com/?game=' + game), { PUBLIC_BASE_URL: 'https://cardseektcg.com', SECOND_DB_ENABLED: flag, ...(keys ? { SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'k2' } : {}), ASSETS: { async fetch() { return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } }); } } });
    return (await response.text()).match(/<link rel="canonical" href="([^"]*)">/)?.[1];
  };
  assert.equal(await canonical('yugioh', undefined), 'https://cardseektcg.com/?game=yugioh');
  for (const game of ['yugioh', 'union-arena']) assert.equal(await canonical(game, 'false'), 'https://cardseektcg.com/', game);
  assert.equal(await canonical('pokemon', 'false'), 'https://cardseektcg.com/?game=pokemon');
  for (const game of ['yugioh', 'union-arena']) assert.equal(await canonical(game, undefined, false), 'https://cardseektcg.com/', game + ' without the second project keys');
});

test('migration card_hot_top_ids returns ranked ids only (no counts, no tcg_cards join) to service_role', async () => {
  const sql = await read('../supabase/migrations/20261202090000_card_hot_top_ids.sql');
  assert.match(sql, /create or replace function public\.card_hot_top_ids\(p_days integer default 7, p_limit integer default 12, p_min integer default 3\)\s+returns table \(card_id text\)/i);
  assert.ok(!/tcg_cards/.test(sql.replace(/--.*$/gm, '')), 'no join with the main project card table');
  assert.match(sql, /order by sum\(\(e\.value #>> '\{\}'\)::bigint\) desc, e\.key/);
  assert.match(sql, /revoke all on function public\.card_hot_top_ids\(integer, integer, integer\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.card_hot_top_ids\(integer, integer, integer\) to service_role;/i);
});

test('apply-yugioh-zh-aliases sends its SQL to the second project and refuses writes unless asked', async () => {
  const { sql } = await import('../scripts/apply-yugioh-zh-aliases.mjs');
  const saved = { fetch: globalThis.fetch, token: process.env.SUPABASE_ACCESS_TOKEN_IP2, mainToken: process.env.SUPABASE_ACCESS_TOKEN }, urls = [], auth = [];
  process.env.SUPABASE_ACCESS_TOKEN_IP2 = 'ip2-token';
  process.env.SUPABASE_ACCESS_TOKEN = 'main-token';
  globalThis.fetch = async (url, options) => { urls.push(String(url)); auth.push(options.headers.Authorization); return new Response('[{"updated":1}]', { status: 201 }); };
  try {
    assert.deepEqual(await sql('select 1'), [{ updated: 1 }]);
    assert.deepEqual(await sql('update public.tcg_cards set name_zh = null', true), [{ updated: 1 }]);
    await assert.rejects(sql('update public.tcg_cards set name_zh = null'), /READ_ONLY_REFUSED/);
    assert.deepEqual(urls, Array(2).fill('https://api.supabase.com/v1/projects/kcqtmmurmggitbivonll/database/query'));
    assert.deepEqual(auth, Array(2).fill('Bearer ip2-token'), 'the second organization token is used, never the main one');
  } finally {
    globalThis.fetch = saved.fetch;
    saved.token === undefined ? delete process.env.SUPABASE_ACCESS_TOKEN_IP2 : (process.env.SUPABASE_ACCESS_TOKEN_IP2 = saved.token);
    saved.mainToken === undefined ? delete process.env.SUPABASE_ACCESS_TOKEN : (process.env.SUPABASE_ACCESS_TOKEN = saved.mainToken);
  }
});

test('coverage snapshot: UNION ARENA rows and yugioh series present in both projects do not break the baselines', async () => {
  const row = (id, gameId) => ({ id, gameId, region: 'US', language: 'en-US', providerId: id, sourceUrl: null, updatedAt: null, metadata: {} });
  const rows = { main: [row('yugioh-ygoprodeck-lob', 'yugioh')], ip2: [row('yugioh-ygoprodeck-lob', 'yugioh'), row('union-arena-s1', 'union-arena')] };
  const generator = createSnapshotGenerator({
    env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'k1', SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'k2' },
    fetchFn: async input => {
      const url = new URL(String(input?.url || input));
      const isSeries = url.pathname.endsWith('/tcg_series') && url.searchParams.get('select')?.startsWith('id,gameId:game_id');
      return new Response(JSON.stringify(isSeries ? rows[url.host.startsWith('ip2') ? 'ip2' : 'main'] : []), { status: 200, headers: { 'content-type': 'application/json' } });
    },
    retryDelayMs: 1
  });
  const saved = console.error;
  console.error = () => {};
  try {
    const { data } = await generator.computeCatalogCoverageSnapshot();
    assert.equal(data.errors.baselines, null, 'no UNKNOWN_GAME for union-arena, no DUPLICATE_SERIES_SCOPE for yugioh');
    assert.equal(data.baselineRegistry.seriesStatus, 'complete');
  } finally { console.error = saved; }
});

test('mergeHealthSnapshots: a legacy second snapshot without per-game printing totals leaves the printing total unknown, not undercounted', () => {
  const main = { totalCards: 15, totalPrintings: 30, games: { pokemon: { cards: 10, totalPrintings: 20 }, yugioh: { cards: 5, totalPrintings: 10 } } };
  const merged = mergeHealthSnapshots(main, { games: { yugioh: { cards: 3 } } });
  assert.equal(merged.totalCards, 13);
  assert.equal('totalPrintings' in merged, false);
  assert.equal(mergeHealthSnapshots(main, { games: { yugioh: { cards: 3, totalPrintings: 6 } } }).totalPrintings, 26);
});

// Worker side: the read API of providers/read-api.mjs behind worker/index.mjs, with one fetch stub answering both projects by host.
function workerWith({ failSecond = false, kv = null, extraEnv = {} } = {}) {
  const calls = [];
  const fetchFn = async input => {
    const url = new URL(String(input?.url || input));
    const second = url.host.startsWith('ip2');
    const name = url.pathname.split('/').at(-1);
    calls.push([second ? 'ip2' : 'main', name]);
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });
    if (second && failSecond) return json({ message: 'boom' }, 500);
    if (name === 'card_hot_top_ids') return json([{ card_id: 'yugioh-ygoprodeck-1' }, { card_id: 'pokemon-s1-001' }]);
    if (name === 'tcg_cards') return json(second ? [{ id: 'yugioh-ygoprodeck-1', name_zh: '青眼白龍', game_id: 'yugioh', series_id: null }] : [{ id: 'pokemon-s1-001', name_zh: '皮卡丘', game_id: 'pokemon', series_id: null }]);
    if (name === 'catalog_health_snapshot_v2') return json({ totalCards: second ? 3 : 10, totalPrintings: second ? 6 : 20, games: second ? { yugioh: { cards: 3, totalPrintings: 6 } } : { pokemon: { cards: 10, totalPrintings: 20 } } });
    return json([]);
  };
  const handler = createWorkerHandler({ fetchFn, edgeCache: null });
  const env = { PUBLIC_BASE_URL: 'https://cardseektcg.com', SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'k1', SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'k2', ...(kv ? { SNAPSHOT_KV: kv } : {}), ...extraEnv };
  const get = async path => { const response = await handler.fetch(new Request('https://cardseektcg.com' + path), env); return { status: response.status, body: await response.json().catch(() => null), cache: response.headers.get('cache-control') }; };
  return { get, count: name => calls.filter(([, n]) => n === name).length };
}

test('worker: hot cards missing the second project cards are served uncached and never saved as the last good snapshot; a complete list is cached and saved', async () => {
  const saved = [];
  const kv = { async get() { return null; }, async put(key) { saved.push(key); } };
  const down = workerWith({ failSecond: true, kv });
  const saver = console.error;
  console.error = () => {};
  try {
    const first = await down.get('/api/hot-cards');
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.data.map(row => row.cardId), ['pokemon-s1-001']);
    assert.equal(first.cache, 'no-store');
    await down.get('/api/hot-cards');
    assert.equal(down.count('card_hot_top_ids'), 2, 'not kept in the snapshot cache');
    assert.ok(!saved.includes('lastgood:v1:hot-cards'), 'not stored as the last good snapshot');
    const up = workerWith({ kv });
    const ok = await up.get('/api/hot-cards');
    assert.deepEqual(ok.body.data.map(row => row.cardId), ['yugioh-ygoprodeck-1', 'pokemon-s1-001']);
    assert.match(ok.cache, /max-age=60/);
    await up.get('/api/hot-cards');
    assert.equal(up.count('card_hot_top_ids'), 1, 'a complete list is cached');
    assert.ok(saved.includes('lastgood:v1:hot-cards'));
  } finally { console.error = saver; }
});

test('worker: a catalog health snapshot without the second project is partial and not cached; with it, it is merged and cached', async () => {
  const saver = console.error;
  console.error = () => {};
  try {
    const down = workerWith({ failSecond: true });
    const first = (await down.get('/api/catalog/health')).body.data;
    assert.equal(first.cache.status, 'partial');
    assert.equal(first.totalCards, 10);
    await down.get('/api/catalog/health');
    assert.equal(down.count('catalog_health_snapshot_v2'), 4, 'main asked again on the second request (two projects x two requests)');
    const up = workerWith();
    const ok = (await up.get('/api/catalog/health')).body.data;
    assert.equal(ok.totalCards, 13);
    await up.get('/api/catalog/health');
    assert.equal(up.count('catalog_health_snapshot_v2'), 2, 'a merged snapshot is cached');
  } finally { console.error = saver; }
});

test('worker: SECOND_DB_ENABLED=false with the second project keys present answers 503 for a second-project game and asks nobody', async () => {
  const worker = workerWith({ extraEnv: { SECOND_DB_ENABLED: 'false' } });
  const response = await worker.get('/api/cards?game=yugioh');
  assert.equal(response.status, 503);
  assert.equal(worker.count('browse_cards_page'), 0);
});

test('sitemaps: a failing second project fails the whole snapshot (the stored one stays); series present in both projects are listed once', async () => {
  const series = [{ id: 'yugioh-ygoprodeck-lob', game_id: 'yugioh', region: 'US', official_code: 'LOB', name_zh: null, name_ja: null, name_en: 'LOB', name_ko: null, updated_at: '2026-01-01T00:00:00Z' }];
  const make = failSecond => createSnapshotGenerator({
    env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'k1', SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'k2', PUBLIC_BASE_URL: 'https://cardseektcg.com' },
    fetchFn: async input => {
      const url = new URL(String(input?.url || input));
      if (failSecond && url.host.startsWith('ip2')) return new Response('{"message":"boom"}', { status: 500 });
      return new Response(JSON.stringify(url.pathname.endsWith('/tcg_series') ? series : []), { status: 200, headers: { 'content-type': 'application/json' } });
    },
    retryDelayMs: 1
  });
  const saver = console.error;
  console.error = () => {};
  try {
    await assert.rejects(make(true).computeSitemapsSnapshot());
    const ok = await make(false).computeSitemapsSnapshot();
    assert.equal(ok.series.split('<loc>').length - 1, 1, 'one URL for the shared series');
  } finally { console.error = saver; }
});

test('遊戲王主圖優先用 card_images 快取圖，寶可夢維持 printing 圖優先', async () => {
  const cacheUrl = 'https://main.example.supabase.co/storage/v1/object/public/card-images/yugioh/89631139.jpg';
  const konamiUrl = 'https://www.db.yugioh-card.com/yugiohdb/get_image.action?type=1&osplang=1&cid=4007&ciid=18&enc=x';
  const ygoCard = {
    id: 'yugioh-ygoprodeck-89631139',
    canonicalId: 'yugioh-ygoprodeck-89631139',
    game: 'yugioh',
    seriesId: 'yugioh-ygoprodeck-lob',
    officialCardNumber: 'LOB-001',
    images: [{ imageUrl: cacheUrl, source: 'cardscope-yugioh-cache', imageRightsStatus: 'not-provided' }],
    printings: [{ id: 'p1', cardId: 'yugioh-ygoprodeck-89631139', region: 'JP', language: 'ja', source: 'yugioh-neuron', imageUrl: konamiUrl, imageRightsStatus: 'not-provided' }]
  };
  assert.equal(cardImageFields(ygoCard, ygoCard.printings).imageUrl, cacheUrl);
  assert.equal(canonicalizeCatalog({ cards: [ygoCard] }).cards[0].imageUrl, cacheUrl);

  const pkmPrinting = 'https://assets.tcgdex.net/jp/sv2a/001/low.webp';
  const pkmCard = {
    id: 'pokemon-sv2a-001',
    canonicalId: 'pokemon-sv2a-001',
    game: 'pokemon',
    seriesId: 'pokemon-jp-sv2a',
    officialCardNumber: '001/165',
    images: [{ imageUrl: 'https://cache.example/pkm.jpg', source: 'tcgdex', imageRightsStatus: 'not-provided' }],
    printings: [{ id: 'p2', cardId: 'pokemon-sv2a-001', region: 'JP', language: 'ja', source: 'tcgdex', imageUrl: pkmPrinting, imageRightsStatus: 'not-provided' }]
  };
  assert.equal(cardImageFields(pkmCard, pkmCard.printings).imageUrl, pkmPrinting);
  assert.equal(canonicalizeCatalog({ cards: [pkmCard] }).cards[0].imageUrl, pkmPrinting);

  const hotRows = await hotCardRowsFromIds(['yugioh-ygoprodeck-89631139', 'pokemon-sv2a-001'], async (path) => {
    if (path.startsWith('/tcg_cards')) {
      return path.includes('yugioh')
        ? [{ id: 'yugioh-ygoprodeck-89631139', name_zh: '青眼白龍', name_ja: null, name_en: 'Blue-Eyes White Dragon', official_card_number: 'LOB-001', game_id: 'yugioh', series_id: null }]
        : [{ id: 'pokemon-sv2a-001', name_zh: '妙蛙種子', name_ja: null, name_en: 'Bulbasaur', official_card_number: '001/165', game_id: 'pokemon', series_id: null }];
    }
    if (path.startsWith('/tcg_printings')) {
      return path.includes('yugioh')
        ? [{ card_id: 'yugioh-ygoprodeck-89631139', local_card_number: 'LOB-001', image_url: konamiUrl }]
        : [{ card_id: 'pokemon-sv2a-001', local_card_number: '001/165', image_url: pkmPrinting }];
    }
    if (path.startsWith('/card_images')) {
      return path.includes('yugioh')
        ? [{ card_id: 'yugioh-ygoprodeck-89631139', image_url: cacheUrl }]
        : [{ card_id: 'pokemon-sv2a-001', image_url: 'https://cache.example/pkm.jpg' }];
    }
    return [];
  }, { secondDbConfigured: true });
  assert.equal(hotRows.find(r => r.card_id === 'yugioh-ygoprodeck-89631139').image_url, cacheUrl);
  assert.equal(hotRows.find(r => r.card_id === 'pokemon-sv2a-001').image_url, pkmPrinting);
});
