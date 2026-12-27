#!/usr/bin/env node
// 遊戲王日版每次收錄：把官方卡片資料庫（日文版）的パック頁與卡片詳細頁抓到本機快取，只存文字，不下載圖片、不碰資料庫。
// 用法：node scripts/crawl-yugioh-jp-releases.mjs --cache <資料夾> [--only cid,cid]
// 規則同 providers/yugioh-official-jp.mjs（ADR 0055）：單一連線、每個請求之後停 1.1 秒。403、429 等 4xx 立刻停，5xx 或斷線重試兩次。
// 中斷後同一個指令續跑：已抓的不重抓。每次都重讀パック一覧與近 60 天（含未發售）的パック，所以有新パック時只會補抓它裡面的卡。
// 快取：packs.json（一覧）、pack-cards.ndjson（每個パック的張數與 cid）、cards.ndjson（每張卡的詳細頁片段），後兩個重抓時加在最後、以最後一行為準；
// ygoprodeck-ids.json（YGOPRODeck 的卡片代碼對官方 cid）、crawl.log（進度）。
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { officialText, PAGE_DELAY_MS, parseYgoJpDetail, parseYgoJpPackCards, parseYgoJpPacks, pause, YGO_JP_PACK_LIST, YGOPRODECK_MISC, ygoJpDetailUrl, ygoJpPackUrl, ygoprodeckJson } from '../providers/yugioh-official-jp.mjs';

/** 逐行 JSON；電腦突然關機時最後一行可能只寫到一半或全是 NUL，讀不懂的行略過（那一筆會重抓）。 */
export function readNdjson(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').flatMap(line => { try { return line ? [JSON.parse(line)] : []; } catch { return []; } });
}

