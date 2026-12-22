import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
const base=process.env.MIDAAN_RELEASE_TEST_URL;
const password=process.env.MIDAAN_TEST_PASSWORD;
function client(){
 let cookie='';
 return async (path, body) => {
  const r=await fetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',
   headers:{...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
   body:body===undefined?undefined:JSON.stringify(body)});
  if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];
  return {status:r.status,data:await r.json()};
 };
}
test('release history: creator-only, explicit SHA-bound deployment, append-only PostgreSQL', {skip:!base||!password}, async()=>{
 const anonymous=client(), owner=client(), clerk=client();
 assert.equal((await anonymous('owner/releases')).status,401);
 assert.equal((await owner('login',{username:'admin',password})).status,201);
 const found=await owner('owner/releases');
 assert.equal(found.status,200);assert.equal(found.data.mode,'pilot');
 const {events,current,commits}=found.data;
 assert(events.some(e=>e.kind==='published'&&e.sha.startsWith('945677')));
 assert(events.some(e=>e.kind==='deployed'&&e.sha.startsWith('089af3')));
 assert(events.some(e=>e.kind==='observed'&&e.at===null&&e.precision==='unknown'));
 assert(commits.length>=52);
 assert.equal((await owner('owner/accounts',{username:'release-clerk',displayName:'کاربر آزمایشی',password})).status,201);
 assert.equal((await clerk('login',{username:'release-clerk',password})).status,201);
 assert.equal((await clerk('owner/releases')).status,403);
 assert.equal((await clerk('owner/releases/record',{confirmed:true,kind:'deployed',expectedSha:current.sha,digest:null})).status,403);
 const payload={kind:'deployed',confirmed:true,expectedSha:current.sha,digest:current.digest};
 assert.equal((await owner('owner/releases/record',{...payload,expectedSha:'0'.repeat(40)})).status,409);
 if(current.sha){
  assert(current.changes.some(v=>/GHCR/.test(v)), 'current release includes intermediate registry work since last verified deployment');
  assert.equal((await owner('owner/releases/record',{...payload,confirmed:false})).status,400);
  assert.equal((await owner('owner/releases/record',{...payload,digest:'not-a-digest'})).status,400);
  const a=await owner('owner/releases/record',payload);
  assert.equal(a.status,200,JSON.stringify(a)); assert.equal(a.data.alreadyRecorded,false);
  const b=await owner('owner/releases/record',payload);
  assert.equal(b.status,200);assert.equal(b.data.id,a.data.id);assert.equal(b.data.alreadyRecorded,true);
  const after=(await owner('owner/releases')).data.events;
  assert.equal(after.length,events.length+1);assert.equal(after[0].sha,current.sha);
  assert.equal(after[0].kind,'deployed');assert.equal(after[0].precision,'exact');
  assert.deepEqual(after[0].summary,current.changes,'record snapshots all intervening changes');
  assert.deepEqual((await owner('owner/releases')).data.current.changes,current.changes,'current notes remain available after recording');
 }else{
  assert.equal((await owner('owner/releases/record',payload)).status,409);
 }
 const db=new pg.Pool({connectionString:process.env.MIDAAN_TEST_DATABASE_URL});
 try {
  await assert.rejects(db.query("UPDATE midaan_identity.release_history SET kind='observed' WHERE id='historic-089a'"),/append-only/);
  await assert.rejects(db.query("DELETE FROM midaan_identity.release_history WHERE id='historic-089a'"),/append-only/);
  await assert.rejects(db.query("TRUNCATE midaan_identity.release_history"),/append-only/);
 } finally {await db.end();}
});
