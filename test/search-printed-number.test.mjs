// 版本表印製卡號（只在第二庫：遊戲王、UNION ARENA）：Worker 與 server.mjs 兩條路徑都走完整的 /api/search。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createReadApi } from '../providers/read-api.mjs';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './helpers/test-server.mjs';

const make = (id, game, searchText, printings, extra = {}) => ({
  id, canonicalId: id, game, seriesId: `${game}-s`, officialCardNumber: id.split('-').at(-1), rarity: 'R',
  nameZh: null, nameJa: null, nameEn: id, nameKo: null, aliases: [], metadata: {}, searchText, ...extra,
  printings: printings.map(([localCardNumber, region = 'JP', rarity = 'R'], index) => ({ id: `${id}-${index}`, cardId: id, seriesId: extra.seriesId || `${game}-s`, region, language: region === 'JP' ? 'ja-JP' : 'en-US', localSetCode: 'S', localCardNumber, rarity, imageUrl: null, imageRehostRequired: false }))
});
const CARDS = {
  main: [
    make('pokemon-tcgplayer-ja-web1-038', 'pokemon', 'web1-038', [['038']], { officialCardNumber: '038' }),
    make('pokemon-tcgdex-tw-sv6a-090', 'pokemon', 'sv6a-090', [['SV6a-090', 'TW']]),
    make('onepiece-op05-nami', 'onepiece', 'nami', [['OP05-016']], { nameEn: 'Nami' }),
    make('pokemon-m2a-budew', 'pokemon', 'budew', [['M2a-001']], { nameEn: 'Budew', seriesId: 'pokemon-m2a' }),
    make('pokemon-sv2a-mew', 'pokemon', 'mew ex', [['SV2a-151']], { nameEn: 'Mew ex', seriesId: 'pokemon-sv2a' })
  ],
  ip2: [
    make('yugioh-ygoprodeck-10000', 'yugioh', '', [['IGAS-JP000', 'JP', 'SE']]),
    make('yugioh-ygoprodeck-29603180', 'yugioh', 'igas-en000', [['IGAS-EN000', 'US'], ['WPP1-JP062']]),
    make('yugioh-ygoprodeck-20000', 'yugioh', '', [['20TH-JPC00', 'JP', '20SE']]),
    make('yugioh-ygoprodeck-30000', 'yugioh', '', [['PAC1-JP001 UR 2', 'JP', 'UR']]),
    make('yugioh-ygoprodeck-40000', 'yugioh', '', [['QCCU-JP001', 'JP', 'UR']]),
    make('yugioh-ygoprodeck-138', 'yugioh', '', [['B1-38']]),
    make('yugioh-ygoprodeck-93', 'yugioh', 'lod-en093 flod-en093', [['FLOD-EN093', 'US']]),
    make('yugioh-ygoprodeck-94', 'yugioh', '', [['LOD-EN093', 'US']]),
    make('union-arena-ex06bt-mha-2-ap01', 'union-arena', 'ex06bt/mha-2-ap01', [['EX06BT/MHA-2-AP01']]),
    make('union-arena-ex06bt-mha-2-ap01p', 'union-arena', 'ex06bt/mha-2-ap01★', [['EX06BT/MHA-2-AP01★']]),
    make('union-arena-ua11bt-luffy', 'union-arena', 'luffy', [['UA11BT/NIK-1-001']], { nameEn: 'Luffy', seriesId: 'union-arena-ua11bt' })
  ]
};
const SERIES = {
  main: [
    { id: 'pokemon-ja-20th', gameId: 'pokemon', officialCode: '20TH', nameEn: '20th Anniversary', region: 'JP' },
    { id: 'onepiece-s', gameId: 'onepiece', officialCode: 'OP05', nameEn: 'Awakening of the New Era' },
    { id: 'pokemon-m2a', gameId: 'pokemon', officialCode: 'M2a', region: 'JP' },
    { id: 'pokemon-sv2a', gameId: 'pokemon', officialCode: 'SV2a', region: 'JP' },
    { id: 'pokemon-pokemontcg-sv3pt5', gameId: 'pokemon', officialCode: 'MEW', region: 'US' },
    { id: 'pokemon-pokemontcg-hgss2', gameId: 'pokemon', officialCode: 'UL', region: 'US' }
  ],
  ip2: [{ id: 'union-arena-ua11bt', gameId: 'union-arena', officialCode: 'UA11BT', region: 'JP' }]
};
const ids = value => new Set([...String(value || '').matchAll(/"([^"]+)"/g)].map(match => match[1]));

// 假 Supabase。state.lookup：'ok'｜'error'（500）｜'missing'（函式還沒建立）｜'hang'（一直不回）。
function answer(state, db, table, params, body) {
  state.calls.push(`${db}:${table}${table === 'tcg_printings' && params.get('or') ? ':by-number' : ''}`);
  const cards = CARDS[db];
  if (table === 'tcg_series') return [SERIES[db]];
  if (table === 'search_cards_ranked') {
    const needles = (body.p_patterns || []).map(p => p.replace(/[%\\]/g, '').toLowerCase());
    const hits = cards.filter(card => needles.some(n => card.searchText.includes(n)) && (!body.p_region || card.printings.some(p => p.region === body.p_region)));
    const offset = body.p_offset || 0;
    return [{ matchedBy: hits.length ? 'text' : null, matchedSeries: 0, matchCount: hits.length, groupCount: hits.length, cards: hits.slice(offset, offset + body.p_limit).map(card => ({ ...card, hit: true })) }];
  }
  if (table === 'search_printings_by_number') {
    if (state.lookup === 'hang') return ['hang'];
    if (state.lookup === 'error') return [{ message: 'boom' }, 500];
    if (state.lookup === 'missing') return [{ code: 'PGRST202', message: 'Could not find the function' }, 404];
    const keys = new Set(body.p_keys);
    return [cards.flatMap(card => card.printings)
      .filter(p => keys.has(p.localCardNumber.split(' ')[0].replace(/[^A-Za-z0-9/]+/g, '').toLowerCase()) && (!body.p_region || p.region === body.p_region))
      .map(p => ({ card_id: p.cardId, region: p.region, local_card_number: p.localCardNumber }))];
  }
  if (table === 'tcg_printings') {
    const patterns = [...String(params.get('or') || '').matchAll(/local_card_number\.ilike\.([^,)]+)/g)].map(m => new RegExp(`^${m[1].replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*')}$`, 'i'));
    return [cards.flatMap(card => card.printings).filter(p => patterns.some(re => re.test(p.localCardNumber)))];
  }
  if (table === 'tcg_cards') {
    const wanted = ids(params.get('id'));
    return [cards.filter(card => wanted.has(card.id))];
  }
  return [[]];
}

