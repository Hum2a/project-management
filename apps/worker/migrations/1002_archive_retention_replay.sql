-- Batches 4-5: R2 attachments, webhook replay attempts, retention indexes.
-- Additive only, safe to re-run.

-- PRJ-747: attachment bytes may live in R2 (object_key) instead of bytea.
ALTER TABLE ticket_attachments ADD COLUMN IF NOT EXISTS object_key text;
ALTER TABLE ticket_attachments ALTER COLUMN data DROP NOT NULL;

-- PRJ-752: replay attempts are capped and permanently failing receipts
-- stay visible instead of retrying forever.
ALTER TABLE webhook_receipts ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0;
ALTER TABLE webhook_receipts ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz;
ALTER TABLE webhook_receipts ADD COLUMN IF NOT EXISTS last_error text;

-- PRJ-748: retention deletes by age; index the age columns it scans.
CREATE INDEX IF NOT EXISTS webhook_receipts_received_idx ON webhook_receipts (received_at);
CREATE INDEX IF NOT EXISTS sync_runs_started_idx ON sync_runs (started_at);
