-- An administrative, append-only link. No journal/settlement/stock record is written.
CREATE TABLE partnership_lot_terms(
  root_lot_id bigint PRIMARY KEY REFERENCES lot,
  terms_id bigint NOT NULL REFERENCES partnership_terms,
  assigned_by bigint NOT NULL REFERENCES app_user,
  assigned_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION validate_partnership_lot_terms() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  origin lot%ROWTYPE;
  terms partnership_terms%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'A partnership lot assignment is append-only.' USING ERRCODE='23514';
  END IF;
  SELECT * INTO origin FROM lot WHERE id=NEW.root_lot_id FOR SHARE;
  IF NOT FOUND OR origin.kind <> 'partnership' OR origin.parent_lot_id IS NOT NULL THEN
    RAISE EXCEPTION 'Assignment needs a canonical partnership lot.' USING ERRCODE='23514';
  END IF;
  SELECT * INTO terms FROM partnership_terms WHERE id=NEW.terms_id;
  IF NOT FOUND
    OR terms.effective_on > (origin.created_at AT TIME ZONE 'Asia/Tehran')::date
    OR NOT (terms.shares @> jsonb_build_array(jsonb_build_object('party_id',origin.owner_id::text))) THEN
    RAISE EXCEPTION 'Terms must include the root owner and be effective at intake.' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER partnership_lot_terms_immutable
BEFORE INSERT OR UPDATE OR DELETE ON partnership_lot_terms
FOR EACH ROW EXECUTE FUNCTION validate_partnership_lot_terms();
