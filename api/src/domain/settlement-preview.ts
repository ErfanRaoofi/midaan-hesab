import type { PoolClient } from 'pg';
import { fail, get, id, n, prorate, total } from '../shared/core.js';

type Candidate = {
  id: string;
  invoice_id: string;
  lot_id: string;
  product: string;
  buyer: string;
  grams: string;
  returned_g: string;
  net_g: string;
  returned_amount: string;
  amount: string;
};
const candidates = `SELECT il.id::text,il.invoice_id::text,il.lot_id::text,
 COALESCE(NULLIF(il.product_label,''),p.name) AS product,COALESCE(NULLIF(i.buyer_label,''),b.name) AS buyer,
 il.grams::text,il.returned_g::text,(il.grams-il.returned_g)::text AS net_g,
 il.returned_amount::text,(il.amount-il.returned_amount)::text AS amount
 FROM invoice_line il JOIN lot l ON l.id=il.lot_id JOIN product p ON p.id=l.product_id
 JOIN invoice i ON i.id=il.invoice_id JOIN party b ON b.id=i.buyer_id
 WHERE l.owner_id=$1 AND l.kind IN('consignment','partnership') AND il.amount>il.returned_amount
 AND ($2::bigint[] IS NULL OR il.id=ANY($2::bigint[]))
 AND ($3::bigint IS NULL OR l.id=$3)
 AND ($4::bigint IS NULL OR EXISTS(SELECT 1 FROM consignment_manifest_lot cl WHERE cl.manifest_id=$4 AND cl.lot_id=l.id))
 AND NOT EXISTS(SELECT 1 FROM settlement_line sl WHERE sl.line_id=il.id)
 ORDER BY il.id LIMIT 501`;
const stale = 'ردیف یا مبلغ صافی تغییر کرده است. پیش‌نمایش را دوباره بگیرید.';

function pickedIds(raw: unknown) {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 500)
    fail('بین یک تا ۵۰۰ ردیف صافی را انتخاب کنید.');
  return [...new Set(raw.map(id))].sort((a, b) => a - b);
}
function rowSnapshot(rows: Candidate[]) {
  return rows.map((r) => [
    r.id,
    r.invoice_id,
    r.lot_id,
    r.grams,
    r.returned_g,
    r.returned_amount,
    r.amount,
  ]);
}
async function previewDigest(payload: unknown) {
  const data = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(JSON.stringify(payload)),
  );
  return Array.from(new Uint8Array(data), (b) => b.toString(16).padStart(2, '0')).join('');
}

// The final path must remain in the existing write transaction. The per-owner
// lock serializes settlements; sorted invoice-line locks coordinate with returns.
export async function prepareSettlement(c: PoolClient, body: unknown, locking = false) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('اطلاعات صافی نامعتبر است.');
  const b = body as Record<string, unknown>;
  const owner = id(b.owner),
    rate = n(b.rateBp, 'درصد (صدم درصد)', 0, 10000),
    charge = n(b.charge ?? 0, 'کسورات');
  const selected = pickedIds(b.lineIds);
  await get(
    c,
    'SELECT id FROM party WHERE id=$1' + (locking ? ' FOR NO KEY UPDATE' : ''),
    [owner],
    'صاحب‌بار پیدا نشد.',
  );
  const lot = b.lot === undefined || b.lot === null ? null : id(b.lot);
  if (lot !== null)
    await get(
      c,
      "SELECT id FROM lot WHERE id=$1 AND owner_id=$2 AND kind='consignment'",
      [lot, owner],
      'این بار حق‌العمل‌کاری برای صاحب‌بار انتخاب‌شده نیست.',
    );
  const manifest = b.manifest === undefined || b.manifest === null ? null : id(b.manifest);
  if (lot !== null && manifest !== null) fail('صافی را برای یک بار یا یک پرونده بگیرید.');
  if (manifest !== null)
    await get(
      c,
      'SELECT id FROM intake_manifest WHERE id=$1 AND owner_id=$2',
      [manifest, owner],
      'این پرونده برای صاحب‌بار انتخاب‌شده نیست.',
    );
  const values = [owner, selected, lot, manifest];
  const found = (
    await c.query<Candidate>(candidates + (locking ? ' FOR UPDATE OF il' : ''), values)
  ).rows;
  const hasMore = found.length > 500,
    rows = found.slice(0, 500);
  if (selected && rows.length !== selected.length) fail(stale);
  if (!rows.length) fail('برای این صاحب‌بار فروش صافی‌نشده وجود ندارد.');
  const frozen = rowSnapshot(rows);
  if (locking) {
    const fresh = (await c.query<Candidate>(candidates, values)).rows;
    if (JSON.stringify(rowSnapshot(fresh.slice(0, 500))) !== JSON.stringify(frozen)) fail(stale);
  }
  const gross = total(rows.map((r) => n(r.amount, 'مبلغ ردیف صافی', 1)));
  const commission = prorate(gross, rate, 10000),
    net = gross - commission - charge;
  if (net < 0) fail('کسورات از فروش بیشتر است.');
  const previewKey = await previewDigest([
    'settlement/v3',
    owner,
    lot,
    manifest,
    rate,
    charge,
    frozen,
  ]);
  return { owner, lot, manifest, rate, charge, gross, commission, net, rows, previewKey, hasMore };
}

export const settlementDetailQuery = `SELECT s.id::text,s.owner_id::text,p.name AS owner,s.gross::text,s.commission::text,
 s.charge::text,s.net::text,s.rate_bp,s.consignment_lot_id,s.consignment_manifest_id,s.note,s.created_at,r.label AS rule_label
 FROM settlement s JOIN party p ON p.id=s.owner_id LEFT JOIN commission_rule r ON r.id=s.commission_rule_id WHERE s.id=$1`;

// For historical output, read the weight returned at settlement time and the
// captured settlement amount exclusively. Legacy rows may not carry weight evidence.
export const settlementDetailLinesQuery = `SELECT sl.line_id::text,il.invoice_id::text,il.lot_id::text,
 COALESCE(NULLIF(il.product_label,''),p.name) AS product,COALESCE(NULLIF(i.buyer_label,''),b.name) AS buyer,il.grams::text,sl.settled_at_g::text,
 (il.grams-sl.settled_at_g)::text AS net_g,sl.amount::text
 FROM settlement_line sl JOIN invoice_line il ON il.id=sl.line_id
 JOIN lot l ON l.id=il.lot_id JOIN product p ON p.id=l.product_id
 JOIN invoice i ON i.id=il.invoice_id JOIN party b ON b.id=i.buyer_id WHERE sl.settlement_id=$1 ORDER BY sl.line_id`;
export const settlementLinesQuery = settlementDetailLinesQuery;
