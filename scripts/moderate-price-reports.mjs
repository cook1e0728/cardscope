#!/usr/bin/env node
// 站長管理玩家回報成交價的最小命令列工具（ADR 0077）。
// 僅能由持有第二庫伺服器金鑰（SUPABASE2_URL + SUPABASE2_SERVICE_KEY）的人執行；
// 一般登入者的 API 無法存取或得知隱藏狀態；輸出只顯示 12 碼帳號代碼，不顯示信箱或完整帳號雜湊。
// 隱藏單位為「帳號＋卡片」（涵蓋該帳號對該卡的所有品況，防止改報其他品況繞過），自隱藏日起滿 180 天自動清理。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  RANGE_MIN,
  REPORT_DAYS,
  median,
  taipeiDay,
  taipeiDayStartIso,
  withinOutlierBand
} from '../providers/price-reports.mjs';

const USAGE = [
  '用法：',
  '  node scripts/moderate-price-reports.mjs list [--days 30] [--card <cardId>] [--limit 50]',
  '  node scripts/moderate-price-reports.mjs hide --card <cardId> --account <12碼以上帳號代碼> [--reason <原因>]',
  '  node scripts/moderate-price-reports.mjs unhide --card <cardId> --account <12碼以上帳號代碼>',
  '',
  '說明：',
  '  - 隱藏會套用到該帳號對這張卡的所有品況，不需指定 --condition，並於隱藏滿 180 天後自動刪除。',
  '  - 需要環境變數或 .env.local 裡的 SUPABASE2_URL 與 SUPABASE2_SERVICE_KEY（只讀第二庫，不會輸出金鑰）。'
].join('\n');

const ACCOUNT_PREFIX_RE = /^[0-9a-f]{12,64}$/i;
const DAY_MS = 86400000;

export const shortAccountCode = hash => String(hash || '').slice(0, 12);

function loadDotEnvLocal() {
  const out = {};
  try {
    const text = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
      if (m) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {
    // 沒有 .env.local 時只讀環境變數
  }
  return out;
}

function createIp2Fetch(env) {
  const url = String(env.SUPABASE2_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE2_SERVICE_KEY || '').trim();
  if (!url || !key) throw new Error('缺少 SUPABASE2_URL 或 SUPABASE2_SERVICE_KEY');
  return async function supabaseFetch(path, { method = 'GET', headers = {}, body } = {}) {
    const response = await fetch(`${url}/rest/v1${path}`, {
      method,
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers
      },
      body
    });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(`SUPABASE_${response.status}:${text.slice(0, 200)}`);
    }
    if (response.status === 204 || headers.Prefer?.includes('return=minimal')) return null;
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = args[i + 1];
    if (next !== undefined && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = 'true';
    }
  }
  return flags;
}

/**
 * 替近期回報補上該帳號回報數、是否已被隱藏（同卡全品況）、是否待明天計入、以及是否與同卡同品況其他回報差很多（3 倍以上）。
 */
export function annotateReports(rows, hiddenRows, { nowMs = Date.now(), accountCounts = null } = {}) {
  const hiddenMap = new Map((hiddenRows || []).map(row => [`${row.account_hash}\0${row.card_id}`, row]));
  const counts = accountCounts || new Map();
  if (!accountCounts) {
    for (const row of rows) counts.set(row.account_hash, (counts.get(row.account_hash) || 0) + 1);
  }
  const byGroup = new Map();
  for (const row of rows) {
    const key = `${row.card_id}\0${row.condition}`;
    if (!byGroup.has(key)) byGroup.set(key, []);
    byGroup.get(key).push(row);
  }
  const groupMedian = new Map();
  for (const [key, list] of byGroup) {
    const active = list.filter(row => !hiddenMap.has(`${row.account_hash}\0${row.card_id}`));
    const base = active.length >= RANGE_MIN ? active : list;
    if (base.length >= RANGE_MIN) {
      groupMedian.set(key, median(base.map(row => row.amount_twd).sort((a, b) => a - b)));
    }
  }
  const todayStart = taipeiDayStartIso(nowMs);
  return rows.map(row => {
    const key = `${row.card_id}\0${row.condition}`;
    const hidden = hiddenMap.get(`${row.account_hash}\0${row.card_id}`) || null;
    const middle = groupMedian.get(key);
    const outlier = middle !== undefined && !withinOutlierBand(row.amount_twd, middle);
    const pending = Boolean(row.updated_at && row.updated_at >= todayStart);
    return {
      cardId: row.card_id,
      condition: row.condition,
      amount: row.amount_twd,
      tradedOn: row.traded_on,
      updatedAt: row.updated_at,
      accountCode: shortAccountCode(row.account_hash),
      accountReportCount: counts.get(row.account_hash) || 1,
      hidden: Boolean(hidden),
      hiddenReason: hidden?.reason || '',
      outlier,
      pending,
      peerMedian: middle ?? null
    };
  });
}

