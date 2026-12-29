// 假的 PostgREST：照正式版 search_cards_ranked 的規則回答（系列名命中時只取前 5 個系列、前 100 筆印刷），供搜尋測試與本機畫面實測。
import { createServer } from 'node:http';
import { createReadApi } from '../../providers/read-api.mjs';
import { foldSearch } from '../../providers/search-query.mjs';
import { openSearch } from './page.mjs';
import { closeHttpServer, listenOnUsablePort, spawnTestServer } from './test-server.mjs';

const like = pattern => String(pattern).toLowerCase().replace(/^%|%$/g, '').replace(/\\(.)/g, '$1');
const inValues = text => [...String(text || '').matchAll(/"([^"]*)"/g)].map(match => match[1]);
const names = card => [card.nameZh, card.nameJa, card.nameEn, card.nameKo, card.officialCardNumber].filter(Boolean).map(value => String(value).toLowerCase());
const REGIONS = ['JP', 'TW', 'US', 'KR', 'ASIA'];
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export function makeSeriesCards(series, rarities, { name = '測試卡', prefix = series.id } = {}) {
  return rarities.map((rarity, index) => {
    const number = String(index + 1).padStart(3, '0'), id = `${prefix}-${number}`;
    return {
      id, canonicalId: id, game: series.game, seriesId: series.id, officialCardNumber: number, rarity, nameZh: `${name}${number}`, nameJa: null, nameEn: null, nameKo: null, aliases: [], metadata: {}, images: [],
      printings: [{ id: `p-${id}`, cardId: id, seriesId: series.id, region: series.region, language: 'zh-TW', localSetCode: series.officialCode, localCardNumber: number, rarity, rarityCode: rarity, imageUrl: null, releaseDate: series.releaseDate || null }]
    };
  });
}

