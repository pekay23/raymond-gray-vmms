// Local synthetic workspace only. Supply VMMS_LOCAL_ORIGIN and VMMS_TEST_ACCOUNTS_FILE.
import { chromium } from 'playwright';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

if (!process.argv.includes('--run')) {
  console.log('Opt in with --run and set the local origin and synthetic accounts file.');
  process.exit(0);
}
const origin = new URL(process.env.VMMS_LOCAL_ORIGIN ?? '');
assert.equal(origin.hostname, '127.0.0.1');
assert.equal(origin.protocol, 'http:');
const accounts = JSON.parse(await readFile(process.env.VMMS_TEST_ACCOUNTS_FILE, 'utf8'));
const head = Object.values(accounts).find(account => account.roleCode === 'head-service-centre');
assert(head, 'Synthetic Head account required.');
const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 638, height: 854 } });
  await page.goto(new URL('/__local-sign-in', origin).href);
  await page.locator('#username').selectOption(head.username);
  await page.locator('#password').fill(head.password);
  await page.getByRole('button', { name: 'Sign in locally' }).click();
  await page.locator('#workspace-navigation').waitFor();
  for (const width of [280, 320, 375, 464, 580, 595, 638, 850, 900, 931, 1280]) {
    await page.setViewportSize({ width, height: 854 });
    const toggle = page.getByRole('button', { name: 'Open navigation menu' });
    if (await toggle.isVisible()) await toggle.click();
    const more = page.locator('#workspace-primary-navigation summary').first();
    if (await more.isVisible() && !(await more.evaluate(el => el.parentElement.open))) await more.click();
    const bounds = await page.locator('#workspace-primary-navigation').evaluate(nav => {
      const r = nav.getBoundingClientRect(), aside = nav.closest('aside').getBoundingClientRect();
      const links = [...nav.querySelectorAll('a,summary')].filter(el => el.getClientRects().length);
      const overflowY = getComputedStyle(nav).overflowY;
      const scrollable = nav.scrollHeight <= nav.clientHeight + 1 || ['auto', 'scroll'].includes(overflowY);
      const previousScroll = nav.scrollTop;
      nav.scrollTop = nav.scrollHeight;
      const last = links.at(-1)?.getBoundingClientRect();
      const lastReachable = !last || last.bottom <= r.bottom + 1;
      nav.scrollTop = previousScroll;
      return { nav: [r.left, r.right], aside: [aside.left, aside.right],
        containedVertically: r.top >= aside.top - 1 && r.bottom <= aside.bottom + 1,
        scrollable, lastReachable,
        scrollWidth: nav.scrollWidth, clientWidth: nav.clientWidth,
        overflow: links.filter(el => { const b = el.getBoundingClientRect();
          return b.left < r.left - 1 || b.right > r.right + 1; }).map(el => el.textContent?.trim()) };
    });
    assert(bounds.nav[0] >= bounds.aside[0] - 1 && bounds.nav[1] <= bounds.aside[1] + 1, JSON.stringify(bounds));
    assert.equal(bounds.overflow.length, 0, JSON.stringify(bounds));
    assert(bounds.containedVertically, 'Navigation extends outside the sidebar.');
    assert(bounds.scrollable, 'Overflowing navigation must scroll within its container.');
    assert(bounds.lastReachable, 'The last navigation link must be reachable inside the container.');
    assert(bounds.scrollWidth <= bounds.clientWidth + 1, JSON.stringify(bounds));
    console.log(width + 'px PASS');
  }
} finally {
  await browser.close();
}
