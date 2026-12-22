import type { PoolClient } from 'pg';
import { fail, get, id } from '../shared/core.js';

export const bankReconciliationRoles = ['admin', 'accountant'] as const;
export const bankReconciliationScope = 'aggregate_bank';
export const aggregateStatementBasis = 'aggregate_all_accounts';

const maxRangeDays = 366;
const allowed = [
  'scope',
  'statementBasis',
  'from',
  'through',
  'statementOpening',
  'statementDeposits',
  'statementWithdrawals',
  'statementClosing',
  'accountId',
];
const isoPattern = /^[1-9]\d{3}-\d{2}-\d{2}$/;
function dateOnly(value: unknown, label: string) {
  if (typeof value !== 'string' || !isoPattern.test(value)) fail(label + ' نامعتبر است.');
  const dt = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== value)
    fail(label + ' نامعتبر است.');
  return value;
}
function exactRials(value: unknown, label: string, signed = false) {
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !(signed ? /^-?\d{1,30}$/ : /^\d{1,30}$/).test(text))
    fail(label + ' باید مبلغ صحیح به ریال باشد.');
  return BigInt(text);
}
export function bankReconciliationInput(body: unknown) {
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    Object.keys(body).some((k) => !allowed.includes(k))
  )
    fail('اطلاعات مقایسهٔ بانک نامعتبر است.');
  const b = body as Record<string, unknown>;
  const perAccount = b.scope === 'bank_account' && b.statementBasis === 'individual_account';
  const isAggregate =
    b.scope === bankReconciliationScope &&
    b.statementBasis === aggregateStatementBasis &&
    b.accountId === undefined;
  if (!perAccount && !isAggregate) fail('دامنهٔ دفتر باید با صورت‌حساب انتخاب‌شده یکی باشد.');
  const accountId = perAccount ? id(b.accountId) : null;
  const from = dateOnly(b.from, 'تاریخ شروع'),
    through = dateOnly(b.through, 'تاریخ پایان');
  if (from > through) fail('تاریخ پایان نباید پیش از شروع باشد.');
  if ((Date.parse(through) - Date.parse(from)) / 86_400_000 >= maxRangeDays)
    fail('بازهٔ مقایسه باید حداکثر ۳۶۶ روز باشد.');
  return {
    from,
    through,
    accountId,
    statement: {
      opening: exactRials(b.statementOpening, 'ماندهٔ ابتدای صورت‌حساب', true),
      deposits: exactRials(b.statementDeposits, 'جمع واریزهای صورت‌حساب'),
      withdrawals: exactRials(b.statementWithdrawals, 'جمع برداشت‌های صورت‌حساب'),
      closing: exactRials(b.statementClosing, 'ماندهٔ پایان صورت‌حساب', true),
    },
  };
}

// Posting date is Tehran civil date derived from journal.created_at. No bank
// account identifier is present on legacy lines; do not infer one from cheque
// bank names, bank transaction notes, or payment origin. The whole calculation
// reads in one SQL snapshot: opening before from, movement through midnight
// after through, and separate totals for posted bank debits and credits. Newly
// imported initial balances are position, never statement transactions.
export const bankReconciliationQuery = `WITH bounds AS (
 SELECT ($1::date::timestamp AT TIME ZONE 'Asia/Tehran') AS starts_at,
  (($2::date+1)::timestamp AT TIME ZONE 'Asia/Tehran') AS ends_before
), book AS (
 SELECT j.id,j.source,j.created_at,l.debit::numeric,l.credit::numeric
 FROM journal_line l JOIN journal j ON j.id=l.journal_id CROSS JOIN bounds b
 WHERE l.account='bank' AND j.created_at<b.ends_before AND ($3::bigint IS NULL OR l.bank_account_id=$3)
 AND NOT EXISTS(SELECT 1 FROM journal_correction c WHERE c.deposit_id IS NOT NULL AND j.id IN(c.original_journal_id,c.inverse_journal_id))
), opening AS (
 SELECT COALESCE(sum(debit-credit),0) AS balance FROM book CROSS JOIN bounds b WHERE book.created_at<b.starts_at OR book.source='opening_import'
), daily AS (
 SELECT (book.created_at AT TIME ZONE 'Asia/Tehran')::date AS day,
  sum(debit) AS deposits,sum(credit) AS withdrawals,count(DISTINCT id) AS count
 FROM book CROSS JOIN bounds b WHERE book.created_at>=b.starts_at AND book.source<>'opening_import'
 GROUP BY 1
), rollup AS (
 SELECT COALESCE(sum(deposits),0) AS deposits,COALESCE(sum(withdrawals),0) AS withdrawals,
  COALESCE(sum(count),0) AS count FROM daily
)
SELECT opening.balance::text AS opening,rollup.deposits::text,rollup.withdrawals::text,
 (opening.balance+rollup.deposits-rollup.withdrawals)::text AS closing,rollup.count::text,
 (now() AT TIME ZONE 'Asia/Tehran')::date::text AS report_day,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('day',daily.day::text,'deposits',daily.deposits::text,
  'withdrawals',daily.withdrawals::text,'count',daily.count::text) ORDER BY daily.day) FROM daily),'[]'::jsonb) AS daily
FROM opening CROSS JOIN rollup`;

