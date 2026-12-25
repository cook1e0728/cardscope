// TCGCSV（tcgcsv.com）每天公開的 TCGplayer「Pokemon Japan」分類（85）市價，補日版卡（2026-12-22，取代 tcgapi；見 docs/research/price-sources/asia-20261222.md）。
// TCGCSV FAQ：不需申請、不要求標示；底層是 TCGplayer 的資料，授權鏈不明（risk-accepted，和 TCGdex 轉 Cardmarket 同級）。
// 只補「14 天內沒有 Cardmarket 價格」的日版卡（price_tcgcsv_targets）；寫入 price_snapshots provider 'tcgplayer'、variant 'tcgcsv-<subType>'。
// 前綴跟 tcgapi- 分開：tcgapi 限非商業，營利那天要刪掉 tcgapi-* 列（source-registry），不能跟這裡的資料混在一起。
// 對應規則（寧可不補也不配錯）：系列代號只對到一個 TCGCSV 系列，代號寫法不同或重複的查 GROUP_OVERRIDES；
// 卡號取斜線前的數字，兩邊同號都只能有一張（鏡閃版不算，我們的卡是一般版）；卡名認得出寶可夢時，英文商品名也要是同一隻。
// 初代六個系列在 TCGCSV 沒有卡號，改用卡名換成英文後整名相同、兩邊都只有一張才配。
// 寫入跟每日快照同規則：低於 0.5 不存；變動不到 2% 且未滿 7 天不存（snapshotDecision）。
import { readFileSync } from 'node:fs';
import { MIN_SNAPSHOT_AMOUNT, SNAPSHOT_DB_BRAKE_BYTES, isCollapsedPrice, readDatabaseSize, snapshotDecision } from './price-snapshot.mjs';

export const TCGCSV_BASE = 'https://tcgcsv.com/tcgplayer/85';
// 我方系列代號（小寫）→ TCGCSV groupId。2026-12-22 逐一用卡名核對過；新系列代號若自動對不到再加進來。
export const GROUP_OVERRIDES = {
  bb: 24057, bd: 24059, bk: 24056, br: 24058, bgst: 23944, bgsv: 23944, bkc: 23952, bkt: 23951, bkv: 23950, 'bw1-bb': 23893, 'bw1-bw': 23894,
  'bw10-b': 23912, 'bw2-b': 23895, 'bw3-bh': 23897, 'bw3-bp': 23896, 'bw4-b': 23898, 'bw5-brn': 23900, 'bw5-brz': 23899, 'bw6-bc': 23902,
  'bw6-bf': 23901, 'bw7-b': 23903, 'bw8-brf': 23904, 'bw8-brn': 23905, 'bw9-b': 23906, cpm: 24004, cpr: 24005, cps: 24006, cs1m: 23933, cs1p: 23933,
  cs1t: 23933, 'dps-b': 24027, 'dpt-epd': 24042, 'dpt-epg': 24043, 'dpt-epp': 24044, 'dpt-gbhi': 24035, 'dpt-gbna': 24038, 'dpt-gbpi': 24036,
  'dpt-gbpo': 24037, 'dpt-mrp09': 24144, 'dpt1-b': 23998, 'dpt2-b': 23999, 'dpt2-se': 24031, 'dpt2-sg': 24030, 'dpt3-b': 24000, 'dpt3-sg': 24032,
  'dpt3-sl': 24033, 'dpt4-b': 24001, 'dpt4-sgf': 24054, 'dpt4-slp': 24055, el: 24028, em: 24029, hsm: 24903, hst: 24903, hspm: 24900, hspp: 24900,
  hspt: 24900, hszm: 24863, hszp: 24863, hszt: 24863, kk: 23938, 'l1-bhg': 24025, 'l1-bss': 24026, 'l2-b': 24021, 'l2-sb': 24081, 'l2-sh': 24080,
  'l3-b': 24024, 'mmb-p': 23985, 'mmb-s': 23986, ran: 24151, sa: 23860, 'sa-2': 23858, 'sa-3': 23862, 'sa-4': 23861, 'sa-5': 23857, sc: 23911,
  scs: 23854, 'scs-2': 23855, si: 23859, snpo: 23987, snpr: 23988, so: 23830, sval: 23809, svam: 23807, svaw: 23808, 'xy1-bx': 23914, 'xy1-by': 23915,
  'xy10-b': 23913, 'xy6-b': 23923, 'xy7-b': 23924, 'xy9-b': 23927, pmcg1: 23721, pmcg2: 23722, pmcg3: 23723, pmcg4: 23724, pmcg5: 23725,
  pmcg6: 23726, sm1p: 23880, sm2p: 23693, sm3p: 23694, sm4p: 23707, sm5p: 23695, svls: 23793
};
const JA_EN = JSON.parse(readFileSync(new URL('../data/pokemon-ja-en.json', import.meta.url), 'utf8'));
const USER_AGENT = 'CardSeek/1.0 (+https://cardseektcg.com)';
const TIMEOUT_MS = 30000, GAP_MS = 300, WRITE_BATCH = 500;

