import type { PoolClient } from 'pg';
import { fail, get, id, string } from '../shared/core.js';

type FiscalActor = { id: number; role: string };
export const fiscalActions = new Set([
  'fiscalCreate',
  'fiscalActivate',
  'fiscalClose',
  'fiscalReopen',
]);
const exclusive = 'SELECT pg_advisory_xact_lock(790131)';
const activeDay = "((now() AT TIME ZONE 'Asia/Tehran')::date)::text";
export const fiscalYearsSql = `SELECT id,name,starts_on::text,ends_on::text,
 CASE WHEN closed_at IS NOT NULL THEN 'fiscal_closed' WHEN active THEN 'fiscal_active' ELSE 'fiscal_planned' END AS state,
 closed_at FROM fiscal_year ORDER BY starts_on DESC,id DESC`;
export const fiscalStatusSql = `SELECT f.id,f.name,f.starts_on::text,f.ends_on::text,
 ${activeDay} AS today, (f.id IS NOT NULL AND ${activeDay} BETWEEN f.starts_on::text AND f.ends_on::text) AS usable,
 EXISTS(SELECT 1 FROM fiscal_year) AS configured,
 EXISTS(SELECT 1 FROM fiscal_event WHERE action='activate') AS enforced FROM (SELECT 1) x LEFT JOIN fiscal_year f ON f.active`;