type CashAmounts = { opening: bigint; deposits: bigint; withdrawals: bigint; closing: bigint };
type BookRow = {
  opening: string;
  deposits: string;
  withdrawals: string;
  closing: string;
  count: string;
  report_day: string;
  daily: { day: string; deposits: string; withdrawals: string; count: string }[];
};

const strings = (v: CashAmounts) => ({
  opening: v.opening.toString(),
  deposits: v.deposits.toString(),
  withdrawals: v.withdrawals.toString(),
  closing: v.closing.toString(),
});

// All differences are ledger/book minus entered statement, except the arithmetic
// check: entered statement close minus the close implied by its own subtotals.
export function compareBankTotals(book: CashAmounts, statement: CashAmounts) {
  const calculatedClosing = statement.opening + statement.deposits - statement.withdrawals;
  const differences = {
    opening: book.opening - statement.opening,
    deposits: book.deposits - statement.deposits,
    withdrawals: book.withdrawals - statement.withdrawals,
    closing: book.closing - statement.closing,
  };
  const arithmetic = statement.closing - calculatedClosing;
  const status =
    arithmetic !== 0n
      ? 'statement_inconsistent'
      : Object.values(differences).some((v) => v !== 0n)
        ? 'differences_found'
        : 'aggregate_totals_match';
  return {
    status,
    statement: {
      ...strings(statement),
      computedClosing: calculatedClosing.toString(),
      arithmeticConsistent: arithmetic === 0n,
    },
    differences: { ...strings(differences), statementArithmetic: arithmetic.toString() },
  };
}

export async function prepareBankReconciliation(c: PoolClient, role: string, body: unknown) {
  if (!bankReconciliationRoles.some((r) => r === role)) fail('دسترسی ندارید.');
  const { from, through, accountId, statement } = bankReconciliationInput(body);
  const bankAccount =
    accountId === null
      ? null
      : await get(
          c,
          'SELECT id,label,bank_name FROM bank_account WHERE id=$1',
          [accountId],
          'حساب بانکی پیدا نشد.',
        );
  const raw = (await get(c, bankReconciliationQuery, [from, through, accountId])) as BookRow;
  if (through > raw.report_day) fail('تاریخ پایان نباید بعد از امروز تهران باشد.');
  const book: CashAmounts = {
    opening: BigInt(raw.opening),
    deposits: BigInt(raw.deposits),
    withdrawals: BigInt(raw.withdrawals),
    closing: BigInt(raw.closing),
  };
  return {
    scope: bankAccount ? 'bank_account' : bankReconciliationScope,
    statementBasis: bankAccount ? 'individual_account' : aggregateStatementBasis,
    label: bankAccount ? bankAccount.label : 'دفتر تجمیعی بانک',
    limitations: [
      bankAccount ? 'excludes_unattributed_bank_lines' : 'aggregate_includes_unattributed_lines',
      'totals_only_not_transaction_matching',
    ],
    from,
    through,
    reportDay: raw.report_day,
    postedDayBasis: 'journal_posted_at_asia_tehran',
    unit: 'rial',
    book: { ...strings(book), count: raw.count, daily: raw.daily },
    ...compareBankTotals(book, statement),
  };
}
