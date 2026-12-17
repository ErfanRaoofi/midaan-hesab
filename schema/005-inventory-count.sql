CREATE TABLE inventory_count(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 lot_id bigint NOT NULL REFERENCES lot,
 product_id bigint NOT NULL REFERENCES product,
 owner_id bigint NOT NULL REFERENCES party,
 warehouse_id bigint NOT NULL REFERENCES warehouse,
 actor bigint NOT NULL REFERENCES app_user,
 previous_g bigint NOT NULL CHECK(previous_g>=0),
 measured_g bigint NOT NULL CHECK(measured_g>=0),
 difference_g bigint GENERATED ALWAYS AS (measured_g-previous_g) STORED,
 reason text NOT NULL CHECK(char_length(btrim(reason)) BETWEEN 1 AND 250),
 work_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Tehran')::date),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inventory_count_lot_history ON inventory_count(lot_id,id DESC);
