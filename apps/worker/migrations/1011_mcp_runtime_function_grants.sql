-- Reconcile the existing, narrow runtime grants if pm_app was provisioned
-- after the owner-managed MCP credentials migration. Do not rotate keys or
-- alter account RLS. No privilege is granted to PUBLIC or other roles.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT EXECUTE ON FUNCTION public.account_for_mcp_token(text) TO pm_app;
    GRANT EXECUTE ON FUNCTION public.touch_mcp_token(text) TO pm_app;
  END IF;
END $$;
