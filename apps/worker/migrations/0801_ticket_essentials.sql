-- Native ticket essentials: free-form labels, watchers, archive and
-- soft-delete. Due date, estimate and parent reuse the existing
-- issues.due_date / estimate / parent_id columns; external links reuse
-- attachments; related/duplicate reuse issue_relations. Safe to re-run.

ALTER TABLE native_tickets ADD COLUMN IF NOT EXISTS labels jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE native_tickets ADD COLUMN IF NOT EXISTS watchers jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE native_tickets ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE native_tickets ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS native_tickets_labels_idx
  ON native_tickets USING gin (labels);
CREATE INDEX IF NOT EXISTS issues_parent_idx
  ON issues (parent_id)
  WHERE parent_id IS NOT NULL;

-- Creator and assignee watch their tickets from the start.
UPDATE native_tickets n
SET watchers = (
  SELECT coalesce(jsonb_agg(DISTINCT agent), '[]'::jsonb)
  FROM unnest(ARRAY[n.creator_agent, i.agent_key]) AS agent
  WHERE agent IS NOT NULL AND agent <> '' AND agent <> 'github-import'
)
FROM issues i
WHERE i.id = n.issue_id AND n.watchers = '[]'::jsonb;
