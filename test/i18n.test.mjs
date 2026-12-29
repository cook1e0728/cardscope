import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { LOCALES, collectKeys, keysFromHtml, keysFromInfoPages, keysFromJs, readLocale } from '../scripts/i18n-keys.mjs';
import { isPublicStaticPath } from '../providers/http-security.mjs';

// package.json 是 type:module，i18n.js 是瀏覽器腳本：用 vm 給它 module 物件取出內部函式。
const i18nModule = { exports: {} };
vm.runInNewContext(await readFile(new URL('../i18n.js', import.meta.url), 'utf8'), { module: i18nModule });
const i18n = i18nModule.exports;
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');

test('擷取鍵：t() 字面值與 data-i18n／data-i18n-attr', () => {
  assert.deepEqual(keysFromJs("a=t('共 {n} 張',{n});b=x.t('no');c=t(\"雙\\\"引\");d=out('x');e=t(`反`)"), ['共 {n} 張', '雙"引', '反']);
  assert.throws(() => keysFromJs('t(`共 ${n} 張`)'), /佔位/);
  assert.deepEqual(
    keysFromHtml('<button type="button" data-i18n class=x>搜尋</button><input data-i18n-attr="placeholder aria-label" aria-label="找卡" placeholder="搜尋 &amp; 卡"><b data-i18n="鍵">x</b>'),
    ['搜尋', '鍵', '搜尋 & 卡', '找卡']
  );
});

test('五個語系字典的鍵與程式用到的鍵完全一致', async () => {
  const keys = await collectKeys();
  assert.ok(keys.length > 0);
  for (const lang of LOCALES) {
    const dict = await readLocale(lang);
    assert.deepEqual(Object.keys(dict).sort(), keys, `${lang}.json 的鍵和程式不一致：請跑 node scripts/i18n-keys.mjs`);
    for (const [key, value] of Object.entries(dict)) {
      assert.equal(typeof value, 'string', `${lang}: ${key}`);
      // 佔位符 {name} 不能在翻譯裡遺失或改名
      assert.deepEqual((value.match(/\{\w+\}/g) || []).sort(), (key.match(/\{\w+\}/g) || []).sort(), `${lang} 佔位符不符：${key}`);
    }
  }
  const zh = await readLocale('zh-TW');
  for (const key of keys) assert.equal(zh[key], key);
});

test('t()：有翻譯用翻譯、缺鍵或空字串退回繁中、佔位符代入', () => {
  const en = i18n.create({ lang: 'en', dict: { 搜尋: 'Search', 空: '', '共 {n} 張': '{n} cards' } });
  assert.equal(en.t('搜尋'), 'Search');
  assert.equal(en.t('沒翻的字'), '沒翻的字');
  assert.equal(en.t('空'), '空');
  assert.equal(en.t('共 {n} 張', { n: 48 }), '48 cards');
  const zh = i18n.create();
  assert.equal(zh.t('共 {n} 張', { n: 3 }), '共 3 張');
});

test('語系來自 localStorage；未知值與讀取失敗都退回繁中', () => {
  const store = value => ({ getItem: () => value });
  assert.equal(i18n.detect(store('ja')), 'ja');
  assert.equal(i18n.detect(store('xx')), 'zh-TW');
  assert.equal(i18n.detect({ getItem() { throw new Error('denied'); } }), 'zh-TW');
  assert.equal(i18n.detect(null), 'zh-TW');
});

test('繁中不載字典；其他語系同步讀 /locales/<lang>.json，失敗退回空字典', () => {
  const urls = [];
  const Xhr = function () { this.open = (m, url, async) => { urls.push([url, async]); }; this.send = () => { this.status = 200; this.responseText = '{"搜尋":"検索"}'; }; };
  assert.deepEqual({ ...i18n.loadDict('zh-TW', Xhr) }, {});
  assert.deepEqual({ ...i18n.loadDict('ja', Xhr) }, { 搜尋: '検索' });
  assert.deepEqual(urls, [['/locales/ja.json', false]]);
  const Broken = function () { this.open = () => {}; this.send = () => { throw new Error('offline'); }; };
  assert.deepEqual({ ...i18n.loadDict('ko', Broken) }, {});
  urls.length = 0;
  i18n.loadDict('en', Xhr, '/v/locales/en.abc123.json');
  assert.deepEqual(urls, [['/v/locales/en.abc123.json', false]], '部署後讀帶雜湊的字典');
});