async function workerEngine(state) {
  const env = { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'fixture', SUPABASE2_URL: 'https://ip2.test', SUPABASE2_SERVICE_KEY: 'fixture' };
  const fetchFn = async (input, options = {}) => {
    const url = new URL(String(input?.url || input));
    const [payload, status = 200] = answer(state, url.host === 'ip2.test' ? 'ip2' : 'main', url.pathname.split('/').at(-1), url.searchParams, options.body ? JSON.parse(options.body) : null);
    if (payload === 'hang') return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
  const edgeCache = { async match() { return null; }, async put() { state.puts++; } };
  const api = createReadApi({ env, fetchFn, edgeCache });
  const get = async query => {
    const url = new URL(`https://x.test/api/search?${query}`), before = state.puts, waits = [];
    const response = await api.handle('search', new Request(url), url, { waitUntil: p => waits.push(p) }, env);
    const body = await response.json();
    await Promise.all(waits);
    return { body, cached: state.puts > before };
  };
  return { get, close: async () => {} };
}

async function serverEngine(state) {
  const mock = createServer((req, res) => {
    const url = new URL(req.url, 'http://mock'), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const [payload, status = 200] = answer(state, url.pathname.startsWith('/ip2/') ? 'ip2' : 'main', url.pathname.split('/').at(-1), url.searchParams, raw ? JSON.parse(raw) : null);
      if (payload === 'hang') return;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    });
  });
  const port = await listenOnUsablePort(mock);
  const started = await spawnTestServer({ label: 'printed-number server', env: { SUPABASE_URL: `http://127.0.0.1:${port}`, SUPABASE_SERVICE_KEY: 'fixture', SUPABASE2_URL: `http://127.0.0.1:${port}/ip2`, SUPABASE2_SERVICE_KEY: 'fixture', SEARCH_HEDGE_MS: '0' } });
  const get = async query => {
    const response = await fetch(`${started.baseUrl}/api/search?${query}`);
    const body = await response.json();
    return { body, cached: /max-age=[1-9]/.test(response.headers.get('cache-control') || '') };
  };
  return { get, close: async () => { await started.stop(); await closeHttpServer(mock); } };
}