// sortKeys：true 有排序函式、false 還沒套用、'fail' 暫時失敗；seriesKeys：false 讀不到系列名單。測試中途可改 db.mode。
export function createSearchDb({ series = [], cards = [], sortKeys = true, seriesKeys = true } = {}) {
  const calls = [], mode = { sortKeys, seriesKeys };
  const printings = cards.flatMap(card => card.printings);
  const cardById = new Map(cards.map(card => [card.id, card]));
  const namesOf = new Map(cards.map(card => [card, names(card)]));
  const nameHits = body => { const needles = body.p_patterns.map(like); return cards.filter(card => namesOf.get(card).some(name => needles.some(needle => name.includes(needle)))); };
  const allowed = (printing, body) => (!body.p_region || printing.region === body.p_region) && (!body.p_series_ids || body.p_series_ids.includes(printing.seriesId)) && (!body.p_rarities || body.p_rarities.includes(String(printing.rarityCode || '').toLowerCase()));

  function ranked(body) {
    let hits = nameHits(body), matchedBy = hits.length ? 'name' : null, matchedSeries = 0;
    if (!hits.length && !body.p_series_ids) {
      const seriesHit = series.filter(row => (!body.p_region || row.region === body.p_region) && body.p_patterns.some(pattern => [row.nameZh, row.nameJa, row.nameEn, row.nameKo, row.officialCode].some(value => String(value || '').toLowerCase().includes(like(pattern)))))
        .sort((a, b) => byCode(b.releaseDate || '', a.releaseDate || '') || byCode(a.id, b.id)).slice(0, 5);
      matchedSeries = seriesHit.length;
      const order = new Map(seriesHit.map((row, index) => [row.id, index]));
      const rows = printings.filter(p => order.has(p.seriesId)).sort((a, b) => order.get(a.seriesId) - order.get(b.seriesId) || byCode(a.localCardNumber, b.localCardNumber) || byCode(a.cardId, b.cardId)).slice(0, 100);
      hits = [...new Set(rows.map(p => p.cardId))].map(id => cardById.get(id));
      if (hits.length) matchedBy = 'series';
    }
    const shown = hits.filter(card => (!body.p_region && !body.p_rarities && !body.p_series_ids) || card.printings.some(p => allowed(p, body)));
    const page = shown.slice(body.p_offset || 0, (body.p_offset || 0) + Math.min(body.p_limit, 100));
    // 正式版連同組沒命中的卡一起回（hit: false）
    const groups = new Set(page.map(card => card.canonicalId || card.id)), listed = new Set(page), siblings = cards.filter(card => !listed.has(card) && groups.has(card.canonicalId || card.id));
    return { matchedBy, matchedSeries, matchCount: hits.length, groupCount: shown.length, cards: [...page, ...siblings].map(card => ({ ...card, hit: listed.has(card), matchRank: matchedBy === 'series' ? 3 : 1 })) };
  }

  function answer(path, params, body) {
    calls.push({ path, query: Object.fromEntries(params), body });
    if (path === '/rpc/search_cards_ranked') return [ranked(body)];
    if (path === '/rpc/search_card_sort_keys') {
      if (mode.sortKeys === 'fail') return [{ message: 'boom' }, 500];
      if (!mode.sortKeys) return [{ code: 'PGRST202', message: 'not found' }, 404];
      const groups = new Map();
      for (const card of nameHits(body)) if (!groups.has(card.canonicalId || card.id)) groups.set(card.canonicalId || card.id, card);
      return [[...groups].flatMap(([id, card]) => {
        const p = printings.filter(row => (cardById.get(row.cardId).canonicalId || row.cardId) === id && allowed(row, body))
          .sort((a, b) => REGIONS.indexOf(a.region) - REGIONS.indexOf(b.region) || Boolean(b.imageUrl) - Boolean(a.imageUrl) || byCode(b.releaseDate || '', a.releaseDate || '') || byCode(a.id, b.id))[0];
        return p ? [{ cardId: p.cardId, canonicalId: card.canonicalId, printingId: p.id, game: card.game, rarity: p.rarity, number: p.localCardNumber, releaseDate: p.releaseDate }] : [];
      }).slice(0, 3001)];
    }
    if (path === '/tcg_series') return [String(params.get('offset') || '0') === '0' && !params.get('or') ? series : []];
    if (path === '/tcg_printings' && !mode.seriesKeys) return [{ message: 'boom' }, 500];
    if (path === '/tcg_printings' && params.get('series_id')) {
      const ids = new Set(inValues(params.get('series_id'))), offset = Number(params.get('offset')) || 0, region = String(params.get('region') || '').replace('eq.', '');
      const columns = String(params.get('order') || '').split(',').map(part => ({ 'series_id.asc': 'seriesId', 'local_card_number.asc': 'localCardNumber', 'card_id.asc': 'cardId', 'id.asc': 'id' })[part]).filter(Boolean);
      const rows = printings.filter(p => ids.has(p.seriesId) && (!region || p.region === region)).sort((a, b) => columns.reduce((diff, key) => diff || byCode(a[key], b[key]), 0));
      return [rows.slice(offset, offset + Math.min(Number(params.get('limit')) || 1000, 1000)).map(p => ({ ...p, printingId: p.id, card: { canonicalId: cardById.get(p.cardId).canonicalId, game: cardById.get(p.cardId).game } }))];
    }
    if (path === '/tcg_cards' && (params.get('or') || params.get('id') || params.get('canonical_id'))) {
      const wanted = new Set(inValues([params.get('or'), params.get('id'), params.get('canonical_id')].join(',')));
      return [cards.filter(card => wanted.has(card.id) || wanted.has(card.canonicalId))];
    }
    if (path === '/rpc/search_fold_names') return [cards.filter(card => namesOf.get(card).some(name => foldSearch(name).includes(body.p_fold))).slice(0, body.p_limit).map(card => ({ name: card.nameZh }))];
    if (path === '/rpc/search_name_suggestion') return [null];
    return [[]];
  }
  return { answer, calls, mode, count: path => calls.filter(call => call.path === path).length };
}