// 極簡 DOM：只實作 i18n.js 會用到的部分。
function fakeElement(attrs = {}, text = '') {
  const el = { attrs: { ...attrs }, textContent: text, listeners: {}, open: false,
    getAttribute: name => (name in el.attrs ? el.attrs[name] : null),
    setAttribute: (name, value) => { el.attrs[name] = String(value); },
    addEventListener: (type, fn) => { el.listeners[type] = fn; } };
  return el;
}

test('選單：標出目前語系；點別的語系會存起來並重新整理，之後文字換成該語系', () => {
  const buttons = i18n.LANGS && Object.keys(i18n.LANGS).map(lang => fakeElement({ 'data-lang': lang }));
  const cur = fakeElement();
  const menu = fakeElement();
  menu.querySelector = sel => (sel === '.lang-cur' ? cur : { focus() {} });
  menu.querySelectorAll = () => buttons;
  menu.contains = () => true;
  const label = fakeElement({ 'data-i18n': '' }, '搜尋');
  const input = fakeElement({ 'data-i18n-attr': 'placeholder', placeholder: '搜尋卡名' });
  const doc = { getElementById: () => menu, addEventListener() {}, querySelector: () => null,
    querySelectorAll: sel => (sel === '[data-i18n]' ? [label] : sel === '[data-i18n-attr]' ? [input] : []) };

  let saved = null; let reloads = 0;
  const storage = { getItem: () => saved, setItem: (k, v) => { saved = v; } };
  const zh = i18n.create({ lang: i18n.detect(storage) });
  zh.apply(doc);
  i18n.bindMenu(doc, zh, lang => i18n.setLang(lang, storage, () => { reloads += 1; }));
  assert.equal(label.textContent, '搜尋');
  assert.equal(cur.textContent, '繁中');
  assert.equal(buttons[0].attrs['aria-current'], 'true');

  buttons.find(b => b.attrs['data-lang'] === 'en').listeners.click();
  assert.equal(saved, 'en');
  assert.equal(reloads, 1);

  // 重新整理後：依存下的語系載入字典並翻譯靜態文字
  const en = i18n.create({ lang: i18n.detect(storage), dict: { 搜尋: 'Search', 搜尋卡名: 'Search card names' } });
  en.apply(doc);
  assert.equal(label.textContent, 'Search');
  assert.equal(input.attrs.placeholder, 'Search card names');
});

test('關於頁、隱私頁與頁尾：不改 index.html 結構，以文字節點翻譯並保留內部連結與英文專有名詞', () => {
  assert.deepEqual(
    keysFromInfoPages('<section class="info-page"><h2>隱私說明</h2><p>請寄信到 <a href="mailto:a@b.c">a@b.c</a>。</p></section><footer class="brand-footer"><b>好卡在 CardSeek</b><a href="/?view=privacy#terms">使用條款</a></footer>'),
    ['隱私說明', '請寄信到', '好卡在 CardSeek', '使用條款']
  );
  const titleText = { nodeType: 3, nodeValue: '隱私說明' };
  const leadText = { nodeType: 3, nodeValue: '請寄信到 ' };
  const mailText = { nodeType: 3, nodeValue: 'contact@cardseektcg.com' };
  const link = { nodeType: 1, childNodes: [mailText] };
  const p = { nodeType: 1, childNodes: [leadText, link, { nodeType: 3, nodeValue: '。' }] };
  const section = { nodeType: 1, childNodes: [{ nodeType: 1, childNodes: [titleText] }, p] };
  const footerText = { nodeType: 3, nodeValue: '使用條款' };
  const footer = { nodeType: 1, childNodes: [{ nodeType: 1, childNodes: [footerText] }] };
  const doc = {
    querySelector: () => null,
    querySelectorAll: sel => (sel === '.info-page, #aboutIntro, .beta-guidance, #coverageStatus, .brand-showcase' ? [section] : sel === 'footer.brand-footer' ? [footer] : [])
  };
  const sc = i18n.create({ lang: 'zh-CN', dict: { 隱私說明: '隐私说明', 請寄信到: '请发邮件至', 使用條款: '使用条款' } });
  sc.apply(doc);
  assert.equal(titleText.nodeValue, '隐私说明');
  assert.equal(leadText.nodeValue, '请发邮件至 ');
  assert.equal(mailText.nodeValue, 'contact@cardseektcg.com');
  assert.equal(footerText.nodeValue, '使用条款');
  assert.equal(p.childNodes[1], link);
});

