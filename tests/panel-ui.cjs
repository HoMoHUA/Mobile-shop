// Run against a local, freshly seeded demo. No credentials or writes to orders.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const base = process.env.QA_BASE || 'http://127.0.0.1:8796';
assert.ok(['localhost', '127.0.0.1'].includes(new URL(base).hostname));

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const failures = [];
  function verify(ok, name) {
    console.log(ok ? 'PASS' : 'FAIL', name);
    if (!ok) failures.push(name);
  }
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    p.setDefaultTimeout(5000);
    p.on('pageerror', e => failures.push(e.message));
    let loads = 0;
    p.on('request', req => { if (req.url().includes('/api/orders?')) loads++; });
    await p.goto(base + '/login');
    await p.click('.ms-demo-btn[data-u="aryan"]');
    await p.click('#login-submit');
    await p.waitForSelector('.ms-card [data-order]');
    await p.click('[data-view-tab="table"]');
    verify(await p.isVisible('#orders-table'), 'view tabs render actual table');
    await p.keyboard.press('ArrowRight');
    verify(await p.isVisible('.ms-kanban'), 'RTL arrow switches view');
    await p.click('.nav-item[data-view="grid"]');
    await p.waitForSelector('.ms-card [data-order]');
    const filtered = p.waitForResponse(res => res.url().includes('status=ready') && res.ok());
    await p.click('#status-chips [data-st="ready"]');
    await filtered;
    await p.waitForSelector('.cm-chip[data-st="ready"][aria-pressed="true"]');
    verify(await p.isVisible('.cm-chip[data-st="ready"][aria-pressed="true"]'), 'selected HM7 status chip');
    const prev = loads;
    const tileResponse = p.waitForResponse(res => res.url().includes('/api/orders?') && res.ok());
    await p.locator('.tile[data-st]').first().click();
    await tileResponse;
    await p.waitForLoadState('networkidle');
    verify(loads - prev === 1, 'one request per tile after partial render');
    await p.click('#status-chips [data-st="all"]');
    await p.waitForSelector('.ms-card [data-order]');
    await p.click('.ms-card [data-order]');
    await p.click('#btn-receipt');
    await p.waitForSelector('.ms-receipt');
    verify(await p.isVisible('#rc-copy'), 'usable order reference');
    await p.emulateMedia({ media: 'print' });
    verify(await p.isVisible('.ms-receipt') && !await p.isVisible('.ms-detail-grid'), 'only receipt prints');
    await p.emulateMedia({ media: 'screen' });
    await p.keyboard.press('Escape');
    await p.goto(base + '/orders/999999999');
    await p.waitForSelector('[data-nav="/"]');
    verify(await p.isVisible('.cm-error[role="alert"]'), 'missing order does not masquerade as empty list');
    await p.click('.nav-item[data-view="grid"]');
    await p.waitForSelector('.ms-card [data-order]');
    await p.route('**/api/orders?*', route => route.abort(), { times: 1 });
    await p.click('#btn-refresh');
    await p.waitForSelector('#btn-retry');
    verify(!await p.getByText('لیست سفارش ها به روز رسانی شد', { exact: true }).count(), 'no false success on failed fetch');
    await p.click('#btn-retry');
    await p.waitForSelector('#btn-retry', { state: 'detached' });
    verify(!await p.isVisible('#btn-retry') && await p.isVisible('.ms-card'), 'retry clears error');
    const mobile = await browser.newPage({ viewport: { width: 390, height: 640 }, isMobile: true, hasTouch: true });
    mobile.setDefaultTimeout(5000);
    await mobile.goto(base + '/login');
    await mobile.tap('.ms-demo-btn[data-u="aryan"]');
    await mobile.tap('#login-submit');
    await mobile.waitForSelector('.ms-card');
    await mobile.tap('#dock-new-order');
    await mobile.waitForSelector('#new-order-sheet.is-open');
    await mobile.locator('#no-submit').click({ trial: true });
    verify(await mobile.isVisible('#new-order-sheet.is-open') && await mobile.locator('#dock-new-order').count() === 1, 'single touch keeps intake open');
    await mobile.keyboard.press('Escape');
    await mobile.waitForSelector('#new-order-sheet', { state: 'hidden' });
    await mobile.tap('#dock-tabs > [data-view="table"]');
    await mobile.waitForSelector('#orders-table');
    verify(await mobile.isVisible('#orders-table'), 'touch selects table');
    verify(await mobile.locator('.ms-table-link').first().evaluate(el => getComputedStyle(el).whiteSpace === 'nowrap'), 'table code stays on one line');
    await mobile.locator('.ms-table-link').first().tap();
    await mobile.waitForSelector('.ms-detail-grid');
    verify(await mobile.locator('.ms-topbar-title').evaluate(el => el.scrollWidth <= el.clientWidth), 'mobile order number fits heading');
    assert.deepEqual(failures, []);
  } finally { await browser.close(); }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
