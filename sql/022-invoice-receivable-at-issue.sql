ALTER TABLE invoice
 ADD COLUMN prior_receivable numeric(38,0),
 ADD CONSTRAINT invoice_prior_receivable_requires_due CHECK (
  prior_receivable IS NULL OR total > received + bank_received);
