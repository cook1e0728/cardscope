import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

import {
  API_CSP,
  NOT_FOUND_HTML,
  PUBLIC_STATIC,
  REVALIDATE_EXTENSIONS,
  SECURITY_HEADERS,
  buildPageCsp,
  computeInlineScriptSources,
  isPublicStaticPath,
  seoRequestTarget
} from '../providers/http-security.mjs';
import { prepareWorkerAssets } from '../scripts/prepare-worker-assets.mjs';
import {
  DEFAULT_MIGRATED_APIS,
  DEFAULT_ORIGIN_URL,
  createWorkerHandler,
  matchMigratedApi,
  resolveMigratedApis,
  resolveOriginUrl,
  shouldProxyToOrigin
} from '../worker/index.mjs';

import { importTestServer } from './helpers/test-server.mjs';

const ROOT = new URL('..', import.meta.url);

async function withOriginServer(name, env, run) {
  const started = await importTestServer(`worker-parity-${name}`, {
    env: {
      SUPABASE_URL: undefined,
      SUPABASE_SERVICE_KEY: undefined,
      CANONICAL_REDIRECT: undefined,
      PUBLIC_BASE_URL: 'https://cardseektcg.com',
      ...env,
    },
  });
  try {
    return await run(started.baseUrl);
  } finally {
    await started.stop();
  }
}

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.webmanifest': 'application/manifest+json'
};

function createLocalAssetsBinding(dir) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      const rel = url.pathname.replace(/^\/+/, '');
      const fullPath = join(dir, rel);
      if (!existsSync(fullPath)) return new Response('Not found', { status: 404 });
      const data = await readFile(fullPath);
      const ext = extname(fullPath).toLowerCase();
      return new Response(request.method === 'HEAD' ? null : data, {
        status: 200,
        headers: { 'Content-Type': MIME_BY_EXT[ext] || 'application/octet-stream' }
      });
    }
  };
}

