import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { nearDueCheques, nearDueChequeTotals } from '../api/src/query/cheque-report.ts';

const pg = process.env.MIDAAN_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.MIDAAN_PGLITE_MODULE))
  : new URL('../preview/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);

test('near-due cheque reports are read-only and accountant-scoped', () => {
  for (const r of [nearDueCheques, nearDueChequeTotals]) {
    assert.deepEqual(r.roles, ['accountant']);
    assert.match(r.sql, /^WITH /);
  }
});

test(
  'near-due cheque queue and directional totals reconcile on the Tehran date',
  { skip: !existsSync(pg) },
  async () => {
    const { PGlite } = await import(pg);
    const db = new PGlite();
    try {
      const schema = new URL('../sql/', import.meta.url);
      for (const name of (await readdir(schema)).filter((n) => /^\d{3}.*\.sql$/.test(n)).sort()) {
        await db.exec(await readFile(new URL(name, schema), 'utf8'));
      }
      await db.exec(
        "SET TIME ZONE 'America/Los_Angeles'; INSERT INTO party(name) VALUES ('آزمون')",
      );
      // Relative dates avoid brittleness and deliberately differ from the session's time zone.
      await db.exec(`INSERT INTO cheque(party_id,ref,amount,due,state,direction)
   SELECT 1,ref,amount,(now() AT TIME ZONE 'Asia/Tehran')::date + days_from_today,state,direction
   FROM (VALUES
    ('a',10000,-1,'received','in'),('b',20000,0,'collection','in'),('c',30000,1,'issued','out'),
    ('d',11111,0,'cleared','in'),('e',22222,0,'returned','in'),('f',33333,0,'endorsed','in'),
    ('g',44444,0,'paid','out'),('h',55555,1,'returned','out'),('i',66666,2,'issued','out'),
    ('j',9007199254740991,0,'issued','out'),('k',9,0,'issued','out')
   ) fixture(ref,amount,days_from_today,state,direction);`);
      const result = (await db.query(nearDueCheques.sql)).rows;
      assert.deepEqual(
        result.map((r) => [r.ref, r.due_band]),
        [
          ['a', 'overdue'],
          ['b', 'today'],
          ['j', 'today'],
          ['k', 'today'],
          ['c', 'tomorrow'],
        ],
      );
      assert.equal(result.filter((r) => r.due === r.report_day).length, 3);
      assert.deepEqual(
        (await db.query(nearDueChequeTotals.sql)).rows.map(
          ({ due_band, direction, count, amount }) => [due_band, direction, count, amount],
        ),
        [
          ['overdue', 'in', '1', '10000'],
          ['overdue', 'out', '0', '0'],
          ['today', 'in', '1', '20000'],
          ['today', 'out', '2', '9007199254741000'],
          ['tomorrow', 'in', '0', '0'],
          ['tomorrow', 'out', '1', '30000'],
        ],
      );
    } finally {
      await db.close();
    }
  },
);
