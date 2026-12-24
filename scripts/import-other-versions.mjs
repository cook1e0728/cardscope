#!/usr/bin/env node
// 英文版寶可夢「同一張卡的其他版本」（ADR 0075）：TCGplayer 商品對到站內既有的卡，寫進 card_other_versions。只新增，不建新卡、不改既有列。
// 用法：
//   node scripts/import-other-versions.mjs plan <輸出資料夾>            讀站內卡片與 TCGCSV，寫 plan.json 與 skipped.csv（不寫資料庫）
//   node scripts/import-other-versions.mjs apply <plan.json> [--limit 50] [--apply]   沒有 --apply 只印摘要；重跑只補缺的
//   node scripts/import-other-versions.mjs rollback <plan.json> [--apply]              刪掉這一批
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CARDS_DB_LIMIT_BYTES } from './import-curated-batch.mjs';
import { PROMO_GROUPS, VERSION_GROUPS, fetchTcgcsvUs, matchVersions } from '../providers/other-versions.mjs';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
const CHUNK = 500;
const lit = value => `'${String(value).replaceAll("'", "''")}'`;

export const SITE_CARDS_SQL = `select json_agg(json_build_object('id', c.id, 'series', c.series_id, 'number', c.official_card_number, 'name', c.name_en, 'product', c.metadata ->> 'tcgplayerProductId')) cards
from public.tcg_cards c where c.game_id = 'pokemon' and exists (select 1 from public.tcg_printings p where p.card_id = c.id and p.region = 'US')`;

// 站內已經沒有的卡直接略過，不讓整批失敗。
export function insertSql(rows, { batch, pricedOn }) {
  const src = rows.map(r => ({ product_id: r.productId, card_id: r.cardId, kind: r.kind, note: r.note, has_image: r.image, usd: r.usd }));
  return `with done as (
  insert into public.card_other_versions (product_id, card_id, kind, note, has_image, usd, priced_on, batch)
  select x.product_id, x.card_id, x.kind, x.note, x.has_image, x.usd, case when x.usd is not null then ${lit(pricedOn)}::date end, ${lit(batch)}
  from jsonb_to_recordset(${lit(JSON.stringify(src))}::jsonb) as x(product_id integer, card_id text, kind text, note text, has_image boolean, usd jsonb)
  join public.tcg_cards c on c.id = x.card_id
  on conflict (product_id) do nothing returning 1)
select count(*)::integer n from done;`;
}
export const rollbackSql = batch => `with gone as (delete from public.card_other_versions where batch = ${lit(batch)} returning 1) select count(*)::integer n from gone;`;

const csv = value => (/[",\n]/.test(String(value ?? '')) ? `"${String(value).replaceAll('"', '""')}"` : String(value ?? ''));

async function buildPlan(sql) {
  const [{ cards }] = sql(SITE_CARDS_SQL), list = await fetchTcgcsvUs('groups'), groups = [];
  for (let i = 0; i < list.length; i += 4) {
    groups.push(...await Promise.all(list.slice(i, i + 4).map(async ({ groupId }) => ({
      groupId, products: await fetchTcgcsvUs(`${groupId}/products`), prices: groupId in VERSION_GROUPS ? await fetchTcgcsvUs(`${groupId}/prices`) : []
    }))));
  }
  const versions = groups.filter(g => g.groupId in VERSION_GROUPS);
  return matchVersions({ cards, main: groups.filter(g => !(g.groupId in VERSION_GROUPS) || PROMO_GROUPS.has(g.groupId)), groups: versions });
}

async function main([mode, target, ...flags]) {
  const dir = mkdtempSync(join(tmpdir(), 'other-versions-')), file = join(dir, 'q.sql'), apply = flags.includes('--apply');
  const sql = query => { writeFileSync(file, query); return JSON.parse(execFileSync(process.execPath, [RUN_SQL, file], { encoding: 'utf8', maxBuffer: 1 << 28 })); };
  try {
    if (mode === 'plan' && target) {
      const time = new Date().toISOString(), day = time.slice(0, 10), { rows, skipped } = await buildPlan(sql);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, 'plan.json'), `{"batch":"pokemon-us-other-versions-${time.slice(0, 16).replace(/\D/g, '')}","pricedOn":"${day}","rows":[\n${rows.map(r => JSON.stringify(r)).join(',\n')}\n]}\n`);
      writeFileSync(join(target, 'skipped.csv'), `productId,groupId,name,number,why,near\n${skipped.map(s => [s.productId, s.groupId, s.name, s.number, s.why, s.near].map(csv).join(',')).join('\n')}\n`);
      console.log(`${rows.length} 個版本、${new Set(rows.map(r => r.cardId)).size} 張卡；沒對到 ${skipped.length} 筆`);
      return;
    }
    if (!['apply', 'rollback'].includes(mode) || !target) throw new Error('用法：plan <資料夾>｜apply <plan.json> [--limit n] [--apply]｜rollback <plan.json> [--apply]');
    const plan = JSON.parse(readFileSync(target, 'utf8'));
    if (mode === 'rollback') {
      console.log(`${plan.batch}：${apply ? `刪掉 ${sql(rollbackSql(plan.batch))[0].n} 個版本` : '加 --apply 才會刪掉這一批'}`);
      return;
    }
    const limit = flags.includes('--limit') ? Number(flags[flags.indexOf('--limit') + 1]) : plan.rows.length;
    if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit 要是正整數');
    const rows = plan.rows.slice(0, limit);
    if (new Set(rows.map(r => r.productId)).size !== rows.length) throw new Error('計畫裡有重複的商品編號');
    console.log(`${plan.batch}：${rows.length} 個版本${apply ? '' : '（沒有加 --apply，不寫入）'}`);
    if (!apply) return;
    let added = 0;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const size = Number(sql('select pg_database_size(current_database()) v')[0].v);
      if (size >= CARDS_DB_LIMIT_BYTES) throw new Error(`資料庫 ${Math.round(size / 1048576)} MB，達到上限，停在第 ${i} 筆`);
      added += sql(insertSql(rows.slice(i, i + CHUNK), plan))[0].n;
    }
    console.log(`新增 ${added} 個，已經有或站內沒有那張卡 ${rows.length - added} 個`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
