ALTER TABLE shipment ADD COLUMN loss_g bigint NOT NULL DEFAULT 0;
ALTER TABLE shipment ADD CONSTRAINT shipment_weight_reconciles
 CHECK (loss_g >= 0 AND sold_g + returned_g + loss_g <= grams);

CREATE TABLE shipment_result (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 shipment_id bigint NOT NULL REFERENCES shipment,
 actor bigint NOT NULL REFERENCES app_user,
 sold_g bigint NOT NULL CHECK (sold_g >= 0),
 returned_g bigint NOT NULL CHECK (returned_g >= 0),
 loss_g bigint NOT NULL CHECK (loss_g >= 0),
 proceeds bigint NOT NULL CHECK (proceeds >= 0),
 fee bigint NOT NULL CHECK (fee BETWEEN 0 AND proceeds),
 before_g bigint NOT NULL CHECK (before_g > 0),
 remaining_g bigint NOT NULL CHECK (remaining_g >= 0),
 note text NOT NULL DEFAULT '',
 work_day date NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK (before_g > remaining_g AND before_g = remaining_g + sold_g + returned_g + loss_g),
 CHECK ((sold_g = 0) = (proceeds = 0)),
 CHECK (loss_g = 0 OR btrim(note) <> '')
);
CREATE INDEX shipment_result_shipment ON shipment_result(shipment_id,id);
