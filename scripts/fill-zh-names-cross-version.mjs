// Cards without a Chinese name borrow it from another version of the same card (e.g. JP 30th-anniversary Pikachu -> 皮卡丘);
// the original-language names stay untouched. A key only donates when every donor under it agrees on one name.
// Donor priority: same canonical card > same official card number (not Pokemon: its numbers repeat across sets) > same name_ja > same name_en.
// Donors exclude name_zh = name_ja (untranslated) unless the TW card list printed it that way (displayNameLanguage zh-TW, e.g. 孫悟空) and community-sourced names (basis derived-community).
// Donor names drop the One Piece alt-art suffix "(異圖卡)" and use ・ for ‧, so alt arts agree with the base card.
// Dry-run by default; --apply writes only where name_zh is still empty, in batches of <= 500 rows (one transaction each).
// Usage: node scripts/fill-zh-names-cross-version.mjs [--games onepiece,dragonball-fw,pokemon] [--out plan.json] [--apply]
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RUN_SQL = fileURLToPath(new URL('./run-sql.mjs', import.meta.url));
export const RULES = ['canonical', 'number', 'ja', 'en'];
const DEFAULT_GAMES = ['onepiece', 'dragonball-fw', 'pokemon'];

// row: { id, z_canonical, z_number, z_ja, z_en } -> { id, name_zh, rule } or null
export function pickName(row) {
  for (const rule of RULES) {
    const zh = row[`z_${rule}`];
    if (zh) return { id: row.id, name_zh: zh, rule };
  }
  return null;
}

export const planSql = games => {
  const list = games.map(g => `'${g.replace(/'/g, '')}'`).join(',');
  return `with base as (
  select c.id, c.game_id, c.canonical_id, upper(c.official_card_number) num, c.name_ja, lower(c.name_en) en,
         btrim(regexp_replace(replace(nullif(btrim(c.name_zh), ''), '‧', '・'), '\\(?異圖卡\\)$', '')) zh,
         coalesce(c.name_zh = c.name_ja and c.metadata->>'displayNameLanguage' is distinct from 'zh-TW', false) samejz, coalesce(c.metadata->>'nameZhBasis', '') basis
  from tcg_cards c where c.game_id in (${list})
), donor as (select * from base where zh is not null and not samejz and basis <> 'derived-community'),
   canon as (select canonical_id k, min(zh) zh from donor group by 1 having count(distinct zh) = 1),
   bynum as (select game_id, num k, min(zh) zh from donor where game_id <> 'pokemon' and num is not null group by 1,2 having count(distinct zh) = 1),
   byja as (select game_id, name_ja k, min(zh) zh from donor where name_ja is not null group by 1,2 having count(distinct zh) = 1),
   byen as (select game_id, en k, min(zh) zh from donor where en is not null group by 1,2 having count(distinct zh) = 1)
select b.id, b.game_id, b.name_ja, b.en name_en, c.zh z_canonical, n.zh z_number, j.zh z_ja, e.zh z_en
from base b
left join canon c on c.k = b.canonical_id
left join bynum n on n.game_id = b.game_id and n.k = b.num
left join byja j on j.game_id = b.game_id and j.k = b.name_ja
left join byen e on e.game_id = b.game_id and e.k = b.en
where b.zh is null`;
};

function sql(query, file = false) {
  let path;
  try {
    if (file) { path = join(mkdtempSync(join(tmpdir(), 'zhcross-')), 'q.sql'); writeFileSync(path, query); }
    const out = execFileSync('node', [RUN_SQL, ...(file ? [path] : ['--read-only', '-e', query])], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    return JSON.parse(out);
  } finally { if (path) unlinkSync(path); }
}

const coverageSql = games => `select game_id, count(*) total, count(*) filter (where nullif(btrim(name_zh),'') is not null) with_zh
  from tcg_cards where game_id in (${games.map(g => `'${g}'`).join(',')}) group by 1 order by 1`;

const applySql = batch => `with p as (select * from jsonb_to_recordset($zhplan$${JSON.stringify(batch)}$zhplan$::jsonb) as x(id text, name_zh text, rule text)),
u as (
  update public.tcg_cards c set
    name_zh = p.name_zh,
    aliases = case when p.name_zh = any(coalesce(c.aliases, '{}')) then c.aliases else coalesce(c.aliases, '{}') || p.name_zh end,
    search_text = p.name_zh || ' ' || coalesce(c.search_text, ''),
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('nameZhBasis', 'cross-version', 'nameZhRule', p.rule),
    updated_at = now()
  from p
  where c.id = p.id and nullif(btrim(c.name_zh), '') is null
  returning c.id
)
select count(*) updated from u;`;

async function main() {
  const args = process.argv.slice(2), arg = k => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
  const games = arg('--games')?.split(',') || DEFAULT_GAMES, out = arg('--out');
  const rows = sql(planSql(games)), plan = rows.map(pickName).filter(Boolean);
  if (out) writeFileSync(out, JSON.stringify(plan, null, 1));
  const stats = {};
  for (const r of rows) {
    const g = (stats[r.game_id] ||= { missing: 0, fill: 0, canonical: 0, number: 0, ja: 0, en: 0 }), p = pickName(r);
    g.missing++;
    if (p) { g.fill++; g[p.rule]++; }
  }
  console.log(JSON.stringify({ stats, coverageBefore: sql(coverageSql(games)) }, null, 1));
  const byId = new Map(rows.map(r => [r.id, r]));
  console.log('SAMPLE', JSON.stringify(plan.filter((_, i) => i % Math.max(1, Math.floor(plan.length / 30)) === 0).slice(0, 30)
    .map(p => `${p.id} | ${byId.get(p.id).name_ja || byId.get(p.id).name_en} -> ${p.name_zh} (${p.rule})`), null, 1));
  if (!args.includes('--apply')) return console.log('dry-run only (pass --apply to write)');
  let updated = 0;
  for (let i = 0; i < plan.length; i += 500) {
    const t = Date.now(), [r] = sql(applySql(plan.slice(i, i + 500)), true), sec = (Date.now() - t) / 1000;
    updated += Number(r.updated);
    console.log(`batch ${i / 500 + 1}: updated ${r.updated}, ${sec}s`);
    if (sec > 40) { console.log('batch too slow, stopping'); break; }
  }
  console.log(JSON.stringify({ updated, coverageAfter: sql(coverageSql(games)) }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