const leadingNumber = value => { const m = String(value ?? '').trim().match(/^0*(\d+)/); return m ? m[1] : null; };
const productNumber = p => (p?.extendedData || []).find(e => e?.name === 'Number')?.value;
const isMirror = p => /\((?:mirror|reverse) holo(?:foil)?\)/i.test(p?.name || '');
const enKey = value => String(value ?? '').normalize('NFKD').toLowerCase().replace(/♀/g, 'f').replace(/♂/g, 'm').replace(/[^a-z0-9]/g, '');
const jaKey = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
const SPECIES = Object.entries(JA_EN.species).map(([ja, en]) => [jaKey(ja), enKey(en)]).sort((a, b) => b[0].length - a[0].length);
// 卡名裡的寶可夢；後面還接日文的多半是道具（ピッピ人形、ラッキーメット），不判斷。TCGCSV 的尼多蘭有時不寫性別。
function speciesOf(ja) {
  const key = jaKey(ja), hit = SPECIES.find(([name]) => key.includes(name));
  if (!hit || EXACT_NOT_POKEMON.has(key) || /^[ぁ-ヿ一-龯]/.test(key.slice(key.indexOf(hit[0]) + hit[0].length))) return null;
  return hit[1].replace(/^nidoran[fm]$/, 'nidoran');
}
// 初代卡名的所有格前綴；NFKC 後的日文 → 英文。
const OWNERS = [['わるい', 'Dark'], ['タケシの', "Brock's"], ['カスミの', "Misty's"], ['マチスの', "Lt. Surge's"], ['エリカの', "Erika's"], ['キョウの', "Koga's"], ['ナツメの', "Sabrina's"], ['カツラの', "Blaine's"], ['サカキの', "Giovanni's"], ['R団の', "Rocket's"]];
// 最後三張字典沒有，結尾剛好是寶可夢名（クラブ、ファイヤー、ブースター）。
const EXACT_NOT_POKEMON = new Set([...['items', 'trainers'].flatMap(part => Object.keys(JA_EN[part])), 'ポケモンだいすきクラブ', 'キャンプファイヤー', 'Gブースター'].map(jaKey));
const EXACT = new Map(['items', 'trainers', 'species'].flatMap(part => Object.entries(JA_EN[part]).map(([ja, en]) => [jaKey(ja), en])));
function englishKey(ja) {
  const key = jaKey(ja);
  if (EXACT.has(key)) return enKey(EXACT.get(key));
  const owner = OWNERS.find(([prefix]) => key.startsWith(prefix)), base = owner && EXACT.get(key.slice(owner[0].length));
  return base ? enKey(owner[1] + base) : null;
}
// key → 唯一的一筆；重複的 key 記 null。
function uniqueBy(rows, keyOf) {
  const map = new Map();
  for (const row of rows || []) { const key = keyOf(row); if (key) map.set(key, map.has(key) ? null : row); }
  return map;
}
const slug = value => String(value || 'normal').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'normal';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 系列代號 → groupId；同一個代號出現兩次就不對應。
export function mapGroupsByCode(groups) {
  const byCode = new Map(), dup = new Set();
  for (const g of groups || []) {
    const code = String(g?.abbreviation || '').trim().toLowerCase();
    if (!code || !Number.isInteger(g.groupId)) continue;
    if (byCode.has(code)) dup.add(code); else byCode.set(code, g.groupId);
  }
  for (const code of dup) byCode.delete(code);
  return byCode;
}

// 我們的卡 [{id, number, name}] 對 TCGCSV 的商品與價格；回傳 [{cardId, productId, variant, amount}]。
export function matchGroupPrices(cards, products, prices) {
  // 從 TCGplayer 補進來的老卡帶商品編號，直接對；其餘照卡號或卡名。
  const linked = (cards || []).filter(card => card?.product), listed = (products || []).filter(p => !isMirror(p));
  cards = (cards || []).filter(card => !card?.product);
  const byName = !listed.some(productNumber);
  const theirs = uniqueBy(listed, byName ? p => enKey(p.name) : p => leadingNumber(productNumber(p)));
  const ours = uniqueBy(cards, byName ? card => englishKey(card?.name) : card => leadingNumber(card?.number));
  const priceRows = new Map();
  for (const row of prices || []) { if (!priceRows.has(row.productId)) priceRows.set(row.productId, []); priceRows.get(row.productId).push(row); }
  const out = [];
  const add = (card, productId) => {
    for (const row of priceRows.get(productId) || []) {
      const amount = Math.round(Number(row.marketPrice) * 100) / 100;
      if (Number.isFinite(amount) && amount > 0) out.push({ cardId: card.id, productId, variant: `tcgcsv-${slug(row.subTypeName)}`, amount });
    }
  };
  for (const card of linked) add(card, Number(card.product));
  for (const [n, card] of ours) {
    const product = theirs.get(n);
    if (!card || !product) continue;
    const species = speciesOf(card.name);
    if (species && !enKey(product.name).includes(species)) continue;
    add(card, product.productId);
  }
  return out;
}

