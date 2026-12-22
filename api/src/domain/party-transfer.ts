import type { PoolClient } from 'pg';
import { fail, get, id, n, post, row, string } from '../shared/core.js';

const invoiceApplied = `COALESCE((SELECT sum(t.amount) FROM active_party_transfer t WHERE t.invoice_id=i.id),0)`;
export const invoiceDueSql = `i.total-i.received-i.bank_received
 -COALESCE((SELECT sum(t.amount) FROM payment t WHERE t.invoice_id=i.id AND t.kind='receive'),0)
 -COALESCE((SELECT sum(l.returned_amount) FROM invoice_line l WHERE l.invoice_id=i.id),0)
 +COALESCE((SELECT sum(a.gross) FROM adjustment a JOIN invoice_line il ON il.id=a.return_line_id WHERE il.invoice_id=i.id AND a.refund_shift_id IS NOT NULL),0)
 -${invoiceApplied}`;

export async function activeInvoiceTransfer(c: PoolClient, invoiceId: number) {
  const result = await get(
    c,
    `SELECT (${invoiceDueSql})::text AS due, (${invoiceApplied})::text AS transferred FROM invoice i WHERE id=$1`,
    [invoiceId],
  );
  return { due: BigInt(result.due), transferred: BigInt(result.transferred) };
}

// Caller holds the tenant receivables lock and the fiscal/day shared lock.
export async function recordPartyTransfer(c: PoolClient, actor: number, d: any) {
  const invoiceId = id(d.invoice),
    creditor = id(d.creditor),
    value = n(d.amount, 'مبلغ حواله', 1),
    note = string(d.note, 'شرح یا مرجع حواله', true);
  const ref = string(d.reference, 'شمارهٔ مرجع حواله', true, 64)
    .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16))
    .toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9./_-]{0,63}$/.test(ref)) fail('شمارهٔ مرجع حواله نامعتبر است.');
  const invoice = await get(
    c,
    `SELECT i.buyer_id,p.name,p.is_cash_customer,p.active FROM invoice i
  JOIN party p ON p.id=i.buyer_id WHERE i.id=$1 FOR UPDATE OF i`,
    [invoiceId],
    'فاکتور پیدا نشد.',
  );
  const debtor = id(invoice.buyer_id);
  if (creditor === debtor || invoice.is_cash_customer || !invoice.active)
    fail('گیرنده باید شخص فعال دیگری غیر از خریدار نقدی بی‌نام باشد.');
  const recipient = await get(
    c,
    'SELECT name FROM party WHERE id=$1 AND active AND NOT is_cash_customer FOR SHARE',
    [creditor],
    'گیرندهٔ حواله فعال نیست.',
  );
  if (BigInt(value) > (await activeInvoiceTransfer(c, invoiceId)).due)
    fail('مبلغ از ماندهٔ پرداخت‌نشدهٔ فاکتور بیشتر است.');
  const balances = await get(
    c,
    `SELECT
  COALESCE(sum(debit-credit) FILTER(WHERE account='receivable' AND party_id=$1),0)::text AS receivable,
  COALESCE(sum(credit-debit) FILTER(WHERE account='payable' AND party_id=$2),0)::text AS payable
  FROM journal_line WHERE party_id IN($1,$2)`,
    [debtor, creditor],
  );
  if (BigInt(value) > BigInt(balances.receivable) || BigInt(value) > BigInt(balances.payable))
    fail('مبلغ از طلب ثبت‌شدهٔ خریدار یا بدهی ثبت‌شده به گیرنده بیشتر است.');
  const transfer = await get(
    c,
    `INSERT INTO party_transfer(invoice_id,debtor_id,creditor_id,reference,amount,actor,note)
  VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(invoice_id,creditor_id,reference) WHERE correction_journal_id IS NULL DO NOTHING RETURNING id`,
    [invoiceId, debtor, creditor, ref, value, actor, note],
    'این شمارهٔ مرجع برای همین فاکتور و گیرنده قبلاً ثبت شده است.',
  );
  const journalNote =
    'حوالهٔ شخص‌به‌شخص · فاکتور ' +
    invoiceId +
    ' · مرجع ' +
    ref +
    ' · ' +
    invoice.name +
    ' به ' +
    recipient.name +
    ' · ' +
    note;
  const journal_id = await post(
    c,
    actor,
    'party_transfer',
    id(transfer.id),
    [row('payable', value, creditor), row('receivable', -value, debtor)],
    journalNote,
  );
  return { id: transfer.id, journal_id, note: journalNote };
}

