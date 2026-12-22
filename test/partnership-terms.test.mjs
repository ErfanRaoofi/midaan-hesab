import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  executePartnershipTerms,
  readPartnershipTerms,
  resolvePartnershipTerms,
  partnershipTermsDataset,
} from '../dist/api/domain/partnership-terms.js';

const pg = process.env.MIDAAN_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.MIDAAN_PGLITE_MODULE))
  : new URL('../preview/node_modules/@electric-sql/pglite/dist/index.js', import.meta.url);

test('partnership versioning is accountant-scoped', () =>
  assert.deepEqual(partnershipTermsDataset.roles, ['accountant']));

test(
  'versions freeze exact shares and names without touching the ledger',
  { skip: !existsSync(pg) },
  async () => {
    const { PGlite } = await import(pg),
      db = new PGlite();
    try {
      const schema = new URL('../sql/', import.meta.url);
      for (const name of (await readdir(schema)).filter((n) => /^\d{3}.*\.sql$/.test(n)).sort())
        await db.exec(await readFile(new URL(name, schema), 'utf8'));
      await db.exec(`INSERT INTO party(name,active) VALUES ('شریک الف',true),('شریک ب',true),('غیرفعال',false);
   INSERT INTO app_user(username,role,digest) VALUES ('acct','accountant','fixture');`);
      const actor = { id: 1, role: 'accountant' };
      const body = {
        code: 's-01',
        title: 'توافق آزمایشی',
        effectiveOn: '2026-03-21',
        termsNote: 'مرجع غیرمالی ۱',
        shares: [
          { party: 1, shareBp: 3333, partyName: 'نام جعلی' },
          { party: 2, shareBp: 6667 },
        ],
      };
      const add = (values) =>
        db.transaction((c) => executePartnershipTerms(c, actor, { ...body, ...values }));
      await assert.rejects(
        add({
          shares: [
            { party: 1, shareBp: 3333 },
            { party: 1, shareBp: 6667 },
          ],
        }),
      );
      await assert.rejects(
        add({
          shares: [
            { party: 1, shareBp: 3333 },
            { party: 2, shareBp: 6666 },
          ],
        }),
      );
      await assert.rejects(
        add({
          shares: [
            { party: 1, shareBp: 3333.5 },
            { party: 2, shareBp: 6666.5 },
          ],
        }),
      );
      await assert.rejects(
        add({
          shares: [
            { party: 1, shareBp: 1 },
            { party: 3, shareBp: 9999 },
          ],
        }),
      );
      await assert.rejects(add({ effectiveOn: '2026-02-29' }));
      await assert.rejects(add({ termsNote: ' ' }));
      await assert.rejects(
        db.transaction((c) => executePartnershipTerms(c, { ...actor, role: 'seller' }, body)),
      );
      const old = await add({});
      await assert.rejects(add({ code: 'S-01' }));
      await db.exec("UPDATE party SET name='نام تازهٔ شریک الف' WHERE id=1;");
      const newer = await add({
        effectiveOn: '2026-04-21',
        termsNote: 'مرجع غیرمالی ۲',
        shares: [
          { party: 1, shareBp: 5000 },
          { party: 2, shareBp: 5000 },
        ],
      });
      const get = (...args) => db.transaction((c) => resolvePartnershipTerms(c, actor, ...args));
      assert.equal((await get('S-01', '2026-04-20')).id, old.id);
      assert.equal((await get('s-01', '2026-04-21')).id, newer.id);
      await assert.rejects(get('S-01', '2026-03-20'));
      const historical = await db.transaction((c) => readPartnershipTerms(c, actor, old.id));
      assert.equal(historical.shares[0].party_name, 'شریک الف');
      assert.equal(historical.shares[0].share_bp, 3333);
      assert.equal(newer.shares[0].party_name, 'نام تازهٔ شریک الف');
      assert.equal(newer.shares[0].share_bp, 5000);
      await assert.rejects(
        db.query('UPDATE partnership_terms SET agreement_title=$2 WHERE id=$1', [
          old.id,
          'بازنویسی',
        ]),
      );
      await assert.rejects(db.query('DELETE FROM partnership_terms WHERE id=$1', [old.id]));
      await assert.rejects(
        db.query(
          `INSERT INTO partnership_terms(agreement_code,agreement_title,effective_on,terms_note,shares,created_by)
   VALUES ('BAD','بد','2026-01-01','شرایط',$1::jsonb,1)`,
          [
            JSON.stringify([
              { party_id: '1', party_name: 'الف', share_bp: 20 },
              { party_id: '2', party_name: 'ب', share_bp: 20 },
            ]),
          ],
        ),
      );
      assert.deepEqual((await db.query('SELECT count(*)::text AS count FROM journal')).rows, [
        { count: '0' },
      ]);
      assert.deepEqual((await db.query('SELECT count(*)::text AS count FROM settlement')).rows, [
        { count: '0' },
      ]);
    } finally {
      await db.close();
    }
  },
);
