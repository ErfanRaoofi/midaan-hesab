import { dashboardPlanner } from './engine/domain/dashboard-planner.js';
import { readPartnershipLotAssignment } from './engine/domain/partnership-lot.js';
import {
  readBankStatementRows,
  readBankStatementCandidates,
  readBankStatementHistory,
} from './engine/domain/bank-statement-matching.js';
import { prepareBankReconciliation } from './engine/domain/bank-reconciliation.js';
import { PGlite } from './vendor/index.js';
import {
  allow,
  execute,
  prepareSettlementForOwner,
  settlementPreviewFields,
} from './engine/domain/ops.js';
import {
  fiscalActions,
  fiscalReview,
  statementParams,
  fiscalYearsSql,
  fiscalStatusSql,
} from './engine/domain/fiscal.js';
import {
  datasets,
  consignmentCaseCoverageQuery,
  consignmentLotCoverageQuery,
  consignmentCaseQuery,
  consignmentCaseLotsQuery,
  consignmentCaseSalesQuery,
  consignmentLotQuery,
  consignmentLotSalesQuery,
  invoiceHeaderQuery,
  visibleInvoiceHeader,
  invoiceLinesQuery,
  journalDetailQuery,
} from './engine/query/datasets.js';
import { partyStatementQuery } from './engine/query/party-statement.js';
import {
  intakeManifestDetailQuery,
  intakeManifestLinesQuery,
} from './engine/domain/intake-manifest.js';
import { choice, id, string, fail } from './engine/shared/core.js';
import {
  settlementDetailQuery,
  settlementDetailLinesQuery,
} from './engine/domain/settlement-preview.js';
import { storageServiceDetailQuery } from './engine/domain/storage-service.js';

