-- The platform must explicitly configure a verified Bosta pickup per seller.
CREATE TABLE seller_bosta_locations (
  seller_id text PRIMARY KEY REFERENCES seller_accounts(id),
  business_location_id text NOT NULL,
  verified_by text NOT NULL REFERENCES users(id),
  verified_at text NOT NULL
);
-- A durable record exists before submission to prevent duplicate live bookings.
CREATE TABLE seller_bosta_bookings (
  fulfillment_id text PRIMARY KEY REFERENCES seller_fulfillments(id),
  state text NOT NULL CHECK (state IN ('submitting','booked','needs_review','not_booked')),
  tracking_number text,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
