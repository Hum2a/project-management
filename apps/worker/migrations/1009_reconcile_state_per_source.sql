-- Per Linear workspace reconciliation cursors.
-- The original table stored a single slice at id = 1, so extra workspaces
-- such as linear:lifesmart were never compared. Additive and idempotent.

ALTER TABLE reconcile_state ADD COLUMN IF NOT EXISTS source_id text;
UPDATE reconcile_state SET source_id = 'linear' WHERE source_id IS NULL OR source_id = '';
ALTER TABLE reconcile_state ALTER COLUMN source_id SET DEFAULT 'linear';
ALTER TABLE reconcile_state ALTER COLUMN source_id SET NOT NULL;

ALTER TABLE reconcile_state ADD COLUMN IF NOT EXISTS finished boolean NOT NULL DEFAULT false;

ALTER TABLE reconcile_state DROP CONSTRAINT IF EXISTS reconcile_state_id_check;
ALTER TABLE reconcile_state DROP CONSTRAINT IF EXISTS reconcile_state_pkey;

CREATE UNIQUE INDEX IF NOT EXISTS reconcile_state_account_source_idx
  ON reconcile_state (account_id, source_id);
