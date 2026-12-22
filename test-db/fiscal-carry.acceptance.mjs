import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

// Run: node fiscal-carry.acceptance.mjs PATH_TO_MIDAAN PATH_TO_PREVIEW
// The preview package supplies PGlite, the app package TypeScript. No build or real database is used.
const root = resolve(process.argv[2] ?? '.');
const preview = resolve(process.argv[3] ?? join(root, 'preview'));
const localRequire = createRequire(join(root, 'package.json'));
const previewRequire = createRequire(join(preview, 'package.json'));
const { PGlite } = await import(pathToFileURL(previewRequire.resolve('@electric-sql/pglite')).href);
const ts = localRequire('typescript');
const esm = (s) => 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
const compile = (s) =>
  esm(
    ts.transpileModule(s, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
    }).outputText,
  );
const shim = esm('export class BadRequestException extends Error {}');
const core = (await readFile(join(root, 'api/src/shared/core.ts'), 'utf8')).replace(
  "'@nestjs/common'",
  JSON.stringify(shim),
);
const fiscalSource = (await readFile(join(root, 'api/src/domain/fiscal.ts'), 'utf8')).replace(
  "'../shared/core.js'",
  JSON.stringify(compile(core)),
);
const { executeFiscal, fiscalReview, fiscalGate } = await import(compile(fiscalSource));
const migrations = (await readdir(join(root, 'sql')))
  .filter((f) => /^\d{3}.*\.sql$/.test(f))
  .sort();
const sqls = await Promise.all(migrations.map((f) => readFile(join(root, 'sql', f), 'utf8')));
const admin = { id: 1, role: 'admin' };
const days = (day, plus) =>
  new Date(Date.parse(day + 'T12:00:00Z') + plus * 86400000).toISOString().slice(0, 10);
const asClient = (db) => ({
  query: async (sql, params) => {
    const r = await db.query(sql, params);
    return { ...r, rowCount: r.rows.length || r.affectedRows || 0 };
  },
});
const balanceMap = (rows) =>
  Object.fromEntries(
    rows.map((x) => [
      x.account + ':' + (x.party_id ?? ''),
      (BigInt(x.debit) - BigInt(x.credit)).toString(),
    ]),
  );
const count = async (db, table) =>
  String((await db.query('SELECT count(*) AS n FROM ' + table)).rows[0].n);

async function fixture(fn) {
  const db = new PGlite();
  try {
    for (const sql of sqls) await db.exec(sql);
    await db.exec(`INSERT INTO app_user(username,digest,role) VALUES('fiscal-fixture','not-a-password','admin');
   INSERT INTO party(name) VALUES('Buyer'),('Owner');
   INSERT INTO product(code,name) VALUES('FIXTURE','Produce');
   INSERT INTO lot(product_id,owner_id,warehouse_id,kind,initial_g,remaining_g,lot_ref) VALUES(1,2,0,'owned',1000,900,'LOT-1');`);
    const today = (await db.query("SELECT (now() AT TIME ZONE 'Asia/Tehran')::date::text AS today"))
      .rows[0].today;
    const cutoff = days(today, -1);
    // Model an already-active year that crossed midnight. We deliberately run production close and next-year activation.
    const prior = (
      await db.query(
        "INSERT INTO fiscal_year(name,starts_on,ends_on,active,created_by) VALUES('Prior',$1,$2,true,1) RETURNING id",
        [days(today, -180), cutoff],
      )
    ).rows[0].id;
    const next = (
      await db.query(
        "INSERT INTO fiscal_year(name,starts_on,ends_on,created_by) VALUES('Next',$1,$2,1) RETURNING id",
        [today, days(today, 180)],
      )
    ).rows[0].id;
    const write = (op, b, actor = admin) =>
      db.transaction((tx) => executeFiscal(asClient(tx), actor, op, b));
    const review = (id) => db.transaction((tx) => fiscalReview(asClient(tx), admin, id));
    async function journal(day, source, entries) {
      const signed = (
        await db.query(
          "INSERT INTO journal(actor,source,ref,created_at) VALUES(1,$1,1,($2::date+'00:00:00'::time) AT TIME ZONE 'Asia/Tehran') RETURNING id",
          [source, day],
        )
      ).rows[0].id;
      for (const [a, net, party = null] of entries)
        await db.query(
          'INSERT INTO journal_line(journal_id,account,party_id,debit,credit) VALUES($1,$2,$3,$4,$5)',
          [signed, a, party, Math.max(net, 0), Math.max(-net, 0)],
        );
    }
    async function cheque(state, events) {
      const q = (
        await db.query(
          "INSERT INTO cheque(party_id,ref,amount,due,state,direction,created_at) VALUES(1,'FIXTURE-CHQ',25,$1,$2,'in',($3::date+'18:00:00'::time) AT TIME ZONE 'Asia/Tehran') RETURNING id",
          [today, state, cutoff],
        )
      ).rows[0];
      for (const [event, date] of events)
        await db.query(
          "INSERT INTO cheque_event(cheque_id,actor,state,created_at) VALUES($1,1,$2,($3::date+'19:00:00'::time) AT TIME ZONE 'Asia/Tehran')",
          [q.id, event, date],
        );
      return String(q.id);
    }
    return await fn({ db, today, cutoff, prior, next, write, review, journal, cheque });
  } finally {
    await db.close();
  }
}

