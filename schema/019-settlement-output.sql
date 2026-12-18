CREATE VIEW consignment_only_settlement AS
SELECT s.id FROM settlement s
WHERE EXISTS(SELECT 1 FROM settlement_line sl WHERE sl.settlement_id=s.id)
  AND NOT EXISTS(
   SELECT 1 FROM settlement_line sl JOIN invoice_line il ON il.id=sl.line_id JOIN lot l ON l.id=il.lot_id
   WHERE sl.settlement_id=s.id AND l.kind<>'consignment');

CREATE TABLE settlement_output_batch(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 actor bigint NOT NULL REFERENCES app_user,
 channel text NOT NULL CHECK(channel IN('paper','pdf')),
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE settlement_output_item(
 batch_id bigint NOT NULL REFERENCES settlement_output_batch,
 settlement_id bigint NOT NULL REFERENCES settlement,
 PRIMARY KEY(batch_id,settlement_id)
);
CREATE INDEX settlement_output_history ON settlement_output_item(settlement_id,batch_id DESC);
