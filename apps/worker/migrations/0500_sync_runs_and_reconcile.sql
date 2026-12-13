-- Observability for sync slices and reconciliation reports.
-- Additive and idempotent. Existing rows are left in place.

CREATE TABLE IF NOT EXISTS sync_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  trigger text NOT NULL,
  start_phase text,
  end_phase text,
  requests integer NOT NULL DEFAULT 0,
  error text
);

CREATE INDEX IF NOT EXISTS sync_runs_started ON sync_runs (started_at DESC);

CREATE TABLE IF NOT EXISTS reconciliations (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  checked_at timestamptz NOT NULL DEFAULT now(),
  linear_count integer,
  archive_count integer,
  missing_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  stale_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
  note text
);

CREATE INDEX IF NOT EXISTS reconciliations_checked ON reconciliations (checked_at DESC);
