#!/usr/bin/env node
// docs/UA_SECOND_DB_PLAN.md 第 3 段：UNION ARENA 官方卡表 → 第二個 Supabase 專案（cardscope-ip2）。
// 同 ADR 0034 的規則：只收文字事實與官方圖片網址（外連，不轉存）；每個請求間隔至少 1 秒。
//   node scripts/import-union-arena.mjs plan  <plan.json>   抓官方卡表、產生計畫檔（不寫資料庫）
//   node scripts/import-union-arena.mjs plan-new <plan.json> 增量：只收第二庫還沒有的卡（含新平行卡），要讀第二庫，不寫
//   node scripts/import-union-arena.mjs apply <plan.json>   把計畫檔寫進第二庫（需 SUPABASE2_URL、SUPABASE2_SERVICE_KEY）
//   node scripts/import-union-arena.mjs plan-regions <plan.json>   繁中（tc）、亞洲英文（en）官網卡表 → 掛到既有日版卡的地區版本（要讀第二庫，不寫）
//   node scripts/import-union-arena.mjs apply-regions <plan.json>  寫入地區系列、版本，補卡片中文名／英文名，並重建瀏覽鍵
// 寫入只新增（ignore-duplicates），既有列不改；重跑安全。抓取中斷時進度存在 <plan.json>.partial，重跑會接著做。
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const UA_SOURCE = 'union-arena-official';
export const UA_ORIGIN = 'https://www.unionarena-tcg.com';
export const UA_LIST = `${UA_ORIGIN}/jp/cardlist/index.php?search=true`;
export const UA_RARITIES = ['SR', 'R', 'U', 'C', 'PcSR', 'PcR', 'PcC', 'UR', 'SP', 'PR', 'OBC'];
const DELAY_MS = 1100, UA = 'CardScope/1.0 (catalog import; low rate)';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const lower = value => String(value || '').toLowerCase();
const decode = text => String(text).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

/** 卡表首頁的商品下拉選單 → [{ value, label, code }]；code 是【】內的商品代號（NEW CARD SELECTION 等沒有代號的為 null）。 */
export function parseUaSeries(html) {
  const select = html.slice(html.indexOf('name="series"'));
  return [...select.slice(0, select.indexOf('</select>')).matchAll(/<option value="(\d+)"[^>]*>([^<]*)/g)]
    .map(([, value, label]) => ({ value, label: decode(label), code: decode(label).match(/【([A-Z0-9]+)】|\[([A-Z0-9]+)\]\s*$/)?.slice(1).find(Boolean) || null }));
}

/** 卡表結果頁 → [{ key, number, parallel, name, image }]；key 是官方 card_no（平行卡帶 _p1、_p2）。
 *  alt 讀到 `">` 為止：官方不跳脫卡名裡的引號（例：UA12BT/BLK-1-029 "潰す"一択だ）。 */
export function parseUaCards(html) {
  return [...html.matchAll(/detail_iframe\.php\?card_no=([^"]+)"[^>]*>\s*<img[^>]*data-src="([^"]+)"[^>]*alt="(.*?)">/g)].map(([, key, image, alt]) => {
    key = decode(key);
    const number = key.replace(/_p\d+$/, ''), parallel = Number(key.match(/_p(\d+)$/)?.[1] || 0);
    return { key, number, parallel, name: decode(alt).slice(number.length).trim() || null, image: new URL(decode(image), UA_ORIGIN).href };
  });
}

