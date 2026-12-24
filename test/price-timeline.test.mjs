import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createWorkerHandler } from '../worker/index.mjs';

const source = await readFile(new URL('../price-timeline.js', import.meta.url), 'utf8');
const cssSource = await readFile(new URL('../catalog-layout.css', import.meta.url), 'utf8');
const sandbox = { window: {} };
vm.runInNewContext(source, sandbox);
const { PriceTimeline: T } = sandbox.window;
const plain = value => JSON.parse(JSON.stringify(value));
const pt = (date, amountTwd) => ({ date, amount: amountTwd / 36, amountTwd });
const line = (over = {}) => ({ cardId: 'c', region: 'US', provider: 'cardmarket', variant: 'normal', currency: 'EUR', points: [pt('2026-10-16', 3263), pt('2026-10-19', 3038), pt('2026-10-20', 2917)], ...over });

test('days without a record hold the previous price and say so', () => {
  const [one] = T.model({ series: [line()] }, {});
  assert.deepEqual(plain(one.days.map(d => d.twd)), [3263, 3263, 3263, 3038, 2917]);
  assert.deepEqual(plain(one.days.map(d => d.fresh)), [true, false, false, true, true]);
});

test('a live price newer than the last snapshot joins the line; an older one does not', () => {
  const live = observedAt => ({ records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: 50, priceTwd: 1800, observedAt }] });
  assert.equal(T.model({ series: [line()] }, live('2026-10-22T01:00:00Z'))[0].days.at(-1).twd, 1800);
  assert.equal(T.model({ series: [line()] }, live('2026-10-10T01:00:00Z'))[0].days.at(-1).twd, 2917);
});

test('identical versions become one choice, different ones stay apart, stopped sources drop out', () => {
  const lines = T.model({ series: [line(), line({ variant: 'reverse' }), line({ variant: 'holo', points: [pt('2026-10-16', 900), pt('2026-10-20', 800)] }), line({ provider: 'tcgplayer', currency: 'USD', points: [pt('2026-10-01', 7000), pt('2026-10-02', 7100)] })] }, {}, {});
  assert.deepEqual(plain(lines.map(l => l.label)), ['normal／reverse', 'holo']);
});

test('a tiny lowest price is not shown or compared; a real gap is flagged', () => {
  const market = amount => ({ records: [{ priceType: 'listing', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount, priceTwd: Math.round(amount * 36) }] });
  const tiny = T.model({ series: [line()] }, market(0.02))[0];
  assert.equal(tiny.low, null);
  assert.equal(tiny.gap, 0);
  const real = T.model({ series: [line()] }, market(20))[0];
  assert.equal(real.low, 720);
  assert.equal(real.gap, 4);
});

test('compare text and highlights are plain and correct', () => {
  const [one] = T.model({ series: [line()] }, {});
  assert.equal(T.compareText(one.days[0], one.days[4]).text, '比 10-16 便宜 NT$ 346（↓ 11%）');
  assert.equal(T.compareText(one.days[0], one.days[0]).text, '這是 10-16 的起點');
  assert.equal(T.compareText(one.days[1], one.days[2]).tone, 'flat');
  assert.match(T.compareText(one.days[0], one.days[4], one.days).text, /↓ 11%/, '沒有異常跳動照常寫');
  assert.deepEqual(plain(T.compareText({ time: 1, twd: 100 }, { time: 3, twd: 640 }, [{ time: 1, twd: 100 }, { time: 2, twd: 1 }, { time: 3, twd: 640 }])), { tone: 'flat', text: '價格紀錄有異常，暫不顯示漲跌' });
  assert.equal(T.compareText({ time: 1, twd: 100 }, { time: 3, twd: 100 }, [{ time: 1, twd: 100 }, { time: 2, twd: 1 }, { time: 3, twd: 100 }]).text, '價格紀錄有異常，暫不顯示漲跌', '頭尾同價、中間異常也和頭條一致');
  assert.deepEqual(plain(T.recordRows([{ time: 1, twd: 1, amount: 0.02 }, { time: 2, twd: 5294, amount: 149.58 }], 'EUR')).map(row => row.change), ['+NT$ 5,293', '第一筆'], '單筆差 3 倍以上只寫金額');
  assert.deepEqual(plain(T.highlights(one.days, 0).map(h => h.index)), [3, 0, 4]);
  assert.deepEqual(plain(T.highlights([{ time: 0, twd: 5 }, { time: 864e5, twd: 5 }], 0)), []);
  assert.equal(T.rangeOptions(5).length, 0);
  assert.deepEqual(plain(T.rangeOptions(14).map(r => r.days)), [7, 0]);
});

