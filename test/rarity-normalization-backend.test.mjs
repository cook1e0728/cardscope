import test from 'node:test';
import assert from 'node:assert/strict';

import { importTestServer } from './helpers/test-server.mjs';
import { normalizeRarityValue, rarityRank } from '../providers/normalize.mjs';

const imported = await importTestServer('rarity-normalization-contract');
const { buildBrowsePage, rarityCanonicalCode, rarityDisplayLabel } = imported.mod;

test.after(() => imported.stop());

const printingByCard = new Map();
const rows = [
  { id: 'op-en', canonicalId: 'op-001', game: 'onepiece', officialCardNumber: 'OP01-001', rarity: 'SP CARD' },
  { id: 'op-tw', canonicalId: 'op-001', game: 'onepiece', officialCardNumber: 'OP01-001-TW', rarity: 'SP卡' },
  { id: 'op-special', canonicalId: 'op-002', game: 'onepiece', officialCardNumber: 'OP02-001', rarity: 'Special Card' },
  { id: 'op-sec', canonicalId: 'op-003', game: 'onepiece', officialCardNumber: 'OP03-001', rarity: 'SEC' },
  { id: 'op-unknown-a', canonicalId: 'op-004', game: 'onepiece', officialCardNumber: 'OP04-001', rarity: 'Mystery A' },
  { id: 'op-unknown-b', canonicalId: 'op-005', game: 'onepiece', officialCardNumber: 'OP05-001', rarity: 'Mystery B' }
];

test('ONE PIECE rarity aliases resolve to one canonical SP code and label', () => {
  for (const value of ['SP', 'SP CARD', 'SP卡', 'Special Card']) assert.equal(rarityCanonicalCode('onepiece', value), 'SP');
  assert.equal(rarityDisplayLabel('onepiece', 'SP CARD'), 'SP 卡');
});

test('facets deduplicate canonical cards and keep all rarity choices after SP is selected', () => {
  const all = buildBrowsePage(rows, { limit: 100, printingByCard });
  assert.deepEqual(all.facets.rarity, { SP: 2, SEC: 1, 'Mystery A': 1, 'Mystery B': 1 });
  assert.equal(all.facets.rarityLabels.SP, 'SP 卡');

  const selected = buildBrowsePage(rows, { rarity: 'SP', limit: 100, printingByCard });
  assert.equal(selected.total, 3);
  assert.deepEqual(selected.data.map(card => card.id), ['op-en', 'op-tw', 'op-special']);
  assert.deepEqual(selected.facets.rarity, all.facets.rarity);
  assert.equal('SP CARD' in selected.facets.rarity, false);
  assert.equal('SP卡' in selected.facets.rarity, false);
  assert.equal('Special Card' in selected.facets.rarity, false);
});

test('unknown rarity labels remain separate and known rarity sorting stays configured', () => {
  const page = buildBrowsePage(rows, { rarity: 'SP', sort: 'rarity-desc', limit: 100, printingByCard });
  assert.equal(page.data[0].rarity, 'SP CARD');
  assert.equal(page.data.at(-1).rarity, 'Special Card');
  assert.equal(Object.keys(page.facets.rarity).filter(value => value.startsWith('Mystery')).length, 2);
});

test('punctuation-bearing canonical codes remain distinct for future IP configurations', () => {
  const weissRows = [
    { id: 'ws-sec-plus', canonicalId: 'ws-sec-plus', game: 'weiss-schwarz', rarity: 'SEC+' },
    { id: 'ws-sec', canonicalId: 'ws-sec', game: 'weiss-schwarz', rarity: 'SEC' }
  ];
  const page = buildBrowsePage(weissRows, { rarity: 'SEC+', limit: 100, printingByCard: new Map() });
  assert.deepEqual(page.data.map(card => card.id), ['ws-sec-plus']);
  assert.deepEqual(page.facets.rarity, { 'SEC+': 1, SEC: 1 });
});

test('sorting peers are not merged unless explicitly declared as aliases', () => {
  assert.equal(rarityCanonicalCode('pokemon', 'Amazing Rare'), 'Amazing Rare');
  assert.equal(rarityCanonicalCode('yugioh', 'Platinum Secret Rare'), 'Platinum Secret Rare');
  assert.equal(rarityCanonicalCode('yugioh', 'Gold Secret Rare'), 'Gold Secret Rare');
});

