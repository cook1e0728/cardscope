// 主庫結構：在 PGlite 上依序跑 supabase/migrations 裡檔名早於 before 的檔案。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';

const read = path => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

export async function migratedDb(before) {
  const pg = new PGlite({ extensions: { pg_trgm } });
  await pg.exec(`create role anon; create role authenticated; create role service_role;
    create schema extensions; create extension pg_trgm schema extensions; set search_path = public, extensions;
    create schema cron; create table cron.job (jobid bigint, jobname text, schedule text, command text, active boolean);
    create function cron.schedule(n text, s text, c text) returns bigint language sql as 'select 1::bigint';
    create function cron.unschedule(n text) returns boolean language sql as 'select true';`);
  // 同一天的早期檔案檔名順序不是套用順序。
  const order = name => name.replace('20260831_catalog_sync', '20260831_a').replace('20260831_canonical', '20260831_b')
    .replace('20260908_catalog_source_rights', '20260908_a').replace('20260908_catalog_source_policy', '20260908_b').replace('20260910_incremental', '20260910_a');
  for (const file of readdirSync(new URL('../../supabase/migrations/', import.meta.url)).filter(name => name < before).sort((a, b) => order(a) < order(b) ? -1 : 1)) {
    if (file.startsWith('20260831_catalog_sync')) await pg.exec("insert into tcg_games (id, name_en) values ('pokemon','a'),('onepiece','b'),('yugioh','c'),('weiss-schwarz','d'),('haikyuu','e')");
    const sql = read(`supabase/migrations/${file}`).replace(/create extension[^;]*;/gi, '').replace(/\bconcurrently\b/gi, '');
    // 有幾份要正式資料才跑得過；下面會檢查這批用到的結構都在。
    try { await pg.exec(/^\s*begin\s*;/im.test(sql) ? sql : `begin;${sql}\n;commit;`); } catch { await pg.exec('rollback'); }
  }
  const have = new Set(((await pg.query(`select conname n from pg_constraint union select tgname from pg_trigger union select attname from pg_attribute where attrelid = 'tcg_cards'::regclass`)).rows).map(row => row.n));
  for (const name of ['tcg_cards_canonical_id_fkey', 'tcg_cards_number_or_not_printed', 'tcg_printings_source_provider_key', 'sync_tcg_canonical_from_card_trigger', 'browse_note_cards_insert', 'price_reference_note_insert', 'search_names']) assert.ok(have.has(name), name);
  return pg;
}
