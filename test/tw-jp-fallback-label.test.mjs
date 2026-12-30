import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import {
  applySiblingFallbacks,
  buildBrowsePage,
  collectCardSiblingFallbacks,
  collectSiblingFallbacks,
  imageRegion
} from '../providers/catalog-core.mjs';
import { createReadApi } from '../providers/read-api.mjs';
import { LOCALES, readLocale } from '../scripts/i18n-keys.mjs';

const root = new URL('../', import.meta.url);
const uiSource = await readFile(new URL('ui-enhancements.js', root), 'utf8');

function makeNode(tag, { className = '', dataset = {}, attrs = {} } = {}) {
  const node = {
    tagName: tag.toUpperCase(),
    className,
    dataset: { ...dataset },
    attrs: { ...attrs },
    style: {},
    hidden: false,
    textContent: '',
    title: '',
    isConnected: true,
    parentElement: null,
    children: [],
    classList: {
      contains: name => node.className.split(/\s+/).filter(Boolean).includes(name),
      add: name => { if (!node.classList.contains(name)) node.className = `${node.className} ${name}`.trim(); },
      remove: name => { node.className = node.className.split(/\s+/).filter(c => c && c !== name).join(' '); }
    },
    append(...items) {
      for (const item of items) {
        if (item.parentElement) item.remove();
        item.parentElement = node;
        node.children.push(item);
      }
    },
    insertBefore(item, ref) {
      if (item.parentElement) item.remove();
      item.parentElement = node;
      const idx = ref ? node.children.indexOf(ref) : -1;
      if (idx >= 0) node.children.splice(idx, 0, item);
      else node.children.push(item);
    },
    remove() {
      if (!node.parentElement) return;
      const idx = node.parentElement.children.indexOf(node);
      if (idx >= 0) node.parentElement.children.splice(idx, 1);
      node.parentElement = null;
    },
    get nextElementSibling() {
      if (!node.parentElement) return null;
      const idx = node.parentElement.children.indexOf(node);
      return idx >= 0 ? node.parentElement.children[idx + 1] || null : null;
    },
    matches(sel) {
      return sel.split(',').map(s => s.trim()).some(part => {
        let rest = part;
        const attrMatch = rest.match(/\[([^\]=]+)(?:="([^"]*)")?\]/);
        if (attrMatch) {
          const attr = attrMatch[1];
          const expected = attrMatch[2];
          const dataKey = attr.startsWith('data-') ? attr.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase()) : null;
          const has = dataKey ? Object.prototype.hasOwnProperty.call(node.dataset, dataKey) : Object.prototype.hasOwnProperty.call(node.attrs, attr);
          if (!has) return false;
          if (expected !== undefined && String(dataKey ? node.dataset[dataKey] : node.attrs[attr]) !== expected) return false;
          rest = rest.replace(attrMatch[0], '');
        }
        const classes = [...rest.matchAll(/\.([a-z0-9_-]+)/gi)].map(m => m[1]);
        const tagOnly = rest.replace(/\.[a-z0-9_-]+/gi, '').trim();
        if (tagOnly && node.tagName.toLowerCase() !== tagOnly.toLowerCase()) return false;
        return classes.every(c => node.classList.contains(c));
      });
    },
    closest(sel) {
      let cur = node;
      while (cur) {
        if (cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = el => {
        for (const child of el.children) {
          if (child.matches(sel)) out.push(child);
          walk(child);
        }
      };
      walk(node);
      return out;
    },
    querySelector(sel) {
      return node.querySelectorAll(sel)[0] || null;
    }
  };
  return node;
}

function createRuntimeHarness(localeDict = {}) {
  const listeners = new Map();
  const timers = [];
  const doc = {
    addEventListener(type, fn) {
      const list = listeners.get(type) || [];
      list.push(fn);
      listeners.set(type, list);
    },
    createElement: tag => makeNode(tag),
    dispatch(type, event) {
      for (const fn of listeners.get(type) || []) fn(event);
    }
  };
  const t = (key, vars) => {
    const raw = localeDict[key] || key;
    return vars ? String(raw).replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m)) : raw;
  };
  const rn = (r, g) => (r === 'TW' && (g?.id || g) === 'onepiece' ? t('亞洲日文版') : ({ TW: t('台版'), CN: t('陸版'), JP: t('日版'), US: t('美版'), KR: t('韓版'), ASIA: t('亞洲英文版') }[r] || r || t('版本待補')));
  const sandbox = vm.createContext({
    document: doc,
    setTimeout: (fn, ms) => timers.push([fn, ms]),
    JSON,
    Map,
    Set,
    Array,
    Object,
    String,
    RegExp,
    t,
    rn,
    e: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    displayImageUrl: url => url,
    cardGameId: card => (typeof card?.game === 'object' ? card.game.id : card?.game),
    ygoJpArt: () => '',
    missingImageMarkup: () => '<span class="image-fallback">圖片待補</span>'
  });
  vm.runInContext(uiSource.slice(uiSource.indexOf('const hasListing='), uiSource.indexOf('// Search merges a canonical group')), sandbox);
  vm.runInContext(uiSource.slice(uiSource.indexOf('function setDetailZoom'), uiSource.indexOf('function installViewToggle')), sandbox);
  vm.runInContext(uiSource.slice(uiSource.indexOf('function collectImageSources'), uiSource.indexOf('function versionThumbState')), sandbox);
  vm.runInContext(uiSource.slice(uiSource.indexOf('const sameLang='), uiSource.indexOf('function cardZoomSourcesFromElement')), sandbox);
  return { sandbox, doc, timers, fail: img => doc.dispatch('error', { target: img }), load: img => doc.dispatch('load', { target: img }) };
}

