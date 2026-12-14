-- Linear importer: native PRJ tickets imported from synced Linear issues.
-- origin_id is the Linear issue id (the dedupe key, mirroring
-- origin_repo/origin_number for the GitHub overflow importer) and
-- origin_identifier is its human key (e.g. MUD-123). Safe to re-run.

ALTER TABLE native_tickets ADD COLUMN IF NOT EXISTS origin_id text;
ALTER TABLE native_tickets ADD COLUMN IF NOT EXISTS origin_identifier text;

-- One native ticket per imported Linear issue.
CREATE UNIQUE INDEX IF NOT EXISTS native_tickets_origin_id_idx
  ON native_tickets (origin_id)
  WHERE origin_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS native_tickets_origin_identifier_idx
  ON native_tickets (upper(origin_identifier))
  WHERE origin_identifier IS NOT NULL;
