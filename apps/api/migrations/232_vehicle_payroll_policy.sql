-- Empty effective policy and roster registries. An owner-approved policy workflow
-- must populate them before any contribution or statement is payable.
CREATE TABLE public.vehicle_payroll_policy_revisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  scheme text NOT NULL CHECK (scheme IN ('mobile-collective','workshop')),
  revision integer NOT NULL CHECK (revision>0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  effective_from date NOT NULL,
  effective_until date,
  servicing_contribution_minor bigint NOT NULL CHECK (servicing_contribution_minor>=0),
  repair_contribution_minor bigint NOT NULL CHECK (repair_contribution_minor>=0),
  mixed_work_rule text NOT NULL CHECK (mixed_work_rule IN ('excluded','servicing','repair')),
  technician_base_minor bigint NOT NULL CHECK (technician_base_minor>=0),
  technician_top_up_cap_minor bigint NOT NULL CHECK (technician_top_up_cap_minor>=0),
  manager_base_minor bigint CHECK (manager_base_minor>=0),
  manager_top_up_cap_minor bigint CHECK (manager_top_up_cap_minor>=0),
  approved_by uuid NOT NULL REFERENCES public.staff_users(id),
  approved_at timestamptz NOT NULL,
  basis_reference text NOT NULL CHECK (length(btrim(basis_reference)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (effective_until IS NULL OR effective_until>effective_from),
  CHECK ((manager_base_minor IS NULL)=(manager_top_up_cap_minor IS NULL)),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,scheme,revision),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE TABLE public.vehicle_payroll_roster_revisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  period_id uuid NOT NULL,
  employee_id uuid NOT NULL REFERENCES public.staff_users(id),
  eligibility_class text NOT NULL CHECK (eligibility_class IN ('technician','manager')),
  eligible_from date NOT NULL,
  eligible_until date,
  revision integer NOT NULL CHECK (revision>0),
  basis_reference text NOT NULL CHECK (length(btrim(basis_reference)) BETWEEN 1 AND 500),
  approved_by uuid NOT NULL REFERENCES public.staff_users(id),
  approved_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (eligible_until IS NULL OR eligible_until>eligible_from),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,period_id,employee_id,revision),
  FOREIGN KEY (organisation_id,site_id,period_id) REFERENCES public.remuneration_periods(organisation_id,site_id,id)
);
ALTER TABLE public.remuneration_periods
  ADD CONSTRAINT remuneration_period_policy_scope_fk
  FOREIGN KEY (organisation_id,site_id,policy_revision_id)
  REFERENCES public.vehicle_payroll_policy_revisions(organisation_id,site_id,id);
ALTER TABLE public.vehicle_payroll_policy_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payroll_policy_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payroll_roster_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicle_payroll_roster_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY vehicle_payroll_policy_management_read ON public.vehicle_payroll_policy_revisions
  FOR SELECT USING (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=vehicle_payroll_policy_revisions.organisation_id
        AND g.site_id=vehicle_payroll_policy_revisions.site_id
        AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND g.capability='payroll.period.read' AND g.revoked_at IS NULL
        AND g.valid_from<=clock_timestamp()
        AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
  );
CREATE POLICY vehicle_payroll_roster_management_read ON public.vehicle_payroll_roster_revisions
  FOR SELECT USING (
    organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
    AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
    AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
      WHERE g.organisation_id=vehicle_payroll_roster_revisions.organisation_id
        AND g.site_id=vehicle_payroll_roster_revisions.site_id
        AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
        AND g.capability='payroll.period.read' AND g.revoked_at IS NULL
        AND g.valid_from<=clock_timestamp()
        AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
  );
REVOKE ALL ON public.vehicle_payroll_policy_revisions,public.vehicle_payroll_roster_revisions FROM PUBLIC;
GRANT SELECT ON public.vehicle_payroll_policy_revisions,public.vehicle_payroll_roster_revisions TO vmms_runtime;