test('prepareWorkerAssets copies only PUBLIC_STATIC allowlist, blocks secrets/server files, and generates valid _headers', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-worker-assets-'));
  try {
    const result = await prepareWorkerAssets({ outDir });
    assert.ok(result.copied.includes('/index.html'));
    assert.ok(result.copied.includes('/look-v2.css'));
    assert.ok(result.copied.includes('/sw.js'));
    assert.ok(result.copied.includes('/manifest.webmanifest'));
    assert.ok(result.copied.includes('/data/game-taxonomy.json'));
    assert.ok(result.copied.includes('/data/rarity-rankings.json'));
    assert.ok(result.copied.some(p => p.startsWith('/assets/brand/web/')));
    const servedIndex = await readFile(join(outDir, 'index.html'), 'utf8');
    const localeMap = JSON.parse(servedIndex.match(/data-locales='([^']+)'/)[1]);
    assert.match(localeMap.ja, /^\/v\/locales\/ja\.[0-9a-f]{10}\.json$/);
    assert.deepEqual(JSON.parse(await readFile(join(outDir, localeMap.ja.slice(1)), 'utf8')), JSON.parse(await readFile(new URL('../locales/ja.json', import.meta.url), 'utf8')));

    for (const forbidden of [
      'server.mjs',
      'wrangler.toml',
      'package.json',
      'TASK.md',
      'providers',
      'docs',
      'scripts',
      'supabase',
      'test',
      'data/catalog.json',
      'data/source-registry.json',
      'assets/brand/voice'
    ]) {
      assert.equal(existsSync(join(outDir, forbidden)), false, `must not copy ${forbidden}`);
    }

    const headersText = await readFile(join(outDir, '_headers'), 'utf8');
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      assert.ok(headersText.includes(`  ${name}: ${value}`), `missing ${name}`);
    }
    assert.ok(headersText.includes(`  Content-Security-Policy: ${result.pageCsp}`));
    assert.ok(headersText.includes('\n/index.html\n  Cache-Control: no-cache\n'));
    assert.ok(headersText.includes('\n/look-v2.css\n  Cache-Control: no-cache\n'));
    assert.ok(headersText.includes('\n/manifest.webmanifest\n  Cache-Control: no-cache\n'));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('prepareWorkerAssets never copies .env* or non-allowlisted files from a synthetic repo', async () => {
  const fakeRepo = await mkdtemp(join(tmpdir(), 'cardseek-fake-repo-'));
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-fake-out-'));
  try {
    await writeFile(join(fakeRepo, 'index.html'), '<!doctype html><script>console.log(1)</script>');
    await writeFile(join(fakeRepo, 'app.js'), 'console.log(1);');
    await writeFile(join(fakeRepo, 'server.mjs'), 'console.log("secret");');
    await writeFile(join(fakeRepo, '.env'), 'SECRET=1');
    await writeFile(join(fakeRepo, '.env.local'), 'SECRET=2');
    await mkdir(join(fakeRepo, 'providers'), { recursive: true });
    await writeFile(join(fakeRepo, 'providers', 'secret.mjs'), 'export default 1;');
    await mkdir(join(fakeRepo, 'data'), { recursive: true });
    await writeFile(join(fakeRepo, 'data', 'game-taxonomy.json'), '{}');
    await writeFile(join(fakeRepo, 'data', 'catalog.json'), '{}');

    const result = await prepareWorkerAssets({ rootDir: fakeRepo, outDir });
    assert.deepEqual(result.copied, ['/app.js', '/data/game-taxonomy.json', '/index.html']);
    for (const denied of ['.env', '.env.local', 'server.mjs', 'providers', 'data/catalog.json']) {
      assert.equal(existsSync(join(outDir, denied)), false, `synthetic ${denied} must not be copied`);
    }
  } finally {
    await rm(fakeRepo, { recursive: true, force: true });
    await rm(outDir, { recursive: true, force: true });
  }
});

test('worker blocks private/non-allowlisted paths without ever touching ASSETS, and returns 400 on malformed URLs', async () => {
  let assetCalls = 0;
  const handler = createWorkerHandler({
    fetchFn: async () => {
      throw new Error('origin should not be called');
    }
  });
  const env = {
    ASSETS: {
      async fetch(req) {
        assetCalls++;
        const url = new URL(req.url);
        if (url.pathname === '/index.html') {
          return new Response('<!doctype html><title>好卡在 CardSeek</title><script>console.log(1)</script>', {
            status: 200,
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          });
        }
        return new Response('LEAKED', { status: 200 });
      }
    }
  };

  // 暖一次讀取 index.html
  await handler.fetch(new Request('https://cardseektcg.com/'), env);
  const callsAfterWarmup = assetCalls;

  for (const path of [
    '/server.mjs',
    '/providers/seo.mjs',
    '/docs/PRODUCT_PLAN.md',
    '/.env',
    '/.env.local',
    '/package.json',
    '/wrangler.toml',
    '/data/catalog.json',
    '/data/source-registry.json',
    '/assets/../../server.mjs',
    '/assets/%2e%2e/server.mjs',
    '/_headers',
    '/.git/config'
  ]) {
    const res = await handler.fetch(new Request(`https://cardseektcg.com${path}`), env);
    assert.equal(res.status, 404, path);
    assert.equal(res.headers.get('cache-control'), 'no-store', path);
    const body = await res.text();
    assert.ok(body.includes('找不到這個頁面'), path);
    assert.equal(body.includes('LEAKED'), false, path);
  }
  assert.equal(assetCalls, callsAfterWarmup, 'blocked paths must never invoke ASSETS.fetch');

  const badPct = await handler.fetch(new Request('https://cardseektcg.com/%E0%A4%A'), env);
  assert.equal(badPct.status, 400);
  assert.deepEqual(await badPct.json(), { error: '網址格式錯誤' });

  const postStatic = await handler.fetch(new Request('https://cardseektcg.com/look-v2.css', { method: 'POST' }), env);
  assert.equal(postStatic.status, 405);
  assert.equal(postStatic.headers.get('allow'), 'GET, HEAD');
});

test('worker security headers, inline script SHA-256 hashes, and CSP match server.mjs 100%', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-worker-parity-'));
  try {
    await prepareWorkerAssets({ outDir });
    const indexHtml = await readFile(new URL('index.html', ROOT), 'utf8');
    const webHashes = await computeInlineScriptSources(indexHtml);
    assert.equal(webHashes.length >= 3, true);
    assert.equal(buildPageCsp(webHashes).includes("'unsafe-inline' '"), false);

    // 確認 Web Crypto 與 Node createHash 完全等價
    const nodeFirst = `'sha256-${createHash('sha256').update(indexHtml.match(/<script(?![^>]*\s(?:src|type)=)[^>]*>([\s\S]*?)<\/script>/)[1]).digest('base64')}'`;
    assert.equal(webHashes[0], nodeFirst);

    await withOriginServer('headers', {}, async originUrl => {
      const handler = createWorkerHandler();
      const env = {
        ORIGIN_URL: originUrl,
        PUBLIC_BASE_URL: 'https://cardseektcg.com',
        ASSETS: createLocalAssetsBinding(outDir)
      };

      const checkHeaders = [
        'x-content-type-options',
        'referrer-policy',
        'x-frame-options',
        'strict-transport-security',
        'permissions-policy',
        'cross-origin-opener-policy',
        'content-security-policy'
      ];

      for (const path of [
        '/',
        '/?game=pokemon',
        '/?view=about',
        '/?view=collection',
        '/index.html',
        '/look-v2.css',
        '/robots.txt',
        '/.well-known/security.txt',
        '/nonexistent',
        '/api/providers',
        '/api/nonexistent'
      ]) {
        const originRes = await fetch(`${originUrl}${path}`, { redirect: 'manual' });
        const workerRes = await handler.fetch(new Request(`https://cardseektcg.com${path}`), env);
        assert.equal(workerRes.status, originRes.status, `status mismatch on ${path}`);
        for (const h of checkHeaders) {
          assert.equal(workerRes.headers.get(h), originRes.headers.get(h), `${path} header ${h} mismatch`);
        }
        assert.match(String(workerRes.headers.get('vary') || ''), /\bAccept-Encoding\b/i, path);
        assert.equal(
          workerRes.headers.get('content-security-policy') === API_CSP,
          path.startsWith('/api/'),
          `API CSP rule on ${path}`
        );
        await originRes.arrayBuffer();
        await workerRes.arrayBuffer();
      }
    });
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('worker serves static SEO pages, ETag 304, HEAD, robots.txt, security.txt and www redirect without calling origin', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'cardseek-worker-seo-'));
  let originCalls = 0;
  try {
    await prepareWorkerAssets({ outDir });
    const handler = createWorkerHandler({
      fetchFn: async () => {
        originCalls++;
        throw new Error('origin must not be called for static routes');
      },
      now: () => Date.UTC(2026, 10, 23, 0, 0, 0)
    });
    const env = {
      PUBLIC_BASE_URL: 'https://cardseektcg.com',
      SUPABASE2_URL: 'https://ip2.example.test',
      SUPABASE2_SERVICE_KEY: 'k2',
      ASSETS: createLocalAssetsBinding(outDir)
    };

    const www = await handler.fetch(new Request('https://www.cardseektcg.com/?game=pokemon'), env);
    assert.equal(www.status, 301);
    assert.equal(www.headers.get('location'), 'https://cardseektcg.com/?game=pokemon');
    assert.equal(www.headers.get('cache-control'), 'public, max-age=86400');

    const plain = await handler.fetch(new Request('http://cardseektcg.com/?game=onepiece&card=x'), env);
    assert.equal(plain.status, 301, '明文 http 轉 https');
    assert.equal(plain.headers.get('location'), 'https://cardseektcg.com/?game=onepiece&card=x');

    const home = await handler.fetch(new Request('https://cardseektcg.com/'), env);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get('cache-control'), 'no-cache');
    const etag = home.headers.get('etag');
    assert.match(etag, /^"[0-9a-f]{40}"$/);
    assert.match(await home.text(), /<link rel="canonical" href="https:\/\/cardseektcg\.com\/">/);

    for (const inm of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const notMod = await handler.fetch(new Request('https://cardseektcg.com/', { headers: { 'if-none-match': inm } }), env);
      assert.equal(notMod.status, 304);
      assert.equal(notMod.headers.get('etag'), etag);
      assert.equal(await notMod.text(), '');
    }

    const headHome = await handler.fetch(new Request('https://cardseektcg.com/?game=pokemon', { method: 'HEAD' }), env);
    assert.equal(headHome.status, 200);
    assert.equal(await headHome.text(), '');

    const pokemon = await handler.fetch(new Request('https://cardseektcg.com/?game=pokemon'), env);
    assert.match(await pokemon.text(), /<title>寶可夢卡牌圖鑑｜好卡在 CardSeek<\/title>/);

    const ua = await handler.fetch(new Request('https://cardseektcg.com/?game=union-arena'), env);
    const uaBody = await ua.text();
    assert.match(uaBody, /<title>UNION ARENA 卡牌圖鑑｜好卡在 CardSeek<\/title>/);
    assert.match(uaBody, /<link rel="canonical" href="https:\/\/cardseektcg\.com\/\?game=union-arena">/);

    const onepieceAll = await handler.fetch(new Request('https://cardseektcg.com/?game=onepiece&view=all'), env);
    assert.equal(onepieceAll.status, 200);
    const onepieceAllBody = await onepieceAll.text();
    assert.match(onepieceAllBody, /<title>航海王卡牌圖鑑｜好卡在 CardSeek<\/title>/);
    assert.match(onepieceAllBody, /<link rel="canonical" href="https:\/\/cardseektcg\.com\/\?game=onepiece">/);
    assert.match(onepieceAllBody, /<meta property="og:title" content="航海王卡牌圖鑑｜好卡在 CardSeek">/);

    const bogusAll = await handler.fetch(new Request('https://cardseektcg.com/?game=bogus&view=all'), env);
    assert.equal(bogusAll.status, 200);
    assert.match(await bogusAll.text(), /<link rel="canonical" href="https:\/\/cardseektcg\.com\/">/);

    const collection = await handler.fetch(new Request('https://cardseektcg.com/?view=collection'), env);
    assert.match(await collection.text(), /<meta name="robots" content="noindex">/);

    const otherView = await handler.fetch(new Request('https://cardseektcg.com/?view=other'), env);
    assert.match(await otherView.text(), /<meta name="robots" content="noindex,follow">/);

    const robots = await handler.fetch(new Request('https://cardseektcg.com/robots.txt'), env);
    assert.equal(robots.status, 200);
    assert.match(await robots.text(), /Sitemap: https:\/\/cardseektcg\.com\/sitemap\.xml/);

    const secTxt = await handler.fetch(new Request('https://cardseektcg.com/.well-known/security.txt'), env);
    assert.equal(secTxt.status, 200);
    const secBody = await secTxt.text();
    assert.match(secBody, /Contact: mailto:contact@cardseektcg\.com/);
    assert.match(secBody, /Canonical: https:\/\/cardseektcg\.com\/\.well-known\/security\.txt/);

    const badSeoId = await handler.fetch(new Request(`https://cardseektcg.com/?card=${encodeURIComponent('bad id;drop')}`), env);
    assert.equal(badSeoId.status, 200);
    assert.equal(originCalls, 0, 'invalid SEO ID must not call origin');
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('worker proxies remaining /api/admin/* and rolled-back routes to origin with x-client-ip and ORIGIN_VERIFY_SECRET', async () => {
  assert.equal(resolveOriginUrl(undefined), DEFAULT_ORIGIN_URL);
  assert.equal(resolveOriginUrl({ ORIGIN_URL: 'https://origin.example.test/ignored/path' }), 'https://origin.example.test');
  assert.equal(resolveOriginUrl({ ORIGIN_URL: 'javascript:alert(1)' }), DEFAULT_ORIGIN_URL);

  assert.equal(DEFAULT_MIGRATED_APIS.length, 42);
  assert.equal(matchMigratedApi(new URL('https://x/api/search?q=a'), 'GET'), 'search');
  assert.equal(matchMigratedApi(new URL('https://x/api/cards/c1/price-history'), 'GET'), 'card-price-history');
  assert.equal(matchMigratedApi(new URL('https://x/api/cards/c1/market'), 'GET'), 'card-market');
  assert.equal(matchMigratedApi(new URL('https://x/api/cards/c1/related'), 'GET'), 'card-related');
  assert.equal(matchMigratedApi(new URL('https://x/api/cards/c1'), 'GET'), 'card-detail');
  assert.equal(matchMigratedApi(new URL('https://x/api/auth/config'), 'GET'), 'auth-config');
  assert.equal(matchMigratedApi(new URL('https://x/api/auth/exchange'), 'POST'), 'auth-exchange');
  assert.equal(matchMigratedApi(new URL('https://x/api/auth/refresh'), 'POST'), 'auth-refresh');
  assert.equal(matchMigratedApi(new URL('https://x/api/auth/logout'), 'POST'), 'auth-logout');
  assert.equal(matchMigratedApi(new URL('https://x/api/sync/pull'), 'POST'), 'sync-pull');
  assert.equal(matchMigratedApi(new URL('https://x/api/sync/push'), 'POST'), 'sync-push');
  assert.equal(matchMigratedApi(new URL('https://x/api/sync/delete'), 'POST'), 'sync-delete');
  assert.equal(matchMigratedApi(new URL('https://x/api/pack-prizes'), 'GET'), 'pack-prizes');
  assert.equal(matchMigratedApi(new URL('https://x/api/series-hits'), 'GET'), 'series-hits');
  assert.equal(matchMigratedApi(new URL('https://x/api/catalog/coverage'), 'GET'), 'catalog-coverage');
  assert.equal(matchMigratedApi(new URL('https://x/api/catalog/image-status'), 'GET'), 'catalog-image-status');
  assert.equal(matchMigratedApi(new URL('https://x/api/graded-prices'), 'GET'), 'graded-prices');
  assert.equal(matchMigratedApi(new URL('https://x/api/ebay-listings'), 'GET'), 'ebay-listings');
  assert.equal(matchMigratedApi(new URL('https://x/api/shop-listings'), 'GET'), 'shop-listings');
  assert.equal(matchMigratedApi(new URL('https://x/api/admin/catalog/health'), 'GET'), null, '/api/admin/* 保留代理');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/search?q=a'), 'GET'), null, '第 2 步預設由 Worker 直接處理');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/search?q=a'), 'GET', { MIGRATED_API: '-search' }), 'api', '單支切回代理');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/search?q=a'), 'GET', { MIGRATED_API: 'none' }), 'api');
  assert.equal(resolveMigratedApis({ MIGRATED_API: '-cards,-/api/search' }).has('cards'), false);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/pack-prizes'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/pack-prizes'), 'GET', { MIGRATED_API: '-pack-prizes' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/sync/push'), 'POST'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/sync/push'), 'POST', { MIGRATED_API: '-sync-push' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/sync/push'), 'POST', { MIGRATED_API: '-sync' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/auth/exchange'), 'POST', { MIGRATED_API: '-auth' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/graded-prices'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/graded-prices'), 'GET', { MIGRATED_API: '-graded-prices' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/ebay-listings'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/ebay-listings'), 'GET', { MIGRATED_API: '-ebay-listings' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/shop-listings'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/shop-listings'), 'GET', { MIGRATED_API: '-shop-listings' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/cards/c1/price-history'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/cards/c1/price-history'), 'GET', { MIGRATED_API: '-card-price-history' }), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/api/admin/catalog/health'), 'GET'), 'api');
  assert.equal(shouldProxyToOrigin(new URL('https://x/sitemap.xml'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/sitemap.xml'), 'GET', { MIGRATED_API: '-sitemaps' }), 'sitemap');
  assert.equal(shouldProxyToOrigin(new URL('https://x/sitemaps/cards-1.xml'), 'HEAD'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/sitemaps/cards-1.xml'), 'HEAD', { MIGRATED_API: '-sitemap' }), 'sitemap');
  assert.equal(shouldProxyToOrigin(new URL('https://x/sitemaps/../server.mjs'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/?card=pokemon-a'), 'GET'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/?card=pokemon-a'), 'GET', { MIGRATED_API: '-seo-db' }), 'seo-db');
  assert.equal(shouldProxyToOrigin(new URL('https://x/?series=pokemon-s1'), 'HEAD'), null);
  assert.equal(shouldProxyToOrigin(new URL('https://x/?series=pokemon-s1'), 'HEAD', { MIGRATED_API: '-seo' }), 'seo-db');
  assert.equal(shouldProxyToOrigin(new URL('https://x/?game=pokemon'), 'GET'), null);
  assert.equal(seoRequestTarget(new URL('https://x/?card=pokemon-a'))?.kind, 'card');

  const seen = [];
  const handler = createWorkerHandler({
    fetchFn: async (target, init) => {
      const headers = new Headers(init.headers);
      let bodyText = '';
      if (init.body) {
        bodyText = await new Response(init.body).text();
      }
      seen.push({ target, method: init.method, redirect: init.redirect, headers, bodyText });
      return new Response(JSON.stringify({ ok: true, target }), {
        status: 201,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'X-Upstream': 'render' }
      });
    }
  });
  const env = {
    ORIGIN_URL: 'https://render-origin.example.test',
    ORIGIN_VERIFY_SECRET: 'shared-edge-secret',
    ASSETS: {
      async fetch() {
        return new Response('<!doctype html><title>CardSeek</title><script>1</script>', { status: 200 });
      }
    }
  };

  const apiPost = await handler.fetch(
    new Request('https://cardseektcg.com/api/sync/push?v=1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer test-jwt',
        'cf-connecting-ip': '203.0.113.5',
        'x-origin-verify': 'spoofed-by-client',
        'cf-ray': 'ray-123'
      },
      body: JSON.stringify({ items: [], revision: 0 })
    }),
    { ...env, MIGRATED_API: '-sync-push' }
  );
  assert.equal(apiPost.status, 201);
  assert.equal(apiPost.headers.get('content-security-policy'), API_CSP);
  assert.equal(apiPost.headers.get('x-upstream'), 'render');
  assert.equal(seen[0].target, 'https://render-origin.example.test/api/sync/push?v=1');
  assert.equal(seen[0].method, 'POST');
  assert.equal(seen[0].redirect, 'manual');
  assert.equal(seen[0].headers.get('x-client-ip'), '203.0.113.5');
  assert.equal(seen[0].headers.get('cf-connecting-ip'), null, 'Render 前的 Cloudflare 會覆寫 cf-connecting-ip，不轉送');
  assert.equal(seen[0].headers.get('x-origin-verify'), 'shared-edge-secret');
  assert.equal(seen[0].headers.get('cf-ray'), null);
  assert.equal(seen[0].headers.get('authorization'), 'Bearer test-jwt');
  assert.equal(seen[0].bodyText, '{"items":[],"revision":0}');

  // 未開 rollback 時 HEAD /api/catalog/health 由 Worker 直接回答（不打原點）
  const localHeadHealth = await handler.fetch(new Request('https://cardseektcg.com/api/catalog/health', { method: 'HEAD' }), env);
  assert.equal(localHeadHealth.status, 200);
  assert.equal(await localHeadHealth.text(), '');
  assert.equal(seen.length, 1);

  // 開啟回滾時切回代理原點
  const rollbackHead = await handler.fetch(
    new Request('https://cardseektcg.com/api/catalog/health', { method: 'HEAD' }),
    { ...env, MIGRATED_API: '-catalog-health' }
  );
  assert.equal(rollbackHead.status, 201);
  assert.equal(await rollbackHead.text(), '');
  assert.equal(seen[1].target, 'https://render-origin.example.test/api/catalog/health');

  await handler.fetch(new Request('https://cardseektcg.com/sitemaps/pages.xml'), { ...env, MIGRATED_API: '-sitemaps' });
  assert.equal(seen[2].target, 'https://render-origin.example.test/sitemaps/pages.xml');

  await handler.fetch(new Request('https://cardseektcg.com/?card=pokemon-sv2a-025&region=JP'), { ...env, MIGRATED_API: '-seo-db' });
  assert.equal(seen[3].target, 'https://render-origin.example.test/?card=pokemon-sv2a-025&region=JP');
});

