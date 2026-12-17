import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {extname,join,normalize,resolve,sep} from 'node:path';
import assert from 'node:assert/strict';
const app=resolve(process.argv[2]??'../midaan');
const root=resolve(process.argv[3]??'dist');
const require=createRequire(join(app,'test-db','package.json'));
const {chromium}=require('playwright-core');
const lambda=require('@sparticuz/chromium').default;
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.sql':'text/plain; charset=utf-8','.wasm':'application/wasm','.woff2':'font/woff2'};
const server=createServer(async(req,res)=>{
 const path=new URL(req.url,'http://127.0.0.1').pathname;
 if(!path.startsWith('/training/')){res.writeHead(404).end();return;}
 const file=resolve(root,'.'+normalize(path.slice('/training'.length)||'/')+(path==='/training/'?'index.html':''));
 if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{res.writeHead(200,{'Content-Type':MIME[extname(file)]??'application/octet-stream'}).end(await readFile(file));}
 catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base='http://127.0.0.1:'+server.address().port;
const browser=await chromium.launch({executablePath:await lambda.executablePath(),headless:true,args:[...lambda.args,'--no-sandbox','--disable-dev-shm-usage']});
const errors=[];
try{
 const ctx=await browser.newContext({viewport:{width:393,height:820},hasTouch:true,isMobile:true});
 const page=await ctx.newPage();page.setDefaultTimeout(20000);
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.route('**/*',r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
 await page.goto(base+'/training/');
 await page.getByRole('heading',{name:'داشبورد',exact:true}).waitFor();
 const motion=el=>({name:getComputedStyle(el).animationName,seconds:parseFloat(getComputedStyle(el).animationDuration)});
 const grid=page.getByRole('region',{name:'خلاصهٔ امروز'});
 assert.equal(await grid.evaluate(el=>getComputedStyle(el).display),'grid');
 assert.deepEqual(await page.locator('.dash-toolbar').evaluate(el=>[getComputedStyle(el).display,getComputedStyle(el).flexWrap]),['flex','wrap']);
 const dashboardMotion=await grid.evaluate(motion);
 assert.equal(dashboardMotion.name,'midaan-fade-in');assert(dashboardMotion.seconds>0&&dashboardMotion.seconds<=0.2);
 const fonts=await page.evaluate(async()=>{
  const ready=await Promise.all([document.fonts.load('400 14px Vazir','وزیر ۱۲۳'),document.fonts.load('700 14px Vazir','وزیر ۱۲۳')]);
  return {family:getComputedStyle(document.body).fontFamily,loaded:ready.map(list=>list.some(f=>f.family==='Vazir'&&f.status==='loaded'))};
 });
 assert.match(fonts.family,/^Vazir/);assert.deepEqual(fonts.loaded,[true,true]);
 await page.getByRole('button',{name:'تنظیمات نمایش'}).tap();
 const unit=page.getByLabel('واحد مبلغ',{exact:true});
 await unit.selectOption('toman');
 assert.match(await page.locator('.currency-example').innerText(),/۱٬۲۳۴٬۵۶۷٫۸ تومان/);
 assert.match(await page.locator('.currency-example').innerText(),/هشت ریال/);
 await page.getByRole('checkbox',{name:'نمایش مبلغ به حروف'}).uncheck();
 await page.locator('.currency-example .amount-spelling').waitFor({state:'hidden',timeout:3000});
 await page.getByRole('checkbox',{name:'نمایش مبلغ به حروف'}).check();
 await page.locator('.currency-example .amount-spelling').waitFor();
 await page.reload();
 await page.getByRole('heading',{name:'داشبورد',exact:true}).waitFor();
 await page.getByText('۷۲۲٬۵۰۰',{exact:false}).first().waitFor();
 await page.locator('.quick-pages').getByRole('button',{name:'فروش روزانه',exact:true}).tap();
 await page.getByRole('heading',{name:'فروش روزانه'}).waitFor();
 await page.getByRole('button',{name:/فاکتور جدید/}).tap();
 const drawer=page.getByRole('region',{name:'فاکتور فروش جدید'});
 assert.deepEqual(await drawer.evaluate(motion),{name:'midaan-drawer-in',seconds:.18});
 await page.waitForFunction(()=>!document.querySelector('.drawer')?.getAnimations().some(a=>a.playState==='running'));
 const buyerInput=page.getByRole('combobox',{name:'خریدار',exact:true});
 const buyerToggle=page.getByRole('button',{name:'فهرست خریدار'});
 const buyerList=page.getByRole('listbox',{name:'خریدار'});
 const formLayout=()=>page.locator('.drawer-body').evaluate(el=>({
  scrollHeight:el.scrollHeight,scrollTop:el.scrollTop,fields:[...el.querySelectorAll('.fields input')].map(i=>i.getBoundingClientRect().top)
 }));
 const beforeOpen=await formLayout();
 await buyerToggle.tap();
 assert.deepEqual(await buyerList.evaluate(motion),{name:'midaan-pop-in',seconds:.12});
 await page.waitForFunction(()=>!document.querySelector('.options:popover-open')?.getAnimations().some(a=>a.playState==='running'));
 assert.deepEqual(await formLayout(),beforeOpen,'overlay should not reflow or scroll the form');
 assert(await buyerList.evaluate(el=>{
  const option=el.querySelector('[role=option]');
  if(!option)return false;
  const r=option.getBoundingClientRect();
  return el.matches(':popover-open')&&el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
 }),'first option must receive input above underlying fields');
 await buyerList.getByRole('option').first().tap();
 await buyerList.waitFor({state:'hidden'});
 await buyerInput.focus();
 await buyerInput.press('ArrowDown');
 await buyerList.waitFor();
 await buyerInput.press('Escape');
 await buyerList.waitFor({state:'hidden'});
 assert(await drawer.isVisible(),'Escape in the list must not dismiss the form');
 await page.getByRole('button',{name:'پر کردن فاکتور نمونه'}).tap();
 await page.waitForFunction(()=>document.querySelector('input[aria-label="نرخ ردیف 1"]')?.value==='۸۵٬۰۰۰');
 const price=page.getByRole('textbox',{name:'نرخ ردیف 1',exact:true});
 const weight=page.getByRole('textbox',{name:'وزن ردیف 1',exact:true});
 assert.equal(await weight.inputValue(),'۲٫۵');
 await price.fill('');
 await price.pressSequentially('85000.1');
 assert.equal(await price.inputValue(),'۸۵۰۰۰٫۱');
 await price.evaluate(el=>el.setSelectionRange(1,2));
 await page.keyboard.insertText('٥');
 assert.equal(await price.inputValue(),'۸۵۰۰۰٫۱');
 assert.equal(await price.evaluate(el=>el.selectionStart),2);
 assert.match(await price.evaluate(el=>getComputedStyle(el).fontFamily),/^Vazir/);
 await weight.focus();
 assert.equal(await price.inputValue(),'۸۵٬۰۰۰٫۱');
 const received=page.getByRole('textbox',{name:'دریافت نقدی (تومان)',exact:true});
 await received.fill('0.٠');
 assert.equal(await received.inputValue(),'۰٫۰');
 await page.locator('.live-total').getByText('۲۱۲٬۵۰۰٫۳ تومان',{exact:true}).first().waitFor();
 await page.getByRole('button',{name:/ثبت قطعی/}).tap();
 await page.getByRole('heading',{name:'فاکتور فروش',level:2,exact:true}).waitFor();
 assert.match(await page.locator('#print-area').innerText(),/۲۱۲٬۵۰۰٫۳ تومان/);
 assert.match(await page.locator('#print-area').innerText(),/دویست و دوازده هزار و پانصد تومان و سه ریال/);
 await page.emulateMedia({media:'print'});
 assert.match(await page.locator('#print-area').evaluate(el=>getComputedStyle(el).fontFamily),/^Vazir/);
 assert.equal((await page.locator('.drawer').evaluate(motion)).name,'none');
 await page.emulateMedia({media:'screen'});
 await page.getByRole('button',{name:'بستن فرم'}).tap();
 const topNav=page.getByRole('navigation',{name:'منوی اصلی'});
 const menuToggle=page.getByRole('button',{name:'باز یا بسته کردن منو'});
 const expand=async name=>{
  await topNav.waitFor();
  const group=topNav.getByRole('button',{name,exact:true});
  if(await group.getAttribute('aria-expanded')!=='true')await group.tap();
  const submenu=topNav.getByRole('list',{name,exact:true});
  await submenu.waitFor();
  assert.equal(await group.getAttribute('aria-expanded'),'true');
  return submenu;
 };
 const go=async (name,group)=>{
  if(await menuToggle.getAttribute('aria-expanded')!=='true')await menuToggle.tap();
  const submenu=await expand(group);
  await submenu.getByRole('button',{name,exact:true}).tap();
  await page.getByRole('heading',{name,exact:true}).waitFor();
  assert.equal(await menuToggle.getAttribute('aria-expanded'),'false');
 };
 await menuToggle.tap();
 await topNav.waitFor();
 assert.deepEqual(await topNav.locator('.nav-group-toggle').allTextContents().then(labels=>labels.map(s=>s.trim().replace(/^[◇◫▧▦▱⇄≋▥⚙] */,'').replace(/ *[⌄‹]$/,''))),
  ['تعاریف','دفتر روزانه','حسابداری','بخش سردخانه','بانک','باربارکن','صافی و فاکتور','گزارشات حسابداری','امکانات']);
 const banking=await expand('بانک');
 assert.deepEqual(await banking.getByRole('button').allTextContents().then(labels=>labels.map(s=>s.trim().replace(/^[•＋] */,''))),
  ['چک‌ها','ثبت چک','تغییر وضعیت چک']);
 await expand('حسابداری');
 assert.equal(await topNav.getByRole('button',{name:'بانک',exact:true}).getAttribute('aria-expanded'),'false');
 await topNav.getByRole('button',{name:'سند افتتاحیه',exact:true}).tap();
 await page.getByRole('heading',{name:'ثبت سند مالی',exact:true}).waitFor();
 await page.waitForFunction(()=>document.querySelector('input[aria-label="نوع سند"]')?.value==='افتتاحیه');
 await page.getByRole('button',{name:'بستن فرم'}).tap();
 await menuToggle.tap();
 await (await expand('صافی و فاکتور')).getByRole('button',{name:'فهرست فاکتورها',exact:true}).tap();
 await page.getByRole('heading',{name:'فروش روزانه',exact:true}).waitFor();
 await menuToggle.tap();
 await topNav.waitFor();
 assert.equal(await topNav.getByRole('button',{name:'فهرست فاکتورها',exact:true}).getAttribute('aria-current'),'page');
 await page.getByRole('button',{name:'بستن منوی اصلی'}).tap();
 await topNav.waitFor({state:'hidden'});
 await go('طرف‌حساب‌ها','تعاریف');
 await page.getByRole('button',{name:/طرف حساب جدید/}).tap();
 await page.getByRole('textbox',{name:'نام',exact:true}).fill('خریدار آزمایشی مرورگر');
 const phone=page.getByRole('textbox',{name:'تلفن',exact:true});
 await phone.fill('09١۲3456789');
 assert.equal(await phone.inputValue(),'۰۹۱۲۳۴۵۶۷۸۹');
 await page.getByRole('button',{name:/ثبت قطعی/}).tap();
 await page.getByRole('row').filter({hasText:'خریدار آزمایشی مرورگر'}).getByText('۰۹۱۲۳۴۵۶۷۸۹',{exact:true}).waitFor();
 await go('صافی صاحب‌بار','صافی و فاکتور');
 await page.getByRole('button',{name:/صافی جدید/}).tap();
 await page.getByRole('button',{name:'فهرست صاحب‌بار'}).tap();
 await page.getByRole('option',{name:'صاحب‌بار نمونهٔ سرو'}).tap();
 await page.getByRole('textbox',{name:/کارمزد به صدم درصد/}).fill('۸۰۰');
 await page.getByRole('button',{name:/ثبت قطعی/}).tap();
 await page.getByRole('heading',{name:/صافی صاحب‌بار ·/}).waitFor();
 assert.match(await page.locator('#print-area').innerText(),/۸۶۰٬۲۰۰٫۳ تومان/);
 await page.getByRole('button',{name:'بستن فرم'}).tap();
 await page.emulateMedia({reducedMotion:'reduce'});
 await go('فروش روزانه','دفتر روزانه');
 // Ensure the stock list is taller than the space below its anchor.
 const inserted=await page.evaluate(async()=>{
  const owners=await (await fetch('/api/data/parties')).json();
  const products=await (await fetch('/api/data/products')).json();
  const owner=owners.find(row=>row.name==='صاحب‌بار نمونهٔ سرو').id;
  const product=products[0].id;
  const results=[];
  for(let i=0;i<4;i++)results.push((await fetch('/api/op/lot',{
   method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()},
   body:JSON.stringify({kind:'consignment',owner,product,warehouse:0,grams:100000,lotRef:'overlay-'+i})
  })).status);
  return results;
 });
 assert.deepEqual(inserted,[201,201,201,201]);
 const newInvoice=page.getByRole('button',{name:/فاکتور جدید/});
 await newInvoice.tap();
 assert.deepEqual(await drawer.evaluate(motion),{name:'none',seconds:0});
 assert.equal(await newInvoice.evaluate(el=>getComputedStyle(el).transitionDuration),'0s');
 await page.getByRole('button',{name:'فهرست خریدار'}).tap();
 assert.equal((await page.getByRole('listbox',{name:'خریدار'}).evaluate(motion)).name,'none');
 await page.getByRole('button',{name:'فهرست خریدار'}).tap();
 await page.setViewportSize({width:393,height:460});
 // Place the stock field near the clipped bottom of the scrolling drawer.
 const stock=page.getByRole('button',{name:'فهرست بار ردیف 1',exact:true});
 await stock.evaluate(el=>{
  const scroller=el.closest('.drawer-body');
  scroller.scrollTop+=el.getBoundingClientRect().bottom-(scroller.getBoundingClientRect().bottom-5);
 });
 const stockList=page.getByRole('listbox',{name:'بار ردیف 1',exact:true});
 await stock.tap();
 const place=await stockList.evaluate(el=>{
  const r=el.getBoundingClientRect();
  return {top:r.top,bottom:r.bottom,viewport:visualViewport.height};
 });
 const stockAnchor=await stock.boundingBox();
 assert(place.top>=0&&place.bottom<=place.viewport&&place.bottom<=stockAnchor.y,JSON.stringify({place,stockAnchor}));
 await stockList.getByRole('option').first().tap();
 await stockList.waitFor({state:'hidden'});
 page.once('dialog',d=>d.accept());
 await page.getByRole('button',{name:'بستن فرم'}).tap();
 await menuToggle.tap();
 await page.getByRole('button',{name:'خروج',exact:true}).tap();
 await page.getByRole('textbox',{name:'نام کاربری'}).fill('demo-warehouse');
 await page.getByLabel('رمز عبور',{exact:true}).fill('Demo-Midaan-1405');
 await page.getByRole('button',{name:'ورود به میز کار'}).tap();
 await page.getByRole('heading',{name:'داشبورد',exact:true}).waitFor();
 await menuToggle.tap();
 await topNav.waitFor();
 assert.equal(await topNav.getByRole('button',{name:'حسابداری',exact:true}).count(),0);
 assert.equal(await topNav.getByRole('button',{name:'بانک',exact:true}).count(),0);
 assert.equal(await topNav.getByRole('button',{name:'صافی و فاکتور',exact:true}).count(),0);
 const warehouse=await expand('باربارکن');
 assert.equal(await warehouse.getByRole('button',{name:'ارسال بار',exact:true}).count(),1);
 assert.equal(await warehouse.getByRole('button',{name:'ثبت نتیجهٔ ارسال',exact:true}).count(),0);
 assert.deepEqual(errors,[]);
 console.log('Mobile Chromium: dashboard, saved currency and words preferences, toman sale, localized typing/paste and caret, self-hosted Vazir (regular, bold, print), party and settlement; motion, overlay geometry, grouped navigation and role-filtered actions; no external API.');
}catch(e){console.error(errors);throw e;}finally{await browser.close();await new Promise(r=>server.close(r));}
