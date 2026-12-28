-- Read-only site employment and clock summaries for the active Head.
-- Location evidence, HR requests, documents and approval commands retain their grants.
CREATE FUNCTION public.current_site_head_reader() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS (
  SELECT 1 FROM public.staff_role_placements p
  JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
  JOIN public.staff_users u ON u.id=p.staff_user_id AND u.active
  JOIN public.memberships m ON m.user_id=p.staff_user_id AND m.site_id=p.site_id AND m.active
  WHERE p.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND p.site_id=nullif(current_setting('app.site_id',true),'')::uuid
   AND p.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND p.role_code='head-service-centre' AND p.state='active'
 )
$$;
REVOKE ALL ON FUNCTION public.current_site_head_reader() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.current_site_head_reader() TO vmms_runtime;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT EXECUTE ON FUNCTION public.current_site_head_reader() TO vmms_cf_runtime;
 END IF;
END $$;
CREATE POLICY head_site_summary_read ON public.vehicle_employee_profiles FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.current_site_head_reader()
);
CREATE POLICY head_site_summary_read ON public.vehicle_attendance_events FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND public.current_site_head_reader()
);