test('worker degrades gracefully when origin is unreachable or returns Render 503 HTML (502 API, 503 sitemap, 200 static fallback for SEO)', async () => {
  const indexHtml = '<!doctype html><title>好卡在 CardSeek</title><script>console.log(1)</script>';
  const handler = createWorkerHandler({
    fetchFn: async () => {
      throw new Error('SECRET_INTERNAL_UPSTREAM_HOST:5432 ECONNREFUSED');
    }
  });
  const env = {
    ORIGIN_URL: 'https://cardscope.onrender.com',
    ASSETS: {
      async fetch() {
        return new Response(indexHtml, { status: 200 });
      }
    }
  };

  const adminFail = await handler.fetch(new Request('https://cardseektcg.com/api/admin/catalog/health'), env);
  assert.equal(adminFail.status, 502);
  assert.equal(adminFail.headers.get('cache-control'), 'no-store');
  assert.equal(adminFail.headers.get('content-security-policy'), API_CSP);
  const apiText = await adminFail.text();
  assert.deepEqual(JSON.parse(apiText), { error: '資料暫時無法讀取' });
  assert.equal(apiText.includes('SECRET_INTERNAL'), false);

  const rolledBackFail = await handler.fetch(new Request('https://cardseektcg.com/api/search?q=pikachu'), { ...env, MIGRATED_API: 'none' });
  assert.equal(rolledBackFail.status, 502);
  assert.deepEqual(await rolledBackFail.json(), { error: '資料暫時無法讀取' });

  const sitemapFail = await handler.fetch(new Request('https://cardseektcg.com/sitemap.xml'), { ...env, MIGRATED_API: '-sitemaps' });
  assert.equal(sitemapFail.status, 503);
  assert.deepEqual(await sitemapFail.json(), { error: 'Sitemap 暫時無法產生' });

  const seoFallback = await handler.fetch(new Request('https://cardseektcg.com/?card=pokemon-a'), { ...env, MIGRATED_API: '-seo-db' });
  assert.equal(seoFallback.status, 200);
  assert.equal(seoFallback.headers.get('cache-control'), 'no-cache');
  assert.equal(await seoFallback.text(), indexHtml);
  // 爬蟲收到沒有 canonical 的外殼會判成重複頁：改回 503＋Retry-After
  const botFallback = await handler.fetch(new Request('https://cardseektcg.com/?card=pokemon-a', { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' } }), { ...env, MIGRATED_API: '-seo-db' });
  assert.equal(botFallback.status, 503);
  assert.equal(botFallback.headers.get('retry-after'), '120');
  assert.equal((await botFallback.text()).includes('<title>'), false, 'no duplicate shell is served to crawlers');

  // 當 Render 回傳 503 HTML 停權頁時，Worker 亦必須攔截並回傳標準 JSON 降級，絕不把 HTML 503 傳給前端
  const html503Handler = createWorkerHandler({
    fetchFn: async () => new Response('<!doctype html><html><body>503 Service Unavailable - Render</body></html>', {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' }
    })
  });
  const html503Api = await html503Handler.fetch(new Request('https://cardseektcg.com/api/admin/page-stats'), env);
  assert.equal(html503Api.status, 502);
  assert.deepEqual(await html503Api.json(), { error: '資料暫時無法讀取' });

  const html503Graded = await html503Handler.fetch(new Request('https://cardseektcg.com/api/graded-prices'), { ...env, MIGRATED_API: '-graded-prices' });
  assert.equal(html503Graded.status, 200);
  assert.deepEqual(await html503Graded.json(), { data: { status: 'not-configured' } });

  const html503Ebay = await html503Handler.fetch(new Request('https://cardseektcg.com/api/ebay-listings'), { ...env, MIGRATED_API: '-ebay-listings' });
  assert.equal(html503Ebay.status, 200);
  assert.deepEqual(await html503Ebay.json(), { data: { status: 'not-configured', enabled: false, limited: false, items: [] } });

  const html503ShopBad = await html503Handler.fetch(new Request('https://cardseektcg.com/api/shop-listings?game=bad'), { ...env, MIGRATED_API: '-shop-listings' });
  assert.equal(html503ShopBad.status, 400);
  assert.deepEqual(await html503ShopBad.json(), { error: '參數無效' });

  const html503Shop = await html503Handler.fetch(new Request('https://cardseektcg.com/api/shop-listings?game=pokemon&name=Pikachu&number=025/165'), { ...env, MIGRATED_API: '-shop-listings' });
  assert.equal(html503Shop.status, 200);
  const html503ShopBody = await html503Shop.json();
  assert.equal(html503ShopBody.data.status, 'not-configured');
  assert.deepEqual(html503ShopBody.data.shops, { yahoo: [], rakuten: [] });
  assert.equal(html503ShopBody.data.lowest, null);
  assert.equal(html503ShopBody.data.affiliate, false);

  const html503PriceHistory = await html503Handler.fetch(new Request('https://cardseektcg.com/api/cards/pokemon-p1/price-history'), { ...env, MIGRATED_API: '-card-price-history' });
  assert.equal(html503PriceHistory.status, 200);
  const phFallback = await html503PriceHistory.json();
  assert.deepEqual(phFallback.series, []);
  assert.equal(phFallback.meta.unavailable, 'price-history-unavailable');

  // 檢驗 NOT_FOUND_HTML 與 PUBLIC_STATIC / REVALIDATE_EXTENSIONS 常數仍被正確維持
  assert.ok(NOT_FOUND_HTML.includes('找不到這個頁面'));
  assert.ok(PUBLIC_STATIC.test('/index.html'));
  assert.ok(REVALIDATE_EXTENSIONS.has('.webmanifest'));
  assert.equal(isPublicStaticPath('/server.mjs'), false);
});

test('wrangler.toml targets worker/index.mjs, worker/public, default origin, and exposes no secrets', async () => {
  const toml = await readFile(new URL('wrangler.toml', ROOT), 'utf8');
  assert.match(toml, /^main\s*=\s*"worker\/index\.mjs"/m);
  assert.match(toml, /^command\s*=\s*"node scripts\/prepare-worker-assets\.mjs"/m);
  assert.match(toml, /^directory\s*=\s*"\.\/worker\/public"/m);
  assert.doesNotMatch(toml, /^directory\s*=\s*"\.\/?"/m, 'never serve repo root as static assets');
  assert.match(toml, /^ORIGIN_URL\s*=\s*"https:\/\/cardscope\.onrender\.com"/m);
  assert.match(toml, /^PUBLIC_BASE_URL\s*=\s*"https:\/\/cardseektcg\.com"/m);
  const nonCommentLines = toml.replace(/#.*$/gm, '');
  assert.doesNotMatch(nonCommentLines, /SERVICE_KEY|ANON_KEY|SCRAPE_SECRET|EBAY_CLIENT_SECRET|POKEMONPRICETRACKER|ORIGIN_VERIFY_SECRET/i);
  for (const secretName of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SUPABASE2_URL', 'SUPABASE2_SERVICE_KEY', 'SUPABASE2_ANON_KEY']) {
    assert.match(toml, new RegExp(`^#.*\\b${secretName}\\b`, 'm'), `應在註解列出 ${secretName} 名稱`);
  }
  assert.match(toml, /^\[\[kv_namespaces\]\]\nbinding = "SNAPSHOT_KV"\nid = "[0-9a-f]{32}"/m, 'SNAPSHOT_KV 綁定已啟用');});

test('MIGRATED_API 防訪客竄改與混合語法 (all,-cards,-search)', async () => {
  const originCalls = [];
  const handler = createWorkerHandler({
    fetchFn: async target => {
      const url = new URL(String(target));
      if (url.origin === 'https://origin.example.test') {
        originCalls.push(url.pathname + url.search);
        return new Response(JSON.stringify({ proxiedByOrigin: true, path: url.pathname + url.search }), {
          status: 200,
          headers: { 'Content-Type': 'application/json; charset=utf-8' }
        });
      }
      return new Response(JSON.stringify({ error: 'offline-stub' }), { status: 500 });
    }
  });
  const baseEnv = {
    ORIGIN_URL: 'https://origin.example.test',
    PUBLIC_BASE_URL: 'https://cardseektcg.com',
    ASSETS: { async fetch() { return new Response('<!doctype html><title>CardSeek</title>', { status: 200 }); } }
  };

  // 1. 訪客帶 ?MIGRATED_API=none 或請求標頭 X-Migrated-Api / MIGRATED_API 皆無法竄改路由
  for (const path of ['/api/providers?MIGRATED_API=none', '/api/reports/meta?MIGRATED_API=none', '/api/cards?game=pokemon&MIGRATED_API=none', '/api/search?q=Pikachu&MIGRATED_API=none']) {
    const res = await handler.fetch(
      new Request(`https://cardseektcg.com${path}`, {
        headers: { 'X-Migrated-Api': 'none', MIGRATED_API: 'none' }
      }),
      baseEnv
    );
    assert.equal(res.status, 200, path);
    const body = await res.json();
    assert.notEqual(body.proxiedByOrigin, true, `${path} 不可因訪客參數/標頭切回原點`);
  }
  assert.equal(originCalls.length, 0);

  // 2. 環境變數 MIGRATED_API="all,-cards,-search" 僅切回 cards 與 search，其餘 36 支仍由 Worker 處理
  const mixedSet = resolveMigratedApis({ MIGRATED_API: 'all,-cards,-search' });
  assert.equal(mixedSet.size, 40);
  assert.equal(mixedSet.has('cards'), false);
  assert.equal(mixedSet.has('search'), false);
  for (const api of DEFAULT_MIGRATED_APIS) {
    if (api !== 'cards' && api !== 'search') assert.equal(mixedSet.has(api), true, `應保留 ${api}`);
  }

  const mixedEnv = { ...baseEnv, MIGRATED_API: 'all,-cards,-search' };
  const cardsOriginRes = await handler.fetch(new Request('https://cardseektcg.com/api/cards?game=pokemon'), mixedEnv);
  assert.equal((await cardsOriginRes.json()).proxiedByOrigin, true);
  const searchOriginRes = await handler.fetch(new Request('https://cardseektcg.com/api/search?q=Pikachu'), mixedEnv);
  assert.equal((await searchOriginRes.json()).proxiedByOrigin, true);
  assert.equal(originCalls.length, 2);

  const nonProxiedApis = [
    ['/api/catalog/health', 'GET'],
    ['/api/providers', 'GET'],
    ['/api/catalog/sources', 'GET'],
    ['/api/catalog/sync-status', 'GET'],
    ['/api/catalog/image-status', 'GET'],
    ['/api/trends', 'GET'],
    ['/api/buyback-prices?game=pokemon', 'GET'],
    ['/api/images/onepiece?url=bad', 'GET'],
    ['/api/catalog', 'GET'],
    ['/api/products', 'GET'],
    ['/api/cards/c1', 'GET'],
    ['/api/cards/c1/market', 'GET'],
    ['/api/cards/c1/price-history', 'GET'],
    ['/api/exchange-rates', 'GET'],
    ['/api/hot-cards', 'GET'],
    ['/api/market-events', 'GET'],
    ['/api/price-movers', 'GET'],
    ['/api/prices/reference', 'POST'],
    ['/api/reports/meta', 'GET'],
    ['/api/reports?cardId=c1', 'GET'],
    ['/api/auth/config', 'GET'],
    ['/api/auth/exchange', 'POST'],
    ['/api/auth/refresh', 'POST'],
    ['/api/auth/logout', 'POST'],
    ['/api/sync/pull', 'POST'],
    ['/api/sync/push', 'POST'],
    ['/api/sync/delete', 'POST'],
    ['/api/price-reports?card=pokemon-c1', 'GET'],
    ['/api/price-reports', 'POST'],
    ['/api/price-reports/delete', 'POST'],
    ['/api/pack-prizes', 'GET'],
    ['/api/series-hits', 'GET'],
    ['/api/catalog/coverage', 'GET'],
    ['/api/graded-prices?tcgPlayerId=123', 'GET'],
    ['/api/ebay-listings?name=Pikachu&number=25', 'GET'],
    ['/api/shop-listings?game=pokemon&name=Pikachu&number=025/165', 'GET']
  ];
  assert.equal(nonProxiedApis.length, 36);
  for (const [path, method] of nonProxiedApis) {
    const res = await handler.fetch(
      new Request(`https://cardseektcg.com${path}`, {
        method,
        ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {})
      }),
      mixedEnv
    );
    if (res.status === 204) {
      assert.equal(await res.text(), '');
    } else {
      const body = await res.json();
      assert.notEqual(body.proxiedByOrigin, true, `${method} ${path} 應仍由 Worker 直接處理`);
    }
  }
  const smRes = await handler.fetch(new Request('https://cardseektcg.com/sitemaps/pages.xml'), mixedEnv);
  assert.equal(smRes.status, 200);
  const seoRes = await handler.fetch(new Request('https://cardseektcg.com/?card=pokemon-a'), mixedEnv);
  assert.equal(seoRes.status, 404);
  assert.equal(originCalls.length, 2, '其餘 36 項端點不應觸發原點代理');
});

test('Worker 端限流：依 cf-connecting-ip 計數、忽略 X-Forwarded-For、圖片獨立配額與 SCRAPE_SECRET 豁免', async () => {
  let currentNow = Date.UTC(2026, 10, 23, 1, 0, 0);
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const handler = createWorkerHandler({
    now: () => currentNow,
    fetchFn: async target => {
      if (String(target).startsWith('https://asia-tc.onepiece-cardgame.com/')) {
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) } });
      }
      throw new Error('unexpected origin fetch');
    }
  });
  const env = {
    API_RATE_LIMIT_PER_MINUTE: '3',
    IMAGE_RATE_LIMIT_PER_MINUTE: '2',
    SCRAPE_SECRET: 'worker-admin-secret',
    ASSETS: { async fetch() { return new Response('<!doctype html>', { status: 200 }); } }
  };

  const ip1 = '198.51.100.10';
  const ip2 = '198.51.100.11';
  for (let i = 0; i < 3; i++) {
    const okRes = await handler.fetch(new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1 } }), env);
    assert.equal(okRes.status, 200);
  }

  // 第 4 次超過 API_RATE_LIMIT_PER_MINUTE -> 429 JSON 與必要安全/限流標頭
  const limitedRes = await handler.fetch(new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1 } }), env);
  assert.equal(limitedRes.status, 429);
  assert.equal(limitedRes.headers.get('retry-after'), '60');
  assert.equal(limitedRes.headers.get('cache-control'), 'no-store');
  assert.equal(limitedRes.headers.get('content-security-policy'), "default-src 'none'");
  assert.deepEqual(await limitedRes.json(), { error: '請求太頻繁，請稍後再試' });

  // 偽造 X-Forwarded-For 無法繞過限流
  const spoofXffRes = await handler.fetch(
    new Request('https://cardseektcg.com/api/providers', {
      headers: { 'cf-connecting-ip': ip1, 'x-forwarded-for': '203.0.113.99' }
    }),
    env
  );
  assert.equal(spoofXffRes.status, 429);

  // 不同 cf-connecting-ip 獨立計數
  const otherIpRes = await handler.fetch(new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip2 } }), env);
  assert.equal(otherIpRes.status, 200);

  // /api/images/onepiece 使用獨立 IMAGE_RATE_LIMIT_PER_MINUTE 配額，不與一般 API 共用
  const validOpUrl = encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP05-001.png');
  for (let i = 0; i < 2; i++) {
    const imgRes = await handler.fetch(
      new Request(`https://cardseektcg.com/api/images/onepiece?url=${validOpUrl}`, { headers: { 'cf-connecting-ip': ip1 } }),
      env
    );
    assert.equal(imgRes.status, 200, '一般 API 滿額不應影響圖片獨立配額');
  }
  const imgLimitedRes = await handler.fetch(
    new Request(`https://cardseektcg.com/api/images/onepiece?url=${validOpUrl}`, { headers: { 'cf-connecting-ip': ip1 } }),
    env
  );
  assert.equal(imgLimitedRes.status, 429);

  // 正確 SCRAPE_SECRET（x-scrape-token 與 Authorization: Bearer）可豁免限流；錯誤密鑰仍回 429
  const xTokenOk = await handler.fetch(
    new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1, 'x-scrape-token': 'worker-admin-secret' } }),
    env
  );
  assert.equal(xTokenOk.status, 200);
  const bearerOk = await handler.fetch(
    new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1, authorization: 'Bearer worker-admin-secret' } }),
    env
  );
  assert.equal(bearerOk.status, 200);
  const imgBypassOk = await handler.fetch(
    new Request(`https://cardseektcg.com/api/images/onepiece?url=${validOpUrl}`, {
      headers: { 'cf-connecting-ip': ip1, authorization: 'Bearer worker-admin-secret' }
    }),
    env
  );
  assert.equal(imgBypassOk.status, 200);

  const wrongXToken = await handler.fetch(
    new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1, 'x-scrape-token': 'wrong-secret' } }),
    env
  );
  assert.equal(wrongXToken.status, 429);
  const wrongBearer = await handler.fetch(
    new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1, authorization: 'Bearer wrong-secret' } }),
    env
  );
  assert.equal(wrongBearer.status, 429);

  // 推進時間窗超過 60 秒後恢復 200
  currentNow += 60001;
  const recoveredRes = await handler.fetch(new Request('https://cardseektcg.com/api/providers', { headers: { 'cf-connecting-ip': ip1 } }), env);
  assert.equal(recoveredRes.status, 200);

  // /api/shop-listings 獨立使用 SHOP_RATE_LIMIT_PER_MINUTE 限流
  const shopEnv = { ...env, API_RATE_LIMIT_PER_MINUTE: '20', SHOP_RATE_LIMIT_PER_MINUTE: '2' };
  const shopUrl = 'https://cardseektcg.com/api/shop-listings?game=onepiece&number=OP05-060';
  assert.equal((await handler.fetch(new Request(shopUrl, { headers: { 'cf-connecting-ip': ip2 } }), shopEnv)).status, 200);
  assert.equal((await handler.fetch(new Request(shopUrl, { headers: { 'cf-connecting-ip': ip2 } }), shopEnv)).status, 200);
  const shopLimited = await handler.fetch(new Request(shopUrl, { headers: { 'cf-connecting-ip': ip2 } }), shopEnv);
  assert.equal(shopLimited.status, 429);
  assert.equal(shopLimited.headers.get('retry-after'), '60');
});

