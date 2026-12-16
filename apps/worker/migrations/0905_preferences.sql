-- Workspace preferences the web app used to keep only in localStorage
-- (favourites, issue columns, overview layout, appearance, command recents),
-- so agents can read and change them via /api/preferences. Safe to re-run.

CREATE TABLE IF NOT EXISTS preferences (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
