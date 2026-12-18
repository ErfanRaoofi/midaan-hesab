CREATE TABLE party_transfer (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 invoice_id bigint NOT NULL REFERENCES invoice,
 debtor_id bigint NOT NULL REFERENCES party,
 creditor_id bigint NOT NULL REFERENCES party,
 reference text NOT NULL CHECK(reference ~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$'),
 amount bigint NOT NULL CHECK(amount>0),
 actor bigint NOT NULL REFERENCES app_user,
 note text NOT NULL,
 correction_journal_id bigint REFERENCES journal,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(debtor_id<>creditor_id)
);
CREATE UNIQUE INDEX party_transfer_active_ref ON party_transfer(invoice_id,creditor_id,reference) WHERE correction_journal_id IS NULL;
CREATE INDEX party_transfer_invoice ON party_transfer(invoice_id);
CREATE UNIQUE INDEX journal_party_transfer_once ON journal(ref) WHERE source='party_transfer';

ALTER TABLE cash_bank_deposit
 ADD COLUMN correction_journal_id bigint REFERENCES journal,
 DROP CONSTRAINT cash_bank_deposit_account_id_receipt_ref_key;
CREATE UNIQUE INDEX cash_bank_deposit_active_ref ON cash_bank_deposit(account_id,receipt_ref) WHERE correction_journal_id IS NULL;

CREATE TABLE journal_correction (
 original_journal_id bigint PRIMARY KEY REFERENCES journal,
 inverse_journal_id bigint NOT NULL UNIQUE REFERENCES journal,
 deposit_id bigint UNIQUE REFERENCES cash_bank_deposit,
 transfer_id bigint UNIQUE REFERENCES party_transfer,
 actor bigint NOT NULL REFERENCES app_user,
 reason text NOT NULL CHECK(length(btrim(reason))>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((deposit_id IS NULL)<>(transfer_id IS NULL)),
 CHECK(original_journal_id<>inverse_journal_id)
);
CREATE VIEW active_party_transfer AS
SELECT t.* FROM party_transfer t
WHERE NOT EXISTS(SELECT 1 FROM journal_correction c WHERE c.transfer_id=t.id);
