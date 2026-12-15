import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const between = (src, start, end) => { const i = src.indexOf(start); assert.ok(i >= 0, start); return src.slice(i, src.indexOf(end, i)); };

test('日版官網商品圖走 Cloudflare 320 寬縮圖，其他來源不動', async () => {
  const band = await read('series-band.js');
  const thumb = new Function(`${between(band, 'const thumb=', '\n')}; return thumb;`)();
  const jp = 'https://www.pokemon-card.com/products/2021/images/S9_collectionfile_ryoumen.png';
  assert.equal(thumb(jp), `/cdn-cgi/image/width=320,fit=scale-down,format=auto/${jp}`);
  for (const other of ['https://asia.pokemon-card.com/tw/x.png', 'https://evil.example/https://www.pokemon-card.com/a.png', null, ''])
    assert.equal(thumb(other), other);
});

test('縮圖失敗時 retry-type 先改載原圖，原圖再失敗才走原本的重試', async () => {
  const ui = await read('ui-actions.js');
  const FAILED = new Function('setTimeout', `${between(ui, 'const FAILED=', '\n  // error and load')}; return FAILED;`)(() => {});
  const jp = 'https://www.pokemon-card.com/products/2020/images/SP2_box.jpg';
  const img = { src: `https://cardseektcg.com/cdn-cgi/image/width=320,fit=scale-down,format=auto/${jp}`, dataset: {}, style: {} };
  FAILED['retry-type'](img);
  assert.equal(img.src, jp);
  assert.equal(img.dataset.retried, undefined);
  FAILED['retry-type'](img);
  assert.equal(img.dataset.retried, '1');
});