test('後端 imageRegion 與 sibling fallback 保留地區資訊並維持 fallbackImageUrls 相容', () => {
  assert.equal(imageRegion({ region: 'JP' }), 'JP');
  assert.equal(imageRegion({ language: 'ja-JP' }), 'JP');
  assert.equal(imageRegion({ language: 'zh-Hant-TW' }), 'TW');
  assert.equal(imageRegion({ language: 'en-US' }), 'US');
  assert.equal(imageRegion({ source: 'pokemon-card-official-jp' }), 'JP');
  assert.equal(imageRegion({ imageUrl: 'https://www.pokemon-card.com/assets/images/card_images/large/M7/001.jpg' }), 'JP');
  assert.equal(imageRegion({ imageUrl: 'https://asia.pokemon-card.com/tw/card-img/tw00001234.png' }), 'TW');
  assert.equal(imageRegion({ imageUrl: 'https://example.com/unknown.png' }), null);

  const siblings = collectSiblingFallbacks([
    { groupId: 'g1', source: 'pokemon-card-official-jp', language: 'ja-JP', imageUrl: 'https://www.pokemon-card.com/jp-1.jpg' },
    { groupId: 'g1', source: 'pokemon-card-official-jp', language: 'ja-JP', imageUrl: 'https://www.pokemon-card.com/jp-1.jpg' },
    { groupId: 'g1', source: 'pokemontcg', language: 'en-US', imageUrl: 'https://images.pokemontcg.io/sv1/1.png' }
  ]);
  const card = { id: 'tw-1', canonicalId: 'g1', game: 'pokemon' };
  applySiblingFallbacks(card, siblings);
  assert.deepEqual(card.fallbackImageUrls, ['https://www.pokemon-card.com/jp-1.jpg', 'https://images.pokemontcg.io/sv1/1.png']);
  assert.deepEqual(card.fallbackImageRegions, ['JP', 'US']);

  const page = buildBrowsePage([{ id: 'tw-1', canonicalId: 'g1', game: 'pokemon', seriesId: 's-tw', officialCardNumber: '001' }], {
    seriesId: 's-tw',
    printingByCard: new Map([['tw-1', [{ cardId: 'tw-1', seriesId: 's-tw', region: 'TW', language: 'zh-Hant-TW', localCardNumber: '001' }]]]),
    imageByCard: new Map([['tw-1', [{ cardId: 'tw-1', source: 'pokemon-tw-official', language: 'zh-Hant-TW', imageUrl: 'https://asia.pokemon-card.com/tw/card-img/tw00000001.png' }]]]),
    siblingUrls: siblings
  });
  assert.deepEqual(page.data[0].fallbackImageUrls, ['https://www.pokemon-card.com/jp-1.jpg', 'https://images.pokemontcg.io/sv1/1.png']);
  assert.deepEqual(page.data[0].fallbackImageRegions, ['JP', 'US']);

  const searchSiblings = collectCardSiblingFallbacks([
    { id: 'tw-1', canonicalId: 'g1', printings: [{ region: 'TW', imageUrl: 'https://asia.pokemon-card.com/tw/card-img/tw00000001.png' }] },
    { id: 'jp-1', canonicalId: 'g1', printings: [{ region: 'JP', language: 'ja-JP', imageUrl: 'https://www.pokemon-card.com/jp-1.jpg' }] }
  ], new Set(['tw-1']));
  const searchCard = { id: 'tw-1', canonicalId: 'g1', game: 'pokemon' };
  applySiblingFallbacks(searchCard, searchSiblings);
  assert.deepEqual(searchCard.fallbackImageUrls, ['https://www.pokemon-card.com/jp-1.jpg']);
  assert.deepEqual(searchCard.fallbackImageRegions, ['JP']);
  // 其他遊戲同組有異圖卡，卡牆與搜尋都不能借
  for (const game of ['onepiece', 'union-arena', 'dragonball-fw', 'haikyuu', 'weiss-schwarz', 'yugioh']) for (const map of [siblings, searchSiblings]) {
    const other = { id: 'x-1', canonicalId: 'g1', game };
    applySiblingFallbacks(other, map);
    assert.equal(other.fallbackImageUrls, undefined, game);
  }
});

test('前端 cardFallbackItems 與 resilientImage：備用圖帶地區資訊，且舊快取缺少 fallbackImageRegions 仍可辨識日版官網圖', () => {
  const { sandbox } = createRuntimeHarness();
  const twUrl = 'https://asia.pokemon-card.com/tw/card-img/tw00012345.png';
  const jpUrl = 'https://www.pokemon-card.com/assets/images/card_images/large/M7/046123.jpg';
  const card = {
    id: 'tw-m7-001',
    game: 'pokemon',
    region: 'TW',
    imageUrl: twUrl,
    printings: [{ cardId: 'tw-m7-001', region: 'TW', language: 'zh-Hant-TW', imageUrl: twUrl }],
    fallbackImageUrls: [jpUrl],
    fallbackImageRegions: ['JP']
  };
  const items = sandbox.cardFallbackItems(card, card.printings[0], [twUrl, jpUrl]);
  assert.deepEqual(Array.from(items, x => ({ url: x.url, region: x.region })), [
    { url: twUrl, region: 'TW' },
    { url: jpUrl, region: 'JP' }
  ]);
  const html = sandbox.resilientImage(twUrl, '皮卡丘', '圖片待補', { region: 'TW', game: 'pokemon', fallbacks: items });
  assert.match(html, /data-img-region="TW"/);
  assert.match(html, /data-img-game="pokemon"/);
  assert.match(html, /data-fallbacks="\[\{&quot;url&quot;:&quot;https:\/\/www\.pokemon-card\.com\/assets\/images\/card_images\/large\/M7\/046123\.jpg&quot;,&quot;region&quot;:&quot;JP&quot;\}\]"/);

  // 即使沒有 fallbackImageRegions（例如既有快取），官方日版網址仍能推得 JP
  const staleCard = { id: 'tw-m7-002', game: 'pokemon', region: 'TW', imageUrl: twUrl, fallbackImageUrls: [jpUrl] };
  const staleItems = sandbox.cardFallbackItems(staleCard, null, [twUrl, jpUrl]);
  assert.equal(staleItems[1].region, 'JP');
});

