// 打錯字時的「你可能要找」：只比對已在記憶體裡的系列目錄、寶可夢種族名與別名表，不查資料庫。server.mjs 與 Worker 共用。
import pokemonNames from '../data/pokemon-ja-en.json' with { type: 'json' };
import yugiohNames from '../data/yugioh-zh-aliases.json' with { type: 'json' };
import { EXTERNAL_QUERY_ALIASES } from './catalog-core.mjs';
import { foldSearch } from './search-query.mjs';

// 繁→簡：查詢和詞表都換成簡體再比，繁簡混打就不算錯字。
// shortcut: 只收目前系列名與別名用到的字；新系列出現沒收的字時，簡體查詢會被當成錯一個字，仍在容許範圍內。
const TRADITIONAL = '並亂亞來們倫偉傑傳儀儺兒內兩凍凱別劇劍勁動匯區厲參叢啞啟喬噴囉國圍園圓團場壓壯壽夢奧媽孫學實審寶對導屬岡島巔巖師庫廣強彌從惡愛慶憤憶戰戲掃擊擔擬敵時晝曉會東條梟極榮槃構槍樂樞樹機檔歐歸殺殼氣決涼淵渦湧漢潤澤瀨為烏無煉熱爭爾獄獅獨獸瑪異當發盤盧盪眾碩祕禮稜種競築紀約紅紋納紐純紙級終組絆結絕給統絲綠維緋緣練總繩繫羅羈義聖聰聲脅脈腦膠與華萊萬葉蒼蓋蓮薩藍藝蘇蘭虛虜號螢術補裝見覺觀訓許訶試詩誅誕語說誼諾謀謎謬證譚護變貓貝貫貴費賀賈賊賓賽贊贏跡躍軍軸輝輪連週進遊運達違遲選邊鄧醫針釣鈍鈴鉗銀鋒鋸鋼錄錘鎖鏈鐮鐵長閃開間陰陸陽隊階隕險隸雙雲電霧靈靜響頂頓頭額顎願風飛飯養馬馮駒駭騎騰驅驕驚髮鬍鬥魚魯鮮鯉鯊鯨鱷鳥鳳鳴鴨鷹麗黃點齒龍龜';
const SIMPLIFIED = '并乱亚来们伦伟杰传仪傩儿内两冻凯别剧剑劲动汇区厉参丛哑启乔喷罗国围园圆团场压壮寿梦奥妈孙学实审宝对导属冈岛巅岩师库广强弥从恶爱庆愤忆战戏扫击担拟敌时昼晓会东条枭极荣盘构枪乐枢树机档欧归杀壳气决凉渊涡涌汉润泽濑为乌无炼热争尔狱狮独兽玛异当发盘卢荡众硕秘礼棱种竞筑纪约红纹纳纽纯纸级终组绊结绝给统丝绿维绯缘练总绳系罗羁义圣聪声胁脉脑胶与华莱万叶苍盖莲萨蓝艺苏兰虚虏号萤术补装见觉观训许诃试诗诛诞语说谊诺谋谜谬证谭护变猫贝贯贵费贺贾贼宾赛赞赢迹跃军轴辉轮连周进游运达违迟选边邓医针钓钝铃钳银锋锯钢录锤锁链镰铁长闪开间阴陆阳队阶陨险隶双云电雾灵静响顶顿头额颚愿风飞饭养马冯驹骇骑腾驱骄惊发胡斗鱼鲁鲜鲤鲨鲸鳄鸟凤鸣鸭鹰丽黄点齿龙龟';
const TO_SIMPLIFIED = new Map([...TRADITIONAL].map((char, index) => [char, [...SIMPLIFIED][index]]));
// 音近、形近的常見錯字（已換成簡體）：同一組互換只算四分之一個錯字。
const LOOKALIKE = new Map(['炼练链烈裂列冽', '亮量谅', '力立', '狱岳', '炎焰', '暴爆瀑曝', '龙笼聋胧', '喷愤坟', '宝保堡', '极级及吉', '脚角', '霸坝罢', '壁璧臂避', '回迴', '斗豆', '藏脏', '皇黄凰煌', '荣融熔溶', '剑箭', '刃刀', '己已', '纪记', '绯非菲飞', '红虹', '蓝篮', '钻赞', '象像', '制致', '苍沧仓', '击激', '梦孟', '幻换', '捷杰', '辉灰'].flatMap((group, index) => [...group].map(char => [char, index])));
const PACKAGING = /^(?:[^｜]*系列｜|補充包|起始牌組|強化擴充包|擴充包|BOOSTER PACK|STARTER DECK)[\s\-:：]*|\s*[【[].*$/gi, EDGE_MARKS = /^[\s\-–—~～「『]+|[\s\-–—~～」』]+$/g;
const REGION_ORDER = ['TW', 'JP', 'US', 'KR'];

const normalize = folded => [...folded].map(char => TO_SIMPLIFIED.get(char) || char);
const mask = chars => chars.reduce((bits, char) => bits | (1 << ((LOOKALIKE.get(char) ?? char.codePointAt(0)) % 31)), 0);
const bitCount = bits => { let count = 0; for (let rest = bits >>> 0; rest; rest &= rest - 1) count++; return count; };
// 詞表那一端多出來的頭尾（烈獄狂火「X」、「The」Duelist Genesis）幾乎不算錯；查詢越短越要在意，免得對到長名稱的中段。
const gapCost = query => (query.length < 8 ? 0.1 : 0.02);

// 容許的錯字量：太短的詞改一個字就會變成別的詞，只認音近形近；越長容許越多。
const allowance = chars => {
  const ascii = chars.every(char => char <= '\u007f');
  if (ascii) return chars.length < 4 ? 0 : chars.length < 7 ? 1 : 2;
  return chars.length < 3 ? 0.3 : chars.length < 6 ? 1 : 2;
};

// 編輯距離：頭尾的空缺便宜、相鄰兩字對調算 0.6。字先換成數字（codes）、三列重複使用，整張詞表比一次只要幾毫秒。
const codesOf = chars => Int32Array.from(chars, char => char.codePointAt(0));
const groupsOf = chars => Int32Array.from(chars, char => LOOKALIKE.get(char) ?? -1);
const rows = [0, 1, 2].map(() => new Float64Array(48));
function distance(query, word, limit, gap) {
  const n = query.codes.length, m = word.codes.length;
  let [before, previous, row] = rows;
  for (let j = 0; j <= m; j++) previous[j] = j * gap;
  for (let i = 1; i <= n; i++) {
    const code = query.codes[i - 1], group = query.groups[i - 1];
    let best = row[0] = i;
    for (let j = 1; j <= m; j++) {
      const other = word.codes[j - 1];
      let cost = previous[j - 1] + (code === other ? 0 : group >= 0 && group === word.groups[j - 1] ? 0.25 : 1);
      if (previous[j] + 1 < cost) cost = previous[j] + 1;
      if (row[j - 1] + 1 < cost) cost = row[j - 1] + 1;
      if (i > 1 && j > 1 && code === word.codes[j - 2] && query.codes[i - 2] === other && before[j - 2] + 0.6 < cost) cost = before[j - 2] + 0.6;
      row[j] = cost;
      if (cost < best) best = cost;
    }
    if (best > limit) return Infinity;
    [before, previous, row] = [previous, row, before];
  }
  let total = Infinity;
  for (let j = 0; j <= m; j++) total = Math.min(total, previous[j] + (m - j) * gap);
  return total;
}

function buildVocabulary(seriesIndex, aliasIndex) {
  const words = new Map();
  const add = (label, entry = null) => {
    const text = String(label || '').trim(), folded = foldSearch(text);
    if (folded.length < (entry ? 3 : 2) || folded.length > 40 || /^\d+$/.test(folded)) return;
    const known = words.get(folded);
    if (!known) { const chars = normalize(folded); words.set(folded, { label: text, folded, chars, codes: codesOf(chars), groups: groupsOf(chars), mask: mask(chars), isName: !entry, series: entry ? [entry] : [] }); }
    else if (!entry) known.isName = true;
    else if (!known.series.includes(entry)) known.series.push(entry);
  };
  for (const entry of seriesIndex?.entries || []) for (const name of entry.coreNames) add(name.replace(PACKAGING, '').replace(EDGE_MARKS, ''), entry);
  for (const [ja, en] of Object.entries(pokemonNames.species || {})) { add(en); add(ja); }
  for (const [name, { query }] of Object.entries(EXTERNAL_QUERY_ALIASES)) { add(name); add(query); }
  for (const { nameEn, aliases } of yugiohNames.entries || []) for (const name of [nameEn, ...(aliases || [])]) add(name);
  for (const [alias, targets] of aliasIndex || []) { add(alias); for (const target of [].concat(targets)) add(target); }
  return [...words.values()];
}

function closest(text, vocabulary) {
  const folded = foldSearch(text), chars = normalize(folded), edits = allowance(chars);
  if (!edits || chars.length > 40) return [];
  const limit = edits + (chars.length > 3 ? 0.35 : 0), bits = mask(chars), gap = gapCost(chars), query = { codes: codesOf(chars), groups: groupsOf(chars) }, found = [];
  for (const word of vocabulary) {
    // 詞表裡就有這串字：沒有打錯，是真的沒有符合條件的卡。
    if (word.folded.includes(folded)) return [];
    if (chars.length - word.chars.length > edits || (word.chars.length - chars.length) * gap > limit || bitCount(bits & ~word.mask) > edits) continue;
    const cost = distance(query, word, limit, gap);
    if (cost <= limit + 1e-9) found.push({ word, cost });
  }
  // 同樣錯一個字時，漏打（Pikchu→Pikachu）比多打常見，字數較多的排前面。
  const shorter = hit => (hit.word.chars.length < chars.length ? 1 : 0), extra = hit => Math.abs(hit.word.chars.length - chars.length);
  found.sort((a, b) => a.cost - b.cost || shorter(a) - shorter(b) || extra(a) - extra(b));
  return found.filter(hit => hit.cost <= found[0].cost + 0.6);
}

const vocabularies = new WeakMap();
// 回傳最多三個 {q, reason, series?}。strict：已有少量結果時只收幾乎確定的。conditions：查詢另有稀有度或版本條件，不附系列直達。
export function didYouMean(name, { rawQ = name, seriesIndex, aliasIndex, strict = false, conditions = false }) {
  if (!seriesIndex) return [];
  let vocabulary = vocabularies.get(seriesIndex);
  if (!vocabulary) vocabularies.set(seriesIndex, vocabulary = buildVocabulary(seriesIndex, aliasIndex));
  const whole = String(name || '').trim();
  // 「Charzard ex」「噴火聾ex」：整句對不上時逐詞改，其餘照原樣留著。
  let part = whole, hits = closest(whole, vocabulary);
  if (!hits.length) for (const token of new Set(whole.split(/\s+|(?<=[^\x00-\x7f])(?=[A-Za-z])/))) {
    if (token === whole || token.length < 3) continue;
    const again = closest(token, vocabulary);
    if (again.length && (!hits.length || again[0].cost < hits[0].cost)) { hits = again; part = token; }
  }
  if (strict) hits = hits.filter(hit => hit.cost <= 0.5 || (hit.cost <= 1 && /^[\x00-\x7f]{7,}$/.test(part)));
  // 最像的是卡名時（Charizard），名稱裡剛好含這個字的系列只是陪襯，不列。
  const best = hits[0]?.word;
  if (best?.isName) hits = hits.filter(({ word }) => word === best || word.isName || !word.chars.join('').includes(best.chars.join('')));
  const seen = new Set();
  hits = hits.filter(({ word }) => { const id = word.isName ? word.chars.join('') : word.series[0].id; return !seen.has(id) && seen.add(id); });
  return hits.slice(0, 3).map(({ word }) => {
    const q = String(rawQ).includes(part) ? String(rawQ).replace(part, () => word.label) : word.label, [first] = word.isName ? [] : [...word.series].sort((a, b) => (REGION_ORDER.indexOf(a.region) + 5) % 5 - (REGION_ORDER.indexOf(b.region) + 5) % 5);
    const direct = first && part === whole && !conditions && word.series.every(entry => entry.game === first.game && entry.codeFold === first.codeFold);
    return { q, reason: first ? 'similar-series' : 'similar-name', ...(direct ? { series: { id: first.id, game: first.game, region: first.region, officialCode: first.officialCode } } : {}) };
  });
}
