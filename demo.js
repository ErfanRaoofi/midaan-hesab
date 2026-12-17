(() => {
 const now = new Date(), ago = min => new Date(+now-60000*min).toISOString();
 const parties = [{id:1,name:'خریدار نمونهٔ بهار'},{id:2,name:'خریدار نمونهٔ باران'},{id:3,name:'صاحب‌بار نمونهٔ سرو'},{id:4,name:'صاحب‌بار نمونهٔ دنا'}];
 const lots = [{id:31,product:'سیب قرمز',owner:parties[2].name,kind:'consignment',warehouse:'سردخانهٔ نمونه',remaining_g:285000},{id:32,product:'پرتقال',owner:parties[3].name,kind:'owned',warehouse:'انبار حجره',remaining_g:156500},{id:33,product:'خیار',owner:parties[2].name,kind:'partnership',warehouse:'انبار حجره',remaining_g:91750}];
 const bills = new Map(), tx = new Map(), user = {id:101,username:'کاربر آزمایشی',role:'admin'};
 const invoices = [], row = (lot,grams,price,discount=0) => ({lot_id:lot.id,product_label:lot.product,grams,price,discount,total:Math.round(grams*price/1000)-discount,returned_g:0});
 function bill(id,buyer,lines,received,bank_received,min=0){
  const total=lines.reduce((n,l)=>n+l.total,0);
  const rec={id,buyer,buyer_name:buyer,total,received,bank_received,due:total-received-bank_received,created_at:ago(min)};
  const full={...rec,note:'فقط برای نمایش، سند مالی واقعی نیست.',lines:lines.map((l,i)=>({...l,id:i+1,line_total:l.total}))};
  invoices.unshift(rec);bills.set(id,full);return rec;
 }
 bill(142,parties[0].name,[row(lots[0],8500,850000)],2500000,0,180);
 bill(143,parties[1].name,[row(lots[1],12000,690000)],0,8280000,124);
 bill(144,parties[0].name,[row(lots[2],6250,440000),row(lots[1],5000,690000)],1200000,2000000,65);
 let next=145;
 const journal=[{id:226,source:'sale',debit:6200000,credit:6200000,note:'فروش نمونهٔ فاکتور ۱۴۴',created_at:ago(65)}];
 const data={invoices,lots,parties,journal,warehouses:[{id:0,name:'انبار حجره'},{id:1,name:'سردخانهٔ نمونه'}],products:lots.map((l,i)=>({id:i+1,code:'P0'+(i+1),name:l.product})),
  shipments:[{id:9,lot_id:31,partner:'بارکن نمونه',grams:20000,sold_g:0,state:'open'}],
  settlements:[{id:12,owner:parties[2].name,gross:7250000,commission:580000,charge:120000,net:6550000,note:'صافی نمونه'}],
  payments:[{id:21,party:parties[0].name,kind:'receive',method:'cash',amount:1200000,created_at:ago(65)}],
  cheques:[{id:8,ref:'نمونه-۰۸',direction:'in',party:parties[0].name,due:new Date(+now+86400000*10).toISOString().slice(0,10),amount:8000000,state:'received'}],
  shifts:[{id:10,cashbox:'صندوق نمونه',opened_at:ago(250),opening:5000000,expected:8700000}],
  cashboxes:[{id:0,name:'صندوق نمونه',shift_id:10,opened_at:ago(250)}],
  balances:[{account:'receivable',party:parties[0].name,debit:13425000,credit:5700000,balance:7725000}],
  movements:lots.map(l=>({lot_id:l.id,product:l.product,warehouse:l.warehouse,delta_g:l.remaining_g,reason:'intake',created_at:ago(240)})),
  adjustments:[],transfers:[],days:[],users:[user]};
 const json=(value,status=200)=>Response.json(value,{status});
 const original=globalThis.fetch.bind(globalThis);
 globalThis.fetch=async (input,opts={})=>{
  const url=new URL(typeof input==='object'?(input.url??input.href):input,location.href);
  if(url.origin!==location.origin||!url.pathname.startsWith('/api/'))return original(input,opts);
  const path=url.pathname.slice(5);
  if(path==='me'||path==='login')return json(user);
  if(path==='logout')return json({demo:true});
  if(path==='health')return json({status:'demo'});
  if(path.startsWith('data/'))return json(data[path.slice(5)]??[]);
  if(path.startsWith('invoice/'))return bills.has(+path.slice(8))?json(bills.get(+path.slice(8))):json({message:'فاکتور نمونه پیدا نشد.'},404);
  if(path.startsWith('journal/'))return json([{id:1,account:'receivable',party:parties[0].name,debit:6200000,credit:0},{id:2,account:'sales',debit:0,credit:6200000}]);
  if(path==='op/sale'){
   try{
    const b=JSON.parse(opts.body??'{}'), key=new Headers(opts.headers).get('Idempotency-Key');
    if(key&&tx.has(key))return json(tx.get(key));
    const buyer=parties.find(x=>x.id===+b.buyer);
    if(!buyer||!Array.isArray(b.lines)||!b.lines.length)throw Error('خریدار و اقلام فاکتور را انتخاب کنید.');
    const needed=new Map();
    const lines=b.lines.map(x=>{
     const lot=lots.find(l=>l.id===+x.lot),g=+x.grams,p=+x.price,d=+x.discount||0;
     if(!lot||g<=0||p<=0||d<0||![g,p,d].every(Number.isSafeInteger))throw Error('بار، وزن و نرخ معتبر وارد کنید.');
     needed.set(lot,(needed.get(lot)||0)+g);
     if(needed.get(lot)>lot.remaining_g)throw Error('ماندهٔ بار برای این فروش کافی نیست.');
     const out=row(lot,g,p,d);
     if(!Number.isSafeInteger(g*p)||!Number.isSafeInteger(out.total)||out.total<0)throw Error('نرخ، وزن یا تخفیف قابل قبول نیست.');
     return out;
    });
    const got=+b.received||0, bank=+b.bankReceived||0;
    if(got<0||bank<0||got+bank>lines.reduce((n,l)=>n+l.total,0))throw Error('مبلغ دریافتی نمی‌تواند از جمع فاکتور بیشتر باشد.');
    for(const [lot,g] of needed)lot.remaining_g-=g;
    const rec=bill(next++,buyer.name,lines,got,bank);
    if(key)tx.set(key,rec);
    return json(rec,201);
   }catch(e){return json({message:e.message},400);}
  }
  return json({message:'در پیش‌نمایش فقط ثبت فاکتور نمونه فعال است.'},400);
 };
})();
