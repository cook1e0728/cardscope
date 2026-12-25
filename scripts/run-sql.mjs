import { readFileSync } from 'node:fs';

const usage = [
  'Usage: node scripts/run-sql.mjs <file.sql | -e "sql"> [--read-only] [--db main|ip2]',
  '',
  'Runs SQL on the CardScope Supabase project through the Management API',
  '(POST /v1/projects/<ref>/database/query). Needs SUPABASE_ACCESS_TOKEN in .env.local',
  '(git-ignored). The whole request is one transaction: an exception rolls all of it back.',
  'Prints the JSON result rows. --read-only refuses statements that are not SELECT/WITH.',
  '--db ip2 targets the second project (Yu-Gi-Oh!, UNION ARENA) and only ever uses',
  'SUPABASE_ACCESS_TOKEN_IP2. Without --db the main project is used.'
].join('\n');

// 兩庫在不同組織，token 各用各的：缺哪個就停，不拿另一個代替。
const PROJECTS = {
  main: { ref: 'ubiaftrvmywwmifqzmik', tokenName: 'SUPABASE_ACCESS_TOKEN' },
  ip2: { ref: 'kcqtmmurmggitbivonll', tokenName: 'SUPABASE_ACCESS_TOKEN_IP2' }
};

function loadToken(name) {
  if (process.env[name]) return process.env[name];
  try {
    const line = readFileSync(new URL('../.env.local', import.meta.url), 'utf8')
      .split(/\r?\n/).find(row => row.startsWith(`${name}=`));
    return line ? line.slice(name.length + 1).trim() : null;
  } catch {
    return null;
  }
}

try {
  const args = process.argv.slice(2);
  const inline = args.indexOf('-e');
  // 寫錯的 --db（--db=ip2、--DB、重複、沒給值）一律停，不能默默打到主庫。
  const dbFlags = args.flatMap((arg, i) => /^--?db\b/i.test(arg) && !(inline !== -1 && i === inline + 1) ? [i] : []);
  const dbName = dbFlags.length ? args[dbFlags[0] + 1] : 'main';
  if (dbFlags.length > 1 || (dbFlags.length && args[dbFlags[0]] !== '--db') || !Object.hasOwn(PROJECTS, String(dbName))) throw new Error('DB_INVALID');
  if (dbFlags.length) args.splice(dbFlags[0], 2);
  const sqlFlag = args.indexOf('-e');
  const query = sqlFlag !== -1 ? args[sqlFlag + 1] : args[0] && !args[0].startsWith('--') ? readFileSync(args[0], 'utf8') : null;
  if (!query) throw new Error('SQL_REQUIRED');
  // 看不懂的參數（--database ip2、檔名後面多一個 ip2）也停：忽略它就會把第二庫的 SQL 打到主庫。
  const extra = args.filter((arg, i) => arg !== '--read-only' && i !== sqlFlag && i !== (sqlFlag === -1 ? 0 : sqlFlag + 1));
  if (extra.length) throw new Error('ARGS_INVALID');
  if (args.includes('--read-only') && !/^\s*(select|with)\b/i.test(query)) throw new Error('READ_ONLY_REFUSED');
  const { ref, tokenName } = PROJECTS[dbName];
  const token = loadToken(tokenName);
  if (!token) throw new Error(`${tokenName}_MISSING`);

  const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query })
  });
  const text = await response.text();
  if (!response.ok) {
    console.error(`HTTP ${response.status}`);
    console.error(text);
    process.exitCode = 1;
  } else {
    process.stdout.write(`${text}\n`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  console.error(usage);
  process.exitCode = 1;
}
