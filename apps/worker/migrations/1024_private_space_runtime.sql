-- #202: opt-in database boundary for the staged native space path. This role
-- cannot log in and is entered only for one scoped transaction by pm_app.
-- No existing row is assigned a space and legacy pm_app keeps its grants.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_space_app') THEN
    CREATE ROLE pm_space_app NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pm_app') THEN
    GRANT pm_space_app TO pm_app WITH INHERIT FALSE;
  END IF;
END $$;

-- The definer reads control-plane rows under a fixed path. Its only inputs
-- are row identities; the transaction context is supplied by the verified
-- session in the Worker. An account role never implies membership.
CREATE OR REPLACE FUNCTION public.pm_space_project_allowed(row_account uuid, row_project text, write_access boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT row_account = nullif(current_setting('app.account', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM public.account_spaces s
      JOIN public.space_memberships m ON m.account_id=s.account_id AND m.space_id=s.id
      JOIN public.space_project_assignments a ON a.account_id=s.account_id AND a.space_id=s.id
      WHERE s.account_id=row_account AND s.id=nullif(current_setting('app.space_id', true), '')::uuid
        AND s.archived_at IS NULL AND m.user_id=nullif(current_setting('app.space_user', true), '')
        AND (NOT write_access OR m.role IN ('editor','admin')) AND a.project_id=row_project
    );
$$;
REVOKE ALL ON FUNCTION public.pm_space_project_allowed(uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_project_allowed(uuid,text,boolean) TO pm_space_app;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  GRANT EXECUTE ON FUNCTION public.pm_space_project_allowed(uuid,text,boolean) TO pm_app;
END IF; END $$;

CREATE OR REPLACE FUNCTION public.pm_space_issue_allowed(row_account uuid, row_issue text, write_access boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.issues i
    JOIN public.native_tickets n ON n.account_id=i.account_id AND n.issue_id=i.id
    WHERE i.account_id=row_account AND i.id=row_issue AND i.source_kind='projects'
      AND i.source_id='projects' AND i.deleted_at IS NULL AND i.archived_at IS NULL
      AND i.scope_key IS NULL AND i.raw->>'repo' IS NULL
      AND n.origin='api' AND n.origin_repo IS NULL AND n.origin_number IS NULL
      AND n.origin_id IS NULL AND n.origin_identifier IS NULL AND n.origin_url IS NULL
      AND n.deleted_at IS NULL AND n.archived_at IS NULL
      AND i.identifier='PRJ-' || n.number::text
      AND public.pm_space_project_allowed(row_account, i.project_id, write_access));
$$;
REVOKE ALL ON FUNCTION public.pm_space_issue_allowed(uuid,text,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_issue_allowed(uuid,text,boolean) TO pm_space_app;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  GRANT EXECUTE ON FUNCTION public.pm_space_issue_allowed(uuid,text,boolean) TO pm_app;
END IF; END $$;

CREATE OR REPLACE FUNCTION public.pm_space_ticket_rename_safe(row_account uuid, row_issue text, row_identifier text, row_slug text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.pm_space_issue_allowed(row_account,row_issue,true)
    AND row_slug IS NOT NULL AND lower(btrim(row_slug)) ~ '^[a-z0-9][a-z0-9._:-]{0,119}$'
    AND NOT EXISTS (SELECT 1 FROM public.issues child WHERE child.account_id=row_account AND child.parent_id=row_issue)
    AND NOT EXISTS (SELECT 1 FROM public.issue_relations r WHERE r.account_id=row_account AND (r.issue_id=row_issue OR r.related_issue_id=row_issue))
    AND NOT EXISTS (SELECT 1 FROM public.ticket_links l WHERE l.account_id=row_account
      AND (l.from_ticket IN (row_issue,row_identifier) OR l.to_ticket IN (row_issue,row_identifier)))
    AND NOT EXISTS (SELECT 1 FROM public.content_ticket_links l WHERE l.account_id=row_account
      AND l.ticket_ref IN (row_issue,row_identifier))
    AND NOT EXISTS (SELECT 1 FROM public.attachments a WHERE a.account_id=row_account AND a.issue_id=row_issue)
    AND NOT EXISTS (SELECT 1 FROM public.project_agent_restrictions r
      WHERE r.account_id=row_account AND r.project_slug=lower(btrim(row_slug)) AND cardinality(r.allowed_agents)>0);
$$;
REVOKE ALL ON FUNCTION public.pm_space_ticket_rename_safe(uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_ticket_rename_safe(uuid,text,text,text) TO pm_space_app;

-- Keep a successful title edit serialized with membership revocation,
-- unassignment and space archival without granting metadata UPDATE rights to
-- the restricted role (Postgres requires UPDATE privilege for FOR SHARE).
CREATE OR REPLACE FUNCTION public.pm_space_lock_project(row_account uuid, row_project text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT row_account = nullif(current_setting('app.account', true), '')::uuid AND EXISTS (
    SELECT 1 FROM public.account_spaces s
    JOIN public.space_memberships m ON m.account_id=s.account_id AND m.space_id=s.id
    JOIN public.space_project_assignments a ON a.account_id=s.account_id AND a.space_id=s.id
    JOIN public.projects p ON p.account_id=a.account_id AND p.id=a.project_id
    WHERE s.account_id=row_account AND s.id=nullif(current_setting('app.space_id',true),'')::uuid
      AND s.archived_at IS NULL AND m.user_id=nullif(current_setting('app.space_user',true),'')
      AND m.role IN ('editor','admin') AND p.id=row_project AND p.archived_at IS NULL
    FOR SHARE OF s,m,a,p
  );
$$;
REVOKE ALL ON FUNCTION public.pm_space_lock_project(uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_lock_project(uuid,text) TO pm_space_app;

-- account_audit is an account control-plane table without RLS. Expose only
-- this checked append operation to the restricted role, never table INSERT.
CREATE OR REPLACE FUNCTION public.pm_space_log_rename(row_account uuid, row_issue text, row_identifier text,
  actor_user text, actor_email text, row_space uuid, row_project text)
RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF row_account IS DISTINCT FROM nullif(current_setting('app.account',true),'')::uuid
    OR row_space IS DISTINCT FROM nullif(current_setting('app.space_id',true),'')::uuid
    OR actor_user IS DISTINCT FROM nullif(current_setting('app.space_user',true),'')
    OR NOT public.pm_space_issue_allowed(row_account,row_issue,true)
    OR NOT EXISTS (SELECT 1 FROM public.issues i WHERE i.account_id=row_account AND i.id=row_issue
      AND i.identifier=row_identifier AND i.project_id=row_project) THEN
    RAISE EXCEPTION 'space audit scope denied' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.account_audit(account_id,actor_user,actor_email,action,target,detail)
  VALUES (row_account,actor_user,actor_email,'space.ticket.rename',row_identifier,
    jsonb_build_object('spaceId',row_space::text,'projectId',row_project));
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.pm_space_log_rename(uuid,text,text,text,text,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_log_rename(uuid,text,text,text,text,uuid,text) TO pm_space_app;

-- Restrictive policies combine with the existing canonical account policy.
-- The current_user condition preserves old pm_app behavior even if a role
-- membership is inherited by an older Postgres deployment.
DO $$ BEGIN
  DROP POLICY IF EXISTS pm_space_boundary ON public.projects;
  CREATE POLICY pm_space_boundary ON public.projects AS RESTRICTIVE TO PUBLIC
    USING (current_user <> 'pm_space_app' OR public.pm_space_project_allowed(account_id,id,false));
  DROP POLICY IF EXISTS pm_space_boundary ON public.issues;
  CREATE POLICY pm_space_boundary ON public.issues AS RESTRICTIVE TO PUBLIC
    USING (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id,id,false))
    WITH CHECK (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id,id,true));
  DROP POLICY IF EXISTS pm_space_boundary ON public.native_tickets;
  CREATE POLICY pm_space_boundary ON public.native_tickets AS RESTRICTIVE TO PUBLIC
    USING (current_user <> 'pm_space_app' OR (origin='api' AND origin_repo IS NULL
      AND origin_number IS NULL AND origin_id IS NULL AND origin_identifier IS NULL
      AND origin_url IS NULL AND deleted_at IS NULL AND archived_at IS NULL
      AND public.pm_space_issue_allowed(account_id,issue_id,false)))
    WITH CHECK (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id,issue_id,true));
  DROP POLICY IF EXISTS pm_space_boundary ON public.account_spaces;
  CREATE POLICY pm_space_boundary ON public.account_spaces AS RESTRICTIVE TO PUBLIC
    USING (current_user <> 'pm_space_app' OR (id=nullif(current_setting('app.space_id',true),'')::uuid
      AND archived_at IS NULL AND EXISTS (SELECT 1 FROM public.space_memberships m
        WHERE m.account_id=account_spaces.account_id AND m.space_id=account_spaces.id
          AND m.user_id=nullif(current_setting('app.space_user',true),''))));
  DROP POLICY IF EXISTS pm_space_boundary ON public.space_memberships;
  CREATE POLICY pm_space_boundary ON public.space_memberships AS RESTRICTIVE TO PUBLIC
    USING (current_user <> 'pm_space_app' OR (space_id=nullif(current_setting('app.space_id',true),'')::uuid
      AND user_id=nullif(current_setting('app.space_user',true),'')));
  DROP POLICY IF EXISTS pm_space_boundary ON public.space_project_assignments;
  CREATE POLICY pm_space_boundary ON public.space_project_assignments AS RESTRICTIVE TO PUBLIC
    USING (current_user <> 'pm_space_app' OR public.pm_space_project_allowed(account_id,project_id,false));
  DROP POLICY IF EXISTS pm_space_boundary ON public.issue_events;
  CREATE POLICY pm_space_boundary ON public.issue_events AS RESTRICTIVE TO PUBLIC
    WITH CHECK (current_user <> 'pm_space_app' OR public.pm_space_issue_allowed(account_id,issue_id,true));
END $$;

GRANT USAGE ON SCHEMA public TO pm_space_app;
REVOKE ALL ON public.issue_relations, public.ticket_links, public.content_ticket_links,
  public.attachments, public.project_agent_restrictions FROM pm_space_app;
GRANT SELECT ON public.account_spaces, public.space_memberships, public.space_project_assignments,
  public.projects, public.issues, public.native_tickets TO pm_space_app;
GRANT UPDATE (title,updated_at,synced_at) ON public.issues TO pm_space_app;
GRANT UPDATE (updated_at) ON public.native_tickets TO pm_space_app;
REVOKE ALL ON public.account_audit FROM pm_space_app;
GRANT INSERT ON public.issue_events TO pm_space_app;