export function formatReportList(items) {
  if (!items.length) return '沒有符合條件的近期回報。';
  const lines = [
    '卡片 | 品況 | 金額 | 成交日 | 帳號代碼 | 該帳號回報數 | 標記',
    '---|---|---|---|---|---|---'
  ];
  for (const item of items) {
    const tags = [];
    if (item.outlier) tags.push(`[異常：與同組中位數 NT$ ${item.peerMedian.toLocaleString('en-US')} 差 3 倍以上]`);
    if (item.hidden) tags.push(item.hiddenReason ? `[已隱藏：${item.hiddenReason}]` : '[已隱藏]');
    if (item.pending) tags.push('[待明天 00:00 計入]');
    lines.push([
      item.cardId,
      item.condition,
      `NT$ ${item.amount.toLocaleString('en-US')}`,
      item.tradedOn,
      item.accountCode,
      String(item.accountReportCount),
      tags.join(' ') || '-'
    ].join(' | '));
  }
  return lines.join('\n');
}

function resolveAccountPrefix(rows, prefix, missingHint) {
  const want = String(prefix || '').toLowerCase();
  const matches = [...new Set(rows.map(row => row.account_hash).filter(hash => String(hash || '').toLowerCase().startsWith(want)))];
  if (!matches.length) throw new Error(missingHint || `找不到帳號代碼 ${want} 的對應紀錄`);
  if (matches.length > 1) throw new Error(`帳號代碼 ${want} 符合多筆（${matches.length} 筆），請提供更長的前綴`);
  return matches[0];
}

