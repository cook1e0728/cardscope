import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const usage = [
  'Usage: node scripts/run-pokemon-official-parallel.mjs --jp <args for fetch-pokemon-jp-official-rarity.mjs> --tw <args for fetch-pokemon-tw-official-rarity.mjs>',
  '',
  'Runs the JP (pokemon-card.com) and TW (asia.pokemon-card.com) rarity fetchers at the same time.',
  'They are different hosts with separate caches, and each script still waits 1.5 s between its own',
  'requests, so no single site is hit faster than before. Either side may be omitted.'
].join('\n');

const args = process.argv.slice(2);
const split = flag => {
  const start = args.indexOf(flag);
  if (start === -1) return null;
  const rest = args.slice(start + 1);
  const end = rest.findIndex(arg => arg === '--jp' || arg === '--tw');
  return end === -1 ? rest : rest.slice(0, end);
};
const jobs = [['JP', 'fetch-pokemon-jp-official-rarity.mjs', split('--jp')], ['TW', 'fetch-pokemon-tw-official-rarity.mjs', split('--tw')]].filter(job => job[2]?.length);

if (!jobs.length) {
  console.error(usage);
  process.exitCode = 1;
} else {
  const codes = await Promise.all(jobs.map(([label, script, scriptArgs]) => new Promise(resolve => {
    const child = spawn(process.execPath, [fileURLToPath(new URL(script, import.meta.url)), ...scriptArgs], { stdio: ['ignore', 'pipe', 'pipe'] });
    const tag = stream => stream.on('data', chunk => String(chunk).split(/\r?\n/).filter(Boolean).forEach(line => console.log(`[${label}] ${line}`)));
    tag(child.stdout); tag(child.stderr);
    child.on('close', code => resolve(code ?? 1));
  })));
  // A failure on one site must not hide on the other: both ran to the end, exit non-zero if either failed.
  process.exitCode = codes.some(code => code !== 0) ? 1 : 0;
}
