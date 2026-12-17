CREATE TABLE consignment_sale_batch (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 lot_id bigint NOT NULL REFERENCES lot,
 actor bigint NOT NULL REFERENCES app_user,
 work_day date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE invoice ADD COLUMN consignment_batch_id bigint REFERENCES consignment_sale_batch;
ALTER TABLE invoice ADD COLUMN consignment_batch_row smallint;
ALTER TABLE invoice ADD CONSTRAINT invoice_consignment_batch_pair CHECK (
 (consignment_batch_id IS NULL AND consignment_batch_row IS NULL)
 OR (consignment_batch_id IS NOT NULL AND consignment_batch_row IS NOT NULL AND consignment_batch_row BETWEEN 1 AND 30)
);
CREATE UNIQUE INDEX invoice_consignment_batch_row ON invoice(consignment_batch_id,consignment_batch_row)
 WHERE consignment_batch_id IS NOT NULL;
