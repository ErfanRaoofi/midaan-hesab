// Party-debt statement, not a bank or cheque status register. Positive balances
// mean receivable from / payable to the party respectively; retain negative
// balances rather than silently offsetting the two accounts.
export const partyStatementRoles = ['accountant'] as const;

// Args: [$1 party id, $2 inclusive Gregorian date or null, $3 inclusive date or null].
// An unknown party or reversed range returns no row; the endpoint should validate
// dates first. A valid party with no in-range movements still has one header.
export const partyStatementQuery = `
 WITH bounds AS (
  SELECT $2::date AS from_day,$3::date AS through_day,
   ($2::date::timestamp AT TIME ZONE 'Asia/Tehran') AS starts_at,
   (($3::date+1)::timestamp AT TIME ZONE 'Asia/Tehran') AS ends_before
  WHERE $2::date IS NULL OR $3::date IS NULL OR $2::date<=$3::date
 ), source AS (
  SELECT j.id,j.source,j.ref,j.note,j.created_at,l.account,l.debit,l.credit
  FROM journal_line l JOIN journal j ON j.id=l.journal_id CROSS JOIN bounds b
  WHERE l.party_id=$1::bigint AND l.account IN('receivable','payable')
    AND (b.ends_before IS NULL OR j.created_at<b.ends_before)
 ), opening AS (
  SELECT COALESCE(sum(debit-credit) FILTER (WHERE account='receivable'),0) AS receivable,
   COALESCE(sum(credit-debit) FILTER (WHERE account='payable'),0) AS payable
  FROM source CROSS JOIN bounds b
  WHERE b.starts_at IS NOT NULL AND source.created_at<b.starts_at
 ), movement AS (
  SELECT s.id,s.source,s.ref,s.note,s.created_at,
   COALESCE(sum(s.debit) FILTER (WHERE s.account='receivable'),0) AS receivable_debit,
   COALESCE(sum(s.credit) FILTER (WHERE s.account='receivable'),0) AS receivable_credit,
   COALESCE(sum(s.debit) FILTER (WHERE s.account='payable'),0) AS payable_debit,
   COALESCE(sum(s.credit) FILTER (WHERE s.account='payable'),0) AS payable_credit
  FROM source s CROSS JOIN bounds b
  WHERE b.starts_at IS NULL OR s.created_at>=b.starts_at
  GROUP BY s.id,s.source,s.ref,s.note,s.created_at
 ), running AS (
  SELECT m.*,
   o.receivable+sum(m.receivable_debit-m.receivable_credit) OVER chronological AS receivable,
   o.payable+sum(m.payable_credit-m.payable_debit) OVER chronological AS payable
  FROM movement m CROSS JOIN opening o
  WINDOW chronological AS (ORDER BY m.created_at,m.id ROWS UNBOUNDED PRECEDING)
 )
 SELECT p.id::text AS party_id,p.name AS party,b.from_day::text,b.through_day::text,
  o.receivable::text AS opening_receivable,o.payable::text AS opening_payable,
  COALESCE((SELECT r.receivable FROM running r ORDER BY r.created_at DESC,r.id DESC LIMIT 1),o.receivable)::text AS closing_receivable,
  COALESCE((SELECT r.payable FROM running r ORDER BY r.created_at DESC,r.id DESC LIMIT 1),o.payable)::text AS closing_payable,
  (SELECT count(*)::text FROM running) AS entry_count,
  COALESCE((
   SELECT jsonb_agg(jsonb_build_object(
    'journal_id',r.id::text,'source',r.source,'ref',r.ref::text,'note',r.note,
    'created_at',r.created_at,'work_date',(r.created_at AT TIME ZONE 'Asia/Tehran')::date::text,
    'receivable_debit',r.receivable_debit::text,'receivable_credit',r.receivable_credit::text,
    'payable_debit',r.payable_debit::text,'payable_credit',r.payable_credit::text,
    'receivable_change',(r.receivable_debit-r.receivable_credit)::text,'payable_change',(r.payable_credit-r.payable_debit)::text,
    'receivable',r.receivable::text,'payable',r.payable::text
   ) ORDER BY r.created_at,r.id) FROM (SELECT * FROM running ORDER BY created_at DESC,id DESC LIMIT 1000) r
  ),'[]'::jsonb) AS entries
 FROM party p CROSS JOIN bounds b CROSS JOIN opening o WHERE p.id=$1::bigint`;
