import { chromium } from 'playwright-core';
import lambdaChrome from '@sparticuz/chromium';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const base = process.env.MIDAAN_TEST_URL;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? (await lambdaChrome.executablePath()),
  headless: true,
  args: [...lambdaChrome.args, '--no-sandbox', '--disable-dev-shm-usage'],
});
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 940 } });
  const page = await ctx.newPage();
  const external = [],
    errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (r) => {
    if (new URL(r.request().url()).origin === base) return r.continue();
    external.push(r.request().url());
    return r.abort();
  });
  await page.addInitScript(() => {
    window.print = () => {
      window.__printCount = (window.__printCount || 0) + 1;
    };
  });
  await page.goto(base);
  await page.locator('.hero h1').waitFor();
  assert.equal(await page.locator('midaan-app').count(),0);
  assert.equal(await page.locator('.header-cta').getAttribute('href'),'/app/login');
  await page.locator('img.brand-mark').evaluate(img=>img.decode());
  await page.evaluate(()=>document.fonts.ready);
  await page.locator('.header-cta').focus();
  await page.keyboard.press('Enter');
  await page.waitForURL('**/app/login');
  await page.goto(base+'/#/login');
  await page.waitForURL('**/app/login');
  await page.goto(base+'/app/invoices');
  await page.waitForURL('**/app/login');
  page.setDefaultTimeout(7500);
  assert.match(await page.title(), /حجره‌بان/);
  const localLogo = async (loc) =>
    assert(
      await loc.evaluate(async (el) => {
        await el.decode();
        return el.complete && el.naturalWidth > 0;
      }),
    );
  await localLogo(page.locator('.entry-mark'));

  await page.getByLabel('نام کاربری').fill('admin');
  await page.getByLabel('رمز عبور', { exact: true }).fill(process.env.MIDAAN_TEST_PASSWORD);
  await page.getByRole('button', { name: 'ورود به میز کار' }).click();
  await page.locator('[data-org="local"]').click();
  await page.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).click();
  await page.locator('m-workspace-dashboard #workspace-title').waitFor();
  await localLogo(page.locator('.nav .brand-mark'));
  await page
    .locator('.quick-pages')
    .getByRole('button', { name: 'فروش روزانه', exact: true })
    .click();
  await page.getByRole('heading', { name: 'فروش روزانه' }).waitFor();
  await page.waitForURL('**/app/invoices');
  await page.reload();
  await page.getByRole('heading', { name: 'فروش روزانه' }).waitFor();
  await page.waitForURL('**/app/invoices');
  const context = async (context) => ({
    'X-Midaan-Context': (await (await context.request.get(base + '/api/me')).json()).contextToken,
  });
  const op = async (action, data) => {
    const response = await ctx.request.post(base + '/api/op/' + action, {
      data,
      headers: { ...(await context(ctx)), 'Idempotency-Key': randomUUID() },
    });
    assert.equal(response.status(), 201, await response.text());
    return response.json();
  };
  const owner = await op('party', { name: 'صاحب آموزش' });
  const buyer = await op('party', { name: 'خریدار آموزش' });
  const product = await op('product', { code: 'P-UI', name: 'سیب قرمز' });
  const lot = await op('lot', {
    kind: 'consignment',
    owner: owner.id,
    product: product.id,
    grams: 150000,
  });
  await op('open', { opening: 0 });
  await page.getByRole('button', { name: 'به‌روزرسانی فهرست' }).click();
  await page.getByRole('button', { name: /فاکتور جدید/ }).click();
  const buyerPick = page.getByRole('combobox', { name: 'خریدار', exact: true });
  await buyerPick.click();
  await page.getByRole('option', { name: 'خریدار آموزش', exact: true }).click();
  assert.equal(await buyerPick.inputValue(), 'خریدار آموزش');
  await buyerPick.click();
  await page.getByRole('option', { name: 'صاحب آموزش', exact: true }).click({ timeout: 1800 });
  assert.equal(await buyerPick.inputValue(), 'صاحب آموزش');
  await page.getByRole('button', { name: 'بستن فرم' }).click();
  const discard = page.getByRole('dialog', { name: 'از این فرم خارج می‌شوید؟' });
  await discard.getByRole('button', { name: 'ادامهٔ ویرایش' }).click();
  await discard.waitFor({ state: 'hidden' });
  assert.equal(await buyerPick.inputValue(), 'صاحب آموزش');
  await page.getByRole('button', { name: 'بستن فرم' }).click();
  await discard.getByRole('button', { name: 'خروج بدون ثبت' }).click();
  await discard.waitFor({ state: 'hidden' });
  await page.getByLabel('جست‌وجو در فهرست').focus();
  await page.keyboard.press('F2');
  await page.getByRole('heading', { name: 'فاکتور فروش جدید' }).waitFor();
  const combo = page.getByRole('combobox', { name: 'خریدار', exact: true });
  await combo.focus();
  await combo.fill('خریدار آموزش');
  await page.keyboard.press('Enter');
  assert.equal(await combo.inputValue(), 'خریدار آموزش');
  await page.getByRole('combobox', { name: 'بار ردیف ۱' }).fill('بار ' + lot.id + ' ·');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'وزن ردیف ۱' }).fill('۲۵٫۵');
  await page.getByRole('textbox', { name: 'نرخ ردیف ۱' }).fill('۱۲۰٬۰۰۰');
  await page.keyboard.press('Enter');
  assert.equal(
    await page.getByRole('heading', { name: 'فاکتور فروش جدید' }).count(),
    1,
    'regular Enter must not finalize',
  );
  await page
    .getByRole('button', { name: 'ردیف', exact: true })
    .focus();
  await page.keyboard.press('Enter');
  await page.getByRole('combobox', { name: 'بار ردیف ۲' }).fill('بار ' + lot.id + ' ·');
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'وزن ردیف ۲' }).fill('۴٫۵');
  await page.getByRole('textbox', { name: 'نرخ ردیف ۲' }).fill('۱۲۰۰۰۰');
  await page.reload();
  await page.getByRole('heading', { name: 'فاکتور فروش جدید' }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: 'وزن ردیف ۲' }).inputValue(), '۴٫۵');
  if (process.env.MIDAAN_SCREENSHOT) await page.screenshot({ path: process.env.MIDAAN_SCREENSHOT });
  await page.keyboard.press('Control+Shift+Enter');
  await page.getByRole('heading', { name: 'فاکتور فروش', exact: true, level: 2 }).waitFor();
  await page.waitForFunction(() => window.__printCount === 1);
  assert.match(await page.locator('#print-area').innerText(), /۳٬۶۰۰٬۰۰۰/);
  await localLogo(page.locator('#print-area .paper-mark'));
  if (process.env.MIDAAN_PDF)
    await page.pdf({
      path: process.env.MIDAAN_PDF,
      preferCSSPageSize: true,
      printBackground: true,
    });
  await page.getByRole('button', { name: 'چاپ سند A5', exact: true }).click();
  await page.waitForFunction(() => window.__printCount === 2);
  const res = await ctx.request.get(base + '/api/data/invoices', { headers: await context(ctx) });
  const inv = (await res.json()).filter((x) => x.buyer === 'خریدار آموزش');
  assert.equal(inv.length, 1);
  assert.equal(inv[0].total, '3600000');
  await page.emulateMedia({ media: 'screen' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.locator('m-workspace-dashboard #workspace-title').waitFor({ timeout: 20000 });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'mobile width should fit',
  );
  assert.deepEqual(external, [], 'no WAN requests');
  assert.deepEqual(errors, []);
  await ctx.close();
  const mobile = await browser.newContext({
    viewport: { width: 390, height: 780 },
    isMobile: true,
    hasTouch: true,
    deviceScaleFactor: 2,
  });
  await mobile.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  const phone = await mobile.newPage();
  phone.setDefaultTimeout(7500);
  await phone.goto(base);
  await phone.locator('.hero h1').waitFor();
  assert.equal(await phone.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await phone.locator('.header-cta').tap();
  await phone.waitForURL('**/app/login');
  await phone.getByLabel('نام کاربری').fill('admin');
  await phone.getByLabel('رمز عبور', { exact: true }).fill(process.env.MIDAAN_TEST_PASSWORD);
  await phone.getByRole('button', { name: 'ورود به میز کار' }).tap();
  await phone.locator('[data-org="local"]').tap();
  await phone.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).tap();
  await phone
    .locator('.quick-pages')
    .getByRole('button', { name: 'فروش روزانه', exact: true })
    .tap();
  await phone.getByRole('button', { name: /فاکتور جدید/ }).tap();
  await phone.getByRole('button', { name: 'فهرست خریدار', exact: true }).tap();
  await phone.getByRole('option', { name: 'خریدار آموزش', exact: true }).tap();
  const stockToggle = phone.getByRole('button', { name: 'فهرست بار ردیف ۱', exact: true });
  await stockToggle.tap();
  await phone
    .getByRole('option', {
      name: new RegExp('^بار ' + new Intl.NumberFormat('fa-IR').format(Number(lot.id)) + ' ·'),
    })
    .tap();
  await phone.getByRole('button', { name: 'توزین ردیف ۱' }).tap();
  await phone.getByRole('textbox', { name: 'وزن ناخالص', exact: true }).fill('3.٢5');
  assert.equal(
    await phone.getByRole('textbox', { name: 'وزن ناخالص', exact: true }).inputValue(),
    '۳٫۲۵',
  );
  await phone.getByRole('textbox', { name: 'وزن ظرف', exact: true }).fill('۰٫۷۵');
  await phone.getByRole('button', { name: 'اعمال وزن خالص' }).tap();
  await phone.waitForFunction(
    () => document.querySelector('input[aria-label="وزن ردیف ۱"]')?.value === '۲٫۵',
    undefined,
    { timeout: 5000 },
  );
  await phone.getByRole('textbox', { name: 'نرخ ردیف ۱' }).fill('۱۲۰۰۰۰');
  await phone
    .getByRole('button', { name: 'ردیف', exact: false })
    .filter({ hasText: '＋ ردیف' })
    .tap();
  await phone.getByRole('button', { name: 'حذف ردیف ۲', exact: true }).tap();
  await phone.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await phone.getByRole('heading', { name: 'فاکتور فروش', exact: true, level: 2 }).waitFor();
  assert.match(await phone.locator('#print-area').innerText(), /۳۰۰٬۰۰۰/);
  const last = (
    await (
      await mobile.request.get(base + '/api/data/invoices', { headers: await context(mobile) })
    ).json()
  )[0];
  const recorded = (
    await (
      await mobile.request.get(base + '/api/invoice/' + last.id, { headers: await context(mobile) })
    ).json()
  ).lines[0];
  assert.equal(recorded.weight_mode, 'gross_tare');
  assert.deepEqual([recorded.grams, recorded.gross_g, recorded.tare_g], ['2500', '3250', '750']);
  await mobile.close();
  console.log(
    'Browser: mouse selection and reopening, keyboard sale and reprint, touchscreen sale at 390px, Persian input and no WAN requests',
  );
} finally {
  await browser.close();
}
