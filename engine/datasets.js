import { accounts } from './core.js?v=711368b1c306';
import { partnershipLotsDataset } from './partnership-lot.js?v=711368b1c306';
import { partnershipTermsDataset } from './partnership-terms.js?v=711368b1c306';
import { storageServiceDataset } from './storage-service.js?v=711368b1c306';
import { commissionRulesDataset } from './commission-rules.js?v=711368b1c306';
import { intakeManifestDataset } from './intake-manifest.js?v=711368b1c306';
import { inventoryCountsSql } from './inventory-count.js?v=711368b1c306';
import { nearDueCheques, nearDueChequeTotals } from './cheque-report.js?v=711368b1c306';
import { fiscalStatusSql, fiscalYearsSql } from './fiscal.js?v=711368b1c306';
const lotProjection = `SELECT l.id,l.product_id,l.owner_id,l.warehouse_id,l.kind,l.initial_g,l.remaining_g,l.parent_lot_id,l.lot_ref,l.created_at,p.name product,o.name owner,w.name warehouse FROM lot l JOIN product p ON p.id=l.product_id JOIN party o ON o.id=l.owner_id JOIN warehouse w ON w.id=l.warehouse_id`;
const lotList = (onlyConsignment = false) => lotProjection + `${onlyConsignment ? " WHERE l.kind='consignment'" : ''} ORDER BY (l.remaining_g>0) DESC,l.id DESC LIMIT 1000`;
const consignmentCaseProjection = `SELECT h.id,h.waybill_ref AS waybill,h.owner_id,h.owner_label AS owner,h.work_day,h.vehicle,(h.truck_gross_g-h.truck_tare_g) AS truck_net_g,
  v.items,v.remaining_g FROM intake_manifest h CROSS JOIN LATERAL (
   SELECT count(*) AS items,sum(l.remaining_g) AS remaining_g FROM consignment_manifest_lot c
   JOIN lot l ON l.id=c.lot_id WHERE c.manifest_id=h.id
  ) v WHERE v.items>0`;
