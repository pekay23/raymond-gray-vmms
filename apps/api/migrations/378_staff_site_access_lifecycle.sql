ALTER TABLE public.staff_account_provisioning_requests ADD COLUMN requested_role_code text
  CHECK (requested_role_code IS NULL OR requested_role_code='head-service-centre');
GRANT INSERT (requested_role_code) ON public.staff_account_provisioning_requests TO vmms_runtime;

-- Owner-approved placement: Head and System Administrator may place existing roles; Operator remains separate.
UPDATE public.staff_role_profiles SET assignable_by_head=true WHERE code='system-administrator';

-- Site access changes invalidate sessions issued before the change, including
-- sessions that also have access to another site.
ALTER TABLE public.memberships
  ADD COLUMN access_revision integer NOT NULL DEFAULT 1 CHECK (access_revision>0),
  ADD COLUMN access_valid_after timestamptz;
GRANT SELECT (access_revision) ON public.memberships TO vmms_runtime;
GRANT SELECT ON public.staff_role_placements,public.staff_role_profiles TO vmms_identity_function_owner;
GRANT UPDATE (active,can_write,access_revision,access_valid_after) ON public.memberships TO vmms_identity_function_owner;
CREATE POLICY identity_functions_update_memberships ON public.memberships
  FOR UPDATE TO vmms_identity_function_owner USING (true) WITH CHECK (true);

GRANT vmms_identity_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_identity_function_owner;

-- Replace these functions as their owner even when the migrator uses NOINHERIT.
DO $ownership$ BEGIN
  IF (SELECT proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) FROM pg_proc
      WHERE oid='public.current_staff_session_sites(text)'::regprocedure) THEN
    ALTER FUNCTION public.current_staff_session_sites(text) OWNER TO vmms_identity_function_owner;
  END IF;
  IF (SELECT proowner=(SELECT oid FROM pg_roles WHERE rolname=current_user) FROM pg_proc
      WHERE oid='public.current_staff_site_access(text,uuid)'::regprocedure) THEN
    ALTER FUNCTION public.current_staff_site_access(text,uuid) OWNER TO vmms_identity_function_owner;
  END IF;
