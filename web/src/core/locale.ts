export type CurrencyUnit = 'rial' | 'toman';
const persian = '۰۱۲۳۴۵۶۷۸۹';
const latin = '0123456789';
const faInteger = new Intl.NumberFormat('fa-IR-u-nu-arabext', { maximumFractionDigits: 0 });
export const faDigits = (s: unknown) =>
  String(s ?? '').replace(/[0-9٠-٩]/g, (x) => persian[x.charCodeAt(0) - (x < '٠' ? 48 : 1632)]);
export const asciiDigits = (s: unknown) =>
  String(s ?? '')
    .replace(/[۰-۹]/g, (x) => latin[persian.indexOf(x)])
    .replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 1632));
export function inputDigits(value: unknown, decimal = true): string {
  const text = faDigits(asciiDigits(value));
  return decimal ? text.replace(/\./g, '٫') : text;
}
const isGroupingSpace = (char: string) => /[٬,\s\u200e\u200f]/.test(char);
const withoutGrouping = (text: string) => text.replace(/[٬,\s\u200e\u200f]/g, '');
export const ungroup = (s: unknown) => withoutGrouping(asciiDigits(s)).replace(/٫/g, '.');

/** Format only numeric text. Keep drafts such as "۰٫", trailing zeroes and invalid text intact. */
export function liveNumberEntry(raw: string, start = raw.length, end = start) {
  const localized = inputDigits(raw);
  const plain = withoutGrouping(localized);
  if (!/^[۰-۹]*(?:٫[۰-۹]*)?$/.test(plain)) return { value: localized, start, end };
  const [whole, fraction] = plain.split('٫');
  const first = whole.length % 3 || 3;
  const groups = [whole.slice(0, first)];
  for (let i = first; i < whole.length; i += 3) groups.push(whole.slice(i, i + 3));
  const value = groups.join('٬') + (fraction === undefined ? '' : '٫' + fraction);
  if (value === localized) return { value, start, end };
  const position = (offset: number) => {
    let seen = 0,
      i = 0;
    const count = withoutGrouping(localized.slice(0, offset)).length;
    while (i < value.length && seen < count) {
      if (value[i] !== '٬') seen++;
      i++;
    }
    // If the original caret was past a separator, keep that side of the logical digit boundary.
    if (offset > 0 && isGroupingSpace(localized[offset - 1]) && value[i] === '٬') i++;
    return i;
  };
  return { value, start: position(start), end: position(end) };
}

