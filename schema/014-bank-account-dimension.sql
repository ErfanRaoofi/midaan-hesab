CREATE TABLE bank_account (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 label text NOT NULL CHECK(btrim(label) <> '' AND char_length(label)<=80),
 bank_name text NOT NULL DEFAULT '' CHECK(char_length(bank_name)<=80),
 code text NOT NULL CHECK(code ~ '^[A-Z0-9][A-Z0-9._-]{0,29}$') UNIQUE,
 active boolean NOT NULL DEFAULT true,
 created_by bigint NOT NULL REFERENCES app_user,
 created_at timestamptz NOT NULL DEFAULT now()
);

-- Keep earlier entries NULL; no bank affiliation is inferred from free text.
ALTER TABLE journal_line ADD COLUMN bank_account_id bigint REFERENCES bank_account;
ALTER TABLE journal_line ADD CONSTRAINT bank_dimension_only_on_bank CHECK (bank_account_id IS NULL OR account='bank');
CREATE INDEX journal_line_bank_scope ON journal_line(bank_account_id,journal_id) WHERE account='bank';
