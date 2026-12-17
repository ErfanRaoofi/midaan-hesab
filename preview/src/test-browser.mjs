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
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.sql':'text/plain; charset=utf-8','.wasm':'application/wasm'};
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
 await page.getByRole('button',{name:'پر کردن فاکتور نمونه'}).tap();
 await page.waitForFunction(()=>document.querySelector('input[aria-label="نرخ ردیف 1"]')?.value==='۸۵٬۰۰۰');
 await page.getByRole('textbox',{name:'نرخ ردیف 1',exact:true}).fill('۸۵٬۰۰۰٫۱');
 await page.locator('.live-total').getByText('۲۱۲٬۵۰۰٫۳ تومان',{exact:true}).first().waitFor();
 await page.getByRole('button',{name:/ثبت قطعی/}).tap();
 await page.getByRole('heading',{name:'فاکتور فروش',level:2,exact:true}).waitFor();
 assert.match(await page.locator('#print-area').innerText(),/۲۱۲٬۵۰۰٫۳ تومان/);
 assert.match(await page.locator('#print-area').innerText(),/دویست و دوازده هزار و پانصد تومان و سه ریال/);
 await page.getByRole('button',{name:'بستن فرم'}).tap();
 const go=async name=>{await page.getByRole('button',{name:'باز یا بسته کردن منو'}).tap();await page.getByRole('navigation',{name:'منوی اصلی'}).getByRole('button',{name,exact:false}).tap();await page.getByRole('heading',{name,exact:true}).waitFor();};
 await go('طرف‌حساب‌ها');
 await page.getByRole('button',{name:/طرف حساب جدید/}).tap();
 await page.getByRole('textbox',{name:'نام',exact:true}).fill('خریدار آزمایشی مرورگر');
 await page.getByRole('button',{name:/ثبت قطعی/}).tap();
 await page.getByText('خریدار آزمایشی مرورگر',{exact:true}).waitFor();
 await go('صافی صاحب‌بار');
 await page.getByRole('button',{name:/صافی جدید/}).tap();
 await page.getByRole('button',{name:'فهرست صاحب‌بار'}).tap();
 await page.getByRole('option',{name:'صاحب‌بار نمونهٔ سرو'}).tap();
 await page.getByRole('textbox',{name:/کارمزد به صدم درصد/}).fill('۸۰۰');
 await page.getByRole('button',{name:/ثبت قطعی/}).tap();
 await page.getByRole('heading',{name:/صافی صاحب‌بار ·/}).waitFor();
 assert.match(await page.locator('#print-area').innerText(),/۸۶۰٬۲۰۰٫۳ تومان/);
 assert.deepEqual(errors,[]);
 console.log('Mobile Chromium: dashboard, saved currency and words preferences, toman sale, party and settlement; no external API.');
}catch(e){console.error(errors);throw e;}finally{await browser.close();await new Promise(r=>server.close(r));}
