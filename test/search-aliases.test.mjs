// 社群縮寫展開：整串或其中一個詞完全等於縮寫才換；沒有資料檔時安全略過。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAliasIndex, expandSearchAliases, loadSearchAliases, setSearchAliasesForTests } from '../providers/search-aliases.mjs';
import { parseSearchQuery } from '../providers/search-query.mjs';
import { closeHttpServer, importTestServer, listenOnUsablePort } from './helpers/test-server.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/pokemon-search-aliases.json', import.meta.url), 'utf8'));
const index = buildAliasIndex(fixture);

test('buildAliasIndex 略過空的、與縮寫相同的、重複的項目；壞資料不丟例外', () => {
  assert.deepEqual([...index], [['皮捷', '皮卡丘&捷克羅姆'], ['bw龍', '捷克羅姆 萊希拉姆']]);
  for (const bad of [null, undefined, {}, { entries: 'x' }, { entries: [null, 1, {}] }]) assert.equal(buildAliasIndex(bad).size, 0);
});

test('整串、單詞、黏著稀有度字母都能展開；其餘字串原樣不動', () => {
  assert.equal(expandSearchAliases('皮捷', index), '皮卡丘&捷克羅姆');
  assert.equal(expandSearchAliases(' 皮捷 ', index), '皮卡丘&捷克羅姆');
  assert.equal(expandSearchAliases('皮捷 SAR', index), '皮卡丘&捷克羅姆 SAR');
  assert.equal(expandSearchAliases('SAR 皮捷 日版', index), 'SAR 皮卡丘&捷克羅姆 日版');
  assert.equal(expandSearchAliases('皮捷SAR', index), '皮卡丘&捷克羅姆SAR');
  assert.equal(parseSearchQuery(expandSearchAliases('皮捷SAR', index)).name, '皮卡丘&捷克羅姆');
  assert.equal(expandSearchAliases('皮捷GX', index), '皮卡丘&捷克羅姆GX');
  assert.equal(expandSearchAliases('bw龍', index), '捷克羅姆 萊希拉姆');
  for (const q of ['皮卡丘', '皮捷夫', '大皮捷', '', 'SAR']) assert.equal(expandSearchAliases(q, index), q, q);
  assert.equal(expandSearchAliases('皮捷', new Map()), '皮捷');
  assert.equal(expandSearchAliases('皮捷', null), '皮捷');
});

test('展開後照一般搜尋解析：卡名帶 & 、稀有度與版本詞照拆', () => {
  const parsed = parseSearchQuery(expandSearchAliases('皮捷 SAR 日版', index));
  assert.deepEqual([parsed.name, parsed.rarities, parsed.region], ['皮卡丘&捷克羅姆', ['SAR'], 'JP']);
});

test('資料檔不存在時 loadSearchAliases 回空索引；測試可換成指定資料', async () => {
  setSearchAliasesForTests(undefined);
  const real = await loadSearchAliases();
  assert.ok(real instanceof Map);
  setSearchAliasesForTests(fixture);
  assert.equal(expandSearchAliases('皮捷', await loadSearchAliases()), '皮卡丘&捷克羅姆');
  setSearchAliasesForTests(undefined);
});

// 縮寫只當後備：原查詢有結果就不展開；原查詢 0 筆才換成 expandsTo 再搜一次，meta.aliasExpanded 標出來。
import { createServer as createHttpServer } from 'node:http';
import { createWorkerHandler } from '../worker/index.mjs';

const stubCard = (id, nameZh) => ({ id, canonicalId: id, game: 'pokemon', seriesId: 's1', officialCardNumber: '001', rarity: 'C', nameZh, nameJa: null, nameEn: null, nameKo: null, aliases: [], metadata: {}, matchRank: 0, printings: [{ id: `p-${id}`, cardId: id, seriesId: 's1', region: 'JP', language: 'ja-JP', localSetCode: 'S1', localCardNumber: '001', rarity: 'C', rarityCode: 'C', imageUrl: null, imageRehostRequired: false }] });

async function withWorkerSearch(namesByPattern, run) {
  const rpcPatterns = [];
  const fetchFn = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.pathname.endsWith('/rpc/search_cards_ranked')) {
      const body = JSON.parse(init?.body || '{}');
      rpcPatterns.push(body.p_patterns || []);
      const cards = Object.entries(namesByPattern).filter(([name]) => (body.p_patterns || []).some(p => p.includes(name))).map(([name, id]) => stubCard(id, name));
      return Response.json({ matchedBy: cards.length ? 'name' : null, matchedSeries: 0, matchCount: cards.length, groupCount: cards.length, cards });
    }
    return Response.json([]);
  };
  const handler = createWorkerHandler({ fetchFn, edgeCache: null });
  const env = { SUPABASE_URL: 'http://mock-supabase.invalid', SUPABASE_SERVICE_KEY: 'k', PUBLIC_BASE_URL: 'https://cardseektcg.com' };
  setSearchAliasesForTests(fixture);
  try {
    return await run(async q => (await handler.fetch(new Request(`https://cardseektcg.com/api/search?q=${encodeURIComponent(q)}`), env)).json(), rpcPatterns);
  } finally { setSearchAliasesForTests(undefined); }
}

