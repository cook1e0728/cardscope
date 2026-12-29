import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { computeRowHash, serializeCuratedCsv } from '../scripts/export-curated-gaps.mjs';
import {
  CARDS_DB_LIMIT_BYTES,
  IMAGES_ONLY_DB_LIMIT_BYTES,
  MAX_BATCH_SIZE,
  buildBatchTransactionSql,
  runCuratedImport,
  validateCuratedBatch,
  verifyCuratedImages
} from '../scripts/import-curated-batch.mjs';

function makeCard(overrides = {}) {
  const base = {
    card_id: 'pk-jp-sm5p-001',
    canonical_id: 'pk-canon-001',
    game: 'pokemon',
    region: 'JP',
    series_id: 'pokemon-official-ja-sm5p',
    set_code: 'SM5p',
    card_number: '001/066',
    name_ja: 'モクロー',
    name_en: 'Rowlet',
    current_name_zh: '',
    has_image: false,
    has_primary_image: false
  };
  return { ...base, ...overrides };
}

function csvFor(dbCards, editsByCardId = {}) {
  return serializeCuratedCsv(dbCards.map(c => ({ ...c, ...(editsByCardId[c.card_id] || {}) })));
}

test('身分檢查：缺 card_id 或 row_hash 不符皆拒絕', () => {
  const card = makeCard();
  const hash = computeRowHash(card);
  const cardsById = new Map([[card.card_id, card]]);

  const missing = validateCuratedBatch([{ ...card, card_id: 'no-such-id', row_hash: hash }], { cardsById });
  assert.equal(missing.ok, false);
  assert.equal(missing.errors[0].code, 'CARD_NOT_FOUND');

  const badCsvHash = validateCuratedBatch([{ ...card, row_hash: 'deadbeef0000' }], { cardsById });
  assert.equal(badCsvHash.ok, false);
  assert.equal(badCsvHash.errors[0].code, 'ROW_HASH_MISMATCH');

  const dbChanged = new Map([[card.card_id, makeCard({ current_name_zh: '木木梟' })]]);
  const staleHash = validateCuratedBatch([{ ...card, row_hash: hash }], { cardsById: dbChanged });
  assert.equal(staleHash.ok, false);
  assert.equal(staleHash.errors[0].code, 'ROW_HASH_MISMATCH');
});

test('卡名規則：衝突進 conflicts、不可等於 name_ja、必須附官方網域證據', () => {
  const blank = makeCard({ card_id: 'c-blank' });
  const hasZh = makeCard({ card_id: 'c-has-zh', current_name_zh: '木木梟' });
  const cardsById = new Map([[blank.card_id, blank], [hasZh.card_id, hasZh]]);

  const conflictRes = validateCuratedBatch([
    { ...hasZh, row_hash: computeRowHash(hasZh), name_zh: '別的中文名', name_zh_evidence_url: 'https://asia.pokemon-card.com/tw/card-search/detail/1/' }
  ], { cardsById });
  assert.equal(conflictRes.ok, true);
  assert.equal(conflictRes.conflicts.length, 1);
  assert.equal(conflictRes.conflicts[0].code, 'NAME_ZH_CONFLICT');
  assert.equal(conflictRes.nameUpdates.length, 0);

  const sameAsJa = validateCuratedBatch([
    { ...blank, row_hash: computeRowHash(blank), name_zh: 'モクロー', name_zh_evidence_url: 'https://asia.pokemon-card.com/tw/card-search/detail/1/' }
  ], { cardsById });
  assert.equal(sameAsJa.ok, false);
  assert.equal(sameAsJa.errors[0].code, 'NAME_ZH_EQUALS_NAME_JA');

  const missingEv = validateCuratedBatch([
    { ...blank, row_hash: computeRowHash(blank), name_zh: '木木梟' }
  ], { cardsById });
  assert.equal(missingEv.ok, false);
  assert.equal(missingEv.errors[0].code, 'NAME_ZH_EVIDENCE_REQUIRED');

  const unofficialEv = validateCuratedBatch([
    { ...blank, row_hash: computeRowHash(blank), name_zh: '木木梟', name_zh_evidence_url: 'https://wiki.example.com/rowlet' }
  ], { cardsById });
  assert.equal(unofficialEv.ok, false);
  assert.equal(unofficialEv.errors[0].code, 'NAME_ZH_EVIDENCE_HOST_NOT_OFFICIAL');

  const valid = validateCuratedBatch([
    {
      ...blank,
      row_hash: computeRowHash(blank),
      name_zh: '木木梟',
      name_zh_evidence_url: 'https://asia.pokemon-card.com/tw/card-search/detail/1/',
      alias_zh: '小梟|木木梟'
    }
  ], { cardsById, batchId: 'c4-test' });
  assert.equal(valid.ok, true);
  assert.equal(valid.nameUpdates.length, 1);
  assert.equal(valid.aliasPatches.length, 1);
  assert.equal(valid.aliasPatches[0].alias, '小梟');

  const sql = buildBatchTransactionSql({ nameUpdates: valid.nameUpdates });
  assert.match(sql, /coalesce\(c\.metadata, '\{\}'::jsonb\) \|\| jsonb_build_object/);
  assert.match(sql, /'nameZhBasis', 'curated-official'/);
  assert.match(sql, /'curatedBatch', p\.batch/);
  assert.match(sql, /"batch":"c4-test"/);
  assert.doesNotMatch(sql, /小梟/);
});

