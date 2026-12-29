import assert from 'node:assert/strict';
import { chromium } from 'playwright';

if (!process.argv.includes('--run')) {
  console.log('Pass --run to check the public production entry points without signing in.');
  process.exit(0);
}

const origin = 'https://vmms.raymond-gray.org';
const browser = await chromium.launch({
  headless: true,
  channel: process.env.VMMS_BROWSER_CHANNEL || 'chrome',
});
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      const errors = [];
      const failures = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('response', response => {
        if (response.status() >= 400 && new URL(response.url()).origin === origin)
          failures.push({ status: response.status(), path: new URL(response.url()).pathname });
      });
      const response = await page.goto(origin, { waitUntil: 'networkidle', timeout: 45000 });
      assert.equal(response?.status(), 200);
      await page.getByRole('button', { name: 'Continue to secure sign-in' }).waitFor();
      assert.equal(await page.title(), 'Raymond Gray VMMS');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      assert.deepEqual(errors, []);
      assert.deepEqual(failures, []);
      // Verify the signed-out card independently of the shared brand caption.
      const signedOut = await context.newPage();
      const signedOutErrors = [];
      signedOut.on('pageerror', error => signedOutErrors.push(error.message));
      try {
        const signedOutResponse = await signedOut.goto(origin + '/signed-out', {
          waitUntil: 'networkidle', timeout: 45000,
        });
        assert.equal(signedOutResponse?.status(), 200);
        const heading = signedOut.getByRole('heading', { name: 'You’re signed out' });
        await heading.waitFor();
        const card = heading.locator('..');
        assert.equal((await card.innerText()).includes('Vehicle maintenance management'), false);
        await signedOut.getByRole('link', { name: 'Sign in to the staff workspace' }).waitFor();
        await signedOut.getByRole('link', { name: 'Sign in as a vehicle owner' }).waitFor();
        assert.equal(await signedOut.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
        assert.deepEqual(signedOutErrors, []);
      } finally { await signedOut.close(); }
      // Intercept the provider destination so the browser proves the handoff
      // without entering credentials or authenticating a real staff account.
      await context.route('https://auth.raymond-gray.org/**', route => route.fulfill({
        status: 200, contentType: 'text/plain', body: 'Shared Auth handoff verified.',
      }));
      const start = page.waitForResponse(response =>
        new URL(response.url()).origin === origin &&
        new URL(response.url()).pathname === '/api/v1/auth/oidc/start');
      await page.getByRole('button', { name: 'Continue to secure sign-in' }).click();
      assert.equal((await start).status(), 302);
      await page.waitForURL(url => url.origin === 'https://auth.raymond-gray.org');
      assert.equal(new URL(page.url()).searchParams.get('redirect_uri'),
        origin + '/api/v1/auth/oidc/callback');
      console.log('Public entry and shared Auth handoff verified at ' + viewport.width + 'px.');
    } finally { await context.close(); }
  }
  const health = await fetch(origin + '/api/v1/health', { signal: AbortSignal.timeout(20000) });
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ready');
  console.log('Health and shared Auth redirect verified. No staff sign-in was performed.');
} finally { await browser.close(); }
