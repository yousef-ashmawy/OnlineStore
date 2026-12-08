CREATE TABLE seller_bosta_tracking (
  fulfillment_id text PRIMARY KEY REFERENCES seller_bosta_bookings(fulfillment_id) ON DELETE CASCADE,
  tracking_number text NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  last_sync_at timestamptz,
  next_attempt_at timestamptz NOT NULL,
  provider_updated_at timestamptz,
  state_code integer,
  result text NOT NULL CHECK (result IN ('checking', 'checked', 'attention', 'unknown_state', 'stale', 'unavailable', 'unverified', 'rate_limited', 'unauthorized')),
  failures integer NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 12)
);

CREATE INDEX seller_bosta_tracking_attempt_idx ON seller_bosta_tracking (last_attempt_at);
CREATE INDEX seller_bosta_tracking_number_idx ON seller_bosta_bookings (tracking_number) WHERE state='booked';
