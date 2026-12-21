-- Approvals, checklist checks and rights/IP records (PRJ-1840, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- An approval is for one item version and one platform account, made by a
-- person; revoking keeps the row. Checks are per item version too.

CREATE TABLE IF NOT EXISTS content_approvals (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  item_id text NOT NULL,
  item_version integer NOT NULL CHECK (item_version >= 1),
  platform_account text NOT NULL,
  asset_id text,
  decision text NOT NULL CHECK (decision IN ('approved', 'changes_requested', 'rejected')),
  note text,
  decided_by text NOT NULL,
  via text NOT NULL,
  decided_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by text,
  revoke_reason text,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number),
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_approvals_item_idx ON content_approvals (account_id, item_id, platform_account, decided_at DESC);

CREATE TABLE IF NOT EXISTS content_checks (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  item_id text NOT NULL,
  list text NOT NULL CHECK (list IN ('review', 'rights')),
  label text NOT NULL,
  item_version integer NOT NULL,
  checked_by text NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, item_id, list, label),
  FOREIGN KEY (account_id, item_id) REFERENCES content_items (account_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS content_rights_records (
  id text NOT NULL,
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  number integer NOT NULL,
  item_id text,
  asset_id text,
  kind text NOT NULL CHECK (kind IN ('licence', 'permission', 'original-work', 'ip-decision', 'takedown', 'other')),
  decision text CHECK (decision IN ('allow', 'deny')),
  holder text,
  terms text,
  evidence_url text,
  expires_on date,
  recorded_by text NOT NULL,
  via text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by text,
  PRIMARY KEY (account_id, id),
  UNIQUE (account_id, number),
  CHECK (item_id IS NOT NULL OR asset_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS content_rights_records_item_idx ON content_rights_records (account_id, item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS content_rights_records_asset_idx ON content_rights_records (account_id, asset_id, created_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_approvals', 'content_checks', 'content_rights_records'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;

-- What gets published has its own version, so stage moves and owner or tag
-- edits do not make approvals and checks stale; real content edits do.
ALTER TABLE content_items ADD COLUMN IF NOT EXISTS content_version integer NOT NULL DEFAULT 1;
