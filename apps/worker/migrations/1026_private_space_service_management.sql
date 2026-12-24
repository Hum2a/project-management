-- #202: inactive owner-only lifecycle for the synthetic 1025 credential
-- pilot. Adds attribution; no live principal, grant, or token is provisioned.
ALTER TABLE public.space_service_credentials ADD COLUMN IF NOT EXISTS created_by text;

-- One checked, fixed-dispatch control-plane function. Only the ordinary
-- server account connection may call it with a verified human owner ID and
-- transaction-local account. It returns only redacted metadata; the Worker
-- generates a verifier hash and returns the new secret once after success.
-- Every mutation and its audit row are one transaction. The no-login
-- service/human data roles cannot invoke it or read the verifier table.
CREATE OR REPLACE FUNCTION public.pm_space_manage_service(
  p_account uuid,p_space uuid,p_owner text,p_action text,p_target uuid,
  p_agent text,p_label text,p_hash text,p_days integer,p_offset integer)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  owner_email text;
  principal public.space_service_principals%ROWTYPE;
  old_key public.space_service_credentials%ROWTYPE;
  new_key public.space_service_credentials%ROWTYPE;
  granted text[];
  result jsonb;
  audit_action text;
  audit_target text;
  audit_detail jsonb;
  key_count integer;
  changed boolean;
