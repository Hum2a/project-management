-- Ticket effort & scope estimation fields on `issues`.
-- All columns are nullable so existing tickets, synced rows, and API callers
-- continue working unchanged. Safe to re-run (additive and idempotent).

ALTER TABLE issues ADD COLUMN IF NOT EXISTS difficulty text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS estimated_hours double precision;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS actual_hours double precision;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS complexity text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS tshirt_size text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS uncertainty text;
ALTER TABLE issues ADD COLUMN IF NOT EXISTS effort_notes text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issues_difficulty_known') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_difficulty_known CHECK (
      difficulty IS NULL OR difficulty IN ('trivial', 'easy', 'medium', 'hard', 'very_hard', 'extreme')
    ) NOT VALID;
    ALTER TABLE issues VALIDATE CONSTRAINT issues_difficulty_known;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issues_estimated_hours_range') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_estimated_hours_range CHECK (
      estimated_hours IS NULL OR (estimated_hours >= 0 AND estimated_hours <= 10000)
    ) NOT VALID;
    ALTER TABLE issues VALIDATE CONSTRAINT issues_estimated_hours_range;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issues_actual_hours_range') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_actual_hours_range CHECK (
      actual_hours IS NULL OR (actual_hours >= 0 AND actual_hours <= 10000)
    ) NOT VALID;
    ALTER TABLE issues VALIDATE CONSTRAINT issues_actual_hours_range;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issues_complexity_known') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_complexity_known CHECK (
      complexity IS NULL OR complexity IN ('low', 'moderate', 'high', 'very_high')
    ) NOT VALID;
    ALTER TABLE issues VALIDATE CONSTRAINT issues_complexity_known;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issues_tshirt_size_known') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_tshirt_size_known CHECK (
      tshirt_size IS NULL OR tshirt_size IN ('xs', 's', 'm', 'l', 'xl', 'xxl')
    ) NOT VALID;
    ALTER TABLE issues VALIDATE CONSTRAINT issues_tshirt_size_known;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'issues_uncertainty_known') THEN
    ALTER TABLE issues ADD CONSTRAINT issues_uncertainty_known CHECK (
      uncertainty IS NULL OR uncertainty IN ('low', 'medium', 'high')
    ) NOT VALID;
    ALTER TABLE issues VALIDATE CONSTRAINT issues_uncertainty_known;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS issues_difficulty_idx
  ON issues (difficulty)
  WHERE difficulty IS NOT NULL;

CREATE INDEX IF NOT EXISTS issues_tshirt_size_idx
  ON issues (tshirt_size)
  WHERE tshirt_size IS NOT NULL;
