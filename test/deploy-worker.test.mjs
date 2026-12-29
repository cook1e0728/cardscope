import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createWorkerHandler } from '../worker/index.mjs';
import { prepareWorkerAssets } from '../scripts/prepare-worker-assets.mjs';
import { deployWorker } from '../scripts/deploy-worker.mjs';
import { versionedPaths } from '../providers/versioned-assets.mjs';

const SITE = 'https://cardseektcg.com';
const OLD = '11111111-1111-4111-8111-111111111111', NEW = '22222222-2222-4222-8222-222222222222', THIRD = '33333333-3333-4333-8333-333333333333';
const named = (name, ext, body) => [`/v/${name}.${createHash('sha256').update(body).digest('hex').slice(0, 10)}.${ext}`, body];
// 一版網站：CSS、JS 和日文字典都換了內容，shared 那支沒變
const release = label => {
  const files = new Map([named('look', 'css', `body{--v:"${label}"}`), named('app', 'js', `window.v="${label}"`), named('locales/ja', 'json', `{"v":"${label}"}`), named('shared', 'js', 'window.s=1')]);
  const [css, js, ja, shared] = files.keys();
  files.set('/index.html', `<!doctype html><html data-locales='{"ja":"${ja}"}' lang="zh-Hant"><link href="${css}"><script src="${js}"></script><script src="${shared}"></script></html>`);
  return files;
};
const bucketOf = store => ({ async get(key) { const body = store.get(key); return body === undefined ? null : { arrayBuffer: async () => new Uint8Array(Buffer.from(body)).buffer }; } });
// 一個節點：先由該版的 Static Assets 回，沒有才進 Worker（和正式站的路由相同）
const node = (files, store) => {
  const assets = { async fetch(request) { const body = files.get(new URL(request.url).pathname); return body === undefined ? new Response('', { status: 404 }) : new Response(body); } };
  const worker = createWorkerHandler({ edgeCache: null, fetchFn: async () => new Response('[]') });
  return async (path, init) => {
    const { pathname } = new URL(path, SITE);
    if (pathname !== '/' && files.has(pathname)) return new Response(files.get(pathname));
    return worker.fetch(new Request(new URL(path, SITE), init), { ASSETS: assets, ...(store && { CARD_IMAGES: bucketOf(store) }) }, { waitUntil() {} });
  };
};
const storeOf = (...releases) => new Map(releases.flatMap(files => [...files].filter(([path]) => path !== '/index.html').map(([path, body]) => [path.slice(1), body])));

test('切換與退回時，新舊首頁配到另一版的節點，樣式、程式、字典都讀得到', async () => {
  const a = release('a'), b = release('b'), store = storeOf(a, b);
  for (const [label, page, assets] of [['新首頁、舊節點', b, a], ['舊首頁、新節點', a, b]]) {
    const html = await (await node(page, store)('/')).text();
    const paths = versionedPaths(html);
    assert.equal(paths.length, 4);
    for (const path of paths) {
      const res = await node(assets, store)(path);
      assert.equal(res.status, 200, `${label} ${path}`);
      assert.equal(await res.text(), page.get(path));
    }
  }
  const [css] = [...b.keys()], res = await node(a, store)(css);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.match(res.headers.get('content-type'), /^text\/css/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const head = await node(a, store)(css, { method: 'HEAD' });
  assert.deepEqual([head.status, await head.text()], [200, '']);
});

test('內容和檔名雜湊不符、沒有這個檔、R2 壞掉：一律 404 且不快取，不拿別版頂替', async () => {
  const a = release('a'), b = release('b'), [css, js] = [...b.keys()], store = storeOf(a, b);
  store.set(css.slice(1), a.get([...a.keys()][0]));
  store.delete(js.slice(1));
  for (const path of [css, js]) {
    const res = await node(a, store)(path);
    assert.deepEqual([res.status, res.headers.get('cache-control')], [404, 'no-store'], path);
  }
  const broken = createWorkerHandler({ edgeCache: null });
  const res = await broken.fetch(new Request(SITE + css), { CARD_IMAGES: { async get() { throw new Error('r2 down'); } } }, { waitUntil() {} });
  assert.deepEqual([res.status, res.headers.get('cache-control')], [404, 'no-store']);
  // 同一個 bucket 裡的卡圖不能從 /v/ 讀出來
  store.set('img/x.png', 'x');
  assert.equal((await node(a, store)('/v/../img/x.png')).status, 404);
  assert.equal((await node(a, store)('/v/img/x.png')).status, 404);
});

test('建置出來的首頁：清單含全部 JS、CSS 和五語字典，和 /v/ 資料夾一致', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-paths-'));
  try {
    const { versioned } = await prepareWorkerAssets({ outDir });
    const paths = versionedPaths(await readFile(join(outDir, 'index.html'), 'utf8'));
    assert.deepEqual(paths.filter(path => !path.startsWith('/v/locales/')), versioned.map(v => v.to).sort());
    assert.deepEqual(paths.filter(path => path.startsWith('/v/locales/')).map(path => path.slice(11).split('.')[0]).sort(), ['en', 'ja', 'ko', 'zh-CN', 'zh-TW']);
    for (const path of paths) await readFile(join(outDir, path.slice(1)));
  } finally { await rm(outDir, { recursive: true, force: true }); }
});

