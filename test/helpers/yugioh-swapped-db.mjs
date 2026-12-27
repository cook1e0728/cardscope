// 真的第二庫結構，加上正式站 2026-12-26 公開 API 看到的這幾張卡（印刷 ID、卡號、卡圖網址都照實）。
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFileSync(new URL(`../../supabase/ip2/${path}`, import.meta.url), 'utf8');
const id = passcode => `yugioh-ygoprodeck-${passcode}`;
export const THEO = id(74733322), ACRO = id(48739627), DARK = id(48152161), DIAB = id(64998567), MAGE = id(46986414);
const SERIES = { BLGG: 'Battles of Legend: Glorious Gallery', MAMO: 'Magnificent Monsters', FLOD: 'Flames of Destruction', MAMS: 'Magnificent Maestros', ALIN: 'Alliance Insight', LOB: 'Legend of Blue Eyes White Dragon' };
const official = (cid, enc) => `https://www.db.yugioh-card.com/yugiohdb/get_image.action?type=1&osplang=1&cid=${cid}&ciid=1&enc=${enc}`;
const CARDS = [
  [THEO, 'BLGG', 'Theorealize', '神芸学都アルトメギア', ['Artmage', '神芸学都アルトメギア'], 'Theorealize 74733322 神芸学都アルトメギア'],
  [ACRO, 'MAMO', 'Artmage Academic Arcane Arts Acropolis', '無垢なる予幻視', ['Artmage'], 'Artmage Academic Arcane Arts Acropolis 48739627'],
  [DARK, 'FLOD', 'The Sanctified Darklord', '神属の堕天使', ['Darklord'], 'The Sanctified Darklord'],
  [DIAB, 'ALIN', 'Curse of Diabell', 'カース・オブ・ディアベル', ['Diabell'], 'Curse of Diabell'],
  [MAGE, 'LOB', 'Dark Magician', null, [], 'Dark Magician']];
const PRINTINGS = [
  [63223, THEO, 'JP', 'DUAD-JP054', 'R', 'MAMO', 'jp:21465:1', '2025-04-26', official(21465, 'yph9pCwVpFsY8ns99c3PEA')], [63224, ACRO, 'JP', 'DUAD-JP055', 'N', 'BLGG', 'jp:21466:1', '2025-04-26', official(21466, 'PyQwZDrfHw3vzvg5fg-VOw')],
  [58816, DARK, 'JP', 'FLOD-JP075', 'R', 'FLOD', 'jp:13629:1', '2018-01-13', official(13629, 'a')], [63099, DIAB, 'JP', 'ALIN-JP072', 'N', 'ALIN', 'jp:21209:1', '2025-01-25', official(21209, 'b')],
  [13000, THEO, 'US', 'MAMO-EN101', 'Ultra Rare', 'MAMO'], [64912, THEO, 'US', 'BLGG-EN127', 'Ultra Rare', 'BLGG'], [45395, ACRO, 'US', 'BLGG-EN127', 'Ultra Rare', 'BLGG'], [64911, ACRO, 'US', 'MAMO-EN101', 'Ultra Rare', 'MAMO'],
  [45147, DARK, 'US', 'FLOD-EN075', 'Rare', 'FLOD'], [63964, DARK, 'US', 'MAMS-EN114', 'Ultra Rare', 'MAMS'], [63965, DARK, 'US', 'MAMS-EN117', 'Ultra Rare', 'MAMS'],
  [17674, DIAB, 'US', 'ALIN-EN072', 'Common', 'ALIN'], [64035, DIAB, 'US', 'MAMS-EN117', 'Ultra Rare', 'MAMS'], [18964, MAGE, 'US', 'LOB-005', 'Ultra Rare', 'LOB']];

export async function swappedCardsDb() {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role; create schema extensions; create schema cron; set search_path = public, extensions;
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';`);
  for (const file of ['20261114120000_ip2_catalog_schema.sql', '20261119170000_collection_sync.sql', '20261202080000_ip2_catch_up_main_1129_1130.sql', '20261225030000_printing_number_search.sql', '20261225200000_db_efficiency.sql']) await pg.exec(read(file).replace(/^create extension if not exists pg_cron;$/m, ''));
  await pg.exec(`set search_path = public, extensions;
    insert into tcg_games (id, name_en, name_zh, name_ja) values ('yugioh','Yu-Gi-Oh! OCG','遊戲王','遊戯王OCG') on conflict do nothing;
    insert into collection_sync (sync_key_hash, items) values ('${'a'.repeat(64)}', '[{"id":"${THEO}","quantity":1,"region":"JP"}]'), ('${'b'.repeat(64)}', '[{"id":"other","quantity":1}]');`);
  for (const [code, title] of Object.entries(SERIES)) await pg.query(`insert into tcg_series (id, game_id, official_code, name_en, region, language, source, provider_id) values ($1,'yugioh',$2,$3,'US','en-US','ygoprodeck',$2)`, [id(code.toLowerCase()), code, title]);
  for (const [card, series, en, ja, aliases, text] of CARDS) {
    const passcode = card.split('-').at(-1);
    // 對調前存的卡名還留在作品列
    const oldName = { [THEO]: 'Artmage Academic Arcane Arts Acropolis', [ACRO]: 'Theorealize' }[card];
    if (oldName) await pg.query(`insert into tcg_canonical_cards (id, game_id, name_en, aliases) values ($1,'yugioh',$2,array[$2])`, [card, oldName]);
    await pg.query(`insert into tcg_cards (id, canonical_id, game_id, series_id, official_card_number, name_ja, name_en, aliases, source, provider_id, search_text) values ($1,$1,'yugioh',$2,$3,$4,$5,$6,'ygoprodeck',$3,$7)`, [card, id(series.toLowerCase()), passcode, ja, en, aliases, text]);
    await pg.query(`insert into card_images (card_id, canonical_id, language, source, image_url, source_url, is_primary) values ($1,$1,'en-US','cardscope-yugioh-cache',$2,$3,true)`, [card, `https://img.cardseektcg.com/yugioh/${passcode}.jpg`, `https://images.ygoprodeck.com/images/cards_small/${passcode}.jpg`]);
  }
  // 正式站現況：美版印刷沒有自己的圖網址、標成待轉存，頁面用卡片的圖
  for (const [printing, card, region, number, rarity, series, providerId, date, image] of PRINTINGS) {
    const passcode = card.split('-').at(-1), jp = region === 'JP';
    await pg.query(`insert into tcg_printings (id, card_id, series_id, region, language, local_set_code, local_card_number, rarity, source, provider_id, release_date, image_url, source_url, metadata, image_rehost_required) overriding system value values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [printing, card, id(series.toLowerCase()), region, jp ? 'ja-JP' : 'en-US', jp ? number.split('-')[0] : SERIES[series], number, rarity, jp ? 'yugioh-neuron' : 'ygoprodeck', providerId || `${passcode}:${number}:${rarity}:${passcode}`, date || null,
        image || null, null, jp ? { cid: providerId.split(':')[1], ciid: '1' } : {}, !jp]);
  }
  await pg.exec(`select setval(pg_get_serial_sequence('tcg_printings', 'id'), 70000); select browse_refresh_keys_build('yugioh'); select browse_refresh_keys_publish('yugioh');`);
  return pg;
}
