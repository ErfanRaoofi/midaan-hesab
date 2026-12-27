import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve, sep } from 'node:path';
import assert from 'node:assert/strict';
const pickChoice = async (combo, option, action = 'tap') => {
  await combo[action]();
  const choice = combo.page().getByRole('option', { name: option, exact: true });
  await choice.waitFor();
  await choice[action]();
};
const app = resolve(process.argv[2] ?? '../midaan');
const root = resolve(process.argv[3] ?? 'dist');
const require = createRequire(join(app, 'test-db', 'package.json'));
const { chromium } = require('playwright-core');
const lambda = require('@sparticuz/chromium').default;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.sql': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
};
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://127.0.0.1').pathname;
  if (!path.startsWith('/training/')) {
    res.writeHead(404).end();
    return;
  }
  const file = resolve(
    root,
    '.' +
      normalize(path.slice('/training'.length) || '/') +
      (path === '/training/' ? 'index.html' : ''),
  );
  if (!file.startsWith(root + sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    res
      .writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' })
      .end(await readFile(file));
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM ?? (await lambda.executablePath()),
  headless: true,
  args: process.env.CHROMIUM
    ? ['--no-sandbox', '--disable-dev-shm-usage']
    : [...lambda.args, '--no-sandbox', '--disable-dev-shm-usage'],
});
const errors = [];
const printOutput = process.env.MIDAAN_PRINT_PDF_DIR;
if (printOutput) await mkdir(printOutput, { recursive: true });
const papers = {
  A5: { expected: [419.53, 595.28] },
  A4: { expected: [595.28, 841.89] },
  80: { expected: [226.77] },
  58: { expected: [164.41] },
};
async function checkPdf(page, paper, name, multipage = false) {
  await page.emulateMedia({ media: 'print' });
  const pdf = await page
    .pdf({ preferCSSPageSize: true, printBackground: true })
    .finally(() => page.emulateMedia({ media: 'screen' }));
  const source = pdf.toString('latin1');
  const media = [...source.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([0-9.]+)\s+([0-9.]+)\s*\]/g)];
  assert(media.length > 0, 'Chromium PDF must report page dimensions');
  if (multipage) assert(media.length > 1, 'Long report must carry over to another page');
  for (const match of media)
    assert(
      papers[paper].expected.every((v, i) => Math.abs(v - Number(match[i + 1])) < 2),
      paper + ' actual ' + match.slice(1).join(' × '),
    );
  if (name && !multipage)
    assert.equal(media.length, 1, 'Compact sample should fit a single page without blank pages');
  if (['80', '58'].includes(paper))
    assert(
      media.every((match) => Number(match[2]) >= 210 && Number(match[2]) < 1367),
      'Receipt PDF length must be bounded',
    );
  if (name)
    assert.match(
      source,
      /YekanBakhFaNum|Yekan/,
      'PDF must embed the local Yekan Bakh Persian webfont',
    );
  if (printOutput && name) await writeFile(join(printOutput, name), pdf);
  return media.length;
}
try {
  const ctx = await browser.newContext({
    viewport: { width: 393, height: 820 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(20000);
  const chooseDemo = async (p) => {
    await p.locator('[data-org="demo-market"]').click();
    await p.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).click();
  };
  await page.addInitScript(() => {
    window.__demoScoped = async (url, opts = {}) => {
      const identity = await (await window.fetch('/api/me')).json();
      return window.fetch(url, {
        ...opts,
        headers: { ...opts.headers, 'X-Midaan-Context': identity.contextToken },
      });
    };
  });
  const nativeDialogs = [];
  page.on('dialog', (d) => {
    nativeDialogs.push(d.type());
    void d.dismiss();
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  await page.goto(base + '/training/landing.html');
  await page.getByRole('heading', { name: /بار و حساب/ }).waitFor();
  const loaded = async (image) =>
    assert(
      await image.evaluate(async (el) => {
        await el.decode();
        return el.complete && el.naturalWidth > 0;
      }),
      'Brand artwork must decode locally',
    );
  assert.match(await page.title(), /حجره‌بان/);
  await loaded(page.locator('.site-header .brand-mark'));
  await loaded(page.locator('.hero-produce img'));
  await page.locator('.brand-story').scrollIntoViewIfNeeded();
  await loaded(page.locator('.brand-story figure img'));
  await loaded(page.locator('.brand-lockup'));
  await page.locator('.produce-gallery').scrollIntoViewIfNeeded();
  await loaded(page.locator('.produce-grid img').nth(0));
  await page.evaluate(() => window.scrollTo(0, 0));
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'landing must fit mobile',
  );
  assert(
    await page.evaluate(async () =>
      (await document.fonts.load('400 14px "Yekan Bakh FaNum"', 'میدان')).some(
        (f) => f.status === 'loaded',
      ),
    ),
  );
  assert(
    await page.evaluate(async () =>
      (await document.fonts.load('900 14px "Font Awesome 7 Pro"', '\uf060')).some(
        (f) => f.family === 'Font Awesome 7 Pro' && f.status === 'loaded',
      ),
    ),
  );
  const installFaq = page.getByText('آیا برای دیدن دمو نصب لازم است؟', { exact: true });
  await installFaq.scrollIntoViewIfNeeded();
  await installFaq.tap();
  await page.getByText(/تازه‌سازی، داده‌های تمرین پاک می‌شوند/).waitFor();
  if (process.env.MIDAAN_DASH_SHOTS)
    await page.screenshot({ path: '/tmp/midaan-landing-mobile.png', fullPage: true });
  await page.getByRole('link', { name: /مشاهدهٔ دموی تعاملی/ }).tap();
  await page.waitForURL(/training\/index\.html(?:[?#].*)?$/);
  await chooseDemo(page);
  assert.match(await page.title(), /حجره‌بان/);
  assert.equal(await page.locator('link[rel=icon]').getAttribute('href'), 'brand/arch-compact.svg');
  await page.locator('m-workspace-dashboard #workspace-title').waitFor();
  const motion = (el) => ({
    name: getComputedStyle(el).animationName,
    seconds: parseFloat(getComputedStyle(el).animationDuration),
  });
  const grid = page.getByRole('region', { name: 'خلاصهٔ امروز' });
  assert.equal(await grid.evaluate((el) => getComputedStyle(el).display), 'grid');
  assert.deepEqual(
    await page
      .locator('.dash-hero-actions')
      .evaluate((el) => [getComputedStyle(el).display, getComputedStyle(el).flexWrap]),
    ['flex', 'wrap'],
  );
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'dashboard must fit mobile',
  );
  await page.waitForFunction(() => document.querySelectorAll('.dash-chart li').length === 7);
  assert.equal(
    await page.locator('.dash-chart .dash-zero').count(),
    0,
    'training history populates all seven bars',
  );
  await page.getByRole('button', { name: '۳ روز', exact: true }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.dash-chart li').length === 3);
  await page.getByRole('button', { name: '۷ روز', exact: true }).tap();
  await page.waitForFunction(() => document.querySelectorAll('.dash-chart li').length === 7);
  await page.getByRole('heading', { name: 'پرموجودی‌ترین کالاها' }).waitFor();
  await page.locator('.dash-invoices').getByRole('button').first().tap();
  await page.getByRole('heading', { name: 'فاکتور فروش', level: 2, exact: true }).waitFor();
  await page.getByRole('button', { name: 'بستن فرم' }).tap();
  await page
    .getByRole('heading', { name: 'فاکتور فروش', level: 2, exact: true })
    .waitFor({ state: 'hidden' });
  const dashboardMotion = await grid.evaluate(motion);
  assert.equal(dashboardMotion.name, 'midaan-fade-in');
  assert(dashboardMotion.seconds > 0 && dashboardMotion.seconds <= 0.2);
  const fonts = await page.evaluate(async () => {
    const faces = [
      ['Yekan Bakh FaNum', 100],
      ['Yekan Bakh FaNum', 300],
      ['Yekan Bakh FaNum', 400],
      ['Yekan Bakh FaNum', 600],
      ['Yekan Bakh FaNum', 700],
      ['Yekan Bakh FaNum', 800],
      ['Yekan Bakh FaNum', 900],
      ['Yekan Bakh FaNum', 950],
      ['AbarLowFaNum', 400],
      ['AbarLowFaNum', 600],
      ['AbarLowFaNum', 700],
      ['AbarLowFaNum', 800],
      ['AbarLowFaNum', 900],
      ['AbarMidFaNum', 400],
      ['AbarMidFaNum', 600],
      ['AbarMidFaNum', 700],
      ['AbarMidFaNum', 800],
      ['AbarMidFaNum', 900],
      ['AbarHighFaNum', 400],
      ['AbarHighFaNum', 600],
      ['AbarHighFaNum', 700],
      ['AbarHighFaNum', 800],
      ['AbarHighFaNum', 900],
    ];
    const ready = await Promise.all([
      ...faces.map(([family, weight]) =>
        document.fonts.load(weight + ' 14px "' + family + '"', 'یکان ۱۲۳'),
      ),
      document.fonts.load('900 14px "Font Awesome 7 Pro"', '\uf625'),
      document.fonts.load('400 14px "Font Awesome 7 Pro"', '\uf133'),
    ]);
    const icon = document.querySelector('.nav-icon .fa-icon');
    return {
      family: getComputedStyle(document.body).fontFamily,
      loaded: ready.map((list, index) =>
        list.some(
          (f) =>
            (index < faces.length
              ? f.family === faces[index][0]
              : f.family === 'Font Awesome 7 Pro') && f.status === 'loaded',
        ),
      ),
      iconFamily: icon ? getComputedStyle(icon, '::before').fontFamily : '',
    };
  });
  assert.match(fonts.family, /Yekan Bakh FaNum/);
  assert.deepEqual(
    fonts.loaded,
    Array.from({ length: 25 }, () => true),
  );
  assert.match(fonts.iconFamily, /Font Awesome 7 Pro/);
  await page.getByRole('button', { name: 'تنظیمات نمایش' }).tap();
  await page.getByRole('heading', { name: 'تنظیمات', exact: true }).waitFor();
  await page.getByRole('button', { name: 'ابر', exact: true }).tap();
  assert.match(
    await page.evaluate(() => getComputedStyle(document.body).fontFamily),
    /^AbarMidFaNum/,
  );
  await page.getByRole('button', { name: 'یکان‌بخ', exact: true }).tap();
  assert.match(
    await page.evaluate(() => getComputedStyle(document.body).fontFamily),
    /Yekan Bakh FaNum/,
  );
  const unit = page.getByLabel('واحد مبلغ', { exact: true });
  await pickChoice(unit, 'تومان');
  assert.match(await page.locator('.currency-example').innerText(), /۱٬۲۳۴٬۵۶۷٫۸ تومان/);
  assert.match(await page.locator('.currency-example').innerText(), /هشت ریال/);
  await page.getByRole('checkbox', { name: 'نمایش مبلغ به حروف' }).uncheck();
  await page
    .locator('.currency-example .amount-spelling')
    .waitFor({ state: 'hidden', timeout: 3000 });
  await page.getByRole('checkbox', { name: 'نمایش مبلغ به حروف' }).check();
  await page.locator('.currency-example .amount-spelling').waitFor();
  await page.reload();
  await chooseDemo(page);
  await page.locator('m-workspace-dashboard #workspace-title').waitFor();
  await page.locator('.breadcrumb').waitFor();
  await page.getByText('۷۲۲٬۵۰۰', { exact: false }).first().waitFor();
  if (process.env.MIDAAN_DASH_SHOTS)
    await page.screenshot({ path: '/tmp/midaan-dashboard-mobile.png', fullPage: true });
  const navToggle = page.getByRole('button', { name: 'باز یا بسته کردن منو' });
  await page.getByRole('button', { name: 'تنظیمات نمایش', exact: true }).tap();
  await page.getByRole('heading', { name: 'تنظیمات', exact: true }).waitFor();
  await pickChoice(page.getByRole('combobox', { name: 'حالت ناوبری', exact: true }), 'تب');
  if ((await navToggle.getAttribute('aria-expanded')) !== 'true') await navToggle.tap();
  await page.locator('.workspace-menu').getByRole('link', { name: 'میز کار', exact: true }).tap();
  await page.getByRole('tablist', { name: 'زبانه‌های باز' }).waitFor();
  await page.locator('m-workspace-dashboard #workspace-title').waitFor();
  await page.getByRole('button', { name: 'تنظیمات نمایش', exact: true }).tap();
  await pickChoice(
    page.getByRole('combobox', { name: 'حالت ناوبری', exact: true }),
    'نشانی و مسیر راهنما',
  );
  if ((await navToggle.getAttribute('aria-expanded')) !== 'true') await navToggle.tap();
  await page.locator('.workspace-menu').getByRole('link', { name: 'میز کار', exact: true }).tap();
  await page.locator('.breadcrumb').waitFor();
  await page.getByRole('button', { name: 'ثبت فاکتور جدید', exact: true }).tap();
  const drawer = page.getByRole('dialog', { name: 'فاکتور فروش جدید', exact: true });
  await drawer.waitFor();
  assert.deepEqual(await drawer.evaluate(motion), { name: 'midaan-drawer-in', seconds: 0.18 });
  await page.waitForFunction(
    () =>
      !document
        .querySelector('.drawer')
        ?.getAnimations()
        .some((a) => a.playState === 'running'),
  );
  const box = await drawer.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.x,
      y: r.y,
      width: r.width,
      height: r.height,
      vw: innerWidth,
      vh: innerHeight,
      blur: getComputedStyle(el, '::backdrop').backdropFilter,
      modal: el.matches(':modal'),
    };
  });
  assert.equal(box.x, 0);
  assert.equal(box.y, 0);
  assert.equal(box.width, box.vw);
  assert.equal(box.height, box.vh);
  assert.equal(box.blur, 'blur(6px)');
  assert.equal(box.modal, true);
  if (process.env.MIDAAN_SHEET_SHOTS)
    await page.screenshot({ path: '/tmp/midaan-sheet-mobile.png' });
  const buyerInput = page.getByRole('combobox', { name: 'خریدار', exact: true });
  const buyerToggle = page.getByRole('button', { name: 'فهرست خریدار' });
  const buyerList = page.getByRole('listbox', { name: 'خریدار' });
  const formLayout = () =>
    page.locator('.drawer-body').evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
      fields: [...el.querySelectorAll('.fields input')].map((i) => i.getBoundingClientRect().top),
    }));
  const beforeOpen = await formLayout();
  await buyerToggle.tap();
  assert.deepEqual(await buyerList.evaluate(motion), { name: 'midaan-pop-in', seconds: 0.12 });
  await page.waitForFunction(
    () =>
      !document
        .querySelector('.options:popover-open')
        ?.getAnimations()
        .some((a) => a.playState === 'running'),
  );
  assert.deepEqual(await formLayout(), beforeOpen, 'overlay should not reflow or scroll the form');
  assert(
    await buyerList.evaluate((el) => {
      const option = el.querySelector('[role=option]');
      if (!option) return false;
      const r = option.getBoundingClientRect();
      return (
        el.matches(':popover-open') &&
        el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      );
    }),
    'first option must receive input above underlying fields',
  );
  await buyerList.getByRole('option').first().tap();
  await buyerList.waitFor({ state: 'hidden' });
  await buyerInput.focus();
  await buyerInput.press('ArrowDown');
  await buyerList.waitFor();
  await buyerInput.press('Escape');
  await buyerList.waitFor({ state: 'hidden' });
  assert(await drawer.isVisible(), 'Escape in the list must not dismiss the form');
  const cash = drawer.getByRole('textbox', { name: /دریافت نقدی/ });
  assert.equal(await cash.inputValue(), '');
  await cash.pressSequentially('15000');
  assert.equal(await cash.inputValue(), '۱۵٬۰۰۰');
  await cash.fill('0');
  await cash.click();
  await cash.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length));
  await cash.pressSequentially('2500');
  assert.equal(await cash.inputValue(), '۲٬۵۰۰');
  await cash.fill('');
  await page.getByRole('button', { name: 'پر کردن فاکتور نمونه' }).tap();
  await page.waitForFunction(
    () => document.querySelector('input[aria-label="نرخ ردیف ۱"]')?.value === '۸۵٬۰۰۰',
  );
  const price = page.getByRole('textbox', { name: 'نرخ ردیف ۱', exact: true });
  const weight = page.getByRole('textbox', { name: 'وزن ردیف ۱', exact: true });
  assert.equal(await weight.inputValue(), '۲٫۵');
  await price.fill('');
  await price.pressSequentially('85000.1');
  assert.equal(await price.inputValue(), '۸۵٬۰۰۰٫۱');
  await price.evaluate((el) => el.setSelectionRange(1, 2));
  await page.keyboard.insertText('٥');
  assert.equal(await price.inputValue(), '۸۵٬۰۰۰٫۱');
  assert.equal(await price.evaluate((el) => el.selectionStart), 2);
  await price.fill('12٣45');
  assert.equal(await price.inputValue(), '۱۲٬۳۴۵');
  await price.evaluate((el) => el.setSelectionRange(3, 3));
  await price.press('Backspace');
  assert.equal(await price.inputValue(), '۱٬۳۴۵');
  await price.fill('12٣45');
  await price.evaluate((el) => el.setSelectionRange(2, 2));
  await price.press('Delete');
  assert.equal(await price.inputValue(), '۱٬۲۴۵');
  await price.fill('85000.1');
  const moneyTip = page
    .locator('m-money')
    .filter({ has: page.getByRole('textbox', { name: 'نرخ ردیف ۱', exact: true }) })
    .locator('.money-tooltip');
  await moneyTip.waitFor();
  assert.deepEqual(
    (await moneyTip.innerText())
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    ['۸۵٬۰۰۰٫۱ تومان', 'هشتاد و پنج هزار تومان و یک ریال'],
  );
  await weight.focus();
  await moneyTip.waitFor({ state: 'hidden' });
  await price.hover();
  await moneyTip.waitFor();
  assert.match(await moneyTip.locator('.money-tooltip-amount').innerText(), /تومان/);
  assert.match(await moneyTip.locator('.money-tooltip-words').innerText(), /تومان/);
  assert.match(await price.evaluate((el) => getComputedStyle(el).fontFamily), /Yekan Bakh FaNum/);
  await weight.focus();
  assert.equal(await price.inputValue(), '۸۵٬۰۰۰٫۱');
  const received = page.getByRole('textbox', { name: 'دریافت نقدی (تومان)', exact: true });
  await received.fill('0.٠');
  assert.equal(await received.inputValue(), '۰٫۰');
  await page.locator('.live-total').getByText('۲۱۲٬۵۰۰٫۳ تومان', { exact: true }).first().waitFor();
  await page.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page.getByRole('heading', { name: 'فاکتور فروش', level: 2, exact: true }).waitFor();
  assert.match(await page.locator('#print-area').innerText(), /۲۱۲٬۵۰۰٫۳ تومان/);
  assert.match(
    await page.locator('#print-area').innerText(),
    /دویست و دوازده هزار و پانصد تومان و سه ریال/,
  );
  await page.emulateMedia({ media: 'print' });
  assert.match(
    await page.locator('#print-area').evaluate((el) => getComputedStyle(el).fontFamily),
    /Yekan Bakh FaNum/,
  );
  assert.equal((await page.locator('.drawer').evaluate(motion)).name, 'none');
  await page.emulateMedia({ media: 'screen' });
  const invoicePrint = page.getByRole('button', { name: 'چاپ سند A5', exact: true });
  await invoicePrint.waitFor();
  await loaded(page.locator('#print-area .paper-mark'));
  await checkPdf(page, 'A5', 'Midaan-Sample-Invoice-A5.pdf');
  const receiptPaper = page.getByRole('combobox', { name: 'کاغذ فاکتور', exact: true });
  for (const width of ['80', '58']) {
    await pickChoice(receiptPaper, width === '80' ? 'حرارتی ۸۰ میلی‌متر' : 'حرارتی ۵۸ میلی‌متر');
    await page.getByRole('button', { name: 'چاپ سند ' + width, exact: true }).waitFor();
    await page.locator('#print-area').getByRole('list', { name: 'اقلام رسید حرارتی' }).waitFor();
    const fit = await page
      .locator('.thermal-content')
      .evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    assert(fit.scroll <= fit.width + 1, 'Thermal receipt content must fit the paper');
    await loaded(page.locator('#print-area .thermal-brand-mark'));
    assert.match(
      await page.locator('#print-area .thermal-brand-mark').getAttribute('src'),
      /arch-thermal\.svg$/,
    );
    await checkPdf(page, width, 'Midaan-Sample-Thermal-' + width + 'mm.pdf');
  }
  await pickChoice(receiptPaper, 'A5');
  await page.getByRole('button', { name: 'بستن فرم' }).tap();
  const topNav = page.getByRole('navigation', { name: 'منوی اصلی' });
  const menuToggle = page.getByRole('button', { name: 'باز یا بسته کردن منو' });
  const expand = async (name) => {
    await topNav.waitFor();
    const group = topNav.getByRole('button', { name, exact: true });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.tap();
    const submenu = topNav.getByRole('list', { name, exact: true });
    await submenu.waitFor();
    assert.equal(await group.getAttribute('aria-expanded'), 'true');
    return submenu;
  };
  const go = async (name, group) => {
    if ((await menuToggle.getAttribute('aria-expanded')) !== 'true') await menuToggle.tap();
    const submenu = await expand(group);
    await submenu.getByRole('link', { name, exact: true }).tap();
    await page.getByRole('heading', { name, exact: true }).waitFor();
    assert.equal(await menuToggle.getAttribute('aria-expanded'), 'false');
  };
  await menuToggle.tap();
  await topNav.waitFor();
  await loaded(page.locator('.nav .brand-mark'));
  assert.match(await page.locator('.nav .logo').innerText(), /حجره‌بان/);
  const mobileViewport = page.viewportSize();
  await page.setViewportSize({ width: 393, height: 520 });
  const navPin = await page.evaluate(() => {
    const nav = document.querySelector('.nav');
    const logo = document.querySelector('.nav .logo');
    const foot = document.querySelector('.nav-account-zone');
    const scroll = document.querySelector('.nav-scroll');
    const before = {
      logoTop: logo.getBoundingClientRect().top,
      footBottom: foot.getBoundingClientRect().bottom,
      navTop: nav.scrollTop,
    };
    scroll.scrollTop = scroll.scrollHeight;
    return {
      logoMoved: Math.abs(logo.getBoundingClientRect().top - before.logoTop) > 1,
      footMoved: Math.abs(foot.getBoundingClientRect().bottom - before.footBottom) > 1,
      navScrolled: nav.scrollTop !== before.navTop,
      menuCanScroll: scroll.scrollHeight > scroll.clientHeight + 1,
      menuScrolled: scroll.scrollTop > 0,
    };
  });
  assert.equal(navPin.menuCanScroll, true, 'workspace menu must overflow inside the sidebar');
  assert.equal(navPin.menuScrolled, true, 'only the menu list should scroll');
  assert.equal(navPin.logoMoved, false, 'sidebar logo must stay fixed while the menu scrolls');
  assert.equal(
    navPin.footMoved,
    false,
    'sidebar account zone must stay fixed while the menu scrolls',
  );
  assert.equal(navPin.navScrolled, false, 'the sidebar shell must not scroll');
  const scrollRail = await page.evaluate(() => {
    const nav = document.querySelector('.nav').getBoundingClientRect();
    const scroll = document.querySelector('.nav-scroll').getBoundingClientRect();
    const item = document.querySelector('.nav-btn').getBoundingClientRect();
    return {
      stuckLeft: Math.abs(scroll.left - nav.left) <= 1,
      gap: item.left - scroll.left,
      rightGap: nav.right - item.right,
      edgeGap: innerWidth - nav.right,
      edgeOnNav: !!document
        .elementFromPoint(innerWidth - 1, nav.top + nav.height / 2)
        ?.closest('.nav'),
    };
  });
  assert.equal(scrollRail.stuckLeft, true, 'menu scrollbar must sit on the left edge');
  assert.ok(scrollRail.gap >= 8, 'menu scrollbar must keep space from the items');
  assert.ok(scrollRail.rightGap <= 8, 'menu items must not leave an empty band on the right');
  assert.ok(scrollRail.edgeGap <= 1, 'sidebar must reach the window edge');
  assert.equal(scrollRail.edgeOnNav, true, 'window edge must land on the sidebar');
  const navFit = await page.evaluate(() => {
    const nav = document.querySelector('.nav').getBoundingClientRect();
    const foot = document.querySelector('.nav-account-zone').getBoundingClientRect();
    const logo = document.querySelector('.nav .logo').getBoundingClientRect();
    return {
      logoVisible: logo.top >= 0 && logo.bottom <= innerHeight,
      footVisible: foot.top >= 0 && foot.bottom <= innerHeight + 1,
      navFits: nav.top >= 0 && nav.bottom <= innerHeight + 1,
    };
  });
  assert.equal(navFit.logoVisible, true, 'sidebar logo must stay inside the viewport');
  assert.equal(navFit.footVisible, true, 'sidebar account zone must stay inside the viewport');
  assert.equal(navFit.navFits, true, 'sidebar must fit the visible workspace');
  await page.evaluate(() => {
    document.querySelector('.nav-scroll').scrollTop = 0;
  });
  await page.setViewportSize(mobileViewport);
  assert.deepEqual(
    await topNav
      .locator('.nav-group-toggle')
      .allTextContents()
      .then((labels) => labels.map((s) => s.trim().replace(/ *[‹]$/, ''))),
    [
      'تعاریف',
      'دفتر روزانه',
      'حق‌العمل‌کاری',
      'حسابداری',
      'بخش سردخانه',
      'بانک',
      'باربارکن',
      'صافی و فاکتور',
      'گزارشات حسابداری',
      'امکانات',
    ],
  );
  const bankToggle = topNav.getByRole('button', { name: 'بانک', exact: true });
  const chevron = bankToggle.locator('.nav-chevron path');
  const tip = (path) => {
    const at = (t) => path.getPointAtLength(t).matrixTransform(path.getScreenCTM());
    const first = at(0),
      last = at(path.getTotalLength()),
      middle = at(path.getTotalLength() / 2);
    if (middle.x < Math.min(first.x, last.x)) return 'left';
    if (middle.y > Math.max(first.y, last.y)) return 'down';
    return 'other';
  };
  assert.equal(await bankToggle.getAttribute('aria-expanded'), 'false');
  for (const button of await topNav.locator('.nav-group-toggle').all()) {
    const expanded = await button.getAttribute('aria-expanded');
    assert.equal(
      await button.locator('.nav-chevron path').evaluate(tip),
      expanded === 'true' ? 'down' : 'left',
    );
  }
  const banking = await expand('بانک');
  assert.equal(await chevron.evaluate(tip), 'down');
  assert.deepEqual(
    await banking
      .getByRole('link')
      .allTextContents()
      .then((labels) => labels.map((s) => s.trim())),
    [
      'حساب‌های بانکی',
      'مقایسهٔ دفتر بانک',
      'تطبیق ردیف‌های بانک',
      'چک‌ها',
      'ثبت چک',
      'تغییر وضعیت چک',
    ],
  );
  await expand('حسابداری');
  assert.equal(
    await topNav.getByRole('button', { name: 'بانک', exact: true }).getAttribute('aria-expanded'),
    'false',
  );
  assert.equal(await chevron.evaluate(tip), 'left');
  await topNav.getByRole('link', { name: 'سند افتتاحیه', exact: true }).tap();
  await page.getByRole('heading', { name: 'سند افتتاحیه', exact: true }).waitFor();
  await page.getByRole('heading', { name: 'چک‌های باز اول دوره', exact: true }).waitFor();
  await page.getByRole('button', { name: 'بستن فرم' }).tap();
  await menuToggle.tap();
  await (
    await expand('صافی و فاکتور')
  )
    .getByRole('link', { name: 'فهرست فاکتورها', exact: true })
    .tap();
  await page.getByRole('heading', { name: 'فروش روزانه', exact: true }).waitFor();
  await menuToggle.tap();
  await topNav.waitFor();
  assert.equal(
    await topNav
      .getByRole('link', { name: 'فهرست فاکتورها', exact: true })
      .getAttribute('aria-current'),
    'page',
  );
  await page.getByRole('button', { name: 'بستن منوی اصلی' }).tap();
  await topNav.waitFor({ state: 'hidden' });
  await go('طرف‌حساب‌ها', 'تعاریف');
  await page.getByRole('button', { name: /طرف حساب جدید/ }).tap();
  await page.getByRole('textbox', { name: 'نام', exact: true }).fill('خریدار آزمایشی مرورگر');
  const phone = page.getByRole('textbox', { name: 'تلفن', exact: true });
  await phone.fill('09١۲3456789');
  assert.equal(await phone.inputValue(), '۰۹۱۲۳۴۵۶۷۸۹');
  await page.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('row')
    .filter({ hasText: 'خریدار آزمایشی مرورگر' })
    .getByText('۰۹۱۲۳۴۵۶۷۸۹', { exact: true })
    .waitFor();
  const contact = page.getByRole('row').filter({ hasText: 'خریدار آزمایشی مرورگر' });
  await contact.getByRole('button', { name: /ویرایش/ }).tap();
  const editParty = page.getByRole('dialog', { name: 'ویرایش طرف‌حساب' });
  await editParty.getByRole('checkbox', { name: 'خریدار', exact: true }).check();
  await editParty.getByRole('checkbox', { name: 'صاحب‌بار', exact: true }).check();
  await editParty.getByRole('textbox', { name: 'شهر', exact: true }).fill('تهران');
  await editParty.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await contact.getByText('خریدار، صاحب‌بار', { exact: true }).waitFor();
  const groups = page.getByRole('group', { name: 'دسته‌بندی طرف‌حساب‌ها' });
  await groups.getByRole('button', { name: 'شریک', exact: true }).tap();
  await contact.waitFor({ state: 'hidden' });
  await groups.getByRole('button', { name: 'صاحب‌بار', exact: true }).tap();
  await contact.waitFor();
  await go('واحدهای کالا', 'تعاریف');
  await page.getByRole('button', { name: /واحد جدید/ }).tap();
  await page.getByRole('textbox', { name: 'نام واحد', exact: true }).fill('جعبهٔ نمونه');
  await page.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page.getByRole('cell', { name: 'جعبهٔ نمونه', exact: true }).waitFor();
  await go('کالاها', 'تعاریف');
  await page.getByRole('button', { name: /کالای جدید/ }).tap();
  const newProduct = page.getByRole('dialog', { name: 'تعریف کالا' });
  await newProduct.getByRole('textbox', { name: 'کد کالا', exact: true }).fill('BOX-09');
  await newProduct.getByRole('textbox', { name: 'نام کالا', exact: true }).fill('زردآلوی آزمایش');
  await newProduct.getByRole('button', { name: 'فهرست واحد کالا' }).tap();
  await newProduct.getByRole('option', { name: 'جعبهٔ نمونه', exact: true }).tap();
  await newProduct.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('row')
    .filter({ hasText: 'زردآلوی آزمایش' })
    .getByText('جعبهٔ نمونه', { exact: true })
    .waitFor();

  await go('کاربران', 'تعاریف');
  const adminDef = page.getByRole('row').filter({ hasText: 'demo-admin' });
  await adminDef.getByRole('button', { name: /ویرایش/ }).tap();
  const displayName = page.getByRole('dialog', { name: 'ویرایش نام نمایشی کاربر', exact: true });
  await displayName
    .getByRole('textbox', { name: 'نام نمایشی', exact: true })
    .fill('مدیر آزمایش مرورگر');
  await displayName.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await adminDef.getByText('مدیر آزمایش مرورگر', { exact: true }).waitFor();
  await go('صافی صاحب‌بار', 'صافی و فاکتور');
  await page.getByRole('button', { name: /صافی جدید/ }).tap();
  await page.getByRole('button', { name: 'فهرست صاحب‌بار' }).tap();
  await page.getByRole('option', { name: 'صاحب‌بار نمونهٔ سرو' }).tap();
  const preview = page.locator('[aria-label="جمع پیش‌نمایش صافی"]');
  const net = preview.getByText('خالص صافی', { exact: true }).locator('..').locator('b');
  await preview.getByText('کارمزد · ۰٪', { exact: true }).waitFor(); // no manual preview
  const rate = page.getByRole('textbox', { name: 'درصد کارمزد', exact: true });
  const charge = page.getByRole('textbox', { name: 'کسورات (تومان)', exact: true });
  await rate.fill('۸');
  await net.filter({ hasText: '۸۶۰٬۲۰۰٫۳ تومان' }).waitFor();
  await charge.fill('۱٬۵۰۰');
  await net.filter({ hasText: '۸۵۸٬۷۰۰٫۳ تومان' }).waitFor();
  await charge.fill('۹۹٬۰۰۰٬۰۰۰');
  await page
    .getByRole('status')
    .filter({ hasText: /کارمزد و کسورات از جمع فروش بیشتر است/ })
    .waitFor();
  assert(await page.getByRole('button', { name: /ثبت قطعی/ }).isDisabled());
  await charge.fill('۰');
  await page.locator('.settlement-preview summary').tap();
  const picks = page.getByRole('checkbox', { name: /انتخاب قلم/ });
  await picks.first().uncheck();
  await net.filter({ hasNotText: '۸۶۰٬۲۰۰٫۳ تومان' }).waitFor();
  await picks.first().check();
  await net.filter({ hasText: '۸۶۰٬۲۰۰٫۳ تومان' }).waitFor();
  await page.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('dialog', { name: 'برگهٔ صافی', exact: true })
    .getByRole('heading', { name: 'صافی صاحب‌بار', exact: true })
    .waitFor();
  assert.match(await page.locator('#print-area').innerText(), /۸۶۰٬۲۰۰٫۳ تومان/);
  await page.getByRole('table', { name: 'اقلام صافی قطعی' }).waitFor();
  await page.getByRole('button', { name: 'بستن فرم' }).tap();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await go('قبض خدمت سردخانه', 'بخش سردخانه');
  await page.getByRole('button', { name: /قبض خدمت جدید/ }).tap();
  const storage = page.getByRole('dialog', { name: 'ثبت قبض خدمت سردخانه' });
  await storage.getByRole('textbox', { name: 'شماره قبض' }).fill('MOBILE-STORAGE');
  await storage.getByRole('button', { name: 'فهرست بار نگهداری‌شده' }).tap();
  await page
    .getByRole('option', { name: /سیب قرمز/ })
    .first()
    .tap();
  await storage.getByRole('button', { name: 'فهرست محل نگهداری' }).tap();
  await page.getByRole('option', { name: 'انبار اصلی', exact: true }).tap();
  for (const label of ['از تاریخ (شمسی)', 'تا تاریخ (شمسی)']) {
    await storage.getByRole('button', { name: 'باز کردن تقویم ' + label, exact: true }).tap();
    const datePicker = page.getByRole('dialog', { name: 'انتخاب تاریخ شمسی' });
    await datePicker.getByRole('button', { name: 'امروز', exact: true }).tap();
    await datePicker.waitFor({ state: 'hidden' });
  }
  await storage.getByRole('textbox', { name: 'تعرفهٔ هر روز (تومان)' }).fill('500');
  await storage.getByRole('textbox', { name: 'شرح خدمت' }).fill('نگهداری یک روز');
  await storage.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const serviceReceipt = page.getByRole('dialog', { name: 'رسید خدمت سردخانه', exact: true });
  await serviceReceipt.getByText('MOBILE-STORAGE', { exact: true }).waitFor();
  await checkPdf(page, 'A5', null);
  await serviceReceipt.getByRole('button', { name: 'بستن فرم' }).tap();
  await serviceReceipt.waitFor({ state: 'hidden' });
  const serviceRow = page.getByRole('row').filter({ hasText: 'MOBILE-STORAGE' });
  await serviceRow.getByRole('button', { name: /مشاهده/ }).tap();
  await serviceReceipt.getByText('MOBILE-STORAGE', { exact: true }).waitFor();
  await serviceReceipt.getByRole('button', { name: 'بستن فرم' }).tap();
  await serviceReceipt.waitFor({ state: 'hidden' });
  await go('فروش روزانه', 'دفتر روزانه');
  // Ensure the stock list is taller than the space below its anchor.
  const inserted = await page.evaluate(async () => {
    const owners = await (await window.__demoScoped('/api/data/parties')).json();
    const products = await (await window.__demoScoped('/api/data/products')).json();
    const owner = owners.find((row) => row.name === 'صاحب‌بار نمونهٔ سرو').id;
    const product = products[0].id;
    const results = [];
    for (let i = 0; i < 4; i++)
      results.push(
        (
          await window.__demoScoped('/api/op/lot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              kind: 'consignment',
              owner,
              product,
              warehouse: 0,
              grams: 100000,
              lotRef: 'overlay-' + i,
            }),
          })
        ).status,
      );
    return results;
  });
  assert.deepEqual(inserted, [201, 201, 201, 201]);
  const newInvoice = page.getByRole('button', { name: /فاکتور جدید/ });
  await newInvoice.tap();
  assert.deepEqual(await drawer.evaluate(motion), { name: 'none', seconds: 0 });
  assert.equal(
    await page.locator('.new-action').evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  );
  await page.getByRole('button', { name: 'فهرست خریدار' }).tap();
  assert.equal((await page.getByRole('listbox', { name: 'خریدار' }).evaluate(motion)).name, 'none');
  await page.getByRole('button', { name: 'فهرست خریدار' }).tap();
  await page.setViewportSize({ width: 393, height: 460 });
  // Place the stock field near the clipped bottom of the scrolling drawer.
  const stock = page.getByRole('button', { name: 'فهرست بار ردیف ۱', exact: true });
  await stock.evaluate((el) => {
    const scroller = el.closest('.drawer-body');
    scroller.scrollTop +=
      el.getBoundingClientRect().bottom - (scroller.getBoundingClientRect().bottom - 5);
  });
  const stockList = page.getByRole('listbox', { name: 'بار ردیف ۱', exact: true });
  await stock.tap();
  const place = await stockList.evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, viewport: visualViewport.height };
  });
  const stockAnchor = await stock.boundingBox();
  assert(
    place.top >= 0 && place.bottom <= place.viewport && place.bottom <= stockAnchor.y,
    JSON.stringify({ place, stockAnchor }),
  );
  await stockList.getByRole('option').first().tap();
  await stockList.waitFor({ state: 'hidden' });
  const confirm = page.getByRole('dialog', { name: 'از این فرم خارج می‌شوید؟' });
  await page.getByRole('button', { name: 'بستن فرم' }).tap();
  await confirm.waitFor();
  assert(
    await confirm.evaluate((el) => el.matches(':modal') && el.contains(document.activeElement)),
  );
  await page.keyboard.press('Escape');
  await confirm.waitFor({ state: 'hidden' });
  await drawer.waitFor();
  await page.getByRole('button', { name: 'بستن فرم' }).tap();
  await confirm.getByRole('button', { name: 'خروج بدون ثبت' }).tap();
  await drawer.waitFor({ state: 'hidden' });
  assert.deepEqual(nativeDialogs, []);
  await page.setViewportSize({ width: 393, height: 820 });
  await go('چک‌ها', 'بانک');
  await page.getByRole('button', { name: /ثبت چک/ }).tap();
  const chequeForm = page.getByRole('dialog', { name: 'ثبت چک', exact: true });
  const due = chequeForm.getByRole('textbox', { name: 'تاریخ سررسید (شمسی)' });
  const launch = chequeForm.getByRole('button', { name: /باز کردن تقویم/ });
  const calendar = page.getByRole('dialog', { name: 'انتخاب تاریخ شمسی' });
  await launch.tap();
  await calendar.waitFor();
  assert(
    await calendar.evaluate(
      (el) => el.matches(':modal') && el.getBoundingClientRect().width <= innerWidth,
    ),
  );
  await calendar.getByRole('button', { name: 'امروز', exact: true }).tap();
  await calendar.waitFor({ state: 'hidden' });
  await page.waitForFunction(() =>
    /^[۰-۹]{4}\/[۰-۹]{2}\/[۰-۹]{2}$/.test(
      document.querySelector('input[aria-label="تاریخ سررسید (شمسی)"]')?.value ?? '',
    ),
  );
  await launch.tap();
  await calendar.getByRole('button', { name: 'پاک کردن تاریخ' }).tap();
  await calendar.waitFor({ state: 'hidden' });
  assert.equal(await due.inputValue(), '');
  await chequeForm.getByRole('button', { name: 'فهرست طرف حساب' }).tap();
  await page.getByRole('option', { name: 'صاحب‌بار نمونهٔ سرو', exact: true }).tap();
  await chequeForm.getByRole('textbox', { name: 'شناسه چک' }).fill('CAL-01');
  await chequeForm.getByRole('textbox', { name: 'مبلغ (تومان)', exact: true }).fill('1200');
  await due.fill('14041230');
  assert.equal(await due.inputValue(), '۱۴۰۴/۱۲/۳۰');
  await chequeForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  assert.match(await chequeForm.getByRole('alert').innerText(), /تاریخ شمسی معتبر/);
  assert.equal(
    await page.evaluate(
      async () => (await (await window.__demoScoped('/api/data/cheques')).json()).length,
    ),
    0,
  );
  await launch.tap();
  await calendar.getByRole('combobox', { name: 'سال شمسی' }).selectOption('1403');
  await calendar.getByRole('combobox', { name: 'ماه شمسی' }).selectOption('12');
  const leap = calendar.getByRole('button', { name: '۳۰ اسفند ۱۴۰۳', exact: true });
  await leap.waitFor();
  await leap.press('ArrowRight');
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '۲۹ اسفند ۱۴۰۳',
  );
  await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(
    () => document.activeElement?.getAttribute('aria-label') === '۳۰ اسفند ۱۴۰۳',
  );
  await page.keyboard.press('Escape');
  await calendar.waitFor({ state: 'hidden' });
  await chequeForm.waitFor();
  await due.fill('١٤٠٣١٢٣٠');
  assert.equal(await due.inputValue(), '۱۴۰۳/۱۲/۳۰');
  await launch.tap();
  const choice = calendar.getByRole('button', { name: '۳۰ اسفند ۱۴۰۳', exact: true });
  await choice.waitFor();
  assert.equal(await choice.locator('..').getAttribute('aria-selected'), 'true');
  await choice.tap();
  await calendar.waitFor({ state: 'hidden' });
  await chequeForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await chequeForm.waitFor({ state: 'hidden' });
  await page.getByRole('row').filter({ hasText: 'CAL-01' }).waitFor();
  const savedDate = await page.evaluate(
    async () =>
      (await (await window.__demoScoped('/api/data/cheques')).json()).find(
        (x) => x.ref === 'CAL-01',
      ).due,
  );
  assert.equal(String(savedDate).slice(0, 10), '2025-03-20');
  await go('سررسید چک‌ها', 'گزارشات حسابداری');
  await page.getByRole('row').filter({ hasText: 'CAL-01' }).waitFor();
  await pickChoice(page.getByLabel('بازه', { exact: true }), 'امروز');
  await page.getByRole('row').filter({ hasText: 'CAL-01' }).waitFor({ state: 'hidden' });
  await pickChoice(page.getByLabel('بازه', { exact: true }), 'سررسید گذشته');
  await page.getByRole('row').filter({ hasText: 'CAL-01' }).waitFor();
  await go('جمع سررسید چک‌ها', 'گزارشات حسابداری');
  await page
    .getByRole('row')
    .filter({ hasText: 'سررسید گذشته' })
    .filter({ hasText: 'دریافتی' })
    .getByText('۱٬۲۰۰', { exact: true })
    .waitFor();
  const tehran = await page.evaluate(
    async () => (await (await window.__demoScoped('/api/data/fiscalStatus')).json())[0].today,
  );
  const example = (day) => {
    const format = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      timeZone: 'Asia/Tehran',
    });
    const parts = Object.fromEntries(
      format
        .formatToParts(new Date(Date.parse(tehran + 'T12:00:00Z') + day * 86400000))
        .map((p) => [p.type, p.value]),
    );
    return parts.year + '/' + parts.month + '/' + parts.day;
  };
  const ownerLink = 'تنظیمات سازنده';
  assert.equal(
    await page.locator('.topbar').getByRole('button', { name: ownerLink, exact: true }).count(),
    0,
  );
  if ((await page.locator('#nav-toggle').getAttribute('aria-expanded')) !== 'true')
    await page.locator('#nav-toggle').tap();
  assert.equal(
    await page
      .locator('m-workspace-menu')
      .getByRole('button', { name: ownerLink, exact: true })
      .count(),
    0,
  );
  await page
    .locator('.nav-owner-tools')
    .getByRole('button', { name: ownerLink, exact: true })
    .tap();
  const fiscalForm = page.getByRole('main');
  await fiscalForm.getByRole('heading', { name: ownerLink, exact: true }).waitFor();
  assert.equal(
    await page.locator('m-workspace-menu').count(),
    0,
    'ordinary chamber menu must not render in the creator console',
  );
  await page.keyboard.press('F2');
  assert.equal(
    await page.locator('.drawer').count(),
    0,
    'operational shortcuts must not open work forms in the creator console',
  );
  const adminMenu = fiscalForm.getByRole('navigation', { name: 'منوی تنظیمات سازنده' });
  await adminMenu.getByRole('button', { name: 'سال‌های مالی', exact: true }).waitFor();
  assert.deepEqual(
    await adminMenu
      .getByRole('button')
      .evaluateAll((nodes) => nodes.map((el) => el.getAttribute('aria-label'))),
    ['حجره‌ها', 'کاربران', 'اعضا و دسترسی‌ها', 'سال‌های مالی', 'تاریخچهٔ انتشار'],
  );
  assert.equal(await fiscalForm.getByLabel('نام کاربری عضو').count(), 0);
  assert.equal(await fiscalForm.getByLabel('عنوان سال مالی').count(), 0);
  await adminMenu.getByRole('button', { name: 'سال‌های مالی', exact: true }).tap();
  await adminMenu.locator('button[aria-label="سال‌های مالی"][aria-current="page"]').waitFor();
  assert.equal(await fiscalForm.getByLabel('نام حجرهٔ جدید', { exact: true }).count(), 0);
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    'creator menu fits narrow screens',
  );

  await fiscalForm.getByRole('textbox', { name: 'عنوان سال مالی' }).fill('سال محیط آزمون');
  await fiscalForm.getByRole('textbox', { name: 'تاریخ شروع (شمسی)' }).fill(example(-30));
  await fiscalForm.getByRole('textbox', { name: 'تاریخ پایان (شمسی)' }).fill(example(30));
  await fiscalForm.getByRole('button', { name: 'تعریف سال مالی', exact: true }).tap();
  await fiscalForm
    .getByRole('list', { name: 'فهرست سال‌های مالی' })
    .getByText('سال محیط آزمون', { exact: true })
    .waitFor();
  await page.getByRole('button', { name: 'بازگشت به فضای کار', exact: true }).tap();
  await go('سال مالی', 'تعاریف');
  const fiscalRow = page.getByRole('row').filter({ hasText: 'سال محیط آزمون' });
  await fiscalRow.getByRole('button', { name: /مشاهده/ }).tap();
  const fiscalDetail = page.getByRole('dialog', { name: 'پروندهٔ سال مالی' });
  await fiscalDetail.getByText('گردش سندهای این سال', { exact: false }).waitFor();
  await fiscalDetail.getByRole('button', { name: 'بستن فرم' }).tap();
  await fiscalDetail.waitFor({ state: 'hidden' });
  await go('گردش طرف‌حساب', 'گزارشات حسابداری');
  await page
    .getByRole('row')
    .filter({ hasText: 'خریدار نمونهٔ بهار' })
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  const statementForm = page.getByRole('dialog', { name: 'فیلتر گردش طرف‌حساب' });
  await statementForm.getByRole('textbox', { name: 'از تاریخ (شمسی)' }).fill(example(0));
  await statementForm.getByRole('textbox', { name: 'تا تاریخ (شمسی)' }).fill(example(0));
  await statementForm.getByRole('button', { name: /نمایش گزارش/ }).tap();
  const statement = page.getByRole('dialog', { name: 'گردش طرف‌حساب', exact: true });
  await statement.getByRole('table', { name: 'مانده ابتدا و پایان' }).waitFor();
  await statement.getByRole('table', { name: 'ریز گردش' }).waitFor();
  await statement.getByRole('button', { name: 'چاپ سند A4', exact: true }).waitFor();
  await checkPdf(page, 'A4', 'Midaan-Sample-Party-Statement-A4.pdf');
  const copiedRows = await statement
    .getByRole('table', { name: 'ریز گردش' })
    .locator('tbody')
    .evaluate((tbody) => {
      const first = tbody.rows[0];
      if (!first) return 0;
      for (let i = 0; i < 48; i++) {
        const tr = first.cloneNode(true);
        tr.setAttribute('data-test-page', '1');
        tbody.append(tr);
      }
      return tbody.querySelectorAll('[data-test-page]').length;
    });
  assert.equal(copiedRows, 48);
  await checkPdf(page, 'A4', null, true);
  await statement
    .locator('[data-test-page]')
    .evaluateAll((rows) => rows.forEach((row) => row.remove()));

  const statementData = await page.evaluate(async (day) => {
    const party = (await (await window.__demoScoped('/api/data/parties')).json()).find(
      (p) => p.name === 'خریدار نمونهٔ بهار',
    );
    return (
      await window.__demoScoped(
        '/api/party-statement/' + party.id + '?from=' + day + '&through=' + day,
      )
    ).json();
  }, tehran);
  assert.equal(statementData.from_day, tehran);
  assert(statementData.entries.length > 0);
  assert(statementData.entries.every((row) => row.work_date === tehran));
  await statement.getByRole('button', { name: 'بستن فرم' }).tap();
  await statement.waitFor({ state: 'hidden' });
  await go('مقایسهٔ دفتر بانک', 'بانک');
  await page.getByRole('button', { name: /مقایسهٔ جدید/ }).tap();
  const bankForm = page.getByRole('dialog', { name: 'مقایسهٔ دفتر و صورت‌حساب بانک', exact: true });
  await bankForm.getByRole('textbox', { name: 'از تاریخ (شمسی)' }).fill(example(0));
  await bankForm.getByRole('textbox', { name: 'تا تاریخ (شمسی)' }).fill(example(0));
  for (const field of [
    /ماندهٔ ابتدای صورت‌حساب/,
    /جمع واریزهای صورت‌حساب/,
    /جمع برداشت‌های صورت‌حساب/,
    /ماندهٔ پایان صورت‌حساب/,
  ]) {
    await bankForm.getByRole('textbox', { name: field }).fill('۰');
  }
  await bankForm.getByRole('button', { name: /مقایسهٔ جمع‌ها/ }).tap();
  const bankView = page.getByRole('dialog', { name: 'نتیجهٔ مقایسهٔ بانک', exact: true });
  await bankView.getByRole('table', { name: 'مقایسهٔ جمع دفتر بانک' }).waitFor();
  await checkPdf(page, 'A4', null);
  await bankView.getByText('بین دفتر و جمع صورت‌حساب اختلاف هست', { exact: true }).waitFor();
  await bankView.getByRole('button', { name: 'بستن فرم' }).tap();
  await bankView.waitFor({ state: 'hidden' });
  await go('قراردادهای شراکت', 'تعاریف');
  await page.getByRole('button', { name: /نسخهٔ جدید/ }).tap();
  const termsForm = page.getByRole('dialog', { name: 'ثبت نسخهٔ قرارداد شراکت', exact: true });
  await termsForm.getByRole('textbox', { name: 'کد قرارداد (انگلیسی)' }).fill('PART-DEMO');
  await termsForm.getByRole('textbox', { name: 'عنوان قرارداد' }).fill('شراکت نمونهٔ بازار');
  await termsForm.getByRole('textbox', { name: 'تاریخ اثر (شمسی)' }).fill(example(0));
  await termsForm.getByRole('textbox', { name: 'شرح یا مرجع توافق' }).fill('آزمون بدون ثبت مالی');
  for (const [i, name] of ['خریدار نمونهٔ بهار', 'صاحب‌بار نمونهٔ سرو'].entries()) {
    const row = termsForm.getByRole('region', {
      name: 'شریک ' + (i + 1).toLocaleString('fa-IR'),
      exact: true,
    });
    await row.getByRole('button', { name: 'فهرست شریک', exact: true }).tap();
    await page.getByRole('option', { name, exact: true }).tap();
    await row.getByLabel('درصد سهم').fill(i === 0 ? '۴۰' : '۶۰');
  }
  await termsForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('row')
    .filter({ hasText: 'PART-DEMO' })
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  const termsView = page.getByRole('dialog', { name: 'نسخهٔ قرارداد شراکت' });
  await termsView.getByRole('cell', { name: '۶۰٪', exact: true }).waitFor();
  await termsView.getByRole('button', { name: 'بستن فرم' }).tap();
  await termsView.waitFor({ state: 'hidden' });
  await page.evaluate(async () => {
    const parties = await (await window.__demoScoped('/api/data/parties')).json();
    const products = await (await window.__demoScoped('/api/data/products')).json();
    const owner = parties.find((x) => x.name === 'صاحب‌بار نمونهٔ سرو'),
      product = products.find((x) => x.name === 'سیب قرمز');
    const r = await window.__demoScoped('/api/op/lot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        kind: 'partnership',
        warehouse: 0,
        product: product.id,
        owner: owner.id,
        grams: 7000,
        lotRef: 'PARTNERSHIP-UI',
      }),
    });
    if (!r.ok) throw Error(await r.text());
  });
  await go('قرارداد بارهای شراکتی', 'تعاریف');
  await page
    .getByRole('row')
    .filter({ hasText: 'سیب قرمز' })
    .filter({ hasText: 'صاحب‌بار نمونهٔ سرو' })
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  const unassigned = page.getByRole('dialog', { name: 'قرارداد بار شراکتی', exact: true });
  await unassigned.getByText('برای این بار قراردادی ثبت نشده است.', { exact: true }).waitFor();
  await unassigned.getByRole('button', { name: 'انتساب قرارداد', exact: true }).tap();
  const assign = page.getByRole('dialog', { name: 'انتساب قرارداد به بار شراکتی', exact: true });
  await assign.getByRole('button', { name: 'فهرست نسخهٔ معتبر قرارداد', exact: true }).tap();
  await page.getByRole('option', { name: /PART-DEMO/ }).tap();
  await assign.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await unassigned
    .getByRole('table', { name: 'سهم‌های قرارداد بار' })
    .getByRole('cell', { name: '۶۰٪', exact: true })
    .waitFor();
  await unassigned.getByRole('button', { name: 'بستن فرم', exact: true }).tap();

  await menuToggle.tap();
  const browserShipment = await page.evaluate(async () => {
    const lots = await (await window.__demoScoped('/api/data/lots')).json();
    const parties = await (await window.__demoScoped('/api/data/parties')).json();
    const l = lots.find((x) => x.kind === 'consignment' && Number(x.remaining_g) > 10_000);
    const partner = parties.find((x) => x.name === 'خریدار نمونهٔ بهار');
    const r = await window.__demoScoped('/api/op/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ lot: l.id, partner: partner.id, kind: 'consignment', grams: 10000 }),
    });
    if (!r.ok) throw Error(await r.text());
    return (await r.json()).id;
  });
  if ((await menuToggle.getAttribute('aria-expanded')) !== 'true') await menuToggle.tap();
  await (
    await expand('باربارکن')
  )
    .getByRole('link', { name: 'ثبت نتیجهٔ ارسال', exact: true })
    .tap();
  const shipForm = page.getByRole('dialog', { name: 'ثبت نتیجهٔ ارسال', exact: true });
  const report = async (returned, projected) => {
    await shipForm.getByRole('button', { name: 'فهرست ارسال باز' }).tap();
    await page
      .getByRole('option', {
        name: new RegExp('قلم ' + Number(browserShipment).toLocaleString('fa-IR') + ' ·'),
      })
      .tap();
    await shipForm.getByRole('textbox', { name: 'وزن فروش اعلامی (کیلوگرم)' }).fill('۴');
    if (returned) await shipForm.getByRole('textbox', { name: 'وزن برگشتی (کیلوگرم)' }).fill('۲');
    await shipForm.getByRole('textbox', { name: /مبلغ فروش/ }).fill('۴۰۰٬۰۰۰');
    await shipForm.getByRole('textbox', { name: /کسورات/ }).fill('۲۰٬۰۰۰');
    await shipForm.getByText('۳۸۰٬۰۰۰ تومان', { exact: true }).waitFor();
    await shipForm.locator('p[role=status]').filter({ hasText: projected }).waitFor();
    await shipForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
    await shipForm.waitFor({ state: 'hidden' });
  };
  await report(false, /ماندهٔ بعد از ثبت: ۶ کیلوگرم/);
  await page.getByRole('button', { name: 'نتیجه ارسال', exact: true }).tap();
  await report(true, /مانده صفر و ارسال بسته می‌شود/);
  await go('سوابق نتیجهٔ ارسال', 'باربارکن');
  await page.getByRole('cell', { name: '۶', exact: true }).waitFor();
  const shipmentOrigins = await page.evaluate(async () => {
    const parties = await (await window.__demoScoped('/api/data/parties')).json();
    const products = await (await window.__demoScoped('/api/data/products')).json();
    const owner = parties.find((x) => x.name === 'صاحب‌بار نمونهٔ سرو');
    const results = [];
    for (const [i, name] of ['سیب قرمز', 'پرتقال', 'سیب قرمز'].entries()) {
      const product = products.find((x) => x.name === name);
      const res = await window.__demoScoped('/api/op/lot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify({
          kind: 'consignment',
          warehouse: 0,
          product: product.id,
          owner: owner.id,
          grams: 6000,
          lotRef: 'SHIP-UI-' + i,
        }),
      });
      if (!res.ok) throw Error(await res.text());
      results.push((await res.json()).id);
    }
    return results;
  });
  if ((await menuToggle.getAttribute('aria-expanded')) !== 'true') await menuToggle.tap();
  await (
    await expand('باربارکن')
  )
    .getByRole('link', { name: 'فهرست بارهای ارسالی', exact: true })
    .tap();
  await page.getByRole('heading', { name: 'باربارکن', exact: true }).waitFor();
  await page.locator('.new-action').filter({ hasText: 'ارسال بار' }).tap();
  const sendForm = page.getByRole('dialog', { name: 'ارسال بار به بارکن' });
  await sendForm.getByRole('button', { name: 'فهرست بارکن / شریک' }).tap();
  await page.getByRole('option', { name: 'خریدار نمونهٔ بهار', exact: true }).tap();
  await sendForm.getByRole('textbox', { name: 'پلاک خودرو' }).fill('آزمایش ۱۹');
  const fillShipLine = async (i, origin, weight) => {
    const local = (Number(i) + 1).toLocaleString('fa-IR');
    await sendForm.getByRole('button', { name: 'فهرست بار مبدأ قلم ' + local, exact: true }).tap();
    await page
      .getByRole('option', {
        name: new RegExp('بار ' + Number(origin).toLocaleString('fa-IR') + ' ·'),
      })
      .tap();
    await sendForm
      .getByRole('textbox', { name: 'وزن ارسال قلم ' + local, exact: true })
      .fill(weight);
  };
  await fillShipLine(0, shipmentOrigins[0], '۲');
  await sendForm.getByRole('button', { name: /افزودن قلم/ }).tap();
  await fillShipLine(1, shipmentOrigins[1], '۳');
  await sendForm.locator('.live-total').getByText('۵ کیلوگرم', { exact: true }).waitFor();
  await sendForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('status')
    .filter({ hasText: /۲ قلم برای ارسال/ })
    .waitFor();
  const shipmentRows = async () =>
    page.evaluate(async (ids) => {
      const all = await (await window.__demoScoped('/api/data/shipments')).json();
      return all.filter((r) => ids.includes(String(r.lot_id)));
    }, shipmentOrigins.map(String));
  const initialGroup = await shipmentRows();
  assert.equal(initialGroup.length, 2);
  assert.equal(new Set(initialGroup.map((r) => r.group_no)).size, 1);
  const groupEntry = page
    .getByRole('row')
    .filter({
      has: page.getByRole('cell', {
        name: Number(initialGroup[0].group_no).toLocaleString('fa-IR'),
        exact: true,
      }),
    })
    .getByRole('button', { name: 'افزودن قلم به ارسال', exact: true });
  await groupEntry.tap();
  assert.equal(await sendForm.getByRole('button', { name: 'فهرست بارکن / شریک' }).count(), 0);
  await fillShipLine(0, shipmentOrigins[2], '۱');
  await sendForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('status')
    .filter({ hasText: /۱ قلم برای ارسال/ })
    .waitFor();
  const extendedGroup = await shipmentRows();
  assert.equal(extendedGroup.length, 3);
  assert(
    extendedGroup.every(
      (r) => r.group_no === initialGroup[0].group_no && r.vehicle_plate === 'آزمایش ۱۹',
    ),
  );
  await page.locator('.new-action').filter({ hasText: 'ارسال بار' }).tap();
  await sendForm.getByRole('button', { name: 'فهرست بارکن / شریک' }).tap();
  await page.getByRole('option', { name: 'خریدار نمونهٔ بهار', exact: true }).tap();
  await sendForm.getByRole('button', { name: 'فهرست مبدأ ارسال' }).tap();
  await page.getByRole('option', { name: 'خرید مستقیم', exact: true }).tap();
  const purchase = sendForm.getByRole('region', { name: 'قلم خرید ۱', exact: true });
  await purchase.getByRole('button', { name: 'فهرست کالای قلم خرید ۱' }).tap();
  await page
    .getByRole('option', { name: /سیب قرمز/ })
    .first()
    .tap();
  await purchase.getByRole('button', { name: 'فهرست فروشندهٔ قلم خرید ۱' }).tap();
  await page.getByRole('option', { name: 'صاحب‌بار نمونهٔ سرو', exact: true }).tap();
  await purchase.getByRole('textbox', { name: 'وزن خرید (کیلوگرم)', exact: true }).fill('۲');
  await purchase.getByRole('textbox', { name: 'نرخ خرید (تومان)', exact: true }).fill('۱٬۰۰۰');
  const purchaseTotals = sendForm.locator('[aria-label="جمع خرید مستقیم"]');
  await purchaseTotals.getByText('۲٬۰۰۰ تومان', { exact: true }).first().waitFor();
  await pickChoice(purchase.getByRole('combobox', { name: 'روش خرید', exact: true }), 'نقدی');
  await purchaseTotals
    .getByText('نقدی', { exact: true })
    .locator('..')
    .getByText('۲٬۰۰۰ تومان', { exact: true })
    .waitFor();
  await pickChoice(purchase.getByRole('combobox', { name: 'روش خرید', exact: true }), 'نسیه');
  await sendForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page.getByRole('cell', { name: 'خرید مستقیم', exact: true }).waitFor();
  const directShipment = await page.evaluate(async () =>
    (await (await window.__demoScoped('/api/data/shipments')).json()).find(
      (r) => r.direct_purchase,
    ),
  );
  await page.getByRole('button', { name: 'نتیجه ارسال', exact: true }).tap();
  await shipForm.getByRole('button', { name: 'فهرست ارسال باز' }).tap();
  await page
    .getByRole('option', {
      name: new RegExp('قلم ' + Number(directShipment.id).toLocaleString('fa-IR') + ' ·'),
    })
    .tap();
  await shipForm.getByRole('textbox', { name: 'وزن فروش اعلامی (کیلوگرم)' }).fill('۱');
  await shipForm.getByRole('textbox', { name: 'وزن برگشتی (کیلوگرم)' }).fill('۱');
  await shipForm.getByRole('textbox', { name: /مبلغ فروش/ }).fill('۴٬۰۰۰');
  await shipForm.getByRole('textbox', { name: /کسورات/ }).fill('۵۰۰');
  await shipForm.getByText('۲٬۵۰۰ تومان', { exact: true }).waitFor();
  await shipForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await shipForm.waitFor({ state: 'hidden' });
  const conLot = await page.evaluate(async () => {
    const parties = await (await window.__demoScoped('/api/data/parties')).json();
    const products = await (await window.__demoScoped('/api/data/products')).json();
    const owner = parties.find((x) => x.name === 'صاحب‌بار نمونهٔ سرو'),
      product = products.find((x) => x.name === 'سیب قرمز');
    const r = await window.__demoScoped('/api/op/lot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        kind: 'consignment',
        warehouse: 0,
        product: product.id,
        owner: owner.id,
        grams: 12000,
        lotRef: 'CASE-FLOW-17',
      }),
    });
    if (!r.ok) throw Error(await r.text());
    return (await r.json()).id;
  });
  await go('بار حق‌العمل‌کاری', 'حق‌العمل‌کاری');
  await page
    .getByRole('row')
    .filter({ hasText: 'CASE-FLOW-17' })
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  const workbench = page.getByRole('dialog', { name: 'پروندهٔ بار حق‌العمل‌کاری', exact: true });
  const sell = async (cash, weight, name) => {
    await workbench
      .getByRole('button', { name: cash ? 'فروش نقدی بدون نام' : 'فروش به شخص', exact: true })
      .tap();
    const sellForm = page.getByRole('dialog', { name: 'فروش همین بار', exact: true });
    if (name) {
      await sellForm.getByRole('button', { name: 'فهرست خریدار', exact: true }).tap();
      await page.getByRole('option', { name, exact: true }).tap();
    } else
      assert.equal(
        await sellForm.getByRole('button', { name: 'فهرست خریدار', exact: true }).count(),
        0,
      );
    await sellForm.getByRole('textbox', { name: 'وزن ردیف ۱' }).fill(weight);
    await sellForm.getByRole('textbox', { name: 'نرخ ردیف ۱' }).fill('۱۰۰٬۰۰۰');
    await sellForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
    const receipt = page.getByRole('dialog', { name: 'فاکتور فروش', exact: true });
    await receipt.getByText('خریدار: ' + (name ?? 'نقدی بدون نام'), { exact: true }).waitFor();
    await receipt.getByRole('button', { name: 'بازگشت به پروندهٔ بار' }).tap();
  };
  await sell(true, '۳', null);
  await sell(false, '۴', 'خریدار نمونهٔ بهار');
  await sell(false, '۳', 'خریدار آزمایشی مرورگر');
  const history = workbench.getByRole('table', { name: 'فروش‌های همین بار' });
  await history.getByRole('cell', { name: 'نقدی بدون نام', exact: true }).waitFor();
  assert.equal(await history.getByRole('cell', { name: 'نسیه', exact: true }).count(), 2);
  await workbench.getByRole('button', { name: 'صافی همین بار', exact: true }).tap();
  const lotSettle = page.getByRole('dialog', { name: 'صافی همین بار', exact: true });
  await lotSettle
    .getByRole('status')
    .filter({ hasText: /درصد کارمزد را مشخص کنید/ })
    .waitFor();
  const lotRate = lotSettle.getByRole('textbox', { name: 'درصد کارمزد', exact: true });
  const lotCharge = lotSettle.getByRole('textbox', { name: 'کسورات (تومان)', exact: true });
  const lotTotals = lotSettle.locator('[aria-label="جمع پیش‌نمایش صافی"]');
  const lotNet = lotTotals.getByText('خالص صافی', { exact: true }).locator('..').locator('b');
  await lotRate.fill('۷٫۵');
  await lotNet.filter({ hasText: '۹۲۵٬۰۰۰ تومان' }).waitFor();
  await lotCharge.fill('۱٬۵۰۰');
  await lotNet.filter({ hasText: '۹۲۳٬۵۰۰ تومان' }).waitFor();
  await lotSettle.locator('.settlement-preview summary').tap();
  assert.equal(await lotSettle.getByRole('checkbox', { name: /انتخاب قلم/ }).count(), 3);
  // Post a real return through the demo database, as if a second operator changed a sale.
  const returned = await page.evaluate(async (lot) => {
    const scope = await (await window.__demoScoped('/api/consignment-lot/' + lot)).json();
    const sale = scope.sales.find((row) => row.buyer === 'خریدار نمونهٔ بهار');
    const inv = await (await window.__demoScoped('/api/invoice/' + sale.invoice_id)).json();
    const line = inv.lines[0].id;
    const response = await window.__demoScoped('/api/op/return', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ line, grams: 1000 }),
    });
    return { status: response.status, data: await response.json() };
  }, conLot);
  assert.equal(returned.status, 201, JSON.stringify(returned));
  await lotSettle.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await lotSettle
    .getByRole('alert')
    .filter({ hasText: /اقلام یا مبلغ صافی تغییر کرده است/ })
    .waitFor();
  assert(await lotSettle.getByRole('button', { name: /ثبت قطعی/ }).isDisabled());
  const beforeReload = await page.evaluate(
    async (lot) => (await window.__demoScoped('/api/consignment-lot/' + lot)).json(),
    conLot,
  );
  assert(beforeReload.sales.every((row) => !row.settlement_id));
  await lotSettle.getByRole('button', { name: 'بازخوانی فروش‌ها', exact: true }).tap();
  await lotNet.filter({ hasText: '۸۳۱٬۰۰۰ تومان' }).waitFor();
  assert.equal(await lotRate.inputValue(), '۷٫۵');
  assert.equal(await lotCharge.inputValue(), '۱٬۵۰۰');
  await lotSettle.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const settlementReceipt = page.getByRole('dialog', { name: 'برگهٔ صافی', exact: true });
  await settlementReceipt.getByText(/کارمزد ۷٫۵٪/).waitFor();
  await settlementReceipt.getByRole('button', { name: 'چاپ سند A5', exact: true }).waitFor();
  await checkPdf(page, 'A5', null);
  assert.equal(
    await settlementReceipt
      .getByRole('table', { name: 'اقلام صافی قطعی' })
      .getByRole('row')
      .count(),
    4,
  );
  await settlementReceipt.getByRole('button', { name: 'بستن فرم' }).tap();
  await settlementReceipt.waitFor({ state: 'hidden' });
  const scopedLook = await page.evaluate(
    async (lotId) => (await window.__demoScoped('/api/consignment-lot/' + lotId)).json(),
    conLot,
  );
  assert.equal(String(scopedLook.remaining_g), '3000');
  assert(scopedLook.sales.every((row) => row.settlement_id));
  await page
    .getByRole('row')
    .filter({ hasText: 'CASE-FLOW-17' })
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  await workbench.getByRole('button', { name: 'جدول فروش چندخریدار', exact: true }).tap();
  const bulkSheet = page.getByRole('dialog', { name: 'جدول فروش چندخریدار', exact: true });
  await bulkSheet.getByRole('button', { name: /افزودن فروش/ }).tap();
  const rows = ['۱', '۲', '۳'].map((n) =>
    bulkSheet.getByRole('region', { name: 'ردیف فروش ' + n, exact: true }),
  );
  const names = [null, 'خریدار نمونهٔ بهار', 'خریدار آزمایشی مرورگر'];
  for (const [i, row] of rows.entries()) {
    if (names[i]) {
      await pickChoice(row.getByRole('combobox', { name: 'نوع فروش', exact: true }), 'فروش به شخص');
      await row.getByRole('button', { name: 'فهرست خریدار', exact: true }).tap();
      await page.getByRole('option', { name: names[i], exact: true }).tap();
    }
    await row.getByLabel('وزن (کیلوگرم)').fill('۰٫۵');
    await row.getByLabel(/نرخ/).fill('۱۰۰٬۰۰۰');
  }
  await rows[2].getByLabel(/دریافت نقدی/).fill('۲۰٬۰۰۰');
  await rows[2].getByLabel(/کارت یا حواله/).fill('۱۰٬۰۰۰');
  const totals = bulkSheet.locator('[aria-label="جمع فروش‌های جدول"]');
  await totals.getByText(/جمع.*۱۵۰٬۰۰۰/).waitFor();
  await totals.getByText(/نسیه.*۷۰٬۰۰۰/).waitFor();
  assert(
    await bulkSheet.locator('.drawer-body').evaluate((el) => el.scrollWidth <= el.clientWidth),
  );
  await bulkSheet.getByRole('button', { name: /ثبت قطعی همهٔ فروش‌ها/ }).tap();
  await workbench
    .getByRole('status')
    .filter({ hasText: /۳ فاکتور در نوبت/ })
    .waitFor();
  assert.equal(
    await workbench.getByRole('table', { name: 'فروش‌های همین بار' }).getByRole('row').count(),
    7,
  );
  const batchLook = await page.evaluate(
    async (lotId) => (await window.__demoScoped('/api/consignment-lot/' + lotId)).json(),
    conLot,
  );
  assert.equal(String(batchLook.remaining_g), '1500');
  assert.equal(new Set(batchLook.sales.slice(0, 3).map((row) => row.consignment_batch_id)).size, 1);
  assert(batchLook.sales.slice(0, 3).every((row) => row.consignment_batch_id));
  await workbench.getByRole('button', { name: 'بستن فرم' }).tap();
  await workbench.waitFor({ state: 'hidden' });
  await go('پرونده‌های چندکالایی', 'حق‌العمل‌کاری');
  await page.getByRole('button', { name: /بارنامهٔ حق‌العمل‌کاری جدید/ }).tap();
  const transport = page.getByRole('dialog', { name: 'ثبت بارنامهٔ حق‌العمل‌کاری', exact: true });
  await transport
    .getByRole('textbox', { name: 'شماره بارنامه', exact: true })
    .fill('CASE-MULTI-17');
  await transport.getByRole('button', { name: 'فهرست صاحب‌بار / فروشنده', exact: true }).tap();
  await page.getByRole('option', { name: 'صاحب‌بار نمونهٔ سرو', exact: true }).tap();
  await transport.getByRole('textbox', { name: 'پلاک خودرو', exact: true }).fill('آزمایش ۲۱');
  await transport
    .getByRole('textbox', { name: 'وزن کامیون پر (کیلوگرم)', exact: true })
    .fill('۷٬۰۰۰');
  await transport
    .getByRole('textbox', { name: 'وزن کامیون خالی (کیلوگرم)', exact: true })
    .fill('۶٬۹۰۰');
  await transport.getByRole('textbox', { name: /کرایهٔ اعلامی/ }).fill('۱۰۰');
  await transport.getByRole('button', { name: /افزودن قلم/ }).tap();
  for (const [i, [name, weight]] of [
    ['سیب قرمز', '۶'],
    ['پرتقال', '۴'],
  ].entries()) {
    const line = transport.getByRole('region', { name: 'قلم ' + (i + 1), exact: true });
    await line.getByRole('button', { name: /فهرست کالای قلم/ }).tap();
    await page.getByRole('option', { name: new RegExp(name) }).tap();
    await line.getByRole('textbox', { name: 'وزن خالص (کیلو)', exact: true }).fill(weight);
    assert.equal(await line.getByRole('combobox', { name: 'نوع بار', exact: true }).count(), 0);
  }
  await transport.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const multiCase = page.getByRole('dialog', {
    name: 'پروندهٔ چندکالایی حق‌العمل‌کاری',
    exact: true,
  });
  await multiCase.getByText(/اختلاف وزن خودرو: ۱۰۰ کیلوگرم/).waitFor();
  await multiCase
    .locator('[aria-label="وضعیت صافی فروش‌ها"]')
    .filter({ hasText: /اقلام در انتظار صافی: ۰/ })
    .waitFor();
  await multiCase.getByRole('button', { name: 'جدول فروش چندخریدار', exact: true }).tap();
  const multiGrid = page.getByRole('dialog', { name: 'جدول فروش چندخریدار', exact: true });
  for (const [i, name] of ['سیب قرمز', 'پرتقال'].entries()) {
    const row = multiGrid.getByRole('region', {
      name: 'ردیف فروش ' + (i + 1).toLocaleString('fa-IR'),
      exact: true,
    });
    await row.getByRole('button', { name: 'فهرست کالا', exact: true }).tap();
    await page.getByRole('option', { name: new RegExp(name) }).tap();
    await row.getByLabel('وزن (کیلوگرم)').fill('۱');
    await row.getByLabel(/نرخ/).fill('۱۰۰٬۰۰۰');
  }
  await multiGrid.getByRole('button', { name: /ثبت قطعی همهٔ فروش‌ها/ }).tap();
  await multiCase
    .getByRole('status')
    .filter({ hasText: /۲ فاکتور/ })
    .waitFor();
  await multiCase
    .locator('[aria-label="وضعیت صافی فروش‌ها"]')
    .filter({ hasText: /اقلام در انتظار صافی: ۲/ })
    .waitFor();
  const stockTable = multiCase.getByRole('table', { name: 'موجودی کالاهای پرونده' });
  await stockTable
    .getByRole('row')
    .filter({ hasText: 'سیب قرمز' })
    .getByRole('cell', { name: '۵', exact: true })
    .waitFor();
  await stockTable
    .getByRole('row')
    .filter({ hasText: 'پرتقال' })
    .getByRole('cell', { name: '۳', exact: true })
    .waitFor();
  await multiCase.getByRole('button', { name: 'صافی همین پرونده' }).tap();
  const multiClose = page.getByRole('dialog', { name: 'صافی همین پرونده', exact: true });
  await multiClose.getByRole('textbox', { name: 'درصد کارمزد' }).fill('۸');
  await multiClose.locator('.settlement-preview summary').tap();
  await multiClose.getByText('کارمزد · ۸٪', { exact: true }).waitFor();
  assert.equal(await multiClose.getByRole('checkbox', { name: /انتخاب قلم/ }).count(), 2);
  await multiClose.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('dialog', { name: 'برگهٔ صافی', exact: true })
    .getByText(/پرونده/)
    .waitFor();
  await page.getByRole('button', { name: 'بستن فرم', exact: true }).tap();
  await go('صافی‌های حق‌العمل‌کاری', 'حق‌العمل‌کاری');
  const picksForPrint = page.getByRole('checkbox', { name: /انتخاب صافی/ });
  assert((await picksForPrint.count()) >= 2);
  const selectedNames = await Promise.all([
    picksForPrint.nth(0).getAttribute('aria-label'),
    picksForPrint.nth(1).getAttribute('aria-label'),
  ]);
  await picksForPrint.nth(0).check();
  await picksForPrint.nth(1).check();
  await page.getByRole('button', { name: /پیش‌نمایش چاپ صافی‌ها/ }).tap();
  const printing = page.getByRole('dialog', { name: 'پیش‌نمایش چاپ صافی‌ها', exact: true });
  await printing.waitFor();
  assert.equal(await printing.locator('.settlement-output-sheet').count(), 2);
  assert.equal(await printing.getByRole('button', { name: 'تأیید ذخیرهٔ PDF' }).count(), 0);
  assert.equal(
    await checkPdf(page, 'A5', 'Hojrehban-Consignment-Batch-A5.pdf', true),
    2,
    'Each compact statement starts on its own A5 page',
  );
  assert.equal(
    await printing.getByRole('button', { name: 'تأیید ذخیرهٔ PDF' }).count(),
    0,
    'PDF rendering itself must not log an output',
  );
  await page.evaluate(() => {
    window.print = () => {
      window.__testPrintCalls = (window.__testPrintCalls || 0) + 1;
    };
  });
  await printing.getByRole('button', { name: 'چاپ سند A5', exact: true }).tap();
  await page.waitForFunction(() => window.__testPrintCalls === 1);
  await printing.getByRole('button', { name: 'بستن فرم' }).tap();
  assert.equal(
    await page.locator('.settlement-output-label').filter({ hasText: 'فایل PDF' }).count(),
    0,
    'Cancelling must not log a successful print',
  );
  for (const name of selectedNames) await page.getByRole('checkbox', { name, exact: true }).check();
  await page.getByRole('button', { name: /پیش‌نمایش چاپ صافی‌ها/ }).tap();
  await printing.getByRole('button', { name: 'چاپ سند A5', exact: true }).tap();
  await printing.getByRole('button', { name: 'تأیید ذخیرهٔ PDF' }).tap();
  await printing.getByRole('status').filter({ hasText: 'خروجی ۲ صافی در سابقه ثبت شد.' }).waitFor();
  await printing.getByRole('button', { name: 'بستن فرم' }).tap();
  assert.equal(
    await page.locator('.settlement-output-label').filter({ hasText: 'فایل PDF' }).count(),
    2,
  );

  await page
    .getByRole('row')
    .filter({ hasText: 'صاحب‌بار نمونهٔ سرو' })
    .first()
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  await page.getByRole('dialog', { name: 'برگهٔ صافی', exact: true }).waitFor();
  await page.getByRole('button', { name: 'بستن فرم', exact: true }).tap();

  await go('حساب‌های بانکی', 'بانک');
  await page.getByRole('button', { name: /حساب جدید/ }).tap();
  const createBank = page.getByRole('dialog', { name: 'تعریف حساب بانکی', exact: true });
  await createBank.getByRole('textbox', { name: 'کد حساب (انگلیسی)' }).fill('BANK-UI');
  await createBank.getByRole('textbox', { name: 'عنوان حساب' }).fill('حساب نمونهٔ مرورگر');
  await createBank.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page.getByRole('row').filter({ hasText: 'حساب نمونهٔ مرورگر' }).waitFor();
  await go('دسته‌چک‌ها', 'تعاریف');
  await page.getByRole('button', { name: /دسته‌چک جدید/ }).tap();
  const bookSheet = page.getByRole('dialog', { name: 'تعریف دسته‌چک', exact: true });
  await bookSheet.getByRole('button', { name: 'فهرست حساب بانکی', exact: true }).tap();
  await page.getByRole('option', { name: 'حساب نمونهٔ مرورگر', exact: true }).tap();
  await bookSheet.getByRole('textbox', { name: 'کد دسته‌چک', exact: true }).fill('UI-BOOK');
  await bookSheet
    .getByRole('textbox', { name: 'عنوان دسته‌چک', exact: true })
    .fill('دسته‌چک مرورگری');
  await bookSheet.getByRole('textbox', { name: 'اولین شمارهٔ برگ' }).fill('۵۰۱');
  await bookSheet.getByRole('textbox', { name: 'آخرین شمارهٔ برگ' }).fill('۵۱۰');
  await bookSheet.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('row')
    .filter({ hasText: 'دسته‌چک مرورگری' })
    .getByText('۵۰۱', { exact: true })
    .waitFor();
  if ((await menuToggle.getAttribute('aria-expanded')) !== 'true') await menuToggle.tap();
  await (await expand('بانک')).getByRole('link', { name: 'ثبت چک', exact: true }).tap();
  const chequeFromBook = page.getByRole('dialog', { name: 'ثبت چک', exact: true });
  await chequeFromBook.getByRole('button', { name: 'فهرست نوع چک' }).tap();
  await page.getByRole('option', { name: 'پرداختی', exact: true }).tap();
  await chequeFromBook.getByRole('button', { name: 'فهرست دسته‌چک (اختیاری)', exact: true }).tap();
  await page.getByRole('option', { name: /دسته‌چک مرورگری/ }).tap();
  await chequeFromBook.getByRole('textbox', { name: 'شمارهٔ برگ', exact: true }).waitFor();
  assert.equal(
    await chequeFromBook.getByRole('textbox', { name: 'نام بانک', exact: true }).count(),
    0,
  );
  await chequeFromBook.getByRole('button', { name: 'بستن فرم' }).tap();
  await page.getByRole('button', { name: 'خروج بدون ثبت' }).tap();

  await go('مقایسهٔ دفتر بانک', 'بانک');
  await page.getByRole('button', { name: /مقایسهٔ جدید/ }).tap();
  const bankScoped = page.getByRole('dialog', {
    name: 'مقایسهٔ دفتر و صورت‌حساب بانک',
    exact: true,
  });
  await bankScoped.getByRole('button', { name: 'فهرست دامنهٔ مقایسه', exact: true }).tap();
  await page.getByRole('option', { name: 'یک حساب بانکی', exact: true }).tap();
  await bankScoped.getByRole('button', { name: 'فهرست حساب بانکی', exact: true }).tap();
  await page.getByRole('option', { name: 'حساب نمونهٔ مرورگر', exact: true }).tap();
  await bankScoped.getByRole('textbox', { name: 'از تاریخ (شمسی)' }).fill(example(0));
  await bankScoped.getByRole('textbox', { name: 'تا تاریخ (شمسی)' }).fill(example(0));
  for (const field of [
    /ماندهٔ ابتدای صورت‌حساب/,
    /جمع واریزهای صورت‌حساب/,
    /جمع برداشت‌های صورت‌حساب/,
    /ماندهٔ پایان صورت‌حساب/,
  ]) {
    await bankScoped.getByRole('textbox', { name: field }).fill('۰');
  }
  await bankScoped.getByRole('button', { name: /مقایسهٔ جمع‌ها/ }).tap();
  const scopedBankResult = page.getByRole('dialog', { name: 'نتیجهٔ مقایسهٔ بانک', exact: true });
  await scopedBankResult.getByText('جمع‌های واردشده با دفتر برابرند', { exact: true }).waitFor();
  await scopedBankResult.getByText(/ثبت‌های قدیمیِ بدون انتساب/).waitFor();
  await scopedBankResult.getByRole('button', { name: 'بستن فرم' }).tap();
  await go('تطبیق ردیف‌های بانک', 'بانک');
  await page.getByRole('button', { name: 'ثبت ردیف صورت‌حساب', exact: true }).tap();
  const statementEntry = page.getByRole('dialog', { name: 'ثبت ردیف صورت‌حساب', exact: true });
  await statementEntry.getByRole('button', { name: 'فهرست حساب بانکی', exact: true }).tap();
  await page.getByRole('option', { name: 'حساب نمونهٔ مرورگر', exact: true }).tap();
  await statementEntry.getByRole('textbox', { name: 'تاریخ ردیف (شمسی)' }).fill(example(0));
  await statementEntry.getByRole('textbox', { name: 'شناسهٔ ردیف صورت‌حساب' }).fill('STM-UI-REF');
  const matchingAmount = statementEntry.getByRole('textbox', { name: /مبلغ ردیف/ });
  const amountRial = (await matchingAmount.getAttribute('aria-label')).includes('تومان')
    ? 10_000
    : 1_000;
  await page.evaluate(async (amount) => {
    const preferences = await (await window.__demoScoped('/api/data/bankAccounts')).json();
    const account = preferences.find((x) => x.label === 'حساب نمونهٔ مرورگر');
    const counterpart = (await (await window.__demoScoped('/api/data/parties')).json()).find(
      (x) => x.name === 'خریدار نمونهٔ بهار',
    );
    const payment = await window.__demoScoped('/api/op/payment', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({
        party: counterpart.id,
        kind: 'receive',
        method: 'bank',
        amount,
        bankAccount: account.id,
        note: 'سند آزمایشی تطبیق',
      }),
    });
    if (!payment.ok) throw Error(await payment.text());
  }, amountRial);
  await matchingAmount.fill('۱٬۰۰۰');
  await statementEntry.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const registeredStatement = page.getByRole('dialog', {
    name: 'ردیف‌های صورت‌حساب بانک',
    exact: true,
  });
  const transactionRow = registeredStatement.getByRole('row').filter({ hasText: 'STM-UI-REF' });
  await transactionRow.getByRole('button', { name: 'یافتن سند', exact: true }).tap();
  const suggestions = page.getByRole('dialog', { name: 'سندهای پیشنهادی برای تطبیق', exact: true });
  await suggestions
    .getByRole('row')
    .filter({ hasText: 'سند آزمایشی تطبیق' })
    .getByRole('button', { name: 'تطبیق با این سند', exact: true })
    .tap();
  await page
    .getByRole('dialog', { name: 'تأیید تطبیق سند بانک', exact: true })
    .getByRole('button', { name: /ثبت قطعی/ })
    .tap();
  await transactionRow.getByRole('button', { name: 'برگشت تطبیق', exact: true }).tap();
  const unmatch = page.getByRole('dialog', { name: 'برگشت تطبیق بانک', exact: true });
  await unmatch.getByRole('textbox', { name: 'دلیل برگشت تطبیق' }).fill('بازبینی مرورگری');
  await unmatch.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await transactionRow.getByRole('button', { name: 'تاریخچه', exact: true }).tap();
  const audit = page.getByRole('dialog', { name: 'تاریخچهٔ تطبیق بانک', exact: true });
  await audit.getByText('بازبینی مرورگری', { exact: true }).waitFor();
  await audit.getByRole('button', { name: 'بستن فرم' }).tap();
  await go('فروش روزانه', 'دفتر روزانه');
  const dailyFixture = await page.evaluate(async () => {
    const make = async (k, body) => {
      const response = await window.__demoScoped('/api/op/' + k, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
        body: JSON.stringify(body),
      });
      if (!response.ok) throw Error(await response.text());
      return response.json();
    };
    const party = await make('party', { name: 'مشتری تمرینی رسید نسیه' });
    const product = (await (await window.__demoScoped('/api/data/products')).json()).find(
      (x) => x.name === 'سیب قرمز',
    );
    const lot = await make('lot', {
      kind: 'consignment',
      product: product.id,
      owner: party.id,
      warehouse: 0,
      grams: 12000,
    });
    await make('sale', { buyer: party.id, lines: [{ lot: lot.id, grams: 1000, price: 25000 }] });
    return { lot: lot.id, buyer: party.id };
  });
  const openDaily = async () => {
    await page.locator('.new-action').filter({ hasText: 'فاکتور جدید' }).tap();
  };
  const daily = page.getByRole('dialog', { name: 'فاکتور فروش جدید', exact: true });
  const dailyNumber = Number(dailyFixture.lot).toLocaleString('fa-IR');
  const pickDaily = async () => {
    await daily.getByRole('button', { name: 'فهرست بار ردیف ۱' }).tap();
    await page.getByRole('option', { name: new RegExp('بار ' + dailyNumber + ' ·') }).tap();
    await daily.getByRole('textbox', { name: 'وزن ردیف ۱' }).fill('۱');
    await daily.getByRole('textbox', { name: 'نرخ ردیف ۱' }).fill('۵٬۰۰۰');
  };
  await openDaily();
  await pickChoice(daily.getByLabel('روش فروش', { exact: true }), 'نقدی بدون نام');
  await daily.getByRole('combobox', { name: 'خریدار', exact: true }).waitFor({ state: 'hidden' });
  await daily.getByRole('textbox', { name: /دریافت نقدی/ }).waitFor({ state: 'hidden' });
  await pickDaily();
  await daily.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const dailyReceipt = page.getByRole('dialog', { name: 'فاکتور فروش', exact: true });
  await dailyReceipt.getByText('خریدار: نقدی بدون نام', { exact: true }).waitFor();
  assert.equal(await dailyReceipt.locator('[aria-label="ماندهٔ مشتری هنگام صدور"]').count(), 0);
  await dailyReceipt.getByRole('button', { name: 'بستن فرم' }).tap();
  await openDaily();
  await daily.getByRole('button', { name: 'فهرست خریدار', exact: true }).tap();
  await page.getByRole('option', { name: 'مشتری تمرینی رسید نسیه', exact: true }).tap();
  await pickDaily();
  await daily.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const bal = dailyReceipt.locator('[aria-label="ماندهٔ مشتری هنگام صدور"]');
  await bal.getByText('۲٬۵۰۰ تومان', { exact: true }).waitFor();
  await bal.getByText('۷٬۵۰۰ تومان', { exact: true }).waitFor();
  await checkPdf(page, 'A5', null);
  await pickChoice(
    dailyReceipt.getByRole('combobox', { name: 'کاغذ فاکتور', exact: true }),
    'حرارتی ۵۸ میلی‌متر',
  );
  await dailyReceipt.getByText('بدهی قبلی', { exact: true }).waitFor();
  await dailyReceipt.getByText('۷٬۵۰۰', { exact: true }).waitFor();
  await checkPdf(page, '58', null);
  await pickChoice(dailyReceipt.getByRole('combobox', { name: 'کاغذ فاکتور', exact: true }), 'A5');
  await dailyReceipt.getByRole('button', { name: 'بستن فرم' }).tap();

  await menuToggle.tap();
  await page.getByRole('button', { name: 'خروج', exact: true }).tap();
  await page.getByRole('textbox', { name: 'نام کاربری' }).fill('demo-warehouse');
  await page.getByLabel('رمز عبور', { exact: true }).fill('Demo-Midaan-1405');
  await page.getByRole('button', { name: 'ورود به میز کار' }).tap();
  await chooseDemo(page);
  await page.locator('m-workspace-dashboard #workspace-title').waitFor();
  await page.getByRole('heading', { name: 'پرموجودی‌ترین کالاها' }).waitFor();
  assert.equal(
    await page.locator('.dash-trend,.dash-recent,.dash-sales').count(),
    0,
    'warehouse sees stock only',
  );
  await menuToggle.tap();
  await topNav.waitFor();
  assert.equal(await topNav.getByRole('button', { name: 'حسابداری', exact: true }).count(), 0);
  assert.equal(await topNav.getByRole('button', { name: 'بانک', exact: true }).count(), 0);
  assert.equal(await topNav.getByRole('button', { name: 'صافی و فاکتور', exact: true }).count(), 0);
  const warehouse = await expand('باربارکن');
  assert.equal(await warehouse.getByRole('link', { name: 'ارسال بار', exact: true }).count(), 1);
  assert.equal(
    await warehouse.getByRole('link', { name: 'ثبت نتیجهٔ ارسال', exact: true }).count(),
    0,
  );
  await go('بار حق‌العمل‌کاری', 'حق‌العمل‌کاری');
  const consignmentButton = page.getByRole('button', { name: /ثبت بار حق‌العمل‌کاری/ });
  await consignmentButton.tap();
  const consignmentForm = page.getByRole('dialog', { name: 'ثبت بار حق‌العمل‌کاری', exact: true });
  await consignmentForm.getByRole('button', { name: 'فهرست کالا', exact: true }).tap();
  await page
    .getByRole('option', { name: /سیب قرمز/ })
    .first()
    .tap();
  await consignmentForm.getByRole('button', { name: 'فهرست صاحب‌بار / فروشنده' }).tap();
  await page.getByRole('option', { name: 'صاحب‌بار نمونهٔ سرو', exact: true }).tap();
  assert.equal(await consignmentForm.getByText('نوع بار', { exact: true }).count(), 0);
  await consignmentForm.getByRole('textbox', { name: 'وزن خالص (کیلوگرم)' }).fill('۶');
  await consignmentForm.getByRole('textbox', { name: 'شماره بارنامه' }).fill('CONSIGN-UI');
  await consignmentForm.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await consignmentForm.waitFor({ state: 'hidden' });
  await page
    .getByRole('row')
    .filter({ hasText: 'CONSIGN-UI' })
    .getByRole('cell', { name: '۶', exact: true })
    .waitFor();
  const consignmentRows = await page.evaluate(
    async () =>
      await Promise.all(
        ['lots', 'consignmentLots'].map(async (name) =>
          (await window.__demoScoped('/api/data/' + name)).json(),
        ),
      ),
  );
  assert(consignmentRows[0].some((row) => row.kind === 'owned'));
  assert.deepEqual(
    consignmentRows[1].map((row) => String(row.id)),
    consignmentRows[0].filter((row) => row.kind === 'consignment').map((row) => String(row.id)),
  );
  assert.equal(consignmentRows[1].find((row) => row.lot_ref === 'CONSIGN-UI').kind, 'consignment');
  await go('بارنامه‌های ورودی', 'دفتر روزانه');
  await page.getByRole('button', { name: /بارنامهٔ جدید/ }).tap();
  const intake = page.getByRole('dialog', { name: 'ثبت بارنامهٔ چندقلمی', exact: true });
  await intake.getByRole('textbox', { name: 'شماره بارنامه', exact: true }).fill('UI-TRUCK-1');
  await intake.getByRole('button', { name: 'فهرست صاحب‌بار / فروشنده' }).tap();
  await page.getByRole('option', { name: 'صاحب‌بار نمونهٔ سرو', exact: true }).tap();
  await intake.getByRole('button', { name: 'فهرست کالای قلم 1' }).tap();
  await page
    .getByRole('option', { name: /سیب قرمز/ })
    .first()
    .tap();
  const row1 = intake.getByRole('region', { name: 'قلم 1', exact: true });
  assert.equal(
    await row1.getByRole('combobox', { name: 'نوع بار', exact: true }).inputValue(),
    'حق‌العمل‌کاری',
  );
  await row1.getByLabel('وزن خالص (کیلو)', { exact: true }).fill('4');
  await intake.getByRole('button', { name: /افزودن قلم/ }).tap();
  await intake.getByRole('button', { name: 'فهرست کالای قلم 2' }).tap();
  await page
    .getByRole('option', { name: /پرتقال/ })
    .first()
    .tap();
  const row2 = intake.getByRole('region', { name: 'قلم 2', exact: true });
  await pickChoice(
    row2.getByRole('combobox', { name: 'روش توزین', exact: true }),
    'ناخالص منهای وزن ظرف',
  );
  await row2.getByLabel('وزن ناخالص (کیلو)').fill('3.25');
  await row2.getByLabel('وزن کل ظرف‌ها (کیلو)').fill('0.75');
  await intake.getByRole('button', { name: /ثبت قطعی/ }).tap();
  await page
    .getByRole('row')
    .filter({ hasText: 'UI-TRUCK-1' })
    .getByRole('button', { name: /مشاهده/ })
    .tap();
  const printManifest = page.getByRole('dialog', { name: 'جزئیات بارنامهٔ ورودی', exact: true });
  await printManifest.getByText('رسید بارنامه UI-TRUCK-1', { exact: true }).waitFor();
  await checkPdf(page, 'A5', null);
  await printManifest.getByRole('cell', { name: '۲٫۵', exact: true }).waitFor();
  await printManifest.getByRole('button', { name: 'بستن فرم' }).tap();
  await printManifest.waitFor({ state: 'hidden' });
  await go('انبارگردانی', 'بخش سردخانه');
  await page.getByRole('button', { name: /شمارش جدید/ }).tap();
  const count = page.getByRole('dialog', { name: 'ثبت شمارش و اختلاف موجودی', exact: true });
  await count.getByRole('button', { name: 'فهرست بار برای شمارش' }).tap();
  await page
    .getByRole('option', { name: /پرتقال.*۲٫۵/ })
    .first()
    .tap();
  await count.getByRole('textbox', { name: 'وزن شمارش‌شده (کیلوگرم)' }).fill('3');
  await count.getByRole('textbox', { name: 'دلیل و توضیح شمارش' }).fill('شمارش مرورگری');
  await count.getByRole('button', { name: /ثبت قطعی/ }).tap();
  const counted = page.getByRole('row').filter({ hasText: 'شمارش مرورگری' });
  await counted.getByRole('cell', { name: '۰٫۵', exact: true }).waitFor();
  const desktop = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const wide = await desktop.newPage();
  wide.on('pageerror', (e) => errors.push(e.message));
  await wide.route('**/*', (r) =>
    new URL(r.request().url()).origin === base ? r.continue() : r.abort(),
  );
  await wide.goto(base + '/training/landing.html');
  await wide.getByRole('heading', { name: /بار و حساب/ }).waitFor();
  assert(await wide.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.MIDAAN_DASH_SHOTS)
    await wide.screenshot({ path: '/tmp/midaan-landing-desktop.png', fullPage: true });
  await wide.getByRole('link', { name: 'ورود به دمو' }).click();
  await chooseDemo(wide);
  await wide.locator('m-workspace-dashboard #workspace-title').waitFor();
  await wide.getByRole('heading', { name: 'پرموجودی‌ترین کالاها' }).waitFor();
  assert(await wide.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  if (process.env.MIDAAN_DASH_SHOTS)
    await wide.screenshot({ path: '/tmp/midaan-dashboard-desktop.png', fullPage: true });
  await wide.getByRole('button', { name: 'ثبت فاکتور جدید', exact: true }).click();
  const wideSheet = wide.getByRole('dialog', { name: 'فاکتور فروش جدید', exact: true });
  await wideSheet.waitFor();
  await wide.waitForFunction(
    () =>
      !document
        .querySelector('.drawer')
        ?.getAnimations()
        .some((a) => a.playState === 'running'),
  );
  const widePanel = await wideSheet.evaluate((el) => ({
    width: el.getBoundingClientRect().width,
    height: el.getBoundingClientRect().height,
    screen: innerHeight,
    canvas: innerWidth,
    blur: getComputedStyle(el, '::backdrop').backdropFilter,
  }));
  assert.equal(widePanel.height, widePanel.screen);
  assert(widePanel.width < widePanel.canvas);
  assert.equal(widePanel.blur, 'blur(6px)');
  if (process.env.MIDAAN_SHEET_SHOTS)
    await wide.screenshot({ path: '/tmp/midaan-sheet-desktop.png' });
  await wide.getByRole('button', { name: 'بستن فرم' }).click();
  await wideSheet.waitFor({ state: 'hidden' });
  const consignmentOnDesktop = wide.getByRole('button', { name: 'حق‌العمل‌کاری', exact: true });
  if ((await consignmentOnDesktop.getAttribute('aria-expanded')) !== 'true')
    await consignmentOnDesktop.click();
  await wide
    .getByRole('list', { name: 'حق‌العمل‌کاری', exact: true })
    .getByRole('link', { name: 'بار حق‌العمل‌کاری', exact: true })
    .click();
  await wide.getByRole('heading', { name: 'بار حق‌العمل‌کاری', exact: true }).waitFor();
  await wide.keyboard.press('F2');
  const keyboardConsignment = wide.getByRole('dialog', {
    name: 'ثبت بار حق‌العمل‌کاری',
    exact: true,
  });
  await keyboardConsignment.waitFor();
  await keyboardConsignment.getByRole('combobox', { name: 'کالا', exact: true }).waitFor();
  await wide.waitForFunction(() => document.querySelectorAll('[role=listbox]').length > 0);
  if (await wide.getByRole('listbox').count()) await wide.keyboard.press('Escape');
  await wide.keyboard.press('Escape');
  await keyboardConsignment.waitFor({ state: 'hidden' });
  await wide
    .getByRole('row')
    .getByRole('button', { name: /مشاهده/ })
    .last()
    .click();
  await wide.getByRole('button', { name: 'جدول فروش چندخریدار', exact: true }).click();
  const wideBatch = wide.getByRole('dialog', { name: 'جدول فروش چندخریدار', exact: true });
  await wideBatch.waitFor();
  assert.equal(
    await wideBatch.locator('.batch-head').evaluate((el) => getComputedStyle(el).display),
    'grid',
  );
  await wide.keyboard.press('Alt+Insert');
  const third = wideBatch.getByRole('region', { name: 'ردیف فروش ۳' });
  await third.getByLabel('وزن (کیلوگرم)').fill('۱');
  await wide.keyboard.press('Enter');
  assert.equal(await third.getByLabel(/نرخ/).evaluate((el) => el === document.activeElement), true);
  await wideBatch.waitFor();
  if (await wide.getByRole('listbox').count()) await wide.keyboard.press('Escape');
  await wide.keyboard.press('Escape');
  await wide.getByRole('button', { name: 'خروج بدون ثبت', exact: true }).click();
  await wideBatch.waitFor({ state: 'hidden' });
  await wide.getByRole('heading', { name: 'بار حق‌العمل‌کاری', exact: true }).waitFor();
  await wide.getByRole('button', { name: 'تغییر سازمان یا سال مالی' }).click();
  await wide.getByRole('button', { name: 'بازگشت به فهرست حجره‌ها' }).click();
  await wide.getByRole('button', { name: 'تنظیمات سازنده', exact: true }).click();
  await wide.getByRole('heading', { name: 'تنظیمات سازنده', exact: true }).waitFor();
  await wide.getByRole('button', { name: /ثبت حجره جدید/ }).click();
  const boothForm = wide.getByRole('dialog', { name: 'ثبت حجره جدید', exact: true });
  await boothForm.getByRole('textbox', { name: /نام حجره/ }).fill('حجرهٔ مستقل تهران');
  await boothForm.getByLabel('شماره تالار', { exact: true }).fill('۰۲');
  await boothForm.getByLabel('شماره غرفه', { exact: true }).fill('۱۱۴');
  await boothForm.getByLabel('آدرس', { exact: true }).fill('آدرس ساختگی فقط سازنده');
  await boothForm.getByRole('button', { name: /افزودن شماره تماس/ }).click();
  await boothForm.getByLabel('نام تماس', { exact: true }).fill('دفتر نمونهٔ خصوصی');
  await boothForm.getByLabel('شماره تماس', { exact: true }).fill('۰۲۱۰۰۰۰۰۰۰۰');
  await boothForm
    .locator('#chamber-photo')
    .setInputFiles(join(app, 'test', 'fixtures', 'chamber-photo.jpg'));
  await boothForm.getByRole('img', { name: 'پیش‌نمایش تصویر غرفه' }).waitFor();
  await wide.getByRole('button', { name: 'ساخت حجره' }).click();
  await wide.getByText('حجره ساخته شد.', { exact: true }).waitFor();
  const dateLabel = example;
  const wideOwnerMenu = wide.getByRole('navigation', { name: 'منوی تنظیمات سازنده' });
  await wideOwnerMenu.getByRole('button', { name: 'سال‌های مالی', exact: true }).click();
  await wide.getByRole('textbox', { name: 'عنوان سال مالی' }).fill('سال حجرهٔ مستقل');
  await wide.getByRole('textbox', { name: 'تاریخ شروع (شمسی)' }).fill(dateLabel(-10));
  await wide.getByRole('textbox', { name: 'تاریخ پایان (شمسی)' }).fill(dateLabel(60));
  await wide.getByRole('button', { name: 'تعریف سال مالی', exact: true }).click();
  await wide
    .getByRole('list', { name: 'فهرست سال‌های مالی' })
    .getByText('سال حجرهٔ مستقل', { exact: true })
    .waitFor();
  await wide.getByRole('button', { name: 'بازگشت به فضای کار', exact: true }).click();
  const newOrg = wide.getByRole('button', { name: /حجرهٔ مستقل تهران/ });
  await newOrg.click();
  await wide.getByRole('heading', { name: 'انتخاب سال مالی' }).waitFor();
  await wide.getByRole('button', { name: 'ورود برای تنظیم سال مالی' }).click();
  await wide.getByRole('heading', { name: 'سال مالی', exact: true }).waitFor();
  await wide.getByRole('row').filter({ hasText: 'سال حجرهٔ مستقل' }).waitFor();
  await wide.getByRole('button', { name: /فعال‌سازی/ }).click();
  await wide.getByRole('combobox', { name: 'سال مالی', exact: true }).click();
  await wide.getByRole('option', { name: 'سال حجرهٔ مستقل', exact: true }).click();
  await wide.getByRole('button', { name: /ثبت قطعی/ }).click();
  await wide.getByRole('heading', { name: 'انتخاب سال مالی' }).waitFor();
  await wide.getByRole('button', { name: /سال حجرهٔ مستقل/ }).click();
  await wide.locator('m-workspace-dashboard #workspace-title').waitFor();
  const chamberSign = wide.locator('.dash-chamber-sign');
  await chamberSign.getByRole('img', { name: 'تصویر حجرهٔ فعال' }).waitFor();
  await chamberSign.getByRole('heading', { name: 'حجرهٔ مستقل تهران', exact: true }).waitFor();
  await chamberSign.getByText(/تالار.*۰۲/).waitFor();
  await chamberSign.getByText(/غرفه.*۱۱۴/).waitFor();
  await wide.locator('#dash-chamber-summary').click();
  await wide.getByText('آدرس ساختگی فقط سازنده', { exact: true }).waitFor();
  assert.equal(
    await wide.getByRole('link', { name: '۰۲۱۰۰۰۰۰۰۰۰', exact: true }).getAttribute('href'),
    'tel:02100000000',
  );
  await wide.getByRole('button', { name: 'مدیریت پروندهٔ حجره', exact: true }).click();
  await wide.getByRole('button', { name: 'ویرایش حجره', exact: true }).click();
  await wide.getByLabel('شماره غرفه', { exact: true }).fill('۱۱۵');
  await wide.getByRole('button', { name: 'ذخیرهٔ تغییرات', exact: true }).click();
  await wide.getByText('پروندهٔ حجره به‌روز شد.', { exact: true }).waitFor();
  await wide.getByRole('button', { name: 'بازگشت به فضای کار', exact: true }).click();
  await chamberSign.getByText(/غرفه.*۱۱۵/).waitFor();
  await wide.getByText('هنوز کالایی با موجودی مثبت ثبت نشده است.', { exact: true }).waitFor();
  const liveClock = wide.locator('.dash-live .dash-clock span');
  await liveClock.waitFor();
  const firstClock = await liveClock.innerText();
  assert.match(firstClock, /[۰-۹]{2}:[۰-۹]{2}:[۰-۹]{2}/);
  await wide.waitForFunction(
    (previous) => document.querySelector('.dash-live .dash-clock span')?.textContent !== previous,
    firstClock,
  );
  assert.match(await wide.locator('.dash-live-date').innerText(), /[۰-۹]{4}/);
  await wide.getByLabel('متن یادداشت', { exact: true }).fill('فقط برای حساب سازنده در همین حجره');
  await wide
    .getByRole('textbox', { name: 'تاریخ یادآوری (اختیاری)', exact: true })
    .fill(dateLabel(0));
  await wide.getByRole('button', { name: 'ثبت یادداشت', exact: true }).click();
  const reminders = wide.getByRole('list', { name: 'فهرست یادآوری‌ها', exact: true });
  await reminders.getByText('فقط برای حساب سازنده در همین حجره', { exact: true }).waitFor();
  await reminders.getByRole('button', { name: 'انجام شد', exact: true }).click();
  await reminders.getByText('یادآوری فعالی ندارید.', { exact: true }).waitFor();
  await wide
    .getByRole('list', { name: 'یادداشت‌های شخصی اخیر' })
    .getByText('فقط برای حساب سازنده در همین حجره', { exact: true })
    .waitFor();
  const accountingGroup = wide.getByRole('button', { name: 'حسابداری', exact: true });
  if ((await accountingGroup.getAttribute('aria-expanded')) !== 'true')
    await accountingGroup.click();
  await wide
    .getByRole('list', { name: 'حسابداری', exact: true })
    .getByRole('link', { name: 'سند افتتاحیه', exact: true })
    .click();
  const opening = wide.getByRole('dialog', { name: 'سند افتتاحیه', exact: true });
  await opening.waitFor();
  await wide.setViewportSize({ width: 393, height: 820 });
  await opening.getByText('طرف‌حساب جدید', { exact: true }).waitFor();
  await opening.getByRole('button', { name: /تعریف در همین فرم/ }).click();
  await opening.getByLabel('نام طرف‌حساب جدید').fill('خریدار نمونهٔ افتتاحیه');
  const chooseOpening = async (label, option, index = 0) => {
    await opening.getByRole('combobox', { name: label, exact: true }).nth(index).click();
    await wide.getByRole('option', { name: option, exact: true }).click();
  };
  await chooseOpening('حساب', 'مطالبات اشخاص');
  await chooseOpening('طرف حساب ردیف', 'خریدار نمونهٔ افتتاحیه (جدید)');
  await chooseOpening('حساب', 'افتتاحیه', 1);
  await opening
    .locator('.journal-row')
    .nth(0)
    .getByRole('textbox', { name: 'مبلغ ردیف سند', exact: true })
    .fill('۱۲۰۰۰۰');
  assert.equal(
    await opening
      .locator('.journal-row')
      .nth(0)
      .getByRole('textbox', { name: 'مبلغ ردیف سند', exact: true })
      .inputValue(),
    '۱۲۰٬۰۰۰',
  );
  await opening
    .locator('.journal-row')
    .nth(1)
    .getByRole('textbox', { name: 'مبلغ ردیف سند', exact: true })
    .fill('۱۲۰۰۰۰');
  await opening.getByRole('button', { name: /چک اول دوره/ }).click();
  await chooseOpening('طرف‌حساب چک', 'خریدار نمونهٔ افتتاحیه (جدید)');
  await opening.getByLabel('شناسه چک اول دوره').fill('۱۲۳۴۵۶');
  await opening
    .getByRole('textbox', { name: 'سررسید چک اول دوره', exact: true })
    .fill(dateLabel(2));
  await opening.getByLabel(/مبلغ چک/).fill('۵۰۰۰۰');
  await wide.keyboard.press('Enter');
  assert(await opening.isVisible(), 'regular Enter does not finalize opening');
  const demoData = (key) =>
    wide.evaluate(async (k) => {
      const id = await (await fetch('/api/me')).json();
      return await (
        await fetch('/api/data/' + k, { headers: { 'X-Midaan-Context': id.contextToken } })
      ).json();
    }, key);
  assert.deepEqual(await demoData('journal'), []);
  assert(!(await demoData('parties')).some((p) => p.name === 'خریدار نمونهٔ افتتاحیه'));
  assert(
    await opening.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    'opening drawer stays inside mobile viewport',
  );
  await opening
    .getByRole('textbox', { name: 'توضیحات', exact: true })
    .fill('ماندهٔ اول دوره برای تمرین');
  await opening.getByRole('button', { name: /ثبت قطعی/ }).click();
  const openingResult = wide.getByRole('dialog', { name: 'جزئیات سند مالی' });
  await openingResult.waitFor().catch(async (error) => {
    console.error(await opening.innerText().catch(() => ''));
    throw error;
  });
  const openingJournal = await demoData('journal');
  assert.deepEqual(
    openingJournal.map((j) => [j.source, j.debit, j.credit]),
    [['opening_import', '170000', '170000']],
  );
  assert.equal((await demoData('cheques'))[0].ref, '123456');
  assert.deepEqual(await demoData('payments'), []);
  await checkPdf(wide, 'A4');
  await openingResult.getByRole('button', { name: 'بستن فرم' }).click();
  await wide.setViewportSize({ width: 1440, height: 940 });
  const purchaseSetup = await wide.evaluate(async () => {
    const id = await (await fetch('/api/me')).json();
    const op = async (action, body) => {
      const response = await fetch('/api/op/' + action, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Midaan-Context': id.contextToken,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message);
      return result;
    };
    await op('product', { code: 'T-PIAZ', name: 'پیاز خرید تمرین' });
    await op('bankAccountCreate', { code: 'T-DEPOSIT', label: 'بانک واریز تمرین' });
    return op('open', { opening: 10000 });
  });
  assert(purchaseSetup.id);
  const dailyGroup = wide.getByRole('button', { name: 'دفتر روزانه', exact: true });
  if ((await dailyGroup.getAttribute('aria-expanded')) !== 'true') await dailyGroup.click();
  await wide
    .getByRole('list', { name: 'دفتر روزانه', exact: true })
    .getByRole('link', { name: 'بار و موجودی', exact: true })
    .click();
  await wide.getByRole('button', { name: /ورود بار/ }).click();
  const localPurchase = wide.getByRole('dialog', { name: 'ورود بار', exact: true });
  await localPurchase.waitFor();
  await wide.setViewportSize({ width: 393, height: 820 });
  const lotChoice = async (label, option) => {
    await localPurchase.getByRole('combobox', { name: label, exact: true }).click();
    await wide.getByRole('option', { name: option, exact: true }).click();
  };
  assert.equal(
    await localPurchase.getByRole('combobox', { name: 'نوع بار', exact: true }).inputValue(),
    'حق‌العمل‌کاری',
  );
  await lotChoice('نوع بار', 'خرید قطعی');
  await lotChoice('کالا', 'T-PIAZ · پیاز خرید تمرین');
  await lotChoice('صاحب‌بار / فروشنده', 'خریدار نمونهٔ افتتاحیه');
  await lotChoice('مبنای مبلغ خرید', 'نرخ هر کیلو');
  const purchaseWeight = localPurchase.getByRole('textbox', {
    name: 'وزن خالص (کیلوگرم)',
    exact: true,
  });
  await purchaseWeight.fill('۳');
  await localPurchase.getByRole('textbox', { name: /نرخ خرید هر کیلو/ }).fill('۱۰۰۱');
  await localPurchase.getByText('۳٬۰۰۳ ریال', { exact: true }).waitFor();
  await purchaseWeight.fill('۳٫۵');
  await localPurchase.getByText('۳٬۵۰۴ ریال', { exact: true }).waitFor();
  await lotChoice('روش خرید', 'نقدی از صندوق');
  await localPurchase.getByRole('textbox', { name: /نرخ خرید هر کیلو/ }).press('Enter');
  assert(await localPurchase.isVisible(), 'Enter must not finalize a cash purchase');
  assert.deepEqual(await demoData('payments'), []);
  await localPurchase.getByRole('button', { name: /ثبت قطعی/ }).click();
  await localPurchase.waitFor({ state: 'hidden' }).catch(async (error) => {
    console.error(await localPurchase.innerText().catch(() => ''));
    throw error;
  });
  const paymentList = await demoData('payments');
  assert.equal(paymentList.length, 1);
  assert.deepEqual(
    [paymentList[0].kind, paymentList[0].method, String(paymentList[0].amount)],
    ['pay', 'cash', '3504'],
  );
  assert.equal(
    String((await demoData('lots')).find((l) => l.product === 'پیاز خرید تمرین').id),
    String(paymentList[0].purchase_lot_id),
  );
  await wide.setViewportSize({ width: 1440, height: 940 });
  if ((await accountingGroup.getAttribute('aria-expanded')) !== 'true')
    await accountingGroup.click();
  await wide
    .getByRole('list', { name: 'حسابداری', exact: true })
    .getByRole('link', { name: 'اسناد حسابداری', exact: true })
    .click();
  await wide.getByRole('button', { name: 'واریز از صندوق به بانک', exact: true }).click();
  const depositForm = wide.getByRole('dialog', { name: 'واریز از صندوق به بانک', exact: true });
  await depositForm.waitFor();
  await wide.setViewportSize({ width: 393, height: 820 });
  await depositForm.getByRole('combobox', { name: 'حساب بانکی مقصد', exact: true }).click();
  await wide.getByRole('option', { name: /بانک واریز تمرین/ }).click();
  await depositForm.getByRole('textbox', { name: 'شمارهٔ رسید بانکی', exact: true }).fill('۱۲۳۴۵۶');
  const amountDeposit = depositForm.getByRole('textbox', { name: /مبلغ واریز/ });
  await amountDeposit.fill('۲۰۰۰');
  assert.equal(await amountDeposit.inputValue(), '۲٬۰۰۰');
  await amountDeposit.press('Enter');
  assert(await depositForm.isVisible(), 'regular Enter does not finalize the deposit');
  await depositForm.getByRole('button', { name: /ثبت قطعی/ }).click();
  await openingResult.waitFor().catch(async (error) => {
    console.error(await depositForm.innerText().catch(() => ''));
    throw error;
  });
  await openingResult.getByText('واریز از صندوق به بانک · رسید ۱۲۳۴۵۶', { exact: true }).waitFor();
  const depositJournal = (await demoData('journal')).find((j) => j.source === 'cash_bank_deposit');
  assert.deepEqual([String(depositJournal.debit), String(depositJournal.credit)], ['2000', '2000']);
  assert.equal(
    (await demoData('payments')).length,
    1,
    'deposit does not create an additional payment',
  );
  const demoAccounts = await demoData('bankAccounts');
  assert.equal(String(demoAccounts.find((a) => a.code === 'T-DEPOSIT').balance), '2000');
  await checkPdf(wide, 'A4');
  await openingResult.getByRole('button', { name: 'ثبت سند اصلاحی', exact: true }).click();
  const correctionSheet = wide.getByRole('dialog', { name: 'ثبت سند اصلاحی', exact: true });
  await correctionSheet
    .getByRole('textbox', { name: 'دلیل اصلاح', exact: true })
    .fill('اصلاح رسید بانکی تمرین');
  await correctionSheet.getByRole('button', { name: /ثبت قطعی/ }).click();
  await openingResult.waitFor().catch(async (error) => {
    console.error(await correctionSheet.innerText().catch(() => ''));
    throw error;
  });
  assert.equal(
    (await demoData('journal')).find((j) => j.source === 'cash_bank_deposit').correction_id != null,
    true,
  );
  assert.equal(
    String((await demoData('bankAccounts')).find((a) => a.code === 'T-DEPOSIT').balance),
    '0',
  );
  await openingResult.getByRole('button', { name: 'بستن فرم' }).click();
  const fixture = await wide.evaluate(async () => {
    const id = await (await fetch('/api/me')).json(),
      headers = { 'X-Midaan-Context': id.contextToken };
    const get = async (k) => await (await fetch('/api/data/' + k, { headers })).json();
    const op = async (action, body) => {
      const response = await fetch('/api/op/' + action, {
        method: 'POST',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message);
      return result;
    };
    const existingBuyer = (await get('parties')).find((x) => x.name === 'خریدار نمونهٔ افتتاحیه');
    const existingLot = (await get('lots')).find((x) => x.product === 'پیاز خرید تمرین');
    const prod = (await get('products')).find((x) => x.code === 'T-PIAZ');
    const owed = await op('party', { name: 'طلبکار تمرین حواله' });
    await op('lot', { kind: 'owned', product: prod.id, owner: owed.id, grams: 1000, cost: 1200 });
    return op('sale', {
      buyer: existingBuyer.id,
      lines: [{ lot: existingLot.id, grams: 1000, price: 2000 }],
    });
  });
  await wide.getByRole('button', { name: 'حوالهٔ شخص‌به‌شخص', exact: true }).click();
  const transferSheet = wide.getByRole('dialog', { name: 'حوالهٔ شخص‌به‌شخص' });
  const pickTransfer = async (label, option) => {
    await transferSheet.getByRole('combobox', { name: label, exact: true }).click();
    await wide.getByRole('option', { name: option }).click();
  };
  await pickTransfer('فاکتور بدهکار', /خریدار نمونهٔ افتتاحیه/);
  await pickTransfer('گیرندهٔ حواله', 'طلبکار تمرین حواله');
  await transferSheet.getByRole('textbox', { name: 'شمارهٔ مرجع حواله', exact: true }).fill('۱۲۳');
  await transferSheet.getByRole('textbox', { name: /مبلغ حواله/ }).fill('۱۰۰۰');
  await transferSheet
    .getByRole('textbox', { name: 'شرح حواله', exact: true })
    .fill('پرداخت تأییدشده برای تمرین');
  const fixtureDue = async () =>
    String((await demoData('invoices')).find((x) => String(x.id) === String(fixture.id)).due);
  assert.equal(await fixtureDue(), '2000');
  await transferSheet.getByRole('button', { name: /ثبت قطعی/ }).click();
  await openingResult.waitFor().catch(async (error) => {
    console.error(await transferSheet.innerText().catch(() => ''));
    throw error;
  });
  assert.equal(await fixtureDue(), '1000');
  assert.equal((await demoData('payments')).length, 1, 'party transfer does not create a payment');
  await openingResult.getByRole('button', { name: 'ثبت سند اصلاحی', exact: true }).click();
  await correctionSheet
    .getByRole('textbox', { name: 'دلیل اصلاح', exact: true })
    .fill('برگشت حوالهٔ اشتباه');
  await correctionSheet.getByRole('button', { name: /ثبت قطعی/ }).click();
  await openingResult.waitFor().catch(async (error) => {
    console.error(await correctionSheet.innerText().catch(() => ''));
    throw error;
  });
  assert.equal(await fixtureDue(), '2000');
  assert.equal(
    (await demoData('journal')).find((j) => j.source === 'party_transfer').correction_id != null,
    true,
  );
  await openingResult.getByRole('button', { name: 'بستن فرم' }).click();
  await wide.setViewportSize({ width: 1440, height: 940 });
  await wide.locator('.nav').getByRole('link', { name: 'میز کار', exact: true }).click();
  await wide.evaluate(async () => {
    const profile = await (await fetch('/api/me')).json();
    const post = async (action, body) => {
      const response = await fetch('/api/op/' + action, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Midaan-Context': profile.contextToken,
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.message);
      return result;
    };
    const party = await post('party', { name: 'طرف چک هشدار تمرین' });
    const dates = await (await fetch('/api/context/years')).json();
    const shifted = (n) =>
      new Date(Date.parse(dates.status.today + 'T12:00:00Z') + n * 86400000)
        .toISOString()
        .slice(0, 10);
    // The earlier opening-balance workflow already left one eligible received cheque.
    for (let i = 0; i < 99; i++)
      await post('cheque', {
        party: party.id,
        ref: 'ALERT-BULK-' + i,
        direction: 'in',
        amount: 1200,
        due: shifted(i % 6),
      });
    await post('cheque', {
      party: party.id,
      ref: 'ALERT-DAY-SIX',
      direction: 'out',
      bankName: 'بانک تمرین',
      amount: 1200,
      due: shifted(6),
    });
    await post('cheque', {
      party: party.id,
      ref: 'ALERT-OUTSIDE',
      direction: 'in',
      amount: 1200,
      due: shifted(7),
    });
    const cleared = await post('cheque', {
      party: party.id,
      ref: 'ALERT-CLEARED',
      direction: 'in',
      amount: 1200,
      due: shifted(6),
    });
    await post('chequeEvent', { cheque: cleared.id, state: 'collection' });
    await post('chequeEvent', { cheque: cleared.id, state: 'cleared' });
  });
  await wide.getByRole('button', { name: 'تازه‌سازی یادداشت‌ها و یادآوری‌ها' }).click();
  const upcomingCheques = wide.getByRole('list', { name: 'چک‌های باز نزدیک سررسید' });
  await wide.setViewportSize({ width: 390, height: 844 });
  const closeMobileNav = wide.getByRole('button', { name: 'بستن منوی اصلی', exact: true });
  if (await closeMobileNav.isVisible()) await closeMobileNav.click();
  const pager = wide.getByRole('group', { name: 'صفحه‌بندی سررسید چک‌ها' });
  await wide.getByText('۱۰۱ چک باز در این بازه', { exact: true }).waitFor();
  const seen = new Set();
  for (const [index, digit] of ['۱', '۲', '۳', '۴', '۵', '۶'].entries()) {
    if (index) await pager.getByRole('button', { name: 'بعدی', exact: true }).click();
    await pager.getByText('صفحهٔ ' + digit + ' از ۶', { exact: true }).waitFor();
    for (const row of await upcomingCheques.getByRole('listitem').allTextContents())
      seen.add(row.match(/ALERT-[A-Z0-9-]+|123456/)?.[0]);
  }
  assert.equal(seen.size, 101);
  assert(seen.has('123456'), 'the existing opening cheque counts exactly once');
  assert(!seen.has(undefined) && !seen.has('ALERT-OUTSIDE') && !seen.has('ALERT-CLEARED'));
  await upcomingCheques.getByText(/چک پرداختی.*ALERT-DAY-SIX/).waitFor();
  assert.equal(await pager.getByRole('button', { name: 'بعدی', exact: true }).isDisabled(), true);
  await pager.getByRole('button', { name: 'قبلی', exact: true }).click();
  await pager.getByText('صفحهٔ ۵ از ۶', { exact: true }).waitFor();
  await wide.setViewportSize({ width: 1440, height: 940 });
  const dashboardNavToggle = wide.locator('#nav-toggle');
  if ((await dashboardNavToggle.getAttribute('aria-expanded')) === 'false')
    await dashboardNavToggle.click();
  await wide.getByRole('button', { name: 'خروج', exact: true }).click();
  await wide.getByRole('button', { name: 'ثبت‌نام', exact: true }).click();
  await wide.getByLabel('نام کاربری', { exact: true }).fill('ui-member');
  await wide.getByLabel('رمز عبور', { exact: true }).fill('A-Demo-Password-123');
  await wide.getByRole('button', { name: 'ایجاد حساب', exact: true }).click();
  await wide.getByText(/هنوز به هیچ حجره‌ای دسترسی ندارید/).waitFor();
  await wide.getByRole('button', { name: 'خروج', exact: true }).click();
  const signIn = async (username, pass) => {
    const mode = wide.getByRole('button', { name: 'ورود', exact: true });
    if (await mode.count()) await mode.click();
    await wide.getByLabel('نام کاربری', { exact: true }).fill(username);
    await wide.getByLabel('رمز عبور', { exact: true }).fill(pass);
    await wide.getByRole('button', { name: 'ورود به میز کار', exact: true }).click();
    await wide.getByRole('heading', { name: 'انتخاب حجره' }).waitFor();
  };
  await wide.getByRole('heading', { name: /ورود به حجره‌بان|ایجاد حساب کاربری/ }).waitFor();
  await signIn('demo-admin', 'Demo-Midaan-1405');
  await wide.getByRole('button', { name: 'تنظیمات سازنده', exact: true }).click();
  await pickChoice(
    wide.getByRole('combobox', { name: 'حجرهٔ مورد مدیریت', exact: true }),
    'حجرهٔ مستقل تهران',
    'click',
  );
  await wideOwnerMenu.getByRole('button', { name: 'کاربران', exact: true }).click();
  await wide.getByRole('button', { name: 'ثبت کاربر جدید', exact: true }).click();
  const newAccount = wide.getByRole('dialog', { name: 'ثبت کاربر جدید', exact: true });
  await newAccount.getByLabel('نام کاربری ورود', { exact: true }).fill('ui-created');
  await newAccount.getByLabel('رمز اولیه', { exact: true }).fill('A-Demo-Password-123');
  await newAccount.getByRole('textbox', { name: /نام نمایشی/ }).fill('کاربر جدید تمرین');
  await newAccount.getByRole('button', { name: 'ذخیرهٔ حساب', exact: true }).click();
  await newAccount.waitFor({ state: 'hidden' });
  const savedAccount = wide
    .getByRole('list', { name: 'فهرست کاربران' })
    .getByRole('listitem')
    .filter({ hasText: 'ui-created' });
  await savedAccount.getByText('بدون دسترسی به حجره', { exact: true }).waitFor();
  await savedAccount.getByRole('button', { name: 'ویرایش حساب', exact: true }).click();
  const editAccount = wide.getByRole('dialog', { name: 'ویرایش حساب', exact: true });
  await editAccount.getByRole('textbox', { name: /نام نمایشی/ }).fill('کاربر ویرایش‌شده');
  await editAccount.getByRole('button', { name: 'ذخیرهٔ حساب', exact: true }).click();
  await savedAccount.getByText('کاربر ویرایش‌شده', { exact: true }).waitFor();
  await wideOwnerMenu.getByRole('button', { name: 'اعضا و دسترسی‌ها', exact: true }).click();
  await wide.getByRole('combobox', { name: 'نام کاربری عضو', exact: true }).waitFor();
  assert.equal(await wide.getByRole('textbox', { name: 'عنوان سال مالی' }).count(), 0);
  await pickChoice(
    wide.getByRole('combobox', { name: 'نام کاربری عضو', exact: true }),
    'ui-member',
    'click',
  );
  await pickChoice(
    wide.getByRole('combobox', { name: 'نقش عضو', exact: true }),
    'انباردار',
    'click',
  );
  await wide.getByRole('button', { name: 'ثبت دسترسی' }).click();
  await wide
    .getByRole('list', { name: 'فهرست اعضای حجره' })
    .getByText('ui-member', { exact: true })
    .waitFor();
  await wide.getByRole('button', { name: 'خروج', exact: true }).click();
  await wide.getByRole('heading', { name: /ورود به حجره‌بان|ایجاد حساب کاربری/ }).waitFor();
  await signIn('ui-member', 'A-Demo-Password-123');
  await newOrg.waitFor();
  assert.equal(await wide.locator('[data-org="demo-market"]').count(), 0);
  await newOrg.click();
  await wide.getByRole('button', { name: /سال حجرهٔ مستقل/ }).click();
  await wide.locator('m-workspace-dashboard #workspace-title').waitFor();
  await wide.getByText('پیاز خرید تمرین', { exact: true }).waitFor();
  await chamberSign.getByText(/غرفه.*۱۱۵/).waitFor();
  assert.equal(await wide.locator('#dash-chamber-summary').count(), 0);
  assert.equal(await wide.getByText('آدرس ساختگی فقط سازنده', { exact: true }).count(), 0);
  const staffChamber = await wide.evaluate(async () => {
    const identity = await (await fetch('/api/me')).json();
    return (
      await fetch('/api/dashboard/chamber', {
        headers: { 'X-Midaan-Context': identity.contextToken },
      })
    ).json();
  });
  assert.equal(staffChamber.name, 'حجرهٔ مستقل تهران');
  assert(!('privateDetails' in staffChamber));
  assert.equal(await wide.locator('.nav-owner-tools').count(), 0);
  assert.equal(await wide.getByRole('button', { name: 'تنظیمات سازنده', exact: true }).count(), 0);
  const ownerAccess = await wide.evaluate(async () => {
    const profile = await (await fetch('/api/me')).json();
    return (await fetch('/api/owner/organizations/' + profile.organization.id)).status;
  });
  assert.equal(ownerAccess, 403);
  assert.equal(
    await wide.getByRole('heading', { name: 'سررسید چک‌های هفت روز آینده', exact: true }).count(),
    0,
  );
  await wide
    .getByRole('list', { name: 'یادداشت‌های شخصی اخیر' })
    .getByText('هنوز یادداشتی در این دفتر ثبت نشده است.', { exact: true })
    .waitFor();
  await desktop.close();
  assert.deepEqual(errors, []);
  console.log(
    'Mobile Chromium: dashboard, saved currency and words preferences, toman sale, landing → dashboard, charts and recent invoice drill-down, localized typing/paste and caret, self-hosted Yekan Bakh FaNum as the default face with Abar FaNum still selectable, all local weights, print, and Font Awesome Pro webfonts, party and settlement; motion, overlay geometry, grouped navigation and role-filtered actions; no external API.',
  );
} catch (e) {
  console.error(errors);
  throw e;
} finally {
  await browser.close();
  await new Promise((r) => server.close(r));
}
