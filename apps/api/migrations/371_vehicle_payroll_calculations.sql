CREATE UNIQUE INDEX vehicle_g5_scope_id ON public.vehicle_g5_handover_decisions(organisation_id,site_id,id);
CREATE FUNCTION public.lock_payroll_calculation_grant(cap text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('payroll.contribution.prepare','payroll.contribution.approve','payroll.calculation.prepare','payroll.calculation.read') THEN
  RAISE EXCEPTION 'Unsupported capability';
 END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND a.capability=cap
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 RETURN FOUND AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
 AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp());
END $$;
REVOKE ALL ON FUNCTION public.lock_payroll_calculation_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_payroll_calculation_grant(text) TO vmms_runtime;
CREATE TABLE public.vehicle_payroll_contribution_proposals (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,period_id uuid NOT NULL,
 work_order_id uuid NOT NULL,classification text NOT NULL CHECK(classification IN ('servicing','repair','mixed','excluded')),
 ownership text NOT NULL CHECK(ownership IN ('rg','partner')),basis text NOT NULL,
 expected_revision integer NOT NULL CHECK(expected_revision>=0),prepared_by uuid NOT NULL REFERENCES public.staff_users(id),
 command_id uuid NOT NULL,UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,prepared_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_payroll_contributions (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,period_id uuid NOT NULL,
 work_order_id uuid NOT NULL,proposal_id uuid NOT NULL,revision integer NOT NULL CHECK(revision>0),
 invoice_revision_id uuid NOT NULL,handover_id uuid NOT NULL,amount_minor bigint NOT NULL CHECK(amount_minor>=0),
 approved_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),UNIQUE(organisation_id,site_id,proposal_id),
 UNIQUE(organisation_id,site_id,work_order_id,revision),
 FOREIGN KEY(organisation_id,site_id,proposal_id) REFERENCES public.vehicle_payroll_contribution_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,invoice_revision_id) REFERENCES public.vehicle_invoice_revisions(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,handover_id) REFERENCES public.vehicle_g5_handover_decisions(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,approved_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_payroll_calculations (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,period_id uuid NOT NULL,
 snapshot jsonb NOT NULL,digest text NOT NULL,prepared_by uuid NOT NULL REFERENCES public.staff_users(id),
 command_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,prepared_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.remuneration_statement_revisions ADD COLUMN calculation_id uuid;
ALTER TABLE public.remuneration_statement_revisions ADD CONSTRAINT statement_calculation_fk
 FOREIGN KEY(organisation_id,site_id,calculation_id) REFERENCES public.vehicle_payroll_calculations(organisation_id,site_id,id);
CREATE FUNCTION public.payroll_calculation_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (SELECT DISTINCT ON(capability) capability,revoked_at,valid_from,valid_until
 FROM public.staff_authority_grants WHERE organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND capability IN ('payroll.contribution.prepare','payroll.contribution.approve','payroll.calculation.prepare','payroll.calculation.read','payroll.period.approve','payroll.payable.post')
 ORDER BY capability,grant_revision DESC,id) g WHERE revoked_at IS NULL AND valid_from<=now() AND (valid_until IS NULL OR valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.payroll_calculation_access() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.payroll_calculation_access() TO vmms_runtime;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_payroll_contribution_proposals','vehicle_payroll_contributions','vehicle_payroll_calculations'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY payroll_calc_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.payroll_calculation_access()) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.payroll_calculation_access())',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE POLICY payroll_invoice_read ON public.vehicle_invoice_revisions FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.payroll_calculation_access());
CREATE POLICY payroll_refund_read ON public.vehicle_refund_postings FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.payroll_calculation_access());
CREATE POLICY payroll_statement_insert ON public.remuneration_statement_revisions FOR INSERT WITH CHECK
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid AND calculation_id IS NOT NULL
 AND EXISTS(SELECT 1 FROM public.staff_authority_grants g WHERE g.organisation_id=remuneration_statement_revisions.organisation_id
 AND g.site_id=remuneration_statement_revisions.site_id AND g.staff_user_id=remuneration_statement_revisions.approved_by
 AND g.capability='payroll.period.approve' AND g.revoked_at IS NULL AND g.valid_from<=now() AND (g.valid_until IS NULL OR g.valid_until>now())));
GRANT INSERT ON public.remuneration_statement_revisions TO vmms_runtime;
CREATE POLICY payroll_profile_read ON public.vehicle_employee_profiles FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.payroll_calculation_access());