test('卡圖規則：https、imageHosts、risk-accepted、禁止 external-only/denied、借用圖驗證與 is_primary', () => {
  const target = makeCard({ card_id: 'c-target', canonical_id: 'canon-1', card_number: '001/066', name_ja: 'モクロー', has_image: false, has_primary_image: false });
  const hasImg = makeCard({ card_id: 'c-has-img', canonical_id: 'canon-2', has_image: true, has_primary_image: true });
  const donorSameCanon = makeCard({ card_id: 'c-donor-canon', canonical_id: 'canon-1', region: 'US', card_number: '999', name_ja: '別の名' });
  const donorSameNumJa = makeCard({ card_id: 'c-donor-num', canonical_id: 'canon-other', region: 'TW', card_number: '001/066', name_ja: 'モクロー' });
  const donorBad = makeCard({ card_id: 'c-donor-bad', canonical_id: 'canon-wrong', card_number: '002/066', name_ja: 'ピカチュウ' });
  const cardsById = new Map([target, hasImg, donorSameCanon, donorSameNumJa, donorBad].map(c => [c.card_id, c]));

  const runOne = (card, edit) => validateCuratedBatch([{ ...card, row_hash: computeRowHash(card), ...edit }], { cardsById, batchId: 'b1' });

  assert.equal(runOne(target, { image_url: 'http://www.pokemon-card.com/assets/images/card_images/1.jpg', image_source: 'pokemon-card-official-jp' }).errors[0].code, 'IMAGE_URL_NOT_HTTPS');
  assert.equal(runOne(target, { image_url: 'https://www.pokemon-card.com/assets/images/card_images/1.jpg' }).errors[0].code, 'IMAGE_SOURCE_REQUIRED');
  assert.equal(runOne(target, { image_url: 'https://yuyu-tei.jp/1.jpg', image_source: 'yuyutei' }).errors[0].code, 'IMAGE_SOURCE_DENIED');
  assert.equal(runOne(target, { image_url: 'https://www.pokemon-card.com/assets/images/card_images/1.jpg', image_source: 'pokemon-jp' }).errors[0].code, 'IMAGE_SOURCE_NOT_RISK_ACCEPTED');
  assert.equal(runOne(target, { image_url: 'https://evil.example/1.jpg', image_source: 'pokemon-card-official-jp' }).errors[0].code, 'IMAGE_HOST_NOT_ALLOWED');

  assert.equal(runOne(target, {
    image_url: 'https://images.pokemontcg.io/sm5/1.png',
    image_source: 'pokemontcg',
    standin_from_card_id: 'c-donor-canon'
  }).errors[0].code, 'STANDIN_NOTE_REQUIRED');

  assert.equal(runOne(target, {
    image_url: 'https://images.pokemontcg.io/sm5/1.png',
    image_source: 'pokemontcg',
    standin_from_card_id: 'c-donor-bad',
    image_note: '英文版代用'
  }).errors[0].code, 'STANDIN_CARD_MISMATCH');

  const okStandin = runOne(target, {
    image_url: 'https://images.pokemontcg.io/sm5/1.png',
    image_source: 'pokemontcg',
    standin_from_card_id: 'c-donor-num',
    image_note: '他版代用'
  });
  assert.equal(okStandin.ok, true);
  assert.equal(okStandin.imageInserts[0].isPrimary, true);
  assert.equal(okStandin.imageInserts[0].language, 'en-US');
  assert.equal(okStandin.imageInserts[0].rightsNote, 'ADR 0031 curated b1 stand-in:c-donor-num');

  // TCGplayer 同時賣日文與英文卡：日版、台版卡用的是日文商品圖，不能一律記成英文
  for (const [region, language] of [['JP', 'ja-JP'], ['TW', 'ja-JP'], ['US', 'en-US']]) {
    const card = makeCard({ card_id: `c-tcg-${region}`, canonical_id: `canon-tcg-${region}`, region, has_image: false, has_primary_image: false });
    cardsById.set(card.card_id, card);
    const result = runOne(card, { image_url: 'https://product-images.tcgplayer.com/fit-in/400x400/575571.jpg', image_source: 'tcgplayer' });
    assert.equal(result.imageInserts[0]?.language, language, JSON.stringify(result.errors));
  }

  const secondary = runOne(hasImg, {
    image_url: 'https://www.pokemon-card.com/assets/images/card_images/1.jpg',
    image_source: 'pokemon-card-official-jp'
  });
  assert.equal(secondary.ok, true);
  assert.equal(secondary.imageInserts[0].isPrimary, false);

  const imgSql = buildBatchTransactionSql({ imageInserts: okStandin.imageInserts });
  assert.match(imgSql, /on conflict \(card_id, source, image_url\) do nothing;/i);
});

