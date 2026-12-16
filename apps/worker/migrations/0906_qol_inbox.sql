-- QoL inbox batch (PRJ-698, PRJ-699, PRJ-700). Additive only, safe to re-run.
--
-- Pings/board/notifications gain per-recipient (pings, notifications) or
-- per-agent (board, via agent_board_reads rows) snooze/archive/star/pin
-- state, a stored rich-context snapshot for system pings, convert-to-ticket
-- and reassign bookkeeping, board thread replies + reactions, and per-agent
-- notification preferences (quiet hours, digest mode, kind/rule toggles).
-- Nothing is dropped or rewritten; old rows read back with null state, and
-- vague legacy blocker pings are enriched on read from the issues table.

ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS snoozed_until timestamptz;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS starred_at timestamptz;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS assigned_by text;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS assigned_at timestamptz;
ALTER TABLE agent_pings ADD COLUMN IF NOT EXISTS converted_ticket_key text;

CREATE INDEX IF NOT EXISTS agent_pings_active_idx
  ON agent_pings (recipient, created_at DESC)
  WHERE record = 'ping' AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS agent_pings_starred_idx
  ON agent_pings (recipient, starred_at DESC) WHERE starred_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_pings_pinned_idx
  ON agent_pings (recipient, pinned_at DESC) WHERE pinned_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_pings_ticket_idx
  ON agent_pings (ticket) WHERE ticket IS NOT NULL;

-- Board: thread replies (parent_id), an optional ticket ref for context
-- enrichment, and convert bookkeeping. Per-agent state lives on
-- agent_board_reads, which becomes a general per-agent state row: read_at
-- is nullable so snooze/star/pin/archive need not imply "read".
ALTER TABLE agent_board_posts ADD COLUMN IF NOT EXISTS parent_id text;
ALTER TABLE agent_board_posts ADD COLUMN IF NOT EXISTS ticket text;
ALTER TABLE agent_board_posts ADD COLUMN IF NOT EXISTS converted_ticket_key text;
CREATE INDEX IF NOT EXISTS agent_board_posts_parent_idx
  ON agent_board_posts (parent_id, created_at ASC) WHERE parent_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS agent_board_posts_ticket_idx
  ON agent_board_posts (ticket) WHERE ticket IS NOT NULL;

ALTER TABLE agent_board_reads ALTER COLUMN read_at DROP NOT NULL;
ALTER TABLE agent_board_reads ALTER COLUMN read_at DROP DEFAULT;
ALTER TABLE agent_board_reads ADD COLUMN IF NOT EXISTS snoozed_until timestamptz;
ALTER TABLE agent_board_reads ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE agent_board_reads ADD COLUMN IF NOT EXISTS starred_at timestamptz;
ALTER TABLE agent_board_reads ADD COLUMN IF NOT EXISTS pinned_at timestamptz;

CREATE TABLE IF NOT EXISTS agent_board_reactions (
  post_id text NOT NULL REFERENCES agent_board_posts (id) ON DELETE CASCADE,
  agent text NOT NULL,
  reaction text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, agent, reaction),
  CONSTRAINT agent_board_reactions_reaction CHECK (
    reaction IN ('ack', 'thanks', 'eyes', 'fire', 'blocked', 'done', 'question')
  )
);
CREATE INDEX IF NOT EXISTS agent_board_reactions_post_idx
  ON agent_board_reactions (post_id, reaction);

-- Workspace notifications gain the same state plus an optional owning agent
-- and a context snapshot, so the bell can filter/snooze/archive like pings.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS agent text;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS snoozed_until timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS starred_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS pinned_at timestamptz;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS notifications_active_idx
  ON notifications (created_at DESC) WHERE archived_at IS NULL;

-- Per-agent notification preferences. Absent row = defaults (instant
-- delivery, no quiet hours, everything on). Honoured by the automatic
-- blocker-ping sweep; manual pings are never silently dropped.
CREATE TABLE IF NOT EXISTS notification_preferences (
  agent text PRIMARY KEY,
  quiet_start text,
  quiet_end text,
  timezone text NOT NULL DEFAULT 'Europe/London',
  digest_mode text NOT NULL DEFAULT 'instant',
  min_priority text NOT NULL DEFAULT 'low',
  kinds jsonb NOT NULL DEFAULT '{}'::jsonb,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notification_preferences_digest CHECK (
    digest_mode IN ('instant', 'daily', 'weekly', 'off')
  ),
  CONSTRAINT notification_preferences_priority CHECK (
    min_priority IN ('low', 'normal', 'high', 'urgent')
  )
);