test('no usable points means no lines, and the code never writes unescaped labels', () => {
  assert.equal(T.model({ series: [{ ...line(), points: [{ date: 'x', amountTwd: null }] }] }, {}).length, 0);
  assert.match(source, /\$\{esc\(item\.label\)\}/);
  assert.doesNotMatch(source, /\son[a-z]+=/);
});

test('chart text helpers show the full date, Taipei time and ticks at both ends', () => {
  assert.equal(T.dayText(Date.UTC(2026, 9, 30)), '2026-10-30（五）');
  assert.equal(T.sourceTime('2026-10-29T22:54:33Z'), '10-30 06:54');
  assert.equal(T.sourceTime(null), '');
  assert.deepEqual(plain(T.dateTicks(0, 10, 3)), [0, 5, 10]);
  assert.deepEqual(plain(T.dateTicks(0, 1, 5)), [0, 1]);
});

test('events: in range can be jumped to, later ones are upcoming, others and non-https links drop out', () => {
  const [one] = T.model({ series: [line()] }, {});
  const url = 'https://example.com/a';
  const items = T.eventsIn([{ date: '2026-10-19', url }, { date: '2026-11-06', url }, { date: '2026-10-01', url }, { date: '2026-10-20', url: 'javascript:alert(1)' }], one.days, 0);
  assert.deepEqual(plain(items.map(item => [item.date, item.index])), [['2026-10-19', 3], ['2026-11-06', -1]]);
  assert.equal(T.eventsIn([{ date: '2026-10-16', url }], one.days, 2).length, 0);
});

test('a live price uses its Taipei date', () => {
  const market = { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: 50, priceTwd: 1800, observedAt: '2026-10-29T22:54:33Z' }] };
  assert.equal(T.dayText(T.model({ series: [line()] }, market)[0].days.at(-1).time), '2026-10-30（五）');
});

test('current price compares with the 30-day average in plain words', () => {
  assert.equal(T.versusAverage(100, null), '');
  assert.equal(T.versusAverage(102, 100), '和近 30 天平均差不多');
  assert.match(T.versusAverage(161, 100), /貴 61%/);
  assert.equal(T.versusAverage(80, 100), '比近 30 天平均便宜 20%');
  const market = { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: 50, priceTwd: 1800, avg7: 40, avg30: 0.01, observedAt: '2026-10-22T01:00:00Z' }] };
  const [one] = T.model({ series: [line()] }, market);
  assert.equal(one.avg7, 1440);
  assert.equal(one.avg30, null);
});

test('the entrance sweep stays short; pressing play is slower but bounded', () => {
  assert.equal(T.sweepMs(5, true), 700);
  assert.equal(T.sweepMs(180, true), 1600);
  assert.equal(T.sweepMs(2, false), 1800);
  assert.equal(T.sweepMs(18, false), 4320);
  assert.equal(T.sweepMs(180, false), 6000);
});

const day = (date, twd) => ({ time: Date.parse(`${date}T00:00:00Z`), twd });

test('weekly bars start on Monday and monthly bars on the 1st; open, high, low and close come from the days', () => {
  const days = [day('2026-10-17', 10), day('2026-10-18', 8), day('2026-10-19', 9), day('2026-10-20', 30), day('2026-11-01', 20)];
  const weeks = plain(T.periodBars(days, 'week'));
  assert.deepEqual(weeks.map(b => b.key), ['2026-10-12', '2026-10-19', '2026-10-26']);
  assert.deepEqual([weeks[0].open, weeks[0].high, weeks[0].low, weeks[0].close], [10, 10, 8, 8]);
  assert.deepEqual(plain(T.periodBars(days, 'month').map(b => [b.key, b.close])), [['2026-10', 30], ['2026-11', 20]]);
});

test('the moving average stays empty until it has enough days', () => {
  assert.deepEqual(plain(T.movingAverage([10, 20, 30, 40].map(twd => ({ twd })), 3)), [null, null, 20, 30]);
});

