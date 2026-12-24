// ADR 0066 價格可信度：Cardmarket 三個讀數差距分級、過期降級、不可信的不進快照、頭條標示。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { cardmarketConfidence, dropStaleTcgdexPricing, parseTcgdexPricing } from '../providers/tcgdex-pricing.mjs';
import { snapshotRowsFromRecords } from '../providers/price-snapshot.mjs';
import { tStub } from './helpers/t-stub.mjs';

const cm = (trend, avg7, avg30, low = 1) => ({ id: 'SV8-132', pricing: { cardmarket: { updated: '2026-12-21T09:53:31.379Z', unit: 'EUR', idProduct: 1, trend, avg7, avg30, low } } });
const market = card => parseTcgdexPricing(card).find(r => r.priceType === 'market');

test('Cardmarket 三個讀數的最大／最小比決定可信度', () => {
  assert.equal(cardmarketConfidence(216.01, 177.14, 226.08), 'high');
  assert.equal(cardmarketConfidence(10, 16, 10), 'low');
  assert.equal(cardmarketConfidence(17.82, 33.76, 75.99), 'unreliable');
  assert.equal(cardmarketConfidence(5, null, null), 'low', '沒有平均可對照就不算高可信');
  assert.equal(market(cm(216.01, 177.14, 226.08, 99)).confidence, 'high');
  assert.equal(market(cm(17.82, 33.76, 75.99, 6.99)).confidence, 'unreliable');
});

test('TCGplayer 市價照常是高可信；掛牌價不帶可信度', () => {
  const rows = parseTcgdexPricing({ id: 'sv08-238', pricing: { tcgplayer: { unit: 'USD', updated: '2026-12-21T09:53:58.076Z', holofoil: { marketPrice: 208.42, lowPrice: 185.99 } } } }, 'sv08-238', { language: 'en' });
  assert.equal(rows.find(r => r.priceType === 'market').confidence, 'high');
  assert.equal(rows.find(r => r.priceType === 'listing').confidence, undefined);
});

test('超過 7 天的高可信降為低可信，超過 14 天照舊丟掉', () => {
  const rows = [{ observedAt: '2026-12-10T00:00:00.000Z', confidence: 'high' }, { observedAt: '2026-12-20T00:00:00.000Z', confidence: 'high' }, { observedAt: '2026-12-01T00:00:00.000Z', confidence: 'high' }];
  const kept = dropStaleTcgdexPricing(rows, { now: Date.parse('2026-12-21T00:00:00.000Z') });
  assert.deepEqual(kept.map(r => r.confidence), ['low', 'high']);
});

test('不可信的市價不寫進每日快照', () => {
  const rec = (confidence, variant) => ({ market: 'Cardmarket', priceType: 'market', amount: 20, currency: 'EUR', variant, observedAt: '2026-12-21T00:00:00.000Z', confidence });
  const { rows } = snapshotRowsFromRecords('c1', [rec('unreliable', 'holo'), rec('low', 'normal'), rec('high', 'reverse')], '2026-12-21');
  assert.deepEqual(rows.map(r => r.variant), ['normal', 'reverse']);
});

test('頭條：低可信加註、跨版本講明、不可信不顯示數字', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const from = ui.indexOf('function headlineConfidence'), to = ui.indexOf('// 詳細頁取得較新即時參考價時');
  assert.ok(from > 0 && to > from);
  const ctx = vm.createContext({ t: tStub, e: v => String(v ?? '') });
  vm.runInContext(ui.slice(from, to), ctx);
  const primary = { twd: 'NT$ 7,633', twdNum: 7633, tone: 'none', market: 'Cardmarket', region: 'JP', regionName: '日版', date: '12-21' };
  const records = [{ priceType: 'market', market: 'Cardmarket', region: 'JP', confidence: 'low' }, { priceType: 'market', market: 'Cardmarket', region: 'US', confidence: 'unreliable' }];
  assert.equal(ctx.headlineConfidence(primary, records), 'low');
  assert.equal(ctx.headlineConfidence({ ...primary, region: 'US' }, records), 'unreliable');
  assert.equal(ctx.headlineConfidence({ ...primary, market: 'TCGplayer' }, records), '');
  const low = ctx.detailHeadlineMarkup({ primary, confidence: 'low', viewingRegionName: '台版' });
  assert.match(low, /NT\$ 7,633/);
  assert.match(low, /成交少，價格僅供參考/);
  assert.match(low, /這是日版的價格，不是台版價格/);
  assert.doesNotMatch(low, /近全新品相/, 'Cardmarket 沒分卡況，不標');
  assert.match(ctx.detailHeadlineMarkup({ primary: { ...primary, market: 'TCGplayer' } }), /美國參考價[^]*日版 · TCGplayer · 近全新品相 · <span class="nowrap">12-21<\/span> 更新/);
  assert.doesNotMatch(ctx.detailHeadlineMarkup({ primary, confidence: 'high', viewingRegionName: '日版' }), /dhp-flag/);
  const unsure = ctx.detailHeadlineMarkup({ primary: { ...primary, tone: 'unsure' }, confidence: 'high' });
  assert.match(unsure, /7,633[^]*<div class="dhp-flag">價格紀錄有異常，暫不顯示漲跌<\/div>/);
  assert.doesNotMatch(unsure, /dhp-chg/);
  const bad = ctx.detailHeadlineMarkup({ primary, confidence: 'unreliable' });
  assert.doesNotMatch(bad, /7,633/);
  assert.match(bad, /暫不顯示參考價/);
});

