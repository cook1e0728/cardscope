#!/usr/bin/env node
// 站上沒有的遊戲王日版卡 → 第二庫 cardscope-ip2 的 tcg_cards、tcg_printings。說明與上線步驟：docs/evidence/yugioh-jp-new-cards-20261226/README.md
// 用法：node scripts/import-yugioh-jp-new-cards.mjs --cache <crawl-yugioh-jp-new-cards 的快取> --misc <YGOPRODeck misc=yes 的 JSON> --site <站上卡片 JSON> [--out <報告資料夾>]
//       正式寫入：node --env-file=.env.local scripts/import-yugioh-jp-new-cards.mjs --cache <快取> --apply [--out <報告資料夾>]
// 預設只在本機整理，不連資料庫。--apply 會重新讀站上現況與 YGOPRODeck，站上已經有的不建；只新增，既有的列一律不改，重跑不會重複。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DB_NEAR_LIMIT_BYTES } from '../providers/catalog-core.mjs';
import { planNewCards } from '../providers/yugioh-jp-new-cards.mjs';
import { YGO_JP_CARD_PREFIX, YGO_JP_SOURCE, YGOPRODECK_MISC, ygoprodeckJson } from '../providers/yugioh-official-jp.mjs';
import { readNdjson } from './crawl-yugioh-jp-releases.mjs';

const BATCH = 200;
// 一張卡加印刷、作品列與索引，本機實測約 4 KB，抓寬一點
const BYTES_PER_CARD = 8192;

async function all(db, path) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await db(`${path}&order=id&limit=1000&offset=${offset}`);
    if (!Array.isArray(page)) throw new Error('SITE_ROWS_UNAVAILABLE');
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

export const readSite = async db => ({
  cards: await all(db, '/tcg_cards?select=id,name_en,name_ja&game_id=eq.yugioh'),
  printings: await all(db, `/tcg_printings?select=provider_id,card_id&source=eq.${YGO_JP_SOURCE}`)
});

/** 只新增；寫完再讀一次，少一筆就報錯。 */
export async function applyNewCards(db, { cards, printings }) {
  const size = Number(await db('/rpc/cardscope_db_size_bytes', { method: 'POST', body: '{}' }));
  if (!(size > 0) || size + cards.length * BYTES_PER_CARD >= DB_NEAR_LIMIT_BYTES) throw new Error(`DB_SIZE_BLOCKED:${size}`);
  for (const [path, rows, conflict] of [['/tcg_cards', cards, 'id'], ['/tcg_printings', printings, 'source,provider_id']]) {
    for (let index = 0; index < rows.length; index += BATCH) {
      await db(`${path}?on_conflict=${conflict}`, { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(index, index + BATCH)) });
    }
  }
  const stored = await all(db, `/tcg_cards?select=id&id=like.${YGO_JP_CARD_PREFIX}*`), linked = await all(db, `/tcg_printings?select=id,provider_id,card_id&card_id=like.${YGO_JP_CARD_PREFIX}*&source=eq.${YGO_JP_SOURCE}`);
  const ids = new Set(stored.map(row => row.id)), keys = new Set(linked.map(row => `${row.card_id}|${row.provider_id}`));
  const missing = [...cards.filter(card => !ids.has(card.id)).map(card => card.id), ...printings.filter(row => !keys.has(`${row.card_id}|${row.provider_id}`)).map(row => row.provider_id)];
  if (missing.length) throw new Error(`IMPORT_INCOMPLETE:${missing.length}:${missing.slice(0, 5).join(',')}`);
  return { size, cards: stored.length, printings: linked.length };
}

const csv = rows => `${rows.map(row => row.map(value => (/[",\n]/.test(String(value ?? '')) ? `"${String(value).replace(/"/g, '""')}"` : String(value ?? ''))).join(',')).join('\n')}\n`;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = name => { const index = process.argv.indexOf(name); return index === -1 ? null : process.argv[index + 1]; };
  const json = path => JSON.parse(readFileSync(path, 'utf8')), apply = process.argv.includes('--apply');
  if (!arg('--cache') || (!apply && (!arg('--misc') || !arg('--site')))) { console.error('要給 --cache，再加 --apply 或 --misc 與 --site'); process.exit(1); }
  const pages = readNdjson(join(arg('--cache'), 'new-cards.ndjson'));
  const db = apply ? (await import('../providers/supabase-client.mjs')).ip2Db((await import('./background-job.mjs')).createDb()) : null;
  const plan = planNewCards({ pages, misc: (apply ? await ygoprodeckJson(YGOPRODECK_MISC) : json(arg('--misc'))).data, site: apply ? await readSite(db) : json(arg('--site')) });
  console.log({ 官方頁: new Set(pages.map(page => page.cid)).size, 要建的卡: plan.cards.length, 日版印刷: plan.printings.length, 不建: plan.skipped.length });
  for (const row of plan.skipped) console.log(`不建 ${row.cid} ${row.name}：${row.reason} ${row.cardId || ''}`);
  if (arg('--out')) {
    mkdirSync(arg('--out'), { recursive: true });
    const first = new Map(); for (const row of plan.printings) if (!first.has(row.card_id) || row.release_date < first.get(row.card_id).release_date) first.set(row.card_id, row);
    writeFileSync(join(arg('--out'), 'new-cards.csv'), csv([['卡片ID', '日文名', '官方英文名', '卡號', '稀有度', '發售日', '系列', '卡種與能力值'], ...plan.cards.map(card => { const row = first.get(card.id), { kind, effectKind, types, ...stats } = card.metadata.official; return [card.id, card.name_ja, card.name_en, card.official_card_number, card.rarity, row.release_date, row.metadata.packName, effectKind || [kind, ...types, ...Object.entries(stats).map(([key, value]) => (typeof value === 'number' || key === 'atk' || key === 'def' ? `${key} ${value}` : value))].join(' ')]; })]));
    writeFileSync(join(arg('--out'), 'not-created.csv'), csv([['cid', '日文名', '原因', '站上的卡'], ...plan.skipped.map(row => [row.cid, row.name, row.reason, row.cardId])]));
  }
  if (apply) console.log('已寫入', await applyNewCards(db, plan));
}
