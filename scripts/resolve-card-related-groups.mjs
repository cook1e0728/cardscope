#!/usr/bin/env node
// 把策展的成對卡（data/card-related-groups.json：地區＋系列代碼＋卡號＋稀有度）對應成 card id，輸出 data/card-related-resolved.json（cardId -> [{groupId,label,cardIds}]）。
// 唯讀：只對資料庫發 GET（series 表很小；printing 走 series_id 索引，不掃全表）。--dry-run 只印結果與對不到的成員，不寫檔。
// 用法：node scripts/resolve-card-related-groups.mjs [--dry-run] [--strict] [--groups <path>] [--out <path>]
// 需要環境變數 SUPABASE_URL、SUPABASE_SERVICE_KEY。--strict：有對不到的成員時結束碼 1（預設只警告）。
import { readFile, writeFile } from 'node:fs/promises';
import { rarityCanonicalCode } from '../providers/normalize.mjs';

const quote = value => `"${String(value).replace(/["\\]/g, '')}"`;
const like = value => String(value).replace(/[*%,()\\]/g, '');

// 卡號寫法：資料庫多半是補零三碼（090），策展檔可能寫 90。
const numberVariants = number => [...new Set([String(number).trim(), String(number).trim().padStart(3, '0'), String(Number(number))].filter(v => v && v !== 'NaN').flatMap(v => [v, v.toUpperCase(), v.toLowerCase()]))];

// 純邏輯（fetchJson 由呼叫端提供，測試用假資料）：回 { cards, resolved, unresolved }。
export async function resolveGroups({ groups, fetchJson }) {
  const seriesCache = new Map(), cards = {}, resolved = [], unresolved = [];
  const findSeries = async (game, region, code) => {
    const key = `${game}|${region}|${code}`;
    if (!seriesCache.has(key)) {
      const params = new URLSearchParams({ select: 'id', game_id: `eq.${game}`, region: `eq.${region}`, official_code: `ilike.${like(code)}`, limit: '20' });
      seriesCache.set(key, ((await fetchJson(`/tcg_series?${params}`)) || []).map(row => row.id));
    }
    return seriesCache.get(key);
  };
  const resolveMember = async (group, member) => {
    const game = member.game || group.game || 'pokemon', label = `${member.setCode || '?'} ${member.number || '?'} ${member.region || '?'}`;
    const miss = reason => ({ miss: { groupId: group.id, member: `${member.nameZh || member.nameEn || label}（${label}${member.rarity ? ` ${member.rarity}` : ''}）`, reason } });
    // 直接寫 cardId：給這支腳本連不到的資料庫（Union Arena 在第二個資料庫）或異圖版（-p1、-p2 和原版同卡號）用。
    if (member.cardId) return { canonicalId: member.cardId, ids: [member.cardId] };
    if (!member.region || !member.setCode || !member.number) return miss('缺 region／setCode／number');
    // 資料庫的英文版地區叫 US；策展檔可能寫 EN。
    const region = member.region === 'EN' ? 'US' : member.region;
    const seriesIds = await findSeries(game, region, member.setCode);
    if (!seriesIds.length) return miss('找不到這個系列代碼');
    const params = new URLSearchParams({ select: 'cardId:card_id,rarity,rarityCode:rarity_code', series_id: `in.(${seriesIds.map(quote).join(',')})`, local_card_number: `in.(${numberVariants(member.number).map(quote).join(',')})`, limit: '50' });
    let rows = (await fetchJson(`/tcg_printings?${params}`)) || [];
    if (!rows.length) return miss('系列裡沒有這個卡號');
    // 美版稀有度命名（Rare Secret 等）和日版代碼（UR）對不起來，只在非美版時用稀有度過濾。
    if (member.rarity && region !== 'US') {
      const want = rarityCanonicalCode(game, member.rarity), seen = [...new Set(rows.flatMap(r => [r.rarityCode, r.rarity]).filter(Boolean))];
      rows = rows.filter(r => [r.rarityCode, r.rarity].some(v => v && rarityCanonicalCode(game, v) === want));
      if (!rows.length) return miss(`稀有度不符（資料庫是 ${seen.join('、') || '空'}）`);
    }
    const cardIds = [...new Set(rows.map(r => r.cardId))];
    const canonicalRows = (await fetchJson(`/tcg_cards?${new URLSearchParams({ select: 'id,canonicalId:canonical_id', id: `in.(${cardIds.map(quote).join(',')})`, limit: '50' })}`)) || [];
    const canonicals = [...new Set(canonicalRows.map(c => c.canonicalId || c.id))];
    if (canonicals.length !== 1) return miss(canonicals.length ? `對到多張不同的卡（${canonicals.join('、')}）` : '卡片列不存在');
    const siblings = (await fetchJson(`/tcg_cards?${new URLSearchParams({ select: 'id', canonical_id: `eq.${canonicals[0]}`, limit: '50' })}`)) || [];
    return { canonicalId: canonicals[0], ids: [...new Set([canonicals[0], ...cardIds, ...siblings.map(s => s.id)])] };
  };
  for (const group of groups) {
    const members = [];
    for (const member of group.members || []) {
      const found = await resolveMember(group, member);
      if (found.miss) unresolved.push(found.miss); else members.push({ ...found, who: String(member.nameEn || member.nameZh || '').toLowerCase().replace(/[^a-z0-9぀-鿿]/g, '') });
    }
    const unique = members.filter((m, i) => members.findIndex(o => o.canonicalId === m.canonicalId) === i);
    resolved.push({ groupId: group.id, label: group.label, members: unique.map(m => m.canonicalId) });
    if (unique.length < 2) { unresolved.push({ groupId: group.id, member: '（整組）', reason: `只對到 ${unique.length} 個成員，不產生關聯` }); continue; }
    for (const member of unique) {
      // 同一張卡的其他語言版本（名稱相同）不算「也在找」的搭配卡。
      const others = unique.filter(m => m !== member && (!m.who || m.who !== member.who)).map(m => m.canonicalId);
      for (const id of member.ids) (cards[id] ||= []).push({ groupId: group.id, label: group.label, cardIds: others });
    }
  }
  return { cards, resolved, unresolved };
}

