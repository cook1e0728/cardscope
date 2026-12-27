#!/usr/bin/env node
// 遊戲王日版每次收錄 → 第二庫 cardscope-ip2 的 yugioh_jp_packs、yugioh_jp_releases（supabase/ip2/20261226120000_yugioh_jp_releases.sql）。
// 用法：node scripts/import-yugioh-jp-releases.mjs --cache <crawl-yugioh-jp-releases 的快取> --cards <站上遊戲王卡片的 JSON：[{ id, nameEn }]> [--out <報告資料夾>] [--apply]
// 預設只在本機整理與核對，不連資料庫。加 --apply 才寫（要 --env-file=.env.local）：先看容量，再分批新增；重跑不會重複，既有的收錄不改，パック資料更新成最新。快取還沒抓完就拒絕寫。
// 只新增這兩張表，不寫 tcg_series、tcg_printings、tcg_cards，所以網站畫面不會變。
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { YGO_JP_CARD_PREFIX, parseYgoJpDetail, pause, ygoJpDetailUrl } from '../providers/yugioh-official-jp.mjs';
import { DB_NEAR_LIMIT_BYTES } from '../providers/catalog-core.mjs';
import { readNdjson } from './crawl-yugioh-jp-releases.mjs';

const BATCH = 500;
// 一筆收錄連索引實測 270～370 位元組（docs/evidence/yugioh-jp-releases-20261226），抓寬一點
const BYTES_PER_RELEASE = 400;
const prefixOf = number => String(number).split('-')[0];
const keyOf = row => [row.cid, row.pid, row.ciid, row.card_number ?? '', row.rarity ?? '', row.rarity_version ?? ''].join('|');

/**
 * 官方 cid → 站上卡片 id。先用 YGOPRODeck 的卡片代碼；有 15 張卡給的是卡圖編號（黑魔導給 46986420，站上是 46986414），
 * 改用完全相同的英文卡名對，而且兩邊都只能有一張。對不到就不收，不猜。
 */
export function matchCards(source, siteCards) {
  const site = new Set(siteCards.map(card => card.id)), known = new Set(source.map(card => `yugioh-ygoprodeck-${card.id}`)), group = (rows, key) => rows.reduce((map, row) => map.set(key(row), [...(map.get(key(row)) || []), row]), new Map());
  const orphans = group(siteCards.filter(card => card.nameEn && !known.has(card.id) && !card.id.startsWith(YGO_JP_CARD_PREFIX)), card => card.nameEn), byName = group(source, card => card.name), cardIdByCid = new Map();
  for (const card of source) {
    if (!card.cid) continue;
    const id = `yugioh-ygoprodeck-${card.id}`, renamed = orphans.get(card.name);
    if (site.has(YGO_JP_CARD_PREFIX + card.cid)) continue; // 下面用官方編號對
    if (site.has(id)) cardIdByCid.set(String(card.cid), id);
    else if (renamed?.length === 1 && byName.get(card.name).length === 1) cardIdByCid.set(String(card.cid), renamed[0].id);
  }
  // 先建的日版卡，id 就是官方編號
  for (const { id } of siteCards) if (id.startsWith(YGO_JP_CARD_PREFIX)) cardIdByCid.set(id.slice(YGO_JP_CARD_PREFIX.length), id);
  return cardIdByCid;
}

/**
 * 快取 → 要寫的列與核對結果（純函式）。
 * packs: parseYgoJpPacks 的列；packCards: [{ pid, count, cards: [{ cid, name }] }]；details: [{ cid, html }]（同 cid 以最後一筆為準）；
 * cardIdByCid: matchCards 的結果。對不到卡的收錄只列在 issues，不寫。
 */
