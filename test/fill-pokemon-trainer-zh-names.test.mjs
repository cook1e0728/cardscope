import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applySql, loadDictionary } from '../scripts/fill-pokemon-trainer-zh-names.mjs';

test('dictionary loads without duplicate keys and every entry has evidence', () => {
  const dict = loadDictionary(readFileSync(new URL('../data/pokemon-trainer-names-zh.json', import.meta.url), 'utf8'));
  assert.ok(dict.en.length > 100 && dict.ja.length > 10);
  for (const r of [...dict.en, ...dict.ja]) assert.ok(r.k && r.zh && r.basis, JSON.stringify(r));
  assert.equal(dict.en.find(r => r.k === 'Rare Candy').zh, '神奇糖果');
  assert.equal(dict.forms.find(r => r.k === 'Teal Mask Ogerpon ex').zh, '厄鬼椪 碧草面具ex');
  assert.throws(() => loadDictionary(JSON.stringify({ en: [{ en: 'A', zh: 'x', basis: ['b'] }, { en: 'A', zh: 'y', basis: ['b'] }], ja: [] })), /duplicate/);
});

test('applySql only fills empty names on the right cards', () => {
  const en = applySql('en', [{ k: "Professor's Research", zh: '博士的研究', basis: 'x' }]);
  assert.match(en, /nullif\(btrim\(c\.name_zh\), ''\) is null/);
  assert.match(en, /supertype' in \('Trainer', 'Energy'\)/);
  assert.match(en, /Professor's Research/);
  assert.match(applySql('ja', []), /s\.region = 'JP'/);
  assert.match(applySql('forms', []), /supertype' = 'Pokémon'/);
});
