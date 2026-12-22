import type { PoolClient } from 'pg';
import { choice, fail, get, id, string } from '../shared/core.js';

export const bankStatementRoles = ['admin', 'accountant'] as const;
type BankActor = { id: number; role: string };
const MAX_ITEMS = 200;
const MAX_DAYS = 366;
const MAX_BIGINT = 9_223_372_036_854_775_807n;
function allowed(role: string) {
  if (!bankStatementRoles.some((r) => r === role)) fail('دسترسی ندارید.');
}
function input(raw: unknown, keys: readonly string[]) {
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).some((k) => !keys.includes(k))
  )
    fail('اطلاعات صورت‌حساب نامعتبر است.');
  return raw as Record<string, unknown>;
}
function iso(v: unknown, label: string) {
  if (typeof v !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v)) fail(label + ' نامعتبر است.');
  const date = new Date(v + 'T00:00:00Z');
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== v)
    fail(label + ' نامعتبر است.');
  return v;
}
function dates(b: Record<string, unknown>) {
  const from = iso(b.from, 'تاریخ شروع'),
    through = iso(b.through, 'تاریخ پایان');
  if (from > through || (Date.parse(through) - Date.parse(from)) / 86_400_000 >= MAX_DAYS)
    fail('بازه باید بین یک تا ۳۶۶ روز باشد.');
  return [from, through];
}
function amount(raw: unknown) {
  const text = typeof raw === 'number' && Number.isSafeInteger(raw) ? String(raw) : raw;
  if (typeof text !== 'string' || !/^\d{1,19}$/.test(text))
    fail('مبلغ باید عدد صحیح مثبت به ریال باشد.');
  const v = BigInt(text);
  if (v < 1n || v > MAX_BIGINT) fail('مبلغ صورت‌حساب خارج از محدوده است.');
  return v.toString();
}
function reference(raw: unknown) {
  if (typeof raw !== 'string') fail('مرجع ردیف صورت‌حساب لازم است.');
  const ref = raw
    .normalize('NFKC')
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) - (d >= '۰' ? 0x06f0 : 0x0660)));
  if (/[\u0000-\u001f\u007f]/.test(ref)) fail('مرجع ردیف صورت‌حساب نامعتبر است.');
  return string(ref, 'مرجع ردیف صورت‌حساب', true, 100);
}
const accountSql = 'SELECT id::text,label,bank_name,active FROM bank_account WHERE id=$1';
const accountFor = (c: PoolClient, raw: unknown) =>
  get(c, accountSql, [id(raw)], 'حساب بانکی پیدا نشد.');
const statementProjection = `SELECT s.id::text,s.bank_account_id::text AS account_id,s.statement_day::text AS day,
 s.reference,s.direction,s.amount::text,s.note,s.recorded_at,m.id::text AS match_id,m.journal_line_id::text,
 j.id::text AS journal_id,(j.created_at AT TIME ZONE 'Asia/Tehran')::date::text AS posted_day,m.linked_at
 FROM bank_statement_row s LEFT JOIN bank_statement_match m ON m.statement_id=s.id AND m.reversed_at IS NULL
 LEFT JOIN journal_line l ON l.id=m.journal_line_id LEFT JOIN journal j ON j.id=l.journal_id`;
const statementFor = (c: PoolClient, raw: unknown) =>
  get(c, statementProjection + ' WHERE s.id=$1', [id(raw)], 'ردیف صورت‌حساب پیدا نشد.');
const limited = (rows: Record<string, unknown>[]) => ({
  rows: rows.slice(0, MAX_ITEMS),
  truncated: rows.length > MAX_ITEMS,
});