export const demoPassword = 'Demo-Midaan-1405';
const asJson = (v) => JSON.stringify(v, (_key, x) => (typeof x === 'bigint' ? x.toString() : x));
const json = (value, status = 200) =>
  new Response(asJson(value), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
const wrap = (db) => ({
  query: async (sql, params) => {
    const r = await db.query(sql, params);
    return { ...r, rowCount: r.rows.length || r.affectedRows || 0 };
  },
});
async function hash(value) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    (x) => x.toString(16).padStart(2, '0'),
  ).join('');
}
const cleanName = (s) => {
  const out = string(s, 'نام کاربری', true, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(out)) fail('نام کاربری را با حروف انگلیسی وارد کنید.');
  return out;
};
async function demoDigest(input, salt = crypto.randomUUID()) {
  if (typeof input !== 'string' || input.length < 12 || input.length > 200)
    fail('رمز نمونه باید ۱۲ تا ۲۰۰ نویسه باشد.');
  return salt + ':' + (await hash(salt + ':' + input));
}
function formatError(error) {
  if (error?.name === 'BadRequestException') return json({ message: error.message }, 400);
  if (error?.code === '23505') return json({ message: 'این رکورد یا شیفت قبلاً ثبت شده است.' }, 409);
  if (['23503', '23514', '22007', '22008'].includes(error?.code))
    return json({ message: 'مقدار یا مرجع یکی از فیلدها نامعتبر است.' }, 400);
  console.error('Midaan training error', error?.code ?? error?.name, error?.message);
  return json({ message: 'عملیات در محیط تمرین انجام نشد.' }, 503);
}
export async function makeTraining(migrations, { empty = false } = {}) {
  const db = new PGlite();
  for (const sql of migrations) await db.exec(sql);
  const seed = await db.transaction(async (trx) => {
    const c = wrap(trx);
    const digest = await demoDigest(demoPassword);
    const admin = {
      ...(
        await c.query(
          "INSERT INTO app_user(username,digest,role) VALUES($1,$2,'admin') RETURNING id,username,role",
          ['demo-admin', digest],
        )
      ).rows[0],
    };
    const seller = {
      ...(
        await c.query(
          "INSERT INTO app_user(username,digest,role) VALUES($1,$2,'seller') RETURNING id,username,role",
          ['demo-seller', digest],
        )
      ).rows[0],
    };
    await c.query(
      "INSERT INTO app_user(username,digest,role) VALUES($1,$2,'accountant'),($3,$2,'warehouse')",
      ['demo-accountant', digest, 'demo-warehouse'],
    );
    if (empty) return { admin, seller };
    const op = (k, d = {}, a = admin) => execute(c, a, k, d);
    const buyer = await op('party', { name: 'خریدار نمونهٔ بهار', businessRoles: ['buyer'] });
    const owner = await op('party', { name: 'صاحب‌بار نمونهٔ سرو', businessRoles: ['owner'] });
    await op('party', { name: 'بارکن نمونهٔ دنا' });
    const first = await op('product', { code: 'P01', name: 'سیب قرمز' });
    const second = await op('product', { code: 'P02', name: 'پرتقال' });
    const cold = await op('warehouse', { name: 'سردخانهٔ نمونه' });
    const till = await op('cashbox', { name: 'صندوق نمونهٔ دوم' });
    const owned = await op('lot', {
      kind: 'owned',
      product: second.id,
      owner: owner.id,
      warehouse: cold.id,
      grams: 156_500,
      cost: 54_000_000,
    });
    // Synthetic history for the chart. Real writes/postings are used; only fixture dates are backdated.
    await c.query("UPDATE lot SET created_at=created_at-interval '7 days' WHERE id=$1", [owned.id]);
    await c.query(
      "UPDATE stock_move SET created_at=created_at-interval '7 days' WHERE lot_id=$1 AND reason='intake'",
      [owned.id],
    );
    await c.query(
      "UPDATE journal SET created_at=created_at-interval '7 days' WHERE source='purchase' AND ref=$1",
      [owned.id],
    );
    for (const [days, kg] of [
      [6, 4],
      [5, 7],
      [4, 5],
      [3, 12],
      [2, 9],
      [1, 11],
    ]) {
      const oldShift = await op('open', { cashbox: 0, opening: 0 });
      const old = await op('sale', {
        buyer: buyer.id,
        bankReceived: kg * 650_000,
        note: 'فاکتور تاریخیِ نمونه',
        lines: [{ lot: owned.id, grams: kg * 1000, price: 650_000 }],
      });
      await op('close', { counted: 0 });
      await c.query(
        "UPDATE invoice SET work_day=work_day-$2::int,created_at=created_at-$2::int*interval '1 day' WHERE id=$1",
        [old.id, days],
      );
      await c.query(
        "UPDATE shift_state SET opened_at=opened_at-$2::int*interval '1 day',closed_at=closed_at-$2::int*interval '1 day' WHERE id=$1",
        [oldShift.id, days],
      );
      await c.query(
        "UPDATE journal SET created_at=created_at-$2::int*interval '1 day' WHERE source='sale' AND ref=$1",
        [old.id, days],
      );
      await c.query(
        "UPDATE stock_move SET created_at=created_at-$2::int*interval '1 day' WHERE reason='sale' AND ref=$1",
        [old.id, days],
      );
    }
    await op('open', { cashbox: 0, opening: 5_000_000 });
    await op('open', { cashbox: till.id, opening: 3_000_000 }, seller);
    const lot = await op('lot', {
      kind: 'consignment',
      product: first.id,
      owner: owner.id,
      warehouse: 0,
      grams: 285_000,
    });
    const sale = await op('sale', {
      buyer: buyer.id,
      received: 1_200_000,
      bankReceived: 1_000_000,
      lines: [{ lot: lot.id, grams: 8_500, price: 850_000 }],
    });
    return { admin, buyer, owner, lot, sale, till, seller };
  });
  let actor = seed.admin;
  const api = async (path, opts = {}, params = new URLSearchParams()) => {
    try {
      if (path === 'health') {
        await db.query('SELECT 1');
        return json({ status: 'training' });
      }
      if (path === 'logout') {
        actor = null;
        return json({ ok: true });
      }
      if (path === 'login') {
        const b = JSON.parse(opts.body ?? '{}');
        const username = cleanName(b.username);
        const a = (
          await db.query(
            'SELECT id,username,role,digest FROM app_user WHERE username=$1 AND active',
            [username],
          )
        ).rows[0];
        if (
          !a ||
          typeof b.password !== 'string' ||
          b.password.length < 12 ||
          b.password.length > 200 ||
          (await demoDigest(b.password, a.digest.split(':')[0])) !== a.digest
        )
          return json({ message: 'نام کاربری یا رمز نمونه اشتباه است.' }, 401);
        const { digest, ...profile } = a;
        actor = profile;
        return json(actor);
      }
      if (!actor) return json({ message: 'ابتدا وارد محیط تمرین شوید.' }, 401);
      const active = { ...actor, id: Number(actor.id) };
      if (path === 'me') return json(active);
      if (path === 'dashboard-planner')
        return await db.transaction(async (trx) =>
          json(await dashboardPlanner(wrap(trx), active, params.get('chequePage'))),
        );
      if (path === 'dashboard-planner/notes') path = 'op/dashboardPlannerNote';
      if (path.startsWith('data/')) {
        const name = path.slice(5);
        if (!Object.hasOwn(datasets, name)) fail('فهرست نامعتبر است.');
        const { sql, roles } = datasets[name];
        if (active.role !== 'admin' && roles && !roles.includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        const args =
          name === 'dashboard'
            ? [active.id, active.role]
            : name === 'shifts'
              ? [active.id]
              : name === 'shipments'
                ? [active.role]
                : ['invoices', 'payments'].includes(name)
                  ? [active.role === 'seller' ? active.id : null]
                  : [];
        return json((await db.query(sql, args)).rows);
      }
      if (path.startsWith('intake-manifest/')) {
        if (!['warehouse', 'accountant', 'admin'].includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        const header = (await db.query(intakeManifestDetailQuery, [id(path.slice(16))])).rows[0];
        if (!header) fail('بارنامه پیدا نشد.');
        const rows = (await db.query(intakeManifestLinesQuery, [header.id])).rows;
        const lines =
          active.role === 'warehouse' ? rows.map(({ cost, rate, ...field }) => field) : rows;
        return json({ ...header, lines });
      }
      if (path.startsWith('bank-statement/')) {
        const report = path.slice('bank-statement/'.length),
          b = JSON.parse(opts.body ?? 'null');
        return db.transaction(async (trx) => {
          const c = wrap(trx);
          if (report === 'rows') return json(await readBankStatementRows(c, active.role, b));
          if (report === 'candidates')
            return json(await readBankStatementCandidates(c, active.role, b));
          if (report === 'history') return json(await readBankStatementHistory(c, active.role, b));
          return fail('گزارش صورت‌حساب نامعتبر است.');
        });
      }
      if (path === 'bank-reconciliation') {
        return db.transaction(async (trx) =>
          json(
            await prepareBankReconciliation(
              wrap(trx),
              active.role,
              JSON.parse(opts.body ?? 'null'),
            ),
          ),
        );
      }
      if (path.startsWith('partnership-lot/'))
        return db.transaction(async (trx) =>
          json(
            await readPartnershipLotAssignment(
              wrap(trx),
              active,
              path.slice('partnership-lot/'.length),
            ),
          ),
        );
      if (path.startsWith('consignment-case/')) {
        const caseId = id(path.slice('consignment-case/'.length));
        const item = (await db.query(consignmentCaseQuery, [caseId])).rows[0];
        if (!item) fail('پروندهٔ حق‌العمل‌کاری پیدا نشد.');
        return json({
          ...item,
          lots: (await db.query(consignmentCaseLotsQuery, [caseId])).rows,
          ...(['admin', 'accountant'].includes(active.role)
            ? (await db.query(consignmentCaseCoverageQuery, [caseId])).rows[0]
            : {}),
          sales:
            active.role === 'warehouse'
              ? []
              : (
                  await db.query(consignmentCaseSalesQuery, [
                    caseId,
                    active.role === 'seller' ? active.id : null,
                  ])
                ).rows,
        });
      }
      if (path.startsWith('consignment-lot/')) {
        const lotId = id(path.slice('consignment-lot/'.length));
        const item = (await db.query(consignmentLotQuery, [lotId])).rows[0];
        if (!item) fail('بار حق‌العمل‌کاری پیدا نشد.');
        if (active.role === 'warehouse') return json({ ...item, sales: [] });
        return json({
          ...item,
          ...(['admin', 'accountant'].includes(active.role)
            ? (await db.query(consignmentLotCoverageQuery, [lotId])).rows[0]
            : {}),
          sales: (
            await db.query(consignmentLotSalesQuery, [
              lotId,
              active.role === 'seller' ? active.id : null,
            ])
          ).rows,
        });
      }
      if (path === 'settlement-preview') {
        if (!['admin', 'accountant'].includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        return db.transaction(async (trx) =>
          json(
            await prepareSettlementForOwner(
              wrap(trx),
              settlementPreviewFields({
                owner: params.get('owner'),
                rateBp: params.get('rateBp'),
                charge: params.get('charge'),
                commissionRule: params.get('commissionRule'),
                lineIds: params.get('lineIds'),
                lot: params.get('lot'),
                manifest: params.get('manifest'),
              }),
            ),
          ),
        );
      }
      if (path.startsWith('settlement/')) {
        if (!['admin', 'accountant'].includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        const header = (await db.query(settlementDetailQuery, [id(path.slice(11))])).rows[0];
        if (!header) fail('صافی پیدا نشد.');
        return json({
          ...header,
          lines: (await db.query(settlementDetailLinesQuery, [header.id])).rows,
        });
      }
      if (path.startsWith('storage-service/')) {
        if (!['admin', 'accountant'].includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        const bill = (await db.query(storageServiceDetailQuery, [id(path.slice(16))])).rows[0];
        return json(bill ?? fail('قبض خدمت پیدا نشد.'));
      }
      if (path.startsWith('invoice/')) {
        if (active.role === 'warehouse') return json({ message: 'دسترسی ندارید.' }, 403);
        const i = (
          await db.query(invoiceHeaderQuery, [
            id(path.slice(8)),
            active.role === 'seller' ? active.id : null,
          ])
        ).rows[0];
        if (!i) fail('فاکتور پیدا نشد.');
        return json({
          ...visibleInvoiceHeader(i, active.role),
          lines: (await db.query(invoiceLinesQuery, [i.id])).rows,
        });
      }
      if (path.startsWith('journal/')) {
        if (!['accountant', 'admin'].includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        return json((await db.query(journalDetailQuery, [id(path.slice(8))])).rows);
      }
      if (path.startsWith('party-statement/')) {
        if (!['accountant', 'admin'].includes(active.role))
          return json({ message: 'دسترسی ندارید.' }, 403);
        const row = (
          await db.query(
            partyStatementQuery,
            statementParams(path.slice(16), params.get('from'), params.get('through')),
          )
        ).rows[0];
        return json(row ?? fail('طرف حساب پیدا نشد.'));
      }
      if (path.startsWith('fiscal-year/'))
        return await db.transaction(async (trx) =>
          json(await fiscalReview(wrap(trx), active, path.slice(12))),
        );
      if (path.startsWith('op/')) {
        const k = path.slice(3);
        try {
          allow(k, active);
        } catch (e) {
          return json({ message: e.message }, 403);
        }
        const key = new Headers(opts.headers).get('Idempotency-Key');
        if (!key || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(key))
          fail('شناسهٔ ثبت نامعتبر است.');
        const b = JSON.parse(opts.body ?? 'null');
        if (!b || typeof b !== 'object' || Array.isArray(b)) fail('اطلاعات ثبت نامعتبر است.');
        const fingerprint = await hash(asJson(b));
        return await db.transaction(async (trx) => {
          const c = wrap(trx);
          const claim = await c.query(
            'INSERT INTO request_log(actor,key,action,payload)VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING key',
            [active.id, key, k, fingerprint],
          );
          if (!claim.rowCount) {
            const prior = (
              await c.query(
                'SELECT action,payload,result FROM request_log WHERE actor=$1 AND key=$2',
                [active.id, key],
              )
            ).rows[0];
            if (prior.action !== k || prior.payload !== fingerprint)
              return json({ message: 'شناسهٔ ثبت برای عملیات دیگری استفاده شده است.' }, 409);
            return json(prior.result, 201);
          }
          let result;
          if (k === 'user') {
            const u = cleanName(b.username),
              role = choice(b.role, ['admin', 'seller', 'accountant', 'warehouse']);
            result = (
              await c.query(
                'INSERT INTO app_user(username,digest,role) VALUES($1,$2,$3) RETURNING id,username,role',
                [u, await demoDigest(b.password), role],
              )
            ).rows[0];
          } else result = await execute(c, active, k, b);
          await c.query(
            'UPDATE request_log SET result=$3,fiscal_year_id=COALESCE($4,(SELECT id FROM fiscal_year WHERE active)) WHERE actor=$1 AND key=$2',
            [active.id, key, asJson(result), fiscalActions.has(k) ? result.id : null],
          );
          return json(result, 201);
        });
      }
      return json({ message: 'مسیر آزمایشی پیدا نشد.' }, 404);
    } catch (e) {
      return formatError(e);
    }
  };
  const createActor = async (username, role) => {
    const digest = await demoDigest(demoPassword);
    const r = await db.query(
      'INSERT INTO app_user(username,digest,role) VALUES($1,$2,$3) ON CONFLICT(username) DO UPDATE SET role=EXCLUDED.role,active=true RETURNING id,username,role',
      [username, digest, role],
    );
    return r.rows[0];
  };
  const listYears = async () => ({
    years: (await db.query(fiscalYearsSql)).rows,
    status: (await db.query(fiscalStatusSql)).rows[0],
  });
  return {
    api,
    close: () => db.close(),
    seed,
    createActor,
    listYears,
    setActor: (value) => {
      actor = value;
    },
  };
}