// 假的正式站：切換後前幾次請求輪流落在新舊節點，之後才全部換版。wrangler 和 R2 都是假的。
async function world(t, { liveHasFallback = true, newHasFallback = true, same = false, mixed = 60, onCall = () => {} } = {}) {
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-deploy-test-')), workDir = join(outDir, 'lock');
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const a = release(same ? 'b' : 'a'), b = release('b'), c = release('c'), store = new Map(), calls = [], logs = [];
  for (const [path, body] of b) { const file = join(outDir, path.slice(1)); await mkdir(dirname(file), { recursive: true }); await writeFile(file, body); }
  const w = { a, b, c, store, calls, logs, workDir, requests: 0, ignoreSwitch: false, homeStatus: 200, fetches: 0 };
  const nodes = { [OLD]: node(a, liveHasFallback && store), [NEW]: node(b, newHasFallback && store), [THIRD]: node(c, store) };
  const history = [{ id: 'd0', versions: [{ version_id: OLD, percentage: 100 }] }];
  let from = OLD, to = OLD;
  w.live = () => to;
  w.switchTo = id => { [from, to, w.requests] = [to, id, 0]; history.push({ id: `d${history.length}`, versions: [{ version_id: id, percentage: 100 }] }); };
  w.split = () => { history.at(-1).versions = [{ version_id: OLD, percentage: 90 }, { version_id: NEW, percentage: 10 }]; };
  const wrangler = async (args, env = {}) => {
    calls.push(args.slice(0, 2).join(' '));
    const value = flag => args[args.indexOf(flag) + 1];
    let out = '';
    if (args[0] === 'deployments') out = JSON.stringify(args[1] === 'list' ? history : history.at(-1));
    else if (args[1] === 'bulk') for (const { key, file } of JSON.parse(await readFile(value('--filename'), 'utf8'))) store.set(key, await readFile(file));
    else if (args[1] === 'object') { const body = store.get(args[3].split('/').slice(1).join('/')); if (body === undefined) throw new Error('The specified key does not exist.'); await writeFile(value('--file'), body); }
    else if (args[0] === 'deploy') { if (!w.ignoreSwitch) w.switchTo(NEW); if (env.WRANGLER_OUTPUT_FILE_PATH) await writeFile(env.WRANGLER_OUTPUT_FILE_PATH, `{"type":"wrangler-session"}\n{"type":"deploy","version_id":"${NEW}"}\n`); }
    else if (args[0] === 'rollback') { if (!w.ignoreSwitch) w.switchTo(args[1]); }
    else throw new Error(`沒料到的指令 ${args.join(' ')}`);
    await onCall(args, w);
    return out;
  };
  const fetchFn = async url => {
    w.fetches++;
    const path = url.slice(SITE.length), id = w.requests++ < mixed && w.requests % 2 ? from : to;
    return path.startsWith('/?') && w.homeStatus !== 200 ? new Response('', { status: w.homeStatus }) : nodes[id](path);
  };
  w.run = (args, options) => deployWorker({ args, fetchFn, wrangler, workDir, prepare: async () => ({ outDir }), wait: async () => {}, log: line => logs.push(line), ...options });
  return w;
}
const switched = w => w.calls.some(call => call === 'deploy' || call.startsWith('rollback'));

