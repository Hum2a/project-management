-- Drop archive rows imported from github:Hum2a/26.
-- This does not read or change the Hum2a/26 repository on GitHub.

DO $$
DECLARE
  doomed text[];
BEGIN
  SELECT coalesce(array_agg(id), ARRAY[]::text[]) INTO doomed
  FROM issues
  WHERE source_id = 'github:Hum2a/26'
     OR scope_key = 'Hum2a/26'
     OR display_id LIKE 'github:Hum2a/26#%'
     OR id LIKE 'github:Hum2a/26#%';

  DELETE FROM comments WHERE issue_id = ANY(doomed);
  DELETE FROM issue_events WHERE issue_id = ANY(doomed);
  DELETE FROM issue_relations WHERE issue_id = ANY(doomed) OR related_issue_id = ANY(doomed);
  DELETE FROM attachments WHERE issue_id = ANY(doomed);
  DELETE FROM ticket_links
    WHERE from_ticket = ANY(doomed) OR to_ticket = ANY(doomed)
       OR from_ticket LIKE 'github:Hum2a/26#%' OR to_ticket LIKE 'github:Hum2a/26#%';
  DELETE FROM github_pull_requests WHERE repo = 'Hum2a/26' OR issue_id = ANY(doomed);
  DELETE FROM github_pending_issues WHERE repo = 'Hum2a/26';
  DELETE FROM repo_commit_days WHERE repo = 'Hum2a/26';
  DELETE FROM repo_ci_checks WHERE repo = 'Hum2a/26';
  DELETE FROM repo_project_map WHERE repo = 'Hum2a/26';
  DELETE FROM issues WHERE id = ANY(doomed);
  DELETE FROM labels WHERE source_id = 'github:Hum2a/26' OR team_id = 'github:Hum2a/26' OR id LIKE 'github:Hum2a/26:%';
  DELETE FROM teams WHERE id = 'github:Hum2a/26' OR (source_id = 'github:Hum2a/26' AND source_kind = 'github');
  DELETE FROM sources WHERE id = 'github:Hum2a/26';
END $$;
