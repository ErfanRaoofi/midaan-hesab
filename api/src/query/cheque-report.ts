// Treat an endorsed, returned, cleared or paid cheque as no longer in our
// outstanding queue. Incoming collection is still open; it is not bank cash.
const dueQueue = `WITH clock AS (
 SELECT (now() AT TIME ZONE 'Asia/Tehran')::date AS report_day
), queue AS (
 SELECT c.id,c.ref,c.party_id,c.direction,c.state,c.bank_name,c.due,c.amount,
  CASE WHEN c.due<clock.report_day THEN 'overdue'
       WHEN c.due=clock.report_day THEN 'today' ELSE 'tomorrow' END AS due_band,
  clock.report_day
 FROM cheque c CROSS JOIN clock
 WHERE c.due<=clock.report_day+1
   AND ((c.direction='in' AND c.state IN('received','collection'))
     OR (c.direction='out' AND c.state='issued'))
)`;

export const nearDueCheques = {
  roles: ['accountant'],
  sql: `${dueQueue}
 SELECT q.ref,p.name AS party,q.direction,q.state,q.bank_name,q.due::text AS due,
  q.due_band,q.amount::text AS amount,q.report_day::text AS report_day
 FROM queue q JOIN party p ON p.id=q.party_id
 ORDER BY q.due,q.id`,
};

export const nearDueChequeTotals = {
  roles: ['accountant'],
  sql: `${dueQueue},
 bands(due_band,sort) AS (VALUES ('overdue',1),('today',2),('tomorrow',3)),
 directions(direction,sort) AS (VALUES ('in',1),('out',2))
 SELECT b.due_band,d.direction,count(q.id)::text AS count,
  COALESCE(sum(q.amount),0)::text AS amount,clock.report_day::text AS report_day
 FROM bands b CROSS JOIN directions d CROSS JOIN clock
 LEFT JOIN queue q ON q.due_band=b.due_band AND q.direction=d.direction
 GROUP BY b.due_band,b.sort,d.direction,d.sort,clock.report_day
 ORDER BY b.sort,d.sort`,
};
