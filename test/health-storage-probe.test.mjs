import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadApi } from '../providers/read-api.mjs';

// UptimeRobot 監測用 /api/catalog/health?storage=1：只查兩庫容量，不跑整站收錄統計 RPC。
test('catalog/health?storage=1 只回兩庫狀態，不呼叫 catalog_health_snapshot_v2', async () => {
  const paths = [];
  const fetchFn = async input => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    paths.push(url.host + url.pathname);
    if (url.pathname.endsWith('/rpc/db_size_report')) return new Response(JSON.stringify({ databaseBytes: 10 * 1024 * 1024, tables: [] }), { status: 200 });
    return new Response('[]', { status: 200 });
  };
  const env = { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'k', SUPABASE2_URL: 'https://ip2.example.test', SUPABASE2_SERVICE_KEY: 'k2' };
  const api = createReadApi({ env, fetchFn, edgeCache: null });
  const target = 'https://cardseektcg.com/api/catalog/health?storage=1';
  const res = await api.handle('catalog-health', new Request(target), new URL(target), { waitUntil() {} }, env);
  assert.equal(res.status, 200);
  assert.deepEqual((await res.json()).data, { storage: { status: 'ok' }, secondStorage: { status: 'ok' } });
  assert.ok(!paths.some(p => p.includes('catalog_health_snapshot')), '不跑收錄統計');
  assert.deepEqual(paths.sort(), ['ip2.example.test/rest/v1/rpc/db_size_report', 'main.example.test/rest/v1/rpc/db_size_report']);
});
