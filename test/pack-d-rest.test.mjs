import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const [indexHtml, showcaseJs, showcaseCss, moversJs, railsJs] = await Promise.all([
  read('index.html'),
  read('look-showcase.js'),
  read('look-showcase.css'),
  read('price-movers.js'),
  read('home-rails.js')
]);

test('U5：look-showcase.js 導覽文案改為右下角像素寶箱，無過時的 ☆ 與張數說法', () => {
  const stepBlock = showcaseJs.slice(showcaseJs.indexOf('const stepDefs='), showcaseJs.indexOf('const setTourInert='));
  assert.ok(stepBlock.length > 0, '應找到 stepDefs 區塊');
  assert.match(stepBlock, /右下角的像素寶箱/, '第三步應說明卡片右下角的像素寶箱');
  assert.doesNotMatch(showcaseJs, /☆/, 'look-showcase.js 不應殘留過時的 ☆');
  assert.doesNotMatch(showcaseJs, /張數/, 'look-showcase.js 不應殘留過時的張數說法');
});

test('U7：手機首頁 .cs1-strip 只有一張卡時使用 :only-child 置中、不傾斜、不位移，三張卡樣式保留', () => {
  const mobileBlock = showcaseCss.slice(showcaseCss.indexOf('@media (max-width:760px){'));
  assert.match(mobileBlock, /\.cs1-strip \.cs1-card:nth-child\(1\)\{rotate:-10deg;translate:14px 10px;z-index:1\}/);
  assert.match(mobileBlock, /\.cs1-strip \.cs1-card:nth-child\(2\)\{width:100px;z-index:2\}/);
  assert.match(mobileBlock, /\.cs1-strip \.cs1-card:nth-child\(3\)\{rotate:10deg;translate:-14px 10px;z-index:1\}/);
  assert.match(mobileBlock, /\.cs1-strip \.cs1-card:only-child\{[^}]*rotate:(?:none|0deg)[^}]*translate:none/);
});

test('U10：index.html 的 Chiron Hei HK text= 字集涵蓋 .hero-intro h1 與所有導覽標題且無多餘字', () => {
  const linkMatch = indexHtml.match(/href="(https:\/\/fonts\.googleapis\.com\/css2\?family=Chiron\+Hei\+HK[^"]+)"/);
  assert.ok(linkMatch, 'index.html 應載入 Chiron Hei HK Google Fonts');
  const rawUrl = linkMatch[1];
  const rawTextParam = rawUrl.match(/[?&]text=([^&]+)/)?.[1];
  assert.ok(rawTextParam, 'Chiron Hei HK 請求應帶 text= 參數');
  assert.equal(rawTextParam, encodeURIComponent(decodeURIComponent(rawTextParam)), 'text= 參數應正確做 URL 編碼');

  const subsetChars = new Set([...decodeURIComponent(rawTextParam)]);

  const h1Match = indexHtml.match(/<div class="hero-intro"><h1>([^<]+)<\/h1>/);
  assert.ok(h1Match, '應找到 .hero-intro h1 文字');

  const stepBlock = showcaseJs.slice(showcaseJs.indexOf('const stepDefs='), showcaseJs.indexOf('const setTourInert='));
  const tourTitles = [...stepBlock.matchAll(/h:(?:t\(')?'?([^']+)'/g)].map(m => m[1]);
  assert.ok(tourTitles.length >= 4, '應抓到所有導覽步驟標題');

  const allTitles = [h1Match[1], ...tourTitles];
  const expectedChars = new Set([...allTitles.join('')].filter(ch => !/\s/.test(ch)));

  const missing = [...expectedChars].filter(ch => !subsetChars.has(ch));
  const extra = [...subsetChars].filter(ch => !expectedChars.has(ch));
  assert.deepEqual(missing, [], `Chiron Hei HK text= 缺少字元：${missing.join('')}`);
  assert.deepEqual(extra, [], `Chiron Hei HK text= 有多餘無關字元：${extra.join('')}`);
});

test('A8：home-rails.js 最熱與本彈大獎縮圖使用 alt=""，避免螢幕閱讀器重複念卡名', () => {
  const ctx = {infoTip: () => '', setTimeout: () => 0};
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(moversJs, ctx);
  vm.runInContext(railsJs, ctx);

  const hotHtml = ctx.homeRails.hotPanel({
    rows: [{cardId: 'p-1', name: '皮卡丘', cardNumber: '001/100', seriesCode: 'SV1', game: 'pokemon', imageUrl: 'https://img.example/1.png'}],
    meta: {windowDays: 7}
  });
  assert.match(hotHtml, /<div class="trend-image"><img src="https:\/\/img\.example\/1\.png" alt="" /);

  const prizeHtml = ctx.homeRails.trendingPanel({
    pinned: [],
    games: [{game: 'onepiece', seriesName: 'OP-17', data: [{cardId: 'op-1', name: '魯夫', cardNumber: 'OP17-001', rarity: 'SEC', game: 'onepiece', imageUrl: 'https://img.example/2.png'}]}],
    meta: {windowDays: 90}
  });
  assert.match(prizeHtml, /<div class="trend-image"><img src="https:\/\/img\.example\/2\.png" alt="" /);
});
