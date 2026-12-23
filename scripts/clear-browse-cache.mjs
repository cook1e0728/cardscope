// 清掉 KV 裡的卡牆快取（browse:v1:*），大量匯入卡片後跑一次，新卡才會馬上出現在第一頁。其他 key 不碰。
// node scripts/clear-browse-cache.mjs            只列出正式站有哪些，不刪
// node scripts/clear-browse-cache.mjs --delete   真的刪；加 --local 改對本機的 KV
// key 裡有 |，直接打 wrangler 指令在 Windows 會被當成管線，所以用檔案整批刪，也不經過 shell。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PREFIX = 'browse:v1:';
const root = fileURLToPath(new URL('..', import.meta.url));
const target = ['--binding', 'SNAPSHOT_KV', process.argv.includes('--local') ? '--local' : '--remote'];
const wrangler = (args, stdio) => execFileSync(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), 'kv', ...args, ...target], { cwd: root, encoding: 'utf8', stdio });

const keys = JSON.parse(wrangler(['key', 'list', '--prefix', PREFIX], ['ignore', 'pipe', 'inherit'])).map(item => item.name).filter(name => name.startsWith(PREFIX));
console.log(`${PREFIX}* 共 ${keys.length} 個`);
for (const key of keys) console.log(' ', key);
if (keys.length && process.argv.includes('--delete')) {
  const dir = mkdtempSync(join(tmpdir(), 'browse-cache-'));
  try {
    writeFileSync(join(dir, 'keys.json'), JSON.stringify(keys));
    wrangler(['bulk', 'delete', join(dir, 'keys.json'), '--force'], 'inherit');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
