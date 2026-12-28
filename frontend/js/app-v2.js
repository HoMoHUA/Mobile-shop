(() => {
  'use strict';
  const BASE = (document.querySelector('meta[name="app-base"]')?.content || '').replace(/\/$/, '');
  const appEl = document.getElementById('app');
  const toastHost = document.getElementById('toast-host');
  const H = window.HM7 || null;

  const FLOW_STAGES = ['pending', 'diagnosing', 'waiting_parts', 'repairing', 'ready'];
  const STAGE_COLORS = {
    pending: '#cbd5e1',
    diagnosing: '#7dd3fc',
    waiting_parts: '#fcd34d',
    repairing: '#c4b5fd',
    ready: '#6ee7b7',
    delivered: '#94a3b8',
  };

  const PREF_DEFAULTS = {
    view: 'grid',
    island: true,
    shortcuts: true,
  };
  function readPref(key, fallback) {
    try {
      const raw = localStorage.getItem('ms_pref_' + key);
      if (raw === null) return fallback;
      if (typeof fallback === 'boolean') return raw === '1';
      return raw;
    } catch (_) { return fallback; }
  }
  function writePref(key, val) {
    try { localStorage.setItem('ms_pref_' + key, typeof val === 'boolean' ? (val ? '1' : '0') : String(val)); } catch (_) {}
  }

  const state = {
    user: null, shop: null, meta: null,
    orders: [], counts: {}, slaSummary: {},
    query: '', statusFilter: 'all', slaFilter: 'all', sort: 'updated_desc',
    viewMode: (() => {
      try {
        const v = localStorage.getItem('ms_view');
        return (v === 'kanban' || v === 'table' || v === 'grid') ? v : 'grid';
      } catch (_) { return 'grid'; }
    })(),
    page: 'orders',
    loading: false, loadError: '',
    currentOrder: null, revealLock: false, searchTimer: null,
    modalSms: null, modalReceipt: false,
    modalProbe: false, probeResult: null, probeId: '',
    modalCancelConfirm: false,
    selectedStatus: null,
    islandEnabled: readPref('island', PREF_DEFAULTS.island),
    shortcutsEnabled: readPref('shortcuts', PREF_DEFAULTS.shortcuts),
  };

  let panelHandle = null;
  let sheetCtrl = null;
  let islandCtrl = null;
  let edgeCtrl = null;
  let dockCtrl = null;
  const VIEW_ORDER = { grid: 0, kanban: 1, table: 2, settings: 3 };
  let lastRouteKey = null;
  let lastSidePill = null;
  let lastDockIdx = null;
  let pendingTransition = '';
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function captureNavState(nextKey) {
    const sideNav = document.getElementById('side-nav');
    const sidePill = document.getElementById('side-nav-pill');
    if (sideNav && sidePill && sidePill.style.opacity !== '0') {
      const nr = sideNav.getBoundingClientRect();
      const pr = sidePill.getBoundingClientRect();
      if (pr.height > 0) lastSidePill = { top: pr.top - nr.top, height: pr.height };
    }
    const dockBar = document.getElementById('dock-tabs');
    if (dockBar) {
      const items = Array.from(dockBar.querySelectorAll('.hm7-tabs__item'));
      const cur = items.findIndex((el) => el.getAttribute('aria-current') === 'page');
      if (cur >= 0) lastDockIdx = cur;
    }
    if (lastRouteKey === null) pendingTransition = 'fade';
    else if (lastRouteKey === nextKey) pendingTransition = '';
    else if (nextKey.startsWith('detail:') && !lastRouteKey.startsWith('detail:')) pendingTransition = 'forward';
    else if (lastRouteKey.startsWith('detail:') && !nextKey.startsWith('detail:')) pendingTransition = 'back';
    else if (nextKey === 'login' || lastRouteKey === 'login') pendingTransition = 'fade';
    else if (nextKey.startsWith('orders:') && lastRouteKey.startsWith('orders:')) {
      const [nv, ns] = nextKey.slice(7).split(':');
      const [ov, os] = lastRouteKey.slice(7).split(':');
      if (nv === ov) pendingTransition = os === 'loading' && ns === 'ready' ? 'fade' : '';
      else pendingTransition = (VIEW_ORDER[nv] ?? 0) > (VIEW_ORDER[ov] ?? 0) ? 'tab-next' : 'tab-prev';
    } else if (nextKey === 'settings' && lastRouteKey.startsWith('orders:')) {
      pendingTransition = 'tab-next';
    } else if (lastRouteKey === 'settings' && nextKey.startsWith('orders:')) {
      pendingTransition = 'tab-prev';
    } else {
      pendingTransition = 'fade';
    }
    lastRouteKey = nextKey;
  }

  function enterClass() {
    return pendingTransition ? `ms-enter-${pendingTransition}` : '';
  }

  const ICONS = {
    phone: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/></svg>',
    call: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
    search: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    plus: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>',
    logout: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/></svg>',
    back: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg>',
    arrowLeft: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
    clock: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    msg: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    print: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
    lock: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    shield: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
    close: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    check: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m20 6-11 11-5-5"/></svg>',
    wrench: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.3 2.3-2-2z"/></svg>',
    copy: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    sun: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.1-17.1 1.4 1.4m11.4 11.4 1.4-1.4M2 12h2m16 0h2m-17.1 7.1 1.4-1.4m11.4-11.4 1.4-1.4"/></svg>',
    moon: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    refresh: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M3 12a9 9 0 0 1 15 6.7L3 16"/><path d="M3 21v-5h5"/></svg>',
    grid: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>',
    kanban: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="14" rx="1.5"/></svg>',
    table: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M10 10v10"/></svg>',
    wallet: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-2"/><path d="M21 11h-6a2 2 0 0 0 0 4h6v-4z"/></svg>',
    settings: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/></svg>',
    warn: '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 7v4M12 17h.01"/></svg>',
    chevron: '<svg class="icon icon-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>',
  };

  const DIAG_STATUS = { ok: 'سالم', warn: 'نیازمند توجه', fault: 'خراب', broken: 'شکسته', check: 'نیاز به بررسی' };
  const DIAG_LABELS = { screen: 'صفحه نمایش', touch: 'تاچ', battery: 'باتری', charging: 'سوکت شارژ', camera: 'دوربین', speaker: 'اسپیکر و میکروفون', biometric: 'FaceID / اثر انگشت', water: 'نشانه آب خوردگی' };

  function esc(val) {
    return String(val ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtToman(num) { return Number(num || 0).toLocaleString('fa-IR') + ' تومان'; }
  function faNum(num) { return Number(num || 0).toLocaleString('fa-IR'); }
  function currentTheme() { return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light'; }
  function hm7Level(val, warn, fail, mode = 'used') {
    if (H?.panel?.level) return H.panel.level(val, warn, fail, mode);
    if (val === null || val === undefined || typeof val !== 'number' || Number.isNaN(val)) return 'unknown';
    if (mode === 'remaining') return val <= fail ? 'fail' : val <= warn ? 'warn' : 'ok';
    return val >= fail ? 'fail' : val >= warn ? 'warn' : 'ok';
  }
  function badgeClassOfTone(tone) {
    if (tone === 'ok' || tone === 'success') return 'cm-badge--ok';
    if (tone === 'warn' || tone === 'warning') return 'cm-badge--warn';
    if (tone === 'danger' || tone === 'fail' || tone === 'sale') return 'cm-badge--sale';
    if (tone === 'info' || tone === 'new') return 'cm-badge--new';
    return 'cm-badge--muted';
  }
  function slaLevel(st) {
    if (st === 'overdue') return 'fail';
    if (st === 'due_soon') return 'warn';
    if (st === 'ok') return 'ok';
    return 'unknown';
  }

  function toggleTheme() {
    const theme = currentTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('ms_theme', theme); } catch (_) {}
    document.querySelectorAll('.js-theme-toggle').forEach((btn) => {
      const icon = theme === 'dark' ? ICONS.sun : ICONS.moon;
      const span = btn.querySelector('span:not(.gb-glow)');
      if (span) {
        span.textContent = theme === 'dark' ? 'تم روشن' : 'تم تاریک';
        const oldSvg = btn.querySelector('svg');
        if (oldSvg) oldSvg.outerHTML = icon;
        else btn.insertAdjacentHTML('afterbegin', icon);
      } else {
        btn.innerHTML = icon;
      }
      btn.setAttribute('aria-label', theme === 'dark' ? 'تغییر به تم روشن' : 'تغییر به تم تاریک');
    });
    document.querySelectorAll('.js-theme-switch').forEach((sw) => sw.setAttribute('aria-checked', String(theme === 'dark')));
    pulseIsland(theme === 'dark' ? 'تم تیره فعال شد' : 'تم روشن فعال شد', 'ok');
  }

  function ensureIsland() {
    let wrap = document.getElementById('ms-island-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'ms-island-wrap';
      wrap.className = 'ms-island-wrap';
      wrap.innerHTML = `
        <div class="hm7-island" id="ms-island" data-hm7="island" role="status" aria-atomic="true" hidden>
          <span class="hm7-island__lead"></span>
          <span class="hm7-island__text"></span>
          <span class="hm7-island__aux"></span>
        </div>`;
      document.body.appendChild(wrap);
    }
    const el = document.getElementById('ms-island');
    if (H?.island && el && !islandCtrl) islandCtrl = H.island(el, { idleWidth: 62 });
    return islandCtrl;
  }

  let islandTimer = null;
  function dismissIsland() {
    clearTimeout(islandTimer);
    islandCtrl?.hide();
  }

  function pulseIsland(text, tone = 'ok') {
    if (!state.islandEnabled || toastHost?.childElementCount) return false;
    const isl = ensureIsland();
    if (!isl) return false;
    const el = document.getElementById('ms-island');
    // Intrinsic measurement includes the actual Persian glyphs, icon, gap and padding.
    const sample = el.cloneNode(false);
    sample.removeAttribute('id');
    sample.removeAttribute('data-hm7');
    sample.removeAttribute('role');
    sample.className = 'hm7-island ms-island-measure';
    sample.setAttribute('aria-hidden', 'true');
    sample.hidden = false;
    const lead = el.querySelector('.hm7-island__lead').cloneNode(false);
    const label = el.querySelector('.hm7-island__text').cloneNode(false);
    label.textContent = text;
    sample.append(lead, label);
    el.parentElement.append(sample);
    const width = Math.ceil(sample.getBoundingClientRect().width) + 3;
    sample.remove();
    if (width > Math.min(420, el.parentElement.clientWidth)) return false;
    // HM7 marks its controller open before the blob and width timers have fired.
    if (isl.state === 'pill' && (el.dataset.phase !== 'pill' || el.offsetWidth <= 62)) isl.hide();
    clearTimeout(islandTimer);
    el.classList.remove('is-ring', 'is-bump');
    isl.show({ lead: tone === 'ok' ? '✓' : '!', text, aux: '', width, tone });
    islandTimer = setTimeout(dismissIsland, 2300);
    return true;
  }

  function toast(text, isErr = false) {
    if (!toastHost) return;
    if (!isErr && pulseIsland(text)) return;
    dismissIsland();
    while (toastHost.children.length >= 4) toastHost.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = 'toast ' + (isErr ? 'toast-fail' : 'toast-ok');
    el.innerHTML = `<span class="ms-toast-ico">${isErr ? ICONS.warn : ICONS.check}</span><div class="toast-body"><strong>${esc(isErr ? 'خطا' : 'انجام شد')}</strong><span>${esc(text)}</span></div>`;
    const close = document.createElement('button');
    close.type = 'button'; close.className = 'cm-hsheet__x';
    close.setAttribute('aria-label', 'بستن اعلان'); close.innerHTML = ICONS.close;
    close.addEventListener('click', () => el.remove());
    el.appendChild(close);
    let startX;
    el.addEventListener('pointerdown', e => { startX = e.clientX; });
    el.addEventListener('pointerup', e => { if (Math.abs(e.clientX - startX) > 56) el.remove(); });
    toastHost.appendChild(el);
    setTimeout(() => el.remove(), isErr ? 9000 : 5000);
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
    window.scrollTo(0, 0);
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

  /* Set gauge geometry through CSSOM, not HTML attributes. */
  function applyGauges(root = document) {
    root.querySelectorAll('.meter-fill[data-pct]').forEach((el) => {
      const pct = Math.max(0, Math.min(100, Number(el.getAttribute('data-pct')) || 0));
      el.style.transform = `scaleX(${(pct / 100).toFixed(3)})`;
    });
    root.querySelectorAll('.meter-tick[data-tick]').forEach((el) => {
      const pct = Math.max(0, Math.min(100, Number(el.getAttribute('data-tick')) || 0));
      el.style.insetInlineStart = pct + '%';
    });
    const C = 264;
    root.querySelectorAll('.ring-fill[data-pct]').forEach((el) => {
      const pct = Math.max(0, Math.min(100, Number(el.getAttribute('data-pct')) || 0));
      el.style.strokeDasharray = String(C);
      el.style.strokeDashoffset = String((C * (1 - pct / 100)).toFixed(1));
    });
  }

  function wireHM7(root = appEl) {
    if (!H) return;
    try { H.init(root); } catch (_) {}
    if (root !== appEl) { applyGauges(root); return; }
    if (H.panel?.install && !panelHandle) {
      try { panelHandle = H.panel.install({ root: appEl }); } catch (_) {}
    }
    const edge = document.getElementById('ms-sidebar-edge');
    if (edge && H.edgeLight && !edgeCtrl) {
      try { edgeCtrl = H.edgeLight(edge, { reach: 280 }); } catch (_) {}
    }
    const topbar = document.getElementById('ms-topbar');
    if (topbar) {
      if (H.progressiveBlur) try { H.progressiveBlur(topbar, 'top'); } catch (_) {}
      if (H.rim) try { H.rim(topbar, 'bottom'); } catch (_) {}
    }
    const dockWrap = document.getElementById('mobile-dock');
    const dockBar = document.getElementById('dock-tabs');
    const dockAcc = document.getElementById('dock-status');
    if (dockBar && H.lensTabs && !dockBar.querySelector('.hm7-lens')) {
      const dockItems = Array.from(dockBar.querySelectorAll('.hm7-tabs__item'));
      // The lens handles pointerup. A touch can then synthesize a second click
      // on the newly opened backdrop or on a newly rendered navigation item.
      dockBar.addEventListener('pointerup', event => {
        if (event.pointerType !== 'touch') return;
        const guard = new AbortController();
        const options = { signal: guard.signal, capture: true, once: true };
        document.addEventListener('pointerdown', () => guard.abort(), options);
        document.addEventListener('click', click => {
          if (click.detail && Math.abs(click.clientX - event.clientX) < 16 && Math.abs(click.clientY - event.clientY) < 16) {
            click.preventDefault(); click.stopImmediatePropagation();
          }
          guard.abort();
        }, options);
        setTimeout(() => guard.abort(), 450);
      }, true);
      let lastDockNav = 0;
      const targetIdx = dockItems.findIndex(item => item.getAttribute('aria-current') === 'page');
      const shouldSlideLens = !reducedMotion() && lastDockIdx !== null && targetIdx >= 0 && lastDockIdx !== targetIdx && lastDockIdx < dockItems.length && dockItems[lastDockIdx]?.id !== 'dock-new-order';
      if (shouldSlideLens) {
        dockItems.forEach((item, i) => item.classList.toggle('is-active', i === lastDockIdx));
      }
      try {
        const lens = H.lensTabs(dockBar, {
          onChange: (idx) => {
            const now = Date.now();
            if (now - lastDockNav < 120) return;
            lastDockNav = now;
            const btn = dockItems[idx];
            if (!btn) return;
            if (btn.id === 'dock-new-order') {
              const active = dockItems.findIndex(item => item.getAttribute('aria-current') === 'page');
              lens.select(Math.max(0, active), true);
              openNewOrderSheet();
              return;
            }
            const target = btn.getAttribute('data-shell-nav');
            const view = btn.getAttribute('data-view');
            if (target === 'settings') {
              if (state.page !== 'settings') { state.page = 'settings'; window.scrollTo(0, 0); renderSettingsPage(); }
              return;
            }
            if (state.page === 'orders' && routePath() === '/' && view && state.viewMode === view) return;
            state.page = 'orders';
            if (view) { state.viewMode = view; try { localStorage.setItem('ms_view', view); } catch (_) {} }
            window.scrollTo(0, 0);
            if (routePath() !== '/') { navigate('/'); return; }
            renderOrdersPage();
          },
        });
        dockBar.querySelectorAll('.hm7-lens [id]').forEach(copy => copy.removeAttribute('id'));
        if (shouldSlideLens) requestAnimationFrame(() => lens.select(targetIdx, true));
      } catch (_) {}
    }
    if (dockAcc && H.rim) try { H.rim(dockAcc, 'ring'); } catch (_) {}
    if (dockBar && H.rim) try { H.rim(dockBar, 'ring'); } catch (_) {}
    if (dockWrap && H.dock && !dockCtrl) {
      try { dockCtrl = H.dock(dockWrap, { scroller: window, threshold: 28 }); } catch (_) {}
    }
    applyGauges(root);
  }

  function resetFrameControllers() {
    edgeCtrl?.destroy?.();
    dockCtrl?.destroy?.();
    edgeCtrl = null;
    dockCtrl = null;
    sheetCtrl = null;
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
        <span>${esc(statusLabelOf(k))} (${faNum(state.counts[k] || 0)})</span>
      </button>`).join('');
    return `
      <div class="ms-pipe-strip">
        <div class="ms-pipe-head">
          <span>توزیع زنده مراحل سفارش ها</span>
          <span>${faNum(state.counts.all || 0)} پرونده</span>
        </div>
        <svg class="ms-pipe-svg" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true">
          <rect x="0" y="0" width="100" height="10" fill="rgba(255,255,255,0.18)"/>
          ${rects}
        </svg>
        <div class="ms-pipe-legend">${legend}</div>
      </div>`;
  }

  function ringGaugeHtml(pct, level, label, extraCls = '') {
    const hasNum = typeof pct === 'number' && !Number.isNaN(pct);
    const safePct = hasNum ? Math.max(0, Math.min(100, Math.round(pct))) : 0;
    return `
      <div class="ring ring-${level} ${extraCls}" role="img" aria-label="${esc(label)}: ${hasNum ? faNum(safePct) + ' درصد' : 'گزارش نشده'}">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle class="ring-track" cx="50" cy="50" r="42"/>
          <circle class="ring-fill" cx="50" cy="50" r="42" data-pct="${safePct}"/>
        </svg>
        <div class="ring-text">
          <strong>${hasNum ? faNum(safePct) + '٪' : '—'}</strong>
          <span>${esc(label)}</span>
        </div>
      </div>`;
  }

  function meterHtml(pct, level, label, warnTick = 70, failTick = 90) {
    if (pct === null || pct === undefined || typeof pct !== 'number' || Number.isNaN(pct)) {
      return `<div class="meter meter-unknown"><div class="meter-unknown">گزارش نشده</div></div>`;
    }
    const safe = Math.max(0, Math.min(100, Math.round(pct)));
    return `
      <div class="meter meter-${level}">
        <div class="ms-meter-row"><span>${esc(label)}</span><strong>${faNum(safe)}٪</strong></div>
        <div class="meter-track" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${safe}" aria-label="${esc(label)}">
          <span class="meter-fill" data-pct="${safe}"></span>
          <span class="meter-tick" data-tick="${warnTick}"></span>
          <span class="meter-tick meter-tick-fail" data-tick="${failTick}"></span>
        </div>
      </div>`;
  }



  function themeBtnHtml() {
    const dk = currentTheme() === 'dark';
    return `<button type="button" class="cm-btn cm-btn--line cm-btn--icon el js-theme-toggle" aria-label="${dk ? 'تغییر به تم روشن' : 'تغییر به تم تاریک'}">${dk ? ICONS.sun : ICONS.moon}</button>`;
  }

  function renderNavShell(activeKey, bodyHtml, pageTitle = 'داشبورد سفارش ها', pageSub = '') {
    const activeCount = state.slaSummary?.active ?? 0;
    const overdueCount = state.slaSummary?.overdue ?? 0;
    const readyCount = state.counts?.ready ?? 0;
    const dockLvl = overdueCount > 0 ? 'fail' : activeCount > 0 ? 'ok' : 'unknown';
    const subText = pageSub || `${esc(state.shop?.name || '')} · ${esc(state.shop?.city || '')}`;

    return `
      <div class="shell">
        <aside class="sidebar" aria-label="منوی اصلی">
          <div class="brand">
            <div class="ms-brand-mark">${ICONS.wrench}</div>
            <div class="ms-grow">
              <strong>موبایل شاپ</strong>
              <small>${esc(state.shop?.name || '')}</small>
            </div>
          </div>
          <nav class="nav" id="side-nav" aria-label="بخش های پنل">
            <div class="nav-pill" id="side-nav-pill" aria-hidden="true"></div>
            <div class="nav-group">
              <div class="nav-heading">عملیات</div>
              <ul>
                <li><button type="button" class="nav-item" data-shell-nav="orders" data-view="grid" ${activeKey === 'grid' ? 'aria-current="page"' : ''}>${ICONS.grid}<span>سفارش ها (کارت)</span><span class="ms-nav-badge">${faNum(activeCount)}</span></button></li>
                <li><button type="button" class="nav-item" data-shell-nav="orders" data-view="kanban" ${activeKey === 'kanban' ? 'aria-current="page"' : ''}>${ICONS.kanban}<span>میز کانبان</span></button></li>
                <li><button type="button" class="nav-item" data-shell-nav="orders" data-view="table" ${activeKey === 'table' ? 'aria-current="page"' : ''}>${ICONS.table}<span>جدول مرتب سازی</span></button></li>
              </ul>
            </div>
            <div class="nav-group">
              <div class="nav-heading">ابزارها</div>
              <ul>
                <li><button type="button" class="nav-item" id="side-new-order">${ICONS.plus}<span>پذیرش جدید</span></button></li>
                <li><button type="button" class="nav-item" id="side-probe">${ICONS.shield}<span>تست جداسازی (۴۰۴)</span></button></li>
                <li><button type="button" class="nav-item" data-shell-nav="settings" ${activeKey === 'settings' ? 'aria-current="page"' : ''}>${ICONS.settings}<span>تنظیمات و امنیت</span></button></li>
              </ul>
            </div>
          </nav>
          <div class="sidebar-foot">
            <button type="button" class="side-link js-theme-toggle" aria-label="تغییر تم">${currentTheme() === 'dark' ? ICONS.sun : ICONS.moon}<span>${currentTheme() === 'dark' ? 'تم روشن' : 'تم تاریک'}</span></button>
            <button type="button" class="side-link" id="btn-logout">${ICONS.logout}<span>خروج (${esc(state.user?.full_name || '')})</span></button>
          </div>
        </aside>
        <div class="hm7-edge" id="ms-sidebar-edge" aria-hidden="true"></div>
        <div class="workspace hm7-wash-scope">
          <header class="topbar ms-topbar hm7-pblur-host" id="ms-topbar">
            <div class="ms-topbar-left">
              ${activeKey === 'detail' ? `<button type="button" class="cm-btn cm-btn--line cm-btn--sm el" aria-label="بازگشت به سفارش ها" data-nav="/">${ICONS.back}<span>بازگشت</span></button>` : ''}
              <div class="ms-grow">
                <div class="ms-topbar-title">${esc(pageTitle)}</div>
                <div class="ms-topbar-sub">${subText}</div>
              </div>
            </div>
            <div class="ms-topbar-actions">
              <button type="button" class="cm-btn cm-btn--line cm-btn--sm el ms-btn-hide-sm" id="top-probe">${ICONS.shield}<span>تست ۴۰۴</span></button>
              ${themeBtnHtml()}
              <button type="button" class="cm-btn cm-btn--line cm-btn--icon el" id="mobile-logout" aria-label="خروج">${ICONS.logout}</button>
              <button type="button" class="cm-btn cm-btn--sm el" id="top-new-order" aria-label="پذیرش جدید">${ICONS.plus}<span class="ms-btn-txt-hide">پذیرش جدید</span></button>
            </div>
          </header>
          <main class="ms-main ${enterClass()}" data-view="${esc(activeKey)}">${bodyHtml}</main>
          <footer class="ms-footer">
            <div class="ms-footer-inner">
              <span>موبایل شاپ · پنل ایزوله سفارش های تعمیرگاه</span>
              ${state.shortcutsEnabled ? `<div class="ms-shortcuts">
                <span><span class="ms-key">/</span>جستجو</span>
                <span><span class="ms-key">K</span>کانبان</span>
                <span><span class="ms-key">L</span>جدول</span>
                <span><span class="ms-key">N</span>پذیرش</span>
                <span><span class="ms-key">T</span>تم</span>
              </div>` : ''}
              <span>قدرت گرفته از <span class="ms-hm7-mark">HM7 Panel v1.4</span></span>
            </div>
          </footer>
        </div>
      </div>
      <div class="nav-dock hm7-dock cm-dock no-print" id="mobile-dock" aria-label="داک موبایل">
        <div class="hm7-dock__acc" id="dock-status">
          <div class="hm7-dock__full ms-grow">
            <span class="lamp lamp-${dockLvl}"></span>
            <span class="dock-text">${faNum(activeCount)} فعال · ${faNum(readyCount)} آماده${overdueCount > 0 ? ' · ' + faNum(overdueCount) + ' تاخیر' : ''}</span>
            <button type="button" class="cm-btn cm-btn--sm cm-btn--ghost" id="dock-logout" aria-label="خروج">${ICONS.logout}</button>
          </div>
          <div class="hm7-dock__mini" aria-hidden="true">
            <span class="lamp lamp-${dockLvl}"></span>
            <span class="cm-count">${faNum(activeCount)}</span>
          </div>
        </div>
        <nav class="hm7-dock__bar hm7-tabs" id="dock-tabs" aria-label="ناوبری موبایل">
          <button type="button" class="hm7-tabs__item ${activeKey === 'grid' ? 'is-active' : ''}" data-shell-nav="orders" data-view="grid" ${activeKey === 'grid' ? 'aria-current="page"' : ''}>${ICONS.grid}<span class="hm7-tabs__label">کارت</span></button>
          <button type="button" class="hm7-tabs__item ${activeKey === 'kanban' ? 'is-active' : ''}" data-shell-nav="orders" data-view="kanban" ${activeKey === 'kanban' ? 'aria-current="page"' : ''}>${ICONS.kanban}<span class="hm7-tabs__label">کانبان</span></button>
          <button type="button" class="hm7-tabs__item ${activeKey === 'table' ? 'is-active' : ''}" data-shell-nav="orders" data-view="table" ${activeKey === 'table' ? 'aria-current="page"' : ''}>${ICONS.table}<span class="hm7-tabs__label">جدول</span></button>
          <button type="button" class="hm7-tabs__item" id="dock-new-order">${ICONS.plus}<span class="hm7-tabs__label">پذیرش</span></button>
          <button type="button" class="hm7-tabs__item ${activeKey === 'settings' ? 'is-active' : ''}" data-shell-nav="settings" ${activeKey === 'settings' ? 'aria-current="page"' : ''}>${ICONS.settings}<span class="hm7-tabs__label">تنظیمات</span></button>
        </nav>
      </div>
      ${renderNewOrderSheetHtml()}
      ${renderSmsModalHtml()}
      ${renderProbeModalHtml()}
      ${renderCancelConfirmHtml()}`;
  }

  function positionNavPill(animate = false) {
    const nav = document.getElementById('side-nav');
    const pill = document.getElementById('side-nav-pill');
    const cur = nav?.querySelector('.nav-item[aria-current="page"]');
    if (!nav || !pill || !cur) { if (pill) pill.style.opacity = '0'; return; }
    const nr = nav.getBoundingClientRect();
    const cr = cur.getBoundingClientRect();
    const targetTop = cr.top - nr.top;
    const targetH = cr.height;
    const slideFrom = animate && !reducedMotion() && lastSidePill && Math.abs(lastSidePill.top - targetTop) > 1;
    if (slideFrom) {
      const prevTr = pill.style.transition;
      pill.style.transition = 'none';
      pill.style.opacity = '1';
      pill.style.transform = `translateY(${lastSidePill.top.toFixed(1)}px)`;
      pill.style.blockSize = `${lastSidePill.height.toFixed(1)}px`;
      void pill.offsetWidth;
      pill.style.transition = prevTr;
    }
    pill.style.opacity = '1';
    pill.style.transform = `translateY(${targetTop.toFixed(1)}px)`;
    pill.style.blockSize = `${targetH.toFixed(1)}px`;
    lastSidePill = { top: targetTop, height: targetH };
  }

  function bindShell() {
    document.querySelectorAll('.js-theme-toggle').forEach((b) => { b.onclick = toggleTheme; });
    document.querySelectorAll('[data-nav]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); navigate(el.getAttribute('data-nav')); }));
    document.querySelectorAll('[data-shell-nav]').forEach((btn) => btn.addEventListener('click', async () => {
      const target = btn.getAttribute('data-shell-nav');
      const view = btn.getAttribute('data-view');
      if (target === 'settings') { state.page = 'settings'; renderSettingsPage(); return; }
      state.page = 'orders';
      if (view) { state.viewMode = view; try { localStorage.setItem('ms_view', view); } catch (_) {} }
      if (routePath() !== '/') { navigate('/'); return; }
      renderOrdersPage();
    }));
    const openNew = () => openNewOrderSheet();
    const openProbe = () => { state.modalProbe = true; state.probeResult = null; rerenderCurrent(); };
    document.getElementById('side-new-order')?.addEventListener('click', openNew);
    document.getElementById('top-new-order')?.addEventListener('click', openNew);
    document.getElementById('dock-new-order')?.addEventListener('click', openNew);
    document.getElementById('side-probe')?.addEventListener('click', openProbe);
    document.getElementById('top-probe')?.addEventListener('click', openProbe);
    const doLogout = async () => {
      try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
      state.user = null; state.shop = null; state.page = 'orders';
      Object.assign(state, { orders: [], counts: {}, slaSummary: {}, currentOrder: null, meta: null,
        query: '', statusFilter: 'all', slaFilter: 'all', loadError: '', modalSms: null,
        modalReceipt: false, modalProbe: false, modalCancelConfirm: false, probeResult: null, probeId: '' });
      toastHost?.replaceChildren();
      dismissIsland();
      navigate('/login', true);
    };
    document.getElementById('btn-logout')?.addEventListener('click', doLogout);
    document.getElementById('dock-logout')?.addEventListener('click', doLogout);
    document.getElementById('mobile-logout')?.addEventListener('click', doLogout);
    const didTransition = Boolean(pendingTransition);
    requestAnimationFrame(() => positionNavPill(didTransition));
    const mainEl = appEl.querySelector('.ms-main');
    if (mainEl && didTransition) {
      mainEl.addEventListener('animationend', (ev) => {
        if (ev.target === mainEl) mainEl.classList.remove('ms-enter-fade', 'ms-enter-forward', 'ms-enter-back', 'ms-enter-tab-next', 'ms-enter-tab-prev');
      }, { once: true });
    }
    pendingTransition = '';
    bindNewOrderSheet();
    bindSmsModal(rerenderCurrent);
    bindProbeModal();
    bindCancelConfirmModal();
    wireHM7(appEl);
    const dialog = appEl.querySelector('.ms-overlay [role="dialog"]');
    if (dialog) {
      const title = dialog.querySelector('h2');
      if (title) { title.id ||= 'active-dialog-title'; dialog.setAttribute('aria-labelledby', title.id); }
      dialog.querySelector('button')?.focus({ preventScroll: true });
    }
  }

  function rerenderCurrent() {
    if (state.page === 'settings') renderSettingsPage();
    else if (state.currentOrder && routePath().startsWith('/orders/')) renderOrderDetailPage();
    else renderOrdersPage();
  }

  /* ── Login Page ── */
  function renderLoginPage(errMsg = '') {
    captureNavState('login');
    resetFrameControllers();
    appEl.innerHTML = `
      <main class="ms-login-screen ${enterClass()}">
        <div class="login-wrap">
          <section class="hero-frame lvl-ok ms-login-hero-frame">
            <div class="hero ms-login-hero">
              <div>
                <span class="ms-login-kicker">${ICONS.shield}<span>معماری چند تعمیرگاهی ایزوله</span></span>
                <h1 class="hero-title ms-hero-title">مدیریت دقیق سفارش های تعمیرگاه موبایل</h1>
                <p class="hero-sub">رابط فارسی و راست چین بر پایه HM7 Panel v1.4 با جداسازی کامل داده ها در بک اند، نمای کارت/کانبان/جدول، داک لمسی موبایل و برگ کشیدنی پذیرش.</p>
              </div>
              <div class="ms-login-feats">
                <div class="ms-login-feat">${ICONS.shield}<span>کنترل دسترسی سمت سرور و مسدودسازی IDOR با HTTP 404</span></div>
                <div class="ms-login-feat">${ICONS.table}<span>جدول مرتب سازی هوشمند با پشتیبانی ارقام فارسی</span></div>
                <div class="ms-login-feat">${ICONS.kanban}<span>بورد کانبان زنده، گیج SLA و برگ کشیدنی ثبت سفارش</span></div>
              </div>
            </div>
          </section>
          <section class="ms-login-card rv">
            <header class="ms-login-brand">
              <span class="ms-app-mark" aria-hidden="true">${ICONS.phone}${ICONS.check}</span>
              <div class="ms-grow"><strong>موبایل شاپ</strong><small>مدیریت تعمیرگاه موبایل</small></div>
              ${themeBtnHtml()}
            </header>
            <h2 class="ms-login-h">ورود به تعمیرگاه</h2>
            ${errMsg ? `<div class="notice notice-fail" role="alert">${ICONS.warn}<span>${esc(errMsg)}</span></div>` : ''}
            <form id="login-form" novalidate class="ms-col-stack">
              <div class="ms-field"><label for="username">نام کاربری</label><input id="username" class="cm-input" autocomplete="username" autocapitalize="none" spellcheck="false" enterkeyhint="next" dir="auto" required></div>
              <div class="ms-field"><label for="password">رمز عبور</label><input id="password" type="password" class="cm-input" autocomplete="current-password" enterkeyhint="go" dir="ltr" required></div>
              <button type="submit" class="cm-btn cm-btn--block el" id="login-submit">ورود به پنل ${ICONS.arrowLeft}</button>
            </form>
            <div class="ms-demo-wrap">
              <p class="ms-demo-title">انتخاب حساب آزمایشی</p>
              <div class="ms-demo-list">
                <button type="button" class="ms-demo-btn" data-no-reveal data-u="aryan" data-p="Aryan@1405" aria-pressed="false"><span class="ms-demo-icon">${ICONS.phone}</span><span><strong>آرین</strong><small>مدیر · مشهد</small></span><span class="ms-demo-check">${ICONS.check}</span></button>
                <button type="button" class="ms-demo-btn" data-no-reveal data-u="pars" data-p="Pars@1405" aria-pressed="false"><span class="ms-demo-icon">${ICONS.phone}</span><span><strong>پارس</strong><small>مدیر · تهران</small></span><span class="ms-demo-check">${ICONS.check}</span></button>
                <button type="button" class="ms-demo-btn" data-no-reveal data-u="sara" data-p="Tech@1405" aria-pressed="false"><span class="ms-demo-icon">${ICONS.wrench}</span><span><strong>آرین</strong><small>تکنسین · سارا</small></span><span class="ms-demo-check">${ICONS.check}</span></button>
              </div>
            </div>
          </section>
        </div>
      </main>`;
    document.querySelectorAll('.js-theme-toggle').forEach((b) => { b.onclick = toggleTheme; });
    document.querySelectorAll('.ms-demo-btn').forEach((btn) => btn.addEventListener('click', () => {
      document.getElementById('username').value = btn.getAttribute('data-u');
      document.getElementById('password').value = btn.getAttribute('data-p');
      document.querySelectorAll('.ms-demo-btn').forEach(item => item.setAttribute('aria-pressed', String(item === btn)));
      document.getElementById('login-submit').focus({ preventScroll: true });
    }));
    document.getElementById('login-form').addEventListener('input', () => {
      document.querySelectorAll('.ms-demo-btn').forEach(item => item.setAttribute('aria-pressed', 'false'));
    });
    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submit = document.getElementById('login-submit');
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;
      if (!username || !password) return renderLoginPage('نام کاربری و رمز عبور را وارد کنید.');
      submit.setAttribute('aria-busy', 'true'); submit.disabled = true; submit.textContent = 'در حال بررسی...';
      try {
        const data = await api('/api/auth/login', { method: 'POST', body: { username, password } });
        state.user = data.user; state.shop = data.shop; state.page = 'orders';
        dismissIsland();
        navigate('/', true);
      } catch (err) { renderLoginPage(err.message); }
    });
    wireHM7(appEl);
    pendingTransition = '';
  }

  let listVersion = 0;
  async function loadOrders() {
    const version = ++listVersion;
    const params = new URLSearchParams();
    if (state.query.trim()) params.set('q', state.query.trim());
    if (state.statusFilter !== 'all') params.set('status', state.statusFilter);
    if (state.slaFilter !== 'all') params.set('sla', state.slaFilter);
    params.set('sort', state.sort);
    const stale = () => version !== listVersion || state.page !== 'orders' || routePath() !== '/';
    let data;
    try { data = await api('/api/orders?' + params.toString()); }
    catch (err) { if (stale()) return false; throw err; }
    if (stale()) return false;
    state.loadError = '';
    state.orders = data.orders; state.counts = data.counts; state.slaSummary = data.sla_summary; state.meta = data.meta;
    if (data.shop) state.shop = { ...state.shop, ...data.shop };
    return true;
  }

  /* ── Orders View Renderers ── */
  function ordersCardsMarkup() {
    if (!state.orders.length) {
      return `<div class="cm-empty ms-span-full">
        <h3 class="ms-m0">سفارشی با این فیلتر پیدا نشد</h3>
        <p class="ms-muted ms-m0">می توانید به فارسی یا انگلیسی جستجو کنید (مثلاً آیفون ۱۳، سامسونگ، ۱۰۱ یا ۴ رقم آخر IMEI).</p>
        <button type="button" class="cm-btn el" id="btn-clear-filters">نمایش همه سفارش ها</button>
      </div>`;
    }
    return state.orders.map((o) => {
      const bm = brandMeta(o.device_brand);
      return `
        <article class="ms-card cm-card rv">
          <div class="ms-card-top">
            <button type="button" class="ms-code-btn" data-copy="${esc(o.order_code)}" title="کپی کد سفارش"><bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi> ${ICONS.copy}</button>
            <span class="cm-badge ${badgeClassOfTone(o.status_tone)}">${esc(o.status_label)}</span>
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
              <button type="button" class="cm-btn cm-btn--line cm-btn--icon el" data-quick-sms="${o.id}" title="پیش نمایش پیامک" aria-label="پیامک وضعیت">${ICONS.msg}</button>
              <a class="cm-btn cm-btn--line cm-btn--sm el" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">جزئیات</a>
            </div>
          </div>
        </article>`;
    }).join('');
  }

  function kanbanNavBarHtml() {
    const pills = FLOW_STAGES.map((stKey, idx) => {
      const cnt = state.orders.filter((o) => o.status === stKey).length;
      return `<button type="button" class="ms-kb-pill ${idx === 0 ? 'is-active' : ''}" data-kb-jump="${stKey}" aria-pressed="${idx === 0}"><span class="ms-dot dot-${stKey}"></span><span>${esc(statusLabelOf(stKey))}</span><span class="ms-chip-cnt">${faNum(cnt)}</span></button>`;
    }).join('');
    const dots = FLOW_STAGES.map((stKey, idx) => `<span class="ms-kb-dot ${idx === 0 ? 'is-active' : ''}" data-kb-dot="${stKey}"></span>`).join('');
    return `
      <div class="ms-kb-bar" id="ms-kb-bar" aria-label="انتخاب ستون کانبان">
        <div class="ms-kb-pills" role="group" aria-label="مراحل کانبان">${pills}</div>
        <div class="ms-kb-meta">
          <span id="ms-kb-pos" class="ms-kb-pos">${faNum(1)} از ${faNum(FLOW_STAGES.length)} · ${esc(statusLabelOf(FLOW_STAGES[0]))}</span>
          <span class="ms-kb-dots" aria-hidden="true">${dots}</span>
        </div>
      </div>`;
  }

  function ordersKanbanMarkup() {
    return FLOW_STAGES.map((stKey) => {
      const colOrders = state.orders.filter((o) => o.status === stKey);
      const nextSt = nextStageOf(stKey);
      const cards = colOrders.length ? colOrders.map((o) => `
        <article class="ms-kb-card cm-card" data-no-reveal>
          <div class="ms-between">
            <button type="button" class="ms-code-btn" data-copy="${esc(o.order_code)}" aria-label="کپی کد سفارش ${esc(o.order_code)}"><bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi></button>
            <span class="ms-sla sla-${esc(o.sla.state)} ms-sla-inline">${esc(o.sla.label)}</span>
          </div>
          <div class="ms-kb-dev">${esc(o.device_brand)} ${esc(o.device_model)}</div>
          <div class="ms-kb-sub">${esc(o.customer_name)} · ${esc(o.issue_title)}</div>
          <div class="ms-kb-price">${fmtToman(o.estimated_cost)}</div>
          <div class="ms-kb-foot">
            <a class="cm-btn cm-btn--line cm-btn--xs el" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">جزئیات</a>
            ${nextSt ? `<button type="button" class="cm-btn cm-btn--xs el" data-advance-id="${o.id}" data-advance-to="${nextSt}"><span>به ${esc(statusLabelOf(nextSt))}</span>${ICONS.arrowLeft}</button>` : ''}
          </div>
        </article>`).join('') : '<div class="ms-kb-empty">سفارشی در این مرحله نیست</div>';
      return `
        <div class="ms-kb-col kb-st-${stKey}" data-kb-col="${stKey}">
          <div class="ms-kb-head">
            <div class="ms-kb-title"><span class="ms-dot dot-${stKey}"></span><span>${esc(statusLabelOf(stKey))}</span></div>
            <span class="ms-chip-cnt">${faNum(colOrders.length)}</span>
          </div>
          <div class="ms-kb-list">${cards}</div>
        </div>`;
    }).join('');
  }

  function ordersTableMarkup() {
    if (!state.orders.length) {
      return `<div class="cm-empty"><h3 class="ms-m0">سفارشی برای نمایش در جدول نیست</h3><button type="button" class="cm-btn el" id="btn-clear-filters">نمایش همه سفارش ها</button></div>`;
    }
    const rows = state.orders.map((o) => `
      <tr>
        <td data-v="${esc(o.order_code)}"><a class="ms-table-link ms-mono" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">#${esc(o.order_code)}</a></td>
        <td data-v="${esc(o.device_brand + ' ' + o.device_model)}"><strong>${esc(o.device_brand)} ${esc(o.device_model)}</strong><div class="ms-table-sub">${esc(o.issue_title)}</div></td>
        <td data-v="${esc(o.customer_name)}"><strong>${esc(o.customer_name)}</strong><div class="ms-table-sub"><span class="ms-mono">${esc(o.customer_phone)}</span></div></td>
        <td data-v="${Number(o.status_step || 0)}"><span class="cm-badge ${badgeClassOfTone(o.status_tone)}">${esc(o.status_label)}</span></td>
        <td data-v="${esc(o.sla.state)}"><span class="ms-sla sla-${esc(o.sla.state)} ms-sla-inline">${esc(o.sla.label)}</span></td>
        <td class="ms-td-num" data-v="${Number(o.estimated_cost || 0)}"><strong>${fmtToman(o.estimated_cost)}</strong></td>
        <td>
          <div class="ms-inline-row">
            <button type="button" class="cm-btn cm-btn--line cm-btn--icon el" data-quick-sms="${o.id}" aria-label="پیامک">${ICONS.msg}</button>
            <a class="cm-btn cm-btn--line cm-btn--xs el" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">باز</a>
          </div>
        </td>
      </tr>`).join('');
    return `
      <div class="cm-tablewrap" tabindex="0" role="region" aria-label="جدول قابل پیمایش سفارش ها">
        <table class="cm-table" id="orders-table" data-hm7="table">
          <caption>لیست قابل مرتب سازی سفارش ها (ارقام فارسی)</caption>
          <thead>
            <tr>
              <th data-sort="text">کد سفارش</th>
              <th data-sort="text">دستگاه</th>
              <th data-sort="text">مشتری</th>
              <th data-sort="num">مرحله</th>
              <th data-sort="text">سررسید</th>
              <th data-sort="num">برآورد هزینه</th>
              <th>اقدام</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function progressBarHtml(order) {
    const segs = [];
    for (let i = 1; i <= 5; i++) {
      let cls = 'ms-prog-seg';
      if (order.status === 'cancelled') cls += ' is-cancel';
      else if (order.status === 'delivered') cls += ' is-done';
      else if (i <= order.status_step) cls += ' is-filled';
      segs.push(`<span class="${cls}"></span>`);
    }
    return `<div class="ms-progress" aria-hidden="true">${segs.join('')}</div>`;
  }

  function statusChipsMarkup() {
    const statuses = [{ key: 'all', short: 'همه' }, ...(state.meta?.statuses || [])];
    return statuses.map(({ key, short }) => `
      <button type="button" class="cm-chip" aria-pressed="${state.statusFilter === key}" data-st="${esc(key)}">
        ${esc(short)} <span class="cm-chip__count ms-chip-cnt">${faNum(state.counts[key] ?? 0)}</span>
      </button>`).join('');
  }

  function renderOrdersContainer() {
    if (state.viewMode === 'kanban') {
      return `${kanbanNavBarHtml()}<section class="ms-kanban" id="orders-grid" aria-label="بورد کانبان">${ordersKanbanMarkup()}</section>`;
    }
    if (state.viewMode === 'table') {
      return `<section id="orders-grid" aria-label="جدول سفارش ها">${ordersTableMarkup()}</section>`;
    }
    return `<section class="ms-orders-grid" id="orders-grid" aria-label="کارت های سفارش">${ordersCardsMarkup()}</section>`;
  }

  function signalsStripHtml() {
    const s = state.slaSummary || {};
    const active = s.active ?? 0;
    const overdue = s.overdue ?? 0;
    const ready = state.counts.ready ?? 0;
    const overLvl = overdue > 0 ? 'fail' : 'ok';
    const actLvl = hm7Level(active, 8, 12, 'used');
    return `
      <div class="ms-signals-wrap">
        <ul class="signals" aria-label="نوار وضعیت فوری">
          <li><button type="button" class="signal signal-${actLvl}" data-sig="all"><span class="lamp lamp-${actLvl}"></span><span class="signal-label">فعال</span><span class="signal-value">${faNum(active)}</span></button></li>
          <li><button type="button" class="signal signal-ok" data-sig="ready"><span class="lamp lamp-${ready > 0 ? 'ok' : 'unknown'}"></span><span class="signal-label">آماده تحویل</span><span class="signal-value">${faNum(ready)}</span></button></li>
          <li><button type="button" class="signal signal-${overLvl}" data-sig="overdue"><span class="lamp lamp-${overLvl}"></span><span class="signal-label">تاخیر</span><span class="signal-value">${faNum(overdue)}</span></button></li>
          <li><button type="button" class="signal signal-ok" data-sig="probe"><span class="lamp lamp-ok"></span><span class="signal-label">ایزولاسیون</span><span class="signal-value">HTTP 404</span></button></li>
        </ul>
      </div>`;
  }

  function heroTilesHtml() {
    const tiles = [
      { key: 'all', lbl: 'همه', val: state.counts.all ?? 0, sub: 'کل پرونده ها', lvl: 'ok' },
      { key: 'pending', lbl: 'در انتظار', val: state.counts.pending ?? 0, sub: 'پذیرش جدید', lvl: 'unknown' },
      { key: 'diagnosing', lbl: 'عیب یابی', val: state.counts.diagnosing ?? 0, sub: 'بررسی فنی', lvl: 'ok' },
      { key: 'waiting_parts', lbl: 'انتظار قطعه', val: state.counts.waiting_parts ?? 0, sub: 'تامین قطعه', lvl: (state.counts.waiting_parts || 0) > 2 ? 'warn' : 'ok' },
      { key: 'repairing', lbl: 'در حال تعمیر', val: state.counts.repairing ?? 0, sub: 'روی میز کار', lvl: 'ok' },
      { key: 'ready', lbl: 'آماده تحویل', val: state.counts.ready ?? 0, sub: 'آماده تسویه', lvl: 'ok' },
    ];
    return tiles.map((t) => `
      <button type="button" class="tile lvl-${t.lvl} ${state.statusFilter === t.key ? 'is-on' : ''}" data-st="${t.key}">
        <span class="tile-label">${esc(t.lbl)}</span>
        <span class="tile-value">${faNum(t.val)}</span>
        <span class="tile-sub">${esc(t.sub)}</span>
      </button>`).join('');
  }

  function renderOrdersPage() {
    captureNavState(`orders:${state.viewMode}:${state.loading ? 'loading' : 'ready'}`);
    resetFrameControllers();
    const s = state.slaSummary || {};
    const active = s.active ?? 0;
    const overdue = s.overdue ?? 0;
    const ready = state.counts.ready ?? 0;
    const heroLvl = overdue > 0 ? 'warn' : 'ok';
    const onTimePct = active > 0 ? Math.round(((active - overdue) / active) * 100) : null;
    const readyPct = active > 0 ? Math.round((ready / active) * 100) : null;
    const overduePct = active > 0 ? Math.round((overdue / active) * 100) : 0;
    const onTimeLvl = hm7Level(onTimePct, 80, 60, 'remaining');

    const skeletonHtml = state.loading ? `
      <div class="ms-skel-row">
        ${[1, 2, 3].map(() => `<div class="ms-skel-card"><div class="cm-skel cm-skel--line"></div><div class="cm-skel cm-skel--line"></div><div class="cm-skel cm-skel--line"></div></div>`).join('')}
      </div>` : '';
    const errHtml = state.loadError ? `
      <div class="notice notice-fail" role="alert">
        ${ICONS.warn}
        <span class="ms-grow">${esc(state.loadError)}</span>
        <button type="button" class="cm-btn cm-btn--sm el" id="btn-retry">تلاش مجدد</button>
      </div>` : '';

    const bodyHtml = `
      <button type="button" id="mobile-summary" aria-expanded="false" aria-controls="shop-stats">
        <span><strong>${faNum(active)}</strong>فعال</span>
        <span><strong>${faNum(ready)}</strong>آماده تحویل</span>
        <span><strong>${faNum(overdue)}</strong>تاخیر</span>
        <span class="ms-stats-more">${ICONS.chevron}<span>گزارش</span></span>
      </button>
      <div id="shop-stats">
      ${signalsStripHtml()}
      <section class="hero-frame lvl-${heroLvl}">
        <div class="hero">
          <div class="ms-hero-top">
            <div class="ms-hero-main">
              <div class="hero-head">
                <div class="hero-mark lvl-${heroLvl}">${ICONS.shield}</div>
                <span class="hero-kicker">اتاق فرمان تعمیرگاه · ${esc(state.shop?.city || '')}</span>
              </div>
              <h1 class="hero-title ms-hero-title">${esc(state.shop?.name || 'مدیریت سفارش ها')}</h1>
              <p class="hero-sub">${overdue > 0 ? `${faNum(overdue)} سفارش دارای تاخیر تحویل نیاز به پیگیری فوری دارند.` : 'همه سفارش های فعال در محدوده سررسید مجاز قرار دارند.'}</p>
              <div class="ms-hero-actions">
                <button type="button" class="cm-btn cm-btn--sm cm-btn--stage el" id="btn-new-order">${ICONS.plus}<span>پذیرش جدید</span></button>
                <button type="button" class="cm-btn cm-btn--sm cm-btn--stage-ghost el" id="btn-probe">${ICONS.shield}<span>تست زنده جداسازی</span></button>
              </div>
            </div>
            <div class="ms-hero-side">
              ${ringGaugeHtml(onTimePct, onTimeLvl, 'به موقع', 'ms-hero-ring')}
            </div>
          </div>
          <div id="pipe-host">${pipelineSvgBar()}</div>
          <div class="tiles" role="list" aria-label="وضعیت های سفارش">${heroTilesHtml()}</div>
        </div>
      </section>

      <section class="ms-kpi-grid" aria-label="شاخص های کلیدی">
        <button type="button" class="cm-stat ms-kpi-btn rv" id="kpi-card-active">
          <div class="ms-between"><span class="cm-stat__label">سفارش های فعال</span><span class="ms-kpi-ic">${ICONS.wrench}</span></div>
          <div class="cm-stat__value" id="kpi-active">${faNum(active)}</div>
          <div class="ms-kpi-meter">${meterHtml(Math.min(100, active * 10), hm7Level(active * 10, 70, 90, 'used'), 'بار کاری میز', 70, 90)}</div>
        </button>
        <button type="button" class="cm-stat ms-kpi-btn rv ${state.statusFilter === 'ready' ? 'is-on lvl-ok' : ''}" id="kpi-card-ready">
          <div class="ms-between"><span class="cm-stat__label">آماده تحویل</span><span class="ms-kpi-ic ic-ok">${ICONS.check}</span></div>
          <div class="cm-stat__value is-ok" id="kpi-ready">${faNum(ready)}</div>
          <div class="ms-kpi-meter">${meterHtml(readyPct, 'ok', 'سهم از فعال ها', 70, 90)}</div>
        </button>
        <button type="button" class="cm-stat ms-kpi-btn rv ${state.slaFilter === 'overdue' ? 'is-on lvl-fail' : ''}" id="kpi-card-overdue">
          <div class="ms-between"><span class="cm-stat__label">دارای تاخیر</span><span class="ms-kpi-ic ic-danger">${ICONS.clock}</span></div>
          <div class="cm-stat__value is-danger" id="kpi-overdue">${faNum(overdue)}</div>
          <div class="ms-kpi-meter">${meterHtml(overduePct, overdue > 0 ? 'fail' : 'ok', 'نسبت تاخیر SLA', 20, 40)}</div>
        </button>
        <div class="cm-stat rv">
          <div class="ms-between"><span class="cm-stat__label">مانده آماده تسویه</span><span class="ms-kpi-ic ic-warn">${ICONS.wallet}</span></div>
          <div class="cm-stat__value ms-kpi-val-sm" id="kpi-rev">${fmtToman(s.revenue_ready ?? 0)}</div>
          <div class="ms-kpi-meter">${meterHtml(ready > 0 ? 100 : null, ready > 0 ? 'warn' : 'unknown', 'وضعیت تسویه', 70, 90)}</div>
        </div>
      </section>

      </div>
      <section class="ms-toolbar" aria-label="جستجو و فیلتر">
        <div class="ms-search-row">
          <div class="ms-search-box">
            ${ICONS.search}
            <input id="search-input" class="cm-input" type="search" inputmode="search" aria-label="جستجوی مشتری، مدل گوشی، کد سفارش یا IMEI" placeholder="جستجوی مشتری، گوشی یا کد" value="${esc(state.query)}">
            <span class="ms-kbd ms-mono">/</span>
          </div>
          <div class="ms-sel-wrap">
            <div class="cm-select">
              <select id="sla-select" aria-label="فیلتر سررسید">
                <option value="all" ${state.slaFilter === 'all' ? 'selected' : ''}>همه سررسیدها</option>
                <option value="attention" ${state.slaFilter === 'attention' ? 'selected' : ''}>نیازمند توجه (فوری/تاخیر)</option>
                <option value="overdue" ${state.slaFilter === 'overdue' ? 'selected' : ''}>فقط دارای تاخیر</option>
              </select>
            </div>
          </div>
          <div class="ms-sel-wrap">
            <div class="cm-select">
              <select id="sort-select" aria-label="مرتب سازی">
                <option value="updated_desc" ${state.sort === 'updated_desc' ? 'selected' : ''}>آخرین تغییر</option>
                <option value="promised_asc" ${state.sort === 'promised_asc' ? 'selected' : ''}>نزدیک ترین سررسید</option>
                <option value="cost_desc" ${state.sort === 'cost_desc' ? 'selected' : ''}>بیشترین مبلغ</option>
                <option value="created_desc" ${state.sort === 'created_desc' ? 'selected' : ''}>جدیدترین پذیرش</option>
              </select>
            </div>
          </div>
          <div class="seg-wrap cm-tabs tb-wrap ms-view-tabs" id="view-seg-tabs">
            <span class="tb-ind" aria-hidden="true"></span>
            <button type="button" class="tb-it ${state.viewMode === 'grid' ? 'on' : ''}" data-view-tab="grid">${ICONS.grid}<span>کارت</span></button>
            <button type="button" class="tb-it ${state.viewMode === 'kanban' ? 'on' : ''}" data-view-tab="kanban">${ICONS.kanban}<span>کانبان</span></button>
            <button type="button" class="tb-it ${state.viewMode === 'table' ? 'on' : ''}" data-view-tab="table">${ICONS.table}<span>جدول</span></button>
          </div>
          <button type="button" class="cm-btn cm-btn--line cm-btn--icon el" id="btn-refresh" aria-label="به روز رسانی">${ICONS.refresh}</button>
        </div>
        <div class="cm-chips" id="status-chips" role="group" aria-label="فیلتر وضعیت">${statusChipsMarkup()}</div>
      </section>

      ${skeletonHtml}
      ${errHtml}
      ${state.loading || state.loadError ? '' : renderOrdersContainer()}`;

    appEl.innerHTML = renderNavShell(state.viewMode, bodyHtml, 'سفارش ها');
    bindShell();
    bindOrderGridEvents();
    bindChipsEvents();
    document.querySelectorAll('[data-sig]').forEach((b) => b.addEventListener('click', async () => {
      const k = b.getAttribute('data-sig');
      if (k === 'probe') { state.modalProbe = true; state.probeResult = null; renderOrdersPage(); return; }
      if (k === 'overdue') { state.slaFilter = 'overdue'; state.statusFilter = 'all'; }
      else { state.statusFilter = k; state.slaFilter = 'all'; }
      await refreshOrdersPartial();
    }));
    document.getElementById('btn-new-order')?.addEventListener('click', openNewOrderSheet);
    document.getElementById('btn-probe')?.addEventListener('click', () => { state.modalProbe = true; state.probeResult = null; renderOrdersPage(); });
    document.getElementById('btn-retry')?.addEventListener('click', async () => { await refreshOrdersPartial(); });
    document.getElementById('kpi-card-active')?.addEventListener('click', async () => { state.statusFilter = 'all'; state.slaFilter = 'all'; await refreshOrdersPartial(); });
    document.getElementById('kpi-card-ready')?.addEventListener('click', async () => { state.statusFilter = state.statusFilter === 'ready' ? 'all' : 'ready'; state.slaFilter = 'all'; await refreshOrdersPartial(); });
    document.getElementById('kpi-card-overdue')?.addEventListener('click', async () => { state.slaFilter = state.slaFilter === 'overdue' ? 'all' : 'overdue'; state.statusFilter = 'all'; await refreshOrdersPartial(); });
    const summary = document.getElementById('mobile-summary');
    summary.addEventListener('click', () => {
      summary.setAttribute('aria-expanded', String(summary.getAttribute('aria-expanded') !== 'true'));
    });
    const searchInput = document.getElementById('search-input');
    searchInput?.addEventListener('input', () => {
      state.query = searchInput.value;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(refreshOrdersPartial, 180);
    });
    document.getElementById('sla-select')?.addEventListener('change', async (e) => { state.slaFilter = e.target.value; await refreshOrdersPartial(); });
    document.getElementById('sort-select')?.addEventListener('change', async (e) => { state.sort = e.target.value; await refreshOrdersPartial(); });
    document.getElementById('btn-refresh')?.addEventListener('click', async () => { if (await refreshOrdersPartial()) toast('لیست سفارش ها به روز رسانی شد'); });

    const seg = document.getElementById('view-seg-tabs');
    // HM7.init already wires .tb-wrap. Read its selected tab after keyboard/click handling.
    const selectView = (event) => {
      const tab = event.type === 'click' ? event.target.closest('[data-view-tab]') : seg.querySelector('[aria-selected="true"]');
      const mode = tab?.dataset.viewTab;
      if (!mode || mode === state.viewMode) return;
      setViewMode(mode);
      document.querySelector('#view-seg-tabs .on')?.focus({ preventScroll: true });
    };
    seg?.addEventListener('click', selectView);
    seg?.addEventListener('keydown', selectView);
  }

  function setViewMode(mode) {
    state.viewMode = mode;
    try { localStorage.setItem('ms_view', mode); } catch (_) {}
    renderOrdersPage();
  }

  async function refreshOrdersPartial() {
    if (state.page !== 'orders' || routePath() !== '/') return false;
    const retry = Boolean(state.loadError);
    try { if (!await loadOrders()) return false; }
    catch (err) {
      if (err.status === 401) navigate('/login', true);
      else { state.loadError = err.status ? err.message : 'دریافت سفارش ها ممکن نشد. اتصال خود را بررسی کنید.'; renderOrdersPage(); }
      return false;
    }
    state.loading = false;
    if (retry) { renderOrdersPage(); return true; }
    const grid = document.getElementById('orders-grid');
    const chips = document.getElementById('status-chips');
    const pipeHost = document.getElementById('pipe-host');
    const mainEl = document.querySelector('.ms-main');
    if (mainEl) mainEl.dataset.view = state.viewMode;
    if (grid && chips) {
      const oldBar = document.getElementById('ms-kb-bar');
      if (state.viewMode === 'kanban') {
        grid.className = 'ms-kanban';
        grid.innerHTML = ordersKanbanMarkup();
        if (oldBar) oldBar.outerHTML = kanbanNavBarHtml();
        else grid.insertAdjacentHTML('beforebegin', kanbanNavBarHtml());
      } else if (state.viewMode === 'table') {
        oldBar?.remove();
        grid.className = '';
        grid.innerHTML = ordersTableMarkup();
      } else {
        oldBar?.remove();
        grid.className = 'ms-orders-grid';
        grid.innerHTML = ordersCardsMarkup();
      }
      chips.innerHTML = statusChipsMarkup();
      if (pipeHost) pipeHost.innerHTML = pipelineSvgBar();
      bindOrderGridEvents();
      document.getElementById('sla-select').value = state.slaFilter;
      document.querySelectorAll('.tile[data-st]').forEach(tile => {
        const selected = tile.dataset.st === state.statusFilter;
        tile.classList.toggle('is-on', selected);
        tile.setAttribute('aria-pressed', String(selected));
      });
      document.getElementById('kpi-card-ready')?.classList.toggle('is-on', state.statusFilter === 'ready');
      document.getElementById('kpi-card-overdue')?.classList.toggle('is-on', state.slaFilter === 'overdue');
      wireHM7(grid);
      const s = state.slaSummary || {};
      const elAct = document.getElementById('kpi-active');
      const elReady = document.getElementById('kpi-ready');
      const elOver = document.getElementById('kpi-overdue');
      const elRev = document.getElementById('kpi-rev');
      if (elAct) elAct.textContent = faNum(s.active ?? 0);
      if (elReady) elReady.textContent = faNum(state.counts.ready ?? 0);
      if (elOver) elOver.textContent = faNum(s.overdue ?? 0);
      if (elRev) elRev.textContent = fmtToman(s.revenue_ready ?? 0);
      applyGauges(appEl);
    } else {
      renderOrdersPage();
    }
    return true;
  }

  function bindKanbanNav() {
    const board = document.getElementById('orders-grid');
    const bar = document.getElementById('ms-kb-bar');
    if (!board || !bar || !board.classList.contains('ms-kanban')) return;
    const pillsWrap = bar.querySelector('.ms-kb-pills');
    const pills = Array.from(bar.querySelectorAll('[data-kb-jump]'));
    const dots = Array.from(bar.querySelectorAll('[data-kb-dot]'));
    const cols = Array.from(board.querySelectorAll('[data-kb-col]'));
    const posEl = document.getElementById('ms-kb-pos');
    let activeStage = FLOW_STAGES[0];
    let lockUntil = 0;
    const setActive = (stKey, scrollPill = true) => {
      if (stKey === activeStage && !scrollPill) return;
      const changed = stKey !== activeStage;
      activeStage = stKey;
      const idx = Math.max(0, FLOW_STAGES.indexOf(stKey));
      pills.forEach((p) => {
        const on = p.dataset.kbJump === stKey;
        p.classList.toggle('is-active', on);
        p.setAttribute('aria-pressed', String(on));
        if (on && scrollPill && changed && pillsWrap) {
          const pr = p.getBoundingClientRect();
          const wr = pillsWrap.getBoundingClientRect();
          const delta = (pr.left + pr.width / 2) - (wr.left + wr.width / 2);
          pillsWrap.scrollBy({ left: delta, behavior: 'smooth' });
        }
      });
      dots.forEach((d) => d.classList.toggle('is-active', d.dataset.kbDot === stKey));
      if (posEl) posEl.textContent = `${faNum(idx + 1)} از ${faNum(FLOW_STAGES.length)} · ${statusLabelOf(stKey)}`;
    };
    pills.forEach((p) => p.addEventListener('click', () => {
      const key = p.dataset.kbJump;
      const col = board.querySelector(`[data-kb-col="${key}"]`);
      if (!col) return;
      lockUntil = Date.now() + 700;
      setActive(key, true);
      const delta = col.getBoundingClientRect().right - board.getBoundingClientRect().right;
      board.scrollBy({ left: delta, behavior: reducedMotion() ? 'auto' : 'smooth' });
      setTimeout(() => {
        const rem = col.getBoundingClientRect().right - board.getBoundingClientRect().right;
        if (Math.abs(rem) > 6) board.scrollBy({ left: rem, behavior: 'auto' });
      }, 420);
    }));
    let raf = 0;
    const syncFromScroll = () => {
      raf = 0;
      if (Date.now() < lockUntil || !cols.length) return;
      const boardRight = board.getBoundingClientRect().right;
      let best = cols[0];
      let bestDist = Infinity;
      cols.forEach((col) => {
        const dist = Math.abs(col.getBoundingClientRect().right - boardRight);
        if (dist < bestDist) { bestDist = dist; best = col; }
      });
      if (best?.dataset.kbCol && best.dataset.kbCol !== activeStage) setActive(best.dataset.kbCol, true);
    };
    board.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(syncFromScroll); }, { passive: true });
    board.addEventListener('scrollend', () => { lockUntil = 0; }, { passive: true });
  }

  function bindOrderGridEvents() {
    bindKanbanNav();
    document.querySelectorAll('[data-order]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); navigate('/orders/' + el.getAttribute('data-order')); }));
    document.querySelectorAll('[data-copy]').forEach((el) => el.addEventListener('click', () => copyText(el.getAttribute('data-copy'), 'کد سفارش کپی شد')));
    document.querySelectorAll('[data-quick-sms]').forEach((el) => el.addEventListener('click', async () => {
      try { state.modalSms = await api('/api/orders/' + el.getAttribute('data-quick-sms') + '/sms-template'); rerenderCurrent(); }
      catch (err) { toast(err.message, true); }
    }));
    document.querySelectorAll('[data-advance-id]').forEach((el) => el.addEventListener('click', async () => {
      const id = el.getAttribute('data-advance-id');
      const to = el.getAttribute('data-advance-to');
      el.setAttribute('aria-busy', 'true'); el.disabled = true;
      try {
        await api(`/api/orders/${id}/status`, { method: 'PATCH', body: { status: to, note: 'انتقال سریع از بورد کانبان' } });
        toast(`به مرحله «${statusLabelOf(to)}» منتقل شد`);
        await refreshOrdersPartial();
      } catch (err) { toast(err.message, true); el.removeAttribute('aria-busy'); el.disabled = false; }
    }));
    document.getElementById('btn-clear-filters')?.addEventListener('click', async () => {
      state.query = ''; state.statusFilter = 'all'; state.slaFilter = 'all';
      const si = document.getElementById('search-input'); if (si) si.value = '';
      await refreshOrdersPartial();
    });
  }

  function bindChipsEvents() {
    // The toolbar and pipeline are replaced independently. Delegate once per main element.
    document.querySelector('.ms-main').addEventListener('click', async (event) => {
      const el = event.target.closest('[data-st], [data-pipe-st]');
      if (!el) return;
      state.statusFilter = el.dataset.st || el.dataset.pipeSt;
      state.slaFilter = 'all';
      const group = el.closest('#status-chips, #pipe-host');
      if (await refreshOrdersPartial() && group && !el.isConnected && document.activeElement === document.body) {
        group.querySelectorAll('button').forEach(b => {
          if ((b.dataset.st || b.dataset.pipeSt) === state.statusFilter) b.focus({ preventScroll: true });
        });
      }
    });
  }

  /* ── HM7 Draggable Bottom Sheet: New Order ── */
  function renderNewOrderSheetHtml() {
    return `
      <section class="cm-hsheet" id="new-order-sheet" data-hm7="sheet" aria-labelledby="new-order-h">
        <header class="cm-hsheet__head">
          <h2 id="new-order-h" class="cm-hsheet__title">ثبت پذیرش جدید</h2>
          <button type="button" class="cm-hsheet__x" data-sheet-close aria-label="بستن">${ICONS.close}</button>
        </header>
        <div class="cm-hsheet__body">
          <form id="new-order-form" class="ms-col-stack cm-form">
            <div class="ms-grid-2">
              <div class="ms-field"><label for="no-name">نام مشتری</label><input id="no-name" class="cm-input" required></div>
              <div class="ms-field"><label for="no-phone">شماره تماس</label><input id="no-phone" class="cm-input ms-mono" inputmode="tel" required></div>
              <div class="ms-field"><label for="no-brand">برند</label><input id="no-brand" class="cm-input" placeholder="Apple / Samsung" required></div>
              <div class="ms-field"><label for="no-model">مدل دستگاه</label><input id="no-model" class="cm-input" placeholder="iPhone 15" required></div>
              <div class="ms-field"><label for="no-color">رنگ</label><input id="no-color" class="cm-input"></div>
              <div class="ms-field"><label for="no-imei">۴ رقم آخر IMEI</label><input id="no-imei" class="cm-input ms-mono" inputmode="numeric" maxlength="4"></div>
            </div>
            <div class="ms-field"><label for="no-issue">عنوان ایراد</label><input id="no-issue" class="cm-input" required></div>
            <div class="ms-field"><label for="no-desc">توضیحات</label><textarea id="no-desc" class="cm-textarea"></textarea></div>
            <div class="ms-grid-2">
              <div class="ms-field"><label for="no-cost">برآورد هزینه (تومان)</label><input id="no-cost" class="cm-input" type="number" inputmode="numeric" min="0" value="0"></div>
              <div class="ms-field"><label for="no-deposit">بیعانه (تومان)</label><input id="no-deposit" class="cm-input" type="number" inputmode="numeric" min="0" value="0"></div>
              <div class="ms-field"><label for="no-priority">اولویت</label><div class="cm-select"><select id="no-priority"><option value="normal">عادی</option><option value="urgent">فوری</option><option value="express">اکسپرس</option></select></div></div>
              <div class="ms-field"><label for="no-hours">مهلت تحویل (ساعت)</label><input id="no-hours" class="cm-input" type="number" inputmode="numeric" min="1" max="720" value="24"></div>
            </div>
            <div class="ms-field"><label for="no-lock">رمز یا الگوی دستگاه (اختیاری)</label><input id="no-lock" class="cm-input"></div>
          </form>
        </div>
        <footer class="cm-hsheet__foot">
          <div class="ms-end">
            <button type="button" class="cm-btn cm-btn--line" data-sheet-close>انصراف</button>
            <button type="button" class="cm-btn el" id="no-submit">ثبت سفارش</button>
          </div>
        </footer>
      </section>`;
  }

  function openNewOrderSheet() {
    const el = document.getElementById('new-order-sheet');
    if (!el) return;
    if (H?.sheet) {
      sheetCtrl = el._hmSheet || H.sheet(el);
      sheetCtrl.open();
    } else {
      el.hidden = false;
    }
  }

  function bindNewOrderSheet() {
    const el = document.getElementById('new-order-sheet');
    const form = document.getElementById('new-order-form');
    if (!el || !form) return;
    if (H?.sheet && !el._hmSheet) sheetCtrl = H.sheet(el);
    document.getElementById('no-submit')?.addEventListener('click', () => form.requestSubmit());
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('no-submit');
      btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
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
        if (el._hmSheet) el._hmSheet.close();
        toast(`سفارش ${created.order_code} ثبت شد`);
        navigate('/orders/' + created.id);
      } catch (err) { toast(err.message, true); btn.removeAttribute('aria-busy'); btn.disabled = false; }
    });
  }

  /* ── HM7 Dialogs: SMS, Isolation Probe, Destructive Cancel ── */
  function renderSmsModalHtml() {
    if (!state.modalSms) return '';
    return `
      <div class="overlay ms-overlay" id="sms-scrim">
        <div class="dialog cm-sheet dialog-md" role="dialog" aria-modal="true">
          <header class="dialog-head"><h2>قالب پیامک وضعیت سفارش</h2><button type="button" class="cm-btn cm-btn--line cm-btn--icon" id="sms-close" aria-label="بستن">${ICONS.close}</button></header>
          <div class="dialog-body">
            <p class="ms-small ms-muted ms-m0">گیرنده: <span class="ms-mono">${esc(state.modalSms.customer_phone)}</span></p>
            <textarea id="sms-text" class="cm-textarea ms-textarea-tall" readonly>${esc(state.modalSms.message)}</textarea>
          </div>
          <footer class="dialog-foot">
            <button type="button" class="cm-btn cm-btn--line" id="sms-close-2">بستن</button>
            <button type="button" class="cm-btn el" id="sms-copy">${ICONS.copy}<span>کپی متن پیامک</span></button>
          </footer>
        </div>
      </div>`;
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
      <div class="overlay ms-overlay" id="probe-scrim">
        <div class="dialog cm-sheet dialog-md" role="dialog" aria-modal="true">
          <header class="dialog-head"><h2>تست زنده جداسازی تعمیرگاه ها (بک اند)</h2><button type="button" class="cm-btn cm-btn--line cm-btn--icon" id="probe-close" aria-label="بستن">${ICONS.close}</button></header>
          <div class="dialog-body">
            <p class="ms-small ms-muted ms-m0">تعمیرگاه فعال شما: <strong>${esc(state.shop?.name)}</strong> (<span class="ms-mono">shop_id=${esc(state.shop?.id)}</span>). شناسه سفارش تعمیرگاه دیگر را بررسی کنید (پیشنهاد: <span class="ms-mono">${otherHint}</span>):</p>
            <form id="probe-form" class="ms-col-stack">
              <div class="ms-field"><label for="probe-id">شناسه عددی سفارش (ID)</label><input id="probe-id" class="cm-input ms-mono" type="number" min="1" value="${esc(probeIdVal)}" required></div>
              <button type="submit" class="cm-btn cm-btn--block el" id="probe-submit">${ICONS.shield}<span>ارسال درخواست واقعی به API</span></button>
            </form>
            ${resHtml}
          </div>
        </div>
      </div>`;
  }

  function renderCancelConfirmHtml() {
    if (!state.modalCancelConfirm || !state.currentOrder) return '';
    const o = state.currentOrder;
    return `
      <div class="overlay ms-overlay" id="cancel-scrim">
        <div class="dialog cm-sheet dialog-md" role="dialog" aria-modal="true">
          <header class="dialog-head"><h2>تایید لغو سفارش <bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi></h2><button type="button" class="cm-btn cm-btn--line cm-btn--icon" id="cancel-close" aria-label="بستن">${ICONS.close}</button></header>
          <div class="dialog-body">
            <div class="notice notice-warn">${ICONS.warn}<span>لغو سفارش باعث تغییر وضعیت به «لغو شده» می شود. تاریخچه اقدامات و اطلاعات قبلی دستگاه و بیعانه حذف نمی شوند.</span></div>
            <div class="ms-field"><label for="cancel-note">علت لغو (الزامی در بک اند)</label><textarea id="cancel-note" class="cm-textarea" placeholder="مثلاً انصراف مشتری قبل از تهیه قطعه..."></textarea></div>
          </div>
          <footer class="dialog-foot">
            <button type="button" class="cm-btn cm-btn--line" id="cancel-no">بازگشت</button>
            <button type="button" class="cm-btn cm-btn--sale" id="cancel-yes">تایید و لغو سفارش</button>
          </footer>
        </div>
      </div>`;
  }

  function bindSmsModal(rerender) {
    if (!state.modalSms) return;
    const close = () => { state.modalSms = null; rerender(); };
    document.getElementById('sms-close')?.addEventListener('click', close);
    document.getElementById('sms-close-2')?.addEventListener('click', close);
    document.getElementById('sms-scrim')?.addEventListener('click', (e) => { if (e.target.id === 'sms-scrim') close(); });
    document.getElementById('sms-copy')?.addEventListener('click', () => copyText(state.modalSms.message, 'متن پیامک کپی شد'));
  }

  function bindProbeModal() {
    if (!state.modalProbe) return;
    const close = () => { state.modalProbe = false; state.probeResult = null; rerenderCurrent(); };
    document.getElementById('probe-close')?.addEventListener('click', close);
    document.getElementById('probe-scrim')?.addEventListener('click', (e) => { if (e.target.id === 'probe-scrim') close(); });
    document.getElementById('probe-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('probe-id').value.trim();
      state.probeId = id;
      const res = await fetch(appPath('/api/orders/' + encodeURIComponent(id)), { credentials: 'same-origin' });
      let data = null;
      try { data = await res.json(); } catch (_) {}
      state.probeResult = res.ok
        ? { ok: true, status: res.status, detail: `دسترسی مجاز — سفارش #${data?.order?.order_code} متعلق به همین تعمیرگاه است.` }
        : { ok: false, status: res.status, detail: data?.detail || 'دسترسی مسدود شد.' };
      pulseIsland(`HTTP ${res.status}`, res.status === 404 ? 'ok' : 'warn');
      rerenderCurrent();
    });
  }

  function bindCancelConfirmModal() {
    if (!state.modalCancelConfirm || !state.currentOrder) return;
    const close = () => { state.modalCancelConfirm = false; renderOrderDetailPage(); };
    document.getElementById('cancel-close')?.addEventListener('click', close);
    document.getElementById('cancel-no')?.addEventListener('click', close);
    document.getElementById('cancel-scrim')?.addEventListener('click', (e) => { if (e.target.id === 'cancel-scrim') close(); });
    document.getElementById('cancel-yes')?.addEventListener('click', async () => {
      const note = document.getElementById('cancel-note')?.value.trim() || '';
      if (!note) { toast('نوشتن علت لغو الزامی است', true); return; }
      const o = state.currentOrder;
      try {
        const res = await api(`/api/orders/${o.id}/status`, { method: 'PATCH', body: { status: 'cancelled', note, estimated_cost: Number(document.getElementById('st-cost')?.value || o.estimated_cost || 0) } });
        state.currentOrder = res.order; state.selectedStatus = res.order.status; state.modalCancelConfirm = false;
        toast('سفارش لغو شد و در تاریخچه ثبت گردید');
        renderOrderDetailPage();
      } catch (err) { toast(err.message, true); }
    });
  }

  /* ── Settings & Security Page (HM7 .cm-set) ── */
  function renderSettingsPage() {
    captureNavState('settings');
    resetFrameControllers();
    const dk = currentTheme() === 'dark';
    const bodyHtml = `
      <div class="ms-set-grid">
        <section class="cm-set">
          <div class="cm-set__head">ظاهر و تجربه کاربری</div>
          <div class="cm-set__group">
            <div class="cm-set__row">
              <span class="cm-set__ico">${dk ? ICONS.moon : ICONS.sun}</span>
              <div class="ms-grow"><div class="cm-set__title">تم تیره</div><div class="cm-set__sub">ذخیره محلی در مرورگر بدون نیاز به بارگذاری مجدد</div></div>
              <button type="button" class="cm-set__switch js-theme-switch" role="switch" aria-checked="${dk}" aria-label="تم تیره"></button>
            </div>
            <div class="cm-set__row">
              <span class="cm-set__ico cm-set__ico--ok">${ICONS.grid}</span>
              <div class="ms-grow"><div class="cm-set__title">نمای پیش فرض سفارش ها</div><div class="cm-set__sub">انتخاب بین کارت، کانبان و جدول مرتب سازی</div></div>
              <div class="cm-select ms-sel-wrap">
                <select id="pref-default-view" aria-label="نمای پیش فرض">
                  <option value="grid" ${state.viewMode === 'grid' ? 'selected' : ''}>کارت</option>
                  <option value="kanban" ${state.viewMode === 'kanban' ? 'selected' : ''}>کانبان</option>
                  <option value="table" ${state.viewMode === 'table' ? 'selected' : ''}>جدول</option>
                </select>
              </div>
            </div>
            <div class="cm-set__row">
              <span class="cm-set__ico cm-set__ico--warn">${ICONS.msg}</span>
              <div class="ms-grow"><div class="cm-set__title">اعلان جزیره زنده</div><div class="cm-set__sub">نمایش اعلان شناور کوتاه هنگام تغییر وضعیت و تست <bdi class="ms-code-ltr">API</bdi></div></div>
              <button type="button" class="cm-set__switch" id="sw-island" role="switch" aria-checked="${state.islandEnabled}" aria-label="اعلان جزیره زنده"></button>
            </div>
            <div class="cm-set__row">
              <span class="cm-set__ico">${ICONS.check}</span>
              <div class="ms-grow"><div class="cm-set__title">راهنمای کلیدهای میان بر</div><div class="cm-set__sub">نمایش راهنمای <bdi class="ms-code-ltr">/, K, L, N, T</bdi> در فوتر دسکتاپ</div></div>
              <button type="button" class="cm-set__switch" id="sw-shortcuts" role="switch" aria-checked="${state.shortcutsEnabled}" aria-label="راهنمای کلیدهای میان بر"></button>
            </div>
          </div>
        </section>
        <section class="cm-set">
          <div class="cm-set__head">امنیت و اطلاعات تعمیرگاه فعال</div>
          <div class="cm-set__group">
            <div class="cm-set__row ms-set-row-static">
              <span class="cm-set__ico cm-set__ico--ok">${ICONS.shield}</span>
              <div class="ms-grow"><div class="cm-set__title">تعمیرگاه فعال</div><div class="cm-set__sub">${esc(state.shop?.address || '')}</div></div>
              <span class="cm-set__val">${esc(state.shop?.name || '')}</span>
            </div>
            <div class="cm-set__row ms-set-row-static">
              <span class="cm-set__ico">${ICONS.lock}</span>
              <div class="ms-grow"><div class="cm-set__title">شناسه ایزولاسیون بک اند</div><div class="cm-set__sub">فیلتر اجباری <code class="ms-code-ltr">WHERE shop_id = ?</code> روی همه کوئری ها</div></div>
              <span class="cm-set__val ms-mono">shop_id=${esc(state.shop?.id)}</span>
            </div>
            <button type="button" class="cm-set__row" id="set-open-probe">
              <span class="cm-set__ico cm-set__ico--sale">${ICONS.shield}</span>
              <div class="ms-grow"><div class="cm-set__title">تست زنده مسدودسازی (<bdi class="ms-code-ltr">HTTP 404</bdi>)</div><div class="cm-set__sub">بررسی مستقیم عدم دسترسی به سفارش های تعمیرگاه دیگر</div></div>
              <span class="cm-set__chev" aria-hidden="true">${ICONS.chevron}</span>
            </button>
          </div>
        </section>
      </div>`;
    appEl.innerHTML = renderNavShell('settings', bodyHtml, 'تنظیمات و امنیت', 'تنظیمات HM7 Panel و مشخصات ایزولاسیون');
    bindShell();
    document.querySelector('.js-theme-switch')?.addEventListener('change', () => toggleTheme());
    document.getElementById('pref-default-view')?.addEventListener('change', (e) => {
      state.viewMode = e.target.value;
      try { localStorage.setItem('ms_view', state.viewMode); } catch (_) {}
      toast('نمای پیش فرض ذخیره شد');
    });
    document.getElementById('sw-island')?.addEventListener('change', (e) => {
      state.islandEnabled = Boolean(e.detail?.on);
      writePref('island', state.islandEnabled);
      toast(state.islandEnabled ? 'اعلان جزیره زنده فعال شد' : 'اعلان جزیره زنده خاموش شد');
    });
    document.getElementById('sw-shortcuts')?.addEventListener('change', (e) => {
      state.shortcutsEnabled = Boolean(e.detail?.on);
      writePref('shortcuts', state.shortcutsEnabled);
      renderSettingsPage();
    });
    document.getElementById('set-open-probe')?.addEventListener('click', () => { state.modalProbe = true; state.probeResult = null; renderSettingsPage(); });
  }

  /* ── Order Detail Page (HM7 .group + .row + .lamp + .meter + .ring) ── */
  function renderOrderError(err) {
    captureNavState(`detail:err:${err.status || 0}`);
    resetFrameControllers();
    state.currentOrder = null;
    const missing = err.status === 404;
    const title = missing ? 'سفارش در دسترس نیست' : 'دریافت سفارش ممکن نشد';
    const bodyHtml = `
      <section class="cm-error cm-card" role="alert">
        <div class="cm-error__code">${err.status ? faNum(err.status) : ICONS.warn}</div>
        <h3>${title}</h3>
        <p>${missing ? 'این سفارش وجود ندارد یا متعلق به تعمیرگاه دیگری است.' : 'اتصال خود را بررسی کنید و دوباره تلاش کنید.'}</p>
        <div class="cm-error__actions">
          ${missing ? '' : '<button type="button" class="cm-btn el" id="retry-detail">تلاش مجدد</button>'}
          <button type="button" class="cm-btn cm-btn--line el" data-nav="/">بازگشت به لیست</button>
        </div>
      </section>`;
    appEl.innerHTML = renderNavShell('detail', bodyHtml, title);
    bindShell();
    document.getElementById('retry-detail')?.addEventListener('click', handleRoute);
  }

  function renderOrderDetailPage() {
    const o = state.currentOrder; if (!o) return;
    captureNavState(`detail:${o.id}`);
    resetFrameControllers();
    if (!state.selectedStatus) state.selectedStatus = o.status;
    const statuses = (state.meta?.statuses || []).filter((s) => s.key !== 'cancelled');
    const allStatuses = state.meta?.statuses || [];
    const est = Number(o.estimated_cost || 0);
    const dep = Number(o.paid_deposit || 0);
    const payPct = est > 0 ? Math.round((dep / est) * 100) : null;
    const payLvl = payPct === null ? 'unknown' : payPct >= 80 ? 'ok' : payPct >= 30 ? 'warn' : 'fail';

    const stepperHtml = statuses.map((s) => {
      const cls = o.status === 'cancelled' ? '' : (s.step < o.status_step ? 'is-done' : (s.step === o.status_step ? 'is-current' : ''));
      return `<div class="ms-step ${cls}">${esc(s.short)}</div>`;
    }).join('');
    const diagHtml = Object.entries(DIAG_LABELS).map(([k, label]) => {
      const st = o.diagnostics?.[k] || 'ok';
      const l = st === 'ok' ? 'ok' : st === 'warn' || st === 'check' ? 'warn' : 'fail';
      return `<div class="ms-diag"><span class="ms-inline-row"><span class="lamp lamp-${l}"></span><span>${esc(label)}</span></span><span class="cm-badge ${badgeClassOfTone(l)}">${esc(DIAG_STATUS[st] || st)}</span></div>`;
    }).join('');
    const eventsHtml = (o.events || []).map((ev) => `
      <div class="ms-tl"><div class="ms-tl-head"><strong>${esc(ev.actor_name)}</strong><span>${esc(ev.created_jalali)}</span></div><div class="ms-tl-body">${ev.to_label ? `<div><strong>${esc(ev.to_label)}</strong></div>` : ''}${ev.note ? `<div>${esc(ev.note)}</div>` : ''}</div></div>`).join('');

    const receiptModalHtml = state.modalReceipt ? `
      <div class="overlay ms-overlay" id="rc-scrim">
        <div class="dialog cm-sheet dialog-md" role="dialog" aria-modal="true">
          <header class="dialog-head"><h2>رسید پذیرش دستگاه</h2><button type="button" class="cm-btn cm-btn--line cm-btn--icon" id="rc-close" aria-label="بستن">${ICONS.close}</button></header>
          <div class="dialog-body">
            <div class="ms-receipt">
              <div class="ms-receipt-head">
                <div><strong class="ms-val-lg">${esc(state.shop?.name)}</strong><div class="ms-small ms-muted">${esc(state.shop?.city)} · <span class="ms-mono">${esc(state.shop?.phone)}</span></div></div>
                <button type="button" class="cm-btn cm-btn--line no-print" id="rc-copy">${ICONS.copy} کپی کد</button>
              </div>
              <div class="ms-receipt-body">
                <div>کد سفارش: <strong class="ms-mono">${esc(o.order_code)}</strong></div>
                <div>مشتری: <strong>${esc(o.customer_name)}</strong> (<span class="ms-mono">${esc(o.customer_phone)}</span>)</div>
                <div>دستگاه: <strong>${esc(o.device_brand)} ${esc(o.device_model)}</strong></div>
                <div>ایراد: ${esc(o.issue_title)}</div>
                <div>برآورد هزینه: <strong>${fmtToman(o.estimated_cost)}</strong> | بیعانه: <strong>${fmtToman(o.paid_deposit)}</strong></div>
                <div>وضعیت فعلی: <strong>${esc(o.status_label)}</strong></div>
              </div>
            </div>
          </div>
          <footer class="dialog-foot">
            <button type="button" class="cm-btn cm-btn--line" id="rc-close-2">بستن</button>
            <button type="button" class="cm-btn el" id="rc-print">${ICONS.print}<span>چاپ رسید</span></button>
          </footer>
        </div>
      </div>` : '';

    const bodyHtml = `
      <div class="ms-detail-head">
        <div>
          <div class="ms-row-wrap">
            <span class="ms-code-btn"><bdi class="ms-code-ltr">#${esc(o.order_code)}</bdi></span>
            <span class="cm-badge ${badgeClassOfTone(o.status_tone)}">${esc(o.status_label)}</span>
            <span class="ms-sla sla-${esc(o.sla.state)} ms-sla-inline">${esc(o.sla.label)}</span>
          </div>
          <h1 class="ms-h1-detail">${esc(o.device_brand)} ${esc(o.device_model)}</h1>
          <div class="ms-muted ms-small">${esc(o.issue_title)}</div>
        </div>
        <div class="ms-row-wrap no-print">
          <button type="button" class="cm-btn cm-btn--line cm-btn--sm el" id="btn-sms">${ICONS.msg}<span>پیامک وضعیت</span></button>
          <button type="button" class="cm-btn cm-btn--line cm-btn--sm el" id="btn-receipt">${ICONS.print}<span>رسید پذیرش</span></button>
        </div>
      </div>
      <section class="group cm-card rv"><div class="ms-stepper">${stepperHtml}</div></section>
      <div class="ms-detail-grid">
        <div class="ms-col-stack">
          <section class="group cm-card rv">
            <div class="ms-section-head"><h2>${ICONS.phone}<span>اطلاعات دستگاه و مشتری</span></h2></div>
            <div class="row"><span class="lamp lamp-ok"></span><div class="row-main"><div class="row-label">مشتری</div><div class="row-sub">شماره تماس مستقیم</div></div><div class="row-value"><strong>${esc(o.customer_name)}</strong> · <a class="ms-phone-link ms-mono" href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a></div></div>
            <div class="row"><span class="lamp lamp-unknown"></span><div class="row-main"><div class="row-label">دستگاه و رنگ</div><div class="row-sub">۴ رقم آخر IMEI</div></div><div class="row-value">${esc(o.device_color || '—')} · <span class="ms-mono">${esc(o.imei_last4 || '—')}</span></div></div>
            <div class="row"><span class="lamp lamp-ok"></span><div class="row-main"><div class="row-label">تکنسین مسئول</div><div class="row-sub">تاریخ پذیرش: ${esc(o.created_jalali)}</div></div><div class="row-value"><strong>${esc(o.technician_name || '—')}</strong></div></div>
            <div class="row"><span class="lamp lamp-${slaLevel(o.sla.state)}"></span><div class="row-main"><div class="row-label">موعد تحویل (SLA)</div><div class="row-sub">${esc(o.sla.label)}</div></div><div class="row-value">${esc(o.promised_jalali)}</div></div>
            <div class="ms-pay-ring-row">
              ${ringGaugeHtml(payPct, payLvl, 'تسویه', 'ms-pay-ring')}
              <div class="ms-grow">${meterHtml(payPct, payLvl, 'پیشرفت پرداخت بیعانه نسبت به برآورد', 50, 80)}<div class="ms-small ms-muted ms-mt-8">برآورد: <strong>${fmtToman(est)}</strong> · مانده: <strong>${fmtToman(o.balance_due)}</strong></div></div>
            </div>
            <div class="ms-lock-bar">
              <span class="ms-inline-row ms-small">${ICONS.lock}<span>رمز یا الگوی صفحه: <strong>${state.revealLock ? esc(o.lock_hint || 'ثبت نشده') : '••••••'}</strong></span></span>
              <button type="button" class="cm-btn cm-btn--line cm-btn--sm el" id="btn-reveal-lock">${state.revealLock ? 'مخفی' : 'نمایش'}</button>
            </div>
            ${o.issue_description ? `<p class="ms-desc">${esc(o.issue_description)}</p>` : ''}
          </section>
          <section class="group cm-card rv"><div class="ms-section-head"><h2>چک لیست سلامت هنگام پذیرش</h2></div><div class="ms-diag-grid">${diagHtml}</div></section>
          <section class="group cm-card rv"><div class="ms-section-head"><h2>${ICONS.clock}<span>تاریخچه اقدامات</span></h2></div><div class="ms-timeline">${eventsHtml}</div></section>
        </div>
        <div class="ms-col-stack no-print">
          <section class="group cm-card rv">
            <div class="ms-section-head"><h2>${ICONS.check}<span>تغییر وضعیت سفارش</span></h2></div>
            <div class="ms-detail-form">
              <div class="ms-quick-statuses" role="group" aria-label="انتخاب سریع وضعیت">
                ${allStatuses.map((s) => `<button type="button" class="ms-qst ${state.selectedStatus === s.key ? 'is-sel' : ''}" data-qst="${s.key}">${esc(s.short)}</button>`).join('')}
              </div>
              <form id="status-form" class="ms-col-stack">
                <div class="ms-field"><label for="st-select">وضعیت جدید</label><div class="cm-select"><select id="st-select">${allStatuses.map((s) => `<option value="${s.key}" ${s.key === state.selectedStatus ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select></div></div>
                <div class="ms-field"><label for="st-cost">هزینه برآوردی (تومان)</label><input id="st-cost" class="cm-input" type="number" inputmode="numeric" min="0" value="${o.estimated_cost}"></div>
                <div class="ms-field"><label for="st-note">یادداشت <small class="ms-muted">(برای لغو یا بازگشایی الزامی)</small></label><textarea id="st-note" class="cm-textarea" placeholder="توضیح کوتاه درباره این تغییر..."></textarea></div>
                <button type="submit" class="cm-btn cm-btn--block el" id="st-submit">ثبت وضعیت جدید</button>
              </form>
            </div>
          </section>
          <section class="group cm-card rv">
            <div class="ms-section-head"><h2>ثبت یادداشت فنی / بیعانه</h2></div>
            <div class="ms-detail-form">
              <form id="note-form" class="ms-col-stack">
                <div class="ms-field"><label for="nt-text">یادداشت</label><textarea id="nt-text" class="cm-textarea" required></textarea></div>
                <div class="ms-field"><label for="nt-dep">بیعانه دریافتی (تومان)</label><input id="nt-dep" class="cm-input" type="number" inputmode="numeric" min="0" value="${o.paid_deposit}"></div>
                <button type="submit" class="cm-btn cm-btn--line cm-btn--block el" id="nt-submit">ذخیره یادداشت</button>
              </form>
            </div>
          </section>
        </div>
      </div>`;

    appEl.innerHTML = renderNavShell('detail', bodyHtml, `سفارش ${String.fromCharCode(0x2066)}#${o.order_code}${String.fromCharCode(0x2069)}`) + receiptModalHtml;
    bindShell();
    document.querySelectorAll('[data-qst]').forEach((b) => b.addEventListener('click', () => {
      state.selectedStatus = b.getAttribute('data-qst');
      document.getElementById('st-select').value = state.selectedStatus;
      document.querySelectorAll('[data-qst]').forEach((x) => x.classList.toggle('is-sel', x === b));
    }));
    document.getElementById('st-select')?.addEventListener('change', (e) => {
      state.selectedStatus = e.target.value;
      document.querySelectorAll('[data-qst]').forEach((x) => x.classList.toggle('is-sel', x.getAttribute('data-qst') === state.selectedStatus));
    });
    document.getElementById('btn-reveal-lock')?.addEventListener('click', () => { state.revealLock = !state.revealLock; renderOrderDetailPage(); });
    document.getElementById('status-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const targetStatus = document.getElementById('st-select').value;
      if (targetStatus === 'cancelled' && o.status !== 'cancelled') {
        state.modalCancelConfirm = true;
        renderOrderDetailPage();
        return;
      }
      const btn = document.getElementById('st-submit'); btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
      try {
        const res = await api(`/api/orders/${o.id}/status`, { method: 'PATCH', body: { status: targetStatus, note: document.getElementById('st-note').value.trim(), estimated_cost: Number(document.getElementById('st-cost').value || 0) } });
        state.currentOrder = res.order; state.selectedStatus = res.order.status; toast('وضعیت سفارش ذخیره شد'); renderOrderDetailPage();
      } catch (err) { toast(err.message, true); btn.removeAttribute('aria-busy'); btn.disabled = false; }
    });
    document.getElementById('note-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('nt-submit'); btn.setAttribute('aria-busy', 'true'); btn.disabled = true;
      try {
        const res = await api(`/api/orders/${o.id}/notes`, { method: 'POST', body: { note: document.getElementById('nt-text').value.trim(), paid_deposit: Number(document.getElementById('nt-dep').value || 0) } });
        state.currentOrder = res.order; toast('یادداشت ثبت شد'); renderOrderDetailPage();
      } catch (err) { toast(err.message, true); btn.removeAttribute('aria-busy'); btn.disabled = false; }
    });
    document.getElementById('btn-sms')?.addEventListener('click', async () => { try { state.modalSms = await api(`/api/orders/${o.id}/sms-template`); renderOrderDetailPage(); } catch (err) { toast(err.message, true); } });
    document.getElementById('btn-receipt')?.addEventListener('click', () => { state.modalReceipt = true; renderOrderDetailPage(); });
    if (state.modalReceipt) {
      document.getElementById('rc-close')?.addEventListener('click', () => { state.modalReceipt = false; renderOrderDetailPage(); });
      document.getElementById('rc-close-2')?.addEventListener('click', () => { state.modalReceipt = false; renderOrderDetailPage(); });
      document.getElementById('rc-scrim')?.addEventListener('click', (e) => { if (e.target.id === 'rc-scrim') { state.modalReceipt = false; renderOrderDetailPage(); } });
      document.getElementById('rc-copy')?.addEventListener('click', () => copyText(o.order_code, 'کد سفارش کپی شد'));
      document.getElementById('rc-print')?.addEventListener('click', () => window.print());
    }
  }

  /* ── Keyboard Shortcuts ── */
  document.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Escape') {
      if (state.modalSms) { state.modalSms = null; rerenderCurrent(); }
      else if (state.modalReceipt) { state.modalReceipt = false; renderOrderDetailPage(); }
      else if (state.modalProbe) { state.modalProbe = false; state.probeResult = null; rerenderCurrent(); }
      else if (state.modalCancelConfirm) { state.modalCancelConfirm = false; renderOrderDetailPage(); }
      return;
    }
    const dialog = document.querySelector('.ms-overlay [role="dialog"], #new-order-sheet.is-open');
    if (dialog) {
      if (e.key === 'Tab') {
        const controls = Array.from(dialog.querySelectorAll('button, input, select, textarea, a[href]')).filter(el => !el.disabled && el.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (first && (!dialog.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last))) {
          e.preventDefault(); (e.shiftKey ? last : first).focus();
        }
      }
      return;
    }
    if (typing || !state.user || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === '/') {
      const si = document.getElementById('search-input');
      if (si) { e.preventDefault(); si.focus(); }
    } else if (e.key === 'k' || e.key === 'K') {
      if (!routePath().startsWith('/orders/')) { e.preventDefault(); state.page = 'orders'; setViewMode(state.viewMode === 'kanban' ? 'grid' : 'kanban'); }
    } else if (e.key === 'l' || e.key === 'L') {
      if (!routePath().startsWith('/orders/')) { e.preventDefault(); state.page = 'orders'; setViewMode(state.viewMode === 'table' ? 'grid' : 'table'); }
    } else if (e.key === 'n' || e.key === 'N') {
      if (!routePath().startsWith('/orders/')) { e.preventDefault(); openNewOrderSheet(); }
    } else if (e.key === 't' || e.key === 'T') {
      e.preventDefault(); toggleTheme(); }
  });

  window.addEventListener('resize', () => requestAnimationFrame(positionNavPill));

  async function ensureSession() {
    try { const data = await api('/api/auth/me'); state.user = data.user; state.shop = data.shop; state.meta = data.meta; return true; }
    catch (_) { state.user = null; state.shop = null; return false; }
  }

  async function handleRoute() {
    clearTimeout(state.searchTimer);
    ++listVersion;
    const p = routePath();
    const m = p.match(/^\/orders\/(\d+)$/);
    if (p === '/login') return renderLoginPage();
    if (!state.user && !(await ensureSession())) return navigate('/login', true);
    if (m) {
      state.page = 'detail';
      state.revealLock = false; state.modalSms = null; state.modalReceipt = false; state.modalCancelConfirm = false; state.selectedStatus = null;
      state.currentOrder = null;
      const version = listVersion;
      let data;
      try { data = await api('/api/orders/' + m[1]); }
      catch (err) {
        if (version !== listVersion || state.page !== 'detail') return;
        if (err.status === 401) navigate('/login', true);
        else renderOrderError(err);
        return;
      }
      if (version !== listVersion || state.page !== 'detail') return;
      state.currentOrder = data.order; state.meta = data.meta; state.shop = data.shop;
      renderOrderDetailPage();
      return;
    }
    state.page = 'orders';
    state.loading = true;
    renderOrdersPage();
    try { if (await loadOrders()) { state.loading = false; renderOrdersPage(); } }
    catch (err) { state.loading = false; state.loadError = err.message; renderOrdersPage(); if (err.status === 401) navigate('/login', true); }
  }

  window.addEventListener('popstate', handleRoute);
  handleRoute();
})();
