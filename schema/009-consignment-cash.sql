ALTER TABLE party ADD COLUMN is_cash_customer boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_cash_customer ON party(is_cash_customer) WHERE is_cash_customer;
ALTER TABLE party ADD CONSTRAINT cash_customer_internal CHECK (NOT is_cash_customer OR NOT active);

ALTER TABLE adjustment ADD COLUMN refund_shift_id bigint REFERENCES shift_state;
CREATE INDEX adjustment_refund_shift ON adjustment(refund_shift_id) WHERE refund_shift_id IS NOT NULL;
CREATE INDEX invoice_line_by_lot ON invoice_line(lot_id,id);
ALTER TABLE settlement ADD COLUMN consignment_lot_id bigint REFERENCES lot;