test('縮寫後備：原查詢有結果時不展開（縮寫本身是卡名的一部分）', async () => {
  await withWorkerSearch({ 皮捷: 'c-literal', 皮卡丘: 'c-expanded' }, async (search, patterns) => {
    const body = await search('皮捷');
    assert.deepEqual(body.data.map(card => card.id), ['c-literal']);
    assert.equal(body.meta.aliasExpanded, undefined);
    assert.ok(patterns.every(list => list.every(p => !p.includes('皮卡丘'))), '沒有用展開後的字串查過資料庫');
  });
});

test('縮寫後備：原查詢 0 筆才換成 expandsTo 再搜，meta.aliasExpanded 標出 from／to', async () => {
  await withWorkerSearch({ 皮卡丘: 'c-expanded' }, async search => {
    const body = await search('皮捷');
    assert.deepEqual(body.data.map(card => card.id), ['c-expanded']);
    assert.deepEqual(body.meta.aliasExpanded, { from: '皮捷', to: '皮卡丘&捷克羅姆' });
    const none = await search('完全沒有的名字');
    assert.equal(none.data.length, 0);
    assert.equal(none.meta.aliasExpanded, undefined);
  });
});

test('縮寫後備：舊伺服器（server.mjs）同一規則', async () => {
  const names = { 皮卡丘: 'c-expanded' }, mock = createHttpServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const patterns = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}').p_patterns || [];
      const cards = req.url.includes('/rpc/search_cards_ranked') ? Object.entries(names).filter(([name]) => patterns.some(p => p.includes(name))).map(([name, id]) => stubCard(id, name)) : null;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(cards ? { matchedBy: cards.length ? 'name' : null, matchedSeries: 0, matchCount: cards.length, groupCount: cards.length, cards } : []));
    });
  });
  const mockPort = await listenOnUsablePort(mock);
  let started;
  setSearchAliasesForTests(fixture);
  try {
    started = await importTestServer('alias-fallback', { env: { SUPABASE_URL: `http://127.0.0.1:${mockPort}`, SUPABASE_SERVICE_KEY: 'k' } });
    const search = async q => (await fetch(`${started.baseUrl}/api/search?q=${encodeURIComponent(q)}`)).json();
    const body = await search('皮捷');
    assert.deepEqual(body.data.map(card => card.id), ['c-expanded']);
    assert.deepEqual(body.meta.aliasExpanded, { from: '皮捷', to: '皮卡丘&捷克羅姆' });
    const none = await search('完全沒有的名字');
    assert.equal(none.data.length, 0);
    assert.equal(none.meta.aliasExpanded, undefined);
  } finally {
    setSearchAliasesForTests(undefined);
    await started?.stop();
    await closeHttpServer(mock);
  }
});

test('縮寫後備：兩次都 0 筆時回原查詢的空結果，不標 aliasExpanded', async () => {
  await withWorkerSearch({}, async search => {
    const body = await search('皮捷');
    assert.equal(body.data.length, 0);
    assert.equal(body.meta.aliasExpanded, undefined);
  });
});

test('搜尋 subrequest 預算共用：冷啟動目錄＋別名展開總 fetch 次數不超過預算上限（30）', async () => {
  let fetchCount = 0;
  const fetchFn = async input => {
    fetchCount++;
    const url = new URL(typeof input === 'string' ? input : input.url);
    // 模擬冷啟動載入目錄有回傳卡片（觸發 tcg_printings 與 card_images 查詢，加上第二庫共 7 次）
    if (url.pathname.endsWith('/tcg_cards') && url.searchParams.get('order') === 'created_at.asc') {
      return Response.json([{ id: 'pokemon-s1-001', canonicalId: 'pokemon-s1-001', game: 'pokemon', seriesId: 's1', officialCardNumber: '001', rarity: 'C', nameZh: '其他卡', nameJa: null, nameEn: null, nameKo: null, aliases: [] }]);
    }
    // 模擬 RPC 失敗逼出多輪 fallback 查詢，測試兩層遞迴共用同一個 budget
    if (url.pathname.includes('/rpc/search_cards_ranked') || url.pathname.includes('/rpc/search_cards_with_siblings')) {
      return new Response('rpc error', { status: 500 });
    }
    if (url.pathname.endsWith('/tcg_series')) {
      return Response.json([{ id: 's1' }]);
    }
    if (url.pathname.endsWith('/tcg_printings') && url.searchParams.has('series_id')) {
      return Response.json([{ cardId: 'c-miss' }]);
    }
    return Response.json([]);
  };

  const handler = createWorkerHandler({ fetchFn, edgeCache: null });
  const env = {
    SUPABASE_URL: 'http://mock-main.invalid',
    SUPABASE_SERVICE_KEY: 'k1',
    SUPABASE2_URL: 'http://mock-ip2.invalid',
    SUPABASE2_SERVICE_KEY: 'k2',
    PUBLIC_BASE_URL: 'https://cardseektcg.com'
  };
  setSearchAliasesForTests(fixture);
  try {
    const res = await handler.fetch(new Request('https://cardseektcg.com/api/search?q=%E7%9A%AE%E6%8D%B7'), env);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(Array.isArray(body.data));
    assert.ok(fetchCount > 7, `應確實執行冷啟動目錄與搜尋查詢，實際 ${fetchCount}`);
    assert.ok(fetchCount <= 30, `冷啟動＋別名展開總 fetch 次數不應超過 30，實際 ${fetchCount}`);
  } finally {
    setSearchAliasesForTests(undefined);
  }
});