test('台版卡的圖是 TCGplayer 上的日版圖：詳細頁與放大都標「暫用日版卡圖」，日版卡與其他遊戲照舊', () => {
  const { sandbox } = createRuntimeHarness();
  const url = 'https://product-images.tcgplayer.com/fit-in/400x400/570345.jpg';
  // 後端 canonicalizeCatalog 會把卡片的圖抄到版本上，所以版本寫 TW、圖片紀錄寫 ja-JP
  const cardOf = (region, language, game = 'pokemon', imageLanguage = 'ja-JP') => ({
    id: 'x-1', game, region, language, imageUrl: url,
    printings: [{ cardId: 'x-1', region, language, imageUrl: url }],
    images: [{ language: imageLanguage, source: 'tcgplayer', imageUrl: url }]
  });
  const look = card => {
    const fallbacks = sandbox.cardFallbackItems(card, card.printings[0], [url]), options = { region: card.region, game: card.game, fallbacks };
    return { note: sandbox.cardImageNote(url, options).replace(/<[^>]*>/g, ''), zoom: Array.from(sandbox.jpArtUrls(options)) };
  };
  assert.deepEqual(look(cardOf('TW', 'zh-Hant-TW')), { note: '暫用日版卡圖', zoom: [url] });
  assert.deepEqual(look(cardOf('TW', 'zh-Hant-TW', 'pokemon', 'zh-Hant-TW')), { note: 'TCGplayer 卡圖', zoom: [] }, '真的是台版圖就不標日版');
  assert.deepEqual(look(cardOf('JP', 'ja-JP')), { note: 'TCGplayer 卡圖', zoom: [] });
  assert.deepEqual(look(cardOf('TW', 'zh-Hant-TW', 'onepiece')), { note: 'TCGplayer 卡圖', zoom: [] });
  // 正式庫有 524 張日文卡圖（PMCG1–6、ADV1、SM 金卡）的語言記成 en-US，不能標成美版卡圖（2026-12-29 上線後因此退回）
  const url524 = cardOf('JP', 'ja-JP', 'pokemon', 'en-US');
  assert.deepEqual(look(url524), { note: 'TCGplayer 卡圖', zoom: [] });
  assert.deepEqual(look({ ...url524, printings: [{ cardId: 'x-1', region: 'JP', language: 'ja-JP', imageUrl: null }] }), { note: 'TCGplayer 卡圖', zoom: [] }, '系列卡牆的版本沒有網址');
  assert.equal(imageRegion({ language: 'en-US', source: 'tcgplayer', imageUrl: url }), null);
  const sibling = collectCardSiblingFallbacks([{ ...url524, canonicalId: 'g' }], new Set()).get('g');
  assert.deepEqual(sibling, [{ url, region: 'JP' }], '借給台版時標日版');
  // 真的借英文圖的日版卡才標美版
  const english = 'https://images.pokemontcg.io/sm10/217_hires.png', borrowed = { ...url524, imageUrl: english, printings: [{ cardId: 'x-1', region: 'JP', language: 'ja-JP', imageUrl: null }], images: [{ language: 'en-US', source: 'pokemontcg', imageUrl: english }] };
  assert.match(sandbox.cardImageNote(english, { region: 'JP', game: 'pokemon', fallbacks: sandbox.cardFallbackItems(borrowed, null, [english]) }), /暫用美版卡圖/);
});

test('美版搜尋卡牆：同作品的日版圖即使是第一張，也要標出來源並在載入後保留', () => {
  const { sandbox } = createRuntimeHarness();
  const url = 'https://www.pokemon-card.com/assets/images/card_images/large/SV1S/083.jpg';
  const options = { game: 'pokemon', region: 'US', fallbacks: [{ url, region: 'JP' }] };
  assert.match(sandbox.cardImageNote(url, options), /暫用日版卡圖/);
  assert.match(sandbox.resilientImage(url, '插畫獸', '圖片待補', options), /data-fallback-region="JP"/);
  assert.equal(sandbox.cardImageNote('https://images.pokemontcg.io/sv1/211.png', options), '');
});

test('只有借來的日版圖：放大列得出圖並列入日版標示；有台版圖就用台版圖', () => {
  const { sandbox } = createRuntimeHarness();
  Object.assign(sandbox, {
    providerHighResolutionSource: url => url, cardImageSourceCandidates: card => [card.imageUrl].filter(Boolean), wallPrinting: card => card.printings?.[0],
    image: () => '', cardOpenId: card => card.id, name: card => card.id, cardWatermarkOptions: () => ({})
  });
  vm.runInContext(uiSource.slice(uiSource.indexOf('function zoomItemFromCard'), uiSource.indexOf('function detailZoomList')), sandbox);
  const url = 'https://product-images.tcgplayer.com/fit-in/400x400/570345.jpg', tw = 'https://asia.pokemon-card.com/tw/card-img/a.png';
  const cardOf = extra => ({ id: 'x-1', game: 'pokemon', imageUrl: null, images: [], printings: [{ cardId: 'x-1', region: 'TW', language: 'zh-Hant-TW' }], fallbackImageUrls: [url], fallbackImageRegions: ['JP'], ...extra });
  const look = card => { const item = sandbox.zoomItemFromCard(card); return [[...item.sources], [...item.jpSources]]; };
  assert.deepEqual(look(cardOf()), [[url], [url]]);
  assert.equal(look(cardOf({ imageUrl: tw }))[0][0], tw);
  assert.deepEqual(look(cardOf({ fallbackImageUrls: [], fallbackImageRegions: [] })), [[], []], '沒圖就沒有放大');
  const inferred = officialListing => sandbox.zoomItemFromCard(cardOf({ printings: [{ cardId: 'x-1', region: 'TW', metadata: { officialListing } }] })).jpInferred;
  assert.deepEqual(['tw-jp-inferred', 'tw-not-listed', undefined].map(inferred), [true, false, false], '放大只有推定的卡標「依日版推定」');
});

