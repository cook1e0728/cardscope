// 搜尋排序跨頁、跨庫、故障與超限（2026-12-27 盲審的五個阻擋項）。Worker 與 server.mjs 都跑同一組。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearchDb, makeSeriesCards, readAllPages, viaServer, viaWorker } from './helpers/search-db.mjs';

const row = (id, game, nameZh, over = {}) => ({ id, game, officialCode: id.toUpperCase(), nameZh, nameJa: null, nameEn: null, nameKo: null, region: 'JP', language: 'ja', releaseDate: null, aliases: [], metadata: {}, ...over });
const MAIN_GAME = ['onepiece', ['C', 'SEC']], SECOND_GAME = ['union-arena', ['C', 'SR']];
// 一個資料庫裡的一組命中：by=name 用卡名「星河故事」命中，by=series 用系列名命中。大獎固定放最後一張。
function hits([game, [low, high]], by, count) {
  const series = row(`${game}-${by}`, game, by === 'series' ? '星河故事' : '其他系列');
  return { series: [series], cards: makeSeriesCards(series, [...Array(count - 1).fill(low), high], { name: by === 'name' ? '星河故事' : '測試卡' }) };
}
const pair = (mainBy, mainCount, secondBy, secondCount, options = {}) => ({ main: createSearchDb({ ...hits(MAIN_GAME, mainBy, mainCount), ...options.main }), second: createSearchDb({ ...hits(SECOND_GAME, secondBy, secondCount), ...options.second }) });
const rarityOf = card => card.printings.find(p => String(p.id) === String(card.referencePrintingId)).rarity;
const rankOf = card => ({ SEC: 0, SR: 0, C: 1 })[rarityOf(card)];
const q = '星河故事', sort = 'rarity-desc';

