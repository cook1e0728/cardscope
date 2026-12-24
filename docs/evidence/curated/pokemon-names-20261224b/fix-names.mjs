#!/usr/bin/env node
// 站長 2026-12-24 同意改正的 74 張卡名（65 張 M 進化 EX、7 張初代錯譯、2 張大卡；names.json 內有改前、改後）。--restore 還原。
// 卡片和作品列的名稱、別名都等於另一邊才會改；有人再改過的整張跳過並警告。檢查與寫入在同一個交易裡，可重跑。
// 用法（repo 根目錄）：node --env-file=.env.local docs/evidence/curated/pokemon-names-20261224b/fix-names.mjs --apply|--restore [--check]
// --check 只看會改幾張，不寫入。
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [mode, check] = process.argv.slice(2);
if (!['--apply', '--restore'].includes(mode) || ![undefined, '--check'].includes(check)) throw new Error('請指定 --apply 或 --restore，可再加 --check');
const [from, to] = mode === '--apply' ? ['before', 'after'] : ['after', 'before'];
const data = JSON.parse(readFileSync(new URL('./names.json', import.meta.url), 'utf8'));
const canonical = new Map(data.canonical.map(row => [row.id, row]));
const rows = data.cards.map(card => ({ id: card.id, cf: card[from], ct: card[to], kf: canonical.get(card.id)[from], kt: canonical.get(card.id)[to] }));

const names = ['name_ja', 'name_zh', 'name_en'], cardCols = [...names, 'search_text'];
const list = side => `array(select jsonb_array_elements_text(p.${side}->'aliases'))`;
// 別名不看順序：作品列的觸發器會重新排序。
const same = (table, cols, side) => `(${cols.map(k => `${table}.${k}`).join(', ')}) is not distinct from (${cols.map(k => `p.${side}->>'${k}'`).join(', ')}) and ${table}.aliases @> ${list(side)} and ${table}.aliases <@ ${list(side)}`;
const set = (cols, side) => `${cols.map(k => `${k} = p.${side}->>'${k}'`).join(', ')}, aliases = ${list(side)}, updated_at = now()`;
const match = `select p.* from jsonb_to_recordset('${JSON.stringify(rows).replaceAll("'", "''")}'::jsonb) p(id text, cf jsonb, ct jsonb, kf jsonb, kt jsonb)
  join public.tcg_cards c on c.id = p.id join public.tcg_canonical_cards k on k.id = p.id
  where ${same('c', cardCols, 'cf')} and ${same('k', names, 'kf')}`;
// 先挑好再寫：更新卡片時觸發器會把別名併進作品列，寫完才檢查就分不出是不是人改的。
const sql = check ? `select id from (${match}) m` : `create temp table fix_names on commit drop as ${match};
update public.tcg_cards c set ${set(cardCols, 'ct')} from fix_names p where c.id = p.id;
update public.tcg_canonical_cards k set ${set(names, 'kt')} from fix_names p where k.id = p.id;
select id from fix_names;`;

const dir = mkdtempSync(join(tmpdir(), 'fix-names-')), file = join(dir, 'q.sql');
try {
  writeFileSync(file, sql);
  const runSql = fileURLToPath(new URL('../../../../scripts/run-sql.mjs', import.meta.url));
  const done = new Set(JSON.parse(execFileSync(process.execPath, [runSql, file, ...(check ? ['--read-only'] : [])], { encoding: 'utf8' })).map(row => row.id));
  console.log(`${mode}${check ? '（只檢查，沒有寫入）會改' : ' 已改'} ${done.size}／${rows.length} 張`);
  const skipped = rows.filter(row => !done.has(row.id)).map(row => row.id);
  if (skipped.length) console.warn(`警告：不是全部 ${rows.length} 張。跳過 ${skipped.length} 張，因為現在的名稱或別名和 names.json 對不上（改過了，或已經跑過）：\n  ${skipped.join('\n  ')}`);
} finally { rmSync(dir, { recursive: true, force: true }); }
