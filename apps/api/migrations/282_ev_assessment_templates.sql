CREATE TABLE public.ev_assessment_template_revisions (
  id uuid PRIMARY KEY, organisation_id uuid NOT NULL, site_id uuid NOT NULL,
  aggregate_type text NOT NULL DEFAULT 'ev-assessment-template' CHECK(aggregate_type='ev-assessment-template'),
  template_key text NOT NULL CHECK(template_key ~ '^[A-Z0-9][A-Z0-9._-]{1,79}$'),
  revision integer NOT NULL CHECK(revision>0), content jsonb NOT NULL CHECK(jsonb_typeof(content)='object' AND length(content::text)<=131072),
  created_by uuid NOT NULL REFERENCES public.staff_users(id), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(organisation_id,site_id,id), UNIQUE(organisation_id,site_id,template_key,revision),
  FOREIGN KEY(organisation_id,site_id,id,aggregate_type) REFERENCES public.aggregate_roots(organisation_id,site_id,id,aggregate_type)
);
CREATE TABLE public.ev_assessment_template_approvals (
  organisation_id uuid NOT NULL, site_id uuid NOT NULL, template_revision_id uuid NOT NULL,
  approved_by uuid NOT NULL REFERENCES public.staff_users(id), grant_id uuid NOT NULL, grant_revision integer NOT NULL CHECK(grant_revision>0),
  effective_from timestamptz NOT NULL, reason text NOT NULL CHECK(length(btrim(reason)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(organisation_id,site_id,template_revision_id),
  FOREIGN KEY(organisation_id,site_id,template_revision_id) REFERENCES public.ev_assessment_template_revisions(organisation_id,site_id,id),
  FOREIGN KEY(organisation_id,site_id,grant_id) REFERENCES public.staff_authority_grants(organisation_id,site_id,id)
);
ALTER TABLE public.ev_assessment_template_revisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_template_revisions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_template_approvals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ev_assessment_template_approvals FORCE ROW LEVEL SECURITY;
CREATE POLICY ev_template_read ON public.ev_assessment_template_revisions FOR SELECT USING (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
  AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
  AND EXISTS(SELECT 1 FROM public.staff_authority_grants g WHERE g.organisation_id=ev_assessment_template_revisions.organisation_id
    AND g.site_id=ev_assessment_template_revisions.site_id AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
    AND g.capability IN ('ev.assessment.read','ev.assessment.template.manage','ev.assessment.template.approve')
    AND g.revoked_at IS NULL AND g.valid_from<=clock_timestamp() AND (g.valid_until IS NULL OR g.valid_until>clock_timestamp()))
);
CREATE POLICY ev_template_insert ON public.ev_assessment_template_revisions FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
);
CREATE POLICY ev_template_approval_read ON public.ev_assessment_template_approvals FOR SELECT USING (
  EXISTS(SELECT 1 FROM public.ev_assessment_template_revisions t WHERE t.organisation_id=ev_assessment_template_approvals.organisation_id
    AND t.site_id=ev_assessment_template_approvals.site_id AND t.id=ev_assessment_template_approvals.template_revision_id)
);
CREATE POLICY ev_template_approval_insert ON public.ev_assessment_template_approvals FOR INSERT WITH CHECK (
  organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid AND site_id=nullif(current_setting('app.site_id',true),'')::uuid
);
CREATE TRIGGER ev_template_immutable BEFORE UPDATE OR DELETE ON public.ev_assessment_template_revisions
  FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
CREATE TRIGGER ev_template_approval_immutable BEFORE UPDATE OR DELETE ON public.ev_assessment_template_approvals
  FOR EACH ROW EXECUTE FUNCTION public.reject_ev_assessment_history_change();
REVOKE ALL ON public.ev_assessment_template_revisions,public.ev_assessment_template_approvals FROM PUBLIC;
GRANT SELECT,INSERT ON public.ev_assessment_template_revisions,public.ev_assessment_template_approvals TO vmms_runtime;
CREATE FUNCTION public.lock_ev_governance_grant(capability_name text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE selected public.staff_authority_grants;
BEGIN
  IF capability_name NOT IN ('ev.assessment.template.manage','ev.assessment.template.approve','ev.assessment.insurer-decision.record','ev.assessment.share') THEN
    RAISE EXCEPTION 'Unsupported assessment template capability';
  END IF;
  SELECT g.* INTO selected FROM public.staff_authority_grants g
    WHERE g.organisation_id=nullif(current_setting('app.organisation_id',true),'')::uuid
      AND g.site_id=nullif(current_setting('app.site_id',true),'')::uuid
      AND g.staff_user_id=nullif(current_setting('app.actor_id',true),'')::uuid
      AND g.capability=capability_name ORDER BY g.grant_revision DESC,g.id LIMIT 1 FOR SHARE;
  IF NOT FOUND OR selected.revoked_at IS NOT NULL OR selected.valid_from>clock_timestamp()
    OR (selected.valid_until IS NOT NULL AND selected.valid_until<=clock_timestamp()) THEN RETURN NULL; END IF;
  RETURN to_jsonb(selected);
END $$;
REVOKE ALL ON FUNCTION public.lock_ev_governance_grant(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lock_ev_governance_grant(text) TO vmms_runtime;