/** 商品一覽頁 → 補充包 [{ name, date, precious }]（只看 ./boosters/ 的連結；預組與周邊沒有發售日需求）。 */
export function parseUaBoosters(html) {
  return [...html.matchAll(/<a href="\.\/boosters\/[^"]+\.php">(?:(?!<\/li>)[\s\S])*?js_productsTit">([\s\S]*?)<\/span>(?:(?!<\/li>)[\s\S])*?productsDate"><span[^>]*>[^<]*<\/span><br>(\d{4})\.(\d{2})\.(\d{2})/g)]
    .map(([, title, y, m, d]) => { const name = decode(title.replace(/<br\s*\/?>/g, ' ')); return { name: name.replace(/^(?:プレシャス)?ブースターパック\s*/, ''), date: `${y}-${m}-${d}`, precious: name.startsWith('プレシャス') }; });
}
// 商品名比對用：全形半形、括號樣式、空白都不算差異。
const sameName = text => String(text).normalize('NFKC').replace(/[「｢]/g, '「').replace(/[」｣]/g, '」').replace(/\s+/g, '');
// shortcut: 只補 BT（補充包）的發售日，名稱要和商品頁完全對上；對不上的維持 null（本彈大獎就不會選它），新商品名稱寫法變了再調整。
export function boosterDate(entry, boosters = []) {
  if (!/BT$/.test(entry.code || '')) return null;
  const name = sameName(entry.label.replace(/\s*【[A-Z0-9]+】\s*$/, '')), precious = entry.code.startsWith('PC');
  return boosters.find(b => b.precious === precious && sameName(b.name) === name)?.date || null;
}

// 卡號裡的 ★（例：アクションポイントカード UA15BT/SAO-1-AP01★）是另一張卡，id 寫成 -star，不能和 AP01 撞號。
const slug = text => lower(text).replace(/★/g, '-star').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const uaSeriesId = series => `union-arena-${series.code ? lower(series.code) : series.value}`;
export const uaCardId = card => `union-arena-${slug(card.number)}${card.parallel ? `-p${card.parallel}` : ''}`;

/** 抓到的原始資料 → 系列、卡片、版本列。同一張卡（含平行）出現在多個商品時，算在第一個列出它的商品。 */
export function buildUaRows({ series, cardsBySeries, rarityByKey, rarityLabelByKey = {}, boosters = [] }) {
  const seriesRows = [], cards = new Map(), printings = [], missingRarity = [];
  for (const entry of series) {
    const list = cardsBySeries[entry.value] || [];
    if (!list.length) continue;
    const seriesId = uaSeriesId(entry);
    seriesRows.push({ id: seriesId, game_id: 'union-arena', official_code: entry.code || entry.value, name_ja: entry.label.replace(/\s*【[A-Z0-9]+】\s*$/, ''), name_zh: null, name_en: null, name_ko: null,
      region: 'JP', language: 'ja-JP', release_date: boosterDate(entry, boosters), aliases: [entry.code, entry.label].filter(Boolean), source_url: `${UA_ORIGIN}/jp/cardlist/`, image_url: null, image_kind: null,
      source: UA_SOURCE, provider_id: entry.value, metadata: { officialSeriesId: entry.value, cardsCount: list.length } });
    for (const item of list) {
      if (cards.has(item.key)) continue;
      // アクションポイントカード官方沒有稀有度，給一個導覽用的分組（AP、AP★）。
      const ap = item.number.match(/[-_]AP\d+(★?)$/), id = uaCardId(item), rarity = rarityLabelByKey[item.key] || rarityByKey[item.key] || (ap ? `AP${ap[1]}` : null), setCode = item.number.split('/')[0];
      if (!rarity) missingRarity.push(item.key);
      cards.set(item.key, { id, canonical_id: `union-arena-${slug(item.number)}`, game_id: 'union-arena', series_id: seriesId, official_card_number: item.number,
        rarity, name_ja: item.name, name_zh: null, name_en: null, name_ko: null, aliases: [item.name, item.number].filter(Boolean),
        source: UA_SOURCE, provider_id: item.key, search_text: [item.name, item.number, entry.code].filter(Boolean).join(' '),
        metadata: { parallel: item.parallel || null, officialSeriesId: entry.value }, data_status: 'verified' });
      printings.push({ card_id: id, series_id: seriesId, region: 'JP', language: 'ja-JP', local_set_code: setCode, local_card_number: item.number,
        rarity, image_url: item.image, source_url: `${UA_ORIGIN}/jp/cardlist/detail.php?card_no=${encodeURIComponent(item.key)}`,
        source: UA_SOURCE, provider_id: item.key, image_rehost_required: false, image_rights_status: 'not-provided', metadata: {}, data_status: 'incomplete' });
    }
  }
  const ids = new Set(), clash = [...cards.values()].find(card => ids.size === ids.add(card.id).size);
  if (clash) throw new Error(`UA_DUPLICATE_ID:${clash.id}`);
  return { series: seriesRows, cards: [...cards.values()], printings, missingRarity };
}

async function officialText(url, body = null) {
  for (let attempt = 1; ; attempt++) {
    let response;
    // 連線中斷（fetch failed、逾時）也重試；2026-11-14 跑到一半遇過一次。
    try { response = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'User-Agent': UA, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) }, body, signal: AbortSignal.timeout(60000) }); }
    catch (error) { if (attempt >= 5) throw error; await pause(attempt * 5000); continue; }
    if (response.ok) return response.text();
    if (attempt >= 3 || ![429, 500, 502, 503, 504].includes(response.status)) throw new Error(`UA_${response.status}:${url}`);
    await pause(attempt * 1500);
  }
}