export function buildReleases({ packs, packCards, details, cardIdByCid }) {
  const packByPid = new Map(packs.map(pack => [pack.pid, pack])), listed = new Map(packCards.map(row => [row.pid, row]));
  const issues = { noCard: [], noRelease: [], noNumber: [], noRarity: [], noImage: [], duplicate: [], dateDiffers: [], unknownPack: [], missingInDetail: [], extraInDetail: [], sharedNumber: [] };
  const all = new Map(), nameByCid = new Map(), cidsByPid = new Map();
  for (const { cid, html } of new Map(details.map(row => [row.cid, row])).values()) {
    const detail = parseYgoJpDetail(html), rows = [...detail.printings, ...detail.unnumbered];
    nameByCid.set(cid, detail.name);
    if (!rows.length) issues.noRelease.push({ cid, name: detail.name });
    for (const row of rows) {
      const release = { card_id: cardIdByCid.get(cid) ?? null, cid: Number(cid), pid: row.pid, ciid: Number(row.ciid), card_number: row.number, rarity: row.rarity, rarity_version: row.rarityLabel?.match(/（([^（）]+)）$/)?.[1] ?? null, enc: detail.images.get(row.ciid) ?? null };
      const key = keyOf(release);
      if (all.has(key)) { issues.duplicate.push({ cid, pid: row.pid, number: row.number, rarity: row.rarity, label: row.rarityLabel }); continue; }
      all.set(key, release);
      cidsByPid.set(row.pid, (cidsByPid.get(row.pid) || new Set()).add(cid));
      const pack = packByPid.get(row.pid);
      if (!pack) issues.unknownPack.push({ cid, pid: row.pid, packName: row.packName, date: row.date, number: row.number });
      else if (pack.date !== row.date) issues.dateDiffers.push({ cid, pid: row.pid, packDate: pack.date, rowDate: row.date });
      if (!row.number) issues.noNumber.push({ cid, name: detail.name, pid: row.pid, pack: row.packName, date: row.date });
      if (!release.enc) issues.noImage.push({ cid, name: detail.name, pid: row.pid, ciid: row.ciid });
      if (!row.rarity) issues.noRarity.push({ cid, name: detail.name, pid: row.pid, number: row.number });
    }
  }

  // 官方パック頁的張數 vs 詳細頁拼回來的張數，逐張比
  const completeness = packs.map(pack => {
    const expected = new Set((listed.get(pack.pid)?.cards || []).map(card => card.cid)), actual = cidsByPid.get(pack.pid) || new Set();
    const missing = [...expected].filter(cid => !actual.has(cid)), extra = listed.has(pack.pid) ? [...actual].filter(cid => !expected.has(cid)) : [];
    for (const cid of missing) issues.missingInDetail.push({ pid: pack.pid, pack: pack.name, cid, fetched: nameByCid.has(cid) });
    for (const cid of extra) issues.extraInDetail.push({ pid: pack.pid, pack: pack.name, cid });
    return { ...pack, official: listed.get(pack.pid)?.count ?? null, distinct: expected.size, actual: actual.size - extra.length, missing: missing.length, extra: extra.length };
  });

  const releases = [], unmatched = new Map();
  for (const release of all.values()) {
    if (!release.card_id) { unmatched.set(release.cid, (unmatched.get(release.cid) || 0) + 1); continue; }
    if (packByPid.has(release.pid)) releases.push(release);
  }
  for (const [cid, count] of unmatched) issues.noCard.push({ cid, name: nameByCid.get(String(cid)), releases: count });

  // 同一個パック裡兩張不同的卡印同一個卡號：照官方資料存，但列出來給人看
  const byNumber = new Map(), codes = new Map(), stored = new Map();
  for (const release of all.values()) if (release.card_number) {
    const key = `${release.pid}|${release.card_number}`;
    byNumber.set(key, (byNumber.get(key) || new Set()).add(release.cid));
    const counts = codes.get(release.pid) || codes.set(release.pid, new Map()).get(release.pid), code = prefixOf(release.card_number);
    counts.set(code, (counts.get(code) || 0) + 1);
  }
  for (const [key, cids] of byNumber) if (cids.size > 1) issues.sharedNumber.push({ pid: key.split('|')[0], number: key.split('|')[1], cids: [...cids] });
  for (const release of releases) stored.set(release.pid, (stored.get(release.pid) || 0) + 1);
  for (const row of completeness) Object.assign(row, { codes: [...(codes.get(row.pid) || [])].sort((a, b) => b[1] - a[1]).map(([code]) => code), releases: stored.get(row.pid) || 0 });

  return {
    packs: completeness.map(row => ({ pid: row.pid, name_ja: row.name, category: row.category, release_date: row.date, codes: row.codes, official_count: row.official })),
    releases: releases.sort((a, b) => a.cid - b.cid || a.pid.localeCompare(b.pid) || a.ciid - b.ciid || String(a.card_number).localeCompare(String(b.card_number)) || String(a.rarity).localeCompare(String(b.rarity)) || String(a.rarity_version).localeCompare(String(b.rarity_version))),
    completeness, issues, officialReleases: all.size, officialCards: nameByCid.size
  };
}