test('only a threefold move between two records raises the thin-trading warning, and the largest one wins', () => {
  const points = values => values.map((twd, i) => ({ time: i, twd }));
  assert.equal(T.biggestJump(points([100, 200, 299])), null);
  assert.deepEqual(plain(T.biggestJump(points([100, 400, 90, 80]))), { ratio: 400 / 90, time: 2, from: 400, to: 90 });
});

test('price records read newest first and state the change from the previous record', () => {
  const rows = plain(T.recordRows([{ time: Date.UTC(2026, 9, 16), twd: 100, amount: 2.5 }, { time: Date.UTC(2026, 9, 20), twd: 50, amount: 1.25, observedAt: '2026-10-19T22:54:00Z' }], 'EUR'));
  assert.deepEqual(rows.map(r => r.original), ['€1.25', '€2.50']);
  assert.equal(rows[0].change, '−NT$ 50（−50%）');
  assert.equal(rows[0].observed, '10-20 06:54');
  assert.equal(rows[1].change, '第一筆');
});

test('a platform that stopped updating is listed apart and named in the conclusion', () => {
  const summary = plain(T.platformSummary({ series: [line(), line({ provider: 'tcgplayer', variant: 'holo', currency: 'USD', points: [pt('2026-10-01', 7000)] })] }, { variantLabel: v => v }));
  assert.deepEqual(summary.recent.map(r => r.market), ['Cardmarket']);
  assert.deepEqual(summary.stale.map(r => r.label), ['holo']);
  assert.equal(summary.text, '目前只有 Cardmarket 是近期價格，TCGplayer 停在 10-01，不能直接比。');
  assert.equal(plain(T.platformSummary({ series: [line({ variant: '' })] })).recent[0].label, '版本未標示');
});

test('search links encode the card name', () => {
  assert.equal(T.searchUrl('cardmarket', 'Mr. Mime & Co'), 'https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=Mr.%20Mime%20%26%20Co');
  assert.match(T.searchUrl('tcgplayer', 'Espeon'), /^https:\/\/www\.tcgplayer\.com\/search\/pokemon\/product\?q=Espeon$/);
});

test('the platform comparison uses the live price, the same as the chart', () => {
  const market = { records: [{ priceType: 'market', market: 'Cardmarket', cardId: 'c', variant: '', amount: 3, priceTwd: 90, observedAt: '2026-10-20T00:00:00Z' }] };
  const summary = plain(T.platformSummary({ series: [line({ variant: '', points: [pt('2026-10-01', 70)] })] }, { market }));
  assert.equal(summary.recent[0].twd, 'NT$ 90');
  assert.equal(summary.recent[0].original, '€3.00');
});

test('the graded link searches eBay sold listings for the card and number', () => {
  assert.equal(T.gradedSearchUrl('Espeon', '48'), 'https://www.ebay.com/sch/i.html?_nkw=Espeon%2048%20PSA%2010&LH_Sold=1&LH_Complete=1');
  assert.match(T.gradedSearchUrl('Espeon', ''), /_nkw=Espeon%20PSA%2010&/);
});

test('averages convert with the API exchange rate, not the rounded NT$ of a cheap card', () => {
  const market = { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: 0.12, priceTwd: 4, avg7: 0.5, avg30: 0.25, observedAt: '2026-10-22T01:00:00Z' }] };
  const history = { series: [line()], meta: { exchangeRates: { rates: { EUR: 36 } } } };
  const [one] = T.model(history, market);
  assert.equal(one.avg7, 18);
  assert.equal(one.avg30, 9);
  const [old] = T.model({ series: [line()] }, market);
  assert.equal(old.avg7, 17);
});

test('a live price one Taipei day after the snapshot with the same amount is the same observation: no flat extra point', () => {
  const last = line().points.at(-1);
  const live = (amount, observedAt) => ({ records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount, priceTwd: Math.round(amount * 36), observedAt }] });
  assert.equal(T.model({ series: [line()] }, live(last.amount, '2026-10-20T20:00:00Z'))[0].days.at(-1).time, Date.UTC(2026, 9, 20));
  assert.equal(T.model({ series: [line()] }, live(last.amount + 1, '2026-10-20T20:00:00Z'))[0].days.at(-1).time, Date.UTC(2026, 9, 21));
  assert.equal(T.model({ series: [line()] }, live(last.amount, '2026-10-24T01:00:00Z'))[0].days.at(-1).time, Date.UTC(2026, 9, 24));
});

