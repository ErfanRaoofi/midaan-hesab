import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {serveTraining} from '../serve-local.mjs';
const root=resolve(process.argv[2]??'.');
const output=resolve(process.argv[3]??'preview/dist');
const require=createRequire(join(root,'test-db','package.json'));
const {chromium}=require('playwright-core');
const lambda=require('@sparticuz/chromium').default;
const {url,server}=await serveTraining(output,0);
const browser=await chromium.launch({executablePath:await lambda.executablePath(),headless:true,args:[...lambda.args,'--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
try{
 const phone=await browser.newContext({viewport:{width:360,height:800},hasTouch:true,isMobile:true});
 const page=await phone.newPage();
 page.setDefaultTimeout(25000);
 page.on('pageerror',err=>errors.push(String(err)));
 await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
 const heading=(name)=>page.getByRole('heading',{name,exact:true,level:1});
 const button=(name)=>page.getByRole('button',{name,exact:true});
 const state=()=>page.locator('.selection-steps [aria-current=step]');
 const noOverflow=()=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth);
 async function apiCalls(operation){
  return page.evaluate(async operation=>{
   async function api(path,body,options={}){
    const res=await fetch('/api/'+path,{method:body===undefined?'GET':'POST',
     ...(body===undefined?{}:{body:JSON.stringify(body)}),
     headers:{'Content-Type':'application/json',...(options.context?{'X-Midaan-Context':options.context}:{}),
      ...(options.op?{'Idempotency-Key':crypto.randomUUID()}:{})}});
    const content=await res.json();
    if(!res.ok)throw Error(path+' '+res.status+' '+JSON.stringify(content));
    return content;
   }
   if(operation==='fiscal'){
    const identity=await api('me');
    const id=identity.organization.id;
    const {today}= (await api('context/years')).status;
    const yearPath='owner/organizations/'+id+'/years';
    await api('owner/organizations/'+id+'/members',{username:'demo-seller',role:'seller'});
    const older=await api(yearPath,{name:'بایگانی 1404',starts:today,ends:today});
    const setup=await api('context/year',{id:null});
    await api('op/fiscalActivate',{year:older.id},{context:setup.contextToken,op:true});
    const old=await api('context/year',{id:String(older.id)});
    await api('op/closeDay',{note:'پایان روز نمونه'},{context:old.contextToken,op:true});
    await api('op/fiscalClose',{year:older.id,reason:'پایان دورهٔ نمونه'},{context:old.contextToken,op:true});
    const tomorrow=new Date(today+'T12:00Z');tomorrow.setUTCDate(tomorrow.getUTCDate()+1);
    const next=await api(yearPath,{name:'دورهٔ آینده 1406',starts:tomorrow.toISOString().slice(0,10),ends:tomorrow.toISOString().slice(0,10)});
    await api('context/organization',{id});
    return {older:String(older.id),next:String(next.id)};
   }
   const ids=[];
   for(const name of ['حجرهٔ بهار','حجرهٔ درختستان','حجرهٔ سبز','حجرهٔ آزمون']){
    ids.push((await api('organizations',{name})).id);
   }
   return ids;
  },operation);
 }
 await page.goto(url);
 await heading('انتخاب حجره').waitFor();
 assert.equal((await state().innerText()).includes('حجره'),true);
 assert(await noOverflow());
 assert.equal(await button('تنظیمات سازنده').count(),1);
 await page.locator('[data-org="demo-market"]').tap();
 await heading('انتخاب سال مالی').waitFor();
 await page.waitForFunction(()=>document.activeElement?.id==='selection-title');
 assert.equal((await state().innerText()).includes('سال مالی'),true);
 assert(await noOverflow());
 await button('بازگشت به فهرست حجره‌ها').tap();
 await heading('انتخاب حجره').waitFor();
 await page.setViewportSize({width:1060,height:670});
 assert(await noOverflow());
 assert(await page.locator('.selection-guide').isVisible());
 const ids=await apiCalls('organizations');
 // Re-enter the actual onboarding UI to fetch the new fixture memberships.
 await button('خروج').click();
 await heading('ورود به حجره‌بان').waitFor();
 await page.getByLabel('نام کاربری',{exact:true}).fill('demo-admin');
 await page.getByLabel('رمز عبور',{exact:true}).fill('Demo-Midaan-1405');
 await button('ورود به میز کار').click();
 await heading('انتخاب حجره').waitFor();
 const search=page.getByRole('textbox',{name:'جست‌وجوی حجره'});
 await search.fill('درختستان');
 await page.waitForFunction(()=>document.querySelectorAll('[data-org]').length===1);
 assert.equal(await page.locator('[data-org]').getAttribute('data-org'),ids[1]);
 await search.fill('نباید پیدا شود');
 await page.getByText('حجره‌ای با این نام پیدا نشد.',{exact:true}).waitFor();
 await button('پاک‌کردن جست‌وجو').click();
 await page.waitForFunction(()=>document.querySelectorAll('[data-org]').length===5);
 const alternate=page.locator('[data-org="'+ids[0]+'"]');
 await alternate.focus();
 await page.keyboard.press('Enter');
 await heading('انتخاب سال مالی').waitFor();
 await page.getByText('برای این حجره هنوز سال مالی تعریف نشده است.',{exact:true}).waitFor();
 await button('ورود برای تنظیم سال مالی').waitFor();
 const f=await apiCalls('fiscal');
 await button('بازگشت به فهرست حجره‌ها').click();
 await alternate.click();
 await heading('انتخاب سال مالی').waitFor();
 const archive=page.locator('[data-year="'+f.older+'"]');
 const future=page.locator('[data-year="'+f.next+'"]');
 assert.equal(await archive.getAttribute('data-year-mode'),'archive');
 await archive.getByText('بایگانی ۱۴۰۴',{exact:true}).waitFor();
 assert(await future.isDisabled());
 assert(await noOverflow());
 await archive.click();
 await heading('بایگانی سال مالی').waitFor();
 assert.equal(await button('ثبت فاکتور جدید').count(),0);
 await button('تغییر سازمان یا سال').click();
 await button('خروج').click();
 await heading('ورود به حجره‌بان').waitFor();
 await page.getByLabel('نام کاربری',{exact:true}).fill('demo-seller');
 await page.getByLabel('رمز عبور',{exact:true}).fill('Demo-Midaan-1405');
 await button('ورود به میز کار').click();
 await alternate.click();
 await heading('انتخاب سال مالی').waitFor();
 assert(await archive.isDisabled());
 assert.equal(await button('تنظیمات سازنده').count(),0);
 assert.deepEqual(errors,[]);
 console.log('Workspace entry passed: 360px touch, 1060px keyboard, real demo chamber search, Jalali dates, archive/role isolation and disabled future year.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
