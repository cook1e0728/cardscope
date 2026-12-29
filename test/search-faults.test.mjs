// 故障對照：先正常搜一次，記下這個查詢會讀資料庫的哪些東西，再讓每一種讀取各自失敗，照真正的畫面操作（index.html 的 search()）走到底。
// 規則只有兩條：恢復後 ID 與順序和正確答案完全相同；還沒恢復時，不是答案本來就對，就是有提示、可以重試，而且沒進快取。
import test from 'node:test';
import assert from 'node:assert/strict';
import { sortSearchGroups } from '../providers/search-sort.mjs';
import { openSearch } from './helpers/page.mjs';
import { createSearchDb, makeSeriesCards, viaServer, viaWorker } from './helpers/search-db.mjs';

const row = (id, game, nameZh, extra = {}) => ({ id, game, region: 'JP', language: 'ja', nameZh, officialCode: id.toUpperCase(), releaseDate: '2026-01-01', metadata: {}, aliases: [], ...extra });
const many = (count, rarity = 'C') => Array(count).fill(rarity);

// 每一種查詢：main／second 是 [系列, 卡]，expected 是正確答案的卡。w 是只有這個案例會用到的字，n 是代號用的編號。
const KINDS = {
  純系列(w, n) {
    const a = row(`onepiece-a${n}`, 'onepiece', `${w}篇`), b = row(`union-arena-a${n}`, 'union-arena', `${w}篇`), A = makeSeriesCards(a, [...many(105), 'SEC'], { name: '無關甲' }), B = makeSeriesCards(b, many(60), { name: '無關乙' });
    return { q: w, main: [[a], A], second: [[b], B], expected: [...A, ...B] };
  },
  '系列名加稀有度，另一庫是卡名'(w, n) {
    const a = row(`onepiece-b${n}`, 'onepiece', `${w}篇`), b = row(`union-arena-b${n}`, 'union-arena', '其他系列'), A = makeSeriesCards(a, [...many(98), ...many(22, 'SR')], { name: '無關甲' }), B = makeSeriesCards(b, many(60, 'SR'), { name: w });
    return { q: `${w} SR`, main: [[a], A], second: [[b], B], expected: [...A.slice(98), ...B] };
  },
  純卡名(w, n) {
    const a = row(`onepiece-c${n}`, 'onepiece', '其他系列'), b = row(`union-arena-c${n}`, 'union-arena', '其他系列'), A = makeSeriesCards(a, [...many(59), 'SEC'], { name: w }), B = makeSeriesCards(b, [...many(49), 'SR'], { name: w });
    return { q: w, main: [[a], A], second: [[b], B], expected: [...A, ...B], quietWithoutCatalog: true };
  },
  '複合，系列在第二庫'(w, n) {
    const a = row(`onepiece-d${n}`, 'onepiece', '其他系列'), b = row(`yugioh-d${n}`, 'yugioh', '測試系列', { officialCode: `QX${n}` }), A = makeSeriesCards(a, many(30), { name: w }), B = makeSeriesCards(b, many(60, 'Common'), { name: w });
    return { q: `QX${n} ${w}`, main: [[a], A], second: [[b], B], expected: B };
  },
  '複合，系列在主庫'(w, n) {
    const a = row(`onepiece-e${n}`, 'onepiece', '測試系列', { officialCode: `QY${n}` }), b = row(`yugioh-e${n}`, 'yugioh', '其他系列'), A = makeSeriesCards(a, many(60), { name: w }), B = makeSeriesCards(b, many(30, 'Common'), { name: w });
    return { q: `${w} QY${n}`, main: [[a], A], second: [[b], B], expected: A };
  },
  '複合，沒有空格'(w, n) {
    const a = row(`onepiece-f${n}`, 'onepiece', '其他系列'), b = row(`yugioh-f${n}`, 'yugioh', '測試系列', { officialCode: `QZ${n}` }), A = makeSeriesCards(a, many(30), { name: w }), B = makeSeriesCards(b, many(60, 'Common'), { name: w });
    return { q: `QZ${n}${w}`, main: [[a], A], second: [[b], B], expected: B };
  },
  // 卡名剛好有整串字：沒拆系列也有結果，但那不是正確答案。
  '複合，整串字也是別張卡的名字'(w, n) {
    const a = row(`onepiece-g${n}`, 'onepiece', '其他系列'), b = row(`yugioh-g${n}`, 'yugioh', '測試系列', { officialCode: `QW${n}` }), A = makeSeriesCards(a, many(3), { name: `QW${n} ${w}` }), B = makeSeriesCards(b, many(60, 'Common'), { name: w });
    return { q: `QW${n} ${w}`, main: [[a], A], second: [[b], B], expected: B };
  },
  '俗稱'(w, n) {
    const a = row(`onepiece-h${n}`, 'onepiece', '其他系列'), b = row(`union-arena-h${n}`, 'union-arena', '其他系列'), A = makeSeriesCards(a, many(60), { name: 'ブロリー' }), B = makeSeriesCards(b, many(50), { name: 'Broly' });
    return { q: '布羅利', main: [[a], A], second: [[b], B], expected: [...A, ...B] };
  },
  '中間有標點的卡名'(w, n) {
    const a = row(`onepiece-i${n}`, 'onepiece', '其他系列'), b = row(`union-arena-i${n}`, 'union-arena', '其他系列'), name = [...w].join('・'), A = makeSeriesCards(a, many(60), { name }), B = makeSeriesCards(b, many(50), { name });
    return { q: w, main: [[a], A], second: [[b], B], expected: [...A, ...B] };
  },
  單字(w, n) {
    const char = String.fromCodePoint(0x7400 + n), a = row(`onepiece-j${n}`, 'onepiece', '其他系列'), b = row(`union-arena-j${n}`, 'union-arena', '其他系列'), A = makeSeriesCards(a, many(110), { name: `${char}卡` }), B = makeSeriesCards(b, many(40), { name: `${char}卡` });
    return { q: char, main: [[a], A], second: [[b], B], expected: [...A, ...B], quietWithoutCatalog: true };
  },
  '真的沒有'(w, n) {
    const a = row(`onepiece-k${n}`, 'onepiece', '其他系列'), b = row(`union-arena-k${n}`, 'union-arena', '其他系列');
    return { q: w, main: [[a], makeSeriesCards(a, many(3))], second: [[b], makeSeriesCards(b, many(3))], expected: [] };
  }
};
const digits = '零壹貳參肆伍陸柒捌玖', word = n => `鑫${[...String(1000 + n).slice(1)].map(d => digits[d]).join('')}`;
const makeCase = (kind, n, sort = '') => ({ kind, sort, ...KINDS[kind](word(n), n) });

