import { fail } from '../shared/core.js';

type Phone = { label: string; number: string };
export type ChamberProfile = {
  hallNumber: string;
  boothNumber: string;
  address: string;
  phones: Phone[];
  image: string | null;
};
export const emptyChamberProfile = (): ChamberProfile => ({
  hallNumber: '',
  boothNumber: '',
  address: '',
  phones: [],
  image: null,
});
const ascii = (s: string) =>
  s.replace(/[۰-۹٠-٩]/g, (d) =>
    String(d.charCodeAt(0) - (d.charCodeAt(0) >= 0x6f0 ? 0x6f0 : 0x660)),
  );
const value = (v: unknown, label: string, max: number, required = false) => {
  if (v === undefined && !required) return '';
  if (typeof v !== 'string') return fail(label + ' نامعتبر است.');
  const s = v.trim().normalize('NFC');
  if ((required && !s) || s.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s))
    return fail(label + ' نامعتبر است.');
  return s;
};

const jpegError = () =>
  fail('تصویر معتبر نیست. فایل JPG، PNG یا WebP را دوباره از فرم انتخاب کنید.');
function picture(raw: unknown) {
  if (raw == null || raw === '') return null;
  const prefix = 'data:image/jpeg;base64,';
  if (typeof raw !== 'string' || raw.length > prefix.length + 327680 || !raw.startsWith(prefix))
    return jpegError();
  const b64 = raw.slice(prefix.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return jpegError();
  let b: string;
  try {
    b = atob(b64);
  } catch {
    return jpegError();
  }
  const byte = (pos: number) => b.charCodeAt(pos);
  if (
    b.length < 18 ||
    byte(0) !== 0xff ||
    byte(1) !== 0xd8 ||
    byte(b.length - 2) !== 0xff ||
    byte(b.length - 1) !== 0xd9
  )
    return jpegError();
  let dimensions = false;
  for (let pos = 2; pos < b.length - 2;) {
    if (byte(pos++) !== 0xff) return jpegError();
    while (byte(pos) === 0xff) pos++;
    const marker = byte(pos++),
      length = (byte(pos) << 8) | byte(pos + 1);
    if (length < 2 || pos + length > b.length - 2) return jpegError();
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 8 || dimensions || byte(pos + 2) !== 8) return jpegError();
      const h = (byte(pos + 3) << 8) | byte(pos + 4),
        w = (byte(pos + 5) << 8) | byte(pos + 6);
      if (w < 1 || h < 1 || w > 920 || h > 920) return jpegError();
      dimensions = true;
    }
    if (marker === 0xda) return dimensions ? raw : jpegError();
    pos += length;
  }
  return jpegError();
}

export function chamberFields(body: any) {
  const name = value(body?.name, 'نام حجره', 90, true);
  if (/[\r\n]/.test(name)) fail('نام حجره باید یک خط باشد.');
  const rawPhones = body?.phones === undefined ? [] : body.phones;
  if (!Array.isArray(rawPhones) || rawPhones.length > 12)
    fail('حداکثر ۱۲ شمارهٔ تماس می‌توان ثبت کرد.');
  const seen = new Set<string>();
  const phones = rawPhones.map((p): Phone => {
    const label = value(p?.label, 'نام تماس', 60, true);
    const number = ascii(value(p?.number, 'شمارهٔ تماس', 40, true))
      .replace(/[\s()-]/g, '')
      .replace(/^00(?=\d)/, '+');
    if (!/^\+?[0-9]{3,18}$/.test(number))
      fail('شمارهٔ تماس را با رقم و در صورت نیاز با + وارد کنید.');
    if (seen.has(number)) fail('شمارهٔ تماس تکراری است.');
    seen.add(number);
    return { label, number };
  });
  const profile: ChamberProfile = {
    hallNumber: value(body?.hallNumber, 'شمارهٔ تالار', 30),
    boothNumber: value(body?.boothNumber, 'شمارهٔ غرفه', 30),
    address: value(body?.address, 'آدرس', 350),
    phones,
    image: picture(body?.image),
  };
  return { name, profile };
}

export function chamberRevision(v: unknown) {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0 || v >= 2147483647)
    fail('نسخهٔ پروندهٔ حجره نامعتبر است.');
  return v;
}
