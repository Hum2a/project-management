-- #202: closed-rehearsal read projection for confidential native comments.
-- Additive only; no existing comment is moved or granted to a real space.
-- The same restrictive boundary as issues protects direct pm_space_app reads;
-- the Worker still rechecks membership, space, project mapping and native
-- provenance in the same statement and projects bounded inert fields.
DROP POLICY IF EXISTS pm_space_boundary ON public.comments;
CREATE POLICY pm_space_boundary ON public.comments AS RESTRICTIVE TO PUBLIC
  USING (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id, issue_id, false))
  WITH CHECK (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id, issue_id, true));
GRANT SELECT ON public.comments TO pm_space_app;
