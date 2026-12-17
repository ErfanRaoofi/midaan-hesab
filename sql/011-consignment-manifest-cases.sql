-- A current lot may descend from a manifest line after a partial warehouse move.
CREATE VIEW consignment_manifest_lot AS
 WITH RECURSIVE linked(manifest_id,lot_id) AS (
  SELECT manifest_id,lot_id FROM intake_manifest_line WHERE kind='consignment'
  UNION ALL
  SELECT p.manifest_id,l.id FROM linked p JOIN lot l ON l.parent_lot_id=p.lot_id WHERE l.kind='consignment'
 )
 SELECT manifest_id,lot_id FROM linked;
CREATE INDEX lot_parent_lookup ON lot(parent_lot_id) WHERE parent_lot_id IS NOT NULL;

ALTER TABLE consignment_sale_batch ADD COLUMN manifest_id bigint REFERENCES intake_manifest;
ALTER TABLE consignment_sale_batch ALTER COLUMN lot_id DROP NOT NULL;
ALTER TABLE consignment_sale_batch ADD CONSTRAINT consignment_batch_has_one_scope
 CHECK ((lot_id IS NULL) <> (manifest_id IS NULL));

ALTER TABLE settlement ADD COLUMN consignment_manifest_id bigint REFERENCES intake_manifest;
ALTER TABLE settlement ADD CONSTRAINT settlement_single_consignment_scope
 CHECK (consignment_lot_id IS NULL OR consignment_manifest_id IS NULL);
