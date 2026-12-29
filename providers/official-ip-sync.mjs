// ADR 0034、0052 Q7：七龍珠超 Fusion World 同樣依此規則。唯一例外：七龍珠超會把既有列「目前是 null」的系列發售日／包裝圖與卡片日文名補上（fillFwBlanks），不覆蓋任何已有的值。
// ADR 0034、0065：排球少年（TAKARA TOMY 官方卡表）與 Weiß Schwarz 5 部精選作品（葬送的芙莉蓮、間諜家家酒、我推的孩子、孤獨搖滾、進擊的巨人）的定時同步。
// 使用者接受未確認條款的風險；只收文字事實與官方圖片網址（外連，不轉存）。
// 只新增官方有而資料庫沒有的系列、卡片與版本；既有列（含手動整理的中文別名、系列中文名）一律不改，
// 官方與既有資料不一致處只記在執行紀錄的 metadata。單一連線、每個請求間隔至少 1 秒、429、500、502–504、斷線與逾時最多重試兩次，其他錯誤立刻停止。
import { decodeHtmlEntities, weissEnToJpNumber } from './normalize.mjs';
export { weissEnToJpNumber };

export const HAIKYUU_SOURCE = 'haikyu-official';
export const WEISS_SOURCE = 'weiss-schwarz-official';
export const HAIKYUU_BASE = 'https://www.takaratomy.co.jp/products/haikyuvobacabreak/cardlist/';
export const WEISS_API = 'https://ws-tcg.com/manage/CardListUser';
export const FRIEREN_TITLE = '147';
export const FRIEREN_TITLE_EN = '183';
// ADR 0065：Weiß Schwarz 精選人氣作品白名單（ADR 0065 起 5 部，12-19 加超時空輝夜姬為 6 部）（jpTitleId 核對自 ws-tcg.com filter-options；enTitleId 核對自 en.ws-tcg.com/cardlist/）。
export const WEISS_TITLES = [
  { key: 'frieren', jpTitleId: FRIEREN_TITLE, enTitleId: FRIEREN_TITLE_EN, aliasZh: '芙莉蓮', aliases: ['芙莉蓮', '葬送的芙莉蓮', '葬送のフリーレン', 'Frieren'] },
  { key: 'spy-family', jpTitleId: '130', enTitleId: '168', aliasZh: '間諜家家酒', aliases: ['間諜家家酒', 'SPY×FAMILY', 'SPY x FAMILY'] },
  { key: 'oshi-no-ko', jpTitleId: '146', enTitleId: '175', aliasZh: '我推的孩子', aliases: ['我推的孩子', '我推', '【推しの子】', '推しの子', 'Oshi no Ko'] },
  { key: 'bocchi-the-rock', jpTitleId: '141', enTitleId: '171', aliasZh: '孤獨搖滾', aliases: ['孤獨搖滾', '孤獨搖滾！', 'ぼっち・ざ・ろっく！', 'BOCCHI THE ROCK!'] },
  { key: 'attack-on-titan', jpTitleId: '65', enTitleId: '115', aliasZh: '進擊的巨人', aliases: ['進擊的巨人', '進撃の巨人', 'Attack on Titan'] },
  // 2026-12-19 使用者指定加入；英文版尚未發行，所以沒有 enTitleId
  { key: 'cho-kaguya-hime', jpTitleId: '175', enTitleId: null, aliasZh: '超時空輝夜姬', aliases: ['超時空輝夜姬', '超時空輝夜姬！', '超時空輝夜姫', '超かぐや姫！', '超かぐや姫', 'Cosmic Princess Kaguya!', 'CPK'] }
];
const DEFAULT_WEISS_TITLE = WEISS_TITLES[0];
const weissTitleAliases = titleCfg => [...new Set([titleCfg?.aliasZh, ...(titleCfg?.aliases || [])].filter(Boolean))];
export const FW_SOURCE = 'dbs-fw-official';
export const FW_LIST = 'https://www.dbs-cardgame.com/fw/asia-tc/cardlist/';
export const FW_LIST_JP = 'https://www.dbs-cardgame.com/fw/jp/cardlist/';
export const FW_PRODUCTS = 'https://www.dbs-cardgame.com/fw/asia-tc/products/';
export const FW_LIST_EN = 'https://www.dbs-cardgame.com/fw/en/cardlist/';
// 能量標記（E-、E01- 等開頭）官方沒有稀有度；給一個導覽用的分組，不顯示成「稀有度待補」。
export const FW_ENERGY_RARITY = '能量標記';
const PAGE_DELAY_MS = 1100;
const HAIKYUU_PER_PAGE = 20;

const lower = value => String(value || '').toLowerCase();
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

async function officialGet(url, accept, read, { attempts = 3 } = {}) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const tried = `(tried ${attempt}) ${url}`;
    let response;
    try {
      response = await fetch(url, { headers: { Accept: accept, 'User-Agent': 'CardScope/1.0 (catalog sync; low rate)' }, signal: AbortSignal.timeout(60000) });
      if (response.ok) return await read(response);
    } catch (error) {
      // fetch 斷線與內容讀到一半斷線都是 TypeError，逾時是 TimeoutError；其他（例如 JSON 格式錯）重試也沒用。
      const network = error instanceof TypeError || error?.name === 'TimeoutError';
      if (network && attempt < attempts) { await pause(attempt * 10000); continue; }
      // 同時試多個 IP 都失敗時，原因在 cause.errors 裡。原因放最前面：background-job.mjs 只留 300 字。
      const cause = error?.cause?.errors?.[0] || error?.cause;
      throw new Error(`${cause?.code || error?.name} ${tried}: ${cause?.message || error?.message}`, { cause: error });
    }
    if (attempt === attempts || ![429, 500, 502, 503, 504].includes(response.status)) throw new Error(`${new URL(url).hostname}_${response.status} ${tried}`);
    await pause(attempt * 1500);
  }
}
const officialJson = (url, options) => officialGet(url, 'application/json', response => response.json(), options);
export const officialText = (url, options) => officialGet(url, 'text/html', response => response.text(), options);

// ---- 排球少年 ----

export function haikyuuSeriesRow(series) {
  const code = series.product_type;
  return { id: `haikyuu-${lower(code)}`, game_id: 'haikyuu', official_code: code, name_ja: series.product_name, name_zh: null, name_en: null, name_ko: null,
    region: 'JP', language: 'ja-JP', release_date: null, aliases: [code], source_url: HAIKYUU_BASE, image_url: null, image_kind: null,
    source: HAIKYUU_SOURCE, provider_id: code, metadata: { officialSeriesId: series.id } };
}