export async function readBankStatementRows(c: PoolClient, role: string, body: unknown) {
  allowed(role);
  const b = input(body, ['accountId', 'from', 'through', 'status']);
  const account = await accountFor(c, b.accountId),
    [from, through] = dates(b);
  const status = choice(b.status ?? 'all', ['all', 'matched', 'unmatched'], 'فیلتر تطبیق');
  const { rows } = await c.query(
    statementProjection +
      `
  WHERE s.bank_account_id=$1 AND s.statement_day BETWEEN $2::date AND $3::date
  AND ($4='all' OR ($4='matched' AND m.id IS NOT NULL) OR ($4='unmatched' AND m.id IS NULL))
  ORDER BY s.statement_day,s.id LIMIT $5`,
    [account.id, from, through, status, MAX_ITEMS + 1],
  );
  return { account, ...limited(rows) };
}

export async function readBankStatementCandidates(c: PoolClient, role: string, body: unknown) {
  allowed(role);
  const b = input(body, ['statementId', 'from', 'through']),
    [from, through] = dates(b);
  const statement = await statementFor(c, b.statementId);
  if (statement.match_id) return { statement, candidates: [], truncated: false };
  const { rows } = await c.query(
    `SELECT l.id::text AS journal_line_id,j.id::text AS journal_id,
  (j.created_at AT TIME ZONE 'Asia/Tehran')::date::text AS posted_day,j.source,j.ref::text,j.note,
  CASE WHEN l.debit>0 THEN 'deposit' ELSE 'withdrawal' END AS direction,(l.debit+l.credit)::text AS amount
  FROM journal_line l JOIN journal j ON j.id=l.journal_id
  WHERE l.account='bank' AND l.bank_account_id=$1 AND j.source<>'opening_import'
  AND NOT EXISTS(SELECT 1 FROM journal_correction c WHERE c.deposit_id IS NOT NULL AND j.id IN(c.original_journal_id,c.inverse_journal_id))
  AND (($2='deposit' AND l.debit=$3::bigint AND l.credit=0) OR ($2='withdrawal' AND l.credit=$3::bigint AND l.debit=0))
  AND j.created_at>=($4::date::timestamp AT TIME ZONE 'Asia/Tehran')
  AND j.created_at<(($5::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
  AND NOT EXISTS(SELECT 1 FROM bank_statement_match m WHERE m.journal_line_id=l.id AND m.reversed_at IS NULL)
  ORDER BY j.created_at,j.id,l.id LIMIT $6`,
    [statement.account_id, statement.direction, statement.amount, from, through, MAX_ITEMS + 1],
  );
  const result = limited(rows);
  return { statement, candidates: result.rows, truncated: result.truncated };
}

export async function readBankStatementHistory(c: PoolClient, role: string, body: unknown) {
  allowed(role);
  const b = input(body, ['statementId']),
    statement = await statementFor(c, b.statementId);
  const { rows } = await c.query(
    `SELECT m.id::text,m.journal_line_id::text,j.id::text AS journal_id,
  (j.created_at AT TIME ZONE 'Asia/Tehran')::date::text AS posted_day,a.username AS linked_by,z.username AS reversed_by,
  m.linked_by::text AS linked_actor_id,m.reversed_by::text AS reversed_actor_id,m.linked_at,m.reversed_at,m.reversal_reason
  FROM bank_statement_match m JOIN journal_line l ON l.id=m.journal_line_id JOIN journal j ON j.id=l.journal_id
  JOIN app_user a ON a.id=m.linked_by LEFT JOIN app_user z ON z.id=m.reversed_by
  WHERE m.statement_id=$1 ORDER BY m.id DESC`,
    [statement.id],
  );
  return { statement, history: rows };
}

// These are administrative matching records, not entries in the ledger.
// They must run inside the caller's authorized tenant transaction; the
// two lock paths use the same order: statement row, then journal line.
export async function recordBankStatementRow(c: PoolClient, a: BankActor, body: unknown) {
  allowed(a.role);
  const b = input(body, ['accountId', 'day', 'reference', 'direction', 'amount', 'note']);
  const day = iso(b.day, 'تاریخ صورت‌حساب'),
    ref = reference(b.reference),
    value = amount(b.amount);
  const note = string(b.note, 'شرح'),
    direction = choice(b.direction, ['deposit', 'withdrawal'], 'نوع گردش');
  const account = await accountFor(c, b.accountId);
  const today = (await get(c, "SELECT (now() AT TIME ZONE 'Asia/Tehran')::date::text AS today", []))
    .today;
  if (day > today) fail('تاریخ ردیف صورت‌حساب نباید بعد از امروز تهران باشد.');
  return get(
    c,
    `INSERT INTO bank_statement_row(bank_account_id,statement_day,reference,direction,amount,note,recorded_by)
  VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id::text`,
    [account.id, day, ref, direction, value, note, a.id],
  );
}

