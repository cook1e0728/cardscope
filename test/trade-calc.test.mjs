import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const read = name => readFileSync(new URL(`../${name}`, import.meta.url), 'utf8');
const storeSource = read('collection-store.js');
const ui = read('ui-enhancements.js');
const win = {};
new Function('window', storeSource)(win);
const CS = win.CollectionStore;

const between = (from, to) => {
  const start = ui.indexOf(from), end = ui.indexOf(to, start);
  assert.ok(start >= 0 && end > start, `${from} … ${to}`);
  return ui.slice(start, end);
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const price = (provider, variant, amount, amountTwd, snapshotDate = '2026-12-03', currency = provider === 'cardmarket' ? 'EUR' : 'USD') => ({
  provider, variant, currency, amount, amountTwd, snapshotDate
});

test('tradeBalance: compares per provider without mixing, tracks counts, missing prices, and diff signs', () => {
  const prices = {
    a: [price('cardmarket', 'holo', 15, 500), price('tcgplayer', 'holofoil', 20, 650)],
    b: [price('cardmarket', 'holo', 20, 700)],
    c: [], // no price at all
    d: [price('cardmarket', 'holo', 50, 1650), price('tcgplayer', 'holofoil', 10, 300)],
    e: [price('cardmarket', 'holo', 5, 100), price('cardmarket', 'reverse', 2, 50)] // multiple finishes
  };

  // Positive diff on Cardmarket (+450), negative diff on TCGplayer (-350), card c missing price
  const out = CS.tradeBalance(
    [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    [{ id: 'd' }, { id: 'e', finish: 'reverse' }],
    prices
  );
  assert.deepEqual(out.byProvider.cardmarket, {
    give: 1200,
    get: 1700,
    diff: 500,
    giveCounted: 2,
    getCounted: 2
  });
  assert.deepEqual(out.byProvider.tcgplayer, {
    give: 650,
    get: 300,
    diff: -350,
    giveCounted: 1,
    getCounted: 1
  });
  assert.equal(out.give.total, 3);
  assert.equal(out.get.total, 2);

  // Even trade (diff === 0) and provider omitted when neither side has a price from it
  const even = CS.tradeBalance([{ id: 'b' }], [{ id: 'b' }], prices);
  assert.deepEqual(Object.keys(even.byProvider), ['cardmarket']);
  assert.equal(even.byProvider.cardmarket.diff, 0);

  // Empty sides
  const empty = CS.tradeBalance([], [], prices);
  assert.deepEqual(empty.byProvider, {});
});

test('trade calculator UI wiring: menu item, quick-fill labels, aria-live, 44px targets, <640px stack, CSP clean', () => {
  assert.match(ui, /data-coll-trade-calc title="比較交換雙方卡片的參考總值">面交計算機</);
  assert.ok(ui.indexOf('data-coll-copy-trade') < ui.indexOf('data-coll-trade-calc'), '面交計算機 appears after 複製收換清單');
  assert.match(ui, /加入我的可換卡/);
  assert.match(ui, /加入我的願望單/);
  assert.match(ui, /id="collTradeCalcTitle" tabindex="-1">面交計算機/);
  assert.match(ui, /id="tcSummary" aria-live="polite"/);
  assert.match(ui, /有卡沒有該來源參考價時，差額只供參考。/);
  assert.match(ui, /參考價是歐美平台行情換算，不是台灣成交價；TCGplayer 的價格大約是近全新品相，有磨損的卡通常便宜很多。面交請以雙方議定為準。/);
  assert.match(ui, /@media\(max-width:639px\)\{\.tc-cols\{grid-template-columns:1fr\}\}/);
  assert.match(ui, /\.tc-close,\.tc-fill,\.tc-remove\{min-width:44px;min-height:44px/);
  assert.doesNotMatch(ui, /[\s"'`]on[a-z]+\s*=\s*\\?["']/);
});

test('trade calculator runtime: quick-fill, price Map cache, 50-card cap, and summary text (你多拿／你少拿／打平)', async () => {
  const nodes = new Map();
  const mkNode = (id = '') => {
    const el = {
      id, hidden: false, disabled: false, innerHTML: '', textContent: '', children: [],
      firstChild: null,
      setAttribute(k, v) { this[k] = v; },
      append(...items) { this.children.push(...items); if (!this.firstChild) this.firstChild = this.children[0] || null; },
      querySelector(sel) {
        if (!el._subs) el._subs = new Map();
        if (!el._subs.has(sel)) el._subs.set(sel, mkNode());
        return el._subs.get(sel);
      }
    };
    if (id) nodes.set(id, el);
    return el;
  };
  const host = mkNode('collTradeCalc');
  host.firstChild = mkNode(); // pretend skeleton is already mounted
  const summary = mkNode('tcSummary');
  const fetchCalls = [];
  const pricesDb = {
    t1: [price('cardmarket', 'holo', 30, 1200), price('tcgplayer', 'holofoil', 30, 900)],
    w1: [price('cardmarket', 'holo', 40, 1650), price('tcgplayer', 'holofoil', 20, 600)],
    w2: [] // missing price
  };
  const sandbox = vm.createContext({
    CS, e: esc, $: id => nodes.get(id) || null,
    C: { series: [] },
    setCodeText: v => String(v || ''),
    watchlistMeta: { t1: { refJpy: 5000 } },
    jpyText: jpy => `¥${jpy.toLocaleString('en-US')}`, parseJpy: v => Number(String(v).replace(/\D/g, '')) || 0,
    cardOpenId: c => c.id,
    cardForWatch: id => ({ id, nameZh: `卡 ${id}`, officialCardNumber: id, v: 1 }),
    collectionItems: () => [{ id: 't1', quantity: 2, trade: 1, finish: '' }],
    collectionEntries: () => [{ id: 't1', quantity: 2, trade: 1, finish: '' }, { id: 'w1', quantity: 0, wish: true }, { id: 'w2', quantity: 0, wish: true }],
    fetch: async (_url, opts) => {
      const req = JSON.parse(opts.body);
      fetchCalls.push(req.cardIds);
      return { ok: true, json: async () => ({ data: { cards: req.cardIds.map(id => ({ cardId: id, prices: pricesDb[id] || [] })) } }) };
    },
    setTimeout, clearTimeout
  });
  vm.runInContext(between('// ── 面交計算機', 'function renderCollectionExtras'), sandbox);

  vm.runInContext('tradeCalc.open = true', sandbox);
  sandbox.fillTradeCalc('give');
  sandbox.fillTradeCalc('get');
  await new Promise(r => setImmediate(r));
  await new Promise(r => setImmediate(r));

  assert.equal(fetchCalls.length, 2, 'fetches give and get newly added ids');
  assert.match(summary.innerHTML, /歐洲 Cardmarket<\/b>：給出 NT\$ 1,200（1\/1 張有價）・換到 NT\$ 1,650（1\/2）・差額 \+NT\$ 450（你多拿）/);
  assert.match(summary.innerHTML, /美國 TCGplayer<\/b>：給出 NT\$ 900（1\/1 張有價）・換到 NT\$ 600（1\/2）・差額 −NT\$ 300（你少拿）/);
  assert.match(summary.innerHTML, /有卡沒有該來源參考價時，差額只供參考。/);

  // 我的參考價：在計算機填的日圓價自成一列，只留在計算機裡
  const jpyInput = { dataset: { tcJpy: String(vm.runInContext('tradeCalc.give[0].uid', sandbox)) }, value: '5,000' };
  sandbox.setTradeCalcJpy(jpyInput);
  assert.equal(jpyInput.value, '5000');
  assert.match(summary.innerHTML, /我的參考價<\/b>：給出 ¥5,000（1\/1 張有價）・換到 ¥0（0\/2）・差額 無法比較/);
  sandbox.setTradeCalcJpy({ dataset: { tcJpy: String(vm.runInContext('tradeCalc.get[0].uid', sandbox)) }, value: '8000' });
  assert.match(summary.innerHTML, /換到 ¥8,000（1\/2）・差額 \+¥3,000（你多拿）/);
  assert.equal(sandbox.watchlistMeta.w1, undefined, '不寫回收藏');

  // Adding an already-cached id does NOT trigger a new fetch
  const beforeCalls = fetchCalls.length;
  sandbox.addTradeCalcCard('give', { id: 't1', nameZh: '卡 t1' });
  await new Promise(r => setImmediate(r));
  assert.equal(fetchCalls.length, beforeCalls, 'cached card id is not refetched');

  // Even trade shows 打平
  vm.runInContext('tradeCalc.give = [{uid:1,id:"t1",name:"卡 t1",sub:"",finish:""}]; tradeCalc.get = [{uid:2,id:"t1",name:"卡 t1",sub:"",finish:""}]; renderTradeCalcLists();', sandbox);
  assert.match(summary.innerHTML, /差額 NT\$ 0（打平）/);

  // 50-card limit per side
  for (let i = 0; i < 60; i++) sandbox.addTradeCalcCard('give', { id: `extra-${i}`, nameZh: `額外 ${i}` });
  assert.equal(vm.runInContext('tradeCalc.give.length', sandbox), 50);
  assert.match(vm.runInContext('tradeCalc.notice.give', sandbox), /每邊最多 50 張卡/);
});

test('trade calculator: a source missing on one side says it cannot compare instead of a fake difference', () => {
  const ui = readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  assert.match(ui, /const diffText=!row\.giveCounted\|\|!row\.getCounted\?'無法比較（有一邊沒有這個來源的參考價）'/);
});

test('mobile tester fixes: menu is a bottom sheet on phones, search shows rarity and price, focus stays on added card', () => {
  const ui = readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../look-v2.css', import.meta.url), 'utf8');
  assert.match(ui, /if\(open&&!matchMedia\('\(max-width:760px\)'\)\.matches\)menu\.scrollIntoView/);
  assert.match(ui, /if\(target\.closest\('\[data-coll-menu-scrim\]'\)\)\{setManageMenu\(false\)/);
  assert.match(css, /\.coll-menu\{position:fixed;z-index:31;left:0;right:0;top:auto;bottom:0;/);
  assert.match(ui, /\.tc-results\{display:grid;grid-auto-rows:max-content;/);
  assert.match(ui, /price=ref\?\.amountTwd>0\?\(old\?t\('已過期・\{price\}',\{price:fmtMoney\(ref\.amountTwd\)\}\):t\('參考價 \{price\}',\{price:fmtMoney\(ref\.amountTwd\)\}\)\):''/);
  assert.match(ui, /some\(p=>p\.stale&&\(!item\.finish\|\|CS\.finishKey\(p\.variant\)===CS\.finishKey\(item\.finish\)\)\)\?'參考價已過期（超過 14 天），未計入'/);
  assert.match(ui, /if\(q\)q\.value='';scheduleTradeCalcSearch\(side,''\);.*li:last-child`\)\?\.focus\(\)/);
  assert.match(ui, /<li class="tc-item" tabindex="-1" data-tc-item="\$\{item\.uid\}">/);
  assert.match(ui, /if\(keep\)listEl\.querySelector\(`\[data-tc-item="\$\{keep\}"\]`\)\?\.focus\(\{preventScroll:true\}\)/);
  assert.match(ui, /const before=tradeCalc\[side\]\.length;addTradeCalcCard\(side,card\);if\(tradeCalc\[side\]\.length===before\)return;/);
  assert.match(ui, /Date\.parse\(ref\.snapshotDate\+'T00:00:00\+08:00'\)/);
  assert.doesNotMatch(css, /#cardControls\{[^}]*scroll-snap-type/, 'the card toolbar no longer scrolls sideways on phones');
});

test('ADR 0064: trade calculator uses localPrice() for non-zh-TW currency display', () => {
  const summary = { innerHTML: '' };
  const host = { hidden: false, querySelector: () => null };
  const sandbox = vm.createContext({
    CS,
    localPrice: v => `$${(Number(v) / 32).toFixed(2)}`,
    e: s => String(s ?? ''),
    $: id => (id === 'collTradeCalc' ? host : id === 'tcSummary' ? summary : null),
    collectionItems: () => [],
    collectionEntries: () => [],
    cardForWatch: () => null,
    cardOpenId: c => c.id,
    usableReference: () => null,
    setCodeText: s => s || '',
    C: { series: [] },
    fetch: async () => ({ ok: true, json: async () => ({ data: { cards: [] } }) }),
    setTimeout,
    clearTimeout
  });
  vm.runInContext(between('// ── 面交計算機', 'function renderCollectionExtras'), sandbox);
  vm.runInContext('tradeCalc.open=true; tradeCalc.prices.set("a",[{provider:"cardmarket",variant:"holo",amountTwd:320}]); tradeCalc.prices.set("b",[{provider:"cardmarket",variant:"holo",amountTwd:640}]); tradeCalc.give=[{uid:1,id:"a",name:"A",sub:"",finish:""}]; tradeCalc.get=[{uid:2,id:"b",name:"B",sub:"",finish:""}]; renderTradeCalcLists();', sandbox);
  assert.match(summary.innerHTML, /\$10\.00.*\$20\.00.*\+\$10\.00/);
  assert.equal(sandbox.tradeCalcItemPriceText({ id: 'a', finish: '' }, sandbox.tradeCalcFreshPrices()), '歐洲 Cardmarket $10.00');
});
