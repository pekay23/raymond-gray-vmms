-- Posting creates a liability only. It does not pay an employee or recognise new revenue.
CREATE TABLE public.vehicle_payroll_payables (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  period_id uuid NOT NULL,
  employee_id uuid NOT NULL REFERENCES public.staff_users(id),
  statement_id uuid NOT NULL,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  gross_minor bigint NOT NULL CHECK (gross_minor>=0),
  deductions_minor bigint NOT NULL CHECK (deductions_minor>=0),
  net_minor bigint NOT NULL CHECK (net_minor>=0),
  state text NOT NULL DEFAULT 'accrued' CHECK (state='accrued'),
  posted_by uuid NOT NULL REFERENCES public.staff_users(id),
  post_grant_id uuid NOT NULL,
  post_grant_revision integer NOT NULL CHECK (post_grant_revision>0),
  command_id uuid NOT NULL,
  posted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,period_id,employee_id),
  UNIQUE (organisation_id,site_id,statement_id),
  FOREIGN KEY (organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,period_id,statement_id)
    REFERENCES public.remuneration_statement_revisions(organisation_id,site_id,period_id,id),
  FOREIGN KEY (organisation_id,site_id,post_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.vehicle_payroll_payables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payroll_payables FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_payroll_payables_scope ON public.vehicle_payroll_payables FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND (employee_id=nullif(current_setting('app.actor_id',true),'')::uuid
    OR EXISTS (SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=vehicle_payroll_payables.organisation_id AND g.site_id=vehicle_payroll_payables.site_id
        AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND g.capability='payroll.period.read' AND g.revoked_at IS NULL
        AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())))
);
CREATE POLICY vehicle_payroll_payables_insert ON public.vehicle_payroll_payables FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND posted_by=nullif(current_setting('app.actor_id',true),'')::uuid
);
REVOKE ALL ON public.vehicle_payroll_payables FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_payroll_payables TO vmms_runtime;
CREATE FUNCTION public.lock_vehicle_payable_post_grant() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  SELECT g.* INTO selected FROM public.staff_authority_grants g
  WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='payroll.payable.post'
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
    AND NOT EXISTS (SELECT 1 FROM public.staff_authority_grants newer
      WHERE newer.organisation_id=g.organisation_id AND newer.site_id=g.site_id
        AND newer.staff_user_id=g.staff_user_id AND newer.capability=g.capability
        AND newer.grant_revision>g.grant_revision)
  ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END
$$;
REVOKE ALL ON FUNCTION public.lock_vehicle_payable_post_grant() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_payable_post_grant() TO vmms_runtime;
CREATE POLICY remuneration_statements_payable_post_read ON public.remuneration_statement_revisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=remuneration_statement_revisions.organisation_id
      AND g.site_id=remuneration_statement_revisions.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability='payroll.payable.post'
      AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
