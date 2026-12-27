import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';

const repo = resolve(process.argv[2] ?? '.');
const root = resolve(process.argv[3] ?? join(repo, 'preview/dist'));
const require = createRequire(join(repo, 'test-db/package.json'));
const { chromium } = require('playwright-core');
const lambda = require('@sparticuz/chromium').default;
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.sql': 'text/plain',
  '.wasm': 'application/wasm',
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (!path.startsWith('/training/')) return res.writeHead(404).end();
  const file = resolve(root, '.' + normalize(path.slice('/training'.length)));
  if (!file.startsWith(root + sep)) return res.writeHead(403).end();
  try {
    res
      .writeHead(200, { 'Content-Type': mime[extname(file)] ?? 'application/octet-stream' })
      .end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || (await lambda.executablePath()),
  headless: true,
  args: [...lambda.args, '--no-sandbox', '--disable-dev-shm-usage'],
});
const errors = [];
try {
  for (const mobile of [false, true]) {
    const ctx = await browser.newContext({
      viewport: { width: mobile ? 393 : 1280, height: 820 },
      hasTouch: mobile,
      isMobile: mobile,
    });
    const page = await ctx.newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) =>
      new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
    );
    await page.addInitScript(() => {
      let active = window.fetch.bind(window);
      const controls = {
        gates: {},
        counts: {},
        hold(path) {
          this.gates[path] = {};
          this.gates[path].wait = new Promise((r) => (this.gates[path].done = r));
        },
        release(path, fail = false) {
          const gate = this.gates[path];
          delete this.gates[path];
          gate.done(fail);
        },
      };
      window.pendingTest = controls;
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        get() {
          const original = active;
          return async (...args) => {
            const url = new URL(typeof args[0] === 'string' ? args[0] : args[0].url, location.href);
            const path = url.pathname;
            const gate = controls.gates[path];
            if (gate) {
              controls.counts[path] = (controls.counts[path] || 0) + 1;
              if (await gate.wait) throw new Error('test network failure');
            }
            return original(...args);
          };
        },
        set(fn) {
          active = fn;
        },
      });
    });
    const hold = (path) => page.evaluate((p) => window.pendingTest.hold(p), path);
    const release = (path, fail = false) =>
      page.evaluate(([p, f]) => window.pendingTest.release(p, f), [path, fail]);
    await page.goto(base + '/training/index.html');
    await page.locator('[data-org="demo-market"]').click();
    await page.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).click();
    await page.locator('#workspace-title').waitFor();
    const refresh = page.getByRole('button', { name: 'به‌روزرسانی میز کار' });
    await refresh.waitFor();
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="به‌روزرسانی میز کار"]')?.disabled,
    );
    await hold('/api/data/dashboard');
    await refresh.click();
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="به‌روزرسانی میز کار"]')?.getAttribute('aria-busy') ===
        'true',
    );
    assert(await refresh.isDisabled());
    await page.getByText('در حال تازه‌سازی خلاصهٔ روز…', { exact: true }).waitFor();
    await release('/api/data/dashboard', true);
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="به‌روزرسانی میز کار"]')?.disabled,
    );
    assert(await page.getByRole('alert').count());
    await refresh.click();
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="به‌روزرسانی میز کار"]')?.disabled,
    );
    const menuToggle = page.getByRole('button', { name: 'باز یا بسته کردن منو' });
    if (mobile && (await menuToggle.getAttribute('aria-expanded')) !== 'true')
      await menuToggle.click();
    const nav = page.getByRole('navigation', { name: 'منوی اصلی' });
    const group = nav.getByRole('button', { name: 'صافی و فاکتور', exact: true });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
    await hold('/api/data/invoices');
    await nav.getByRole('link', { name: 'فهرست فاکتورها', exact: true }).click();
    await page.getByText('در حال دریافت فهرست…', { exact: true }).waitFor();
    await release('/api/data/invoices');
    const listRefresh = page.getByRole('button', { name: 'به‌روزرسانی فهرست' });
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="به‌روزرسانی فهرست"]')?.disabled,
    );
    await hold('/api/data/invoices');
    await listRefresh.click();
    assert(await listRefresh.isDisabled());
    await page.getByText('در حال تازه‌سازی فهرست…', { exact: true }).waitFor();
    await release('/api/data/invoices');
    await page.waitForFunction(
      () => !document.querySelector('[aria-label="به‌روزرسانی فهرست"]')?.disabled,
    );
    await hold('/api/data/parties');
    await page.getByRole('button', { name: /فاکتور جدید/ }).click();
    await page.getByText('در حال آماده‌سازی فرم و گزینه‌ها…', { exact: true }).waitFor();
    const save = page.locator('.foot-actions-main > button.primary');
    assert(await save.first().isDisabled());
    await release('/api/data/parties');
    await page
      .getByText('در حال آماده‌سازی فرم و گزینه‌ها…', { exact: true })
      .waitFor({ state: 'hidden' });
    await page.getByRole('button', { name: 'پر کردن فاکتور نمونه' }).click();
    await page.waitForFunction(
      () => !!document.querySelector('input[aria-label="نرخ ردیف ۱"]')?.value,
    );
    await hold('/api/op/sale');
    await save.first().click();
    await page.waitForFunction(() => window.pendingTest.counts['/api/op/sale'] === 1);
    assert(await save.first().isDisabled());
    await page.keyboard.press('Control+Enter');
    await save.first().evaluate((el) => el.click());
    assert.equal(await page.evaluate(() => window.pendingTest.counts['/api/op/sale']), 1);
    await release('/api/op/sale');
    await page.waitForFunction(
      () => !window.document.querySelector('button[aria-busy="true"].primary'),
    );
    console.log('pending UI passed', mobile ? 'mobile' : 'desktop');
    await ctx.close();
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
  server.close();
}
