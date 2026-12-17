-- PRJ-774: site-wide Workers AI ceiling, shared across accounts.
-- Deliberately no account_id / RLS: this is a global counter, not account data.
CREATE TABLE IF NOT EXISTS ai_site_usage (
  day date PRIMARY KEY,
  calls integer NOT NULL DEFAULT 0 CHECK (calls >= 0)
);