export const datasets = {
    bankChoices: { sql: 'SELECT id,label AS name,bank_name FROM bank_account WHERE active ORDER BY label,id', roles: ['accountant', 'seller'] },
    bankAccounts: { roles: ['accountant'], sql: `SELECT a.id,a.code,a.label,a.bank_name,
  COALESCE(sum(l.debit-l.credit),0)::text AS balance FROM bank_account a LEFT JOIN journal_line l
  ON l.bank_account_id=a.id AND l.account='bank' GROUP BY a.id ORDER BY a.label,a.id` },
    partnershipTerms: partnershipTermsDataset, partnershipLots: partnershipLotsDataset,
    storageServices: storageServiceDataset,
    commissionRules: commissionRulesDataset,
    intakeManifests: intakeManifestDataset,
    consignmentCases: { sql: consignmentCaseProjection + ' ORDER BY h.work_day DESC,h.id DESC LIMIT 500' },
    inventoryCounts: { sql: inventoryCountsSql, roles: ['warehouse', 'accountant'] },
    nearDueCheques, nearDueChequeTotals,
    partyStatementParties: { sql: 'SELECT id,name,phone FROM party WHERE active ORDER BY name,id LIMIT 1000', roles: ['accountant'] },
    fiscalYears: { sql: fiscalYearsSql, roles: ['accountant'] },
    fiscalStatus: { sql: fiscalStatusSql },
    dashboard: { sql: `WITH today AS (SELECT (now() AT TIME ZONE 'Asia/Tehran')::date AS d),
 scoped AS (
  SELECT i.* FROM invoice i,today WHERE $2::text<>'warehouse'
   AND i.work_day BETWEEN today.d-6 AND today.d
   AND ($2::text<>'seller' OR i.actor=$1::bigint)
 ), sales AS (
   SELECT count(*) AS invoices,COALESCE(sum(i.total),0) AS gross,
    COALESCE(sum(GREATEST(0,i.total-i.received-i.bank_received
     -COALESCE((SELECT sum(t.amount) FROM payment t WHERE t.invoice_id=i.id),0)
     -COALESCE((SELECT sum(l.returned_amount) FROM invoice_line l WHERE l.invoice_id=i.id),0))),0) AS due
   FROM scoped i,today WHERE i.work_day=today.d
 ), dates AS (SELECT today.d-n AS d FROM today CROSS JOIN generate_series(0,6) n),
 daily AS (SELECT work_day, sum(total) AS amount FROM scoped GROUP BY work_day),
 latest AS (
  SELECT i.id,i.created_at,i.total,COALESCE(NULLIF(i.buyer_label,left(p.name,0)),p.name) buyer
  FROM scoped i JOIN party p ON p.id=i.buyer_id ORDER BY i.created_at DESC,i.id DESC LIMIT 4
 ), stock AS (SELECT count(*) AS open_lots,COALESCE(sum(remaining_g),0) AS stock_g FROM lot WHERE remaining_g>0),
 top_stock AS (
  SELECT p.id,p.name,SUM(l.remaining_g) AS grams FROM lot l JOIN product p ON p.id=l.product_id
  WHERE l.remaining_g>0 GROUP BY p.id,p.name ORDER BY grams DESC,p.id LIMIT 5
 )
 SELECT today.d::text AS day,
 CASE WHEN $2::text='warehouse' THEN NULL ELSE sales.invoices::text END AS invoices,
 CASE WHEN $2::text='warehouse' THEN NULL ELSE sales.gross::text END AS gross,
 CASE WHEN $2::text='warehouse' THEN NULL ELSE sales.due::text END AS due,
 CASE WHEN $2::text='warehouse' THEN NULL ELSE (
   SELECT jsonb_agg(jsonb_build_object('day',dates.d::text,'amount',COALESCE(daily.amount,0)::text) ORDER BY dates.d)
   FROM dates LEFT JOIN daily ON daily.work_day=dates.d
 ) END AS trend,
 CASE WHEN $2::text='warehouse' THEN NULL ELSE COALESCE((
   SELECT jsonb_agg(jsonb_build_object('id',id::text,'buyer',buyer,'total',total::text,'at',created_at) ORDER BY created_at DESC,id DESC) FROM latest
 ),'[]'::jsonb) END AS recent,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id::text,'name',name,'grams',grams::text) ORDER BY grams DESC,id) FROM top_stock),'[]'::jsonb) AS products,
 stock.open_lots::text,stock.stock_g::text,
 EXISTS (SELECT 1 FROM shift_state WHERE actor=$1 AND closed_at IS NULL) AS shift_open,
 EXISTS (SELECT 1 FROM market_day WHERE day=today.d AND reopened_at IS NULL) AS day_closed
 FROM today,sales,stock` },
    parties: { sql: 'SELECT id,name,phone,code,city,business_roles FROM party WHERE active AND NOT is_cash_customer ORDER BY name,id LIMIT 1000' },
    products: { sql: "SELECT p.id,p.code,p.name,p.description,u.id unit_id,COALESCE(u.name,'کیلوگرم') unit FROM product p LEFT JOIN measurement_unit u ON u.id=p.unit_id WHERE p.active ORDER BY p.name,p.id LIMIT 1000" },
    measurementUnits: { sql: 'SELECT id,name FROM measurement_unit ORDER BY id' },
    chartSetup: { roles: ['accountant'], sql: `SELECT key AS id,key AS code,key AS name FROM unnest(ARRAY[${accounts.map(k => "'" + k + "'").join(',')}]::text[]) WITH ORDINALITY AS a(key,position) ORDER BY position` },
    chequebooks: { roles: ['accountant'], sql: `SELECT b.id,b.code,b.title,b.title || ' · ' || a.label AS name,a.label AS bank,b.leaf_first,b.leaf_last,
  (SELECT count(*) FROM cheque q WHERE q.chequebook_id=b.id) AS issued_count FROM chequebook b JOIN bank_account a ON a.id=b.bank_account_id WHERE a.active ORDER BY a.label,b.code` },
    warehouses: { sql: 'SELECT id,name FROM warehouse ORDER BY id' },
    lots: { sql: lotList() },
    consignmentLots: { sql: lotList(true) },
    invoices: { sql: 'SELECT i.id,i.total,i.received,i.bank_received,i.total-i.received-i.bank_received-coalesce((SELECT sum(t.amount) FROM payment t WHERE t.invoice_id=i.id),0)-coalesce((SELECT sum(l.returned_amount) FROM invoice_line l WHERE l.invoice_id=i.id),0)+coalesce((SELECT sum(a.gross) FROM adjustment a JOIN invoice_line il ON il.id=a.return_line_id WHERE il.invoice_id=i.id AND a.refund_shift_id IS NOT NULL),0) AS due,i.created_at,coalesce(nullif(i.buyer_label,left(p.name,0)),p.name) buyer FROM invoice i JOIN party p ON p.id=i.buyer_id WHERE ($1::bigint IS NULL OR i.actor=$1) ORDER BY i.id DESC LIMIT 500', roles: ['seller', 'accountant'] },
    movements: { sql: 'SELECT sm.*, p.name product,w.name warehouse FROM stock_move sm JOIN lot l ON l.id=sm.lot_id JOIN product p ON p.id=l.product_id JOIN warehouse w ON w.id=sm.warehouse_id ORDER BY sm.id DESC LIMIT 500', roles: ['warehouse', 'accountant'] },
    settlements: { sql: 'SELECT s.*,p.name owner FROM settlement s JOIN party p ON p.id=s.owner_id ORDER BY s.id DESC LIMIT 500', roles: ['accountant'] },
    consignmentSettlements: { roles: ['accountant'], sql: `SELECT s.*,p.name AS owner,history.output_at,history.output_channel,history.output_by,history.output_count
  FROM consignment_only_settlement allowed JOIN settlement s ON s.id=allowed.id JOIN party p ON p.id=s.owner_id
  LEFT JOIN LATERAL (
   SELECT b.created_at AS output_at,b.channel AS output_channel,u.username AS output_by,count(*) OVER() AS output_count
   FROM settlement_output_item i JOIN settlement_output_batch b ON b.id=i.batch_id JOIN app_user u ON u.id=b.actor
   WHERE i.settlement_id=s.id ORDER BY b.id DESC LIMIT 1
  ) history ON true ORDER BY s.id DESC LIMIT 500` },
    shifts: { sql: 'SELECT s.*,b.name cashbox FROM shift_state s JOIN cashbox b ON s.cashbox_id=b.id WHERE s.actor=$1 ORDER BY s.id DESC LIMIT 200', roles: ['seller', 'accountant'] },
    payments: { sql: 'SELECT t.*,p.name party FROM payment t JOIN party p ON p.id=t.party_id WHERE ($1::bigint IS NULL OR t.actor=$1) ORDER BY t.id DESC LIMIT 500', roles: ['accountant', 'seller'] },
    cheques: { sql: 'SELECT c.*,c.due::text AS due,p.name party,b.bank_account_id book_account_id,b.title AS book_title FROM cheque c JOIN party p ON p.id=c.party_id LEFT JOIN chequebook b ON b.id=c.chequebook_id ORDER BY c.id DESC LIMIT 500', roles: ['accountant'] },
    shipments: { sql: `SELECT s.id,s.lot_id,s.partner_id,s.grams,s.kind,s.returned_g,s.sold_g,s.loss_g,s.state,s.created_at,
  s.group_root_id,s.vehicle_plate,s.send_note,s.direct_purchase,
  CASE WHEN NOT s.direct_purchase OR $1::text<>'warehouse' THEN s.proceeds END proceeds,
  CASE WHEN NOT s.direct_purchase OR $1::text<>'warehouse' THEN s.fee END fee,
  CASE WHEN s.direct_purchase AND $1::text<>'warehouse' THEN l.cost END direct_cost,
  CASE WHEN s.direct_purchase THEN 'خرید مستقیم' ELSE 'بار موجود' END purchase_type,
  p.name partner,g.name product,l.owner_id,owner.name owner,
  COALESCE(s.group_root_id,s.id) AS group_no,
  EXISTS(SELECT 1 FROM shipment peer WHERE peer.state='open' AND (peer.id=COALESCE(s.group_root_id,s.id) OR peer.group_root_id=COALESCE(s.group_root_id,s.id))) AS group_open,
  s.grams-s.sold_g-s.returned_g-s.loss_g AS remaining_g
  FROM shipment s JOIN party p ON p.id=s.partner_id JOIN lot l ON l.id=s.lot_id
   JOIN product g ON g.id=l.product_id JOIN party owner ON owner.id=l.owner_id
  ORDER BY group_open DESC,group_no DESC,s.id ASC LIMIT 500`, roles: ['accountant', 'warehouse'] },
    shipmentResults: { sql: `SELECT r.id,r.shipment_id,r.work_day,p.name partner,r.sold_g,r.returned_g,r.loss_g,
   r.proceeds,r.fee,r.proceeds-r.fee AS net,
   r.sold_cost,r.loss_cost,r.returned_cost,
   (r.proceeds-r.fee-r.sold_cost-r.loss_cost) AS purchase_result,r.before_g,r.remaining_g,r.note
   FROM shipment_result r JOIN shipment s ON s.id=r.shipment_id JOIN party p ON p.id=s.partner_id
   ORDER BY r.id DESC LIMIT 500`, roles: ['accountant'] },
    journal: { sql: 'SELECT j.id,j.source,j.ref,j.note,j.created_at,sum(l.debit) debit,sum(l.credit) credit FROM journal j JOIN journal_line l ON l.journal_id=j.id GROUP BY j.id ORDER BY j.id DESC LIMIT 500', roles: ['accountant'] },
    balances: { sql: "SELECT account,p.id party_id,p.name party,sum(j.debit) debit,sum(j.credit) credit,sum(j.debit-j.credit) balance FROM journal_line j LEFT JOIN party p ON p.id=j.party_id GROUP BY account,p.id,p.name ORDER BY account,p.name", roles: ['accountant'] },
    adjustments: { sql: "SELECT a.*, il.invoice_id,p.name buyer FROM adjustment a JOIN invoice_line il ON il.id=a.return_line_id JOIN invoice i ON i.id=il.invoice_id JOIN party p ON p.id=i.buyer_id ORDER BY a.id DESC LIMIT 500", roles: ['accountant'] },
    cashboxes: { sql: 'SELECT c.id,c.name,s.id shift_id,s.opened_at FROM cashbox c LEFT JOIN shift_state s ON s.cashbox_id=c.id AND s.closed_at IS NULL ORDER BY c.name', roles: ['accountant', 'seller'] },
    transfers: { sql: 'SELECT t.*,f.name from_box,d.name to_box FROM cash_transfer t JOIN shift_state sf ON sf.id=t.from_shift JOIN shift_state st ON st.id=t.to_shift JOIN cashbox f ON f.id=sf.cashbox_id JOIN cashbox d ON d.id=st.cashbox_id ORDER BY t.id DESC LIMIT 500', roles: ['accountant'] },
    days: { sql: "SELECT d.*,u.username FROM market_day d JOIN app_user u ON u.id=d.actor WHERE d.reopened_at IS NULL ORDER BY day DESC LIMIT 500", roles: ['accountant'] },
    users: { sql: 'SELECT id,username,role,active,display_name FROM app_user ORDER BY id', roles: [] }
};
const settlementCoverage = `SELECT count(*) FILTER(WHERE sl.settlement_id IS NULL AND il.amount>il.returned_amount)::text AS open_sale_lines,
 count(*) FILTER(WHERE sl.settlement_id IS NOT NULL)::text AS settled_sale_lines
 FROM invoice_line il LEFT JOIN settlement_line sl ON sl.line_id=il.id WHERE `;
