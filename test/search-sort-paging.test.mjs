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
      const tail = await search({ q, limit: '48', offset: String(501 - 48) });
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

  // sizes[i]：第 i 新的系列有幾張，top 是大獎落在第幾個系列的最後一張（其他都是 C）。idUp：id 由小到大是不是由新到舊。
  const setsOf = (game, high, sizes, { top = -1, idUp = true } = {}) => {
    const series = sizes.map((_, i) => row(`${game}-t${String(idUp ? i : 99 - i).padStart(2, '0')}`, game, `星河故事第${i}章完`, { releaseDate: `2026-01-${String(28 - i).padStart(2, '0')}` }));
    return { series, cards: series.flatMap((item, i) => makeSeriesCards(item, [...Array(sizes[i] - 1).fill('C'), i === top ? high : 'C'], { name: '測試卡' })) };
  };

  test(`${label}：大獎在沒列到的系列，零筆也要說明範圍；主庫、第二庫、合計都一樣`, async () => {
    for (const [sizes, limited] of [[Array(13).fill(1), { shown: 12, matched: 13 }], [Array(12).fill(501), { shown: 11, matched: 12 }]]) for (const second of [false, true]) {
      const data = second ? setsOf('union-arena', 'SR', sizes, { top: sizes.length - 1 }) : setsOf('onepiece', 'SEC', sizes, { top: sizes.length - 1 }), high = second ? 'SR' : 'SEC';
      await via(async search => {
        for (const extra of [{}, { sort }]) {
          const none = await search({ q: `${q} ${high}`, limit: '48', offset: '0', ...extra });
          assert.deepEqual([none.meta.total, none.meta.limited], [0, limited], `${high} ${sizes.length} 個系列 ${JSON.stringify(extra)}`);
        }
        const exact = await search({ q: `星河故事第${sizes.length - 1}章完 ${high}`, limit: '48', offset: '0' });
        assert.deepEqual([exact.meta.total, exact.meta.limited], [1, undefined], '輸入完整系列名就找得到');
      }, second ? { main: createSearchDb({}), second: createSearchDb(data) } : { main: createSearchDb(data), second: createSearchDb({}) });
    }
  });

  test(`${label}：俗稱展開後才搜到系列（芙莉蓮→フリーレン），零筆一樣說明範圍`, async () => {
    const data = setsOf('weiss-schwarz', 'SEC', Array(13).fill(1), { top: 12 });
    data.series.forEach((item, i) => { item.nameZh = null; item.nameJa = `フリーレン ${i}`; });
    await via(async search => {
      const none = await search({ q: '芙莉蓮 SEC', limit: '48', offset: '0' });
      assert.deepEqual([none.meta.total, none.meta.limited], [0, { shown: 12, matched: 13 }]);
    }, { main: createSearchDb(data) });
  });

  test(`${label}：第二庫超過上限，指定排序時第一頁就說明；不排序時翻到第二庫那頁說明，數量是兩庫合計`, async () => {
    await via(async search => {
      const scopes = [];
      const sorted = await readAllPages(search, { q, sort }, (offset, body) => { scopes.push(body.meta.limited); });
      assert.deepEqual([scopes[0], scopes.at(-1)], [{ shown: 13, matched: 14 }, { shown: 13, matched: 14 }]);
      assert.deepEqual([sorted.first.sort, sorted.ids.length, new Set(sorted.ids).size], [undefined, 217, 217]);
      const plain = await readAllPages(search, { q });
      assert.deepEqual([plain.first.limited, plain.meta.limited], [undefined, { shown: 13, matched: 14 }]);
    }, { main: createSearchDb(setsOf('onepiece', 'SEC', [97])), second: createSearchDb(setsOf('union-arena', 'SR', Array(13).fill(10))) });
  });

  test(`${label}：第 6,001 筆剛好換系列，讀完的系列都留著，留下的是最新的幾個`, async () => {
    for (const [sizes, idUp, shown, total] of [[[3000, 3000, 1], true, 2, 6000], [[1, 3000, 3000], false, 2, 3001], [[1000, 1000, 1000, 1000, 1000, 1000, 5], true, 6, 6000], [[6001, 5], true, 1, 6001], [[5, 6001], true, 1, 5]]) await via(async search => {
      const body = await search({ q, sort, limit: '48', offset: '0' }), name = `${sizes} ${idUp}`;
      assert.deepEqual([body.meta.total, body.meta.limited, body.meta.sort], [total, { shown, matched: sizes.length }, undefined], name);
      assert.equal(body.data[0].seriesId, `onepiece-t${idUp ? '00' : '99'}`, `${name}：最新的系列在最前面`);
    }, { main: createSearchDb(setsOf('onepiece', 'SEC', sizes, { idUp })) });
  });

  test(`${label}：主庫剛好翻到第 96、97、100 張，每一頁都帶排序也不漏第二庫`, async () => {
    for (const count of [96, 97, 100]) for (const fixed of [true, false]) await via(async (search, main, second) => {
      const all = await readAllPages(search, { q: '星', sort, fixed });
      const wanted = [main, second].flatMap((_, index) => hits(index ? SECOND_GAME : MAIN_GAME, 'name', index ? 200 : count).cards.map(card => card.id));
      assert.deepEqual([all.first.sort, all.meta.total], [undefined, count + 200], `${count} fixed=${fixed}`);
      assert.deepEqual(all.ids, wanted, `${count} fixed=${fixed}：完整 ID 與順序`);
    }, pair('name', count, 'name', 200));
  });

  test(`${label}：一對多俗稱（布羅利→ブロリー、Broly）每一頁都查同一組候選`, async () => {
    const alt = row('dragonball-fw-alt', 'dragonball-fw', '測試系列'), cards = [...makeSeriesCards(alt, Array(4).fill('C'), { name: 'ブロリー', prefix: `${alt.id}-a` }), ...makeSeriesCards(alt, [...Array(99).fill('C'), 'SCR'], { name: 'Broly', prefix: `${alt.id}-b` })];
    await via(async search => {
      const plain = await readAllPages(search, { q: '布羅利' }, (offset, body) => {
        assert.deepEqual([body.meta.total, body.meta.aliasExpanded?.variants], [104, ['ブロリー', 'Broly']], `第 ${offset} 筆那頁`);
      });
      assert.deepEqual(plain.ids, cards.map(card => card.id));
      const sorted = await readAllPages(search, { q: '布羅利', sort });
      assert.deepEqual([sorted.first.sort, sorted.ids.length, new Set(sorted.ids).size, rarityOf(sorted.cards[0])], [sort, 104, 104, 'SCR']);
    }, { main: createSearchDb({ series: [alt], cards }), second: createSearchDb({}) });
  });

  test(`${label}：主庫的卡名命中都在別的地區、第二庫是系列命中：每一頁總數相同`, async () => {
    const away = hits(MAIN_GAME, 'name', 5), named = row('onepiece-named', 'onepiece', '星河故事外傳');
    away.series[0].region = 'TW'; for (const card of away.cards) card.printings[0].region = 'TW';
    await via(async search => {
      for (const by of [sort, '']) {
        const all = await readAllPages(search, { q, region: 'JP', sort: by }, (offset, body) => { assert.equal(body.meta.total, 110, `${by} 第 ${offset} 筆那頁`); });
        assert.deepEqual([all.ids.length, new Set(all.ids).size], [110, 110], by);
      }
    }, { main: createSearchDb({ series: [...away.series, named], cards: [...away.cards, ...makeSeriesCards(named, Array(30).fill('C'), { name: '別的卡' })] }), second: createSearchDb(hits(SECOND_GAME, 'series', 110)) });
  });

  test(`${label}：第二庫臨時失敗：說明沒查完整，恢復後同一頁補得齊`, async () => {
    const down = { ...createSearchDb(hits(SECOND_GAME, 'name', 25)) }, { answer } = down;
    let broken = true;
    down.answer = (path, ...rest) => (broken && path.startsWith('/rpc/') ? [{ message: 'boom' }, 500] : answer(path, ...rest));
    await via(async search => {
      const first = await search({ q, limit: '48', offset: '0' });
      assert.deepEqual([first.data.length, first.meta.partial], [20, true]);
      broken = false;
      const again = await search({ q, limit: '48', offset: '0' });
      assert.deepEqual([again.data.length, again.meta.total, again.meta.partial], [45, 45, undefined]);
    }, { main: createSearchDb(hits(MAIN_GAME, 'name', 20)), second: down });
  });

  test(`${label}：直接帶排序查深頁，單字只問一次排名`, async () => {
    await via(async (search, main) => {
      const body = await search({ q: '星', sort, limit: '48', offset: '96' });
      assert.deepEqual([body.meta.sort, body.data.length, main.count('/rpc/search_cards_ranked'), main.count('/rpc/search_card_sort_keys')], [undefined, 48, 1, 0]);
    }, { main: createSearchDb(hits(MAIN_GAME, 'name', 3100)) });
    await via(async search => {
      const body = await search({ q: '星', sort, limit: '48', offset: '96' });
      assert.deepEqual([body.meta.sort, body.data.length, body.meta.total], [sort, 3, 99], '100 張以內仍照排序');
    }, { main: createSearchDb(hits(MAIN_GAME, 'name', 99)) });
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

// 兩庫各 12 個同名系列，id 由小到大是由舊到新；唯一的 SR 在第二庫最新系列的最後一張。第二庫最舊的 oldest 個系列合計 6,000 張，其餘各 200 張。
const crowded = (game, oldest) => {
  const series = Array.from({ length: 12 }, (_, i) => row(`${game}-s${String(i).padStart(2, '0')}`, game, `星河故事第${i}篇`, { releaseDate: `2026-01-${12 + i}` })), size = i => (game === 'onepiece' ? 500 : i < oldest ? 6000 / oldest : 200);
  return { series, cards: series.flatMap((item, i) => makeSeriesCards(item, [...Array(size(i) - 1).fill('C'), game === 'union-arena' && i === 11 ? 'SR' : 'C'])) };
};
test('Worker：30 次查詢額度內，兩庫名單都超過上限也找得到唯一的 SR（冷啟動、暖機、排序與否都一樣）', async () => {
  for (const oldest of [3, 2]) for (const first of [sort, '']) await viaWorker(async (search, main, second) => {
    for (const by of [first, first ? '' : sort]) {
      const before = main.calls.length + second.calls.length, body = await search({ q: `${q} SR`, limit: '48', offset: '0', ...(by ? { sort: by } : {}) }), used = main.calls.length + second.calls.length - before;
      assert.deepEqual([body.meta.total, body.data[0]?.id, body.meta.partial], [1, 'union-arena-s11-200', undefined], `最舊 ${oldest} 個系列、先 ${first || '不排'}、這次 ${by || '不排'}`);
      assert.ok(used <= 30, `用了 ${used} 次`);
    }
  }, { main: createSearchDb(crowded('onepiece', oldest)), second: createSearchDb(crowded('union-arena', oldest)) });
});

test('Worker：額度真的不夠時說沒查完整、不進任何快取，再試一次就查得到', async () => {
  // 兩庫最新的六個系列各 990 張、最舊的六個各 1,000 張：第一次讀到的都是舊系列，新系列要整批重讀。
  const heavy = game => { const series = crowded(game, 3).series; return { series, cards: series.flatMap((item, i) => makeSeriesCards(item, [...Array((i < 6 ? 1000 : 990) - 1).fill('C'), game === 'union-arena' && i === 11 ? 'SR' : 'C'])) }; };
  await viaWorker(async (search, main, second, edge) => {
    const bodies = [];
    for (let i = 0; i < 4 && !bodies.some(body => !body.meta.partial); i += 1) {
      const stored = edge.length;
      bodies.push(await search({ q: `${q} SR`, limit: '48', offset: '0', sort }));
      if (bodies.at(-1).meta.partial) assert.equal(edge.length, stored, '沒查完的不進邊緣快取');
    }
    assert.equal(bodies[0].meta.partial, true, '第一次用完額度');
    assert.deepEqual([bodies.at(-1).meta.partial, bodies.at(-1).data[0]?.id], [undefined, 'union-arena-s11-990'], '重試後找得到');
  }, { main: createSearchDb(heavy('onepiece')), second: createSearchDb(heavy('union-arena')) });
});

for (const [label, via] of [['Worker', viaWorker], ['server.mjs', viaServer]]) test(`${label}：第二庫逾時後，同一次請求不再等第二次，標示沒查完整`, async () => {
  const home = row('onepiece-late', 'onepiece', '其他系列');
  for (const [q, by, total] of [['星辰', sort, 5], ['查無此卡', sort, 0], ['查無此卡', '', 0]]) {
    const main = createSearchDb({ series: [home], cards: makeSeriesCards(home, Array(5).fill('C'), { name: '星辰' }) }), healthy = createSearchDb({});
    let asked = 0;
    const second = { ...healthy, answer: (path, ...rest) => (path.startsWith('/rpc/') ? (asked += 1, [{ code: '57014', message: 'canceling statement due to statement timeout' }, 500]) : healthy.answer(path, ...rest)) };
    await via(async (search, a, b, edge) => {
      const body = await search({ q, limit: '48', offset: '0', ...(by ? { sort: by } : {}) });
      assert.deepEqual([body.meta.total, body.data.length, body.meta.partial, asked, edge?.length || 0], [total, total, true, 1, 0], `${q} ${by}`);
    }, { main, second });
  }
});
