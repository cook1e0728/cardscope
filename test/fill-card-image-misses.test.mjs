import test from 'node:test';
import assert from 'node:assert/strict';
import { fillMisses, imageKeyForMiss } from '../scripts/fill-card-image-misses.mjs';

const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const OK_URL = 'https://asia-tc.onepiece-cardgame.com/images/cardlist/card/OP18-001_p1.png?261016';

test('imageKeyForMiss: miss/ 換成 img/，其他前綴不處理', () => {
  assert.equal(imageKeyForMiss('miss/asia-tc.onepiece-cardgame.com/a.png'), 'img/asia-tc.onepiece-cardgame.com/a.png');
  assert.equal(imageKeyForMiss('img/x.png'), null);
});

test('fillMisses: token 沒有 R2 權限就略過，不丟錯', async () => {
  const logs = [];
  const r = await fillMisses({ accountId: 'a', token: 't', fetchFn: async () => new Response('{}', { status: 403 }), log: m => logs.push(m) });
  assert.equal(r.skipped, true);
  assert.match(logs[0], /R2 權限/);
});

test('fillMisses: 抓到圖就 PUT 到 img/，不合法網址不抓；兩個記號都刪掉', async () => {
  const calls = [];
  const fetchFn = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    calls.push([method, String(url)]);
    if (String(url).includes('/objects?prefix=')) return Response.json({ result: [{ key: 'miss/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP18-001_p1.png' }, { key: 'miss/evil' }] });
    if (method === 'GET' && String(url).endsWith(encodeURIComponent('miss/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP18-001_p1.png'))) return new Response(OK_URL);
    if (method === 'GET' && String(url).endsWith(encodeURIComponent('miss/evil'))) return new Response('https://evil.example.com/x.png');
    if (String(url) === OK_URL) return new Response(png, { headers: { 'Content-Type': 'image/png' } });
    return new Response('{}');
  };
  const r = await fillMisses({ accountId: 'a', token: 't', fetchFn, log: () => {}, sleep: async () => {} });
  assert.deepEqual([r.filled, r.failed], [1, 1]);
  const puts = calls.filter(c => c[0] === 'PUT');
  assert.equal(puts.length, 1);
  assert.ok(puts[0][1].endsWith(encodeURIComponent('img/asia-tc.onepiece-cardgame.com/images/cardlist/card/OP18-001_p1.png')));
  assert.equal(calls.filter(c => c[0] === 'DELETE').length, 2);
  assert.ok(!calls.some(c => c[1].startsWith('https://evil.example.com')), '不合法網址不抓');
});