test('ranges: 7, 30, 90 days and all, each only when the history is long enough', () => {
  assert.deepEqual(plain(T.rangeOptions(31).map(r => r.days)), [7, 0]);
  assert.deepEqual(plain(T.rangeOptions(60).map(r => r.days)), [7, 30, 0]);
  assert.deepEqual(plain(T.rangeOptions(120).map(r => r.days)), [7, 30, 90, 0]);
});

test('tcgapi-prefixed TCGplayer history matches the market record and its variant name once the server drops the prefix', () => {
  const market = { records: [{ priceType: 'market', market: 'TCGplayer', variant: 'holofoil', cardId: 'c', amount: 50, priceTwd: 1600, observedAt: '2026-10-22T01:00:00Z' }] };
  const [one] = T.model({ series: [line({ provider: 'tcgplayer', currency: 'USD', variant: 'holofoil' })] }, market, { variantLabel: v => ({ holofoil: '閃卡' })[v] || v });
  assert.equal(one.label, '閃卡');
  assert.equal(one.days.at(-1).twd, 1600);
});

test('platform links go to the exact product page when the record has one, otherwise to search', () => {
  const rec = (market, extra) => ({ priceType: 'market', market, variant: 'normal', cardId: 'c', amount: 3, priceTwd: 90, observedAt: '2026-10-20T00:00:00Z', ...extra });
  const rows = market => plain(T.platformSummary({ series: [line(), line({ provider: 'tcgplayer', currency: 'USD' })] }, { market: { records: market } })).recent;
  assert.deepEqual(rows([rec('TCGplayer', { idProduct: 123 }), rec('Cardmarket', { sourceUrl: 'https://www.cardmarket.com/en/Pokemon/Products/Singles/X/Y' })]).map(r => r.url), ['https://www.cardmarket.com/en/Pokemon/Products/Singles/X/Y', 'https://www.tcgplayer.com/product/123']);
  // a TCGdex page is not a Cardmarket page; non-https is never linked
  assert.deepEqual(rows([rec('TCGplayer', {}), rec('Cardmarket', { sourceUrl: 'https://tcgdex.dev/x' })]).map(r => r.url), [null, null]);
  assert.equal(T.productUrl('cardmarket', { sourceUrl: 'http://www.cardmarket.com/x' }), null);
  assert.equal(T.productUrl('tcgplayer', { idProduct: '' }), null);
});

test('the mounted markup keeps its accessibility hooks and no longer sweeps or tilts the card by itself', async () => {
  assert.match(source, /aria-label="\$\{esc\(t\('時間範圍'\)\)\}"/);
  assert.match(source, /aria-pressed="\$\{on\}"/);
  assert.match(source, /event\.stopPropagation\(\)/);
  assert.doesNotMatch(source, /rotateY/);
  assert.doesNotMatch(source, /play\(true\)/);
  assert.doesNotMatch(source, /data-r="jumps"/);
});

