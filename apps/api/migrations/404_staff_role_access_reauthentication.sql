-- Role changes invalidate this site's existing access for the affected staff account.
GRANT vmms_identity_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_identity_function_owner;
SET LOCAL ROLE vmms_identity_function_owner;
CREATE FUNCTION public.invalidate_staff_site_role_access(p_target uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
 actor uuid:=nullif(current_setting('app.actor_id',true),'')::uuid;
 site uuid:=nullif(current_setting('app.site_id',true),'')::uuid;
 org uuid:=nullif(current_setting('app.organisation_id',true),'')::uuid;
BEGIN
 IF actor IS NULL OR site IS NULL OR org IS NULL OR p_target IS NULL OR actor=p_target
   OR NOT EXISTS(SELECT 1 FROM public.sites s WHERE s.id=site AND s.organisation_id=org)
   OR NOT EXISTS(SELECT 1 FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id AND u.active
     WHERE m.user_id=actor AND m.site_id=site AND m.active AND m.can_write)
   OR NOT EXISTS(SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
     WHERE p.organisation_id=org AND p.site_id=site AND p.staff_user_id=actor AND p.state='active'
       AND p.role_code IN ('head-service-centre','system-administrator'))
 THEN RAISE EXCEPTION 'independent management required' USING ERRCODE='42501'; END IF;
 UPDATE public.memberships SET access_revision=access_revision+1,access_valid_after=clock_timestamp()
   WHERE user_id=p_target AND site_id=site AND active;
 IF NOT FOUND THEN RAISE EXCEPTION 'active target membership required' USING ERRCODE='P0002'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_staff_site_role_access(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.invalidate_staff_site_role_access(uuid) TO vmms_runtime;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT EXECUTE ON FUNCTION public.invalidate_staff_site_role_access(uuid) TO vmms_cf_runtime;
 END IF;
END $$;
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM vmms_identity_function_owner;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;
