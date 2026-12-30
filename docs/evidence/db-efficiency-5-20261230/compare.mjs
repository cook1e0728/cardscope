// 正式庫唯讀比對與計時：同一筆查詢裡，正式庫現在的函式和 migration 裡的新寫法各跑一次。不寫入任何東西。
//   node docs/evidence/db-efficiency-5-20261230/compare.mjs search main|ip2 <第幾批，0 起> [從第幾筆，預設 0]   一批約 40 個詞
//   node docs/evidence/db-efficiency-5-20261230/compare.mjs suggest main|ip2                 沒有結果的詞，與那時的「你可能要找」
//   node docs/evidence/db-efficiency-5-20261230/compare.mjs facets main <遊戲...>
//   node docs/evidence/db-efficiency-5-20261230/compare.mjs time main|ip2 old|new <詞...>     每個詞量 4 次（伺服器端毫秒）
// 要先有 .env.local（或設 ENV_FILE）。避開每小時 :24～:28、:38～:43 與 23:37～00:30。套用 migration 之後「現在的函式」就是新寫法，比對失去意義。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { searchQueryTerms } from '../../../providers/catalog-core.mjs';
import { rarityCanonicalCode } from '../../../providers/normalize.mjs';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const [mode, db, ...args] = process.argv.slice(2);
const dir = mkdtempSync(join(tmpdir(), 'dbeff5-'));
const run = sql => {
  const file = join(dir, 'q.sql');
  writeFileSync(file, sql);
  return JSON.parse(execFileSync(process.execPath, [`--env-file=${process.env.ENV_FILE || join(root, '.env.local')}`, join(root, 'scripts/run-sql.mjs'), file, '--db', db], { encoding: 'utf8', maxBuffer: 1 << 28 }));
};
const q = value => `'${String(value).replaceAll("'", "''")}'`;
const migration = name => readFileSync(join(root, 'supabase/migrations', name), 'utf8').replaceAll('\r\n', '\n');
const inline = (body, values) => body.replace(/\bp_(patterns|needles|limit|region|offset|rarities|game|rmap|gen)\b/g, key => values[key] ?? key);

