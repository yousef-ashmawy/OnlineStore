CREATE TABLE platform_bosta_tracking (
  LIKE seller_bosta_tracking INCLUDING DEFAULTS INCLUDING CONSTRAINTS INCLUDING INDEXES
);
ALTER TABLE platform_bosta_tracking RENAME COLUMN fulfillment_id TO order_id;
ALTER TABLE platform_bosta_tracking ADD FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
CREATE INDEX platform_bosta_tracking_number_idx ON bosta_bookings (tracking_number) WHERE state='booked';
