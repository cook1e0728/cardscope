import test from 'node:test';
import assert from 'node:assert/strict';
import { matchOfficialJpRarity, officialJpListUrl, officialJpRarity, parseOfficialJpDetail, parseOfficialJpList } from '../providers/pokemon-jp-official.mjs';

const detail = (rarity = '<img src="/assets/images/card/rarity/ic_rare_rr.gif" width="24" />') => `<h1 class="Heading1 mt20">マシマシラex</h1> <div class="Box"><div class="LeftBox"><img class="fit" src="/x.jpg" alt="マシマシラex" /> <div class="subtext Text-fjalla"> <img src="/assets/images/card/regulation_logo_1/SV8a.gif" class="img-regulation" alt="SV8a" /> &nbsp;103&nbsp;/&nbsp;187&nbsp; ${rarity} </div>`;

test('official detail page yields set mark, number, name and rarity icon', () => {
  assert.deepEqual(parseOfficialJpDetail(detail()), { nameJa: 'マシマシラex', setMark: 'SV8a', number: '103', total: '187', numberText: '103 / 187', rarityIcon: 'ic_rare_rr' });
  assert.equal(parseOfficialJpDetail(detail('')).rarityIcon, null);
  assert.deepEqual(parseOfficialJpDetail('<h1 class="Heading1">x</h1>'), { nameJa: 'x', setMark: null, number: null, total: null, numberText: null, rarityIcon: null });
});

test('a printed promo number after the total (DPs-B 011 / 092 DPBP#531) does not hide the card number', () => {
  const html = '<h1 class="Heading1 mt20">シェイミ</h1><div class="subtext Text-fjalla"><img src="/assets/images/card/regulation_logo_1/DPs-B.gif" class="img-regulation" alt="DPs-B" />\n&nbsp;011&nbsp;/&nbsp;092     DPBP#531&nbsp;\n<img src="/assets/images/card/rarity/ic_rare_r.gif" width="24" /></div>';
  assert.deepEqual(parseOfficialJpDetail(html), { nameJa: 'シェイミ', setMark: 'DPs-B', number: '011', total: '092', numberText: '011 / 092 DPBP#531', rarityIcon: 'ic_rare_r' });
  // 基本能量只印 LIG 之類的文字，仍是無卡號；其他尾巴格式也不放寬
  assert.equal(parseOfficialJpDetail(html.replace('011&nbsp;/&nbsp;092     DPBP#531', 'LIG')).number, null);
  assert.equal(parseOfficialJpDetail(html.replace('DPBP#531', 'extra text')).number, null);
});

test('rarity icons map to existing codes (dropping _c), while missing or unknown icons are quarantined', () => {
  assert.deepEqual(officialJpRarity('ic_rare_sar'), { rarity: 'SAR' });
  assert.deepEqual(officialJpRarity('ic_rare_ace'), { rarity: 'ACE' });
  assert.deepEqual(officialJpRarity('ic_rare_sr_c'), { rarity: 'SR' });
  assert.deepEqual(officialJpRarity('ic_rare_u_c'), { rarity: 'U' });
  assert.deepEqual(officialJpRarity('ic_rare_s_2'), { rarity: 'S' });
  assert.deepEqual(officialJpRarity('ic_rare_tr'), { rarity: 'TR' });
  assert.deepEqual(officialJpRarity(null), { quarantine: 'OFFICIAL_NO_RARITY_ICON' });
  assert.match(officialJpRarity('ic_rare_new').quarantine, /UNKNOWN_RARITY_ICON/);
});

test('Prism Star pages keep the title text and map ic_prismstar to the existing Rare Prism Star code', () => {
  const html = '<h1 class="Heading1 mt20">カプ・コケコ<span class="pcg pcg-prismstar"></span></h1><div class="subtext Text-fjalla"><img src="/assets/images/card/regulation_logo_1/SM8a.gif" class="img-regulation" alt="SM8a" /> &nbsp;014&nbsp;/&nbsp;052&nbsp; <img src="/assets/images/card/rarity/ic_prismstar.gif" width="24" /></div>';
  assert.deepEqual(parseOfficialJpDetail(html), { nameJa: 'カプ・コケコ', setMark: 'SM8a', number: '014', total: '052', numberText: '014 / 052', rarityIcon: 'ic_prismstar' });
  assert.deepEqual(officialJpRarity('ic_prismstar'), { rarity: 'Rare Prism Star' });
});

test('matching needs the same set, number and NFKC Japanese name', () => {
  const page = parseOfficialJpDetail(detail());
  assert.deepEqual(matchOfficialJpRarity({ code: 'SV8a', num: '103', name_ja: 'マシマシラex' }, page), { rarity: 'RR' });
  assert.deepEqual(matchOfficialJpRarity({ code: 'SV8a', num: '103', name_ja: 'マシマシラｅｘ' }, page), { rarity: 'RR' });
  assert.match(matchOfficialJpRarity({ code: 'SV8', num: '103', name_ja: 'マシマシラex' }, page).quarantine, /SET_MISMATCH/);
  assert.match(matchOfficialJpRarity({ code: 'SV8a', num: '104', name_ja: 'マシマシラex' }, page).quarantine, /NUMBER_MISMATCH/);
  assert.match(matchOfficialJpRarity({ code: 'SV8a', num: '103', name_ja: 'モモワロウex' }, page).quarantine, /NAME_MISMATCH/);
});