async function main() {
  const args = process.argv.slice(2), flag = name => args.includes(name), value = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  const groupsPath = value('--groups', new URL('../data/card-related-groups.json', import.meta.url)), outPath = value('--out', new URL('../data/card-related-resolved.json', import.meta.url));
  const base = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY;
  if (!base || !key) throw new Error('需要環境變數 SUPABASE_URL 與 SUPABASE_SERVICE_KEY');
  let source;
  try { source = JSON.parse(await readFile(groupsPath, 'utf8')); } catch (error) { throw new Error(`讀不到策展檔 ${groupsPath}：${error.message}`); }
  const fetchJson = async pathAndQuery => {
    const response = await fetch(`${base}/rest/v1${pathAndQuery}`, { method: 'GET', headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (!response.ok) throw new Error(`SUPABASE_${response.status}:${(await response.text().catch(() => '')).slice(0, 200)}`);
    return response.json();
  };
  const { cards, resolved, unresolved } = await resolveGroups({ groups: source.groups || [], fetchJson });
  for (const group of resolved) console.log(`${group.groupId}（${group.label}）：${group.members.length} 個成員 ${group.members.join(' / ')}`);
  for (const item of unresolved) console.warn(`對不到 [${item.groupId}] ${item.member}：${item.reason}`);
  console.log(`共 ${resolved.length} 組、${Object.keys(cards).length} 個 card id 有關聯、${unresolved.length} 筆對不到。`);
  if (!flag('--dry-run')) {
    await writeFile(outPath, `${JSON.stringify({ version: 1, note: 'scripts/resolve-card-related-groups.mjs 從 data/card-related-groups.json 解析出來的結果（cardId -> 策展群組）；不要手改。', cards }, null, 2)}\n`);
    console.log(`已寫入 ${outPath}`);
  }
  if (flag('--strict') && unresolved.length) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('resolve-card-related-groups.mjs')) {
  main().catch(error => { console.error(error.message); process.exitCode = 2; });
}
