// Node 與 Cloudflare Worker 共用的 Google 登入（PKCE）與收藏雲端同步純函式與控制器（零 node:*、零 Buffer、零 AsyncLocalStorage）。
import '../collection-store.js';

export const SYNC_REVISION_MAX = 2147483646;
export const AUTH_CODE = /^[A-Za-z0-9._~-]{8,512}$/;
// Google 的授權碼含 '/'（例如 4/0Ab…）。
export const GOOGLE_CODE = /^[A-Za-z0-9._~/-]{8,512}$/;
export const OAUTH_STATE = /^[A-Za-z0-9_-]{16,128}$/;
export const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
export const AUTH_TOKEN = /^[A-Za-z0-9._~+/=-]{8,4096}$/;
export const AUTH_BODY_MAX_BYTES = 10000;
export const SYNC_SMALL_BODY_MAX_BYTES = 1024;
export const SYNC_SMALL_PUSH_DECLARED_BYTES = 4096;

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

export async function sha256Hex(text) {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', TEXT_ENCODER.encode(String(text || '')));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function decodeBase64UrlUtf8(segment) {
  const base64 = String(segment || '').replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = globalThis.atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return TEXT_DECODER.decode(bytes);
}

// JWT 的 exp（秒）；讀不到就不限制。快取不會留到 token 過期之後。
export function tokenExpiry(token) {
  try {
    const exp = JSON.parse(decodeBase64UrlUtf8(String(token || '').split('.')[1])).exp;
    return Number.isFinite(exp) ? exp * 1000 : Infinity;
  } catch {
    return Infinity;
  }
}

export const authConfigured = env => Boolean(env?.SUPABASE2_URL && env?.SUPABASE2_ANON_KEY);
// 自家網域接 Google 登入回呼（同意畫面顯示 cardseektcg.com，而不是 Supabase 網址）：需要 GOOGLE_CLIENT_ID／SECRET，再用 id_token 向 Supabase 換 session。
export const googleConfigured = env => Boolean(authConfigured(env) && env?.GOOGLE_CLIENT_ID && env?.GOOGLE_CLIENT_SECRET);
export const googleRedirectUri = env => `${String(env?.PUBLIC_BASE_URL || 'https://cardseektcg.com').replace(/\/+$/, '')}/api/auth/google/callback`;
// Google 回呼只轉回收藏頁，讓前端拿 code 與 state 去 /api/auth/exchange；只轉格式正確的參數，其他一律丟掉。
export function googleCallbackLocation(searchParams) {
  const out = new URLSearchParams({ view: 'collection' });
  const code = searchParams.get('code') || '', state = searchParams.get('state') || '';
  if (GOOGLE_CODE.test(code) && OAUTH_STATE.test(state)) {
    out.set('code', code);
    out.set('state', state);
  } else {
    out.set('login', 'failed');
  }
  return `/?${out}`;
}
export const secondDbConfigured = env => Boolean(env?.SUPABASE2_URL && env?.SUPABASE2_SERVICE_KEY);

// 前端導向 Google 登入用的副庫網址：只回 origin，不回任何金鑰；沒開登入時回 null。
export function authPublicUrl(env) {
  if (!authConfigured(env)) return null;
  try {
    const url = new URL(env.SUPABASE2_URL);
    return url.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(url.hostname) ? url.origin : null;
  } catch {
    return null;
  }
}

export function bearerOfHeader(authorizationHeader) {
  const hit = /^Bearer (\S+)$/.exec(String(authorizationHeader || ''));
  return hit && AUTH_TOKEN.test(hit[1]) ? hit[1] : '';
}

// Supabase 的 session → 前端要的四個欄位；欄位不齊就當上游壞掉。
// Google 頭像只收 Google 自家圖片主機的 https 網址（CSP img-src 也只開這台），其他一律丟掉。
const GOOGLE_AVATAR = /^https:\/\/lh3\.googleusercontent\.com\/[A-Za-z0-9/_=.%~-]{1,500}$/;
export function googleAvatar(meta) {
  const url = [meta?.avatar_url, meta?.picture].find(value => typeof value === 'string' && GOOGLE_AVATAR.test(value));
  return url || '';
}

export function authSession(data, nowMs = Date.now()) {
  const expiresAt = Number.isFinite(data?.expires_at)
    ? data.expires_at
    : Number.isFinite(data?.expires_in)
      ? Math.floor(nowMs / 1000) + data.expires_in
      : NaN;
  if (
    typeof data?.access_token !== 'string' ||
    !AUTH_TOKEN.test(data.access_token) ||
    typeof data.refresh_token !== 'string' ||
    !AUTH_TOKEN.test(data.refresh_token) ||
    !Number.isFinite(expiresAt)
  ) {
    return null;
  }
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt,
    email: typeof data.user?.email === 'string' ? data.user.email.slice(0, 320) : '',
    avatar: googleAvatar(data.user?.user_metadata)
  };
}