/** 寫第二庫：先看容量，再寫兩張表。收錄只新增；パック重跑時更新（後來才公開卡表的張數與代號要補上）。 */
export async function applyReleases(db, { packs, releases }, { log = console.log } = {}) {
  const size = Number(await db('/rpc/cardscope_db_size_bytes', { method: 'POST', body: '{}' }));
  if (!(size > 0) || size + releases.length * BYTES_PER_RELEASE >= DB_NEAR_LIMIT_BYTES) throw new Error(`DB_SIZE_BLOCKED:${size}`);
  for (const [path, rows, conflict, onConflict] of [['/yugioh_jp_packs', packs, 'pid', 'merge'], ['/yugioh_jp_releases', releases, 'cid,pid,ciid,card_number,rarity,rarity_version', 'ignore']]) {
    for (let index = 0; index < rows.length; index += BATCH) {
      await db(`${path}?on_conflict=${conflict}`, { method: 'POST', headers: { Prefer: `resolution=${onConflict}-duplicates,return=minimal` }, body: JSON.stringify(rows.slice(index, index + BATCH)) });
      await pause(200); // 網站同時在讀第二庫，寫慢一點
    }
    log(`${path} 已送出 ${rows.length} 筆`);
  }
  // 把站上原本的日版印刷對到它自己的那一次收錄；編號不變，對不到的會列出來
  const link = await db('/rpc/yugioh_jp_link_printings', { method: 'POST', body: '{}' });
  log(`既有日版印刷：${JSON.stringify(link)}`);
  return { size, link };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = name => { const index = process.argv.indexOf(name); return index === -1 ? null : process.argv[index + 1]; };
  const cache = arg('--cache');
  if (!cache || !arg('--cards')) { console.error('要給 --cache 與 --cards'); process.exit(1); }
  const json = path => JSON.parse(readFileSync(path, 'utf8'));
  const result = buildReleases({ packs: json(join(cache, 'packs.json')), packCards: readNdjson(join(cache, 'pack-cards.ndjson')), details: readNdjson(join(cache, 'cards.ndjson')),
    cardIdByCid: matchCards(json(join(cache, 'ygoprodeck-ids.json')), json(arg('--cards'))) });
  console.log({ パック: result.packs.length, 官方卡: result.officialCards, 官方收錄: result.officialReleases, 要寫的收錄: result.releases.length, 有收錄的站上卡: new Set(result.releases.map(row => row.card_id)).size,
    完整パック: result.completeness.filter(row => row.official != null && !row.missing).length, ...Object.fromEntries(Object.entries(result.issues).map(([name, rows]) => [name, rows.length])) });
  if (arg('--out')) {
    mkdirSync(arg('--out'), { recursive: true });
    const byPid = new Map(result.packs.map(pack => [pack.pid, pack]));
    writeFileSync(join(arg('--out'), 'releases.ndjson'), result.releases.map(row => JSON.stringify({ ...row, pack: byPid.get(row.pid).name_ja, release_date: byPid.get(row.pid).release_date, source_url: ygoJpDetailUrl(row.cid) })).join('\n') + '\n');
    writeFileSync(join(arg('--out'), 'completeness.json'), JSON.stringify(result.completeness, null, 1));
    writeFileSync(join(arg('--out'), 'issues.json'), JSON.stringify(result.issues, null, 1));
  }
  if (process.argv.includes('--apply')) {
    const unfetched = result.issues.missingInDetail.filter(row => !row.fetched).length, unread = result.completeness.filter(row => row.official == null && row.actual).length;
    if (unfetched || unread) throw new Error(`快取還沒抓完：${unfetched} 張卡、${unread} 個パック，先跑完 crawl-yugioh-jp-releases.mjs`);
    const { createDb } = await import('./background-job.mjs'), { ip2Db } = await import('../providers/supabase-client.mjs');
    await applyReleases(ip2Db(createDb()), result);
  }
}
