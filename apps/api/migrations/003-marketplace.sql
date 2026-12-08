-- Existing products remain platform-owned. Seller ownership is immutable here.
CREATE TABLE seller_accounts (
  id text PRIMARY KEY,
  user_id text NOT NULL UNIQUE REFERENCES users(id),
  name text NOT NULL,
  status text NOT NULL CHECK (status IN ('active', 'suspended')),
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE TABLE seller_products (
  product_id text PRIMARY KEY REFERENCES products(id),
  seller_id text NOT NULL REFERENCES seller_accounts(id)
);
CREATE INDEX seller_products_seller_idx ON seller_products (seller_id, product_id);