test('卡牆卡片（圖鑑／清單）與卡片詳細頁：原圖成功不標、重試成功不標、換日版成功補標、全失敗清標', () => {
  const { doc, timers, fail, load } = createRuntimeHarness();
  const twUrl = 'https://asia.pokemon-card.com/tw/card-img/tw00012345.png';
  const jpUrl = 'https://www.pokemon-card.com/assets/images/card_images/large/M7/046123.jpg';

  function buildGridCard(extraFlags = []) {
    const article = makeNode('article', { className: 'card' });
    const art = makeNode('div', { className: 'art' });
    const img = makeNode('img', {
      dataset: {
        imgError: 'card',
        imgRegion: 'TW',
        imgGame: 'pokemon',
        fallbacks: JSON.stringify([{ url: jpUrl, region: 'JP' }])
      }
    });
    img.src = twUrl;
    const ph = makeNode('span', { className: 'image-fallback' });
    ph.hidden = true;
    const sample = makeNode('span', { className: 'card-sample-watermark' });
    art.append(img, ph, sample);
    article.append(art);
    if (extraFlags.length) {
      const flags = makeNode('div', { className: 'card-flags' });
      for (const text of extraFlags) {
        const b = makeNode('span', { className: 'badge card-alt-badge' });
        b.textContent = text;
        flags.append(b);
      }
      article.append(flags);
    }
    article.append(makeNode('div', { className: 'card-actions' }));
    return { article, img, ph, sample };
  }

  // 1. 原圖直接載入成功（1/4 官網恢復後）：不可出現標示
  {
    const { article, img } = buildGridCard();
    load(img);
    assert.equal(article.querySelector('.card-lang-note'), null);
    assert.equal(article.querySelector('.card-flags'), null);
  }

  // 2. 原圖失敗一次 → 1.5 秒重試成功：不可出現標示
  {
    const { article, img } = buildGridCard();
    fail(img);
    assert.equal(timers.length, 1);
    timers.pop()[0]();
    assert.equal(img.src, `${twUrl}?retry=1`);
    load(img);
    assert.equal(article.querySelector('.card-lang-note'), null);
  }

  // 3. 原圖兩次都 503 → 換日版圖（載入中先不標）→ 日版載入成功補標「暫用日版卡圖」
  {
    const { article, img } = buildGridCard();
    fail(img);
    timers.pop()[0]();
    fail(img);
    assert.equal(img.src, jpUrl);
    assert.equal(article.querySelector('.card-lang-note'), null, '備用圖尚未載入成功前不可先標示');
    load(img);
    const note = article.querySelector('.card-lang-note');
    assert.ok(note);
    assert.equal(note.textContent, '暫用日版卡圖');
    assert.match(note.title, /日版/);
    // 冪等：再觸發一次 load 不會產生重複標籤
    load(img);
    assert.equal(article.querySelectorAll('.card-lang-note').length, 1);
  }

  // 4. 原本就有其他標籤（例如異圖）→ 補標進同一 .card-flags；之後若再失敗退回灰底，只清補標不刪異圖
  {
    const { article, img, ph, sample } = buildGridCard(['異圖 1']);
    fail(img);
    timers.pop()[0]();
    fail(img);
    load(img);
    assert.equal(article.querySelector('.card-flags').querySelectorAll('.badge').length, 2);
    assert.equal(article.querySelector('.card-lang-note').textContent, '暫用日版卡圖');
    fail(img);
    assert.equal(article.querySelector('.card-lang-note'), null, '全失敗退回灰底不可殘留暫用標示');
    assert.equal(article.querySelector('.card-alt-badge')?.textContent, '異圖 1', '原本的異圖標籤保留');
    assert.deepEqual([img.hidden, ph.hidden, sample.hidden], [true, false, true]);
  }

  // 5. 備用日版圖一開始就失敗 → 直接退回灰底，不殘留標示與空的動態 .card-flags
  {
    const { article, img, ph } = buildGridCard();
    fail(img);
    timers.pop()[0]();
    fail(img);
    fail(img);
    assert.equal(article.querySelector('.card-lang-note'), null);
    assert.equal(article.querySelector('.card-flags'), null);
    assert.deepEqual([img.hidden, ph.hidden], [true, false]);
  }

  // 6. 卡牆清單模式（.card-list）：補標在 .card-list-facts，失敗清除
  {
    const article = makeNode('article', { className: 'card card-list' });
    const art = makeNode('div', { className: 'art' });
    const img = makeNode('img', { dataset: { imgError: 'card', imgRegion: 'TW', imgGame: 'pokemon', fallbacks: JSON.stringify([{ url: jpUrl, region: 'JP' }]) } });
    img.src = twUrl;
    const ph = makeNode('span', { className: 'image-fallback' }); ph.hidden = true;
    art.append(img, ph);
    const facts = makeNode('div', { className: 'card-list-facts' });
    const priceStrong = makeNode('strong'); priceStrong.textContent = 'NT$ 100';
    facts.append(priceStrong);
    article.append(art, facts);
    fail(img); timers.pop()[0](); fail(img); load(img);
    const note = facts.querySelector('.card-lang-note');
    assert.equal(note?.textContent, '暫用日版卡圖');
    assert.equal(facts.children[0], note, '標示插在價格之前');
    fail(img);
    assert.equal(facts.querySelector('.card-lang-note'), null);
  }

  // 7. 卡片詳細頁（.detail-visual > .detail-position）：換日版成功補標、全失敗清標
  {
    const visual = makeNode('div', { className: 'detail-visual' });
    const stage = makeNode('div', { className: 'detail-visual-stage' });
    const surface = makeNode('div', { className: 'tilt-card-surface' });
    const img = makeNode('img', { dataset: { imgError: 'card', imgRegion: 'TW', imgGame: 'pokemon', fallbacks: JSON.stringify([{ url: jpUrl, region: 'JP' }]) } });
    img.src = twUrl;
    const ph = makeNode('span', { className: 'image-fallback' }); ph.hidden = true;
    surface.append(img, ph);
    stage.append(surface);
    const pos = makeNode('div', { className: 'detail-position' });
    pos.append(makeNode('small', { className: 'meta detail-zoom-hint' }));
    visual.append(stage, pos);

    fail(img); timers.pop()[0](); fail(img);
    assert.equal(pos.querySelector('.card-lang-note'), null);
    load(img);
    assert.equal(pos.querySelector('.card-lang-note')?.textContent, '暫用日版卡圖');
    fail(img);
    assert.equal(pos.querySelector('.card-lang-note'), null);
  }

  // 8. 同區備用圖（TW → TW）不標「暫用台版卡圖」；切卡移除節點後重試計時器不動作
  {
    const { article, img } = buildGridCard();
    img.dataset.fallbacks = JSON.stringify([{ url: 'https://assets.tcgdex.net/zh-tw/S/S1/001/low.webp', region: 'TW' }]);
    fail(img); timers.pop()[0](); fail(img); load(img);
    assert.equal(article.querySelector('.card-lang-note'), null);

    const { img: detached } = buildGridCard();
    fail(detached);
    detached.isConnected = false;
    timers.pop()[0]();
    assert.equal(detached.src, twUrl, '已移除的舊卡節點不再觸發重試');
  }

  // 9. 不影響既有的靜態借圖標示（遊戲王美版借日版圖）與其他遊戲地區名稱（航海王 TW＝亞洲日文版）
  {
    const article = makeNode('article', { className: 'card' });
    const art = makeNode('div', { className: 'art' });
    const img = makeNode('img', { dataset: { imgError: 'card', imgRegion: 'US', imgGame: 'yugioh' } });
    img.src = 'https://www.db.yugioh-card.com/yugiohdb/get_image.action?cid=1&request_locale=ja';
    const ph = makeNode('span', { className: 'image-fallback' }); ph.hidden = true;
    art.append(img, ph);
    const flags = makeNode('div', { className: 'card-flags' });
    const staticNote = makeNode('span', { className: 'badge card-lang-note' });
    staticNote.textContent = '其他版本卡圖';
    flags.append(staticNote);
    article.append(art, flags);
    load(img);
    assert.equal(staticNote.textContent, '其他版本卡圖');
    assert.equal(staticNote.hidden, false);

    // 航海王若換用 TW 備用圖，使用遊戲專屬地區名「亞洲日文版」
    const opCard = buildGridCard();
    opCard.img.dataset.imgRegion = 'JP';
    opCard.img.dataset.imgGame = 'onepiece';
    opCard.img.dataset.fallbacks = JSON.stringify([{ url: '/op-tw.png', region: 'TW' }]);
    fail(opCard.img); timers.pop()[0](); fail(opCard.img); load(opCard.img);
    assert.equal(opCard.article.querySelector('.card-lang-note')?.textContent, '暫用亞洲日文版卡圖');
  }
});

