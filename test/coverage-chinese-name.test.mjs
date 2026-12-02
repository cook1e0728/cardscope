import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { auditCatalogLinks } from '../providers/backend-reliability.mjs';
import { createCoverageAccumulator, accumulateCoverage, finishCoverage } from '../providers/catalog-core.mjs';

test('auditCatalogLinks 與 coverage 統計不將 name_zh === name_ja 計為有中文名', () => {
  const cards = [
    { id: 'hq-1', game: 'haikyuu', nameZh: '日向 翔陽', nameJa: '日向 翔陽', officialCardNumber: 'HV-01' },
    { id: 'ws-1', game: 'weiss-schwarz', nameZh: ' フリーレン ', nameJa: 'フリーレン', officialCardNumber: 'SFN/S108-001' },
    { id: 'ws-2', game: 'weiss-schwarz', nameZh: null, nameJa: 'フェルン', officialCardNumber: 'SFN/S108-002' },
    { id: 'pk-1', game: 'pokemon', nameZh: '皮卡丘', nameJa: 'ピカチュウ', officialCardNumber: '025/165' }
  ];

  const audit = auditCatalogLinks({ cards });
  assert.equal(audit.missingChineseNames.count, 3);
  assert.deepEqual(audit.missingChineseNames.sampleIds, ['hq-1', 'ws-1', 'ws-2']);

  const acc = createCoverageAccumulator();
  accumulateCoverage(acc, cards, [], []);
  const summary = finishCoverage(acc, 'mixed');
  assert.equal(summary.chineseNames, 1);
  assert.equal(summary.coverage.chineseNames.covered, 1);
  assert.equal(summary.coverage.missingChineseNames.missing, 3);
  assert.equal(summary.coverage.missingChineseNames.covered, 1);
});

test('name_zh === name_ja 但 metadata.displayNameLanguage 為 zh-TW 時（如七龍珠孫悟空）算有中文名', () => {
  const cards = [
    { id: 'db-1', game: 'dragonball-fw', nameZh: '孫悟空', nameJa: '孫悟空', officialCardNumber: 'FB01-001', metadata: { displayNameLanguage: 'zh-TW' } },
    { id: 'db-empty', game: 'dragonball-fw', nameZh: '  ', nameJa: '孫悟空', officialCardNumber: 'FB01-002', metadata: { displayNameLanguage: 'zh-TW' } },
    { id: 'hq-same', game: 'haikyuu', nameZh: '日向翔陽', nameJa: '日向翔陽', officialCardNumber: 'HV-01', metadata: { displayNameLanguage: 'ja' } }
  ];

  const audit = auditCatalogLinks({ cards });
  assert.equal(audit.missingChineseNames.count, 2);
  assert.deepEqual(audit.missingChineseNames.sampleIds, ['db-empty', 'hq-same']);

  const acc = createCoverageAccumulator();
  accumulateCoverage(acc, cards, [], []);
  const summary = finishCoverage(acc, 'mixed');
  assert.equal(summary.chineseNames, 1);
  assert.equal(summary.coverage.chineseNames.covered, 1);
  assert.equal(summary.coverage.missingChineseNames.missing, 2);
  assert.equal(summary.coverage.missingChineseNames.covered, 1);
});

test('coverage SQL migration: both snapshot functions exclude name_zh = name_ja', async () => {
  const sql = await readFile(new URL('../supabase/migrations/20261201100000_coverage_exclude_same_ja_zh_name.sql', import.meta.url), 'utf8');
  assert.match(sql, /create or replace function public\.catalog_health_snapshot\(\)/i);
  assert.match(sql, /create or replace function public\.catalog_health_snapshot_v2\(/i);
  const matches = sql.match(/is distinct from nullif\(btrim\(c\.name_ja\),\s*''\)/gi) || [];
  assert.ok(matches.length >= 2);
  assert.match(sql, /revoke all on function public\.catalog_health_snapshot\(\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.catalog_health_snapshot\(\) to service_role;/i);
  assert.match(sql, /revoke all on function public\.catalog_health_snapshot_v2\(jsonb\) from public, anon, authenticated;/i);
  assert.match(sql, /grant execute on function public\.catalog_health_snapshot_v2\(jsonb\) to service_role;/i);
  assert.match(sql, /回滾/);
});