/** progress：上次中斷時存下的進度（同一個物件會邊抓邊填）；save(progress) 在每個階段與每 50 張平行卡後呼叫，讓重跑接著做。 */
export async function collectUa({ fetchText = officialText, delay = DELAY_MS, log = () => {}, progress = {}, save = () => {}, known = null } = {}) {
  const p = progress;
  p.series ??= parseUaSeries(await fetchText(`${UA_ORIGIN}/jp/cardlist/`));
  const series = p.series;
  if (series.length < 100) throw new Error(`UA_SERIES_TOO_FEW:${series.length}`);
  p.cardsBySeries ??= {};
  for (const entry of series) {
    if (p.cardsBySeries[entry.value]) continue;
    await pause(delay);
    p.cardsBySeries[entry.value] = parseUaCards(await fetchText(UA_LIST, new URLSearchParams({ series: entry.value }).toString()));
    log(`${entry.value} ${p.cardsBySeries[entry.value].length} ${entry.label}`);
  }
  // known：第二庫已有的 card_no。增量模式只留新卡，稀有度只問有新卡的商品、平行卡詳細頁只讀新的（全量約 2,900 請求，增量多半一百多）。
  if (known) for (const entry of series) p.cardsBySeries[entry.value] = p.cardsBySeries[entry.value].filter(card => !known.has(card.key));
  save(p);
  const ask = async form => { await pause(delay); return parseUaCards(await fetchText(UA_LIST, new URLSearchParams(form).toString())); };
  p.rarityByKey ??= {}; p.raritiesDone ??= [];
  for (const rarity of UA_RARITIES) {
    if (p.raritiesDone.includes(rarity)) continue;
    // 全站查詢結果太多時官方回 0 筆（2026-11-14 的 R、U、C）：改成逐商品查。
    let list = known ? [] : await ask({ 'rare[]': rarity });
    if (!list.length) for (const entry of series) if (p.cardsBySeries[entry.value].length) list = list.concat(await ask({ series: entry.value, 'rare[]': rarity }));
    for (const card of list) p.rarityByKey[card.key] = p.rarityByKey[card.key] && p.rarityByKey[card.key] !== rarity ? `${p.rarityByKey[card.key]}|${rarity}` : rarity;
    p.raritiesDone.push(rarity); save(p);
    log(`rarity ${rarity} ${list.length}`);
  }
  // 平行卡的星數（SR★、SR★★★…）只在詳細頁，且和 _p 編號不一一對應（_p2 也可能是 ★★★）：逐張讀；讀不到記 null。
  p.rarityLabelByKey ??= {};
  const parallels = Object.values(p.cardsBySeries).flat().filter(card => card.parallel && !(card.key in p.rarityLabelByKey));
  for (const [index, card] of parallels.entries()) {
    await pause(delay);
    const label = (await fetchText(`${UA_ORIGIN}/jp/cardlist/detail_iframe.php?card_no=${encodeURIComponent(card.key)}`)).match(/class="rareData">([^<]+)</)?.[1];
    p.rarityLabelByKey[card.key] = label ? decode(label) : null;
    if (index % 50 === 49) save(p);
    if (index % 200 === 0) log(`parallel ${index}/${parallels.length}`);
  }
  save(p);
  await pause(delay);
  const boosters = parseUaBoosters(await fetchText(`${UA_ORIGIN}/jp/products/`));
  return { fetchedAt: new Date().toISOString(), series, cardsBySeries: p.cardsBySeries, rarityByKey: p.rarityByKey, rarityLabelByKey: p.rarityLabelByKey, boosters };
}