test('Worker /api/images/onepiece 送出禮貌 User-Agent、補上 X-Robots-Tag 與 CORP，並封鎖 Sec-Fetch-Site: cross-site', async () => {
  const pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const seenHeaders = [];
  const handler = createWorkerHandler({
    fetchFn: async (target, init) => {
      if (String(target).startsWith('https://asia-tc.onepiece-cardgame.com/')) {
        seenHeaders.push(new Headers(init?.headers || {}));
        return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png', 'Content-Length': String(pngBytes.byteLength) } });
      }
      throw new Error('unexpected origin fetch');
    }
  });
  const env = {
    ASSETS: { async fetch() { return new Response('<!doctype html>', { status: 200 }); } }
  };
  const imgUrl = `https://cardseektcg.com/api/images/onepiece?url=${encodeURIComponent('https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP05-001.png')}`;

  for (const blocked of ['cross-site', 'Cross-Site', 'CROSS-SITE']) {
    const res = await handler.fetch(new Request(imgUrl, { headers: { 'Sec-Fetch-Site': blocked } }), env);
    assert.equal(res.status, 403, `Sec-Fetch-Site: ${blocked} 應回 403`);
  }
  assert.equal(seenHeaders.length, 0, '跨站請求不可觸發上游抓取');

  for (const allowed of [null, 'same-origin', 'same-site', 'none']) {
    const headers = allowed ? { 'Sec-Fetch-Site': allowed } : {};
    const res = await handler.fetch(new Request(imgUrl, { headers }), env);
    assert.equal(res.status, 200, `Sec-Fetch-Site: ${allowed || '(absent)'} 應放行`);
    assert.equal(res.headers.get('x-robots-tag'), 'noindex, noimageindex');
    assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  }
  assert.ok(seenHeaders.length >= 1);
  assert.equal(seenHeaders[0].get('user-agent'), 'CardSeek/1.0 (+https://cardseektcg.com; contact@cardseektcg.com)');
});

