import 'reflect-metadata';
import {Body, Controller, Get, Post, Param, Req, Res, Module, UnauthorizedException, ConflictException, HttpException, ServiceUnavailableException} from '@nestjs/common';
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
const datasets:Record<string,{sql:string;roles?:string[]}>={
 parties:{sql:'SELECT id,name,phone FROM party WHERE active ORDER BY name,id LIMIT 1000'},
 products:{sql:'SELECT id,code,name FROM product WHERE active ORDER BY name,id LIMIT 1000'},
 warehouses:{sql:'SELECT id,name FROM warehouse ORDER BY id'},
 lots:{sql:`SELECT l.id,l.product_id,l.owner_id,l.warehouse_id,l.kind,l.initial_g,l.remaining_g,l.parent_lot_id,l.lot_ref,l.created_at,p.name product,o.name owner,w.name warehouse FROM lot l JOIN product p ON p.id=l.product_id JOIN party o ON o.id=l.owner_id JOIN warehouse w ON w.id=l.warehouse_id ORDER BY (l.remaining_g>0) DESC,l.id DESC LIMIT 1000`},
 invoices:{sql:'SELECT i.id,i.total,i.received,i.bank_received,i.total-i.received-i.bank_received-coalesce((SELECT sum(t.amount) FROM payment t WHERE t.invoice_id=i.id),0)-coalesce((SELECT sum(l.returned_amount) FROM invoice_line l WHERE l.invoice_id=i.id),0) AS due,i.created_at,coalesce(nullif(i.buyer_label,left(p.name,0)),p.name) buyer FROM invoice i JOIN party p ON p.id=i.buyer_id WHERE ($1::bigint IS NULL OR i.actor=$1) ORDER BY i.id DESC LIMIT 500',roles:['seller','accountant']},
 movements:{sql:'SELECT sm.*, p.name product,w.name warehouse FROM stock_move sm JOIN lot l ON l.id=sm.lot_id JOIN product p ON p.id=l.product_id JOIN warehouse w ON w.id=sm.warehouse_id ORDER BY sm.id DESC LIMIT 500',roles:['warehouse','accountant']},
 settlements:{sql:'SELECT s.*,p.name owner FROM settlement s JOIN party p ON p.id=s.owner_id ORDER BY s.id DESC LIMIT 500',roles:['accountant']},
 shifts:{sql:'SELECT s.*,b.name cashbox FROM shift_state s JOIN cashbox b ON s.cashbox_id=b.id WHERE s.actor=$1 ORDER BY s.id DESC LIMIT 200',roles:['seller','accountant']},
 payments:{sql:'SELECT t.*,p.name party FROM payment t JOIN party p ON p.id=t.party_id WHERE ($1::bigint IS NULL OR t.actor=$1) ORDER BY t.id DESC LIMIT 500',roles:['accountant','seller']},
 cheques:{sql:'SELECT c.*,p.name party FROM cheque c JOIN party p ON p.id=c.party_id ORDER BY c.id DESC LIMIT 500',roles:['accountant']},
 shipments:{sql:'SELECT s.*,p.name partner FROM shipment s JOIN party p ON p.id=s.partner_id ORDER BY s.id DESC LIMIT 500',roles:['accountant','warehouse']},
 journal:{sql:'SELECT j.id,j.source,j.ref,j.note,j.created_at,sum(l.debit) debit,sum(l.credit) credit FROM journal j JOIN journal_line l ON l.journal_id=j.id GROUP BY j.id ORDER BY j.id DESC LIMIT 500',roles:['accountant']},
 balances:{sql:"SELECT account,p.id party_id,p.name party,sum(j.debit) debit,sum(j.credit) credit,sum(j.debit-j.credit) balance FROM journal_line j LEFT JOIN party p ON p.id=j.party_id GROUP BY account,p.id,p.name ORDER BY account,p.name",roles:['accountant']},
 adjustments:{sql:"SELECT a.*, il.invoice_id,p.name buyer FROM adjustment a JOIN invoice_line il ON il.id=a.return_line_id JOIN invoice i ON i.id=il.invoice_id JOIN party p ON p.id=i.buyer_id ORDER BY a.id DESC LIMIT 500",roles:['accountant']},
 cashboxes:{sql:'SELECT c.id,c.name,s.id shift_id,s.opened_at FROM cashbox c LEFT JOIN shift_state s ON s.cashbox_id=c.id AND s.closed_at IS NULL ORDER BY c.name',roles:['accountant','seller']},
 transfers:{sql:'SELECT t.*,f.name from_box,d.name to_box FROM cash_transfer t JOIN shift_state sf ON sf.id=t.from_shift JOIN shift_state st ON st.id=t.to_shift JOIN cashbox f ON f.id=sf.cashbox_id JOIN cashbox d ON d.id=st.cashbox_id ORDER BY t.id DESC LIMIT 500',roles:['accountant']},
 days:{sql:"SELECT d.*,u.username FROM market_day d JOIN app_user u ON u.id=d.actor ORDER BY day DESC LIMIT 500",roles:['accountant']},
 users:{sql:'SELECT id,username,role,active FROM app_user ORDER BY id',roles:[]}
};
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
  const args=name==='shifts'?[a.id]:['invoices','payments'].includes(name)?[a.role==='seller'?a.id:null]:[];
  return (await pool.query(node.sql,args)).rows;
 }
 @Get('invoice/:id')async invoice(@Req() req:Request,@Param('id') raw:string){
  const a=await actor(req);if(a.role==='warehouse')fail('دسترسی ندارید.');
  const i=(await pool.query('SELECT i.*,coalesce(nullif(i.buyer_label,left(p.name,0)),p.name) buyer FROM invoice i JOIN party p ON p.id=i.buyer_id WHERE i.id=$1 AND ($2::bigint IS NULL OR i.actor=$2)',[id(raw),a.role==='seller'?a.id:null])).rows[0];if(!i)fail('فاکتور پیدا نشد.');
  const lines=(await pool.query('SELECT id,product_label,lot_id,grams,price,amount,discount,returned_g,returned_amount FROM invoice_line WHERE invoice_id=$1 ORDER BY id',[i.id])).rows;return {...i,lines};
 }
 @Get('journal/:id')async journal(@Req() req:Request,@Param('id') raw:string){
  const a=await actor(req);if(!['accountant','admin'].includes(a.role))fail('دسترسی ندارید.');
  return (await pool.query('SELECT j.*,p.name party FROM journal_line j LEFT JOIN party p ON p.id=j.party_id WHERE j.journal_id=$1 ORDER BY j.id',[id(raw)])).rows;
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
   await c.query('UPDATE request_log SET result=$3 WHERE actor=$1 AND key=$2',[a.id,key,JSON.stringify(result)]);await c.query('COMMIT');return result;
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
