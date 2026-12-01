import test from 'node:test';
import assert from 'node:assert/strict';
import { explainOfficialJpMisses, matchOfficialJpImages, runOfficialJpImages } from '../providers/pokemon-jp-official-images.mjs';

const thumb = (id, slug) => ({ cardID: id, cardThumbFile: `/assets/images/card_images/large/M6a/0${id}_P_${slug}.jpg`, cardNameViewText: '' });
const list = [
  { ...thumb('50614', 'ARORANASSHI'), cardNameViewText: 'アローラ ナッシー' },
  { ...thumb('50700', 'ARORANASSHI'), cardNameViewText: 'アローラ ナッシー' },
  { ...thumb('50730', 'MYUUTSUEX'), cardNameViewText: 'ミュウツーex' },
  { ...thumb('50731', 'MYUUEX'), cardNameViewText: 'ミュウex' },
  { ...thumb('50732', 'MYUUEX'), cardNameViewText: 'ミュウex' }
];
const details = new Map([['50614', { number: '002' }], ['50700', { number: '104' }], ['50730', { number: '134' }], ['50731', { number: '135' }], ['50732', { number: '135' }]]);
const cards = [
  { id: 'ja-104', canonicalId: 'c-104', number: '104', nameJa: 'アローラ ナッシー' },
  { id: 'ja-134', canonicalId: 'c-134', number: '134', nameJa: 'ミュウツーex' },
  { id: 'ja-135', canonicalId: 'c-135', number: '135', nameJa: 'ミュウex' },
  { id: 'ja-b', canonicalId: 'c-b', number: 'B', nameJa: 'ミュウ' }
];

test('official JP images: name and number must both match one official card', () => {
  const rows = matchOfficialJpImages(cards, list, details);
  assert.deepEqual(rows.map(r => [r.card_id, r.image_url.split('/').pop()]), [['ja-104', '050700_P_ARORANASSHI.jpg'], ['ja-134', '050730_P_MYUUTSUEX.jpg']], '同名不同號挑對號；同號兩張官方卡（ミュウex）不寫；無卡號對不到不寫');
  assert.equal(rows[0].source, 'pokemon-card-official-jp');
  assert.equal(rows[0].rights_note, 'ADR 0031');
  assert.equal(rows[0].canonical_id, 'c-104');
  assert.equal(rows[1].source_url, 'https://www.pokemon-card.com/card-search/details.php/card/50730/regu/all');
  assert.equal(rows[0].image_url, 'https://www.pokemon-card.com/assets/images/card_images/large/M6a/050700_P_ARORANASSHI.jpg');
});

test('official JP images: one official card is never given to two of our cards', () => {
  const twins = [{ id: 'a', number: '134', nameJa: 'ミュウツーex' }, { id: 'b', number: '134', nameJa: 'ミュウツーex' }];
  assert.deepEqual(matchOfficialJpImages(twins, list, details), []);
});

test('official JP images: run fetches the list, only name-matching detail pages, then writes', async () => {
  const urls = [], writes = [];
  const db = async (path, init) => {
    if (path.startsWith('/rpc/')) return [{ series_id: 's', official_code: 'M6a', cards: cards.slice(0, 2) }];
    if (path.startsWith('/catalog_sync_runs')) return init.method === 'POST' ? [{ id: 1 }] : null;
    writes.push(JSON.parse(init.body)); return null;
  };
  const detailHtml = n => `<h1 class="Heading1 mt-20">x</h1><div class="subtext Text-fjalla"><img class="img-regulation" alt="M6a" /> &nbsp;${n}&nbsp;/&nbsp;103&nbsp;</div>`;
  const fetchFn = async url => {
    urls.push(url);
    if (url.includes('resultAPI')) return new Response(JSON.stringify({ result: 1, maxPage: 1, cardList: list }));
    const id = url.match(/card\/(\d+)/)[1];
    return new Response(detailHtml(details.get(id).number));
  };
  const result = await runOfficialJpImages({ db, fetchFn, gapMs: 0, log: { log() {}, error() {} } });
  assert.equal(result.images, 2);
  assert.equal(urls.filter(u => u.includes('details.php')).length, 3, 'ミュウex 不在這次的缺圖卡裡，不開它的詳細頁');
  assert.deepEqual(writes[0].map(r => r.card_id), ['ja-104', 'ja-134']);
});

