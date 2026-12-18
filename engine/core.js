import { BadRequestException } from './compat.js?v=e78b8827882e';
export const accounts = ['cash', 'bank', 'receivable', 'payable', 'inventory', 'sales', 'commission', 'cogs', 'loss', 'cost_recovery', 'cheque', 'cheque_collection', 'opening', 'expense', 'issued_cheque', 'storage_revenue'];
export function fail(m) { throw new BadRequestException(m); }
export function n(v, label = 'عدد', min = 0, max = Number.MAX_SAFE_INTEGER) {
    if (typeof v !== 'number' && !(typeof v === 'string' && /^\d+$/.test(v)))
        fail(label + ' نامعتبر است.');
    const x = Number(v);
    if (!Number.isSafeInteger(x) || x < min || x > max)
        fail(label + ' نامعتبر است.');
    return x;
}
export const id = (v) => n(v, 'شناسه', 1);
export function string(v, label = 'متن', required = false, max = 250) {
    const x = typeof v === 'string' ? v.trim() : '';
    if ((required && !x) || x.length > max)
        fail(label + ' نامعتبر است.');
    return x;
}
export function choice(v, options, label = 'نوع') {
    if (!options.includes(v))
        fail(label + ' نامعتبر است.');
    return v;
}
export function prorate(a, b, d) {
    if (a < 0 || b < 0 || d < 1 || ![a, b, d].every(Number.isSafeInteger))
        fail('محاسبه نامعتبر است.');
    return n(((BigInt(a) * BigInt(b) + BigInt(d) / 2n) / BigInt(d)).toString(), 'مبلغ محاسبه‌شده');
}
export const total = (a) => a.reduce((s, x) => n(s + x, 'جمع مبلغ'), 0);
export const row = (account, amount, party, bankAccount) => ({ account, amount, party, ...(bankAccount == null ? {} : { bankAccount }) });
export async function post(c, actor, source, ref, entries, note = '') {
    entries = entries.filter(x => x.amount !== 0);
    if (!entries.length)
        return;
    if (entries.length < 2 || entries.some(e => !accounts.includes(e.account) || !Number.isSafeInteger(e.amount) || (e.bankAccount != null && e.account !== 'bank')) || entries.reduce((s, e) => s + BigInt(e.amount), 0n) !== 0n)
        fail('سند حسابداری متوازن نیست.');
    const j = (await c.query('INSERT INTO journal(actor,source,ref,note) VALUES($1,$2,$3,$4) RETURNING id', [actor, source, ref, note])).rows[0].id;
    for (const e of entries)
        await c.query('INSERT INTO journal_line(journal_id,account,party_id,debit,credit,bank_account_id)VALUES($1,$2,$3,$4,$5,$6)', [j, e.account, e.party ?? null, Math.max(e.amount, 0), Math.max(-e.amount, 0), e.bankAccount ?? null]);
    return j;
}
export async function get(c, q, p, msg = 'رکورد پیدا نشد.') {
    const r = await c.query(q, p);
    return r.rows[0] ?? fail(msg);
}
