import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const read = name => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
const [html, ui, v2] = await Promise.all(['index.html', 'ui-enhancements.js', 'look-v2.css'].map(read));
const appSource = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]).join('\n').split('async function init()')[0];

function makeDom() {
  const byId = new Map();
  const node = (id = '') => {
    const kids = new Map(), attrs = new Map(), classes = new Set();
    const n = {
      id, value: 'all', innerHTML: '', textContent: '', style: { setProperty() {} }, dataset: {}, children: [], hidden: false, disabled: false, isConnected: true, open: false,
      parentElement: { style: { setProperty() {} }, classList: { contains: () => true, toggle() {}, add() {}, remove() {} }, querySelector: () => ({}), querySelectorAll: () => [] },
      classList: { toggle() {}, add: name => classes.add(name), remove: name => classes.delete(name), contains: name => classes.has(name) },
      setAttribute: (name, value) => attrs.set(name, String(value)), removeAttribute: name => attrs.delete(name), getAttribute: name => (attrs.has(name) ? attrs.get(name) : null),
      append(...args) { for (const child of args) if (child?.id) byId.set(child.id, child); }, prepend() {}, before() {}, after() {}, remove() {}, insertAdjacentElement() {}, appendChild: child => { if (child?.id) byId.set(child.id, child); return child; },
      insertAdjacentHTML(_pos, markup) { this.innerHTML += markup; },
      focus() {}, click() {}, scrollIntoView() {}, closest: () => null, contains: () => false, replaceChildren() {},
      getBoundingClientRect: () => ({ top: 0, left: 0, right: 100, bottom: 100, width: 100, height: 100 }), addEventListener() {}, removeEventListener() {}, querySelectorAll: () => [],
      querySelector(selector) { if (!kids.has(selector)) kids.set(selector, node()); return kids.get(selector); }
    };
    if (id) byId.set(id, n);
    return n;
  };
  for (const id of ['browseRegion', 'channels', 'productCategories', 'series', 'selectedProduct', 'cardsTitle', 'cardsMeta', 'cardTools', 'cards', 'loadMore', 'filterSummary', 'rarityFilter', 'priceFilter', 'cardSort', 'notice', 'modal', 'detail', 'status', 'detailPos']) node(id);
  const body = node('body'), head = node('head');
  const document = { body, head, title: '', activeElement: null, getElementById: id => byId.get(id) || null, createElement: () => node(), createElementNS: () => node(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, removeEventListener() {} };
  return { document, node, byId };
}

function harness({ relatedPayload }) {
  const dom = makeDom();
  const context = vm.createContext({
    document: dom.document,
    console,
    fetch: async () => ({ ok: true, json: async () => relatedPayload }),
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    setTimeout: () => 1,
    clearTimeout() {},
    Blob,
    URL,
    URLSearchParams,
    localStorage: { getItem: () => null, setItem() {} },
    addEventListener() {},
    innerWidth: 1200,
    innerHeight: 900,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    confirm: () => true,
    location: { origin: 'http://localhost', search: '' }
  });
  context.window = context;
  context.cardHref = (game, id) => `/?game=${encodeURIComponent(game)}&card=${encodeURIComponent(id)}`;
  vm.runInContext(appSource, context);
  vm.runInContext(ui, context);
  vm.runInContext("C={games:[{id:'pokemon',nameZh:'寶可夢'}],series:[],cards:[]};game='pokemon'", context);
  return { ...dom, context, run: code => vm.runInContext(code, context) };
}

test('mountRelatedCards：依序繪製 7 個區塊標題、目前卡標記這張且不是連結、圖片 lazy＋尺寸、連結用 cardHref', async () => {
  const rec = (id, num, rarity, nameZh, reason, extra = {}) => ({
    id, canonicalId: id, game: 'pokemon', seriesId: 'pokemon-ja-sv2a', officialCardNumber: num,
    nameZh, rarity, imageUrl: `https://img.test/${id}.jpg`, reason, ...extra
  });
  const payload = {
    data: [
      rec('c-168', '168', 'AR', '小火龍', 'strip', { illustrator: 'miki kudo' }),
      rec('c-169', '169', 'AR', '火恐龍', 'strip', { illustrator: 'miki kudo' }),
      rec('c-201', '201', 'SAR', '噴火龍ex', 'strip', { illustrator: 'miki kudo', current: true }),
      rec('c-166', '166', 'AR', '妙蛙種子', 'set-strip', { strip: 0, illustrator: 'Yoriyuki Ikegami' }),
      rec('c-167', '167', 'AR', '妙蛙草', 'set-strip', { strip: 0, illustrator: 'Yoriyuki Ikegami' }),
      rec('c-200', '200', 'SAR', '妙蛙花ex', 'set-strip', { strip: 0, illustrator: 'Yoriyuki Ikegami' }),
      rec('c-170', '170', 'AR', '傑尼龜', 'set-strip', { strip: 1, illustrator: 'Mitsuhiro Arita' }),
      rec('c-171', '171', 'AR', '卡咪龜', 'set-strip', { strip: 1, illustrator: 'Mitsuhiro Arita' }),
      rec('c-202', '202', 'SAR', '水箭龜ex', 'set-strip', { strip: 1, illustrator: 'Mitsuhiro Arita' }),
      rec('g-1', '199', 'SAR', '比雕ex', 'group', { groupLabel: '151 關都圖鑑' }),
      rec('c-203', '203', 'SAR', '胡地ex', 'same-rarity'),
      rec('c-006', '006', 'RR', '噴火龍ex', 'same-name')
    ],
    meta: {
      prev: rec('c-200', '200', 'SAR', '妙蛙花ex', undefined),
      next: rec('c-202', '202', 'SAR', '水箭龜ex', undefined)
    }
  };
  const h = harness({ relatedPayload: payload });
  const box = h.node();
  const host = h.node();
  box.querySelector = sel => (sel === '.detail-flow-main' ? host : null);
  host.querySelector = () => null;
  h.context.__box = box;
  h.context.__cur = { id: 'c-201', game: 'pokemon', nameZh: '噴火龍ex', rarity: 'SAR' };
  await h.run("mountRelatedCards(__box, 'c-201', () => false, { card: __cur, seriesName: '寶可夢卡牌151', rarity: 'SAR' })");

  const htmlOut = host.innerHTML;
  const expectedOrder = [
    '你可能有興趣',
    '同一組插畫',
    '畫家 <button type="button" class="illustrator-link" data-illustrator-search="miki kudo">miki kudo</button> · 3 張',
    '整組展示',
    '←\u00A0上一張\u00A0200',
    '下一張\u00A0202\u00A0→',
    '這套還有2組插畫',
    '同一套裡其他畫家的連圖插畫',
    '畫家 <button type="button" class="illustrator-link" data-illustrator-search="Yoriyuki Ikegami">Yoriyuki Ikegami</button>',
    '畫家 <button type="button" class="illustrator-link" data-illustrator-search="Mitsuhiro Arita">Mitsuhiro Arita</button>',
    '社群公認對卡',
    '151 關都圖鑑',
    '同稀有度',
    '寶可夢卡牌151 的其他 SAR',
    '噴火龍ex 的其他版本',
    '同一套裡的不同稀有度'
  ];
  let pos = -1;
  for (const snippet of expectedOrder) {
    const nextPos = htmlOut.indexOf(snippet);
    assert.ok(nextPos > pos, `missing or out-of-order snippet: ${snippet}`);
    pos = nextPos;
  }
  assert.doesNotMatch(htmlOut, /class="recs-lede"/, 'subtitle paragraph removed from related section');
  assert.match(htmlOut, /id="detailRelatedTitle" title="依這張卡的系列、稀有度、畫家與進化關係挑出來的，不是廣告。"/, 'subtitle kept as tooltip');
  assert.ok(!htmlOut.includes('並排看最有感'), '「並排看最有感」 wording removed');
  assert.ok(!ui.includes('並排看最有感'), '「並排看最有感」 no longer in ui-enhancements.js');
  assert.equal((htmlOut.match(/class="strip-showcase-btn"/g) || []).length, 3, 'showcase button on main strip and both otherStrips');

  // 當前卡是 div.here，不是 <a> 連結
  assert.match(htmlOut, /<div class="rec-strip-item here" aria-current="page">[^]*?噴火龍ex/);
  assert.doesNotMatch(htmlOut, /<a[^>]*data-arg="c-201"/);
  assert.match(htmlOut, /href="\/\?game=pokemon&amp;card=c-168" data-do="openCard" data-arg="c-168"/);
  assert.match(htmlOut, /loading="lazy" width="220" height="307"/);
  assert.match(htmlOut, /loading="lazy" width="76" height="106"/);
  assert.match(htmlOut, /loading="lazy" width="40" height="56"/);
  assert.match(htmlOut, /loading="lazy" width="140" height="195"/);
});

test('mountRelatedCards：全空時不畫；只有一側上下張時只畫有資料的那側；外部字串全跳脫', async () => {
  const emptyH = harness({ relatedPayload: { data: [], meta: { prev: null, next: null } } });
  const box1 = emptyH.node(), host1 = emptyH.node();
  box1.querySelector = sel => (sel === '.detail-flow-main' ? host1 : null);
  host1.querySelector = () => null;
  emptyH.context.__box = box1;
  await emptyH.run("mountRelatedCards(__box, 'x', () => false, {})");
  assert.equal(host1.innerHTML, '');

  const HOSTILE = '<img src=x onerror=1>"\'&';
  const hostileH = harness({
    relatedPayload: {
      data: [{
        id: 'h1', canonicalId: 'h1', game: 'pokemon', officialCardNumber: HOSTILE,
        nameZh: HOSTILE, rarity: HOSTILE, imageUrl: 'javascript:alert(1)',
        reason: 'strip', illustrator: HOSTILE
      }, {
        id: 'h2', canonicalId: 'h2', game: 'pokemon', officialCardNumber: '2',
        nameZh: '卡2', rarity: 'AR', imageUrl: 'https://img.test/2.jpg',
        reason: 'strip', illustrator: HOSTILE, current: true
      }],
      meta: {
        prev: { id: 'p1', game: 'pokemon', officialCardNumber: '001', nameZh: HOSTILE, rarity: 'AR', imageUrl: 'https://img.test/p.jpg' },
        next: null
      }
    }
  });
  const box2 = hostileH.node(), host2 = hostileH.node();
  box2.querySelector = sel => (sel === '.detail-flow-main' ? host2 : null);
  host2.querySelector = () => null;
  hostileH.context.__box = box2;
  hostileH.context.__cur = { id: 'h2', game: 'pokemon', nameZh: HOSTILE, rarity: 'AR' };
  await hostileH.run("mountRelatedCards(__box, 'h2', () => false, { card: __cur, seriesName: " + JSON.stringify(HOSTILE) + " })");

  const out = host2.innerHTML;
  assert.ok(!out.includes('<img src=x'), 'hostile markup escaped');
  assert.ok(!/javascript:/i.test(out), 'javascript URL rejected');
  assert.ok(out.includes('←\u00A0上一張\u00A0001'));
  assert.ok(!out.includes('下一張'));
});

test('look-v2.css .detail-related 遵守設計規則（無圓角、無陰影、2px 上線、reduced-motion）', () => {
  const start = v2.indexOf('/* ===== 11.');
  assert.ok(start > 0, 'look-v2.css contains section 11 for .detail-related');
  const sec = v2.slice(start);
  assert.match(sec, /border-top:2px solid var\(--v2-ink\)/);
  assert.match(sec, /border-radius:0/);
  assert.match(sec, /box-shadow:none/);
  assert.match(sec, /@media \(prefers-reduced-motion:reduce\)/);
  assert.match(sec, /@media \(hover:hover\) and \(pointer:fine\)/);
});

test('mountRelatedCards：插在 #detailPrice 之後（卡面文字與收合區之前）', async () => {
  const payload = {
    data: [
      { id: 'c-1', game: 'pokemon', officialCardNumber: '001', nameZh: '卡1', rarity: 'AR', imageUrl: 'https://img.test/1.jpg', reason: 'strip', illustrator: 'A' },
      { id: 'c-2', game: 'pokemon', officialCardNumber: '002', nameZh: '卡2', rarity: 'AR', imageUrl: 'https://img.test/2.jpg', reason: 'strip', illustrator: 'A', current: true }
    ],
    meta: { prev: null, next: null }
  };
  const h = harness({ relatedPayload: payload });
  const order = ['detail-key-facts', 'detailPrice', 'dpanel-text', 'dpanel-more'];
  const priceNode = h.node('detailPrice');
  priceNode.insertAdjacentHTML = (pos, markup) => {
    assert.equal(pos, 'afterend');
    assert.match(markup, /class="detail-related recs"/);
    order.splice(order.indexOf('detailPrice') + 1, 0, 'detail-related');
  };
  const box = h.node(), host = h.node();
  box.querySelector = sel => (sel === '.detail-flow-main' ? host : null);
  host.querySelector = sel => (sel === '#detailPrice' ? priceNode : null);
  host.insertAdjacentHTML = () => { assert.fail('should insert right after #detailPrice, not at end'); };
  h.context.__box = box;
  await h.run("mountRelatedCards(__box, 'c-2', () => false, {})");
  assert.deepEqual(order, ['detail-key-facts', 'detailPrice', 'detail-related', 'dpanel-text', 'dpanel-more']);
});

test('整組展示鈕：只在有 ≥2 張含有效圖片的連圖出現（單張或僅 1 張有圖時不出現）', async () => {
  const makeCase = async data => {
    const h = harness({ relatedPayload: { data, meta: { prev: null, next: null } } });
    const box = h.node(), host = h.node();
    box.querySelector = sel => (sel === '.detail-flow-main' ? host : null);
    host.querySelector = () => null;
    h.context.__box = box;
    await h.run("mountRelatedCards(__box, 'c1', () => false, {})");
    return host.innerHTML;
  };
  const single = await makeCase([
    { id: 'c1', game: 'pokemon', officialCardNumber: '1', nameZh: '單卡', rarity: 'AR', imageUrl: 'https://img.test/1.jpg', reason: 'strip', illustrator: 'X', current: true }
  ]);
  assert.doesNotMatch(single, /strip-showcase-btn/, '1-card strip has no showcase button');
  assert.match(single, /畫家 <button type="button" class="illustrator-link" data-illustrator-search="X">X<\/button> · 1 張/);

  const oneImg = await makeCase([
    { id: 'c1', game: 'pokemon', officialCardNumber: '1', nameZh: '有圖', rarity: 'AR', imageUrl: 'https://img.test/1.jpg', reason: 'strip', current: true },
    { id: 'c2', game: 'pokemon', officialCardNumber: '2', nameZh: '缺圖', rarity: 'AR', imageUrl: '', reason: 'strip' }
  ]);
  assert.doesNotMatch(oneImg, /strip-showcase-btn/, 'strip with only 1 valid image has no showcase button');
  assert.match(oneImg, /2 張/, 'no illustrator falls back to "{n} 張"');

  const twoImgs = await makeCase([
    { id: 'c1', game: 'pokemon', officialCardNumber: '1', nameZh: '圖一', rarity: 'AR', imageUrl: 'https://img.test/1.jpg', reason: 'strip', illustrator: 'K', current: true },
    { id: 'c2', game: 'pokemon', officialCardNumber: '2', nameZh: '圖二', rarity: 'AR', imageUrl: 'https://img.test/2.jpg', reason: 'strip', illustrator: 'K' }
  ]);
  assert.match(twoImgs, /class="strip-showcase-btn"/, 'strip with >=2 valid images renders showcase button');
});

test('stripShowcaseMarkup 與 openStripShowcase：依序輸出卡片、跳脫惡意字元、無障礙與點擊開啟卡片', () => {
  const h = harness({ relatedPayload: { data: [], meta: {} } });
  const HOSTILE = '<script>alert(1)</script>"\'&';
  const items = [
    { id: 'c-1', game: 'pokemon', officialCardNumber: '168', nameZh: '小火龍 ' + HOSTILE, rarity: 'AR', imageUrl: 'https://img.test/168.jpg', illustrator: 'miki ' + HOSTILE },
    { id: 'c-2', game: 'pokemon', officialCardNumber: '169', nameZh: '火恐龍', rarity: 'AR', imageUrl: 'https://img.test/169.jpg', illustrator: 'miki ' + HOSTILE },
    { id: 'c-3', game: 'pokemon', officialCardNumber: '201', nameZh: '噴火龍ex', rarity: 'SAR', imageUrl: 'https://img.test/201.jpg', illustrator: 'miki ' + HOSTILE, current: true }
  ];
  h.context.__items = items;
  const markup = h.run('stripShowcaseMarkup(__items)');
  assert.ok(!markup.includes('<script>'), 'hostile name and illustrator are escaped');
  assert.match(markup, /id="stripShowcaseTitle" class="sr-only">整組展示：miki &lt;script&gt;/);
  assert.equal((markup.match(/class="strip-screw /g) || []).length, 4, 'acrylic frame has 4 corner screws');
  assert.equal((markup.match(/class="strip-bg-layer"/g) || []).length, 3, 'one extended-art backdrop layer per card');
  assert.doesNotMatch(markup, /class="strip-card[^>]*aria-label/, 'the name comes from the content, so it matches 圖片待補 when the image fails');
  assert.match(markup, /圖片待補<\/span><span class="sr-only"> 開啟火恐龍 AR 169的卡片詳細資料<\/span><\/button>/);
  const pos1 = markup.indexOf('data-showcase-card="c-1"');
  const pos2 = markup.indexOf('data-showcase-card="c-2"');
  const pos3 = markup.indexOf('data-showcase-card="c-3"');
  assert.ok(pos1 > 0 && pos2 > pos1 && pos3 > pos2, 'cards appear in strip order');
  assert.match(markup, /噴火龍ex<\/b>/);
  assert.match(markup, /data-strip-zoom="in"/, 'zoom toolbar is rendered');
  h.context.__hi = [{ id: 'h-1', game: 'pokemon', nameZh: 'A', imageUrl: 'https://assets.tcgdex.net/ja/SV/SV2D/077/low.webp' }, { id: 'h-2', game: 'pokemon', nameZh: 'B', imageUrl: 'https://assets.tcgdex.net/ja/SV/SV2D/078/low.webp' }];
  const hiMarkup = h.run('stripShowcaseMarkup(__hi)');
  assert.match(hiMarkup, /<img src="https:\/\/assets\.tcgdex\.net\/ja\/SV\/SV2D\/077\/high\.webp" data-fallback-src="https:\/\/assets\.tcgdex\.net\/ja\/SV\/SV2D\/077\/low\.webp"/, 'showcase loads high-res with the original as fallback');

  const opened = [];
  h.context.openCard = id => opened.push(id);
  const opener = { focused: false, focus() { this.focused = true; } };
  h.context.__opener = opener;
  const overlay = h.run('openStripShowcase(__items, { opener: __opener })');
  assert.equal(overlay.getAttribute('role'), 'dialog');
  assert.equal(overlay.getAttribute('aria-modal'), 'true');
  assert.equal(overlay.getAttribute('aria-labelledby'), 'stripShowcaseTitle');
  assert.equal(overlay.classList.contains('open'), true);
  assert.equal(h.document.body.classList.contains('strip-showcase-open'), true);
  // Escape closes and returns focus
  overlay.onkeydown({ key: 'Escape', preventDefault() {} });
  assert.equal(overlay.classList.contains('open'), false);
  assert.equal(h.document.body.classList.contains('strip-showcase-open'), false);
  assert.equal(opener.focused, true);
  // Re-open and click a card: closes overlay and calls openCard(item.id)
  h.run('openStripShowcase(__items, { opener: __opener })');
  overlay.onclick({ target: { closest: sel => (sel === '[data-showcase-card]' ? { dataset: { showcaseCard: 'c-2' } } : null) } });
  assert.equal(overlay.classList.contains('open'), false);
  assert.deepEqual(opened, ['c-2']);
});

test('detailNumber、detailKeyFacts 與 openCard：顯示所選版本卡號與單一稀有度，收合區稀有度依代碼去重', async () => {
  const h = harness({ relatedPayload: { data: [], meta: {} } });
  const card = {
    id: 'pokemon-jp-sv1s-083',
    game: 'pokemon',
    region: 'JP',
    language: 'ja',
    nameZh: '拉魯拉絲',
    nameJa: 'ラルトス',
    officialCardNumber: '083',
    rarity: 'AR',
    series: { id: 'pokemon-jp-sv1s', nameZh: '朱ex', officialCode: 'SV1S', region: 'JP' },
    printingSeries: [{ id: 'pokemon-us-sv1', nameZh: '朱／紫', officialCode: 'sv1', region: 'US' }],
    printings: [
      { id: 1, cardId: 'pokemon-jp-sv1s-083', region: 'JP', language: 'ja', seriesId: 'pokemon-jp-sv1s', localSetCode: 'SV1S', localCardNumber: '083', rarity: 'AR', source: 'tcgdex-ja' },
      { id: 2, cardId: 'pokemon-pokemontcg-sv1-211', region: 'US', language: 'en', seriesId: 'pokemon-us-sv1', localSetCode: 'sv1', localCardNumber: '211', rarity: 'Illustration Rare', source: 'pokemontcg', sourceUrl: 'https://example.test/sv1-211' }
    ]
  };
  h.context.__card = card;
  h.context.__us = card.printings[1];
  // detailNumber returns selected printing's number for a Pokémon card
  assert.equal(h.run('detailNumber(__card, __us)'), '211');
  assert.equal(h.run('detailNumber(__card, __card.printings[0])'), '083');
  assert.equal(h.run('detailNumber({ game: "pokemon", officialCardNumber: "083" }, {})'), '083');

  // detailKeyFacts shows three chips: series link (with code), selected number, and ONLY selected printing's rarity
  h.run("rarityRankings={systems:{pokemon:{canonicalLabels:{AR:'Art Rare'},aliases:{AR:['Art Rare','Illustration Rare']}}}}");
  const keyFacts = h.run('detailKeyFacts(__card, __us)');
  assert.match(keyFacts, /<a class="dkf-chip dkf-series" href="\/\?game=pokemon&amp;series=pokemon-us-sv1" data-spa>朱／紫 <span class="dkf-code">sv1<\/span><\/a>/);
  assert.match(keyFacts, /<span class="dkf-chip dkf-number">211<\/span>/);
  assert.match(keyFacts, /<span class="dkf-chip dkf-rarity"><abbr class="rarity-code" title="Illustration Rare">AR<\/abbr><\/span>/);
  assert.equal((keyFacts.match(/class="dkf-chip /g) || []).length, 3, 'key facts renders three prominent chips');
  assert.equal((keyFacts.match(/class="rarity-code"/g) || []).length, 1, 'key facts shows only one rarity');
  assert.doesNotMatch(keyFacts, /Art Rare|SV1S|083/);

  // Full openCard: middle column order (detail-head -> key facts -> price -> card text -> collapsed dpanel-more), card name out of detail-visual, deduped rarity in collapsed facts
  h.context.fetch = async url => {
    if (/\/related$/.test(url)) return { ok: true, json: async () => ({ data: [], meta: {} }) };
    if (/\/market$/.test(url)) return { ok: true, json: async () => ({ data: { records: [], meta: {} } }) };
    return { ok: true, json: async () => ({ data: card }) };
  };
  await h.run('openCard("pokemon-pokemontcg-sv1-211")');
  const out = h.byId.get('detail').innerHTML;
  assert.doesNotMatch(out, /dpanel-facts|dpanel-versions|dpanel-source/, 'old separate sections removed');
  assert.match(out, /<details class="dpanel dpanel-more"><summary>版本與資料來源<\/summary>/, 'collapsed by default');
  const visualPart = out.slice(out.indexOf('class="detail-visual"'), out.indexOf('class="detail-flow-main"'));
  assert.doesNotMatch(visualPart, /<h2>/, 'card name moved out of left column');
  const iHead = out.indexOf('class="detail-head"');
  const iKey = out.indexOf('class="detail-key-facts"');
  const iPrice = out.indexOf('id="detailPrice"');
  const iMore = out.indexOf('class="dpanel dpanel-more"');
  assert.ok(iHead > 0 && iKey > iHead && iPrice > iKey && iMore > iPrice, 'middle column starts with card name, then key facts chips, then price, then collapsed details');
  // Collapsed facts dedupes AR + Illustration Rare into a single AR
  const moreHtml = out.slice(iMore);
  const rarityRow = moreHtml.match(/<dt>稀有度<\/dt><dd>([\s\S]*?)<\/dd>/)?.[1] || '';
  assert.equal((rarityRow.match(/class="rarity-code"/g) || []).length, 1, 'collapsed facts dedupes rarities by code');
  assert.match(moreHtml, /技能與規則見官方卡表/, 'official rules link lives inside collapsed dpanel-more');
});

test('mountRelatedCards：上下張與同稀有度／同名小圖改讀備援日版圖並標示「暫用日版卡圖」，真的無圖仍顯示「圖片待補」', async () => {
  const tw503 = 'https://asia.pokemon-card.com/tw/card-img/tw503-100.png';
  const jp100 = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/100.jpg';
  const jp102 = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/102.jpg';
  const jp103 = 'https://product-images.tcgplayer.com/fit-in/400x400/570345.jpg';
  const payload = {
    data: [
      { id: 'tw-103', game: 'pokemon', region: 'TW', officialCardNumber: '103', nameZh: '洛托姆V', rarity: 'SR', imageUrl: null, fallbackImageUrls: [jp103], fallbackImageRegions: ['JP'], reason: 'same-rarity' },
      { id: 'tw-105', game: 'pokemon', region: 'TW', officialCardNumber: '105', nameZh: '真無圖卡', rarity: 'SR', imageUrl: null, reason: 'same-rarity' },
      { id: 'tw-050', game: 'pokemon', region: 'TW', officialCardNumber: '050', nameZh: '騎拉帝納V', rarity: 'RR', imageUrl: null, fallbackImageUrls: [jp102], fallbackImageRegions: ['JP'], reason: 'same-name' }
    ],
    meta: {
      prev: { id: 'tw-100', game: 'pokemon', region: 'TW', officialCardNumber: '100', nameZh: '阿勃梭魯', rarity: 'R', imageUrl: tw503, fallbackImageUrls: [jp100], fallbackImageRegions: ['JP'] },
      next: { id: 'tw-102', game: 'pokemon', region: 'TW', officialCardNumber: '102', nameZh: '騎拉帝納V SA', rarity: 'SR', imageUrl: null, fallbackImageUrls: [jp102], fallbackImageRegions: ['JP'] }
    }
  };
  const h = harness({ relatedPayload: payload });
  const box = h.node(), host = h.node();
  box.querySelector = sel => (sel === '.detail-flow-main' ? host : null);
  host.querySelector = () => null;
  h.context.__box = box;
  h.context.__cur = { id: 'tw-101', game: 'pokemon', nameZh: '騎拉帝納V', rarity: 'SR' };
  await h.run("mountRelatedCards(__box, 'tw-101', () => false, { card: __cur, seriesName: '迷途深淵', rarity: 'SR' })");

  const out = host.innerHTML;
  const prevHtml = out.match(/<a class="recs-nav-prev"[\s\S]*?<\/a>/)?.[0] || '';
  const nextHtml = out.match(/<a class="recs-nav-next"[\s\S]*?<\/a>/)?.[0] || '';
  const card103 = out.match(/<a[^>]*data-arg="tw-103"[\s\S]*?<\/a>/)?.[0] || '';
  const card105 = out.match(/<a[^>]*data-arg="tw-105"[\s\S]*?<\/a>/)?.[0] || '';
  const card050 = out.match(/<a[^>]*data-arg="tw-050"[\s\S]*?<\/a>/)?.[0] || '';

  // 上一張（有台版主圖＋日版備援）：先掛台版 data-src 與日版 data-fallbacks，尚未失敗前不先標「暫用日版卡圖」
  assert.match(prevHtml, /data-src="https:\/\/asia\.pokemon-card\.com\/tw\/card-img\/tw503-100\.png"/);
  assert.match(prevHtml, /data-fallbacks="\[\{&quot;url&quot;:&quot;https:\/\/www\.pokemon-card\.com\/assets\/images\/card_images\/large\/S11\/100\.jpg&quot;,&quot;region&quot;:&quot;JP&quot;\}\]"/);
  assert.match(prevHtml, /data-img-error="card"/);
  assert.doesNotMatch(prevHtml, /暫用日版卡圖/);

  // 下一張（主圖留空＋日版備援）：改讀日版備援圖，標示初始為 hidden，待備援圖真正載入後才顯示
  assert.match(nextHtml, /data-src="https:\/\/www\.pokemon-card\.com\/assets\/images\/card_images\/large\/S11\/102\.jpg"/);
  assert.match(nextHtml, /data-fallback-region="JP"/);
  assert.match(nextHtml, /class="badge card-lang-note" data-runtime-fallback-note="1" hidden[^>]*>暫用日版卡圖<\/span>/);

  // 同稀有度與同名推薦卡：有備援圖的讀備援圖、標示初始為 hidden；真的無圖的仍顯示「圖片待補」且不標示
  assert.match(card103, /data-src="https:\/\/product-images\.tcgplayer\.com\/fit-in\/400x400\/570345\.jpg"/);
  assert.match(card103, /class="badge card-lang-note" data-runtime-fallback-note="1" hidden[^>]*>暫用日版卡圖<\/span>/);
  assert.match(card050, /data-src="https:\/\/www\.pokemon-card\.com\/assets\/images\/card_images\/large\/S11\/102\.jpg"/);
  assert.match(card050, /class="badge card-lang-note" data-runtime-fallback-note="1" hidden[^>]*>暫用日版卡圖<\/span>/);
  assert.match(card105, /<span class="rec-art-missing">圖片待補<\/span>/);
  assert.doesNotMatch(card105, /<img|暫用日版卡圖/);
});
