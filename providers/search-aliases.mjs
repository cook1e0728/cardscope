// 社群縮寫（「皮捷」＝皮卡丘&捷克羅姆GX）：查詢時把「整串或其中一個詞」完全等於縮寫的部分換成 expandsTo，再照一般搜尋走；不寫資料庫。
// 資料檔 data/pokemon-search-aliases.json 是選用的：不存在或格式不對就當沒有縮寫（動態 import 放在 try 裡，打包時缺檔只是警告）。
import { foldSearch } from './search-query.mjs';

// 縮寫折疊後 → expandsTo。同一個縮寫出現兩次取第一筆；expandsTo 為空或與縮寫相同的略過。
export function buildAliasIndex(data) {
  const index = new Map();
  for (const entry of Array.isArray(data?.entries) ? data.entries : []) {
    const alias = foldSearch(entry?.alias), target = String(entry?.expandsTo ?? '').trim();
    if (alias && target && foldSearch(target) !== alias && !index.has(alias)) index.set(alias, target);
  }
  return index;
}

// 整串等於縮寫就整串換；否則逐詞換（「皮捷 SAR」→「皮卡丘&捷克羅姆 SAR」）。
// 縮寫後面直接黏著 2–5 個英文字母（「皮捷SAR」「皮捷GX」）也認，字母原樣接在展開後面（稀有度由 parseSearchQuery 再拆，GX 留在卡名）。沒有命中時原字串不動。
export function expandSearchAliases(query, index) {
  const text = String(query ?? '');
  if (!index?.size) return text;
  const whole = index.get(foldSearch(text));
  if (whole) return whole;
  let changed = false;
  const out = text.split(/(\s+)/).map(token => {
    const direct = index.get(foldSearch(token));
    if (direct) { changed = true; return direct; }
    const glued = token.match(/^([^\x00-\x7F]+?)([A-Za-z]{2,5})$/), target = glued && index.get(foldSearch(glued[1]));
    if (target) { changed = true; return `${target}${glued[2]}`; }
    return token;
  });
  return changed ? out.join('') : text;
}

let aliasIndexPromise = null;
export function loadSearchAliases() {
  aliasIndexPromise ||= (async () => {
    try { return buildAliasIndex((await import('../data/pokemon-search-aliases.json', { with: { type: 'json' } })).default); } catch { return new Map(); }
  })();
  return aliasIndexPromise;
}
// 測試用：換成指定的縮寫資料。
export function setSearchAliasesForTests(data) { aliasIndexPromise = data === undefined ? null : Promise.resolve(buildAliasIndex(data)); }
