-- Content management foundation (PRJ-1835, epic PRJ-1834; Humza 2026-12-21).
-- Additive and idempotent. Every table is account-scoped with RLS; the Worker
-- connects as pm_app (no BYPASSRLS). Platform credentials are never stored
-- here: credential_ref names a Worker secret only.

CREATE TABLE IF NOT EXISTS content_items (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  slug text NOT NULL,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  type text NOT NULL,
  stage text NOT NULL DEFAULT 'idea',
  resume_stage text,
  blocker jsonb,
  stage_reason text,
  summary text,
  project_id text,
  series text,
  owner text,
  assignees text[] NOT NULL DEFAULT '{}',
  priority smallint NOT NULL DEFAULT 0 CHECK (priority BETWEEN 0 AND 4),
  due_at timestamptz,
  timezone text NOT NULL DEFAULT 'Europe/London',
  language text NOT NULL DEFAULT 'en-GB',
  tags text[] NOT NULL DEFAULT '{}',
  topics text[] NOT NULL DEFAULT '{}',
  franchises text[] NOT NULL DEFAULT '{}',
  characters text[] NOT NULL DEFAULT '{}',
  collaborators text[] NOT NULL DEFAULT '{}',
  rights_origin text NOT NULL DEFAULT 'unknown',
  rights_status text NOT NULL DEFAULT 'unknown',
  ip_risk text NOT NULL DEFAULT 'unknown',
  licence_notes text,
  ai_generated boolean,
  parent_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  version integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number),
  UNIQUE (account_id, slug)
);
CREATE INDEX IF NOT EXISTS content_items_stage_idx ON content_items (account_id, stage, updated_at DESC);
CREATE INDEX IF NOT EXISTS content_items_type_idx ON content_items (account_id, type, updated_at DESC);
CREATE INDEX IF NOT EXISTS content_items_project_idx ON content_items (account_id, project_id);
CREATE INDEX IF NOT EXISTS content_items_parent_idx ON content_items (account_id, parent_id);
CREATE INDEX IF NOT EXISTS content_items_tags_idx ON content_items USING gin (tags);
CREATE INDEX IF NOT EXISTS content_items_characters_idx ON content_items USING gin (characters);

CREATE TABLE IF NOT EXISTS content_platform_accounts (
  key text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  platform text NOT NULL,
  handle text NOT NULL,
  label text,
  owner text,
  purpose text,
  rules jsonb NOT NULL DEFAULT '{}'::jsonb,
  credential_ref text,
  connection text NOT NULL DEFAULT 'unknown' CHECK (connection IN ('unknown', 'not-connected', 'manual', 'connected', 'error')),
  connection_checked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  PRIMARY KEY (account_id, key),
  UNIQUE (account_id, platform, handle)
);

CREATE TABLE IF NOT EXISTS content_targets (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  item_id text NOT NULL,
  platform_account text NOT NULL,
  publish_state text NOT NULL DEFAULT 'planned'
    CHECK (publish_state IN ('planned', 'approved', 'scheduled', 'publishing', 'published', 'failed', 'cancelled')),
  post_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, item_id, platform_account),
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, platform_account) REFERENCES content_platform_accounts (account_id, key)
);

CREATE TABLE IF NOT EXISTS content_ticket_links (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  item_id text NOT NULL,
  ticket_ref text NOT NULL CHECK (length(ticket_ref) BETWEEN 1 AND 200),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, item_id, ticket_ref),
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_ticket_links_ticket_idx ON content_ticket_links (account_id, ticket_ref);

-- Audit trail: who did what, when, through which surface, with before/after.
-- item_id is null for platform-account events. Rows are never updated.
CREATE TABLE IF NOT EXISTS content_events (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  item_id text,
  platform_account text,
  actor text NOT NULL,
  via text NOT NULL CHECK (via IN ('ui', 'api', 'mcp', 'system')),
  action text NOT NULL,
  before jsonb,
  after jsonb,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, id)
);
CREATE INDEX IF NOT EXISTS content_events_item_idx ON content_events (account_id, item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS content_events_recent_idx ON content_events (account_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_items', 'content_platform_accounts', 'content_targets', 'content_ticket_links', 'content_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
