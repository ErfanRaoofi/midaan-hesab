import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

const base=process.env.MIDAAN_TEST_URL;
const secret=process.env.MIDAAN_TEST_PASSWORD;
const platformUser=process.env.MIDAAN_TEST_PLATFORM_USER??'admin';

function browserSession(){
 let cookie='',contextToken=null;
 async function call(path,{body,context=contextToken,idempotencyKey}={}){
  const res=await fetch(base+'/api/'+path,{
   method:body===undefined?'GET':'POST',
   headers:{
    ...(cookie?{Cookie:cookie}:{}),
    ...(context?{'X-Midaan-Context':context}:{}),
    ...(body===undefined?{}:{'Content-Type':'application/json'}),
    ...(idempotencyKey?{'Idempotency-Key':idempotencyKey}:{})
   },
   body:body===undefined?undefined:JSON.stringify(body)
  });
  const session=res.headers.get('set-cookie');
  if(session)cookie=session.split(';',1)[0];
  const text=await res.text();
  let data;
  try{data=JSON.parse(text);}catch{data=text;}
  return {status:res.status,data};
 }
 async function checked(path,status,opts){
  const res=await call(path,opts);
  assert.equal(res.status,status,path+': '+JSON.stringify(res.data));
  return res.data;
 }
 const get=(path,opts)=>checked(path,200,opts);
 const post=(path,body,opts)=>checked(path,201,{...opts,body});
 return {
  call,get,post,
  token:()=>contextToken,
  selectOrg:async id=>{
   const info=await post('context/organization',{id});
   assert.equal(info.organization.id,id);
   assert.equal(info.period,null);
   contextToken=null;
   return info.organization;
  },
  selectYear:async id=>{
   const info=await post('context/year',{id});
   assert.equal(typeof info.contextToken,'string');
   assert(info.contextToken.length>0);
   contextToken=info.contextToken;
   return info;
  },
  op:(action,body,key=randomUUID())=>post('op/'+action,body,{idempotencyKey:key})
 };
}
const assertDenied=(response,label)=>{
 assert([400,401,403,404,409].includes(response.status),label+': '+JSON.stringify(response));
};
function assertIdentity(identity,username,admin){
 assert.equal(identity.username,username);
 assert.equal(identity.platformAdmin,admin);
 assert.equal(identity.organization,null);
 assert.equal(identity.period,null);
 assert.equal(identity.contextToken,null);
}
const offset=(day,n)=>new Date(Date.parse(day+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);

test('PostgreSQL: sign-up, isolated organizations, role/year activation and archive', {skip:!base||!secret},async()=>{
 const suffix=randomUUID().slice(0,8);
 const platform=browserSession(),member=browserSession(),tenantAdmin=browserSession(),anonymous=browserSession();
 const username='tenant-'+suffix,administrator='tenant-admin-'+suffix,password='Tenant-fixture-'+suffix+'!';
 assertDenied(await anonymous.call('data/parties'),'anonymous business data');
 assertIdentity(await platform.post('login',{username:platformUser,password:secret}),platformUser,true);
 assertIdentity(await member.post('register',{username,password}),username,false);
 assertIdentity(await tenantAdmin.post('register',{username:administrator,password}),administrator,false);
 assert.deepEqual(await member.get('organizations'),[],'registration must not create membership');
 assertDenied(await member.call('organizations',{body:{name:'غیرمجاز '+suffix}}),'non-platform create organization');

 const orgA=await platform.post('organizations',{name:'سازمان الف '+suffix});
 const orgB=await platform.post('organizations',{name:'سازمان ب '+suffix});
 const hidden=await platform.post('organizations',{name:'سازمان بدون عضویت '+suffix});
 assert.equal(typeof orgA.id,'string');
 assert.equal(typeof orgB.id,'string');
 assert.notEqual(orgA.id,orgB.id);
 assert.notEqual(orgA.id,hidden.id);
 assert.equal(orgA.role,'admin');
 assertDenied(await member.call('context/organization',{body:{id:orgA.id}}),'unassigned organization');
 const allowed=(await platform.get('organizations')).map(o=>o.id);
 assert(allowed.includes(orgA.id)&&allowed.includes(orgB.id)&&allowed.includes(hidden.id));

 const partyRequestKey=randomUUID();
 const populate=async (organization,label,role,rate)=>{
  assert.equal((await platform.selectOrg(organization.id)).role,'admin');
  assertDenied(await platform.call('data/parties'),'organization chosen but no operational context');
  const boot=await platform.get('context/years');
  assert.equal(boot.canSetup,true);
  assert.deepEqual(boot.years,[]);
  const today=boot.status.today;
  assert.match(today,/^\d{4}-\d{2}-\d{2}$/);
  await platform.selectYear(null);
  const fiscal=await platform.op('fiscalCreate',{name:'سال آزمایشی '+suffix,starts:offset(today,-30),ends:today});
  const later=await platform.op('fiscalCreate',{name:'سال بعد '+suffix,starts:offset(today,1),ends:offset(today,60)});
  await platform.op('fiscalActivate',{year:fiscal.id});
  const setupContext=platform.token();
  const work=await platform.selectYear(String(fiscal.id));
  assert.equal(work.organization.id,organization.id);
  assert.equal(work.period.id,String(fiscal.id));
  assert.equal(work.period.mode,'work');
  assert.notEqual(work.contextToken,setupContext,'new business context requires a fresh scope token');
  assertDenied(await platform.call('data/parties',{context:setupContext}),'bootstrap token after choosing year');
  assertDenied(await platform.call('context/year',{body:{id:null}}),'cannot bypass a configured fiscal year');
  await platform.post('organizations/members',{username,role});

  const partyName='طرف حساب '+label+' '+suffix;
  const party=await platform.op('party',{name:partyName},partyRequestKey);
  const product=await platform.op('product',{code:'ISOLATED-'+suffix,name:'کالا '+label});
  const lot=await platform.op('lot',{kind:'consignment',product:product.id,owner:party.id,grams:4000});
  await platform.op('open',{opening:0});
  const invoice=await platform.op('sale',{buyer:party.id,received:0,lines:[{lot:lot.id,grams:2000,price:rate}]});
  await platform.op('close',{counted:0});
  assert.equal((await platform.get('invoice/'+invoice.id)).total,String(2*rate));
  return {today,party,partyName,product,invoice,fiscal,later};
 };
 const a=await populate(orgA,'الف','accountant',1000);
 const b=await populate(orgB,'ب','warehouse',2500);
 await platform.post('organizations/members',{username:administrator,role:'admin'});
 assert.equal((await tenantAdmin.selectOrg(orgB.id)).role,'admin');
 assert.equal((await tenantAdmin.selectYear(String(b.fiscal.id))).platformAdmin,false);
 assertDenied(await tenantAdmin.call('organizations',{body:{name:'فراتر از اختیار '+suffix}}),'organization admin is not a platform admin');
 assertDenied(await tenantAdmin.call('context/organization',{body:{id:orgA.id}}),'organization admin does not gain access to other organizations');
 assert.equal(String(a.party.id),String(b.party.id),'tenant party identities can overlap');
 assert.equal(String(a.product.id),String(b.product.id),'tenant product identities can overlap');
 assert.equal(String(a.invoice.id),String(b.invoice.id),'tenant invoice identities can overlap');
 assert.deepEqual((await member.get('organizations')).map(o=>[o.id,o.role]).sort(),[[orgA.id,'accountant'],[orgB.id,'warehouse']].sort());
 assertDenied(await member.call('context/organization',{body:{id:hidden.id}}),'another existing organization never assigned');

 assert.equal((await member.selectOrg(orgA.id)).role,'accountant');
 assert.equal((await member.get('context/years')).canSetup,false);
 const workA=await member.selectYear(String(a.fiscal.id));
 const tokenA=workA.contextToken;
 const partiesA=await member.get('data/parties');
 assert(partiesA.some(row=>row.name===a.partyName));
 assert(!partiesA.some(row=>row.name===b.partyName));
 const invoiceA=await member.get('invoice/'+a.invoice.id);
 assert.equal(invoiceA.total,'2000');
 assert(!JSON.stringify(invoiceA).includes(b.partyName));
 assertDenied(await member.call('data/parties',{context:null}),'missing context header');
 assertDenied(await member.call('data/parties',{context:platform.token()}),'token copied from a different authenticated session');
 assertDenied(await member.call('organizations/members',{body:{username,role:'admin'}}),'accountant cannot grant membership');

 assert.equal((await member.selectOrg(orgB.id)).role,'warehouse');
 assertDenied(await member.call('data/parties',{context:tokenA}),'old organization token invalid after changing organization');
 const workB=await member.selectYear(String(b.fiscal.id));
 assert.notEqual(workB.contextToken,tokenA);
 assert.equal(workB.period.mode,'work');
 const partiesB=await member.get('data/parties');
 assert(partiesB.some(row=>row.name===b.partyName));
 assert(!partiesB.some(row=>row.name===a.partyName));
 assertDenied(await member.call('data/invoices'),'warehouse invoice list');
 assertDenied(await member.call('invoice/'+b.invoice.id),'warehouse direct invoice read');
 assertDenied(await member.call('data/balances'),'warehouse ledger read');

 await platform.selectOrg(orgA.id);
 await platform.selectYear(String(a.fiscal.id));
 await platform.op('closeDay',{note:'پایان روز آزمایش'});
 await platform.op('fiscalClose',{year:a.fiscal.id,reason:'پایان سال آزمایش'});
 const staleWork=platform.token();
 const archive=await platform.selectYear(String(a.fiscal.id));
 assert.equal(archive.period.mode,'archive');
 assert.notEqual(archive.contextToken,staleWork);
 assertDenied(await platform.call('data/parties'),'archive has no access to global business datasets');
 assertDenied(await platform.call('data/invoices'),'unscoped invoices are not an archive report');
 assertDenied(await platform.call('fiscal-year/'+a.later.id),'cannot open a different fiscal period from the archive context');
 assertDenied(await platform.call('op/party',{body:{name:'نباید ثبت شود '+suffix},idempotencyKey:randomUUID()}),'archive mutation');
 const review=await platform.get('fiscal-year/'+a.fiscal.id);
 assert.equal(String(review.year.id),String(a.fiscal.id));
 assert(review.year.closed_at);
 assertDenied(await platform.call('data/fiscalStatus',{context:staleWork}),'stale live token after entering archive');
 assert((await member.get('data/parties')).some(row=>row.name===b.partyName),'closing an unrelated organization does not affect a live context');
});