test('list parsing keeps order and rejects unexpected responses', () => {
  assert.deepEqual(parseOfficialJpList({ result: 1, hitCnt: '2', maxPage: 1, cardList: [{ cardID: '1' }, { cardID: '2' }] }), { hitCount: 2, maxPage: 1, cardIds: ['1', '2'] });
  assert.throws(() => parseOfficialJpList({ result: 0 }), /OFFICIAL_LIST_UNEXPECTED/);
  assert.match(officialJpListUrl('SV8a', 2), /pg=SV8a&.*page=2/);
});

import { readFile } from 'node:fs/promises';
const migration = await readFile(new URL('../supabase/migrations/20261002095027_pokemon_jp_official_rarity.sql', import.meta.url), 'utf8');

test('official rarity migration fills nulls only, rechecks identity, audits append-only and stays private', () => {
  assert.match(migration, /security invoker/i);
  assert.match(migration, /revoke all on function private\.fill_pokemon_jp_official_rarity\(jsonb, text, boolean\) from public, anon, authenticated/);
  assert.match(migration, /grant execute on function private\.fill_pokemon_jp_official_rarity\(jsonb, text, boolean\) to service_role/);
  assert.match(migration, /v_count < 1 or v_count > 100/);
  for (const reason of ["'series'", "'number'", "'name'", "'rarity-code'", "'printing-conflict'", "'card-conflict'"]) assert.ok(migration.includes(reason), reason);
  assert.match(migration, /where p\.id = pl\.printing_id and c\.id = p\.card_id and p\.rarity_code is null/);
  assert.match(migration, /where c\.id = pl\.card_id and c\.rarity is null/);
  assert.match(migration, /catalog_jp_rarity_audit_no_change[\s\S]*before update or delete/);
  assert.match(migration, /errcode = 'CJ005'/);
});

const correction = await readFile(new URL('../supabase/migrations/20261002110000_pokemon_jp_official_correction_and_identity.sql', import.meta.url), 'utf8');

test('official correction keeps the old value and only moves rows still at the planned old value', () => {
  assert.match(correction, /'rarityBeforeOfficial', jsonb_build_object\('rarity', p\.rarity/);
  assert.match(correction, /where p\.id = f\.printing_id and p\.rarity_code = f\.from_rarity/);
  assert.match(correction, /'printing-moved'/);
  assert.match(correction, /'no-change-planned'/);
  assert.match(correction, /mode text not null default 'fill' check \(mode in \('fill', 'correct'\)\)/);
});

test('official identity promotion is upgrade-only and needs one printing with the official number', () => {
  assert.match(correction, /where c\.id = pl\.card_id and c\.data_status = 'pending'/);
  assert.match(correction, /'printing-count'/);
  assert.match(correction, /p\.local_card_number = pl\.number\) then 'number'/);
  assert.match(correction, /'identityBasis', 'pokemon-card-official-jp'/);
  for (const fn of ['correct_pokemon_jp_official_rarity', 'promote_pokemon_jp_official_identity']) {
    assert.match(correction, new RegExp(String.raw`revoke all on function private\.${fn}\(jsonb, text, boolean\) from public, anon, authenticated`));
  }
});

import { sameOfficialName } from '../providers/pokemon-jp-official.mjs';

test('official names may drop a trailing full-width bracket note, nothing else', () => {
  assert.equal(sameOfficialName('ボスの指令（ゲーチス）', 'ボスの指令'), true);
  assert.equal(sameOfficialName('博士の研究（オーリム博士）', '博士の研究'), true);
  assert.equal(sameOfficialName('ボスの指令', 'ボスの指令'), true);
  assert.equal(sameOfficialName('ボスの指令のなにか', 'ボスの指令'), false);
  assert.equal(sameOfficialName('ボスの指令（ゲーチス）（別）', 'ボスの指令'), false);
  assert.equal(sameOfficialName('ボスの指令', ''), false);
  assert.equal(matchOfficialJpRarity({ code: 'SV8a', num: '103', name_ja: 'マシマシラex（注）' }, parseOfficialJpDetail(detail())).rarity, 'RR');
});

test('multi-piece cards (V-UNION, left/right stadiums) list several numbers; the first piece is the number', () => {
  const page = sub => `<h1 class="Heading1 mt20">伝説の海溝</h1><div class="subtext Text-fjalla">${sub}</div>`;
  assert.deepEqual([parseOfficialJpDetail(page('&nbsp;071&nbsp;/&nbsp;076 &nbsp; &nbsp;&nbsp;(左) &nbsp;072&nbsp;/&nbsp;076&nbsp; &nbsp;&nbsp;(右)')).number, parseOfficialJpDetail(page('&nbsp;071&nbsp;/&nbsp;076 &nbsp; &nbsp;&nbsp;(左) &nbsp;072&nbsp;/&nbsp;076&nbsp; &nbsp;&nbsp;(右)')).total], ['071', '076']);
  assert.equal(parseOfficialJpDetail(page('&nbsp;056&nbsp;/&nbsp;184 &nbsp; &nbsp;&nbsp;(左上)')).number, '056');
  assert.equal(parseOfficialJpDetail(page('&nbsp;GRA&nbsp;')).number, null, 'basic energy has no number');
});

test('parseOfficialJpDetail returns decoded, trimmed, 80-char capped numberText (null without subtext)', () => {
  const page = sub => `<h1 class="Heading1 mt20">x</h1><div class="subtext Text-fjalla">${sub}</div>`;
  assert.equal(parseOfficialJpDetail(page('<span>&nbsp;GRA&nbsp;</span>')).numberText, 'GRA');
  assert.equal(parseOfficialJpDetail(page(`&nbsp;${'A'.repeat(95)}&nbsp;`)).numberText, 'A'.repeat(80));
  assert.equal(parseOfficialJpDetail('<h1 class="Heading1 mt20">x</h1>').numberText, null);
});
