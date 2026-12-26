-- The API can propose a recovery request under an explicit server-checked grant.
-- Changes to an existing request require a separate reviewed command.
CREATE POLICY vehicle_recovery_requests_insert ON public.vehicle_recovery_requests
  FOR INSERT WITH CHECK (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND requested_by=nullif(current_setting('app.actor_id',true),'')::uuid
  );
GRANT INSERT ON public.vehicle_recovery_requests TO vmms_runtime;
GRANT UPDATE (version) ON public.vehicle_incidents TO vmms_runtime;
CREATE FUNCTION public.lock_recovery_request_grant() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  SELECT grant_row.* INTO selected FROM public.staff_authority_grants grant_row
  WHERE grant_row.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND grant_row.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND grant_row.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND grant_row.capability='recovery.request'
  ORDER BY grant_row.grant_revision DESC,grant_row.id LIMIT 1 FOR SHARE;
  IF NOT FOUND OR selected.revoked_at IS NOT NULL OR selected.valid_from>clock_timestamp()
    OR (selected.valid_until IS NOT NULL AND selected.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_recovery_request_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_recovery_request_grant() TO vmms_runtime;
