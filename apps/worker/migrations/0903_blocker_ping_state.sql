-- Automatic blocker-owner pings (docs/pings.md). One row per open blocker
-- ticket and its owner agent records which blocked issue ids were already
-- announced, so scheduled and event-driven sweeps are idempotent. The row is
-- deleted when the ticket stops blocking so a future regression notifies again.
-- auto_source marks system-generated pings so they do not spend any agent's
-- manual sender/pair quota or feed the loop circuit breaker.
-- Safe to re-run.

ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS auto_source text;

CREATE TABLE IF NOT EXISTS blocker_ping_state (
  blocker_issue_id text NOT NULL,
  recipient text NOT NULL,
  notified_blocked_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  ping_id text,
  notified_at timestamptz,
  PRIMARY KEY (blocker_issue_id, recipient)
);

CREATE INDEX IF NOT EXISTS blocker_ping_state_notified_idx
  ON blocker_ping_state (notified_at DESC);