test('the chart marks the latest point and states the range change in red-up / green-down', () => {
  assert.match(source, /class="ptl-end"/);
  assert.match(source, /tone=pct<0\.5\?'flat':diff>0\?'up':'down'/);
  const css = cssSource;
  assert.match(css, /\.ptl-corner\.up\{fill:#C4000F\}/);
  assert.match(css, /\.ptl-corner\.down\{fill:#1F6F43\}/);
});

test('single line from another region includes the region prefix in model and platformSummary', () => {
  const regionLabel = r => ({ JP: '日版', TW: '台版', US: '美版' })[r] || r;
  const jpSeries = { series: [line({ region: 'JP', variant: 'holo' })] };

  const [diffModel] = T.model(jpSeries, {}, { cardRegion: 'TW', regionLabel });
  assert.equal(diffModel.label, '日版 · holo');
  assert.equal(diffModel.otherRegion, '日版');

  const [sameModel] = T.model(jpSeries, {}, { cardRegion: 'JP', regionLabel });
  assert.equal(sameModel.label, 'holo');
  assert.equal(sameModel.otherRegion, '');

  const diffSummary = plain(T.platformSummary(jpSeries, { cardRegion: 'TW', regionLabel }));
  assert.equal(diffSummary.recent[0].label, '日版 · holo');

  const diffSummaryNoVariant = plain(T.platformSummary({ series: [line({ region: 'JP', variant: '' })] }, { cardRegion: 'TW', regionLabel }));
  assert.equal(diffSummaryNoVariant.recent[0].label, '日版 · 版本未標示');

  const sameSummary = plain(T.platformSummary(jpSeries, { cardRegion: 'JP', regionLabel }));
  assert.equal(sameSummary.recent[0].label, 'holo');
});

test('detail price header prefixes region when viewing TW card priced from JP', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const extract = fnName => {
    const start = ui.indexOf(`function ${fnName}(`);
    let depth = 0, i = ui.indexOf('{', start);
    for (; i < ui.length; i++) {
      if (ui[i] === '{') depth++;
      else if (ui[i] === '}') { if (--depth === 0) break; }
    }
    return ui.slice(start, i + 1);
  };
  const fnCode = ['localPrice', 'referenceAmountText', 'referenceChangeInfo', 'usableReference', 'liveReference', 'detailPriceMarkup'].map(extract).join('\n');
  const uiSandbox = {
    t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k,
    REFERENCE_SOURCE_NAMES: { cardmarket: 'Cardmarket', tcgplayer: 'TCGplayer' },
    MARKET_VARIANTS: { holo: '閃卡 Holo' },
    cardGameId: card => card?.game || 'pokemon',
    rn: r => ({ JP: '日版', TW: '台版', US: '美版' })[r] || r,
    e: s => String(s ?? '')
  };
  vm.runInNewContext(fnCode, uiSandbox);
  const twCardWithJpPrice = {
    id: 'pk-jp-1',
    game: 'pokemon',
    region: 'JP',
    printings: [
      { cardId: 'pk-tw-1', region: 'TW' },
      { cardId: 'pk-jp-1', region: 'JP' }
    ],
    referencePrice: {
      cardId: 'pk-jp-1',
      region: 'JP',
      amount: 10,
      currency: 'EUR',
      source: 'cardmarket',
      variant: 'holo',
      snapshotDate: '2026-11-29',
      amountTwd: 360
    }
  };
  const twHtml = uiSandbox.detailPriceMarkup(twCardWithJpPrice, [], 'TW');
  assert.equal(twHtml, '', '看台版時不將日版參考價當成本版主價');
  const jpHtml = uiSandbox.detailPriceMarkup(twCardWithJpPrice, [], 'JP');
  assert.doesNotMatch(jpHtml, /日版 · Cardmarket 參考/);
  assert.match(jpHtml, /Cardmarket 參考/);
});

test('card-detail API attaches region and cardId on own printing referencePrice without cross-region borrowing', async () => {
  const fetchFn = async input => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.pathname.endsWith('/rpc/get_card_detail')) {
      return Response.json({
        cards: [
          {
            id: 'pk-jp-1', canonicalId: 'pk-jp-1', game: 'pokemon', seriesId: 's-jp', officialCardNumber: '001', nameJa: 'ピカチュウ', nameZh: '皮卡丘', aliases: [], metadata: {},
            printings: [{ id: 1, cardId: 'pk-jp-1', seriesId: 's-jp', region: 'JP', language: 'ja-JP', localSetCode: 'S1', localCardNumber: '001', rarity: 'RR', rarityCode: 'RR', imageUrl: null, imageRehostRequired: false }]
          },
          {
            id: 'pk-tw-1', canonicalId: 'pk-jp-1', game: 'pokemon', seriesId: 's-tw', officialCardNumber: '001', nameJa: 'ピカチュウ', nameZh: '皮卡丘', aliases: [], metadata: {},
            printings: [{ id: 2, cardId: 'pk-tw-1', seriesId: 's-tw', region: 'TW', language: 'zh-TW', localSetCode: 'S1F', localCardNumber: '001', rarity: 'RR', rarityCode: 'RR', imageUrl: null, imageRehostRequired: false }]
          }
        ],
        series: [
          { id: 's-jp', game: 'pokemon', officialCode: 'S1', nameJa: 'S1', region: 'JP' },
          { id: 's-tw', game: 'pokemon', officialCode: 'S1F', nameZh: 'S1F', region: 'TW' }
        ],
        games: [{ id: 'pokemon', nameZh: '寶可夢' }]
      });
    }
    if (url.pathname.endsWith('/rpc/price_reference_best')) {
      return Response.json([{ card_id: 'pk-jp-1', amount: 12, currency: 'EUR', variant: 'holo', observed_at: '2026-11-29T00:00:00Z', snapshot_date: '2026-11-29' }]);
    }
    if (url.pathname.endsWith('/rpc/price_reference_prior')) return Response.json([]);
    if (url.pathname.includes('/exchange_rates')) return Response.json([{ base: 'TWD', rates: { EUR: 35 }, fetched_at: '2026-11-29T00:00:00Z' }]);
    return Response.json([]);
  };
  const handler = createWorkerHandler({ fetchFn, edgeCache: null });
  const env = { SUPABASE_URL: 'http://mock-supabase.invalid', SUPABASE_SERVICE_KEY: 'k', PUBLIC_BASE_URL: 'https://cardseektcg.com' };
  const res = await handler.fetch(new Request('https://cardseektcg.com/api/cards/pk-tw-1'), env);
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.referencePrice, undefined, '台版自己沒價不借日版塞進 data.referencePrice');
  assert.equal(data.printings.find(p => p.cardId === 'pk-jp-1').referencePrice.amount, 12);
  const jpRes = await handler.fetch(new Request('https://cardseektcg.com/api/cards/pk-jp-1'), env);
  assert.equal(jpRes.status, 200);
  const { data: jpData } = await jpRes.json();
  assert.equal(jpData.referencePrice.cardId, 'pk-jp-1');
  assert.equal(jpData.referencePrice.region, 'JP');
});

