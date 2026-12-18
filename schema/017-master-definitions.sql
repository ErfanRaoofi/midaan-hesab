CREATE TABLE IF NOT EXISTS measurement_unit(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 name text NOT NULL CHECK(length(btrim(name)) BETWEEN 1 AND 60)
);
CREATE UNIQUE INDEX IF NOT EXISTS measurement_unit_name_unique ON measurement_unit(lower(btrim(translate(name,'يكى','یکی'))));
INSERT INTO measurement_unit(name) VALUES ('کیلوگرم') ON CONFLICT DO NOTHING;
ALTER TABLE product ADD COLUMN IF NOT EXISTS unit_id bigint REFERENCES measurement_unit;
ALTER TABLE product ADD COLUMN IF NOT EXISTS description text NOT NULL DEFAULT '';
UPDATE product SET unit_id=(SELECT id FROM measurement_unit WHERE name='کیلوگرم') WHERE unit_id IS NULL;

ALTER TABLE party ADD COLUMN IF NOT EXISTS code text;
ALTER TABLE party ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '';
ALTER TABLE party ADD COLUMN IF NOT EXISTS business_roles text[] NOT NULL DEFAULT '{}';
ALTER TABLE party ADD CONSTRAINT party_business_roles CHECK (
  business_roles <@ ARRAY['buyer','owner','partner']::text[] AND array_position(business_roles,NULL) IS NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS party_code_unique ON party(upper(code)) WHERE code IS NOT NULL;

CREATE TABLE IF NOT EXISTS chequebook (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 bank_account_id bigint NOT NULL REFERENCES bank_account,
 code text NOT NULL CHECK(length(code) BETWEEN 1 AND 40),
 title text NOT NULL CHECK(length(title) BETWEEN 1 AND 80),
 leaf_first bigint NOT NULL CHECK(leaf_first>0),
 leaf_last bigint NOT NULL CHECK(leaf_last>=leaf_first AND leaf_last<=999999999999),
 UNIQUE(bank_account_id,code)
);
ALTER TABLE cheque ADD COLUMN IF NOT EXISTS chequebook_id bigint REFERENCES chequebook;
ALTER TABLE cheque ADD COLUMN IF NOT EXISTS book_leaf bigint;
ALTER TABLE cheque ADD CONSTRAINT cheque_book_pair CHECK (
 (chequebook_id IS NULL AND book_leaf IS NULL) OR
 (direction='out' AND chequebook_id IS NOT NULL AND book_leaf IS NOT NULL AND book_leaf>0)
);
CREATE UNIQUE INDEX IF NOT EXISTS cheque_book_leaf_unique ON cheque(chequebook_id,book_leaf) WHERE chequebook_id IS NOT NULL;

ALTER TABLE app_user ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '';
