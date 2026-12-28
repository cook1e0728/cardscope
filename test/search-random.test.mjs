// 隨機對照：把兩庫的命中直接接起來（要排序就整份排一次），不分頁、不設上限，當標準答案；再和網站逐頁拿到的結果比。
// 種子固定，失敗訊息帶案例編號，可用 SEARCH_RANDOM_CASE=編號 單獨重跑；SEARCH_RANDOM_SEED 換一組資料。
import test from 'node:test';
import assert from 'node:assert/strict';
import { sortSearchGroups } from '../providers/search-sort.mjs';
import { printingMatchesRarity, rarityMatchValues } from '../providers/search-query.mjs';
import { createSearchDb, makeSeriesCards, readAllPages, viaServer, viaWorker } from './helpers/search-db.mjs';

const SEED = Number(process.env.SEARCH_RANDOM_SEED) || 20261227, WORKER_CASES = 240, SERVER_CASES = 50;
const SORTS = ['', '', 'rarity-desc', 'rarity-asc', 'number-asc', 'number-desc', 'release-desc'];
const GAMES = { main: ['onepiece', 'dragonball-fw'], second: ['union-arena', 'yugioh'] };
const RARITIES = { onepiece: ['C', 'R', 'SR', 'SEC'], 'dragonball-fw': ['C', 'R', 'SR', 'SCR'], 'union-arena': ['C', 'R', 'SR'], yugioh: ['Common', 'Super Rare', 'Ultra Rare'] };

function random(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const pick = list => list[Math.floor(next() * list.length)];
  return { pick, chance: p => next() < p, int: (from, to) => from + Math.floor(next() * (to - from + 1)) };
}

// words：會搜到的字（俗稱時是展開後的字）；每個資料庫各自決定是卡名命中、系列命中、兩者都有或沒有。
function side(rng, name, index, words) {
  const kind = rng.pick(['none', 'name', 'name', 'series', 'series', 'both']), series = [], cards = [];
  const add = (label, count, day, cardName) => {
    const game = rng.pick(GAMES[name]), region = rng.chance(0.7) ? 'JP' : 'TW';
    // id 的先後和發售日的先後無關。
    const row = { id: `${game}-${rng.int(100, 999)}x${index}x${series.length}`, game, region, language: 'ja', nameZh: label, officialCode: `Q${index}Z${series.length}`, releaseDate: `2026-${String(1 + Math.floor(day / 28)).padStart(2, '0')}-${String(1 + day % 28).padStart(2, '0')}`, metadata: {}, aliases: [] };
    series.push(row);
    cards.push(...makeSeriesCards(row, Array.from({ length: count }, () => rng.pick(RARITIES[game])), { name: cardName }));
  };
  if (kind === 'name' || kind === 'both') for (const word of words) add(`無關${index}`, rng.pick([1, 4, 30, 47, 48, 49, 96, 97, 100, 101, 150, 200]), series.length, `${word}測試`);
  if (kind === 'series' || kind === 'both') {
    const [count, size] = rng.chance(0.04) ? [rng.int(10, 14), () => rng.int(300, 700)] : [rng.int(1, 14), () => rng.pick([1, 5, 20, 60])];
    for (let i = 0; i < count; i += 1) add(`${rng.pick(words)}第${i}篇`, size(), series.length, `無關${index}卡`);
  }
  return { series, cards };
}

function makeCase(seed, index, { alias = true } = {}) {
  const rng = random(seed + index * 7919), kind = rng.pick(alias ? ['word', 'word', 'single', 'alias'] : ['word', 'word', 'single']);
  const word = kind === 'alias' ? '布羅利' : kind === 'single' ? String.fromCodePoint(0x7000 + index) : `星河${[...String(1000 + index)].map(digit => '零壹貳參肆伍陸柒捌玖'[digit]).join('')}`;
  const words = kind === 'alias' ? ['ブロリー', 'Broly'] : [word];
  const rarity = rng.chance(0.2) ? 'SR' : '', region = rng.chance(0.2) ? 'JP' : '';
  const main = side(rng, 'main', index, words), second = rng.chance(0.9) ? side(rng, 'second', index, words) : null;
  // 上千張的案例一頁 100 張，不然光翻頁就很久。
  const big = main.cards.length + (second?.cards.length || 0) > 1500;
  return { index, words, rarity, region, q: rarity ? `${word} ${rarity}` : word, sort: rng.pick(SORTS), limit: big ? 100 : rng.pick([24, 48, 48, 48, 100]), fixed: rng.chance(0.4), press: index % 2 ? 'more' : 'retry', main, second,
    fault: rng.chance(0.25) ? { db: rng.pick(['main', 'second']), from: rng.int(1, 12), count: rng.int(1, 3) } : null };
}

