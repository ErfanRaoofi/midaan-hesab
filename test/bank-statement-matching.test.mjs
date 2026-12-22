import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  readBankStatementRows,
  readBankStatementCandidates,
  readBankStatementHistory,
  recordBankStatementRow,
  linkBankStatementRow,
  reverseBankStatementLink,
} from '../dist/api/domain/bank-statement-matching.js';

const pg = process.env.MIDAAN_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.MIDAAN_PGLITE_MODULE))
  : new URL('../preview/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);
const actor = { id: 1, role: 'accountant' },
  reviewer = { id: 2, role: 'admin' };
const range = { from: '2025-03-21', through: '2025-03-22' };
const row = {
  accountId: '1',
  day: '2025-03-21',
  reference: 'REF-۱۲',
  direction: 'deposit',
  amount: '9007199254740991',
};

test('statement matching rejects unauthorized, invalid dates and signed/unsafe amounts before SQL', async () => {
  const noSql = { query: () => assert.fail('should have rejected before SQL') };
  for (const fn of [readBankStatementRows, readBankStatementCandidates, readBankStatementHistory])
    await assert.rejects(fn(noSql, 'warehouse', {}), /دسترسی/);
  for (const fn of [recordBankStatementRow, linkBankStatementRow, reverseBankStatementLink])
    await assert.rejects(fn(noSql, { id: 5, role: 'seller' }, {}), /دسترسی/);
  for (const patch of [
    { day: '2025-02-29' },
    { day: '2025-3-21' },
    { reference: '  ' },
    { amount: '-900' },
    { amount: '0' },
    { amount: '0.3' },
    { amount: 9007199254740992 },
    { amount: '9223372036854775808' },
    { direction: 'something' },
    { journalLineId: '5' },
  ])
    await assert.rejects(recordBankStatementRow(noSql, actor, { ...row, ...patch }), Error);
  await assert.rejects(
    readBankStatementCandidates(noSql, 'admin', {
      statementId: '1',
      from: '2025-03-22',
      through: '2025-03-21',
    }),
    /بازه/,
  );
  await assert.rejects(
    reverseBankStatementLink(noSql, reviewer, { matchId: '1', reason: '' }),
    /دلیل/,
  );
});

test(
  'same-account exact manual matches, unique active links and audited reversal on PostgreSQL',
  { skip: !existsSync(pg) },
  async () => {
    const { PGlite } = await import(pg),
      db = new PGlite();
    try {
      const schema = new URL('../sql/', import.meta.url);
      for (const name of (await readdir(schema)).filter((n) => /^\d{3}.*\.sql$/.test(n)).sort())
        await db.exec(await readFile(new URL(name, schema), 'utf8'));
      await db.exec(`SET TIME ZONE 'America/Los_Angeles';
   INSERT INTO app_user(username,role,digest) VALUES ('acct','accountant','fixture'),('manager','admin','fixture2');
   INSERT INTO bank_account(label,code,created_by) VALUES ('حساب یک','ONE',1),('حساب دو','TWO',2);`);
      async function post(ref, at, account, debit, credit) {
        const {
          rows: [j],
        } = await db.query(
          'INSERT INTO journal(actor,source,ref,created_at) VALUES(1,$1,$2,$3) RETURNING id',
          ['test', ref, at],
        );
        const {
          rows: [b],
        } = await db.query(
          'INSERT INTO journal_line(journal_id,account,bank_account_id,debit,credit)VALUES($1,$2,$3,$4,$5)RETURNING id',
          [j.id, 'bank', account, debit, credit],
        );
        await db.query(
          "INSERT INTO journal_line(journal_id,account,debit,credit)VALUES($1,'opening',$2,$3)",
          [j.id, credit, debit],
        );
        return String(b.id);
      }
      const bank = await post(1, '2025-03-20T20:30:00Z', 1, row.amount, '0');
      const bankSecond = await post(2, '2025-03-21T20:30:00Z', 1, row.amount, '0');
      const previous = await post(3, '2025-03-20T20:29:59.9999Z', 1, row.amount, '0');
      const otherBank = await post(4, '2025-03-21T11:00:00Z', 2, row.amount, '0');
      const inverse = await post(5, '2025-03-21T11:00:00Z', 1, '0', row.amount);
      const legacy = await post(6, '2025-03-21T11:00:00Z', null, row.amount, '0');
      const wrongAmount = await post(7, '2025-03-21T11:00:00Z', 1, '20', '0');
      const book = () =>
        db
          .query(
            'SELECT id::text,bank_account_id::text,debit::text,credit::text FROM journal_line ORDER BY id',
          )
          .then((x) => x.rows);
      const before = await book();

      const saved = await db.transaction((c) => recordBankStatementRow(c, actor, row));
      await assert.rejects(
        db.transaction((c) => recordBankStatementRow(c, actor, { ...row, reference: 'ref-12' })),
        /duplicate key/i,
      );
      const also = await db.transaction((c) =>
        recordBankStatementRow(c, actor, { ...row, reference: 'SECOND' }),
      );
      await db.transaction((c) => recordBankStatementRow(c, actor, { ...row, accountId: '2' }));
      await db.transaction((c) =>
        recordBankStatementRow(c, actor, { ...row, reference: 'OUT', direction: 'withdrawal' }),
      );
      const rows = () =>
        readBankStatementRows(db, 'accountant', { accountId: '1', ...range, status: 'all' });
      assert.deepEqual(
        (await rows()).rows.map((x) => x.reference),
        ['REF-12', 'SECOND', 'OUT'],
      );
      assert.equal((await rows()).account.label, 'حساب یک');
      const search = (s, b = range) =>
        readBankStatementCandidates(db, 'accountant', { statementId: s, ...b });
      assert.deepEqual(
        (await search(saved.id)).candidates.map((x) => [x.journal_line_id, x.posted_day]),
        [
          [bank, '2025-03-21'],
          [bankSecond, '2025-03-22'],
        ],
      );
      assert.deepEqual(
        (await search(saved.id, { from: '2025-03-20', through: '2025-03-20' })).candidates.map(
          (x) => x.journal_line_id,
        ),
        [previous],
      );
      for (const bad of [otherBank, inverse, legacy, wrongAmount])
        await assert.rejects(
          db.transaction((c) =>
            linkBankStatementRow(c, actor, { statementId: saved.id, journalLineId: bad }),
          ),
          /یکسان/,
        );

      await assert.rejects(
        db.query(
          'INSERT INTO bank_statement_match(statement_id,journal_line_id,linked_by) VALUES($1,$2,1)',
          [saved.id, otherBank],
        ),
        /same bank account/i,
      );
      const first = await db.transaction((c) =>
        linkBankStatementRow(c, actor, { statementId: saved.id, journalLineId: bank }),
      );
      assert.deepEqual((await search(saved.id)).candidates, []);
      assert.deepEqual(
        (await search(also.id)).candidates.map((x) => x.journal_line_id),
        [bankSecond],
      );
      for (const pair of [
        { statementId: saved.id, journalLineId: bankSecond },
        { statementId: also.id, journalLineId: bank },
      ])
        await assert.rejects(
          db.transaction((c) => linkBankStatementRow(c, actor, pair)),
          /قبلاً تطبیق/,
        );
      assert.deepEqual(
        (
          await readBankStatementRows(db, 'accountant', {
            accountId: '1',
            ...range,
            status: 'matched',
          })
        ).rows.map((x) => x.id),
        [saved.id],
      );

      await db.transaction((c) =>
        reverseBankStatementLink(c, reviewer, { matchId: first.id, reason: 'بازبینی دستی' }),
      );
      await assert.rejects(
        db.transaction((c) =>
          reverseBankStatementLink(c, reviewer, { matchId: first.id, reason: 'دوباره' }),
        ),
        /قبلاً برگشت/,
      );
      const second = await db.transaction((c) =>
        linkBankStatementRow(c, actor, { statementId: saved.id, journalLineId: bankSecond }),
      );
      assert.notEqual(first.id, second.id);
      const details = await readBankStatementHistory(db, 'accountant', { statementId: saved.id });
      assert.equal(details.statement.match_id, second.id);
      assert.deepEqual(
        details.history.map((h) => [h.id, h.linked_by, h.reversed_by, h.reversal_reason]),
        [
          [second.id, 'acct', null, null],
          [first.id, 'acct', 'manager', 'بازبینی دستی'],
        ],
      );
      assert(details.history[1].reversed_at);
      await assert.rejects(
        db.query('DELETE FROM bank_statement_match WHERE id=$1', [first.id]),
        /not deleted/i,
      );
      await assert.rejects(
        db.query("UPDATE bank_statement_row SET reference='BAD' WHERE id=$1", [saved.id]),
        /immutable/i,
      );
      assert.deepEqual(
        await book(),
        before,
        'matching and reversal never write financial journal entries',
      );
    } finally {
      await db.close();
    }
  },
);
