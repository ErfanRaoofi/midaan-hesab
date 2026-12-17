import 'reflect-metadata';
import {Body, Controller, Get, Post, Param, Query, Req, Res, Module, UnauthorizedException, ConflictException, HttpException, ServiceUnavailableException} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import express from 'express';
import type {Request,Response,NextFunction} from 'express';
import pg from 'pg';
import {readFile,readdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash,randomBytes,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {accounts,choice,fail,id,string} from './core.js';
import {allow,execute} from './ops.js';
import {partyStatementQuery} from './party-statement.js';
import {fiscalActions,fiscalReview,statementParams} from './fiscal.js';
import {datasets,invoiceHeaderQuery,invoiceLinesQuery,journalDetailQuery} from './datasets.js';
import type {Actor} from './ops.js';
const env=process.env;
if(!env.DATABASE_URL)throw Error('DATABASE_URL is required');
const pool=new pg.Pool({connectionString:env.DATABASE_URL,connectionTimeoutMillis:4000,max:12});
const scryptAsync=promisify(scrypt);
const rnd=()=>randomBytes(32).toString('hex');
const h=(s:string)=>createHash('sha256').update(s).digest('hex');
const cleanUser=(s:unknown)=>{const u=string(s,'نام کاربری',true,40).toLowerCase();if(!/^[a-z0-9._-]{3,40}$/.test(u))fail('نام کاربری را با حروف انگلیسی وارد کنید.');return u;};
const password=(raw:unknown)=>{if(typeof raw!=='string'||raw.length<12||raw.length>200)fail('رمز باید ۱۲ تا ۲۰۰ نویسه باشد.');return raw;};
async function digest(p:string,s=rnd()){return s+':'+(await scryptAsync(p,s,64) as Buffer).toString('hex');}
const fallback=await digest(rnd());
const secure=env.COOKIE_SECURE==='1';
const cookie=(r:Request)=>r.headers.cookie?.match(/(?:^|;\s*)midaan_session=([a-f0-9]{64})(?:;|$)/)?.[1];
async function actor(req:Request):Promise<Actor>{
 const token=cookie(req);if(!token)throw new UnauthorizedException('ابتدا وارد برنامه شوید.');
 const r=await pool.query('SELECT u.id,u.role,u.username FROM session_token s JOIN app_user u ON u.id=s.actor WHERE s.token=$1 AND s.expires_at>now() AND u.active',[h(token)]);
 if(!r.rows.length)throw new UnauthorizedException('نشست منقضی شده. دوباره وارد شوید.');
 return {...r.rows[0],id:Number(r.rows[0].id)};
}

const tries=new Map<string,{count:number;until:number}>();
function limit(k:string){const now=Date.now();if(tries.size>1000)for(const [x,v] of tries)if(v.until<now)tries.delete(x);const prior=tries.get(k);const v=prior&&prior.until>now?prior:{count:0,until:now+60_000};if(v.count>=12)throw new HttpException('درخواست ورود زیاد است. یک دقیقه صبر کنید.',429);v.count++;tries.set(k,v);}
function safeError(e:any):never {
 if(e instanceof HttpException)throw e;
 if(e?.code==='23505')throw new ConflictException('این رکورد یا شیفت قبلاً ثبت شده است.');
 if(['23503','23514','22007','22008'].includes(e?.code))fail('مقدار یا مرجع یکی از فیلدها نامعتبر است.');
 if(['40001','40P01'].includes(e?.code))throw new ConflictException('تداخل ثبت؛ با همان فرم دوباره تلاش کنید.');
 console.error('operation failed',e?.code??e?.name);throw new ServiceUnavailableException('ثبت انجام نشد یا نتیجه نامشخص است. فرم را نبندید؛ دوباره تلاش کنید.');
}
@Controller('api')
class Api {
 @Get('health')async health(){await pool.query('SELECT 1');return {status:'ok'};}
 @Post('login')async login(@Req() req:Request,@Res({passthrough:true}) res:Response,@Body() b:any){
  const u=cleanUser(b?.username);const p=typeof b?.password==='string'&&b.password.length<=200?b.password:'';const attempt=req.ip??'local';limit(attempt);
  const a=(await pool.query('SELECT * FROM app_user WHERE username=$1 AND active',[u])).rows[0];
  const stored=a?.digest??fallback;const actual=await digest(p,stored.split(':')[0]);
  if(!timingSafeEqual(Buffer.from(actual),Buffer.from(stored))||!a)throw new UnauthorizedException('نام کاربری یا رمز اشتباه است.');
  const sid=rnd();await pool.query('DELETE FROM session_token WHERE expires_at<now()');await pool.query("INSERT INTO session_token(token,actor,expires_at)VALUES($1,$2,now()+interval '12 hours')",[h(sid),a.id]);
  res.cookie('midaan_session',sid,{httpOnly:true,sameSite:'strict',secure,maxAge:43_200_000,path:'/'});return {id:Number(a.id),username:a.username,role:a.role};
 }
 @Post('logout')async logout(@Req() req:Request,@Res({passthrough:true}) res:Response){const token=cookie(req);if(token)await pool.query('DELETE FROM session_token WHERE token=$1',[h(token)]);res.clearCookie('midaan_session',{httpOnly:true,sameSite:'strict',secure,path:'/'});return {ok:true};}
 @Get('me')me(@Req() req:Request){return actor(req);}
 @Get('data/:name')async list(@Req() req:Request,@Param('name') name:string){
  const a=await actor(req);if(!Object.hasOwn(datasets,name))fail('فهرست نامعتبر است.');const node=datasets[name];
  if(a.role!=='admin'&&node.roles&&!node.roles.includes(a.role))fail('دسترسی ندارید.');
  const args:(number|string|null)[]=name==='dashboard'?[a.id,a.role]:name==='shifts'?[a.id]:['invoices','payments'].includes(name)?[a.role==='seller'?a.id:null]:[];
  return (await pool.query(node.sql,args)).rows;
 }
 @Get('invoice/:id')async invoice(@Req() req:Request,@Param('id') raw:string){
  const a=await actor(req);if(a.role==='warehouse')fail('دسترسی ندارید.');
  const i=(await pool.query(invoiceHeaderQuery,[id(raw),a.role==='seller'?a.id:null])).rows[0];if(!i)fail('فاکتور پیدا نشد.');
  const lines=(await pool.query(invoiceLinesQuery,[i.id])).rows;return {...i,lines};
 }
 @Get('journal/:id')async journal(@Req() req:Request,@Param('id') raw:string){
  const a=await actor(req);if(!['accountant','admin'].includes(a.role))fail('دسترسی ندارید.');
  return (await pool.query(journalDetailQuery,[id(raw)])).rows;
 }
 @Get('party-statement/:id')async partyStatement(@Req() req:Request,@Param('id') raw:string,@Query('from') from:unknown,@Query('through') through:unknown){
  const a=await actor(req);if(!['accountant','admin'].includes(a.role))fail('دسترسی ندارید.');
  const r=(await pool.query(partyStatementQuery,statementParams(raw,from,through))).rows[0];
  return r??fail('طرف حساب پیدا نشد.');
 }
 @Get('fiscal-year/:id')async fiscalYear(@Req() req:Request,@Param('id') raw:string){
  const a=await actor(req);const c=await pool.connect();try{
   await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const result=await fiscalReview(c,a,raw);await c.query('COMMIT');return result;
  }catch(e){try{await c.query('ROLLBACK');}catch{}safeError(e);}finally{c.release();}
 }
 @Post('op/:op')async operation(@Req() req:Request,@Param('op') op:string,@Body() b:any){
  const a=await actor(req);allow(op,a);
  const key=req.get('Idempotency-Key');if(!key||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key))fail('شناسهٔ ثبت نامعتبر است.');
  if(!b||typeof b!=='object'||Array.isArray(b))fail('اطلاعات ثبت نامعتبر است.');
  const payload=h(JSON.stringify(b));const c=await pool.connect();
  try{
   await c.query('BEGIN');
   const inserted=await c.query('INSERT INTO request_log(actor,key,action,payload)VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING key',[a.id,key,op,payload]);
   if(!inserted.rowCount){const prev=(await c.query('SELECT action,payload,result FROM request_log WHERE actor=$1 AND key=$2',[a.id,key])).rows[0];if(prev.action!==op||prev.payload!==payload)throw new ConflictException('شناسه قبلاً برای ثبت دیگری استفاده شد. ابتدا نتیجه ثبت قبلی را بررسی کنید.');await c.query('COMMIT');return prev.result;}
   let result:any;
   if(op==='user'){const u=cleanUser(b.username);const role=choice(b.role,['admin','seller','accountant','warehouse']);const encrypted=await digest(password(b.password));result=(await c.query('INSERT INTO app_user(username,digest,role)VALUES($1,$2,$3)RETURNING id,username,role',[u,encrypted,role])).rows[0];}
   else result=await execute(c,a,op,b);
   await c.query('UPDATE request_log SET result=$3,fiscal_year_id=COALESCE($4,(SELECT id FROM fiscal_year WHERE active)) WHERE actor=$1 AND key=$2',
    [a.id,key,JSON.stringify(result),fiscalActions.has(op)?result.id:null]);await c.query('COMMIT');return result;
  }catch(e){try{await c.query('ROLLBACK');}catch{}safeError(e);}finally{c.release();}
 }
}
@Module({controllers:[Api]}) class App{}
const directory=new URL('../../sql/',import.meta.url);
const migrations=(await readdir(directory)).filter(x=>/^\d{3}.*\.sql$/.test(x)).sort();
if(!migrations.length)throw Error('No database migrations found.');
const migration=await pool.connect();
try{
 await migration.query('BEGIN');
 await migration.query('SELECT pg_advisory_xact_lock(790127)');
 await migration.query('CREATE TABLE IF NOT EXISTS schema_migration(name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
 const applied=new Map((await migration.query('SELECT name,checksum FROM schema_migration')).rows.map(x=>[x.name,x.checksum]));
 for(const prior of applied.keys())if(!migrations.includes(prior))throw Error('Database schema is newer than this build.');
 for(const file of migrations) {
  const sql=await readFile(new URL(file,directory),'utf8');const checksum=h(sql);
  if(applied.has(file)){if(checksum!==applied.get(file))throw Error('Database migration checksum changed: '+file);continue;}
  await migration.query(sql);await migration.query('INSERT INTO schema_migration(name,checksum)VALUES($1,$2)',[file,checksum]);
 }
 const count=(await migration.query('SELECT count(*) n FROM app_user')).rows[0].n;
if(count==='0'){await migration.query('INSERT INTO app_user(username,digest,role)VALUES($1,$2,$3)',[cleanUser(env.INIT_ADMIN_USER??'admin'),await digest(password(env.INIT_ADMIN_PASSWORD)),'admin']);}
await migration.query('COMMIT');}catch(e){await migration.query('ROLLBACK');throw e;}finally{migration.release();}
const app=await NestFactory.create(App,{bodyParser:false,logger:['error','warn']});
app.use((req:Request,res:Response,next:NextFunction)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'");
 if(req.path.startsWith('/api/')){res.setHeader('Cache-Control','no-store');if(req.method==='POST'&&!req.is('application/json')){res.status(415).json({message:'درخواست JSON لازم است.'});return;}if(req.method==='POST'&&req.get('Sec-Fetch-Site')==='cross-site'){res.sendStatus(403);return;}}
 next();
});
app.use(express.json({limit:'80kb'}));
const web=resolve(env.WEB_ROOT??'dist/web/browser');
app.use(express.static(web,{index:false}));
app.use((req:Request,res:Response,next:NextFunction)=>{if(req.method==='GET'&&req.path==='/'){res.sendFile(resolve(web,'index.html'));return;}next();});
await app.listen(Number(env.PORT??8080),env.HOST??'127.0.0.1');
