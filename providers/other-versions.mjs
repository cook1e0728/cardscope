// 英文版寶可夢「同一張卡的其他版本」（ADR 0075）：蓋章版、異工藝、大尺寸卡、牌組重印。來源是 TCGCSV 的 TCGplayer 分類 3。
// 不是獨立的卡：只掛在站內既有的英文卡下面，不進搜尋、卡牆、系列張數、收藏與主價格。
// 配對規則（分不出來就不收）：卡面印的「卡號／總張數」與英文卡名都要和站內那張相同，而且只對到一張。

const event = tags => (/champion|battle road|gym challenge|international challenge|arena cup|regional/i.test(tags) ? 'championship' : 'league');
const special = tags => (/prerelease/i.test(tags) ? 'prerelease'
  : /champion|worlds \d|battle road|gym challenge|stadium challenge|gen ?con|origins (?:game|international)|games expo|tournament|finalist|top (?:\d|thirty|sixteen)/i.test(tags) ? 'championship'
    : /league/i.test(tags) ? 'league'
      : /toys r|build-a-bear|game ?stop|eb ?games|best buy|costco|target|general mills|library|pok[eé]mon center/i.test(tags) ? 'store'
        : /stamp(?:ed)?(?: ·|$)/i.test(tags) ? 'set-stamp'
          : /holo|foil|cracked ice/i.test(tags) ? 'foil' : /^staff$/i.test(tags) ? 'staff' : 'promo');
// TCGplayer 系列 → 種類；函式依商品名稱的標示再細分。每日對價也只抓這些系列。
export const VERSION_GROUPS = {
  22880: 'prize-pack', 1539: event, 1840: 'deck', 1853: 'deck', 2208: 'deck', 2282: 'worlds-deck', 2289: 'blister', 2332: 'professor', 2374: special,
  2686: 'battle-academy', 3051: 'battle-academy', 23520: 'battle-academy', 1528: 'jumbo', 2776: 'jumbo', 24864: 'southeast-asia',
  // 各世代 Black Star Promos 裡，和一般卡同號、只多蓋章或換工藝的
  1418: special, 1423: special, 1421: special, 1453: special, 1407: special, 1451: special, 1861: special, 2545: special, 22872: special, 24451: special
};
export const PROMO_GROUPS = new Set([1418, 1423, 1421, 1453, 1407, 1451, 1861, 2545, 22872, 24451]);
// 這些站內系列自己就是重印（卡號印的是原系列），不能當成原版。
const REPRINT_SERIES = /^pokemon-(?:pokemontcg-(?:cel25c|me55c|fut20)$|tcgplayer-en-(?!mep$))/;

// TCGplayer 沒寫總張數的系列，照卡面印的補上。
const SERIES_TOTAL = { 'pokemon-pokemontcg-pl3': '147' };

// 逐張比過圖：TCGplayer 寫的卡號是同系列另一張同名卡，圖和欄位互相矛盾，不收。
const IMAGE_DIFFERS = new Set([695476, 695480, 477444, 638215]);
// 逐張比過圖：站上主圖本身就是這一張（蓋章、非閃或帶碼版），只看標籤長度選錯原版，不重複列。
const SAME_AS_MAIN_IMAGE = new Set([196992, 206824, 206825, 206826, 153316, 153317, 153319, 145343, 246275]);
// 有工作人員或名次標示的不能當成原版；單複數分開（World Championships 是活動名，Champion 才是名次）。
const SPECIAL_RANK = /\b(?:staff|winner|champion|finalist|top\s+(?:\d+|thirty|sixteen|eight|four))\b|\b\d+(?:st|nd|rd|th)\s+place\b/i;

