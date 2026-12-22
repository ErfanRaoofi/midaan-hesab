import { writeDashboardPlanner } from './dashboard-planner.js';
import {
  recordPartyTransfer,
  reverseSupportedJournal,
  activeInvoiceTransfer,
} from './party-transfer.js';
import { executeOpeningImport } from './opening-import.js';
import {
  recordBankStatementRow,
  linkBankStatementRow,
  reverseBankStatementLink,
} from './bank-statement-matching.js';
import { BadRequestException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { executeFiscal, fiscalActions, fiscalGate } from './fiscal.js';
import { executeIntakeManifest } from './intake-manifest.js';
import { executeInventoryCount } from './inventory-count.js';
import { executeStorageService } from './storage-service.js';
import { executeCommissionRule, resolveCommissionRule } from './commission-rules.js';
import { executePartnershipLotAssignment } from './partnership-lot.js';
import { executePartnershipTerms } from './partnership-terms.js';
import { prepareSettlement } from './settlement-preview.js';
import {
  accounts,
  choice,
  fail,
  get,
  id,
  n,
  post,
  prorate,
  row,
  string,
  total,
} from '../shared/core.js';
import type { Entry } from '../shared/core.js';
import { allow, type Actor } from './access.js';
export { allow };
export type { Actor };
const one = async (c: PoolClient, table: string, x: number, lock = false) =>
  get(c, 'SELECT * FROM ' + table + ' WHERE id=$1' + (lock ? ' FOR UPDATE' : ''), [x]);
const shift = (c: PoolClient, a: Actor) =>
  get(
    c,
    'SELECT * FROM shift_state WHERE actor=$1 AND closed_at IS NULL FOR UPDATE',
    [a.id],
    'ابتدا شیفت صندوق را باز کنید.',
  );
async function cashExpected(c: PoolClient, s: any) {
  const v = await get(
    c,
    `SELECT
 coalesce((SELECT sum(received) FROM invoice WHERE shift_id=$1),0)
 +coalesce((SELECT sum(CASE WHEN kind='receive' THEN amount ELSE -amount END) FROM payment WHERE shift_id=$1 AND method='cash'),0)
 +coalesce((SELECT sum(amount) FROM cash_transfer WHERE to_shift=$1),0)
 -coalesce((SELECT sum(amount) FROM cash_transfer WHERE from_shift=$1),0)
 -coalesce((SELECT sum(d.amount) FROM cash_bank_deposit d WHERE d.shift_id=$1 AND NOT EXISTS(SELECT 1 FROM journal_correction c WHERE c.deposit_id=d.id)),0)
 -coalesce((SELECT sum(gross) FROM adjustment WHERE refund_shift_id=$1),0) AS v`,
    [s.id],
  );
  const value = Number(s.opening) + Number(v.v);
  if (!Number.isSafeInteger(value)) fail('ماندهٔ صندوق خارج از محدوده است.');
  return value;
}
async function stock(
  c: PoolClient,
  a: number,
  l: any,
  delta: number,
  why: string,
  ref?: number,
  place?: number,
) {
  if (!delta) return;
  if (Number(l.remaining_g) + delta < 0) fail('موجودی بار کافی نیست.');
  await c.query('UPDATE lot SET remaining_g=remaining_g+$2 WHERE id=$1', [l.id, delta]);
  await c.query(
    'INSERT INTO stock_move(lot_id,delta_g,warehouse_id,reason,ref,actor)VALUES($1,$2,$3,$4,$5,$6)',
    [l.id, delta, place ?? l.warehouse_id, why, ref ?? null, a],
  );
  l.remaining_g = Number(l.remaining_g) + delta;
}
export async function prepareSettlementForOwner(c: PoolClient, b: any, locking = false) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) fail('اطلاعات صافی نامعتبر است.');
  const owner = id(b.owner);
  const day = (await get(c, "SELECT (now() AT TIME ZONE 'Asia/Tehran')::date::text AS day", []))
    .day;
  const rule = b.commissionRule
    ? await resolveCommissionRule(c, owner, b.commissionRule, day)
    : null;
  const preview = await prepareSettlement(c, { ...b, rateBp: rule?.rate_bp ?? b.rateBp }, locking);
  return { ...preview, rule, previewKey: (rule ? rule.id + ':' : '') + preview.previewKey };
}
export function settlementPreviewFields(params: {
  owner: unknown;
  rateBp: unknown;
  charge: unknown;
  commissionRule: unknown;
  lineIds: unknown;
  lot?: unknown;
  manifest?: unknown;
}) {
  const { lineIds, ...fields } = params;
  if (typeof lineIds !== 'string' && lineIds !== undefined && lineIds !== null)
    fail('فهرست اقلام صافی نامعتبر است.');
  return { ...fields, ...(typeof lineIds === 'string' ? { lineIds: lineIds.split(',') } : {}) };
}
async function bankDimension(c: PoolClient, raw: unknown, hasMovement: boolean) {
  if (raw == null || raw === '') return null; // Legacy clients may omit the dimension, but nothing is assigned implicitly.
  if (!hasMovement) fail('حساب بانکی فقط همراه با گردش بانکی پذیرفته می‌شود.');
  return id(
    (
      await get(
        c,
        'SELECT id FROM bank_account WHERE id=$1 AND active FOR SHARE',
        [id(raw)],
        'حساب بانکی فعال پیدا نشد.',
      )
    ).id,
  );
}
async function recordSale(
  c: PoolClient,
  a: Actor,
  d: any,
  m: string,
  day: string,
  batch?: { id: number; row: number },
) {
  const who = a.id;
  const s = await shift(c, a),
    anonymous = d.anonymousCash === true,
    scope = d.consignmentLot === undefined ? null : id(d.consignmentLot);
  if (
    anonymous &&
    [d.buyer, d.received, d.bankReceived, d.bankAccount].some((v) => v !== undefined)
  )
    fail('فروش نقدی بدون نام خریدار یا مبلغ دریافت جداگانه ندارد؛ کل فاکتور نقدی است.');
  if (!Array.isArray(d.lines) || d.lines.length < 1 || d.lines.length > 80)
    fail('فاکتور باید ۱ تا ۸۰ ردیف داشته باشد.');
  const lines = d.lines.map((l: any) => {
    const g = n(l.grams, 'وزن خالص (گرم)', 1, 1e12),
      rate = n(l.price, 'نرخ هر کیلو', 1, 1e12),
      grossValue = n(prorate(g, rate, 1000), 'مبلغ ردیف', 1),
      discount = n(l.discount ?? 0, 'تخفیف ردیف', 0, grossValue - 1);
    if (discount && a.role === 'seller') fail('ثبت تخفیف نیاز به حسابدار یا مدیر دارد.');
    const mode = choice(l.weightMode ?? 'net', ['net', 'gross_tare'], 'روش وزن‌گیری');
    const gross = mode === 'gross_tare' ? n(l.grossGrams, 'وزن ناخالص', 1, 1e12) : null;
    const tare = mode === 'gross_tare' ? n(l.tareGrams, 'وزن ظرف', 0, 1e12) : null;
    if (gross !== null && tare !== null && (gross <= tare || gross - tare !== g))
      fail('وزن خالص باید برابر ناخالص منهای وزن ظرف باشد.');
    return { lot: id(l.lot), g, rate, value: grossValue - discount, discount, mode, gross, tare };
  }) as {
    lot: number;
    g: number;
    rate: number;
    value: number;
    discount: number;
    mode: string;
    gross: number | null;
    tare: number | null;
  }[];
  const ids = [...new Set(lines.map((l) => l.lot))].sort((a, b) => a - b);
  const lots = new Map<number, any>();
  for (const key of ids)
    lots.set(
      key,
      await get(
        c,
        'SELECT l.*,p.name product_label FROM lot l JOIN product p ON p.id=l.product_id WHERE l.id=$1 FOR UPDATE OF l',
        [key],
        'بار پیدا نشد.',
      ),
    );
  if (
    scope &&
    (lines.some((line) => line.lot !== scope) || lots.get(scope)?.kind !== 'consignment')
  )
    fail('همهٔ اقلام باید از همین بار حق‌العمل‌کاری باشند.');
  const t = total(lines.map((l) => l.value)),
    received = anonymous ? t : n(d.received ?? 0, 'مبلغ نقدی', 0, t),
    bank = n(d.bankReceived ?? 0, 'مبلغ کارت/حوالهٔ تأییدشده', 0, t - received);
  const bankAccount = await bankDimension(c, d.bankAccount, bank > 0);
  if (anonymous)
    await c.query(
      "INSERT INTO party(name,active,is_cash_customer) VALUES('نقدی بدون نام',false,true) ON CONFLICT (is_cash_customer) WHERE is_cash_customer DO NOTHING",
    );
  const party = anonymous
    ? await get(c, 'SELECT id,name FROM party WHERE is_cash_customer', [])
    : await get(
        c,
        'SELECT id,name FROM party WHERE id=$1 AND active AND NOT is_cash_customer',
        [id(d.buyer)],
        'خریدار فعال را انتخاب کنید.',
      );
  const buyer = id(party.id);
  const due = t - received - bank;
  // Freeze the posted receivable before this invoice; supplier payables are not customer debt.
  const prior =
    due > 0
      ? (
          await get(
            c,
            `SELECT COALESCE(sum(debit-credit),0)::text AS balance
     FROM journal_line WHERE account='receivable' AND party_id=$1`,
            [buyer],
          )
        ).balance
      : null;
  const inv = await get(
    c,
    `INSERT INTO invoice(buyer_id,actor,shift_id,total,received,note,bank_received,buyer_label,work_day,consignment_batch_id,consignment_batch_row,prior_receivable)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
    [
      buyer,
      who,
      s.id,
      t,
      received,
      m,
      bank,
      party.name,
      day,
      batch?.id ?? null,
      batch?.row ?? null,
      prior,
    ],
  );
  const e: Entry[] = [
    row('cash', received),
    row('bank', bank, null, bankAccount),
    row('receivable', due, buyer),
  ];
  for (const line of lines) {
    const l = lots.get(line.lot);
    const before = Number(l.remaining_g);
    await stock(c, who, l, -line.g, 'sale', Number(inv.id));
    const basis =
      l.kind === 'owned'
        ? prorate(Number(l.cost), before, Number(l.initial_g)) -
          prorate(Number(l.cost), before - line.g, Number(l.initial_g))
        : 0;
    await c.query(
      'INSERT INTO invoice_line(invoice_id,lot_id,grams,price,amount,cost_basis,product_label,discount,weight_mode,gross_g,tare_g)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
      [
        inv.id,
        l.id,
        line.g,
        line.rate,
        line.value,
        basis,
        l.product_label,
        line.discount,
        line.mode,
        line.gross,
        line.tare,
      ],
    );
    if (l.kind === 'owned')
      e.push(row('sales', -line.value), row('cogs', basis), row('inventory', -basis));
    else e.push(row('payable', -line.value, Number(l.owner_id)));
  }
  await post(c, who, 'sale', Number(inv.id), e, m);
  return inv;
}

async function recordConsignmentBatch(c: PoolClient, a: Actor, d: any, day: string) {
  if (!Array.isArray(d.rows) || !d.rows.length || d.rows.length > 30)
    fail('بین ۱ تا ۳۰ فروش در یک نوبت وارد کنید.');
  const hasLot = d.lot !== undefined,
    hasManifest = d.manifest !== undefined;
  if (hasLot === hasManifest) fail('یک بار یا یک پروندهٔ چندکالایی را انتخاب کنید.');
  const lotId = hasLot ? id(d.lot) : null,
    manifestId = hasManifest ? id(d.manifest) : null;
  await shift(c, a);
  const rowError = (i: number, error: unknown): never => {
    if (error instanceof BadRequestException)
      fail('ردیف ' + new Intl.NumberFormat('fa-IR').format(i + 1) + ': ' + error.message);
    throw error;
  };
  const prepared = d.rows.map((r: any, i: number) => {
    try {
      if (!r || typeof r !== 'object' || Array.isArray(r)) fail('فروش نامعتبر است.');
      const mode = choice(r.mode, ['cash', 'named'], 'روش فروش');
      if (
        mode === 'cash' &&
        (r.buyer !== undefined ||
          r.received !== undefined ||
          r.bankReceived !== undefined ||
          r.bankAccount !== undefined)
      )
        fail('فروش نقدی بدون نام، خریدار یا دریافت جداگانه ندارد.');
      if (lotId !== null && r.lot !== undefined && id(r.lot) !== lotId)
        fail('ردیف به بار دیگری تعلق دارد.');
      const line = {
        lot: lotId ?? id(r.lot),
        grams: n(r.grams, 'وزن خالص', 1, 1e12),
        price: n(r.price, 'نرخ', 1, 1e12),
      };
      const payment =
        mode === 'cash'
          ? { anonymousCash: true }
          : {
              buyer: id(r.buyer),
              received: n(r.received ?? 0, 'دریافت نقدی'),
              bankReceived: n(r.bankReceived ?? 0, 'دریافت بانکی'),
              bankAccount: r.bankAccount,
            };
      return {
        note: string(r.note),
        sale: { ...payment, consignmentLot: line.lot, lines: [line] },
      };
    } catch (e) {
      return rowError(i, e);
    }
  }) as { note: string; sale: { lines: { lot: number; grams: number }[] } }[];
  const byLot = new Map<number, number>();
  for (const row of prepared) {
    const l = row.sale.lines[0];
    byLot.set(l.lot, total([byLot.get(l.lot) ?? 0, l.grams]));
  }
  const after: Record<string, string> = {};
  // The shift is held first and all selected lots are acquired in ID order.
  // This also coordinates with normal multi-lot sales from another till.
  for (const lotKey of [...byLot.keys()].sort((x, y) => x - y)) {
    const lot = await get(
      c,
      `SELECT l.id,l.remaining_g,p.name AS product FROM lot l JOIN product p ON p.id=l.product_id
   WHERE l.id=$1 AND l.kind='consignment' AND ($2::bigint IS NULL OR EXISTS(
    SELECT 1 FROM consignment_manifest_lot c WHERE c.manifest_id=$2 AND c.lot_id=l.id
   )) FOR UPDATE OF l`,
      [lotKey, manifestId],
      'بار حق‌العمل‌کاری به این پرونده تعلق ندارد.',
    );
    const available = n(lot.remaining_g, 'ماندهٔ بار'),
      needed = byLot.get(lotKey)!;
    if (needed > available)
      fail('موجودی «' + lot.product + '» برای وزن انتخاب‌شده کافی نیست. هیچ فروشی ثبت نشد.');
    after[lotKey] = String(available - needed);
  }
  const group = await get(
    c,
    'INSERT INTO consignment_sale_batch(lot_id,manifest_id,actor,work_day)VALUES($1,$2,$3,$4) RETURNING id',
    [lotId, manifestId, a.id, day],
  );
  const invoices = [];
  for (const [i, row] of prepared.entries()) {
    try {
      const inv = await recordSale(c, a, row.sale, row.note, day, { id: id(group.id), row: i + 1 });
      invoices.push(inv.id);
    } catch (e) {
      rowError(i, e);
    }
  }
  return {
    id: group.id,
    invoice_ids: invoices,
    ...(lotId !== null ? { remaining_g: after[lotId] } : { remaining_by_lot: after }),
  };
}

export async function execute(c: PoolClient, a: Actor, k: string, d: any): Promise<any> {
  if (fiscalActions.has(k)) return executeFiscal(c, a, k, d);
  if (k === 'dashboardPlannerNote') return writeDashboardPlanner(c, a, d);
  const who = a.id,
    m = string(d.note);
  // Serialize closing against financial operations; parallel operations acquire a shared lock.
  const day = await get(c, "SELECT (now() AT TIME ZONE 'Asia/Tehran')::date::text AS day", []);
  if (
    ![
      'party',
      'partyEdit',
      'product',
      'productEdit',
      'measurementUnit',
      'chequebook',
      'userDisplayName',
      'warehouse',
      'cashbox',
      'confirmSettlementOutput',
    ].includes(k)
  ) {
    await c.query(
      k === 'closeDay' || k === 'openingImport'
        ? 'SELECT pg_advisory_xact_lock(790131)'
        : 'SELECT pg_advisory_xact_lock_shared(790131)',
    );
    await fiscalGate(c, day.day);
    if (
      k !== 'closeDay' &&
      (await c.query('SELECT 1 FROM market_day WHERE day=$1 AND reopened_at IS NULL', [day.day]))
        .rowCount
    )
      fail('روز کاری بسته است. ثبت مالی یا انبار مجاز نیست.');
  }
  // All operations that can touch receivables take the same tenant-local lock
  // before acquiring a till, invoice, or stock row. Reprints never take it.
  if (
    [
      'sale',
      'consignmentBatch',
      'return',
      'payment',
      'cheque',
      'chequeEvent',
      'manual',
      'sentResult',
      'storageService',
      'settle',
      'partyTransfer',
      'journalCorrection',
    ].includes(k)
  )
    await c.query("SELECT pg_advisory_xact_lock(790132,hashtext(current_setting('search_path')))");
  switch (k) {
    case 'partyTransfer':
      return recordPartyTransfer(c, who, d);
    case 'journalCorrection':
      return reverseSupportedJournal(c, who, d, day.day);
    case 'openingImport':
      return executeOpeningImport(c, who, d);
    case 'bankStatementRecord':
      return recordBankStatementRow(c, a, d);
    case 'bankStatementLink':
      return linkBankStatementRow(c, a, d);
    case 'bankStatementReverse':
      return reverseBankStatementLink(c, a, d);
    case 'bankAccountCreate': {
      const code = string(d.code, 'کد حساب بانکی', true, 30).toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9._-]{0,29}$/.test(code))
        fail('کد حساب را با حروف یا ارقام انگلیسی وارد کنید.');
      return get(
        c,
        'INSERT INTO bank_account(code,label,bank_name,created_by)VALUES($1,$2,$3,$4) RETURNING id',
        [
          code,
          string(d.label, 'عنوان حساب', true, 80),
          string(d.bankName, 'نام بانک', false, 80),
          who,
        ],
      );
    }
    case 'partnershipLotAssign':
      return executePartnershipLotAssignment(c, a, d);
    case 'partnershipTermsCreate':
      return executePartnershipTerms(c, a, d);
    case 'intakeManifest':
    case 'consignmentManifest':
      return executeIntakeManifest(
        c,
        who,
        d,
        (lotBody) => execute(c, a, 'lot', lotBody),
        k === 'consignmentManifest',
      );
    case 'inventoryCount':
      return executeInventoryCount(c, who, d, (lotId, grams, note) =>
        execute(c, a, 'loss', { lot: lotId, grams, note }),
      );
    case 'storageService':
      return executeStorageService(c, who, d);
    case 'commissionRuleCreate':
      return executeCommissionRule(c, a, d);
    case 'confirmSettlementOutput': {
      if (
        !Array.isArray(d.settlementIds) ||
        d.settlementIds.length < 1 ||
        d.settlementIds.length > 20
      )
        fail('بین یک تا ۲۰ صافی انتخاب کنید.');
      const ids = d.settlementIds.map(id);
      if (new Set(ids).size !== ids.length) fail('شمارهٔ صافی تکراری است.');
      const kind = choice(d.channel, ['paper', 'pdf'], 'نوع خروجی');
      const valid = await c.query(
        'SELECT id FROM consignment_only_settlement WHERE id=ANY($1::bigint[])',
        [ids],
      );
      if (valid.rowCount !== ids.length)
        fail('همهٔ برگه‌ها باید از صافی‌های حق‌العمل‌کاری همین حجره باشند.');
      const batch = await get(
        c,
        'INSERT INTO settlement_output_batch(actor,channel) VALUES($1,$2) RETURNING id,created_at',
        [who, kind],
      );
      await c.query(
        'INSERT INTO settlement_output_item(batch_id,settlement_id) SELECT $1,id FROM unnest($2::bigint[]) AS selected(id)',
        [batch.id, ids],
      );
      return { ...batch, count: ids.length };
    }
    case 'userDisplayName':
      return get(
        c,
        'UPDATE app_user SET display_name=$1 WHERE id=$2 AND active RETURNING id',
        [string(d.name, 'نام نمایشی', true, 80), id(d.recordId)],
        'کاربر فعال در این حجره پیدا نشد.',
      );
    case 'measurementUnit': {
      const name = string(d.name, 'نام واحد', true, 60)
        .replace(/\s+/gu, ' ')
        .replace(/[يى]/g, 'ی')
        .replace(/ك/g, 'ک');
      const result = await c.query(
        'INSERT INTO measurement_unit(name) VALUES($1) ON CONFLICT DO NOTHING RETURNING id',
        [name],
      );
      if (!result.rowCount) fail('این نام واحد قبلاً تعریف شده است.');
      return result.rows[0];
    }
    case 'party':
    case 'partyEdit': {
      const code = string(d.code, 'کد طرف‌حساب', false, 40).toUpperCase() || null;
      const kinds = ['buyer', 'owner', 'partner'] as const;
      const roles = d.businessRoles ?? [];
      if (
        !Array.isArray(roles) ||
        roles.length > 3 ||
        new Set(roles).size !== roles.length ||
        roles.some((x) => !kinds.includes(x))
      )
        fail('دسته‌بندی طرف‌حساب نامعتبر است.');
      const values = [
        string(d.name, 'نام طرف حساب', true),
        string(d.phone, 'تلفن', false, 32),
        code,
        string(d.city, 'شهر', false, 80),
        roles,
      ];
      const result =
        k === 'party'
          ? await c.query(
              'INSERT INTO party(name,phone,code,city,business_roles) VALUES($1,$2,$3,$4,$5) ON CONFLICT (upper(code)) WHERE code IS NOT NULL DO NOTHING RETURNING id',
              values,
            )
          : await c.query(
              'UPDATE party SET name=$1,phone=$2,code=$3,city=$4,business_roles=$5 WHERE id=$6 AND active AND NOT is_cash_customer RETURNING id',
              [...values, id(d.recordId)],
            );
      if (!result.rowCount)
        fail(k === 'party' ? 'کد طرف‌حساب تکراری است.' : 'طرف‌حساب فعال پیدا نشد.');
      return result.rows[0];
    }
    case 'product':
    case 'productEdit': {
      const unit = d.unit
        ? await get(
            c,
            'SELECT id FROM measurement_unit WHERE id=$1',
            [id(d.unit)],
            'واحد کالا پیدا نشد.',
          )
        : await get(c, "SELECT id FROM measurement_unit WHERE name='کیلوگرم'", []);
      const code = string(d.code, 'کد کالا', true, 50),
        name = string(d.name, 'نام کالا', true),
        desc = string(d.description, 'توضیحات کالا');
      if (k === 'productEdit')
        return get(
          c,
          'UPDATE product SET name=$1,unit_id=$2,description=$3 WHERE id=$4 AND active AND code=$5 RETURNING id',
          [name, unit.id, desc, id(d.recordId), code],
          'کالای فعال یا کد اصلی آن پیدا نشد.',
        );
      const result = await c.query(
        'INSERT INTO product(code,name,unit_id,description) VALUES($1,$2,$3,$4) ON CONFLICT(code) DO NOTHING RETURNING id',
        [code, name, unit.id, desc],
      );
      if (!result.rowCount) fail('کد کالا تکراری است.');
      return result.rows[0];
    }
    case 'chequebook': {
      const bank = await get(
        c,
        'SELECT id FROM bank_account WHERE id=$1 AND active FOR UPDATE',
        [id(d.account)],
        'حساب بانکی فعال پیدا نشد.',
      );
      const first = n(d.first, 'اولین شمارهٔ برگ', 1, 999999999999),
        last = n(d.last, 'آخرین شمارهٔ برگ', first, 999999999999);
      const code = string(d.code, 'کد دسته‌چک', true, 40).toUpperCase(),
        title = string(d.title, 'عنوان دسته‌چک', true, 80);
      if (
        (
          await c.query(
            'SELECT 1 FROM chequebook WHERE bank_account_id=$1 AND (code=$2 OR (leaf_first<=$4 AND leaf_last>=$3))',
            [bank.id, code, first, last],
          )
        ).rowCount
      )
        fail('کد یا بازهٔ شمارهٔ برگ با دسته‌چک همین حساب تداخل دارد.');
      return get(
        c,
        'INSERT INTO chequebook(bank_account_id,code,title,leaf_first,leaf_last) VALUES($1,$2,$3,$4,$5) RETURNING id',
        [bank.id, code, title, first, last],
      );
    }
    case 'warehouse':
      return get(c, 'INSERT INTO warehouse(name)VALUES($1)RETURNING id', [
        string(d.name, 'نام انبار', true),
      ]);
    case 'lot': {
      const p = id(d.product),
        o = id(d.owner),
        w = n(d.warehouse ?? 0),
        kind = choice(d.kind, ['owned', 'consignment', 'partnership']),
        g = n(d.grams, 'وزن خالص (گرم)', 1, 1e12),
        cost = kind === 'owned' ? n(d.cost, 'بهای خرید (ریال)', 1) : 0;
      if (kind !== 'owned' && (d.purchaseMode !== undefined || d.pricePerKg !== undefined))
        fail('روش خرید و نرخ فقط برای خرید قطعی مجاز است.');
      const cash =
        kind === 'owned' &&
        choice(d.purchaseMode ?? 'credit', ['cash', 'credit'], 'روش خرید') === 'cash';
      if (cash && !['admin', 'accountant'].includes(a.role))
        fail('پرداخت نقدی خرید فقط برای حسابدار یا مدیر مجاز است.');
      const rate = d.pricePerKg === undefined ? null : n(d.pricePerKg, 'نرخ خرید هر کیلو', 1, 1e12);
      if (rate !== null && prorate(g, rate, 1000) !== cost)
        fail('مبلغ خرید با وزن و نرخ واردشده برابر نیست.');
      const till = cash ? await shift(c, a) : null;
      if (till && (await cashExpected(c, till)) < cost)
        fail('موجودی صندوق برای خرید نقدی کافی نیست.');
      if (kind === 'owned') {
        await get(
          c,
          'SELECT id FROM party WHERE id=$1 AND active AND NOT is_cash_customer FOR SHARE',
          [o],
          'فروشندهٔ فعال را انتخاب کنید.',
        );
        await get(
          c,
          'SELECT id FROM product WHERE id=$1 AND active FOR SHARE',
          [p],
          'کالای فعال را انتخاب کنید.',
        );
      }
      const l = await get(
        c,
        'INSERT INTO lot(product_id,owner_id,warehouse_id,kind,initial_g,remaining_g,cost,lot_ref,note)VALUES($1,$2,$3,$4,$5,0,$6,$7,$8)RETURNING *',
        [p, o, w, kind, g, cost, string(d.lotRef), m],
      );
      if (rate !== null)
        await c.query('UPDATE lot SET purchase_unit_rate=$2 WHERE id=$1', [l.id, rate]);
      await stock(c, who, l, g, 'intake', Number(l.id));
      if (cost)
        await post(
          c,
          who,
          'purchase',
          Number(l.id),
          [row('inventory', cost), row('payable', -cost, o)],
          m,
        );
      if (till) {
        const paymentNote = 'پرداخت نقدی خرید بار ' + l.id;
        const paid = await get(
          c,
          `INSERT INTO payment(actor,party_id,shift_id,kind,method,amount,note,purchase_lot_id)
      VALUES($1,$2,$3,'pay','cash',$4,$5,$6) RETURNING id`,
          [who, o, till.id, cost, paymentNote, l.id],
        );
        await post(
          c,
          who,
          'payment',
          id(paid.id),
          [row('payable', cost, o), row('cash', -cost)],
          paymentNote,
        );
        return { id: l.id, payment_id: paid.id };
      }
      return { id: l.id };
    }
    case 'loss':
    case 'move': {
      const l = await one(c, 'lot', id(d.lot), true),
        g = n(
          d.grams ?? Number(l.remaining_g),
          k === 'loss' ? 'وزن افت' : 'وزن انتقال',
          1,
          Number(l.remaining_g),
        );
      if (k === 'loss') {
        const before = Number(l.remaining_g);
        await stock(c, who, l, -g, 'loss');
        if (l.kind === 'owned') {
          const v =
            prorate(Number(l.cost), before, Number(l.initial_g)) -
            prorate(Number(l.cost), before - g, Number(l.initial_g));
          await post(c, who, 'loss', Number(l.id), [row('loss', v), row('inventory', -v)], m);
        }
      } else {
        const w = n(d.warehouse);
        if (w === Number(l.warehouse_id) || !g) fail('انبار مقصد یا وزن نامعتبر است.');
        await one(c, 'warehouse', w);
        if (g === Number(l.remaining_g)) {
          await stock(c, who, l, -g, 'move_out');
          await c.query('UPDATE lot SET warehouse_id=$2 WHERE id=$1', [l.id, w]);
          await stock(c, who, l, g, 'move_in', undefined, w);
        } else {
          if (l.kind === 'owned')
            fail(
              'انتقال بخشی از بار ملکی باید پس از تعیین ردیف بهای تمام‌شده انجام شود. انتقال کل مانده مجاز است.',
            );
          const part = await get(
            c,
            'INSERT INTO lot(product_id,owner_id,warehouse_id,kind,initial_g,remaining_g,lot_ref,note,parent_lot_id)VALUES($1,$2,$3,$4,$5,0,$6,$7,$8)RETURNING *',
            [l.product_id, l.owner_id, w, l.kind, g, l.lot_ref, m, l.id],
          );
          await stock(c, who, l, -g, 'move_out', Number(part.id));
          await stock(c, who, part, g, 'move_in', Number(l.id));
          return { id: part.id };
        }
      }
      return { id: l.id };
    }
    case 'closeDay': {
      if (!m) fail('علت بستن روز کاری الزامی است.');
      if ((await c.query('SELECT 1 FROM shift_state WHERE closed_at IS NULL LIMIT 1')).rowCount)
        fail('ابتدا همهٔ شیفت‌های باز را ببندید.');
      return get(
        c,
        `INSERT INTO market_day(day,actor,reason)VALUES($1,$2,$3) ON CONFLICT(day) DO UPDATE
     SET actor=EXCLUDED.actor,reason=EXCLUDED.reason,closed_at=now(),reopened_at=NULL,reopened_by=NULL
     WHERE market_day.reopened_at IS NOT NULL RETURNING day`,
        [day.day, who, m],
        'روز کاری قبلاً بسته شده است.',
      );
    }
    case 'cashbox':
      return get(c, 'INSERT INTO cashbox(name)VALUES($1) RETURNING id', [
        string(d.name, 'نام صندوق', true),
      ]);
    case 'open':
      return get(
        c,
        'INSERT INTO shift_state(actor,opening,cashbox_id)VALUES($1,$2,$3)RETURNING id',
        [who, n(d.opening ?? 0, 'وجه آغاز شیفت'), n(d.cashbox ?? 0, 'صندوق')],
      );
    case 'cashTransfer': {
      const f = n(d.from, 'صندوق مبدأ'),
        t = n(d.to, 'صندوق مقصد'),
        v = n(d.amount, 'مبلغ انتقال', 1);
      if (f === t || !m) fail('مبدأ و مقصد باید متفاوت باشند و ثبت توضیح لازم است.');
      const { rows } = await c.query(
        'SELECT * FROM shift_state WHERE cashbox_id=ANY($1::bigint[]) AND closed_at IS NULL ORDER BY id FOR UPDATE',
        [[f, t]],
      );
      if (rows.length !== 2) fail('هر دو صندوق باید شیفت باز داشته باشند.');
      const source = rows.find((x) => Number(x.cashbox_id) === f),
        dest = rows.find((x) => Number(x.cashbox_id) === t);
      if ((await cashExpected(c, source)) < v) fail('ماندهٔ صندوق مبدأ کافی نیست.');
      const a = await get(
        c,
        'INSERT INTO cash_transfer(actor,from_shift,to_shift,amount,note)VALUES($1,$2,$3,$4,$5)RETURNING id',
        [who, source.id, dest.id, v, m],
      );
      await post(c, who, 'cash_transfer', Number(a.id), [row('cash', v), row('cash', -v)], m);
      return a;
    }
    case 'cashBankDeposit': {
      const v = n(d.amount, 'مبلغ واریز', 1),
        account = id(d.accountId);
      const ref = string(d.reference, 'شمارهٔ رسید بانکی', true, 64)
        .replace(/[۰-۹٠-٩]/g, (d) => String(d.charCodeAt(0) % 16))
        .toUpperCase();
      if (!/^[A-Z0-9][A-Z0-9./_-]{0,63}$/.test(ref)) fail('شمارهٔ رسید بانکی نامعتبر است.');
      const till = await shift(c, a);
      await bankDimension(c, account, true);
      if ((await cashExpected(c, till)) < v) fail('موجودی صندوق همین شیفت برای واریز کافی نیست.');
      const deposit = await get(
        c,
        `INSERT INTO cash_bank_deposit(shift_id,actor,account_id,receipt_ref,amount,note)
     VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(account_id,receipt_ref) WHERE correction_journal_id IS NULL DO NOTHING RETURNING id`,
        [till.id, who, account, ref, v, m],
        'این رسید قبلاً برای همین حساب بانکی ثبت شده است.',
      );
      const note = 'واریز از صندوق به بانک · رسید ' + ref + (m ? ' · ' + m : '');
      const journal_id = await post(
        c,
        who,
        'cash_bank_deposit',
        id(deposit.id),
        [row('bank', v, null, account), row('cash', -v)],
        note,
      );
      return { id: deposit.id, journal_id, note };
    }
    case 'close': {
      const s = await shift(c, a),
        expected = await cashExpected(c, s);
      return get(
        c,
        'UPDATE shift_state SET closed_at=now(),counted=$2,expected=$3 WHERE id=$1 RETURNING *',
        [s.id, n(d.counted, 'وجه شمارش‌شده'), expected],
      );
    }
    case 'sale':
      return recordSale(c, a, d, m, day.day);
    case 'consignmentBatch':
      return recordConsignmentBatch(c, a, d, day.day);
    case 'return': {
      const beforeLine = await get(
        c,
        `SELECT il.invoice_id,p.is_cash_customer FROM invoice_line il
      JOIN invoice i ON i.id=il.invoice_id JOIN party p ON p.id=i.buyer_id WHERE il.id=$1`,
        [id(d.line)],
      );
      // Keep the lock order consistent with sale: active till, invoice, and stock.
      const refundShift = beforeLine.is_cash_customer ? await shift(c, a) : null;
      await one(c, 'invoice', Number(beforeLine.invoice_id), true);
      const l = await get(
        c,
        'SELECT l.*,i.buyer_id FROM invoice_line l JOIN invoice i ON i.id=l.invoice_id WHERE l.id=$1 FOR UPDATE OF l',
        [id(d.line)],
      );
      const previous = (
        await c.query(
          'SELECT s.id,s.rate_bp,s.gross,sl.amount,sl.settled_at_g FROM settlement_line sl JOIN settlement s ON s.id=sl.settlement_id WHERE sl.line_id=$1',
          [l.id],
        )
      ).rows[0];
      const g = n(d.grams, 'وزن برگشتی', 1, Number(l.grams) - Number(l.returned_g));
      const aNext = prorate(Number(l.amount), Number(l.returned_g) + g, Number(l.grams)),
        refund = aNext - Number(l.returned_amount);
      const cNext = prorate(Number(l.cost_basis), Number(l.returned_g) + g, Number(l.grams)),
        basis = cNext - Number(l.returned_cost);
      const assignment = await activeInvoiceTransfer(c, id(l.invoice_id));
      if (assignment.transferred > 0n && BigInt(refund) > assignment.due)
        fail('ابتدا حوالهٔ فعال این فاکتور را بررسی و در صورت اشتباه با سند اصلاحی برگردانید.');
      if (refundShift && (await cashExpected(c, refundShift)) < refund)
        fail('موجودی صندوق برای بازپرداخت نقدی کافی نیست.');
      const lot = await one(c, 'lot', Number(l.lot_id), true);
      await stock(c, who, lot, g, 'return', Number(l.id));
      await c.query(
        'UPDATE invoice_line SET returned_g=returned_g+$2,returned_amount=$3,returned_cost=$4 WHERE id=$1',
        [l.id, g, aNext, cNext],
      );
      const buyer = Number(l.buyer_id),
        entries = [refundShift ? row('cash', -refund) : row('receivable', -refund, buyer)];
      if (lot.kind === 'owned')
        entries.push(row('sales', refund), row('inventory', basis), row('cogs', -basis));
      else entries.push(row('payable', refund, Number(lot.owner_id)));
      let commission = 0;
      if (previous) {
        await one(c, 'settlement', Number(previous.id), true);
        const already = (
          await get(
            c,
            'SELECT coalesce(sum(gross),0) AS v FROM adjustment WHERE settlement_id=$1',
            [previous.id],
          )
        ).v;
        const before = Number(previous.gross) - Number(already);
        commission =
          prorate(before, Number(previous.rate_bp), 10000) -
          prorate(before - refund, Number(previous.rate_bp), 10000);
        entries.push(
          row('commission', commission),
          row('payable', -commission, Number(lot.owner_id)),
        );
      }
      const v = await get(
        c,
        'INSERT INTO adjustment(return_line_id,actor,settlement_id,grams,gross,commission,refund_shift_id)VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [l.id, who, previous?.id ?? null, g, refund, commission, refundShift?.id ?? null],
      );
      await post(c, who, 'return', Number(v.id), entries, m);
      return { id: v.id, refund, commission };
    }
    case 'settle': {
      if (typeof d.previewKey !== 'string' || !d.previewKey)
        fail('ابتدا پیش‌نمایش صافی را بگیرید.');
      const { owner, lot, manifest, rate, charge, gross, commission, net, rows, previewKey, rule } =
        await prepareSettlementForOwner(c, d, true);
      if (d.previewKey !== previewKey)
        fail('ردیف، کارمزد یا مبلغ صافی تغییر کرده است. پیش‌نمایش را دوباره بگیرید.');
      const v = await get(
        c,
        'INSERT INTO settlement(owner_id,gross,commission,charge,net,rate_bp,note,actor,commission_rule_id,consignment_lot_id,consignment_manifest_id)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',
        [owner, gross, commission, charge, net, rate, m, who, rule?.id ?? null, lot, manifest],
      );
      for (const l of rows)
        await c.query(
          'INSERT INTO settlement_line(settlement_id,line_id,amount,settled_at_g) VALUES($1,$2,$3,$4)',
          [v.id, l.id, l.amount, l.returned_g],
        );
      await post(
        c,
        who,
        'settlement',
        Number(v.id),
        [
          row('payable', commission + charge, owner),
          row('commission', -commission),
          row('cost_recovery', -charge),
        ],
        m,
      );
      return v;
    }
    case 'payment': {
      const party = id(d.party),
        amount = n(d.amount, 'مبلغ', 1),
        kind = choice(d.kind, ['receive', 'pay']),
        method = choice(d.method, ['cash', 'bank']);
      if (a.role === 'seller' && (kind !== 'receive' || method !== 'cash'))
        fail('این عملیات فقط برای حسابدار است.');
      await get(
        c,
        'SELECT id FROM party WHERE id=$1 AND NOT is_cash_customer',
        [party],
        'برای فروش نقدی کامل دریافت جدا ثبت نمی‌شود.',
      );
      const bankAccount = await bankDimension(c, d.bankAccount, method === 'bank');
      const s = method === 'cash' ? await shift(c, a) : null;
      const invoice = d.invoice ? id(d.invoice) : null;
      if (invoice) {
        if (kind !== 'receive') fail('تخصیص به فاکتور فقط برای دریافت از خریدار مجاز است.');
        const inv = await one(c, 'invoice', invoice, true);
        if (Number(inv.buyer_id) !== party || (a.role === 'seller' && Number(inv.actor) !== a.id))
          fail('فاکتور برای این خریدار یا کاربر مجاز نیست.');
        if (BigInt(amount) > (await activeInvoiceTransfer(c, invoice)).due)
          fail('وجه از ماندهٔ باز فاکتور بیشتر است.');
      }
      const v = await get(
        c,
        'INSERT INTO payment(actor,party_id,shift_id,kind,method,amount,note,invoice_id)VALUES($1,$2,$3,$4,$5,$6,$7,$8)RETURNING id',
        [who, party, s?.id ?? null, kind, method, amount, m, invoice],
      );
      const entries =
        kind === 'receive'
          ? [row(method, amount, null, bankAccount), row('receivable', -amount, party)]
          : [row('payable', amount, party), row(method, -amount, null, bankAccount)];
      await post(c, who, 'payment', Number(v.id), entries, m);
      return v;
    }
    case 'cheque': {
      const p = id(d.party),
        v = n(d.amount, 'مبلغ چک', 1),
        date = string(d.due, 'تاریخ میلادی', true, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) fail('تاریخ سررسید نامعتبر است.');
      const direction = choice(d.direction ?? 'in', ['in', 'out']),
        state = direction === 'in' ? 'received' : 'issued';
      let bookId: number | null = null,
        leaf: number | null = null;
      let bank: string;
      if (d.book || d.leaf) {
        if (direction !== 'out' || !d.book || !d.leaf)
          fail('دسته‌چک و شمارهٔ برگ، هر دو فقط برای چک پرداختی‌اند.');
        bookId = id(d.book);
        const book = await get(
          c,
          'SELECT b.*,a.bank_name,a.label FROM chequebook b JOIN bank_account a ON a.id=b.bank_account_id WHERE b.id=$1 AND a.active FOR UPDATE OF b',
          [bookId],
          'دسته‌چک یک حساب فعال را انتخاب کنید.',
        );
        leaf = n(d.leaf, 'شمارهٔ برگ', Number(book.leaf_first), Number(book.leaf_last));
        if (
          (
            await c.query('SELECT 1 FROM cheque WHERE chequebook_id=$1 AND book_leaf=$2', [
              bookId,
              leaf,
            ])
          ).rowCount
        )
          fail('این برگ دسته‌چک قبلاً صادر شده است.');
        bank = book.bank_name || book.label;
      } else bank = string(d.bankName, 'نام بانک', direction === 'out', 100);
      const q = await get(
        c,
        'INSERT INTO cheque(party_id,ref,amount,due,state,direction,bank_name,chequebook_id,book_leaf)VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)RETURNING id',
        [p, string(d.ref, 'شناسه چک', true, 64), v, date, state, direction, bank, bookId, leaf],
      );
      await c.query('INSERT INTO cheque_event(cheque_id,actor,state)VALUES($1,$2,$3)', [
        q.id,
        who,
        state,
      ]);
      const e =
        direction === 'in'
          ? [row('cheque', v), row('receivable', -v, p)]
          : [row('payable', v, p), row('issued_cheque', -v, p)];
      await post(
        c,
        who,
        direction === 'in' ? 'cheque_received' : 'cheque_issued',
        Number(q.id),
        e,
        m,
      );
      return q;
    }
    case 'chequeEvent': {
      const q = await one(c, 'cheque', id(d.cheque), true),
        next = choice(d.state, ['collection', 'cleared', 'returned', 'endorsed', 'paid']),
        p = Number(q.party_id),
        v = Number(q.amount),
        e: Entry[] = [];
      let receiver: null | number = null;
      if (q.direction === 'out' && q.state === 'issued' && next === 'paid')
        e.push(row('issued_cheque', v, p), row('bank', -v));
      else if (q.direction === 'out' && q.state === 'issued' && next === 'returned')
        e.push(row('issued_cheque', v, p), row('payable', -v, p));
      else if (next === 'collection' && q.state === 'received')
        e.push(row('cheque_collection', v), row('cheque', -v));
      else if (next === 'cleared' && q.state === 'collection')
        e.push(row('bank', v), row('cheque_collection', -v));
      else if (next === 'returned' && ['received', 'collection'].includes(q.state))
        e.push(
          row('receivable', v, p),
          row(q.state === 'received' ? 'cheque' : 'cheque_collection', -v),
        );
      else if (next === 'endorsed' && q.state === 'received') {
        receiver = id(d.recipient);
        e.push(row('payable', v, receiver), row('cheque', -v));
      } else fail('این تغییر وضعیت برای این چک مجاز نیست.');
      let picked = d.bankAccount;
      if (next === 'paid' && q.opening_bank_account_id != null) {
        if (picked != null && picked !== '' && id(picked) !== id(q.opening_bank_account_id))
          fail('چک اول دوره باید از حساب بانکی ثبت‌شدهٔ خودش پاس شود.');
        picked = q.opening_bank_account_id;
      }
      if (next === 'paid' && q.chequebook_id !== null) {
        const book = await get(c, 'SELECT bank_account_id FROM chequebook WHERE id=$1', [
          q.chequebook_id,
        ]);
        if (picked != null && picked !== '' && id(picked) !== id(book.bank_account_id))
          fail('چک باید از حساب همان دسته‌چک پاس شود.');
        picked = book.bank_account_id;
      }
      const bankAccount = await bankDimension(
        c,
        picked,
        e.some((x) => x.account === 'bank'),
      );
      for (const entry of e)
        if (entry.account === 'bank' && bankAccount !== null) entry.bankAccount = bankAccount;
      const ev = await get(
        c,
        'INSERT INTO cheque_event(cheque_id,actor,state,recipient_id)VALUES($1,$2,$3,$4)RETURNING id',
        [q.id, who, next, receiver],
      );
      await c.query('UPDATE cheque SET state=$2 WHERE id=$1', [q.id, next]);
      await post(c, who, 'cheque_event', Number(ev.id), e, m);
      return ev;
    }
    case 'send': {
      if (d.purchaseLines !== undefined) {
        if (!['admin', 'accountant'].includes(a.role))
          fail('خرید مستقیم باربارکن فقط برای حسابدار یا مدیر مجاز است.');
        if (
          d.kind !== 'consignment' ||
          d.group !== undefined ||
          d.lines !== undefined ||
          d.lot !== undefined ||
          d.grams !== undefined
        )
          fail('خرید مستقیم فقط برای ارسال تازهٔ حق‌العملی و جدا از بار موجود است.');
        const raw = d.purchaseLines;
        if (!Array.isArray(raw) || !raw.length || raw.length > 30)
          fail('بین یک تا ۳۰ قلم خرید وارد کنید.');
        const partner = id(d.partner),
          warehouse = n(d.warehouse, 'انبار'),
          plate = string(d.vehiclePlate, 'پلاک', false, 40);
        const lines = raw.map((x) => {
          if (!x || typeof x !== 'object' || Array.isArray(x)) fail('قلم خرید نامعتبر است.');
          const grams = n(x.grams, 'وزن خرید', 1, 1e12),
            price = n(x.price, 'نرخ خرید هر کیلو', 1, 1e12);
          return {
            grams,
            cost: n(prorate(grams, price, 1000), 'مبلغ خرید', 1),
            seller: id(x.seller),
            product: id(x.product),
            mode: choice(x.mode, ['cash', 'credit']),
          };
        });
        total(lines.map((x) => x.cost));
        const cash = total(lines.filter((x) => x.mode === 'cash').map((x) => x.cost));
        const till = cash ? await shift(c, a) : null;
        if (till && (await cashExpected(c, till)) < cash)
          fail('موجودی صندوق برای خریدهای نقدی کافی نیست.');
        for (const who of [...new Set([partner, ...lines.map((x) => x.seller)])].sort(
          (a, b) => a - b,
        ))
          await get(
            c,
            'SELECT id FROM party WHERE id=$1 AND active AND NOT is_cash_customer FOR SHARE',
            [who],
            'فروشنده یا بارکن فعال پیدا نشد.',
          );
        for (const product of [...new Set(lines.map((x) => x.product))].sort((a, b) => a - b))
          await get(
            c,
            'SELECT id FROM product WHERE id=$1 AND active FOR SHARE',
            [product],
            'کالای فعال پیدا نشد.',
          );
        await one(c, 'warehouse', warehouse);
        let group: number | null = null;
        const shipment_ids = [];
        for (const line of lines) {
          const lot = await get(
            c,
            `INSERT INTO lot(product_id,owner_id,warehouse_id,kind,initial_g,remaining_g,cost,note)
       VALUES($1,$2,$3,'owned',$4,0,$5,$6) RETURNING *`,
            [line.product, line.seller, warehouse, line.grams, line.cost, m],
          );
          await stock(c, who, lot, line.grams, 'intake', id(lot.id));
          await post(
            c,
            who,
            'purchase',
            id(lot.id),
            [row('inventory', line.cost), row('payable', -line.cost, line.seller)],
            m,
          );
          if (till && line.mode === 'cash') {
            const paid = await get(
              c,
              `INSERT INTO payment(actor,party_id,shift_id,kind,method,amount,note)
        VALUES($1,$2,$3,'pay','cash',$4,$5) RETURNING id`,
              [who, line.seller, till.id, line.cost, m],
            );
            await post(
              c,
              who,
              'payment',
              id(paid.id),
              [row('payable', line.cost, line.seller), row('cash', -line.cost)],
              m,
            );
          }
          const sent = await get(
            c,
            `INSERT INTO shipment(lot_id,partner_id,grams,kind,group_root_id,vehicle_plate,send_note,direct_purchase)
       VALUES($1,$2,$3,'consignment',$4,$5,$6,true) RETURNING id`,
            [lot.id, partner, line.grams, group, plate, m],
          );
          // Local stock becomes zero, while its cost stays in inventory until the agent reports a sale/loss.
          await stock(
            c,
            who,
            { ...lot, remaining_g: line.grams },
            -line.grams,
            'consignment_out',
            id(sent.id),
          );
          shipment_ids.push(sent.id);
          group ??= id(sent.id);
        }
        return { id: group, shipment_ids };
      }

      const legacy = d.lines === undefined && d.group === undefined;
      const raw = legacy ? [{ lot: d.lot, grams: d.grams }] : d.lines;
      if (!Array.isArray(raw) || !raw.length || raw.length > 30)
        fail('بین یک تا ۳۰ قلم برای ارسال وارد کنید.');
      const lines = raw.map((x) => {
        if (!x || typeof x !== 'object' || Array.isArray(x)) fail('قلم ارسال نامعتبر است.');
        return { lot: id(x.lot), grams: n(x.grams, 'وزن ارسال', 1, 1e12) };
      });
      if (new Set(lines.map((x) => x.lot)).size !== lines.length)
        fail('هر بار مبدأ را فقط یک بار در این فرم انتخاب کنید.');
      total(lines.map((x) => x.grams));
      const append = d.group !== undefined;
      let group = append ? id(d.group) : null;
      let partner: number,
        kind: 'consignment' | 'partnership',
        owner: number | null = null,
        plate: string;
      if (group !== null) {
        const root = await one(c, 'shipment', group, true);
        if (root.direct_purchase) fail('به ارسال خرید مستقیم، قلم بار موجود اضافه نمی‌شود.');
        if (root.group_root_id !== null) fail('شمارهٔ اصلی ارسال را انتخاب کنید.');
        if (d.partner !== undefined || d.kind !== undefined || d.vehiclePlate !== undefined)
          fail('گیرنده، نوع و پلاک ارسال قبلی قابل تغییر نیست.');
        await get(
          c,
          "SELECT id FROM shipment WHERE (id=$1 OR group_root_id=$1) AND state='open' LIMIT 1",
          [group],
          'این ارسال بسته است.',
        );
        partner = id(root.partner_id);
        kind = choice(root.kind, ['consignment', 'partnership']);
        plate = root.vehicle_plate;
        owner = id((await one(c, 'lot', id(root.lot_id))).owner_id);
      } else {
        partner = id(d.partner);
        kind = choice(d.kind, ['consignment', 'partnership']);
        plate = string(d.vehiclePlate, 'پلاک', false, 40);
      }
      await get(
        c,
        'SELECT id FROM party WHERE id=$1 AND active FOR SHARE',
        [partner],
        'گیرندهٔ فعال پیدا نشد.',
      );
      const lots = new Map<number, any>();
      for (const lotId of lines.map((x) => x.lot).sort((a, b) => a - b))
        lots.set(lotId, await one(c, 'lot', lotId, true));
      for (const [i, line] of lines.entries()) {
        const lot = lots.get(line.lot);
        owner ??= id(lot.owner_id);
        if (lot.kind === 'owned' || (!legacy && (lot.kind !== kind || id(lot.owner_id) !== owner)))
          fail('قلم ' + (i + 1) + ': همهٔ اقلام باید غیرملکی، هم‌نوع و از یک صاحب‌بار باشند.');
        if (line.grams > Number(lot.remaining_g))
          fail('قلم ' + (i + 1) + ': وزن بیشتر از موجودی بار است.');
      }
      const ids = [];
      for (const line of lines) {
        const sent = await get(
          c,
          `INSERT INTO shipment(lot_id,partner_id,grams,kind,group_root_id,vehicle_plate,send_note)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [line.lot, partner, line.grams, kind, group, plate, m],
        );
        await stock(c, who, lots.get(line.lot), -line.grams, 'consignment_out', id(sent.id));
        ids.push(sent.id);
        group ??= id(sent.id);
      }
      return legacy ? { id: ids[0] } : { id: group, shipment_ids: ids };
    }
    case 'sentResult': {
      const shipmentId = id(d.shipment);
      // Appending to an open group and closing its last row take the same root lock.
      const group = await get(
        c,
        'SELECT COALESCE(group_root_id,id) root FROM shipment WHERE id=$1',
        [shipmentId],
      );
      const root = await one(c, 'shipment', id(group.root), true);
      const s = id(root.id) === shipmentId ? root : await one(c, 'shipment', shipmentId, true);
      if (s.state !== 'open') fail('نتیجهٔ این ارسال قبلاً کامل شده است.');
      const before =
        n(s.grams, 'وزن ارسال', 1) - total([n(s.sold_g), n(s.returned_g), n(s.loss_g)]);
      const progressive = d.expectedRemainingGrams !== undefined;
      if (progressive && n(d.expectedRemainingGrams, 'ماندهٔ مورد انتظار') !== before)
        fail('ماندهٔ ارسال عوض شده است. فرم را دوباره باز کنید.');
      const sold = n(d.sold, 'فروش وزنی', 0, before),
        returned = n(d.returned, 'برگشت وزنی', 0, before),
        lost = n(d.loss ?? 0, 'وزن افت', 0, before),
        gross = n(d.proceeds, 'فروش اعلامی'),
        fee = n(d.fee ?? 0, 'کسورات', 0, gross);
      const accounted = total([sold, returned, lost]);
      if (!accounted || accounted > before)
        fail('جمع فروش، برگشت و افت باید بیشتر از صفر و حداکثر به اندازهٔ ماندهٔ ارسال باشد.');
      if (!progressive && (accounted !== before || lost))
        fail('ثبت یک‌مرحله‌ای باید کل مانده را با فروش یا برگشت پوشش دهد.');
      if ((sold === 0) !== (gross === 0))
        fail('وزن فروش و مبلغ آن باید هر دو مثبت یا هر دو صفر باشند.');
      if (lost && !m) fail('برای ثبت افت، دلیل آن را در توضیحات بنویسید.');
      const left = before - accounted,
        state = left ? 'open' : 'closed';
      // Guard exact cumulative amounts before writing the immutable report and its effects.
      total([n(s.proceeds), gross]);
      total([n(s.fee), fee]);
      const lot = await one(c, 'lot', id(s.lot_id), true);
      let soldCost: number | null = null,
        lossCost: number | null = null,
        returnedCost: number | null = null,
        backLot: any = null;
      if (s.direct_purchase) {
        const cost = n(lot.cost, 'بهای خرید', 1),
          all = n(s.grams, 'وزن ارسال', 1);
        if (lot.kind !== 'owned' || Number(lot.initial_g) !== all)
          fail('بهای بار خرید مستقیم قابل تطبیق نیست.');
        // Allocate cumulatively in the recorded order: sale, loss, return within each report.
        const value = (g: number) => prorate(cost, g, all);
        const x = all - before,
          y = x + sold,
          z = y + lost;
        soldCost = value(y) - value(x);
        lossCost = value(z) - value(y);
        returnedCost = value(z + returned) - value(z);
        if (returned)
          backLot = await get(
            c,
            `INSERT INTO lot(product_id,owner_id,warehouse_id,kind,initial_g,remaining_g,cost,lot_ref,note,parent_lot_id)
      VALUES($1,$2,$3,'owned',$4,0,$5,$6,$7,$8) RETURNING *`,
            [
              lot.product_id,
              lot.owner_id,
              lot.warehouse_id,
              returned,
              returnedCost,
              lot.lot_ref,
              m,
              lot.id,
            ],
          );
      }
      const event = await get(
        c,
        `INSERT INTO shipment_result
      (shipment_id,actor,sold_g,returned_g,loss_g,proceeds,fee,before_g,remaining_g,note,work_day,sold_cost,loss_cost,returned_cost,returned_lot_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [
          s.id,
          who,
          sold,
          returned,
          lost,
          gross,
          fee,
          before,
          left,
          m,
          day.day,
          soldCost,
          lossCost,
          returnedCost,
          backLot?.id ?? null,
        ],
      );
      await stock(c, who, backLot ?? lot, returned, 'consignment_report_back', id(event.id));
      await c.query(
        `UPDATE shipment SET sold_g=sold_g+$2,returned_g=returned_g+$3,
       loss_g=loss_g+$4,proceeds=proceeds+$5,fee=fee+$6,state=$7 WHERE id=$1`,
        [s.id, sold, returned, lost, gross, fee, state],
      );
      const net = gross - fee;
      const entries = s.direct_purchase
        ? [
            row('receivable', net, id(s.partner_id)),
            row('sales', -gross),
            row('expense', fee),
            row('cogs', soldCost!),
            row('loss', lossCost!),
            row('inventory', -(soldCost! + lossCost!)),
          ]
        : [row('receivable', net, id(s.partner_id)), row('payable', -net, id(lot.owner_id))];
      await post(c, who, 'shipment_result', id(event.id), entries, m);
      return { id: s.id, report_id: event.id, remaining_g: String(left), state };
    }
    case 'manual': {
      if (d.opening === true) fail('افتتاحیهٔ اولیه را از فرم سند افتتاحیه ثبت کنید.');
      if (!m) fail('شرح سند لازم است.');
      if (!Array.isArray(d.entries) || d.entries.length < 2 || d.entries.length > 50)
        fail('بین ۲ تا ۵۰ ردیف لازم است.');
      const e: Entry[] = [];
      for (const x of d.entries) {
        const account = choice(x.account, accounts, 'حساب'),
          party = x.party ? id(x.party) : null,
          amount = n(x.amount, 'مبلغ', 1);
        if (['receivable', 'payable'].includes(account) && !party)
          fail('برای حساب اشخاص، طرف حساب الزامی است.');
        e.push(
          row(
            account,
            choice(x.side, ['debit', 'credit']) === 'debit' ? amount : -amount,
            party,
            await bankDimension(c, x.bankAccount, account === 'bank'),
          ),
        );
      }
      const seq = await get(c, "SELECT nextval(pg_get_serial_sequence('journal','id')) as id", []);
      await post(c, who, 'manual', Number(seq.id), e, m);
      return seq;
    }
    default:
      return fail('عملیات ناشناخته است.');
  }
}
