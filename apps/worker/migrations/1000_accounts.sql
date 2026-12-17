-- Accounts: one site, one login, each person's data in their own account.
--
-- Every existing row becomes the owner's account (the fixed id below), so the
-- site keeps working exactly as before for the owner. New accounts start empty.
--
-- Isolation is enforced by Postgres row-level security on every data table,
-- keyed to the per-transaction setting `app.account`. The Worker sets it on
-- every query (apps/worker/src/db.ts). RLS is enabled but not forced, so the
-- table owner (migrations, operator scripts, the pre-accounts Worker) still
-- sees everything; the Worker must connect as the separate `pm_app` role,
-- which owns nothing and cannot bypass RLS. See docs/accounts.md.
--
-- Idempotent: safe to re-run.

-- ---------------------------------------------------------------------------
-- Better Auth tables (custom model names, see apps/worker/src/accounts/auth.ts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS auth_user (
  "id" text PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" boolean NOT NULL,
  "image" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS auth_session (
  "id" text PRIMARY KEY,
  "expiresAt" timestamptz NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL REFERENCES auth_user ("id") ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS auth_session_user_idx ON auth_session ("userId");

CREATE TABLE IF NOT EXISTS auth_identity (
  "id" text PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES auth_user ("id") ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" timestamptz,
  "refreshTokenExpiresAt" timestamptz,
  "scope" text,
  "password" text,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_identity_user_idx ON auth_identity ("userId");

CREATE TABLE IF NOT EXISTS auth_verification (
  "id" text PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now(),
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auth_verification_identifier_idx ON auth_verification ("identifier");

-- Fixed-window counters for sign-in rate limits (hashed keys only).
CREATE TABLE IF NOT EXISTS auth_rate (
  bucket text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (bucket, window_start)
);

-- ---------------------------------------------------------------------------
-- Accounts, members, invitations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
  owner_user text REFERENCES auth_user ("id") ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The owner's account holds every row that existed before accounts.
INSERT INTO accounts (id, name)
VALUES ('00000000-0000-4000-8000-000000000001', 'Projects')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS account_members (
  account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES auth_user ("id") ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, user_id)
);
CREATE INDEX IF NOT EXISTS account_members_user_idx ON account_members (user_id);

-- account_id NULL: a site invitation (the person signs up into a new, empty
-- account of their own). Otherwise: an invitation to join that account.
CREATE TABLE IF NOT EXISTS account_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
  account_id uuid REFERENCES accounts (id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  invited_by text REFERENCES auth_user ("id") ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS account_invitations_open_idx
  ON account_invitations (email, coalesce(account_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- Suspended addresses can never hold a session.
CREATE TABLE IF NOT EXISTS account_suspensions (
  email text PRIMARY KEY CHECK (email = lower(email)),
  suspended_by text REFERENCES auth_user ("id") ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- account_id on every data table, plus row-level security
-- ---------------------------------------------------------------------------
-- The column default reads the per-transaction setting. With no setting it
-- falls back to the owner's account, which only the table owner can use: the
-- RLS check below rejects that write for pm_app, which always has a setting.
DO $$
DECLARE
  t text;
  owner_id constant text := '00000000-0000-4000-8000-000000000001';
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'agent_board_posts','agent_board_reactions','agent_board_reads','agent_board_tokens',
    'agent_ping_breakers','agent_pings','ai_cache','ai_usage','attachments','blocker_ping_state',
    'comments','cycles','digest_sends','digest_summaries','documents','github_pending_issues',
    'github_pull_requests','idempotency_keys','issue_events','issue_relations','issues','labels',
    'milestones','native_tickets','notification_preferences','notification_rules','notifications',
    'preferences','project_updates','projects','reconcile_state','reconciliations','repo_ci_checks',
    'repo_commit_days','repo_project_map','saved_views','sources','sync_runs','sync_state','teams',
    'ticket_attachments','ticket_links','users','webhook_receipts','weekly_digest_sends','weekly_digests'
  ] LOOP
    EXECUTE format(
      'ALTER TABLE %I ADD COLUMN IF NOT EXISTS account_id uuid NOT NULL '
      'DEFAULT coalesce(nullif(current_setting(''app.account'', true), '''')::uuid, %L::uuid) '
      'REFERENCES accounts (id)', t, owner_id);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY account_isolation ON %I '
      'USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) '
      'WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Keys that every account can reuse become unique per account
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  spec text[];
BEGIN
  FOREACH spec SLICE 1 IN ARRAY ARRAY[
    ARRAY['preferences', 'key'],
    ARRAY['notification_preferences', 'agent'],
    ARRAY['idempotency_keys', 'agent, method, path, key'],
    ARRAY['ai_cache', 'cache_key'],
    ARRAY['ai_usage', 'day'],
    ARRAY['agent_ping_breakers', 'pair_key'],
    ARRAY['digest_summaries', 'date'],
    ARRAY['digest_sends', 'date'],
    ARRAY['weekly_digests', 'week_start'],
    ARRAY['weekly_digest_sends', 'week_start'],
    ARRAY['repo_project_map', 'repo']
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint c
      JOIN pg_class r ON r.oid = c.conrelid
      WHERE r.relname = spec[1] AND c.contype = 'p'
        AND pg_get_constraintdef(c.oid) LIKE 'PRIMARY KEY (account_id,%'
    ) THEN
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT IF EXISTS %I', spec[1], spec[1] || '_pkey');
      EXECUTE format('ALTER TABLE %I ADD PRIMARY KEY (account_id, %s)', spec[1], spec[2]);
    END IF;
  END LOOP;
END $$;

-- Ticket keys (PRJ-1, PRJ-2, ...) are numbered per account.
DROP INDEX IF EXISTS issues_display_id_idx;
ALTER TABLE native_tickets DROP CONSTRAINT IF EXISTS native_tickets_number_key;
DO $$
DECLARE idx text;
BEGIN
  FOR idx IN
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND tablename IN ('issues', 'native_tickets', 'agent_pings')
      AND indexdef ILIKE 'CREATE UNIQUE INDEX%'
      AND indexdef NOT ILIKE '%account_id%'
      AND indexname NOT LIKE '%_pkey'
      AND (indexdef ILIKE '%(display_id)%' OR indexdef ILIKE '%(number)%'
           OR indexdef ILIKE '%(origin_id)%' OR indexdef ILIKE '%(origin_repo, origin_number)%'
           OR indexdef ILIKE '%(sender, recipient, external_ref)%')
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS %I', idx);
  END LOOP;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS issues_account_display_id_idx ON issues (account_id, display_id);
CREATE UNIQUE INDEX IF NOT EXISTS native_tickets_account_number_idx ON native_tickets (account_id, number);
CREATE UNIQUE INDEX IF NOT EXISTS native_tickets_account_origin_idx
  ON native_tickets (account_id, origin_id) WHERE origin_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS native_tickets_account_origin_repo_idx
  ON native_tickets (account_id, origin_repo, origin_number)
  WHERE origin_repo IS NOT NULL AND origin_number IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS agent_pings_account_log_ref_idx
  ON agent_pings (account_id, sender, recipient, external_ref)
  WHERE record = 'log' AND external_ref IS NOT NULL;

-- Per-account counters (ticket numbers). The owner continues from the old
-- global sequence so no existing key is ever reused.
CREATE TABLE IF NOT EXISTS account_counters (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  name text NOT NULL,
  value bigint NOT NULL,
  PRIMARY KEY (account_id, name)
);
ALTER TABLE account_counters ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_isolation ON account_counters;
CREATE POLICY account_isolation ON account_counters
  USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);
INSERT INTO account_counters (account_id, name, value)
SELECT '00000000-0000-4000-8000-000000000001', 'ticket',
  greatest(
    coalesce((SELECT max(number) FROM native_tickets), 0),
    coalesce((SELECT last_value FROM native_ticket_number_seq WHERE is_called), 0)
  )
ON CONFLICT (account_id, name) DO NOTHING;

-- Bearer tokens are resolved before the account is known. This definer
-- function is the only path from a token hash to its account and agent.
CREATE OR REPLACE FUNCTION account_for_board_token(p_hash text)
RETURNS TABLE (account_id uuid, agent text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.account_id, t.agent FROM agent_board_tokens t
  WHERE t.token_hash = p_hash AND t.revoked_at IS NULL
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION account_for_board_token(text) FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- Runtime role grants. The owner creates `pm_app` first (docs/accounts.md);
-- until then this block does nothing and the Worker keeps the owner role.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    EXECUTE 'GRANT USAGE ON SCHEMA public TO pm_app';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO pm_app';
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO pm_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION account_for_board_token(text) TO pm_app';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pm_app';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO pm_app';
  END IF;
END $$;
