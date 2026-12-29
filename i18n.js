// 多語介面（第一階段）：語系存在 localStorage，換語言就重新整理。第三階段改網址子路徑時，只要改 detect()。
// 字典的鍵就是繁中原文：繁中（預設）完全不載字典、畫面不變；其他語系缺鍵時退回繁中。
// 必須在 index.html 靜態標記之後、其他程式之前同步載入：它會立刻翻譯 data-i18n 元素，並提供全域 t()。
(function (root) {
  'use strict';
  const DEFAULT = 'zh-TW';
  const STORE_KEY = 'cardseek-lang';
  const LANGS = {
    'zh-TW': { label: '台灣（繁體中文）', short: '繁中', html: 'zh-Hant' },
    ja: { label: 'Japan（日本語）', short: '日本語', html: 'ja', font: 'Noto+Sans+JP' },
    en: { label: 'Global（English）', short: 'EN', html: 'en' },
    ko: { label: '한국（한국어）', short: '한국어', html: 'ko', font: 'Noto+Sans+KR' },
    'zh-CN': { label: '中国大陆（简体中文）', short: '简中', html: 'zh-Hans', font: 'Noto+Sans+SC' }
  };

  function detect(storage) {
    try {
      const saved = storage && storage.getItem(STORE_KEY);
      if (saved && Object.prototype.hasOwnProperty.call(LANGS, saved)) return saved;
    } catch { /* 無痕模式等讀不到 localStorage：用預設 */ }
    return DEFAULT;
  }

  // shortcut: 同步 XHR 會擋住頁面一下（只有非繁中才發生）；第三階段由伺服器依網址直接內嵌字典時拿掉。
  // url：部署時 prepare-worker-assets 把字典另存成帶雜湊的 /v/locales/*.json（可長期快取），對照表放在 <html data-locales>；
  // 回訪就直接從瀏覽器快取拿，同步請求不再每次回源驗證。沒有對照表（本機開發）就用原路徑。
  function loadDict(lang, Xhr, url) {
    if (lang === DEFAULT || !Xhr) return {};
    try {
      const xhr = new Xhr();
      xhr.open('GET', url || `/locales/${lang}.json`, false);
      xhr.send();
      if (xhr.status === 200) return JSON.parse(xhr.responseText) || {};
    } catch { /* 離線或字典壞掉：退回繁中 */ }
    return {};
  }

  // 價格依語系顯示幣值（使用者 12-09 決定；漲跌顏色全站維持紅漲綠跌）。rates 是 /api/exchange-rates 的「1 單位外幣＝幾元新台幣」。
  const CURRENCY = { ja: ['JPY', 'ja-JP', 0], en: ['USD', 'en-US', 2], ko: ['KRW', 'ko-KR', 0], 'zh-CN': ['CNY', 'zh-CN', 0] };
  function makeMoney(lang, rates) {
    const [code, locale, digits] = CURRENCY[lang] || [];
    const rate = code ? Number(rates && rates[code]) : 0;
    const fmt = rate > 0 ? new Intl.NumberFormat(locale, { style: 'currency', currency: code, minimumFractionDigits: digits, maximumFractionDigits: digits }) : null;
    // 不帶小數的幣別（人民幣、日圓、韓圓）遇到換算後不到 10 的小價錢，留兩位小數，免得 NT$1 變成「¥0」。
    const small = fmt && !digits ? new Intl.NumberFormat(locale, { style: 'currency', currency: code, maximumFractionDigits: 2 }) : fmt;
    // 沒有匯率（繁中、或抓不到）就照舊顯示新台幣；tight＝NT$ 與數字之間不空格（沿用各處原本的寫法）。
    return (twd, tight) => {
      const n = Number(twd);
      if (twd == null || !Number.isFinite(n)) return '';
      return fmt ? (Math.abs(n / rate) < 10 ? small : fmt).format(n / rate) : `NT$${tight ? '' : ' '}${Math.round(n).toLocaleString('en-US')}`;
    };
  }

  // shortcut: 和字典一樣用同步 XHR，匯率存 localStorage 一天；第三階段由伺服器內嵌時一起拿掉。
  const FX_KEY = 'cardseek-fx';
  function loadRates(lang, storage, Xhr, nowMs) {
    if (!CURRENCY[lang]) return null;
    try {
      const saved = JSON.parse(storage.getItem(FX_KEY) || 'null');
      if (saved && saved.rates && saved.rates[CURRENCY[lang][0]] && nowMs - saved.at < 864e5) return saved.rates;
    } catch { /* 沒存過或壞掉：重抓 */ }
    if (!Xhr) return null;
    try {
      const xhr = new Xhr();
      xhr.open('GET', '/api/exchange-rates', false);
      xhr.send();
      const data = xhr.status === 200 && JSON.parse(xhr.responseText)?.data, rates = data?.rates;
      if (!rates) return null;
      // 伺服器抓不到即時匯率時回的是估算備用表，只用這一次、不存一天。
      if (data.source !== 'fallback') try { storage.setItem(FX_KEY, JSON.stringify({ rates, at: nowMs })); } catch { /* 存不了下次再抓 */ }
      return rates;
    } catch { return null; }
  }

  function create({ lang = DEFAULT, dict = {}, rates = null } = {}) {
    const has = Object.prototype.hasOwnProperty;
    function t(key, vars) {
      let text = has.call(dict, key) && typeof dict[key] === 'string' && dict[key] ? dict[key] : key;
      if (vars) text = text.replace(/\{(\w+)\}/g, (m, name) => (has.call(vars, name) ? String(vars[name]) : m));
      return text;
    }
    // data-i18n：值留空就以目前文字為鍵；data-i18n-attr 列出要翻譯的屬性（空白分隔），以屬性原值為鍵。
    function translateTextNodes(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        const raw = node.nodeValue || '';
        const trimmed = raw.trim();
        if (trimmed && /[\u4e00-\u9fff]/.test(trimmed)) {
          const next = t(trimmed);
          if (next !== trimmed) node.nodeValue = raw.replace(trimmed, () => next);
        }
        return;
      }
      for (const child of node.childNodes || []) translateTextNodes(child);
    }
    function apply(scope) {
      if (lang === DEFAULT || !scope) return;
      for (const el of scope.querySelectorAll('[data-i18n]')) {
        const key = el.getAttribute('data-i18n') || el.textContent.trim();
        if (key) el.textContent = t(key);
      }
      // 首頁大標不能加 data-i18n：providers/seo.mjs 的 HERO_H1 靠原樣標記把它換成卡名（此時有 data-home，交給 look-showcase.js）。
      const h1 = scope.querySelector('.hero-intro h1');
      if (h1 && !h1.hasAttribute('data-home')) h1.textContent = t(h1.textContent.trim());
      // 關於頁與隱私／資料來源頁不能改 index.html 標記結構，直接走訪區塊內文字節點以原文為鍵翻譯。
      for (const el of scope.querySelectorAll('.info-page, #aboutIntro, .beta-guidance, #coverageStatus, .brand-showcase')) {
        translateTextNodes(el);
      }
      for (const el of scope.querySelectorAll('footer.brand-footer')) {
        translateTextNodes(el);
      }
      for (const el of scope.querySelectorAll('[data-i18n-attr]')) {
        for (const name of el.getAttribute('data-i18n-attr').split(/\s+/)) {
          const value = name && el.getAttribute(name);
          if (value) el.setAttribute(name, t(value));
        }
      }
    }
    function translateDom(node) {
      if (lang === DEFAULT || !node) return;
      translateTextNodes(node);
      for (const el of node.querySelectorAll?.('[title],[aria-label],[placeholder]') || []) {
        for (const name of ['title', 'aria-label', 'placeholder']) {
          const value = el.getAttribute(name);
          if (value && /[\u4e00-\u9fff]/.test(value)) {
            const trimmed = value.trim();
            const next = t(trimmed);
            if (next !== trimmed) el.setAttribute(name, next);
          }
        }
      }
    }
    return { lang, t, apply, translateDom, money: makeMoney(lang, rates), langs: LANGS, defaultLang: DEFAULT };
  }

  function setLang(lang, storage, reload) {
    if (!Object.prototype.hasOwnProperty.call(LANGS, lang)) return;
    try { storage.setItem(STORE_KEY, lang); } catch { /* 存不了也照樣切換這一頁 */ }
    reload();
  }

  // 頁首 🌐 選單：<details id="langMenu"> 內的 [data-lang] 按鈕。
  function bindMenu(doc, i18n, onPick) {
    const menu = doc.getElementById('langMenu');
    if (!menu) return;
    const current = menu.querySelector('.lang-cur');
    if (current) current.textContent = LANGS[i18n.lang].short;
    for (const btn of menu.querySelectorAll('[data-lang]')) {
      const on = btn.getAttribute('data-lang') === i18n.lang;
      btn.setAttribute('aria-current', on ? 'true' : 'false');
      btn.addEventListener('click', () => {
        if (btn.getAttribute('data-lang') === i18n.lang) { menu.open = false; return; }
        onPick(btn.getAttribute('data-lang'));
      });
    }
    doc.addEventListener('keydown', e => {
      if (e.key === 'Escape' && menu.open) { menu.open = false; menu.querySelector('summary').focus(); }
    });
    doc.addEventListener('click', e => { if (menu.open && !menu.contains(e.target)) menu.open = false; });
  }

  // 卡名／系列名依介面語系挑（使用者 12-20 定）：日文 日→英→中、英文 英→日→中、韓文 韓→英→日→中；中文介面回空字串，呼叫端照舊用中文。
  const NAME_ORDER = { ja: ['nameJa', 'nameEn'], en: ['nameEn', 'nameJa'], ko: ['nameKo', 'nameEn', 'nameJa'] };
  function localName(lang, row) {
    for (const key of NAME_ORDER[lang] || []) { const value = String(row?.[key] || '').trim(); if (value) return value; }
    return '';
  }

  const api = { LANGS, DEFAULT, STORE_KEY, detect, loadDict, loadRates, makeMoney, create, setLang, bindMenu, localName };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  let storage = null;
  try { storage = root.localStorage; } catch { /* 讀不到就用預設 */ }
  const lang = detect(storage);
  let localeUrl = null;
  try { localeUrl = JSON.parse(root.document.documentElement.dataset.locales || '{}')[lang] || null; } catch { /* 對照表壞掉就用原路徑 */ }
  const i18n = create({ lang, dict: loadDict(lang, root.XMLHttpRequest, localeUrl), rates: loadRates(lang, storage, root.XMLHttpRequest, Date.now()) });
  root.I18N = Object.assign(i18n, { setLang: next => setLang(next, storage, () => root.location.reload()) });
  root.t = i18n.t;
  root.money = i18n.money;
  root.localName = row => localName(lang, row);
  const doc = root.document;
  if (doc) {
    if (lang !== DEFAULT) {
      doc.documentElement.lang = LANGS[lang].html;
      // 日韓簡的字形要用各自的字型（look-v2.css 依 <html lang> 換 --font-cjk）；英文沿用現有字型。
      if (LANGS[lang].font) {
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.media = 'print'; // 由 index.html 的 loadFont 決定何時套用
        link.dataset.font = LANGS[lang].font.replace(/\+/g, ' ');
        link.href = `https://fonts.googleapis.com/css2?family=${LANGS[lang].font}:wght@400;500;700;900&display=swap`;
        doc.head.appendChild(link);
        root.loadFont(link);
      }
      doc.title = i18n.t(doc.title);
    }
    i18n.apply(doc);
    bindMenu(doc, i18n, root.I18N.setLang);
  }
})(typeof window !== 'undefined' ? window : globalThis);
