import test from 'node:test';
import assert from 'node:assert/strict';
import { buildZhDict, resolveZh, planRow, trustedSetsFrom } from '../scripts/fill-pokemon-tw-ja-en-names.mjs';

// PokeAPI names CSV：local_language_id 4=繁中、11=日文、9=英文
const species = 'pokemon_species_id,local_language_id,name,genus\n9,4,水箭龜,\n9,11,カメックス,\n9,9,Blastoise,\n280,4,拉魯拉絲,\n280,11,ラルトス,\n280,9,Ralts,\n';
const zh = buildZhDict([species], { ja: [{ zh: '傷藥', ja: 'キズぐすり' }], en: [{ zh: '奇樹', en: 'Iono' }], forms: [] });

test('中文卡名對字典：整名、寶可夢名＋後綴（日文不空格、英文空一格），訓練家的寶可夢不猜', () => {
  assert.equal(resolveZh('拉魯拉絲', zh.ja), 'ラルトス');
  assert.equal(resolveZh('水箭龜ex', zh.ja), 'カメックスex');
  assert.equal(resolveZh('水箭龜ex', zh.en), 'Blastoise ex');
  assert.equal(resolveZh('奇樹', zh.en), 'Iono');
  assert.equal(resolveZh('奇樹的水箭龜ex', zh.en), null);
});

test('系列編號對應：特典卡這種台日編號不同的系列不採用，一般彈的寫法差（きずぐすり）不影響', () => {
  const rows = [
    { id: 'a1', s: 'SV2A', name_zh: '水箭龜ex', jp_ja: 'カメックスex' },
    { id: 'a2', s: 'SV2A', name_zh: '拉魯拉絲', jp_ja: 'ラルトス' },
    { id: 'a3', s: 'SV2A', name_zh: '水箭龜', jp_ja: 'カメックス' },
    { id: 'p1', s: 'SV-P', name_zh: '水箭龜', jp_ja: 'ピカチュウ' },
    { id: 'p2', s: 'SV-P', name_zh: '拉魯拉絲', jp_ja: 'イーブイ' },
    { id: 'p3', s: 'SV-P', name_zh: '水箭龜ex', jp_ja: 'リザードン' }
  ];
  const { trusted } = trustedSetsFrom(rows, zh);
  assert.deepEqual([...trusted], ['SV2A']);
  assert.deepEqual(planRow({ id: 'p1', s: 'SV-P', name_zh: '水箭龜', jp_ja: 'ピカチュウ' }, zh, trusted),
    { id: 'p1', name_ja: 'カメックス', jaBasis: 'zh-dictionary', name_en: 'Blastoise', enBasis: 'ja-dictionary' }, '不可信的系列改用字典');
  assert.equal(planRow({ id: 'x', s: 'SV2A', name_zh: '傷藥', jp_ja: 'きずぐすり' }, zh, trusted).name_ja, 'きずぐすり', '可信系列用日版卡上的寫法');
  assert.equal(planRow({ id: 'y', s: 'AC1A', name_zh: '奇樹的水箭龜ex', name_ja: null, name_en: null }, zh, trusted), null, '猜不到就不填');
  assert.equal(planRow({ id: 'z', s: 'SV2A', name_zh: '拉魯拉絲', name_ja: '既有', name_en: 'Kept' }, zh, trusted), null, '已有的名字不覆蓋');
});
