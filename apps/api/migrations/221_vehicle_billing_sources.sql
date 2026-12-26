-- Approved policy and charge sources are empty until named managers act through
-- reviewed commands. Proposal drafts alone never satisfy these tables.
CREATE TABLE public.vehicle_billing_policies (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  legal_entity_reference text NOT NULL CHECK (length(btrim(legal_entity_reference)) BETWEEN 1 AND 500),
  tax_rule_reference text NOT NULL CHECK (length(btrim(tax_rule_reference)) BETWEEN 1 AND 500),
  invoice_prefix text NOT NULL CHECK (invoice_prefix ~ '^[A-Z0-9-]{1,40}$'),
  receipt_prefix text NOT NULL CHECK (receipt_prefix ~ '^[A-Z0-9-]{1,40}$'),
  invoice_first_number bigint NOT NULL CHECK (invoice_first_number>0),
  receipt_first_number bigint NOT NULL CHECK (receipt_first_number>0),
  invoice_number_rule_reference text NOT NULL CHECK (length(btrim(invoice_number_rule_reference)) BETWEEN 1 AND 500),
  receipt_number_rule_reference text NOT NULL CHECK (length(btrim(receipt_number_rule_reference)) BETWEEN 1 AND 500),
  payment_terms_reference text NOT NULL CHECK (length(btrim(payment_terms_reference)) BETWEEN 1 AND 500),
  effective_from timestamptz NOT NULL,
  effective_until timestamptz,
  approved_by uuid NOT NULL REFERENCES public.staff_users(id),
  approval_grant_id uuid NOT NULL,
  approval_reference text NOT NULL CHECK (length(btrim(approval_reference)) BETWEEN 1 AND 500),
  command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  UNIQUE (organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,approval_grant_id)
    REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,approved_by,command_id)
    REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE public.vehicle_billing_approved_sources (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN
    ('authorised-attendance','approved-labour','issued-part','authorised-diagnostic','approved-external')),
  source_record_id uuid NOT NULL,
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  amount_minor bigint NOT NULL CHECK (amount_minor>=0),
  source_evidence_id uuid NOT NULL,
  payer_approval_evidence_id uuid NOT NULL,
  approved_by uuid NOT NULL REFERENCES public.staff_users(id),
  approval_grant_id uuid NOT NULL,
  approval_reference text NOT NULL CHECK (length(btrim(approval_reference)) BETWEEN 1 AND 500),
  command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,source_kind,source_record_id),
  FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,source_evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,payer_approval_evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,approval_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.vehicle_billing_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_billing_policies FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_billing_approved_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_billing_approved_sources FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_billing_policies_read ON public.vehicle_billing_policies FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=vehicle_billing_policies.organisation_id
      AND g.site_id=vehicle_billing_policies.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability IN ('finance.invoice.read','invoice.check','invoice.issue','receipt.issue','finance.source.approve') AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_billing_sources_read ON public.vehicle_billing_approved_sources FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=vehicle_billing_approved_sources.organisation_id
      AND g.site_id=vehicle_billing_approved_sources.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability IN ('finance.invoice.read','invoice.check','invoice.issue','receipt.issue','finance.source.approve') AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE TRIGGER vehicle_billing_policies_immutable BEFORE UPDATE OR DELETE ON public.vehicle_billing_policies
  FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
CREATE TRIGGER vehicle_billing_sources_immutable BEFORE UPDATE OR DELETE ON public.vehicle_billing_approved_sources
  FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
REVOKE ALL ON public.vehicle_billing_policies,public.vehicle_billing_approved_sources FROM PUBLIC;
GRANT SELECT ON public.vehicle_billing_policies,public.vehicle_billing_approved_sources TO vmms_runtime;

CREATE POLICY vehicle_billing_policies_insert ON public.vehicle_billing_policies FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.id=approval_grant_id AND g.staff_user_id=approved_by
      AND g.organisation_id=vehicle_billing_policies.organisation_id
      AND g.site_id=vehicle_billing_policies.site_id
      AND g.capability='finance.policy.approve' AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_billing_sources_insert ON public.vehicle_billing_approved_sources FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.id=approval_grant_id AND g.staff_user_id=approved_by
      AND g.organisation_id=vehicle_billing_approved_sources.organisation_id
      AND g.site_id=vehicle_billing_approved_sources.site_id
      AND g.capability='finance.source.approve' AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
GRANT INSERT ON public.vehicle_billing_policies,public.vehicle_billing_approved_sources TO vmms_runtime;
