-- G5 uses a separately scoped, current commercial grant. No grants are seeded.
CREATE FUNCTION public.lock_vehicle_g5_grant() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND a.capability='work-order.commercial-handover'
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp()
 OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_g5_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_g5_grant() TO vmms_runtime;
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
  GRANT EXECUTE ON FUNCTION public.lock_vehicle_g5_grant() TO vmms_cf_runtime;
 END IF;
END $$;
-- The allocation policy already requires visibility of the linked invoice.
CREATE POLICY vehicle_g5_invoice_read ON public.vehicle_invoice_revisions FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.memberships m WHERE m.site_id=vehicle_invoice_revisions.site_id
 AND m.user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND m.active)
 AND EXISTS (SELECT 1 FROM (
   SELECT revoked_at,valid_from,valid_until FROM public.staff_authority_grants
   WHERE organisation_id=vehicle_invoice_revisions.organisation_id AND site_id=vehicle_invoice_revisions.site_id
   AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND capability='work-order.commercial-handover'
   ORDER BY grant_revision DESC,id LIMIT 1
 ) g WHERE g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
 AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
