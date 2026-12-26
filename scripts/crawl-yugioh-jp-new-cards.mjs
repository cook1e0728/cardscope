#!/usr/bin/env node
// 站上沒有的日版卡：把官方卡片資料庫的詳細頁（卡種、能力值、日文名、收錄）抓到本機快取，只存文字，不下載圖片、不碰資料庫。
// 用法：node scripts/crawl-yugioh-jp-new-cards.mjs --cids <第一欄是 cid 的 CSV> --cache <新資料夾> [--limit N]
// 日文頁標示有英文版（TCG 或亞洲英文）的卡，再抓那個語言的頁面，官方英文名只從那裡來。
// 規則同 providers/yugioh-official-jp.mjs（ADR 0055）：單一連線、每個請求之後停 1.1 秒；4xx 立刻停，其他錯誤也停，再跑一次會接著抓。
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { officialText, PAGE_DELAY_MS, pause, ygoJpDetailUrl } from '../providers/yugioh-official-jp.mjs';
import { readNdjson, trimDetail } from './crawl-yugioh-jp-releases.mjs';

export const localeUrl = (cid, locale) => ygoJpDetailUrl(cid).replace('request_locale=ja', `request_locale=${locale}`);

/** 收錄列表之外，再留卡名、卡種、能力值、效果文與語言按鈕那一段（圖示的 svg 去掉）。 */
export function trimCard(html, cid) {
  const card = String(html).match(/<div class="cardname">[\s\S]*?<div id="CardRelation">/)?.[0] || '';
  return `${trimDetail(html, cid)}\n<!--card-->${card.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/\s+/g, ' ')}<!--/card-->`;
}

/** 日文頁上可以切換的語言，例如 ['ja', 'ko', 'ae', 'en']。 */
export const pageLocales = html => [...String(html).matchAll(/ChangeLanguage\('(\w+)'\)"\s*(disabled)?/g)].filter(match => !match[2]).map(match => match[1]);

export async function crawlNewCards({ cids, cache, limit = Infinity, delay = PAGE_DELAY_MS, fetchText = url => officialText(url, { attempts: 1 }), log = console.log }) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, 'new-cards.ndjson'), done = new Map(readNdjson(file).map(row => [`${row.cid}|${row.locale}`, row]));
  let requests = 0;
  const get = async (cid, locale) => {
    const key = `${cid}|${locale}`;
    if (done.has(key)) return done.get(key);
    if (requests++) await pause(delay);
    const row = { cid, locale, at: new Date().toISOString(), html: trimCard(await fetchText(localeUrl(cid, locale)), cid) };
    if (!row.html.includes('class="cardname"')) throw new Error(`CARD_PAGE_UNREADABLE:${key}`);
    appendFileSync(file, `${JSON.stringify(row)}\n`);
    done.set(key, row);
    return row;
  };
  for (const [index, cid] of cids.slice(0, limit).entries()) {
    const locales = pageLocales((await get(cid, 'ja')).html);
    for (const locale of ['en', 'ae']) if (locales.includes(locale)) await get(cid, locale);
    if ((index + 1) % 50 === 0) log(`${new Date().toISOString()} ${index + 1}/${cids.length}，請求 ${requests} 次`);
  }
  log(`完成：請求 ${requests} 次`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = name => { const index = process.argv.indexOf(`--${name}`); return index === -1 ? null : process.argv[index + 1]; };
  const list = option('cids'), cache = option('cache');
  if (!list || !cache) { console.error('用法：--cids <CSV> --cache <資料夾> [--limit N]'); process.exit(2); }
  const cids = readFileSync(list, 'utf8').split(/\r?\n/).map(line => line.split(',')[0]).filter(cid => /^\d+$/.test(cid));
  crawlNewCards({ cids, cache, limit: Number(option('limit')) || Infinity }).catch(error => { console.error(`停止：${error.message}`); process.exit(1); });
}
