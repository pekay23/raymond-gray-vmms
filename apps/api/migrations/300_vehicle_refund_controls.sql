CREATE FUNCTION public.lock_vehicle_refund_grant(cap text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE g public.staff_authority_grants;
BEGIN
 IF cap NOT IN ('refund.policy.propose','refund.policy.approve','refund.propose','refund.approve','refund.verify','finance.period.close','refund.read') THEN RAISE EXCEPTION 'Unsupported capability'; END IF;
 SELECT a.* INTO g FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND a.capability=cap
 ORDER BY a.grant_revision DESC,a.id LIMIT 1 FOR SHARE;
 IF NOT FOUND OR g.revoked_at IS NOT NULL OR g.valid_from>clock_timestamp() OR (g.valid_until IS NOT NULL AND g.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
 RETURN to_jsonb(g);
END $$;
REVOKE ALL ON FUNCTION public.lock_vehicle_refund_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_vehicle_refund_grant(text) TO vmms_runtime;
CREATE FUNCTION public.vehicle_refund_readable(balance boolean) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
 SELECT EXISTS(SELECT 1 FROM (
 SELECT DISTINCT ON (a.capability) a.capability,a.revoked_at,a.valid_from,a.valid_until
 FROM public.staff_authority_grants a
 WHERE a.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND a.site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND a.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND (a.capability IN ('refund.policy.propose','refund.policy.approve','refund.propose','refund.approve','refund.verify','finance.period.close','refund.read')
 OR (balance AND a.capability IN ('payment.allocate','invoice.issue','receipt.issue','finance.invoice.read','finance.report.read','work-order.commercial-handover')))
 ORDER BY a.capability,a.grant_revision DESC,a.id
 ) g WHERE g.revoked_at IS NULL AND g.valid_from<=now() AND (g.valid_until IS NULL OR g.valid_until>now()))
$$;
REVOKE ALL ON FUNCTION public.vehicle_refund_readable(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.vehicle_refund_readable(boolean) TO vmms_runtime;
CREATE TABLE public.vehicle_refund_policy_proposals (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,currency_code text NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 max_minor bigint NOT NULL CHECK(max_minor>0),allowed_reasons text[] NOT NULL CHECK(cardinality(allowed_reasons)>0),
 tax_reference text NOT NULL,recipient_rule_reference text NOT NULL,effective_from date NOT NULL,effective_until date,
 proposed_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 UNIQUE(organisation_id,site_id,id),CHECK(effective_until IS NULL OR effective_until>effective_from),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,proposed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_refund_policy_approvals (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,policy_id uuid NOT NULL,approved_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL,command_id uuid NOT NULL,approval_reference text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,policy_id),
 FOREIGN KEY(organisation_id,site_id,policy_id) REFERENCES public.vehicle_refund_policy_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,approved_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_finance_closed_periods (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,starts_on date NOT NULL,ends_on date NOT NULL CHECK(ends_on>=starts_on),
 closed_by uuid NOT NULL REFERENCES public.staff_users(id),grant_id uuid NOT NULL,command_id uuid NOT NULL,reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,closed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_refund_proposals (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,policy_id uuid NOT NULL,payment_id uuid NOT NULL,allocation_id uuid,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),currency_code text NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 reason_kind text NOT NULL,accounting_date date NOT NULL,recipient_party_id uuid NOT NULL,recipient_evidence_id uuid NOT NULL,
 reason text NOT NULL,proposed_by uuid NOT NULL REFERENCES public.staff_users(id),command_id uuid NOT NULL,
 UNIQUE(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,policy_id) REFERENCES public.vehicle_refund_policy_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,payment_id) REFERENCES public.finance_verified_external_payments(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,allocation_id) REFERENCES public.vehicle_payment_allocations(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,recipient_party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY(organisation_id,site_id,recipient_evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,proposed_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_refund_approvals (
 organisation_id uuid NOT NULL,site_id uuid NOT NULL,refund_id uuid NOT NULL,approved_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL,command_id uuid NOT NULL,evidence_id uuid NOT NULL,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(organisation_id,site_id,refund_id),
 FOREIGN KEY(organisation_id,site_id,refund_id) REFERENCES public.vehicle_refund_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,approved_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_refund_credit_notes (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,refund_id uuid NOT NULL,allocation_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),currency_code text NOT NULL,external_reference text NOT NULL,evidence_id uuid NOT NULL,tax_reference text NOT NULL,
 UNIQUE(organisation_id,site_id,id),UNIQUE(organisation_id,site_id,refund_id),UNIQUE(organisation_id,site_id,external_reference),
 FOREIGN KEY(organisation_id,site_id,refund_id) REFERENCES public.vehicle_refund_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,allocation_id) REFERENCES public.vehicle_payment_allocations(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id)
);
CREATE TABLE public.vehicle_refund_postings (
 id uuid PRIMARY KEY,organisation_id uuid NOT NULL,site_id uuid NOT NULL,refund_id uuid NOT NULL,payment_id uuid NOT NULL,
 allocation_id uuid,credit_note_id uuid,amount_minor bigint NOT NULL CHECK(amount_minor>0),currency_code text NOT NULL,
 external_reference text NOT NULL,evidence_id uuid NOT NULL,original_route_verified boolean NOT NULL CHECK(original_route_verified),
 verified_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_id uuid NOT NULL,command_id uuid NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,refund_id),UNIQUE(organisation_id,site_id,external_reference),
 FOREIGN KEY(organisation_id,site_id,refund_id) REFERENCES public.vehicle_refund_proposals(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,payment_id) REFERENCES public.finance_verified_external_payments(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,allocation_id) REFERENCES public.vehicle_payment_allocations(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,credit_note_id) REFERENCES public.vehicle_refund_credit_notes(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY(organisation_id,site_id,verified_by,command_id) REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED,
 CHECK((allocation_id IS NULL)=(credit_note_id IS NULL))
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['vehicle_refund_policy_proposals','vehicle_refund_policy_approvals','vehicle_finance_closed_periods',
 'vehicle_refund_proposals','vehicle_refund_approvals','vehicle_refund_credit_notes','vehicle_refund_postings'] LOOP
 EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY',t);
 EXECUTE format('CREATE POLICY refund_scope ON public.%I USING (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_refund_readable(false)) WITH CHECK (organisation_id=nullif(current_setting(''app.organisation_id'',true),'''')::uuid AND site_id=nullif(current_setting(''app.site_id'',true),'''')::uuid AND public.vehicle_refund_readable(false))',t);
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change()',t);
 EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC',t);
 EXECUTE format('GRANT SELECT,INSERT ON public.%I TO vmms_runtime',t);
 END LOOP;
END $$;
CREATE POLICY refund_balance_read ON public.vehicle_refund_postings FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(true));
CREATE POLICY refund_credit_balance_read ON public.vehicle_refund_credit_notes FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(true));
CREATE POLICY refund_pending_read ON public.vehicle_refund_proposals FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(true));
CREATE POLICY refund_approval_read ON public.vehicle_refund_approvals FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(true));
CREATE POLICY finance_period_read ON public.vehicle_finance_closed_periods FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(true));
CREATE POLICY finance_report_payment_read ON public.finance_verified_external_payments FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS(SELECT 1 FROM public.staff_authority_grants g WHERE g.organisation_id=finance_verified_external_payments.organisation_id
 AND g.site_id=finance_verified_external_payments.site_id AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
 AND g.capability='finance.report.read' AND g.revoked_at IS NULL AND g.valid_from<=now() AND (g.valid_until IS NULL OR g.valid_until>now())));
-- Refund personnel see only the financial source rows needed for reconciliation.
CREATE POLICY refund_payment_read ON public.finance_verified_external_payments FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(false));
CREATE POLICY refund_allocation_read ON public.vehicle_payment_allocations FOR SELECT USING
 (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid AND public.vehicle_refund_readable(false));
