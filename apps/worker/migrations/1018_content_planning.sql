-- Calendar, series, campaigns and templates (PRJ-1842, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- A planned date on a target is a plan only: posting still needs a recorded
-- approval and a manual publish record.

ALTER TABLE content_targets ADD COLUMN IF NOT EXISTS planned_at timestamptz;
CREATE INDEX IF NOT EXISTS content_targets_planned_idx ON content_targets (account_id, planned_at) WHERE planned_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS content_series (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text NOT NULL,
  description text,
  cadence_days integer CHECK (cadence_days IS NULL OR cadence_days BETWEEN 1 AND 365),
  default_type text,
  default_targets text[] NOT NULL DEFAULT '{}',
  owner text,
  characters text[] NOT NULL DEFAULT '{}',
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number)
);
CREATE UNIQUE INDEX IF NOT EXISTS content_series_name_idx ON content_series (account_id, lower(name));

CREATE TABLE IF NOT EXISTS content_campaigns (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text NOT NULL,
  goal text,
  starts_on date,
  ends_on date,
  owner text,
  notes text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number),
  CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS content_campaign_items (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  campaign_id text NOT NULL,
  item_id text NOT NULL,
  added_by text NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, campaign_id, item_id),
  FOREIGN KEY (account_id, campaign_id) REFERENCES content_campaigns (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS content_templates (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text NOT NULL,
  type text NOT NULL,
  summary text,
  series text,
  tags text[] NOT NULL DEFAULT '{}',
  targets text[] NOT NULL DEFAULT '{}',
  captions jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number)
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_series', 'content_campaigns', 'content_campaign_items', 'content_templates'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
