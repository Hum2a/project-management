-- #202: synthetic-only, read-only space service credentials. No existing
-- token, principal, grant, or project is copied or issued. Human role and
-- existing account policies are unchanged.
CREATE TABLE IF NOT EXISTS public.space_service_credentials (
  account_id uuid NOT NULL DEFAULT nullif(current_setting('app.account', true), '')::uuid,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[a-f0-9]{64}$'),
  capabilities text[] NOT NULL DEFAULT ARRAY['read']::text[] CHECK (capabilities=ARRAY['read']::text[]),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL CHECK (expires_at > created_at),
  revoked_at timestamptz,
  PRIMARY KEY (account_id,id),
  FOREIGN KEY (account_id,space_id,principal_id)
    REFERENCES public.space_service_grants(account_id,space_id,principal_id) ON DELETE CASCADE
);
ALTER TABLE public.space_service_credentials ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS account_isolation ON public.space_service_credentials;
CREATE POLICY account_isolation ON public.space_service_credentials
  USING (account_id = nullif(current_setting('app.account', true), '')::uuid)
  WITH CHECK (account_id = nullif(current_setting('app.account', true), '')::uuid);
REVOKE ALL ON public.space_service_credentials FROM PUBLIC;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_service') THEN
    CREATE ROLE pm_space_service NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
    -- The account connection may enter the dedicated role for one transaction;
    -- it cannot read the verifier table through an account-wide legacy query.
    GRANT pm_space_service TO pm_app WITH INHERIT FALSE;
    REVOKE ALL ON public.space_service_credentials FROM pm_app;
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO pm_space_service;

