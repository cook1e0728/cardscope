// 社群縮寫（「皮捷」＝皮卡丘&捷克羅姆GX）與多作品中文→日文角色別名：查詢時把「整串或其中一個詞」完全等於別名的部分換成 expandsTo，再照一般搜尋走；不寫資料庫。
// 資料檔都是選用的：不存在或格式不對就略過；為相容 Cloudflare Workers 打包，各檔使用靜態字面量動態 import。
import { foldSearch, GLUED_RARITY_TOKEN_RE } from './search-query.mjs';

const GAME_ALIAS_LOADERS = {
  pokemon: () => import('../data/pokemon-search-aliases.json', { with: { type: 'json' } }),
  onepiece: () => import('../data/onepiece-search-aliases.json', { with: { type: 'json' } }),
  'union-arena': () => import('../data/unionarena-search-aliases.json', { with: { type: 'json' } }),
  'weiss-schwarz': () => import('../data/weiss-schwarz-search-aliases.json', { with: { type: 'json' } }),
  haikyuu: () => import('../data/haikyuu-search-aliases.json', { with: { type: 'json' } })
};
const GAME_ALIASES = { unionarena: 'union-arena' };

function normalizeGameKey(game) {
  const key = String(game ?? '').trim().toLowerCase();
  if (!key || key === 'all') return null;
  return GAME_ALIASES[key] || key;
}

// 縮寫／別名折疊後 → expandsTo。同一個縮寫出現兩次取第一筆；expandsTo 為空或與縮寫折疊後相同的略過（僅差空白者由 search_fold_names 處理）。
export function buildAliasIndex(data) {
  const index = new Map();
  for (const entry of Array.isArray(data?.entries) ? data.entries : []) {
    const alias = foldSearch(entry?.alias), target = String(entry?.expandsTo ?? '').trim();
    if (alias && target && foldSearch(target) !== alias && !index.has(alias)) index.set(alias, target);
  }
  return index;
}

const TRAILING_VERSION_RE = /(日文版|日本語|日版|日文|繁中版|繁中|中文版|台灣版|臺灣版|台版|英文版|英版|美版|韓文版|韓國版|韓版)$/;

// 整串等於縮寫就整串換；否則逐詞換（「皮捷 SAR」→「皮卡丘&捷克羅姆 SAR」）。
// 縮寫後面直接黏著特殊稀有度（「五條悟SR★」「五條悟SR★★★日版」「黑尾鐵朗極P」）或 2–5 個英文字母（「皮捷SAR」「皮捷GX」）也認，尾綴原樣接在展開後面（稀有度與版本由 parseSearchQuery 再拆，GX 留在卡名）。沒有命中時原字串不動。
export function expandSearchAliases(query, index) {
  const text = String(query ?? '');
  if (!index?.size) return text;
  const whole = index.get(foldSearch(text));
  if (whole) return whole;
  let changed = false;
  const out = text.split(/(\s+)/).map(token => {
    const direct = index.get(foldSearch(token));
    if (direct) { changed = true; return direct; }
    const norm = token.normalize('NFKC');
    const verMatch = norm.match(TRAILING_VERSION_RE);
    const core = verMatch ? norm.slice(0, -verMatch[0].length) : norm;
    const verTail = verMatch ? verMatch[0] : '';
    if (verTail && core) {
      const coreDirect = index.get(foldSearch(core));
      if (coreDirect) { changed = true; return `${coreDirect}${verTail}`; }
    }
    const gluedRarity = GLUED_RARITY_TOKEN_RE && core.match(GLUED_RARITY_TOKEN_RE);
    const rarityTarget = gluedRarity && index.get(foldSearch(gluedRarity[1]));
    if (rarityTarget) { changed = true; return `${rarityTarget}${gluedRarity[2]}${verTail}`; }
    const glued = core.match(/^([^\x00-\x7F]+?)([A-Za-z]{2,5})$/), target = glued && index.get(foldSearch(glued[1]));
    if (target) { changed = true; return `${target}${glued[2]}${verTail}`; }
    return token;
  });
  return changed ? out.join('') : text;
}

const gameIndexPromises = new Map();
let mergedIndexPromise = null;

async function loadGameAliasesUncached(gameKey) {
  const loader = GAME_ALIAS_LOADERS[gameKey];
  if (!loader) return new Map();
  try {
    return buildAliasIndex((await loader()).default);
  } catch {
    return new Map();
  }
}

export function loadSearchAliases(game = null) {
  const key = normalizeGameKey(game);
  if (key) {
    if (!gameIndexPromises.has(key)) gameIndexPromises.set(key, loadGameAliasesUncached(key));
    return gameIndexPromises.get(key);
  }
  mergedIndexPromise ||= (async () => {
    const maps = await Promise.all(Object.keys(GAME_ALIAS_LOADERS).map(loadSearchAliases));
    const merged = new Map();
    for (const map of maps) {
      for (const [alias, target] of map) if (!merged.has(alias)) merged.set(alias, target);
    }
    return merged;
  })();
  return mergedIndexPromise;
}

// 測試用：換成指定的縮寫資料（省略 game 時取代合併索引，傳 undefined 清空全部快取）。
export function setSearchAliasesForTests(data, game = null) {
  if (data === undefined) {
    mergedIndexPromise = null;
    gameIndexPromises.clear();
    return;
  }
  const key = normalizeGameKey(game);
  const resolved = Promise.resolve(buildAliasIndex(data));
  if (key) {
    gameIndexPromises.set(key, resolved);
    mergedIndexPromise = null;
  } else {
    mergedIndexPromise = resolved;
  }
}