for (const [label, via] of [['Worker', viaWorker], ['server.mjs', viaServer]]) {
  test(`${label}：兩庫合計逐頁不重複、不漏、總數一致；排序時順序從頭到尾一致`, async () => {
    for (const [a, b] of [[4, 100], [100, 4], [96, 7], [7, 96], [97, 7], [7, 97]]) for (const [byA, byB] of [['name', 'name'], ['series', 'series'], ['series', 'name'], ['name', 'series']]) {
      await via(async search => {
        const name = `${a}(${byA})+${b}(${byB})`;
        const sorted = await readAllPages(search, { q, sort }, (offset, body) => { assert.equal(body.meta.total, a + b, `${name} offset ${offset} 總數`); assert.equal(body.meta.sort, sort, `${name} offset ${offset} 排序`); });
        assert.equal(sorted.ids.length, a + b, `${name}：排序後的張數`);
        assert.equal(new Set(sorted.ids).size, a + b, `${name}：排序後不重複`);
        const ranks = sorted.cards.map(rankOf);
        assert.deepEqual(ranks, [...ranks].sort((x, y) => x - y), `${name}：大獎在前`);
        const plain = await readAllPages(search, { q });
        assert.deepEqual([plain.ids.length, new Set(plain.ids).size, plain.meta.total], [a + b, a + b, a + b], `${name}：不排序也列得完`);
        assert.deepEqual([...plain.ids].sort(), [...sorted.ids].sort(), name);
      }, pair(byA, a, byB, b));
    }
  });

  test(`${label}：任一庫沒有排序函式，不說排過，翻頁仍完整`, async () => {
    for (const missing of ['main', 'second']) await via(async search => {
      const all = await readAllPages(search, { q, sort });
      assert.equal(all.first.sort, undefined, `${missing} 缺函式`);
      assert.deepEqual([all.ids.length, new Set(all.ids).size], [230, 230]);
      const plain = await readAllPages(search, { q });
      assert.deepEqual(all.ids, plain.ids, '退路和不排序的順序完全相同，不是排過的切片');
    }, pair('name', 120, 'name', 110, { [missing]: { sortKeys: false } }));
  });

  test(`${label}：前頁失敗後頁恢復、前頁成功後頁失敗，都不重複不漏，失敗的不進快取`, async () => {
    for (const broken of ['main', 'second']) {
      await via(async (search, main, second, edge) => {
        const db = broken === 'main' ? main : second;
        const all = await readAllPages(search, { q, sort }, () => { db.mode.sortKeys = true; });
        assert.equal(all.first.sort, undefined);
        assert.deepEqual([all.ids.length, new Set(all.ids).size], [230, 230], `${broken} 先失敗`);
        if (edge) assert.ok(!edge.some(url => url.includes('sort=') && /offset=0/.test(url)), '暫時失敗的第一頁不寫邊緣快取');
        const before = db.calls.length;
        await search({ q, sort, limit: '48', offset: '0' });
        assert.ok(db.calls.length > before || broken === 'second', '暫時失敗不寫記憶體快取');
      }, pair('name', 120, 'name', 110, { [broken]: { sortKeys: 'fail' } }));
      await via(async good => {
        await via(async bad => {
          const all = await readAllPages(params => (params.offset === '0' ? good : bad)(params), { q, sort });
          assert.equal(all.restarted, true, '後頁排不了就不能說排過，前端改成不排序重取');
          assert.deepEqual([all.ids.length, new Set(all.ids).size], [230, 230], `${broken} 後失敗`);
        }, pair('name', 120, 'name', 110, { [broken]: { sortKeys: 'fail' } }));
      }, pair('name', 120, 'name', 110));
    }
  });

  test(`${label}：單字不跑額外名單；0、2,999、3,000、3,001 筆的查詢次數`, async () => {
    for (const [count, sorted, keys] of [[0, false, 0], [2999, true, 1], [3000, true, 1], [3001, false, 0]]) await via(async (search, main) => {
      const body = await search({ q, sort, limit: '48', offset: '0' });
      assert.equal(body.meta.total, count);
      assert.equal(body.meta.sort, sorted ? sort : undefined, `${count} 筆`);
      assert.deepEqual([main.count('/rpc/search_cards_ranked'), main.count('/rpc/search_card_sort_keys')], [1, keys], `${count} 筆：排名、名單各幾次`);
      if (sorted) assert.equal(rarityOf(body.data[0]), 'SEC');
    }, { main: createSearchDb(count ? hits(MAIN_GAME, 'name', count) : {}) });
    const big = hits(MAIN_GAME, 'name', 3100), few = hits(MAIN_GAME, 'name', 60);
    await via(async (search, main, second) => {
      const body = await search({ q: '星', sort, limit: '48', offset: '0' });
      assert.equal(body.meta.sort, undefined);
      assert.deepEqual([main, second].map(db => [db.count('/rpc/search_cards_ranked'), db.count('/rpc/search_card_sort_keys')]), [[1, 0], [0, 0]], '單字：只問一次排名，不掃第二庫');
    }, { main: createSearchDb(big), second: createSearchDb(hits(SECOND_GAME, 'name', 3100)) });
    await via(async (search, main) => {
      const all = await readAllPages(search, { q: '星', sort });
      assert.deepEqual([all.first.sort, all.ids.length, new Set(all.ids).size, rarityOf(all.cards[0])], [sort, 60, 60, 'SEC'], '單字但 100 張以內：照樣排全部');
      assert.equal(main.count('/rpc/search_card_sort_keys'), 0);
    }, { main: createSearchDb(few) });
  });

  test(`${label}：同名系列超過 12 個或 6,000 筆印刷：說明範圍、不說排過；單一大系列尾端的大獎找得到`, async () => {
    const many = (count, size) => { const series = Array.from({ length: count }, (_, i) => row(`onepiece-s${String(i).padStart(2, '0')}`, 'onepiece', `星河故事 ${i}`, { releaseDate: `2026-01-${String(28 - i).padStart(2, '0')}` })); return { series, cards: series.flatMap(item => makeSeriesCards(item, [...Array(size - 1).fill('C'), 'SEC'], { name: '測試卡' })) }; };
    await via(async search => {
      const all = await readAllPages(search, { q, sort });
      assert.equal(all.first.sort, undefined, '第 13 個系列沒列到，不能說排過全部');
      assert.deepEqual(all.first.limited, { shown: 12, matched: 13 });
      assert.deepEqual([all.ids.length, new Set(all.ids).size], [120, 120]);
      assert.equal(all.cards.filter(card => rarityOf(card) === 'SEC').length, 12);
    }, { main: createSearchDb(many(13, 10)) });
    await via(async search => {
      const body = await search({ q, sort, limit: '48', offset: '0' });
      assert.equal(body.meta.sort, undefined);
      assert.deepEqual(body.meta.limited, { shown: 11, matched: 12 }, '6,012 筆：只列得完 11 個系列');
      assert.equal(body.meta.total, 11 * 501, '列出來的系列都是整個系列');
      const tail = await search({ q, limit: '48', offset: String(501 - 48), match: 'series' });
      assert.equal(rarityOf(tail.data.at(-1)), 'SEC', '每個系列的最後一張也列得到');
    }, { main: createSearchDb(many(12, 501)) });
    await via(async search => {
      const body = await search({ q, sort, limit: '48', offset: '0' });
      assert.deepEqual([body.meta.sort, body.meta.limited, body.meta.total], [sort, undefined, 6000], '剛好 6,000 筆是完整的');
      assert.equal(body.data.filter(card => rarityOf(card) === 'SEC').length, 12);
    }, { main: createSearchDb(many(12, 500)) });
    await via(async search => {
      const body = await search({ q, sort, limit: '48', offset: '0' });
      assert.deepEqual([body.meta.sort, body.meta.limited, body.meta.total, rarityOf(body.data[0])], [sort, undefined, 6501, 'SEC']);
    }, { main: createSearchDb(many(1, 6501)) });
  });

  test(`${label}：顯示的印刷就是排序用的那一筆（同區多系列、跨區、同卡不同稀有度）`, async () => {
    const light = row('yugioh-light', 'yugioh', '光明之世', { region: 'US', releaseDate: '2010-01-01' }), newer = row('yugioh-newer', 'yugioh', '後來的系列', { region: 'US', releaseDate: '2024-01-01' });
    const cards = makeSeriesCards(light, ['Ultra Rare', 'Super Rare', 'Common'], { name: '決鬥' });
    const extra = (card, id, over) => card.printings.push({ ...card.printings[0], id, ...over });
    extra(cards[0], 'a-newer', { seriesId: newer.id, rarity: 'Common', rarityCode: 'Common', localCardNumber: 'NEW-001', releaseDate: '2024-01-01', imageUrl: 'https://img.test/newer.png' });
    extra(cards[1], 'a-jp', { seriesId: newer.id, region: 'JP', rarity: 'Common', rarityCode: 'Common', localCardNumber: 'JP-002' });
    extra(cards[2], 'z-same', { rarity: 'Secret Rare', rarityCode: 'Secret Rare' });
    await via(async search => {
      const bySeries = await search({ q: '光明之世', sort, limit: '48', offset: '0' });
      assert.deepEqual(bySeries.data.map(card => [card.referencePrintingId, rarityOf(card), card.rarity, card.seriesId]), [
        ['p-yugioh-light-001', 'Ultra Rare', 'Ultra Rare', light.id], ['p-yugioh-light-002', 'Super Rare', 'Super Rare', light.id], ['p-yugioh-light-003', 'Common', 'Common', light.id]]);
      assert.deepEqual(bySeries.data.map(card => card.printings.length), [2, 2, 2], '其他印刷留給版本切換');
      const unsorted = await search({ q: '光明之世', limit: '48', offset: '0' });
      assert.deepEqual(unsorted.data.map(card => card.referencePrintingId), bySeries.data.map(card => card.referencePrintingId), '不排序也顯示這個系列的印刷');
    }, { main: createSearchDb({}), second: createSearchDb({ series: [light, newer], cards }) });

    // 卡名命中：名單（超過 100 張）和排名查詢（100 張以內）選同一筆印刷。
    const home = row('pokemon-home', 'pokemon', '本系列'), other = row('pokemon-other', 'pokemon', '別的系列', { region: 'TW' });
    for (const total of [60, 130]) {
      const list = makeSeriesCards(home, [...Array(total - 1).fill('C'), 'SAR'], { name: '噴火獸' });
      list[0].printings[0].region = 'US';
      extra(list[0], 'a-tw', { region: 'TW', seriesId: other.id, rarity: 'SR', rarityCode: 'SR', localCardNumber: 'TW-9' });
      await via(async search => {
        const all = await readAllPages(search, { q: '噴火獸', sort });
        assert.equal(all.first.sort, sort);
        assert.deepEqual(all.cards.slice(0, 3).map(card => [card.rarity, rarityOf(card)]), [['SAR', 'SAR'], ['SR', 'SR'], ['C', 'C']], `${total} 張`);
        const shown = all.cards[1];
        assert.deepEqual([shown.referencePrintingId, shown.officialCardNumber, shown.region, shown.seriesId, shown.printings.length], ['a-tw', 'TW-9', 'TW', other.id, 2]);
      }, { main: createSearchDb({ series: [home, other], cards: list }) });
    }
  });
}
