CREATE TABLE commission_rule(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id bigint NOT NULL REFERENCES party,
  label text NOT NULL CHECK(length(btrim(label)) BETWEEN 1 AND 100),
  effective_on date NOT NULL,
  rate_bp integer NOT NULL CHECK(rate_bp BETWEEN 0 AND 10000),
  actor bigint NOT NULL REFERENCES app_user,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id,effective_on),
  UNIQUE(id,owner_id)
);

ALTER TABLE settlement ADD COLUMN commission_rule_id bigint;
-- Owner consistency is also enforced in the database, not just during UI selection.
ALTER TABLE settlement ADD CONSTRAINT settlement_commission_rule_owner
  FOREIGN KEY(commission_rule_id,owner_id) REFERENCES commission_rule(id,owner_id);
