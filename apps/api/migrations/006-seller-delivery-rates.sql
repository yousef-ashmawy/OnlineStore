ALTER TABLE seller_accounts ADD COLUMN delivery_fee_egp integer
  CHECK (delivery_fee_egp BETWEEN 0 AND 1000000);
