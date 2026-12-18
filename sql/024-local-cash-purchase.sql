ALTER TABLE payment
 ADD COLUMN purchase_lot_id bigint REFERENCES lot,
 ADD CONSTRAINT payment_purchase_lot_scope CHECK (
   purchase_lot_id IS NULL OR (kind='pay' AND method='cash' AND shift_id IS NOT NULL AND invoice_id IS NULL)
 );
CREATE UNIQUE INDEX payment_purchase_lot_once ON payment(purchase_lot_id) WHERE purchase_lot_id IS NOT NULL;
ALTER TABLE lot
 ADD COLUMN purchase_unit_rate bigint,
 ADD CONSTRAINT lot_purchase_rate_scope CHECK (
   purchase_unit_rate IS NULL OR (kind='owned' AND purchase_unit_rate>0)
 );
