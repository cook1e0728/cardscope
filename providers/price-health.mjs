// ADR 0066 第二、三步：每日價格健檢（scripts/background-job.mjs price-health）。
// 1. 寫一筆當天匯率到 exchange_rates（寫入者 Render 停用後表停在 2026-12-03，Worker 的匯率暴跳檢查因此失效）。
// 2. 列出近 2 天漲跌超過 40% 的快照、各來源停更的卡數，寫進 Actions 摘要。
// 3. 週一另抽 20 張卡給人工對照原站，結果記在 docs/price-audit/。
import { fxJump, FX_JUMP_WINDOW_MS } from './catalog-core.mjs';

const FX_CURRENCIES = ['JPY', 'USD', 'EUR', 'KRW', 'HKD', 'CNY'];

// open.er-api.com 給的是 1 TWD 可換多少外幣，存成 1 外幣多少台幣（跟 Worker 一樣）。
export function parseFx(body) {
  if (body?.result !== 'success') throw new Error('FX_RESULT');
  const rates = {};
  for (const currency of FX_CURRENCIES) {
    const value = Number(body.rates?.[currency]);
    if (Number.isFinite(value) && value > 0) rates[currency] = 1 / value;
  }
  if (!['JPY', 'USD', 'EUR'].every(c => rates[c])) throw new Error('FX_INCOMPLETE');
  return { rates, rateDate: body.time_last_update_utc ? new Date(body.time_last_update_utc).toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10) };
}

export async function refreshFx({ db, fetchFn = globalThis.fetch, now = Date.now }) {
  const response = await fetchFn('https://open.er-api.com/v6/latest/TWD', { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`FX_${response.status}`);
  const { rates, rateDate } = parseFx(await response.json());
  const rows = await db('/exchange_rates?select=currency,rate_to_twd,fetched_at&order=fetched_at.desc&limit=30');
  const previous = {};
  let previousAt = 0;
  for (const row of rows || []) if (!(row.currency in previous)) { previous[row.currency] = Number(row.rate_to_twd); previousAt = Math.max(previousAt, new Date(row.fetched_at).getTime() || 0); }
  // 和 Worker 同一條規則：7 天內存過的匯率跳超過 5% 就不寫，留給人看。
  const jump = now() - previousAt < FX_JUMP_WINDOW_MS ? fxJump(previous, rates) : null;
  if (jump) return { status: 'jump', currency: jump, before: previous[jump], after: rates[jump] };
  const fetchedAt = new Date(now()).toISOString();
  await db('/exchange_rates?on_conflict=currency,rate_date', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(Object.entries(rates).map(([currency, rate]) => ({ currency, rate_to_twd: rate, rate_date: rateDate, source: 'ExchangeRate-API', fetched_at: fetchedAt }))) });
  return { status: 'saved', rateDate, rates };
}

// Cardmarket 官方公開的價格檔（免登入，全部寶可夢商品，約 16MB，每天更新）；Cardmarket 不開放台灣註冊，抽查改用這份對照（2026-12-22）。
export const CARDMARKET_GUIDE_URL = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json';

// 網站上的 Cardmarket 參考價 vs 官方檔的 trend（reverse 對 trend-holo），差 10% 以內算一致。
export function compareCardmarket(cards, guide) {
  const byId = new Map((guide?.priceGuides || []).map(g => [g.idProduct, g]));
  const rows = [];
  for (const { cardId, records } of cards) {
    const cm = (records || []).filter(r => r.market === 'Cardmarket' && r.priceType === 'market');
    // 和解析器同一規則：reverse 跟別的版本共用同一個商品時才讀 -holo（ADR 0066）。
    const shared = new Set(cm.filter(r => r.variant !== 'reverse').map(r => r.idProduct));
    for (const r of cm) {
      const g = byId.get(r.idProduct), source = g ? Number(g[r.variant === 'reverse' && shared.has(r.idProduct) ? 'trend-holo' : 'trend']) : null;
      const diff = source > 0 ? (r.amount / source - 1) * 100 : null;
      rows.push({ cardId, variant: r.variant || '', site: r.amount, source, diff, ok: diff != null && Math.abs(diff) <= 10 });
    }
  }
  return rows;
}

async function cardmarketAudit(sample, fetchFn, site) {
  const guide = await (await fetchFn(CARDMARKET_GUIDE_URL, { signal: AbortSignal.timeout(60000) })).json();
  const cards = [];
  for (const { card_id: cardId } of sample) {
    const response = await fetchFn(`${site}/api/cards/${encodeURIComponent(cardId)}/market`, { signal: AbortSignal.timeout(30000) });
    cards.push({ cardId, records: response.ok ? (await response.json())?.data?.records : [] });
  }
  return { createdAt: guide.createdAt, rows: compareCardmarket(cards, guide) };
}

