-- Proposal content is historical and cannot be revised in place.
CREATE TABLE public.vehicle_payroll_policy_proposals (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  scheme text NOT NULL CHECK (scheme IN ('mobile-collective','workshop')),
  revision integer NOT NULL CHECK (revision>0),
  content jsonb NOT NULL CHECK (jsonb_typeof(content)='object' AND length(content::text)<=8192),
  basis_reference text NOT NULL CHECK (length(btrim(basis_reference)) BETWEEN 1 AND 500),
  prepared_by uuid NOT NULL REFERENCES public.staff_users(id),
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,scheme,revision),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
ALTER TABLE public.vehicle_payroll_policy_revisions
  ADD COLUMN proposal_id uuid,
  ADD CONSTRAINT vehicle_payroll_policy_proposal_scope_fk
    FOREIGN KEY (organisation_id,site_id,proposal_id)
    REFERENCES public.vehicle_payroll_policy_proposals(organisation_id,site_id,id),
  ADD CONSTRAINT vehicle_payroll_policy_proposal_unique UNIQUE (organisation_id,site_id,proposal_id);
ALTER TABLE public.vehicle_payroll_policy_revisions ALTER COLUMN proposal_id SET NOT NULL;

ALTER TABLE public.vehicle_payroll_policy_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payroll_policy_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_payroll_proposal_read ON public.vehicle_payroll_policy_proposals FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=vehicle_payroll_policy_proposals.organisation_id
      AND g.site_id=vehicle_payroll_policy_proposals.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability IN ('payroll.policy.prepare','payroll.policy.approve')
      AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_payroll_proposal_prepare ON public.vehicle_payroll_policy_proposals FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND prepared_by=nullif(current_setting('app.actor_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=vehicle_payroll_policy_proposals.organisation_id
      AND g.site_id=vehicle_payroll_policy_proposals.site_id
      AND g.staff_user_id=vehicle_payroll_policy_proposals.prepared_by
      AND g.capability='payroll.policy.prepare' AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY vehicle_payroll_policy_approval_insert ON public.vehicle_payroll_policy_revisions FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.vehicle_payroll_policy_proposals p
    WHERE p.organisation_id=vehicle_payroll_policy_revisions.organisation_id
      AND p.site_id=vehicle_payroll_policy_revisions.site_id
      AND p.id=vehicle_payroll_policy_revisions.proposal_id
      AND p.prepared_by<>vehicle_payroll_policy_revisions.approved_by
      AND p.scheme=vehicle_payroll_policy_revisions.scheme
      AND p.revision=vehicle_payroll_policy_revisions.revision
      AND p.basis_reference=vehicle_payroll_policy_revisions.basis_reference
      AND p.content->>'currency'=vehicle_payroll_policy_revisions.currency_code
      AND (p.content->>'effectiveFrom')::date=vehicle_payroll_policy_revisions.effective_from
      AND (p.content->>'effectiveUntil')::date IS NOT DISTINCT FROM vehicle_payroll_policy_revisions.effective_until
      AND (p.content->>'servicingContributionMinor')::bigint=vehicle_payroll_policy_revisions.servicing_contribution_minor
      AND (p.content->>'repairContributionMinor')::bigint=vehicle_payroll_policy_revisions.repair_contribution_minor
      AND p.content->>'mixedWorkRule'=vehicle_payroll_policy_revisions.mixed_work_rule
      AND (p.content->>'technicianBaseMinor')::bigint=vehicle_payroll_policy_revisions.technician_base_minor
      AND (p.content->>'technicianTopUpCapMinor')::bigint=vehicle_payroll_policy_revisions.technician_top_up_cap_minor
      AND (p.content->>'managerBaseMinor')::bigint IS NOT DISTINCT FROM vehicle_payroll_policy_revisions.manager_base_minor
      AND (p.content->>'managerTopUpCapMinor')::bigint IS NOT DISTINCT FROM vehicle_payroll_policy_revisions.manager_top_up_cap_minor)
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=vehicle_payroll_policy_revisions.organisation_id
      AND g.site_id=vehicle_payroll_policy_revisions.site_id
      AND g.staff_user_id=vehicle_payroll_policy_revisions.approved_by
      AND g.capability='payroll.policy.approve' AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
REVOKE ALL ON public.vehicle_payroll_policy_proposals FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_payroll_policy_proposals TO vmms_runtime;
GRANT INSERT ON public.vehicle_payroll_policy_revisions TO vmms_runtime;
