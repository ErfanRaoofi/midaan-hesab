import { choice, fail, get, id, n, string } from './core.js?v=08cd1e7f8ea4';
const todaySql = "(now() AT TIME ZONE 'Asia/Tehran')::date";
const noteProjection = 'id::text,note_text AS text,note_day::text AS "noteDay",reminder_on::text AS "reminderOn"';
const plannerRole = (actor) => {
    if (!['admin', 'accountant', 'seller', 'warehouse'].includes(actor.role))
        fail('به دفتر یادداشت دسترسی ندارید.');
    return n(actor.id, 'کاربر', 1);
};
function reminderDate(v, today) {
    if (v == null || v === '')
        return null;
    const iso = string(v, 'تاریخ یادآوری', true, 10);
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(iso))
        fail('تاریخ یادآوری نامعتبر است.');
    const dt = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== iso)
        fail('تاریخ یادآوری نامعتبر است.');
    if (iso < today)
        fail('تاریخ یادآوری نمی‌تواند قبل از امروز باشد.');
    return iso;
}
/** Use the caller's scoped tenant transaction and local tenant actor, never an id from the body. */
export async function dashboardPlanner(c, actor) {
    const actorId = plannerRole(actor);
    const today = (await get(c, 'SELECT ' + todaySql + '::text AS today', [])).today;
    const notes = (await c.query(`SELECT ${noteProjection} FROM dashboard_note
  WHERE actor=$1 AND note_day BETWEEN $2::date-29 AND $2::date ORDER BY note_day DESC,id DESC LIMIT 100`, [actorId, today])).rows;
    const reminders = (await c.query(`SELECT ${noteProjection} FROM dashboard_note
  WHERE actor=$1 AND reminder_on IS NOT NULL AND dismissed_at IS NULL ORDER BY reminder_on,id LIMIT 100`, [actorId])).rows;
    let cheques = null;
    if (['admin', 'accountant'].includes(actor.role)) {
        cheques = (await c.query(`SELECT q.id::text,q.ref,p.name AS party,q.direction,q.state,q.due::text,q.amount::text
    FROM cheque q JOIN party p ON p.id=q.party_id WHERE q.due BETWEEN $1::date AND $1::date+6
    AND ((q.direction='in' AND q.state IN('received','collection')) OR (q.direction='out' AND q.state='issued'))
    ORDER BY q.due,q.id LIMIT 100`, [today])).rows;
    }
    return { today, notes, reminders, cheques };
}
export async function writeDashboardPlanner(c, actor, raw) {
    const actorId = plannerRole(actor);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        fail('درخواست یادداشت نامعتبر است.');
    const b = raw, action = choice(b.action, ['create', 'dismiss'], 'نوع عملیات یادداشت');
    if (action === 'dismiss')
        return get(c, `UPDATE dashboard_note SET dismissed_at=COALESCE(dismissed_at,now())
   WHERE actor=$1 AND id=$2 AND reminder_on IS NOT NULL RETURNING id::text`, [actorId, id(b.id)], 'یادداشت پیدا نشد.');
    const today = (await get(c, 'SELECT ' + todaySql + '::text AS today', [])).today;
    const text = string(b.text, 'متن یادداشت', true, 500), reminder = reminderDate(b.reminderOn, today);
    return get(c, `INSERT INTO dashboard_note(actor,note_day,note_text,reminder_on)
  VALUES($1,$2::date,$3,$4::date) RETURNING ${noteProjection}`, [actorId, today, text, reminder]);
}
