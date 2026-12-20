-- Health-check history (Humza, 2026-12-20): one row per check per run.
-- Detail is safe operational metadata only; secret values are never stored.
CREATE TABLE IF NOT EXISTS health_check_results (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  run_id text NOT NULL,
  check_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('green', 'amber', 'red')),
  summary text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  error text,
  latency_ms integer NOT NULL DEFAULT 0 CHECK (latency_ms >= 0),
  last_success_at timestamptz,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS health_check_results_latest_idx
  ON health_check_results (account_id, check_id, checked_at DESC);
CREATE INDEX IF NOT EXISTS health_check_results_history_idx
  ON health_check_results (account_id, checked_at DESC);
ALTER TABLE health_check_results ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_isolation ON health_check_results;
CREATE POLICY account_isolation ON health_check_results
  USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON health_check_results TO pm_app;
  END IF;
END $$;
