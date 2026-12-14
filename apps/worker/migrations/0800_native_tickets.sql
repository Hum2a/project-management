-- Native "projects" tickets (PRJ-<n>). A native ticket is a row in issues
-- with source_kind 'projects', so lists, filters, project pages and the
-- blockers report include it beside Linear and GitHub rows. This table holds
-- the fields issues has no column for. Safe to re-run.

INSERT INTO sources (id, kind, name)
VALUES ('projects', 'projects', 'Projects')
ON CONFLICT (id) DO NOTHING;

CREATE SEQUENCE IF NOT EXISTS native_ticket_number_seq;

CREATE TABLE IF NOT EXISTS native_tickets (
  issue_id text PRIMARY KEY,
  number integer NOT NULL UNIQUE,
  creator_agent text NOT NULL,
  creator_login text,
  auth_via text,
  status text NOT NULL DEFAULT 'todo',
  origin text NOT NULL DEFAULT 'api',
  origin_repo text,
  origin_number integer,
  origin_url text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT native_tickets_status CHECK (
    status IN ('backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled')
  )
);

-- Overflow importer dedupe: one native ticket per imported GitHub issue.
CREATE UNIQUE INDEX IF NOT EXISTS native_tickets_origin_idx
  ON native_tickets (origin_repo, origin_number)
  WHERE origin_repo IS NOT NULL AND origin_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS native_tickets_creator_idx ON native_tickets (creator_agent);

-- Agent who wrote a native comment. Synced comments leave this null.
ALTER TABLE comments ADD COLUMN IF NOT EXISTS author_agent text;
ALTER TABLE comments ADD COLUMN IF NOT EXISTS author_login text;

CREATE INDEX IF NOT EXISTS issues_projects_source_idx
  ON issues (updated_at DESC)
  WHERE source_kind = 'projects';