const rpc = (db, name, args = {}) => db(`/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });
const cardName = row => row.name_zh || row.name_ja || row.name_en || '';
const cardLink = id => `https://cardseektcg.com/?card=${encodeURIComponent(id)}`;

// 鞋店價格由站長的電腦每天寫進 KV；電腦沒開或收集失敗時，網站第 7 天會整批消失，所以落後 2 天就亮紅燈（ADR 0069）。
export async function snkrdunkFreshness({ fetchFn = globalThis.fetch, now = Date.now, site }) {
  const response = await fetchFn(`${site}/api/snkrdunk-prices?rank=1`, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const collectedAt = (await response.json())?.data?.collectedAt || null;
  return { collectedAt, late: !collectedAt || now() - Date.parse(collectedAt) > 2.5 * 86400000 };
}

export function healthMarkdown({ fx, jumps, staleness, sample, audit, snkrdunk, date }) {
  const lines = [`# 價格健檢 ${date}`, ''];
  lines.push('## 匯率', fx.status === 'saved' ? `已寫入 ${fx.rateDate}：EUR ${fx.rates.EUR.toFixed(2)}、USD ${fx.rates.USD.toFixed(2)}、JPY ${fx.rates.JPY.toFixed(4)}` : fx.status === 'jump' ? `⚠️ ${fx.currency} 從 ${fx.before} 跳到 ${fx.after}，超過 5%，沒寫入，請人工確認` : `⚠️ 抓匯率失敗：${fx.error}`, '');
  lines.push('## 鞋店價格', snkrdunk.error ? `⚠️ 查不到：${snkrdunk.error}` : snkrdunk.late ? `⚠️ ${snkrdunk.collectedAt ? `停在 ${snkrdunk.collectedAt}` : '網站上沒有資料'}，請檢查站長電腦的排程 SnkrdunkDailyCards（output/每日紀錄.log）。` : `最新收集日 ${snkrdunk.collectedAt}`, '');
  lines.push('## 各來源停更', '| 來源 | 有價格的卡 | 超過 7 天沒更新 | 最新一天 |', '| --- | ---: | ---: | --- |');
  for (const row of staleness) lines.push(`| ${row.provider} | ${row.cards} | ${row.stale_7d}（${row.cards ? Math.round(row.stale_7d / row.cards * 100) : 0}%） | ${row.latest} |`);
  lines.push('', `## 近 2 天漲跌超過 40%（${jumps.length} 筆）`);
  if (jumps.length) {
    lines.push('| 卡 | 來源 | 版本 | 前一筆 | 這一筆 | 變動 |', '| --- | --- | --- | ---: | ---: | ---: |');
    for (const row of jumps) lines.push(`| [${cardName(row)}](${cardLink(row.card_id)}) | ${row.provider} | ${row.variant} | ${row.from_amount} ${row.currency}（${row.from_date}） | ${row.to_amount}（${row.to_date}） | ${row.change_percent > 0 ? '+' : ''}${row.change_percent}% |`);
  } else lines.push('沒有。');
  if (sample) {
    lines.push('', '## 本週抽查 20 張', '到原站（Cardmarket、TCGplayer）對照網站上的價格，結果記在 docs/price-audit/。', '| 類別 | 卡 |', '| --- | --- |');
    for (const row of sample) lines.push(`| ${row.bucket} | [${row.card_id}](${cardLink(row.card_id)}) |`);
  }
  if (audit?.error) lines.push('', `## Cardmarket 自動對照`, `⚠️ 失敗：${audit.error}`);
  else if (audit) {
    const ok = audit.rows.filter(r => r.ok).length;
    lines.push('', `## Cardmarket 自動對照（官方價格檔 ${audit.createdAt}）`, `${ok}/${audit.rows.length} 一致（差 10% 以內）。TCGplayer 那半邊用 ego 到原站對照。`);
    const bad = audit.rows.filter(r => !r.ok);
    if (bad.length) {
      lines.push('| 卡 | 版本 | 網站 | 官方檔 | 差 |', '| --- | --- | ---: | ---: | ---: |');
      for (const r of bad) lines.push(`| ${r.cardId} | ${r.variant} | ${r.site} | ${r.source ?? '找不到商品'} | ${r.diff == null ? '' : r.diff.toFixed(1) + '%'} |`);
    }
  }
  return lines.join('\n') + '\n';
}

export async function runPriceHealth({ db, fetchFn = globalThis.fetch, now = Date.now, log = console, site = 'https://cardseektcg.com' }) {
  const fx = await refreshFx({ db, fetchFn, now }).catch(error => ({ status: 'failed', error: error?.message || String(error) }));
  const [jumps, staleness] = await Promise.all([rpc(db, 'price_health_jumps', { p_days: 2, p_pct: 40, p_min: 10, p_limit: 30 }), rpc(db, 'price_health_staleness')]);
  const sample = new Date(now()).getUTCDay() === 1 ? await rpc(db, 'price_health_sample') : null;
  const audit = sample ? await cardmarketAudit(sample, fetchFn, site).catch(error => ({ error: error?.message || String(error) })) : null;
  const snkrdunk = await snkrdunkFreshness({ fetchFn, now, site }).catch(error => ({ error: error?.message || String(error) }));
  // 每週壓瀏覽索引的結果：只有明確正常才算過；沒跑、失敗、沒有結果、超過 8 天沒跑、讀不到都亮紅燈。
  const upkeep = await rpc(db, 'browse_index_upkeep_status').catch(error => ({ ok: false, note: `讀不到：${error?.message || error}` }));
  const markdown = healthMarkdown({ fx, snkrdunk, jumps: jumps || [], staleness: staleness || [], sample, audit, date: new Date(now()).toISOString().slice(0, 10) })
    + `\n瀏覽索引每週整理：${upkeep?.ok === true ? '正常' : '要看一下'}，索引 ${upkeep?.indexMib ?? '？'} MiB，${upkeep?.note || '沒有紀錄'}\n`;
  log.log(markdown);
  // 匯率寫不進去、鞋店價格停更、瀏覽索引每週整理異常才算失敗（亮紅燈）；異常價格只是清單，網站一時連不上也不算。
  const error = fx.status !== 'saved' ? `FX_${fx.status}` : snkrdunk.late ? 'SNKRDUNK_STALE' : upkeep?.ok !== true ? 'BROWSE_INDEX_UPKEEP' : undefined;
  return { status: error ? 'failed' : 'completed', error, jumps: (jumps || []).length, markdown };
}
