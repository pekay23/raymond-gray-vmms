-- Additive, site-scoped employment-end suspension. General security suspension is unchanged.
GRANT EXECUTE ON FUNCTION public.lock_vehicle_hr_grant(text),
  public.vehicle_hr_can(text),public.payroll_calculation_access(),public.current_site_head_reader() TO vmms_identity_function_owner;
GRANT SELECT (id,organisation_id,site_id,staff_user_id,profile_revision,employment_end)
  ON public.vehicle_employee_profiles TO vmms_identity_function_owner;
GRANT SELECT (organisation_id,site_id,request_id,decision)
  ON public.vehicle_hr_decisions TO vmms_identity_function_owner;
GRANT SELECT (id,organisation_id,site_id,subject_id,kind)
  ON public.vehicle_hr_requests TO vmms_identity_function_owner;
GRANT vmms_identity_function_owner TO CURRENT_USER;
GRANT CREATE ON SCHEMA public TO vmms_identity_function_owner;

CREATE FUNCTION public.require_staff_offboarding_access() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  actor uuid := nullif(current_setting('app.actor_id',true),'')::uuid;
  site uuid := nullif(current_setting('app.site_id',true),'')::uuid;
  org uuid := nullif(current_setting('app.organisation_id',true),'')::uuid;
BEGIN
  IF actor IS NULL OR site IS NULL OR org IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.memberships m JOIN public.staff_users u ON u.id=m.user_id AND u.active
    JOIN public.sites s ON s.id=m.site_id AND s.organisation_id=org
    WHERE m.user_id=actor AND m.site_id=site AND m.active AND m.can_write
  ) OR NOT EXISTS (
    SELECT 1 FROM public.staff_role_placements p JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
    WHERE p.organisation_id=org AND p.site_id=site AND p.staff_user_id=actor
      AND p.role_code='vmms-operator' AND p.state='active'
  ) THEN RAISE EXCEPTION 'operator scope required' USING ERRCODE='42501'; END IF;
  IF public.lock_vehicle_hr_grant('hr.record.read') IS NULL THEN
    RAISE EXCEPTION 'HR read authority required' USING ERRCODE='42501';
  END IF;
END
$fn$;

CREATE FUNCTION public.staff_offboarding_candidates()
RETURNS TABLE(profile_id uuid,staff_user_id uuid,display_name text,revision integer,can_write boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
  PERFORM public.require_staff_offboarding_access();
  RETURN QUERY
  SELECT p.id,p.staff_user_id,u.display_name,m.access_revision,m.can_write
  FROM public.vehicle_employee_profiles p
  JOIN public.vehicle_hr_decisions d ON d.organisation_id=p.organisation_id AND d.site_id=p.site_id
    AND d.request_id=p.id AND d.decision='approved'
  JOIN public.memberships m ON m.site_id=p.site_id AND m.user_id=p.staff_user_id AND m.active
  JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
  WHERE p.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND p.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND p.staff_user_id<>nullif(current_setting('app.actor_id',true),'')::uuid
    AND p.employment_end < (clock_timestamp() AT TIME ZONE public.current_scoped_site_timezone())::date
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_employee_profiles newer
      WHERE newer.organisation_id=p.organisation_id AND newer.site_id=p.site_id
        AND newer.staff_user_id=p.staff_user_id AND newer.profile_revision>p.profile_revision)
    AND NOT EXISTS (SELECT 1 FROM public.staff_role_placements role
      WHERE role.organisation_id=p.organisation_id AND role.site_id=p.site_id
        AND role.staff_user_id=p.staff_user_id AND role.state='active'
        AND role.role_code IN ('vmms-operator','system-administrator'));
END
$fn$;

CREATE FUNCTION public.suspend_staff_employment_access(p_target uuid,p_revision integer,p_profile uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  site uuid := nullif(current_setting('app.site_id',true),'')::uuid;
  org uuid := nullif(current_setting('app.organisation_id',true),'')::uuid;
  current_revision integer;
BEGIN
  IF site IS NULL OR org IS NULL OR p_target IS NULL OR p_profile IS NULL OR p_revision IS NULL THEN
    RAISE EXCEPTION 'scope required' USING ERRCODE='42501';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vehicle-hr:'||org||':'||site||':'||p_target,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('workforce:'||org||':'||site,0));
  PERFORM public.require_staff_offboarding_access();
  IF NOT EXISTS (SELECT 1 FROM public.staff_offboarding_candidates() c
    WHERE c.staff_user_id=p_target AND c.profile_id=p_profile) THEN
    RAISE EXCEPTION 'approved employment end not current' USING ERRCODE='40001';
  END IF;
  SELECT m.access_revision INTO current_revision FROM public.memberships m
    WHERE m.user_id=p_target AND m.site_id=site AND m.active FOR UPDATE;
  IF NOT FOUND OR current_revision<>p_revision THEN
    RAISE EXCEPTION 'site access conflict' USING ERRCODE='40001';
  END IF;
  UPDATE public.memberships SET active=false,access_revision=access_revision+1,access_valid_after=clock_timestamp()
    WHERE user_id=p_target AND site_id=site;
  -- Site access checks enforce the cutoff. Other site sessions remain usable.
END
$fn$;

REVOKE ALL ON FUNCTION public.require_staff_offboarding_access(),
  public.staff_offboarding_candidates(),public.suspend_staff_employment_access(uuid,integer,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.require_staff_offboarding_access(),
  public.staff_offboarding_candidates(),public.suspend_staff_employment_access(uuid,integer,uuid) TO vmms_runtime;
DO $grant$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.require_staff_offboarding_access(),
      public.staff_offboarding_candidates(),public.suspend_staff_employment_access(uuid,integer,uuid) TO vmms_cf_runtime;
  END IF;
END $grant$;
ALTER FUNCTION public.require_staff_offboarding_access() OWNER TO vmms_identity_function_owner;
ALTER FUNCTION public.staff_offboarding_candidates() OWNER TO vmms_identity_function_owner;
ALTER FUNCTION public.suspend_staff_employment_access(uuid,integer,uuid) OWNER TO vmms_identity_function_owner;
REVOKE CREATE ON SCHEMA public FROM vmms_identity_function_owner;
REVOKE vmms_identity_function_owner FROM CURRENT_USER;
