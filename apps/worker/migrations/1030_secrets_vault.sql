-- Credential Vault (PRJ-2545..PRJ-2559):
-- Systems catalogue, metadata index, envelope-encrypted values (per-secret DEK wrapped by KEK),
-- metadata-only version history, per-key/per-agent grants (owner-only by default),
-- and append-only audit log.
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.

CREATE TABLE IF NOT EXISTS vault_systems (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  slug text NOT NULL,
  name text NOT NULL,
  description text,
  rotation_url text,
  rotation_notes text,
  icon text NOT NULL DEFAULT 'key-round',
  sort_order integer NOT NULL DEFAULT 500,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, slug)
);

CREATE TABLE IF NOT EXISTS secrets (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  id text NOT NULL,
  key text NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT 'api_key'
    CHECK (category IN ('api_key', 'oauth', 'database', 'webhook', 'ssh', 'certificate', 'env', 'password', 'other')),
  system_slug text NOT NULL DEFAULT 'other',
  service text,
  environment text NOT NULL DEFAULT 'shared'
    CHECK (environment IN ('production', 'staging', 'development', 'shared')),
  project_slug text,
  scopes text[] NOT NULL DEFAULT '{}'::text[],
  owner text,
  tags text[] NOT NULL DEFAULT '{}'::text[],
  description text,
  external_location text,
  value_hint text NOT NULL DEFAULT '',
  value_format text NOT NULL DEFAULT 'single'
    CHECK (value_format IN ('single', 'multiline', 'json', 'env')),
  value_status text NOT NULL DEFAULT 'stored'
    CHECK (value_status IN ('stored', 'name_only')),
  key_version integer NOT NULL DEFAULT 1 CHECK (key_version >= 1),
  rotation_cadence_days integer CHECK (rotation_cadence_days IS NULL OR rotation_cadence_days > 0),
  expires_at timestamptz,
  revoked_at timestamptz,
  created_by text NOT NULL,
  updated_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz,
  last_accessed_at timestamptz,
  PRIMARY KEY (account_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS secrets_account_key_idx ON secrets (account_id, lower(key));
CREATE INDEX IF NOT EXISTS secrets_account_system_env_idx ON secrets (account_id, system_slug, environment);
CREATE INDEX IF NOT EXISTS secrets_account_env_cat_idx ON secrets (account_id, environment, category);
CREATE INDEX IF NOT EXISTS secrets_account_project_idx ON secrets (account_id, project_slug) WHERE project_slug IS NOT NULL;
CREATE INDEX IF NOT EXISTS secrets_account_tags_idx ON secrets USING GIN (tags);
CREATE INDEX IF NOT EXISTS secrets_account_updated_idx ON secrets (account_id, updated_at DESC);

-- Envelope-encrypted secret values: separated so listing/filtering NEVER reads ciphertext.
-- v3 stores per-secret DEK wrapped by master KEK with AAD binding account/secret/system/project/env.
CREATE TABLE IF NOT EXISTS secret_values (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  secret_id text NOT NULL,
  ciphertext text NOT NULL,
  iv text NOT NULL,
  wrapped_dek text,
  dek_iv text,
  aad_version integer NOT NULL DEFAULT 3,
  key_id text NOT NULL DEFAULT 'primary',
  enc_version integer NOT NULL DEFAULT 3,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, secret_id),
  FOREIGN KEY (account_id, secret_id) REFERENCES secrets (account_id, id) ON DELETE CASCADE
);

-- Metadata-only history of secret versions (never stores old plaintext or ciphertext).
CREATE TABLE IF NOT EXISTS secret_versions (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  secret_id text NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  value_hint text NOT NULL DEFAULT '',
  value_status text NOT NULL DEFAULT 'stored' CHECK (value_status IN ('stored', 'name_only')),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  purged_at timestamptz,
  PRIMARY KEY (account_id, secret_id, version),
  FOREIGN KEY (account_id, secret_id) REFERENCES secrets (account_id, id) ON DELETE CASCADE
);

-- Per-key, per-agent capability grants. Owner-only by default: no grant => 403.
CREATE TABLE IF NOT EXISTS secret_grants (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  id text NOT NULL,
  secret_id text NOT NULL,
  agent_key text NOT NULL,
  capabilities text[] NOT NULL DEFAULT '{}'::text[],
  granted_by text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_by text,
  note text,
  PRIMARY KEY (account_id, id),
  FOREIGN KEY (account_id, secret_id) REFERENCES secrets (account_id, id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS secret_grants_account_agent_idx ON secret_grants (account_id, lower(agent_key), secret_id) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS secret_grants_account_secret_idx ON secret_grants (account_id, secret_id);

-- Append-only audit log (never stores values; pm_app has SELECT + INSERT only).
CREATE TABLE IF NOT EXISTS secret_audit_log (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  id bigserial NOT NULL,
  secret_id text,
  secret_key text NOT NULL,
  action text NOT NULL
    CHECK (action IN (
      'create', 'update', 'rotate', 'read', 'copy', 'revoke',
      'grant', 'grant_revoke', 'bulk_import', 'inventory_import',
      'export', 'restore', 'rewrap', 'delete', 'denied'
    )),
  outcome text NOT NULL DEFAULT 'ok' CHECK (outcome IN ('ok', 'error')),
  actor_type text NOT NULL CHECK (actor_type IN ('session', 'mcp', 'admin', 'agent')),
  actor_id text NOT NULL,
  via text NOT NULL DEFAULT 'api' CHECK (via IN ('web', 'api', 'mcp')),
  ip_hash text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);

CREATE INDEX IF NOT EXISTS secret_audit_account_time_idx ON secret_audit_log (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS secret_audit_account_secret_idx ON secret_audit_log (account_id, secret_id, created_at DESC) WHERE secret_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS secret_audit_account_key_idx ON secret_audit_log (account_id, lower(secret_key), created_at DESC);
CREATE INDEX IF NOT EXISTS secret_audit_account_action_idx ON secret_audit_log (account_id, action, created_at DESC);

DO $$
BEGIN
  ALTER TABLE vault_systems ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON vault_systems;
  CREATE POLICY account_isolation ON vault_systems
    USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

  ALTER TABLE secrets ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON secrets;
  CREATE POLICY account_isolation ON secrets
    USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

  ALTER TABLE secret_values ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON secret_values;
  CREATE POLICY account_isolation ON secret_values
    USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

  ALTER TABLE secret_versions ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON secret_versions;
  CREATE POLICY account_isolation ON secret_versions
    USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

  ALTER TABLE secret_grants ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON secret_grants;
  CREATE POLICY account_isolation ON secret_grants
    USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

  ALTER TABLE secret_audit_log ENABLE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS account_isolation ON secret_audit_log;
  CREATE POLICY account_isolation ON secret_audit_log
    USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON vault_systems TO pm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON secrets TO pm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON secret_values TO pm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON secret_versions TO pm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON secret_grants TO pm_app;
    GRANT SELECT, INSERT ON secret_audit_log TO pm_app;
    GRANT USAGE, SELECT ON SEQUENCE secret_audit_log_id_seq TO pm_app;
  END IF;
END $$;