// 繁中、亞洲英文官網的卡號與平行卡編號（_p1…）和日版相同：同一張卡掛不同地區的版本（照航海王的做法），
// 卡片補官方中文名／英文名。北美版（/na/）卡號是另一套（UE01BT…），對不上日版，先不收。
export const UA_REGIONS = {
  tc: { region: 'TW', language: 'zh-Hant-TW', source: 'union-arena-official-tc', idPrefix: 'union-arena-tw-', nameField: 'name_zh' },
  en: { region: 'ASIA', language: 'en', source: 'union-arena-official-en', idPrefix: 'union-arena-asia-', nameField: 'name_en' }
};
const stripCode = label => label.replace(/\s*(?:【[A-Z0-9]+】|\[[A-Z0-9]+\])\s*$/, '');

export async function collectUaRegion(key, { fetchText = officialText, delay = DELAY_MS, log = () => {} } = {}) {
  const series = parseUaSeries(await fetchText(`${UA_ORIGIN}/${key}/cardlist/`));
  if (series.length < 20) throw new Error(`UA_${key.toUpperCase()}_SERIES_TOO_FEW:${series.length}`);
  const cardsBySeries = {};
  for (const entry of series) {
    await pause(delay);
    cardsBySeries[entry.value] = parseUaCards(await fetchText(`${UA_ORIGIN}/${key}/cardlist/index.php?search=true`, new URLSearchParams({ series: entry.value }).toString()));
    log(`${key} ${entry.value} ${cardsBySeries[entry.value].length} ${entry.label}`);
  }
  return { series, cardsBySeries };
}

/** jpCards：第二庫既有日版卡 [{ id, rarity }]。只掛得上日版卡的才收；對不上的列在 unmatched。 */
export function buildUaRegionRows(key, { series, cardsBySeries }, jpCards) {
  const cfg = UA_REGIONS[key], jp = new Map(jpCards.map(card => [card.id, card])), seriesRows = [], printings = [], names = {}, unmatched = [], seen = new Set();
  for (const entry of series) {
    const list = cardsBySeries[entry.value] || [], seriesId = `${cfg.idPrefix}${entry.code ? lower(entry.code) : entry.value}`;
    let used = 0;
    for (const item of list) {
      if (seen.has(item.key)) continue;
      const card = jp.get(uaCardId(item));
      if (!card) { unmatched.push(item.key); continue; }
      seen.add(item.key); used++;
      if (item.name) names[card.id] = item.name;
      printings.push({ card_id: card.id, series_id: seriesId, region: cfg.region, language: cfg.language, local_set_code: item.number.split('/')[0], local_card_number: item.number,
        rarity: card.rarity || null, image_url: item.image, source_url: `${UA_ORIGIN}/${key}/cardlist/detail.php?card_no=${encodeURIComponent(item.key)}`,
        source: cfg.source, provider_id: item.key, image_rehost_required: false, image_rights_status: 'not-provided', metadata: {}, data_status: 'incomplete' });
    }
    if (!used) continue;
    seriesRows.push({ id: seriesId, game_id: 'union-arena', official_code: entry.code || entry.value, name_ja: null, name_zh: cfg.nameField === 'name_zh' ? stripCode(entry.label) : null,
      name_en: cfg.nameField === 'name_en' ? stripCode(entry.label) : null, name_ko: null, region: cfg.region, language: cfg.language, release_date: null,
      aliases: [entry.code, entry.label].filter(Boolean), source_url: `${UA_ORIGIN}/${key}/cardlist/`, image_url: null, image_kind: null,
      source: cfg.source, provider_id: entry.value, metadata: { officialSeriesId: entry.value, cardsCount: used } });
  }
  return { series: seriesRows, printings, names, unmatched };
}

