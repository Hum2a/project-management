-- Prompt library, provider registry, costs and budgets (PRJ-1846, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- No secrets are stored: a provider keeps only the NAME of the Worker secret
-- that holds its key (credential_ref). Only a signed-in person may allow spend.

CREATE TABLE IF NOT EXISTS content_prompts (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  kind text NOT NULL DEFAULT 'other',
  tags text[] NOT NULL DEFAULT '{}',
  characters text[] NOT NULL DEFAULT '{}',
  series text,
  provider text,
  model text,
  notes text,
  version integer NOT NULL DEFAULT 1,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number)
);

CREATE TABLE IF NOT EXISTS content_prompt_versions (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  prompt_id text NOT NULL,
  version integer NOT NULL,
  body text NOT NULL,
  changed_by text NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, prompt_id, version)
);

CREATE TABLE IF NOT EXISTS content_providers (
  key text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'other',
  website text,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'paid')),
  credential_ref text,
  monthly_budget_pence integer NOT NULL DEFAULT 0 CHECK (monthly_budget_pence >= 0),
  spend_approved_by text,
  spend_approved_at timestamptz,
  notes text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, key)
);

CREATE TABLE IF NOT EXISTS content_costs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  provider text NOT NULL,
  amount_pence integer NOT NULL CHECK (amount_pence >= 0),
  spent_on date NOT NULL,
  item_id text,
  asset_id text,
  prompt_id text,
  note text,
  recorded_by text NOT NULL,
  via text NOT NULL DEFAULT 'api',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS content_costs_spent_idx ON content_costs (account_id, spent_on);
CREATE INDEX IF NOT EXISTS content_costs_provider_idx ON content_costs (account_id, provider, spent_on);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_prompts', 'content_prompt_versions', 'content_providers', 'content_costs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