// 一種讀取：哪個資料庫、哪個路徑、拿來做什麼。同一個路徑用途不同就是不同的讀取。
function readKind(name, path, params, body) {
  const by = path === '/tcg_cards' && params.get('order') === 'created_at.asc' ? 'catalog' : ['series_id', 'card_id', 'canonical_id', 'id', 'or'].filter(key => params.get(key)).join('+');
  return `${name} ${path}${by && `?${by}`}${body && 'p_limit' in body && path.endsWith('ranked') ? (body.p_series_ids ? ' 系列內' : 'p_offset' in body ? '' : ' 四參數') : ''}`;
}
// 會看讀取種類決定要不要失敗的假資料庫。fault：{ reads:Set, left }；left 是還要失敗幾次。
function faulty(input) {
  const state = { fault: null, seen: null, hit: 0 }, dbs = {};
  for (const name of ['main', 'second']) {
    const db = createSearchDb({ series: input[name][0], cards: input[name][1] });
    dbs[name] = { answer(path, params, body) {
      const kind = readKind(name, path, params, body);
      state.seen?.add(kind);
      if (state.fault?.reads.has(kind) && state.fault.left > 0) { state.fault.left -= 1; state.hit += 1; return [{ message: 'boom' }, 500]; }
      return db.answer(path, params, body);
    } };
  }
  return { state, dbs };
}
const quiet = async run => { const { error } = console; console.error = () => {}; try { return await run(); } finally { console.error = error; } };
const label = (one, plan) => `${one.kind}${one.sort ? `（${one.sort}）` : ''}：${plan.reads.join(' ＋ ')} 在${plan.later ? '後頁' : '首屏'}${plan.once ? '失敗一次' : '連續失敗'}，按${plan.press === 'more' ? '載入更多' : '重試'}${plan.cold ? '，每頁都是新的執行個體' : ''}`;

