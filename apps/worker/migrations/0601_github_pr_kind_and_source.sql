-- GitHub issue-API pull requests were stored as kind issue, and detail
-- updates wrote source_id linear onto source_kind github rows.
-- Point each row at github:<owner>/<repo> and restore pull_request.

UPDATE issues
SET kind = 'pull_request'
WHERE source_kind = 'github'
  AND COALESCE(kind, 'issue') <> 'pull_request'
  AND (
    raw ? 'pull_request'
    OR COALESCE(url, '') ~ '/pull/[0-9]+'
    OR COALESCE(raw->>'html_url', '') ~ '/pull/[0-9]+'
  );

UPDATE issues
SET source_id = 'github:' || substring(display_id from '^github:([^#]+)#[0-9]+$')
WHERE source_kind = 'github'
  AND display_id ~ '^github:[^#]+#[0-9]+$'
  AND source_id IS DISTINCT FROM ('github:' || substring(display_id from '^github:([^#]+)#[0-9]+$'));

UPDATE issues
SET scope_key = substring(source_id from '^github:(.+)$')
WHERE source_kind = 'github'
  AND source_id ~ '^github:[^/]+/.+$'
  AND (scope_key IS NULL OR scope_key = '');
