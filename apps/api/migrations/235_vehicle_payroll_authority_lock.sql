-- Lock the newest grant revision inside the command transaction. Runtime cannot
-- take row locks on staff_authority_grants directly.
CREATE FUNCTION public.lock_vehicle_payroll_grant(capability_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  IF capability_name NOT IN ('payroll.policy.prepare','payroll.policy.approve',
    'payroll.period.prepare','payroll.period.read','payroll.period.lock',
    'payroll.roster.prepare','payroll.roster.approve') THEN
    RAISE EXCEPTION 'Unsupported payroll capability';
  END IF;
  SELECT g.* INTO selected FROM public.staff_authority_grants g
    WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability=capability_name
    ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND OR selected.revoked_at IS NOT NULL OR selected.valid_from>clock_timestamp()
     OR (selected.valid_until IS NOT NULL AND selected.valid_until<=clock_timestamp()) THEN
    RETURN NULL;
  END IF;
  RETURN to_jsonb(selected);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_payroll_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_payroll_grant(text) TO vmms_runtime;
