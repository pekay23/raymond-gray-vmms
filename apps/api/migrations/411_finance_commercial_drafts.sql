-- Editable Finance proposals. These records never supply effective prices or payment instructions.
CREATE TABLE public.finance_commercial_drafts (
 id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
 aggregate_type text NOT NULL DEFAULT 'finance-commercial-draft' CHECK(aggregate_type='finance-commercial-draft'),
 revision integer NOT NULL CHECK(revision>0), content jsonb NOT NULL,
 recorded_by uuid NOT NULL REFERENCES public.staff_users(id),
 grant_snapshot jsonb NOT NULL, reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 500),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organisation_id,site_id,revision),
 FOREIGN KEY(organisation_id,site_id,id,aggregate_type)
 REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type)
);
ALTER TABLE public.finance_commercial_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.finance_commercial_drafts FORCE ROW LEVEL SECURITY;
CREATE POLICY finance_commercial_scope ON public.finance_commercial_drafts
 USING (organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
 WHERE g.organisation_id=finance_commercial_drafts.organisation_id AND g.site_id=finance_commercial_drafts.site_id
 AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid AND g.capability='finance.policy.approve'
 AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
 AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())
 AND NOT EXISTS(SELECT 1 FROM public.staff_authority_grants n WHERE
 (n.organisation_id,n.site_id,n.staff_user_id,n.capability)=(g.organisation_id,g.site_id,g.staff_user_id,g.capability)
 AND n.grant_revision>g.grant_revision)));
REVOKE ALL ON public.finance_commercial_drafts FROM PUBLIC,vmms_runtime;
GRANT SELECT,INSERT ON public.finance_commercial_drafts TO vmms_runtime;
CREATE TRIGGER finance_commercial_immutable BEFORE UPDATE OR DELETE ON public.finance_commercial_drafts
 FOR EACH ROW EXECUTE FUNCTION public.reject_service_request_contact_change();