END $ownership$;
SET LOCAL ROLE vmms_identity_function_owner;
CREATE OR REPLACE FUNCTION public.current_staff_session_sites(p_token_hash text)
RETURNS TABLE(site_id uuid,organisation_id uuid,site_name text,site_code text,site_time_zone text,can_write boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT s.id,s.organisation_id,s.name,s.code,s.time_zone,m.can_write
  FROM public.staff_sessions session
  JOIN public.staff_users u ON u.id=session.user_id AND u.active
  JOIN public.memberships m ON m.user_id=u.id AND m.active
  JOIN public.sites s ON s.id=m.site_id
  WHERE p_token_hash ~ '^[0-9a-f]{64}$' AND session.token_hash=p_token_hash
    AND session.expires_at>transaction_timestamp()
    AND (m.access_valid_after IS NULL OR session.created_at>m.access_valid_after)
  ORDER BY s.name,s.id
$function$;

CREATE OR REPLACE FUNCTION public.current_staff_site_access(p_token_hash text,p_site_id uuid)
RETURNS TABLE(organisation_id uuid,can_write boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT s.organisation_id,m.can_write
  FROM public.staff_sessions session
  JOIN public.staff_users u ON u.id=session.user_id AND u.active
  JOIN public.memberships m ON m.user_id=u.id AND m.active AND m.site_id=p_site_id
  JOIN public.sites s ON s.id=m.site_id
  WHERE p_token_hash ~ '^[0-9a-f]{64}$' AND session.token_hash=p_token_hash
    AND session.expires_at>transaction_timestamp()
    AND (m.access_valid_after IS NULL OR session.created_at>m.access_valid_after)
$function$;

SET LOCAL ROLE NONE;

-- Only the server's verified OIDC exchange may record the provider's MFA time.
ALTER TABLE public.staff_sessions ADD COLUMN mfa_verified_at timestamptz;
GRANT UPDATE (mfa_verified_at) ON public.staff_sessions TO vmms_identity_function_owner;
CREATE FUNCTION public.record_staff_session_mfa(p_hash text,p_time timestamptz)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
BEGIN
  IF p_hash !~ '^[0-9a-f]{64}$' OR p_time IS NULL OR p_time>clock_timestamp()+interval '30 seconds'
    OR p_time<clock_timestamp()-interval '5 minutes' THEN
    RAISE EXCEPTION 'recent MFA required' USING ERRCODE='42501';
  END IF;
  UPDATE public.staff_sessions SET mfa_verified_at=p_time
    WHERE token_hash=p_hash AND oidc_issuer IS NOT NULL AND expires_at>transaction_timestamp();
  IF NOT FOUND THEN RAISE EXCEPTION 'OIDC session required' USING ERRCODE='42501'; END IF;
END
$function$;
CREATE FUNCTION public.staff_session_has_recent_mfa(p_hash text,p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $function$
  SELECT EXISTS (SELECT 1 FROM public.staff_sessions s JOIN public.staff_users u ON u.id=s.user_id AND u.active
    WHERE p_hash ~ '^[0-9a-f]{64}$' AND s.token_hash=p_hash AND s.user_id=p_actor
      AND s.expires_at>transaction_timestamp() AND s.mfa_verified_at IS NOT NULL
      AND s.mfa_verified_at BETWEEN transaction_timestamp()-interval '5 minutes' AND transaction_timestamp()+interval '30 seconds')
$function$;
REVOKE ALL ON FUNCTION public.record_staff_session_mfa(text,timestamptz),public.staff_session_has_recent_mfa(text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_staff_session_mfa(text,timestamptz),public.staff_session_has_recent_mfa(text,uuid) TO vmms_runtime;
-- Grant runtime execution while the migrator still owns the functions.
DO $grant$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.record_staff_session_mfa(text,timestamptz),public.staff_session_has_recent_mfa(text,uuid) TO vmms_cf_runtime;
  END IF;
END $grant$;
ALTER FUNCTION public.record_staff_session_mfa(text,timestamptz) OWNER TO vmms_identity_function_owner;
ALTER FUNCTION public.staff_session_has_recent_mfa(text,uuid) OWNER TO vmms_identity_function_owner;

CREATE FUNCTION public.change_staff_site_access(p_target uuid,p_revision integer,p_active boolean,p_can_write boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE
  actor uuid := nullif(current_setting('app.actor_id',true),'')::uuid;
  site uuid := nullif(current_setting('app.site_id',true),'')::uuid;
  org uuid := nullif(current_setting('app.organisation_id',true),'')::uuid;
  target_row record;
BEGIN
  IF org IS NOT NULL AND site IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('workforce:'||org||':'||site,0));
  END IF;
  IF actor IS NULL OR site IS NULL OR org IS NULL OR actor=p_target OR p_active IS NULL OR p_can_write IS NULL
    OR NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id=site AND s.organisation_id=org)
    OR NOT EXISTS (SELECT 1 FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id AND u.active
      WHERE m.user_id=actor AND m.site_id=site AND m.active AND m.can_write)
    OR NOT EXISTS (SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
      WHERE p.organisation_id=org AND p.site_id=site AND p.staff_user_id=actor AND p.role_code='vmms-operator' AND p.state='active')
  THEN RAISE EXCEPTION 'operator scope required' USING ERRCODE='42501'; END IF;
  -- The Operator cannot manage protected accounts or their own access.
  IF EXISTS (SELECT 1 FROM public.staff_role_placements p WHERE p.organisation_id=org AND p.site_id=site
    AND p.staff_user_id=p_target AND p.role_code IN ('vmms-operator','system-administrator') AND p.state='active')
  THEN RAISE EXCEPTION 'protected account' USING ERRCODE='42501'; END IF;
  SELECT m.active,m.can_write,m.access_revision INTO target_row FROM public.memberships m
    JOIN public.staff_users u ON u.id=m.user_id AND u.active
    WHERE m.user_id=p_target AND m.site_id=site FOR UPDATE OF m;
  IF NOT FOUND THEN RAISE EXCEPTION 'site account not found' USING ERRCODE='P0002'; END IF;
  IF target_row.access_revision<>p_revision OR (target_row.active=p_active AND target_row.can_write=p_can_write)
    OR (NOT p_active AND p_can_write<>target_row.can_write)
  THEN RAISE EXCEPTION 'site access conflict' USING ERRCODE='40001'; END IF;
  UPDATE public.memberships SET active=p_active,can_write=p_can_write,
    access_revision=access_revision+1,access_valid_after=clock_timestamp()
    WHERE user_id=p_target AND site_id=site;
  DELETE FROM public.staff_sessions WHERE user_id=p_target;
END
$function$;
REVOKE ALL ON FUNCTION public.change_staff_site_access(uuid,integer,boolean,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.change_staff_site_access(uuid,integer,boolean,boolean) TO vmms_runtime;
DO $grant$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.change_staff_site_access(uuid,integer,boolean,boolean) TO vmms_cf_runtime;
  END IF;
END $grant$;
ALTER FUNCTION public.change_staff_site_access(uuid,integer,boolean,boolean) OWNER TO vmms_identity_function_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_identity_function_owner;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;
DO $grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT INSERT (requested_role_code) ON public.staff_account_provisioning_requests TO vmms_cf_runtime;
    GRANT SELECT (access_revision) ON public.memberships TO vmms_cf_runtime;
  END IF;
END
$grant$;

DO $$ DECLARE prior text; BEGIN
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
  WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
  ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
  EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
    ||prior||' OR action IN (''staff-site-access-read-prepared'',''staff-account-audit-read-prepared''))';
END $$;
