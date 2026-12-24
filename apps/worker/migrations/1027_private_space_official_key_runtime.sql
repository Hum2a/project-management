-- #202 official Better Auth API-key store and immutable explicit space binding.
-- Empty, inactive foundation: no existing key is classified, imported, copied
-- or issued. Legacy token/verifier and grant paths remain unchanged.
CREATE SCHEMA IF NOT EXISTS pm_space_plugin;
REVOKE ALL ON SCHEMA pm_space_plugin FROM PUBLIC;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_plugin_verifier') THEN
    CREATE ROLE pm_space_plugin_verifier NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_plugin_reader') THEN
    CREATE ROLE pm_space_plugin_reader NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
    GRANT pm_space_plugin_verifier,pm_space_plugin_reader TO pm_app WITH INHERIT FALSE;
  END IF;
END $$;

-- Exact pinned Better Auth 1.7.30 API-key physical field names. The
-- verifier can read only this control-plane table and atomically update the
-- official plugin's quota fields. No mint/update/delete of key authority.
CREATE TABLE IF NOT EXISTS pm_space_plugin.apikey (
  id text PRIMARY KEY,
  "configId" text NOT NULL CHECK ("configId"='private-space-runtime'),
  name text,
  start text,
  "referenceId" text NOT NULL,
  prefix text NOT NULL CHECK (prefix='pm_space_service_plugin_'),
  key text NOT NULL UNIQUE CHECK (key ~ '^[A-Za-z0-9_-]{43}$'),
  "refillInterval" integer CHECK ("refillInterval" IS NULL),
  "refillAmount" integer CHECK ("refillAmount" IS NULL),
  "lastRefillAt" timestamptz CHECK ("lastRefillAt" IS NULL),
  enabled boolean NOT NULL DEFAULT true,
  "rateLimitEnabled" boolean NOT NULL DEFAULT true CHECK ("rateLimitEnabled"),
  "rateLimitTimeWindow" integer NOT NULL CHECK ("rateLimitTimeWindow"=60000),
  "rateLimitMax" integer NOT NULL CHECK ("rateLimitMax" BETWEEN 1 AND 60),
  "requestCount" integer NOT NULL DEFAULT 0 CHECK ("requestCount">=0),
  remaining integer CHECK (remaining IS NULL),
  "lastRequest" timestamptz,
  "expiresAt" timestamptz NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "updatedAt" timestamptz NOT NULL,
  permissions text NOT NULL CHECK (permissions::jsonb='{"space":["read"]}'::jsonb),
  -- Official plugin serializes an absent metadata value as JSON text null.
  metadata text CHECK (metadata IS NULL OR metadata='null'),
  CHECK ("expiresAt">"createdAt" AND "expiresAt"<="createdAt"+interval '90 days')
);
REVOKE ALL ON pm_space_plugin.apikey FROM PUBLIC;
ALTER TABLE pm_space_plugin.apikey ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='pm_space_plugin.apikey'::regclass AND polname='plugin_verify_read') THEN
  CREATE POLICY plugin_verify_read ON pm_space_plugin.apikey FOR SELECT TO pm_space_plugin_verifier USING (true);
END IF; END $$;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='pm_space_plugin.apikey'::regclass AND polname='plugin_verify_quota') THEN
  CREATE POLICY plugin_verify_quota ON pm_space_plugin.apikey FOR UPDATE TO pm_space_plugin_verifier USING (true) WITH CHECK (true);
END IF; END $$;
GRANT USAGE ON SCHEMA pm_space_plugin TO pm_space_plugin_verifier;
GRANT SELECT ON pm_space_plugin.apikey TO pm_space_plugin_verifier;
GRANT UPDATE ("requestCount","lastRequest","updatedAt") ON pm_space_plugin.apikey TO pm_space_plugin_verifier;

