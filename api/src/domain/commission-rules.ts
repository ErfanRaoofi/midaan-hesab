import type { PoolClient } from 'pg';
import { fail, get, id, n, string } from '../shared/core.js';

type RuleActor = { id: number; role: string };
export type CommissionRule = {
  id: string;
  owner_id: string;
  label: string;
  effective_on: string;
  rate_bp: number;
};
const columns = 'r.id::text,r.owner_id::text,r.label,r.effective_on::text,r.rate_bp';
const dateLabel = 'تاریخ شروع اعتبار الگوی کارمزد';
const todayTehran = "(now() AT TIME ZONE 'Asia/Tehran')::date";

function iso(raw: unknown, label = dateLabel) {
  const value = string(raw, label, true, 10);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) fail(label + ' نامعتبر است.');
  const dt = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== value)
    fail(label + ' نامعتبر است.');
  return value;
}

export const commissionRulesDataset = {
  roles: ['accountant'],
  sql: `SELECT ${columns},p.name AS owner,r.created_at,
 CASE WHEN r.effective_on>${todayTehran} THEN 'scheduled'
 WHEN EXISTS(SELECT 1 FROM commission_rule newer WHERE newer.owner_id=r.owner_id
   AND newer.effective_on>r.effective_on AND newer.effective_on<=${todayTehran}) THEN 'superseded'
 ELSE 'active' END AS status
 FROM commission_rule r JOIN party p ON p.id=r.owner_id
 ORDER BY p.name,r.owner_id,r.effective_on DESC,r.id DESC`,
};

export async function executeCommissionRule(
  c: PoolClient,
  a: RuleActor,
  body: Record<string, unknown>,
) {
  if (!['admin', 'accountant'].includes(a.role)) fail('تعریف الگوی کارمزد برای این نقش مجاز نیست.');
  const owner = id(body.owner);
  const label = string(body.label, 'عنوان الگوی کارمزد', true, 100);
  const effectiveOn = iso(body.effectiveOn);
  const rateBp = n(body.rateBp, 'نرخ کارمزد (صدم درصد)', 0, 10000);
  // Shared with resolution: a new effective rule cannot race a settlement for this owner.
  await get(
    c,
    'SELECT id FROM party WHERE id=$1 AND active FOR NO KEY UPDATE',
    [owner],
    'صاحب‌بار فعال پیدا نشد.',
  );
  return await get(
    c,
    `INSERT INTO commission_rule(owner_id,label,effective_on,rate_bp,actor)
  VALUES($1,$2,$3,$4,$5)
  RETURNING id::text,owner_id::text,label,effective_on::text,rate_bp,created_at`,
    [owner, label, effectiveOn, rateBp, a.id],
  );
}

export async function resolveCommissionRule(
  c: PoolClient,
  owner: number,
  rawId: unknown,
  today: string,
): Promise<CommissionRule> {
  const selected = String(id(rawId)),
    day = iso(today, 'تاریخ صافی');
  // The regular settlement already locks the owner; retain the same lock here
  // so preview and other callers serialize with preset creation too.
  await get(c, 'SELECT id FROM party WHERE id=$1 FOR NO KEY UPDATE', [owner], 'صاحب‌بار پیدا نشد.');
  const version = (await get(
    c,
    `SELECT ${columns} FROM commission_rule r
  WHERE r.owner_id=$1 AND r.id=$2 AND r.effective_on<=$3::date`,
    [owner, selected, day],
    'الگوی کارمزد متعلق به این صاحب‌بار نیست یا هنوز اعتبار ندارد.',
  )) as CommissionRule;
  const latest = await get(
    c,
    `SELECT id::text FROM commission_rule
  WHERE owner_id=$1 AND effective_on<=$2::date ORDER BY effective_on DESC LIMIT 1`,
    [owner, day],
    'الگوی کارمزدِ معتبر برای این تاریخ پیدا نشد.',
  );
  if (latest.id !== version.id)
    fail('نسخهٔ جدیدتری از الگوی کارمزد معتبر شده است؛ الگو را دوباره انتخاب کنید.');
  return version;
}
