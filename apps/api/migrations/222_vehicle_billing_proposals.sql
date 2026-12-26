CREATE TABLE public.vehicle_billing_source_proposals (
 id uuid PRIMARY KEY,
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 work_order_id uuid NOT NULL,
 source_kind text NOT NULL CHECK (source_kind IN
  ('authorised-attendance','approved-labour','issued-part','authorised-diagnostic','approved-external')),
 source_record_id uuid NOT NULL,
 currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
 amount_minor bigint NOT NULL CHECK (amount_minor>=0),
 evidence_id uuid NOT NULL,
 payer_approval_evidence_id uuid NOT NULL,
 proposed_by uuid NOT NULL REFERENCES public.staff_users(id),
 proposal_grant_id uuid NOT NULL,
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
 command_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,payer_approval_evidence_id) REFERENCES public.evidence_records(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,proposal_grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,proposed_by,command_id)
   REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id) DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE public.vehicle_billing_source_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_billing_source_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_billing_source_proposals_read ON public.vehicle_billing_source_proposals FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=vehicle_billing_source_proposals.organisation_id
    AND g.site_id=vehicle_billing_source_proposals.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability IN ('finance.source.propose','finance.source.approve')
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_billing_source_proposals_insert ON public.vehicle_billing_source_proposals FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND proposed_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.id=proposal_grant_id AND g.staff_user_id=proposed_by
    AND g.organisation_id=vehicle_billing_source_proposals.organisation_id
    AND g.site_id=vehicle_billing_source_proposals.site_id
    AND g.capability='finance.source.propose' AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE TRIGGER vehicle_billing_source_proposals_immutable BEFORE UPDATE OR DELETE ON public.vehicle_billing_source_proposals
 FOR EACH ROW EXECUTE FUNCTION public.reject_vehicle_billing_history_change();
REVOKE ALL ON public.vehicle_billing_source_proposals FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_billing_source_proposals TO vmms_runtime;
