-- Restore the Cloudflare runtime's read access for the existing self-service
-- employment and partner-claim projections. Row-level policies remain in force.
-- No staff authority, identity, financial policy or business records are created.
DO $migration$
DECLARE t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='vmms_cf_runtime') THEN
    FOREACH t IN ARRAY ARRAY[
      'vehicle_employee_profiles','remuneration_statement_revisions',
      'partner_claims','partner_claim_agreements','partner_claim_managers',
      'technician_reservations','vehicle_hr_requests','vehicle_hr_decisions',
      'vehicle_attendance_events','vehicle_hr_documents'
    ] LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relname=t
          AND c.relrowsecurity AND c.relforcerowsecurity
      ) THEN
        RAISE EXCEPTION 'Required forced row security missing for %', t;
      END IF;
      EXECUTE format('GRANT SELECT ON public.%I TO vmms_cf_runtime',t);
      IF NOT has_table_privilege('vmms_cf_runtime',format('public.%I',t),'SELECT') THEN
        RAISE EXCEPTION 'Migration identity cannot grant SELECT on %',t;
      END IF;
    END LOOP;
    -- Required by the existing payroll SELECT policy on employee profiles.
    GRANT EXECUTE ON FUNCTION public.payroll_calculation_access() TO vmms_cf_runtime;
    IF NOT has_function_privilege('vmms_cf_runtime','public.payroll_calculation_access()','EXECUTE') THEN
      RAISE EXCEPTION 'Migration identity cannot grant payroll policy execution';
    END IF;
  END IF;
END
$migration$;
