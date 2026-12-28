(() => {
  'use strict';

  const BASE = (document.querySelector('meta[name="app-base"]')?.content || '').replace(/\/$/, '');
  const appEl = document.getElementById('app');
  const toastHost = document.getElementById('toast-host');

  const state = {
    user: null,
    shop: null,
    meta: null,
    orders: [],
    counts: {},
    slaSummary: {},
    query: '',
    statusFilter: 'all',
    slaFilter: 'all',
    sort: 'updated_desc',
    currentOrder: null,
    revealLock: false,
    searchTimer: null,
    modalNew: false,
    modalSms: null,
    modalReceipt: false,
  };

  const ICONS = {
    search: '<svg class="icon" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
    plus: '<svg class="icon" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    logout: '<svg class="icon" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/></svg>',
    back: '<svg class="icon" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></svg>',
    copy: '<svg class="icon icon-sm" viewBox="0 0 24 24"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    msg: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
    print: '<svg class="icon icon-sm" viewBox="0 0 24 24"><path d="M6 9V2h12v7"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/></svg>',
    close: '<svg class="icon" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    lock: '<svg class="icon icon-sm" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  };

  const DIAG_LABELS = {
    screen: 'صفحه نمایش',
    touch: 'تاچ',
    battery: 'باتری',
    charging: 'سوکت شارژ',
    camera: 'دوربین',
    speaker: 'اسپیکر و میکروفون',
    biometric: 'FaceID / اثر انگشت',
    water: 'نشانه آب خوردگی',
  };

  const DIAG_STATUS = {
    ok: 'سالم',
    warn: 'نیازمند توجه',
    fault: 'خراب',
    broken: 'شکسته',
    check: 'نیاز به بررسی',
  };

  function esc(val) {
    return String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtToman(num) {
    return Number(num || 0).toLocaleString('fa-IR') + ' تومان';
  }

  function appPath(rel) {
    return BASE + (rel.startsWith('/') ? rel : '/' + rel);
  }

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

  function toast(text, isErr = false) {
    const el = document.createElement('div');
    el.className = 'toast' + (isErr ? ' is-err' : '');
    el.textContent = text;
    toastHost.appendChild(el);
    setTimeout(() => el.remove(), 3000);
  }

  async function copyText(text, msg = 'کپی شد') {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg);
    } catch (_) {
      toast('کپی خودکار مجاز نبود؛ دستی کپی کنید', true);
    }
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

  function renderHeader(backRel = null) {
    return `
      <header class="topbar">
        <div class="topbar-inner">
          <div class="brand">
            ${backRel ? `<button type="button" class="btn btn-sm" data-nav="${esc(backRel)}" aria-label="بازگشت به لیست سفارش ها">${ICONS.back}<span class="back-label">لیست سفارش ها</span></button>` : ''}
            <div class="grow">
              <div class="brand-title">${esc(state.shop?.name || 'موبایل شاپ')}</div>
              <div class="brand-sub">${esc(state.user?.full_name || '')} · ${esc(state.user?.role_label || '')}</div>
            </div>
          </div>
          <button type="button" class="btn btn-sm" id="btn-logout">${ICONS.logout}<span>خروج</span></button>
        </div>
      </header>`;
  }

  function renderFooter() {
    return `<footer class="footer">موبایل شاپ · پنل مدیریت سفارش های تعمیرگاه</footer>`;
  }

  function bindHeader() {
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(el.getAttribute('data-nav'));
      });
    });
    const logoutBtn = document.getElementById('btn-logout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async () => {
        try { await api('/api/auth/logout', { method: 'POST' }); } catch (_) {}
        state.user = null;
        state.shop = null;
        navigate('/login', true);
      });
    }
  }

  function renderLoginPage(errMsg = '') {
    appEl.innerHTML = `
      <main class="login-page">
        <section class="login-card">
          <h1 class="login-title">ورود به پنل تعمیرگاه</h1>
          <p class="login-sub">مدیریت سفارش های تعمیر موبایل با دسترسی مجزا برای هر فروشگاه</p>
          ${errMsg ? `<div class="alert-error" role="alert">${esc(errMsg)}</div>` : ''}
          <form id="login-form">
            <div class="field">
              <label for="login-user">نام کاربری</label>
              <input id="login-user" class="input" type="text" autocomplete="username" required>
            </div>
            <div class="field">
              <label for="login-pass">رمز عبور</label>
              <input id="login-pass" class="input" type="password" autocomplete="current-password" required>
            </div>
            <button type="submit" class="btn btn-primary btn-block" id="login-submit">ورود</button>
          </form>
          <div class="demo-box">
            <p class="demo-title">حساب های دمو (کلیک برای پر کردن فرم):</p>
            <button type="button" class="demo-item" data-u="aryan" data-p="Aryan@1405">
              <div><strong>تعمیرگاه موبایل آرین</strong><small>مشهد · مدیر تعمیرگاه</small></div>
              <span class="demo-user">aryan</span>
            </button>
            <button type="button" class="demo-item" data-u="sara" data-p="Tech@1405">
              <div><strong>تعمیرگاه موبایل آرین</strong><small>مشهد · تکنسین</small></div>
              <span class="demo-user">sara</span>
            </button>
            <button type="button" class="demo-item" data-u="pars" data-p="Pars@1405">
              <div><strong>مرکز تخصصی دیجیتال پارس</strong><small>تهران · مدیر تعمیرگاه</small></div>
              <span class="demo-user">pars</span>
            </button>
          </div>
        </section>
      </main>`;

    document.querySelectorAll('.demo-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.getElementById('login-user').value = btn.getAttribute('data-u');
        document.getElementById('login-pass').value = btn.getAttribute('data-p');
      });
    });

    document.getElementById('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('login-submit');
      btn.disabled = true;
      btn.textContent = 'در حال ورود...';
      try {
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: {
            username: document.getElementById('login-user').value.trim(),
            password: document.getElementById('login-pass').value,
          },
        });
        state.user = res.user;
        state.shop = res.shop;
        state.meta = res.meta;
        navigate('/', true);
      } catch (err) {
        renderLoginPage(err.message);
      }
    });
  }

  async function loadOrders() {
    const params = new URLSearchParams();
    if (state.query.trim()) params.set('q', state.query.trim());
    if (state.statusFilter !== 'all') params.set('status', state.statusFilter);
    if (state.slaFilter !== 'all') params.set('sla', state.slaFilter);
    if (state.sort) params.set('sort', state.sort);
    const data = await api('/api/orders?' + params.toString());
    state.orders = data.orders || [];
    state.counts = data.counts || {};
    state.slaSummary = data.sla_summary || {};
    if (data.shop) state.shop = { ...state.shop, ...data.shop };
    if (data.meta?.statuses) state.meta = { ...(state.meta || {}), statuses: data.meta.statuses };
  }

  function statusTabsMarkup() {
    const statuses = state.meta?.statuses || [];
    return [
      `<button type="button" class="tab ${state.statusFilter === 'all' ? 'is-active' : ''}" data-st="all">همه <span class="tab-count">${state.counts.all ?? 0}</span></button>`,
      ...statuses.map((s) =>
        `<button type="button" class="tab ${state.statusFilter === s.key ? 'is-active' : ''}" data-st="${s.key}">${esc(s.short)} <span class="tab-count">${state.counts[s.key] ?? 0}</span></button>`
      ),
    ].join('');
  }

  function tableRowsMarkup() {
    if (!state.orders.length) {
      return `<tr><td colspan="7"><div class="empty-box">سفارشی با این فیلتر پیدا نشد.</div></td></tr>`;
    }
    return state.orders.map((o) => `
      <tr>
        <td>
          <button type="button" class="code-btn" data-copy="${esc(o.order_code)}" title="کپی کد">
            <span class="ltr">#${esc(o.order_code)}</span>
            ${ICONS.copy}
          </button>
        </td>
        <td>
          <div class="device-title">${esc(o.device_brand)} ${esc(o.device_model)}</div>
          <div class="small muted">${esc(o.issue_title)}</div>
        </td>
        <td>
          <div>${esc(o.customer_name)}</div>
          <a class="phone-link mono ltr small" href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a>
        </td>
        <td><span class="badge tone-${esc(o.status_tone)}">${esc(o.status_label)}</span></td>
        <td>
          <div class="small">${esc(o.promised_jalali)}</div>
          <span class="sla sla-${esc(o.sla.state)}">${esc(o.sla.label)}</span>
        </td>
        <td class="cost-cell">${fmtToman(o.estimated_cost)}</td>
        <td>
          <div class="row">
            <a class="btn btn-sm" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">جزئیات</a>
            <button type="button" class="btn btn-sm btn-icon" data-quick-sms="${o.id}" aria-label="پیامک وضعیت" title="پیش نمایش پیامک">${ICONS.msg}</button>
          </div>
        </td>
      </tr>`).join('');
  }

  function mobileCardsMarkup() {
    if (!state.orders.length) {
      return `<div class="empty-box">سفارشی با این فیلتر پیدا نشد.</div>`;
    }
    return state.orders.map((o) => `
      <article class="order-card">
        <div class="order-card-head">
          <button type="button" class="code-btn" data-copy="${esc(o.order_code)}" title="کپی کد">
            <span class="ltr">#${esc(o.order_code)}</span>
            ${ICONS.copy}
          </button>
          <span class="badge tone-${esc(o.status_tone)}">${esc(o.status_label)}</span>
        </div>
        <div>
          <div class="device-title">${esc(o.device_brand)} ${esc(o.device_model)}</div>
          <p class="card-issue">${esc(o.issue_title)}</p>
        </div>
        <div class="card-meta">
          <div>مشتری: <strong>${esc(o.customer_name)}</strong></div>
          <div>تکنسین: <strong>${esc(o.technician_name || '—')}</strong></div>
          <div>تماس: <a class="phone-link mono ltr" href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a></div>
          <div>موعد: <span>${esc(o.promised_jalali)}</span></div>
        </div>
        <div class="card-foot">
          <div>
            <div class="card-price">${fmtToman(o.estimated_cost)}</div>
            <span class="sla sla-${esc(o.sla.state)}">${esc(o.sla.label)}</span>
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm btn-icon" data-quick-sms="${o.id}" aria-label="پیامک وضعیت" title="پیش نمایش پیامک">${ICONS.msg}</button>
            <a class="btn btn-sm" href="${esc(appPath('/orders/' + o.id))}" data-order="${o.id}">جزئیات</a>
          </div>
        </div>
      </article>`).join('');
  }

  function renderSmsModal() {
    if (!state.modalSms) return '';
    return `
      <div class="scrim" id="sms-scrim">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="between mb-12">
            <h3 class="m0">پیش نمایش پیامک وضعیت</h3>
            <button type="button" class="btn btn-sm btn-icon" id="sms-close" aria-label="بستن">${ICONS.close}</button>
          </div>
          <p class="small muted mb-12">گیرنده: <span class="mono ltr">${esc(state.modalSms.customer_phone)}</span></p>
          <textarea id="sms-text" class="textarea textarea-tall" readonly>${esc(state.modalSms.message)}</textarea>
          <div class="end mt-12">
            <button type="button" class="btn btn-primary" id="sms-copy">${ICONS.copy}<span>کپی متن پیامک</span></button>
          </div>
        </div>
      </div>`;
  }

  function renderNewOrderModal() {
    if (!state.modalNew) return '';
    return `
      <div class="scrim" id="new-scrim">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="between mb-12">
            <h3 class="m0">ثبت پذیرش جدید</h3>
            <button type="button" class="btn btn-sm btn-icon" id="new-close" aria-label="بستن">${ICONS.close}</button>
          </div>
          <form id="new-order-form">
            <div class="form-grid-2">
              <div class="field"><label for="no-name">نام مشتری *</label><input id="no-name" class="input" required minlength="2"></div>
              <div class="field"><label for="no-phone">شماره تماس *</label><input id="no-phone" class="input ltr" inputmode="tel" required placeholder="09120000000"></div>
              <div class="field"><label for="no-brand">برند *</label><input id="no-brand" class="input" required placeholder="Apple / Samsung / Xiaomi"></div>
              <div class="field"><label for="no-model">مدل دستگاه *</label><input id="no-model" class="input" required placeholder="iPhone 13 / Galaxy S23"></div>
              <div class="field"><label for="no-color">رنگ</label><input id="no-color" class="input"></div>
              <div class="field"><label for="no-imei">۴ رقم آخر IMEI</label><input id="no-imei" class="input ltr" maxlength="4" inputmode="numeric"></div>
              <div class="field"><label for="no-lock">رمز یا الگوی صفحه</label><input id="no-lock" class="input" placeholder="اختیاری"></div>
              <div class="field"><label for="no-hours">مهلت تحویل (ساعت)</label><input id="no-hours" class="input" type="number" min="1" max="720" value="24"></div>
              <div class="field"><label for="no-cost">برآورد هزینه (تومان)</label><input id="no-cost" class="input" type="number" min="0" value="0"></div>
              <div class="field"><label for="no-deposit">بیعانه (تومان)</label><input id="no-deposit" class="input" type="number" min="0" value="0"></div>
            </div>
            <div class="field"><label for="no-issue">عنوان ایراد *</label><input id="no-issue" class="input" required minlength="3" placeholder="مثلا: تعویض تاچ و ال سی دی"></div>
            <div class="field"><label for="no-desc">توضیحات تکمیلی</label><textarea id="no-desc" class="textarea"></textarea></div>
            <div class="end mt-12">
              <button type="button" class="btn" id="new-cancel">انصراف</button>
              <button type="submit" class="btn btn-primary" id="no-submit">ثبت سفارش</button>
            </div>
          </form>
        </div>
      </div>`;
  }

  function bindSmsModal(rerender) {
    if (!state.modalSms) return;
    const close = () => { state.modalSms = null; rerender(); };
    document.getElementById('sms-close').addEventListener('click', close);
    document.getElementById('sms-scrim').addEventListener('click', (e) => { if (e.target.id === 'sms-scrim') close(); });
    document.getElementById('sms-copy').addEventListener('click', () => copyText(state.modalSms.message, 'متن پیامک کپی شد'));
  }

  function bindOrderListEvents() {
    document.querySelectorAll('[data-order]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        navigate('/orders/' + el.getAttribute('data-order'));
      });
    });
    document.querySelectorAll('[data-copy]').forEach((el) => {
      el.addEventListener('click', () => copyText(el.getAttribute('data-copy'), 'کد سفارش کپی شد'));
    });
    document.querySelectorAll('[data-quick-sms]').forEach((el) => {
      el.addEventListener('click', async () => {
        try {
          state.modalSms = await api('/api/orders/' + el.getAttribute('data-quick-sms') + '/sms-template');
          renderOrdersPage();
        } catch (err) {
          toast(err.message, true);
        }
      });
    });
  }

  function bindTabsEvents() {
    document.querySelectorAll('[data-st]').forEach((el) => {
      el.addEventListener('click', async () => {
        state.statusFilter = el.getAttribute('data-st');
        state.slaFilter = 'all';
        await refreshOrdersPartial();
      });
    });
  }

  async function refreshOrdersPartial() {
    await loadOrders();
    const tbody = document.getElementById('orders-tbody');
    const cards = document.getElementById('orders-cards');
    const tabs = document.getElementById('status-tabs');
    const slaSel = document.getElementById('sla-select');
    if (tbody && cards && tabs) {
      tbody.innerHTML = tableRowsMarkup();
      cards.innerHTML = mobileCardsMarkup();
      tabs.innerHTML = statusTabsMarkup();
      if (slaSel) slaSel.value = state.slaFilter;
      const s = state.slaSummary || {};
      document.getElementById('st-active').textContent = (s.active ?? 0).toLocaleString('fa-IR');
      document.getElementById('st-ready').textContent = (state.counts.ready ?? 0).toLocaleString('fa-IR');
      document.getElementById('st-overdue').textContent = (s.overdue ?? 0).toLocaleString('fa-IR');
      document.getElementById('st-rev').textContent = fmtToman(s.revenue_ready ?? 0);
      document.getElementById('stat-ready').classList.toggle('is-active', state.statusFilter === 'ready');
      document.getElementById('stat-overdue').classList.toggle('is-active', state.slaFilter === 'overdue');
      bindOrderListEvents();
      bindTabsEvents();
    } else {
      renderOrdersPage();
    }
  }

  function renderOrdersPage() {
    const s = state.slaSummary || {};
    appEl.innerHTML = `
      ${renderHeader()}
      <main class="container">
        <div class="page-head">
          <h1 class="page-title">سفارش های تعمیر</h1>
          <button type="button" class="btn btn-primary" id="btn-new-order">${ICONS.plus}<span>ثبت سفارش جدید</span></button>
        </div>

        <section class="stats-grid" aria-label="خلاصه وضعیت">
          <button type="button" class="stat-card" id="stat-active">
            <div class="stat-label">سفارش های فعال</div>
            <div class="stat-value" id="st-active">${(s.active ?? 0).toLocaleString('fa-IR')}</div>
          </button>
          <button type="button" class="stat-card ${state.statusFilter === 'ready' ? 'is-active' : ''}" id="stat-ready">
            <div class="stat-label">آماده تحویل</div>
            <div class="stat-value is-ok" id="st-ready">${(state.counts.ready ?? 0).toLocaleString('fa-IR')}</div>
          </button>
          <button type="button" class="stat-card ${state.slaFilter === 'overdue' ? 'is-active' : ''}" id="stat-overdue">
            <div class="stat-label">دارای تاخیر تحویل</div>
            <div class="stat-value is-danger" id="st-overdue">${(s.overdue ?? 0).toLocaleString('fa-IR')}</div>
          </button>
          <div class="stat-card stat-static">
            <div class="stat-label">مبلغ سفارش های آماده</div>
            <div class="stat-value is-money" id="st-rev">${fmtToman(s.revenue_ready ?? 0)}</div>
          </div>
        </section>

        <section class="toolbar" aria-label="جستجو و فیلتر">
          <div class="filter-row">
            <div class="search-wrap">
              ${ICONS.search}
              <input id="search-input" class="input" type="search" inputmode="search" placeholder="جستجو: مشتری، مدل، کد یا IMEI" value="${esc(state.query)}">
            </div>
            <select id="sla-select" class="select" aria-label="فیلتر سررسید">
              <option value="all" ${state.slaFilter === 'all' ? 'selected' : ''}>همه سررسیدها</option>
              <option value="attention" ${state.slaFilter === 'attention' ? 'selected' : ''}>نیازمند توجه</option>
              <option value="overdue" ${state.slaFilter === 'overdue' ? 'selected' : ''}>فقط دارای تاخیر</option>
            </select>
            <select id="sort-select" class="select" aria-label="مرتب سازی">
              <option value="updated_desc" ${state.sort === 'updated_desc' ? 'selected' : ''}>آخرین تغییر</option>
              <option value="promised_asc" ${state.sort === 'promised_asc' ? 'selected' : ''}>نزدیک ترین سررسید</option>
              <option value="cost_desc" ${state.sort === 'cost_desc' ? 'selected' : ''}>بیشترین مبلغ</option>
              <option value="created_desc" ${state.sort === 'created_desc' ? 'selected' : ''}>جدیدترین پذیرش</option>
            </select>
            <button type="button" class="btn" id="btn-clear">پاک کردن فیلتر</button>
          </div>
          <div class="tabs" id="status-tabs" role="tablist">${statusTabsMarkup()}</div>
        </section>

        <section class="table-wrap" aria-label="جدول سفارش ها">
          <table class="data-table">
            <thead>
              <tr>
                <th>کد سفارش</th>
                <th>دستگاه و ایراد</th>
                <th>مشتری</th>
                <th>وضعیت</th>
                <th>سررسید</th>
                <th>هزینه برآوردی</th>
                <th>عملیات</th>
              </tr>
            </thead>
            <tbody id="orders-tbody">${tableRowsMarkup()}</tbody>
          </table>
        </section>

        <section class="cards-list" id="orders-cards" aria-label="لیست سفارش ها">${mobileCardsMarkup()}</section>
      </main>
      ${renderFooter()}
      ${renderNewOrderModal()}
      ${renderSmsModal()}`;

    bindHeader();
    bindOrderListEvents();
    bindTabsEvents();

    document.getElementById('btn-new-order').addEventListener('click', () => { state.modalNew = true; renderOrdersPage(); });
    document.getElementById('stat-active').addEventListener('click', async () => { state.statusFilter = 'all'; state.slaFilter = 'all'; await refreshOrdersPartial(); });
    document.getElementById('stat-ready').addEventListener('click', async () => { state.statusFilter = state.statusFilter === 'ready' ? 'all' : 'ready'; state.slaFilter = 'all'; await refreshOrdersPartial(); });
    document.getElementById('stat-overdue').addEventListener('click', async () => { state.slaFilter = state.slaFilter === 'overdue' ? 'all' : 'overdue'; state.statusFilter = 'all'; await refreshOrdersPartial(); });

    const si = document.getElementById('search-input');
    si.addEventListener('input', () => {
      state.query = si.value;
      clearTimeout(state.searchTimer);
      state.searchTimer = setTimeout(refreshOrdersPartial, 220);
    });
    document.getElementById('sla-select').addEventListener('change', async (e) => { state.slaFilter = e.target.value; await refreshOrdersPartial(); });
    document.getElementById('sort-select').addEventListener('change', async (e) => { state.sort = e.target.value; await refreshOrdersPartial(); });
    document.getElementById('btn-clear').addEventListener('click', async () => {
      state.query = ''; state.statusFilter = 'all'; state.slaFilter = 'all'; state.sort = 'updated_desc';
      si.value = '';
      document.getElementById('sort-select').value = 'updated_desc';
      await refreshOrdersPartial();
    });

    if (state.modalNew) {
      const close = () => { state.modalNew = false; renderOrdersPage(); };
      document.getElementById('new-close').addEventListener('click', close);
      document.getElementById('new-cancel').addEventListener('click', close);
      document.getElementById('new-scrim').addEventListener('click', (e) => { if (e.target.id === 'new-scrim') close(); });
      document.getElementById('new-order-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const btn = document.getElementById('no-submit');
        btn.disabled = true;
        try {
          const res = await api('/api/orders', {
            method: 'POST',
            body: {
              customer_name: document.getElementById('no-name').value.trim(),
              customer_phone: document.getElementById('no-phone').value.trim(),
              device_brand: document.getElementById('no-brand').value.trim(),
              device_model: document.getElementById('no-model').value.trim(),
              device_color: document.getElementById('no-color').value.trim(),
              imei_last4: document.getElementById('no-imei').value.trim(),
              lock_hint: document.getElementById('no-lock').value.trim(),
              issue_title: document.getElementById('no-issue').value.trim(),
              issue_description: document.getElementById('no-desc').value.trim(),
              promised_hours: Number(document.getElementById('no-hours').value || 24),
              estimated_cost: Number(document.getElementById('no-cost').value || 0),
              paid_deposit: Number(document.getElementById('no-deposit').value || 0),
            },
          });
          state.modalNew = false;
          toast('سفارش جدید ثبت شد');
          navigate('/orders/' + res.order.id);
        } catch (err) {
          toast(err.message, true);
          btn.disabled = false;
        }
      });
    }
    bindSmsModal(renderOrdersPage);
  }

  function renderOrderNotFound(msg) {
    appEl.innerHTML = `
      ${renderHeader('/')}
      <main class="container">
        <section class="empty-box">
          <h1 class="page-title mb-12">دسترسی به سفارش امکان پذیر نیست</h1>
          <p>${esc(msg || 'سفارش پیدا نشد یا متعلق به تعمیرگاه شما نیست.')}</p>
          <button type="button" class="btn btn-primary mt-12" data-nav="/">بازگشت به لیست</button>
        </section>
      </main>
      ${renderFooter()}`;
    bindHeader();
  }

  function renderOrderDetailPage() {
    const o = state.currentOrder;
    const allStatuses = state.meta?.statuses || [];
    const diagHtml = Object.entries(DIAG_LABELS).map(([k, label]) => {
      const st = o.diagnostics?.[k] || 'ok';
      return `<div class="diag-item diag-${esc(st)}"><span>${esc(label)}</span><strong>${esc(DIAG_STATUS[st] || st)}</strong></div>`;
    }).join('');
    const eventsHtml = (o.events || []).map((ev) => `
      <div class="tl-item">
        <div class="tl-head"><strong>${esc(ev.actor_name)}</strong><span>${esc(ev.created_jalali)}</span></div>
        <div class="tl-body">${ev.to_label ? `<div><strong>${esc(ev.to_label)}</strong></div>` : ''}${ev.note ? `<div>${esc(ev.note)}</div>` : ''}</div>
      </div>`).join('');

    const receiptHtml = state.modalReceipt ? `
      <div class="scrim" id="rc-scrim">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="between mb-12 no-print">
            <h3 class="m0">رسید پذیرش دستگاه</h3>
            <button type="button" class="btn btn-sm btn-icon" id="rc-close" aria-label="بستن">${ICONS.close}</button>
          </div>
          <div class="receipt">
            <div class="receipt-head">
              <strong>${esc(state.shop?.name)}</strong>
              <div class="small muted">${esc(state.shop?.city)} · ${esc(state.shop?.phone)}</div>
            </div>
            <div class="receipt-body">
              <div>کد سفارش: <strong class="mono ltr">#${esc(o.order_code)}</strong></div>
              <div>مشتری: <strong>${esc(o.customer_name)}</strong> (<span class="mono ltr">${esc(o.customer_phone)}</span>)</div>
              <div>دستگاه: <strong>${esc(o.device_brand)} ${esc(o.device_model)}</strong></div>
              <div>ایراد: ${esc(o.issue_title)}</div>
              <div>برآورد هزینه: <strong>${fmtToman(o.estimated_cost)}</strong></div>
              <div>بیعانه: <strong>${fmtToman(o.paid_deposit)}</strong> | مانده: <strong>${fmtToman(o.balance_due)}</strong></div>
              <div>وضعیت فعلی: <strong>${esc(o.status_label)}</strong></div>
            </div>
          </div>
          <div class="end mt-12 no-print">
            <button type="button" class="btn btn-primary" id="rc-print">${ICONS.print}<span>چاپ رسید</span></button>
          </div>
        </div>
      </div>` : '';

    appEl.innerHTML = `
      ${renderHeader('/')}
      <main class="container">
        <div class="detail-head">
          <div>
            <div class="row-wrap">
              <button type="button" class="code-btn" data-copy="${esc(o.order_code)}"><span class="ltr">#${esc(o.order_code)}</span>${ICONS.copy}</button>
              <span class="badge tone-${esc(o.status_tone)}">${esc(o.status_label)}</span>
              <span class="sla sla-${esc(o.sla.state)}">${esc(o.sla.label)}</span>
            </div>
            <h1 class="detail-title">${esc(o.device_brand)} ${esc(o.device_model)}</h1>
            <div class="small muted">${esc(o.issue_title)}</div>
          </div>
          <div class="row-wrap no-print">
            <button type="button" class="btn btn-sm" id="btn-sms">${ICONS.msg}<span>پیامک وضعیت</span></button>
            <button type="button" class="btn btn-sm" id="btn-receipt">${ICONS.print}<span>رسید پذیرش</span></button>
          </div>
        </div>

        <div class="detail-grid">
          <div>
            <section class="panel">
              <h2 class="panel-title">اطلاعات دستگاه و مشتری</h2>
              <div class="kv-grid">
                <div class="kv"><div class="kv-label">مشتری</div><div class="kv-value">${esc(o.customer_name)}</div></div>
                <div class="kv"><div class="kv-label">شماره تماس</div><div class="kv-value"><a class="phone-link mono ltr" href="tel:${esc(o.customer_phone)}">${esc(o.customer_phone)}</a></div></div>
                <div class="kv"><div class="kv-label">رنگ / IMEI</div><div class="kv-value">${esc(o.device_color || '—')} · <span class="mono ltr">${esc(o.imei_last4 || '—')}</span></div></div>
                <div class="kv"><div class="kv-label">تکنسین مسئول</div><div class="kv-value">${esc(o.technician_name || '—')}</div></div>
                <div class="kv"><div class="kv-label">برآورد هزینه</div><div class="kv-value">${fmtToman(o.estimated_cost)}</div></div>
                <div class="kv"><div class="kv-label">بیعانه دریافتی</div><div class="kv-value">${fmtToman(o.paid_deposit)}</div></div>
                <div class="kv"><div class="kv-label">مانده قابل پرداخت</div><div class="kv-value is-ok">${fmtToman(o.balance_due)}</div></div>
                <div class="kv"><div class="kv-label">تاریخ پذیرش</div><div class="kv-value">${esc(o.created_jalali)}</div></div>
                <div class="kv kv-span-mob"><div class="kv-label">موعد تحویل</div><div class="kv-value">${esc(o.promised_jalali)}</div></div>
              </div>
              <div class="lock-row">
                <div class="row small">${ICONS.lock}<span>رمز صفحه: <strong>${state.revealLock ? esc(o.lock_hint || 'ثبت نشده') : '••••••'}</strong></span></div>
                <button type="button" class="btn btn-sm" id="btn-reveal-lock">${state.revealLock ? 'مخفی' : 'نمایش'}</button>
              </div>
              ${o.issue_description ? `<p class="desc-text">${esc(o.issue_description)}</p>` : ''}
            </section>

            <section class="panel">
              <h2 class="panel-title">چک لیست سلامت هنگام پذیرش</h2>
              <div class="diag-grid">${diagHtml}</div>
            </section>

            <section class="panel">
              <h2 class="panel-title">تاریخچه اقدامات</h2>
              <div class="timeline">${eventsHtml}</div>
            </section>
          </div>

          <div>
            <section class="panel no-print">
              <h2 class="panel-title">تغییر وضعیت سفارش</h2>
              <form id="status-form">
                <div class="field">
                  <label for="st-select">وضعیت جدید</label>
                  <select id="st-select" class="select">${allStatuses.map((s) => `<option value="${s.key}" ${s.key === o.status ? 'selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
                </div>
                <div class="field">
                  <label for="st-cost">هزینه برآوردی (تومان)</label>
                  <input id="st-cost" class="input" type="number" min="0" value="${o.estimated_cost}">
                </div>
                <div class="field">
                  <label for="st-note">یادداشت <span class="muted small">(برای لغو یا بازگشایی الزامی)</span></label>
                  <textarea id="st-note" class="textarea" placeholder="توضیح کوتاه..."></textarea>
                </div>
                <button type="submit" class="btn btn-primary btn-block" id="st-submit">ثبت وضعیت جدید</button>
              </form>
            </section>

            <section class="panel no-print">
              <h2 class="panel-title">ثبت یادداشت فنی / بیعانه</h2>
              <form id="note-form">
                <div class="field">
                  <label for="nt-text">یادداشت</label>
                  <textarea id="nt-text" class="textarea" required></textarea>
                </div>
                <div class="field">
                  <label for="nt-dep">بیعانه دریافتی (تومان)</label>
                  <input id="nt-dep" class="input" type="number" min="0" value="${o.paid_deposit}">
                </div>
                <button type="submit" class="btn btn-block" id="nt-submit">ذخیره یادداشت</button>
              </form>
            </section>
          </div>
        </div>
      </main>
      ${renderFooter()}
      ${renderSmsModal()}
      ${receiptHtml}`;

    bindHeader();
    document.querySelectorAll('[data-copy]').forEach((el) => el.addEventListener('click', () => copyText(el.getAttribute('data-copy'), 'کد سفارش کپی شد')));
    document.getElementById('btn-reveal-lock').addEventListener('click', () => { state.revealLock = !state.revealLock; renderOrderDetailPage(); });
    document.getElementById('btn-sms').addEventListener('click', async () => {
      try { state.modalSms = await api(`/api/orders/${o.id}/sms-template`); renderOrderDetailPage(); }
      catch (err) { toast(err.message, true); }
    });
    document.getElementById('btn-receipt').addEventListener('click', () => { state.modalReceipt = true; renderOrderDetailPage(); });
    document.getElementById('status-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('st-submit');
      btn.disabled = true;
      try {
        const res = await api(`/api/orders/${o.id}/status`, {
          method: 'PATCH',
          body: {
            status: document.getElementById('st-select').value,
            note: document.getElementById('st-note').value.trim(),
            estimated_cost: Number(document.getElementById('st-cost').value || 0),
          },
        });
        state.currentOrder = res.order;
        toast('وضعیت سفارش ذخیره شد');
        renderOrderDetailPage();
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });
    document.getElementById('note-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('nt-submit');
      btn.disabled = true;
      try {
        const res = await api(`/api/orders/${o.id}/notes`, {
          method: 'POST',
          body: {
            note: document.getElementById('nt-text').value.trim(),
            paid_deposit: Number(document.getElementById('nt-dep').value || 0),
          },
        });
        state.currentOrder = res.order;
        toast('یادداشت ثبت شد');
        renderOrderDetailPage();
      } catch (err) {
        toast(err.message, true);
        btn.disabled = false;
      }
    });
    bindSmsModal(renderOrderDetailPage);
    if (state.modalReceipt) {
      document.getElementById('rc-close').addEventListener('click', () => { state.modalReceipt = false; renderOrderDetailPage(); });
      document.getElementById('rc-scrim').addEventListener('click', (e) => { if (e.target.id === 'rc-scrim') { state.modalReceipt = false; renderOrderDetailPage(); } });
      document.getElementById('rc-print').addEventListener('click', () => window.print());
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.modalNew) { state.modalNew = false; renderOrdersPage(); }
      else if (state.modalSms) {
        state.modalSms = null;
        if (state.currentOrder && routePath().startsWith('/orders/')) renderOrderDetailPage();
        else renderOrdersPage();
      } else if (state.modalReceipt) { state.modalReceipt = false; renderOrderDetailPage(); }
    }
  });

  async function ensureSession() {
    try {
      const data = await api('/api/auth/me');
      state.user = data.user;
      state.shop = data.shop;
      state.meta = data.meta;
      return true;
    } catch (_) {
      state.user = null;
      state.shop = null;
      return false;
    }
  }

  async function handleRoute() {
    const p = routePath();
    const m = p.match(/^\/orders\/(\d+)$/);
    if (p === '/login') return renderLoginPage();
    if (!state.user && !(await ensureSession())) return navigate('/login', true);
    if (m) {
      state.revealLock = false;
      state.modalSms = null;
      state.modalReceipt = false;
      try {
        const data = await api('/api/orders/' + m[1]);
        state.currentOrder = data.order;
        state.meta = data.meta;
        state.shop = data.shop;
        renderOrderDetailPage();
      } catch (err) {
        renderOrderNotFound(err.message);
      }
      return;
    }
    try {
      await loadOrders();
      renderOrdersPage();
    } catch (err) {
      if (err.status === 401) navigate('/login', true);
      else appEl.innerHTML = `<main class="container"><div class="alert-error">${esc(err.message)}</div></main>`;
    }
  }

  window.addEventListener('popstate', handleRoute);
  handleRoute();
})();
