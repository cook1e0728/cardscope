import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { resolvePokemonJaToEn } from '../providers/pokemon-ja-en.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import { buildPokemonJaEnDict } from '../scripts/build-pokemon-ja-en.mjs';
import { T_STUB_SOURCE } from './helpers/t-stub.mjs';

const sampleDict = JSON.parse(readFileSync(new URL('./fixtures/pokemon-ja-en.sample.json', import.meta.url), 'utf8'));

test('resolvePokemonJaToEn: 寶可夢基本種族、後綴、地區型態、Mega、輝光、基本能量與不確定名稱', () => {
  assert.equal(resolvePokemonJaToEn('ピカチュウ', sampleDict), 'Pikachu');
  assert.equal(resolvePokemonJaToEn('リザードンex', sampleDict), 'Charizard ex');
  assert.equal(resolvePokemonJaToEn('リザードン　ｅｘ', sampleDict), 'Charizard ex');
  assert.equal(resolvePokemonJaToEn('アローラロコン', sampleDict), 'Alolan Vulpix');
  assert.equal(resolvePokemonJaToEn('基本炎エネルギー', sampleDict), 'Basic Fire Energy');
  assert.equal(resolvePokemonJaToEn('基本草エネルギー', sampleDict), 'Basic Grass Energy');
  assert.equal(resolvePokemonJaToEn('基本雷エネルギー', sampleDict), 'Basic Lightning Energy');
  assert.equal(resolvePokemonJaToEn('基本悪エネルギー', sampleDict), 'Basic Darkness Energy');
  assert.equal(resolvePokemonJaToEn('基本鋼エネルギー', sampleDict), 'Basic Metal Energy');
  assert.equal(resolvePokemonJaToEn('カスミのギャラドス', sampleDict), null);
  assert.equal(resolvePokemonJaToEn('名探偵ピカチュウ', sampleDict), null);

  assert.equal(resolvePokemonJaToEn('MリザードンEX', sampleDict), 'Mega Charizard EX');
  assert.equal(resolvePokemonJaToEn('かがやくゲッコウガ', sampleDict), 'Radiant Greninja');
  assert.equal(resolvePokemonJaToEn('かがやくヒスイオオニューラ', sampleDict), 'Radiant Hisuian Sneasler');
  assert.equal(resolvePokemonJaToEn('メガニウム', sampleDict), 'Meganium');
  assert.equal(resolvePokemonJaToEn('ピカチュウ&ゼクロムGX', sampleDict), 'Pikachu & Zekrom GX');
  assert.equal(resolvePokemonJaToEn('ピカチュウ&未知GX', sampleDict), null);
  assert.equal(resolvePokemonJaToEn('ハイパーボール', sampleDict), 'Ultra Ball');
  assert.equal(resolvePokemonJaToEn('ナンジャモ', sampleDict), 'Iono');

  const badDict = { species: { テスト: 'A'.repeat(61), 記号: 'Bad<Name>' }, items: {}, trainers: {} };
  assert.equal(resolvePokemonJaToEn('テスト', badDict), null);
  assert.equal(resolvePokemonJaToEn('記号', badDict), null);
});

test('buildPokemonJaEnDict: 解析 CSV 與 trainer-zh JSON，並捨棄日→英一對多衝突', () => {
  const speciesCsv = [
    'pokemon_species_id,local_language_id,name,genus',
    '25,1,ピカチュウ,ねずみポケモン',
    '25,9,Pikachu,Mouse Pokémon',
    '998,1,ダブり,テスト',
    '998,9,Alpha,Test',
    '999,1,ダブり,テスト2',
    '999,9,Beta,Test2'
  ].join('\n');
  const itemsCsv = [
    'item_id,local_language_id,name',
    '2,1,ハイパーボール',
    '2,9,Ultra Ball',
    '3,1,コンフリクト',
    '3,9,One',
    '4,1,コンフリクト',
    '4,9,Two'
  ].join('\n');
  const trainerZhJson = {
    en: [
      { en: 'Iono', zh: '奇樹', basis: ['illustrator-via-ja:ナンジャモ'] },
      { en: 'Flute A', zh: '笛A', basis: ['effect-illustrator-via-ja:謎の笛'] },
      { en: 'Flute B', zh: '笛B', basis: ['effect-illustrator-via-ja:謎の笛'] }
    ]
  };
  const out = buildPokemonJaEnDict({ speciesCsv, itemsCsv, trainerZhJson });
  assert.match(out.license, /PokeAPI \(BSD-3-Clause\)/);
  assert.deepEqual(out.species, { ピカチュウ: 'Pikachu' });
  assert.deepEqual(out.items, { ハイパーボール: 'Ultra Ball' });
  assert.deepEqual(out.trainers, { ナンジャモ: 'Iono' });
});

test('card-detail 與 ebayQueryString: 無英文名日版寶可夢保持 nameEn 為 null、附加 ebayQueryName 並組出帶 &jp=1 的查詢', async () => {
  const fakeFetch = async input => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.pathname.endsWith('/rpc/get_card_detail')) {
      return new Response(JSON.stringify({
        cards: [{
          id: 'pokemon-jp-sv2a-025',
          canonicalId: 'pokemon-jp-sv2a-025',
          game: 'pokemon',
          seriesId: 'pokemon-jp-sv2a',
          officialCardNumber: '025/165',
          rarity: 'C',
          nameZh: '皮卡丘',
          nameJa: 'ピカチュウ',
          nameEn: null,
          printings: [{ id: 'p1', cardId: 'pokemon-jp-sv2a-025', region: 'JP', language: 'ja-JP', seriesId: 'pokemon-jp-sv2a', localSetCode: 'SV2a', localCardNumber: '025/165', rarity: 'C' }]
        }],
        series: [{ id: 'pokemon-jp-sv2a', game: 'pokemon', officialCode: 'SV2a', nameZh: '寶可夢卡牌151', region: 'JP' }],
        games: [{ id: 'pokemon', nameZh: '寶可夢' }]
      }), { status: 200 });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
  const api = createReadApi({
    env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'secret' },
    fetchFn: fakeFetch,
    edgeCache: null,
    pokemonJaEnDict: sampleDict
  });
  const url = new URL('https://cardseektcg.com/api/cards/pokemon-jp-sv2a-025');
  const res = await api.handle('card-detail', new Request(url), url, { waitUntil() {} }, {}, 'pokemon-jp-sv2a-025');
  assert.equal(res.status, 200);
  const { data } = await res.json();
  assert.equal(data.nameEn, null);
  assert.equal(data.ebayQueryName, 'Pikachu');

  const timelineSrc = readFileSync(new URL('../price-timeline.js', import.meta.url), 'utf8');
  const ctx = vm.createContext({ window: {}, document: {}, location: { search: '' } });
  ctx.window = ctx;
  vm.runInContext(`${T_STUB_SOURCE}\n${timelineSrc}`, ctx);
  const query = ctx.PriceTimeline.ebayQueryString(data);
  assert.equal(query, 'name=Pikachu&number=025%2F165&jp=1');
});
