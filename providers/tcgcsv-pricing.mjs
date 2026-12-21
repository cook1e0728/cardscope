// TCGCSV（tcgcsv.com）每天公開的 TCGplayer「Pokemon Japan」分類（85）市價，補日版卡（2026-12-22，取代 tcgapi；見 docs/research/price-sources/asia-20261222.md）。
// TCGCSV FAQ：不需申請、不要求標示；底層是 TCGplayer 的資料，授權鏈不明（risk-accepted，和 TCGdex 轉 Cardmarket 同級）。
// 只補「14 天內沒有 Cardmarket 價格」的日版卡（price_tcgcsv_targets）；寫入 price_snapshots provider 'tcgplayer'、variant 'tcgcsv-<subType>'。
// 前綴跟 tcgapi- 分開：tcgapi 限非商業，營利那天要刪掉 tcgapi-* 列（source-registry），不能跟這裡的資料混在一起。
// 對應規則（寧可不補也不配錯）：系列代號只對到一個 TCGCSV 系列；卡號取斜線前的數字，兩邊同號都只能有一張。日版卡沒有英文名，無法比名字。
// 寫入跟每日快照同規則：低於 0.5 不存；變動不到 2% 且未滿 7 天不存（snapshotDecision）。
import { MIN_SNAPSHOT_AMOUNT, SNAPSHOT_DB_BRAKE_BYTES, readDatabaseSize, snapshotDecision } from './price-snapshot.mjs';

export const TCGCSV_BASE = 'https://tcgcsv.com/tcgplayer/85';
const USER_AGENT = 'CardSeek/1.0 (+https://cardseektcg.com)';
const TIMEOUT_MS = 30000, GAP_MS = 300, WRITE_BATCH = 500;

const leadingNumber = value => { const m = String(value ?? '').trim().match(/^0*(\d+)/); return m ? m[1] : null; };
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

// 我們的卡 [{id, number}] 對 TCGCSV 的商品與價格；回傳 [{cardId, productId, variant, amount}]。
export function matchGroupPrices(cards, products, prices) {
  const byNumber = new Map();
  for (const p of products || []) {
    const n = leadingNumber((p?.extendedData || []).find(e => e?.name === 'Number')?.value);
    if (!n) continue;
    byNumber.set(n, byNumber.has(n) ? null : p);
  }
  const ours = new Map();
  for (const card of cards || []) { const n = leadingNumber(card?.number); if (n) ours.set(n, ours.has(n) ? null : card); }
  const priceRows = new Map();
  for (const row of prices || []) { if (!priceRows.has(row.productId)) priceRows.set(row.productId, []); priceRows.get(row.productId).push(row); }
  const out = [];
  for (const [n, card] of ours) {
    const product = byNumber.get(n);
    if (!card || !product) continue;
    for (const row of priceRows.get(product.productId) || []) {
      const amount = Math.round(Number(row.marketPrice) * 100) / 100;
      if (Number.isFinite(amount) && amount > 0) out.push({ cardId: card.id, productId: product.productId, variant: `tcgcsv-${slug(row.subTypeName)}`, amount });
    }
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
  const groups = mapGroupsByCode(await get('groups'));
  for (const target of targets || []) {
    const groupId = groups.get(String(target.official_code || '').toLowerCase());
    if (!groupId) { result.unmapped++; continue; }
    const [products, prices] = [await get(`${groupId}/products`), await get(`${groupId}/prices`)];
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
