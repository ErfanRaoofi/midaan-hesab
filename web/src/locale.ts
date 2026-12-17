export type CurrencyUnit='rial'|'toman';
const persian='۰۱۲۳۴۵۶۷۸۹';
const latin='0123456789';
const faInteger=new Intl.NumberFormat('fa-IR',{maximumFractionDigits:0});
export const faDigits=(s:unknown)=>String(s??'').replace(/[0-9]/g,x=>persian[+x]);
export const asciiDigits=(s:unknown)=>String(s??'').replace(/[۰-۹]/g,x=>latin[persian.indexOf(x)]).replace(/[٠-٩]/g,x=>String(x.charCodeAt(0)-1632));
export function inputDigits(value:unknown,decimal=true):string{
 const text=faDigits(asciiDigits(value));
 return decimal?text.replace(/\./g,'٫'):text;
}
export const ungroup=(s:unknown)=>asciiDigits(s).replace(/[٬,\s\u200e\u200f]/g,'').replace(/٫/g,'.');
export const unitName=(unit:CurrencyUnit)=>unit==='toman'?'تومان':'ریال';
export function amountInRials(raw:unknown,unit:CurrencyUnit,label='مبلغ'):number{
 const s=ungroup(raw);const pattern=unit==='rial'?/^\d+$/:/^\d+(?:\.\d)?$/;
 if(!pattern.test(s))throw Error(label+(unit==='toman'?' را با حداکثر یک رقم اعشار وارد کنید.':' را با عدد صحیح وارد کنید.'));
 const [whole,fraction='0']=s.split('.');
 const result=unit==='rial'?BigInt(whole):BigInt(whole)*10n+BigInt(fraction);
 if(result>BigInt(Number.MAX_SAFE_INTEGER))throw Error(label+' خارج از محدوده است.');
 return Number(result);
}
export function displayAmount(rials:bigint|number|string,unit:CurrencyUnit):string{
 const n=BigInt(rials);
 if(unit==='rial')return faInteger.format(n);
 const abs=n<0n?-n:n,rem=abs%10n;
 return (n<0n?'−':'')+faInteger.format(abs/10n)+(rem?'٫'+faDigits(rem):'');
}
export function displayInteger(x:bigint|number|string){return faInteger.format(BigInt(x));}
const ones=['','یک','دو','سه','چهار','پنج','شش','هفت','هشت','نه'];
const teens=['ده','یازده','دوازده','سیزده','چهارده','پانزده','شانزده','هفده','هجده','نوزده'];
const tens=['','','بیست','سی','چهل','پنجاه','شصت','هفتاد','هشتاد','نود'];
const hundreds=['','صد','دویست','سیصد','چهارصد','پانصد','ششصد','هفتصد','هشتصد','نهصد'];
const scales=['','هزار','میلیون','میلیارد','تریلیون','کوادریلیون','کوینتیلیون','سکستیلیون','سپتیلیون','اکتیلیون','نانیلیون','دسیلیون'];
export function integerWords(n:bigint):string{
 if(n<0n)return 'منفی '+integerWords(-n);
 if(!n)return 'صفر';
 const chunks:string[]=[];const original=n;
 for(let i=0;n;n/=1000n,i++){
  if(i>=scales.length)return faInteger.format(original); // fallback only for unsupported magnitudes
  let v=Number(n%1000n);if(!v)continue;
  const h=hundreds[Math.floor(v/100)];v%=100;
  const group=[h,...(v>=10&&v<=19?[teens[v-10]]:[tens[Math.floor(v/10)],ones[v%10]])].filter(Boolean).join(' و ');
  chunks.unshift(group+(scales[i]?' '+scales[i]:''));
 }
 return chunks.join(' و ');
}
export function amountWords(rials:bigint|number|string,unit:CurrencyUnit):string{
 const n=BigInt(rials);
 if(unit==='rial')return integerWords(n)+' ریال';
 const abs=n<0n?-n:n,whole=abs/10n,rem=abs%10n;
 if(!whole&&rem)return (n<0n?'منفی ':'')+integerWords(rem)+' ریال';
 return (n<0n?'منفی ':'')+integerWords(whole)+' تومان'+(rem?' و '+integerWords(rem)+' ریال':'');
}
export function entryText(raw:string){
 const s=ungroup(raw);
 if(!/^\d+(?:\.\d*)?$/.test(s))return faDigits(raw);
 const [whole,decimals]=s.split('.');
 return faInteger.format(BigInt(whole))+(decimals!==undefined?'٫'+faDigits(decimals):'');
}
