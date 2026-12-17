-- Per-account Linear/GitHub connections (PRJ-770). Credentials are stored
-- AES-GCM encrypted (key derived from AUTH_SECRET) and are write-only.
CREATE TABLE IF NOT EXISTS account_connections (
  account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('linear', 'github')),
  label text,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  secret_ciphertext text NOT NULL,
  secret_iv text NOT NULL,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_sync_at timestamptz,
  last_error text,
  PRIMARY KEY (account_id, provider)
);
ALTER TABLE account_connections ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_isolation ON account_connections;
CREATE POLICY account_isolation ON account_connections
  USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON account_connections TO pm_app;
  END IF;
END $$;
