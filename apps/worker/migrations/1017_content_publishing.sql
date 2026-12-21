-- Captions per platform and manual publish records (PRJ-1841, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- A publication is unique per item, platform account and content version,
-- so a retried record never counts a post twice. Projects never posts.

CREATE TABLE IF NOT EXISTS content_captions (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  item_id text NOT NULL,
  platform_account text NOT NULL,
  text text NOT NULL DEFAULT '',
  title text,
  hashtags text[] NOT NULL DEFAULT '{}',
  alt_text text,
  ai_label boolean NOT NULL DEFAULT false,
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, item_id, platform_account),
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS content_publications (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  item_id text NOT NULL,
  platform_account text NOT NULL,
  item_version integer NOT NULL,
  approval_id text NOT NULL,
  asset_id text,
  post_url text NOT NULL,
  posted_by text NOT NULL,
  via text NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT now(),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number),
  UNIQUE (account_id, item_id, platform_account, item_version),
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_captions', 'content_publications'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
