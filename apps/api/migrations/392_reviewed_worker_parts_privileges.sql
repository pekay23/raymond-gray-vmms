-- Lock role placements through a narrow definer function. The Worker has no
-- UPDATE privilege on role assignments.
CREATE FUNCTION public.lock_parts_role_placements() RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) FROM (
  SELECT p.id,p.role_code,p.revision FROM public.staff_role_placements p
  JOIN public.staff_role_profiles r ON r.code=p.role_code AND r.active
  WHERE p.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND p.site_id=nullif(current_setting('app.site_id',true),'')::uuid
   AND p.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND p.state='active'
  FOR SHARE OF p
 ) x
$$;
REVOKE ALL ON FUNCTION public.lock_parts_role_placements() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_parts_role_placements() TO vmms_runtime;
-- Mirror only the reviewed new application privileges to the restricted Worker
-- role. Local PostgreSQL installations may not have that role.
DO $$
DECLARE t text;
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  FOREACH t IN ARRAY ARRAY[
   'vehicle_attendance_locations','vehicle_attendance_location_reviews',
   'parts_requests','parts_request_photos','parts_request_updates',
   'parts_catalogue_proposal_revisions','parts_site_suppliers',
   'parts_supplier_status_revisions','parts_serials','parts_goods_receipts','parts_stock_movements'
  ] LOOP
   EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_cf_runtime',t);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.lock_parts_catalogue_grant(text),
   public.lock_parts_release_grant(), public.vehicle_hr_can(text), public.lock_parts_role_placements() TO vmms_cf_runtime;
 END IF;
END $$;