// 走完一次搜尋。連續失敗的在第三次按鈕後恢復。回傳有沒有真的碰到那個故障、過程有沒有提示。
async function walk(one, plan, search, state, edge = null) {
  const at = label(one, plan), sorted = sort => sortSearchGroups(one.expected.map(card => ({ id: card.id, game: card.game, rarity: card.rarity, number: card.officialCardNumber, releaseDate: card.printings[0].releaseDate, parallel: 0 })), sort).map(group => group.id), plain = one.expected.map(card => card.id);
  let presses = 0, notices = 0;
  const arm = () => { state.hit = 0; state.fault = { reads: new Set(plan.reads), left: plan.once ? 1 : Infinity }; };
  const page = openSearch(async params => {
    const before = edge?.length, body = await search({ ...params, limit: String(plan.limit || params.limit) });
    if (edge && body.meta.partial) assert.equal(edge.length, before, `${at}：沒查完整卻寫進快取`);
    return body;
  });
  if (!plan.later) arm();
  await page.start(one.q, one.sort);
  if (plan.later) arm();
  for (let step = 0; ; step += 1) {
    assert.ok(step < 30, `${at}：停不下來`);
    const right = page.sort() ? sorted(page.sort()) : plain, ids = page.ids();
    if (page.noticed()) {
      assert.ok(state.hit, `${at}：沒有失敗卻有提示`);
      notices += 1; presses += 1;
      if (presses === 3) state.fault = null;
      assert.ok(presses < 8, `${at}：恢復後還是一直說沒查完整`);
      await (plan.press === 'more' && page.canLoadMore() ? page.loadMore() : page.retry());
      continue;
    }
    assert.deepEqual(ids, right.slice(0, ids.length), `${at}：沒有提示，但內容或順序和正確答案不同`);
    if (!page.canLoadMore()) { assert.equal(ids.length, right.length, `${at}：沒有提示卻只有 ${ids.length}／${right.length} 張`); break; }
    await page.loadMore();
  }
  state.fault = null;
  return { hit: state.hit > 0, notices };
}

// 正常走一次，分別記下首屏與後頁讀了什麼；再讓其中一種一直失敗，看失敗後會改讀什麼，那些也要能失敗。
async function listReads(one, cold, extra = []) {
  const { state, dbs } = faulty(one), reads = { first: new Set(), later: new Set() };
  await viaWorker(async search => {
    const page = openSearch(params => search(params));
    state.fault = { reads: new Set(extra), left: Infinity };
    state.seen = reads.first; await page.start(one.q, one.sort);
    state.seen = reads.later;
    for (let i = 0; i < 6 && page.canLoadMore() && !page.noticed(); i += 1) await page.loadMore();
  }, { ...dbs, cold });
  return reads;
}

async function runAll(plans, run) {
  const failed = [];
  for (const plan of plans) try { await run(plan); } catch (error) { failed.push(error.message.split('\n')[0]); }
  assert.equal(failed.length, 0, `${failed.length}/${plans.length} 種情況不對：\n${failed.slice(0, 40).join('\n')}`);
}