-- Only the Worker account connection resolves a presented credential hash.
-- No human session, account-wide scope, or guessed agent label is inferred.
CREATE OR REPLACE FUNCTION public.account_for_space_service_token(p_hash text)
RETURNS TABLE(account_id uuid, space_id uuid, credential_id uuid, principal_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT k.account_id,k.space_id,k.id,k.principal_id
  FROM public.space_service_credentials k
  JOIN public.space_service_grants g ON (g.account_id,g.space_id,g.principal_id)=(k.account_id,k.space_id,k.principal_id)
  JOIN public.space_service_principals p ON p.account_id=k.account_id AND p.id=k.principal_id
  JOIN public.account_spaces s ON s.account_id=k.account_id AND s.id=k.space_id
  WHERE k.token_hash=p_hash AND k.revoked_at IS NULL AND k.expires_at>now()
    AND k.capabilities=ARRAY['read']::text[] AND 'read'=ANY(g.capabilities)
    AND p.disabled_at IS NULL AND s.archived_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.account_for_space_service_token(text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  GRANT EXECUTE ON FUNCTION public.account_for_space_service_token(text) TO pm_app;
END IF; END $$;

-- The only context permitted by the summary functions is an independently
-- verified account, space and exact credential, set transaction-locally by
-- the server. Re-check the key and current grant on every data statement.
CREATE OR REPLACE FUNCTION public.pm_space_service_context_allowed(row_account uuid,row_space uuid,row_credential uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT row_account=nullif(current_setting('app.account',true),'')::uuid
    AND row_space=nullif(current_setting('app.space_id',true),'')::uuid
    AND row_credential=nullif(current_setting('app.space_credential',true),'')::uuid
    AND EXISTS (
      SELECT 1 FROM public.space_service_credentials k
      JOIN public.space_service_grants g ON (g.account_id,g.space_id,g.principal_id)=(k.account_id,k.space_id,k.principal_id)
      JOIN public.space_service_principals p ON p.account_id=k.account_id AND p.id=k.principal_id
      JOIN public.account_spaces s ON s.account_id=k.account_id AND s.id=k.space_id
      WHERE k.account_id=row_account AND k.space_id=row_space AND k.id=row_credential
        AND k.revoked_at IS NULL AND k.expires_at>now()
        AND k.capabilities=ARRAY['read']::text[] AND 'read'=ANY(g.capabilities)
        AND p.disabled_at IS NULL AND s.archived_at IS NULL
    );
$$;
REVOKE ALL ON FUNCTION public.pm_space_service_context_allowed(uuid,uuid,uuid) FROM PUBLIC;

-- The service role has zero relation/column/sequence rights. These two
-- reviewed fixed-projection readers are its complete database surface; no
-- direct table read, arbitrary SQL, raw payload, relation traversals, write,
-- public content, or provider forwarding.
CREATE OR REPLACE FUNCTION public.pm_space_service_project_rows(row_account uuid,row_space uuid,row_credential uuid,row_limit integer,row_offset integer)
RETURNS TABLE(visible_space uuid,id text,name text,state text,progress double precision,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT row_space,p.id,p.name,p.state,p.progress,p.updated_at
  FROM (SELECT 1 WHERE row_limit BETWEEN 1 AND 101 AND row_offset BETWEEN 0 AND 10000
    AND public.pm_space_service_context_allowed(row_account,row_space,row_credential)) v
  LEFT JOIN LATERAL (
    SELECT p.id,p.name,p.state,p.progress,p.updated_at
    FROM public.space_project_assignments a
    JOIN public.projects p ON p.account_id=a.account_id AND p.id=a.project_id
    WHERE a.account_id=row_account AND a.space_id=row_space AND p.archived_at IS NULL
    ORDER BY p.name NULLS LAST,p.id
    LIMIT coalesce(least(greatest(row_limit,0),101),0) OFFSET coalesce(least(greatest(row_offset,0),10000),0)
  ) p ON true ORDER BY p.name NULLS LAST,p.id;
$$;
REVOKE ALL ON FUNCTION public.pm_space_service_project_rows(uuid,uuid,uuid,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_service_project_rows(uuid,uuid,uuid,integer,integer) TO pm_space_service;

CREATE OR REPLACE FUNCTION public.pm_space_service_ticket_rows(row_account uuid,row_space uuid,row_credential uuid,row_project text,row_limit integer,row_offset integer)
RETURNS TABLE(visible_project text,identifier text,title text,status text,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT v.id,t.identifier,t.title,t.status,t.updated_at
  FROM (
    SELECT p.id FROM public.space_project_assignments a
    JOIN public.projects p ON p.account_id=a.account_id AND p.id=a.project_id
    WHERE a.account_id=row_account AND a.space_id=row_space AND p.id=row_project AND p.archived_at IS NULL
      AND row_limit BETWEEN 1 AND 101 AND row_offset BETWEEN 0 AND 10000
      AND public.pm_space_service_context_allowed(row_account,row_space,row_credential)
  ) v
  LEFT JOIN LATERAL (
    SELECT i.identifier,i.title,n.status,i.updated_at,n.number
    FROM public.issues i JOIN public.native_tickets n ON n.account_id=i.account_id AND n.issue_id=i.id
    WHERE i.account_id=row_account AND i.project_id=v.id AND i.source_kind='projects' AND i.source_id='projects'
      AND i.deleted_at IS NULL AND i.archived_at IS NULL AND i.scope_key IS NULL AND i.raw->>'repo' IS NULL
      AND n.origin='api' AND n.origin_repo IS NULL AND n.origin_number IS NULL AND n.origin_id IS NULL
      AND n.origin_identifier IS NULL AND n.origin_url IS NULL AND n.deleted_at IS NULL AND n.archived_at IS NULL
      AND i.identifier='PRJ-' || n.number::text
    ORDER BY n.number
    LIMIT coalesce(least(greatest(row_limit,0),101),0) OFFSET coalesce(least(greatest(row_offset,0),10000),0)
  ) t ON true ORDER BY t.number;
$$;
REVOKE ALL ON FUNCTION public.pm_space_service_ticket_rows(uuid,uuid,uuid,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_service_ticket_rows(uuid,uuid,uuid,text,integer,integer) TO pm_space_service;
