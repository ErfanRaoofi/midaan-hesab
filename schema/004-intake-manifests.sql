CREATE TABLE IF NOT EXISTS intake_manifest(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 waybill_ref text NOT NULL CHECK(btrim(waybill_ref) <> '' AND char_length(waybill_ref)<=64),
 owner_id bigint NOT NULL REFERENCES party,
 owner_label text NOT NULL,
 warehouse_id bigint NOT NULL REFERENCES warehouse,
 warehouse_label text NOT NULL,
 origin text NOT NULL DEFAULT '',
 vehicle text NOT NULL DEFAULT '',
 carrier text NOT NULL DEFAULT '',
 note text NOT NULL DEFAULT '',
 actor bigint NOT NULL REFERENCES app_user,
 work_day date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Tehran')::date),
 created_at timestamptz NOT NULL DEFAULT now()
);
-- PostgreSQL resolves these definitions in the selected tenant schema.
CREATE UNIQUE INDEX IF NOT EXISTS intake_manifest_waybill_unique ON intake_manifest ((lower(waybill_ref)));
CREATE INDEX IF NOT EXISTS intake_manifest_by_day ON intake_manifest(work_day DESC,id DESC);

CREATE TABLE IF NOT EXISTS intake_manifest_line(
 manifest_id bigint NOT NULL REFERENCES intake_manifest,
 line_no smallint NOT NULL CHECK(line_no BETWEEN 1 AND 50),
 lot_id bigint NOT NULL UNIQUE REFERENCES lot,
 product_id bigint NOT NULL REFERENCES product,
 product_label text NOT NULL,
 kind text NOT NULL CHECK(kind IN('consignment','owned','partnership')),
 weight_mode text NOT NULL CHECK(weight_mode IN('net','gross_tare')),
 net_g bigint NOT NULL CHECK(net_g BETWEEN 1 AND 1000000000000),
 gross_g bigint,
 tare_g bigint,
 recorded_cost bigint NOT NULL DEFAULT 0 CHECK(recorded_cost>=0),
 unit_rate bigint CHECK(unit_rate>0),
 note text NOT NULL DEFAULT '',
 PRIMARY KEY(manifest_id,line_no),
 CHECK(
  (weight_mode='net' AND gross_g IS NULL AND tare_g IS NULL)
  OR (weight_mode='gross_tare' AND gross_g IS NOT NULL AND tare_g IS NOT NULL
      AND gross_g BETWEEN 1 AND 1000000000000 AND tare_g>=0 AND gross_g>tare_g AND net_g=gross_g-tare_g)
 ),
 CHECK((kind='owned' AND recorded_cost>0) OR (kind<>'owned' AND recorded_cost=0 AND unit_rate IS NULL))
);
