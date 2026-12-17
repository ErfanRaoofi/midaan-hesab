-- Immutable declarations of terms only. This migration posts nothing to any ledger.
CREATE FUNCTION valid_partnership_shares(shares jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
  item jsonb;
  party_key text;
  ids text[] := ARRAY[]::text[];
  share int;
  total int := 0;
BEGIN
  IF jsonb_typeof(shares) <> 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(shares) NOT BETWEEN 2 AND 40 THEN RETURN false; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(shares) LOOP
    IF jsonb_typeof(item) <> 'object'
      OR coalesce(jsonb_typeof(item->'party_id'),'') <> 'string'
      OR coalesce(jsonb_typeof(item->'party_name'),'') <> 'string'
      OR coalesce(jsonb_typeof(item->'share_bp'),'') <> 'number'
    THEN RETURN false; END IF;
    party_key := item->>'party_id';
    IF party_key !~ '^[1-9][0-9]{0,15}$'
      OR party_key::numeric > 9007199254740991
      OR party_key=ANY(ids)
      OR length(btrim(item->>'party_name')) NOT BETWEEN 1 AND 250
      OR (item->>'share_bp') !~ '^[1-9][0-9]{0,3}$'
    THEN RETURN false; END IF;
    share := (item->>'share_bp')::int;
    ids := array_append(ids,party_key);
    total := total+share;
  END LOOP;
  RETURN total=10000;
END;
$$;

CREATE TABLE partnership_terms(
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  agreement_code text NOT NULL CHECK(agreement_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$' AND agreement_code=upper(agreement_code)),
  agreement_title text NOT NULL CHECK(length(btrim(agreement_title)) BETWEEN 1 AND 100),
  effective_on date NOT NULL,
  -- Human-authored reference/terms; intentionally non-executable.
  terms_note text NOT NULL CHECK(length(btrim(terms_note)) BETWEEN 1 AND 4000),
  shares jsonb NOT NULL CHECK(valid_partnership_shares(shares)),
  created_by bigint NOT NULL REFERENCES app_user,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(agreement_code,effective_on)
);

CREATE FUNCTION prevent_partnership_terms_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Partnership terms are append-only.' USING ERRCODE='23514';
END;
$$;

CREATE TRIGGER partnership_terms_immutable
BEFORE UPDATE OR DELETE ON partnership_terms
FOR EACH ROW EXECUTE FUNCTION prevent_partnership_terms_mutation();