test('timeline slider exposes human-readable aria-valuetext for day and period bars', () => {
  assert.equal(T.rangeValueText({ time: Date.UTC(2026, 9, 20), twd: 2917 }), '2026-10-20（二），NT$ 2,917');
  assert.equal(T.barValueText({ first: Date.UTC(2026, 9, 12), last: Date.UTC(2026, 9, 18), close: 1500 }, 'week'), '這週 10-12 到 10-18，NT$ 1,500');
  assert.equal(T.barValueText({ first: Date.UTC(2026, 9, 1), last: Date.UTC(2026, 9, 31), close: 2000 }, 'month'), '這個月 10-01 到 10-31，NT$ 2,000');
  assert.match(source, /setAttribute\('aria-valuetext',rangeValueText\(day\)\)/);
  assert.match(source, /setAttribute\('aria-valuetext',barValueText\(bar,period\)\)/);
});

test('external price loaders show 429 rate-limit message with retry button and remove old tab copy', async () => {
  assert.doesNotMatch(source, /重新開啟這個分頁/);
  assert.match(T.ebayMarkup({ status: 'rate-limited' }), /查詢太頻繁，請一分鐘後再試。/);
  assert.match(T.ebayMarkup({ status: 'rate-limited' }), /data-ebay-retry/);
  assert.match(T.shopsMarkup({ status: 'rate-limited' }), /查詢太頻繁，請一分鐘後再試。/);
  assert.match(T.shopsMarkup({ status: 'rate-limited' }), /data-shop-retry/);
  assert.match(T.gradedMarkup({ status: 'rate-limited' }, { nameEn: 'Pikachu', officialCardNumber: '025' }), /查詢太頻繁，請一分鐘後再試。/);
  assert.match(T.gradedMarkup({ status: 'rate-limited' }, { nameEn: 'Pikachu', officialCardNumber: '025' }), /data-graded-retry/);

  let retryClicked = 0;
  let calls = 0;
  const makeSlot = attrs => ({
    dataset: { ...attrs },
    isConnected: true,
    innerHTML: '',
    listeners: {},
    querySelector(sel) {
      return {
        addEventListener: (ev, fn) => { this.listeners[`${sel}:${ev}`] = fn; }
      };
    }
  });
  const slot = makeSlot({ priceTrend: 'card-1' });
  const fetch429 = async () => { calls++; return { ok: false, status: 429 }; };
  await T.load(slot, { fetchFn: fetch429 });
  assert.equal(calls, 1);
  assert.match(slot.innerHTML, /查詢太頻繁，請一分鐘後再試。/);
  assert.match(slot.innerHTML, /data-ptl-retry/);
  assert.equal(slot.dataset.ptState, '');
  if (slot.listeners['[data-ptl-retry]:click']) {
    retryClicked++;
    await slot.listeners['[data-ptl-retry]:click']();
  }
  assert.equal(retryClicked, 1);
  assert.equal(calls, 2);
});

