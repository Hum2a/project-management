-- Indexes for filters, webhook freshness, and historical review lookups.
-- CREATE INDEX IF NOT EXISTS is safe to re-run on the populated database.

CREATE INDEX IF NOT EXISTS issues_created ON issues (created_at);
CREATE INDEX IF NOT EXISTS issues_agent_completed ON issues (agent_key, completed_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS issues_missing_project ON issues (created_at) WHERE deleted_at IS NULL AND project_id IS NULL;
CREATE INDEX IF NOT EXISTS issue_events_state_lookup ON issue_events (issue_id, occurred_at DESC) WHERE event_type = 'state_changed';
CREATE INDEX IF NOT EXISTS webhook_receipts_received ON webhook_receipts (received_at DESC);
CREATE INDEX IF NOT EXISTS webhook_receipts_unapplied ON webhook_receipts (received_at DESC) WHERE applied = false;
