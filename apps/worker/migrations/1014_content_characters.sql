-- Character sheets and reference packs (PRJ-1838, epic PRJ-1834; Humza 2026-12-21).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- A character is a sheet; its reference images are library assets in slots.

CREATE TABLE IF NOT EXISTS content_characters (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  aliases text[] NOT NULL DEFAULT '{}',
  series text,
  description text,
  personality text,
  voice text,
  palette jsonb NOT NULL DEFAULT '[]'::jsonb,
  relationships jsonb NOT NULL DEFAULT '[]'::jsonb,
  rights_origin text NOT NULL DEFAULT 'unknown',
  rights_status text NOT NULL DEFAULT 'unknown',
  ip_risk text NOT NULL DEFAULT 'unknown',
  franchises text[] NOT NULL DEFAULT '{}',
  owner text,
  notes text,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number)
);
-- One live sheet per name; an archived one can be reused.
CREATE UNIQUE INDEX IF NOT EXISTS content_characters_name_idx ON content_characters (account_id, lower(name)) WHERE archived_at IS NULL;

CREATE TABLE IF NOT EXISTS content_character_references (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  character_id text NOT NULL,
  asset_id text NOT NULL,
  slot text NOT NULL CHECK (slot IN ('turnaround-front', 'turnaround-three-quarter', 'turnaround-side', 'turnaround-back', 'expression', 'pose', 'outfit', 'palette', 'other')),
  label text NOT NULL DEFAULT '',
  is_primary boolean NOT NULL DEFAULT false,
  position integer NOT NULL DEFAULT 0,
  PRIMARY KEY (account_id, character_id, asset_id, slot, label),
  FOREIGN KEY (account_id, character_id) REFERENCES content_characters (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, asset_id) REFERENCES content_assets (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_character_references_asset_idx ON content_character_references (account_id, asset_id);

ALTER TABLE content_events ADD COLUMN IF NOT EXISTS character_id text;
CREATE INDEX IF NOT EXISTS content_events_character_idx ON content_events (account_id, character_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_characters', 'content_character_references'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
