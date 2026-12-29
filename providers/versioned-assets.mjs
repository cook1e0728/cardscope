// 帶內容雜湊的 /v/ 檔（JS、CSS、五語字典）。Worker 和 scripts/deploy-worker.mjs 共用同一套路徑與核對規則。
export const ASSET_BUCKET = 'cardseek-card-images';
const TYPES = { js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', json: 'application/json' };
const PATH = /^\/v\/(?:locales\/)?[A-Za-z0-9-]+\.([0-9a-f]{10})\.(js|css|json)$/;

export const isVersionedPath = path => PATH.test(path);
export const assetKey = path => path.slice(1);
export const versionedPaths = html => [...new Set(html.match(/\/v\/(?:locales\/)?[A-Za-z0-9-]+\.[0-9a-f]{10}\.(?:json|js|css)/g) || [])].sort();

export async function matchesHash(path, body) {
  const hash = PATH.exec(path)?.[1];
  const digest = await crypto.subtle.digest('SHA-256', body);
  return Boolean(hash) && [...new Uint8Array(digest, 0, 5)].map(b => b.toString(16).padStart(2, '0')).join('') === hash;
}

// 部署與退回時，各地節點會差幾秒到十幾秒才換版，舊分頁也會要舊檔；這一版沒有的檔到各版共用的 R2 找。
// 內容和檔名的雜湊不符就當作沒有，絕不拿別版頂替。
export async function readSharedAsset(bucket, path) {
  if (!isVersionedPath(path) || typeof bucket?.get !== 'function') return null;
  try {
    const object = await bucket.get(assetKey(path));
    if (!object) return null;
    const body = await object.arrayBuffer();
    if (await matchesHash(path, body)) return { body, contentType: TYPES[path.split('.').pop()] };
    console.error('versioned asset hash mismatch', path);
  } catch (error) {
    console.error('versioned asset read failed', path, error?.message || error);
  }
  return null;
}
