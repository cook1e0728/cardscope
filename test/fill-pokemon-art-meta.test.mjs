import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ART_RARITIES,
  TARGETS_SQL,
  artMetaFromTcgdex,
  buildBatchSql,
  buildUpdateStatement,
  sqlLiteral,
  tcgdexLangFromCardId
} from '../scripts/fill-pokemon-art-meta.mjs';

test('tcgdexLangFromCardId resolves ja and zh-tw and rejects others', () => {
  assert.equal(tcgdexLangFromCardId('pokemon-tcgdex-ja-sv2a-201'), 'ja');
  assert.equal(tcgdexLangFromCardId('pokemon-tcgdex-tw-sv2a-201'), 'zh-tw');
  assert.equal(tcgdexLangFromCardId('pokemon-pokemontcg-sv3pt5-199'), null);
  assert.equal(tcgdexLangFromCardId(''), null);
});

test('TARGETS_SQL filters pokemon art rarities with tcgdexId and missing metadata.art', () => {
  assert.deepEqual(ART_RARITIES, ['AR', 'SAR', 'CHR', 'CSR', 'SA']);
  assert.match(TARGETS_SQL, /game_id = 'pokemon'/);
  assert.match(TARGETS_SQL, /'AR','SAR','CHR','CSR','SA'/);
  assert.match(TARGETS_SQL, /metadata \? 'tcgdexId'/);
  assert.match(TARGETS_SQL, /not \(metadata \? 'art'\)/);
});

test('artMetaFromTcgdex extracts illustrator, dexId, evolveFrom, stage, and nameLocal', () => {
  assert.deepEqual(
    artMetaFromTcgdex({
      name: ' リザードンex ',
      illustrator: ' miki kudo ',
      dexId: [6, '25', -1, 0, 1.5, 'bad'],
      evolveFrom: ' リザード ',
      stage: 'Stage2',
      hp: 330,
      attacks: []
    }),
    {
      illustrator: 'miki kudo',
      dexId: [6, 25],
      evolveFrom: 'リザード',
      stage: 'Stage2',
      nameLocal: 'リザードンex'
    }
  );

  // Basic card without evolveFrom keeps null
  assert.deepEqual(
    artMetaFromTcgdex({
      name: 'ヒトカゲ',
      illustrator: 'miki kudo',
      dexId: [4],
      stage: 'Basic'
    }),
    {
      illustrator: 'miki kudo',
      dexId: [4],
      evolveFrom: null,
      stage: 'Basic',
      nameLocal: 'ヒトカゲ'
    }
  );

  // Only dexId empty / illustrator null / evolveFrom null -> skipped (null)
  assert.equal(artMetaFromTcgdex({ name: 'エネルギー', stage: 'Basic', dexId: [] }), null);
  assert.equal(artMetaFromTcgdex({}), null);
  assert.equal(artMetaFromTcgdex(null), null);
  assert.equal(artMetaFromTcgdex([]), null);
});

test('SQL builder escapes single quotes in ids and JSON metadata', () => {
  assert.equal(sqlLiteral("O'Neill's"), "'O''Neill''s'");
  const art = {
    illustrator: "D'Arcy",
    dexId: [150],
    evolveFrom: "Team Rocket's Meowth",
    stage: 'Stage1',
    nameLocal: "Giovanni's Persian"
  };
  const stmt = buildUpdateStatement("pokemon-tcgdex-ja-x'1", art);
  assert.match(stmt, /^update tcg_cards set metadata = coalesce\(metadata, '\{\}'::jsonb\) \|\| jsonb_build_object\('art', '/);
  assert.ok(stmt.includes(`"illustrator":"D''Arcy"`));
  assert.ok(stmt.includes(`"evolveFrom":"Team Rocket''s Meowth"`));
  assert.ok(stmt.includes(`"nameLocal":"Giovanni''s Persian"`));
  assert.ok(stmt.includes(`where id = 'pokemon-tcgdex-ja-x''1' and not (metadata ? 'art');`));

  const batch = buildBatchSql([{ id: 'c1', art }]);
  assert.match(batch, /^begin;\n/);
  assert.match(batch, /\ncommit;\n$/);
  assert.equal(buildBatchSql([]), '');
});
