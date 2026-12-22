import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { partyStatementRoles, partyStatementQuery } from '../api/src/query/party-statement.ts';

const pg = process.env.MIDAAN_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.MIDAAN_PGLITE_MODULE))
  : new URL('../preview/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);

test('party balances are scoped to accounting roles', () =>
  assert.deepEqual(partyStatementRoles, ['accountant']));

test(
  'party statement keeps exact independent balances across Tehran date boundaries',
  { skip: !existsSync(pg) },
  async () => {
    const { PGlite } = await import(pg);
    const db = new PGlite();
    try {
      const schema = new URL('../sql/', import.meta.url);
      for (const name of (await readdir(schema)).filter((n) => /^\d{3}.*\.sql$/.test(n)).sort()) {
        await db.exec(await readFile(new URL(name, schema), 'utf8'));
      }
      await db.exec(`SET TIME ZONE 'America/Los_Angeles';
   INSERT INTO party(name) VALUES ('الف'),('ب'),('بدون گردش');
   INSERT INTO app_user(username,role,digest) VALUES ('acct','accountant','fixture');`);
      async function post(ref, source, at, lines) {
        const {
          rows: [j],
        } = await db.query(
          'INSERT INTO journal(actor,source,ref,created_at) VALUES (1,$1,$2,$3) RETURNING id',
          [source, ref, at],
        );
        for (const [party, account, debit, credit] of lines)
          await db.query(
            'INSERT INTO journal_line(journal_id,party_id,account,debit,credit) VALUES ($1,$2,$3,$4,$5)',
            [j.id, party, account, debit, credit],
          );
        return String(j.id);
      }
      // 20:30 UTC is midnight in Tehran. Both sides are balanced in each document.
      const big = '9007199254740991';
      await post(1, 'opening', '2026-03-20T20:29:59Z', [
        [1, 'receivable', big, 0],
        [null, 'opening', 0, big],
        [1, 'payable', 0, 300],
        [null, 'opening', 300, 0],
      ]);
      const first = await post(2, 'payment', '2026-03-20T20:30:00Z', [
        [1, 'receivable', 0, 100],
        [null, 'bank', 100, 0],
        [2, 'payable', 0, 640],
        [null, 'opening', 640, 0],
      ]);
      const second = await post(3, 'payment', '2026-03-20T20:30:00Z', [
        [1, 'payable', 70, 0],
        [null, 'bank', 0, 70],
      ]);
      await post(4, 'sale', '2026-03-21T20:30:00Z', [
        [1, 'receivable', 11, 0],
        [null, 'sales', 0, 11],
      ]);
      const query = async (...values) => (await db.query(partyStatementQuery, values)).rows;
      const [report] = await query(1, '2026-03-21', '2026-03-21');
      assert.deepEqual([report.opening_receivable, report.opening_payable], [big, '300']);
      assert.deepEqual(
        [report.closing_receivable, report.closing_payable],
        [(BigInt(big) - 100n).toString(), '230'],
      );
      assert.deepEqual(
        report.entries.map((e) => [
          e.journal_id,
          e.work_date,
          e.receivable_credit,
          e.payable_debit,
          e.receivable,
          e.payable,
        ]),
        [
          [first, '2026-03-21', '100', '0', (BigInt(big) - 100n).toString(), '300'],
          [second, '2026-03-21', '0', '70', (BigInt(big) - 100n).toString(), '230'],
        ],
      );
      const [all] = await query(1, null, null);
      assert.deepEqual(
        [
          all.opening_receivable,
          all.opening_payable,
          all.closing_receivable,
          all.closing_payable,
          all.entries.length,
        ],
        ['0', '0', (BigInt(big) - 89n).toString(), '230', 4],
      );
      const [other] = await query(2, '2026-03-21', '2026-03-22');
      assert.equal(other.closing_payable, '640');
      const [empty] = await query(3, null, null);
      assert.deepEqual(
        [empty.closing_receivable, empty.closing_payable, empty.entries],
        ['0', '0', []],
      );
      assert.deepEqual(await query(1, '2026-03-22', '2026-03-21'), []);
      assert.deepEqual(await query(999, null, null), []);
    } finally {
      await db.close();
    }
  },
);