/** 官方 itemsearch.php 的一張卡 → 卡片與版本列（欄位與 2026-08-31 首次匯入的資料相同）。`seriesZh` 為系列中文名（可為空）。 */
export function haikyuuCardRows(item, seriesZh = null) {
  const code = item.product_type, number = item.card_no, id = `haikyuu-${item.ID}`, seriesId = `haikyuu-${lower(code)}`;
  const aliases = [item.name, item.name_ruby, code, seriesZh].filter(Boolean);
  const card = { id, canonical_id: `haikyuu-${lower(code)}-${lower(number)}`, game_id: 'haikyuu', series_id: seriesId, official_card_number: number,
    rarity: item.vobarity || null, name_ja: item.name, name_zh: item.name, name_en: null, name_ko: null, aliases,
    source: HAIKYUU_SOURCE, provider_id: String(item.ID), search_text: [item.name, item.name_ruby, number, code, seriesZh].filter(Boolean).join(' '),
    metadata: { category: item.category || null, position: item.position || null, affiliation: item.affiliation || null }, data_status: 'verified' };
  const printing = { card_id: id, series_id: seriesId, region: 'JP', language: 'ja-JP', local_set_code: code, local_card_number: number,
    rarity: item.vobarity || null, image_url: `${HAIKYUU_BASE}card/${number}-${item.image_end}.webp`, source_url: HAIKYUU_BASE,
    source: HAIKYUU_SOURCE, provider_id: String(item.ID), image_rehost_required: false, image_rights_status: 'not-provided', metadata: {}, data_status: 'incomplete' };
  return { card, printing };
}

// ---- Weiß Schwarz 精選作品白名單（ADR 0034、0065）----

/** 卡號 SFN/S108-001 → 系列代碼 S108；試玩牌組 SFN/S108-T01 → S108-TD；推廣卡如 AOT/S35-P01 → S35。 */
export function weissSetCode(cardNumber) {
  const match = String(cardNumber || '').match(/\/([A-Z0-9]+)-(T?)P?\d/i);
  if (!match) return null;
  return match[2] ? `${match[1]}-TD` : match[1];
}

export function weissSeriesRow(expansion, code, titleCfg = DEFAULT_WEISS_TITLE) {
  const cfg = titleCfg || DEFAULT_WEISS_TITLE;
  return { id: `weiss-${cfg.key}-${lower(code)}`, game_id: 'weiss-schwarz', official_code: code, name_ja: expansion.name, name_zh: null, name_en: null, name_ko: null,
    region: 'JP', language: 'ja-JP', release_date: null, aliases: weissTitleAliases(cfg), source_url: `https://ws-tcg.com/cardlist/search/?expansion=${expansion.id}`,
    image_url: null, image_kind: null, source: WEISS_SOURCE, provider_id: String(expansion.id), metadata: { ip: cfg.key } };
}

export function weissCardRows(item, titleCfg = DEFAULT_WEISS_TITLE) {
  const cfg = titleCfg || DEFAULT_WEISS_TITLE;
  const workAliases = weissTitleAliases(cfg);
  const number = item.card_number, code = weissSetCode(number), id = `weiss-${item.id}`, seriesId = `weiss-${cfg.key}-${lower(code)}`;
  const card = { id, canonical_id: `weiss-${lower(number)}`, game_id: 'weiss-schwarz', series_id: seriesId, official_card_number: number,
    rarity: item.rare || null, name_ja: item.card_name, name_zh: item.card_name, name_en: null, name_ko: null,
    aliases: [...new Set([item.card_name, item.card_name_kana, ...workAliases].filter(Boolean))], source: WEISS_SOURCE, provider_id: String(item.id),
    search_text: [...new Set([item.card_name, item.card_name_kana, number, ...workAliases].filter(Boolean))].join(' '),
    metadata: { ip: cfg.key, cost: item.cost ?? null, kind: item.card_kind ?? null, color: item.color ?? null, level: item.level ?? null, power: item.power ?? null, displayNameLanguage: 'ja-JP' },
    data_status: 'verified' };
  const printing = { card_id: id, series_id: seriesId, region: 'JP', language: 'ja-JP', local_set_code: code, local_card_number: number,
    rarity: item.rare || null, image_url: item.picture ? `https://ws-tcg.com/wordpress/wp-content/images/cardlist/${item.picture}` : null,
    source_url: `https://ws-tcg.com/cardlist/cardsearch/?cardno=${encodeURIComponent(number)}`, source: WEISS_SOURCE, provider_id: String(item.id),
    image_rehost_required: false, image_rights_status: 'not-provided', metadata: {}, data_status: 'incomplete' };
  return { card, printing };
}

// 英文官方站沒有 JSON API：卡表頁第一頁帶 max_page，之後的頁由 cardsearch_ex 回傳同樣的 <li>。
export const WEISS_EN = 'https://en.ws-tcg.com';

/** 卡表搜尋表單的擴充包選項 → [{ id, name }]，只留指定作品（class 帶 title-<作品編號>）；所有作品共用的 PR Card 由 collectWeissEnPromos 讀。 */
export function parseWeissEnExpansions(html, title = FRIEREN_TITLE_EN) {
  if (!title) return [];
  const found = new Map();
  for (const [, id, name] of String(html).matchAll(new RegExp(`<option class="[^"]*\\btitle-${title}"[^>]*value="(\\d+)">(?!PR Card)([^<]+)<`, 'g'))) found.set(id, { id, name: decodeEntities(name) });
  return [...found.values()];
}

export function parseWeissEnCards(html) {
  return [...String(html).matchAll(/<li[^>]*>\s*<a href="\/cardlist\/\?cardno=([^&"]+)&[^"]*">\s*<div class="image"><img src="([^"]+)" alt="([^"]*)"[\s\S]*?<dt>Rarity<\/dt>\s*<dd>([^<]*)<\/dd>/g)].map(([, cardNo, src, name, rarity]) => ({
    cardNo, image: new URL(src, WEISS_EN).href, name: decodeEntities(name), rarity: rarity.trim() || null }));
}

/**
 * 英文卡表（enCards: [{ expansion, cards }]）→ 美版版本列、英文名，以及英文獨有的卡（日文卡號對不到的，如 PE 推廣卡）。
 * jpCards 是日文卡表組出的卡；卡號一對一掛到同一張卡。英文獨有的卡掛在卡號的系列，provider_id 都加 `en:` 前綴。
 */
