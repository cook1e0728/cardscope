import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const uiSource = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
const lookV2Css = await readFile(new URL('../look-v2.css', import.meta.url), 'utf8');
const catalogCss = await readFile(new URL('../catalog-layout.css', import.meta.url), 'utf8');
const lookCleanCss = await readFile(new URL('../look-clean.css', import.meta.url), 'utf8');
const priceMoversJs = await readFile(new URL('../price-movers.js', import.meta.url), 'utf8');
const sideNavJs = await readFile(new URL('../side-nav.js', import.meta.url), 'utf8');
const marketEventsJs = await readFile(new URL('../market-events.js', import.meta.url), 'utf8');

function extractFn(source, fnName) {
  const start = source.indexOf(`function ${fnName}(`);
  assert.notEqual(start, -1, `missing function ${fnName}`);
  let depth = 0, i = source.indexOf('{', start);
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') { if (--depth === 0) break; }
  }
  return source.slice(start, i + 1);
}

function makeUiSandbox() {
  const fnCode = [
    'cardGameId',
    'cardRarityRaw',
    'rarityInfo',
    'formatCardCopyText',
    'detailSubname',
    'cardMetadataRows',
    'officialRulesLink',
    'cardTextBlock',
    'parallelLabel',
    'cardParallelLabel',
    'cardParallelBadge'
  ].map(name => extractFn(uiSource, name)).join('\n') +
    '\nconst printedEnglish = () => \'\';' +
    '\nconst setCodeText = value => /^unspecified$/i.test(String(value || \'\').trim()) ? \'\' : String(value || \'\');' +
    '\nconst cardOpenId = card => card?.id;';
  const sandbox = {
    window: {},
    t: (k, v) => v ? String(k).replace(/\{(\w+)\}/g, (m, n) => Object.prototype.hasOwnProperty.call(v, n) ? String(v[n]) : m) : k,
    zhParts: v => {
      const s = String(v || '').trim();
      return { name: s, note: '' };
    },
    original: c => String(c?.nameJa || c?.nameEn || c?.nameKo || '').trim(),
    name: c => String(c?.nameZh || c?.nameJa || c?.nameEn || '').trim(),
    image: c => c?.imageUrl || '',
    e: v => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]))
  };
  vm.runInNewContext(fnCode, sandbox);
  return sandbox;
}

test('formatCardCopyText builds clean card name + set code + number + rarity string', () => {
  const s = makeUiSandbox();
  assert.equal(
    s.formatCardCopyText(
      { id: 'pk-1', game: 'pokemon', nameZh: '月亮伊布ex', nameJa: 'ブラッキーex', officialCardNumber: '217', rarity: 'SAR' },
      { localSetCode: 'SV8a', localCardNumber: '217', rarity: 'SAR' }
    ),
    '月亮伊布ex SV8a 217 SAR'
  );
  // 航海王卡號本身已含系列碼前綴，不重複印出系列碼
  assert.equal(
    s.formatCardCopyText(
      { id: 'op-1', game: 'onepiece', nameZh: '蒙其・D・魯夫', officialCardNumber: 'OP05-119', rarity: 'SEC' },
      { localSetCode: 'OP05', localCardNumber: 'OP05-119', rarity: 'SEC' }
    ),
    '蒙其・D・魯夫 OP05-119 SEC'
  );
  // 無中文名時退回原名，無稀有度或 NONE 時不附稀有度
  assert.equal(
    s.formatCardCopyText(
      { id: 'ygo-1', game: 'yugioh', nameEn: 'Blue-Eyes White Dragon', officialCardNumber: '89631139', rarity: 'NONE' },
      { localSetCode: 'LOB', localCardNumber: 'LOB-001', rarity: 'NONE' }
    ),
    'Blue-Eyes White Dragon LOB-001'
  );
  assert.match(uiSource, /window\.formatCardCopyText=formatCardCopyText/);
});

test('detailSubname hides duplicate line when nameZh equals original name', () => {
  const s = makeUiSandbox();
  assert.equal(s.detailSubname({ nameZh: '孫悟空', nameJa: '孫悟空' }), '');
  assert.equal(s.detailSubname({ nameZh: ' 孫悟空 ', nameJa: '孫悟空' }), '');
  assert.equal(s.detailSubname({ nameZh: '皮卡丘', nameJa: 'ピカチュウ' }), 'ピカチュウ');
  assert.equal(s.detailSubname({ nameZh: '', nameJa: 'ピカチュウ' }), '');
});

test('cardMetadataRows renders existing Pokemon and Yu-Gi-Oh metadata attributes', () => {
  const s = makeUiSandbox();
  const pkHtml = s.cardMetadataRows({ metadata: { supertype: 'Pokémon', subtypes: ['Basic', 'ex'] } });
  assert.match(pkHtml, /<dt>類型<\/dt><dd>Pokémon（Basic、ex）<\/dd>/);
  const ygoHtml = s.cardMetadataRows({ metadata: { type: 'Normal Monster', race: 'Dragon', attribute: 'LIGHT' } });
  assert.match(ygoHtml, /<dt>種類<\/dt><dd>Normal Monster<\/dd>/);
  assert.match(ygoHtml, /<dt>種族／分類<\/dt><dd>Dragon<\/dd>/);
  assert.match(ygoHtml, /<dt>屬性<\/dt><dd>LIGHT<\/dd>/);
  assert.equal(s.cardMetadataRows({ metadata: {} }), '');
});