for (const [label, engine] of [['Worker', workerEngine], ['server.mjs', serverEngine]]) {
  const scenario = (name, run, lookup = 'ok') => test(`${label}：${name}`, async () => {
    const state = { calls: [], puts: 0, lookup };
    const app = await engine(state);
    const search = async (q, extra = '') => app.get(`q=${encodeURIComponent(q)}${extra}`);
    const found = async (q, extra = '') => (await search(q, extra)).body.data.map(card => card.id);
    const lookups = () => state.calls.filter(call => /:(search_printings_by_number|by-number)$/.test(call));
    try { await run({ state, search, found, lookups }); } finally { await app.close(); }
  });

  scenario('完整卡號只回印這個號的卡，JP 與 EN 不互換，主庫不查版本表', async ({ state, found }) => {
    for (const q of ['IGAS-JP000', 'igas-jp000', 'IGASJP000']) assert.deepEqual(await found(q), ['yugioh-ygoprodeck-10000'], q);
    assert.deepEqual(await found('IGAS-EN000'), ['yugioh-ygoprodeck-29603180']);
    assert.deepEqual(await found('LOD-EN093'), ['yugioh-ygoprodeck-94'], '子字串撞到的 FLOD-EN093 不該混進來');
    assert.equal(state.calls.some(call => /^main:(search_printings_by_number|tcg_printings)/.test(call)), false, state.calls.join('\n'));
  });

  scenario('20TH-JPC00 不被周年解析器拆掉', async ({ search }) => {
    const { body } = await search('20TH-JPC00');
    assert.deepEqual(body.data.map(card => card.id), ['yugioh-ygoprodeck-20000']);
    assert.equal(body.meta.parsed.series, undefined);
    const missing = (await search('20TH-JPC99')).body;
    assert.equal(missing.meta.parsed.series, undefined, '查不到時也不能說已套用 20th');
    assert.equal(missing.meta.parsed.name, '20TH-JPC99');
  });

  scenario('卡號加稀有度與圖片編號尾綴', async ({ found }) => {
    assert.deepEqual(await found('PAC1-JP001 UR 2'), ['yugioh-ygoprodeck-30000']);
    assert.deepEqual(await found('PAC1-JP001 UR'), ['yugioh-ygoprodeck-30000']);
    assert.deepEqual(await found('QCCU-JP001 QCSE'), ['yugioh-ygoprodeck-40000']);
    assert.deepEqual(await found('QCCU-JP001 QCSE 2'), ['yugioh-ygoprodeck-40000']);
    assert.deepEqual(await found('QCCU-JP001 UL'), ['yugioh-ygoprodeck-40000'], 'UL 也是系列代號，仍當稀有度');
  });

  scenario('超過結果數的 offset 回空頁，總數不灌水', async ({ search }) => {
    for (const q of ['SV6a-090', 'IGAS-JP000']) {
      const { body } = await search(q, '&offset=40');
      assert.deepEqual(body.data, [], q);
      assert.equal(body.meta.total, 1, q);
      assert.equal(body.meta.hasMore, false, q);
    }
  });

  scenario('有打連字號時切分位置要一致', async ({ found }) => {
    assert.deepEqual(await found('B138'), ['yugioh-ygoprodeck-138']);
    assert.deepEqual(await found('B-138'), []);
  });

  scenario('完整卡號排在子字串命中前面；UA 同號異圖（★）一起回', async ({ search, found }) => {
    const { body } = await search('B1-38');
    assert.deepEqual(body.data.map(card => card.id), ['yugioh-ygoprodeck-138', 'pokemon-tcgplayer-ja-web1-038']);
    assert.equal(body.data[0].exactNumber, true);
    assert.equal(body.meta.total, 2);
    assert.deepEqual((await found('EX06BT/MHA-2-AP01')).sort(), ['union-arena-ex06bt-mha-2-ap01', 'union-arena-ex06bt-mha-2-ap01p']);
    assert.deepEqual(await found('EX06BT/MHA-2-AP01★'), ['union-arena-ex06bt-mha-2-ap01p']);
  });

  scenario('系列代號加英文卡名仍照系列拆解，卡名在前在後都一樣', async ({ state, search }) => {
    for (const [q, series, name, card] of [
      ['OP05 Nami', 'OP05', 'Nami', 'onepiece-op05-nami'],
      ['Budew M2a', 'M2a', 'Budew', 'pokemon-m2a-budew'], ['Luffy UA11BT', 'UA11BT', 'Luffy', 'union-arena-ua11bt-luffy']
    ]) {
      const { body } = await search(q);
      assert.equal(body.meta.parsed.series?.label, series, q);
      assert.equal(body.meta.parsed.name, name, q);
      assert.ok(body.data.some(row => row.id === card), `${q} ${JSON.stringify(body.data.map(row => row.id))} ${state.calls.join(' ')}`);
    }
  });

  scenario('卡名剛好是別的系列代號（MEW）時，帶數字的那個才是系列', async ({ search }) => {
    for (const q of ['Mew SV2a', 'Mew ex SV2a']) {
      const { body } = await search(q);
      assert.equal(body.meta.parsed.series?.label, 'SV2a', q);
      assert.equal(body.meta.parsed.name, q.replace(' SV2a', ''), q);
      assert.ok(body.data.some(row => row.id === 'pokemon-sv2a-mew'), q);
    }
    assert.equal((await search('MEW Pikachu')).body.meta.parsed.series?.label, 'MEW', '沒有帶數字的代號時照舊');
  });

  scenario('版本表函式逾時後暫停呼叫，暫停期間缺卡的結果不進快取', async ({ search, lookups }) => {
    const first = await search('B1-38');
    assert.deepEqual(first.body.data.map(card => card.id), ['pokemon-tcgplayer-ja-web1-038']);
    assert.equal(first.cached, false);
    const second = await search('IGAS-JP000');
    assert.equal(second.cached, false);
    assert.equal(lookups().length, 1);
  }, 'hang');

  scenario('邊打字提示不查版本表', async ({ search, lookups }) => {
    await search('IGAS-JP000', '&fields=suggest');
    assert.deepEqual(lookups(), []);
  });

  scenario('其他地區與只搜名稱的重查不查版本表', async ({ search, lookups }) => {
    const { body } = await search('ZZZ9-JP999', '&region=US');
    assert.deepEqual(body.data, []);
    assert.equal(lookups().length, 1, '只有主要那一次');
  });

  scenario('版本表查詢失敗：其他結果照回，這次的 0 筆不進快取', async ({ state, search }) => {
    const partial = await search('B1-38');
    assert.deepEqual(partial.body.data.map(card => card.id), ['pokemon-tcgplayer-ja-web1-038']);
    assert.equal(partial.cached, false);
    const english = await search('IGAS-EN000');
    assert.deepEqual(english.body.data.map(card => card.id), ['yugioh-ygoprodeck-29603180'], '第二庫排名查詢的結果保留');
    const empty = await search('IGAS-JP000');
    assert.deepEqual(empty.body.data, []);
    assert.equal(empty.cached, false);
    state.lookup = 'ok';
    assert.deepEqual((await search('IGAS-JP000')).body.data.map(card => card.id), ['yugioh-ygoprodeck-10000']);
  }, 'error');

  scenario('函式還沒建立：搜尋照舊、照常快取、不一直重試', async ({ state, search, lookups }) => {
    const first = await search('IGAS-EN000');
    assert.deepEqual(first.body.data.map(card => card.id), ['yugioh-ygoprodeck-29603180']);
    assert.equal(first.cached, true);
    const second = await search('IGAS-JP000');
    assert.deepEqual(second.body.data, []);
    assert.equal(second.cached, true);
    assert.equal(lookups().length, 1);
    assert.equal(state.calls.some(call => call.startsWith('ip2:tcg_printings')), false, '不能退回掃版本表');
  }, 'missing');
}

test('前端預設排序把完整卡號命中的卡留在最上面', async () => {
  const source = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const block = source.slice(source.indexOf('const cardscopeBaseFilteredCards'), source.indexOf('// 官方還沒公開卡圖的 RGB'));
  const run = sort => new Function('cardFilters', 'favoritesOnly', 'missingOnlyActive', 'filteredCards', `${block};return filteredCards`)({ sort }, false, () => false, rows => [...rows]);
  const rows = [{ id: 'web1-038' }, { id: 'B1-38', exactNumber: true }];
  assert.deepEqual(run('number-asc')(rows).map(card => card.id), ['B1-38', 'web1-038']);
  assert.deepEqual(run('price-asc')(rows).map(card => card.id), ['web1-038', 'B1-38']);
});
