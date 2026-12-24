-- #202 inactive owner lifecycle; no keys, grants, or tenant data created.
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_space_plugin_issuer') THEN
  CREATE ROLE pm_space_plugin_issuer NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  GRANT pm_space_plugin_issuer TO pm_app WITH INHERIT FALSE;
 END IF;
END $$;
GRANT USAGE ON SCHEMA pm_space_plugin,public TO pm_space_plugin_issuer;
GRANT SELECT,INSERT ON pm_space_plugin.apikey TO pm_space_plugin_issuer;

CREATE OR REPLACE FUNCTION public.pm_space_plugin_owner_email(p_account uuid,p_user text,p_session text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT u.email FROM public.auth_session s JOIN public.auth_user u ON u.id=s."userId"
 JOIN public.account_members m ON m.user_id=u.id AND m.account_id=p_account AND m.role='owner'
 WHERE s.id=p_session AND u.id=p_user AND s."expiresAt">now() AND u."emailVerified"
 AND NOT EXISTS(SELECT 1 FROM public.account_suspensions x WHERE x.email=u.email);
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_owner_email(uuid,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.pm_space_plugin_issuer_row_allowed(row_id text,row_reference text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT row_id=nullif(current_setting('app.plugin_issue_id',true),'')
 AND row_reference=nullif(current_setting('app.plugin_issue_actor',true),'')
 AND public.pm_space_plugin_owner_email(nullif(current_setting('app.plugin_issue_account',true),'')::uuid,
 row_reference,nullif(current_setting('app.plugin_issue_session',true),'')) IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_issuer_row_allowed(text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.pm_space_plugin_issuer_row_allowed(text,text) TO pm_space_plugin_issuer;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='pm_space_plugin.apikey'::regclass AND polname='plugin_issuer_read') THEN
  CREATE POLICY plugin_issuer_read ON pm_space_plugin.apikey FOR SELECT TO pm_space_plugin_issuer
  USING (public.pm_space_plugin_issuer_row_allowed(id,"referenceId"));
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='pm_space_plugin.apikey'::regclass AND polname='plugin_issuer_insert') THEN
  CREATE POLICY plugin_issuer_insert ON pm_space_plugin.apikey FOR INSERT TO pm_space_plugin_issuer
  WITH CHECK (public.pm_space_plugin_issuer_row_allowed(id,"referenceId"));
 END IF;
END $$;

-- Official plugin INSERT RETURNING commits binding, optional retirement and
-- audit in the same statement. Any exception rolls all three back.
CREATE OR REPLACE FUNCTION public.pm_space_plugin_bind_issued_key()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
 a uuid:=nullif(current_setting('app.plugin_issue_account',true),'')::uuid;
 sp uuid:=nullif(current_setting('app.plugin_issue_space',true),'')::uuid;
 actor text:=nullif(current_setting('app.plugin_issue_actor',true),'');
 sid text:=nullif(current_setting('app.plugin_issue_session',true),'');
 principal uuid:=nullif(current_setting('app.plugin_issue_principal',true),'')::uuid;
 old_key text:=nullif(current_setting('app.plugin_issue_replace',true),'');
 who text;
 old_binding public.space_plugin_bindings%ROWTYPE;
BEGIN
 IF a IS NULL OR sp IS NULL OR actor IS NULL OR sid IS NULL OR
 NOT coalesce(public.pm_space_plugin_issuer_row_allowed(NEW.id,NEW."referenceId"),false) THEN RAISE EXCEPTION 'official key issuance denied'; END IF;
 SELECT u.email INTO who FROM public.auth_session s JOIN public.auth_user u ON u.id=s."userId"
 JOIN public.account_members m ON m.user_id=u.id AND m.account_id=a AND m.role='owner'
 WHERE s.id=sid AND u.id=actor AND s."expiresAt">now() AND u."emailVerified"
 AND NOT EXISTS(SELECT 1 FROM public.account_suspensions x WHERE x.email=u.email) FOR SHARE OF m,s,u;
 IF who IS NULL THEN RAISE EXCEPTION 'official key issuance denied'; END IF;
 IF old_key IS NOT NULL THEN
  IF principal IS NOT NULL OR old_key=NEW.id THEN RAISE EXCEPTION 'official key issuance denied'; END IF;
  SELECT * INTO old_binding FROM public.space_plugin_bindings b
  WHERE b.account_id=a AND b.space_id=sp AND b.plugin_key_id=old_key AND b.revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'official key rotation denied'; END IF;
  principal:=old_binding.principal_id;
 END IF;
 IF principal IS NULL OR NOT NEW.enabled OR NEW."referenceId"<>actor THEN RAISE EXCEPTION 'official key issuance denied'; END IF;
 PERFORM 1 FROM public.account_spaces s WHERE s.account_id=a AND s.id=sp AND s.archived_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'official key grant denied'; END IF;
 PERFORM 1 FROM public.space_service_principals p WHERE p.account_id=a AND p.id=principal AND p.disabled_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'official key grant denied'; END IF;
 PERFORM 1 FROM public.space_service_grants g WHERE g.account_id=a AND g.space_id=sp AND g.principal_id=principal
 AND g.capabilities=ARRAY['read']::text[] FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'official key grant denied'; END IF;
 IF old_key IS NOT NULL THEN
  UPDATE public.space_plugin_bindings SET revoked_at=now()
  WHERE account_id=a AND space_id=sp AND principal_id=principal AND plugin_key_id=old_key AND revoked_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'official key rotation denied'; END IF;
 END IF;
 IF (SELECT count(*) FROM public.space_plugin_bindings b JOIN pm_space_plugin.apikey k ON k.id=b.plugin_key_id
 WHERE b.account_id=a AND b.space_id=sp AND b.principal_id=principal AND b.revoked_at IS NULL AND k.enabled AND k."expiresAt">now())>=5
 THEN RAISE EXCEPTION 'official key limit reached'; END IF;
 INSERT INTO public.space_plugin_bindings(account_id,space_id,principal_id,plugin_key_id,owner_reference)
 VALUES(a,sp,principal,NEW.id,actor);
 INSERT INTO public.account_audit(account_id,actor_user,actor_email,action,target,detail)
 VALUES(a,actor,who,CASE WHEN old_key IS NULL THEN 'space.plugin.key.issue' ELSE 'space.plugin.key.rotate' END,
 NEW.id,jsonb_build_object('spaceId',sp,'principalId',principal,'previousKeyId',old_key));
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_bind_issued_key() FROM PUBLIC;
DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='pm_space_plugin.apikey'::regclass AND tgname='plugin_key_bind_on_issue') THEN
 CREATE TRIGGER plugin_key_bind_on_issue AFTER INSERT ON pm_space_plugin.apikey
 FOR EACH ROW WHEN (current_user='pm_space_plugin_issuer'::name)
 EXECUTE FUNCTION public.pm_space_plugin_bind_issued_key();
END IF; END $$;

CREATE OR REPLACE FUNCTION public.pm_space_plugin_owner_manage(p_account uuid,p_space uuid,p_actor text,p_session text,p_action text,p_key text,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE who text; result jsonb; binding public.space_plugin_bindings%ROWTYPE;
BEGIN
 IF p_account IS DISTINCT FROM nullif(current_setting('app.account',true),'')::uuid OR p_space IS NULL THEN RETURN NULL; END IF;
 who:=public.pm_space_plugin_owner_email(p_account,p_actor,p_session);
 IF who IS NULL OR NOT EXISTS(SELECT 1 FROM public.account_spaces s WHERE s.account_id=p_account AND s.id=p_space AND s.archived_at IS NULL) THEN RETURN NULL; END IF;
 IF p_action='list' THEN
  IF p_offset IS NULL OR p_offset<0 OR p_offset>10000 OR p_key IS NOT NULL THEN RETURN NULL; END IF;
  WITH visible AS (
   SELECT b.plugin_key_id AS id,b.principal_id AS "principalId",k.enabled,k."createdAt",k."expiresAt",k."lastRequest" AS "lastUsedAt",b.revoked_at AS "revokedAt"
   FROM public.space_plugin_bindings b JOIN pm_space_plugin.apikey k ON k.id=b.plugin_key_id
   WHERE b.account_id=p_account AND b.space_id=p_space ORDER BY b.plugin_key_id LIMIT 101 OFFSET p_offset
  )
  SELECT jsonb_build_object('credentials',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM (SELECT * FROM visible ORDER BY id LIMIT 100) x),
  'nextOffset',CASE WHEN p_offset<=9900 AND (SELECT count(*) FROM visible)>100 THEN p_offset+100 ELSE NULL END) INTO result;
  RETURN result;
 ELSIF p_action='revoke' THEN
  IF p_key IS NULL OR p_offset IS NOT NULL THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.auth_session s JOIN public.auth_user u ON u.id=s."userId"
  JOIN public.account_members m ON m.user_id=u.id AND m.account_id=p_account AND m.role='owner'
  WHERE s.id=p_session AND u.id=p_actor AND s."expiresAt">now() AND u."emailVerified"
  AND NOT EXISTS(SELECT 1 FROM public.account_suspensions x WHERE x.email=u.email) FOR SHARE OF m,s,u;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO binding FROM public.space_plugin_bindings b WHERE b.account_id=p_account AND b.space_id=p_space AND b.plugin_key_id=p_key FOR UPDATE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF binding.revoked_at IS NULL THEN
   UPDATE public.space_plugin_bindings SET revoked_at=now() WHERE account_id=p_account AND plugin_key_id=p_key;
   INSERT INTO public.account_audit(account_id,actor_user,actor_email,action,target,detail)
   VALUES(p_account,p_actor,who,'space.plugin.key.revoke',p_key,jsonb_build_object('spaceId',p_space,'principalId',binding.principal_id));
  END IF;
  RETURN '{"ok":true}'::jsonb;
 END IF;
 RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.pm_space_plugin_owner_manage(uuid,uuid,text,text,text,text,integer) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
 GRANT EXECUTE ON FUNCTION public.pm_space_plugin_owner_manage(uuid,uuid,text,text,text,text,integer) TO pm_app;
END IF; END $$;