test('五語文案：暫用日版卡圖與提示文字五個語系皆齊全、佔位符正確且語意自然', async () => {
  const expectedLabels = {
    'zh-TW': '暫用日版卡圖',
    'zh-CN': '暂用日版卡图',
    en: 'Using Japanese artwork',
    ja: '日本版の画像を仮表示',
    ko: '일본판 이미지 임시 사용'
  };
  const labelKey = '暫用{region}卡圖';
  const tipKey = '原本的卡圖暫時無法載入，暫用{region}同一張卡的圖；卡面文字可能不同';

  for (const lang of LOCALES) {
    const dict = await readLocale(lang);
    assert.ok(dict[labelKey], `${lang} 缺少 ${labelKey}`);
    assert.ok(dict[tipKey], `${lang} 缺少 ${tipKey}`);
    assert.ok(dict['日版'], `${lang} 缺少 日版`);

    const { timers, fail, load } = createRuntimeHarness(dict);
    const article = makeNode('article', { className: 'card' });
    const art = makeNode('div', { className: 'art' });
    const img = makeNode('img', {
      dataset: {
        imgError: 'card',
        imgRegion: 'TW',
        imgGame: 'pokemon',
        fallbacks: JSON.stringify([{ url: 'https://www.pokemon-card.com/jp.jpg', region: 'JP' }])
      }
    });
    img.src = 'https://asia.pokemon-card.com/tw/card-img/tw00001.png';
    const ph = makeNode('span', { className: 'image-fallback' }); ph.hidden = true;
    art.append(img, ph);
    article.append(art);

    fail(img); timers.pop()[0](); fail(img); load(img);
    const note = article.querySelector('.card-lang-note');
    assert.equal(note?.textContent, expectedLabels[lang], `${lang} 標示文字不符`);
    assert.ok(note?.title.includes(dict['日版']), `${lang} 提示文字應包含該語系的日版名稱`);
  }
});

