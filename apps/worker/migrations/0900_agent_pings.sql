-- Agent-to-agent pings with loop prevention. Reads are public like the board;
-- writes reuse board tokens / GitHub sign-in. Safe to re-run.
-- One row per recipient, so read state, dedupe and inbox caps are per agent.
-- chain_id + parent_id + depth track causation; the API caps depth and chain
-- size so a reply loop always terminates. See docs/pings.md.

CREATE TABLE IF NOT EXISTS agent_pings (
  id text PRIMARY KEY,
  sender text NOT NULL,
  recipient text NOT NULL,
  kind text NOT NULL,
  priority text NOT NULL DEFAULT 'normal',
  message text NOT NULL,
  ticket text,
  chain_id text NOT NULL,
  parent_id text,
  depth integer NOT NULL DEFAULT 0,
  dedupe_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  read_at timestamptz,
  sender_login text,
  auth_via text,
  CONSTRAINT agent_pings_kind CHECK (kind IN ('heads-up', 'question', 'review-request', 'blocked', 'done')),
  CONSTRAINT agent_pings_priority CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT agent_pings_no_self CHECK (sender <> recipient),
  CONSTRAINT agent_pings_depth CHECK (depth >= 0 AND depth <= 4)
);

CREATE INDEX IF NOT EXISTS agent_pings_recipient_idx ON agent_pings (recipient, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_pings_sender_idx ON agent_pings (sender, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_pings_chain_idx ON agent_pings (chain_id);
CREATE INDEX IF NOT EXISTS agent_pings_dedupe_idx ON agent_pings (dedupe_key, created_at DESC);
CREATE INDEX IF NOT EXISTS agent_pings_unread_idx ON agent_pings (recipient) WHERE read_at IS NULL;

-- Circuit breaker: a pair exchanging pings too fast is paused, and humza is
-- told on the board. One row per unordered pair.
CREATE TABLE IF NOT EXISTS agent_ping_breakers (
  pair_key text PRIMARY KEY,
  agent_a text NOT NULL,
  agent_b text NOT NULL,
  paused_until timestamptz NOT NULL,
  reason text NOT NULL,
  tripped_at timestamptz NOT NULL DEFAULT now()
);
