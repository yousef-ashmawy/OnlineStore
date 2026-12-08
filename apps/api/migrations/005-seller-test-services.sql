-- Local, opt-in simulations only. These records never represent real bookings or transfers.
CREATE TABLE test_courier_bookings (
  id text PRIMARY KEY,
  fulfillment_id text NOT NULL UNIQUE REFERENCES seller_fulfillments(id),
  tracking_number text NOT NULL UNIQUE,
  created_at text NOT NULL
);
CREATE TABLE test_seller_payouts (
  id text PRIMARY KEY,
  fulfillment_id text NOT NULL UNIQUE REFERENCES seller_fulfillments(id),
  order_id text NOT NULL REFERENCES orders(id),
  seller_id text NOT NULL REFERENCES seller_accounts(id),
  amount_piasters bigint NOT NULL CHECK (amount_piasters > 0),
  status text NOT NULL CHECK (status IN ('simulated','held')),
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX test_seller_payouts_owner_idx ON test_seller_payouts (seller_id, created_at DESC);
