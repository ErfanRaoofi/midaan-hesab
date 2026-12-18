CREATE TABLE cash_bank_deposit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 shift_id bigint NOT NULL REFERENCES shift_state,
 actor bigint NOT NULL REFERENCES app_user,
 account_id bigint NOT NULL REFERENCES bank_account,
 receipt_ref text NOT NULL CHECK(receipt_ref ~ '^[A-Z0-9][A-Z0-9./_-]{0,63}$'),
 amount bigint NOT NULL CHECK(amount>0),
 note text NOT NULL DEFAULT '',
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(account_id,receipt_ref)
);
CREATE INDEX cash_bank_deposit_shift ON cash_bank_deposit(shift_id);
CREATE UNIQUE INDEX journal_cash_bank_deposit_once ON journal(ref) WHERE source='cash_bank_deposit';