export async function linkBankStatementRow(c: PoolClient, a: BankActor, body: unknown) {
  allowed(a.role);
  const b = input(body, ['statementId', 'journalLineId']);
  const statement = await get(
    c,
    `SELECT id::text,bank_account_id::text,direction,amount::text
  FROM bank_statement_row WHERE id=$1 FOR UPDATE`,
    [id(b.statementId)],
    'ردیف صورت‌حساب پیدا نشد.',
  );
  const journal = await get(
    c,
    `SELECT l.id::text,l.bank_account_id::text,l.account,l.debit::text,l.credit::text,j.source,j.id AS journal_id
  FROM journal_line l JOIN journal j ON j.id=l.journal_id WHERE l.id=$1 FOR UPDATE OF l`,
    [id(b.journalLineId)],
    'ردیف ثبت‌شدهٔ دفتر پیدا نشد.',
  );
  if (journal.source === 'opening_import') fail('ماندهٔ افتتاحیه تراکنش بانکی نیست.');
  if (
    (
      await c.query(
        'SELECT 1 FROM journal_correction WHERE deposit_id IS NOT NULL AND $1 IN(original_journal_id,inverse_journal_id)',
        [journal.journal_id],
      )
    ).rowCount
  )
    fail('واریز اصلاح‌شده یا سند اصلاح آن تراکنش قابل تطبیق نیست.');
  const exact =
    journal.account === 'bank' &&
    journal.bank_account_id === statement.bank_account_id &&
    (statement.direction === 'deposit'
      ? journal.debit === statement.amount && journal.credit === '0'
      : journal.credit === statement.amount && journal.debit === '0');
  if (!exact) fail('برای تطبیق، حساب بانکی، نوع گردش و مبلغِ هر دو ردیف باید یکسان باشند.');
  if (
    (
      await c.query(
        `SELECT 1 FROM bank_statement_match
  WHERE reversed_at IS NULL AND (statement_id=$1 OR journal_line_id=$2)`,
        [statement.id, journal.id],
      )
    ).rowCount
  )
    fail('یکی از دو ردیف قبلاً تطبیق داده شده است.');
  return get(
    c,
    `INSERT INTO bank_statement_match(statement_id,journal_line_id,linked_by)
  VALUES($1,$2,$3) RETURNING id::text`,
    [statement.id, journal.id, a.id],
  );
}

export async function reverseBankStatementLink(c: PoolClient, a: BankActor, body: unknown) {
  allowed(a.role);
  const b = input(body, ['matchId', 'reason']),
    reason = string(b.reason, 'دلیل برگشت تطبیق', true, 250);
  const prior = await get(
    c,
    `SELECT id::text,statement_id::text,journal_line_id::text
  FROM bank_statement_match WHERE id=$1`,
    [id(b.matchId)],
    'تطبیق پیدا نشد.',
  );
  await c.query('SELECT id FROM bank_statement_row WHERE id=$1 FOR UPDATE', [prior.statement_id]);
  await c.query('SELECT id FROM journal_line WHERE id=$1 FOR UPDATE', [prior.journal_line_id]);
  return get(
    c,
    `UPDATE bank_statement_match SET reversed_by=$2,reversed_at=clock_timestamp(),reversal_reason=$3
  WHERE id=$1 AND reversed_at IS NULL RETURNING id::text`,
    [prior.id, a.id, reason],
    'این تطبیق قبلاً برگشت داده شده است.',
  );
}
