-- Immutable checkout snapshots. A separate null-seller row represents the
-- platform's share; historical orders are deliberately not backfilled.
CREATE TABLE shipment_allocations (
  id text PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  seller_id text REFERENCES seller_accounts(id),
  fulfillment_id text UNIQUE REFERENCES seller_fulfillments(id),
  merchandise_piasters bigint NOT NULL CHECK (merchandise_piasters > 0),
  delivery_piasters bigint NOT NULL CHECK (delivery_piasters >= 0),
  total_piasters bigint NOT NULL CHECK (total_piasters = merchandise_piasters + delivery_piasters),
  created_at text NOT NULL,
  CHECK ((seller_id IS NULL AND fulfillment_id IS NULL) OR (seller_id IS NOT NULL AND fulfillment_id IS NOT NULL)),
  UNIQUE (order_id,seller_id)
);
CREATE UNIQUE INDEX shipment_allocations_platform_order_idx ON shipment_allocations(order_id) WHERE seller_id IS NULL;
CREATE TABLE platform_fulfillments (
  order_id text PRIMARY KEY REFERENCES orders(id),
  status text NOT NULL CHECK (status IN ('pending','shipped','delivered','cancelled')),
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE shipment_allocation_reviews (
  order_id text PRIMARY KEY REFERENCES orders(id),
  reviewed_by text NOT NULL REFERENCES users(id),
  total_piasters bigint NOT NULL CHECK (total_piasters > 0),
  policy text NOT NULL CHECK (policy = 'platform_collects_per_shipment'),
  reviewed_at text NOT NULL
);
CREATE FUNCTION prevent_shipment_allocation_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Shipment allocation snapshots and reviews are immutable'; END;
$$;
CREATE TRIGGER shipment_allocations_immutable BEFORE UPDATE OR DELETE ON shipment_allocations FOR EACH ROW EXECUTE FUNCTION prevent_shipment_allocation_mutation();
CREATE TRIGGER shipment_reviews_immutable BEFORE UPDATE OR DELETE ON shipment_allocation_reviews FOR EACH ROW EXECUTE FUNCTION prevent_shipment_allocation_mutation();