test('official JP images: stops at the request budget without failing', async () => {
  const db = async () => [{ official_code: 'M6a', cards }];
  const fetchFn = async () => new Response(JSON.stringify({ result: 1, maxPage: 1, cardList: list }));
  const result = await runOfficialJpImages({ db, fetchFn, gapMs: 0, maxRequests: 1, log: { log() {}, error() {} } });
  assert.equal(result.stoppedBy, 'request-budget');
  assert.equal(result.status, undefined);
});

test('official JP images: a cold-database statement timeout on the target query is retried', async () => {
  let calls = 0;
  const db = async () => { calls++; if (calls < 3) throw new Error('SUPABASE_500:{"code":"57014"}'); return []; };
  const quiet = { log() {}, warn() {}, error() {} };
  const result = await runOfficialJpImages({ db, gapMs: 0, dbRetryMs: 0, log: quiet });
  assert.equal(calls, 3);
  assert.equal(result.status, undefined);
  calls = -10;
  const failed = await runOfficialJpImages({ db, gapMs: 0, dbRetryMs: 0, log: quiet });
  assert.equal(failed.status, 'failed', '重試 3 次仍逾時就算失敗');
  const other = await runOfficialJpImages({ db: async () => { throw new Error('SUPABASE_400:bad'); }, gapMs: 0, dbRetryMs: 0, log: quiet });
  assert.equal(other.status, 'failed');
});

test('explainOfficialJpMisses classifies all four reasons and treats basic energy as readable', () => {
  const extList = [
    ...list,
    { ...thumb('50801', 'WEIRD'), cardNameViewText: 'シェイミ' },
    { ...thumb('50802', 'ENERGY'), cardNameViewText: '基本草エネルギー' }
  ];
  const extDetails = new Map([
    ...details,
    ['50801', { number: null, numberText: '011 / 092 extra text' }],
    ['50802', { number: null, numberText: 'GRA' }]
  ]);
  const probe = [
    { id: 'ja-ok', number: '104', nameJa: 'アローラ ナッシー' },
    { id: 'ja-no-name', number: '001', nameJa: 'ミュウ' },
    { id: 'ja-unreadable', number: '011', nameJa: 'シェイミ' },
    { id: 'ja-no-num', number: '999', nameJa: 'アローラ ナッシー' },
    { id: 'ja-energy', number: '001', nameJa: '基本草エネルギー' },
    { id: 'ja-amb-multi', number: '135', nameJa: 'ミュウex' },
    { id: 'ja-amb-a', number: '134', nameJa: 'ミュウツーex' },
    { id: 'ja-amb-b', number: '134', nameJa: 'ミュウツーex' }
  ];
  const { counts, samples } = explainOfficialJpMisses(probe, extList, extDetails);
  assert.deepEqual(counts, { 'no-name': 1, 'unreadable-number': 1, 'no-number-match': 2, ambiguous: 3 });
  assert.deepEqual(samples['no-name'], [{ cardId: 'ja-no-name', number: '001', nameJa: 'ミュウ' }]);
  assert.deepEqual(samples['unreadable-number'], [{ cardId: 'ja-unreadable', number: '011', nameJa: 'シェイミ', numberText: '011 / 092 extra text' }]);
  assert.deepEqual(samples['no-number-match'].map(s => s.cardId), ['ja-no-num', 'ja-energy']);
  assert.deepEqual(samples.ambiguous.map(s => s.cardId), ['ja-amb-multi', 'ja-amb-a', 'ja-amb-b']);
  const many = Array.from({ length: 12 }, (_, i) => ({ id: `miss-${i}`, number: String(i), nameJa: '存在しない' }));
  const capped = explainOfficialJpMisses(many, list, details);
  assert.equal(capped.counts['no-name'], 12);
  assert.equal(capped.samples['no-name'].length, 10);
});

