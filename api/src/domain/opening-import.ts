import type { PoolClient } from 'pg';
import { choice, fail, get, id, n, post, row, string } from '../shared/core.js';
import type { Entry } from '../shared/core.js';

const openingAccounts = ['receivable', 'payable', 'bank', 'opening'] as const;
const record = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail('ردیف افتتاحیه نامعتبر است.');
  return v as Record<string, unknown>;
};
const list = (v: unknown, max: number) => {
  if (!Array.isArray(v) || v.length > max) fail('تعداد ردیف‌های افتتاحیه نامعتبر است.');
  return v.map(record);
};
const ascii = (value: string) => value.replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16));
const has = (v: unknown) => v !== undefined && v !== null && v !== '';
const dueDate = (raw: unknown) => {
  const v = string(raw, 'سررسید چک', true, 10);
  const dt = new Date(v + 'T00:00:00Z');
  if (
    !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v) ||
    !Number.isFinite(dt.valueOf()) ||
    dt.toISOString().slice(0, 10) !== v
  )
    fail('سررسید چک نامعتبر است.');
  return v;
};

// Caller holds the fiscal/market-day exclusive lock. This operation is an initial
// import, not a way to post next year's carry a second time.
export async function executeOpeningImport(c: PoolClient, actor: number, body: unknown) {
  const b = record(body),
    note = string(b.note, 'شرح سند', true);
  if (
    (
      await c.query(
        'SELECT 1 WHERE EXISTS(SELECT 1 FROM journal) OR EXISTS(SELECT 1 FROM cheque) OR EXISTS(SELECT 1 FROM fiscal_year WHERE closed_at IS NOT NULL)',
      )
    ).rowCount
  )
    fail(
      'افتتاحیهٔ اولیه فقط پیش از اولین ثبت مالی مجاز است. برای سال بعد از انتقال ماندهٔ سال مالی استفاده کنید.',
    );
  const bank = async (raw: unknown) => {
    if (!has(raw)) fail('برای ماندهٔ بانک یا چک پرداختی، حساب بانکی فعال را انتخاب کنید.');
    return id(
      (
        await get(
          c,
          'SELECT id FROM bank_account WHERE id=$1 AND active FOR SHARE',
          [id(raw)],
          'حساب بانکی فعال پیدا نشد.',
        )
      ).id,
    );
  };
  const drafts = list(b.parties, 30),
    saved = new Map<string, number>(),
    used = new Set<string>();
  for (const p of drafts) {
    const key = string(p.key, 'شناسهٔ شخص جدید', true, 16);
    if (!/^new:[1-9]\d{0,7}$/.test(key) || saved.has(key))
      fail('طرف‌حساب جدید تکراری یا نامعتبر است.');
    const role = choice(p.role, ['buyer', 'owner'], 'نوع طرف‌حساب');
    const code = ascii(string(p.code, 'کد طرف‌حساب', false, 40)).toUpperCase() || null;
    const person = await get(
      c,
      `INSERT INTO party(name,phone,code,business_roles) VALUES($1,$2,$3,$4)
   ON CONFLICT (upper(code)) WHERE code IS NOT NULL DO NOTHING RETURNING id`,
      [string(p.name, 'نام طرف‌حساب جدید', true), string(p.phone, 'تلفن', false, 32), code, [role]],
      'کد طرف‌حساب تکراری است.',
    );
    saved.set(key, id(person.id));
  }
  const party = async (raw: unknown) => {
    if (typeof raw === 'string' && raw.startsWith('new:')) {
      const p = saved.get(raw);
      if (!p) fail('طرف‌حساب تازه در فرم پیدا نشد.');
      used.add(raw);
      return p;
    }
    return id(
      (
        await get(
          c,
          'SELECT id FROM party WHERE id=$1 AND active AND NOT is_cash_customer FOR SHARE',
          [id(raw)],
          'طرف‌حساب فعال پیدا نشد.',
        )
      ).id,
    );
  };
  const manual: Entry[] = [];
  for (const x of list(b.entries, 50)) {
    const account = choice(x.account, openingAccounts, 'حساب افتتاحیه'),
      side = choice(x.side, ['debit', 'credit'], 'سمت سند');
    const amount = n(x.amount, 'مبلغ ردیف', 1),
      person = account === 'receivable' || account === 'payable';
    if ((!person && has(x.party)) || (account !== 'bank' && has(x.bankAccount)))
      fail('طرف‌حساب یا حساب بانکی با ردیف افتتاحیه سازگار نیست.');
    if (
      (account === 'receivable' && side !== 'debit') ||
      (account === 'payable' && side !== 'credit')
    )
      fail('مطالبات اشخاص بدهکار و بدهی به اشخاص بستانکار ثبت می‌شود.');
    manual.push(
      row(
        account,
        side === 'debit' ? amount : -amount,
        person ? await party(x.party) : null,
        account === 'bank' ? await bank(x.bankAccount) : null,
      ),
    );
  }
  if (manual.reduce((s, x) => s + BigInt(x.amount), 0n) !== 0n)
    fail('جمع بدهکار و بستانکار ردیف‌های مانده برابر نیست.');
  const checks = [],
    refs = new Set<string>();
  for (const x of list(b.cheques, 30)) {
    const direction = choice(x.direction, ['in', 'out'], 'نوع چک'),
      ref = ascii(string(x.ref, 'شناسه چک', true, 64));
    if (refs.has(ref)) fail('شناسهٔ چک تکراری است.');
    refs.add(ref);
    if (direction === 'in' && has(x.bankAccount))
      fail('برای چک دریافتی، حساب وصول بعداً انتخاب می‌شود.');
    const bankAccount = direction === 'out' ? await bank(x.bankAccount) : null;
    const bankName =
      bankAccount === null
        ? string(x.bankName, 'نام بانک چک', false, 100)
        : (
            await get(
              c,
              "SELECT COALESCE(NULLIF(bank_name,''),label) AS name FROM bank_account WHERE id=$1",
              [bankAccount],
            )
          ).name;
    checks.push({
      direction,
      ref,
      bankName,
      bankAccount,
      party: await party(x.party),
      due: dueDate(x.due),
      amount: n(x.amount, 'مبلغ چک', 1),
    });
  }
  if (used.size !== saved.size)
    fail('هر طرف‌حساب تازه باید در یکی از ردیف‌های افتتاحیه انتخاب شود.');
  if (!manual.length && !checks.length) fail('حداقل یک مانده یا چک اول دوره وارد کنید.');
  const entries = [...manual];
  for (const q of checks) {
    // The customer/supplier balances entered above are already net of these outstanding instruments.
    // Import the existing asset/liability against opening equity, not a new receipt or payment.
    if (q.direction === 'in') entries.push(row('cheque', q.amount), row('opening', -q.amount));
    else entries.push(row('opening', q.amount), row('issued_cheque', -q.amount, q.party));
  }
  const seq = await get(c, "SELECT nextval(pg_get_serial_sequence('journal','id')) AS id", []);
  const journal = await post(c, actor, 'opening_import', id(seq.id), entries, note);
  const cheque_ids = [];
  for (const q of checks) {
    const state = q.direction === 'in' ? 'received' : 'issued';
    const item = await get(
      c,
      `INSERT INTO cheque(party_id,ref,amount,due,state,direction,bank_name,opening_journal_id,opening_bank_account_id)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(ref) DO NOTHING RETURNING id`,
      [q.party, q.ref, q.amount, q.due, state, q.direction, q.bankName, journal, q.bankAccount],
      'شناسهٔ چک قبلاً ثبت شده است.',
    );
    await c.query('INSERT INTO cheque_event(cheque_id,actor,state) VALUES($1,$2,$3)', [
      item.id,
      actor,
      state,
    ]);
    cheque_ids.push(item.id);
  }
  return { id: journal, cheque_ids };
}