test('頭條主平台不可信時改用其他可信平台', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  assert.match(ui, /const mRows=records\.filter\(r=>r\.priceType==='market'&&r\.confidence!=='unreliable'/, '改用其他平台時不挑不可信的紀錄');
  assert.match(ui, /if\(confidence==='unreliable'\)\{const alt=headlineFromCardMarket\(\{\.\.\.c,referencePrice:null\},m,viewingRegion,hlOpts\)/);
});

test('其他平台那一行也不列不可信的價格', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const from = ui.indexOf('function headlineConfidence'), to = ui.indexOf('function detailHeadlineMarkup');
  const ctx = vm.createContext({ t: tStub, e: v => String(v ?? ''), rn: r => ({ JP: '日版', US: '英語版' }[r] || r), localPrice: v => `NT$ ${v}` });
  vm.runInContext(
    ui.slice(ui.indexOf('function unsharedRecords'), ui.indexOf('function headlineFromRecord')) +
    ui.slice(from, to) +
    ui.slice(ui.indexOf('function otherPlatformPrices'), ui.indexOf('// 參考價下方的「去哪查行情」')),
    ctx
  );
  const records = [{ priceType: 'market', market: 'Cardmarket', region: 'US', confidence: 'unreliable', priceTwd: 3000 }, { priceType: 'market', market: 'TCGplayer', region: 'US', confidence: 'high', priceTwd: 1700 }];
  const primary = { market: 'TCGplayer', region: 'US', twdNum: 1700 };
  assert.equal(JSON.stringify(ctx.otherPlatformPrices(primary, undefined, { records }, 'pokemon', 'US')), '[]');
  const recent = [{ market: 'Cardmarket', region: 'US', twd: 'NT$ 3000', twdNum: 3000 }];
  assert.equal(JSON.stringify(ctx.otherPlatformPrices(primary, { recent }, { records }, 'pokemon', 'US')), '[]');
});

test('reverse 和其他版本共用同一個 Cardmarket 商品時讀 -holo 欄位（en ecard2-34、bw7-109）', () => {
  const pricing = { updated: '2026-12-21T09:53:31.379Z', unit: 'EUR', idProduct: 275047, trend: 80.66, avg7: 77.69, avg30: 183.81, low: 40, 'trend-holo': 19.29, 'avg7-holo': 18.42, 'avg30-holo': 12.89, 'low-holo': null };
  const card = { id: 'ecard2-34', variants_detailed: [{ type: 'normal', pricing: { cardmarket: pricing } }, { type: 'reverse', pricing: { cardmarket: pricing } }] };
  const rows = parseTcgdexPricing(card, 'ecard2-34', { language: 'en' }).map(r => [r.variant, r.priceType, r.amount, r.avg7 ?? null]);
  assert.deepEqual(rows, [['normal', 'market', 80.66, 77.69], ['normal', 'listing', 40, null], ['reverse', 'market', 19.29, 18.42]]);
});

test('頭條可信度要比對版本：同平台有好幾個版本時，不拿別的版本的等級', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const ctx = vm.createContext({});
  vm.runInContext(ui.slice(ui.indexOf('function headlineConfidence'), ui.indexOf('function detailHeadlineMarkup')), ctx);
  const { headlineConfidence } = ctx;
  const records = [
    { priceType: 'market', market: 'Cardmarket', region: 'US', variant: 'normal', confidence: 'unreliable' },
    { priceType: 'market', market: 'Cardmarket', region: 'US', variant: 'reverse', confidence: 'high' }];
  assert.equal(headlineConfidence({ market: 'Cardmarket', region: 'US', variant: 'reverse' }, records), 'high');
  assert.equal(headlineConfidence({ market: 'Cardmarket', region: 'US', variant: '' }, records), 'unreliable');
});
