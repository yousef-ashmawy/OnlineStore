ALTER TABLE orders ADD COLUMN production_checkout boolean NOT NULL DEFAULT false;

CREATE TABLE seller_payouts (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  fulfillment_id text NOT NULL UNIQUE REFERENCES seller_fulfillments(id),
  seller_id text NOT NULL REFERENCES seller_accounts(id),
  amount_piasters bigint NOT NULL CHECK (amount_piasters BETWEEN 100 AND 6000000),
  collection_reference text NOT NULL,
  recipient_fingerprint text NOT NULL,
  revision text NOT NULL,
  status text NOT NULL CHECK (status IN ('prepared','submitting','pending','review','succeeded','failed','held')),
  provider_reference text UNIQUE,
  settlement_review_required boolean NOT NULL DEFAULT false,
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE INDEX seller_payouts_owner_idx ON seller_payouts (seller_id, created_at DESC);
