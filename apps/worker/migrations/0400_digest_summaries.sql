-- Cached AI sentence for a London digest day. A retry the same night reuses it.
CREATE TABLE IF NOT EXISTS digest_summaries (
  date date PRIMARY KEY,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
