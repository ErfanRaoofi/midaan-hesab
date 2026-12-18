ALTER TABLE intake_manifest ADD COLUMN IF NOT EXISTS truck_gross_g bigint;
ALTER TABLE intake_manifest ADD COLUMN IF NOT EXISTS truck_tare_g bigint;
ALTER TABLE intake_manifest ADD COLUMN IF NOT EXISTS declared_freight_rial bigint;
ALTER TABLE intake_manifest ADD CONSTRAINT manifest_truck_weights CHECK (
 (truck_gross_g IS NULL AND truck_tare_g IS NULL) OR
 (truck_gross_g IS NOT NULL AND truck_tare_g IS NOT NULL AND truck_tare_g>0 AND
 truck_gross_g>truck_tare_g AND truck_gross_g<=1000000000000)
);
ALTER TABLE intake_manifest ADD CONSTRAINT manifest_declared_freight CHECK (
 declared_freight_rial IS NULL OR declared_freight_rial BETWEEN 0 AND 9007199254740991
);