/** If the caret touches a generated separator, delete the neighboring digit rather than restoring the separator forever. */
export function deleteAtGrouping(value: string, caret: number, backward: boolean) {
  const plain = withoutGrouping(value);
  if (!/^[۰-۹]+(?:٫[۰-۹]*)?$/.test(plain)) return null;
  const separator = backward ? caret - 1 : caret;
  const digit = backward ? separator - 1 : separator + 1;
  if (value[separator] !== '٬' || !/[۰-۹]/.test(value[digit] ?? '')) return null;
  return liveNumberEntry(value.slice(0, digit) + value.slice(digit + 1), backward ? digit : caret);
}
export const unitName = (unit: CurrencyUnit) => (unit === 'toman' ? 'تومان' : 'ریال');
export function amountInRials(raw: unknown, unit: CurrencyUnit, label = 'مبلغ'): number {
  const s = ungroup(raw);
  const pattern = unit === 'rial' ? /^\d+$/ : /^\d+(?:\.\d)?$/;
  if (!pattern.test(s))
    throw Error(
      label +
        (unit === 'toman' ? ' را با حداکثر یک رقم اعشار وارد کنید.' : ' را با عدد صحیح وارد کنید.'),
    );
  const [whole, fraction = '0'] = s.split('.');
  const result = unit === 'rial' ? BigInt(whole) : BigInt(whole) * 10n + BigInt(fraction);
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) throw Error(label + ' خارج از محدوده است.');
  return Number(result);
}
export function displayAmount(rials: bigint | number | string, unit: CurrencyUnit): string {
  const n = BigInt(rials);
  if (unit === 'rial') return faInteger.format(n);
  const abs = n < 0n ? -n : n,
    rem = abs % 10n;
  return (n < 0n ? '−' : '') + faInteger.format(abs / 10n) + (rem ? '٫' + faDigits(rem) : '');
}
export function displayInteger(x: bigint | number | string) {
  return faInteger.format(BigInt(x));
}
const ones = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه'];
const teens = [
  'ده',
  'یازده',
  'دوازده',
  'سیزده',
  'چهارده',
  'پانزده',
  'شانزده',
  'هفده',
  'هجده',
  'نوزده',
];
const tens = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
const hundreds = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
const scales = [
  '',
  'هزار',
  'میلیون',
  'میلیارد',
  'تریلیون',
  'کوادریلیون',
  'کوینتیلیون',
  'سکستیلیون',
  'سپتیلیون',
  'اکتیلیون',
  'نانیلیون',
  'دسیلیون',
];
export function integerWords(n: bigint): string {
  if (n < 0n) return 'منفی ' + integerWords(-n);
  if (!n) return 'صفر';
  const chunks: string[] = [];
  const original = n;
  for (let i = 0; n; n /= 1000n, i++) {
    if (i >= scales.length) return faInteger.format(original); // fallback only for unsupported magnitudes
    let v = Number(n % 1000n);
    if (!v) continue;
    const h = hundreds[Math.floor(v / 100)];
    v %= 100;
    const group = [
      h,
      ...(v >= 10 && v <= 19 ? [teens[v - 10]] : [tens[Math.floor(v / 10)], ones[v % 10]]),
    ]
      .filter(Boolean)
      .join(' و ');
    chunks.unshift(group + (scales[i] ? ' ' + scales[i] : ''));
  }
  return chunks.join(' و ');
}
export function amountWords(rials: bigint | number | string, unit: CurrencyUnit): string {
  const n = BigInt(rials);
  if (unit === 'rial') return integerWords(n) + ' ریال';
  const abs = n < 0n ? -n : n,
    whole = abs / 10n,
    rem = abs % 10n;
  if (!whole && rem) return (n < 0n ? 'منفی ' : '') + integerWords(rem) + ' ریال';
  return (
    (n < 0n ? 'منفی ' : '') +
    integerWords(whole) +
    ' تومان' +
    (rem ? ' و ' + integerWords(rem) + ' ریال' : '')
  );
}
export function isLoneZero(raw: unknown): boolean {
  return /^0+(?:\.0*)?$/.test(ungroup(raw));
}
export function withoutLeadingZeros(raw: string): string {
  const entry = liveNumberEntry(raw).value;
  const plain = ungroup(entry);
  if (!/^\d+(?:\.\d*)?$/.test(plain)) return entry;
  const [whole, fraction] = plain.split('.');
  const trimmed = whole.replace(/^0+(?=\d)/, '') || '0';
  return liveNumberEntry(trimmed + (fraction !== undefined ? '.' + fraction : '')).value;
}
export function moneyHintLines(
  raw: unknown,
  unit: CurrencyUnit,
): { amount: string; words: string } | null {
  try {
    const rials = amountInRials(raw, unit);
    return {
      amount: displayAmount(rials, 'toman') + ' تومان',
      words: amountWords(rials, 'toman'),
    };
  } catch {
    return null;
  }
}
export function moneyHint(raw: unknown, unit: CurrencyUnit): string {
  const lines = moneyHintLines(raw, unit);
  return lines ? lines.amount + '\n' + lines.words : '';
}
export function entryText(raw: string) {
  const s = ungroup(raw);
  if (!/^\d+(?:\.\d*)?$/.test(s)) return faDigits(raw);
  const [whole, decimals] = s.split('.');
  return faInteger.format(BigInt(whole)) + (decimals !== undefined ? '٫' + faDigits(decimals) : '');
}
