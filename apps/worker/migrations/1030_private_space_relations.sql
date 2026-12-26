-- #202: closed-rehearsal read projection for native relation edges.
-- Both endpoints must independently satisfy the native space boundary.
-- The restricted role cannot select raw relation payloads or write edges.
DROP POLICY IF EXISTS pm_space_boundary ON public.issue_relations;
CREATE POLICY pm_space_boundary ON public.issue_relations AS RESTRICTIVE TO PUBLIC
  USING (current_user <> 'pm_space_app' OR
    (raw->'native' = 'true'::jsonb AND public.pm_space_issue_allowed(account_id, issue_id, false)
      AND public.pm_space_issue_allowed(account_id, related_issue_id, false)))
  WITH CHECK (current_user <> 'pm_space_app');
GRANT SELECT (account_id, issue_id, related_issue_id, type, direction) ON public.issue_relations TO pm_space_app;
