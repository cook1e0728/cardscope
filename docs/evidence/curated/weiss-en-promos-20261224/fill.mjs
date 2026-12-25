#!/usr/bin/env node
// 英文官網共用「PR Card」收錄彈（編號 3、4）裡，站內 6 部作品缺的英文推廣卡 15 張（站長 2026-12-24 同意寫入）。
// 3 張英文獨有卡新增卡片與版本；AOT/S35-E101～E112 日文卡已在站內，只補英文版本與英文名。plan.json 由每日同步的同一套程式產生。
// 用法（repo 根目錄）：node --env-file=.env.local docs/evidence/curated/weiss-en-promos-20261224/fill.mjs --apply [卡號開頭]|--restore
// 可重跑，已有的不動。--restore 刪掉這 15 個版本、3 張卡、1 個系列（裡面還有其他卡就保留並警告），並把這次補的英文名清回空白（名稱被改過的不動）。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [mode, only = ''] = process.argv.slice(2);
if (!['--apply', '--restore'].includes(mode)) throw new Error('請指定 --apply 或 --restore');
const plan = JSON.parse(readFileSync(new URL('./plan.json', import.meta.url), 'utf8'));
const printings = plan.printings.filter(row => row.local_card_number.startsWith(only));
const cardIds = new Set(printings.map(row => row.card_id)), seriesIds = new Set(printings.map(row => row.series_id));
const cards = plan.cards.filter(row => cardIds.has(row.id)), series = plan.series.filter(row => seriesIds.has(row.id)), names = plan.names.filter(row => cardIds.has(row.id));

const json = rows => `'${JSON.stringify(rows).replaceAll("'", "''")}'::jsonb`;
const ids = (rows, key) => rows.map(row => `'${row[key].replaceAll("'", "''")}'`).join(', ') || 'null';
const insert = (table, rows) => {
  if (!rows.length) return 'select 0 n';
  const columns = Object.keys(rows[0]).join(', ');
  return `insert into public.${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::public.${table}, ${json(rows)}) on conflict do nothing returning 1`;
};
const name = (from, to) => `update public.tcg_cards c set name_en = ${to} from jsonb_to_recordset(${json(names)}) p(id text, name_en text) where c.id = p.id and c.name_en is not distinct from ${from} returning 1`;
const steps = mode === '--apply'
  ? [['系列', insert('tcg_series', series)], ['卡片', insert('tcg_cards', cards)], ['版本', insert('tcg_printings', printings)], ['英文名', name('null', 'p.name_en')]]
  : [['版本', `delete from public.tcg_printings where source = 'weiss-schwarz-official' and provider_id in (${ids(printings, 'provider_id')}) returning 1`],
    ['卡片', `delete from public.tcg_cards where id in (${ids(cards, 'id')}) returning 1`],
    ['作品列', `delete from public.tcg_canonical_cards k where id in (${ids(cards, 'canonical_id')}) and not exists (select 1 from public.tcg_cards c where c.canonical_id = k.id) returning 1`], ['系列', `delete from public.tcg_series s where id in (${ids(series, 'id')}) and not exists (select 1 from public.tcg_cards c where c.series_id = s.id) and not exists (select 1 from public.tcg_printings p where p.series_id = s.id) returning 1`], ['英文名', name('p.name_en', 'null')],
    ['作品列英文名', `update public.tcg_canonical_cards k set name_en = null, aliases = array_remove(k.aliases, p.name_en) from jsonb_to_recordset(${json(names)}) p(canonical_id text, name_en text) where k.id = p.canonical_id and k.name_en = p.name_en returning 1`], ['留下的系列', `select id from public.tcg_series where id in (${ids(series, 'id')})`]];
const expected = [series, cards, printings, names].map(rows => rows.length);

const dir = mkdtempSync(join(tmpdir(), 'weiss-en-')), file = join(dir, 'q.sql');
try {
  for (const [what, query] of steps) {
    writeFileSync(file, query);
    const done = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../../../../scripts/run-sql.mjs', import.meta.url)), file], { encoding: 'utf8' }));
    console.log(what, done[0]?.n === 0 ? 0 : done.length);
    if (what === '留下的系列' && done.length) console.warn(`警告：系列 ${done.map(row => row.id).join('、')} 裡還有其他卡，沒有刪除。`);
  }
  console.log(`清單：系列 ${expected[0]}、卡片 ${expected[1]}、版本 ${expected[2]}、英文名 ${expected[3]}`);
} finally { rmSync(dir, { recursive: true, force: true }); }
