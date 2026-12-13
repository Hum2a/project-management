-- GitHub pull requests, commit days, CI history, pending-issue detail,
-- and repo-to-project mapping. Additive and safe to re-run.

ALTER TABLE github_pending_issues ADD COLUMN IF NOT EXISTS body text;
ALTER TABLE github_pending_issues ADD COLUMN IF NOT EXISTS labels jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE github_pending_issues ADD COLUMN IF NOT EXISTS agent_key text;

CREATE TABLE IF NOT EXISTS github_pull_requests (
  id text PRIMARY KEY,
  repo text NOT NULL,
  number integer NOT NULL,
  title text,
  state text,
  draft boolean,
  author text,
  created_at timestamptz,
  merged_at timestamptz,
  closed_at timestamptz,
  additions integer,
  deletions integer,
  changed_files integer,
  head_branch text,
  issue_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS github_pull_requests_repo_number ON github_pull_requests (repo, number);

CREATE TABLE IF NOT EXISTS repo_commit_days (
  repo text NOT NULL,
  day date NOT NULL,
  commits integer NOT NULL,
  PRIMARY KEY (repo, day)
);

CREATE TABLE IF NOT EXISTS repo_ci_checks (
  repo text NOT NULL,
  sha text NOT NULL,
  ref text,
  conclusion text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (repo, sha)
);

CREATE TABLE IF NOT EXISTS repo_project_map (
  repo text PRIMARY KEY,
  project_id text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
