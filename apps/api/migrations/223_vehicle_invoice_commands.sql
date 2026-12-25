CREATE TABLE public.vehicle_billing_number_sequences (
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('invoice','receipt')),
 next_number bigint NOT NULL CHECK (next_number>0),
 PRIMARY KEY (organisation_id,site_id,kind),
 FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE TABLE public.vehicle_invoice_source_links (
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 source_id uuid NOT NULL,
 invoice_id uuid NOT NULL,
 PRIMARY KEY (organisation_id,site_id,source_id),
 FOREIGN KEY (organisation_id,site_id,source_id) REFERENCES public.vehicle_billing_approved_sources(organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
ALTER TABLE public.vehicle_billing_number_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_billing_number_sequences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_invoice_source_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_invoice_source_links FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_billing_number_scope ON public.vehicle_billing_number_sequences FOR ALL USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=vehicle_billing_number_sequences.organisation_id
    AND g.site_id=vehicle_billing_number_sequences.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability IN ('finance.policy.approve','invoice.issue','receipt.issue')
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())))
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=vehicle_billing_number_sequences.organisation_id
    AND g.site_id=vehicle_billing_number_sequences.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability IN ('finance.policy.approve','invoice.issue','receipt.issue')
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
CREATE POLICY vehicle_invoice_source_scope ON public.vehicle_invoice_source_links FOR ALL USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=vehicle_invoice_source_links.organisation_id
    AND g.site_id=vehicle_invoice_source_links.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='invoice.check' AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())))
 WITH CHECK (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=vehicle_invoice_source_links.organisation_id
    AND g.site_id=vehicle_invoice_source_links.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='invoice.check' AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
GRANT SELECT,INSERT,UPDATE(next_number) ON public.vehicle_billing_number_sequences TO vmms_runtime;
GRANT SELECT,INSERT ON public.vehicle_invoice_source_links TO vmms_runtime;
CREATE POLICY vehicle_invoice_insert ON public.vehicle_invoice_revisions FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND ((state='checked' AND checker_id=nullif(current_setting('app.actor_id',true),'')::uuid)
   OR (state='issued' AND issuer_id=nullif(current_setting('app.actor_id',true),'')::uuid))
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
  WHERE g.organisation_id=vehicle_invoice_revisions.organisation_id
    AND g.site_id=vehicle_invoice_revisions.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.id=CASE WHEN state='checked' THEN checker_grant_id ELSE issuer_grant_id END
    AND g.capability=CASE WHEN state='checked' THEN 'invoice.check' ELSE 'invoice.issue' END
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
    AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
GRANT INSERT ON public.vehicle_invoice_revisions TO vmms_runtime;