const CASES = [...Object.keys(KINDS).map(kind => [kind, '']), ['純系列', 'rarity-desc'], ['純卡名', 'rarity-desc'], ['俗稱', 'number-desc']];
for (const [kind, sort] of CASES) test(`Worker 故障對照：${kind}${sort ? `（${sort}）` : ''}`, { timeout: 120000 }, () => quiet(async () => {
  const one = makeCase(kind, 1, sort), plans = [{ reads: [], press: 'more' }];
  for (const cold of [false, true]) {
    const reads = await listReads(one, cold);
    for (const later of [false, true]) for (const read of reads[later ? 'later' : 'first']) {
      for (const once of [true, false]) for (const press of cold ? [once ? 'retry' : 'more'] : ['retry', 'more']) plans.push({ reads: [read], later, once, press, cold });
      // 失敗後才會用到的備援讀取，跟著一起失敗。
      if (!later) for (const backup of (await listReads(one, cold, [read])).first) if (!reads.first.has(backup)) plans.push({ reads: [read, backup], later, once: false, press: 'more', cold });
    }
  }
  assert.ok(plans.some(plan => plan.reads[0] === 'second /tcg_series') && plans.some(plan => plan.reads[0]?.includes('/rpc/search_cards_ranked')), '應該列得出目錄與排名查詢');
  let hits = 0;
  await runAll(plans, async plan => {
    const { state, dbs } = faulty(one);
    await viaWorker(async (search, main, second, edge) => {
      const result = await walk(one, plan, search, state, edge);
      hits += result.hit;
      // 第二庫的目錄讀不到，不影響單純的卡名：不能多出提示。
      if (one.quietWithoutCatalog && plan.reads.join() === 'second /tcg_series') assert.equal(result.notices, 0, `${label(one, plan)}：多出不必要的提示`);
    }, { ...dbs, cold: plan.cold });
  });
  assert.ok(hits > plans.length / 2, `只有 ${hits}/${plans.length} 種真的失敗過`);
}));

test('server.mjs 故障對照：同一個伺服器，每種情況用自己的字', { timeout: 120000 }, async () => {
  const kinds = Object.keys(KINDS).filter(kind => kind !== '俗稱'), plans = [], catalog = [];
  let n = 100;
  for (const read of ['second /tcg_series', 'second /tcg_games', 'main /tcg_series', 'main /tcg_cards?catalog']) for (const kind of kinds) catalog.push({ one: makeCase(kind, n += 1), read });
  // 目錄以外的讀取照 Worker 列出來的，兩邊用同一套查詢；俗稱只有一個字可用，所以每種情況換一個每頁張數，才不會拿到前一次的快取。
  await quiet(async () => {
    for (const kind of Object.keys(KINDS)) {
      const reads = await listReads(makeCase(kind, 1), false);
      for (const later of [false, true]) for (const read of reads[later ? 'later' : 'first']) if (!/tcg_games|tcg_series|\?catalog|\?card_id/.test(read)) {
        n += 1;
        plans.push({ one: makeCase(kind, kind === '俗稱' ? 99 : n), reads: [read], later, once: n % 3 === 0, press: n % 2 ? 'more' : 'retry', ...(kind === '俗稱' ? { limit: 60 - plans.length % 20 } : {}) });
      }
    }
  });
  const all = [...new Set([...catalog, ...plans].map(plan => plan.one))], join = name => [all.flatMap(one => one[name][0]), all.flatMap(one => one[name][1])];
  const { state, dbs } = faulty({ main: join('main'), second: join('second') });
  await viaServer(async search => {
    // 伺服器讀到一次完整目錄就會記住，所以先在目錄讀不到時把每種查詢都搜過，再一起恢復、按下去。
    const opened = [];
    await runAll(catalog, async ({ one, read }) => {
      const page = openSearch(params => search(params)), at = `${one.kind}：${read} 讀不到`, right = one.expected.map(card => card.id);
      state.fault = { reads: new Set([read]), left: Infinity };
      await page.start(one.q);
      if (!page.noticed()) assert.deepEqual(page.ids(), right.slice(0, 48), `${at}：沒有提示，但內容不對`);
      if (one.quietWithoutCatalog && read.startsWith('second')) assert.equal(page.noticed(), false, `${at}：多出不必要的提示`);
      opened.push({ page, right, at });
    });
    state.fault = null;
    await runAll(opened, async ({ page, right, at }) => {
      if (page.noticed()) await (page.canLoadMore() ? page.loadMore() : page.retry());
      while (page.canLoadMore() && !page.noticed()) await page.loadMore();
      assert.deepEqual([page.noticed(), page.ids()], [false, right], `${at}：恢復後和正確答案不同`);
    });
    let hits = 0;
    await runAll(plans, async plan => { hits += (await walk(plan.one, plan, search, state)).hit; });
    assert.ok(hits > plans.length / 2, `只有 ${hits}/${plans.length} 種真的失敗過`);
  }, dbs);
});
