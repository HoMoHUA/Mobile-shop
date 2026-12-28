(() => {
  'use strict';
  const BASE = (document.querySelector('meta[name="app-base"]')?.content || '').replace(/\/$/, '');
  const appEl = document.getElementById('app');
  const toastHost = document.getElementById('toast-host');

  const FLOW_STAGES = ['pending', 'diagnosing', 'waiting_parts', 'repairing', 'ready'];
  const STAGE_COLORS = {
    pending: '#cbd5e1',
    diagnosing: '#7dd3fc',
    waiting_parts: '#fcd34d',
    repairing: '#c4b5fd',
    ready: '#6ee7b7',
    delivered: '#94a3b8',
  };

  const state = {
    user: null, shop: null, meta: null,
    orders: [], counts: {}, slaSummary: {},
    query: '', statusFilter: 'all', slaFilter: 'all', sort: 'updated_desc',
    viewMode: (typeof localStorage !== 'undefined' && localStorage.getItem('ms_view') === 'kanban') ? 'kanban' : 'grid',
    currentOrder: null, revealLock: false, searchTimer: null,
    drawerOpen: false, modalSms: null, modalReceipt: false,
    modalProbe: false, probeResult: null, probeId: '',
    selectedStatus: null,
  };

  const ICONS = {
    phone: '<svg class="icon" viewBox="0 0 24 24"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>',
    call: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
    search: '<svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    plus: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    logout: '<svg class="icon" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/></svg>',
    back: '<svg class="icon" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>',
    arrowLeft: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="m15 18-6-6 6-6"/></svg>',
    clock: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    msg: '<svg class="icon" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    print: '<svg class="icon" viewBox="0 0 24 24"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
    lock: '<svg class="icon" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    shield: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    close: '<svg class="icon" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    check: '<svg class="icon" viewBox="0 0 24 24"><path d="m20 6-11 11-5-5"/></svg>',
    wrench: '<svg class="icon" viewBox="0 0 24 24"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.3 2.3-2-2z"/></svg>',
    copy: '<svg class="icon icon-sm" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    sun: '<svg class="icon" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.1-17.1 1.4 1.4m11.4 11.4 1.4-1.4M2 12h2m16 0h2m-17.1 7.1 1.4-1.4m11.4-11.4 1.4-1.4"/></svg>',
    moon: '<svg class="icon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    refresh: '<svg class="icon" viewBox="0 0 24 24"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>',
    grid: '<svg class="icon icon-sm" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    wallet: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2"/><path d="M21 11h-6a2 2 0 0 0 0 4h6v-4z"/></svg>',
    kanban: '<svg class="icon icon-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="14" rx="1.5"/></svg>',
  };

  const DIAG_STATUS = { ok: 'سالم', warn: 'نیازمند توجه', fault: 'خراب', broken: 'شکسته', check: 'نیاز به بررسی' };
  const DIAG_LABELS = { screen: 'صفحه نمایش', touch: 'تاچ', battery: 'باتری', charging: 'سوکت شارژ', camera: 'دوربین', speaker: 'اسپیکر و میکروفون', biometric: 'FaceID / اثر انگشت', water: 'نشانه آب خوردگی' };

  function esc(val) {
    return String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtToman(num) { return Number(num || 0).toLocaleString('fa-IR') + ' تومان'; }
  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function toggleTheme() {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    try { localStorage.setItem('ms_theme', next); } catch (_) {}
    document.querySelectorAll('.js-theme-toggle').forEach((btn) => {
      btn.innerHTML = next === 'dark' ? ICONS.sun : ICONS.moon;
      btn.setAttribute('aria-label', next === 'dark' ? 'تغییر به تم روشن' : 'تغییر به تم تاریک');
    });
  }
  function toast(text, isErr = false) {
    const el = document.createElement('div');
    el.className = 'ms-toast' + (isErr ? ' is-err' : '');
    el.textContent = text;
    toastHost.appendChild(el);
    setTimeout(() => el.remove(), 3100);
  }
  function appPath(rel) { return BASE + (rel.startsWith('/') ? rel : '/' + rel); }
  function routePath() {
    let p = window.location.pathname;
    if (BASE && p.startsWith(BASE)) p = p.slice(BASE.length) || '/';
    return p;
  }
  function navigate(rel, replace = false) {
    const target = appPath(rel);
    if (replace) history.replaceState({}, '', target);
    else history.pushState({}, '', target);
    handleRoute();
  }
  async function api(rel, opts = {}) {
    const init = { credentials: 'same-origin', headers: { ...(opts.headers || {}) } };
    if (opts.method) init.method = opts.method;
    if (opts.body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(appPath(rel), init);
    let data = null;
    try { data = await res.json(); } catch (_) {}
    if (!res.ok) {
      const err = new Error(data?.detail || 'خطا در ارتباط با سرور');
      err.status = res.status;
      throw err;
    }
    return data;
  }
  async function copyText(text, okMsg = 'کپی شد') {
    try { await navigator.clipboard.writeText(text); toast(okMsg); }
    catch (_) { toast('کپی خودکار مجاز نبود؛ دستی انتخاب کنید', true); }
  }
  function brandMeta(brand) {
    const b = String(brand || '').toLowerCase();
    if (b.includes('apple')) return { cls: 'b-apple', code: 'AP' };
    if (b.includes('samsung')) return { cls: 'b-samsung', code: 'SM' };
    if (b.includes('xiaomi') || b.includes('poco') || b.includes('redmi')) return { cls: 'b-xiaomi', code: 'MI' };
    if (b.includes('huawei')) return { cls: 'b-huawei', code: 'HW' };
    if (b.includes('google') || b.includes('pixel')) return { cls: 'b-google', code: 'PX' };
    return { cls: '', code: (String(brand || 'DV').slice(0, 2)).toUpperCase() };
  }
  function nextStageOf(status) {
    const idx = FLOW_STAGES.indexOf(status);
    if (idx >= 0 && idx < FLOW_STAGES.length - 1) return FLOW_STAGES[idx + 1];
    if (status === 'ready') return 'delivered';
    return null;
  }
  function statusLabelOf(key) {
    const st = (state.meta?.statuses || []).find((x) => x.key === key);
    return st ? st.short : key;
  }
  function progressBarHtml(order) {
    const segs = [];
    for (let i = 1; i <= 5; i++) {
      let cls = 'ms-prog-seg';
      if (order.status === 'cancelled') cls += ' is-cancel';
      else if (order.status === 'delivered') cls += ' is-done';
      else if (i <= order.status_step) cls += ' is-filled';
      segs.push('<span class="' + cls + '"></span>');
    }
    return '<div class="ms-progress" aria-hidden="true">' + segs.join('') + '</div>';
  }
  function pipelineSvgBar() {
    const keys = ['pending', 'diagnosing', 'waiting_parts', 'repairing', 'ready', 'delivered'];
    const total = keys.reduce((acc, k) => acc + (state.counts[k] || 0), 0) || 1;
    let x = 0;
    const rects = keys.map((k) => {
      const n = state.counts[k] || 0;
      if (!n) return '';
      const w = (n / total) * 100;
      const el = `<rect x="${x.toFixed(2)}" y="0" width="${(w + 0.15).toFixed(2)}" height="10" fill="${STAGE_COLORS[k]}"/>`;
      x += w;
      return el;
    }).join('');
    const legend = keys.filter((k) => (state.counts[k] || 0) > 0).map((k) => `
      <button type="button" class="ms-pipe-leg-item" data-pipe-st="${k}">
        <span class="ms-dot dot-${k}"></span>
        <span>${esc(statusLabelOf(k))} (${(state.counts[k] || 0).toLocaleString('fa-IR')})</span>
      </button>`).join('');
    return `
      <div class="ms-pipe-strip">
        <div class="ms-pipe-head">
          <span>توزیع زنده مراحل سفارش ها</span>
          <span>${(state.counts.all || 0).toLocaleString('fa-IR')} پرونده</span>
        </div>
        <svg class="ms-pipe-svg" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
          <rect x="0" y="0" width="100" height="10" fill="rgba(255,255,255,0.18)"/>
          ${rects}
        </svg>
        <div class="ms-pipe-legend">${legend}</div>
      </div>`;
  }
  function paymentSvgBar(order) {
    const est = Number(order.estimated_cost || 0);
    const dep = Number(order.paid_deposit || 0);
    const pct = est > 0 ? Math.min(100, Math.max(0, Math.round((dep / est) * 100))) : 0;
    return `
      <div class="ms-pay-box">
        <div class="ms-between ms-row-wrap ms-small">
          <span>وضعیت پرداخت</span>
          <strong>${pct.toLocaleString('fa-IR')}٪ تسویه · ${fmtToman(dep)}</strong>
        </div>
        <svg class="ms-pay-svg" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label="نسبت بیعانه به برآورد">
          <rect x="0" y="0" width="100" height="8" rx="4" fill="var(--chip)"/>
          <rect x="0" y="0" width="${pct}" height="8" rx="4" fill="var(--ok)"/>
        </svg>
      </div>`;
  }
  function makeReceiptQrSvg(code) {
    let hash = 2166136261;
    for (let i = 0; i < code.length; i++) { hash ^= code.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    const cells = 11, size = 8;
    let rects = '';
    const finder = (r, c) => (r < 3 && c < 3) || (r < 3 && c >= cells - 3) || (r >= cells - 3 && c < 3);
    for (let r = 0; r < cells; r++) {
      for (let c = 0; c < cells; c++) {
        const on = finder(r, c)
          ? !((r === 1 && c === 1) || (r === 1 && c === cells - 2) || (r === cells - 2 && c === 1))
          : Boolean(((hash >>> ((r * cells + c) % 24)) ^ (r * 7 + c * 13)) & 1);
        if (on) rects += '<rect x="' + (c * size) + '" y="' + (r * size) + '" width="' + (size - 1) + '" height="' + (size - 1) + '" rx="1.5" fill="#0f172a"/>';
      }
    }
    const total = cells * size;
    return '<svg width="' + total + '" height="' + total + '" viewBox="0 0 ' + total + ' ' + total + '" role="img" aria-label="کد رهگیری">' + rects + '</svg>';
  }
  function themeBtnHtml() {
    const dk = currentTheme() === 'dark';
    return '<button type="button" class="ms-btn ms-btn-icon js-theme-toggle" aria-label="' + (dk ? 'تغییر به تم روشن' : 'تغییر به تم تاریک') + '">' + (dk ? ICONS.sun : ICONS.moon) + '</button>';
  }
  function renderFooter() {
    return `
      <footer class="ms-footer">
        <div class="ms-footer-inner">
          <span>موبایل شاپ · مدیریت امن و ایزوله سفارش های تعمیرگاه</span>
          <div class="ms-shortcuts">
            <span><span class="ms-key">/</span> جستجو</span>
            <span><span class="ms-key">K</span> کانبان</span>
            <span><span class="ms-key">N</span> جدید</span>
            <span><span class="ms-key">T</span> تم</span>
          </div>
          <span>طراحی و پیاده سازی با <span class="ms-hm7-mark">HM7 · HarmonyOS UI</span></span>
        </div>
      </footer>`;
  }
  function renderHeader(backRel = null) {
    return `
      <header class="ms-header">
        <div class="ms-header-edge" aria-hidden="true"></div>
        <div class="ms-header-inner">
          <div class="ms-capsule">
            ${backRel
              ? `<button type="button" class="ms-btn ms-btn-sm" data-nav="${esc(backRel)}">${ICONS.back}<span>لیست</span></button>`
              : `<div class="ms-brand-dot">${ICONS.wrench}</div>`}
            <div class="ms-grow">
              <div class="ms-shop-name">${esc(state.shop?.name || 'موبایل شاپ')}</div>
              <div class="ms-user-line">${esc(state.user?.full_name || '')} · ${esc(state.user?.role_label || '')}</div>
            </div>
          </div>
          <div class="ms-actions">
            ${themeBtnHtml()}
            <button type="button" class="ms-btn ms-btn-sm" id="btn-logout" aria-label="خروج">${ICONS.logout}<span class="ms-btn-label-hide-sm">خروج</span></button>
          </div>
        </div>
      </header>`;
  }
  function bindHeader() {
    document.querySelectorAll('.js-theme-toggle').forEach((b) => { b.onclick = toggleTheme; });
    document.querySelectorAll('[data-nav]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); navigate(el.getAttribute('data-nav')); }));
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) logoutBtn.addEventListener('click', async () => { try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {} state.user = null; state.shop = null; navigate('/login', true); });
  }

  function renderLoginPage(errMsg = '') {
    appEl.innerHTML = `
      <main class="ms-login-wrap">
        <div class="ms-login-grid">
          <section class="ms-login-hero">
            <div>
              <span class="ms-hero-kicker">${ICONS.shield}<span>معماری چند تعمیرگاهی امن</span></span>
              <h1 class="ms-hero-title">مدیریت دقیق سفارش های تعمیرگاه موبایل</h1>
              <p class="ms-hero-desc">رابط کاربری سریع و راست چین، نمای کارت و کانبان، جستجوی دوزبانه فارسی و انگلیسی و جداسازی کامل داده ها در بک اند.</p>
            </div>
            <div class="ms-hero-feats">
              <div class="ms-hero-feat">${ICONS.shield}<span>کنترل دسترسی سمت سرور (جلوگیری از IDOR بین تعمیرگاه ها)</span></div>
              <div class="ms-hero-feat">${ICONS.search}<span>جستجوی هوشمند اعداد فارسی و برندهای آیفون / سامسونگ / شیائومی</span></div>
              <div class="ms-hero-feat">${ICONS.kanban}<span>بورد کانبان زنده با انتقال سریع مرحله و تست ایزوله بودن</span></div>
            </div>
          </section>
          <section class="ms-login-card">
            <div class="ms-login-top">
              <div>
                <h2 class="ms-login-h">ورود به پنل</h2>
                <div class="ms-small ms-muted">موبایل شاپ · نسخه ۲ · HM7 (HarmonyOS UI)</div>
              </div>
              ${themeBtnHtml()}
            </div>
            ${errMsg ? `<div class="ms-error" role="alert">${esc(errMsg)}</div>` : ''}
            <form id="login-form" novalidate>
              <div class="ms-field"><label for="username">نام کاربری</label><input id="username" class="ms-input" autocomplete="username" placeholder="مثلاً aryan" required></div>
              <div class="ms-field"><label for="password">رمز عبور</label><input id="password" type="password" class="ms-input" autocomplete="current-password" placeholder="••••••••" required></div>
              <button type="submit" class="ms-btn ms-btn-primary ms-btn-block" id="login-submit">ورود به تعمیرگاه</button>
            </form>
            <div class="ms-demo-wrap">
              <p class="ms-demo-label">حساب های دمو (کلیک برای پر کردن فرم):</p>
              <div class="ms-demo-list">
                <button type="button" class="ms-demo-btn" data-u="aryan" data-p="Aryan@1405"><div><strong>تعمیرگاه موبایل آرین (مشهد)</strong><small>مدیر · ۱۰ سفارش نمونه (شناسه ۱ تا ۱۰)</small></div><span class="ms-demo-user ms-mono">aryan</span></button>
                <button type="button" class="ms-demo-btn" data-u="pars" data-p="Pars@1405"><div><strong>مرکز تخصصی دیجیتال پارس (تهران)</strong><small>مدیر · ۷ سفارش مجزا (شناسه ۱۱ تا ۱۷)</small></div><span class="ms-demo-user ms-mono">pars</span></button>
                <button type="button" class="ms-demo-btn" data-u="sara" data-p="Tech@1405"><div><strong>سارا کریمی — تکنسین آرین</strong><small>دسترسی فقط به سفارش های آرین</small></div><span class="ms-demo-user ms-mono">sara</span></button>
              </div>
            </div>
          </section>
        </div>
      </main>`;
    document.querySelectorAll('.js-theme-toggle').forEach((b) => { b.onclick = toggleTheme; });
    document.querySelectorAll('.ms-demo-btn').forEach((btn) => btn.addEventListener('click', () => {
      document.getElementById('username').value = btn.getAttribute('data-u');
      document.getElementById('password').value = btn.getAttribute('data-p');
      document.getElementById('login-submit').focus();
    }));
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submit = document.getElementById('login-submit');
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      if (!username || !password) return renderLoginPage('نام کاربری و رمز عبور را وارد کنید.');
      submit.disabled = true; submit.textContent = 'در حال بررسی...';
      try {
        const data = await api('/api/auth/login', { method: 'POST', body: { username, password } });
        state.user = data.user; state.shop = data.shop;
        toast(`خوش آمدید، ${data.user.full_name}`);
        navigate('/', true);
      } catch (err) { renderLoginPage(err.message); }
    });
  }

  async function loadOrders() {
    const params = new URLSearchParams();
    if (state.query.trim()) params.set('q', state.query.trim());
    if (state.statusFilter !== 'all') params.set('status', state.statusFilter);
    if (state.slaFilter !== 'all') params.set('sla', state.slaFilter);
    params.set('sort', state.sort);
    const data = await api('/api/orders?' + params.toString());
    state.orders = data.orders; state.counts = data.counts; state.slaSummary = data.sla_summary; state.meta = data.meta;
    if (data.shop) state.shop = { ...state.shop, ...data.shop };
  }

  function ordersCardsMarkup() {
    if (!state.orders.length) {
      return `<div class="ms-empty ms-span-full">
        <h3 class="ms-m0">سفارشی با این فیلتر پیدا نشد</h3>
        <p class="ms-muted ms-mt-12">می توانید به فارسی یا انگلیسی جستجو کنید (مثلاً آیفون ۱۳، سامسونگ، ۱۰۱ یا ۴ رقم آخر IMEI).</p>
        <button type="button" class="ms-btn ms-btn-primary ms-mt-12" id="btn-clear-filters">نمایش همه سفارش ها</button>
      </div>`;
    }
    return state.orders.map((o) => {
      const bm = brandMeta(o.device_brand);
      return `
        <article class="ms-card">
          <div class="ms-card-top">
            <button type="button" class="ms-code-btn" data-copy="${esc(o.order_code)}" title="کپی کد سفارش"><bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi> ${ICONS.copy}</button>
            <span class="ms-badge tone-${esc(o.status_tone)}">${esc(o.status_label)}</span>
          </div>
          <div class="ms-device-row">
            <div class="ms-monogram ${bm.cls}">${esc(bm.code)}</div>
            <div class="ms-grow">
              <h2 class="ms-device-name">${esc(o.device_brand)} ${esc(o.device_model)}</h2>
              <p class="ms-issue">${esc(o.issue_title)}</p>
            </div>
          </div>
          ${progressBarHtml(o)}
          <div class="ms-meta-grid">
            <div>مشتری: <strong>${esc(o.customer_name)}</strong></div>
            <div>تکنسین: <strong>${esc(o.technician_name || '—')}</strong></div>
            <div>تماس: <a class="ms-phone-link ms-mono" href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a></div>
            <div>سررسید: <span>${esc(o.promised_jalali)}</span></div>
          </div>
          <div class="ms-card-foot">
            <div>
              <div class="ms-price">${fmtToman(o.estimated_cost)}</div>
              <span class="ms-sla sla-${esc(o.sla.state)}">${esc(o.sla.label)}</span>
            </div>
            <div class="ms-card-acts">
              <button type="button" class="ms-btn ms-btn-icon-sm" data-quick-sms="${o.id}" title="پیش نمایش پیامک" aria-label="پیامک وضعیت">${ICONS.msg}</button>
              <a class="ms-btn ms-btn-sm" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">جزئیات</a>
            </div>
          </div>
        </article>`;
    }).join('');
  }

  function ordersKanbanMarkup() {
    return FLOW_STAGES.map((stKey) => {
      const colOrders = state.orders.filter((o) => o.status === stKey);
      const nextSt = nextStageOf(stKey);
      const cards = colOrders.length ? colOrders.map((o) => `
        <div class="ms-kb-card">
          <div class="ms-between">
            <span class="ms-code-btn"><bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi></span>
            <span class="ms-sla sla-${esc(o.sla.state)} ms-sla-inline">${esc(o.sla.label)}</span>
          </div>
          <div class="ms-kb-dev">${esc(o.device_brand)} ${esc(o.device_model)}</div>
          <div class="ms-small ms-muted">${esc(o.customer_name)} · ${esc(o.issue_title)}</div>
          <div class="ms-kb-foot">
            <a class="ms-btn ms-btn-xs" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">جزئیات</a>
            ${nextSt ? `<button type="button" class="ms-btn ms-btn-xs ms-btn-primary" data-advance-id="${o.id}" data-advance-to="${nextSt}"><span>به ${esc(statusLabelOf(nextSt))}</span>${ICONS.arrowLeft}</button>` : ''}
          </div>
        </div>`).join('') : '<div class="ms-kb-empty">خالی</div>';
      return `
        <div class="ms-kb-col">
          <div class="ms-kb-head">
            <div class="ms-kb-title"><span class="ms-dot dot-${stKey}"></span><span>${esc(statusLabelOf(stKey))}</span></div>
            <span class="ms-chip-cnt">${colOrders.length.toLocaleString('fa-IR')}</span>
          </div>
          ${cards}
        </div>`;
    }).join('');
  }

  function statusChipsMarkup() {
    const statuses = state.meta?.statuses || [];
    return [
      `<button type="button" class="ms-chip ${state.statusFilter === 'all' ? 'is-active' : ''}" data-st="all">همه <span class="ms-chip-cnt">${state.counts.all ?? 0}</span></button>`,
      ...statuses.map((st) => `<button type="button" class="ms-chip ${state.statusFilter === st.key ? 'is-active' : ''}" data-st="${st.key}">${esc(st.short)} <span class="ms-chip-cnt">${state.counts[st.key] ?? 0}</span></button>`),
    ].join('');
  }

  function renderSmsModalHtml() {
    if (!state.modalSms) return '';
    return `
      <div class="ms-scrim" id="sms-scrim"><div class="ms-modal" role="dialog" aria-modal="true">
        <div class="ms-between ms-mb-12"><h3 class="ms-h2-modal">قالب پیامک وضعیت سفارش</h3><button type="button" class="ms-btn ms-btn-sm ms-btn-icon" id="sms-close" aria-label="بستن">${ICONS.close}</button></div>
        <p class="ms-small ms-muted ms-mb-12">گیرنده: <span class="ms-mono">${esc(state.modalSms.customer_phone)}</span></p>
        <textarea id="sms-text" class="ms-textarea ms-textarea-tall" readonly>${esc(state.modalSms.message)}</textarea>
        <div class="ms-end ms-mt-12"><button type="button" class="ms-btn ms-btn-primary" id="sms-copy">${ICONS.copy}<span>کپی متن پیامک</span></button></div>
      </div></div>`;
  }

  function renderProbeModalHtml() {
    if (!state.modalProbe) return '';
    const otherHint = Number(state.shop?.id) === 1 ? '11' : '1';
    const probeIdVal = state.probeId || otherHint;
    const resHtml = state.probeResult ? `
      <div class="ms-probe-result ${state.probeResult.ok ? 'is-allowed' : 'is-blocked'}">
        <strong>HTTP ${state.probeResult.status}</strong> — ${esc(state.probeResult.detail)}
      </div>` : '';
    return `
      <div class="ms-scrim" id="probe-scrim"><div class="ms-modal" role="dialog" aria-modal="true">
        <div class="ms-between ms-mb-12"><h3 class="ms-h2-modal">تست زنده جداسازی تعمیرگاه ها (بک اند)</h3><button type="button" class="ms-btn ms-btn-sm ms-btn-icon" id="probe-close" aria-label="بستن">${ICONS.close}</button></div>
        <p class="ms-small ms-muted">تعمیرگاه فعال شما: <strong>${esc(state.shop?.name)}</strong> (<span class="ms-mono">shop_id=${esc(state.shop?.id)}</span>). شناسه سفارش تعمیرگاه دیگر را امتحان کنید (پیشنهاد: <span class="ms-mono">${otherHint}</span>) تا مسدودسازی مستقیم سمت سرور را ببینید:</p>
        <form id="probe-form" class="ms-mt-12">
          <div class="ms-field"><label for="probe-id">شناسه عددی سفارش (ID)</label><input id="probe-id" class="ms-input ms-mono" type="number" min="1" value="${esc(probeIdVal)}" required></div>
          <button type="submit" class="ms-btn ms-btn-primary ms-btn-block" id="probe-submit">${ICONS.shield}<span>ارسال درخواست واقعی به API</span></button>
        </form>
        ${resHtml}
      </div></div>`;
  }

  function bindSmsModal(rerender) {
    if (!state.modalSms) return;
    const close = () => { state.modalSms = null; rerender(); };
    document.getElementById('sms-close').addEventListener('click', close);
    document.getElementById('sms-scrim').addEventListener('click', (e) => { if (e.target.id === 'sms-scrim') close(); });
    document.getElementById('sms-copy').addEventListener('click', () => copyText(state.modalSms.message, 'متن پیامک کپی شد'));
  }

  function bindProbeModal() {
    if (!state.modalProbe) return;
    const close = () => { state.modalProbe = false; state.probeResult = null; renderOrdersPage(); };
    document.getElementById('probe-close').addEventListener('click', close);
    document.getElementById('probe-scrim').addEventListener('click', (e) => { if (e.target.id === 'probe-scrim') close(); });
    document.getElementById('probe-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('probe-id').value.trim();
      state.probeId = id;
      const res = await fetch(appPath('/api/orders/' + encodeURIComponent(id)), { credentials: 'same-origin' });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      state.probeResult = res.ok
        ? { ok: true, status: res.status, detail: `دسترسی مجاز — سفارش #${data?.order?.order_code} متعلق به همین تعمیرگاه است.` }
        : { ok: false, status: res.status, detail: data?.detail || 'دسترسی مسدود شد.' };
      renderOrdersPage();
    });
  }

  function bindOrderGridEvents() {
    document.querySelectorAll('[data-order]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); navigate('/orders/' + el.getAttribute('data-order')); }));
    document.querySelectorAll('[data-copy]').forEach((el) => el.addEventListener('click', () => copyText(el.getAttribute('data-copy'), 'کد سفارش کپی شد')));
    document.querySelectorAll('[data-quick-sms]').forEach((el) => el.addEventListener('click', async () => {
      try { state.modalSms = await api('/api/orders/' + el.getAttribute('data-quick-sms') + '/sms-template'); renderOrdersPage(); }
      catch (err) { toast(err.message, true); }
    }));
    document.querySelectorAll('[data-advance-id]').forEach((el) => el.addEventListener('click', async () => {
      const id = el.getAttribute('data-advance-id');
      const to = el.getAttribute('data-advance-to');
      el.disabled = true;
      try {
        await api(`/api/orders/${id}/status`, { method: 'PATCH', body: { status: to, note: 'انتقال سریع از بورد کانبان' } });
        toast(`به مرحله «${statusLabelOf(to)}» منتقل شد`);
        await refreshOrdersPartial();
      } catch (err) { toast(err.message, true); el.disabled = false; }
    }));
    const clearBtn = document.getElementById('btn-clear-filters');
    if (clearBtn) clearBtn.addEventListener('click', async () => {
      state.query = ''; state.statusFilter = 'all'; state.slaFilter = 'all';
      const si = document.getElementById('search-input'); if (si) si.value = '';
      await refreshOrdersPartial();
    });
  }

  function bindChipsEvents() {
    document.querySelectorAll('[data-st]').forEach((el) => el.addEventListener('click', async () => {
      state.statusFilter = el.getAttribute('data-st');
      state.slaFilter = 'all';
      await refreshOrdersPartial();
    }));
    document.querySelectorAll('[data-pipe-st]').forEach((el) => el.addEventListener('click', async () => {
      state.statusFilter = el.getAttribute('data-pipe-st');
      state.slaFilter = 'all';
      await refreshOrdersPartial();
    }));
  }

  function renderOrdersContainer() {
    return state.viewMode === 'kanban'
      ? `<section class="ms-kanban" id="orders-grid" aria-label="بورد کانبان">${ordersKanbanMarkup()}</section>`
      : `<section class="ms-orders-grid" id="orders-grid" aria-label="کارت های سفارش">${ordersCardsMarkup()}</section>`;
  }

  async function refreshOrdersPartial() {
    await loadOrders();
    const grid = document.getElementById('orders-grid');
    const chips = document.getElementById('status-chips');
    const pipeHost = document.getElementById('pipe-host');
    const slaSel = document.getElementById('sla-select');
    if (grid && chips) {
      grid.className = state.viewMode === 'kanban' ? 'ms-kanban' : 'ms-orders-grid';
      grid.innerHTML = state.viewMode === 'kanban' ? ordersKanbanMarkup() : ordersCardsMarkup();
      chips.innerHTML = statusChipsMarkup();
      if (pipeHost) pipeHost.innerHTML = pipelineSvgBar();
      if (slaSel) slaSel.value = state.slaFilter;
      bindOrderGridEvents();
      bindChipsEvents();
      const s = state.slaSummary || {};
      const elAct = document.getElementById('kpi-active');
      const elReady = document.getElementById('kpi-ready');
      const elOver = document.getElementById('kpi-overdue');
      const elRev = document.getElementById('kpi-rev');
      if (elAct) elAct.textContent = (s.active ?? 0).toLocaleString('fa-IR');
      if (elReady) elReady.textContent = (state.counts.ready ?? 0).toLocaleString('fa-IR');
      if (elOver) elOver.textContent = (s.overdue ?? 0).toLocaleString('fa-IR');
      if (elRev) elRev.textContent = fmtToman(s.revenue_ready ?? 0);
      document.getElementById('kpi-card-ready')?.classList.toggle('is-on', state.statusFilter === 'ready');
      document.getElementById('kpi-card-overdue')?.classList.toggle('is-on', state.slaFilter === 'overdue');
    } else {
      renderOrdersPage();
    }
  }

  function setViewMode(mode) {
    state.viewMode = mode;
    try { localStorage.setItem('ms_view', mode); } catch (_) {}
    renderOrdersPage();
  }

  function renderOrdersPage() {
    const s = state.slaSummary || {};
    appEl.innerHTML = `
      ${renderHeader()}
      <main class="ms-main">
        <section class="ms-stage">
          <div class="ms-stage-top">
            <div class="ms-stage-meta">
              <span class="ms-stage-pill">${ICONS.shield}<span>فضای کاری ایزوله · ${esc(state.shop?.city || '')}</span></span>
              <h1 class="ms-stage-title">${esc(state.shop?.name || 'مدیریت سفارش ها')}</h1>
              <p class="ms-stage-sub">پیگیری زنده مراحل تعمیر، کنترل سررسید و اطلاع رسانی سریع به مشتریان</p>
            </div>
            <div class="ms-stage-actions">
              <button type="button" class="ms-btn ms-btn-stage-ghost ms-btn-sm" id="btn-probe">${ICONS.shield}<span>تست جداسازی</span></button>
              <button type="button" class="ms-btn ms-btn-stage" id="btn-new-order">${ICONS.plus}<span>پذیرش جدید</span></button>
            </div>
          </div>
          <div id="pipe-host">${pipelineSvgBar()}</div>
        </section>

        <section class="ms-kpi-grid" aria-label="شاخص های کلیدی">
          <button type="button" class="ms-kpi" id="kpi-card-active">
            <div class="ms-kpi-lbl"><span>سفارش های فعال</span><span class="ms-kpi-ic ic-accent">${ICONS.wrench}</span></div>
            <div class="ms-kpi-val" id="kpi-active">${(s.active ?? 0).toLocaleString('fa-IR')}</div>
            <div class="ms-kpi-hint">نمایش همه</div>
          </button>
          <button type="button" class="ms-kpi ${state.statusFilter === 'ready' ? 'is-on' : ''}" id="kpi-card-ready">
            <div class="ms-kpi-lbl"><span>آماده تحویل</span><span class="ms-kpi-ic ic-ok">${ICONS.check}</span></div>
            <div class="ms-kpi-val is-ok" id="kpi-ready">${(state.counts.ready ?? 0).toLocaleString('fa-IR')}</div>
            <div class="ms-kpi-hint">کلیک برای فیلتر</div>
          </button>
          <button type="button" class="ms-kpi ${state.slaFilter === 'overdue' ? 'is-on' : ''}" id="kpi-card-overdue">
            <div class="ms-kpi-lbl"><span>دارای تاخیر تحویل</span><span class="ms-kpi-ic ic-danger">${ICONS.clock}</span></div>
            <div class="ms-kpi-val is-danger" id="kpi-overdue">${(s.overdue ?? 0).toLocaleString('fa-IR')}</div>
            <div class="ms-kpi-hint">کلیک برای فیلتر</div>
          </button>
          <div class="ms-kpi ms-kpi-static">
            <div class="ms-kpi-lbl"><span>مانده آماده تسویه</span><span class="ms-kpi-ic ic-warn">${ICONS.wallet}</span></div>
            <div class="ms-kpi-val is-warn" id="kpi-rev">${fmtToman(s.revenue_ready ?? 0)}</div>
            <div class="ms-kpi-hint">مجموع سفارش های آماده</div>
          </div>
        </section>

        <section class="ms-toolbar" aria-label="جستجو و فیلتر">
          <div class="ms-search-row">
            <div class="ms-search-box">
              ${ICONS.search}
              <input id="search-input" class="ms-input" type="search" inputmode="search" placeholder="جستجو: مشتری، مدل گوشی، کد یا IMEI..." value="${esc(state.query)}">
              <span class="ms-kbd ms-mono">/</span>
            </div>
            <select id="sla-select" class="ms-select" aria-label="فیلتر سررسید">
              <option value="all" ${state.slaFilter === 'all' ? 'selected' : ''}>همه سررسیدها</option>
              <option value="attention" ${state.slaFilter === 'attention' ? 'selected' : ''}>نیازمند توجه (فوری/تاخیر)</option>
              <option value="overdue" ${state.slaFilter === 'overdue' ? 'selected' : ''}>فقط دارای تاخیر</option>
            </select>
            <select id="sort-select" class="ms-select" aria-label="مرتب سازی">
              <option value="updated_desc" ${state.sort === 'updated_desc' ? 'selected' : ''}>آخرین تغییر</option>
              <option value="promised_asc" ${state.sort === 'promised_asc' ? 'selected' : ''}>نزدیک ترین سررسید</option>
              <option value="cost_desc" ${state.sort === 'cost_desc' ? 'selected' : ''}>بیشترین مبلغ</option>
              <option value="created_desc" ${state.sort === 'created_desc' ? 'selected' : ''}>جدیدترین پذیرش</option>
            </select>
            <div class="ms-view-seg" role="group" aria-label="نحوه نمایش">
              <button type="button" class="ms-view-btn ${state.viewMode === 'grid' ? 'is-active' : ''}" id="view-grid">${ICONS.grid}<span>کارت</span></button>
              <button type="button" class="ms-view-btn ${state.viewMode === 'kanban' ? 'is-active' : ''}" id="view-kanban">${ICONS.kanban}<span>کانبان</span></button>
            </div>
            <button type="button" class="ms-btn" id="btn-refresh">${ICONS.refresh}<span>به روز رسانی</span></button>
          </div>
          <div class="ms-chip-row" id="status-chips" role="tablist" aria-label="فیلتر وضعیت">${statusChipsMarkup()}</div>
        </section>

        ${renderOrdersContainer()}
      </main>
      ${renderFooter()}
      ${state.drawerOpen ? renderNewOrderDrawer() : ''}
      ${renderSmsModalHtml()}
      ${renderProbeModalHtml()}`;

    bindHeader();
    bindOrderGridEvents();
    bindChipsEvents();
    document.getElementById('btn-new-order').addEventListener('click', () => { state.drawerOpen = true; renderOrdersPage(); });
    document.getElementById('btn-probe').addEventListener('click', () => { state.modalProbe = true; state.probeResult = null; renderOrdersPage(); });
    document.getElementById('view-grid').addEventListener('click', () => setViewMode('grid'));
    document.getElementById('view-kanban').addEventListener('click', () => setViewMode('kanban'));
    document.getElementById('kpi-card-active').addEventListener('click', async () => { state.statusFilter = 'all'; state.slaFilter = 'all'; await refreshOrdersPartial(); });
    document.getElementById('kpi-card-ready').addEventListener('click', async () => { state.statusFilter = state.statusFilter === 'ready' ? 'all' : 'ready'; state.slaFilter = 'all'; await refreshOrdersPartial(); });
    document.getElementById('kpi-card-overdue').addEventListener('click', async () => { state.slaFilter = state.slaFilter === 'overdue' ? 'all' : 'overdue'; state.statusFilter = 'all'; await refreshOrdersPartial(); });
    const searchInput = document.getElementById('search-input');
    searchInput.addEventListener('input', () => {
      state.query = searchInput.value;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(refreshOrdersPartial, 180);
    });
    document.getElementById('sla-select').addEventListener('change', async (e) => { state.slaFilter = e.target.value; await refreshOrdersPartial(); });
    document.getElementById('sort-select').addEventListener('change', async (e) => { state.sort = e.target.value; await refreshOrdersPartial(); });
    document.getElementById('btn-refresh').addEventListener('click', async () => { await refreshOrdersPartial(); toast('لیست سفارش ها به روز رسانی شد'); });
    if (state.drawerOpen) bindNewOrderDrawer();
    bindSmsModal(renderOrdersPage);
    bindProbeModal();
  }

  function renderNewOrderDrawer() {
    return `
      <div class="ms-scrim" id="drawer-scrim">
        <div class="ms-modal" role="dialog" aria-modal="true" aria-labelledby="new-order-h">
          <div class="ms-between ms-mb-12"><h2 id="new-order-h" class="ms-h2-modal">ثبت پذیرش جدید</h2><button type="button" class="ms-btn ms-btn-sm ms-btn-icon" id="drawer-close" aria-label="بستن">${ICONS.close}</button></div>
          <form id="new-order-form">
            <div class="ms-grid-2">
              <div class="ms-field"><label for="no-name">نام مشتری</label><input id="no-name" class="ms-input" required></div>
              <div class="ms-field"><label for="no-phone">شماره تماس</label><input id="no-phone" class="ms-input" inputmode="tel" required></div>
              <div class="ms-field"><label for="no-brand">برند</label><input id="no-brand" class="ms-input" placeholder="Apple / Samsung" required></div>
              <div class="ms-field"><label for="no-model">مدل دستگاه</label><input id="no-model" class="ms-input" placeholder="iPhone 15" required></div>
              <div class="ms-field"><label for="no-color">رنگ</label><input id="no-color" class="ms-input"></div>
              <div class="ms-field"><label for="no-imei">۴ رقم آخر IMEI</label><input id="no-imei" class="ms-input" inputmode="numeric" maxlength="4"></div>
            </div>
            <div class="ms-field"><label for="no-issue">عنوان ایراد</label><input id="no-issue" class="ms-input" required></div>
            <div class="ms-field"><label for="no-desc">توضیحات</label><textarea id="no-desc" class="ms-textarea"></textarea></div>
            <div class="ms-grid-2">
              <div class="ms-field"><label for="no-cost">برآورد هزینه (تومان)</label><input id="no-cost" class="ms-input" type="number" inputmode="numeric" min="0" value="0"></div>
              <div class="ms-field"><label for="no-deposit">بیعانه (تومان)</label><input id="no-deposit" class="ms-input" type="number" inputmode="numeric" min="0" value="0"></div>
              <div class="ms-field"><label for="no-priority">اولویت</label><select id="no-priority" class="ms-select"><option value="normal">عادی</option><option value="urgent">فوری</option><option value="express">اکسپرس</option></select></div>
              <div class="ms-field"><label for="no-hours">مهلت تحویل (ساعت)</label><input id="no-hours" class="ms-input" type="number" inputmode="numeric" min="1" max="720" value="24"></div>
            </div>
            <div class="ms-field"><label for="no-lock">رمز یا الگوی دستگاه (اختیاری)</label><input id="no-lock" class="ms-input"></div>
            <div class="ms-end ms-mt-12"><button type="button" class="ms-btn" id="drawer-cancel">انصراف</button><button type="submit" class="ms-btn ms-btn-primary" id="no-submit">ثبت سفارش</button></div>
          </form>
        </div>
      </div>`;
  }

  function bindNewOrderDrawer() {
    const close = () => { state.drawerOpen = false; renderOrdersPage(); };
    document.getElementById('drawer-close').addEventListener('click', close);
    document.getElementById('drawer-cancel').addEventListener('click', close);
    document.getElementById('drawer-scrim').addEventListener('click', (e) => { if (e.target.id === 'drawer-scrim') close(); });
    document.getElementById('new-order-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('no-submit'); btn.disabled = true;
      try {
        const created = await api('/api/orders', { method: 'POST', body: {
          customer_name: document.getElementById('no-name').value.trim(),
          customer_phone: document.getElementById('no-phone').value.trim(),
          device_brand: document.getElementById('no-brand').value.trim(),
          device_model: document.getElementById('no-model').value.trim(),
          device_color: document.getElementById('no-color').value.trim(),
          imei_last4: document.getElementById('no-imei').value.trim(),
          lock_hint: document.getElementById('no-lock').value.trim(),
          issue_title: document.getElementById('no-issue').value.trim(),
          issue_description: document.getElementById('no-desc').value.trim(),
          priority: document.getElementById('no-priority').value,
          estimated_cost: Number(document.getElementById('no-cost').value || 0),
          paid_deposit: Number(document.getElementById('no-deposit').value || 0),
          promised_hours: Number(document.getElementById('no-hours').value || 24),
        }});
        state.drawerOpen = false; toast(`سفارش ${created.order_code} ثبت شد`); navigate('/orders/' + created.id);
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
  }

  function renderOrderNotFound(msg) {
    appEl.innerHTML = `${renderHeader('/')}<main class="ms-main"><div class="ms-empty"><div class="ms-icon-danger">${ICONS.shield}</div><h2 class="ms-m0">سفارش در دسترس نیست</h2><p class="ms-muted ms-mt-12">${esc(msg || 'این سفارش وجود ندارد یا متعلق به تعمیرگاه دیگری است.')}</p><button type="button" class="ms-btn ms-btn-primary ms-mt-12" data-nav="/">بازگشت به لیست</button></div></main>${renderFooter()}`;
    bindHeader();
  }

  function renderOrderDetailPage() {
    const o = state.currentOrder; if (!o) return;
    if (!state.selectedStatus) state.selectedStatus = o.status;
    const statuses = (state.meta?.statuses || []).filter((s) => s.key !== 'cancelled');
    const allStatuses = state.meta?.statuses || [];
    const stepperHtml = statuses.map((s) => {
      const cls = o.status === 'cancelled' ? '' : (s.step < o.status_step ? 'is-done' : (s.step === o.status_step ? 'is-current' : ''));
      return `<div class="ms-step ${cls}">${esc(s.short)}</div>`;
    }).join('');
    const diagHtml = Object.entries(DIAG_LABELS).map(([k, label]) => {
      const st = o.diagnostics?.[k] || 'ok';
      return `<div class="ms-diag diag-${esc(st)}"><span>${esc(label)}</span><strong>${esc(DIAG_STATUS[st] || st)}</strong></div>`;
    }).join('');
    const eventsHtml = (o.events || []).map((ev) => `
      <div class="ms-tl"><div class="ms-tl-head"><strong>${esc(ev.actor_name)}</strong><span>${esc(ev.created_jalali)}</span></div><div class="ms-tl-body">${ev.to_label ? `<div><strong>${esc(ev.to_label)}</strong></div>` : ''}${ev.note ? `<div>${esc(ev.note)}</div>` : ''}</div></div>`).join('');

    const receiptModalHtml = state.modalReceipt ? `
      <div class="ms-scrim" id="rc-scrim"><div class="ms-modal" role="dialog" aria-modal="true">
        <div class="ms-between ms-mb-12 no-print"><h3 class="ms-h2-modal">رسید پذیرش دستگاه</h3><button type="button" class="ms-btn ms-btn-sm ms-btn-icon" id="rc-close" aria-label="بستن">${ICONS.close}</button></div>
        <div class="ms-receipt">
          <div class="ms-receipt-head">
            <div><strong class="ms-val-lg">${esc(state.shop?.name)}</strong><div class="ms-small ms-muted">${esc(state.shop?.city)} · ${esc(state.shop?.phone)}</div></div>
            ${makeReceiptQrSvg(o.order_code)}
          </div>
          <div class="ms-receipt-body">
            <div>کد سفارش: <strong class="ms-mono">${esc(o.order_code)}</strong></div>
            <div>مشتری: <strong>${esc(o.customer_name)}</strong> (${esc(o.customer_phone)})</div>
            <div>دستگاه: <strong>${esc(o.device_brand)} ${esc(o.device_model)}</strong></div>
            <div>ایراد: ${esc(o.issue_title)}</div>
            <div>برآورد هزینه: <strong>${fmtToman(o.estimated_cost)}</strong> | بیعانه: <strong>${fmtToman(o.paid_deposit)}</strong></div>
            <div>وضعیت فعلی: <strong>${esc(o.status_label)}</strong></div>
          </div>
        </div>
        <div class="ms-end ms-mt-12 no-print"><button type="button" class="ms-btn ms-btn-primary" id="rc-print">${ICONS.print}<span>چاپ رسید</span></button></div>
      </div></div>` : '';

    appEl.innerHTML = `
      ${renderHeader('/')}
      <main class="ms-main">
        <div class="ms-detail-head">
          <div>
            <div class="ms-row-wrap">
              <span class="ms-code-btn"><bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi></span>
              <span class="ms-badge tone-${esc(o.status_tone)}">${esc(o.status_label)}</span>
              <span class="ms-sla sla-${esc(o.sla.state)} ms-sla-inline">${esc(o.sla.label)}</span>
            </div>
            <h1 class="ms-h1-detail">${esc(o.device_brand)} ${esc(o.device_model)}</h1>
            <div class="ms-muted ms-small">${esc(o.issue_title)}</div>
          </div>
          <div class="ms-row-wrap no-print">
            <button type="button" class="ms-btn ms-btn-sm" id="btn-sms">${ICONS.msg}<span>پیامک وضعیت</span></button>
            <button type="button" class="ms-btn ms-btn-sm" id="btn-receipt">${ICONS.print}<span>رسید پذیرش</span></button>
          </div>
        </div>
        <section class="ms-panel"><div class="ms-stepper">${stepperHtml}</div></section>
        <div class="ms-detail-grid">
          <div>
            <section class="ms-panel">
              <h2 class="ms-panel-title">${ICONS.phone}<span>اطلاعات دستگاه و مشتری</span></h2>
              <div class="ms-kv-grid">
                <div class="ms-kv"><div class="ms-kv-lbl">مشتری</div><div class="ms-kv-val">${esc(o.customer_name)}</div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">شماره تماس</div><div class="ms-kv-val"><a class="ms-phone-link ms-mono" href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a></div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">رنگ / IMEI</div><div class="ms-kv-val">${esc(o.device_color || '—')} · <span class="ms-mono">${esc(o.imei_last4 || '—')}</span></div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">تکنسین مسئول</div><div class="ms-kv-val">${esc(o.technician_name || '—')}</div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">برآورد هزینه</div><div class="ms-kv-val">${fmtToman(o.estimated_cost)}</div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">مانده قابل تسویه</div><div class="ms-kv-val ms-val-accent">${fmtToman(o.balance_due)}</div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">تاریخ پذیرش</div><div class="ms-kv-val">${esc(o.created_jalali)}</div></div>
                <div class="ms-kv"><div class="ms-kv-lbl">موعد تحویل</div><div class="ms-kv-val">${esc(o.promised_jalali)}</div></div>
              </div>
              ${paymentSvgBar(o)}
              <div class="ms-lock-bar">
                <div class="ms-row ms-small">${ICONS.lock}<span>رمز یا الگوی صفحه: <strong>${state.revealLock ? esc(o.lock_hint || 'ثبت نشده') : '••••••'}</strong></span></div>
                <button type="button" class="ms-btn ms-btn-sm" id="btn-reveal-lock">${state.revealLock ? 'مخفی' : 'نمایش'}</button>
              </div>
              ${o.issue_description ? `<p class="ms-desc">${esc(o.issue_description)}</p>` : ''}
            </section>
            <section class="ms-panel"><h2 class="ms-panel-title">چک لیست سلامت هنگام پذیرش</h2><div class="ms-diag-grid">${diagHtml}</div></section>
            <section class="ms-panel"><h2 class="ms-panel-title">${ICONS.clock}<span>تاریخچه اقدامات</span></h2><div class="ms-timeline">${eventsHtml}</div></section>
          </div>
          <div>
            <section class="ms-panel no-print">
              <h2 class="ms-panel-title">${ICONS.check}<span>تغییر وضعیت سفارش</span></h2>
              <div class="ms-quick-statuses" role="group" aria-label="انتخاب سریع وضعیت">
                ${allStatuses.map((s) => `<button type="button" class="ms-qst ${state.selectedStatus === s.key ? 'is-sel' : ''}" data-qst="${s.key}">${esc(s.short)}</button>`).join('')}
              </div>
              <form id="status-form">
                <div class="ms-field"><label for="st-select">وضعیت جدید</label><select id="st-select" class="ms-select">${allStatuses.map((s) => `<option value="${s.key}" ${s.key === state.selectedStatus ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div>
                <div class="ms-field"><label for="st-cost">هزینه برآوردی (تومان)</label><input id="st-cost" class="ms-input" type="number" inputmode="numeric" min="0" value="${o.estimated_cost}"></div>
                <div class="ms-field"><label for="st-note">یادداشت <small class="ms-muted">(برای لغو یا بازگشایی الزامی)</small></label><textarea id="st-note" class="ms-textarea" placeholder="توضیح کوتاه درباره این تغییر..."></textarea></div>
                <button type="submit" class="ms-btn ms-btn-primary ms-btn-block" id="st-submit">ثبت وضعیت جدید</button>
              </form>
            </section>
            <section class="ms-panel no-print">
              <h2 class="ms-panel-title">ثبت یادداشت فنی / بیعانه</h2>
              <form id="note-form">
                <div class="ms-field"><label for="nt-text">یادداشت</label><textarea id="nt-text" class="ms-textarea" required></textarea></div>
                <div class="ms-field"><label for="nt-dep">بیعانه دریافتی (تومان)</label><input id="nt-dep" class="ms-input" type="number" inputmode="numeric" min="0" value="${o.paid_deposit}"></div>
                <button type="submit" class="ms-btn ms-btn-block" id="nt-submit">ذخیره یادداشت</button>
              </form>
            </section>
          </div>
        </div>
      </main>${renderFooter()}${renderSmsModalHtml()}${receiptModalHtml}`;

    bindHeader();
    document.querySelectorAll('[data-qst]').forEach((b) => b.addEventListener('click', () => {
      state.selectedStatus = b.getAttribute('data-qst');
      document.getElementById('st-select').value = state.selectedStatus;
      document.querySelectorAll('[data-qst]').forEach((x) => x.classList.toggle('is-sel', x === b));
    }));
    document.getElementById('st-select').addEventListener('change', (e) => {
      state.selectedStatus = e.target.value;
      document.querySelectorAll('[data-qst]').forEach((x) => x.classList.toggle('is-sel', x.getAttribute('data-qst') === state.selectedStatus));
    });
    document.getElementById('btn-reveal-lock').addEventListener('click', () => { state.revealLock = !state.revealLock; renderOrderDetailPage(); });
    document.getElementById('status-form').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = document.getElementById('st-submit'); btn.disabled = true;
      try {
        const res = await api(`/api/orders/${o.id}/status`, { method: 'PATCH', body: { status: document.getElementById('st-select').value, note: document.getElementById('st-note').value.trim(), estimated_cost: Number(document.getElementById('st-cost').value || 0) } });
        state.currentOrder = res.order; state.selectedStatus = res.order.status; toast('وضعیت سفارش ذخیره شد'); renderOrderDetailPage();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
    document.getElementById('note-form').addEventListener('submit', async (e) => {
      e.preventDefault(); const btn = document.getElementById('nt-submit'); btn.disabled = true;
      try {
        const res = await api(`/api/orders/${o.id}/notes`, { method: 'POST', body: { note: document.getElementById('nt-text').value.trim(), paid_deposit: Number(document.getElementById('nt-dep').value || 0) } });
        state.currentOrder = res.order; toast('یادداشت ثبت شد'); renderOrderDetailPage();
      } catch (err) { toast(err.message, true); btn.disabled = false; }
    });
    document.getElementById('btn-sms').addEventListener('click', async () => { try { state.modalSms = await api(`/api/orders/${o.id}/sms-template`); renderOrderDetailPage(); } catch (err) { toast(err.message, true); } });
    document.getElementById('btn-receipt').addEventListener('click', () => { state.modalReceipt = true; renderOrderDetailPage(); });
    bindSmsModal(renderOrderDetailPage);
    if (state.modalReceipt) {
      document.getElementById('rc-close').addEventListener('click', () => { state.modalReceipt = false; renderOrderDetailPage(); });
      document.getElementById('rc-scrim').addEventListener('click', (e) => { if (e.target.id === 'rc-scrim') { state.modalReceipt = false; renderOrderDetailPage(); } });
      document.getElementById('rc-print').addEventListener('click', () => window.print());
    }
  }

  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Escape') {
      if (state.drawerOpen) { state.drawerOpen = false; renderOrdersPage(); }
      else if (state.modalSms) { state.modalSms = null; if (state.currentOrder && routePath().startsWith('/orders/')) renderOrderDetailPage(); else renderOrdersPage(); }
      else if (state.modalReceipt) { state.modalReceipt = false; renderOrderDetailPage(); }
      else if (state.modalProbe) { state.modalProbe = false; state.probeResult = null; renderOrdersPage(); }
      return;
    }
    if (typing || !state.user) return;
    if (e.key === '/') {
      const si = document.getElementById('search-input');
      if (si) { e.preventDefault(); si.focus(); }
    } else if (e.key === 'k' || e.key === 'K') {
      if (!routePath().startsWith('/orders/')) { e.preventDefault(); setViewMode(state.viewMode === 'kanban' ? 'grid' : 'kanban'); }
    } else if (e.key === 'n' || e.key === 'N') {
      if (!routePath().startsWith('/orders/')) { e.preventDefault(); state.drawerOpen = true; renderOrdersPage(); }
    } else if (e.key === 't' || e.key === 'T') {
      e.preventDefault(); toggleTheme();
    }
  });

  async function ensureSession() {
    try { const data = await api('/api/auth/me'); state.user = data.user; state.shop = data.shop; state.meta = data.meta; return true; }
    catch (_) { state.user = null; state.shop = null; return false; }
  }

  async function handleRoute() {
    const p = routePath();
    const m = p.match(/^\/orders\/(\d+)$/);
    if (p === '/login') return renderLoginPage();
    if (!state.user && !(await ensureSession())) return navigate('/login', true);
    if (m) {
      state.revealLock = false; state.modalSms = null; state.modalReceipt = false; state.selectedStatus = null;
      try { const data = await api('/api/orders/' + m[1]); state.currentOrder = data.order; state.meta = data.meta; state.shop = data.shop; renderOrderDetailPage(); }
      catch (err) { renderOrderNotFound(err.message); }
      return;
    }
    try { await loadOrders(); renderOrdersPage(); }
    catch (err) { if (err.status === 401) navigate('/login', true); else appEl.innerHTML = `<main class="ms-main"><div class="ms-error">${esc(err.message)}</div></main>`; }
  }

  window.addEventListener('popstate', handleRoute);
  handleRoute();
})();