/** 卡片名稱補寫：只改官方名稱和現有不同的卡；aliases 併入新名稱。回傳要 upsert 的列（只含必要欄位與名稱）。 */
export function uaNameUpdates(existing, namesByRegion) {
  const rows = [];
  for (const card of existing) {
    const zh = namesByRegion.tc?.[card.id] ?? card.name_zh ?? null, en = namesByRegion.en?.[card.id] ?? card.name_en ?? null;
    if (zh === (card.name_zh ?? null) && en === (card.name_en ?? null)) continue;
    // 帶上卡號：upsert 會先過 tcg_cards_number_or_not_printed 檢查才看是否重複。
    rows.push({ id: card.id, canonical_id: card.canonical_id, game_id: card.game_id, official_card_number: card.official_card_number, name_zh: zh, name_en: en,
      aliases: [...new Set([...(card.aliases || []), zh, en].filter(Boolean))], updated_at: new Date().toISOString() });
  }
  return rows;
}

async function existingUaCards() {
  const { rest, headers } = secondDb(), rows = [];
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${rest}/tcg_cards?source=eq.${UA_SOURCE}&select=id,canonical_id,game_id,official_card_number,rarity,name_zh,name_en,aliases&order=id&offset=${offset}&limit=1000`, { headers });
    if (!response.ok) throw new Error(`cards ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const page = await response.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  if (!rows.length) throw new Error('UA_KNOWN_EMPTY：第二庫讀不到任何 UNION ARENA 卡');
  return rows;
}

// 新卡寫入後重建卡牆瀏覽鍵，否則新卡要等下次手動重建才出現在系列卡牆的快取路徑。
// build 與 publish 分兩個請求：單一 PostgREST 請求約 20 秒就被切斷，冷建置可能更久（讀過的頁會留在快取，重試很快）。
async function refreshBrowseKeys({ attempts = 3 } = {}) {
  const { rest, headers } = secondDb();
  const call = async fn => {
    const response = await fetch(`${rest}/rpc/${fn}`, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_game: 'union-arena' }) });
    if (!response.ok) throw new Error(`${fn} ${response.status}: ${(await response.text()).slice(0, 300)}`);
  };
  for (const fn of ['browse_refresh_keys_build', 'browse_refresh_keys_publish']) {
    for (let attempt = 1; ; attempt++) {
      try { await call(fn); break; } catch (error) { if (attempt >= attempts) throw error; console.error(`${error.message}；重試 ${attempt + 1}/${attempts}`); }
    }
  }
  console.log('browse keys rebuilt');
}