test('cardTextBlock removes negative empty copy, officialRulesLink links official sourceUrl, and cardTextBlock uses h3 heading', () => {
  const s = makeUiSandbox();
  assert.equal(s.cardTextBlock({ metadata: {} }, {}), '');
  assert.equal(s.officialRulesLink({ metadata: {} }, {}), '');
  const linkHtml = s.officialRulesLink({ metadata: {} }, { sourceUrl: 'https://www.pokemon-card.com/card-search/details.php/card/1' });
  assert.match(linkHtml, /技能與規則見官方卡表/);
  assert.doesNotMatch(linkHtml, /沒有提供卡面技能文字/);
  const textHtml = s.cardTextBlock({ metadata: { effectText: 'Draw 2 cards.' } }, {});
  assert.match(textHtml, /<h3 class="dpanel-title">卡片文字<\/h3>/);
});

test('cardParallelBadge flags alt-art and parallel cards from existing fields', () => {
  const s = makeUiSandbox();
  assert.match(
    s.cardParallelBadge({ id: 'onepiece-op05-119-p1', game: 'onepiece', printings: [{ cardId: 'onepiece-op05-119-p1', imageUrl: 'https://example.com/OP05-119_p1.png' }] }),
    /card-alt-badge.*異圖 1/
  );
  assert.equal(
    s.cardParallelBadge({ id: 'pokemon-sv8a-217', game: 'pokemon', printings: [{ cardId: 'pokemon-sv8a-217', imageUrl: 'https://example.com/217.png' }] }),
    ''
  );
});

test('accessibility, layout, contrast and copy fixes stay intact across UI assets', () => {
  // A1: #cardZoom uses installDialogFocus and sets #modal inert
  assert.match(uiSource, /installDialogFocus\?\.\(zoom/);
  assert.match(uiSource, /setZoomModalInert\(true\)/);
  assert.match(uiSource, /setZoomModalInert\(false\)/);
  // A3: detail-art only gets role="button" and tabindex="0" when image exists
  assert.match(uiSource, /const artAttrs=detailImageUrl\?`role="button" tabindex="0"/);
  // A4: #a11yLive announcement helper
  assert.match(uiSource, /getElementById\('a11yLive'\)/);
  // A7: #syncDialog tracks opener and restores focus with fallback
  assert.match(uiSource, /function restoreSyncDialogFocus\(\)/);
  // A8: no duplicate tabindex/role=button on .card-reference; price-movers thumbnail uses alt=""
  assert.doesNotMatch(uiSource, /class="card-price card-reference"[^>]*tabindex="0"/);
  assert.doesNotMatch(uiSource, /class="card-price card-reference"[^>]*role="button"/);
  assert.match(priceMoversJs, /image\(row\.imageUrl,''\)/);
  // A5: side-nav heading h2 + tablist aria-controls
  assert.match(sideNavJs, /doc\.createElement\('h2'\)/);
  assert.match(sideNavJs, /aria-controls/);
  // U5: chest copy without star/quantity wording
  assert.doesNotMatch(uiSource, /卡片上的星號與張數/);
  assert.doesNotMatch(uiSource, /在卡片上按 ☆ 就會收在這裡/);
  // U8: filtered empty state with clear button
  assert.match(uiSource, /目前篩選沒有符合的卡/);
  assert.match(uiSource, /data-clear-filters/);
  // U9: market-events 429 retry
  assert.match(marketEventsJs, /查詢太頻繁，請一分鐘後再試。/);
  assert.match(marketEventsJs, /rails-retry/);
  // U10: suggest uses swap-hidden and suggestReason
  assert.match(uiSource, /data-img-error="swap-hidden"><span class="ss-noimg"/);
  assert.match(uiSource, /suggestReason\(meta\.suggestion\?\.reason\)/);
  // U7: 375px .card-reference wrapping, sticky header kept, mobile sort first, 1000-1799px single column .shop-columns
  assert.doesNotMatch(lookV2Css, /header\.top:has\(\.account-menu:not\(\[hidden\]\)\)\{position:relative/);
  assert.match(lookV2Css, /#cardControls \.filter-field:has\(#cardSort\)\{order:1\}/);
  assert.match(lookV2Css, /@media \(min-width:761px\) and \(max-width:999px\),\(min-width:1800px\)\{\.shop-columns/);
  // A2/A6: selected channel focus-visible outline kept, skip-link & #heroHint & slider track contrast fixed
  assert.doesNotMatch(lookV2Css, /#channels \.channel\[data-ip\]\.on\{outline:none/);
  assert.match(catalogCss, /body\[data-view="landing"\] \.skip-link\{background:#F6F1E6/);
  assert.match(lookCleanCss, /body\[data-view="landing"\] #heroHint\{color:#FFB4AB\}/);
  assert.match(catalogCss, /::-webkit-slider-runnable-track\{height:10px;border-radius:5px;background:#9B9283\}/);
});
