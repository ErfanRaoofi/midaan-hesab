ALTER TABLE shipment
 ADD COLUMN direct_purchase boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT shipment_direct_purchase_kind CHECK(NOT direct_purchase OR kind='consignment');

ALTER TABLE shipment_result
 ADD COLUMN sold_cost bigint CHECK(sold_cost>=0),
 ADD COLUMN loss_cost bigint CHECK(loss_cost>=0),
 ADD COLUMN returned_cost bigint CHECK(returned_cost>=0),
 ADD COLUMN returned_lot_id bigint REFERENCES lot,
 ADD CONSTRAINT shipment_result_cost_fields CHECK(
  (sold_cost IS NULL AND loss_cost IS NULL AND returned_cost IS NULL AND returned_lot_id IS NULL)
  OR (sold_cost IS NOT NULL AND loss_cost IS NOT NULL AND returned_cost IS NOT NULL
      AND ((returned_g>0)=(returned_lot_id IS NOT NULL))));