/** 詳細頁只留解析要用的部分：標題、這張卡自己的圖片編號與 enc、收錄列表。 */
export function trimDetail(html, cid) {
  const images = [...new Set(String(html).match(new RegExp(`get_image\\.action\\?type=2&cid=${cid}&ciid=\\d+&enc=[\\w-]+`, 'g')) || [])];
  const list = html.match(/<!-- \/\/\/CardDetail_packlist[\s\S]*?<!--#update_list-->/)?.[0] || '';
  return `${html.match(/<title>[^<]*<\/title>/)?.[0] || html.match(/<title>[^<]*/)?.[0] || ''}\n${images.join('\n')}\n${list.replace(/ style="[^"]*"/g, '').replace(/\s+/g, ' ')}`;
}

/** 這張卡還要不要抓：沒抓過，或パック頁列了它、但上次抓的詳細頁還沒有那個パック（新的再版）。 */
export const needsDetail = (card, pids) => !card || [...pids].some(pid => !card.pids.has(pid));

export async function crawlYgoJp({ cache, only = null, today = new Date().toISOString().slice(0, 10), delay = PAGE_DELAY_MS, fetchText = url => officialText(url, { attempts: 1 }), fetchJson = ygoprodeckJson, log = console.log }) {
  mkdirSync(cache, { recursive: true });
  const file = name => join(cache, name), startedAt = Date.now();
  const say = line => { const text = `${new Date().toISOString()} ${line}`; appendFileSync(file('crawl.log'), `${text}\n`); log(text); };
  // 上次寫到一半就關機的話，最後一行沒有換行；先補上，下一筆才不會黏在一起
  for (const path of ['pack-cards.ndjson', 'cards.ndjson'].map(file)) if (existsSync(path) && !readFileSync(path, 'utf8').endsWith('\n')) appendFileSync(path, '\n');
  let requests = 0;
  const get = async url => {
    for (let attempt = 1; ; attempt++) {
      if (requests++) await pause(delay);
      try {
        const html = await fetchText(url);
        // 擋爬蟲的頁面也會回 200；正常頁面的標題一定有網站名
        if (!/<title>[^<]*遊戯王ニューロン/.test(html)) throw new Error('YGO_JP_UNEXPECTED_PAGE_400');
        return html;
      } catch (error) {
        if (/_4\d\d$/.test(error.message) || attempt === 3) { say(`停止：${error.message} ${url}`); throw error; }
        await pause(attempt * 5000);
      }
    }
  };

  const packs = parseYgoJpPacks(await get(YGO_JP_PACK_LIST));
  if (!packs.length) throw new Error('YGO_JP_PACK_LIST_EMPTY');
  writeFileSync(file('packs.json'), JSON.stringify(packs));
  let unreadable = 0, empty = 0;
  // 官方會先公開一部分卡表，新パック要再看一次
  const recent = new Date(Date.parse(today) - 60 * 86400000).toISOString().slice(0, 10);
  const packCards = new Map(readNdjson(file('pack-cards.ndjson')).map(row => [row.pid, row]));
  if (!only) for (const [index, pack] of packs.entries()) {
    if (packCards.has(pack.pid) && pack.date < recent) continue;
    const html = await get(ygoJpPackUrl(pack.pid)), { count, cards } = parseYgoJpPackCards(html);
    // 還沒公開卡表的新パック（Coming Soon）和讀不懂的頁都不存，記下來，下次再看；連續讀不懂多半是官方改版，停下
    if (!cards.length && (count === 0 || html.includes('Coming Soon'))) { say(`パック ${pack.pid} 還沒公開卡表`); continue; }
    if (cards.length !== count) {
      say(`パック ${pack.pid} 讀不懂：解析 ${cards.length}、標示 ${count}`);
      if (++unreadable >= 10) throw new Error(`YGO_JP_PACK_PARSE:${pack.pid}`);
      continue;
    }
    unreadable = 0;
    const row = { pid: pack.pid, count, cards };
    packCards.set(pack.pid, row);
    appendFileSync(file('pack-cards.ndjson'), `${JSON.stringify(row)}\n`);
    if (index % 100 === 0) say(`パック ${index + 1}/${packs.length}`);
  }

  const pidsByCid = new Map();
  for (const { pid, cards } of packCards.values()) for (const { cid } of cards) pidsByCid.set(cid, (pidsByCid.get(cid) || new Set()).add(pid));
  writeFileSync(file('ygoprodeck-ids.json'), JSON.stringify((await fetchJson(YGOPRODECK_MISC)).data.map(card => ({ id: card.id, name: card.name, cid: card.misc_info?.[0]?.konami_id ?? null, frame: card.frameType ?? null, formats: card.misc_info?.[0]?.formats ?? null }))));
  // パック頁沒列、但有日版賽制的卡也開一次，確認官方真的沒有收錄
  for (const { cid, frame, formats } of JSON.parse(readFileSync(file('ygoprodeck-ids.json'), 'utf8'))) if (cid && frame !== 'token' && (!formats || formats.includes('OCG')) && !pidsByCid.has(String(cid))) pidsByCid.set(String(cid), new Set());
  const pidsOf = html => { const detail = parseYgoJpDetail(html); return new Set([...detail.printings, ...detail.unnumbered].map(row => row.pid)); };
  const done = new Map(readNdjson(file('cards.ndjson')).map(row => [row.cid, { pids: pidsOf(row.html) }]));
  const targets = (only || [...pidsByCid.keys()].sort((a, b) => Number(a) - Number(b))).filter(cid => needsDetail(done.get(cid), pidsByCid.get(cid) || []));
  say(`卡片：待抓 ${targets.length}、已有 ${done.size}`);
  for (const [index, cid] of targets.entries()) {
    const html = trimDetail(await get(ygoJpDetailUrl(cid)), cid);
    // 連續 10 頁都沒有收錄列（而且不是官方沒有的卡），多半是官方改版；停下，下次會重抓這幾張
    empty = pidsOf(html).size || parseYgoJpDetail(html).missing ? 0 : empty + 1;
    if (empty >= 10) { say(`停止：連續 ${empty} 張卡沒有收錄列，官方可能改版（${cid}）`); throw new Error(`YGO_JP_DETAIL_EMPTY:${cid}`); }
    appendFileSync(file('cards.ndjson'), `${JSON.stringify({ cid, at: new Date().toISOString(), html })}\n`);
    if (index % 200 === 199) say(`卡片 ${index + 1}/${targets.length}，已用 ${Math.round((Date.now() - startedAt) / 60000)} 分鐘`);
  }
  say(`完成：請求 ${requests} 次`);
  return { requests, packs: packs.length, fetched: targets.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = name => { const index = process.argv.indexOf(name); return index === -1 ? null : process.argv[index + 1]; };
  if (!arg('--cache')) { console.error('要給 --cache <資料夾>'); process.exit(1); }
  await crawlYgoJp({ cache: arg('--cache'), only: arg('--only')?.split(',') || null });
}