export const consignmentCaseCoverageQuery = settlementCoverage +
    'EXISTS (SELECT 1 FROM consignment_manifest_lot m WHERE m.manifest_id=$1 AND m.lot_id=il.lot_id)';
export const consignmentLotCoverageQuery = settlementCoverage + 'il.lot_id=$1';
export const consignmentCaseQuery = consignmentCaseProjection + ' AND h.id=$1';
export const consignmentCaseLotsQuery = `SELECT l.id,l.lot_ref,l.remaining_g,l.initial_g,p.name AS product,w.name AS warehouse
 FROM consignment_manifest_lot c JOIN lot l ON l.id=c.lot_id JOIN product p ON p.id=l.product_id
 JOIN warehouse w ON w.id=l.warehouse_id WHERE c.manifest_id=$1 ORDER BY l.id`;
export const consignmentLotQuery = lotProjection + " WHERE l.kind='consignment' AND l.id=$1";
export const consignmentLotSalesQuery = `SELECT il.id,il.invoice_id,i.work_day,i.consignment_batch_id,il.lot_id,il.product_label AS product,COALESCE(NULLIF(i.buyer_label,''),b.name) buyer,
 (il.grams-il.returned_g)::text net_g,(il.amount-il.returned_amount)::text net_amount,sl.settlement_id,
 CASE WHEN b.is_cash_customer OR i.received=i.total THEN 'full_cash'
 WHEN i.received+i.bank_received=0 THEN 'on_credit'
 WHEN i.received+i.bank_received<i.total THEN 'part_paid' ELSE 'full_non_cash' END AS payment_type
 FROM invoice_line il JOIN invoice i ON i.id=il.invoice_id JOIN party b ON b.id=i.buyer_id
 LEFT JOIN settlement_line sl ON sl.line_id=il.id
 WHERE il.lot_id=$1 AND ($2::bigint IS NULL OR i.actor=$2)
 ORDER BY il.id DESC LIMIT 100`;
