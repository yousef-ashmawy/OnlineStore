ALTER TABLE orders ADD COLUMN payment_mode text CHECK (payment_mode IN ('test','simulation','live'));
UPDATE orders SET payment_mode='test' WHERE payment_method='paymob';
ALTER TABLE paymob_attempts ADD COLUMN provider_mode text NOT NULL DEFAULT 'test'
  CHECK (provider_mode IN ('test','simulation','live'));
ALTER TABLE paymob_attempts ADD COLUMN expires_at text;