export async function runModerationCli(args, { supabaseFetch, now = Date.now } = {}) {
  const [command, ...rest] = args;
  if (!command || command === '--help' || command === '-h') return { ok: true, output: USAGE };
  const flags = parseFlags(rest);
  const nowMs = now();

  if (command === 'list') {
    const days = Math.min(REPORT_DAYS, Math.max(1, Math.floor(Number(flags.days || 30)) || 30));
    const limit = Math.min(500, Math.max(1, Math.floor(Number(flags.limit || 50)) || 50));
    const sinceIso = new Date(nowMs - days * DAY_MS).toISOString();
    const minTradedOn = taipeiDay(nowMs, REPORT_DAYS);

    const reportParams = new URLSearchParams({
      updated_at: `gte.${sinceIso}`,
      traded_on: `gte.${minTradedOn}`,
      select: 'account_hash,card_id,condition,amount_twd,traded_on,updated_at',
      order: 'updated_at.desc',
      limit: String(limit)
    });
    if (flags.card) reportParams.set('card_id', `eq.${flags.card}`);

    const hiddenParams = new URLSearchParams({
      select: 'account_hash,card_id,hidden_at,reason',
      limit: '1000'
    });
    if (flags.card) hiddenParams.set('card_id', `eq.${flags.card}`);

    // 同時讀近 90 天全部回報的 account_hash 來計算「該帳號回報數」
    const countParams = new URLSearchParams({
      traded_on: `gte.${minTradedOn}`,
      select: 'account_hash',
      limit: '1000'
    });

    const [rows, hiddenRows, allRecent] = await Promise.all([
      supabaseFetch(`/user_price_reports?${reportParams}`, { db: 'ip2' }),
      supabaseFetch(`/user_price_report_hidden?${hiddenParams}`, { db: 'ip2' }),
      supabaseFetch(`/user_price_reports?${countParams}`, { db: 'ip2' })
    ]);
    const accountCounts = new Map();
    for (const row of allRecent || []) {
      accountCounts.set(row.account_hash, (accountCounts.get(row.account_hash) || 0) + 1);
    }
    const items = annotateReports(rows || [], hiddenRows || [], { nowMs, accountCounts });
    return { ok: true, items, output: formatReportList(items) };
  }

  if (command === 'hide' || command === 'unhide') {
    const cardId = String(flags.card || '').trim();
    const account = String(flags.account || '').trim();
    if (!cardId || !ACCOUNT_PREFIX_RE.test(account)) {
      throw new Error(`參數不正確（--account 須為 12 碼以上十六進位帳號代碼，且不需 --condition）。\n${USAGE}`);
    }
    if (command === 'hide') {
      const reason = String(flags.reason || '').trim().slice(0, 300);
      const candidates = await supabaseFetch(
        `/user_price_reports?${new URLSearchParams({ card_id: `eq.${cardId}`, select: 'account_hash', limit: '1000' })}`,
        { db: 'ip2' }
      ) || [];
      const fullHash = resolveAccountPrefix(
        candidates,
        account,
        `找不到帳號代碼 ${account.toLowerCase()} 在卡片 ${cardId} 的現存回報（對方可能已先刪除該筆回報；由於資料庫只存 64 碼雜湊且工具不暴露完整雜湊，無法僅憑 12 碼代碼隱藏已刪除的回報）。`
      );
      await supabaseFetch('/user_price_report_hidden?on_conflict=account_hash,card_id', {
        db: 'ip2',
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({
          account_hash: fullHash,
          card_id: cardId,
          hidden_at: new Date(nowMs).toISOString(),
          reason
        })
      });
      return {
        ok: true,
        output: `已隱藏：卡片 ${cardId}（全品況）｜帳號代碼 ${shortAccountCode(fullHash)}${reason ? `｜原因：${reason}` : ''}（立即不計入，修改、改報其他品況或刪除重報也不會恢復，滿 180 天自動清除）`
      };
    }
    const candidates = await supabaseFetch(
      `/user_price_report_hidden?${new URLSearchParams({ card_id: `eq.${cardId}`, select: 'account_hash', limit: '1000' })}`,
      { db: 'ip2' }
    ) || [];
    const fullHash = resolveAccountPrefix(
      candidates,
      account,
      `找不到帳號代碼 ${account.toLowerCase()} 在卡片 ${cardId} 的隱藏紀錄。`
    );
    await supabaseFetch(
      `/user_price_report_hidden?${new URLSearchParams({ account_hash: `eq.${fullHash}`, card_id: `eq.${cardId}` })}`,
      { db: 'ip2', method: 'DELETE', headers: { Prefer: 'return=minimal' } }
    );
    return {
      ok: true,
      output: `已取消隱藏：卡片 ${cardId}（全品況）｜帳號代碼 ${shortAccountCode(fullHash)}`
    };
  }

  throw new Error(`不支援的指令：${command}\n${USAGE}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const fileEnv = loadDotEnvLocal();
    const env = {
      SUPABASE2_URL: process.env.SUPABASE2_URL || fileEnv.SUPABASE2_URL || '',
      SUPABASE2_SERVICE_KEY: process.env.SUPABASE2_SERVICE_KEY || fileEnv.SUPABASE2_SERVICE_KEY || ''
    };
    const args = process.argv.slice(2);
    const needsDb = args[0] && args[0] !== '--help' && args[0] !== '-h';
    const result = await runModerationCli(args, { supabaseFetch: needsDb ? createIp2Fetch(env) : null });
    process.stdout.write(`${result.output}\n`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
