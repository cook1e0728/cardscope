import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PriceHistoryValidationError,
  assertPriceSourceAllowed,
  buildPriceHistoryCoverage,
  comparePriceObservations,
  encodePriceHistoryCursor,
  normalizePriceObservation,
  planPriceHistory
} from '../providers/price-history.mjs';

const observation=(overrides={})=>({
  source:'pokemon',
  cardId:'sv4a-347',
  priceType:'buyback',
  currency:'JPY',
  amount:12000,
  observedAt:'2026-09-01T00:00:00.000Z',
  ...overrides
});

test('disabled source policy is explicit and cannot be overridden',()=>{
  assert.throws(()=>assertPriceSourceAllowed('yuyutei'),error=>error instanceof PriceHistoryValidationError&&error.code==='SOURCE_POLICY_BLOCKED');
  assert.throws(()=>normalizePriceObservation(observation({source:'yuyutei'})),error=>error.code==='SOURCE_POLICY_BLOCKED');
  assert.throws(()=>normalizePriceObservation(observation({source:'yuyutei'}),{approvedSources:['yuyutei']}),error=>error.code==='SOURCE_POLICY_BLOCKED');
});

test('unknown external source requires an explicit approval',()=>{
  assert.throws(()=>normalizePriceObservation(observation({source:'partner-feed'})),error=>error.code==='SOURCE_POLICY_UNKNOWN');
  const row=normalizePriceObservation(observation({source:'partner-feed'}),{approvedSources:['partner-feed']});
  assert.equal(row.source,'partner-feed');
  assert.equal(row.policy_status,'enabled');
});

test('observation validation requires price dimensions, stable identity and timestamp',()=>{
  assert.throws(()=>normalizePriceObservation(observation({cardId:null})),error=>error.code==='CARD_IDENTITY_REQUIRED');
  assert.throws(()=>normalizePriceObservation(observation({priceType:null})),error=>error.code==='PRICE_TYPE_REQUIRED');
  assert.throws(()=>normalizePriceObservation(observation({currency:'NT$'})),error=>error.code==='CURRENCY_INVALID');
  assert.throws(()=>normalizePriceObservation(observation({amount:'not-a-price'})),error=>error.code==='AMOUNT_INVALID');
  assert.throws(()=>normalizePriceObservation(observation({observedAt:'not-a-date'})),error=>error.code==='TIMESTAMP_INVALID');
  assert.throws(()=>normalizePriceObservation({source:'pokemon',priceType:'buyback',currency:'JPY',amount:1,observedAt:'2026-09-01T00:00:00Z',cardName:'皮卡丘'}),error=>error.code==='CARD_IDENTITY_REQUIRED');
});

test('observation keys are deterministic and exact duplicates are idempotent',()=>{
  const first=normalizePriceObservation(observation());
  const reordered=normalizePriceObservation({observedAt:observation().observedAt,amount:12000,currency:'jpy',priceType:'BUYBACK',card_id:'sv4a-347',provider:'pokemon'});
  assert.equal(first.observation_key,reordered.observation_key);
  const plan=planPriceHistory([observation(),observation()],{existingObservations:[]});
  assert.equal(plan.accepted,1);
  assert.equal(plan.skipped.duplicates,1);
  const replay=planPriceHistory([observation()],{existingObservations:plan.upserts});
  assert.equal(replay.accepted,0);
  assert.equal(replay.skipped.duplicates,1);
});

test('unchanged snapshots are skipped and changed snapshots link and calculate changes',()=>{
  const base=observation();
  const plan=planPriceHistory([
    base,
    observation({amount:12000,observedAt:'2026-09-02T00:00:00.000Z'}),
    observation({amount:15000,observedAt:'2026-09-03T00:00:00.000Z'})
  ]);
  assert.equal(plan.accepted,2);
  assert.equal(plan.skipped.unchanged,1);
  const changed=plan.upserts.at(-1);
  assert.equal(changed.previous_observation_key,plan.upserts[0].observation_key);
  assert.equal(changed.comparison_key,plan.upserts[0].comparison_key);
  assert.match(changed.comparison_key,/^phc_[0-9a-f]{64}$/);
  assert.equal(changed.change_amount,3000);
  assert.equal(changed.change_percent,25);
  assert.equal(changed.change_direction,'up');
});

test('comparisons never cross source, price type, currency or card identity',()=>{
  const previous=normalizePriceObservation(observation({amount:10000}));
  for(const overrides of [
    {source:'yugioh'},
    {priceType:'listing'},
    {currency:'USD'},
    {cardId:'other-card'}
  ]){
    const current=normalizePriceObservation(observation({amount:12000,...overrides}),{approvedSources:['yugioh']});
    const result=comparePriceObservations(previous,current);
    assert.equal(result.comparable,false);
    assert.equal(result.reason,'DIMENSION_MISMATCH');
  }
  const comparable=comparePriceObservations(previous,normalizePriceObservation(observation({amount:12000,observedAt:'2026-09-02T00:00:00Z'})));
  assert.equal(comparable.comparable,true);
  assert.equal(comparable.changePercent,20);
});

