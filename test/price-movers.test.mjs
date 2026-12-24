import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

process.env.PORT = '0';
process.env.CATALOG_SYNC_ON_START = 'false';
process.env.CATALOG_WARM_ON_START = 'false';
const { buildPriceMovers, server } = await import('../server.mjs?price-movers');
test.after(async () => {
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('price movers split by direction, convert to TWD and skip broken rows', () => {
  const fx = { rates: { EUR: 35 } };
  const row = { direction: 'up', card_id: 'pokemon-a', variant: 'normal', currency: 'EUR', from_date: '2026-10-16', from_amount: '10.00', to_date: '2026-10-29', to_amount: '15.00', change_percent: '50.0', name_zh: null, name_ja: 'ピカチュウ', card_number: '001', series_code: 'SV1', series_name: '系列', image_url: null };
  const body = buildPriceMovers([row, { ...row, direction: 'down', card_id: 'pokemon-b', to_amount: '5.00', change_percent: '-50.0' }, { ...row, card_id: null }], fx, Date.UTC(2026, 9, 30));
  assert.equal(body.data.up.length, 1);
  assert.equal(body.data.down.length, 1);
  assert.equal(body.data.up[0].name, 'ピカチュウ');
  assert.deepEqual(body.data.up[0].from, { date: '2026-10-16', amount: 10, amountTwd: 350 });
  assert.equal(body.data.down[0].to.amountTwd, 175);
  assert.match(body.meta.note, /不是成交價/);
});

test('跨過 12-22 的反閃版漲跌是換算法造成的，漲跌兩邊都不上榜', () => {
  const row = { direction: 'up', card_id: 'a', variant: 'reverse', currency: 'EUR', from_date: '2026-12-12', from_amount: '5.21', to_date: '2026-12-22', to_amount: '10.72', change_percent: '105.8' };
  const ids = list => list.map(item => item.cardId);
  const { data } = buildPriceMovers([
    row, { ...row, card_id: 'down', direction: 'down' },
    { ...row, card_id: 'holo', variant: 'holo' }, { ...row, card_id: 'before', to_date: '2026-12-20' }, { ...row, card_id: 'after', from_date: '2026-12-22', to_date: '2027-01-05' },
    { ...row, card_id: 'down-holo', direction: 'down', variant: 'holo' }
  ], { rates: { EUR: 35 } });
  assert.deepEqual([ids(data.up), ids(data.down)], [['holo', 'before', 'after'], ['down-holo']]);
});

test('a card with only an English name shows that name, not its number', async () => {
  const row = { direction: 'up', card_id: 'pokemon-x', currency: 'EUR', from_date: '2026-10-16', from_amount: '10', to_date: '2026-10-29', to_amount: '30', change_percent: '200', name_zh: null, name_ja: null, name_en: 'Dark Exeggutor', card_number: '33' };
  assert.equal(buildPriceMovers([row], { rates: { EUR: 35 } }).data.up[0].name, 'Dark Exeggutor');
  const sql = await readFile(new URL('../supabase/migrations/20261108090000_price_movers_name_en.sql', import.meta.url), 'utf8');
  assert.match(sql, /image_url text, name_en text\)/);
  assert.match(sql, /grant execute on function public\.price_movers\(integer, numeric, integer\) to service_role/);
});

test('movers markup uses delegated actions and the migration stays service-role only', async () => {
  const js = await readFile(new URL('../price-movers.js', import.meta.url), 'utf8');
  assert.doesNotMatch(js, /\son[a-z]+=/);
  assert.match(js, /data-do="openCard"/);
  const sql = await readFile(new URL('../supabase/migrations/20261031090000_price_movers.sql', import.meta.url), 'utf8');
  assert.match(sql, /revoke all on function public\.price_movers\(integer, numeric, integer\) from public, anon, authenticated/);
});

test('cards sharing a Cardmarket product leave the movers and get a note on the detail page', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261031100000_price_product_links.sql', import.meta.url), 'utf8');
  assert.match(sql, /l\.card_id not in \(select public\.price_products_shared\(null\)\)/);
  assert.match(sql, /coalesce\(cb\.canonical_id, cb\.id\) <> coalesce\(ca\.canonical_id, ca\.id\)/, 'the same card under two catalog rows is not a shared product');
  assert.match(sql, /alter table public\.price_product_links enable row level security/);
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /meta\.sharedPriceCardIds\?\.length/);
});

