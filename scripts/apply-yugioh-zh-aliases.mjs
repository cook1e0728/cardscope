// Yu-Gi-Oh! (YGOPRODeck, English names only) Chinese search aliases: appends the entries of data/yugioh-zh-aliases.json to tcg_cards.search_text,
// the column search_cards_ranked falls back to when no card name matches. Nothing else is touched: name_zh (the displayed official Chinese name)
// and the aliases column stay as they are; metadata only gains zhAliasSource='cardscope-curated' and zhAliases. The names are CardScope's own
// collection of what Taiwanese players call these cards, not official card names.
// Dry-run by default (also reports names that match no card and aliases already shadowed by an existing card name); --apply writes in one transaction.
// Re-run after a YGOPRODeck catalog sync: that sync rewrites search_text and drops the appended aliases. Re-running is safe (only missing terms are appended).
// Usage: node scripts/apply-yugioh-zh-aliases.mjs [--apply]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// 遊戲王在第二庫（cardscope-ip2），所以這支腳本的 SQL 打第二庫的 Management API（scripts/run-sql.mjs 固定打主庫）；token 用 SUPABASE2_ACCESS_TOKEN（環境變數或 .env.local；二庫在獨立組織，不能用主庫的 SUPABASE_ACCESS_TOKEN）。
const IP2_PROJECT_REF = 'kcqtmmurmggitbivonll';
const DATA = new URL('../data/yugioh-zh-aliases.json', import.meta.url);
export const SOURCE = 'cardscope-curated';
// Same folding as providers/catalog-sync.mjs searchText(): lower case, NFKC, no spaces or separators, so "人造人-念力衝擊者" is also found as "人造人念力衝擊者".
const fold = value => value.toLocaleLowerCase().normalize('NFKC').replace(/[\s・·._:：'’"\-]/g, '');

export function validate(file) {
  if (file?.source !== SOURCE || !/非官方中文名/.test(file.notice || '') || !Array.isArray(file.entries)) throw new Error('ALIAS_FILE_HEADER_INVALID');
  const seen = new Set();
  for (const e of file.entries) {
    if (!(typeof e.nameEn === 'string' && e.nameEn.trim()) && !/^\d+$/.test(e.passcode || '')) throw new Error(`ENTRY_NEEDS_NAME_OR_PASSCODE: ${JSON.stringify(e)}`);
    const key = e.passcode || e.nameEn.toLowerCase();
    if (seen.has(key)) throw new Error(`DUPLICATE_ENTRY: ${key}`);
    seen.add(key);
    if (!Array.isArray(e.aliases) || !e.aliases.length || e.aliases.some(a => typeof a !== 'string' || !a.trim() || /[%_\\]/.test(a))) throw new Error(`ALIASES_INVALID: ${key}`);
  }
  return file.entries;
}

export const termsOf = aliases => [...new Set(aliases.map(a => a.trim()).flatMap(a => [a, fold(a)]).filter(Boolean))];

// rows: { id, name_en, provider_id } of the YGOPRODeck cards; returns the per-card plan plus entries that matched nothing.
export function planAliases(entries, rows) {
  const byName = new Map(), byCode = new Map(), plan = new Map(), unmatched = [];
  for (const r of rows) {
    const k = r.name_en.toLowerCase();
    byName.set(k, [...(byName.get(k) || []), r]);
    byCode.set(String(r.provider_id), [r]);
  }
  for (const e of entries) {
    const hits = e.passcode ? byCode.get(e.passcode) || [] : byName.get(e.nameEn.toLowerCase()) || [];
    if (!hits.length) unmatched.push(e.passcode || e.nameEn);
    for (const r of hits) {
      const p = plan.get(r.id) || { id: r.id, nameEn: r.name_en, aliases: [] };
      p.aliases = [...new Set([...p.aliases, ...e.aliases.map(a => a.trim())])];
      plan.set(r.id, p);
    }
  }
  return { plan: [...plan.values()].map(p => ({ ...p, terms: termsOf(p.aliases) })), unmatched };
}

function loadToken() {
  if (process.env.SUPABASE2_ACCESS_TOKEN) return process.env.SUPABASE2_ACCESS_TOKEN;
  try {
    const line = readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split(/\r?\n/).find(row => row.startsWith('SUPABASE2_ACCESS_TOKEN='));
    return line ? line.slice('SUPABASE2_ACCESS_TOKEN='.length).trim() : null;
  } catch { return null; }
}

// 整個請求是一個交易；唯讀模式拒絕不是 SELECT/WITH 的語句（與 run-sql.mjs --read-only 相同）。
export async function sql(query, write = false) {
  if (!write && !/^\s*(select|with)\b/i.test(query)) throw new Error('READ_ONLY_REFUSED');
  const token = loadToken();
  if (!token) throw new Error('SUPABASE2_ACCESS_TOKEN_MISSING（二庫在獨立組織，需要該組織的 access token）');
  const response = await fetch(`https://api.supabase.com/v1/projects/${IP2_PROJECT_REF}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query })
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`SUPABASE_SQL_${response.status}:${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const literal = value => `$zhalias$${JSON.stringify(value)}$zhalias$::jsonb`;
const fetchSql = entries => `select id, name_en, provider_id from public.tcg_cards
  where game_id = 'yugioh' and source = 'ygoprodeck'
    and (lower(name_en) in (select lower(v) from jsonb_array_elements_text(${literal(entries.filter(e => !e.passcode).map(e => e.nameEn))}) v)
      or provider_id in (select v from jsonb_array_elements_text(${literal(entries.filter(e => e.passcode).map(e => e.passcode))}) v))`;
// Aliases already contained in some card name: search_cards_ranked only falls back to search_text when no name matches, so these cannot surface the new cards.
const shadowSql = aliases => `select a as alias, (select count(*) from public.tcg_cards k where k.search_names like '%' || lower(a) || '%') as name_hits
  from jsonb_array_elements_text(${literal(aliases)}) a`;
export const applySql = plan => `with p as (select * from jsonb_to_recordset(${literal(plan.map(({ id, terms, aliases }) => ({ id, terms, aliases })))}) as x(id text, terms text[], aliases text[])),
u as (
  update public.tcg_cards c set
    search_text = coalesce(c.search_text, '') || ' ' || (select string_agg(t, ' ') from unnest(p.terms) t where position(t in coalesce(c.search_text, '')) = 0),
    metadata = coalesce(c.metadata, '{}'::jsonb) || jsonb_build_object('zhAliasSource', '${SOURCE}', 'zhAliases', to_jsonb(p.aliases))
  from p
  where c.id = p.id and c.game_id = 'yugioh' and c.source = 'ygoprodeck'
    and exists (select 1 from unnest(p.terms) t where position(t in coalesce(c.search_text, '')) = 0)
  returning c.id
)
select (select count(*) from u) as updated;`;

const SAMPLES = ['青眼白龍', '黑魔術師', '黑魔導女孩', '真紅眼黑龍', '三幻神', '歐西里斯的天空龍', '青眼', '黑魔導'];
const checkSql = `select q, r->>'matchedBy' as matched_by, (r->>'matchCount')::int as match_count, (r->>'groupCount')::int as group_count,
  (select string_agg(x->>'nameEn', ' | ') from (select x from jsonb_array_elements(r->'cards') x where (x->>'hit')::boolean is not false limit 4) t) as top
  from (select q, public.search_cards_ranked(array['%' || q || '%'], array[q], 40, null, 0, null) r from unnest(array[${SAMPLES.map(s => `'${s}'`).join(',')}]) q) s`;
const NAME_ZH = `select count(*) filter (where name_zh is not null) as name_zh_set, count(*) as yugioh_cards, pg_size_pretty(pg_database_size(current_database())) as db_size from public.tcg_cards where game_id = 'yugioh'`;

async function main() {
  const apply = process.argv.includes('--apply'), entries = validate(JSON.parse(readFileSync(DATA, 'utf8')));
  const { plan, unmatched } = planAliases(entries, await sql(fetchSql(entries)));
  const shadowed = (await sql(shadowSql([...new Set(plan.flatMap(p => p.aliases))]))).filter(r => Number(r.name_hits) > 0);
  console.log(JSON.stringify({ entries: entries.length, cardsToUpdate: plan.length, unmatched, shadowedByCardName: shadowed, before: await sql(NAME_ZH) }, null, 1));
  console.log('SEARCH BEFORE', JSON.stringify(await sql(checkSql)));
  if (!apply) return console.log('dry-run only (pass --apply to write)');
  const [r] = await sql(applySql(plan), true);
  console.log(JSON.stringify({ updated: r.updated, after: await sql(NAME_ZH) }, null, 1));
  console.log('SEARCH AFTER', JSON.stringify(await sql(checkSql)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error(e.message); process.exit(1); });
