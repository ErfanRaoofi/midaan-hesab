import { chromium } from 'playwright-core';
import lambdaChrome from '@sparticuz/chromium';
import assert from 'node:assert/strict';
const base=process.env.MIDAAN_RELEASE_TEST_URL;
if (!base) throw Error('Run using the isolated release test database.');
const browser=await chromium.launch({executablePath:process.env.CHROMIUM??await lambdaChrome.executablePath(),
 headless:true,args:[...lambdaChrome.args,'--no-sandbox','--disable-dev-shm-usage']});
try {
 for(const width of [1440,390]){
  const context=await browser.newContext({viewport:{width,height:900}});
  const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
  await page.goto(base);
  await page.locator('.header-cta').click();
  await page.waitForURL('**/app/login');
  await page.getByLabel('نام کاربری').fill('admin');
  await page.getByLabel('رمز عبور',{exact:true}).fill(process.env.MIDAAN_TEST_PASSWORD);
  await page.getByRole('button',{name:'ورود به میز کار'}).click();
  await page.getByRole('button',{name:'تنظیمات سازنده',exact:true}).click();
  await page.getByRole('button',{name:'تاریخچهٔ انتشار',exact:true}).click();
  await page.getByRole('heading',{name:'نسخهٔ در حال اجرا در همین محیط'}).waitFor();
  assert.match(await page.locator('.release-current').innerText(),/زمان ساخت/);
  const eventCount=await page.locator('section[aria-labelledby="release-events-title"] li.release-event').count();
  assert(eventCount>=4);
  await page.getByLabel('نوع رویداد').selectOption('published');
  assert.equal(await page.locator('section[aria-labelledby="release-events-title"] li.release-event').count(),1);
  await page.getByLabel('جست‌وجو در سوابق و تغییرات').fill('ناموجود-نسخه-آزمایشی');
  assert.equal(await page.locator('section[aria-labelledby="release-events-title"] li.release-event').count(),0);
  await page.getByLabel('جست‌وجو در سوابق و تغییرات').fill('');
  await page.getByLabel('نوع رویداد').selectOption('all');
  const button=page.getByRole('button',{name:'ثبت استقرار تأییدشده',exact:true});
  if(await button.isVisible()){
   await button.click();
   const dialog=page.getByRole('dialog',{name:'استقرار تأییدشده',exact:true});
   await dialog.waitFor();
   assert(await dialog.getByRole('button',{name:'تأیید و ثبت سابقه'}).isDisabled());
   await dialog.getByRole('checkbox').check();
   await dialog.getByRole('button',{name:'تأیید و ثبت سابقه'}).click();
   await page.getByRole('status').filter({hasText:'سابقه ثبت شد'}).waitFor();
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  assert.deepEqual(errors,[]);
  await context.close();
  console.log('Release history browser passed:',width);
 }
} finally {await browser.close();}
