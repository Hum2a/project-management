-- #202, inactive company-space foundation. No existing project/ticket/provider
-- row is moved, classified or published. No content grant is inferred from an
-- account role or category. These tables are account control-plane metadata;
-- space isolation of existing content requires a later versioned data path.
CREATE TABLE IF NOT EXISTS account_spaces (
  account_id uuid NOT NULL DEFAULT nullif(current_setting('app.account', true), '')::uuid REFERENCES accounts (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id)
);

CREATE TABLE IF NOT EXISTS space_memberships (
  account_id uuid NOT NULL DEFAULT nullif(current_setting('app.account', true), '')::uuid,
  space_id uuid NOT NULL,
  user_id text NOT NULL,
  role text NOT NULL CHECK (role IN ('reader', 'editor', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, space_id, user_id),
  FOREIGN KEY (account_id, space_id) REFERENCES account_spaces (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, user_id) REFERENCES account_members (account_id, user_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS space_memberships_user_idx ON space_memberships (account_id, user_id, space_id);

-- Stable single-space ownership mapping, initially empty. Unlike categories
-- (many-to-many folders), a project cannot belong to two security spaces.
-- No API maps or moves existing projects in this foundation release.
CREATE UNIQUE INDEX IF NOT EXISTS projects_account_identity_idx ON projects (account_id, id);
CREATE TABLE IF NOT EXISTS space_project_assignments (
  account_id uuid NOT NULL DEFAULT nullif(current_setting('app.account', true), '')::uuid,
  space_id uuid NOT NULL,
  project_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, project_id),
  FOREIGN KEY (account_id, space_id) REFERENCES account_spaces (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, project_id) REFERENCES projects (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS space_project_assignments_space_idx ON space_project_assignments (account_id, space_id);

-- Immutable service principal IDs, independent of product/agent labels and
-- human owner sessions. No key issuance or binding/authorization is enabled
-- here. A later phase intersects verified key identity with these grants.
CREATE TABLE IF NOT EXISTS space_service_principals (
  account_id uuid NOT NULL DEFAULT nullif(current_setting('app.account', true), '')::uuid REFERENCES accounts (id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  agent_key text NOT NULL CHECK (agent_key ~ '^[a-z][a-z0-9-]{0,63}$' AND agent_key <> 'humza'),
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  disabled_at timestamptz,
  PRIMARY KEY (account_id, id)
);
CREATE TABLE IF NOT EXISTS space_service_grants (
  account_id uuid NOT NULL DEFAULT nullif(current_setting('app.account', true), '')::uuid,
  space_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  capabilities text[] NOT NULL CHECK (
    cardinality(capabilities) > 0 AND array_position(capabilities, NULL) IS NULL
    AND capabilities <@ ARRAY['read','write']::text[]
  ),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, space_id, principal_id),
  FOREIGN KEY (account_id, space_id) REFERENCES account_spaces (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, principal_id) REFERENCES space_service_principals (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS space_service_grants_principal_idx ON space_service_grants (account_id, principal_id);

-- Same canonical account RLS policy as every other data table. Keep
-- application-side membership authorization separate from this account
-- boundary. Private content policies will need their own reviewed scope.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['account_spaces', 'space_memberships', 'space_project_assignments', 'space_service_principals', 'space_service_grants'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
