import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSpecies, composeZh, planNames, deriveOwners, parsePokeapiEn } from '../scripts/fill-pokemon-us-zh-names.mjs';

const card = (id, name_en, name_zh, dex, st = 'Pokémon') => ({ id, name_en, name_zh, dex, st });
const rows = [
  card('a', 'Charizard', '噴火龍', [6]), card('b', 'Charizard ex', '噴火龍 ex', [6]),
  card('c', 'Vulpix', '六尾', [37]), card('d', 'Pikachu V', '皮卡丘 V', [25]), // only a suffixed card knows Pikachu
  card('e', 'Tapu Koko', '卡璞・鳴鳴', [785])
];

test('species table is built from existing zh names and strips suffixes', () => {
  const sp = buildSpecies(rows);
  assert.deepEqual(sp.get(6), { en: 'Charizard', zh: '噴火龍' });
  assert.deepEqual(sp.get(25), { en: 'Pikachu', zh: '皮卡丘' });
});

test('composes species, regional form and affixes; refuses what the database cannot prove', () => {
  const sp = buildSpecies(rows), z = (en, dex, st) => composeZh(card('x', en, null, dex, st), sp);
  assert.equal(z('Charizard-GX', [6]).zh, '噴火龍 GX');
  assert.equal(z('Charizard-EX', [6]).zh, '噴火龍 EX');
  assert.equal(z('Charizard VMAX', [6]).zh, '噴火龍 VMAX');
  assert.equal(z('Alolan Vulpix', [37]).zh, '阿羅拉 六尾');
  assert.equal(z('Galarian Pikachu V', [25]).zh, '伽勒爾 皮卡丘 V');
  assert.equal(z('Tapu Koko-GX', [785]).zh, '卡璞・鳴鳴 GX');
  for (const [en, dex, st, reason] of [
    ['Dark Charizard', [6], 'Pokémon', 'prefix:Dark'], ["Erika's Vulpix", [37], 'Pokémon', "prefix:Erika's"],
    ['Charizard LEGEND', [6], 'Pokémon', 'suffix:LEGEND'], ['Charizard & Pikachu-GX', [6, 37], 'Pokémon', 'tag-team-unresolved'],
    ['Nidoran ♀', [29], 'Pokémon', 'species-not-in-db'], ['Okidogi', [], 'Pokémon', 'no-pokedex-number'], ['Erika', [], 'Trainer', 'supertype:Trainer']
  ]) assert.equal(z(en, dex, st).reason, reason, en);
});

test('plan only covers cards without a Chinese name', () => {
  const { plan } = planNames([...rows, card('f', 'Alolan Vulpix', null, [37]), card('g', 'Vulpix', '六尾', [37])]);
  assert.deepEqual(plan.map(p => [p.id, p.name_zh, p.rule]), [['f', '阿羅拉 六尾', 'regional-form']]);
});

test('Mega, tag teams and basic energy', () => {
  const sp = buildSpecies(rows), z = (en, dex, st) => composeZh(card('x', en, null, dex, st), sp);
  assert.equal(z('Mega Charizard ex', [6]).zh, '超級噴火龍 ex');
  assert.equal(z('Charizard & Vulpix-GX', [6, 37]).zh, '噴火龍&六尾 GX');
  assert.equal(z('Basic Fire Energy', [], 'Energy').zh, '基本火能量');
  assert.equal(z('Darkness Energy', [], 'Energy').zh, '基本惡能量');
  assert.equal(z('Fairy Energy', [], 'Energy').reason, 'supertype:Energy');
});

test('PokeAPI fills species the database lacks; the database wins on conflict', () => {
  const pokeapi = parsePokeapiEn('id,lang,name,genus\n6,9,Charizard,\n6,4,假噴火龍,\n29,9,Nidoran♀,\n29,4,尼多蘭,\n');
  const sp = buildSpecies(rows, pokeapi);
  assert.equal(sp.get(6).zh, '噴火龍');
  assert.deepEqual(sp.get(29), { en: 'Nidoran♀', zh: '尼多蘭', src: 'pokeapi' });
  assert.equal(composeZh(card('x', 'Nidoran♀', null, [29]), sp).rule, 'pokeapi-species');
});

test('owners map only on a mutual best match of shared species', () => {
  const sp = buildSpecies(rows), us = [card('1', "Misty's Charizard", null, [6]), card('2', "Misty's Vulpix", null, [37]), card('3', "Brock's Vulpix", null, [37]),
    card('4', "Team Rocket's Charizard", null, [6]), card('5', "Team Rocket's Vulpix", null, [37]), card('6', "Team Rocket's Pikachu", null, [25])];
  const owners = deriveOwners(us, ['<小霞的>噴火龍', '<小霞的>六尾ex', '<火箭隊的>噴火龍', '<火箭隊的>六尾', '<火箭隊的>皮卡丘'], sp);
  assert.deepEqual(owners, { "Team Rocket's ": '<火箭隊的>' }); // Misty ties with Team Rocket on two species, Brock shares only one
  assert.equal(composeZh(card('x', "Team Rocket's Pikachu V", null, [25]), sp, owners).zh, '<火箭隊的>皮卡丘 V');
});

test('TW named forms, Radiant, XY Mega and spelling differences', () => {
  const sp = buildSpecies([...rows, card('k', 'Kyurem', '酋雷姆', [646]), card('n', 'Necrozma', '奈克洛茲瑪', [800]), card('u', 'Ursaluna', '月月熊', [901]),
    card('f', 'Farfetch’d', '大蔥鴨', [83]), card('m', 'Nidoran♀', '尼多蘭', [29])]), z = (en, dex) => composeZh(card('x', en, null, dex), sp);
  assert.equal(z('White Kyurem-GX', [646]).zh, '焰白酋雷姆 GX');
  assert.equal(z('Black Kyurem', [646]).zh, '闇黑酋雷姆');
  assert.equal(z('Ultra Necrozma-GX', [800]).zh, '究極奈克洛茲瑪 GX');
  assert.equal(z('Dusk Mane Necrozma', [800]).zh, '奈克洛茲瑪 黃昏之鬃');
  assert.equal(z('Bloodmoon Ursaluna ex', [901]).zh, '月月熊 赫月 ex');
  assert.equal(z('Radiant Charizard', [6]).zh, '光輝噴火龍');
  assert.equal(z('M Charizard-EX', [6]).zh, '超級噴火龍 EX');
  assert.equal(z("Farfetch'd", [83]).zh, '大蔥鴨');
  assert.equal(z('Nidoran ♀', [29]).zh, '尼多蘭');
  assert.equal(z('White Vulpix', [37]).reason, 'prefix:White');
});