test('bounded plans support deterministic cursor resume',()=>{
  const rows=[1,2,3].map(index=>observation({amount:10000+index*100,observedAt:`2026-09-0${index}T00:00:00.000Z`}));
  const first=planPriceHistory(rows,{limit:2});
  assert.equal(first.scanned,2);
  assert.equal(first.hasMore,true);
  assert.ok(first.nextCursor);
  const second=planPriceHistory(rows,{limit:2,cursor:first.nextCursor,existingObservations:first.upserts});
  assert.equal(second.scanned,1);
  assert.equal(second.accepted,1);
  assert.equal(second.hasMore,false);
  assert.equal(second.nextCursor,null);
  assert.equal(encodePriceHistoryCursor(normalizePriceObservation(rows[1])),first.nextCursor);
});

test('coverage metadata is honest about source scope and missing denominators',()=>{
  const coverage=buildPriceHistoryCoverage([
    observation({amount:10000}),
    observation({amount:11000,observedAt:'2026-09-02T00:00:00Z',cardId:'sv4a-348'})
  ]);
  assert.equal(coverage.scope,'approved-external-observations');
  assert.equal(coverage.sample,true);
  assert.equal(coverage.complete,false);
  assert.equal(coverage.completeness,'unknown');
  assert.equal(coverage.denominatorStatus,'unknown');
  assert.deepEqual(coverage.sources,['pokemon']);
  assert.deepEqual(coverage.priceTypes,['buyback']);
  assert.equal(coverage.uniqueCards,2);
  assert.equal(coverage.observationWindow.earliest,'2026-09-01T00:00:00.000Z');
  assert.equal(coverage.observationWindow.latest,'2026-09-02T00:00:00.000Z');
});

// 價格歷史 API：TCG API 轉來的 TCGplayer 價（variant 'tcgapi-…'）去掉前綴，前端才對得到 market 紀錄；Cardmarket 的 variant 不動。
process.env.PORT = '0';
process.env.CATALOG_SYNC_ON_START = 'false';
process.env.CATALOG_WARM_ON_START = 'false';
const { buildPriceHistory, server } = await import('../server.mjs?price-history-variant');
test.after(async () => {
  if (!server.listening) return;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
});

test('retired tcgapi-* rows are excluded; tcgcsv-* and plain tcgdex rows stay on separate lines', () => {
  const row = (provider, variant, currency, snapshot_date, amount) => ({ card_id: 'c1', provider, variant, currency, snapshot_date, amount });
  const body = buildPriceHistory([
    row('tcgplayer', 'tcgapi-holofoil', 'USD', '2026-11-01', 5),
    row('tcgplayer', 'tcgcsv-holofoil', 'USD', '2026-11-02', 6),
    row('tcgplayer', 'holofoil', 'USD', '2026-10-01', 4),
    row('tcgplayer', 'tcgapi-normal', 'USD', '2026-11-01', 1),
    row('cardmarket', 'normal', 'EUR', '2026-11-01', 2)
  ], { card: { id: 'c1', printings: [] }, requestedId: 'c1', fx: { rates: { USD: 30, EUR: 36 } }, now: Date.parse('2026-11-03T00:00:00Z') });
  const keys = body.series.map(s => `${s.provider}:${s.rawVariant || s.variant}:${s.points.length}`).sort();
  assert.deepEqual(keys, ['cardmarket:normal:1', 'tcgplayer:holofoil:1', 'tcgplayer:tcgcsv-holofoil:1']);
});

test('2026-12-22 前抄自其他版本的反閃價不畫進走勢；自己有價的反閃版照舊', async () => {
  const worker = await import('../providers/read-api.mjs');
  const row = (variant, snapshot_date, amount, provider = 'cardmarket') => ({ card_id: 'c1', provider, variant, currency: provider === 'cardmarket' ? 'EUR' : 'USD', snapshot_date, amount });
  const rows = [
    row('normal', '2026-12-12', 3.11), row('normal', '2026-12-19', 3.2), row('normal', '2026-12-22', 3.2),
    row('reverse', '2026-12-12', 3.11), row('reverse', '2026-12-15', 27), row('reverse', '2026-12-19', 3.2), row('reverse', '2026-12-22', 27.53), row('reverse', '2026-12-23', 27.6),
    row('reverse', '2026-12-12', 3.11, 'tcgplayer')
  ];
  for (const build of [buildPriceHistory, worker.buildPriceHistory]) {
    const { series } = build(rows, { card: { id: 'c1', printings: [] }, requestedId: 'c1', fx: { rates: { USD: 30, EUR: 36 } }, now: Date.parse('2026-12-24T00:00:00Z') });
    const dates = key => series.find(s => `${s.provider}:${s.variant}` === key).points.map(p => p.date.slice(5));
    assert.deepEqual(dates('cardmarket:normal'), ['12-12', '12-19', '12-22']);
    assert.deepEqual(dates('cardmarket:reverse'), ['12-15', '12-22', '12-23']);
    assert.deepEqual(dates('tcgplayer:reverse'), ['12-12']);
  }
});
