-- #202: explicit MCP scope intent, additive and safe for the old Worker.
-- Existing database keys remain unclassified; do not infer account-wide
-- authority from a historical snapshot or silently revoke working keys.
ALTER TABLE mcp_credentials ADD COLUMN IF NOT EXISTS scope_kind text NOT NULL
  DEFAULT 'legacy-unclassified' CHECK (scope_kind IN ('legacy-unclassified', 'account-wide', 'project-list'));

-- Preserve account_for_mcp_token(text) for an older Worker during rollout.
-- A new Worker always checks the persisted scope; disabling the provisioning
-- feature cannot roll back an already-classified restricted key to broad access.
CREATE OR REPLACE FUNCTION account_for_mcp_token_v2(p_hash text)
RETURNS TABLE (account_id uuid, agent text, project_ids jsonb, capabilities jsonb, created_by text, scope_kind text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.account_id, t.agent, t.project_ids, t.capabilities, t.created_by, t.scope_kind
  FROM public.mcp_credentials t
  WHERE t.token_hash = p_hash AND t.revoked_at IS NULL
    AND (t.expires_at IS NULL OR t.expires_at > now())
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION account_for_mcp_token_v2(text) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT EXECUTE ON FUNCTION account_for_mcp_token_v2(text) TO pm_app;
  END IF;
END $$;
