-- Multi-source archive. Existing Linear rows stay; new columns are backfilled
-- with source linear. Safe to re-run.

CREATE TABLE IF NOT EXISTS sources (
  id text PRIMARY KEY,
  kind text NOT NULL,
  name text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  sync_state jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_sync_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO sources (id, kind, name)
VALUES ('linear', 'linear', 'Linear')
ON CONFLICT (id) DO NOTHING;

UPDATE sources AS s
SET sync_state = jsonb_build_object('backfill', st.cursor, 'githubStatus', st.github_status, 'lastError', st.last_error),
    last_error = st.last_error,
    last_sync_at = st.updated_at
FROM sync_state AS st
WHERE s.id = 'linear' AND st.id = 1 AND (s.sync_state = '{}'::jsonb OR s.sync_state IS NULL);

ALTER TABLE teams ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE teams ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE projects ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE labels ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE labels ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE labels ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE issue_events ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE issue_events ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE issue_events ADD COLUMN IF NOT EXISTS raw jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE issues ADD COLUMN IF NOT EXISTS source_id text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS source_kind text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS external_id text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS display_id text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'issue';
ALTER TABLE issues ADD COLUMN IF NOT EXISTS scope_key text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS counts_in_stats boolean NOT NULL DEFAULT true;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS draft boolean;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS state_reason text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS review_state text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS ci_status text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS additions integer;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS deletions integer;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS merged_by text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS merged_at timestamptz;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS locked boolean;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS due_date text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS parent_id text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS sla jsonb;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS issue_type text;

UPDATE teams SET source_id = 'linear', source_kind = 'linear', external_id = COALESCE(external_id, id) WHERE source_id IS NULL;
UPDATE users SET source_id = 'linear', source_kind = 'linear', external_id = COALESCE(external_id, id) WHERE source_id IS NULL;
UPDATE projects SET source_id = 'linear', source_kind = 'linear', external_id = COALESCE(external_id, id) WHERE source_id IS NULL;
UPDATE labels SET source_id = 'linear', source_kind = 'linear', external_id = COALESCE(external_id, id) WHERE source_id IS NULL;
UPDATE comments SET source_id = 'linear', source_kind = 'linear', external_id = COALESCE(external_id, id) WHERE source_id IS NULL;
UPDATE issue_events SET source_id = 'linear', source_kind = 'linear', raw = CASE WHEN raw = '{}'::jsonb THEN COALESCE(payload, '{}'::jsonb) ELSE raw END WHERE source_id IS NULL;
UPDATE issues SET
  source_id = 'linear',
  source_kind = 'linear',
  external_id = COALESCE(external_id, id),
  display_id = COALESCE(display_id, 'linear:' || COALESCE(identifier, id)),
  kind = COALESCE(kind, 'issue'),
  counts_in_stats = COALESCE(counts_in_stats, true)
WHERE source_id IS NULL OR display_id IS NULL OR external_id IS NULL;

UPDATE issues SET display_id = 'linear:' || id
WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY display_id ORDER BY id) AS n
    FROM issues
    WHERE display_id IS NOT NULL
  ) ranked
  WHERE n > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS issues_display_id ON issues (display_id);
CREATE INDEX IF NOT EXISTS issues_source ON issues (source_kind, scope_key);
CREATE INDEX IF NOT EXISTS issues_kind ON issues (kind);
CREATE INDEX IF NOT EXISTS comments_source ON comments (source_id);
CREATE INDEX IF NOT EXISTS projects_source ON projects (source_id);
CREATE INDEX IF NOT EXISTS labels_source ON labels (source_id);
CREATE INDEX IF NOT EXISTS users_source ON users (source_id);

CREATE TABLE IF NOT EXISTS ticket_links (
  id text PRIMARY KEY,
  from_ticket text NOT NULL,
  to_ticket text NOT NULL,
  link_type text NOT NULL,
  detected_by text NOT NULL,
  confidence double precision NOT NULL DEFAULT 1,
  manual boolean NOT NULL DEFAULT false,
  suppressed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ticket_links_key ON ticket_links (from_ticket, to_ticket, link_type, detected_by);
CREATE INDEX IF NOT EXISTS ticket_links_from ON ticket_links (from_ticket);
CREATE INDEX IF NOT EXISTS ticket_links_to ON ticket_links (to_ticket);
