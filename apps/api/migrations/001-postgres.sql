-- Initial PostgreSQL schema. The application does not yet use this schema.
CREATE TABLE IF NOT EXISTS users (id text PRIMARY KEY, email text UNIQUE NOT NULL, name text NOT NULL, password_hash text NOT NULL, role text NOT NULL, created_at text NOT NULL, email_verified integer NOT NULL DEFAULT 0, delivery_address text NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS orders (id text PRIMARY KEY, access_token text NOT NULL, idempotency_key text UNIQUE NOT NULL, customer text NOT NULL, items text NOT NULL, subtotal bigint NOT NULL, status text NOT NULL, created_at text NOT NULL, user_id text, stock_reserved integer NOT NULL DEFAULT 0, egypt_quote text, shipment text, payment_method text NOT NULL DEFAULT 'cash_on_delivery');
CREATE TABLE IF NOT EXISTS sessions (token_hash text PRIMARY KEY, user_id text NOT NULL, expires_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS products (id text PRIMARY KEY, data text NOT NULL, stock integer NOT NULL CHECK (stock >= 0), active integer NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL);
CREATE TABLE IF NOT EXISTS audit_log (id text PRIMARY KEY, actor_id text NOT NULL, action text NOT NULL, target text NOT NULL, created_at text NOT NULL);
CREATE TABLE IF NOT EXISTS auth_tokens (token_hash text PRIMARY KEY, user_id text NOT NULL, purpose text NOT NULL, expires_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS auth_attempts (key text PRIMARY KEY, count integer NOT NULL, expires_at bigint NOT NULL);
CREATE TABLE IF NOT EXISTS notifications (id text PRIMARY KEY, recipient text NOT NULL, subject text NOT NULL, body text NOT NULL, status text NOT NULL, attempts integer NOT NULL, next_attempt bigint NOT NULL, created_at text NOT NULL);
CREATE TABLE IF NOT EXISTS bosta_bookings (order_id text PRIMARY KEY, state text NOT NULL, tracking_number text, created_at text NOT NULL, updated_at text NOT NULL);
CREATE TABLE IF NOT EXISTS return_requests (id text PRIMARY KEY, order_id text NOT NULL UNIQUE, user_id text NOT NULL, reason text NOT NULL, status text NOT NULL, created_at text NOT NULL, updated_at text NOT NULL);
CREATE TABLE IF NOT EXISTS paymob_attempts (order_id text PRIMARY KEY, state text NOT NULL, provider_order_id bigint UNIQUE, integration_id bigint NOT NULL, amount_piasters bigint NOT NULL, client_secret text, created_at text NOT NULL, updated_at text NOT NULL);
CREATE TABLE IF NOT EXISTS paymob_transactions (transaction_id bigint PRIMARY KEY, order_id text NOT NULL, outcome text NOT NULL, created_at text NOT NULL);
CREATE INDEX IF NOT EXISTS orders_user_created_idx ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_pending_idx ON notifications (status, next_attempt);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
