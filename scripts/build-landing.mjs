/** Build the operational variant of the shared branded landing, with no training bootstrap. */
import { readFile, writeFile, copyFile } from 'node:fs/promises';
const source = new URL('../preview/src/', import.meta.url);
const dist = new URL('../dist/web/browser/', import.meta.url);
let html = await readFile(new URL('landing.html', source), 'utf8');
const replace = (old, value) => {
  if (!html.includes(old)) throw Error('Landing template changed: ' + old);
  html = html.replaceAll(old, value);
};
replace('href="./landing.html"', 'href="/"');
replace('href="./index.html"', 'href="/app/login"');
replace('ورود به دمو', 'ورود به حسابداری');
replace('مشاهدهٔ دموی تعاملی', 'ورود به میز کار حجره');
replace('باز کردن دمو', 'ورود به حسابداری');
replace('>ورود</a>', '>ورود به حساب</a>');
replace('href="./guide.html"', 'href="https://erfanraoofi.github.io/midaan-hesab/landing.html"');
replace('راهنمای تمرین', 'مشاهدهٔ محیط آزمایشی جداگانه');
replace('راهنمای تست', 'محیط آزمایشی جداگانه');
replace(
  'نسخهٔ آزمایشی · دمو با دادهٔ ساختگی و بدون اطلاعات واقعی',
  'محیط عملیاتی · با حساب کاربری و دسترسی اختصاص‌یافته وارد شوید.',
);
replace('بدانید چه چیزی را تست می‌کنید.', 'برای ورود به میز کار حجره');
replace('آیا برای دیدن دمو نصب لازم است؟', 'چطور وارد حسابداری حجره شوم؟');
replace(
  'نه. دمو در مرورگر باز می‌شود و دادهٔ تمرینی دارد. اطلاعات واقعی وارد نکنید؛ با\n              تازه‌سازی، داده‌های تمرین پاک می‌شوند.',
  'از دکمهٔ ورود به حسابداری استفاده کنید. پس از ورود، حجره و سال مالی مجاز خود را انتخاب کنید.',
);
replace('آیا دمو همان نسخهٔ نصب‌شده در حجره است؟', 'آیا محیط تمرین از حسابداری جداست؟');
replace(
  'نه. دمو برای امتحان گردش‌هاست. نصب روی شبکهٔ داخلی، چاپگر و استفادهٔ عملیاتی باید\n              جداگانه تست شوند.',
  'بله. محیط تمرین در نشانی جداگانه‌ای با دادهٔ ساختگی است. اطلاعات واقعی را فقط در محیط عملیاتی مجاز ثبت کنید.',
);
replace('شروع از محیط تمرین', 'ورود به فضای کاری');
replace('یک روز کاری حجره را در دمو ببینید.', 'بار و حساب، سرِ جاش.');
replace('نسخهٔ آزمایشی مستقل', 'حسابداری میدان بار');
replace('معرفی محصول · تصویر نمایشی', 'بار تازهٔ میدان · تصویر نمایشی');
await writeFile(new URL('landing.html', dist), html);
await copyFile(new URL('landing.css', source), new URL('landing.css', dist));
await copyFile(new URL('../web/src/theme.css', import.meta.url), new URL('theme.css', dist));
