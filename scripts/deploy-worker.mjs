// 部署或退回 Worker，讓新舊頁面在切換期間都讀得到自己的 /v/ 檔。說明見 docs/DEPLOY.md。
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { prepareWorkerAssets } from './prepare-worker-assets.mjs';
import { ASSET_BUCKET, assetKey, matchesHash, versionedPaths } from '../providers/versioned-assets.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const USAGE = '用法：node scripts/deploy-worker.mjs [--deploy | --rollback <版本編號>]，不加參數只比對';
// 沒有任何一版的靜態檔有它，讀得到就代表線上那版會去 R2 找。
const PROBE = '/v/deploy-check.bc415fdd90.js';

// 只回報指令和代碼，不轉印 wrangler 的輸出（可能帶帳號資訊）；細節在它自己的紀錄檔。
async function wranglerCli(args, env = {}) {
  try {
    return (await promisify(execFile)(process.execPath, [join(ROOT, 'node_modules/wrangler/bin/wrangler.js'), ...args], { cwd: ROOT, env: { ...process.env, ...env }, maxBuffer: 1 << 26 })).stdout;
  } catch (error) {
    throw new Error(`wrangler ${args.slice(0, 3).join(' ')} 失敗（代碼 ${error.code}），細節看 wrangler 的紀錄檔`);
  }
}

