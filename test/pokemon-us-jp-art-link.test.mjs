import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIllustrator, planUsJpArtLinks } from '../providers/pokemon-us-jp-art-link.mjs';
import { buildLinkSql, buildReplaySql } from '../scripts/build-pokemon-us-jp-art-link-plan.mjs';

const us = (providerId, code, artist, extra = {}) => ({
  id: `pokemon-pokemontcg-${providerId}`,
  provider_id: providerId,
  canonical_id: `pokemon-pokemontcg-${providerId}`,
  name_zh: null,
  num: providerId.split('-').pop(),
  code,
  dex: null,
  artist,
  artistSource: 'pokemon-tcg-data',
  ...extra
});

const jp = (id, code, artist, extra = {}) => ({
  id,
  canonical_id: id,
  name_zh: null,
  num: id.split('-').pop(),
  code,
  setc: 'SV1a',
  artist,
  dex: null,
  ...extra
});

test('ADR 0062: normalizeIllustrator folds NFKC, case and strips punctuation/spaces', () => {
  assert.equal(normalizeIllustrator('  Shinji Kanda  '), 'shinjikanda');
  assert.equal(normalizeIllustrator('ＡＫＩＲＡ　ＥＧＡＷＡ!'), 'akiraegawa');
  assert.equal(normalizeIllustrator('江川 あきら (Akira)'), '江川あきらakira');
  assert.equal(normalizeIllustrator('ﾃｨｴﾑ-01'), 'ティエム01');
  assert.equal(normalizeIllustrator(null), '');
});

test('ADR 0062: matches by sorted dex numbers and falls back to zh name when dex is missing', () => {
  const { plans, skipped, byUsSet } = planUsJpArtLinks(
    [
      us('sv1-211', 'AR', 'Shinji Kanda', { dex: [129], name_zh: '鯉魚王' }),
      us('sv2-205', 'SAR', 'AKIRA EGAWA', { dex: [150, 25], name_zh: '雙人組' }),
      us('sv3-199', 'SAR', 'Mitsuhiro Arita', { dex: null, name_zh: '噴火龍　ｅｘ' }),
      us('sv4-180', 'AR', 'REND', { dex: [25], name_zh: '皮卡丘' })
    ],
    [
      jp('jp-sv1a-080', 'AR', 'shinji kanda', { canonical_id: 'tw-sv1a-080', dex: [129], name_zh: '不同譯名' }),
      jp('jp-sv2-099', 'SAR', 'akira-egawa', { dex: [25, 150] }),
      jp('jp-sv3-134', 'SAR', 'Mitsuhiro Arita', { dex: [6], name_zh: '噴火龍 ex' }),
      jp('jp-sv4-070', 'AR', 'REND', { dex: [], name_zh: '皮卡丘' })
    ]
  );

  assert.equal(skipped.length, 0);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].version, 1);
  assert.equal(plans[0].rule, 'adr-0062');
  assert.deepEqual(
    plans[0].rows.map(r => [r.usCardId, r.jpCardId, r.canonicalId, r.illustrator, r.artistSource]),
    [
      ['pokemon-pokemontcg-sv1-211', 'jp-sv1a-080', 'tw-sv1a-080', 'Shinji Kanda', 'pokemon-tcg-data'],
      ['pokemon-pokemontcg-sv2-205', 'jp-sv2-099', 'jp-sv2-099', 'AKIRA EGAWA', 'pokemon-tcg-data'],
      ['pokemon-pokemontcg-sv3-199', 'jp-sv3-134', 'jp-sv3-134', 'Mitsuhiro Arita', 'pokemon-tcg-data'],
      ['pokemon-pokemontcg-sv4-180', 'jp-sv4-070', 'jp-sv4-070', 'REND', 'pokemon-tcg-data']
    ]
  );
  assert.deepEqual(byUsSet, { sv1: 1, sv2: 1, sv3: 1, sv4: 1 });
});

test('ADR 0062: rarity class must match (US AR never matches JP SAR)', () => {
  const { plans, skipped } = planUsJpArtLinks(
    [us('sv1-200', 'AR', 'Shinji Kanda', { dex: [25], name_zh: '皮卡丘' })],
    [jp('jp-sv1-200', 'SAR', 'Shinji Kanda', { dex: [25], name_zh: '皮卡丘' })]
  );
  assert.equal(plans.length, 0);
  assert.equal(skipped.length, 1);
  assert.equal(skipped[0].reason, 'NO_MATCH');
});

