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
 const ctx=await browser.newContext({viewport:{width:1440,height:940},hasTouch:true});
 const page=await ctx.newPage();page.setDefaultTimeout(16000);
 page.on('pageerror',err=>errors.push(String(err)));
 await page.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
 await page.goto(url);
 await page.locator('[data-org="demo-market"]').click();
 await page.getByRole('button',{name:'ورود برای تنظیم سال مالی',exact:true}).click();
 await page.getByRole('heading',{name:'حجرهٔ نمونه',exact:true,level:1}).waitFor();
 const workspace=page.locator('m-workspace-dashboard');
 assert.equal(await workspace.getByText('داشبورد',{exact:true}).count(),0);
 await workspace.getByText(/تالار.*۰۱/).waitFor();
 await workspace.getByText(/غرفه.*۰۷/).waitFor();
 await workspace.getByRole('region',{name:'خلاصهٔ امروز'}).waitFor();
 for(const [width,height] of [[1440,940],[1024,720],[393,820],[360,800]]){
  await page.setViewportSize({width,height});
  const closeNav=page.getByRole('button',{name:'بستن منوی اصلی',exact:true});
  if(width<700&&await closeNav.isVisible())await closeNav.click();
  const metrics=await page.locator('.desk-overview').evaluate(el=>{
   const children=[...el.querySelector('.desk-overview-grid').children];
   return {hero:el.getBoundingClientRect().height,rows:children.map(c=>c.getBoundingClientRect().top),
    overflow:document.documentElement.scrollWidth>window.innerWidth,summary:document.querySelector('.dash-kpis').getBoundingClientRect().top};
  });
  assert.equal(metrics.overflow,false,JSON.stringify({width,metrics}));
  assert(metrics.hero<=(width>=701?220:300),JSON.stringify({width,metrics}));
  assert(metrics.summary<height-100,JSON.stringify({width,metrics}));
  assert.equal(metrics.rows[0]===metrics.rows[1],width>=701);
  if(process.env.MIDAAN_DESK_SHOTS&&(width===1440||width===360)){
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:join(process.env.MIDAAN_DESK_SHOTS,'desk-'+width+'.png')});
  }
 }
 await page.locator('#dash-chamber-summary').tap();
 await workspace.getByText('آدرس نمونه: میدان بار تمرینی، تالار یک',{exact:true}).waitFor();
 assert(await workspace.getByRole('button',{name:'مدیریت پروندهٔ حجره',exact:true}).isVisible());
 await workspace.getByRole('button',{name:'ثبت فاکتور جدید',exact:true}).tap();
 const sale=page.getByRole('dialog',{name:'فاکتور فروش جدید',exact:true});
 await sale.waitFor();
 await page.keyboard.press('Escape');
 await sale.waitFor({state:'hidden'});
 assert.deepEqual(errors,[]);
 console.log('Desk layout passed: four widths, name as heading, above-fold totals, mobile invoice and creator contact controls.');
}finally{await browser.close();await new Promise(r=>server.close(r));}
