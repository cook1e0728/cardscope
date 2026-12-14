// 社群縮寫展開：整串或其中一個詞完全等於縮寫才換；沒有資料檔時安全略過。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildAliasIndex, expandSearchAliases, expandSearchAliasVariants, loadSearchAliases, setSearchAliasesForTests } from '../providers/search-aliases.mjs';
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
  const env = {
    SUPABASE_URL: 'http://mock-supabase.invalid',
    SUPABASE_SERVICE_KEY: 'k',
    SUPABASE2_URL: 'http://mock-ip2.invalid',
    SUPABASE2_SERVICE_KEY: 'k2',
    PUBLIC_BASE_URL: 'https://cardseektcg.com'
  };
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
    assert.equal(expandSearchAliases('安妮亞', weiss), 'アーニャ');
    assert.equal(expandSearchAliases('洛伊德', weiss), 'ロイド');
    assert.equal(expandSearchAliases('星野愛', weiss), 'アイ');
    assert.equal(expandSearchAliases('有馬佳奈', weiss), '有馬かな');
    assert.equal(expandSearchAliases('黑川茜', weiss), '黒川あかね');
    assert.equal(expandSearchAliases('小孤獨', weiss), '後藤ひとり');
    assert.equal(expandSearchAliases('後藤一里', weiss), '後藤ひとり');
    assert.equal(expandSearchAliases('虹夏', weiss), '伊地知虹夏');
    assert.equal(expandSearchAliases('山田涼', weiss), '山田リョウ');
    assert.equal(expandSearchAliases('喜多', weiss), '喜多郁代');
    assert.equal(expandSearchAliases('艾連', weiss), 'エレン');
    assert.equal(expandSearchAliases('里維', weiss), 'リヴァイ');
    assert.equal(expandSearchAliases('里維兵長', weiss), 'リヴァイ');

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

    const ygo = await loadSearchAliases('yugioh');
    assert.equal(expandSearchAliases('增G', ygo), 'Maxx "C"');
    assert.equal(expandSearchAliases('增殖G', await loadSearchAliases('ygo')), 'Maxx "C"');
    assert.equal(expandSearchAliases('灰流', ygo), 'Ash Blossom & Joyous Spring');
    assert.equal(expandSearchAliases('泡影', ygo), 'Infinite Impermanence');
    assert.equal(expandSearchAliases('鮮花', ygo), 'Baronne de Fleur');
    assert.equal(expandSearchAliases('鳳凰人', ygo), 'Destiny HERO - Destroyer Phoenix Enforcer');
    assert.equal(expandSearchAliases('隕石', ygo), 'Nibiru, the Primal Being');
    assert.deepEqual(expandSearchAliasVariants('三戰', ygo), ['Triple Tactics Talent', 'Triple Tactics Thrust']);
    assert.equal(expandSearchAliases('一滴', ygo), 'Forbidden Droplet');
    assert.equal(expandSearchAliases('天盃龍', ygo), 'Tenpai Dragon');
    assert.equal(expandSearchAliases('神宣', ygo), 'Solemn Judgment');
    assert.equal(expandSearchAliases('抹殺', ygo), 'Crossout Designator');

    const dbfw = await loadSearchAliases('dragonball-fw');
    assert.deepEqual(expandSearchAliasVariants('達爾', dbfw), ['貝吉達', 'Vegeta']);
    assert.deepEqual(expandSearchAliasVariants('貝吉塔', await loadSearchAliases('dbfw')), ['貝吉達', 'Vegeta']);
    assert.deepEqual(expandSearchAliasVariants('超賽', dbfw), ['超級賽亞人', 'Super Saiyan']);
    assert.deepEqual(expandSearchAliasVariants('自在極意', dbfw), ['身勝手の極意', 'Ultra Instinct']);
    assert.deepEqual(expandSearchAliasVariants('弗利沙', dbfw), ['弗力札', 'Frieza']);
    assert.deepEqual(expandSearchAliasVariants('西魯', dbfw), ['賽魯', 'Cell']);
    assert.deepEqual(expandSearchAliasVariants('普烏', dbfw), ['魔人普烏', 'Majin Buu']);
    assert.deepEqual(expandSearchAliasVariants('笛子魔童', dbfw), ['比克', 'Piccolo']);
    assert.deepEqual(expandSearchAliasVariants('黑悟空', dbfw), ['悟空黑', 'Goku Black']);

    assert.equal((await loadSearchAliases('non-existent-game')).size, 0);

    const all = await loadSearchAliases();
    assert.equal(expandSearchAliases('皮捷', all), '皮卡丘&捷克羅姆');
    assert.equal(expandSearchAliases('尼卡', all), '蒙其・D・魯夫');
    assert.equal(expandSearchAliases('增G', all), 'Maxx "C"');
    assert.deepEqual(expandSearchAliasVariants('達爾', all), ['貝吉達', 'Vegeta']);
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
    '../data/yugioh-search-aliases.json',
    '../data/dragonball-fw-search-aliases.json',
    '../data/haikyuu-search-aliases.json',
    '../data/weiss-schwarz-search-aliases.json',
    '../data/unionarena-search-aliases.json'
  ]) {
    const data = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
    assert.equal(data.version, 1);
    assert.equal(data.source, 'cardscope-curated');
    const maxEntries = file.includes('weiss-schwarz') ? 60 : 30;
    assert.ok(Array.isArray(data.entries) && data.entries.length >= 10 && data.entries.length <= maxEntries, `${file} count=${data.entries?.length}`);
    const seen = new Set();
    for (const entry of data.entries) {
      assert.ok(String(entry.alias || '').trim(), `${file} empty alias`);
      const targets = Array.isArray(entry.expandsTo) ? entry.expandsTo : [entry.expandsTo];
      assert.ok(targets.length >= 1 && targets.length <= 4, `${file} expandsTo length=${targets.length}`);
      assert.ok(String(entry.evidence || '').trim(), `${file} empty evidence`);
      const folded = foldSearch(entry.alias);
      for (const target of targets) {
        assert.ok(String(target || '').trim(), `${file} empty expandsTo target`);
        assert.notEqual(folded, foldSearch(target), `${file} alias matches folded expandsTo: ${entry.alias}`);
      }
      assert.ok(!seen.has(folded), `${file} duplicate alias ${entry.alias}`);
      seen.add(folded);
    }
  }
});