test('gradedSearchUrl is surfaced in gradedSearchLink and loadSnkrdunk', () => {
  const card = { id: 'onepiece-op05-119', nameEn: 'Monkey.D.Luffy', officialCardNumber: 'OP05-119' };
  const linkHtml = T.gradedSearchLink(card);
  assert.match(linkHtml, /ebay\.com\/sch\/i\.html\?_nkw=Monkey\.D\.Luffy%20OP05-119%20PSA%2010&amp;LH_Sold=1&amp;LH_Complete=1/);
  const slot = { dataset: {}, isConnected: true, innerHTML: '' };
  T.loadSnkrdunk(slot, { card, gameId: 'onepiece', skipShopLinks: true });
  assert.match(slot.innerHTML, /到 eBay 查 PSA 10 已成交/);
  assert.doesNotMatch(slot.innerHTML, /到賣場搜這張卡/);
});

test('同期時事、這個版本的行情、每筆價格紀錄預設皆收合在 <details> 內，趨勢卡不再包含 .ptl-mini 並透過 onHeadline 回報最新價', async () => {
  const mountSandbox = { window: { cancelAnimationFrame() {}, requestAnimationFrame: () => 0, performance: { now: () => 0 } } };
  vm.runInNewContext(source, mountSandbox);
  const M = mountSandbox.window.PriceTimeline;
  const makeSlot = () => {
    const nodes = new Map();
    const makeNode = () => ({
      innerHTML: '', textContent: '', className: '', title: '', value: '', min: 0, max: 0,
      hidden: false, open: false, clientWidth: 500, clientHeight: 200, style: {}, children: [],
      dataset: {}, attrs: {},
      setAttribute(k, v) { this.attrs[k] = String(v); },
      addEventListener() {},
      querySelectorAll() { return []; },
      getComputedTextLength() { return 60; }
    });
    return {
      dataset: { priceTrend: 'c1' }, isConnected: true, innerHTML: '', nodes,
      querySelector(sel) {
        const m = sel.match(/^\[data-r="([^"]+)"\]$/);
        const key = m ? m[1] : sel;
        if (!nodes.has(key)) nodes.set(key, makeNode());
        return nodes.get(key);
      }
    };
  };
  const history = {
    series: [line()],
    meta: {
      events: [
        { date: '2026-10-19', title: '新彈發售', source: '官方', url: 'https://example.com/1' },
        { date: '2026-10-20', title: '賽事公布', source: '官方', url: 'https://example.com/2' }
      ]
    }
  };
  const fetchHistory = async () => ({ ok: true, status: 200, json: async () => history });

  const headlines = [];
  const slot1 = makeSlot();
  await M.load(slot1, { fetchFn: fetchHistory, market: {}, image: 'https://img.test/card.jpg', regionLabel: r => ({ US: '美版', JP: '日版' }[r] || r), onHeadline: h => headlines.push(h) });
  assert.doesNotMatch(slot1.innerHTML, /ptl-mini/, 'trend card no longer renders duplicated .ptl-mini thumbnail');
  assert.doesNotMatch(slot1.innerHTML, /class="ptl-big"/, 'trend card no longer renders a second giant price');
  assert.equal(headlines.length, 1);
  assert.deepEqual(plain(headlines[0]), {
    twd: 'NT$ 2,917', twdNum: 2917, tone: 'down', pct: '11',
    provider: 'cardmarket', market: 'Cardmarket', region: 'US', regionName: '美版',
    cardId: 'c', variant: 'normal', date: '10-20'
  });
  // 來源有一筆異常低價（噴火龍 10-19 記成 €0.02）：價格照樣顯示，但不說漲了幾倍；圖下仍有提醒
  const spiky = line();
  spiky.points[0] = { ...spiky.points[0], amount: 0.02, amountTwd: 1 };
  const slotSpiky = makeSlot();
  await M.load(slotSpiky, { fetchFn: async () => ({ ok: true, status: 200, json: async () => ({ series: [spiky], meta: {} }) }), market: {}, onHeadline: h => headlines.push(h) });
  assert.deepEqual([headlines[1].twd, headlines[1].tone, headlines[1].pct], ['NT$ 2,917', 'unsure', '']);
  assert.equal(slotSpiky.nodes.get('say').textContent, '價格紀錄有異常，暫不顯示漲跌');
  assert.equal(slotSpiky.nodes.get('say').className, 'ptl-say flat');
  assert.doesNotMatch(slotSpiky.nodes.get('base').innerHTML, /這段/, '圖上左上角也不寫漲跌幅');
  assert.match(slotSpiky.nodes.get('jump').innerHTML, /可能是成交稀少/);
  const eventsHtml = slot1.nodes.get('events').innerHTML;
  assert.match(eventsHtml, /^<details class="ptl-rec-details ptl-events-details"><summary>同期時事（2）<\/summary>/);
  assert.doesNotMatch(eventsHtml, /<details[^>]*\bopen\b/, '同期時事預設收合');
  assert.match(slot1.innerHTML, /<details class="ptl-rec-details ptl-market-details" data-r="market"><summary data-r="marketTitle">這個版本的行情<\/summary>/);
  assert.equal(slot1.nodes.get('market').open, false, '這個版本的行情預設收合');
  const recordsHtml = slot1.nodes.get('records').innerHTML;
  assert.match(recordsHtml, /^<details class="ptl-rec-details"><summary>每筆價格紀錄（共 3 筆）<\/summary>/);
  assert.doesNotMatch(recordsHtml, /<details[^>]*\bopen\b/, '每筆價格紀錄維持預設收合');

  // 有近 30 天平均時：行情區塊仍維持預設收合
  const slot2 = makeSlot();
  const marketWithAvg = { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: 80, priceTwd: 2880, avg30: 75, observedAt: '2026-10-20T01:00:00Z' }] };
  await M.load(slot2, { fetchFn: fetchHistory, market: marketWithAvg });
  assert.equal(slot2.nodes.get('market').open, false, '有額外平均價時行情區塊也預設收合');
});

