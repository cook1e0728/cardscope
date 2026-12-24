import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { detailPriceIds, applyVersionReferencePrices } from '../providers/catalog-core.mjs';

const usd = { amount: 0.72, currency: 'USD', source: 'tcgplayer', amountTwd: 24 };
const eur = { amount: 3, currency: 'EUR', source: 'cardmarket', amountTwd: 106 };
const card = () => ({ id: 'tw', region: 'JP', printings: [{ cardId: 'us', region: 'US' }, { cardId: 'jp', region: 'JP' }, { cardId: 'tw', region: 'TW' }] });

test('詳細頁參考價照打開的版本取，不看合併後的代表卡', () => {
  assert.deepEqual(detailPriceIds(card(), 'jp'), ['jp', 'us', 'tw']);
  const priced = [{ id: 'jp', referencePrice: usd }, { id: 'us', referencePrice: eur }, { id: 'tw' }];
  const jp = applyVersionReferencePrices(card(), 'jp', priced);
  assert.deepEqual(jp.referencePrice, { ...usd, cardId: 'jp', region: 'JP' });
  assert.equal(jp.printings[0].referencePrice, eur);
  assert.equal(jp.printings[2].referencePrice, undefined);
  assert.equal(applyVersionReferencePrices(card(), 'us', priced).referencePrice.cardId, 'us');
  assert.equal(applyVersionReferencePrices(card(), 'tw', priced).referencePrice, undefined, '自己沒有價格不借別版，日版價留在日版 printing 供另列顯示');
  assert.equal(applyVersionReferencePrices(card(), 'tw', priced).printings.find(p => p.cardId === 'jp').referencePrice, usd);
  assert.equal(applyVersionReferencePrices(card(), 'jp', [{ id: 'jp' }]).referencePrice, undefined);
  const source = card(), before = JSON.stringify(source.printings), kept = source.printings;
  applyVersionReferencePrices(source, 'jp', priced);
  assert.equal(JSON.stringify(kept), before, '不改到快取裡的版本資料');
});

const ui = fs.readFileSync(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const slice = (a, b) => ui.slice(ui.indexOf(a), ui.indexOf(b, ui.indexOf(a)));
const ctx = vm.createContext({ t: (s, v) => String(s).replace(/\{(\w+)\}/g, (_, k) => v?.[k] ?? ''), e: String, rn: r => r, cardGameId: c => c.game, localPrice: n => `NT$ ${n}`, console });
vm.runInContext(`${slice('const REFERENCE_SOURCE_NAMES=', 'function cardReferenceMarkup')}\n${slice('function liveReference', '// 伺服器剛醒時')}\n${slice('function unsharedRecords', '// 決定 2：台版卡沒有台版價格時')}\n${slice('function sameHeadlineLine', '// ADR 0066')}`, ctx);
const live = (cardId, region, priceTwd, market = 'Cardmarket') => ({ priceType: 'market', market, cardId, region, amount: priceTwd / 35, currency: 'EUR', priceTwd, observedAt: '2026-12-21T00:00:00Z' });

test('頭條：用卡牆那筆；共用商品的歐元價不當頭條；絕不跨地區借價', () => {
  const ref = { ...usd, cardId: 'jp', region: 'JP', observedAt: '2026-12-21T00:00:00Z', snapshotDate: '2026-12-21' };
  const head = (referencePrice, records, meta = {}, region = 'JP') => ctx.headlineFromCardMarket({ game: 'pokemon', printings: [], referencePrice }, { records, meta }, region);
  assert.equal(head(ref, [live('jp', 'JP', 1)]).twdNum, 24);
  assert.equal(head(undefined, [live('jp', 'JP', 196000)], { sharedPriceCardIds: ['jp'] }), null);
  assert.equal(head(ref, [live('us', 'US', 30)], {}, 'US').region, 'US');
  assert.equal(head(ref, [], {}, 'TW'), null, '看台版時不可借日版價當主頭條');
  const before = head({ ...ref, changePct: 110.1, changeFrom: '2026-12-16', changeBase: 11 }, []);
  assert.deepEqual([before.twdNum, before.tone, before.pct], [24, 'none', ''], '走勢載入前只寫價格，不寫漲跌');
});

test('走勢圖回報：不同平台或不同版本的線不改頭條', () => {
  const now = { provider: 'tcgplayer', cardId: 'jp', variant: 'holofoil' };
  assert.equal(ctx.sameHeadlineLine(now, { ...now }, {}), true);
  assert.equal(ctx.sameHeadlineLine(now, { ...now, provider: 'cardmarket' }, {}), false);
  assert.equal(ctx.sameHeadlineLine(now, { ...now, cardId: 'us' }, {}), false);
  assert.equal(ctx.sameHeadlineLine(null, { provider: 'cardmarket', cardId: 'jp' }, { meta: { sharedPriceCardIds: ['jp'] } }), false);
  assert.equal(ctx.sameHeadlineLine(null, { provider: 'cardmarket', cardId: 'jp' }, {}), true);
});
