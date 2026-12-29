// 部署或退回 Worker，讓新舊頁面在切換期間都讀得到自己的 /v/ 檔。說明見 docs/DEPLOY.md。
//   node scripts/deploy-worker.mjs                    只比對新舊檔名，不上傳、不部署
//   node scripts/deploy-worker.mjs --deploy           兩套檔案放進 R2 → 從線上舊版核對 → 部署 → 觀察一分鐘
//   node scripts/deploy-worker.mjs --rollback <版本>  補放線上這套 → 退回 → 觀察一分鐘
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { prepareWorkerAssets } from './prepare-worker-assets.mjs';
import { ASSET_BUCKET, assetKey, matchesHash, versionedPaths } from '../providers/versioned-assets.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const wranglerCli = async args => (await promisify(execFile)(process.execPath, [join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), ...args], { cwd: ROOT, maxBuffer: 1 << 26 })).stdout;

// fetchFn、wrangler 刻意沒有預設值：測試漏傳時會直接出錯，不會動到正式環境。
export async function deployWorker({ mode = 'check', rollbackTo = '', site = 'https://cardseektcg.com', fetchFn, wrangler, prepare = prepareWorkerAssets, log = console.log, wait = ms => new Promise(done => setTimeout(done, ms)), rounds = 12 }) {
  if (!fetchFn || !wrangler) throw new Error('要明確傳入 fetchFn 和 wrangler');
  const get = path => fetchFn(site + path, { cache: 'no-store', headers: { 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
  // 回傳檔案內容；不是 200 或內容和檔名不符就丟錯。
  const readAsset = async path => {
    const res = await get(path);
    if (res.status !== 200) throw new Error(`${path} 回 ${res.status}`);
    const body = await res.arrayBuffer();
    if (!await matchesHash(path, body)) throw new Error(`${path} 內容和檔名不符`);
    return Buffer.from(body);
  };
  const homePaths = async () => {
    const res = await get(`/?deploy-check=${Date.now()}`);
    const paths = res.status === 200 ? versionedPaths(await res.text()) : [];
    if (!paths.length) throw new Error(`首頁讀不到 /v/ 清單（${res.status}）`);
    return paths;
  };
  const problems = async paths => (await Promise.allSettled(paths.map(readAsset))).filter(r => r.status === 'rejected').map(r => r.reason.message);

  const tmp = await mkdtemp(join(tmpdir(), 'cardseek-deploy-'));
  try {
    const stage = async files => {
      const list = [];
      for (const [path, body] of files) {
        const file = join(tmp, assetKey(path));
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, body);
        list.push({ key: assetKey(path), file });
      }
      await writeFile(join(tmp, 'list.json'), JSON.stringify(list));
      await wrangler(['r2', 'bulk', 'put', ASSET_BUCKET, '--filename', join(tmp, 'list.json'), '--remote']);
    };
    // 切換後每 5 秒讀一次首頁，新舊兩套都要讀得到；最後 3 輪的首頁要是目標版。
    const observe = async (known, target) => {
      const seen = new Set(known), bad = new Set();
      let settled = 0;
      for (let round = 1; round <= rounds; round++) {
        let failures, home = '';
        try {
          const paths = await homePaths();
          paths.forEach(path => seen.add(path));
          home = paths.join();
          failures = await problems([...seen]);
        } catch (error) { failures = [error.message]; }
        failures.forEach(message => bad.add(message));
        settled = !failures.length && (!target || home === target.join()) ? settled + 1 : 0;
        log(`${new Date().toISOString()} 第 ${round}/${rounds} 輪：${seen.size} 檔，${failures.length ? failures.join('、') : '全部讀得到'}${target ? `，首頁是${home === target.join() ? '新' : '舊'}版` : ''}`);
        if (round < rounds) await wait(5000);
      }
      if (bad.size || settled < Math.min(3, rounds)) throw new Error(`切換後檢查沒過：${[...bad].join('、') || '首頁還沒穩定在新版'}`);
    };

    const live = await homePaths();
    const current = JSON.parse(await wrangler(['deployments', 'status', '--json'])).versions.map(v => v.version_id).join(' ');
    log(`線上版本 ${current}，${live.length} 個 /v/ 檔`);

    if (mode === 'rollback') {
      // 補放只是保險（上次部署已放過，30 天到期），失敗不擋退回。
      try { await stage(await Promise.all(live.map(async path => [path, await readAsset(path)]))); } catch (error) { log(`補放線上檔案失敗，照樣退回：${error.message}`); }
      await wrangler(['rollback', rollbackTo, '--yes', '--message', 'deploy-worker rollback']);
      await observe(live);
      return log(`已退回 ${rollbackTo}`);
    }

    const { outDir } = await prepare();
    const next = versionedPaths(await readFile(join(outDir, 'index.html'), 'utf8'));
    const files = new Map();
    for (const path of next) {
      const body = await readFile(join(outDir, path.slice(1)));
      if (!await matchesHash(path, body)) throw new Error(`${path} 本機內容和檔名不符`);
      files.set(path, body);
    }
    const added = next.filter(path => !live.includes(path)), dropped = live.filter(path => !files.has(path));
    log(`新版 ${next.length} 個 /v/ 檔；新增 ${added.length}：${added.join(' ') || '無'}；換掉 ${dropped.length}：${dropped.join(' ') || '無'}`);
    if (mode !== 'deploy') return log('只做比對，沒有上傳或部署。要部署請加 --deploy');

    for (const path of dropped) files.set(path, await readAsset(path));
    await stage(files);
    for (const path of dropped) {
      const file = join(tmp, 'readback');
      await wrangler(['r2', 'object', 'get', `${ASSET_BUCKET}/${assetKey(path)}`, '--file', file, '--remote']);
      if (!await matchesHash(path, await readFile(file))) throw new Error(`R2 的 ${path} 內容不符，沒有部署`);
    }
    // 線上舊版讀得到新檔，切換期間新首頁配到舊節點才不會 404。
    const missing = await problems([...files.keys()]);
    if (missing.length) throw new Error(`線上這版讀不到新舊兩套檔案，沒有部署：${missing.join('、')}`);
    log(`新舊兩套共 ${files.size} 檔，線上舊版都讀得到，開始部署`);
    log((await wrangler(['deploy'])).trim().split('\n').slice(-1)[0]);
    log(`要退回：node scripts/deploy-worker.mjs --rollback ${current}`);
    await observe([...files.keys()], next);
    log('部署完成，新舊兩套檔案全程讀得到');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [flag, rollbackTo] = process.argv.slice(2);
  const mode = { undefined: 'check', '--deploy': 'deploy', '--rollback': 'rollback' }[flag];
  if (!mode || (mode === 'rollback' && !/^[0-9a-f-]{36}$/.test(rollbackTo || ''))) {
    console.error('用法：node scripts/deploy-worker.mjs [--deploy | --rollback <版本編號>]');
    process.exit(2);
  }
  await deployWorker({ mode, rollbackTo, fetchFn: fetch, wrangler: wranglerCli }).catch(error => { console.error(`✗ ${error.stderr || error.message}`); process.exitCode = 1; });
}