export async function runTcgcsvPricing({ db, fetchFn = globalThis.fetch, now = () => new Date(), dryRun = false, gapMs = GAP_MS, log = console, dbBrakeBytes = SNAPSHOT_DB_BRAKE_BYTES } = {}) {
  const today = now().toISOString().slice(0, 10);
  const result = { status: 'completed', series: 0, unmapped: 0, matched: 0, cards: 0, written: 0, skipped: { unchanged: 0, below: 0 }, requests: 0, dbSizeBytes: null, samples: [] };
  let first = true;
  const get = async path => {
    if (!first) await sleep(gapMs);
    first = false; result.requests++;
    const response = await fetchFn(`${TCGCSV_BASE}/${path}`, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`TCGCSV_HTTP_${response.status}`);
    return (await response.json())?.results || [];
  };
  if (!dryRun) {
    const size = await readDatabaseSize(db).catch(() => null);
    result.dbSizeBytes = size;
    if (size != null && size >= dbBrakeBytes) return { ...result, status: 'paused', error: 'DB_SIZE_BRAKE' };
  }
  const targets = await db('/rpc/price_tcgcsv_targets', { method: 'POST', body: '{}' });
  const groups = mapGroupsByCode(await get('groups')), fetched = new Map();
  for (const target of targets || []) {
    const code = String(target.official_code || '').toLowerCase();
    const groupId = target.group_id ?? GROUP_OVERRIDES[code] ?? groups.get(code);
    if (!groupId) { result.unmapped++; continue; }
    // 幾副牌組共用同一個 TCGCSV 系列，只抓一次。
    if (!fetched.has(groupId)) fetched.set(groupId, [await get(`${groupId}/products`), await get(`${groupId}/prices`)]);
    const [products, prices] = fetched.get(groupId);
    const matched = matchGroupPrices(target.cards, products, prices);
    result.series++;
    result.matched += matched.length;
    result.cards += new Set(matched.map(m => m.cardId)).size;
    if (result.samples.length < 40) result.samples.push(...matched.slice(0, 2).map(m => ({ code: target.official_code, ...m })));
    if (dryRun || !matched.length) continue;
    const ids = [...new Set(matched.map(m => m.cardId))];
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - 16 * 86400000).toISOString().slice(0, 10);
    const previous = new Map();
    // 每次 100 張：網址長度和 PostgREST 每次最多 1000 列都夠用。
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100).map(id => `"${id}"`).join(',');
      for (const row of await db(`/price_snapshots?select=card_id,variant,snapshot_date,amount&provider=eq.tcgplayer&variant=like.tcgcsv-*&snapshot_date=gte.${since}&card_id=in.(${encodeURIComponent(chunk)})&order=snapshot_date.desc&limit=1000`) || []) {
        const key = `${row.card_id}|${row.variant}`;
        if (!previous.has(key)) previous.set(key, row);
      }
    }
    const rows = [];
    for (const m of matched) {
      const last = previous.get(`${m.cardId}|${m.variant}`);
      if (isCollapsedPrice(last, m.amount)) { result.skipped.collapsed = (result.skipped.collapsed || 0) + 1; continue; }
      if (m.amount < MIN_SNAPSHOT_AMOUNT) {
        // 跌破門檻：上一筆還在門檻以上時寫一筆，走勢才會跟著跌下去（同每日快照）。
        if (last && last.snapshot_date !== today && Number(last.amount) >= MIN_SNAPSHOT_AMOUNT) rows.push(m); else result.skipped.below++;
        continue;
      }
      if (snapshotDecision(last, m.amount, today).store) rows.push(m); else result.skipped.unchanged++;
    }
    for (let i = 0; i < rows.length; i += WRITE_BATCH) {
      const batch = rows.slice(i, i + WRITE_BATCH).map(m => ({ card_id: m.cardId, provider: 'tcgplayer', variant: m.variant, currency: 'USD', snapshot_date: today, amount: m.amount, observed_at: now().toISOString() }));
      await db('/price_snapshots?on_conflict=card_id,provider,variant,snapshot_date', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(batch) });
      result.written += batch.length;
    }
  }
  log.log?.('tcgcsv pricing', JSON.stringify({ ...result, samples: undefined }));
  return result;
}
