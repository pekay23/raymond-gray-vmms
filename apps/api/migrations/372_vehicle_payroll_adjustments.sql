CREATE UNIQUE INDEX IF NOT EXISTS vehicle_refund_posting_scope_id ON public.vehicle_refund_postings(organisation_id,site_id,id);
CREATE TABLE public.vehicle_payroll_adjustment_proposals (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,period_id uuid NOT NULL,
 contribution_id uuid NOT NULL,refund_id uuid NOT NULL,amount_minor bigint NOT NULL CHECK(amount_minor>0),
 basis text NOT NULL,prepared_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,contribution_id) REFERENCES public.vehicle_payroll_contributions(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,refund_id) REFERENCES public.vehicle_refund_postings(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,prepared_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_payroll_adjustments (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,proposal_id uuid NOT NULL,
 contribution_id uuid NOT NULL,refund_id uuid NOT NULL,period_id uuid NOT NULL,amount_minor bigint NOT NULL CHECK(amount_minor>0),
 approved_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,proposal_id),UNIQUE(organisation_id,site_id,refund_id,contribution_id),
 FOREIGN KEY(organisation_id,site_id,proposal_id) REFERENCES public.vehicle_payroll_adjustment_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,contribution_id) REFERENCES public.vehicle_payroll_contributions(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,refund_id) REFERENCES public.vehicle_refund_postings(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,approved_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_payroll_adjustment_proposals','vehicle_payroll_adjustments'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY adjustment_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.payroll_calculation_access()) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.payroll_calculation_access())',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
