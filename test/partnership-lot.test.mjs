import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execute, allow } from '../dist/api/domain/ops.js';
import { executePartnershipTerms } from '../dist/api/domain/partnership-terms.js';
import {
  executePartnershipLotAssignment,
  readPartnershipLotAssignment,
  partnershipLotsDataset,
} from '../dist/api/domain/partnership-lot.js';

const pg = process.env.MIDAAN_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.MIDAAN_PGLITE_MODULE))
  : new URL('../preview/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);

test('partnership lot dataset exposes contract references to accountant only', () => {
  assert.deepEqual(partnershipLotsDataset.roles, ['accountant']);
});

test(
  'one explicit immutable version follows real partial transfers without posting money',
  { skip: !existsSync(pg) },
  async () => {
    const { PGlite } = await import(pg),
      db = new PGlite();
    try {
      const schema = new URL('../sql/', import.meta.url);
      for (const name of (await readdir(schema)).filter((n) => /^\d{3}.*\.sql$/.test(n)).sort())
        await db.exec(await readFile(new URL(name, schema), 'utf8'));
      await db.exec(`INSERT INTO party(name) VALUES ('صاحب بار'),('شریک دوم'),('طرف دیگر');
   INSERT INTO app_user(username,role,digest) VALUES ('acct','accountant','fixture'),('store','warehouse','fixture');
   INSERT INTO product(code,name) VALUES ('p-01','سیب'); INSERT INTO warehouse(name) VALUES ('انبار دوم'),('انبار سوم');`);
      const accountant = { id: 1, role: 'accountant', username: 'acct' };
      const keeper = { id: 2, role: 'warehouse', username: 'store' };
      const change = (action, body) => {
        allow(action, keeper);
        return db.transaction((c) => execute(c, keeper, action, body));
      };
      const terms = (code, effectiveOn, owners = [1, 2]) =>
        db.transaction((c) =>
          executePartnershipTerms(c, accountant, {
            code,
            title: 'شرایط ' + code,
            effectiveOn,
            termsNote: 'مرجع آزمایشی',
            shares: owners.map((party) => ({ party, shareBp: 5000 })),
          }),
        );
      const agree = await terms('P-01', '2026-03-20');
      const alternate = await terms('P-01', '2026-03-21');
      const early = await terms('P-01', '2026-03-19');
      const wrong = await terms('P-03', '2025-01-01', [2, 3]);
      const lot = (kind, lotRef) =>
        change('lot', { kind, owner: 1, product: 1, grams: 1000, lotRef });
      const old = await lot('partnership', 'P-LOT');
      const historical = await lot('partnership', 'P-HISTORY');
      const notPartnership = await lot('consignment', 'C-LOT');
      // 20:30 UTC is midnight in Tehran. The same instant UTC date cannot determine validity.
      await db.query("UPDATE lot SET created_at='2026-03-20T20:29:59Z' WHERE id=$1", [old.id]);
      await db.query("UPDATE lot SET created_at='2026-03-20T20:30:00Z' WHERE id=$1", [
        historical.id,
      ]);
      const preexisting = (await change('move', { lot: old.id, warehouse: 1, grams: 320 })).id;
      const read = (lot, actor = accountant) =>
        db.transaction((c) => readPartnershipLotAssignment(c, actor, lot));
      const assign = (lot, terms, actor = accountant) =>
        db.transaction((c) => executePartnershipLotAssignment(c, actor, { lot, terms }));
      assert.equal((await read(old.id)).assignment, null);
      assert.equal((await read(preexisting)).assignment, null);
      await assert.rejects(read(old.id, keeper));
      await assert.rejects(assign(old.id, agree.id, keeper));
      await assert.rejects(assign(notPartnership.id, agree.id));
      await assert.rejects(assign(old.id, wrong.id));
      await assert.rejects(assign(old.id, alternate.id));
      const stockCount = (await db.query('SELECT count(*)::text AS n FROM stock_move')).rows[0].n;
      // An older effective version can be explicitly selected; do not infer a rate or choose automatically.
      const link = await assign(preexisting, early.id);
      assert.equal(link.root_lot_id, String(old.id));
      assert.equal(link.selected_lot_id, String(preexisting));
      assert.equal(link.intake_day, '2026-03-20');
      assert.equal(link.assignment.terms_id, early.id);
      assert.equal((await read(old.id)).assignment.terms_id, early.id);
      assert.equal((await assign(historical.id, alternate.id)).intake_day, '2026-03-21');
      assert.equal(
        (await db.query('SELECT count(*)::text AS n FROM stock_move')).rows[0].n,
        stockCount,
      );
      await assert.rejects(assign(old.id, early.id));
      await assert.rejects(assign(preexisting, agree.id));
      await assert.rejects(
        db.query('UPDATE partnership_lot_terms SET terms_id=$2 WHERE root_lot_id=$1', [
          old.id,
          agree.id,
        ]),
      );
      await assert.rejects(
        db.query('DELETE FROM partnership_lot_terms WHERE root_lot_id=$1', [old.id]),
      );
      const descendant = (await change('move', { lot: preexisting, warehouse: 2, grams: 100 })).id;
      assert.equal((await read(descendant)).assignment.terms_id, early.id);
      await assert.rejects(
        db.query(
          'INSERT INTO partnership_lot_terms(root_lot_id,terms_id,assigned_by) VALUES($1,$2,1)',
          [descendant, agree.id],
        ),
      );
      await assert.rejects(
        db.query(
          'INSERT INTO partnership_lot_terms(root_lot_id,terms_id,assigned_by) VALUES($1,$2,1)',
          [notPartnership.id, agree.id],
        ),
      );
      const { rows } = await db.query(partnershipLotsDataset.sql);
      assert.deepEqual(
        rows.filter((r) => r.root_lot_id === String(old.id)).map((r) => r.terms_id),
        [early.id, early.id, early.id],
      );
      assert(!rows.some((r) => r.id === String(notPartnership.id)));
      assert.equal((await db.query('SELECT count(*)::text AS n FROM journal')).rows[0].n, '0');
      assert.equal((await db.query('SELECT count(*)::text AS n FROM settlement')).rows[0].n, '0');
    } finally {
      await db.close();
    }
  },
);
