CREATE TABLE public.vehicle_payroll_roster_proposals (
 id uuid PRIMARY KEY,
 organisation_id uuid NOT NULL,
 site_id uuid NOT NULL,
 period_id uuid NOT NULL,
 employee_id uuid NOT NULL REFERENCES public.staff_users(id),
 eligibility_class text NOT NULL CHECK (eligibility_class IN ('technician','manager')),
 eligible_from date NOT NULL,
 eligible_until date,
 basis_reference text NOT NULL CHECK (length(btrim(basis_reference)) BETWEEN 1 AND 500),
 prepared_by uuid NOT NULL REFERENCES public.staff_users(id),
 prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK (eligible_until IS NULL OR eligible_until>eligible_from),
 UNIQUE (organisation_id,site_id,id),
 FOREIGN KEY (organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id)
);
ALTER TABLE public.vehicle_payroll_roster_revisions ADD COLUMN proposal_id uuid;
ALTER TABLE public.vehicle_payroll_roster_revisions
 ADD CONSTRAINT vehicle_payroll_roster_proposal_fk
 FOREIGN KEY (organisation_id,site_id,proposal_id)
 REFERENCES public.vehicle_payroll_roster_proposals(organisation_id,site_id,id);
ALTER TABLE public.vehicle_payroll_roster_revisions ALTER COLUMN proposal_id SET NOT NULL;
CREATE UNIQUE INDEX vehicle_payroll_roster_proposal_approved_once
 ON public.vehicle_payroll_roster_revisions(organisation_id,site_id,proposal_id);
ALTER TABLE public.vehicle_payroll_roster_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payroll_roster_proposals FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_payroll_roster_proposal_read ON public.vehicle_payroll_roster_proposals
 FOR SELECT USING (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
   WHERE g.organisation_id=vehicle_payroll_roster_proposals.organisation_id
   AND g.site_id=vehicle_payroll_roster_proposals.site_id
   AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
   AND g.capability IN ('payroll.roster.prepare','payroll.roster.approve')
   AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
   AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
CREATE POLICY vehicle_payroll_roster_proposal_insert ON public.vehicle_payroll_roster_proposals
 FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND prepared_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
   WHERE g.organisation_id=vehicle_payroll_roster_proposals.organisation_id
   AND g.site_id=vehicle_payroll_roster_proposals.site_id
   AND g.staff_user_id=vehicle_payroll_roster_proposals.prepared_by
   AND g.capability='payroll.roster.prepare'
   AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
   AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
CREATE POLICY vehicle_payroll_roster_approval_insert ON public.vehicle_payroll_roster_revisions
 FOR INSERT WITH CHECK (
 organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
 AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
 AND approved_by=nullif(current_setting('app.actor_id',true),'')::uuid
 AND EXISTS (SELECT 1 FROM public.vehicle_payroll_roster_proposals p
  WHERE p.organisation_id=vehicle_payroll_roster_revisions.organisation_id
   AND p.site_id=vehicle_payroll_roster_revisions.site_id
   AND p.id=vehicle_payroll_roster_revisions.proposal_id
   AND p.prepared_by<>vehicle_payroll_roster_revisions.approved_by
   AND p.period_id=vehicle_payroll_roster_revisions.period_id
   AND p.employee_id=vehicle_payroll_roster_revisions.employee_id
   AND p.eligibility_class=vehicle_payroll_roster_revisions.eligibility_class
   AND p.eligible_from=vehicle_payroll_roster_revisions.eligible_from
   AND p.eligible_until IS NOT DISTINCT FROM vehicle_payroll_roster_revisions.eligible_until
   AND p.basis_reference=vehicle_payroll_roster_revisions.basis_reference)
 AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
   WHERE g.organisation_id=vehicle_payroll_roster_revisions.organisation_id
   AND g.site_id=vehicle_payroll_roster_revisions.site_id
   AND g.staff_user_id=vehicle_payroll_roster_revisions.approved_by
   AND g.capability='payroll.roster.approve'
   AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp()
   AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp())));
REVOKE ALL ON public.vehicle_payroll_roster_proposals FROM PUBLIC;
GRANT SELECT,INSERT ON public.vehicle_payroll_roster_proposals TO vmms_runtime;
GRANT INSERT ON public.vehicle_payroll_roster_revisions TO vmms_runtime;
