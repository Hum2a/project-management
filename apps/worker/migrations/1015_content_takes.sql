-- Take reviews and choices for compare and the animation archive (PRJ-1839, epic PRJ-1834).
-- Additive and idempotent. Account-scoped with RLS; the Worker runs as pm_app.
-- A review is one person's verdict on one take; a choice is the winner of a
-- family of takes and why. Rejecting a take never deletes it.

CREATE TABLE IF NOT EXISTS content_take_reviews (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  asset_id text NOT NULL,
  verdict text CHECK (verdict IN ('keep', 'maybe', 'reject')),
  note text,
  reviewed_by text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, asset_id),
  FOREIGN KEY (account_id, asset_id) REFERENCES content_assets (account_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS content_take_choices (
  account_id uuid NOT NULL DEFAULT coalesce(nullif(current_setting('app.account', true), '')::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid) REFERENCES accounts (id) ON DELETE CASCADE,
  family_id text NOT NULL,
  asset_id text NOT NULL,
  reason text NOT NULL,
  chosen_by text NOT NULL,
  chosen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (account_id, family_id),
  FOREIGN KEY (account_id, asset_id) REFERENCES content_assets (account_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS content_assets_final_idx ON content_assets (account_id, created_at DESC) WHERE is_final AND archived_at IS NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['content_take_reviews', 'content_take_choices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS account_isolation ON %I', t);
    EXECUTE format('CREATE POLICY account_isolation ON %I USING (account_id = nullif(current_setting(''app.account'', true), '''')::uuid) WITH CHECK (account_id = nullif(current_setting(''app.account'', true), '''')::uuid)', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO pm_app', t);
    END IF;
  END LOOP;
END $$;
