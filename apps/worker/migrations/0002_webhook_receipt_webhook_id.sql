-- Delivery id stays the primary key. Record which webhook sent it.
ALTER TABLE webhook_receipts ADD COLUMN IF NOT EXISTS webhook_id text;