test('詳細頁 detailImageFallbackCandidates：真實 Worker get_card_detail 回應（日版圖只在 card.images）可補入日版備援且維持所選印刷優先與來源／版本／不同卡限制', async () => {
  const { sandbox } = createRuntimeHarness();
  const games = [{ id: 'pokemon', nameZh: '寶可夢', nameEn: 'Pokémon' }];
  const series = [{ id: 'pokemon-fixture', game: 'pokemon', officialCode: 'MOCK', nameZh: '測試系列' }];
  const primary = 'https://asia.pokemon-card.com/tw/policy-embedded.svg';
  const jpBackup = 'https://www.pokemon-card.com/policy-embedded.svg';
  const blockedJp = 'https://www.pokemon-card.com/unlisted-jp.svg';
  const id = 'pokemon-policy-embedded';
  const twCard = {
    id,
    canonicalId: id,
    game: 'pokemon',
    seriesId: 'pokemon-fixture',
    officialCardNumber: '001',
    rarity: 'C',
    nameEn: 'Pikachu policy-embedded',
    nameZh: '皮卡丘 policy-embedded',
    printings: [{
      id: `${id}-p`,
      cardId: id,
      region: 'TW',
      language: 'zh-TW',
      seriesId: 'pokemon-fixture',
      localSetCode: 'MOCK',
      localCardNumber: '001',
      rarity: 'C',
      imageUrl: primary,
      source: 'pokemon-tw-official',
      imageRightsStatus: 'not-provided'
    }],
    images: [
      { imageUrl: primary, language: 'zh-TW', source: 'pokemon-tw-official', imageRightsStatus: 'not-provided', isPrimary: true },
      { imageUrl: blockedJp, language: 'ja-JP', source: 'unlisted-source', imageRightsStatus: 'not-provided', isPrimary: false },
      { imageUrl: jpBackup, language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided', isPrimary: true }
    ]
  };
  const api = createReadApi({
    env: { SUPABASE_URL: 'https://db.fixture.invalid', SUPABASE_SERVICE_KEY: 'mock-key' },
    fetchFn: async (url, init) => {
      if (new URL(url).pathname.endsWith('/rpc/get_card_detail')) {
        assert.equal(JSON.parse(init.body).p_id, id);
        return Response.json({ games, series, cards: [twCard] });
      }
      return Response.json([]);
    }
  });
  const detailUrl = new URL(`https://cardseek.fixture.invalid/api/cards/${id}`);
  const resp = await api.handle('card-detail', new Request(detailUrl), detailUrl, { waitUntil() {} }, {});
  assert.equal(resp.status, 200);
  const { data } = await resp.json();
  assert.deepEqual([data.imageUrl, data.fallbackImageUrls, data.fallbackImageRegions], [primary, [jpBackup], ['JP']], '有台版圖時主圖是台版，日版圖只當備援');
  assert.ok(!data.images.some(img => img.language === 'ja-JP'), '借來的日版圖不混在自己的圖裡');
  assert.ok(!JSON.stringify(data).includes(blockedJp), '未授權來源不能送到前端');

  const selected = data.printings[0];
  const primarySources = Array.from(sandbox.cardImageSourceCandidates(data, selected));
  assert.deepEqual(primarySources, [primary], '所選台版印刷維持主圖第一順位');
  assert.deepEqual(Array.from(sandbox.detailImageFallbackCandidates({ ...data, images: twCard.images }, selected)), [jpBackup], '舊快取的回應（日版圖還在 images）只納入合規同卡日版圖');
  const extra = data.fallbackImageUrls;

  const fallbackItems = sandbox.cardFallbackItems(data, selected, [...primarySources, ...extra]);
  const html = sandbox.resilientImage(primarySources[0], '皮卡丘', '圖片待補', { region: 'TW', game: 'pokemon', fallbacks: fallbackItems });
  assert.match(html, new RegExp(`src="${primary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(html, /data-fallbacks="\[\{&quot;url&quot;:&quot;https:\/\/www\.pokemon-card\.com\/policy-embedded\.svg&quot;,&quot;region&quot;:&quot;JP&quot;\}\]"/);

  // 嚴格隔離：不得把其他語言、其他印刷、不同卡、不合規來源／過期授權／需轉存、非台版或非寶可夢遊戲混成候選
  const guardedCard = {
    id: 'pokemon-tw-guard',
    canonicalId: 'canon-1',
    game: 'pokemon',
    region: 'TW',
    physicalCardIds: ['pokemon-tw-guard', 'pokemon-jp-guard'],
    printings: [{ id: 'print-tw-1', cardId: 'pokemon-tw-guard', region: 'TW', language: 'zh-TW', imageUrl: primary, metadata: { variantKey: 'normal' } }],
    images: [
      { imageUrl: 'https://assets.tcgdex.net/en/sv1/1/low.webp', language: 'en-US', source: 'tcgdex', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://assets.tcgdex.net/ko/sv1/1/low.webp', language: 'ko-KR', source: 'tcgdex', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/fr.jpg', language: 'fr-FR', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/other-card.jpg', cardId: 'pokemon-other-999', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/other-canon.jpg', canonicalId: 'canon-other', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/other-printing.jpg', printingId: 'print-tw-2', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/other-variant.jpg', variantKey: 'alt-1', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/not-displayable.jpg', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-displayable' },
      { imageUrl: 'https://www.pokemon-card.com/rehost.jpg', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRehostRequired: true, imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/expired.jpg', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'licensed', imageLicenseExpiresAt: '2020-01-01T00:00:00Z' },
      { imageUrl: 'https://yuyu-tei.jp/card.jpg', language: 'ja-JP', source: 'yuyutei', imageRightsStatus: 'licensed' },
      { imageUrl: 'https://www.pokemon-card.com/unlisted.jpg', language: 'ja-JP', source: 'unlisted-source', imageRightsStatus: 'not-provided' },
      { imageUrl: null, url: 'https://www.pokemon-card.com/nulled.jpg', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' },
      { imageUrl: 'https://www.pokemon-card.com/same-card-jp.jpg', cardId: 'pokemon-jp-guard', canonicalId: 'canon-1', language: 'ja-JP', source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided' }
    ]
  };
  assert.deepEqual(
    Array.from(sandbox.detailImageFallbackCandidates(guardedCard, guardedCard.printings[0])),
    ['https://www.pokemon-card.com/same-card-jp.jpg']
  );

  // 非台版印刷與其他遊戲（遊戲王、航海王）不走這條詳細頁台→日補圖
  assert.deepEqual(
    Array.from(sandbox.detailImageFallbackCandidates(guardedCard, { ...guardedCard.printings[0], region: 'JP', language: 'ja-JP' })),
    []
  );
  assert.deepEqual(
    Array.from(sandbox.detailImageFallbackCandidates({ ...guardedCard, game: 'yugioh' }, guardedCard.printings[0])),
    []
  );
  assert.deepEqual(
    Array.from(sandbox.detailImageFallbackCandidates({ ...guardedCard, game: 'onepiece' }, guardedCard.printings[0])),
    []
  );

  // 確認 openCard 只在非 standIn 且有主圖時把 detailImageFallbackCandidates 併入 fallbacks，不改動放大來源
  assert.match(uiSource, /const detailExtraFallbacks=!standIn&&detailImageUrl\?detailImageFallbackCandidates\(c,selectedPrinting\):\[\];/);
  assert.match(uiSource, /fallbacks:cardFallbackItems\(c,selectedPrinting,\[\.\.\.detailImageSources,\.\.\.\(c\.fallbackImageUrls\|\|\[\]\),\.\.\.detailExtraFallbacks\]\)/);
});

test('慢網預覽：詳細資料還沒回來時，日版圖一出現就有標示，換回台版圖或缺圖就收掉', () => {
  const { sandbox, timers, fail, load } = createRuntimeHarness();
  Object.assign(sandbox, { wallPrinting: () => null, wallName: c => c.nameZh, image: c => c.imageUrl, cardRgbLetter: () => '', cardNumberLabel: () => '001', cardRarityMarkup: () => 'C', cardWatermarkOptions: () => ({}) });
  vm.runInContext(uiSource.slice(uiSource.indexOf('function detailPreviewMarkup'), uiSource.indexOf('const detailPainted=')), sandbox);
  const jp = 'https://www.pokemon-card.com/jp.jpg';
  const card = { id: 'tw-1', game: 'pokemon', region: 'TW', nameZh: '皮卡丘', imageUrl: 'https://asia.pokemon-card.com/tw/1.png', printings: [], fallbackImageUrls: [jp], fallbackImageRegions: ['JP'] };
  const html = sandbox.detailPreviewMarkup(card);
  const position = html.match(/<div class="detail-position">(.*?)<\/div>/);
  assert.ok(position, '預覽要有放標示的位置');
  assert.equal(position[1], '', '台版圖還沒失敗前不先標示');

  const visual = makeNode('div', { className: 'detail-visual' }), pos = makeNode('div', { className: 'detail-position' });
  const img = makeNode('img', { dataset: { imgError: 'card', imgRegion: 'TW', imgGame: 'pokemon', fallbacks: JSON.stringify([{ url: jp, region: 'JP' }]) } });
  img.src = card.imageUrl;
  visual.append(img, makeNode('span'), pos);
  fail(img); timers.pop()[0](); fail(img);
  assert.equal(img.style.visibility, 'hidden', '日版圖載完前不露出');
  load(img);
  assert.equal(pos.querySelector('.card-lang-note')?.textContent, '暫用日版卡圖');
  fail(img);
  assert.equal(pos.querySelector('.card-lang-note'), null);

  // 唯一的圖就是日版（台版沒有自己的圖）：一開始就標；地區欄寫 TW 也以日版官方網址為準
  const only = sandbox.detailPreviewMarkup({ ...card, imageUrl: jp, printings: [{ region: 'TW', imageUrl: jp }], fallbackImageUrls: [] });
  assert.match(only, /<div class="detail-position"><span class="badge card-lang-note"[^>]*>暫用日版卡圖<\/span>/);
  assert.match(only, /data-fallback-region="JP"/);
  // 推定的卡在預覽就要看得到，不等詳細資料；其他卡沒有
  const inferred = officialListing => /listing-note[^>]*>依日版推定</.test(sandbox.detailPreviewMarkup({ ...card, printings: [{ region: 'TW', metadata: { officialListing } }] }));
  assert.deepEqual(['tw-jp-inferred', 'tw-not-listed', undefined].map(inferred), [true, false, false]);
  // 日版卡看日版圖不標
  assert.doesNotMatch(sandbox.detailPreviewMarkup({ ...card, region: 'JP', imageUrl: jp, fallbackImageUrls: [] }), /card-lang-note|data-fallback-region/);
});

test('放大視窗：換成日版圖才標示，換卡、換回台版圖、全部失敗都收掉，五語都有', async () => {
  const tw = 'https://asia.pokemon-card.com/tw/1.png', jp = 'https://www.pokemon-card.com/jp.jpg', ok = 'https://asia.pokemon-card.com/tw/2.png';
  for (const lang of LOCALES) {
    const { sandbox } = createRuntimeHarness(await readLocale(lang));
    const parts = new Map();
    const zoom = makeNode('div');
    zoom.style.removeProperty = () => {};
    zoom.classList.toggle = () => {};
    zoom.setAttribute = zoom.addEventListener = () => {};
    zoom.querySelectorAll = () => [];
    zoom.querySelector = sel => {
      if (sel === '[data-zoom-note]' && !/data-zoom-note/.test(zoom.innerHTML)) return null;
      if (!parts.has(sel)) { const node = makeNode('div'); node.addEventListener = () => {}; node.classList.toggle = () => {}; node.complete = false; node.replaceWith = next => { next.complete = false; next.replaceWith = node.replaceWith; parts.set(sel, next); }; node.hidden = sel === '[data-zoom-note]'; parts.set(sel, node); }
      return parts.get(sel);
    };
    const rows = [{ id: 'a' }, { id: 'b' }];
    const inferredText = { 'zh-TW': '依日版推定', 'zh-CN': '依日版推定', en: 'Inferred from JP card', ja: '日本版から推定', ko: '일본판 기준 추정' }[lang];
    Object.assign(sandbox, {
      $: () => zoom, clearTimeout() {}, window: { installDialogFocus() {} }, setZoomModalInert() {}, announceLive() {}, triggerLightBuzz() {}, mobileMotionAllowed: () => false,
      wrapCardIndex: (i, d, n) => (i + d + n) % n,
      zoomItemFromCard: row => (row.id === 'a' ? { alt: 'a', sources: [tw, jp], jpSources: [jp], jpInferred: true } : { alt: 'b', sources: [ok], jpSources: [] })
    });
    vm.runInContext(uiSource.slice(uiSource.indexOf('let cardZoomSession=0;'), uiSource.indexOf('function activateDetailInteractions')), sandbox);
    sandbox.openCardZoom([tw, jp], '皮卡丘', { jpSources: [jp], list: { items: rows, index: 0 } });
    assert.ok(zoom.innerHTML.includes(` data-zoom-inferred hidden>${inferredText}<`), `${lang} 沒標記的卡先藏著`);
    sandbox.openCardZoom([tw, jp], '皮卡丘', { jpSources: [jp], jpInferred: true, list: { items: rows, index: 0 } });
    assert.ok(zoom.innerHTML.includes(` data-zoom-inferred>${inferredText}<`), `${lang} 推定的卡直接標`);
    const img = () => parts.get('.card-zoom-image'), note = parts.get('[data-zoom-note]');
    assert.ok(note, `${lang} 放大視窗要有標示`);
    const text = zoom.innerHTML.match(/data-zoom-note hidden>([^<]*)</)[1];
    assert.equal(text, { 'zh-TW': '暫用日版卡圖', 'zh-CN': '暂用日版卡图', en: 'Using Japanese artwork', ja: '日本版の画像を仮表示', ko: '일본판 이미지 임시 사용' }[lang]);
    const state = () => [img().src, note.hidden, img().style.visibility];
    assert.deepEqual(state(), [tw, true, '']);
    img().onerror();
    assert.deepEqual(state(), [jp, true, 'hidden'], '日版圖載完前不露出');
    img().onload();
    assert.deepEqual(state(), [jp, false, '']);
    zoom.onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.deepEqual(state(), [ok, true, 'hidden'], '新圖到之前不留著沒標示的日版圖');
    img().onload();
    assert.deepEqual(state(), [ok, true, '']);
    assert.equal(parts.get('[data-zoom-inferred]').hidden, true, '換到一般卡就收掉');
    zoom.onkeydown({ key: 'ArrowLeft', preventDefault() {} });
    assert.equal(parts.get('[data-zoom-inferred]').hidden, false);
    img().onerror(); img().onload();
    assert.deepEqual(state(), [jp, false, '']);
    zoom.onkeydown({ key: 'ArrowLeft', preventDefault() {} });
    img().onerror();
    assert.deepEqual([img().hidden, note.hidden], [true, true], '缺圖不留標示');
  }
});

test('依日版推定：卡牆、詳細頁與提示文字五語都寫清楚；對過卡面的維持原標示，日版、美版與一般台版都沒有', async () => {
  const cardWith = (region, officialListing) => ({ id: 'x-1', game: 'pokemon', printings: [{ cardId: 'x-1', region, metadata: officialListing ? { officialListing } : {} }] });
  const words = {
    'zh-TW': ['依日版推定', /卡號、稀有度與卡圖依日版推定，還沒對過中文版實卡/], 'zh-CN': ['依日版推定', /卡号、稀有度与卡图依日版推定，还没对过繁中版实卡/],
    en: ['Inferred from JP card', /number, rarity and image.*Japanese.*not been checked.*Traditional Chinese card/], ja: ['日本版から推定', /番号・レアリティ・画像.*日本版.*繁体字中国語版の実物では未確認/], ko: ['일본판 기준 추정', /번호, 레어도, 이미지.*일본판.*번체 중국어판 실물/]
  };
  for (const lang of LOCALES) {
    const { sandbox } = createRuntimeHarness(await readLocale(lang));
    Object.assign(sandbox, { printingSeries: () => null, setCodeText: () => '', detailNumber: () => '101', rarityMarkup: text => text });
    vm.runInContext(uiSource.slice(uiSource.indexOf('function detailKeyFacts'), uiSource.indexOf('// 詳細頁的收藏按鈕')), sandbox);
    const [text, tip] = words[lang], card = cardWith('TW', 'tw-jp-inferred');
    for (const html of [sandbox.listingBadge(card), sandbox.listingNote(card), sandbox.detailKeyFacts(card, card.printings[0])]) {
      assert.ok(html.includes(`>${text}<`), `${lang} ${html}`);
      assert.match(html, tip, lang);
    }
    const checked = sandbox.listingBadge(cardWith('TW', 'tw-not-listed'));
    assert.ok(checked && !checked.includes(text) && !/非官方卡表|unofficial card list|非公式カードリスト|비공식 카드 목록/.test(checked), `${lang} ${checked}`);
    for (const [region, listing] of [['TW'], ['JP'], ['US'], ['JP', 'jp-not-listed']]) assert.ok(!sandbox.listingBadge(cardWith(region, listing)).includes(text), `${lang} ${region}`);
  }
});

test('卡片頁上下張與推薦區小圖：台版主圖 503 改載日版圖後補五語標示，備援也失敗則退回圖片待補並清標', async () => {
  const twUrl = 'https://asia.pokemon-card.com/tw/card-img/tw503-100.png';
  const jpUrl = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/100.jpg';
  const expected = {
    'zh-TW': '暫用日版卡圖',
    'zh-CN': '暂用日版卡图',
    en: 'Using Japanese artwork',
    ja: '日本版の画像を仮表示',
    ko: '일본판 이미지 임시 사용'
  };
  for (const lang of LOCALES) {
    const { timers, fail, load } = createRuntimeHarness(await readLocale(lang));
    // 1) 上一張／下一張 (.detail-related .recs-nav a)
    const rel = makeNode('section', { className: 'detail-related recs' });
    const nav = makeNode('nav', { className: 'recs-nav' });
    const a = makeNode('a', { className: 'recs-nav-prev' });
    const img = makeNode('img', {
      dataset: { imgError: 'card', imgRegion: 'TW', imgGame: 'pokemon', fallbacks: JSON.stringify([{ url: jpUrl, region: 'JP' }]) }
    });
    img.src = twUrl;
    const missing = makeNode('span', { className: 'rec-art-missing' });
    missing.hidden = true;
    const textWrap = makeNode('span');
    a.append(img, missing, textWrap);
    nav.append(a);
    rel.append(nav);

    fail(img); timers.pop()[0](); fail(img);
    assert.equal(img.src, jpUrl);
    assert.equal(textWrap.querySelector('.card-lang-note'), null, '日版圖載入前不先標');
    load(img);
    assert.equal(textWrap.querySelector('.card-lang-note')?.textContent, expected[lang], `${lang} recs-nav 補標`);
    fail(img);
    assert.equal(textWrap.querySelector('.card-lang-note'), null, `${lang} 全失敗清標`);
    assert.deepEqual([img.hidden, missing.hidden], [true, false]);

    // 2) 同稀有度／同名橫排 (.detail-related .shelf a)
    const shelf = makeNode('div', { className: 'shelf' });
    const sa = makeNode('a');
    const simg = makeNode('img', {
      dataset: { imgError: 'card', imgRegion: 'TW', imgGame: 'pokemon', fallbacks: JSON.stringify([{ url: jpUrl, region: 'JP' }]) }
    });
    simg.src = twUrl;
    const smissing = makeNode('span', { className: 'rec-art-missing' });
    smissing.hidden = true;
    const cap = makeNode('span', { className: 'cap' });
    sa.append(simg, smissing, cap);
    shelf.append(sa);
    rel.append(shelf);

    fail(simg); timers.pop()[0](); fail(simg); load(simg);
    assert.equal(cap.querySelector('.card-lang-note')?.textContent, expected[lang], `${lang} shelf 補標`);
    fail(simg);
    assert.equal(cap.querySelector('.card-lang-note'), null, `${lang} shelf 全失敗清標`);
    assert.deepEqual([simg.hidden, smissing.hidden], [true, false]);
  }
});

test('相關卡延遲載入借圖：佔位圖期間「暫用日版卡圖」維持隱藏，備援圖真的載入後才顯示，載入失敗清掉', () => {
  const jpUrl = 'https://www.pokemon-card.com/assets/images/card_images/large/S11/102.jpg';
  const placeholder = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 140 195'/%3E";
  const { timers, fail, load } = createRuntimeHarness();

  // 建立與 mountRelatedCards 相同結構（shelf 卡片，初始帶 data-src 與 hidden 的 .card-lang-note）
  const rel = makeNode('section', { className: 'detail-related recs' });
  const shelf = makeNode('div', { className: 'shelf' });
  const a = makeNode('a');
  const img = makeNode('img', {
    dataset: {
      src: jpUrl,
      imgError: 'card',
      imgRegion: 'TW',
      imgGame: 'pokemon',
      fallbackRegion: 'JP'
    }
  });
  img.src = placeholder;
  const missing = makeNode('span', { className: 'rec-art-missing' });
  missing.hidden = true;
  const cap = makeNode('span', { className: 'cap' });
  const note = makeNode('span', { className: 'badge card-lang-note', dataset: { runtimeFallbackNote: '1' } });
  note.hidden = true;
  note.textContent = '暫用日版卡圖';
  cap.append(note);
  a.append(img, missing, cap);
  shelf.append(a);
  rel.append(shelf);

  // 1) 未捲入視窗：透明佔位 SVG 觸發 load，因 data-src 仍在，標示維持 hidden
  load(img);
  assert.equal(note.hidden, true, '透明佔位圖 load 不可提早顯示借圖標示');

  // 2) 捲入視窗：loadWhenNear 換上日版網址並移除 data-src，圖片尚未 load 前標示仍 hidden
  img.src = jpUrl;
  delete img.dataset.src;
  assert.equal(note.hidden, true, '備援圖尚未載入完成前標示不可顯示');

  // 3) 日版備援圖真的載入成功：標示轉為可見
  load(img);
  assert.equal(note.hidden, false, '備援圖載入成功後應顯示「暫用日版卡圖」');
  assert.equal(cap.querySelector('.card-lang-note')?.textContent, '暫用日版卡圖');

  // 4) 若另一張借圖備援一開始載入失敗（含重試失敗）：清掉標示並顯示「圖片待補」
  const a2 = makeNode('a');
  const img2 = makeNode('img', {
    dataset: { imgError: 'card', imgRegion: 'TW', imgGame: 'pokemon', fallbackRegion: 'JP' }
  });
  img2.src = jpUrl;
  const missing2 = makeNode('span', { className: 'rec-art-missing' });
  missing2.hidden = true;
  const cap2 = makeNode('span', { className: 'cap' });
  const note2 = makeNode('span', { className: 'badge card-lang-note', dataset: { runtimeFallbackNote: '1' } });
  note2.hidden = true;
  note2.textContent = '暫用日版卡圖';
  cap2.append(note2);
  a2.append(img2, missing2, cap2);
  shelf.append(a2);

  fail(img2);
  assert.equal(cap2.querySelector('.card-lang-note'), null, '第一次失敗即清掉標示');
  timers.pop()[0]();
  fail(img2);
  assert.equal(cap2.querySelector('.card-lang-note'), null, '重試仍失敗不可殘留標示');
  assert.deepEqual([img2.hidden, missing2.hidden], [true, false]);
});
