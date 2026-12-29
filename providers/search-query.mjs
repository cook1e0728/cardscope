// 自然語句與複合特徵搜尋（ADR 0044 Q6 ＋ 複合特徵擴充）：
// 把「30th皮卡丘」「30周年皮卡丘 SAR 日版」「M6a皮卡丘」「151 夢幻ex」「桃歹郎ex SAR」「魯夫 台版」
// 拆成「系列／周年特徵＋卡名／卡號＋稀有度＋版本」，不寫死單一卡片。
// 稀有度只認 data/rarity-rankings.json 的代碼與別名，系列代碼／名稱由 catalog.series 動態索引驗證。
import TAXONOMY from '../data/game-taxonomy.json' with { type: 'json' };
import { RARITY_RANKINGS } from './normalize.mjs';

const VERSION_WORDS = new Map([
  ['日版', 'JP'], ['日文版', 'JP'], ['日文', 'JP'], ['日本語', 'JP'], ['JP', 'JP'], ['JPN', 'JP'], ['JAPANESE', 'JP'],
  ['台版', 'TW'], ['繁中', 'TW'], ['繁中版', 'TW'], ['中文版', 'TW'], ['台灣版', 'TW'], ['臺灣版', 'TW'], ['TW', 'TW'],
  ['美版', 'US'], ['英版', 'US'], ['英文版', 'US'], ['US', 'US'], ['EN', 'US'], ['ENG', 'US'], ['ENGLISH', 'US'],
  ['韓版', 'KR'], ['韓文版', 'KR'], ['韓國版', 'KR'], ['KR', 'KR'], ['KOREAN', 'KR']
]);
// 僅明確中文／日文版本後綴允許黏連切分，絕不對 ASCII EN/JP/US/KR 做黏連切分以免誤拆卡號（如 BETB EN060）。
const GLUED_VERSION_LEAD_ALTS = '日文版|日本語|日版|日文(?!版)|繁中版|繁中(?!版)|中文版|台灣版|臺灣版|台版|英文版|英版|美版|韓文版|韓國版|韓版';
const GLUED_VERSION_TRAIL_ALTS = '日文版|日本語|日版|日文|繁中版|繁中|中文版|台灣版|臺灣版|台版|英文版|英版|美版|韓文版|韓國版|韓版';
const GLUED_VERSION_LEAD_RE = new RegExp(`(^|\\s)(${GLUED_VERSION_LEAD_ALTS})(?=[^\\s])`, 'g');
const GLUED_VERSION_TRAIL_RE = new RegExp(`([^\\s])(${GLUED_VERSION_TRAIL_ALTS})(?=\\s|$)`, 'g');

// 單詞代碼排除單字母（S/R/U/C/K/L/P 等與一般字相撞）與常見卡名詞（ACE、NONE、DON）；
// 純英文字母只收 2–6 碼且含至少 2 個大寫（如 SAR、PcSR），避免把 Rare/Common/Leader/Promo 等一般字誤判成稀有度。
const CODE_WORD = /^[A-Z]{2,5}$/, AMBIGUOUS_CODES = new Set(['ACE', 'NONE', 'DON']);
const isRarityToken = value => {
  if (!value || /\s/.test(value) || /^[A-Za-z]$/.test(value) || AMBIGUOUS_CODES.has(value.toUpperCase())) return false;
  if (/^[A-Za-z]+$/.test(value)) return value.length >= 2 && value.length <= 6 && (value.match(/[A-Z]/g)?.length ?? 0) >= 2;
  return true;
};
// 常見卡名後綴與非系列英數詞：絕不誤拆成系列代碼。
const CARD_NAME_SUFFIXES = new Set([
  'EX', 'GX', 'V', 'VMAX', 'VSTAR', 'VUNION', 'LV', 'LVX', 'SP', 'TAG', 'MEGA',
  'BREAK', 'LEGEND', 'PRIME', 'STAR', 'DELTA', 'PRISM', 'ACE', 'NONE', 'THE', 'AND', 'FOR', 'OF'
]);
// 泛用商品包裝詞：不作為獨立系列名比對，避免「補充包 皮卡丘」誤拆。
const GENERIC_SERIES_WORDS = new Set([
  '補充包', '擴充包', '強化擴充包', '高級擴充包', '特別補充包', '起始牌組', '預組牌組', '牌組', '特典', '推廣卡', '系列', '基礎系列',
  '拡張パック', '強化拡張パック', 'ハイクラスパック', 'コンセプトパック', 'スターターセット', 'デッキ', 'プロモ',
  'booster', 'boosterpack', 'starterdeck', 'deck', 'promo', 'collection', 'series', 'set', 'special', 'edition'
]);

// 少數跨語系官方命名不含數字周年字樣的系列慣用別名（資料驅動、不寫死單卡）。
const ANNIVERSARY_EXTRA_TERMS = {
  25: ['cel25', 'quarter century'],
  30: ['30th celebration', 'me55']
};

// UA / WS 參戰作品跨語系別名群組（讓「咒術迴戰 五條悟」「獵人 奇犽」「鬼滅 煉獄」「芙莉蓮 SP」能以作品系列×卡片特徵交集命中）。
const FRANCHISE_SERIES_GROUPS = [
  ['咒術迴戰', '咒術', '呪術廻戦', 'JJK'],
  ['獵人', 'HUNTER×HUNTER', 'HUNTERxHUNTER', 'HTR'],
  ['鬼滅之刃', '鬼滅', '鬼滅の刃', 'KMY'],
  ['刀劍神域', 'SAO', 'ソードアート・オンライン', 'ソードアートオンライン'],
  ['死神', 'BLEACH', 'BLC'],
  ['魯路修', '反叛的魯路修', 'Code Geass', 'コードギアス', 'CGH'],
  ['我的英雄學院', '我英', '僕のヒーローアカデミア', 'MHA'],
  ['賽馬娘', 'ウマ娘', 'UMA'],
  ['芙莉蓮', '葬送的芙莉蓮', '葬送のフリーレン', 'SFN'],
  ['間諜家家酒', 'SPY×FAMILY', 'SPY x FAMILY', 'SPY'],
  ['我推的孩子', '我推', '推しの子', 'OSK', 'OSH'],
  ['孤獨搖滾', '孤獨搖滾！', 'ぼっち・ざ・ろっく', 'ぼっち・ざ・ろっく！', 'BOCCHI THE ROCK', 'BTR'],
  ['防風少年', 'WIND BREAKER', 'WBK'],
  ['轉生史萊姆', '史萊姆', '關於我轉生變成史萊姆這檔事', '転生したらスライムだった件', 'TSK'],
  ['進擊的巨人', '進撃の巨人', 'Attack on Titan', 'AOT'],
  ['超時空輝夜姬', '超時空輝夜姬！', '超時空輝夜姫', '超かぐや姫', '超かぐや姫！', 'Cosmic Princess Kaguya', 'CPK'],
  ['藍色監獄', 'ブルーロック', 'BLK']
];

