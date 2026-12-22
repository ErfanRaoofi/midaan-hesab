import {
  d2j,
  isValidJalaaliDate,
  j2d,
  jalaaliMonthLength,
  toGregorian,
  toJalaali,
} from 'jalaali-js';
import { asciiDigits, faDigits } from './locale';

export type PersianDate = { jy: number; jm: number; jd: number };
export const MIN_PERSIAN_YEAR = 1200;
export const MAX_PERSIAN_YEAR = 1599;
export const persianMonths = [
  'فروردین',
  'اردیبهشت',
  'خرداد',
  'تیر',
  'مرداد',
  'شهریور',
  'مهر',
  'آبان',
  'آذر',
  'دی',
  'بهمن',
  'اسفند',
];
export const persianWeekdays = [
  'شنبه',
  'یکشنبه',
  'دوشنبه',
  'سه‌شنبه',
  'چهارشنبه',
  'پنجشنبه',
  'جمعه',
];
const tehran = new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn', {
  timeZone: 'Asia/Tehran',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const pad = (n: number) => String(n).padStart(2, '0');
export const inYearRange = (year: number) => year >= MIN_PERSIAN_YEAR && year <= MAX_PERSIAN_YEAR;
export const monthDays = jalaaliMonthLength;
export function parsePersianDate(raw: string): PersianDate | null {
  const text = asciiDigits(raw)
    .replace(/[\u200e\u200f]/g, '')
    .trim();
  const m =
    /^(\d{4})[./-](\d{1,2})[./-](\d{1,2})$/.exec(text) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(text);
  if (!m) return null;
  const jy = Number(m[1]),
    jm = Number(m[2]),
    jd = Number(m[3]);
  if (!inYearRange(jy) || !isValidJalaaliDate(jy, jm, jd)) return null;
  return { jy, jm, jd };
}
export function displayPersianDate({ jy, jm, jd }: PersianDate) {
  return faDigits(jy + '/' + pad(jm) + '/' + pad(jd));
}
export function asIsoDate({ jy, jm, jd }: PersianDate) {
  const { gy, gm, gd } = toGregorian(jy, jm, jd);
  return gy + '-' + pad(gm) + '-' + pad(gd);
}
export function todayInTehran(now = new Date()): PersianDate {
  const part = Object.fromEntries(tehran.formatToParts(now).map((p) => [p.type, p.value]));
  return toJalaali(Number(part['year']), Number(part['month']), Number(part['day']));
}
export function firstWeekday(jy: number, jm: number) {
  const { gy, gm, gd } = toGregorian(jy, jm, 1);
  return (new Date(Date.UTC(gy, gm - 1, gd)).getUTCDay() + 1) % 7;
}
export function shiftPersianDay(date: PersianDate, days: number) {
  return d2j(j2d(date.jy, date.jm, date.jd) + days);
}
