-- Chunked uploads for agents (PRJ-1848, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- An agent starts an upload over MCP and sends the bytes in parts with a
-- single-use link. Only the link's SHA-256 is stored, never the link itself.

CREATE TABLE IF NOT EXISTS content_uploads (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  id text NOT NULL,
  number integer NOT NULL,
  asset_id text NOT NULL,
  asset_number integer NOT NULL,
  token_hash text NOT NULL,
  object_key text NOT NULL,
  r2_upload_id text,
  filename text NOT NULL,
  content_type text NOT NULL,
  size_bytes bigint NOT NULL CHECK (size_bytes > 0),
  sha256 text NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  parts jsonb NOT NULL DEFAULT '[]'::jsonb,
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'complete', 'cancelled')),
  error text,
  created_by text NOT NULL,
  via text NOT NULL DEFAULT 'api',
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  completed_at timestamptz,
  PRIMARY KEY (account_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS content_uploads_token_idx ON content_uploads (token_hash);
CREATE INDEX IF NOT EXISTS content_uploads_sha_idx ON content_uploads (account_id, sha256, status);

DO $$
BEGIN
  ALTER TABLE content_uploads ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON content_uploads;
  CREATE POLICY account_isolation ON content_uploads USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON content_uploads TO pm_app;
  END IF;
END $$;

-- A part arrives with only its upload link, before the account is known.
-- This definer function is the only path from a link's hash to its upload.
CREATE OR REPLACE FUNCTION content_upload_for_token(p_hash text)
RETURNS TABLE (account_id uuid, id text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT u.account_id, u.id FROM content_uploads u
  WHERE u.token_hash = p_hash AND u.status = 'open' AND u.expires_at > now()
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION content_upload_for_token(text) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT EXECUTE ON FUNCTION content_upload_for_token(text) TO pm_app;
  END IF;
END $$;
