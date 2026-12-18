ALTER TABLE shipment
 ADD COLUMN group_root_id bigint REFERENCES shipment(id),
 ADD COLUMN vehicle_plate text NOT NULL DEFAULT '',
 ADD COLUMN send_note text NOT NULL DEFAULT '',
 ADD CONSTRAINT shipment_not_own_group CHECK(group_root_id IS NULL OR group_root_id <> id);
CREATE INDEX shipment_group_root_idx ON shipment(group_root_id) WHERE group_root_id IS NOT NULL;
