#!/usr/bin/env node
// 站長 2026-12-24 同意改正的 74 張卡名（65 張 M 進化 EX、7 張初代錯譯、2 張大卡；names.json 內有改前、改後）。現值等於另一邊才會改，可重跑；--restore 還原。
// 用法（repo 根目錄）：node --env-file=.env.local docs/evidence/curated/pokemon-names-20261224b/fix-names.mjs --apply|--restore
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const mode = process.argv[2];
if (mode !== '--apply' && mode !== '--restore') throw new Error('請指定 --apply 或 --restore');
const [from, to] = mode === '--apply' ? ['before', 'after'] : ['after', 'before'];
const data = JSON.parse(readFileSync(new URL('./names.json', import.meta.url), 'utf8'));
const update = (table, rows, search) => {
  const cols = ['name_ja', 'name_zh', 'name_en', ...(search ? ['search_text'] : [])];
  const lit = JSON.stringify(rows.map(r => ({ id: r.id, f: r[from], t: r[to] }))).replaceAll("'", "''");
  const arr = side => `array(select jsonb_array_elements_text(p.${side}->'aliases'))`;
  return `with u as (update public.${table} c set ${cols.map(k => `${k} = p.t->>'${k}'`).join(', ')}, aliases = ${arr('t')}, updated_at = now()
    from jsonb_to_recordset('${lit}'::jsonb) p(id text, f jsonb, t jsonb)
    where c.id = p.id and (${cols.map(k => `c.${k}`).join(', ')}) is not distinct from (${cols.map(k => `p.f->>'${k}'`).join(', ')}) returning c.id) select count(*) n from u;`;
};
const dir = mkdtempSync(join(tmpdir(), 'fix-names-')), file = join(dir, 'q.sql');
try {
  for (const [what, sql] of [['卡片', update('tcg_cards', data.cards, true)], ['作品列', update('tcg_canonical_cards', data.canonical, false)]]) {
    writeFileSync(file, sql);
    console.log(what, execFileSync(process.execPath, [fileURLToPath(new URL('../../../../scripts/run-sql.mjs', import.meta.url)), file], { encoding: 'utf8' }).trim());
  }
} finally { rmSync(dir, { recursive: true, force: true }); }
