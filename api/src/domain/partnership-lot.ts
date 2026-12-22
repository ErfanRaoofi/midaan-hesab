import type { PoolClient } from 'pg';
import { fail, get, id } from '../shared/core.js';

type AssignmentActor = { id: number; role: string };
type Root = { selected_lot_id: string; root_lot_id: string; owner_id: string; intake_day: string };
type Assignment = {
  root_lot_id: string;
  terms_id: string;
  assigned_by: string;
  assigned_at: string;
};

function checkRole(actor: AssignmentActor) {
  if (!['admin', 'accountant'].includes(actor.role))
    fail('انتساب قرارداد شراکت فقط برای مدیر یا حسابدار مجاز است.');
}

async function origin(c: PoolClient, rawLot: unknown): Promise<Root> {
  // Walk toward the canonical root; owner and kind must be consistent across transfers.
  // UNION (not UNION ALL) terminates even if a legacy record contains a cycle.
  return (await get(
    c,
    `WITH RECURSIVE ancestors AS (
   SELECT id,parent_lot_id,owner_id,created_at FROM lot WHERE id=$1 AND kind='partnership'
   UNION
   SELECT p.id,p.parent_lot_id,p.owner_id,p.created_at FROM lot p JOIN ancestors a ON p.id=a.parent_lot_id
   WHERE p.kind='partnership' AND p.owner_id=a.owner_id
  ) SELECT $1::bigint::text AS selected_lot_id,id::text AS root_lot_id,owner_id::text,
    ((created_at AT TIME ZONE 'Asia/Tehran')::date)::text AS intake_day
  FROM ancestors WHERE parent_lot_id IS NULL`,
    [id(rawLot)],
    'بار شراکتی یا ریشهٔ معتبر انتقال‌های آن پیدا نشد.',
  )) as Root;
}

export const partnershipLotsDataset = {
  roles: ['accountant'],
  sql: `WITH RECURSIVE lineage AS (
 SELECT id,owner_id,id AS root_lot_id,created_at AS root_created FROM lot
 WHERE kind='partnership' AND parent_lot_id IS NULL
 UNION ALL
 SELECT l.id,l.owner_id,p.root_lot_id,p.root_created FROM lot l JOIN lineage p ON l.parent_lot_id=p.id
 WHERE l.kind='partnership' AND l.owner_id=p.owner_id
 )
 SELECT l.id::text,root.root_lot_id::text,l.owner_id::text,p.name AS product,o.name AS owner,w.name AS warehouse,l.lot_ref,
  l.remaining_g::text,((root.root_created AT TIME ZONE 'Asia/Tehran')::date)::text AS intake_day,
  a.terms_id::text,t.agreement_code,t.agreement_title,t.effective_on::text AS terms_effective_on,a.assigned_at
 FROM lot l JOIN lineage root ON root.id=l.id
 JOIN party o ON o.id=l.owner_id JOIN product p ON p.id=l.product_id JOIN warehouse w ON w.id=l.warehouse_id
 LEFT JOIN partnership_lot_terms a ON a.root_lot_id=root.root_lot_id LEFT JOIN partnership_terms t ON t.id=a.terms_id
 ORDER BY (l.remaining_g>0) DESC,l.id DESC LIMIT 1000`,
};

/** Attaches an explicitly named immutable version to the entire transfer lineage once. */
export async function executePartnershipLotAssignment(
  c: PoolClient,
  actor: AssignmentActor,
  body: Record<string, unknown>,
) {
  checkRole(actor);
  const terms = id(body.terms);
  const basis = await origin(c, body.lot);
  // Serialization point for competing assignments from different descendants of one lot.
  await get(
    c,
    'SELECT id FROM lot WHERE id=$1 FOR UPDATE',
    [basis.root_lot_id],
    'ریشهٔ بار شراکتی پیدا نشد.',
  );
  const existing = (
    await c.query('SELECT terms_id FROM partnership_lot_terms WHERE root_lot_id=$1', [
      basis.root_lot_id,
    ])
  ).rows[0];
  if (existing) fail('قرارداد این بار شراکتی قبلاً ثبت شده است و قابل تعویض نیست.');
  const rule = await get(
    c,
    `SELECT id FROM partnership_terms
  WHERE id=$1 AND effective_on<=$2::date
    AND shares @> jsonb_build_array(jsonb_build_object('party_id',$3::text))`,
    [terms, basis.intake_day, basis.owner_id],
    'نسخهٔ قرارداد وجود ندارد، در تاریخ ورود بار معتبر نبوده، یا صاحب‌بار در آن شریک نیست.',
  );
  const assignment = (await get(
    c,
    `INSERT INTO partnership_lot_terms(root_lot_id,terms_id,assigned_by) VALUES($1,$2,$3)
  RETURNING root_lot_id::text,terms_id::text,assigned_by::text,assigned_at`,
    [basis.root_lot_id, rule.id, actor.id],
  )) as Assignment;
  return { ...basis, assignment };
}

export async function readPartnershipLotAssignment(
  c: PoolClient,
  actor: AssignmentActor,
  rawLot: unknown,
) {
  checkRole(actor);
  const basis = await origin(c, rawLot);
  const row = (
    await c.query(
      `SELECT a.root_lot_id::text,a.terms_id::text,a.assigned_by::text,a.assigned_at,
  t.agreement_code,t.agreement_title,t.effective_on::text,t.shares
 FROM partnership_lot_terms a JOIN partnership_terms t ON t.id=a.terms_id WHERE a.root_lot_id=$1`,
      [basis.root_lot_id],
    )
  ).rows[0];
  return { ...basis, assignment: row ?? null };
}
