import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
const url=process.env.MIDAAN_TEST_URL;
const secret=process.env.MIDAAN_TEST_PASSWORD;
const db=process.env.MIDAAN_TEST_DATABASE_URL;
const id=()=>randomUUID();
function client(){
 let session='',scope='';
 return async(path,body,key)=>{
 const r=await fetch(url+'/api/'+path,{method:body!==undefined?'POST':'GET',headers:{...(session?{Cookie:session}:{}),...(scope?{'X-Midaan-Context':scope}:{}),...(body!==undefined?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},body:body!==undefined?JSON.stringify(body):undefined});
 if(r.headers.get('Set-Cookie'))session=r.headers.get('Set-Cookie').split(';')[0];
 const data=await r.json();if(path==='context/year'&&r.ok)scope=data.contextToken;return {status:r.status,data};
 };
}
test('real PostgreSQL, authentication, sale, stock, accounting, idempotency, settlement and roles',{skip:!url||!secret||!db},async(t)=>{
 const pg=new Pool({connectionString:db});t.after(()=>pg.end());
 const c=client(),alien=client();assert.equal((await alien('data/invoices')).status,401);
 const login=await c('login',{username:'admin',password:secret});assert.equal(login.status,201,JSON.stringify(login.data));const actor=login.data.id;
 assert.equal((await c('context/organization',{id:'local'})).status,201);
 assert.equal((await c('context/year',{id:null})).status,201);
 const op=async(k,b,key=id())=>{const r=await c('op/'+k,b,key);assert.equal(r.status,201,k+': '+JSON.stringify(r.data));return r.data;};
 await pg.query('UPDATE shift_state SET closed_at=now() WHERE actor=$1 AND closed_at IS NULL',[actor]);
 const suffix=id().slice(0,8), owner=(await op('party',{name:'صاحب تست '+suffix})).id,buyer=(await op('party',{name:'خریدار تست '+suffix})).id,holder=(await op('party',{name:'بارکن تست '+suffix})).id;
 const product=(await op('product',{code:'T-'+suffix,name:'سیب تست'})).id;
 await op('open',{opening:0});
 const lot=(await op('lot',{product,owner,kind:'consignment',grams:950000})).id;
 const body={buyer,received:120000000,lines:[{lot,grams:600000,price:200000},{lot,grams:250000,price:180000}]};const key=id();
 const first=await op('sale',body,key), second=await op('sale',body,key);assert.equal(first.id,second.id);
 assert.equal((await c('op/sale',{...body,received:1},key)).status,409);
 await op('loss',{lot,grams:100000});
 const table=await c('data/lots');assert.equal(table.data.find(x=>x.id===lot).remaining_g,'0');
 const receipt=await c('invoice/'+first.id);assert.equal(receipt.data.total,'165000000');assert.equal(receipt.data.lines.length,2);
 await op('payment',{party:owner,kind:'pay',method:'bank',amount:20000000});
 const dayForRule=(await c('data/fiscalStatus')).data[0].today;
 const priorDay=new Date(Date.parse(dayForRule+'T12:00:00Z')-86400000).toISOString().slice(0,10);
 const oldRule=await op('commissionRuleCreate',{owner,label:'نسخهٔ قدیمی',effectiveOn:priorDay,rateBp:725});
 const rule=await op('commissionRuleCreate',{owner,label:'نسخهٔ جاری',effectiveOn:dayForRule,rateBp:800});
 const previewUrl=(ruleId,extra='')=>'settlement-preview?owner='+owner+'&charge=5000000&commissionRule='+ruleId+extra;
 assert.equal((await c(previewUrl(oldRule.id))).status,400);
 const part=(await c(previewUrl(rule.id,'&lineIds='+receipt.data.lines[0].id))).data;
 assert.equal(part.rows.length,1);assert.equal(part.gross,120000000);
 const preview=await c(previewUrl(rule.id));
 assert.equal(preview.status,200);assert.equal(preview.data.commission,13200000);
 assert.equal((await c('op/settle',{owner,commissionRule:rule.id,charge:5000010,previewKey:preview.data.previewKey},id())).status,400);
 const s=await op('settle',{owner,commissionRule:rule.id,charge:5000000,previewKey:preview.data.previewKey});
 assert.equal(String(s.commission_rule_id),rule.id);
 const immutable=(await c('settlement/'+s.id)).data;
 assert.equal(immutable.rule_label,'نسخهٔ جاری');
 assert.equal(immutable.lines.length,2);
 assert.equal(s.commission,'13200000');assert.equal(s.net,'146800000');
 const balances=(await c('data/balances')).data;
 assert.equal(balances.find(x=>x.party_id===owner&&x.account==='payable').balance,'-126800000');
 assert.equal(balances.find(x=>x.party_id===buyer&&x.account==='receivable').balance,'45000000');
 assert.equal((await c('op/sale',{buyer,lines:[{lot,grams:1000,price:200000}]},id())).status,400);
 const tiny=(await op('lot',{product,owner,kind:'consignment',grams:20000})).id;
 const other=client();const seller='pos-'+suffix;
 await op('user',{username:seller,password:secret+'-op',role:'seller'});
 assert.equal((await other('login',{username:seller,password:secret+'-op'})).status,201);
 assert.equal((await other('context/organization',{id:'local'})).status,201);
 assert.equal((await other('context/year',{id:null})).status,201);
 const otherBox=(await op('cashbox',{name:'صندوق '+suffix})).id;
 assert.equal((await other('op/open',{opening:0,cashbox:otherBox},id())).status,201);
 const twin={buyer,received:0,lines:[{lot:tiny,grams:20000,price:50000}]};
 const concurrent=await Promise.all([c('op/sale',twin,id()),other('op/sale',twin,id())]);assert.deepEqual(concurrent.map(x=>x.status).sort(),[201,400]);
 assert.notEqual((await other('data/balances')).status,200);assert.notEqual((await other('op/user',{username:'bad',password:secret,role:'admin'},id())).status,201);
 const q=await op('cheque',{party:buyer,ref:'C-'+suffix,amount:5000000,due:'2027-01-30'});
 assert.equal((await c('op/chequeEvent',{cheque:q.id,state:'cleared'},id())).status,400);
 await op('chequeEvent',{cheque:q.id,state:'collection'});await op('chequeEvent',{cheque:q.id,state:'cleared'});
 const extra=(await op('lot',{product,owner,kind:'consignment',grams:500000})).id;
 const ship=await op('send',{lot:extra,partner:holder,kind:'consignment',grams:200000});
 await op('sentResult',{shipment:ship.id,sold:150000,returned:50000,proceeds:20000000,fee:2000000});
 const after=(await c('data/lots')).data.find(x=>x.id===extra);
 assert.equal(after.remaining_g,'350000');
 // Two workers reporting against the same snapshot cannot both consume it.
 const countDocuments=async()=>(await pg.query("SELECT (SELECT count(*) FROM invoice) invoices,(SELECT count(*) FROM journal WHERE source IN ('sale','purchase')) direct")).rows[0];
 const directBefore=await countDocuments();
 const progressiveLot=(await op('lot',{product,owner,kind:'consignment',grams:10000})).id;
 const progressive=await op('send',{lot:progressiveLot,partner:holder,kind:'consignment',grams:10000});
 const firstPart={shipment:progressive.id,sold:4000,returned:0,expectedRemainingGrams:10000,proceeds:400000,fee:40000};
 const firstKeys=[id(),id()];
 const attempts=await Promise.all(firstKeys.map(k=>c('op/sentResult',firstPart,k)));
 assert.deepEqual(attempts.map(x=>x.status).sort(),[201,400]);
 const success=attempts.findIndex(r=>r.status===201), partOne=attempts[success].data;
 assert.equal(partOne.remaining_g,'6000');assert.equal(partOne.state,'open');
 assert.deepEqual(await op('sentResult',firstPart,firstKeys[success]),partOne);
 assert.equal((await c('op/sentResult',{...firstPart,expectedRemainingGrams:6000,sold:7000},id())).status,400);
 assert.equal((await c('op/sentResult',{...firstPart,expectedRemainingGrams:6000,sold:0,loss:500,proceeds:0,fee:0},id())).status,400);
 assert.notEqual((await other('op/sentResult',{...firstPart,expectedRemainingGrams:6000},id())).status,201);
 const partTwo=await op('sentResult',{shipment:progressive.id,expectedRemainingGrams:6000,sold:4000,returned:2000,proceeds:450000,fee:50000});
 assert.equal(partTwo.remaining_g,'0');assert.equal(partTwo.state,'closed');
 assert.equal((await c('op/sentResult',firstPart,id())).status,400);
 const rows=(await c('data/shipmentResults')).data.filter(row=>String(row.shipment_id)===String(progressive.id));
 assert.deepEqual(rows.map(row=>[row.remaining_g,row.net]),[['0','400000'],['6000','360000']]);
 assert.notEqual((await other('data/shipmentResults')).status,200);
 const progressed=(await c('data/shipments')).data.find(x=>String(x.id)===String(progressive.id));
 assert.deepEqual([progressed.sold_g,progressed.returned_g,progressed.remaining_g,progressed.proceeds,progressed.fee],['8000','2000','0','850000','90000']);
 const docs=await pg.query(`SELECT j.ref, l.account,l.party_id,l.debit,l.credit FROM journal j JOIN journal_line l
  ON l.journal_id=j.id WHERE j.source='shipment_result' AND j.ref=ANY($1::bigint[]) ORDER BY j.ref,l.id`,[[partOne.report_id,partTwo.report_id]]);
 assert.deepEqual(docs.rows.map(x=>[x.account,String(x.party_id),x.debit,x.credit]),[
  ['receivable',String(holder),'360000','0'],['payable',String(owner),'0','360000'],
  ['receivable',String(holder),'400000','0'],['payable',String(owner),'0','400000']]);
 const effects=await pg.query('SELECT reason,delta_g,ref FROM stock_move WHERE lot_id=$1 ORDER BY id',[progressiveLot]);
 assert.deepEqual(effects.rows.map(x=>[x.reason,x.delta_g]),[['intake','10000'],['consignment_out','-10000'],['consignment_report_back','2000']]);
 assert.equal(String(effects.rows[2].ref),String(partTwo.report_id));
 const lossLot=(await op('lot',{product,owner,kind:'consignment',grams:1000})).id;
 const lossShipment=await op('send',{lot:lossLot,partner:holder,kind:'consignment',grams:1000});
 const lost=await op('sentResult',{shipment:lossShipment.id,expectedRemainingGrams:1000,sold:0,returned:0,loss:1000,proceeds:0,note:'آسیب در راه'});
 assert.equal(lost.state,'closed');
 assert.equal((await pg.query("SELECT 1 FROM journal WHERE source='shipment_result' AND ref=$1",[lost.report_id])).rowCount,0);
 assert.equal((await pg.query("SELECT count(*) n FROM stock_move WHERE lot_id=$1",[lossLot])).rows[0].n,'2');
 assert.deepEqual(await countDocuments(),directBefore);

 const balance=await pg.query('SELECT journal_id FROM journal_line GROUP BY journal_id HAVING sum(debit)<>sum(credit)');assert.equal(balance.rowCount,0);
 const moved=await pg.query('SELECT l.id FROM lot l LEFT JOIN stock_move m ON m.lot_id=l.id GROUP BY l.id HAVING coalesce(sum(m.delta_g),0)<>l.remaining_g');assert.equal(moved.rowCount,0);
 const line=receipt.data.lines[1].id;
 const fix=await op('return',{line,grams:25000,note:'مرجوعی بعد از صافی'});
 assert.equal(fix.refund,4500000);assert.equal(fix.commission,360000);
 const corrected=(await c('data/invoices')).data.find(x=>x.id===first.id);
 assert.equal(corrected.due,'40500000');
 assert.deepEqual((await c('settlement/'+s.id)).data,immutable,'returns do not alter saved printed settlement values');
 await op('payment',{invoice:first.id,party:buyer,amount:5000000,kind:'receive',method:'bank'});
 const assigned=(await c('data/invoices')).data.find(x=>x.id===first.id);
 assert.equal(assigned.due,'35500000');
 const issued=await op('cheque',{direction:'out',party:owner,ref:'OUT-'+suffix,amount:1000000,due:'2027-02-01',bankName:'بانک آزمایشی'});
 await op('chequeEvent',{cheque:issued.id,state:'paid'});
 const w=(await op('warehouse',{name:'سردخانه '+suffix})).id;
 const movedPart=await op('move',{lot:extra,warehouse:w,grams:50000});
 const afterMove=(await c('data/lots')).data;assert.equal(afterMove.find(x=>x.id===extra).remaining_g,'300000');assert.equal(afterMove.find(x=>x.id===movedPart.id).parent_lot_id,extra);
 await op('cashTransfer',{from:0,to:otherBox,amount:2000000,note:'انتقال آزمایشی'});
 const closing=await op('close',{counted:118000000});assert.equal(closing.expected,'118000000');
 const finishOther=await other('op/close',{counted:2000000},id());assert.equal(finishOther.status,201);assert.equal(finishOther.data.expected,'2000000');
 const receiptBody={waybill:'TRUCK-'+suffix,owner,warehouse:w,vehicle:'آزمایشی',lines:[
  {product,kind:'consignment',weightMode:'gross_tare',grossGrams:3250,tareGrams:750},
  {product,kind:'owned',weightMode:'net',grams:100000,cost:5000000}
 ]};
 const receiptKey=id();
 const truck=await op('intakeManifest',receiptBody,receiptKey);
 assert.deepEqual(await op('intakeManifest',receiptBody,receiptKey),truck);
 assert.equal((await c('op/intakeManifest',receiptBody,id())).status,409);
 const manifest=(await c('intake-manifest/'+truck.id)).data;
 assert.deepEqual(manifest.lines.map(row=>String(row.grams)),['2500','100000']);
 const consignmentLots=await c('data/consignmentLots'), fullLots=await c('data/lots');
 assert.equal(consignmentLots.status,200);
 assert(consignmentLots.data.some(row=>String(row.id)===String(truck.lot_ids[0])));
 assert(consignmentLots.data.every(row=>row.kind==='consignment'));
 assert(fullLots.data.some(row=>String(row.id)===String(truck.lot_ids[1])&&row.kind==='owned'));

 const surplus=await op('inventoryCount',{lot:truck.lot_ids[0],grams:3000,note:'شمارش مثبت',expectedGrams:2500});
 assert.equal(String(surplus.difference_g),'500');
 assert.equal((await c('op/inventoryCount',{lot:truck.lot_ids[0],grams:2000,note:'موجودی قدیمی',expectedGrams:2500},id())).status,400);
 await op('inventoryCount',{lot:truck.lot_ids[0],grams:2300,note:'شمارش منفی'});
 assert.equal((await c('op/inventoryCount',{lot:truck.lot_ids[1],grams:101000,note:'بار ملکی اضافه'},id())).status,400);
 await op('inventoryCount',{lot:truck.lot_ids[1],grams:90000,note:'کسری بار ملکی'});
 const service=await op('storageService',{ref:'SERV-'+suffix,lot:truck.lot_ids[1],warehouse:w,starts:dayForRule,ends:dayForRule,rate:400000,note:'قبض یک روز'});
 const fee=(await c('storage-service/'+service.id)).data;
 assert.deepEqual([fee.total,fee.rate,fee.days],['400000','400000',1]);
 assert.equal((await c('op/storageService',{ref:'DOUBLE-'+suffix,lot:truck.lot_ids[1],warehouse:w,starts:dayForRule,ends:dayForRule,rate:400000,note:'هم‌پوشان'},id())).status,400);
 const storageJournal=(await c('data/journal')).data.find(x=>x.source==='storage_service'&&String(x.ref)===String(service.id));
 const postings=(await c('journal/'+storageJournal.id)).data.map(x=>[x.account,String(x.debit),String(x.credit)]);
 assert.deepEqual(postings,[['receivable','400000','0'],['storage_revenue','0','400000']]);
 const reconciled=await pg.query('SELECT l.id FROM lot l LEFT JOIN stock_move m ON m.lot_id=l.id GROUP BY l.id HAVING coalesce(sum(m.delta_g),0)<>l.remaining_g');
 assert.equal(reconciled.rowCount,0);
 const ownerCon=(await op('party',{name:'صاحب‌بار چندخریدار '+suffix})).id;
 const cn=(await op('lot',{product,owner:ownerCon,kind:'consignment',grams:12000})).id;
 const sibling=(await op('lot',{product,owner:ownerCon,kind:'consignment',grams:1000})).id;
 await op('open',{opening:10000});
 const saleLine=(lot,grams)=>[{lot,grams,price:100000}];
 const cashBody={consignmentLot:cn,anonymousCash:true,lines:saleLine(cn,3000)}, cashKey=id();
 assert.equal((await c('op/sale',{...cashBody,lines:saleLine(sibling,1000)},id())).status,400);
 assert.equal((await c('op/sale',{...cashBody,buyer},id())).status,400);
 const quickCash=await op('sale',cashBody,cashKey);
 assert.deepEqual(await op('sale',cashBody,cashKey),quickCash);
 const namedA=await op('sale',{buyer,consignmentLot:cn,lines:saleLine(cn,4000)});
 const namedB=await op('sale',{buyer:holder,consignmentLot:cn,lines:saleLine(cn,3000)});
 const elsewhere=await op('sale',{buyer,consignmentLot:sibling,lines:saleLine(sibling,1000)});
 const file=(await c('consignment-lot/'+cn)).data;
 assert.equal(file.remaining_g,'2000');
 assert.deepEqual(file.sales.map(x=>[x.invoice_id,x.payment_type]),[[namedB.id,'on_credit'],[namedA.id,'on_credit'],[quickCash.id,'full_cash']]);
 const cashReceipt=(await c('invoice/'+quickCash.id)).data;
 assert.equal(cashReceipt.buyer,'نقدی بدون نام');assert.equal(cashReceipt.received,'300000');
 assert(!((await c('data/parties')).data.some(x=>x.id===cashReceipt.buyer_id)));
 const receiptEntries=await pg.query(`SELECT l.account FROM journal_line l JOIN journal j ON j.id=l.journal_id
 WHERE j.source='sale' AND j.ref=$1 ORDER BY l.id`,[quickCash.id]);
 assert.deepEqual(receiptEntries.rows.map(x=>x.account),['cash','payable']);
 const salesPayable=await pg.query("SELECT sum(credit)-sum(debit) AS amount FROM journal_line WHERE account='payable' AND party_id=$1",[ownerCon]);
 assert.equal(salesPayable.rows[0].amount,'1100000');
 const conQuery='settlement-preview?owner='+ownerCon+'&lot='+cn+'&rateBp=750';
 assert.equal((await c('settlement-preview?owner='+owner+'&lot='+cn+'&rateBp=750')).status,400);
 const split=(await c(conQuery)).data;
 assert.deepEqual([split.gross,split.commission,split.net],[1000000,75000,925000]);
 assert(!split.rows.some(x=>x.invoice_id===elsewhere.id));
 assert.equal((await c('op/settle',{owner:ownerCon,rateBp:750,previewKey:split.previewKey},id())).status,400);
 const conSettle=await op('settle',{owner:ownerCon,lot:cn,rateBp:750,previewKey:split.previewKey});
 const conReceipt=(await c('settlement/'+conSettle.id)).data;
 assert.equal(conReceipt.consignment_lot_id,cn);assert.equal(conReceipt.lines.length,3);
 assert(conReceipt.lines.some(line=>line.buyer==='نقدی بدون نام'));
 const outsider=(await c('settlement-preview?owner='+ownerCon+'&lot='+sibling+'&rateBp=750')).data;
 assert.equal(outsider.gross,100000);
 const cashRefund=await op('return',{line:cashReceipt.lines[0].id,grams:1000,note:'استرداد آزمایشی'});
 assert.equal(cashRefund.refund,100000);assert.equal(cashRefund.commission,7500);
 const dueCash=(await c('data/invoices')).data.find(x=>x.id===quickCash.id);
 assert.equal(dueCash.due,'0');
 assert.equal((await op('close',{counted:210000})).expected,'210000');
 assert.equal((await other('consignment-lot/'+cn)).data.sales.length,0);
 await op('open',{opening:10000});
 const batchLot=(await op('lot',{product,owner:ownerCon,kind:'consignment',grams:10000})).id;
 const groupBody={lot:batchLot,rows:[
  {mode:'cash',grams:3000,price:100000},
  {mode:'named',buyer,grams:4000,price:100000},
  {mode:'named',buyer:holder,grams:1000,price:100000,received:10000,bankReceived:20000}
 ]};
 // Row 1 would post successfully on its own. A late row 2 validation error rolls back each write.
 const broken={...groupBody,rows:[groupBody.rows[0],{...groupBody.rows[1],buyer:987654321},groupBody.rows[2]]};
 const groupsBefore=await countDocuments(), badGroup=await c('op/consignmentBatch',broken,id());
 assert.equal(badGroup.status,400);assert.match(badGroup.data.message,/ردیف ۲/);
 assert.equal((await c('consignment-lot/'+batchLot)).data.remaining_g,'10000');
 assert.deepEqual(await countDocuments(),groupsBefore);
 assert.equal((await pg.query('SELECT 1 FROM consignment_sale_batch WHERE lot_id=$1',[batchLot])).rowCount,0);
 const tooHeavy={...groupBody,rows:[...groupBody.rows,{mode:'cash',grams:3000,price:100000}]};
 assert.equal((await c('op/consignmentBatch',tooHeavy,id())).status,400);
 const oneKey=id(),shots=await Promise.all([op('consignmentBatch',groupBody,oneKey),op('consignmentBatch',groupBody,oneKey)]);
 assert.deepEqual(shots[0],shots[1]);const batch=shots[0];
 assert.equal(batch.remaining_g,'2000');assert.equal(batch.invoice_ids.length,3);
 assert.equal((await c('op/consignmentBatch',tooHeavy,oneKey)).status,409);
 const batchSales=(await c('consignment-lot/'+batchLot)).data.sales;
 assert.deepEqual(batchSales.map(x=>[x.consignment_batch_id,x.payment_type]),[[batch.id,'part_paid'],[batch.id,'on_credit'],[batch.id,'full_cash']]);
 const grouping=await pg.query('SELECT buyer_id,received,bank_received,total,consignment_batch_row FROM invoice WHERE consignment_batch_id=$1 ORDER BY consignment_batch_row',[batch.id]);
 assert.deepEqual(grouping.rows.map(x=>[x.consignment_batch_row,x.received,x.bank_received,x.total]),[[1,'300000','0','300000'],[2,'0','0','400000'],[3,'10000','20000','100000']]);
 assert.equal(grouping.rows[1].buyer_id,buyer);assert.equal(grouping.rows[2].buyer_id,holder);
 assert.equal((await op('close',{counted:320000})).expected,'320000');
 const batchPreview=(await c('settlement-preview?owner='+ownerCon+'&lot='+batchLot+'&rateBp=750')).data;
 assert.deepEqual([batchPreview.rows.length,batchPreview.gross,batchPreview.net],[3,800000,740000]);
 const orange=(await op('product',{code:'OR-'+suffix,name:'پرتقال تست'})).id;
 const multi=await op('intakeManifest',{waybill:'MULTI-'+suffix,owner:ownerCon,warehouse:0,lines:[
  {product,kind:'consignment',weightMode:'net',grams:6000},
  {product:orange,kind:'consignment',weightMode:'net',grams:4000},
  {product:orange,kind:'owned',weightMode:'net',grams:1000,cost:30000}
 ]});
 const descendant=await op('move',{lot:multi.lot_ids[0],warehouse:w,grams:2000});
 const multiBefore=await c('consignment-case/'+multi.id);
 assert.equal(multiBefore.status,200);
 assert.equal(multiBefore.data.remaining_g,'10000');
 assert.deepEqual(multiBefore.data.lots.map(x=>String(x.id)),[...multi.lot_ids.slice(0,2),String(descendant.id)]);
 await op('open',{opening:0});
 const mixedBody={manifest:multi.id,rows:[
  {lot:descendant.id,mode:'cash',grams:1000,price:200000},
  {lot:multi.lot_ids[1],mode:'named',buyer,grams:3000,price:100000}
 ]};
 for(const lotOutside of [multi.lot_ids[2],batchLot]){
  const rejected=await c('op/consignmentBatch',{...mixedBody,rows:[mixedBody.rows[0],{...mixedBody.rows[1],lot:lotOutside}]},id());
  assert.equal(rejected.status,400);
 }
 assert.equal((await c('consignment-case/'+multi.id)).data.sales.length,0);
 const mixedKey=id(),write=await op('consignmentBatch',mixedBody,mixedKey);
 assert.deepEqual(await op('consignmentBatch',mixedBody,mixedKey),write);
 assert.deepEqual(write.remaining_by_lot,{[descendant.id]:'1000',[multi.lot_ids[1]]:'1000'});
 const groupedCase=(await c('consignment-case/'+multi.id)).data;
 assert.equal(groupedCase.remaining_g,'6000');assert.equal(groupedCase.sales.length,2);
 assert.equal((await other('consignment-case/'+multi.id)).data.sales.length,0);
 const mQuery='settlement-preview?owner='+ownerCon+'&manifest='+multi.id+'&rateBp=800';
 const mPreview=(await c(mQuery)).data;
 assert.deepEqual([mPreview.rows.length,mPreview.gross,mPreview.net],[2,500000,460000]);
 assert.equal((await c('op/settle',{owner:ownerCon,lot:batchLot,rateBp:800,previewKey:mPreview.previewKey},id())).status,400);
 const mClosed=await op('settle',{owner:ownerCon,manifest:multi.id,rateBp:800,previewKey:mPreview.previewKey});
 assert.equal(String((await c('settlement/'+mClosed.id)).data.consignment_manifest_id),multi.id);
 assert.equal((await c('settlement-preview?owner='+ownerCon+'&lot='+batchLot+'&rateBp=750')).data.gross,800000);
 assert.equal((await op('close',{counted:200000})).expected,'200000');
 const comparison={scope:'aggregate_bank',statementBasis:'aggregate_all_accounts',from:dayForRule,through:dayForRule,
  statementOpening:'0',statementDeposits:'0',statementWithdrawals:'0',statementClosing:'0'};
 const reconcile=(await c('bank-reconciliation',comparison)).data;
 assert.equal(reconcile.status,'differences_found');
 assert(BigInt(reconcile.book.withdrawals)>0n);
 assert.notEqual((await other('bank-reconciliation',comparison)).status,200);
 const snapshotBefore=await countDocuments();
 const contract=await op('partnershipTermsCreate',{code:'TERMS-'+suffix,title:'قرارداد آزمایشی',effectiveOn:dayForRule,termsNote:'بدون ثبت مالی',
  shares:[{party:owner,shareBp:4000},{party:holder,shareBp:6000}]});
 assert.deepEqual(contract.shares.map(x=>x.share_bp),[4000,6000]);
 assert.equal((await c('data/partnershipTerms')).data.find(x=>x.id===contract.id).status,'active');
 assert.notEqual((await other('data/partnershipTerms')).status,200);
 assert.deepEqual(await countDocuments(),snapshotBefore);
 const bA=(await op('bankAccountCreate',{code:'BA-'+suffix,label:'حساب آزمایشی الف',bankName:'بانک نمونه'})).id;
 const bB=(await op('bankAccountCreate',{code:'BB-'+suffix,label:'حساب آزمایشی ب'})).id;
 const bC=(await op('bankAccountCreate',{code:'BC-'+suffix,label:'حساب آزمایشی ج'})).id;
 assert.equal((await c('op/bankAccountCreate',{code:'BA-'+suffix.toUpperCase(),label:'تکراری'},id())).status,409);
 assert.equal((await c('op/payment',{party:buyer,amount:1,kind:'receive',method:'bank',bankAccount:988888888},id())).status,400);
 assert.equal((await c('op/payment',{party:buyer,amount:1,kind:'receive',method:'cash',bankAccount:bA},id())).status,400);
 const pre=(await c('bank-reconciliation',comparison)).data.book;
 const by=idVal=>({...comparison,scope:'bank_account',statementBasis:'individual_account',accountId:idVal});
 assert.equal((await c('bank-reconciliation',by(bA))).data.book.closing,'0');
 await op('payment',{party:buyer,amount:100000,kind:'receive',method:'bank',bankAccount:bA});
 await op('payment',{party:owner,amount:40000,kind:'pay',method:'bank',bankAccount:bB});
 const bCheque=await op('cheque',{party:buyer,ref:'ATTR-'+suffix,amount:22000,due:dayForRule,direction:'in'});
 await op('chequeEvent',{cheque:bCheque.id,state:'collection'});
 await op('chequeEvent',{cheque:bCheque.id,state:'cleared',bankAccount:bA});
 await op('manual',{note:'افتتاحیهٔ آزمایشی',opening:true,entries:[
  {account:'bank',bankAccount:bA,side:'debit',amount:5000},{account:'opening',side:'credit',amount:5000}
 ]});
 const bankLot=(await op('lot',{product,owner,kind:'consignment',grams:3000})).id;
 await op('open',{opening:0});
 await op('sale',{buyer,bankReceived:1000,bankAccount:bC,lines:[{lot:bankLot,grams:1000,price:2000}]});
 await op('consignmentBatch',{lot:bankLot,rows:[{mode:'named',buyer,bankReceived:1100,bankAccount:bC,grams:1000,price:2000}]});
 assert.equal((await op('close',{counted:0})).expected,'0');
 const reportA=(await c('bank-reconciliation',{...by(bA),statementDeposits:'127000',statementClosing:'127000'})).data;
 const reportB=(await c('bank-reconciliation',by(bB))).data;
 const reportC=(await c('bank-reconciliation',by(bC))).data;
 assert.equal(reportA.status,'aggregate_totals_match');assert.equal(reportA.label,'حساب آزمایشی الف');
 assert.deepEqual([reportB.book.withdrawals,reportB.book.closing],['40000','-40000']);
 assert.equal(reportC.book.deposits,'2100');
 const accounts=(await c('data/bankAccounts')).data;
 assert.deepEqual([bA,bB,bC].map(key=>accounts.find(row=>row.id===key).balance),['127000','-40000','2100']);
 const afterBank=(await c('bank-reconciliation',comparison)).data.book;
 assert.equal(BigInt(afterBank.closing)-BigInt(pre.closing),89100n);
 assert.equal((await c('bank-reconciliation',{...by(bA),statementBasis:'aggregate_all_accounts'})).status,400);
 assert.notEqual((await other('data/bankAccounts')).status,200);


 if(process.env.MIDAAN_RUN_CLOSE_DAY==='1'){
   const status=(await c('data/fiscalStatus')).data[0];
   const offset=(n)=>new Date(Date.parse(status.today+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
   const year=await op('fiscalCreate',{name:'سال تست',starts:offset(-35),ends:status.today});
   const next=await op('fiscalCreate',{name:'دورهٔ بعدی',starts:offset(1),ends:offset(350)});
   assert.equal((await c('op/fiscalActivate',{year:next.id},id())).status,400);
   const live=await op('fiscalActivate',{year:year.id});
   assert.equal((await c('context/year',{id:String(year.id)})).status,201);
   const pending=await op('cheque',{party:buyer,ref:'DUE-'+suffix,amount:900000,due:status.today});
   const report=(await c('data/nearDueCheques')).data;
   assert.equal(report.find(x=>x.ref==='DUE-'+suffix).due_band,'today');
   const todayTotal=(await c('data/nearDueChequeTotals')).data.find(x=>x.due_band==='today'&&x.direction==='in');
   assert.equal(todayTotal.amount,'900000');
   assert.equal(live.active,true);
   const afterDayShipment=await op('send',{lot:extra,partner:holder,kind:'consignment',grams:1000});
   await op('closeDay',{note:'پایان روز آزمایشی'});
   const blockedShipment=await c('op/sentResult',{shipment:afterDayShipment.id,sold:0,returned:1000,proceeds:0,expectedRemainingGrams:1000},id());
   assert.equal(blockedShipment.status,400);
   assert.match(blockedShipment.data.message,/روز کاری بسته/);
   assert.equal((await c('op/open',{opening:0},id())).status,400);
   const closeKey=id(),closeBody={year:year.id,reason:'پایان دورهٔ آزمایشی'};
   const close=await op('fiscalClose',closeBody,closeKey);
   assert.deepEqual(await op('fiscalClose',closeBody,closeKey),close);
   assert.equal((await c('op/open',{opening:0},id())).status,403);
   const closed=(await c('fiscal-year/'+year.id)).data;
   const projected=(await c('fiscal-year/'+next.id)).data;
   const snap=closed.year.close_snapshot;
   assert.equal(projected.opening.through,status.today);
   assert.deepEqual(projected.opening.carry,snap.carry);
   assert.deepEqual(projected.opening.stock,snap.stock);
   assert.deepEqual(projected.opening.cheques,snap.cheques);
   assert(snap.cheques.some(q=>q.id===String(pending.id)));
   assert.equal(snap.carry.reduce((sum,row)=>sum+BigInt(row.debit)-BigInt(row.credit),0n),0n);
   await op('fiscalReopen',{year:year.id,reason:'کنترل دوباره'});
   assert.equal((await c('data/fiscalStatus')).data[0].usable,true);
   await op('open',{opening:0});
   await op('close',{counted:0});
 }
});
