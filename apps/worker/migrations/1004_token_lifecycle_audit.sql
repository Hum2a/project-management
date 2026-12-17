-- PRJ-722/723/724: token creator, optional expiry, last-used, account audit log.
ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS created_by text;
ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE agent_board_tokens ADD COLUMN IF NOT EXISTS last_used_at timestamptz;

-- Expired tokens resolve to nothing, same as revoked ones.
CREATE OR REPLACE FUNCTION account_for_board_token(p_hash text)
RETURNS TABLE (account_id uuid, agent text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.account_id, t.agent FROM agent_board_tokens t
  WHERE t.token_hash = p_hash AND t.revoked_at IS NULL
    AND (t.expires_at IS NULL OR t.expires_at > now())
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION account_for_board_token(text) FROM PUBLIC;

-- Suspension must revoke a person's tokens in every account, which RLS
-- rightly prevents from a normal query. This definer function is the
-- narrow cross-account path (creator id in, count out, no token material).
CREATE OR REPLACE FUNCTION revoke_tokens_by_creator(p_user text)
RETURNS integer
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  WITH gone AS (
    UPDATE agent_board_tokens SET revoked_at = now()
    WHERE created_by = p_user AND revoked_at IS NULL
    RETURNING id
  ) SELECT count(*)::integer FROM gone
$$;
REVOKE ALL ON FUNCTION revoke_tokens_by_creator(text) FROM PUBLIC;

-- Throttled last-used stamp, callable before the account scope is known.
CREATE OR REPLACE FUNCTION touch_board_token(p_hash text)
RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  UPDATE agent_board_tokens SET last_used_at = now()
  WHERE token_hash = p_hash AND revoked_at IS NULL
    AND (last_used_at IS NULL OR last_used_at < now() - interval '1 hour')
$$;
REVOKE ALL ON FUNCTION touch_board_token(text) FROM PUBLIC;

-- Account administration audit (PRJ-724). System table like auth_*: rows are
-- filtered by account_id in the route; detail never holds secrets/tokens.
CREATE TABLE IF NOT EXISTS account_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid REFERENCES accounts (id) ON DELETE CASCADE,
  actor_user text,
  actor_email text,
  action text NOT NULL,
  target text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS account_audit_account_idx ON account_audit (account_id, created_at DESC);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON account_audit TO pm_app;
    GRANT EXECUTE ON FUNCTION account_for_board_token(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION revoke_tokens_by_creator(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION touch_board_token(text) TO pm_app;
  END IF;
END $$;