export async function reverseSupportedJournal(c: PoolClient, actor: number, d: any, day: string) {
  const key = id(d.journal),
    reason = string(d.note, 'دلیل اصلاح', true);
  const original = await get(
    c,
    `SELECT id,source,ref,(created_at AT TIME ZONE 'Asia/Tehran')::date::text AS work_day
  FROM journal WHERE id=$1 AND source IN('cash_bank_deposit','party_transfer')`,
    [key],
    'اصلاح این نوع سند از این فرم مجاز نیست.',
  );
  let depositId: null | number = null,
    transferId: null | number = null;
  if (original.source === 'cash_bank_deposit') {
    const deposit = await get(
      c,
      `SELECT d.id,d.actor,s.closed_at FROM cash_bank_deposit d JOIN shift_state s ON s.id=d.shift_id
    WHERE d.id=$1 FOR UPDATE OF s`,
      [original.ref],
      'واریز مبدأ پیدا نشد.',
    );
    if (original.work_day !== day || deposit.closed_at !== null || id(deposit.actor) !== actor)
      fail('اصلاح واریز فقط در همان روز کاری و همان شیفت باز ثبت‌کننده مجاز است.');
    depositId = id(deposit.id);
  } else {
    const transfer = await get(
      c,
      'SELECT id,invoice_id FROM party_transfer WHERE id=$1',
      [original.ref],
      'حوالهٔ مبدأ پیدا نشد.',
    );
    await get(
      c,
      'SELECT id FROM invoice WHERE id=$1 FOR UPDATE',
      [transfer.invoice_id],
      'فاکتور حواله پیدا نشد.',
    );
    transferId = id(transfer.id);
  }
  // Lock the bank row used by statement matching before deciding whether it is linked.
  const { rows } = await c.query(
    'SELECT id,account,party_id,debit,credit,bank_account_id FROM journal_line WHERE journal_id=$1 ORDER BY id FOR UPDATE',
    [key],
  );
  if (rows.length !== 2) fail('سند مبدأ برای این اصلاح معتبر نیست.');
  if (
    (await c.query('SELECT 1 FROM journal_correction WHERE original_journal_id=$1', [key])).rowCount
  )
    fail('برای این سند قبلاً اصلاح ثبت شده است.');
  if (
    depositId !== null &&
    (
      await c.query(
        `SELECT 1 FROM bank_statement_match m JOIN journal_line l ON l.id=m.journal_line_id
  WHERE l.journal_id=$1 AND m.reversed_at IS NULL`,
        [key],
      )
    ).rowCount
  )
    fail('ابتدا تطبیق فعال این واریز با صورت‌حساب را به‌صورت مستند برگردانید.');
  const note = 'سند اصلاحی برای سند ' + key + ' · ' + reason;
  const journal_id = await post(
    c,
    actor,
    'journal_correction',
    key,
    rows.map((l) =>
      row(
        l.account,
        n(l.credit) - n(l.debit),
        l.party_id == null ? null : id(l.party_id),
        l.bank_account_id == null ? null : id(l.bank_account_id),
      ),
    ),
    note,
  );
  await c.query(
    `INSERT INTO journal_correction(original_journal_id,inverse_journal_id,deposit_id,transfer_id,actor,reason)
  VALUES($1,$2,$3,$4,$5,$6)`,
    [key, journal_id, depositId, transferId, actor, reason],
  );
  // Keep the original economic values and journal untouched; release the receipt only for a deliberate new posting.
  if (depositId !== null)
    await c.query('UPDATE cash_bank_deposit SET correction_journal_id=$2 WHERE id=$1', [
      depositId,
      journal_id,
    ]);
  else
    await c.query('UPDATE party_transfer SET correction_journal_id=$2 WHERE id=$1', [
      transferId,
      journal_id,
    ]);
  return { id: journal_id, journal_id, note };
}