const GAME_CONTEXT_ALIASES = {
  unionarena: 'union-arena',
  ygo: 'yugioh',
  dbfw: 'dragonball-fw',
  dragonball: 'dragonball-fw'
};
function normalizeGameContext(game) {
  const key = String(game ?? '').trim().toLowerCase();
  if (!key || key === 'all') return null;
  return GAME_CONTEXT_ALIASES[key] || key;
}

// 社群高頻視覺／語意稀有度俗稱展開（僅獨立詞比對，絕不切入一般卡名如「金色」「平行世界」）。
const SEMANTIC_RARITY_GROUPS = {
  gold: {
    default: ['UR']
  },
  altArt: {
    pokemon: ['SAR', 'AR', 'SA', 'CSR', 'CHR'],
    onepiece: ['SEC', 'SR', 'SP', 'L'],
    'union-arena': ['SR★★★', 'SR★★', 'SR★', 'R★★', 'R★', 'U★'],
    'weiss-schwarz': ['SSP', 'SP', 'SEC', 'OFR', 'RRR'],
    default: ['SAR', 'AR', 'SA', 'CSR', 'CHR', 'SEC', 'SR', 'SP', 'L', 'SSP', 'OFR', 'RRR', 'SR★★★', 'SR★★', 'SR★', 'R★★', 'R★', 'U★']
  },
  signed: {
    'weiss-schwarz': ['SSP', 'SP', 'SEC'],
    'union-arena': ['SR★★★', 'SR★★', 'SR★', 'R★★', 'R★'],
    default: ['SSP', 'SP', 'SR★★★', 'SR★★', 'SR★']
  },
  manga: {
    default: ['SEC', 'SR', 'SP']
  },
  shiny: {
    default: ['SSR', 'S']
  },
  ygoUltra: {
    default: ['UR']
  },
  ygoSecret: {
    default: ['SER']
  },
  ygoQuarterCentury: {
    default: ['QCSER']
  }
};
const SEMANTIC_RARITY_TOKEN_TO_GROUP = new Map([
  ['金卡', 'gold'],
  ['異圖', 'altArt'], ['平行', 'altArt'], ['特圖', 'altArt'], ['par', 'altArt'],
  ['簽卡', 'signed'], ['簽名', 'signed'], ['金簽', 'signed'],
  ['漫畫', 'manga'], ['漫畫卡', 'manga'], ['漫畫背景', 'manga'],
  ['色違', 'shiny'], ['閃卡', 'shiny'],
  ['金亮', 'ygoUltra'],
  ['半鑽', 'ygoSecret'],
  ['25鑽', 'ygoQuarterCentury'], ['qcser', 'ygoQuarterCentury']
]);

function expandSemanticRarityGroup(groupKey, game = null) {
  const group = SEMANTIC_RARITY_GROUPS[groupKey];
  if (!group) return [];
  const normGame = normalizeGameContext(game);
  return [...(normGame && group[normGame] ? group[normGame] : group.default)];
}

const MAX_SERIES_IDS = 50;

// 代碼 → 它在資料裡可能出現的小寫拼法（代碼本身＋所有遊戲的別名），給資料庫與 printing 比對。
const spellings = new Map(), aliasPhrases = [], codePhrases = [], aliasPairs = [];
const addSpelling = (code, value) => { const key = String(value).toLowerCase(); (spellings.get(code) || spellings.set(code, new Set([code.toLowerCase()])).get(code)).add(key) };
for (const system of Object.values(RARITY_RANKINGS.systems || {})) {
  for (const code of system.canonicalCodes || []) {
    addSpelling(code, code);
    if (/\s/.test(code)) codePhrases.push([code, code]);
  }
  for (const [code, aliases] of Object.entries(system.aliases || {})) {
    for (const alias of aliases) {
      addSpelling(code, alias);
      aliasPairs.push([code, alias]);
      if (/^[A-Za-z]+(?: [A-Za-z]+)+$/.test(alias)) aliasPhrases.push([alias, code]);
    }
  }
}
// 別名本身在另一個遊戲是正式代碼（Ultra Rare：寶可夢別名、遊戲王代碼）：代碼的拼法也收進這個別名所屬的代碼。
for (const [code, alias] of aliasPairs) if (spellings.has(alias)) addSpelling(alias, code);
// 語意展開出的社群代碼（SER / QCSER / SA）補齊對應資料庫稀有度拼法，確保 SQL 與 printing 比對真的能命中。
for (const [code, extras] of [
  ['SER', ['ser', 'secret rare']],
  ['QCSER', ['qcser', 'qcsr', 'quarter century secret rare', 'quarter century rare']],
  ['SA', ['sa', 'special art']]
]) {
  for (const extra of extras) addSpelling(code, extra);
}
// 同一個詞是正式代碼時，詞組對應到它自己（排在別名之後，覆蓋別名的對應）。
const phraseRules = [...new Map([...aliasPhrases, ...codePhrases].map(([phrase, code]) => [phrase.toLowerCase(), [phrase, code]])).values()]
  .sort((a, b) => b[0].length - a[0].length)
  .map(([phrase, code]) => [new RegExp(`(?<![A-Za-z0-9])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![A-Za-z0-9])`, 'i'), code]);
const CODE_WORDS = new Set([...spellings.keys()].filter(code => CODE_WORD.test(code) && !AMBIGUOUS_CODES.has(code)));
// 小寫單詞（含 ★/+/!/大小寫混合/中日文代碼與單詞別名）→ 正式代碼；正式代碼優先於別名。
const TOKEN_TO_CODE = new Map();
for (const [code, alias] of aliasPairs) {
  if (isRarityToken(alias)) TOKEN_TO_CODE.set(alias.toLowerCase(), code);
}
for (const code of spellings.keys()) {
  if (isRarityToken(code)) TOKEN_TO_CODE.set(code.toLowerCase(), code);
}
// 黏連在非 ASCII 卡名後的稀有度尾綴（由長到短比對，讓 SR★★★／PcSR★／SR★／R★／SEC+／SP卡／極P 都能正確切開，
// 同時排除單純漢字稀有度「極／秘／頂」以免誤切「究極龍」「神秘」等卡名）。
const GLUED_RARITY_TOKENS = [...TOKEN_TO_CODE.keys()]
  .filter(token => /^[a-z]/.test(token) || /^[極頂]p$/i.test(token))
  .sort((a, b) => b.length - a.length);
const GLUED_RARITY_ALTS = GLUED_RARITY_TOKENS.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
export const GLUED_RARITY_SUFFIX_RE = GLUED_RARITY_ALTS
  ? new RegExp(`([^\\x00-\\x7F])(${GLUED_RARITY_ALTS})(?=\\s|$)`, 'gi')
  : null;
