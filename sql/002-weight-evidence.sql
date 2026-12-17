ALTER TABLE invoice_line ADD COLUMN weight_mode text NOT NULL DEFAULT 'net';
ALTER TABLE invoice_line ADD COLUMN gross_g bigint;
ALTER TABLE invoice_line ADD COLUMN tare_g bigint;
ALTER TABLE invoice_line ADD CONSTRAINT invoice_weight_evidence CHECK (
  (weight_mode='net' AND gross_g IS NULL AND tare_g IS NULL)
  OR
  (weight_mode='gross_tare' AND gross_g IS NOT NULL AND tare_g IS NOT NULL
   AND tare_g>=0 AND gross_g>tare_g AND grams=gross_g-tare_g)
);