// 標準答案。
function answerOf(one, sort) {
  const has = text => one.words.some(word => String(text || '').toLowerCase().includes(word.toLowerCase()));
  const groups = [one.main, one.second].filter(Boolean).flatMap(({ series, cards }) => {
    const byName = cards.filter(card => has(card.nameZh)), matched = series.filter(row => has(row.nameZh) && (!one.region || row.region === one.region)).sort((a, b) => (a.releaseDate < b.releaseDate ? 1 : -1));
    return (byName.length ? byName : matched.flatMap(row => cards.filter(card => card.seriesId === row.id)))
      .filter(card => (!one.region || card.printings[0].region === one.region) && printingMatchesRarity(card.printings[0], one.rarity ? rarityMatchValues([one.rarity]) : []));
  }).map(card => ({ id: card.id, game: card.game, rarity: card.rarity, number: card.officialCardNumber, releaseDate: card.printings[0].releaseDate, parallel: 0 }));
  return (sort ? sortSearchGroups(groups, sort) : groups).map(group => group.id);
}

const isSubsequence = (ids, all) => { let at = 0; for (const id of ids) { at = all.indexOf(id, at) + 1; if (!at) return false; } return true; };

// edge 只有 Worker 有。requests()：這個案例到目前為止對資料庫送了幾次。
async function check(one, search, { edge = null, requests = null, faulty = false } = {}) {
  const label = `案例 ${one.index} ${JSON.stringify({ q: one.q, sort: one.sort, limit: one.limit, fixed: one.fixed, region: one.region, fault: faulty && one.fault, sizes: [one.main, one.second].map(db => db && [db.series.length, db.cards.length]) })}`;
  let limited = false, before = 0;
  const all = await readAllPages(async params => { before = requests?.() || 0; return search(params); }, { q: one.q, sort: one.sort, limit: one.limit, fixed: one.fixed && !faulty, press: one.press, ...(one.region ? { region: one.region } : {}) }, (offset, body, params) => {
    if (body.meta.limited) limited = true;
    if (requests) assert.ok(requests() - before <= 30, `${label}：第 ${offset} 筆那頁查了 ${requests() - before} 次`);
    const sameRequest = url => { const at = new URL(url).searchParams; return ['q', 'offset', 'sort'].every(key => (at.get(key) || '') === (params[key] || '').toLowerCase() || (at.get(key) || '') === (params[key] || '')); };
    if (edge && body.meta.partial) assert.ok(!edge.some(sameRequest), `${label}：不完整的第 ${offset} 筆那頁進了快取`);
  });
  const wanted = answerOf(one, all.first.sort);
  assert.equal(new Set(all.ids).size, all.ids.length, `${label}：重複`);
  assert.ok(isSubsequence(all.ids, wanted), `${label}：順序或內容和標準答案不同`);
  // 只有名單超限（limited），或重試了還是沒查完整（partial），才可以少；重試成功後張數必須完整。
  if (!limited && !all.partial) {
    assert.deepEqual([all.ids.length, all.meta.total], [wanted.length, wanted.length], `${label}：漏卡卻沒有提示`);
    if (!faulty && one.sort && wanted.length && wanted.length <= 100) assert.equal(all.first.sort, one.sort, `${label}：100 張以內一定排得了`);
  }
}

const only = process.env.SEARCH_RANDOM_CASE;
const cases = (count, seed, options) => Array.from({ length: count }, (_, index) => index).filter(index => !only || Number(only) === index).map(index => makeCase(seed, index, options));
// 一次列出所有失敗的案例，才看得出是同一個原因還是很多個。
async function runAll(list, run) {
  const failed = [];
  for (const one of list) try { await run(one); } catch (error) { failed.push(error.message.split('\n')[0]); }
  assert.equal(failed.length, 0, `${failed.length}/${list.length} 個案例不對：\n${failed.slice(0, 12).join('\n')}`);
}
const quiet = async run => { const { error } = console; console.error = () => {}; try { return await run(); } finally { console.error = error; } };

test('Worker 隨機對照：逐頁結果不漏、不重複、順序一致；查不完整一定有提示而且不快取', { timeout: 120000 }, () => quiet(() => runAll(cases(WORKER_CASES, SEED), async one => {
  let sent = 0, down = one.fault, clock = Date.now();
  const wrap = (name, data) => { const db = createSearchDb(data); let own = 0; return { answer: (...args) => { sent += 1; own += 1; return down?.db === name && own >= down.from && own < down.from + down.count ? [{ message: 'boom' }, 500] : db.answer(...args); } }; };
  await viaWorker(async (search, main, second, edge) => {
    if (one.fault) await check(one, search, { edge, requests: () => sent, faulty: true });
    // 恢復後再過一分鐘：排序函式失敗會先休息 60 秒（sortKeysDown）。同一個執行個體，故障時寫壞的快取才抓得到。
    down = null; clock += 61000;
    await check(one, search, { edge, requests: () => sent });
  }, { now: () => clock, main: wrap('main', one.main), ...(one.second ? { second: wrap('second', one.second) } : {}) });
})));

test('server.mjs 隨機對照：同一個伺服器依序回答，結果和標準答案一致', { timeout: 120000 }, async () => {
  const list = cases(SERVER_CASES, SEED + 1, { alias: false }), join = name => ({ series: list.flatMap(one => one[name]?.series || []), cards: list.flatMap(one => one[name]?.cards || []) });
  await viaServer(search => runAll(list, one => check(one, search)), { main: createSearchDb(join('main')), second: createSearchDb(join('second')) });
});
