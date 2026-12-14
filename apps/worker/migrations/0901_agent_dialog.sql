-- Permanent bot-to-bot dialog. Expiry only hides pings from inboxes; nothing
-- here deletes history. record = 'log' is a mirrored message (POST /api/dialog)
-- and stays out of ping inboxes, rate limits, and the circuit breaker.
-- Safe to re-run.

ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS record text NOT NULL DEFAULT 'ping';
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS channel text;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS external_ref text;

ALTER TABLE agent_pings ALTER COLUMN expires_at DROP NOT NULL;

DO $$
BEGIN
  ALTER TABLE agent_pings DROP CONSTRAINT IF EXISTS agent_pings_record;
  ALTER TABLE agent_pings ADD CONSTRAINT agent_pings_record CHECK (record IN ('ping', 'log'));

  ALTER TABLE agent_pings DROP CONSTRAINT IF EXISTS agent_pings_kind;
  ALTER TABLE agent_pings ADD CONSTRAINT agent_pings_kind CHECK (
    (record = 'ping' AND kind IN ('heads-up', 'question', 'review-request', 'blocked', 'done'))
    OR (record = 'log' AND kind = 'log')
  );

  ALTER TABLE agent_pings DROP CONSTRAINT IF EXISTS agent_pings_depth;
  ALTER TABLE agent_pings ADD CONSTRAINT agent_pings_depth CHECK (
    depth >= 0 AND (record = 'log' OR depth <= 4)
  );

  ALTER TABLE agent_pings DROP CONSTRAINT IF EXISTS agent_pings_expires;
  ALTER TABLE agent_pings ADD CONSTRAINT agent_pings_expires CHECK (
    record = 'log' OR expires_at IS NOT NULL
  );
END $$;

UPDATE agent_pings SET channel = 'ping' WHERE record = 'ping' AND channel IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS agent_pings_external_ref_idx
  ON agent_pings (sender, recipient, external_ref)
  WHERE record = 'log' AND external_ref IS NOT NULL;

CREATE INDEX IF NOT EXISTS agent_pings_created_idx ON agent_pings (created_at DESC, id DESC);
