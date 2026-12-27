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
  const ctx = await browser.newContext({
    viewport: { width: 393, height: 820 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(30_000);
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  await page.goto(base + '/training/index.html');
  await page.locator('[data-org="demo-market"]').click();
  await page.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).click();
  await page.locator('#workspace-title').waitFor();
  await page.locator('#dash-chamber-summary').waitFor();
  assert.match(await page.locator('#workspace-title').innerText(), /حجرهٔ نمونه/);
  await page.locator('#dash-chamber-summary').click();
  await page.getByRole('button', { name: 'مدیریت پروندهٔ حجره' }).click();
  const menu = page.getByRole('navigation', { name: 'منوی تنظیمات سازنده' });
  await menu.waitFor();
  assert.equal(await menu.getByRole('button', { name: 'پشتیبان‌گیری' }).count(), 0);
  await menu.getByRole('button', { name: 'حجره‌ها', exact: true }).click();
  await page.getByRole('button', { name: 'ویرایش حجره', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'ویرایش حجره' });
  await edit.getByRole('textbox', { name: /نام حجره/ }).fill('حجرهٔ آزمایشی تکمیل‌شده');
  await edit.getByLabel('شماره تالار', { exact: true }).fill('02');
  await edit.getByLabel('شماره غرفه', { exact: true }).fill('115');
  await edit.getByLabel('آدرس', { exact: true }).fill('نشانی ساختگی خصوصی');
  await edit.getByRole('button', { name: /افزودن شماره تماس/ }).click();
  await edit.getByLabel('نام تماس', { exact: true }).last().fill('تماس آزمایشی');
  await edit.getByLabel('شماره تماس', { exact: true }).last().fill('02100000000');
  await edit.locator('#chamber-photo').setInputFiles(join(repo, 'test/fixtures/chamber-photo.jpg'));
  await edit.getByRole('img', { name: 'پیش‌نمایش تصویر غرفه' }).waitFor();
  await edit.getByRole('button', { name: 'ذخیرهٔ تغییرات' }).click();
  await page.getByText('پروندهٔ حجره به‌روز شد.', { exact: true }).waitFor();
  await edit.waitFor({ state: 'hidden' });
  await menu.getByRole('button', { name: 'کاربران', exact: true }).click();
  await page.getByRole('button', { name: 'ثبت کاربر جدید', exact: true }).click();
  const fresh = page.getByRole('dialog', { name: 'ثبت کاربر جدید' });
  await fresh.getByLabel('نام کاربری ورود').fill('restore-ui');
  await fresh.getByLabel('نام نمایشی', { exact: false }).fill('همکار آزمون');
  await fresh.getByLabel('رمز اولیه').fill('Synthetic-Only-Password-2026');
  await fresh.getByRole('button', { name: 'ذخیرهٔ حساب' }).click();
  await fresh.waitFor({ state: 'hidden' });
  const account = page.getByRole('listitem').filter({ hasText: 'restore-ui' });
  await account.getByText('بدون دسترسی به حجره', { exact: true }).waitFor();
  await account.getByRole('button', { name: 'ویرایش حساب' }).click();
  const userEdit = page.getByRole('dialog', { name: 'ویرایش حساب' });
  await userEdit.getByLabel('نام نمایشی', { exact: false }).fill('همکار ویرایش‌شده');
  await userEdit.getByRole('button', { name: 'ذخیرهٔ حساب' }).click();
  await account.getByText('همکار ویرایش‌شده', { exact: true }).waitFor();
  await account.getByRole('button', { name: 'تخصیص دسترسی' }).click();
  const role = page.getByRole('combobox', { name: 'نقش عضو', exact: true });
  await role.click();
  await page.getByRole('option', { name: 'انباردار', exact: true }).click();
  await page.getByRole('button', { name: 'ثبت دسترسی' }).click();
  await page
    .getByRole('list', { name: 'فهرست اعضای حجره' })
    .getByText('restore-ui', { exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'بازگشت به فضای کار' }).click();
  await page
    .locator('#workspace-title')
    .getByText('حجرهٔ آزمایشی تکمیل‌شده', { exact: true })
    .waitFor();
  await page
    .locator('.dash-chamber-sign')
    .getByText(/غرفه.*۱۱۵/)
    .waitFor();
  await page.locator('#dash-chamber-summary').click();
  await page.getByText('نشانی ساختگی خصوصی', { exact: true }).waitFor();
  assert.equal(
    await page.getByRole('link', { name: '۰۲۱۰۰۰۰۰۰۰۰', exact: true }).getAttribute('href'),
    'tel:02100000000',
  );
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'mobile restores must not overflow',
  );
  if (process.env.MIDAAN_RESTORE_SHOT)
    await page.screenshot({ path: process.env.MIDAAN_RESTORE_SHOT, fullPage: true });
  await ctx.close();
  assert.deepEqual(errors, []);
  console.log(
    'Restored creator/chamber UI: mobile profile with photo and contact, account creation without membership, account edit, assignment, dashboard refresh, and training-only backup exclusion passed.',
  );
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