test('部署腳本：不加參數只讀；新舊兩套核對過才部署，切換和退回途中沒有 404，最後確認線上就是目標版', async t => {
  const w = await world(t);
  await w.run([]);
  assert.deepEqual(w.calls, ['deployments list'], '不加 --deploy 不上傳也不部署');
  await w.run(['--deploy']);
  assert.ok(w.calls.indexOf('r2 bulk') < w.calls.indexOf('deploy'));
  for (const key of storeOf(w.a, w.b).keys()) assert.ok(w.store.has(key), key);
  assert.ok(w.logs.some(line => line.includes('首頁還是另一版')), '測試要真的經過新舊混雜的階段');
  assert.ok(w.logs.some(line => line.includes(`--rollback ${OLD}`)));
  await w.run(['--rollback', OLD]);
  assert.equal(w.live(), OLD);
});

test('部署腳本：參數不認得就停，連讀取都不做', async t => {
  const w = await world(t);
  for (const args of [['--deploy', '--dry-run'], ['--deploy', '--rollback', OLD], ['--dry-run'], ['deploy'], [''], ['--rollback'], ['--rollback', '-'.repeat(36)], ['--rollback', 'a'.repeat(36)], ['--rollback', OLD, '--deploy']]) {
    await assert.rejects(w.run(args), /用法/, args.join(' '));
  }
  await assert.rejects(w.run(['--deploy'], { wrangler: undefined }), /要明確傳入/);
  assert.deepEqual([w.calls, w.fetches], [[], 0]);
});

test('部署腳本：線上沒有備援、R2 內容不對、線上不是單一版本、已有別的部署在跑，都停在部署之前', async t => {
  const poison = label => ({ onCall: (args, { store }) => { if (args[1] === 'bulk') store.set([...storeOf(release(label)).keys()][0], 'x'); } });
  for (const options of [{ liveHasFallback: false }, poison('a'), poison('b')]) {
    const w = await world(t, options);
    await assert.rejects(w.run(['--deploy']), /沒有切換/);
    assert.ok(!switched(w));
  }
  const split = await world(t);
  split.split();
  await assert.rejects(split.run(['--deploy']), /單一版本/);
  assert.ok(!switched(split));
  const locked = await world(t);
  await mkdir(locked.workDir);
  await assert.rejects(locked.run(['--deploy']), /另一個部署/);
  await assert.rejects(locked.run(['--rollback', OLD]), new RegExp(`另一個部署[\\s\\S]*npx\\.cmd wrangler rollback ${OLD}`));
  assert.ok(!switched(locked));
  await locked.run([]);
});

test('部署腳本：準備期間或部署當下線上被別人換版，不會報成功', async t => {
  const during = await world(t, { onCall: (args, w) => { if (args[1] === 'bulk' && w.live() === OLD) w.switchTo(THIRD); } });
  await assert.rejects(during.run(['--deploy']), /沒有切換/);
  assert.ok(!switched(during));
  assert.equal(during.live(), THIRD);
  // 同一份檔案重新部署成別的版本：首頁清單一樣，也要擋
  const same = await world(t, { onCall: (args, w) => { if (args[1] === 'bulk' && !w.once) { w.once = true; w.switchTo(OLD); } } });
  await assert.rejects(same.run(['--deploy']), /沒有切換/);
  const after = await world(t, { onCall: (args, w) => { if (args[0] === 'deploy') w.switchTo(OLD); } });
  await assert.rejects(after.run(['--deploy']), /檢查沒過/);
});

test('部署腳本：指令說成功但線上沒換，部署和退回都報失敗', async t => {
  const w = await world(t);
  w.ignoreSwitch = true;
  await assert.rejects(w.run(['--deploy']), /檢查沒過/);
  w.ignoreSwitch = false;
  await w.run(['--deploy']);
  w.ignoreSwitch = true;
  await assert.rejects(w.run(['--rollback', OLD]), /檢查沒過/);
  assert.equal(w.live(), NEW);
});

test('部署腳本：第一次啟用備援（檔名相同、舊版沒有備援）可以上也可以退；沒真的切換或新版備援沒作用會報失敗', async t => {
  const w = await world(t, { liveHasFallback: false, same: true });
  w.ignoreSwitch = true;
  await assert.rejects(w.run(['--deploy']), /檢查沒過/);
  w.ignoreSwitch = false;
  await w.run(['--deploy']);
  await w.run(['--rollback', OLD]);
  assert.equal(w.live(), OLD);
  const broken = await world(t, { liveHasFallback: false, newHasFallback: false, same: true });
  await assert.rejects(broken.run(['--deploy']), /備援沒有作用/);
});

