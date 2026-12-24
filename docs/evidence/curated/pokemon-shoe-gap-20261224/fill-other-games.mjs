#!/usr/bin/env node
// 官方卡表有、站內沒有的推廣卡：黑白雙翼白名單 6 部作品（ADR 0065，官方放在共用的「PRカード」收錄彈，每日同步讀不到）與七龍珠日版獨有推廣卡。
// 只新增、可重跑；系列必須已存在。寫入前確認過這 102 個 id 站內都沒有；還原＝依 other-games-official.json 先刪版本（provider_id）、再刪卡片（id）。
// 用法（repo 根目錄）：node --env-file=.env.local docs/evidence/curated/pokemon-shoe-gap-20261224/fill-other-games.mjs --apply
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const plan = JSON.parse(readFileSync(new URL('./other-games-official.json', import.meta.url), 'utf8'));
const insert = (table, rows, where) => {
  const columns = Object.keys(rows[0]).join(', ');
  return `with i as (insert into public.${table} (${columns}) select ${columns} from jsonb_populate_recordset(null::public.${table}, '${JSON.stringify(rows).replaceAll("'", "''")}'::jsonb) r
    where ${where} on conflict do nothing returning 1) select count(*) n from i;`;
};
const queries = {
  卡片: insert('tcg_cards', plan.cards, 'exists (select 1 from public.tcg_series s where s.id = r.series_id)'),
  版本: insert('tcg_printings', plan.printings, 'exists (select 1 from public.tcg_cards c where c.id = r.card_id)')
};
if (process.argv.includes('--apply')) {
  const dir = mkdtempSync(join(tmpdir(), 'fill-other-')), file = join(dir, 'q.sql');
  try {
    for (const [what, query] of Object.entries(queries)) {
      writeFileSync(file, query);
      console.log(what, execFileSync(process.execPath, [fileURLToPath(new URL('../../../../scripts/run-sql.mjs', import.meta.url)), file], { encoding: 'utf8' }).trim());
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else console.log(`${plan.cards.length} 張，加 --apply 才寫入`);