CREATE TABLE IF NOT EXISTS public.space_plugin_bindings (
  account_id uuid NOT NULL,
  space_id uuid NOT NULL,
  principal_id uuid NOT NULL,
  plugin_key_id text NOT NULL UNIQUE REFERENCES pm_space_plugin.apikey(id) ON DELETE RESTRICT,
  owner_reference text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  PRIMARY KEY(account_id,plugin_key_id),
  FOREIGN KEY(account_id,space_id,principal_id)
    REFERENCES public.space_service_grants(account_id,space_id,principal_id) ON DELETE CASCADE
);
ALTER TABLE public.space_plugin_bindings ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='public.space_plugin_bindings'::regclass AND polname='account_isolation') THEN
  CREATE POLICY account_isolation ON public.space_plugin_bindings
    USING (account_id=nullif(current_setting('app.account', true), '')::uuid)
    WITH CHECK (account_id=nullif(current_setting('app.account', true), '')::uuid);
END IF; END $$;
REVOKE ALL ON public.space_plugin_bindings FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  REVOKE ALL ON public.space_plugin_bindings FROM pm_app;
  REVOKE ALL ON SCHEMA pm_space_plugin FROM pm_app;
  REVOKE ALL ON pm_space_plugin.apikey FROM pm_app;
END IF; END $$;

-- Revoking an explicit grant deletes its binding by FK cascade. Disable its
-- official verifier in the same database transaction, before deleting the
-- binding, so regranting cannot resurrect the old key. Binding updates only
-- permit one-way revoke; no reassign, owner-reference change or re-enable.
CREATE OR REPLACE FUNCTION public.pm_space_plugin_retire_binding()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF (NEW.account_id,NEW.space_id,NEW.principal_id,NEW.plugin_key_id,NEW.owner_reference,NEW.created_at)
       IS DISTINCT FROM (OLD.account_id,OLD.space_id,OLD.principal_id,OLD.plugin_key_id,OLD.owner_reference,OLD.created_at)
       OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL THEN
      RAISE EXCEPTION 'plugin binding is immutable except one-way revoke';
    END IF;
  END IF;
  UPDATE pm_space_plugin.apikey SET enabled=false,"updatedAt"=now() WHERE id=OLD.plugin_key_id;
  IF TG_OP='DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_retire_binding() FROM PUBLIC;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.space_plugin_bindings'::regclass AND tgname='space_plugin_binding_retire') THEN
  CREATE TRIGGER space_plugin_binding_retire BEFORE DELETE OR UPDATE ON public.space_plugin_bindings
    FOR EACH ROW EXECUTE FUNCTION public.pm_space_plugin_retire_binding();
END IF; END $$;

