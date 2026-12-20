-- PRJ-1829: owner-managed MCP credentials.
-- Auth uses only the SHA-256 hash. AES-256-GCM ciphertext (same scheme as
-- agent board tokens, migration 1008) exists so the signed-in account owner
-- can copy an existing key later instead of rotating it. Legacy grants in the
-- MCP_READ_GRANTS Worker secret stay hash-only and keep working unchanged.
CREATE TABLE IF NOT EXISTS mcp_credentials (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  agent text NOT NULL,
  label text,
  token_hash text NOT NULL,
  token_ciphertext text,
  token_iv text,
  token_enc_version smallint,
  project_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  capabilities jsonb NOT NULL DEFAULT '["read","write","admin","super_admin"]'::jsonb,
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS mcp_credentials_hash_idx ON mcp_credentials (token_hash);
CREATE INDEX IF NOT EXISTS mcp_credentials_account_idx
  ON mcp_credentials (account_id, agent) WHERE revoked_at IS NULL;

ALTER TABLE mcp_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_isolation ON mcp_credentials;
CREATE POLICY account_isolation ON mcp_credentials
  USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

-- Bearer credentials are resolved before the account is known. This definer
-- function is the only path from a credential hash to its grant, mirroring
-- account_for_board_token. It never returns token material.
CREATE OR REPLACE FUNCTION account_for_mcp_token(p_hash text)
RETURNS TABLE (account_id uuid, agent text, project_ids jsonb, capabilities jsonb, created_by text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.account_id, t.agent, t.project_ids, t.capabilities, t.created_by FROM mcp_credentials t
  WHERE t.token_hash = p_hash AND t.revoked_at IS NULL
    AND (t.expires_at IS NULL OR t.expires_at > now())
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION account_for_mcp_token(text) FROM PUBLIC;

-- Throttled last-used stamp, callable before the account scope is known.
CREATE OR REPLACE FUNCTION touch_mcp_token(p_hash text)
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE mcp_credentials SET last_used_at = now()
  WHERE token_hash = p_hash AND revoked_at IS NULL
    AND (last_used_at IS NULL OR last_used_at < now() - interval '1 hour')
$$;
REVOKE ALL ON FUNCTION touch_mcp_token(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON mcp_credentials TO pm_app;
    GRANT EXECUTE ON FUNCTION account_for_mcp_token(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION touch_mcp_token(text) TO pm_app;
  END IF;
END $$;
