-- Read-only access for named payroll reviewers, with a current site grant.
CREATE FUNCTION public.payroll_workspace_read_access() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (
  SELECT DISTINCT ON(capability) revoked_at,valid_from,valid_until
  FROM public.staff_authority_grants
  WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
   AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
   AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND capability='payroll.period.read' ORDER BY capability,grant_revision DESC,id
 ) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.payroll_workspace_read_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.payroll_workspace_read_access() TO vmms_runtime;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_payroll_policy_proposals','vehicle_payroll_roster_proposals',
 'vehicle_payroll_contribution_proposals','vehicle_payroll_contributions','vehicle_payroll_calculations',
 'vehicle_payroll_adjustment_proposals','vehicle_payroll_adjustments'] LOOP
  EXECUTE format('CREATE POLICY payroll_workspace_read ON public.%I FOR SELECT USING
   (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid
    AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.payroll_workspace_read_access())',t);
 END LOOP;
END $$;
DO $$ DECLARE prior text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT prior FROM pg_constraint
 WHERE conrelid='public.sensitive_read_events'::regclass AND conname='sensitive_read_events_action_check';
 ALTER TABLE public.sensitive_read_events DROP CONSTRAINT sensitive_read_events_action_check;
 EXECUTE 'ALTER TABLE public.sensitive_read_events ADD CONSTRAINT sensitive_read_events_action_check CHECK ('
  ||prior||' OR action=''vehicle-payroll-workspace-read-prepared'')';
END $$;