test('Egress 降流：catalog／products 冷啟動優先吃 SNAPSHOT_KV（0 DB 請求），且 Edge Cache TTL 與用戶端 SHORT_CACHE 分離', async () => {
  let dbCalls = 0;
  let ip2Calls = 0;
  let failIp2 = false;
  const fetchFn = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    dbCalls++;
    if (url.host === 'ip2.example.test') {
      ip2Calls++;
      if (failIp2) return new Response('ip2 down', { status: 500 });
    }
    if (url.pathname.endsWith('/tcg_games')) {
      return new Response(JSON.stringify([{ id: url.host === 'ip2.example.test' ? 'union-arena' : 'pokemon', nameZh: '測試' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const kvStore = new Map();
  const kv = {
    async get(key) { return kvStore.has(key) ? kvStore.get(key) : null; },
    async put(key, value) { kvStore.set(key, value); }
  };
  const edgeStore = new Map();
  const edgeCache = {
    async match(req) { const hit = edgeStore.get(typeof req === 'string' ? req : req.url); return hit ? hit.clone() : undefined; },
    async put(req, res) { edgeStore.set(typeof req === 'string' ? req : req.url, res.clone()); }
  };
  const nowMs = Date.UTC(2026, 11, 14, 10, 0, 0);
  const env = {
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'main-key',
    SUPABASE2_URL: 'https://ip2.example.test',
    SUPABASE2_SERVICE_KEY: 'ip2-key',
    SNAPSHOT_KV: kv
  };
  const runWaitUntil = async () => {
    const pending = [];
    return { ctx: { waitUntil(p) { pending.push(Promise.resolve(p)); } }, flush: () => Promise.all(pending) };
  };

  // 第二庫失敗時不可將 partial catalog 寫入 KV
  failIp2 = true;
  {
    const { ctx, flush } = await runWaitUntil();
    const h0 = createWorkerHandler({ fetchFn, edgeCache, now: () => nowMs });
    const res = await h0.fetch(new Request('https://cardseektcg.com/api/catalog'), env, ctx);
    await flush();
    assert.equal(res.status, 200);
    assert.equal(kvStore.has('snapshot:catalog:v1'), false, 'partial catalog 不應寫入 KV');
  }

  // 正常請求：寫入 KV 與長 Edge Cache（3600s），但回給用戶端仍維持 SHORT_CACHE（60s）
  failIp2 = false;
  edgeStore.clear();
  {
    const { ctx, flush } = await runWaitUntil();
    const h1 = createWorkerHandler({ fetchFn, edgeCache, now: () => nowMs });
    const catRes = await h1.fetch(new Request('https://cardseektcg.com/api/catalog'), env, ctx);
    const prodRes = await h1.fetch(new Request('https://cardseektcg.com/api/products'), env, ctx);
    await flush();
    assert.equal(catRes.status, 200);
    assert.equal(prodRes.status, 200);
    assert.equal(catRes.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
    assert.equal(prodRes.headers.get('cache-control'), 'public, max-age=60, stale-while-revalidate=300');
    assert.equal(kvStore.has('snapshot:catalog:v1'), true);
    assert.equal(kvStore.has('snapshot:products:v1'), true);
    const edgeCacheControls = [...edgeStore.values()].map(r => r.headers.get('cache-control'));
    assert.ok(edgeCacheControls.every(cc => cc === 'public, max-age=25200'));
  }

  // 全新冷啟動 isolate（清空 Edge Cache，只留 SNAPSHOT_KV）：對兩庫皆為 0 次 DB 請求
  const callsAfterWarm = dbCalls;
  const ip2AfterWarm = ip2Calls;
  {
    const { ctx, flush } = await runWaitUntil();
    const h2 = createWorkerHandler({ fetchFn, edgeCache: null, now: () => nowMs + 60_000 });
    const catRes = await h2.fetch(new Request('https://cardseektcg.com/api/catalog'), env, ctx);
    const prodRes = await h2.fetch(new Request('https://cardseektcg.com/api/products'), env, ctx);
    await flush();
    assert.equal(catRes.status, 200);
    assert.equal(prodRes.status, 200);
    assert.equal(dbCalls, callsAfterWarm, '冷啟動命中 KV 後不應再查詢主庫');
    assert.equal(ip2Calls, ip2AfterWarm, '冷啟動命中 KV 後不應再查詢第二庫 ip2');
  }
});

test('Egress 降流：SEO 頁內部 Edge Cache 拉長至 12 小時且負向 404 快取 10 分鐘，用戶端仍維持 no-cache', async () => {
  let dbCalls = 0;
  const fetchFn = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    dbCalls++;
    if (url.pathname.endsWith('/rpc/get_card_detail')) {
      return new Response(JSON.stringify({ cards: [], series: [], games: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }
    if (url.pathname.endsWith('/tcg_series')) {
      return new Response(JSON.stringify([{
        id: 'pokemon-jp-sv2a',
        game: 'pokemon',
        officialCode: 'SV2a',
        nameZh: '寶可夢卡牌151',
        nameJa: 'ポケモンカード151',
        nameEn: '151',
        region: 'JP',
        releaseDate: '2023-06-16'
      }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (url.pathname.endsWith('/tcg_printings')) {
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Range': '0-0/0' } });
    }
    return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const edgeStore = new Map();
  const edgeCache = {
    async match(req) { const hit = edgeStore.get(typeof req === 'string' ? req : req.url); return hit ? hit.clone() : undefined; },
    async put(req, res) { edgeStore.set(typeof req === 'string' ? req : req.url, res.clone()); }
  };
  const env = {
    SUPABASE_URL: 'https://main.example.test',
    SUPABASE_SERVICE_KEY: 'main-key',
    ASSETS: { async fetch() { return new Response('<!doctype html><title>CardSeek</title>', { status: 200 }); } }
  };
  // sec-fetch-dest 不是 document：不算開頁，ctx 不會多等 10 秒的統計寫入
  const seoRequest = query => new Request(`https://cardseektcg.com/${query}`, { headers: { 'sec-fetch-dest': 'empty' } });
  const pending = [];
  const ctx = { waitUntil(p) { pending.push(Promise.resolve(p)); } };

  const h1 = createWorkerHandler({ fetchFn, edgeCache });
  const okRes = await h1.fetch(seoRequest('?series=pokemon-jp-sv2a'), env, ctx);
  const missRes = await h1.fetch(seoRequest('?card=pokemon-nonexistent-999'), env, ctx);
  await Promise.all(pending);

  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('cache-control'), 'no-cache');
  assert.equal(missRes.status, 404);
  assert.equal(missRes.headers.get('cache-control'), 'no-cache');

  const storedControls = [...edgeStore.entries()].map(([k, v]) => [k, v.headers.get('cache-control')]);
  assert.ok(storedControls.some(([k, cc]) => k.includes('pokemon-jp-sv2a') && cc === 'public, max-age=43200'));
  assert.ok(storedControls.some(([k, cc]) => k.includes('pokemon-nonexistent-999') && cc === 'public, max-age=600'));

  // 換全新 isolate 重打同一系列與同一 404 卡片：全由 Edge Cache 命中，0 次 DB 請求
  const callsBefore = dbCalls;
  const h2 = createWorkerHandler({ fetchFn, edgeCache });
  const okAgain = await h2.fetch(seoRequest('?series=pokemon-jp-sv2a'), env, ctx);
  const missAgain = await h2.fetch(seoRequest('?card=pokemon-nonexistent-999'), env, ctx);
  assert.equal(okAgain.status, 200);
  assert.equal(missAgain.status, 404);
  assert.equal(dbCalls, callsBefore, 'SEO 正向與負向結果皆應命中 Edge Cache，不重查 DB');
});

test('prepareWorkerAssets：index.html 的 JS／CSS 壓縮成 /v/ 雜湊檔名、內嵌 script 不動、/v/* 長期快取', async () => {
  const { mkdtemp, readFile: rf, rm: rmDir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join: j } = await import('node:path');
  const outDir = await mkdtemp(j(tmpdir(), 'cardscope-v-'));
  try {
    const result = await prepareWorkerAssets({ outDir });
    const html = await rf(j(outDir, 'index.html'), 'utf8');
    const source = await rf(new URL('../index.html', import.meta.url), 'utf8');
    assert.ok(result.versioned.length >= 20);
    assert.doesNotMatch(html, /src="\/ui-enhancements\.js"/);
    assert.match(html, /src="\/v\/ui-enhancements\.[0-9a-f]{10}\.js"/);
    const inline = s => [...s.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
    assert.deepEqual(inline(html), inline(source));
    const ui = result.versioned.find(v => v.from === '/ui-enhancements.js');
    assert.ok(ui.after < ui.before);
    assert.match(await rf(j(outDir, ui.to.slice(1)), 'utf8'), /function clearLocalFilters\(/);
    assert.match(await rf(j(outDir, '_headers'), 'utf8'), /\/v\/\*\n  Cache-Control: public, max-age=31536000, immutable/);
  } finally {
    await rmDir(outDir, { recursive: true, force: true });
  }
});

test('爬蟲呼叫 /api/ 直接 403、不碰資料庫；圖片、健康檢查、連結預覽與一般訪客照常', async () => {
  let upstream = 0;
  const handler = createWorkerHandler({ edgeCache: null, fetchFn: async () => { upstream++; return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }); } });
  const env = { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'k', ASSETS: { async fetch() { return new Response('<!doctype html><title>CardSeek</title>', { status: 200 }); } } };
  const get = (path, ua) => handler.fetch(new Request(`https://cardseektcg.com${path}`, { headers: { 'user-agent': ua, 'sec-fetch-dest': 'empty' } }), env, { waitUntil() {} });
  const meta = 'Mozilla/5.0 Chrome/159.0.0.0 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))';
  for (const path of ['/api/cards/pokemon-a', '/api/cards/pokemon-a/price-history', '/api/shop-listings?game=pokemon&name=a', '/api/catalog']) assert.equal((await get(path, meta)).status, 403, path);
  assert.equal(upstream, 0);
  assert.equal((await get('/', meta)).status, 200);
  assert.notEqual((await get('/api/images/onepiece?url=x', meta)).status, 403);
  assert.notEqual((await get('/api/catalog/health?storage=1', meta)).status, 403);
  assert.notEqual((await get('/api/hot-cards', 'facebookexternalhit/1.1')).status, 403);
  assert.notEqual((await get('/api/hot-cards', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Safari/604.1')).status, 403);
});
