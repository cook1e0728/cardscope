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
const OLD = '11111111-1111-4111-8111-111111111111', NEW = '22222222-2222-4222-8222-222222222222';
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

// 假的正式站：部署後前幾次請求輪流落在新舊節點，之後才全部換版
async function world(t, { liveHasFallback = true, mixed = 60, onPut } = {}) {
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-deploy-test-'));
  t.after(() => rm(outDir, { recursive: true, force: true }));
  const a = release('a'), b = release('b'), store = new Map(), calls = [], logs = [];
  for (const [path, body] of b) { const file = join(outDir, path.slice(1)); await mkdir(dirname(file), { recursive: true }); await writeFile(file, body); }
  const nodes = { [OLD]: node(a, liveHasFallback && store), [NEW]: node(b, store) };
  let from = OLD, to = OLD, requests = 0;
  const wrangler = async args => {
    calls.push(args.slice(0, 3).join(' '));
    const value = flag => args[args.indexOf(flag) + 1];
    if (args[0] === 'deployments') return JSON.stringify({ versions: [{ version_id: to, percentage: 100 }] });
    if (args[1] === 'bulk') { for (const { key, file } of JSON.parse(await readFile(value('--filename'), 'utf8'))) store.set(key, await readFile(file)); onPut?.(store); return ''; }
    if (args[1] === 'object') { await writeFile(value('--file'), store.get(args[3].split('/').slice(1).join('/')) ?? ''); return ''; }
    if (args[0] === 'deploy') { [from, to, requests] = [to, NEW, 0]; return `Current Version ID: ${NEW}`; }
    if (args[0] === 'rollback') { [from, to, requests] = [to, args[1], 0]; return ''; }
    throw new Error(`沒料到的指令 ${args.join(' ')}`);
  };
  const fetchFn = url => { const id = requests++ < mixed && requests % 2 ? from : to; return nodes[id](url.slice(SITE.length)); };
  const run = options => deployWorker({ fetchFn, wrangler, prepare: async () => ({ outDir }), wait: async () => {}, log: line => logs.push(line), ...options });
  return { run, calls, logs, store, a, b };
}

test('部署腳本：新舊兩套先放好、從線上舊版核對過才部署；切換和退回途中都沒有 404', async t => {
  const w = await world(t);
  await w.run({});
  assert.deepEqual(w.calls, ['deployments status --json'], '不加 --deploy 不上傳也不部署');
  await w.run({ mode: 'deploy' });
  assert.ok(w.calls.indexOf('r2 bulk put') < w.calls.indexOf('deploy'));
  assert.deepEqual([...w.store.keys()].sort(), [...storeOf(w.a, w.b).keys()].sort());
  assert.ok(w.logs.some(line => line.includes('首頁是舊版')), '測試要真的經過新舊混雜的階段');
  assert.ok(w.logs.some(line => line.includes(`--rollback ${OLD}`)));
  await w.run({ mode: 'rollback', rollbackTo: OLD });
  assert.equal(w.calls.at(-1), `rollback ${OLD} --yes`);
});

test('部署腳本：線上版本沒有備援、R2 內容不對、沒放成功，都停在部署之前', async t => {
  const first = await world(t, { liveHasFallback: false });
  await assert.rejects(first.run({ mode: 'deploy' }), /沒有部署/);
  const wrongNew = await world(t, { onPut: store => store.set([...storeOf(release('b')).keys()][0], 'x') });
  await assert.rejects(wrongNew.run({ mode: 'deploy' }), /沒有部署/);
  const wrongOld = await world(t, { onPut: store => store.set([...storeOf(release('a')).keys()][0], 'x') });
  await assert.rejects(wrongOld.run({ mode: 'deploy' }), /沒有部署/);
  for (const w of [first, wrongNew, wrongOld]) assert.ok(!w.calls.includes('deploy'));
});

test('部署腳本：退回途中只要有檔讀不到就回報失敗；沒傳 wrangler 就不執行', async t => {
  const w = await world(t, { onPut: store => { if (w.calls.includes('deploy')) store.clear(); } });
  await w.run({ mode: 'deploy' });
  await assert.rejects(w.run({ mode: 'rollback', rollbackTo: OLD }), /切換後檢查沒過.*404/);
  await assert.rejects(w.run({ mode: 'deploy', wrangler: undefined }), /要明確傳入/);
});