BEGIN
  IF p_account IS DISTINCT FROM nullif(current_setting('app.account',true),'')::uuid
    OR p_action NOT IN ('list','create-principal','grant-read','revoke-grant','issue-key','rotate-key','revoke-key','disable-principal')
  THEN RETURN NULL; END IF;

  -- Account owner is control-plane authority only. No account role expansion
  -- into data access. Lock this membership so revocation serializes with writes.
  SELECT u.email INTO owner_email FROM public.account_members m
    JOIN public.auth_user u ON u.id=m.user_id
    WHERE m.account_id=p_account AND m.user_id=p_owner AND m.role='owner'
      AND u."emailVerified" AND NOT EXISTS (SELECT 1 FROM public.account_suspensions x WHERE x.email=u.email)
    FOR SHARE OF m,u;
  IF NOT FOUND THEN RETURN NULL; END IF;

  IF p_action='disable-principal' THEN
    IF p_space IS NOT NULL THEN RETURN NULL; END IF;
  ELSE
    PERFORM s.id FROM public.account_spaces s WHERE s.account_id=p_account AND s.id=p_space AND s.archived_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
  END IF;

  IF p_action='list' THEN
    IF p_offset IS NULL OR p_offset<0 OR p_offset>10000 THEN RETURN NULL; END IF;
    -- Each paginated stream contains explicit control-plane metadata only.
    -- Never serialize a credential row, hash, raw audit detail or provider data.
    WITH principals AS (
      SELECT id,agent_key AS "agentKey",label,created_at AS "createdAt",disabled_at AS "disabledAt"
      FROM public.space_service_principals WHERE account_id=p_account
      ORDER BY id LIMIT 101 OFFSET p_offset
    ), grants AS (
      SELECT principal_id AS "principalId",capabilities,created_at AS "createdAt"
      FROM public.space_service_grants WHERE account_id=p_account AND space_id=p_space
      ORDER BY principal_id LIMIT 101 OFFSET p_offset
    ), credentials AS (
      SELECT id,principal_id AS "principalId",created_at AS "createdAt",created_by AS "createdBy",expires_at AS "expiresAt",revoked_at AS "revokedAt"
      FROM public.space_service_credentials WHERE account_id=p_account AND space_id=p_space
      ORDER BY id LIMIT 101 OFFSET p_offset
    ), events AS (
      SELECT id,action,target,actor_user AS "actorUser",created_at AS "createdAt"
      FROM public.account_audit WHERE account_id=p_account AND action LIKE 'space.service.%'
        AND (detail->>'spaceId'=p_space::text OR action='space.service.principal.disable')
      ORDER BY created_at DESC,id LIMIT 101 OFFSET p_offset
    )
    SELECT jsonb_build_object(
      'principals',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM (SELECT * FROM principals ORDER BY id LIMIT 100) x),
      'grants',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x."principalId"),'[]'::jsonb) FROM (SELECT * FROM grants ORDER BY "principalId" LIMIT 100) x),
      'credentials',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.id),'[]'::jsonb) FROM (SELECT * FROM credentials ORDER BY id LIMIT 100) x),
      'audit',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x."createdAt" DESC,x.id),'[]'::jsonb) FROM (SELECT * FROM events ORDER BY "createdAt" DESC,id LIMIT 100) x),
      'nextOffset',CASE WHEN p_offset<=9900 AND greatest((SELECT count(*) FROM principals),(SELECT count(*) FROM grants),
        (SELECT count(*) FROM credentials),(SELECT count(*) FROM events))>100 THEN p_offset+100 ELSE NULL END
    ) INTO result;
    RETURN result;
  END IF;

  IF p_action='create-principal' THEN
    IF p_agent IS NULL OR p_agent!~'^[a-z][a-z0-9-]{0,63}$' OR p_agent='humza'
      OR p_label IS NULL OR length(btrim(p_label)) NOT BETWEEN 1 AND 100 THEN RETURN NULL; END IF;
    INSERT INTO public.space_service_principals(account_id,agent_key,label)
      VALUES(p_account,p_agent,btrim(p_label)) RETURNING * INTO principal;
    INSERT INTO public.space_service_grants(account_id,space_id,principal_id,capabilities)
      VALUES(p_account,p_space,principal.id,ARRAY['read']::text[]);
    audit_action:='space.service.principal.create'; audit_target:=principal.id::text;
    audit_detail:=jsonb_build_object('spaceId',p_space,'principalId',principal.id);
    result:=jsonb_build_object('principal',jsonb_build_object('id',principal.id,'agentKey',principal.agent_key,'label',principal.label));
  ELSIF p_action='grant-read' THEN
    SELECT * INTO principal FROM public.space_service_principals p
      WHERE p.account_id=p_account AND p.id=p_target AND p.disabled_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    INSERT INTO public.space_service_grants(account_id,space_id,principal_id,capabilities)
      VALUES(p_account,p_space,principal.id,ARRAY['read']::text[]) ON CONFLICT DO NOTHING;
    changed:=FOUND;
    SELECT g.capabilities INTO granted FROM public.space_service_grants g
      WHERE g.account_id=p_account AND g.space_id=p_space AND g.principal_id=principal.id FOR SHARE;
    IF granted IS DISTINCT FROM ARRAY['read']::text[] THEN RETURN jsonb_build_object('error','conflict'); END IF;
    result:=jsonb_build_object('principalId',principal.id,'capabilities',granted);
    IF NOT changed THEN RETURN result; END IF;
    audit_action:='space.service.grant.read'; audit_target:=principal.id::text;
    audit_detail:=jsonb_build_object('spaceId',p_space,'principalId',principal.id);
  ELSIF p_action='revoke-grant' THEN
    PERFORM 1 FROM public.space_service_grants g WHERE g.account_id=p_account AND g.space_id=p_space AND g.principal_id=p_target FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT count(*)::int INTO key_count FROM public.space_service_credentials k
      WHERE k.account_id=p_account AND k.space_id=p_space AND k.principal_id=p_target;
    DELETE FROM public.space_service_grants g WHERE g.account_id=p_account AND g.space_id=p_space AND g.principal_id=p_target;
    audit_action:='space.service.grant.revoke'; audit_target:=p_target::text;
    audit_detail:=jsonb_build_object('spaceId',p_space,'principalId',p_target,'removedCredentials',key_count);
    result:=jsonb_build_object('ok',true,'removedCredentials',key_count);
  ELSIF p_action IN ('issue-key','rotate-key') THEN
    IF p_hash IS NULL OR p_hash!~'^[a-f0-9]{64}$' OR p_days IS NULL OR p_days NOT BETWEEN 1 AND 90 THEN RETURN NULL; END IF;
    IF p_action='rotate-key' THEN
      -- Discover principal then lock grant/principal before old key to avoid
      -- racing a grant delete/cascade or concurrent rotation.
      SELECT * INTO old_key FROM public.space_service_credentials k
        WHERE k.account_id=p_account AND k.space_id=p_space AND k.id=p_target AND k.revoked_at IS NULL;
      IF NOT FOUND THEN RETURN NULL; END IF;
      p_target:=old_key.principal_id;
    END IF;
    SELECT p.* INTO principal FROM public.space_service_principals p
      JOIN public.space_service_grants g ON g.account_id=p.account_id AND g.principal_id=p.id
      WHERE p.account_id=p_account AND p.id=p_target AND p.disabled_at IS NULL
        AND g.space_id=p_space AND g.capabilities=ARRAY['read']::text[] FOR SHARE OF p,g;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF p_action='rotate-key' THEN
      UPDATE public.space_service_credentials k SET revoked_at=now()
        WHERE k.account_id=p_account AND k.space_id=p_space AND k.id=old_key.id AND k.principal_id=principal.id AND k.revoked_at IS NULL;
      IF NOT FOUND THEN RETURN NULL; END IF;
    END IF;
    INSERT INTO public.space_service_credentials(account_id,space_id,principal_id,token_hash,created_by,expires_at)
      VALUES(p_account,p_space,principal.id,p_hash,p_owner,now()+make_interval(days=>p_days)) RETURNING * INTO new_key;
    audit_action:=CASE WHEN p_action='rotate-key' THEN 'space.service.key.rotate' ELSE 'space.service.key.issue' END;
    audit_target:=new_key.id::text;
    audit_detail:=jsonb_build_object('spaceId',p_space,'principalId',principal.id,'credentialId',new_key.id,'expiresAt',new_key.expires_at);
    IF p_action='rotate-key' THEN audit_detail:=audit_detail||jsonb_build_object('previousCredentialId',old_key.id); END IF;
    result:=jsonb_build_object('credential',jsonb_build_object('id',new_key.id,'principalId',principal.id,'createdAt',new_key.created_at,
      'createdBy',new_key.created_by,'expiresAt',new_key.expires_at,'revokedAt',new_key.revoked_at));
  ELSIF p_action='revoke-key' THEN
    SELECT * INTO old_key FROM public.space_service_credentials k WHERE k.account_id=p_account AND k.space_id=p_space AND k.id=p_target FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF old_key.revoked_at IS NOT NULL THEN RETURN jsonb_build_object('ok',true); END IF;
    UPDATE public.space_service_credentials k SET revoked_at=now() WHERE k.account_id=p_account AND k.id=old_key.id;
    audit_action:='space.service.key.revoke'; audit_target:=old_key.id::text;
    audit_detail:=jsonb_build_object('spaceId',p_space,'principalId',old_key.principal_id,'credentialId',old_key.id);
    result:=jsonb_build_object('ok',true);
  ELSIF p_action='disable-principal' THEN
    SELECT * INTO principal FROM public.space_service_principals p WHERE p.account_id=p_account AND p.id=p_target FOR UPDATE;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF principal.disabled_at IS NOT NULL THEN RETURN jsonb_build_object('ok',true,'revokedCredentials',0); END IF;
    UPDATE public.space_service_principals p SET disabled_at=now() WHERE p.account_id=p_account AND p.id=principal.id;
    UPDATE public.space_service_credentials k SET revoked_at=now()
      WHERE k.account_id=p_account AND k.principal_id=principal.id AND k.revoked_at IS NULL;
    GET DIAGNOSTICS key_count=ROW_COUNT;
    audit_action:='space.service.principal.disable'; audit_target:=principal.id::text;
    audit_detail:=jsonb_build_object('principalId',principal.id,'revokedCredentials',key_count);
    result:=jsonb_build_object('ok',true,'revokedCredentials',key_count);
  ELSE
    RETURN NULL;
  END IF;

  INSERT INTO public.account_audit(account_id,actor_user,actor_email,action,target,detail)
    VALUES(p_account,p_owner,owner_email,audit_action,audit_target,audit_detail);
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.pm_space_manage_service(uuid,uuid,text,text,uuid,text,text,text,integer,integer) FROM PUBLIC;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pm_app') THEN
  GRANT EXECUTE ON FUNCTION public.pm_space_manage_service(uuid,uuid,text,text,uuid,text,text,text,integer,integer) TO pm_app;
END IF; END $$;
