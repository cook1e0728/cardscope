import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { createReadApi } from '../providers/read-api.mjs';
import { tStub } from './helpers/t-stub.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

test('cardMetadataRows 渲染 metadata.art.illustrator 為可點擊按鈕並跳脫特殊字元', async () => {
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const code = ui.slice(ui.indexOf('const illustratorButtonMarkup='), ui.indexOf('async function copyCardText'));
  const ctx = vm.createContext({ t: tStub, e: esc });
  vm.runInContext(code, ctx);
  ctx.card = { metadata: { supertype: 'Pokémon', art: { illustrator: 'miki <kudo> & "A"' } } };
  const html = vm.runInContext('cardMetadataRows(card)', ctx);
  assert.match(html, /<dt>繪師<\/dt><dd><button type="button" class="illustrator-link" data-illustrator-search="miki &lt;kudo&gt; &amp; &quot;A&quot;">miki &lt;kudo&gt; &amp; &quot;A&quot;<\/button><\/dd>/);
  assert.equal(vm.runInContext('cardMetadataRows({ metadata: {} })', ctx), '');
});

test('點擊繪師按鈕會關閉詳細頁並以 illustrator 參數執行搜尋', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const ui = await readFile(new URL('../ui-enhancements.js', import.meta.url), 'utf8');
  const clickStart = ui.indexOf("document.addEventListener('click',event=>{\n  const artistBtn");
  const clickEnd = ui.indexOf('// 頂端列', clickStart);
  const clickHandlerCode = ui.slice(clickStart, clickEnd);

  const calls = [];
  const qEl = { value: '' };
  const heroQEl = { value: '' };
  const cardsEl = { classList: { remove() {}, add() {} }, innerHTML: '' };
  const loadMoreEl = { style: {}, disabled: false, removeAttribute() {} };
  const elements = {
    q: qEl,
    heroQ: heroQEl,
    browseRegion: { value: 'all' },
    cardsSection: { classList: { add() {} } },
    cardTools: { hidden: true },
    cards: cardsEl,
    loadMore: loadMoreEl,
    cardsTitle: { textContent: '', focus() {} },
    cardsMeta: { textContent: '' },
    appliedFilters: { hidden: true, innerHTML: '' }
  };

  let closed = 0;
  const listeners = {};
  const ctx = vm.createContext({
    document: {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      getElementById: id => elements[id] || null,
      querySelector: () => null,
      activeElement: null,
      body: { dataset: {} },
      dispatchEvent() {}
    },
    window: {},
    $: id => elements[id] || null,
    t: tStub,
    e: esc,
    G: () => ({}),
    rn: r => r,
    browse: { rows: [] },
    game: 'all',
    siteView: '',
    searchRequestVersion: 0,
    currentCardRows: [],
    cardDisplayState: '',
    clearProduct() {},
    syncSearchClear() {},
    syncCardsMode() {},
    syncSort() {},
    setNoticeState() {},
    setCardDisplayState() {},
    scrollBelowHeader() {},
    cards(rows) { ctx.currentCardRows = rows; },
    markCardImageScope() {},
    emptySearchMarkup: () => '',
    fetchTimeoutOpts: () => null,
    URLSearchParams,
    CustomEvent: class { constructor(name, init) { this.name = name; this.detail = init?.detail; } },
    fetch: async url => {
      calls.push(url);
      return { ok: true, json: async () => ({ data: [{ id: 'c1', game: 'pokemon', nameZh: '皮卡丘' }], meta: { total: 1, offset: 0, limit: 48, hasMore: false } }) };
    }
  });
  ctx.window = ctx;
  ctx.closeCardDetail = () => { closed += 1; };

  const searchCode = html.slice(html.indexOf('let activeSearch=null'), html.indexOf('const MARKET_VARIANTS='));
  vm.runInContext(searchCode, ctx);
  vm.runInContext(clickHandlerCode, ctx);

  await listeners.click({ target: { closest: sel => (sel === '[data-illustrator-search]' ? { dataset: { illustratorSearch: 'miki kudo' } } : null) } });
  await new Promise(resolve => setImmediate(resolve));

  assert.equal(closed, 1);
  assert.equal(qEl.value, 'miki kudo');
  assert.equal(heroQEl.value, 'miki kudo');
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^\/api\/search\?illustrator=miki\+kudo&/);
});

test('/api/search?illustrator=<name> 精確比對 metadata->art->>illustrator 並回傳標準搜尋格式', async () => {
  const seenQueries = [];
  const fakeFetch = async input => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.pathname.endsWith('/tcg_cards')) {
      if (u.searchParams.has('metadata->art->>illustrator')) seenQueries.push(u.searchParams.get('metadata->art->>illustrator'));
      else return new Response(JSON.stringify([]), { status: 200, headers: { 'content-range': '*/0' } });
      return new Response(JSON.stringify([
        {
          id: 'pokemon-jp-sv2a-168',
          canonicalId: 'pokemon-jp-sv2a-168',
          game: 'pokemon',
          seriesId: 'pokemon-jp-sv2a',
          officialCardNumber: '168',
          rarity: 'AR',
          nameZh: '小火龍',
          nameJa: 'ヒトカゲ',
          nameEn: null,
          metadata: { art: { illustrator: 'miki kudo' } },
          printings: [{ id: 'p1', cardId: 'pokemon-jp-sv2a-168', region: 'JP', language: 'ja-JP', seriesId: 'pokemon-jp-sv2a', localSetCode: 'SV2a', localCardNumber: '168/165', rarity: 'AR' }]
        }
      ]), { status: 200, headers: { 'content-range': '0-0/1' } });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
  const api = createReadApi({
    env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'secret' },
    fetchFn: fakeFetch,
    edgeCache: null
  });
  const ctx = { waitUntil() {} };
  const url = new URL('https://cardseektcg.com/api/search?illustrator=miki+kudo&region=ALL&limit=48');
  const res = await api.handle('search', new Request(url), url, ctx, {});
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(seenQueries, ['eq.miki kudo']);
  assert.equal(body.data.length, 1);
  assert.equal(body.data[0].id, 'pokemon-jp-sv2a-168');
  assert.equal(body.meta.match, 'illustrator');
  assert.equal(body.meta.total, 1);
  assert.equal(body.meta.parsed.illustrator, 'miki kudo');
});