function searchBodies() {
  const def = run(`select prosrc s from pg_proc where oid = 'public.search_cards_ranked(text[],text[],integer,text,integer,text[])'::regprocedure`)[0].s;
  const old = (/return \(/.test(def) ? def.slice(def.indexOf('return (') + 8, def.lastIndexOf(');')) : def).trim().replace(/;$/, '');
  const sql = migration('20261230190000_search_short_terms.sql');
  const [from, to] = [...sql.matchAll(/\$sql\$([\s\S]*?)\$sql\$/g)].map(match => match[1]);
  if (old.split(from).length !== 2) throw new Error('正式庫的函式和預期不同（可能已套用），停止');
  return { old, new: old.replace(from, () => to) };
}

try {
  if (mode === 'search') {
    const bodies = searchBodies(), batch = Number(args[0] || 0), offset = Number(args[1] || 0);
    // 固定的常見詞，加上隨機（每批固定）取出、只有備援文字才有的兩個字；一半帶版本，一部分帶稀有度。
    const fixed = ['青眼', '閃刀', '伊布', '夢幻', '魯夫', '皮丘', '悟空', '炭治', '眼', 'V', 'ex', 'qx', 'zz', 'DP', 'dp', 'S4', 'bw', '25', '々', '7', '擴充', '強化', 'デッ', 'パッ', '沒有', '가디', '리', '皮卡丘', 'リーリエ', 'Next Destinies', 'OP01-001', 'mbd', 'ＥＸ', 'é', 'ß', '%', '_'];
    const picked = run(`select t from (select distinct substr(k.search_text, 1 + abs(hashtext(k.id || ${batch})::bigint)::int % greatest(length(k.search_text) - 1, 1), 2) t
      from public.tcg_cards k where abs(hashtext(k.id || 'x${batch}')::bigint) % ${db === 'main' ? 90 : 30} = 0) x
      where length(btrim(t)) = 2 and t !~ '[%_]' and not exists (select 1 from public.tcg_cards n where public.tcg_search_bigrams(n.search_names) @> array[lower(x.t)]) order by md5(t) limit 22`).map(row => row.t);
    const terms = [...new Set([...fixed.filter((_, i) => i % 2 === batch % 2), ...picked])];
    const cases = terms.flatMap((term, i) => {
      const list = searchQueryTerms(term);
      if (!list.length) return [];
      const v = { p_patterns: `array[${list.map(x => q(`%${x.replace(/[\\%_]/g, '\\$&')}%`))}]::text[]`, p_needles: `array[${list.map(q)}]::text[]`, p_limit: '48', p_region: `${['null', "'JP'", 'null', "'TW'"][i % 4]}::text`, p_offset: String(offset), p_rarities: `${i % 7 === 3 ? "array['r','sr']" : 'null'}::text[]` };
      return [`select ${i} i, public.search_cards_ranked(${v.p_patterns}, ${v.p_needles}, 48, ${v.p_region}, ${offset}, ${v.p_rarities})::text o, (${inline(bodies.new, v)})::text n`];
    });
    // 一次 8 個：主庫舊寫法一個詞要 0.4 秒到幾秒，太多個會碰到 2 分鐘上限。
    const total = { cases: 0, equal: 0, with_cards: 0, by_name: 0, by_text: 0, by_series: 0, none: 0 }, different = [];
    for (let from = 0; from < cases.length; from += 8) {
      const [row] = run(`set local synchronize_seqscans = off; with r as (${cases.slice(from, from + 8).join('\nunion all\n')})
      select count(*)::int cases, count(*) filter (where o = n)::int equal, count(*) filter (where jsonb_array_length(o::jsonb->'cards') > 0)::int with_cards, coalesce(json_agg(i) filter (where o is distinct from n), '[]') different, count(*) filter (where o::jsonb->>'matchedBy' = 'name')::int by_name, count(*) filter (where o::jsonb->>'matchedBy' = 'text')::int by_text, count(*) filter (where o::jsonb->>'matchedBy' = 'series')::int by_series, count(*) filter (where o::jsonb->>'matchedBy' is null)::int none from r`);
      for (const key in total) total[key] += row[key];
      different.push(...row.different.map(i => terms[i]));
    }
    console.log(db, `第 ${batch} 批，從第 ${offset} 筆`, JSON.stringify({ ...total, different }));
    if (total.equal !== total.cases) process.exitCode = 1;
  } else if (mode === 'suggest') {
    // 網站只在兩庫都沒有結果時才問 search_name_suggestion，而且它只收三個字以上。
    const bodies = searchBodies();
    for (const term of ['皮卡邱', '噴火瀧', 'リーリヱ', '青眼白籠', 'pikachuu', 'charizrd', '羅羅亞索隆隆', '沒有', 'qx', 'zzzz']) {
      const list = searchQueryTerms(term);
      const v = { p_patterns: `array[${list.map(x => q(`%${x}%`))}]::text[]`, p_needles: `array[${list.map(q)}]::text[]`, p_limit: '48', p_region: 'null::text', p_offset: '0', p_rarities: 'null::text[]' };
      const [row] = run(`set local synchronize_seqscans = off; with r as materialized (select public.search_cards_ranked(${v.p_patterns}, ${v.p_needles}, 48, null, 0, null)::text o, (${inline(bodies.new, v)})::text n)
        select o = n equal, o::jsonb->>'matchedBy' is null no_result, public.search_name_suggestion(${q(term)}, null) suggestion from r`);
      console.log(db, term, JSON.stringify(row));
      if (!row.equal) process.exitCode = 1;
    }
  } else if (mode === 'facets') {
    const sql = migration('20261230191000_browse_facet_rarity_sets.sql');
    const store = sql.match(/\n  (with scoped as [\s\S]*?);\n\$function\$/)[1];
    const mat = sql.match(/FUNCTION public\.browse_cards_facets_mat[\s\S]*?\$function\$([\s\S]*?)\$function\$/)[1].trim().replace(/;$/, '');
    for (const game of args) {
      const raws = run(`select public.browse_rarity_values(${q(game)}) v`)[0].v;
      const map = raws.map(raw => ({ raw, code: rarityCanonicalCode(game, raw) || null }));
      const maps = [map, map.filter((_, i) => i !== map.length >> 1), []];
      // 還沒有先算好的資料，所以用同一段 SQL 的結果頂替 kind = 'raws' 那幾列。
      const body = inline(mat.replace('from public.browse_key_facets f\n    where p_gen is null', 'from pre f\n    where p_gen is null'), { p_game: q(game), p_region: 't.r', p_rmap: 't.m', p_gen: 'null::bigint' });
      if (!body.includes('from pre f')) throw new Error('找不到要頂替的那一段');
      const [row] = run(`set local work_mem = '48MB'; with pre(game_id, region, kind, v, n) as materialized (${inline(store, { p_game: q(game), p_gen: `(select s.gen from public.browse_key_state s where s.game_id = ${q(game)})` })}),
        t as (select r, m from (select distinct region r from pre where region <> '' union select null union select 'ZZ') a cross join (values ${maps.map(m => `(${q(JSON.stringify(m))}::jsonb)`).join(',')}) b(m)),
        r as (select t.r, public.browse_cards_facets_mat(${q(game)}, t.r, t.m) o, (${body}) n from t)
        select (select count(*)::int from pre) stored_rows, (select coalesce(sum(pg_column_size(pre.*)), 0)::int from pre) stored_bytes, (select max(length(v)) from pre) longest, count(*)::int combos, count(*) filter (where o = n and o::text = n::text)::int equal, coalesce(json_agg(r) filter (where o is distinct from n), '[]') different from r`);
      console.log(db, game, JSON.stringify(row));
      if (row.equal !== row.combos) process.exitCode = 1;
    }
  } else if (mode === 'time') {
    const [version, ...terms] = args, body = searchBodies()[version];
    for (const term of terms) {
      const list = searchQueryTerms(term), plans = [];
      for (let i = 0; i < 4; i++) plans.push(run(`set local synchronize_seqscans = off; explain (analyze, buffers, format json) ${inline(body, { p_patterns: `array[${list.map(x => q(`%${x}%`))}]::text[]`, p_needles: `array[${list.map(q)}]::text[]`, p_limit: '48', p_region: 'null::text', p_offset: '0', p_rarities: 'null::text[]' })}`)[0]['QUERY PLAN'][0]);
      console.log(db, version, term, plans.map(p => Math.round(p['Execution Time'])).join('/'), 'ms，資料頁', plans[0].Plan['Shared Hit Blocks'] + plans[0].Plan['Shared Read Blocks'], '其中從磁碟', plans[0].Plan['Shared Read Blocks']);
    }
  } else throw new Error('用法見檔頭');
} finally { rmSync(dir, { recursive: true, force: true }); }