async function upsertMerge(path, rows, onConflict) {
  const { rest, headers } = secondDb();
  for (let index = 0; index < rows.length; index += 500) {
    const response = await fetch(`${rest}${path}?on_conflict=${onConflict}`, { method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(index, index + 500)) });
    if (!response.ok) throw new Error(`${path} ${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  return rows.length;
}

function secondDb() {
  const base = process.env.SUPABASE2_URL, key = process.env.SUPABASE2_SERVICE_KEY;
  if (!base || !key) throw new Error('SUPABASE2_URL / SUPABASE2_SERVICE_KEY 沒有設定');
  return { rest: `${base.replace(/\/$/, '')}/rest/v1`, headers: { apikey: key, Authorization: `Bearer ${key}` } };
}

/** 第二庫已有的 UNION ARENA card_no（含 _p 平行卡），給增量模式排除。 */
async function knownUaKeys() {
  const { rest, headers } = secondDb(), keys = new Set();
  for (let offset = 0; ; offset += 1000) {
    const response = await fetch(`${rest}/tcg_printings?source=eq.${UA_SOURCE}&select=provider_id&order=provider_id&offset=${offset}&limit=1000`, { headers });
    if (!response.ok) throw new Error(`known ${response.status}: ${(await response.text()).slice(0, 300)}`);
    const rows = await response.json();
    for (const row of rows) keys.add(row.provider_id);
    if (rows.length < 1000) break;
  }
  // 讀到 0 筆多半是連錯庫或權限問題；照跑會把全部卡當新卡、退回全量抓取。
  if (!keys.size) throw new Error('UA_KNOWN_EMPTY：第二庫讀不到任何 UNION ARENA 版本');
  return keys;
}

async function insertOnly(path, rows, onConflict) {
  const { rest, headers } = secondDb();
  for (let index = 0; index < rows.length; index += 500) {
    const response = await fetch(`${rest}${path}?on_conflict=${onConflict}`, { method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(index, index + 500)) });
    if (!response.ok) throw new Error(`${path} ${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  return rows.length;
}

export const UA_GAME_ROW = { id: 'union-arena', name_ja: 'UNION ARENA', name_en: 'UNION ARENA', name_zh: 'UNION ARENA', name_ko: null, catalog_status: 'active' };
export const PRODUCT_CATEGORY_ROW = { id: 'singles', name_en: 'Singles', name_zh: '單卡', sort_order: 10, description_zh: '可獨立查詢、收藏與比價的單張卡片。' };

async function main([mode, file]) {
  if ((mode === 'plan' || mode === 'plan-new') && file) {
    const partial = `${file}.partial`, progress = fs.existsSync(partial) ? JSON.parse(fs.readFileSync(partial, 'utf8')) : {};
    const known = mode === 'plan-new' ? await knownUaKeys() : null;
    if (known) console.error(`known ${known.size}`);
    const raw = await collectUa({ log: line => console.error(line), progress, save: value => fs.writeFileSync(partial, JSON.stringify(value)), known });
    const rows = buildUaRows(raw);
    fs.writeFileSync(file, JSON.stringify({ ...rows, raw }, null, 1));
    fs.rmSync(partial, { force: true });
    console.log(`series ${rows.series.length}, cards ${rows.cards.length}, printings ${rows.printings.length}, missing rarity ${rows.missingRarity.length}`);
  } else if (mode === 'apply' && file) {
    const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
    await insertOnly('/tcg_product_categories', [PRODUCT_CATEGORY_ROW], 'id');
    await insertOnly('/tcg_games', [UA_GAME_ROW], 'id');
    console.log('series', await insertOnly('/tcg_series', plan.series, 'id'));
    console.log('cards', await insertOnly('/tcg_cards', plan.cards, 'id'));
    console.log('printings', await insertOnly('/tcg_printings', plan.printings, 'source,provider_id'));
    await refreshBrowseKeys();
  } else if (mode === 'plan-regions' && file) {
    const existing = await existingUaCards(), out = { series: [], printings: [], names: {}, unmatched: {} };
    for (const key of Object.keys(UA_REGIONS)) {
      const rows = buildUaRegionRows(key, await collectUaRegion(key, { log: line => console.error(line) }), existing);
      out.series.push(...rows.series); out.printings.push(...rows.printings); out.names[key] = rows.names; out.unmatched[key] = rows.unmatched;
      console.log(`${key}: series ${rows.series.length}, printings ${rows.printings.length}, names ${Object.keys(rows.names).length}, unmatched ${rows.unmatched.length}`);
    }
    out.nameUpdates = uaNameUpdates(existing, out.names);
    console.log(`name updates ${out.nameUpdates.length}`);
    fs.writeFileSync(file, JSON.stringify(out, null, 1));
  } else if (mode === 'apply-regions' && file) {
    const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
    console.log('series', await insertOnly('/tcg_series', plan.series, 'id'));
    console.log('printings', await insertOnly('/tcg_printings', plan.printings, 'source,provider_id'));
    console.log('names', await upsertMerge('/tcg_cards', plan.nameUpdates, 'id'));
    await refreshBrowseKeys();
  } else {
    console.error('用法：node scripts/import-union-arena.mjs plan|plan-new|apply|plan-regions|apply-regions <plan.json>');
    process.exitCode = 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
