import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  UTF8_BOM,
  CSV_COLUMNS,
  HASH_COLUMNS,
  computeRowHash,
  prefixCardNumber,
  stripCardNumberPrefix,
  serializeCuratedCsv,
  parseCuratedCsv,
  targetDbForGame,
  buildGapQuery,
  exportCuratedGaps
} from '../scripts/export-curated-gaps.mjs';

test('computeRowHash: NFKC 正規化、去頭尾空白、空值視同 ""、\\u001f 分隔並取 sha256 前 12 碼', () => {
  const row = {
    card_id: ' pk-1 ',
    game: 'pokemon',
    region: 'JP',
    series_id: 'pokemon-official-ja-sm5p',
    set_code: 'ＳＭ５ｐ',
    card_number: "'01/12",
    name_ja: 'ピカチュウ',
    name_en: null,
    current_name_zh: undefined,
    has_image: false
  };
  const expectedInput = [
    'pk-1', 'pokemon', 'JP', 'pokemon-official-ja-sm5p', 'SM5p', '01/12', 'ピカチュウ', '', '', 'false'
  ].join('\u001f');
  const expected = createHash('sha256').update(expectedInput, 'utf8').digest('hex').slice(0, 12);
  assert.equal(HASH_COLUMNS.length, 10);
  assert.equal(computeRowHash(row), expected);
  assert.equal(computeRowHash({ ...row, set_code: 'SM5p', card_number: '01/12' }), expected);
});

test('serializeCuratedCsv 與 parseCuratedCsv: 含 UTF-8 BOM、卡號防呆前導單引號且 round-trip 不改 row_hash', () => {
  const rows = [
    {
      card_id: 'pk-sm5p-01',
      game: 'pokemon',
      region: 'JP',
      series_id: 'pokemon-official-ja-sm5p',
      set_code: 'SM5p',
      card_number: '01/12',
      name_ja: 'モクロー, "草"',
      name_en: 'Rowlet',
      current_name_zh: '',
      has_image: false,
      reviewer_note: '第一行\n第二行'
    }
  ];
  const csv = serializeCuratedCsv(rows);
  assert.ok(csv.startsWith(UTF8_BOM), 'must start with UTF-8 BOM');
  assert.ok(csv.includes(",'01/12,"), 'card_number must be prefixed with single quote');
  assert.ok(csv.includes('"モクロー, ""草"""'), 'commas and quotes escaped');

  const parsed = parseCuratedCsv(csv);
  assert.equal(parsed.length, 1);
  assert.deepEqual(Object.keys(parsed[0]).filter(k => k !== '__line'), CSV_COLUMNS);
  assert.equal(parsed[0].card_number, '01/12');
  assert.equal(parsed[0].name_ja, 'モクロー, "草"');
  assert.equal(parsed[0].reviewer_note, '第一行\n第二行');
  assert.equal(parsed[0].row_hash, computeRowHash(parsed[0]));
  assert.equal(prefixCardNumber('3-4'), "'3-4");
  assert.equal(stripCardNumberPrefix("'3-4"), '3-4');
});

test('targetDbForGame 依遊戲分流主庫與副庫', () => {
  assert.equal(targetDbForGame('union-arena'), 'ip2');
  assert.equal(targetDbForGame('pokemon'), 'main');
  assert.equal(targetDbForGame('haikyuu'), 'main');
  assert.equal(targetDbForGame('weiss-schwarz'), 'main');
});

test('buildGapQuery 與 exportCuratedGaps: 排除 stand-in 與 name_zh=name_ja，不執行真實查詢', async () => {
  const sqlMain = buildGapQuery({ game: 'pokemon', series: 'SM5p', missing: ['images', 'names'] });
  assert.match(sqlMain, /not like '%stand-in:%'/i);
  assert.match(sqlMain, /nullif\(btrim\(c\.name_zh\),\s*''\)\s*=\s*nullif\(btrim\(c\.name_ja\),\s*''\)/i);
  assert.doesNotMatch(sqlMain, /price_snapshots/i);

  const sqlIp2 = buildGapQuery({ game: 'union-arena', series: 'UA01BT', missing: ['prices'] });
  assert.doesNotMatch(sqlIp2, /price_snapshots/i);

  assert.throws(() => buildGapQuery({ game: 'bad;sql', series: 'SM5p' }), /INVALID_GAME/);
  assert.throws(() => buildGapQuery({ game: 'pokemon', series: "bad'series" }), /INVALID_SERIES/);
  assert.throws(() => buildGapQuery({ game: 'pokemon', series: 'SM5p', missing: ['unknown'] }), /INVALID_MISSING/);

  const calls = [];
  const res = await exportCuratedGaps({
    game: 'union-arena',
    series: 'UA01BT',
    missing: ['names'],
    query: async (sql, opts) => {
      calls.push({ sql, opts });
      return [{
        card_id: 'ua-1',
        game: 'union-arena',
        region: 'JP',
        series_id: 'union-arena-ua01bt',
        set_code: 'UA01BT',
        card_number: 'UA01BT/CGH-1-004',
        name_ja: '紅月 カレン',
        name_en: '',
        current_name_zh: '',
        has_image: true
      }];
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].opts.db, 'ip2');
  assert.equal(calls[0].opts.readOnly, true);
  assert.equal(res.db, 'ip2');
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].row_hash, computeRowHash(res.rows[0]));
  assert.ok(res.csv.startsWith(UTF8_BOM));
});
