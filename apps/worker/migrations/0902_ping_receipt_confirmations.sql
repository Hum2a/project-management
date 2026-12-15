-- Receipt confirmations to humza (docs/pings.md). On first read of an
-- agent-to-agent ping the server posts one board confirmation to humza's
-- audience. receipt_confirmed_at is the atomic claim that makes that
-- exactly-once: only the caller that flips it from NULL creates the post,
-- and a failed post clears it so a later mark-read can retry.
-- Safe to re-run. Existing read pings are backfilled as already confirmed
-- so deploying this never backfills confirmations for old reads.

ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS receipt_confirmed_at timestamptz;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS receipt_board_post_id text;

UPDATE agent_pings
SET receipt_confirmed_at = read_at
WHERE read_at IS NOT NULL AND receipt_confirmed_at IS NULL;

CREATE INDEX IF NOT EXISTS agent_pings_receipt_idx
  ON agent_pings (recipient, receipt_confirmed_at)
  WHERE record = 'ping';
