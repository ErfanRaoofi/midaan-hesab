import { BadRequestException } from '@nestjs/common';
import type { PoolClient } from 'pg';
export const accounts = [
  'cash',
  'bank',
  'receivable',
  'payable',
  'inventory',
  'sales',
  'commission',
  'cogs',
  'loss',
  'cost_recovery',
  'cheque',
  'cheque_collection',
  'opening',
  'expense',
  'issued_cheque',
  'storage_revenue',
];
export function fail(m: string): never {
  throw new BadRequestException(m);
}
export function n(v: unknown, label = 'عدد', min = 0, max = Number.MAX_SAFE_INTEGER): number {
  if (typeof v !== 'number' && !(typeof v === 'string' && /^\d+$/.test(v)))
    fail(label + ' نامعتبر است.');
  const x = Number(v);
  if (!Number.isSafeInteger(x) || x < min || x > max) fail(label + ' نامعتبر است.');
  return x;
}
export const id = (v: unknown) => n(v, 'شناسه', 1);
export function string(v: unknown, label = 'متن', required = false, max = 250): string {
  const x = typeof v === 'string' ? v.trim() : '';
  if ((required && !x) || x.length > max) fail(label + ' نامعتبر است.');
  return x;
}
export function choice<T extends string>(v: unknown, options: readonly T[], label = 'نوع'): T {
  if (!options.includes(v as T)) fail(label + ' نامعتبر است.');
  return v as T;
}
export function prorate(a: number, b: number, d: number): number {
  if (a < 0 || b < 0 || d < 1 || ![a, b, d].every(Number.isSafeInteger))
    fail('محاسبه نامعتبر است.');
  return n(((BigInt(a) * BigInt(b) + BigInt(d) / 2n) / BigInt(d)).toString(), 'مبلغ محاسبه‌شده');
}
export const total = (a: number[]) => a.reduce((s, x) => n(s + x, 'جمع مبلغ'), 0);
export type Entry = {
  account: string;
  amount: number;
  party?: number | null;
  bankAccount?: number | null;
};
export const row = (
  account: string,
  amount: number,
  party?: number | null,
  bankAccount?: number | null,
): Entry => ({ account, amount, party, ...(bankAccount == null ? {} : { bankAccount }) });
export async function post(
  c: PoolClient,
  actor: number,
  source: string,
  ref: number,
  entries: Entry[],
  note = '',
) {
  entries = entries.filter((x) => x.amount !== 0);
  if (!entries.length) return;
  if (
    entries.length < 2 ||
    entries.some(
      (e) =>
        !accounts.includes(e.account) ||
        !Number.isSafeInteger(e.amount) ||
        (e.bankAccount != null && e.account !== 'bank'),
    ) ||
    entries.reduce((s, e) => s + BigInt(e.amount), 0n) !== 0n
  )
    fail('سند حسابداری متوازن نیست.');
  const j = (
    await c.query('INSERT INTO journal(actor,source,ref,note) VALUES($1,$2,$3,$4) RETURNING id', [
      actor,
      source,
      ref,
      note,
    ])
  ).rows[0].id;
  for (const e of entries)
    await c.query(
      'INSERT INTO journal_line(journal_id,account,party_id,debit,credit,bank_account_id)VALUES($1,$2,$3,$4,$5,$6)',
      [
        j,
        e.account,
        e.party ?? null,
        Math.max(e.amount, 0),
        Math.max(-e.amount, 0),
        e.bankAccount ?? null,
      ],
    );
  return j;
}
export async function get(c: PoolClient, q: string, p: unknown[], msg = 'رکورد پیدا نشد.') {
  const r = await c.query(q, p);
  return r.rows[0] ?? fail(msg);
}