export function weissEnglishRows(enCards, jpCards, titleCfg = DEFAULT_WEISS_TITLE) {
  const cfg = titleCfg || DEFAULT_WEISS_TITLE;
  const workAliases = weissTitleAliases(cfg);
  const seriesPrefix = `weiss-${cfg.key}-`;
  const byNumber = new Map(jpCards.map(card => [card.official_card_number, card]));
  const jpSeries = new Set(jpCards.map(card => card.series_id));
  const printings = [], enNameById = new Map(), newCards = new Map(), seen = new Set(), enSeries = new Map(), waiting = [];
  for (const { expansion, cards } of enCards) for (const item of cards) {
    const jp = byNumber.get(weissEnToJpNumber(item.cardNo));
    let card = jp || newCards.get(`weiss-en-${lower(item.cardNo)}`);
    if (!card) {
      const code = String(item.cardNo).match(/\/([A-Z0-9]+)-/)?.[1];
      // W150、S136、WE53 這種代號日版會有：日版系列還沒公開就先等，否則會先建成美版系列，之後日版掛不上自己的系列名。
      if (/^[WS]E?\d+$/.test(code) && !jpSeries.has(`${seriesPrefix}${lower(code)}`)) { waiting.push(item.cardNo); continue; }
      card = { id: `weiss-en-${lower(item.cardNo)}`, canonical_id: `weiss-${lower(item.cardNo)}`, game_id: 'weiss-schwarz', series_id: `${seriesPrefix}${lower(code)}`, official_card_number: item.cardNo,
        rarity: item.rarity, name_ja: null, name_zh: null, name_en: item.name || null, name_ko: null, aliases: [...new Set([item.name, ...workAliases].filter(Boolean))], source: WEISS_SOURCE, provider_id: `en:${item.cardNo}`,
        search_text: [...new Set([item.name, item.cardNo, ...workAliases].filter(Boolean))].join(' '), metadata: { ip: cfg.key, displayNameLanguage: 'en', englishOnly: true }, data_status: 'verified' };
      newCards.set(card.id, card);
      // 英文版獨有的系列（如宣傳卡 AOT/BRO2022）日版擴充包清單裡沒有：補一筆英文版系列，否則寫卡會違反 series_id 外鍵。
      // 系列代號在資料庫是全遊戲唯一，活動代號（BCS2425 等）卻各作品共用，所以帶作品代號（BTR/BCS2425）。已有的系列認 id，不受影響。
      const seriesCode = item.cardNo.split('-')[0];
      if (code && !enSeries.has(card.series_id)) enSeries.set(card.series_id, { id: card.series_id, game_id: 'weiss-schwarz', official_code: seriesCode, name_ja: null, name_zh: null, name_en: expansion?.name || null, name_ko: null,
        region: 'US', language: 'en-US', release_date: null, aliases: workAliases, source_url: `${WEISS_EN}/cardlist/?expansion=${encodeURIComponent(expansion?.id ?? '')}`,
        image_url: null, image_kind: null, source: WEISS_SOURCE, provider_id: `en:${expansion?.id ?? ''}:${seriesCode}`, metadata: { ip: cfg.key, englishOnly: true } });
    }
    if (jp && item.name && !enNameById.has(jp.id)) enNameById.set(jp.id, item.name);
    if (seen.has(item.cardNo)) continue;
    seen.add(item.cardNo);
    printings.push({ card_id: card.id, series_id: card.series_id, region: 'US', language: 'en-US', local_set_code: weissSetCode(card.official_card_number) || card.series_id.replace(seriesPrefix, '').toUpperCase(), local_card_number: item.cardNo,
      rarity: item.rarity, image_url: item.image, source_url: `${WEISS_EN}/cardlist/?cardno=${encodeURIComponent(item.cardNo)}&expansion=${expansion.id}`, source: WEISS_SOURCE, provider_id: `en:${item.cardNo}`,
      image_rehost_required: false, image_rights_status: 'not-provided', metadata: { imageLanguage: 'en' }, data_status: 'incomplete' });
  }
  return { printings, enNameById, cards: [...newCards.values()], series: [...enSeries.values()], waiting };
}

