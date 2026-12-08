-- Immutable per-seller item snapshots; no customer/payment data is copied.
CREATE TABLE seller_fulfillments (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  seller_id text NOT NULL REFERENCES seller_accounts(id),
  items text NOT NULL,
  status text NOT NULL CHECK (status IN ('pending','shipped','delivered','cancelled')),
  carrier text,
  tracking_number text,
  tracking_url text,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  UNIQUE (order_id, seller_id)
);
CREATE INDEX seller_fulfillments_owner_idx ON seller_fulfillments (seller_id, created_at DESC);
