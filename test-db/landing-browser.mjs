import { chromium } from 'playwright-core';
import lambdaChrome from '@sparticuz/chromium';
import assert from 'node:assert/strict';
const base = process.env.MIDAAN_TEST_URL;
if (!base) throw Error('Run using an isolated test database');
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? (await lambdaChrome.executablePath()),
  headless: true,
  args: [...lambdaChrome.args, '--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  for (const mobile of [false, true]) {
    const ctx = await browser.newContext({
      viewport: { width: mobile ? 390 : 1440, height: 900 },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(20000);
    const errors = [],
      external = [],
      routes = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => routes.push(new URL(req.url()).pathname));
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base
        ? r.continue()
        : (external.push(r.request().url()), r.abort()),
    );
    await page.goto(base);
    await page.locator('.hero h1').waitFor();
    assert.equal(await page.locator('midaan-app').count(), 0);
    assert(!routes.some((p) => p.startsWith('/api/')));
    await page.locator('img.brand-mark').evaluate((img) => img.decode());
    await page.evaluate(() => document.fonts.ready);
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
    );
    await page.goto(base + '/#workflow');
    assert.equal(new URL(page.url()).pathname, '/');
    const cta = page.locator('.header-cta');
    if (mobile) await cta.tap();
    else {
      await cta.focus();
      await page.keyboard.press('Enter');
    }
    await page.waitForURL('**/app/login');
    await page.getByLabel('نام کاربری').waitFor();
    await page.goto(base + '/#/login');
    await page.waitForURL('**/app/login');
    await page.goto(base + '/app/invoices');
    await page.waitForURL('**/app/login');
    await page.getByLabel('نام کاربری').fill('admin');
    await page.getByLabel('رمز عبور', { exact: true }).fill(process.env.MIDAAN_TEST_PASSWORD);
    await page.getByRole('button', { name: 'ورود به میز کار' }).click();
    await page.locator('[data-org="local"]').click();
    await page.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).click();
    await page.locator('m-workspace-dashboard #workspace-title').waitFor();
    await page.waitForURL('**/app/dashboard');
    await page.goto(base + '/app/invoices');
    await page.getByRole('heading', { name: 'فروش روزانه' }).waitFor();
    await page.waitForURL('**/app/invoices');
    await page.reload();
    await page.getByRole('heading', { name: 'فروش روزانه' }).waitFor();
    await page.waitForURL('**/app/invoices');
    await page.locator('.nav .brand-mark').evaluate((img) => img.decode());
    await page.evaluate(() => document.fonts.ready);
    assert.equal(
      await page.evaluate(() => document.documentElement.hasAttribute('data-midaan-demo')),
      false,
    );
    assert.deepEqual(external, []);
    assert.deepEqual(errors, []);
    console.log(
      'Production landing, login, legacy hash, session and deep links passed:',
      mobile ? 'mobile' : 'desktop',
    );
    await ctx.close();
  }
} finally {
  await browser.close();
}