/** 讀一個英文擴充包的全部頁面；讀不到頁數、任何一頁沒有卡，或有卡片連結解析不出來，就停。 */
async function readWeissEnExpansion(get, expansion) {
  const parse = (html, page) => {
    const found = parseWeissEnCards(html), links = new Set(html.match(/\/cardlist\/\?cardno=[^&"]+/g)).size;
    if (found.length < links) throw new Error(`WEISS_EN_CARDS_UNPARSED:${expansion.id}:${page}:${found.length}/${links}`);
    return found;
  };
  const first = await get(`${WEISS_EN}/cardlist/searchresults/?expansion=${expansion.id}`), pages = Number(first.match(/max_page = (\d+)/)?.[1]), cards = parse(first, 1);
  if (!cards.length) throw new Error(`FRIEREN_EN_EXPANSION_EMPTY:${expansion.id}`);
  if (!pages) throw new Error(`WEISS_EN_PAGES_MISSING:${expansion.id}`);
  for (let page = 2; page <= pages; page++) {
    const found = parse(await get(`${WEISS_EN}/cardlist/cardsearch_ex?expansion=${expansion.id}&view=text&page=${page}`), page);
    if (!found.length) throw new Error(`FRIEREN_EN_PAGE_EMPTY:${expansion.id}:${page}`);
    cards.push(...found);
  }
  return { expansion, cards };
}

/**
 * 英文官網所有作品共用的「PR Card 【Weiẞ Side】【Schwarz Side】」。作品標籤沒有列全（孤獨搖滾的卡在裡面但沒標），關鍵字查詢搭配擴充包時無效，所以整包讀完再依作品代號分。
 * 少一側就停，不能默默漏卡。
 */
export async function collectWeissEnPromos({ fetchText = officialText, delay = PAGE_DELAY_MS, indexHtml }) {
  const get = async url => { await pause(delay); return fetchText(url); };
  const expansions = [...new Map([...String(indexHtml).matchAll(/<option class="[^"]*"[^>]*value="(\d+)">(PR Card[^<]*)</g)].map(([, id, name]) => [id, { id, name: decodeEntities(name) }])).values()];
  if (expansions.length < 2) throw new Error(`WEISS_EN_PROMO_EXPANSIONS_MISSING:${expansions.length}`);
  const result = [];
  for (const expansion of expansions) result.push(await readWeissEnExpansion(get, expansion));
  return result;
}

/** 讀英文官方卡表的指定作品擴充包；任何一頁讀不到卡就停，不寫入。可傳入已抓取的 `indexHtml` 避免多作品重複請求首頁。 */
export async function collectWeissFrierenEn({ fetchText = officialText, delay = PAGE_DELAY_MS, title = FRIEREN_TITLE_EN, indexHtml = null, allowEmpty = false } = {}) {
  if (!title) return [];
  const get = async url => { await pause(delay); return fetchText(url); };
  const html = indexHtml ?? await get(`${WEISS_EN}/cardlist/`);
  const expansions = parseWeissEnExpansions(html, title);
  if (!expansions.length) {
    if (allowEmpty) return [];
    throw new Error(`WEISS_EN_EXPANSIONS_MISSING:${title}`);
  }
  const result = [];
  for (const expansion of expansions) result.push(await readWeissEnExpansion(get, expansion));
  return result;
}

// ---- 七龍珠超 Fusion World（繁中官方卡表，圖片為日版印刷）----
// 卡表頁把一個收錄彈的全部卡一次列出（分頁只在瀏覽器端），稀有度要用 rarity[] 篩選頁取得（詳細頁要逐張請求），所以整個遊戲約 43 個請求。

const decodeEntities = decodeHtmlEntities;

/** 「用收錄彈縮小範圍」的選項 → [{ id, code, name }]；括號內 `[FB11]` 是系列代碼，推廣卡沒有代碼，用 PR。 */
export function parseFwCategories(html) {
  return [...String(html).matchAll(/data-val="(\d+)"[^>]*>([^<]+)</g)].map(([, id, text]) => {
    const label = decodeEntities(text);
    return { id, code: label.match(/\[([A-Z0-9]+)\]\s*$/)?.[1] || 'PR', name: label.replace(/\s*\[[A-Z0-9]+\]\s*$/, '') };
  });
}

export function parseFwRarities(html) {
  return [...String(html).matchAll(/name="rarity\[\]"[^>]*value="([^"]+)"/g)].map(match => match[1]);
}

/** 卡表頁的每個 cardItem → { cardNo, variant, name, image }；variant 為 '' 或 _p1、_p2…（平行／異圖版本），image 取正面且為絕對網址。 */
export function parseFwCards(html) {
  return [...String(html).matchAll(/<li class="cardItem"><a [^>]*?card_no=([^&"]+)(?:&(?:amp;)?p=(_p\d+))?"[^>]*><img [^>]*?data-src="([^"]+)"[^>]*?alt="([^"]*)"/g)].map(([, cardNo, variant, src, alt]) => ({
    cardNo, variant: variant || '', name: decodeEntities(alt).replace(/^\S+\s*/, ''), image: new URL(src, FW_LIST).href }));
}

/** 商品頁的每個商品 → { code, name, releaseDate: YYYY-MM-DD, image }；只留名稱帶 [代碼] 的商品（卡套等周邊沒有代碼）。 */
export function parseFwProducts(html) {
  return [...String(html).matchAll(/<li class="prpductListItem[\s\S]*?data-src="([^"]+)"[\s\S]*?class="cardText">([^<]*)<[\s\S]*?class="cardInfoTxt">\s*(\d{4})\.(\d{1,2})\.(\d{1,2})/g)].map(([, src, name, y, m, d]) => {
    const code = decodeEntities(name).match(/\[\s*([A-Z]+\d+)\s*\]/)?.[1];
    return code && { code, name: decodeEntities(name).trim(), releaseDate: `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`, image: new URL(src, FW_PRODUCTS).href };
  }).filter(Boolean);
}

export function fwSeriesRow(category, nameJa = null, product = null) {
  return { id: `dragonball-fw-${lower(category.code)}`, game_id: 'dragonball-fw', official_code: category.code, name_ja: nameJa, name_zh: category.name, name_en: null, name_ko: null,
    region: 'TW', language: 'zh-TW', release_date: product?.releaseDate || null, aliases: [category.code], source_url: `${FW_LIST}?search=true&category%5B0%5D=${category.id}`, image_url: product?.image || null, image_kind: product?.image ? 'series-logo' : null,
    source: FW_SOURCE, provider_id: category.id, metadata: { ip: 'dragonball' } };
}

/**
 * 各收錄彈卡表（categoryCards: 收錄彈 id → parseFwCards 結果）、稀有度頁（rarityByKey: `卡號+版本` → 稀有度）與日文卡表（jaNameByNo: 卡號 → 日文名）→ 系列、卡片、版本列。
 * 一個卡號是一張卡；每個「卡號＋版本」是一個版本，掛在列出它的收錄彈（例如 FB01 的推廣平行版掛在推廣卡）。卡片的所屬系列：卡號開頭的代碼若是系列，否則 FP 歸推廣卡，其餘取第一個列出它的收錄彈。
 */
export function fwCatalogRows({ categories, jaCategories = [], categoryCards, rarityByKey, jaNameByNo, products = [] }) {
  const productByCode = new Map(products.map(product => [product.code, product]));
  const jaByCode = new Map(jaCategories.map(category => [category.code, category.name])), codes = new Set(categories.map(category => category.code));
  // 平行版（_p1、_p2）和航海王一樣各自是一張卡（id 加 -p1），canonical_id 指回基本卡；同卡號同版本在多個收錄彈出現時是同一張卡的多筆版本。
  const entries = new Map(), printings = [];
  for (const category of categories) for (const item of categoryCards.get(category.id) || []) {
    const key = `${item.cardNo}${item.variant}`, rarity = rarityByKey.get(key) || (/^E\d*-/.test(item.cardNo) ? FW_ENERGY_RARITY : null), cardId = `dragonball-fw-${lower(item.cardNo)}${item.variant ? `-${lower(item.variant.replace(/^_/, ''))}` : ''}`;
    if (!entries.has(key)) entries.set(key, { key, cardId, cardNo: item.cardNo, nameZh: item.name, firstCode: category.code, rarity });
    printings.push({ card_id: cardId, series_id: `dragonball-fw-${lower(category.code)}`, region: 'TW', language: 'zh-TW', local_set_code: category.code, local_card_number: item.cardNo,
      rarity, image_url: item.image, source_url: `${FW_LIST}detail.php?card_no=${item.cardNo}${item.variant ? `&p=${item.variant}` : ''}`, source: FW_SOURCE, provider_id: key,
      image_rehost_required: false, image_rights_status: 'not-provided', metadata: { imageLanguage: 'ja-JP', variant: item.variant || null }, data_status: 'incomplete' });
  }
  const cards = [...entries.values()].map(entry => {
    const prefix = entry.cardNo.split('-')[0], code = codes.has(prefix) ? prefix : prefix === 'FP' && codes.has('PR') ? 'PR' : entry.firstCode;
    const nameJa = jaNameByNo.get(entry.cardNo) || null;
    return { id: entry.cardId, canonical_id: `dragonball-fw-${lower(entry.cardNo)}`, game_id: 'dragonball-fw', series_id: `dragonball-fw-${lower(code)}`, official_card_number: entry.cardNo,
      rarity: entry.rarity,
      name_ja: nameJa, name_zh: entry.nameZh, name_en: null, name_ko: null, aliases: [...new Set([entry.nameZh, nameJa].filter(Boolean))],
      source: FW_SOURCE, provider_id: entry.key, search_text: [entry.nameZh, nameJa, entry.cardNo].filter(Boolean).join(' '),
      metadata: { ip: 'dragonball', displayNameLanguage: 'zh-TW' }, data_status: 'verified' };
  });
  return { series: categories.map(category => fwSeriesRow(category, jaByCode.get(category.code) || null, productByCode.get(category.code) || null)), cards, printings };
}

/**
 * 英文官方卡表（enCategoryCards: [{ category, cards }]）→ 英文版本列、英文名，以及英文獨有的卡（活動包平行版、英文推廣卡）。
 * cardsById 是繁中卡表的卡；既有的卡沿用繁中稀有度，英文獨有的卡用英文稀有度頁（enRarityByKey），卡名沿用同卡號基本卡的中日文名。
 * 英文版本的 provider_id 加 `en:` 前綴，與繁中版本分開；不是系列代碼的英文收錄彈（活動包）歸推廣卡。
 */
export function fwEnglishRows(enCategoryCards, cardsById, codes, enRarityByKey = new Map()) {
  const printings = [], enNameById = new Map(), newCards = new Map(), seen = new Set();
  for (const { category, cards } of enCategoryCards) for (const item of cards) {
    const key = `${item.cardNo}${item.variant}`, cardId = `dragonball-fw-${lower(item.cardNo)}${item.variant ? `-${lower(item.variant.replace(/^_/, ''))}` : ''}`;
    const code = codes.has(category.code) ? category.code : 'PR', providerId = `en:${code}:${key}`;
    let card = cardsById.get(cardId) || newCards.get(cardId);
    if (!card) {
      const base = cardsById.get(`dragonball-fw-${lower(item.cardNo)}`), prefix = item.cardNo.split('-')[0], seriesCode = codes.has(prefix) ? prefix : prefix === 'FP' && codes.has('PR') ? 'PR' : code;
      const rarity = enRarityByKey.get(key) || (/^E\d*-/.test(item.cardNo) ? FW_ENERGY_RARITY : null);
      card = { id: cardId, canonical_id: `dragonball-fw-${lower(item.cardNo)}`, game_id: 'dragonball-fw', series_id: `dragonball-fw-${lower(seriesCode)}`, official_card_number: item.cardNo, rarity,
        name_ja: base?.name_ja || null, name_zh: base?.name_zh || null, name_en: item.name || null, name_ko: null, aliases: [...new Set([base?.name_zh, base?.name_ja, item.name].filter(Boolean))],
        source: FW_SOURCE, provider_id: `en:${key}`, search_text: [base?.name_zh, base?.name_ja, item.name, item.cardNo].filter(Boolean).join(' '),
        metadata: { ip: 'dragonball', displayNameLanguage: base?.name_zh ? 'zh-TW' : 'en', englishOnly: true }, data_status: 'verified' };
      newCards.set(cardId, card);
    }
    if (!enNameById.has(cardId) && item.name) enNameById.set(cardId, item.name);
    if (seen.has(providerId)) continue;
    seen.add(providerId);
    printings.push({ card_id: cardId, series_id: `dragonball-fw-${lower(code)}`, region: 'US', language: 'en-US', local_set_code: category.code, local_card_number: item.cardNo,
      rarity: card.rarity || null, image_url: item.image, source_url: `${FW_LIST_EN}detail.php?card_no=${item.cardNo}${item.variant ? `&p=${item.variant}` : ''}`, source: FW_SOURCE, provider_id: providerId,
      image_rehost_required: false, image_rights_status: 'not-provided', metadata: { imageLanguage: 'en', variant: item.variant || null }, data_status: 'incomplete' });
  }
  return { printings, enNameById, cards: [...newCards.values()] };
}

// ---- 共用：只新增 ----

/** 只留下資料庫沒有的列；`existing` 為已存在的鍵集合。 */
export function onlyNew(rows, existing, key) {
  return rows.filter(row => !existing.has(key(row)));
}

/** 既有卡與官方值不同的欄位（只回報，不寫入）。 */
export function officialDifferences(rows, stored) {
  const byId = new Map(stored.map(row => [row.id, row]));
  const diffs = [];
  for (const row of rows) {
    const current = byId.get(row.id);
    if (!current) continue;
    for (const field of ['official_card_number', 'name_ja', 'rarity']) if ((current[field] ?? null) !== (row[field] ?? null)) diffs.push({ id: row.id, field, stored: current[field] ?? null, official: row[field] ?? null });
  }
  return diffs;
}

async function insertOnly(db, path, rows, onConflict) {
  if (!rows.length) return 0;
  for (let index = 0; index < rows.length; index += 200) {
    await db(`${path}?on_conflict=${onConflict}`, { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(index, index + 200)) });
  }
  return rows.length;
}

// 排序要對得上現有索引。order=id 會讓資料庫照主鍵逐列走過全站的卡，只為了挑出這個來源（2026-12-26 實測每次 1～3.4 秒）。
// 卡片走 (game_id, official_card_number, id)，版本走唯一的 (source, provider_id)；系列表很小，照舊。
const SOURCE_GAME = { [HAIKYUU_SOURCE]: 'haikyuu', [WEISS_SOURCE]: 'weiss-schwarz', [FW_SOURCE]: 'dragonball-fw' };
const storedOrder = (path, source) => path === '/tcg_cards' ? `&game_id=eq.${SOURCE_GAME[source]}&order=official_card_number,id`
  : path === '/tcg_printings' ? '&order=provider_id,id' : '&order=id';

async function storedRows(db, path, source, select, filter = '') {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await db(`${path}?select=${select}&source=eq.${source}${filter}${storedOrder(path, source)}&limit=1000&offset=${offset}`);
    if (!Array.isArray(page)) throw new Error(`STORED_ROWS_UNAVAILABLE:${path}`);
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

/**
 * 官方重編 ID：新 ID 的卡號＋稀有度已在庫裡（舊 ID）時，不當新卡寫入，只回報。
 * 只給「卡號＋稀有度唯一」的來源用（排球少年、芙莉蓮）；七龍珠同卡號同稀有度有多張，不能用。
 */
export function splitRenumbered(newCards, storedCards) {
  const key = row => `${row.official_card_number}|${row.rarity ?? ''}`;
  const storedByKey = new Map(storedCards.filter(row => row.official_card_number).map(row => [key(row), row.id]));
  const renumbered = newCards.filter(row => row.official_card_number && storedByKey.has(key(row))).map(row => ({ id: row.id, storedId: storedByKey.get(key(row)), number: row.official_card_number, rarity: row.rarity ?? null }));
  const skip = new Set(renumbered.map(row => row.id));
  return { cards: newCards.filter(row => !skip.has(row.id)), renumbered, skip };
}

async function writeNew(db, { source, series, cards, printings, guardRenumber = false }) {
  const [storedSeries, storedCards, storedPrintings] = await Promise.all([
    storedRows(db, '/tcg_series', source, 'id,official_code,name_ja,name_zh'),
    storedRows(db, '/tcg_cards', source, 'id,official_card_number,name_ja,rarity'),
    storedRows(db, '/tcg_printings', source, 'id,provider_id')
  ]);
  const newSeries = onlyNew(series, new Set(storedSeries.map(row => row.id)), row => row.id);
  const fresh = onlyNew(cards, new Set(storedCards.map(row => row.id)), row => row.id);
  const { cards: newCards, renumbered, skip } = guardRenumber ? splitRenumbered(fresh, storedCards) : { cards: fresh, renumbered: [], skip: new Set() };
  const newPrintings = onlyNew(printings, new Set(storedPrintings.map(row => row.provider_id)), row => row.provider_id).filter(row => !skip.has(row.card_id));
  let written = 0;
  written += await insertOnly(db, '/tcg_series', newSeries, 'id');
  written += await insertOnly(db, '/tcg_cards', newCards, 'id');
  written += await insertOnly(db, '/tcg_printings', newPrintings, 'source,provider_id');
  return { written, newSeries: newSeries.map(row => row.id), newCards: newCards.map(row => row.id), newPrintings: newPrintings.length,
    differences: officialDifferences(cards, storedCards).slice(0, 50), renumbered: renumbered.slice(0, 50), renumberedCount: renumbered.length, storedSeries };
}

/**
 * 七龍珠超「補空白」：只把官方這次讀到的值寫進既有列「目前是 null」的欄位，絕不覆蓋已有的值（含手動整理的）。
 * 系列：release_date、image_url（連同 image_kind）；卡片：name_ja（並補進 aliases、search_text）。每筆 patch 帶 guard，伺服器端再擋一次 null 條件，避免與並行寫入互相覆蓋。
 */
export function fwFillPatches({ series, cards, en }, storedSeries, storedCards) {
  const seriesById = new Map(series.map(row => [row.id, row])), cardById = new Map(cards.map(row => [row.id, row]));
  const rarityById = new Map([...cards, ...(en?.cards || [])].filter(row => row.rarity).map(row => [row.id, row.rarity]));
  const seriesPatches = [], cardPatches = [];
  for (const stored of storedSeries) {
    const row = seriesById.get(stored.id);
    if (!row) continue;
    if (stored.release_date == null && row.release_date) seriesPatches.push({ id: stored.id, guard: 'release_date=is.null', body: { release_date: row.release_date } });
    if (stored.image_url == null && row.image_url) seriesPatches.push({ id: stored.id, guard: 'image_url=is.null', body: { image_url: row.image_url, ...(stored.image_kind == null && row.image_kind ? { image_kind: row.image_kind } : {}) } });
  }
  for (const stored of storedCards) {
    // 英文名只補欄位，不動 aliases／search_text（搜尋會另外讀 name_en）
    const nameEn = en?.enNameById?.get(stored.id);
    if (nameEn && stored.name_en == null) cardPatches.push({ id: stored.id, guard: 'name_en=is.null', body: { name_en: nameEn } });
    // 稀有度只補資料庫裡是 null 的（英文獨有卡過去讀不到 C、UC 稀有度頁）
    if (stored.rarity === null && rarityById.has(stored.id)) cardPatches.push({ id: stored.id, guard: 'rarity=is.null', body: { rarity: rarityById.get(stored.id) } });
    const row = cardById.get(stored.id);
    if (!row?.name_ja || stored.name_ja != null) continue;
    const plain = [row.name_zh, row.official_card_number].filter(Boolean).join(' ');
    cardPatches.push({ id: stored.id, guard: 'name_ja=is.null', body: { name_ja: row.name_ja, aliases: [...new Set([...(stored.aliases || []), row.name_ja])],
      search_text: !stored.search_text || stored.search_text === plain ? row.search_text : stored.search_text.includes(row.name_ja) ? stored.search_text : `${stored.search_text} ${row.name_ja}` } });
  }
  return { seriesPatches, cardPatches };
}

/** 逐筆 PATCH（每筆值不同，無法合併成一個請求）；少量並行，首次補日文名約數百筆，之後幾乎為零。 */
async function patchRows(db, path, patches, concurrency = 6) {
  const queue = [...patches];
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
    for (let patch; (patch = queue.shift());) await db(`${path}?id=eq.${encodeURIComponent(patch.id)}&${patch.guard}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(patch.body) });
  }));
  return patches.length;
}

async function fillFwBlanks(db, rows) {
  const [storedSeries, storedCards] = await Promise.all([
    storedRows(db, '/tcg_series', FW_SOURCE, 'id,release_date,image_url,image_kind', '&or=(release_date.is.null,image_url.is.null)'),
    storedRows(db, '/tcg_cards', FW_SOURCE, 'id,name_ja,name_en,rarity,aliases,search_text', '&or=(name_ja.is.null,name_en.is.null,rarity.is.null)')
  ]);
  const { seriesPatches, cardPatches } = fwFillPatches(rows, storedSeries, storedCards);
  return { filledSeries: await patchRows(db, '/tcg_series', seriesPatches), filledNames: await patchRows(db, '/tcg_cards', cardPatches) };
}

async function startRun(db, provider) {
  const rows = await db('/catalog_sync_runs', { method: 'POST', headers: { Prefer: 'return=representation' }, body: JSON.stringify([{ provider, scope: 'catalog', status: 'running' }]) });
  return rows?.[0]?.id;
}
async function finishRun(db, id, status, stats, error = null) {
  if (!id) return;
  await db(`/catalog_sync_runs?id=eq.${id}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status, rows_seen: stats.seen || 0, rows_written: stats.written || 0, cursor: null, error: error ? String(error).slice(0, 1000) : null, metadata: stats.metadata || {}, finished_at: new Date().toISOString() }) });
}

export async function syncHaikyuu(db, { fetchJson = officialJson, delay = PAGE_DELAY_MS } = {}) {
  const runId = await startRun(db, HAIKYUU_SOURCE), stats = { seen: 0, written: 0, metadata: {} };
  try {
    const master = await fetchJson(`${HAIKYUU_BASE}master.php`);
    const items = [];
    for (let page = 1, pages = 1; page <= pages; page++) {
      await pause(delay);
      const body = await fetchJson(`${HAIKYUU_BASE}itemsearch.php?para=normal,p,a&p=${page}`);
      if (!Array.isArray(body?.items)) throw new Error('HAIKYUU_ITEMS_MISSING');
      items.push(...body.items);
      pages = Math.ceil(Number(body.count || 0) / HAIKYUU_PER_PAGE);
      if (page === 1) stats.metadata.officialCount = Number(body.count || 0);
    }
    if (items.length !== stats.metadata.officialCount) throw new Error(`HAIKYUU_COUNT_MISMATCH:${items.length}/${stats.metadata.officialCount}`);
    const storedSeries = await storedRows(db, '/tcg_series', HAIKYUU_SOURCE, 'id,name_zh');
    const seriesZh = new Map(storedSeries.map(row => [row.id, row.name_zh]));
    const rows = items.map(item => haikyuuCardRows(item, seriesZh.get(`haikyuu-${lower(item.product_type)}`) || null));
    const result = await writeNew(db, { source: HAIKYUU_SOURCE, series: (master.series || []).map(haikyuuSeriesRow), cards: rows.map(r => r.card), printings: rows.map(r => r.printing), guardRenumber: true });
    stats.seen = items.length;
    stats.written = result.written;
    stats.metadata = { ...stats.metadata, cards: items.length, newSeries: result.newSeries, newCards: result.newCards, newPrintings: result.newPrintings, differences: result.differences, renumbered: result.renumbered, renumberedCount: result.renumberedCount, basis: 'ADR 0034' };
    await finishRun(db, runId, 'completed', stats);
    return stats;
  } catch (error) { await finishRun(db, runId, 'failed', stats, error); throw error; }
}

export async function syncWeissFrieren(db, { fetchJson = officialJson, fetchText = officialText, delay = PAGE_DELAY_MS, titles = WEISS_TITLES } = {}) {
  const runId = await startRun(db, WEISS_SOURCE), stats = { seen: 0, written: 0, metadata: {} };
  try {
    const options = await fetchJson(`${WEISS_API}/filter-options`);
    const allExpansions = options.expansions || [];
    // 推廣卡不在作品自己的收錄彈，官方放在所有作品共用的「PRカード【Wサイド】【Sサイド】」；title_name 沒有列出全部作品，所以認名稱、再用作品代號查。
    const promoExpansions = allExpansions.filter(expansion => String(expansion.name).startsWith('PRカード'));
    if (!promoExpansions.length) throw new Error('WEISS_PROMO_EXPANSIONS_MISSING'); // 官方改名時要停下來讓人看到，不能默默漏卡
    const series = new Map(), perExpansion = {}, perTitle = {}, promoWaiting = [], enWaiting = [];
    let promoCards = 0;
    const readCards = async (titleCfg, expansion, keyword = null) => {
      const found = [];
      let total = 0;
      for (let page = 1, pages = 1; page <= pages; page++) {
        await pause(delay);
        const body = await fetchJson(`${WEISS_API}/searchJson?expansion=${expansion.id}${keyword ? `&keyword=${encodeURIComponent(keyword)}` : ''}&page=${page}`);
        if (!Array.isArray(body?.items)) throw new Error(`WEISS_ITEMS_MISSING:${titleCfg.key}:${expansion.id}`);
        pages = Number(body.page_count || 1);
        total = Number(body.total || 0);
        found.push(...body.items);
      }
      return { found, total };
    };
    const jpCards = [], jpPrintings = [], enCards = [], enPrintings = [], enNameById = new Map();
    const titleBatches = [];
    for (const titleCfg of titles) {
      const expansions = allExpansions.filter(expansion => String(expansion.title_name) === String(titleCfg.jpTitleId));
      if (!expansions.length) continue;
      const items = [];
      for (const expansion of expansions) {
        const { found, total } = await readCards(titleCfg, expansion);
        for (const item of found) {
          const code = weissSetCode(item.card_number);
          if (!code) throw new Error(`WEISS_CARD_NUMBER:${titleCfg.key}:${item.card_number}`);
          const seriesKey = `${titleCfg.key}:${code}`;
          if (!series.has(seriesKey)) series.set(seriesKey, weissSeriesRow(expansion, code, titleCfg));
          items.push(item);
        }
        perExpansion[expansion.id] = total;
      }
      const prefixes = new Set(items.map(item => `${item.card_number.split('/')[0]}/`)), promos = new Map();
      for (const expansion of promoExpansions) for (const prefix of prefixes) {
        const { found, total } = await readCards(titleCfg, expansion, prefix);
        if (found.length !== total) throw new Error(`WEISS_PROMO_COUNT_MISMATCH:${titleCfg.key}:${expansion.id}:${found.length}/${total}`);
        for (const item of found) if (String(item.card_number).startsWith(prefix)) promos.set(item.id, item);
      }
      for (const item of promos.values()) {
        // 所屬的收錄彈還沒公開就先等：系列名稱要用收錄彈的名稱，不能叫「PRカード」。
        if (!series.has(`${titleCfg.key}:${weissSetCode(item.card_number)}`)) { promoWaiting.push(item.card_number); continue; }
        items.push(item);
        promoCards++;
      }
      const rows = items.map(item => weissCardRows(item, titleCfg));
      const cards = rows.map(r => r.card);
      jpCards.push(...cards);
      jpPrintings.push(...rows.map(r => r.printing));
      perTitle[titleCfg.key] = { expansions: expansions.length, jpCards: items.length, enPrintings: 0, enOnlyCards: 0 };
      titleBatches.push({ titleCfg, jpCards: cards });
    }
    if (!titleBatches.length) throw new Error('FRIEREN_EXPANSIONS_MISSING');
    const expected = Object.values(perExpansion).reduce((sum, value) => sum + value, 0);
    if (jpCards.length - promoCards !== expected) throw new Error(`FRIEREN_COUNT_MISMATCH:${jpCards.length - promoCards}/${expected}`);
    // 站內的日版推廣稀有度卡，這次在官方任何收錄彈都沒看到，代表推廣卡只讀到一部分（收錄彈改名、關鍵字查詢失效）。
    // 逐張比對、不比張數：各彈自己也有 PR 稀有度的卡，新卡也會補掉少掉的張數。認 ID 或卡號，官方重編 ID 不算少。
    const seen = new Set([...jpCards.flatMap(card => [card.id, card.official_card_number]), ...promoWaiting]);
    const storedPromos = await storedRows(db, '/tcg_cards', WEISS_SOURCE, 'id,official_card_number,series_id', '&rarity=in.(PR,PR%2B)');
    const lost = storedPromos.filter(row => /^weiss-\d+$/.test(row.id) && titles.some(title => row.series_id?.startsWith(`weiss-${title.key}-`)) && !seen.has(row.id) && !seen.has(row.official_card_number));
    if (lost.length) throw new Error(`WEISS_PROMO_LOST:${lost.length}:${lost.slice(0, 20).map(row => row.official_card_number).join(',')}`);
    const enTargets = titleBatches.filter(({ titleCfg }) => Boolean(titleCfg.enTitleId));
    if (enTargets.length) {
      await pause(delay);
      const enIndexHtml = await fetchText(`${WEISS_EN}/cardlist/`);
      const enPromos = await collectWeissEnPromos({ fetchText, delay, indexHtml: enIndexHtml });
      for (const { titleCfg, jpCards: titleJpCards } of enTargets) {
        const collected = await collectWeissFrierenEn({ fetchText, delay, title: titleCfg.enTitleId, indexHtml: enIndexHtml, allowEmpty: true });
        // 推廣卡接在作品自己的擴充包後面；英文獨有的系列（如 BCS2425）用作品英文名（別名最後一個）命名，不叫「PR Card 【Weiẞ Side】」。
        const prefixes = new Set(titleJpCards.map(card => card.official_card_number.split('/')[0]));
        for (const { expansion, cards } of enPromos) collected.push({ expansion: { ...expansion, name: `${titleCfg.aliases.at(-1)} PR Card` }, cards: cards.filter(card => prefixes.has(card.cardNo.split('/')[0])) });
        const en = weissEnglishRows(collected, titleJpCards, titleCfg);
        const knownSeries = new Set([...series.values()].map(row => row.id));
        for (const row of en.series) if (!knownSeries.has(row.id)) series.set(`en:${row.id}`, row);
        enCards.push(...en.cards);
        enPrintings.push(...en.printings);
        enWaiting.push(...en.waiting);
        for (const [id, name] of en.enNameById) if (!enNameById.has(id)) enNameById.set(id, name);
        perTitle[titleCfg.key].enPrintings = en.printings.length;
        perTitle[titleCfg.key].enOnlyCards = en.cards.length;
      }
      // 和日版推廣卡一樣逐張核對：站內已有的英文版本這次沒看到，代表英文卡表只讀到一部分。
      const seenEn = new Set([...enPrintings.map(row => row.provider_id), ...enWaiting.map(number => `en:${number}`)]);
      const storedEn = await storedRows(db, '/tcg_printings', WEISS_SOURCE, 'id,provider_id,series_id', '&region=eq.US');
      const lostEn = storedEn.filter(row => titles.some(title => title.enTitleId && row.series_id?.startsWith(`weiss-${title.key}-`)) && !seenEn.has(row.provider_id));
      if (lostEn.length) throw new Error(`WEISS_EN_LOST:${lostEn.length}:${lostEn.slice(0, 20).map(row => row.provider_id.slice(3)).join(',')}`);
    }
    const result = await writeNew(db, { source: WEISS_SOURCE, series: [...series.values()], cards: [...jpCards, ...enCards], printings: [...jpPrintings, ...enPrintings], guardRenumber: true });
    // 英文名只補空欄位，不覆蓋
    const blankEn = await storedRows(db, '/tcg_cards', WEISS_SOURCE, 'id', '&name_en=is.null');
    const filledNames = await patchRows(db, '/tcg_cards', blankEn.filter(row => enNameById.has(row.id)).map(row => ({ id: row.id, guard: 'name_en=is.null', body: { name_en: enNameById.get(row.id) } })));
    stats.seen = jpCards.length + enPrintings.length;
    stats.written = result.written + filledNames;
    stats.metadata = { officialCount: expected, promoCards, promoWaiting, enWaiting, perExpansion, perTitle, titles: Object.keys(perTitle), cards: jpCards.length, enPrintings: enPrintings.length, enOnlyCards: enCards.length, filledNames, newSeries: result.newSeries, newCards: result.newCards, newPrintings: result.newPrintings, differences: result.differences, renumbered: result.renumbered, renumberedCount: result.renumberedCount, basis: 'ADR 0034 / ADR 0065' };
    await finishRun(db, runId, 'completed', stats);
    return stats;
  } catch (error) { await finishRun(db, runId, 'failed', stats, error); throw error; }
}

/** 讀官方卡表並組成列（不寫資料庫）；`syncDragonballFw` 與乾跑共用。 */
export async function collectDragonballFw({ fetchText = officialText, delay = PAGE_DELAY_MS, only = null } = {}) {
  const get = async url => { await pause(delay); return fetchText(url); };
  const root = await get(`${FW_LIST}?search=true`), rarities = parseFwRarities(root);
  const categories = parseFwCategories(root).filter(category => !only || only.includes(category.id));
  if (!categories.length || !rarities.length) throw new Error('FW_FILTERS_MISSING');
  if (new Set(categories.map(category => category.code)).size !== categories.length) throw new Error('FW_DUPLICATE_SERIES_CODE');
  const jaCategories = parseFwCategories(await get(`${FW_LIST_JP}?search=true`)), categoryCards = new Map(), rarityByKey = new Map(), jaNameByNo = new Map();
  for (const category of categories) {
    const cards = parseFwCards(await get(`${FW_LIST}?search=true&category%5B0%5D=${category.id}`));
    if (!cards.length) throw new Error(`FW_CATEGORY_EMPTY:${category.id}`);
    categoryCards.set(category.id, cards);
  }
  for (const rarity of rarities) {
    const query = `?search=true&rarity%5B0%5D=${encodeURIComponent(rarity)}`;
    const tw = parseFwCards(await get(`${FW_LIST}${query}`));
    // 結果太多（2026-12 起繁中 C）時官方只回「檢索結果過多」不列卡；改成稀有度＋各收錄彈分開查，跟英文站同一招。
    if (!tw.length) for (const category of categories) tw.push(...parseFwCards(await get(`${FW_LIST}${query}&category%5B0%5D=${category.id}`)));
    if (!tw.length) throw new Error(`FW_RARITY_EMPTY:${rarity}`);
    for (const item of tw) rarityByKey.set(`${item.cardNo}${item.variant}`, rarity);
    // 日文頁太多時拿不到名字也沒關係，下面會用日文各收錄彈卡表補。
    for (const item of parseFwCards(await get(`${FW_LIST_JP}${query}`))) if (!jaNameByNo.has(item.cardNo)) jaNameByNo.set(item.cardNo, item.name);
  }
  // 沒有稀有度的卡（能量標記等）不在稀有度篩選頁裡；再用日文各收錄彈卡表（依系列代碼對應）補日文名，已有的不覆蓋。日文站沒有該收錄彈就略過。
  const jaIdByCode = new Map(jaCategories.map(category => [category.code, category.id]));
  for (const category of categories) {
    const jaId = jaIdByCode.get(category.code);
    if (!jaId) continue;
    for (const item of parseFwCards(await get(`${FW_LIST_JP}?search=true&category%5B0%5D=${jaId}`))) if (!jaNameByNo.has(item.cardNo)) jaNameByNo.set(item.cardNo, item.name);
  }
  // 商品頁只用來補系列發售日與包裝圖；讀到沒有新商品的頁就停（上限 15 頁）。
  const products = new Map();
  for (let page = 1; page <= 15; page++) {
    const found = parseFwProducts(await get(`${FW_PRODUCTS}?page=${page}`)).filter(product => !products.has(product.code));
    if (!found.length) break;
    for (const product of found) products.set(product.code, product);
  }
  const rows = fwCatalogRows({ categories, jaCategories, categoryCards, rarityByKey, jaNameByNo, products: [...products.values()] });
  // 英文卡表（每個收錄彈一頁）：同一張卡的英文版本與英文名；乾跑只看繁中時（only）略過。
  const enCategoryCards = [], enRarityByKey = new Map();
  if (only === null) {
    const enRoot = await get(`${FW_LIST_EN}?search=true`);
    const enCategories = parseFwCategories(enRoot);
    for (const category of enCategories) enCategoryCards.push({ category, cards: parseFwCards(await get(`${FW_LIST_EN}?search=true&category%5B0%5D=${category.id}`)) });
    for (const rarity of parseFwRarities(enRoot)) {
      const query = `?search=true&rarity%5B0%5D=${encodeURIComponent(rarity)}`;
      let items = parseFwCards(await get(`${FW_LIST_EN}${query}`));
      // 英文站結果太多（C、UC）時只回「Too many search results」不列卡；改成稀有度＋各收錄彈分開查。
      if (!items.length) for (const category of enCategories) items.push(...parseFwCards(await get(`${FW_LIST_EN}${query}&category%5B0%5D=${category.id}`)));
      for (const item of items) enRarityByKey.set(`${item.cardNo}${item.variant}`, rarity);
    }
  }
  const en = fwEnglishRows(enCategoryCards, new Map(rows.cards.map(card => [card.id, card])), new Set(categories.map(category => category.code)), enRarityByKey);
  const unrated = rows.printings.filter(printing => !printing.rarity).length;
  // 能量標記已給導覽分組；其餘超過兩成沒有稀有度表示篩選頁改版，不寫入。
  if (only === null && unrated > rows.printings.length * 0.2) throw new Error(`FW_RARITY_COVERAGE:${unrated}/${rows.printings.length}`);
  return { ...rows, en, unrated, missingJa: rows.cards.filter(card => !card.name_ja).length };
}

/**
 * 英文版先出、繁中站還沒有該收錄彈時，英文版本暫歸推廣卡（provider_id `en:PR:<卡號>`、series PR）。
 * 繁中站補上收錄彈後，同一張卡的 provider_id 變成 `en:<系列>:<卡號>`，直接新增會撞
 * (card_id, region, language, local_set_code, local_card_number) 唯一鍵（2026-12-20 FB12 實例）。
 * 改成把舊列的 provider_id 與 series_id 換成新的（guard 舊 provider_id，不碰其他欄位）。
 */
export function fwPromoMoves(enPrintings, storedProviderIds) {
  const stored = new Set(storedProviderIds);
  return enPrintings.flatMap(row => {
    const [, code, ...rest] = String(row.provider_id).split(':'), key = rest.join(':'), old = `en:PR:${key}`;
    if (code === 'PR' || !key || stored.has(row.provider_id) || !stored.has(old)) return [];
    return [{ provider_id: old, guard: `provider_id=eq.${encodeURIComponent(old)}`, body: { provider_id: row.provider_id, series_id: row.series_id } }];
  });
}

export async function syncDragonballFw(db, { fetchText = officialText, delay = PAGE_DELAY_MS } = {}) {
  const runId = await startRun(db, FW_SOURCE), stats = { seen: 0, written: 0, metadata: {} };
  try {
    const rows = await collectDragonballFw({ fetchText, delay });
    const storedEn = await storedRows(db, '/tcg_printings', FW_SOURCE, 'provider_id', '&region=eq.US');
    const moves = fwPromoMoves(rows.en.printings, storedEn.map(row => row.provider_id));
    for (const move of moves) await db(`/tcg_printings?source=eq.${FW_SOURCE}&${move.guard}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(move.body) });
    stats.metadata.movedFromPromo = moves.length;
    const result = await writeNew(db, { source: FW_SOURCE, series: rows.series, cards: [...rows.cards, ...rows.en.cards], printings: [...rows.printings, ...rows.en.printings] });
    const filled = await fillFwBlanks(db, rows);
    stats.seen = rows.printings.length;
    stats.written = result.written + filled.filledSeries + filled.filledNames;
    stats.metadata = { officialCount: rows.printings.length, cards: rows.cards.length, images: rows.printings.filter(printing => printing.image_url).length, enPrintings: rows.en.printings.length, enOnlyCards: rows.en.cards.length, unratedPrintings: rows.unrated, cardsWithoutJa: rows.missingJa, filledSeries: filled.filledSeries, filledNames: filled.filledNames,
      newSeries: result.newSeries, newCards: result.newCards, newPrintings: result.newPrintings, movedFromPromo: moves.length, differences: result.differences, basis: 'ADR 0052 Q7' };
    await finishRun(db, runId, 'completed', stats);
    return stats;
  } catch (error) { await finishRun(db, runId, 'failed', stats, error); throw error; }
}
