// 補抓圖片代理回源失敗的官方卡圖（航海王／UNION ARENA）。
// Worker 回源逾時會在 R2 bucket 留 miss/<主機><路徑> 記號（內容是原網址）；這支在 GitHub Actions 跑，
// 不經 Cloudflare 直接向官方圖床抓，存進 img/<主機><路徑>，再刪記號。bucket 有 30 天自動刪除，符合「快取最多 30 天」。
// 用法：CF_ACCOUNT_ID=… CF_API_TOKEN=… node scripts/fill-card-image-misses.mjs [--limit 200]
// Token 需要 R2 讀寫權限；沒有權限（403）時印出說明後正常結束，不讓排程紅燈。
import { fileURLToPath } from 'node:url';
import { ONEPIECE_IMAGE_MAX_BYTES, ONEPIECE_IMAGE_MIMES, onePieceImageTarget, readBoundedBytes } from '../providers/catalog-core.mjs';

export const BUCKET = 'cardseek-card-images';
const UA = 'CardSeek/1.0 (+https://cardseektcg.com; contact@cardseektcg.com)';

export function imageKeyForMiss(missKey) {
  return missKey.startsWith('miss/') ? `img/${missKey.slice('miss/'.length)}` : null;
}

export async function fillMisses({ accountId, token, limit = 200, fetchFn = globalThis.fetch, log = console.log, sleep = ms => new Promise(r => setTimeout(r, ms)) }) {
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/r2/buckets/${BUCKET}/objects`;
  const auth = { Authorization: `Bearer ${token}` };
  const objectUrl = key => `${base}/${encodeURIComponent(key)}`;
  const listRes = await fetchFn(`${base}?prefix=${encodeURIComponent('miss/')}&per_page=${Math.min(limit, 1000)}`, { headers: auth });
  if (listRes.status === 401 || listRes.status === 403) {
    log('Cloudflare API token 沒有 R2 權限，略過（到 Cloudflare 後台替 CF_API_TOKEN 加上 Workers R2 Storage: Edit）。');
    return { skipped: true, filled: 0, failed: 0 };
  }
  if (!listRes.ok) throw new Error(`列出 miss/ 失敗：HTTP ${listRes.status}`);
  const keys = ((await listRes.json())?.result || []).map(o => o.key).filter(k => imageKeyForMiss(k)).slice(0, limit);
  let filled = 0, failed = 0;
  for (const key of keys) {
    const markerRes = await fetchFn(objectUrl(key), { headers: auth });
    const target = markerRes.ok ? onePieceImageTarget((await markerRes.text()).trim()) : null;
    let ok = false;
    if (target) {
      try {
        const res = await fetchFn(target.href, { headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,*/*;q=0.8', 'User-Agent': UA }, redirect: 'error', signal: AbortSignal.timeout(20000) });
        const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (res.ok && ONEPIECE_IMAGE_MIMES.has(type)) {
          const body = await readBoundedBytes(res, ONEPIECE_IMAGE_MAX_BYTES);
          if (body.byteLength) {
            const put = await fetchFn(objectUrl(imageKeyForMiss(key)), { method: 'PUT', headers: { ...auth, 'Content-Type': type }, body });
            ok = put.ok;
          }
        } else {
          res.body?.cancel?.().catch(() => {});
        }
      } catch (error) {
        log(`抓圖失敗 ${target.href}：${error?.message || error}`);
      }
    }
    // 成功、網址不合法或官方真的沒有這張，都刪記號；Worker 之後若又失敗會重新留記號。
    await fetchFn(objectUrl(key), { method: 'DELETE', headers: auth });
    ok ? filled++ : failed++;
    await sleep(300); // 對官方圖床保持低速
  }
  log(`補抓完成：成功 ${filled}、失敗 ${failed}（記號共 ${keys.length}）`);
  return { skipped: false, filled, failed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--limit');
  const limit = i > 0 ? Number(process.argv[i + 1]) || 200 : 200;
  const { CF_ACCOUNT_ID: accountId, CF_API_TOKEN: token } = process.env;
  if (!accountId || !token) {
    console.log('沒有設定 CF_ACCOUNT_ID／CF_API_TOKEN，略過。');
  } else {
    await fillMisses({ accountId, token, limit });
  }
}
