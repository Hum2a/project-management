-- Analytics: numbers per post, typed in by hand (PRJ-1847, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- No scraping: numbers are read off the platform's own dashboard. One snapshot
-- per post per day; a later one that day replaces it.

CREATE TABLE IF NOT EXISTS content_metrics (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  item_id text NOT NULL,
  platform_account text NOT NULL,
  captured_on date NOT NULL,
  views bigint CHECK (views IS NULL OR views >= 0),
  likes bigint CHECK (likes IS NULL OR likes >= 0),
  comments bigint CHECK (comments IS NULL OR comments >= 0),
  shares bigint CHECK (shares IS NULL OR shares >= 0),
  saves bigint CHECK (saves IS NULL OR saves >= 0),
  followers_gained bigint CHECK (followers_gained IS NULL OR followers_gained >= 0),
  watch_seconds bigint CHECK (watch_seconds IS NULL OR watch_seconds >= 0),
  note text,
  recorded_by text NOT NULL,
  via text NOT NULL DEFAULT 'api',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, item_id, platform_account, captured_on)
);
CREATE INDEX IF NOT EXISTS content_metrics_captured_idx ON content_metrics (account_id, captured_on);

DO $$
BEGIN
  ALTER TABLE content_metrics ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON content_metrics;
  CREATE POLICY account_isolation ON content_metrics USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON content_metrics TO pm_app;
  END IF;
END $$;
