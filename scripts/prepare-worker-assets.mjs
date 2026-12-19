// 依 server.mjs 同一份 PUBLIC_STATIC 白名單收集靜態資源至 worker/public/，並產生 Cloudflare Static Assets 的 _headers。
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { transform } from 'esbuild';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  REVALIDATE_EXTENSIONS,
  buildPageCsp,
  computeInlineScriptSources,
  isPublicStaticPath,
  renderCloudflareHeadersFile
} from '../providers/http-security.mjs';

const DEFAULT_ROOT = fileURLToPath(new URL('..', import.meta.url));
const DEFAULT_OUT = join(DEFAULT_ROOT, 'worker', 'public');

// index.html 引用的同站 JS／CSS：壓縮後另存成帶內容雜湊的 /v/ 檔名（可長期快取），原檔照舊保留給舊頁面。
export const VERSIONED_DIR = '/v/';
async function versionPageAssets(html, outDir) {
  const versioned = [];
  const refs = [...new Set([...html.matchAll(/(?:src|href)="(\/[a-z0-9-]+\.(js|css))"/g)].map(m => m[1]))];
  for (const ref of refs) {
    let source;
    try { source = await readFile(join(outDir, ref.slice(1)), 'utf8'); } catch (error) { if (error?.code === 'ENOENT') continue; throw error; }
    const ext = extname(ref);
    const { code } = await transform(source, { loader: ext.slice(1), minify: true, legalComments: 'none', charset: 'utf8', target: ext === '.js' ? 'es2020' : undefined });
    const hash = createHash('sha256').update(code).digest('hex').slice(0, 10);
    const webPath = `${VERSIONED_DIR}${ref.slice(1, -ext.length)}.${hash}${ext}`;
    await mkdir(join(outDir, VERSIONED_DIR.slice(1)), { recursive: true });
    await writeFile(join(outDir, webPath.slice(1)), code, 'utf8');
    html = html.split(`="${ref}"`).join(`="${webPath}"`);
    versioned.push({ from: ref, to: webPath, before: Buffer.byteLength(source), after: Buffer.byteLength(code) });
  }
  return { html, versioned };
}

// 字典也存一份帶雜湊的 /v/locales/<語系>.<雜湊>.json，對照表寫進 <html data-locales>，由 i18n.js 讀取（原 /locales/ 檔照舊保留）。
async function versionLocales(html, rootDir, outDir) {
  const map = {};
  for (const item of await collectFiles(join(rootDir, 'locales'), { recursive: false, prefix: 'locales' })) {
    if (extname(item.webPath) !== '.json') continue;
    const body = await readFile(item.fullPath);
    const lang = basename(item.webPath, '.json');
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 10);
    const webPath = `${VERSIONED_DIR}locales/${lang}.${hash}.json`;
    await mkdir(join(outDir, VERSIONED_DIR.slice(1), 'locales'), { recursive: true });
    await writeFile(join(outDir, webPath.slice(1)), body);
    map[lang] = webPath;
  }
  const locales = Object.keys(map);
  if (!locales.length || !html.includes('<html ')) return { html, locales: [] };
  const attr = JSON.stringify(map).replace(/&/g, '&amp;').replace(/'/g, '&#39;');
  return { html: html.replace('<html ', `<html data-locales='${attr}' `), locales };
}

async function collectFiles(dir, { recursive = false, prefix = '' } = {}) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (error?.code === 'ENOENT') return [];
    throw error;
  }
  const found = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = join(dir, entry.name);
    const relPath = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (recursive) found.push(...await collectFiles(fullPath, { recursive: true, prefix: relPath }));
      continue;
    }
    if (entry.isFile()) found.push({ fullPath, webPath: `/${relPath}` });
  }
  return found;
}

export async function prepareWorkerAssets({ rootDir = DEFAULT_ROOT, outDir = DEFAULT_OUT } = {}) {
  const resolvedRoot = resolve(rootDir);
  const resolvedOut = resolve(outDir);

  await rm(resolvedOut, { recursive: true, force: true });
  await mkdir(resolvedOut, { recursive: true });

  // 只從明確的前端公開位置收集，絕不掃描 server.mjs、providers/、docs/、scripts/、supabase/、test/、node_modules/ 與隱藏檔。
  const candidates = [
    ...await collectFiles(resolvedRoot, { recursive: false }),
    ...await collectFiles(join(resolvedRoot, 'assets'), { recursive: true, prefix: 'assets' }),
    ...await collectFiles(join(resolvedRoot, 'data'), { recursive: false, prefix: 'data' }),
    ...await collectFiles(join(resolvedRoot, 'locales'), { recursive: false, prefix: 'locales' })
  ];

  const copied = [];
  const revalidatePaths = [];
  for (const item of candidates.sort((a, b) => a.webPath.localeCompare(b.webPath))) {
    if (!isPublicStaticPath(item.webPath)) continue;
    const dest = join(resolvedOut, item.webPath.slice(1));
    await mkdir(dirname(dest), { recursive: true });
    await copyFile(item.fullPath, dest);
    copied.push(item.webPath);
    // 字典會隨介面改動，必須重新驗證；只有 5 個檔，不會碰 _headers 上限。
    if (REVALIDATE_EXTENSIONS.has(extname(item.webPath).toLowerCase()) || item.webPath.startsWith('/locales/')) {
      revalidatePaths.push(item.webPath);
    }
  }

  const indexPath = join(resolvedRoot, 'index.html');
  const indexHtml = await readFile(indexPath, 'utf8');
  // 內嵌 <script> 不動（CSP 用它們的雜湊）；只改外部檔的網址。
  const { html: versionedHtml, versioned } = await versionPageAssets(indexHtml, resolvedOut);
  const { html: servedHtml, locales } = await versionLocales(versionedHtml, resolvedRoot, resolvedOut);
  if (versioned.length || locales.length) await writeFile(join(resolvedOut, 'index.html'), servedHtml, 'utf8');
  const inlineSources = await computeInlineScriptSources(servedHtml);
  const pageCsp = buildPageCsp(inlineSources);

  // Cloudflare Workers Static Assets _headers 上限為 100 條規則（1 條 /* + revalidatePaths）。
  const ruleCount = 1 + revalidatePaths.length + (versioned.length || locales.length ? 1 : 0);
  if (ruleCount > 100) {
    throw new Error(`_headers 規則數超過 Cloudflare 上限 100（目前 ${ruleCount}）`);
  }

  const headersText = renderCloudflareHeadersFile({ pageCsp, revalidatePaths, immutablePrefixes: versioned.length || locales.length ? [`${VERSIONED_DIR}*`] : [] });
  await writeFile(join(resolvedOut, '_headers'), headersText, 'utf8');

  return { copied, revalidatePaths, versioned, pageCsp, outDir: resolvedOut };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const result = await prepareWorkerAssets();
  const before = result.versioned.reduce((n, v) => n + v.before, 0), after = result.versioned.reduce((n, v) => n + v.after, 0);
  console.log(`已準備 Worker 靜態資源：共 ${result.copied.length} 個檔案（${result.revalidatePaths.length} 筆 no-cache 規則）；壓縮 ${result.versioned.length} 個 JS／CSS ${Math.round(before / 1024)} KB → ${Math.round(after / 1024)} KB → ${result.outDir}`);
}