test('同日或跨台北日重複的即時價會更新走勢最後一點台幣價格而不新增平盤點', () => {
  const last = line().points.at(-1);
  const baseCount = T.model({ series: [line()] }, { records: [] })[0].days.length;
  // 同日即時價匯率不同：更新最後一點 twd，維持原本天數與日期
  const sameDay = { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: last.amount, priceTwd: 3005, observedAt: '2026-10-20T01:00:00Z' }] };
  const modelSameDay = T.model({ series: [line()] }, sameDay)[0];
  assert.equal(modelSameDay.days.length, baseCount);
  assert.equal(modelSameDay.days.at(-1).time, Date.UTC(2026, 9, 20));
  assert.equal(modelSameDay.days.at(-1).twd, 3005);

  // UTC/台北差一天且原幣金額相同（repeat）：不新增點，但更新最後一點的台幣價與頭條一致
  const repeatDay = { records: [{ priceType: 'market', market: 'Cardmarket', variant: 'normal', cardId: 'c', amount: last.amount, priceTwd: 3012, observedAt: '2026-10-20T20:00:00Z' }] };
  const modelRepeat = T.model({ series: [line()] }, repeatDay)[0];
  assert.equal(modelRepeat.days.length, baseCount);
  assert.equal(modelRepeat.days.at(-1).time, Date.UTC(2026, 9, 20));
  assert.equal(modelRepeat.days.at(-1).twd, 3012);
});

test('advanced timeline controls are grouped in .ptl-adv, extreme SVG labels have white stroke, and eBay ask button sits in .ebay-ask-row', async () => {
  assert.match(source, /<details class="ptl-adv"><summary>\$\{t\('進階分析'\)\}<\/summary><div class="ptl-adv-body">[\s\S]*data-r="period"[\s\S]*data-r="avgs"[\s\S]*data-r="pin"[\s\S]*<\/details>/);
  assert.match(source, /class="ptl-ext-text"[^>]*paint-order="stroke" stroke="#fff"/);
  const slot = { dataset: {}, isConnected: true, innerHTML: '', querySelector: () => ({ addEventListener() {} }) };
  await T.loadEbay(slot, { card: { nameEn: 'Pikachu', officialCardNumber: '025/165', printings: [{ region: 'US', localCardNumber: '025/165' }] }, fetchFn: async () => ({ ok: true, json: async () => ({}) }), ask: true });
  assert.match(slot.innerHTML, /<\/p><div class="ebay-ask-row"><button type="button" class="ptl-retry" data-ebay-ask>/);
  assert.match(slot.innerHTML, /eBay 使用者協議/);
});