const field = (p, name) => (p.extendedData || []).find(e => e?.name === name)?.value;
// 兩邊寫法不同的地方先統一：星號、稜鏡之星、多屬性能量的縮寫、卡名後面的卡號。
const TYPES = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal', Y: 'Fairy' };
const nameKey = value => String(value ?? '').replace(/&quot;/g, '"').replace(/&#0?39;|’/g, "'").replace(/ ★/, ' Star').replace(/ ◇/, ' Prism Star')
  .replace(/\s*[([].*$/, '').replace(/ - .*$/, '').replace(/[ -]+[A-Z]*\d+[a-z]?(?:\/\S+)?$/, '').replace(/ Lv\.$/, '').replace(/ (?:Team Flare (?:Hyper )?Gear|HANDY910is|δ)$/, '')
  .replace(/^((?:Blend|Unit) Energy )([GRWLPFDMY]{3,4})$/, (all, head, letters) => head + [...letters].map(x => TYPES[x]).join(''))
  .normalize('NFKD').replace(/♀/g, 'f').replace(/♂/g, 'm').toLowerCase().replace(/^basic (?=.*energy)/, '').replace(/[^a-z0-9]/g, '');
const part = value => String(value ?? '').trim().toLowerCase().replace(/^([a-z]*)0+(?=\d)/, '$1');
const numberKey = value => { const [n, total] = String(value ?? '').split('/'); return total ? `${part(n)}/${part(total)}` : part(n); };
const isCard = p => Boolean(field(p, 'Number') || field(p, 'Rarity')) && !/^Code Card\b/.test(p.name);
// 商品名稱裡的卡號和 Number 欄位主編號不同（如大卡填錯成常規彈卡號）：一律排除，避免掛錯卡。名稱省略系列前綴（如 299 對 SWSH299）除外。
const nameNumberMismatch = (name, number) => {
  const fieldHead = part(String(number ?? '').split('/')[0]);
  if (!fieldHead) return false;
  const fieldDigits = part(fieldHead.replace(/^[a-z]+/, ''));
  const found = [
    ...[...String(name).matchAll(/\b([A-Z]*\d+[a-z]?\/\d+)\b/gi)].map(m => m[1]),
    ...[...String(name).matchAll(/ - ([A-Z]*\d+[a-z]?)(?=$|\s|\()/gi)].map(m => m[1]).filter(x => !/^(?:19|20)\d{2}$/.test(x))
  ];
  return found.some(token => { const head = part(token.split('/')[0]); return head !== fieldHead && head !== fieldDigits; });
};

// 名稱括號裡的版本標示。純數字（牌組裡的第幾張）、原系列名稱、屬於卡名的人名不算。
const RANK = /staff|place|winner|champion|finalist|top |participation|thank you|stamped|pokemon center/i;
const SET_NAME = /^(?:XY|SM|BW|EX|DP|DPPt|HGSS|WotC|SWSH)\b(?!.*(?:promo|deck|tin|box|value|league|collector|prerelease|holo))|^(?:Call of Legends|Secret Wonders|HeartGold & SoulSilver|Delta Species|Prime|Full Art|Shiny|Supporter|Dragon Vault|Team Plasma|Special)$|black star promos?$/i;
export function versionTags(name) {
  const tags = [...String(name).matchAll(/\(([^()]*)\)|\[([^\]]*)\]/g)].filter(m => (m[1] !== undefined ? !/^\d{1,3}$/.test(m[1]) && !SET_NAME.test(m[1]) : RANK.test(m[2]))).map(m => (m[1] ?? m[2]).trim());
  const deck = name.match(/ - (\d{4}) \(([^)]*)\)$/) || name.match(/ - ((?:Pikachu|Darkrai|Armarouge)(?: \d+| Deck)?)(?= \(|$)/);
  if (deck) return [...new Set(deck.slice(1).filter(Boolean))].join(' · ');
  return [...new Set(tags)].join(' · ');
}

// 同一種標示 TCGplayer 有好幾種寫法，統一成一種；和種類名稱重複的字拿掉。
const tidy = (tags, kind) => [...new Set(tags.split(' · ').map(tag => tag
  .replace(/^(reverse )?cosmos? (?:holo(?:foil)?|foil)$/i, (all, reverse) => (reverse ? 'Reverse Cosmos Holo' : 'Cosmos Holo')).replace(/^cracked ice(?: holo)?$/i, 'Cracked Ice Holo')
  .replace(/^non-holo$/i, 'Non-Holo').replace(/\bstaff$/i, 'Staff').replace(/ Championship$/, ' Championships')
  .replace(/^quarter finalist$/i, 'Quarter-Finalist').replace(/^top sixteen$/i, 'Top 16').replace(/^top thirty-two$/i, 'Top 32')
  .replace(/^(?:EB ?Games|Game ?stop)\b/i, m => (/^eb/i.test(m) ? 'EB Games' : 'GameStop')))
  .map(tag => (kind === 'prerelease' ? tag.replace(/^prerelease ?/i, '') : tag)).filter(tag => tag && !(kind === 'set-stamp' && /^stamped$/i.test(tag)) && !(kind === 'staff' && tag === 'Staff')))].join(' · ') || null;

// 站內每張英文卡印的完整卡號：從內容最像的 TCGplayer 系列取總張數。cards: [{id, series, number, name, product}]，main: [{groupId, products}]
export function printedNumbers(cards, main) {
  const groups = main.map(({ groupId, products }) => {
    const numbered = products.filter(p => field(p, 'Number')), byNumber = new Map();
    for (const p of numbered) { const n = part(String(field(p, 'Number')).split('/')[0]); if (!byNumber.has(n)) byNumber.set(n, p); }
    const totals = new Map();
    for (const p of numbered) { const total = String(field(p, 'Number')).split('/')[1]; if (total) totals.set(part(total), (totals.get(part(total)) || 0) + 1); }
    const [total, count] = [...totals].sort((a, b) => b[1] - a[1])[0] || [];
    return { groupId, byNumber, total: count > numbered.length / 4 ? total : null, keys: new Set(numbered.map(p => `${part(String(field(p, 'Number')).split('/')[0])}|${nameKey(p.name)}`)) };
  });
  const printed = new Map(), home = new Map(), unlisted = new Set();
  for (const [series, rows] of Map.groupBy(cards.filter(c => c.number && !REPRINT_SERIES.test(c.series)), c => c.series)) {
    const best = groups.map(g => [g, rows.filter(c => g.keys.has(`${part(c.number)}|${nameKey(c.name)}`)).length / rows.length]).sort((a, b) => b[1] - a[1])[0];
    if (!best || best[1] < 0.7) continue;
    const total = SERIES_TOTAL[series] || best[0].total;
    home.set(best[0].groupId, { series, total });
    // 112a 這種替代圖不在同一個 TCGplayer 系列，總張數比照整個系列，並記下它沒有主彈原版
    for (const c of rows) {
      const listed = field(best[0].byNumber.get(part(c.number)) || {}, 'Number');
      if (!listed) unlisted.add(c.id);
      printed.set(c.id, numberKey(listed && (listed.includes('/') || !total) ? listed : total ? `${c.number}/${total}` : c.number));
    }
  }
  return { printed, home, unlisted };
}

// 回傳 {rows, skipped}；rows 是要掛上去的版本，skipped 每筆寫明原因。groups: VERSION_GROUPS 的 [{groupId, products, prices}]
export function matchVersions({ cards, main, groups }) {
  const { printed, home, unlisted } = printedNumbers(cards, main), index = new Map(), rows = [], skipped = [];
  const own = new Map(cards.filter(c => c.product).map(c => [Number(c.product), c]));
  for (const c of cards) if (printed.has(c.id)) { const key = printed.get(c.id); if (!index.has(key)) index.set(key, []); index.get(key).push(c); }
  const byName = new Map();
  for (const c of cards) if (c.number && !REPRINT_SERIES.test(c.series)) { const key = `${part(c.number)}|${nameKey(c.name)}`; if (!byName.has(key)) byName.set(key, []); byName.get(key).push(c); }
  const rankOf = tags => (SPECIAL_RANK.test(tags) ? 1 : 0);
  const originalOrder = (a, b) => rankOf(versionTags(a.name)) - rankOf(versionTags(b.name))
    || versionTags(a.name).length - versionTags(b.name).length || a.productId - b.productId;
  for (const { groupId, products, prices } of groups) {
    // 認不出是站內哪個特典系列，就分不出原版和蓋章版，整批停下來
    if (PROMO_GROUPS.has(groupId) && !home.has(groupId)) throw new Error(`特典系列 ${groupId} 對不到站內系列`);
    const promo = PROMO_GROUPS.has(groupId) ? home.get(groupId) : null, usd = usdByProduct(prices);
    // 特典系列：同號同名有幾個商品時，非 Staff／名次且標示最少的那個是站內已有的原版
    const original = new Map();
    if (promo) for (const [key, same] of Map.groupBy(products.filter(isCard), p => `${numberKey(field(p, 'Number'))}|${nameKey(p.name)}`)) {
      const known = same.find(p => own.has(p.productId)), sorted = [...same].sort(originalOrder);
      if (known || same.length > 1 || !/\bstaff\b/i.test(versionTags(sorted[0].name))) original.set(key, (known || sorted[0]).productId);
    }
    for (const p of products || []) {
      if (!isCard(p) || own.has(p.productId)) continue;
      // Alola 訓練家套組同一張卡在牌組裡有兩張，卡面另印第幾張
      const seat = groupId === 2208 ? p.name.match(/\((\d{1,2})\)/)?.[1] : null;
      const number = field(p, 'Number'), key = numberKey(number), name = nameKey(p.name), tags = [seat && `#${seat}`, versionTags(p.name)].filter(Boolean).join(' · ');
      const skip = (why, near) => skipped.push({ productId: p.productId, groupId, name: p.name, number: number || '', why, near: (near || []).map(c => c.id).slice(0, 6).join(' ') });
      if (/Pokemon Futsal/.test(p.name)) continue;
      if (!number) { skip('no-number'); continue; }
      // MEE（超級進化基本能量）站內還沒收，卡號和 SVE 的能量一樣，不能掛過去
      if (/\bMEE\b/.test(p.name)) { skip('no-card'); continue; }
      if (IMAGE_DIFFERS.has(p.productId)) { skip('image-differs'); continue; }
      if (SAME_AS_MAIN_IMAGE.has(p.productId)) { skip('same-as-main'); continue; }
      if (nameNumberMismatch(p.name, number)) { skip('number-mismatch'); continue; }
      // V-UNION 四張一組賣，價格是整組的，不能掛在其中一張
      if (/\[Set of \d\]|SWSH\d+-\d+/.test(p.name)) { skip('set-of-cards'); continue; }
      // 特典系列自己的編號：沒寫總張數，或總張數就是這個特典系列的（早期特典印 06/53）
      const inHome = promo && (!key.includes('/') || key.split('/')[1] === promo.total);
      if (inHome && original.get(`${key}|${name}`) === p.productId) continue;
      const listed = inHome ? (index.get(key) || []).filter(c => c.series === promo.series) : index.get(key) || [];
      let hits = listed.filter(c => nameKey(c.name) === name);
      // 商品沒寫總張數：只比卡號和卡名（EX Battle Stadium 只可能是 EX 世代的卡）
      if (!hits.length && !inHome && !key.includes('/')) hits = (byName.get(`${key}|${name}`) || []).filter(c => groupId !== 1853 || /-ex\d+$/.test(c.series));
      if (!hits.length) { skip(listed.length ? 'name-differs' : 'no-card', listed); continue; }
      if (hits.length > 1) { skip('ambiguous', hits); continue; }
      const rule = VERSION_GROUPS[groupId], kind = typeof rule === 'function' ? rule(tags) : rule;
      rows.push({ productId: p.productId, cardId: hits[0].id, groupId, kind, note: tidy(tags, kind), image: p.imageCount > 0, usd: usd.get(p.productId) || null });
    }
  }
  // 主彈 TCGplayer 沒有收的卡（例如卡號帶 a 的活動限定圖、牌組限定原版）：非大卡／非 Battle Academy 裡最基本的那張就是站內主圖原版，不重複列。
  const unlistedOrigins = new Set();
  for (const [cardId, list] of Map.groupBy(rows, r => r.cardId)) {
    if (!unlisted.has(cardId)) continue;
    const sameSize = list.filter(r => r.kind !== 'jumbo' && r.kind !== 'battle-academy');
    if (!sameSize.length) continue;
    const sorted = [...sameSize].sort((a, b) => rankOf(a.note || '') - rankOf(b.note || '') || Number(Boolean(a.note)) - Number(Boolean(b.note)) || a.productId - b.productId);
    if (sameSize.length > 1 || !/\bstaff\b/i.test(sorted[0].note || '')) unlistedOrigins.add(sorted[0].productId);
  }
  return { rows: unlistedOrigins.size ? rows.filter(r => !unlistedOrigins.has(r.productId)) : rows, skipped };
}

const TCGCSV_US = 'https://tcgcsv.com/tcgplayer/3';
export async function fetchTcgcsvUs(path, { fetchFn = globalThis.fetch } = {}) {
  const response = await fetchFn(`${TCGCSV_US}/${path}`, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; price-sync/1.0)' }, signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`TCGCSV_HTTP_${response.status}`);
  return (await response.json())?.results || [];
}

// 價格列 → Map(商品編號 → {工藝: 美元市價})
export function usdByProduct(prices) {
  const usd = new Map();
  for (const row of prices || []) {
    const amount = Math.round(Number(row.marketPrice) * 100) / 100;
    if (amount > 0 && Number.isInteger(row.productId)) usd.set(row.productId, { ...usd.get(row.productId), [row.subTypeName]: amount });
  }
  return usd;
}

// 每日對價（接在 tcgcsv-pricing 後面跑）：抓 VERSION_GROUPS 的價格檔，一次更新全部版本。有檔案抓不到時，抓到的照樣更新，最後再報錯讓工作亮紅燈。
export async function refreshVersionPrices({ db, fetchFn = globalThis.fetch, now = () => new Date(), gapMs = 300, log = console } = {}) {
  const all = {}, failed = [];
  for (const groupId of Object.keys(VERSION_GROUPS)) {
    try { for (const [productId, usd] of usdByProduct(await fetchTcgcsvUs(`${groupId}/prices`, { fetchFn }))) all[productId] = usd; } catch (error) { failed.push(`${groupId} ${error.message}`); }
    if (gapMs) await new Promise(resolve => setTimeout(resolve, gapMs));
  }
  const updated = await db('/rpc/refresh_other_version_prices', { method: 'POST', body: JSON.stringify({ p_prices: all, p_day: now().toISOString().slice(0, 10) }) });
  const result = { priced: Object.keys(all).length, updated };
  log.log?.('other version prices', JSON.stringify(result));
  if (failed.length) throw new Error(`其他版本的價格檔抓不到：${failed.join('、')}`);
  if (!result.priced) throw new Error('其他版本抓不到任何價格');
  return result;
}
