// 收集介面字串鍵（繁中原文）：JS 的 t('…') 字面值，以及 index.html 的 data-i18n 文字與 data-i18n-attr 屬性。
// node scripts/i18n-keys.mjs          → 重寫 locales/zh-TW.json（鍵＝值），並列出其他語系缺／多的鍵
// node scripts/i18n-keys.mjs --check  → 只檢查，不寫檔；有缺鍵時結束碼 1
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const LOCALES = ['zh-TW', 'ja', 'en', 'ko', 'zh-CN'];
// 程式裡找不到字面值的鍵：首頁大標（i18n.js 直接翻 .hero-intro h1，標記不能加 data-i18n）與首頁 <title>（i18n.js 直接翻譯 doc.title）。
const EXTRA_KEYS = ['找卡、比價、收藏一次搞定', '好卡在 CardSeek｜TCG 卡牌圖鑑'];

const unescape = text => text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (m, c) => (c === 'n' ? '\n' : c[0] === 'u' && c.length === 5 ? String.fromCharCode(parseInt(c.slice(1), 16)) : c));
const decodeHtml = text => text.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');

export function keysFromJs(source) {
  const keys = [];
  // 前面不能是識別字或 . （避免抓到 foo.t( 或 out( 等）
  const re = /(?<![\w$.])t\(\s*(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
  for (const m of source.matchAll(re)) {
    if (m[1] === '`' && m[2].includes('${')) throw new Error(`t() 的鍵不能用 \${}，請改 {name} 佔位：${m[0].slice(0, 80)}`);
    keys.push(unescape(m[2]));
  }
  return keys;
}

export function keysFromHtml(html) {
  const keys = [];
  for (const m of html.matchAll(/<[a-zA-Z][^<>]*?\sdata-i18n(?:="([^"]*)")?(?=[\s>/])[^<>]*>([^<]*)/g)) {
    const key = decodeHtml(m[1] || m[2]).trim();
    if (key) keys.push(key);
  }
  for (const m of html.matchAll(/<[a-zA-Z][^<>]*\sdata-i18n-attr="([^"]+)"[^<>]*>/g)) {
    for (const name of m[1].split(/\s+/).filter(Boolean)) {
      const attr = m[0].match(new RegExp(`\\s${name}="([^"]*)"`));
      if (attr && attr[1].trim()) keys.push(decodeHtml(attr[1]));
    }
  }
  return keys;
}

const INFO_SECTION_RE = /<section\b[^<>]*?(?:class="[^"]*\b(?:info-page|about-intro|beta-guidance|coverage-status|brand-showcase)\b[^"]*"|id="aboutIntro")[^<>]*>[\s\S]*?<\/section>|<footer\b[^<>]*?class="[^"]*\bbrand-footer\b[^"]*"[^<>]*>[\s\S]*?<\/footer>/g;

export function keysFromInfoPages(html) {
  const keys = [];
  for (const section of html.matchAll(INFO_SECTION_RE)) {
    for (const m of section[0].matchAll(/>([^<]+)</g)) {
      const text = decodeHtml(m[1]).trim();
      if (text && /[\u4e00-\u9fff]/.test(text)) keys.push(text);
    }
  }
  return keys;
}

export async function collectKeys(root = ROOT) {
  const files = (await readdir(root)).filter(name => name.endsWith('.js') && name !== 'i18n.js' && name !== 'sw.js');
  const keys = new Set(EXTRA_KEYS);
  for (const name of files) for (const key of keysFromJs(await readFile(join(root, name), 'utf8'))) keys.add(key);
  const html = await readFile(join(root, 'index.html'), 'utf8');
  for (const key of keysFromHtml(html)) keys.add(key);
  for (const key of keysFromInfoPages(html)) keys.add(key);
  for (const key of keysFromJs(html)) keys.add(key);
  return [...keys].sort();
}

export async function readLocale(lang, root = ROOT) {
  return JSON.parse(await readFile(join(root, 'locales', `${lang}.json`), 'utf8'));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const check = process.argv.includes('--check');
  const keys = await collectKeys();
  if (!check) await writeFile(join(ROOT, 'locales', 'zh-TW.json'), `${JSON.stringify(Object.fromEntries(keys.map(k => [k, k])), null, 1)}\n`);
  let bad = false;
  for (const lang of LOCALES) {
    const dict = await readLocale(lang);
    const missing = keys.filter(k => !(k in dict));
    const extra = Object.keys(dict).filter(k => !keys.includes(k));
    if (missing.length || extra.length) bad = true;
    console.log(`${lang}: ${Object.keys(dict).length} 鍵，缺 ${missing.length}，多 ${extra.length}`);
    if (check && missing.length) console.log('  缺：', missing.slice(0, 20));
  }
  console.log(`共 ${keys.length} 個鍵`);
  if (check && bad) process.exitCode = 1;
}
