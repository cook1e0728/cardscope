// 假的 PostgREST：照正式版 search_cards_ranked 的規則回答（系列名命中時只取前 5 個系列、前 100 筆印刷），供搜尋測試與本機畫面實測。
const like = pattern => String(pattern).toLowerCase().replace(/^%|%$/g, '').replace(/\\(.)/g, '$1');
const inValues = text => [...String(text || '').matchAll(/"([^"]*)"/g)].map(match => match[1]);
const names = card => [card.nameZh, card.nameJa, card.nameEn, card.nameKo, card.officialCardNumber].filter(Boolean).map(value => String(value).toLowerCase());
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

export function createSearchDb({ series = [], cards = [], sortKeys = true, seriesKeys = true } = {}) {
  const calls = [];
  const printings = cards.flatMap(card => card.printings);
  const cardById = new Map(cards.map(card => [card.id, card]));
  const nameHits = body => cards.filter(card => body.p_patterns.some(pattern => names(card).some(name => name.includes(like(pattern)))));
  const allowed = (printing, body) => (!body.p_region || printing.region === body.p_region) && (!body.p_rarities || body.p_rarities.includes(String(printing.rarityCode || '').toLowerCase()));

  function ranked(body) {
    let hits = nameHits(body), matchedBy = hits.length ? 'name' : null, matchedSeries = 0;
    if (!hits.length) {
      const seriesHit = series.filter(row => (!body.p_region || row.region === body.p_region) && body.p_patterns.some(pattern => [row.nameZh, row.nameJa, row.nameEn, row.nameKo, row.officialCode].some(value => String(value || '').toLowerCase().includes(like(pattern)))))
        .sort((a, b) => byCode(b.releaseDate || '', a.releaseDate || '') || byCode(a.id, b.id)).slice(0, 5);
      matchedSeries = seriesHit.length;
      const order = new Map(seriesHit.map((row, index) => [row.id, index]));
      const rows = printings.filter(p => order.has(p.seriesId)).sort((a, b) => order.get(a.seriesId) - order.get(b.seriesId) || byCode(a.localCardNumber, b.localCardNumber) || byCode(a.cardId, b.cardId)).slice(0, 100);
      hits = [...new Set(rows.map(p => p.cardId))].map(id => cardById.get(id));
      if (hits.length) matchedBy = 'series';
    }
    const shown = hits.filter(card => (!body.p_region && !body.p_rarities) || card.printings.some(p => allowed(p, body)));
    const page = shown.slice(body.p_offset || 0, (body.p_offset || 0) + Math.min(body.p_limit, 100));
    return { matchedBy, matchedSeries, matchCount: hits.length, groupCount: shown.length, cards: page.map(card => ({ ...card, hit: true, matchRank: matchedBy === 'series' ? 3 : 1 })) };
  }

  function answer(path, params, body) {
    calls.push({ path, query: Object.fromEntries(params), body });
    if (path === '/rpc/search_cards_ranked') return [ranked(body)];
    if (path === '/rpc/search_card_sort_keys') {
      if (!sortKeys) return [{ code: 'PGRST202', message: 'not found' }, 404];
      return [nameHits(body).flatMap(card => { const p = card.printings.find(row => allowed(row, body)); return p ? [{ cardId: card.id, canonicalId: card.canonicalId, game: card.game, rarity: p.rarity, number: p.localCardNumber, releaseDate: p.releaseDate }] : []; })];
    }
    if (path === '/tcg_series') return [String(params.get('offset') || '0') === '0' && !params.get('or') ? series : []];
    if (path === '/tcg_printings' && !seriesKeys) return [{ message: 'boom' }, 500];
    if (path === '/tcg_printings' && params.get('series_id')) {
      const ids = new Set(inValues(params.get('series_id'))), offset = Number(params.get('offset')) || 0, region = String(params.get('region') || '').replace('eq.', '');
      const rows = printings.filter(p => ids.has(p.seriesId) && (!region || p.region === region)).sort((a, b) => byCode(a.localCardNumber, b.localCardNumber) || byCode(a.cardId, b.cardId));
      return [rows.slice(offset, offset + (Number(params.get('limit')) || 1000)).map(p => ({ ...p, card: { canonicalId: cardById.get(p.cardId).canonicalId, game: cardById.get(p.cardId).game } }))];
    }
    if (path === '/tcg_cards' && (params.get('or') || params.get('id') || params.get('canonical_id'))) {
      const wanted = new Set(inValues([params.get('or'), params.get('id'), params.get('canonical_id')].join(',')));
      return [cards.filter(card => wanted.has(card.id) || wanted.has(card.canonicalId))];
    }
    if (path === '/rpc/search_name_suggestion') return [null];
    return [[]];
  }
  return { answer, calls, count: path => calls.filter(call => call.path === path).length };
}