test('ADR 0062: skips AMBIGUOUS, JP_SHARED, US_ALREADY_LINKED, NO_ARTIST, and NO_MATCH', () => {
  const { plans, skipped } = planUsJpArtLinks(
    [
      // AMBIGUOUS: two JP canonicals match
      us('sv6-210', 'SAR', 'Artist A', { dex: [1017], name_zh: '厄鬼椪ex' }),
      // JP_SHARED: two US cards match the same JP canonical
      us('sv2-203', 'AR', 'Shinji Kanda', { dex: [129] }),
      us('svp-099', 'AR', 'Shinji Kanda', { dex: [129] }),
      // US_ALREADY_LINKED
      us('sv1-201', 'AR', 'Artist B', { canonical_id: 'existing-canonical', dex: [1] }),
      // NO_ARTIST
      us('sv1-202', 'AR', '', { dex: [2] }),
      // NO_MATCH
      us('sv1-203', 'AR', 'Unknown Artist', { dex: [3] })
    ],
    [
      jp('jp-ogerpon-1', 'SAR', 'Artist A', { dex: [1017] }),
      jp('jp-ogerpon-2', 'SAR', 'Artist A', { dex: [1017] }),
      jp('jp-sv1a-080', 'AR', 'Shinji Kanda', { canonical_id: 'can-magikarp', dex: [129] }),
      jp('jp-bulba', 'AR', 'Artist B', { dex: [1] })
    ]
  );

  assert.equal(plans.length, 0);
  const byId = Object.fromEntries(skipped.map(s => [s.usCardId, s]));
  assert.equal(byId['pokemon-pokemontcg-sv6-210'].reason, 'AMBIGUOUS');
  assert.equal(byId['pokemon-pokemontcg-sv6-210'].candidates.length, 2);
  assert.equal(byId['pokemon-pokemontcg-sv2-203'].reason, 'JP_SHARED');
  assert.equal(byId['pokemon-pokemontcg-svp-099'].reason, 'JP_SHARED');
  assert.equal(byId['pokemon-pokemontcg-sv1-201'].reason, 'US_ALREADY_LINKED');
  assert.equal(byId['pokemon-pokemontcg-sv1-202'].reason, 'NO_ARTIST');
  assert.equal(byId['pokemon-pokemontcg-sv1-203'].reason, 'NO_MATCH');
});

test('ADR 0062: several JP rows sharing one canonical count as one candidate', () => {
  const { plans, skipped } = planUsJpArtLinks(
    [us('sv3pt5-199', 'SAR', 'miki kudo', { dex: [6] })],
    [
      jp('jp-a', 'SAR', null, { canonical_id: 'can-charizard', dex: [6] }),
      jp('jp-b', 'SAR', 'miki kudo', { canonical_id: 'can-charizard', dex: [6] }),
      jp('jp-c', 'SAR', 'Miki Kudo', { canonical_id: 'can-charizard', dex: [6] })
    ]
  );

  assert.equal(skipped.length, 0);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].rows.length, 1);
  assert.equal(plans[0].rows[0].canonicalId, 'can-charizard');
  assert.equal(plans[0].rows[0].jpCardId, 'jp-b');
});

test('ADR 0062: batches at 100 sorted by usCardId and SQL builder emits dry-run gate', () => {
  const usList = [];
  const jpList = [];
  for (let i = 150; i >= 1; i--) {
    const pad = String(i).padStart(3, '0');
    usList.push(us(`sv1-${pad}`, 'AR', `Artist ${pad}`, { dex: [i] }));
    jpList.push(jp(`jp-sv1-${pad}`, 'AR', `Artist ${pad}`, { dex: [i] }));
  }

  const { plans, skipped } = planUsJpArtLinks(usList, jpList);
  assert.equal(skipped.length, 0);
  assert.deepEqual(plans.map(p => p.rows.length), [100, 50]);
  assert.equal(plans[0].rows[0].usCardId, 'pokemon-pokemontcg-sv1-001');
  assert.equal(plans[1].rows[49].usCardId, 'pokemon-pokemontcg-sv1-150');

  const sql = buildLinkSql(plans, 'test-actor');
  assert.match(sql, /-- ADR 0062: 2 batches, 150 links, one transaction\./);
  assert.match(sql, /d := private\.link_pokemon_us_jp_art\(\$plan\$[\s\S]+?\$plan\$::jsonb, 'test-actor', true\);/);
  assert.match(sql, /r := private\.link_pokemon_us_jp_art\(\$plan\$[\s\S]+?\$plan\$::jsonb, 'test-actor', false\);/);
  assert.match(sql, /unexpected dry run/);
  assert.match(sql, /planDigest/);

  const replaySql = buildReplaySql(plans, 'test-actor');
  assert.match(replaySql, /replay changed rows/);
});