export function validateAuthPayload(action, body) {
  const keys = Object.keys(body && typeof body === 'object' && !Array.isArray(body) ? body : {}).sort().join();
  if (action === 'exchange' && keys === 'code,provider,verifier') {
    return body.provider === 'google' && typeof body.code === 'string' && GOOGLE_CODE.test(body.code) &&
      typeof body.verifier === 'string' && PKCE_VERIFIER.test(body.verifier);
  }
  if (action === 'exchange') {
    return (
      keys === 'code,verifier' &&
      typeof body.code === 'string' &&
      AUTH_CODE.test(body.code) &&
      typeof body.verifier === 'string' &&
      PKCE_VERIFIER.test(body.verifier)
    );
  }
  if (action === 'refresh') {
    return keys === 'refreshToken' && typeof body.refreshToken === 'string' && AUTH_TOKEN.test(body.refreshToken);
  }
  return false;
}

/**
 * 建立 Node 與 Cloudflare Worker 共用的認證與收藏雲端同步控制器。
 * 統一 PKCE 交換、Bearer 驗證（/auth/v1/user 短暫記憶體快取）、同步碼與 Google 鍵空間隔離、
 * revision 樂觀鎖、輸入驗證與錯誤不外洩規則。
 */
export function createAuthSyncController({
  getEnv = () => ({}),
  fetchFn = globalThis.fetch,
  supabaseFetch,
  now = Date.now
} = {}) {
  const authCache = new Map();

  function cacheLimits(env) {
    const cacheMs = Math.min(300000, Math.max(60000, Number(env?.AUTH_CACHE_MS || 120000)));
    const cacheMax = Math.max(1, Number(env?.AUTH_CACHE_MAX || 2000));
    return { cacheMs, cacheMax };
  }

  async function supabaseAuth(env, path, { method = 'POST', body, token } = {}) {
    const base = String(env?.SUPABASE2_URL || '').replace(/\/+$/, '');
    const response = await fetchFn(`${base}/auth/v1${path}`, {
      method,
      redirect: 'manual', // Workers fetch 不支援 'error'，會直接丟例外
      signal: AbortSignal.timeout(12000),
      headers: {
        apikey: String(env?.SUPABASE2_ANON_KEY || ''),
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return {
      status: response.status,
      ok: response.ok,
      data: await response.json().catch(() => null)
    };
  }

  // Bearer → 這個 Google 帳號的同步鍵。'' = token 無效（401）；上游壞掉丟錯（502）。只快取成功的結果，以 token 的 SHA-256 為鍵、有上限筆數。
  async function googleSyncKey(env, token) {
    const id = await sha256Hex(token);
    const currentNow = now();
    const hit = authCache.get(id);
    if (hit && hit.until > currentNow) return hit.key;
    if (hit) authCache.delete(id);

    const reply = await supabaseAuth(env, '/user', { method: 'GET', token });
    if (reply.status >= 400 && reply.status < 500) return '';
    if (!reply.ok) throw new Error(`AUTH_${reply.status}`);
    const userId = reply.data?.id;
    if (typeof userId !== 'string' || !userId) return '';

    const { cacheMs, cacheMax } = cacheLimits(env);
    const key = await sha256Hex(`google:${userId}`);
    const until = Math.min(currentNow + cacheMs, tokenExpiry(token));
    if (until <= currentNow) return key;

    if (authCache.size >= cacheMax) {
      for (const [entry, value] of authCache) {
        if (value.until <= currentNow) authCache.delete(entry);
      }
      while (authCache.size >= cacheMax) {
        authCache.delete(authCache.keys().next().value);
      }
    }
    authCache.set(id, { key, until });
    return key;
  }

  function configUrl() {
    return authPublicUrl(getEnv());
  }

  // 用戶端 ID 是公開值（會出現在 Google 登入網址上）；密鑰只在伺服器。
  function googleClientId() {
    const env = getEnv();
    return googleConfigured(env) ? String(env.GOOGLE_CLIENT_ID) : null;
  }

  // 授權碼 → Google id_token；4xx（碼無效或過期）回 'invalid'，其他失敗丟錯。
  async function googleIdToken(env, code, verifier) {
    const response = await fetchFn('https://oauth2.googleapis.com/token', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        code_verifier: verifier,
        client_id: String(env.GOOGLE_CLIENT_ID),
        client_secret: String(env.GOOGLE_CLIENT_SECRET),
        redirect_uri: googleRedirectUri(env),
        grant_type: 'authorization_code'
      }).toString()
    });
    const data = await response.json().catch(() => null);
    if (response.status >= 400 && response.status < 500) return 'invalid';
    if (!response.ok || typeof data?.id_token !== 'string' || !AUTH_TOKEN.test(data.id_token)) throw new Error('GOOGLE_TOKEN');
    return data.id_token;
  }

  async function handleAuth({ action, authorizationHeader, readBody }) {
    const env = getEnv();
    if (action === 'logout') {
      // 登出：盡量請 Supabase 撤銷這個 session；成不成功都回 204（本機的 token 前端已經清掉）。
      const token = bearerOfHeader(authorizationHeader);
      if (token) {
        authCache.delete(await sha256Hex(token));
        if (authConfigured(env)) {
          await supabaseAuth(env, '/logout?scope=local', { token }).catch(() => null);
        }
      }
      return { status: 204, body: null, headers: { 'Cache-Control': 'no-store' } };
    }

    let body;
    try {
      body = await readBody(AUTH_BODY_MAX_BYTES);
    } catch (error) {
      return {
        status: error?.message === 'BODY_TOO_LARGE' ? 413 : 400,
        body: { error: error?.message === 'BODY_TOO_LARGE' ? '請求內容過大' : 'JSON 格式錯誤' }
      };
    }

    if (!validateAuthPayload(action, body)) {
      return { status: 400, body: { error: '登入請求格式不正確' } };
    }
    if (!authConfigured(env)) {
      return { status: 503, body: { error: 'Google 登入尚未開放' } };
    }

    if (body.provider === 'google' && !googleConfigured(env)) {
      return { status: 503, body: { error: 'Google 登入尚未開放' } };
    }

    try {
      let idToken = '';
      if (body.provider === 'google') {
        idToken = await googleIdToken(env, body.code, body.verifier);
        if (idToken === 'invalid') return { status: 401, body: { error: '登入已失效，請重新用 Google 登入' } };
      }
      const reply = idToken
        ? await supabaseAuth(env, '/token?grant_type=id_token', { body: { provider: 'google', id_token: idToken } })
        : action === 'exchange'
        ? await supabaseAuth(env, '/token?grant_type=pkce', { body: { auth_code: body.code, code_verifier: body.verifier } })
        : await supabaseAuth(env, '/token?grant_type=refresh_token', { body: { refresh_token: body.refreshToken } });
      if (reply.status >= 400 && reply.status < 500) {
        return { status: 401, body: { error: '登入已失效，請重新用 Google 登入' } };
      }
      const session = reply.ok && authSession(reply.data, now());
      if (!session) {
        return { status: 502, body: { error: '登入服務暫時無法使用' } };
      }
      return { status: 200, body: { data: session } };
    } catch {
      return { status: 502, body: { error: '登入服務暫時無法使用' } };
    }
  }

  // jpReleases：這個前端認得日版收錄編號（jp-）。
  async function handleSync({ action, jpReleases = false, authorizationHeader, contentLengthHeader, readBody }) {
    const env = getEnv();
    const CollectionStore = globalThis.CollectionStore;
    const { LIMITS } = CollectionStore;

    // 帶 Authorization 就是 Google 登入：body 不帶 code，鍵由 token 換到的帳號 ID 決定。標頭格式不對直接 401。
    const google = authorizationHeader !== undefined && authorizationHeader !== null;
    const token = google ? bearerOfHeader(authorizationHeader) : '';
    if (google && !token) {
      return { status: 401, body: { error: '登入已失效，請重新用 Google 登入' } };
    }

    const maxBodyBytes = action === 'push' ? LIMITS.fileMaxChars : SYNC_SMALL_BODY_MAX_BYTES;
    const declaredLength = contentLengthHeader !== undefined && contentLengthHeader !== null && contentLengthHeader !== ''
      ? Number(contentLengthHeader)
      : NaN;
    const smallPushDeclared = action === 'push' && Number.isFinite(declaredLength) && declaredLength >= 0 && declaredLength <= SYNC_SMALL_PUSH_DECLARED_BYTES;
    let hash = '';

    // Google 登入的 push 若 body 較大或未知大小（chunked），先驗 token 再讀 2 MB body，避免未授權請求放大 CPU/記憶體負載。
    if (google && action === 'push' && !smallPushDeclared) {
      if (!secondDbConfigured(env) || !authConfigured(env)) {
        return { status: 503, body: { error: '雲端同步尚未開啟' } };
      }
      try {
        hash = await googleSyncKey(env, token);
      } catch {
        return { status: 502, body: { error: '同步服務暫時無法使用' } };
      }
      if (!hash) {
        return { status: 401, body: { error: '登入已失效，請重新用 Google 登入' } };
      }
    }

    let body;
    try {
      body = await readBody(google && action === 'push' && smallPushDeclared ? SYNC_SMALL_PUSH_DECLARED_BYTES : maxBodyBytes);
    } catch (error) {
      return {
        status: error?.message === 'BODY_TOO_LARGE' ? 413 : 400,
        body: { error: error?.message === 'BODY_TOO_LARGE' ? '請求內容過大' : 'JSON 格式錯誤' }
      };
    }

    const keys = Object.keys(body && typeof body === 'object' && !Array.isArray(body) ? body : {}).sort().join();
    const code = google ? '' : CollectionStore.normalizeSyncCode(body?.code);
    const expected = google ? (action === 'push' ? 'items,revision' : '') : (action === 'push' ? 'code,items,revision' : 'code');
    if (keys !== expected || (!google && !code)) {
      return { status: 400, body: { error: '同步碼或請求格式不正確' } };
    }

    if (google && !hash) {
      if (!secondDbConfigured(env) || !authConfigured(env)) {
        return { status: 503, body: { error: '雲端同步尚未開啟' } };
      }
      try {
        hash = await googleSyncKey(env, token);
      } catch {
        return { status: 502, body: { error: '同步服務暫時無法使用' } };
      }
      if (!hash) {
        return { status: 401, body: { error: '登入已失效，請重新用 Google 登入' } };
      }
    }

    let clean = null;
    let revision = 0;
    const currentNow = now();
    if (action === 'push') {
      ({ revision } = body);
      if (
        !Number.isInteger(revision) ||
        revision < 0 ||
        revision > SYNC_REVISION_MAX ||
        !Array.isArray(body.items) ||
        body.items.length > LIMITS.itemsMax
      ) {
        return { status: 400, body: { error: '同步碼或請求格式不正確' } };
      }
      const seen = new Set();
      const rows = [];
      for (const [index, raw] of body.items.entries()) {
        const entry = CollectionStore.normalizeSyncEntry(raw);
        if (!entry) return { status: 400, body: { error: '收藏資料格式不正確', index: index + 1 } };
        if (seen.has(entry.id)) return { status: 400, body: { error: '收藏資料有重複的卡片', index: index + 1 } };
        seen.add(entry.id);
        // 裝置時鐘太超前的時間會讓這筆永遠贏過其他裝置：超過一天就當成現在。
        rows.push(
          Date.parse(entry.updatedAt) > currentNow + CollectionStore.SYNC_FUTURE_MS
            ? CollectionStore.normalizeSyncEntry({ ...entry, updatedAt: new Date(currentNow).toISOString() })
            : entry
        );
      }
      clean = CollectionStore.mergeSync([], rows, currentNow); // 同時清掉過期的墓碑、排好順序
      if (JSON.stringify(clean).length > LIMITS.fileMaxChars) {
        return { status: 413, body: { error: '收藏資料過大' } };
      }
    }

    if (!secondDbConfigured(env) || (google && !authConfigured(env))) {
      return { status: 503, body: { error: '雲端同步尚未開啟' } };
    }
    if (!google) hash = await sha256Hex(code);

    const printingConflict = conflicts => ({
      status: 422,
      body: { error: '雲端收藏包含新版印刷版本資訊，請重新載入頁面後再同步', code: 'SYNC_PRINTING_CONFLICT', ...(conflicts ? { conflicts } : {}) }
    });
    // 沒宣告認得日版收錄的舊分頁（同瀏覽器的新分頁、舊備份都會給它 jp- 編號）會開成別張、把別版的金額寫進來：
    // 讀寫只要碰到日版收錄就回「請重新載入」，它的本機收藏與未同步的修改都保留。沒有日版收錄的帳號不受影響。
    const blocked = items => !jpReleases && Array.isArray(items) && items.some(item => !item?.deleted && CollectionStore.isJpRelease(item));
    if (blocked(clean)) return printingConflict();
    try {
      if (action === 'delete') {
        await supabaseFetch(`/collection_sync?sync_key_hash=eq.${hash}`, {
          db: 'ip2',
          method: 'DELETE',
          headers: { Prefer: 'return=minimal' }
        });
        if (google) {
          // 刪除雲端資料時一併清除該 Google 帳號的玩家回報成交價；資料表尚未建立（404）時不影響既有的收藏刪除。
          await supabaseFetch(`/user_price_reports?account_hash=eq.${hash}`, {
            db: 'ip2',
            method: 'DELETE',
            headers: { Prefer: 'return=minimal' }
          }).catch(error => {
            if (!String(error?.message || '').startsWith('SUPABASE_404')) throw error;
          });
        }
        return { status: 200, body: { data: { deleted: true } } };
      }
      if (action === 'pull') {
        const rows = await supabaseFetch(`/collection_sync?sync_key_hash=eq.${hash}&select=items,revision,updated_at&limit=1`, { db: 'ip2' });
        const row = rows?.[0];
        if (blocked(row?.items)) return printingConflict();
        return {
          status: 200,
          body: {
            data: {
              items: Array.isArray(row?.items) ? row.items : [],
              revision: row?.revision || 0,
              updatedAt: row?.updated_at || null
            }
          }
        };
      }
      const updatedAt = new Date(currentNow).toISOString();
      const conflict = () => ({ status: 409, body: { error: '雲端資料已被另一台裝置更新，請先同步再試一次' } });
      if (revision === 0) {
        try {
          await supabaseFetch('/collection_sync', {
            db: 'ip2',
            method: 'POST',
            headers: { Prefer: 'return=minimal' },
            body: JSON.stringify({ sync_key_hash: hash, items: clean, revision: 1, updated_at: updatedAt })
          });
        } catch (error) {
          if (String(error?.message || '').startsWith('SUPABASE_409')) return conflict();
          throw error;
        }
      } else {
        // 相容守門：不讓未更新的舊分頁把雲端既有的印刷編號（printingId）或「明確清掉」的記號（只有 printingAt）覆寫清空，也不允許整份推送在沒有墓碑的情況下靜默刪掉雲端既有活卡。
        // 明確刪除（帶 deleted: true 墓碑）或更換成另一個 printingId 則正常放行。
        const existingRows = await supabaseFetch(
          `/collection_sync?sync_key_hash=eq.${hash}&select=items,revision&limit=1`,
          { db: 'ip2' }
        );
        const currentRow = Array.isArray(existingRows) ? existingRows[0] : null;
        if (blocked(currentRow?.items)) return printingConflict();
        if (!currentRow || currentRow.revision !== revision) return conflict();
        const currentItems = Array.isArray(currentRow.items) ? currentRow.items : [];
        const nextById = new Map(clean.map(entry => [entry.id, entry]));
        let strippedCount = 0;
        const preservedOmitted = [];
        for (const prev of currentItems) {
          if (!prev || prev.deleted || typeof prev.id !== 'string' || !prev.id) continue;
          const hasPrinting = Boolean(prev.printingId || prev.printingAt);
          const next = nextById.get(prev.id);
          if (!next) {
            // 雲端既有活卡在沒有墓碑的情況下被整份推送漏掉：帶 printingId 的卡直接以 422 拒絕覆寫；一般卡保留雲端原列不刪除。
            if (hasPrinting) {
              strippedCount++;
            } else {
              const safePrev = CollectionStore.normalizeSyncEntry(prev);
              if (safePrev && !safePrev.deleted) preservedOmitted.push(safePrev);
            }
            continue;
          }
          if (next.deleted) continue;
          // 印刷選擇比雲端舊、或沒有選擇時間卻和雲端不同：請裝置先拉回來合併，不可直接蓋掉（printingAt 都是 toISOString，可直接比字串）。
          const staleChoice = (next.printingAt || '') < (prev.printingAt || '');
          if (staleChoice || (prev.printingId && next.printingId !== prev.printingId && !(next.printingAt && next.printingId) && next.printingAt === prev.printingAt)) strippedCount++;
        }
        if (strippedCount > 0) {
          return printingConflict(strippedCount);
        }
        const finalClean = preservedOmitted.length
          ? CollectionStore.mergeSync(preservedOmitted, clean, currentNow)
          : clean;
        if (finalClean.length > LIMITS.itemsMax || JSON.stringify(finalClean).length > LIMITS.fileMaxChars) {
          return { status: 413, body: { error: '收藏資料過大' } };
        }
        const rows = await supabaseFetch(
          `/collection_sync?sync_key_hash=eq.${hash}&revision=eq.${revision}&select=revision`,
          {
            db: 'ip2',
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ items: finalClean, revision: revision + 1, updated_at: updatedAt })
          }
        );
        if (!Array.isArray(rows) || !rows.length) return conflict();
      }
      return { status: 200, body: { data: { revision: revision + 1, updatedAt } } };
    } catch {
      return { status: 502, body: { error: '同步服務暫時無法使用' } };
    }
  }

  return {
    configUrl,
    googleClientId,
    handleAuth,
    handleSync,
    googleSyncKey
  };
}
