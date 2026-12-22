import type { PoolClient } from 'pg';
import { fail, get, id, n, string } from '../shared/core.js';

type AgreementActor = { id: number; role: string };
type Share = { party_id: string; party_name: string; share_bp: number };
export type PartnershipTerms = {
  id: string;
  agreement_code: string;
  agreement_title: string;
  effective_on: string;
  terms_note: string;
  shares: Share[];
  created_by: string;
  created_at: string;
};

const columns =
  't.id::text,t.agreement_code,t.agreement_title,t.effective_on::text,t.terms_note,t.shares,t.created_by::text,t.created_at';
const tehranDay = "(now() AT TIME ZONE 'Asia/Tehran')::date";
function checkRole(a: AgreementActor) {
  if (!['admin', 'accountant'].includes(a.role))
    fail('دسترسی به قرارداد شراکت برای این نقش مجاز نیست.');
}
function date(raw: unknown, label = 'تاریخ اعتبار قرارداد') {
  const value = string(raw, label, true, 10);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) fail(label + ' نامعتبر است.');
  const dt = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== value)
    fail(label + ' نامعتبر است.');
  return value;
}
function codeOf(raw: unknown) {
  const code = string(raw, 'کد قرارداد شراکت', true, 40).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]{0,39}$/.test(code))
    fail('کد قرارداد را با حروف یا ارقام انگلیسی وارد کنید.');
  return code;
}

export const partnershipTermsDataset = {
  roles: ['accountant'],
  sql: `SELECT ${columns},a.username AS author,
 CASE WHEN t.effective_on>${tehranDay} THEN 'scheduled'
 WHEN EXISTS(SELECT 1 FROM partnership_terms newer WHERE newer.agreement_code=t.agreement_code
   AND newer.effective_on>t.effective_on AND newer.effective_on<=${tehranDay}) THEN 'superseded'
 ELSE 'active' END AS status
 FROM partnership_terms t JOIN app_user a ON a.id=t.created_by
 ORDER BY t.agreement_code,t.effective_on DESC,t.id DESC`,
};

/** Records an explicitly declared share schedule; never calculates or posts a monetary split. */
export async function executePartnershipTerms(
  c: PoolClient,
  a: AgreementActor,
  body: Record<string, unknown>,
): Promise<PartnershipTerms> {
  checkRole(a);
  const agreementCode = codeOf(body.code);
  const title = string(body.title, 'عنوان قرارداد شراکت', true, 100);
  const effectiveOn = date(body.effectiveOn);
  const note = string(body.termsNote, 'متن یا مرجع شرایط توافق‌شده', true, 4000);
  if (!Array.isArray(body.shares) || body.shares.length < 2 || body.shares.length > 40)
    fail('قرارداد باید دست‌کم دو و حداکثر چهل شریک داشته باشد.');
  const seen = new Set<number>();
  let total = 0;
  const weights = body.shares.map((raw: unknown) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('سهم شریک نامعتبر است.');
    const fields = raw as Record<string, unknown>;
    const partyId = id(fields.party);
    const shareBp = n(fields.shareBp, 'سهم شریک (صدم درصد)', 1, 9999);
    if (seen.has(partyId)) fail('طرف‌حساب شریک تکراری است.');
    seen.add(partyId);
    total += shareBp;
    return { partyId, shareBp };
  });
  if (total !== 10000) fail('جمع سهم شرکا باید دقیقاً ۱۰۰ درصد (۱۰٬۰۰۰ صدم درصد) باشد.');
  // Freeze the party names from the database, never from untrusted client labels.
  const { rows } = await c.query(
    'SELECT id::text,name FROM party WHERE active AND id=ANY($1::bigint[]) ORDER BY id FOR SHARE',
    [weights.map((w) => w.partyId)],
  );
  const names = new Map(rows.map((row) => [row.id, row.name]));
  const shares = weights.map(({ partyId, shareBp }) => {
    const party_id = String(partyId);
    const party_name = names.get(party_id);
    if (!party_name) fail('یکی از شرکا طرف‌حساب فعال نیست یا پیدا نشد.');
    return { party_id, party_name, share_bp: shareBp };
  });
  return (await get(
    c,
    `INSERT INTO partnership_terms AS t(agreement_code,agreement_title,effective_on,terms_note,shares,created_by)
 VALUES($1,$2,$3,$4,$5::jsonb,$6) RETURNING ${columns}`,
    [agreementCode, title, effectiveOn, note, JSON.stringify(shares), a.id],
  )) as PartnershipTerms;
}

/** Historical version by its original ID, regardless of subsequent amendments. */
export async function readPartnershipTerms(
  c: PoolClient,
  a: AgreementActor,
  rawId: unknown,
): Promise<PartnershipTerms> {
  checkRole(a);
  return (await get(
    c,
    `SELECT ${columns} FROM partnership_terms t WHERE t.id=$1`,
    [id(rawId)],
    'نسخهٔ قرارداد شراکت پیدا نشد.',
  )) as PartnershipTerms;
}

/** Effective declaration as of a date, useful for reviewing terms, not posting money. */
export async function resolvePartnershipTerms(
  c: PoolClient,
  a: AgreementActor,
  rawCode: unknown,
  at: unknown,
): Promise<PartnershipTerms> {
  checkRole(a);
  return (await get(
    c,
    `SELECT ${columns} FROM partnership_terms t WHERE t.agreement_code=$1 AND t.effective_on<=$2::date
 ORDER BY t.effective_on DESC,t.id DESC LIMIT 1`,
    [codeOf(rawCode), date(at)],
    'قرارداد معتبر برای تاریخ مورد نظر پیدا نشد.',
  )) as PartnershipTerms;
}
