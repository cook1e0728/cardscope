import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchDb, makeSeriesCards, viaServer, viaWorker } from './helpers/search-db.mjs';

// 同作品的美版掛在日版下，日版也可能掛在台版下。價格快照以實體卡 ID 為鍵。
const sets = [
  ['JP', '測試日版彈', 'ja', 51],
  ['TW', '測試台版彈', 'zh-TW', 12],
  ['US', '測試美版彈', 'en', 93]
];
function fixture() {
  const series = sets.map(([region, nameZh, language]) => ({
    id: 'pokemon-' + region, game: 'pokemon', region, nameZh, language, officialCode: region + '01',
    aliases: [], metadata: {}, releaseDate: '2026-01-01'
  }));
  const prices = new Map(), lookups = [];
  const cards = series.flatMap((set, i) => {
    const rows = makeSeriesCards(set, ['SAR', 'SR', 'R'], { name: '插畫獸' });
    for (const [k, card] of rows.entries()) {
      card.canonicalId = card.id.replace(set.region, k === 0 ? 'JP' : 'TW');
      const imageUrl = 'https://example.test/' + card.id + '.png';
      Object.assign(card.printings[0], { language: set.language, imageUrl });
      if (i !== k) prices.set(card.id, sets[i][3]);
    }
    return rows;
  });
  const main = createSearchDb({ series, cards }), answer = main.answer;
  main.answer = (path, params, body) => {
    if (path === '/exchange_rates') return [['JPY', 'USD', 'EUR'].map(currency => ({
      currency, rate_to_twd: 1, fetched_at: new Date().toISOString()
    }))];
    if (path !== '/rpc/price_reference_best') return answer(path, params, body);
    lookups.push(...body.p_ids);
    return [body.p_ids.filter(id => prices.has(id)).map(id => ({
      card_id: id, amount: prices.get(id), currency: 'EUR', provider: 'cardmarket',
      snapshot_date: new Date().toISOString().slice(0, 10)
    }))];
  };
  return { main, lookups, prices };
}

for (const via of [viaWorker, viaServer]) {
  for (const [region, q] of sets) test(`${via.name}：全部版本搜${q}，價格跟著顯示印刷，無價不借別版`, async () => {
    const data = fixture();
    await via(async search => {
      for (const sort of ['', 'rarity-desc']) {
        const result = await search({ q, region: 'ALL', sort });
        assert.equal(result.data.length, 3);
        for (const card of result.data) {
          const shown = card.printings.find(p => p.id === card.referencePrintingId);
          assert.equal(shown.region, region);
          assert.equal(card.region, region);
          assert.equal(card.imageUrl, shown.imageUrl);
          assert.equal(card.referencePrice?.amount, data.prices.get(shown.cardId), shown.cardId);
          if (card.referencePrice) assert.equal(card.referencePrice.cardId ?? card.id, shown.cardId);
        }
      }
      assert.deepEqual([...new Set(data.lookups)].sort(), ['001', '002', '003'].map(n => `pokemon-${region}-${n}`));
    }, data);
  });

  test(`${via.name}：搜尋結果的圖載不到時，有同作品其他版本的圖可換，日版優先（和系列卡牆相同）`, async () => {
    await via(async search => {
      for (const [region, q] of sets) for (const extra of [{}, { sort: 'rarity-desc' }, { q: q + ' SAR' }]) {
        const { data } = await search({ q, region: 'ALL', ...extra });
        assert.equal(data.length, extra.q ? 1 : 3);
        for (const card of data) {
          const others = ['JP', 'TW', 'US'].filter(other => other !== region), number = card.officialCardNumber;
          assert.deepEqual(card.fallbackImageRegions, others);
          assert.deepEqual(card.fallbackImageUrls, others.map(other => `https://example.test/pokemon-${other}-${number}.png`));
        }
      }
    }, fixture());
  });
}