test('index.html：i18n.js 在其他程式之前載入，頁首有五個語言選項，/locales/ 在白名單內', () => {
  const at = html.indexOf('<script src="/i18n.js"></script>');
  assert.ok(at > 0 && at < html.indexOf('<script src="/ui-actions.js">'));
  assert.ok(html.indexOf('id="langMenu"') < html.indexOf('</header>'));
  for (const [lang, { label }] of Object.entries(i18n.LANGS)) assert.ok(html.includes(`data-lang="${lang}"`) && html.includes(label), lang);
  for (const lang of LOCALES) assert.ok(isPublicStaticPath(`/locales/${lang}.json`), lang);
  assert.ok(!isPublicStaticPath('/locales/xx.json'));
});

test('幣值：非繁中用當日匯率換成當地幣值，繁中或缺匯率照舊 NT$；匯率存一天', () => {
  const rates = { TWD: 1, JPY: 0.2, USD: 32, KRW: 0.025, CNY: 4.5 };
  assert.equal(i18n.makeMoney('zh-TW', rates)(1234), 'NT$ 1,234');
  assert.equal(i18n.makeMoney('zh-TW', rates)(1234, true), 'NT$1,234');
  assert.equal(i18n.makeMoney('ja', rates)(1000), '￥5,000');
  assert.equal(i18n.makeMoney('en', rates)(1000), '$31.25');
  assert.equal(i18n.makeMoney('ko', rates)(1000), '₩40,000');
  assert.equal(i18n.makeMoney('zh-CN', rates)(900), '¥200');
  assert.equal(i18n.makeMoney('zh-CN', { USD: 32 })(900), 'NT$ 900');
  assert.equal(i18n.makeMoney('en', rates)(null), '');

  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  let calls = 0;
  class Xhr { open(m, url) { this.url = url; } send() { calls++; this.status = 200; this.responseText = JSON.stringify({ data: { rates } }); } }
  assert.equal(i18n.loadRates('zh-TW', storage, Xhr, 0), null);
  assert.equal(JSON.stringify(i18n.loadRates('ja', storage, Xhr, 0)), JSON.stringify(rates));
  assert.equal(JSON.stringify(i18n.loadRates('ja', storage, Xhr, 1000)), JSON.stringify(rates));
  assert.equal(calls, 1);
  i18n.loadRates('ja', storage, Xhr, 864e5 + 1);
  assert.equal(calls, 2);
});

test('幣值：小價錢不會變成 0；伺服器回估算備用匯率時不存一天', () => {
  const rates = { TWD: 1, JPY: 0.2, CNY: 4.5 };
  assert.equal(i18n.makeMoney('zh-CN', rates)(1), '¥0.22');
  assert.equal(i18n.makeMoney('zh-CN', rates)(900), '¥200');
  assert.equal(i18n.makeMoney('ja', rates)(1), '￥5');
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  class Xhr { open() {} send() { this.status = 200; this.responseText = JSON.stringify({ data: { rates, source: 'fallback' } }); } }
  assert.equal(JSON.stringify(i18n.loadRates('ja', storage, Xhr, 0)), JSON.stringify(rates));
  assert.equal(store.size, 0);
});

test('localName：卡名依介面語系（日 日→英、英 英→日、韓 韓→英→日），中文介面回空字串讓呼叫端用中文', () => {
  const { localName } = i18nModule.exports;
  const card = { nameZh: '拉魯拉絲', nameJa: 'ラルトス', nameEn: 'Ralts' };
  assert.equal(localName('ja', card), 'ラルトス');
  assert.equal(localName('en', card), 'Ralts');
  assert.equal(localName('ko', card), 'Ralts');
  assert.equal(localName('zh-TW', card), '');
  assert.equal(localName('zh-CN', card), '');
  assert.equal(localName('ja', { nameZh: '爆獸', nameEn: 'Typhlosion δ' }), 'Typhlosion δ', '沒日文名退英文');
  assert.equal(localName('en', { nameZh: '巧鍛匠', nameJa: ' ' }), '', '都沒有就回空字串，呼叫端退回中文');
});

test('頁首讀屏名稱包含畫面上的字：五個語系的品牌、語言與跳至價格', async () => {
  const visible = html.match(/<a class="brand"[^>]*>.*?<span><b>(.*?)<\/b> <i>(.*?)<\/i>/).slice(1).join(' ');
  const label = html.match(/<a class="brand"[^>]*aria-label="([^"]+)"/)[1];
  for (const lang of LOCALES) assert.ok((await readLocale(lang))[label].includes(visible), `${lang}: ${label}`);
  // 名稱直接取自內容，畫面文字換語言時不會對不上
  for (const tag of [html.match(/<summary id="langBtn"[^>]*>/)[0], html.match(/<button[^>]*data-detail-jump[^>]*>/)[0]]) assert.doesNotMatch(tag, /aria-label="/);
});
