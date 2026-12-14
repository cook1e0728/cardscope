// 社群縮寫（「皮捷」＝皮卡丘&捷克羅姆GX）與多作品中文→日文角色別名：查詢時把「整串或其中一個詞」完全等於別名的部分換成 expandsTo，再照一般搜尋走；不寫資料庫。
// 資料檔都是選用的：不存在或格式不對就略過；為相容 Cloudflare Workers 打包，各檔使用靜態字面量動態 import。
import { foldSearch, GLUED_RARITY_TOKEN_RE } from './search-query.mjs';

const GAME_ALIAS_LOADERS = {
  pokemon: () => import('../data/pokemon-search-aliases.json', { with: { type: 'json' } }),
  onepiece: () => import('../data/onepiece-search-aliases.json', { with: { type: 'json' } }),
  yugioh: () => import('../data/yugioh-search-aliases.json', { with: { type: 'json' } }),
  'dragonball-fw': () => import('../data/dragonball-fw-search-aliases.json', { with: { type: 'json' } }),
  'union-arena': () => import('../data/unionarena-search-aliases.json', { with: { type: 'json' } }),
  'weiss-schwarz': () => import('../data/weiss-schwarz-search-aliases.json', { with: { type: 'json' } }),
  haikyuu: () => import('../data/haikyuu-search-aliases.json', { with: { type: 'json' } })
};
const GAME_ALIASES = {
  unionarena: 'union-arena',
  ygo: 'yugioh',
  dbfw: 'dragonball-fw',
  dragonball: 'dragonball-fw'
};
const DEFAULT_MAX_VARIANTS = 4;

function normalizeGameKey(game) {
  const key = String(game ?? '').trim().toLowerCase();
  if (!key || key === 'all') return null;
  return GAME_ALIASES[key] || key;
}

function normalizeTargets(raw, aliasFold, maxVariants = DEFAULT_MAX_VARIANTS) {
  const list = Array.isArray(raw) ? raw : [raw];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const target = String(item ?? '').trim();
    const folded = foldSearch(target);
    if (!target || !folded || folded === aliasFold || seen.has(folded)) continue;
    seen.add(folded);
    out.push(target);
    if (out.length >= maxVariants) break;
  }
  return out;
}

function getTargets(index, key) {
  if (!key) return null;
  const hit = index.get(key);
  if (!hit) return null;
  return Array.isArray(hit) ? hit : [hit];
}

// 縮寫／別名折疊後 → expandsTo（單筆字串或最多 4 筆陣列）。同一個縮寫出現兩次取第一筆；expandsTo 為空或與縮寫折疊後相同的略過（僅差空白者由 search_fold_names 處理）。
export function buildAliasIndex(data) {
  const index = new Map();
  for (const entry of Array.isArray(data?.entries) ? data.entries : []) {
    const alias = foldSearch(entry?.alias);
    if (!alias || index.has(alias)) continue;
    const targets = normalizeTargets(entry?.expandsTo, alias, DEFAULT_MAX_VARIANTS);
    if (!targets.length) continue;
    index.set(alias, targets.length === 1 ? targets[0] : targets);
  }
  return index;
}

const TRAILING_VERSION_RE = /(日文版|日本語|日版|日文|繁中版|繁中|中文版|台灣版|臺灣版|台版|英文版|英版|美版|韓文版|韓國版|韓版)$/;

function expandTokenVariants(token, index) {
  const direct = getTargets(index, foldSearch(token));
  if (direct) return { changed: true, options: direct };
  const norm = token.normalize('NFKC');
  const verMatch = norm.match(TRAILING_VERSION_RE);
  const core = verMatch ? norm.slice(0, -verMatch[0].length) : norm;
  const verTail = verMatch ? verMatch[0] : '';
  if (verTail && core) {
    const coreDirect = getTargets(index, foldSearch(core));
    if (coreDirect) return { changed: true, options: coreDirect.map(t => `${t}${verTail}`) };
  }
  const gluedRarity = GLUED_RARITY_TOKEN_RE && core.match(GLUED_RARITY_TOKEN_RE);
  const rarityTargets = gluedRarity && getTargets(index, foldSearch(gluedRarity[1]));
  if (rarityTargets) return { changed: true, options: rarityTargets.map(t => `${t}${gluedRarity[2]}${verTail}`) };
  const glued = core.match(/^([^\x00-\x7F]+?)([A-Za-z]{2,5})$/);
  const gluedTargets = glued && getTargets(index, foldSearch(glued[1]));
  if (gluedTargets) return { changed: true, options: gluedTargets.map(t => `${t}${glued[2]}${verTail}`) };
  return { changed: false, options: [token] };
}

// 整串或逐詞展開所有候選別名（支援一對多 expandsTo 陣列，上限 maxVariants，預設 4）。沒有命中時回傳 [原字串]。
export function expandSearchAliasVariants(query, index, { maxVariants = DEFAULT_MAX_VARIANTS } = {}) {
  const text = String(query ?? '');
  const limit = Math.max(1, Math.min(Number(maxVariants) || DEFAULT_MAX_VARIANTS, 8));
  if (!index?.size) return [text];
  const whole = getTargets(index, foldSearch(text));
  if (whole) return whole.slice(0, limit);
  let changed = false;
  const tokenOptions = text.split(/(\s+)/).map(token => {
    if (!token || /^\s+$/.test(token)) return [token];
    const expanded = expandTokenVariants(token, index);
    if (expanded.changed) changed = true;
    return expanded.options;
  });
  if (!changed) return [text];
  let variants = [''];
  for (const options of tokenOptions) {
    if (options.length === 1) {
      const piece = options[0];
      variants = variants.map(prefix => `${prefix}${piece}`);
      continue;
    }
    const next = [];
    for (const prefix of variants) {
      for (const piece of options) {
        next.push(`${prefix}${piece}`);
        if (next.length >= limit) break;
      }
      if (next.length >= limit) break;
    }
    variants = next;
  }
  const unique = [];
  const seen = new Set();
  for (const v of variants) {
    if (seen.has(v)) continue;
    seen.add(v);
    unique.push(v);
    if (unique.length >= limit) break;
  }
  return unique.length ? unique : [text];
}

// 整串等於縮寫就整串換；否則逐詞換（「皮捷 SAR」→「皮卡丘&捷克羅姆 SAR」）。
// 縮寫後面直接黏著特殊稀有度（「五條悟SR★」「五條悟SR★★★日版」「黑尾鐵朗極P」）或 2–5 個英文字母（「皮捷SAR」「皮捷GX」）也認，尾綴原樣接在展開後面（稀有度與版本由 parseSearchQuery 再拆，GX 留在卡名）。沒有命中時原字串不動。
export function expandSearchAliases(query, index) {
  return expandSearchAliasVariants(query, index, { maxVariants: 1 })[0];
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
