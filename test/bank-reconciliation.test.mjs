import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  bankReconciliationInput,
  compareBankTotals,
  prepareBankReconciliation,
} from '../dist/api/domain/bank-reconciliation.js';

const pg = process.env.MIDAAN_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.MIDAAN_PGLITE_MODULE))
  : new URL('../preview/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);
const body = {
  scope: 'aggregate_bank',
  statementBasis: 'aggregate_all_accounts',
  from: '2025-03-21',
  through: '2025-03-22',
  statementOpening: '9007199254740991',
  statementDeposits: '9007199254741191',
  statementWithdrawals: '500',
  statementClosing: '18014398509481682',
};

test('bank aggregate comparison validates exact inputs and cannot impersonate an individual account', async () => {
  const input = bankReconciliationInput({ ...body, statementOpening: '-4' });
  assert.equal(input.statement.opening, -4n);
  for (const invalid of [
    { ...body, scope: 'account_12' },
    { ...body, statementBasis: 'single_account' },
    { ...body, accountId: '2' },
    { ...body, from: '2025-02-29' },
    { ...body, through: '2025-03-20' },
    { ...body, through: '2026-03-22' },
    { ...body, statementClosing: 9007199254740992 },
    { ...body, statementClosing: '1.2' },
    { ...body, statementDeposits: '-3' },
    { ...body, statementWithdrawals: '' },
  ])
    assert.throws(() => bankReconciliationInput(invalid), Error);
  await assert.rejects(
    prepareBankReconciliation(
      { query: () => assert.fail('unauthorized query executed') },
      'seller',
      body,
    ),
    /دسترسی/,
  );
});

test('the closing difference may be zero despite unmatched movement subtotals', () => {
  const book = { opening: 20n, deposits: 300n, withdrawals: 100n, closing: 220n };
  const same = compareBankTotals(book, book);
  assert.equal(same.status, 'aggregate_totals_match');
  assert.equal(same.statement.arithmeticConsistent, true);
  const mismatch = compareBankTotals(book, { ...book, deposits: 290n, withdrawals: 90n });
  assert.equal(mismatch.status, 'differences_found');
  assert.equal(mismatch.differences.closing, '0');
  assert.equal(mismatch.differences.deposits, '10');
  assert.equal(mismatch.differences.withdrawals, '10');
  const inconsistent = compareBankTotals(book, { ...book, closing: 219n });
  assert.equal(inconsistent.status, 'statement_inconsistent');
  assert.equal(inconsistent.statement.computedClosing, '220');
  assert.equal(inconsistent.differences.statementArithmetic, '-1');
});

test(
  'bank totals use posted bank lines and inclusive Tehran dates in PostgreSQL',
  { skip: !existsSync(pg) },
  async () => {
    const { PGlite } = await import(pg),
      db = new PGlite();
    try {
      const schema = new URL('../sql/', import.meta.url);
      for (const name of (await readdir(schema)).filter((n) => /^\d{3}.*\.sql$/.test(n)).sort()) {
        await db.exec(await readFile(new URL(name, schema), 'utf8'));
      }
      await db.exec(`SET TIME ZONE 'America/Los_Angeles';
   INSERT INTO app_user(username,role,digest) VALUES ('acct','accountant','fixture');`);
      async function post(ref, at, lines) {
        const {
          rows: [j],
        } = await db.query(
          'INSERT INTO journal(actor,source,ref,created_at) VALUES (1,$1,$2,$3) RETURNING id',
          ['test', ref, at],
        );
        for (const [account, debit, credit] of lines)
          await db.query(
            'INSERT INTO journal_line(journal_id,account,debit,credit) VALUES($1,$2,$3,$4)',
            [j.id, account, debit, credit],
          );
      }
      const exact = '9007199254740991';
      await post(1, '2025-03-20T20:29:59.999999Z', [
        ['bank', exact, 0],
        ['opening', 0, exact],
      ]);
      // First, last, and first excluded instants, plus disconnected till activity and a pending cheque.
      await post(2, '2025-03-20T20:30:00Z', [
        ['bank', exact, 0],
        ['sales', 0, exact],
      ]);
      await post(3, '2025-03-21T11:00:00Z', [
        ['bank', 200, 0],
        ['cash', 0, 200],
      ]);
      await post(4, '2025-03-22T20:29:59.999999Z', [
        ['bank', 0, 500],
        ['expense', 500, 0],
      ]);
      await post(5, '2025-03-22T20:30:00Z', [
        ['bank', 1000, 0],
        ['sales', 0, 1000],
      ]);
      await post(6, '2025-03-21T12:00:00Z', [
        ['cash', 900, 0],
        ['sales', 0, 900],
      ]);
      await post(7, '2025-03-21T12:30:00Z', [
        ['cheque_collection', 800, 0],
        ['cheque', 0, 800],
      ]);

      const actual = await prepareBankReconciliation(db, 'accountant', body);
      assert.equal(actual.status, 'aggregate_totals_match');
      assert.equal(actual.scope, 'aggregate_bank');
      assert.equal(actual.statementBasis, 'aggregate_all_accounts');
      assert.equal(actual.book.count, '3');
      assert.equal(actual.book.opening, exact);
      assert.equal(actual.book.deposits, '9007199254741191');
      assert.equal(actual.book.withdrawals, '500');
      assert.equal(actual.book.closing, '18014398509481682');
      assert.deepEqual(actual.book.daily, [
        { day: '2025-03-21', deposits: '9007199254741191', withdrawals: '0', count: '2' },
        { day: '2025-03-22', deposits: '0', withdrawals: '500', count: '1' },
      ]);
      assert.deepEqual(actual.differences, {
        opening: '0',
        deposits: '0',
        withdrawals: '0',
        closing: '0',
        statementArithmetic: '0',
      });
      const empty = await prepareBankReconciliation(db, 'admin', {
        ...body,
        from: '2025-03-20',
        through: '2025-03-20',
        statementOpening: '0',
        statementDeposits: exact,
        statementWithdrawals: '0',
        statementClosing: exact,
      });
      assert.equal(empty.book.opening, '0');
      assert.equal(empty.book.count, '1');
      const idle = await prepareBankReconciliation(db, 'admin', {
        ...body,
        from: '2025-03-24',
        through: '2025-03-24',
        statementOpening: '18014398509482682',
        statementDeposits: '0',
        statementWithdrawals: '0',
        statementClosing: '18014398509482682',
      });
      assert.equal(idle.status, 'aggregate_totals_match');
      assert.equal(idle.book.count, '0');
      assert.deepEqual(idle.book.daily, []);
      const future = new Date(Date.parse(actual.reportDay + 'T12:00:00Z') + 86400000)
        .toISOString()
        .slice(0, 10);
      await assert.rejects(
        prepareBankReconciliation(db, 'accountant', { ...body, from: future, through: future }),
        /بعد از امروز تهران/,
      );
    } finally {
      await db.close();
    }
  },
);