-- Only trusted server code calls this after the official plugin verifies
-- possession and the named read action. Neither reference nor key metadata
-- is a scope: the immutable, currently active explicit binding is.
CREATE OR REPLACE FUNCTION public.account_for_space_plugin_key(p_key_id text,p_reference text)
RETURNS TABLE(account_id uuid,space_id uuid,principal_id uuid,plugin_key_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT b.account_id,b.space_id,b.principal_id,b.plugin_key_id
  FROM public.space_plugin_bindings b
  JOIN pm_space_plugin.apikey k ON k.id=b.plugin_key_id
  JOIN public.space_service_grants g ON (g.account_id,g.space_id,g.principal_id)=(b.account_id,b.space_id,b.principal_id)
  JOIN public.space_service_principals p ON p.account_id=b.account_id AND p.id=b.principal_id
  JOIN public.account_spaces s ON s.account_id=b.account_id AND s.id=b.space_id
  WHERE b.plugin_key_id=p_key_id AND b.owner_reference=p_reference AND k."referenceId"=b.owner_reference
    AND b.revoked_at IS NULL AND k.enabled AND k."expiresAt">now()
    AND k."configId"='private-space-runtime' AND k.permissions::jsonb='{"space":["read"]}'::jsonb
    AND 'read'=ANY(g.capabilities) AND p.disabled_at IS NULL AND s.archived_at IS NULL;
$$;
REVOKE ALL ON FUNCTION public.account_for_space_plugin_key(text,text) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  GRANT EXECUTE ON FUNCTION public.account_for_space_plugin_key(text,text) TO pm_app;
END IF; END $$;

-- Confirm the current plugin state/binding/grant inside each read statement.
-- It is intentionally independent of the existing legacy hash table.
CREATE OR REPLACE FUNCTION public.pm_space_plugin_context_allowed(row_account uuid,row_space uuid,row_key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT row_account=nullif(current_setting('app.account',true),'')::uuid
    AND row_space=nullif(current_setting('app.space_id',true),'')::uuid
    AND row_key=nullif(current_setting('app.space_plugin_key',true),'')
    AND EXISTS (
      SELECT 1 FROM public.space_plugin_bindings b
      JOIN pm_space_plugin.apikey k ON k.id=b.plugin_key_id
      JOIN public.space_service_grants g ON (g.account_id,g.space_id,g.principal_id)=(b.account_id,b.space_id,b.principal_id)
      JOIN public.space_service_principals p ON p.account_id=b.account_id AND p.id=b.principal_id
      JOIN public.account_spaces s ON s.account_id=b.account_id AND s.id=b.space_id
      WHERE b.account_id=row_account AND b.space_id=row_space AND b.plugin_key_id=row_key
        AND b.owner_reference=k."referenceId" AND b.revoked_at IS NULL
        AND k.enabled AND k."expiresAt">now() AND k."configId"='private-space-runtime'
        AND k.permissions::jsonb='{"space":["read"]}'::jsonb
        AND 'read'=ANY(g.capabilities) AND p.disabled_at IS NULL AND s.archived_at IS NULL
    );
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_context_allowed(uuid,uuid,text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO pm_space_plugin_reader;

CREATE OR REPLACE FUNCTION public.pm_space_plugin_project_rows(row_account uuid,row_space uuid,row_key text,row_limit integer,row_offset integer)
RETURNS TABLE(visible_space uuid,id text,name text,state text,progress double precision,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT row_space,p.id,p.name,p.state,p.progress,p.updated_at
  FROM (SELECT 1 WHERE row_limit BETWEEN 1 AND 101 AND row_offset BETWEEN 0 AND 10000
    AND public.pm_space_plugin_context_allowed(row_account,row_space,row_key)) v
  LEFT JOIN LATERAL (
    SELECT p.id,p.name,p.state,p.progress,p.updated_at
    FROM public.space_project_assignments a
    JOIN public.projects p ON p.account_id=a.account_id AND p.id=a.project_id
    WHERE a.account_id=row_account AND a.space_id=row_space AND p.archived_at IS NULL
    ORDER BY p.name NULLS LAST,p.id
    LIMIT coalesce(least(greatest(row_limit,0),101),0) OFFSET coalesce(least(greatest(row_offset,0),10000),0)
  ) p ON true ORDER BY p.name NULLS LAST,p.id;
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_project_rows(uuid,uuid,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_plugin_project_rows(uuid,uuid,text,integer,integer) TO pm_space_plugin_reader;

CREATE OR REPLACE FUNCTION public.pm_space_plugin_ticket_rows(row_account uuid,row_space uuid,row_key text,row_project text,row_limit integer,row_offset integer)
RETURNS TABLE(visible_project text,identifier text,title text,status text,updated_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT v.id,t.identifier,t.title,t.status,t.updated_at
  FROM (
    SELECT p.id FROM public.space_project_assignments a
    JOIN public.projects p ON p.account_id=a.account_id AND p.id=a.project_id
    WHERE a.account_id=row_account AND a.space_id=row_space AND p.id=row_project AND p.archived_at IS NULL
      AND row_limit BETWEEN 1 AND 101 AND row_offset BETWEEN 0 AND 10000
      AND public.pm_space_plugin_context_allowed(row_account,row_space,row_key)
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
REVOKE ALL ON FUNCTION public.pm_space_plugin_ticket_rows(uuid,uuid,text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_plugin_ticket_rows(uuid,uuid,text,text,integer,integer) TO pm_space_plugin_reader;
