import type { PoolClient } from 'pg';
import { choice, fail, get, id, n, string } from '../shared/core.js';

type PlannerActor = { id: number; role: string };
type PlannerNote = { id: string; text: string; noteDay: string; reminderOn: string | null };
type PlannerCheque = {
  id: string;
  ref: string;
  party: string;
  direction: 'in' | 'out';
  state: string;
  due: string;
  amount: string;
};
export type DashboardPlannerData = {
  today: string;
  notes: PlannerNote[];
  reminders: PlannerNote[];
  cheques: PlannerCheque[] | null;
  chequePages: { total: number; page: number; pages: number } | null;
};
const todaySql = "(now() AT TIME ZONE 'Asia/Tehran')::date";
const noteProjection =
  'id::text,note_text AS text,note_day::text AS "noteDay",reminder_on::text AS "reminderOn"';
const plannerRole = (actor: PlannerActor) => {
  if (!['admin', 'accountant', 'seller', 'warehouse'].includes(actor.role))
    fail('به دفتر یادداشت دسترسی ندارید.');
  return n(actor.id, 'کاربر', 1);
};
function reminderDate(v: unknown, today: string) {
  if (v == null || v === '') return null;
  const iso = string(v, 'تاریخ یادآوری', true, 10);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(iso)) fail('تاریخ یادآوری نامعتبر است.');
  const dt = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== iso)
    fail('تاریخ یادآوری نامعتبر است.');
  if (iso < today) fail('تاریخ یادآوری نمی‌تواند قبل از امروز باشد.');
  return iso;
}

/** Use the caller's scoped tenant transaction and local tenant actor, never an id from the body. */
export async function dashboardPlanner(
  c: PoolClient,
  actor: PlannerActor,
  rawPage: unknown = null,
): Promise<DashboardPlannerData> {
  const actorId = plannerRole(actor);
  const today = (await get(c, 'SELECT ' + todaySql + '::text AS today', [])).today as string;
  const notes = (
    await c.query(
      `SELECT ${noteProjection} FROM dashboard_note
  WHERE actor=$1 AND note_day BETWEEN $2::date-29 AND $2::date ORDER BY note_day DESC,id DESC LIMIT 100`,
      [actorId, today],
    )
  ).rows;
  const reminders = (
    await c.query(
      `SELECT ${noteProjection} FROM dashboard_note
  WHERE actor=$1 AND reminder_on IS NOT NULL AND dismissed_at IS NULL ORDER BY reminder_on,id LIMIT 100`,
      [actorId],
    )
  ).rows;
  let cheques: PlannerCheque[] | null = null,
    chequePages: DashboardPlannerData['chequePages'] = null;
  if (['admin', 'accountant'].includes(actor.role)) {
    const requested = n(rawPage ?? 1, 'صفحهٔ چک‌ها', 1, 2147483647),
      size = 20;
    // Count and page from the same statement snapshot; clamp if rows were cleared between requests.
    const result = await get(
      c,
      `WITH eligible AS MATERIALIZED (
    SELECT q.id AS sort_id,q.id::text,q.ref,p.name AS party,q.direction,q.state,q.due::text,q.amount::text
    FROM cheque q JOIN party p ON p.id=q.party_id WHERE q.due BETWEEN $1::date AND $1::date+6
    AND ((q.direction='in' AND q.state IN('received','collection')) OR (q.direction='out' AND q.state='issued'))
   ), totals AS (SELECT count(*)::int AS total FROM eligible),
   bounds AS (SELECT total,GREATEST(1,ceil(total::numeric/$3::int)::int) AS pages FROM totals),
   numbered AS (SELECT total,pages,LEAST($2::int,pages) AS page FROM bounds),
   visible AS (
    SELECT * FROM eligible ORDER BY due,sort_id
    LIMIT $3::int OFFSET (SELECT (page-1)::bigint*$3::int FROM numbered)
   )
   SELECT total,page,pages,COALESCE((SELECT jsonb_agg(to_jsonb(v)-'sort_id' ORDER BY due,sort_id) FROM visible v),'[]'::jsonb) AS cheques
   FROM numbered`,
      [today, requested, size],
    );
    cheques = result.cheques;
    chequePages = { total: result.total, page: result.page, pages: result.pages };
  }
  return { today, notes, reminders, cheques, chequePages };
}

export async function writeDashboardPlanner(c: PoolClient, actor: PlannerActor, raw: unknown) {
  const actorId = plannerRole(actor);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('درخواست یادداشت نامعتبر است.');
  const b = raw as Record<string, unknown>,
    action = choice(b.action, ['create', 'dismiss'] as const, 'نوع عملیات یادداشت');
  if (action === 'dismiss')
    return get(
      c,
      `UPDATE dashboard_note SET dismissed_at=COALESCE(dismissed_at,now())
   WHERE actor=$1 AND id=$2 AND reminder_on IS NOT NULL RETURNING id::text`,
      [actorId, id(b.id)],
      'یادداشت پیدا نشد.',
    );
  const today = (await get(c, 'SELECT ' + todaySql + '::text AS today', [])).today as string;
  const text = string(b.text, 'متن یادداشت', true, 500),
    reminder = reminderDate(b.reminderOn, today);
  return get(
    c,
    `INSERT INTO dashboard_note(actor,note_day,note_text,reminder_on)
  VALUES($1,$2::date,$3,$4::date) RETURNING ${noteProjection}`,
    [actorId, today, text, reminder],
  );
}
