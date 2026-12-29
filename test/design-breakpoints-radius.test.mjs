import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const [archive, v2, catalog] = await Promise.all(['look-archive.css', 'look-v2.css', 'catalog-layout.css'].map(read));

test('項目 31 斷點統一：清除殘留 767px／768px 與首頁 1023/1099/1100px 不一致', () => {
  assert.doesNotMatch(v2, /@media\s*\([^)]*(?:max-width:\s*767px|min-width:\s*768px)/, 'look-v2.css 不再有 767px／768px 斷點');
  assert.doesNotMatch(archive, /@media\s*\([^)]*(?:max-width:\s*1023px|max-width:\s*1099px|min-width:\s*1100px|max-width:\s*767px|min-width:\s*768px)/, 'look-archive.css 不再有 1023/1099/1100/767/768px 斷點');
  assert.doesNotMatch(catalog, /@media\s*\([^)]*(?:max-width:\s*1050px|max-width:\s*1100px)/, 'catalog-layout.css 不再有 1050/1100px 斷點');

  // 首頁分欄與 12 欄 Bento 與全站同步在 1000px 切換
  assert.match(archive, /@media \(max-width:999px\)\{\s*html\.look-clean body\[data-view="landing"\] \.ph-split\{/);
  assert.match(archive, /@media \(min-width:1000px\)\{\s*html\.look-clean body\[data-view="landing"\] #homeRails \.bento-grid\{\s*grid-template-columns:repeat\(12,minmax\(0,1fr\)\);/);
  assert.match(archive, /@media \(min-width:1000px\)\{\s*html\.look-clean body\[data-view="landing"\] #homeRails \.bento-grid:has\(\.binder-empty\) \.bento-binder\{/);
});

test('項目 31 留白統一：手機 12px、平板 24px、電腦頂欄與主內容 32px（含遊戲頁頂欄左距 32px 與 1440/1640px 上限）', () => {
  assert.match(archive, /--bp-gutter-mobile:12px;/);
  assert.match(archive, /--bp-gutter-tablet:24px;/);
  assert.match(archive, /--bp-gutter-desktop:32px;/);

  // 761–859px 不再把頂欄左右留白縮回 12px
  const narrowTablet = v2.match(/@media \(min-width:761px\) and \(max-width:859px\)\{([^}]*\}[^}]*)*?\n\}/)?.[0] || '';
  assert.doesNotMatch(narrowTablet, /header\.top \.wrap\{padding-inline:var\(--s3\)\}/);

  // 遊戲頁頂欄左右對齊 32px，不再左側固定 12px；Logo 欄保留寬度同步扣掉 20px 使搜尋框左緣精準對齊卡牆
  assert.match(v2, /body\[data-side\] header\.top \.wrap\{max-width:var\(--shell-max\);padding-inline:var\(--s6\)\}/);
  assert.match(v2, /body\[data-side\] header\.top \.bar>\.brand\{flex:none;min-width:calc\(var\(--side-w\) - var\(--s4\)\)\}/);
  assert.doesNotMatch(v2, /body\[data-side\] header\.top \.bar>\.brand\{[^}]*var\(--s6\) - var\(--s3\)/);

  // 三段頁框與 1440 / 1640 上限
  assert.match(archive, /@media \(max-width:760px\)\{[\s\S]*#modal \.detail-bar,\s*html\.look-clean #modal #detail\{padding-inline:var\(--bp-gutter-mobile\)\}/);
  assert.match(archive, /@media \(min-width:761px\) and \(max-width:999px\)\{[\s\S]*padding-inline:var\(--bp-gutter-tablet\)/);
  assert.match(archive, /@media \(min-width:1000px\)\{[\s\S]*max-width:1440px;padding-inline:var\(--bp-gutter-desktop\)/);
  assert.match(archive, /@media \(min-width:1600px\)\{[\s\S]*max-width:1640px/);
});

test('項目 31 圓角統一：0 / 6 / 10 / 14px 四階紙卡系統，嚴格保留像素方角 0px', () => {
  assert.match(archive, /--btn-r:0;/);
  assert.match(archive, /--cs-r-0:0px;/);
  assert.match(archive, /--cs-r-sm:6px;/);
  assert.match(archive, /--cs-r-card:10px;/);
  assert.match(archive, /--cs-r-panel:14px;/);
  assert.match(archive, /--lc-r-sm:var\(--cs-r-sm\);/);
  assert.match(archive, /--lc-r-md:var\(--cs-r-card\);/);

  // 卡片與卡圖收斂至 10px（--cs-r-card），不再由 catalog-layout.css 15px!important 鎖死
  assert.doesNotMatch(catalog, /border-radius:15px!important/);
  assert.match(archive, /\.cards \.card:not\(\.card-list\)\{[^}]*border-radius:var\(--cs-r-card\)/);
  assert.match(v2, /\.cards \.card:not\(\.card-list\) \.art img\{border-radius:var\(--cs-r-card,10px\)\}/);
  assert.match(archive, /\.cards \.card:not\(\.card-list\) \.art img[\s\S]*?border-radius:var\(--cs-r-card\)/);
  assert.match(archive, /\.cards \.card\.card-list \.art img[\s\S]*?border-radius:var\(--cs-r-sm\)/);
  assert.match(archive, /\.franchise-chip:not\(\.work-card\),/);
  assert.match(archive, /#homeFranchises \.work-card\{[^}]*border-radius:var\(--cs-r-card\)/);
  assert.match(archive, /#detail \.detail-art\{[^}]*border-radius:var\(--cs-r-card\)/);
  assert.match(archive, /#trendsSection \.trend-card\{[^}]*border-radius:var\(--cs-r-card\)/);
  assert.match(archive, /\.prize-card\{[^}]*border-radius:var\(--cs-r-card\)/);

  // 大面板、Bento、頁尾與置中視窗收斂至 14px（--cs-r-panel）
  assert.match(archive, /#homeRails \.bento-tile\{[^}]*border-radius:var\(--cs-r-panel\)/);
  assert.match(archive, /\.brand-footer\{[^}]*border-radius:var\(--cs-r-panel\)/);
  assert.match(v2, /#modal\[data-mode="dialog"\]\.open \.dialog\{[^}]*border-radius:var\(--cs-r-panel,14px\);clip-path:inset\(0 round var\(--cs-r-panel,14px\)\)/);

  // 像素按鈕、側板、手機底欄與搜尋框嚴格維持 0px，頭像維持圓形
  assert.match(archive, /html\.look-clean #modal\[data-mode="panel"\] \.dialog\{border-radius:var\(--cs-r-0\)\}/);
  assert.match(archive, /html\.look-clean body\[data-view\] nav\.bottom button\{border-radius:0\}/);
  assert.match(archive, /html\.look-clean body\[data-view\] header\.top \.account-btn\{border-radius:50%\}/);
});
