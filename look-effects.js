// 互動動效：全息閃光、收藏迸發、價格圖畫入、捲動進場、開卡轉場、手機傾斜、換頁轉場。樣式在 look-effects.css。
// 全部從外面掛：事件委派＋一個 MutationObserver，不改既有渲染程式。動效三道閘門與全站一致：
// prefers-reduced-motion、(hover:hover) and (pointer:fine)（桌面懸停）、html[data-cs-paused]（使用者的暫停開關）。
(() => {
  const doc = document, root = doc.documentElement;
  const t = key => (typeof I18N !== 'undefined' && I18N.t ? I18N.t(key) : key);
  const reduceMQ = matchMedia('(prefers-reduced-motion: reduce)'), fineMQ = matchMedia('(hover: hover) and (pointer: fine)');
  const coarseMQ = matchMedia('(pointer: coarse)'), touchMQ = matchMedia('(hover: none)');
  const motionOK = () => !reduceMQ.matches && !root.hasAttribute('data-cs-paused');
  const make = (tag, cls) => { const n = doc.createElement(tag); n.className = cls; n.setAttribute('aria-hidden', 'true'); return n; };
  const find = (node, sel) => [...(node.matches(sel) ? [node] : []), ...node.querySelectorAll(sel)];
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const EASE = 'cubic-bezier(.23,1,.32,1)';

  // ---- 1. 高稀有度卡的全息閃光 ----
  // 只疊在 .art 上的一層；桌面游標位置、觸控的一次斜掃都只動 CSS 變數與 transform／opacity。
  const sweepIO = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    sweepIO.unobserve(entry.target);
    if (motionOK()) entry.target.classList.add('fx-sweep');
  }), { threshold: .6 }) : null;
  function holo(card) {
    if (card.classList.contains('card-list') || card.querySelector('.fx-holo-layer')) return;
    const art = card.querySelector('.art');
    if (!art || card.querySelector('.card-rarity')?.dataset.tier !== 'top') return;
    art.append(make('span', 'fx-holo-layer'));
    card.classList.add('fx-holo');
    if (touchMQ.matches) sweepIO?.observe(card);
  }
  let hovered = null, artRect = null, holoFrame = 0, px = 0, py = 0;
  const paintHolo = () => {
    holoFrame = 0;
    if (!hovered) return;
    artRect ||= hovered.querySelector('.art').getBoundingClientRect();
    hovered.style.setProperty('--fx-x', clamp((px - artRect.left) / artRect.width * 100, 0, 100).toFixed(1) + '%');
    hovered.style.setProperty('--fx-y', clamp((py - artRect.top) / artRect.height * 100, 0, 100).toFixed(1) + '%');
  };
  doc.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || !fineMQ.matches || !motionOK()) return;
    const card = event.target.closest?.('.fx-holo') || null;
    if (card !== hovered) { hovered = card; artRect = null; }
    if (!hovered) return;
    px = event.clientX; py = event.clientY;
    holoFrame ||= requestAnimationFrame(paintHolo);
  }, { passive: true });
  addEventListener('scroll', () => { artRect = null; }, { passive: true });

  // 收藏輕震：Android 觸控回饋，不支援或被擋時安靜略過
  const buzz = () => { try { if (typeof navigator?.vibrate === 'function') navigator.vibrate(10); } catch {} };
  // ---- 2. 收藏迸發 ----
  // 用 capture 聽 click：既有按鈕會 stopPropagation，冒泡階段到不了 document。此時狀態還沒變，所以 aria-pressed="true" 代表這下是移除，不放煙火。
  const FAV = '[data-action="favorite"],[data-rail-collect],[data-watch-increment],[data-collect-act="toggle"],[data-collect-act="inc"]';
  const VIBRATE_COLLECT = '[data-action="favorite"],[data-rail-collect],[data-head-collect],[data-watch-increment],[data-collect-act="toggle"],[data-collect-act="inc"],[data-collect-act="wish"]';
  // 卡片與首頁的收藏鈕是像素寶箱：寶箱跳一下、開蓋透出金光、五道金色光芒閃兩下（約 0.5 秒）。逐格 steps(1,end)，只動 transform／opacity。
  // 放在 body 上：卡牆收藏後按鈕會換成「− 1 ＋」，動畫不能掛在會被重畫的按鈕裡。
  const CHEST = '[data-action="favorite"],[data-rail-collect],[data-head-collect]';
  const RAYS = [[-1, -20, 0], [-13, -16, -45], [11, -16, 45], [-19, -8, -75], [17, -8, 75]];
  const pix = (node, frames, duration, delay = 0) => node.animate(frames.map(([offset, keyframe]) => ({ offset, easing: 'steps(1,end)', ...keyframe })), { duration, delay, fill: 'both' });
  function chestPop(button) {
    const rect = button.getBoundingClientRect(), wrap = make('div', 'fx-burst');
    wrap.style.left = Math.round(rect.left + rect.width / 2) + 'px'; wrap.style.top = Math.round(rect.top + rect.height / 2) + 'px';
    const glow = make('span', 'fx-chest-glow'), base = make('span', 'fx-chest-base'), lid = make('span', 'fx-chest-lid');
    wrap.append(glow, base, lid);
    const y = px => ({ transform: `translateY(${px}px)` });
    pix(base, [[0, y(2)], [.16, y(-2)], [.54, y(0)], [1, y(0)]], 460);
    pix(lid, [[0, y(2)], [.16, y(-6)], [.54, y(-2)], [.74, y(0)], [1, y(0)]], 460);
    pix(glow, [[0, { opacity: 0 }], [.16, { opacity: 1, transform: 'translateY(-2px)' }], [.54, { opacity: 0 }], [1, { opacity: 0 }]], 460);
    for (const [x, top, deg] of RAYS) {
      const ray = make('span', 'fx-chest-ray');
      ray.style.left = x + 'px'; ray.style.top = top + 'px'; ray.style.transform = `rotate(${deg}deg)`;
      wrap.append(ray);
      pix(ray, [[0, { opacity: 0 }], [.01, { opacity: 1 }], [.35, { opacity: 0 }], [.5, { opacity: 1 }], [.85, { opacity: 1 }], [1, { opacity: 0 }]], 440, 60);
    }
    doc.body.append(wrap);
    button.classList.add('fx-chest-src'); // 首頁的按鈕不會重畫：動畫期間先藏起它自己的寶箱，免得疊成兩個
    setTimeout(() => { wrap.remove(); button.classList.remove('fx-chest-src'); }, 520);
  }
  function burst(button) {
    if (button.matches(CHEST)) return chestPop(button);
    const rect = button.getBoundingClientRect(), wrap = make('div', 'fx-burst'), star = make('span', 'fx-burst-star');
    wrap.style.left = rect.left + rect.width / 2 + 'px'; wrap.style.top = rect.top + rect.height / 2 + 'px';
    star.textContent = '★'; wrap.append(star);
    star.animate([{ transform: 'scale(.6)', opacity: .9 }, { transform: 'scale(1.9)', opacity: 0 }], { duration: 480, easing: EASE, fill: 'forwards' }); // forwards: 不然 480ms 播完到 650ms 移除前，星星會彈回不透明閃一下
    for (let i = 0; i < 8; i++) {
      const dot = make('span', 'fx-burst-dot'), angle = (i / 8) * Math.PI * 2 + Math.random() * .4, dist = 22 + Math.random() * 14;
      wrap.append(dot);
      dot.animate([{ transform: 'translate(0,0) scale(1)', opacity: 1 }, { transform: `translate(${(Math.cos(angle) * dist).toFixed(1)}px,${(Math.sin(angle) * dist).toFixed(1)}px) scale(.3)`, opacity: 0 }], { duration: 500, easing: EASE, fill: 'forwards' });
    }
    doc.body.append(wrap);
    // 按鈕本身若沒被重繪，也一起彈一下
    button.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.3)' }, { transform: 'scale(1)' }], { duration: 320, easing: 'cubic-bezier(.34,1.56,.64,1)' });
    setTimeout(() => wrap.remove(), 650);
  }

  // ---- 5. 開卡轉場（View Transitions）----
  // 點卡時記下卡圖；openCard 被呼叫的當下（同一個 click 內）若有記錄，就把轉場包在 openCard 外面。
  let pendingImage = null;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const popupImage = () => doc.querySelector('#detail .detail-art img') || doc.querySelector('#detail .detail-visual img');
  function wrapOpenCard() {
    const original = window.openCard;
    if (typeof original !== 'function' || original.__fx) return;
    const wrapped = function (...args) {
      const source = pendingImage; pendingImage = null;
      // WebKit：開卡轉場剛開始就換遊戲再按上一頁會讓分頁崩潰，直接開卡
      if (!source || !source.isConnected || typeof doc.startViewTransition !== 'function' || !motionOK() || doc.hidden || isWebKit()) return original.apply(this, args);
      let result, target = null, started = false;
      source.style.viewTransitionName = 'fx-card';
      let transition;
      try {
        transition = doc.startViewTransition(async () => {
          started = true;
          source.style.viewTransitionName = ''; // 舊畫面已拍好；名字必須唯一，不能和彈窗主圖同時存在
          result = original.apply(this, args);
          // openCard 先用卡牆已有的資料同步畫出卡圖；最多再等 0.5 秒（網址直開、搜尋建議沒有卡牆資料時卡圖要等 API），網路慢就放棄飛行，詳細資料照常晚點出現
          const until = Date.now() + 500;
          while (!popupImage() && Date.now() < until) await sleep(30);
          target = popupImage();
          if (target) { target.style.viewTransitionName = 'fx-card'; await Promise.race([target.decode?.().catch(() => {}), sleep(200)]); }
        });
      } catch { source.style.viewTransitionName = ''; return original.apply(this, args); }
      // 畫面沒在渲染（背景分頁、被遮住）時轉場的回呼不會跑：0.3 秒後放棄轉場，直接開卡
      setTimeout(() => { if (!started) transition.skipTransition(); }, 300);
      transition.finished.catch(() => {}).finally(() => { source.style.viewTransitionName = ''; if (target) target.style.viewTransitionName = ''; });
      return transition.updateCallbackDone.then(() => result);
    };
    wrapped.__fx = true;
    window.openCard = wrapped;
  }

  doc.addEventListener('click', event => {
    const target = event.target;
    if (!target.closest) return;
    // 5. 記卡圖（只有卡牆的開卡鈕與漲跌榜卡片）
    const hit = target.closest('[data-card-open],[data-do="openCard"]');
    if (hit && typeof doc.startViewTransition === 'function') {
      const image = (hit.closest('.card,.trend-card') || hit).querySelector('.art img,.trend-image img'), rect = image?.getBoundingClientRect();
      if (rect && rect.width && rect.bottom > 0 && rect.top < innerHeight && rect.right > 0 && rect.left < innerWidth) { pendingImage = image; wrapOpenCard(); setTimeout(() => { pendingImage = null; }, 0); }
    }
    // 2. 收藏（震動與迸發）
    const collectBtn = target.closest(VIBRATE_COLLECT);
    if (collectBtn && !collectBtn.disabled) buzz();
    const button = target.closest(FAV);
    if (button && !button.disabled && button.getAttribute('aria-pressed') !== 'true' && motionOK()) burst(button);
  }, true);

  // ---- 7. 換頁轉場（View Transitions）----
  // 點首頁遊戲格：那一格長大成整頁；返回首頁：縮回那一格；其他換頁只做短淡換。
  // run（真正換頁的程式）一定只跑一次。畫面最多停 120ms 就開演，資料晚到直接補在新畫面上。
  // 轉場中瀏覽器不讓點到底下的東西：動畫開演後一按下就跳過動畫，再點一次就點得到。
  const TURN = { open: 280, close: 220 };
  const landingTile = id => [...doc.querySelectorAll('body[data-view="landing"] #channels .channel')].find(n => n.dataset.ip === id);
  const topBar = () => doc.querySelector('header.top')?.getBoundingClientRect().bottom || 0;
  const onScreen = node => { const box = node?.getBoundingClientRect(); return Boolean(box?.width && box.bottom > topBar() && box.top < innerHeight); };
  let turning = null, playing = null, press = { t: -1e9, x: 0, y: 0 }, opened = press, twice = false, tapped = '', named = null;
  const nameTile = node => { if (named) named.style.viewTransitionName = ''; named = node; if (node) node.style.viewTransitionName = 'fx-tile'; }; // 名字同時只能有一格
  const pageNow = () => doc.body.dataset.view + doc.body.dataset.game;
  const isWebKit = () => {
    const ua = typeof navigator === 'object' ? String(navigator.userAgent || '') : '';
    return /AppleWebKit/i.test(ua) && !/Chrome|Chromium|Edg\/|EdgA|OPR|Android/i.test(ua);
  };
  function pageTurn(run, { kind = 'fade', id = '' } = {}) {
    let tile = kind === 'open' || (kind === 'tap' && tapped === id) ? landingTile(id) : null;
    tapped = '';
    if (!motionOK() || doc.hidden || typeof doc.startViewTransition !== 'function') return run();
    // WebKit 在換頁或按上一頁且卡牆高度／狀態劇變時呼叫 startViewTransition 會造成分頁進程崩潰，直接換頁不套轉場
    if (isWebKit()) return run();
    if (kind !== 'close') kind = onScreen(tile) ? 'open' : 'fade';
    let bar = topBar(), started = false;
    nameTile(kind === 'open' ? tile : null);
    root.dataset.fxTurn = kind; delete root.dataset.fxNew;
    return new Promise((resolve, reject) => {
      const from = pageNow();
      const turn = turning = doc.startViewTransition(async () => {
        started = true;
        if (turning === turn) { nameTile(null); root.dataset.fxNew = ''; } // 新畫面換另一個名字拍，新舊兩張才能各自縮放
        try { resolve(run()); } catch (error) { reject(error); return; }
        const until = Date.now() + 120, shown = () => pageNow() !== from && (kind !== 'open' || doc.querySelector('#selectedProduct.open .selected-product-art'));
        while (turning === turn && !shown() && Date.now() < until) await sleep(16);
        if (turning !== turn) return; // 已經又換頁：這次不演
        if (pageNow() === from) { turn.skipTransition(); return; } // 換頁作廢或畫面還沒換：沒東西可演
        if (kind === 'open') bar = topBar();
        if (kind === 'close') {
          tile = landingTile(id);
          if (onScreen(tile)) nameTile(tile); else { root.dataset.fxTurn = kind = 'fade'; }
        }
      });
      // 畫面沒在渲染（被遮住的分頁）時回呼不會跑：0.8 秒後放棄轉場，直接換頁（慢手機拍舊畫面就要 0.3 秒以上，不能更短）
      setTimeout(() => { if (!started) turn.skipTransition(); }, 800);
      turn.ready.then(() => { playing = turn; if (kind !== 'fade') zoomTile(kind, bar); }).catch(() => {});
      turn.updateCallbackDone.catch(() => {});
      turn.finished.catch(() => {}).finally(() => { if (playing === turn) playing = null; if (turning === turn) { nameTile(null); turning = null; delete root.dataset.fxTurn; delete root.dataset.fxNew; } });
    });
  }
  // 遊戲頁的快照（頂欄另外拍，不跟著縮放）在「整頁」和「那一格」之間縮放。外框縮放、內容反向縮放，等於裁切；
  // 只動 transform 和 opacity，卡牆正在載入、主執行緒很忙時也照樣順。位置讀瀏覽器算好的格子快照，手機網址列高度不會算錯。
  function zoomTile(kind, bar) {
    const open = kind === 'open', duration = TURN[kind], page = open ? 'fx-new' : 'fx-old', under = open ? 'fx-old' : 'fx-new';
    const at = getComputedStyle(root, '::view-transition-group(fx-tile)'), all = getComputedStyle(root, `::view-transition-group(${page})`);
    const box = new DOMMatrix(at.transform), w = parseFloat(at.width), h = parseFloat(at.height), W = parseFloat(all.width), H = parseFloat(all.height);
    if (!(w && h && W && H)) return;
    const frame = [], inner = [], STEPS = 20;
    for (let i = 0; i <= STEPS; i++) {
      const eased = 1 - (1 - i / STEPS) ** 3, p = open ? eased : 1 - eased, mix = (from, to) => from + (to - from) * p;
      const width = mix(w, W), height = mix(h, H - bar), k = width / W * H / height;
      frame.push({ transform: `translate(${mix(box.e, 0)}px,${mix(box.f, bar)}px) scale(${width / W},${height / H})` });
      inner.push({ transform: `translateY(${-bar * k}px) scaleY(${k})` });
    }
    const parts = [], play = (part, frames, options) => {
      const run = root.animate(frames, { duration, easing: 'linear', fill: 'both', ...options, pseudoElement: `::view-transition-${part}` });
      run.pause(); parts.push(run);
    };
    const show = [{ opacity: 0 }, { opacity: 1 }], hide = [{ opacity: 1 }, { opacity: 0 }], late = { duration: 90, delay: duration - 90 };
    play(`group(${page})`, frame); play(`image-pair(${page})`, inner);
    play(`group(${page})`, open ? show : hide, open ? { duration: 90 } : late);
    play(`group(${under})`, open ? [{ opacity: 1 }, { opacity: .45 }] : [{ opacity: .45 }, { opacity: 1 }]);
    play('group(fx-tile)', open ? hide : show, open ? { duration: 110 } : late);
    requestAnimationFrame(() => requestAnimationFrame(() => parts.forEach(run => run.play()))); // 第一格畫出來才開始跑，載入再忙也不會跳掉開頭
  }
  doc.addEventListener('click', event => {
    const node = event.target.closest?.('body[data-view="landing"] #channels .channel');
    if (!node || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    opened = press; tapped = node.dataset.ip; setTimeout(() => { tapped = ''; }, 0);
  }, true);

  // 動畫播放中按下：只跳過動畫，不代替使用者點擊。
  // 點遊戲格後 0.6 秒內在同一處再按是連點：整下忽略，免得誤開新畫面上的卡片（鍵盤觸發的點擊 detail 是 0，不受影響）。
  doc.addEventListener('pointerdown', event => {
    const { timeStamp: t, clientX: x, clientY: y } = event;
    twice = t - opened.t < 600 && Math.hypot(x - opened.x, y - opened.y) < 24;
    press = { t, x, y };
    if (playing && event.target === root && !twice) playing.skipTransition();
  }, true);
  window.addEventListener('click', event => {
    if (twice && event.detail) { event.stopImmediatePropagation(); event.preventDefault(); }
    twice = false;
  }, true);

  // ---- 3. 價格圖畫入 ----
  // 圖還沒捲進視窗時不演（等它真的看得到），每張圖只演一次；hover、換範圍重畫都不會再演。
  const charts = new WeakSet();
  const chartIO = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    chartIO.unobserve(entry.target);
    // 圖一出現 price-timeline 的 ResizeObserver 會重畫一次路徑；等兩個畫面再取路徑，才不會畫在即將被換掉的節點上
    requestAnimationFrame(() => requestAnimationFrame(() => drawIn(entry.target)));
  }), { threshold: .3 }) : null;
  function drawIn(chart) {
    if (!chart.isConnected || !motionOK()) return;
    chart.querySelectorAll('.ptl-line,.ptl-past').forEach(path => {
      const len = path.getTotalLength?.();
      if (len) path.animate([{ strokeDasharray: len, strokeDashoffset: len }, { strokeDasharray: len, strokeDashoffset: 0 }], { duration: 700, easing: 'cubic-bezier(.4,0,.2,1)' });
    });
    chart.querySelector('.ptl-area')?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 700, easing: 'ease-out' });
    const big = (chart.closest('[data-price-trend]') || chart.closest('[data-price-body]') || doc).querySelector('.ptl-big');
    if (big) countUp(big);
  }
  // 數字 0 → 原值；結尾還原成當初渲染的原字串。中途 price-timeline 自己改了字（使用者開始拖動）就讓位。
  function countUp(big) {
    const text = big.textContent, match = /^(\D*)(\d[\d,]*)(\D*)$/.exec(text), total = match && Number(match[2].replace(/,/g, ''));
    if (!match || !(total > 0)) return;
    let written = text; const t0 = performance.now();
    const step = now => {
      if (!big.isConnected || big.textContent !== written) return;
      const k = Math.min((now - t0) / 600, 1);
      written = k < 1 ? match[1] + Math.round(total * (1 - (1 - k) ** 3)).toLocaleString('en-US') + match[3] : text;
      big.textContent = written;
      if (k < 1) requestAnimationFrame(step);
    };
    big.textContent = written = match[1] + '0' + match[3];
    requestAnimationFrame(step);
  }

  // ---- 4. 捲動進場 ----
  // 卡牆的卡已由 look-motion.js 處理（html.look-motion），這裡只在沒有它時才接手，避免兩套動畫疊在一起。
  const REVEAL = '.band-tile,.trend-card,#eventsSection li' + (root.classList.contains('look-motion') ? '' : ',#cards .card');
  const seen = new Set(), keyOf = n => n.dataset?.id ? 'b:' + n.dataset.kind + n.dataset.id + n.dataset.game : n.dataset?.arg ? 't:' + n.dataset.arg : n.textContent.trim().slice(0, 80);
  const strip = n => { n.classList.remove('fx-pre', 'fx-in'); n.style.removeProperty('--fx-d'); };
  const revealIO = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
    entries.filter(entry => entry.isIntersecting).sort((a, b) => a.target.compareDocumentPosition(b.target) & 4 ? -1 : 1).forEach((entry, i) => {
      const n = entry.target, delay = Math.min(i, 12) * 40;
      revealIO.unobserve(n);
      if (!n.isConnected || !n.classList.contains('fx-pre')) return;
      n.style.setProperty('--fx-d', delay + 'ms');
      n.classList.replace('fx-pre', 'fx-in');
      setTimeout(() => strip(n), delay + 420);
    });
  }, { rootMargin: '0px 0px 40px 0px' }) : null;
  function reveal(n) {
    const key = keyOf(n);
    if (!key || seen.has(key)) return;
    seen.add(key);
    n.classList.add('fx-pre'); // 在 MutationObserver 的微任務裡、首次繪製之前加上，不會閃一下
    revealIO.observe(n);
  }

  // ---- 6. 手機陀螺儀傾斜與放大層自動擺動 ----
  // 詳細頁與放大檢視共用同一套陀螺儀與權限按鈕，避免重複監聽 deviceorientation。
  const MAX = 12;
  let gyro = null, sway = null, zoomPrepTimer = 0;
  const zoomNode = () => doc.getElementById('cardZoom');
  const zoomOpen = () => Boolean(zoomNode()?.classList.contains('open'));
  const zoomBusy = () => { const z = zoomNode(); return Boolean(z && (z.classList.contains('is-dragging') || z.querySelector('.card-zoom-viewport.is-zoomed'))); };
  const surface = () => zoomOpen() ? doc.querySelector('#cardZoom .card-zoom-canvas') : doc.querySelector('#detail .tilt-card-surface');
  const clearSurface = s => { if (s) ['--tilt-x', '--tilt-y', '--shine-x', '--shine-y', '--shine-opacity'].forEach(name => s.style.removeProperty(name)); };
  const paintTilt = (s, tx, ty) => {
    s.style.setProperty('--tilt-x', tx.toFixed(2) + 'deg'); s.style.setProperty('--tilt-y', ty.toFixed(2) + 'deg');
    s.style.setProperty('--shine-x', (50 + ty / MAX * 50).toFixed(1) + '%'); s.style.setProperty('--shine-y', (50 - tx / MAX * 50).toFixed(1) + '%');
    s.style.setProperty('--shine-opacity', '.38');
  };
  const syncTiltButtons = () => doc.querySelectorAll('.fx-tilt-btn').forEach(b => b.setAttribute('aria-pressed', String(!!gyro)));
  function swayStop() {
    if (!sway) return;
    cancelAnimationFrame(sway.frame);
    sway = null;
    if (!gyro) clearSurface(doc.querySelector('#cardZoom .card-zoom-canvas'));
  }
  function swayStart() {
    if (!motionOK() || sway || gyro || !zoomOpen()) return;
    const t0 = performance.now();
    const sObj = sway = { frame: 0 };
    const loop = now => {
      if (sway !== sObj) return;
      if (!motionOK() || !zoomOpen()) return swayStop();
      sObj.frame = requestAnimationFrame(loop);
      const s = doc.querySelector('#cardZoom .card-zoom-canvas');
      if (!s) return;
      if (zoomBusy()) return clearSurface(s);
      paintTilt(s, Math.sin((now - t0) / 1400) * 4, Math.sin((now - t0) / 900) * 9);
    };
    sObj.frame = requestAnimationFrame(loop);
  }
  function gyroStop() {
    if (!gyro) return;
    removeEventListener('deviceorientation', gyro.onMove);
    cancelAnimationFrame(gyro.frame);
    clearTimeout(gyro.fallbackTimer);
    clearSurface(doc.querySelector('#detail .tilt-card-surface'));
    clearSurface(doc.querySelector('#cardZoom .card-zoom-canvas'));
    gyro = null; syncTiltButtons();
  }
  function gyroStart(opts = {}) {
    swayStop();
    if (gyro) gyroStop();
    const g = gyro = { b0: null, g0: null, tx: 0, ty: 0, cx: 0, cy: 0, frame: 0, gotData: false, fallbackTimer: 0 };
    // 第一筆讀數當作「正對」；基準線慢慢跟著手的姿勢走，所以換個握法也不會卡在最大角度
    g.onMove = event => {
      if (event.beta == null || event.gamma == null) return;
      g.gotData = true;
      if (g.b0 == null) { g.b0 = event.beta; g.g0 = event.gamma; }
      g.b0 += (event.beta - g.b0) * .005; g.g0 += (event.gamma - g.g0) * .005;
      g.tx = clamp((event.beta - g.b0) * .5, -MAX, MAX); g.ty = clamp((event.gamma - g.g0) * .5, -MAX, MAX);
    };
    const tick = () => {
      if (gyro !== g) return;
      g.frame = requestAnimationFrame(tick);
      if (!motionOK()) return gyroStop();
      g.cx += (g.tx - g.cx) * .12; g.cy += (g.ty - g.cy) * .12;
      const s = surface();
      if (!s) return;
      if (zoomOpen() && zoomBusy()) return clearSurface(s);
      paintTilt(s, g.cx, g.cy);
    };
    addEventListener('deviceorientation', g.onMove);
    g.frame = requestAnimationFrame(tick);
    if (opts.fallbackToSway) {
      // 裝置沒有陀螺儀感測器時退回輕柔自動擺動，不讓畫面靜止
      g.fallbackTimer = setTimeout(() => { if (gyro === g && !g.gotData && zoomOpen()) { gyroStop(); swayStart(); } }, 900);
    }
    syncTiltButtons();
  }
  function buildTiltButton(mode) {
    const button = doc.createElement('button');
    button.type = 'button'; button.className = mode === 'zoom' ? 'fx-tilt-btn card-zoom-tilt' : 'fx-tilt-btn'; button.textContent = t('傾斜卡片'); button.setAttribute('aria-pressed', String(!!gyro));
    // requestPermission（iOS）必須在使用者點擊的同一次事件裡呼叫，所以只出現在這個 click 處理器內
    button.addEventListener('click', async () => {
      if (gyro) return gyroStop();
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        let answer = 'denied';
        try { answer = await DeviceOrientationEvent.requestPermission(); } catch {}
        if (answer !== 'granted') { button.textContent = t('未取得傾斜權限'); return; }
        try { sessionStorage.setItem('csGyro', '1'); } catch {}
      }
      gyroStart({ fallbackToSway: mode === 'zoom' });
      if (mode === 'zoom') button.hidden = true;
    });
    return button;
  }
  function addTiltButton() {
    if (!coarseMQ.matches || typeof DeviceOrientationEvent === 'undefined' || doc.querySelector('#detail .fx-tilt-btn')) return;
    const art = doc.querySelector('#detail .detail-art');
    if (!art) return;
    (art.closest('.detail-visual-stage') || art).append(buildTiltButton('detail'));
  }
  function stopZoomTilt() {
    clearTimeout(zoomPrepTimer); zoomPrepTimer = 0;
    swayStop();
    if (gyro) gyroStop();
  }
  function prepZoomTilt() {
    clearTimeout(zoomPrepTimer); zoomPrepTimer = 0;
    swayStop();
    if (!zoomOpen() || !motionOK() || !(coarseMQ.matches || touchMQ.matches)) return;
    const canGyro = typeof DeviceOrientationEvent !== 'undefined' && window.isSecureContext !== false;
    const needAsk = canGyro && typeof DeviceOrientationEvent.requestPermission === 'function';
    let granted = false;
    try { granted = sessionStorage.getItem('csGyro') === '1'; } catch {}
    if (canGyro && (!needAsk || granted)) {
      zoomPrepTimer = setTimeout(() => { if (zoomOpen() && motionOK()) gyroStart({ fallbackToSway: true }); }, 480);
      return;
    }
    const slot = doc.querySelector('#cardZoom .card-zoom-aux');
    if (canGyro && needAsk && slot && !slot.querySelector('.fx-tilt-btn')) slot.prepend(buildTiltButton('zoom'));
    zoomPrepTimer = setTimeout(() => { if (zoomOpen() && motionOK() && !gyro) swayStart(); }, 480);
  }
  window.CardScopeEffects = { motionOK, buzz, pageTurn, gyroStart, gyroStop, prepZoomTilt, stopZoomTilt };
  const modal = doc.getElementById('modal');
  if (modal) new MutationObserver(() => { if (!modal.classList.contains('open')) gyroStop(); }).observe(modal, { attributes: true, attributeFilter: ['class'] });

  // ---- 掃描新插入的節點（卡牆、系列帶、漲跌榜、時事、價格圖、彈窗都是 JS 後來才畫的）----
  new MutationObserver(records => {
    let inDetail = false;
    for (const record of records) {
      if (!inDetail && record.target.closest?.('#detail')) inDetail = true;
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        find(node, '.card').forEach(card => { if (card.closest('#cards')) holo(card); });
        if (revealIO && motionOK()) find(node, REVEAL).forEach(reveal);
        if (chartIO) find(node, '.ptl-chart').forEach(chart => { if (!charts.has(chart)) { charts.add(chart); chartIO.observe(chart); } });
      }
    }
    if (inDetail) addTiltButton();
  }).observe(doc.body, { childList: true, subtree: true });

  // 頁面載入時已經在的節點
  doc.querySelectorAll('#cards .card').forEach(holo);
  if (revealIO && motionOK()) doc.querySelectorAll(REVEAL).forEach(reveal);
})();
