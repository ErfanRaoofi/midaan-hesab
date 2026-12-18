CREATE TABLE bank_statement_row (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 bank_account_id bigint NOT NULL REFERENCES bank_account,
 statement_day date NOT NULL,
 reference text NOT NULL CHECK(btrim(reference) <> '' AND char_length(reference)<=100),
 direction text NOT NULL CHECK(direction IN('deposit','withdrawal')),
 amount bigint NOT NULL CHECK(amount>0),
 note text NOT NULL DEFAULT '' CHECK(char_length(note)<=250),
 recorded_by bigint NOT NULL REFERENCES app_user,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX bank_statement_row_reference_unique ON bank_statement_row(bank_account_id,(lower(reference)));
CREATE INDEX bank_statement_row_account_day ON bank_statement_row(bank_account_id,statement_day,id);

CREATE TABLE bank_statement_match (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 statement_id bigint NOT NULL REFERENCES bank_statement_row,
 journal_line_id bigint NOT NULL REFERENCES journal_line,
 linked_by bigint NOT NULL REFERENCES app_user,
 linked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reversed_by bigint REFERENCES app_user,
 reversed_at timestamptz,
 reversal_reason text CHECK (reversal_reason IS NULL OR (btrim(reversal_reason)<>'' AND char_length(reversal_reason)<=250)),
 CHECK ((reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL)
 OR (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND reversal_reason IS NOT NULL AND reversed_at>=linked_at))
);
CREATE UNIQUE INDEX bank_statement_match_row_active ON bank_statement_match(statement_id) WHERE reversed_at IS NULL;
CREATE UNIQUE INDEX bank_statement_match_journal_active ON bank_statement_match(journal_line_id) WHERE reversed_at IS NULL;
CREATE INDEX bank_statement_match_history ON bank_statement_match(statement_id,id DESC);

CREATE FUNCTION prevent_bank_statement_row_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'bank statement rows are immutable' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER bank_statement_row_immutable BEFORE UPDATE OR DELETE ON bank_statement_row
FOR EACH ROW EXECUTE FUNCTION prevent_bank_statement_row_mutation();

CREATE FUNCTION protect_bank_statement_match_audit() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN
  RAISE EXCEPTION 'bank statement matches are not deleted' USING ERRCODE='23514';
 ELSIF TG_OP='UPDATE' THEN
  IF OLD.reversed_at IS NOT NULL OR NEW.reversed_at IS NULL
     OR (NEW.id,NEW.statement_id,NEW.journal_line_id,NEW.linked_by,NEW.linked_at)
        IS DISTINCT FROM (OLD.id,OLD.statement_id,OLD.journal_line_id,OLD.linked_by,OLD.linked_at)
  THEN RAISE EXCEPTION 'bank statement match history is immutable except for first reversal' USING ERRCODE='23514';
  END IF;
 ELSE
  IF NEW.reversed_at IS NOT NULL OR NOT EXISTS(
   SELECT 1 FROM bank_statement_row s JOIN journal_line l
   ON l.id=NEW.journal_line_id AND l.account='bank' AND l.bank_account_id=s.bank_account_id
   WHERE s.id=NEW.statement_id
   AND ((s.direction='deposit' AND l.debit=s.amount AND l.credit=0)
     OR (s.direction='withdrawal' AND l.credit=s.amount AND l.debit=0))
  ) THEN
   RAISE EXCEPTION 'bank statement match requires the same bank account, direction and amount' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER bank_statement_match_guard BEFORE INSERT OR UPDATE OR DELETE ON bank_statement_match
FOR EACH ROW EXECUTE FUNCTION protect_bank_statement_match_audit();