// fetchFn、wrangler 刻意沒有預設值：測試漏傳時會直接出錯，不會動到正式環境。
export async function deployWorker({ args, fetchFn, wrangler, site = 'https://cardseektcg.com', prepare = prepareWorkerAssets, workDir = join(tmpdir(), 'cardseek-deploy'), log = console.log, remove = rm, wait = ms => new Promise(done => setTimeout(done, ms)) }) {
  const deploying = args.length === 1 && args[0] === '--deploy';
  const rollbackTo = args.length === 2 && args[0] === '--rollback' && UUID.test(args[1]) ? args[1] : '';
  if (args.length && !deploying && !rollbackTo) throw new Error(USAGE);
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
  // 最近幾次部署，由舊到新
  const deployments = async () => JSON.parse(await wrangler(['deployments', 'list', '--json']));
  const versionOf = deployment => deployment?.versions.length === 1 && deployment.versions[0].percentage === 100 ? deployment.versions[0].version_id : '';
  const current = async () => {
    const latest = (await deployments()).at(-1), version = versionOf(latest);
    if (!version) throw new Error('線上不是單一版本 100%');
    return { deployment: latest.id, version };
  };

  const compare = async live => {
    const { outDir } = await prepare();
    const next = versionedPaths(await readFile(join(outDir, 'index.html'), 'utf8'));
    const built = (await readdir(join(outDir, 'v'), { recursive: true, withFileTypes: true })).filter(entry => entry.isFile()).length;
    if (!next.length || next.length !== built) throw new Error(`首頁列出 ${next.length} 個 /v/ 檔，建置出 ${built} 個`);
    const files = new Map();
    for (const path of next) {
      const body = await readFile(join(outDir, path.slice(1)));
      if (!await matchesHash(path, body)) throw new Error(`${path} 本機內容和檔名不符`);
      files.set(path, body);
    }
    const added = next.filter(path => !live.includes(path)), dropped = live.filter(path => !files.has(path));
    log(`線上 ${live.length} 個 /v/ 檔，新版 ${next.length} 個；新增 ${added.length}：${added.join(' ') || '無'}；換掉 ${dropped.length}：${dropped.join(' ') || '無'}`);
    return { next, dropped, files };
  };

  if (!args.length) {
    log(`線上版本 ${(await current()).version}`);
    await compare(await homePaths());
    return log('只做比對，沒有上傳或部署。要部署請加 --deploy');
  }

  // PowerShell 預設會擋 npx，要用 npx.cmd。
  const emergency = rollbackTo ? `\n真的要緊急退回，由人執行 npx.cmd wrangler rollback ${rollbackTo}，切換期間可能有短暫 404` : '';
  // 工作資料夾同時是鎖：同一台電腦一次只能有一個部署或退回。
  await mkdir(workDir).catch(error => { throw error.code === 'EEXIST' ? new Error(`另一個部署或退回正在進行。確定沒有的話，刪掉 ${workDir} 再跑${emergency}`) : error; });
  const put = async files => {
    const list = [];
    for (const [path, body] of files) {
      const file = join(workDir, assetKey(path));
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, body);
      list.push({ key: assetKey(path), file });
    }
    await writeFile(join(workDir, 'list.json'), JSON.stringify(list));
    await wrangler(['r2', 'bulk', 'put', ASSET_BUCKET, '--filename', join(workDir, 'list.json'), '--remote']);
  };
  const readR2 = async path => {
    const file = join(workDir, 'readback');
    await wrangler(['r2', 'object', 'get', `${ASSET_BUCKET}/${assetKey(path)}`, '--file', file, '--remote']);
    return readFile(file);
  };
  const checkR2 = async paths => { for (const path of paths) if (!await matchesHash(path, await readR2(path))) throw new Error(`R2 的 ${path} 內容不符`); };
  // 每版一份紀錄，退回時用；和檔案一樣 30 天後過期，過期就不能無縫退回。
  const recordPath = version => `/v/releases/${version}.json`;
  const record = (version, paths, fallback) => put([[recordPath(version), JSON.stringify({ paths, fallback })]]);
  const readRecord = async version => JSON.parse(await readR2(recordPath(version)));

  let switched = false;
  try {
    const live = await current();
    log(`線上版本 ${live.version}`);
    let known, target, targetPaths, execute;

    if (deploying) {
      const livePaths = await homePaths();
      const { next, dropped, files } = await compare(livePaths);
      for (const path of dropped) files.set(path, await readAsset(path));
      await put([...files, [PROBE, 'deploy-check']]);
      await checkR2(dropped);
      // 線上舊版讀得到新檔，切換期間新首頁配到舊節點才不會 404。
      const missing = await problems([...files.keys()]);
      if (missing.length) throw new Error(`線上這版讀不到新舊兩套檔案：${missing.join('、')}`);
      await record(live.version, livePaths, (await get(PROBE)).status === 200);
      if ((await homePaths()).join() !== livePaths.join()) throw new Error('準備期間首頁換了版本');
      [known, targetPaths] = [[...files.keys()], next];
      execute = async () => {
        const output = join(workDir, 'output.ndjson');
        await wrangler(['deploy'], { WRANGLER_OUTPUT_FILE_PATH: output });
        target = (await readFile(output, 'utf8')).trim().split('\n').map(line => JSON.parse(line)).find(entry => entry.type === 'deploy')?.version_id;
        if (!UUID.test(target || '')) throw new Error('wrangler 沒有回報新版本編號');
        await record(target, next, true);
      };
    } else {
      if (live.version === rollbackTo) throw new Error('線上已經是這一版');
      const from = await readRecord(live.version), to = await readRecord(rollbackTo);
      if (!(from.fallback && to.fallback) && from.paths.join() !== to.paths.join()) throw new Error('其中一版沒有備援，檔名又不同，切換時會有 404');
      known = [...new Set([...from.paths, ...to.paths])];
      const files = [];
      for (const path of known) files.push([path, await readAsset(path)]);
      await put([...files, [PROBE, 'deploy-check'], [recordPath(live.version), JSON.stringify(from)], [recordPath(rollbackTo), JSON.stringify(to)]]);
      await checkR2(from.paths.filter(path => !to.paths.includes(path)));
      [target, targetPaths] = [rollbackTo, to.paths];
      execute = () => wrangler(['rollback', rollbackTo, '--yes', '--message', 'deploy-worker rollback']);
    }

    if ((await current()).deployment !== live.deployment) throw new Error('準備期間線上被換成別的部署');
    log(`新舊共 ${known.length} 檔都讀得到，開始切換。要換回來：node scripts/deploy-worker.mjs --rollback ${live.version}`);
    switched = true;
    await execute();

    // 每 5 秒讀一次首頁，新舊兩套都要讀得到；最後 3 輪的首頁要是目標版。
    const bad = new Set();
    let settled = 0;
    for (let round = 1; round <= 12; round++) {
      let home = '', failures;
      try {
        home = (await homePaths()).join();
        failures = await problems(known);
      } catch (error) { failures = [error.message]; }
      failures.forEach(message => bad.add(message));
      settled = home === targetPaths.join() ? settled + 1 : 0;
      log(`${new Date().toISOString()} 第 ${round}/12 輪：${failures.join('、') || `${known.length} 檔都讀得到`}，首頁${settled ? '是目標版' : '還是另一版'}`);
      if (round < 12) await wait(5000);
    }
    if (settled < 3) bad.add('首頁沒有穩定在目標版');
    if (deploying) (await problems([PROBE])).forEach(() => bad.add('新版的 R2 備援沒有作用'));
    // 首頁檔名可能兩版相同，所以要再看平台紀錄：上一筆是開始時的部署，最新一筆是目標版。
    const [previous, latest] = (await deployments()).slice(-2);
    if (previous?.id !== live.deployment || versionOf(latest) !== target) bad.add(`線上最新部署不是這次切換的 ${target}`);
    if (bad.size) throw new Error(`切換後檢查沒過：${[...bad].join('、')}`);
    log(`完成，線上是 ${target}，新舊兩套檔案全程讀得到`);
  } catch (error) {
    if (switched) throw new Error(`${error.message}\n線上可能已經切換。先跑 npx.cmd wrangler deployments list 看實際版本，不要直接重跑`);
    throw new Error(`沒有切換：${error.message}${emergency}`);
  } finally {
    // 刪不掉只警告，不能蓋掉上面的錯誤訊息。
    await remove(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => log(`刪不掉 ${workDir}（${error.code}），下次執行前請手動刪除`));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await deployWorker({ args: process.argv.slice(2), fetchFn: fetch, wrangler: wranglerCli }).catch(error => { console.error(`✗ ${error.message}`); process.exitCode = 1; });
}
