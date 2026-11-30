import test from 'node:test';
import assert from 'node:assert/strict';
import { pausedProviders, runYugiohImages } from '../scripts/background-job.mjs';

test('CATALOG_SYNC_PAUSE：逗號清單、空白忽略；含 yugioh 時卡圖工作不碰資料庫', async () => {
  assert.deepEqual([...pausedProviders({ CATALOG_SYNC_PAUSE: ' yugioh, yugiohJp ,' })], ['yugioh', 'yugiohJp']);
  assert.equal(pausedProviders({}).size, 0);
  const db = () => { throw new Error('不該查資料庫'); };
  assert.equal((await runYugiohImages({ db, env: { CATALOG_SYNC_PAUSE: 'yugioh' } })).status, 'paused');
});