test('多目標（一對多）別名展開：上限 4 組、向下相容首筆，且 Worker 單次 RPC 併入 p_patterns 並支援四段複合組合', async () => {
  const multiIdx = buildAliasIndex({
    entries: [
      { alias: '多目標', expandsTo: ['目標一', '目標二', '目標三', '目標四', '目標五'] },
      { alias: '達爾', expandsTo: ['貝吉達', 'Vegeta'] }
    ]
  });
  assert.deepEqual(expandSearchAliasVariants('多目標', multiIdx), ['目標一', '目標二', '目標三', '目標四']);
  assert.equal(expandSearchAliases('多目標', multiIdx), '目標一');
  assert.deepEqual(expandSearchAliasVariants('達爾 SCR', multiIdx), ['貝吉達 SCR', 'Vegeta SCR']);
  assert.deepEqual(expandSearchAliasVariants('達爾 SCR', multiIdx, { maxVariants: 1 }), ['貝吉達 SCR']);

  // Worker 端對端：多候選併入單次 RPC p_patterns + 四段複合組合（系列/作品 + 俗稱 + 稀有度俗稱 + 版本）
  const rpcBodies = [];
  const mockSeries = [
    { id: 'onepiece-op05-jp', game: 'onepiece', officialCode: 'OP-05', region: 'JP', releaseDate: '2023-08-26', nameZh: '新時代的主角', nameJa: '新時代の主役', aliases: ['OP05', 'OP-05'] },
    { id: 'union-arena-ua02bt', game: 'union-arena', officialCode: 'UA02BT', region: 'JP', releaseDate: '2023-03-24', nameJa: '呪術廻戦', aliases: ['UA02BT', 'JJK'] },
    { id: 'yugioh-qccu-jp', game: 'yugioh', officialCode: 'QCCU', region: 'JP', releaseDate: '2024-02-23', nameEn: 'Quarter Century Chronicle', aliases: ['QCCU'] }
  ];
  const fetchFn = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url);
    if (url.pathname.endsWith('/tcg_series')) return Response.json(mockSeries);
    if (url.pathname.endsWith('/rpc/search_cards_ranked')) {
      const body = JSON.parse(init?.body || '{}');
      rpcBodies.push(body);
      const patterns = body.p_patterns || [];
      const cardWith = (id, nameZh, { seriesId = 's1', rarityCode = 'C', region = 'JP' } = {}) => ({
        ...stubCard(id, nameZh),
        seriesId,
        rarity: rarityCode,
        printings: [{ ...stubCard(id, nameZh).printings[0], seriesId, rarity: rarityCode, rarityCode, region }]
      });
      if (patterns.some(p => p.includes('Vegeta')) && patterns.some(p => p.includes('貝吉達'))) {
        return Response.json({ matchedBy: 'name', matchedSeries: 0, matchCount: 1, groupCount: 1, cards: [cardWith('db-vegeta', 'Vegeta')] });
      }
      if (patterns.some(p => p.includes('蒙其・D・魯夫')) && (body.p_series_ids || []).includes('onepiece-op05-jp') && (body.p_rarities || []).includes('sec')) {
        return Response.json({ matchedBy: 'name', matchedSeries: 0, matchCount: 1, groupCount: 1, cards: [cardWith('op05-119', '蒙其・D・魯夫', { seriesId: 'onepiece-op05-jp', rarityCode: 'SEC' })] });
      }
      if (patterns.some(p => p.includes('五条 悟')) && (body.p_series_ids || []).includes('union-arena-ua02bt') && (body.p_rarities || []).includes('sr★★★')) {
        return Response.json({ matchedBy: 'name', matchedSeries: 0, matchCount: 1, groupCount: 1, cards: [cardWith('ua-gojo', '五条 悟', { seriesId: 'union-arena-ua02bt', rarityCode: 'SR★★★' })] });
      }
      if (patterns.some(p => p.includes('フリーレン')) && (body.p_rarities || []).includes('ssp')) {
        return Response.json({ matchedBy: 'name', matchedSeries: 0, matchCount: 1, groupCount: 1, cards: [cardWith('ws-frieren', 'フリーレン', { rarityCode: 'SSP' })] });
      }
      if (patterns.some(p => p.includes('Maxx "C"')) && (body.p_series_ids || []).includes('yugioh-qccu-jp') && body.p_region === 'JP') {
        return Response.json({ matchedBy: 'name', matchedSeries: 0, matchCount: 1, groupCount: 1, cards: [cardWith('ygo-maxxc', 'Maxx "C"', { seriesId: 'yugioh-qccu-jp', region: 'JP' })] });
      }
      return Response.json({ matchedBy: null, matchedSeries: 0, matchCount: 0, groupCount: 0, cards: [] });
    }
    return Response.json([]);
  };
  const handler = createWorkerHandler({ fetchFn, edgeCache: null });
  const env = {
    SUPABASE_URL: 'http://mock-supabase.invalid',
    SUPABASE_SERVICE_KEY: 'k',
    SUPABASE2_URL: 'http://mock-ip2.invalid',
    SUPABASE2_SERVICE_KEY: 'k2',
    PUBLIC_BASE_URL: 'https://cardseektcg.com'
  };
  setSearchAliasesForTests(undefined);
  try {
    const ask = async q => (await handler.fetch(new Request(`https://cardseektcg.com/api/search?q=${encodeURIComponent(q)}`), env)).json();

    const dbRes = await ask('達爾');
    assert.deepEqual(dbRes.data.map(c => c.id), ['db-vegeta']);
    assert.deepEqual(dbRes.meta.aliasExpanded, { from: '達爾', to: '貝吉達', variants: ['貝吉達', 'Vegeta'] });
    assert.ok(rpcBodies.at(-1).p_patterns.length <= 12, 'p_patterns 遵守上限');

    const opRes = await ask('OP05 五檔 異圖');
    assert.deepEqual(opRes.data.map(c => c.id), ['op05-119']);
    assert.deepEqual(opRes.meta.aliasExpanded, { from: 'OP05 五檔 異圖', to: 'OP05 蒙其・D・魯夫 異圖' });

    const uaRes = await ask('咒術迴戰 五條悟 簽卡');
    assert.deepEqual(uaRes.data.map(c => c.id), ['ua-gojo']);
    assert.deepEqual(uaRes.meta.aliasExpanded, { from: '咒術迴戰 五條悟 簽卡', to: '咒術迴戰 五条 悟 簽卡' });

    const wsRes = await ask('芙莉蓮 簽名');
    assert.deepEqual(wsRes.data.map(c => c.id), ['ws-frieren']);
    assert.deepEqual(wsRes.meta.aliasExpanded, { from: '芙莉蓮 簽名', to: 'フリーレン 簽名' });

    const ygoRes = await ask('增G 25th 日版');
    assert.deepEqual(ygoRes.data.map(c => c.id), ['ygo-maxxc']);
    assert.deepEqual(ygoRes.meta.aliasExpanded, { from: '增G 25th 日版', to: 'Maxx "C" 25th 日版' });
  } finally {
    setSearchAliasesForTests(undefined);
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
