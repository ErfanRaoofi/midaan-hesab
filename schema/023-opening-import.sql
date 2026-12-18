ALTER TABLE cheque
 ADD COLUMN opening_journal_id bigint REFERENCES journal,
 ADD COLUMN opening_bank_account_id bigint REFERENCES bank_account,
 ADD CONSTRAINT cheque_opening_bank_scope CHECK (
   opening_bank_account_id IS NULL OR (opening_journal_id IS NOT NULL AND direction='out' AND chequebook_id IS NULL)
 );
CREATE INDEX cheque_opening_journal_idx ON cheque(opening_journal_id) WHERE opening_journal_id IS NOT NULL;