export const consignmentCaseSalesQuery = consignmentLotSalesQuery.replace('il.lot_id=$1', 'EXISTS(SELECT 1 FROM consignment_manifest_lot c WHERE c.manifest_id=$1 AND c.lot_id=il.lot_id)');
export const invoiceHeaderQuery = 'SELECT i.*,p.is_cash_customer,coalesce(nullif(i.buyer_label,left(p.name,0)),p.name) buyer FROM invoice i JOIN party p ON p.id=i.buyer_id WHERE i.id=$1 AND ($2::bigint IS NULL OR i.actor=$2)';
export function visibleInvoiceHeader(header, role) {
    const { prior_receivable, ...rest } = header;
    return ['accountant', 'admin'].includes(role) ? { ...rest, prior_receivable } : rest;
}
export const invoiceLinesQuery = 'SELECT id,product_label,lot_id,grams,price,amount,discount,returned_g,returned_amount,weight_mode,gross_g,tare_g FROM invoice_line WHERE invoice_id=$1 ORDER BY id';
export const journalDetailQuery = 'SELECT j.*,p.name party,b.label AS bank_label FROM journal_line j LEFT JOIN party p ON p.id=j.party_id LEFT JOIN bank_account b ON b.id=j.bank_account_id WHERE j.journal_id=$1 ORDER BY j.id';