// 第二庫逾時放寬到 30 秒：電腦忙的時候不能把慢當成失敗。
// 同一組測試分別走 Worker（createReadApi）與 server.mjs。run(search, main, second, edge)；edge 是邊緣快取收到的網址（只有 Worker）。
// cold：每個請求都換一個新的 Worker 執行個體（記憶體是空的），翻頁落在別台機器時就是這樣。
export async function viaWorker(run, { main, second, cold = false, now }) {
  const env = { SUPABASE_URL: 'https://main.test', SUPABASE_SERVICE_KEY: 'x', ...(second ? { SUPABASE2_URL: 'https://second.test', SUPABASE2_SERVICE_KEY: 'x', SUPABASE2_TIMEOUT_MS: '30000' } : {}) }, edge = [];
  const fetchFn = async (url, init = {}) => {
    const target = new URL(url), [payload, status = 200] = (target.host === 'second.test' ? second : main).answer(target.pathname.replace('/rest/v1', ''), target.searchParams, init.body ? JSON.parse(init.body) : null);
    return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });
  };
  const start = () => createReadApi({ env, fetchFn, ...(now ? { now } : {}), edgeCache: { match: async () => undefined, put: async request => { edge.push(request.url); } } });
  let api = start();
  await run(async params => { if (cold) api = start(); const url = new URL(`https://x.test/api/search?${new URLSearchParams(params)}`), pending = []; const body = await (await api.handle('search', new Request(url), url, { waitUntil: work => pending.push(work) }, env)).json(); await Promise.all(pending); return body; }, main, second, edge);
}
export async function viaServer(run, { main, second }) {
  const mocks = [main, second].filter(Boolean).map(db => createServer((req, res) => {
    const url = new URL(req.url, 'http://mock'), chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'), [payload, status = 200] = db.answer(url.pathname.replace('/rest/v1', ''), url.searchParams, text ? JSON.parse(text) : null); res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(payload)); });
  }));
  let started;
  try {
    const ports = await Promise.all(mocks.map(mock => listenOnUsablePort(mock)));
    started = await spawnTestServer({ label: 'search server', env: { API_RATE_LIMIT_PER_MINUTE: '100000', SUPABASE_URL: `http://127.0.0.1:${ports[0]}`, SUPABASE_SERVICE_KEY: 'x', ...(second ? { SUPABASE2_URL: `http://127.0.0.1:${ports[1]}`, SUPABASE2_SERVICE_KEY: 'x', SUPABASE2_TIMEOUT_MS: '30000' } : {}) } });
    await run(async params => (await fetch(`${started.baseUrl}/api/search?${new URLSearchParams(params)}`)).json(), main, second);
  } finally { await started?.stop(); await Promise.all(mocks.map(closeHttpServer)); }
}
// 翻完每一頁。平常直接跑 index.html 的 search()，和真正的畫面一樣：press 是遇到「沒查完整」時按哪一個（'more' 載入更多，沒有按鈕就按重試；'retry' 重試），連按 5 次還不完整就停，回傳 partial。
// fixed：不經過畫面，每一頁都帶同一個排序，沒查完整的那頁重取（直接呼叫 API 的人會這樣用）。onPage(offset, body, 送出的參數)。
export async function readAllPages(search, params, onPage = () => {}) {
  const limit = Number(params.limit) || 48, region = params.region ? { region: params.region } : {};
  if (params.fixed) {
    let first = null, rows = [];
    for (let offset = 0, tries = 0; ;) {
      const sent = { q: params.q, ...region, limit: String(limit), offset: String(offset), ...(params.sort ? { sort: params.sort } : {}) }, body = await search(sent), { meta } = body;
      if (offset && (first.sort || '') !== (meta.sort || '')) throw new Error(`第 ${offset} 筆那頁的排序和第一頁不同`);
      if (!offset) first = meta;
      await onPage(offset, body, sent);
      if (meta.partial && tries < 5) { tries += 1; continue; }
      tries = 0;
      rows = [...rows, ...body.data];
      if (!meta.hasMore) return { ids: rows.map(card => card.id), cards: rows, first, meta, partial: Boolean(meta.partial) };
      offset += limit;
    }
  }
  let first = null, meta, firstPages = 0, tries = 0;
  const page = openSearch(async ({ q, sort, offset = '0' }) => {
    const sent = { q, ...region, limit: String(limit), offset, ...(sort ? { sort } : {}) }, body = await search(sent);
    ({ meta } = body);
    if (offset === '0') { first = meta; if (!meta.partial) firstPages += 1; }
    await onPage(Number(offset), body, sent);
    return body;
  });
  await page.start(params.q, params.sort);
  for (;;) {
    if (page.noticed()) {
      if (tries === 5) break;
      tries += 1;
      await (params.press !== 'retry' && page.canLoadMore() ? page.loadMore() : page.retry());
    } else if (page.canLoadMore()) { tries = 0; await page.loadMore(); }
    else break;
  }
  return { ids: page.ids(), cards: page.rows(), first, meta, partial: page.noticed(), restarted: firstPages > 1 };
}