test('closing at the Tehran day boundary carries exact balances and next-year activation creates no duplicate events', async () =>
  fixture(async ({ db, today, cutoff, prior, next, write, review, journal, cheque }) => {
    await journal(cutoff, 'fixture-opening', [
      ['inventory', 500],
      ['opening', -500],
    ]);
    await journal(cutoff, 'fixture-sale', [
      ['receivable', 120, 1],
      ['sales', -120],
      ['cogs', 50],
      ['inventory', -50],
    ]);
    await journal(cutoff, 'fixture-expenses', [
      ['expense', 20],
      ['cash', -20],
    ]);
    await journal(cutoff, 'fixture-payment', [
      ['cash', 40],
      ['receivable', -40, 1],
    ]);
    await journal(cutoff, 'fixture-cheque', [
      ['cheque_collection', 25],
      ['receivable', -25, 1],
    ]);
    await journal(cutoff, 'fixture-storage', [
      ['receivable', 12, 2],
      ['storage_revenue', -12],
    ]);
    // Synthetic cutover fixtures exactly at or after the following local day; exclude from prior snapshot.
    await journal(today, 'fixture-day-after', [
      ['cash', 100],
      ['sales', -100],
    ]);
    for (const [date, delta, reason] of [
      [cutoff, 1000, 'intake'],
      [cutoff, -300, 'sale'],
      [today, 200, 'fixture-day-after'],
    ])
      await db.query(
        "INSERT INTO stock_move(lot_id,delta_g,warehouse_id,reason,actor,created_at) VALUES(1,$1,0,$2,1,($3::date+'00:00:00'::time) AT TIME ZONE 'Asia/Tehran')",
        [delta, reason, date],
      );
    const pending = await cheque('collection', [
      ['received', cutoff],
      ['collection', cutoff],
    ]);
    const before = await Promise.all(
      ['journal', 'journal_line', 'stock_move', 'cheque_event'].map((x) => count(db, x)),
    );
    await assert.rejects(
      write('fiscalClose', { year: prior, reason: 'Unauthorized' }, { id: 1, role: 'accountant' }),
      /فقط برای مدیر/,
    );
    await write('fiscalClose', { year: prior, reason: 'Synthetic close' });
    const snap = (await review(prior)).year.close_snapshot;
    assert.equal(snap.through, cutoff);
    assert.deepEqual(balanceMap(snap.carry), {
      'cash:': '20',
      'cheque_collection:': '25',
      'inventory:': '450',
      'opening:': '-562',
      'receivable:1': '55',
      'receivable:2': '12',
    });
    assert.equal(
      snap.carry.reduce((sum, row) => sum + BigInt(row.debit) - BigInt(row.credit), 0n),
      0n,
    );
    assert.deepEqual(
      snap.stock.map((row) => [row.lot_id, row.warehouse, row.grams]),
      [['1', 'انبار اصلی', '700']],
    );
    assert.deepEqual(
      snap.cheques.map((row) => [row.id, row.state, row.amount]),
      [[pending, 'collection', '25']],
    );
    await write('fiscalActivate', { year: next });
    assert.deepEqual((await review(next)).opening, { year: 'Prior', ...snap });
    assert.equal(String(await fiscalGate(asClient(db), today)), String(next));
    await assert.rejects(fiscalGate(asClient(db), cutoff), /سال مالی/);
    await assert.rejects(
      write('fiscalReopen', { year: prior, reason: 'Closed before today' }),
      /تاریخ کاری امروز/,
    );
    assert.deepEqual(
      await Promise.all(
        ['journal', 'journal_line', 'stock_move', 'cheque_event'].map((x) => count(db, x)),
      ),
      before,
    );
  }));

test('a late close reconstructs the cheque state as of the cutoff (import/cutover case)', async () =>
  fixture(async ({ today, cutoff, prior, write, review, cheque }) => {
    const pending = await cheque('cleared', [
      ['received', cutoff],
      ['collection', cutoff],
      ['cleared', today],
    ]);
    await write('fiscalClose', {
      year: prior,
      reason: 'Synthetic late close with imported history',
    });
    const snapshot = (await review(prior)).year.close_snapshot;
    assert.deepEqual(
      snapshot.cheques.map((q) => [q.id, q.state]),
      [[pending, 'collection']],
    );
  }));