test('HTTP 圖片檢查：200 + image/* 通過、非 200／非圖片拒絕、同主機節流 ≥1s、CORP 走代理白名單', async () => {
  let clock = 10000;
  const sleeps = [], requested = [];
  const res = await verifyCuratedImages([
    { cardId: 'c1', imageUrl: 'https://www.pokemon-card.com/assets/images/card_images/1.jpg' },
    { cardId: 'c2', imageUrl: 'https://www.pokemon-card.com/assets/images/card_images/2.jpg' },
    { cardId: 'c3', imageUrl: 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP01-001.png' },
    { cardId: 'c4', imageUrl: 'https://en.onepiece-cardgame.com/images/products/OP01.png' },
    { cardId: 'c5', imageUrl: 'https://assets.tcgdex.net/bad.png' },
    { cardId: 'c6', imageUrl: 'https://images.pokemontcg.io/not-img.html' }
  ], {
    now: () => clock,
    sleep: async ms => { sleeps.push(ms); clock += ms; },
    fetchFn: async url => {
      requested.push(url);
      if (url.includes('bad.png')) return { status: 404, headers: new Headers({ 'content-type': 'image/png' }) };
      if (url.includes('not-img.html')) return { status: 200, headers: new Headers({ 'content-type': 'text/html' }) };
      return { status: 200, headers: new Headers({ 'content-type': 'image/webp' }) };
    }
  });

  assert.equal(res.ok, false);
  assert.equal(res.checked.length, 3);
  assert.equal(res.checked[2].viaProxy, true);
  assert.match(res.checked[2].requestUrl, /\/api\/images\/onepiece\?url=/);
  assert.deepEqual(sleeps, [1000]);
  assert.deepEqual(res.failures.map(f => [f.cardId, f.code]), [
    ['c4', 'CORP_HOST_NOT_IN_PROXY_WHITELIST'],
    ['c5', 'IMAGE_HTTP_STATUS'],
    ['c6', 'IMAGE_CONTENT_TYPE_INVALID']
  ]);
  assert.ok(!requested.some(u => u.includes('en.onepiece-cardgame.com')));
});

test('dry-run／--apply 執行控管：≤200 交易分批、容量門檻（寫卡 430 MiB／只寫圖 460 MiB）、ip2 分流與混庫拒絕', async () => {
  const c1 = makeCard({ card_id: 'c1' });
  const csv = csvFor([c1], {
    c1: {
      name_zh: '木木梟',
      name_zh_evidence_url: 'https://asia.pokemon-card.com/tw/card-search/detail/1/',
      image_url: 'https://www.pokemon-card.com/assets/images/card_images/1.jpg',
      image_source: 'pokemon-card-official-jp'
    }
  });

  const dir = mkdtempSync(join(tmpdir(), 'c2-ev-'));
  try {
    let executed = 0;
    const dry = await runCuratedImport({
      csvText: csv,
      batchId: 'b-dry',
      apply: false,
      query: async () => [c1],
      execSql: async () => { executed++; },
      fetchFn: async () => ({ status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }) }),
      evidenceDir: dir
    });
    assert.equal(dry.status, 'dry-run');
    assert.equal(executed, 0);
    assert.match(dry.plan.diffText, /\[\+NAME\] c1/);
    assert.match(dry.plan.diffText, /\[\+IMG \] c1/);
    assert.ok(readFileSync(join(dir, 'input.csv'), 'utf8').includes('c1'));
    assert.ok(JSON.parse(readFileSync(join(dir, 'plan.json'), 'utf8')).ready);

    // 寫 tcg_cards 遇 430 MiB 擋下
    const blockedCards = await runCuratedImport({
      csvText: csv,
      batchId: 'b-430',
      apply: true,
      query: async () => [c1],
      getDbSize: async () => CARDS_DB_LIMIT_BYTES,
      execSql: async () => { executed++; },
      fetchFn: async () => ({ status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }) })
    });
    assert.equal(blockedCards.status, 'blocked');
    assert.equal(blockedCards.error, 'DB_SIZE_OVER_LIMIT');
    assert.equal(executed, 0);

    // 寫 tcg_cards 429 MiB 通過
    const appliedCards = await runCuratedImport({
      csvText: csv,
      batchId: 'b-429',
      apply: true,
      query: async () => [c1],
      getDbSize: async () => CARDS_DB_LIMIT_BYTES - 1,
      execSql: async () => { executed++; },
      fetchFn: async () => ({ status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }) }),
      evidenceDir: dir
    });
    assert.equal(appliedCards.status, 'applied');
    assert.equal(executed, 1);
    assert.equal(JSON.parse(readFileSync(join(dir, 'result.json'), 'utf8')).status, 'applied');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // 只寫 card_images 時門檻是 460 MiB（459 MiB 通過、460 MiB 擋下）
  const imgOnlyCsv = csvFor([c1], {
    c1: { image_url: 'https://www.pokemon-card.com/assets/images/card_images/1.jpg', image_source: 'pokemon-card-official-jp' }
  });
  const blockedImg = await runCuratedImport({
    csvText: imgOnlyCsv,
    apply: true,
    query: async () => [c1],
    getDbSize: async () => IMAGES_ONLY_DB_LIMIT_BYTES,
    execSql: async () => {},
    fetchFn: async () => ({ status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }) })
  });
  assert.equal(blockedImg.status, 'blocked');

  const okImg = await runCuratedImport({
    csvText: imgOnlyCsv,
    apply: true,
    query: async () => [c1],
    getDbSize: async () => IMAGES_ONLY_DB_LIMIT_BYTES - 1,
    execSql: async () => {},
    fetchFn: async () => ({ status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }) })
  });
  assert.equal(okImg.status, 'applied');

  // 超過 200 筆自動切多筆交易；batchSize > 200 拒絕
  await assert.rejects(runCuratedImport({ csvText: imgOnlyCsv, batchSize: MAX_BATCH_SIZE + 1 }), /INVALID_BATCH_SIZE/);
  const many = Array.from({ length: 205 }, (_, i) => makeCard({ card_id: `c-${i}` }));
  const manyCsv = serializeCuratedCsv(many.map(c => ({
    ...c,
    image_url: `https://www.pokemon-card.com/assets/images/card_images/${c.card_id}.jpg`,
    image_source: 'pokemon-card-official-jp'
  })));
  const sqlBatches = [];
  const multi = await runCuratedImport({
    csvText: manyCsv,
    apply: true,
    query: async () => many,
    getDbSize: async () => IMAGES_ONLY_DB_LIMIT_BYTES - 1,
    execSql: async sql => { sqlBatches.push(sql); },
    minGapMs: 0,
    fetchFn: async () => ({ status: 200, headers: new Headers({ 'content-type': 'image/jpeg' }) })
  });
  assert.equal(multi.appliedBatches, 2);
  assert.equal(sqlBatches.length, 2);

  // union-arena 路由至 ip2；混庫拒絕
  const ua = makeCard({ card_id: 'ua-1', game: 'union-arena', series_id: 'union-arena-ua01bt' });
  const dbsSeen = [];
  await runCuratedImport({
    csvText: csvFor([ua], { ua1: {}, 'ua-1': { name_zh: '紅月卡蓮', name_zh_evidence_url: 'https://www.unionarena-tcg.com/jp/' } }),
    apply: true,
    query: async (_sql, opts) => { dbsSeen.push(opts.db); return [ua]; },
    getDbSize: async db => { dbsSeen.push(db); return CARDS_DB_LIMIT_BYTES - 1; },
    execSql: async (_sql, opts) => { dbsSeen.push(opts.db); }
  });
  assert.deepEqual(dbsSeen, ['ip2', 'ip2', 'ip2']);

  await assert.rejects(runCuratedImport({ csvText: csvFor([c1, ua]) }), /MIXED_TARGET_DATABASES/);
});
