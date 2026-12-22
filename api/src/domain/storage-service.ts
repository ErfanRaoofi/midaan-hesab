import type { PoolClient } from 'pg';
import { fail, get, id, n, post, row, string } from '../shared/core.js';

const storageProjection = `SELECT s.id,s.ref,s.lot_id,s.lot_ref,s.owner_id,s.warehouse_id,s.product_id,
 s.owner_label AS owner,s.warehouse_label AS warehouse,s.product_label AS product,
 s.starts_on::text,s.ends_on::text,s.days,s.rate,s.total,s.note,s.work_day::text,s.created_at
 FROM storage_service_bill s`;
export const storageServiceDataset = {
  sql: storageProjection + ' ORDER BY s.id DESC LIMIT 500',
  roles: ['accountant'],
};
export const storageServiceDetailQuery = storageProjection + ' WHERE s.id=$1';

type StorageServiceInput = {
  ref?: unknown;
  lot?: unknown;
  warehouse?: unknown;
  starts?: unknown;
  ends?: unknown;
  rate?: unknown;
  note?: unknown;
};
const digitSets = ['۰۱۲۳۴۵۶۷۸۹', '٠١٢٣٤٥٦٧٨٩'];
function normalizedRef(raw: unknown) {
  const ref = string(raw, 'شمارهٔ قبض خدمت', true, 64);
  const key = ref
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[۰-۹٠-٩]/g, (char) =>
      String(digitSets[char.charCodeAt(0) >= 0x6f0 ? 0 : 1].indexOf(char)),
    )
    .replace(/[\u200c\u200d\u200e\u200f]/g, '')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .trim()
    .replace(/\s+/gu, ' ');
  return { ref, key: string(key, 'شمارهٔ قبض خدمت', true, 64) };
}
function day(raw: unknown, label: string) {
  const value = string(raw, label, true, 10);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) fail(label + ' نامعتبر است.');
  const dt = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== value)
    fail(label + ' نامعتبر است.');
  return { iso: value, time: dt.valueOf() };
}

/** Issue a manually confirmed storage fee, using the caller's authorized tenant write transaction. */
export async function executeStorageService(
  c: PoolClient,
  actorId: number,
  body: StorageServiceInput,
) {
  const { ref, key } = normalizedRef(body.ref);
  const lotId = id(body.lot);
  const warehouse = n(body.warehouse, 'انبار');
  const from = day(body.starts, 'تاریخ شروع خدمت'),
    to = day(body.ends, 'تاریخ پایان خدمت');
  const days = (to.time - from.time) / 86_400_000 + 1;
  if (days < 1 || days > 366) fail('بازهٔ خدمت باید بین یک تا ۳۶۶ روز باشد.');
  const rate = n(body.rate, 'نرخ روزانه (ریال)', 1);
  const total = n((BigInt(rate) * BigInt(days)).toString(), 'مبلغ قبض خدمت', 1);
  const note = string(body.note, 'شرح قبض خدمت', true);
  // Serialize with storage billing and with transfers of this lot.
  const lot = await get(
    c,
    `SELECT l.id,l.lot_ref,l.owner_id,l.warehouse_id,l.product_id,
   o.name AS owner_label,w.name AS warehouse_label,p.name AS product_label,
   (GREATEST(l.created_at,COALESCE((SELECT max(m.created_at) FROM stock_move m
     WHERE m.lot_id=l.id AND m.warehouse_id=l.warehouse_id AND m.reason='move_in'),l.created_at))
        AT TIME ZONE 'Asia/Tehran')::date::text AS custody_start,
   (now() AT TIME ZONE 'Asia/Tehran')::date::text AS today
   FROM lot l JOIN party o ON o.id=l.owner_id JOIN warehouse w ON w.id=l.warehouse_id
   JOIN product p ON p.id=l.product_id WHERE l.id=$1 FOR UPDATE OF l`,
    [lotId],
    'بار برای قبض خدمت پیدا نشد.',
  );
  if (Number(lot.warehouse_id) !== warehouse) fail('بار اکنون در انبار انتخاب‌شده نیست.');
  if (from.iso < lot.custody_start) fail('تاریخ شروع خدمت پیش از تحویل این بار به انبار فعلی است.');
  if (to.iso > lot.today) fail('تاریخ پایان خدمت نمی‌تواند بعد از روز کاری جاری باشد.');
  const overlap = await c.query(
    'SELECT 1 FROM storage_service_bill WHERE lot_id=$1 AND starts_on<=$3::date AND ends_on>=$2::date LIMIT 1',
    [lotId, from.iso, to.iso],
  );
  if (overlap.rowCount) fail('برای این بار، قبلاً در بخشی از این بازه قبض خدمت ثبت شده است.');
  const bill = await get(
    c,
    `INSERT INTO storage_service_bill
  (ref,ref_key,lot_id,owner_id,warehouse_id,product_id,lot_ref,owner_label,warehouse_label,product_label,actor,starts_on,ends_on,rate,total,note)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
  RETURNING id,ref,days,rate,total`,
    [
      ref,
      key,
      lotId,
      lot.owner_id,
      warehouse,
      lot.product_id,
      lot.lot_ref,
      lot.owner_label,
      lot.warehouse_label,
      lot.product_label,
      actorId,
      from.iso,
      to.iso,
      rate,
      total,
      note,
    ],
  );
  await post(
    c,
    actorId,
    'storage_service',
    n(bill.id, 'شمارهٔ قبض', 1),
    [row('receivable', total, id(lot.owner_id)), row('storage_revenue', -total)],
    note,
  );
  return bill;
}
