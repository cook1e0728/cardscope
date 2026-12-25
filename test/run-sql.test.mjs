import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/run-sql.mjs', import.meta.url));
// 假的 fetch 在腳本之前載入：任何情況都不會連出去，只印出要打哪個網址、帶哪個 token。
const stub = `data:text/javascript,${encodeURIComponent("globalThis.fetch = async (url, o) => new Response(JSON.stringify({ url, auth: o.headers.Authorization, query: JSON.parse(o.body).query }), { status: 201 });")}`;
const MAIN = 'https://api.supabase.com/v1/projects/ubiaftrvmywwmifqzmik/database/query', IP2 = 'https://api.supabase.com/v1/projects/kcqtmmurmggitbivonll/database/query';

function run(args, env = { SUPABASE_ACCESS_TOKEN: 'main-token', SUPABASE_ACCESS_TOKEN_IP2: 'ip2-token' }) {
  const out = spawnSync(process.execPath, ['--import', stub, script, ...args], { encoding: 'utf8', env: { ...process.env, SUPABASE_ACCESS_TOKEN: '', SUPABASE_ACCESS_TOKEN_IP2: '', ...env } });
  return { status: out.status, sent: out.stdout ? JSON.parse(out.stdout) : null, error: out.stderr.split('\n')[0].trim() };
}

test('run-sql targets the main project by default and the second project only with --db ip2, each with its own token', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'run-sql-'));
  try {
    const file = path.join(dir, 'q.sql');
    writeFileSync(file, 'select 7');
    const main = { url: MAIN, auth: 'Bearer main-token', query: 'select 7' }, ip2 = { ...main, url: IP2, auth: 'Bearer ip2-token' };
    for (const args of [[file], ['-e', 'select 7'], [file, '--read-only'], [file, '--db', 'main']]) assert.deepEqual(run(args).sent, main, args.join(' '));
    for (const args of [[file, '--db', 'ip2'], ['--db', 'ip2', file], ['--db', 'ip2', '-e', 'select 7'], ['--read-only', '-e', 'select 7', '--db', 'ip2']]) assert.deepEqual(run(args).sent, ip2, args.join(' '));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('run-sql stops instead of falling back to another project', () => {
  for (const args of [['--db=ip2'], ['--DB', 'ip2'], ['-db', 'ip2'], ['--db'], ['--db', 'IP2'], ['--db', 'toString'], ['--db', 'ip2', '--db', 'main']]) {
    const result = run(['-e', 'delete from t', ...args]);
    assert.deepEqual([result.status, result.sent, result.error], [1, null, 'DB_INVALID'], args.join(' '));
  }
  for (const args of [['--database', 'ip2'], ['--ip2'], ['ip2'], ['--readonly']]) {
    const result = run(['-e', 'delete from t', ...args]);
    assert.deepEqual([result.status, result.sent, result.error], [1, null, 'ARGS_INVALID'], args.join(' '));
  }
  const write = run(['-e', 'delete from t', '--db', 'ip2', '--read-only']);
  assert.deepEqual([write.status, write.sent, write.error], [1, null, 'READ_ONLY_REFUSED']);
});

test('run-sql never uses one project\'s token for the other', t => {
  if (existsSync(new URL('../.env.local', import.meta.url))) return t.skip('a local .env.local supplies tokens');
  assert.equal(run(['-e', 'select 1', '--db', 'ip2'], { SUPABASE_ACCESS_TOKEN: 'main-token' }).error, 'SUPABASE_ACCESS_TOKEN_IP2_MISSING');
  assert.equal(run(['-e', 'select 1'], { SUPABASE_ACCESS_TOKEN_IP2: 'ip2-token' }).error, 'SUPABASE_ACCESS_TOKEN_MISSING');
});