function iso(raw: unknown, label: string) {
  const value = string(raw, label, true, 10);
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) fail(label + ' نامعتبر است.');
  const dt = new Date(value + 'T00:00:00Z');
  if (!Number.isFinite(dt.valueOf()) || dt.toISOString().slice(0, 10) !== value)
    fail(label + ' نامعتبر است.');
  return value;
}
export async function fiscalGate(c: PoolClient, day: string) {
  // Caller holds the fiscal/market-day shared or exclusive lock already.
  const state = await get(c, fiscalStatusSql, []);
  if (!state.enforced) return null; // Upgrade path: leave existing installations unchanged until configured.
  if (!state.id || day < state.starts_on || day > state.ends_on)
    fail('برای تاریخ امروز سال مالیِ باز و فعال وجود ندارد.');
  return state.id;
}
async function event(
  c: PoolClient,
  year: string,
  a: FiscalActor,
  action: string,
  note = '',
  snapshot: any = null,
) {
  await c.query(
    'INSERT INTO fiscal_event(fiscal_year_id,actor,action,note,snapshot) VALUES($1,$2,$3,$4,$5)',
    [year, a.id, action, note, snapshot === null ? null : JSON.stringify(snapshot)],
  );
}
async function ledgerAt(c: PoolClient, through: string) {
  // One continuous ledger. For presentation, close the net of temporary accounts into opening equity.
  const { rows } = await c.query(
    `WITH live AS (
  SELECT CASE WHEN account IN('sales','commission','cogs','loss','cost_recovery','expense','storage_revenue') THEN 'opening' ELSE account END AS account,
    CASE WHEN account IN('sales','commission','cogs','loss','cost_recovery','expense','storage_revenue') THEN NULL ELSE party_id END AS party_id,
    debit,credit
  FROM journal_line l JOIN journal j ON j.id=l.journal_id
  WHERE j.created_at < (($1::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
 ), net AS (SELECT account,party_id,sum(debit-credit) AS balance FROM live GROUP BY account,party_id HAVING sum(debit-credit)<>0)
 SELECT account,p.name AS party,net.party_id::text,GREATEST(balance,0)::text AS debit,GREATEST(-balance,0)::text AS credit
 FROM net LEFT JOIN party p ON p.id=net.party_id ORDER BY account,net.party_id NULLS FIRST`,
    [through],
  );
  if (rows.reduce((sum, r) => sum + BigInt(r.debit) - BigInt(r.credit), 0n) !== 0n)
    fail('ماندهٔ افتتاحیه متوازن نیست.');
  return rows;
}
async function closeSnapshot(c: PoolClient, through: string) {
  const carry = await ledgerAt(c, through);
  const stock = (
    await c.query(
      `SELECT sm.lot_id::text,l.lot_ref,p.name AS product,o.name AS owner,w.name AS warehouse,SUM(sm.delta_g)::text AS grams
 FROM stock_move sm JOIN lot l ON l.id=sm.lot_id JOIN product p ON p.id=l.product_id
 JOIN party o ON o.id=l.owner_id JOIN warehouse w ON w.id=sm.warehouse_id
 WHERE sm.created_at < (($1::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
 GROUP BY sm.lot_id,l.lot_ref,p.name,o.name,w.id,w.name HAVING SUM(sm.delta_g)>0
 ORDER BY w.id,sm.lot_id`,
      [through],
    )
  ).rows;
  const cheques = (
    await c.query(
      `SELECT c.id::text,c.ref,c.direction,h.state,c.due::text,c.amount::text,p.name AS party
 FROM cheque c JOIN party p ON p.id=c.party_id
 LEFT JOIN LATERAL (
  SELECT e.state FROM cheque_event e
  WHERE e.cheque_id=c.id AND e.created_at < (($1::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1
 ) before_cutoff ON true
 CROSS JOIN LATERAL (
  SELECT COALESCE(before_cutoff.state,
   CASE WHEN EXISTS(SELECT 1 FROM cheque_event e WHERE e.cheque_id=c.id)
    THEN CASE WHEN c.direction='in' THEN 'received' ELSE 'issued' END
    ELSE c.state END) AS state
 ) h
 WHERE c.created_at < (($1::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
 AND ((c.direction='in' AND h.state IN('received','collection'))
  OR (c.direction='out' AND h.state='issued')) ORDER BY c.due,c.id`,
      [through],
    )
  ).rows;
  return { through, carry, stock, cheques };
}
export async function fiscalReview(c: PoolClient, a: FiscalActor, raw: unknown) {
  if (!['admin', 'accountant'].includes(a.role)) fail('دسترسی ندارید.');
  const year = await get(
    c,
    'SELECT id,name,starts_on::text,ends_on::text,active,closed_at,close_snapshot FROM fiscal_year WHERE id=$1',
    [id(raw)],
    'سال مالی پیدا نشد.',
  );
  const prior = (
    await c.query(
      'SELECT name,close_snapshot FROM fiscal_year WHERE closed_at IS NOT NULL AND ends_on=($1::date-1) ORDER BY ends_on DESC LIMIT 1',
      [year.starts_on],
    )
  ).rows[0];
  const events = (
    await c.query(
      'SELECT e.id,e.action,e.note,e.created_at,u.username FROM fiscal_event e JOIN app_user u ON u.id=e.actor WHERE fiscal_year_id=$1 ORDER BY e.id DESC LIMIT 100',
      [year.id],
    )
  ).rows;
  const period = (
    await c.query(
      `SELECT l.account,p.name AS party,sum(l.debit)::text AS debit,sum(l.credit)::text AS credit,
    sum(l.debit-l.credit)::text AS balance
   FROM journal j JOIN journal_line l ON l.journal_id=j.id LEFT JOIN party p ON p.id=l.party_id
   WHERE j.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Tehran')
     AND j.created_at < (($2::date+1)::timestamp AT TIME ZONE 'Asia/Tehran')
   GROUP BY l.account,l.party_id,p.name ORDER BY l.account,l.party_id NULLS FIRST`,
      [year.starts_on, year.ends_on],
    )
  ).rows;
  return {
    year,
    opening: prior ? { year: prior.name, ...prior.close_snapshot } : null,
    events,
    period,
  };
}
export async function executeFiscal(c: PoolClient, a: FiscalActor, action: string, b: any) {
  if (a.role !== 'admin') fail('مدیریت سال مالی فقط برای مدیر مجاز است.');
  await c.query(exclusive);
  const today = (await get(c, 'SELECT ' + activeDay + ' AS day', [])).day as string;
  if (action === 'fiscalCreate') {
    const name = string(b.name, 'عنوان سال مالی', true, 60),
      start = iso(b.starts, 'تاریخ شروع'),
      end = iso(b.ends, 'تاریخ پایان');
    if (start > end || (Date.parse(end) - Date.parse(start)) / 86_400_000 > 380)
      fail('بازهٔ سال مالی نامعتبر است.');
    if (
      (
        await c.query('SELECT 1 FROM fiscal_year WHERE starts_on<=$2::date AND ends_on>=$1::date', [
          start,
          end,
        ])
      ).rowCount
    )
      fail('بازهٔ سال مالی با یک دورهٔ دیگر هم‌پوشانی دارد.');
    const next = await get(
      c,
      'INSERT INTO fiscal_year(name,starts_on,ends_on,created_by)VALUES($1,$2,$3,$4) RETURNING id',
      [name, start, end, a.id],
    );
    await event(c, next.id, a, 'create');
    return next;
  }
  const current = await get(
    c,
    'SELECT id,starts_on::text,ends_on::text,active,closed_at FROM fiscal_year WHERE id=$1 FOR UPDATE',
    [id(b.year)],
    'سال مالی پیدا نشد.',
  );
  if (action === 'fiscalActivate') {
    if (current.closed_at) fail('سال بسته قابل فعال‌سازی نیست.');
    if (today < current.starts_on || today > current.ends_on)
      fail('تاریخ کاری امروز باید داخل این سال باشد.');
    if (current.active) return { id: current.id, active: true };
    if ((await c.query('SELECT 1 FROM fiscal_year WHERE active')).rowCount)
      fail('ابتدا سال مالی فعال قبلی را ببندید.');
    const prev = (
      await c.query(
        'SELECT ends_on::text,closed_at,(ends_on+1)::text AS next_start FROM fiscal_year WHERE ends_on<$1::date ORDER BY ends_on DESC LIMIT 1',
        [current.starts_on],
      )
    ).rows[0];
    if (prev && (!prev.closed_at || prev.next_start !== current.starts_on))
      fail('سال قبلی باید بسته باشد و بین دو سال فاصله نباشد.');
    if ((await c.query('SELECT 1 FROM shift_state WHERE closed_at IS NULL')).rowCount)
      fail('ابتدا همهٔ شیفت‌های صندوق را ببندید.');
    await c.query('UPDATE fiscal_year SET active=true WHERE id=$1', [current.id]);
    await event(c, current.id, a, 'activate');
    return { id: current.id, active: true };
  }
  const reason = string(b.reason, 'دلیل', true);
  if (action === 'fiscalClose') {
    if (!current.active || current.closed_at) fail('فقط سال فعال و باز قابل بستن است.');
    if (today < current.ends_on) fail('سال مالی قبل از تاریخ پایان بسته نمی‌شود.');
    if ((await c.query('SELECT 1 FROM shift_state WHERE closed_at IS NULL')).rowCount)
      fail('ابتدا همهٔ شیفت‌های صندوق را ببندید.');
    if (
      today === current.ends_on &&
      !(await c.query('SELECT 1 FROM market_day WHERE day=$1 AND reopened_at IS NULL', [today]))
        .rowCount
    )
      fail('ابتدا آخرین روز کاری را ببندید.');
    const snapshot = await closeSnapshot(c, current.ends_on);
    await c.query(
      'UPDATE fiscal_year SET closed_at=now(),closed_by=$2,active=false,close_snapshot=$3 WHERE id=$1',
      [current.id, a.id, JSON.stringify(snapshot)],
    );
    await event(c, current.id, a, 'close', reason, snapshot);
    return { id: current.id, closed: true };
  }
  if (action === 'fiscalReopen') {
    if (!current.closed_at) fail('این سال بسته نیست.');
    if (today < current.starts_on || today > current.ends_on)
      fail('بازگشایی عملیاتی سال خارج از تاریخ کاری امروز مجاز نیست.');
    if (
      (
        await c.query(
          'SELECT 1 FROM fiscal_year WHERE active OR (closed_at IS NOT NULL AND starts_on>$1::date)',
          [current.ends_on],
        )
      ).rowCount
    )
      fail('پس از فعال‌سازی یا بستن دورهٔ بعد، بازگشایی مجاز نیست.');
    // The final market-day lock was part of closing this fiscal year, and is reopened explicitly with the audited action.
    const previousDay = (
      await c.query(
        'SELECT day::text,closed_at,actor,reason FROM market_day WHERE day=$1 AND reopened_at IS NULL',
        [today],
      )
    ).rows[0];
    await c.query(
      'UPDATE market_day SET reopened_at=now(),reopened_by=$2 WHERE day=$1 AND reopened_at IS NULL',
      [today, a.id],
    );
    await c.query(
      'UPDATE fiscal_year SET closed_at=NULL,closed_by=NULL,close_snapshot=NULL,active=true WHERE id=$1',
      [current.id],
    );
    await event(c, current.id, a, 'reopen', reason, { previousDay: previousDay ?? null });
    return { id: current.id, active: true };
  }
  fail('عملیات سال مالی نامعتبر است.');
}

export function statementParams(raw: unknown, from: unknown, through: unknown) {
  const checked = (value: unknown) => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      fail('تاریخ گزارش نامعتبر است.');
    const d = new Date(value + 'T00:00:00Z');
    if (
      !Number.isFinite(d.valueOf()) ||
      d.toISOString().slice(0, 10) !== value ||
      value.startsWith('0000')
    )
      fail('تاریخ گزارش نامعتبر است.');
    return value;
  };
  const start = checked(from),
    end = checked(through);
  if (start && end && start > end) fail('تاریخ شروع بعد از پایان است.');
  return [id(raw), start, end];
}
