-- Cursor for sliced reconciliation. Reports stay in reconciliations.
-- Additive and idempotent.

CREATE TABLE IF NOT EXISTS reconcile_state (
  id integer PRIMARY KEY CHECK (id = 1),
  after text,
  linear_count integer NOT NULL DEFAULT 0,
  missing_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  stale_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
