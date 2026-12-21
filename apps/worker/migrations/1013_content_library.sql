-- Content library (PRJ-1837, epic PRJ-1834; Humza 2026-12-21).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- Files live in R2 when the ARCHIVE bucket is bound; otherwise small files
-- (5 MB max, 250 MB library quota) are kept in Postgres and anything larger
-- is imported as a link. Links are https only and never fetched server-side.

CREATE TABLE IF NOT EXISTS content_assets (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  kind text NOT NULL DEFAULT 'other' CHECK (kind IN ('video', 'image', 'audio', 'document', 'other')),
  role text NOT NULL DEFAULT 'other',
  storage text NOT NULL CHECK (storage IN ('r2', 'postgres', 'link')),
  filename text,
  content_type text,
  size_bytes bigint,
  sha256 text,
  object_key text,
  data bytea,
  url text,
  link_host text,
  description text,
  tags text[] NOT NULL DEFAULT '{}',
  characters text[] NOT NULL DEFAULT '{}',
  franchises text[] NOT NULL DEFAULT '{}',
  series text,
  item_id text,
  family_id text NOT NULL,
  is_current boolean NOT NULL DEFAULT true,
  is_final boolean NOT NULL DEFAULT false,
  provider text,
  model text,
  prompt text,
  cost_pence integer CHECK (cost_pence IS NULL OR cost_pence >= 0),
  rights_origin text NOT NULL DEFAULT 'unknown',
  rights_status text NOT NULL DEFAULT 'unknown',
  ip_risk text NOT NULL DEFAULT 'unknown',
  ai_generated boolean,
  owner text,
  media jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number),
  CHECK ((storage = 'link') = (url IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS content_assets_recent_idx ON content_assets (account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS content_assets_family_idx ON content_assets (account_id, family_id);
CREATE INDEX IF NOT EXISTS content_assets_item_idx ON content_assets (account_id, item_id);
CREATE INDEX IF NOT EXISTS content_assets_tags_idx ON content_assets USING gin (tags);
CREATE INDEX IF NOT EXISTS content_assets_characters_idx ON content_assets USING gin (characters);
CREATE INDEX IF NOT EXISTS content_assets_sha_idx ON content_assets (account_id, sha256);

CREATE TABLE IF NOT EXISTS content_collections (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id)
);

CREATE TABLE IF NOT EXISTS content_collection_assets (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  collection_id text NOT NULL,
  asset_id text NOT NULL,
  position integer NOT NULL DEFAULT 0,
  added_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, collection_id, asset_id),
  FOREIGN KEY (account_id, collection_id) REFERENCES content_collections (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, asset_id) REFERENCES content_assets (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_collection_assets_asset_idx ON content_collection_assets (account_id, asset_id);

-- Library events share the content audit trail.
ALTER TABLE content_events ADD COLUMN IF NOT EXISTS asset_id text;
CREATE INDEX IF NOT EXISTS content_events_asset_idx ON content_events (account_id, asset_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_assets', 'content_collections', 'content_collection_assets'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