test('cards that print no number keep the official list order they arrive in (ADR 0026)', () => {
  const card = (id, extra = {}) => ({ id, game: 'pokemon', seriesId: 'pokemon-official-ja-dp1', officialCardNumber: null, rarity: 'C', metadata: { numberStatus: 'not-printed' }, printings: [], ...extra });
  const rows = [card('pokemon-official-ja-dp1-c1013'), card('pokemon-official-ja-dp1-c1000'), card('pokemon-official-ja-dp1-c1005')];
  const page = buildBrowsePage(rows, { limit: 10 });
  assert.deepEqual(page.data.map(row => row.id), ['pokemon-official-ja-dp1-c1013', 'pokemon-official-ja-dp1-c1000', 'pokemon-official-ja-dp1-c1005']);
  const desc = buildBrowsePage(rows, { limit: 10, sort: 'number-desc' });
  assert.deepEqual(desc.data.map(row => row.id), ['pokemon-official-ja-dp1-c1005', 'pokemon-official-ja-dp1-c1000', 'pokemon-official-ja-dp1-c1013']);
});

test('all observed Pokemon US/JP rarities resolve as known and sort in order', () => {
  const observed = [
    'NONE', 'C', 'U', 'Common', 'Uncommon', 'Rare', 'R', 'SR', 'RR', 'Rare Holo', 'Promo', 'AR', 'Rare Ultra', 'SAR',
    'Illustration Rare', 'S', 'Ultra Rare', 'Double Rare', 'Rare Secret', 'Rare Rainbow', 'Rare Holo EX', 'Rare Holo V',
    'RRR', 'HR', 'Special Illustration Rare', 'UR', 'Rare Holo GX', 'Rare Shiny', 'Shiny Rare', 'Rare Holo VMAX', 'SSR',
    'Trainer Gallery Rare Holo', 'Hyper Rare', 'TR', 'ACE', 'Rare Prism Star', 'CHR', 'Rare Holo LV.X', 'K', 'CSR',
    'Rare Holo VSTAR', 'Rare Shiny GX', 'ACE SPEC Rare', 'Pikachu Rare', 'Rare BREAK', 'Rare Prime', 'PR',
    'Classic Collection', 'Rare Holo Star', 'LEGEND', 'MA', 'MUR', 'Rare Shining', 'Radiant Rare', 'Rare ACE',
    'Shiny Ultra Rare', 'Amazing Rare', 'Mega Hyper Rare', 'MEGA_ATTACK_RARE', 'BWR', 'RGB', 'FUR', 'Futuristic Rare',
    'Black White Rare', 'Holo Rare VSTAR', 'Rare Holo ex', 'Holo Rare V', 'Holo Rare VMAX'
  ];
  for (const rarity of observed) {
    const res = normalizeRarityValue('pokemon', rarity);
    assert.equal(res.known, true, `expected known rarity: ${rarity}`);
    assert.notEqual(res.code, 'unknown', `expected non-unknown code: ${rarity}`);
    assert.ok(Number.isInteger(res.rank), `expected integer rank: ${rarity}`);
  }
  assert.ok(rarityRank('pokemon', 'Rare Secret') < rarityRank('pokemon', 'Rare Holo'), 'Rare Secret ranks before Rare Holo');
  assert.ok(rarityRank('pokemon', 'Rare Holo') < rarityRank('pokemon', 'Uncommon'), 'Rare Holo ranks before Uncommon');
});

test('ONE PIECE parallels (-p1) sort ahead of the base card within the same rarity', () => {
  const cards = [
    { id: 'onepiece-official-op13-007', canonicalId: 'x-007', game: 'onepiece', officialCardNumber: 'OP13-007', rarity: 'SR' },
    { id: 'onepiece-official-op13-007-p1', canonicalId: 'x-007-p1', game: 'onepiece', officialCardNumber: 'OP13-007', rarity: 'SR' },
    { id: 'onepiece-official-op13-012', canonicalId: 'x-012', game: 'onepiece', officialCardNumber: 'OP13-012', rarity: 'R' },
    { id: 'onepiece-official-op13-001-p1', canonicalId: 'x-001-p1', game: 'onepiece', officialCardNumber: 'OP13-001', rarity: 'L' },
    { id: 'onepiece-official-op13-037-p1', canonicalId: 'x-037-p1', game: 'onepiece', officialCardNumber: 'OP13-037', rarity: 'TR' }
  ];
  const desc = buildBrowsePage(cards, { sort: 'rarity-desc', limit: 100, printingByCard: new Map() }).data.map(card => card.id.replace('onepiece-official-', ''));
  assert.deepEqual(desc, ['op13-037-p1', 'op13-007-p1', 'op13-007', 'op13-012', 'op13-001-p1']);
  const asc = buildBrowsePage(cards, { sort: 'rarity-asc', limit: 100, printingByCard: new Map() }).data.map(card => card.id.replace('onepiece-official-', ''));
  assert.deepEqual(asc, ['op13-001-p1', 'op13-012', 'op13-007', 'op13-007-p1', 'op13-037-p1']);
});
