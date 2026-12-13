-- Permanent archive of a Linear workspace. Rows in issues are never deleted.
-- A Linear remove sets deleted_at. Archived issues stay, with archived_at set.

CREATE TABLE teams (
  id text PRIMARY KEY,
  key text,
  name text,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id text PRIMARY KEY,
  name text,
  display_name text,
  email text,
  active boolean,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE projects (
  id text PRIMARY KEY,
  name text,
  slug text,
  description text,
  state text,
  progress double precision,
  start_date text,
  target_date text,
  url text,
  team_id text,
  updated_at timestamptz,
  archived_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE milestones (
  id text PRIMARY KEY,
  project_id text,
  name text,
  description text,
  target_date text,
  sort_order integer,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE labels (
  id text PRIMARY KEY,
  name text,
  color text,
  parent_id text,
  is_group boolean NOT NULL DEFAULT false,
  team_id text,
  deleted_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cycles (
  id text PRIMARY KEY,
  team_id text,
  name text,
  number integer,
  starts_at timestamptz,
  ends_at timestamptz,
  completed_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE issues (
  id text PRIMARY KEY,
  identifier text,
  title text,
  description text,
  state_id text,
  state_name text,
  state_type text,
  priority integer,
  estimate integer,
  project_id text,
  milestone_id text,
  team_id text,
  cycle_id text,
  assignee_id text,
  creator_id text,
  agent_label_id text,
  agent_key text,
  url text,
  created_at timestamptz,
  updated_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  canceled_at timestamptz,
  archived_at timestamptz,
  deleted_at timestamptz,
  picked_up_at timestamptz,
  blocked boolean NOT NULL DEFAULT false,
  labels jsonb NOT NULL DEFAULT '[]'::jsonb,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX issues_identifier ON issues (identifier);
CREATE INDEX issues_agent ON issues (agent_key);
CREATE INDEX issues_project ON issues (project_id);
CREATE INDEX issues_milestone ON issues (milestone_id);
CREATE INDEX issues_state ON issues (state_type);
CREATE INDEX issues_updated ON issues (updated_at DESC);
CREATE INDEX issues_blocked ON issues (blocked) WHERE blocked;
CREATE INDEX issues_completed ON issues (completed_at);

CREATE TABLE issue_relations (
  id text PRIMARY KEY,
  issue_id text NOT NULL,
  related_issue_id text,
  type text NOT NULL,
  direction text NOT NULL,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX issue_relations_issue ON issue_relations (issue_id);

-- Append-only. Webhook retries and history backfill share (source, external_id).
CREATE TABLE issue_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  issue_id text,
  event_type text NOT NULL,
  occurred_at timestamptz NOT NULL,
  actor_id text,
  actor_name text,
  source text NOT NULL,
  external_id text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (source, external_id)
);

CREATE INDEX issue_events_issue_time ON issue_events (issue_id, occurred_at);

CREATE TABLE comments (
  id text PRIMARY KEY,
  issue_id text,
  body text,
  user_id text,
  user_name text,
  url text,
  created_at timestamptz,
  updated_at timestamptz,
  deleted_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX comments_issue ON comments (issue_id, created_at);

CREATE TABLE attachments (
  id text PRIMARY KEY,
  issue_id text,
  title text,
  subtitle text,
  url text,
  source_type text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz,
  updated_at timestamptz,
  deleted_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX attachments_issue ON attachments (issue_id);

CREATE TABLE project_updates (
  id text PRIMARY KEY,
  project_id text,
  body text,
  health text,
  user_id text,
  url text,
  created_at timestamptz,
  updated_at timestamptz,
  deleted_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id text PRIMARY KEY,
  title text,
  content text,
  project_id text,
  creator_id text,
  url text,
  updated_at timestamptz,
  archived_at timestamptz,
  deleted_at timestamptz,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  synced_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotency key is the Linear-Delivery id (or a body hash). webhook_id is the
-- webhook itself and repeats across deliveries. applied stays false until the
-- changeset commits, so a retry after a crash can continue.
CREATE TABLE webhook_receipts (
  id text PRIMARY KEY,
  webhook_id text,
  type text,
  action text,
  applied boolean NOT NULL DEFAULT false,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sync_state (
  id integer PRIMARY KEY CHECK (id = 1),
  cursor jsonb NOT NULL,
  last_error text,
  github_status text NOT NULL DEFAULT 'unknown',
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Cache of GitHub issues labelled linear-pending. Not the Linear archive.
CREATE TABLE github_pending_issues (
  repo text NOT NULL,
  number integer NOT NULL,
  title text NOT NULL,
  url text NOT NULL,
  state text NOT NULL,
  updated_at timestamptz,
  synced_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (repo, number)
);