test('多遊戲搜尋別名：依遊戲載入與合併載入皆可用，不保留空目標或重複別名', async () => {
  setSearchAliasesForTests(undefined);
  try {
    const haikyuu = await loadSearchAliases('haikyuu');
    assert.equal(expandSearchAliases('黑尾鐵朗', haikyuu), '黒尾 鉄朗');
    assert.equal(expandSearchAliases('月島螢', haikyuu), '月島 蛍');

    const weiss = await loadSearchAliases('weiss-schwarz');
    assert.equal(expandSearchAliases('芙莉蓮', weiss), 'フリーレン');

    const ua = await loadSearchAliases('union-arena');
    assert.equal(expandSearchAliases('紅月卡蓮', ua), '紅月 カレン');
    assert.equal(expandSearchAliases('五條悟', await loadSearchAliases('unionarena')), '五条 悟');

    const op = await loadSearchAliases('onepiece');
    assert.equal(expandSearchAliases('五檔', op), '蒙其・D・魯夫');
    assert.equal(expandSearchAliases('尼卡', op), '蒙其・D・魯夫');
    assert.equal(expandSearchAliases('紅髮', op), '傑克');
    assert.equal(expandSearchAliases('女帝', op), '波雅・漢考克');
    assert.equal(expandSearchAliases('白鬍子', op), '艾德華・紐蓋特');
    assert.equal(expandSearchAliases('五檔日版', op), '蒙其・D・魯夫日版');

    assert.equal((await loadSearchAliases('non-existent-game')).size, 0);

    const all = await loadSearchAliases();
    assert.equal(expandSearchAliases('皮捷', all), '皮卡丘&捷克羅姆');
    assert.equal(expandSearchAliases('尼卡', all), '蒙其・D・魯夫');
    assert.equal(expandSearchAliases('黑尾鐵朗', all), '黒尾 鉄朗');
    assert.equal(expandSearchAliases('芙莉蓮', all), 'フリーレン');
    assert.equal(expandSearchAliases('五條悟', all), '五条 悟');
  } finally {
    setSearchAliasesForTests(undefined);
  }
});

test('新別名 JSON 資料檔格式與筆數符合 10–30 筆規範', async () => {
  const { foldSearch } = await import('../providers/search-query.mjs');
  for (const file of [
    '../data/onepiece-search-aliases.json',
    '../data/haikyuu-search-aliases.json',
    '../data/weiss-schwarz-search-aliases.json',
    '../data/unionarena-search-aliases.json'
  ]) {
    const data = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
    assert.equal(data.version, 1);
    assert.equal(data.source, 'cardscope-curated');
    assert.ok(Array.isArray(data.entries) && data.entries.length >= 10 && data.entries.length <= 30, `${file} count=${data.entries?.length}`);
    const seen = new Set();
    for (const entry of data.entries) {
      assert.ok(String(entry.alias || '').trim(), `${file} empty alias`);
      assert.ok(String(entry.expandsTo || '').trim(), `${file} empty expandsTo`);
      assert.ok(String(entry.evidence || '').trim(), `${file} empty evidence`);
      const folded = foldSearch(entry.alias);
      assert.notEqual(folded, foldSearch(entry.expandsTo), `${file} alias matches folded expandsTo: ${entry.alias}`);
      assert.ok(!seen.has(folded), `${file} duplicate alias ${entry.alias}`);
      seen.add(folded);
    }
  }
});

test('前端 index.html：別名展開後載入更多改搜展開詞並顯示「已改搜『X』」提示', async () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /aliasExpanded:null/);
  assert.match(html, /requestQ=more&&previous\?\.aliasExpanded\?\.to\?previous\.aliasExpanded\.to:q/);
  assert.match(html, /if\((?:!illustrator&&)?more&&previous\?\.aliasExpanded\?\.to\)params\.set\('noAlias','1'\)/);
  assert.match(html, /activeSearch\.aliasExpanded=meta\.aliasExpanded\?\.to\?meta\.aliasExpanded:null/);
  assert.match(html, /t\('已改搜「\{q\}」',\{q:activeSearch\.aliasExpanded\.to\}\)/);
});
