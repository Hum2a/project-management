-- AI cache, stored weekly digests, and in-app notifications.
-- Idempotent. Notification rules are inserted disabled and are not re-enabled here.

CREATE TABLE IF NOT EXISTS ai_cache (
  cache_key text PRIMARY KEY,
  kind text NOT NULL,
  subject_id text,
  model text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS ai_cache_expires ON ai_cache (expires_at);

CREATE TABLE IF NOT EXISTS ai_usage (
  day date PRIMARY KEY,
  calls integer NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS weekly_digests (
  week_start date PRIMARY KEY,
  payload jsonb NOT NULL,
  narrative text,
  narrative_model text,
  generated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS notification_rules (
  id text PRIMARY KEY,
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO notification_rules (id, enabled)
VALUES
  ('sync_failure', false),
  ('archive_drift', false),
  ('stale_work', false),
  ('blocked_work', false),
  ('idle_agents', false),
  ('overdue_milestones', false)
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS notifications (
  id text PRIMARY KEY,
  rule_id text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  href text,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);

CREATE INDEX IF NOT EXISTS notifications_unread ON notifications (created_at DESC) WHERE read_at IS NULL;

-- Optional weekly email. Off unless WEEKLY_EMAIL_ENABLED is the secret "true".
CREATE TABLE IF NOT EXISTS weekly_digest_sends (
  week_start date PRIMARY KEY,
  status text NOT NULL,
  resend_email_id text,
  delivery_status text,
  sent_at timestamptz NOT NULL DEFAULT now()
);
