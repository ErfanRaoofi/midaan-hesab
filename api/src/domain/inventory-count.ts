import type { PoolClient } from 'pg';
import { fail, get, id, n, string } from '../shared/core.js';

export const inventoryCountsSql = `SELECT q.id,q.lot_id,q.previous_g,q.measured_g,q.difference_g,
 q.reason,q.work_day::text,q.created_at,q.actor,l.lot_ref,p.name AS product,o.name AS owner,
 w.name AS warehouse,u.username
 FROM inventory_count q JOIN lot l ON l.id=q.lot_id
 JOIN product p ON p.id=q.product_id JOIN party o ON o.id=q.owner_id
 JOIN warehouse w ON w.id=q.warehouse_id JOIN app_user u ON u.id=q.actor
 ORDER BY q.id DESC LIMIT 500`;

type InventoryCountInput = {
  lot?: unknown;
  grams?: unknown;
  reason?: unknown;
  note?: unknown;
  expectedGrams?: unknown;
};
type ApplyLoss = (lotId: number, grams: number, note: string) => Promise<unknown>;

/** Call within the authenticated workspace write transaction; applyLoss must use that same client. */
export async function executeInventoryCount(
  c: PoolClient,
  actorId: number,
  body: InventoryCountInput,
  applyLoss?: ApplyLoss,
) {
  const lotId = id(body.lot);
  const measured = n(body.grams, 'وزن شمارش‌شده (گرم)', 0, 1e12);
  const reason = string(body.reason ?? body.note, 'علت انبارگردانی', true);
  const lot = await get(
    c,
    `SELECT id,product_id,owner_id,warehouse_id,kind,remaining_g
  FROM lot WHERE id=$1 FOR UPDATE`,
    [lotId],
    'بار برای انبارگردانی پیدا نشد.',
  );
  const previous = n(lot.remaining_g, 'وزن دفتری (گرم)');
  if (
    body.expectedGrams !== undefined &&
    n(body.expectedGrams, 'وزن دفتری قبلی (گرم)') !== previous
  )
    fail('موجودی دفتری تغییر کرده است. فهرست را تازه‌سازی و شمارش را دوباره بررسی کنید.');
  const difference = measured - previous;
  if (difference > 0 && lot.kind === 'owned')
    fail('اضافهٔ بار ملکی بدون تعیین بهای تمام‌شده قابل ثبت نیست.');
  if (difference < 0 && !applyLoss)
    throw new Error('Inventory count requires a transactional loss callback.');
  const count = await get(
    c,
    `INSERT INTO inventory_count
  (lot_id,product_id,owner_id,warehouse_id,actor,previous_g,measured_g,reason)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8)
  RETURNING id,lot_id,warehouse_id,previous_g,measured_g,difference_g,reason,work_day::text,created_at`,
    [lotId, lot.product_id, lot.owner_id, lot.warehouse_id, actorId, previous, measured, reason],
  );
  if (difference > 0) {
    await c.query('UPDATE lot SET remaining_g=$2 WHERE id=$1', [lotId, measured]);
    await c.query(
      `INSERT INTO stock_move(lot_id,delta_g,warehouse_id,reason,ref,actor)
   VALUES($1,$2,$3,'inventory_surplus',$4,$5)`,
      [lotId, difference, lot.warehouse_id, count.id, actorId],
    );
  } else if (difference < 0 && applyLoss) {
    await applyLoss(lotId, -difference, reason);
    const updated = await get(c, 'SELECT remaining_g FROM lot WHERE id=$1', [lotId]);
    if (n(updated.remaining_g, 'وزن دفتری (گرم)') !== measured)
      throw new Error('Loss callback did not reconcile the counted lot.');
  }
  return count;
}
