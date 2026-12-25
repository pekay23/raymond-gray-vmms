-- Empty payroll ledger. No historical earnings or authority is inferred.
CREATE TABLE public.remuneration_periods (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  scheme text NOT NULL CHECK (scheme IN ('mobile-collective','workshop')),
  period_start date NOT NULL,
  period_end date NOT NULL,
  policy_revision_id uuid,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','locked')),
  approved_by uuid REFERENCES public.staff_users(id),
  approved_at timestamptz,
  locked_by uuid REFERENCES public.staff_users(id),
  locked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (period_end>period_start),
  CHECK ((approved_by IS NULL AND approved_at IS NULL) OR (approved_by IS NOT NULL AND approved_at IS NOT NULL)),
  CHECK ((locked_by IS NULL AND locked_at IS NULL) OR (locked_by IS NOT NULL AND locked_at IS NOT NULL)),
  CHECK (state='draft' OR approved_by IS NOT NULL),
  CHECK (state<>'locked' OR locked_by IS NOT NULL),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,scheme,period_start,period_end),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id)
);
CREATE TABLE public.remuneration_statement_revisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  period_id uuid NOT NULL,
  employee_id uuid NOT NULL REFERENCES public.staff_users(id),
  revision integer NOT NULL CHECK (revision>0),
  currency_code text NOT NULL CHECK (currency_code ~ '^[A-Z]{3}$'),
  base_minor bigint NOT NULL CHECK (base_minor>=0),
  top_up_minor bigint NOT NULL CHECK (top_up_minor>=0),
  deductions_minor bigint NOT NULL CHECK (deductions_minor>=0),
  net_minor bigint NOT NULL CHECK (net_minor>=0),
  calculation_snapshot jsonb NOT NULL CHECK (jsonb_typeof(calculation_snapshot)='object'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  approved_by uuid NOT NULL REFERENCES public.staff_users(id),
  approved_at timestamptz NOT NULL,
  supersedes_id uuid,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (net_minor<=base_minor+top_up_minor),
  UNIQUE (organisation_id,site_id,period_id,employee_id,revision),
  UNIQUE (organisation_id,site_id,period_id,id),
  FOREIGN KEY (organisation_id,site_id,period_id)
    REFERENCES public.remuneration_periods(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,period_id,supersedes_id)
    REFERENCES public.remuneration_statement_revisions(organisation_id,site_id,period_id,id)
);
ALTER TABLE public.remuneration_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_periods FORCE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_statement_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.remuneration_statement_revisions FORCE ROW LEVEL SECURITY;
CREATE POLICY remuneration_periods_scope ON public.remuneration_periods FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g WHERE
    g.organisation_id=remuneration_periods.organisation_id AND g.site_id=remuneration_periods.site_id
    AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability='payroll.period.read' AND g.revoked_at IS NULL
    AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY remuneration_statements_self ON public.remuneration_statement_revisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND employee_id=nullif(current_setting('app.actor_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.memberships m WHERE
    m.user_id=remuneration_statement_revisions.employee_id
    AND m.site_id=remuneration_statement_revisions.site_id AND m.active)
);
REVOKE ALL ON public.remuneration_periods, public.remuneration_statement_revisions FROM PUBLIC;
GRANT SELECT ON public.remuneration_periods, public.remuneration_statement_revisions TO vmms_runtime;
