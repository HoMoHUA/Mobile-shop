// Run against an isolated demo with QA_BASE; never default to a deployed port.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const base = process.env.QA_BASE;
assert.ok(base && ['localhost', '127.0.0.1'].includes(new URL(base).hostname));
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  try {
    for (const [width, height] of [[360, 740], [320, 568], [390, 844], [414, 896]]) {
      const p = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true,
        reducedMotion: width === 320 ? 'reduce' : 'no-preference' });
      p.setDefaultTimeout(6500);
      await p.goto(base + '/login');
      await p.waitForSelector('#login-submit');
      await p.evaluate(() => document.fonts.ready);
      const login = await p.evaluate(() => ['#login-submit', '.ms-demo-list'].map(s =>
        Math.round(document.querySelector(s).getBoundingClientRect().bottom)));
      console.log(width, 'login bottom', login);
      assert.ok(login[0] <= height && (height < 640 || login[1] <= height));
      await p.evaluate(() => {
        const btn = document.querySelector('.js-theme-toggle');
        btn.click(); btn.click();
      });
      await p.waitForTimeout(820);
      const pill = await p.locator('#ms-island').evaluate(el => {
        const label = el.querySelector('.hm7-island__text');
        const range = document.createRange(); range.selectNodeContents(label);
        const rect = el.getBoundingClientRect();
        return { phase: el.dataset.phase, width: rect.width, spare: label.clientWidth - range.getBoundingClientRect().width,
          opacity: Number(getComputedStyle(label).opacity), center: (rect.left + rect.right) / 2 };
      });
      console.log(width, 'island', pill);
      assert.equal(pill.phase, 'pill');
      assert.ok(pill.opacity > .9 && pill.spare >= 0 && pill.spare < 6 && Math.abs(pill.center - width / 2) < 1);
      assert.ok(await p.evaluate(() => document.querySelector('#ms-island').getBoundingClientRect().bottom <
        document.querySelector('.ms-login-brand').getBoundingClientRect().top));
      await p.locator('#ms-island').waitFor({ state: 'hidden' });
      await p.locator('.ms-demo-btn').first().tap();
      await p.tap('#login-submit');
      await p.waitForSelector('.ms-card [data-order]');
      const layout = await p.evaluate(() => {
        const box = s => document.querySelector(s).getBoundingClientRect();
        return { search: box('#search-input').top, card: box('.ms-card').top,
          action: box('.ms-card [data-order]').bottom, dock: box('#mobile-dock').top,
          overflow: document.documentElement.scrollWidth - Math.round(visualViewport.width) };
      });
      console.log(width, layout);
      assert.ok(layout.overflow <= 0 && layout.search < 260 && layout.card < layout.dock);
      if (height >= 740) assert.ok(layout.action <= layout.dock);
      await p.tap('#mobile-summary');
      await p.waitForSelector('#btn-probe');
      await p.tap('#mobile-summary');
      assert.ok(!await p.isVisible('#btn-probe'));
      await p.tap('#btn-refresh');
      await p.waitForSelector('#ms-island[data-phase="pill"]');
      await p.waitForTimeout(750);
      assert.ok(await p.locator('.hm7-island__text').evaluate(e => e.scrollWidth <= e.clientWidth));
      assert.equal(await p.locator('.toast').count(), 0);
      await p.tap('#mobile-logout');
      await p.waitForSelector('#login-submit');
      await p.close();
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