export const GLUED_RARITY_TOKEN_RE = GLUED_RARITY_ALTS
  ? new RegExp(`^([^\\x00-\\x7F]+?)(${GLUED_RARITY_ALTS})$`, 'i')
  : null;

// 與資料庫 tcg_search_fold 同一個折疊（小寫、NFKC、去空白／中點／連字號等），伺服器的 normalizeSearch 也是這個規則。
export const foldSearch = value => String(value ?? '').toLocaleLowerCase().normalize('NFKC').replace(/[\s・·._:：'’"\-<>\[\]​-‍⁠﻿]/g, '');

// 去掉萬用字元與 PostgREST 語法字元的查詢詞（「皮卡丘,」也找得到皮卡丘）；名稱本身有這些符號時另外比對原樣，見 searchQueryTerms。
export const postgrestLike = value => String(value ?? '').replace(/[\\%_*(),.]/g, '').trim();
// SQL LIKE 字面跳脫：送進 RPC 的樣式保留名稱裡的 % 與 _。
export const escapeLike = value => String(value ?? '').replace(/[\\%_]/g, '\\$&');
// PostgREST 篩選字串的樣式：語法字元不能照寫，換成 LIKE 的單字元萬用字 `_`。
export const postgrestPattern = value => `*${String(value ?? '').replace(/[\\%_*(),.]/g, '_')}*`;

// 中文數字（1–99）與阿拉伯數字互轉。
const CN_DIGITS = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_CHARS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
export function chineseNumber(text) {
  const t = String(text ?? '').trim();
  if (/^\d+$/.test(t)) return Number(t);
  const m = t.match(/^([一二三四五六七八九])?(十)?([一二三四五六七八九])?$/);
  if (!m || (!m[2] && (!m[1] || m[3]))) return null;
  return m[2] ? (m[1] ? CN_DIGITS[m[1]] : 1) * 10 + (m[3] ? CN_DIGITS[m[3]] : 0) : CN_DIGITS[m[1]];
}
export function toChineseNumber(n) {
  const num = Number(n);
  if (!Number.isInteger(num) || num < 1 || num > 99) return null;
  if (num < 10) return CN_CHARS[num];
  const tens = Math.floor(num / 10), ones = num % 10;
  return `${tens === 1 ? '' : CN_CHARS[tens]}十${ones ? CN_CHARS[ones] : ''}`;
}
export function ordinalEn(n) {
  const num = Number(n);
  if (!Number.isInteger(num) || num < 1) return '';
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  const suffix = num % 10 === 1 ? 'st' : num % 10 === 2 ? 'nd' : num % 10 === 3 ? 'rd' : 'th';
  return `${num}${suffix}`;
}

function buildAnniversaryFeature(n) {
  if (!Number.isInteger(n) || n < 1 || n > 99) return null;
  const ord = ordinalEn(n), cn = toChineseNumber(n);
  const terms = [ord, `${n}周年`, `${n}週年`, ...(cn ? [`${cn}周年`, `${cn}週年`] : []), ...(ANNIVERSARY_EXTRA_TERMS[n] || [])];
  return { kind: 'anniversary', number: n, label: ord, terms: [...new Set(terms)] };
}

// 整串皆為周年表達式（30th、30周年、30周年記念、三十週年、30th Anniversary、30th Celebration）。
const STANDALONE_ANNIVERSARY_RE = /^(\d{1,2}|[一二三四五六七八九十]{1,3})\s*(?:(?:st|nd|rd|th)(?:\s*(?:anniversary|celebration|アニバーサリー))?|(?:周年|週年)(?:記念|紀念)?|\s*anniversary)$/i;
export function parseAnniversaryToken(term) {
  const normalized = String(term ?? '').normalize('NFKC').trim();
  if (!normalized) return null;
  const m = normalized.match(STANDALONE_ANNIVERSARY_RE);
  if (!m) return null;
  const n = chineseNumber(m[1]);
  if (!n || n < 1 || n > 99) return null;
  // 1st/2nd/3rd 沒有搭配 anniversary/celebration/周年 時不單獨視為周年（避免 1st edition）。
  if (/^\d{1,2}(?:st|nd|rd)$/i.test(normalized)) return null;
  return buildAnniversaryFeature(n);
}

// 單搜周年詞時展開同義詞（不含原詞本身），供 server.mjs searchQueryTerms 與單搜系列共用。
export function anniversaryTerms(term) {
  const feature = parseAnniversaryToken(term);
  if (!feature) return [];
  const original = String(term ?? '').trim().toLowerCase();
  return feature.terms.filter(v => v.toLowerCase() !== original);
}

// 複合查詢內的周年片段：允許無空白黏在卡名前後（30th皮卡丘、皮卡丘30th、30周年記念ピカチュウ、30thPikachu、三十周年皮卡丘）。
// 規則：
// - 不前接數字（避免 2030th 誤切 30th）
// - 英文序數若沒帶 anniversary/celebration，僅收 >= 5 的 Nth（如 10th/15th/20th/25th/30th），且後不接小寫英文字母（避免 30the，但允許 30thPikachu）
// - 1st/2nd/3rd 必須搭配 anniversary / celebration / アニバーサリー
// - 中文「周年／週年（記念／紀念）」1–99 皆收
const EMBEDDED_ANNIVERSARY_RE = /(?<!\d)(?:(\d{1,2})\s*(?:(?:st|nd|rd|th)\s*(?:anniversary|celebration|アニバーサリー)|th|\s+anniversary(?![a-z]))|(\d{1,2}|[一二三四五六七八九十]{1,3})\s*(?:周年|週年)(?:記念|紀念)?)/i;

function extractAnniversary(text) {
  const m = EMBEDDED_ANNIVERSARY_RE.exec(text);
  if (!m) return null;
  const rawNum = m[1] ?? m[2];
  const n = chineseNumber(rawNum);
  if (!n || n < 1 || n > 99) return null;
  const before = text.slice(0, m.index), after = text.slice(m.index + m[0].length);
  // 純英文 Nth（不含 anniversary/celebration/周年）僅收 >= 5，並排除 30the/30ths 等 1–2 字母小寫續字（但允許 30thPikachu / 30thpikachu）。
  if (m[1] && /^\d{1,2}\s*th$/i.test(m[0])) {
    if (n < 5) return null;
    if (/^[a-z]{1,2}(?=\s|$)/.test(after)) return null;
    // 20TH-JPC00 是印製卡號，不是周年。
    if (/^-[a-z]{0,4}\d/i.test(after)) return null;
  }
  // 若前面直接黏著中文字數字（如「一百三十周年」），跳過。
  if (m.index > 0 && /[一二三四五六七八九十百千]/.test(text[m.index - 1]) && /^[一二三四五六七八九十]/.test(rawNum)) return null;
  const rest = `${before} ${after}`.replace(/\s+/g, ' ').trim();
  if (!rest) return null;
  const feature = buildAnniversaryFeature(n);
  return feature ? { feature, rest, matched: m[0].trim() } : null;
}

// 卡號格式檢查（與 server.mjs cardNumberTerms 同一條件：SV6a 090、SV6a-090、SV8a 217/187、217/187、OP-17-118、BETB EN060）。
const CARD_NUMBER_HEAD_RE = /^(?:[a-z]{1,5}\d{0,3}[a-z]?|\d{2,4}[a-z]{1,5}|\d{2,4}|(?=[a-z0-9]{2,8}$)(?=.*\d)[a-z0-9]+)$/i;
const CARD_NUMBER_REGION_RE = /^(?:frp|(?:jp|en|kr|ko|de|fr|it|sp|pt|ae|ch|as|eu|na)[a-z]{0,3})\d{1,4}[a-z]{0,4}(?:\/\d{1,4})?$/i;
const CARD_NUMBER_ALPHA_REGION_RE = /^en[a-z]{3}$/i;
const CARD_NUMBER_SHORT_SUFFIX_RE = /^[a-z]{1,3}\d{1,4}[a-z]{0,4}$/i;
const COMPACT_SERIES_ONLY_CODES = new Set(['YSD6', 'MP01']);

export function isCardNumberQuery(term, { plainOnly = false } = {}) {
  if (Array.isArray(term)) return false;
  const text = String(term ?? '').normalize('NFKC').trim();
  if (/^\d{1,4}\/\d{1,4}$/.test(text)) return true;
  // Weiss numbers such as AOT/S35-E101 and UNION ARENA's UA28BT/KJ8-1-001 have a slash in their series portion.
  if (!plainOnly && /^[a-z0-9]{2,8}\/[a-z0-9]{1,8}(?:-\d)?[-\s]+(?:[a-z]{1,3})?\d{1,4}[a-z]{0,4}(?:\/\d{1,4})?$/i.test(text)) return true;
  const tokens = text.split(/[\s\-‐-―]+/).filter(Boolean);
  if (tokens.length >= 2 && tokens.length <= 3) {
    const head = tokens.slice(0, -1).join(''), rawLast = tokens.at(-1) || '';
    const last = rawLast.replace(/\/\d{1,4}$/, '');
    if (tokens.slice(0, -1).every(t => /^[a-z0-9]+$/i.test(t))
      && (plainOnly ? /^[a-z]{1,5}\d{0,3}[a-z]?$/i.test(head) && /^[a-z]{0,3}\d{1,4}$/i.test(last)
        : CARD_NUMBER_HEAD_RE.test(head) && (/^[a-z]{0,4}\d{1,4}[a-z]{0,4}$/i.test(last) || CARD_NUMBER_REGION_RE.test(rawLast) || CARD_NUMBER_ALPHA_REGION_RE.test(rawLast)))) return true;
  }

  // Compact input is common when a printed code like IGAS-JP000 is typed without its hyphen.
  // Keep set-only values such as YSD6 and MP01 on their existing series path.
  // Spaced input stops here: "OP05 Nami" is a series code plus a name, not OP05NAMI.
  if (plainOnly || /\s/.test(text)) return false;
  const compact = text.replace(/[\s\-‐-―]/g, '').toUpperCase();
  if (/^\d{6}$/.test(compact)) return true; // legacy numeric IDs such as 301-051
  if (COMPACT_SERIES_ONLY_CODES.has(compact)) return false;
  if (/^[A-Z]{1,5}\d{1,4}$/.test(compact)) return true; // legacy codes such as LB-01
  if (/^[A-Z0-9]{2,8}\/[A-Z0-9]{1,8}[A-Z]{1,3}\d{1,5}[A-Z]{0,4}$/.test(compact)) return true;
  for (let split = 1; split < compact.length; split++) {
    const head = compact.slice(0, split), tail = compact.slice(split);
    if (CARD_NUMBER_HEAD_RE.test(head) && (CARD_NUMBER_REGION_RE.test(tail) || CARD_NUMBER_ALPHA_REGION_RE.test(tail) || CARD_NUMBER_SHORT_SUFFIX_RE.test(tail))) return true;
  }
  return false;
}

// 版本表印製卡號（只查第二庫）：search_printings_by_number 用正規化鍵找候選列，cardNumberPrintingMatches 再做完整核對。
export const PRINTING_NUMBER_TIMEOUT_MS = 1500;
// Same key as tcg_printings_local_card_number_norm_idx (supabase/ip2): first word, letters, digits and "/" only.
const cardNumberKey = value => String(value).normalize('NFKC').toLowerCase().replace(/[^a-z0-9/]+/g, '');
// "★" marks a parallel artwork under the same number (UNION ARENA); typing the number finds both.
const printedForm = value => String(value ?? '').normalize('NFKC').trim().toUpperCase().replace(/[‐-―−]/g, '-').replace(/★+/g, '');
// What may follow a number: a rarity (the ranking table's, or one only the JP database prints) or an artwork id.
const JP_PRINTED_RARITIES = new Set(['QCSE', 'QCUR', 'PSE', '20SE', 'EXSE', 'SE', 'UL', 'HR', 'GR', 'PG', 'KC', 'NR', 'NP', 'M', 'P']);
const isNumberSuffix = token => /^\d{1,3}$/.test(token) || JP_PRINTED_RARITIES.has(token.toUpperCase()) || TOKEN_TO_CODE.has(token.toLowerCase());

// The ways to read a query as "<printed number> [rarity] [artwork id]".
function numberReadings(term) {
  if (Array.isArray(term)) return [];
  const tokens = String(term ?? '').normalize('NFKC').trim().split(/\s+/).filter(Boolean);
  const readings = [];
  for (let size = tokens.length; size >= 1 && tokens.length - size <= 2; size--) {
    const base = tokens.slice(0, size).join(' ');
    if (isCardNumberQuery(base) && tokens.slice(size).every(isNumberSuffix)) readings.push(base);
  }
  return readings;
}

// Keys to look up; empty when the query is not a card number. Every word prefix is a candidate ("PW 1" is stored under "pw").
export function cardNumberKeys(term) {
  if (!numberReadings(term).length) return [];
  const tokens = String(term).normalize('NFKC').trim().split(/\s+/);
  return [...new Set(tokens.map((_, index) => cardNumberKey(tokens.slice(0, index + 1).join(''))))].filter(Boolean);
}

export function cardNumberPrintingMatches(localCardNumber, term) {
  const stored = printedForm(localCardNumber), typed = printedForm(term);
  if (!stored || !typed) return false;
  // A typed hyphen fixes where the number splits (B-138 is not B1-38); without one, separators are ignored.
  const same = (printed, query) => query.includes('-') ? printed === query : cardNumberKey(printed) === cardNumberKey(query);
  if (same(stored, typed)) return true;
  // ygoJpRows appends " <rarity>" or " <rarity> <ciid>" when two artworks share a printed number ("PW 1" keeps its space: no hyphen).
  const base = stored.split(/\s+/)[0];
  return (base === stored || base.includes('-')) && numberReadings(typed).some(query => same(base, query));
}

// 拆出系列核心名（剝除常見商品包裝前綴與括號，供文字系列名比對）。
const PACKAGING_PREFIX_RE = /^(?:強化擴充包|高級擴充包|擴充包|補充包|特別補充包|起始牌組|預組牌組|試玩牌組|強化拡張パック|拡張パック|ハイクラスパック|コンセプトパック|プレミアムデッキセット|スターターセット|ポケットモンスターカードゲーム|寶可夢卡牌|ポケモンカード|pokemon\s*card|booster\s*pack|expansion\s*pack)[\s「『【(（・:：｜|]*/i;
function extractCoreSeriesNames(series) {
  const rawNames = [series?.nameZh, series?.nameJa, series?.nameEn, series?.nameKo, ...(series?.aliases || [])];
  const cores = new Set();
  for (const raw of rawNames) {
    let text = String(raw ?? '').normalize('NFKC').trim();
    if (!text) continue;
    // 剝除層層包裝前綴，如「コンセプトパック「ポケットモンスターカードゲーム 拡張パック 20th Anniversary」」
    for (let i = 0; i < 4; i++) {
      const next = text.replace(PACKAGING_PREFIX_RE, '').replace(/^[「『【(（]+|[」』】)）]+$/g, '').trim();
      if (next === text) break;
      text = next;
    }
    const folded = foldSearch(text);
    if (folded.length >= 3 && !GENERIC_SERIES_WORDS.has(folded) && !/^\d+$/.test(folded)) {
      cores.add(text);
      // 像「閃色寶藏 ex」也收去掉尾綴 ex 的簡稱「閃色寶藏」
      const noEx = text.replace(/\s*ex$/i, '').trim();
      const noExFold = foldSearch(noEx);
      if (noEx !== text && noExFold.length >= 3 && !GENERIC_SERIES_WORDS.has(noExFold)) cores.add(noEx);
    }
  }
  return [...cores];
}

// 從 catalog.series 建立記憶體索引（建一次、供同份 catalog 快取重用）。
export function buildSeriesIndex(seriesList = []) {
  const entries = [], byCode = new Map(), byNumber = new Map(), byCoreName = new Map();
  const pushMap = (map, key, entry) => {
    if (!key) return;
    const list = map.get(key) || [];
    if (!list.includes(entry)) list.push(entry);
    map.set(key, list);
  };
  const sorted = [...(seriesList || [])].filter(s => s && s.id).sort((a, b) =>
    String(b.releaseDate || '').localeCompare(String(a.releaseDate || '')) || String(a.id).localeCompare(String(b.id))
  );
  for (const s of sorted) {
    const code = String(s.officialCode || '').trim();
    const codeFold = foldSearch(code);
    const texts = [code, s.nameZh, s.nameJa, s.nameEn, s.nameKo, ...(s.aliases || [])].filter(Boolean).map(v => String(v).normalize('NFKC').trim());
    const foldedTexts = [...new Set(texts.map(foldSearch).filter(Boolean))];
    const coreNames = extractCoreSeriesNames(s);
    const entry = {
      id: String(s.id),
      game: s.game || null,
      region: s.region ? String(s.region).toUpperCase() : null,
      releaseDate: s.releaseDate || '',
      officialCode: code,
      codeFold,
      texts,
      foldedTexts,
      coreNames
    };
    entries.push(entry);

    // 系列代碼索引（排除單字元、純 1–2 位數字、稀有度代碼、卡名後綴、版本詞）
    const registerCode = candidate => {
      const clean = String(candidate || '').normalize('NFKC').trim();
      const upper = clean.toUpperCase();
      const folded = foldSearch(clean);
      if (folded.length < 2 || folded.length > 10) return;
      if (/^\d{1,2}$/.test(folded)) return;
      if (CODE_WORDS.has(upper) || CARD_NAME_SUFFIXES.has(upper) || VERSION_WORDS.has(upper) || VERSION_WORDS.has(clean)) return;
      if (!/^[a-z0-9-]+$/i.test(clean)) return;
      pushMap(byCode, folded, entry);
    };
    if (code) registerCode(code);
    for (const alias of s.aliases || []) {
      if (/^[A-Za-z][A-Za-z0-9-]{1,9}$/.test(String(alias || '').trim())) registerCode(alias);
    }

    // 3 位數系列號（如 151：nameEn="151"、nameJa="ポケモンカード151"、nameZh="寶可夢卡牌151"），排除年份與周年數。
    for (const text of texts) {
      for (const m of text.matchAll(/(?:^|[^\dA-Za-z])([1-9]\d{2})(?![\dA-Za-z]|年|周年|週年)/g)) {
        const num = m[1];
        pushMap(byNumber, num, entry);
      }
    }

    // 核心系列名稱索引
    for (const core of coreNames) {
      const key = foldSearch(core);
      if (key.length >= 3 && !GENERIC_SERIES_WORDS.has(key)) pushMap(byCoreName, key, entry);
    }

    // UA / WS 等參戰作品跨語別名索引：只要系列文字命中某部作品的任一語系名或縮寫，就把該作品所有跨語別名綁定到該系列。
    for (const group of FRANCHISE_SERIES_GROUPS) {
      const matchedGroup = group.some(term => {
        if (/^[A-Za-z]{2,4}$/.test(term)) {
          const re = new RegExp(`(?<![A-Za-z0-9])${term}(?![A-Za-z0-9])`, 'i');
          return entry.texts.some(t => re.test(t));
        }
        const foldedTerm = foldSearch(term);
        return foldedTerm.length >= 2 && entry.foldedTexts.some(t => t.includes(foldedTerm));
      });
      if (!matchedGroup) continue;
      for (const alias of group) {
        const key = foldSearch(alias);
        if (key.length >= 2 && !GENERIC_SERIES_WORDS.has(key)) {
          pushMap(byCoreName, key, entry);
          if (!entry.coreNames.includes(alias)) entry.coreNames.push(alias);
        }
      }
    }
  }
  // 供無空白前/後綴最長匹配用（依長度由長到短）
  const longCoreNames = [...byCoreName.entries()]
    .filter(([key]) => (/[^\x00-\x7F]/.test(key) ? key.length >= 4 : key.length >= 6))
    .sort((a, b) => b[0].length - a[0].length);
  return { entries, byCode, byNumber, byCoreName, longCoreNames };
}

function seriesMatchesTerm(entry, term) {
  const foldedTerm = foldSearch(term);
  if (!foldedTerm) return false;
  // 若詞以數字開頭（30th、30周年、25th），確認不會誤命中較長數字尾碼（例如 10th 不中 110th）。
  if (/^\d/.test(foldedTerm)) {
    const escaped = foldedTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<!\\d)${escaped}`, 'i');
    return entry.foldedTexts.some(t => re.test(t));
  }
  return entry.foldedTexts.some(t => t.includes(foldedTerm));
}

// 依拆出的系列特徵在 seriesIndex 中找出符合的 seriesId 清單（跨地區與指定地區各保留一份）。
export function matchSeriesIndex(feature, seriesIndex, { region = 'ALL' } = {}) {
  if (!feature || !seriesIndex?.entries?.length) return { ids: [], allIds: [], matched: [] };
  let candidates = [];
  if (feature.kind === 'code') {
    candidates = seriesIndex.byCode.get(foldSearch(feature.code || feature.label)) || [];
  } else if (feature.kind === 'number') {
    candidates = seriesIndex.byNumber.get(String(feature.label || '')) || [];
  } else if (feature.kind === 'name') {
    const key = foldSearch(feature.label || '');
    const exact = seriesIndex.byCoreName.get(key) || [];
    candidates = exact.length ? exact : seriesIndex.entries.filter(entry => entry.foldedTexts.some(t => t.includes(key)));
  } else if (feature.kind === 'anniversary') {
    candidates = seriesIndex.entries.filter(entry => (feature.terms || []).some(term => seriesMatchesTerm(entry, term)));
  }
  const unique = [];
  const seen = new Set();
  for (const entry of candidates) {
    if (seen.has(entry.id)) continue;
    seen.add(entry.id);
    unique.push(entry);
  }
  const allIds = unique.slice(0, MAX_SERIES_IDS).map(e => e.id);
  const reg = String(region || 'ALL').toUpperCase();
  const scoped = reg !== 'ALL' ? unique.filter(e => !e.region || e.region === reg) : unique;
  const matched = scoped.slice(0, MAX_SERIES_IDS);
  const ids = matched.map(e => e.id);
  return { ids, allIds, matched };
}

// 針對已去稀有度與版本詞的剩餘字串，嘗試對照 catalog.series 拆出系列代碼／3位數系列號／核心系列名。
function extractCatalogSeries(name, seriesIndex) {
  if (!name || !seriesIndex?.entries?.length) return null;
  const tokens = name.split(/\s+/).filter(Boolean);
  // 拆系列只認原本的卡號寫法（SV6a 090）；版本表放寬的那些會把 "Budew M2a" 也當成卡號。
  // 例外是「印製卡號＋稀有度」（RC04-JP001 UL）：UL 剛好也是系列代號。
  // shortcut: 數字開頭的代號用空格打（5DS3 EN024）照原本拆系列、查不到版本表，有人回報再放寬。
  if (isCardNumberQuery(name, { plainOnly: true }) || (!seriesIndex.byCode.has(foldSearch(tokens[0])) && numberReadings(name).includes(tokens[0]))) return null;
  // 很多英文卡名剛好是代號（MEW 是 151 彈）：另有字母加數字的代號時，那個才是系列。
  const hasDigitCode = tokens.some(token => /\d/.test(token) && /[a-z]/i.test(token) && seriesIndex.byCode.has(foldSearch(token)));

  // 1) 多詞查詢：檢查任一獨立 token 是否為系列代碼或 3 位數系列號（如「M6a 皮卡丘」「皮卡丘 SV2a」「151 皮卡丘」）
  if (tokens.length >= 2) {
    // 優先檢查頭尾 token
    const positions = [0, tokens.length - 1, ...Array.from({ length: Math.max(0, tokens.length - 2) }, (_, i) => i + 1)];
    for (const idx of positions) {
      const token = tokens[idx];
      const rest = tokens.filter((_, i) => i !== idx).join(' ').trim();
      if (!rest) continue;
      if (/^[1-9]\d{2}$/.test(token) && seriesIndex.byNumber.has(token)) {
        return { feature: { kind: 'number', label: token, terms: [token] }, name: rest };
      }
      const codeKey = foldSearch(token);
      if (seriesIndex.byCode.has(codeKey) && (/\d/.test(token) || !hasDigitCode)) {
        const canonicalCode = seriesIndex.byCode.get(codeKey)[0]?.officialCode || token;
        return { feature: { kind: 'code', code: canonicalCode, label: canonicalCode, terms: [...new Set([canonicalCode, token])] }, name: rest };
      }
    }
    // 2) 多詞查詢：前綴或後綴 1–3 個 token 精準符合核心系列名（如「閃色寶藏 夢幻」「新時代的主角 魯夫」）
    const maxSpan = Math.min(3, tokens.length - 1);
    for (let span = maxSpan; span >= 1; span--) {
      const head = tokens.slice(0, span).join(' '), headRest = tokens.slice(span).join(' ').trim();
      const headKey = foldSearch(head);
      if (headRest && seriesIndex.byCoreName.has(headKey)) {
        return { feature: { kind: 'name', label: head, terms: [head] }, name: headRest };
      }
      const tail = tokens.slice(tokens.length - span).join(' '), tailRest = tokens.slice(0, tokens.length - span).join(' ').trim();
      const tailKey = foldSearch(tail);
      if (tailRest && seriesIndex.byCoreName.has(tailKey)) {
        return { feature: { kind: 'name', label: tail, terms: [tail] }, name: tailRest };
      }
    }
    return null;
  }

  // 3) 無空白單詞查詢：中英數邊界切分（M6a皮卡丘、S8a-G皮卡丘、SV2a超夢、OP05魯夫、151皮卡丘、皮卡丘151、閃色寶藏夢幻）
  const single = tokens[0];
  // 3a) 前綴／後綴 3 位數系列號（151皮卡丘、皮卡丘151）
  const numLead = single.match(/^([1-9]\d{2})([^\x00-\x7F].+)$/);
  if (numLead && seriesIndex.byNumber.has(numLead[1])) {
    return { feature: { kind: 'number', label: numLead[1], terms: [numLead[1]] }, name: numLead[2].trim() };
  }
  const numTrail = single.match(/^([^\x00-\x7F].+?)([1-9]\d{2})$/);
  if (numTrail && seriesIndex.byNumber.has(numTrail[2])) {
    return { feature: { kind: 'number', label: numTrail[2], terms: [numTrail[2]] }, name: numTrail[1].trim() };
  }
  // 3b) 前綴／後綴系列代碼（無空白時要求代碼含數字或長度 ≥ 3，避免誤切兩字母詞與卡名後綴）
  const codeLead = single.match(/^([A-Za-z][A-Za-z0-9-]{1,9})([^\x00-\x7F].+)$/);
  if (codeLead) {
    const rawCode = codeLead[1], codeKey = foldSearch(rawCode);
    if ((/\d/.test(rawCode) || codeKey.length >= 3) && seriesIndex.byCode.has(codeKey)) {
      const canonicalCode = seriesIndex.byCode.get(codeKey)[0]?.officialCode || rawCode;
      return { feature: { kind: 'code', code: canonicalCode, label: canonicalCode, terms: [...new Set([canonicalCode, rawCode])] }, name: codeLead[2].trim() };
    }
  }
  const codeTrail = single.match(/^([^\x00-\x7F].+?)([A-Za-z][A-Za-z0-9-]{1,9})$/);
  if (codeTrail) {
    const rawCode = codeTrail[2], codeKey = foldSearch(rawCode);
    if ((/\d/.test(rawCode) || codeKey.length >= 3) && seriesIndex.byCode.has(codeKey)) {
      const canonicalCode = seriesIndex.byCode.get(codeKey)[0]?.officialCode || rawCode;
      return { feature: { kind: 'code', code: canonicalCode, label: canonicalCode, terms: [...new Set([canonicalCode, rawCode])] }, name: codeTrail[1].trim() };
    }
  }
  // 3c) 無空白長系列核心名（前綴或後綴最長匹配，CJK ≥ 4 字 / ASCII ≥ 6 字，且剩餘 ≥ 2 字）
  const singleFold = foldSearch(single);
  if (singleFold.length >= 6) {
    for (const [coreKey, list] of seriesIndex.longCoreNames) {
      if (singleFold.length - coreKey.length < 2) continue;
      if (singleFold.startsWith(coreKey) || singleFold.endsWith(coreKey)) {
        const span = foldedSpan(single, coreKey);
        if (!span) continue;
        const rest = (singleFold.startsWith(coreKey) ? single.slice(single.indexOf(span) + span.length) : single.slice(0, single.lastIndexOf(span))).trim();
        if (foldSearch(rest).length >= 2) {
          const label = list[0]?.coreNames?.find(n => foldSearch(n) === coreKey) || span;
          return { feature: { kind: 'name', label, terms: [...new Set([label, span])] }, name: rest };
        }
      }
    }
  }
  return null;
}

// 系列目錄沒讀完整時，這個查詢會不會因為少認得一個系列而拆法不同（判準跟著 extractCatalogSeries）：
// 已拆出系列（可能少了同名系列）、多個詞、代號或數字黏著中日文、夠長而可能藏著系列名的單詞。短的單一卡名與卡號不受影響。
export function maySplitSeries({ name, series }) {
  if (series) return true;
  const text = String(name ?? '').normalize('NFKC').trim(), folded = foldSearch(text);
  if (isCardNumberQuery(text, { plainOnly: true })) return false;
  return /\s/.test(text) || /[A-Za-z0-9-]{2}[^\x00-\x7F]|[^\x00-\x7F][A-Za-z0-9]{2}/.test(text) || folded.length >= (/[^\x00-\x7F]/.test(folded) ? 6 : 8);
}

// 拆出稀有度（含語意俗稱）與版本詞的純函式（供原始字串與抽離周年後的字串共用）。
function extractRarityAndRegion(text, game = null) {
  const rarities = [];
  const semanticGroups = [];
  // 先拆黏連版本詞（「皮卡丘台版」「台版皮卡丘」「五條悟SR★日版」），再拆黏連稀有度（「阿爾宙斯UR」「ピカチュウSAR」「五條悟SR★」「日向翔陽極P」）；
  // EX、GX、VSTAR 等卡名字尾不在 TOKEN_TO_CODE 內，不受影響。
  let rest = String(text ?? '').normalize('NFKC')
    .replace(GLUED_VERSION_LEAD_RE, '$1$2 ')
    .replace(GLUED_VERSION_TRAIL_RE, '$1 $2');
  if (GLUED_RARITY_SUFFIX_RE) {
    rest = rest.replace(GLUED_RARITY_SUFFIX_RE, (match, before, code) => TOKEN_TO_CODE.has(code.toLowerCase()) ? `${before} ${code}` : match);
  }
  for (const [pattern, code] of phraseRules) if (pattern.test(rest)) { rest = rest.replace(pattern, ' '); rarities.push(code) }
  let region = null;
  const kept = [];
  for (const token of rest.split(/\s+/).filter(Boolean)) {
    const upper = token.toUpperCase();
    const lower = token.toLowerCase();
    const rarityCode = TOKEN_TO_CODE.get(lower);
    const semanticGroup = !rarityCode ? SEMANTIC_RARITY_TOKEN_TO_GROUP.get(lower) : null;
    if (rarityCode) rarities.push(rarityCode);
    else if (semanticGroup) {
      semanticGroups.push(semanticGroup);
      rarities.push(...expandSemanticRarityGroup(semanticGroup, game));
    }
    else if (VERSION_WORDS.has(token) || VERSION_WORDS.has(upper)) region ||= VERSION_WORDS.get(token) || VERSION_WORDS.get(upper);
    else kept.push(token);
  }
  return { name: kept.join(' '), rarities: [...new Set(rarities)], semanticGroups: [...new Set(semanticGroups)], region };
}

// 回傳 {q, name, rarities, region}（以及有需要時附帶 rarityOnly:true 與／或 series:{kind, label, terms, ...}）；
// 沒有拆出任何條件時，原樣當一般查詢（name＝原查詢），與既有契約完全相容。
// 整串只有稀有度代碼（可再加版本詞，例如「SAR」「UR 日版」）時回傳 {name:'', rarities, region, rarityOnly:true}；搜尋端據此回該稀有度的卡（search_cards_by_rarity）。
export function parseSearchQuery(query, options = {}) {
  const q = String(query ?? '').trim(), plain = { q, name: q, rarities: [], region: null };
  if (!q) return plain;

  const seriesIndex = options?.seriesIndex || null;
  const regionFilter = options?.region || 'ALL';
  const explicitGame = normalizeGameContext(options?.game);
  const normalized = q.normalize('NFKC');

  // 1) 先嘗試抽離複合查詢中的周年特徵（例如「30th皮卡丘」「皮卡丘30th台版」「30周年皮卡丘 SAR」）
  let seriesFeature = null;
  let working = normalized;
  const ann = extractAnniversary(normalized);
  if (ann) {
    const afterAnn = extractRarityAndRegion(ann.rest, explicitGame);
    // 只有扣除周年、稀有度、版本詞後仍有非空卡名／卡號時，才視為複合系列＋卡片搜尋；
    // 若剩餘為空（例如單搜「30th 日版」「30th SAR」），退回不拆周年，讓 30th 維持當系列查詢。
    if (afterAnn.name) {
      seriesFeature = ann.feature;
      working = ann.rest;
    }
  }

  // 2) 拆稀有度（含語意俗稱）與版本詞
  let { name, rarities, semanticGroups, region } = extractRarityAndRegion(working, explicitGame);

  // 3) 若尚未拆出周年特徵且有提供 seriesIndex，嘗試依 catalog.series 拆出系列代碼／系列號／核心系列名
  if (!seriesFeature && seriesIndex && name) {
    const catSeries = extractCatalogSeries(name, seriesIndex);
    if (catSeries && catSeries.name) {
      // 拆掉系列後，對剩餘文字再補一次尾部黏連稀有度／版本檢查（例如「M6a皮卡丘SAR」已在步驟 2 拆過，此處處理「皮卡丘台版M6a」等）
      const refined = extractRarityAndRegion(catSeries.name, explicitGame);
      if (refined.name) {
        seriesFeature = catSeries.feature;
        name = refined.name;
        if (refined.rarities.length) rarities = [...new Set([...rarities, ...refined.rarities])];
        if (refined.semanticGroups.length) semanticGroups = [...new Set([...semanticGroups, ...refined.semanticGroups])];
        if (!region && refined.region) region = refined.region;
      }
    }
  }

  // 4) 若有 seriesIndex，把系列特徵解析成實際 series IDs（供 server.mjs 送給資料庫交集）
  if (seriesFeature && seriesIndex) {
    const resolved = matchSeriesIndex(seriesFeature, seriesIndex, { region: regionFilter !== 'ALL' ? regionFilter : (region || 'ALL') });
    seriesFeature = { ...seriesFeature, ids: resolved.ids, allIds: resolved.allIds };
    // 若呼叫端未指定 game，但解析出的系列全部屬於單一遊戲（如 OP05→onepiece、咒術迴戰→union-arena），
    // 重新依該遊戲上下文收斂語意稀有度展開（例如「OP05 五檔 異圖」→ onepiece 異圖清單）。
    if (!explicitGame && semanticGroups.length && resolved.matched?.length) {
      const games = [...new Set(resolved.matched.map(e => normalizeGameContext(e.game)).filter(Boolean))];
      if (games.length === 1) {
        const directCodes = extractRarityAndRegion(working, games[0]).rarities;
        const refinedCodes = seriesFeature ? extractRarityAndRegion(name, games[0]).rarities : [];
        const semanticCodes = semanticGroups.flatMap(g => expandSemanticRarityGroup(g, games[0]));
        rarities = [...new Set([...directCodes, ...refinedCodes, ...semanticCodes])];
      }
    }
  }

  if (!seriesFeature && !rarities.length && (!name || !region)) return plain;
  if (!seriesFeature && !name) return { q, name: '', rarities, region, rarityOnly: true };
  return seriesFeature ? { q, name, rarities, region, series: seriesFeature } : { q, name, rarities, region };
}

// 稀有度代碼陣列 → 小寫拼法陣列（傳給 search_cards_ranked 的 p_rarities；空陣列表示不篩）。
export const rarityMatchValues = codes => [...new Set((codes || []).flatMap(code => [...(spellings.get(code) || [String(code).toLowerCase()])]))];
// printing 的 rarity 或 rarityCode 是否在拼法陣列內（與資料庫端的比對一致）。
export const printingMatchesRarity = (printing, values) => !values.length || [printing?.rarityCode, printing?.rarity].some(v => v && values.includes(String(v).toLowerCase()));

// 資料庫卡名 name 折疊後含有 folded 時，回傳 name 裡對應的原文片段（保留裡面的空白與中點）；沒有則 null。
export function foldedSpan(name, folded) {
  const chars = [...String(name ?? '')], owner = [];
  let text = '';
  chars.forEach((char, index) => { const part = foldSearch(char); for (let i = 0; i < part.length; i++) owner.push(index); text += part });
  const at = folded ? text.indexOf(folded) : -1;
  return at < 0 ? null : chars.slice(owner[at], owner[at + folded.length - 1] + 1).join('');
}

// 搜尋詞等於某個 IP（作品）名稱或別名時回傳它所屬的遊戲，給前端導向該遊戲；只收 status=active 且有範圍的項目（planned 沒有資料）。
const hintIndex = new Map();
for (const system of TAXONOMY.systems || []) {
  if (system.id === 'all' || system.status !== 'active') continue;
  for (const name of [system.nameZh, system.nameOriginal, system.nameEn]) if (foldSearch(name)) hintIndex.set(foldSearch(name), { gameId: system.id, franchiseId: null });
}
for (const system of TAXONOMY.systems || []) {
  for (const franchise of system.franchises || []) {
    if (franchise.status !== 'active' || !franchise.scope?.gameId) continue;
    for (const name of [franchise.nameZh, franchise.nameOriginal, ...(franchise.aliases || [])]) if (foldSearch(name)) hintIndex.set(foldSearch(name), { gameId: franchise.scope.gameId, franchiseId: franchise.id });
  }
}
// ADR 0064：補齊玩家社群高頻縮寫導向（只作空結果導向提示，不改寫資料庫）。
for (const [alias, target] of [
  ['ptcg', { gameId: 'pokemon', franchiseId: 'pokemon' }],
  ['opcg', { gameId: 'onepiece', franchiseId: 'onepiece' }],
  ['海賊王', { gameId: 'onepiece', franchiseId: 'onepiece' }],
  ['海賊', { gameId: 'onepiece', franchiseId: 'onepiece' }],
  ['ygo', { gameId: 'yugioh', franchiseId: 'yugioh' }],
  ['ws', { gameId: 'weiss-schwarz', franchiseId: null }],
  ['ua', { gameId: 'union-arena', franchiseId: null }],
  ['dbfw', { gameId: 'dragonball-fw', franchiseId: 'dragonball' }],
  ['七龍珠', { gameId: 'dragonball-fw', franchiseId: 'dragonball' }]
]) {
  const key = foldSearch(alias);
  if (key && !hintIndex.has(key)) hintIndex.set(key, target);
}
export const gameHintFor = query => hintIndex.get(foldSearch(query)) || null;

// 整句只打作品名（獵人、鬼滅之刃）時改搜該作品的範圍詞：UA 卡名不含作品名，原本只會比對到卡名剛好有這個詞的別遊戲卡。
// 單一英文字（HUNTER、SPY、SAO）和「死神」本身就是常見卡名用字，不改寫。
const FRANCHISE_REWRITE_SKIP = new Set(['死神'].map(foldSearch));
const franchiseQueryIndex = new Map();
for (const system of TAXONOMY.systems || []) {
  for (const franchise of system.franchises || []) {
    const target = franchise.scope?.mode === 'query' ? String(franchise.scope.query || '').trim() : '';
    if (franchise.status !== 'active' || !target) continue;
    for (const name of [franchise.nameZh, franchise.nameOriginal, franchise.nameEn, ...(franchise.aliases || [])]) {
      const key = foldSearch(name);
      if (!key || key === foldSearch(target) || FRANCHISE_REWRITE_SKIP.has(key) || /^[A-Za-z]+$/.test(String(name).trim()) || franchiseQueryIndex.has(key)) continue;
      franchiseQueryIndex.set(key, target);
    }
  }
}
export const franchiseQueryFor = query => franchiseQueryIndex.get(foldSearch(query)) || null;