test('部署腳本：退回目標沒有紀錄、檔案過期、補放失敗，都不退回，並說明緊急做法', async t => {
  const breaks = [
    w => w.store.delete(`v/releases/${OLD}.json`),
    w => w.store.delete([...storeOf(w.a).keys()][0]),
    w => { w.failPut = true; }
  ];
  for (const damage of breaks) {
    const w = await world(t, { onCall: (args, world) => { if (args[1] === 'bulk' && world.failPut) throw new Error('上傳中斷'); } });
    await w.run(['--deploy']);
    damage(w);
    await assert.rejects(w.run(['--rollback', OLD]), new RegExp(`沒有切換[\\s\\S]*npx\\.cmd wrangler rollback ${OLD}`));
    assert.ok(!w.calls.includes(`rollback ${OLD}`));
    assert.equal(w.live(), NEW);
  }
});

test('部署腳本：收尾刪不掉工作資料夾只警告，原本的錯誤和緊急指令還在，成功也照樣算成功', async t => {
  const w = await world(t), remove = async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); };
  await assert.rejects(w.run(['--rollback', NEW], { remove }), new RegExp(`沒有切換[\\s\\S]*npx\\.cmd wrangler rollback ${NEW}`));
  assert.ok(w.logs.some(line => line.includes(w.workDir) && line.includes('EBUSY')));
  await rm(w.workDir, { recursive: true });
  w.ignoreSwitch = true;
  await assert.rejects(w.run(['--deploy'], { remove }), /可能已經切換[\s\S]*npx\.cmd wrangler deployments list/);
  await rm(w.workDir, { recursive: true });
  w.ignoreSwitch = false;
  await w.run(['--deploy'], { remove });
  assert.equal(w.live(), NEW);
});

test('部署腳本：退回靠紀錄核對，首頁壞掉也能退；退回後目標首頁不正常就報失敗', async t => {
  const w = await world(t, { onCall: (args, world) => { if (args[0] === 'rollback') world.homeStatus = world.after; } });
  await w.run(['--deploy']);
  Object.assign(w, { homeStatus: 500, after: 200 });
  await w.run(['--rollback', OLD]);
  assert.equal(w.live(), OLD);
  Object.assign(w, { after: 500 });
  await assert.rejects(w.run(['--rollback', NEW]), /檢查沒過/);
});

test('部署腳本：退到沒有備援的版本，只有檔名完全相同才可以', async t => {
  const w = await world(t);
  await w.run(['--deploy']);
  const key = `v/releases/${OLD}.json`, record = JSON.parse(w.store.get(key));
  w.store.set(key, JSON.stringify({ ...record, fallback: false }));
  await assert.rejects(w.run(['--rollback', OLD]), /沒有切換/);
  assert.equal(w.live(), NEW);
});

test('/v/ 備援限流：超過就不再讀 R2；不合格式的路徑一次都不讀；一般載入不受影響', async () => {
  const b = release('b'), store = storeOf(b), [css] = [...b.keys()];
  let reads = 0;
  const bucket = { get: key => { reads++; return bucketOf(store).get(key); } };
  const worker = createWorkerHandler({ edgeCache: null });
  const get = (path, ip, env = {}, method = 'GET') => worker.fetch(new Request(SITE + path, { method, headers: { 'cf-connecting-ip': ip } }), { CARD_IMAGES: bucket, ...env }, { waitUntil() {} });
  for (const path of ['/v/x.js', '/v/look.0deff9979e.png', '/v/a/look.0deff9979e.css', `/v/releases/${OLD}.json`, '/v/look.0DEFF9979E.css']) assert.equal((await get(path, '1.1.1.1')).status, 404, path);
  assert.equal((await get(css, '1.1.1.1', {}, 'POST')).status, 404);
  assert.equal(reads, 0);
  const few = { ASSET_RATE_LIMIT_PER_MINUTE: '2' };
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await get(css, '2.2.2.2', few, i % 2 ? 'HEAD' : 'GET')).status);
  assert.deepEqual([statuses, reads], [[200, 200, 429, 429], 2]);
  const limited = await get(css, '2.2.2.2', few);
  assert.deepEqual([limited.headers.get('cache-control'), limited.headers.get('retry-after')], ['no-store', '60']);
  assert.equal((await get(css, '3.3.3.3', few)).status, 200, '別的來源不受影響');
  // 同一個來源一分鐘內 30 次完整載入（每次 31 檔全部走備援）都不能被擋
  for (let i = 0; i < 30 * 31; i++) assert.equal((await get(css, '4.4.4.4')).status, 200);
});
