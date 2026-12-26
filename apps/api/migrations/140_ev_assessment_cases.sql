-- Structured EV assessment records. No template, reviewer grant, report or insurer access is seeded.
CREATE TABLE public.ev_assessment_cases (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  work_order_id uuid NOT NULL,
  aggregate_type text NOT NULL DEFAULT 'ev-assessment' CHECK (aggregate_type='ev-assessment'),
  version integer NOT NULL CHECK (version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,work_order_id),
  FOREIGN KEY (organisation_id,site_id) REFERENCES public.sites(organisation_id,id),
  FOREIGN KEY (organisation_id,site_id,work_order_id) REFERENCES public.work_orders(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,id,aggregate_type)
    REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type)
);

CREATE TABLE public.ev_assessment_revisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  case_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision>0),
  state text NOT NULL CHECK (state IN ('draft','issued')),
  content jsonb NOT NULL CHECK (jsonb_typeof(content)='object' AND length(content::text)<=131072),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  actor_id uuid NOT NULL REFERENCES public.staff_users(id),
  reviewer_grant_id uuid,
  reviewer_grant_revision integer CHECK (reviewer_grant_revision>0),
  command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((state='issued' AND reviewer_grant_id IS NOT NULL AND reviewer_grant_revision IS NOT NULL)
    OR (state='draft' AND reviewer_grant_id IS NULL AND reviewer_grant_revision IS NULL)),
  UNIQUE (organisation_id,site_id,id),
  UNIQUE (organisation_id,site_id,case_id,revision),
  FOREIGN KEY (organisation_id,site_id,case_id) REFERENCES public.ev_assessment_cases(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,reviewer_grant_id)
    REFERENCES public.staff_authority_grants(organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,actor_id,command_id)
    REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE public.ev_assessment_insurer_decisions (
  id uuid PRIMARY KEY,
  organisation_id uuid NOT NULL,
  site_id uuid NOT NULL,
  case_id uuid NOT NULL,
  issued_revision integer NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','declined','more-information','total-loss')),
  insurer_reference text NOT NULL CHECK (length(btrim(insurer_reference)) BETWEEN 1 AND 500),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 1000),
  actor_id uuid NOT NULL REFERENCES public.staff_users(id),
  command_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (organisation_id,site_id,id),
  FOREIGN KEY (organisation_id,site_id,case_id,issued_revision)
    REFERENCES public.ev_assessment_revisions(organisation_id,site_id,case_id,revision),
  FOREIGN KEY (organisation_id,site_id,actor_id,command_id)
    REFERENCES public.command_receipts(organisation_id,site_id,actor_id,command_id)
    DEFERRABLE INITIALLY DEFERRED
);

ALTER TABLE public.ev_assessment_cases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_cases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_insurer_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_insurer_decisions FORCE ROW LEVEL SECURITY;

CREATE POLICY ev_case_read ON public.ev_assessment_cases FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.memberships m
    WHERE m.user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND m.site_id=ev_assessment_cases.site_id AND m.active)
  AND EXISTS (SELECT 1 FROM public.staff_authority_grants g
    WHERE g.organisation_id=ev_assessment_cases.organisation_id
      AND g.site_id=ev_assessment_cases.site_id
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability='ev.assessment.read' AND g.revoked_at IS NULL
      AND g.valid_from<=clock_timestamp()
      AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY ev_revisions_read ON public.ev_assessment_revisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.ev_assessment_cases c
    WHERE c.organisation_id=ev_assessment_revisions.organisation_id
      AND c.site_id=ev_assessment_revisions.site_id
      AND c.id=ev_assessment_revisions.case_id)
);
CREATE POLICY ev_insurer_decisions_read ON public.ev_assessment_insurer_decisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS (SELECT 1 FROM public.ev_assessment_cases c
    WHERE c.organisation_id=ev_assessment_insurer_decisions.organisation_id
      AND c.site_id=ev_assessment_insurer_decisions.site_id
      AND c.id=ev_assessment_insurer_decisions.case_id)
);
CREATE FUNCTION public.reject_ev_assessment_history_change()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  RAISE EXCEPTION 'EV assessment history is immutable';
END
$$;
REVOKE ALL ON FUNCTION public.reject_ev_assessment_history_change() FROM PUBLIC;
CREATE TRIGGER ev_assessment_revisions_immutable BEFORE UPDATE OR DELETE
  ON public.ev_assessment_revisions FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
CREATE TRIGGER ev_assessment_decisions_immutable BEFORE UPDATE OR DELETE
  ON public.ev_assessment_insurer_decisions FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();

REVOKE ALL ON public.ev_assessment_cases,public.ev_assessment_revisions,public.ev_assessment_insurer_decisions FROM PUBLIC;
GRANT SELECT ON public.ev_assessment_cases TO vmms_runtime;
GRANT SELECT ON public.ev_assessment_revisions,public.ev_assessment_insurer_decisions TO vmms_runtime;