test('runOfficialJpImages records sync run start/finish and flags unreadable numbers as failed', async () => {
  const quiet = { log() {}, warn() {}, error() {} };
  const runWith = async (targetCards, seriesList, subtextById) => {
    const syncCalls = [], writes = [];
    const db = async (path, init) => {
      if (path.startsWith('/catalog_sync_runs')) {
        syncCalls.push({ path, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
        return init.method === 'POST' ? [{ id: 42 }] : null;
      }
      if (path.startsWith('/rpc/')) return [{ series_id: 's', official_code: 'M6a', cards: targetCards }];
      if (path === '/card_images') { writes.push(JSON.parse(init.body)); return null; }
      return null;
    };
    const fetchFn = async url => {
      if (url.includes('resultAPI')) return new Response(JSON.stringify({ result: 1, maxPage: 1, cardList: seriesList }));
      const id = url.match(/card\/(\d+)/)[1];
      return new Response(`<h1 class="Heading1 mt-20">x</h1><div class="subtext Text-fjalla"><img class="img-regulation" alt="M6a" /> ${subtextById[id]} </div>`);
    };
    const result = await runOfficialJpImages({ db, fetchFn, gapMs: 0, log: quiet });
    return { result, syncCalls, writes };
  };

  const ok = await runWith(cards.slice(0, 2), list, { 50614: '&nbsp;002&nbsp;/&nbsp;103&nbsp;', 50700: '&nbsp;104&nbsp;/&nbsp;103&nbsp;', 50730: '&nbsp;134&nbsp;/&nbsp;103&nbsp;' });
  assert.equal(ok.syncCalls.length, 2);
  assert.equal(ok.syncCalls[0].method, 'POST');
  assert.equal(ok.syncCalls[0].headers.Prefer, 'return=representation');
  assert.deepEqual(ok.syncCalls[0].body, [{ provider: 'pokemon-official-jp-images', scope: 'images', status: 'running' }]);
  assert.equal(ok.syncCalls[1].path, '/catalog_sync_runs?id=eq.42');
  assert.equal(ok.syncCalls[1].method, 'PATCH');
  assert.equal(ok.syncCalls[1].body.status, 'completed');
  assert.equal(ok.syncCalls[1].body.rows_seen, 2);
  assert.equal(ok.syncCalls[1].body.rows_written, 2);
  assert.equal(ok.syncCalls[1].body.error, null);
  assert.ok(ok.syncCalls[1].body.finished_at);
  assert.deepEqual(ok.syncCalls[1].body.metadata.misses, {});
  assert.deepEqual(ok.result.misses, {});
  assert.equal(ok.result.status, undefined);

  const mixedList = [...list, { ...thumb('50801', 'WEIRD'), cardNameViewText: 'シェイミ' }];
  const mixedCards = [cards[0], { id: 'ja-bad', canonicalId: 'c-bad', number: '011', nameJa: 'シェイミ' }];
  const bad = await runWith(mixedCards, mixedList, { 50614: '&nbsp;002&nbsp;/&nbsp;103&nbsp;', 50700: '&nbsp;104&nbsp;/&nbsp;103&nbsp;', 50801: '&nbsp;011&nbsp;/&nbsp;092 weird tail&nbsp;' });
  assert.equal(bad.writes.length, 1);
  assert.deepEqual(bad.writes[0].map(r => r.card_id), ['ja-104']);
  assert.equal(bad.result.status, 'failed');
  assert.match(bad.result.error, /^UNREADABLE_NUMBER:1$/);
  assert.deepEqual(bad.result.misses, { 'unreadable-number': 1 });
  assert.equal(bad.syncCalls[1].body.status, 'failed');
  assert.equal(bad.syncCalls[1].body.error, 'UNREADABLE_NUMBER:1');
  assert.equal(bad.syncCalls[1].body.rows_seen, 2);
  assert.equal(bad.syncCalls[1].body.rows_written, 1);
  assert.deepEqual(bad.syncCalls[1].body.metadata.misses, { 'unreadable-number': 1 });
  assert.equal(bad.syncCalls[1].body.metadata.samples['unreadable-number'][0].numberText, '011 / 092 weird tail');

  const writes = [];
  const flakyDb = async (path, init) => {
    if (path.startsWith('/catalog_sync_runs')) throw new Error('SUPABASE_503:down');
    if (path.startsWith('/rpc/')) return [{ series_id: 's', official_code: 'M6a', cards: [cards[1]] }];
    writes.push(JSON.parse(init.body)); return null;
  };
  const fetchOne = async url => url.includes('resultAPI')
    ? new Response(JSON.stringify({ result: 1, maxPage: 1, cardList: list }))
    : new Response('<h1 class="Heading1 mt-20">x</h1><div class="subtext Text-fjalla"><img class="img-regulation" alt="M6a" /> &nbsp;134&nbsp;/&nbsp;103&nbsp;</div>');
  const recovered = await runOfficialJpImages({ db: flakyDb, fetchFn: fetchOne, gapMs: 0, log: quiet });
  assert.equal(recovered.images, 1);
  assert.equal(recovered.status, undefined);
  assert.equal(writes.length, 1);
});