test('繪師搜尋帶入同 canonical 的其他版卡（日版卡列有繪師、台版卡列有圖），總數只算比對到的卡', async () => {
  const jaCard = { id: 'pokemon-tcgdex-ja-sv2d-077', canonicalId: 'pokemon-official-tw-sv2d-077', game: 'pokemon', seriesId: 'pokemon-tcgdex-ja-sv2d', officialCardNumber: '077', rarity: 'AR', nameZh: '巧鍛匠', metadata: { art: { illustrator: 'Tika Matsuno' } },
    printings: [{ id: 'pj', cardId: 'pokemon-tcgdex-ja-sv2d-077', region: 'JP', language: 'ja-JP', seriesId: 'pokemon-tcgdex-ja-sv2d', localCardNumber: '077/071', rarity: 'AR' }] };
  const twCard = { id: 'pokemon-official-tw-sv2d-077', canonicalId: 'pokemon-official-tw-sv2d-077', game: 'pokemon', seriesId: 'pokemon-tcgdex-tw-sv2d', officialCardNumber: '077', rarity: 'AR', nameZh: '巧鍛匠', metadata: {},
    printings: [{ id: 'pt', cardId: 'pokemon-official-tw-sv2d-077', region: 'TW', language: 'zh-TW', seriesId: 'pokemon-tcgdex-tw-sv2d', localCardNumber: '077/071', rarity: 'AR' }] };
  const fakeFetch = async input => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.pathname.endsWith('/tcg_cards')) {
      if (u.searchParams.has('metadata->art->>illustrator')) return new Response(JSON.stringify([jaCard]), { status: 200, headers: { 'content-range': '0-0/1' } });
      assert.equal(u.searchParams.get('canonical_id'), 'in.("pokemon-official-tw-sv2d-077")');
      return new Response(JSON.stringify([jaCard, twCard]), { status: 200, headers: { 'content-range': '0-1/2' } });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
  const api = createReadApi({ env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'secret' }, fetchFn: fakeFetch, edgeCache: null });
  const url = new URL('https://cardseektcg.com/api/search?illustrator=Tika+Matsuno&region=ALL&limit=48');
  const body = await (await api.handle('search', new Request(url), url, { waitUntil() {} }, {})).json();
  assert.equal(body.meta.total, 1);
  assert.equal(body.data.length, 1);
  assert.deepEqual(body.data[0].printings.map(p => p.region).sort(), ['JP', 'TW']);
});

test('繪師搜尋帶回 card_images：版本沒有 image_url 的卡（日本官方圖）也有圖，未授權的圖片網址被清掉', async () => {
  const official = 'https://www.pokemon-card.com/assets/images/card_images/large/S8b/041034_P_NAGETSUKESARU.jpg';
  const card = { id: 'pokemon-tcgdex-ja-s8b-203', canonicalId: 'pokemon-tcgdex-ja-s8b-203', game: 'pokemon', seriesId: 'pokemon-tcgdex-ja-s8b', officialCardNumber: '203', rarity: 'CHR', nameZh: '投擲猴', metadata: { art: { illustrator: 'nagimiso' } },
    printings: [{ id: 'p', cardId: 'pokemon-tcgdex-ja-s8b-203', region: 'JP', language: 'ja-JP', seriesId: 'pokemon-tcgdex-ja-s8b', localCardNumber: '203/184', rarity: 'CHR' }],
    images: [{ imageUrl: official, source: 'pokemon-card-official-jp', imageRightsStatus: 'not-provided', isPrimary: true }, { imageUrl: 'https://blocked.example/x.png', source: 'unknown-source', imageRightsStatus: 'denied' }] };
  const seenSelects = [];
  const fakeFetch = async input => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.pathname.endsWith('/tcg_cards')) {
      seenSelects.push(u.searchParams.get('select'));
      return new Response(JSON.stringify([card]), { status: 200, headers: { 'content-range': '0-0/1' } });
    }
    return new Response(JSON.stringify([]), { status: 200 });
  };
  const api = createReadApi({ env: { SUPABASE_URL: 'https://main.example.test', SUPABASE_SERVICE_KEY: 'secret' }, fetchFn: fakeFetch, edgeCache: null });
  const url = new URL('https://cardseektcg.com/api/search?illustrator=nagimiso&region=ALL&limit=48');
  const body = await (await api.handle('search', new Request(url), url, { waitUntil() {} }, {})).json();
  assert.match(seenSelects[0], /images:card_images\(/);
  assert.equal(body.data[0].imageUrl, official);
  assert.ok(!JSON.stringify(body).includes('blocked.example'), '未授權圖片網址不外流');
});
