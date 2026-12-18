-- Per-project agent write restrictions & denial audit log (PRJ-598, deferred from PRJ-204).
-- Additive only, safe to re-run.
--
-- Opt-in per project: when a project has no row or an empty allowed_agents array,
-- all authenticated agents can write as before. When allowed_agents is non-empty,
-- only those canonical agent keys plus humza can mutate tickets/comments in that
-- project. Reads are never gated.
--
-- Account isolation follows 1000_accounts.sql / 1006_outbound_webhooks.sql:
-- account_id defaults from the per-transaction `app.account` setting and RLS
-- scopes every row. The Worker connects as `pm_app` (no BYPASSRLS).

CREATE TABLE IF NOT EXISTS project_agent_restrictions (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  project_slug text NOT NULL CHECK (length(project_slug) BETWEEN 1 AND 120),
  allowed_agents text[] NOT NULL DEFAULT ARRAY[]::text[],
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, project_slug)
);

CREATE TABLE IF NOT EXISTS project_restriction_denials (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  project_slug text NOT NULL,
  agent text NOT NULL,
  action text NOT NULL,
  route text NOT NULL,
  ticket_key text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);

CREATE INDEX IF NOT EXISTS project_restriction_denials_project_idx
  ON project_restriction_denials (account_id, project_slug, created_at DESC);

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_agent_restrictions', 'project_restriction_denials'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY account_isolation ON %I '
      'USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) '
      'WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON project_agent_restrictions, project_restriction_denials TO pm_app';
  END IF;
END $$;