test('漲跌榜第一次讀取失敗（例如部署後 502）會再試一次；兩次都失敗就清掉，下次再請求', async () => {
  const {default: vm} = await import('node:vm');
  const {readFile} = await import('node:fs/promises');
  const source = await readFile(new URL('../price-movers.js', import.meta.url), 'utf8');
  const replies = [{ok: false, status: 502}, {ok: true, json: async () => ({data: {up: [1], down: []}})}];
  let calls = 0;
  const window = {fetch: async () => replies[Math.min(calls++, replies.length - 1)]};
  vm.runInNewContext(source, {window, fetch: window.fetch, setTimeout: fn => fn()});
  const body = await window.priceMoversShared.request();
  assert.equal(calls, 2);
  assert.deepEqual(body.data.up, [1]);

  calls = 0;
  const failing = {fetch: async () => { calls++; throw new Error('offline'); }};
  vm.runInNewContext(source, {window: failing, fetch: failing.fetch, setTimeout: fn => fn()});
  assert.equal((await failing.priceMoversShared.request())?.failed, true, '兩次都失敗要標成讀取失敗，不能當成沒資料');
  assert.equal(calls, 2);
  await failing.priceMoversShared.request();
  assert.equal(calls, 4, '失敗後不留著壞掉的結果，下一次會重新請求');
});

test('漲跌榜的資料庫函式冷啟動很慢：開機預熱，而且不用預設的 12 秒上限', async () => {
  const {readFile} = await import('node:fs/promises');
  const server = await readFile(new URL('../server.mjs', import.meta.url), 'utf8');
  assert.match(server, /'\/rpc\/price_movers'[^\n]*signal:AbortSignal\.timeout\(BROWSE_HEAVY_TIMEOUT_MS\)/);
  assert.match(server, /CATALOG_WARM_ON_START[^\n]*loadPriceMovers\(\)\.catch/);
});

test('行情頁漲跌卡：先前後金額，底部色帶放漲跌幅與差額；標題列帶第一名；缺台幣價就不寫差額', async () => {
  const {default: vm} = await import('node:vm');
  const source = await readFile(new URL('../price-movers.js', import.meta.url), 'utf8');
  const window = {cardHref: (game, id) => `/${game}/${id}`};
  vm.runInNewContext(source, {window});
  const row = {cardId: 'a', name: '<火爆獸>', seriesCode: 'ex15', cardNumber: '12', changePercent: 159.1, from: {date: '2026-12-06', amount: 9.6, amountTwd: 340}, to: {date: '2026-12-20', amount: 24.9, amountTwd: 881}};
  const {card, head} = window.priceMoversShared, up = card(row, true);
  assert.ok(up.indexOf('NT$ 340 →') < up.indexOf('NT$ 881') && up.indexOf('NT$ 881') < up.indexOf('▲ +159.1%'), '金額在漲跌幅前面');
  assert.match(up, /class="mv-diff">\+NT\$ 541</);
  assert.match(up, /&lt;火爆獸&gt;/);
  assert.doesNotMatch(up, /trend-rise/, '漲跌幅不再疊在卡圖旁');
  const down = card({...row, changePercent: -64.8, from: row.to, to: row.from}, false);
  assert.match(down, /▼ −64\.8%/); assert.match(down, /−NT\$ 541/);
  assert.doesNotMatch(card({...row, to: {...row.to, amountTwd: null}}, true), /mv-diff/);
  assert.match(head([row], true, '漲幅榜', 14), /<h3>漲幅榜<\/h3>.*近 14 天・1 張.*&lt;火爆獸&gt;.*▲ \+159\.1%/);
  assert.doesNotMatch(head([], false, '跌幅榜', 14), /mv-top/);
});
