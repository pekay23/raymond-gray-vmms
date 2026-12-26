-- No policy row, grant or payment is seeded by this migration.
CREATE TABLE public.finance_payment_source_policies (
 id uuid PRIMARY KEY,
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 source_reference text NOT NULL CHECK (length(btrim(source_reference)) BETWEEN 1 AND 500),
 method_category text NOT NULL CHECK (method_category IN ('bank-transfer','mobile-money','cash','other-external')),
 effective_from timestamptz NOT NULL,
 effective_until timestamptz,
 approved_by uuid NOT NULL REFERENCES public.staff_users(id),
 approval_grant_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (effective_until IS NULL OR effective_until>effective_from),
 UNIQUE (organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
 FOREIGN KEY (organisation_id,site_id,approval_grant_id)
   REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
CREATE TABLE public.finance_verified_external_payments (
 id uuid PRIMARY KEY,
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 aggregate_type text NOT NULL DEFAULT 'external-payment' CHECK (aggregate_type='external-payment'),
 payer_party_id uuid NOT NULL,
 amount_minor bigint NOT NULL CHECK (amount_minor>0),
 currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
 paid_at timestamptz NOT NULL,
 method_category text NOT NULL,
 source_policy_id uuid NOT NULL,
 external_reference text NOT NULL CHECK (length(btrim(external_reference)) BETWEEN 1 AND 500),
 evidence_id uuid NOT NULL,
 verified_by uuid NOT NULL REFERENCES public.staff_users(id),
 verifier_grant_id uuid NOT NULL,
 command_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organisation_id,site_id,id),
 UNIQUE (organisation_id,site_id,source_policy_id,external_reference),
 FOREIGN KEY (organisation_id,site_id,id,aggregate_type)
   REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type),
 FOREIGN KEY (organisation_id,payer_party_id) REFERENCES public.parties(organisation_id,id),
 FOREIGN KEY (organisation_id,site_id,source_policy_id)
   REFERENCES public.finance_payment_source_policies(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,evidence_id)
   REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,verifier_grant_id)
   REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,verified_by,command_id)
   REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
   DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.finance_payment_source_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_payment_source_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.finance_verified_external_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_verified_external_payments FORCE ROW LEVEL SECURITY;
CREATE POLICY payment_source_scope ON public.finance_payment_source_policies FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid);
CREATE POLICY payment_fact_read ON public.finance_verified_external_payments FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS(SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=finance_verified_external_payments.organisation_id
   AND g.site_id=finance_verified_external_payments.site_id
   AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND g.capability IN ('payment.verify','payment.allocate','finance.invoice.read')
   AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
   AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY payment_fact_insert ON public.finance_verified_external_payments FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND verified_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS(SELECT 1 FROM public.staff_authority_grants g
  WHERE g.id=verifier_grant_id AND g.organisation_id=finance_verified_external_payments.organisation_id
   AND g.site_id=finance_verified_external_payments.site_id AND g.staff_user_id=verified_by
   AND g.capability='payment.verify' AND g.revoked_at IS NULL
   AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE FUNCTION public.reject_finance_payment_history_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN RAISE EXCEPTION 'payment verification history is immutable'; END $$;
REVOKE ALL ON FUNCTION public.reject_finance_payment_history_change() FROM PUBLIC;
CREATE TRIGGER finance_verified_external_payments_immutable BEFORE UPDATE OR DELETE
 ON public.finance_verified_external_payments FOR EACH ROW
 EXECUTE FUNCTION public.reject_finance_payment_history_change();
REVOKE ALL ON public.finance_payment_source_policies,public.finance_verified_external_payments FROM PUBLIC;
GRANT SELECT ON public.finance_payment_source_policies TO vmms_runtime;
GRANT SELECT,INSERT ON public.finance_verified_external_payments TO vmms_runtime;
